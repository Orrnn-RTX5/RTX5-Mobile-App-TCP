// =============================================================================
// FILE: src/services/accountEnvironmentRefreshCore.ts
//
// WHAT THIS FILE DOES:
//   Provides two pure, dependency-free helper utilities used when refreshing
//   an account's Demo / Real environment classification:
//     1. `createAccountEnvironmentRefreshOrder()`: Creates an isolated
//        "last-started-wins" concurrency tracker (`begin` / `isCurrent`).
//        Whenever a new refresh starts for any session owner or account, any
//        earlier in-flight refresh token immediately becomes stale so an
//        out-of-order response can never overwrite a newer classification.
//     2. `readRawAccountLogin(payload)`: Safely extracts the raw account login
//        identifier from a server payload (`root -> account -> data`, checking
//        `login`, `account_login`, `accountLogin`) without numeric coercion or
//        truncation.
// =============================================================================

// Immutable token issued when an account-environment refresh begins.
export type AccountEnvironmentRefreshOrderToken = Readonly<{
  // Scoped account key (`brokerId:accountLogin`).
  accountKey: string;

  // Composite session/credential owner key that initiated the refresh.
  ownerKey: string;

  // Monotonically increasing sequence number assigned by the tracker.
  generation: number;
}>;

// Interface returned by `createAccountEnvironmentRefreshOrder()`.
export type AccountEnvironmentRefreshOrder = Readonly<{
  // Issues a new refresh token for `(ownerKey, accountKey)` and invalidates any prior token.
  begin: (
    ownerKey: string,
    accountKey: string,
  ) => AccountEnvironmentRefreshOrderToken;

  // Returns `true` only if `token` is the latest issued token and matches `expectedOwnerKey` and `expectedAccountKey`.
  isCurrent: (
    token: AccountEnvironmentRefreshOrderToken | undefined,
    expectedOwnerKey: string,
    expectedAccountKey: string,
  ) => boolean;
}>;

// Narrowing helper: safely returns `value` as a plain object record if it is a non-null, non-array object, or `null` (catching revoked-proxy traps).
const asRecord = (value: unknown): Record<string, unknown> | null => {
  try {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
};

// Converts a string or finite number into a trimmed string without `Number`/`parseInt` coercion; returns `''` for all other types.
const readExactIdentity = (value: unknown): string => {
  // Preserve exact string characters (such as leading zeros) while trimming outer whitespace.
  if (typeof value === 'string') {
    return value.trim();
  }

  // Convert finite numbers to their exact string representation; reject `NaN` and `±Infinity`.
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  // Return empty string for booleans, objects, arrays, `null`, or `undefined`.
  return '';
};

// Safely reads property `key` from `record`, returning `undefined` if `record` is null or if a property getter throws.
const readField = (
  record: Record<string, unknown> | null,
  key: string,
): unknown => {
  // Guard against null container records.
  if (!record) return undefined;

  // Catch any synchronous getter or proxy error and treat the field as absent.
  try {
    return record[key];
  } catch {
    return undefined;
  }
};

/**
 * Creates an isolated last-started-wins guard for account-environment refreshes.
 *
 * Starting work for another owner or account immediately makes the previous
 * token stale. The generation is monotonic across owner changes, and token
 * identity is checked, so switching A -> B -> A cannot revive A's first token.
 */
export function createAccountEnvironmentRefreshOrder():
  AccountEnvironmentRefreshOrder {
  // Monotonic counter incremented on every `begin(...)` call.
  let latestGeneration = 0;

  // Reference to the single most recently issued token (`null` before the first `begin` call).
  let currentToken: AccountEnvironmentRefreshOrderToken | null = null;

  // Return the frozen tracker API so callers cannot mutate its methods.
  return Object.freeze({
    // Advances `latestGeneration`, freezes and stores the new token as `currentToken`, and returns it.
    begin(
      ownerKey: string,
      accountKey: string,
    ): AccountEnvironmentRefreshOrderToken {
      // Increment the monotonic generation counter.
      latestGeneration += 1;

      // Create and freeze the token for this refresh attempt, superseding all earlier tokens.
      currentToken = Object.freeze({
        accountKey,
        ownerKey,
        generation: latestGeneration,
      });

      // Return the newly issued token to the caller.
      return currentToken;
    },

    // Verifies that `token` is defined, is the exact `currentToken` reference, and matches both owner and account keys.
    isCurrent(
      token: AccountEnvironmentRefreshOrderToken | undefined,
      expectedOwnerKey: string,
      expectedAccountKey: string,
    ): boolean {
      return (
        token !== undefined &&
        token === currentToken &&
        token.ownerKey === expectedOwnerKey &&
        token.accountKey === expectedAccountKey
      );
    },
  });
}

/**
 * Reads the backend's raw account identity without parseInt/Number coercion.
 *
 * Alias priority is root, account, then data. Invalid or blank values are
 * skipped so a valid lower-priority alias can still establish identity.
 */
export function readRawAccountLogin(payload: unknown): string {
  // Narrow the top-level payload to a plain object record; return `''` if not an object.
  const root = asRecord(payload);
  if (!root) return '';

  // Build the ordered list of candidate containers: top-level `root`, nested `root.account`, then nested `root.data`.
  const containers = [
    root,
    asRecord(readField(root, 'account')),
    asRecord(readField(root, 'data')),
  ];

  // Inspect each candidate container in priority order.
  for (const container of containers) {
    // Skip absent or non-object nested containers.
    if (!container) continue;

    // Check each supported login field alias in priority order.
    for (const alias of ['login', 'account_login', 'accountLogin'] as const) {
      // Read and normalize the field value without numeric coercion.
      const identity = readExactIdentity(readField(container, alias));

      // Return the first non-empty login string found.
      if (identity) return identity;
    }
  }

  // Return empty string when no valid login alias is present in any container.
  return '';
}
