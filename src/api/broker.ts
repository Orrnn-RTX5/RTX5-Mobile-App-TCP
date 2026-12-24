// ============================================================================
// FILE: src/api/broker.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module handles broker tenant discovery, configuration, server directory
// parsing, local Binary TCP bridge switching, and broker health/sign-up checks.
//
// Specifically, it:
//   1. Fetches and validates the public broker directory (`GET /broker/servers`),
//      supporting both the strict Rich Directory schema (`broker-directory.rich.v1`),
//      the Raw V2 Directory array/envelope (`broker-directory.v2.raw`), and
//      quarantined legacy identity-only payloads.
//   2. Merges optional allowlisted secondary discovery endpoints when configured.
//   3. Fetches authenticated (`getBrokerConfig`) and unauthenticated
//      (`getPublicBrokerConfig`) broker branding, feature flags, leverage limits,
//      and registration availability (`GET /broker/config`).
//   4. Switches the local Binary TCP bridge (`127.0.0.1:18404`) to the selected
//      broker's `.srv` TCP address (`switchTcpBroker`) when needed.
//   5. Probes broker server health (`checkBrokerServerHealth`) before login or
//      account switching, confirming sign-in availability even when aggregate
//      health reports `503 degraded` due to individual fenced accounts.
//
// HOW THIS WORKS IN THE UI:
//   - Brokers Screen & Search Popup (`src/features/settings/BrokersScreen`):
//     Uses `getBrokerDirectory` / `getBrokerServers` to populate the searchable
//     list of brokers and servers the user can pick to sign in or open an account.
//   - Login & Account Switch Gate (`src/features/auth/LoginScreen`,
//     `src/features/settings/AccountsScreen`):
//     Calls `getBrokerDirectoryForBroker`, `checkBrokerServerHealth`, and
//     `switchTcpBroker` before submitting credentials so the UI fails closed if
//     a broker is unreachable or unapproved.
//   - Registration / Demo Account Creation Gate:
//     Uses `getPublicBrokerConfig` and `resolveBrokerSignUpAvailability` to show
//     or hide the "Open Demo Account" / "Sign Up" buttons on the broker card.
//   - White-Label Theme & Branding (`useBrokerConfig`):
//     Uses `getBrokerConfig` to apply the broker's logo, theme color, max
//     leverage, and legal links across Settings and Account screens.
//
// NOTE ON INTERNAL / LOGICAL HELPERS:
//   - Schema parsers (`parseBrokerDirectoryPayload`, `acceptRawV2BrokerRecord`,
//     `parseLegacyBrokerDirectoryIdentities`) and TCP status checks are internal
//     validation/protocol helpers and do not directly render UI elements.
// ============================================================================

/**
 * White-Label Broker Configuration API (V2)
 * 
 * Dynamically resolves the branding, URLs, feature flags, and max leverage settings
 * based on the user's specific broker tenant. This configures the entire UI theme.
 */

// Import helper that substitutes pinned hostnames for contract-v3 brokers when raw IPs appear
import { withPinnedBrokerEndpoints } from '../config/pinnedBrokerEndpoints';

// Import latency-instrumented fetch wrapper, lifecycle suspension checks, and
// the bounded loopback bridge readiness wait used after a transient refusal.
import {
  isAbortOrLifecycleSuspensionError,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  timedFetch,
} from '../utils/apiLatency';
import { waitForLoopbackBridgeReady } from '../utils/loopbackBridgeReady';
import { emitTcpBrokerSwitched } from '../state/tcpBrokerSwitchEvents';
import {
  invalidatePrewarmedTcpBridgeStatus,
  readPrewarmedTcpBridgeStatus,
} from '../utils/startupIoCache';

// Import telemetry logger for recording broker directory schema validation events
import { recordMarketDataEvent } from '../market/marketDataTelemetry';

// Import short-lived process-local read cache for deduplicating directory fetches
import { createBrokerDirectoryReadCache } from './brokerDirectoryReadCache';

// Import helper that verifies whether a 503 degraded broker still accepts sign-in
import { confirmBrokerSignInAvailability } from './brokerSignInAvailability';

// Import Super Admin broker logo extraction, URL rewriting, and `.ico` -> PNG conversion helpers
import {
  __clearSuperAdminBrokerLogoCacheForTests,
  buildSuperAdminBrokerLogoUrl,
  extractSuperAdminBrokerLogos,
  getCachedSuperAdminLogoUri,
  isDirectRenderableSuperAdminLogoUrl,
  isLocalBridgePlaceholderLogoUrl,
  isLoopbackOriginUrl,
  normalizeSuperAdminLogoUrl,
  resolveRenderableSuperAdminLogoUri,
  resolveSuperAdminOrigin,
} from './superAdminBrokerLogos';

// Import broker URL normalization, validation, and endpoint resolution utilities
import {
  ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
  ADDITIONAL_BROKER_DIRECTORY_IDS,
  PUBLIC_BROKER_DIRECTORY_BASE_URL,
  buildBrokerHealthUrl,
  ensureBrokerRestApiBase,
  isBrokerServerUrlForApiBase,
  toBrokerServiceRoot,
  containsBlockedTestNetBrokerIp,
  normalizeBrokerServerUrl,
  resolveBrokerEndpointSet,
} from './brokerRouting';

// ═══════════════════════════════════════════════════════════════════════════════
// V2 Broker Config API — https://backend.orrnn.com/api/v2/broker/config
//
// Endpoint integrated:
//   GET /broker/config — Returns broker-specific configuration
//
// Broker resolution order:
//   1. broker_id query param (explicit)
//   2. Bearer token (auto-detects logged-in user's broker)
//   3. Falls back to platform defaults if neither provided
//
// This endpoint provides the app with broker branding, feature flags,
// leverage limits, supported currencies, and legal/compliance URLs.
//
// Error responses handled:
//   200 — Success (full config or platform default fallback)
//   401 — Unauthorized (handled automatically by apiClient token refresh)
//   422 — Validation error (malformed broker_id)
//   429 — Rate limited (too many requests)
//   500 — Internal server error
//   503 — Service unavailable (backend down or maintenance)
// ═══════════════════════════════════════════════════════════════════════════════

// ─── Error Class ────────────────────────────────────────────────────────────────

/**
 * Structured error for broker config API failures.
 * Consumers can check `statusCode` to differentiate error types
 * (e.g., show a "server down" banner for 503 vs. a validation toast for 422).
 */
export class BrokerConfigError extends Error {
  // HTTP status code (or 0 for client-side network/timeout failures)
  public readonly statusCode: number;

  // Construct a typed BrokerConfigError with status code and descriptive message
  constructor(statusCode: number, message: string) {
    // Initialize base Error with the human-readable message
    super(message);

    // Set explicit error name for instanceof and stack trace diagnostics
    this.name = 'BrokerConfigError';

    // Store the HTTP status code on the error instance
    this.statusCode = statusCode;
  }
}

// ─── Response Types ─────────────────────────────────────────────────────────────

/**
 * Full broker config response when a valid broker_id is resolved.
 * GET /broker/config?broker_id=abc → 200
 */
export interface BrokerConfigResponse {
  // Unique broker tenant identifier (e.g., 'trivanta-markets', 'Orrnn')
  broker_id: string;

  // Display name of the broker shown in the app header and settings
  broker_name: string;

  // Canonical trading server name (e.g., 'RTX5-Live')
  server_name: string;

  // List of account deposit currencies supported by this broker (e.g., ['USD', 'EUR'])
  supported_currencies: string[];

  // Default account leverage pre-selected when opening a new account
  default_leverage: number;

  // Maximum leverage allowed by this broker in the leverage picker UI
  max_leverage: number;

  // Maximum number of trading accounts a user can open under this broker
  max_accounts: number;

  // Maximum number of tradable instruments exposed by this broker
  max_instruments: number;

  // Maximum number of manager seats licensed for this broker
  max_managers: number;

  // Whether new live user/account registration is enabled in the UI
  registration_enabled: boolean;

  // Whether copy-trading features are enabled for this broker tenant
  copy_trading_enabled: boolean;

  // Whether prop-firm evaluation challenges are enabled for this broker tenant
  prop_firm_enabled: boolean;

  // Operational status of the broker tenant (e.g., 'active')
  status: string;

  // URL of the broker's brand logo displayed in broker cards and headers
  logo_url: string;

  // Primary hex color code used to theme UI accents for this broker
  theme_color: string;

  // Support email address shown in the Help & Support screen
  support_email: string;

  // URL to the broker's Terms of Service document
  terms_url: string;

  // URL to the broker's Privacy Policy document
  privacy_url: string;
}

/**
 * GET /broker/servers — single entry in the broker server directory.
 * Each row describes one reachable broker endpoint that an account can be
 * created on / signed into. Multiple rows can share `broker_id` when the
 * broker exposes more than one server (region, demo/live, fallback IPs).
 */
export interface BrokerServer {
  // Optional extended API URL if the broker hosts auxiliary services separately
  extended_api_url?: string;

  // Optional origin string for the extended API
  extended_api_origin?: string;

  // Optional broker identifier used specifically by the quote feed
  feed_broker_id?: string;

  // Optional protocol mode hint (e.g., 'binary_tcp' or 'rest_ws')
  protocol_mode?: string;

  // Indicates whether this server row came from the rich schema or raw v2 listing
  directory_source?: 'rich' | 'v2_raw';

  // Numeric primary key of the server entry in the directory database
  id: number;

  // Unique broker identifier (preserves exact directory casing)
  broker_id: string;

  // Human-readable broker brand name displayed in the broker selection list
  broker_name: string;

  // Whether the broker server is currently marked active
  active?: boolean;

  // Whether the broker's platform license is currently active
  license_active?: boolean;

  // Alternate boolean flag indicating license validity
  licensed?: boolean;

  // Version stamp for the broker's routing/configuration record
  config_version?: string | number;

  // Schema version of the directory payload that produced this record
  schema_version?: string | number;

  // HTTPS service root URL for the broker (authority for REST `/api/v2`)
  server_url?: string;

  // Resolved REST API base URL (`{server_url}/api/v2`)
  market_api_url?: string;

  // Primary domain name associated with the broker
  domain_name?: string;

  // Server domain hostname
  server_domain?: string;

  // Approved services domain hostname that all broker endpoints must match
  services_domain?: string;

  // HTTPS URL used to poll the quote feed health status (`/ws/feed/status`)
  feed_status_https_url?: string;

  // Alias for the feed status URL
  feed_status_url?: string;

  // Legacy/alias field for the quote feed WebSocket URL
  feed_url?: string;

  // Alias for the quote feed WebSocket URL
  feed_ws_url?: string;

  // Canonical WSS URL for the live market quote stream (`wss://{host}/ws/feed`)
  feed_wss_url?: string;

  // Alias for the authenticated trade WebSocket URL
  trade_ws_url?: string;

  // Canonical WSS URL for the authenticated trade/account stream (`wss://{host}/ws/v2`)
  trade_wss_url?: string;

  // Generic WebSocket URL alias
  ws_url?: string;

  // Generic secure WebSocket URL alias
  wss_url?: string;

  // Optional map of role-specific domain names for the broker
  domains?: {
    // Admin portal domain
    admin?: string;

    // General domain name
    domain_name?: string;

    // Manager terminal domain
    manager?: string;

    // Trading server domain
    server?: string;

    // Services gateway domain
    services?: string;

    // Web terminal domain
    webterminal?: string;
  };

  // Optional URL for the broker's logo image
  logo_url?: string;

  // Connection protocol identifier ('http' | 'https' | 'mt5' | ...)
  protocol: string;     // 'http' | 'https' | 'mt5' | ...

  // Geographic region label (e.g., 'Global', 'eu-west')
  region: string;

  // Host:port or human-readable server label shown in the UI
  server: string;       // host:port — used as the human-readable Server name

