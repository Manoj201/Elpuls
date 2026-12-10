import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { IconGift } from '@tabler/icons-react-native';
import type { SupportedLanguage } from '../i18n';
import { APP_STORE_URL, getMyReferralCode, redeemReferralCode, shareInvite, showRedeemResult, type RedeemError, type ReferralInfo } from '../lib/referral';
import { Card } from './Card';
import { LabeledInput } from './LabeledInput';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import { theme } from '../theme';

const LOCALE: Record<SupportedLanguage, string> = { sv: 'sv-SE', en: 'en-GB' };

/**
 * Settings › Bjud in en vän: the user's code and one big share button first
 * (the one main action), then how it works and the rules (shown in the app,
 * marknadsföringslagen), and for new accounts a field to enter a friend's code.
 */
export function InvitePanel() {
  const { t, i18n } = useTranslation();
  const locale = LOCALE[i18n.language as SupportedLanguage] ?? 'sv-SE';
  const [info, setInfo] = useState<ReferralInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  // Shown under the field (form error placement), not as a popup.
  const [redeemError, setRedeemError] = useState<RedeemError | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    getMyReferralCode()
      .then(setInfo)
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  async function redeem() {
    setRedeeming(true);
    const result = await redeemReferralCode(codeInput);
    setRedeeming(false);
    if (result.ok) {
      setRedeemError(null);
      showRedeemResult(t, locale, result);
    } else {
      setRedeemError(result.error);
    }
    if (result.ok || result.error === 'already-used' || result.error === 'too-late') load();
  }

  const status = info
    ? info.paid
      ? t('referral.paid')
      : info.rewardsThisYear >= info.maxPerYear
        ? t('referral.maxReached')
        : info.rewardsThisYear > 0
          ? t('referral.progress', { count: info.rewardsThisYear, max: info.maxPerYear })
          : null
    : null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.subtitle}>{t('referral.subtitle')}</Text>

      <Card style={styles.codeCard}>
        {info ? (
          <>
            <Text style={styles.codeLabel}>{t('referral.yourCode')}</Text>
            <Text style={styles.code} selectable accessibilityLabel={`${t('referral.yourCode')}: ${info.code.split('').join(' ')}`}>
              {info.code}
            </Text>
            <PrimaryButton
              label={t('referral.share')}
              onPress={() => shareInvite(
                  // Paying or at the yearly cap: only the friend gets a month, so don't promise "we both".
                  t(info.paid || info.rewardsThisYear >= info.maxPerYear ? 'referral.shareMessageFriendOnly' : 'referral.shareMessage', {
                    code: info.code,
                    url: APP_STORE_URL,
                  }),
                ).catch(() => undefined)}
            />
            {status && <Text style={styles.status}>{status}</Text>}
          </>
        ) : failed ? (
          <>
            <Text style={styles.status}>{t('referral.loadError')}</Text>
            <SecondaryButton size="compact" label={t('referral.retry')} onPress={load} />
          </>
        ) : (
          <ActivityIndicator color={theme.colors.textSecondary} style={styles.spinner} />
        )}
      </Card>

      <Text style={styles.heading} accessibilityRole="header">
        {t('referral.howTitle')}
      </Text>
      <View style={styles.steps}>
        {(['step1', 'step2', 'step3'] as const).map((key, i) => (
          <View key={key} style={styles.stepRow}>
            <View style={styles.stepNumber}>
              <Text style={styles.stepNumberText}>{i + 1}</Text>
            </View>
            <Text style={styles.stepText}>{t(`referral.${key}`)}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.rules}>{t('referral.rules')}</Text>

      {info?.canRedeem && (
        <Card style={styles.redeemCard}>
          <View style={styles.redeemHeader}>
            <IconGift size={20} color={theme.colors.textSecondary} />
            <Text style={styles.redeemTitle}>{t('referral.redeemTitle')}</Text>
          </View>
          <LabeledInput
            label={t('referral.codeLabel')}
            helper={t('referral.redeemHelper')}
            placeholder={t('referral.codePlaceholder')}
            value={codeInput}
            onChangeText={(v) => {
              setCodeInput(v);
              setRedeemError(null);
            }}
            warning={redeemError ? t(`referral.error.${redeemError}`) : undefined}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={9}
          />
          <SecondaryButton size="compact" label={t('referral.redeemButton')} onPress={redeem} loading={redeeming} disabled={codeInput.trim().length < 6} />
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 16 },
  subtitle: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textSecondary },
  codeCard: { gap: 12, alignItems: 'stretch' },
  codeLabel: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm, color: theme.colors.textSecondary, textAlign: 'center' },
  code: {
    fontFamily: theme.typography.display,
    fontSize: theme.type.xxl,
    letterSpacing: 6,
    color: theme.colors.textPrimary,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
    marginBottom: 4,
  },
  status: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary, textAlign: 'center' },
  spinner: { paddingVertical: 24 },
  heading: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.lg, color: theme.colors.textPrimary, marginTop: 4 },
  steps: { gap: 12 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepNumber: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: theme.colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumberText: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.sm, color: theme.colors.textPrimary },
  stepText: { flex: 1, fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textPrimary, paddingTop: 3 },
  rules: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
  redeemCard: { gap: 12, marginTop: 4 },
  redeemHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  redeemTitle: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.md, color: theme.colors.textPrimary },
});
