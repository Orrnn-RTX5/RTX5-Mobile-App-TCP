// =============================================================================
// FILE: registry.ts
//
// The big table of all chart indicators the app knows, with MT5-style names and defaults. (MT5 =
// MetaTrader 5, the trading platform the app follows.) Each entry says, for one indicator:
// - id, full name and short name;
// - category: trend, oscillator, volume or Bill Williams (indicators made by Bill Williams);
// - parameters: the settings the user can change, with default values and limits;
// - styles: the lines it draws, with default color, width and line style;
// - defaultLevels / levelsEnabled: horizontal level lines (for example 30 and 70 for RSI), and
//   whether the settings screen offers a Levels section at all.
// Entries are grouped by category. Common settings (Period, Shift, Apply to, MA method) and lines
// come from the small builders file. This table only describes the settings screen; it does not
// calculate any indicator. Used through the registry lookups by the Indicators list and the
// indicator settings screens.
// =============================================================================

// Builders for common settings and lines, and the indicator type.
/**
 * MT5-aligned indicator metadata. Drives the configuration screen — parameters,
 * default style lines, and levels. Grouped by category (trend, oscillator,
 * volume, Bill Williams) for ease of reading.
 */
import {
  applyToParam,
  line,
  maMethodParam,
  periodParam,
  shiftParam,
} from './paramBuilders';
import type { IndicatorMeta } from './types';

/**
 * All indicators, by id.
 */
