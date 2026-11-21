/**
 * Summary header for the Trade screen.
 *
 * Split in two so only the Floating Profit/Loss hero stays pinned: `TradeSummaryHeader`
 * renders that hero and owns the screen's single live-account subscription, while
 * `TradeSummaryDetailsHeader` renders the balance/equity/margin breakdown and the
 * Positions section header from inside the positions FlatList header, so they scroll
 * away under the hero the same way the History screen's summary details do.
 * Memoized so neither half re-renders on every position-row tick.
 */
import React, { useCallback, useMemo } from 'react';
import { Text, View } from 'react-native';
import { useShallow } from 'zustand/shallow';
import { useTranslation } from '../../../i18n/useTranslation';
import { PositionItem } from '../../../domain/tradingModels';
import { useLiveAccountState } from '../../../state/liveAccountState';
import { usePositionsState } from '../../../state/positionsState';
import { useTradingState } from '../../../state/tradingState';
import { useUserPreferences } from '../../../state/userPreferences';
import { fmt } from '../../../utils/format';
import { FastPressable } from '../../../ui/components/FastPressable';
import { useLiveSymbolQuotes } from '../../../query/websocket';
import {
  buildTradeAccountSummary,
  resolveRenderableTradeAccountSummary,
  resolveTradeFloatingPnl,
  resolveTradeUsedMargin,
} from '../accountSummary';
import type { TradeAccountSummary } from '../accountSummary';
import type { ThemeColors } from '../../../ui/theme/glass';
import type { TradeScreenStyles } from './styles';
import type { AccountSummary as ApiAccountSummary } from '../../../api/account';
import { formatMarginLevel } from '../../../api/account';

const EMPTY_TRADE_LIVE_ACCOUNT: {
  readonly balance: 0;
  readonly floating: 0;
  readonly equity: 0;
  readonly margin: 0;
  readonly margin_free: 0;
  readonly margin_level: 0;
  readonly metricFlags?: Partial<Record<'balance' | 'floating' | 'equity' | 'margin' | 'margin_free' | 'margin_level', boolean>>;
  readonly staleMetricFlags?: Partial<Record<'balance' | 'floating' | 'equity' | 'margin' | 'margin_free' | 'margin_level', boolean>>;
} = Object.freeze({
  balance: 0,
  floating: 0,
  equity: 0,
  margin: 0,
  margin_free: 0,
  margin_level: 0,
});

const EMPTY_TRADE_ACCOUNT_SUMMARY: TradeAccountSummary = resolveRenderableTradeAccountSummary(
  buildTradeAccountSummary(EMPTY_TRADE_LIVE_ACCOUNT, null),
  0,
);

/**
 * One live-account subscription feeds both halves of the Trade summary. The pinned
 * Floating P/L hero and the scrolling details card sit in different parts of the
 * tree, but `useTradeLiveAccountSummary` attaches a per-symbol websocket tick
 * listener and commits a coalesced snapshot every frame — calling it a second time
 * on this screen would double that JS-thread work. `TradeSummaryHeader` owns the
 * single call and publishes the result here.
 */
const TradeAccountSummaryContext = React.createContext<TradeAccountSummary>(EMPTY_TRADE_ACCOUNT_SUMMARY);

function SummaryMetricRow({ label, currency, value, s, T }: { label: string; currency?: string; value: string; s: TradeScreenStyles; T: ThemeColors }) {
  return (
    <View style={s.summaryMetricRow}>
      <Text style={[s.summaryMetricLabel, { color: T.textMuted }]}>
        {label}
        {currency ? <Text style={[s.summaryMetricCurrency, { color: T.textFaint }]}> ({currency})</Text> : null}
      </Text>
      <Text style={[s.summaryMetricValue, { color: T.text }]}>{value}</Text>
    </View>
  );
}

