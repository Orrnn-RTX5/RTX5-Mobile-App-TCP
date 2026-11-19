// =============================================================================
// FILE: src/services/tradingPolicy.ts
//
// WHAT THIS FILE DOES:
//   Validates a single order's instrument, direction (`side`), lot size
//   (`volume`), and account status before submission (`checkOrderPolicy`):
//     1. Instrument availability (`enabled !== false`, `visible !== false`,
//        `trade_enabled !== false`).
//     2. Trading mode & direction compatibility (supports MT5 numeric codes
//        `1`/`2`/`4`, string aliases `'full'`/`'longonly'`/`'shortonly'`, and
//        contract v3 `enabled: true` when `trade_mode` is omitted).
//     3. Volume bounds (`min <= volume <= max`) and exact `step` multiples
//        (within `1e-7` floating-point tolerance).
//     4. Account trading status (`trade_enabled !== false`,
//        `trading_enabled !== false`, status not `'disabled'`/`'blocked'`/`'closed'`).
//
// WHAT THIS DOES IN THE UI:
//   - Returns `null` when the order is permitted, or a clear user-facing error
//     message string displayed in Order Ticket / Quick Trade validation alerts
//     when any rule is violated.
// =============================================================================

// Returns `null` if the order satisfies all instrument, side, volume, and account rules, or a user-facing error message string.
export function checkOrderPolicy(instrument: any, volume: number, side: unknown, account: any): string | null {
  // Rule 1: Reject missing, disabled, hidden, or trade-disabled instruments.
  if (!instrument || instrument.enabled === false || instrument.visible === false || instrument.trade_enabled === false) return 'This symbol is unavailable for this account.';

  // Rule 2: Read `trade_mode` (or camelCase `tradeMode`) and normalize strings to lowercase alphanumeric form.
  const rawMode = instrument.trade_mode !== undefined ? instrument.trade_mode : instrument.tradeMode;
  const mode = typeof rawMode === 'string' ? rawMode.trim().toLowerCase().replace(/[\s_-]/g, '') : rawMode;

  // Contract v3 authorizes catalog instruments with enabled:true and omits
  // trade_mode. Explicit modes still restrict that approval; missing both
  // fields never authorizes trading. Market/quote/margin checks run separately.
  const enabledWithoutMode = rawMode === undefined && instrument.enabled === true;

  // Require either `enabledWithoutMode` or an explicitly allowed full/long-only/short-only trading mode.
  if (!enabledWithoutMode && ![4, '4', 'full', 'enabled', 'both', 1, '1', 2, '2', 'longonly', 'shortonly'].includes(mode)) return 'Trading mode is unavailable or restricted.';

  // Enforce directional restrictions for long-only (`1` / `'longonly'`) and short-only (`2` / `'shortonly'`) modes.
  if (([1, '1', 'longonly'].includes(mode) && side !== 'buy') || ([2, '2', 'shortonly'].includes(mode) && side !== 'sell')) return 'This direction is restricted for the symbol.';

  // Rule 3: Read volume `min`, `max`, and `step` across snake_case and camelCase field aliases.
  const min = Number(instrument.volume_min ?? instrument.min_volume ?? instrument.minVolume);
  const max = Number(instrument.volume_max ?? instrument.max_volume ?? instrument.maxVolume);
  const step = Number(instrument.volume_step ?? instrument.step_volume ?? instrument.stepVolume);

  // Require finite positive bounds (`0 < min <= max`, `step > 0`), `min <= volume <= max`, and `(volume - min) / step` within `1e-7` of an integer.
  if (![min, max, step, volume].every(Number.isFinite) || min <= 0 || max < min || step <= 0 || volume < min || volume > max || Math.abs((volume - min) / step - Math.round((volume - min) / step)) > 1e-7) return 'Volume does not satisfy this account’s symbol limits.';

  // Rule 4: Reject if the account itself has trading disabled or a `'disabled'` / `'blocked'` / `'closed'` status.
  if (account?.trade_enabled === false || account?.trading_enabled === false || ['disabled', 'blocked', 'closed'].includes(String(account?.status).toLowerCase())) return 'Trading is disabled for this account.';

  // All policy checks passed.
  return null;
}
