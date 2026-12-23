// =============================================================================
// FILE: src/hooks/useCalendarApi.test.ts
//
// Unit tests for optimistic CRUD/RSVP cache reducers, delta-sync patching,
// summary synthesis, and `410 Gone` automatic full re-sync recovery.
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { CalendarApiError, createCalendarApiClient } from '../services/calendarApi';
import { createCalendarStorage } from '../services/calendarStorage';
import type { CalendarEventEntity } from '../types/calendar';
import {
  applyDeltaSyncPatch,
  applyOptimisticEventCreate,
  applyOptimisticEventDelete,
  applyOptimisticEventUpdate,
  applyOptimisticRsvp,
  buildSummaryFromEvents,
  executeDeltaSyncCycle,
} from './useCalendarApi';

function makeEntity(overrides: Partial<CalendarEventEntity> = {}): CalendarEventEntity {
  return {
    id: 'e-1',
    calendarId: 'cal-1',
    title: 'London Open Briefing',
    isAllDay: false,
    startAt: '2026-12-22T08:00:00.000Z',
    endAt: '2026-12-22T09:00:00.000Z',
    timezone: 'UTC',
    status: 'confirmed',
    color: '#347DFF',
    reminders: [],
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

test('optimistic create, update, delete (single & series), and RSVP reducers mutate cleanly and preserve immutability', () => {
  const initial: readonly CalendarEventEntity[] = [
    makeEntity({
      id: 'series-1::2026-12-22',
      seriesId: 'series-1',
      title: 'Standup',
      attendees: [
        { id: 'a-1', email: 'me@desk.io', status: 'pending' },
      ],
    }),
    makeEntity({
      id: 'series-1::2026-12-23',
      seriesId: 'series-1',
      title: 'Standup',
      startAt: '2026-12-23T08:00:00.000Z',
      endAt: '2026-12-23T09:00:00.000Z',
    }),
  ];

  // Create
  const added = applyOptimisticEventCreate(
    initial,
    makeEntity({
      id: 'e-new',
      title: 'All-Day Holiday',
      isAllDay: true,
      startDate: '2026-12-22',
      endDate: '2026-12-22',
    }),
  );
  assert.equal(added.length, 3);
  assert.equal(added[0].id, 'e-new', 'All-day events sort before timed events');

  // Update
  const updated = applyOptimisticEventUpdate(added, 'e-new', { title: 'Updated Holiday' });
  assert.equal(updated.find((e) => e.id === 'e-new')?.title, 'Updated Holiday');
  assert.equal(updated.find((e) => e.id === 'e-new')?.version, 2);

  // RSVP
  const rsvped = applyOptimisticRsvp(
    updated,
    'series-1::2026-12-22',
    { email: 'ME@DESK.IO' },
    { status: 'accepted', note: 'Joining live' },
  );
  const att = rsvped.find((e) => e.id === 'series-1::2026-12-22')?.attendees?.[0];
  assert.equal(att?.status, 'accepted');
  assert.equal(att?.note, 'Joining live');

  // Delete single occurrence vs all occurrences in series
  const deletedSingle = applyOptimisticEventDelete(rsvped, 'series-1::2026-12-22', 'single');
  assert.equal(deletedSingle.length, 2);
  const deletedSeries = applyOptimisticEventDelete(rsvped, 'series-1::2026-12-22', 'all');
  assert.deepEqual(deletedSeries.map((e) => e.id), ['e-new']);
});

test('applyDeltaSyncPatch merges newer versions, ignores stale versions, removes deletedIds, and builds multi-day summary', () => {
  const existing = [
    makeEntity({ id: 'e-keep', version: 2, title: 'Keep v2' }),
    makeEntity({ id: 'e-del', version: 1, title: 'Delete Me' }),
  ];

  const merged = applyDeltaSyncPatch(existing, {
    created: [
      makeEntity({
        id: 'e-span',
        isAllDay: true,
        startAt: '2026-12-24T00:00:00.000Z',
        endAt: '2026-12-25T23:59:59.999Z',
        startDate: '2026-12-24',
        endDate: '2026-12-25',
        color: '#10B981',
      }),
    ],
    updated: [
      makeEntity({ id: 'e-keep', version: 1, title: 'Stale v1 Must Be Ignored' }),
      makeEntity({ id: 'e-keep', version: 3, title: 'Fresh v3 Wins' }),
    ],
    deletedIds: ['e-del'],
  });

  assert.deepEqual(merged.map((e) => e.id), ['e-span', 'e-keep']);
  assert.equal(merged.find((e) => e.id === 'e-keep')?.title, 'Fresh v3 Wins');

  const summary = buildSummaryFromEvents(merged, 'UTC');
  assert.deepEqual(summary['2026-12-24'], { count: 1, colors: ['#10B981'], hasAllDay: true });
  assert.deepEqual(summary['2026-12-25'], { count: 1, colors: ['#10B981'], hasAllDay: true });
  assert.deepEqual(summary['2026-12-22'], { count: 1, colors: ['#347DFF'], hasAllDay: false });
});

test('executeDeltaSyncCycle handles multi-page sync and automatically recovers from 410 Gone expired syncToken', async () => {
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

  await storage.saveSyncToken('scope-sync', 'expired-token-0');

  const requestedTokens: Array<string | null> = [];
  const api = createCalendarApiClient({
    sleep: async () => undefined,
    transport: async (req) => {
      const url = new URL(`https://local${req.endpoint}`);
      const tok = url.searchParams.get('syncToken');
      requestedTokens.push(tok);

      if (tok === 'expired-token-0') {
        return new Response(
          JSON.stringify({ error: { code: 'SYNC_TOKEN_EXPIRED', message: 'Expired' } }),
          { status: 410, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (tok === null) {
        return new Response(
          JSON.stringify({
            data: {
              created: [makeEntity({ id: 'full-1' })],
              updated: [],
              deletedIds: [],
              nextSyncToken: 'page-2-token',
              hasMore: true,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            created: [makeEntity({ id: 'full-2' })],
            updated: [],
            deletedIds: ['removed-9'],
            nextSyncToken: 'final-token-99',
            hasMore: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  const result = await executeDeltaSyncCycle({
    api,
    storage,
    scopeNamespace: 'scope-sync',
    tz: 'UTC',
  });

  assert.equal(result.performedFullResync, true);
  assert.deepEqual(requestedTokens, ['expired-token-0', null, 'page-2-token']);
  assert.deepEqual(
    result.created.map((e) => e.id),
    ['full-1', 'full-2'],
  );
  assert.deepEqual(result.deletedIds, ['removed-9']);
  assert.equal(result.nextSyncToken, 'final-token-99');

  const persisted = await storage.readSnapshot('scope-sync');
  assert.equal(persisted.syncToken, 'final-token-99');

  // Verify non-410 error propagates cleanly
  const failingApi = createCalendarApiClient({
    maxRetries: 0,
    transport: async () =>
      new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Denied' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  await assert.rejects(
    () =>
      executeDeltaSyncCycle({
        api: failingApi,
        storage,
        scopeNamespace: 'scope-sync',
        tz: 'UTC',
      }),
    (err: unknown) => err instanceof CalendarApiError && err.status === 403,
  );
});
