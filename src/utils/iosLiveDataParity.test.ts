/**
 * ============================================================================
 * FILE: src/utils/iosLiveDataParity.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a static source-code contract test that verifies all live WebSocket
 * services (Quotes, Candles, Account, and Legacy Price sockets) use explicit,
 * strict `wss:` endpoints taken from the immutable active broker session
 * (`captureActiveBrokerSession()`), without synthesizing schemes/hosts or
 * falling back to global `EXPO_PUBLIC_*_WS_URL` environment variables.
 *
 * Why this matters:
 * iOS App Transport Security (ATS) and multi-broker session isolation require
 * every socket connection to use the exact validated `wss://` endpoint from the
 * signed-in broker session.
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to read source files from disk.
import { readFileSync } from 'node:fs';

// Import resolve to build absolute paths from the workspace root.
import { resolve } from 'node:path';

// Import the built-in Node test runner function.
import test from 'node:test';

// Helper to read a project source file as a UTF-8 string.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Test 1: Verify `brokerRouting.ts` accepts only explicit `wss:` endpoints on approved public hostnames.
test('broker routing accepts only explicit TLS endpoints without scheme or host synthesis', () => {
  const source = readSource('src/api/brokerRouting.ts');

  // Verify strict `wss:` URL normalization and explicit feed/trade endpoint resolution without regex scheme replacement.
  assert.match(source, /export const normalizeBrokerWssUrl/);
  assert.match(source, /normalizeStrictServiceUrl\(value, 'wss:'\)/);
  assert.match(source, /!isMatchingServiceProtocol\(url\.protocol, protocol, url\.hostname\)/);
  assert.match(source, /if \(!isLoopbackBridgeHost\(hostname\)\) return false;/);
  assert.match(source, /!isApprovedPublicHostname\(url\.hostname\)/);
  assert.match(source, /const feed = resolveExplicitEndpoint\(\[record\.feed_wss_url, record\.feed_ws_url\], 'wss:'\)/);
  assert.match(source, /const trade = resolveExplicitEndpoint\(\[record\.trade_wss_url, record\.trade_ws_url\], 'wss:'\)/);
  assert.doesNotMatch(source, /replace\(\/\^https:|replace\(\/\^http:|replace\(\/\^ws:/);
});

// Test 2: Verify Quotes and Candles WebSocket services read their URLs exclusively from the active broker session.
test('quote and candle sockets use the exact immutable active-session endpoints', () => {
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const candles = readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts');
  const candleProtocol = readSource('src/domain/candles/ws/candlesSocketProtocol.ts');

  // Verify QuotesWebSocketService captures the active broker session and does not fall back to env vars.
  assert.match(quotes, /captureActiveBrokerSession\(\)/);
  assert.match(quotes, /brokerApi\.getQuoteWebSocketUrl\(\)/);
  assert.match(quotes, /isActiveBrokerSessionCurrent\(identity\)/);
  assert.doesNotMatch(quotes, /EXPO_PUBLIC_QUOTES_WS_URL|DEFAULT_QUOTES_WS_URL|appendFeedAuthToWsUrl/);

  // Verify CandlesWebSocketService resolves `tradeWsBase` from the active broker session without env fallbacks.
  assert.match(candleProtocol, /resolveCandlesWsUrl = \([\s\S]*normalizeBrokerWssUrl\(exactTradeWsBase\)/);
  assert.match(candles, /captureActiveBrokerSession\(\)/);
  assert.match(candles, /resolveCandlesWsUrl\(capture\.session\.tradeWsBase\)/);
  assert.match(candles, /brokerApi\.getWebSocketUrl\(\)/);
  assert.match(candles, /isActiveBrokerSessionCurrent\(identity\)/);
  assert.doesNotMatch(candles, /EXPO_PUBLIC_CANDLES_WS_URL|DEFAULT_CANDLES_WS_URL/);
});

// Test 3: Verify `accountSocket.ts` uses only the active broker session's WebSocket URL.
test('account socket has no global or environment fallback outside the active session', () => {
  const source = readSource('src/api/ws/accountSocket.ts');

  assert.match(source, /captureActiveBrokerSession\(\)/);
  assert.match(source, /resolveAccountWsSession\(captureActiveBrokerSession\(\)\)/);
  assert.match(source, /brokerApi\.getWebSocketUrl\(\)/);
  assert.match(source, /isActiveBrokerSessionCurrent\(session\.identity\)/);
  assert.doesNotMatch(source, /DEFAULT_ACCOUNT_WS_URL|EXPO_PUBLIC_ACCOUNT_WS_URL|buildBrokerWsUrl/);
});

// Test 4: Verify `socket.ts` (legacy price socket) uses only `session.tradeWsBase` from the active session.
test('legacy price socket has no synthesized or global fallback endpoint', () => {
  const source = readSource('src/api/ws/socket.ts');

  assert.match(source, /captureActiveBrokerSession\(\)/);
  assert.match(source, /session\.tradeWsBase/);
  assert.match(source, /isActiveBrokerSessionCurrent\(identity\)/);
  assert.doesNotMatch(source, /EXPO_PUBLIC_WS_URL|buildBrokerWsUrl|wss:\/\/backend\.orrnn\.com/);
});
