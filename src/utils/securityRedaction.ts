/**
 * ============================================================================
 * FILE: src/utils/securityRedaction.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file is the central secret-scrubbing engine used by console logging,
 * startup diagnostics, error serialization, and UI error modals (`app/login.tsx`):
 *   - `isSensitiveAuthKey(key)`: Checks if an object/header property name looks
 *     like a credential (`token`, `password`, `authorization`, `apikey`, `cookie`, etc.).
 *   - `redactSensitiveString(value)`: Scrubs URL query parameters (`?sig=...`),
 *     auth headers (`Authorization: ...`), `key=value` / JSON token pairs, and
 *     `Bearer <token>` strings into `'[redacted]'`.
 *   - `redactDiagnosticValue(value)`: Recursively clones and redacts strings,
 *     arrays, plain objects, and `Error` instances (with circular-reference and
 *     max-depth protection).
 *
 * UI NOTE:
 * Used directly when sanitizing backend error messages shown in UI modals (such
 * as Login Failed) and indirectly for all diagnostic logs.
 * ============================================================================
 */

// Replacement placeholder substituted whenever a secret value is redacted.
export const REDACTED_SECRET = '[redacted]';

// Maximum object/array nesting depth traversed before returning `'[redacted-depth-limit]'`.
const MAX_REDACTION_DEPTH = 8;

// Exact normalized (lowercase alphanumeric) key names that always hold sensitive credentials.
const SENSITIVE_AUTH_KEY_NAMES = new Set([
  'accesstoken',
  'apikey',
  'authorization',
  'brokerfeedtoken',
  'clientsecret',
  'cookie',
  'credentials',
  'feedbrokertoken',
  'feedtoken',
  'idtoken',
  'investorpass',
  'marketdatafeedtoken',
  'marketdatatoken',
  'password',
  'passcode',
  'passwd',
  'proxyauthorization',
  'quotefeedtoken',
  'refreshtoken',
  'secret',
  'sessiontoken',
  'setcookie',
  'token',
  'wsfeedtoken',
]);

// Regex alternation matching sensitive key names inside raw strings, JSON fragments, or form bodies.
const SENSITIVE_STRING_KEY_PATTERN =
  '(?:access[_-]?token|api[_-]?key|authorization|broker[_-]?feed[_-]?token|client[_-]?secret|cookie|credentials|feed[_-]?broker[_-]?token|feed[_-]?token|id[_-]?token|investor[_-]?pass|market[_-]?data[_-]?(?:feed[_-]?)?token|password|passcode|passwd|proxy[_-]?authorization|quote[_-]?feed[_-]?token|refresh[_-]?token|secret|session[_-]?token|set[_-]?cookie|token|ws[_-]?feed[_-]?token)';

// Lowercases `key` and strips all non-alphanumeric characters (e.g. `'X-Auth-Token'` -> `'xauthtoken'`).
const normalizeSensitiveKey = (key: string): string =>
  key.toLowerCase().replace(/[^a-z0-9]/g, '');

// Returns `true` if `key` matches a known credential key name or ends with a credential suffix.
export const isSensitiveAuthKey = (key: string): boolean =>
  {
    const normalized = normalizeSensitiveKey(key);
    if (SENSITIVE_AUTH_KEY_NAMES.has(normalized)) return true;

    // Header maps commonly retain vendor prefixes (x-api-key,
    // x-auth-token, x-feed-token). Diagnostics should be conservative: any
    // structured key ending in a credential-bearing suffix is secret even
    // when the backend invents a prefix that mobile does not know yet.
    return [
      'apikey',
      'authorization',
      'authtoken',
      'cookie',
      'credentials',
      'password',
      'passcode',
      'passwd',
      'secret',
      'token',
    ].some((suffix) => normalized.endsWith(suffix));
  };

// Hoist compiled RegExp once at module load so production log scrubbing does not
// re-compile a RegExp on every logged string.
const SENSITIVE_KEY_VALUE_REGEX = new RegExp(
  `(["']?${SENSITIVE_STRING_KEY_PATTERN}["']?\\s*[:=]\\s*)(?:"[^"]*"|'[^']*'|[^\\s,;&#}]+)`,
  'gi',
);

// Scrubs URL query parameters, auth headers, `key=value` secret pairs, and `Bearer` tokens from `value`.
export function redactSensitiveString(value: string): string {
  let redacted = value;

  // Socket and HTTP URLs can use a backend-declared credential parameter
  // whose name is not one of the common token aliases (for example `sig`).
  // Diagnostics never need query values, so redact every URL-style query
  // value instead of trying to guess which parameter is secret.
  redacted = redacted.replace(
    /([?&][A-Za-z0-9_.%~-]+\s*=\s*)[^&#\s]*/g,
    `$1${REDACTED_SECRET}`,
  );

  // Header lines are redacted as a whole because cookie and authorization
  // values may contain multiple delimiters and encoded credentials.
  redacted = redacted.replace(
    /(\b(?:set-cookie|cookie|proxy-authorization|authorization)\s*:\s*)[^\r\n]*/gi,
    `$1${REDACTED_SECRET}`,
  );

  // Covers URL query parameters, JSON-ish diagnostics, form bodies, and
  // key=value fragments without depending on the string being a valid URL.
  redacted = redacted.replace(
    SENSITIVE_KEY_VALUE_REGEX,
    `$1${REDACTED_SECRET}`,
  );

  // Defensive final pass for messages containing a bare bearer credential.
  redacted = redacted.replace(
    /\b(Bearer)\s+[A-Za-z0-9._~+\-/]+=*/gi,
    `$1 ${REDACTED_SECRET}`,
  );

  return redacted;
}

// Type guard checking whether `value` is a non-null, non-array object.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// Internal recursive helper that redacts strings, Errors, arrays, and objects with cycle/depth guards.
function redactDiagnosticValueInternal(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
): unknown {
  // Scrub plain strings directly.
  if (typeof value === 'string') {
    return redactSensitiveString(value);
  }

  // Pass primitives (`number`, `boolean`, `undefined`, `null`) through unchanged.
  if (value === null || typeof value !== 'object') {
    return value;
  }

  // Stop recursion if nesting exceeds `MAX_REDACTION_DEPTH` (8).
  if (depth >= MAX_REDACTION_DEPTH) {
    return '[redacted-depth-limit]';
  }

  // Guard against circular object references.
  if (seen.has(value)) {
    return '[redacted-circular]';
  }

  seen.add(value);

  // Convert `Error` instances into a plain object with redacted `name`, `message`, and `stack`.
  if (value instanceof Error) {
    return {
      name: redactSensitiveString(value.name),
      message: redactSensitiveString(value.message),
      stack: value.stack ? redactSensitiveString(value.stack) : null,
    };
  }

  // Recursively redact each element of an array.
  if (Array.isArray(value)) {
    return value.map((item) => redactDiagnosticValueInternal(item, depth + 1, seen));
  }

  // Fallback for non-record objects.
  if (!isRecord(value)) {
    return redactSensitiveString(String(value));
  }

  // Clone plain objects, replacing values under sensitive keys with `REDACTED_SECRET`.
  const redacted: Record<string, unknown> = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    redacted[key] = isSensitiveAuthKey(key)
      ? REDACTED_SECRET
      : redactDiagnosticValueInternal(nestedValue, depth + 1, seen);
  }

  return redacted;
}

// Public entry point that recursively scrubs any diagnostic value for safe logging.
export const redactDiagnosticValue = (value: unknown): unknown =>
  redactDiagnosticValueInternal(value, 0, new WeakSet<object>());
