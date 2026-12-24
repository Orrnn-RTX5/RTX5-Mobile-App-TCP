// =============================================================================
// FILE: ChartTradeOverlayLiveBridge.tsx
//
// An invisible helper that keeps the open-trade labels on the chart up to date. The chart shows
// lines for open positions (open trades) with their P/L (profit / loss). These labels must change
// on every new price, but redrawing the whole chart screen on every price would be slow. So the
// chart screen places this tiny component. It listens to the live price of the chart's symbol and
// to the P/L numbers the server sends for its positions. When either changes, it calls the
// "onQuote" function, which updates the label inside the chart WebView (the small built-in browser
// that draws the chart). It draws nothing itself. Used by: ChartScreen.native.tsx.
// =============================================================================

// Imports: React, Platform, the quote data type, the live price hook, interaction lifecycle,
// and the shared positions store.
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { Platform } from 'react-native';
import type { QuoteItem } from '../../../domain/tradingModels';
import { hasLiveQuoteFeedData, useLiveSymbolQuote } from '../../../query/websocket';
import { usePositionsState } from '../../../state/positionsState';
import {
  interactionLifecycle,
  registerInteractionLifecycleHandler,
} from '../../../utils/interactionLifecycle';
import { isIosScrollPaused, subscribeIosScrollPause } from '../../../utils/iosScrollPauseState';
import {
  deferUntilAndroidKeyboardGlideSettled,
  isAndroidKeyboardGlidePaused,
} from '../../../ui/components/androidKeyboardGlideState';
import { normalizeChartOverlaySymbol } from '../chartOverlays/symbolUtils';
import { buildChartOverlayLiveSymbolPnlSignature } from '../chartRenderIsolation';
import { isMarketOrderBurstActive } from '../../../api/orders/marketOrderInFlight';

// Smooth live P/L push cadence: caps WebView injectJavaScript frequency (~15Hz for <=15 trades,
// stepping down smoothly to 120ms for 16-40 trades and 200ms for 41+ trades) so large multi-trade
// stacks (e.g. 100 open positions) never flood Hermes or the native WebView bridge with
// megabytes/min of temporary JSON patch strings while staying fluid and real-time.
const CHART_TRADE_OVERLAY_QUOTE_THROTTLE_MS = 66;
const CHART_TRADE_OVERLAY_MEDIUM_STACK_THRESHOLD = 15;
const CHART_TRADE_OVERLAY_MEDIUM_STACK_THROTTLE_MS = 120;
const CHART_TRADE_OVERLAY_LARGE_STACK_THRESHOLD = 40;
const CHART_TRADE_OVERLAY_LARGE_STACK_THROTTLE_MS = 200;

export function resolveChartTradeOverlayQuoteThrottleMs(openCountOnSymbol: number): number {
  if (openCountOnSymbol > CHART_TRADE_OVERLAY_LARGE_STACK_THRESHOLD) {
    return CHART_TRADE_OVERLAY_LARGE_STACK_THROTTLE_MS;
  }
  if (openCountOnSymbol > CHART_TRADE_OVERLAY_MEDIUM_STACK_THRESHOLD) {
    return CHART_TRADE_OVERLAY_MEDIUM_STACK_THROTTLE_MS;
  }
  return CHART_TRADE_OVERLAY_QUOTE_THROTTLE_MS;
}