  // IPv4 address or hostname of the underlying trading server
  server_ip: string;

  // TCP port number of the underlying trading server (e.g., 443 or 4443)
  server_port: number;

  // Whether this server entry is enabled for client selection
  enabled?: boolean;

  // Unix timestamp (in seconds) when this server entry was created
  created_at: number;   // epoch seconds

  // Optional direct Binary TCP address (`IP:port`) for the local clientcore bridge
  tcp_addr?: string;

  // Optional cleaned display name for the server without raw IP/port suffixes
  display_server?: string;
}

// Type representing a broker server validated against the strict Rich Directory schema
export type RichValidatedBrokerServer = BrokerServer & {
  // Tagged as originating from the 'rich' schema
  directory_source: 'rich';

  // Guaranteed to be explicitly enabled
  enabled: true;

  // Guaranteed to be explicitly active
  active: true;

  // Non-empty normalized configuration version string
  config_version: string;

  // Non-empty schema version string ('broker-directory.rich.v1')
  schema_version: string;

  // Validated HTTPS service root URL
  server_url: string;

  // Validated services domain authority
  services_domain: string;

  // Validated HTTPS REST API base URL
  market_api_url: string;

  // Validated WSS quote feed URL
  feed_wss_url: string;

  // Validated HTTPS feed status URL
  feed_status_https_url: string;
};

// Type representing a broker server validated from the Raw V2 Directory format
export type RawV2BrokerServer = BrokerServer & {
  // Tagged as originating from the 'v2_raw' directory listing
  directory_source: 'v2_raw';

  // Guaranteed to be enabled
  enabled: true;

  // Validated HTTPS service root URL
  server_url: string;

  // Derived REST API base URL (`{server_url}/api/v2`)
  market_api_url: string;

  // Synthesized local configuration version (`v2:{id}:{created_at}`)
  config_version: string;

  // Fixed schema identifier for raw v2 records
  schema_version: 'broker-directory.v2.raw';

  // Validated services domain authority derived from `server_url`
  services_domain: string;

  // Validated WSS quote feed URL
  feed_wss_url: string;

  // Validated HTTPS feed status URL
  feed_status_https_url: string;
};

// Union of all broker server types that have passed endpoint validation and can be selected for login
export type ValidatedBrokerServer =
  | RichValidatedBrokerServer
  | RawV2BrokerServer;

/**
 * Quarantined display metadata from an unversioned legacy directory response.
 * This shape intentionally cannot carry a URL, token, or routing field.
 */
export type BrokerDirectoryIdentity = Readonly<{
  // Discriminator indicating this entry is display-only and cannot route traffic
  kind: 'identity_only';

  // Stringified record identifier
  id: string;

  // Broker tenant identifier
  brokerId: string;

  // Human-readable broker name for read-only UI listing
  brokerName: string;
}>;

// Directory entry wrapper for a rich-schema validated broker server
export type ApprovedBrokerDirectoryEntry = Readonly<{
  // Discriminator for rich-approved server entries
  kind: 'approved';

  // The validated rich broker server object
  server: RichValidatedBrokerServer;
}>;

// Directory entry wrapper for a raw-v2 validated broker server
export type RawV2BrokerDirectoryEntry = Readonly<{
  // Discriminator for raw-v2 server entries
  kind: 'v2_server';

  // The validated raw-v2 broker server object
  server: RawV2BrokerServer;
}>;

// Discriminated union of all possible entries in a parsed broker directory result
export type BrokerDirectoryEntry =
  | BrokerDirectoryIdentity
  | ApprovedBrokerDirectoryEntry
  | RawV2BrokerDirectoryEntry;

// Complete normalized result returned when parsing or fetching the broker directory
export type BrokerDirectoryResult = Readonly<{
  // Overall directory operating mode ('approved' for rich v1, 'v2' for raw v2, 'identity_only' for legacy)
  mode: 'approved' | 'v2' | 'identity_only';

  // All parsed entries (either selectable servers or display-only identities)
  entries: readonly BrokerDirectoryEntry[];

  // Subset of servers validated under the strict rich v1 schema
  approvedServers: readonly RichValidatedBrokerServer[];

  // All servers (rich v1 or raw v2) that are approved for user selection and sign-in
  selectableServers: readonly ValidatedBrokerServer[];

  /** Display-only identities returned by the primary directory, never secondary discovery. */
  reportedBrokers?: readonly BrokerDirectoryIdentity[];

  // Selectable servers that came specifically from the primary directory (excluding secondary discovery)
  primarySelectableServers?: readonly ValidatedBrokerServer[];

  // Optional warning code when falling back to legacy identity-only mode
  warningCode?: string;
}>;

// Internal shape of an object-wrapped broker directory JSON payload
type BrokerDirectoryEnvelope = {
  // Optional schema version identifier
  schema_version?: unknown;

  // Optional array of broker records under the `brokers` key
  brokers?: unknown;

  // Optional array of legacy broker records under the `value` key
  value?: unknown;
};

// Constant defining the exact schema version string required for rich directory payloads
export const SUPPORTED_RICH_BROKER_DIRECTORY_SCHEMA_VERSION =
  'broker-directory.rich.v1' as const;

// Error thrown when a directory payload or individual record violates schema validation rules
export class BrokerDirectorySchemaError extends Error {
  // Machine-readable error code (e.g., 'missing_schema_version', 'invalid_server_url')
  public readonly code: string;

  // Optional zero-based index of the offending record within the directory array
  public readonly recordIndex?: number;

  // Construct a schema validation error with code, message, and optional record index
  constructor(code: string, message: string, recordIndex?: number) {
    // Initialize base Error with message
    super(message);

    // Set explicit error class name
    this.name = 'BrokerDirectorySchemaError';

    // Store machine-readable error code
    this.code = code;

    // Store offending record index if applicable
    this.recordIndex = recordIndex;
  }
}

/** A deterministic directory-contract failure that query callers must not retry. */
export class BrokerDirectoryContractError extends Error {
  // Machine-readable contract failure code (e.g., 'invalid_json' or schema error code)
  public readonly code: string;

  // Construct a non-retryable contract error
  constructor(code: string, message: string) {
    // Initialize base Error with message
    super(message);

    // Set explicit error class name
    this.name = 'BrokerDirectoryContractError';

    // Store machine-readable error code
    this.code = code;
  }
}

// Internal type-guard helper: returns `value` as a plain object record, or `null` if not a plain object
const asDirectoryRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

// Internal helper: extracts a required non-empty trimmed string property from a directory record or throws
const requiredDirectoryString = (
  record: Record<string, unknown>,
  key: string,
  recordIndex: number,
): string => {
  // Read raw property value from the record
  const value = record[key];

  // Reject if not a string or if empty/whitespace-only
  if (typeof value !== 'string' || !value.trim()) {
    throw new BrokerDirectorySchemaError(
      `missing_${key}`,
      `Broker directory record ${recordIndex} is missing ${key}.`,
      recordIndex,
    );
  }

  // Return trimmed string value
  return value.trim();
};

// Internal helper: extracts a required finite number property from a directory record or throws
const requiredDirectoryNumber = (
  record: Record<string, unknown>,
  key: string,
  recordIndex: number,
): number => {
  // Read raw property value from the record
  const value = record[key];

  // Reject if not a finite number
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BrokerDirectorySchemaError(
      `missing_${key}`,
      `Broker directory record ${recordIndex} is missing ${key}.`,
      recordIndex,
    );
  }

  // Return validated number
  return value;
};

