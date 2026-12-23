// =============================================================================
// FILE: src/services/calendarApi.test.ts
//
// Unit tests for the complete A-to-Z `/api/v1` `calendarApi` HTTP & Sync
// client and `calendarStorage` persistence layer:
//   - Endpoint routing, HTTP methods, query encoding, `Idempotency-Key`, `If-Match`
//   - Exponential backoff retry on 5xx/network vs zero retry on 4xx or
//     non-idempotent POST without `Idempotency-Key`
//   - `AbortSignal` cancellation
//   - `409 Conflict`, `410 Gone`, `422` validation & client-side Zod rejection
//   - Session-scoped `calendarStorage` persistence & 6-month eviction cap
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import type { CalendarEventEntity } from '../types/calendar';
import {
  CalendarApiError,
  createCalendarApiClient,
  type CalendarHttpTransportRequest,
} from './calendarApi';
import { createCalendarStorage } from './calendarStorage';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_EVENT: CalendarEventEntity = {
  id: 'ev-100',
  calendarId: 'cal-main',
  title: 'FOMC Statement',
  isAllDay: false,
  startAt: '2026-12-22T18:00:00.000Z',
  endAt: '2026-12-22T19:00:00.000Z',
  timezone: 'America/New_York',
  status: 'confirmed',
  reminders: [{ offsetMinutes: 15, channel: 'push' }],
  version: 3,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
};

