import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { dateKeyOf } from '../lib/savings';

/**
 * "Jag väntar till 02:00": savings the user chose to make in Kostnadskoll /
 * Apparattips. Elpuls can't see what actually ran, so this counts the user's
 * own choices: the saving the card showed at the moment they tapped (spot
 * price difference, same figure as "Spara X kr genom att vänta").
 *
 * Kept on this phone only (AsyncStorage), never uploaded: no extra personal
 * data in Firestore. Cleared on sign-out / account deletion with the rest of
 * the local state (`reset`). One entry per appliance and day; tapping again
 * the same day replaces it, "Ångra" removes it.
 */
export interface SavingsLogEntry {
  /** YYYY-MM-DD (Stockholm) the choice was made. */
  date: string;
  applianceId: string;
  /** kr saved compared with running it right now. */
  kr: number;
  /** ISO start of the window the user waits for. */
  windowStart: string;
}

interface SavingsLogState {
  entries: Record<string, SavingsLogEntry>;
  logWait: (entry: Omit<SavingsLogEntry, 'date'>, now?: Date) => void;
  undo: (applianceId: string, now?: Date) => void;
  reset: () => void;
}

/** Old entries are dropped after this many days. */
const KEEP_DAYS = 400;

export function savingsLogKey(applianceId: string, now: Date = new Date()): string {
  return `${dateKeyOf(now)}|${applianceId}`;
}

export const useSavingsLog = create<SavingsLogState>()(
  persist(
    (set) => ({
      entries: {},
      logWait: (entry, now = new Date()) =>
        set((state) => {
          const cutoff = dateKeyOf(new Date(now.getTime() - KEEP_DAYS * 86400000));
          const entries: Record<string, SavingsLogEntry> = {};
          for (const [k, v] of Object.entries(state.entries)) if (v.date >= cutoff) entries[k] = v;
          entries[savingsLogKey(entry.applianceId, now)] = { ...entry, kr: Math.max(0, entry.kr), date: dateKeyOf(now) };
          return { entries };
        }),
      undo: (applianceId, now = new Date()) =>
        set((state) => {
          const entries = { ...state.entries };
          delete entries[savingsLogKey(applianceId, now)];
          return { entries };
        }),
      reset: () => set({ entries: {} }),
    }),
    { name: 'elpuls-savings-log', version: 1, storage: createJSONStorage(() => AsyncStorage) },
  ),
);

/** kr and number of choices in the month of `now` (Stockholm). */
export function monthLogged(entries: Record<string, SavingsLogEntry>, now: Date): { kr: number; count: number } {
  const prefix = dateKeyOf(now).slice(0, 8);
  let kr = 0;
  let count = 0;
  for (const e of Object.values(entries)) {
    if (e.date.startsWith(prefix)) {
      kr += e.kr;
      count++;
    }
  }
  return { kr, count };
}
