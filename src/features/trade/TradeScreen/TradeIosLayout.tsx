// =============================================================================
// FILE: src/features/trade/TradeScreen/TradeIosLayout.tsx
//
// The iPhone look of the Trade screen. Android does not use this file.
//
// What the user sees on iOS:
// - Top bar: the menu button on the left, the live floating profit/loss in the middle (red when
//   losing, blue when winning; the word "Trade" when no trade is open), and a round "+" button on
//   the right that opens the New Order screen.
// - Under it, plain rows straight on the app background (no cards): Balance, Equity, Margin,
//   Free Margin and Margin Level.
// - Then a thin band with the word "Positions" and a "..." button for the bulk-close menu. When
//   there are pending orders, the band also shows an "Orders" tab.
//
// Parts of this file:
// - A tiny store with the latest floating profit/loss. `TradeSummaryHeader` (SummaryHeader.tsx)
//   already follows the live account, so it writes the number here and the top bar reads it. That
//   way the screen still has only one live-account subscription.
// - `TradeIosTopBar`, `TradeIosSummaryDetails` and `openTradeIosNewOrder`.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import React, { memo, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatMarginLevel } from '../../../api/account';
import { blockInvestorTradeAction } from '../../../hooks/useInvestorReadOnlySession';
import { useTranslation } from '../../../i18n/useTranslation';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useUserPreferences } from '../../../state/userPreferences';
import { AppHeader } from '../../../ui/components/AppHeader';
import { FastPressable } from '../../../ui/components/FastPressable';
import { IosGlassSurface } from '../../../ui/components/IosGlassSurface';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';
import { useTheme } from '../../../ui/theme/useTheme';
import { fmt } from '../../../utils/format';
import { prefetchOrderTicketData } from '../../../utils/navigationPrefetch';
import type { TradeAccountSummary } from '../accountSummary';
import { requestOrrnnDemoTradeAuth } from '../tradeAuthPrompt';

// Size of the round "+" button in the top bar.
const NEW_ORDER_BUTTON_SIZE = 40;

// ---------------------------------------------------------------------------
// The floating profit/loss shown in the top bar
// ---------------------------------------------------------------------------

// What the top bar needs to draw its title.
type TradeIosHeadline = Readonly<{
  floating: number;
  currency: string;
  hasOpenPositions: boolean;
}>;

let tradeIosHeadline: TradeIosHeadline = { floating: 0, currency: 'USD', hasOpenPositions: false };
const tradeIosHeadlineListeners = new Set<() => void>();

/**
 * Saves the latest floating profit/loss for the top bar. Called by `TradeSummaryHeader`, which
 * owns the screen's one live-account subscription. Nothing happens when the values did not change.
 */
export function publishTradeIosHeadline(next: TradeIosHeadline): void {
  if (
    tradeIosHeadline.floating === next.floating &&
    tradeIosHeadline.currency === next.currency &&
    tradeIosHeadline.hasOpenPositions === next.hasOpenPositions
  ) {
    return;
  }

  tradeIosHeadline = next;
  tradeIosHeadlineListeners.forEach((listener) => listener());
}

const subscribeTradeIosHeadline = (listener: () => void) => {
  tradeIosHeadlineListeners.add(listener);
  return () => {
    tradeIosHeadlineListeners.delete(listener);
  };
};

const getTradeIosHeadline = () => tradeIosHeadline;

// ---------------------------------------------------------------------------
// Opening the New Order screen from the "+" button
// ---------------------------------------------------------------------------

/**
 * Opens the New Order screen for the symbol the user last looked at on the chart.
 *
 * It runs the same checks as the "Trade" action of a position: guests are asked to log in first,
 * and read-only (investor) logins get the "password required" popup instead.
 */
