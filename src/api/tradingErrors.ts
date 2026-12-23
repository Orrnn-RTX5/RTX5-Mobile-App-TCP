// ============================================================================
// FILE: src/api/tradingErrors.ts
// PURPOSE: Classifies, redacts, and formats HTTP, network, session, and
//          Contract v3 Section 6.1 gateway trading errors into structured,
//          user-safe `TradingErrorFeedback` objects.
//
// WHAT IT DOES IN THE UI:
//   - Powers every trade-execution error toast, inline banner, and modal alert
//     across the Order Screen, Chart one-click trade bar, Trade Tab (Open
//     Positions / Pending Orders), Close-By modal, and Modify Position sheet.
//   - Translates machine error codes (`INSUFFICIENT_MARGIN`, `MARKET_CLOSED`,
//     `STALE_QUOTE`, `INVESTOR_READ_ONLY`, `ORDER_RATE_LIMITED`, etc.) into
//     clear titles (`"Order Rejected"`, `"Market Closed"`, `"Read-Only Account"`,
//     `"Rate Limited"`, `"Session Expired"`) and actionable user explanations
//     while redacting any sensitive tokens or URLs from error details.
// ============================================================================

// Import sensitive string redactor so tokens/passwords never leak into UI error banners.
import { redactSensitiveString } from '../utils/securityRedaction';

// Import active broker session reader to tailor broker-specific copy (such as `orrnn-demo` TRADE_DISABLED).
import { captureActiveBrokerSession } from '../state/activeBrokerSession';

/**
 * High-level user trading action being attempted when an error occurred.
 */
export type TradingAction =
  | 'place-order'
  | 'load-positions'
  | 'close-position'
  | 'close-by'
  | 'cancel-pending-order'
  | 'modify-position';

/**
 * Layer where the trading issue originated ('frontend', 'api', 'backend', or 'session').
 */
export type TradingIssueOrigin = 'frontend' | 'api' | 'backend' | 'session';

/**
 * Specific category of trading failure used by UI components to decide whether to show
 * a retry prompt, rate-limit countdown, or re-authentication flow.
 */
export type TradingIssueKind =
  | 'frontend-state'
  | 'integration'
  | 'backend-unavailable'
  | 'backend-rejection'
  | 'session-expired'
  | 'rate-limit'
  | 'unknown';

/**
 * UI-ready trading error feedback structure rendered by alerts, toasts, and inline banners.
 */
export interface TradingErrorFeedback {
  // Subsystem origin of the failure.
  origin: TradingIssueOrigin;

  // Semantic category of the failure.
  kind: TradingIssueKind;

  // Short alert/banner title (e.g., "Order Rejected", "Market Closed", "Session Expired").
  title: string;

  // User-friendly, redacted explanation message.
  message: string;

  // Optional HTTP status code when the error came from an HTTP response.
  status?: number;

  // Optional cooldown duration in seconds when rate-limited (HTTP 429).
  retryAfterSeconds?: number | null;

  // Optional redacted diagnostic detail string.
  detail?: string | null;

  // Optional canonical gateway error code (e.g. `MARKET_CLOSED`) when known.
  code?: string | null;
}

/**
 * Response metadata attached to `TradingApiError` instances.
 */
export interface TradingApiErrorResponse {
  status: number;
  data: unknown;
  headers: Record<string, string>;
}

// Human-readable verb phrases for each `TradingAction`, interpolated into fallback error messages.
const ACTION_LABELS: Record<TradingAction, string> = {
  'place-order': 'place the trade',
  'load-positions': 'load positions',
  'close-position': 'close the position',
  'close-by': 'close the paired positions',
  'cancel-pending-order': 'delete the pending order',
  'modify-position': 'modify the position',
};

/**
 * User copy for the gateway error envelope `{"error":"<CODE>","message"}`
 * (backend contract v3, section 6.1). Unknown codes fall back to the server
 * `message`.
 */
