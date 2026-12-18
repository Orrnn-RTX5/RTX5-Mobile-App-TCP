/**
 * Market News API client, defensive response normalizer, strict URL validator,
 * error classifier, and symbol-to-currency extractor (`GET /api/v1/news`).
 *
 * Parity & security guarantees:
 * - Public / unauthenticated endpoint (`GET {API_ROOT_BASE_URL}/api/v1/news`) with
 *   `Accept: application/json` (strips any trailing `/api/v2` from broker API base).
 * - Combined 25s request timeout + caller `AbortSignal` cancellation (Hermes-safe).
 * - HTTP 404/502/503 -> `NewsServiceError('unavailable')` ("News is not available");
 *   all other HTTP errors, network failures, JSON parse errors, or timeouts -> `'failed'`.
 * - Strictly allows only absolute `http:` and `https:` URLs; drops items with blank
 *   titles or unsafe/invalid URLs; caps at 200 unique items; ignores unknown fields.
 */

import { apiClient } from '../../api/apiClient';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { getPublicBrokerContext, publicBrokerFetch } from '../../state/publicBrokerContext';
import { isLowBandwidthNetwork } from '../../utils/networkQuality';
import { formatNewsText } from './newsTextFormatter';
import type { NewsErrorKind, NewsItem, NewsQuery } from './types';

export const NEWS_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
export const NEWS_READ_STORAGE_KEY = 'rtx.news.read.v1';
export const NEWS_MAX_ITEMS = 200;
export const NEWS_DEFAULT_LIMIT = 60;
export const NEWS_LOW_BANDWIDTH_DEFAULT_LIMIT = 25;
export const NEWS_REQUEST_TIMEOUT_MS = 25_000;

export const MAX_TITLE_LENGTH = 500;
export const MAX_BODY_LENGTH = 20_000;
export const MAX_SHORT_FIELD_LENGTH = 80;
export const MAX_URL_LENGTH = 2048;

const UNAVAILABLE_STATUSES = new Set([404, 502, 503]);

export class NewsServiceError extends Error {
  constructor(
    public readonly kind: NewsErrorKind,
    public readonly status?: number,
  ) {
    super(kind === 'unavailable' ? 'News is not available' : 'News request failed');
    this.name = 'NewsServiceError';
  }
}

export function isNewsAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: unknown; message?: unknown };
  return (
    err.name === 'AbortError' ||
    (typeof err.message === 'string' && /\babort(ed)?\b/i.test(err.message))
  );
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

