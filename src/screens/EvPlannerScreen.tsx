import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import * as Notifications from 'expo-notifications';
import { IconArrowLeft, IconBellRinging, IconCalendarPlus, IconCar, IconCircleCheck } from '@tabler/icons-react-native';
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
import { Chip } from '../components/Chip';
import { PrimaryButton } from '../components/PrimaryButton';
import { SecondaryButton } from '../components/SecondaryButton';
import { PreviewRow, ProLockedCard } from '../components/ProLockedCard';

interface EvPlannerScreenProps {
  onBack: () => void;
}

const BATTERY_OPTIONS = [40, 60, 75, 90];
const FROM_OPTIONS = [10, 20, 30, 40, 50, 60, 70];
const TO_OPTIONS = [80, 90, 100];
const CHARGER_OPTIONS = [2.3, 3.7, 7.4, 11];
const READY_OPTIONS = [5, 6, 7, 8];
/** The reminder comes this long before the start, to have time to plug in. */
const REMINDER_MINUTES = 10;
const LOCALE: Record<SupportedLanguage, string> = { sv: 'sv-SE', en: 'en-GB' };

function kr(value: number, language: SupportedLanguage): string {
  return Math.round(value).toLocaleString(LOCALE[language]);
}

function OptionRow<T extends number>({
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
    <View style={styles.optionBlock}>
      <Text style={styles.optionLabel}>{label}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => (
          <Chip key={o} label={format(o)} selected={o === value} onPress={() => onChange(o)} />
        ))}
      </View>
    </View>
  );
}

/**
 * Laddplanerare (Pro): battery, how full it is, how full it should be, by
 * when → the cheapest continuous charging window, its cost and the saving vs
 * charging right away. Plus a reminder to plug in (local notification, or a
 * calendar event). Never controls the car or charger (CLAUDE.md §2).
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

  const readyLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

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
          <Card style={styles.card}>
            <OptionRow
              label={t('evPlanner.battery')}
              options={BATTERY_OPTIONS}
              value={ev.batteryKwh}
              format={(v) => `${v} kWh`}
              onChange={(v) => ev.set({ batteryKwh: v })}
            />
            <OptionRow
              label={t('evPlanner.from')}
              options={FROM_OPTIONS}
              value={ev.fromPct}
              format={(v) => `${v} %`}
              onChange={(v) => ev.set({ fromPct: v })}
            />
            <OptionRow
              label={t('evPlanner.to')}
              options={TO_OPTIONS}
              value={ev.toPct}
              format={(v) => `${v} %`}
              onChange={(v) => ev.set({ toPct: v })}
            />
            <OptionRow
              label={t('evPlanner.readyBy')}
              options={READY_OPTIONS}
              value={ev.readyHour}
              format={readyLabel}
              onChange={(v) => ev.set({ readyHour: v })}
            />
            <OptionRow
              label={t('evPlanner.charger')}
              options={CHARGER_OPTIONS}
              value={ev.chargerKw}
              format={(v) => `${v.toLocaleString(LOCALE[language])} kW`}
              onChange={(v) => ev.set({ chargerKw: v })}
            />
          </Card>

          <Card style={StyleSheet.flatten([styles.card, styles.resultCard])}>
            {/* Announced when the plan changes after a chip tap. */}
            <View accessibilityLiveRegion="polite" style={styles.resultInner}>
            {plan.status === 'full' && <Text style={styles.resultText}>{t('evPlanner.full')}</Text>}
            {plan.status === 'notEnoughTime' && (
              <Text style={styles.resultText}>
                {t('evPlanner.notEnoughTime', { to: ev.toPct, pct: plan.reachablePct, time: readyLabel(ev.readyHour) })}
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
                  {t('evPlanner.doneAt', { time: formatClock(plan.end), pct: ev.toPct, kwh: Math.round(plan.kwh) })}
                </Text>
                <View style={styles.divider} />
                <Text style={styles.resultText}>
                  {t(plan.landed ? 'evPlanner.costLanded' : 'evPlanner.costSpot', { amount: kr(plan.cost, language) })}
                </Text>
                {plan.saving >= 1 && (
                  <Text style={styles.saving}>{t('evPlanner.saving', { amount: kr(plan.saving, language) })}</Text>
                )}
                <View style={styles.actions}>
                  {canNotify &&
                    (reminderSetFor ? (
                      <View style={styles.doneRow}>
                        <IconCircleCheck size={20} color={theme.colors.positiveTealDeep} />
                        <Text style={styles.doneText}>{t('evPlanner.reminderSet', { time: formatClock(reminderSetFor) })}</Text>
                      </View>
                    ) : (
                      !plan.startNow && <PrimaryButton size="compact" label={t('evPlanner.remind')} onPress={setReminder} />
                    ))}
                  {calendarAvailable &&
                    !plan.startNow &&
                    (calendarSaved ? (
                      <View style={styles.doneRow}>
                        <IconCircleCheck size={20} color={theme.colors.positiveTealDeep} />
                        <Text style={styles.doneText}>{t('calendar.added')}</Text>
                      </View>
                    ) : (
                      <SecondaryButton size="compact" label={t('evPlanner.addCalendar')} onPress={addToCalendar} />
                    ))}
                </View>
              </>
            )}
            </View>
          </Card>

          <View style={styles.noteRow}>
            {canNotify ? (
              <IconBellRinging size={16} color={theme.colors.textSecondary} />
            ) : (
              <IconCalendarPlus size={16} color={theme.colors.textSecondary} />
            )}
            <Text style={styles.note}>{t('evPlanner.advisory')}</Text>
          </View>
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
  card: { marginBottom: 16, gap: 16 },
  optionBlock: { gap: 8 },
  optionLabel: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textPrimary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  resultCard: { gap: 8 },
  resultInner: { gap: 8 },
  resultLabel: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm, color: theme.colors.textSecondary },
  resultBig: { fontFamily: theme.typography.display, fontSize: theme.type.xxl, color: theme.colors.textPrimary },
  resultText: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textPrimary },
  saving: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.positiveTealDeep },
  divider: { height: 1, backgroundColor: theme.colors.border, marginVertical: 4 },
  actions: { gap: 10, marginTop: 8 },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  doneText: { flex: 1, fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm, color: theme.colors.textPrimary },
  noteRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  note: { flex: 1, fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
});
