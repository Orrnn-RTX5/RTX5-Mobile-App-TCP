// =============================================================================
// FILE: derivedClosedPositions.ts
//
// What this file does:
// Builds the list of closed trades for the History screen out of "deals". A deal is one executed
// buy or sell on the MT5 trading server. A position (an open trade) is opened by an "entry in"
// deal and closed by one or more "entry out" deals (more than one when the user closes the trade
// in parts, a "partial close").
//
// Why it exists: some brokers fill the deals list right away when a trade is closed, but the
// separate "closed positions history" list arrives late or stays empty. Rebuilding closed trades
// from deals makes sure a trade the user just closed still appears in History.
//
// Main pieces, in order:
// 1. deriveClosedPositionsFromDeals: one closed-trade row per closing deal.
// 2. mergeClosedPositionSources: joins the server's closed-history list with the rebuilt rows and
//    removes duplicates (the server's rows win).
// 3. collapseDealHistory: groups all deals of one position into a single closed-trade row with
//    average open/close prices and summed profit, swap, commission and fee.
// 4. resolveClosedPositionsHistory: uses the deals when there are any, otherwise the server list.
//
// Used by: the History screen, the Net Profit/Loss screen, the chart screen and the Journal.
// =============================================================================

/**
 * Derives synthetic ClosedPosition records from the deals stream.
 *
 * Why: some broker backends (the orrnn demo broker is the case in point)
 * populate the deals table (entry_in / entry_out) the moment a trade is
 * closed, but lag — or never populate at all — the dedicated
 * `/positions/{login}/history` endpoint. By rebuilding closed positions
 * from the deals stream we guarantee the History tab still shows
 * freshly-closed trades even when the history endpoint is empty.
 *
 * For partial closes, each entry_out deal becomes a separate synthetic
 * record (matching the broker's per-execution view). The earliest
 * matching entry_in deal supplies the open price, side, and open time.
 */
import type { Deal } from '../../api/deals';
import type { ClosedPosition } from '../../api/positions';
import { readBackendNumber } from '../../utils/accountCurrency';
import { normalizeDealFeeDebit } from './historyMoney';

// Sort helper: puts deals in time order, oldest first. A deal with no time counts as time 0.
const dealTimeAsc = (a: Deal, b: Deal): number =>
  (typeof a.time === 'number' ? a.time : 0) - (typeof b.time === 'number' ? b.time : 0);

// True when the deal carries a real position number (a finite number above 0). The position number
// links the opening deal and the closing deals of the same trade.
const hasUsablePositionTicket = (deal: Deal): deal is Deal & { position_ticket: number } =>
  typeof deal.position_ticket === 'number' && Number.isFinite(deal.position_ticket) && deal.position_ticket > 0;

// Fast check for closing deal entries without unnecessary string allocations on common values.
const isFastClosingDealEntry = (entry: unknown): boolean => {
  if (entry === 'entry_out' || entry === 'entry_inout' || entry === 'entry_out_by' || entry === 'out_by') {
    return true;
  }
  if (entry === 'entry_in' || entry === '' || entry === null || entry === undefined) {
    return false;
  }
  const normalized = String(entry).trim().toLowerCase();
  return normalized === 'entry_out' || normalized === 'entry_inout' || normalized === 'entry_out_by' || normalized === 'out_by';
};

// Converts a deal timestamp to milliseconds for fast range filtering during derivation.
function dealTimestampToMs(value: unknown): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num > 4.2e16) return Math.floor(num / 1_000_000);
  if (num > 4.2e13) return Math.floor(num / 1_000);
  if (num > 4.2e10) return Math.floor(num);
  return Math.floor(num * 1_000);
}

/**
 * Turns a list of deals into closed-trade rows: one row for every closing ("entry out") deal. The
 * opening deal of the same trade gives the open price, the side (buy or sell) and the open time.
 * Returns an empty list when there are no deals or no closing deals.
 *
 * When `range` is supplied, out-of-range closing deals are filtered out before pulling opening
 * deals or synthesizing ClosedPosition rows (while still preserving exact FIFO cursor offsets for
 * ticketless demo closes so open-price pairing stays identical).
 */
