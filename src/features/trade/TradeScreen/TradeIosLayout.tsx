// =============================================================================
// FILE: src/features/trade/TradeScreen/TradeIosLayout.tsx
//
// The unified mobile Trade screen layout (used on both iOS and Android).
//
// What the user sees on iOS & Android:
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
import React, { memo, useCallback, useSyncExternalStore } from 'react';
import { Alert, Platform, StyleSheet, Text, View } from 'react-native';

import { formatMarginLevel } from '../../../api/account';
import type { PositionItem } from '../../../domain/tradingModels';
import { blockInvestorTradeAction } from '../../../hooks/useInvestorReadOnlySession';
import { useTranslation } from '../../../i18n/useTranslation';
import { useUserPreferences } from '../../../state/userPreferences';
import { AppHeader } from '../../../ui/components/AppHeader';
import { FastPressable } from '../../../ui/components/FastPressable';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';
import { useTheme } from '../../../ui/theme/useTheme';
import { fmt } from '../../../utils/format';
import { runImmediateAction } from '../../../utils/actionLatency';
import { prefetchOrderTicketData } from '../../../utils/navigationPrefetch';
import { safeRouterPush } from '../../../utils/navigation';
import type { TradeAccountSummary } from '../accountSummary';
import { requestOrrnnDemoTradeAuth } from '../tradeAuthPrompt';
import {
  getActiveSltpUnavailableMessage,
  isExistingPositionModifyBackendLocked,
  SLTP_COMING_SOON_TITLE,
} from '../tradeBackendCapabilities';
import { showTradePositionAction } from '../tradePositionActionHostController';

// Full 44pt/44dp touch target (Apple HIG & Material) so the top-right "+" button
// opens New Order reliably on the first tap without parent-bounds or edge clipping.
// It is a clean borderless circle with just the icon, like History's top-right clock.
const NEW_ORDER_BUTTON_SIZE = 44;

// Compact borderless icon-only Modify Position button placed directly before "+".
const MODIFY_POSITION_BUTTON_SIZE = 40;

/**
 * Width of the right-hand top bar action group (`Modify Position` icon + `+` button).
 * The Trade screen passes this width to `AppHeader` so both side slots mirror it
 * and the live floating P/L title stays dead-center.
 */
export const TRADE_IOS_HEADER_ACTIONS_WIDTH =
  MODIFY_POSITION_BUTTON_SIZE + NEW_ORDER_BUTTON_SIZE;

// Non-overlapping inner hitSlops so adjacent Modify and "+" icons never collide on tap.
const MODIFY_POSITION_BUTTON_HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 2 } as const;
const NEW_ORDER_BUTTON_HIT_SLOP = { top: 10, bottom: 10, left: 2, right: 12 } as const;

// ---------------------------------------------------------------------------
// The floating profit/loss shown in the top bar
// ---------------------------------------------------------------------------

// What the top bar and bottom Trade tab badge need to stay 100% tick-synchronized.
export type TradeIosHeadline = Readonly<{
  floating: number;
  currency: string;
  hasOpenPositions: boolean;
  /** True while the Trade screen is mounted and actively streaming live ticks. */
  active?: boolean;
}>;

let tradeIosHeadline: TradeIosHeadline = {
  floating: 0,
  currency: 'USD',
  hasOpenPositions: false,
  active: false,
};
const tradeIosHeadlineListeners = new Set<() => void>();

/**
 * Saves the latest canonical floating profit/loss for the Trade top bar and bottom Trade tab badge.
 * Called by `TradeSummaryHeader`, which owns the screen's single live-account subscription so Top
 * Header, Equity, Position Row, and Bottom Tab Badge never drift apart by even a single tick.
 */
export function publishTradeIosHeadline(next: TradeIosHeadline): void {
  const normalizedActive = Boolean(next.active);
  if (
    tradeIosHeadline.floating === next.floating &&
    tradeIosHeadline.currency === next.currency &&
    tradeIosHeadline.hasOpenPositions === next.hasOpenPositions &&
    Boolean(tradeIosHeadline.active) === normalizedActive
  ) {
    return;
  }

  tradeIosHeadline = {
    floating: next.floating,
    currency: next.currency,
    hasOpenPositions: next.hasOpenPositions,
    active: normalizedActive,
  };
  tradeIosHeadlineListeners.forEach((listener) => listener());
}

