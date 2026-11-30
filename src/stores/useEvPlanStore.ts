import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * The EV charging planner's inputs, remembered on this phone so the next
 * plan is one tap away. Nothing here is sent anywhere.
 */
interface EvPlanState {
  batteryKwh: number;
  fromPct: number;
  toPct: number;
  chargerKw: number;
  /** Ready by this hour (next occurrence). */
  readyHour: number;
  /** Local reminder scheduled for the current plan, if any. */
  reminderId: string | null;
  reminderAt: number | null;
  set: (changes: Partial<Omit<EvPlanState, 'set' | 'reset'>>) => void;
  reset: () => void;
}

const DEFAULTS = {
  batteryKwh: 60,
  fromPct: 30,
  toPct: 80,
  // A typical Swedish home wallbox (16 A, 3-phase).
  chargerKw: 11,
  readyHour: 7,
  reminderId: null,
  reminderAt: null,
};

export const useEvPlanStore = create<EvPlanState>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      set: (changes) => set(changes),
      reset: () => set(DEFAULTS),
    }),
    { name: 'elpuls-ev-plan', version: 1, storage: createJSONStorage(() => AsyncStorage) },
  ),
);