export function deriveClosedPositionsFromDeals(
  deals: Deal[] | undefined | null,
  range?: { fromMs?: number | null; toMs?: number | null } | null,
): ClosedPosition[] {
  // No deals loaded yet (or bad data): nothing to build.
  if (!Array.isArray(deals) || deals.length === 0) {
    return [];
  }

  const fromMs = range?.fromMs ?? null;
  const toMs = range?.toMs ?? null;
  const hasRange = fromMs !== null || toMs !== null;

  // Single pass over `deals`: collect closing deals inside the range (plus count pre-range
  // ticketless closes per symbol so FIFO open-queue cursors stay exact).
  const entryOutDeals: Deal[] = [];
  const closedSymbols = new Set<string>();
  const ticketlessClosedSymbols = new Set<string>();
  const preRangeTicketlessCloseCountBySymbol = hasRange ? new Map<string, number>() : null;

  for (let i = 0; i < deals.length; i += 1) {
    const deal = deals[i];
    if (deal.canceled === true) continue;
    if (!isFastClosingDealEntry(deal.entry)) continue;

    if (hasRange) {
      const timeMs = dealTimestampToMs(deal.time);
      if (timeMs === null) continue;
      if (fromMs !== null && timeMs < fromMs) {
        if (!hasUsablePositionTicket(deal)) {
          preRangeTicketlessCloseCountBySymbol!.set(
            deal.symbol,
            (preRangeTicketlessCloseCountBySymbol!.get(deal.symbol) ?? 0) + 1,
          );
        }
        continue;
      }
      if (toMs !== null && timeMs > toMs) {
        continue;
      }
    }

    entryOutDeals.push(deal);
    closedSymbols.add(deal.symbol);
    if (!hasUsablePositionTicket(deal)) {
      ticketlessClosedSymbols.add(deal.symbol);
    }
  }

  // The user has not closed anything inside the range: no closed rows.
  if (entryOutDeals.length === 0) {
    return [];
  }

  // Oldest close first, so pairing with opening deals is done in a fixed, repeatable order.
  entryOutDeals.sort(dealTimeAsc);

  // Main way to pair: a lookup from position number to its opening deal.
  // Primary pairing key: position_ticket. Non-consuming (a single open backs
  // every partial close of the position), and the earliest entry_in wins so we
  // capture the original open price/side/time.
  const openByPosition = new Map<number, Deal>();
  const ticketlessOpenDeals: Deal[] = [];
  const needTicketlessOpens = ticketlessClosedSymbols.size > 0;

  for (let i = 0; i < deals.length; i += 1) {
    const deal = deals[i];
    if (deal.canceled === true || deal.entry !== 'entry_in') continue;
    if (!closedSymbols.has(deal.symbol)) continue;

    if (hasUsablePositionTicket(deal)) {
      const existing = openByPosition.get(deal.position_ticket);
      if (!existing || (typeof deal.time === 'number' && deal.time < existing.time)) {
        openByPosition.set(deal.position_ticket, deal);
      }
    } else if (needTicketlessOpens && ticketlessClosedSymbols.has(deal.symbol)) {
      ticketlessOpenDeals.push(deal);
    }
  }

  // Backup way to pair: for each symbol, a queue of opening deals in time order, plus a pointer to
  // the next unused one. The first open is matched to the first close ("first in, first out").
  const openQueueBySymbol = new Map<string, Deal[]>();
  const openQueueCursorBySymbol = new Map<string, number>();

  if (ticketlessOpenDeals.length > 0) {
    ticketlessOpenDeals.sort(dealTimeAsc);
    for (let i = 0; i < ticketlessOpenDeals.length; i += 1) {
      const deal = ticketlessOpenDeals[i];
      const queue = openQueueBySymbol.get(deal.symbol);
      if (queue) queue.push(deal);
      else openQueueBySymbol.set(deal.symbol, [deal]);
    }
    if (preRangeTicketlessCloseCountBySymbol && preRangeTicketlessCloseCountBySymbol.size > 0) {
      for (const [symbol, skippedCount] of preRangeTicketlessCloseCountBySymbol) {
        if (openQueueBySymbol.has(symbol)) {
          openQueueCursorBySymbol.set(symbol, skippedCount);
        }
      }
    }
  }

  // Finds the opening deal for one closing deal. It never returns an opening deal of a different
  // symbol, so one instrument's price is never shown on another instrument's row.
  // Resolves the opening deal for a close, never accepting a cross-instrument
  // match (a GBPUSD close must not inherit a USDJPY open price).
  const resolveOpenDeal = (out: Deal): Deal | undefined => {
    // The close has a position number: try the direct lookup first.
    if (hasUsablePositionTicket(out)) {
      const byTicket = openByPosition.get(out.position_ticket);

      // Use it only if the symbol is the same (a safety check against bad server data).
      if (byTicket && byTicket.symbol === out.symbol) return byTicket;
    }

    // Otherwise take the next unused opening deal from this symbol's queue.
    const queue = openQueueBySymbol.get(out.symbol);

    // No opening deals for this symbol (for example the history is cut off): no match.
    if (!queue) return undefined;
    const cursor = openQueueCursorBySymbol.get(out.symbol) ?? 0;

    // There is still an unused opening deal: move the pointer forward and return it.
    if (cursor < queue.length) {
      openQueueCursorBySymbol.set(out.symbol, cursor + 1);
      return queue[cursor];
    }

    // All opening deals of this symbol were already used: no match.
    return undefined;
  };

  // The rebuilt closed-trade rows.
  const synthesized: ClosedPosition[] = [];

  // Sort closes chronologically so the FIFO fallback pairs the earliest open
  // with the earliest close deterministically.
  for (const deal of entryOutDeals) {
    // Find the opening deal for this close (may be missing).
    const open = resolveOpenDeal(deal);

    // The trade's side. With an opening deal, the side is the same as that deal. Without one, it
    // is the opposite of the closing deal (a buy trade is closed by a sell).
    // The entry_in deal's action determines the position direction:
    //   entry_in deal_buy  → position is BUY
    //   entry_in deal_sell → position is SELL
    // If we don't have the matching entry_in (history truncated, etc.)
    // we infer the inverse from the entry_out deal: closing a BUY is
    // a deal_sell, closing a SELL is a deal_buy.
    const side: 'buy' | 'sell' = open
      ? (open.action === 'deal_sell' ? 'sell' : 'buy')
      : (deal.action === 'deal_sell' ? 'buy' : 'sell');

    // The row's ticket number: the position number from the close, else from the open, else the
    // closing deal's own ticket.
    // Prefer a real position_ticket for the synthetic record so it dedupes
    // against authoritative history records; fall back to the close deal's own
    // unique ticket when the backend supplies no position id.
    const ticket = hasUsablePositionTicket(deal)
      ? deal.position_ticket
      : (open && hasUsablePositionTicket(open) ? open.position_ticket : deal.ticket);

    // For netting `entry_inout` reversals, `volume_closed` is the closed portion of the prior
    // position and `price_position` is the prior position's open price.
    const closedVolume =
      deal.entry === 'entry_inout' &&
      typeof deal.volume_closed === 'number' &&
      Number.isFinite(deal.volume_closed) &&
      deal.volume_closed > 0
        ? deal.volume_closed
        : deal.volume;
    const openPrice =
      typeof deal.price_position === 'number' && Number.isFinite(deal.price_position) && deal.price_position > 0
        ? deal.price_position
        : (open?.price ?? 0);

    // Include entry_in commission and fee proportionally when the backend records entry
    // charges on the opening deal instead of duplicating them on close, and normalize
    // raw positive gateway deal fees (`+fee`) to MT5 negative debit sign (`-fee`).
    const openCommissionShare =
      open && typeof open.commission === 'number' && Number.isFinite(open.commission) && open.commission !== 0
        ? (open.volume > 0 ? open.commission * Math.min(1, closedVolume / open.volume) : open.commission)
        : 0;
    const combinedCommission = deal.commission + openCommissionShare;
    const openFeeDebit =
      open && typeof open.fee === 'number' && Number.isFinite(open.fee) && open.fee !== 0
        ? normalizeDealFeeDebit(
            open.volume > 0 ? open.fee * Math.min(1, closedVolume / open.volume) : open.fee,
          )
        : 0;
    const combinedFee = normalizeDealFeeDebit(deal.fee) + openFeeDebit;

    // Build the closed-trade row. Open price and open time come from the opening deal; close
    // price, profit, swap, commission and fee come from the closing deal. If there is no opening
    // deal, the open price is 0 and the open time is the close time.
    // `fee` is propagated even though it is not in ClosedPosition's type —
    // resolveClosedPositionNetProfit() on the screen reads it via duck-typing,
    // so dropping it would understate Net P/L by the broker fee component.
    synthesized.push({
      ticket,
      account_login: deal.account_login,
      symbol: deal.symbol,
      side,
      volume: closedVolume,
      price_open: openPrice,
      price_close: deal.price,
      profit: deal.profit,
      swap: deal.swap,
      commission: combinedCommission,
      fee: combinedFee,

      // An empty or space-only comment is stored as "no comment".
      comment: deal.comment?.trim() || undefined,
      time_create: open?.time ?? deal.time,
      time_update: deal.time,
      time_close: deal.time,
    } as ClosedPosition);
  }

  return synthesized;
}