export const subscribeTradeIosHeadline = (listener: () => void) => {
  tradeIosHeadlineListeners.add(listener);
  return () => {
    tradeIosHeadlineListeners.delete(listener);
  };
};

export const getTradeIosHeadline = (): TradeIosHeadline => tradeIosHeadline;

// ---------------------------------------------------------------------------
// Opening the New Order screen from the "+" button
// ---------------------------------------------------------------------------

/**
 * Opens the New Order screen for the symbol the user last looked at on the chart.
 *
 * It runs the same checks as the "Trade" action of a position: guests are asked to log in first,
 * and read-only (investor) logins get the "password required" popup instead.
 * After those checks, it pushes the Order Ticket as a new native screen (like History's
 * clock pushes its filter) and prefetches the ticket data, all in one immediate action.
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

  runImmediateAction('trade.newOrder.open', () => {
    safeRouterPush(router, { pathname: '/trade/order-ticket', params: { symbol, origin: 'trade' } });
    prefetchOrderTicketData(String(options.resolvedLogin ?? ''), symbol);
  });
}

/**
 * Opens the Modify Position screen directly from the icon-only top-bar button
 * placed immediately before "+". Targets the currently expanded open position
 * (or the top open position when none is expanded) after running the standard
 * demo-auth, read-only investor, and broker SL/TP capability guards.
 */
