import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getAuth, type UserRecord } from 'firebase-admin/auth';
import * as logger from 'firebase-functions/logger';
import { isProUser } from './proStatus';
import { cleanupReferralDevices } from './referrals';

/**
 * Deletes everything Elpuls keeps about one uid: the Firestore profile and
 * appliances, the push subscription, pending pushes, the RevenueCat customer
 * (GDPR: the privacy policy promises full deletion, and RevenueCat never
 * deletes customers by itself) and finally the Firebase Auth user.
 *
 * RevenueCat deletion is best-effort: if it fails, the rest still goes and
 * an ERROR line names the uid so it can be removed by hand. Deleting a
 * customer there doesn't cancel a store subscription (Apple/Google own it).
 */
export async function deleteUserData(uid: string): Promise<void> {
  const db = getFirestore();

  const applianceDocs = await db.collection('users').doc(uid).collection('appliances').listDocuments();
  const pendingNotificationDocs = await db.collection('pendingApplianceNotifications').where('uid', '==', uid).get();
  // Referral codes and who-invited-whom, both as the friend and as the sharer.
  const referralCodeDocs = await db.collection('referralCodes').where('uid', '==', uid).get();
  const referralsAsSharer = await db.collection('referrals').where('referrerUid', '==', uid).get();

  const batch = db.batch();
  batch.delete(db.collection('users').doc(uid));
  batch.delete(db.collection('pushSubscriptions').doc(uid));
  batch.delete(db.collection('scanUsage').doc(uid));
  for (const ref of applianceDocs) batch.delete(ref);
  for (const doc of pendingNotificationDocs.docs) batch.delete(doc.ref);
  for (const doc of referralCodeDocs.docs) batch.delete(doc.ref);
  // As the sharer: remove who shared, but keep the friend's doc. It is the
  // friend's "already used a code" marker; deleting it would let them redeem
  // another code (one code per account, referrals.ts).
  for (const doc of referralsAsSharer.docs) {
    batch.update(doc.ref, { referrerUid: FieldValue.delete(), code: FieldValue.delete(), referrerDeleted: true });
  }
  batch.delete(db.collection('referrals').doc(uid));
  batch.delete(db.collection('referralStats').doc(uid));
  batch.delete(db.collection('referralAttempts').doc(uid));
  // referralDevices (phone hashes, no uid) stay 12 months on purpose: deleting
  // the account must not reset the one-code-per-phone rule (referrals.ts).
  await batch.commit();

  const key = process.env.REVENUECAT_SECRET_KEY;
  if (key) {
    try {
      const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(uid)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${key}` },
      });
      // 404 = never reached RevenueCat (e.g. no store build); nothing to delete.
      if (!res.ok && res.status !== 404) throw new Error(`RevenueCat ${res.status}: ${await res.text()}`);
    } catch (err) {
      logger.error(`GDPR: RevenueCat customer for uid ${uid} NOT deleted, remove it by hand.`, err);
    }
  } else {
    logger.error(`GDPR: REVENUECAT_SECRET_KEY missing, RevenueCat customer for uid ${uid} NOT deleted.`);
  }

  try {
    await getAuth().deleteUser(uid);
  } catch (err) {
    if ((err as { code?: string }).code !== 'auth/user-not-found') throw err;
  }
}

/**
 * "Ta bort konto" in Settings. Deletes only the caller's own uid, never a
 * client-supplied one. Runs server-side (Admin SDK) because
 * pendingApplianceNotifications has no client access and deleting the Auth
 * user from the client can fail with auth/requires-recent-login.
 */
export const deleteMyAccount = onCall({ secrets: ['REVENUECAT_SECRET_KEY'] }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign-in required.');
  }
  const uid = request.auth.uid;
  await deleteUserData(uid);
  logger.info(`Deleted account and data for uid ${uid}`);
  return { deleted: true };
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** Setup never finished and the app not opened for this long: delete. */
export const UNFINISHED_SETUP_DAYS = 30;
/** App not opened for this long: delete (privacy policy, retention). */
export const INACTIVE_ACCOUNT_DAYS = 365;

/** Last time the app talked to Firebase Auth (token refresh happens whenever it's opened). */
export function lastActiveMs(user: Pick<UserRecord, 'metadata'>): number {
  const m = user.metadata;
  return Date.parse(m.lastRefreshTime || m.lastSignInTime || m.creationTime);
}

/**
 * Data retention (GDPR storage limitation), weekly: deletes accounts whose
 * setup was never finished and that haven't opened the app for 30 days, and
 * any account unused for 12 months. Accounts with an active Pro
 * subscription are kept (they pay for the pushes even if they never open
 * the app).
 */
export const cleanupInactiveAccounts = onSchedule(
  { schedule: '30 4 * * 1', timeZone: 'Europe/Stockholm', secrets: ['REVENUECAT_SECRET_KEY'], timeoutSeconds: 540 },
  async () => {
    const db = getFirestore();
    const now = Date.now();
    let checked = 0;
    let deleted = 0;
    let pageToken: string | undefined;
    do {
      const page = await getAuth().listUsers(1000, pageToken);
      pageToken = page.pageToken;
      for (const user of page.users) {
        checked++;
        const idleDays = (now - lastActiveMs(user)) / DAY_MS;
        if (idleDays < UNFINISHED_SETUP_DAYS) continue;
        try {
          const profile = (await db.collection('users').doc(user.uid).get()).data();
          const onboarded = !!(profile?.onboardedAt && profile?.zone);
          const expired = idleDays >= INACTIVE_ACCOUNT_DAYS || !onboarded;
          if (!expired || isProUser(profile)) continue;
          await deleteUserData(user.uid);
          deleted++;
          logger.info(
            `Retention: deleted uid ${user.uid} (${onboarded ? 'inactive' : 'setup never finished'}, ${Math.floor(idleDays)} days idle).`,
          );
        } catch (err) {
          logger.error(`Retention: failed to delete uid ${user.uid}`, err);
        }
      }
    } while (pageToken);
    logger.info(`Retention: checked ${checked} accounts, deleted ${deleted}.`);
    try {
      const forgotten = await cleanupReferralDevices(db);
      if (forgotten) logger.info(`Retention: forgot ${forgotten} referral phone hash(es) older than 12 months.`);
    } catch (err) {
      logger.error('Retention: referral phone cleanup failed', err);
    }
  },
);
