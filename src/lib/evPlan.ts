import type { HourlyPrice } from '../providers/types';
import { calculateLandedPrice } from './landedCost';
import { findCheapestWindow, slotMinutes } from './priceUtils';

/**
 * EV charging planner (Pro): "how full do I need it, by when?" → the
 * cheapest continuous charging window before the ready-by time, from the
 * real 15-minute prices. One continuous window, because that's what a car
 * or charger app can be told ("start at 01:15"). Advisory only: Elpuls never
 * starts or stops charging (CLAUDE.md §2).
 */

/** Energy lost between the socket and the battery (typical home AC charging). */
export const CHARGING_EFFICIENCY = 0.9;
const VAT = 1.25;

export interface EvPlanInput {
  batteryKwh: number;
  fromPct: number;
  toPct: number;
  chargerKw: number;
  /** Must be charged by this moment. */
  readyBy: Date;
  now: Date;
  /** 15-minute spot prices, SEK/kWh excl. VAT (today + tomorrow when published). */
  prices: HourlyPrice[];
  /** Known fees make the cost "what you pay"; without them it's spot + VAT. */
  gridFeeSekPerKwh: number | null;
  retailerMarkupSekPerKwh: number | null;
}

export type EvPlan =
  | { status: 'full' }
  /** Not enough hours before ready-by: charge right away, reaching about `reachablePct`. */
  | { status: 'notEnoughTime'; reachablePct: number }
  /** Ready-by is after the last published price (tomorrow's prices come ~13:00). */
  | { status: 'pricesMissing' }
  | {
      status: 'ok';
      /** kWh taken from the socket. */
      kwh: number;
      hours: number;
      start: Date;
      end: Date;
      /** kr for the whole charge in the window. */
      cost: number;
      /** kr saved compared with starting right now (0 when now is best). */
      saving: number;
      /** True when the cost includes grid fee, tax and VAT; false = spot price + VAT only. */
      landed: boolean;
      /** True when the best time is right now. */
      startNow: boolean;
    };

function costOf(avgSpot: number, kwh: number, input: EvPlanInput): number {
  if (input.gridFeeSekPerKwh !== null) {
    return kwh * calculateLandedPrice(avgSpot, input.gridFeeSekPerKwh, input.retailerMarkupSekPerKwh);
  }
  return kwh * avgSpot * VAT;
}

export function planEvCharge(input: EvPlanInput): EvPlan {
  const { batteryKwh, fromPct, toPct, chargerKw, readyBy, now, prices } = input;
  if (toPct <= fromPct || batteryKwh <= 0 || chargerKw <= 0) return { status: 'full' };

  const kwh = (batteryKwh * (toPct - fromPct)) / 100 / CHARGING_EFFICIENCY;
  const sorted = [...prices].sort((a, b) => a.hour.getTime() - b.hour.getTime());
  const slot = slotMinutes(sorted);
  const slotMs = slot * 60000;
  // Whole slots: a car charging 2 h 10 min needs 9 quarter-hours, not 8.
  const slots = Math.ceil(((kwh / chargerKw) * 60) / slot);
  const hours = (slots * slot) / 60;

  // Time left until ready-by, counted from the start of the current slot.
  const nowSlotStart = Math.floor(now.getTime() / slotMs) * slotMs;
  if (readyBy.getTime() - now.getTime() < hours * 3600000) {
    const availableH = Math.max(0, (readyBy.getTime() - now.getTime()) / 3600000);
    const reachable = fromPct + ((availableH * chargerKw * CHARGING_EFFICIENCY) / batteryKwh) * 100;
    return { status: 'notEnoughTime', reachablePct: Math.min(toPct, Math.floor(reachable)) };
  }

  // Ready-by is after the last known price (tomorrow not published yet): the
  // cheap night may be in the unknown part, so don't suggest a time yet.
  const lastPriceEnd = sorted.length ? sorted[sorted.length - 1].hour.getTime() + slotMs : 0;
  if (readyBy.getTime() > lastPriceEnd) return { status: 'pricesMissing' };

  // Slots that start now or later and end by ready-by.
  const pool = sorted.filter((p) => p.hour.getTime() + slotMs > now.getTime() && p.hour.getTime() + slotMs <= readyBy.getTime());
  const window = findCheapestWindow(pool, hours, now);
  if (!window) return { status: 'notEnoughTime', reachablePct: fromPct };

  // The same charge started right away (current slot onward), for the saving.
  const fromNow = sorted.filter((p) => p.hour.getTime() >= nowSlotStart).slice(0, slots);
  const contiguousNow =
    fromNow.length === slots && fromNow[slots - 1].hour.getTime() - fromNow[0].hour.getTime() === (slots - 1) * slotMs;
  const costWindow = costOf(window.averagePrice, kwh, input);
  const costNowKr = contiguousNow ? costOf(fromNow.reduce((s, p) => s + p.price, 0) / slots, kwh, input) : null;

  return {
    status: 'ok',
    kwh,
    hours,
    start: window.start.hour,
    end: window.end,
    cost: costWindow,
    saving: costNowKr === null ? 0 : Math.max(0, costNowKr - costWindow),
    landed: input.gridFeeSekPerKwh !== null,
    startNow: window.start.hour.getTime() <= nowSlotStart,
  };
}

/** The next occurrence of hh:00 after `now` (today if still ahead, else tomorrow). */
export function nextReadyBy(now: Date, hour: number): Date {
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}
