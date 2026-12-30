// =============================================================================
// FILE: src/features/trade/PendingOrdersSection.tsx
//
// What this file does in the UI (in simple words):
// Renders the "Pending Orders" section and each individual Pending Order card
// (`PendingOrderRow`) on the Trade screen.
//
// How it works:
// 1. Live Pending Orders Query (`usePendingOrdersQuery`):
//    Fetches the active account's working limit/stop orders and keeps them
//    scoped to the current broker session (`useActiveBrokerQuerySession`).
// 2. Professional Pending Order Card (`PendingOrderRow`):
//    - Subscribes to live Bid/Ask quotes (`useLiveQuoteSubscription` &
//      `useLiveQuoteSnapshot`) only while the section is visible (`active`).
//    - Top summary row shows `#ticket`, clean uppercase symbol, semantic
//      BUY/SELL order-type pill badge, lot volume, target `Order Price -> Live Ask/Bid`
//      progression, and an institutional amber `PENDING` status pill with a
//      right-hand chevron indicator.
//    - Bottom protection strip shows `SL`, `TP`, optional `Stop Limit`, and
//      `Expiry` (`GTC` or timestamp) in a structured horizontal bar.
//    - Tapping the card opens `/trade/pending-order` to modify or cancel the
//      order without any unwanted drop-shadow or dark press-box flash.
// 3. Bulk Pending Order Operations (`showBulkSheet`):
//    Opens an MT5-style action sheet allowing the user to bulk-delete pending
//    orders by category (all, limit, stop, buy, sell) when not in investor
//    read-only mode.
// =============================================================================

import { ActivityIndicator, Alert, Platform, StyleSheet, Text, View } from 'react-native';
import * as React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { usePendingOrdersQuery } from '../../query/pendingOrders';
import { invalidateSessionQueryRoots, useActiveBrokerQuerySession } from '../../query/authenticatedQueryScope';
import { cancelPendingOrder, type PendingOrderReadModel } from '../../api/orders/pendingOrders';
import { classifyTradingError } from '../../api/tradingErrors';
import { useLiveQuoteSnapshot, useLiveQuoteSubscription } from '../quotes/useLiveQuotes';
import { useTheme } from '../../ui/theme/useTheme';
import { FastPressable } from '../../ui/components/FastPressable';
import { spacing, FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TABULAR_NUMS } from '../../ui/theme';
import { useUIState, type ActionSheetConfig } from '../../state/uiState';
import { useIsDarkTheme } from '../../state/themeMode';
import { runImmediateAction } from '../../utils/actionLatency';
import { blockInvestorTradeAction, useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';
import { captureActiveBrokerSessionOwnerStamp, isActiveBrokerSessionOwnerStampCurrent, type ActiveBrokerSessionOwnerStamp } from '../../state/activeBrokerSession';
import { removePendingOrdersBatch, usePendingOrdersState } from '../../state/pendingOrdersState';
import {
  PENDING_BULK_OPTIONS,
  PENDING_ORDER_TYPE_BULK_OPTIONS,
  selectPendingOrdersForBulk,
} from './pendingBulkCancel';
import { cancelBulkPendingOrdersImmediately } from './pendingBulkFlow';
import { useTranslation } from '../../i18n/useTranslation';
import { openModifyPositionModal } from '../modify-position/modifyPositionModalController';
import { pendingOrderToModifyTarget } from '../modify-position/utils/modifyPositionRuntimeDeps';
import { safeRouterPush } from '../../utils/navigation';

// Shows a confirmation dialog on both native (Alert.alert) and web (window.confirm, since RN-Web Alert.alert is a no-op).
function confirmPendingOrderCancel(
  title: string,
  message: string,
  keepLabel: string,
  deleteLabel: string,
  onConfirm: () => void,
): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && window.confirm(`${title}\n\n${message}`)) {
      onConfirm();
    }
    return;
  }

  Alert.alert(title, message, [
    { text: keepLabel, style: 'cancel' },
    { text: deleteLabel, style: 'destructive', onPress: onConfirm },
  ]);
}