const BROKER_ERROR_MESSAGES: Record<string, string> = {
  // 400
  UNAUTHORIZED: 'Invalid session or credentials. Please log in again.',
  INVALID_INPUT: 'The trade request was invalid. Check the symbol and volume, then try again.',
  CLIENT_ORDER_ID_REQUIRED: 'The trade request id was missing or invalid. Please submit the order again.',
  INVALID_CLIENT_ORDER_ID: 'The trade request id was invalid. Please submit the order again.',
  INVALID_SIDE: 'The trade direction was invalid. Choose Buy or Sell and try again.',
  INVALID_IDEMPOTENCY_KEY: 'The trade request key was invalid. Please try the order again.',
  IDEMPOTENCY_KEY_REQUIRED: 'The trade could not be submitted safely. Please try again.',
  INSUFFICIENT_MARGIN: 'Insufficient margin. You do not have enough funds to open this position.',
  ORDER_REJECTED: 'The broker rejected the order. Check market status, volume, and SL/TP values, then try again.',
  INVALID_SL_TP: 'Invalid Stop Loss or Take Profit levels. Please check your price offsets.',
  INVALID_STOPS: 'Invalid Stop Loss or Take Profit distance from the market price. Adjust your levels and try again.',
  INVALID_SL: 'Invalid Stop Loss level. Check the price side and minimum stop distance, then try again.',
  INVALID_TP: 'Invalid Take Profit level. Check the price side and minimum stop distance, then try again.',
  INVALID_VOLUME: 'Invalid trade volume. Enter a lot size within the symbol limits and step size.',
  VOLUME_TOO_SMALL: 'Trade volume is below the minimum allowed lot size for this symbol.',
  VOLUME_TOO_LARGE: 'Trade volume exceeds the maximum allowed lot size for this symbol.',
  INVALID_VOLUME_STEP: 'Trade volume must align with the symbol lot step increment.',
  INVALID_PRICE: 'Invalid order price. Check the price precision and try again.',
  INVALID_EXPIRY: 'Invalid order expiration time. Choose a valid future expiration and try again.',
  INVALID_EXPIRY_TYPE: 'Unsupported expiration type for this order. Choose GTC, DAY, or a valid GTD date.',
  UNSUPPORTED_EXECUTION_POLICY: 'The selected execution fill policy is not supported for this symbol.',
  INVALID_ORDER: 'Invalid order type or order parameters. Review your order and try again.',
  INVALID_CLOSE_VOLUME: 'The close volume exceeds the open position volume.',
  NO_CHANGES: 'No changes were detected on the order or position.',
  REQUOTE: 'The market price changed before execution. Please review the new quote and try again.',
  PRICE_CHANGED: 'The market price moved while processing your order. Please try again.',
  REQUEST_CANCELLED: 'The order request was cancelled before execution.',
  REQUEST_TIMEOUT: 'The order request timed out on the trading server. Check your positions before trying again.',

  // 403
  BROKER_REQUIRED: 'Your broker session is incomplete. Please log in again.',
  BROKER_NOT_FOUND: 'The selected broker is unavailable. Please contact your broker.',
  BROKER_INACTIVE: 'The selected broker server is offline. Please try again later.',
  BROKER_MISMATCH: 'This account belongs to a different broker. Please log in again with the correct broker.',
  CATALOGUE_SCOPE_UNAVAILABLE: 'Your symbol catalogue scope is unavailable for this account. Please contact your broker.',
  LICENSE_EXPIRED: 'License expired. Please renew your trading license to proceed.',
  SYMBOL_NOT_ALLOWED: 'This symbol is not available for trading on your account.',
  TRADE_DISABLED: 'Trading is disabled for this account group. Please contact your broker.',
  INVESTOR_READ_ONLY: 'You are logged in with a read-only (investor) password. Trading is not allowed on this login.',
  ACCOUNT_UNAVAILABLE: 'Your trading account is temporarily unavailable. Please try again later or contact support.',
  TRADE_ROUTE_NOT_CONFIGURED: 'Trading is not configured for this broker account. Please contact your broker.',
  EXECUTION_ROUTE_FENCED: 'Trading execution is currently restricted on this broker route. Please contact support.',
  LP_ACTION_UNSUPPORTED: 'This trading action is not supported by the active liquidity venue.',
  CLOSE_ONLY: 'This symbol is restricted to closing existing positions only.',
  LONG_ONLY: 'Only Buy (long) orders are permitted for this symbol.',
  SHORT_ONLY: 'Only Sell (short) orders are permitted for this symbol.',
  SERVER_DISABLES_AT: 'Automated trading is disabled by the trading server.',
  CLIENT_DISABLES_AT: 'Automated trading is disabled in client settings.',
  ONLY_REAL_ACCOUNT: 'This trading action is only permitted on live trading accounts.',
  ORDER_LIMIT_REACHED: 'Maximum pending order limit reached for this account.',
  VOLUME_LIMIT_REACHED: 'Maximum allowed volume limit reached for this symbol or account.',
  POSITION_LIMIT_REACHED: 'Maximum open position limit reached for this account.',
  FIFO_CLOSE_REQUIRED: 'Positions on this account must be closed in first-in, first-out (FIFO) order.',
  HEDGING_PROHIBITED: 'Opening an opposite (hedged) position is not permitted on this account.',

  // 404
  ORDER_COMMAND_NOT_FOUND: 'The order confirmation could not be found. Check your positions before trading again.',

  // 409
  IDEMPOTENCY_CONFLICT: 'This request id was already used for a different trade. Please submit the trade again.',
  IDEMPOTENCY_KEY_REUSED: 'This trade request was already used for different order details. Please submit it again.',
  MARKET_CLOSED: 'The market is closed for this symbol. Try again when trading reopens.',
  STALE_QUOTE: 'The market price is stale. Wait for a fresh quote and try again.',
  QUOTE_EXPIRED: 'The quoted price expired before execution. Request a fresh quote and try again.',
  QUOTE_NOT_PRICED: 'No executable quote is currently priced for this symbol. Wait for a live price and try again.',
  QUOTE_ALREADY_CONFIRMED: 'This quote request was already confirmed. Refresh and try again if needed.',
  POSITION_STATE_CHANGED: 'The position changed while your request was processed. Review it and try again.',
  POSITION_ALREADY_CLOSED: 'This position is already closed.',
  CLOSE_ORDER_EXISTS: 'A closing order already exists for this position.',
  ORDER_ALREADY_PROCESSED: 'Order is no longer pending. The order list has been refreshed.',
  ORDER_STATE_CHANGED: 'The order changed while your request was processed. Review it and try again.',
  ORDER_EXPIRED: 'The order command expired before it was applied. Review the order list and try again.',
  ORDER_COMMAND_REJECTED: 'The trading server rejected the order command. Please try again.',
  REJECT_CANCEL: 'The pending order cancellation was rejected by the trading server.',
  REQUEST_LOCKED: 'The order request is locked for processing. Please wait a moment and try again.',
  ORDER_FROZEN: 'The order or position is frozen near market execution. Wait for price movement and try again.',
  MARKET_SESSION_CHANGED: 'The market session changed while your request was processed. Please try again.',
  ACCOUNT_IDENTITY_CHANGED: 'Your trading account changed while the request was processed. Please log in again.',
  CLOSE_BY_UNSUPPORTED_FOR_ACCOUNT: 'Close By is not supported on this account type or venue. Close each position individually.',
  CLOSE_BY_MULTIPLE_UNAVAILABLE: 'Multiple Close By is unavailable on this venue. Use paired Close By or close positions individually.',

  // 422
  FX_RATE_UNAVAILABLE: 'A required currency conversion rate is unavailable. Please try again shortly.',

  // 429 (no Retry-After header; the client waits 2 seconds)
  ORDER_RATE_LIMITED: 'Too many orders were sent. Wait 2 seconds and try again.',
  TOO_MANY_ORDERS: 'Too many orders were sent. Wait 2 seconds and try again.',

  // 500
  INTERNAL_ERROR: 'The trading server hit an internal error. Check your positions before trying again.',
  DATABASE_ERROR: 'The trading server could not save the request. Check your positions before trying again.',
  ENCODING_ERROR: 'The trading server failed to encode the response. Check your positions before trying again.',

  // 503
  NO_FRESH_QUOTE: 'No fresh market price is available yet. Wait for the next quote and try again.',
  SOURCE_MISMATCH: 'The broker price feed is temporarily unavailable. Please try again shortly.',
  CONNECTION_LOST: 'Connection to the trading server was temporarily lost. Check your positions before trying again.',
  SERVICE_UNAVAILABLE: 'The trading service is temporarily unavailable. Please try again shortly.',
  DATABASE_UNAVAILABLE: 'The trading service is temporarily unavailable. Please try again shortly.',
  COMMAND_ROUTING_UNAVAILABLE: 'Order routing is temporarily unavailable. Please try again shortly.',
  COMMAND_COMMIT_UNCERTAIN: 'The trading server could not confirm the request. Check your positions before trying again.',
  ENGINE_CLOSE_UNAVAILABLE: 'Closing is temporarily unavailable, please contact support.',
  EXACT_PENDING_CANCEL_UNAVAILABLE: 'Cancelling pending orders is temporarily unavailable. Please try again shortly.',
  TRIGGER_CAPTURE_UNAVAILABLE: 'Protection temporarily unavailable. Please try again shortly.',
  EXACT_CALCULATION_UNAVAILABLE: 'Trading calculations are temporarily unavailable. Please try again shortly.',
  MARKET_SCHEDULE_UNAVAILABLE: 'The market schedule is unavailable, so trading is paused for this symbol.',
  MISSING_FX_RATE: 'A required conversion rate is unavailable. Please try again shortly.',
  RISK_DATA_UNAVAILABLE: 'Live risk and margin data is temporarily unavailable. Please try again shortly.',
  CATALOGUE_UNAVAILABLE: 'The broker symbol catalogue is temporarily unavailable. Please try again shortly.',
  CALCULATION_SCHEMA_NOT_READY: 'Trading calculations are temporarily unavailable. Please try again shortly.',

  // App-local: a 202 order/close did not reach a final state within 30 s.
  ORDER_CONFIRMATION_PENDING: 'The server accepted the request but has not confirmed it yet. Check your positions before trying again.',
};

