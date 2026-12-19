// ============================================================================
// FILE: src/api/economicCalendar.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module fetches, validates, normalizes, and caches macroeconomic
// calendar events from the active broker's Economic Calendar API. Every
// read goes through the live broker context that is active right now:
//
//   1. Authenticated session: when a logged-in broker session is active,
//      requests go through `apiClient` with `apiVersion: 'v1'` and
//      `skipAuth: true` (the calendar route is a public v1 route served
//      against the session broker, so no Authorization header is sent).
//   2. Public / guest broker: when there is no logged-in session but a
//      verified public broker context is selected, requests go through
//      `publicBrokerFetch` against that guest broker.
//   3. Neither context available: the fetch fails explicitly with an
//      `EconomicCalendarError('unavailable', ...)`. This module never
//      falls back to a hardcoded address and never invents events.
//
// Result caching is scoped per broker session/context, single-flight
// deduplicated, and cleared automatically when the active broker session
// transitions/activates or the public broker context changes.
// ============================================================================

// Adaptive timeout helper (scales the base 8s budget on slow links)
import { getAdaptiveTimeoutMs } from '../utils/networkQuality';
import { registerMemoryPressureListener } from '../utils/memoryPressure';
import { shouldConserveDeviceMemory } from '../utils/devicePerformanceTier';

// Authenticated broker session capture + lifecycle subscription
import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../state/activeBrokerSession';

// Public (guest) broker context: reader, subscription, and fetch helper
import {
  getPublicBrokerContext,
  subscribePublicBrokerContext,
  publicBrokerFetch,
} from '../state/publicBrokerContext';

// Loopback Binary TCP bridge broker-switch completion event
import { subscribeTcpBrokerSwitch } from '../state/tcpBrokerSwitchEvents';

// Authenticated-session HTTP client (routes against the active session broker)
import { apiClient } from './apiClient';

// Severity/impact classification for an economic calendar event
export type ImpactLevel = 'high' | 'medium' | 'low' | 'holiday';

// Direction of an actual figure versus its forecast
export type SurpriseDirection = 'higher' | 'lower' | 'equal';

// Normalized economic calendar event displayed in the Economic Calendar UI
export interface EconomicEvent {
  /** Unique deterministic event ID (`ec-{currency}-{timestampMs}-{title}`) */
  id: string;

  /** Formatted UTC time string (`HH:mm`), or empty string for all-day events */
  time: string;

  /** Currency code affected by the event (e.g. 'USD', 'EUR'), '' when absent */
  currency: string;

  /** Human-readable country or region name for the event */
  country: string;

  /** Optional country flag emoji/icon identifier ('' when not supplied) */
  countryFlag: string;

  /** Name of the economic indicator or holiday */
  title: string;

  /** Normalized impact level ('high' | 'medium' | 'low' | 'holiday') */
  impact: ImpactLevel;

  /** Raw non-standard impact ('none') when the backend sent one, if any */
  rawImpact?: string;

  /** Reported actual figure (when already released) */
  actual?: string;

  /** Consensus forecast figure */
  forecast?: string;

  /** Previous period's figure */
  previous?: string;

  /** True when the event is an all-day event (`all_day`) or a holiday */
  isAllDay?: boolean;

  /** ISO date string for proper date grouping */
  date?: string;

  /** Raw event timestamp in Unix milliseconds (UTC), when known */
  eventTimeMs?: number;

  /** Backend row id from the calendar payload, when present */
  backendId?: number;

  /** Reference period for the figure (e.g. 'Aug'), when supplied */
  period?: string;

  /** Source/publisher of the figure (e.g. 'BLS'), when supplied */
  source?: string;

  /** Numeric actual figure, or null when the backend explicitly sent null */
  actualNum?: number | null;

  /** Numeric forecast figure, or null when the backend explicitly sent null */
  forecastNum?: number | null;

  /** Numeric previous figure, or null when the backend explicitly sent null */
  previousNum?: number | null;

  /** Actual vs forecast direction, or null when explicitly sent null */
  surpriseDirection?: SurpriseDirection | null;
}

// ── Calendar request error ──────────────────────────────────────────
// Category of a failed calendar request
export type EconomicCalendarErrorKind = 'unavailable' | 'invalid_window' | 'failed';

// Error thrown by the calendar loader, carrying its kind and HTTP status
export class EconomicCalendarError extends Error {
  readonly kind: EconomicCalendarErrorKind;
  readonly status?: number;

  constructor(kind: EconomicCalendarErrorKind, status?: number, message?: string) {
    super(message ?? defaultCalendarErrorMessage(kind));
    this.name = 'EconomicCalendarError';
    this.kind = kind;
    this.status = status;
    Object.setPrototypeOf(this, EconomicCalendarError.prototype);
  }
}

// Default human-readable message for each error kind
function defaultCalendarErrorMessage(kind: EconomicCalendarErrorKind): string {
  if (kind === 'unavailable') return 'Economic calendar is not available';
  if (kind === 'invalid_window') return 'Invalid calendar window';
  return 'Economic calendar request failed';
}

