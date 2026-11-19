// ============================================================================
// FILE: src/query/symbolQuoteBatch.ts
// PURPOSE: Frame-level staging buffer (`SymbolQuoteBatch`) used by
//          `useLiveSymbolQuotes` to coalesce high-frequency multi-symbol price
//          ticks. Individual ticks read/write a lightweight `Map` in O(1)
//          without cloning the full symbol dictionary on every tick, and
//          `commit()` shallow-copies the React state dictionary once per frame.
// ============================================================================

/** Stage only the latest symbol values; copy the full React snapshot once per commit. */
export class SymbolQuoteBatch<T> {
  // Staging map holding symbols that have received at least one tick since the last `commit()`.
  private readonly pending = new Map<string, T>();

  // Returns the newest staged value for `symbol` if one is pending, or falls back to `committed[symbol]`.
  get(symbol: string, committed: Record<string, T>): T | undefined {
    return this.pending.get(symbol) ?? committed[symbol];
  }

  // Stages an updated value for `symbol` in the pending map.
  set(symbol: string, value: T): void {
    this.pending.set(symbol, value);
  }

  // Flushes all staged symbol updates into a single new shallow-copied dictionary (or returns `committed` unchanged if empty).
  commit(committed: Record<string, T>): Record<string, T> {
    if (this.pending.size === 0) return committed;
    const next = { ...committed };
    this.pending.forEach((value, symbol) => { next[symbol] = value; });
    this.pending.clear();

    return next;
  }

  // Discards all staged updates without modifying the committed snapshot (used on unmount or session switch).
  clear(): void {
    this.pending.clear();
  }
}
