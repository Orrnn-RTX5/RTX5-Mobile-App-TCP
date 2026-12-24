// =============================================================================
// FILE: ChartTradeReceiptStack.tsx
//
// A small stack of "receipt" cards that shows each trade the user just sent, for example "EURUSD
// Buy 0.10 done". Each tap on Buy or Sell adds one card at the bottom of the stack. First the card
// shows a spinner (the trade is on its way), then a result word: done, placed, check, failed.
// Finished cards disappear on their own after a short time, or when the user taps them. Main
// pieces, in order: size constants, small text helpers, one card (ReceiptRow), and the stack
// (ChartTradeReceiptStack) which is a scrolling list that always shows the newest card. The list
// of cards lives in a separate "controller" object (chartTradeReceiptStackController.ts), which
// this file also re-exports. Screens create one controller, feed it trade events, and give it to
// this component. Used by the chart screen, the order ticket screen and the symbol details screen.
// =============================================================================

// Imports: React hooks, React Native parts, the fast button, and the receipt controller types.
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
    ActivityIndicator,
    FlatList,
    Platform,
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
    type LayoutChangeEvent,
    type ListRenderItem,
} from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import {
    resolveChartTradeReceiptFailureReason,
    selectChartTradeReceiptSnapshotForPane,
    type ChartTradeReceiptSnapshot,
    type ChartTradeQueueEvent,
    type ChartTradeReceiptStackController,
} from './chartTradeReceiptStackController';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Also offer everything from the controller file here, so screens can import both from one place.
export * from './chartTradeReceiptStackController';

// Fixed sizes: each card is 32 points high with a 2 point gap. Fixed sizes let the list know where
// each card is without measuring it, which makes scrolling to the newest card exact.
const CARD_HEIGHT = 32;
const CARD_GAP = 2;
const ITEM_HEIGHT = CARD_HEIGHT + CARD_GAP;

// The small gap drawn between two cards.
// Keep spacing inside FlatList's measured cells, including virtualized ranges.
const ReceiptSeparator = () => <View style={styles.separator} />;

/**
 * Props of the stack: the controller that holds the cards, colors, an optional chart window id (to
 * show only that window's trades), the width of that window, and the top / bottom space.
 */
export type ChartTradeReceiptStackProps = {
    controller: ChartTradeReceiptStackController;
    isDark: boolean;
    buyColor: string;
    sellColor: string;
    chartWindowPaneId?: string;
    paneWidth?: number;
    topOffset?: number;
    bottomOffset?: number;

    /** Optional text replaces the pending spinner for immediate quiet feedback. */
    pendingLabel?: string;
};

// Turns the trade size in lots into text. Very small sizes get three decimals, others two. A
// broken number shows as two dashes.
const formatVolume = (volume: number): string => {
    if (!Number.isFinite(volume)) return '--';
    const precision = Math.abs(volume) < 0.01 ? 3 : 2;
    return volume.toFixed(precision);
};

// The short result word for a finished trade.
const terminalLabel = (event: ChartTradeQueueEvent): string => {
    switch (event.status) {
        // A market trade the server confirmed.
        case 'confirmed':
            return 'done';

        // A pending order (an order waiting for a price) that the server accepted.
        case 'placed':
            return 'placed';

        // The answer did not come back clearly. The user should check the trade list.
        case 'unconfirmed':
            return 'check';
        case 'failed':
            return 'order failed';
        case 'cancelled':
            return 'cancelled';

        // Still pending: no word, the card shows a spinner instead.
        default:
            return '';
    }
};

