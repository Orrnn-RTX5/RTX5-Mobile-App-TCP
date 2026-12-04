/**
 * Read-only historical candle fetcher for Bar Replay.
 *
 * Uses ONLY the existing verified endpoint:
 *   GET ${BASE_URL}/api/v2/candles/${encodeURIComponent(symbol)}?timeframe=M1|D1&from=<unixSec>&to=<unixSec>&limit=<1..5000>
 *
 * Guarantees:
 * - Cookieless-safe headers for React Native: Accept, Cache-Control: no-store,
 *   X-Broker-ID, and Authorization: Bearer <token> when authenticated.
 * - All timestamps normalized to integer Unix seconds (converts ms/us/ns).
 * - Normalizes both object arrays and tuple arrays.
 * - Returns defensive clones only — NEVER mutates live candle caches or aggregators.
 */

import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { getPublicBrokerContext } from '../../state/publicBrokerContext';
import { createAbortError, isAbortError } from './abortError';
import { repairCandleOhlc } from './aggregation';
import type { ReplayCandle, ReplayHistoryFetcher, ReplayHistoryFetchOptions } from './types';

export const REPLAY_HISTORY_MAX_LIMIT = 5_000;
export const REPLAY_HISTORY_DEFAULT_TIMEOUT_MS = 25_000;

export function normalizeUnixSeconds(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    if (raw >= 1e17) return Math.floor(raw / 1_000_000_000); // nanoseconds
    if (raw >= 1e14) return Math.floor(raw / 1_000_000); // microseconds
    if (raw >= 1e12) return Math.floor(raw / 1_000); // milliseconds
    return Math.floor(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return normalizeUnixSeconds(numeric);
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return Math.floor(parsedMs / 1_000);
    }
  }
  return null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function extractRawRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const rec = payload as Record<string, unknown>;
  const candidates = [rec.candles, rec.data, rec.bars, rec.items, rec.result];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
    if (candidate && typeof candidate === 'object') {
      const nested = extractRawRows(candidate);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

/**
 * Normalizes both object arrays (`{ time, open, high, low, close, volume }`)
 * and tuple arrays (`[time, open, high, low, close, volume?]`) into defensive
 * ascending `ReplayCandle[]` clones with integer Unix-second timestamps.
 */
export function normalizeReplayCandlesPayload(payload: unknown): ReplayCandle[] {
  const rows = extractRawRows(payload);
  if (rows.length === 0) return [];

  const byTime = new Map<number, ReplayCandle>();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row) continue;

    let timeSec: number | null = null;
    let open: number | null = null;
    let high: number | null = null;
    let low: number | null = null;
    let close: number | null = null;
    let volume = 0;
    let tickVolume: number | undefined;
    let realVolume: number | undefined;
    let closed: boolean | undefined;

    if (Array.isArray(row)) {
      if (row.length < 5) continue;
      timeSec = normalizeUnixSeconds(row[0]);
      open = toFiniteNumber(row[1]);
      high = toFiniteNumber(row[2]);
      low = toFiniteNumber(row[3]);
      close = toFiniteNumber(row[4]);
      const vol = toFiniteNumber(row[5]);
      volume = vol !== null && vol >= 0 ? vol : 0;
    } else if (typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      timeSec = normalizeUnixSeconds(
        obj.time ?? obj.t ?? obj.timestamp ?? obj.openTime ?? obj.open_time ?? obj.ts,
      );
      open = toFiniteNumber(obj.open ?? obj.o);
      high = toFiniteNumber(obj.high ?? obj.h);
      low = toFiniteNumber(obj.low ?? obj.l);
      close = toFiniteNumber(obj.close ?? obj.c);

      const tv = toFiniteNumber(obj.tickVolume ?? obj.tick_volume);
      const rv = toFiniteNumber(obj.realVolume ?? obj.real_volume);
      const v = toFiniteNumber(obj.volume ?? obj.v);

      if (tv !== null && tv >= 0) tickVolume = tv;
      if (rv !== null && rv >= 0) realVolume = rv;

      if (tv !== null && tv > 0) {
        volume = tv;
      } else if (v !== null && v > 0) {
        volume = v;
      } else if (rv !== null && rv > 0) {
        volume = rv;
      } else {
        volume = v ?? tv ?? rv ?? 0;
        if (volume < 0) volume = 0;
      }

      if (typeof obj.closed === 'boolean') {
        closed = obj.closed;
      } else if (typeof obj.isComplete === 'boolean') {
        closed = obj.isComplete;
      }
    } else {
      continue;
    }

    if (
      timeSec === null ||
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      continue;
    }

    byTime.set(
      timeSec,
      repairCandleOhlc({
        time: timeSec,
        open,
        high,
        low,
        close,
        volume,
        ...(tickVolume !== undefined ? { tickVolume } : {}),
        ...(realVolume !== undefined ? { realVolume } : {}),
        ...(closed !== undefined ? { closed } : {}),
      }),
    );
  }

  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export function cloneReplayCandles(candles: readonly ReplayCandle[]): ReplayCandle[] {
  const out: ReplayCandle[] = new Array(candles.length);
  for (let i = 0; i < candles.length; i += 1) {
    const bar = candles[i];
    out[i] = {
      time: Math.floor(bar.time),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      ...(bar.tickVolume !== undefined ? { tickVolume: bar.tickVolume } : {}),
      ...(bar.realVolume !== undefined ? { realVolume: bar.realVolume } : {}),
      ...(bar.closed !== undefined ? { closed: bar.closed } : {}),
    };
  }
  return out;
}