// Internal helper: extracts an optional non-empty trimmed string property, returning `undefined` if absent/blank
const optionalDirectoryString = (
  record: Record<string, unknown>,
  key: string,
): string | undefined => {
  // Read raw property value
  const value = record[key];

  // Return trimmed string if non-empty, otherwise undefined
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

// Internal helper: copies optional public routing metadata fields when present on a directory record
const readPublicRoutingFields = (record: Record<string, unknown>) => ({
  // Copy extended_api_url if present
  ...(optionalDirectoryString(record, 'extended_api_url') ? { extended_api_url: optionalDirectoryString(record, 'extended_api_url') } : {}),

  // Copy extended_api_origin if present
  ...(optionalDirectoryString(record, 'extended_api_origin') ? { extended_api_origin: optionalDirectoryString(record, 'extended_api_origin') } : {}),

  // Copy feed_broker_id if present
  ...(optionalDirectoryString(record, 'feed_broker_id') ? { feed_broker_id: optionalDirectoryString(record, 'feed_broker_id') } : {}),

  // Copy protocol_mode if present
  ...(optionalDirectoryString(record, 'protocol_mode') ? { protocol_mode: optionalDirectoryString(record, 'protocol_mode') } : {}),
});

// Internal helper: validates and freezes a single record from a rich v1 broker directory payload
const parseDirectoryRecord = (
  value: unknown,
  schemaVersion: string,
  recordIndex: number,
): RichValidatedBrokerServer => {
  // Ensure the row is a plain object
  const record = asDirectoryRecord(value);
  if (!record) {
    throw new BrokerDirectorySchemaError(
      'malformed_record',
      `Broker directory record ${recordIndex} is not an object.`,
      recordIndex,
    );
  }

  // Reject records containing documentation/placeholder TEST-NET IP addresses (203.0.113.0/24)
  if (containsBlockedTestNetBrokerIp(record)) {
    throw new BrokerDirectorySchemaError(
      'blocked_test_net_endpoint',
      `Broker directory record ${recordIndex} contains a blocked TEST-NET endpoint.`,
      recordIndex,
    );
  }

  // Validate and resolve the complete set of broker endpoints (API, feed WS, feed status, trade WS)
  const resolution = resolveBrokerEndpointSet(record);
  if (!resolution.ok) {
    throw new BrokerDirectorySchemaError(
      resolution.code,
      `Broker directory record ${recordIndex} was rejected: ${resolution.message}`,
      recordIndex,
    );
  }

  // Extract the validated endpoint set
  const { endpoints } = resolution;

  // Handoff: persist exact directory server_url (service root). REST is
  // derived as {server_url}/api/v2 and must match the resolved apiBase.
  const exactServerUrl = toBrokerServiceRoot(
    normalizeBrokerServerUrl(optionalDirectoryString(record, 'server_url'))
    || endpoints.apiBase,
  );

  // Verify that server_url maps cleanly to the resolved REST apiBase
  if (!exactServerUrl || !isBrokerServerUrlForApiBase(exactServerUrl, endpoints.apiBase)) {
    throw new BrokerDirectorySchemaError(
      'invalid_server_url',
      `Broker directory record ${recordIndex} must bind server_url to its broker service root.`,
      recordIndex,
    );
  }

  // Extract optional nested `domains` map if present
  const domainsRecord = asDirectoryRecord(record.domains);
  const domains = domainsRecord
    ? {
      ...(optionalDirectoryString(domainsRecord, 'admin') ? { admin: optionalDirectoryString(domainsRecord, 'admin') } : {}),
      ...(optionalDirectoryString(domainsRecord, 'domain_name') ? { domain_name: optionalDirectoryString(domainsRecord, 'domain_name') } : {}),
      ...(optionalDirectoryString(domainsRecord, 'manager') ? { manager: optionalDirectoryString(domainsRecord, 'manager') } : {}),
      ...(optionalDirectoryString(domainsRecord, 'server') ? { server: optionalDirectoryString(domainsRecord, 'server') } : {}),
      ...(optionalDirectoryString(domainsRecord, 'services') ? { services: optionalDirectoryString(domainsRecord, 'services') } : {}),
      ...(optionalDirectoryString(domainsRecord, 'webterminal') ? { webterminal: optionalDirectoryString(domainsRecord, 'webterminal') } : {}),
    }
    : undefined;

  // Return a deeply immutable RichValidatedBrokerServer record
  return Object.freeze({
    directory_source: 'rich' as const,
    id: requiredDirectoryNumber(record, 'id', recordIndex),
    broker_id: endpoints.brokerId,
    ...readPublicRoutingFields(record),
    broker_name: requiredDirectoryString(record, 'broker_name', recordIndex),
    enabled: true,
    active: true,
    ...(optionalDirectoryString(record, 'status') ? { status: optionalDirectoryString(record, 'status') } : {}),
    ...(typeof record.license_active === 'boolean' ? { license_active: record.license_active } : {}),
    ...(typeof record.licensed === 'boolean' ? { licensed: record.licensed } : {}),
    config_version: endpoints.configVersion,
    schema_version: schemaVersion,
    services_domain: endpoints.servicesDomain,

    // REST base is derived at request time from server_url; keep market_api_url
    // aligned with the resolved apiBase for rich revalidation only.
    market_api_url: endpoints.apiBase,
    feed_wss_url: endpoints.feedWsBase,
    feed_status_https_url: endpoints.feedStatusUrl,
    ...(endpoints.tradeWsBase ? { trade_wss_url: endpoints.tradeWsBase } : {}),
    server_url: exactServerUrl,
    ...(optionalDirectoryString(record, 'domain_name') ? { domain_name: optionalDirectoryString(record, 'domain_name') } : {}),
    ...(optionalDirectoryString(record, 'server_domain') ? { server_domain: optionalDirectoryString(record, 'server_domain') } : {}),
    ...(optionalDirectoryString(record, 'feed_status_url') ? { feed_status_url: optionalDirectoryString(record, 'feed_status_url') } : {}),
    ...(optionalDirectoryString(record, 'feed_url') ? { feed_url: optionalDirectoryString(record, 'feed_url') } : {}),
    ...(optionalDirectoryString(record, 'feed_ws_url') ? { feed_ws_url: optionalDirectoryString(record, 'feed_ws_url') } : {}),
    ...(optionalDirectoryString(record, 'trade_ws_url') ? { trade_ws_url: optionalDirectoryString(record, 'trade_ws_url') } : {}),
    ...(optionalDirectoryString(record, 'ws_url') ? { ws_url: optionalDirectoryString(record, 'ws_url') } : {}),
    ...(optionalDirectoryString(record, 'wss_url') ? { wss_url: optionalDirectoryString(record, 'wss_url') } : {}),
    ...(domains && Object.keys(domains).length > 0 ? { domains } : {}),
    ...(optionalDirectoryString(record, 'logo_url') ? { logo_url: optionalDirectoryString(record, 'logo_url') } : {}),
    protocol: optionalDirectoryString(record, 'protocol') ?? '',
    region: optionalDirectoryString(record, 'region') ?? '',
    server: optionalDirectoryString(record, 'server') ?? '',
    server_ip: optionalDirectoryString(record, 'server_ip') ?? '',
    server_port: requiredDirectoryNumber(record, 'server_port', recordIndex),
    created_at: requiredDirectoryNumber(record, 'created_at', recordIndex),
  });
};

/**
 * Parses the one explicitly supported rich directory schema. Unversioned or
 * unknown payloads fail closed; the currently live unversioned response is a
 * release-contract blocker, not an alternate schema. Invalid rows are rejected
 * individually so one disabled record cannot hide unrelated approved brokers.
 */
export function parseBrokerDirectoryPayload(payload: unknown): RichValidatedBrokerServer[] {
  // Check that the top-level payload is a plain object envelope
  const envelope = asDirectoryRecord(payload) as BrokerDirectoryEnvelope | null;
  if (!envelope) {
    // Record schema failure in market data telemetry
    recordMarketDataEvent('directory_schema_result', {
      accepted: false,
      reason: 'missing_schema_version',
      topLevel: Array.isArray(payload) ? 'array' : typeof payload,
    });

    throw new BrokerDirectorySchemaError(
      'missing_schema_version',
      'Broker directory response must be a versioned object envelope.',
    );
  }

  // Extract and normalize schema_version from the envelope
  const schemaVersion =
    (typeof envelope.schema_version === 'string' || typeof envelope.schema_version === 'number')
      ? String(envelope.schema_version).trim()
      : '';

  // Reject if schema_version is missing or blank
  if (!schemaVersion) {
    recordMarketDataEvent('directory_schema_result', {
      accepted: false,
      reason: 'missing_schema_version',
    });

    throw new BrokerDirectorySchemaError(
      'missing_schema_version',
      'Broker directory response is missing schema_version.',
    );
  }

  // Reject if schema_version does not match 'broker-directory.rich.v1'
  if (schemaVersion !== SUPPORTED_RICH_BROKER_DIRECTORY_SCHEMA_VERSION) {
    recordMarketDataEvent('directory_schema_result', {
      accepted: false,
      reason: 'unsupported_schema_version',
      schemaVersion,
    });

    throw new BrokerDirectorySchemaError(
      'unsupported_schema_version',
      `Broker directory schema "${schemaVersion}" is not approved by this mobile build.`,
    );
  }

  // Check for record arrays under `brokers` and `value`
  const hasBrokers = Array.isArray(envelope.brokers);
  const hasValue = Array.isArray(envelope.value);

  // Reject ambiguous payloads that include both `brokers` and `value` arrays
  if (hasBrokers && hasValue) {
    throw new BrokerDirectorySchemaError(
      'ambiguous_directory_records',
      'Broker directory response contains multiple record collections.',
    );
  }

  // Require `brokers` array to be present
  const rows = hasBrokers ? envelope.brokers : null;
  if (!Array.isArray(rows)) {
    throw new BrokerDirectorySchemaError(
      'missing_directory_records',
      'Broker directory response is missing its brokers array.',
    );
  }

  // Collect accepted records and per-record rejection errors
  const accepted: RichValidatedBrokerServer[] = [];
  const rejected: BrokerDirectorySchemaError[] = [];
  rows.forEach((row, index) => {
    try {
      // Parse and validate each individual broker record
      accepted.push(parseDirectoryRecord(row, schemaVersion, index));
    } catch (error) {
      // Collect schema errors per row so one bad row doesn't kill valid rows
      if (error instanceof BrokerDirectorySchemaError) {
        rejected.push(error);
        return;
      }

      throw error;
    }
  });

  // If every single row was rejected, rethrow the first rejection error
  if (accepted.length === 0 && rejected.length > 0) {
    recordMarketDataEvent('directory_schema_result', {
      accepted: false,
      reason: rejected[0].code,
      rejectedCount: rejected.length,
    });

    throw rejected[0];
  }

  // Log successful rich directory validation telemetry
  recordMarketDataEvent('directory_schema_result', {
    accepted: true,
    schemaVersion,
    acceptedCount: accepted.length,
    rejectedCount: rejected.length,
  });

  // Return the list of validated rich broker servers
  return accepted;
}

// Warning code attached when a directory payload falls back to legacy display-only identities
const LEGACY_IDENTITY_ONLY_WARNING_CODE = 'legacy_directory_identity_only';

// Internal helper: reads a required string ('broker_id' or 'broker_name') from a legacy record
const requiredLegacyIdentityString = (
  record: Record<string, unknown>,
  key: 'broker_id' | 'broker_name',
  recordIndex: number,
): string => {
  const value = record[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new BrokerDirectorySchemaError(
      `missing_${key}`,
      `Legacy broker directory record ${recordIndex} is missing ${key}.`,
      recordIndex,
    );
  }

  return value.trim();
};

// Internal helper: reads a required string or numeric `id` from a legacy record as a string
const requiredLegacyIdentityId = (
  record: Record<string, unknown>,
  recordIndex: number,
): string => {
  const value = record.id;
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  throw new BrokerDirectorySchemaError(
    'missing_id',
    `Legacy broker directory record ${recordIndex} is missing id.`,
    recordIndex,
  );
};

// Schema version tag assigned to validated Raw V2 directory rows
const RAW_V2_SCHEMA_VERSION = 'broker-directory.v2.raw' as const;

// Internal helper: validates and converts a single Raw V2 broker record into a frozen RawV2BrokerServer
const acceptRawV2BrokerRecord = (
  record: Readonly<Record<string, unknown>>,
  recordIndex: number,
): RawV2BrokerServer => {
  // Normalize numeric ID (or fallback to 1-based index if string ID was provided)
  const rawId = record.id;
  const id =
    typeof rawId === 'number' && Number.isFinite(rawId)
      ? rawId
      : typeof rawId === 'string' && rawId.trim()
        ? recordIndex + 1
        : requiredDirectoryNumber(record, 'id', recordIndex);

  // Normalize creation timestamp (defaulting to 1700000000 if absent)
  const createdAt =
    typeof record.created_at === 'number' && Number.isFinite(record.created_at)
      ? record.created_at
      : 1700000000;

  // Require human-readable server label
  const server = requiredDirectoryString(record, 'server', recordIndex);

  // Read optional server IP (defaulting to loopback placeholder if omitted)
  const serverIp = optionalDirectoryString(record, 'server_ip') ?? '127.0.0.1';

  // Normalize protocol string to lowercase (defaulting to 'https')
  const protocol = (optionalDirectoryString(record, 'protocol') ?? 'https').toLowerCase();

  // Require explicit `server_url` service root
  const serverUrl = requiredDirectoryString(record, 'server_url', recordIndex);

  // Resolve feed WebSocket URL from `feed_wss_url` or its legacy aliases
  const feedWssUrl =
    optionalDirectoryString(record, 'feed_wss_url') ??
    optionalDirectoryString(record, 'feed_ws_url') ??
    optionalDirectoryString(record, 'feed_url') ??
    requiredDirectoryString(record, 'feed_wss_url', recordIndex);

  // Resolve feed status HTTPS URL from `feed_status_https_url` or `feed_status_url`
  const feedStatusHttpsUrl =
    optionalDirectoryString(record, 'feed_status_https_url') ??
    optionalDirectoryString(record, 'feed_status_url') ??
    requiredDirectoryString(record, 'feed_status_https_url', recordIndex);

  // Reject non-HTTP/HTTPS protocol declarations
  if (protocol !== 'https' && protocol !== 'http') {
    throw new BrokerDirectorySchemaError(
      'invalid_protocol',
      `Broker directory record ${recordIndex} must declare HTTP/HTTPS protocol.`,
      recordIndex,
    );
  }

  // Synthesize a deterministic config version from the row ID and creation timestamp
  const localConfigVersion = `v2:${id}:${createdAt}`;

  // Build candidate object for endpoint set resolution
  const candidate = {
    ...record,
    server_url: serverUrl,
    feed_wss_url: feedWssUrl,
    feed_status_https_url: feedStatusHttpsUrl,
    directory_source: 'v2_raw' as const,
    config_version: localConfigVersion,
  };

  // Validate endpoints and host matching via brokerRouting
  const resolution = resolveBrokerEndpointSet(candidate);
  if (!resolution.ok) {
    throw new BrokerDirectorySchemaError(
      resolution.code,
      `Broker directory record ${recordIndex} was rejected: ${resolution.message}`,
      recordIndex,
    );
  }

  const { endpoints } = resolution;

  // Handoff contract: store directory server_url exactly as the service root.
  // REST/login uses {server_url}/api/v2 via ensureBrokerRestApiBase.
  const exactServerUrl = toBrokerServiceRoot(endpoints.apiBase);
  if (!exactServerUrl || !isBrokerServerUrlForApiBase(exactServerUrl, endpoints.apiBase)) {
    throw new BrokerDirectorySchemaError(
      'invalid_server_url',
      `Broker directory record ${recordIndex} must bind server_url to its broker service root.`,
      recordIndex,
    );
  }

  // Read optional direct Binary TCP address (`IP:port`)
  const tcpAddr = optionalDirectoryString(record, 'tcp_addr');

  // Clean up optional display_server label by stripping parenthesized IP/port suffixes
  const rawDisplayServer = optionalDirectoryString(record, 'display_server');
  const displayServer = rawDisplayServer
    ? rawDisplayServer
      .replace(/\s*\((?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\)\s*/g, '')
      .replace(/\s*\([^)]*:\d+\)\s*/g, '')
      .trim() || undefined
    : undefined;

  // Read server port (defaulting to 4443 if omitted)
  const serverPort =
    typeof record.server_port === 'number' && Number.isFinite(record.server_port)
      ? record.server_port
      : 4443;

  // Return frozen validated RawV2BrokerServer object
  return Object.freeze({
    directory_source: 'v2_raw' as const,
    id,
    broker_id: endpoints.brokerId,
    ...readPublicRoutingFields(record),
    broker_name: requiredDirectoryString(record, 'broker_name', recordIndex),
    enabled: true as const,
    ...(typeof record.active === 'boolean' ? { active: record.active } : {}),
    ...(typeof record.license_active === 'boolean' ? { license_active: record.license_active } : {}),
    ...(typeof record.licensed === 'boolean' ? { licensed: record.licensed } : {}),
    config_version: endpoints.configVersion,
    schema_version: RAW_V2_SCHEMA_VERSION,
    server_url: exactServerUrl,

    // Not used for routing (server_url is authority). Kept as derived REST
    // base for any rich-style revalidation of the same host.
    market_api_url: ensureBrokerRestApiBase(exactServerUrl),
    services_domain: endpoints.servicesDomain,
    feed_wss_url: endpoints.feedWsBase,
    feed_status_https_url: endpoints.feedStatusUrl,
    ...(endpoints.tradeWsBase ? { trade_wss_url: endpoints.tradeWsBase } : {}),
    ...(optionalDirectoryString(record, 'logo_url') ? { logo_url: optionalDirectoryString(record, 'logo_url') } : {}),
    protocol: protocol === 'http' ? 'http' : 'https',
    region: optionalDirectoryString(record, 'region') ?? '',
    server: displayServer || server,
    server_ip: serverIp,
    server_port: serverPort,
    created_at: createdAt,
    ...(tcpAddr ? { tcp_addr: tcpAddr } : {}),
    ...(displayServer ? { display_server: displayServer } : {}),
  });
};

// Internal helper: parses an array of Raw V2 broker directory rows into a BrokerDirectoryResult
const parseRawV2BrokerDirectory = (
  rows: readonly unknown[],
): BrokerDirectoryResult => {
  const accepted: RawV2BrokerServer[] = [];
  const rejected: BrokerDirectorySchemaError[] = [];
  let blockedTestNetCount = 0;
  let pinnedFallbackCount = 0;

  // Inspect and validate each row in the array
  rows.forEach((value, recordIndex) => {
    const record = asDirectoryRecord(value);
    if (!record) {
      rejected.push(new BrokerDirectorySchemaError(
        'malformed_record',
        `Broker directory record ${recordIndex} is not an object.`,
        recordIndex,
      ));

      return;
    }

    // Silently skip rows explicitly marked `enabled: false`
    if (record.enabled === false) return;

    // Silently skip rows that include an `active` property set to anything other than `true`
    if (Object.prototype.hasOwnProperty.call(record, 'active') && record.active !== true) return;

    // Silently hide rows with documentation TEST-NET IPs (203.0.113.0/24)
    if (containsBlockedTestNetBrokerIp(record)) {
      blockedTestNetCount += 1;
      return;
    }

    try {
      // Attempt direct raw-v2 validation
      accepted.push(acceptRawV2BrokerRecord(record, recordIndex));
    } catch (error) {
      if (!(error instanceof BrokerDirectorySchemaError)) {
        throw error;
      }

      // Contract v3 brokers whose directory row is unusable (raw IP / ws://)
      // fall back to their published hostnames. See pinnedBrokerEndpoints.ts.
      const pinnedRecord = withPinnedBrokerEndpoints(record);
      if (pinnedRecord) {
        try {
          accepted.push(acceptRawV2BrokerRecord(pinnedRecord, recordIndex));
          pinnedFallbackCount += 1;
          return;
        } catch (pinnedError) {
          if (!(pinnedError instanceof BrokerDirectorySchemaError)) {
            throw pinnedError;
          }
        }
      }

      rejected.push(error);
    }
  });

  // If no valid servers were accepted and at least one failed validation, throw the first error
  if (accepted.length === 0 && rejected.length > 0) {
    throw rejected[0];
  }

  // Freeze resulting collections
  const selectableServers = Object.freeze(accepted) as readonly RawV2BrokerServer[];
  const entries = Object.freeze(selectableServers.map((server): RawV2BrokerDirectoryEntry => (
    Object.freeze({ kind: 'v2_server', server })
  )));

  const approvedServers = Object.freeze([]) as readonly RichValidatedBrokerServer[];

  // Emit telemetry event for the raw-v2 directory parse result
  recordMarketDataEvent('directory_schema_result', {
    accepted: true,
    mode: 'v2',
    acceptedCount: selectableServers.length,
    rejectedCount: rejected.length,
    blockedTestNetCount,
    pinnedFallbackCount,
  });

  return Object.freeze({
    mode: 'v2',
    entries,
    approvedServers,
    selectableServers,
  });
};

// Internal helper: parses legacy `{ value: [...] }` payloads into quarantined display-only identities
const parseLegacyBrokerDirectoryIdentities = (
  rows: readonly unknown[],
): BrokerDirectoryResult => {
  const accepted: BrokerDirectoryIdentity[] = [];
  const rejected: BrokerDirectorySchemaError[] = [];

  rows.forEach((value, recordIndex) => {
    const record = asDirectoryRecord(value);
    if (!record) {
      rejected.push(new BrokerDirectorySchemaError(
        'malformed_record',
        `Legacy broker directory record ${recordIndex} is not an object.`,
        recordIndex,
      ));

      return;
    }

    // An explicit backend disable is safe to honor for display. Missing
    // approval is still never upgraded into routing authority.
    if (record.enabled === false) return;

    try {
      // Deliberately copy only display identity. Every endpoint-like field in
      // the legacy object is discarded so it can never become routing authority.
      accepted.push(Object.freeze({
        kind: 'identity_only',
        id: requiredLegacyIdentityId(record, recordIndex),
        brokerId: requiredLegacyIdentityString(record, 'broker_id', recordIndex),
        brokerName: requiredLegacyIdentityString(record, 'broker_name', recordIndex),
      }));
    } catch (error) {
      if (error instanceof BrokerDirectorySchemaError) {
        rejected.push(error);
        return;
      }

      throw error;
    }
  });

  if (accepted.length === 0 && rejected.length > 0) {
    throw rejected[0];
  }

  const entries = Object.freeze(accepted);
  const approvedServers = Object.freeze([]) as readonly RichValidatedBrokerServer[];
  const selectableServers = Object.freeze([]) as readonly ValidatedBrokerServer[];

  recordMarketDataEvent('directory_schema_result', {
    accepted: false,
    identityDisplayAccepted: true,
    mode: 'identity_only',
    reason: LEGACY_IDENTITY_ONLY_WARNING_CODE,
    identityCount: entries.length,
    rejectedCount: rejected.length,
  });

  return Object.freeze({
    mode: 'identity_only',
    entries,
    approvedServers,
    selectableServers,
    warningCode: LEGACY_IDENTITY_ONLY_WARNING_CODE,
  });
};

/**
 * Parses either the approved rich contract or a quarantined legacy listing.
 * Legacy records can populate a read-only broker-name list, but they never
 * populate `approvedServers` and therefore cannot authorize any connection.
 */
export function parseBrokerDirectoryListingPayload(payload: unknown): BrokerDirectoryResult {
  // Top-level JSON array is treated as a Raw V2 broker directory listing
  if (Array.isArray(payload)) {
    return parseRawV2BrokerDirectory(payload);
  }

  // Inspect object envelope if not a bare array
  const envelope = asDirectoryRecord(payload);
  const hasSchemaVersion = envelope
    ? Object.prototype.hasOwnProperty.call(envelope, 'schema_version')
    : false;

  // Handle object-wrapped Raw V2 payloads (`{ brokers: [...] }` or `{ servers: [...] }`)
  if (
    envelope &&
    (!hasSchemaVersion ||
      envelope.schema_version === 2 ||
      envelope.schema_version === '2' ||
      envelope.schema_version === RAW_V2_SCHEMA_VERSION) &&
    (Array.isArray(envelope.brokers) || Array.isArray((envelope as Record<string, unknown>).servers))
  ) {
    const rawRows = Array.isArray(envelope.brokers)
      ? envelope.brokers
      : (envelope as Record<string, unknown>).servers as unknown[];

    return parseRawV2BrokerDirectory(rawRows);
  }

  // Handle legacy unversioned `{ value: [...] }` payloads as quarantined identity-only records
  if (envelope && !hasSchemaVersion && Array.isArray(envelope.value)) {
    return parseLegacyBrokerDirectoryIdentities(envelope.value);
  }

  // Unknown/unversioned envelopes and unsupported versions retain the strict
  // parser's fail-closed behavior.
  const approvedServers = Object.freeze([
    ...parseBrokerDirectoryPayload(payload),
  ]) as readonly RichValidatedBrokerServer[];

  const entries = Object.freeze(approvedServers.map((server): ApprovedBrokerDirectoryEntry => (
    Object.freeze({ kind: 'approved', server })
  )));

  return Object.freeze({
    mode: 'approved',
    entries,
    approvedServers,
    selectableServers: approvedServers,
  });
}

/**
 * Fallback response when broker_id is not found or not provided.
 * The API returns 200 with platform defaults that have a different shape
 * (some fields are string-typed numbers, different field names).
 */
export interface BrokerConfigFallbackResponse {
  // Default platform broker name
  broker_name: string;

  // Default platform logo URL
  logo_url: string;

  // Default platform hex theme color
  theme_color: string;

  // Default platform support email
  support_email: string;

  // Default platform support phone number
  support_phone: string;

  // Default platform terms URL
  terms_url: string;

  // Default platform privacy URL
  privacy_url: string;

  // Maximum leverage represented as a string in fallback responses
  max_leverage: string;        // Note: string in fallback, number in full response

  // Minimum deposit amount as a string
  min_deposit: string;

  // Minimum withdrawal amount as a string
  min_withdrawal: string;

  // String boolean ("true" | "false") indicating platform maintenance mode
  maintenance_mode: string;    // "true" | "false" as strings

  // JSON-encoded string array of allowed country codes
  allowed_countries: string;   // JSON string array
}

// ─── Status-specific error messages ─────────────────────────────────────────────

// Human-readable error descriptions mapped by HTTP status code for UI error banners/toasts
const HTTP_ERROR_MESSAGES: Record<number, string> = {
  401: 'Authentication required — please log in again',
  403: 'Access denied — insufficient permissions for this broker',
  404: 'Broker not found',
  422: 'Invalid broker ID format — please check and try again',
  429: 'Too many requests — please wait a moment and retry',
  500: 'Server error — the trading platform encountered an issue',
  502: 'Bad gateway — unable to reach the trading backend',
  503: 'Service unavailable — the trading platform is under maintenance',
  504: 'Gateway timeout — the trading backend took too long to respond',
};

// ─── Type guard ─────────────────────────────────────────────────────────────────

/**
 * Checks if the response is a full broker config (has broker_id field)
 * versus a platform default fallback.
 */
// Keep broker directory lookups bounded so login/account navigation never
// waits on a long network stall before the next touch can be handled.
// Directory discovery is a cold-start request and can pay DNS + TCP + TLS
// setup on a mobile network. Keep enough headroom for transient/cold latency;
// the query layer still owns bounded retries and the UI remains fail-closed.
const BROKER_SERVERS_TIMEOUT_MS = 10000;

/** Shown when the directory answers with something other than JSON. */
export const BROKER_LIST_UNAVAILABLE_MESSAGE =
  'Broker list unavailable: the broker directory returned a non-JSON response.';

// Give 2G/3G cold 3-RTT DNS + TCP + TLS handshakes enough headroom so healthy
// brokers never falsely fail login or account switching with "Selected broker is
// unavailable". The probe additionally retries once on timeout only.
const BROKER_HEALTH_TIMEOUT_MS = 8000;

// Safely normalize any broker ID value to a lowercase lookup key.
// Non-string values (missing, null, number, object) become empty text, so a
// directory row or config without a usable `broker_id` can never crash on `.trim()`.
const normalizeBrokerIdKey = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';

// Type guard that distinguishes a full BrokerConfigResponse from a BrokerConfigFallbackResponse.
// Accepts any runtime value: null, undefined, and primitives simply return false.
export function isBrokerConfigFull(
  data: unknown,
): data is BrokerConfigResponse {
  if (typeof data !== 'object' || data === null || !('broker_id' in data)) return false;
  const brokerId = (data as { broker_id?: unknown }).broker_id;
  return typeof brokerId === 'string' && brokerId.trim().length > 0;
}

/**
 * Parses a raw `/broker/config` JSON payload into a `BrokerConfigResponse`.
 *
 * - Unwraps a `{ data: { ... } }` envelope when `data` is a plain object.
 * - Keeps every other field untouched (e.g. `server_name`, `broker_name`).
 * - When `broker_id` is missing or not a non-empty string (unauthenticated or
 *   platform-default fallback response), the result carries no `broker_id`
 *   instead of crashing or falsely stamping another broker's identity, so
 *   `isBrokerConfigFull` reports false and branding consumers skip it.
 *
 * @throws BrokerConfigError when the payload is not a plain object.
 */
export function parseBrokerConfigPayload(payload: unknown, statusCode = 200): BrokerConfigResponse {
  // Unwrap a `{ data: ... }` envelope only when `data` is a non-null plain object.
  const record = asDirectoryRecord(payload);
  const unwrapped = record && asDirectoryRecord(record.data) ? record.data as Record<string, unknown> : record;
  if (!unwrapped) {
    throw new BrokerConfigError(statusCode, 'Broker config returned an invalid response.');
  }

  // Copy the fields, then keep a trimmed `broker_id` only when it is a usable string.
  const normalized = { ...unwrapped };
  const brokerId = typeof normalized.broker_id === 'string' && normalized.broker_id.trim().length > 0
    ? normalized.broker_id.trim()
    : undefined;
  if (brokerId === undefined) {
    delete normalized.broker_id;
  } else {
    normalized.broker_id = brokerId;
  }
  return normalized as unknown as BrokerConfigResponse;
}

// ─── API Function ───────────────────────────────────────────────────────────────

/**
 * GET /broker/config
 *
 * Fetches broker-specific configuration. Uses apiClient for automatic
 * Bearer token injection and 401 refresh handling.
 *
 * @param brokerId - Optional broker ID. If omitted, the backend resolves
 *                   the broker from the JWT Bearer token or falls back to
 *                   platform defaults.
 * @returns BrokerConfigResponse with branding, feature flags, limits, and URLs
 * @throws BrokerConfigError with status-specific message on failure:
 *         - 422: Invalid/malformed broker_id
 *         - 429: Rate limited
 *         - 500: Internal server error
 *         - 503: Service unavailable / maintenance mode
 *         - Other non-200: Generic error with HTTP status
 */
// Single-flight coalescing maps for `/broker/config` so concurrent callers share one HTTP fetch.
const inFlightAuthBrokerConfigs = new Map<string, Promise<BrokerConfigResponse>>();
const inFlightPublicBrokerConfigs = new Map<string, Promise<PublicBrokerSignUpConfig>>();
const inFlightSignInConfigProbes = new Map<string, Promise<Response>>();

export async function getBrokerConfig(brokerId?: string): Promise<BrokerConfigResponse> {
  // Build endpoint with optional broker_id query parameter
  const endpoint = brokerId
    ? `/broker/config?broker_id=${encodeURIComponent(brokerId)}`
    : '/broker/config';

  const existing = inFlightAuthBrokerConfigs.get(endpoint);
  if (existing) {
    return existing;
  }

  const requestPromise = (async (): Promise<BrokerConfigResponse> => {
    let response: Response;

    try {
      // Keep the directory schema parser importable in a plain Node test/runtime;
      // the React Native auth client is loaded only when this authenticated API
      // function actually runs.
      const { apiClient } = await import('./apiClient');
      response = await apiClient(endpoint);
    } catch (networkError) {
      // Network-level failures (DNS, timeout, connection refused)
      throw new BrokerConfigError(
        0,
        'Network error — unable to connect to the trading server. Please check your connection.'
      );
    }

    // ─── Handle non-200 HTTP responses with status-specific messages ────────
    if (!response.ok) {
      let serverMessage = '';
      try {
        const errorData = await response.json();
        serverMessage = errorData.detail || errorData.message || errorData.error || '';
      } catch (_e) {
        // Response body not parseable — use status-based message
      }

      const statusMessage = HTTP_ERROR_MESSAGES[response.status]
        || `Unexpected error (HTTP ${response.status})`;

      // Combine status-specific message with server detail when available
      const fullMessage = serverMessage
        ? `${statusMessage}: ${serverMessage}`
        : statusMessage;

      throw new BrokerConfigError(response.status, fullMessage);
    }

    // Parse the JSON body; a non-JSON body is an invalid-response error, never a crash.
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new BrokerConfigError(response.status, 'Broker config returned an invalid response.');
    }

    // Normalize the payload (envelope unwrap + safe `broker_id` handling) before returning it.
    return parseBrokerConfigPayload(payload, response.status);
  })();

  inFlightAuthBrokerConfigs.set(endpoint, requestPromise);
  try {
    return await requestPromise;
  } finally {
    if (inFlightAuthBrokerConfigs.get(endpoint) === requestPromise) {
      inFlightAuthBrokerConfigs.delete(endpoint);
    }
  }
}