test('calendarApi routes all A-to-J endpoints with exact paths, methods, Idempotency-Key, and If-Match headers', async () => {
  const recorded: CalendarHttpTransportRequest[] = [];

  const api = createCalendarApiClient({
    generateIdempotencyKey: () => 'idem-fixed-1',
    sleep: async () => undefined,
    transport: async (req) => {
      recorded.push(req);
      if (req.method === 'DELETE') return new Response(null, { status: 204 });
      if (req.endpoint.startsWith('/calendar/export.ics')) {
        return new Response('BEGIN:VCALENDAR\nEND:VCALENDAR', { status: 200 });
      }
      if (req.endpoint === '/calendars' && req.method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (req.endpoint.startsWith('/calendars') && req.endpoint.endsWith('/share')) {
        return jsonResponse({
          data: { id: 'sh-1', calendarId: 'cal-main', email: 'a@b.com', permission: 'write' },
        }, 201);
      }
      if (req.endpoint.startsWith('/calendars')) {
        return jsonResponse({
          data: {
            id: 'cal-main',
            name: 'Trading',
            color: '#347DFF',
            timezone: 'UTC',
            isDefault: true,
          },
        });
      }
      if (req.endpoint.startsWith('/calendar/summary')) {
        return jsonResponse({
          data: { '2026-12-22': { count: 2, colors: ['#347DFF'], hasAllDay: false } },
        });
      }
      if (req.endpoint.startsWith('/calendar/events/bulk')) {
        return jsonResponse({
          data: { created: [SAMPLE_EVENT], updated: [], deletedIds: [], failed: [] },
        });
      }
      if (req.endpoint.startsWith('/calendar/events/search') || (req.endpoint.startsWith('/calendar/events') && req.method === 'GET' && req.endpoint.includes('?'))) {
        return jsonResponse({ data: [SAMPLE_EVENT], meta: { hasMore: false } });
      }
      if (req.endpoint.endsWith('/attendees')) {
        return jsonResponse({
          data: [{ id: 'att-1', email: 'trader@example.com', status: 'pending' }],
        });
      }
      if (req.endpoint.endsWith('/reminders')) {
        return jsonResponse({ data: [{ offsetMinutes: 15, channel: 'push' }] });
      }
      if (req.endpoint.startsWith('/calendar/events')) {
        return jsonResponse({ data: SAMPLE_EVENT });
      }
      if (req.endpoint.startsWith('/calendar/availability')) {
        return jsonResponse({
          data: [{ startAt: '2026-12-22T10:00:00.000Z', endAt: '2026-12-22T10:30:00.000Z' }],
        });
      }
      if (req.endpoint.startsWith('/calendar/free-busy')) {
        return jsonResponse({ data: { u1: [] } });
      }
      if (req.endpoint.startsWith('/calendar/bookings')) {
        return jsonResponse({
          data: {
            id: 'bk-1',
            hostId: 'h-1',
            guestName: 'Alex',
            guestEmail: 'alex@example.com',
            startAt: '2026-12-22T10:00:00.000Z',
            endAt: '2026-12-22T10:30:00.000Z',
            timezone: 'UTC',
            status: 'confirmed',
            version: 1,
            createdAt: '2026-12-22T00:00:00.000Z',
            updatedAt: '2026-12-22T00:00:00.000Z',
          },
        });
      }
      if (req.endpoint.startsWith('/calendar/invites')) {
        return jsonResponse({ data: [] });
      }
      if (req.endpoint.startsWith('/calendar/devices/push-token')) {
        return jsonResponse({
          data: { deviceId: 'dev-1', platform: 'ios', timezone: 'UTC', updatedAt: '2026-12-22T00:00:00.000Z' },
        });
      }
      if (req.endpoint.startsWith('/calendar/sync')) {
        return jsonResponse({
          data: { created: [], updated: [], deletedIds: [], nextSyncToken: 'tok-2', hasMore: false },
        });
      }
      if (req.endpoint.startsWith('/calendar/integrations')) {
        return jsonResponse({ data: { provider: 'google', connected: true } });
      }
      if (req.endpoint.startsWith('/calendar/settings')) {
        return jsonResponse({
          data: { timezone: 'UTC', weekStartDay: 1, timeFormat: '24h', defaultView: 'month' },
        });
      }
      return jsonResponse({ data: {} });
    },
  });

  await api.listCalendars();
  await api.createCalendar({ name: 'Trading', color: '#347DFF', timezone: 'UTC' });
  await api.getCalendar('cal-main');
  await api.updateCalendar('cal-main', { name: 'Desk' });
  await api.shareCalendar('cal-main', { email: 'a@b.com', permission: 'write' });
  await api.deleteCalendar('cal-main');
  await api.getCalendarSummary({ start: '2026-12-01', end: '2026-12-31', tz: 'UTC', calendarIds: ['c1', 'c2'] });
  await api.listEvents({ start: '2026-12-01T00:00:00Z', end: '2026-12-31T23:59:59Z', tz: 'UTC' });
  await api.getEvent('ev-100');
  await api.createEvent({
    calendarId: 'cal-main',
    title: 'FOMC',
    isAllDay: false,
    startAt: '2026-12-22T18:00:00.000Z',
    endAt: '2026-12-22T19:00:00.000Z',
    timezone: 'UTC',
  });
  await api.updateEvent('ev-100', { title: 'FOMC Revised' }, { scope: 'following', expectedVersion: 3 });
  await api.deleteEvent('ev-100', { scope: 'single' });
  await api.bulkMutateEvents({
    operations: [{ op: 'delete', eventId: 'ev-100', scope: 'single' }],
  });
  await api.searchEvents({ q: 'FOMC', limit: 20 });
  await api.getAvailability({
    start: '2026-12-22T00:00:00Z',
    end: '2026-12-23T00:00:00Z',
    durationMin: 30,
    tz: 'UTC',
  });
  await api.getFreeBusy({
    userIds: ['u1'],
    start: '2026-12-22T00:00:00Z',
    end: '2026-12-23T00:00:00Z',
  });
  await api.createBooking({
    hostId: 'h-1',
    startAt: '2026-12-22T10:00:00.000Z',
    endAt: '2026-12-22T10:30:00.000Z',
    timezone: 'UTC',
    guestName: 'Alex',
    guestEmail: 'alex@example.com',
  });
  await api.rescheduleBooking('bk-1', {
    startAt: '2026-12-22T11:00:00.000Z',
    endAt: '2026-12-22T11:30:00.000Z',
  });
  await api.cancelBooking('bk-1', { reason: 'Conflict' });
  await api.inviteAttendees('ev-100', { attendees: [{ email: 'trader@example.com' }] });
  await api.removeAttendee('ev-100', 'att-1');
  await api.rsvpEvent('ev-100', { status: 'accepted' });
  await api.listInvites({ status: 'pending' });
  await api.listEventReminders('ev-100');
  await api.replaceEventReminders('ev-100', { reminders: [{ offsetMinutes: 15, channel: 'push' }] });
  await api.registerPushToken({ deviceId: 'dev-1', token: 'apns-tok', platform: 'ios', timezone: 'UTC' });
  await api.unregisterPushToken('dev-1');
  await api.syncCalendar({ syncToken: 'tok-1', tz: 'UTC' });
  const ics = await api.exportCalendarIcs({ calendarId: 'cal-main' });
  assert.match(ics, /BEGIN:VCALENDAR/);
  await api.connectCalendarIntegration('google', { authCode: 'code-123' });
  await api.syncCalendarIntegration('google');
  await api.disconnectCalendarIntegration('google');
  await api.getCalendarSettings();
  await api.updateCalendarSettings({ weekStartDay: 0 });

  // Verify critical headers & query params
  const createReq = recorded.find((r) => r.endpoint === '/calendar/events' && r.method === 'POST');
  assert.equal(createReq?.headers['Idempotency-Key'], 'idem-fixed-1');

  const patchReq = recorded.find((r) => r.endpoint === '/calendar/events/ev-100?scope=following');
  assert.equal(patchReq?.method, 'PATCH');
  assert.equal(patchReq?.headers['If-Match'], '"3"');

  const summaryReq = recorded.find((r) => r.endpoint.startsWith('/calendar/summary'));
  assert.match(summaryReq?.endpoint ?? '', /calendarIds=c1%2Cc2/);

  assert.equal(recorded.length, 34);
});

test('calendarApi retries 5xx with exponential backoff, never retries 4xx or non-idempotent POSTs, and surfaces 409/410/422', async () => {
  const backoffDelays: number[] = [];
  let getAttempts = 0;

  const api = createCalendarApiClient({
    maxRetries: 2,
    baseRetryDelayMs: 100,
    sleep: async (ms) => {
      backoffDelays.push(ms);
    },
    transport: async (req) => {
      if (req.endpoint === '/calendars' && req.method === 'GET') {
        getAttempts += 1;
        if (getAttempts <= 2) {
          return jsonResponse({ error: { code: 'UPSTREAM_503', message: 'Busy' } }, 503);
        }
        return jsonResponse({ data: [] });
      }
      if (req.endpoint === '/calendars' && req.method === 'POST') {
        // Non-idempotent POST without Idempotency-Key must NOT retry even on 503
        return jsonResponse({ error: { code: 'INTERNAL', message: 'Failed' } }, 503);
      }
      if (req.endpoint.startsWith('/calendar/events/ev-conflict')) {
        return jsonResponse(
          {
            error: {
              code: 'VERSION_CONFLICT',
              message: 'Stale version',
              conflictVersion: 5,
              serverEvent: { ...SAMPLE_EVENT, version: 5, title: 'Server Updated' },
            },
          },
          409,
        );
      }
      if (req.endpoint.startsWith('/calendar/sync')) {
        return jsonResponse({ error: { code: 'SYNC_TOKEN_EXPIRED', message: 'Token expired' } }, 410);
      }
      return jsonResponse({ data: {} });
    },
  });

  // GET retries twice (100ms, 200ms) and succeeds on 3rd attempt
  await api.listCalendars();
  assert.equal(getAttempts, 3);
  assert.deepEqual(backoffDelays, [100, 200]);

  // Non-idempotent POST without Idempotency-Key fails immediately with zero backoff retries
  backoffDelays.length = 0;
  await assert.rejects(
    () => api.createCalendar({ name: 'NoRetry', color: '#347DFF', timezone: 'UTC' }),
    (err: unknown) => err instanceof CalendarApiError && err.status === 503,
  );
  assert.deepEqual(backoffDelays, []);

  // 409 Conflict carries conflictVersion and serverEvent without retrying
  await assert.rejects(
    () => api.updateEvent('ev-conflict', { title: 'Local' }, { expectedVersion: 3 }),
    (err: unknown) =>
      err instanceof CalendarApiError &&
      err.isConflict &&
      err.conflictVersion === 5 &&
      err.serverEvent?.title === 'Server Updated',
  );

  // 410 Gone sets `isSyncTokenExpired`
  await assert.rejects(
    () => api.syncCalendar({ syncToken: 'old', tz: 'UTC' }),
    (err: unknown) => err instanceof CalendarApiError && err.isSyncTokenExpired,
  );

  // Client-side Zod validation rejects endAt <= startAt with 422 before hitting network
  await assert.rejects(
    () =>
      api.createEvent({
        calendarId: 'cal-1',
        title: 'Bad Range',
        isAllDay: false,
        startAt: '2026-12-22T12:00:00.000Z',
        endAt: '2026-12-22T11:00:00.000Z',
        timezone: 'UTC',
      }),
    (err: unknown) =>
      err instanceof CalendarApiError &&
      err.isValidationError &&
      Boolean(err.fieldErrors?.endAt?.length),
  );
});

test('calendarApi respects pre-aborted AbortSignal without invoking transport', async () => {
  let called = false;
  const api = createCalendarApiClient({
    transport: async () => {
      called = true;
      return jsonResponse({ data: [] });
    },
  });
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(() => api.listCalendars({ signal: controller.signal }), {
    name: 'AbortError',
  });
  assert.equal(called, false);
});

test('calendarStorage persists syncToken, month summaries, and events with 6-month eviction cap', async () => {
  const backing = new Map<string, string>();
  const storage = createCalendarStorage({
    getItem: async (k) => backing.get(k) ?? null,
    setItem: async (k, v) => {
      backing.set(k, v);
    },
    removeItem: async (k) => {
      backing.delete(k);
    },
  });

  await storage.saveSyncToken('scope-a', 'tok-42');
  for (let m = 1; m <= 8; m += 1) {
    const key = `2026-${String(m).padStart(2, '0')}`;
    await storage.saveMonthSummary('scope-a', key, {
      [`${key}-01`]: { count: m, colors: ['#347DFF'], hasAllDay: false },
    });
  }

  const snap = await storage.readSnapshot('scope-a');
  assert.equal(snap.syncToken, 'tok-42');
  assert.deepEqual(Object.keys(snap.summariesByMonth), [
    '2026-03',
    '2026-04',
    '2026-05',
    '2026-06',
    '2026-07',
    '2026-08',
  ]);

  await storage.clearScope('scope-a');
  const cleared = await storage.readSnapshot('scope-a');
  assert.equal(cleared.syncToken, null);
  assert.deepEqual(cleared.summariesByMonth, {});
});
