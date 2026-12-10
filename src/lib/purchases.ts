import { AppState, Platform } from 'react-native';
import Purchases, {
  INTRO_ELIGIBILITY_STATUS,
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  type CustomerInfo,
  type PurchasesPackage,
} from 'react-native-purchases';
import { httpsCallable } from 'firebase/functions';
import { functions, isDevProject } from './firebase';
import { useUserStore } from '../stores/useUserStore';

/** RevenueCat entitlement identifier — whatever product/offering is configured in the dashboard just needs to grant this. */
export const PRO_ENTITLEMENT_ID = 'pro';

let configured = false;

const refreshProStatusCallable = httpsCallable<void, { isPro: boolean }>(functions, 'refreshProStatus');

/**
 * Why the last getCurrentOfferingPackage() call came back empty, or null if it
 * succeeded. Surfaced in small print on the paywall so a disabled subscribe
 * button in a TestFlight/release build is diagnosable without a debugger.
 */
let lastOfferingIssue: string | null = null;

export function getLastOfferingIssue(): string | null {
  return lastOfferingIssue;
}

function apiKeyForPlatform(): string | null {
  const key = Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY : process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY;
  return key && key.length > 0 ? key : null;
}

/** Last status sent to the server, so app switches don't call it every time. */
let lastServerSyncKey: string | null = null;

function syncProStatus(info: CustomerInfo): void {
  const entitlement = info.entitlements.active[PRO_ENTITLEMENT_ID] ?? null;
  const isProSubscriber = entitlement !== null;
  const syncKey = `${useUserStore.getState().uid}|${isProSubscriber}|${entitlement?.expirationDateMillis ?? ''}`;
  useUserStore.getState().setProStatus({
    isProSubscriber,
    periodType: entitlement?.periodType ?? null,
    expirationMillis: entitlement?.expirationDateMillis ?? null,
    promotional: entitlement?.store === 'PROMOTIONAL',
  });

  // Server copy for Cloud Functions (smart pushes, daily briefing). The app
  // can't write isProSubscriber itself (firestore.rules); the server checks
  // RevenueCat and writes it. Best-effort, never blocks purchase/restore.
  if (useUserStore.getState().uid && syncKey !== lastServerSyncKey) {
    lastServerSyncKey = syncKey;
    refreshProStatusCallable().catch((err) => {
      lastServerSyncKey = null;
      console.log('Failed to refresh server Pro status:', err);
    });
  }
}

/**
 * Configures RevenueCat for the signed-in user. No-ops (free tier only) when
 * no real API key is set — lets the app run normally before the external
 * RevenueCat + App Store Connect/Play Console setup exists (CLAUDE.md §12).
 * Never throws — a misconfigured/placeholder key must not block app boot.
 */
export async function configurePurchases(uid: string): Promise<void> {
  // Dev only: Pro on in the Simulator against the dev project (elpuls-dev),
  // where nothing can be bought. Needs all three: a development build, the dev
  // Firebase project and EXPO_PUBLIC_DEV_FORCE_PRO=1 (.env.development.local),
  // so it can never reach TestFlight or the App Store.
  // `=1` acts like a paying subscriber; `=promo` like free campaign Pro
  // (promotional, ends in EXPO_PUBLIC_DEV_PRO_END_DAYS days, default 20) to
  // test ProWelcomeCard / ProEndingCard (≤ 3 days shows the ending card).
  const forcePro = process.env.EXPO_PUBLIC_DEV_FORCE_PRO;
  if (__DEV__ && isDevProject && (forcePro === '1' || forcePro === 'promo')) {
    console.log(`DEV: Pro forced on (EXPO_PUBLIC_DEV_FORCE_PRO=${forcePro}).`);
    if (forcePro === 'promo') {
      const days = Number(process.env.EXPO_PUBLIC_DEV_PRO_END_DAYS ?? '20');
      useUserStore.getState().setProStatus({
        isProSubscriber: true,
        periodType: 'NORMAL',
        expirationMillis: Date.now() + (Number.isFinite(days) ? days : 20) * 24 * 60 * 60 * 1000,
        promotional: true,
      });
    } else {
      useUserStore.getState().setProStatus({ isProSubscriber: true, periodType: 'NORMAL', expirationMillis: null });
    }
    return;
  }
  const apiKey = apiKeyForPlatform();
  if (!apiKey) {
    console.log('RevenueCat: no API key configured for this platform, skipping (free tier only).');
    return;
  }

  try {
    if (configured) {
      // Already configured this session (e.g. guest → signed-in): switch the
      // RevenueCat user instead of configuring a second instance and
      // registering a duplicate listener.
      const { customerInfo } = await Purchases.logIn(uid);
      syncProStatus(customerInfo);
      refreshTrialEligibility().catch(() => {});
      return;
    }
    if (__DEV__) {
      Purchases.setLogLevel(LOG_LEVEL.DEBUG);
    }
    Purchases.configure({ apiKey, appUserID: uid });
    configured = true;
    Purchases.addCustomerInfoUpdateListener(syncProStatus);
    watchForeground();
    const info = await Purchases.getCustomerInfo();
    syncProStatus(info);
    refreshTrialEligibility().catch(() => {});
  } catch (err) {
    console.log('RevenueCat configure failed:', err);
  }
}

