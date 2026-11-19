// ============================================================================
// FILE: src/api/brokerRouting.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This unit test suite tests all broker URL normalization, validation, and
// endpoint set resolution utilities in `src/api/brokerRouting.ts`, including:
//   - Strict TLS (`https:` / `wss:`) and loopback (`127.0.0.1`) URL normalization.
//   - Rich v1 (`resolveBrokerEndpointSet` direct mode) and Raw v2 (`v2_raw` mode)
//     endpoint resolution and host-matching rules.
//   - Derivation of `/api/v2` REST bases, `/ws/v2` trade WebSocket URLs, and
//     `/health` service-root URLs.
//   - Protection against TEST-NET (`203.0.113.0/24`) IPs, raw IP literals, and
//     cross-origin URL injection in `buildApiUrl` and `buildVersionedBrokerApiUrl`.
//
// NOTE: This is a unit test file and does not directly render UI.
// ============================================================================

// Import strict assertion library from Node
import assert from 'node:assert/strict';

// Import Node's built-in test runner
import test from 'node:test';

// Import routing functions under test
import {
  buildApiUrl,
  buildBrokerApiBaseUrl,
  buildBrokerHealthUrl,
  buildBrokerWsUrl,
  buildVersionedBrokerApiUrl,
  containsBlockedTestNetBrokerIp,
  deriveBrokerTradeWsBase,
  ensureBrokerRestApiBase,
  isBrokerServerUrlForApiBase,
  normalizeBrokerHttpsUrl,
  normalizeBrokerServerUrl,
  normalizeBrokerWssUrl,
  normalizeConfiguredWsUrl,
  revalidateBrokerSessionEndpointSet,
  resolveBrokerEndpointSet,
  resolveBrokerServiceBaseUrl,
  toBrokerServiceRoot,
} from './brokerRouting';

// Fixture factory: returns a valid Rich v1 broker discovery record
const richRecord = () => ({
  broker_id: 'alpha-broker',
  enabled: true,
  active: true,
  license_active: true,
  config_version: '2026-07-17.1',
  services_domain: 'services.alpha-broker.com',
  server_url: 'https://services.alpha-broker.com/api/v2',
  market_api_url: 'https://services.alpha-broker.com/api/v2',
  feed_wss_url: 'wss://services.alpha-broker.com/ws/feed',
  feed_status_https_url: 'https://services.alpha-broker.com/ws/feed/status',
  trade_wss_url: 'wss://services.alpha-broker.com/ws/v2',
});

// Fixture factory: returns a valid Raw v2 broker discovery record with optional overrides
const rawV2RoutingRecord = (overrides: Record<string, unknown> = {}) => ({
  directory_source: 'v2_raw' as const,
  id: 77,
  broker_id: 'myprop-trade',
  enabled: true,
  active: true,
  config_version: 'v2:77:1780582167',
  server_url: 'https://services.myprop.trade/',
  market_api_url: 'https://another-broker.example/api/v2',
  feed_wss_url: 'wss://services.myprop.trade/ws/feed',
  feed_ws_url: 'wss://services.myprop.trade/ws/feed',
  feed_url: 'ws://services.myprop.trade/ws/feed',
  feed_status_https_url: 'https://services.myprop.trade/ws/feed/status',
  feed_status_url: 'https://services.myprop.trade/ws/feed/status',
  ws_url: 'wss://other-broker.example/ws/feed',
  ...overrides,
});