const LiveUnrealizedPnLHeader = React.memo(({ account, s, T, isDark, detailsVisible, hasOpenPositions, onToggleDetails }: { account: TradeAccountSummary; s: TradeScreenStyles; T: ThemeColors; isDark: boolean; detailsVisible: boolean; hasOpenPositions: boolean; onToggleDetails: () => void }) => {
  const { t } = useTranslation();
  const safeFloating = Number.isFinite(account.floating) ? account.floating : 0;
  const accountCurrency = account.currency || 'USD';

  return (
    <View
      style={[
        s.summaryBlock,
        detailsVisible && s.summaryBlockFused,
        {
          borderLeftWidth: 1,
          borderLeftColor: isDark ? 'rgba(255,255,255,0.06)' : T.border,
        },
      ]}
    >
      <FastPressable
        onPress={onToggleDetails}
        latencyLabel="trade.summary.toggle"
        accessibilityRole="button"
        accessibilityLabel="Toggle account summary details"
        accessibilityState={{ expanded: detailsVisible }}
        style={[
          s.summaryTop,
          detailsVisible && {
            borderBottomWidth: 1,
            borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : T.border,
          },
        ]}
      >
        {/* Keep the headline independent of detailsVisible: tapping this row
            collapses only the account breakdown, while live P/L stays visible. */}
        <View style={s.summaryHeadlineRow}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.76} style={[s.summaryHeadlineLabel, { color: T.textSub }]}>
            {t('Floating Profit/Loss')}
          </Text>
          <View style={s.summaryHeadlineRight}>
            {/* Show live floating P/L when positions are open, and 0.00 when flat.
                The headline stays visible when only the account details are collapsed. */}
            {hasOpenPositions ? (
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72} style={[s.summaryHeadlineValue, { color: safeFloating >= 0 ? T.up : T.down }]}>
                {fmt.pnlPrecise(safeFloating)} {accountCurrency}
              </Text>
            ) : (
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.72} style={[s.summaryHeadlineValue, { color: T.text }]}>
                0.00 {accountCurrency}
              </Text>
            )}
          </View>
        </View>
      </FastPressable>
    </View>
  );
});

/**
 * Scrolling half of the Trade summary: the account breakdown card plus the
 * Positions section header. Rendered as the positions FlatList header so it slides
 * under the pinned Floating P/L card, the same way the History screen's summary
 * details slide under its pinned Balance header.
 */