// ── Endpoint context and fetch options ──────────────────────────────
// Resolved transport context for calendar calls. `mode` records whether
// the request rides the authenticated session or the public guest broker,
// `scopeKey` prefixes every cache key for that context, and
// `apiRootBaseUrl` is the broker service root (no `/api/vN` suffix).
export interface CalendarEndpointContext {
  mode: 'authenticated' | 'public';
  scopeKey: string;
  apiRootBaseUrl: string;
  brokerId?: string;
}

// Options accepted by the calendar fetch functions
export interface FetchEconomicCalendarOptions {
  forceRefresh?: boolean;
  fromMs?: number;
  toMs?: number;
  /** When true, omit client `from`/`to` params and let the backend default window apply */
  useDefaultWindow?: boolean;
  currency?: string;
  country?: string;
  impact?: ImpactLevel | 'HIGH' | 'MEDIUM' | 'LOW' | 'HOLIDAY';
  range?: 'calendar' | 'today' | 'week';
  signal?: AbortSignal;
}

// ── Currency → Country mapping ──────────────────────────────────────
// Lookup table mapping currency codes from the feed to human-readable country names
const CURRENCY_TO_COUNTRY: Record<string, string> = {
  USD: 'United States',
  EUR: 'Eurozone',
  GBP: 'United Kingdom',
  JPY: 'Japan',
  AUD: 'Australia',
  CAD: 'Canada',
  CHF: 'Switzerland',
  NZD: 'New Zealand',
  CNY: 'China',
  HKD: 'Hong Kong',
  SGD: 'Singapore',
  SEK: 'Sweden',
  NOK: 'Norway',
  MXN: 'Mexico',
  ZAR: 'South Africa',
  INR: 'India',
  KRW: 'South Korea',
  BRL: 'Brazil',
  TRY: 'Turkey',
  ALL: 'Global',
  All: 'Global',
};

// Lookup table mapping 2-letter ISO country codes (such as FRED's `US`) to display names
const ISO_COUNTRY_CODE_TO_NAME: Record<string, string> = {
  US: 'United States',
  EU: 'Eurozone',
  EZ: 'Eurozone',
  GB: 'United Kingdom',
  UK: 'United Kingdom',
  JP: 'Japan',
  AU: 'Australia',
  CA: 'Canada',
  CH: 'Switzerland',
  NZ: 'New Zealand',
  CN: 'China',
  DE: 'Germany',
  FR: 'France',
  HK: 'Hong Kong',
  SG: 'Singapore',
  SE: 'Sweden',
  NO: 'Norway',
  MX: 'Mexico',
  ZA: 'South Africa',
  IN: 'India',
  KR: 'South Korea',
  BR: 'Brazil',
  TR: 'Turkey',
  GL: 'Global',
};

// ── Impact string → typed level ─────────────────────────────────────
// Normalizes raw impact strings from the feed into typed `ImpactLevel`
// values. 'none', '' and nullish values map cleanly to 'low' (the first
// two also record `rawImpact: 'none'`); unknown non-empty strings are
// rejected by returning null.
function parseImpact(raw: unknown): { impact: ImpactLevel; rawImpact?: string } | null {
  if (raw === null || raw === undefined) {
    return { impact: 'low' };
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'high') return { impact: 'high' };
  if (lower === 'medium') return { impact: 'medium' };
  if (lower === 'low') return { impact: 'low' };
  if (lower === 'holiday') return { impact: 'holiday' };
  if (lower === 'none' || lower === 'non-economic' || lower === 'no impact' || trimmed === '') {
    return { impact: 'low', rawImpact: 'none' };
  }
  return null;
}

// ── Root URL normalization ──────────────────────────────────────────
// Strips trailing slashes and any trailing `/api/v1` or `/api/v2` suffix so
// calendar paths resolve cleanly against the broker API root URL.
export function resolveCalendarApiRootBaseUrl(rawUrl?: string | null): string | null {
  if (typeof rawUrl !== 'string') return null;
  const normalized = rawUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v[12]$/i, '');
  return normalized ? normalized : null;
}

// ── Active endpoint resolution ──────────────────────────────────────
// Resolves the calendar endpoint context from the live authenticated
// broker session first, then the public guest broker context. Returns
// null when neither context is available (callers must fail explicitly
// instead of falling back to any hardcoded address).
export function resolveActiveCalendarEndpointContext(): CalendarEndpointContext | null {
  if (typeof captureActiveBrokerSession === 'function') {
    try {
      const capture = captureActiveBrokerSession();
      const session = capture?.session;
      const sessionApiBase = session?.apiBase;
      if (typeof sessionApiBase === 'string' && sessionApiBase) {
        const apiRootBaseUrl = resolveCalendarApiRootBaseUrl(sessionApiBase);
        if (apiRootBaseUrl) {
          const brokerId = session.brokerId || undefined;
          const namespace =
            typeof session.cacheNamespace === 'string' && session.cacheNamespace
              ? session.cacheNamespace
              : brokerId || apiRootBaseUrl;
          return {
            mode: 'authenticated',
            scopeKey: `auth:${namespace}`,
            apiRootBaseUrl,
            brokerId,
          };
        }
      }
    } catch {
      // Fall through to the guest context below.
    }
  }

  if (typeof getPublicBrokerContext === 'function') {
    try {
      const pub = getPublicBrokerContext();
      if (pub && typeof pub.apiBase === 'string' && pub.apiBase) {
        const apiRootBaseUrl = resolveCalendarApiRootBaseUrl(pub.apiBase);
        if (apiRootBaseUrl) {
          const brokerId = pub.feedBrokerId || pub.brokerId || undefined;
          const namespace =
            typeof pub.cacheNamespace === 'string' && pub.cacheNamespace
              ? pub.cacheNamespace
              : brokerId || apiRootBaseUrl;
          return {
            mode: 'public',
            scopeKey: `public:${namespace}`,
            apiRootBaseUrl,
            brokerId,
          };
        }
      }
    } catch {
      // No usable guest context either; the caller fails explicitly.
    }
  }

  return null;
}

