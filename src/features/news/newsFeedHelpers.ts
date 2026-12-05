/**
 * Pure, React-Native-free helper functions for Market News sorting, two-stage
 * filtering, summary counts, timestamp formatting, and state/banner resolution.
 */

import { deriveSymbolCurrencies } from './newsService';
import type {
  CategoryFilter,
  NewsCategoryOption,
  NewsErrorKind,
  NewsItem,
  NewsViewFilter,
  ScopeFilter,
} from './types';

export const NEWS_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  year: '2-digit',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export const NEWS_DISABLED_MESSAGE = 'News is disabled in Options';
export const NEWS_LOADING_MESSAGE = 'Loading news…';
export const NEWS_UNAVAILABLE_MESSAGE = 'News is not available on this server yet';
export const NEWS_FAILED_MESSAGE = 'Could not load news';
export const NEWS_EMPTY_MESSAGE = 'No news';

export function formatNewsTime(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  try {
    return NEWS_DATE_TIME_FORMATTER.format(new Date(timestampMs));
  } catch {
    return '';
  }
}

const SHORT_DATE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * Formats an editorial briefing date label (e.g. `Fri, Dec 4`) like Google News's masthead subtitle.
 */
export function formatNewsEditionDate(nowMs: number = Date.now()): string {
  try {
    const d = new Date(nowMs);
    if (Number.isNaN(d.getTime())) return '';
    return `${SHORT_WEEKDAYS[d.getDay()]}, ${SHORT_DATE_MONTHS[d.getMonth()]} ${d.getDate()}`;
  } catch {
    return '';
  }
}

/**
 * Compact trading-wire relative timestamp for mobile cards (`Just now`, `4m ago`, `2h ago`, `Yesterday`, `Dec 4`).
 */
export function formatRelativeNewsTime(timestampMs: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  const diffMs = Math.max(0, nowMs - timestampMs);
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  try {
    const d = new Date(timestampMs);
    return `${SHORT_DATE_MONTHS[d.getMonth()]} ${d.getDate()}`;
  } catch {
    return formatNewsTime(timestampMs);
  }
}

/**
 * Estimates article read time in minutes from plain-text body word count.
 */
export function estimateNewsReadMinutes(body: string): number {
  const trimmed = (body || '').trim();
  if (!trimmed) return 1;
  const words = trimmed.split(/\s+/).length;
  return Math.max(1, Math.min(20, Math.round(words / 210)));
}

/**
 * Builds a clean 1-2 character uppercase monogram for publisher avatar badges.
 */
export function getNewsSourceMonogram(source: string): string {
  const cleaned = (source || '').trim().replace(/[^a-zA-Z0-9\s]/g, ' ');
  if (!cleaned) return 'MW';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function capitalizeNewsLabel(value: string): string {
  const cleaned = (value || '').trim();
  if (!cleaned) return '';
  return cleaned
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Resolves a clean publisher display name exclusively from live backend item fields.
 * Uses `source` when provided, falls back to the hostname of `url`, and returns `''`
 * when neither exists (never invents a hardcoded publisher label).
 */
export function resolveNewsSourceLabel(source: string, url?: string): string {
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

/**
 * Dynamically derives category filter options from the live backend news items.
 * Starts with `All` and includes every non-empty backend category sorted by
 * live frequency descending (with alphabetical tie-breaker).
 */
export function deriveNewsCategoryFilters(
  items: readonly NewsItem[],
): NewsCategoryOption[] {
  const counts = new Map<string, number>();
  for (let i = 0; i < items.length; i += 1) {
    const slug = (items[i].category || '').trim().toLowerCase();
    if (!slug || slug === 'all') continue;
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }

  const dynamicOptions: NewsCategoryOption[] = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({
      value,
      label: capitalizeNewsLabel(value),
      count,
    }));

  return [{ value: 'all', label: 'All', count: items.length }, ...dynamicOptions];
}

export function sortNewsNewestFirst(items: readonly NewsItem[]): NewsItem[] {
  return items.slice().sort((a, b) => b.publishedAt - a.publishedAt);
}

/**
 * Stage 1 filter: applies Scope (`all` | `symbol`) and Category filters.
 * When `scope === 'symbol'` on a non-pair symbol (e.g. `US30` -> `[]`), falls back to all items.
 */
export function filterNewsByScopeAndCategory(
  items: readonly NewsItem[],
  scope: ScopeFilter,
  category: CategoryFilter,
  selectedSymbol: string | null | undefined,
): NewsItem[] {
  const symbolCurrencies = deriveSymbolCurrencies(selectedSymbol);
  return items.filter((item) => {
    if (category !== 'all' && item.category !== category) {
      return false;
    }
    if (
      scope === 'symbol' &&
      symbolCurrencies.length > 0 &&
      !symbolCurrencies.includes(item.currency)
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Computes summary bar counts from Stage 1 (`scopedCategoryItems`), BEFORE the View subtab filter.
 */
export function computeNewsSummaryCounts(
  scopedCategoryItems: readonly NewsItem[],
  readIds: ReadonlySet<string>,
): { unreadCount: number; importantCount: number } {
  let unreadCount = 0;
  let importantCount = 0;
  for (let i = 0; i < scopedCategoryItems.length; i += 1) {
    const item = scopedCategoryItems[i];
    if (!readIds.has(String(item.id))) unreadCount += 1;
    if (item.priority >= 1) importantCount += 1;
  }
  return { unreadCount, importantCount };
}

/**
 * Stage 2 filter: applies View subtab (`all` | `unread` | `important`) on top of Stage 1 items.
 */
export function filterNewsByView(
  scopedCategoryItems: readonly NewsItem[],
  viewFilter: NewsViewFilter,
  readIds: ReadonlySet<string>,
): NewsItem[] {
  if (viewFilter === 'all') return scopedCategoryItems.slice();
  if (viewFilter === 'unread') {
    return scopedCategoryItems.filter((item) => !readIds.has(String(item.id)));
  }
  return scopedCategoryItems.filter((item) => item.priority >= 1);
}

/**
 * Tapping an already-active `Unread` or `Important` subtab toggles back to `All`.
 */
export function toggleNewsViewFilter(
  current: NewsViewFilter,
  tapped: NewsViewFilter,
): NewsViewFilter {
  if (tapped !== 'all' && current === tapped) {
    return 'all';
  }
  return tapped;
}

export function resolveNewsStateMessage(params: {
  loaded: boolean;
  loading: boolean;
  errorKind: NewsErrorKind | null;
  totalItemsCount: number;
  visibleItemsCount: number;
}): string | null {
  const { loaded, loading, errorKind, totalItemsCount, visibleItemsCount } = params;
  if (!loaded && loading) return NEWS_LOADING_MESSAGE;
  if (loaded && errorKind === 'unavailable' && totalItemsCount === 0) {
    return NEWS_UNAVAILABLE_MESSAGE;
  }
  if (loaded && errorKind === 'failed' && totalItemsCount === 0) {
    return NEWS_FAILED_MESSAGE;
  }
  if (loaded && visibleItemsCount === 0) {
    return NEWS_EMPTY_MESSAGE;
  }
  return null;
}

export function resolveNewsBannerMessage(
  errorKind: NewsErrorKind | null,
  totalItemsCount: number,
): string | null {
  if (!errorKind || totalItemsCount === 0) return null;
  return errorKind === 'unavailable' ? NEWS_UNAVAILABLE_MESSAGE : NEWS_FAILED_MESSAGE;
}
