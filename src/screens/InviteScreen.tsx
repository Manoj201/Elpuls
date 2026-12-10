import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { IconArrowLeft } from '@tabler/icons-react-native';
import { InvitePanel } from '../components/InvitePanel';
import { theme } from '../theme';

/**
 * "Bjud in en vän" as its own screen, opened from Home's card, the Pro-ending
 * card or the referral push. Back returns to where the user came from (the
 * Settings row uses the same panel as an in-screen page).
 */
export function InviteScreen({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onBack} hitSlop={8} style={styles.backRow} accessibilityRole="button" accessibilityLabel={t('common.back')}>
        <IconArrowLeft size={20} color={theme.colors.textSecondary} />
      </Pressable>
      <Text style={styles.title} accessibilityRole="header">
        {t('referral.title')}
      </Text>
      <InvitePanel />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 60, paddingBottom: 40 },
  backRow: { marginBottom: 12, alignSelf: 'flex-start', minHeight: 44, minWidth: 44, justifyContent: 'center' },
  title: { fontFamily: theme.typography.display, fontSize: theme.type.xl, color: theme.colors.textPrimary, marginBottom: 12 },
});