// One receipt card: symbol, side (Buy / Sell), volume and status. React.memo = skip redrawing when
// the props did not change.
const ReceiptRow = React.memo(({
    event,
    isDark,
    buyColor,
    sellColor,
    onDismiss,
    pendingLabel,
    cardHeight,
    compact = false,
}: {
    event: ChartTradeQueueEvent;
    isDark: boolean;
    buyColor: string;
    sellColor: string;
    onDismiss: (queueId: number) => void;
    pendingLabel?: string;
    cardHeight?: number;
    compact?: boolean;
}) => {
    // Blue-ish for buy, red-ish for sell (colors come from the screen's theme).
    const sideColor = event.side === 'buy' ? buyColor : sellColor;
    const isPending = event.status === 'pending';
    const isFailed = event.status === 'failed';
    const failedColor = isDark ? '#EF4444' : '#DC2626';

    // Status color: blue for confirmed/placed ("done" / "placed"), red for "order failed",
    // amber for "check", otherwise the side color (e.g. pending "sent").
    const statusColor = isFailed
        ? failedColor
        : event.status === 'unconfirmed'
            ? '#F59E0B'
            : event.status === 'confirmed' || event.status === 'placed'
                ? buyColor
                : sideColor;

    // Some screens show a fixed word such as "sent" instead of the spinner while the trade is
    // pending.
    // A failed row shows the concise server reason when one is known (for example
    // "Market closed"), with a repeat count when identical failures coalesced.
    const failureReason = isFailed ? resolveChartTradeReceiptFailureReason(event) : undefined;
    const failureCount = event.failureCount ?? 1;
    const failedLabel = failureReason
        ? (failureCount > 1 ? `${failureReason} ×${failureCount}` : failureReason)
        : terminalLabel(event);
    const label = isPending && pendingLabel ? pendingLabel : isFailed ? failedLabel : terminalLabel(event);
    const failureDetailText = isFailed
        ? (event.feedback?.detail || event.feedback?.message || '').trim()
        : '';
    const accessibilityStatusText = failureDetailText && failureDetailText !== label
        ? `${label}. ${failureDetailText}`
        : label;

    return (
        // The whole card is a button: tapping a finished card removes it. It cannot be tapped while
        // the trade is still pending.
        <Pressable

            // Screen readers read out the card when it changes, without cutting off other speech.
            accessibilityLiveRegion="polite"
            accessibilityRole={isPending ? 'alert' : 'button'}
            accessibilityLabel={
                `${event.symbol}, ${event.side}, ${formatVolume(event.volume)} lots, `
                + (isPending ? pendingLabel || 'pending' : accessibilityStatusText)
            }
            accessibilityHint={isPending ? undefined : 'Dismiss trade receipt'}
            disabled={isPending}
            onPress={() => onDismiss(event.queueId)}

            // Card colors for dark or light theme, and a little fade while pressed.
            style={({ pressed }) => [
                styles.card,
                cardHeight !== undefined && { height: cardHeight },
                compact && styles.cardCompact,
                {
                    backgroundColor: isDark ? '#171B24' : '#FFFFFF',
                    borderColor: isFailed
                        ? (isDark ? 'rgba(239,68,68,0.45)' : 'rgba(220,38,38,0.35)')
                        : (isDark ? 'rgba(255,255,255,0.13)' : 'rgba(15,23,42,0.13)'),
                    shadowColor: isDark ? '#000000' : '#64748B',
                },
                pressed && styles.cardPressed,
            ]}
        >
            {/* Symbol name, with any slash removed (for example "EUR/USD" becomes "EURUSD"). */}
            <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.35}
                style={[styles.symbol, { color: isDark ? '#F8FAFC' : '#0F172A' }]}
            >
                {event.symbol.replace(/\//g, '')}
            </Text>

            {/* "Buy" or "Sell" in the side color. */}
            <Text numberOfLines={1} maxFontSizeMultiplier={1.35} style={[styles.side, compact && styles.sideCompact, { color: sideColor }]}>
                {event.side === 'buy' ? 'Buy' : 'Sell'}
            </Text>

            {/* Trade size in lots. */}
            <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.35}
                style={[styles.volume, compact && styles.volumeCompact, { color: isDark ? '#CBD5E1' : '#475569' }]}
            >
                {formatVolume(event.volume)}
            </Text>

            {/* Status on the right: a spinner while pending, otherwise the result word. */}
            <View style={compact ? [styles.statusSlot, styles.statusSlotCompact] : styles.statusSlot}>
                {isPending && !pendingLabel ? (
                    <ActivityIndicator size="small" color={sideColor} />
                ) : (
                    <Text numberOfLines={1} maxFontSizeMultiplier={1.35} style={[styles.status, { color: statusColor }]}>
                        {label}
                    </Text>
                )}
            </View>
        </Pressable>
    );
});