export const INDICATOR_REGISTRY: Record<string, IndicatorMeta> = {
  // ── TREND ────────────────────────────────────────────────────────────
  adx: {
    // ADX (Average Directional Movement Index): how strong a trend is. It draws the ADX line plus
    // +DI and -DI (up and down pressure). Level lines are allowed but none are set by default.
    id: 'adx',
    name: 'Average Directional Movement Index',
    shortName: 'ADX',
    category: 'trend',

    // Settings: Period 14, applied to the close price.
    parameters: [periodParam(14), applyToParam('close')],

    // Lines: ADX (green), +DI (blue), -DI (red).
    styles: [
      line('adx', 'ADX', '#32CD32'),
      line('plusDi', '+DI', '#1E90FF'),
      line('minusDi', '-DI', '#FF0000'),
    ],
    defaultLevels: [],
    levelsEnabled: true,
  },

  // Bollinger Bands: a middle moving average with an upper and a lower band. The bands sit
  // "Deviations" standard deviations away from the middle, so they widen when prices move a lot.
  bollingerBands: {
    id: 'bollingerBands',
    name: 'Bollinger Bands',
    shortName: 'BB',
    category: 'trend',
    parameters: [
      periodParam(20),
      shiftParam(0),

      // Band distance: default 2, from 0 to 10, shown with 3 decimals.
      { kind: 'number', key: 'deviations', label: 'Deviations', default: 2, min: 0, max: 10, step: 0.1, decimals: 3 },
      applyToParam('close'),
    ],
    styles: [
      line('middle', 'Middle Band', '#FF00FF'),
      line('upper', 'Upper Band', '#1E90FF'),
      line('lower', 'Lower Band', '#1E90FF'),
    ],
  },

  // Envelopes: two lines a fixed percent above and below a moving average.
  envelopes: {
    id: 'envelopes',
    name: 'Envelopes',
    shortName: 'Env',
    category: 'trend',
    parameters: [
      periodParam(14),
      maMethodParam('simple'),
      applyToParam('close'),
      shiftParam(0),

      // Distance of the lines from the average, in percent (default 0.1%).
      { kind: 'number', key: 'deviation', label: 'Deviation (%)', default: 0.1, min: 0, max: 100, step: 0.01, decimals: 3 },
    ],
    styles: [
      line('upper', 'Upper', '#1E90FF'),
      line('lower', 'Lower', '#1E90FF'),
    ],
  },

  // Ichimoku Kinko Hyo: a Japanese trend system with five lines and a cloud.
  ichimoku: {
    id: 'ichimoku',
    name: 'Ichimoku Kinko Hyo',
    shortName: 'Ichimoku',
    category: 'trend',
    parameters: [
      // Its three period settings: 9, 26 and 52 candles.
      { kind: 'number', key: 'tenkan', label: 'Tenkan-sen', default: 9, min: 1, max: 10000 },
      { kind: 'number', key: 'kijun', label: 'Kijun-sen', default: 26, min: 1, max: 10000 },
      { kind: 'number', key: 'senkouB', label: 'Senkou Span B', default: 52, min: 1, max: 10000 },
    ],
    styles: [
      line('tenkan', 'Tenkan-sen', '#FF0000'),
      line('kijun', 'Kijun-sen', '#1E90FF'),
      line('senkouA', 'Senkou Span A', '#32CD32'),
      line('senkouB', 'Senkou Span B', '#FF7F00'),
      line('chikou', 'Chikou Span', '#808080'),
    ],
  },

  // Moving Average: the average price over the last "Period" candles (default 13), drawn on the
  // price chart.
  movingAverage: {
    id: 'movingAverage',
    name: 'Moving Average',
    shortName: 'MA',
    category: 'trend',
    parameters: [
      periodParam(13),
      shiftParam(0),
      maMethodParam('simple'),
      applyToParam('close'),
    ],
    styles: [line('ma', 'Moving Average', '#FF0000')],
  },

  // Parabolic SAR: dots that follow the price and jump to the other side when the trend turns.
  parabolicSar: {
    id: 'parabolicSar',
    name: 'Parabolic SAR',
    shortName: 'SAR',
    category: 'trend',
    parameters: [
      // Step and Maximum control how fast the dots catch up with the price.
      { kind: 'number', key: 'step', label: 'Step', default: 0.02, min: 0, max: 10, step: 0.01, decimals: 3 },
      { kind: 'number', key: 'maximum', label: 'Maximum', default: 0.2, min: 0, max: 10, step: 0.01, decimals: 3 },
    ],

    // Drawn as gold dots (a dotted line, 2 wide).
    styles: [line('sar', 'SAR', '#FFD700', 2, 'dotted')],
  },

  // Standard Deviation: how far prices spread around their average (how much the market moves).
  standardDeviation: {
    id: 'standardDeviation',
    name: 'Standard Deviation',
    shortName: 'StdDev',
    category: 'trend',
    parameters: [periodParam(20), shiftParam(0), maMethodParam('simple'), applyToParam('close')],
    styles: [line('stdDev', 'StdDev', '#1E90FF')],
  },

  // ZigZag: joins the main tops and bottoms and ignores small moves.
  zigZag: {
    id: 'zigZag',
    name: 'ZigZag',
    shortName: 'ZigZag',
    category: 'trend',
    parameters: [
      // Depth, Deviation and Backstep decide how big a move must be to count as a new top or
      // bottom.
      { kind: 'number', key: 'depth', label: 'Depth', default: 12, min: 1, max: 10000 },
      { kind: 'number', key: 'deviation', label: 'Deviation', default: 5, min: 0, max: 1000 },
      { kind: 'number', key: 'backstep', label: 'Backstep', default: 3, min: 1, max: 1000 },
    ],
    styles: [line('zigZag', 'ZigZag', '#FF0000')],
  },

  // ── OSCILLATORS ─────────────────────────────────────────────────────
  atr: {
    // Oscillators start here; they are usually drawn in their own window under the chart. ATR
    // (Average True Range): the average size of a candle, a measure of how much the market moves.
    id: 'atr',
    name: 'Average True Range',
    shortName: 'ATR',
    category: 'oscillator',
    parameters: [periodParam(14)],
    styles: [line('atr', 'ATR', '#1E90FF')],
    levelsEnabled: true,
  },

  // Bears Power: how far the low price is below an average (seller strength). Level line at 0.
  bearsPower: {
    id: 'bearsPower',
    name: 'Bears Power',
    shortName: 'Bears',
    category: 'oscillator',
    parameters: [periodParam(13), applyToParam('close')],
    styles: [line('bears', 'Bears Power', '#32CD32')],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // Bulls Power: how far the high price is above an average (buyer strength). Level line at 0.
  bullsPower: {
    id: 'bullsPower',
    name: 'Bulls Power',
    shortName: 'Bulls',
    category: 'oscillator',
    parameters: [periodParam(13), applyToParam('close')],
    styles: [line('bulls', 'Bulls Power', '#32CD32')],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // CCI (Commodity Channel Index): how far the price is from its average. Uses the typical price.
  // Level lines at -100 and 100.
  cci: {
    id: 'cci',
    name: 'Commodity Channel Index',
    shortName: 'CCI',
    category: 'oscillator',
    parameters: [periodParam(14), applyToParam('typical')],
    styles: [line('cci', 'CCI', '#1E90FF')],
    defaultLevels: [-100, 100],
    levelsEnabled: true,
  },

  // DeMarker: compares recent highs and lows to spot over-bought / over-sold markets. Level lines
  // at 0.3 and 0.7.
  deMarker: {
    id: 'deMarker',
    name: 'DeMarker',
    shortName: 'DeM',
    category: 'oscillator',
    parameters: [periodParam(14)],
    styles: [line('dem', 'DeMarker', '#1E90FF')],
    defaultLevels: [0.3, 0.7],
    levelsEnabled: true,
  },

  // Force Index: price change multiplied by volume. Level line at 0.
  forceIndex: {
    id: 'forceIndex',
    name: 'Force Index',
    shortName: 'Force',
    category: 'oscillator',
    parameters: [periodParam(13), maMethodParam('simple'), applyToParam('close')],
    styles: [line('force', 'Force Index', '#1E90FF')],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // MACD: the gap between a fast and a slow moving average, plus a slower signal line. Level line
  // at 0.
  macd: {
    id: 'macd',
    name: 'MACD',
    shortName: 'MACD',
    category: 'oscillator',
    parameters: [
      // Periods of the fast average (12), the slow average (26) and the signal line (9).
      { kind: 'number', key: 'fastEma', label: 'Fast EMA', default: 12, min: 1, max: 10000 },
      { kind: 'number', key: 'slowEma', label: 'Slow EMA', default: 26, min: 1, max: 10000 },
      { kind: 'number', key: 'macdSma', label: 'MACD SMA', default: 9, min: 1, max: 10000 },
      applyToParam('close'),
    ],
    styles: [
      // MACD line (blue, 2 wide) and signal line (red, dotted).
      line('macd', 'MACD', '#1E90FF', 2, 'solid'),
      line('signal', 'Signal', '#FF0000', 1, 'dotted'),
    ],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // Momentum: the price now compared with the price "Period" candles ago (100 = no change). Level
  // line at 100.
  momentum: {
    id: 'momentum',
    name: 'Momentum',
    shortName: 'Mom',
    category: 'oscillator',
    parameters: [periodParam(14), applyToParam('close')],
    styles: [line('momentum', 'Momentum', '#1E90FF')],
    defaultLevels: [100],
    levelsEnabled: true,
  },

  // OsMA (Moving Average of Oscillator): the gap between the MACD line and its signal line. Level
  // line at 0.
  osma: {
    id: 'osma',
    name: 'Moving Average of Oscillator',
    shortName: 'OsMA',
    category: 'oscillator',
    parameters: [
      { kind: 'number', key: 'fastEma', label: 'Fast EMA', default: 12, min: 1, max: 10000 },
      { kind: 'number', key: 'slowEma', label: 'Slow EMA', default: 26, min: 1, max: 10000 },
      { kind: 'number', key: 'signalSma', label: 'Signal SMA', default: 9, min: 1, max: 10000 },
      applyToParam('close'),
    ],
    styles: [line('osma', 'OsMA', '#32CD32')],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // RSI (Relative Strength Index): a 0 to 100 strength value. Above 70 is often called
  // over-bought, below 30 over-sold, so level lines sit at 30 and 70.
  rsi: {
    id: 'rsi',
    name: 'Relative Strength Index',
    shortName: 'RSI',
    category: 'oscillator',
    parameters: [periodParam(14), applyToParam('close')],
    styles: [line('rsi', 'RSI', '#1E90FF')],
    defaultLevels: [30, 70],
    levelsEnabled: true,
  },

  // RVI (Relative Vigor Index): compares the close with the open to judge trend strength, with a
  // signal line. Level line at 0.
  rvi: {
    id: 'rvi',
    name: 'Relative Vigor Index',
    shortName: 'RVI',
    category: 'oscillator',
    parameters: [periodParam(10)],
    styles: [
      line('rvi', 'RVI', '#1E90FF'),
      line('signal', 'Signal', '#FF0000'),
    ],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // Stochastic Oscillator: where the close sits inside the recent high-low range (0 to 100). Level
  // lines at 20 and 80.
  stochastic: {
    id: 'stochastic',
    name: 'Stochastic Oscillator',
    shortName: 'Stoch',
    category: 'oscillator',
    parameters: [
      // %K period, %D period (the slower line) and slowing.
      { kind: 'number', key: 'kPeriod', label: '%K Period', default: 5, min: 1, max: 10000 },
      { kind: 'number', key: 'dPeriod', label: '%D Period', default: 3, min: 1, max: 10000 },
      { kind: 'number', key: 'slowing', label: 'Slowing', default: 3, min: 1, max: 10000 },
      maMethodParam('simple'),

      // Price field: use lows/highs or closes to find the range.
      {
        kind: 'select', key: 'priceField', label: 'Price field',
        options: [
          { value: 'lowHigh', label: 'Low/High' },
          { value: 'closeClose', label: 'Close/Close' },
        ],
        default: 'lowHigh',
      },
    ],
    styles: [
      line('k', '%K', '#1E90FF'),
      line('d', '%D', '#FF0000', 1, 'dotted'),
    ],
    defaultLevels: [20, 80],
    levelsEnabled: true,
  },

  // Williams' Percent Range: like the stochastic but from 0 down to -100. Level lines at -80 and
  // -20.
  williamsR: {
    id: 'williamsR',
    name: "Williams' Percent Range",
    shortName: '%R',
    category: 'oscillator',
    parameters: [periodParam(14)],
    styles: [line('wpr', '%R', '#1E90FF')],
    defaultLevels: [-80, -20],
    levelsEnabled: true,
  },

  // ── VOLUMES ─────────────────────────────────────────────────────────
  accumulationDistribution: {
    // Volume indicators start here; they use the traded volume of each candle.
    // Accumulation/Distribution: a running total of volume, weighted by where the close sits in
    // the candle. It has no settings.
    id: 'accumulationDistribution',
    name: 'Accumulation/Distribution',
    shortName: 'A/D',
    category: 'volume',
    parameters: [],
    styles: [line('ad', 'A/D', '#32CD32')],
    levelsEnabled: true,
  },

  // Market Profile: how much trading happened at each price, per day, week or month. It marks the
  // busiest price ("Point of Control") and the price area that holds most trading ("Value Area").
  marketProfile: {
    id: 'marketProfile',
    name: 'Market Profile',
    shortName: 'MP',
    category: 'volume',
    parameters: [
      // Session: the time block for each profile (daily, weekly or monthly).
      {
        kind: 'select', key: 'session', label: 'Session',
        options: [
          { value: 'day', label: 'Daily' },
          { value: 'week', label: 'Weekly' },
          { value: 'month', label: 'Monthly' },
        ],
        default: 'day',
      },

      // Value Area: the share of trading the value area must hold (default 70%), and the row size.
      { kind: 'number', key: 'valueArea', label: 'Value Area (%)', default: 70, min: 1, max: 100 },
      { kind: 'number', key: 'rowSize', label: 'Row size', default: 24, min: 1, max: 1000 },
    ],
    styles: [
      line('profile', 'Profile', '#1E90FF'),
      line('poc', 'Point of Control', '#FF0000', 2),
      line('valueArea', 'Value Area', '#32CD32'),
    ],
  },

  // MFI (Money Flow Index): like RSI but uses price and volume. Level lines at 20 and 80.
  moneyFlowIndex: {
    id: 'moneyFlowIndex',
    name: 'Money Flow Index',
    shortName: 'MFI',
    category: 'volume',
    parameters: [periodParam(14)],
    styles: [line('mfi', 'MFI', '#1E90FF')],
    defaultLevels: [20, 80],
    levelsEnabled: true,
  },

  // OBV (On Balance Volume): a running total that adds volume on up candles and subtracts it on
  // down candles.
  onBalanceVolume: {
    id: 'onBalanceVolume',
    name: 'On Balance Volume',
    shortName: 'OBV',
    category: 'volume',
    parameters: [applyToParam('close')],
    styles: [line('obv', 'OBV', '#1E90FF')],
    levelsEnabled: true,
  },

  // Volumes: one bar per candle, green when the price went up and red when it went down. No
  // settings.
  volumes: {
    id: 'volumes',
    name: 'Volumes',
    shortName: 'Vol',
    category: 'volume',
    parameters: [],
    styles: [
      line('up', 'Up Volume', '#32CD32'),
      line('down', 'Down Volume', '#FF0000'),
    ],
    levelsEnabled: true,
  },

  // ── BILL WILLIAMS ───────────────────────────────────────────────────
  acceleratorOscillator: {
    // Bill Williams indicators start here. AC (Accelerator Oscillator): whether the market's push
    // is speeding up or slowing down, as green / red bars. No settings; level line at 0.
    id: 'acceleratorOscillator',
    name: 'Accelerator Oscillator',
    shortName: 'AC',
    category: 'billWilliams',
    parameters: [],
    styles: [
      line('up', 'Up Bar', '#32CD32'),
      line('down', 'Down Bar', '#FF0000'),
    ],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // Alligator: three smoothed moving averages (Jaws, Teeth, Lips), each shifted forward in time.
  // They use the median price.
  alligator: {
    id: 'alligator',
    name: 'Alligator',
    shortName: 'Alligator',
    category: 'billWilliams',
    parameters: [
      // Period and forward shift for each of the three lines (13/8, 8/5 and 5/3).
      { kind: 'number', key: 'jawsPeriod', label: 'Jaws period', default: 13, min: 1, max: 10000 },
      { kind: 'number', key: 'jawsShift', label: 'Jaws shift', default: 8, min: 0, max: 1000 },
      { kind: 'number', key: 'teethPeriod', label: 'Teeth period', default: 8, min: 1, max: 10000 },
      { kind: 'number', key: 'teethShift', label: 'Teeth shift', default: 5, min: 0, max: 1000 },
      { kind: 'number', key: 'lipsPeriod', label: 'Lips period', default: 5, min: 1, max: 10000 },
      { kind: 'number', key: 'lipsShift', label: 'Lips shift', default: 3, min: 0, max: 1000 },
      maMethodParam('smoothed'),
      applyToParam('median'),
    ],
    styles: [
      line('jaws', 'Jaws', '#1E90FF'),
      line('teeth', 'Teeth', '#FF0000'),
      line('lips', 'Lips', '#32CD32'),
    ],
  },

  // AO (Awesome Oscillator): the gap between a short and a long average of the median price, as
  // green / red bars. No settings; level line at 0.
  awesomeOscillator: {
    id: 'awesomeOscillator',
    name: 'Awesome Oscillator',
    shortName: 'AO',
    category: 'billWilliams',
    parameters: [],
    styles: [
      line('up', 'Up Bar', '#32CD32'),
      line('down', 'Down Bar', '#FF0000'),
    ],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // Fractals: small marks above local tops and below local bottoms. No settings.
  fractals: {
    id: 'fractals',
    name: 'Fractals',
    shortName: 'Fractals',
    category: 'billWilliams',
    parameters: [],
    styles: [
      line('up', 'Up Fractal', '#1E90FF'),
      line('down', 'Down Fractal', '#1E90FF'),
    ],
  },

  // Gator Oscillator: how far apart the Alligator's three lines are, as bars above and below zero.
  // It uses the same settings as the Alligator. Level line at 0.
  gatorOscillator: {
    id: 'gatorOscillator',
    name: 'Gator Oscillator',
    shortName: 'Gator',
    category: 'billWilliams',
    parameters: [
      { kind: 'number', key: 'jawsPeriod', label: 'Jaws period', default: 13, min: 1, max: 10000 },
      { kind: 'number', key: 'jawsShift', label: 'Jaws shift', default: 8, min: 0, max: 1000 },
      { kind: 'number', key: 'teethPeriod', label: 'Teeth period', default: 8, min: 1, max: 10000 },
      { kind: 'number', key: 'teethShift', label: 'Teeth shift', default: 5, min: 0, max: 1000 },
      { kind: 'number', key: 'lipsPeriod', label: 'Lips period', default: 5, min: 1, max: 10000 },
      { kind: 'number', key: 'lipsShift', label: 'Lips shift', default: 3, min: 0, max: 1000 },
      maMethodParam('smoothed'),
      applyToParam('median'),
    ],
    styles: [
      line('up', 'Up Bar', '#32CD32'),
      line('down', 'Down Bar', '#FF0000'),
    ],
    defaultLevels: [0],
    levelsEnabled: true,
  },

  // BW MFI (Market Facilitation Index): price range per unit of volume. Bars get one of four
  // colors (Green, Fade, Fake, Squat) from how the index and the volume changed. No settings.
  marketFacilitationIndex: {
    id: 'marketFacilitationIndex',
    name: 'Market Facilitation Index',
    shortName: 'BW MFI',
    category: 'billWilliams',
    parameters: [],
    styles: [
      line('green', 'Green', '#32CD32'),
      line('fade', 'Fade', '#8B4513'),
      line('fake', 'Fake', '#1E90FF'),
      line('squat', 'Squat', '#FF00FF'),
    ],
  },
};
