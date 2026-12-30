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
import { Animated, Text, View } from 'react-native';

// Frame-0 height estimate for the iOS sticky Floating Profit/Loss overlay
// (`paddingTop: 16 + summaryTop: 58 + top border: 1`), refined immediately by `onLayout`.
export const IOS_STICKY_HERO_DEFAULT_HEIGHT = 75;
import { useShallow } from 'zustand/shallow';
import { useTranslation } from '../../../i18n/useTranslation';
import { PositionItem } from '../../../domain/tradingModels';
import { useLiveAccountState } from '../../../state/liveAccountState';
import { isRenderablePositionSymbol } from '../../../state/positionsMapper';
import { usePositionsState } from '../../../state/positionsState';
import { dedupePositionsById } from '../../../state/positionsState.helpers';
import { useTradingState } from '../../../state/tradingState';
import { useUserPreferences } from '../../../state/userPreferences';
import { fmt } from '../../../utils/format';
import { resolveAccountCurrencyDigits } from '../../../utils/accountCurrency';
import {
  getRegisteredInstrumentMeta,
  resolveRequiredConversionSymbols,
} from '../../../utils/currencyConversion';
import { getCachedInstrumentSymbols } from '../../../api/instrumentMeta';
import { FastPressable } from '../../../ui/components/FastPressable';
import { useLiveSymbolQuotes } from '../../../query/websocket';
import {
  buildTradeAccountSummary,
  resolveRenderableTradeAccountSummary,
  resolveTradeLivePositionMetrics,
  resolveUnhydratedTotalSwap,
} from '../accountSummary';
import type { TradeAccountSummary } from '../accountSummary';
import type { ThemeColors } from '../../../ui/theme/glass';
import type { TradeScreenStyles } from './styles';

// The iPhone look of this summary: plain rows instead of cards, and the floating profit/loss in
// the screen's top bar.
import { TradeIosSummaryDetails, getTradeIosHeadline, publishTradeIosHeadline } from './TradeIosLayout';
import type { AccountSummary as ApiAccountSummary } from '../../../api/account';
import { formatMarginLevel } from '../../../api/account';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../../utils/devicePerformanceTier';

