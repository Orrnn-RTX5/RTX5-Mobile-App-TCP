// ============================================================================
// FILE: src/api/watchlist.test.ts
// PURPOSE: Unit tests for `isWatchlistAddAccepted` in `src/api/watchlist.ts`
//          verifying that 2xx status codes and legacy duplicate 400 responses
//          are accepted as success, while 401/403/404/500 responses fail.
// NOTE: This is a test file and does not directly interact with the UI.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner.
import test from 'node:test';

// Import watchlist add status predicate under test.
import { isWatchlistAddAccepted } from './watchlist';

// Verify Contract v3 200 OK (as well as 201 and 204) are accepted when adding a symbol to the watchlist.
test('watchlist add accepts 200 {status:"added"} even for an existing symbol', () => {
  // Contract v3: POST /watchlist/{symbol} -> 200 {"symbol","status":"added"}.
  assert.equal(isWatchlistAddAccepted(200), true);
  assert.equal(isWatchlistAddAccepted(201), true);
  assert.equal(isWatchlistAddAccepted(204), true);
});

// Verify legacy servers returning HTTP 400 when a symbol is already in the watchlist are treated as a no-op success.
test('watchlist add still tolerates the legacy duplicate 400', () => {
  assert.equal(isWatchlistAddAccepted(400), true);
});

// Verify auth, permission, missing route, and server errors are rejected.
test('watchlist add surfaces real failures', () => {
  assert.equal(isWatchlistAddAccepted(401), false);
  assert.equal(isWatchlistAddAccepted(403), false);
  assert.equal(isWatchlistAddAccepted(404), false);
  assert.equal(isWatchlistAddAccepted(500), false);
});
