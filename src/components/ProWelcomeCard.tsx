import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { IconGift, IconX } from '@tabler/icons-react-native';
import type { SupportedLanguage } from '../i18n';
import { useNow } from '../hooks/useNow';
import { useUiStore } from '../stores/useUiStore';
import { useUserStore } from '../stores/useUserStore';
import { PrimaryButton } from './PrimaryButton';
import { theme } from '../theme';

/** ProEndingCard takes over in the last 3 days of the free period. */
const ENDING_CARD_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const LOCALE: Record<SupportedLanguage, string> = { sv: 'sv-SE', en: 'en-GB' };

/**
 * "Du har Pro gratis till 31 december": a short message at the top of Home for
 * free Pro (campaign or invite month, i.e. a RevenueCat promotional
 * entitlement). Many users have pushes off, so this is how they learn they
 * have Pro. Closing it remembers the end date: when the period is extended
 * (new end date) the message shows once more. Hidden in the last 3 days,
 * where ProEndingCard says it's ending instead.
 */
export function ProWelcomeCard() {
  const { t, i18n } = useTranslation();
  const language = i18n.language as SupportedLanguage;
  const now = useNow();
  const isPromo = useUserStore((s) => s.proIsPromotional);
  const endMs = useUserStore((s) => s.proExpirationMillis);
  const seenFor = useUserStore((s) => s.proWelcomeSeenFor);
  const markSeen = useUserStore((s) => s.markProWelcomeSeen);
  const requestPlanFocus = useUiStore((s) => s.requestPlanFocus);

  if (!isPromo || endMs === null || seenFor === endMs) return null;
  if (endMs - now.getTime() <= ENDING_CARD_DAYS * DAY_MS) return null;

  const date = new Date(endMs).toLocaleDateString(LOCALE[language] ?? 'sv-SE', { day: 'numeric', month: 'long' });

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.icon}>
          <IconGift size={24} color={theme.colors.accentPurpleDeep} />
        </View>
        <View style={styles.text}>
          <Text style={styles.title} accessibilityRole="header">
            {t('proWelcome.title', { date })}
          </Text>
          <Text style={styles.body}>{t('proWelcome.text')}</Text>
        </View>
        <Pressable onPress={() => markSeen(endMs)} style={styles.close} accessibilityRole="button" accessibilityLabel={t('proWelcome.close')}>
          <IconX size={18} color={theme.colors.textSecondary} />
        </Pressable>
      </View>
      <PrimaryButton
        size="compact"
        label={t('proWelcome.cta')}
        onPress={() => {
          markSeen(endMs);
          requestPlanFocus();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: 16,
    gap: 14,
    padding: 16,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.accentPurple,
    backgroundColor: theme.colors.accentPurpleSoft,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceElevated,
  },
  text: { flex: 1 },
  title: { fontFamily: theme.typography.display, fontSize: theme.type.lg, lineHeight: 24, color: theme.colors.textPrimary },
  body: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textPrimary, marginTop: 4 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: -10, marginRight: -10 },
});