export const TradeSummaryDetailsHeader = React.memo(({
  positions,
  s,
  T,
  isDark,
  totalVolume,
  onBulkPress,
  bulkDisabled: bulkDisabledProp,
  scrollSummary = false,
  activeSection = 'positions',
  onSelectSection,
  pendingOrdersCount = 0,
}: {
  positions: PositionItem[];
  s: TradeScreenStyles;
  T: ThemeColors;
  isDark: boolean;
  totalVolume: number;
  onBulkPress: () => void;
  bulkDisabled?: boolean;
  scrollSummary?: boolean;
  activeSection?: 'positions' | 'pending';
  onSelectSection?: (section: 'positions' | 'pending') => void;
  pendingOrdersCount?: number;
}) => {
  const { t } = useTranslation();
  const account = React.useContext(TradeAccountSummaryContext);
  const detailsVisible = useUserPreferences((state) => state.tradeSummaryDetailsVisible);
  const safeBalance = Number.isFinite(account.balance) ? account.balance : 0;
  const safeEquity = Number.isFinite(account.equity) ? account.equity : 0;
  const safeMargin = Number.isFinite(account.margin) ? account.margin : 0;
  const safeFreeMargin = Number.isFinite(account.freeMargin) ? account.freeMargin : 0;
  const safeMarginLevel = Number.isFinite(account.marginLevel) ? account.marginLevel : 0;
  const accountCurrency = account.currency || 'USD';
  const hasOpenPositions = positions.length > 0;

  const totalSwap = useMemo(() => {
    return positions.reduce((sum: number, pos: any) => sum + (Number.isFinite(pos.swap) ? pos.swap : 0), 0);
  }, [positions]);

  const isPositionsSection = activeSection === 'positions';
  const isPendingSection = activeSection === 'pending';
  const bulkDisabled =
    bulkDisabledProp ?? (isPendingSection ? pendingOrdersCount === 0 : positions.length === 0);

  return (
    <>
      {scrollSummary ? <TradeFloatingSummaryHeader positions={positions} s={s} T={T} isDark={isDark} /> : null}
      {detailsVisible ? (
        <View
          style={[
            s.summaryDetailsCard,
            scrollSummary && s.summaryDetailsCardScrolling,
            {
              borderLeftWidth: 1,
              borderLeftColor: isDark ? 'rgba(255,255,255,0.06)' : T.border,
            },
          ]}
        >
          <View style={s.summaryMetrics}>
            {/* Keep Floating P/L as the pinned headline; equity belongs in the account breakdown. */}
            <SummaryMetricRow label={t('Balance')} currency={accountCurrency} value={fmt.decimal(safeBalance)} s={s} T={T} />
            <SummaryMetricRow label={t('Equity')} value={fmt.decimal(safeEquity)} s={s} T={T} />
            {hasOpenPositions ? (
              <SummaryMetricRow label={t('Margin')} value={fmt.decimal(safeMargin)} s={s} T={T} />
            ) : null}
            <SummaryMetricRow label={t('Free Margin')} value={fmt.decimal(safeFreeMargin)} s={s} T={T} />
            {hasOpenPositions ? (
              <>
                <SummaryMetricRow label={t('Margin Level')} value={formatMarginLevel(safeMarginLevel, fmt.decimal)} s={s} T={T} />
                <SummaryMetricRow label={t('Swap')} value={fmt.pnl(totalSwap)} s={s} T={T} />
              </>
            ) : null}

            {account.credit > 0 ? <SummaryMetricRow label={t('Credit')} value={fmt.decimal(Number.isFinite(account.credit) ? account.credit : 0)} s={s} T={T} /> : null}
          </View>
        </View>
      ) : null}

      {onSelectSection ? (
        // Segmented section switcher ("Positions" vs "Pending Orders") + "Bulk" action button.
        // Note: The section tab buttons fire on `onPress` (release) without `activateOnTouchStart`
        // so starting a vertical scroll drag on the switcher bar scrolls the list smoothly.
        <View style={[s.positionsHeader, { borderBottomColor: T.border }]}>
          <View style={s.sectionSwitcher} accessibilityRole="tablist">
            <FastPressable
              latencyLabel="trade.section.positions"
              accessibilityRole="tab"
              accessibilityLabel={t('Positions')}
              accessibilityState={{ selected: isPositionsSection }}
              onPress={() => onSelectSection('positions')}
              unstable_pressDelay={0}
              style={[s.sectionTab, isPositionsSection && s.sectionTabActive]}
            >
              <Text
                numberOfLines={1}
                style={[s.sectionTabText, { color: isPositionsSection ? T.text : T.textMuted }]}
              >
                {t('Positions')}
              </Text>
              <View
                style={[
                  s.sectionBadge,
                  {
                    backgroundColor: isPositionsSection
                      ? 'rgba(37,99,235,0.16)'
                      : isDark
                        ? 'rgba(255,255,255,0.06)'
                        : 'rgba(15,23,42,0.06)',
                  },
                ]}
              >
                <Text
                  style={[
                    s.sectionBadgeText,
                    { color: isPositionsSection ? '#3B82F6' : T.textMuted },
                  ]}
                >
                  {positions.length}
                </Text>
              </View>
            </FastPressable>

            <FastPressable
              latencyLabel="trade.section.pending"
              accessibilityRole="tab"
              accessibilityLabel={t('Pending Orders')}
              accessibilityState={{ selected: isPendingSection }}
              onPress={() => onSelectSection('pending')}
              unstable_pressDelay={0}
              style={[s.sectionTab, isPendingSection && s.sectionTabActive]}
            >
              <Text
                numberOfLines={1}
                style={[s.sectionTabText, { color: isPendingSection ? T.text : T.textMuted }]}
              >
                {t('Pending Orders')}
              </Text>
              <View
                style={[
                  s.sectionBadge,
                  {
                    backgroundColor: isPendingSection
                      ? 'rgba(245,158,11,0.18)'
                      : isDark
                        ? 'rgba(255,255,255,0.06)'
                        : 'rgba(15,23,42,0.06)',
                  },
                ]}
              >
                <Text
                  style={[
                    s.sectionBadgeText,
                    { color: isPendingSection ? '#F59E0B' : T.textMuted },
                  ]}
                >
                  {pendingOrdersCount}
                </Text>
              </View>
            </FastPressable>
          </View>

          <FastPressable
            latencyLabel="trade.bulk.open"
            accessibilityRole="button"
            accessibilityLabel={t(isPendingSection ? 'Pending order bulk options' : 'Position bulk options')}
            disabled={bulkDisabled}
            accessibilityState={{ disabled: bulkDisabled }}
            onPress={onBulkPress}
            activateOnPressIn
            activateOnTouchStart
            unstable_pressDelay={0}
            style={({ pressed }) => [
              s.bulkButton,
              {
                borderColor: T.border,
                backgroundColor: T.glass1,
                opacity: bulkDisabled ? 0.45 : 1,
              },
              pressed && !bulkDisabled && { backgroundColor: T.glass3 },
            ]}
          >
            <Text style={[s.bulkButtonText, { color: T.textMuted }]}>{t('Bulk')}</Text>
          </FastPressable>
        </View>
      ) : (
        <View style={[s.positionsHeader, { borderBottomColor: T.border }]}>
          <View style={s.positionsHeaderLeft}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={s.positionsTitleRow}>
                <Text style={[s.positionsTitle, { color: T.text }]}>{t('Positions')}</Text>
              </View>
              <Text style={[s.positionsMeta, { color: T.textMuted }]}>
                {positions.length} {t('open')} • {(() => {
                  const safe = typeof totalVolume === 'number' && Number.isFinite(totalVolume) && totalVolume > 0 ? totalVolume : 0;
                  if (!(safe > 0)) return '0.00';
                  const rounded = Math.round(safe * 1e8) / 1e8;
                  const fixed2 = rounded.toFixed(2);
                  return Math.abs(rounded - parseFloat(fixed2)) < 1e-8
                    ? fixed2
                    : rounded.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
                })()} {t('lots')}
              </Text>
            </View>
          </View>
          <FastPressable latencyLabel="trade.bulk.open" accessibilityRole="button" accessibilityLabel={t('Position bulk options')}
            disabled={bulkDisabled} accessibilityState={{ disabled: bulkDisabled }}
            onPress={onBulkPress} activateOnPressIn activateOnTouchStart unstable_pressDelay={0}
            style={({ pressed }) => [s.bulkButton, { borderColor: T.border, backgroundColor: T.glass1, opacity: bulkDisabled ? 0.45 : 1 }, pressed && !bulkDisabled && { backgroundColor: T.glass3 }]}>
            <Text style={[s.bulkButtonText, { color: T.textMuted }]}>{t('Bulk')}</Text>
          </FastPressable>
        </View>
      )}
    </>
  );
});

