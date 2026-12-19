/**
 * Core URL sanitization, security validation, browser-redirect helper, and
 * pure loading-state machine for the RTX5 Company feature.
 *
 * Zero React Native runtime dependencies at module evaluation time so pure
 * Node test runners can test every security rule directly.
 */

export const DEFAULT_COMPANY_URL = 'https://orrnn.com';
export const MAX_COMPANY_URL_LENGTH = 2048;
export const COMPANY_FALLBACK_MESSAGE = 'Broker company information';

/**
 * Matches credential-bearing authority segments (`https://user@host` or
 * `https://user:pass@host`) BEFORE `?` or `#` so React Native / Hermes URL
 * implementations that omit `parsed.username` / `parsed.password` still
 * reject embedded credentials deterministically.
 */
const AUTHORITY_CREDENTIALS_REGEX = /^https?:\/\/[^/?#]*@/i;

/** Strict scheme pre-check rejecting relative, protocol-relative, and non-http(s) URLs. */
const HTTP_SCHEME_PREFIX_REGEX = /^https?:\/\//i;

const SANITIZE_CACHE_MAX_ENTRIES = 64;
const sanitizeUrlCache = new Map<string, string | null>();

function cacheSanitizedCompanyUrl(key: string, result: string | null): string | null {
  if (sanitizeUrlCache.size >= SANITIZE_CACHE_MAX_ENTRIES) {
    const oldestKey = sanitizeUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      sanitizeUrlCache.delete(oldestKey);
    }
  }
  sanitizeUrlCache.set(key, result);
  return result;
}

export interface CompanyBrokerConfigLike {
  company_url?: string | null;
  website_url?: string | null;
  website?: string | null;
}

export interface ResolveCompanyUrlOptions {
  /** Explicit URL prop passed by caller (when defined, overrides defaults without falling back on invalid input). */
  url?: unknown;
  /** Optional broker config object containing a company/website URL. */
  brokerConfig?: CompanyBrokerConfigLike | null;
  /** Optional environment URL override (defaults to `process.env.EXPO_PUBLIC_COMPANY_URL`). */
  envUrl?: unknown;
}

export type CompanyBrowserRedirectResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'invalid-url' | 'open-failed'; url?: string; message: string };

export interface CompanyViewState {
  resolvedUrl: string | null;
  frameKey: string;
  loading: boolean;
  hasError: boolean;
  showFallback: boolean;
}

/**
 * Strictly sanitizes a candidate Company URL.
 *
 * Returns a normalized absolute `http:` or `https:` URL string ONLY when all
 * security invariants pass; otherwise returns `null`:
 * 1. Must be a non-empty string with trimmed length <= 2048.
 * 2. Must use strictly `http:` or `https:` protocol (rejects `javascript:`,
 *    `data:`, `file:`, `vbscript:`, `ftp:`, relative `/path`, protocol-relative `//host`).
 * 3. Must NOT embed credentials (`user@` / `user:pass@`) — checked via BOTH
 *    `parsed.username`/`parsed.password` AND authority regex for Hermes safety.
 * 4. Must contain a valid non-empty hostname without whitespace or control chars.
 */
export function sanitizeCompanyUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_COMPANY_URL_LENGTH) {
    return null;
  }

  const cached = sanitizeUrlCache.get(trimmed);
  if (cached !== undefined) {
    return cached;
  }

  // Reject ASCII control characters / embedded whitespace inside URL
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  // Reject relative paths (`/about`), protocol-relative (`//orrnn.com`), and non-http(s) schemes
  if (!HTTP_SCHEME_PREFIX_REGEX.test(trimmed)) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  // Hermes-safe credential check before parsing
  if (AUTHORITY_CREDENTIALS_REGEX.test(trimmed)) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  const protocol = (parsed.protocol || '').toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  // Standard WHATWG credential check (defense in depth alongside authority regex)
  if (Boolean(parsed.username || parsed.password)) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  const hostname = (parsed.hostname || '').trim();
  if (hostname.length === 0) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  const normalized = parsed.href;
  if (!normalized || normalized.length > MAX_COMPANY_URL_LENGTH) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  // Final defense-in-depth check on normalized output
  if (AUTHORITY_CREDENTIALS_REGEX.test(normalized)) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  return cacheSanitizedCompanyUrl(trimmed, normalized);
}