/** Retain returned names even when a row's endpoints cannot authorize a connection. */
export function readReportedBrokerIdentities(payload: unknown): readonly BrokerDirectoryIdentity[] {
  // Extract record array from top-level array or envelope (`brokers` / `value`)
  const envelope = asDirectoryRecord(payload);
  const rows = Array.isArray(payload) ? payload : Array.isArray(envelope?.brokers) ? envelope.brokers : Array.isArray(envelope?.value) ? envelope.value : [];

  // Deduplicate display identities by brokerId
  const identities = new Map<string, BrokerDirectoryIdentity>();
  for (const value of rows) {
    const record = asDirectoryRecord(value);

    // Skip malformed, disabled, or inactive records
    if (!record || record.enabled === false || record.active === false) continue;
    const brokerId = typeof record.broker_id === 'string' ? record.broker_id.trim() : '';
    const brokerName = typeof record.broker_name === 'string' ? record.broker_name.trim() : '';
    if (!brokerId || !brokerName || identities.has(brokerId)) continue;
    identities.set(brokerId, Object.freeze({ kind: 'identity_only', id: String(record.id ?? brokerId), brokerId, brokerName }));
  }

  return Object.freeze([...identities.values()]);
}

const EMPTY_SUPER_ADMIN_LOGOS: ReadonlyMap<string, string> = new Map();

