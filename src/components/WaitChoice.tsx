import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { IconCircleCheck } from '@tabler/icons-react-native';
import { formatClock, formatPrice } from '../lib/formatNumber';
import type { SupportedLanguage } from '../i18n';
import { savingsLogKey, useSavingsLog } from '../stores/useSavingsLog';
import { SecondaryButton } from './SecondaryButton';
import { theme } from '../theme';

interface WaitChoiceProps {
  applianceId: string;
  /** Start of the cheapest window the user would wait for. */
  windowStart: Date;
  /** kr saved compared with running it now (as shown on the card). */
  savingKr: number;
  currency: string;
}

/**
 * "Jag väntar till 02:00" under a wait suggestion. One tap logs the saving
 * (useSavingsLog, on this phone only); afterwards the row confirms it and
 * offers "Ångra". Home's savings card adds these up for the month.
 */
export function WaitChoice({ applianceId, windowStart, savingKr, currency }: WaitChoiceProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as SupportedLanguage;
  const logged = useSavingsLog((s) => s.entries[savingsLogKey(applianceId)]);
  const logWait = useSavingsLog((s) => s.logWait);
  const undo = useSavingsLog((s) => s.undo);
  const time = formatClock(windowStart);

  if (logged) {
    const loggedTime = formatClock(new Date(logged.windowStart));
    return (
      <View style={styles.done} accessibilityLiveRegion="polite">
        <IconCircleCheck size={20} color={theme.colors.positiveTealDeep} />
        <Text style={styles.doneText}>
          {t('savingsLog.done', { time: loggedTime, amount: formatPrice(logged.kr, language), currency })}
        </Text>
        <Pressable
          onPress={() => undo(applianceId)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('savingsLog.undoA11y')}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Text style={styles.undo}>{t('savingsLog.undo')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <SecondaryButton
      size="compact"
      label={t('savingsLog.wait', { time })}
      onPress={() => logWait({ applianceId, kr: savingKr, windowStart: windowStart.toISOString() })}
      style={styles.button}
    />
  );
}

const styles = StyleSheet.create({
  button: { marginTop: 12 },
  done: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, minHeight: 40 },
  doneText: { flex: 1, fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textPrimary },
  undo: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.sm, color: theme.colors.accentPurpleDeep },
  pressed: { opacity: 0.6 },
});
