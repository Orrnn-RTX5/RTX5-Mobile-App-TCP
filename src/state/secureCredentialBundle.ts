// ============================================================================
// FILE: src/state/secureCredentialBundle.ts
//
// WHAT THIS FILE DOES:
// Implements `SecureCredentialBundleStore`, the atomic, serialized SecureStore
// persistence layer for active broker session tokens (`accessToken`,
// `refreshToken`, `expiresAt`).
//
// Why it exists:
// - Binds auth credentials to an explicit `(brokerId, accountLogin)` pair inside
//   a single versioned JSON value (`rtx5_auth_credential_bundle_v1`) so tokens
//   can never leak across brokers or accounts.
// - Automatically scrubs legacy unbound token keys (`access_token`,
//   `refresh_token`, `expires_at`, and retired pre-v3 feed-token keys) on every
//   replace, clear, or migration.
// ============================================================================

// Schema version of the persisted secure credential bundle.
export const AUTH_CREDENTIAL_BUNDLE_VERSION = 1 as const;

// Canonical SecureStore key under which the JSON credential bundle is stored.
export const AUTH_CREDENTIAL_BUNDLE_KEY = 'rtx5_auth_credential_bundle_v1';

// Legacy SecureStore key that previously stored an unbound access token.
export const LEGACY_ACCESS_TOKEN_KEY = 'access_token';

// Legacy SecureStore key that previously stored an unbound refresh token.
export const LEGACY_REFRESH_TOKEN_KEY = 'refresh_token';

// Legacy SecureStore key that previously stored an unbound token expiration timestamp.
export const LEGACY_EXPIRES_AT_KEY = 'expires_at';

/**
 * Secure-store keys from the removed feed-token era. They are never read; they
 * are only deleted on every credential replace/clear so no stale secret stays
 * on the device.
 */
export const LEGACY_FEED_TOKEN_KEYS = [
  'feed_broker_token',
  'broker_feed_token',
  'feed_token',
  'ws_feed_token',
] as const;

// Complete list of legacy SecureStore keys scrubbed whenever credentials are replaced or cleared.
export const LEGACY_AUTH_CREDENTIAL_KEYS = [
  LEGACY_ACCESS_TOKEN_KEY,
  LEGACY_REFRESH_TOKEN_KEY,
  LEGACY_EXPIRES_AT_KEY,
  ...LEGACY_FEED_TOKEN_KEYS,
] as const;

// Validated, broker-and-account-bound credential bundle persisted in SecureStore.
export type SecureAuthCredentialBundle = {
  // Bundle schema version (`1`).
  version: typeof AUTH_CREDENTIAL_BUNDLE_VERSION;

  // Canonical broker identifier owning these tokens.
  brokerId: string;

  // Numeric account login string owning these tokens.
  accountLogin: string;

  // Bearer access token for REST and WebSocket authentication.
  accessToken: string;

  // Optional refresh token (empty string when not issued).
  refreshToken: string;

  // Optional ISO expiration timestamp (empty string when not provided).
  expiresAt: string;
};

// Input accepted when writing or replacing a secure credential bundle.
export type SecureAuthCredentialInput = {
  // Broker identifier to bind the credentials to.
  brokerId: string;

  // Account login string or safe integer to bind the credentials to.
  accountLogin: string | number;

  // Non-empty access token string.
  accessToken: string;

  // Optional refresh token.
  refreshToken?: string | null;

  // Optional expiration timestamp string.
  expiresAt?: string | null;
};

// Read provenance only; never persisted as part of the credential bundle.
const canonicalStoredBundles = new WeakSet<SecureAuthCredentialBundle>();

// Returns true if `bundle` was parsed from a clean canonical stored object with no extra legacy fields.
export const isCanonicalStoredAuthCredentialBundle = (bundle: SecureAuthCredentialBundle): boolean =>
  canonicalStoredBundles.has(bundle);

// Legacy credential fields that may be passed during one-time migration from older preference blobs.
export type LegacyAuthCredentialInput = {
  accessToken?: string | null;
  refreshToken?: string | null;
  expiresAt?: string | null;
};

// Minimal async key-value interface abstracting `expo-secure-store`.
export type SecureCredentialStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

// Converts a string or number to a trimmed string, returning `''` for all other types.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Trims a broker identifier value.
const normalizeBrokerId = (value: unknown): string => cleanString(value);

