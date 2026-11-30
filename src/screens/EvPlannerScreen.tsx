import { useEffect, useMemo, useState } from 'react';
import { LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import * as Notifications from 'expo-notifications';
import {
  IconArrowLeft,
  IconCar,
  IconChevronDown,
  IconChevronUp,
  IconCircleCheck,
  IconMinus,
  IconPlus,
} from '@tabler/icons-react-native';
import type { SupportedLanguage } from '../i18n';
import { nextReadyBy, planEvCharge } from '../lib/evPlan';
import { formatClock } from '../lib/formatNumber';
import { addPlanEventToCalendar, calendarAvailable } from '../lib/planCalendar';
import { getPushPermission } from '../lib/notifications';
import { useNow } from '../hooks/useNow';
import { useCountryStore } from '../stores/useCountryStore';
import { useEvPlanStore } from '../stores/useEvPlanStore';
import { usePriceStore } from '../stores/usePriceStore';
import { useUserStore } from '../stores/useUserStore';
import { theme } from '../theme';
import { Card } from '../components/Card';
import { PrimaryButton } from '../components/PrimaryButton';
import { SecondaryButton } from '../components/SecondaryButton';
import { PreviewRow, ProLockedCard } from '../components/ProLockedCard';

interface EvPlannerScreenProps {
  onBack: () => void;
}

const BATTERY_OPTIONS = [40, 60, 75, 90];
const TO_OPTIONS = [80, 90, 100];
const CHARGER_OPTIONS = [2.3, 3.7, 7.4, 11];
const READY_OPTIONS = [5, 6, 7, 8];
const FROM_STEP = 5;
const FROM_MAX = 95;
/** The reminder comes this long before the start, to have time to plug in. */
const REMINDER_MINUTES = 10;
const LOCALE: Record<SupportedLanguage, string> = { sv: 'sv-SE', en: 'en-GB' };

function kr(value: number, language: SupportedLanguage): string {
  return Math.round(value).toLocaleString(LOCALE[language]);
}

const clockOfHour = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * A row of choices drawn as 44 pt pill buttons (touch-target-size), announced
 * as a radio group with the selected one (screen readers), wrapping instead
 * of shrinking (chip-collection-reflow).
 */
function Choices<T extends number>({
  label,
  options,
  value,
  format,
  onChange,
}: {
  label: string;
  options: T[];
  value: T;
  format: (v: T) => string;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => {
          const selected = o === value;
          return (
            <Pressable
              key={o}
              onPress={() => onChange(o)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={({ pressed }) => [styles.choice, selected && styles.choiceSelected, pressed && styles.pressed]}
            >
              <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{format(o)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** "Laddad nu": one big number with − / + (5 % steps) instead of seven chips. */
function PercentStepper({ value, max, onChange }: { value: number; max: number; onChange: (v: number) => void }) {
  const { t } = useTranslation();
  const down = () => onChange(Math.max(0, value - FROM_STEP));
  const up = () => onChange(Math.min(max, value + FROM_STEP));
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{t('evPlanner.from')}</Text>
      <View
        style={styles.stepper}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t('evPlanner.from')}
        accessibilityValue={{ text: `${value} %` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'increment' ? up() : down())}
      >
        <Pressable onPress={down} disabled={value <= 0} style={({ pressed }) => [styles.stepButton, value <= 0 && styles.disabled, pressed && styles.pressed]}>
          <IconMinus size={22} color={theme.colors.textPrimary} />
        </Pressable>
        <Text style={styles.stepValue}>{value} %</Text>
        <Pressable onPress={up} disabled={value >= max} style={({ pressed }) => [styles.stepButton, value >= max && styles.disabled, pressed && styles.pressed]}>
          <IconPlus size={22} color={theme.colors.textPrimary} />
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Now → ready-by on one line, with the charging window marked: shows at a
 * glance that the car charges later, while power is cheap. Decorative; the
 * text above says the same in words.
 */
function Timeline({ now, start, end, readyBy }: { now: Date; start: Date; end: Date; readyBy: Date }) {
  const { t } = useTranslation();
  const span = Math.max(1, readyBy.getTime() - now.getTime());
  const left = Math.min(100, Math.max(0, ((start.getTime() - now.getTime()) / span) * 100));
  const width = Math.max(3, Math.min(100 - left, ((end.getTime() - start.getTime()) / span) * 100));
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.timeline}>
      <View style={styles.track}>
        <View style={[styles.window, { left: `${left}%`, width: `${width}%` }]} />
      </View>
      <View style={styles.timelineLabels}>
        <Text style={styles.timelineLabel}>{t('evPlanner.timelineNow')}</Text>
        <Text style={styles.timelineLabel}>{t('evPlanner.timelineReady', { time: formatClock(readyBy) })}</Text>
      </View>
    </View>
  );
}

/**
 * Laddplanerare (Pro). The answer comes first (content-priority): when to
 * start, when it's done, what it costs and saves, then the reminder. Below
 * it the three things that change from night to night (how full now, how
 * full, by when); battery and charger are set once and folded away
 * (progressive-disclosure). Never controls the car or charger (CLAUDE.md §2).
 */
export function EvPlannerScreen({ onBack }: EvPlannerScreenProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as SupportedLanguage;
  const isPro = useUserStore((s) => s.isProSubscriber);
  const gridFee = useUserStore((s) => s.gridFeeVariableSekPerKwh);
  const markup = useUserStore((s) => s.retailerMarkupSekPerKwh);
  const zone = useCountryStore((s) => s.zone);
  const { todayPrices, tomorrowPrices, fetchPrices } = usePriceStore();
  const ev = useEvPlanStore();
  const now = useNow();
  const [canNotify, setCanNotify] = useState(false);
  const [calendarSaved, setCalendarSaved] = useState(false);
  const [carOpen, setCarOpen] = useState(false);

  useEffect(() => {
    fetchPrices(zone);
  }, [fetchPrices, zone]);

  useEffect(() => {
    getPushPermission()
      .then((p) => setCanNotify(p === 'granted'))
      .catch(() => setCanNotify(false));
  }, []);

  const readyBy = useMemo(() => nextReadyBy(now, ev.readyHour), [now, ev.readyHour]);
  const plan = useMemo(
    () =>
      planEvCharge({
        batteryKwh: ev.batteryKwh,
        fromPct: ev.fromPct,
        toPct: ev.toPct,
        chargerKw: ev.chargerKw,
        readyBy,
        now,
        prices: [...todayPrices, ...tomorrowPrices],
        gridFeeSekPerKwh: gridFee,
        retailerMarkupSekPerKwh: markup,
      }),
    [ev.batteryKwh, ev.fromPct, ev.toPct, ev.chargerKw, readyBy, now, todayPrices, tomorrowPrices, gridFee, markup],
  );

  // A changed plan makes the "added to calendar" tick stale.
  const planKey = plan.status === 'ok' ? `${plan.start.getTime()}-${plan.end.getTime()}` : plan.status;
  useEffect(() => setCalendarSaved(false), [planKey]);

  const reminderSetFor =
    plan.status === 'ok' && ev.reminderAt !== null && ev.reminderAt === plan.start.getTime() - REMINDER_MINUTES * 60000
      ? new Date(ev.reminderAt)
      : null;

  async function setReminder() {
    if (plan.status !== 'ok') return;
    if (ev.reminderId) await Notifications.cancelScheduledNotificationAsync(ev.reminderId).catch(() => undefined);
    const at = new Date(Math.max(plan.start.getTime() - REMINDER_MINUTES * 60000, Date.now() + 60000));
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: t('evPlanner.reminderTitle'),
        body: t('evPlanner.reminderBody', { start: formatClock(plan.start), end: formatClock(plan.end) }),
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
    });
    ev.set({ reminderId: id, reminderAt: plan.start.getTime() - REMINDER_MINUTES * 60000 });
  }

  async function addToCalendar() {
    if (plan.status !== 'ok') return;
    const result = await addPlanEventToCalendar({
      title: t('evPlanner.calendarTitle'),
      notes: t('evPlanner.calendarNotes', { pct: ev.toPct }),
      start: plan.start,
      end: plan.end,
      night: false,
    });
    if (result === 'saved') setCalendarSaved(true);
  }

  const kw = ev.chargerKw.toLocaleString(LOCALE[language]);
  const CarChevron = carOpen ? IconChevronUp : IconChevronDown;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} hitSlop={8} style={styles.backRow} accessibilityRole="button" accessibilityLabel={t('common.back')}>
        <IconArrowLeft size={20} color={theme.colors.textSecondary} />
      </Pressable>
      <Text style={styles.title} accessibilityRole="header">
        {t('evPlanner.title')}
      </Text>
      <Text style={styles.subtitle}>{t('evPlanner.subtitle')}</Text>

      {!isPro ? (
        <ProLockedCard
          icon={IconCar}
          title={t('evPlanner.lockedTitle')}
          subtitle={t('evPlanner.lockedSubtitle')}
          source="evPlanner"
          preview={
            <View>
              <PreviewRow label={t('evPlanner.sample.startLabel')} value={t('evPlanner.sample.start')} />
              <PreviewRow label={t('evPlanner.sample.costLabel')} value={t('evPlanner.sample.cost')} />
              <PreviewRow label={t('evPlanner.sample.savingLabel')} value={t('evPlanner.sample.saving')} />
            </View>
          }
        />
      ) : (
        <>
          {/* The answer first. Announced when a choice below changes it. */}
          <Card style={styles.card}>
            <View accessibilityLiveRegion="polite" style={styles.result}>
              {plan.status === 'full' && <Text style={styles.resultText}>{t('evPlanner.full')}</Text>}
              {plan.status === 'notEnoughTime' && (
                <Text style={styles.resultText}>
                  {t('evPlanner.notEnoughTime', { to: ev.toPct, pct: plan.reachablePct, time: clockOfHour(ev.readyHour) })}
                </Text>
              )}
              {plan.status === 'pricesMissing' && <Text style={styles.resultText}>{t('evPlanner.pricesMissing')}</Text>}
              {plan.status === 'ok' && (
                <>
                  <Text style={styles.resultLabel}>{t('evPlanner.startLabel')}</Text>
                  <Text style={styles.resultBig}>
                    {plan.startNow ? t('evPlanner.startNow') : t('evPlanner.startAt', { time: formatClock(plan.start) })}
                  </Text>
                  <Text style={styles.resultText}>
                    {t('evPlanner.doneAt', { time: formatClock(plan.end), from: ev.fromPct, to: ev.toPct })}
                  </Text>
                  <Timeline now={now} start={plan.start} end={plan.end} readyBy={readyBy} />
                  <View style={styles.costRow}>
                    <Text style={styles.costLabel}>{t('evPlanner.costLabel')}</Text>
                    <Text style={styles.costValue}>{t('evPlanner.costValue', { amount: kr(plan.cost, language) })}</Text>
                  </View>
                  {plan.saving >= 1 && (
                    <Text style={styles.saving}>{t('evPlanner.saving', { amount: kr(plan.saving, language) })}</Text>
                  )}
                  <Text style={styles.costNote}>{t(plan.landed ? 'evPlanner.costLanded' : 'evPlanner.costSpot')}</Text>

                  {!plan.startNow && (
                    <View style={styles.actions}>
                      {canNotify &&
                        (reminderSetFor ? (
                          <View style={styles.doneRow}>
                            <IconCircleCheck size={20} color={theme.colors.positiveTealDeep} />
                            <Text style={styles.doneText}>{t('evPlanner.reminderSet', { time: formatClock(reminderSetFor) })}</Text>
                          </View>
                        ) : (
                          <PrimaryButton size="compact" label={t('evPlanner.remind')} onPress={setReminder} />
                        ))}
                      {calendarAvailable &&
                        (calendarSaved ? (
                          <View style={styles.doneRow}>
                            <IconCircleCheck size={20} color={theme.colors.positiveTealDeep} />
                            <Text style={styles.doneText}>{t('calendar.added')}</Text>
                          </View>
                        ) : (
                          <SecondaryButton size="compact" label={t('evPlanner.addCalendar')} onPress={addToCalendar} />
                        ))}
                    </View>
                  )}
                </>
              )}
            </View>
          </Card>

          {/* What changes from night to night. */}
          <Card style={styles.card}>
            <PercentStepper value={ev.fromPct} max={FROM_MAX} onChange={(v) => ev.set({ fromPct: v })} />
            <Choices
              label={t('evPlanner.to')}
              options={TO_OPTIONS}
              value={ev.toPct}
              format={(v) => `${v} %`}
              onChange={(v) => ev.set({ toPct: v })}
            />
            <Choices
              label={t('evPlanner.readyBy')}
              options={READY_OPTIONS}
              value={ev.readyHour}
              format={clockOfHour}
              onChange={(v) => ev.set({ readyHour: v })}
            />
          </Card>

          {/* Set once: folded, with the current values in the row. */}
          <Card style={styles.card}>
            <Pressable
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setCarOpen((o) => !o);
              }}
              accessibilityRole="button"
              accessibilityState={{ expanded: carOpen }}
              style={({ pressed }) => [styles.foldRow, pressed && styles.pressed]}
            >
              <View style={styles.foldText}>
                <Text style={styles.fieldLabel}>{t('evPlanner.carTitle')}</Text>
                <Text style={styles.foldSummary}>{t('evPlanner.carSummary', { battery: ev.batteryKwh, kw })}</Text>
              </View>
              <CarChevron size={20} color={theme.colors.textSecondary} />
            </Pressable>
            {carOpen && (
              <>
                <Choices
                  label={t('evPlanner.battery')}
                  options={BATTERY_OPTIONS}
                  value={ev.batteryKwh}
                  format={(v) => `${v} kWh`}
                  onChange={(v) => ev.set({ batteryKwh: v })}
                />
                <Choices
                  label={t('evPlanner.charger')}
                  options={CHARGER_OPTIONS}
                  value={ev.chargerKw}
                  format={(v) => `${v.toLocaleString(LOCALE[language])} kW`}
                  onChange={(v) => ev.set({ chargerKw: v })}
                />
                <Text style={styles.hint}>{t('evPlanner.carHint')}</Text>
              </>
            )}
          </Card>

          <Text style={styles.note}>{t('evPlanner.advisory')}</Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 60, paddingBottom: 40 },
  backRow: { marginBottom: 12, alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  title: { fontFamily: theme.typography.display, fontSize: theme.type.xl, color: theme.colors.textPrimary },
  subtitle: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textSecondary, marginTop: 4, marginBottom: 20 },
  card: { marginBottom: 16, gap: 20 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.35 },

  result: { gap: 8 },
  resultLabel: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm, color: theme.colors.textSecondary },
  resultBig: { fontFamily: theme.typography.display, fontSize: theme.type.xxl, color: theme.colors.textPrimary, fontVariant: ['tabular-nums'] },
  resultText: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textPrimary },
  timeline: { marginTop: 8, marginBottom: 4 },
  track: { height: 10, borderRadius: 5, backgroundColor: theme.colors.surfaceElevated, overflow: 'hidden' },
  window: { position: 'absolute', top: 0, bottom: 0, borderRadius: 5, backgroundColor: theme.colors.positiveTeal },
  timelineLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  timelineLabel: { fontFamily: theme.typography.body, fontSize: theme.type.xs, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
  costRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 8 },
  costLabel: { fontFamily: theme.typography.body, fontSize: theme.type.md, color: theme.colors.textSecondary },
  costValue: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.lg, color: theme.colors.textPrimary, fontVariant: ['tabular-nums'] },
  saving: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.positiveTealDeep },
  costNote: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
  actions: { gap: 10, marginTop: 8 },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  doneText: { flex: 1, fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textPrimary },

  field: { gap: 10 },
  fieldLabel: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textPrimary },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 16,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceSelected: { backgroundColor: theme.colors.accentPurpleSoft, borderColor: theme.colors.accentPurple },
  choiceText: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
  choiceTextSelected: { color: theme.colors.accentPurpleDeep, fontFamily: theme.typography.bodySemibold },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  stepButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: { minWidth: 88, textAlign: 'center', fontFamily: theme.typography.display, fontSize: theme.type.xl, color: theme.colors.textPrimary, fontVariant: ['tabular-nums'] },

  foldRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  foldText: { flex: 1, gap: 2 },
  foldSummary: { fontFamily: theme.typography.body, fontSize: theme.type.sm, color: theme.colors.textSecondary },
  hint: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
  note: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
});
