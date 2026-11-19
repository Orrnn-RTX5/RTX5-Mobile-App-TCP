// ============================================================================
// FILE: src/utils/winRate.ts
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
//   Calculates the trader's whole-number win-rate percentage (`0` to `100`)
//   from either win/loss counts or a list of closed trade net P/L numbers,
//   excluding breakeven (`0` P/L) trades from the denominator.
//
// HOW IT CONNECTS TO THE UI:
//   - Powers the "Win Rate %" summary KPI card in the History / Analytics UI
//     screens so traders see an accurate win ratio across their closed deals.
//   - The functions themselves are pure mathematical helpers and do not touch
//     UI components directly.
// ============================================================================

// Computes a rounded integer win percentage (`0`–`100`) from explicit `wins` and `losses` trade counts.
export function calculateWinRatePercentFromCounts({
  wins,
  losses,
}: {
  wins: number;
  losses: number;
}): number {
  // Sanitize `wins` into a non-negative integer (defaulting non-finite values to `0`).
  const safeWins = Number.isFinite(wins) ? Math.max(0, Math.trunc(wins)) : 0;

  // Sanitize `losses` into a non-negative integer (defaulting non-finite values to `0`).
  const safeLosses = Number.isFinite(losses) ? Math.max(0, Math.trunc(losses)) : 0;

  // Breakeven trades are still trades, but they are not wins or losses.
  // Win rate uses only decisive closed trades: wins / (wins + losses).
  const decisiveTrades = safeWins + safeLosses;

  // Avoid division by zero when there are no decisive closed trades yet.
  if (decisiveTrades === 0) {
    return 0;
  }

  // Return the win ratio as a rounded whole-number percentage (e.g. `67` for 66.67%).
  return Math.round((safeWins / decisiveTrades) * 100);
}

// Computes a rounded integer win percentage (`0`–`100`) from an array of closed trade net P/L values.
export function calculateWinRatePercentFromPnl(values: readonly number[]): number {
  // Running count of profitable closed trades (`value > 0`).
  let wins = 0;

  // Running count of losing closed trades (`value < 0`).
  let losses = 0;

  // Classify each closed trade's net P/L value.
  values.forEach((value) => {
    // Zero net P/L is breakeven and should not reduce the win percentage; also ignore NaN/Infinity.
    if (!Number.isFinite(value) || value === 0) {
      return;
    }

    // Positive net P/L counts as a win.
    if (value > 0) {
      wins += 1;
      return;
    }

    // Negative net P/L counts as a loss.
    losses += 1;
  });

  // Delegate to `calculateWinRatePercentFromCounts` to compute the rounded percentage.
  return calculateWinRatePercentFromCounts({ wins, losses });
}