// ── Request URL construction ────────────────────────────────────────
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CALENDAR_WINDOW_MS = 366 * DAY_MS;

// UTC day-aligned window covering this week (Monday through Sunday), extended
// through tomorrow when tomorrow falls outside this week (e.g. on Sunday).
function resolveDefaultCalendarWindow(now: Date): { fromMs: number; toMs: number } {
  const utcDayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const mondayOffsetDays = (now.getUTCDay() + 6) % 7;
  const mondayMs = utcDayStartMs - mondayOffsetDays * DAY_MS;
  const sundayEndMs = mondayMs + 7 * DAY_MS - 1;
  const tomorrowEndMs = utcDayStartMs + 2 * DAY_MS - 1;
  return {
    fromMs: mondayMs,
    toMs: Math.max(sundayEndMs, tomorrowEndMs),
  };
}

// Builds the v1-relative calendar endpoint path for the requested range.
// The default calendar route carries a UTC day-aligned `from`/`to` window
// (unless `useDefaultWindow` is set, or custom bounds replace it), plus
// optional trimmed `currency` / `country` / `impact` filters.
export function buildCalendarEndpointPath(options?: FetchEconomicCalendarOptions): string {
  const range = options?.range ?? 'calendar';
  if (range === 'today') {
    return '/calendar/today';
  }
  if (range === 'week') {
    return '/calendar/week';
  }

  const params: string[] = [];

  if (options?.useDefaultWindow !== true) {
    if (options?.fromMs !== undefined && options?.toMs !== undefined) {
      if (
        !Number.isFinite(options.fromMs) ||
        options.fromMs < 0 ||
        !Number.isFinite(options.toMs) ||
        options.toMs < 0
      ) {
        throw new EconomicCalendarError('invalid_window', undefined, 'Invalid calendar window');
      }
      if (options.fromMs > options.toMs) {
        throw new EconomicCalendarError('invalid_window', undefined, 'Invalid calendar window');
      }
    }
    const defaults = resolveDefaultCalendarWindow(new Date());
    let fromMs = defaults.fromMs;
    let toMs = defaults.toMs;

    if (options?.fromMs !== undefined) {
      if (!Number.isFinite(options.fromMs) || options.fromMs < 0) {
        throw new EconomicCalendarError('invalid_window', undefined, 'Invalid calendar window');
      }
      fromMs = Math.floor(options.fromMs / DAY_MS) * DAY_MS;
    }
    if (options?.toMs !== undefined) {
      if (!Number.isFinite(options.toMs) || options.toMs < 0) {
        throw new EconomicCalendarError('invalid_window', undefined, 'Invalid calendar window');
      }
      toMs = Math.floor(options.toMs / DAY_MS) * DAY_MS + DAY_MS - 1;
    }
    if (fromMs > toMs || toMs - fromMs > MAX_CALENDAR_WINDOW_MS) {
      throw new EconomicCalendarError('invalid_window', undefined, 'Invalid calendar window');
    }
    params.push(`from=${fromMs}`, `to=${toMs}`);
  }

  const currency =
    typeof options?.currency === 'string' ? options.currency.trim().toUpperCase() : '';
  if (currency && currency !== 'ALL') {
    params.push(`currency=${encodeURIComponent(currency)}`);
  }

  const country = typeof options?.country === 'string' ? options.country.trim() : '';
  if (country && country.toLowerCase() !== 'all') {
    params.push(`country=${encodeURIComponent(country)}`);
  }

  const impact =
    typeof options?.impact === 'string' ? options.impact.trim().toUpperCase() : '';
  if (impact) {
    params.push(`impact=${encodeURIComponent(impact)}`);
  }

  return params.length > 0 ? `/calendar?${params.join('&')}` : '/calendar';
}

// Absolute convenience URL for the calendar route against a broker root.
export function buildCalendarRequestUrl(
  apiRootBaseUrl: string,
  options?: FetchEconomicCalendarOptions,
): string {
  const root = resolveCalendarApiRootBaseUrl(apiRootBaseUrl);
  if (!root) {
    throw new EconomicCalendarError('unavailable', undefined, 'Economic calendar is not available');
  }
  return `${root}/api/v1${buildCalendarEndpointPath(options)}`;
}

// Clamps a requested history limit to an integer in [1, 100] (default 20).
function clampHistoryLimit(limit: number): number {
  const floored = Math.floor(limit);
  if (!Number.isFinite(floored)) return 20;
  return Math.min(100, Math.max(1, floored));
}

