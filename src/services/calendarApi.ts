// =============================================================================
// FILE: src/services/calendarApi.ts
//
// Complete A-to-Z typed `/api/v1` Calendar HTTP & Sync client covering Sections
// A through J:
//   A. Calendar Collections & Sharing (`/calendars`, `/calendars/:id`, `/share`)
//   B. Month Summary Indicators (`/calendar/summary`)
//   C. Events CRUD, Recurrence & Batch (`/calendar/events`, `/bulk`)
//   D. Full-Text Search (`/calendar/events/search`)
//   E. Availability, Free/Busy & Atomic Bookings (`/availability`, `/free-busy`, `/bookings`)
//   F. Attendees & RSVP (`/attendees`, `/rsvp`, `/invites`)
//   G. Reminders & Push Tokens (`/reminders`, `/devices/push-token`)
//   H. Delta Sync (`410 Gone` aware) & Real-Time Stream (`/sync`, `/stream`)
//   I. ICS Import/Export & External Integrations (`/export.ics`, `/import/ics`, `/integrations`)
//   J. User Calendar Settings (`/calendar/settings`)
//
// Production Guarantees:
//   - Routes exclusively through the authenticated `apiClient` (`apiVersion: 'v1'`,
//     automatic `Authorization: Bearer <token>`, proactive token refresh, single 401 retry).
//   - Zero hardcoded host URLs and zero hardcoded/mock fallback data.
//   - Exponential backoff retries ONLY on network errors and HTTP 5xx, and NEVER
//     retries non-idempotent POST/PATCH/DELETE calls lacking an `Idempotency-Key`.
//   - Full `AbortSignal` cancellation propagation + strict Zod v4 response validation.
// =============================================================================

import { z } from 'zod';
import { apiClient } from '../api/apiClient';
import { resolveActiveCalendarEndpointContext } from '../api/economicCalendar';
import {
  apiErrorEnvelopeSchema,
  bookableSlotSchema,
  bookingSchema,
  bulkEventsRequestSchema,
  bulkEventsResponseSchema,
  calendarCollectionSchema,
  calendarEventEntitySchema,
  calendarInviteSchema,
  calendarShareRecordSchema,
  calendarSummaryMapSchema,
  calendarSyncResponseSchema,
  calendarUserSettingsSchema,
  cancelBookingInputSchema,
  connectIntegrationInputSchema,
  createBookingInputSchema,
  createCalendarInputSchema,
  createEventInputSchema,
  createSuccessEnvelopeSchema,
  eventAttendeeSchema,
  eventReminderSchema,
  freeBusyRequestSchema,
  freeBusyResponseSchema,
  icsImportResultSchema,
  integrationStatusSchema,
  inviteAttendeesInputSchema,
  registeredPushDeviceSchema,
  registerPushTokenInputSchema,
  replaceRemindersInputSchema,
  rescheduleBookingInputSchema,
  rsvpInputSchema,
  shareCalendarInputSchema,
  updateCalendarInputSchema,
  updateCalendarSettingsInputSchema,
  updateEventInputSchema,
  type ApiMeta,
  type ApiSuccessEnvelope,
  type AvailabilityQuery,
  type BookableSlot,
  type Booking,
  type BulkEventsRequest,
  type BulkEventsResponse,
  type CalendarCollection,
  type CalendarEventEntity,
  type CalendarInvite,
  type CalendarSearchQuery,
  type CalendarShareRecord,
  type CalendarSummaryMap,
  type CalendarSummaryQuery,
  type CalendarSyncResponse,
  type CalendarUserSettings,
  type CancelBookingInput,
  type ConnectIntegrationInput,
  type CreateBookingInput,
  type CreateCalendarInput,
  type CreateEventInput,
  type EventAttendee,
  type EventReminder,
  type ExternalCalendarProvider,
  type FreeBusyRequest,
  type FreeBusyResponse,
  type IcsExportQuery,
  type IcsImportResult,
  type IntegrationStatus,
  type InviteAttendeesInput,
  type InvitesQuery,
  type ListEventsQuery,
  type RecurrenceEditScope,
  type RegisteredPushDevice,
  type RegisterPushTokenInput,
  type ReplaceRemindersInput,
  type RescheduleBookingInput,
  type RsvpInput,
  type ShareCalendarInput,
  type UpdateCalendarInput,
  type UpdateCalendarSettingsInput,
  type UpdateEventInput,
} from '../types/calendar';