// Converts a time in seconds, milliseconds, microseconds or nanoseconds into whole seconds.
// Returns null for missing, zero or negative values. The unit is guessed from the size.
/**
 * Normalises any positive Unix-style timestamp (seconds, milliseconds, or
 * microseconds) down to whole seconds. Backends sometimes return time_close
 * in ms while deals.time is in seconds — without this normalisation the
 * dedupe key would miss collisions and we'd double-count the same close.
 */
function normalizeTimestampToSeconds(value: unknown): number | null {
  // Accept numbers and numbers written as text.
  const num = typeof value === 'number' ? value : Number(value);

  // Not a real, positive time: treat it as "no time".
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num > 4.2e16) return Math.floor(num / 1_000_000_000); // nanoseconds
  if (num > 4.2e13) return Math.floor(num / 1_000_000);     // microseconds
  if (num > 4.2e10) return Math.floor(num / 1_000);          // milliseconds

  return Math.floor(num);                                    // seconds
}

// Makes a "same trade" key from the ticket number and the close time in seconds. Two rows with the
// same key are treated as the same close.
/**
 * Builds a stable dedup key combining the position ticket with the close
 * time normalised to whole seconds. Partial closes on the same position
 * produce separate keys, which matches what the dedicated history endpoint
 * returns. Unit normalisation prevents ms-vs-seconds mismatches between
 * the two sources from leaking through as duplicate rows.
 */