/** Codes returned without Retry-After; the contract asks the client to wait 2 s. */
export const ORDER_RATE_LIMIT_CODES: ReadonlySet<string> = new Set(['ORDER_RATE_LIMITED', 'TOO_MANY_ORDERS']);

// Default 2-second wait duration for `ORDER_RATE_LIMITED` / `TOO_MANY_ORDERS` when `Retry-After` is absent.
export const ORDER_RATE_LIMIT_WAIT_SECONDS = 2;

/** App-local error code used when a 202 command is not final after 30 s. */
export const ORDER_CONFIRMATION_PENDING_CODE = 'ORDER_CONFIRMATION_PENDING';

// Specific alert titles for error codes that warrant a more descriptive heading than "Order Rejected".
const CODE_TITLES: Record<string, string> = {
  INVESTOR_READ_ONLY: 'Read-Only Account',
  MARKET_CLOSED: 'Market Closed',
  ENGINE_CLOSE_UNAVAILABLE: 'Closing Unavailable',
  POSITION_ALREADY_CLOSED: 'Position Already Closed',
  ORDER_ALREADY_PROCESSED: 'Order Already Processed',
  ORDER_CONFIRMATION_PENDING: 'Confirmation Pending',
  COMMAND_COMMIT_UNCERTAIN: 'Confirmation Pending',
  IDEMPOTENCY_CONFLICT: 'Duplicate Request',
  CLOSE_BY_UNSUPPORTED_FOR_ACCOUNT: 'Close By Unsupported',
  CLOSE_BY_MULTIPLE_UNAVAILABLE: 'Multiple Close By Unavailable',
  CLOSE_ONLY: 'Close Only',
  LONG_ONLY: 'Buy Only',
  SHORT_ONLY: 'Sell Only',
  LP_ACTION_UNSUPPORTED: 'Action Unsupported',
  EXECUTION_ROUTE_FENCED: 'Route Restricted',
  QUOTE_EXPIRED: 'Quote Expired',
  FX_RATE_UNAVAILABLE: 'Conversion Rate Unavailable',
  RISK_DATA_UNAVAILABLE: 'Risk Data Unavailable',
  CATALOGUE_SCOPE_UNAVAILABLE: 'Catalogue Access Restricted',
  CATALOGUE_UNAVAILABLE: 'Catalogue Unavailable',
  ENCODING_ERROR: 'Trading Server Error',
};

