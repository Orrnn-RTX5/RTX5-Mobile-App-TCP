/**
 * Type contracts and shared filter descriptors for the RTX5 Market News feature.
 * Pure TypeScript (zero DOM / native dependencies — Hermes & Node safe).
 */

export const CATEGORY_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'forex', label: 'Forex' },
  { value: 'gold', label: 'Gold' },
  { value: 'oil', label: 'Oil' },
  { value: 'market', label: 'Market' },
] as const;

export const NEWS_VIEW_TABS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'important', label: 'Important' },
] as const;

export type CategoryFilter = (typeof CATEGORY_FILTERS)[number]['value'];
export type ScopeFilter = 'all' | 'symbol';
export type NewsViewFilter = (typeof NEWS_VIEW_TABS)[number]['id'];

/** `unavailable` = the server has no news service (404/502/503); `failed` = anything else. */
export type NewsErrorKind = 'unavailable' | 'failed';

export interface NewsItem {
  id: number;
  title: string;
  body: string;
  source: string;
  /** Lowercased category slug (e.g. `'forex'`, `'gold'`, `'oil'`, `'market'`). */
  category: string;
  /** Uppercased currency code (e.g. `'USD'`, `'EUR'`, `'XAU'`). */
  currency: string;
  /** Non-negative integer: `0` = normal, `>= 1` = important. */
  priority: number;
  /** Unix milliseconds (`0` if missing/invalid). */
  publishedAt: number;
  /** Unix milliseconds (`0` if missing/invalid). */
  fetchedAt: number;
  /** Strictly validated absolute `http:` or `https:` URL. */
  url: string;
}

export interface NewsQuery {
  limit?: number;
  currency?: string;
  category?: string;
  source?: string;
  signal?: AbortSignal;
}

export interface FormatNewsTextOptions {
  singleLine?: boolean;
}
