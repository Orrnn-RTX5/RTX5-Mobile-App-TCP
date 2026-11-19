// ============================================================================
// FILE: src/api/tradeIdempotency.ts
// PURPOSE: Generates and validates client-side idempotency identifiers
//          (`client_order_id` and `Idempotency-Key`) for server-side trade
//          mutations (`POST /orders`, `POST /positions/{ticket}/close`, and
//          pending order mutations).
//
// WHAT IT DOES IN THE UI:
//   - Prevents accidental duplicate market orders or duplicate position closes
//     when a user taps "Buy" / "Sell" / "Close Position" on the Order Ticket,
//     Chart one-click bar, or Trade Position sheet during a flaky mobile network
//     connection or 202 command reconciliation poll.
// ============================================================================

/**
 * Idempotency identifiers for server-side trade mutations.
 *
 * Backend contract v3 (section 6.0):
 * - The `Idempotency-Key` header is IGNORED by the gateway. BrokerAPI still
 *   injects it (harmless, optional), but it gives no duplicate protection.
 * - Real idempotency is the body field `client_order_id`, honoured only by
 *   `POST /orders` and `POST /positions/{ticket}/close`.
 * - Format: `^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$`.
 * - The same id with a different body returns `409 IDEMPOTENCY_CONFLICT`.
 * - Pending orders have no idempotency at all: never auto-retry them after a
 *   network error; re-read the pending list instead.
 */

// Monotonic 12-bit sequence counter mixed into the fallback UUID v4 generator to prevent same-millisecond collisions.
let fallbackSequence = 0;

/** Server-side validation pattern for `client_order_id` (contract 6.0). */
export const CLIENT_ORDER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/;

/**
 * Type guard verifying that `value` is a string matching `CLIENT_ORDER_ID_PATTERN` (8 to 64 characters).
 */
export const isValidClientOrderId = (value: unknown): value is string =>
  typeof value === 'string' && CLIENT_ORDER_ID_PATTERN.test(value);

// Strip query strings, origins, `/api/v2` prefixes, and trailing slashes to produce a canonical route path.
const normalizedPath = (endpoint: string): string => {
  const withoutQuery = endpoint.split(/[?#]/, 1)[0] || '';
  const relativePath = /^https?:\/\//i.test(withoutQuery)
    ? new URL(withoutQuery).pathname
    : withoutQuery;

  const withLeadingSlash = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
  const withoutApiPrefix = withLeadingSlash.replace(/^\/api\/v2(?=\/|$)/, '');

  return (withoutApiPrefix.replace(/\/+$/, '') || '/');
};

/** Returns the key prefix for the five trade mutation routes, if applicable. */
export const getTradeIdempotencyAction = (endpoint: string, method: string): string | null => {
  const path = normalizedPath(endpoint);
  const normalizedMethod = method.toUpperCase();

  // Market order placement: `POST /orders` -> `'order'`.
  if (normalizedMethod === 'POST' && path === '/orders') return 'order';

  // Pending order placement: `POST /orders/pending` -> `'pending'`.
  if (normalizedMethod === 'POST' && path === '/orders/pending') return 'pending';

  // Position close: `POST /positions/{ticket}/close` -> `'close-{ticket}'`.
  const closeMatch = normalizedMethod === 'POST'
    ? path.match(/^\/positions\/([^/]+)\/close$/)
    : null;

  if (closeMatch) return `close-${closeMatch[1]}`;

  // Pending order modify (`PUT`) or cancel (`DELETE`): `/orders/pending/{ticket}`.
  const pendingTicketMatch = path.match(/^\/orders\/pending\/([^/]+)$/);
  if (pendingTicketMatch && normalizedMethod === 'PUT') return `pending-modify-${pendingTicketMatch[1]}`;
  if (pendingTicketMatch && normalizedMethod === 'DELETE') return `pending-cancel-${pendingTicketMatch[1]}`;

  // All other routes do not use trade mutation idempotency keys.
  return null;
};

// Sanitize an action prefix string to lowercase alphanumeric/hyphen characters.
const normalizeAction = (action: string): string => {
  const normalized = action
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || 'trade';
};

// Generate `length` lowercase hexadecimal characters using `Math.random()`.
const randomHex = (length: number): string => {
  let out = '';
  while (out.length < length) {
    out += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  }

  return out.slice(0, length);
};

/**
 * RFC 4122 v4-shaped UUID. Uses Web Crypto when the runtime provides it; the
 * fallback stays dependency free for React Native runtimes without it and
 * mixes time + a process sequence into the random bits so two ids generated
 * in the same millisecond never collide.
 */
export const createUuidV4 = (): string => {
  // Prefer native `crypto.randomUUID()` when available.
  const runtimeCrypto = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (typeof runtimeCrypto?.randomUUID === 'function') {
    try {
      const value = runtimeCrypto.randomUUID();
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
        return value.toLowerCase();
      }
    } catch {
      // Fall through to the RN-safe fallback below.
    }
  }

  // Advance the 12-bit sequence counter and mix current timestamp hex into the node segment.
  fallbackSequence = (fallbackSequence + 1) % 0x1000;
  const timeHex = Date.now().toString(16).padStart(12, '0').slice(-12);
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16);

  return [
    randomHex(8),
    randomHex(4),
    `4${fallbackSequence.toString(16).padStart(3, '0')}`,
    `${variant}${randomHex(3)}`,
    timeHex,
  ].join('-');
};

/**
 * Header-style key kept for the optional `Idempotency-Key` header and for
 * pending-order bookkeeping. It always satisfies CLIENT_ORDER_ID_PATTERN for
 * the short action prefixes used in this app.
 */
export const createTradeIdempotencyKey = (action: string): string =>
  `${normalizeAction(action)}-${createUuidV4()}`;

/** `ord-<uuidv4>` for `POST /orders` (40 characters — fits 40-byte 0x38 slot). */
export const createMarketOrderClientOrderId = (): string =>
  `ord-${createUuidV4()}`;

/**
 * `cls-<ticketTail>-<hex>` for `POST /positions/{ticket}/close` (<= 37 chars — fits 40-byte 0x38 slot).
 */
export const createClosePositionClientOrderId = (ticket: string | number): string => {
  // Require a positive numeric broker ticket string.
  const ticketText = String(ticket).trim();
  if (!/^\d+$/.test(ticketText)) {
    throw new TypeError('A close client_order_id requires a numeric broker ticket.');
  }

  // Keep at most the last 8 digits of the ticket so the full ID fits within the 40-byte binary TCP slot.
  const ticketTail = ticketText.slice(-8);
  const candidate = `cls-${ticketTail}-${randomHex(24)}`;
  if (!CLIENT_ORDER_ID_PATTERN.test(candidate)) {
    return `cls-${createUuidV4()}`;
  }

  return candidate;
};