// Numeric protocol retcodes (10004..10046) mapped to canonical error keys.
const NUMERIC_RETCODE_MAP: Record<string, string> = {
  '10004': 'REQUOTE',
  '10006': 'ORDER_REJECTED',
  '10007': 'REQUEST_CANCELLED',
  '10011': 'INTERNAL_ERROR',
  '10012': 'REQUEST_TIMEOUT',
  '10013': 'INVALID_INPUT',
  '10014': 'INVALID_VOLUME',
  '10015': 'INVALID_PRICE',
  '10016': 'INVALID_STOPS',
  '10017': 'TRADE_DISABLED',
  '10018': 'MARKET_CLOSED',
  '10019': 'INSUFFICIENT_MARGIN',
  '10020': 'PRICE_CHANGED',
  '10021': 'NO_FRESH_QUOTE',
  '10022': 'INVALID_EXPIRY',
  '10023': 'ORDER_STATE_CHANGED',
  '10024': 'TOO_MANY_ORDERS',
  '10025': 'NO_CHANGES',
  '10026': 'SERVER_DISABLES_AT',
  '10027': 'CLIENT_DISABLES_AT',
  '10028': 'REQUEST_LOCKED',
  '10029': 'ORDER_FROZEN',
  '10030': 'UNSUPPORTED_EXECUTION_POLICY',
  '10031': 'CONNECTION_LOST',
  '10032': 'ONLY_REAL_ACCOUNT',
  '10033': 'ORDER_LIMIT_REACHED',
  '10034': 'VOLUME_LIMIT_REACHED',
  '10035': 'INVALID_ORDER',
  '10036': 'POSITION_ALREADY_CLOSED',
  '10037': 'ORDER_REJECTED',
  '10038': 'INVALID_CLOSE_VOLUME',
  '10039': 'CLOSE_ORDER_EXISTS',
  '10040': 'POSITION_LIMIT_REACHED',
  '10041': 'REJECT_CANCEL',
  '10042': 'LONG_ONLY',
  '10043': 'SHORT_ONLY',
  '10044': 'CLOSE_ONLY',
  '10045': 'FIFO_CLOSE_REQUIRED',
  '10046': 'HEDGING_PROHIBITED',
};

// Wire protocol suffix aliases after stripping `TRADE_RETCODE_`, `RETCODE_`, or `MT_RET_*`.
const PROTOCOL_CODE_ALIASES: Record<string, string> = {
  REJECT: 'ORDER_REJECTED',
  CANCEL: 'REQUEST_CANCELLED',
  ERROR: 'INTERNAL_ERROR',
  TIMEOUT: 'REQUEST_TIMEOUT',
  INVALID: 'INVALID_INPUT',
  NO_MONEY: 'INSUFFICIENT_MARGIN',
  PRICE_OFF: 'NO_FRESH_QUOTE',
  INVALID_EXPIRATION: 'INVALID_EXPIRY',
  ORDER_CHANGED: 'ORDER_STATE_CHANGED',
  TOO_MANY_REQUESTS: 'TOO_MANY_ORDERS',
  TOO_MANY: 'TOO_MANY_ORDERS',
  LOCKED: 'REQUEST_LOCKED',
  FROZEN: 'ORDER_FROZEN',
  INVALID_FILL: 'UNSUPPORTED_EXECUTION_POLICY',
  CONNECTION: 'CONNECTION_LOST',
  ONLY_REAL: 'ONLY_REAL_ACCOUNT',
  LIMIT_ORDERS: 'ORDER_LIMIT_REACHED',
  LIMIT_VOLUME: 'VOLUME_LIMIT_REACHED',
  POSITION_CLOSED: 'POSITION_ALREADY_CLOSED',
  CLOSE_ORDER_EXIST: 'CLOSE_ORDER_EXISTS',
  LIMIT_POSITIONS: 'POSITION_LIMIT_REACHED',
  FIFO_CLOSE: 'FIFO_CLOSE_REQUIRED',
  HEDGE_PROHIBITED: 'HEDGING_PROHIBITED',
  DISABLED: 'TRADE_DISABLED',
};

