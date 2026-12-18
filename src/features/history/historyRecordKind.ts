// =============================================================================
// FILE: historyRecordKind.ts
//
// What this file does:
// Decides whether one history row is an order, a closed position, or a deal, then keeps only the
// kind the user picked (Orders, Positions, Deals, or Deals & Orders).
//
// Why: some history responses put more than one kind of record in the same list. A closed trade
// (a position) must not stay on the Orders list, and an order must not stay on Positions or Deals.
// =============================================================================

// The three kinds of history row the History screen can draw.
export type HistoryRecordKind = 'order' | 'closed-position' | 'deal';

// The History tabs. "Deals & Orders" is the only one that shows two kinds.
export type HistoryRecordTab = 'Positions' | 'Orders' | 'Deals' | 'Deals & Orders';

// A server row whose field names are not known yet.
type UnknownRecord = Record<string, unknown>;

// Order types. "market", "limit" and "stop" (and the six pending names) are orders.
// A bare "buy" or "sell" is a position side, not an order type.
const ORDER_TYPE_PATTERN =
  /^(?:market|limit|stop|stop_limit|buy_limit|sell_limit|buy_stop|sell_stop|buy_stop_limit|sell_stop_limit|pending)$/;

// MT5 numeric order types 2–7 are the pending kinds. 0 and 1 are buy/sell and are not enough
// on their own to call a row an order.
const PENDING_ORDER_TYPE_NUMBERS = new Set(['2', '3', '4', '5', '6', '7']);

// Reads a field as lower-case text. Numbers become their digits. Anything else is empty.
function recordText(value: unknown): string {
  if (typeof value === 'string') return value.trim().toLowerCase();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

// True when the value is a real price above zero (a missing or zero close price does not count).
function isPositivePrice(value: unknown): boolean {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(numeric) && numeric > 0;
}

// True when this row is one executed buy or sell (a deal), including balance deals.
function isDealRecord(row: UnknownRecord): boolean {
  const rawEntry = row.entry;
  if (
    rawEntry === 'entry_in' ||
    rawEntry === 'entry_out' ||
    rawEntry === 'entry_inout' ||
    rawEntry === 'in' ||
    rawEntry === 'out' ||
    rawEntry === 'inout'
  ) {
    return true;
  }

  const rawAction = row.action;
  if (typeof rawAction === 'string' && rawAction.startsWith('deal_')) {
    return true;
  }

  if (rawEntry !== undefined && rawEntry !== null) {
    const entry = recordText(rawEntry);
    if (
      entry === 'entry_in' ||
      entry === 'entry_out' ||
      entry === 'entry_inout' ||
      entry === 'in' ||
      entry === 'out' ||
      entry === 'inout'
    ) {
      return true;
    }
  }

  if (rawAction !== undefined && rawAction !== null) {
    return recordText(rawAction).startsWith('deal_');
  }

  return false;
}

// Per-fallback WeakMaps so immutable DTOs are classified once across tab switches and remaps.
const classificationCacheByFallback: Record<HistoryRecordKind, WeakMap<object, HistoryRecordKind>> = {
  order: new WeakMap(),
  'closed-position': new WeakMap(),
  deal: new WeakMap(),
};

// The close price under any of the names the servers use.
function closePrice(row: UnknownRecord): unknown {
  return row.price_close ?? row.priceClose ?? row.close_price ?? row.closePrice;
}

/**
 * Says what kind of history record this server row is.
 *
 * `fallback` is the list it was loaded from, used only when the row itself does not say.
 * A deal (it has an entry or a deal action) is always a deal.
 * A limit or stop order is always an order. A market order with a close price is a closed position.
 * Any other row with a close price, or a buy/sell row marked closed, is a closed position.
 */
export function classifyHistoryRecord(record: object, fallback: HistoryRecordKind): HistoryRecordKind {
  const cache = classificationCacheByFallback[fallback];
  const cached = cache.get(record);
  if (cached !== undefined) return cached;

  const row = record as UnknownRecord;
  let result: HistoryRecordKind;

  if (isDealRecord(row)) {
    result = 'deal';
  } else {
    const type = recordText(row.type);
    const status = recordText(row.status);
    const hasClosePrice = isPositivePrice(closePrice(row));
    const hasCloseTime = row.time_close != null || row.timeClose != null || row.close_time != null || row.closeTime != null;
    const normalizedType = type ? type.replace(/[\s-]+/g, '_') : '';
    const matchesOrderType = normalizedType !== '' && (
      ORDER_TYPE_PATTERN.test(normalizedType) || PENDING_ORDER_TYPE_NUMBERS.has(normalizedType)
    );
    const isPendingOrder = matchesOrderType && normalizedType !== 'market' && normalizedType !== 'pending';

    // Limit and stop orders stay orders. A market row that also has a close price is the closed
    // trade (a position), not the order instruction.
    if (isPendingOrder) {
      result = 'order';
    } else if (matchesOrderType && !(hasClosePrice && (row.profit != null || status === 'closed' || hasCloseTime))) {
      result = 'order';
    } else if (hasClosePrice || hasCloseTime) {
      // Closed trades carry a close price or a close time. Plain orders do not.
      result = 'closed-position';
    } else {
      const side = recordText(row.side);
      const typeIsSide = type === 'buy' || type === 'sell' || type === '0' || type === '1';

      // A buy/sell row marked closed, with no order type, is a position.
      if (
        (side === 'buy' || side === 'sell' || typeIsSide) &&
        (status === 'closed' || status === 'position')
      ) {
        result = 'closed-position';
      } else {
        result = fallback;
      }
    }
  }

  cache.set(record, result);
  return result;
}

/**
 * True when a classified record kind belongs on `tab`.
 * Used both to filter mapped rows and to skip mapping records for inactive tabs.
 */
export function recordKindMatchesHistoryTab(
  tab: HistoryRecordTab,
  kind: HistoryRecordKind | undefined,
): boolean {
  if (tab === 'Orders') return kind === 'order';
  if (tab === 'Positions') return kind === 'closed-position';
  if (tab === 'Deals') return kind === 'deal';
  return kind === 'order' || kind === 'deal';
}

/**
 * Keeps only the rows that belong on the chosen History tab.
 * Orders, Positions and Deals each show one kind. "Deals & Orders" shows those two and no positions.
 */
export function selectHistoryRowsForTab<Row extends { recordKind?: HistoryRecordKind }>(
  tab: HistoryRecordTab,
  rows: readonly Row[],
): Row[] {
  return rows.filter((row) => recordKindMatchesHistoryTab(tab, row.recordKind));
}