export interface ReplayEndpointContext {
  baseUrl: string;
  brokerId: string;
  accessToken: string | null;
}

export function resolveReplayEndpointContext(): ReplayEndpointContext | null {
  const active = captureActiveBrokerSession();
  if (active?.session?.apiBase) {
    return {
      baseUrl: active.session.apiBase.replace(/\/+$/, ''),
      brokerId: active.session.brokerId || '',
      accessToken: active.credentials?.accessToken || null,
    };
  }

  const pub = getPublicBrokerContext();
  if (pub?.apiBase) {
    return {
      baseUrl: pub.apiBase.replace(/\/+$/, ''),
      brokerId: pub.feedBrokerId || pub.brokerId || '',
      accessToken: null,
    };
  }

  return null;
}

export function buildReplayCandlesUrl(
  baseUrl: string,
  options: ReplayHistoryFetchOptions,
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const apiV2Base = /\/api\/v2$/i.test(cleanBase) ? cleanBase : `${cleanBase}/api/v2`;
  const encodedSymbol = encodeURIComponent(options.symbol.trim());

  const params: string[] = [];
  params.push(`timeframe=${encodeURIComponent(options.timeframe)}`);

  if (options.from !== undefined && Number.isFinite(options.from)) {
    const normalizedFrom = normalizeUnixSeconds(options.from);
    if (normalizedFrom !== null) {
      params.push(`from=${normalizedFrom}`);
    }
  }

  if (options.to !== undefined && Number.isFinite(options.to)) {
    const normalizedTo = normalizeUnixSeconds(options.to);
    if (normalizedTo !== null) {
      params.push(`to=${normalizedTo}`);
    }
  }

  const rawLimit = options.limit ?? 500;
  const clampedLimit = Math.min(
    REPLAY_HISTORY_MAX_LIMIT,
    Math.max(1, Math.floor(Number.isFinite(rawLimit) ? rawLimit : 500)),
  );
  params.push(`limit=${clampedLimit}`);

  return `${apiV2Base}/candles/${encodedSymbol}?${params.join('&')}`;
}

export interface DefaultReplayFetcherDeps {
  resolveContext?: () => ReplayEndpointContext | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createDefaultReplayHistoryFetcher(
  deps?: DefaultReplayFetcherDeps,
): ReplayHistoryFetcher {
  const resolveContext = deps?.resolveContext ?? resolveReplayEndpointContext;
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const timeoutMs = deps?.timeoutMs ?? REPLAY_HISTORY_DEFAULT_TIMEOUT_MS;

  return {
    fetchCandles: async (options: ReplayHistoryFetchOptions): Promise<ReplayCandle[]> => {
      if (options.signal?.aborted) {
        throw createAbortError();
      }

      const ctx = resolveContext();
      if (!ctx || !ctx.baseUrl) {
        throw new Error('No active broker endpoint available for Bar Replay history');
      }

      const url = buildReplayCandlesUrl(ctx.baseUrl, options);
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Cache-Control': 'no-store',
      };
      if (ctx.brokerId) {
        headers['X-Broker-ID'] = ctx.brokerId;
      }
      if (ctx.accessToken) {
        headers.Authorization = `Bearer ${ctx.accessToken}`;
      }

      const controller = new AbortController();
      let timedOut = false;

      const onParentAbort = () => {
        controller.abort();
      };
      if (options.signal) {
        options.signal.addEventListener('abort', onParentAbort, { once: true });
      }

      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      try {
        const response = await fetchImpl(url, {
          method: 'GET',
          headers,
          cache: 'no-store',
          credentials: 'omit',
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Historical candle request failed (HTTP ${response.status})`);
        }

        const payload: unknown = await response.json();
        return normalizeReplayCandlesPayload(payload);
      } catch (error) {
        if (options.signal?.aborted) {
          throw createAbortError();
        }
        if (timedOut) {
          throw new Error('Historical candle request timed out');
        }
        if (isAbortError(error)) {
          throw createAbortError();
        }
        throw error;
      } finally {
        clearTimeout(timer);
        if (options.signal) {
          options.signal.removeEventListener('abort', onParentAbort);
        }
      }
    },
  };
}
