// =============================================================================
// FILE: src/features/trade/TradeTabFloatingPnl.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Replaces the bottom tab bar's "Trade" text label with the account's live
// floating Profit/Loss (colored profit/loss) whenever at least one position is
// open, and restores the normal "Trade" label when all positions are closed.
//
// HOW IT WORKS:
// - `TradeTabFloatingPnlProvider` computes the throttled (500ms) live floating
//   P/L once and shares it via React Context so the tab bar's active and
//   inactive label copies don't duplicate quote subscriptions.
// - `TradeTabFloatingPnl` consumes that shared number and renders either the
//   fallback "Trade" label or the formatted live P/L string.
// =============================================================================

/**
 * Live floating-P/L readout for the BOTTOM tab bar's Trade item.
 *
 * MT5-style: while any position is open, the Trade tab's LABEL (the word
 * "Trade") is replaced by the account's live floating profit/loss, colored
 * blue/red, so the trader sees it from every tab. The trade icon stays in
 * the icon slot. With no open positions the normal "Trade" label returns.
 *
 * The tab bar is always mounted, so the quote commit interval is throttled —
 * this badge must never become a background churn source for the Chart tab.
 */
import { useTheme } from '../../ui/theme/useTheme';
import React, { createContext, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { Platform, Text, type StyleProp, type TextStyle } from 'react-native';
import { useShallow } from 'zustand/shallow';
import { useAppForeground } from '../../hooks/useAppForeground';
import { useLiveAccountState } from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { dedupePositionsById } from '../../state/positionsState.helpers';
import { isRenderablePositionSymbol } from '../../state/positionsMapper';
import { useResolvedTradingLogin } from '../../state/tradingLogin';
import { getLatestLiveSymbolQuote } from '../../query/websocket';
import { fmt } from '../../utils/format';
import { resolveLivePositionEquityPnl } from './livePositionMetrics';
import { useTradeLiveAccountSummary } from './TradeScreen/SummaryHeader';
import { getTradeIosHeadline, subscribeTradeIosHeadline } from './TradeScreen/TradeIosLayout';
import { BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER } from '../../ui/layout/bottomTabBar';
import { FONT_WEIGHT } from '../../ui/theme/typography';

// Loss highlight color and 500ms quote-commit throttle to keep the global tab bar lightweight
// when the user is on non-Trade tabs (Chart/Quotes/History/Settings).
export const TAB_PNL_DOWN_COLOR = '#F23645';
const TAB_PNL_QUOTE_COMMIT_INTERVAL_MS = 500;

// Shared context holding the live floating P/L number, or `null` when no positions are open.
const TradeTabFloatingPnlContext = createContext<number | null>(null);

/**
 * Shared canonical floating P/L hook used by both the JS tab bar
 * (`TradeTabFloatingPnlProvider`) and Apple's native iOS 26 `UITabBarController`
 * (`IosNativeLiquidGlassTabs`) so the Trade tab displays live floating P/L
 * whenever positions are open and restores "Trade" when flat.
 *
 * While the Trade screen itself is active, mirrors `TradeSummaryHeader`'s exact
 * tick-synchronized canonical floating P/L (`profit + swap`) with zero lag so
 * Top Header, Equity, Position Rows, and Bottom Tab Badge always match to the cent.
 */
export function useTradeTabFloatingPnlValue(): number | null {
  const appForeground = useAppForeground();
  const tradeScreenHeadline = useSyncExternalStore(
    subscribeTradeIosHeadline,
    getTradeIosHeadline,
    getTradeIosHeadline,
  );
  const mirrorActiveTradeScreen = Boolean(tradeScreenHeadline.active);

  // Read open positions and hydrated login together using a shallow selector.
  const { positions, hydratedLogin } = usePositionsState(
    useShallow((state) => ({
      positions: state.positions,
      hydratedLogin: state.hydratedLogin,
    })),
  );

  const resolvedLogin = useResolvedTradingLogin();
  const liveAccountCurrency = useLiveAccountState((state) => state.currency);
  const accountCurrency = liveAccountCurrency || (tradeScreenHeadline.active ? tradeScreenHeadline.currency : undefined);

  // Filter out non-renderable placeholders and deduplicate tickets before computing live P/L.
  const renderablePositions = useMemo(
    () => dedupePositionsById(positions.filter((position) => isRenderablePositionSymbol(position.symbol))),
    [positions],
  );

  // Recompute immediately from the latest symbol quotes whenever positions are opened, closed,
  // or resized so the tab-bar P/L updates at 0ms instead of lagging behind the 500ms quote throttle.
  const positionsStructureKey = useMemo(
    () => renderablePositions.map((position) => `${position.id}:${position.volume}`).join('|'),
    [renderablePositions],
  );
  const prevPositionsStructureKeyRef = React.useRef(positionsStructureKey);
  const immediateQuoteUntilRef = React.useRef(0);
  if (prevPositionsStructureKeyRef.current !== positionsStructureKey) {
    prevPositionsStructureKeyRef.current = positionsStructureKey;
    immediateQuoteUntilRef.current = Date.now() + TAB_PNL_QUOTE_COMMIT_INTERVAL_MS;
  }

  // Subscribe to the throttled live account summary only while foregrounded with open positions
  // AND NOT currently mirroring the active Trade screen's own live subscription.
  const account = useTradeLiveAccountSummary({
    positions: renderablePositions,
    hydratedLogin,
    resolvedLogin,
    active: appForeground && renderablePositions.length > 0 && !mirrorActiveTradeScreen,
    quoteCommitIntervalMs: TAB_PNL_QUOTE_COMMIT_INTERVAL_MS,
  });

  const resolvedAccountCurrency = accountCurrency || account.currency || undefined;
  const immediateFloating = useMemo(() => {
    if (renderablePositions.length === 0) return null;
    const now = Date.now();
    return renderablePositions.reduce(
      (sum, position) => sum + resolveLivePositionEquityPnl(position, getLatestLiveSymbolQuote(position.symbol), now, resolvedAccountCurrency),
      0,
    );
  }, [positionsStructureKey, renderablePositions, resolvedAccountCurrency]);

  if (renderablePositions.length === 0) {
    return null;
  }

  // While viewing the Trade tab, always mirror TradeSummaryHeader's exact canonical floating value
  // so the bottom Trade tab badge never trails the Top Header, Equity, or Position Row by 1 tick.
  if (mirrorActiveTradeScreen && tradeScreenHeadline.hasOpenPositions && Number.isFinite(tradeScreenHeadline.floating)) {
    return tradeScreenHeadline.floating;
  }

  // Expose immediate canonical P/L right after structural changes, or the finite throttled
  // floating P/L during steady-state background ticks on other tabs.
  const useImmediateQuoteFloating = Date.now() <= immediateQuoteUntilRef.current;
  return useImmediateQuoteFloating && immediateFloating !== null && Number.isFinite(immediateFloating)
    ? immediateFloating
    : Number.isFinite(account.floating) ? account.floating : 0;
}

// Native tab chrome keeps active and inactive labels mounted together. Own
// their live data once, so those two presentations do not duplicate account
// subscriptions, per-symbol quote listeners, or position/P&L calculations.
// The unchanged children keep quote updates below the native opacity layers.
export const TradeTabFloatingPnlProvider = React.memo(({ children }: { children: React.ReactNode }) => {
  const floating = useTradeTabFloatingPnlValue();

  return (
    <TradeTabFloatingPnlContext.Provider value={floating}>
      {children}
    </TradeTabFloatingPnlContext.Provider>
  );
});

// Renders the Trade tab's label text: either the default label or the live colored P/L readout.
export const TradeTabFloatingPnl = React.memo(({
  fallbackLabel,
  fallbackColor,
  labelStyle,
  hiddenLayer = false,
}: {
  /** The normal tab label text ("Trade") shown when no positions are open. */
  fallbackLabel: string;

  /** Tab tint used for the fallback label. */
  fallbackColor: string;

  /** Base tab-label typography so both states align with the other tabs. */
  labelStyle?: StyleProp<TextStyle>;

  /** When true on iOS (opacity-0 inactive/active mirror layer), hold the last
   *  committed P/L string so live ticks do not trigger duplicate Fabric text
   *  commits on the invisible layer while preserving instant non-blank reveal. */
  hiddenLayer?: boolean;
}) => {
  const floating = useContext(TradeTabFloatingPnlContext);
  const displayedFloatingRef = useRef<number | null>(floating);
  if (
    Platform.OS !== 'ios' ||
    !hiddenLayer ||
    floating === null ||
    displayedFloatingRef.current === null
  ) {
    displayedFloatingRef.current = floating;
  }
  const effectiveFloating = displayedFloatingRef.current;
  const T = useTheme({ active: effectiveFloating !== null });

  // When no open trades exist, show the standard tab label ("Trade").
  if (effectiveFloating === null) {
    return (
      <Text
        maxFontSizeMultiplier={BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER}
        numberOfLines={1}
        ellipsizeMode="tail"
        adjustsFontSizeToFit={Platform.OS !== 'ios' || fallbackLabel.length > 9}
        minimumFontScale={0.72}
        style={[labelStyle, { color: fallbackColor }]}
      >
        {fallbackLabel}
      </Text>
    );
  }

  const pnlText = fmt.pnlPrecise(effectiveFloating);

  // Otherwise render the live P/L formatted with tabular digits so numbers do not jitter horizontally.
  // On iOS, skip `adjustsFontSizeToFit` for normal-length values to avoid CoreText
  // binary-search layout passes on every tick inside the floating Liquid Glass tab bar.
  return (
    <Text
      maxFontSizeMultiplier={BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER}
      numberOfLines={1}
      ellipsizeMode="tail"
      adjustsFontSizeToFit={Platform.OS !== 'ios' || pnlText.length > 9}
      minimumFontScale={0.72}
      style={[
        labelStyle,
        {
          color: effectiveFloating >= 0 ? T.trading.profit : TAB_PNL_DOWN_COLOR,
          fontWeight: FONT_WEIGHT.uiSemibold,
          fontVariant: ['tabular-nums'],
        },
      ]}
    >
      {pnlText}
    </Text>
  );
});
