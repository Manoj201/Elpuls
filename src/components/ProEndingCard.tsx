import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { IconBellRinging, IconCalendarEvent, IconCalendarStats, IconCalendarWeek, IconGift, type Icon } from '@tabler/icons-react-native';
import type { SupportedLanguage } from '../i18n';
import { dateKeyOf } from '../lib/savings';
import { useNow } from '../hooks/useNow';
import { useUiStore } from '../stores/useUiStore';
import { useUserStore } from '../stores/useUserStore';
import { monthLogged, useSavingsLog } from '../stores/useSavingsLog';
import { Card } from './Card';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import { theme } from '../theme';

/** Shown in the last days of a free Pro period (campaign / promotional entitlement). */
const SHOW_DAYS_BEFORE_END = 3;
const LOCALE: Record<SupportedLanguage, string> = { sv: 'sv-SE', en: 'en-GB' };

function addDaysKey(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * "Din gratisperiod med Pro slutar på lördag": for users with free Pro from
 * a campaign (RevenueCat promotional entitlement), in its last 3 days. Says
 * what Pro gives them and that nothing happens if they do nothing; one
 * button opens the paywall (which offers Apple's free trial when eligible).
 * In-app only, so no push opt-in is needed; "Inte nu" hides it until the
 * next day.
 */
export function ProEndingCard() {
  const { t, i18n } = useTranslation();
  const language = i18n.language as SupportedLanguage;
  const now = useNow();
  const isPromo = useUserStore((s) => s.proIsPromotional);
  const endMs = useUserStore((s) => s.proExpirationMillis);
  const dismissedOn = useUserStore((s) => s.proEndingDismissedOn);
  const dismiss = useUserStore((s) => s.dismissProEnding);
  const showPaywall = useUiStore((s) => s.showPaywall);
  const requestInvite = useUiStore((s) => s.requestInvite);
  const logEntries = useSavingsLog((s) => s.entries);

  if (!isPromo || endMs === null) return null;
  const todayKey = dateKeyOf(now);
  const endKey = dateKeyOf(new Date(endMs));
  if (endMs <= now.getTime() || endKey > addDaysKey(todayKey, SHOW_DAYS_BEFORE_END) || dismissedOn === todayKey) return null;

  const when =
    endKey === todayKey
      ? t('proEnding.tonight')
      : endKey === addDaysKey(todayKey, 1)
        ? t('proEnding.tomorrow')
        : t('proEnding.onDay', {
            day: new Date(endMs).toLocaleDateString(LOCALE[language] ?? 'sv-SE', { weekday: 'long', day: 'numeric', month: 'long' }),
          });
  const logged = monthLogged(logEntries, now);

  const rows: { icon: Icon; text: string }[] = [
    { icon: IconCalendarEvent, text: t('proEnding.rowPlan') },
    { icon: IconBellRinging, text: t('proEnding.rowPushes') },
    { icon: IconCalendarWeek, text: t('proEnding.rowWeekly') },
    { icon: IconCalendarStats, text: t('proEnding.rowOutlook') },
  ];

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <IconGift size={22} color={theme.colors.accentPurpleDeep} />
        <Text style={styles.title} accessibilityRole="header">
          {t('proEnding.title', { when })}
        </Text>
      </View>
      <Text style={styles.text}>{t('proEnding.intro')}</Text>
      <View style={styles.rows}>
        {rows.map(({ icon: RowIcon, text }) => (
          <View key={text} style={styles.row}>
            <RowIcon size={18} color={theme.colors.textSecondary} />
            <Text style={styles.rowText}>{text}</Text>
          </View>
        ))}
      </View>
      {logged.count > 0 && (
        <Text style={styles.saved}>{t('proEnding.saved', { count: logged.count, amount: Math.round(logged.kr).toLocaleString(LOCALE[language] ?? 'sv-SE') })}</Text>
      )}
      <Text style={styles.note}>{t('proEnding.note')}</Text>
      <PrimaryButton label={t('proEnding.cta')} onPress={() => showPaywall('trial')} size="compact" />
      {/* Second way to keep Pro: a friend joins with your code, you both get a month. */}
      <Text style={styles.inviteLine}>{t('referral.proEndingLine')}</Text>
      <SecondaryButton label={t('referral.proEndingButton')} onPress={requestInvite} size="compact" />
      <Pressable onPress={() => dismiss(todayKey)} style={styles.later} accessibilityRole="button" hitSlop={4}>
        <Text style={styles.laterText}>{t('proEnding.later')}</Text>
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 16, gap: 12, borderColor: theme.colors.accentPurpleDeep },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontFamily: theme.typography.bodySemibold, fontSize: theme.type.lg, lineHeight: 24, color: theme.colors.textPrimary },
  text: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textSecondary },
  rows: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowText: { flex: 1, fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textPrimary },
  saved: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.positiveTealDeep },
  note: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
  inviteLine: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textSecondary, marginTop: 4 },
  later: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  laterText: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textSecondary },
});
