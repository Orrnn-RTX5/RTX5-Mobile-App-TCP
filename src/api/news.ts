// ============================================================================
// FILE: src/api/news.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Fetches and normalizes live broker market news from `GET /api/v1/news`
//   (via the active authenticated broker's v1 endpoint or the verified guest
//   public broker endpoint). Never fabricates or returns fallback mock articles.
// ============================================================================

import { captureActiveBrokerSession } from '../state/activeBrokerSession';
import { getPublicBrokerContext, publicBrokerFetch } from '../state/publicBrokerContext';
import { apiClient } from './apiClient';

export const NEWS_MAX_ITEMS = 200;
export const NEWS_DEFAULT_LIMIT = 50;

const MAX_TITLE_LENGTH = 500;
const MAX_BODY_LENGTH = 20_000;
const MAX_SHORT_FIELD_LENGTH = 80;
const MAX_URL_LENGTH = 2048;
const NEWS_REQUEST_TIMEOUT_MS = 15_000;

export interface BrokerNewsItem {
  id: number;
  title: string;
  body: string;
  source: string;
  category: string;
  currency: string;
  priority: number;
  publishedAt: number;
  fetchedAt: number;
  url: string;
}

export interface BrokerNewsQuery {
  limit?: number;
  currency?: string;
  category?: string;
  source?: string;
  signal?: AbortSignal;
}

export type BrokerNewsErrorKind = 'unavailable' | 'failed';

export class BrokerNewsError extends Error {
  constructor(
    public readonly kind: BrokerNewsErrorKind,
    public readonly status?: number,
  ) {
    super(kind === 'unavailable' ? 'News feed is unavailable' : 'News request failed');
    this.name = 'BrokerNewsError';
  }
}

const UNAVAILABLE_STATUSES = new Set([404, 501, 502, 503]);

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
};

const toFiniteNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const toText = (value: unknown, maxLength: number): string => (
  typeof value === 'string' ? value.trim().slice(0, maxLength) : ''
);

const decodeHtmlEntities = (input: string): string => (
  input.replace(/&(#\d+|#x[\da-f]+|[a-z][a-z0-9]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower in NAMED_HTML_ENTITIES) return NAMED_HTML_ENTITIES[lower];
    if (lower.startsWith('#x')) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (lower.startsWith('#')) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    return match;
  })
);

export const formatBrokerNewsText = (value: string, singleLine = false): string => {
  if (!value) return '';
  const stripped = value
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|iframe|object|embed|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|noscript|template|iframe|object|embed|svg|head)\b[^>]*\/?>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:p|div|li|h[1-6]|blockquote|tr)\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?>/gi, '');
  const decoded = decodeHtmlEntities(decodeHtmlEntities(stripped))
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ');
  if (singleLine) {
    return decoded.replace(/\s+/g, ' ').trim();
  }
  return decoded
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const sanitizeBrokerNewsUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
};

const fallbackNewsId = (url: string): number => {
  let hash = 5381;
  for (let i = 0; i < url.length; i += 1) {
    hash = ((hash << 5) + hash + url.charCodeAt(i)) | 0;
  }
  return -(Math.abs(hash) + 1);
};

export const normalizeBrokerNewsResponse = (payload: unknown): BrokerNewsItem[] => {
  const rawItems = Array.isArray(payload)
    ? payload
    : (payload && typeof payload === 'object' ? (payload as { items?: unknown }).items : undefined);
  if (!Array.isArray(rawItems)) return [];

  const seen = new Set<number>();
  const items: BrokerNewsItem[] = [];
  for (const raw of rawItems) {
    if (items.length >= NEWS_MAX_ITEMS) break;
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    const title = formatBrokerNewsText(toText(record.title, MAX_TITLE_LENGTH), true);
    const url = sanitizeBrokerNewsUrl(record.url);
    if (!title || !url) continue;

    const id = toFiniteNumber(record.id) ?? fallbackNewsId(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const priority = toFiniteNumber(record.priority);
    items.push({
      id,
      title,
      body: formatBrokerNewsText(toText(record.body, MAX_BODY_LENGTH)).slice(0, MAX_BODY_LENGTH),
      source: toText(record.source, MAX_SHORT_FIELD_LENGTH),
      category: toText(record.category, MAX_SHORT_FIELD_LENGTH).toLowerCase(),
      currency: toText(record.currency, MAX_SHORT_FIELD_LENGTH).toUpperCase(),
      priority: priority === null ? 0 : Math.max(0, Math.trunc(priority)),
      publishedAt: toFiniteNumber(record.published_at) ?? 0,
      fetchedAt: toFiniteNumber(record.fetched_at) ?? 0,
      url,
    });
  }
  return items;
};

/** EURUSD / EUR/USD -> ['EUR', 'USD']; XAUUSD.m -> ['XAU', 'USD']. */
export function deriveNewsSymbolCurrencies(symbol: string | null | undefined): string[] {
  if (!symbol) return [];
  const head = symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (head.length < 6) return [];
  const base = head.slice(0, 3);
  const quote = head.slice(3, 6);
  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote)) return [];
  return [base, quote];
}

const buildNewsQueryPath = (query: BrokerNewsQuery, includeApiV1Prefix: boolean): string => {
  const limitValue = Math.trunc(query.limit ?? NEWS_DEFAULT_LIMIT);
  const clampedLimit = Number.isFinite(limitValue) && limitValue >= 1
    ? Math.min(limitValue, NEWS_MAX_ITEMS)
    : NEWS_DEFAULT_LIMIT;
  const params = new URLSearchParams({ limit: String(clampedLimit) });
  if (query.currency) params.set('currency', query.currency);
  if (query.category) params.set('category', query.category);
  if (query.source) params.set('source', query.source);
  const prefix = includeApiV1Prefix ? '/api/v1/news' : '/news';
  return `${prefix}?${params.toString()}`;
};

export async function fetchBrokerNews(query: BrokerNewsQuery = {}): Promise<BrokerNewsItem[]> {
  const hasSession = Boolean(captureActiveBrokerSession());
  const hasPublicContext = Boolean(getPublicBrokerContext());

  if (!hasSession && !hasPublicContext) {
    throw new BrokerNewsError('unavailable');
  }

  let response: Response;
  try {
    if (hasSession) {
      response = await apiClient(buildNewsQueryPath(query, false), {
        apiVersion: 'v1',
        skipAuth: true,
        timeoutMs: NEWS_REQUEST_TIMEOUT_MS,
        signal: query.signal,
        headers: { accept: 'application/json' },
      });
    } else {
      response = await publicBrokerFetch(buildNewsQueryPath(query, true), query.signal);
    }
  } catch (error) {
    if (error instanceof BrokerNewsError) throw error;
    throw new BrokerNewsError('failed');
  }

  if (!response.ok) {
    throw new BrokerNewsError(
      UNAVAILABLE_STATUSES.has(response.status) ? 'unavailable' : 'failed',
      response.status,
    );
  }

  const payload = await response.json().catch(() => null);
  return normalizeBrokerNewsResponse(payload);
}
