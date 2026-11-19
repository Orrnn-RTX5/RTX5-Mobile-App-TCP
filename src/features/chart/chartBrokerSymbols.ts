// =============================================================================
// FILE: chartBrokerSymbols.ts
//
// What this file does:
// Builds the list of symbols (EURUSD, XAUUSD...) the user can pick on the chart, and fixes a saved
// chart symbol that the current broker does not offer. Each broker (trading server) has its own
// list of symbols, called its catalog. Names may differ in upper/lower case, so names are compared
// in upper case.
//
// Main pieces, in order:
// 1. symbolKey: the upper-case form of a name, used to compare names.
// 2. buildAvailableChartSymbols: the symbol list for the picker, with the chart's symbol first.
// 3. resolveBrokerChartSymbol: returns a better symbol when the saved one is missing or written
//    differently, or null when nothing must change.
//
// Used by the chart screens (phone and web).
// =============================================================================

// The built-in symbol list used before the broker's catalog has loaded.
import { DEFAULT_CHART_SYMBOLS } from './chartSymbolMetadata';

// Upper-case name without spaces, so "eurusd " and "EURUSD" count as the same symbol.
const symbolKey = (symbol: string): string => symbol.trim().toUpperCase();

// Returns the symbol list for the chart picker. When the broker's catalog has loaded, only its
// symbols are used (even if it is empty). Before that, the chart's symbol and the built-in list
// are used.
/** A loaded broker catalog is authoritative, including an empty catalog. */
export const buildAvailableChartSymbols = (
  chartSymbol: string,
  brokerSymbols?: readonly string[],
): string[] => {
  // One entry per symbol, found by its upper-case name.
  const symbols = new Map<string, string>();

  // Add every symbol once. When the same symbol appears twice with different case, the upper-case
  // spelling wins.
  for (const symbol of brokerSymbols ?? [chartSymbol, ...DEFAULT_CHART_SYMBOLS]) {
    const trimmed = symbol.trim();
    const key = symbolKey(trimmed);
    if (key && (!symbols.has(key) || trimmed === key)) symbols.set(key, trimmed);
  }

  // Find the chart's current symbol in the list.
  const selectedKey = symbolKey(chartSymbol);
  const selected = symbols.get(selectedKey);

  // It is in the list: move it to the front.
  if (selected) {
    symbols.delete(selectedKey);
    return [selected, ...symbols.values()];
  }

  // The chart's symbol is not offered: return the list as it is.
  return [...symbols.values()];
};

// Checks the saved chart symbol against the broker's catalog. Returns the symbol to switch to, or
// null when no change is needed.
/** Repair a saved selection only after this broker has supplied its catalog. */
export const resolveBrokerChartSymbol = (
  chartSymbol: string,
  brokerSymbols?: readonly string[],
): string | null => {
  // The catalog has not loaded yet: do not change anything.
  if (!brokerSymbols) return null;
  const available = buildAvailableChartSymbols(chartSymbol, brokerSymbols);
  const selectedKey = symbolKey(chartSymbol);

  // Look for the saved symbol in the catalog (any case).
  const selected = available.find((symbol) => symbolKey(symbol) === selectedKey);

  // Found: no change if spelled the same, else use the broker's spelling.
  if (selected) return selected === chartSymbol ? null : selected;

  // Not offered by this broker: pick XAUUSD (gold), else EURUSD, else the first symbol, else null
  // when the catalog is empty.
  return available.find((symbol) => symbolKey(symbol) === 'XAUUSD')
    ?? available.find((symbol) => symbolKey(symbol) === 'EURUSD')
    ?? available[0]
    ?? null;
};
