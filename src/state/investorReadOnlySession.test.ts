// ============================================================================
// FILE: src/state/investorReadOnlySession.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit and source-contract tests for investor (read-only) session handling
//   across `activeBrokerSession.ts`, `activeBrokerSessionStorage.ts`,
//   `investorReadOnlySession.ts`, `investorSession.ts`, and trade UI entry points:
//     1. Sessions default to `investor: false` (trading enabled), and activating
//        with `investor: true` sets `isActiveSessionInvestorReadOnly()` to `true`.
//     2. A token refresh returning `investor: true` updates the active session's
//        `investor` flag in-place without changing its `cacheNamespace`.
//     3. Session manifests persist `investor: true` and restore legacy or
//        non-boolean `investor` values as `false`.
//     4. Verifies that all 6 trade UI entry points (`TradeScreen`,
//        `OrderTicketScreen`, `ClosePositionScreen`, `BulkOperationScreen`,
//        `ModifyPositionScreen`, and `ChartTradeButtonsFeature`) consult
//        `useInvestorReadOnlySession()`.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Synchronous file reader for checking trade screen source contracts.
import { readFileSync } from 'node:fs';

// Path resolver from Node's `path` module.
import { resolve } from 'node:path';

// Built-in Node.js test runner.
import test from 'node:test';

// Active broker session lifecycle functions under test.
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  updateActiveBrokerSessionCredentials,
} from './activeBrokerSession';

// Active broker session manifest persistence helpers under test.
import {
  createActiveBrokerSessionManifest,
  parseActiveBrokerSessionManifest,
} from './activeBrokerSessionStorage';

// Active session investor read-only selector under test.
import { isActiveSessionInvestorReadOnly } from './investorReadOnlySession';
import {
  dismissInvestorPasswordPrompt,
  getInvestorPasswordPromptVisible,
  requestInvestorPasswordPrompt,
  subscribeInvestorPasswordPrompt,
} from './investorPasswordPrompt';

// Raw API payload parser for the `investor` / `login_type` flag.
import { readInvestorSessionFlag } from '../api/investorSession';

// Refresh response normalizer from `brokerApi.ts`.
import { normalizeBrokerRefreshResponse } from '../api/brokerApi';

// Sample valid session activation input fixture.
const sessionInput = {
  brokerId: 'broker-a',
  accountLogin: '10001',
  apiBase: 'https://services.broker-a.com/api/v2',
  feedWsBase: 'wss://services.broker-a.com/ws/feed',
  tradeWsBase: 'wss://services.broker-a.com/ws/v2',
  feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
  servicesDomain: 'services.broker-a.com',
  configVersion: 'cfg-1',
};

// Sample valid credentials fixture.
const credentials = {
  accessToken: 'access-a',
  refreshToken: 'refresh-a',
  expiresAt: '2099-01-01T00:00:00.000Z',
};

// Reset active broker session state before every test.
test.beforeEach(() => __resetActiveBrokerSessionForTests());

// Test 1: Default sessions allow trading (`investor: false`), while `investor: true` sessions are read-only.
test('sessions default to trading-enabled and an investor login is read-only', () => {
  // Activate without specifying `investor` -> defaults to `false`.
  activateBrokerSession(beginActiveBrokerSessionTransition(), sessionInput, credentials);
  assert.equal(captureActiveBrokerSession()?.session.investor, false);
  assert.equal(isActiveSessionInvestorReadOnly(), false);

  // Activate with `investor: true` -> `isActiveSessionInvestorReadOnly()` returns `true`.
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    { ...sessionInput, investor: true },
    credentials,
  );

  assert.equal(isActiveSessionInvestorReadOnly(), true);
});