export function openTradeIosNewOrder(options: {
  resolvedLogin: number | undefined;
  fallbackSymbol?: string;
  translate: (text: string) => string;
}): void {
  const symbol = useUserPreferences.getState().chartSymbol || options.fallbackSymbol || 'EURUSD';

  if (requestOrrnnDemoTradeAuth({ kind: 'order-ticket', symbol, origin: 'trade' })) {
    return;
  }

  if (blockInvestorTradeAction(options.translate)) {
    return;
  }

  router.navigate({ pathname: '/trade/order-ticket', params: { symbol, origin: 'trade' } });
  prefetchOrderTicketData(String(options.resolvedLogin ?? ''), symbol);
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

/**
 * The iOS top bar of the Trade screen: menu button, live floating profit/loss, and "+".
 *
 * `active` is true while Trade is the visible tab (the glass of the "+" button is only drawn then).
 */
export const TradeIosTopBar = memo(function TradeIosTopBar({
  active,
  onNewOrder,
}: {
  active: boolean;
  onNewOrder: () => void;
}) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const { t } = useTranslation();
  const headline = useSyncExternalStore(subscribeTradeIosHeadline, getTradeIosHeadline, getTradeIosHeadline);

  // With open trades the title is the floating profit/loss, e.g. "-78.32 USD". With none it is
  // just the screen name; a 0.00 readout is never shown.
  const floating = Number.isFinite(headline.floating) ? headline.floating : 0;
  const title = headline.hasOpenPositions
    ? `${fmt.pnlPrecise(floating)} ${headline.currency || 'USD'}`
    : t('Trade');
  const titleColor = headline.hasOpenPositions ? (floating >= 0 ? T.up : T.down) : undefined;

  return (
    <AppHeader
      title={title}
      titleColor={titleColor}
      noBorder
      rightActions={
        // The round "+" button. Like the menu button, it waits for a completed tap on iOS.
        <FastPressable
          onPress={onNewOrder}
          latencyLabel="trade.newOrder.open"
          unstable_pressDelay={0}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t('Order')}
          testID="trade-ios-new-order-button"
          style={styles.newOrderButton}
        >
          <IosGlassSurface
            active={active}
            isDark={isDark}
            radius={NEW_ORDER_BUTTON_SIZE / 2}
            solidColor={T.glass1}
            solidBorderColor={T.border}
          />
          <Ionicons name="add" size={26} color={T.text} />
        </FastPressable>
      }
    />
  );
});

// ---------------------------------------------------------------------------
// Account rows and the "Positions" band
// ---------------------------------------------------------------------------

// One plain row: the name on the left, the number on the right.
function TradeIosMetricRow({ label, value, T }: { label: string; value: string; T: ThemeColors }) {
  return (
    <View style={styles.metricRow}>
      <Text numberOfLines={1} style={[styles.metricLabel, { color: T.text }]}>{label}:</Text>
      <Text numberOfLines={1} style={[styles.metricValue, { color: T.text }]}>{value}</Text>
    </View>
  );
}

/**
 * The scrolling top of the iOS Trade list: the account rows and the "Positions" band.
 *
 * It shows the same numbers as the Android details card. Margin and Margin Level only show while
 * a trade is open, as before.
 */