function closedPositionDedupKey(record: ClosedPosition): string {
  const source = record as unknown as Record<string, unknown>;
  const ticket = record.ticket ?? '';
  const closeDeal = source.close_deal ?? source.closeDeal ?? '';
  const rawCloseTime = record.time_close ?? record.time_update ?? '';

  // Use seconds when the time can be read; otherwise keep the raw value so the key is still
  // unique. Include close_deal when present so two same-second partial closes never collide.
  const closeTime = normalizeTimestampToSeconds(rawCloseTime) ?? rawCloseTime;

  return closeDeal ? `${ticket}|${closeTime}|${closeDeal}` : `${ticket}|${closeTime}`;
}

// Joins the server's closed-history rows with the rows rebuilt from deals, without duplicates.
// When both lists hold the same close, the server's row is kept; rebuilt rows only fill gaps.
/**
 * Merges authoritative closed-history records with one or more secondary sources
 * (deals-derived records, optimistic recently-closed records) in a single O(N + M)
 * index pass without double-nested map rebuilds. Earlier sources win on collisions.
 */
export function mergeClosedPositionSources(
  historyRecords: ClosedPosition[],
  derivedRecords: ClosedPosition[],
  ...extraSecondarySources: ClosedPosition[][]
): ClosedPosition[] {
  const hasExtraSecondary = extraSecondarySources.some((list) => list.length > 0);
  if (historyRecords.length === 0 && derivedRecords.length === 0 && !hasExtraSecondary) {
    return [];
  }

  type PoolEntry = {
    index: number;
    dedupKey: string;
    execKey: string | undefined;
    openKey: string | undefined;
    consumedPass: number;
  };

  // Pre-index history rows into hash maps so merging 5,000+ server rows with
  // 5,000+ derived rows runs in O(N + M) instead of O(N * M) linear scans,
  // while preserving exact earliest-index 1-to-1 consumption priority across passes.
  const byDedupKey = new Map<string, PoolEntry[]>();
  const byExecKey = new Map<string, PoolEntry[]>();
  const byOpenKey = new Map<string, PoolEntry[]>();
  const acceptedTicketKeys = new Set<string>();

  const pushToBucket = (map: Map<string, PoolEntry[]>, key: string | undefined, entry: PoolEntry) => {
    if (!key) return;
    let bucket = map.get(key);
    if (!bucket) {
      bucket = [];
      map.set(key, bucket);
    }
    bucket.push(entry);
  };

  let nextPoolIndex = 0;
  const indexIntoPool = (_record: ClosedPosition, dedupKey: string, execKey: string | undefined, openKey: string | undefined) => {
    const entry: PoolEntry = {
      index: nextPoolIndex++,
      dedupKey,
      execKey,
      openKey,
      consumedPass: 0,
    };
    acceptedTicketKeys.add(dedupKey);
    pushToBucket(byDedupKey, dedupKey, entry);
    pushToBucket(byExecKey, execKey, entry);
    pushToBucket(byOpenKey, openKey, entry);
  };

  const historyDedupKeys = new Array<string>(historyRecords.length);
  for (let i = 0; i < historyRecords.length; i += 1) {
    const record = historyRecords[i];
    const execKey = closedPositionPrimaryExecutionKey(record);
    const openKey = closedPositionPrimaryOpeningKey(record);
    const dedupKey = closedPositionDedupKey(record);
    historyDedupKeys[i] = dedupKey;
    indexIntoPool(record, dedupKey, execKey, openKey);
  }

  const findEarliestUnconsumed = (
    bucket: PoolEntry[] | undefined,
    currentBest: PoolEntry | null,
    passId: number,
  ): PoolEntry | null => {
    if (!bucket) return currentBest;
    for (let i = 0; i < bucket.length; i += 1) {
      const candidate = bucket[i];
      if (candidate.consumedPass !== passId) {
        if (!currentBest || candidate.index < currentBest.index) {
          return candidate;
        }
        return currentBest;
      }
    }
    return currentBest;
  };

  // The merged result, one row per key.
  const byKey = new Map<string, ClosedPosition>();
  const secondarySources = hasExtraSecondary ? [derivedRecords, ...extraSecondarySources] : [derivedRecords];

  for (let s = 0; s < secondarySources.length; s += 1) {
    const records = secondarySources[s];
    if (records.length === 0) continue;
    const passId = s + 1;
    const hasLaterSource = s < secondarySources.length - 1;
    const newlyAccepted: Array<{
      record: ClosedPosition;
      dedupKey: string;
      execKey: string | undefined;
      openKey: string | undefined;
    }> = [];

    for (let r = 0; r < records.length; r += 1) {
      const record = records[r];
      const dedupKey = closedPositionDedupKey(record);
      const execKeys = closedPositionExecutionKeys(record);
      const openKeys = closedPositionOpeningKeys(record);

      // Pick the earliest unconsumed higher-priority row matching by ticket, close execution, or opening execution.
      let matchedEntry = findEarliestUnconsumed(byDedupKey.get(dedupKey), null, passId);
      for (let i = 0; i < execKeys.length; i += 1) {
        matchedEntry = findEarliestUnconsumed(byExecKey.get(execKeys[i]), matchedEntry, passId);
      }
      for (let i = 0; i < openKeys.length; i += 1) {
        matchedEntry = findEarliestUnconsumed(byOpenKey.get(openKeys[i]), matchedEntry, passId);
      }

      if (matchedEntry) {
        matchedEntry.consumedPass = passId;
      }

      if (acceptedTicketKeys.has(dedupKey) || matchedEntry) continue;

      byKey.set(dedupKey, record);
      if (hasLaterSource) {
        newlyAccepted.push({
          record,
          dedupKey,
          execKey: execKeys[0],
          openKey: openKeys[0],
        });
      }
    }

    if (hasLaterSource && newlyAccepted.length > 0) {
      for (let i = 0; i < newlyAccepted.length; i += 1) {
        const item = newlyAccepted[i];
        indexIntoPool(item.record, item.dedupKey, item.execKey, item.openKey);
      }
    }
  }

  // Finally add every server row. A server row with the same key replaces a rebuilt one.
  for (let i = 0; i < historyRecords.length; i += 1) {
    byKey.set(historyDedupKeys[i], historyRecords[i]);
  }

  return Array.from(byKey.values());
}

