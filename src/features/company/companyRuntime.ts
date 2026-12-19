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
export const COMPANY_WEBVIEW_LOAD_TIMEOUT_MS = 20_000;
export const IOS_WEBVIEW_ERROR_CANCELLED = -999;

/**
 * Matches credential-bearing authority segments (`https://user@host` or
 * `https://user:pass@host`) BEFORE `?` or `#` so React Native / Hermes URL
 * implementations that omit `parsed.username` / `parsed.password` still
 * reject embedded credentials deterministically.
 */
const AUTHORITY_CREDENTIALS_REGEX = /^https?:\/\/[^/?#]*@/i;

/** Strict scheme pre-check enforcing HTTPS-only URLs (rejects http:, relative, protocol-relative, and non-https schemes). */
const HTTPS_SCHEME_PREFIX_REGEX = /^https:\/\//i;

/**
 * Rejects `localhost`, `.localhost`, IPv6 literals (`[::1]`, `::1`, `fe80::1`),
 * all IPv4 literals (private/link-local/loopback `127.*`, `10.*`, `172.16-31.*`,
 * `192.168.*`, `169.254.*`, public IPv4, shorthand `127.1`, integer/hex/octal IPv4),
 * and single-label intranet hostnames to prevent cleartext/SSRF-pivot exposure.
 */
export function isBlockedCompanyHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return true;

  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }

  // Reject any IPv6 literal (bracketed or unbracketed)
  if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) {
    return true;
  }

  const labels = host.split('.');
  if (labels.some((label) => label.length === 0)) {
    return true;
  }

  // Reject any raw IPv4 literal (dotted-quad, shorthand, decimal, octal, or 0x hex)
  if (labels.every((label) => /^(?:\d+|0x[0-9a-f]+)$/i.test(label))) {
    return true;
  }

  // Require a public multi-label DNS hostname with an alphabetic or punycode TLD
  if (labels.length < 2) {
    return true;
  }

  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    return true;
  }

  return false;
}

function normalizeComparableDocumentUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const normalizedPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin.toLowerCase()}${normalizedPath}${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * Returns true only when an HTTP >= 400 error applies to the WebView's active
 * main-document URL (ignoring subresource 404s such as `/favicon.ico` or images).
 */
export function isCompanyMainDocumentHttpError(params: {
  statusCode: number;
  errorUrl?: string | null;
  mainUrl?: string | null;
  currentUrl?: string | null;
}): boolean {
  if (!Number.isFinite(params.statusCode) || params.statusCode < 400) {
    return false;
  }

  const normalizedError = normalizeComparableDocumentUrl(params.errorUrl);
  const candidates = [
    normalizeComparableDocumentUrl(params.currentUrl),
    normalizeComparableDocumentUrl(params.mainUrl),
  ].filter((candidate): candidate is string => candidate !== null);

  if (candidates.length === 0) {
    return false;
  }

  if (!normalizedError) {
    return true;
  }

  return candidates.some((candidate) => candidate === normalizedError);
}

/**
 * Returns true for expected cancellation errors such as iOS `NSURLErrorCancelled`
 * (`code: -999`) emitted when hiding the tab calls `stopLoading()` or a redirect
 * supersedes an in-flight navigation.
 */
export function isIgnorableCompanyWebViewError(
  nativeEvent: { code?: number; domain?: string; description?: string } | null | undefined,
  active: boolean,
): boolean {
  if (!nativeEvent) {
    return !active;
  }
  if (nativeEvent.code === IOS_WEBVIEW_ERROR_CANCELLED) {
    return true;
  }
  const description = typeof nativeEvent.description === 'string' ? nativeEvent.description : '';
  if (/NSURLErrorDomain\s+error\s+-999\b|NSURLErrorCancelled/i.test(description)) {
    return true;
  }
  if (!active && /\bcancell?ed\b/i.test(description)) {
    return true;
  }
  return false;
}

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
 * Returns a normalized absolute `https:` URL string ONLY when all security
 * invariants pass; otherwise returns `null`:
 * 1. Must be a non-empty string with trimmed length <= 2048.
 * 2. Must use strictly `https:` protocol (rejects `http:`, `javascript:`,
 *    `data:`, `file:`, `vbscript:`, `ftp:`, relative `/path`, protocol-relative `//host`).
 * 3. Must NOT embed credentials (`user@` / `user:pass@`) — checked via BOTH
 *    `parsed.username`/`parsed.password` AND authority regex for Hermes safety.
 * 4. Must contain a valid public DNS hostname — rejects `localhost`, `.localhost`,
 *    and all IPv4/IPv6 literals (`127.*`, `10.*`, `172.16-31.*`, `192.168.*`,
 *    `169.254.*`, `::1`, etc.) to prevent cleartext/SSRF-pivot exposure.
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

  // Reject cleartext http:, relative paths (`/about`), protocol-relative (`//orrnn.com`), and non-https schemes
  if (!HTTPS_SCHEME_PREFIX_REGEX.test(trimmed)) {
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
  if (protocol !== 'https:') {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  // Standard WHATWG credential check (defense in depth alongside authority regex)
  if (Boolean(parsed.username || parsed.password)) {
    return cacheSanitizedCompanyUrl(trimmed, null);
  }

  const hostname = (parsed.hostname || '').trim();
  if (hostname.length === 0 || isBlockedCompanyHostname(hostname)) {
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
 * Blocks any non-https scheme (`http:`, `javascript:`, `data:`, `file:`, `vbscript:`),
 * credential-bearing URLs, `localhost`, and raw IPv4/IPv6 literals.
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
