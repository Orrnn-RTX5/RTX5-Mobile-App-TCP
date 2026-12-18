// =============================================================================
// FILE: DataAnalyzer.ts
//
// A developer-only test tool that checks the quality of the candle data the backend sends. A
// candle is one bar on the chart: open, high, low and close price for one time step (for example
// one minute or one hour). OHLC means open/high/low/close. When turned on, it waits 5 seconds,
// then for a few test symbols (EURUSD, GBPUSD, XAUUSD, BTCUSD) and most timeframes it downloads
// 1000 candles and prints to the console:
// - how many time steps are missing (gaps)
// - how many candles have impossible prices (for example high below open)
// - how old the last candle is, and if it is still forming
// Then it prints live candles from the WebSocket (a live connection to the server) for 30 seconds.
// It never runs in a real (production) build: it needs a development build AND the environment
// setting EXPO_PUBLIC_ENABLE_DATA_ANALYZER set to "true". A screen turns it on by calling the hook
// useDataAnalyzer; it shows nothing on screen.
// =============================================================================

// React effect hook and type-only import. Heavy candle/WebSocket runtime modules
// are lazily required strictly inside `if (isDataAnalyzerEnabled())` so
// production builds never evaluate or pay for dev-only analyzer dependencies.
import { useEffect } from 'react';
import type { CandleStreamEvent } from '../../domain/candles/core/candles';

// The symbols to test (two currency pairs, gold and bitcoin), and the text the switch must have.
const TEST_SYMBOLS = ['EURUSD', 'GBPUSD', 'XAUUSD', 'BTCUSD'];
const ENABLE_DATA_ANALYZER_ENV = 'true';

// True only in a development build with the environment switch turned on.
/** Opt-in developer tool: requires a dev build AND the env flag, never runs in production. */
const isDataAnalyzerEnabled = () =>
  typeof __DEV__ !== 'undefined' &&
  __DEV__ &&
  process.env.EXPO_PUBLIC_ENABLE_DATA_ANALYZER === ENABLE_DATA_ANALYZER_ENV;

/**
 * Hook that starts the candle data check once, 5 seconds after the screen mounts. It only logs to
 * the console; it changes nothing in the app.
 */
