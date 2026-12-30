// =============================================================================
// FILE: src/hooks/useCalendarApi.ts
//
// Session-scoped TanStack React Query v5 hooks for the A-to-Z `/api/v1`
// Calendar API:
//   - Lightweight `/calendar/summary` month-grid queries with silent
//     `prevMonth` and `nextMonth` prefetching
//   - Range `/calendar/events` queries with `AbortSignal` cancellation and
//     `AsyncStorage` cold-start hydration
//   - Optimistic create, update (`If-Match` version lock), delete, and RSVP
//     mutations with automatic snapshot rollback and `409 Conflict` surfacing
//   - Incremental `/calendar/sync` delta sync with `410 Gone` automatic full
//     re-sync recovery and persisted `syncToken`
//   - Calendar collections, full-text search, and user calendar settings
// =============================================================================

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  NO_ACTIVE_BROKER_CACHE_NAMESPACE,
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from '../query/authenticatedQueryScope';
import {
  CalendarApiError,
  calendarApi,
  createIdempotencyKey,
  type CalendarApiClient,
} from '../services/calendarApi';
import { calendarStorage, type CalendarStorage } from '../services/calendarStorage';
import type {
  AttendeeRsvpStatus,
  CalendarCollection,
  CalendarEventEntity,
  CalendarEventStatus,
  CalendarSummaryMap,
  CreateEventInput,
  RecurrenceEditScope,
  RsvpInput,
  UpdateEventInput,
} from '../types/calendar';
import { getEventSpanDates } from '../utils/calendarRecurrence';

// =============================================================================
// Session-Scoped Query Key Factory
// =============================================================================

export const CALENDAR_QUERY_ROOTS = {
  calendars: 'calendar:collections',
  settings: 'calendar:settings',
  summary: 'calendar:summary',
  events: 'calendar:events',
  event: 'calendar:event',
  search: 'calendar:search',
  invites: 'calendar:invites',
} as const;

function normalizeIdsKey(ids?: readonly string[]): string {
  if (!ids || ids.length === 0) return 'all';
  return [...new Set(ids)].sort().join(',');
}

export function getCalendarQueryKeys(cacheNamespace: string) {
  return {
    calendars: () => [CALENDAR_QUERY_ROOTS.calendars, cacheNamespace] as const,
    settings: () => [CALENDAR_QUERY_ROOTS.settings, cacheNamespace] as const,
    summary: (monthKey: string, tz: string, calendarIds?: readonly string[]) =>
      [CALENDAR_QUERY_ROOTS.summary, cacheNamespace, monthKey, tz, normalizeIdsKey(calendarIds)] as const,
    events: (
      monthKey: string,
      tz: string,
      calendarIds?: readonly string[],
      status?: CalendarEventStatus,
    ) =>
      [
        CALENDAR_QUERY_ROOTS.events,
        cacheNamespace,
        monthKey,
        tz,
        normalizeIdsKey(calendarIds),
        status ?? 'all',
      ] as const,
    event: (eventId: string) => [CALENDAR_QUERY_ROOTS.event, cacheNamespace, eventId] as const,
    search: (q: string, from?: string, to?: string, calendarIds?: readonly string[]) =>
      [
        CALENDAR_QUERY_ROOTS.search,
        cacheNamespace,
        q.trim(),
        from ?? '',
        to ?? '',
        normalizeIdsKey(calendarIds),
      ] as const,
    invites: (status?: AttendeeRsvpStatus) =>
      [CALENDAR_QUERY_ROOTS.invites, cacheNamespace, status ?? 'all'] as const,
  };
}

// =============================================================================
// Pure Optimistic & Delta-Sync Reducers (exported for deterministic unit tests)
// =============================================================================

function sortEventEntities(events: readonly CalendarEventEntity[]): CalendarEventEntity[] {
  return [...events].sort((a, b) => {
    if (a.isAllDay !== b.isAllDay) return a.isAllDay ? -1 : 1;
    const diff = Date.parse(a.startAt) - Date.parse(b.startAt);
    if (Number.isFinite(diff) && diff !== 0) return diff;
    return a.title.localeCompare(b.title);
  });
}

/** Inserts an optimistic event into an existing list (deduplicating by `id`). */
export function applyOptimisticEventCreate(
  existing: readonly CalendarEventEntity[],
  optimisticEvent: CalendarEventEntity,
): CalendarEventEntity[] {
  const withoutDup = existing.filter((item) => item.id !== optimisticEvent.id);
  return sortEventEntities([...withoutDup, optimisticEvent]);
}