// Test 2: Refreshing credentials with `investor: true` updates the in-memory session flag without rotating `cacheNamespace`.
test('refresh investor:true marks the same session read-only without a new namespace', () => {
  const capture = activateBrokerSession(beginActiveBrokerSessionTransition(), sessionInput, credentials);

  // Normalize a simulated refresh response carrying `investor: true`.
  const normalized = normalizeBrokerRefreshResponse({
    access_token: 'access-b',
    refresh_token: 'refresh-b',
    expires_at: 4_102_444_800,
    investor: true,
  });

  assert.equal(normalized.investor, true);

  // Apply rotated credentials and the updated `investor` flag to the active session.
  assert.equal(updateActiveBrokerSessionCredentials(
    getActiveBrokerSessionIdentity(capture.session),
    { ...credentials, accessToken: 'access-b' },
    { investor: normalized.investor },
  ), true);

  const current = captureActiveBrokerSession();

  // Session is now marked read-only while preserving its original `cacheNamespace`.
  assert.equal(current?.session.investor, true);
  assert.equal(current?.session.cacheNamespace, capture.session.cacheNamespace);
  assert.equal(isActiveSessionInvestorReadOnly(), true);

  // A refresh body without investor/login_type keeps the current flag.
  assert.equal(readInvestorSessionFlag({ access_token: 'x' }), undefined);
  assert.equal(readInvestorSessionFlag({ login_type: 'master' }), false);
});

// Test 3: Manifests persist `investor: true` and coerce missing or non-boolean values to non-investor.
test('manifest persists investor and older manifests restore as not investor', () => {
  // Manifest created with `investor: true` round-trips with `investor === true`.
  const investorManifest = createActiveBrokerSessionManifest({ ...sessionInput, investor: true });
  assert.equal(parseActiveBrokerSessionManifest(JSON.stringify(investorManifest))?.investor, true);

  // Manifest created without `investor` omits the field and restores with `investor !== true`.
  const legacy = createActiveBrokerSessionManifest(sessionInput);
  assert.equal('investor' in legacy, false);
  const restored = parseActiveBrokerSessionManifest(JSON.stringify(legacy));
  assert.ok(restored);
  assert.notEqual(restored.investor, true);

  // Non-boolean `investor` values (`'yes'`, `1`, `null`, `{ nested: true }`) never restore as `true`.
  for (const garbage of ['yes', 1, null, { nested: true }]) {
    assert.notEqual(
      parseActiveBrokerSessionManifest(JSON.stringify({ ...legacy, investor: garbage }))?.investor,
      true,
    );
  }
});

// Test 4: Every trade UI screen/component calls `useInvestorReadOnlySession()`.
test('trade entry points consult the investor read-only hook', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
  for (const path of [
    'src/features/trade/TradeScreen/TradeScreen.tsx',
    'src/features/trade/OrderTicketScreen.tsx',
    'src/features/trade/ClosePositionScreen.tsx',
    'src/features/trade/BulkOperationScreen.tsx',
    'src/features/trade/ModifyPositionScreen.tsx',
    'src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx',
  ]) {
    assert.match(read(path), /useInvestorReadOnlySession\(\)/, path);
  }
});

// Test 5: Investor mode keeps Buy/Sell visible and triggers the One-Click-style "Master Password Required" popup.
test('investor password mode keeps Buy/Sell buttons visible and opens centered login popup on trade tap', () => {
  const seen: boolean[] = [];
  const unsubscribe = subscribeInvestorPasswordPrompt((visible) => seen.push(visible));

  assert.equal(getInvestorPasswordPromptVisible(), false);
  requestInvestorPasswordPrompt();
  assert.equal(getInvestorPasswordPromptVisible(), true);
  dismissInvestorPasswordPrompt();
  assert.equal(getInvestorPasswordPromptVisible(), false);
  unsubscribe();
  assert.deepEqual(seen, [true, false]);

  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
  const chartTradeButtons = read('src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx');
  assert.doesNotMatch(chartTradeButtons, /if\s*\(\s*investorReadOnly\s*\)\s*return\s+null/);

  const tradeHandler = read('src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts');
  assert.match(tradeHandler, /if\s*\(\s*blockInvestorTradeAction\(\)\s*\)/);

  const investorHook = read('src/hooks/useInvestorReadOnlySession.ts');
  assert.match(investorHook, /requestInvestorPasswordPrompt\(\)/);

  const overlaySource = read('src/features/trade/InvestorPasswordRequiredOverlay.tsx');
  assert.match(overlaySource, /Master Password Required/);
  assert.match(overlaySource, /using your master password to place or manage trades/);
  assert.doesNotMatch(overlaySource, /user password/i);

  const rootLayout = read('app/_layout.tsx');
  assert.match(rootLayout, /<InvestorPasswordRequiredHost\s*\/>/);
});
