// ============================================================================
// FILE: src/api/feedTokenRemovalSource.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This source-inspection test suite verifies that legacy feed-token modules,
// environment variables, and session fields remain completely removed under
// Backend Contract v3 ("There is no feed token anywhere"), and that `.env` /
// `app.config.js` point to the local Binary TCP bridge (`127.0.0.1:18404`).
//
// NOTE: This is a static source-contract test file and does not directly render UI.
// ============================================================================

// Import strict assertion library from Node
import assert from 'node:assert/strict';

// Import filesystem helpers to inspect project source files
import { existsSync, readFileSync } from 'node:fs';

// Import path resolver from Node
import { resolve } from 'node:path';

// Import Node's built-in test runner
import test from 'node:test';

/**
 * Replaces the old feed-token tests (feedAuth.test.ts, feedAuthContract.test.ts
 * and the Achiever feed-handoff source test). Backend contract v3: "There is
 * no feed token anywhere." No env value, login, account-switch, registration
 * or refresh path may configure, require, read, store or forward one.
 */

// Helper: reads a repository file as UTF-8 text relative to `process.cwd()`
const source = (path: string): string =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify that obsolete `feedAuth.ts` and `feedAuthContract.ts` files do not exist
test('the feed-token modules are deleted', () => {
  assert.equal(existsSync(resolve(process.cwd(), 'src/api/feedAuth.ts')), false);
  assert.equal(existsSync(resolve(process.cwd(), 'src/api/feedAuthContract.ts')), false);
});

// Verify that `.env`, `.env.example`, `app.config.js`, and `eas.json` contain no feed-token env vars
test('no EXPO_PUBLIC feed-token or feed-broker-id env var exists in config', () => {
  for (const path of ['.env', '.env.example', 'app.config.js', 'eas.json']) {
    if (path === '.env' && !existsSync(resolve(process.cwd(), path))) {
      continue;
    }
    assert.doesNotMatch(
      source(path),
      /EXPO_PUBLIC_[A-Z_]*FEED_TOKEN|EXPO_PUBLIC_FEED_BROKER_(?:TOKEN|ID)|EXPO_PUBLIC_BROKER_FEED_(?:TOKEN|ID)/,
      `${path} must not define a feed-token env var`,
    );
  }
});

// Verify that `.env` (or `.env.example` when `.env` is absent) and `app.config.js` point directory and platform APIs to `127.0.0.1:18404/api/v2` and `superadmin.orrnn.com`
test('directory and platform API point at local TCP bridge 127.0.0.1:18404 and superadmin.orrnn.com (TCP contract)', () => {
  const envPath = existsSync(resolve(process.cwd(), '.env')) ? '.env' : '.env.example';
  const env = source(envPath);
  assert.match(env, /^EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL=http:\/\/127\.0\.0\.1:18404\/api\/v2\r?$/m);
  assert.match(env, /^EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL=https:\/\/superadmin\.orrnn\.com\/api\/v2\r?$/m);
  assert.match(env, /^EXPO_PUBLIC_ADDITIONAL_BROKER_IDS=yo4x\r?$/m);
  assert.match(env, /^EXPO_PUBLIC_API_BASE_URL=http:\/\/127\.0\.0\.1:18404\/api\/v2\r?$/m);
  const appConfig = source('app.config.js');
  assert.doesNotMatch(appConfig, /superbackend\.orrnn\.com|fxtrustsuperbackned\.orrnn\.com/);
  assert.equal(appConfig.match(/'http:\/\/127\.0\.0\.1:18404\/api\/v2'/g)?.length, 2);
});

// Verify that `getQuoteWebSocketUrl` in `src/api/brokerApi.ts` uses `capture.session.feedWsBase`
// with the active account JWT (for per-group LP feed overrides on `/ws/feed`) and zero legacy feed-token / env lookup
test('the quote feed URL uses feedWsBase with account JWT only: no legacy feed token, no env lookup', () => {
  const brokerApi = source('src/api/brokerApi.ts');
  const quoteUrlBody = brokerApi.slice(
    brokerApi.indexOf('async getQuoteWebSocketUrl()'),
    brokerApi.indexOf('private async executeRequest('),
  );

  assert.match(quoteUrlBody, /capture\.session\.feedWsBase/);
  assert.match(quoteUrlBody, /getValidAccessTokenForCapture/);
  assert.match(quoteUrlBody, /appendQueryCredential\(session\.feedWsBase,\s*\[\['token',\s*lease\.accessToken\]\]\)/);
  assert.doesNotMatch(quoteUrlBody, /feed_token|feedToken|feedAuth|process\.env/i);
});

// Regex matching prohibited legacy feed-token identifiers
const FEED_TOKEN_PATTERN =
  /feed_token|feedToken|feed_auth_context|resolveSessionFeedAuth|extractFeedBrokerToken|feed_generation_reused|ACHIEVER_BROKER_ID/;

// Verify that login, registration, broker detail, auth, and session modules contain no feed-token references
test('login, account switch, broker detail and registration never touch a feed token', () => {
  for (const path of [
    'app/login.tsx',
    'app/register.tsx',
    'src/features/settings/BrokerDetailScreen.tsx',
    'src/api/auth.ts',
  ]) {
    assert.doesNotMatch(source(path), FEED_TOKEN_PATTERN, path);
  }

  // authSession and the session store no longer carry any feed-auth member.
  for (const path of ['src/api/authSession.ts', 'src/state/activeBrokerSession.ts']) {
    assert.doesNotMatch(source(path), /feedToken|feedAuthContext|FeedAuthContext|FEED_AUTH_NONE/, path);
  }
});

// Verify that `src/api/brokerApi.ts` stores only rotated auth credentials during refresh
test('refresh stores rotated credentials only and emits no feed contract outcome', () => {
  const brokerApi = source('src/api/brokerApi.ts');
  assert.doesNotMatch(brokerApi, FEED_TOKEN_PATTERN);
  assert.doesNotMatch(brokerApi, /feedAuthContext|feedContractAccepted|disabled_unconfigured/);
  assert.match(
    brokerApi,
    /replaceAuthSessionCredentials;[\s\S]*?replaceCredentials\(\{\s*brokerId: session\.brokerId,\s*accountLogin: session\.accountLogin,\s*accessToken: normalized\.accessToken,\s*refreshToken: normalized\.refreshToken,\s*expiresAt: normalized\.expiresAt,\s*\}\)/,
  );
  assert.match(brokerApi, /timeoutMs: AUTH_REFRESH_TIMEOUT_MS/);
});

// Verify that secure storage and session manifest files store no feed token or feed auth context
test('secure storage and the session manifest keep no feed credential', () => {
  const bundle = source('src/state/secureCredentialBundle.ts');
  const manifest = source('src/state/activeBrokerSessionStorage.ts');
  const storage = source('src/state/brokerSessionStorage.ts');
  assert.doesNotMatch(bundle, /feedAuthContext:|normalizeFeedAuthContext|preserveNonBlankFeedToken/);
  assert.doesNotMatch(manifest, /feedAuthContext:|parseFeedAuthContext|achiever/i);
  assert.doesNotMatch(storage, /getStoredFeedBrokerToken|FEED_BROKER_TOKEN_KEY/);
});