const EMPTY_TRADE_LIVE_ACCOUNT: {
  readonly balance: 0;
  readonly credit?: number;
  readonly total_swap?: number;
  readonly floating: 0;
  readonly equity: 0;
  readonly margin: 0;
  readonly margin_free: 0;
  readonly margin_level: 0;
  readonly currency?: string;
  readonly currency_digits?: number;
  readonly leverage?: number;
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

const EMPTY_LIVE_POSITIONS: PositionItem[] = [];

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

const SummaryMetricRow = React.memo(function SummaryMetricRow({
  label,
  currency,
  value,
  s,
  T,
}: {
  label: string;
  currency?: string;
  value: string;
  s: TradeScreenStyles;
  T: ThemeColors;
}) {
  return (
    <View style={s.summaryMetricRow}>
      <Text numberOfLines={1} style={[s.summaryMetricLabel, { color: T.textMuted }]}>
        {label}
        {currency ? <Text style={[s.summaryMetricCurrency, { color: T.textFaint }]}> ({currency})</Text> : null}
      </Text>
      <Text numberOfLines={1} style={[s.summaryMetricValue, { color: T.text }]}>{value}</Text>
    </View>
  );
});

const LiveUnrealizedPnLHeader = React.memo(({ account, s, T, isDark, detailsVisible, hasOpenPositions, onToggleDetails, iosStickyHero = false }: { account: TradeAccountSummary; s: TradeScreenStyles; T: ThemeColors; isDark: boolean; detailsVisible: boolean; hasOpenPositions: boolean; onToggleDetails: () => void; iosStickyHero?: boolean }) => {
  const { t } = useTranslation();
  const safeFloating = Number.isFinite(account.floating) ? account.floating : 0;
  const accountCurrency = account.currency || 'USD';

  // When there are no open trades, hide the Floating Profit/Loss hero row completely
  // (never advertise a 0.00 floating readout or an empty toggle bar when flat).
  if (!hasOpenPositions) {
    return null;
  }

  return (
    <View
      style={[
        s.summaryBlock,
        iosStickyHero && s.summaryBlockIosSticky,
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
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[s.summaryHeadlineLabel, { color: T.textSub }]}
          >
            {t('Floating Profit/Loss')}
          </Text>
          <View style={s.summaryHeadlineRight}>
            {hasOpenPositions ? (
              <Text
                numberOfLines={1}
                style={[s.summaryHeadlineValue, { color: safeFloating >= 0 ? T.up : T.down }]}
              >
                {fmt.pnlPrecise(safeFloating)} {accountCurrency}
              </Text>
            ) : null}
          </View>
        </View>
      </FastPressable>
    </View>
  );
}, (prev, next) => (
  prev.account.floating === next.account.floating &&
  prev.account.currency === next.account.currency &&
  prev.s === next.s &&
  prev.T === next.T &&
  prev.isDark === next.isDark &&
  prev.detailsVisible === next.detailsVisible &&
  prev.hasOpenPositions === next.hasOpenPositions &&
  prev.onToggleDetails === next.onToggleDetails &&
  prev.iosStickyHero === next.iosStickyHero
));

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
  iosStickyHeroSpacerHeight,
  activeSection = 'positions',
  onSelectSection,
  pendingOrdersCount = 0,
  iosPlain = false,
}: {
  positions: PositionItem[];
  s: TradeScreenStyles;
  T: ThemeColors;
  isDark: boolean;
  totalVolume: number;
  onBulkPress: () => void;
  bulkDisabled?: boolean;
  scrollSummary?: boolean;
  iosStickyHeroSpacerHeight?: number;
  activeSection?: 'positions' | 'pending';
  onSelectSection?: (section: 'positions' | 'pending') => void;
  pendingOrdersCount?: number;

  /** iPhone look: plain account rows and a "Positions" band instead of the cards. */
  iosPlain?: boolean;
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
  // When flat (no open positions), the Floating P/L toggle header is hidden, so
  // always keep the settled Balance/Equity/Free Margin card visible as a standalone card.
  const showSummaryDetails = !hasOpenPositions || detailsVisible;
  const useIosStickySpacer =
    !scrollSummary &&
    typeof iosStickyHeroSpacerHeight === 'number' &&
    iosStickyHeroSpacerHeight > 0 &&
    hasOpenPositions;

  // iPhone look: the account numbers are plain rows on the app background, followed by a thin
  // "Positions" band. The floating profit/loss is in the top bar, so there is no card here.
  if (iosPlain) {
    return (
      <TradeIosSummaryDetails
        account={account}
        hasOpenPositions={hasOpenPositions}
        T={T}
        isDark={isDark}
        activeSection={activeSection}
        onSelectSection={onSelectSection}
        pendingOrdersCount={pendingOrdersCount}
        onBulkPress={onBulkPress}
        bulkDisabled={bulkDisabled}
      />
    );
  }

  return (
    <>
      {scrollSummary ? <TradeFloatingSummaryHeader positions={positions} s={s} T={T} isDark={isDark} /> : null}
      {useIosStickySpacer ? <View pointerEvents="none" style={{ height: iosStickyHeroSpacerHeight }} /> : null}
      {showSummaryDetails ? (
        <View
          style={[
            s.summaryDetailsCard,
            scrollSummary && s.summaryDetailsCardScrolling,
            useIosStickySpacer && s.summaryDetailsCardIosSticky,
            !hasOpenPositions && s.summaryDetailsCardStandalone,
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
            activateOnTouchStart={false}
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
            onPress={onBulkPress} activateOnTouchStart={false} unstable_pressDelay={0}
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
            totalSwap: restAccountSummary.totalSwap,
            staleMetrics: restAccountSummary.staleMetrics,
            currency: restAccountSummary.currency,
          }
        : null,
    [restAccountSummary],
  );

  const selectedFallbackAccount = useMemo(() => {
    if (!active) return null;
    if (restTradingAccount && selectedTradingAccount) {
      // Merge REST summary with live tradingState so a partial/0 placeholder in one
      // never shadows a real present Balance, Equity, or Free Margin in the other.
      const restHasBalance = Number.isFinite(restTradingAccount.balance) && restTradingAccount.balance !== 0;
      const storeHasBalance = Number.isFinite(selectedTradingAccount.balance) && selectedTradingAccount.balance !== 0;
      const restHasEquity = Number.isFinite(restTradingAccount.equity) && restTradingAccount.equity !== 0;
      const storeHasEquity = Number.isFinite(selectedTradingAccount.equity) && selectedTradingAccount.equity !== 0;
      const restHasFreeMargin = Number.isFinite(restTradingAccount.freeMargin) && restTradingAccount.freeMargin !== 0;
      const storeHasFreeMargin = Number.isFinite(selectedTradingAccount.freeMargin) && selectedTradingAccount.freeMargin !== 0;
      return {
        ...selectedTradingAccount,
        ...restTradingAccount,
        balance: restHasBalance ? restTradingAccount.balance : (storeHasBalance ? selectedTradingAccount.balance : restTradingAccount.balance),
        equity: restHasEquity ? restTradingAccount.equity : (storeHasEquity ? selectedTradingAccount.equity : restTradingAccount.equity),
        freeMargin: restHasFreeMargin ? restTradingAccount.freeMargin : (storeHasFreeMargin ? selectedTradingAccount.freeMargin : restTradingAccount.freeMargin),
      };
    }
    return restTradingAccount ?? selectedTradingAccount;
  }, [active, restTradingAccount, selectedTradingAccount]);
  const retainedTradingAccountRef = React.useRef(selectedFallbackAccount);
  if (active && selectedFallbackAccount) {
    retainedTradingAccountRef.current = selectedFallbackAccount;
  }

  const tradingAccount = selectedFallbackAccount ?? retainedTradingAccountRef.current;

  const selectedLiveAcc = useLiveAccountState(
    useShallow((state) =>
      active
        ? {
            balance: state.balance,
            credit: state.credit,
            total_swap: state.total_swap,
            floating: state.floating,
            equity: state.equity,
            margin: state.margin,
            margin_free: state.margin_free,
            margin_level: state.margin_level,
            currency: state.currency,
            currency_digits: state.currency_digits,
            leverage: state.leverage,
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
    (liveAcc.leverage && liveAcc.leverage > 0
      ? liveAcc.leverage
      : undefined) ??
    (selectedTradingAccount?.leverage && selectedTradingAccount.leverage > 0
      ? selectedTradingAccount.leverage
      : undefined);

  const livePositionsState = usePositionsState((state) => (active ? state.positions : null));
  const livePositions = useMemo(() => {
    if (!active || !livePositionsState) {
      return positions;
    }

    if (resolvedLogin === undefined || livePositionsState.length === 0) {
      return EMPTY_LIVE_POSITIONS;
    }

    return dedupePositionsById(
      livePositionsState.filter((position) => isRenderablePositionSymbol(position.symbol)),
    );
  }, [active, livePositionsState, positions, resolvedLogin]);

  const effectiveAccountCurrency = liveAcc.currency || tradingAccount?.currency || undefined;
  const liveQuoteSymbols = useMemo(() => {
    const positionSymbols = livePositions.map((position) => position.symbol);
    if (positionSymbols.length === 0) {
      return [];
    }

    const unique = new Set<string>(positionSymbols);
    const catalogSymbols = getCachedInstrumentSymbols();
    for (let i = 0; i < positionSymbols.length; i += 1) {
      const posSymbol = positionSymbols[i];
      const meta = getRegisteredInstrumentMeta(posSymbol);
      const conversionSymbols = resolveRequiredConversionSymbols(
        posSymbol,
        effectiveAccountCurrency,
        meta?.profitCurrency,
        catalogSymbols.length > 0 ? catalogSymbols : undefined,
      );
      for (let j = 0; j < conversionSymbols.length; j += 1) {
        unique.add(conversionSymbols[j]);
      }
    }
    return Array.from(unique);
  }, [effectiveAccountCurrency, livePositions]);
  const liveQuotes = useLiveSymbolQuotes(liveQuoteSymbols, active, quoteCommitIntervalMs);

  // Retain the last known non-zero settled balance/credit for this login so closing
  // all trades or receiving a partial metrics packet never flashes Balance/Equity/Free Margin to 0.00.
  const retainedKnownMetricsRef = React.useRef<{
    login: number | undefined;
    balance: number;
    credit: number;
    equity: number;
    freeMargin: number;
  }>({ login: undefined, balance: 0, credit: 0, equity: 0, freeMargin: 0 });
  if (retainedKnownMetricsRef.current.login !== resolvedLogin) {
    retainedKnownMetricsRef.current = { login: resolvedLogin, balance: 0, credit: 0, equity: 0, freeMargin: 0 };
  }

  const account = useMemo(() => {
    if (resolvedLogin === undefined) {
      return EMPTY_TRADE_ACCOUNT_SUMMARY;
    }

    const summary = buildTradeAccountSummary(liveAcc, tradingAccount);
    const known = retainedKnownMetricsRef.current;
    const credit = Number.isFinite(summary.credit) ? summary.credit : known.credit;

    // Honor an authoritative 0.00 balance (e.g., blown or newly emptied account)
    // instead of reviving stale retained non-zero balance values.
    const hasAuthoritativeZeroBalance =
      (liveAcc.metricFlags?.balance === true &&
        liveAcc.staleMetricFlags?.balance !== true &&
        liveAcc.balance === 0) ||
      (liveAcc.metricFlags?.balance !== true &&
        restTradingAccount !== null &&
        restTradingAccount.balance === 0);

    // Pick the real present balance across live metrics, REST/store summary, and same-login retained value.
    const candidateBalances = [
      summary.balance,
      restTradingAccount?.balance,
      selectedTradingAccount?.balance,
      known.balance,
    ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const resolvedBalance = hasAuthoritativeZeroBalance
      ? 0
      : summary.balance !== 0
        ? summary.balance
        : (candidateBalances.find((v) => v !== 0) ??
            (Number.isFinite(summary.equity) && summary.equity !== 0
              ? summary.equity - credit
              : Number.isFinite(summary.freeMargin) && summary.freeMargin !== 0
                ? summary.freeMargin - credit
                : 0));

    if (
      hasAuthoritativeZeroBalance ||
      resolvedBalance !== 0 ||
      (Number.isFinite(summary.equity) && summary.equity !== 0)
    ) {
      retainedKnownMetricsRef.current = {
        login: resolvedLogin,
        balance: resolvedBalance,
        credit,
        equity:
          hasAuthoritativeZeroBalance
            ? (Number.isFinite(summary.equity) ? summary.equity : credit)
            : (Number.isFinite(summary.equity) && summary.equity !== 0 ? summary.equity : resolvedBalance + credit),
        freeMargin:
          hasAuthoritativeZeroBalance
            ? (Number.isFinite(summary.freeMargin) ? summary.freeMargin : credit)
            : (Number.isFinite(summary.freeMargin) && summary.freeMargin !== 0 ? summary.freeMargin : resolvedBalance + credit),
      };
    }

    const normalizedSummary =
      resolvedBalance !== summary.balance
        ? { ...summary, balance: resolvedBalance, credit }
        : summary;

    if (
      livePositions.length === 0 &&
      resolvedLogin !== undefined &&
      (hydratedLogin === String(resolvedLogin) ||
        (liveAcc.metricFlags?.margin === true &&
          liveAcc.margin === 0 &&
          liveAcc.metricFlags?.floating === true &&
          liveAcc.floating === 0))
    ) {
      // With zero open positions, keep the real present settled Balance, Equity, and
      // Free Margin cleanly displayed (never dropping to 0.00) while pinning Floating P/L & Margin to 0.
      const accountMoneyDigits =
        resolveAccountCurrencyDigits(
          {
            currency: normalizedSummary.currency || liveAcc.currency,
            currency_digits: restAccountSummary?.currencyDigits ?? liveAcc.currency_digits,
          },
          restAccountSummary?.currencyDigits ?? liveAcc.currency_digits,
        ) ?? 2;
      const moneyScale = Math.pow(10, accountMoneyDigits);
      const settledEquity = Math.round((resolvedBalance + credit) * moneyScale) / moneyScale;
      const finalEquity =
        settledEquity !== 0
          ? settledEquity
          : (Number.isFinite(normalizedSummary.equity) && normalizedSummary.equity !== 0
              ? normalizedSummary.equity
              : known.equity);
      const finalFreeMargin =
        finalEquity !== 0
          ? finalEquity
          : (Number.isFinite(normalizedSummary.freeMargin) && normalizedSummary.freeMargin !== 0
              ? normalizedSummary.freeMargin
              : known.freeMargin);

      return resolveRenderableTradeAccountSummary(
        {
          ...normalizedSummary,
          balance: resolvedBalance,
          credit,
          floating: 0,
          margin: 0,
          marginLevel: 0,
          equity: finalEquity,
          freeMargin: finalFreeMargin,
        },
        0,
        0,
      );
    }

    const accountCurrency = normalizedSummary.currency || liveAcc.currency;
    const unhydratedTotalSwap = resolveUnhydratedTotalSwap(normalizedSummary);
    const { floating, equityFloating, margin } = resolveTradeLivePositionMetrics({
      summaryFloating: normalizedSummary.floating,
      summaryMargin: normalizedSummary.margin,
      fallbackAccountMargin: tradingAccount?.margin,
      positions: livePositions,
      hydratedLogin,
      activeLogin: resolvedLogin,
      quotesBySymbol: liveQuotes,
      leverage: accountLeverage,
      summaryTotalSwap: unhydratedTotalSwap,
      accountCurrency,
    });

    return resolveRenderableTradeAccountSummary(normalizedSummary, floating, margin, equityFloating);
  }, [accountLeverage, hydratedLogin, liveAcc, livePositions, liveQuotes, resolvedLogin, restTradingAccount, selectedTradingAccount, tradingAccount]);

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
export const TradeSummaryHeader = React.memo(({
  positions,
  hydratedLogin,
  resolvedLogin,
  s,
  T,
  isDark,
  active,
  restAccountSummary,
  children,
  scrollSummary = false,
  iosStickyHero = false,
  iosHeroTranslateY,
  onIosHeroLayout,
  iosPlain = false,
}: {
  positions: PositionItem[];
  hydratedLogin: string | null;
  resolvedLogin: number | undefined;
  s: TradeScreenStyles;
  T: ThemeColors;
  isDark: boolean;
  active: boolean;
  restAccountSummary?: ApiAccountSummary;
  children: React.ReactNode;
  scrollSummary?: boolean;
  iosStickyHero?: boolean;
  iosHeroTranslateY?: Animated.AnimatedInterpolation<number>;
  onIosHeroLayout?: (height: number) => void;

  /** iPhone look: no pinned card here; the floating profit/loss is shown in the top bar. */
  iosPlain?: boolean;
}) => {
  const conserveMemory = React.useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const account = useTradeLiveAccountSummary({
    positions,
    hydratedLogin,
    resolvedLogin,
    active,
    restAccountSummary,
    quoteCommitIntervalMs: conserveMemory ? 50 : 16,
  });

  // Keep the Animated.View style and layout callback referentially stable across live P/L ticks
  // so RN Fabric's `useAnimatedProps` never detaches or resets `translateY` mid-pull on iOS.
  const iosStickyHeroAnimatedStyle = useMemo(
    () => [
      s.iosStickyHeroOverlay,
      iosHeroTranslateY ? { transform: [{ translateY: iosHeroTranslateY }] } : null,
    ],
    [iosHeroTranslateY, s.iosStickyHeroOverlay],
  );
  const handleIosHeroOverlayLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const measuredHeight = event.nativeEvent.layout.height;
      if (Number.isFinite(measuredHeight) && measuredHeight > 0) {
        onIosHeroLayout?.(measuredHeight);
      }
    },
    [onIosHeroLayout],
  );

  // Publish the canonical live floating P/L to the top bar AND the bottom Trade tab badge
  // so Top Header, Equity, Position Rows, and Bottom Tab Badge display the exact same
  // tick-synchronized number with zero 500ms lag whenever the Trade tab is active.
  const accountFloating = account.floating;
  const accountCurrency = account.currency;
  const openPositionCount = positions.length;
  const safeHeadlineFloating = Number.isFinite(accountFloating) ? accountFloating : 0;
  const displayedHeadlineText = openPositionCount > 0
    ? `${fmt.pnlPrecise(safeHeadlineFloating)} ${accountCurrency || 'USD'}`
    : '';
  const displayedHeadlinePositive = safeHeadlineFloating >= 0;
  const publishedHeadlineKey = `${iosPlain ? 1 : 0}|${active ? 1 : 0}|${openPositionCount > 0 ? 1 : 0}|${displayedHeadlinePositive ? 1 : 0}|${displayedHeadlineText}`;
  React.useLayoutEffect(() => {
    if (!iosPlain) return;

    publishTradeIosHeadline({
      floating: accountFloating,
      currency: accountCurrency || 'USD',
      hasOpenPositions: openPositionCount > 0,
      active,
    });
    // Only re-publish when the displayed formatted headline (or active/open state) changes so
    // sub-cent floating P/L ticks never churn native tab badge updates at 60 Hz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iosPlain, publishedHeadlineKey]);

  React.useEffect(() => () => {
    const current = getTradeIosHeadline();
    publishTradeIosHeadline({
      ...current,
      active: false,
    });
  }, []);

  // iPhone look: no pinned card. The list (with its plain account rows) is all that is drawn.
  if (iosPlain) {
    return (
      <TradeAccountSummaryContext.Provider value={account}>
        {children}
      </TradeAccountSummaryContext.Provider>
    );
  }

  if (iosStickyHero && !scrollSummary) {
    return (
      <TradeAccountSummaryContext.Provider value={account}>
        <View style={s.iosStickySummaryHost}>
          {children}
          {positions.length > 0 ? (
            <Animated.View
              pointerEvents="box-none"
              onLayout={handleIosHeroOverlayLayout}
              style={iosStickyHeroAnimatedStyle}
            >
              <TradeFloatingSummaryHeader positions={positions} s={s} T={T} isDark={isDark} iosStickyHero />
            </Animated.View>
          ) : null}
        </View>
      </TradeAccountSummaryContext.Provider>
    );
  }

  return (
    <TradeAccountSummaryContext.Provider value={account}>
      {!scrollSummary ? <TradeFloatingSummaryHeader positions={positions} s={s} T={T} isDark={isDark} /> : null}
      {children}
    </TradeAccountSummaryContext.Provider>
  );
});

const TradeFloatingSummaryHeader = React.memo(({ positions, s, T, isDark, iosStickyHero = false }: { positions: PositionItem[]; s: TradeScreenStyles; T: ThemeColors; isDark: boolean; iosStickyHero?: boolean }) => {
  const account = React.useContext(TradeAccountSummaryContext);
  const detailsVisible = useUserPreferences((state) => state.tradeSummaryDetailsVisible);
  const setTradeSummaryDetailsVisible = useUserPreferences((state) => state.setTradeSummaryDetailsVisible);
  const toggleSummaryDetails = useCallback(() => {
    setTradeSummaryDetailsVisible(!detailsVisible);
  }, [detailsVisible, setTradeSummaryDetailsVisible]);

  return <LiveUnrealizedPnLHeader account={account} s={s} T={T} isDark={isDark} detailsVisible={detailsVisible} hasOpenPositions={positions.length > 0} onToggleDetails={toggleSummaryDetails} iosStickyHero={iosStickyHero} />;
});
