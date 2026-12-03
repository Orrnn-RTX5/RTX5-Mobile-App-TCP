// =============================================================================
// FILE: src/features/trade/executionMode.ts
//
// WHAT THIS FILE DOES:
//   Normalizes broker instrument execution modes (`request`, `instant`, `market`,
//   `exchange`, `unsupported`), resolves UI labels and supported fill policies,
//   validates Instant Execution slippage deviation points, and extracts requote
//   details from gateway/binary error envelopes.
// =============================================================================

import {
  normalizeInstrumentExecutionModeValue,
  type InstrumentMetaDTO,
  type SymbolExecutionMode,
} from '../../api/instrumentMeta';
import { getTradingErrorCode } from '../../api/tradingErrors';
import { redactSensitiveString } from '../../utils/securityRedaction';
import {
  isPendingChartOrderType,
  type ChartOrderType,
} from '../chart/chartTradeOrderUtils';
import { resolveSupportedFillPolicies, type OrderFillPolicy } from './fillPolicy';

export const MIN_DEVIATION_POINTS = 0;
export const MAX_DEVIATION_POINTS = 10_000;

export interface RequoteDetails {
  code: 'REQUOTE' | 'PRICE_CHANGED';
  retcode?: number;
  bid?: number;
  ask?: number;
  price?: number;
  quotedReqId?: number;
  message?: string;
}

const EXECUTION_MODE_LABELS: Readonly<Record<SymbolExecutionMode, string>> = {
  request: 'Request Execution',
  instant: 'Instant Execution',
  market: 'Market Execution',
  exchange: 'Exchange Execution',
  unsupported: 'Unsupported Execution',
};

const RAW_EXECUTION_MODE_KEYS = [
  'executionMode',
  'execution_mode',
  'trade_exemode',
  'tradeExeMode',
  'trade_execution',
  'tradeExecution',
] as const;

export function normalizeSymbolExecutionMode(value: unknown): SymbolExecutionMode {
  return normalizeInstrumentExecutionModeValue(value);
}

export function resolveInstrumentExecutionMode(
  meta?: InstrumentMetaDTO | Record<string, unknown> | null,
): SymbolExecutionMode {
  if (!meta || typeof meta !== 'object') {
    return 'market';
  }

  const record = meta as Record<string, unknown>;
  for (const key of RAW_EXECUTION_MODE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined) {
      return normalizeSymbolExecutionMode(record[key]);
    }
  }

  return 'market';
}

export function resolveExecutionModeLabel(mode: SymbolExecutionMode): string {
  return EXECUTION_MODE_LABELS[mode] ?? EXECUTION_MODE_LABELS.unsupported;
}

export function isExecutionModeSupported(mode: SymbolExecutionMode): boolean {
  return mode === 'request' || mode === 'instant' || mode === 'market' || mode === 'exchange';
}

export function clampDeviationPoints(value: number): number {
  if (!Number.isFinite(value)) {
    return MIN_DEVIATION_POINTS;
  }
  return Math.min(MAX_DEVIATION_POINTS, Math.max(MIN_DEVIATION_POINTS, Math.trunc(value)));
}

/**
 * Parses a user-entered slippage deviation in points (`0..10000`).
 * Empty/omitted input resolves to `0`; non-integer or out-of-range input returns `null`.
 */
export function parseDeviationPoints(raw: unknown): number | null {
  if (raw === undefined || raw === null) {
    return 0;
  }

  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < MIN_DEVIATION_POINTS || raw > MAX_DEVIATION_POINTS) {
      return null;
    }
    return raw;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return 0;
    }
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < MIN_DEVIATION_POINTS || parsed > MAX_DEVIATION_POINTS) {
      return null;
    }
    return parsed;
  }

  return null;
}

/**
 * Resolves valid fill policies for the symbol, order type, and execution mode.
 * Exchange Execution forbids `BOC` on market orders.
 */
export function resolveSupportedFillPoliciesForExecutionMode(
  meta?: unknown,
  orderType: ChartOrderType = 'Market Execution',
  executionMode?: SymbolExecutionMode,
): OrderFillPolicy[] {
  const mode =
    executionMode ??
    resolveInstrumentExecutionMode(
      typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>) : null,
    );

  const base = resolveSupportedFillPolicies(meta, orderType);
  if (mode === 'exchange' && !isPendingChartOrderType(orderType)) {
    const filtered = base.filter((policy) => policy !== 'BOC');
    return filtered.length > 0 ? filtered : ['FOK', 'IOC', 'RETURN'];
  }

  return base;
}