type AdditionalBrokerDirectoryFetch = Readonly<{
  directory: BrokerDirectoryResult | null;
  logos: ReadonlyMap<string, string>;
}>;

/** Fetches and decodes raw JSON from `${baseUrl}/broker/servers`. */
const fetchBrokerDirectoryRawFromBase = async (
  baseUrl: string,
): Promise<unknown> => {
  // Single directory request carrying the shared broker.servers latency label.
  const requestServers = () => timedFetch(`${baseUrl}/broker/servers`, {
    headers: { accept: 'application/json' },
  }, {
    label: 'broker.servers',
    method: 'GET',
    endpoint: '/broker/servers',
    source: 'broker',
    timeoutMs: BROKER_SERVERS_TIMEOUT_MS,
  });

  let response: Response;
  try {
    // Request `/broker/servers` from the directory base URL with a 10s timeout
    response = await requestServers();
    // On mobile cold start over 4G/5G, the embedded loopback bridge listener can accept
    // connections before its upstream Binary TCP tunnel finishes dialing and briefly return
    // 502/503/504. Wait for bridge tunnel readiness and retry once cleanly.
    if (
      !response.ok &&
      isLoopbackOriginUrl(baseUrl) &&
      (response.status === 502 || response.status === 503 || response.status === 504) &&
      !isTimedFetchBackgroundSuspended() &&
      !isTimedFetchOtaReloadQuiesced()
    ) {
      await waitForLoopbackBridgeReady(baseUrl, { maxWaitMs: 2500 });
      response = await requestServers();
    }
  } catch (firstError) {
    // A loopback bridge that is still waking up can refuse the very first
    // connection. Wait briefly for the local bridge to accept connections
    // and retry once before giving up, unless this failure is a lifecycle
    // suspension (backgrounded app or OTA reload quiesce) that stays fast-fail.
    const isLifecycleSuspended = isAbortOrLifecycleSuspensionError(firstError)
      || isTimedFetchBackgroundSuspended()
      || isTimedFetchOtaReloadQuiesced();
    let networkError: unknown = firstError;
    let retriedResponse: Response | null = null;
    if (isLoopbackOriginUrl(baseUrl) && !isLifecycleSuspended) {
      try {
        await waitForLoopbackBridgeReady(baseUrl, { maxWaitMs: 2500 });
        retriedResponse = await requestServers();
      } catch (retryError) {
        networkError = retryError;
      }
    }

    if (!retriedResponse) {
      // Preserve lifecycle-suspension aborts (e.g. iOS cold-launch `'inactive'` frame)
      // untouched so `recoverLifecycleAbortedActiveQueries()` automatically refetches
      // `/broker/servers` the instant the app reaches `'active'` instead of stranding
      // Quotes on "Unable to load market quotes".
      if (isAbortOrLifecycleSuspensionError(networkError)) {
        throw networkError;
      }

      // Convert AbortError / TimeoutError into a user-friendly timeout error message
      if (networkError instanceof Error && (networkError.name === 'AbortError' || networkError.name === 'TimeoutError')) {
        throw new BrokerConfigError(
          0,
          'Broker list request timed out. Please check your connection and try again.',
        );
      }

      // Convert other errors into a network error message
      throw new BrokerConfigError(
        0,
        'Network error — unable to load broker list. Please check your connection.',
      );
    }

    response = retriedResponse;
  }

  // Handle non-2xx HTTP responses from the directory server
  if (!response.ok) {
    let serverMessage = '';
    try {
      const errorData = await response.json();
      serverMessage = errorData.detail || errorData.message || errorData.error || '';
    } catch {
      // ignore non-JSON error bodies
    }

    const statusMessage = HTTP_ERROR_MESSAGES[response.status]
      || `Unexpected error (HTTP ${response.status})`;
    const fullMessage = serverMessage ? `${statusMessage}: ${serverMessage}` : statusMessage;
    throw new BrokerConfigError(response.status, fullMessage);
  }

  // A non-JSON body (for example an HTML page from a wrong host) is an error,
  // never an empty list, so the query layer cannot cache it as 'no brokers'.
  try {
    return await response.json();
  } catch {
    throw new BrokerDirectoryContractError(
      'invalid_json',
      BROKER_LIST_UNAVAILABLE_MESSAGE,
    );
  }
};