/** Applies an optimistic field patch to a matching event (bumping local version). */
export function applyOptimisticEventUpdate(
  existing: readonly CalendarEventEntity[],
  eventId: string,
  patch: UpdateEventInput,
): CalendarEventEntity[] {
  const nowIso = new Date().toISOString();
  const next = existing.map((item) => {
    if (item.id !== eventId) return item;
    return {
      ...item,
      ...patch,
      attendees: item.attendees,
      reminders: patch.reminders ?? item.reminders,
      version: item.version + 1,
      updatedAt: nowIso,
    };
  });
  return sortEventEntities(next);
}

/** Removes an event (or whole series when `scope === 'all'`) optimistically. */
export function applyOptimisticEventDelete(
  existing: readonly CalendarEventEntity[],
  eventId: string,
  scope: RecurrenceEditScope = 'single',
): CalendarEventEntity[] {
  if (scope === 'all') {
    const target = existing.find((item) => item.id === eventId);
    const seriesId = target?.seriesId ?? eventId;
    return existing.filter((item) => item.id !== eventId && item.seriesId !== seriesId);
  }
  return existing.filter((item) => item.id !== eventId);
}

/** Updates a matching attendee's RSVP status optimistically. */
export function applyOptimisticRsvp(
  existing: readonly CalendarEventEntity[],
  eventId: string,
  match: { readonly attendeeId?: string; readonly email?: string },
  rsvp: RsvpInput,
): CalendarEventEntity[] {
  return existing.map((item) => {
    if (item.id !== eventId || !item.attendees) return item;
    const updatedAttendees = item.attendees.map((att) => {
      const matched =
        (match.attendeeId && att.id === match.attendeeId) ||
        (match.email && att.email.toLowerCase() === match.email.toLowerCase());
      if (!matched) return att;
      return {
        ...att,
        status: rsvp.status,
        note: rsvp.note ?? att.note,
      };
    });
    return { ...item, attendees: updatedAttendees };
  });
}

/** Applies one incremental `/calendar/sync` delta batch cleanly onto a list of events. */
export function applyDeltaSyncPatch(
  existing: readonly CalendarEventEntity[],
  delta: Readonly<{
    readonly created: readonly CalendarEventEntity[];
    readonly updated: readonly CalendarEventEntity[];
    readonly deletedIds: readonly string[];
  }>,
): CalendarEventEntity[] {
  const deletedSet = new Set(delta.deletedIds);
  const byId = new Map<string, CalendarEventEntity>();

  for (const item of existing) {
    if (!deletedSet.has(item.id) && !item.deletedAt) {
      byId.set(item.id, item);
    }
  }

  for (const created of delta.created) {
    if (deletedSet.has(created.id) || created.deletedAt) continue;
    const prev = byId.get(created.id);
    if (!prev || created.version >= prev.version) {
      byId.set(created.id, created);
    }
  }

  for (const updated of delta.updated) {
    if (deletedSet.has(updated.id) || updated.deletedAt) {
      byId.delete(updated.id);
      continue;
    }
    const prev = byId.get(updated.id);
    if (!prev || updated.version >= prev.version) {
      byId.set(updated.id, updated);
    }
  }

  return sortEventEntities([...byId.values()]);
}

/** Builds a lightweight `CalendarSummaryMap` directly from cached/optimistic events. */
export function buildSummaryFromEvents(
  events: readonly CalendarEventEntity[],
  displayTimeZone: string,
  defaultColor = '#347DFF',
): CalendarSummaryMap {
  const summary: Record<string, { count: number; colors: string[]; hasAllDay: boolean }> = {};
  for (const event of events) {
    if (event.deletedAt || event.status === 'cancelled') continue;
    const spanDates = getEventSpanDates(event, displayTimeZone);
    const color = event.color ?? defaultColor;
    for (const iso of spanDates) {
      let bucket = summary[iso];
      if (!bucket) {
        bucket = { count: 0, colors: [], hasAllDay: false };
        summary[iso] = bucket;
      }
      bucket.count += 1;
      if (event.isAllDay) bucket.hasAllDay = true;
      if (!bucket.colors.includes(color) && bucket.colors.length < 3) {
        bucket.colors.push(color);
      }
    }
  }
  return summary;
}

export interface ExecuteDeltaSyncOptions {
  readonly api?: CalendarApiClient;
  readonly storage?: CalendarStorage;
  readonly scopeNamespace: string;
  readonly tz: string;
  readonly signal?: AbortSignal;
  readonly maxPages?: number;
}

export interface DeltaSyncCycleResult {
  readonly created: readonly CalendarEventEntity[];
  readonly updated: readonly CalendarEventEntity[];
  readonly deletedIds: readonly string[];
  readonly nextSyncToken: string;
  readonly performedFullResync: boolean;
}

