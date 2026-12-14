// ============================================================================
// FILE: src/api/ws/quotesSocket/quoteStalenessRecoverySource.test.ts
// ============================================================================
//
// Source-contract tests verifying the market-data staleness recovery fixes in
// `QuotesWebSocketService.ts` and `QuotesScreen.tsx`:
//   1. Unacknowledged symbol subscribes are tracked with send timestamps and
//      resent from the watchdog instead of stalling permanently.
//   2. Per-symbol ordering cursors clear on socket teardown/reconnect and
//      self-heal after sustained consecutive ordering rejections.
//   3. Malformed JSON frames do NOT credit `lastMessageAt` before parsing and
//      trigger an invisible reconnect after consecutive parse failures.
//   4. Healthy exact-duplicate ticks refresh feed liveness without advancing
//      the ordering cursor.
//   5. QuotesScreen does not wipe sticky subscriptions on every dependency
//      change (only on inactive/empty state or actual unmount).
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('QuotesWebSocketService resends unacked subscribes, self-heals ordering cursors, parses before liveness, and refreshes liveness on healthy duplicates', () => {
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // 1. Subscribe resend tracking + watchdog invocation.
  assert.match(quotes, /private pendingSubscribeSentAt: Map<string, number> = new Map\(\);/);
  assert.match(quotes, /this\.resendStalePendingSubscriptions\(now\);/);
  assert.match(quotes, /private resendStalePendingSubscriptions\(now: number\): void/);
  assert.match(quotes, /QUOTE_WS_PENDING_SUBSCRIBE_RESEND_MS/);

  // 2. Ordering cursors clear on every transport reset/reconnect and self-heal on sustained rejections.
  const resetStart = quotes.indexOf('private resetTransportSubscriptionState(): void');
  const resetEnd = quotes.indexOf('public emitTick(', resetStart);
  assert.ok(resetStart >= 0 && resetEnd > resetStart);
  const resetBody = quotes.slice(resetStart, resetEnd);
  assert.match(resetBody, /this\.lastAcceptedTickBySymbol\.clear\(\);/);
  assert.match(resetBody, /this\.orderingRejectionsBySymbol\.clear\(\);/);
  assert.match(resetBody, /this\.pendingSubscribeSentAt\.clear\(\);/);
  assert.match(resetBody, /this\.consecutiveParseErrors = 0;/);
  assert.match(quotes, /tick_cursor_self_healed/);

  // 3. Parse JSON before crediting `lastMessageAt`, and reconnect after consecutive parse errors.
  const onMsgStart = quotes.indexOf('socket.onmessage = (event) =>');
  const onMsgEnd = quotes.indexOf('socket.onclose = (event) =>', onMsgStart);
  assert.ok(onMsgStart >= 0 && onMsgEnd > onMsgStart);
  const onMsgBody = quotes.slice(onMsgStart, onMsgEnd);
  const parseIdx = onMsgBody.indexOf('const payload = JSON.parse(event.data as string);');
  const lastMsgIdx = onMsgBody.indexOf('this.lastMessageAt = now;');
  assert.ok(parseIdx >= 0 && lastMsgIdx > parseIdx, 'JSON.parse must execute before updating lastMessageAt');
  assert.match(onMsgBody, /reason: 'parse_error'/);
  assert.match(onMsgBody, /this\.consecutiveParseErrors >= QUOTE_WS_MAX_CONSECUTIVE_PARSE_ERRORS/);

  // 4. Healthy duplicate ticks refresh feed liveness.
  assert.match(quotes, /if \(result\.reason === 'duplicate'\) \{[\s\S]*reportFeedLocalTick\(identity,/);

  // 5. Platform silent-reconnect, resend, cursor-heal, and low-bandwidth recovery
  //    windows derive from shared quote/feed policy constants (and support env overrides)
  //    instead of hardcoding magic millisecond literals like 20_000 or 30_000.
  assert.match(quotes, /const IOS_QUOTE_WS_SILENT_RECONNECT_MS = readPositiveEnvInt\(\s*'EXPO_PUBLIC_QUOTE_WS_IOS_SILENT_RECONNECT_MS',\s*MARKET_QUOTE_STALE_AFTER_MS,/);
  assert.match(quotes, /const ANDROID_QUOTE_WS_SILENT_RECONNECT_MS = readPositiveEnvInt\(\s*'EXPO_PUBLIC_QUOTE_WS_ANDROID_SILENT_RECONNECT_MS',\s*MARKET_QUOTE_STALE_AFTER_MS,/);
  assert.match(quotes, /const QUOTE_WS_LOW_BANDWIDTH_SILENT_MULTIPLIER =\s*FEED_LOCAL_TICK_STALE_AFTER_LOW_BANDWIDTH_MS \/ FEED_LOCAL_TICK_STALE_AFTER_MS;/);
  assert.match(quotes, /const QUOTE_WS_PENDING_SUBSCRIBE_RESEND_MS = readPositiveEnvInt\(\s*'EXPO_PUBLIC_QUOTE_WS_SUBSCRIBE_RESEND_MS',\s*QUOTE_WS_SILENT_STALE_MS,/);
  assert.doesNotMatch(quotes, /ANDROID_QUOTE_WS_SILENT_RECONNECT_MS\s*=\s*20_000/);
  assert.doesNotMatch(quotes, /platformSilentReconnectMs\s*=\s*isLowBandwidthNetwork\(\)\s*\?\s*30_000/);
});

test('QuotesScreen does not clear sticky subscriptions on dependency-change cleanup', () => {
  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  const anchor = quotesScreen.indexOf('if (!authenticatedQuoteStickyFeedActive || quoteFeedSymbols.length === 0)');
  assert.ok(anchor >= 0);
  const effectSlice = quotesScreen.slice(anchor, anchor + 500);
  assert.match(effectSlice, /quotesWsService\.setSubscriptions\(quoteFeedSymbols\);/);
  assert.match(effectSlice, /useEffect\(\(\) => \(\) => \{\s*quotesWsService\.setSubscriptions\(\[\]\);\s*\}, \[\]\);/);
});
