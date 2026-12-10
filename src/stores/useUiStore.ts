import { create } from 'zustand';

export interface ActiveTicker {
  watts: number;
  label: string;
  /** epoch ms; elapsed time is always derived from Date.now() - startedAt */
  startedAt: number;
}

/**
 * Where the paywall was opened from, so its headline matches what the user
 * just tapped (e.g. the explainer teaser vs. the one-time offer after setup).
 */
export type PaywallSource =
  | 'onboarding'
  | 'settings'
  | 'trial'
  | 'explainer'
  | 'proTips'
  | 'stats'
  | 'recommendations'
  | 'evPlanner'
  | 'generic';

interface UiState {
  isPaywallVisible: boolean;
  paywallSource: PaywallSource;
  ticker: ActiveTicker | null;
  showPaywall: (source?: PaywallSource) => void;
  hidePaywall: () => void;
  startTicker: (watts: number, label: string) => void;
  stopTicker: () => void;
  /** Set when a tapped push should open Din plan; App switches to Översikt, Home scrolls and clears it. */
  planFocusPending: boolean;
  requestPlanFocus: () => void;
  clearPlanFocus: () => void;
  /** Set when the weekly push is tapped; App switches to Prognos and clears it. */
  forecastFocusPending: boolean;
  requestForecastFocus: () => void;
  clearForecastFocus: () => void;
  /** Set to open the "Bjud in en vän" screen (Home card, ProEndingCard, referral push); App opens it and clears this. */
  invitePending: boolean;
  requestInvite: () => void;
  clearInvite: () => void;
  /** Din plan rows added to the calendar this session (row key → true), for the ✓ on the row. Not persisted. */
  calendarAdded: Record<string, true>;
  markCalendarAdded: (key: string) => void;
}

export const useUiStore = create<UiState>((set) => ({
  isPaywallVisible: false,
  paywallSource: 'generic',
  ticker: null,
  planFocusPending: false,
  requestPlanFocus: () => set({ planFocusPending: true }),
  clearPlanFocus: () => set({ planFocusPending: false }),
  forecastFocusPending: false,
  requestForecastFocus: () => set({ forecastFocusPending: true }),
  clearForecastFocus: () => set({ forecastFocusPending: false }),
  invitePending: false,
  requestInvite: () => set({ invitePending: true }),
  clearInvite: () => set({ invitePending: false }),
  calendarAdded: {},
  markCalendarAdded: (key) => set((st) => ({ calendarAdded: { ...st.calendarAdded, [key]: true } })),
  showPaywall: (source = 'generic') => set({ isPaywallVisible: true, paywallSource: source }),
  hidePaywall: () => set({ isPaywallVisible: false }),
  startTicker: (watts, label) => set({ ticker: { watts, label, startedAt: Date.now() } }),
  stopTicker: () => set({ ticker: null }),
}));
