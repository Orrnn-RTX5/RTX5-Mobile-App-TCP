// ============================================================================
// FILE: src/api/economicCalendar.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
//   Tests the broker-connected economic calendar loader in
//   `src/api/economicCalendar.ts`:
//   - Authenticated sessions route through `apiClient` (`apiVersion: 'v1'`,
//     `skipAuth: true`, JSON accept header, NO Authorization header) to
//     `{brokerRoot}/api/v1/calendar?...`.
//   - Guest/public broker contexts (no session) route through
//     `publicBrokerFetch('/api/v1/calendar?...')`, omitting both
//     `X-Broker-ID` (rejected with 401 by news-backend) and `Authorization`.
//   - With neither context active the loader fails explicitly with
//     `EconomicCalendarError('unavailable')` and makes ZERO network calls.
//   - Broker switches/logouts automatically clear cached calendar data.
//   - Query filters, rich backend schema normalization, caching/scoping,
//     single-flight sharing, event history, and aborts.
//
// HOW IT WORKS:
//   Tests import the real module and stub `globalThis.fetch` (the real
//   `timedFetch` wrapper used by both transports calls it), so request
//   URLs/headers and responses are fully controlled. Each test restores
//   fetch, sessions, public context, and cache. Session cleanup uses
//   `clearActiveBrokerSession()` (never the listener-clearing test reset)
//   so the module's broker-switch subscription stays alive all file long.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EconomicCalendarError,
  buildCalendarEndpointPath,
  buildCalendarHistoryEndpointPath,
  buildCalendarRequestUrl,
  clearEconomicCalendarCache,
  fetchEconomicCalendarData,
  fetchEconomicEventHistory,
  fetchTodayEconomicCalendarData,
  fetchWeekEconomicCalendarData,
  getEconomicCalendarCacheTime,
  getInitialEconomicCalendarData,
  normalizeEconomicCalendarPayload,
  resolveActiveCalendarEndpointContext,
  resolveCalendarApiRootBaseUrl,
  type ImpactLevel,
} from './economicCalendar';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
} from '../state/activeBrokerSession';
import { setPublicBrokerContext } from '../state/publicBrokerContext';
import { emitTcpBrokerSwitched } from '../state/tcpBrokerSwitchEvents';
import { publicBrokerFixture } from '../testFixtures/publicBroker';

const DAY_MS = 24 * 60 * 60 * 1000;

const activateTestSession = (
  brokerId: string,
  apiBase = 'https://services.broker-a.com/api/v2',
) =>
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId,
      accountLogin: '200019',
      apiBase,
      feedWsBase: apiBase.replace(/^http/, 'ws').replace(/\/api\/v[12]$/, '/ws/feed'),
      tradeWsBase: apiBase.replace(/^http/, 'ws').replace(/\/api\/v[12]$/, '/ws/v2'),
      feedStatusUrl: apiBase.replace(/\/api\/v[12]$/, '/ws/feed/status'),
      servicesDomain: new URL(apiBase).host,
      configVersion: '1',
    },
    {
      accessToken: 'jwt-calendar-test-token',
      refreshToken: 'refresh-calendar-test',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

// Clears every live broker context plus the calendar caches (no test reset,
// so the module-level broker-switch subscription remains registered).
function resetLiveContexts() {
  clearActiveBrokerSession();
  setPublicBrokerContext(null);
  clearEconomicCalendarCache();
}

interface CapturedCall {
  url: string;
  init?: RequestInit;
}

function stubFetch(impl: (call: CapturedCall) => Promise<Response> | Response) {
  const originalFetch = globalThis.fetch;
  const calls: CapturedCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: CapturedCall = { url: String(input), init };
    calls.push(call);
    return impl(call);
  }) as typeof fetch;
  return {
    calls,
    restore() {
      globalThis.fetch = originalFetch;
    },
  };
}

function headerValue(call: CapturedCall, name: string): string | null {
  return new Headers(call.init?.headers).get(name);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function backendRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    title: 'CPI YoY',
    currency: 'USD',
    country: 'United States',
    impact: 'high',
    forecast: '2.5%',
    previous: '2.4%',
    actual: '',
    event_time: Date.parse('2026-12-02T13:30:00.000Z'),
    all_day: false,
    ...overrides,
  };
}

// ── Pure URL/context builders ───────────────────────────────────────

test('resolveCalendarApiRootBaseUrl strips trailing slashes and /api/v1|v2', () => {
  assert.equal(resolveCalendarApiRootBaseUrl('https://services.broker-a.com/api/v2'), 'https://services.broker-a.com');
  assert.equal(resolveCalendarApiRootBaseUrl('https://services.broker-a.com/api/v1/'), 'https://services.broker-a.com');
  assert.equal(resolveCalendarApiRootBaseUrl(' https://broker.example.com/// '), 'https://broker.example.com');
  assert.equal(resolveCalendarApiRootBaseUrl('https://broker.example.com/api/v2'), 'https://broker.example.com');
  assert.equal(resolveCalendarApiRootBaseUrl(''), null);
  assert.equal(resolveCalendarApiRootBaseUrl(null), null);
  assert.equal(resolveCalendarApiRootBaseUrl(undefined), null);
  assert.equal(resolveCalendarApiRootBaseUrl('/api/v2'), null);
});