// Builds the v1-relative history endpoint path for one backend event id.
export function buildCalendarHistoryEndpointPath(eventId: number | string, limit = 20): string {
  let eventIdText: string;
  if (typeof eventId === 'number') {
    if (!Number.isFinite(eventId) || eventId <= 0) {
      throw new EconomicCalendarError('failed', undefined, 'Invalid event id');
    }
    eventIdText = String(eventId);
  } else if (typeof eventId === 'string') {
    eventIdText = eventId.trim();
    if (!eventIdText) {
      throw new EconomicCalendarError('failed', undefined, 'Invalid event id');
    }
  } else {
    throw new EconomicCalendarError('failed', undefined, 'Invalid event id');
  }
  const clampedLimit = clampHistoryLimit(limit);
  return '/calendar/' + encodeURIComponent(eventIdText) + '/history?limit=' + clampedLimit;
}

// ── Payload normalization ───────────────────────────────────────────
// Optional figure fields are strings on the wire; "" (or whitespace) means absent.
function normalizeOptionalFigure(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed !== '' ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

// Optional trimmed text field (period/source); empty means absent.
function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed !== '' ? trimmed : undefined;
}

// Optional numeric figure: finite number, null when explicitly null, else undefined.
function normalizeOptionalNumber(value: unknown): number | null | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value === null) return null;
  return undefined;
}

// Optional surprise direction: known value, null when explicitly null, else undefined.
function normalizeSurpriseDirection(value: unknown): SurpriseDirection | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === 'higher' || lower === 'lower' || lower === 'equal') return lower;
  return undefined;
}

// Backend row id when the payload carries a numeric id.
function normalizeBackendId(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

// Whether a value looks like a known 3-letter currency code.
function isKnownCurrencyCode(value: string): boolean {
  return (
    /^[A-Za-z]{3}$/.test(value) &&
    Object.prototype.hasOwnProperty.call(CURRENCY_TO_COUNTRY, value.toUpperCase())
  );
}

// Converts a numeric timestamp to milliseconds (seconds below 1e12 scale up).
function numericTimestampToMs(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
}

// Resolves an event timestamp (ms) from numeric or ISO date fields on a row.
function resolveRowTimestampMs(row: Record<string, unknown>): number | null {
  const candidates: unknown[] = [
    row.event_time,
    row.eventTimeMs,
    row.event_at,
    row.eventAt,
    row.date,
    row.datetime,
    row.time,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'number') {
      const ms = numericTimestampToMs(candidate);
      if (ms !== null) return ms;
      continue;
    }
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      const trimmed = candidate.trim();
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const ms = numericTimestampToMs(Number(trimmed));
        if (ms !== null) return ms;
        continue;
      }
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

// Normalizes a backend calendar payload into UI events. Accepts the
// `{ items: [...] }` calendar shape, the `{ history: [...] }` /
// `{ events: [...] }` history shapes, and bare legacy arrays. Malformed
// payloads and rows are rejected with
// `EconomicCalendarError('failed', undefined, 'Invalid calendar response')`.
export function normalizeEconomicCalendarPayload(payload: unknown): EconomicEvent[] {
  let rawItems: unknown[] | null = null;
  if (Array.isArray(payload)) {
    rawItems = payload;
  } else if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const key of ['items', 'history', 'events', 'data'] as const) {
      const candidate = record[key];
      if (Array.isArray(candidate)) {
        rawItems = candidate as unknown[];
        break;
      }
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        const nested = (candidate as Record<string, unknown>).items;
        if (Array.isArray(nested)) {
          rawItems = nested as unknown[];
          break;
        }
      }
    }
  }
  if (!rawItems) {
    throw new EconomicCalendarError('failed', undefined, 'Invalid calendar response');
  }

  const seenKeys = new Map<string, number>();
  const events: EconomicEvent[] = [];

  for (const rawRow of rawItems) {
    if (!rawRow || typeof rawRow !== 'object') {
      throw new EconomicCalendarError('failed', undefined, 'Invalid calendar response');
    }
    const row = rawRow as Record<string, unknown>;

    const title = typeof row.title === 'string' ? row.title : '';
    if (!title.trim()) {
      throw new EconomicCalendarError('failed', undefined, 'Invalid calendar response');
    }

    // Currency: from `currency`, falling back to a legacy 3-letter code
    // carried in `country`. Country: the explicit non-code `country`
    // value when present, otherwise mapped from the currency. At least
    // one of the two must be non-empty (country-only holidays are valid).
    const currencyRaw = typeof row.currency === 'string' ? row.currency.trim() : '';
    const countryRaw = typeof row.country === 'string' ? row.country.trim() : '';
    let currency = '';
    if (currencyRaw !== '') {
      currency = /^[A-Za-z]{3}$/.test(currencyRaw) ? currencyRaw.toUpperCase() : currencyRaw;
    } else if (countryRaw !== '' && isKnownCurrencyCode(countryRaw)) {
      currency = countryRaw.toUpperCase();
    }
    let country = '';
    if (countryRaw !== '' && !isKnownCurrencyCode(countryRaw)) {
      const isoMapped =
        /^[A-Za-z]{2}$/.test(countryRaw)
          ? ISO_COUNTRY_CODE_TO_NAME[countryRaw.toUpperCase()]
          : undefined;
      country = isoMapped || countryRaw;
    } else {
      country =
        CURRENCY_TO_COUNTRY[currency] || CURRENCY_TO_COUNTRY[currency.toUpperCase()] || currency || '';
    }
    if (!currency && !country) {
      throw new EconomicCalendarError('failed', undefined, 'Invalid calendar response');
    }

    const parsedImpact = parseImpact(row.impact);
    if (!parsedImpact) {
      throw new EconomicCalendarError('failed', undefined, 'Invalid calendar response');
    }
    const impact = parsedImpact.impact;

    const timestampMs = resolveRowTimestampMs(row);
    if (timestampMs === null) {
      throw new EconomicCalendarError('failed', undefined, 'Invalid calendar response');
    }

    const dateObj = new Date(timestampMs);
    const hours = dateObj.getUTCHours().toString().padStart(2, '0');
    const mins = dateObj.getUTCMinutes().toString().padStart(2, '0');
    const isAllDay = row.all_day === true || impact === 'holiday';

    // Deterministic identity from currency/country + timestamp + title
    // (survives feed insertions/reorders; duplicates get a `#n` suffix).
    const baseKey = `ec-${currency || country}-${timestampMs}-${title.trim().toLowerCase()}`;
    const dupCount = seenKeys.get(baseKey) ?? 0;
    seenKeys.set(baseKey, dupCount + 1);
    const stableId = dupCount === 0 ? baseKey : `${baseKey}#${dupCount}`;

    const dateString =
      typeof row.date === 'string' && row.date.trim() !== ''
        ? row.date.trim()
        : typeof row.event_at === 'string' && row.event_at.trim() !== ''
          ? row.event_at.trim()
          : dateObj.toISOString();

    events.push({
      id: stableId,
      time: isAllDay ? '' : `${hours}:${mins}`,
      currency,
      country,
      countryFlag: '',
      title,
      impact,
      rawImpact: parsedImpact.rawImpact,
      actual: normalizeOptionalFigure(row.actual),
      forecast: normalizeOptionalFigure(row.forecast),
      previous: normalizeOptionalFigure(row.previous),
      isAllDay,
      date: dateString,
      eventTimeMs: timestampMs,
      backendId: normalizeBackendId(row.id),
      period: normalizeOptionalText(row.period),
      source: normalizeOptionalText(row.source),
      actualNum: normalizeOptionalNumber(row.actual_num),
      forecastNum: normalizeOptionalNumber(row.forecast_num),
      previousNum: normalizeOptionalNumber(row.previous_num),
      surpriseDirection: normalizeSurpriseDirection(row.surprise_direction),
    });
  }

  return events;
}

