/**
 * ============================================================================
 * TEST FILE: socketSessionIsolationSource.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It checks that every socket stays inside ONE login session. A user can
 *   log out, switch broker or switch account while sockets are still open.
 *   Data of the old session must never reach the new one. So the sockets
 *   must:
 *     - connect only to the exact address of the active session (never a
 *       built, guessed, saved or default address),
 *     - drop every event of an old socket or an old session before writing
 *       anything,
 *     - stop retrying when the server rejects the login.
 *   It also checks the candle address rules, the feed health check, and two
 *   position rules of the main trading socket.
 *
 * HOW THIS KIND OF TEST WORKS (IMPORTANT)
 *   These tests do NOT run the socket code. They read other source files as
 *   plain text and check that text with regular expressions (search
 *   patterns). Because of this, the code AND the comments in the checked
 *   files must keep the checked patterns:
 *     - a comment that names a forbidden word breaks a "must not contain"
 *       check, even though it is only a comment;
 *     - one check allows at most 220 characters between two pieces of code,
 *       so a long comment placed between them breaks the check.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "source(path)" reads one file of the project as text
 *   - "assert.match(text, pattern, file)" means: the text MUST contain the
 *     pattern (the file name is shown when it fails)
 *   - "assert.doesNotMatch(text, pattern)" means: the text must NOT contain it
 *   - "text.slice(start, end)" cuts out one part of a file (one method)
 *   - "indexOf" finds where a piece of text starts (-1 means not found)
 */

// Node's built-in tools: "assert" compares values, "readFileSync" reads a
// file, "resolve" builds a full path, "test" registers one test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads one project file (path from the project root) as plain text.
const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The four sockets that are NOT the price socket: the old general socket,
// the account socket, the main trading socket and the candle socket.
const socketFiles = [
  'src/api/ws/socket.ts',
  'src/api/ws/accountSocket.ts',
  'src/api/ws/BrokerRealtimeService.ts',
  'src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts',
] as const;

// RULE: each of these sockets gets its address only from the broker API for
// the active session. No address from user settings, no address built by
// hand, no address from the environment file, and no default address.
test('non-quote sockets resolve only the immutable active trading endpoint', () => {
  // Check the four files one by one.
  for (const file of socketFiles) {
    // Read the file as text.
    const contents = source(file);

    // It asks the broker API for the socket address.
    assert.match(contents, /brokerApi\.getWebSocketUrl\(\)/, file);

    // It checks that the session is still the current one.
    assert.match(contents, /isActiveBrokerSessionCurrent/, file);

    // It never uses other address sources (old code that must not return).
    assert.doesNotMatch(contents, /useUserPreferences|brokerServerUrl|buildBrokerWsUrl/, file);
    assert.doesNotMatch(contents, /EXPO_PUBLIC_(?:WS|ACCOUNT_WS|CANDLES_WS)|DEFAULT_[A-Z_]*WS/, file);
  }
});

// RULE: every socket event first checks "is this still my socket and still
// the current session?" and drops the event if not, before writing any data.
test('socket callbacks reject old broker/account/epoch captures before writes', () => {
  // Check the four files one by one.
  for (const file of socketFiles) {
    // Read the file as text.
    const contents = source(file);

    // The file works with a saved session identity.
    assert.match(contents, /getActiveBrokerSessionIdentity|ActiveBrokerSessionIdentity|AccountWsSession/, file);

    // Somewhere the "not my socket" check is followed, within 220
    // characters, by the "current session" check.
    assert.match(
      contents,
      /this\.ws !== socket[\s\S]{0,220}isActiveBrokerSessionCurrent/,
      file,
    );

    // Each message is checked against the broker, account and session.
    assert.match(contents, /payloadMatchesSocketIdentity/, file);
  }

  // The main trading socket also uses an owner stamp (a mark of the exact
  // login it was opened for) and checks that stamp.
  const brokerRealtime = source('src/api/ws/BrokerRealtimeService.ts');
  assert.match(brokerRealtime, /captureActiveBrokerSessionOwnerStamp/);
  assert.match(brokerRealtime, /isActiveBrokerSessionOwnerStampCurrent\(ownerStamp\)/);
});

// RULE: when the server closes a socket because it rejected the login, the
// socket checks the close code (and then stops retrying).
test('non-quote sockets stop reconnecting on authentication close codes', () => {
  // Check the four files one by one.
  for (const file of socketFiles) {
    // Read the file as text.
    const contents = source(file);

    // The close handler passes the close code to the shared login check.
    assert.match(contents, /isSocketAuthenticationFailure\(event\?\.code\)/, file);
  }
});

// RULE: the candle socket accepts only the exact secure (wss) address of
// the active session. There is no shared backup address.
test('candle protocol accepts exact WSS only and has no shared fallback', () => {
  // The candle address rules file, read as text.
  const protocol = source('src/domain/candles/ws/candlesSocketProtocol.ts');

  // The exact trading socket address goes through the secure address check.
  assert.match(protocol, /normalizeBrokerWssUrl\(exactTradeWsBase\)/);

  // No fixed backup server, no built address, no address from settings.
  assert.doesNotMatch(protocol, /backend\.orrnn\.com|buildBrokerWsUrl|normalizeConfiguredWsUrl/);
});

