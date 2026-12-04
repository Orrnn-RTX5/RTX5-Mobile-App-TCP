// ============================================================================
// FILE: src/api/news.ts
// ============================================================================
//
// Compatibility facade delegating to the canonical Market News service in
// `src/features/news/newsService.ts` and `src/features/news/newsTextFormatter.ts`.
// Preserves all existing `BrokerNews*` exports for ChartAnalyticsScreen and tests.
// ============================================================================

import {
  deriveSymbolCurrencies,
  fetchNews,
  NEWS_DEFAULT_LIMIT,
  NEWS_MAX_ITEMS,
  NEWS_READ_STORAGE_KEY,
  NEWS_REFRESH_INTERVAL_MS,
  NEWS_REQUEST_TIMEOUT_MS,
  NewsServiceError,
  normalizeNewsResponse,
  sanitizeNewsUrl,
} from '../features/news/newsService';
import { formatNewsText } from '../features/news/newsTextFormatter';
import type { NewsErrorKind, NewsItem, NewsQuery } from '../features/news/types';

export {
  NEWS_DEFAULT_LIMIT,
  NEWS_MAX_ITEMS,
  NEWS_READ_STORAGE_KEY,
  NEWS_REFRESH_INTERVAL_MS,
  NEWS_REQUEST_TIMEOUT_MS,
};

export type BrokerNewsItem = NewsItem;
export type BrokerNewsQuery = NewsQuery;
export type BrokerNewsErrorKind = NewsErrorKind;
export const BrokerNewsError = NewsServiceError;

export const formatBrokerNewsText = (value: string, singleLine = false): string =>
  formatNewsText(value, { singleLine });

export const sanitizeBrokerNewsUrl = sanitizeNewsUrl;
export const normalizeBrokerNewsResponse = normalizeNewsResponse;
export const deriveNewsSymbolCurrencies = deriveSymbolCurrencies;
export const fetchBrokerNews = fetchNews;