export function mapNewsError(error: unknown): NewsServiceError {
  if (error instanceof NewsServiceError) return error;
  if (error && typeof error === 'object' && 'status' in error) {
    const rawStatus = (error as { status?: unknown }).status;
    if (typeof rawStatus === 'number' && Number.isFinite(rawStatus)) {
      return new NewsServiceError(
        UNAVAILABLE_STATUSES.has(rawStatus) ? 'unavailable' : 'failed',
        rawStatus,
      );
    }
  }
  return new NewsServiceError('failed');
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toTimestampMs(value: unknown): number {
  const numeric = toFiniteNumber(value);
  if (numeric !== null && numeric > 0) {
    return numeric < 1e12 ? Math.round(numeric * 1000) : Math.round(numeric);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function toText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

/**
 * Strictly validates that `value` is an absolute `http:` or `https:` URL
 * within `MAX_URL_LENGTH` characters. Explicitly rejects `javascript:`, `data:`,
 * `vbscript:`, `file:`, `ftp:`, relative paths, and protocol-relative URLs.
 */
export function sanitizeNewsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (trimmed.startsWith('//') || trimmed.startsWith('/')) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** Deterministic negative fallback ID via DJB2 hash (never collides with positive server IDs). */
function fallbackNewsId(url: string): number {
  let hash = 5381;
  for (let i = 0; i < url.length; i += 1) {
    hash = ((hash << 5) + hash + url.charCodeAt(i)) | 0;
  }
  return -(Math.abs(hash) + 1);
}

function extractRawNewsItems(payload: unknown): unknown[] | undefined {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return undefined;
  const record = payload as Record<string, unknown>;
  for (const key of ['items', 'articles', 'news', 'data'] as const) {
    const candidate = record[key];
    if (Array.isArray(candidate)) return candidate;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      const nested = (candidate as Record<string, unknown>).items;
      if (Array.isArray(nested)) return nested;
    }
  }
  return undefined;
}

/**
 * Defensive normalization of the `/api/v1/news` payload.
 * Accepts `{ count?: number, items: unknown[] }`, `{ articles/news/data }`, or bare `unknown[]`.
 * Drops items without a clean non-empty title or valid http(s) URL, deduplicates
 * by `id`, caps at `NEWS_MAX_ITEMS` (200), and ignores unknown fields.
 */
export function normalizeNewsResponse(payload: unknown): NewsItem[] {
  const rawItems = extractRawNewsItems(payload);
  if (!Array.isArray(rawItems)) return [];

  const seen = new Set<number>();
  const items: NewsItem[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    if (items.length >= NEWS_MAX_ITEMS) break;
    const raw = rawItems[i];
    if (!raw || typeof raw !== 'object') continue;

    const record = raw as Record<string, unknown>;
    const title = formatNewsText(toText(record.title, MAX_TITLE_LENGTH), { singleLine: true });
    const url = sanitizeNewsUrl(record.url ?? record.link);
    if (!title || !url) continue;

    const id = toFiniteNumber(record.id) ?? fallbackNewsId(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const rawPriority = toFiniteNumber(record.priority);
    const publishedAt = toTimestampMs(record.published_at ?? record.publishedAt ?? record.pubDate);
    const fetchedAt = toTimestampMs(record.fetched_at ?? record.fetchedAt);

    const body = formatNewsText(
      toText(record.body ?? record.description ?? record.summary, MAX_BODY_LENGTH),
    ).slice(0, MAX_BODY_LENGTH);
    const source = toText(record.source, MAX_SHORT_FIELD_LENGTH);
    const category = toText(record.category, MAX_SHORT_FIELD_LENGTH).toLowerCase();

    const item: NewsItem = {
      id,
      title,
      body,
      source,
      category,
      currency: toText(record.currency, MAX_SHORT_FIELD_LENGTH).toUpperCase(),
      priority: rawPriority === null ? 0 : Math.max(0, Math.trunc(rawPriority)),
      publishedAt,
      fetchedAt,
      url,
    };
    precomputeNewsItemMeta(item);
    items.push(item);
  }

  return items;
}

export interface PrecomputedNewsItemMeta {
  cleanTitle: string;
  excerpt: string;
  showExcerpt: boolean;
  readMinutes: number;
  sourceLabel: string;
}

const NEWS_EXCERPT_SOURCE_SLICE = 320;
const newsItemMetaCache = new WeakMap<NewsItem, PrecomputedNewsItemMeta>();

function computeNewsExcerpt(body: string): string {
  if (!body) return '';
  const slice = body.length > NEWS_EXCERPT_SOURCE_SLICE
    ? body.slice(0, NEWS_EXCERPT_SOURCE_SLICE)
    : body;
  return formatNewsText(slice, { singleLine: true });
}

function computeFastReadMinutes(text: string): number {
  const trimmed = (text || '').trim();
  if (!trimmed) return 1;
  let words = 0;
  let inWord = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    const isWs = code <= 32 || code === 160;
    if (isWs) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      words += 1;
    }
  }
  return Math.max(1, Math.min(20, Math.round(words / 210)));
}

function computeSourceLabel(source: string, url?: string): string {
  const cleanSource = (source || '').trim();
  if (cleanSource) return cleanSource;
  if (!url) return '';
  try {
    const parsed = new URL(url.trim());
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function precomputeNewsItemMeta(item: NewsItem): PrecomputedNewsItemMeta {
  const cleanTitle = formatNewsText(item.title, { singleLine: true });
  const excerpt = computeNewsExcerpt(item.body);
  const showExcerpt =
    excerpt.length > 0 && excerpt.toLowerCase() !== cleanTitle.toLowerCase();
  const meta: PrecomputedNewsItemMeta = {
    cleanTitle,
    excerpt,
    showExcerpt,
    readMinutes: computeFastReadMinutes(item.body || item.title),
    sourceLabel: computeSourceLabel(item.source, item.url),
  };
  newsItemMetaCache.set(item, meta);
  return meta;
}

/**
 * Returns precomputed row display metadata (`cleanTitle`, bounded `excerpt`,
 * `readMinutes`, `sourceLabel`) from a WeakMap populated during normalization
 * (or computed once on first lookup for manually constructed items).
 */
export function getPrecomputedNewsItemMeta(item: NewsItem): PrecomputedNewsItemMeta {
  return newsItemMetaCache.get(item) ?? precomputeNewsItemMeta(item);
}

/**
 * Derives `[base, quote]` 3-letter currency codes from a trading symbol.
 * - `EURUSD` -> `['EUR', 'USD']`
 * - `EUR/USD` -> `['EUR', 'USD']`
 * - `XAUUSD.m` -> `['XAU', 'USD']`
 * - `GBPJPY-F` -> `['GBP', 'JPY']`
 * - `BTCUSD` -> `['BTC', 'USD']`
 * - `eurusd#` -> `['EUR', 'USD']`
 * - `US30`, `123456`, `''`, `null` -> `[]`
 */
export function deriveSymbolCurrencies(symbol: string | null | undefined): string[] {
  if (!symbol) return [];
  const upper = symbol.trim().toUpperCase();
  if (!upper) return [];

  // Support slash-delimited FX pairs (e.g. `EUR/USD` or `EUR/USD.m`) as well as direct 6-letter pairs.
  const slashMatch = /^([A-Z]{3})\/([A-Z]{3})(?:[^A-Z0-9].*)?$/.exec(upper);
  if (slashMatch) {
    return [slashMatch[1], slashMatch[2]];
  }

  const head = upper.split(/[^A-Z0-9]/, 1)[0] ?? '';
  if (head.length < 6) return [];
  const base = head.slice(0, 3);
  const quote = head.slice(3, 6);
  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote)) return [];
  return [base, quote];
}

export function clampNewsLimit(limit: number | undefined): number {
  const lowBandwidth = isLowBandwidthNetwork();
  const defaultLimit = lowBandwidth ? NEWS_LOW_BANDWIDTH_DEFAULT_LIMIT : NEWS_DEFAULT_LIMIT;
  const maxLimit = lowBandwidth ? NEWS_LOW_BANDWIDTH_DEFAULT_LIMIT : NEWS_MAX_ITEMS;
  if (limit === undefined) return defaultLimit;
  const value = Math.trunc(limit);
  if (!Number.isFinite(value) || value < 1) return defaultLimit;
  return Math.min(value, maxLimit);
}

/**
 * Strips any trailing `/api/v2` (or `/api/v1`) suffix so `/api/v1/news` resolves cleanly
 * against the broker API root URL.
 */
export function resolveNewsApiRootBaseUrl(rawApiBase: string): string {
  return rawApiBase
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v[12]$/i, '');
}