// Verify that strict URL normalizers trim trailing slashes, reject non-TLS/IPs/local suffixes, and allow loopback bridge URLs
test('strict broker URL normalization never upgrades schemes or accepts local/IP hosts', () => {
  assert.equal(
    normalizeBrokerHttpsUrl('https://services.alpha-broker.com/api/v2/'),
    'https://services.alpha-broker.com/api/v2',
  );

  assert.equal(
    normalizeBrokerWssUrl('wss://services.alpha-broker.com/ws/feed/'),
    'wss://services.alpha-broker.com/ws/feed',
  );

  for (const invalid of [
    'http://services.alpha-broker.com/api/v2',
    'ws://services.alpha-broker.com/ws/feed',
    'services.alpha-broker.com/api/v2',
    'https://10.1.2.3/api/v2',
    'https://[2001:db8::1]/api/v2',
    'https://broker.local/api/v2',
    'https://broker.internal/api/v2',
  ]) {
    assert.equal(normalizeBrokerHttpsUrl(invalid), '');
  }

  assert.equal(
    normalizeBrokerHttpsUrl('http://127.0.0.1:18404/api/v2/'),
    'http://127.0.0.1:18404/api/v2',
  );

  assert.equal(
    normalizeBrokerWssUrl('ws://127.0.0.1:18404/ws/feed/'),
    'ws://127.0.0.1:18404/ws/feed',
  );

  assert.equal(normalizeBrokerServerUrl('wss://services.alpha-broker.com/ws/feed'), '');
});

// Verify that Rich v1 records resolve their exact declared endpoint set
test('rich direct record resolves only its explicit endpoint set', () => {
  const result = resolveBrokerEndpointSet(richRecord());
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.deepEqual(result.endpoints, {
    brokerId: 'alpha-broker',
    apiBase: 'https://services.alpha-broker.com/api/v2',
    feedWsBase: 'wss://services.alpha-broker.com/ws/feed',
    feedStatusUrl: 'https://services.alpha-broker.com/ws/feed/status',
    tradeWsBase: 'wss://services.alpha-broker.com/ws/v2',
    servicesDomain: 'services.alpha-broker.com',
    configVersion: '2026-07-17.1',
  });

  assert.equal(
    resolveBrokerServiceBaseUrl(richRecord()),
    'https://services.alpha-broker.com/api/v2',
  );
});

// Verify that Raw v2 records derive `apiBase` from `server_url` and ignore mismatched `market_api_url`
test('raw-v2 record resolves service-root server_url to REST base /api/v2', () => {
  const result = resolveBrokerEndpointSet(rawV2RoutingRecord());

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.mode, 'v2_raw');
  assert.deepEqual(result.endpoints, {
    brokerId: 'myprop-trade',
    apiBase: 'https://services.myprop.trade/api/v2',
    feedWsBase: 'wss://services.myprop.trade/ws/feed',
    feedStatusUrl: 'https://services.myprop.trade/ws/feed/status',
    tradeWsBase: 'wss://services.myprop.trade/ws/v2',
    servicesDomain: 'services.myprop.trade',
    configVersion: 'v2:77:1780582167',
  });
});

// Verify `deriveBrokerTradeWsBase` and explicit vs derived `trade_wss_url` validation
test('trade websocket uses an explicit same-host route or derives /ws/v2 from exact server_url', () => {
  assert.equal(
    deriveBrokerTradeWsBase('https://services.myprop.trade/api/v2'),
    'wss://services.myprop.trade/ws/v2',
  );

  assert.equal(deriveBrokerTradeWsBase('http://services.myprop.trade'), '');
  assert.equal(deriveBrokerTradeWsBase('https://10.1.2.3'), '');
  assert.equal(deriveBrokerTradeWsBase('http://127.0.0.1:18404/api/v2'), 'ws://127.0.0.1:18404/ws/v2');

  const explicit = resolveBrokerEndpointSet(rawV2RoutingRecord({
    trade_wss_url: 'wss://services.myprop.trade/custom/trade',
  }));

  assert.equal(explicit.ok, true);
  if (explicit.ok) {
    assert.equal(explicit.endpoints.tradeWsBase, 'wss://services.myprop.trade/custom/trade');
  }

  const richDerived = resolveBrokerEndpointSet({
    ...richRecord(),
    trade_wss_url: undefined,
  });

  assert.equal(richDerived.ok, true);
  if (richDerived.ok) {
    assert.equal(richDerived.endpoints.tradeWsBase, 'wss://services.alpha-broker.com/ws/v2');
  }

  const mismatched = resolveBrokerEndpointSet(rawV2RoutingRecord({
    trade_wss_url: 'wss://attacker.example/ws/v2',
  }));

  assert.equal(mismatched.ok ? '' : mismatched.code, 'invalid_trade_endpoint');
});

