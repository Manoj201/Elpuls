import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { findCheapestWindow, type PriceHour } from './priceUtils';
import { dishwasherHour } from './appliances';
import { householdAppliances, resolvePrefs, type HouseholdAppliance, type NotificationPrefs } from './smartPushes';
import { addDays } from './priceHistory';
import { isProUser } from './proStatus';
import { sendExpoPushToUid } from './sendPriceNotifications';
import { resolveServerLanguage, zoneArea, type ServerLanguage } from './pushCopy';

/**
 * "Din vecka" (Pro): one push on Sunday at 18:00 with the week that just
 * ended. Three short facts, all calculated, no AI text:
 *  1. the week's average spot price in the user's area vs the week before,
 *  2. the household's possible saving this week (same estimate as the app's
 *     "Möjlig besparing" card, src/lib/savings.ts),
 *  3. whether the coming days look cheaper or dearer than this week and the
 *     likely cheapest of them, only when the outlook is shown for the zone.
 * Tapping it opens Prognos (kind 'weekly'), which shows the past week and
 * the coming days. Off with the "Veckosammanfattning" switch in Notiser.
 */

const SWEDISH_ZONES = ['SE1', 'SE2', 'SE3', 'SE4'];
const SEND_HOUR = 18;
const VAT = 1.25;

const stockholmDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm' });
const stockholmHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hour: 'numeric', hourCycle: 'h23' });

function hourOf(iso: string): number {
  return Number(stockholmHour.format(new Date(iso)));
}

// ---- Saving estimate: server copy of src/lib/savings.ts (keep in sync) ----

export const EVENING_PEAK_START = 17;
export const EVENING_PEAK_END = 20;
const AWAKE_START = 7;
const AWAKE_END = 22;
export const USES_PER_WEEK: Record<string, number> = {
  dishwasher: 5,
  washing_machine: 4,
  dryer: 3,
  ev: 10,
  sauna: 1,
  pool_heater: 7,
};
const UNKNOWN_USES_PER_WEEK = 3;

/** Estimated kr saved (incl. VAT) on one day of spot prices (SEK/kWh excl. VAT), vs running at 17–20. */
export function estimateDaySaving(prices: PriceHour[], household: HouseholdAppliance[]): number {
  const evening = prices.filter((p) => {
    const h = hourOf(p.hour);
    return h >= EVENING_PEAK_START && h < EVENING_PEAK_END;
  });
  if (evening.length === 0) return 0;
  const eveningAvg = evening.reduce((s, p) => s + p.price, 0) / evening.length;
  const awake = prices.filter((p) => {
    const h = hourOf(p.hour);
    return h >= AWAKE_START && h < AWAKE_END;
  });

  let total = 0;
  for (const a of household) {
    const base = a.nightFriendly ? prices : awake;
    const pool = a.kind === 'dishwasher' ? base.filter((p) => dishwasherHour(hourOf(p.hour))) : base;
    const window = findCheapestWindow(pool, a.durationHours, new Date(0));
    if (!window) continue;
    const perRun = a.kwh * (eveningAvg - window.averagePrice) * VAT;
    if (perRun <= 0) continue;
    total += perRun * ((USES_PER_WEEK[a.kind] ?? UNKNOWN_USES_PER_WEEK) / 7);
  }
  return total;
}

// ---- Copy ----

export interface WeeklyFacts {
  zone: string;
  /** Average spot price this week and the week before, öre/kWh excl. VAT. */
  weekOre: number;
  prevWeekOre: number | null;
  /** Possible saving this week, kr incl. VAT; null when too small to mention. */
  savingKr: number | null;
  /** The coming days (outlook, days 2–5) vs this week, or null when the outlook isn't shown for the zone. */
  ahead: Ahead | null;
}

export interface Ahead {
  trend: 'cheaper' | 'same' | 'dearer';
  /** YYYY-MM-DD of the likely cheapest of those days. */
  bestDay: string;
}

