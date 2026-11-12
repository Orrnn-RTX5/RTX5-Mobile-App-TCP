// =============================================================================
// FILE: tradingAccess.ts
//
// WHAT IT DOES
// The safety gate for TRADING. No order may be sent until it passes.
//   1. acceptTradingHydration - after login, checks that the first data (who
//      is logged in, the account, the symbols) belongs to this session, and
//      then "unlocks" trading for it.
//   2. assertTradingSession - checks that this session may trade right now.
//   3. assertOrderReadiness - checks one order just before it is sent.
// Each check throws an error with a clear message when something is wrong;
// the order is then NOT sent.
//
// WORDS USED
//   hydration = filling the app with the first data after login
//   investor  = a read-only login (it can look, but can not trade)
//   namespace = the cache "folder" name of one session
// =============================================================================

// Active-session tools. They also let this file hear when the session changes.
import { captureActiveBrokerSession, subscribeActiveBrokerSession, getActiveBrokerSessionIdentity, updateActiveBrokerSessionCredentials } from '../state/activeBrokerSession';
// Checks whether a server reply says "investor (read-only) login".
import { isInvestorReadOnlySession } from '../api/investorSession';
// Gets the list of rows out of a reply.
import { publicRows } from '../api/orrnnDemoPublicMarket';
// Reads the latest live price used for orders.
import { readExecutionQuote } from '../market/executionQuoteSource';
// Decides whether that price is fresh enough to trade on.
import { resolveQuoteActionAvailability } from '../market/quoteIntegrity';
// Symbol and volume rules (see tradingPolicy.ts).
import { checkOrderPolicy } from './tradingPolicy';
// The unlocked data: which session, its symbols and its account.
// null = trading is locked.
let hydrated: { namespace: string; instruments: Record<string, unknown>[]; account: any } | null = null;
// When the session changes in any way other than a token renewal, lock
// trading again.
subscribeActiveBrokerSession(event => { if (event.type !== 'credentials_updated') hydrated = null; });
// UNLOCK: called when the first three answers have arrived. Gives back true
// if trading was unlocked.
export function acceptTradingHydration(namespace: string, me: any, account: any, catalog: unknown): boolean {
  // All of these must be true, otherwise trading stays locked:
  //   - a session is active, and it is the same session
  //   - "me" and the account exist, and the account login is ours
  //   - if a reply names a broker or a login, it must be ours
  const active = captureActiveBrokerSession();
  if (!active || active.session.cacheNamespace !== namespace || !me || !account || String(account.login ?? account.account_login) !== active.session.accountLogin ||
    me.broker_id !== undefined && me.broker_id !== active.session.brokerId || account.broker_id !== undefined && account.broker_id !== active.session.brokerId ||
    me.account_login !== undefined && String(me.account_login) !== active.session.accountLogin) return false;
  // There must be at least one symbol.
  const instruments = publicRows(catalog, 'instruments'); if (!instruments.length) return false;
  // Hydrated permissions can further restrict a session; they never promote an investor login.
  // If the server says this is a read-only (investor) login, mark the session
  // as read-only. This can only make things stricter, never looser.
  if (!active.session.investor && (isInvestorReadOnlySession(me) || isInvestorReadOnlySession(account))) {
    updateActiveBrokerSessionCredentials(getActiveBrokerSessionIdentity(active.session), active.credentials, { investor: true });
  }
  // Unlock: remember the data for this session.
  hydrated = { namespace, account, instruments }; return true;
}
// CHECK THE SESSION. Throws an error if this session can not trade now.
export function assertTradingSession(namespace: string) {
  const active = captureActiveBrokerSession();
  // There must be an active, matching session with a token, and a numeric
  // login that is not all zeros.
  if (!active || active.session.cacheNamespace !== namespace || !active.credentials.accessToken || !/^\d+$/.test(active.session.accountLogin) || !/[1-9]/.test(active.session.accountLogin)) throw new Error('A current trading session is required.');
  // Read-only logins can not trade.
  if (active.session.investor) throw new Error('Investor sessions are read-only.');
  // The login must not have expired.
  if (active.credentials.expiresAt && Date.parse(active.credentials.expiresAt) <= Date.now()) throw new Error('The trading session has expired.');
  // The first data must have arrived for this session.
  if (hydrated?.namespace !== namespace) throw new Error('Account and trading policy are still loading.');
  // The account must not be disabled, blocked or closed.
  if (hydrated.account.trade_enabled === false || hydrated.account.trading_enabled === false || ['disabled', 'blocked', 'closed'].includes(String(hydrated.account.status).toLowerCase())) throw new Error('Trading is disabled for this account.');
}
// The order endpoint owns final market/margin acceptance. The ticket prepares
// those previews before enabling Buy/Sell; submission rechecks local state only.
// CHECK ONE ORDER, just before it is sent.
export function assertOrderReadiness(namespace: string, body: any): void {
  // First, the session check above.
  assertTradingSession(namespace);
  // Find the order's symbol in the unlocked symbol list.
  const symbol = String(body?.symbol ?? '');
  const instrument = hydrated!.instruments.find(row => row.symbol === symbol);
  // There must be a fresh price that allows trading.
  const quote = readExecutionQuote(namespace, symbol);
  const availability = resolveQuoteActionAvailability(quote);
  if (!availability.allowed) throw new Error('A fresh executable quote is required.');
  // Symbol rules, volume rules and account rules (see tradingPolicy.ts).
  const policyError = checkOrderPolicy(instrument, Number(body.volume ?? body.lots), body.side, hydrated!.account);
  // A rule was broken: stop with its message.
  if (policyError) throw new Error(policyError);
}