// Verify Raw v2 approval rules for `enabled` and `active` flags
test('raw-v2 resolver requires enabled true and accepts active only when absent or true', () => {
  const missingEnabled = resolveBrokerEndpointSet(rawV2RoutingRecord({ enabled: undefined }));
  const disabled = resolveBrokerEndpointSet(rawV2RoutingRecord({ enabled: false }));
  const inactive = resolveBrokerEndpointSet(rawV2RoutingRecord({ active: false }));
  const nullActive = resolveBrokerEndpointSet(rawV2RoutingRecord({ active: null }));
  const activeAbsentRecord = rawV2RoutingRecord();
  Reflect.deleteProperty(activeAbsentRecord, 'active');
  const activeAbsent = resolveBrokerEndpointSet(activeAbsentRecord);

  assert.equal(missingEnabled.ok ? '' : missingEnabled.code, 'missing_enabled_approval');
  assert.equal(disabled.ok ? '' : disabled.code, 'disabled');
  assert.equal(inactive.ok ? '' : inactive.code, 'inactive');
  assert.equal(nullActive.ok ? '' : nullActive.code, 'inactive');
  assert.equal(activeAbsent.ok, true);
});

// Verify that `containsBlockedTestNetBrokerIp` detects 203.0.113.0/24 in routing fields and ignores unknown fields
test('TEST-NET /24 is blocked in known routing fields while unknown metadata is ignored', () => {
  for (let suffix = 10; suffix <= 14; suffix += 1) {
    assert.equal(containsBlockedTestNetBrokerIp({
      server_url: 'https://valid.example',
      domains: { feed: `wss://203.0.113.${suffix}/ws/feed` },
    }), true);
  }

  assert.equal(containsBlockedTestNetBrokerIp({ server_ip: '203.0.113.15' }), true);
  assert.equal(containsBlockedTestNetBrokerIp({ feed_url: 'ws://203.0.113.200/ws/feed' }), true);
  assert.equal(containsBlockedTestNetBrokerIp({ server_ip: '203.0.114.10' }), false);
  assert.equal(containsBlockedTestNetBrokerIp({
    server_url: 'https://valid.example',
    notes: 'Historical example 203.0.113.10',
  }), false);

  const blocked = resolveBrokerEndpointSet({
    directory_source: 'v2_raw',
    broker_id: 'blocked',
    enabled: true,
    config_version: 'v2:1:1',
    server_url: 'https://valid.example',
    feed_wss_url: 'wss://valid.example/ws/feed',
    feed_status_https_url: 'https://valid.example/ws/feed/status',
    domains: { services: '203.0.113.14' },
  });

  assert.equal(blocked.ok ? '' : blocked.code, 'blocked_test_net_endpoint');
});

// Verify that Rich v1 records require explicit `enabled`, `active`, `license_active`/`licensed`, and `config_version`
test('rich record requires explicit enabled, active, licensed, and version approvals', () => {
  const disabled = resolveBrokerEndpointSet({ ...richRecord(), enabled: false });
  const missingEnabled = resolveBrokerEndpointSet({ ...richRecord(), enabled: undefined });
  const inactive = resolveBrokerEndpointSet({ ...richRecord(), active: false });
  const missingActive = resolveBrokerEndpointSet({ ...richRecord(), active: undefined });
  const unlicensed = resolveBrokerEndpointSet({ ...richRecord(), license_active: false });
  const missingLicense = resolveBrokerEndpointSet({
    ...richRecord(),
    license_active: undefined,
    licensed: undefined,
  });

  const unversioned = resolveBrokerEndpointSet({ ...richRecord(), config_version: '' });

  assert.equal(disabled.ok ? '' : disabled.code, 'disabled');
  assert.equal(missingEnabled.ok ? '' : missingEnabled.code, 'missing_enabled_approval');
  assert.equal(inactive.ok ? '' : inactive.code, 'inactive');
  assert.equal(missingActive.ok ? '' : missingActive.code, 'missing_active_approval');
  assert.equal(unlicensed.ok ? '' : unlicensed.code, 'unlicensed');
  assert.equal(missingLicense.ok ? '' : missingLicense.code, 'missing_license_approval');
  assert.equal(unversioned.ok ? '' : unversioned.code, 'missing_config_version');
});