// RULE: the gateway health check calls the exact status address of the
// active session, and ignores an answer that arrives after a session change.
test('gateway health uses the exact active feedStatusUrl and rejects stale responses', () => {
  // The health check file, read as text.
  const health = source('src/api/health.ts');

  // The status address comes from the active session snapshot,
  assert.match(health, /const statusUrl = capture\.session\.feedStatusUrl/);

  // and exactly that address is called (with a time limit).
  assert.match(health, /timedFetch\(statusUrl/);

  // The answer is used only while the session is still current.
  assert.match(health, /isActiveBrokerSessionCurrent\(identity\)/);

  // No general health path, no built address, no address from settings.
  assert.doesNotMatch(health, /apiClient\('\/health'\)|buildBrokerHealthUrl|brokerServerUrl/);
});

// RULE: when a stop loss or take profit closes a position, the trading
// socket first marks that exact ticket as finished ("tombstone": it must not
// come back), then tells the modify-position helper, and only then plans a full check
// of the positions list with the server. Each event is handled only once.
test('protection terminal handling tombstones its exact ticket before reconciliation', () => {
  // The main trading socket file, read as text.
  const brokerRealtime = source('src/api/ws/BrokerRealtimeService.ts');

  // Cut out the handler: from its start up to the next method.
  const handlerStart = brokerRealtime.indexOf('private handleProtectionTriggered(');
  const handlerEnd = brokerRealtime.indexOf(
    'private applyRealtimePositionsBatch(',
    handlerStart,
  );

  // Both markers were found.
  assert.notEqual(handlerStart, -1);
  assert.notEqual(handlerEnd, -1);
  const handler = brokerRealtime.slice(handlerStart, handlerEnd);

  // The modify-position helper is told about this one ticket of this account.
  assert.match(
    handler,
    /notifyModifyPositionSocketHint\(\s*\[terminalEvent\.ticket\],\s*identity\.accountLogin,\s*\)/,
  );

  // The positions store marks this ticket as finished.
  assert.match(
    handler,
    /usePositionsState\.getState\(\)\.finishOptimisticClose\(terminalEvent\.ticket\)/,
  );

  // An event seen before is skipped; a new one is remembered.
  assert.match(
    handler,
    /processedTerminalEvents\.has\(dedupeKey\)[\s\S]*return true;[\s\S]*processedTerminalEvents\.add\(dedupeKey\)/,
  );

  // The handler must not write a position update itself.
  assert.doesNotMatch(
    handler,
    /applyRealtimePositionUpdate|stripUnversionedPositionProtection|upsertPosition/,
  );

  // Order check 1: mark the ticket finished BEFORE telling the modify-position helper.
  assert.ok(
    handler.indexOf('finishOptimisticClose(terminalEvent.ticket)') <
      handler.indexOf('notifyModifyPositionSocketHint('),
  );

  // Order check 2: tell the modify-position helper BEFORE planning the full check.
  assert.ok(
    handler.indexOf('notifyModifyPositionSocketHint(') <
      handler.indexOf('schedulePositionsReconciliation(identity)'),
  );
});

// RULE: a planned full check of the positions list belongs to the socket and
// the owner stamp that planned it. If the socket or the login changed before
// the timer fires, the old plan does nothing.
test('queued position reconciliation is bound to the current socket and owner stamp', () => {
  // The main trading socket file, read as text.
  const brokerRealtime = source('src/api/ws/BrokerRealtimeService.ts');

  // Cut out the planning method: from its start up to the next method.
  const reconcileStart = brokerRealtime.indexOf(
    'private schedulePositionsReconciliation(',
  );

  const reconcileEnd = brokerRealtime.indexOf(
    'private clearPositionsReconcileTimer(',
    reconcileStart,
  );

  // Both markers were found.
  assert.notEqual(reconcileStart, -1);
  assert.notEqual(reconcileEnd, -1);
  const reconcile = brokerRealtime.slice(reconcileStart, reconcileEnd);

  // It saves the current socket and owner stamp when it plans.
  assert.match(reconcile, /const socket = this\.ws/);
  assert.match(reconcile, /const ownerStamp = this\.activeOwnerStamp/);

  // It compares the saved socket and stamp with the ones of the plan.
  assert.match(
    reconcile,
    /this\.positionsReconcileSocket === socket/,
  );

  assert.match(
    reconcile,
    /sameOwnerStamp\(this\.positionsReconcileOwnerStamp, ownerStamp\)/,
  );

  assert.match(
    reconcile,
    /sameOwnerStamp\(this\.activeOwnerStamp, ownerStamp\)/,
  );

  // It checks that the stamp still belongs to the current login.
  assert.match(
    reconcile,
    /isActiveBrokerSessionOwnerStampCurrent\(ownerStamp\)/,
  );

  // When the timer fires it checks that the socket did not change.
  assert.match(
    reconcile,
    /this\.ws !== socket[\s\S]*this\.positionsReconcileSocket !== socket/,
  );

  // A timer that was replaced by a newer one does nothing.
  assert.match(
    reconcile,
    /this\.positionsReconcileTimer !== reconcileTimer[\s\S]*return;/,
  );
});
