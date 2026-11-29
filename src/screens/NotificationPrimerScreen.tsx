import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { IconBell, IconBolt, IconCalendarEvent, IconMoon, type Icon } from '@tabler/icons-react-native';
import { requestPushPermission } from '../lib/notifications';
import { syncPushSubscription } from '../hooks/usePushRegistration';
import { PrimaryButton } from '../components/PrimaryButton';
import { theme } from '../theme';

interface NotificationPrimerScreenProps {
  onDone: () => void;
}

/**
 * Shown once after setup, before Apple's "Allow notifications?" question,
 * and only while iOS hasn't asked yet. Says what Elpuls sends and how often,
 * so the consent is informed (GDPR) and people know what they say yes to.
 * "Inte nu" skips without asking iOS, so the question is still available
 * later from the Notiser screen.
 */
export function NotificationPrimerScreen({ onDone }: NotificationPrimerScreenProps) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);

  async function handleEnable() {
    setAsking(true);
    try {
      if ((await requestPushPermission()) === 'granted') await syncPushSubscription();
    } catch (err) {
      console.log('Notification permission request failed:', err);
    } finally {
      setAsking(false);
      onDone();
    }
  }

  const rows: { icon: Icon; text: string }[] = [
    { icon: IconCalendarEvent, text: t('pushPrimer.rowPrices') },
    { icon: IconBell, text: t('pushPrimer.rowAlerts') },
    { icon: IconBolt, text: t('pushPrimer.rowPro') },
    { icon: IconMoon, text: t('pushPrimer.rowQuiet') },
  ];

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.iconWrap} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <IconBell size={32} color={theme.colors.accentPurpleDeep} />
        </View>
        <Text style={styles.title} accessibilityRole="header">
          {t('pushPrimer.title')}
        </Text>
        <Text style={styles.text}>{t('pushPrimer.text')}</Text>
        <View style={styles.card}>
          {rows.map(({ icon: RowIcon, text }) => (
            <View key={text} style={styles.row}>
              <RowIcon size={22} color={theme.colors.textSecondary} />
              <Text style={styles.rowText}>{text}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.note}>{t('pushPrimer.note')}</Text>
      </ScrollView>
      <View style={styles.footer}>
        <PrimaryButton label={t('pushPrimer.enable')} onPress={handleEnable} loading={asking} />
        <Pressable onPress={onDone} disabled={asking} style={styles.later} accessibilityRole="button">
          <Text style={styles.laterText}>{t('pushPrimer.later')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: 60 },
  content: { flexGrow: 1, paddingHorizontal: 24, paddingVertical: 16, justifyContent: 'center' },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: theme.radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.accentPurpleSoft,
    marginBottom: 24,
  },
  title: { fontFamily: theme.typography.display, fontSize: theme.type.xl, lineHeight: 30, color: theme.colors.textPrimary },
  text: { fontFamily: theme.typography.body, fontSize: theme.type.lg, lineHeight: 24, color: theme.colors.textSecondary, marginTop: 12 },
  card: {
    marginTop: 24,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius.xl,
    padding: 20,
    gap: 16,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  rowText: { flex: 1, fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textPrimary },
  note: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary, marginTop: 16 },
  footer: { paddingHorizontal: 24, paddingBottom: 32, gap: 8 },
  later: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  laterText: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textSecondary },
});
