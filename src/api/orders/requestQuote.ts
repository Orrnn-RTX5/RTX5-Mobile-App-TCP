// ============================================================================
// FILE: src/api/orders/requestQuote.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Typed Request Execution (EXECUTION_REQUEST) client matching gateway
//   `services/gateway/handlers/request_execution.go`:
//     - POST /api/v2/orders/request-quote
//     - POST /api/v2/orders/request-quote/{request_id}/confirm
//   Enforces strict client-side validation, keeps `Idempotency-Key` synced
//   with `client_order_id`, and parses gateway error envelopes cleanly.
// ============================================================================

import { apiClient } from '../apiClient';
import { assertLiveOrdersAllowed } from '../../features/bar-replay/liveOrderGuard';
import { createTradeIdempotencyKey, isValidClientOrderId } from '../tradeIdempotency';
import { TradingApiError } from '../tradingErrors';
import { normalizeOrderFillPolicy, type OrderFillPolicy } from '../../features/trade/fillPolicy';
import { redactSensitiveString } from '../../utils/securityRedaction';

export const REQUEST_QUOTE_DEFAULT_TIMEOUT_MS = 5000;
export const REQUEST_QUOTE_MIN_TIMEOUT_MS = 10;
export const REQUEST_QUOTE_MAX_TIMEOUT_MS = 300_000;
export const REQUEST_QUOTE_HTTP_TIMEOUT_MS = 35_000;

export type RequestQuoteSide = 'buy' | 'sell';

export type RequestQuoteState =
  | 'TA_REQUEST'
  | 'TA_PRICE'
  | 'TA_CONFIRM'
  | 'CONFIRMING'
  | 'EXECUTED'
  | 'EXPIRED'
  | 'REJECTED';

export interface RequestQuotePayload {
  symbol: string;
  side: RequestQuoteSide | string;
  volume: number;
  account_login?: number;
  sl?: number;
  tp?: number;
  comment?: string;
  execution_policy?: OrderFillPolicy | string;
  fill_policy?: OrderFillPolicy | string;
  fill_policy_code?: number;
  re_timeout_ms?: number;
  auto_quote?: boolean;
  manual_quote?: boolean;
  client_order_id?: string;
}

export interface QuoteRequestRecord {
  request_id: string;
  account_login: number;
  broker_id?: string;
  symbol: string;
  side: RequestQuoteSide;
  volume: number;
  sl?: number;
  tp?: number;
  comment?: string;
  execution_policy?: string;
  fill_policy_code?: number;
  state: RequestQuoteState;
  bid?: number;
  ask?: number;
  price?: number;
  re_timeout_ms: number;
  created_at_ms: number;
  priced_at_ms?: number;
  expires_at_ms?: number;
  confirmed_at_ms?: number;
  order_ticket?: number;
  position_ticket?: number;
  deal_ticket?: number;
  fill_price?: number;
  client_order_id?: string;
}

export interface ConfirmRequestQuotePayload {
  request_id: string;
  account_login?: number;
  client_order_id?: string;
}

export interface ConfirmRequestQuoteResponse {
  status: string;
  confirmed_state: string;
  request?: QuoteRequestRecord;
  request_id: string;
  account_login: number;
  symbol: string;
  side: RequestQuoteSide;
  volume: number;
  bid?: number;
  ask?: number;
  fill_price: number;
  price?: number;
  order_ticket: number;
  position_ticket: number;
  deal_ticket: number;
  commission?: number;
  client_order_id?: string;
}

export type RequestQuoteRequester = (
  endpoint: string,
  options?: RequestInit & { timeoutMs?: number },
) => Promise<Response>;

export interface RequestQuoteClientOptions {
  requestFn?: RequestQuoteRequester;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export class RequestQuoteApiError extends TradingApiError {
  readonly code: string | null;

  constructor(
    status: number,
    code: string | null,
    message: string,
    data: unknown = {},
    headers: Record<string, string> = {},
  ) {
    const safeMessage = redactSensitiveString(message);
    const normalizedData =
      data && typeof data === 'object' && !Array.isArray(data)
        ? { ...(data as Record<string, unknown>), message: safeMessage }
        : { ...(code ? { error: code } : {}), message: safeMessage };
    super(status, normalizedData, headers);
    this.name = 'RequestQuoteApiError';
    this.code = code;
  }
}

const RESERVED_STOPOUT_COID_PREFIX = /^stopout[:-]/i;

export const clampRequestQuoteTimeoutMs = (value: number): number => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RequestQuoteApiError(
      400,
      'INVALID_INPUT',
      're_timeout_ms must be a positive integer.',
      { error: 'INVALID_INPUT' },
    );
  }
  return Math.min(REQUEST_QUOTE_MAX_TIMEOUT_MS, Math.max(REQUEST_QUOTE_MIN_TIMEOUT_MS, value));
};

