// ============================================================================
// FILE: src/state/activeBrokerSessionStorage.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `src/state/activeBrokerSessionStorage.ts`.
//   Verifies creation, serialization, and parsing of the versioned active
//   broker session manifest (`ActiveBrokerSessionManifest` v2):
//     1. The manifest stores routing identity and validated endpoints (`brokerId`,
//        `accountLogin`, `apiBase`, `feedWsBase`, `tradeWsBase`, `feedStatusUrl`,
//        `servicesDomain`, `configVersion`) without any auth tokens.
//     2. Extra legacy feed-auth properties passed by callers or present in
//        older stored JSON blobs are stripped on creation and ignored on parse.
//     3. Legacy v1 or incomplete v2 JSON blobs return `null`.
//     4. Tampered or off-domain endpoint hosts and empty `configVersion`
//        strings fail `revalidateBrokerSessionEndpointSet` and return `null`.
//     5. Valid manifests round-trip losslessly through JSON serialization.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import manifest builder and parser under test.
import {
  createActiveBrokerSessionManifest,
  parseActiveBrokerSessionManifest,
} from './activeBrokerSessionStorage';

// Baseline valid `ActivateBrokerSessionInput` fixture used across manifest tests.
const validInput = {
  // Broker identifier.
  brokerId: 'Broker-A',

  // Numeric account login string.
  accountLogin: '10001',

  // Validated HTTPS REST API v2 base URL.
  apiBase: 'https://services.broker-a.example/api/v2',

  // Validated WSS quote feed base URL.
  feedWsBase: 'wss://services.broker-a.example/ws/feed',

  // Validated WSS trade stream base URL.
  tradeWsBase: 'wss://services.broker-a.example/ws/v2',

  // Validated HTTPS quote feed status URL.
  feedStatusUrl: 'https://services.broker-a.example/ws/feed/status',

  // Approved services domain.
  servicesDomain: 'services.broker-a.example',

  // Directory configuration version tag.
  configVersion: 'cfg-1',
};

// Test 1: Manifest contains routing identity and version 2 metadata, but never secret tokens.
test('manifest contains routing identity but no credential values', () => {
  const manifest = createActiveBrokerSessionManifest(validInput);
  const serialized = JSON.stringify(manifest);

  assert.equal(manifest.brokerId, 'Broker-A');
  assert.equal(manifest.accountLogin, '10001');
  assert.equal(manifest.version, 2);
  assert.equal(manifest.servicesDomain, 'services.broker-a.example');

  // Ensure no token or legacy feed-auth keys appear in the serialized manifest.
  assert.doesNotMatch(serialized, /accessToken|refreshToken|feedToken|feedAuthContext/i);
});

// Test 2: Extra `feedAuthContext` properties passed into `createActiveBrokerSessionManifest` are omitted.
test('manifest never stores feed auth, even when a caller still passes it', () => {
  const manifest = createActiveBrokerSessionManifest({
    ...validInput,
    feedAuthContext: {
      mode: 'query',
      credential: 'feed_token',
      tokenQueryParam: 'token',
      brokerIdQueryParam: 'broker_id',
    },
  } as typeof validInput);

  assert.equal('feedAuthContext' in manifest, false);
});

// Test 3: Legacy v1 manifests and incomplete v2 manifests are rejected with `null`.
test('manifest parser rejects legacy/incomplete versions', () => {
  assert.equal(parseActiveBrokerSessionManifest('{"version":1}'), null);
  assert.equal(parseActiveBrokerSessionManifest('{"version":2}'), null);
});

// Test 4: Pre-v3 manifests that still contain a `feedAuthContext` property parse cleanly and drop that field.
test('pre-v3 manifests with persisted feed auth still restore and drop the field', () => {
  const manifest = createActiveBrokerSessionManifest(validInput);
  for (const legacyFeedAuthContext of [
    { mode: 'query', credential: 'feed_token', tokenQueryParam: 'token', brokerIdQueryParam: 'broker_id' },
    { mode: 'query', credential: 'feed_token', tokenQueryParam: 'token&broker_id' },
    { mode: 'disabled_unconfigured', reason: 'missing_credential' },
    'garbage',
  ]) {
    const restored = parseActiveBrokerSessionManifest(JSON.stringify({
      ...manifest,
      feedAuthContext: legacyFeedAuthContext,
    }));

    assert.deepEqual(restored, manifest);
  }
});

// Test 5: Endpoints outside `servicesDomain` or missing `configVersion` fail revalidation during parse.
test('manifest parser revalidates every exact endpoint against persisted services domain', () => {
  const manifest = createActiveBrokerSessionManifest(validInput);

  // Off-domain `feedWsBase` must be rejected.
  assert.equal(parseActiveBrokerSessionManifest(JSON.stringify({
    ...manifest,
    feedWsBase: 'wss://feed.attacker.example/ws/feed',
  })), null);

  // Empty `configVersion` must be rejected.
  assert.equal(parseActiveBrokerSessionManifest(JSON.stringify({
    ...manifest,
    configVersion: '',
  })), null);
});

// Test 6: Serializing and parsing a valid manifest preserves all fields identically.
test('manifest round trip preserves the exact endpoint set', () => {
  const manifest = createActiveBrokerSessionManifest(validInput);
  assert.deepEqual(
    parseActiveBrokerSessionManifest(JSON.stringify(manifest)),
    manifest,
  );
});