// Verify that `revalidateBrokerSessionEndpointSet` rechecks host alignment and derives `tradeWsBase` if omitted
test('persisted session endpoint sets are rebound to their approved services domain', () => {
  const approved = revalidateBrokerSessionEndpointSet({
    brokerId: 'alpha-broker',
    apiBase: 'https://services.alpha-broker.com/api/v2',
    feedWsBase: 'wss://services.alpha-broker.com/ws/feed',
    feedStatusUrl: 'https://services.alpha-broker.com/ws/feed/status',
    tradeWsBase: 'wss://services.alpha-broker.com/ws/v2',
    servicesDomain: 'services.alpha-broker.com',
    configVersion: 'cfg-1',
  });

  assert.equal(approved.ok, true);

  const derived = revalidateBrokerSessionEndpointSet({
    brokerId: 'alpha-broker',
    apiBase: 'https://services.alpha-broker.com/api/v2',
    feedWsBase: 'wss://services.alpha-broker.com/ws/feed',
    feedStatusUrl: 'https://services.alpha-broker.com/ws/feed/status',
    servicesDomain: 'services.alpha-broker.com',
    configVersion: 'cfg-1',
  });

  assert.equal(derived.ok, true);
  if (derived.ok) {
    assert.equal(derived.endpoints.tradeWsBase, 'wss://services.alpha-broker.com/ws/v2');
  }

  const mismatch = revalidateBrokerSessionEndpointSet({
    brokerId: 'alpha-broker',
    apiBase: 'https://services.alpha-broker.com/api/v2',
    feedWsBase: 'wss://feed.attacker.example/ws/feed',
    feedStatusUrl: 'https://services.alpha-broker.com/ws/feed/status',
    servicesDomain: 'services.alpha-broker.com',
    configVersion: 'cfg-1',
  });

  assert.equal(mismatch.ok ? '' : mismatch.code, 'endpoint_host_mismatch');
});

// Verify that records lacking explicit `market_api_url` / `feed_wss_url` / `feed_status_https_url` fail closed
test('opaque and generic legacy records cannot become authenticated routes', () => {
  const result = resolveBrokerEndpointSet({
    broker_id: 'opaque-broker',
    enabled: true,
    active: true,
    license_active: true,
    config_version: '1',
    services_domain: 'services.opaque-broker.com',
    server_url: 'https://services.opaque-broker.com',
    server: 'broker-server-42',
    region: 'us-east',
  } as Parameters<typeof resolveBrokerEndpointSet>[0] & { region: string });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, 'opaque_or_missing_endpoints');
  }

  assert.equal(resolveBrokerServiceBaseUrl({
    broker_id: 'opaque-broker',
    enabled: true,
    active: true,
    license_active: true,
    config_version: '1',
    services_domain: 'services.opaque-broker.com',
    server_url: 'https://services.opaque-broker.com',
  }), '');
});