// ── In-memory cache ─────────────────────────────────────────────────
// Cached array of normalized economic events (the default screen seed)
let _cachedEvents: EconomicEvent[] | null = null;

// Epoch milliseconds when `_cachedEvents` was last updated
let _cacheTimestamp = 0;

// Cache scope key (`{scopeKey}|{apiRoot}|{v1Endpoint}`) of the seed cache
let _cachedScopeKey: string | null = null;

// One shared in-flight request plus its caller count for safe aborts
interface PendingCalendarRequest {
  promise: Promise<EconomicEvent[]>;
  controller: AbortController;
  activeCallers: number;
}

// In-flight requests keyed by cache scope key (single-flight deduplication)
const _pendingByKey = new Map<string, PendingCalendarRequest>();

// Separate small TTL cache for custom, today, week, and filtered requests
// so they never overwrite the default weekly screen seed cache above.
interface ScopedCacheEntry {
  events: EconomicEvent[];
  timestamp: number;
}

const _scopedCache = new Map<string, ScopedCacheEntry>();
const SCOPED_CACHE_MAX_ENTRIES = 8;

// Per-event history TTL cache (keyed by scope + event + limit)
const _historyCache = new Map<string, ScopedCacheEntry>();
const HISTORY_CACHE_MAX_ENTRIES = 24;