// Primary exact-second execution key without allocating the +/-1s array (used when indexing pool rows).
function closedPositionPrimaryExecutionKey(record: ClosedPosition): string | undefined {
  const source = record as unknown as Record<string, unknown>;
  const symbol = typeof record.symbol === 'string' ? record.symbol.trim().toUpperCase() : '';
  const volume = Number(record.volume);
  const closeSeconds = normalizeTimestampToSeconds(source.time_close ?? source.time_update);
  if (!symbol || !Number.isFinite(volume) || volume <= 0 || closeSeconds === null) {
    return undefined;
  }
  return `${symbol}|${volume.toFixed(8)}|${closeSeconds}`;
}

// Builds "close execution" keys: symbol + volume (lot size) + close second. It returns three keys
// (the exact second, one second before and one after) so a small rounding difference between the
// two server lists still counts as the same close.
/**
 * Execution identity keys for a close: the exact second first, then the
 * second before/after so a 1 s rounding difference still collides.
 */
function closedPositionExecutionKeys(record: ClosedPosition): string[] {
  // Read the record as a plain object so time fields of any type can be read.
  const source = record as unknown as Record<string, unknown>;
  const symbol = typeof record.symbol === 'string' ? record.symbol.trim().toUpperCase() : '';
  const volume = Number(record.volume);
  const closeSeconds = normalizeTimestampToSeconds(
    source.time_close ?? source.time_update,
  );

  // Missing symbol, size or close time: no reliable key, so return none.
  if (!symbol || !Number.isFinite(volume) || volume <= 0 || closeSeconds === null) {
    return [];
  }

  // Write the volume with a fixed number of decimals so 0.1 and 0.10000000 give the same key.
  const prefix = `${symbol}|${volume.toFixed(8)}|`;

  return [`${prefix}${closeSeconds}`, `${prefix}${closeSeconds - 1}`, `${prefix}${closeSeconds + 1}`];
}

// Primary exact-second opening key without allocating the +/-1s array (used when indexing pool rows).
function closedPositionPrimaryOpeningKey(record: ClosedPosition): string | undefined {
  const source = record as unknown as Record<string, unknown>;
  const symbol = typeof record.symbol === 'string' ? record.symbol.trim().toUpperCase() : '';
  const side = record.side === 'buy' || record.side === 'sell' ? record.side : '';
  const volume = Number(record.volume);
  const openPrice = Number(source.price_open);
  const openSeconds = normalizeTimestampToSeconds(source.time_create);
  if (
    !symbol ||
    !side ||
    !Number.isFinite(volume) ||
    volume <= 0 ||
    !Number.isFinite(openPrice) ||
    openPrice <= 0 ||
    openSeconds === null
  ) {
    return undefined;
  }
  return `open:${symbol}|${side}|${volume.toFixed(8)}|${openPrice.toFixed(8)}|${openSeconds}`;
}