export function buildNewsEndpointPath(query: NewsQuery = {}): string {
  const params = new URLSearchParams({
    limit: String(clampNewsLimit(query.limit)),
  });
  if (query.currency) params.set('currency', query.currency);
  if (query.category) params.set('category', query.category);
  if (query.source) params.set('source', query.source);
  return `/news?${params.toString()}`;
}

export function buildNewsRequestUrl(apiRootBaseUrl: string, query: NewsQuery = {}): string {
  const root = resolveNewsApiRootBaseUrl(apiRootBaseUrl);
  return `${root}/api/v1${buildNewsEndpointPath(query)}`;
}

export interface FetchNewsEndpointContext {
  apiRootBaseUrl: string;
  brokerId?: string;
  mode?: 'authenticated' | 'public';
  scopeKey?: string;
}

export function resolveActiveNewsEndpointContext(): FetchNewsEndpointContext | null {
  const active = captureActiveBrokerSession();
  if (active?.session?.apiBase) {
    const apiRootBaseUrl = resolveNewsApiRootBaseUrl(active.session.apiBase);
    if (apiRootBaseUrl) {
      const brokerId = active.session.brokerId || undefined;
      const namespace = active.session.cacheNamespace || brokerId || apiRootBaseUrl;
      return {
        mode: 'authenticated',
        scopeKey: `auth:${namespace}`,
        apiRootBaseUrl,
        brokerId,
      };
    }
  }

  const pub = getPublicBrokerContext();
  if (pub?.apiBase) {
    const apiRootBaseUrl = resolveNewsApiRootBaseUrl(pub.apiBase);
    if (apiRootBaseUrl) {
      const brokerId = pub.feedBrokerId || pub.brokerId || undefined;
      const namespace = pub.cacheNamespace || brokerId || apiRootBaseUrl;
      return {
        mode: 'public',
        scopeKey: `public:${namespace}`,
        apiRootBaseUrl,
        brokerId,
      };
    }
  }

  return null;
}