/**
 * Executes a full incremental delta-sync loop against `GET /calendar/sync`,
 * automatically recovering from `410 Gone` (expired `syncToken`) by clearing
 * the stored token and performing one clean full re-sync.
 */
export async function executeDeltaSyncCycle(
  options: ExecuteDeltaSyncOptions,
): Promise<DeltaSyncCycleResult> {
  const api = options.api ?? calendarApi;
  const storage = options.storage ?? calendarStorage;
  const maxPages = options.maxPages ?? 10;

  const snapshot = await storage.readSnapshot(options.scopeNamespace);
  let token: string | null = snapshot.syncToken;
  let performedFullResync = false;
  let retriedAfterGone = false;

  const created: CalendarEventEntity[] = [];
  const updated: CalendarEventEntity[] = [];
  const deletedIds: string[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    try {
      const response = await api.syncCalendar(
        { syncToken: token, tz: options.tz },
        { signal: options.signal },
      );
      const batch = response.data;
      created.push(...batch.created);
      updated.push(...batch.updated);
      deletedIds.push(...batch.deletedIds);
      token = batch.nextSyncToken;
      await storage.saveSyncToken(options.scopeNamespace, token);
      if (!batch.hasMore) {
        break;
      }
    } catch (err: unknown) {
      if (err instanceof CalendarApiError && err.isSyncTokenExpired && !retriedAfterGone) {
        // 410 Gone: purge expired syncToken and restart cleanly with full re-sync.
        retriedAfterGone = true;
        performedFullResync = true;
        token = null;
        created.length = 0;
        updated.length = 0;
        deletedIds.length = 0;
        await storage.saveSyncToken(options.scopeNamespace, null);
        continue;
      }
      throw err;
    }
  }

  return {
    created,
    updated,
    deletedIds,
    nextSyncToken: token ?? '',
    performedFullResync,
  };
}

// =============================================================================
// TanStack React Query Hooks
// =============================================================================

export function useCalendarsQuery(options?: { readonly enabled?: boolean }) {
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);
  const enabled =
    (options?.enabled ?? true) && cacheNamespace !== NO_ACTIVE_BROKER_CACHE_NAMESPACE;

  return useQuery<CalendarCollection[]>({
    queryKey: getCalendarQueryKeys(cacheNamespace).calendars(),
    enabled,
    staleTime: 5 * 60 * 1000,
    queryFn: ({ signal }) =>
      runSessionBoundQuery(cacheNamespace, async () => {
        const res = await calendarApi.listCalendars({ signal });
        void calendarStorage.writeSnapshot(cacheNamespace, { calendars: res.data });
        return res.data;
      }),
  });
}

// =============================================================================
// Optimistic Event CRUD & RSVP Mutations (with Rollback)
// =============================================================================

interface OptimisticRollbackContext {
  readonly eventSnapshots: Array<readonly [readonly unknown[], CalendarEventEntity[] | undefined]>;
  readonly summarySnapshots: Array<readonly [readonly unknown[], CalendarSummaryMap | undefined]>;
}

