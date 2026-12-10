// ============================================================================
// FILE: src/api/economicCalendar.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module fetches, validates, normalizes, and caches the weekly macroeconomic
// calendar feed (`https://nfs.faireconomy.media/ff_calendar_thisweek.json`) with
// a 10-minute in-memory TTL and single-flight request deduplication.
//
// HOW THIS WORKS IN THE UI:
//   - Economic Calendar Screen (`src/features/calendar/EconomicCalendarScreen`):
//     1. Uses `getInitialEconomicCalendarData` and `getEconomicCalendarCacheTime`
//        to immediately render previously verified calendar events on screen open.
//     2. Calls `fetchEconomicCalendarData` to load/refresh this week's economic
//        releases (showing event time in UTC, currency, country, impact badge
//        ['high' | 'medium' | 'low' | 'holiday'], actual, forecast, and previous
//        values).
// ============================================================================

// Import latency-instrumented fetch wrapper and adaptive network timeout helper
import { timedFetch } from '../utils/apiLatency';
import { getAdaptiveTimeoutMs } from '../utils/networkQuality';

// Severity/impact classification for an economic calendar event
export type ImpactLevel = 'high' | 'medium' | 'low' | 'holiday';

// Normalized economic calendar event displayed in the Economic Calendar UI
export interface EconomicEvent {
  // Unique deterministic event ID (`ec-{index}-{timestamp}`)
  id: string;

  // Formatted UTC time string (`HH:mm`), or empty string for all-day holidays
  time: string;

  // Currency code affected by the event (e.g., 'USD', 'EUR', 'GBP', 'JPY')
  currency: string;

  // Human-readable country or region name mapped from `currency`
  country: string;

  // Optional country flag emoji/icon identifier
  countryFlag: string;

  // Name of the economic indicator or holiday (e.g., 'Non-Farm Employment Change')
  title: string;

  // Normalized impact level ('high' | 'medium' | 'low' | 'holiday')
  impact: ImpactLevel;

  // Reported actual figure (when already released)
  actual?: string;

  // Consensus forecast figure
  forecast?: string;

  // Previous period's figure
  previous?: string;

  // True when `impact === 'holiday'` (all-day event)
  isAllDay?: boolean;

  /** ISO date string from the API for proper date grouping */
  date?: string;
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
  All: 'Global',
};

// ── Impact string → typed level ─────────────────────────────────────
// Normalizes raw impact strings from the feed into typed `ImpactLevel` values
function parseImpact(raw: string): ImpactLevel {
  const lower = raw.toLowerCase();
  if (lower === 'high') return 'high';
  if (lower === 'medium') return 'medium';
  if (lower === 'low') return 'low';
  if (lower === 'holiday') return 'holiday';

  return 'low';
}

// ── Raw shape from the API ──────────────────────────────────────────
// Wire shape of a single event item in `ff_calendar_thisweek.json`
interface RawCalendarEvent {
  title: string;
  country: string;
  date: string;
  impact: string;
  forecast: string;
  previous: string;
  actual?: string;
}

// ── API endpoint ────────────────────────────────────────────────────
// Public weekly economic calendar JSON feed URL
const API_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

// ── In-memory cache ─────────────────────────────────────────────────
// Cached array of normalized economic events
let _cachedEvents: EconomicEvent[] | null = null;

// Epoch milliseconds when `_cachedEvents` was last updated
let _cacheTimestamp = 0;

// Single-flight promise shared by concurrent callers while a fetch is underway
let _pendingEvents: Promise<EconomicEvent[]> | null = null;

// Cache time-to-live: 5 minutes (aligned with EconomicCalendarScreen 5-min foreground poll)
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Base fetch timeout: 18s (scaled adaptively on slow/2G links so cold TLS succeeds)
const ECONOMIC_CALENDAR_TIMEOUT_MS = 18_000;