export interface FetchNewsRuntimeOptions {
  apiRootBaseUrl?: string;
  brokerId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Public / unauthenticated fetch against `GET {API_ROOT_BASE_URL}/api/v1/news`.
 *
 * Transport routing:
 * - Authenticated session -> `apiClient('/news?...', { apiVersion: 'v1', skipAuth: true })`
 * - Public / guest broker -> `publicBrokerFetch('/api/v1/news?...')`
 * - Explicit runtime override (`apiRootBaseUrl` / `fetchImpl`) -> direct fetch for tests
 *
 * Deliberately sends ONLY `Accept: application/json` (never `Authorization` and never
 * `X-Broker-ID`, which the broker news service rejects with HTTP 401 anti-spoof protection).
 * Honors both the caller's `AbortSignal` and a 25-second request timeout.
 */
export async function fetchNews(
  query: NewsQuery = {},
  runtime?: FetchNewsRuntimeOptions,
): Promise<NewsItem[]> {
  if (query.signal?.aborted) {
    throw createAbortError();
  }

  const hasExplicitRuntime = Boolean(runtime?.apiRootBaseUrl || runtime?.fetchImpl);
  const resolvedCtx = runtime?.apiRootBaseUrl
    ? {
        mode: 'public' as const,
        scopeKey: `custom:${resolveNewsApiRootBaseUrl(runtime.apiRootBaseUrl)}`,
        apiRootBaseUrl: resolveNewsApiRootBaseUrl(runtime.apiRootBaseUrl),
        brokerId: runtime.brokerId,
      }
    : resolveActiveNewsEndpointContext();

  if (!resolvedCtx || !resolvedCtx.apiRootBaseUrl) {
    throw new NewsServiceError('unavailable');
  }

  const timeoutMs = runtime?.timeoutMs ?? NEWS_REQUEST_TIMEOUT_MS;
  const v1Endpoint = buildNewsEndpointPath(query);
  const url = `${resolvedCtx.apiRootBaseUrl}/api/v1${v1Endpoint}`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort();
  };
  if (query.signal) {
    query.signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    let response: Response;
    if (hasExplicitRuntime) {
      const fetchImpl = runtime?.fetchImpl ?? fetch;
      response = await fetchImpl(url, {
        method: 'GET',
        headers,
        credentials: 'omit',
        signal: controller.signal,
      });
    } else if (resolvedCtx.mode === 'authenticated') {
      response = await apiClient(v1Endpoint, {
        apiVersion: 'v1',
        skipAuth: true,
        timeoutMs,
        signal: controller.signal,
        headers,
      });
    } else {
      response = await publicBrokerFetch(`/api/v1${v1Endpoint}`, controller.signal);
    }

    if (!response.ok) {
      throw new NewsServiceError(
        UNAVAILABLE_STATUSES.has(response.status) ? 'unavailable' : 'failed',
        response.status,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new NewsServiceError('failed', response.status);
    }

    return normalizeNewsResponse(payload);
  } catch (error) {
    if (query.signal?.aborted) {
      throw createAbortError();
    }
    if (timedOut) {
      throw new NewsServiceError('failed');
    }
    if (error instanceof NewsServiceError) {
      throw error;
    }
    if (isNewsAbortError(error)) {
      throw createAbortError();
    }
    throw mapNewsError(error);
  } finally {
    clearTimeout(timeoutHandle);
    if (query.signal) {
      query.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}