const normalizeGatewayErrorCode = (rawCode: string): string => {
  const upper = rawCode.trim().toUpperCase();
  if (!upper) return upper;
  if (NUMERIC_RETCODE_MAP[upper]) {
    return NUMERIC_RETCODE_MAP[upper];
  }
  if (BROKER_ERROR_MESSAGES[upper]) {
    return upper;
  }

  const stripped = upper.replace(/^(?:TRADE_RETCODE_|RETCODE_|MT_RET_REQUEST_|MT_RET_TRADE_|MT_RET_)/, '');
  if (stripped !== upper) {
    if (NUMERIC_RETCODE_MAP[stripped]) return NUMERIC_RETCODE_MAP[stripped];
    if (BROKER_ERROR_MESSAGES[stripped]) return stripped;
    if (PROTOCOL_CODE_ALIASES[stripped]) return PROTOCOL_CODE_ALIASES[stripped];
  }

  return PROTOCOL_CODE_ALIASES[upper] ?? upper;
};

// Gateway error codes that indicate the user's authentication/account session is invalid or expired.
const SESSION_CODES: ReadonlySet<string> = new Set([
  'UNAUTHORIZED',
  'BROKER_REQUIRED',
  'ACCOUNT_IDENTITY_CHANGED',
]);

// Human-readable labels for each `TradingIssueOrigin`.
const ORIGIN_LABELS: Record<TradingIssueOrigin, string> = {
  frontend: 'Frontend issue',
  api: 'API issue',
  backend: 'Backend issue',
  session: 'Session issue',
};

// Collapse internal whitespace and trim a string, returning null if not a non-empty string.
const cleanMessage = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed.length > 0 ? trimmed : null;
};

// Recursively extract a human-readable message from `detail`, `message`, `comment`, `error`, or `data`.
const extractDataMessage = (data: unknown): string | null => {
  if (!data || typeof data !== 'object') {
    return cleanMessage(data);
  }

  const record = data as Record<string, unknown>;

  return (
    cleanMessage(record.detail)
    || cleanMessage(record.message)
    || cleanMessage(record.comment)
    || cleanMessage(record.error)
    || extractDataMessage(record.error)
    || extractDataMessage(record.data)
    || null
  );
};

// Extract and normalize the canonical error code from `{ error, code, error_code, errorCode, retcode }`.
const cleanCodeCandidate = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return String(value);
  }
  return cleanMessage(value);
};

const extractDataCode = (data: unknown): string | null => {
  if (!data || typeof data !== 'object') {
    return null;
  }

  const record = data as Record<string, unknown>;

  // Gateway error envelopes use `{ error: "ERROR_CODE", message: "..." }`.
  // Treat that canonical string as the code before checking legacy aliases.
  const canonicalError = cleanCodeCandidate(record.error);
  const directCode =
    canonicalError ||
    cleanCodeCandidate(record.code) ||
    cleanCodeCandidate(record.error_code) ||
    cleanCodeCandidate(record.errorCode) ||
    cleanCodeCandidate(record.retcode) ||
    cleanCodeCandidate(record.ret_code);

  if (directCode) {
    return normalizeGatewayErrorCode(directCode);
  }

  return extractDataCode(record.error) || extractDataCode(record.data);
};

// Extract the numeric HTTP status code from `error.status` or `error.response.status`.
const getErrorStatus = (error: unknown): number | undefined => {
  if (!error || typeof error !== 'object') {
    return undefined;
  }

  const record = error as Record<string, unknown>;
  if (typeof record.status === 'number') {
    return record.status;
  }

  const response = record.response;
  if (!response || typeof response !== 'object') {
    return undefined;
  }

  const responseStatus = (response as Record<string, unknown>).status;

  return typeof responseStatus === 'number' ? responseStatus : undefined;
};

// Extract response headers from `error.headers` or `error.response.headers`.
const getErrorHeaders = (error: unknown): Record<string, string> => {
  if (!error || typeof error !== 'object') {
    return {};
  }

  const record = error as Record<string, unknown>;
  if (record.headers && typeof record.headers === 'object') {
    return record.headers as Record<string, string>;
  }

  const response = record.response;
  if (!response || typeof response !== 'object') {
    return {};
  }

  const responseHeaders = (response as Record<string, unknown>).headers;

  return responseHeaders && typeof responseHeaders === 'object'
    ? (responseHeaders as Record<string, string>)
    : {};
};