// Stores one scoped cache entry, keeping only the newest few entries.
function setScopedCacheEntry(
  cache: Map<string, ScopedCacheEntry>,
  maxEntries: number,
  key: string,
  events: EconomicEvent[],
): void {
  cache.delete(key);
  cache.set(key, { events, timestamp: Date.now() });
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

// True only for the default calendar request used to seed the screen.
function isDefaultCalendarRequest(options?: FetchEconomicCalendarOptions): boolean {
  if (options?.range && options.range !== 'calendar') return false;
  if (options?.fromMs !== undefined || options?.toMs !== undefined) return false;
  if (options?.useDefaultWindow === true) return false;
  if (typeof options?.currency === 'string') {
    const currency = options.currency.trim().toUpperCase();
    if (currency && currency !== 'ALL') return false;
  }
  if (typeof options?.country === 'string') {
    const country = options.country.trim();
    if (country && country.toLowerCase() !== 'all') return false;
  }
  if (typeof options?.impact === 'string') {
    if (options.impact.trim() !== '') return false;
  }
  return true;
}

// Bumped on cache clear so a pre-clear in-flight request never repopulates
// the cache when it eventually resolves.
let _cacheGeneration = 0;

// Monotonic request sequence; the latest sequence per scope key owns the cache.
let _requestSeq = 0;
const _latestSeqByKey = new Map<string, number>();

// Cache time-to-live: 5 minutes (aligned with EconomicCalendarScreen 5-min foreground poll)
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// HTTP statuses that mean the calendar service is unavailable
const UNAVAILABLE_STATUSES = new Set([404, 502, 503]);

// Wraps a raw loader failure as a failed calendar error, preserving the
// original message (aborts keep a recognizable aborted message too).
function mapCalendarLoadError(
  error: unknown,
  status: number | undefined,
  callerSignal?: AbortSignal,
): EconomicCalendarError {
  if (error instanceof EconomicCalendarError) return error;
  // Duck-type the message: errors from another realm (e.g. test sandboxes)
  // are not `instanceof Error` in this realm but still carry a message.
  const rawMessage =
    error && typeof error === 'object' ? (error as { message?: unknown }).message : undefined;
  const message =
    typeof rawMessage === 'string' && rawMessage
      ? rawMessage
      : typeof error === 'string' && error
        ? error
        : 'Economic calendar request failed';
  const wrapped = new EconomicCalendarError('failed', status, message);
  const errorName =
    error && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;
  if (callerSignal?.aborted || errorName === 'AbortError') {
    wrapped.name = 'AbortError';
  }
  return wrapped;
}

// Caller-abort error used when a caller's signal is already aborted.
function createCallerAbortError(): EconomicCalendarError {
  const error = new EconomicCalendarError('failed', undefined, 'The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

// Fetches, validates, and normalizes one calendar response (no caching here;
// the caller owns cache population, generation, and sequence checks). The
// outer timeout timer protects both the fetch and response body parsing.
async function loadCalendarEndpoint(
  context: CalendarEndpointContext,
  v1Endpoint: string,
  callerSignal?: AbortSignal,
): Promise<EconomicEvent[]> {
  const timeoutMs = typeof getAdaptiveTimeoutMs === 'function' ? getAdaptiveTimeoutMs(15_000) : 15_000;
  const controller = new AbortController();
  const onCallerAbort = () => {
    try {
      controller.abort();
    } catch {
      // Ignore abort listener errors from an already-settled controller.
    }
  };
  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
    } else if (typeof callerSignal.addEventListener === 'function') {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timeoutId = setTimeout(() => {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors from an already-settled controller.
    }
  }, timeoutMs);

  let responseStatus: number | undefined;
  try {
    let response: Response;
    try {
      if (context.mode === 'authenticated') {
        if (typeof apiClient !== 'function') {
          throw new EconomicCalendarError(
            'unavailable',
            undefined,
            'No active broker session or public broker available.',
          );
        }
        response = await apiClient(v1Endpoint, {
          apiVersion: 'v1',
          skipAuth: true,
          timeoutMs,
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
      } else {
        if (typeof publicBrokerFetch !== 'function') {
          throw new EconomicCalendarError(
            'unavailable',
            undefined,
            'No active broker session or public broker available.',
          );
        }
        response = await publicBrokerFetch(`/api/v1${v1Endpoint}`, controller.signal);
      }
    } catch (error) {
      throw mapCalendarLoadError(error, undefined, callerSignal);
    }
    responseStatus = typeof response.status === 'number' ? response.status : undefined;

    if (!response.ok) {
      const status = response.status;
      let message = `HTTP ${status}`;
      try {
        if (typeof response.json === 'function') {
          const body = await response.json();
          if (body && typeof body === 'object') {
            const errorText = (body as { error?: unknown }).error;
            const messageText = (body as { message?: unknown }).message;
            if (typeof errorText === 'string' && errorText) message = errorText;
            else if (typeof messageText === 'string' && messageText) message = messageText;
          }
        }
      } catch {
        // Keep the HTTP status message when the error body cannot be read.
      }
      if (status === 400) {
        throw new EconomicCalendarError('invalid_window', status, message);
      }
      if (UNAVAILABLE_STATUSES.has(status)) {
        throw new EconomicCalendarError('unavailable', status, message);
      }
      throw new EconomicCalendarError('failed', status, message);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw mapCalendarLoadError(error, responseStatus, callerSignal);
    }

    // Throws EconomicCalendarError('failed', ...) on malformed payloads.
    return normalizeEconomicCalendarPayload(payload);
  } finally {
    // Cover fetch rejection and body parsing too, not only response headers.
    clearTimeout(timeoutId);
    if (callerSignal && typeof callerSignal.removeEventListener === 'function') {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

// Tracks one caller on a shared request. A caller abort only rejects that
// caller; the shared fetch is aborted only when no callers remain.
function trackSharedCaller(
  entry: PendingCalendarRequest,
  signal?: AbortSignal,
): Promise<EconomicEvent[]> {
  entry.activeCallers += 1;
  if (!signal) {
    return entry.promise.then(
      (events) => {
        entry.activeCallers -= 1;
        return events;
      },
      (error) => {
        entry.activeCallers -= 1;
        throw error;
      },
    );
  }
  if (signal.aborted) {
    entry.activeCallers -= 1;
    if (entry.activeCallers <= 0) {
      try {
        entry.controller.abort();
      } catch {
        // Ignore abort errors from an already-settled controller.
      }
    }
    return Promise.reject(createCallerAbortError());
  }
  if (typeof signal.addEventListener !== 'function') {
    return entry.promise.then(
      (events) => {
        entry.activeCallers -= 1;
        return events;
      },
      (error) => {
        entry.activeCallers -= 1;
        throw error;
      },
    );
  }
  return new Promise<EconomicEvent[]>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      entry.activeCallers -= 1;
      if (entry.activeCallers <= 0) {
        try {
          entry.controller.abort();
        } catch {
          // Ignore abort errors from an already-settled controller.
        }
      }
      reject(createCallerAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    entry.promise.then(
      (events) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        entry.activeCallers -= 1;
        resolve(events);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        entry.activeCallers -= 1;
        reject(error);
      },
    );
  });
}

// Resolves the live endpoint context or throws the explicit unavailable error.
function requireCalendarEndpointContext(): CalendarEndpointContext {
  const context = resolveActiveCalendarEndpointContext();
  if (!context || !context.apiRootBaseUrl) {
    throw new EconomicCalendarError(
      'unavailable',
      undefined,
      'No active broker session or public broker available.',
    );
  }
  return context;
}

// Shared fetch core: endpoint/scope resolution, TTL cache, single-flight
// deduplication, and generation/sequence-guarded cache population.
async function fetchCalendarEvents(
  options?: FetchEconomicCalendarOptions,
): Promise<EconomicEvent[]> {
  if (options?.signal?.aborted) {
    throw createCallerAbortError();
  }

  const context = requireCalendarEndpointContext();
  const v1Endpoint = buildCalendarEndpointPath(options);
  const cacheScopeKey = `${context.scopeKey}|${context.apiRootBaseUrl}|${v1Endpoint}`;
  const forceRefresh = options?.forceRefresh === true;
  const isDefaultRequest = isDefaultCalendarRequest(options);

  // Return cache if it belongs to this endpoint scope, is non-empty, and is
  // still fresh. Never pin an empty `[]` result for 5 minutes: an early fetch
  // during a Binary TCP broker switch or before backend ingestion can return
  // `[]`, and reopening the screen should re-check the live broker.
  if (!forceRefresh) {
    if (isDefaultRequest) {
      if (
        _cachedEvents &&
        _cachedEvents.length > 0 &&
        _cachedScopeKey === cacheScopeKey &&
        Date.now() - _cacheTimestamp < CACHE_TTL
      ) {
        return _cachedEvents;
      }
    } else {
      const scopedEntry = _scopedCache.get(cacheScopeKey);
      if (scopedEntry && scopedEntry.events.length > 0 && Date.now() - scopedEntry.timestamp < CACHE_TTL) {
        return scopedEntry.events;
      }
    }
  }

  // Share one in-flight request (and its parsed result) between concurrent
  // non-forced callers for the same scope.
  if (!forceRefresh) {
    const existingPending = _pendingByKey.get(cacheScopeKey);
    if (existingPending) {
      return trackSharedCaller(existingPending, options?.signal);
    }
  }

  const seq = ++_requestSeq;
  _latestSeqByKey.set(cacheScopeKey, seq);
  const generationAtStart = _cacheGeneration;
  const controller = new AbortController();
  const entry: PendingCalendarRequest = {
    promise: loadCalendarEndpoint(context, v1Endpoint, controller.signal),
    controller,
    activeCallers: 0,
  };
  _pendingByKey.set(cacheScopeKey, entry);
  // Populate the right cache from the shared promise itself, so it still
  // happens when the first caller aborts but another caller remains.
  entry.promise.then(
    (events) => {
      if (generationAtStart === _cacheGeneration && _latestSeqByKey.get(cacheScopeKey) === seq) {
        if (isDefaultRequest) {
          _cachedEvents = events;
          _cacheTimestamp = Date.now();
          _cachedScopeKey = cacheScopeKey;
        } else {
          setScopedCacheEntry(_scopedCache, SCOPED_CACHE_MAX_ENTRIES, cacheScopeKey, events);
        }
      }
      if (_pendingByKey.get(cacheScopeKey) === entry) {
        _pendingByKey.delete(cacheScopeKey);
      }
    },
    () => {
      if (_pendingByKey.get(cacheScopeKey) === entry) {
        _pendingByKey.delete(cacheScopeKey);
      }
    },
  );
  return trackSharedCaller(entry, options?.signal);
}

/**
 * Fetches real economic calendar data from the backend calendar API.
 * Rejects on failure so callers can disclose unavailable or stale data.
 * Implements in-memory caching to avoid rate limits; pass `{ forceRefresh: true }`
 * on user pull-to-refresh to bypass the TTL cache.
 */
export async function fetchEconomicCalendarData(
  options?: FetchEconomicCalendarOptions,
): Promise<EconomicEvent[]> {
  return fetchCalendarEvents(options);
}

/** Fetches today's events from `GET /api/v1/calendar/today`. */
export function fetchTodayEconomicCalendarData(
  options?: Omit<FetchEconomicCalendarOptions, 'range'>,
): Promise<EconomicEvent[]> {
  return fetchCalendarEvents({ ...options, range: 'today' });
}

/** Fetches this week's events from `GET /api/v1/calendar/week`. */
export function fetchWeekEconomicCalendarData(
  options?: Omit<FetchEconomicCalendarOptions, 'range'>,
): Promise<EconomicEvent[]> {
  return fetchCalendarEvents({ ...options, range: 'week' });
}

/** Options accepted by {@link fetchEconomicEventHistory}. */
export interface FetchEconomicEventHistoryOptions {
  limit?: number;
  signal?: AbortSignal;
}

/**
 * Fetches prior occurrences of one backend calendar event from
 * `GET /api/v1/calendar/{event_id}/history?limit=20` through the same
 * authenticated / public dual transport, with a per-(scope, event, limit)
 * TTL cache.
 */
export async function fetchEconomicEventHistory(
  eventId: number | string,
  options?: FetchEconomicEventHistoryOptions,
): Promise<EconomicEvent[]> {
  if (options?.signal?.aborted) {
    throw createCallerAbortError();
  }

  const v1Endpoint = buildCalendarHistoryEndpointPath(eventId, options?.limit ?? 20);
  const context = requireCalendarEndpointContext();
  const cacheScopeKey = `${context.scopeKey}|${context.apiRootBaseUrl}|${v1Endpoint}`;

  const cachedEntry = _historyCache.get(cacheScopeKey);
  if (cachedEntry && Date.now() - cachedEntry.timestamp < CACHE_TTL) {
    return cachedEntry.events;
  }

  const existingPending = _pendingByKey.get(cacheScopeKey);
  if (existingPending) {
    return trackSharedCaller(existingPending, options?.signal);
  }

  const seq = ++_requestSeq;
  _latestSeqByKey.set(cacheScopeKey, seq);
  const generationAtStart = _cacheGeneration;
  const controller = new AbortController();
  const entry: PendingCalendarRequest = {
    promise: loadCalendarEndpoint(context, v1Endpoint, controller.signal),
    controller,
    activeCallers: 0,
  };
  _pendingByKey.set(cacheScopeKey, entry);
  entry.promise.then(
    (events) => {
      if (generationAtStart === _cacheGeneration && _latestSeqByKey.get(cacheScopeKey) === seq) {
        setScopedCacheEntry(_historyCache, HISTORY_CACHE_MAX_ENTRIES, cacheScopeKey, events);
      }
      if (_pendingByKey.get(cacheScopeKey) === entry) {
        _pendingByKey.delete(cacheScopeKey);
      }
    },
    () => {
      if (_pendingByKey.get(cacheScopeKey) === entry) {
        _pendingByKey.delete(cacheScopeKey);
      }
    },
  );
  return trackSharedCaller(entry, options?.signal);
}

/** Only previously verified events for the current endpoint scope may seed the screen. */
export function getInitialEconomicCalendarData(): EconomicEvent[] {
  if (!_cachedEvents || !_cachedScopeKey) return [];
  const context = resolveActiveCalendarEndpointContext();
  if (!context) return [];
  if (!_cachedScopeKey.startsWith(`${context.scopeKey}|`)) return [];
  return _cachedEvents;
}

// Returns the epoch timestamp (ms) when the calendar cache was last populated, or null if empty
export function getEconomicCalendarCacheTime(): number | null {
  if (!_cacheTimestamp || !_cachedScopeKey) return null;
  const context = resolveActiveCalendarEndpointContext();
  if (!context) return null;
  if (!_cachedScopeKey.startsWith(`${context.scopeKey}|`)) return null;
  return _cacheTimestamp;
}

/** Releases cached economic calendar rows on session teardown or memory warnings. */
export function clearEconomicCalendarCache(): void {
  _cachedEvents = null;
  _cacheTimestamp = 0;
  _cachedScopeKey = null;
  _scopedCache.clear();
  _historyCache.clear();
  _pendingByKey.clear();
  _latestSeqByKey.clear();
  _cacheGeneration += 1;
}

// ── Automatic stale-cache clearing on broker switch / logout ────────
// Subscribed at module initialization: any authenticated session
// transition/activation or public broker change clears every calendar
// cache and bumps the generation so pre-switch in-flight requests can
// never repopulate the caches.
try {
  if (typeof subscribeActiveBrokerSession === 'function') {
    subscribeActiveBrokerSession((event) => {
      if (event.type === 'transition' || event.type === 'activated') clearEconomicCalendarCache();
    });
  }
} catch {
  // Subscription is best-effort; scope-key checks still guard every read.
}
try {
  if (typeof subscribePublicBrokerContext === 'function') {
    subscribePublicBrokerContext(() => {
      clearEconomicCalendarCache();
    });
  }
} catch {
  // Subscription is best-effort; scope-key checks still guard every read.
}
try {
  if (typeof subscribeTcpBrokerSwitch === 'function') {
    subscribeTcpBrokerSwitch(() => {
      clearEconomicCalendarCache();
    });
  }
} catch {
  // Subscription is best-effort; scope-key checks still guard every read.
}
try {
  if (typeof registerMemoryPressureListener === 'function') {
    registerMemoryPressureListener((reason) => {
      if (
        !_cachedEvents &&
        _scopedCache.size === 0 &&
        _historyCache.size === 0 &&
        _pendingByKey.size === 0
      ) {
        return;
      }
      if (
        reason === 'memoryWarning' ||
        reason === 'manual' ||
        (reason === 'background' && shouldConserveDeviceMemory())
      ) {
        clearEconomicCalendarCache();
      }
    });
  }
} catch {
  // Memory pressure listener registration is best-effort.
}
