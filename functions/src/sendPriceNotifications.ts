import { Firestore, getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

interface PushSubscription {
  expoPushToken?: string;
  language?: string;
  /** Mirrored from the user's Notiser settings; false = no "prices published" push. */
  pricesPublished?: boolean;
}

export async function sendExpoPushBatch(
  tokens: string[],
  title: string,
  body: string,
  data: Record<string, string>,
): Promise<boolean> {
  const messages = tokens.map((to) => ({ to, sound: 'default', title, body, data }));

  const response = await fetch(EXPO_PUSH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(messages),
  });

  if (!response.ok) {
    logger.error(`Expo push API request failed: ${response.status}`);
    return false;
  }

  const responseBody = await response.json();
  // Only counts and error codes: Expo's messages can contain the push token.
  const tickets = (responseBody as { data?: { status?: string; details?: { error?: string } }[] })?.data ?? [];
  const okCount = tickets.filter((t) => t?.status === 'ok').length;
  const errors = tickets.filter((t) => t?.status !== 'ok').map((t) => t?.details?.error ?? 'unknown');
  logger.info(`Expo push: ${okCount} ok, ${errors.length} failed${errors.length ? ` (${errors.join(', ')})` : ''}.`);
  await removeUnregisteredTokens(tokens, responseBody);
  return true;
}

/**
 * Expo answers each message with a ticket in the same order; DeviceNotRegistered
 * means the app was deleted or notifications were turned off for good. Those
 * subscriptions are removed (privacy policy: the push token is kept only while
 * notifications work). Best-effort, never fails the send.
 */
async function removeUnregisteredTokens(tokens: string[], responseBody: unknown): Promise<void> {
  const tickets = (responseBody as { data?: { status?: string; details?: { error?: string } }[] })?.data;
  if (!Array.isArray(tickets)) return;
  const dead = tokens.filter((_, i) => tickets[i]?.status === 'error' && tickets[i]?.details?.error === 'DeviceNotRegistered');
  if (dead.length === 0) return;
  try {
    const db = getFirestore();
    for (const token of new Set(dead)) {
      const subs = await db.collection('pushSubscriptions').where('expoPushToken', '==', token).get();
      for (const doc of subs.docs) await doc.ref.delete();
      logger.info(`Removed ${subs.size} push subscription(s) for an unregistered device.`);
    }
  } catch (err) {
    logger.error('Failed to remove unregistered push tokens', err);
  }
}

/**
 * Sends a push to one specific user's device (looked up by their
 * `pushSubscriptions/{uid}` doc, since that doc's ID is already the uid) —
 * used by the proactive appliance-start notifications, which target a
 * single user's opted-in appliance rather than a whole zone.
 */
export async function sendExpoPushToUid(
  db: Firestore,
  uid: string,
  title: string,
  body: string,
  data: Record<string, string>,
): Promise<boolean> {
  const sub = await db.collection('pushSubscriptions').doc(uid).get();
  const token = (sub.data() as PushSubscription | undefined)?.expoPushToken;

  if (!token) {
    logger.info(`No push subscription for uid ${uid}, nothing to send.`);
    // Nothing to retry: there's no device to send to.
    return true;
  }

  const ok = await sendExpoPushBatch([token], title, body, data);
  if (ok) logger.info(`Sent "${title}" to uid ${uid}.`);
  return ok;
}