const normalizeSide = (raw: unknown): RequestQuoteSide => {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (normalized === 'buy' || normalized === 'sell') {
    return normalized;
  }
  throw new RequestQuoteApiError(
    400,
    'INVALID_INPUT',
    'side must be buy or sell.',
    { error: 'INVALID_INPUT' },
  );
};

const requirePositiveFinite = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RequestQuoteApiError(
      400,
      'INVALID_INPUT',
      `${field} must be a finite positive number.`,
      { error: 'INVALID_INPUT' },
    );
  }
  return value;
};

const resolveClientOrderId = (raw: unknown, defaultPrefix: string): string => {
  if (raw === undefined) {
    return createTradeIdempotencyKey(defaultPrefix);
  }
  if (typeof raw !== 'string') {
    throw new RequestQuoteApiError(
      400,
      'INVALID_CLIENT_ORDER_ID',
      'client_order_id must be a valid string.',
      { error: 'INVALID_CLIENT_ORDER_ID' },
    );
  }
  const trimmed = raw.trim();
  if (!trimmed || !isValidClientOrderId(trimmed) || RESERVED_STOPOUT_COID_PREFIX.test(trimmed)) {
    throw new RequestQuoteApiError(
      400,
      'INVALID_CLIENT_ORDER_ID',
      'client_order_id is invalid.',
      { error: 'INVALID_CLIENT_ORDER_ID' },
    );
  }
  return trimmed;
};

const headersToRecord = (headers: Headers | null | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!headers || typeof headers.forEach !== 'function') {
    return out;
  }
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
};

const parseGatewayError = async (
  response: Response,
  fallbackMessage: string,
): Promise<RequestQuoteApiError> => {
  const rawData = await response.json().catch(() => null);
  const record =
    rawData && typeof rawData === 'object' && !Array.isArray(rawData)
      ? (rawData as Record<string, unknown>)
      : null;

  const rawCode =
    (typeof record?.error === 'string' && record.error.trim()) ||
    (typeof record?.code === 'string' && record.code.trim()) ||
    (typeof record?.error_code === 'string' && record.error_code.trim()) ||
    null;
  const code = rawCode ? rawCode.toUpperCase() : null;

  const rawMessage =
    (typeof record?.message === 'string' && record.message.trim()) ||
    (typeof record?.detail === 'string' && record.detail.trim()) ||
    (typeof record?.error === 'string' && record.error.trim()) ||
    fallbackMessage;

  return new RequestQuoteApiError(
    response.status,
    code,
    rawMessage,
    rawData ?? { error: code ?? 'REQUEST_FAILED', message: rawMessage },
    headersToRecord(response.headers),
  );
};