/** Parses validated directory listing data with contract error wrapping. */
const parseBrokerDirectoryData = (
  data: unknown,
  sourceBaseUrl: string,
): BrokerDirectoryResult => {
  try {
    // Parse and validate the directory listing payload
    const directory = parseBrokerDirectoryListingPayload(data);
    const sourceSuperAdminOrigin = resolveSuperAdminOrigin(sourceBaseUrl);

    if (!sourceSuperAdminOrigin) {
      return Object.freeze({
        ...directory,
        reportedBrokers: readReportedBrokerIdentities(data),
        primarySelectableServers: directory.selectableServers,
      });
    }

    // Rewrite any internal reverse-proxy loopback logo URL (e.g. https://127.0.0.1:18102/...)
    // against this public Super Admin directory's own origin.
    const normalizeServerLogo = <T extends ValidatedBrokerServer>(server: T): T => {
      if (!server.logo_url) return server;
      const normalized = normalizeSuperAdminLogoUrl(server.logo_url, sourceBaseUrl);
      if (!normalized || normalized === server.logo_url) return server;
      return Object.freeze({ ...server, logo_url: normalized }) as unknown as T;
    };

    const entries = Object.freeze(directory.entries.map((entry) => (
      entry.kind === 'identity_only'
        ? entry
        : Object.freeze({ ...entry, server: normalizeServerLogo(entry.server) })
    ))) as readonly BrokerDirectoryEntry[];
    const approvedServers = Object.freeze(
      directory.approvedServers.map(normalizeServerLogo),
    ) as readonly RichValidatedBrokerServer[];
    const selectableServers = Object.freeze(
      directory.selectableServers.map(normalizeServerLogo),
    ) as readonly ValidatedBrokerServer[];

    return Object.freeze({
      ...directory,
      entries,
      approvedServers,
      selectableServers,
      reportedBrokers: readReportedBrokerIdentities(data),
      primarySelectableServers: selectableServers,
    });
  } catch (error) {
    if (error instanceof BrokerDirectoryContractError) {
      throw error;
    }

    // Wrap schema errors into deterministic BrokerDirectoryContractError so callers don't retry bad schemas
    if (error instanceof BrokerDirectorySchemaError) {
      throw new BrokerDirectoryContractError(
        error.code,
        `Broker directory contract rejected (${error.code}): ${error.message}`,
      );
    }

    throw error;
  }
};

/** Public broker directory; names and validated endpoints share one response. */
const fetchBrokerDirectoryFromBase = async (
  baseUrl: string,
): Promise<BrokerDirectoryResult> => {
  const data = await fetchBrokerDirectoryRawFromBase(baseUrl);
  return parseBrokerDirectoryData(data, baseUrl);
};

/**
 * Fetches the optional secondary / Super Admin directory once, extracting both
 * Super Admin broker logo URLs (even when raw-IP rows are rejected under the
 * Binary TCP routing contract) and any allowlisted validated broker rows.
 */
const fetchAdditionalBrokerDirectoryAndLogos = async (
  baseUrl: string,
): Promise<AdditionalBrokerDirectoryFetch> => {
  const data = await fetchBrokerDirectoryRawFromBase(baseUrl);
  const logos = extractSuperAdminBrokerLogos(data, baseUrl);
  let directory: BrokerDirectoryResult | null = null;
  try {
    directory = parseBrokerDirectoryData(data, baseUrl);
  } catch {
    directory = null;
  }
  return Object.freeze({ directory, logos });
};

type BrokerNetworkQualityModule = {
  isOfflineNetwork?: () => boolean;
  isLowBandwidthNetwork?: () => boolean;
};

let cachedBrokerNetworkQuality: BrokerNetworkQualityModule | null = null;
const readBrokerNetworkQuality = (): BrokerNetworkQualityModule | null => {
  if (cachedBrokerNetworkQuality) return cachedBrokerNetworkQuality;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedBrokerNetworkQuality = require('../utils/networkQuality') as BrokerNetworkQualityModule;
    return cachedBrokerNetworkQuality;
  } catch {
    return null;
  }
};

const shouldDeferBackgroundBrokerLogoWarmup = (): boolean => {
  const nq = readBrokerNetworkQuality();
  return Boolean(nq?.isOfflineNetwork?.() || nq?.isLowBandwidthNetwork?.());
};

const MAX_CONCURRENT_DIRECTORY_LOGO_RESOLVES = 2;

const resolveLogoUrlsWithBoundedConcurrency = async (
  urls: readonly string[],
  forceRefresh: boolean,
): Promise<Map<string, string>> => {
  const resolved = new Map<string, string>();
  let nextIndex = 0;
  const workerCount = Math.min(MAX_CONCURRENT_DIRECTORY_LOGO_RESOLVES, urls.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < urls.length) {
        const index = nextIndex;
        nextIndex += 1;
        const url = urls[index];
        const uri = await resolveRenderableSuperAdminLogoUri(url, { forceRefresh }).catch(() => url);
        resolved.set(url, uri);
      }
    }),
  );

  return resolved;
};

/**
 * Attaches Super Admin broker logos onto directory rows that only carry dead
 * local TCP bridge placeholder paths (e.g. `127.0.0.1:18404/brand/terminal-icon.png`)
 * or no logo yet, without altering any routing endpoints.
 *
 * When `forceRefresh` is false (default on cold start / normal directory loads),
 * never blocks directory resolution waiting on network logo downloads: returns
 * cached or direct URLs immediately and warms `.ico` / extensionless logos in
 * the background with bounded concurrency (max 2) only on non-constrained links.
 */
const applySuperAdminBrokerLogosToDirectory = async (
  directory: BrokerDirectoryResult,
  superAdminLogos: ReadonlyMap<string, string>,
  superAdminBaseUrl: string,
  options?: { forceRefresh?: boolean },
): Promise<BrokerDirectoryResult> => {
  const superAdminOrigin = resolveSuperAdminOrigin(superAdminBaseUrl);
  const allServers: ValidatedBrokerServer[] = [...directory.selectableServers];
  for (const entry of directory.entries) {
    if (entry.kind !== 'identity_only') {
      allServers.push(entry.server);
    }
  }

  const candidateByBrokerKey = new Map<string, string>();
  let needsRewrite = false;

  for (const server of allServers) {
    const brokerKey = normalizeBrokerIdKey(server.broker_id);
    if (!brokerKey) continue;

    const currentLogo = typeof server.logo_url === 'string' ? server.logo_url.trim() : '';
    const isPlaceholder = isLocalBridgePlaceholderLogoUrl(currentLogo);
    if (currentLogo && !isPlaceholder) {
      continue;
    }

    const mappedLogo = superAdminLogos.get(brokerKey) ?? '';
    const candidateLogo =
      mappedLogo ||
      (isPlaceholder && superAdminOrigin
        ? buildSuperAdminBrokerLogoUrl(server.broker_id, superAdminBaseUrl)
        : '');

    if (candidateLogo) {
      candidateByBrokerKey.set(brokerKey, candidateLogo);
      needsRewrite = true;
    } else if (isPlaceholder) {
      needsRewrite = true;
    }
  }

  if (!needsRewrite) {
    return directory;
  }

  const forceRefresh = options?.forceRefresh === true;
  const uniqueCandidateUrls = [...new Set(candidateByBrokerKey.values())];
  let resolvedByCandidateUrl: Map<string, string>;

  if (forceRefresh) {
    resolvedByCandidateUrl = await resolveLogoUrlsWithBoundedConcurrency(uniqueCandidateUrls, true);
  } else {
    resolvedByCandidateUrl = new Map<string, string>();
    const backgroundResolveUrls: string[] = [];

    for (const url of uniqueCandidateUrls) {
      const cachedUri = getCachedSuperAdminLogoUri(url);
      if (cachedUri !== null) {
        resolvedByCandidateUrl.set(url, cachedUri);
        continue;
      }

      if (isDirectRenderableSuperAdminLogoUrl(url)) {
        resolvedByCandidateUrl.set(url, url);
        continue;
      }

      // Return the direct normalized URL immediately without blocking cold start,
      // and warm `.ico` / extensionless proxy endpoints asynchronously off-path.
      resolvedByCandidateUrl.set(url, url);
      backgroundResolveUrls.push(url);
    }

    if (backgroundResolveUrls.length > 0 && !shouldDeferBackgroundBrokerLogoWarmup()) {
      void resolveLogoUrlsWithBoundedConcurrency(backgroundResolveUrls, false);
    }
  }

  const patchServerLogo = <T extends ValidatedBrokerServer>(server: T): T => {
    const currentLogo = typeof server.logo_url === 'string' ? server.logo_url.trim() : '';
    const isPlaceholder = isLocalBridgePlaceholderLogoUrl(currentLogo);
    if (currentLogo && !isPlaceholder) {
      return server;
    }

    const brokerKey = normalizeBrokerIdKey(server.broker_id);
    const candidateUrl = candidateByBrokerKey.get(brokerKey);
    const nextLogo = candidateUrl ? (resolvedByCandidateUrl.get(candidateUrl) ?? '') : '';

    if (nextLogo) {
      if (nextLogo === server.logo_url) return server;
      return Object.freeze({ ...server, logo_url: nextLogo }) as unknown as T;
    }

    if (isPlaceholder) {
      const { logo_url: _removed, ...rest } = server;
      return Object.freeze(rest) as T;
    }

    return server;
  };

  const entries = Object.freeze(directory.entries.map((entry) => (
    entry.kind === 'identity_only'
      ? entry
      : Object.freeze({ ...entry, server: patchServerLogo(entry.server) })
  ))) as readonly BrokerDirectoryEntry[];
  const approvedServers = Object.freeze(
    directory.approvedServers.map(patchServerLogo),
  ) as readonly RichValidatedBrokerServer[];
  const selectableServers = Object.freeze(
    directory.selectableServers.map(patchServerLogo),
  ) as readonly ValidatedBrokerServer[];
  const primarySelectableServers = directory.primarySelectableServers
    ? (Object.freeze(
      directory.primarySelectableServers.map(patchServerLogo),
    ) as readonly ValidatedBrokerServer[])
    : undefined;

  return Object.freeze({
    ...directory,
    entries,
    approvedServers,
    selectableServers,
    ...(primarySelectableServers ? { primarySelectableServers } : {}),
  });
};

// Internal helper: extracts the broker ID from any BrokerDirectoryEntry variant
const directoryEntryBrokerId = (entry: BrokerDirectoryEntry): string =>
  entry.kind === 'identity_only' ? entry.brokerId : entry.server.broker_id;

// Internal helper: merges allowlisted brokers from an optional secondary directory into the primary directory result
const mergeAdditionalBrokerDirectory = (
  primary: BrokerDirectoryResult,
  additional: BrokerDirectoryResult,
  allowedBrokerIds: readonly string[],
): BrokerDirectoryResult => {
  // Build case-insensitive lookup sets for allowlisted IDs and existing primary IDs
  const allowed = new Set(allowedBrokerIds.map((brokerId) => normalizeBrokerIdKey(brokerId)));
  const primaryEntryIds = new Set(
    primary.entries.map((entry) => normalizeBrokerIdKey(directoryEntryBrokerId(entry))),
  );

  const primarySelectableIds = new Set(
    primary.selectableServers.map((server) => normalizeBrokerIdKey(server.broker_id)),
  );

  const primaryApprovedIds = new Set(
    primary.approvedServers.map((server) => normalizeBrokerIdKey(server.broker_id)),
  );

  const isAllowed = (brokerId: string) => allowed.has(normalizeBrokerIdKey(brokerId));

  // Keep only allowlisted entries from `additional` that are not already in `primary`
  const extraEntries = additional.entries.filter((entry) => {
    const brokerId = normalizeBrokerIdKey(directoryEntryBrokerId(entry));
    return allowed.has(brokerId) && !primaryEntryIds.has(brokerId);
  });

  const extraSelectableServers = additional.selectableServers.filter((server) => {
    const brokerId = normalizeBrokerIdKey(server.broker_id);
    return isAllowed(brokerId) && !primarySelectableIds.has(brokerId);
  });

  const extraApprovedServers = additional.approvedServers.filter((server) => {
    const brokerId = normalizeBrokerIdKey(server.broker_id);
    return isAllowed(brokerId) && !primaryApprovedIds.has(brokerId);
  });

  // Return primary unchanged if no extra brokers were contributed
  if (extraEntries.length === 0 && extraSelectableServers.length === 0) {
    return primary;
  }

  // Return merged directory result while preserving primary's reportedBrokers and primarySelectableServers
  return Object.freeze({
    mode: primary.mode === 'identity_only' && extraSelectableServers.length > 0
      ? additional.mode
      : primary.mode,
    entries: Object.freeze([...primary.entries, ...extraEntries]),
    approvedServers: Object.freeze([...primary.approvedServers, ...extraApprovedServers]),
    selectableServers: Object.freeze([
      ...primary.selectableServers,
      ...extraSelectableServers,
    ]),
    reportedBrokers: primary.reportedBrokers,
    primarySelectableServers: primary.primarySelectableServers,
    ...(primary.warningCode ? { warningCode: primary.warningCode } : {}),
  });
};