// Verify that non-TLS URLs, raw IPs, and mismatched hosts are rejected in direct mode
test('direct endpoint validation rejects non-TLS, raw IP, and approved-host mismatch', () => {
  const insecureApi = resolveBrokerEndpointSet({
    ...richRecord(),
    market_api_url: 'http://services.alpha-broker.com/api/v2',
  });

  const insecureFeed = resolveBrokerEndpointSet({
    ...richRecord(),
    feed_wss_url: 'ws://services.alpha-broker.com/ws/feed',
  });

  const rawIp = resolveBrokerEndpointSet({
    ...richRecord(),
    services_domain: '10.10.0.8',
    market_api_url: 'https://10.10.0.8/api/v2',
    feed_wss_url: 'wss://10.10.0.8/ws/feed',
    feed_status_https_url: 'https://10.10.0.8/ws/feed/status',
    trade_wss_url: undefined,
  });

  const mismatch = resolveBrokerEndpointSet({
    ...richRecord(),
    feed_wss_url: 'wss://feed.attacker-vendor.com/ws/feed',
  });

  assert.equal(insecureApi.ok ? '' : insecureApi.code, 'invalid_api_endpoint');
  assert.equal(insecureFeed.ok ? '' : insecureFeed.code, 'invalid_feed_endpoint');
  assert.equal(rawIp.ok ? '' : rawIp.code, 'invalid_services_domain');
  assert.equal(mismatch.ok ? '' : mismatch.code, 'endpoint_host_mismatch');
});

// Verify that conflicting alias fields (e.g., `feed_wss_url` vs `feed_ws_url`) fail with `conflicting_endpoint_fields`
test('conflicting explicit endpoint aliases fail closed', () => {
  const conflict = resolveBrokerEndpointSet({
    ...richRecord(),
    feed_ws_url: 'wss://services.alpha-broker.com/ws/other-feed',
  });

  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.equal(conflict.code, 'conflicting_endpoint_fields');
  }
});

// Verify URL transformation helpers (`ensureBrokerRestApiBase`, `toBrokerServiceRoot`, `buildBrokerHealthUrl`, etc.)
test('routing helpers map service roots to REST /api/v2 and health to service root', () => {
  assert.equal(
    ensureBrokerRestApiBase('https://services.myprop.trade'),
    'https://services.myprop.trade/api/v2',
  );

  assert.equal(
    ensureBrokerRestApiBase('https://services.myprop.trade/api/v2'),
    'https://services.myprop.trade/api/v2',
  );

  assert.equal(
    buildBrokerApiBaseUrl('https://services.myprop.trade'),
    'https://services.myprop.trade/api/v2',
  );

  assert.equal(
    buildBrokerApiBaseUrl('https://services.alpha-broker.com/api/v3'),
    'https://services.alpha-broker.com/api/v3',
  );

  assert.equal(buildBrokerApiBaseUrl('http://services.alpha-broker.com/api/v2'), '');
  assert.equal(
    toBrokerServiceRoot('https://services.myprop.trade/api/v2'),
    'https://services.myprop.trade',
  );

  assert.equal(
    buildBrokerHealthUrl('https://services.alpha-broker.com'),
    'https://services.alpha-broker.com/health',
  );

  assert.equal(
    buildBrokerHealthUrl('https://services.myprop.trade/api/v2'),
    'https://services.myprop.trade/health',
  );

  assert.equal(
    isBrokerServerUrlForApiBase(
      'https://services.myprop.trade',
      'https://services.myprop.trade/api/v2',
    ),
    true,
  );

  assert.equal(
    isBrokerServerUrlForApiBase(
      'https://services.myprop.trade/api/v2',
      'https://services.myprop.trade/api/v2',
    ),
    true,
  );

  assert.equal(
    isBrokerServerUrlForApiBase(
      'https://services.other.example',
      'https://services.myprop.trade/api/v2',
    ),
    false,
  );

  assert.equal(
    buildBrokerWsUrl('wss://services.alpha-broker.com/ws/feed', '/ws/feed', 'wss://fallback.test/ws/feed'),
    'wss://services.alpha-broker.com/ws/feed',
  );

  assert.equal(
    buildBrokerWsUrl('https://services.alpha-broker.com', '/ws/feed', 'wss://fallback.test/ws/feed'),
    '',
  );

  assert.equal(
    normalizeConfiguredWsUrl('ws://services.alpha-broker.com/ws/feed', 'wss://fallback.test/ws/feed'),
    '',
  );

  assert.equal(
    normalizeConfiguredWsUrl('', 'wss://fallback.test/ws/feed'),
    '',
  );
});

