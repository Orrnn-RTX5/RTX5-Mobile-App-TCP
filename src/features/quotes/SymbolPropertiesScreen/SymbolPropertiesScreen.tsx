// =============================================================================
// FILE: SymbolPropertiesScreen.tsx
//
// Dedicated MT5-style "Properties" screen opened from Quotes ActionSheet or
// Quote Details. Route: /quotes/properties?symbol=XXX.
//
// Mirrors MT5 Properties structure and flat visual hierarchy using the app's
// Light and Dark theme colors:
// - Sticky left-aligned header: Back button + Symbol ticker + backend description
// - Full flat MT5 6-section specification surface (`variant="mt5"`):
//   PROPERTIES, SWAP RATES, COMMISSIONS, MARGIN RATE: INITIAL / MAINTENANCE,
//   QUOTES SESSIONS, and TRADES SESSIONS.
// - Strict backend-only data contract: any field absent from the backend stays
//   strictly blank ('') with zero hardcoded fallbacks.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { normalizeSymbol } from '../../../domain/symbols';
import { useTranslation } from '../../../i18n/useTranslation';
import { useInstrumentMeta } from '../../../query/instruments';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useDeferredRouteContentReady } from '../../../ui/components/DeferredRouteMount';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { useTheme } from '../../../ui/theme/useTheme';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { safeRouterBack, scheduleBackNavigationAfterVisualFrame } from '../../../utils/navigation';
import { SymbolSpecificationSurface } from '../../specification/SymbolSpecificationModal';
import { buildSymbolSpecificationSnapshot } from '../../specification/symbolSpecificationModel';
import { useSymbolSpecification } from '../../specification/useSymbolSpecification';
import { QuoteInfoLaunchShell } from '../QuoteInfoLaunchShell';
import {
  beginQuoteInfoBackCover,
  completeQuoteInfoLaunch,
  markQuoteInfoLaunchCovered,
  quoteInfoLaunchController,
  scheduleQuoteInfoBackCoverRemoval,
} from '../quoteInfoLaunchController';
import { makeSymbolPropertiesStyles } from './styles';

/**
 * Route screen for /quotes/properties. Paints the lightweight launch shell until
 * focused, then mounts the full interactive MT5-style Properties screen.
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

  const { data: remoteMeta } = useInstrumentMeta(symbol, active);
  const spec = useSymbolSpecification(symbol, active, remoteMeta);

  const snapshot = useMemo(
    () => buildSymbolSpecificationSnapshot(spec.instrument, spec.fallbackInstrument),
    [spec.fallbackInstrument, spec.instrument],
  );

  const displaySymbol = symbol.replace(/\//g, '');
  // Strictly backend-only description: blank if backend omits a human-readable description.
  const backendDescription = snapshot.description ?? '';

  return (
    <View style={styles.root}>
      {/* Sticky MT5-style navigation bar: Back arrow + left-aligned Symbol & Description */}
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
          <Pressable
            onPress={onBack}
            activateOnPressIn
            latencyLabel="quoteInfo.properties.back"
            latencyBudgetMs={50}
            unstable_pressDelay={0}
            hitSlop={16}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel={t('Back')}
          >
            <Ionicons
              name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
              size={24}
              color={T.text}
            />
          </Pressable>

          <View style={styles.headerTitleBlock}>
            <Text style={styles.headerSymbol} numberOfLines={1}>
              {displaySymbol}
            </Text>
            {backendDescription ? (
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                {backendDescription}
              </Text>
            ) : null}
          </View>
        </View>
      </View>

      {/* Flat edge-to-edge MT5 Properties ScrollView */}
      <ScrollView
        style={styles.scrollView}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        onScrollBeginDrag={iosScrollPauseHandlers.onScrollBeginDrag}
        onScrollEndDrag={iosScrollPauseHandlers.onScrollEndDrag}
        onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={iosScrollPauseHandlers.onMomentumScrollEnd}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: Math.max(40, insets.bottom + 24),
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        <SymbolSpecificationSurface
          variant="mt5"
          symbol={symbol}
          instrument={spec.instrument}
          fallbackInstrument={spec.fallbackInstrument}
          requestStatus={spec.requestStatus}
          scrollable={false}
          onRetry={spec.retry}
        />
      </ScrollView>
    </View>
  );
}