test('buildCalendarRequestUrl today/week routes strip the /api/v2 root suffix', () => {
  assert.equal(
    buildCalendarRequestUrl('https://services.broker-a.com/api/v2/', { range: 'today' }),
    'https://services.broker-a.com/api/v1/calendar/today',
  );
  assert.equal(
    buildCalendarRequestUrl('https://services.broker-a.com', { range: 'week' }),
    'https://services.broker-a.com/api/v1/calendar/week',
  );
});

test('buildCalendarEndpointPath returns exact v1-relative today/week paths', () => {
  assert.equal(buildCalendarEndpointPath({ range: 'today' }), '/calendar/today');
  assert.equal(buildCalendarEndpointPath({ range: 'week' }), '/calendar/week');
});

test('buildCalendarRequestUrl default window is UTC Monday-aligned through week end', () => {
  const url = buildCalendarRequestUrl('https://services.broker-a.com/api/v2');
  const parsed = new URL(url);
  assert.equal(`${parsed.origin}${parsed.pathname}`, 'https://services.broker-a.com/api/v1/calendar');
  const from = Number(parsed.searchParams.get('from'));
  const to = Number(parsed.searchParams.get('to'));
  assert.equal(from % DAY_MS, 0, 'from is aligned to a UTC day boundary');
  assert.equal(new Date(from).getUTCDay(), 1, 'from is a Monday (UTC)');
  assert.equal(to % DAY_MS, DAY_MS - 1, 'to is a UTC day end (23:59:59.999)');
  const now = Date.now();
  assert.ok(from <= now && now <= to, 'window covers today');
  assert.ok(to - from < 8 * DAY_MS, 'window spans at most this week plus tomorrow');
  assert.equal(parsed.searchParams.has('currency'), false);
});

test('buildCalendarRequestUrl aligns custom bounds and appends trimmed filters', () => {
  const url = buildCalendarRequestUrl('https://services.broker-a.com', {
    fromMs: Date.parse('2026-12-02T13:30:00.000Z'),
    toMs: Date.parse('2026-12-05T01:00:00.000Z'),
    currency: ' eur ',
    country: ' Eurozone ',
    impact: 'high',
  });
  const parsed = new URL(url);
  assert.equal(Number(parsed.searchParams.get('from')), Date.parse('2026-12-02T00:00:00.000Z'));
  assert.equal(Number(parsed.searchParams.get('to')), Date.parse('2026-12-05T23:59:59.999Z'));
  assert.equal(parsed.searchParams.get('currency'), 'EUR', 'currency is trimmed uppercase');
  assert.equal(parsed.searchParams.get('country'), 'Eurozone', 'country is trimmed');
  assert.equal(parsed.searchParams.get('impact'), 'HIGH', 'impact is trimmed uppercase');
});

test('buildCalendarRequestUrl omits ALL/All/empty filters and honors useDefaultWindow', () => {
  const allUrl = buildCalendarRequestUrl('https://services.broker-a.com', {
    currency: 'All',
    country: 'All',
    impact: '' as unknown as ImpactLevel,
  });
  const parsed = new URL(allUrl);
  assert.equal(parsed.searchParams.has('currency'), false, "'All' omits the currency filter");
  assert.equal(parsed.searchParams.has('country'), false, "'All' omits the country filter");
  assert.equal(parsed.searchParams.has('impact'), false, 'empty impact is omitted');

  assert.equal(buildCalendarEndpointPath({ useDefaultWindow: true }), '/calendar');
  const defaultWindowUrl = buildCalendarRequestUrl('https://services.broker-a.com', {
    useDefaultWindow: true,
    currency: 'USD',
  });
  const defaultParsed = new URL(defaultWindowUrl);
  assert.equal(defaultParsed.searchParams.has('from'), false, 'useDefaultWindow omits from');
  assert.equal(defaultParsed.searchParams.has('to'), false, 'useDefaultWindow omits to');
  assert.equal(defaultParsed.searchParams.get('currency'), 'USD');
});

test('buildCalendarRequestUrl rejects invalid windows with invalid_window kind', () => {
  const isInvalidWindow = (error: unknown) =>
    error instanceof EconomicCalendarError && error.kind === 'invalid_window';
  assert.throws(
    () =>
      buildCalendarRequestUrl('https://services.broker-a.com', {
        fromMs: Date.parse('2026-12-10T00:00:00.000Z'),
        toMs: Date.parse('2026-12-02T00:00:00.000Z'),
      }),
    isInvalidWindow,
  );
  assert.throws(
    () => buildCalendarRequestUrl('https://services.broker-a.com', { fromMs: -5 }),
    isInvalidWindow,
  );
  assert.throws(
    () =>
      buildCalendarRequestUrl('https://services.broker-a.com', {
        fromMs: Date.parse('2026-01-01T00:00:00.000Z'),
        toMs: Date.parse('2027-06-01T00:00:00.000Z'),
      }),
    isInvalidWindow,
    'spans over 366 days are rejected',
  );
  assert.throws(
    () =>
      buildCalendarRequestUrl('https://services.broker-a.com', {
        fromMs: Date.parse('2026-12-02T13:00:00.000Z'),
        toMs: Date.parse('2026-12-02T12:00:00.000Z'),
      }),
    isInvalidWindow,
    'same-day reversed windows are rejected',
  );
});