// Name shown in React developer tools.
ReceiptRow.displayName = 'ChartTradeReceiptRow';

/**
 * The stack of receipt cards. It shows the newest card at the bottom and keeps it in view. It
 * grows with the number of cards up to a maximum height, then scrolls.
 */
export const ChartTradeReceiptStack = React.memo(({
    controller,
    isDark,
    buyColor,
    sellColor,
    chartWindowPaneId,
    paneWidth,
    topOffset = 8,
    bottomOffset = 16,
    pendingLabel,
}: ChartTradeReceiptStackProps) => {
    // Read the card list from the controller and redraw whenever the controller says it changed.
    const snapshot = useSyncExternalStore(
        controller.subscribe,
        controller.getSnapshot,
        controller.getSnapshot,
    );

    // useMemo = remembers a calculated value and only recalculates when the listed inputs change. In
    // split chart view, keep only the cards of trades sent from this chart window.
    const receipts: ChartTradeReceiptSnapshot = useMemo(
        () => chartWindowPaneId
            ? selectChartTradeReceiptSnapshotForPane(snapshot, chartWindowPaneId)
            : snapshot,
        [chartWindowPaneId, snapshot],
    );

    // useRef = a box that keeps a value between redraws without causing a redraw. Boxes for: the
    // list itself, the card ids seen last time, a height to scroll to after layout, and the content
    // height seen last time.
    const listRef = useRef<FlatList<ChartTradeQueueEvent>>(null);
    const previousQueueIdsRef = useRef<ReadonlySet<number>>(new Set());
    const scrollAfterLayoutRef = useRef<number | null>(null);
    const previousContentHeightRef = useRef(0);

    // useState = a value the component remembers; changing it redraws. Here: the measured free
    // height.
    const [availableHeight, setAvailableHeight] = useState<number | null>(null);
    const { height: windowHeight, width: windowWidth, fontScale: rawFontScale } = useWindowDimensions();
    const safeFontScale =
        typeof rawFontScale === 'number' && Number.isFinite(rawFontScale) && rawFontScale > 0
            ? rawFontScale
            : 1;
    const cardHeight = Math.round(CARD_HEIGHT * Math.min(Math.max(1, safeFontScale), 1.35));
    const itemHeight = cardHeight + CARD_GAP;

    // Tallest the list may be: the free height, and at most about two thirds of the screen (never
    // less than 160, never more than 680 points).
    const maxListHeight = Math.min(
        availableHeight ?? windowHeight,
        Math.max(160, Math.min(680, windowHeight * 0.68)),
    );

    // Height of all cards together (no gap after the last one). The list is as tall as its cards,
    // but not taller than the maximum.
    const contentHeight = Math.max(0, receipts.length * itemHeight - CARD_GAP);
    const listHeight = Math.min(
        maxListHeight,
        contentHeight,
    );

    // Compact centered receipt width with enough horizontal room for "order failed" without clipping.
    const preferredListWidth = Math.min(268, Math.max(244, windowWidth * 0.64));

    // In a narrow chart window, keep the list a little narrower than the window.
    const listWidth = Number.isFinite(paneWidth) && Number(paneWidth) > 0
        ? Math.min(preferredListWidth, Math.max(1, Number(paneWidth) - 12))
        : preferredListWidth;
    const compactRow = listWidth < 240;

    // Runs right after each update, before it is shown. When a new card arrives, jump to show it.
    useLayoutEffect(() => {
        // A card is new when its id was not in the list last time.
        const newestQueueId = receipts[receipts.length - 1]?.queueId ?? null;
        const isNewReceipt = newestQueueId !== null
            && !previousQueueIdsRef.current.has(newestQueueId);
        previousQueueIdsRef.current = new Set(receipts.map((receipt) => receipt.queueId));

        // A new card arrived. Remember the new height so we can scroll again once the list has really
        // grown (see the content size handler below).
        if (isNewReceipt) {
            scrollAfterLayoutRef.current = contentHeight !== previousContentHeightRef.current
                ? contentHeight : null;

            // All cards fit: stay at the top. Otherwise jump to the end so the newest card shows.
            if (contentHeight <= listHeight && typeof listRef.current?.scrollToOffset === 'function') {
                listRef.current.scrollToOffset({ offset: 0, animated: false });
            } else if (typeof listRef.current?.scrollToOffset === 'function') {
                listRef.current.scrollToOffset({ offset: Math.max(0, contentHeight - listHeight), animated: false });
            } else {
                listRef.current?.scrollToEnd({ animated: false });
            }

            // No new card, but the height changed (a card was removed). Update the waiting scroll target,
            // and go back to the top when everything fits again.
        } else if (contentHeight !== previousContentHeightRef.current) {
            if (scrollAfterLayoutRef.current !== null) {
                scrollAfterLayoutRef.current = contentHeight;
            }

            if (contentHeight <= listHeight) {
                listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
            }
        }

        previousContentHeightRef.current = contentHeight;
    }, [receipts, contentHeight, listHeight]);

    // useCallback = keeps the same function between redraws so children do not redraw for nothing.
    // Called when the list's content changes size. Finishes the "show the newest card" scroll.
    const handleContentSizeChange = useCallback((_width: number, height: number) => {
        // Not waiting for a scroll, or the size is not the expected new size yet (the list may still
        // report the old rows). Just stay at the top if everything fits.
        // Native content size may still reflect the previous rows during commit.
        // Follow a new receipt once it has laid out, without delaying its display.
        if (
            scrollAfterLayoutRef.current === null ||
            Math.abs(height - scrollAfterLayoutRef.current) > cardHeight / 2
        ) {
            if (height <= listHeight) {
                listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
            }

            return;
        }

        // The list has its new size. Clear the waiting mark and scroll to the newest card.
        scrollAfterLayoutRef.current = null;
        if (height <= listHeight && typeof listRef.current?.scrollToOffset === 'function') {
            listRef.current.scrollToOffset({ offset: 0, animated: false });
        } else {
            listRef.current?.scrollToEnd({ animated: false });
            listRef.current?.scrollToOffset?.({ offset: Math.max(0, height - listHeight), animated: false });
        }
    }, [cardHeight, listHeight]);

    // When the list box itself is laid out or resized, show the top if all fits, else the end.
    const handleListLayout = useCallback(() => {
        if (contentHeight <= listHeight && typeof listRef.current?.scrollToOffset === 'function') {
            listRef.current.scrollToOffset({ offset: 0, animated: false });
        } else {
            listRef.current?.scrollToEnd({ animated: false });
            listRef.current?.scrollToOffset?.({ offset: Math.max(0, contentHeight - listHeight), animated: false });
        }
    }, [contentHeight, listHeight]);

    // Measure the free height of the outer box. Only store it when it really changed.
    const handleHostLayout = useCallback((event: LayoutChangeEvent) => {
        const height = Math.max(0, event.nativeEvent.layout.height);
        setAvailableHeight(current => current === height ? current : height);
    }, []);

    // How the list draws one card. Tapping a card removes it through the controller.
    const rowHeightOverride = cardHeight !== CARD_HEIGHT ? cardHeight : undefined;
    const renderItem = useCallback<ListRenderItem<ChartTradeQueueEvent>>(({ item }) => (
        <ReceiptRow
            event={item}
            isDark={isDark}
            buyColor={buyColor}
            sellColor={sellColor}
            onDismiss={controller.dismiss}
            pendingLabel={pendingLabel}
            cardHeight={rowHeightOverride}
            compact={compactRow}
        />
    ), [buyColor, compactRow, controller.dismiss, isDark, pendingLabel, rowHeightOverride, sellColor]);

    // No trades sent recently: draw nothing.
    if (receipts.length === 0) return null;

    return (
        // Outer box that spans the screen width between the top and bottom space. Touches outside the
        // cards pass through to the chart below.
        <View
            pointerEvents="box-none"
            style={[styles.host, { top: topOffset, bottom: bottomOffset }]}
            onLayout={handleHostLayout}
        >
            {/* Scrolling list of cards. FlatList only draws the cards that are near the screen. */}
            <FlatList
                ref={listRef}
                data={receipts}
                renderItem={renderItem}
                ItemSeparatorComponent={ReceiptSeparator}
                keyExtractor={(item) => String(item.queueId)}

                // Tell the list each card's size and place up front (the last card has no gap after it).
                getItemLayout={(_data, index) => ({
                    length: index < receipts.length - 1 ? itemHeight : cardHeight,
                    offset: itemHeight * index,
                    index,
                })}
                contentContainerStyle={styles.listContent}
                onContentSizeChange={handleContentSizeChange}
                onLayout={handleListLayout}
                style={{ width: listWidth, height: listHeight, maxHeight: '100%', flexGrow: 0 }}

                // Keep baseline initial render lean (8 cells), expand synchronously up to 40 cells
                // for rapid tap bursts with zero batching delay, and cap above 40 with a tighter
                // windowSize (3 vs 7) so 100-trade bursts stay virtualized without mounting 100 cards.
                initialNumToRender={Math.min(40, Math.max(8, receipts.length))}
                maxToRenderPerBatch={Math.min(40, Math.max(8, receipts.length))}
                updateCellsBatchingPeriod={0}
                windowSize={3}
                removeClippedSubviews={false}

                // Allow scrolling, and show the scroll bar, only when the cards do not all fit.
                scrollEnabled={contentHeight > listHeight}
                showsVerticalScrollIndicator={contentHeight > listHeight}

                // Taps on cards work even while the keyboard is open.
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
            />
        </View>
    );
});

