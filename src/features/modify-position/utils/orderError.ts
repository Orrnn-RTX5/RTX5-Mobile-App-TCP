// Pure helpers for turning trading order failures into safe user-facing text.
// These helpers never touch React Native or Expo, so they can run under plain Node tests.

type UnknownRecord = Record<string, unknown>;

// MT5 numeric retcodes mapped to the stable string codes used across the app.
const MT5_RETCODE_NAMES: Record<number, string> = {
  10004: 'REQUOTE',
  10006: 'ORDER_REJECTED',
  10013: 'INVALID_INPUT',
  10014: 'INVALID_VOLUME',
  10015: 'INVALID_PRICE',
  10016: 'INVALID_STOPS',
  10017: 'TRADE_DISABLED',
  10018: 'MARKET_CLOSED',
  10019: 'INSUFFICIENT_MARGIN',
  10021: 'OFF_QUOTES',
  10022: 'INVALID_EXPIRATION',
  10024: 'TOO_MANY_ORDERS',
  10025: 'NO_CHANGES',
  10029: 'RETCODE_FROZEN',
  10030: 'INVALID_FILL',
  10031: 'CONNECTION_LOST',
  10036: 'POSITION_ALREADY_CLOSED',
  10042: 'LONG_ONLY',
  10043: 'SHORT_ONLY',
  10044: 'CLOSE_ONLY',
};

// Plain-English messages for every trading code the order screens understand.
const ORDER_ERROR_MESSAGES: Record<string, string> = {
  INSUFFICIENT_MARGIN:
    'Insufficient margin. You do not have enough funds to open this position.',
  NO_MONEY:
    'Insufficient margin. You do not have enough funds to open this position.',
  MARKET_CLOSED: 'Market is closed. Please try again when trading reopens.',
  OFF_QUOTES:
    'No valid quote available. The market may be closed or prices are unavailable.',
  NO_FRESH_QUOTE:
    'No fresh quote is available. Please wait for updated prices and try again.',
  STALE_QUOTE:
    'The quote is stale. Please wait for updated prices and try again.',
  REQUOTE:
    'The market price changed before execution. Please review the new quote and try again.',
  PRICE_CHANGED:
    'The market price moved while processing your order. Please try again.',
  TOO_MANY_ORDERS:
    'Too many open orders. Close an existing order before placing a new one.',
  TOO_MANY_REQUESTS: 'Too many requests. Please wait a moment and try again.',
  RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
  ORDER_RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
  CLOSE_ONLY: 'This symbol is restricted to closing existing positions only.',
  LONG_ONLY: 'Only Buy (long) orders are permitted for this symbol.',
  SHORT_ONLY: 'Only Sell (short) orders are permitted for this symbol.',
  ACCOUNT_READ_ONLY:
    'Your account is read-only. Trading is not allowed on this login.',
  INVESTOR_READ_ONLY:
    'You are logged in with a read-only (investor) password. Trading is not allowed on this login.',
  TRADE_DISABLED:
    'Trading is disabled for this account group. Please contact your broker.',
  RETCODE_FROZEN: 'The order or position is frozen. Please try again later.',
  MARKET_FROZEN: 'Trading for this symbol is frozen. Please try again later.',
  ORDER_FROZEN: 'This order is frozen and cannot be modified right now.',
  INVALID_STOPS:
    'Invalid Stop Loss or Take Profit distance from the market price. Adjust your levels and try again.',
  INVALID_SL_TP:
    'Invalid Stop Loss or Take Profit levels. Please check your price offsets.',
  INVALID_SL:
    'Invalid Stop Loss level. Check the price side and minimum stop distance, then try again.',
  INVALID_TP:
    'Invalid Take Profit level. Check the price side and minimum stop distance, then try again.',
  PROTECTION_VIOLATION:
    'Stop Loss or Take Profit violates the minimum protection distance. Adjust your levels and try again.',
  STOPS_LEVEL_VIOLATION:
    'Stop Loss or Take Profit violates the minimum protection distance. Adjust your levels and try again.',
  INVALID_VOLUME:
    'Invalid trade volume. Enter a lot size within the symbol limits and step size.',
  INVALID_INPUT:
    'The trade request was invalid. Check the symbol and volume, then try again.',
  INVALID_PRICE: 'Invalid order price. Check the price precision and try again.',
  INVALID_EXPIRATION:
    'Invalid order expiration time. Choose a valid future expiration and try again.',
  INVALID_FILL:
    'The selected execution fill policy is not supported for this symbol.',
  ORDER_REJECTED:
    'The broker rejected the order. Check market status, volume, and SL/TP values, then try again.',
  NO_CHANGES: 'No changes were detected on the order or position.',
  CONNECTION_LOST:
    'Connection to the trading server was lost. Check your connection and try again.',
  POSITION_ALREADY_CLOSED:
    'This position is already closed. Please refresh your positions.',
  POSITION_STATE_CHANGED:
    'This position has changed. Please refresh and review the latest position before trying again.',
  ORDER_ALREADY_PROCESSED:
    'This order has already been processed. Please refresh before trying again.',
  ENGINE_CLOSE_UNAVAILABLE:
    'Close is unavailable right now. Please try again in a moment.',
  ORDER_CONFIRMATION_PENDING:
    'Order confirmation is still pending. Please refresh your positions before trying again.',
  UNAUTHORIZED: 'Invalid session or credentials. Please log in again.',
  SESSION_EXPIRED: 'Your session has expired. Please log in again.',
};

