import React, { useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { resolveReplayTradingSheetHeights } from '../dockLayout';
import { isReplayTradingEnabled } from '../flags';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import { getReplayPalette } from '../replayTheme';
import type { SimulatedPendingOrderType, SimulatedPosition } from '../types';
import { useReplayStore } from '../useReplayStore';

export interface ReplayTradingSheetProps {
  panelId: string;
  onEditPositionSlTp: (position: SimulatedPosition) => void;
}

type SheetTab = 'positions' | 'pending' | 'closed' | 'settings';

const PENDING_TYPES: readonly SimulatedPendingOrderType[] = [
  'BUY_LIMIT',
  'SELL_LIMIT',
  'BUY_STOP',
  'SELL_STOP',
] as const;

function suggestPendingPrice(
  type: SimulatedPendingOrderType,
  bid: number,
  ask: number,
  digits: number,
  spreadPoints: number,
): string {
  const pt = 10 ** -digits;
  const offset = Math.max(20, spreadPoints * 2) * pt;
  switch (type) {
    case 'BUY_LIMIT':
      return Math.max(pt, ask - offset).toFixed(digits);
    case 'SELL_LIMIT':
      return (bid + offset).toFixed(digits);
    case 'BUY_STOP':
      return (ask + offset).toFixed(digits);
    case 'SELL_STOP':
      return Math.max(pt, bid - offset).toFixed(digits);
  }
}

function formatMoney(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '0.00';
}

function formatSignedMoney(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}${Math.abs(v).toFixed(2)}`;
}

/**
 * Expandable Phase-2 Replay Paper Trading Bottom Sheet.
 *
 * - Collapsed handle: `SIM | Bal | Eq | P&L | Pos (N)`
 * - Expanded: `Positions (N)` / `Pending (N)` / `Closed (N)` / `Settings`,
 *   `Reset`, `Close All`, Pending Order entry form (auto-suggests valid offset price
 *   on type change), mobile trade cards (edit SL/TP, double, reverse, partial/full close,
 *   cancel pending), empty-state CTA, and account metrics footer.
 */
export const ReplayTradingSheet: React.FC<ReplayTradingSheetProps> = ({
  panelId,
  onEditPositionSlTp,
}) => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);
  const { height: windowHeight } = useWindowDimensions();
  const sheetHeights = resolveReplayTradingSheetHeights(windowHeight, Platform.OS);

  const activePanelId = useReplayStore((s) => s.activePanelId);
  const status = useReplayStore((s) => s.status);
  const tradingSheetExpanded = useReplayStore((s) => s.tradingSheetExpanded);
  const setTradingSheetExpanded = useReplayStore((s) => s.setTradingSheetExpanded);
  const enterSelectionMode = useReplayStore((s) => s.enterSelectionMode);

  const simSymbolSnapshot = useReplayStore((s) => s.simSymbolSnapshot);
  const simOverrides = useReplayStore((s) => s.simOverrides);

  const simPlacePendingOrder = useReplayStore((s) => s.simPlacePendingOrder);
  const simClosePosition = useReplayStore((s) => s.simClosePosition);
  const simCloseAllPositions = useReplayStore((s) => s.simCloseAllPositions);
  const simDoublePosition = useReplayStore((s) => s.simDoublePosition);
  const simReversePosition = useReplayStore((s) => s.simReversePosition);
  const simCancelPendingOrder = useReplayStore((s) => s.simCancelPendingOrder);
  const simUpdateOverrides = useReplayStore((s) => s.simUpdateOverrides);
  const simResetAccount = useReplayStore((s) => s.simResetAccount);

  // Throttled snapshot of broker metrics/lists during high-speed playback (>= 5x)
  // so 30x playback never triggers 30 full bottom-sheet re-renders per second.
  const [brokerView, setBrokerView] = useState(() => {
    const s = useReplayStore.getState();
    return {
      simQuote: s.simQuote,
      simMetrics: s.simMetrics,
      simPositions: s.simPositions,
      simPendingOrders: s.simPendingOrders,
      simClosedTrades: s.simClosedTrades,
    };
  });

  useEffect(() => {
    let lastEmitMs = 0;
    let pendingTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSig = '';

    const pushBroker = () => {
      const s = useReplayStore.getState();
      const bal = s.simMetrics?.balance ?? s.simOverrides.initialBalance;
      const eq = s.simMetrics?.equity ?? bal;
      const pnl = s.simMetrics?.floatingPnL ?? 0;
      const sig = `${bal.toFixed(2)}|${eq.toFixed(2)}|${pnl.toFixed(2)}|${s.simPositions.length}|${s.simPendingOrders.length}|${s.simClosedTrades.length}|${s.tradingSheetExpanded ? s.simRevision : 0}`;
      if (sig === lastSig) return;
      lastSig = sig;
      lastEmitMs = Date.now();
      setBrokerView({
        simQuote: s.simQuote,
        simMetrics: s.simMetrics,
        simPositions: s.simPositions,
        simPendingOrders: s.simPendingOrders,
        simClosedTrades: s.simClosedTrades,
      });
    };

    pushBroker();

    const unsub = useReplayStore.subscribe((state, prev) => {
      if (state.activePanelId !== panelId || state.status === 'idle') return;
      const countsChanged =
        state.simPositions.length !== prev.simPositions.length ||
        state.simPendingOrders.length !== prev.simPendingOrders.length ||
        state.simClosedTrades.length !== prev.simClosedTrades.length ||
        state.tradingSheetExpanded !== prev.tradingSheetExpanded;
      const throttleMs =
        !countsChanged && state.status === 'playing' && state.speed >= 5 ? 120 : 0;
      const elapsed = Date.now() - lastEmitMs;

      if (throttleMs === 0 || elapsed >= throttleMs) {
        if (pendingTimer !== null) {
          clearTimeout(pendingTimer);
          pendingTimer = null;
        }
        pushBroker();
      } else if (pendingTimer === null) {
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          pushBroker();
        }, throttleMs - elapsed);
      }
    });

    return () => {
      unsub();
      if (pendingTimer !== null) clearTimeout(pendingTimer);
    };
  }, [panelId]);

  const { simQuote, simMetrics, simPositions, simPendingOrders, simClosedTrades } = brokerView;

  const [activeTab, setActiveTab] = useState<SheetTab>('positions');
  const [showPendingForm, setShowPendingForm] = useState(false);
  const [pendingType, setPendingType] = useState<SimulatedPendingOrderType>('BUY_LIMIT');
  const [pendingVolume, setPendingVolume] = useState('0.01');
  const [pendingPrice, setPendingPrice] = useState('');
  const [pendingSl, setPendingSl] = useState('');
  const [pendingTp, setPendingTp] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  // Settings draft inputs
  const [balanceDraft, setBalanceDraft] = useState(String(simOverrides.initialBalance));
  const [leverageDraft, setLeverageDraft] = useState(
    simOverrides.leverageOverride !== null ? String(simOverrides.leverageOverride) : '',
  );
  const [spreadDraft, setSpreadDraft] = useState(
    simOverrides.spreadPointsOverride !== null ? String(simOverrides.spreadPointsOverride) : '',
  );
  const [commissionDraft, setCommissionDraft] = useState(
    simOverrides.commissionPerLotOverride !== null
      ? String(simOverrides.commissionPerLotOverride)
      : '',
  );

  const digits = simSymbolSnapshot?.digits ?? 5;
  const minVol = simSymbolSnapshot?.minVolume ?? 0.01;
  const stepVol = simSymbolSnapshot?.volumeStep ?? 0.01;

  // Auto-suggest valid offset price when pending order type changes or form opens
  useEffect(() => {
    if (!showPendingForm || !simQuote) return;
    setPendingPrice(
      suggestPendingPrice(pendingType, simQuote.bid, simQuote.ask, digits, simQuote.spreadPoints),
    );
  }, [showPendingForm, pendingType, digits, simQuote?.spreadPoints]);

  useEffect(() => {
    setBalanceDraft(String(simOverrides.initialBalance));
    setLeverageDraft(
      simOverrides.leverageOverride !== null ? String(simOverrides.leverageOverride) : '',
    );
    setSpreadDraft(
      simOverrides.spreadPointsOverride !== null ? String(simOverrides.spreadPointsOverride) : '',
    );
    setCommissionDraft(
      simOverrides.commissionPerLotOverride !== null
        ? String(simOverrides.commissionPerLotOverride)
        : '',
    );
  }, [simOverrides]);

  if (!isReplayTradingEnabled()) return null;
  if (activePanelId !== panelId || status === 'idle') return null;

  const surfaceBg = palette.dockBg;
  const cardBg = palette.cardBg;
  const inputBg = palette.inputBg;
  const borderCol = palette.border;
  const borderSubtle = palette.borderSubtle;
  const textPrimary = palette.textPrimary;
  const textMuted = palette.textMuted;
  const accent = palette.accent;
  const accentSoft = palette.accentSoft;
  const accentBorder = palette.accentBorder;

  const balance = simMetrics?.balance ?? simOverrides.initialBalance;
  const equity = simMetrics?.equity ?? balance;
  const floating = simMetrics?.floatingPnL ?? 0;
  const currency = simMetrics?.currency ?? 'USD';
  const pnlColor = floating > 0 ? palette.profit : floating < 0 ? palette.loss : textMuted;

  const parseSettingsDraft = () => {
    const initBal = Number(balanceDraft.replace(',', '.'));
    const lev = leverageDraft.trim() === '' ? null : Number(leverageDraft);
    const spr = spreadDraft.trim() === '' ? null : Number(spreadDraft);
    const comm = commissionDraft.trim() === '' ? null : Number(commissionDraft);
    return {
      initialBalance: Number.isFinite(initBal) && initBal > 0 ? initBal : simOverrides.initialBalance,
      leverageOverride: lev !== null && Number.isFinite(lev) && lev > 0 ? lev : null,
      spreadPointsOverride: spr !== null && Number.isFinite(spr) && spr >= 0 ? spr : null,
      commissionPerLotOverride: comm !== null && Number.isFinite(comm) && comm >= 0 ? comm : null,
    };
  };

  const handleSubmitPending = () => {
    const vol = Number(pendingVolume.replace(',', '.'));
    const price = Number(pendingPrice.replace(',', '.'));
    const sl = pendingSl.trim() === '' ? null : Number(pendingSl.replace(',', '.'));
    const tp = pendingTp.trim() === '' ? null : Number(pendingTp.replace(',', '.'));
    triggerReplayHapticImpact('medium');
    const res = simPlacePendingOrder({ type: pendingType, volume: vol, price, sl, tp });
    if (!res.ok) {
      setActionError(res.error);
      return;
    }
    setActionError(null);
    setShowPendingForm(false);
    setPendingSl('');
    setPendingTp('');
  };

  return (
    <View style={[styles.container, { backgroundColor: surfaceBg, borderColor: borderCol }]}>
      {/* Collapsed / Toggle Handle: SIM | Bal | Eq | P&L | Pos (N) */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Toggle Replay Paper Trading Sheet"
        onPress={() => {
          triggerReplayHapticSelection();
          setTradingSheetExpanded(!tradingSheetExpanded);
        }}
        style={styles.handleBar}
      >
        <View style={[styles.simPill, { backgroundColor: accentSoft }]}>
          <Text style={[styles.simPillText, { color: accent }]}>PAPER</Text>
        </View>
        <Text style={[styles.metricCompact, { color: textPrimary }]} numberOfLines={1}>
          Bal {formatMoney(balance)}
        </Text>
        <Text style={[styles.metricCompact, { color: textPrimary }]} numberOfLines={1}>
          Eq {formatMoney(equity)}
        </Text>
        <Text style={[styles.metricCompact, { color: pnlColor }]} numberOfLines={1}>
          {formatSignedMoney(floating)}
        </Text>
        <Text style={[styles.metricCompact, { color: textMuted }]} numberOfLines={1}>
          Pos ({simPositions.length})
        </Text>
        <Ionicons
          name={tradingSheetExpanded ? 'chevron-down' : 'chevron-up'}
          size={16}
          color={textMuted}
        />
      </Pressable>

      {/* Expanded Sheet Content */}
      {tradingSheetExpanded ? (
        <View
          style={[
            styles.expandedBody,
            {
              borderTopColor: borderCol,
              maxHeight: sheetHeights.expandedMaxHeight,
            },
          ]}
        >
          {status === 'selecting' ? (
            <View style={styles.emptyCtaBox}>
              <Text style={[styles.emptyCtaTitle, { color: textPrimary }]}>
                Paper Trading Ready
              </Text>
              <Text style={[styles.emptyCtaSub, { color: textMuted }]}>
                Choose a starting bar on the chart to begin simulated backtesting.
              </Text>
              <Pressable
                onPress={() => {
                  triggerReplayHapticImpact('light');
                  setTradingSheetExpanded(false);
                  enterSelectionMode();
                }}
                style={[styles.primaryCta, { backgroundColor: accent }]}
              >
                <Ionicons name="cut-outline" size={16} color="#FFFFFF" />
                <Text style={styles.primaryCtaText}>Select starting bar</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {/* Tab Strip + Reset / Close All */}
              <View style={[styles.tabHeaderRow, { borderBottomColor: borderSubtle }]}>
                <ScrollView
                  horizontal
                  style={styles.tabScroll}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.tabRow}
                  keyboardShouldPersistTaps="always"
                  canCancelContentTouches={Platform.OS === 'ios'}
                >
                  {(
                    [
                      ['positions', `Positions (${simPositions.length})`],
                      ['pending', `Pending (${simPendingOrders.length})`],
                      ['closed', `Closed (${simClosedTrades.length})`],
                      ['settings', 'Settings'],
                    ] as const
                  ).map(([key, label]) => {
                    const active = activeTab === key;
                    return (
                      <Pressable
                        key={key}
                        onPress={() => {
                          triggerReplayHapticSelection();
                          setActiveTab(key);
                          setActionError(null);
                        }}
                        style={[
                          styles.tabBtn,
                          {
                            backgroundColor: active ? accentSoft : palette.controlBg,
                            borderColor: active ? accentBorder : borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tabLabel,
                            { color: active ? accent : textMuted },
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <View style={styles.quickActionRow}>
                  {simPositions.length > 0 ? (
                    <Pressable
                      onPress={() => {
                        triggerReplayHapticImpact('medium');
                        const res = simCloseAllPositions();
                        if (!res.ok) setActionError(res.error);
                      }}
                      style={[styles.smallDangerBtn, { backgroundColor: palette.lossSoft, borderColor: palette.loss }]}
                    >
                      <Text style={[styles.smallDangerText, { color: palette.loss }]}>Close All</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      triggerReplayHapticImpact('medium');
                      simResetAccount();
                      setActionError(null);
                    }}
                    style={[styles.smallNeutralBtn, { backgroundColor: palette.controlBg, borderColor: borderCol }]}
                  >
                    <Text style={[styles.smallNeutralText, { color: palette.textSecondary }]}>Reset</Text>
                  </Pressable>
                </View>
              </View>

              {actionError ? (
                <Text style={styles.errorBanner}>{actionError}</Text>
              ) : null}

              {/* Scrollable Tab Body */}
              <ScrollView
                style={[styles.listScroll, { maxHeight: sheetHeights.listScrollMaxHeight }]}
                contentContainerStyle={styles.listContent}
                showsVerticalScrollIndicator={!IS_IOS}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={IS_IOS}
              >
                {activeTab === 'positions' ? (
                  simPositions.length === 0 ? (
                    <Text style={[styles.emptyText, { color: textMuted }]}>
                      No open positions. Tap BUY or SELL to enter.
                    </Text>
                  ) : (
                    simPositions.map((pos) => {
                      const canHalfClose = pos.volume / 2 >= minVol;
                      const halfVol = Number(
                        (Math.max(minVol, Math.floor(pos.volume / 2 / stepVol) * stepVol)).toFixed(2),
                      );
                      const posPnlCol =
                        pos.unrealizedPnL > 0
                          ? palette.profit
                          : pos.unrealizedPnL < 0
                            ? palette.loss
                            : textMuted;
                      return (
                        <View
                          key={pos.id}
                          style={[styles.card, { backgroundColor: cardBg, borderColor: borderSubtle }]}
                        >
                          <View style={styles.cardTop}>
                            <Text style={[styles.cardTitle, { color: textPrimary }]}>
                              <Text style={{ color: pos.side === 'BUY' ? palette.buy : palette.sell }}>
                                {pos.side}
                              </Text>{' '}
                              {pos.volume.toFixed(2)} {pos.symbol}
                            </Text>
                            <Text style={[styles.cardPnl, { color: posPnlCol }]}>
                              {formatSignedMoney(pos.unrealizedPnL)} {currency}
                            </Text>
                          </View>
                          <Text style={[styles.cardSub, { color: textMuted }]}>
                            {pos.openPrice.toFixed(digits)} → {pos.currentPrice.toFixed(digits)}
                            {pos.sl !== null ? ` · SL ${pos.sl.toFixed(digits)}` : ''}
                            {pos.tp !== null ? ` · TP ${pos.tp.toFixed(digits)}` : ''}
                          </Text>
                          <View style={styles.cardActions}>
                            <Pressable
                              onPress={() => onEditPositionSlTp(pos)}
                              style={[styles.cardActionBtn, { borderColor: borderCol }]}
                            >
                              <Text style={[styles.cardActionText, { color: textPrimary }]}>SL/TP</Text>
                            </Pressable>
                            <Pressable
                              onPress={() => {
                                triggerReplayHapticImpact('light');
                                const r = simDoublePosition(pos.id);
                                if (!r.ok) setActionError(r.error);
                              }}
                              style={[styles.cardActionBtn, { borderColor: borderCol }]}
                            >
                              <Text style={[styles.cardActionText, { color: textPrimary }]}>2x</Text>
                            </Pressable>
                            <Pressable
                              onPress={() => {
                                triggerReplayHapticImpact('light');
                                const r = simReversePosition(pos.id);
                                if (!r.ok) setActionError(r.error);
                              }}
                              style={[styles.cardActionBtn, { borderColor: borderCol }]}
                            >
                              <Text style={[styles.cardActionText, { color: textPrimary }]}>Reverse</Text>
                            </Pressable>
                            {canHalfClose && halfVol < pos.volume ? (
                              <Pressable
                                onPress={() => {
                                  triggerReplayHapticImpact('light');
                                  const r = simClosePosition(pos.id, halfVol);
                                  if (!r.ok) setActionError(r.error);
                                }}
                                style={[styles.cardActionBtn, { borderColor: borderCol }]}
                              >
                                <Text style={[styles.cardActionText, { color: textPrimary }]}>½ Close</Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              onPress={() => {
                                triggerReplayHapticImpact('medium');
                                const r = simClosePosition(pos.id);
                                if (!r.ok) setActionError(r.error);
                              }}
                              style={[styles.cardActionBtn, { backgroundColor: palette.sell, borderColor: palette.sell }]}
                            >
                              <Text style={[styles.cardActionText, { color: '#FFFFFF' }]}>Close</Text>
                            </Pressable>
                          </View>
                        </View>
                      );
                    })
                  )
                ) : null}

                {activeTab === 'pending' ? (
                  <>
                    <Pressable
                      onPress={() => {
                        triggerReplayHapticSelection();
                        setShowPendingForm((v) => !v);
                      }}
                      style={[styles.addPendingToggle, { backgroundColor: accentSoft, borderColor: accentBorder }]}
                    >
                      <Ionicons
                        name={showPendingForm ? 'chevron-up' : 'add-circle-outline'}
                        size={16}
                        color={accent}
                      />
                      <Text style={[styles.addPendingText, { color: accent }]}>
                        {showPendingForm ? 'Hide Pending Order Form' : 'New Simulated Pending Order'}
                      </Text>
                    </Pressable>

                    {showPendingForm ? (
                      <View style={[styles.card, { backgroundColor: cardBg, borderColor: borderSubtle }]}>
                        <View style={styles.pendingTypeGrid}>
                          {PENDING_TYPES.map((pt) => {
                            const selected = pt === pendingType;
                            return (
                              <Pressable
                                key={pt}
                                onPress={() => {
                                  triggerReplayHapticSelection();
                                  setPendingType(pt);
                                }}
                                style={[
                                  styles.pendingTypeBtn,
                                  {
                                    borderColor: selected ? accentBorder : borderCol,
                                    backgroundColor: selected ? accentSoft : inputBg,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.pendingTypeText,
                                    { color: selected ? accent : textPrimary },
                                  ]}
                                >
                                  {pt.replace('_', ' ')}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>

                        <View style={styles.formPairRow}>
                          <View style={styles.formCol}>
                            <Text style={[styles.inputLabel, { color: textMuted }]}>Price</Text>
                            <TextInput
                              value={pendingPrice}
                              onChangeText={setPendingPrice}
                              keyboardType="decimal-pad"
                              style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                            />
                          </View>
                          <View style={styles.formCol}>
                            <Text style={[styles.inputLabel, { color: textMuted }]}>Volume</Text>
                            <TextInput
                              value={pendingVolume}
                              onChangeText={setPendingVolume}
                              keyboardType="decimal-pad"
                              style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                            />
                          </View>
                        </View>

                        <View style={styles.formPairRow}>
                          <View style={styles.formCol}>
                            <Text style={[styles.inputLabel, { color: textMuted }]}>SL (optional)</Text>
                            <TextInput
                              value={pendingSl}
                              onChangeText={setPendingSl}
                              placeholder="None"
                              placeholderTextColor={textMuted}
                              keyboardType="decimal-pad"
                              style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                            />
                          </View>
                          <View style={styles.formCol}>
                            <Text style={[styles.inputLabel, { color: textMuted }]}>TP (optional)</Text>
                            <TextInput
                              value={pendingTp}
                              onChangeText={setPendingTp}
                              placeholder="None"
                              placeholderTextColor={textMuted}
                              keyboardType="decimal-pad"
                              style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                            />
                          </View>
                        </View>

                        <Pressable
                          onPress={handleSubmitPending}
                          style={[styles.primaryCta, { backgroundColor: accent }]}
                        >
                          <Text style={styles.primaryCtaText}>
                            Place {pendingType.replace('_', ' ')}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}

                    {simPendingOrders.length > 0
                      ? simPendingOrders.map((ord) => (
                          <View
                            key={ord.id}
                            style={[styles.card, { backgroundColor: cardBg, borderColor: borderSubtle }]}
                          >
                            <View style={styles.cardTop}>
                              <Text style={[styles.cardTitle, { color: textPrimary }]}>
                                {ord.type.replace('_', ' ')} {ord.volume.toFixed(2)} @{' '}
                                {ord.price.toFixed(digits)}
                              </Text>
                              <Pressable
                                onPress={() => {
                                  triggerReplayHapticImpact('light');
                                  simCancelPendingOrder(ord.id);
                                }}
                                style={[styles.smallDangerBtn, { backgroundColor: palette.lossSoft, borderColor: palette.loss }]}
                              >
                                <Text style={[styles.smallDangerText, { color: palette.loss }]}>Cancel</Text>
                              </Pressable>
                            </View>
                            {ord.sl !== null || ord.tp !== null ? (
                              <Text style={[styles.cardSub, { color: textMuted }]}>
                                {ord.sl !== null ? `SL ${ord.sl.toFixed(digits)}` : ''}
                                {ord.sl !== null && ord.tp !== null ? ' · ' : ''}
                                {ord.tp !== null ? `TP ${ord.tp.toFixed(digits)}` : ''}
                              </Text>
                            ) : null}
                          </View>
                        ))
                      : null}
                  </>
                ) : null}

                {activeTab === 'closed' ? (
                  simClosedTrades.length === 0 ? (
                    <Text style={[styles.emptyText, { color: textMuted }]}>
                      No closed simulated trades yet.
                    </Text>
                  ) : (
                    simClosedTrades
                      .slice()
                      .reverse()
                      .map((tr) => {
                        const col =
                          tr.realizedPnL > 0
                            ? palette.profit
                            : tr.realizedPnL < 0
                              ? palette.loss
                              : textMuted;
                        return (
                          <View
                            key={tr.id}
                            style={[styles.card, { backgroundColor: cardBg, borderColor: borderSubtle }]}
                          >
                            <View style={styles.cardTop}>
                              <Text style={[styles.cardTitle, { color: textPrimary }]}>
                                {tr.side} {tr.volume.toFixed(2)} · {tr.closeReason.toUpperCase()}
                              </Text>
                              <Text style={[styles.cardPnl, { color: col }]}>
                                {formatSignedMoney(tr.realizedPnL)} {currency}
                              </Text>
                            </View>
                            <Text style={[styles.cardSub, { color: textMuted }]}>
                              {tr.openPrice.toFixed(digits)} → {tr.closePrice.toFixed(digits)}
                              {tr.commission > 0 ? ` · Comm ${tr.commission.toFixed(2)}` : ''}
                            </Text>
                          </View>
                        );
                      })
                  )
                ) : null}

                {activeTab === 'settings' ? (
                  <View style={[styles.card, { backgroundColor: cardBg, borderColor: borderSubtle }]}>
                    <View style={styles.formPairRow}>
                      <View style={styles.formCol}>
                        <Text style={[styles.inputLabel, { color: textMuted }]}>
                          Virtual Balance ({currency})
                        </Text>
                        <TextInput
                          value={balanceDraft}
                          onChangeText={setBalanceDraft}
                          keyboardType="decimal-pad"
                          style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                        />
                      </View>
                      <View style={styles.formCol}>
                        <Text style={[styles.inputLabel, { color: textMuted }]}>
                          Leverage (blank = {simSymbolSnapshot?.leverage ?? 100})
                        </Text>
                        <TextInput
                          value={leverageDraft}
                          onChangeText={setLeverageDraft}
                          placeholder={String(simSymbolSnapshot?.leverage ?? 100)}
                          placeholderTextColor={textMuted}
                          keyboardType="number-pad"
                          style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                        />
                      </View>
                    </View>

                    <View style={styles.formPairRow}>
                      <View style={styles.formCol}>
                        <Text style={[styles.inputLabel, { color: textMuted }]}>
                          Spread pts (blank = {simSymbolSnapshot?.spreadPoints ?? 10})
                        </Text>
                        <TextInput
                          value={spreadDraft}
                          onChangeText={setSpreadDraft}
                          placeholder={String(simSymbolSnapshot?.spreadPoints ?? 10)}
                          placeholderTextColor={textMuted}
                          keyboardType="number-pad"
                          style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                        />
                      </View>
                      <View style={styles.formCol}>
                        <Text style={[styles.inputLabel, { color: textMuted }]}>
                          Commission/Lot (blank = {simSymbolSnapshot?.commissionPerLot ?? 0})
                        </Text>
                        <TextInput
                          value={commissionDraft}
                          onChangeText={setCommissionDraft}
                          placeholder={String(simSymbolSnapshot?.commissionPerLot ?? 0)}
                          placeholderTextColor={textMuted}
                          keyboardType="decimal-pad"
                          style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                        />
                      </View>
                    </View>

                    <View style={styles.formPairRow}>
                      <Pressable
                        onPress={() => {
                          triggerReplayHapticImpact('light');
                          const r = simUpdateOverrides(parseSettingsDraft());
                          if (!r.ok) setActionError(r.error);
                          else setActiveTab('positions');
                        }}
                        style={[styles.secondaryCta, { backgroundColor: accentSoft, borderColor: accentBorder }]}
                      >
                        <Text style={[styles.secondaryCtaText, { color: accent }]}>Apply</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          triggerReplayHapticImpact('medium');
                          const r = simResetAccount(parseSettingsDraft());
                          if (!r.ok) setActionError(r.error);
                          else setActiveTab('positions');
                        }}
                        style={[styles.primaryCta, { flex: 1, backgroundColor: accent }]}
                      >
                        <Text style={styles.primaryCtaText}>Apply & Reset</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </ScrollView>

              {/* Account Metrics Footer */}
              <View style={[styles.metricsFooter, { borderTopColor: borderCol }]}>
                <Text style={[styles.footerStat, { color: textMuted }]}>
                  Free: {formatMoney(simMetrics?.freeMargin ?? balance)}
                </Text>
                <Text style={[styles.footerStat, { color: textMuted }]}>
                  Margin: {formatMoney(simMetrics?.margin ?? 0)}
                </Text>
                <Text style={[styles.footerStat, { color: textMuted }]}>
                  ML:{' '}
                  {simMetrics?.marginLevel !== null && simMetrics?.marginLevel !== undefined
                    ? `${simMetrics.marginLevel.toFixed(0)}%`
                    : '—'}
                </Text>
                <Text style={[styles.footerStat, { color: textMuted }]}>
                  Max DD: {(simMetrics?.maxDrawdownPercent ?? 0).toFixed(1)}%
                </Text>
              </View>
            </>
          )}
        </View>
      ) : null}
    </View>
  );
};

const IS_IOS = Platform.OS === 'ios';

const styles = StyleSheet.create({
  container: {
    borderTopWidth: 1,
  },
  handleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: IS_IOS ? 40 : 34,
    paddingHorizontal: IS_IOS ? 12 : 8,
    paddingVertical: IS_IOS ? 8 : 4,
    gap: IS_IOS ? 8 : 5,
  },
  simPill: {
    paddingHorizontal: IS_IOS ? 7 : 6,
    paddingVertical: IS_IOS ? 3 : 2,
    borderRadius: IS_IOS ? 5 : 4,
  },
  simPillText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.4,
    ...TEXT_METRICS,
  },
  metricCompact: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  expandedBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    maxHeight: 268,
  },
  emptyCtaBox: {
    paddingHorizontal: IS_IOS ? 16 : 12,
    paddingVertical: IS_IOS ? 16 : 12,
    alignItems: 'center',
    gap: IS_IOS ? 8 : 6,
  },
  emptyCtaTitle: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  emptyCtaSub: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  tabHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: IS_IOS ? 12 : 8,
    paddingVertical: IS_IOS ? 7 : 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: IS_IOS ? 8 : 6,
  },
  tabScroll: {
    flex: 1,
    minWidth: 0,
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 6 : 4,
    paddingRight: IS_IOS ? 6 : 4,
  },
  tabBtn: {
    paddingHorizontal: IS_IOS ? 10 : 8,
    height: IS_IOS ? 29 : 26,
    borderRadius: IS_IOS ? 8 : 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  quickActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 6 : 4,
    flexShrink: 0,
  },
  smallDangerBtn: {
    paddingHorizontal: IS_IOS ? 10 : 8,
    height: IS_IOS ? 29 : 26,
    borderRadius: IS_IOS ? 8 : 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallDangerText: {
    color: '#EF4444',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  smallNeutralBtn: {
    paddingHorizontal: IS_IOS ? 10 : 8,
    height: IS_IOS ? 29 : 26,
    borderRadius: IS_IOS ? 8 : 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallNeutralText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  errorBanner: {
    color: '#EF4444',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    paddingHorizontal: IS_IOS ? 12 : 8,
    paddingTop: IS_IOS ? 6 : 4,
    ...TEXT_METRICS,
  },
  listScroll: {
    maxHeight: 212,
  },
  listContent: {
    paddingHorizontal: IS_IOS ? 12 : 8,
    paddingVertical: IS_IOS ? 8 : 6,
    gap: IS_IOS ? 8 : 6,
  },
  emptyText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    paddingVertical: IS_IOS ? 18 : 12,
    paddingHorizontal: IS_IOS ? 12 : 0,
    ...TEXT_METRICS,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: IS_IOS ? 11 : 8,
    paddingHorizontal: IS_IOS ? 12 : 8,
    paddingVertical: IS_IOS ? 10 : 8,
    gap: IS_IOS ? 8 : 6,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitle: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  cardPnl: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  cardSub: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: IS_IOS ? 6 : 5,
    marginTop: IS_IOS ? 4 : 2,
  },
  cardActionBtn: {
    paddingHorizontal: IS_IOS ? 10 : 8,
    height: IS_IOS ? 30 : 28,
    borderRadius: IS_IOS ? 7 : 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardActionText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  addPendingToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: IS_IOS ? 6 : 5,
    height: IS_IOS ? 34 : 30,
    borderRadius: IS_IOS ? 9 : 7,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  addPendingText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  pendingTypeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: IS_IOS ? 6 : 5,
  },
  pendingTypeBtn: {
    flexGrow: 1,
    minWidth: '46%',
    height: IS_IOS ? 30 : 28,
    borderRadius: IS_IOS ? 8 : 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingTypeText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  formPairRow: {
    flexDirection: 'row',
    gap: IS_IOS ? 10 : 6,
  },
  formCol: {
    flex: 1,
    gap: IS_IOS ? 4 : 3,
  },
  inputLabel: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  input: {
    height: IS_IOS ? 34 : 32,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: IS_IOS ? 8 : 6,
    paddingHorizontal: IS_IOS ? 10 : 8,
    paddingVertical: 0,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  secondaryCta: {
    flex: 1,
    height: IS_IOS ? 38 : 34,
    borderRadius: IS_IOS ? 9 : 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryCtaText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  primaryCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: IS_IOS ? 38 : 34,
    paddingHorizontal: IS_IOS ? 14 : 12,
    borderRadius: IS_IOS ? 9 : 7,
  },
  primaryCtaText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  metricsFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: IS_IOS ? 12 : 8,
    paddingVertical: IS_IOS ? 7 : 4,
  },
  footerStat: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
});
