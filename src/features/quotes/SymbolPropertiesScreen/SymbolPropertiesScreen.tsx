// =============================================================================
// FILE: SymbolPropertiesScreen.tsx
//
// Dedicated "Properties" (Contract Specification) screen opened from Quotes or
// Quote Details. Route: /quotes/properties?symbol=XXX.
//
// Shows strictly broker contract rules & market schedules with zero duplication
// of live trade execution or session statistics:
// - Top bar: native Apple HIG back orb (iOS) / back arrow (Android) + "Properties"
// - Compact instrument identity header: symbol, full name, category / sector
// - Full SymbolSpecificationSurface: contract size, digits, spread mode, stops
//   level, currencies, tick size/value, margin requirements, execution/filling/
//   expiration/order modes, volume bounds, swap long/short & weekday swap rates,
//   commissions, Sun–Sat trading sessions, and margin rates tables.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { normalizeSymbol } from '../../../domain/symbols';
import { useTranslation } from '../../../i18n/useTranslation';
import { useInstrumentMeta } from '../../../query/instruments';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useDeferredRouteContentReady } from '../../../ui/components/DeferredRouteMount';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { IosGlassSurface } from '../../../ui/components/IosGlassSurface';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT } from '../../../ui/theme/typography';
import { useTheme, type ThemeColors } from '../../../ui/theme/useTheme';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { safeRouterBack, scheduleBackNavigationAfterVisualFrame } from '../../../utils/navigation';
import { SymbolSpecificationSurface } from '../../specification/SymbolSpecificationModal';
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
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  const { data: remoteMeta } = useInstrumentMeta(symbol, active);
  const spec = useSymbolSpecification(symbol, active, remoteMeta);

  const localMeta = useMemo(() => getMeta(symbol), [symbol]);
  const displaySymbol = symbol.replace(/m$/i, '').replace(/\//g, '');
  const instrumentName = remoteMeta?.name ?? localMeta.name;
  const category = remoteMeta?.category ?? localMeta.category;
  const sector = remoteMeta?.sector ?? localMeta.sector;
  const descriptor = [category, sector].filter(Boolean).map((part) => t(part)).join(' · ');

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
              style={PROPERTIES_IOS_NATIVE_HEADER ? styles.iosBackOrb : styles.androidBackBtn}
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

          <View style={styles.headerSideSlot} />
        </View>
      </View>

      {/* Scrollable pure Contract Specification surface */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        onScrollBeginDrag={iosScrollPauseHandlers.onScrollBeginDrag}
        onScrollEndDrag={iosScrollPauseHandlers.onScrollEndDrag}
        onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={iosScrollPauseHandlers.onMomentumScrollEnd}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: Math.max(48, insets.bottom + 24),
          paddingTop: 6,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        {/* Clean typographic symbol header */}
        <View style={styles.identityBlock}>
          <View style={styles.identityTopRow}>
            <Text style={styles.symbolText} numberOfLines={1}>{displaySymbol}</Text>
            {descriptor ? (
              <Text style={styles.descriptorText} numberOfLines={1}>{descriptor}</Text>
            ) : null}
          </View>
          <Text style={styles.instrumentName} numberOfLines={1}>{instrumentName}</Text>
        </View>

        {/* Full Contract Specification table */}
        <View style={styles.specWrap}>
          <SymbolSpecificationSurface
            symbol={symbol}
            instrument={spec.instrument}
            fallbackInstrument={spec.fallbackInstrument}
            requestStatus={spec.requestStatus}
            scrollable={false}
          />
        </View>
      </ScrollView>
    </View>
  );
}

function makeStyles(T: ThemeColors, isDark: boolean) {
  const screenBg = isDark ? '#121212' : T.bg;

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: screenBg,
    },
    headerWrap: {
      backgroundColor: screenBg,
      borderBottomWidth: PROPERTIES_IOS_NATIVE_HEADER ? 0 : StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    },
    headerRow: {
      height: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: PROPERTIES_IOS_NATIVE_HEADER ? 14 : 10,
    },
    headerSideSlot: {
      width: 44,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    iosBackOrb: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
    },
    androidBackBtn: {
      width: 42,
      height: 42,
      alignItems: 'flex-start',
      justifyContent: 'center',
      padding: 4,
    },
    headerTitle: {
      flex: 1,
      textAlign: 'center',
      color: T.text,
      fontSize: PROPERTIES_IOS_NATIVE_HEADER ? FONT_SIZE.titleSm : FONT_SIZE.xl,
      lineHeight: PROPERTIES_IOS_NATIVE_HEADER ? LINE_HEIGHT.titleSm : LINE_HEIGHT.xl,
      fontWeight: PROPERTIES_IOS_NATIVE_HEADER ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
      letterSpacing: PROPERTIES_IOS_NATIVE_HEADER ? LETTER_SPACING.heading : 0,
    },
    identityBlock: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 14,
    },
    identityTopRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 12,
    },
    symbolText: {
      flexShrink: 1,
      color: T.text,
      fontSize: FONT_SIZE.hero,
      lineHeight: 29,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: -0.5,
    },
    descriptorText: {
      flexShrink: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'right',
    },
    instrumentName: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: LETTER_SPACING.subtle,
      marginTop: 2,
    },
    specWrap: {
      marginHorizontal: 16,
    },
  });
}
