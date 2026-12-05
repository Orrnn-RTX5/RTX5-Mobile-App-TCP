// ============================================================================
// FILE: src/state/activeBrokerSessionStorage.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Creates, validates, reads, writes, and clears the versioned
//   `ActiveBrokerSessionManifest` (v2) stored in hardware-backed `SecureStore`:
//     1. `createActiveBrokerSessionManifest(input)`: Validates required
//        session fields (`brokerId`, positive numeric `accountLogin`, `apiBase`,
//        `feedWsBase`, `feedStatusUrl`, `servicesDomain`, `configVersion`),
//        revalidates all endpoints against `servicesDomain` via
//        `revalidateBrokerSessionEndpointSet`, and returns a frozen v2 manifest
//        containing routing metadata only (never auth tokens).
//     2. `parseActiveBrokerSessionManifest(rawValue)`: Parses stored JSON,
//        verifies `version === 2`, re-runs endpoint validation, and tracks
//        whether the stored record was already in canonical v2 shape via
//        `canonicalStoredManifests`.
//     3. `writeActiveBrokerSessionManifest` / `readActiveBrokerSessionManifest` /
//        `clearActiveBrokerSessionManifest`: Persist and scrub the v2 manifest
//        and legacy v1 key in `SecureStore`.
// ============================================================================

// Input type accepted when activating or persisting a broker session.
import type { ActivateBrokerSessionInput } from './activeBrokerSession';

// Endpoint revalidator that checks protocol schemes and pins hosts to `servicesDomain`.
import { revalidateBrokerSessionEndpointSet } from '../api/brokerRouting';

// SecureStore key for the current v2 active broker session manifest.
export const ACTIVE_BROKER_SESSION_MANIFEST_KEY =
  'rtx5_active_broker_session_manifest_v2';

// Obsolete v1 SecureStore key (lacked `servicesDomain` provenance; always deleted on read/clear).
const LEGACY_ACTIVE_BROKER_SESSION_MANIFEST_KEY =
  'rtx5_active_broker_session_manifest_v1';

// Schema version literal for the current active broker session manifest.
export const ACTIVE_BROKER_SESSION_MANIFEST_VERSION = 2 as const;

// Immutable persisted manifest structure describing the active broker session's endpoints and identity.
export type ActiveBrokerSessionManifest = Readonly<{
  // Schema version (`2`).
  version: typeof ACTIVE_BROKER_SESSION_MANIFEST_VERSION;

  // Broker identifier string.
  brokerId: string;

  // Numeric MT5 account login ID as a string.
  accountLogin: string;

  // Validated REST API v2 base URL.
  apiBase: string;

  // Validated WebSocket quote feed base URL.
  feedWsBase: string;

  // Optional validated WebSocket trade stream URL (`/ws/v2`).
  tradeWsBase?: string;

  // Validated HTTPS quote feed health status URL.
  feedStatusUrl: string;

  // Approved services domain host.
  servicesDomain: string;

  // Directory configuration version tag.
  configVersion: string;

  /** Investor (read-only) session. Absent in older manifests: restores as false. */
  investor?: boolean;
}>;

// Distinguish an unchanged current record from legacy fields the parser drops.
const canonicalStoredManifests = new WeakSet<ActiveBrokerSessionManifest>();

// Returns `true` if `manifest` was parsed from storage without dropping any legacy extra fields.
export const isCanonicalStoredBrokerSessionManifest = (manifest: ActiveBrokerSessionManifest): boolean =>
  canonicalStoredManifests.has(manifest);

// Coerces a string or number to a trimmed string; returns `''` for other types.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Validates `input` and builds a frozen `ActiveBrokerSessionManifest`.
export const createActiveBrokerSessionManifest = (
  input: ActivateBrokerSessionInput,
): ActiveBrokerSessionManifest => {
  // Normalize all candidate routing fields.
  const brokerId = cleanString(input.brokerId);
  const accountLogin = cleanString(input.accountLogin);
  const apiBase = cleanString(input.apiBase);
  const feedWsBase = cleanString(input.feedWsBase);
  const tradeWsBase = cleanString(input.tradeWsBase);
  const feedStatusUrl = cleanString(input.feedStatusUrl);
  const servicesDomain = cleanString(input.servicesDomain);
  const configVersion = cleanString(input.configVersion);

  // Reject if any required routing or identity field is missing or if `accountLogin` is not a positive safe integer.
  if (
    !brokerId ||
    !/^\d+$/.test(accountLogin) || !/[1-9]/.test(accountLogin) || (typeof input.accountLogin === 'number' && !Number.isSafeInteger(input.accountLogin)) ||
    !apiBase ||
    !feedWsBase ||
    !feedStatusUrl ||
    !servicesDomain ||
    !configVersion
  ) {
    throw new Error('Active broker session manifest is incomplete or invalid.');
  }

  // Revalidate all endpoint URLs against `servicesDomain` and `configVersion`.
  const resolution = revalidateBrokerSessionEndpointSet({
    brokerId,
    apiBase,
    feedWsBase,
    tradeWsBase,
    feedStatusUrl,
    servicesDomain,
    configVersion,
  });

  // Fail closed if endpoint validation fails.
  if (!resolution.ok) {
    throw new Error(`Active broker session manifest endpoint validation failed: ${resolution.message}`);
  }

  const endpoints = resolution.endpoints;

  // Return the frozen v2 manifest containing only canonical routing and identity properties.
  return Object.freeze({
    version: ACTIVE_BROKER_SESSION_MANIFEST_VERSION,
    brokerId,
    accountLogin,
    apiBase: endpoints.apiBase,
    feedWsBase: endpoints.feedWsBase,
    ...(endpoints.tradeWsBase ? { tradeWsBase: endpoints.tradeWsBase } : {}),
    feedStatusUrl: endpoints.feedStatusUrl,
    servicesDomain: endpoints.servicesDomain,
    configVersion: endpoints.configVersion,
    ...(input.investor === true ? { investor: true } : {}),
  });
};