/** At most one fresh RevenueCat check per this many ms when the app comes back. */
const FOREGROUND_REFRESH_MS = 60 * 1000;
let lastForegroundRefresh = 0;
let watchingForeground = false;

/**
 * The SDK keeps Pro status cached for ~5 minutes, so Pro granted on the
 * server (a free-Pro campaign, a purchase on another device, a refund) didn't
 * show when the user came back to the app, e.g. by tapping the push that
 * announced it, until a full restart. On every return to the foreground we
 * drop the cache and ask RevenueCat again (throttled).
 */
function watchForeground(): void {
  if (watchingForeground) return;
  watchingForeground = true;
  AppState.addEventListener('change', (state) => {
    if (state !== 'active' || !configured) return;
    const now = Date.now();
    if (now - lastForegroundRefresh < FOREGROUND_REFRESH_MS) return;
    lastForegroundRefresh = now;
    (async () => {
      await Purchases.invalidateCustomerInfoCache();
      syncProStatus(await Purchases.getCustomerInfo());
    })().catch((err) => console.log('RevenueCat foreground refresh failed:', err));
  });
}

/**
 * Re-reads Pro from RevenueCat right away, e.g. after a referral gave this
 * user a promotional month on the server. No-op without RevenueCat.
 */
export async function refreshCustomerInfo(): Promise<void> {
  if (!configured) return;
  await Purchases.invalidateCustomerInfoCache();
  syncProStatus(await Purchases.getCustomerInfo());
}

export interface PaywallPackages {
  monthly: PurchasesPackage | null;
  /** Yearly plan; null until it exists in App Store Connect + the RevenueCat offering. */
  annual: PurchasesPackage | null;
}

/**
 * The plans to show on the paywall: the current offering's Monthly and
 * Annual packages. Monthly falls back to the first package, so this doesn't
 * break if the dashboard uses another package type. Without an Annual
 * package the paywall shows monthly only, as before. Both null if
 * RevenueCat isn't configured (no API key) or no real offering exists yet.
 */
export async function getPaywallPackages(): Promise<PaywallPackages> {
  const none = { monthly: null, annual: null };
  if (!configured) {
    lastOfferingIssue = apiKeyForPlatform() ? 'RevenueCat not configured yet' : 'No RevenueCat API key in this build';
    return none;
  }
  try {
    const offerings = await Purchases.getOfferings();
    const current = offerings.current;
    if (!current) {
      const ids = Object.keys(offerings.all);
      lastOfferingIssue = ids.length ? `No current offering (found: ${ids.join(', ')})` : 'No offerings returned';
      return none;
    }
    const annual = current.annual ?? null;
    const monthly = current.monthly ?? current.availablePackages.find((p) => p !== annual) ?? null;
    lastOfferingIssue = monthly || annual ? null : `Offering "${current.identifier}" has no packages`;
    return { monthly, annual };
  } catch (err) {
    console.log('RevenueCat getOfferings failed:', err);
    const e = err as { code?: string | number; message?: string; underlyingErrorMessage?: string };
    lastOfferingIssue = [e.code != null ? `[${e.code}]` : null, e.message, e.underlyingErrorMessage].filter(Boolean).join(' ') || String(err);
    return none;
  }
}