/** Below this the saving line is left out (not worth a sentence). */
const MIN_SAVING_KR = 5;
/** Changes smaller than this are "about the same". */
const SAME_WEEK_PCT = 5;
/** The coming days count as cheaper/dearer than this week only beyond ±10 % (the forecast's own uncertainty). */
const AHEAD_TREND_PCT = 10;

function weekdayName(language: ServerLanguage, dateKey: string): string {
  return new Date(`${dateKey}T12:00:00Z`).toLocaleDateString(language === 'sv' ? 'sv-SE' : 'en-GB', {
    weekday: 'long',
    timeZone: 'Europe/Stockholm',
  });
}

export function weeklyCopy(language: ServerLanguage, f: WeeklyFacts): { title: string; body: string } {
  const area = zoneArea(language, f.zone);
  const pct = f.prevWeekOre ? Math.round(((f.weekOre - f.prevWeekOre) / f.prevWeekOre) * 100) : null;
  const parts: string[] = [];

  if (language === 'sv') {
    const change =
      pct === null
        ? ''
        : Math.abs(pct) < SAME_WEEK_PCT
          ? ', ungefär som veckan innan'
          : pct < 0
            ? `, ${-pct} % lägre än veckan innan`
            : `, ${pct} % högre än veckan innan`;
    parts.push(`Spotpriset i ${area} låg i snitt på ${f.weekOre} öre/kWh i veckan${change}.`);
    if (f.savingKr !== null) parts.push(`Möjlig besparing i veckan: ca ${f.savingKr} kr om disk, tvätt och annat kördes på de billiga tiderna.`);
    if (f.ahead) {
      const trend = { cheaper: 'billigare än', same: 'ungefär som', dearer: 'dyrare än' }[f.ahead.trend];
      parts.push(`Enligt prognosen blir elen de närmaste dagarna troligen ${trend} i veckan, billigast på ${weekdayName('sv', f.ahead.bestDay)}.`);
    }
    return { title: 'Din vecka med Elpuls', body: parts.join(' ') };
  }

  const change =
    pct === null
      ? ''
      : Math.abs(pct) < SAME_WEEK_PCT
        ? ', about the same as the week before'
        : pct < 0
          ? `, ${-pct}% lower than the week before`
          : `, ${pct}% higher than the week before`;
  parts.push(`The spot price in ${area} averaged ${f.weekOre} öre/kWh this week${change}.`);
  if (f.savingKr !== null) parts.push(`Possible saving this week: about ${f.savingKr} kr if dishes, laundry and the rest ran at the cheap times.`);
  if (f.ahead) {
    const trend = { cheaper: 'cheaper than', same: 'about the same as', dearer: 'dearer than' }[f.ahead.trend];
    parts.push(`According to the forecast, the coming days will likely be ${trend} this week, cheapest on ${weekdayName('en', f.ahead.bestDay)}.`);
  }
  return { title: 'Your week with Elpuls', body: parts.join(' ') };
}

// ---- Data ----

interface ZoneWeek {
  /** Each day's prices, the 7 days ending today (oldest first); days without stored prices are left out. */
  days: PriceHour[][];
  weekOre: number;
  prevWeekOre: number | null;
  ahead: Ahead | null;
}

function dayAverage(hours: PriceHour[]): number | null {
  return hours.length ? hours.reduce((s, h) => s + h.price, 0) / hours.length : null;
}

