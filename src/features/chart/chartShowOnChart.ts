// =============================================================================
// FILE: chartShowOnChart.ts
//
// The "Show on chart" options from the Chart Preferences screen. These switches decide which trade
// items are drawn over the price chart:
// your open buy trades, your open sell trades, and the SL / TP levels (SL = stop loss, the price
// where a losing trade is closed; TP = take profit, the price where a winning trade is closed).
// Main pieces, in order:
// - The list of options with their labels and descriptions.
// - The settings type and the default values (everything on).
// - The old saved format from earlier app versions.
// - normalizeChartShowOnChartSettings: cleans saved values.
// - buildChartShowOnChartSettingsFromLegacy: converts the old format to the new one.
// Used by ChartSettingsScreen.tsx (draws the switches), the user preferences store (saves them)
// and the chart (decides what to draw).
// =============================================================================

// The switches shown under "Show on chart", in screen order. "key" is the saved name, "label" is
// the switch title, "description" is the small help text. "as const" keeps the exact text values
// so TypeScript can build the key type below.
/**
 * Defines the available 'Show on Chart' options presented in the Chart Settings screen.
 * These options control whether specific trading elements (like open positions or SL/TP lines)
 * are rendered visually over the candlestick price data.
 */
export const CHART_SHOW_ON_CHART_ITEMS = [
  // Open buy trades (positions = trades that are still open).
  {
    key: 'buyTrade',
    label: 'Show buy trade',
    description: 'Shows your open buy positions, with their SL / TP, on the chart.',
  },

  // Open sell trades.
  {
    key: 'sellTrade',
    label: 'Show sell trade',
    description: 'Shows your open sell positions, with their SL / TP, on the chart.',
  },

  // Stop loss and take profit lines.
  {
    key: 'slTpLevels',
    label: 'SL/TP levels',
    description: 'Show Stop Loss and Take Profit values on the chart.',
  },
] as const;

/**
 * One of the option keys: buy trade, sell trade, or SL/TP levels.
 */
export type ChartShowOnChartKey = (typeof CHART_SHOW_ON_CHART_ITEMS)[number]['key'];

/**
 * A map containing the user's saved preferences for which trading elements should be shown on the chart.
 */
export type ChartShowOnChartSettings = Record<ChartShowOnChartKey, boolean>;

/**
 * The default 'Show on Chart' settings. By default, all trade lines and SL/TP levels are enabled.
 */
export const DEFAULT_CHART_SHOW_ON_CHART: ChartShowOnChartSettings = {
  buyTrade: true,
  sellTrade: true,
  slTpLevels: true,
};

// The settings shape saved by older app versions. Only kept so old saved data can be read. Every
// field is optional because old saves may have any mix of them.
// Older builds persisted a richer per-feature show-on-chart object (open
// positions, TP/SL, closed positions, signals, HMR, alerts, stop-out) and even
// earlier top-level boolean flags. The current model keeps buy/sell trade
// visibility plus the MT5-style SL/TP levels visibility.
export type LegacyChartShowOnChartState = Partial<{
  showOpenPositions: boolean;
  showTpSlStopLimit: boolean;
  showClosedPositions: boolean;
  showTradingSignals: boolean;
  showHmrPeriods: boolean;
  showPriceAlerts: boolean;
  showPotentialStopOut: boolean;
}>;

/**
 * Safely parses the user's stored chart preferences from local storage or remote sync.
 * Reverts any missing or corrupted keys to their safe defaults.
 */
export function normalizeChartShowOnChartSettings(
  value?: unknown,
): ChartShowOnChartSettings {
  // Only a plain object can hold settings. Anything else (nothing saved, a list, a number, broken
  // data) is treated as an empty object, so every option gets its default.
  const record =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};

  // For each option, use the saved value only if it is a real true / false; otherwise use the
  // default.
  return {
    buyTrade:
      typeof record.buyTrade === 'boolean' ? record.buyTrade : DEFAULT_CHART_SHOW_ON_CHART.buyTrade,
    sellTrade:
      typeof record.sellTrade === 'boolean' ? record.sellTrade : DEFAULT_CHART_SHOW_ON_CHART.sellTrade,
    slTpLevels:
      typeof record.slTpLevels === 'boolean' ? record.slTpLevels : DEFAULT_CHART_SHOW_ON_CHART.slTpLevels,
  };
}

/**
 * Migrates user preferences from older versions of the app to the current 'Show on Chart' format.
 * Maps legacy keys (like `showTpSlStopLimit`) to the new standard keys.
 */
export function buildChartShowOnChartSettingsFromLegacy(
  state: LegacyChartShowOnChartState | null | undefined,
): ChartShowOnChartSettings {
  // Start from the defaults (buy and sell trades shown). Only the old SL / TP switch is carried
  // over, because it is the only old option that still exists in the new model.
  return {
    ...DEFAULT_CHART_SHOW_ON_CHART,
    slTpLevels:
      typeof state?.showTpSlStopLimit === 'boolean'
        ? state.showTpSlStopLimit
        : DEFAULT_CHART_SHOW_ON_CHART.slTpLevels,
  };
}

/**
 * Old check for "the user still has the old default settings, so reset them". It always answers no
 * now, because the new buy / sell model does not need that reset. It stays so older callers keep
 * working.
 */
export function hasLegacyChartShowOnChartDefaults(
  _state: LegacyChartShowOnChartState | null | undefined,
): boolean {
  // The legacy-defaults reset path no longer applies under the buy/sell model.
  return false;
}
