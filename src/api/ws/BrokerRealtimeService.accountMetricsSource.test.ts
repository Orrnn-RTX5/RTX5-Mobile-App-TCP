/**
 * ============================================================================
 * TEST FILE: BrokerRealtimeService.accountMetricsSource.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It guards the design of the trading socket service (BrokerRealtimeService):
 *     - the trading socket never handles live prices,
 *     - it subscribes to positions, metrics and orders, one channel per
 *       message, and never to the deals channel,
 *     - a closed position (not the deals channel) starts the history refresh,
 *     - the socket is reopened with the new token after every token refresh,
 *     - socket position rows are filtered and never delete positions,
 *     - history refreshes are narrow, combined and tied to the current session,
 *     - an opened or increased position refreshes only the deals,
 *     - account numbers are read by one shared helper.
 *
 * HOW THESE TESTS WORK (important, they are unusual)
 *   These tests do NOT run the service. They read source files as plain text
 *   and check, with patterns (regular expressions, the code between two
 *   slashes), that certain lines are there or are NOT there. The files read
 *   are: the service file, the old socket file, the trade socket protocol
 *   file, the broker API file, and three query files.
 *   Because of this, a change in the exact writing of a checked line fails a
 *   test, even when the behaviour is the same. A comment in those source files
 *   can break a check too (for example a comment that contains a forbidden
 *   name). So comments in those files must describe code in words, never copy it.
 *   Some checks cut the text of one method out first (from the start of that
 *   method to the start of the next one) and look only inside that part.
 *
 * HOW TO READ A TEST
 *   - "assert.match(text, pattern)" means: the pattern must be found in the text
 *   - "assert.doesNotMatch(text, pattern)" means: it must NOT be found
 *   - "assert.equal(a, b)" means: a must be equal to b (used to count matches)
 *   - in a pattern, a run of "[\s\S]*" means "any text in between"
 */

// Node's built-in tools: compare values, read files, build paths, register tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads the trading socket service file as plain text (fresh for each test).
const source = () => readFileSync(resolve(process.cwd(), 'src/api/ws/BrokerRealtimeService.ts'), 'utf8');

// RULE: the trading socket never owns live prices (quotes, ticks) or profit that
// is calculated from ticks. Prices come only from the feed socket.
test('broker realtime never owns executable quote or tick-derived PnL state', () => {
  // Read the service file and the old socket file as text.
  const brokerRealtimeSource = source();
  const legacySocketSource = readFileSync(resolve(process.cwd(), 'src/api/ws/socket.ts'), 'utf8');

  // No tick or quote handling in either file ...
  assert.doesNotMatch(brokerRealtimeSource, /ticks\.|handleTick|setQuote|calculateFloatingPnlFromTick|setInstrumentSpecs/);
  assert.doesNotMatch(legacySocketSource, /setQuote|extendActiveCandlesFromQuoteTick/);

  // ... and the old socket file keeps the note that says why.
  assert.match(legacySocketSource, /Quote channels are disabled; executable quotes use \/ws\/feed only/);
});

