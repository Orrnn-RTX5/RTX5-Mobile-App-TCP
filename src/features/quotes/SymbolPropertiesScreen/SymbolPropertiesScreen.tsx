// =============================================================================
// FILE: SymbolPropertiesScreen.tsx
//
// Dedicated "Properties" (Contract Specification) screen opened from Quotes or
// Quote Details. Route: /quotes/properties?symbol=XXX.
//
// Pure institutional contract rules & market schedules with zero duplication
// of live trade execution or session statistics:
// - Native Apple HIG borderless header with glass Back & Share orbs (iOS) /
//   clean Material header (Android)
// - Pure editorial instrument masthead: bold ticker, broker trade-access pill,
//   resolved instrument description, classification descriptor, and optional
//   official broker info link
// - Full institutional SymbolSpecificationSurface: 2x2 executive KPI grid,
//   quick-jump section pills, inset-grouped Contract, Execution, Volume,
//   Overnight Swaps (with weekly 3x rollover strip), Commissions, responsive
//   Margin & Collateral cards, and today-highlighted 7-day Trading Sessions.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Linking,
  Platform,
  ScrollView,
  Share,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { normalizeSymbol } from '../../../domain/symbols';
import { useTranslation } from '../../../i18n/useTranslation';
import { useInstrumentMeta } from '../../../query/instruments';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useDeferredRouteContentReady } from '../../../ui/components/DeferredRouteMount';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { IosGlassSurface } from '../../../ui/components/IosGlassSurface';
import { useTheme } from '../../../ui/theme/useTheme';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { safeRouterBack, scheduleBackNavigationAfterVisualFrame } from '../../../utils/navigation';
import { resolveSymbolDescription } from '../../../utils/symbolDescription';
import { SymbolSpecificationSurface } from '../../specification/SymbolSpecificationModal';
import { buildSymbolSpecificationSnapshot } from '../../specification/symbolSpecificationModel';
import {
  formatSpecificationShareText,
  safeSpecificationWebUrl,
  type SpecificationSectionId,
} from '../../specification/symbolSpecificationPresentation';
import { useSymbolSpecification } from '../../specification/useSymbolSpecification';
import { QuoteInfoLaunchShell } from '../QuoteInfoLaunchShell';
import {
  beginQuoteInfoBackCover,
  completeQuoteInfoLaunch,
  markQuoteInfoLaunchCovered,
  quoteInfoLaunchController,
  scheduleQuoteInfoBackCoverRemoval,
} from '../quoteInfoLaunchController';
import { getMeta } from '../SymbolDetailsScreen/instrumentMeta';
import { makeSymbolPropertiesStyles } from './styles';

const PROPERTIES_IOS_NATIVE_HEADER = Platform.OS === 'ios';

/**
 * Route screen for /quotes/properties. Paints the lightweight launch shell until
 * focused, then mounts the full interactive Contract Specification body.
 */
export function SymbolPropertiesScreen() {
  const isScreenFocused = useIsFocused();
  const launchSnapshot = useSyncExternalStore(
    quoteInfoLaunchController.subscribe,
    quoteInfoLaunchController.getSnapshot,
    quoteInfoLaunchController.getSnapshot,
  );

  const launchCovers = launchSnapshot.visible
    && launchSnapshot.destination === 'properties';

  const deferredReady = useDeferredRouteContentReady(0, isScreenFocused);
  const bodyMountedRef = useRef(false);
  if (isScreenFocused && (deferredReady || launchCovers)) {
    bodyMountedRef.current = true;
  }

  const contentReady = bodyMountedRef.current;

  const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(() => normalizeSymbol(routeSymbol), [routeSymbol]);

  const wasFocusedRef = useRef(false);
  const backNavigationStartedRef = useRef(false);

  useEffect(() => {
    if (isScreenFocused) {
      wasFocusedRef.current = true;
      backNavigationStartedRef.current = false;
      if (contentReady) {
        markQuoteInfoLaunchCovered('properties');
      }
      return;
    }

    if (wasFocusedRef.current) {
      wasFocusedRef.current = false;
      if (!backNavigationStartedRef.current) {
        completeQuoteInfoLaunch('properties');
      }
    }
  }, [contentReady, isScreenFocused]);

  const handleBack = useCallback(() => {
    if (backNavigationStartedRef.current) {
      return;
    }

    backNavigationStartedRef.current = true;
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      safeRouterBack(router, '/(tabs)/quotes');
      return;
    }
    const coverRevision = beginQuoteInfoBackCover('properties', symbol);

    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/(tabs)/quotes');
      scheduleQuoteInfoBackCoverRemoval(coverRevision);
    });
  }, [symbol]);

  if (!contentReady) {
    return (
      <QuoteInfoLaunchShell
        active={isScreenFocused}
        destination="properties"
        symbol={symbol}
        onBack={handleBack}
        backLatencyLabel="quoteInfo.properties.initial.back"
      />
    );
  }

  return <SymbolPropertiesInteractiveContent onBack={handleBack} />;
}