// Builds "opening" keys: symbol + side + volume + open price + open second (also with one second
// before and after). This lets a close that the app showed right away (before the server confirmed
// it) match the real server row later.
/**
 * Opening identity keys for a closed position so optimistic session-retained
 * closes reconcile cleanly once broker deal/history rows arrive with server
 * close timestamps.
 */
function closedPositionOpeningKeys(record: ClosedPosition): string[] {
  const source = record as unknown as Record<string, unknown>;
  const symbol = typeof record.symbol === 'string' ? record.symbol.trim().toUpperCase() : '';
  const side = record.side === 'buy' || record.side === 'sell' ? record.side : '';
  const volume = Number(record.volume);
  const openPrice = Number(source.price_open);
  const openSeconds = normalizeTimestampToSeconds(source.time_create);

  // Any missing or invalid part means the key would not be reliable: return no keys.
  if (
    !symbol ||
    !side ||
    !Number.isFinite(volume) ||
    volume <= 0 ||
    !Number.isFinite(openPrice) ||
    openPrice <= 0 ||
    openSeconds === null
  ) {
    return [];
  }

  // Fixed decimals for volume and price, so equal numbers always give the same text.
  const prefix = `open:${symbol}|${side}|${volume.toFixed(8)}|${openPrice.toFixed(8)}|`;

  return [`${prefix}${openSeconds}`, `${prefix}${openSeconds - 1}`, `${prefix}${openSeconds + 1}`];
}

/**
 * A closed-trade row built by grouping all deals of one position. It adds friendlier field names
 * (position id, open/close price and time) and the total fee and net profit (profit + commission +
 * swap + fee).
 */
export interface CollapsedClosedPosition extends ClosedPosition {
  positionId: string;
  openPrice: number;
  closePrice: number;
  openTime: number;
  closeTime: number;
  fee: number;
  netProfit: number;
}

// True when a deal opened a position. Servers send this in several forms ("entry_in", "in", "0" or
// the number 0), so all of them are accepted.
const isEntryInDeal = (deal: any): boolean => {
  const entry = String(deal?.entry ?? '')
    .trim()
    .toLowerCase();

  if (entry === 'entry_in' || entry === 'in' || entry === '0' || deal?.entry === 0) {
    return true;
  }

  return false;
};

// True when a deal closed a position (fully, by reversing, or by an opposite position). Again
// every text and number form the servers use is accepted.
const isEntryOutDeal = (deal: any): boolean => {
  const entry = String(deal?.entry ?? '')
    .trim()
    .toLowerCase();

  return (
    entry === 'entry_out' ||
    entry === 'entry_inout' ||
    entry === 'entry_out_by' ||
    entry === 'out' ||
    entry === 'inout' ||
    entry === 'out_by' ||
    entry === '1' ||
    entry === '2' ||
    entry === '3' ||
    deal?.entry === 1 ||
    deal?.entry === 2 ||
    deal?.entry === 3
  );
};

// Finds the id that ties a deal to its position. Different servers use different field names, so
// they are tried in order. Returns null when there is no usable id.
const resolveDealPositionGroupId = (deal: any): string | null => {
  const raw =
    deal?.position_id ??
    deal?.positionId ??
    deal?.position ??
    deal?.position_ticket ??
    deal?.order;

  // No id field at all.
  if (raw === null || raw === undefined) return null;
  const num = Number(raw);

  // An id of 0 or below means "no position" on these servers.
  if (Number.isFinite(num) && num <= 0) return null;

  // Use the id as text so number and text ids work the same way.
  const text = String(raw).trim();

  return text ? text : null;
};

// True when a deal was a sell. Accepts "deal_sell", "sell", "1" or the number 1.
const isSellAction = (action: unknown): boolean => {
  const raw = String(action ?? '')
    .trim()
    .toLowerCase();

  return raw === 'deal_sell' || raw === 'sell' || raw === '1' || action === 1;
};

/**
 * Groups all deals of each position into one closed-trade row. Open price and close price are
 * volume-weighted averages (a bigger part counts more). Profit, commission, swap and fee are added
 * up over every deal of the position. Positions that were never closed are left out.
 */