// Surfaces cancellation errors on both native and web.
function showPendingOrderError(title: string, message: string): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(`${title}: ${message}`);
    }
    return;
  }

  Alert.alert(title, message);
}

// Unified mobile typography refinement (iOS & Android) for pending order rows on the Trade screen.
const PENDING_IOS_TYPOGRAPHY = Platform.OS === 'ios' || Platform.OS === 'android';

// Formats a symbol string into clean uppercase display format (e.g. "EUR/USD" -> "EURUSD").
function formatPendingSymbol(symbol: string): string {
  return String(symbol || '').replace(/\//g, '').trim().toUpperCase() || '—';
}

// Formats a pending order's lot volume to 2 decimal places when numeric (e.g. 0.1 -> "0.10").
function formatPendingVolume(volume: number | string | null | undefined): string {
  const numeric = typeof volume === 'number' ? volume : Number(volume);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric.toFixed(2);
  }

  return String(volume ?? '0.00');
}

// Formats a price number cleanly without trailing floating-point noise, or returns '—' when unset.
function formatPendingPrice(value: number | string | null | undefined): string {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return '—';
  }

  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : String(numeric);
}

const memoizeComponent = <P extends object>(
  component: (props: P) => React.ReactElement | null,
): React.ComponentType<P> =>
  typeof (React as { memo?: typeof React.memo }).memo === 'function'
    ? (React as { memo: typeof React.memo }).memo(component)
    : component;

/**
 * Renders a single professional Pending Order card in the Trade screen list.
 * Tapping the card navigates to the Pending Order detail/modify screen.
 */
