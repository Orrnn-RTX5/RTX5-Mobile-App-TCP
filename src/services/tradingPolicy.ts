// =============================================================================
// FILE: tradingPolicy.ts
//
// WHAT IT DOES
// The rules for ONE order on ONE symbol. It gives back null when the order is
// allowed, or a short error message when it is not.
// It checks:
//   1. the symbol is available
//   2. its trading mode allows trading (and in this direction)
//   3. the volume (lot size) fits the minimum, maximum and step
//   4. the account is not disabled
// Market open / closed, the price and the margin are checked elsewhere.
// =============================================================================

// instrument = the symbol's settings; volume = lot size; side = "buy" or
// "sell"; account = the account details.
export function checkOrderPolicy(instrument: any, volume: number, side: unknown, account: any): string | null {
  // RULE 1: the symbol must exist and must not be disabled or hidden.
  if (!instrument || instrument.enabled === false || instrument.visible === false || instrument.trade_enabled === false) return 'This symbol is unavailable for this account.';
  // RULE 2: trading mode. The server may call the field trade_mode or
  // tradeMode. Text modes are cleaned: lower-case, without spaces, "_" or "-"
  // (so "Long_Only" becomes "longonly").
  const rawMode = instrument.trade_mode !== undefined ? instrument.trade_mode : instrument.tradeMode;
  const mode = typeof rawMode === 'string' ? rawMode.trim().toLowerCase().replace(/[\s_-]/g, '') : rawMode;
  // Contract v3 authorizes catalog instruments with enabled:true and omits
  // trade_mode. Explicit modes still restrict that approval; missing both
  // fields never authorizes trading. Market/quote/margin checks run separately.
  // Newer servers leave out the mode and send enabled: true instead. That
  // counts as full trading.
  const enabledWithoutMode = rawMode === undefined && instrument.enabled === true;
  // Allowed modes: 4 / full / enabled / both = buy and sell; 1 / longonly =
  // buy only; 2 / shortonly = sell only. Anything else: not allowed.
  if (!enabledWithoutMode && ![4, '4', 'full', 'enabled', 'both', 1, '1', 2, '2', 'longonly', 'shortonly'].includes(mode)) return 'Trading mode is unavailable or restricted.';
  // Buy-only symbols refuse sells; sell-only symbols refuse buys.
  if (([1, '1', 'longonly'].includes(mode) && side !== 'buy') || ([2, '2', 'shortonly'].includes(mode) && side !== 'sell')) return 'This direction is restricted for the symbol.';
  // RULE 3: volume. Read the minimum, maximum and step (the server uses
  // different field names for them).
  const min = Number(instrument.volume_min ?? instrument.min_volume ?? instrument.minVolume);
  const max = Number(instrument.volume_max ?? instrument.max_volume ?? instrument.maxVolume);
  const step = Number(instrument.volume_step ?? instrument.step_volume ?? instrument.stepVolume);
  // All must be real numbers; min above 0; max not below min; step above 0;
  // the volume between min and max; and the volume must be min plus a whole
  // number of steps (a tiny difference from rounding is allowed).
  if (![min, max, step, volume].every(Number.isFinite) || min <= 0 || max < min || step <= 0 || volume < min || volume > max || Math.abs((volume - min) / step - Math.round((volume - min) / step)) > 1e-7) return 'Volume does not satisfy this account’s symbol limits.';
  // RULE 4: the account must not be disabled, blocked or closed.
  if (account?.trade_enabled === false || account?.trading_enabled === false || ['disabled', 'blocked', 'closed'].includes(String(account?.status).toLowerCase())) return 'Trading is disabled for this account.';
  // Every rule passed: the order is allowed.
  return null;
}