// Extract the response body payload from `error.data` or `error.response.data`.
const getErrorData = (error: unknown): unknown => {
  if (!error || typeof error !== 'object') {
    return undefined;
  }

  const record = error as Record<string, unknown>;
  if ('data' in record) {
    return record.data;
  }

  const response = record.response;
  if (!response || typeof response !== 'object') {
    return undefined;
  }

  return (response as Record<string, unknown>).data;
};

/** Reads the canonical `{error:"<CODE>"}` code from any trading error shape. */
export const getTradingErrorCode = (error: unknown): string | null =>
  extractDataCode(getErrorData(error));

// Extract the best available raw error message string from `error`.
const getErrorMessage = (error: unknown): string | null => {
  if (!error || typeof error !== 'object') {
    return cleanMessage(error);
  }

  const record = error as Record<string, unknown>;
  return extractDataMessage(getErrorData(error)) || cleanMessage(record.message);
};

/**
 * Parses a `Retry-After` header value into a positive safe integer number of seconds, or `null` if invalid.
 */
export const parseRetryAfterSeconds = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  const seconds = Number(normalized);

  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
};

// Read and parse the `retry-after` header from a response header map.
const getRetryAfterSeconds = (headers: Record<string, string>): number | null =>
  parseRetryAfterSeconds(headers['retry-after']);

// Detect whether an error detail string matches common browser/React Native network or timeout failure phrases.
const looksLikeNetworkFailure = (detail: string | null): boolean => {
  if (!detail) {
    return false;
  }

  const normalized = detail.toLowerCase();

  return [
    'failed to fetch',
    'network request failed',
    'network error',
    'load failed',
    'connection refused',
    'connection reset',
    'timed out',
    'timeout',
    'socket hang up',
  ].some((token) => normalized.includes(token));
};

// Detect whether an error indicates a symbol, account, or broker routing mismatch at the API boundary.
const looksLikeIntegrationFailure = (status: number | undefined, detail: string | null): boolean => {
  const normalized = detail?.toLowerCase() || '';
  if (!normalized) {
    return status === 403;
  }

  return (
    normalized.includes('instrument not found')
    || normalized.includes('unknown symbol')
    || normalized.includes('unsupported symbol')
    || normalized.includes('broker context')
    || normalized.includes('invalid broker')
    || normalized.includes('broker mismatch')
    || normalized.includes('account not found')
    || normalized.includes('invalid account login')
    || normalized.includes('unsupported account')
  );
};

// Build fallback copy when the backend returns a 502+ unavailable response.
const buildBackendUnavailableMessage = (action: TradingAction): string => {
  return `The trading backend returned an unavailable response while trying to ${ACTION_LABELS[action]}.`;
};

// Build honest connection-failure copy when no HTTP response was received.
const buildConnectionFailureMessage = (action: TradingAction): string => {
  return `The app did not receive an HTTP response while trying to ${ACTION_LABELS[action]}. The frontend cannot tell whether the cause is the phone connection, gateway, or trading server.`;
};

// Build integration error copy when the API rejects the symbol, account, or broker routing.
const buildIntegrationMessage = (action: TradingAction, detail: string | null): string => {
  if (detail) {
    return `The request reached the backend, but the API rejected the symbol, account, or broker routing used for ${ACTION_LABELS[action]}. ${detail}`;
  }

  return `The request reached the backend, but the API rejected the symbol, account, or broker routing used for ${ACTION_LABELS[action]}.`;
};

// Build fallback rejection copy when the backend rejects a 4xx trade request without a mapped code.
const buildRejectedMessage = (action: TradingAction, detail: string | null): string => {
  if (detail) {
    return detail;
  }

  if (action === 'place-order') {
    return 'The broker rejected the trade. Check market status, volume, and SL/TP values, then try again.';
  }

  return `The backend rejected the request while trying to ${ACTION_LABELS[action]}.`;
};

/**
 * Structured Error subclass thrown by order and position API clients when a trade HTTP request fails.
 */
export class TradingApiError extends Error {
  status: number;
  data: unknown;
  headers: Record<string, string>;
  response: TradingApiErrorResponse;

  constructor(status: number, data: unknown = {}, headers: Record<string, string> = {}) {
    super(extractDataMessage(data) || `Trading request failed (HTTP ${status})`);
    this.name = 'TradingApiError';
    this.status = status;
    this.data = data;
    this.headers = headers;
    this.response = {
      status,
      data,
      headers,
    };
  }
}

/**
 * Factory helper that creates a `TradingApiError` with HTTP status, parsed body data, and headers.
 */
export const createTradingApiError = (
  status: number,
  data: unknown = {},
  headers: Record<string, string> = {},
) => new TradingApiError(status, data, headers);

/**
 * Creates a `TradingErrorFeedback` object for local frontend state validation errors (before any API call).
 */
export const createFrontendTradingError = (
  title: string,
  message: string,
): TradingErrorFeedback => ({
  origin: 'frontend',
  kind: 'frontend-state',
  title,
  message,
});

/**
 * Classifies any thrown error into a redacted, UI-ready `TradingErrorFeedback` object
 * with an appropriate title, message, origin, and retry-after metadata for trading screens.
 */
