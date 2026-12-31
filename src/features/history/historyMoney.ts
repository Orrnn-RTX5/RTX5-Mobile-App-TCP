// =============================================================================
// FILE: historyMoney.ts
//
// What this file does:
// Money maths for the History screens: it adds up profit, swap, commission and fee of closed
// trades and finds deposits, withdrawals and credit, so the summary at the top of History and the
// Net Profit/Loss screen can show totals.
//
// Trading words used here: a deal is one executed buy or sell; a closed position is a finished
// trade; P/L means profit/loss; swap is the overnight fee or credit for keeping a trade open;
// commission and fee are what the broker charges. Costs arrive as negative numbers.
//
// Main pieces, in order:
// 1. Small readers that pick a number or text from server records with changing field names.
// 2. resolveClosedPositionNetProfit: net P/L of one closed trade (including commission & fee).
// 3. resolveClosedPositionDisplayProfit & resolveDealDisplayProfit: trade P/L shown on
//    individual History rows (`profit + swap`, excluding commission & fee shown separately).
// 4. resolveDealBalanceOperation: tells whether a deal row is a deposit/withdrawal instead of a
//    trade.
// 5. calculateHistoryMoneySummary: totals for the History summary (older way).
// 6. calculateHistoryFinancialSummary: totals from deals and balance operations (newer way).
// 7. filterHistoryByPeriodAndSymbol: keeps only records inside a date range and for one symbol.
// 8. formatHistoryBalanceMetric: the account balance as display text.
//
// Used by: the History screen and the Net Profit/Loss screen.
// =============================================================================

// Types for deals, closed trades and balance operations, plus shared helpers that read numbers
// from server data, format money with the account's decimals and read account values (balance
// etc.).
import type { Deal } from '../../api/deals';
import type { ClosedPosition } from '../../api/positions';
import {
  normalizeBalanceLedgerOperation,
  type BalanceLedgerOperation,
} from '../../api/transactions';
import {
  formatAccountAmount,
  METRIC_UNAVAILABLE,
  readBackendNumber,
  resolveAccountCurrencyDigits,
} from '../../utils/accountCurrency';
import { resolveTradeAccountMetrics } from '../../utils/accountMetrics';

// A plain object read from the server, with any fields.
type JsonRecord = Record<string, unknown>;

// Field names the servers have used for each money value. They are tried in this order and the
// first one that holds a real number wins.
const NET_PROFIT_KEYS = ['netPnl', 'net_pnl', 'net_profit'];
const PROFIT_KEYS = ['profit', 'pnl', 'pl', 'close_profit', 'closed_profit'];
const SWAP_KEYS = ['swap', 'swaps'];
const COMMISSION_KEYS = ['commission', 'commissions'];
const FEE_KEYS = ['fee', 'fees'];

// Text fields that may say what kind of row this is (for example "deposit" or "deal_balance").
const BALANCE_OPERATION_TEXT_KEYS = [
  'action',
  'entry',
  'type',
  'deal_type',
  'dealType',
  'operation',
  'category',
  'reason',
];

// Fields that may hold the amount of a deposit or withdrawal.
const BALANCE_OPERATION_AMOUNT_KEYS = [
  'amount',
  'balance_change',
  'balanceChange',
  'change',
  'profit',
  'value',
  'money',
];

// Words that mark a row as money moving in or out of the account (not a trade).
const BALANCE_OPERATION_PATTERN = /\b(balance|deposit|withdraw|withdrawal|fund|funding|cash)\b/;

// Words that mark money going out of the account.
const WITHDRAWAL_PATTERN = /\b(withdraw|withdrawal)\b/;

/**
 * Totals for the History summary: swap, commission and net P/L of closed trades, and the deposit.
 * "depositSource" tells how the deposit was found: from real deposit rows, or estimated as balance
 * minus closed P/L when the server sent no deposit rows.
 */
export type HistoryMoneySummary = {
  closedSwap: number;
  closedCommission: number;
  totalClosedPnl: number;
  deposit: number;
  depositSource: 'balance-operations' | 'balance-minus-closed-pnl';
};