// Parses and revalidates a JSON string from SecureStore into an `ActiveBrokerSessionManifest`, or `null` if invalid.
export const parseActiveBrokerSessionManifest = (
  rawValue: string | null,
): ActiveBrokerSessionManifest | null => {
  // Missing storage value -> `null`.
  if (!rawValue) return null;

  try {
    // Parse the raw JSON string and verify it is a v2 manifest object.
    const parsed = JSON.parse(rawValue) as Record<string, unknown> | null;
    if (!parsed || parsed.version !== ACTIVE_BROKER_SESSION_MANIFEST_VERSION) {
      return null;
    }

    // Rebuild and revalidate the manifest through `createActiveBrokerSessionManifest`.
    const manifest = createActiveBrokerSessionManifest({
      brokerId: cleanString(parsed.brokerId),
      accountLogin: cleanString(parsed.accountLogin),
      apiBase: cleanString(parsed.apiBase),
      feedWsBase: cleanString(parsed.feedWsBase),
      tradeWsBase: cleanString(parsed.tradeWsBase),
      feedStatusUrl: cleanString(parsed.feedStatusUrl),
      servicesDomain: cleanString(parsed.servicesDomain),

      // Manifests written before contract v3 carry a feed-auth field.
      // It is ignored on purpose so those sessions restore without a re-login.
      configVersion: cleanString(parsed.configVersion),

      // Tolerant: only an explicit boolean true marks an investor session.
      investor: parsed.investor === true,
    });

    // Record in `canonicalStoredManifests` if the stored JSON had the exact same keys and values as `manifest`.
    if (Object.keys(parsed).length === Object.keys(manifest).length &&
      Object.entries(manifest).every(([key, value]) => parsed[key] === value)) {
      canonicalStoredManifests.add(manifest);
    }

    return manifest;
  } catch {
    // Any JSON syntax error or endpoint validation error fails closed to `null`.
    return null;
  }
};

// Validates `input`, writes the serialized v2 manifest to SecureStore, and returns the frozen manifest.
export const writeActiveBrokerSessionManifest = async (
  input: ActivateBrokerSessionInput,
): Promise<ActiveBrokerSessionManifest> => {
  const manifest = createActiveBrokerSessionManifest(input);
  const { setSecureItemAsync } = await import('../utils/secureStorage');
  await setSecureItemAsync(
    ACTIVE_BROKER_SESSION_MANIFEST_KEY,
    JSON.stringify(manifest),
  );

  return manifest;
};

/** V1 is never read or trusted. Its removal is housekeeping after login. */
export const clearLegacyActiveBrokerSessionManifest = async (): Promise<void> => {
  const { removeSecureItemAsync } = await import('../utils/secureStorage');
  await removeSecureItemAsync(LEGACY_ACTIVE_BROKER_SESSION_MANIFEST_KEY);
};

// Reads and validates the v2 manifest from SecureStore, scrubbing v1 and any corrupt v2 blob.
export const readActiveBrokerSessionManifest = async (): Promise<ActiveBrokerSessionManifest | null> => {
  // NEVER dynamically import react-native here: in Metro/Hermes production bundles,
  // a dynamic ES import of react-native compiles to `metroImportAll`, which evaluates ALL 96
  // lazy getters on `react-native/index.js` — including `PushNotificationIOS` ->
  // `new NativeEventEmitter(null)` — throwing a fatal iOS Invariant Violation inside
  // `guardedLoadModule` (`ErrorUtils.reportFatalError`) that bypasses `try/catch`.
  const {
    getSecureItemAsync,
    isNativeSecureStoragePlatform,
    removeSecureItemAsync,
  } = await import('../utils/secureStorage');
  // Throw on transient native Keychain/Keystore read errors so callers never mistake a
  // momentary OTA-reload lock error for `null` ("logged out") and delete valid credentials.
  const rawValue = await getSecureItemAsync(
    ACTIVE_BROKER_SESSION_MANIFEST_KEY,
    isNativeSecureStoragePlatform(),
  );
  const manifest = parseActiveBrokerSessionManifest(rawValue);

  // V1 lacked services-domain provenance, so it cannot be migrated safely.
  // Remove it asynchronously in the background without blocking cold-start manifest reads.
  void removeSecureItemAsync(LEGACY_ACTIVE_BROKER_SESSION_MANIFEST_KEY).catch(() => undefined);

  // If a v2 blob was present on disk but failed validation, delete the corrupt/tampered key.
  if (rawValue && !manifest) {
    await removeSecureItemAsync(ACTIVE_BROKER_SESSION_MANIFEST_KEY).catch(() => undefined);
  }

  return manifest;
};

// Deletes both the v2 and legacy v1 session manifest keys from SecureStore (used on logout).
export const clearActiveBrokerSessionManifest = async (): Promise<void> => {
  const { removeSecureItemAsync } = await import('../utils/secureStorage');
  await Promise.all([
    removeSecureItemAsync(ACTIVE_BROKER_SESSION_MANIFEST_KEY),
    removeSecureItemAsync(LEGACY_ACTIVE_BROKER_SESSION_MANIFEST_KEY),
  ]);
};