export async function loadZoneWeek(db: Firestore, zone: string, today: string): Promise<ZoneWeek | null> {
  const keys = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const snaps = await Promise.all(keys.map((k) => db.collection('prices').doc(`SE-${zone}-${k}`).get()));
  const hoursOf = snaps.map((s) => ((s.data()?.hours as PriceHour[] | undefined) ?? []));
  const prev = hoursOf.slice(0, 7).map(dayAverage).filter((v): v is number => v !== null);
  const week = hoursOf.slice(7);
  const weekAvgs = week.map(dayAverage).filter((v): v is number => v !== null);
  // A week with gaps would give a misleading average: need at least 6 of 7 days.
  if (weekAvgs.length < 6) return null;
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

  // The coming days, from the outlook made today at 15:00 (only the days it
  // calls fairly sure, 2–5 days ahead), compared with this week's average:
  // "dearer than today" alone would mislead on a Sunday, a cheap weekend day.
  const weekAvg = mean(weekAvgs);
  let ahead: Ahead | null = null;
  const outlook = (await db.collection('outlooks').doc(`SE-${zone}-${today}`).get()).data() as
    | { show?: boolean; days?: { date: string; mid: number; uncertain: boolean }[] }
    | undefined;
  const sure = outlook?.show && Array.isArray(outlook.days) ? outlook.days.filter((d) => !d.uncertain) : [];
  if (sure.length > 0) {
    const best = sure.reduce((b, d) => (d.mid < b.mid ? d : b));
    const change = (mean(sure.map((d) => d.mid)) - weekAvg) / weekAvg;
    const trend = change <= -AHEAD_TREND_PCT / 100 ? 'cheaper' : change >= AHEAD_TREND_PCT / 100 ? 'dearer' : 'same';
    ahead = { trend, bestDay: best.date };
  }

  return {
    days: week.filter((h) => h.length > 0),
    weekOre: Math.round(weekAvg * 100),
    prevWeekOre: prev.length >= 6 ? Math.round(mean(prev) * 100) : null,
    ahead,
  };
}

function isQuiet(hour: number, prefs: NotificationPrefs): boolean {
  return prefs.quietStartHour > prefs.quietEndHour
    ? hour >= prefs.quietStartHour || hour < prefs.quietEndHour
    : hour >= prefs.quietStartHour && hour < prefs.quietEndHour;
}

export const sendWeeklySummaries = onSchedule(
  { schedule: `0 ${SEND_HOUR} * * 0`, timeZone: 'Europe/Stockholm', timeoutSeconds: 300 },
  async () => {
    const db = getFirestore();
    const today = stockholmDate.format(new Date());
    let sent = 0;

    for (const zone of SWEDISH_ZONES) {
      const week = await loadZoneWeek(db, zone, today);
      if (!week) {
        logger.warn(`Weekly summary: not enough price days for ${zone}, skipping.`);
        continue;
      }
      const subs = await db.collection('pushSubscriptions').where('zone', '==', zone).get();

      for (const sub of subs.docs) {
        const uid = sub.id;
        try {
          const user = (await db.collection('users').doc(uid).get()).data();
          if (!user || !isProUser(user)) continue;
          const prefs = resolvePrefs(user.notificationPrefs);
          // Missing = on (older profiles), like the other switches.
          if ((user.notificationPrefs as { weeklySummary?: boolean } | undefined)?.weeklySummary === false) continue;
          if (isQuiet(SEND_HOUR, prefs)) continue;

          const language = resolveServerLanguage(user.language);
          const appliancesSnap = await db.collection('users').doc(uid).collection('appliances').get();
          const registered = appliancesSnap.docs.map((d) => {
            const a = d.data();
            return { id: d.id, label: String(a.label ?? ''), watts: Number(a.watts ?? 0), durationHours: a.durationHours as number | undefined };
          });
          // Same household as the app's savings card: muting a push doesn't change the estimate.
          const household = householdAppliances(language, user, registered, { ...prefs, mutedAppliances: [] });
          const saving = Math.round(week.days.reduce((s, d) => s + estimateDaySaving(d, household), 0));

          const { title, body } = weeklyCopy(language, {
            zone,
            weekOre: week.weekOre,
            prevWeekOre: week.prevWeekOre,
            savingKr: saving >= MIN_SAVING_KR ? saving : null,
            ahead: week.ahead,
          });
          if (await sendExpoPushToUid(db, uid, title, body, { kind: 'weekly', zone, dateKey: today })) sent++;
        } catch (err) {
          // One broken profile must not stop everyone else's summary.
          logger.error(`Weekly summary failed for uid ${uid}: ${err}`);
        }
      }
    }
    logger.info(`Weekly summary: ${sent} sent.`);
  },
);