// RULE: the service subscribes to positions, metrics and orders (no deals), sends
// one channel per subscribe message, and reads every message with the frame reader.
test('broker realtime subscribes to positions, metrics and orders (no deals) with singular channel messages', () => {
  // Read the service file and the trade socket protocol file as text.
  const brokerRealtimeSource = source();
  const protocolSource = readFileSync(resolve(process.cwd(), 'src/api/ws/tradeSocketProtocol.ts'), 'utf8');

  // The protocol file: the exact list of channel kinds, the exact channel name
  // line, and no deals entry at the end of a list.
  assert.match(protocolSource, /TRADE_SOCKET_CHANNEL_PREFIXES = \['positions', 'metrics', 'orders', 'drawings'\] as const/);
  assert.match(protocolSource, /channel: `\$\{prefix\}\.\$\{login\}`/);
  assert.doesNotMatch(protocolSource, /'deals'\]/);

  // The service builds its subscribe messages with the protocol helper and
  // sends one subscribe message per channel (never a list of channels).
  assert.match(brokerRealtimeSource, /buildTradeSocketSubscriptionMessages\(accountLogin\)/);
  assert.doesNotMatch(brokerRealtimeSource, /ACTIVE_TRADE_CHANNELS/);
  assert.match(brokerRealtimeSource, /this\.activeChannels\.forEach\(\(channel\) => \{[\s\S]*this\.send\(\{ action: 'subscribe', channel \}\)/);
  assert.doesNotMatch(brokerRealtimeSource, /action: 'subscribe',[\s\S]{0,80}channels:/);

  // Old defaults (a fixed symbol and timeframe, a history channel) are gone.
  assert.doesNotMatch(brokerRealtimeSource, /const DEFAULT_SYMBOL = 'EURUSD'/);
  assert.doesNotMatch(brokerRealtimeSource, /const DEFAULT_TIMEFRAME = 'M1'/);
  assert.doesNotMatch(brokerRealtimeSource, /ACTIVE_TRADE_CHANNELS = \[[^\]]*'history'/);

  // Old deals and history channel messages are still recognised if they arrive.
  assert.match(brokerRealtimeSource, /channel\.startsWith\('deals\.'\)/);
  assert.match(brokerRealtimeSource, /channel\.startsWith\('history\.'\)/);

  // The position object is looked for in three fields, in this order.
  assert.match(brokerRealtimeSource, /asRecord\(record\.position\) \?\?[\s\S]*asRecord\(record\.item\) \?\?[\s\S]*asRecord\(record\.data\)/);
  assert.match(brokerRealtimeSource, /this\.invalidateLifecycleQueries\(eventName, identity\)/);

  // Every message goes through the frame reader: pong and ack are only proof of
  // life, errors are reported, and the data comes from the right place.
  assert.match(brokerRealtimeSource, /const frame = parseTradeSocketFrame\(record\)/);
  assert.match(brokerRealtimeSource, /frame\.kind === 'pong' \|\| frame\.kind === 'ack'/);
  assert.match(brokerRealtimeSource, /frame\.kind === 'error'/);
  assert.match(brokerRealtimeSource, /const data = frame\.nested \? frame\.envelope : frame\.payload/);

  // The keep-alive ping is sent.
  assert.match(brokerRealtimeSource, /this\.send\(\{ action: 'ping' \}\)/);
});

// RULE: now that the deals channel is gone, a closed position event is the
// signal to reload the trade history.
test('position_closed replaces the deals channel as the history refresh signal', () => {
  const brokerRealtimeSource = source();

  // A history-changing event (or an old history message) schedules a history
  // refresh with the right scope.
  assert.match(
    brokerRealtimeSource,
    /isHistoryChangingPositionEvent\(eventName\) \|\|\s*isHistoryPayloadEvent\(channel, eventName, statusName\)\s*\) \{\s*this\.scheduleHistoryQueryInvalidation\(identity, historyInvalidationScopeFor\(eventName\)\)/,
  );

  // A closed event is handled by the closed-position method.
  assert.match(
    brokerRealtimeSource,
    /positionEventKind === 'closed'[\s\S]*this\.handlePositionClosed\(closedRow, identity\)/,
  );

  // Cut out the text of the closed-position method (up to the next method).
  const closedStart = brokerRealtimeSource.indexOf('private handlePositionClosed(');
  const closedEnd = brokerRealtimeSource.indexOf('private handleProtectionTriggered(', closedStart);
  const closed = brokerRealtimeSource.slice(closedStart, closedEnd);

  // Inside it: netting closes keep the position, other closes end the
  // "closing..." state, and the lifecycle data is refreshed.
  assert.match(closed, /closeReason !== 'netting_close' && closeReason !== 'netting_reverse'/);
  assert.match(closed, /finishOptimisticClose\(ticket\)/);
  assert.match(closed, /this\.invalidateLifecycleQueryRoots\(identity\)/);

  // A partial close or an account event asks the server for the true list.
  assert.match(
    brokerRealtimeSource,
    /positionEventKind === 'partial_close' \|\| positionEventKind === 'account'[\s\S]*schedulePositionsReconciliation\(identity\)/,
  );

  // The lifecycle refresh reaches the history roots the queries actually use.
  // (The history source tag is threaded through: 'trade' by default, and
  // 'reconnect' from the socket-open path for the 15 s throttle.)
  assert.match(
    brokerRealtimeSource,
    /private invalidateLifecycleQueryRoots\([\s\S]*?this\.scheduleHistoryQueryInvalidation\(identity, historyScope, historySource\)/,
  );

  // The three history cache names in the service ...
  assert.match(
    brokerRealtimeSource,
    /const HISTORY_CACHE_KEYS = \[\s*'positionHistory',\s*'deals',\s*'accountDeals',\s*\] as const/,
  );

  // ... must be the same names the query files really use.
  const readQuery = (name: string) =>
    readFileSync(resolve(process.cwd(), 'src/query', `${name}.ts`), 'utf8');
  assert.match(readQuery('positions'), /export const POSITION_HISTORY_KEY = 'positionHistory'/);
  assert.match(readQuery('deals'), /export const DEALS_KEY = 'deals'/);
  assert.match(readQuery('deals'), /export const ACCOUNT_DEALS_KEY = 'accountDeals'/);
  assert.match(readQuery('dealsHistory'), /\['accountDeals', cacheNamespace,/);
});

// RULE: the server checks the token only when the socket opens, so after every
// token refresh the socket is reopened with the new token.
test('trade socket reconnects with the rotated token after every credential refresh', () => {
  // Read the service file and the broker API file as text.
  const brokerRealtimeSource = source();
  const brokerApiSource = readFileSync(resolve(process.cwd(), 'src/api/brokerApi.ts'), 'utf8');

  // The refresh path commits every rotated token through the active-session
  // store, which emits `credentials_updated` to subscribers.
  assert.match(brokerApiSource, /updateActiveBrokerSessionCredentials\(identity,/);

  // The service listens to the session store and reconnects on that event.
  assert.match(
    brokerRealtimeSource,
    /subscribeActiveBrokerSession\(\(event\) => \{[\s\S]*shouldCycleTradeSocketForSessionEvent\(event, this\.shouldReconnect\)[\s\S]*this\.reconnect\(\);/,
  );

  // A refresh that comes while the socket is still opening is remembered and
  // handled once the opening is done.
  assert.match(brokerRealtimeSource, /if \(this\.isOpening\) \{\s*this\.pendingCredentialCycle = true;/);
  assert.match(brokerRealtimeSource, /this\.consumePendingCredentialCycle\(\) \|\|/);

  // The URL (and its token) is resolved fresh for every open.
  assert.match(brokerRealtimeSource, /const wsUrl = await brokerApi\.getWebSocketUrl\(\)/);
});

// RULE: socket position batches are filtered first, versioned SL/TP is preserved
// while unversioned protection is hint-only, delta batches preserve missing rows,
// authoritative `positions_snapshot` removes closed ghosts, and `update_kind === 'pnl'`
// ticks are display-only without triggering REST reconcile storms.
test('broker realtime position batches filter rows, preserve versioned SL/TP, honor authoritative snapshots, and keep pnl ticks display-only', () => {
  const brokerRealtimeSource = source();

  // Rows are filtered against the current positions. Thrown-away rows make the
  // service ask the server for the true list.
  assert.match(brokerRealtimeSource, /filterRealtimePositionRows\([\s\S]*positionsState\.positions/);
  assert.match(brokerRealtimeSource, /rejectedRows > 0[\s\S]*schedulePositionsReconciliation\(identity\)/);

  // Stop loss / take profit changes notify modify hints, and unversioned
  // rows strip protection while versioned rows preserve SL/TP and side `type`.
  assert.match(brokerRealtimeSource, /notifyModifyPositionSocketHint\(/);
  assert.match(brokerRealtimeSource, /acceptedRows\.map\(stripUnversionedPositionProtection\)/);

  // Delta batches keep missing existing positions; authoritative `positions_snapshot`
  // removes closed ghosts and clears optimistic creation holds.
  assert.match(brokerRealtimeSource, /const isAuthoritativeSnapshot = positionEventKind === 'snapshot'/);
  assert.match(
    brokerRealtimeSource,
    /preserveMissingExisting:\s*false,\s*clearClientCreatedAtOnAbsence:\s*true/,
  );
  assert.match(brokerRealtimeSource, /preserveMissingExisting:\s*true/);

  // Unversioned protection fields and status-like fields are stripped; `type` (position side) is preserved.
  assert.match(brokerRealtimeSource, /price_sl: _priceSl[\s\S]*price_tp: _priceTp/);
  assert.match(
    brokerRealtimeSource,
    /status: _status[\s\S]*position_state: _positionState[\s\S]*action: _action[\s\S]*event: _event/,
  );

  // `update_kind === 'pnl'` ticks are display-only and skip REST reconciliation / lifecycle invalidation.
  assert.match(brokerRealtimeSource, /const isPnlDisplayOnlyRow =/);
  assert.match(
    brokerRealtimeSource,
    /const isPnlDisplayOnlyBatch =\s*acceptedRows\.length > 0 && acceptedRows\.every\(isPnlDisplayOnlyRow\)/,
  );

  // A row that says the position ended asks for the true list and a history
  // refresh (for a batch and for a single row).
  assert.match(
    brokerRealtimeSource,
    /acceptedRows\.some\(isTerminalPositionUpdate\)[\s\S]*schedulePositionsReconciliation\(identity\)[\s\S]*scheduleHistoryQueryInvalidation\(identity\)/,
  );

  assert.match(
    brokerRealtimeSource,
    /isTerminalPositionUpdate\(acceptedRows\[0\]\)[\s\S]*schedulePositionsReconciliation\(identity\)[\s\S]*scheduleHistoryQueryInvalidation\(identity\)/,
  );

  // When the batch has no event name, the name is taken from its envelope.
  assert.match(
    brokerRealtimeSource,
    /this\.invalidateLifecycleQueries\([\s\S]*eventName \|\| normalizeEventName\(envelope\?\.event \?\? envelope\?\.type \?\? envelope\?\.action\)[\s\S]*identity/,
  );

  // Requests for the true list are at most one every 5 seconds.
  assert.match(brokerRealtimeSource, /POSITIONS_RECONCILE_COOLDOWN_MS = 5_000/);
});

// RULE: history refreshes are narrow (only the history caches), combined
// (many events give one refresh), and tied to the current session.
test('deal and close freshness invalidation is narrow, coalesced, and session fenced', () => {
  const brokerRealtimeSource = source();

  // Only the three history caches are refreshed.
  assert.match(
    brokerRealtimeSource,
    /const HISTORY_CACHE_KEYS = \[[\s\S]*'positionHistory'[\s\S]*'deals'[\s\S]*'accountDeals'[\s\S]*\] as const/,
  );

  // Events within 250 ms are combined, and refreshes are at least 1 s apart.
  assert.match(brokerRealtimeSource, /HISTORY_INVALIDATION_COALESCE_MS = 250/);
  assert.match(brokerRealtimeSource, /HISTORY_INVALIDATION_COOLDOWN_MS = 1_000/);

  // Old history messages schedule a refresh, but control messages (ack, ping,
  // subscribe, ...) never count as history.
  assert.match(
    brokerRealtimeSource,
    /isHistoryPayloadEvent\(channel, eventName, statusName\)[\s\S]*scheduleHistoryQueryInvalidation\(identity\)/,
  );

  assert.match(
    brokerRealtimeSource,
    /SOCKET_CONTROL_EVENT_PATTERN\.test\(eventName\)[\s\S]*SOCKET_CONTROL_EVENT_PATTERN\.test\(statusName\)/,
  );

  // A new request while a refresh waits or runs only sets a "pending" flag.
  assert.match(
    brokerRealtimeSource,
    /historyInvalidationPending = true;[\s\S]*historyInvalidationTimer \|\| this\.historyInvalidationInFlight/,
  );

  // Before refreshing, the socket, the account and the session must all still
  // be the current ones.
  assert.match(
    brokerRealtimeSource,
    /this\.ws !== socket[\s\S]*sameIdentity\(getActiveBrokerSessionIdentity\(capture\.session\), identity\)[\s\S]*sameOwnerStamp\(this\.activeOwnerStamp, ownerStamp\)[\s\S]*isActiveBrokerSessionOwnerStampCurrent\(ownerStamp\)/,
  );

  // The refresh is limited to the cache names of this session, and it cancels
  // a load that is still running.
  assert.match(
    brokerRealtimeSource,
    /roots\.map\(\(root\) => appQueryClient\.invalidateQueries\([\s\S]*queryKey: \[root, capture\.session\.cacheNamespace\][\s\S]*cancelRefetch: true/,
  );

  // When a refresh ends and another one is pending, the next one is started.
  assert.match(
    brokerRealtimeSource,
    /finally \{[\s\S]*epoch !== this\.historyInvalidationEpoch[\s\S]*historyInvalidationPending[\s\S]*armHistoryQueryInvalidation/,
  );

  // Closing the socket and tearing the service down both cancel waiting work.
  assert.ok(
    (brokerRealtimeSource.match(/this\.clearHistoryQueryInvalidation\(\)/g) ?? []).length >= 2,
    'socket close and teardown must both cancel pending history work',
  );
});

// RULE: an opened or increased position refreshes only the deals. It never starts
// the expensive reload of the closed-position history.
test('an opened or increased position refreshes deals only, never the closed-position history walk', () => {
  const brokerRealtimeSource = source();

  // Each closed-history request is journaled by the gateway ("Position history
  // loaded"), so an entry must not trigger that multi-request walk.
  assert.match(
    brokerRealtimeSource,
    /const ENTRY_DEAL_CACHE_KEYS = \[\s*'deals',\s*'accountDeals',\s*\] as const/,
  );

  // An entry-only event gives the narrow scope; everything else the full scope.
  assert.match(
    brokerRealtimeSource,
    /const historyInvalidationScopeFor = \(eventName: string\): HistoryInvalidationScope =>\s*isEntryOnlyPositionEvent\(eventName\) \? 'entry-deals' : 'all'/,
  );

  // Only the two paths that know the event name narrow the scope.
  assert.equal(
    (brokerRealtimeSource.match(/historyInvalidationScopeFor\(eventName\)/g) ?? []).length,
    2,
  );

  assert.match(
    brokerRealtimeSource,
    /this\.invalidateLifecycleQueryRoots\(identity, historyInvalidationScopeFor\(eventName\)\)/,
  );

  // Every other caller (close, protection trigger, terminal row, reconnect)
  // keeps the full refresh through the default scope.
  assert.match(brokerRealtimeSource, /scope: HistoryInvalidationScope = 'all',/);
  assert.match(brokerRealtimeSource, /historyScope: HistoryInvalidationScope = 'all',/);

  // Cut out the closed-position and SL/TP methods (up to the batch method).
  const closedStart = brokerRealtimeSource.indexOf('private handlePositionClosed(');
  const closedEnd = brokerRealtimeSource.indexOf('private applyRealtimePositionsBatch(', closedStart);
  const closeAndProtection = brokerRealtimeSource.slice(closedStart, closedEnd);

  // Both of them use the full refresh.
  assert.equal(
    (closeAndProtection.match(/this\.invalidateLifecycleQueryRoots\(identity\);/g) ?? []).length,
    2,
    'position_closed and SL/TP triggers refresh closed-position history',
  );

  // One closing event widens the whole coalesced batch back to every root.
  assert.match(
    brokerRealtimeSource,
    /if \(scope === 'all'\) \{[\s\S]{0,120}this\.historyInvalidationCoversClosedPositions = true;/,
  );

  // The flag chooses between all history caches and only the deal caches.
  assert.match(
    brokerRealtimeSource,
    /const roots: readonly string\[\] = this\.historyInvalidationCoversClosedPositions\s*\? HISTORY_CACHE_KEYS\s*: ENTRY_DEAL_CACHE_KEYS;/,
  );

  // The flag is consumed by its flush and cleared with the socket, so it can
  // never leak into a later batch.
  assert.equal(
    (brokerRealtimeSource.match(/this\.historyInvalidationCoversClosedPositions = false;/g) ?? []).length,
    3,
  );
});

// RULE: account numbers from the socket are read by the one shared helper, which
// knows every field name the server uses.
test('broker realtime delegates account payloads to the shared alias-safe normalizer', () => {
  const brokerRealtimeSource = source();

  // The shared helper is imported, used, and its result is merged in.
  assert.match(
    brokerRealtimeSource,
    /import \{ extractLiveAccountMetrics \} from '\.\/accountSocket\.helpers'/,
  );

  assert.match(
    brokerRealtimeSource,
    /const extractedMetrics = extractLiveAccountMetrics\(data\)/,
  );

  assert.match(brokerRealtimeSource, /\.\.\.\(extractedMetrics \?\? \{\}\)/);
});