/** "Spara 36 %": how much cheaper a year is than 12 monthly payments, or null when it isn't. */
export function annualSavingsPercent(monthly: PurchasesPackage | null, annual: PurchasesPackage | null): number | null {
  const m = monthly?.product.price;
  const a = annual?.product.price;
  if (!m || !a) return null;
  const pct = Math.round((1 - a / (m * 12)) * 100);
  return pct >= 5 ? pct : null;
}

export async function purchasePackage(pkg: PurchasesPackage): Promise<void> {
  const { customerInfo } = await Purchases.purchasePackage(pkg);
  syncProStatus(customerInfo);
}

/** Trial length used in copy when the store gives no intro offer details. Matches App Store Connect. */
export const DEFAULT_TRIAL_DAYS = 14;

/**
 * Free-trial length in days from the store's introductory offer, or null
 * when the package has no free intro offer (e.g. the user already used it).
 */
export function getTrialDays(pkg: PurchasesPackage | null): number | null {
  const intro = pkg?.product.introPrice;
  if (!intro || intro.price !== 0) return null;
  const units = intro.periodNumberOfUnits;
  switch (intro.periodUnit) {
    case 'DAY':
      return units;
    case 'WEEK':
      return units * 7;
    case 'MONTH':
      return units * 30;
    case 'YEAR':
      return units * 365;
    default:
      return null;
  }
}

/**
 * Free-trial days this Apple ID can actually get for `pkg`, or null when
 * there is no trial for them (already used it, or no intro offer). Apple
 * doesn't allow promising a trial the user can't get (guideline 3.1.2).
 * UNKNOWN is treated as eligible, per RevenueCat's guidance, since brand-new
 * users often have no receipt yet.
 */
export async function getEligibleTrialDays(pkg: PurchasesPackage | null): Promise<number | null> {
  const days = getTrialDays(pkg);
  if (!pkg || days === null) return null;
  try {
    const id = pkg.product.identifier;
    const result = await Purchases.checkTrialOrIntroductoryPriceEligibility([id]);
    const status = result[id]?.status;
    if (status === INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_INELIGIBLE) return null;
    if (status === INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS) return null;
    return days;
  } catch (err) {
    console.log('Trial eligibility check failed:', err);
    return days;
  }
}

/** Refreshes useUserStore.trialDays so every "Try free" button tells the truth. */
export async function refreshTrialEligibility(): Promise<void> {
  if (!configured) return;
  const { monthly, annual } = await getPaywallPackages();
  // Apple's free trial is per subscription group, so monthly and yearly
  // share eligibility; check whichever exists.
  const pkg = monthly ?? annual;
  // No package (store not reachable): keep showing the default rather than
  // flipping every button to "Get Pro" on a network hiccup.
  if (!pkg) return;
  useUserStore.getState().setTrialDays(await getEligibleTrialDays(pkg));
}

/** Restores purchases; resolves true only if Pro is actually active afterwards. */
export async function restorePurchases(): Promise<boolean> {
  const info = await Purchases.restorePurchases();
  syncProStatus(info);
  return Boolean(info.entitlements.active[PRO_ENTITLEMENT_ID]);
}

/**
 * Classifies a purchase/restore error. 'otherAccount' = this Apple ID's
 * active subscription is linked to a different Elpuls account (RevenueCat
 * "Transfer if there are no active subscriptions" keeps it there), so the
 * user needs to sign in to that account instead.
 */
export function purchaseErrorKind(err: unknown): 'cancelled' | 'otherAccount' | 'other' {
  const code = String((err as { code?: string | number } | null)?.code ?? '');
  if ((err as { userCancelled?: boolean } | null)?.userCancelled || code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
    return 'cancelled';
  }
  if (
    code === PURCHASES_ERROR_CODE.RECEIPT_ALREADY_IN_USE_ERROR ||
    code === PURCHASES_ERROR_CODE.RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR
  ) {
    return 'otherAccount';
  }
  return 'other';
}

export async function openManageSubscriptions(): Promise<void> {
  await Purchases.showManageSubscriptions();
}