export function useCreateEventMutation(tz: string) {
  const queryClient = useQueryClient();
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  return useMutation<
    CalendarEventEntity,
    CalendarApiError,
    { readonly input: CreateEventInput; readonly idempotencyKey?: string },
    OptimisticRollbackContext
  >({
    mutationFn: async ({ input, idempotencyKey }) => {
      const res = await calendarApi.createEvent(input, {
        idempotencyKey: idempotencyKey ?? createIdempotencyKey(),
      });
      return res.data;
    },
    onMutate: async ({ input }) => {
      const eventsPrefix = [CALENDAR_QUERY_ROOTS.events, cacheNamespace];
      const summaryPrefix = [CALENDAR_QUERY_ROOTS.summary, cacheNamespace];
      await queryClient.cancelQueries({ queryKey: eventsPrefix });

      const eventSnapshots = queryClient.getQueriesData<CalendarEventEntity[]>({
        queryKey: eventsPrefix,
      });
      const summarySnapshots = queryClient.getQueriesData<CalendarSummaryMap>({
        queryKey: summaryPrefix,
      });

      const nowIso = new Date().toISOString();
      const optimisticEntity: CalendarEventEntity = {
        id: `optimistic-${createIdempotencyKey()}`,
        calendarId: input.calendarId,
        title: input.title,
        description: input.description,
        location: input.location,
        isAllDay: input.isAllDay,
        startAt: input.startAt,
        endAt: input.endAt,
        startDate: input.startDate,
        endDate: input.endDate,
        timezone: input.timezone,
        rrule: input.rrule,
        exDates: input.exDates,
        status: input.status ?? 'confirmed',
        color: input.color,
        reminders: input.reminders ?? [],
        tags: input.tags,
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      for (const [key, list] of eventSnapshots) {
        if (!list) continue;
        const nextList = applyOptimisticEventCreate(list, optimisticEntity);
        queryClient.setQueryData<CalendarEventEntity[]>(key, nextList);
      }

      const deltaSummary = buildSummaryFromEvents([optimisticEntity], tz);
      for (const [key, summary] of summarySnapshots) {
        if (!summary) continue;
        const merged: CalendarSummaryMap = { ...summary };
        for (const [day, item] of Object.entries(deltaSummary)) {
          const prev = merged[day];
          merged[day] = prev
            ? {
                count: prev.count + item.count,
                colors: [...new Set([...prev.colors, ...item.colors])].slice(0, 3),
                hasAllDay: prev.hasAllDay || item.hasAllDay,
              }
            : item;
        }
        queryClient.setQueryData<CalendarSummaryMap>(key, merged);
      }

      return { eventSnapshots, summarySnapshots };
    },
    onError: (_err, _vars, context) => {
      if (!context) return;
      for (const [key, data] of context.eventSnapshots) {
        queryClient.setQueryData(key, data);
      }
      for (const [key, data] of context.summarySnapshots) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: [CALENDAR_QUERY_ROOTS.events, cacheNamespace],
      });
      void queryClient.invalidateQueries({
        queryKey: [CALENDAR_QUERY_ROOTS.summary, cacheNamespace],
      });
    },
  });
}

export function useUpdateEventMutation() {
  const queryClient = useQueryClient();
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  return useMutation<
    CalendarEventEntity,
    CalendarApiError,
    {
      readonly eventId: string;
      readonly patch: UpdateEventInput;
      readonly scope?: RecurrenceEditScope;
      readonly expectedVersion?: number;
    },
    OptimisticRollbackContext
  >({
    mutationFn: async ({ eventId, patch, scope, expectedVersion }) => {
      const res = await calendarApi.updateEvent(eventId, patch, { scope, expectedVersion });
      return res.data;
    },
    onMutate: async ({ eventId, patch }) => {
      const eventsPrefix = [CALENDAR_QUERY_ROOTS.events, cacheNamespace];
      await queryClient.cancelQueries({ queryKey: eventsPrefix });

      const eventSnapshots = queryClient.getQueriesData<CalendarEventEntity[]>({
        queryKey: eventsPrefix,
      });

      for (const [key, list] of eventSnapshots) {
        if (!list) continue;
        queryClient.setQueryData<CalendarEventEntity[]>(
          key,
          applyOptimisticEventUpdate(list, eventId, patch),
        );
      }

      return { eventSnapshots, summarySnapshots: [] };
    },
    onError: (_err, _vars, context) => {
      if (!context) return;
      for (const [key, data] of context.eventSnapshots) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: [CALENDAR_QUERY_ROOTS.events, cacheNamespace],
      });
      void queryClient.invalidateQueries({
        queryKey: [CALENDAR_QUERY_ROOTS.summary, cacheNamespace],
      });
    },
  });
}

export function useDeleteEventMutation() {
  const queryClient = useQueryClient();
  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  return useMutation<
    void,
    CalendarApiError,
    { readonly eventId: string; readonly scope?: RecurrenceEditScope },
    OptimisticRollbackContext
  >({
    mutationFn: async ({ eventId, scope }) => {
      await calendarApi.deleteEvent(eventId, { scope });
    },
    onMutate: async ({ eventId, scope }) => {
      const eventsPrefix = [CALENDAR_QUERY_ROOTS.events, cacheNamespace];
      await queryClient.cancelQueries({ queryKey: eventsPrefix });

      const eventSnapshots = queryClient.getQueriesData<CalendarEventEntity[]>({
        queryKey: eventsPrefix,
      });

      for (const [key, list] of eventSnapshots) {
        if (!list) continue;
        queryClient.setQueryData<CalendarEventEntity[]>(
          key,
          applyOptimisticEventDelete(list, eventId, scope),
        );
      }

      return { eventSnapshots, summarySnapshots: [] };
    },
    onError: (_err, _vars, context) => {
      if (!context) return;
      for (const [key, data] of context.eventSnapshots) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: [CALENDAR_QUERY_ROOTS.events, cacheNamespace],
      });
      void queryClient.invalidateQueries({
        queryKey: [CALENDAR_QUERY_ROOTS.summary, cacheNamespace],
      });
    },
  });
}