test('buildCalendarHistoryEndpointPath validates ids and clamps limit to [1, 100]', () => {
  assert.equal(buildCalendarHistoryEndpointPath(42), '/calendar/42/history?limit=20');
  assert.equal(buildCalendarHistoryEndpointPath(' 7 ', 0), '/calendar/7/history?limit=1');
  assert.equal(buildCalendarHistoryEndpointPath(7, 500), '/calendar/7/history?limit=100');
  assert.equal(buildCalendarHistoryEndpointPath(7, 2.9), '/calendar/7/history?limit=2');
  assert.equal(buildCalendarHistoryEndpointPath(7, 20), '/calendar/7/history?limit=20');
  for (const bad of [0, -1, Number.NaN, '', '   ']) {
    assert.throws(
      () => buildCalendarHistoryEndpointPath(bad as number),
      (error: unknown) => error instanceof EconomicCalendarError,
      `${String(bad)} is rejected`,
    );
  }
});

test('resolveActiveCalendarEndpointContext returns null when neither context is active', () => {
  resetLiveContexts();
  assert.equal(resolveActiveCalendarEndpointContext(), null);
});

test('resolveActiveCalendarEndpointContext describes the authenticated session scope', () => {
  resetLiveContexts();
  const capture = activateTestSession('broker-a');
  try {
    const context = resolveActiveCalendarEndpointContext();
    assert.ok(context);
    assert.equal(context.mode, 'authenticated');
    assert.equal(context.apiRootBaseUrl, 'https://services.broker-a.com');
    assert.equal(context.brokerId, 'broker-a');
    assert.match(context.scopeKey, /^auth:/);
    assert.ok(
      context.scopeKey.includes(capture.session.cacheNamespace),
      'scope key carries the session cache namespace',
    );
  } finally {
    resetLiveContexts();
  }
});

test('resolveActiveCalendarEndpointContext describes the public guest scope without a session', () => {
  resetLiveContexts();
  setPublicBrokerContext(publicBrokerFixture('Nexa'));
  try {
    const context = resolveActiveCalendarEndpointContext();
    assert.ok(context);
    assert.equal(context.mode, 'public');
    assert.equal(context.apiRootBaseUrl, 'https://services.example.com');
    assert.equal(context.brokerId, 'Nexa');
    assert.match(context.scopeKey, /^public:/);
  } finally {
    resetLiveContexts();
  }
});

// ── Payload normalization ───────────────────────────────────────────

test('normalizeEconomicCalendarPayload maps backend items rows', () => {
  const events = normalizeEconomicCalendarPayload({
    count: 2,
    from: 0,
    to: 0,
    items: [
      backendRow(),
      backendRow({
        id: 43,
        title: 'Bank Holiday',
        currency: 'EUR',
        country: 'Eurozone',
        impact: 'holiday',
        forecast: '',
        previous: '',
        event_time: Date.parse('2026-12-25T00:00:00.000Z'),
      }),
    ],
  });
  assert.equal(events.length, 2);
  const [cpi, holiday] = events;
  assert.equal(cpi.backendId, 42);
  assert.equal(cpi.eventTimeMs, Date.parse('2026-12-02T13:30:00.000Z'));
  assert.equal(cpi.time, '13:30');
  assert.equal(cpi.currency, 'USD');
  assert.equal(cpi.country, 'United States');
  assert.equal(cpi.impact, 'high');
  assert.equal(cpi.forecast, '2.5%');
  assert.equal(cpi.previous, '2.4%');
  assert.equal(cpi.actual, undefined, 'empty actual becomes undefined');
  assert.equal(cpi.date, '2026-12-02T13:30:00.000Z');
  assert.equal(holiday.time, '', 'holidays have no time of day');
  assert.equal(holiday.isAllDay, true);
  assert.equal(holiday.country, 'Eurozone');
  assert.equal(holiday.forecast, undefined);
});

test('normalizeEconomicCalendarPayload covers the rich upgraded backend schema', () => {
  const baseTime = Date.parse('2026-12-02T13:30:00.000Z');
  const events = normalizeEconomicCalendarPayload({
    count: 5,
    items: [
      backendRow({
        title: 'FOMC Press Release',
        all_day: true,
        period: ' 2026-12 ',
        source: ' Federal Reserve ',
        actual_num: null,
        forecast_num: 2.5,
        previous_num: null,
        surprise_direction: null,
      }),
      backendRow({
        id: 100,
        title: 'Core CPI MoM',
        actual: ' 0.3% ',
        actual_num: 0.3,
        forecast_num: 0.2,
        previous_num: 0.1,
        surprise_direction: 'higher',
        period: 'Nov',
        source: 'BLS',
      }),
      backendRow({ id: 101, title: 'No Impact Event', impact: 'none' }),
      backendRow({ id: 102, title: 'Blank Impact Event', impact: '' }),
      backendRow({
        id: 103,
        title: 'Country Only Holiday',
        currency: '',
        country: 'United States',
        impact: 'holiday',
      }),
    ],
  });
  assert.equal(events.length, 5);
  const [fomc, coreCpi, noneEvent, blankEvent, countryOnly] = events;

  assert.equal(fomc.isAllDay, true, 'all_day true on a non-holiday event');
  assert.equal(fomc.time, '', 'all-day events have no time of day');
  assert.equal(fomc.period, '2026-12', 'period is trimmed');
  assert.equal(fomc.source, 'Federal Reserve', 'source is trimmed');
  assert.equal(fomc.actualNum, null, 'explicit null actual_num stays null');
  assert.equal(fomc.forecastNum, 2.5);
  assert.equal(fomc.previousNum, null, 'explicit null previous_num stays null');
  assert.equal(fomc.surpriseDirection, null, 'explicit null surprise_direction stays null');
  assert.equal(fomc.actual, undefined);

  assert.equal(coreCpi.actual, '0.3%', 'figures are trimmed');
  assert.equal(coreCpi.actualNum, 0.3);
  assert.equal(coreCpi.forecastNum, 0.2);
  assert.equal(coreCpi.previousNum, 0.1);
  assert.equal(coreCpi.surpriseDirection, 'higher');
  assert.equal(coreCpi.period, 'Nov');
  assert.equal(coreCpi.source, 'BLS');

  assert.equal(noneEvent.impact, 'low', '"none" impact maps cleanly to low');
  assert.equal(noneEvent.rawImpact, 'none');
  assert.equal(blankEvent.impact, 'low', 'empty impact maps cleanly to low');
  assert.equal(blankEvent.rawImpact, 'none');

  assert.equal(countryOnly.currency, '', 'country-only events keep an empty currency');
  assert.equal(countryOnly.country, 'United States');
  assert.equal(countryOnly.id, `ec-United States-${baseTime}-country only holiday`);

  const nullImpact = normalizeEconomicCalendarPayload({
    items: [backendRow({ impact: null })],
  })[0];
  assert.equal(nullImpact.impact, 'low', 'null impact maps cleanly to low');
  assert.equal(nullImpact.rawImpact, undefined, 'null impact carries no rawImpact');
});