// Validates `input` and constructs a clean `SecureAuthCredentialBundle` containing only v1 fields.
const createBundle = (input: SecureAuthCredentialInput): SecureAuthCredentialBundle => {
  const brokerId = normalizeBrokerId(input.brokerId);
  const accountLogin = cleanString(input.accountLogin);
  const accessToken = cleanString(input.accessToken);

  // Require a non-empty brokerId, a positive integer accountLogin, and a non-empty accessToken.
  if (!brokerId || !/^\d+$/.test(accountLogin) || !/[1-9]/.test(accountLogin) || typeof input.accountLogin === 'number' && !Number.isSafeInteger(input.accountLogin) || !accessToken) {
    throw new Error('Secure auth credentials require brokerId, accountLogin, and accessToken.');
  }

  // Only these fields are written. Any extra field of an input object (for
  // example a pre-v3 feed-auth field) is never copied into storage.
  return {
    version: AUTH_CREDENTIAL_BUNDLE_VERSION,
    brokerId,
    accountLogin,
    accessToken,
    refreshToken: cleanString(input.refreshToken),
    expiresAt: cleanString(input.expiresAt),
  };
};

// Parses a raw JSON string from SecureStore into a validated `SecureAuthCredentialBundle`, or `null` if invalid.
const parseBundle = (value: string | null): SecureAuthCredentialBundle | null => {
  if (!value) return null;

  try {
    // Bundles written before contract v3 also hold feed-auth fields.
    // Those fields are ignored (not an error) so the user stays signed in.
    const parsed = JSON.parse(value) as Partial<SecureAuthCredentialBundle> | null;
    if (!parsed || parsed.version !== AUTH_CREDENTIAL_BUNDLE_VERSION) {
      return null;
    }

    const bundle = createBundle({
      brokerId: parsed.brokerId ?? '',
      accountLogin: parsed.accountLogin ?? '',
      accessToken: parsed.accessToken ?? '',
      refreshToken: parsed.refreshToken,
      expiresAt: parsed.expiresAt,
    });

    // Mark the bundle as canonical if the stored JSON had no extra legacy properties.
    if (Object.keys(parsed).length === Object.keys(bundle).length &&
      Object.entries(bundle).every(([key, value]) => (parsed as Record<string, unknown>)[key] === value)) {
      canonicalStoredBundles.add(bundle);
    }

    return bundle;
  } catch {
    return null;
  }
};

// Checks whether `bundle` matches the optional expected `brokerId` and `accountLogin`.
// Broker IDs are matched case-insensitively (matching SuperAdmin v1.4.16 case-insensitive IDs).
const matchesIdentity = (
  bundle: SecureAuthCredentialBundle,
  brokerId?: string | null,
  accountLogin?: string | number | null,
): boolean => {
  const expectedBrokerId = normalizeBrokerId(brokerId).toLowerCase();
  const expectedAccountLogin = cleanString(accountLogin);

  return (
    (!expectedBrokerId || bundle.brokerId.toLowerCase() === expectedBrokerId) &&
    (!expectedAccountLogin || bundle.accountLogin === expectedAccountLogin)
  );
};

// Serialized store managing the single versioned auth credential bundle in SecureStore.
export class SecureCredentialBundleStore {
  // Tail promise serializing all mutating operations (`replace`, `clear`, `clearLegacy`, `migrateLegacy`).
  private mutationQueue: Promise<void> = Promise.resolve();

  // Accepts the underlying `SecureCredentialStorage` adapter.
  constructor(private readonly storage: SecureCredentialStorage) {}

  // Chains `operation` onto `this.mutationQueue` so concurrent writes never interleave.
  private enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(operation, operation);
    this.mutationQueue = next.then(
      () => undefined,
      () => undefined,
    );