/**
 * Live account summary shared by the Trade summary block and the Trade
 * menubar floating-P/L readout. Subscriptions stay gated by `active` so a
 * retained offscreen Trade tab keeps its last values without observing the
 * high-frequency account stores.
 */
export const useTradeLiveAccountSummary = ({
  positions,
  hydratedLogin,
  resolvedLogin,
  active,
  restAccountSummary,
  quoteCommitIntervalMs = 0,
}: {
  positions: PositionItem[];
  hydratedLogin: string | null;
  resolvedLogin: number | undefined;
  active: boolean;
  restAccountSummary?: ApiAccountSummary;

  /** Live-quote commit throttle; the always-mounted tab-bar badge slows this down. */
  quoteCommitIntervalMs?: number;
}) => {
  // The Trade tab is retained offscreen. Keep its last rendered account values,
  // but stop observing high-frequency account stores while another tab owns the
  // screen. Those hidden summary renders were saturating the JS thread and could
  // delay the real Chart/Trade navigation callback for minutes.
  const selectedTradingAccount = useTradingState((state: any) => (active ? state.account : null));
  const restTradingAccount = useMemo(
    () =>
      restAccountSummary
        ? {
            balance: restAccountSummary.balance,
            credit: restAccountSummary.credit,
            floating: restAccountSummary.profit,
            equity: restAccountSummary.equity,
            margin: restAccountSummary.margin,
            freeMargin: restAccountSummary.freeMargin,
            marginLevel: restAccountSummary.marginLevel,
            staleMetrics: restAccountSummary.staleMetrics,
            currency: restAccountSummary.currency,
          }
        : null,
    [restAccountSummary],
  );

  const selectedFallbackAccount = active ? (restTradingAccount ?? selectedTradingAccount) : null;
  const retainedTradingAccountRef = React.useRef(selectedFallbackAccount);
  if (active) {
    retainedTradingAccountRef.current = selectedFallbackAccount;
  }

  const tradingAccount = active ? selectedFallbackAccount : retainedTradingAccountRef.current;

  const selectedLiveAcc = useLiveAccountState(
    useShallow((state) =>
      active
        ? {
            balance: state.balance,
            floating: state.floating,
            equity: state.equity,
            margin: state.margin,
            margin_free: state.margin_free,
            margin_level: state.margin_level,
            metricFlags: state.metricFlags,
            staleMetricFlags: state.staleMetricFlags,
          }
        : null,
    ),
  );

  const retainedLiveAccRef = React.useRef(selectedLiveAcc);
  if (active && selectedLiveAcc) {
    retainedLiveAccRef.current = selectedLiveAcc;
  }

  const liveAcc = selectedLiveAcc ?? retainedLiveAccRef.current ?? EMPTY_TRADE_LIVE_ACCOUNT;
  const accountLeverage =
    (restAccountSummary?.leverage && restAccountSummary.leverage > 0
      ? restAccountSummary.leverage
      : undefined) ??
    (selectedTradingAccount?.leverage && selectedTradingAccount.leverage > 0
      ? selectedTradingAccount.leverage
      : undefined);

  const livePositionsState = usePositionsState((state) => (active ? state.positions : null));
  const livePositions = useMemo(() => {
    if (!active || !livePositionsState || livePositionsState.length === 0 || positions.length === 0) {
      return positions;
    }

    const byId = new Map(livePositionsState.map((position) => [position.id, position]));
    return positions.map((position) => byId.get(position.id) ?? position);
  }, [active, livePositionsState, positions]);

  const liveQuoteSymbols = useMemo(() => Array.from(new Set(positions.map((position) => position.symbol))), [positions]);
  const liveQuotes = useLiveSymbolQuotes(liveQuoteSymbols, active, quoteCommitIntervalMs);
  const account = useMemo(() => {
    if (resolvedLogin === undefined) {
      return EMPTY_TRADE_ACCOUNT_SUMMARY;
    }

    const summary = buildTradeAccountSummary(liveAcc, tradingAccount);
    if (
      livePositions.length === 0 &&
      resolvedLogin !== undefined &&
      hydratedLogin === String(resolvedLogin)
    ) {
      const settledEquity = (Number.isFinite(summary.balance) ? summary.balance : 0) +
        (Number.isFinite(summary.credit) ? summary.credit : 0);
      const hadOpenTradeCarryover =
        summary.margin > 0 ||
        summary.floating !== 0 ||
        summary.marginLevel > 0 ||
        liveAcc.staleMetricFlags?.equity === true ||
        liveAcc.staleMetricFlags?.margin_free === true ||
        Boolean(tradingAccount?.staleMetrics?.includes('equity')) ||
        Boolean(tradingAccount?.staleMetrics?.includes('freeMargin'));

      return resolveRenderableTradeAccountSummary(
        {
          ...summary,
          floating: 0,
          margin: 0,
          marginLevel: 0,
          equity: hadOpenTradeCarryover ? settledEquity : summary.equity,
          freeMargin: hadOpenTradeCarryover ? settledEquity : summary.freeMargin,
        },
        0,
        0,
      );
    }

    const floating = resolveTradeFloatingPnl(summary.floating, livePositions, hydratedLogin, resolvedLogin, liveQuotes);
    const margin = resolveTradeUsedMargin(
      summary.margin,
      tradingAccount?.margin,
      livePositions,
      hydratedLogin,
      resolvedLogin,
      liveQuotes,
      accountLeverage,
    );

    return resolveRenderableTradeAccountSummary(summary, floating, margin);
  }, [accountLeverage, hydratedLogin, liveAcc, livePositions, liveQuotes, resolvedLogin, tradingAccount]);

  return account;
};