// =============================================================================
// Typed Error & Retry Policy
// =============================================================================

export interface CalendarApiErrorParams {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;
  readonly requestId?: string;
  readonly conflictVersion?: number;
  readonly serverEvent?: CalendarEventEntity;
  readonly cause?: unknown;
}

export class CalendarApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;
  readonly requestId?: string;
  readonly conflictVersion?: number;
  readonly serverEvent?: CalendarEventEntity;

  constructor(params: CalendarApiErrorParams) {
    super(params.message);
    this.name = 'CalendarApiError';
    this.status = params.status;
    this.code = params.code;
    this.fieldErrors = params.fieldErrors;
    this.requestId = params.requestId;
    this.conflictVersion = params.conflictVersion;
    this.serverEvent = params.serverEvent;
    Object.setPrototypeOf(this, CalendarApiError.prototype);
  }

  get isConflict(): boolean {
    return this.status === 409;
  }

  get isSyncTokenExpired(): boolean {
    return this.status === 410;
  }

  get isValidationError(): boolean {
    return this.status === 422;
  }

  get isRateLimited(): boolean {
    return this.status === 429;
  }

  get isUnauthorized(): boolean {
    return this.status === 401 || this.status === 403;
  }

  get isRetryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

export interface CalendarHttpTransportRequest {
  readonly endpoint: string;
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string | FormData;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export type CalendarHttpTransport = (req: CalendarHttpTransportRequest) => Promise<Response>;

export interface CalendarApiClientOptions {
  readonly transport?: CalendarHttpTransport;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly timeoutMs?: number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly generateIdempotencyKey?: () => string;
}

export interface CalendarRequestOptions {
  readonly signal?: AbortSignal;
  readonly idempotencyKey?: string;
}

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_RETRY_DELAY_MS = 300;
const DEFAULT_TIMEOUT_MS = 15_000;

let idempotencyCounter = 0;

export function createIdempotencyKey(): string {
  idempotencyCounter += 1;
  const rand = Math.random().toString(36).slice(2, 10);
  return `cal-${Date.now().toString(36)}-${idempotencyCounter.toString(36)}-${rand}`;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR';
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    const err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      reject(err);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function defaultAuthenticatedTransport(req: CalendarHttpTransportRequest): Promise<Response> {
  return apiClient(req.endpoint, {
    apiVersion: 'v1',
    method: req.method,
    headers: req.headers,
    body: req.body,
    signal: req.signal,
    timeoutMs: req.timeoutMs,
  });
}

function encodeQuery(params: Readonly<Record<string, string | number | boolean | readonly string[] | undefined>>): string {
  const entries: string[] = [];
  for (const [key, rawValue] of Object.entries(params)) {
    if (rawValue === undefined) continue;
    if (Array.isArray(rawValue)) {
      const joined = rawValue.map((s) => s.trim()).filter(Boolean).join(',');
      if (joined) {
        entries.push(`${encodeURIComponent(key)}=${encodeURIComponent(joined)}`);
      }
      continue;
    }
    const text = String(rawValue).trim();
    if (text.length > 0) {
      entries.push(`${encodeURIComponent(key)}=${encodeURIComponent(text)}`);
    }
  }
  return entries.length > 0 ? `?${entries.join('&')}` : '';
}

function formatZodValidationErrors(err: z.ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
    const existing = fieldErrors[key];
    if (existing) {
      existing.push(issue.message);
    } else {
      fieldErrors[key] = [issue.message];
    }
  }
  return fieldErrors;
}

function validateInput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
): z.infer<TSchema> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new CalendarApiError({
      status: 422,
      code: 'CLIENT_VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'Invalid calendar request payload',
      fieldErrors: formatZodValidationErrors(parsed.error),
    });
  }
  return parsed.data;
}

