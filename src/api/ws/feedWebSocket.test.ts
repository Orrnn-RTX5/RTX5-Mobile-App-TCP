/**
 * ============================================================================
 * TEST FILE: feedWebSocket.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests feedWebSocket.ts, the one place that opens a price feed socket.
 *   On a phone the socket must be opened with an EMPTY Origin header (the
 *   feed refuses the automatic one). On web the browser's own Origin is kept.
 *   The last test reads the two price socket services as plain text and
 *   checks that both open their socket only through this helper.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - "assert.match / doesNotMatch(text, /pattern/)" means: the text must /
 *     must not contain the pattern
 *   - instead of a real socket, a fake socket builder is used that only
 *     writes down the arguments it was given
 */

// Node's built-in tools: "assert" checks values, "readFileSync" reads a file,
// "resolve" builds a full file path, "test" registers one test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The helper under test and the headers it sends on a phone.
import { createFeedWebSocket, FEED_SOCKET_HEADERS } from './feedWebSocket.ts';

// What the fake socket builder writes down for every socket it "opens".
type Captured = { url: string; protocols: unknown; options: unknown };

// Makes a fake socket builder. Each time it is used, it adds the address,
// the sub-protocols and the options it got to the given list. Nothing is
// really opened.
const fakeWebSocket = (captured: Captured[]) =>
  class {
    constructor(url: string, protocols?: unknown, options?: unknown) {
      captured.push({ url, protocols, options });
    }
  } as unknown as Parameters<typeof createFeedWebSocket>[2];

// RULE: on android and ios the socket is opened with no sub-protocol and
// with an empty origin header, so the automatic Origin is not sent.
test('native feed sockets override the automatic Origin with an empty one', () => {
  // React Native adds `Origin: https://<host>` unless an origin header is
  // supplied; Orrnn's /ws/feed answers that with 403 origin_not_allowlisted.
  const captured: Captured[] = [];

  // Open one fake socket on android and one on ios.
  createFeedWebSocket('wss://service.orrnn.com/ws/feed', 'android', fakeWebSocket(captured));
  createFeedWebSocket('wss://trivanta.orrnn.com/ws/feed', 'ios', fakeWebSocket(captured));

  // The shared headers hold one empty origin.
  assert.deepEqual(FEED_SOCKET_HEADERS, { origin: '' });

  // Both calls got no sub-protocol (null) and the empty origin header.
  for (const call of captured) {
    assert.equal(call.protocols, null);
    assert.deepEqual(call.options, { headers: { origin: '' } });
  }
});

// RULE: on web only the address is given; the browser sets the Origin itself.
test('web feed sockets keep the browser-controlled Origin', () => {
  const captured: Captured[] = [];
  createFeedWebSocket('wss://service.orrnn.com/ws/feed', 'web', fakeWebSocket(captured));

  // Exactly one call, with the address and nothing else.
  assert.deepEqual(captured, [{
    url: 'wss://service.orrnn.com/ws/feed',
    protocols: undefined,
    options: undefined,
  }]);
});

// RULE: both price socket services (guest and logged-in) open their socket
// only through the safe helper, never with the plain socket builder.
test('both quote feed transports open their sockets through the Origin-safe factory', () => {
  // Check each of the two service files.
  for (const path of [
    'src/api/ws/orrnnDemoPublicMarketSocket.ts',
    'src/api/ws/quotesSocket/QuotesWebSocketService.ts',
  ]) {
    // Read the file as plain text.
    const source = readFileSync(resolve(process.cwd(), path), 'utf8');

    // It must call the safe helper with the address and the platform name...
    assert.match(source, /createFeedWebSocket\((?:socketUrl|url), Platform\.OS\)/, path);

    // ...and must never build a plain socket itself.
    assert.doesNotMatch(source, /new WebSocket\(/, path);
  }
});