ChartTradeReceiptStack.displayName = 'ChartTradeReceiptStack';

// Styles of the stack.
const styles = StyleSheet.create({
    // Outer box laid over the screen; cards gather at the bottom center.
    host: {
        position: 'absolute',
        right: 0,
        left: 0,
        alignItems: 'center',
        justifyContent: 'flex-end',
    },

    // Cards stacked top to bottom.
    listContent: {
        flexDirection: 'column',
    },

    // The gap between cards.
    separator: {
        height: CARD_GAP,
        flexShrink: 0,
    },

    // One receipt card: thin border, rounded corners, a row layout and a soft shadow.
    card: {
        height: CARD_HEIGHT,
        flexShrink: 0,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 5,
        paddingHorizontal: 10,
        flexDirection: 'row',
        alignItems: 'center',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.18,
        shadowRadius: 4,
        elevation: 3,
    },

    cardCompact: {
        paddingHorizontal: 6,
    },

    // Slight fade while the card is pressed.
    cardPressed: {
        opacity: 0.72,
    },

    // Symbol text; it takes the free space on the left.
    symbol: {
        flex: 1,
        minWidth: 0,
        fontSize: FONT_SIZE.sm,
        fontWeight: FONT_WEIGHT.semibold,
        letterSpacing: 0.1,
    },

    // Center Buy/Sell in its column to create a cleaner gap after the symbol.
    side: {
        width: 36,
        marginLeft: 8,
        fontSize: FONT_SIZE.xs,
        fontWeight: FONT_WEIGHT.medium,
        textAlign: 'center',
    },

    sideCompact: {
        width: undefined,
        minWidth: 26,
        marginLeft: 4,
        flexShrink: 1,
    },

    // Lot size, right aligned with digits of equal width.
    volume: {
        width: 38,
        fontSize: FONT_SIZE.xs,
        fontVariant: ['tabular-nums'],
        textAlign: 'right',
    },

    volumeCompact: {
        width: undefined,
        minWidth: 28,
        marginLeft: 4,
        flexShrink: 1,
    },

    // Right-side slot for the spinner or status word ("done" / "order failed"); expands cleanly without clipping.
    statusSlot: {
        minWidth: 48,
        marginLeft: 8,
        flexShrink: 0,
        alignItems: 'flex-end',
        justifyContent: 'center',
    },

    statusSlotCompact: {
        minWidth: 36,
        marginLeft: 4,
        flexShrink: 1,
    },

    // Status word, always written in small letters.
    status: {
        fontSize: FONT_SIZE.xs,
        fontWeight: FONT_WEIGHT.semibold,
        textTransform: 'lowercase',
    },
});
