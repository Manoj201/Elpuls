import { Alert, Platform, Share } from 'react-native';
import * as Application from 'expo-application';
import type { TFunction } from 'i18next';
import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';
import { refreshCustomerInfo } from './purchases';

/**
 * "Bjud in en vän" (functions/src/referrals.ts): each onboarded user has a
 * short code; a new friend who enters it gets a month of Pro, and so does
 * the sharer (max 6 a year, not while they pay).
 */

export const APP_STORE_URL = 'https://apps.apple.com/app/elpuls/id6834149193';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export interface ReferralInfo {
  code: string;
  rewardsThisYear: number;
  maxPerYear: number;
  /** Pays for Pro (or is on Apple's trial): sharing gives the friend a month, not them. */
  paid: boolean;
  /** This account may still enter someone else's code. */
  canRedeem: boolean;
}

/** Same reasons as the server's RedeemRefusal, plus network trouble. */
export type RedeemError =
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
  | 'no-device'
  | 'unavailable';

/**
 * This phone's vendor ID (IDFV on iOS). The server keeps only a hash, so one
 * phone can use one invite code (functions/src/referrals.ts).
 */
async function deviceId(): Promise<string | null> {
  try {
    if (Platform.OS === 'ios') return await Application.getIosIdForVendorAsync();
    if (Platform.OS === 'android') return Application.getAndroidId();
  } catch {
    // fall through
  }
  return null;
}

const getReferralCodeCallable = httpsCallable<{ deviceId: string | null }, ReferralInfo>(functions, 'getReferralCode');
const redeemReferralCallable = httpsCallable<{ code: string; deviceId: string | null }, { friendRewarded: boolean; friendProUntil: number | null; referrerRewarded?: boolean }>(
  functions,
  'redeemReferral',
);

/** "k7p-m3q " → "K7PM3Q"; null when it can't be a code. */
export function normalizeCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

export async function getMyReferralCode(): Promise<ReferralInfo> {
  return (await getReferralCodeCallable({ deviceId: await deviceId() })).data;
}

export type RedeemResult =
  | { ok: true; friendRewarded: boolean; proUntil: number | null; referrerRewarded: boolean }
  | { ok: false; error: RedeemError };

export async function redeemReferralCode(raw: string): Promise<RedeemResult> {
  const code = normalizeCode(raw);
  if (!code) return { ok: false, error: 'invalid-code' };
  try {
    const { data } = await redeemReferralCallable({ code, deviceId: await deviceId() });
    // Pro was given on the server: pick it up now so the app unlocks.
    await refreshCustomerInfo().catch(() => undefined);
    // Older servers don't send referrerRewarded: say only what the friend got.
    return { ok: true, friendRewarded: data.friendRewarded, proUntil: data.friendProUntil, referrerRewarded: data.referrerRewarded === true };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === 'functions/failed-precondition' && e.message) {
      const known: RedeemError[] = [
        'invalid-code',
        'not-onboarded',
        'too-late',
        'already-used',
        'unknown-code',
        'own-code',
        'referrer-not-ready',
        'device-used',
        'too-many-attempts',
        'paused',
        'no-device',
      ];
      const reason = known.find((k) => k === e.message);
      if (reason) return { ok: false, error: reason };
    }
    return { ok: false, error: 'unavailable' };
  }
}

/** Opens the iOS share sheet with the invite text (already translated). */
export async function shareInvite(message: string): Promise<void> {
  await Share.share({ message });
}

/** The result as a native alert: success with the new end date, or why the code didn't work. */
export function showRedeemResult(t: TFunction, locale: string, result: RedeemResult): void {
  if (result.ok) {
    const date = result.proUntil ? new Date(result.proUntil).toLocaleDateString(locale, { day: 'numeric', month: 'long' }) : '';
    // Only promise the sharer a month when they actually got one (not while
    // they pay or after the 6-a-year cap).
    if (!result.friendRewarded) Alert.alert(t('referral.successPaidTitle'), t('referral.successPaidText'));
    else Alert.alert(t('referral.successTitle'), t(result.referrerRewarded ? 'referral.successText' : 'referral.successTextFriendOnly', { date }));
  } else {
    Alert.alert(t('referral.errorTitle'), t(`referral.error.${result.error}`));
  }
}
