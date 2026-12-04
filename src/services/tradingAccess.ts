// =============================================================================
// FILE: src/services/tradingAccess.ts
//
// WHAT THIS FILE DOES:
//   Enforces the pre-trade safety gate before any order or position mutation
//   is transmitted:
//     1. `acceptTradingHydration(namespace, me, account, catalog)`: Verifies
//        that the hydrated `/auth/me`, `/account/{login}`, and `/instruments`
//        snapshots match the active broker session identity, promotes
//        `investor: true` if either snapshot indicates a read-only investor
//        login, and unlocks trading for `namespace`.
//     2. `assertTradingSession(namespace)`: Verifies that `namespace` matches
//        the active session, has a non-empty non-expired token, is not an
//        investor session, has completed hydration, and is not disabled/blocked.
//     3. `assertOrderReadiness(namespace, body)`: Runs `assertTradingSession`,
//        verifies a fresh live WebSocket execution quote via
//        `resolveQuoteActionAvailability`, and validates symbol/volume/account
//        rules via `checkOrderPolicy`.
//
// WHAT THIS DOES IN THE UI:
//   - If an order or position action is attempted when trading is locked,
//     read-only, expired, or lacking a fresh quote, these functions throw clear
//     user-facing `Error` messages displayed by Order Ticket and Quick Trade
//     error banners/alerts.
//   - When `acceptTradingHydration` detects an investor account, it updates
//     `active.session.investor = true` so `useInvestorReadOnlySession` hides or
//     disables trade-execution controls in the UI.
// =============================================================================

// Active broker session readers, subscription listener, and credential/investor flag updater.
import { captureActiveBrokerSession, subscribeActiveBrokerSession, getActiveBrokerSessionIdentity, updateActiveBrokerSessionCredentials } from '../state/activeBrokerSession';

// Helper that inspects `/auth/me` or `/account/{login}` payloads for read-only investor permissions.
import { isInvestorReadOnlySession } from '../api/investorSession';

// Tier-1 Bar Replay kill-switch: synchronously blocks all live trading sessions during replay.
import { assertLiveOrdersAllowed } from '../features/bar-replay/liveOrderGuard';

// Helper that extracts an array of rows from a catalog response or wrapper object.
import { publicRows } from '../api/orrnnDemoPublicMarket';

// Reader that fetches the latest live quote for `(namespace, symbol)`.
import { readExecutionQuote } from '../market/executionQuoteSource';

// Validator that checks whether a quote is live, fresh, and executable.
import { resolveQuoteActionAvailability } from '../market/quoteIntegrity';

// Per-symbol, side, volume, and account policy validator.
import { checkOrderPolicy } from './tradingPolicy';

// Holds the currently unlocked trading hydration state (`null` whenever locked or logged out).
let hydrated: { namespace: string; instruments: Record<string, unknown>[]; account: any } | null = null;

// Automatically lock trading (`hydrated = null`) on any session transition other than a token rotation (`credentials_updated`).
subscribeActiveBrokerSession(event => { if (event.type !== 'credentials_updated') hydrated = null; });

// Validates the three core startup snapshots against the active session and unlocks trading for `namespace`.
export function acceptTradingHydration(namespace: string, me: any, account: any, catalog: unknown): boolean {
  // Require an active session matching `namespace`, valid `me` and `account` objects, and matching `broker_id`/`account_login` fields.
  const active = captureActiveBrokerSession();
  if (!active || active.session.cacheNamespace !== namespace || !me || !account || String(account.login ?? account.account_login) !== active.session.accountLogin ||
    me.broker_id !== undefined && me.broker_id !== active.session.brokerId || account.broker_id !== undefined && account.broker_id !== active.session.brokerId ||
    me.account_login !== undefined && String(me.account_login) !== active.session.accountLogin) return false;

  // Require a non-empty instrument catalog.
  const instruments = publicRows(catalog, 'instruments'); if (!instruments.length) return false;

  // Hydrated permissions can further restrict a session; they never promote an investor login.
  if (!active.session.investor && (isInvestorReadOnlySession(me) || isInvestorReadOnlySession(account))) {
    updateActiveBrokerSessionCredentials(getActiveBrokerSessionIdentity(active.session), active.credentials, { investor: true });
  }

  // Store the validated hydration snapshot for `namespace` and return `true`.
  hydrated = { namespace, account, instruments }; return true;
}

// Throws a user-facing `Error` if `namespace` is not currently authorized to execute trades.
export function assertTradingSession(namespace: string) {
  assertLiveOrdersAllowed('trading-session');
  const active = captureActiveBrokerSession();

  // Require an active session matching `namespace` with a non-empty access token and a non-zero numeric login.
  if (!active || active.session.cacheNamespace !== namespace || !active.credentials.accessToken || !/^\d+$/.test(active.session.accountLogin) || !/[1-9]/.test(active.session.accountLogin)) throw new Error('A current trading session is required.');

  // Block read-only investor sessions.
  if (active.session.investor) throw new Error('Investor sessions are read-only.');

  // Block expired access tokens.
  if (active.credentials.expiresAt && Date.parse(active.credentials.expiresAt) <= Date.now()) throw new Error('The trading session has expired.');

  // Block if core hydration (`acceptTradingHydration`) has not yet succeeded for `namespace`.
  if (hydrated?.namespace !== namespace) throw new Error('Account and trading policy are still loading.');

  // Block if the hydrated account is marked disabled, blocked, or closed.
  if (hydrated.account.trade_enabled === false || hydrated.account.trading_enabled === false || ['disabled', 'blocked', 'closed'].includes(String(hydrated.account.status).toLowerCase())) throw new Error('Trading is disabled for this account.');
}

// The order endpoint owns final market/margin acceptance. The ticket prepares
// those previews before enabling Buy/Sell; submission rechecks local state only.
export function assertOrderReadiness(namespace: string, body: any): void {
  // Step 1: Verify the session itself is unlocked and eligible to trade.
  assertTradingSession(namespace);

  // Step 2: Look up the target symbol in the hydrated instrument catalog.
  const symbol = String(body?.symbol ?? '');
  const instrument = hydrated!.instruments.find(row => row.symbol === symbol);

  // Step 3: Require a fresh, executable live WebSocket quote for `symbol`.
  const quote = readExecutionQuote(namespace, symbol);
  const availability = resolveQuoteActionAvailability(quote);
  if (!availability.allowed) throw new Error('A fresh executable quote is required.');

  // Step 4: Validate symbol trade mode, direction, volume limits/step, and account status via `checkOrderPolicy`.
  const policyError = checkOrderPolicy(instrument, Number(body.volume ?? body.lots), body.side, hydrated!.account);
  if (policyError) throw new Error(policyError);
}
