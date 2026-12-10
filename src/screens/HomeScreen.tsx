import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  IconArrowDownRight,
  IconArrowUpRight,
  IconCalculator,
  IconChevronDown,
  IconChevronUp,
  IconCloud,
  IconFlame,
  IconListCheck,
  IconReceipt,
  IconShare,
  IconSnowflake,
  IconSparkles,
  IconSun,
  IconWind,
  IconGift,
  IconHelpCircle,
  IconX,
  IconCalendarEvent,
  IconBell,
  IconCar,
} from '@tabler/icons-react-native';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { useCountryStore } from '../stores/useCountryStore';
import { usePriceStore } from '../stores/usePriceStore';
import { useWeatherStore } from '../stores/useWeatherStore';
import { useUiStore } from '../stores/useUiStore';
import { useUserStore } from '../stores/useUserStore';
import { useApplianceStore } from '../stores/useApplianceStore';
import { findCurrentPrice, findExtremeHours, groupPricesByHour } from '../lib/priceUtils';
import { getHouseholdAppliances, resolveApplianceLabel } from '../lib/applianceDisplay';
import { assessPriceRisk, type PriceRiskFactor } from '../lib/priceRisk';
import { findWeatherPrepTip } from '../lib/weatherPrep';
import { findHeatingPlan } from '../lib/heatingPlan';
import { writeWidgetSnapshot } from '../lib/widgetBridge';
import { getTimes } from 'suncalc';
import { estimateSolarPotential } from '../lib/solarPotential';
import { findSolarBonusHours } from '../lib/solarBonusHours';
import { compareToOtherZones, type ZoneComparison } from '../lib/zoneComparison';
import { calculateLandedPrice } from '../lib/landedCost';
import { zoneReferencePoints } from '../config/zoneReferencePoints';
import { useExplainer } from '../hooks/useExplainer';
import { useNow } from '../hooks/useNow';
import { useDailyPlan } from '../hooks/useDailyPlan';
import { DailyPlanCard } from '../components/DailyPlanCard';
import { SavingsCard } from '../components/SavingsCard';
import { useMonthlySavings } from '../hooks/useMonthlySavings';
import { theme } from '../theme';
import { formatClock, formatOre } from '../lib/formatNumber';
import type { SupportedLanguage } from '../i18n';
import { AiNote } from '../components/AiNote';
import { Card } from '../components/Card';
import { Chip } from '../components/Chip';
import { InfoRow } from '../components/InfoRow';
import { PriceDial } from '../components/PriceDial';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { whenOf } from '../lib/whenLabel';
import { PriceChart, type BestTime } from '../components/PriceChart';
import { liveBestTimes, tomorrowBestTimes, type LiveRow } from '../lib/liveBestTimes';
import { ComparisonCard } from '../components/ComparisonCard';
import { PrimaryButton } from '../components/PrimaryButton';
import { ProUpsellCard } from '../components/ProUpsellCard';
import { PriceSplitBar } from '../components/PriceSplitBar';
import { SecondaryButton } from '../components/SecondaryButton';
import { SetupChecklist, type SetupStep } from '../components/SetupChecklist';
import { SolarBonusCard } from '../components/SolarBonusCard';
import { TrialBanner } from '../components/TrialBanner';
import { ProEndingCard } from '../components/ProEndingCard';
import { ProWelcomeCard } from '../components/ProWelcomeCard';