/**
 * A deal row that moved money in or out of the account. Withdrawals have a negative amount.
 */
export type DealBalanceOperation = {
  amount: number;
  kind: 'deposit' | 'withdrawal' | 'balance';
};

// True for a plain object (not null, not a list).
function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

// Reads a real number from a number or from text such as "12.5". Anything else gives undefined.
function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  // Text that is not empty: try to read it as a number.
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}

// Returns the first real number found under any of the given field names.
function pickFiniteNumber(source: JsonRecord, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = toFiniteNumber(source[key]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

// Joins the values of the given fields into one lower-case text, for word searches. Empty values
// are skipped without intermediate array allocations.
function pickText(source: JsonRecord, keys: string[]): string {
  let out = '';
  for (let i = 0; i < keys.length; i += 1) {
    const value = source[keys[i]];
    if (typeof value === 'string') {
      const trimmed = value.trim().toLowerCase();
      if (trimmed) out = out ? `${out} ${trimmed}` : trimmed;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      const str = String(value);
      out = out ? `${out} ${str}` : str;
    }
  }
  return out;
}

// Per-object verdict cache so mapping rows and computing money totals classify each deal once.
const dealBalanceOperationCache = new WeakMap<object, DealBalanceOperation | null>();

/**
 * Normalizes a deal/position broker `fee` into an MT5 signed debit (`<= 0`).
 *
 * Gateway `/account/deals`, `/deals/{login}`, and `OverlayRecentDeals` send raw
 * storage-sign positive `+fee` debits (`fee_mt5_sign_p09s2_test.go`), whereas
 * other payloads may already carry MT5 negative display sign (`-fee`). Coercing
 * positive fees to negative guarantees fees always subtract from realized P&L.
 */
export function normalizeDealFeeDebit(fee: number): number {
  if (!Number.isFinite(fee) || fee === 0) {
    return 0;
  }
  return fee > 0 ? -fee : fee;
}

// Reads net P/L, swap and commission for one closed trade.
function resolveClosedPositionMoney(position: ClosedPosition): {
  netProfit: number;
  swap: number;
  commission: number;
} {
  // Read the trade as a plain object so any field name can be tried.
  const source = position as unknown as JsonRecord;
  const netProfit = pickFiniteNumber(source, NET_PROFIT_KEYS);

  // The server already sent a net P/L: trust it and only read swap and commission next to it.
  if (netProfit !== undefined) {
    return {
      netProfit,
      swap: pickFiniteNumber(source, SWAP_KEYS) ?? 0,
      commission: pickFiniteNumber(source, COMMISSION_KEYS) ?? 0,
    };
  }

  // No net value from the server: read each part (missing parts count as 0) and add them below.
  const profit = pickFiniteNumber(source, PROFIT_KEYS) ?? 0;
  const swap = pickFiniteNumber(source, SWAP_KEYS) ?? 0;
  const commission = pickFiniteNumber(source, COMMISSION_KEYS) ?? 0;
  const fee = normalizeDealFeeDebit(pickFiniteNumber(source, FEE_KEYS) ?? 0);

  // Closed-trade net P/L is the broker profit plus all settled charges.
  // Swap, commission, and fee are real account costs, so include each once.
  return {
    netProfit: profit + swap + commission + fee,
    swap,
    commission,
  };
}

/**
 * Net P/L of one closed trade (profit plus swap, commission and fee).
 */
export function resolveClosedPositionNetProfit(position: ClosedPosition): number {
  return resolveClosedPositionMoney(position).netProfit;
}

/**
 * Trade P/L displayed on an individual History -> Positions row (`profit + swap`,
 * excluding commission and fee).
 *
 * Matches open-position P/L (`resolveLivePositionEquityPnl` across Trade Row,
 * Close Position Screen, Chart, Modify Position, and Bulk Close) as well as MT5
 * and WebTerminal History rows: commission is shown on its own summary line
 * (`Commission`) and included in account-level totals (`calculateClosedPositionsMoneyTotals`),
 * so closing a profitable trade never displays as a loss on the History row.
 */
export function resolveClosedPositionDisplayProfit(position: ClosedPosition): number {
  const source = position as unknown as JsonRecord;
  const profit = pickFiniteNumber(source, PROFIT_KEYS);
  const swap = pickFiniteNumber(source, SWAP_KEYS) ?? 0;

  if (profit !== undefined) {
    return profit + swap;
  }

  // Fallback when a legacy payload omits `profit` and sends only a net P/L field:
  // strip commission and fee so the row still reflects trade P/L (`profit + swap`).
  const netProfit = pickFiniteNumber(source, NET_PROFIT_KEYS);
  if (netProfit !== undefined) {
    const commission = pickFiniteNumber(source, COMMISSION_KEYS) ?? 0;
    const fee = normalizeDealFeeDebit(pickFiniteNumber(source, FEE_KEYS) ?? 0);
    return netProfit - commission - fee;
  }

  return swap;
}

/**
 * Trade P/L displayed on an individual History -> Deals row.
 * Closing (`entry_out`, `entry_inout`, `entry_out_by`) deals display realized
 * trade P/L (`profit + swap`, excluding commission and fee) matching closed-position
 * rows and open-position P/L; opening (`entry_in`) deals return `null`.
 */
export function resolveDealDisplayProfit(deal: Deal): number | null {
  if (
    deal.entry !== 'entry_out' &&
    deal.entry !== 'entry_inout' &&
    deal.entry !== 'entry_out_by'
  ) {
    return null;
  }

  const profit = toFiniteNumber(deal.profit) ?? 0;
  const swap = toFiniteNumber(deal.swap) ?? 0;
  return profit + swap;
}

/**
 * Decides whether a deal row is a deposit, a withdrawal or another balance change. Returns null
 * for normal trades and for rows that cannot be read, so trades are never counted as deposits.
 */
export function resolveDealBalanceOperation(deal: unknown): DealBalanceOperation | null {
  // Not an object: cannot be a balance row.
  if (!isRecord(deal)) {
    return null;
  }

  const cached = dealBalanceOperationCache.get(deal);
  if (cached !== undefined) {
    return cached;
  }

  // A plain buy/sell that opened or closed a trade, with no extra type fields, is clearly a trade.
  // Skip it early.
  if (
    (deal.action === 'deal_buy' || deal.action === 'deal_sell') &&
    (deal.entry === 'entry_in' || deal.entry === 'entry_out' || deal.entry === 'entry_inout' || deal.entry === 'entry_out_by') &&
    deal.type === undefined &&
    deal.deal_type === undefined &&
    deal.dealType === undefined &&
    deal.operation === undefined &&
    deal.category === undefined &&
    deal.reason === undefined
  ) {
    dealBalanceOperationCache.set(deal, null);
    return null;
  }

  // Collect the row's type words and look for balance words such as "deposit".
  // Deposits and withdrawals are account-ledger operations, not buy/sell
  // trade executions. Only classify rows with explicit balance-operation
  // markers so ordinary closed trades are never counted as deposits.
  const operationText = pickText(deal, BALANCE_OPERATION_TEXT_KEYS);
  const isBalanceOperation =
    BALANCE_OPERATION_PATTERN.test(operationText) ||
    operationText.includes('deal_balance');

  // No balance word found: this is not a deposit or withdrawal.
  if (!isBalanceOperation) {
    dealBalanceOperationCache.set(deal, null);
    return null;
  }

  // Read the amount of money moved.
  const amount = pickFiniteNumber(deal, BALANCE_OPERATION_AMOUNT_KEYS);

  // A balance row without a readable amount is ignored.
  if (amount === undefined) {
    dealBalanceOperationCache.set(deal, null);
    return null;
  }

  // Some servers mark a withdrawal by its type word but send a positive amount. Make it negative
  // so it lowers the total.
  let result: DealBalanceOperation;
  if (WITHDRAWAL_PATTERN.test(operationText) && amount > 0) {
    result = {
      amount: -amount,
      kind: 'withdrawal',
    };
  } else {
    // Otherwise the sign decides: above 0 is a deposit, below 0 a withdrawal, 0 a plain balance row.
    result = {
      amount,
      kind: amount > 0 ? 'deposit' : amount < 0 ? 'withdrawal' : 'balance',
    };
  }
  dealBalanceOperationCache.set(deal, result);
  return result;
}

/**
 * Sums swap, commission, and net P/L over a list of closed positions without coupling to live balance.
 */
export function calculateClosedPositionsMoneyTotals(closedPositions: readonly ClosedPosition[]): {
  closedSwap: number;
  closedCommission: number;
  totalClosedPnl: number;
} {
  let closedSwap = 0;
  let closedCommission = 0;
  let totalClosedPnl = 0;

  for (let i = 0; i < closedPositions.length; i += 1) {
    const money = resolveClosedPositionMoney(closedPositions[i]);
    closedSwap += money.swap;
    closedCommission += money.commission;
    totalClosedPnl += money.netProfit;
  }

  return { closedSwap, closedCommission, totalClosedPnl };
}

/**
 * Adds up all positive balance rows (money put into the account). Returns null when the deals hold
 * no balance rows at all, so the caller can compute `balance - totalClosedPnl` in O(1).
 */
export function calculateDepositFromBalanceOperations(deals: readonly Deal[]): number | null {
  let sawBalanceOperation = false;
  let depositTotal = 0;

  // Check every deal; skip trades, count only money paid in.
  for (let i = 0; i < deals.length; i += 1) {
    const operation = resolveDealBalanceOperation(deals[i]);
    if (operation === null) {
      continue;
    }

    sawBalanceOperation = true;
    if (operation.amount > 0) {
      depositTotal += operation.amount;
    }
  }

  // At least one balance row was found: return the total (even if it is 0).
  return sawBalanceOperation ? depositTotal : null;
}

/**
 * Builds the History summary totals: swap, commission and net P/L of all closed trades, plus the
 * total deposit.
 */
export function calculateHistoryMoneySummary({
  closedPositions,
  deals,
  balance,
}: {
  closedPositions: ClosedPosition[];
  deals: Deal[];
  balance: number;
}): HistoryMoneySummary {
  const { closedSwap, closedCommission, totalClosedPnl } = calculateClosedPositionsMoneyTotals(closedPositions);

  // Try to find the deposit from real deposit rows in the deals.
  const depositFromDeals = calculateDepositFromBalanceOperations(deals);

  // Deposit rows were found: use their total.
  if (depositFromDeals !== null) {
    return {
      closedSwap,
      closedCommission,
      totalClosedPnl,
      deposit: depositFromDeals,
      depositSource: 'balance-operations',
    };
  }

  // No deposit rows: estimate the deposit as balance minus closed P/L. A missing balance counts as
  // 0.
  // Fallback for broker payloads that omit balance-operation rows. This keeps
  // the old display behavior. It is only an estimate because withdrawals or
  // history-range filters can make balance - closed P/L differ from deposits.
  return {
    closedSwap,
    closedCommission,
    totalClosedPnl,
    deposit: (Number.isFinite(balance) ? balance : 0) - totalClosedPnl,
    depositSource: 'balance-minus-closed-pnl',
  };
}

/**
 * Totals shown on the Net Profit/Loss summary. Each value is null when its source data was not
 * loaded, so the screen can show "unknown" instead of a wrong 0. "profit" is the net value;
 * "grossProfit" is the profit before costs.
 */
export interface HistoryFinancialSummary {
  profit: number | null;
  grossProfit: number | null;
  commission: number | null;
  swap: number | null;
  fee: number | null;
  credit: number | null;
  deposit: number | null;
  withdrawal: number | null;
}

// Deal types that are not trades (money moves, credit, bonuses, corrections) or that were
// canceled. These are left out of the trade totals.
const CASH_OR_CANCELED_DEAL_TYPES = new Set([
  'balance',
  'deal_balance',
  'credit',
  'deposit',
  'withdrawal',
  'bonus',
  'charge',
  'correction',
  'canceled',
  'cancelled',
]);

// Deal types that are real buy or sell trades. "0" and "1" are the number codes for buy and sell.
const VALID_DEAL_TYPES = new Set([
  'buy',
  'sell',
  'deal_buy',
  'deal_sell',
  '0',
  '1',
]);

// True when a row is a real buy/sell trade that should count toward the profit totals.
const isTradingDealRecord = (deal: any): boolean => {
  if (!deal || typeof deal !== 'object') return false;

  // Rows the app copied in from orders or closed positions are not deals; skip them to avoid
  // counting the same money twice.
  if (deal.historySource === 'order' || deal.historySource === 'closed-position') {
    return false;
  }

  // Canceled rows never moved money.
  if (deal.canceled === true || deal.cancelled === true) {
    return false;
  }

  // Read the type, entry and status as lower-case text so they can be compared.
  const rawType = deal.type ?? deal.action;
  const normalizedType = String(rawType ?? '')
    .trim()
    .toLowerCase();

  const normalizedEntry = String(deal.entry ?? '')
    .trim()
    .toLowerCase();

  const normalizedStatus = String(deal.status ?? deal.state ?? '')
    .trim()
    .toLowerCase();

  // Any of them says "cash move" or "canceled": not a trade.
  if (
    CASH_OR_CANCELED_DEAL_TYPES.has(normalizedType) ||
    CASH_OR_CANCELED_DEAL_TYPES.has(normalizedEntry) ||
    CASH_OR_CANCELED_DEAL_TYPES.has(normalizedStatus)
  ) {
    return false;
  }

  // The row has a type: it counts only if that type is buy or sell.
  if (rawType !== undefined && rawType !== null && normalizedType !== '') {
    return VALID_DEAL_TYPES.has(normalizedType);
  }

  // No type at all: count it only if it carries some money value.
  return (
    readBackendNumber(deal.profit) !== undefined ||
    readBackendNumber(deal.commission) !== undefined ||
    readBackendNumber(deal.swap) !== undefined ||
    readBackendNumber(deal.fee) !== undefined
  );
};

/**
 * Adds up trade totals from the deals and cash totals from the balance operations. Totals stay
 * null when their list is missing, meaning "not loaded yet".
 */
export function calculateHistoryFinancialSummary(
  deals: readonly any[] | null | undefined,
  balanceOperations?: readonly (BalanceLedgerOperation | Record<string, unknown>)[] | null,
): HistoryFinancialSummary {
  let profit: number | null = null;
  let grossProfit: number | null = null;
  let commission: number | null = null;
  let swap: number | null = null;
  let fee: number | null = null;

  // Deals are loaded: start every trade total at 0 and add each trade.
  if (Array.isArray(deals)) {
    profit = 0;
    grossProfit = 0;
    commission = 0;
    swap = 0;
    fee = 0;

    for (const deal of deals) {
      // Skip deposits, credit, canceled rows and other non-trade rows.
      if (!isTradingDealRecord(deal)) continue;

      // Read this trade's profit and costs; missing values count as 0. Some servers call swap
      // "storage".
      const dealProfit = readBackendNumber(deal.profit) ?? 0;
      const dealCommission = readBackendNumber(deal.commission) ?? 0;
      const dealSwap = readBackendNumber(deal.swap ?? deal.storage) ?? 0;
      const dealFee = normalizeDealFeeDebit(readBackendNumber(deal.fee) ?? 0);

      grossProfit += dealProfit;
      commission += dealCommission;
      swap += dealSwap;
      fee += dealFee;

      // Net profit includes all costs (costs are negative numbers).
      profit += dealProfit + dealCommission + dealSwap + dealFee;
    }
  }

  let credit: number | null = null;
  let deposit: number | null = null;
  let withdrawal: number | null = null;

  // Balance operations are loaded: add up credit, deposits and withdrawals.
  if (Array.isArray(balanceOperations)) {
    credit = 0;
    deposit = 0;
    withdrawal = 0;

    for (const rawOp of balanceOperations) {
      // Clean up the raw row; rows that cannot be read are skipped.
      const op = normalizeBalanceLedgerOperation(rawOp);
      if (!op) continue;
      if (op.type === 'credit') {
        credit += op.amount;
      } else if (op.type === 'deposit') {
        deposit += op.amount;
      } else if (op.type === 'withdrawal') {
        // Withdrawals are always added as negative amounts, whatever sign the server used.
        withdrawal += -Math.abs(op.amount);
      }
    }
  }

  // Hand back all totals; any that could not be worked out are still null.
  return {
    profit,
    grossProfit,
    commission,
    swap,
    fee,
    credit,
    deposit,
    withdrawal,
  };
}

// Reads a record's time in milliseconds. It tries several time fields. Numbers below 100 billion
// are taken as seconds and multiplied by 1000. Text dates are read with the built-in date reader.
// Returns null when there is no usable time.
const normalizeRecordTimestampMs = (record: any): number | null => {
  const raw = record?.timestamp ?? record?.time ?? record?.created_at ?? record?.time_close;
  const num = readBackendNumber(raw);
  if (num !== undefined && num > 0) {
    return num < 1e11 ? num * 1000 : num;
  }

  // Not a number: try reading it as date text.
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }

  return null;
};

/**
 * Keeps only the deals and balance operations inside the date range, and only the deals of the
 * chosen symbol. Balance operations are never filtered by symbol, because deposits and withdrawals
 * do not belong to a symbol.
 */
export function filterHistoryByPeriodAndSymbol<
  TDeal extends Record<string, any>,
  TBalanceOp extends Record<string, any>,
>(input: {
  deals: readonly TDeal[];
  balanceOperations: readonly TBalanceOp[];
  fromMs?: number | null;
  toMs?: number | null;
  symbol?: string | null;
}): {
  deals: TDeal[];
  balanceOperations: TBalanceOp[];
} {
  // The symbol to filter by, in upper case. Empty text, "ALL" and "ALL SYMBOLS" mean no symbol
  // filter.
  const normalizedSymbol =
    typeof input.symbol === 'string' &&
    input.symbol.trim() !== '' &&
    input.symbol.trim().toUpperCase() !== 'ALL' &&
    input.symbol.trim().toUpperCase() !== 'ALL SYMBOLS'
      ? input.symbol.trim().toUpperCase()
      : null;

  // True when a record's time is inside the date range.
  const isWithinPeriod = (record: any): boolean => {
    // No date range: keep everything.
    if (input.fromMs == null && input.toMs == null) return true;
    const tsMs = normalizeRecordTimestampMs(record);

    // A record with no time cannot be placed in a range, so it is hidden.
    if (tsMs === null) return false;

    // Before the start of the range: hide it.
    if (typeof input.fromMs === 'number' && Number.isFinite(input.fromMs) && tsMs < input.fromMs) {
      return false;
    }

    // After the end of the range: hide it.
    if (typeof input.toMs === 'number' && Number.isFinite(input.toMs) && tsMs > input.toMs) {
      return false;
    }

    return true;
  };

  // Deals must be inside the range and, when a symbol is chosen, have that symbol.
  // Date/Period filter filters BOTH deals and balanceOperations.
  // Symbol filter filters ONLY deals (never balanceOperations).
  const filteredDeals = input.deals.filter((deal) => {
    if (!isWithinPeriod(deal)) return false;
    if (normalizedSymbol !== null) {
      const dealSym = String(deal?.symbol ?? '')
        .trim()
        .toUpperCase();

      if (dealSym !== normalizedSymbol) return false;
    }

    return true;
  });

  // Balance operations only need to be inside the range.
  const filteredBalanceOperations = input.balanceOperations.filter((op) => isWithinPeriod(op));

  return {
    deals: filteredDeals,
    balanceOperations: filteredBalanceOperations,
  };
}

/**
 * The account balance as text, with the account currency's number of decimals. Returns empty text
 * when the balance is not known yet.
 */
export function formatHistoryBalanceMetric(account: unknown): string {
  const metrics = resolveTradeAccountMetrics(account);

  // Balance not loaded yet: show nothing instead of a wrong number.
  if (metrics.balance === null) {
    return METRIC_UNAVAILABLE;
  }

  const currencyDigits = resolveAccountCurrencyDigits(account);

  return formatAccountAmount(metrics.balance, currencyDigits);
}