export function collapseDealHistory(deals: readonly any[] | null | undefined): CollapsedClosedPosition[] {
  // No deals: nothing to show.
  if (!Array.isArray(deals) || deals.length === 0) {
    return [];
  }

  // Keep only real trading deals: they must have a size above 0, a symbol, and be an opening or
  // closing deal. Balance deposits and similar entries are dropped here. The result is a new list,
  // so sorting it does not change the caller's list.
  const tradingDeals = deals
    .filter((d) => {
      if (!d || typeof d !== 'object') return false;
      if (d.canceled === true || d.cancelled === true) return false;
      const vol = readBackendNumber(d.volume ?? d.volume_lots ?? d.quantity);
      if (vol === undefined || vol <= 0) return false;
      const sym = String(d.symbol ?? '').trim();
      if (!sym) return false;

      return isEntryInDeal(d) || isEntryOutDeal(d);
    })
    .slice()

    // Oldest deal first. Some servers name the time field differently, so both names are tried.
    .sort(
      (a, b) =>
        (readBackendNumber(a.time ?? a.timestamp) ?? 0) -
        (readBackendNumber(b.time ?? b.timestamp) ?? 0),
    );

  // All deals of one position: its id, symbol, account number, opening deals and closing deals.
  type PositionGroup = {
    positionId: string;
    symbol: string;
    accountLogin: number;
    entries: any[];
    exits: any[];
  };

  // Groups for deals that have a position id, found by "symbol|id".
  const groupsByKey = new Map<string, PositionGroup>();

  // For deals without a position id: a queue of opening deals per symbol plus a cursor index
  // (O(1) advance instead of O(n) Array.shift).
  const fifoOpenQueueBySymbol = new Map<string, any[]>();
  const fifoOpenCursorBySymbol = new Map<string, number>();
  const fifoGroups: PositionGroup[] = [];

  // Put every deal into a group, oldest first.
  for (const deal of tradingDeals) {
    const symbol = String(deal.symbol ?? '').trim();
    const posId = resolveDealPositionGroupId(deal);

    // The deal has a position id: add it to that position's group (create the group if new).
    if (posId !== null) {
      const groupKey = `${symbol}|${posId}`;
      let group = groupsByKey.get(groupKey);

      // First deal seen for this position: create its empty group. A deal with no number for the
      // account counts as account 0.
      if (!group) {
        group = {
          positionId: posId,
          symbol,
          accountLogin: readBackendNumber(deal.account_login ?? deal.login) ?? 0,
          entries: [],
          exits: [],
        };

        groupsByKey.set(groupKey, group);
      }

      // Opening deals go to the entries list, closing deals to the exits list.
      if (isEntryInDeal(deal)) {
        group.entries.push(deal);
      } else if (isEntryOutDeal(deal)) {
        group.exits.push(deal);
      }

    // No position id: pair by symbol and time order instead.
    } else {
      // An opening deal waits in its symbol's queue until a close arrives.
      if (isEntryInDeal(deal)) {
        const q = fifoOpenQueueBySymbol.get(symbol);
        if (q) q.push(deal);
        else fifoOpenQueueBySymbol.set(symbol, [deal]);

      // A closing deal takes the oldest waiting open of the same symbol (if any) and becomes its
      // own group.
      } else if (isEntryOutDeal(deal)) {
        const q = fifoOpenQueueBySymbol.get(symbol);
        const cursor = fifoOpenCursorBySymbol.get(symbol) ?? 0;
        let matchedOpen: any;
        if (q && cursor < q.length) {
          matchedOpen = q[cursor];
          fifoOpenCursorBySymbol.set(symbol, cursor + 1);
        }

        // Pick an id for this group: the close's ticket or id, else the open's ticket, else a
        // running number so every group still has an id.
        const fallbackId = String(
          deal.ticket ?? deal.deal ?? deal.id ?? matchedOpen?.ticket ?? fifoGroups.length + 1,
        );

        fifoGroups.push({
          positionId: fallbackId,
          symbol,
          accountLogin: readBackendNumber(deal.account_login ?? deal.login) ?? 0,
          entries: matchedOpen ? [matchedOpen] : [],
          exits: [deal],
        });
      }
    }
  }

  // All groups from both pairing methods.
  const allGroups = [...groupsByKey.values(), ...fifoGroups];
  const collapsed: CollapsedClosedPosition[] = [];

  for (const group of allGroups) {
    // The position was opened but not closed yet: it is not history, so skip it.
    if (group.exits.length === 0) {
      continue;
    }

    // Running totals for this position: sizes and size-times-price (for the average prices) and
    // the money amounts.
    let entryVolSum = 0;
    let entryWeightedPriceSum = 0;
    let exitVolSum = 0;
    let exitWeightedPriceSum = 0;
    let profitSum = 0;
    let commissionSum = 0;
    let swapSum = 0;
    let feeSum = 0;

    // Add up every opening deal. Field names differ between servers, so several are tried.
    for (const entry of group.entries) {
      const vol = readBackendNumber(entry.volume ?? entry.volume_lots ?? entry.quantity) ?? 0;
      const price = readBackendNumber(entry.price ?? entry.open_price ?? entry.openPrice) ?? 0;

      // Only deals with a real size and price count toward the average open price.
      if (vol > 0 && price > 0) {
        entryVolSum += vol;
        entryWeightedPriceSum += price * vol;
      }

      // Money amounts are always added; a missing amount counts as 0.
      profitSum += readBackendNumber(entry.profit) ?? 0;
      commissionSum += readBackendNumber(entry.commission) ?? 0;
      swapSum += readBackendNumber(entry.swap ?? entry.storage) ?? 0;
      feeSum += normalizeDealFeeDebit(readBackendNumber(entry.fee) ?? 0);
    }

    // Add up every closing deal in the same way, for the average close price.
    for (const exit of group.exits) {
      const closedVol = readBackendNumber(exit.volume_closed ?? exit.volumeClosed);
      const vol = (closedVol !== undefined && closedVol > 0
        ? closedVol
        : readBackendNumber(exit.volume ?? exit.volume_lots ?? exit.quantity)) ?? 0;
      const price = readBackendNumber(exit.price ?? exit.close_price ?? exit.closePrice) ?? 0;
      if (vol > 0 && price > 0) {
        exitVolSum += vol;
        exitWeightedPriceSum += price * vol;
      }

      if (entryVolSum === 0) {
        const positionPrice = readBackendNumber(exit.price_position ?? exit.pricePosition);
        if (positionPrice !== undefined && positionPrice > 0 && vol > 0) {
          entryVolSum += vol;
          entryWeightedPriceSum += positionPrice * vol;
        }
      }

      profitSum += readBackendNumber(exit.profit) ?? 0;
      commissionSum += readBackendNumber(exit.commission) ?? 0;
      swapSum += readBackendNumber(exit.swap ?? exit.storage) ?? 0;
      feeSum += normalizeDealFeeDebit(readBackendNumber(exit.fee) ?? 0);
    }

    // Average prices, weighted by size. 0 means "unknown".
    const openPrice = entryVolSum > 0 ? entryWeightedPriceSum / entryVolSum : 0;
    const closePrice = exitVolSum > 0 ? exitWeightedPriceSum / exitVolSum : 0;

    // The row's size is the closed size; if that is unknown, the opened size.
    const volume = exitVolSum > 0 ? exitVolSum : entryVolSum;

    const firstEntry = group.entries[0];
    const firstExit = group.exits[0];
    const lastExit = group.exits[group.exits.length - 1];

    // The trade's side comes from the first opening deal. Without one, it is the opposite of the
    // first closing deal (a buy trade is closed by a sell).
    const side: 'buy' | 'sell' = firstEntry
      ? isSellAction(firstEntry.action ?? firstEntry.type)
        ? 'sell'
        : 'buy'
      : isSellAction(firstExit.action ?? firstExit.type)
        ? 'buy'
        : 'sell';

    // Open time: the first opening deal's time, else the first close's time, else 0.
    const openTime =
      readBackendNumber(firstEntry?.time ?? firstEntry?.timestamp) ??
      readBackendNumber(firstExit?.time ?? firstExit?.timestamp) ??
      0;

    // Close time: the last closing deal's time (the moment the position was fully closed).
    const closeTime =
      readBackendNumber(lastExit?.time ?? lastExit?.timestamp) ?? openTime;

    // The ticket is the position id as a number; 0 when the id is not a positive number.
    const numericTicket = Number(group.positionId);
    const ticket = Number.isFinite(numericTicket) && numericTicket > 0 ? numericTicket : 0;

    // Build the final row. Prices and times are stored twice, under the old server field names and
    // the newer friendly names, so every screen can read them.
    collapsed.push({
      ticket,
      positionId: group.positionId,
      account_login: group.accountLogin,
      symbol: group.symbol,
      side,
      volume,
      openPrice,
      closePrice,
      price_open: openPrice,
      price_close: closePrice,
      profit: profitSum,
      swap: swapSum,
      commission: commissionSum,
      fee: feeSum,

      // Net P/L (profit/loss) = profit + commission + swap + fee. Costs are sent as negative
      // numbers, so adding them lowers the result.
      netProfit: profitSum + commissionSum + swapSum + feeSum,
      time_create: openTime,
      time_update: closeTime,
      time_close: closeTime,
      openTime,
      closeTime,

      // Use the last close's comment, else the first open's comment; empty means none.
      comment: String(lastExit?.comment ?? firstEntry?.comment ?? '').trim() || undefined,
    });
  }

  return collapsed;
}

/**
 * Chooses where closed trades come from: grouped deals when any deals exist, otherwise a copy of
 * the server's closed-positions list (or an empty list).
 */
export function resolveClosedPositionsHistory(
  dealHistory: readonly any[] | null | undefined,
  fallbackPositionsHistory: readonly ClosedPosition[] | null | undefined,
): ClosedPosition[] {
  // Deals are available: they are the most complete source, so group them.
  if (Array.isArray(dealHistory) && dealHistory.length > 0) {
    return collapseDealHistory(dealHistory);
  }

  return Array.isArray(fallbackPositionsHistory) ? [...fallbackPositionsHistory] : [];
}