export function useDataAnalyzer() {
  // useEffect runs after the screen is drawn; the function it returns cleans up. The empty list at
  // the end means: run only once, when the screen first appears.
  useEffect(() => {
    // Normal app use: the tool is off, do nothing.
    if (!isDataAnalyzerEnabled()) {
      return;
    }

    let cancelled = false;
    let stopWsTimer: ReturnType<typeof setTimeout> | null = null;
    let activeWsService: { removeStreamListener: (listener: (event: CandleStreamEvent) => void) => void } | null = null;
    let activeWsListener: ((event: CandleStreamEvent) => void) | null = null;

    // The whole check: download, analyse and print, then listen to live candles.
    const runAnalysis = async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getCandleHistory } = require('../../domain/candles/api/candles') as typeof import('../../domain/candles/api/candles');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { CANDLE_HISTORY_TIMEFRAMES, getBucketGapCount, normalizeTimeframeStrict } = require('../../domain/candles/core/timeframeUtils') as typeof import('../../domain/candles/core/timeframeUtils');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { getStoredAccessToken } = require('../../domain/candles/ws/candlesSocket/authToken') as typeof import('../../domain/candles/ws/candlesSocket/authToken');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { CandlesWebSocketService } = require('../../domain/candles/ws/candlesSocket/CandlesWebSocketService') as typeof import('../../domain/candles/ws/candlesSocket/CandlesWebSocketService');

      // The download needs the user's login token.
      const token = getStoredAccessToken();

      // The user is not logged in yet: print a note and stop (it does not try again).
      if (!token || cancelled) {
        if (!token) {
          console.log('[DataAnalyzer] Waiting for user to log in...');
        }
        return;
      }

      // Print a start banner.
      console.log('\n\n======================================================');
      console.log('[DataAnalyzer] Backend candle API analysis starting');
      console.log('======================================================\n');

      // Test every symbol with every timeframe the history API supports.
      for (const symbol of TEST_SYMBOLS) {
        if (cancelled) return;
        for (const tf of CANDLE_HISTORY_TIMEFRAMES) {
          if (cancelled) return;
          // Skip weekly and monthly candles.
          if (tf === 'W1' || tf === 'MN') continue;

          // Turn the timeframe into the app's standard name; skip it if it is unknown.
          const timeframe = normalizeTimeframeStrict(tf);
          if (!timeframe) continue;

          try {
            // Download the last 1000 candles for this symbol and timeframe.
            console.log(`Fetching REST History for ${symbol} ${timeframe}...`);
            const history = await getCandleHistory(symbol, timeframe, 1000);
            if (cancelled) return;
            const candles = history.candles;

            // The server sent no candles: print that and go to the next timeframe.
            if (candles.length === 0) {
              console.log(`[DataAnalyzer] ${symbol} ${timeframe}: 0 candles returned.`);
              continue;
            }

            // Counters: total missing time steps, the longest run of missing steps, and broken
            // candles.
            let gapCount = 0;
            let maxGap = 0;
            let invalidOhlc = 0;

            // Compare each candle with the one after it.
            for (let i = 0; i < candles.length - 1; i++) {
              const current = candles[i];
              const next = candles[i + 1];

              // A candle is broken when its high is below the open or close, or its low is above
              // them.
              if (
                current.high < Math.max(current.open, current.close) ||
                current.low > Math.min(current.open, current.close)
              ) {
                invalidOhlc++;
              }

              // How many time steps lie between the two candles. More than 1 means some candles
              // are missing.
              const gaps = getBucketGapCount(current.time, next.time, timeframe);
              if (gaps > 1) {
                gapCount += gaps - 1;
                maxGap = Math.max(maxGap, gaps - 1);
              }
            }

            // How many seconds ago the last candle started, and whether it is still open
            // (forming).
            const lastCandle = candles[candles.length - 1];
            const nowSeconds = Math.floor(Date.now() / 1000);
            const ageSeconds = nowSeconds - lastCandle.time;
            const isForming = !((lastCandle as { closed?: boolean }).closed);

            // Print the results for this symbol and timeframe.
            console.log(`[DataAnalyzer] ${symbol} ${timeframe}: ${candles.length} candles.`);
            console.log(`   -> Missing Buckets (Gaps): ${gapCount} total gaps (Max contiguous gap: ${maxGap})`);
            console.log(`   -> Invalid OHLC Geometry: ${invalidOhlc}`);
            console.log(`   -> Last Candle Age: ${ageSeconds} seconds ago (Is forming? ${isForming})`);

          // The download failed: print the error and continue with the next one.
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.log(`[DataAnalyzer] Error fetching ${symbol} ${timeframe}: ${message}`);
          }
        }
      }

      if (cancelled) return;

      // Print an end banner.
      console.log('\n======================================================');
      console.log('[DataAnalyzer] Backend candle API analysis complete');
      console.log('======================================================\n\n');

      // Now print every live candle update that comes from the WebSocket.
      console.log('\n[DataAnalyzer] Listening for WebSocket live candles...');
      const wsService = CandlesWebSocketService.getInstance();

      // Only print events that change the last candle or add a new one.
      const wsListener = (event: CandleStreamEvent) => {
        if (event.type === 'replace_last' || event.type === 'append') {
          console.log(`[WS Live Candle] ${event.symbol} ${event.tf}:`, JSON.stringify(event.candle));
        }
      };

      activeWsService = wsService;
      activeWsListener = wsListener;
      wsService.addStreamListener(wsListener);

      // Stop listening after 30 seconds.
      stopWsTimer = setTimeout(() => {
        stopWsTimer = null;
        if (activeWsService && activeWsListener) {
          activeWsService.removeStreamListener(activeWsListener);
          activeWsService = null;
          activeWsListener = null;
        }
        console.log('\n[DataAnalyzer] Stopped WebSocket logging');
      }, 30_000);
    };

    // Start the check 5 seconds after mount. If the screen closes first, cancel everything.
    const timer = setTimeout(runAnalysis, 5000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (stopWsTimer !== null) {
        clearTimeout(stopWsTimer);
        stopWsTimer = null;
      }
      if (activeWsService && activeWsListener) {
        activeWsService.removeStreamListener(activeWsListener);
        activeWsService = null;
        activeWsListener = null;
      }
    };
  }, []);
}