export async function requestQuote(
  payload: RequestQuotePayload,
  options: RequestQuoteClientOptions = {},
): Promise<QuoteRequestRecord> {
  assertLiveOrdersAllowed('orders:requestQuote');
  const symbol = typeof payload.symbol === 'string' ? payload.symbol.trim() : '';
  if (!symbol) {
    throw new RequestQuoteApiError(400, 'INVALID_INPUT', 'symbol is required.', {
      error: 'INVALID_INPUT',
    });
  }

  const side = normalizeSide(payload.side);
  const volume = requirePositiveFinite(payload.volume, 'volume');

  let accountLogin: number | undefined;
  if (payload.account_login !== undefined) {
    if (
      typeof payload.account_login !== 'number' ||
      !Number.isSafeInteger(payload.account_login) ||
      payload.account_login <= 0
    ) {
      throw new RequestQuoteApiError(
        400,
        'INVALID_INPUT',
        'account_login must be a positive integer.',
        { error: 'INVALID_INPUT' },
      );
    }
    accountLogin = payload.account_login;
  }

  const sl = payload.sl !== undefined ? requirePositiveFinite(payload.sl, 'sl') : undefined;
  const tp = payload.tp !== undefined ? requirePositiveFinite(payload.tp, 'tp') : undefined;

  let executionPolicy: OrderFillPolicy | undefined;
  const rawPolicy = payload.execution_policy ?? payload.fill_policy;
  if (rawPolicy !== undefined && String(rawPolicy).trim() !== '') {
    const normalizedPolicy = normalizeOrderFillPolicy(rawPolicy);
    if (!normalizedPolicy) {
      throw new RequestQuoteApiError(
        400,
        'UNSUPPORTED_EXECUTION_POLICY',
        'execution_policy must be FOK, IOC, RETURN, or BOC.',
        { error: 'UNSUPPORTED_EXECUTION_POLICY' },
      );
    }
    executionPolicy = normalizedPolicy;
  }

  let fillPolicyCode: number | undefined;
  if (payload.fill_policy_code !== undefined) {
    if (
      typeof payload.fill_policy_code !== 'number' ||
      !Number.isSafeInteger(payload.fill_policy_code) ||
      payload.fill_policy_code < 0 ||
      payload.fill_policy_code > 4
    ) {
      throw new RequestQuoteApiError(
        400,
        'INVALID_INPUT',
        'fill_policy_code must be an integer between 0 and 4.',
        { error: 'INVALID_INPUT' },
      );
    }
    fillPolicyCode = payload.fill_policy_code;
  }

  const reTimeoutMs =
    payload.re_timeout_ms !== undefined
      ? clampRequestQuoteTimeoutMs(payload.re_timeout_ms)
      : undefined;

  const clientOrderId = resolveClientOrderId(payload.client_order_id, 'rq');

  const wireBody: Record<string, unknown> = {
    client_order_id: clientOrderId,
    symbol,
    side,
    volume,
    ...(accountLogin !== undefined ? { account_login: accountLogin } : {}),
    ...(sl !== undefined ? { sl } : {}),
    ...(tp !== undefined ? { tp } : {}),
    ...(typeof payload.comment === 'string' && payload.comment.trim()
      ? { comment: payload.comment.trim() }
      : {}),
    ...(executionPolicy ? { execution_policy: executionPolicy } : {}),
    ...(fillPolicyCode !== undefined ? { fill_policy_code: fillPolicyCode } : {}),
    ...(reTimeoutMs !== undefined ? { re_timeout_ms: reTimeoutMs } : {}),
    ...(typeof payload.auto_quote === 'boolean' ? { auto_quote: payload.auto_quote } : {}),
    ...(typeof payload.manual_quote === 'boolean' ? { manual_quote: payload.manual_quote } : {}),
  };

  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn('/orders/request-quote', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': clientOrderId,
    },
    body: JSON.stringify(wireBody),
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? REQUEST_QUOTE_HTTP_TIMEOUT_MS,
  });

  if (!response.ok) {
    throw await parseGatewayError(response, 'Quote request failed.');
  }

  const data = (await response.json().catch(() => null)) as QuoteRequestRecord | null;
  if (!data || typeof data !== 'object' || typeof data.request_id !== 'string' || !data.request_id.trim()) {
    throw new RequestQuoteApiError(
      502,
      'INVALID_RESPONSE',
      'Quote request returned an invalid response payload.',
      { error: 'INVALID_RESPONSE' },
    );
  }

  return data;
}

export async function confirmRequestQuote(
  payload: ConfirmRequestQuotePayload,
  options: RequestQuoteClientOptions = {},
): Promise<ConfirmRequestQuoteResponse> {
  assertLiveOrdersAllowed('orders:confirmRequestQuote');
  const requestId = typeof payload.request_id === 'string' ? payload.request_id.trim() : '';
  if (!requestId) {
    throw new RequestQuoteApiError(400, 'INVALID_INPUT', 'request_id is required.', {
      error: 'INVALID_INPUT',
    });
  }

  let accountLogin: number | undefined;
  if (payload.account_login !== undefined) {
    if (
      typeof payload.account_login !== 'number' ||
      !Number.isSafeInteger(payload.account_login) ||
      payload.account_login <= 0
    ) {
      throw new RequestQuoteApiError(
        400,
        'INVALID_INPUT',
        'account_login must be a positive integer.',
        { error: 'INVALID_INPUT' },
      );
    }
    accountLogin = payload.account_login;
  }

  const clientOrderId = resolveClientOrderId(payload.client_order_id, 'rq-confirm');

  const wireBody: Record<string, unknown> = {
    request_id: requestId,
    client_order_id: clientOrderId,
    ...(accountLogin !== undefined ? { account_login: accountLogin } : {}),
  };

  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn(
    `/orders/request-quote/${encodeURIComponent(requestId)}/confirm`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': clientOrderId,
      },
      body: JSON.stringify(wireBody),
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? REQUEST_QUOTE_HTTP_TIMEOUT_MS,
    },
  );

  if (!response.ok) {
    throw await parseGatewayError(response, 'Quote confirmation failed.');
  }

  const data = (await response.json().catch(() => null)) as ConfirmRequestQuoteResponse | null;
  if (!data || typeof data !== 'object' || typeof data.request_id !== 'string' || !data.request_id.trim()) {
    throw new RequestQuoteApiError(
      502,
      'INVALID_RESPONSE',
      'Quote confirmation returned an invalid response payload.',
      { error: 'INVALID_RESPONSE' },
    );
  }

  return data;
}
