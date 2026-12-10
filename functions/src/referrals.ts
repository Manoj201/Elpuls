import { createHash, randomInt } from 'crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getFirestore, FieldValue, type Firestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import * as logger from 'firebase-functions/logger';
import { fetchProStatus, writeProStatus, type ProStatus } from './proStatus';
import { sendExpoPushToUid } from './sendPriceNotifications';
import { REFERRAL_COPY, resolveServerLanguage, type ServerLanguage } from './pushCopy';
import { resolvePrefs, type NotificationPrefs } from './smartPushes';

/**
 * "Bjud in en vän": every onboarded user has a short code. A new friend who
 * enters it (onboarding or Settings, within 14 days of creating the account)
 * and has finished setup gets 1 month Pro, and so does the person who shared
 * it: at most 6 months per rolling year, and never for someone who already
 * pays (Apple billing can't be paused). Months stack on any free Pro they
 * already have. Pro comes from RevenueCat promotional grants, like the
 * campaign: it switches off by itself and nothing is charged.
 *
 * Data: referralCodes/{code} = {uid, deviceHashes}, users/{uid}.referralCode,
 * referrals/{friendUid} = who invited whom and what each got,
 * referralStats/{uid} = when this sharer was rewarded (for the cap),
 * referralAttempts/{uid} = code attempts today. All server-only
 * (firestore.rules) and deleted with the account, except:
 *
 * Misuse guard: referralDevices/{hash} = one phone used a code. The app sends
 * the phone's iOS ID for this vendor (IDFV); only a SHA-256 hash is stored,
 * with no uid. A phone can use a code once (so signing out, or deleting the
 * account and starting over as a new guest without reinstalling, gives
 * nothing), and a code can't
 * be used on the phone that shared it. Kept 12 months even after account
 * deletion, otherwise "Ta bort konto" would reset it; cleaned up weekly
 * (cleanupInactiveAccounts). Off switch: config/referrals {enabled: false}.
 *
 * Known limit: iOS gives a new IDFV after the app is deleted and installed
 * again (Elpuls is the vendor's only app), so delete + reinstall + new guest
 * gets past both phone checks. Accepted for 1.0.11 (costs one setup per
 * month, sharer still capped at 6/year, visible as many referrals to one
 * sharer). Closing it needs an ID that survives reinstall (a Keychain UUID
 * via expo-secure-store, or DeviceCheck), i.e. a native build.
 */

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
export const REDEEM_WINDOW_DAYS = 14;
export const MAX_REWARDS_PER_YEAR = 6;
export const REWARD_DAYS = 30;
/** Code attempts per account per Stockholm day (stops guessing). */
export const ATTEMPTS_PER_DAY = 10;
/** Successful redemptions per Stockholm day for everyone together (runaway guard). */
export const REDEMPTIONS_PER_DAY_TOTAL = 100;
/** referralDevices are kept this long. */
export const DEVICE_RETENTION_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Logs grants instead of calling RevenueCat (elpuls-dev has no real RevenueCat key). */
const DRY_RUN = process.env.REFERRAL_DRY_RUN === '1';

export type RedeemRefusal =
  | 'invalid-code'
  | 'not-onboarded'
  | 'too-late'
  | 'already-used'
  | 'unknown-code'
  | 'own-code'
  | 'referrer-not-ready'
  | 'device-used'
  | 'too-many-attempts'
  | 'paused'
  | 'no-device';

/** sha256 of the phone's vendor ID; null when the app sent nothing usable. */
export function deviceHashOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim();
  if (id.length < 8 || id.length > 128) return null;
  return createHash('sha256').update(`elpuls-referral:${id.toUpperCase()}`).digest('hex');
}

/** Reward times (ms) inside the rolling year. */
export function rewardsInLastYear(rewardedAtMs: unknown, nowMs: number): number[] {
  if (!Array.isArray(rewardedAtMs)) return [];
  return rewardedAtMs.filter((t): t is number => typeof t === 'number' && nowMs - t < 365 * DAY_MS);
}

