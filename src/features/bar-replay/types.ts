/**
 * Core Bar Replay & Phase-2 Simulated Paper Trading TypeScript contracts.
 * Pure TypeScript (zero DOM / native dependencies — Hermes & Node safe).
 */

export type ReplayTimeframe =
  | 'M1'
  | 'M2'
  | 'M3'
  | 'M4'
  | 'M5'
  | 'M6'
  | 'M10'
  | 'M12'
  | 'M15'
  | 'M20'
  | 'M30'
  | 'H1'
  | 'H2'
  | 'H3'
  | 'H4'
  | 'H6'
  | 'H8'
  | 'H12'
  | 'D1'
  | 'W1'
  | 'MN';

export type ReplayChartType =
  | 'candlestick'
  | 'bar'
  | 'line'
  | 'area'
  | 'hollow_candlestick'
  | 'heikin_ashi';

export interface ReplayCandle {
  /** Integer Unix seconds (start of candle bucket). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tickVolume?: number;
  realVolume?: number;
  closed?: boolean;
}

export type ReplayStatus =
  | 'idle'
  | 'selecting'
  | 'ready'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'error';

export type ReplaySpeed = 0.1 | 0.25 | 0.5 | 1 | 2 | 3 | 5 | 10 | 30;

export const REPLAY_SPEED_OPTIONS: readonly ReplaySpeed[] = [
  0.1,
  0.25,
  0.5,
  1,
  2,
  3,
  5,
  10,
  30,
] as const;

export type ReplayUpdateInterval =
  | 'auto'
  | 'M1'
  | 'M3'
  | 'M5'
  | 'M15'
  | 'M30'
  | 'H1'
  | 'H4'
  | 'D1';

export type ReplayStartMode = 'bar' | 'date' | 'first-available' | 'random';

export type ReplayBaseTimeframe = 'M1' | 'D1';

export interface ReplaySavedSession {
  version: 1;
  symbol: string;
  timeframe: ReplayTimeframe;
  cursorSec: number;
  status: 'paused' | 'ready';
  speed: ReplaySpeed;
  updateInterval: ReplayUpdateInterval;
  autoSelectInterval: boolean;
  savedAtMs: number;
}

export interface ReplayNotice {
  id: number;
  kind: 'info' | 'warning' | 'error';
  message: string;
  placement?: 'top' | 'bottom-left';
}

export interface ReplaySymbolSnapshot {
  symbol: string;
  digits: number;
  tickSize: number;
  contractSize: number;
  minVolume: number;
  maxVolume: number | undefined;
  volumeStep: number;
  stopsLevel: number;
  spreadPoints: number;
  commissionPerLot: number;
  leverage: number;
  accountCurrency: string;
  lotDivisor: number;
  quoteToAccountRate?: number;
}

export interface ReplayBrokerOverrides {
  initialBalance: number;
  leverageOverride: number | null;
  spreadPointsOverride: number | null;
  commissionPerLotOverride: number | null;
}

export type SimulatedSide = 'BUY' | 'SELL';

export type SimulatedPendingOrderType =
  | 'BUY_LIMIT'
  | 'SELL_LIMIT'
  | 'BUY_STOP'
  | 'SELL_STOP';

export interface SimulatedPosition {
  id: string;
  symbol: string;
  side: SimulatedSide;
  volume: number;
  openPrice: number;
  currentPrice: number;
  openTimeSec: number;
  sl: number | null;
  tp: number | null;
  commission: number;
  unrealizedPnL: number;
  margin: number;
  digits: number;
  contractSize: number;
}

export interface SimulatedPendingOrder {
  id: string;
  symbol: string;
  type: SimulatedPendingOrderType;
  side: SimulatedSide;
  volume: number;
  price: number;
  sl: number | null;
  tp: number | null;
  createdTimeSec: number;
  digits: number;
}

export interface SimulatedClosedTrade {
  id: string;
  positionId: string;
  symbol: string;
  side: SimulatedSide;
  volume: number;
  openPrice: number;
  closePrice: number;
  openTimeSec: number;
  closeTimeSec: number;
  closeReason: 'manual' | 'sl' | 'tp' | 'session_end';
  commission: number;
  realizedPnL: number;
  digits: number;
}

export interface SimulatedAccountMetrics {
  currency: string;
  initialBalance: number;
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number | null;
  floatingPnL: number;
  realizedPnL: number;
  peakEquity: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
}

export interface ReplaySessionSummary {
  symbol: string;
  timeframe?: ReplayTimeframe;
  currency: string;
  initialBalance: number;
  finalBalance: number;
  finalEquity: number;
  returnPercent: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePercent: number;
  netPnL: number;
  realizedPnL: number;
  floatingPnL: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  totalCommission: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  openPositionsAtExit: number;
}

export interface ReplayPriceQuote {
  bid: number;
  ask: number;
  spreadPoints: number;
  timeSec: number;
}

export interface ReplayHistoryFetchOptions {
  symbol: string;
  timeframe: ReplayBaseTimeframe | ReplayTimeframe;
  from?: number;
  to?: number;
  limit?: number;
  signal?: AbortSignal;
}

export interface ReplayHistoryFetcher {
  fetchCandles: (options: ReplayHistoryFetchOptions) => Promise<ReplayCandle[]>;
}

export interface ReplayVisibleRange {
  from: number;
  to: number;
}

export interface ReplayChartSnapshot {
  panelId: string;
  symbol: string;
  timeframe: ReplayTimeframe;
  chartType: string;
  visibleRange: ReplayVisibleRange | null;
}

export interface ReplayDataOutput {
  candles: ReplayCandle[];
  latestCandle: ReplayCandle | null;
  /** Candles modified or appended during this incremental tick (ordered ascending by time). */
  changedBars?: ReplayCandle[];
  cursorSec: number;
  incremental: boolean;
}

export interface ReplayBatchChartUpdate {
  candles: readonly ReplayCandle[];
  quote: ReplayPriceQuote | null;
  overlayPayload?: unknown;
  overlayPatches?: ReadonlyArray<{
    id: string;
    title: string;
    labelValueText: string;
    labelValueColor: string;
  }>;
}

export interface ReplayChartAdapter {
  /** Replaces the entire displayed series (initial cut, step back, TF switch, earlier history). */
  setSeriesData: (candles: readonly ReplayCandle[], options?: { resetVisibleRange?: boolean }) => void;
  /** Streams ONLY the single latest candle over the bridge (incremental step / 30x tick). */
  updateLatestCandle: (candle: ReplayCandle, quote: ReplayPriceQuote | null) => void;
  /** Streams a coalesced frame batch of incremental candles (+ optional overlay patch) in 1 bridge call. */
  updateReplayBatch?: (batch: ReplayBatchChartUpdate) => void;
  /** Removes live ASK/LAST price lines while replay is frozen so historical Y-axis auto-scale stays clean. */
  clearLivePriceLines: () => void;
  /** Enables or disables touch-scissors selection pick mode on the chart surface. */
  setSelectionPickMode?: (enabled: boolean) => void;
  /** Restores the live chart state upon exiting replay. */
  restoreLiveChart: (snapshot: ReplayChartSnapshot) => void;
}