export const TradeIosSummaryDetails = memo(function TradeIosSummaryDetails({
  account,
  hasOpenPositions,
  T,
  isDark,
  activeSection,
  onSelectSection,
  pendingOrdersCount,
  onBulkPress,
  bulkDisabled,
}: {
  account: TradeAccountSummary;
  hasOpenPositions: boolean;
  T: ThemeColors;
  isDark: boolean;
  activeSection: 'positions' | 'pending' | 'exposure';
  onSelectSection?: (section: 'positions' | 'pending' | 'exposure') => void;
  pendingOrdersCount: number;
  onBulkPress: () => void;
  bulkDisabled: boolean;
}) {
  const { t } = useTranslation();

  // Never show "NaN": a missing number is drawn as 0.
  const safe = (value: number) => (Number.isFinite(value) ? value : 0);

  // "87,952.50%" from the shared formatter, without the % sign (the label already says "(%)").
  const marginLevelText = formatMarginLevel(safe(account.marginLevel), fmt.decimal).replace(/%$/, '');

  const isPositionsSection = activeSection === 'positions';
  const isPendingSection = activeSection === 'pending';
  const isExposureSection = activeSection === 'exposure';

  // Always show Positions and Exposure tabs; include Orders tab when working orders exist.
  const showOrdersTab = pendingOrdersCount > 0 || isPendingSection;
  const showSectionTabs = Boolean(onSelectSection);
  const bandColor = isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)';

  return (
    <>
      <View style={styles.metrics}>
        <TradeIosMetricRow label={t('Balance')} value={fmt.decimal(safe(account.balance))} T={T} />
        <TradeIosMetricRow label={t('Equity')} value={fmt.decimal(safe(account.equity))} T={T} />
        {hasOpenPositions ? (
          <TradeIosMetricRow label={t('Margin')} value={fmt.decimal(safe(account.margin))} T={T} />
        ) : null}
        <TradeIosMetricRow label={t('Free Margin')} value={fmt.decimal(safe(account.freeMargin))} T={T} />
        {hasOpenPositions ? (
          <TradeIosMetricRow label={`${t('Margin Level')} (%)`} value={marginLevelText} T={T} />
        ) : null}
        {account.credit > 0 ? (
          <TradeIosMetricRow label={t('Credit')} value={fmt.decimal(safe(account.credit))} T={T} />
        ) : null}
      </View>

      {/* The band over the list: section name(s) on the left, the bulk menu on the right. */}
      <View style={[styles.band, { backgroundColor: bandColor }]}>
        {showSectionTabs && onSelectSection ? (
          <View style={styles.bandTabs} accessibilityRole="tablist">
            <FastPressable
              latencyLabel="trade.section.positions"
              accessibilityRole="tab"
              accessibilityLabel={t('Positions')}
              accessibilityState={{ selected: isPositionsSection }}
              onPress={() => onSelectSection('positions')}
              unstable_pressDelay={0}
              hitSlop={8}
            >
              <Text style={[styles.bandTitle, { color: isPositionsSection ? T.text : T.textMuted }]}>
                {t('Positions')}
              </Text>
            </FastPressable>

            {showOrdersTab ? (
              <FastPressable
                latencyLabel="trade.section.pending"
                accessibilityRole="tab"
                accessibilityLabel={t('Pending Orders')}
                accessibilityState={{ selected: isPendingSection }}
                onPress={() => onSelectSection('pending')}
                unstable_pressDelay={0}
                hitSlop={8}
              >
                <Text style={[styles.bandTitle, { color: isPendingSection ? T.text : T.textMuted }]}>
                  {t('Orders')} {pendingOrdersCount}
                </Text>
              </FastPressable>
            ) : null}

            <FastPressable
              latencyLabel="trade.section.exposure"
              accessibilityRole="tab"
              accessibilityLabel={t('Exposure')}
              accessibilityState={{ selected: isExposureSection }}
              onPress={() => onSelectSection('exposure')}
              unstable_pressDelay={0}
              hitSlop={8}
            >
              <Text style={[styles.bandTitle, { color: isExposureSection ? T.text : T.textMuted }]}>
                {t('Exposure')}
              </Text>
            </FastPressable>
          </View>
        ) : (
          <Text style={[styles.bandTitle, { color: T.text }]}>{t('Positions')}</Text>
        )}

        {/* "..." opens the bulk menu (close all, close losing, ...). It fires on release, so
            starting a scroll on the band still scrolls the list. */}
        <FastPressable
          latencyLabel="trade.bulk.open"
          accessibilityRole="button"
          accessibilityLabel={t(isPendingSection ? 'Pending order bulk options' : 'Position bulk options')}
          disabled={bulkDisabled}
          accessibilityState={{ disabled: bulkDisabled }}
          onPress={onBulkPress}
          activateOnTouchStart={false}
          unstable_pressDelay={0}
          hitSlop={10}
          style={[styles.bandMenuButton, bulkDisabled && styles.bandMenuButtonDisabled]}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={T.textMuted} />
        </FastPressable>
      </View>
    </>
  );
});

const styles = StyleSheet.create({
  // The round "+" button. The glass (or solid) circle fills it; the icon sits on top.
  newOrderButton: {
    width: NEW_ORDER_BUTTON_SIZE,
    height: NEW_ORDER_BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // The account rows.
  metrics: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 5,
  },

  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    minHeight: 22,
  },

  metricLabel: {
    flexShrink: 1,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.regular,
  },

  metricValue: {
    flexShrink: 0,
    textAlign: 'right',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },

  // The "Positions" band.
  band: {
    minHeight: 34,
    paddingLeft: 16,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  bandTabs: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 18,
  },

  bandTitle: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
  },

  bandMenuButton: {
    width: 36,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },

  bandMenuButtonDisabled: {
    opacity: 0.45,
  },
});