/** "k7p-m3q " → "K7PM3Q"; null when it can't be a code. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

export function newCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export interface RedeemCheck {
  nowMs: number;
  friendUid: string;
  friendCreatedMs: number;
  friendOnboarded: boolean;
  friendAlreadyRedeemed: boolean;
  /** Owner of the code, null when no such code. */
  codeOwnerUid: string | null;
  referrerOnboarded: boolean;
  /** This phone already used a code (any account). */
  deviceUsed: boolean;
  /** The code was shared from this same phone. */
  sameDeviceAsReferrer: boolean;
}

/** Why this redeem can't go ahead, or null when it can. Checked in this order. */
export function checkRedeem(c: RedeemCheck): RedeemRefusal | null {
  if (!c.friendOnboarded) return 'not-onboarded';
  if (c.nowMs - c.friendCreatedMs > REDEEM_WINDOW_DAYS * DAY_MS) return 'too-late';
  if (c.friendAlreadyRedeemed) return 'already-used';
  if (c.codeOwnerUid === null) return 'unknown-code';
  if (c.codeOwnerUid === c.friendUid || c.sameDeviceAsReferrer) return 'own-code';
  if (c.deviceUsed) return 'device-used';
  if (!c.referrerOnboarded) return 'referrer-not-ready';
  return null;
}

export type ReferrerReason = 'rewarded' | 'paying' | 'cap';

export function decideRewards(r: { friendPaid: boolean; referrerPaid: boolean; referrerRewardsLastYear: number }): {
  friendGrant: boolean;
  referrerGrant: boolean;
  referrerReason: ReferrerReason;
} {
  const referrerReason: ReferrerReason = r.referrerPaid ? 'paying' : r.referrerRewardsLastYear >= MAX_REWARDS_PER_YEAR ? 'cap' : 'rewarded';
  return { friendGrant: !r.friendPaid, referrerGrant: referrerReason === 'rewarded', referrerReason };
}

/** The month starts when any free Pro they already have ends (campaign until 31 Dec → ~30 Jan). */
export function promoEndMs(nowMs: number, current: Pick<ProStatus, 'isPro' | 'expiresAtMs'>): number {
  const base = current.isPro && current.expiresAtMs !== null && current.expiresAtMs > nowMs ? current.expiresAtMs : nowMs;
  return base + REWARD_DAYS * DAY_MS;
}