// Codes that mean the broker refused the Stop Loss / Take Profit protection levels.
const PROTECTION_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'INVALID_STOPS',
  'INVALID_SL_TP',
  'PROTECTION_VIOLATION',
  'STOPS_LEVEL_VIOLATION',
]);

// Returns the value only when it is a plain object we can read fields from.
function asRecord(value: unknown): UnknownRecord | null {
  if (value !== null && typeof value === 'object') {
    return value as UnknownRecord;
  }
  return null;
}

// Normalizes one raw code value: numbers map through the MT5 table, text is upper-cased.
function normalizeCodeValue(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const mapped = MT5_RETCODE_NAMES[Math.trunc(value)];
    return mapped ?? String(Math.trunc(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    if (/^\d+$/.test(trimmed)) {
      const mapped = MT5_RETCODE_NAMES[Number(trimmed)];
      return mapped ?? trimmed;
    }
    return trimmed.toUpperCase().replace(/[\s-]+/g, '_');
  }
  return null;
}

// Normalizes one raw status value into an HTTP status number when possible.
function normalizeStatusValue(value: unknown): number | null {
  let parsed: number | null = null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    parsed = Math.trunc(value);
  } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    parsed = Number(value.trim());
  }
  if (parsed === null || parsed < 100 || parsed > 599) {
    return null;
  }
  return parsed;
}

// True when the text looks like a machine code rather than a human sentence.
function looksLikeCode(text: string): boolean {
  return /^[A-Z][A-Z0-9_]{2,}$/.test(text.trim());
}

