// ============================================================================
// FILE: src/testFixtures/publicBroker.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides a reusable test helper (`publicBrokerFixture`) that builds a
//   complete, valid mock broker directory record (`PublicBrokerRecord` /
//   `BrokerServiceDiscovery`) for unit and integration tests.
//
//   In production, `createPublicBrokerContext` (`src/state/publicBrokerContext.ts`)
//   and `resolveBrokerEndpointSet` (`src/api/brokerRouting.ts`) enforce strict
//   fail-closed validation before any broker can be selected:
//     - The broker must have a non-empty `broker_id` and `config_version`.
//     - `enabled`, `active`, and `license_active` must all be explicitly `true`.
//     - `services_domain` must be an approved public DNS hostname (not a raw IP
//       or reserved `.local`/`.internal` suffix).
//     - `server_url`, `market_api_url`, `feed_wss_url`, `feed_status_https_url`,
//       and `trade_wss_url` must all use encrypted TLS (`https://` or `wss://`)
//       and share the exact same host authority as `services_domain`.
//
//   `publicBrokerFixture` supplies safe default values (`services.example.com`)
//   that pass every check out of the box, while allowing individual tests to
//   pass `brokerId` or `overrides` to test broker switching, custom fields
//   (e.g. `tcp_addr`, `extended_api_url`), or fail-closed rejection of invalid
//   settings (e.g. `enabled: false`, `http://` URLs, `protocol_mode: 'bridge'`).
// ============================================================================

// Builds a valid mock broker directory record with optional ID and field overrides.
export const publicBrokerFixture = (
  // Default broker tenant identifier and display name when none is passed by the test.
  brokerId = 'Nexa',

  // Optional key-value overrides merged last to customize or intentionally invalidate fields.
  overrides: Record<string, unknown> = {},
) => ({
  // Unique broker tenant ID validated by `resolveBrokerEndpointSet` (`endpoints.brokerId`).
  broker_id: brokerId,

  // Human-readable broker display name resolved into `PublicBrokerContext.name`.
  broker_name: brokerId,

  // Marks the broker row as enabled in the directory (`enabled === false` is rejected).
  enabled: true,

  // Marks the broker row as operational/active (`active === false` is rejected).
  active: true,

  // Marks the broker's platform/mobile license as active (`license_active === false` is rejected).
  license_active: true,

  // Configuration schema/version stamp required by `resolveBrokerEndpointSet` (`endpoints.configVersion`).
  config_version: 'test-1',

  // Approved public DNS host authority shared across all REST and WebSocket endpoints (`endpoints.servicesDomain`).
  services_domain: 'services.example.com',

  // Encrypted HTTPS service root URL matching `services_domain`.
  server_url: 'https://services.example.com',

  // Encrypted HTTPS versioned REST API base URL (`endpoints.apiBase`).
  market_api_url: 'https://services.example.com/api/v2',

  // Encrypted WSS live quote stream endpoint (`endpoints.feedWsBase`).
  feed_wss_url: 'wss://services.example.com/ws/feed',

  // Encrypted HTTPS quote feed health status endpoint (`endpoints.feedStatusUrl`).
  feed_status_https_url: 'https://services.example.com/ws/feed/status',

  // Encrypted WSS authenticated trade/candle WebSocket endpoint (`endpoints.tradeWsBase`).
  trade_wss_url: 'wss://services.example.com/ws/v2',

  // Spread caller-supplied overrides last so tests can customize or break any field above.
  ...overrides,
});