// Short-lived (30s) read cache for directory responses per origin URL
const brokerDirectoryReadCache = createBrokerDirectoryReadCache<BrokerDirectoryResult>(30_000);
const additionalBrokerDirectoryReadCache = createBrokerDirectoryReadCache<AdditionalBrokerDirectoryFetch>(30_000);

// After a deferred (background) loopback warmup of the remote Super Admin
// directory fails, default reads skip re-warming for this long so a slow or
// unauthorized (401) Super Admin is not hammered on every guest startup.
const ADDITIONAL_DIRECTORY_DEFERRED_FAILURE_COOLDOWN_MS = 60_000;
const additionalDirectoryDeferredFailureAt = new Map<string, number>();

/** Test seam; cached records are process-local and never stored as routing authority. */
export const __clearBrokerDirectoryReadCacheForTests = () => {
  brokerDirectoryReadCache.clear();
  additionalBrokerDirectoryReadCache.clear();
  additionalDirectoryDeferredFailureAt.clear();
  __clearSuperAdminBrokerLogoCacheForTests();
};

export interface GetBrokerDirectoryOptions {
  /**
   * When true, bypasses cached logo resolutions and awaits fresh cache-busted
   * Super Admin logo downloads. Defaults to false so cold start and low-bandwidth
   * directory loads never block on downloading every broker's logo binary.
   */
  forceRefresh?: boolean;
}

// Fetches the full broker directory (starting primary and optional secondary / Super Admin origins in parallel)
export async function getBrokerDirectory(
  options?: GetBrokerDirectoryOptions,
): Promise<BrokerDirectoryResult> {
  const forceRefresh = options?.forceRefresh === true;
  if (!PUBLIC_BROKER_DIRECTORY_BASE_URL) {
    throw new BrokerConfigError(
      0,
      'Broker directory is not configured for this release.',
    );
  }

  // Full directory refreshes stay fresh while sharing any read already underway.
  const primaryRequest = brokerDirectoryReadCache.read(
    PUBLIC_BROKER_DIRECTORY_BASE_URL,
    () => fetchBrokerDirectoryFromBase(PUBLIC_BROKER_DIRECTORY_BASE_URL),
    true,
  );

  const isPrimaryLoopback = isLoopbackOriginUrl(PUBLIC_BROKER_DIRECTORY_BASE_URL);
  const shouldFetchAdditional = Boolean(
    ADDITIONAL_BROKER_DIRECTORY_BASE_URL
    && ADDITIONAL_BROKER_DIRECTORY_BASE_URL !== PUBLIC_BROKER_DIRECTORY_BASE_URL
    && (
      ADDITIONAL_BROKER_DIRECTORY_IDS.length > 0
      || (isPrimaryLoopback && Boolean(resolveSuperAdminOrigin(ADDITIONAL_BROKER_DIRECTORY_BASE_URL)))
    ),
  );

  // When the primary directory is the embedded loopback bridge, never block
  // guest startup on the remote Super Admin directory, even when extra
  // broker IDs are allowlisted for it: warm it in the background and use any
  // already-cached copy immediately. A failed background warmup enters a
  // short cooldown so default reads do not hammer a slow or unauthorized
  // Super Admin. Forced refreshes and non-loopback primaries keep the
  // existing parallel await-both behavior.
  const canDeferLoopbackAdditional = isPrimaryLoopback && !forceRefresh;

  let primary: BrokerDirectoryResult;
  let additional: AdditionalBrokerDirectoryFetch | null;

  if (shouldFetchAdditional && canDeferLoopbackAdditional) {
    const cachedLoopbackAdditional = additionalBrokerDirectoryReadCache.peek(ADDITIONAL_BROKER_DIRECTORY_BASE_URL);
    const lastDeferredFailureAt = additionalDirectoryDeferredFailureAt.get(ADDITIONAL_BROKER_DIRECTORY_BASE_URL);
    const inDeferredFailureCooldown = lastDeferredFailureAt !== undefined
      && Date.now() - lastDeferredFailureAt < ADDITIONAL_DIRECTORY_DEFERRED_FAILURE_COOLDOWN_MS;

    if (!cachedLoopbackAdditional && !inDeferredFailureCooldown) {
      void additionalBrokerDirectoryReadCache.read(
        ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
        () => fetchAdditionalBrokerDirectoryAndLogos(ADDITIONAL_BROKER_DIRECTORY_BASE_URL),
        true,
      ).then((res) => {
        additionalDirectoryDeferredFailureAt.delete(ADDITIONAL_BROKER_DIRECTORY_BASE_URL);
        return res;
      }).catch(() => {
        additionalDirectoryDeferredFailureAt.set(ADDITIONAL_BROKER_DIRECTORY_BASE_URL, Date.now());
        return null;
      });
    }

    primary = await primaryRequest;

    // The loopback primary already lists brokers, so the deferred remote
    // directory must not delay this result. Only an empty loopback list
    // falls back to awaiting the allowlisted secondary directory.
    additional = primary.selectableServers.length > 0 || ADDITIONAL_BROKER_DIRECTORY_IDS.length === 0
      ? cachedLoopbackAdditional
      : await additionalBrokerDirectoryReadCache.read(
        ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
        () => fetchAdditionalBrokerDirectoryAndLogos(ADDITIONAL_BROKER_DIRECTORY_BASE_URL),
        true,
      ).catch(() => null);
  } else {
    // The independent, approved public origins can load together. Waiting for
    // primary first added its entire network round trip to the search popup.
    // Handle optional rejection immediately even if primary is still pending.
    const additionalRequest = shouldFetchAdditional
      ? additionalBrokerDirectoryReadCache.read(
        ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
        () => fetchAdditionalBrokerDirectoryAndLogos(ADDITIONAL_BROKER_DIRECTORY_BASE_URL),
        true,
      ).catch(() => null)
      : null;

    primary = await primaryRequest;
    additional = await additionalRequest;
  }

  // Primary remains mandatory and authoritative; optional discovery only
  // contributes explicitly allowed rows after the normal endpoint validation.
  const merged = additional?.directory && ADDITIONAL_BROKER_DIRECTORY_IDS.length > 0
    ? mergeAdditionalBrokerDirectory(primary, additional.directory, ADDITIONAL_BROKER_DIRECTORY_IDS)
    : primary;

  return applySuperAdminBrokerLogosToDirectory(
    merged,
    additional?.logos ?? EMPTY_SUPER_ADMIN_LOGOS,
    ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
    { forceRefresh },
  );
}

export interface GetBrokerDirectoryForBrokerOptions {
  /**
   * When true and the primary directory already contains the requested broker,
   * return immediately without awaiting the secondary SuperAdmin logo fetch
   * (warming the logo cache asynchronously in the background instead).
   */
  skipAdditionalLogos?: boolean;
  /**
   * When true, invalidates the 30s primary directory cache before fetching so
   * session restore can bypass a stale cold-start fallback directory.
   */
  forceRefresh?: boolean;
}

/** Revalidates one broker without waiting for an unrelated optional directory. */
export async function getBrokerDirectoryForBroker(
  brokerId: string,
  options?: GetBrokerDirectoryForBrokerOptions,
): Promise<BrokerDirectoryResult> {
  if (!PUBLIC_BROKER_DIRECTORY_BASE_URL) {
    throw new BrokerConfigError(0, 'Broker directory is not configured for this release.');
  }

  if (options?.forceRefresh) {
    brokerDirectoryReadCache.clear();
  }

  // Read primary directory (using 30s cache unless force-refreshed)
  const primary = await brokerDirectoryReadCache.read(
    PUBLIC_BROKER_DIRECTORY_BASE_URL,
    () => fetchBrokerDirectoryFromBase(PUBLIC_BROKER_DIRECTORY_BASE_URL),
  );

  const requestedId = normalizeBrokerIdKey(brokerId);
  const isPrimaryLoopback = isLoopbackOriginUrl(PUBLIC_BROKER_DIRECTORY_BASE_URL);
  const canReadAdditional = Boolean(
    ADDITIONAL_BROKER_DIRECTORY_BASE_URL
    && ADDITIONAL_BROKER_DIRECTORY_BASE_URL !== PUBLIC_BROKER_DIRECTORY_BASE_URL,
  );

  // Match merge precedence here; the session coordinator still requires the
  // exact directory ID and approved endpoints before accepting credentials.
  if (primary.selectableServers.some((server) => normalizeBrokerIdKey(server.broker_id) === requestedId)) {
    if (!isPrimaryLoopback || !canReadAdditional || !resolveSuperAdminOrigin(ADDITIONAL_BROKER_DIRECTORY_BASE_URL)) {
      return primary;
    }

    if (options?.skipAdditionalLogos) {
      void additionalBrokerDirectoryReadCache.read(
        ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
        () => fetchAdditionalBrokerDirectoryAndLogos(ADDITIONAL_BROKER_DIRECTORY_BASE_URL),
      ).catch(() => null);
      return primary;
    }

    // Never block single-broker validation / login commit on remote SuperAdmin logos.
    // Apply already-cached logos synchronously when warm, otherwise warm in the background.
    const cachedAdditional = additionalBrokerDirectoryReadCache.peek(ADDITIONAL_BROKER_DIRECTORY_BASE_URL);
    if (!cachedAdditional) {
      void additionalBrokerDirectoryReadCache.read(
        ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
        () => fetchAdditionalBrokerDirectoryAndLogos(ADDITIONAL_BROKER_DIRECTORY_BASE_URL),
      ).catch(() => null);
      return primary;
    }

    return applySuperAdminBrokerLogosToDirectory(
      primary,
      cachedAdditional.logos ?? EMPTY_SUPER_ADMIN_LOGOS,
      ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
    );
  }

  // Only query the secondary directory if `brokerId` is explicitly allowlisted for secondary discovery
  if (
    !canReadAdditional
    || !ADDITIONAL_BROKER_DIRECTORY_IDS.some((id) => normalizeBrokerIdKey(id) === requestedId)
  ) return primary;

  try {
    const additional = await additionalBrokerDirectoryReadCache.read(
      ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
      () => fetchAdditionalBrokerDirectoryAndLogos(ADDITIONAL_BROKER_DIRECTORY_BASE_URL),
    );

    const merged = additional.directory
      ? mergeAdditionalBrokerDirectory(primary, additional.directory, ADDITIONAL_BROKER_DIRECTORY_IDS)
      : primary;

    return applySuperAdminBrokerLogosToDirectory(
      merged,
      additional.logos,
      ADDITIONAL_BROKER_DIRECTORY_BASE_URL,
    );
  } catch {
    // A missing optional broker remains unsupported; it never replaces the
    // primary source or authorizes saved endpoint addresses.
    return primary;
  }
}