export type SymbolPropertiesInteractiveContentProps = Readonly<{
  onBack: () => void;
  symbol?: string;
  active?: boolean;
}>;

export function SymbolPropertiesInteractiveContent({
  onBack,
  symbol: symbolOverride,
  active: activeOverride,
}: SymbolPropertiesInteractiveContentProps) {
  const { t } = useTranslation();
  const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();
  const symbol = useMemo(
    () => normalizeSymbol(symbolOverride || routeSymbol),
    [routeSymbol, symbolOverride],
  );

  const isScreenFocused = useIsFocused();
  const active = activeOverride ?? isScreenFocused;
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();
  const styles = useMemo(() => makeSymbolPropertiesStyles(T, isDark), [T, isDark]);

  const scrollViewRef = useRef<ScrollView>(null);
  const specWrapOffsetYRef = useRef(0);
  const sectionOffsetsRef = useRef<Readonly<Partial<Record<SpecificationSectionId, number>>>>({});
  const [activeSectionId, setActiveSectionId] = useState<SpecificationSectionId>('contract');

  const { data: remoteMeta } = useInstrumentMeta(symbol, active);
  const spec = useSymbolSpecification(symbol, active, remoteMeta);

  const snapshot = useMemo(
    () => buildSymbolSpecificationSnapshot(spec.instrument, spec.fallbackInstrument),
    [spec.fallbackInstrument, spec.instrument],
  );

  const localMeta = useMemo(() => getMeta(symbol), [symbol]);
  const displaySymbol = symbol.replace(/m$/i, '').replace(/\//g, '');
  const instrumentName =
    resolveSymbolDescription(symbol, snapshot.description ?? remoteMeta?.name)
    || localMeta.name;
  const category = snapshot.category ?? remoteMeta?.category ?? localMeta.category;
  const sector = snapshot.sector ?? remoteMeta?.sector ?? localMeta.sector;
  const exchange = snapshot.exchange;
  const descriptor = [category, sector, exchange]
    .filter((part): part is string => Boolean(part && part.trim()))
    .map((part) => t(part))
    .join(' · ');

  const officialPageUrl = useMemo(
    () => safeSpecificationWebUrl(snapshot.pageUrl),
    [snapshot.pageUrl],
  );

  const handleSectionOffsetsChange = useCallback(
    (offsets: Readonly<Partial<Record<SpecificationSectionId, number>>>) => {
      sectionOffsetsRef.current = offsets;
    },
    [],
  );

  // Sync active section pill strictly when scroll settles (zero per-frame scroll overhead).
  const syncActiveSectionFromScroll = useCallback((scrollY: number) => {
    const entries = Object.entries(sectionOffsetsRef.current) as Array<[SpecificationSectionId, number]>;
    if (entries.length === 0) return;

    entries.sort((a, b) => a[1] - b[1]);
    const relativeScrollY = scrollY - specWrapOffsetYRef.current + 36;
    let current: SpecificationSectionId = entries[0][0];
    for (const [id, y] of entries) {
      if (relativeScrollY >= y) {
        current = id;
      } else {
        break;
      }
    }

    setActiveSectionId((prev) => (prev === current ? prev : current));
  }, []);

  const handleScrollEndDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      iosScrollPauseHandlers.onScrollEndDrag(event);
      syncActiveSectionFromScroll(event.nativeEvent.contentOffset.y);
    },
    [iosScrollPauseHandlers, syncActiveSectionFromScroll],
  );

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      iosScrollPauseHandlers.onMomentumScrollEnd(event);
      syncActiveSectionFromScroll(event.nativeEvent.contentOffset.y);
    },
    [iosScrollPauseHandlers, syncActiveSectionFromScroll],
  );

  const handleJumpToOffset = useCallback((relativeY: number) => {
    const entries = Object.entries(sectionOffsetsRef.current) as Array<[SpecificationSectionId, number]>;
    const matched = entries.find(([, y]) => y === relativeY);
    if (matched) {
      setActiveSectionId(matched[0]);
    }
    scrollViewRef.current?.scrollTo({
      y: Math.max(0, specWrapOffsetYRef.current + relativeY - 8),
      animated: true,
    });
  }, []);

  const handleShareSpecification = useCallback(() => {
    const message = formatSpecificationShareText(
      displaySymbol,
      instrumentName,
      descriptor,
      snapshot,
    );
    void Share.share({
      title: `${displaySymbol} — ${t('Properties')}`,
      message,
    }).catch(() => undefined);
  }, [descriptor, displaySymbol, instrumentName, snapshot, t]);

  return (
    <View style={styles.root}>
      {/* Top navigation bar */}
      <View
        style={[
          styles.headerWrap,
          {
            paddingTop: insets.top,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View style={styles.headerSideSlot}>
            <Pressable
              onPress={onBack}
              activateOnPressIn
              latencyLabel="quoteInfo.properties.back"
              latencyBudgetMs={50}
              unstable_pressDelay={0}
              hitSlop={15}
              style={PROPERTIES_IOS_NATIVE_HEADER ? styles.iosGlassOrb : styles.androidBackBtn}
              accessibilityRole="button"
              accessibilityLabel={t('Back')}
            >
              {PROPERTIES_IOS_NATIVE_HEADER ? (
                <IosGlassSurface
                  active={active}
                  isDark={isDark}
                  radius={18}
                  solidColor={T.glass1}
                  solidBorderColor={T.border}
                />
              ) : null}
              <Ionicons
                name={PROPERTIES_IOS_NATIVE_HEADER ? 'chevron-back' : 'arrow-back'}
                size={PROPERTIES_IOS_NATIVE_HEADER ? 21 : 24}
                color={T.text}
                style={PROPERTIES_IOS_NATIVE_HEADER ? { marginLeft: -1 } : undefined}
              />
            </Pressable>
          </View>

          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('Properties')}
          </Text>

          <View style={styles.headerRightSlot}>
            <Pressable
              onPress={handleShareSpecification}
              hitSlop={12}
              style={PROPERTIES_IOS_NATIVE_HEADER ? styles.iosGlassOrb : styles.androidHeaderBtn}
              accessibilityRole="button"
              accessibilityLabel={t('Share')}
            >
              {PROPERTIES_IOS_NATIVE_HEADER ? (
                <IosGlassSurface
                  active={active}
                  isDark={isDark}
                  radius={18}
                  solidColor={T.glass1}
                  solidBorderColor={T.border}
                />
              ) : null}
              <Ionicons
                name="share-outline"
                size={PROPERTIES_IOS_NATIVE_HEADER ? 18 : 20}
                color={T.text}
              />
            </Pressable>
          </View>
        </View>
      </View>

      {/* Scrollable pure institutional Contract Specification surface */}
      <ScrollView
        ref={scrollViewRef}
        style={styles.scrollView}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        onScrollBeginDrag={iosScrollPauseHandlers.onScrollBeginDrag}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: Math.max(44, insets.bottom + 24),
          paddingTop: PROPERTIES_IOS_NATIVE_HEADER ? 0 : 4,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        {/* Editorial institutional masthead */}
        <View style={styles.masthead}>
          <Text
            style={styles.symbolText}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {displaySymbol}
          </Text>

          <Text style={styles.instrumentName} numberOfLines={1}>
            {instrumentName}
          </Text>

          {descriptor || officialPageUrl ? (
            <View style={styles.metaFooterRow}>
              {descriptor ? (
                <Text style={styles.descriptorText} numberOfLines={1}>
                  {descriptor}
                </Text>
              ) : (
                <View style={{ flex: 1 }} />
              )}

              {officialPageUrl ? (
                <Pressable
                  onPress={() => { void Linking.openURL(officialPageUrl); }}
                  hitSlop={8}
                  style={styles.officialLinkPill}
                  accessibilityRole="link"
                  accessibilityLabel={t('Official Info')}
                >
                  <Text style={styles.officialLinkText}>{t('Official Info')}</Text>
                  <Ionicons
                    name="open-outline"
                    size={11}
                    color={isDark ? '#60A5FA' : T.trading.buy.primary}
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Full Institutional Contract Specification Surface */}
        <View
          style={styles.specWrap}
          onLayout={(event) => {
            specWrapOffsetYRef.current = event.nativeEvent.layout.y;
          }}
        >
          <SymbolSpecificationSurface
            symbol={symbol}
            instrument={spec.instrument}
            fallbackInstrument={spec.fallbackInstrument}
            requestStatus={spec.requestStatus}
            scrollable={false}
            showIdentityBanner={false}
            showQuickNav
            activeSectionId={activeSectionId}
            onSectionOffsetsChange={handleSectionOffsetsChange}
            onJumpToOffset={handleJumpToOffset}
            onRetry={spec.retry}
          />
        </View>

        {/* Subtle institutional broker-terms footnote */}
        <View style={styles.footnoteWrap}>
          <Text style={styles.footnoteText}>
            {t('Contract terms are provided by your broker server and may vary by account type.')}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