// Reads a string field, returning null for anything that is not non-empty text.
function readStringField(record: UnknownRecord | null, key: string): string | null {
  if (record === null) {
    return null;
  }
  const value = record[key];
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Pulls the machine error code out of an unknown thrown error or API response.
 * Nested body fields are checked first, then the top-level error fields.
 */
export function extractErrorCode(error: unknown): string | null {
  const root = asRecord(error);
  if (root === null) {
    return null;
  }
  const data = asRecord(root.data);
  const response = asRecord(root.response);
  const responseData = response !== null ? asRecord(response.data) : null;

  const candidates: unknown[] = [
    data?.error,
    data?.code,
    responseData?.error,
    responseData?.code,
    root.code,
    root.error,
    root.retcode,
    data?.retcode,
    responseData?.retcode,
  ];
  for (const candidate of candidates) {
    const normalized = normalizeCodeValue(candidate);
    if (normalized !== null && normalized.length > 0) {
      return normalized;
    }
  }
  return null;
}

/**
 * Pulls the HTTP status number out of an unknown thrown error or API response.
 */
export function extractErrorStatus(error: unknown): number | null {
  const root = asRecord(error);
  if (root === null) {
    return null;
  }
  const data = asRecord(root.data);
  const response = asRecord(root.response);
  const responseData = response !== null ? asRecord(response.data) : null;

  const candidates: unknown[] = [
    response?.status,
    root.status,
    responseData?.status,
    data?.status,
    response?.statusCode,
    root.statusCode,
  ];
  for (const candidate of candidates) {
    const status = normalizeStatusValue(candidate);
    if (status !== null) {
      return status;
    }
  }
  return null;
}

/**
 * Pulls the raw human-readable message out of an unknown error, if one exists.
 * Server body messages win over generic client messages such as "Request failed".
 */
export function extractErrorRawMessage(error: unknown): string | null {
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  const root = asRecord(error);
  if (root === null) {
    return null;
  }
  const data = asRecord(root.data);
  const response = asRecord(root.response);
  const responseData = response !== null ? asRecord(response.data) : null;

  const messageCandidates: Array<string | null> = [
    readStringField(responseData, 'message'),
    readStringField(data, 'message'),
    readStringField(responseData, 'error_message'),
    readStringField(data, 'error_message'),
    readStringField(responseData, 'detail'),
    readStringField(data, 'detail'),
    readStringField(root, 'message'),
    readStringField(responseData, 'error'),
    readStringField(data, 'error'),
    readStringField(root, 'error'),
  ];
  for (const candidate of messageCandidates) {
    if (candidate !== null && !looksLikeCode(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Removes secrets, addresses, and stack traces from a message so it is safe to show.
 * URLs, bearer tokens, signed tokens, host-and-port pairs, and secret query
 * values are stripped, then whitespace is collapsed into single spaces.
 */
export function scrubSensitiveErrorText(message: string): string {
  let cleaned = message;

  // Drop any stack trace tail first so later passes stay simple.
  cleaned = cleaned.replace(/\n\s+at\s+[\s\S]*$/, '');

  // Drop signed tokens (three dot-separated base64url parts starting with eyJ).
  cleaned = cleaned.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '');

  // Drop Authorization bearer values.
  cleaned = cleaned.replace(/\bBearer\s+[A-Za-z0-9._\-+/=]+/gi, '');

  // Drop web socket and web addresses.
  cleaned = cleaned.replace(/wss?:\/\/\S+/gi, '');
  cleaned = cleaned.replace(/https?:\/\/\S+/gi, '');

  // Drop host-and-port pairs, both bracketed IPv6 and dotted IPv4 forms.
  cleaned = cleaned.replace(/\[[0-9a-fA-F:]+\]:\d+/g, '');
  cleaned = cleaned.replace(/\b(?:\d{1,3}\.){3}\d{1,3}:\d+\b/g, '');

  // Drop secret query parameters such as token=... or password=...
  cleaned = cleaned.replace(
    /(?:token|access_token|refresh_token|api_key|apikey|secret|password|auth)=[^&\s]+/gi,
    '',
  );

  // Collapse whitespace and tidy stray separators left behind by removals.
  cleaned = cleaned.replace(/\s+/g, ' ');
  cleaned = cleaned.replace(/\s+([.,;:!?])/g, '$1');
  cleaned = cleaned.replace(/(?:\?\s*)+$/g, '');
  cleaned = cleaned.replace(/^(?:[?&]\s*)+/g, '');
  return cleaned.trim();
}

/**
 * Converts an unknown order failure into one crisp line of plain English.
 * Known codes use friendly copy; anything else uses the scrubbed server detail.
 */
export function formatOrderError(
  error: unknown,
  fallback = 'Order request failed. Please try again.',
): string {
  const code = extractErrorCode(error);
  if (code !== null) {
    const known = ORDER_ERROR_MESSAGES[code];
    if (known !== undefined) {
      return known;
    }
  }

  const rawMessage = extractErrorRawMessage(error);
  if (rawMessage !== null) {
    const scrubbed = scrubSensitiveErrorText(rawMessage);
    // A bare machine code is not a useful message, so fall through to the fallback.
    if (scrubbed.length > 0 && !looksLikeCode(scrubbed)) {
      if (scrubbed.length > 220) {
        return `${scrubbed.slice(0, 217).trimEnd()}...`;
      }
      return scrubbed;
    }
  }
  return fallback;
}

/**
 * True when the failure is a broker refusal of the Stop Loss / Take Profit levels.
 */
export function isProtectionRefusalError(error: unknown): boolean {
  const code = extractErrorCode(error);
  return code !== null && PROTECTION_REFUSAL_CODES.has(code);
}

/**
 * When the broker refused protection levels and we hold a fresh quote, re-check
 * the entered Stop Loss then Take Profit against that quote and surface the
 * first offending level. Otherwise fall back to the standard formatted error.
 */
export function resolveProtectionRefusalMessage(params: {
  error: unknown;
  slVal: number;
  tpVal: number;
  hasFreshQuote: boolean;
  checkViolation: (role: 'SL' | 'TP', price: number) => string | null;
}): string {
  const { error, slVal, tpVal, hasFreshQuote, checkViolation } = params;
  if (isProtectionRefusalError(error) && hasFreshQuote) {
    if (slVal > 0) {
      const slMessage = checkViolation('SL', slVal);
      if (slMessage !== null) {
        return slMessage;
      }
    }
    if (tpVal > 0) {
      const tpMessage = checkViolation('TP', tpVal);
      if (tpMessage !== null) {
        return tpMessage;
      }
    }
  }
  return formatOrderError(error);
}