/** Returns every validated selectable server from rich or configured raw-v2 data. */
export async function getBrokerServers(): Promise<ValidatedBrokerServer[]> {
  const directory = await getBrokerDirectory();
  return [...directory.selectableServers];
}

// Internal helper: sends a GET request to the broker's `/health` endpoint with bounded timeout.
// `timedFetch` enforces `BROKER_HEALTH_TIMEOUT_MS` directly; the outer AbortController acts only
// as a secondary failsafe (+1s) so it never races `timedFetch`'s `TimeoutError` at the same tick.
const requestBrokerHealthUrl = (healthUrl: string): Promise<Response> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), BROKER_HEALTH_TIMEOUT_MS + 1_000);

  return timedFetch(healthUrl, {
    signal: controller.signal,
    headers: { accept: 'application/json' },
  }, {
    label: 'broker.health',
    method: 'GET',
    endpoint: '/health',
    source: 'broker',
    timeoutMs: BROKER_HEALTH_TIMEOUT_MS,
  }).finally(() => clearTimeout(timeout));
};

// Internal helper: checks if a health probe failure was caused by an AbortController or timedFetch timeout
const isHealthProbeTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

// Timeout (1 second) for checking the local clientcore Binary TCP bridge status
const TCP_BRIDGE_STATUS_TIMEOUT_MS = 1000;

/**
 * Whether the local bridge already targets this broker (and TCP address, when
 * known). The bridge answers this read locally, in a few milliseconds. Any
 * failure or unexpected payload reports false so the caller still switches.
 */
export async function isTcpBridgeOnBroker(
  brokerId: string,
  tcpAddr = '',
  signal?: AbortSignal,
  options?: { timeoutMs?: number; caseInsensitive?: boolean; useStartupCache?: boolean },
): Promise<boolean> {
  try {
    if (options?.useStartupCache && !signal?.aborted) {
      const cached = await readPrewarmedTcpBridgeStatus();
      if (cached && cached.targetTcp) {
        const matchesBroker = !brokerId
          ? true
          : options.caseInsensitive
            ? cached.brokerId.toLowerCase() === brokerId.trim().toLowerCase()
            : cached.brokerId === brokerId;
        const matchesTcp = !tcpAddr || cached.targetTcp === tcpAddr;
        if (matchesBroker && matchesTcp) {
          return true;
        }
      }
    }

    // Query local Binary TCP bridge status on loopback port 18404
    const response = await timedFetch('http://127.0.0.1:18404/api/tcp-client/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    }, {
      label: 'tcp.status',
      method: 'GET',
      endpoint: '/api/tcp-client/status',
      source: 'broker',
      timeoutMs: options?.timeoutMs ?? TCP_BRIDGE_STATUS_TIMEOUT_MS,
    });

    if (!response.ok) return false;
    const status: unknown = await response.json();
    if (!status || typeof status !== 'object') return false;
    const { broker_id: currentBrokerId, target_tcp: currentTcpAddr } = status as Record<string, unknown>;
    if (typeof currentTcpAddr !== 'string' || !currentTcpAddr.trim()) return false;

    // Verify both broker_id and target_tcp match the desired broker
    if (brokerId) {
      if (typeof currentBrokerId !== 'string') return false;
      const matchesBroker = options?.caseInsensitive
        ? currentBrokerId.trim().toLowerCase() === brokerId.trim().toLowerCase()
        : currentBrokerId.trim() === brokerId;
      if (!matchesBroker) return false;
    }

    return !tcpAddr || currentTcpAddr.trim() === tcpAddr;
  } catch {
    return false;
  }
}

/**
 * Switches the local clientcore Binary TCP bridge (`127.0.0.1:18404`) to the
 * selected broker's `.srv` TCP address (`IP:4443`) discovered from Super Admin (`:9100`).
 *
 * The bridge's switch always closes and redials both encrypted broker sessions
 * and clears its cached quotes, even when the target is unchanged. The next
 * request (for example the login) then waits for that redial, which takes
 * several network round trips. So a switch is sent only when the bridge
 * targets a different broker or address.
 */
export async function switchTcpBroker(
  broker: {
    broker_id?: string;
    brokerId?: string;
    broker_name?: string;
    name?: string;
    tcp_addr?: string;
    tcpAddr?: string;
    server?: string;
    server_ip?: string;
    server_port?: number;
  },
  signal?: AbortSignal,
): Promise<void> {
  // Normalize broker ID, name, and TCP target address (`IP:port`)
  const brokerId = String(broker.broker_id ?? broker.brokerId ?? '').trim();
  const brokerName = String(broker.broker_name ?? broker.name ?? brokerId).trim();
  const tcpAddr = String(
    broker.tcp_addr ||
    broker.tcpAddr ||
    (broker.server && /^\d+\.\d+\.\d+\.\d+:\d+$/.test(broker.server) ? broker.server : '') ||
    (broker.server_ip ? `${broker.server_ip}:${broker.server_port || 4443}` : ''),
  ).trim();

  // Nothing to switch if neither brokerId nor tcpAddr is provided
  if (!brokerId && !tcpAddr) return;

  // Skip switching if aborted or if the local bridge is already connected to this exact broker/address
  if (signal?.aborted || await isTcpBridgeOnBroker(brokerId, tcpAddr, signal) || signal?.aborted) return;
  invalidatePrewarmedTcpBridgeStatus();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) return;
    try {
      // Instruct the local clientcore TCP bridge to switch to the selected broker
      const response = await timedFetch('http://127.0.0.1:18404/api/tcp-client/switch-broker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          broker_id: brokerId,
          name: brokerName,
          tcp_addr: tcpAddr,
        }),
        signal,
      }, {
        label: 'tcp.switchBroker',
        method: 'POST',
        endpoint: '/api/tcp-client/switch-broker',
        source: 'broker',
        timeoutMs: 4000,
      });
      if (response.ok) {
        emitTcpBrokerSwitched(brokerId);
        return;
      }
    } catch {
      // Retry once after a brief backoff in case the loopback bridge is still waking up after OTA reload.
    }
    if (attempt === 0 && !signal?.aborted) {
      await new Promise<void>((resolve) => setTimeout(resolve, 180));
    }
  }
}

// Probes a broker server's `/health` endpoint (with 1 retry on cold timeout) and confirms sign-in availability
export async function checkBrokerServerHealth(serverUrl: string): Promise<void> {
  // Build the service-root `/health` URL
  const healthUrl = buildBrokerHealthUrl(serverUrl);
  if (!healthUrl) {
    throw new BrokerConfigError(0, 'Selected broker is unavailable');
  }

  let response: Response;
  try {
    response = await requestBrokerHealthUrl(healthUrl);
  } catch (firstError) {
    // Retry once on timeout only: the first probe after logout pays a cold
    // DNS + TCP + TLS handshake and can exceed the budget once while the
    // broker is actually healthy. Real failures stay fail-closed with no
    // retry so a genuinely down broker never stalls login.
    if (!isHealthProbeTimeout(firstError)) {
      throw new BrokerConfigError(0, 'Selected broker is unavailable');
    }

    try {
      response = await requestBrokerHealthUrl(healthUrl);
    } catch {
      throw new BrokerConfigError(0, 'Selected broker is unavailable');
    }
  }

  // Confirm sign-in availability (allowing 503 degraded if `/broker/config` confirms active status)
  if (!await confirmBrokerSignInAvailability(serverUrl, response, async (configUrl) => {
    const existing = inFlightSignInConfigProbes.get(configUrl);
    if (existing) {
      const sharedResponse = await existing;
      return typeof sharedResponse.clone === 'function' ? sharedResponse.clone() : sharedResponse;
    }

    const requestPromise = timedFetch(configUrl, {
      headers: { accept: 'application/json' },
    }, {
      label: 'broker.signInConfig', method: 'GET', endpoint: '/broker/config', source: 'broker',
      timeoutMs: BROKER_HEALTH_TIMEOUT_MS,
    });
    inFlightSignInConfigProbes.set(configUrl, requestPromise);
    try {
      const freshResponse = await requestPromise;
      return typeof freshResponse.clone === 'function' ? freshResponse.clone() : freshResponse;
    } finally {
      if (inFlightSignInConfigProbes.get(configUrl) === requestPromise) {
        inFlightSignInConfigProbes.delete(configUrl);
      }
    }
  })) {
    throw new BrokerConfigError(
      response.status,
      'Selected broker is unavailable',
    );
  }
}


// ─── Public broker config / sign-up gate (contract v3) ──────────────────────────

/** Subset of the public GET {server_url}/api/v2/broker/config used before login. */
export type PublicBrokerSignUpConfig = Readonly<{
  // Whether live account registration is enabled on this broker
  registration_enabled?: boolean;

  // Whether demo account registration is enabled on this broker
  demo_registration_enabled?: boolean;

  // Optional canonical server name
  server_name?: string;

  // Optional broker brand name
  broker_name?: string;
}>;

// Tri-state availability flag for broker sign-up UI controls
export type BrokerSignUpAvailability = 'enabled' | 'disabled' | 'unknown';

// 5-second timeout for unauthenticated pre-login `/broker/config` reads
const PUBLIC_BROKER_CONFIG_TIMEOUT_MS = 10_000;

/**
 * Unauthenticated read of `/broker/config` on the selected broker's validated
 * service root. Used only to decide whether sign-up may be offered.
 */
export async function getPublicBrokerConfig(serverUrl: string): Promise<PublicBrokerSignUpConfig> {
  // Derive `{server_url}/api/v2` REST base
  const apiBase = ensureBrokerRestApiBase(serverUrl);
  if (!apiBase) {
    throw new BrokerConfigError(0, 'Selected broker is unavailable');
  }

  const existing = inFlightPublicBrokerConfigs.get(apiBase);
  if (existing) {
    return existing;
  }

  const requestPromise = (async (): Promise<PublicBrokerSignUpConfig> => {
    // Fetch `/broker/config` without authentication headers
    const response = await timedFetch(`${apiBase}/broker/config`, {
      headers: { accept: 'application/json' },
    }, {
      label: 'broker.config.public',
      method: 'GET',
      endpoint: '/broker/config',
      source: 'broker',
      timeoutMs: PUBLIC_BROKER_CONFIG_TIMEOUT_MS,
    });

    if (!response.ok) {
      throw new BrokerConfigError(response.status, `Broker config unavailable (HTTP ${response.status})`);
    }

    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new BrokerConfigError(0, 'Broker config returned an invalid response');
    }

    return data as PublicBrokerSignUpConfig;
  })();

  inFlightPublicBrokerConfigs.set(apiBase, requestPromise);
  try {
    return await requestPromise;
  } finally {
    if (inFlightPublicBrokerConfigs.get(apiBase) === requestPromise) {
      inFlightPublicBrokerConfigs.delete(apiBase);
    }
  }
}

/**
 * Sign-up is offered only when the broker explicitly allows it. Both
 * Trivanta and Orrnn report `registration_enabled:false` and
 * `demo_registration_enabled:false`, so sign-up stays hidden for them.
 * A config without either flag is 'unknown' (legacy behaviour applies).
 */
export function resolveBrokerSignUpAvailability(
  config: PublicBrokerSignUpConfig | null | undefined,
  kind: 'any' | 'real' | 'demo' = 'any',
): BrokerSignUpAvailability {
  if (!config) return 'unknown';
  const real = config.registration_enabled;
  const demo = config.demo_registration_enabled;

  // Select the relevant registration flag(s) based on `kind`
  const flags = kind === 'real' ? [real] : kind === 'demo' ? [demo] : [real, demo];
  if (flags.some((flag) => flag === true)) return 'enabled';
  if (flags.some((flag) => flag === false)) return 'disabled';

  return 'unknown';
}
