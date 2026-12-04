/**
 * Pure UTC timeframe boundary alignment for all 21 RTX5 timeframes.
 *
 * Parity rules with RTX5 Web Terminal:
 * - W1 aligns to UTC Monday 00:00:00 (not Unix Thursday epoch).
 * - MN aligns to 1st of UTC month 00:00:00 with exact calendar-month close
 *   (1st of next month — 28/29/30/31 days, NOT fixed 30 days).
 * - M1..D1 align using `Math.floor((ts + offset) / tfSec) * tfSec - offset`.
 */

import type { ReplayTimeframe } from './types';

export const TIMEFRAME_SECONDS: Readonly<Record<ReplayTimeframe, number>> = {
  M1: 60,
  M2: 120,
  M3: 180,
  M4: 240,
  M5: 300,
  M6: 360,
  M10: 600,
  M12: 720,
  M15: 900,
  M20: 1_200,
  M30: 1_800,
  H1: 3_600,
  H2: 7_200,
  H3: 10_800,
  H4: 14_400,
  H6: 21_600,
  H8: 28_800,
  H12: 43_200,
  D1: 86_400,
  W1: 604_800,
  MN: 2_592_000, // Nominal 30d; actual MN close uses exact calendar-month boundaries.
};

export const ALL_REPLAY_TIMEFRAMES: readonly ReplayTimeframe[] = Object.keys(
  TIMEFRAME_SECONDS,
) as ReplayTimeframe[];

export interface TimeframePeriodSeconds {
  startTime: number;
  closeTime: number;
  durationSeconds: number;
}

const WEEK_SECONDS = 604_800;

export function normalizeReplayTimeframe(raw: unknown): ReplayTimeframe | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;
  if (trimmed === 'MN1' || trimmed === '1MO' || trimmed === '1M' && raw.trim() === '1M') {
    return 'MN';
  }
  const aliasMap: Record<string, ReplayTimeframe> = {
    '1M': 'M1',
    '2M': 'M2',
    '3M': 'M3',
    '4M': 'M4',
    '5M': 'M5',
    '6M': 'M6',
    '10M': 'M10',
    '12M': 'M12',
    '15M': 'M15',
    '20M': 'M20',
    '30M': 'M30',
    '1H': 'H1',
    '2H': 'H2',
    '3H': 'H3',
    '4H': 'H4',
    '6H': 'H6',
    '8H': 'H8',
    '12H': 'H12',
    '1D': 'D1',
    '1W': 'W1',
  };
  if (Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, trimmed)) {
    return trimmed as ReplayTimeframe;
  }
  const lower = raw.trim().toLowerCase();
  if (lower === '1mo' || lower === 'mn1' || lower === 'mn') return 'MN';
  const mapped = aliasMap[trimmed];
  return mapped ?? null;
}

export function getTimeframePeriodSeconds(
  timestampSeconds: number,
  timeframe: ReplayTimeframe,
  boundaryOffsetSeconds = 0,
): TimeframePeriodSeconds {
  const safeTs = Math.floor(Number(timestampSeconds));
  const offset = Number.isFinite(boundaryOffsetSeconds) ? Math.trunc(boundaryOffsetSeconds) : 0;

  if (timeframe === 'W1') {
    const shiftedSec = safeTs + offset;
    const d = new Date(shiftedSec * 1000);
    const daysSinceMonday = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
    const startUtcSec = Math.floor(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday) / 1000,
    );
    const startTime = startUtcSec - offset;
    const closeTime = startTime + WEEK_SECONDS;
    return {
      startTime,
      closeTime,
      durationSeconds: WEEK_SECONDS,
    };
  }

  if (timeframe === 'MN') {
    const shiftedSec = safeTs + offset;
    const d = new Date(shiftedSec * 1000);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth();
    const startUtcSec = Math.floor(Date.UTC(year, month, 1) / 1000);
    const closeUtcSec = Math.floor(Date.UTC(year, month + 1, 1) / 1000);
    const startTime = startUtcSec - offset;
    const closeTime = closeUtcSec - offset;
    return {
      startTime,
      closeTime,
      durationSeconds: closeTime - startTime,
    };
  }

  const tfSec = TIMEFRAME_SECONDS[timeframe];
  const shifted = safeTs + offset;
  const startTime = Math.floor(shifted / tfSec) * tfSec - offset;
  const closeTime = startTime + tfSec;
  return {
    startTime,
    closeTime,
    durationSeconds: tfSec,
  };
}

export function alignTimeframeBoundarySeconds(
  timestampSeconds: number,
  timeframe: ReplayTimeframe,
  boundaryOffsetSeconds = 0,
): number {
  return getTimeframePeriodSeconds(timestampSeconds, timeframe, boundaryOffsetSeconds).startTime;
}