    return next;
  }

  // Deletes all legacy unbound credential keys in parallel and throws if any removal fails.
  private async removeLegacyCredentials(): Promise<void> {
    const results = await Promise.allSettled(
      LEGACY_AUTH_CREDENTIAL_KEYS.map((key) => this.storage.removeItem(key)),
    );

    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') {
      throw failed.reason;
    }
  }

  // Reads and parses the current `AUTH_CREDENTIAL_BUNDLE_KEY` from storage.
  private async readBundle(): Promise<SecureAuthCredentialBundle | null> {
    return parseBundle(await this.storage.getItem(AUTH_CREDENTIAL_BUNDLE_KEY));
  }

  // Waits for any queued mutations to finish, then reads the bundle and verifies it matches `expected`.
  async get(
    expected?: { brokerId?: string | null; accountLogin?: string | number | null },
  ): Promise<SecureAuthCredentialBundle | null> {
    await this.mutationQueue;
    const bundle = await this.readBundle();
    if (!bundle || !matchesIdentity(bundle, expected?.brokerId, expected?.accountLogin)) {
      return null;
    }

    return bundle;
  }

  // Atomically writes a new credential bundle and removes all legacy keys, rolling back on failure.
  replace(input: SecureAuthCredentialInput): Promise<SecureAuthCredentialBundle> {
    return this.enqueueMutation(async () => {
      const bundle = createBundle(input);

      // One versioned value makes credential replacement atomic at the secure
      // storage boundary. Legacy keys are never read, so their independent
      // deletion can overlap the bundle write. Settle both before rollback.
      try {
        const results = await Promise.allSettled([
          this.storage.setItem(AUTH_CREDENTIAL_BUNDLE_KEY, JSON.stringify(bundle)),
          this.removeLegacyCredentials(),
        ]);

        const failed = results.find(result => result.status === 'rejected');
        if (failed?.status === 'rejected') throw failed.reason;
      } catch (error) {
        await Promise.allSettled([
          this.storage.removeItem(AUTH_CREDENTIAL_BUNDLE_KEY),
          ...LEGACY_AUTH_CREDENTIAL_KEYS.map((key) => this.storage.removeItem(key)),
        ]);

        throw error;
      }

      return bundle;
    });
  }

  // Removes both the canonical credential bundle and all legacy credential keys.
  clear(): Promise<void> {
    return this.enqueueMutation(async () => {
      await Promise.all([
        this.storage.removeItem(AUTH_CREDENTIAL_BUNDLE_KEY),
        ...LEGACY_AUTH_CREDENTIAL_KEYS.map((key) => this.storage.removeItem(key)),
      ]);
    });
  }

  /** Housekeeping only: serialize with replacements and never touch the bundle. */
  clearLegacy(): Promise<void> {
    return this.enqueueMutation(() => this.removeLegacyCredentials());
  }

  // Migrates broker/account-bound legacy preference credentials into the v1 bundle if no bundle exists yet.
  migrateLegacy(input: {
    brokerId: string;
    accountLogin: string | number;
    credentials?: LegacyAuthCredentialInput | null;
  }): Promise<SecureAuthCredentialBundle | null> {
    return this.enqueueMutation(async () => {
      const brokerId = normalizeBrokerId(input.brokerId);
      const accountLogin = cleanString(input.accountLogin);
      if (!brokerId || !accountLogin) {
        await this.removeLegacyCredentials();
        return null;
      }

      const existingBundle = await this.readBundle();
      if (existingBundle) {
        // When the canonical v1 bundle already exists and no legacy plain-text
        // tokens were supplied, skip blocking cold start on 7 serialized Keychain/Keystore
        // delete calls (`restoreBrokerSession` still runs deferred legacy cleanup post-paint).
        if (cleanString(input.credentials?.accessToken)) {
          await this.removeLegacyCredentials();
        }
        if (matchesIdentity(existingBundle, brokerId, accountLogin)) {
          return existingBundle;
        }

        // The plain preference blob may be stale when its AsyncStorage write
        // failed. It must never delete or overwrite a valid secure bundle that
        // belongs to the session manifest for another broker/account.
        return null;
      }

      const supplied = input.credentials ?? {};

      // Only the broker/account-bound legacy preference blob is eligible for
      // migration. Individual legacy secure keys have no account binding, so
      // treating them as credentials for the selected broker could recreate
      // the exact cross-broker/sticky-token defect this store must eliminate.
      const accessToken = cleanString(supplied.accessToken);
      const refreshToken = cleanString(supplied.refreshToken);
      const expiresAt = cleanString(supplied.expiresAt);

      if (!accessToken) {
        await this.removeLegacyCredentials();
        return null;
      }

      const bundle = createBundle({
        brokerId,
        accountLogin,
        accessToken,
        refreshToken,
        expiresAt,
      });

      await this.storage.setItem(AUTH_CREDENTIAL_BUNDLE_KEY, JSON.stringify(bundle));
      await this.removeLegacyCredentials();

      return bundle;
    });
  }
}