// Verify that `buildApiUrl` joins relative paths and rejects cross-origin absolute URLs
test('API URL joining rejects absolute endpoints outside the captured API base', () => {
  assert.equal(
    buildApiUrl('/quotes', 'https://services.alpha-broker.com/api/v2'),
    'https://services.alpha-broker.com/api/v2/quotes',
  );

  assert.equal(
    buildApiUrl(
      'https://services.alpha-broker.com/api/v2/quotes',
      'https://services.alpha-broker.com/api/v2',
    ),
    'https://services.alpha-broker.com/api/v2/quotes',
  );

  assert.throws(
    () => buildApiUrl(
      'https://other-broker.com/api/v2/quotes',
      'https://services.alpha-broker.com/api/v2',
    ),
    /outside the active broker API base/,
  );
});

// Verify that `buildVersionedBrokerApiUrl` switches `/api/v2` to `/api/v1` on the same broker host and rejects other hosts
test('versioned broker API routes retain the active broker authority', () => {
  assert.equal(
    buildVersionedBrokerApiUrl(
      '/journal?mode=2&type=0&filter=%20',
      'https://services.alpha-broker.com/api/v2',
      'v1',
    ),
    'https://services.alpha-broker.com/api/v1/journal?mode=2&type=0&filter=%20',
  );

  assert.throws(
    () => buildVersionedBrokerApiUrl(
      'https://other-broker.com/api/v1/journal',
      'https://services.alpha-broker.com/api/v2',
      'v1',
    ),
    /outside the active broker API base/,
  );
});

// Verify that secondary discovery at a broker's own gateway can resolve that broker while platform origins stay blocked
test('additional directory gateway can resolve a same-origin broker while primary shared origins stay blocked', async () => {
  const prevApi = process.env.EXPO_PUBLIC_API_BASE_URL;
  const prevPrimary = process.env.EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL;
  const prevAdditional = process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL;
  const prevAuth = process.env.EXPO_PUBLIC_AUTH_PROXY_API_BASE_URL;
  try {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://shared-platform.example/api/v2';
    process.env.EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL = 'https://shared-directory.example/api/v2';
    process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL = 'https://webterminal.orrnn.com/api/v2';
    process.env.EXPO_PUBLIC_AUTH_PROXY_API_BASE_URL = 'https://shared-auth.example/api/v2';
    const fresh = await import(`./brokerRouting.ts?shared-origin-test=${Date.now()}`);

    assert.equal(fresh.isSharedBackendOrigin('https://webterminal.orrnn.com'), false);
    assert.equal(fresh.isSharedBackendOrigin('https://shared-directory.example'), true);
    assert.equal(fresh.isSharedBackendOrigin('https://shared-platform.example'), true);
    assert.equal(fresh.isSharedBackendOrigin('https://shared-auth.example'), true);

    const orrnnAccepted = fresh.resolveBrokerEndpointSet(rawV2RoutingRecord({
      broker_id: 'orrnn',
      server_url: 'https://webterminal.orrnn.com',
      feed_wss_url: 'wss://webterminal.orrnn.com/ws/feed',
      feed_status_https_url: 'https://webterminal.orrnn.com/ws/feed/status',
      trade_wss_url: 'wss://webterminal.orrnn.com/ws/v2',
    }));

    assert.equal(orrnnAccepted.ok, true);

    const sharedRejected = fresh.resolveBrokerEndpointSet(rawV2RoutingRecord({
      broker_id: 'fake-broker',
      server_url: 'https://shared-directory.example',
      feed_wss_url: 'wss://shared-directory.example/ws/feed',
      feed_status_https_url: 'https://shared-directory.example/ws/feed/status',
    }));

    assert.equal(sharedRejected.ok ? '' : sharedRejected.code, 'invalid_server_url');
  } finally {
    process.env.EXPO_PUBLIC_API_BASE_URL = prevApi;
    process.env.EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL = prevPrimary;
    process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL = prevAdditional;
    process.env.EXPO_PUBLIC_AUTH_PROXY_API_BASE_URL = prevAuth;
  }
});