/** Big hero number: whole öre from 10 up ("109"), one decimal below ("8,4"), Swedish comma. */
function formatHeroOre(ore: number, language: SupportedLanguage): string {
  const decimals = Math.abs(ore) < 10 ? 1 : 0;
  return ore.toLocaleString(language === 'sv' ? 'sv-SE' : 'en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}


const WEATHER_PREP_ICON = {
  coldSnapEv: IconSnowflake,
  coldSnapGeneric: IconSnowflake,
  dryingWindow: IconWind,
} as const;

interface HomeScreenProps {
  uid: string;
  onOpenKostnadskoll: () => void;
  onOpenApplianceRecommendations: () => void;
  onOpenEvPlanner: () => void;
  /** Opens the bill scan; `manual` goes straight to typing the numbers in. */
  onOpenBillScan: (manual?: boolean) => void;
  onOpenApplianceScan: () => void;
  onOpenNotifications: () => void;
  onOpenGuide: () => void;
}

/** "Nytt" on the invite card until the feature has been out a while. */
const NEW_TAG_UNTIL_MS = Date.parse('2027-02-01T00:00:00+01:00');

export function HomeScreen({
  uid,
  onOpenKostnadskoll,
  onOpenApplianceRecommendations,
  onOpenEvPlanner,
  onOpenBillScan,
  onOpenApplianceScan,
  onOpenNotifications,
  onOpenGuide,
}: HomeScreenProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language as SupportedLanguage;
  const { todayPrices, tomorrowPrices, isLoading, error, fetchPrices } = usePriceStore();
  const { forecast, fetchForecast } = useWeatherStore();
  const zone = useCountryStore((s) => s.zone);
  const setZone = useCountryStore((s) => s.setZone);
  const config = useCountryStore((s) => s.config);
  const zones = config.zones;
  const gridFeeVariableSekPerKwh = useUserStore((s) => s.gridFeeVariableSekPerKwh);
  const isProSubscriber = useUserStore((s) => s.isProSubscriber);
  const retailerMarkupSekPerKwh = useUserStore((s) => s.retailerMarkupSekPerKwh);
  const priceAlertHighThresholdOre = useUserStore((s) => s.priceAlertHighThresholdOre);
  const priceAlertLowEnabled = useUserStore((s) => s.priceAlertLowEnabled);
  const setupDismissedAt = useUserStore((s) => s.setupDismissedAt);
  const dismissSetup = useUserStore((s) => s.dismissSetup);
  const guideCardHiddenAt = useUserStore((s) => s.guideCardHiddenAt);
  const hideGuideCard = useUserStore((s) => s.hideGuideCard);
  const inviteCardHiddenAt = useUserStore((s) => s.inviteCardHiddenAt);
  const hideInviteCard = useUserStore((s) => s.hideInviteCard);
  const requestInvite = useUiStore((s) => s.requestInvite);
  const hasEv = useUserStore((s) => s.hasEv);
  const hasSolar = useUserStore((s) => s.hasSolar);
  const heatingType = useUserStore((s) => s.heatingType);
  const appliances = useApplianceStore((s) => s.appliances);
  const fetchAppliances = useApplianceStore((s) => s.fetchAppliances);

  const [comparison, setComparison] = useState<ZoneComparison | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [zonePickerOpen, setZonePickerOpen] = useState(false);
  const comparisonCardRef = useRef<View>(null);

  const hasGridFee = gridFeeVariableSekPerKwh !== null;
  const heatsWithElectricity = heatingType === 'electric' || heatingType === 'heat_pump';

  useEffect(() => {
    fetchPrices(zone);
  }, [fetchPrices, zone]);
  // Shared clock: ticks every quarter-hour and on return to the app, so the gauge,
  // chart now-line and best times always match the phone's time.
  const now = useNow();

  useEffect(() => {
    fetchForecast(zone);
  }, [fetchForecast, zone]);

  useEffect(() => {
    fetchAppliances(uid);
  }, [fetchAppliances, uid]);

  const risk = useMemo(() => assessPriceRisk(forecast, now), [forecast, now]);
  const weatherPrepTip = useMemo(() => findWeatherPrepTip(forecast, now, hasEv), [forecast, now, hasEv]);
  const explainer = useExplainer(zone);
  const dailyPlan = useDailyPlan(zone, isProSubscriber);

  const hourlyPrices = useMemo(() => groupPricesByHour(todayPrices), [todayPrices]);
  const heatingPlan = useMemo(() => findHeatingPlan(hourlyPrices), [hourlyPrices]);

  // The free home-screen widget always shows raw spot öre/kWh, independent
  // of the in-app landed-cost toggle below — it's a background sync, not
  // tied to whatever view state this screen happens to be in.
  const widgetCurrentPrice = useMemo(() => findCurrentPrice(hourlyPrices, now), [hourlyPrices, now]);
  const widgetAveragePrice = useMemo(
    () => (hourlyPrices.length > 0 ? hourlyPrices.reduce((s, p) => s + p.price, 0) / hourlyPrices.length : null),
    [hourlyPrices],
  );

  useEffect(() => {
    if (!widgetCurrentPrice || widgetAveragePrice === null) return;
    const trendArrow = widgetCurrentPrice.price > widgetAveragePrice ? 'up' : widgetCurrentPrice.price < widgetAveragePrice ? 'down' : 'flat';
    writeWidgetSnapshot({
      priceOre: Math.round(widgetCurrentPrice.price * 100),
      trendArrow,
      updatedAt: new Date().toISOString(),
    });
  }, [widgetCurrentPrice, widgetAveragePrice]);

  // Landed price is an affine transform of spot (same +C, ×1.25 on every
  // slot), so cheapest/priciest never reshuffle between views; only the
  // displayed numbers change. Solar bonus hours stay on spot (below).
  // "What you pay" is the headline once the grid fee is known, unless the
  // user picked spot themselves (remembered per phone).
  const priceView = useUserStore((s) => s.priceView);
  const setPriceView = useUserStore((s) => s.setPriceView);
  const showLanded = priceView === null ? hasGridFee : priceView === 'landed';
  const setShowLanded = (landed: boolean) => setPriceView(landed ? 'landed' : 'spot');
  const landedActive = showLanded && hasGridFee;

  // Chart data: the real 15-minute prices for today and tomorrow, shown as
  // "what you pay" when that switch is on (same transform as the hero).
  const chartSlots = useMemo(() => {
    const all = [...todayPrices, ...tomorrowPrices];
    if (!landedActive || gridFeeVariableSekPerKwh === null) return all;
    return all.map((p) => ({ ...p, price: calculateLandedPrice(p.price, gridFeeVariableSekPerKwh, retailerMarkupSekPerKwh) }));
  }, [todayPrices, tomorrowPrices, landedActive, gridFeeVariableSekPerKwh, retailerMarkupSekPerKwh]);

  // Hero card: the real current quarter-hour price (not the hour's average),
  // the gauge range from today's quarter-hours, and the next cheapest and
  // dearest quarter-hour from now on (today + tomorrow when published).
  const hero = useMemo(() => {
    const sorted = [...chartSlots].sort((a, b) => a.hour.getTime() - b.hour.getTime());
    const nowSlot = findCurrentPrice(sorted, now);
    const today = sorted.filter((s) => s.hour.toDateString() === now.toDateString());
    if (!nowSlot || today.length === 0) return null;
    const { cheapest: dayMin, priciest: dayMax } = findExtremeHours(today);
    const avg = today.reduce((sum, s) => sum + s.price, 0) / today.length;
    const upcoming = sorted.filter((s) => s.hour.getTime() > nowSlot.hour.getTime());
    const { cheapest: nextCheap, priciest: nextDear } = findExtremeHours(upcoming);
    return {
      now,
      price: nowSlot.price,
      validUntil: new Date(nowSlot.hour.getTime() + 15 * 60000),
      dayMin: dayMin!.price,
      dayMax: dayMax!.price,
      avg,
      nextCheap,
      nextDear,
    };
  }, [chartSlots, now]);

  // Spot and what you pay for the current quarter-hour, side by side under the
  // hero (both always shown once the grid fee is known, whichever is big).
  const split = useMemo(() => {
    if (!hasGridFee || gridFeeVariableSekPerKwh === null) return null;
    const sorted = [...todayPrices, ...tomorrowPrices].sort((a, b) => a.hour.getTime() - b.hour.getTime());
    const slot = findCurrentPrice(sorted, now);
    if (!slot) return null;
    const total = calculateLandedPrice(slot.price, gridFeeVariableSekPerKwh, retailerMarkupSekPerKwh);
    return { spotOre: slot.price * 100, totalOre: total * 100 };
  }, [hasGridFee, gridFeeVariableSekPerKwh, retailerMarkupSekPerKwh, todayPrices, tomorrowPrices, now]);

  // Pro: the best upcoming window for each appliance in this household,
  // shaded on the chart and listed under it.
  const disabledDefaults = useUserStore((s) => s.disabledDefaultAppliances);
  const onboardedAt = useUserStore((s) => s.onboardedAt);
  // Free: "Möjlig besparing" this month for this household (an estimate, see SavingsCard).
  const savingsHousehold = useMemo(
    () => getHouseholdAppliances({ hasEv, disabledDefaults, registered: appliances }),
    [hasEv, disabledDefaults, appliances],
  );
  const savings = useMonthlySavings(zone, savingsHousehold, todayPrices, now, onboardedAt);

  // "Best time from now" (src/lib/liveBestTimes.ts): each appliance's best
  // window from the current quarter-hour until 06:00, from whatever prices
  // exist right now. Used by both the Best times card and Din plan, so they
  // always agree; recalculated on every clock tick and price reload.
  const spotSlots = useMemo(() => [...todayPrices, ...tomorrowPrices], [todayPrices, tomorrowPrices]);
  const liveToday = useMemo(() => liveBestTimes(savingsHousehold, spotSlots, now), [savingsHousehold, spotSlots, now]);
  const liveTomorrow = useMemo(() => tomorrowBestTimes(savingsHousehold, spotSlots, now), [savingsHousehold, spotSlots, now]);
  const labelOfLive = useCallback(
    (r: LiveRow) =>
      r.members.length > 1
        ? t('chart.bestTimesPair', {
            first: resolveApplianceLabel(r.members[0], t),
            second: resolveApplianceLabel(r.members[1], t).toLocaleLowerCase(),
          })
        : resolveApplianceLabel(r.members[0], t),
    [t],
  );
  const bestTimes: BestTime[] = useMemo(
    () =>
      liveToday.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: labelOfLive(r),
        start: r.start,
        end: r.end,
        saving: r.saving,
        goodNow: r.goodNow,
        pendingNight: r.pendingNight,
      })),
    [liveToday, labelOfLive],
  );

  // A tapped plan push (usePushTaps): scroll to Din plan once it's laid out.
  const scrollRef = useRef<ScrollView>(null);
  const [planY, setPlanY] = useState<number | null>(null);
  const planFocusPending = useUiStore((st) => st.planFocusPending);
  const clearPlanFocus = useUiStore((st) => st.clearPlanFocus);
  useEffect(() => {
    if (!planFocusPending) return;
    if (!isProSubscriber) {
      clearPlanFocus();
      return;
    }
    if (planY === null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, planY - 56), animated: true });
    clearPlanFocus();
  }, [planFocusPending, planY, isProSubscriber, clearPlanFocus]);
  // The same live times, shaded on the chart (today + tonight, and tomorrow's day when known).
  const planHighlights = useMemo(
    () =>
      isProSubscriber
        ? [...liveToday.rows, ...liveTomorrow.rows]
            .filter((r): r is LiveRow & { start: Date; end: Date } => r.start !== null && r.end !== null)
            .map((r) => ({ start: r.start, end: r.end }))
        : [],
    [isProSubscriber, liveToday, liveTomorrow],
  );
  // Spot average for the share card: compareToOtherZones fetches other zones' raw spot prices, so the
  // comparison must stay spot-vs-spot regardless of what's displayed.
  const spotAveragePrice = useMemo(
    () => (hourlyPrices.length > 0 ? hourlyPrices.reduce((s, p) => s + p.price, 0) / hourlyPrices.length : 0),
    [hourlyPrices],
  );

  const solarPotential = useMemo(() => {
    const point = zoneReferencePoints[zone];
    return point ? estimateSolarPotential(forecast, point.lat, point.lon) : [];
  }, [forecast, zone]);
  // Sunrise/sunset only change with the day, not every quarter-hour.
  const nowDay = now.toDateString();
  const sunTimes = useMemo((): { sunrise: Date | null; sunset: Date | null } => {
    const point = zoneReferencePoints[zone];
    if (!point) return { sunrise: null, sunset: null };
    const midday = new Date(nowDay);
    midday.setHours(12, 0, 0, 0);
    const times = getTimes(midday, point.lat, point.lon);
    // Polar day/night (far north) gives invalid dates.
    const valid = (d: Date | null): Date | null => (d && !Number.isNaN(d.getTime()) ? d : null);
    return { sunrise: valid(times.sunrise), sunset: valid(times.sunset) };
  }, [zone, nowDay]);
  const bonusHours = useMemo(
    () => findSolarBonusHours(hourlyPrices, solarPotential),
    [hourlyPrices, solarPotential],
  );

  const setupSteps: SetupStep[] = [
    {
      id: 'gridFee',
      title: t('setup.gridFeeTitle'),
      subtitle: t('setup.gridFeeSubtitle'),
      done: hasGridFee,
      onPress: () => onOpenBillScan(),
    },
    {
      id: 'markup',
      title: t('setup.markupTitle'),
      subtitle: t('setup.markupSubtitle'),
      done: retailerMarkupSekPerKwh !== null,
      onPress: () => onOpenBillScan(),
    },
    {
      id: 'appliance',
      title: t('setup.applianceTitle'),
      subtitle: t('setup.applianceSubtitle'),
      done: appliances.length > 0,
      onPress: onOpenApplianceScan,
    },
    {
      id: 'alerts',
      title: t('setup.alertsTitle'),
      subtitle: t('setup.alertsSubtitle'),
      done: priceAlertHighThresholdOre !== null || priceAlertLowEnabled,
      onPress: onOpenNotifications,
    },
  ];
  const showSetup = setupDismissedAt === null && setupSteps.some((s) => !s.done);

  /** "−3 °C" / "2 m/s": whole numbers, a real minus sign, as on a weather forecast. */
  function weatherValue(factor: PriceRiskFactor): string {
    const n = Math.round(factor.value);
    const num = n < 0 ? `−${Math.abs(n)}` : String(n);
    return factor.kind === 'cold' ? `${num} °C` : `${num} m/s`;
  }

  // Once a comparison is computed, the ComparisonCard mounts off-screen
  // (below) with real content; this effect waits for that render to commit,
  // captures it as an image, and opens the native share sheet. Failures are
  // logged only — this is a nice-to-have growth feature, not core
  // functionality, and shouldn't be able to break the main screen.
  useEffect(() => {
    if (!comparison) return;
    let cancelled = false;

    (async () => {
      try {
        const uri = await captureRef(comparisonCardRef, { format: 'png', quality: 1 });
        if (cancelled) return;
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: t('home.share.dialogTitle') });
        }
      } catch (err) {
        console.log('Share failed:', err);
      } finally {
        if (!cancelled) {
          setComparison(null);
          setIsSharing(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [comparison, t]);

  async function handleShare() {
    if (isSharing || hourlyPrices.length === 0) return;
    setIsSharing(true);
    try {
      const result = await compareToOtherZones({
        priceProvider: config.priceProvider,
        yourZone: zone,
        yourAvgPrice: spotAveragePrice,
        currency: hourlyPrices[0].currency,
        allZones: zones,
        date: new Date(),
      });
      if (!result) {
        setIsSharing(false);
        return;
      }
      setComparison(result);
    } catch (err) {
      console.log('Comparison fetch failed:', err);
      setIsSharing(false);
    }
  }

  if (isLoading) {
    return (
      <View style={styles.centered} accessibilityLabel={t('home.loading')}>
        <ActivityIndicator size="large" color={theme.colors.accentAmber} />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.centered}>
        <Text style={styles.error}>{t('home.loadFailed')}</Text>
        <View style={styles.retryButton}>
          <SecondaryButton label={t('app.retry')} onPress={() => fetchPrices(zone, { force: true })} />
        </View>
      </View>
    );
  }

  return (
    <ScrollView ref={scrollRef} contentContainerStyle={styles.container}>
      {/* Header: wordmark, the zone you're looking at (tap to switch), share. */}
      <View style={styles.header}>
        <Text style={styles.wordmark} accessibilityRole="header">
          Elpuls
        </Text>
        <View style={styles.headerRight}>
          <Pressable
            onPress={() => setZonePickerOpen((open) => !open)}
            style={styles.zoneButton}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={t('home.zoneButtonLabel', { zone })}
            accessibilityState={{ expanded: zonePickerOpen }}
          >
            <View style={styles.zoneDot} />
            <Text style={styles.zoneButtonText}>{zone}</Text>
            {zonePickerOpen ? (
              <IconChevronUp size={16} color={theme.colors.textSecondary} />
            ) : (
              <IconChevronDown size={16} color={theme.colors.textSecondary} />
            )}
          </Pressable>
          {/* Help is always one tap away, where people expect it. */}
          <Pressable
            onPress={onOpenGuide}
            accessibilityRole="button"
            accessibilityLabel={t('guide.title')}
            hitSlop={8}
            style={styles.iconButton}
          >
            <IconHelpCircle size={22} color={theme.colors.textSecondary} />
          </Pressable>
          <Pressable
            onPress={handleShare}
            disabled={isSharing}
            accessibilityRole="button"
            accessibilityLabel={t('home.share.buttonLabel')}
            hitSlop={12}
            style={styles.iconButton}
          >
            {isSharing ? (
              <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            ) : (
              <IconShare size={22} color={theme.colors.textSecondary} />
            )}
          </Pressable>
        </View>
      </View>

      {zonePickerOpen && (
        <View style={styles.zonePicker}>
          <Text style={styles.zonePickerHint}>{t('home.zonePickerHint')}</Text>
          <View style={styles.zoneRow}>
            {zones.map((z) => (
              <Chip
                key={z}
                label={z}
                selected={z === zone}
                onPress={() => {
                  setZone(z);
                  setZonePickerOpen(false);
                }}
              />
            ))}
          </View>
        </View>
      )}

      <TrialBanner />
      {/* Free Pro (campaign / invite month): say so at the top, once per end date. */}
      <ProWelcomeCard />

      {hourlyPrices.length === 0 ? (
        <Card style={styles.sectionCard}>
          <Text style={styles.emptyTitle}>{t('home.noPricesYet')}</Text>
          <Text style={styles.emptyText}>{t('home.noPricesHint')}</Text>
        </Card>
      ) : (
        <>
          {/* Today: the price right now, today's cheapest and dearest hour,
              and the spot / "what you pay" switch. */}
          {hero && (
            <Card style={styles.todayCard}>
              <View
                style={styles.priceToggleRow}
                accessibilityRole="radiogroup"
                accessibilityLabel={t('home.priceToggleLabel')}
              >
                <Chip label={t('home.priceToggleSpot')} selected={!showLanded} onPress={() => setShowLanded(false)} />
                <Chip label={t('home.priceToggleLanded')} selected={showLanded} onPress={() => setShowLanded(true)} />
              </View>

              {showLanded && !hasGridFee ? (
                <View style={styles.landedPrompt}>
                  <InfoRow
                    icon={IconReceipt}
                    variant="teal"
                    title={t('home.landedPromptTitle')}
                    subtitle={t('home.landedPromptText')}
                  />
                  <View style={styles.promptActions}>
                    <PrimaryButton size="compact" style={styles.promptAction} label={t('home.landedPromptScan')} onPress={() => onOpenBillScan()} />
                    <SecondaryButton size="compact" style={styles.promptAction} label={t('home.landedPromptManual')} onPress={() => onOpenBillScan(true)} />
                  </View>
                </View>
              ) : (
                <>
                  {/* The split bar below already says what's included; only the
                      "markup missing, so it's an estimate" caveat stays. */}
                  {landedActive && retailerMarkupSekPerKwh === null && (
                    <Text style={styles.landedCaption}>{t('home.landedEstimateCaption')}</Text>
                  )}

                  <View style={styles.dialSection}>
                    <PriceDial
                      value={hero.price}
                      min={hero.dayMin}
                      max={hero.dayMax}
                      minLabel={`${t('home.dialLow')}\n${formatHeroOre(hero.dayMin * 100, language)}`}
                      maxLabel={`${t('home.dialHigh')}\n${formatHeroOre(hero.dayMax * 100, language)}`}
                    />
                    <AnimatedNumber
                      value={hero.price * 100}
                      format={(ore) => formatHeroOre(ore, language)}
                      style={styles.heroPrice}
                      accessibilityLabel={t('home.priceNowA11y', { price: formatOre(hero.price, language) })}
                    />
                    <Text style={styles.heroUnit}>
                      {t(landedActive ? 'home.priceUnitLanded' : 'home.priceUnitNow')} · {t('home.validUntil', { time: formatClock(hero.validUntil) })}
                    </Text>
                    <Chip
                      label={
                        hero.price < hero.avg * 0.95
                          ? t('home.belowAverage')
                          : hero.price > hero.avg * 1.05
                            ? t('home.aboveAverage')
                            : t('home.aroundAverage')
                      }
                      variant={hero.price < hero.avg * 0.95 ? 'teal' : hero.price > hero.avg * 1.05 ? 'amber' : 'neutral'}
                      style={styles.averageChip}
                    />
                  </View>

                  {split && (
                    <View style={styles.splitWrap}>
                      <PriceSplitBar
                        spotOre={split.spotOre}
                        totalOre={split.totalOre}
                        highlight={landedActive ? 'total' : 'spot'}
                        format={(ore) => formatHeroOre(ore, language)}
                      />
                    </View>
                  )}

                  {hero.nextCheap && hero.nextDear && (
                    <View style={styles.statsRow}>
                      {[
                        { slot: hero.nextCheap, label: t('home.nextCheapest'), color: theme.colors.positiveTealDeep, Icon: IconArrowDownRight, iconColor: theme.colors.positiveTeal },
                        { slot: hero.nextDear, label: t('home.nextDearest'), color: theme.colors.dangerEmberDeep, Icon: IconArrowUpRight, iconColor: theme.colors.dangerEmber },
                      ].map(({ slot, label, color, Icon, iconColor }, i) => {
                        const when = t(`chart.when.${whenOf(slot.hour, hero.now)}`);
                        return (
                          <View key={label} style={[styles.statBlock, i === 1 && styles.statBlockDivider]}>
                            <View style={styles.statLabelRow}>
                              <Icon size={14} color={iconColor} />
                              <Text style={[styles.statLabel, { color }]}>{label}</Text>
                            </View>
                            <Text style={[styles.statPrice, styles.tabular]}>{formatHeroOre(slot.price * 100, language)} öre</Text>
                            <Text style={[styles.statHour, styles.tabular]}>
                              {when} {formatClock(slot.hour)}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  )}

                  {/* Weather behind today's price: named in plain words, with why it
                      matters and the values on the right. Calm amber, not a red
                      warning: it's background, and the exact prices are above. */}
                  {risk && risk.level !== 'low' && risk.factors.length > 0 && (() => {
                    const cold = risk.factors.find((f) => f.kind === 'cold');
                    const wind = risk.factors.find((f) => f.kind === 'lowWind');
                    const key = cold && wind ? 'coldWind' : cold ? 'cold' : 'wind';
                    const WeatherIcon = cold ? IconSnowflake : IconWind;
                    return (
                      <View
                        style={[styles.tipRow, styles.weatherRow]}
                        accessible
                        accessibilityLabel={`${t(`home.weather.${key}Title`)}. ${t(`home.weather.${key}Text`)} ${risk.factors.map(weatherValue).join(', ')}`}
                      >
                        <View style={styles.weatherIcon}>
                          <WeatherIcon size={20} color={theme.colors.accentAmberDeep} />
                        </View>
                        <View style={styles.weatherText}>
                          <Text style={styles.weatherTitle}>{t(`home.weather.${key}Title`)}</Text>
                          <Text style={styles.weatherBody}>{t(`home.weather.${key}Text`)}</Text>
                        </View>
                        <View style={styles.weatherValues}>
                          {risk.factors.map((f) => (
                            <Text key={f.kind} style={styles.weatherValue}>
                              {weatherValue(f)}
                            </Text>
                          ))}
                        </View>
                      </View>
                    );
                  })()}
                </>
              )}
            </Card>
          )}

          {/* Free Pro from a campaign ends within 3 days: right under the price. */}
          <ProEndingCard />

          {showSetup && (
            <View style={styles.sectionCard}>
              <SetupChecklist steps={setupSteps} onDismiss={dismissSetup} onOpenGuide={onOpenGuide} />
            </View>
          )}

          {/* New users: a small way into the guide, below the price (never above
              it). Not shown next to the setup checklist, which links to it instead.
              Gone once the guide has been opened or the card closed. */}
          {!showSetup && guideCardHiddenAt === null && (
            <Pressable
              onPress={onOpenGuide}
              accessibilityRole="button"
              accessibilityLabel={`${t('home.guideCardTitle')}. ${t('home.guideCardText')}`}
              style={({ pressed }) => [styles.guideCard, pressed && styles.pressed]}
            >
              <View style={styles.guideIcon}>
                <IconHelpCircle size={22} color={theme.colors.accentPurpleDeep} />
              </View>
              <View style={styles.guideText}>
                <Text style={styles.guideTitle}>{t('home.guideCardTitle')}</Text>
                <Text style={styles.guideBody}>{t('home.guideCardText')}</Text>
              </View>
              <Pressable
                onPress={hideGuideCard}
                hitSlop={12}
                style={styles.guideClose}
                accessibilityRole="button"
                accessibilityLabel={t('home.guideCardClose')}
              >
                <IconX size={18} color={theme.colors.textSecondary} />
              </Pressable>
            </Pressable>
          )}

          {/* Order (UI/UX Pro Max, content priority): price now → when it's cheap
              → what to do today → why → tools. Free users get their free tools
              before the Pro offers, which sit together at the end. */}
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t(tomorrowPrices.length > 0 ? 'home.chartTitleTwoDays' : 'home.hourlyTitle')}
          </Text>
          <PriceChart
            slots={chartSlots}
            now={now}
            highlights={planHighlights}
            bestTimes={isProSubscriber ? bestTimes : undefined}
            nightPricesPending={isProSubscriber && liveToday.nightPending}
          />

          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('savings.sectionTitle')}
          </Text>
          <SavingsCard savings={savings} household={savingsHousehold} language={language} now={now} />

          {/* "Bjud in en vän" (new in 1.0.11). Placed right after "Möjlig besparing":
              the user has just seen what Elpuls saves them, the natural moment to
              share, and it never pushes the price or chart down (content-priority).
              Tinted brand-purple card with a real button so it reads as an offer,
              not as another info row (visual-hierarchy). The card itself isn't a
              button, so the button and the 44 pt close X are separate VoiceOver
              stops (no nested buttons). */}
          {inviteCardHiddenAt === null && (
            <View style={styles.inviteCard}>
              <View style={styles.inviteHeader}>
                <View style={styles.inviteIcon}>
                  <IconGift size={26} color={theme.colors.accentPurpleDeep} />
                </View>
                <View style={styles.guideText}>
                  <View style={styles.inviteTitleRow}>
                    <Text style={styles.inviteTitle} accessibilityRole="header">
                      {t('referral.homeTitle')}
                    </Text>
                    {now.getTime() < NEW_TAG_UNTIL_MS && (
                      <View style={styles.newTag}>
                        <Text style={styles.newTagText}>{t('referral.newTag')}</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.inviteBody}>{t('referral.homeText')}</Text>
                </View>
                <Pressable onPress={hideInviteCard} style={styles.inviteClose} accessibilityRole="button" accessibilityLabel={t('referral.homeClose')}>
                  <IconX size={18} color={theme.colors.textSecondary} />
                </Pressable>
              </View>
              <PrimaryButton size="compact" label={t('referral.homeLink')} onPress={requestInvite} />
            </View>
          )}

          {isProSubscriber ? (
            <>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                {t('home.proTipsTitle')}
              </Text>
              <View onLayout={(e) => setPlanY(e.nativeEvent.layout.y)}>
              <DailyPlanCard
                today={dailyPlan.today}
                tomorrow={dailyPlan.tomorrow}
                now={now}
                hasEv={hasEv}
                heatingType={heatingType}
                disabledDefaults={disabledDefaults}
                registeredLabels={appliances.map((a) => a.label)}
                appliancesToday={liveToday}
                appliancesTomorrow={liveTomorrow}
                labelOfAppliance={labelOfLive}
              />
              </View>
              {/* The plan's own heat rows replace this card when today's plan exists (no two answers). */}
              {heatsWithElectricity && !dailyPlan.today && (
                <Card style={styles.sectionCard}>
                  <InfoRow
                    icon={IconFlame}
                    variant={heatingPlan ? 'amber' : 'neutral'}
                    title={t('heatingPlan.title')}
                    subtitle={
                      heatingPlan
                        ? t('heatingPlan.advisory', {
                            bankStart: heatingPlan.bankStartHour,
                            bankEnd: heatingPlan.bankEndHour,
                            coastStart: heatingPlan.coastStartHour,
                            coastEnd: heatingPlan.coastEndHour,
                          })
                        : t('heatingPlan.noPlanToday')
                    }
                  />
                </Card>
              )}
              <Card style={styles.sectionCard}>
                <InfoRow
                  icon={weatherPrepTip ? WEATHER_PREP_ICON[weatherPrepTip.type] : IconSnowflake}
                  variant={weatherPrepTip?.type === 'dryingWindow' ? 'teal' : weatherPrepTip ? 'amber' : 'neutral'}
                  title={t('weatherPrep.title')}
                  subtitle={
                    weatherPrepTip
                      ? t(`weatherPrep.${weatherPrepTip.type}`, { start: weatherPrepTip.startHour, end: weatherPrepTip.endHour })
                      : t('weatherPrep.noTip')
                  }
                />
              </Card>
              {hasSolar && (
                <>
                  <Text style={styles.subSectionTitle}>{t('home.solarBonusHours')}</Text>
                  <SolarBonusCard
                    bonusHours={bonusHours}
                    solarPotential={solarPotential}
                    sunrise={sunTimes.sunrise}
                    sunset={sunTimes.sunset}
                    now={now}
                    language={language}
                  />
                </>
              )}

            <Text style={styles.sectionTitle} accessibilityRole="header">
              {t('home.explainerTitle')}
            </Text>
            <Card style={styles.sectionCard}>
              {explainer.isLoading ? (
                <ActivityIndicator color={theme.colors.textSecondary} accessibilityLabel={t('home.loading')} />
              ) : explainer.text ? (
                <>
                  <View style={styles.explainerHeader}>
                    <IconCloud size={20} color={theme.colors.accentPurpleDeep} />
                    <Text style={styles.explainerText}>{explainer.text}</Text>
                  </View>
                  <AiNote kind="explainer" />
                </>
              ) : (
                <Text style={styles.emptyText}>{t('home.explainerNotReady')}</Text>
              )}
            </Card>

            <Text style={styles.sectionTitle} accessibilityRole="header">
              {t('home.toolsTitle')}
            </Text>
            <View style={styles.tilesRow}>
              <Pressable
                style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
                onPress={onOpenKostnadskoll}
                accessibilityRole="button"
                accessibilityLabel={`${t('home.openKostnadskollTitle')}. ${t('home.openKostnadskollSubtitle')}`}
              >
                <IconCalculator size={26} color={theme.colors.accentPurpleDeep} />
                <Text style={styles.tileTitle}>{t('home.openKostnadskollTitle')}</Text>
                <Text style={styles.tileText}>{t('home.openKostnadskollSubtitle')}</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
                onPress={onOpenApplianceRecommendations}
                accessibilityRole="button"
                accessibilityLabel={`${t('home.openApplianceRecommendationsTitle')}. ${t('home.openApplianceRecommendationsSubtitle')}`}
              >
                <IconListCheck size={26} color={theme.colors.accentPurpleDeep} />
                <Text style={styles.tileTitle}>{t('home.openApplianceRecommendationsTitle')}</Text>
                <Text style={styles.tileText}>{t('home.openApplianceRecommendationsSubtitle')}</Text>
              </Pressable>
            </View>
            {hasEv && (
              <Pressable
                style={({ pressed }) => [styles.tile, styles.tileWide, pressed && styles.pressed]}
                onPress={onOpenEvPlanner}
                accessibilityRole="button"
                accessibilityLabel={`${t('home.openEvPlannerTitle')}. ${t('home.openEvPlannerSubtitle')}`}
              >
                <IconCar size={26} color={theme.colors.accentPurpleDeep} />
                <Text style={styles.tileTitle}>{t('home.openEvPlannerTitle')}</Text>
                <Text style={styles.tileText}>{t('home.openEvPlannerSubtitle')}</Text>
              </Pressable>
            )}
            </>
          ) : (
            <>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {t('home.toolsTitle')}
            </Text>
            <View style={styles.tilesRow}>
              <Pressable
                style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
                onPress={onOpenKostnadskoll}
                accessibilityRole="button"
                accessibilityLabel={`${t('home.openKostnadskollTitle')}. ${t('home.openKostnadskollSubtitle')}`}
              >
                <IconCalculator size={26} color={theme.colors.accentPurpleDeep} />
                <Text style={styles.tileTitle}>{t('home.openKostnadskollTitle')}</Text>
                <Text style={styles.tileText}>{t('home.openKostnadskollSubtitle')}</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
                onPress={onOpenApplianceRecommendations}
                accessibilityRole="button"
                accessibilityLabel={`${t('home.openApplianceRecommendationsTitle')}. ${t('home.openApplianceRecommendationsSubtitle')}`}
              >
                <IconListCheck size={26} color={theme.colors.accentPurpleDeep} />
                <Text style={styles.tileTitle}>{t('home.openApplianceRecommendationsTitle')}</Text>
                <Text style={styles.tileText}>{t('home.openApplianceRecommendationsSubtitle')}</Text>
              </Pressable>
            </View>
            {hasEv && (
              <Pressable
                style={({ pressed }) => [styles.tile, styles.tileWide, pressed && styles.pressed]}
                onPress={onOpenEvPlanner}
                accessibilityRole="button"
                accessibilityLabel={`${t('home.openEvPlannerTitle')}. ${t('home.openEvPlannerSubtitle')}`}
              >
                <IconCar size={26} color={theme.colors.accentPurpleDeep} />
                <Text style={styles.tileTitle}>{t('home.openEvPlannerTitle')}</Text>
                <Text style={styles.tileText}>{t('home.openEvPlannerSubtitle')}</Text>
              </Pressable>
            )}

            {/* Free: one Pro offer per screen, after the free tools (UI/UX Pro Max primary-action). */}
            <ProUpsellCard
              style={styles.upsell}
              title={t('pro.upsell.homeTitle')}
              source="proTips"
              benefits={[
                { icon: IconCalendarEvent, title: t('plan.lockedTitle'), text: t('plan.lockedText') },
                { icon: IconBell, title: t('pro.upsell.pushesTitle'), text: t('pro.upsell.pushesText') },
                { icon: IconSparkles, title: t('home.explainerLockedTitle'), text: t('home.explainerLockedText') },
                hasSolar
                  ? { icon: IconSun, title: t('home.solarLockedTitle'), text: t('home.solarLockedText') }
                  : { icon: IconFlame, title: t('home.proTipsLockedTitle'), text: t('home.proTipsLockedText') },
              ]}
            />
            </>
          )}
        </>
      )}

      {comparison && (
        <View style={styles.hiddenCard} ref={comparisonCardRef} collapsable={false}>
          <ComparisonCard comparison={comparison} />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 60, paddingBottom: 32 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  retryButton: { alignSelf: 'stretch' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wordmark: { fontFamily: theme.typography.display, fontSize: theme.type.xl, color: theme.colors.textPrimary },
  zoneButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: `${theme.colors.positiveTeal}33`,
    backgroundColor: theme.colors.positiveTealSoft,
  },
  zoneDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.positiveTeal },
  zoneButtonText: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.positiveTealDeep },
  iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  guideCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    marginBottom: 16,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  guideIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.accentPurpleSoft,
  },
  guideText: { flex: 1 },
  guideTitle: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textPrimary },
  guideBody: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary, marginTop: 2 },
  guideClose: { alignSelf: 'flex-start', padding: 2 },
  inviteCard: {
    marginTop: 16,
    gap: 14,
    padding: 16,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.accentPurple,
    backgroundColor: theme.colors.accentPurpleSoft,
  },
  inviteHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  inviteIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceElevated,
  },
  inviteTitle: { fontFamily: theme.typography.display, fontSize: theme.type.lg, color: theme.colors.textPrimary },
  inviteBody: { fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 22, color: theme.colors.textPrimary, marginTop: 4 },
  inviteClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: -10, marginRight: -10 },
  inviteTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  newTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: theme.radius.pill, backgroundColor: theme.colors.inkButton },
  newTagText: { fontFamily: theme.typography.bodySemibold, fontSize: theme.type.xs, color: theme.colors.onInkButton },
  zonePicker: { marginBottom: 16 },
  zonePickerHint: { fontFamily: theme.typography.body, fontSize: theme.type.sm, color: theme.colors.textSecondary, marginBottom: 8 },
  zoneRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  hiddenCard: { position: 'absolute', top: -9999, left: -9999 },
  todayCard: { marginBottom: 16, backgroundColor: theme.colors.surfaceElevated },
  priceToggleRow: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  landedPrompt: { gap: 14, paddingVertical: 8 },
  // Two equal compact buttons side by side, 8pt apart (touch-spacing).
  promptActions: { flexDirection: 'row', gap: 8 },
  promptAction: { flex: 1, alignSelf: 'stretch' },
  landedCaption: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary, marginBottom: 8 },
  dialSection: { alignItems: 'center', marginBottom: 20 },
  heroPrice: { fontFamily: theme.typography.display, fontSize: theme.type.display, color: theme.colors.textPrimary, marginTop: 8 },
  heroUnit: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm, color: theme.colors.textSecondary, marginTop: 2, marginBottom: 12, textAlign: 'center' },
  averageChip: { alignSelf: 'center' },
  splitWrap: { marginBottom: 20 },
  statsRow: { flexDirection: 'row', alignItems: 'stretch' },
  statBlockDivider: { borderLeftWidth: 1, borderLeftColor: theme.colors.borderMuted },
  statLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tabular: { fontVariant: ['tabular-nums'] },
  statBlock: { flex: 1, alignItems: 'center' },
  statLabel: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm },
  statPrice: { fontFamily: theme.typography.display, fontSize: theme.type.lg, color: theme.colors.textPrimary, marginTop: 4 },
  statHour: { fontFamily: theme.typography.body, fontSize: theme.type.sm, color: theme.colors.textSecondary, marginTop: 2 },
  tipRow: { borderTopWidth: 1, borderTopColor: theme.colors.borderMuted, marginTop: 16, paddingTop: 16 },
  weatherRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  weatherIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.accentAmberSoft,
  },
  weatherText: { flex: 1, gap: 2 },
  weatherTitle: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textPrimary },
  weatherBody: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
  weatherValues: { alignItems: 'flex-end', gap: 2 },
  weatherValue: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.sm, color: theme.colors.textPrimary, fontVariant: ['tabular-nums'] },
  sectionCard: { marginBottom: 16 },
  tilesRow: { flexDirection: 'row', gap: 12, marginBottom: 8 },
  tileWide: { flex: 0, minHeight: 0, marginBottom: 8 },
  tile: {
    flex: 1,
    gap: 6,
    padding: 16,
    minHeight: 112,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  pressed: { opacity: 0.7 },
  tileTitle: { fontFamily: theme.typography.display, fontSize: theme.type.md, color: theme.colors.textPrimary, marginTop: 4 },
  tileText: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary },
  explainerHeader: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  explainerText: { flex: 1, fontFamily: theme.typography.body, fontSize: theme.type.md, lineHeight: 24, color: theme.colors.textPrimary },
  upsell: { marginTop: 8, marginBottom: 16 },
  emptyTitle: { fontFamily: theme.typography.bodyMedium, fontSize: theme.type.md, color: theme.colors.textPrimary },
  emptyText: { fontFamily: theme.typography.body, fontSize: theme.type.sm, lineHeight: 20, color: theme.colors.textSecondary, marginTop: 4 },
  error: { fontFamily: theme.typography.body, fontSize: theme.type.md, color: theme.colors.dangerEmber, textAlign: 'center' },
  sectionTitle: { fontFamily: theme.typography.display, fontSize: theme.type.lg, color: theme.colors.textPrimary, marginTop: 24, marginBottom: 12 },
  subSectionTitle: { fontFamily: theme.typography.displayMedium, fontSize: theme.type.md, color: theme.colors.textPrimary, marginTop: 8, marginBottom: 10 },
});