function parseOverlaySignaturePositionCount(signature: string): number {
  if (!signature) return 0;
  const colonIdx = signature.indexOf(':');
  if (colonIdx <= 0) return 0;
  const parsed = Number.parseInt(signature.slice(0, colonIdx), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * The price data passed to the chart screen. Any field may be missing.
 */
export type ChartTradeOverlayLiveQuote = Partial<QuoteItem>;

// Props: "active" turns listening on or off (for example while the chart is not ready), "symbol"
// is the chart's symbol (EURUSD, XAUUSD...), "onQuote" receives each update.
type ChartTradeOverlayLiveBridgeProps = {
  active: boolean;
  symbol: string;
  onQuote: (quote: ChartTradeOverlayLiveQuote) => void;
};

// Invisible component that forwards live prices and server P/L changes for one symbol to the
// chart. React.memo = skip redrawing when the props did not change.
/**
 * Tiny tick-owned bridge for open-position labels. It deliberately renders no
 * UI, so each quote or backend position P/L update can refresh the WebView
 * label without waking ChartScreen.
 */
export const ChartTradeOverlayLiveBridge = React.memo(
  function ChartTradeOverlayLiveBridge({
    active,
    symbol,
    onQuote,
  }: ChartTradeOverlayLiveBridgeProps) {
    // Subscribe to the live price of the symbol. This component renders null (zero views)
    // and coalesces/throttles all WebView bridge pushes to CHART_TRADE_OVERLAY_QUOTE_THROTTLE_MS
    // (66ms) while deferring pushes during iOS scroll pauses.
    const liveQuote = useLiveSymbolQuote(symbol, active, 0);

    // Pre-normalize the target symbol once per symbol change and compute a compact
    // dual-FNV-1a signature (<32 chars) from every matching open position so backend
    // snapshot P/L, currentPrice, volume, swap, or commission updates re-calibrate the
    // chart trade line label with zero O(N^2) string concatenation across 100+ trades.
    const normalizedSymbol = normalizeChartOverlaySymbol(symbol);
    const backendPnlSignature = usePositionsState((state) => {
      // While switched off, return a fixed empty text so no change wakes the component.
      if (!active) return '';
      return buildChartOverlayLiveSymbolPnlSignature(state.positions, normalizedSymbol);
    });

    const lastDeliveredAtRef = useRef(0);
    const lastBackendPnlSignatureRef = useRef('');
    const pendingQuoteRef = useRef<ChartTradeOverlayLiveQuote | null>(null);
    const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingRafRef = useRef<number | null>(null);
    const activeRef = useRef(active);
    activeRef.current = active;
    const onQuoteRef = useRef(onQuote);
    onQuoteRef.current = onQuote;
    const flushAfterGlideRef = useRef<(() => void) | null>(null);
    if (flushAfterGlideRef.current === null) {
      flushAfterGlideRef.current = () => {
        if (!activeRef.current || !pendingQuoteRef.current) return;
        if (!interactionLifecycle.isActive() || isAndroidKeyboardGlidePaused()) return;
        if (Platform.OS === 'ios' && isIosScrollPaused()) return;
        if (pendingTimerRef.current !== null) {
          clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        if (pendingRafRef.current !== null) {
          return;
        }
        const flushQueuedAfterGlide = () => {
          pendingRafRef.current = null;
          if (!activeRef.current || !interactionLifecycle.isActive() || isAndroidKeyboardGlidePaused()) return;
          if (Platform.OS === 'ios' && isIosScrollPaused()) return;
          const queued = pendingQuoteRef.current;
          pendingQuoteRef.current = null;
          if (!queued) return;
          lastDeliveredAtRef.current = Date.now();
          onQuoteRef.current(queued);
        };
        if (typeof requestAnimationFrame === 'function') {
          pendingRafRef.current = requestAnimationFrame(flushQueuedAfterGlide);
        } else {
          flushQueuedAfterGlide();
        }
      };
    }

    // Clean up any queued trailing-edge delivery on unmount or deactivation.
    useEffect(() => {
      if (active) return;
      pendingQuoteRef.current = null;
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      if (pendingRafRef.current !== null) {
        cancelAnimationFrame(pendingRafRef.current);
        pendingRafRef.current = null;
      }
    }, [active]);

    // When an iOS scroll pause settles, flush any buffered quote on the next frame so
    // open-position P/L badges immediately catch up without touching the bridge mid-scroll.
    useEffect(() => {
      if (Platform.OS !== 'ios') return undefined;
      return subscribeIosScrollPause((paused) => {
        if (paused || !activeRef.current || !pendingQuoteRef.current) return;
        if (pendingTimerRef.current !== null) {
          clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        if (pendingRafRef.current !== null) {
          return;
        }
        const flushAfterScroll = () => {
          pendingRafRef.current = null;
          if (!activeRef.current || !interactionLifecycle.isActive() || isIosScrollPaused()) return;
          if (isAndroidKeyboardGlidePaused()) {
            if (flushAfterGlideRef.current) {
              deferUntilAndroidKeyboardGlideSettled(flushAfterGlideRef.current);
            }
            return;
          }
          const queued = pendingQuoteRef.current;
          pendingQuoteRef.current = null;
          if (!queued) return;
          lastDeliveredAtRef.current = Date.now();
          onQuoteRef.current(queued);
        };
        if (typeof requestAnimationFrame === 'function') {
          pendingRafRef.current = requestAnimationFrame(flushAfterScroll);
        } else {
          flushAfterScroll();
        }
      });
    }, []);

    // When the app interaction lifecycle resumes (e.g. after iOS Control Center / Face ID
    // or Android notification shade), flush any buffered quote that was deferred while
    // suspended so open-position P/L badges never remain stranded on stale ticks.
    useEffect(() => {
      return registerInteractionLifecycleHandler((phase) => {
        if (phase !== 'resume' || !activeRef.current || !pendingQuoteRef.current) return;
        if (Platform.OS === 'ios' && isIosScrollPaused()) return;
        if (pendingTimerRef.current !== null) {
          clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        if (pendingRafRef.current !== null) {
          return;
        }
        const flushAfterResume = () => {
          pendingRafRef.current = null;
          if (!activeRef.current || !interactionLifecycle.isActive()) return;
          if (Platform.OS === 'ios' && isIosScrollPaused()) return;
          if (isAndroidKeyboardGlidePaused()) {
            if (flushAfterGlideRef.current) {
              deferUntilAndroidKeyboardGlideSettled(flushAfterGlideRef.current);
            }
            return;
          }
          const queued = pendingQuoteRef.current;
          pendingQuoteRef.current = null;
          if (!queued) return;
          lastDeliveredAtRef.current = Date.now();
          onQuoteRef.current(queued);
        };
        if (typeof requestAnimationFrame === 'function') {
          pendingRafRef.current = requestAnimationFrame(flushAfterResume);
        } else {
          flushAfterResume();
        }
      });
    }, []);

    useEffect(() => {
      return () => {
        pendingQuoteRef.current = null;
        if (pendingTimerRef.current !== null) {
          clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        if (pendingRafRef.current !== null) {
          cancelAnimationFrame(pendingRafRef.current);
          pendingRafRef.current = null;
        }
      };
    }, []);

    // useLayoutEffect = like useEffect, but runs right after the screen update, before it is
    // shown. It sends the newest price or P/L to the chart using a rAF + throttled cadence.
    useLayoutEffect(() => {
      const prevSignature = lastBackendPnlSignatureRef.current;
      const signatureChanged = prevSignature !== backendPnlSignature;
      lastBackendPnlSignatureRef.current = backendPnlSignature;
      const prevCountOnSymbol = parseOverlaySignaturePositionCount(prevSignature);
      const openCountOnSymbol = parseOverlaySignaturePositionCount(backendPnlSignature);
      const effectiveThrottleMs = resolveChartTradeOverlayQuoteThrottleMs(openCountOnSymbol);
      const transitionedZeroBoundary =
        (prevCountOnSymbol === 0 && openCountOnSymbol > 0) ||
        (prevCountOnSymbol > 0 && openCountOnSymbol === 0);

      // A price is usable only when it is a real number above zero. Bid is the sell price, ask is
      // the buy price.
      const hasUsableBid =
        typeof liveQuote?.bid === 'number' &&
        Number.isFinite(liveQuote.bid) &&
        liveQuote.bid > 0;

      const hasUsableAsk =
        typeof liveQuote?.ask === 'number' &&
        Number.isFinite(liveQuote.ask) &&
        liveQuote.ask > 0;

      // Require an active chart and a fresh live quote with at least one usable bid/ask price;
      // if the quote feed is temporarily quiet but backend position P/L changed, still push a
      // snapshot refresh so the chart trade line never lags behind server updates.
      if (
        !active ||
        !liveQuote ||
        !hasLiveQuoteFeedData(liveQuote) ||
        (!hasUsableBid && !hasUsableAsk)
      ) {
        if (active && backendPnlSignature) {
          if (
            !interactionLifecycle.isActive() ||
            isAndroidKeyboardGlidePaused() ||
            (Platform.OS === 'ios' && isIosScrollPaused())
          ) {
            pendingQuoteRef.current = liveQuote ?? {};
            if (isAndroidKeyboardGlidePaused() && flushAfterGlideRef.current) {
              deferUntilAndroidKeyboardGlideSettled(flushAfterGlideRef.current);
            }
            return;
          }
          lastDeliveredAtRef.current = Date.now();
          onQuote(liveQuote ?? {});
        }
        return;
      }

      // When there are no open positions on this symbol (and none just closed), skip forwarding
      // quote ticks so WKWebView never wakes for empty patch payloads.
      if (!backendPnlSignature && !signatureChanged) {
        return;
      }

      // Defer bridge pushes while the interaction lifecycle is transiently suspended
      // (backgrounded/blurred), while an iOS scroll/momentum pause is active, or during
      // a drawer/keyboard glide; the settle listeners above flush the latest quote immediately.
      if (
        !interactionLifecycle.isActive() ||
        isAndroidKeyboardGlidePaused() ||
        (Platform.OS === 'ios' && isIosScrollPaused())
      ) {
        pendingQuoteRef.current = liveQuote;
        if (isAndroidKeyboardGlidePaused() && flushAfterGlideRef.current) {
          deferUntilAndroidKeyboardGlideSettled(flushAfterGlideRef.current);
        }
        return;
      }

      const now = Date.now();
      const elapsed = now - lastDeliveredAtRef.current;
      const burstActive = isMarketOrderBurstActive();

      // Deliver immediately on 0<->N position transitions, single-position P/L updates outside bursts,
      // or once the adaptive throttle window has elapsed. During rapid multi-trade bursts or large
      // 100-trade stacks, keep backend P/L updates throttled so we never flood the WebView bridge.
      const allowImmediateBackendDelivery =
        signatureChanged &&
        !burstActive &&
        (transitionedZeroBoundary || openCountOnSymbol <= CHART_TRADE_OVERLAY_MEDIUM_STACK_THRESHOLD);

      if (allowImmediateBackendDelivery || (!burstActive && elapsed >= effectiveThrottleMs)) {
        pendingQuoteRef.current = null;
        if (pendingTimerRef.current !== null) {
          clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        if (pendingRafRef.current !== null) {
          cancelAnimationFrame(pendingRafRef.current);
          pendingRafRef.current = null;
        }
        lastDeliveredAtRef.current = now;
        onQuote(liveQuote);
        return;
      }

      // Otherwise coalesce rapid ticks to one trailing rAF-aligned delivery after the throttle gap.
      pendingQuoteRef.current = liveQuote;
      if (pendingTimerRef.current !== null || pendingRafRef.current !== null) {
        return;
      }
      const remainingMs = burstActive
        ? Math.max(80, effectiveThrottleMs)
        : Math.max(16, effectiveThrottleMs - elapsed);
      pendingTimerRef.current = setTimeout(() => {
        pendingTimerRef.current = null;
        const flushQueuedQuote = () => {
          pendingRafRef.current = null;
          if (!activeRef.current || !interactionLifecycle.isActive()) return;
          if (Platform.OS === 'ios' && isIosScrollPaused()) return;
          if (isAndroidKeyboardGlidePaused()) {
            if (flushAfterGlideRef.current) {
              deferUntilAndroidKeyboardGlideSettled(flushAfterGlideRef.current);
            }
            return;
          }
          const queued = pendingQuoteRef.current;
          pendingQuoteRef.current = null;
          if (!queued) return;
          lastDeliveredAtRef.current = Date.now();
          onQuoteRef.current(queued);
        };
        if (typeof requestAnimationFrame === 'function') {
          pendingRafRef.current = requestAnimationFrame(flushQueuedQuote);
        } else {
          flushQueuedQuote();
        }
      }, remainingMs);
    }, [active, backendPnlSignature, liveQuote, onQuote]);

    // This component draws nothing on screen.
    return null;
  },
);