export const classifyTradingError = (
  error: unknown,
  options: { action: TradingAction; brokerId?: string },
): TradingErrorFeedback => {
  const status = getErrorStatus(error);
  const headers = getErrorHeaders(error);
  const brokerCode = extractDataCode(getErrorData(error));
  const rawDetail = getErrorMessage(error);

  // Redact any tokens, passwords, or secret query parameters before exposing `detail` to the UI.
  const detail = rawDetail ? redactSensitiveString(rawDetail) : null;
  const retryAfterSeconds = getRetryAfterSeconds(headers);

  const activeBrokerId =
    options.brokerId ?? captureActiveBrokerSession()?.session.brokerId ?? '';

  // 404 NOT_FOUND "Account not found" on POST /orders means account_login is
  // not the session's account (contract 6.1).
  if (
    (brokerCode === 'NOT_FOUND' || status === 404) &&
    detail &&
    /account not found/i.test(detail)
  ) {
    return {
      origin: 'api',
      kind: 'integration',
      title: 'Account Mismatch',
      message: 'The trading account does not match your logged-in account. Log in again and retry.',
      status,
      detail,
    };
  }

  // Handle pending-order cancellation when the order was already triggered or cancelled.
  if (
    options.action === 'cancel-pending-order' &&
    (brokerCode === 'NOT_FOUND' ||
      brokerCode === 'ORDER_ALREADY_PROCESSED' ||
      brokerCode === 'LP_COMMAND_UNSUPPORTED')
  ) {
    return {
      origin: 'backend',
      kind: 'backend-rejection',
      title: 'Order No Longer Pending',
      message: 'Order is no longer pending.',
      status,
      detail,
    };
  }

  // Handle Contract v3 order rate-limiting codes (`ORDER_RATE_LIMITED`, `TOO_MANY_ORDERS`) with a 2s default wait.
  if (brokerCode && ORDER_RATE_LIMIT_CODES.has(brokerCode)) {
    return {
      origin: 'backend',
      kind: 'rate-limit',
      title: 'Rate Limited',
      message: BROKER_ERROR_MESSAGES[brokerCode],
      status,
      retryAfterSeconds: retryAfterSeconds ?? ORDER_RATE_LIMIT_WAIT_SECONDS,
      detail,
      code: brokerCode,
    };
  }

  // Look up the user-friendly message for known Contract v3 gateway error codes.
  const mappedBrokerMessage = brokerCode
    ? brokerCode === 'TRADE_DISABLED' && activeBrokerId === 'orrnn-demo'
      ? 'Trading is temporarily unavailable for this demo broker.'
      : BROKER_ERROR_MESSAGES[brokerCode]
      || (brokerCode.startsWith('INCOMPLETE_')
        ? 'Required trading calculation data is temporarily unavailable. Please try again shortly.'
        : null)
    : null;

  if (brokerCode && mappedBrokerMessage) {
    const sessionCode = SESSION_CODES.has(brokerCode);

    // For a market-closed rejection, a server detail that names the next
    // opening is more useful than the generic mapped copy, so it becomes
    // the message while the mapped title stays "Market Closed".
    const marketClosedMessage =
      brokerCode === 'MARKET_CLOSED' &&
      detail &&
      detail.length >= 20 &&
      /next|reopen|opens?\b/i.test(detail)
        ? detail
        : mappedBrokerMessage;

    return {
      origin: sessionCode ? 'session' : 'backend',
      kind: sessionCode ? 'session-expired' : 'backend-rejection',
      title: sessionCode
        ? 'Session Expired'
        : CODE_TITLES[brokerCode]
          ?? (options.action === 'place-order' ? 'Order Rejected' : 'Request Rejected'),
      message: marketClosedMessage,
      status,
      detail,
      code: brokerCode,
    };
  }

  // Classify HTTP 401 or refresh-token failures as session expiry.
  if (status === 401 || (detail && detail.toLowerCase().includes('refresh token'))) {
    return {
      origin: 'session',
      kind: 'session-expired',
      title: 'Session Expired',
      message: 'Your trading session expired or the refresh token was rejected. Log in again to continue.',
      status,
      detail,
    };
  }

  // Classify generic HTTP 429 rate-limit responses.
  if (status === 429) {
    return {
      origin: 'backend',
      kind: 'rate-limit',
      title: 'Rate Limited',
      message: retryAfterSeconds
        ? `Too many requests were sent to the trading backend. Wait ${retryAfterSeconds} seconds and try again.`
        : 'Too many requests were sent to the trading backend. Wait a moment and try again.',
      status,
      retryAfterSeconds,
      detail,
    };
  }

  // Classify HTTP 499 (`statusClientClosedRequest` — client closed/aborted before response).
  if (status === 499) {
    return {
      origin: 'api',
      kind: 'backend-unavailable',
      title: 'Request Cancelled',
      message: `The request was cancelled before completion while trying to ${ACTION_LABELS[options.action]}. Check your positions before trying again.`,
      status,
      detail,
    };
  }

  // Unknown gateway code: the contract says to show the server `message`.
  if (brokerCode && detail && status !== undefined && status >= 400) {
    return {
      origin: 'backend',
      kind: status >= 500 ? 'backend-unavailable' : 'backend-rejection',
      title: status >= 500
        ? 'Trading Server Error'
        : options.action === 'place-order' ? 'Order Rejected' : 'Request Rejected',
      message: detail,
      status,
      detail,
      code: brokerCode,
    };
  }

  // Classify HTTP 502/503/504 gateway unavailability.
  if (status !== undefined && status >= 502) {
    return {
      origin: 'backend',
      kind: 'backend-unavailable',
      title: 'Trading Server Unavailable',
      message: buildBackendUnavailableMessage(options.action),
      status,
      detail,
    };
  }

  // Classify client-side network failures and request timeouts.
  if (looksLikeNetworkFailure(detail)) {
    const timedOut = Boolean(detail && /timed out|timeout/i.test(detail));

    return {
      origin: 'api',
      kind: 'backend-unavailable',
      title: timedOut ? 'Trading Request Timed Out' : 'Trading Connection Failed',
      message: buildConnectionFailureMessage(options.action),
      status,
      detail,
    };
  }

  // Classify symbol/account/broker routing integration mismatches.
  if (looksLikeIntegrationFailure(status, detail)) {
    return {
      origin: 'api',
      kind: 'integration',
      title: 'Trading Integration Error',
      message: buildIntegrationMessage(options.action, detail),
      status,
      detail,
    };
  }

  // Classify HTTP 500 internal server errors.
  if (status !== undefined && status >= 500) {
    return {
      origin: 'backend',
      kind: 'backend-unavailable',
      title: 'Trading Server Error',
      message: detail || buildBackendUnavailableMessage(options.action),
      status,
      detail,
    };
  }

  // Classify standard 4xx client/business rejections.
  if (status !== undefined && [400, 403, 404, 409, 422].includes(status)) {
    return {
      origin: 'backend',
      kind: 'backend-rejection',
      title: options.action === 'place-order' ? 'Order Rejected' : 'Request Rejected',
      message: buildRejectedMessage(options.action, detail),
      status,
      detail,
    };
  }

  // Fallback for any other unclassified error.
  return {
    origin: 'backend',
    kind: 'unknown',
    title: options.action === 'place-order' ? 'Trade Failed' : 'Request Failed',
    message: detail || `The request failed while trying to ${ACTION_LABELS[options.action]}.`,
    status,
    detail,
  };
};