const toPositiveFinite = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
};

const pickPositiveFinite = (
  record: Record<string, unknown> | null,
  keys: readonly string[],
): number | undefined => {
  if (!record) return undefined;
  for (const key of keys) {
    const parsed = toPositiveFinite(record[key]);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return undefined;
};

const extractErrorRecord = (error: unknown): Record<string, unknown> | null => {
  if (!error || typeof error !== 'object') return null;
  const errObj = error as Record<string, unknown>;
  const response = errObj.response as Record<string, unknown> | undefined;
  const candidate = response?.data ?? errObj.data ?? errObj;
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate)
    ? (candidate as Record<string, unknown>)
    : null;
};

/**
 * Detects `REQUOTE` / `PRICE_CHANGED` / `10004` / `10020` errors and extracts any
 * dealer-offered `bid`, `ask`, or reference `price`.
 */
export function extractRequoteDetails(error: unknown): RequoteDetails | null {
  if (!error) return null;

  const record = extractErrorRecord(error);
  const canonicalCode = getTradingErrorCode(error);
  const rawRetcode = record?.retcode;
  const retcodeNum =
    typeof rawRetcode === 'number' && Number.isFinite(rawRetcode)
      ? Math.trunc(rawRetcode)
      : typeof rawRetcode === 'string' && /^\d+$/.test(rawRetcode.trim())
        ? Number(rawRetcode.trim())
        : undefined;

  const rawCodeCandidates = [
    canonicalCode,
    typeof record?.error === 'string' ? record.error.trim().toUpperCase() : undefined,
    typeof record?.code === 'string' || typeof record?.code === 'number'
      ? String(record.code).trim().toUpperCase()
      : undefined,
    typeof record?.error_code === 'string' ? record.error_code.trim().toUpperCase() : undefined,
    retcodeNum !== undefined ? String(retcodeNum) : undefined,
  ];

  let resolvedCode: 'REQUOTE' | 'PRICE_CHANGED' | null = null;
  for (const candidate of rawCodeCandidates) {
    if (!candidate) continue;
    if (candidate === 'REQUOTE' || candidate === '10004') {
      resolvedCode = 'REQUOTE';
      break;
    }
    if (candidate === 'PRICE_CHANGED' || candidate === '10020') {
      resolvedCode = 'PRICE_CHANGED';
      break;
    }
  }

  if (!resolvedCode) {
    return null;
  }

  const bid = pickPositiveFinite(record, ['dealer_bid', 'dealerBid', 'bid', 'new_bid', 'newBid']);
  const ask = pickPositiveFinite(record, ['dealer_ask', 'dealerAsk', 'ask', 'new_ask', 'newAsk']);
  const price = pickPositiveFinite(record, [
    'price',
    'new_price',
    'newPrice',
    'dealer_price',
    'dealerPrice',
    'fill_price',
  ]);

  const quotedReqId = pickPositiveFinite(record, ['quoted_req_id', 'quotedReqId']);
  const rawMessage =
    typeof record?.message === 'string' && record.message.trim()
      ? redactSensitiveString(record.message.trim())
      : undefined;

  return {
    code: resolvedCode,
    ...(retcodeNum !== undefined ? { retcode: retcodeNum } : {}),
    ...(bid !== undefined ? { bid } : {}),
    ...(ask !== undefined ? { ask } : {}),
    ...(price !== undefined ? { price } : {}),
    ...(quotedReqId !== undefined ? { quotedReqId } : {}),
    ...(rawMessage ? { message: rawMessage } : {}),
  };
}

export function isLocalBinaryBridgeUrl(apiBase: string | null | undefined): boolean {
  if (!apiBase) return false;
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2)(?::\d+)?(?:\/|$)/i.test(apiBase.trim());
}

export function resolveAcceptedRequotePrice(state: {
  side: 'buy' | 'sell';
  offeredBid?: number;
  offeredAsk?: number;
  offeredPrice?: number;
}): number | undefined {
  if (state.side === 'buy') {
    if (typeof state.offeredAsk === 'number' && Number.isFinite(state.offeredAsk) && state.offeredAsk > 0) {
      return state.offeredAsk;
    }
  } else if (typeof state.offeredBid === 'number' && Number.isFinite(state.offeredBid) && state.offeredBid > 0) {
    return state.offeredBid;
  }

  if (typeof state.offeredPrice === 'number' && Number.isFinite(state.offeredPrice) && state.offeredPrice > 0) {
    return state.offeredPrice;
  }

  return undefined;
}