test('normalizeEconomicCalendarPayload converts second timestamps and suffixes duplicate ids', () => {
  const seconds = Math.floor(Date.parse('2026-12-02T13:30:00.000Z') / 1000);
  const events = normalizeEconomicCalendarPayload({
    count: 2,
    items: [
      backendRow({ event_time: seconds }),
      backendRow({ event_time: seconds }),
    ],
  });
  assert.equal(events[0].eventTimeMs, seconds * 1000);
  assert.equal(events[0].id, `ec-USD-${seconds * 1000}-cpi yoy`);
  assert.equal(events[1].id, `ec-USD-${seconds * 1000}-cpi yoy#1`);
});

test('normalizeEconomicCalendarPayload accepts the legacy bare array shape', () => {
  const events = normalizeEconomicCalendarPayload([
    {
      title: 'Jobless Claims',
      country: 'USD',
      date: '2026-12-02T13:30:00Z',
      impact: 'Medium',
      forecast: '210K',
      previous: '215K',
    },
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].currency, 'USD');
  assert.equal(events[0].country, 'United States');
  assert.equal(events[0].impact, 'medium');
  assert.equal(events[0].date, '2026-12-02T13:30:00Z');
  assert.equal(events[0].backendId, undefined);
  assert.equal(events[0].id, `ec-USD-${Date.parse('2026-12-02T13:30:00Z')}-jobless claims`);
});

test('normalizeEconomicCalendarPayload accepts history/events wrapper shapes', () => {
  const fromHistory = normalizeEconomicCalendarPayload({ history: [backendRow()] });
  assert.equal(fromHistory.length, 1);
  assert.equal(fromHistory[0].title, 'CPI YoY');
  const fromEvents = normalizeEconomicCalendarPayload({ events: [backendRow({ title: 'Other Event' })] });
  assert.equal(fromEvents[0].title, 'Other Event');
});

test('normalizeEconomicCalendarPayload falls back to country and ISO date fields', () => {
  const events = normalizeEconomicCalendarPayload({
    items: [
      {
        title: 'Rate Decision',
        country: 'GBP',
        impact: 'high',
        event_at: '2026-12-18T12:00:00.000Z',
        forecast: '3.75%',
        previous: '4.00%',
      },
      {
        title: 'CPI',
        currency: 'JPY',
        impact: 'low',
        date: '2026-12-19T08:30:00.000Z',
      },
    ],
  });
  assert.equal(events[0].currency, 'GBP');
  assert.equal(events[0].country, 'United Kingdom');
  assert.equal(events[0].eventTimeMs, Date.parse('2026-12-18T12:00:00.000Z'));
  assert.equal(events[1].country, 'Japan');
});

test('normalizeEconomicCalendarPayload covers the expanded currency map', () => {
  const cases: Array<[string, string]> = [
    ['HKD', 'Hong Kong'],
    ['SGD', 'Singapore'],
    ['SEK', 'Sweden'],
    ['NOK', 'Norway'],
    ['MXN', 'Mexico'],
    ['ZAR', 'South Africa'],
    ['INR', 'India'],
    ['KRW', 'South Korea'],
    ['BRL', 'Brazil'],
    ['TRY', 'Turkey'],
    ['ALL', 'Global'],
  ];
  for (const [currency, country] of cases) {
    const [event] = normalizeEconomicCalendarPayload({
      items: [backendRow({ currency, country: '', title: `Event ${currency}` })],
    });
    assert.equal(event.country, country, `${currency} maps to ${country}`);
  }
});

test('normalizeEconomicCalendarPayload returns [] for an empty backend result', () => {
  assert.deepEqual(normalizeEconomicCalendarPayload({ count: 0, items: [] }), []);
  assert.deepEqual(normalizeEconomicCalendarPayload({ count: 0, history: [] }), []);
  assert.deepEqual(normalizeEconomicCalendarPayload([]), []);
});

