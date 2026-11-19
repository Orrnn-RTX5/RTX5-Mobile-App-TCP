// ============================================================================
// FILE: src/api/equityHistory.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module fetches, validates, and sorts historical account equity curve
// data points (`GET /account/{login}/equity?from=<unix s>&to=<unix s>`) for a
// selected lookback period ('1d', '7d', '30d', '90d', '1y').
//
// HOW THIS WORKS IN THE UI:
//   - Account Analytics / Equity Curve Chart UI:
//     Uses `getEquityHistory` to render the historical Equity vs. Balance
//     line chart when the user switches time-range tabs ('1D', '7D', '30D',
//     '90D', '1Y').
// ============================================================================

/**
 * Equity history API (contract v3)
 *
 * `GET /account/{login}/equity?from=<unix s>&to=<unix s>`
 *   -> `[{equity, balance, margin, free_margin, time}]`
 * The server default range is the last 24 h and it returns at most 1440 rows.
 *
 * Replaces the non-existent `/api/account/equity-history`.
 */

// Import the authenticated session-isolated HTTP client wrapper
import { apiClient } from './apiClient';

/** Single equity data point. */
export interface EquityDataPoint {
  // Account equity at this timestamp
  equity: number;

  // Account balance at this timestamp
  balance: number;

  // Used margin at this timestamp
  margin: number;

  // Available free margin at this timestamp
  free_margin: number;

  /** Unix seconds. */
  time: number;
}

// Maximum number of equity data points returned by the server for a single request
export const EQUITY_HISTORY_MAX_ROWS = 1440;

/** App period options mapped to a from/to window. */
export type EquityHistoryPeriod = '1d' | '7d' | '30d' | '90d' | '1y';

// Lookup table mapping each supported period option to its duration in seconds
const PERIOD_SECONDS: Readonly<Record<EquityHistoryPeriod, number>> = Object.freeze({
  '1d': 24 * 60 * 60,
  '7d': 7 * 24 * 60 * 60,
  '30d': 30 * 24 * 60 * 60,
  '90d': 90 * 24 * 60 * 60,
  '1y': 365 * 24 * 60 * 60,
});

// Default period window ('1d' = last 24 hours)
export const DEFAULT_EQUITY_HISTORY_PERIOD: EquityHistoryPeriod = '1d';

/**
 * Maps a period option ('24h' and '1d' are the same) to `{from, to}` in unix
 * seconds. Unknown values fall back to the server default of 24 h.
 */
export function resolveEquityHistoryRange(
  period: string = DEFAULT_EQUITY_HISTORY_PERIOD,
  nowMs: number = Date.now(),
): Readonly<{ from: number; to: number }> {
  // Normalize period string and alias '24h' to '1d'
  const normalized = String(period ?? '').trim().toLowerCase();
  const key = (normalized === '24h' ? '1d' : normalized) as EquityHistoryPeriod;

  // Look up span in seconds (defaulting to 24h for unrecognized period strings)
  const spanSeconds = PERIOD_SECONDS[key] ?? PERIOD_SECONDS[DEFAULT_EQUITY_HISTORY_PERIOD];
  const to = Math.floor(nowMs / 1000);

  return { from: to - spanSeconds, to };
}

// Builds `/account/{login}/equity?from=<s >&to=<s >` after validating a numeric login ID
export function buildEquityHistoryPath(
  login: number | string,
  range: Readonly<{ from: number; to: number }>,
): string {
  const normalizedLogin = String(login ?? '').trim();
  if (!/^\d+$/.test(normalizedLogin)) {
    throw new Error('Login ID is required to fetch equity history');
  }

  const params = new URLSearchParams();
  params.set('from', String(Math.floor(range.from)));
  params.set('to', String(Math.floor(range.to)));

  return `/account/${encodeURIComponent(normalizedLogin)}/equity?${params.toString()}`;
}

// Internal helper: parses a finite number from an unknown value, returning `undefined` if invalid or blank
const finiteNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : undefined;
};

/** Maps rows, drops ones without a time or equity, and sorts ascending by time. */
export function parseEquityHistoryRows(body: unknown): EquityDataPoint[] {
  if (!Array.isArray(body)) return [];
  const points: EquityDataPoint[] = [];
  for (const row of body) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const record = row as Record<string, unknown>;
    const time = finiteNumber(record.time);
    const equity = finiteNumber(record.equity);
    if (time === undefined || equity === undefined) continue;
    points.push({
      equity,
      balance: finiteNumber(record.balance) ?? 0,
      margin: finiteNumber(record.margin) ?? 0,
      free_margin: finiteNumber(record.free_margin) ?? 0,
      time,
    });
  }

  // Sort chronologically so chart series render left-to-right
  return points.sort((left, right) => left.time - right.time);
}

/**
 * Fetches the equity curve for the session account.
 *
 * @param period - App period option ('1d' | '7d' | '30d' | '90d' | '1y').
 */
export async function getEquityHistory(
  login: number | string,
  period: string = DEFAULT_EQUITY_HISTORY_PERIOD,
  nowMs: number = Date.now(),
): Promise<EquityDataPoint[]> {
  // Request `/account/{login}/equity?from=...&to=...` via apiClient
  const response = await apiClient(
    buildEquityHistoryPath(login, resolveEquityHistoryRange(period, nowMs)),
  );

  // Throw descriptive error on non-2xx HTTP status
  if (!response.ok) {
    let errorMsg = 'Failed to fetch equity history';
    try {
      const errorData = await response.json();
      errorMsg = errorData.message || errorData.error || errorMsg;
    } catch (e) {
      // Ignored
    }

    throw new Error(`API Error ${response.status}: ${errorMsg}`);
  }

  // Parse, validate, and sort the returned equity data points
  return parseEquityHistoryRows(await response.json());
}