/** Grants one month (stacked) and mirrors the new status to users/{uid}. Returns the new end. */
async function grantPromoMonth(uid: string, nowMs: number, current: ProStatus): Promise<number> {
  const endMs = promoEndMs(nowMs, current);
  if (DRY_RUN) {
    logger.info(`REFERRAL_DRY_RUN: would grant Pro to ${uid} until ${new Date(endMs).toISOString()}`);
    return endMs;
  }
  const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(uid)}/entitlements/pro/promotional`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.REVENUECAT_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ start_time_ms: nowMs, end_time_ms: endMs }),
  });
  if (!res.ok) throw new Error(`RevenueCat ${res.status}: ${await res.text()}`);
  // The month is granted once RevenueCat accepted it. Mirroring the status to
  // Firestore is best-effort: a failure here must never roll the grant back
  // (refreshProStatus / the webhook fix the mirror later).
  try {
    await writeProStatus(uid);
  } catch (err) {
    logger.warn(`grantPromoMonth: granted ${uid} but could not mirror Pro status: ${err}`);
  }
  return endMs;
}

async function proStatusOf(uid: string): Promise<ProStatus> {
  if (DRY_RUN) return { isPro: false, expiresAtMs: null, paid: false };
  return fetchProStatus(uid);
}

const stockholmHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hour: 'numeric', hourCycle: 'h23' });
const stockholmDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm' });

function isQuiet(hour: number, prefs: NotificationPrefs): boolean {
  return prefs.quietStartHour > prefs.quietEndHour
    ? hour >= prefs.quietStartHour || hour < prefs.quietEndHour
    : hour >= prefs.quietStartHour && hour < prefs.quietEndHour;
}

export function formatEndDate(language: ServerLanguage, endMs: number): string {
  return new Intl.DateTimeFormat(language === 'sv' ? 'sv-SE' : 'en-GB', {
    timeZone: 'Europe/Stockholm',
    day: 'numeric',
    month: 'long',
  }).format(new Date(endMs));
}

/** Tells the sharer; during their quiet hours it waits for quiet-end via the pending-push queue. */
async function notifyReferrer(db: Firestore, referrerUid: string, friendUid: string, reason: ReferrerReason, endMs: number | null) {
  const user = (await db.collection('users').doc(referrerUid).get()).data();
  const language = resolveServerLanguage(user?.language);
  const { title, body } = REFERRAL_COPY[language](reason, endMs === null ? '' : formatEndDate(language, endMs));
  const prefs = resolvePrefs(user?.notificationPrefs);
  const now = new Date();
  const hour = Number(stockholmHour.format(now));
  if (!isQuiet(hour, prefs)) {
    await sendExpoPushToUid(db, referrerUid, title, body, { kind: 'referral' });
    return;
  }
  // Evening quiet hours → tomorrow morning; small hours → this morning.
  const fireDate = new Date(now.getTime() + (hour >= prefs.quietEndHour ? DAY_MS : 0));
  const dateKey = stockholmDate.format(fireDate);
  const slot = prefs.quietEndHour * 4;
  await db
    .collection('pendingApplianceNotifications')
    .doc(`${referrerUid}_referral_${friendUid}`)
    .set({
      uid: referrerUid,
      kind: 'referral',
      dateKey,
      windowStartSlot: slot,
      windowStartClock: `${String(prefs.quietEndHour).padStart(2, '0')}:00`,
      applianceLabel: null,
      title,
      body,
      language,
    });
}

/** The caller's code (created on first ask) plus what the invite screen shows. */
export const getReferralCode = onCall({ secrets: ['REVENUECAT_SECRET_KEY'] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const uid = request.auth.uid;
  const db = getFirestore();
  const userRef = db.collection('users').doc(uid);
  const user = (await userRef.get()).data();
  if (!user?.onboardedAt || !user?.zone) throw new HttpsError('failed-precondition', 'not-onboarded');
  const deviceHash = deviceHashOf((request.data as { deviceId?: unknown } | undefined)?.deviceId);

  let code: string | null = null;
  if (typeof user.referralCode === 'string') {
    const owner = (await db.collection('referralCodes').doc(user.referralCode).get()).data();
    if (owner?.uid === uid) code = user.referralCode;
  }
  for (let attempt = 0; code === null && attempt < 8; attempt++) {
    const candidate = newCode();
    code = await db.runTransaction(async (tx) => {
      const ref = db.collection('referralCodes').doc(candidate);
      if ((await tx.get(ref)).exists) return null;
      tx.create(ref, { uid, createdAt: FieldValue.serverTimestamp(), deviceHashes: deviceHash ? [deviceHash] : [] });
      tx.set(userRef, { referralCode: candidate }, { merge: true });
      return candidate;
    });
  }
  if (code === null) throw new HttpsError('unavailable', 'Could not create a code.');
  // Remember the phones this code was shown on, so it can't be redeemed there.
  if (deviceHash) await db.collection('referralCodes').doc(code).set({ deviceHashes: FieldValue.arrayUnion(deviceHash) }, { merge: true });

  const nowMs = Date.now();
  const createdMs = Date.parse((await getAuth().getUser(uid)).metadata.creationTime);
  const redeemed = (await db.collection('referrals').doc(uid).get()).exists;
  let paid = false;
  try {
    paid = (await proStatusOf(uid)).paid;
  } catch (err) {
    logger.warn(`getReferralCode: RevenueCat check failed for ${uid}: ${err}`);
  }
  return {
    code,
    rewardsThisYear: rewardsInLastYear((await db.collection('referralStats').doc(uid).get()).data()?.rewardedAtMs, nowMs).length,
    maxPerYear: MAX_REWARDS_PER_YEAR,
    paid,
    // Can this account still enter someone else's code?
    canRedeem: !redeemed && nowMs - createdMs <= REDEEM_WINDOW_DAYS * DAY_MS,
  };
});

const stockholmDay = (ms: number) => stockholmDate.format(new Date(ms));

/** Counts one attempt; false when this account has used up today's attempts. */
async function claimAttempt(db: Firestore, uid: string, nowMs: number): Promise<boolean> {
  const ref = db.collection('referralAttempts').doc(uid);
  const today = stockholmDay(nowMs);
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    const count = d?.date === today ? Number(d?.count ?? 0) : 0;
    if (count >= ATTEMPTS_PER_DAY) return false;
    tx.set(ref, { date: today, count: count + 1 });
    return true;
  });
}

/** Removes a claim that ended without any reward, so the person can try again. */
async function releaseClaim(db: Firestore, friendUid: string, deviceHash: string, nowMs: number) {
  const usageRef = db.collection('referralUsage').doc('_all');
  const claimDay = stockholmDay(nowMs);
  await db
    .runTransaction(async (tx) => {
      const usage = (await tx.get(usageRef)).data();
      tx.delete(db.collection('referrals').doc(friendUid));
      tx.delete(db.collection('referralDevices').doc(deviceHash));
      // Only give the place back on the day it was taken (the counter resets daily).
      if (usage?.date === claimDay && Number(usage?.count ?? 0) > 0) tx.update(usageRef, { count: FieldValue.increment(-1) });
    })
    .catch((err) => logger.error(`releaseClaim failed for ${friendUid}: ${err}`));
}

/**
 * A new user enters a friend's code. Refusals come back as
 * HttpsError('failed-precondition', <RedeemRefusal>) for the app to explain.
 */
export const redeemReferral = onCall({ secrets: ['REVENUECAT_SECRET_KEY'] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const friendUid = request.auth.uid;
  const db = getFirestore();
  const nowMs = Date.now();
  const input = request.data as { code?: unknown; deviceId?: unknown } | undefined;

  if (!(await claimAttempt(db, friendUid, nowMs))) {
    logger.warn(`Referral: ${friendUid} used up today's code attempts.`);
    throw new HttpsError('failed-precondition', 'too-many-attempts');
  }
  if ((await db.collection('config').doc('referrals').get()).data()?.enabled === false) {
    throw new HttpsError('failed-precondition', 'paused');
  }
  const code = normalizeCode(input?.code);
  if (!code) throw new HttpsError('failed-precondition', 'invalid-code');
  // Without a phone ID the one-phone rule can't be checked, so no reward.
  const deviceHash = deviceHashOf(input?.deviceId);
  if (!deviceHash) throw new HttpsError('failed-precondition', 'no-device');

  const friend = (await db.collection('users').doc(friendUid).get()).data();
  const friendCreatedMs = Date.parse((await getAuth().getUser(friendUid)).metadata.creationTime);
  const referralRef = db.collection('referrals').doc(friendUid);
  const deviceRef = db.collection('referralDevices').doc(deviceHash);
  const codeDoc = (await db.collection('referralCodes').doc(code).get()).data();
  const codeOwnerUid = (codeDoc?.uid as string | undefined) ?? null;
  const referrer = codeOwnerUid ? (await db.collection('users').doc(codeOwnerUid).get()).data() : undefined;

  const refusal = checkRedeem({
    nowMs,
    friendUid,
    friendCreatedMs,
    friendOnboarded: !!(friend?.onboardedAt && friend?.zone),
    friendAlreadyRedeemed: (await referralRef.get()).exists,
    codeOwnerUid,
    referrerOnboarded: !!(referrer?.onboardedAt && referrer?.zone),
    deviceUsed: (await deviceRef.get()).exists,
    sameDeviceAsReferrer: Array.isArray(codeDoc?.deviceHashes) && codeDoc.deviceHashes.includes(deviceHash),
  });
  if (refusal) {
    if (refusal === 'own-code' || refusal === 'device-used') logger.warn(`Referral refused (${refusal}): ${friendUid} with ${code}.`);
    throw new HttpsError('failed-precondition', refusal);
  }
  const referrerUid = codeOwnerUid as string;

  // Claim account + phone + a place in today's total in one transaction, so
  // two taps (or two accounts on one phone) can't both get through.
  const usageRef = db.collection('referralUsage').doc('_all');
  const today = stockholmDay(nowMs);
  const claim = await db.runTransaction(async (tx) => {
    const [r, d, u] = await Promise.all([tx.get(referralRef), tx.get(deviceRef), tx.get(usageRef)]);
    if (r.exists) return 'already-used' as const;
    if (d.exists) return 'device-used' as const;
    const count = u.data()?.date === today ? Number(u.data()?.count ?? 0) : 0;
    if (count >= REDEMPTIONS_PER_DAY_TOTAL) return 'paused' as const;
    tx.create(referralRef, { referrerUid, code, redeemedAt: FieldValue.serverTimestamp(), status: 'pending' });
    tx.create(deviceRef, { usedAt: FieldValue.serverTimestamp() });
    tx.set(usageRef, { date: today, count: count + 1 });
    return 'ok' as const;
  });
  if (claim !== 'ok') {
    if (claim === 'paused') logger.error(`REFERRAL_LIMIT_TOTAL: ${REDEMPTIONS_PER_DAY_TOTAL} redemptions reached for ${today}.`);
    throw new HttpsError('failed-precondition', claim);
  }

  let friendStatus: ProStatus;
  let referrerStatus: ProStatus;
  try {
    [friendStatus, referrerStatus] = await Promise.all([proStatusOf(friendUid), proStatusOf(referrerUid)]);
  } catch (err) {
    logger.error(`redeemReferral: RevenueCat check failed (${friendUid} ← ${referrerUid}): ${err}`);
    await releaseClaim(db, friendUid, deviceHash, nowMs);
    throw new HttpsError('unavailable', 'Could not check subscription status.');
  }

  // The sharer's place under the cap, taken in a transaction so two friends
  // redeeming at once can't push them past 6.
  const statsRef = db.collection('referralStats').doc(referrerUid);
  const referrerPaid = referrerStatus.paid;
  const slot = referrerPaid
    ? ('paying' as const)
    : await db.runTransaction(async (tx) => {
        const kept = rewardsInLastYear((await tx.get(statsRef)).data()?.rewardedAtMs, nowMs);
        const decision = decideRewards({ friendPaid: false, referrerPaid: false, referrerRewardsLastYear: kept.length });
        if (!decision.referrerGrant) return 'cap' as const;
        tx.set(statsRef, { rewardedAtMs: [...kept, nowMs] }, { merge: true });
        return 'rewarded' as const;
      });

  let friendEndMs: number | null = null;
  if (!friendStatus.paid) {
    try {
      friendEndMs = await grantPromoMonth(friendUid, nowMs, friendStatus);
    } catch (err) {
      logger.error(`redeemReferral: friend grant failed for ${friendUid}: ${err}`);
      await releaseClaim(db, friendUid, deviceHash, nowMs);
      if (slot === 'rewarded') await statsRef.set({ rewardedAtMs: FieldValue.arrayRemove(nowMs) }, { merge: true });
      throw new HttpsError('unavailable', 'Could not give Pro right now.');
    }
  }

  let referrerEndMs: number | null = null;
  let referrerReason: ReferrerReason | 'error' = slot;
  if (slot === 'rewarded') {
    try {
      referrerEndMs = await grantPromoMonth(referrerUid, nowMs, referrerStatus);
    } catch (err) {
      // The friend already has their month; fix the sharer by hand.
      logger.error(`REFERRAL_GRANT_FAILED: referrer ${referrerUid} (friend ${friendUid}) got no month: ${err}`);
      referrerReason = 'error';
      await statsRef.set({ rewardedAtMs: FieldValue.arrayRemove(nowMs) }, { merge: true });
    }
  }

  await referralRef.set(
    { status: 'done', friendRewarded: friendEndMs !== null, referrerRewarded: referrerEndMs !== null, referrerReason },
    { merge: true },
  );

  if (referrerReason !== 'error') {
    try {
      await notifyReferrer(db, referrerUid, friendUid, referrerReason, referrerEndMs);
    } catch (err) {
      logger.error(`redeemReferral: push to referrer ${referrerUid} failed: ${err}`);
    }
  }

  logger.info(`Referral ${friendUid} ← ${referrerUid}: friend ${friendEndMs !== null ? 'rewarded' : 'paying'}, referrer ${referrerReason}.`);
  return { friendRewarded: friendEndMs !== null, friendProUntil: friendEndMs, referrerRewarded: referrerEndMs !== null };
});

/** Weekly: forget phone hashes older than 12 months (privacy policy). */
export async function cleanupReferralDevices(db: Firestore): Promise<number> {
  const cutoff = new Date(Date.now() - DEVICE_RETENTION_DAYS * DAY_MS);
  const old = await db.collection('referralDevices').where('usedAt', '<', cutoff).limit(400).get();
  const batch = db.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  if (!old.empty) await batch.commit();
  return old.size;
}