test('normalizeEconomicCalendarPayload maps ISO 2-letter country codes and non-economic impact', () => {
  const events = normalizeEconomicCalendarPayload({
    items: [
      backendRow({ title: 'FOMC Press Release', country: 'US', currency: 'USD', impact: 'none', all_day: true, source: 'fred' }),
      backendRow({ title: 'BoE Minutes', country: 'GB', currency: 'GBP', impact: 'non-economic' }),
      backendRow({ title: 'ECB Speech', country: 'EU', currency: 'EUR', impact: 'low' }),
    ],
  });
  assert.equal(events[0].country, 'United States');
  assert.equal(events[1].country, 'United Kingdom');
  assert.equal(events[1].impact, 'low');
  assert.equal(events[1].rawImpact, 'none');
  assert.equal(events[2].country, 'Eurozone');
});

test('normalizeEconomicCalendarPayload rejects malformed payloads and rows', () => {
  const isInvalidResponse = (error: unknown) =>
    error instanceof EconomicCalendarError &&
    error.kind === 'failed' &&
    error.status === undefined &&
    error.message === 'Invalid calendar response';

  for (const payload of [null, undefined, 'nope', 42, {}, { items: 'nope' }, { count: 1 }, { history: 'nope' }]) {
    assert.throws(() => normalizeEconomicCalendarPayload(payload), isInvalidResponse);
  }
  assert.throws(
    () => normalizeEconomicCalendarPayload({ items: [backendRow({ title: '  ' })] }),
    isInvalidResponse,
  );
  assert.throws(
    () => normalizeEconomicCalendarPayload({ items: [{ title: 'X', currency: 'USD', impact: 'high' }] }),
    isInvalidResponse,
  );
  assert.throws(
    () => normalizeEconomicCalendarPayload({ items: [backendRow({ impact: 'critical' })] }),
    isInvalidResponse,
    'unknown non-empty impact values are still rejected',
  );
  assert.throws(
    () => normalizeEconomicCalendarPayload({ items: [backendRow({ currency: '', country: '' })] }),
    isInvalidResponse,
  );
});

// ── Authenticated transport (apiClient with apiVersion v1, skipAuth) ──

