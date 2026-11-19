// =============================================================================
// FILE: chartReadyContext.ts
//
// Checks that decide whether a "chart is ready" or "data was painted" message from the chart
// WebView still belongs to what the chart screen shows now. The main chart runs inside a WebView
// (a small built-in browser) and talks to the app by messages. When the user switches symbol or
// timeframe quickly (for example EURUSD -> XAUUSD -> EURUSD), an old message can arrive late.
// These checks make the chart screen ignore such stale messages. Words used:
// - configSig: a fingerprint of the chart's look and setup;
// - dataContextSig: a fingerprint of which data is shown (symbol, timeframe and similar);
// - dataContextEpoch: a counter that goes up on every switch, so going back to the same symbol
//   still counts as new;
// - init signature: the epoch plus a snapshot fingerprint, sent with each chart setup.
// Used by the main chart screen (the phone version).
// =============================================================================

/**
 * What a "chart ready" message carries: the init signature it was built with, the setup
 * fingerprint and the data fingerprint.
 */
export type ChartReadyIdentity = {
  initSignature: string;
  configSig: string;
  dataContextSig: string;
};

/**
 * What the chart screen expects now (or sent last): setup fingerprint, data fingerprint and epoch.
 */
export type CurrentChartIdentity = {
  configSig: string;
  dataContextSig: string;
  dataContextEpoch: number;
};

/**
 * A data paint: a token that names one data send, and the data fingerprint.
 */
export type ChartDataPaintIdentity = {
  paintToken: string;
  dataContextSig: string;
};

// The text that starts every init signature, followed by the epoch number.
const CHART_INIT_CONTEXT_EPOCH_PREFIX = 'context-epoch=';

/**
 * Builds the init signature: "context-epoch=" + epoch + "|" + snapshot fingerprint. A broken epoch
 * (not a whole number of 0 or more) is written as -1, which is never accepted.
 */
export const buildChartInitSignature = (
  dataContextEpoch: number,
  snapshotSignature: string,
): string => {
  const normalizedEpoch = Number.isSafeInteger(dataContextEpoch) && dataContextEpoch >= 0
    ? dataContextEpoch
    : -1;

  return `${CHART_INIT_CONTEXT_EPOCH_PREFIX}${normalizedEpoch}|${snapshotSignature}`;
};

/**
 * Reads the epoch back from an init signature. Returns -1 when the text has no valid epoch.
 */
export const readChartInitContextEpoch = (initSignature: string): number => {
  const match = /^context-epoch=(\d+)\|/.exec(initSignature);
  if (!match) {
    return -1;
  }

  const epoch = Number(match[1]);

  return Number.isSafeInteger(epoch) ? epoch : -1;
};

// True when a "chart ready" message matches both what the screen shows now and the newest setup it
// sent: same setup fingerprint, same data fingerprint and same epoch, with a valid init signature.
// Otherwise the message is from an older setup and must be ignored.
/**
 * A WebView can finish painting an older candle snapshot after a newer live
 * tick has already been dispatched. That acknowledgement is still valid when
 * it belongs to the active symbol/timeframe, visual shell, and selection
 * epoch; the native host immediately synchronizes the newest retained snapshot
 * after accepting it. The epoch prevents a delayed A1 acknowledgement from
 * being reused after a rapid A -> B -> A2 switch.
 */
export const shouldAcceptChartReady = (
  ready: ChartReadyIdentity,
  current: CurrentChartIdentity,
  latestDispatch: CurrentChartIdentity,
): boolean => {
  // The epoch the ready message was built for.
  const readyDataContextEpoch = readChartInitContextEpoch(ready.initSignature);

  return (
    // It must have a signature and a valid epoch, match the current state, and match the latest
    // send.
    ready.initSignature.length > 0 &&
    readyDataContextEpoch >= 0 &&
    ready.configSig === current.configSig &&
    ready.dataContextSig === current.dataContextSig &&
    readyDataContextEpoch === current.dataContextEpoch &&
    ready.configSig === latestDispatch.configSig &&
    ready.dataContextSig === latestDispatch.dataContextSig &&
    readyDataContextEpoch === latestDispatch.dataContextEpoch
  );
};

/**
 * True when a "data painted" message is for the data send the screen is waiting for (same token
 * and data fingerprint) and that data is still the current one.
 */
export const shouldAcceptChartDataPaint = (
  painted: ChartDataPaintIdentity,
  pending: ChartDataPaintIdentity,
  currentDataContextSig: string,
): boolean =>
  painted.paintToken.length > 0 &&
  painted.paintToken === pending.paintToken &&
  painted.dataContextSig === pending.dataContextSig &&
  painted.dataContextSig === currentDataContextSig;