/**
 * Extracts the "next opening / opens at ..." fragment from a server detail
 * string, or returns `null` when the detail carries no reopening time.
 */
export const extractNextOpeningFragment = (value: unknown): string | null => {
  const text = cleanMessage(value);
  if (!text) return null;
  const match = text.match(/next opening[^.;]*/i) || text.match(/opens?\s+(?:at\s+)?[^.;]*/i);
  const fragment = match?.[0]?.trim();
  return fragment && fragment.length >= 10 ? fragment : null;
};

/**
 * Builds the short reason shown on a failed trade receipt row. Market-closed
 * rejections collapse to "Market closed" plus any next-opening fragment from
 * the server detail; other failures use their concise title (or the first
 * clause of the server detail) so the row never shows only a generic failure
 * word when the server gave a real reason.
 */
export const getTradingErrorReceiptReason = (
  feedback: { title?: string | null; message?: string | null; detail?: string | null; code?: string | null },
): string | undefined => {
  const detail = cleanMessage(feedback.detail);
  const message = cleanMessage(feedback.message);
  const serverText = detail || message;
  const isMarketClosed =
    feedback.code === 'MARKET_CLOSED' ||
    feedback.title === 'Market Closed' ||
    Boolean(serverText && /market(?:\s+is)?\s+closed/i.test(serverText));

  if (isMarketClosed) {
    const fragment = extractNextOpeningFragment(serverText);
    return fragment ? `Market closed · ${fragment}` : 'Market closed';
  }

  const title = cleanMessage(feedback.title);
  if (title && title.length <= 24 && title !== 'Order Rejected' && title !== 'Request Rejected') {
    return title;
  }

  const reasonText = detail || message;
  if (reasonText) {
    const firstClause = reasonText.split(/;/)[0]?.trim() || reasonText;
    const trimmed = firstClause.length > 48 ? `${firstClause.slice(0, 47)}…` : firstClause;
    if (trimmed && trimmed !== 'Order Rejected') return trimmed;
  }

  return title && title !== 'Order Rejected' ? title : undefined;
};

/**
 * Formats a `TradingErrorFeedback` into a single `"Title: Message"` string for compact inline UI banners.
 */
export const formatTradingErrorFeedback = (feedback: TradingErrorFeedback): string => {
  return `${feedback.title}: ${feedback.message}`;
};

/**
 * Returns the human-readable label for a `TradingIssueOrigin` (e.g., `"Backend issue"`).
 */
export const getTradingErrorOriginLabel = (origin: TradingIssueOrigin): string => {
  return ORIGIN_LABELS[origin];
};