test('fetchEconomicCalendarData with a session requests the v1 calendar route without auth headers', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 0, from: 0, to: 0, items: [] }));
  try {
    const events = await fetchEconomicCalendarData();
    assert.deepEqual(events, [], 'an empty backend result stays empty (no fabricated events)');
    assert.equal(stub.calls.length, 1);
    const call = stub.calls[0];
    assert.match(call.url, /^https:\/\/services\.broker-a\.com\/api\/v1\/calendar\?from=\d+&to=\d+$/);
    assert.equal(call.init?.method ?? 'GET', 'GET');
    assert.equal(headerValue(call, 'accept'), 'application/json');
    assert.equal(headerValue(call, 'authorization'), null, 'skipAuth sends no Authorization header');
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('fetchEconomicCalendarData maps backend rows end to end', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch(() =>
    Response.json({ count: 1, from: 0, to: 0, items: [backendRow({ actual: '2.6%' })] }),
  );
  try {
    const events = await fetchEconomicCalendarData();
    assert.equal(events.length, 1);
    assert.equal(events[0].title, 'CPI YoY');
    assert.equal(events[0].actual, '2.6%');
    assert.equal(events[0].backendId, 42);
    assert.ok(getEconomicCalendarCacheTime());
    assert.equal(getInitialEconomicCalendarData(), events);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('fetchToday/fetchWeek hit sibling v1 routes for the active session', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 0, items: [] }));
  try {
    await fetchTodayEconomicCalendarData();
    await fetchWeekEconomicCalendarData();
    assert.equal(stub.calls.length, 2);
    assert.match(stub.calls[0].url, /\/api\/v1\/calendar\/today$/);
    assert.match(stub.calls[1].url, /\/api\/v1\/calendar\/week$/);
    for (const call of stub.calls) {
      assert.equal(headerValue(call, 'authorization'), null);
    }
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('fetchEconomicCalendarData forwards currency, country, and impact query filters', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 0, items: [] }));
  try {
    await fetchEconomicCalendarData({ currency: ' eur ', country: ' Eurozone ', impact: 'high' });
    assert.equal(stub.calls.length, 1);
    const parsed = new URL(stub.calls[0].url);
    assert.equal(parsed.pathname, '/api/v1/calendar');
    assert.equal(parsed.searchParams.get('currency'), 'EUR');
    assert.equal(parsed.searchParams.get('country'), 'Eurozone');
    assert.equal(parsed.searchParams.get('impact'), 'HIGH');
    assert.ok(parsed.searchParams.has('from') && parsed.searchParams.has('to'));

    await fetchEconomicCalendarData({ useDefaultWindow: true, forceRefresh: true });
    assert.equal(stub.calls.length, 2);
    assert.match(stub.calls[1].url, /\/api\/v1\/calendar$/);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

// ── Guest/public transport ──────────────────────────────────────────

test('guest public broker context fetches via the public broker route without X-Broker-ID or auth', async () => {
  resetLiveContexts();
  setPublicBrokerContext(publicBrokerFixture('Nexa'));
  clearEconomicCalendarCache();
  const stub = stubFetch(() =>
    Response.json({ count: 1, items: [backendRow({ title: 'Guest Event' })] }),
  );
  try {
    const events = await fetchEconomicCalendarData();
    assert.equal(events[0].title, 'Guest Event');
    assert.equal(stub.calls.length, 1);
    const call = stub.calls[0];
    assert.match(call.url, /^https:\/\/services\.example\.com\/api\/v1\/calendar\?from=\d+&to=\d+$/);
    assert.equal(headerValue(call, 'x-broker-id'), null, 'calendar route must omit X-Broker-ID to avoid 401 tenant spoof rejection');
    assert.equal(headerValue(call, 'authorization'), null, 'guest endpoint sends no Authorization header');
    assert.equal(headerValue(call, 'accept'), 'application/json');

    const cached = await fetchEconomicCalendarData();
    assert.equal(cached, events);
    assert.equal(stub.calls.length, 1, 'guest result is cached within TTL');
    assert.equal(getInitialEconomicCalendarData(), events);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('switching the public broker context automatically clears cached calendar data', async () => {
  resetLiveContexts();
  setPublicBrokerContext(publicBrokerFixture('Nexa'));
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 1, items: [backendRow()] }));
  try {
    await fetchEconomicCalendarData();
    assert.ok(getEconomicCalendarCacheTime());
    setPublicBrokerContext(publicBrokerFixture('Other'));
    assert.deepEqual(getInitialEconomicCalendarData(), [], 'public broker switch clears the seed cache');
    assert.equal(getEconomicCalendarCacheTime(), null);
    await fetchEconomicCalendarData();
    assert.equal(stub.calls.length, 2, 'new public scope fetches fresh data');
    assert.equal(headerValue(stub.calls[1], 'x-broker-id'), null);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

// ── Neither context: explicit failure, zero network ─────────────────

test('with neither session nor public broker, fetches reject unavailable and make zero network calls', async () => {
  resetLiveContexts();
  const stub = stubFetch(() => Response.json({ count: 0, items: [] }));
  const isUnavailable = (error: unknown) =>
    error instanceof EconomicCalendarError &&
    error.kind === 'unavailable' &&
    error.message === 'No active broker session or public broker available.';
  try {
    await assert.rejects(fetchEconomicCalendarData(), isUnavailable);
    await assert.rejects(fetchTodayEconomicCalendarData(), isUnavailable);
    await assert.rejects(fetchEconomicEventHistory(42), isUnavailable);
    assert.equal(stub.calls.length, 0, 'no fallback network call is ever made');
    assert.deepEqual(getInitialEconomicCalendarData(), []);
    assert.equal(getEconomicCalendarCacheTime(), null);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

// ── Broker switch / logout auto-clear ───────────────────────────────

test('broker switch and logout automatically clear cached calendar data and cache time', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 1, items: [backendRow()] }));
  try {
    const first = await fetchEconomicCalendarData();
    assert.equal(getInitialEconomicCalendarData(), first);
    assert.ok(getEconomicCalendarCacheTime());

    activateTestSession('broker-b', 'https://services.broker-b.com/api/v2');
    assert.deepEqual(getInitialEconomicCalendarData(), [], 'broker switch clears the seed cache');
    assert.equal(getEconomicCalendarCacheTime(), null, 'broker switch clears the cache time');

    const second = await fetchEconomicCalendarData();
    assert.equal(stub.calls.length, 2, 'new broker scope fetches fresh data');
    assert.match(stub.calls[1].url, /^https:\/\/services\.broker-b\.com\/api\/v1\/calendar\?/);
    assert.equal(getInitialEconomicCalendarData(), second);

    clearActiveBrokerSession();
    assert.deepEqual(getInitialEconomicCalendarData(), [], 'logout clears the seed cache');
    assert.equal(getEconomicCalendarCacheTime(), null, 'logout clears the cache time');
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

// ── Error mapping ───────────────────────────────────────────────────

test('HTTP error statuses map to unavailable / invalid_window / failed kinds', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const cases: Array<[number, string, string]> = [
    [400, 'invalid_window', 'from must be <= to'],
    [404, 'unavailable', 'not found'],
    [502, 'unavailable', 'bad gateway'],
    [503, 'unavailable', 'service unavailable'],
    [429, 'failed', 'too many requests'],
    [500, 'failed', 'internal'],
  ];
  try {
    for (const [status, kind, message] of cases) {
      clearEconomicCalendarCache();
      const stub = stubFetch(() => Response.json({ error: message }, { status }));
      try {
        await assert.rejects(
          fetchEconomicCalendarData({ forceRefresh: true }),
          (error: unknown) =>
            error instanceof EconomicCalendarError &&
            error.kind === kind &&
            error.status === status &&
            error.message === message,
          `status ${status} maps to ${kind}`,
        );
      } finally {
        stub.restore();
      }
    }
  } finally {
    resetLiveContexts();
  }
});

test('network failures and invalid JSON map to failed kind', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const offline = stubFetch(() => {
    throw new Error('offline');
  });
  try {
    await assert.rejects(
      fetchEconomicCalendarData(),
      (error: unknown) =>
        error instanceof EconomicCalendarError &&
        error.kind === 'failed' &&
        /offline/.test(error.message),
    );
  } finally {
    offline.restore();
    clearEconomicCalendarCache();
  }

  const badJson = stubFetch(() => new Response('not json', { status: 200 }));
  try {
    await assert.rejects(
      fetchEconomicCalendarData(),
      (error: unknown) => error instanceof EconomicCalendarError && error.kind === 'failed',
    );
  } finally {
    badJson.restore();
    resetLiveContexts();
  }
});

// ── Event history ───────────────────────────────────────────────────

test('fetchEconomicEventHistory hits the v1 history route, caches per limit, and maps errors', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch((call) =>
    call.url.includes('limit=5')
      ? Response.json({ history: [backendRow({ id: 41, title: 'Prior CPI' })] })
      : Response.json({ count: 1, items: [backendRow({ id: 41, title: 'Prior CPI' })] }),
  );
  try {
    const history = await fetchEconomicEventHistory(42);
    assert.equal(stub.calls.length, 1);
    assert.match(stub.calls[0].url, /\/api\/v1\/calendar\/42\/history\?limit=20$/);
    assert.equal(history[0].title, 'Prior CPI');
    assert.equal(history[0].backendId, 41);
    assert.equal(headerValue(stub.calls[0], 'authorization'), null);

    const cached = await fetchEconomicEventHistory(42);
    assert.equal(cached, history, 'second history call is served from the history cache');
    assert.equal(stub.calls.length, 1);

    await fetchEconomicEventHistory(42, { limit: 5 });
    assert.equal(stub.calls.length, 2, 'a different limit is a different cache entry');
    assert.match(stub.calls[1].url, /\/api\/v1\/calendar\/42\/history\?limit=5$/);
  } finally {
    stub.restore();
    clearEconomicCalendarCache();
  }

  const missing = stubFetch(() => Response.json({ error: 'event not found' }, { status: 404 }));
  try {
    await assert.rejects(
      fetchEconomicEventHistory(42),
      (error: unknown) =>
        error instanceof EconomicCalendarError &&
        error.kind === 'unavailable' &&
        error.status === 404,
    );
  } finally {
    missing.restore();
    resetLiveContexts();
  }
});

test('fetchEconomicEventHistory rejects invalid ids without network calls', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 0, items: [] }));
  try {
    for (const bad of [0, -3, '', '   ']) {
      await assert.rejects(
        fetchEconomicEventHistory(bad as number),
        (error: unknown) => error instanceof EconomicCalendarError && error.kind === 'failed',
      );
    }
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('fetchEconomicEventHistory works in the guest public broker context', async () => {
  resetLiveContexts();
  setPublicBrokerContext(publicBrokerFixture('Nexa'));
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ history: [backendRow({ title: 'Guest Prior' })] }));
  try {
    const history = await fetchEconomicEventHistory(7);
    assert.equal(history[0].title, 'Guest Prior');
    assert.match(stub.calls[0].url, /^https:\/\/services\.example\.com\/api\/v1\/calendar\/7\/history\?limit=20$/);
    assert.equal(headerValue(stub.calls[0], 'x-broker-id'), null);
    assert.equal(headerValue(stub.calls[0], 'authorization'), null);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

// ── Caching, single-flight, generation guards, aborts ───────────────

test('cache serves within TTL, forceRefresh bypasses, and scopes isolate brokers', async () => {
  resetLiveContexts();
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 1, items: [backendRow()] }));
  try {
    activateTestSession('broker-a');
    const first = await fetchEconomicCalendarData();
    const cached = await fetchEconomicCalendarData();
    assert.equal(stub.calls.length, 1, 'second call within TTL is served from cache');
    assert.equal(cached, first);
    assert.equal(getInitialEconomicCalendarData(), first);

    const refreshed = await fetchEconomicCalendarData({ forceRefresh: true });
    assert.equal(stub.calls.length, 2, 'forceRefresh bypasses the TTL cache');
    assert.notEqual(refreshed, first);

    activateTestSession('broker-b', 'https://services.broker-b.com/api/v2');
    assert.deepEqual(getInitialEconomicCalendarData(), [], 'cross-scope cache is not seeded');
    const otherBroker = await fetchEconomicCalendarData();
    assert.equal(stub.calls.length, 3, 'new broker scope fetches fresh data');
    assert.match(stub.calls[2].url, /^https:\/\/services\.broker-b\.com\/api\/v1\/calendar\?/);
    assert.equal(getInitialEconomicCalendarData(), otherBroker);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('30 concurrent callers share one fetch and one parsed result', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const gate = deferred<Response>();
  const stub = stubFetch(() => gate.promise);
  try {
    const loads = Array.from({ length: 30 }, () => fetchEconomicCalendarData());
    await tick();
    assert.equal(stub.calls.length, 1, 'concurrent callers share one network request');
    gate.resolve(Response.json({ count: 1, items: [backendRow()] }));
    const results = await Promise.all(loads);
    results.forEach((result) => assert.equal(result, results[0]));
    assert.equal(await fetchEconomicCalendarData(), results[0]);
    assert.equal(stub.calls.length, 1);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('clearing the cache during a request prevents the stale request from repopulating it', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const gates: Array<ReturnType<typeof deferred<Response>>> = [];
  const stub = stubFetch(() => {
    const gate = deferred<Response>();
    gates.push(gate);
    return gate.promise;
  });
  try {
    const pending = fetchEconomicCalendarData();
    await tick();
    assert.equal(stub.calls.length, 1);
    clearEconomicCalendarCache();
    gates[0].resolve(Response.json({ count: 1, items: [backendRow()] }));
    const events = await pending;
    assert.equal(events.length, 1, 'the original caller still receives its result');
    assert.deepEqual(getInitialEconomicCalendarData(), [], 'cleared cache stays empty');
    assert.equal(getEconomicCalendarCacheTime(), null);

    const retry = fetchEconomicCalendarData();
    await tick();
    assert.equal(stub.calls.length, 2, 'a later call fetches fresh data');
    gates[1].resolve(Response.json({ count: 0, items: [] }));
    assert.deepEqual(await retry, []);
    assert.ok(getEconomicCalendarCacheTime());
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('an older request cannot overwrite a newer forceRefresh result', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const gates: Array<ReturnType<typeof deferred<Response>>> = [];
  const stub = stubFetch(() => {
    const gate = deferred<Response>();
    gates.push(gate);
    return gate.promise;
  });
  try {
    const slow = fetchEconomicCalendarData();
    await tick();
    const fast = fetchEconomicCalendarData({ forceRefresh: true });
    await tick();
    assert.equal(stub.calls.length, 2);

    gates[1].resolve(
      Response.json({ count: 1, items: [backendRow({ title: 'Fresh Event' })] }),
    );
    const fresh = await fast;
    assert.equal(fresh[0].title, 'Fresh Event');

    gates[0].resolve(
      Response.json({ count: 1, items: [backendRow({ title: 'Stale Event' })] }),
    );
    const stale = await slow;
    assert.equal(stale[0].title, 'Stale Event', 'the older caller keeps its own result');

    assert.equal(getInitialEconomicCalendarData(), fresh, 'cache keeps the newer result');
    assert.equal(await fetchEconomicCalendarData(), fresh);
    assert.equal(stub.calls.length, 2);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('caller AbortSignal is forwarded to the request and aborts it', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  let requestSignal: AbortSignal | undefined;
  const stub = stubFetch(
    (call) =>
      new Promise<Response>((_resolve, reject) => {
        requestSignal = call.init?.signal ?? undefined;
        call.init?.signal?.addEventListener(
          'abort',
          () => reject(new Error('request aborted')),
          { once: true },
        );
      }),
  );
  try {
    const controller = new AbortController();
    const pending = fetchEconomicCalendarData({ signal: controller.signal });
    const rejection = assert.rejects(
      pending,
      (error: unknown) =>
        error instanceof EconomicCalendarError &&
        error.kind === 'failed' &&
        /aborted/.test(error.message),
    );
    await tick();
    assert.ok(requestSignal, 'a signal is passed to fetch');
    controller.abort();
    await tick();
    assert.equal(requestSignal?.aborted, true, 'caller abort aborts the request signal');
    await rejection;
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('an already-aborted caller signal rejects without fetching', async () => {
  resetLiveContexts();
  activateTestSession('broker-a');
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 0, items: [] }));
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      fetchEconomicCalendarData({ signal: controller.signal }),
      (error: unknown) =>
        error instanceof EconomicCalendarError && /aborted/.test(error.message),
    );
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('getEconomicCalendarCacheTime returns null after switching brokers', async () => {
  resetLiveContexts();
  clearEconomicCalendarCache();
  const stub = stubFetch(() => Response.json({ count: 1, items: [backendRow()] }));
  try {
    activateTestSession('broker-a');
    await fetchEconomicCalendarData();
    assert.ok(getEconomicCalendarCacheTime());
    activateTestSession('broker-b', 'https://services.broker-b.com/api/v2');
    assert.equal(getEconomicCalendarCacheTime(), null);
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('fetchToday does not overwrite the default weekly screen seed', async () => {
  resetLiveContexts();
  clearEconomicCalendarCache();
  const stub = stubFetch((call) =>
    Response.json({
      count: 1,
      items: [
        backendRow({
          title: call.url.includes('/calendar/today') ? 'Today Event' : 'Weekly Event',
        }),
      ],
    }),
  );
  try {
    activateTestSession('broker-a');
    const weekly = await fetchEconomicCalendarData();
    assert.equal(weekly[0].title, 'Weekly Event');
    assert.equal(getInitialEconomicCalendarData(), weekly);
    const today = await fetchTodayEconomicCalendarData();
    assert.equal(today[0].title, 'Today Event');
    assert.equal(getInitialEconomicCalendarData(), weekly);
    assert.equal(getInitialEconomicCalendarData()[0].title, 'Weekly Event');
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('empty calendar response is not pinned for TTL so a follow-up load fetches live rows', async () => {
  resetLiveContexts();
  setPublicBrokerContext(publicBrokerFixture('buldak'));
  clearEconomicCalendarCache();
  let callIndex = 0;
  const stub = stubFetch(() => {
    callIndex += 1;
    return callIndex === 1
      ? Response.json({ count: 0, items: [] })
      : Response.json({ count: 1, items: [backendRow({ title: 'Live CPI After Switch' })] });
  });
  try {
    const first = await fetchEconomicCalendarData();
    assert.deepEqual(first, []);
    assert.equal(stub.calls.length, 1);

    const second = await fetchEconomicCalendarData();
    assert.equal(stub.calls.length, 2, 'empty [] result must not block subsequent live fetches');
    assert.equal(second.length, 1);
    assert.equal(second[0].title, 'Live CPI After Switch');
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});

test('emitTcpBrokerSwitched clears cached calendar events so newly connected broker is queried', async () => {
  resetLiveContexts();
  setPublicBrokerContext(publicBrokerFixture('buldak'));
  clearEconomicCalendarCache();
  let callIndex = 0;
  const stub = stubFetch(() => {
    callIndex += 1;
    return Response.json({
      count: 1,
      items: [backendRow({ title: callIndex === 1 ? 'Before Bridge Switch' : 'After Bridge Switch' })],
    });
  });
  try {
    const first = await fetchEconomicCalendarData();
    assert.equal(first[0].title, 'Before Bridge Switch');
    assert.equal(stub.calls.length, 1);

    emitTcpBrokerSwitched('buldak');
    assert.deepEqual(getInitialEconomicCalendarData(), []);
    assert.equal(getEconomicCalendarCacheTime(), null);

    const second = await fetchEconomicCalendarData();
    assert.equal(stub.calls.length, 2);
    assert.equal(second[0].title, 'After Bridge Switch');
  } finally {
    stub.restore();
    resetLiveContexts();
  }
});