/**
 * Resolves the canonical sanitized Company URL.
 *
 * - When an explicit `url` prop is provided (including `""` or an unsafe URL),
 *   sanitizes ONLY that explicit value so callers/tests can trigger the
 *   `"Broker company information"` fallback deterministically.
 * - Otherwise checks broker config (`company_url` / `website_url` / `website`),
 *   then `EXPO_PUBLIC_COMPANY_URL`, then falls back to `DEFAULT_COMPANY_URL`.
 */
export function resolveCompanyUrl(options?: ResolveCompanyUrlOptions): string | null {
  if (options && Object.prototype.hasOwnProperty.call(options, 'url') && options.url !== undefined) {
    return sanitizeCompanyUrl(options.url);
  }

  const brokerCandidate =
    options?.brokerConfig?.company_url ??
    options?.brokerConfig?.website_url ??
    options?.brokerConfig?.website;
  const sanitizedBroker = sanitizeCompanyUrl(brokerCandidate);
  if (sanitizedBroker) {
    return sanitizedBroker;
  }

  const envCandidate =
    options && Object.prototype.hasOwnProperty.call(options, 'envUrl')
      ? options.envUrl
      : typeof process !== 'undefined' && process?.env
        ? process.env.EXPO_PUBLIC_COMPANY_URL
        : undefined;
  const sanitizedEnv = sanitizeCompanyUrl(envCandidate);
  if (sanitizedEnv) {
    return sanitizedEnv;
  }

  return sanitizeCompanyUrl(DEFAULT_COMPANY_URL);
}

/**
 * WebView navigation guard used in `onShouldStartLoadWithRequest`.
 * Blocks any non-http(s) scheme (`javascript:`, `data:`, `file:`, `vbscript:`)
 * and any credential-bearing URL.
 */
export function shouldAllowCompanyWebViewNavigation(url: unknown): boolean {
  return sanitizeCompanyUrl(url) !== null;
}

/**
 * Opens the sanitized Company URL directly in the device's system browser
 * (Safari on iOS, Chrome/default browser on Android).
 *
 * Never passes an unvalidated URL to `openUrl` (`Linking.openURL`).
 */
export async function openCompanyInBrowser(options?: {
  url?: unknown;
  brokerConfig?: CompanyBrokerConfigLike | null;
  envUrl?: unknown;
  openUrl: (targetUrl: string) => Promise<unknown>;
}): Promise<CompanyBrowserRedirectResult> {
  const resolved = resolveCompanyUrl(
    options
      ? {
          ...(Object.prototype.hasOwnProperty.call(options, 'url') ? { url: options.url } : {}),
          brokerConfig: options.brokerConfig,
          ...(Object.prototype.hasOwnProperty.call(options, 'envUrl') ? { envUrl: options.envUrl } : {}),
        }
      : undefined,
  );

  if (!resolved) {
    return {
      ok: false,
      reason: 'invalid-url',
      message: COMPANY_FALLBACK_MESSAGE,
    };
  }

  if (!options?.openUrl) {
    return {
      ok: false,
      reason: 'open-failed',
      url: resolved,
      message: COMPANY_FALLBACK_MESSAGE,
    };
  }

  try {
    await options.openUrl(resolved);
    return { ok: true, url: resolved };
  } catch {
    return {
      ok: false,
      reason: 'open-failed',
      url: resolved,
      message: COMPANY_FALLBACK_MESSAGE,
    };
  }
}

/**
 * Pure transition helper for lazy mount-once-and-retain behavior:
 * stays `false` until the first time `active` becomes `true`, then latches `true`.
 */
export function resolveNextRetainedMount(hasMounted: boolean, active: boolean): boolean {
  return hasMounted || active;
}

/**
 * Pure loading & fallback state calculator for `CompanyScreen`.
 */
export function computeCompanyViewState(params: {
  resolvedUrl: string | null;
  reloadNonce: number;
  loadedKey: string | null;
  loadError: string | null;
}): CompanyViewState {
  const { resolvedUrl, reloadNonce, loadedKey, loadError } = params;
  const frameKey = resolvedUrl ? `${resolvedUrl}:${reloadNonce}` : '';
  const hasError = Boolean(resolvedUrl) && Boolean(loadError);
  const loading = Boolean(resolvedUrl) && loadedKey !== frameKey && !hasError;
  const showFallback = resolvedUrl === null;

  return {
    resolvedUrl,
    frameKey,
    loading,
    hasError,
    showFallback,
  };
}