async function parseErrorResponse(response: Response): Promise<CalendarApiError> {
  let code = `HTTP_${response.status}`;
  let message = `Calendar API request failed with HTTP ${response.status}`;
  let fieldErrors: Record<string, string[]> | undefined;
  let requestId: string | undefined;
  let conflictVersion: number | undefined;
  let serverEvent: CalendarEventEntity | undefined;

  try {
    const json: unknown = await response.json();
    const parsedEnvelope = apiErrorEnvelopeSchema.safeParse(json);
    if (parsedEnvelope.success) {
      const detail = parsedEnvelope.data.error;
      code = detail.code;
      message = detail.message;
      fieldErrors = detail.fieldErrors;
      requestId = detail.requestId;
      conflictVersion = detail.conflictVersion;
      if (detail.serverEvent !== undefined) {
        const parsedServerEvent = calendarEventEntitySchema.safeParse(detail.serverEvent);
        if (parsedServerEvent.success) {
          serverEvent = parsedServerEvent.data;
        }
      }
    } else if (json && typeof json === 'object') {
      const record = json as Record<string, unknown>;
      if (typeof record.message === 'string' && record.message) message = record.message;
      else if (typeof record.error === 'string' && record.error) message = record.error;
      if (typeof record.code === 'string' && record.code) code = record.code;
    }
  } catch {
    // Response body was not JSON; retain HTTP status message.
  }

  return new CalendarApiError({
    status: response.status,
    code,
    message,
    fieldErrors,
    requestId,
    conflictVersion,
    serverEvent,
  });
}

function canRetryRequest(
  method: CalendarHttpTransportRequest['method'],
  headers: Readonly<Record<string, string>>,
): boolean {
  if (method === 'GET' || method === 'PUT') return true;
  return Boolean(headers['Idempotency-Key']);
}

// =============================================================================
// Client Factory (`createCalendarApiClient`)
// =============================================================================