export function openTradeIosModifyPosition(options: {
  position: PositionItem | undefined;
  primePositionSnapshot: (position: PositionItem) => void;
  translate: (text: string) => string;
}): void {
  const { position, primePositionSnapshot, translate } = options;
  if (!position) {
    return;
  }

  if (
    requestOrrnnDemoTradeAuth({
      kind: 'position-action',
      symbol: position.symbol,
      action: 'modify',
    })
  ) {
    return;
  }

  if (blockInvestorTradeAction(translate)) {
    return;
  }

  if (isExistingPositionModifyBackendLocked()) {
    Alert.alert(translate(SLTP_COMING_SOON_TITLE), translate(getActiveSltpUnavailableMessage()));
    return;
  }

  runImmediateAction('trade.modifyPosition.open', () => {
    primePositionSnapshot(position);
    showTradePositionAction('modify', position.id);
  });
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

/**
 * The mobile top bar of the Trade screen: menu button, live floating profit/loss,
 * icon-only Modify Position button, and "+".
 *
 * `active` stays in the prop type so callers keep the same API, while both action
 * buttons stay clean borderless circular icon targets (no labels, no glass shell).
 */
export const TradeIosTopBar = memo(function TradeIosTopBar({
  active,
  onNewOrder,
  onModifyPosition,
  modifyDisabled = false,
}: {
  active: boolean;
  onNewOrder: () => void;
  onModifyPosition?: () => void;
  modifyDisabled?: boolean;
}) {
  const T = useTheme({ active });
  const { t } = useTranslation();
  const headline = useSyncExternalStore(subscribeTradeIosHeadline, getTradeIosHeadline, getTradeIosHeadline);

  // With open trades the title is the floating profit/loss, e.g. "-78.32 USD". With none it is
  // just the screen name; a 0.00 readout is never shown.
  const floating = Number.isFinite(headline.floating) ? headline.floating : 0;
  const title = headline.hasOpenPositions
    ? `${fmt.pnlPrecise(floating)} ${headline.currency || 'USD'}`
    : t('Trade');
  const titleColor = headline.hasOpenPositions ? (floating >= 0 ? T.up : T.down) : undefined;
  const isModifyDisabled = modifyDisabled || !onModifyPosition;

  return (
    <AppHeader
      title={title}
      titleColor={titleColor}
      noBorder
      sideSlotWidth={TRADE_IOS_HEADER_ACTIONS_WIDTH}
      rightActions={
        <View style={styles.topBarActions}>
          {/* Icon-only Modify Position button positioned directly before "+". */}
          <FastPressable
            onPress={onModifyPosition}
            disabled={isModifyDisabled}
            activateOnPressIn={Platform.OS !== 'ios'}
            activateOnTouchStart={Platform.OS !== 'ios'}
            latencyLabel="trade.modifyPosition.open"
            unstable_pressDelay={0}
            hitSlop={MODIFY_POSITION_BUTTON_HIT_SLOP}
            accessibilityRole="button"
            accessibilityLabel={t('Modify position')}
            accessibilityState={{ disabled: isModifyDisabled }}
            testID="trade-ios-modify-position-button"
            style={[styles.modifyPositionButton, isModifyDisabled && styles.topBarActionDisabled]}
          >
            <Ionicons name="create-outline" size={22} color={T.text} />
          </FastPressable>

          {/* The round "+" button. Mirrors History's top-right icon: a clean borderless
              44x44 circular tap target with just the icon, immediate touch-down
              activation on Android so right-edge taps open New Order reliably on the first tap,
              and clean release activation on iOS. */}
          <FastPressable
            onPress={onNewOrder}
            activateOnPressIn={Platform.OS !== 'ios'}
            activateOnTouchStart={Platform.OS !== 'ios'}
            latencyLabel="trade.newOrder.open"
            unstable_pressDelay={0}
            hitSlop={NEW_ORDER_BUTTON_HIT_SLOP}
            accessibilityRole="button"
            accessibilityLabel={t('Order')}
            testID="trade-ios-new-order-button"
            style={styles.newOrderButton}
          >
            <Ionicons name="add" size={26} color={T.text} />
          </FastPressable>
        </View>
      }
    />
  );
});

// ---------------------------------------------------------------------------
// Account rows and the "Positions" band
// ---------------------------------------------------------------------------

// One plain row: the name on the left, the number on the right. Memoized so static rows
// (Balance, Credit, unchanged Margin / Margin Level) bail out on floating-only ticks.
const TradeIosMetricRow = memo(function TradeIosMetricRow({
  label,
  value,
  T,
}: {
  label: string;
  value: string;
  T: ThemeColors;
}) {
  return (
    <View style={styles.metricRow}>
      <Text numberOfLines={1} style={[styles.metricLabel, { color: T.text }]}>{label}:</Text>
      <Text numberOfLines={1} style={[styles.metricValue, { color: T.text }]}>{value}</Text>
    </View>
  );
});

const BAND_MENU_HIT_SLOP = { top: 14, bottom: 14, left: 16, right: 16 } as const;
const BAND_MENU_PRESS_RETENTION = { top: 28, bottom: 28, left: 28, right: 28 } as const;

// Memoized Positions/Orders section band so live Equity/Free Margin ticks never re-render the
// switcher tabs or bulk action button.
const TradeIosPositionsBand = memo(function TradeIosPositionsBand({
  showSectionTabs,
  isPendingSection,
  pendingOrdersCount,
  onSelectSection,
  onBulkPress,
  bulkDisabled,
  bandColor,
  T,
  t,
}: {
  showSectionTabs: boolean;
  isPendingSection: boolean;
  pendingOrdersCount: number;
  onSelectSection?: (section: 'positions' | 'pending') => void;
  onBulkPress: () => void;
  bulkDisabled: boolean;
  bandColor: string;
  T: ThemeColors;
  t: (key: string) => string;
}) {
  const handleSelectPositions = useCallback(() => {
    onSelectSection?.('positions');
  }, [onSelectSection]);
  const handleSelectPending = useCallback(() => {
    onSelectSection?.('pending');
  }, [onSelectSection]);

  return (
    <View style={[styles.band, { backgroundColor: bandColor }]}>
      {showSectionTabs && onSelectSection ? (
        <View style={styles.bandTabs} accessibilityRole="tablist">
          <FastPressable
            latencyLabel="trade.section.positions"
            accessibilityRole="tab"
            accessibilityLabel={t('Positions')}
            accessibilityState={{ selected: !isPendingSection }}
            onPress={handleSelectPositions}
            unstable_pressDelay={0}
            hitSlop={8}
          >
            <Text style={[styles.bandTitle, { color: isPendingSection ? T.textMuted : T.text }]}>
              {t('Positions')}
            </Text>
          </FastPressable>

          <FastPressable
            latencyLabel="trade.section.pending"
            accessibilityRole="tab"
            accessibilityLabel={t('Pending Orders')}
            accessibilityState={{ selected: isPendingSection }}
            onPress={handleSelectPending}
            unstable_pressDelay={0}
            hitSlop={8}
          >
            <Text style={[styles.bandTitle, { color: isPendingSection ? T.text : T.textMuted }]}>
              {t('Orders')} {pendingOrdersCount}
            </Text>
          </FastPressable>
        </View>
      ) : (
        <Text style={[styles.bandTitle, { color: T.text }]}>{t('Positions')}</Text>
      )}

      {/* "..." opens the bulk menu (close all, close losing, ...). Fires on press-in with a generous
          hitSlop/retention area so iOS FlatList touch-cancelling on small finger wobble never drops taps. */}
      <FastPressable
        latencyLabel="trade.bulk.open"
        accessibilityRole="button"
        accessibilityLabel={t(isPendingSection ? 'Pending order bulk options' : 'Position bulk options')}
        disabled={bulkDisabled}
        accessibilityState={{ disabled: bulkDisabled }}
        onPress={onBulkPress}
        activateOnPressIn
        activateOnTouchStart={false}
        unstable_pressDelay={0}
        hitSlop={BAND_MENU_HIT_SLOP}
        pressRetentionOffset={BAND_MENU_PRESS_RETENTION}
        style={[styles.bandMenuButton, bulkDisabled && styles.bandMenuButtonDisabled]}
      >
        <Ionicons name="ellipsis-horizontal" size={20} color={T.textMuted} />
      </FastPressable>
    </View>
  );
});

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
  activeSection: 'positions' | 'pending';
  onSelectSection?: (section: 'positions' | 'pending') => void;
  pendingOrdersCount: number;
  onBulkPress: () => void;
  bulkDisabled: boolean;
}) {
  const { t } = useTranslation();

  // Never show "NaN": a missing number is drawn as 0.
  const safe = (value: number) => (Number.isFinite(value) ? value : 0);

  // "87,952.50%" from the shared formatter, without the % sign (the label already says "(%)").
  const marginLevelText = formatMarginLevel(safe(account.marginLevel), fmt.decimal).replace(/%$/, '');

  const isPendingSection = activeSection === 'pending';

  // The "Orders" tab only shows when there is something behind it.
  const showSectionTabs = Boolean(onSelectSection) && (pendingOrdersCount > 0 || isPendingSection);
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
      <TradeIosPositionsBand
        showSectionTabs={showSectionTabs}
        isPendingSection={isPendingSection}
        pendingOrdersCount={pendingOrdersCount}
        onSelectSection={onSelectSection}
        onBulkPress={onBulkPress}
        bulkDisabled={bulkDisabled}
        bandColor={bandColor}
        T={T}
        t={t}
      />
    </>
  );
});

const styles = StyleSheet.create({
  // Horizontal row hosting the icon-only Modify Position button directly before "+".
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },

  // Icon-only circular Modify Position button directly before "+".
  modifyPositionButton: {
    width: MODIFY_POSITION_BUTTON_SIZE,
    height: MODIFY_POSITION_BUTTON_SIZE,
    borderRadius: MODIFY_POSITION_BUTTON_SIZE / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },

  topBarActionDisabled: {
    opacity: 0.35,
  },

  // The round "+" button: a clean borderless 44x44 circular tap target with just the
  // icon on top, like History's clock button.
  // Clip to the circle radius so Android press ripples stay neatly inside the ring.
  newOrderButton: {
    width: NEW_ORDER_BUTTON_SIZE,
    height: NEW_ORDER_BUTTON_SIZE,
    borderRadius: NEW_ORDER_BUTTON_SIZE / 2,
    overflow: 'hidden',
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
    minWidth: 44,
    minHeight: 34,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },

  bandMenuButtonDisabled: {
    opacity: 0.45,
  },
});