function PendingOrderRowInner({
  order,
  active,
  namespace,
  onLongPress,
  onMorePress,
}: {
  order: PendingOrderReadModel;
  active: boolean;
  namespace: string;
  onLongPress?: (order: PendingOrderReadModel) => void;
  onMorePress?: (order: PendingOrderReadModel) => void;
}) {
  // Read active Light/Dark theme tokens and translation helper.
  const T = useTheme();
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const investorReadOnly = useInvestorReadOnlySession();
  const queryClient = useQueryClient();
  const [canceling, setCanceling] = useState(false);
  const cancelingTicketRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Subscribe to this order symbol's live market quote stream while the screen is active.
  useLiveQuoteSubscription(order.symbol, active);

  // Read throttled (200ms) live Bid/Ask snapshot so the card shows how close market price is to the trigger price.
  const quote = useLiveQuoteSnapshot(order.symbol, active, 200);

  // Determine whether this pending order is a Buy-side or Sell-side order.
  const isBuy = order.type.startsWith('buy');

  // Resolve semantic Buy (blue) or Sell (red) accent colors with safe fallbacks.
  const sideColor = isBuy
    ? (T.trading?.buy?.hover ?? '#3B82F6')
    : (T.trading?.sell?.hover ?? '#EF4444');

  const sideBadgeBg = isBuy
    ? (isDark ? 'rgba(59, 130, 246, 0.16)' : 'rgba(37, 99, 235, 0.10)')
    : (isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(220, 38, 38, 0.10)');

  // Amber status colors for the "Pending" badge in Dark and Light themes.
  const pendingColor = isDark ? '#FBBF24' : '#D97706';
  const pendingBadgeBg = isDark ? 'rgba(251, 191, 36, 0.12)' : 'rgba(217, 119, 6, 0.10)';
  const pendingBadgeBorder = isDark ? 'rgba(251, 191, 36, 0.24)' : 'rgba(217, 119, 6, 0.22)';

  // Destructive tint for the per-order cancel "X" button matching dark and light themes (>= 4.5:1 AA contrast in light mode).
  const cancelColor = isDark ? '#F87171' : '#B91C1C';
  const cancelBg = isDark ? 'rgba(239, 68, 68, 0.14)' : 'rgba(185, 28, 28, 0.08)';
  const cancelBorder = isDark ? 'rgba(239, 68, 68, 0.28)' : 'rgba(185, 28, 28, 0.30)';

  // Card surface and hairline divider colors tailored for Light and Dark mode.
  const cardBg = isDark ? '#1E1E1E' : T.glass2;
  const dividerColor = isDark ? (T.borderSubtle ?? 'rgba(255,255,255,0.07)') : T.border;

  // Format expiration readout: "GTC" (Good Till Cancelled) or localized expiration date/time.
  const expiry = order.timeInForce === 'GTC'
    ? t('GTC')
    : order.expiry
      ? new Date(order.expiry * 1000).toLocaleString()
      : t('GTC');

  // Buy orders trigger against the live Ask price; Sell orders trigger against the live Bid price.
  const liveMarketPrice = isBuy ? quote?.ask : quote?.bid;
  const hasSl = typeof order.sl === 'number' && Number.isFinite(order.sl) && order.sl > 0;
  const hasTp = typeof order.tp === 'number' && Number.isFinite(order.tp) && order.tp > 0;
  const hasStopLimit = typeof order.priceLimit === 'number' && Number.isFinite(order.priceLimit) && order.priceLimit > 0;

  const executeCancel = useCallback(async (capturedOwner: ActiveBrokerSessionOwnerStamp, capturedTicket: number) => {
    if (!mountedRef.current || cancelingTicketRef.current) return;
    if (blockInvestorTradeAction(t)) return;
    if (
      !isActiveBrokerSessionOwnerStampCurrent(capturedOwner)
      || capturedOwner.cacheNamespace !== namespace
      || Number(capturedOwner.accountLogin) !== order.accountLogin
    ) {
      return;
    }

    // Abort if the pending order was already filled/cancelled while the confirmation dialog was open.
    const storeState = usePendingOrdersState.getState();
    if (
      storeState.cacheNamespace === capturedOwner.cacheNamespace
      && !storeState.orders.some((row) => row.ticket === capturedTicket)
    ) {
      return;
    }

    cancelingTicketRef.current = true;
    if (mountedRef.current) setCanceling(true);
    try {
      const cancelResult = await cancelPendingOrder(capturedTicket);
      if (!isActiveBrokerSessionOwnerStampCurrent(capturedOwner)) return;
      if (cancelResult?.outcome !== 'present') {
        removePendingOrdersBatch(capturedOwner, [capturedTicket]);
      }
      void invalidateSessionQueryRoots(queryClient, capturedOwner.cacheNamespace, ['pendingOrders', 'ordersByLogin', 'accountOrders']);
    } catch (failure) {
      if (mountedRef.current && isActiveBrokerSessionOwnerStampCurrent(capturedOwner)) {
        const feedback = classifyTradingError(failure, { action: 'cancel-pending-order' });
        showPendingOrderError(t('Cancel Failed'), feedback.message);
      }
    } finally {
      cancelingTicketRef.current = false;
      if (mountedRef.current) setCanceling(false);
    }
  }, [namespace, order.accountLogin, queryClient, t]);

  const handleCancelPress = useCallback((event?: { stopPropagation?: () => void }) => {
    event?.stopPropagation?.();
    if (investorReadOnly || cancelingTicketRef.current) return;
    if (blockInvestorTradeAction(t)) return;
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (
      !owner
      || owner.cacheNamespace !== namespace
      || Number(owner.accountLogin) !== order.accountLogin
    ) {
      return;
    }

    const ticket = order.ticket;
    confirmPendingOrderCancel(
      t('Cancel pending order'),
      `${t('Delete pending order')} #${ticket}?`,
      t('Keep Order'),
      t('Delete Order'),
      () => {
        void executeCancel(owner, ticket);
      },
    );
  }, [executeCancel, investorReadOnly, namespace, order.accountLogin, order.ticket, t]);

  // Card tap: opens the unified Modify Position modal for this pending order.
  // Investor (read-only) sessions keep the read-only detail screen instead, since
  // the modal would only let them look at an order they cannot change.
  const handlePress = useCallback(() => {
    if (investorReadOnly) {
      safeRouterPush(router, {
        pathname: '/trade/pending-order',
        params: { ticket: String(order.ticket), accountScope: namespace },
      });
      return;
    }

    openModifyPositionModal({
      kind: 'pending-order',
      initialMode: 'modify',
      target: pendingOrderToModifyTarget(order),
      sessionScope: namespace,
    });
  }, [investorReadOnly, namespace, order]);

  const handleLongPress = useCallback(() => {
    if (investorReadOnly || !onLongPress) return;
    onLongPress(order);
  }, [investorReadOnly, onLongPress, order]);

  const handleMorePress = useCallback(
    (event?: { stopPropagation?: () => void }) => {
      event?.stopPropagation?.();
      if (investorReadOnly || !onMorePress) return;
      onMorePress(order);
    },
    [investorReadOnly, onMorePress, order],
  );

  return (
    <View
      // Static card surface wrapping sibling interactive controls (card tap area + quick-actions/cancel buttons) so interactive buttons are never nested.
      style={[
        styles.orderRow,
        {
          backgroundColor: cardBg,
          borderColor: T.border,
        },
      ]}
    >
      <FastPressable
        accessibilityRole="button"
        accessibilityLabel={`Pending order ${order.ticket}, ${order.type.replace(/_/g, ' ')}, ${order.symbol}`}
        accessibilityHint={investorReadOnly ? t('View pending order details') : t('Modify or cancel this pending order')}
        unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
        onPress={handlePress}
        onLongPress={!investorReadOnly && onLongPress ? handleLongPress : undefined}
        style={styles.orderRowTapArea}
      >
        {/* ── Top Summary Section: Left Column (Ticket, Symbol/Side/Vol, Target -> Live Price) & Right Column (Status + Chevron) ── */}
        <View style={styles.headerRow}>
          {/* Left Column: shares one clean vertical left edge like Open Position cards. */}
          <View style={styles.leftCol}>
            {/* Line 1: Ticket ID (#ticket). */}
            <Text style={[styles.ticket, PENDING_IOS_TYPOGRAPHY && styles.ticketIos, { color: T.textMuted }]} selectable={false} numberOfLines={1}>
              #{order.ticket}
            </Text>

            {/* Line 2: Instrument Symbol + Colored Order Type Badge (e.g. "buy limit") + Lot Volume. */}
            <View style={styles.symbolLine}>
              <Text style={[styles.symbol, PENDING_IOS_TYPOGRAPHY && styles.symbolIos, { color: T.text }]} numberOfLines={1}>
                {formatPendingSymbol(order.symbol)}
              </Text>
              <View style={[styles.sideBadge, { backgroundColor: sideBadgeBg }]}>
                <Text style={[styles.sideText, PENDING_IOS_TYPOGRAPHY && styles.sideTextIos, { color: sideColor }]}>
                  {t(order.type.replace(/_/g, ' '))}
                </Text>
              </View>
              <Text style={[styles.volume, PENDING_IOS_TYPOGRAPHY && styles.volumeIos, { color: T.textMuted }]} numberOfLines={1}>
                {formatPendingVolume(order.volume)} {t('lots')}
              </Text>
            </View>

            {/* Line 3: Order Trigger Price -> Current Live Market Price (Ask/Bid). */}
            <View style={styles.priceProgressionRow}>
              <Text
                numberOfLines={1}
                style={[styles.orderPriceText, PENDING_IOS_TYPOGRAPHY && styles.orderPriceTextIos, { color: T.text }]}
              >
                {formatPendingPrice(order.price)}
              </Text>
              <Ionicons name="arrow-forward-outline" size={PENDING_IOS_TYPOGRAPHY ? 12 : 13} color={T.textMuted} style={styles.priceArrow} />
              <Text
                numberOfLines={1}
                style={[styles.livePriceText, PENDING_IOS_TYPOGRAPHY && styles.livePriceTextIos, { color: T.textSub }]}
              >
                {formatPendingPrice(liveMarketPrice)}
              </Text>
              <Text style={[styles.marketSideHint, PENDING_IOS_TYPOGRAPHY && styles.marketSideHintIos, { color: T.textMuted }]}>
                ({t(isBuy ? 'Ask' : 'Bid')})
              </Text>
            </View>
          </View>

          {/* Right Column: Amber "Pending" status pill (padded clear of sibling action buttons), expiry + chevron below. */}
          <View style={styles.rightCol}>
            <View
              style={[
                styles.statusRow,
                !investorReadOnly && (onMorePress ? styles.statusRowWithActions : styles.statusRowWithCancel),
              ]}
            >
              <View
                style={[
                  styles.statusBadge,
                  {
                    backgroundColor: pendingBadgeBg,
                    borderColor: pendingBadgeBorder,
                  },
                ]}
              >
                <View style={[styles.statusDot, { backgroundColor: pendingColor }]} />
                <Text style={[styles.statusText, PENDING_IOS_TYPOGRAPHY && styles.statusTextIos, { color: pendingColor }]}>{t('Pending')}</Text>
              </View>
            </View>

            <View style={styles.expiryRightRow}>
              <Ionicons name="time-outline" size={12} color={T.textMuted} />
              <Text style={[styles.expiryText, PENDING_IOS_TYPOGRAPHY && styles.expiryTextIos, { color: T.textMuted }]} numberOfLines={1}>
                {expiry}
              </Text>
              <Ionicons name="chevron-forward" size={14} color={T.textMuted} />
            </View>
          </View>
        </View>

        {/* ── Bottom Protection Strip: Stop Loss (SL), Take Profit (TP), and optional Stop Limit ── */}
        <View style={[styles.protectionStrip, { borderTopColor: dividerColor }]}>
          {/* Stop Loss Cell */}
          <View style={styles.protectionCell}>
            <Text style={[styles.detailLabel, PENDING_IOS_TYPOGRAPHY && styles.detailLabelIos, { color: T.textMuted }]}>{t('SL')}</Text>
            <Text
              numberOfLines={1}
              style={[
                styles.detailValue,
                PENDING_IOS_TYPOGRAPHY && styles.detailValueIos,
                { color: hasSl ? (T.down ?? '#EF4444') : T.textSub },
              ]}
            >
              {hasSl ? formatPendingPrice(order.sl) : '—'}
            </Text>
          </View>

          {/* Take Profit Cell */}
          <View style={[styles.protectionCell, !hasStopLimit && styles.protectionCellRight]}>
            <Text style={[styles.detailLabel, PENDING_IOS_TYPOGRAPHY && styles.detailLabelIos, { color: T.textMuted }]}>{t('TP')}</Text>
            <Text
              numberOfLines={1}
              style={[
                styles.detailValue,
                PENDING_IOS_TYPOGRAPHY && styles.detailValueIos,
                { color: hasTp ? (T.up ?? '#10B981') : T.textSub },
              ]}
            >
              {hasTp ? formatPendingPrice(order.tp) : '—'}
            </Text>
          </View>

          {/* Optional Stop-Limit Trigger Price Cell (only shown for buy_stop_limit / sell_stop_limit orders) */}
          {hasStopLimit ? (
            <View style={[styles.protectionCell, styles.protectionCellRight]}>
              <Text style={[styles.detailLabel, PENDING_IOS_TYPOGRAPHY && styles.detailLabelIos, { color: T.textMuted }]}>{t('Stop Limit')}</Text>
              <Text numberOfLines={1} style={[styles.detailValue, PENDING_IOS_TYPOGRAPHY && styles.detailValueIos, { color: T.text }]}>
                {formatPendingPrice(order.priceLimit)}
              </Text>
            </View>
          ) : null}
        </View>
      </FastPressable>

      {/* Sibling quick-actions and cancel "X" buttons placed outside the outer card Pressable for clean web/a11y semantics. */}
      {!investorReadOnly ? (
        <View style={styles.cardActionsOverlay}>
          {onMorePress ? (
            <FastPressable
              accessibilityRole="button"
              accessibilityLabel={t('Pending order actions')}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 2 }}
              unstable_pressDelay={0}
              onPress={handleMorePress}
              style={({ pressed }) => [
                styles.moreActionButton,
                {
                  borderColor: dividerColor,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Ionicons name="ellipsis-horizontal" size={14} color={T.textMuted} />
            </FastPressable>
          ) : null}
          <FastPressable
            accessibilityRole="button"
            accessibilityLabel={`${t('Cancel pending order')} #${order.ticket}`}
            accessibilityState={{ disabled: canceling, busy: canceling }}
            testID={`pending-order-cancel-${order.ticket}`}
            hitSlop={onMorePress ? { top: 8, bottom: 8, left: 2, right: 8 } : 8}
            disabled={canceling}
            onPress={handleCancelPress}
            style={({ pressed }) => [
              styles.cancelBtn,
              {
                backgroundColor: cancelBg,
                borderColor: cancelBorder,
                opacity: canceling ? 0.6 : pressed ? 0.72 : 1,
              },
            ]}
          >
            {canceling ? (
              <ActivityIndicator size="small" color={cancelColor} />
            ) : (
              <Ionicons name="close" size={14} color={cancelColor} />
            )}
          </FastPressable>
        </View>
      ) : null}
    </View>
  );
}

export const PendingOrderRow = memoizeComponent(PendingOrderRowInner);

/**
 * Renders the complete Pending Orders section, including:
 * - Optional section header with count and "Bulk" button (when `hideHeader` is false).
 * - Error retry banner if the pending orders query fails.
 * - Loading / Empty state when no working pending orders exist.
 * - List of `PendingOrderRow` cards for each working pending order.
 */
export function PendingOrdersSection({
  active,
  hideHeader = false,
}: {
  active: boolean;
  hideHeader?: boolean;
}) {
  const T = useTheme();
  const { t } = useTranslation();
  const session = useActiveBrokerQuerySession();
  const { data, isPending, isError, refetch } = usePendingOrdersQuery(active);
  const investorReadOnly = useInvestorReadOnlySession();
  const isDark = useIsDarkTheme();
  const showTradeActionSheet = useUIState(state => state.showTradeActionSheet);

  // Track the action sheet config owned by this component so we only dismiss our own sheet on unmount/blur.
  const ownedSheet = useRef<ActionSheetConfig | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const readOnlyRef = useRef(investorReadOnly);
  readOnlyRef.current = investorReadOnly;
  const openingRoute = useRef(false);

  // Safely closes the pending-order bulk action sheet if it is still the active Trade sheet.
  const dismissOwnedSheet = useCallback(() => {
    // Never dismiss a Positions menu that replaced this pending-order menu.
    if (ownedSheet.current && useUIState.getState().scopedActionSheets.trade === ownedSheet.current) {
      useUIState.getState().hideTradeActionSheet();
    }

    ownedSheet.current = null;
  }, []);

  // Automatically close the bulk sheet if the screen becomes inactive, switches accounts, or enters investor read-only mode.
  useEffect(() => {
    if (!active || investorReadOnly) dismissOwnedSheet();
    return dismissOwnedSheet;
  }, [active, session?.cacheNamespace, investorReadOnly, dismissOwnedSheet]);

  // Builds and opens the MT5-style bulk pending-order cancellation sheet.
  const showBulkSheet = () => {
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!activeRef.current || readOnlyRef.current || !owner || owner.cacheNamespace !== session?.cacheNamespace || !data.length) return;
    openingRoute.current = false;
    const bulkOptions = [
      ...PENDING_BULK_OPTIONS,
      ...PENDING_ORDER_TYPE_BULK_OPTIONS.filter(
        option => selectPendingOrdersForBulk(data, option.mode, owner.accountLogin).length > 0,
      ),
    ];
    const config: ActionSheetConfig = {
      presentation: 'mt5Plain', showActionIcons: true, detent: 'auto',
      instantOpen: true, entryMotion: 'mt5Slide', runActionAfterClose: false,
      actions: bulkOptions.map(option => ({
        label: t(option.label),
        icon: <Ionicons name={option.icon} size={20} color={isDark ? '#EEF1F5' : '#4F535C'} />,
        disabled: selectPendingOrdersForBulk(data, option.mode, owner.accountLogin).length === 0,
        onPress: () => {
          if (!activeRef.current || readOnlyRef.current || openingRoute.current
            || !isActiveBrokerSessionOwnerStampCurrent(owner)
            || selectPendingOrdersForBulk(data, option.mode, owner.accountLogin).length === 0) return;

          openingRoute.current = true;
          dismissOwnedSheet();
          void cancelBulkPendingOrdersImmediately(option.mode, {
            orders: data,
            owner,
            translate: t,
          });
        },
      })),
    };

    ownedSheet.current = config;
    runImmediateAction('trade.pendingBulk.open', () => showTradeActionSheet(config));
  };

  return <View style={styles.container}>
    {!hideHeader ? (
      <View style={[styles.header, { borderBottomColor: T.border }]}>
        <View style={styles.headingText}>
          <Text accessibilityRole="header" style={[styles.title, { color: T.text }]}>{t('Pending Orders')}</Text>
          <Text style={[styles.sectionMeta, { color: T.textMuted }]}>
            {isPending && active ? t('Loading…') : `${data.length} ${t('pending')}`}
          </Text>
        </View>
        {!investorReadOnly ? <FastPressable accessibilityRole="button" accessibilityLabel="Pending order bulk options"
          disabled={!active || data.length === 0} accessibilityState={{ disabled: !active || data.length === 0 }}
          latencyLabel="trade.pendingBulk.open"
          onPress={showBulkSheet}
          style={({ pressed }) => [styles.bulkButton, { borderColor: T.border, backgroundColor: pressed ? T.glass3 : T.glass1, opacity: active && data.length ? 1 : 0.45 }]}>
          <Text style={[styles.bulkButtonText, { color: T.textMuted }]}>{t('Bulk')}</Text>
        </FastPressable> : null}
      </View>
    ) : null}
    {isError ? <FastPressable accessibilityRole="button" accessibilityLabel={t('Retry pending orders')}
      style={[styles.errorMessage, { backgroundColor: T.glass2, borderColor: T.border }]}
      onPress={() => { void refetch(); }}>
      <Ionicons name="alert-circle-outline" size={20} color={T.down} />
      <Text accessibilityRole="alert" style={[styles.errorText, { color: T.textSub }]}>{t('Could not load pending orders. Tap to retry.')}</Text>
      <Ionicons name="refresh-outline" size={18} color={T.textMuted} />
    </FastPressable> : null}
    {!data.length && !isError ? <View style={styles.emptyState}>
      {isPending && active ? <ActivityIndicator color={T.textMuted} /> : <Ionicons name="time-outline" size={32} color={T.textMuted} />}
      <Text style={[styles.emptyTitle, { color: T.textMuted }]}>{t(isPending && active ? 'Loading pending orders…' : 'No pending orders')}</Text>
      {!(isPending && active) ? <Text style={[styles.emptySubtitle, { color: T.textMuted }]}>{t('Your pending orders will appear here')}</Text> : null}
    </View> : null}
    {data.map(order => <PendingOrderRow key={`${session?.cacheNamespace}:${order.ticket}`} order={order} active={active} namespace={session?.cacheNamespace ?? ''} />)}
  </View>;
}

const styles = StyleSheet.create({
  // Outer section wrapper.
  container: {
    minWidth: 0,
  },

  // Standalone section header bar (used when `hideHeader` is false).
  header: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 2,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },

  headingText: { flex: 1, minWidth: 0 },
  title: { fontWeight: FONT_WEIGHT.medium, fontSize: FONT_SIZE.title },
  sectionMeta: { marginTop: 2, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
  bulkButton: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  bulkButtonText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0, textTransform: 'uppercase' },

  // Outer Pending Order card shell — matches `TradePositionRow` geometry with zero tap shadow.
  orderRow: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    minWidth: 0,
    borderRadius: 16,
    borderWidth: 1,
    position: 'relative',
  },

  orderRowTapArea: {
    paddingHorizontal: spacing.md,
    paddingTop: 12,
    paddingBottom: 10,
  },

  // Top two-column layout placing Left Column (ticket/symbol/prices) opposite Right Column (status/expiry).
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },

  // Left vertical stack aligned along a single left edge.
  leftCol: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
    gap: 4,
  },

  // Ticket number (#ticket) at the top-left of the card.
  ticket: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0,
  },

  // Middle line: Symbol + Order Type pill badge + Lot volume.
  symbolLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    minWidth: 0,
    alignSelf: 'stretch',
  },

  // Primary uppercase instrument symbol text.
  symbol: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0,
    flexShrink: 1,
  },

  // Semantic Buy/Sell pill badge for the pending order type (e.g. "buy limit", "sell stop").
  sideBadge: {
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
  },

  // Text inside `sideBadge`.
  sideText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'lowercase',
    letterSpacing: 0,
  },

  // Lot volume readout next to the order-type badge.
  volume: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },

  // Price progression line: Target Order Price -> Current Live Market Price.
  priceProgressionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
    minWidth: 0,
    marginTop: 1,
  },

  // Target order trigger price (bold tabular numerals).
  orderPriceText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },

  // Forward arrow icon between order price and live market price.
  priceArrow: {
    marginHorizontal: 1,
    flexShrink: 0,
  },

  // Current live Ask/Bid price.
  livePriceText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },

  // Small "(Ask)" or "(Bid)" label next to the live price.
  marketSideHint: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    flexShrink: 0,
  },

  // Right-hand column holding the amber Pending pill badge on top and Expiry + Chevron below.
  rightCol: {
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    flexShrink: 0,
    gap: 8,
  },

  // Top-right row aligning the amber Pending pill; leaves room for the sibling action button(s).
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  statusRowWithCancel: {
    paddingRight: 30,
  },

  statusRowWithActions: {
    paddingRight: 60,
  },

  cardActionsOverlay: {
    position: 'absolute',
    top: 11,
    right: spacing.md,
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  moreActionButton: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },

  // Compact circular cancel button rendered as a sibling outside the outer card Pressable.
  cancelBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },

  // Amber pill badge indicating the order is actively waiting to trigger.
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },

  // Small circular dot inside the Pending status pill.
  statusDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },

  // "Pending" label inside the status pill.
  statusText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.2,
  },

  // Bottom-right row showing the clock icon, expiry ("GTC"), and forward chevron.
  expiryRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },

  // Expiry text ("GTC" or formatted timestamp).
  expiryText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
    maxWidth: 130,
  },

  // Horizontal bottom strip showing SL, TP, and Stop Limit / Order Price across 3 clean columns.
  protectionStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },

  // Individual metric column in the bottom protection strip.
  protectionCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },

  // Right-aligned last metric cell in the bottom strip.
  protectionCellRight: {
    justifyContent: 'flex-end',
  },

  // Uppercase muted label for SL / TP / Stop Limit.
  detailLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'uppercase',
    letterSpacing: 0,
  },

  // Numeric value for SL / TP / Stop Limit in tabular numerals.
  detailValue: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },

  // iOS-only SF Pro typography refinements for Pending Order rows (Android never applies these).
  ticketIos: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
  symbolIos: {
    fontSize: FONT_SIZE.lg,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
  },
  sideTextIos: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.normal,
  },
  volumeIos: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
  orderPriceTextIos: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
  livePriceTextIos: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
  marketSideHintIos: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.regular,
  },
  statusTextIos: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.badge,
  },
  expiryTextIos: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },
  detailLabelIos: {
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.caps,
  },
  detailValueIos: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
  },

  // Error retry banner when pending orders fail to load.
  errorMessage: {
    marginTop: spacing.sm,
    marginHorizontal: spacing.md,
    padding: spacing.md,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  errorText: { flex: 1, fontSize: FONT_SIZE.md, lineHeight: 19 },

  // Empty state container when there are no pending orders.
  emptyState: { paddingHorizontal: spacing.md, paddingVertical: 32, alignItems: 'center', gap: 8 },
  emptyTitle: { fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold },
  emptySubtitle: { fontSize: FONT_SIZE.sm, textAlign: 'center' },
});

