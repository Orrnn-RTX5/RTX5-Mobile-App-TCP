/**
 * On-chart simulated trade overlays adapter + tap-to-edit SL/TP modal for Bar Replay.
 *
 * Bridges Phase-2 simulated positions, pending orders, and closed trades directly
 * into our native Lightweight Charts WebView overlay renderer (`setChartOverlays` /
 * `updateOverlayTradeLabelValues`) so users get:
 * - Dashed entry lines + right-axis price badges + `[BUY/SELL vol | live P&L | ×]`
 * - Touch-draggable SL/TP handles (`CHART_TRADE_LINE_DRAG`) + Double / Reverse / Close controls
 * - Pending order lines (`BUY LIMIT`, `SELL LIMIT`, `BUY STOP`, `SELL STOP`)
 * - Buy/Sell entry arrows (dot-free) & closed-trade dashed connectors (`4px/4px`, `0.55px`)
 * - Tap-to-edit SL/TP modal showing live estimated P&L at the chosen SL/TP price
 */

import React, { useEffect, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import {
  CHART_LINE_STYLE,
  type ChartOverlayMarker,
  type ChartOverlayPayload,
  type ChartOverlayPriceLine,
  type ChartOverlayTradeHistorySegment,
} from '../../chart/chartOverlays/types';
import { buildChartPositionStopDragKey } from '../../chart/chartOverlays/positionStopDragKeys';
import { LIVE_CHART_PNL_COLORS, resolveOpenPositionTradeColors } from '../../chart/chartOverlays/livePnlColors';
import { triggerReplayHapticImpact } from '../haptics';
import { useReplayModalCardAnimation } from '../replayMotion';
import { getReplayPalette } from '../replayTheme';
import { isCurrencyEquivalent, parseSymbolBaseQuote } from '../symbolMath';
import { useReplayStore } from '../useReplayStore';
import type {
  ReplayCandle,
  ReplaySymbolSnapshot,
  SimulatedClosedTrade,
  SimulatedPendingOrder,
  SimulatedPosition,
} from '../types';

const REPLAY_CONNECTOR_LINE_WIDTH = 0.55;

const SIM_BUY_COLOR = LIVE_CHART_PNL_COLORS.darkCanvas.profit;
const SIM_SELL_COLOR = LIVE_CHART_PNL_COLORS.darkCanvas.loss;
const SIM_SL_COLOR = '#EF4444';
const SIM_TP_COLOR = '#16A34A';
const SIM_PENDING_COLOR = '#F59E0B';

export type ReplayOverlayChartColors = Readonly<{
  background?: string;
  candlesUptrend?: string;
  candlesDowntrend?: string;
  tradeOpen?: string;
}>;

function resolveSimTradeColors(chartColors?: ReplayOverlayChartColors): { buyColor: string; sellColor: string } {
  const { profitColor, lossColor } = resolveOpenPositionTradeColors(
    chartColors?.background ?? '#121212',
    chartColors?.tradeOpen,
    undefined,
    chartColors
      ? { up: chartColors.candlesUptrend, down: chartColors.candlesDowntrend }
      : undefined,
  );
  return { buyColor: profitColor, sellColor: lossColor };
}

function formatSignedMoney(value: number, currency: string): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(2)} ${currency}`;
}

function snapTimeToChartCandle(timeSec: number, candles: readonly ReplayCandle[]): number | null {
  const len = candles.length;
  if (len === 0) return null;
  const safe = Math.floor(timeSec);
  if (safe < candles[0].time) return null;
  if (safe >= candles[len - 1].time) return candles[len - 1].time;

  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (candles[mid].time <= safe) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return candles[lo].time;
}

export interface BuildReplayChartOverlayInput {
  positions: readonly SimulatedPosition[];
  pendingOrders: readonly SimulatedPendingOrder[];
  closedTrades: readonly SimulatedClosedTrade[];
  candles: readonly ReplayCandle[];
  accountCurrency: string;
  digits: number;
  dataContextSig: string;
  chartColors?: ReplayOverlayChartColors;
}

/**
 * Translates Phase-2 simulated trades into the exact `ChartOverlayPayload` consumed
 * by `window.setChartOverlays(payload, contextSig)` in `ChartWebViewHtml.ts`.
 */
export function buildReplayChartOverlayPayload(
  input: BuildReplayChartOverlayInput,
): ChartOverlayPayload {
  const priceLines: ChartOverlayPriceLine[] = [];
  const markers: ChartOverlayMarker[] = [];
  const tradeHistorySegments: ChartOverlayTradeHistorySegment[] = [];
  const currency = input.accountCurrency || 'USD';
  const { buyColor, sellColor } = resolveSimTradeColors(input.chartColors);

  // 1. Open Simulated Positions + Draggable SL / TP lines + Open Entry Arrows
  for (let i = 0; i < input.positions.length; i += 1) {
    const pos = input.positions[i];
    const sideColor = pos.side === 'BUY' ? buyColor : sellColor;
    const pnlColor =
      pos.unrealizedPnL > 0
        ? buyColor
        : pos.unrealizedPnL < 0
          ? sellColor
          : sideColor;
    const pnlLabel = formatSignedMoney(pos.unrealizedPnL, currency);

    priceLines.push({
      id: `open-${pos.id}`,
      price: pos.openPrice,
      color: sideColor,
      lineWidth: 1,
      lineStyle: CHART_LINE_STYLE.Dashed,
      axisLabelVisible: true,
      title: `${pos.side} ${pos.volume.toFixed(2)}`,
      labelSideText: `${pos.side} ${pos.volume.toFixed(2)}`,
      labelValueText: pnlLabel,
      labelSideColor: sideColor,
      labelValueColor: pnlColor,
      labelPlacement: 'line',
      positionSide: pos.side === 'BUY' ? 'buy' : 'sell',
      positionVolume: pos.volume,
      positionProfitColor: buyColor,
      positionLossColor: sellColor,
      positionTpColor: SIM_TP_COLOR,
      positionSlColor: SIM_SL_COLOR,
      allowHoldStopDrag: true,
      positionControl: {
        positionId: pos.id,
        positionKey: `sim:${pos.id}`,
        sessionScope: 'replay-sim',
        dataContextSig: input.dataContextSig,
        chartGeneration: 1,
        symbol: pos.symbol,
        fontScale: 1,
      },
    });

    if (pos.sl !== null && Number.isFinite(pos.sl) && pos.sl > 0) {
      priceLines.push({
        id: `sl-${pos.id}`,
        price: pos.sl,
        color: SIM_SL_COLOR,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Dashed,
        axisLabelVisible: true,
        title: `SL ${pos.sl.toFixed(input.digits)}`,
        labelPlacement: 'line',
        dragKey: buildChartPositionStopDragKey(pos.id, 'sl'),
      });
    }

    if (pos.tp !== null && Number.isFinite(pos.tp) && pos.tp > 0) {
      priceLines.push({
        id: `tp-${pos.id}`,
        price: pos.tp,
        color: SIM_TP_COLOR,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Dashed,
        axisLabelVisible: true,
        title: `TP ${pos.tp.toFixed(input.digits)}`,
        labelPlacement: 'line',
        dragKey: buildChartPositionStopDragKey(pos.id, 'tp'),
      });
    }

    const entryTime = snapTimeToChartCandle(pos.openTimeSec, input.candles);
    if (entryTime !== null) {
      markers.push({
        id: `trade-history-sim-entry-${pos.id}`,
        time: entryTime,
        price: pos.openPrice,
        position: pos.side === 'BUY' ? 'belowBar' : 'aboveBar',
        color: sideColor,
        shape: pos.side === 'BUY' ? 'arrowUp' : 'arrowDown',
        text: '',
      });
    }
  }

  // 2. Simulated Pending Orders
  for (let i = 0; i < input.pendingOrders.length; i += 1) {
    const ord = input.pendingOrders[i];
    const typeLabel = ord.type.replace('_', ' ');
    priceLines.push({
      id: `pending-${ord.id}`,
      price: ord.price,
      color: SIM_PENDING_COLOR,
      lineWidth: 1,
      lineStyle: CHART_LINE_STYLE.Dashed,
      axisLabelVisible: true,
      title: `${typeLabel} ${ord.volume.toFixed(2)}`,
      labelPlacement: 'line',
      pendingOrderControl: {
        ticket: i + 1,
        sessionScope: 'replay-sim',
        dataContextSig: input.dataContextSig,
        chartGeneration: 1,
        symbol: ord.symbol,
      },
    });
  }

  // 3. Closed Simulated Trades -> Entry/Exit Arrows + Dashed Connecting Line (4px/4px, 0.55px)
  for (let i = 0; i < input.closedTrades.length; i += 1) {
    const trade = input.closedTrades[i];
    const entryTime = snapTimeToChartCandle(trade.openTimeSec, input.candles);
    const exitTime = snapTimeToChartCandle(trade.closeTimeSec, input.candles);
    const entryColor = trade.side === 'BUY' ? SIM_BUY_COLOR : SIM_SELL_COLOR;
    const exitColor = trade.side === 'BUY' ? SIM_SELL_COLOR : SIM_BUY_COLOR;

    if (entryTime !== null) {
      markers.push({
        id: `trade-history-sim-in-${trade.id}`,
        time: entryTime,
        price: trade.openPrice,
        position: trade.side === 'BUY' ? 'belowBar' : 'aboveBar',
        color: entryColor,
        shape: trade.side === 'BUY' ? 'arrowUp' : 'arrowDown',
        text: '',
      });
    }

    if (exitTime !== null) {
      markers.push({
        id: `trade-history-sim-out-${trade.id}`,
        time: exitTime,
        price: trade.closePrice,
        position: trade.side === 'BUY' ? 'aboveBar' : 'belowBar',
        color: exitColor,
        shape: trade.side === 'BUY' ? 'arrowDown' : 'arrowUp',
        text: '',
      });
    }

    if (entryTime !== null && exitTime !== null) {
      tradeHistorySegments.push({
        id: `sim-seg-${trade.id}`,
        fromTime: entryTime,
        fromPrice: trade.openPrice,
        toTime: exitTime,
        toPrice: trade.closePrice,
        color: entryColor,
        lineWidth: REPLAY_CONNECTOR_LINE_WIDTH,
      });
    }
  }

  markers.sort((a, b) => a.time - b.time);

  return {
    priceLines,
    markers,
    tradeHistorySegments,
  };
}

/**
 * Lightweight zero-rebuild label patches for `window.updateOverlayTradeLabelValues` on every tick.
 */
export function buildReplayOverlayPnlPatches(
  positions: readonly SimulatedPosition[],
  accountCurrency: string,
  chartColors?: ReplayOverlayChartColors,
): Array<{ id: string; title: string; labelValueText: string; labelValueColor: string }> {
  const currency = accountCurrency || 'USD';
  const { buyColor, sellColor } = resolveSimTradeColors(chartColors);
  return positions.map((pos) => ({
    id: `open-${pos.id}`,
    title: `${pos.side} ${pos.volume.toFixed(2)}`,
    labelValueText: formatSignedMoney(pos.unrealizedPnL, currency),
    labelValueColor:
      pos.unrealizedPnL > 0
        ? buyColor
        : pos.unrealizedPnL < 0
          ? sellColor
          : pos.side === 'BUY'
            ? buyColor
            : sellColor,
  }));
}

export interface ReplaySlTpEditModalProps {
  visible: boolean;
  position: SimulatedPosition | null;
  symbolSnapshot: ReplaySymbolSnapshot | null;
  onClose: () => void;
  onSave: (positionId: string, sl: number | null, tp: number | null) => { ok: boolean; error?: string };
}

/**
 * Tap-to-edit SL/TP modal fallback showing live estimated P&L in account currency.
 */
export const ReplaySlTpEditModal: React.FC<ReplaySlTpEditModalProps> = ({
  visible,
  position,
  symbolSnapshot,
  onClose,
  onSave,
}) => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);
  const insets = useSafeAreaInsets();
  const quote = useReplayStore((s) => (visible ? s.simQuote : null));

  const [slText, setSlText] = useState('');
  const [tpText, setTpText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [renderedPosition, setRenderedPosition] = useState<SimulatedPosition | null>(position);

  const isOpen = visible && position !== null;

  useEffect(() => {
    if (position) {
      setRenderedPosition(position);
    }
  }, [position]);

  const { mounted, backdropOpacity, contentAnimatedStyle } = useReplayModalCardAnimation(isOpen, 'card');

  useEffect(() => {
    if (!mounted && !isOpen) {
      setRenderedPosition(null);
    }
  }, [isOpen, mounted]);

  const activePosition = position ?? renderedPosition;
  const digits = activePosition?.digits ?? symbolSnapshot?.digits ?? 5;

  useEffect(() => {
    if (!visible || !position) return;
    setSlText(position.sl !== null ? position.sl.toFixed(digits) : '');
    setTpText(position.tp !== null ? position.tp.toFixed(digits) : '');
    setError(null);
  }, [visible, position, digits]);

  if (!mounted || !activePosition) return null;

  const estimatePnlAt = (raw: string): string | null => {
    const num = Number(raw.replace(',', '.'));
    if (!Number.isFinite(num) || num <= 0) return null;
    const dir = activePosition.side === 'BUY' ? 1 : -1;
    const contractSize = symbolSnapshot?.contractSize ?? activePosition.contractSize;
    const lotDivisor = symbolSnapshot?.lotDivisor ?? 1;
    const cur = symbolSnapshot?.accountCurrency ?? 'USD';
    const rawDelta = ((num - activePosition.openPrice) * dir * activePosition.volume * contractSize) / lotDivisor;
    const parsed = parseSymbolBaseQuote(symbolSnapshot?.symbol ?? activePosition.symbol);
    let est = rawDelta;
    if (parsed && isCurrencyEquivalent(parsed.quote, cur)) {
      est = rawDelta;
    } else if (parsed && isCurrencyEquivalent(parsed.base, cur)) {
      est = num > 0 ? rawDelta / num : 0;
    } else {
      est = rawDelta * (symbolSnapshot?.quoteToAccountRate ?? 1);
    }
    return formatSignedMoney(est, cur);
  };

  const handleSave = () => {
    const slVal = slText.trim() === '' ? null : Number(slText.replace(',', '.'));
    const tpVal = tpText.trim() === '' ? null : Number(tpText.replace(',', '.'));
    if (slVal !== null && (!Number.isFinite(slVal) || slVal <= 0)) {
      setError('Invalid Stop Loss price');
      return;
    }
    if (tpVal !== null && (!Number.isFinite(tpVal) || tpVal <= 0)) {
      setError('Invalid Take Profit price');
      return;
    }
    triggerReplayHapticImpact('medium');
    const res = onSave(activePosition.id, slVal, tpVal);
    if (!res.ok) {
      setError(res.error ?? 'Failed to update SL/TP');
      return;
    }
    onClose();
  };

  const surfaceBg = palette.sheetBg;
  const inputBg = palette.inputBg;
  const borderCol = palette.border;
  const textPrimary = palette.textPrimary;
  const textMuted = palette.textMuted;
  const accent = palette.accent;

  const slEst = estimatePnlAt(slText);
  const tpEst = estimatePnlAt(tpText);

  return (
    <Modal {...OVERLAY_MODAL_PROPS} visible transparent animationType="none" onRequestClose={onClose}>
      <View pointerEvents={isOpen ? 'auto' : 'none'} style={styles.modalHost}>
        <Animated.View
          pointerEvents="none"
          style={[styles.backdrop, { backgroundColor: palette.backdrop, opacity: backdropOpacity }]}
        />
        <Pressable style={styles.backdrop} onPress={onClose} />
        <KeyboardAvoidingView
          behavior="padding"
          enabled
          pointerEvents="box-none"
          style={styles.kavRoot}
        >
          <View
            pointerEvents="box-none"
            style={[
              styles.modalRoot,
              {
                paddingTop: Math.max(IS_IOS ? 22 : 18, insets.top + 12),
                paddingBottom: Math.max(IS_IOS ? 22 : 18, insets.bottom + 12),
                paddingLeft: Math.max(IS_IOS ? 22 : 18, insets.left + 12),
                paddingRight: Math.max(IS_IOS ? 22 : 18, insets.right + 12),
              },
            ]}
          >
            <Animated.View
              needsOffscreenAlphaCompositing={false}
              style={[styles.card, { backgroundColor: surfaceBg, borderColor: borderCol }, contentAnimatedStyle]}
            >
          <View style={styles.header}>
            <Text style={[styles.title, { color: textPrimary }]}>
              Edit SL / TP · {activePosition.side} {activePosition.volume.toFixed(2)}
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: palette.controlBg, alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name="close" size={17} color={palette.textSecondary} />
            </Pressable>
          </View>

          <Text style={[styles.subText, { color: textMuted }]}>
            Entry: {activePosition.openPrice.toFixed(digits)}
            {quote ? ` · Current: ${(activePosition.side === 'BUY' ? quote.bid : quote.ask).toFixed(digits)}` : ''}
          </Text>

          {/* Stop Loss */}
          <View style={styles.fieldRow}>
            <View style={styles.fieldLabelRow}>
              <Text style={[styles.fieldLabel, { color: palette.loss }]}>Stop Loss</Text>
              {slEst ? (
                <Text style={[styles.estText, { color: palette.loss }]}>Est. {slEst}</Text>
              ) : null}
            </View>
            <View style={styles.inputRow}>
              <TextInput
                value={slText}
                onChangeText={(v) => {
                  setSlText(v);
                  setError(null);
                }}
                placeholder="None"
                placeholderTextColor={textMuted}
                keyboardType="decimal-pad"
                style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
              />
              {slText !== '' ? (
                <Pressable onPress={() => setSlText('')} style={styles.clearBtn}>
                  <Text style={{ color: textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.semibold }}>Clear</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Take Profit */}
          <View style={styles.fieldRow}>
            <View style={styles.fieldLabelRow}>
              <Text style={[styles.fieldLabel, { color: palette.profit }]}>Take Profit</Text>
              {tpEst ? (
                <Text style={[styles.estText, { color: palette.profit }]}>Est. {tpEst}</Text>
              ) : null}
            </View>
            <View style={styles.inputRow}>
              <TextInput
                value={tpText}
                onChangeText={(v) => {
                  setTpText(v);
                  setError(null);
                }}
                placeholder="None"
                placeholderTextColor={textMuted}
                keyboardType="decimal-pad"
                style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
              />
              {tpText !== '' ? (
                <Pressable onPress={() => setTpText('')} style={styles.clearBtn}>
                  <Text style={{ color: textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.semibold }}>Clear</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {error ? <Text style={[styles.errorText, { color: palette.loss }]}>{error}</Text> : null}

          <View style={styles.actions}>
            <Pressable
              onPress={onClose}
              style={[styles.btn, { backgroundColor: palette.controlBg, borderWidth: StyleSheet.hairlineWidth, borderColor: borderCol }]}
            >
              <Text style={[styles.btnText, { color: textPrimary }]}>Cancel</Text>
            </Pressable>
            <Pressable onPress={handleSave} style={[styles.btn, { backgroundColor: accent }]}>
              <Text style={[styles.btnText, { color: '#FFFFFF' }]}>Save Levels</Text>
            </Pressable>
          </View>
            </Animated.View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};

const IS_IOS = Platform.OS === 'ios';

const styles = StyleSheet.create({
  modalHost: {
    flex: 1,
  },
  kavRoot: {
    flex: 1,
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'center',
    padding: IS_IOS ? 22 : 18,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    borderRadius: IS_IOS ? 16 : 12,
    borderWidth: 1,
    padding: IS_IOS ? 18 : 14,
    gap: IS_IOS ? 12 : 10,
    zIndex: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: FONT_SIZE.lg,
    lineHeight: LINE_HEIGHT.lg,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  subText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  fieldRow: {
    gap: IS_IOS ? 5 : 4,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fieldLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  estText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 8 : 6,
  },
  input: {
    flex: 1,
    minHeight: IS_IOS ? 40 : 36,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: IS_IOS ? 9 : 7,
    paddingHorizontal: IS_IOS ? 12 : 10,
    paddingVertical: 6,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  clearBtn: {
    minHeight: IS_IOS ? 40 : 36,
    paddingHorizontal: IS_IOS ? 10 : 8,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    color: '#EF4444',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  actions: {
    flexDirection: 'row',
    gap: IS_IOS ? 10 : 8,
    marginTop: IS_IOS ? 4 : 2,
  },
  btn: {
    flex: 1,
    minHeight: IS_IOS ? 42 : 38,
    paddingVertical: 8,
    borderRadius: IS_IOS ? 10 : 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
});
