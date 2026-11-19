// =============================================================================
// FILE: src/features/trade/tradeAuthGate.ts
//
// WHAT THIS FILE DOES (in simple words):
// Decides whether the user must sign in before performing a trading action, and
// temporarily holds a single sanitized "pending trade intent" in memory while
// the user goes through the login/demo flow.
//
// HOW IT WORKS:
// - `shouldRequestTradingAuth` verifies that the user is logged in, has a valid
//   numeric account ID and access token, AND that the active broker session
//   matches the selected broker and account. If anything is missing or mismatched,
//   it returns `true` (authentication required).
// - `savePendingTradeAuthIntent` / `consumePendingTradeAuthIntent` store one
//   safe draft note (kind, symbol, side, volume, origin) in `globalThis` memory
//   (never storing passwords, tokens, prices, or execution callbacks) so the app
//   can pre-open the ticket draft once authentication finishes.
// =============================================================================

// Broker identifier for the built-in demo trading server.
export const ORRNN_DEMO_TRADE_BROKER_ID = 'orrnn-demo';

// Sanitized description of the trading action a user attempted before signing in.
export type TradeAuthIntent = Readonly<{
  // In-memory draft context only; never credentials, tickets, prices or callbacks.
  kind: 'trade-tab' | 'history-tab' | 'order-ticket' | 'market-order' | 'pending-order' | 'position-action' | 'bulk-action';
  symbol?: string;
  side?: 'buy' | 'sell';
  volume?: number;
  origin?: 'quotes' | 'chart' | 'trade';
  action?: 'close' | 'modify';
  bulkMode?: 'all' | 'profitable' | 'losing' | 'buy' | 'sell';
}>;

// Auth inputs compared together to confirm persisted login and active broker session match.
export type TradingAuthState = Readonly<{
  selectedBrokerId?: unknown;
  isLoggedIn?: boolean;
  accountId?: unknown;
  accessToken?: unknown;
  activeBrokerId?: unknown;
  activeAccountLogin?: unknown;
  activeAccessToken?: unknown;
}>;

/** Compatibility for existing callers; authentication policy applies to every broker. */
export type OrrnnDemoTradeAuthState = TradingAuthState;

// Module-level in-memory slot storing at most one pending pre-login draft intent.
type TradeAuthGateRuntime = {
  pendingIntent: TradeAuthIntent | null;
};

// Global holder so hot reloads preserve the single pending-intent runtime container.
type TradeAuthGateGlobal = typeof globalThis & {
  __rtx5TradeAuthGateRuntime?: TradeAuthGateRuntime;
};

// Safely trims a string or numeric ID into a normalized string, or returns empty string.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Returns true when the given broker identifier refers to the built-in demo broker.
export function isOrrnnDemoTradeBroker(value: unknown): boolean {
  return value === ORRNN_DEMO_TRADE_BROKER_ID;
}

/**
 * Guest browsing never authorizes account access or order execution. Every
 * broker requires persisted authentication and its matching active session.
 * Broker identifiers are compared for ownership, never checked against a list.
 */
// Returns true when authentication must be requested before allowing any account or order action.
export function shouldRequestTradingAuth(
  state: TradingAuthState,
): boolean {
  if (state.isLoggedIn !== true) {
    return true;
  }

  const accountId = cleanString(state.accountId);
  const brokerId = cleanString(state.selectedBrokerId);

  // Require a positive numeric login ID, tokens on both stores, and exact broker/login ownership match.
  return !(
    brokerId.length > 0
    && accountId.length > 0
    && cleanString(state.accessToken).length > 0
    && cleanString(state.activeBrokerId) === brokerId
    && /^\d+$/.test(accountId) && /[1-9]/.test(accountId)
    && cleanString(state.activeAccountLogin) === accountId
    && cleanString(state.activeAccessToken).length > 0
  );
}

/** Legacy export retained for callers of the original guest implementation. */
export const shouldRequestOrrnnDemoTradeAuth = shouldRequestTradingAuth;

// Whitelists only safe, immutable UI draft fields so sensitive values can never enter pending intent state.
function sanitizeTradeAuthIntent(intent: TradeAuthIntent): TradeAuthIntent {
  const symbol = cleanString(intent.symbol);
  const side = intent.side === 'buy' || intent.side === 'sell' ? intent.side : undefined;
  const origin = intent.origin === 'quotes' || intent.origin === 'chart' || intent.origin === 'trade'
    ? intent.origin
    : undefined;

  const action = intent.action === 'close' || intent.action === 'modify'
    ? intent.action
    : undefined;

  const bulkMode = intent.bulkMode === 'all'
    || intent.bulkMode === 'profitable'
    || intent.bulkMode === 'losing'
    || intent.bulkMode === 'buy'
    || intent.bulkMode === 'sell'
    ? intent.bulkMode
    : undefined;

  return Object.freeze({
    kind: intent.kind,
    ...(symbol ? { symbol } : {}),
    ...(side ? { side } : {}),
    ...(typeof intent.volume === 'number' && Number.isFinite(intent.volume) && intent.volume > 0 ? { volume: intent.volume } : {}),
    ...(origin ? { origin } : {}),
    ...(action ? { action } : {}),
    ...(bulkMode ? { bulkMode } : {}),
  });
}

// Reuse or initialize the shared global runtime holder for pending trade auth intent.
const runtimeGlobal = globalThis as TradeAuthGateGlobal;

const tradeAuthGateRuntime = runtimeGlobal.__rtx5TradeAuthGateRuntime ?? {
  pendingIntent: null,
};

runtimeGlobal.__rtx5TradeAuthGateRuntime = tradeAuthGateRuntime;

// Stores the first sanitized pending intent (keeps an existing one intact if already waiting).
export function savePendingTradeAuthIntent(intent: TradeAuthIntent): TradeAuthIntent {
  if (tradeAuthGateRuntime.pendingIntent) return tradeAuthGateRuntime.pendingIntent;
  const sanitizedIntent = sanitizeTradeAuthIntent(intent);
  tradeAuthGateRuntime.pendingIntent = sanitizedIntent;

  return sanitizedIntent;
}

// Reads the currently stored pre-login intent without clearing it.
export function getPendingTradeAuthIntent(): TradeAuthIntent | null {
  return tradeAuthGateRuntime.pendingIntent;
}

// Reads and clears the stored pre-login intent in one step after login completes.
export function consumePendingTradeAuthIntent(): TradeAuthIntent | null {
  const intent = tradeAuthGateRuntime.pendingIntent;
  tradeAuthGateRuntime.pendingIntent = null;
  return intent;
}

// Discards any stored pre-login intent (e.g., if the user cancels login).
export function clearPendingTradeAuthIntent(): void {
  tradeAuthGateRuntime.pendingIntent = null;
}