// Maps raw feed items into normalized `EconomicEvent` objects for the UI
function mapRawToEvents(raw: RawCalendarEvent[]): EconomicEvent[] {
  const seenKeys = new Map<string, number>();
  return raw.map((item) => {
    const impact = parseImpact(item.impact);
    const d = new Date(item.date);
    const hours = d.getUTCHours().toString().padStart(2, '0');
    const mins = d.getUTCMinutes().toString().padStart(2, '0');
    const timeStr = `${hours}:${mins}`;

    const isHoliday = impact === 'holiday';
    const currency = item.country || '';
    const country = CURRENCY_TO_COUNTRY[currency] || currency;
    // Deterministic identity from currency + timestamp + title (survives feed insertions/reorders)
    const baseKey = `ec-${currency}-${d.getTime()}-${item.title.trim().toLowerCase()}`;
    const dupCount = seenKeys.get(baseKey) ?? 0;
    seenKeys.set(baseKey, dupCount + 1);
    const stableId = dupCount === 0 ? baseKey : `${baseKey}#${dupCount}`;

    return {
      id: stableId,
      time: isHoliday ? '' : timeStr,
      currency,
      country,
      countryFlag: '',
      title: item.title,
      impact,
      actual: item.actual && item.actual !== '' ? item.actual : undefined,
      forecast: item.forecast && item.forecast !== '' ? item.forecast : undefined,
      previous: item.previous && item.previous !== '' ? item.previous : undefined,
      isAllDay: isHoliday,
      date: item.date,
    };
  });
}

/**
 * Fetches real economic calendar data from FairEconomy feed.
 * Rejects on failure so callers can disclose unavailable or stale data.
 * Implements in-memory caching to avoid rate limits; pass `{ forceRefresh: true }`
 * on user pull-to-refresh to bypass the TTL cache.
 */
export async function fetchEconomicCalendarData(
  options?: { forceRefresh?: boolean },
): Promise<EconomicEvent[]> {
  const forceRefresh = options?.forceRefresh === true;

  // Return cache if still fresh and caller did not explicitly force a refresh
  if (!forceRefresh && _cachedEvents && Date.now() - _cacheTimestamp < CACHE_TTL) {
    return _cachedEvents;
  }

  // The retained prewarm and a newly focused screen may request the same feed
  // together. Share parsing and network work as well as the completed cache.
  if (!forceRefresh && _pendingEvents) return _pendingEvents;
  const pending = loadEconomicCalendarData();
  _pendingEvents = pending;
  try {
    return await pending;
  } finally {
    if (_pendingEvents === pending) _pendingEvents = null;
  }
}

// Internal helper: fetches, validates, and caches the economic calendar JSON feed with an adaptive 18s timeout
async function loadEconomicCalendarData(): Promise<EconomicEvent[]> {
  const timeoutMs =
    typeof getAdaptiveTimeoutMs === 'function'
      ? getAdaptiveTimeoutMs(ECONOMIC_CALENDAR_TIMEOUT_MS)
      : ECONOMIC_CALENDAR_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {

    const response = await timedFetch(
      API_URL,
      { signal: controller.signal },
      { label: 'economicCalendar.feed', source: 'unknown', timeoutMs },
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const raw: RawCalendarEvent[] = await response.json();

    // Validate that the payload is an array of well-formed calendar events with parseable dates
    if (!Array.isArray(raw) || raw.some(item => !item || typeof item.title !== 'string' || typeof item.country !== 'string' || typeof item.impact !== 'string' || !Number.isFinite(Date.parse(item.date)))) {
      throw new Error('Invalid calendar response');
    }

    const events = mapRawToEvents(raw);
    _cachedEvents = events;
    _cacheTimestamp = Date.now();

    return events;
  } finally {
    // Cover fetch rejection and body parsing too, not only response headers.
    clearTimeout(timeoutId);
  }
}

/** Only previously verified feed data may seed the screen. */
export function getInitialEconomicCalendarData(): EconomicEvent[] {
  return _cachedEvents ?? [];
}

// Returns the epoch timestamp (ms) when the calendar cache was last populated, or null if empty
export function getEconomicCalendarCacheTime(): number | null {
  return _cacheTimestamp || null;
}

/** Releases cached economic calendar rows on session teardown or memory warnings. */
export function clearEconomicCalendarCache(): void {
  _cachedEvents = null;
  _cacheTimestamp = 0;
}
