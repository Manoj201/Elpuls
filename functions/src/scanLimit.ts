import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';

/**
 * Caps the AI scans (bill + appliance photo together), so fake guest
 * accounts can't run up the Anthropic bill. Counted per Stockholm day in
 * `scanUsage/{uid}` and in one shared `scanUsage/_all` doc, both in one
 * transaction before the AI call (an attempt counts, even if the AI fails).
 * No client access (default deny in firestore.rules); `scanUsage/{uid}` is
 * deleted with the account (deleteUserData).
 *
 * A real household scans a bill or two and a few appliances, once. 10 a day
 * leaves room for retries; the shared ceiling stops a flood of new accounts.
 */
export const SCANS_PER_USER_PER_DAY = 10;
export const SCANS_PER_DAY_TOTAL = 300;

const stockholmDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm' });

export async function claimScan(uid: string): Promise<void> {
  const db = getFirestore();
  const today = stockholmDate.format(new Date());
  const userRef = db.collection('scanUsage').doc(uid);
  const allRef = db.collection('scanUsage').doc('_all');

  const result = await db.runTransaction(async (tx) => {
    const [userSnap, allSnap] = await Promise.all([tx.get(userRef), tx.get(allRef)]);
    const userCount = userSnap.data()?.date === today ? Number(userSnap.data()?.count ?? 0) : 0;
    const allCount = allSnap.data()?.date === today ? Number(allSnap.data()?.count ?? 0) : 0;
    if (userCount >= SCANS_PER_USER_PER_DAY) return 'user' as const;
    if (allCount >= SCANS_PER_DAY_TOTAL) return 'all' as const;
    tx.set(userRef, { date: today, count: userCount + 1, updatedAt: FieldValue.serverTimestamp() });
    tx.set(allRef, { date: today, count: allCount + 1, updatedAt: FieldValue.serverTimestamp() });
    return 'ok' as const;
  });

  if (result === 'user') {
    logger.warn(`Scan limit: uid ${uid} reached ${SCANS_PER_USER_PER_DAY} scans today.`);
    throw new HttpsError('resource-exhausted', 'scan-limit-user');
  }
  if (result === 'all') {
    // Shows up in the logs; worth a look (abuse, or Elpuls got popular).
    logger.error(`SCAN_LIMIT_TOTAL: ${SCANS_PER_DAY_TOTAL} scans reached for ${today}, further scans refused.`);
    throw new HttpsError('resource-exhausted', 'scan-limit-total');
  }
}
