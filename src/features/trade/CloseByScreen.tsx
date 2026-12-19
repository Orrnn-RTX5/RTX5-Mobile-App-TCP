// =============================================================================
// FILE: src/features/trade/CloseByScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the live "Close By" screen for an open position, showing the selected
// source position alongside opposite-direction open positions on the same symbol
// and executing either paired Close By (`POST /api/v2/positions/close-by`) or
// bulk Multiple Close By (`POST /api/v2/positions/close-by-multiple`).
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/shallow';
import { positionsApi } from '../../api/positions';
import {
  classifyTradingError,
  createFrontendTradingError,
  type TradingErrorFeedback,
} from '../../api/tradingErrors';
import { useInvestorReadOnlySession, blockInvestorTradeAction } from '../../hooks/useInvestorReadOnlySession';
import { useTranslation } from '../../i18n/useTranslation';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveClosePositionQuoteAvailability,
} from '../../market/quoteIntegrity';
import { invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';
import {
  captureActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
} from '../../state/activeBrokerSession';
import { useLiveAccountState } from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { beginProtectedPositionsMutation } from '../../state/positionsMutationBarrier';
import { appQueryClient } from '../../state/providers/AppProviders';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import { FONT_SIZE, FONT_WEIGHT, spacing } from '../../ui/theme/index';
import { ThemeColors } from '../../ui/theme/glass';
import { useTheme } from '../../ui/theme/useTheme';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../utils/actionLatency';
import { formatBackendPrice } from '../../utils/backendPrice';
import { fmt } from '../../utils/format';
import { safeRouterBack } from '../../utils/navigation';
import { useExecutableQuote } from '../quotes/useExecutableQuote';
import {
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../bar-replay/liveOrderGuard';
import { resolveLivePositionEquityPnl, resolveLivePositionPrice } from './livePositionMetrics';
import { requestOrrnnDemoTradeAuth } from './tradeAuthPrompt';
import { findPositionById, positionPairCandidates } from './tradeFlow';
import { hideTradePositionActionHost } from './tradePositionActionHostController';

const CANVAS_DARK = '#121212';
const CARD_DARK = '#1E1E1E';
const DIVIDER_DARK = 'rgba(255,255,255,0.06)';

type RetainedCloseByPositionState = Pick<
  ReturnType<typeof usePositionsState.getState>,
  'positions' | 'positionSnapshots'
>;

export type CloseByScreenProps = Readonly<{
  hosted?: boolean;
  hostedActive?: boolean;
  hostedPositionId?: string | null;
  onHostedBack?: () => void;
}>;

const parsePositiveTicket = (value: unknown): number => {
  const num = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return Number.isSafeInteger(num) && num > 0 ? num : 0;
};

export function CloseByScreen({
  hosted = false,
  hostedActive = true,
  hostedPositionId = null,
  onHostedBack,
}: CloseByScreenProps = {}) {
  const params = useLocalSearchParams<{ positionId?: string }>();
  const positionId = hosted
    ? (hostedPositionId ?? undefined)
    : (Array.isArray(params.positionId) ? params.positionId[0] : params.positionId);

  const isDark = useIsDarkTheme();
  const routeFocused = useIsFocused();
  const isScreenFocused = hosted ? hostedActive : routeFocused;
  const themeActive = isScreenFocused;
  const T = useTheme({ active: themeActive });
  const { t } = useTranslation();
  const investorReadOnly = useInvestorReadOnlySession();

  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const insets = useSafeAreaInsets();
  const screenBg = isDark ? CANVAS_DARK : T.bg;

  const retainedPositionStateRef = useRef<RetainedCloseByPositionState | null>(null);
  if (retainedPositionStateRef.current === null) {
    const initialPositionState = usePositionsState.getState();
    retainedPositionStateRef.current = {
      positions: initialPositionState.positions,
      positionSnapshots: initialPositionState.positionSnapshots,
    };
  }

  const positionState = usePositionsState(
    useShallow((state): RetainedCloseByPositionState => (
      isScreenFocused
        ? { positions: state.positions, positionSnapshots: state.positionSnapshots }
        : retainedPositionStateRef.current as RetainedCloseByPositionState
    )),
  );

  if (isScreenFocused) {
    retainedPositionStateRef.current = positionState;
  }

  const positions = positionState.positions;
  const primedPosition = positionId
    ? positionState.positionSnapshots[Array.isArray(positionId) ? positionId[0] : positionId]
    : undefined;

  const resolvedLogin = resolveTradingLoginString();
  const numericLogin = parsePositiveTicket(resolvedLogin);
  const accountCurrency = useLiveAccountState((state) => state.currency);

  const sourcePosition = useMemo(
    () => findPositionById(positions, positionId) ?? primedPosition,
    [positions, positionId, primedPosition],
  );

  const candidates = useMemo(
    () => positionPairCandidates(positions, sourcePosition),
    [positions, sourcePosition],
  );

  const {
    quote: executableQuote,
  } = useExecutableQuote(
    sourcePosition?.symbol ?? '',
    themeActive && Boolean(sourcePosition?.symbol),
  );
  const quoteAvailability = useMemo(
    () => resolveClosePositionQuoteAvailability(executableQuote),
    [executableQuote],
  );
  const getCurrentCloseByAvailability = useCallback(
    () => resolveClosePositionQuoteAvailability(executableQuote, Date.now()),
    [executableQuote],
  );

  const getLivePrice = (position: typeof sourcePosition) => {
    if (!position) return 0;
    return resolveLivePositionPrice(position, executableQuote);
  };

  const getLivePnl = (position: typeof sourcePosition) => {
    if (!position) return 0;
    return resolveLivePositionEquityPnl(position, executableQuote, Date.now(), accountCurrency);
  };

  const [selectedPairId, setSelectedPairId] = useState<string>('');
  const [submittingMode, setSubmittingMode] = useState<'single' | 'multiple' | null>(null);
  const [submitError, setSubmitError] = useState<TradingErrorFeedback | null>(null);

  useEffect(() => {
    setSubmitError(null);
    setSelectedPairId('');
  }, [positionId]);

  useEffect(() => {
    if (isScreenFocused && !sourcePosition && resolvedLogin) {
      void usePositionsState.getState().refreshPositions(resolvedLogin);
    }
  }, [isScreenFocused, resolvedLogin, sourcePosition]);

  const activePairId = useMemo(() => {
    if (selectedPairId && candidates.some((candidate) => candidate.id === selectedPairId)) {
      return selectedPairId;
    }
    return candidates[0]?.id || '';
  }, [candidates, selectedPairId]);

  const selectedCandidate = useMemo(
    () => candidates.find((candidate) => candidate.id === activePairId) ?? null,
    [activePairId, candidates],
  );

  const leaveScreen = useCallback(() => {
    if (hosted) {
      if (onHostedBack) {
        onHostedBack();
      } else {
        hideTradePositionActionHost();
      }

      return;
    }

    safeRouterBack(router, '/(tabs)/trade');
  }, [hosted, onHostedBack]);

  const runCloseByGuards = useCallback((): {
    actionProvenance: NonNullable<ReturnType<typeof captureActiveBrokerSessionProvenance>>;
  } | null => {
    if (requestOrrnnDemoTradeAuth({
      kind: 'position-action',
      symbol: sourcePosition?.symbol,
      action: 'close',
    })) {
      return null;
    }
    if (blockInvestorTradeAction(t)) {
      return null;
    }

    if (isLiveTradingBlockedByReplay()) {
      setSubmitError(
        createFrontendTradingError(
          t('Bar Replay Active'),
          t(REPLAY_TRADING_DISABLED_TOOLTIP),
        ),
      );
      return null;
    }

    const currentQuoteAvailability = getCurrentCloseByAvailability();
    if (!currentQuoteAvailability.allowed) {
      recordBlockedPriceAction('close_position', currentQuoteAvailability);
      setSubmitError(
        createFrontendTradingError(
          t('Market Data Unavailable'),
          t(quoteActionBlockMessage(currentQuoteAvailability)),
        ),
      );
      return null;
    }

    const actionProvenance = captureActiveBrokerSessionProvenance();
    if (!actionProvenance || numericLogin <= 0) {
      setSubmitError(
        createFrontendTradingError(
          t('Position Session Changed'),
          t('The active broker account changed. Return to Trade and select the position again.'),
        ),
      );
      return null;
    }

    return { actionProvenance };
  }, [getCurrentCloseByAvailability, numericLogin, sourcePosition?.symbol, t]);

  const syncAfterCloseBy = useCallback(async (
    actionProvenance: NonNullable<ReturnType<typeof captureActiveBrokerSessionProvenance>>,
  ) => {
    if (!isActiveBrokerSessionProvenanceCurrent(actionProvenance)) {
      return;
    }
    await invalidateSessionQueryRoots(
      appQueryClient,
      actionProvenance.cacheNamespace,
      ['positionHistory', 'accountDeals', 'deals', 'positions', 'ordersByLogin', 'accountSummary', 'transactions'],
    );
    if (resolvedLogin) {
      await usePositionsState.getState().refreshPositions(resolvedLogin);
    }
  }, [resolvedLogin]);

  const handleCloseBy = useCallback(async () => {
    if (submittingMode !== null) {
      return;
    }
    if (blockInvestorTradeAction(t)) {
      return;
    }
    if (!sourcePosition || !selectedCandidate) {
      return;
    }
    const sourceTicket = parsePositiveTicket(sourcePosition.id);
    const otherTicket = parsePositiveTicket(selectedCandidate.id);
    if (sourceTicket <= 0 || otherTicket <= 0 || sourceTicket === otherTicket) {
      setSubmitError(
        createFrontendTradingError(
          t('Invalid Pair'),
          t('Select two distinct opposite positions to pair-close.'),
        ),
      );
      return;
    }

    const guarded = runCloseByGuards();
    if (!guarded) return;

    setSubmitError(null);
    setSubmittingMode('single');
    const releaseMutationBarrier = beginProtectedPositionsMutation();
    try {
      await positionsApi.closeBy({
        account_login: numericLogin,
        ticket: sourceTicket,
        other_ticket: otherTicket,
      });
      await syncAfterCloseBy(guarded.actionProvenance);
      leaveScreen();
    } catch (error) {
      const feedback = classifyTradingError(error, { action: 'close-by' });
      setSubmitError(feedback);
      Alert.alert(feedback.title, feedback.message);
    } finally {
      releaseMutationBarrier();
      setSubmittingMode(null);
    }
  }, [
    leaveScreen,
    numericLogin,
    runCloseByGuards,
    selectedCandidate,
    sourcePosition,
    submittingMode,
    syncAfterCloseBy,
    t,
  ]);

  const handleCloseByMultiple = useCallback(async () => {
    if (submittingMode !== null) {
      return;
    }
    if (blockInvestorTradeAction(t)) {
      return;
    }
    if (!sourcePosition || candidates.length === 0) {
      return;
    }
    const guarded = runCloseByGuards();
    if (!guarded) return;

    const symbolUpper = sourcePosition.symbol.trim().toUpperCase();
    const sameSymbolPositions = positions.filter(
      (item) => item.symbol.trim().toUpperCase() === symbolUpper,
    );
    const buys = sameSymbolPositions
      .filter((item) => item.side === 'buy')
      .map((item) => parsePositiveTicket(item.id))
      .filter((id) => id > 0);
    const sells = sameSymbolPositions
      .filter((item) => item.side === 'sell')
      .map((item) => parsePositiveTicket(item.id))
      .filter((id) => id > 0);
    const fallbackPairs = Array.from(
      { length: Math.min(buys.length, sells.length) },
      (_, idx) => ({ ticket: buys[idx], other_ticket: sells[idx] }),
    );
    const ticketList = Array.from(
      new Set(
        [...buys, ...sells],
      ),
    );

    setSubmitError(null);
    setSubmittingMode('multiple');
    const releaseMutationBarrier = beginProtectedPositionsMutation();
    try {
      const result = await positionsApi.closeByMultiple({
        account_login: numericLogin,
        symbol: sourcePosition.symbol,
        tickets: ticketList,
        pairs: fallbackPairs,
      });
      await syncAfterCloseBy(guarded.actionProvenance);
      if (result.status === 'partial' && result.message) {
        Alert.alert(t('Multiple Close By'), result.message);
      }
      leaveScreen();
    } catch (error) {
      const feedback = classifyTradingError(error, { action: 'close-by' });
      setSubmitError(feedback);
      Alert.alert(feedback.title, feedback.message);
    } finally {
      releaseMutationBarrier();
      setSubmittingMode(null);
    }
  }, [
    candidates,
    leaveScreen,
    numericLogin,
    positions,
    runCloseByGuards,
    sourcePosition,
    submittingMode,
    syncAfterCloseBy,
    t,
  ]);

  if (hosted && !isScreenFocused) {
    return <View style={[styles.root, { backgroundColor: screenBg }]} />;
  }

  const header = (
    <>
      <View style={{ height: insets.top, backgroundColor: screenBg }} />
      <View style={styles.customHeader}>
        <Pressable
          onPress={leaveScreen}
          hitSlop={16}
          style={styles.headerBtn}
          activateOnPressIn
          latencyLabel="closeBy.back"
          unstable_pressDelay={0}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </Pressable>
        <Text style={[styles.headerTitleText, { color: T.text }]}>{t('Close By')}</Text>
        <View style={styles.headerBtn} />
      </View>
    </>
  );

  if (!sourcePosition) {
    return (
      <View style={[styles.root, { backgroundColor: screenBg, paddingLeft: insets.left, paddingRight: insets.right }]}>
        {header}
        <View style={[styles.statusBox, styles.statusBoxError]}>
          <Text style={[styles.statusText, styles.statusTextError]}>
            {t('The selected position is no longer open. Return to Trade to choose an active position.')}
          </Text>
        </View>
      </View>
    );
  }

  const sourceIsBuy = sourcePosition.side === 'buy';
  const sourcePnl = getLivePnl(sourcePosition);
  const quoteBlocked = !quoteAvailability.allowed;
  const actionsDisabled =
    !investorReadOnly && (submittingMode !== null || quoteBlocked || !selectedCandidate);
  const multipleDisabled =
    !investorReadOnly && (submittingMode !== null || quoteBlocked || candidates.length === 0);

  return (
    <View style={[styles.root, { backgroundColor: screenBg, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {header}
      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
      >
        <Text style={styles.subTitle}>{t('Select an opposite position to pair-close or close all opposite pairs on this symbol.')}</Text>

        <Text style={styles.sectionLabel}>{t('Source Position')}</Text>
        <View style={styles.sourceCard}>
          <View style={styles.rowTop}>
            <Text style={styles.ticket}>#{sourcePosition.id}</Text>
            <Text style={[styles.pnl, sourcePnl < 0 ? styles.negative : sourcePnl > 0 ? styles.positive : null]}>
              {fmt.pnl(sourcePnl)}
            </Text>
          </View>
          <View style={styles.rowMain}>
            <Text style={styles.symbol}>{sourcePosition.symbol.replace(/\//g, '')}</Text>
            <View style={[styles.sideChip, sourceIsBuy ? styles.sideChipBuy : styles.sideChipSell]}>
              <Text style={[styles.sideChipText, sourceIsBuy ? styles.sideTextBuy : styles.sideTextSell]}>
                {sourcePosition.side.toUpperCase()} {(sourcePosition.volume || 0).toFixed(2)}
              </Text>
            </View>
          </View>
          <Text style={styles.priceLine}>
            {t('Price')} · {formatBackendPrice(getLivePrice(sourcePosition))}
          </Text>
        </View>

        <Text style={styles.sectionLabel}>{t('Opposite positions')}</Text>
        <View style={styles.candidateList}>
          {candidates.map((candidate) => {
            const selected = activePairId === candidate.id;
            const candIsBuy = candidate.side === 'buy';
            const candPnl = getLivePnl(candidate);

            return (
              <Pressable
                key={candidate.id}
                style={[styles.pairCard, selected && styles.pairCardSelected]}
                onPress={() => setSelectedPairId(candidate.id)}
                latencyLabel={`closeBy.select.${candidate.id}`}
                unstable_pressDelay={0}
              >
                <View style={styles.pairLeft}>
                  <View style={styles.rowTop}>
                    <Text style={styles.ticket}>#{candidate.id}</Text>
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={18} color={T.accent} />
                    ) : (
                      <View style={styles.radioIdle} />
                    )}
                  </View>
                  <View style={styles.rowMain}>
                    <Text style={styles.symbol}>{candidate.symbol.replace(/\//g, '')}</Text>
                    <View style={[styles.sideChip, candIsBuy ? styles.sideChipBuy : styles.sideChipSell]}>
                      <Text style={[styles.sideChipText, candIsBuy ? styles.sideTextBuy : styles.sideTextSell]}>
                        {candidate.side.toUpperCase()} {(candidate.volume || 0).toFixed(2)}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.priceLine}>
                    {t('Price')} · {formatBackendPrice(getLivePrice(candidate))}
                  </Text>
                </View>
                <Text style={[styles.pnl, candPnl < 0 ? styles.negative : candPnl > 0 ? styles.positive : null]}>
                  {fmt.pnl(candPnl)}
                </Text>
              </Pressable>
            );
          })}
          {candidates.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="swap-horizontal-outline" size={28} color={T.textMuted} />
              <Text style={styles.emptyText}>{t('No matching positions available for close-by.')}</Text>
            </View>
          ) : null}
        </View>

        {quoteBlocked ? (
          <View style={[styles.statusBox, styles.statusBoxError]}>
            <Text style={[styles.statusText, styles.statusTextError]}>
              {t(quoteActionBlockMessage(quoteAvailability))}
            </Text>
          </View>
        ) : null}

        {submitError ? (
          <View style={[styles.statusBox, styles.statusBoxError]} accessibilityRole="alert">
            <Text style={[styles.statusText, styles.statusTextError]}>
              {submitError.message}
            </Text>
          </View>
        ) : null}

        <Pressable
          style={[styles.submitButton, actionsDisabled && styles.submitDisabled]}
          disabled={actionsDisabled}
          onPress={() => { void handleCloseBy(); }}
          activateOnPressIn
          latencyLabel="closeBy.submit"
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          unstable_pressDelay={0}
        >
          {submittingMode === 'single' ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.submitText}>
              {selectedCandidate
                ? `${t('Close By')} #${selectedCandidate.id}`
                : t('Close By')}
            </Text>
          )}
        </Pressable>

        {candidates.length > 0 ? (
          <Pressable
            style={[styles.secondaryButton, multipleDisabled && styles.submitDisabled]}
            disabled={multipleDisabled}
            onPress={() => { void handleCloseByMultiple(); }}
            latencyLabel="closeBy.multipleSubmit"
            unstable_pressDelay={0}
          >
            {submittingMode === 'multiple' ? (
              <ActivityIndicator color={T.text} />
            ) : (
              <Text style={styles.secondaryButtonText}>
                {t('Multiple Close By')} ({sourcePosition.symbol.replace(/\//g, '')})
              </Text>
            )}
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (T: ThemeColors, isDark = false) => StyleSheet.create({
  root: { flex: 1 },
  customHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: isDark ? DIVIDER_DARK : T.borderSubtle,
  },

  headerBtn: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerTitleText: {
    flex: 1,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.medium,
    textAlign: 'center',
    letterSpacing: 0.15,
  },

  scrollView: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingTop: 12 },
  subTitle: {
    color: T.textMuted,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    marginBottom: 16,
    paddingHorizontal: spacing.md,
  },

  sectionLabel: {
    marginHorizontal: spacing.md,
    marginBottom: 8,
    color: T.textMuted,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },

  sourceCard: {
    marginHorizontal: spacing.md,
    marginBottom: 18,
    padding: 16,
    borderRadius: 16,
    backgroundColor: isDark ? CARD_DARK : T.glass2,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderMedium,
  },

  candidateList: {
    paddingHorizontal: spacing.md,
    gap: 10,
  },

  pairCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: isDark ? CARD_DARK : T.glass2,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderMedium,
  },

  pairCardSelected: {
    borderColor: T.accent,
    backgroundColor: isDark ? 'rgba(59,130,246,0.12)' : 'rgba(59,130,246,0.06)',
  },

  pairLeft: { flex: 1, gap: 4 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ticket: { color: T.textMuted, fontSize: FONT_SIZE.sm, fontVariant: ['tabular-nums'] },
  radioIdle: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: T.textMuted },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  symbol: { color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold },
  sideChip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  sideChipBuy: { backgroundColor: T.upGlow },
  sideChipSell: { backgroundColor: T.downGlow },
  sideChipText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.semibold },
  sideTextBuy: { color: T.trading.buy.primary },
  sideTextSell: { color: T.trading.sell.primary },
  priceLine: { color: T.textMuted, fontSize: FONT_SIZE.sm, marginTop: 4, fontVariant: ['tabular-nums'] },
  pnl: { color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
  positive: { color: T.trading.profit },
  negative: { color: T.trading.loss },

  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderSubtle,
    backgroundColor: isDark ? CARD_DARK : T.glass1,
    gap: 10,
  },

  emptyText: {
    color: T.textMuted,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    lineHeight: 20,
  },

  statusBox: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },

  statusBoxError: {
    borderColor: isDark ? 'rgba(239,68,68,0.34)' : 'rgba(220,38,38,0.24)',
    backgroundColor: T.downGlow,
  },

  statusText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, lineHeight: 18 },
  statusTextError: { color: T.trading.loss },
  submitButton: {
    marginHorizontal: spacing.md,
    marginTop: spacing.xl,
    borderRadius: 14,
    backgroundColor: T.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
  },

  secondaryButton: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: isDark ? DIVIDER_DARK : T.borderMedium,
    backgroundColor: isDark ? CARD_DARK : T.glass2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
  },

  secondaryButtonText: {
    color: T.text,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
  },

  submitDisabled: { opacity: 0.45 },
  submitText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.2,
  },
});