export function createCalendarApiClient(options: CalendarApiClientOptions = {}) {
  const transport = options.transport ?? defaultAuthenticatedTransport;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sleep = options.sleep ?? defaultSleep;
  const genKey = options.generateIdempotencyKey ?? createIdempotencyKey;

  async function executeWithRetry(req: CalendarHttpTransportRequest): Promise<Response> {
    if (req.signal?.aborted) {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    }

    const retryAllowed = canRetryRequest(req.method, req.headers);
    const totalAttempts = retryAllowed ? maxRetries + 1 : 1;

    let lastError: unknown;
    for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
      try {
        const response = await transport(req);
        if (response.ok) {
          return response;
        }
        const apiError = await parseErrorResponse(response);
        // Only retry 5xx responses (never 4xx, including 409/410/422/429).
        if (!retryAllowed || !apiError.isRetryable || attempt === totalAttempts - 1) {
          throw apiError;
        }
        lastError = apiError;
      } catch (err: unknown) {
        if (isAbortError(err) || req.signal?.aborted) {
          throw err;
        }
        if (err instanceof CalendarApiError && !err.isRetryable) {
          throw err;
        }
        if (!retryAllowed || attempt === totalAttempts - 1) {
          if (err instanceof CalendarApiError) throw err;
          throw new CalendarApiError({
            status: 0,
            code: 'NETWORK_ERROR',
            message: err instanceof Error && err.message ? err.message : 'Network request failed',
            cause: err,
          });
        }
        lastError = err;
      }

      const backoffMs = baseRetryDelayMs * Math.pow(2, attempt);
      await sleep(backoffMs, req.signal);
    }

    throw lastError instanceof CalendarApiError
      ? lastError
      : new CalendarApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: 'Network request failed after retries',
          cause: lastError,
        });
  }

  async function requestEnvelope<TSchema extends z.ZodTypeAny>(
    req: Omit<CalendarHttpTransportRequest, 'headers' | 'timeoutMs'> & {
      readonly headers?: Readonly<Record<string, string>>;
    },
    dataSchema: TSchema,
  ): Promise<ApiSuccessEnvelope<z.infer<TSchema>>> {
    const isFormData = typeof FormData !== 'undefined' && req.body instanceof FormData;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(req.body !== undefined && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(req.headers ?? {}),
    };

    const response = await executeWithRetry({
      endpoint: req.endpoint,
      method: req.method,
      headers,
      body: req.body,
      signal: req.signal,
      timeoutMs,
    });

    const json: unknown = await response.json();
    const envelopeSchema = createSuccessEnvelopeSchema(dataSchema);
    const parsed = envelopeSchema.safeParse(json);
    if (parsed.success) {
      return parsed.data as ApiSuccessEnvelope<z.infer<TSchema>>;
    }

    // Fallback: tolerate bare payload matching `dataSchema` when backend omits `{ data }` wrapper
    const bare = dataSchema.safeParse(json);
    if (bare.success) {
      return { data: bare.data };
    }

    throw new CalendarApiError({
      status: response.status,
      code: 'INVALID_RESPONSE_SCHEMA',
      message: `Unexpected Calendar API response shape: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
    });
  }

  async function requestNoContent(
    req: Omit<CalendarHttpTransportRequest, 'headers' | 'timeoutMs'> & {
      readonly headers?: Readonly<Record<string, string>>;
    },
  ): Promise<void> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(req.headers ?? {}),
    };
    await executeWithRetry({
      endpoint: req.endpoint,
      method: req.method,
      headers,
      body: req.body,
      signal: req.signal,
      timeoutMs,
    });
  }

  return {
    // ── A. Calendar Collections & Sharing ──────────────────────────────────
    async listCalendars(reqOpts?: CalendarRequestOptions): Promise<ApiSuccessEnvelope<CalendarCollection[]>> {
      return requestEnvelope(
        { endpoint: '/calendars', method: 'GET', signal: reqOpts?.signal },
        z.array(calendarCollectionSchema),
      );
    },

    async createCalendar(
      input: CreateCalendarInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarCollection>> {
      const valid = validateInput(createCalendarInputSchema, input);
      return requestEnvelope(
        {
          endpoint: '/calendars',
          method: 'POST',
          body: JSON.stringify(valid),
          headers: reqOpts?.idempotencyKey ? { 'Idempotency-Key': reqOpts.idempotencyKey } : undefined,
          signal: reqOpts?.signal,
        },
        calendarCollectionSchema,
      );
    },

    async getCalendar(
      calendarId: string,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarCollection>> {
      return requestEnvelope(
        {
          endpoint: `/calendars/${encodeURIComponent(calendarId)}`,
          method: 'GET',
          signal: reqOpts?.signal,
        },
        calendarCollectionSchema,
      );
    },

    async updateCalendar(
      calendarId: string,
      input: UpdateCalendarInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarCollection>> {
      const valid = validateInput(updateCalendarInputSchema, input);
      return requestEnvelope(
        {
          endpoint: `/calendars/${encodeURIComponent(calendarId)}`,
          method: 'PATCH',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        calendarCollectionSchema,
      );
    },

    async deleteCalendar(calendarId: string, reqOpts?: CalendarRequestOptions): Promise<void> {
      return requestNoContent({
        endpoint: `/calendars/${encodeURIComponent(calendarId)}`,
        method: 'DELETE',
        signal: reqOpts?.signal,
      });
    },

    async shareCalendar(
      calendarId: string,
      input: ShareCalendarInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarShareRecord>> {
      const valid = validateInput(shareCalendarInputSchema, input);
      return requestEnvelope(
        {
          endpoint: `/calendars/${encodeURIComponent(calendarId)}/share`,
          method: 'POST',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        calendarShareRecordSchema,
      );
    },

    // ── B. Month Summary & Fast Grid Indicators ────────────────────────────
    async getCalendarSummary(
      query: CalendarSummaryQuery,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarSummaryMap>> {
      const qs = encodeQuery({
        start: query.start,
        end: query.end,
        tz: query.tz,
        calendarIds: query.calendarIds,
      });
      return requestEnvelope(
        { endpoint: `/calendar/summary${qs}`, method: 'GET', signal: reqOpts?.signal },
        calendarSummaryMapSchema,
      );
    },

    // ── C. Events (Core CRUD, Recurrence & Batch) ──────────────────────────
    async listEvents(
      query: ListEventsQuery,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarEventEntity[]>> {
      const qs = encodeQuery({
        start: query.start,
        end: query.end,
        tz: query.tz,
        calendarIds: query.calendarIds,
        status: query.status,
        expandRecurring: query.expandRecurring ?? true,
        cursor: query.cursor,
        limit: query.limit ?? 100,
      });
      return requestEnvelope(
        { endpoint: `/calendar/events${qs}`, method: 'GET', signal: reqOpts?.signal },
        z.array(calendarEventEntitySchema),
      );
    },

    async getEvent(
      eventId: string,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarEventEntity>> {
      return requestEnvelope(
        {
          endpoint: `/calendar/events/${encodeURIComponent(eventId)}`,
          method: 'GET',
          signal: reqOpts?.signal,
        },
        calendarEventEntitySchema,
      );
    },

    async createEvent(
      input: CreateEventInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarEventEntity>> {
      const valid = validateInput(createEventInputSchema, input);
      const idempotencyKey = reqOpts?.idempotencyKey ?? genKey();
      return requestEnvelope(
        {
          endpoint: '/calendar/events',
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        calendarEventEntitySchema,
      );
    },

    async updateEvent(
      eventId: string,
      input: UpdateEventInput,
      updateOpts?: CalendarRequestOptions & {
        readonly scope?: RecurrenceEditScope;
        readonly expectedVersion?: number;
      },
    ): Promise<ApiSuccessEnvelope<CalendarEventEntity>> {
      const valid = validateInput(updateEventInputSchema, input);
      const qs = encodeQuery({ scope: updateOpts?.scope });
      const headers: Record<string, string> = {};
      if (updateOpts?.expectedVersion !== undefined) {
        headers['If-Match'] = `"${updateOpts.expectedVersion}"`;
      }
      if (updateOpts?.idempotencyKey) {
        headers['Idempotency-Key'] = updateOpts.idempotencyKey;
      }
      return requestEnvelope(
        {
          endpoint: `/calendar/events/${encodeURIComponent(eventId)}${qs}`,
          method: 'PATCH',
          headers,
          body: JSON.stringify(valid),
          signal: updateOpts?.signal,
        },
        calendarEventEntitySchema,
      );
    },

    async deleteEvent(
      eventId: string,
      deleteOpts?: CalendarRequestOptions & { readonly scope?: RecurrenceEditScope },
    ): Promise<void> {
      const qs = encodeQuery({ scope: deleteOpts?.scope });
      return requestNoContent({
        endpoint: `/calendar/events/${encodeURIComponent(eventId)}${qs}`,
        method: 'DELETE',
        signal: deleteOpts?.signal,
      });
    },

    async bulkMutateEvents(
      input: BulkEventsRequest,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<BulkEventsResponse>> {
      const valid = validateInput(bulkEventsRequestSchema, input);
      const idempotencyKey = reqOpts?.idempotencyKey ?? genKey();
      return requestEnvelope(
        {
          endpoint: '/calendar/events/bulk',
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        bulkEventsResponseSchema,
      );
    },

    // ── D. Search & Filtering ──────────────────────────────────────────────
    async searchEvents(
      query: CalendarSearchQuery,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarEventEntity[]>> {
      const qs = encodeQuery({
        q: query.q,
        from: query.from,
        to: query.to,
        calendarIds: query.calendarIds,
        tags: query.tags,
        cursor: query.cursor,
        limit: query.limit ?? 20,
      });
      return requestEnvelope(
        { endpoint: `/calendar/events/search${qs}`, method: 'GET', signal: reqOpts?.signal },
        z.array(calendarEventEntitySchema),
      );
    },

    // ── E. Availability, Free/Busy & Atomic Bookings ───────────────────────
    async getAvailability(
      query: AvailabilityQuery,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<BookableSlot[]>> {
      const qs = encodeQuery({
        start: query.start,
        end: query.end,
        durationMin: query.durationMin,
        bufferMin: query.bufferMin ?? 0,
        tz: query.tz,
        hostId: query.hostId,
      });
      return requestEnvelope(
        { endpoint: `/calendar/availability${qs}`, method: 'GET', signal: reqOpts?.signal },
        z.array(bookableSlotSchema),
      );
    },

    async getFreeBusy(
      input: FreeBusyRequest,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<FreeBusyResponse>> {
      const valid = validateInput(freeBusyRequestSchema, input);
      return requestEnvelope(
        {
          endpoint: '/calendar/free-busy',
          method: 'POST',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        freeBusyResponseSchema,
      );
    },

    async createBooking(
      input: CreateBookingInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<Booking>> {
      const valid = validateInput(createBookingInputSchema, input);
      const idempotencyKey = reqOpts?.idempotencyKey ?? genKey();
      return requestEnvelope(
        {
          endpoint: '/calendar/bookings',
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        bookingSchema,
      );
    },

    async rescheduleBooking(
      bookingId: string,
      input: RescheduleBookingInput,
      reqOpts?: CalendarRequestOptions & { readonly expectedVersion?: number },
    ): Promise<ApiSuccessEnvelope<Booking>> {
      const valid = validateInput(rescheduleBookingInputSchema, input);
      const headers: Record<string, string> = {};
      if (reqOpts?.expectedVersion !== undefined) {
        headers['If-Match'] = `"${reqOpts.expectedVersion}"`;
      }
      return requestEnvelope(
        {
          endpoint: `/calendar/bookings/${encodeURIComponent(bookingId)}/reschedule`,
          method: 'PATCH',
          headers,
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        bookingSchema,
      );
    },

    async cancelBooking(
      bookingId: string,
      input: CancelBookingInput = {},
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<Booking>> {
      const valid = validateInput(cancelBookingInputSchema, input);
      return requestEnvelope(
        {
          endpoint: `/calendar/bookings/${encodeURIComponent(bookingId)}/cancel`,
          method: 'POST',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        bookingSchema,
      );
    },

    // ── F. Attendees & RSVP ────────────────────────────────────────────────
    async inviteAttendees(
      eventId: string,
      input: InviteAttendeesInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<EventAttendee[]>> {
      const valid = validateInput(inviteAttendeesInputSchema, input);
      return requestEnvelope(
        {
          endpoint: `/calendar/events/${encodeURIComponent(eventId)}/attendees`,
          method: 'POST',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        z.array(eventAttendeeSchema),
      );
    },

    async removeAttendee(
      eventId: string,
      attendeeId: string,
      reqOpts?: CalendarRequestOptions,
    ): Promise<void> {
      return requestNoContent({
        endpoint: `/calendar/events/${encodeURIComponent(eventId)}/attendees/${encodeURIComponent(attendeeId)}`,
        method: 'DELETE',
        signal: reqOpts?.signal,
      });
    },

    async rsvpEvent(
      eventId: string,
      input: RsvpInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarEventEntity>> {
      const valid = validateInput(rsvpInputSchema, input);
      return requestEnvelope(
        {
          endpoint: `/calendar/events/${encodeURIComponent(eventId)}/rsvp`,
          method: 'PATCH',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        calendarEventEntitySchema,
      );
    },

    async listInvites(
      query: InvitesQuery = {},
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarInvite[]>> {
      const qs = encodeQuery({
        status: query.status,
        cursor: query.cursor,
        limit: query.limit,
      });
      return requestEnvelope(
        { endpoint: `/calendar/invites${qs}`, method: 'GET', signal: reqOpts?.signal },
        z.array(calendarInviteSchema),
      );
    },

    // ── G. Reminders & Push Tokens ─────────────────────────────────────────
    async listEventReminders(
      eventId: string,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<EventReminder[]>> {
      return requestEnvelope(
        {
          endpoint: `/calendar/events/${encodeURIComponent(eventId)}/reminders`,
          method: 'GET',
          signal: reqOpts?.signal,
        },
        z.array(eventReminderSchema),
      );
    },

    async replaceEventReminders(
      eventId: string,
      input: ReplaceRemindersInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<EventReminder[]>> {
      const valid = validateInput(replaceRemindersInputSchema, input);
      return requestEnvelope(
        {
          endpoint: `/calendar/events/${encodeURIComponent(eventId)}/reminders`,
          method: 'PUT',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        z.array(eventReminderSchema),
      );
    },

    async registerPushToken(
      input: RegisterPushTokenInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<RegisteredPushDevice>> {
      const valid = validateInput(registerPushTokenInputSchema, input);
      return requestEnvelope(
        {
          endpoint: '/calendar/devices/push-token',
          method: 'POST',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        registeredPushDeviceSchema,
      );
    },

    async unregisterPushToken(deviceId: string, reqOpts?: CalendarRequestOptions): Promise<void> {
      return requestNoContent({
        endpoint: `/calendar/devices/push-token/${encodeURIComponent(deviceId)}`,
        method: 'DELETE',
        signal: reqOpts?.signal,
      });
    },

    // ── H. Delta Sync & Real-Time Stream ───────────────────────────────────
    async syncCalendar(
      query: { readonly syncToken?: string | null; readonly tz: string },
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarSyncResponse>> {
      const qs = encodeQuery({
        syncToken: query.syncToken ?? undefined,
        tz: query.tz,
      });
      return requestEnvelope(
        { endpoint: `/calendar/sync${qs}`, method: 'GET', signal: reqOpts?.signal },
        calendarSyncResponseSchema,
      );
    },

    buildCalendarStreamUrl(): string | null {
      const ctx = resolveActiveCalendarEndpointContext();
      if (!ctx?.apiRootBaseUrl) return null;
      return `${ctx.apiRootBaseUrl}/api/v1/calendar/stream`;
    },

    // ── I. ICS Import/Export & External Integrations ───────────────────────
    async exportCalendarIcs(
      query: IcsExportQuery = {},
      reqOpts?: CalendarRequestOptions,
    ): Promise<string> {
      const qs = encodeQuery({
        calendarId: query.calendarId,
        start: query.start,
        end: query.end,
      });
      const response = await executeWithRetry({
        endpoint: `/calendar/export.ics${qs}`,
        method: 'GET',
        headers: { Accept: 'text/calendar' },
        signal: reqOpts?.signal,
        timeoutMs,
      });
      return response.text();
    },

    async importCalendarIcs(
      formData: FormData,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<IcsImportResult>> {
      return requestEnvelope(
        {
          endpoint: '/calendar/import/ics',
          method: 'POST',
          body: formData,
          headers: reqOpts?.idempotencyKey ? { 'Idempotency-Key': reqOpts.idempotencyKey } : undefined,
          signal: reqOpts?.signal,
        },
        icsImportResultSchema,
      );
    },

    async connectCalendarIntegration(
      provider: ExternalCalendarProvider,
      input: ConnectIntegrationInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<IntegrationStatus>> {
      const valid = validateInput(connectIntegrationInputSchema, input);
      return requestEnvelope(
        {
          endpoint: `/calendar/integrations/${encodeURIComponent(provider)}/connect`,
          method: 'POST',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        integrationStatusSchema,
      );
    },

    async syncCalendarIntegration(
      provider: ExternalCalendarProvider,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<IntegrationStatus>> {
      return requestEnvelope(
        {
          endpoint: `/calendar/integrations/${encodeURIComponent(provider)}/sync`,
          method: 'POST',
          signal: reqOpts?.signal,
        },
        integrationStatusSchema,
      );
    },

    async disconnectCalendarIntegration(
      provider: ExternalCalendarProvider,
      reqOpts?: CalendarRequestOptions,
    ): Promise<void> {
      return requestNoContent({
        endpoint: `/calendar/integrations/${encodeURIComponent(provider)}`,
        method: 'DELETE',
        signal: reqOpts?.signal,
      });
    },

    // ── J. User Calendar Settings ──────────────────────────────────────────
    async getCalendarSettings(
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarUserSettings>> {
      return requestEnvelope(
        { endpoint: '/calendar/settings', method: 'GET', signal: reqOpts?.signal },
        calendarUserSettingsSchema,
      );
    },

    async updateCalendarSettings(
      input: UpdateCalendarSettingsInput,
      reqOpts?: CalendarRequestOptions,
    ): Promise<ApiSuccessEnvelope<CalendarUserSettings>> {
      const valid = validateInput(updateCalendarSettingsInputSchema, input);
      return requestEnvelope(
        {
          endpoint: '/calendar/settings',
          method: 'PATCH',
          body: JSON.stringify(valid),
          signal: reqOpts?.signal,
        },
        calendarUserSettingsSchema,
      );
    },
  };
}

export type CalendarApiClient = ReturnType<typeof createCalendarApiClient>;

/** Shared singleton Calendar API client bound to the app's authenticated `apiClient`. */
export const calendarApi: CalendarApiClient = createCalendarApiClient();

export type { ApiMeta, ApiSuccessEnvelope };
