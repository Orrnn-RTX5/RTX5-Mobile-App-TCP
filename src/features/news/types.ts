/**
 * Type contracts and shared filter descriptors for the RTX5 Market News feature.
 * Pure TypeScript (zero DOM / native dependencies — Hermes & Node safe).
 *
 * Categories are derived dynamically at runtime from live `/api/v1/news` items
 * rather than hardcoded to a static topic list.
 */

export interface NewsCategoryOption {
  value: string;
  label: string;
  count?: number;
}

/** Unfiltered base category option; concrete topic chips are derived from live API items. */
export const CATEGORY_FILTERS: readonly NewsCategoryOption[] = [
  { value: 'all', label: 'All' },
] as const;

export const NEWS_VIEW_TABS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'important', label: 'Important' },
] as const;

export type CategoryFilter = string;
export type ScopeFilter = 'all' | 'symbol';
export type NewsViewFilter = (typeof NEWS_VIEW_TABS)[number]['id'];

/** `unavailable` = the server has no news service (404/502/503); `failed` = anything else. */
export type NewsErrorKind = 'unavailable' | 'failed';

export interface NewsItem {
  id: number;
  title: string;
  body: string;
  source: string;
  /** Lowercased category slug from backend (e.g. `'forex'`, `'macro'`, `'central_bank'`). */
  category: string;
  /** Uppercased currency code from backend (e.g. `'USD'`, `'EUR'`, `'XAU'`). */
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