/**
 * Owns the Trade screen's single live-account subscription, renders the
 * Floating P/L hero when space permits, and publishes the account summary
 * through context.
 *
 * The positions list is passed through as `children`; the context provider renders
 * no host element. Short windows move the hero into that list's scrolling header,
 * while the scrolling details inside the list header can still read the one account
 * summary. When only the account ticks, `children` keeps the identity it had on the
 * last TradeScreen render, so React bails out on the list and only the context
 * consumers re-render.
 */
export const TradeSummaryHeader = React.memo(({ positions, hydratedLogin, resolvedLogin, s, T, isDark, active, restAccountSummary, children, scrollSummary = false }: { positions: PositionItem[]; hydratedLogin: string | null; resolvedLogin: number | undefined; s: TradeScreenStyles; T: ThemeColors; isDark: boolean; active: boolean; restAccountSummary?: ApiAccountSummary; children: React.ReactNode; scrollSummary?: boolean }) => {
  const account = useTradeLiveAccountSummary({
    positions,
    hydratedLogin,
    resolvedLogin,
    active,
    restAccountSummary,
  });

  return (
    <TradeAccountSummaryContext.Provider value={account}>
      {!scrollSummary ? <TradeFloatingSummaryHeader positions={positions} s={s} T={T} isDark={isDark} /> : null}
      {children}
    </TradeAccountSummaryContext.Provider>
  );
});

const TradeFloatingSummaryHeader = React.memo(({ positions, s, T, isDark }: { positions: PositionItem[]; s: TradeScreenStyles; T: ThemeColors; isDark: boolean }) => {
  const account = React.useContext(TradeAccountSummaryContext);
  const detailsVisible = useUserPreferences((state) => state.tradeSummaryDetailsVisible);
  const setTradeSummaryDetailsVisible = useUserPreferences((state) => state.setTradeSummaryDetailsVisible);
  const toggleSummaryDetails = useCallback(() => {
    setTradeSummaryDetailsVisible(!detailsVisible);
  }, [detailsVisible, setTradeSummaryDetailsVisible]);

  return <LiveUnrealizedPnLHeader account={account} s={s} T={T} isDark={isDark} detailsVisible={detailsVisible} hasOpenPositions={positions.length > 0} onToggleDetails={toggleSummaryDetails} />;
});
