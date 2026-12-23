// =============================================================================
// FILE: src/types/calendar.ts
//
// Shared TypeScript interfaces and Zod v4 runtime schemas for the complete
// A-to-Z `/api/v1` Calendar API contract:
//   A. Calendar Collections & Sharing
//   B. Month Summary & Fast Grid Indicators
//   C. Events CRUD, Recurrence & Batch Operations
//   D. Full-Text Search & Filtering
//   E. Availability, Free/Busy & Atomic Bookings
//   F. Attendees, Sharing & RSVP
//   G. Reminders & Push Device Registration
//   H. Delta Sync (`410 Gone` aware) & Real-Time Stream
//   I. ICS Import/Export & External Provider Integrations
//   J. User Calendar Settings & Working Hours
//
// Zero `any`. All timed events carry UTC ISO-8601 (`startAt`, `endAt`) plus
// IANA `timezone`; all-day events carry floating `startDate` / `endDate`
// (`YYYY-MM-DD`) so they never shift across timezones.
// =============================================================================

import { z } from 'zod';
import { compareIsoDates, isValidIsoDate } from '../utils/calendarDate';

// =============================================================================
// Shared Primitives & Standard Response Envelopes
// =============================================================================

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date')
  .refine((value) => isValidIsoDate(value), 'Must be a real calendar date');

export const utcIsoDateTimeSchema = z
  .string()
  .min(10, 'Expected ISO-8601 UTC timestamp')
  .refine((value) => Number.isFinite(Date.parse(value)), 'Must be a valid ISO-8601 timestamp');

export const hexColorSchema = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Expected hex color');

export const ianaTimezoneSchema = z.string().min(1, 'IANA timezone is required').max(128);

export const apiMetaSchema = z.object({
  nextCursor: z.string().nullable().optional(),
  hasMore: z.boolean().optional(),
  syncToken: z.string().optional(),
  serverTime: utcIsoDateTimeSchema.optional(),
});

export type ApiMeta = z.infer<typeof apiMetaSchema>;

export const apiErrorDetailSchema = z.object({
  code: z.string(),
  message: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
  requestId: z.string().optional(),
  conflictVersion: z.number().int().optional(),
  serverEvent: z.unknown().optional(),
});

export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;

export const apiErrorEnvelopeSchema = z.object({
  error: apiErrorDetailSchema,
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export interface ApiSuccessEnvelope<TData> {
  readonly data: TData;
  readonly meta?: ApiMeta;
}

export function createSuccessEnvelopeSchema<TData extends z.ZodTypeAny>(dataSchema: TData) {
  return z.object({
    data: dataSchema,
    meta: apiMetaSchema.optional(),
  });
}

// =============================================================================
// A. Calendar Collections & Sharing
// =============================================================================

export const calendarPermissionSchema = z.enum(['read', 'write', 'admin']);
export type CalendarPermission = z.infer<typeof calendarPermissionSchema>;

export const calendarCollectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  color: hexColorSchema,
  timezone: ianaTimezoneSchema,
  isDefault: z.boolean(),
  isVisible: z.boolean().default(true),
  isOwned: z.boolean().default(true),
  permission: calendarPermissionSchema.default('admin'),
  createdAt: utcIsoDateTimeSchema.optional(),
  updatedAt: utcIsoDateTimeSchema.optional(),
});

export type CalendarCollection = z.infer<typeof calendarCollectionSchema>;

export const createCalendarInputSchema = z.object({
  name: z.string().trim().min(1, 'Calendar name is required').max(120),
  color: hexColorSchema,
  timezone: ianaTimezoneSchema,
  isDefault: z.boolean().optional(),
});

export type CreateCalendarInput = z.infer<typeof createCalendarInputSchema>;

export const updateCalendarInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  color: hexColorSchema.optional(),
  isVisible: z.boolean().optional(),
  timezone: ianaTimezoneSchema.optional(),
  isDefault: z.boolean().optional(),
});

export type UpdateCalendarInput = z.infer<typeof updateCalendarInputSchema>;

export const shareCalendarInputSchema = z
  .object({
    userId: z.string().min(1).optional(),
    email: z.string().email().optional(),
    permission: calendarPermissionSchema,
  })
  .refine((val) => Boolean(val.userId || val.email), {
    message: 'Either userId or email is required',
  });

export type ShareCalendarInput = z.infer<typeof shareCalendarInputSchema>;

export const calendarShareRecordSchema = z.object({
  id: z.string().min(1),
  calendarId: z.string().min(1),
  userId: z.string().optional(),
  email: z.string().optional(),
  permission: calendarPermissionSchema,
  createdAt: utcIsoDateTimeSchema.optional(),
});

export type CalendarShareRecord = z.infer<typeof calendarShareRecordSchema>;

// =============================================================================
// B. Month Summary & Fast Grid Indicators
// =============================================================================

export const daySummaryItemSchema = z.object({
  count: z.number().int().min(0),
  colors: z.array(z.string()),
  hasAllDay: z.boolean(),
});

export type DaySummaryItem = z.infer<typeof daySummaryItemSchema>;

export const calendarSummaryMapSchema = z.record(z.string(), daySummaryItemSchema);
export type CalendarSummaryMap = z.infer<typeof calendarSummaryMapSchema>;

export interface CalendarSummaryQuery {
  readonly start: string; // YYYY-MM-DD
  readonly end: string; // YYYY-MM-DD
  readonly tz: string; // IANA timezone
  readonly calendarIds?: readonly string[];
}

// =============================================================================
// C. Events (Core CRUD, Recurrence & Batch)
// =============================================================================

export const calendarEventStatusSchema = z.enum(['confirmed', 'tentative', 'cancelled']);
export type CalendarEventStatus = z.infer<typeof calendarEventStatusSchema>;

export const recurrenceEditScopeSchema = z.enum(['single', 'following', 'all']);
export type RecurrenceEditScope = z.infer<typeof recurrenceEditScopeSchema>;

export const reminderChannelSchema = z.enum(['push', 'local', 'email']);
export type ReminderChannel = z.infer<typeof reminderChannelSchema>;

export const eventReminderSchema = z.object({
  offsetMinutes: z.number().int().min(0).max(40320),
  channel: reminderChannelSchema,
});

export type EventReminder = z.infer<typeof eventReminderSchema>;

export const attendeeRsvpStatusSchema = z.enum(['pending', 'accepted', 'declined', 'tentative']);
export type AttendeeRsvpStatus = z.infer<typeof attendeeRsvpStatusSchema>;

export const eventAttendeeSchema = z.object({
  id: z.string().min(1),
  userId: z.string().optional(),
  email: z.string().email(),
  name: z.string().optional(),
  status: attendeeRsvpStatusSchema,
  isOrganizer: z.boolean().optional(),
  note: z.string().max(500).optional(),
});

export type EventAttendee = z.infer<typeof eventAttendeeSchema>;

export const eventAttachmentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  mimeType: z.string().optional(),
  sizeBytes: z.number().int().min(0).optional(),
});

export type EventAttachment = z.infer<typeof eventAttachmentSchema>;

export const calendarEventEntitySchema = z.object({
  id: z.string().min(1),
  calendarId: z.string().min(1),
  title: z.string().min(1).max(240),
  description: z.string().max(4000).optional(),
  location: z.string().max(500).optional(),
  isAllDay: z.boolean(),
  startAt: utcIsoDateTimeSchema,
  endAt: utcIsoDateTimeSchema,
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
  timezone: ianaTimezoneSchema,
  rrule: z.string().max(500).optional(),
  exDates: z.array(z.string()).optional(),
  seriesId: z.string().optional(),
  occurrenceStartAt: utcIsoDateTimeSchema.optional(),
  status: calendarEventStatusSchema,
  color: hexColorSchema.optional(),
  reminders: z.array(eventReminderSchema).default([]),
  attendees: z.array(eventAttendeeSchema).optional(),
  attachments: z.array(eventAttachmentSchema).optional(),
  tags: z.array(z.string()).optional(),
  version: z.number().int().min(1),
  createdAt: utcIsoDateTimeSchema,
  updatedAt: utcIsoDateTimeSchema,
  deletedAt: utcIsoDateTimeSchema.nullable().optional(),
});

export type CalendarEventEntity = z.infer<typeof calendarEventEntitySchema>;

const baseEventPayloadSchema = z.object({
  calendarId: z.string().min(1, 'Calendar is required'),
  title: z.string().trim().min(1, 'Title is required').max(240),
  description: z.string().max(4000).optional(),
  location: z.string().max(500).optional(),
  isAllDay: z.boolean(),
  startAt: utcIsoDateTimeSchema,
  endAt: utcIsoDateTimeSchema,
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
  timezone: ianaTimezoneSchema,
  rrule: z.string().max(500).optional(),
  exDates: z.array(z.string()).optional(),
  status: calendarEventStatusSchema.optional(),
  color: hexColorSchema.optional(),
  reminders: z.array(eventReminderSchema).optional(),
  attendees: z
    .array(
      z.object({
        userId: z.string().optional(),
        email: z.string().email(),
        name: z.string().optional(),
      }),
    )
    .optional(),
  tags: z.array(z.string()).optional(),
});

export const createEventInputSchema = baseEventPayloadSchema.superRefine((data, ctx) => {
  if (data.isAllDay) {
    if (!data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['startDate'],
        message: 'All-day events require startDate (YYYY-MM-DD)',
      });
    }
    if (!data.endDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'All-day events require endDate (YYYY-MM-DD)',
      });
    }
    if (data.startDate && data.endDate && compareIsoDates(data.endDate, data.startDate) < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'End date must be on or after start date',
      });
    }
  } else {
    const startMs = Date.parse(data.startAt);
    const endMs = Date.parse(data.endAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['endAt'],
        message: 'End time must be after start time',
      });
    }
  }
});

export type CreateEventInput = z.infer<typeof createEventInputSchema>;

export const updateEventInputSchema = baseEventPayloadSchema.partial().superRefine((data, ctx) => {
  if (data.isAllDay === true && data.startDate && data.endDate) {
    if (compareIsoDates(data.endDate, data.startDate) < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'End date must be on or after start date',
      });
    }
  }
  if (data.isAllDay !== true && data.startAt && data.endAt) {
    const startMs = Date.parse(data.startAt);
    const endMs = Date.parse(data.endAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['endAt'],
        message: 'End time must be after start time',
      });
    }
  }
});

export type UpdateEventInput = z.infer<typeof updateEventInputSchema>;

export interface ListEventsQuery {
  readonly start: string; // ISO
  readonly end: string; // ISO
  readonly tz: string;
  readonly calendarIds?: readonly string[];
  readonly status?: CalendarEventStatus;
  readonly expandRecurring?: boolean;
  readonly cursor?: string;
  readonly limit?: number;
}

export const bulkEventOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('create'),
    clientTempId: z.string().optional(),
    payload: createEventInputSchema,
  }),
  z.object({
    op: z.literal('update'),
    eventId: z.string().min(1),
    scope: recurrenceEditScopeSchema.optional(),
    version: z.number().int().min(1).optional(),
    payload: updateEventInputSchema,
  }),
  z.object({
    op: z.literal('delete'),
    eventId: z.string().min(1),
    scope: recurrenceEditScopeSchema.optional(),
  }),
]);

export type BulkEventOperation = z.infer<typeof bulkEventOperationSchema>;

export const bulkEventsRequestSchema = z.object({
  operations: z.array(bulkEventOperationSchema).min(1).max(100),
});

export type BulkEventsRequest = z.infer<typeof bulkEventsRequestSchema>;

export const bulkEventsResponseSchema = z.object({
  created: z.array(calendarEventEntitySchema),
  updated: z.array(calendarEventEntitySchema),
  deletedIds: z.array(z.string()),
  failed: z
    .array(
      z.object({
        index: z.number().int().min(0),
        code: z.string(),
        message: z.string(),
      }),
    )
    .default([]),
});

export type BulkEventsResponse = z.infer<typeof bulkEventsResponseSchema>;

// =============================================================================
// D. Search & Filtering
// =============================================================================

export interface CalendarSearchQuery {
  readonly q: string;
  readonly from?: string;
  readonly to?: string;
  readonly calendarIds?: readonly string[];
  readonly tags?: readonly string[];
  readonly cursor?: string;
  readonly limit?: number;
}

// =============================================================================
// E. Availability, Free/Busy & Atomic Bookings
// =============================================================================

export interface AvailabilityQuery {
  readonly start: string;
  readonly end: string;
  readonly durationMin: number;
  readonly bufferMin?: number;
  readonly tz: string;
  readonly hostId?: string;
}

export const bookableSlotSchema = z.object({
  startAt: utcIsoDateTimeSchema,
  endAt: utcIsoDateTimeSchema,
  timezone: ianaTimezoneSchema.optional(),
});

export type BookableSlot = z.infer<typeof bookableSlotSchema>;

export const freeBusyRequestSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1),
  start: utcIsoDateTimeSchema,
  end: utcIsoDateTimeSchema,
});

export type FreeBusyRequest = z.infer<typeof freeBusyRequestSchema>;

export const busyIntervalSchema = z.object({
  startAt: utcIsoDateTimeSchema,
  endAt: utcIsoDateTimeSchema,
});

export const freeBusyResponseSchema = z.record(z.string(), z.array(busyIntervalSchema));
export type FreeBusyResponse = z.infer<typeof freeBusyResponseSchema>;

export const bookingStatusSchema = z.enum(['confirmed', 'rescheduled', 'cancelled']);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export const bookingSchema = z.object({
  id: z.string().min(1),
  hostId: z.string().min(1),
  eventId: z.string().optional(),
  guestName: z.string().min(1),
  guestEmail: z.string().email(),
  startAt: utcIsoDateTimeSchema,
  endAt: utcIsoDateTimeSchema,
  timezone: ianaTimezoneSchema,
  status: bookingStatusSchema,
  notes: z.string().max(2000).optional(),
  cancelReason: z.string().max(500).optional(),
  version: z.number().int().min(1),
  createdAt: utcIsoDateTimeSchema,
  updatedAt: utcIsoDateTimeSchema,
});

export type Booking = z.infer<typeof bookingSchema>;

export const createBookingInputSchema = z
  .object({
    hostId: z.string().min(1),
    startAt: utcIsoDateTimeSchema,
    endAt: utcIsoDateTimeSchema,
    timezone: ianaTimezoneSchema,
    guestName: z.string().trim().min(1).max(120),
    guestEmail: z.string().email(),
    notes: z.string().max(2000).optional(),
  })
  .refine((d) => Date.parse(d.endAt) > Date.parse(d.startAt), {
    path: ['endAt'],
    message: 'Booking end time must be after start time',
  });

export type CreateBookingInput = z.infer<typeof createBookingInputSchema>;

export const rescheduleBookingInputSchema = z
  .object({
    startAt: utcIsoDateTimeSchema,
    endAt: utcIsoDateTimeSchema,
    timezone: ianaTimezoneSchema.optional(),
    reason: z.string().max(500).optional(),
  })
  .refine((d) => Date.parse(d.endAt) > Date.parse(d.startAt), {
    path: ['endAt'],
    message: 'Rescheduled end time must be after start time',
  });

export type RescheduleBookingInput = z.infer<typeof rescheduleBookingInputSchema>;

export const cancelBookingInputSchema = z.object({
  reason: z.string().max(500).optional(),
});

export type CancelBookingInput = z.infer<typeof cancelBookingInputSchema>;

// =============================================================================
// F. Attendees, Sharing & RSVP
// =============================================================================

export const inviteAttendeesInputSchema = z.object({
  attendees: z
    .array(
      z
        .object({
          userId: z.string().min(1).optional(),
          email: z.string().email().optional(),
          name: z.string().max(120).optional(),
        })
        .refine((a) => Boolean(a.userId || a.email), {
          message: 'Each attendee requires userId or email',
        }),
    )
    .min(1),
});

export type InviteAttendeesInput = z.infer<typeof inviteAttendeesInputSchema>;

export const rsvpInputSchema = z.object({
  status: z.enum(['accepted', 'declined', 'tentative']),
  note: z.string().max(500).optional(),
});

export type RsvpInput = z.infer<typeof rsvpInputSchema>;

export const calendarInviteSchema = z.object({
  id: z.string().min(1),
  eventId: z.string().min(1),
  eventTitle: z.string().min(1),
  startAt: utcIsoDateTimeSchema,
  endAt: utcIsoDateTimeSchema,
  timezone: ianaTimezoneSchema,
  organizerEmail: z.string().email(),
  organizerName: z.string().optional(),
  status: attendeeRsvpStatusSchema,
  createdAt: utcIsoDateTimeSchema,
});

export type CalendarInvite = z.infer<typeof calendarInviteSchema>;

export interface InvitesQuery {
  readonly status?: AttendeeRsvpStatus;
  readonly cursor?: string;
  readonly limit?: number;
}

// =============================================================================
// G. Reminders & Push Notifications
// =============================================================================

export const replaceRemindersInputSchema = z.object({
  reminders: z.array(eventReminderSchema).max(10),
});

export type ReplaceRemindersInput = z.infer<typeof replaceRemindersInputSchema>;

export const registerPushTokenInputSchema = z.object({
  deviceId: z.string().min(1),
  token: z.string().min(1),
  platform: z.enum(['ios', 'android', 'web']),
  timezone: ianaTimezoneSchema,
});

export type RegisterPushTokenInput = z.infer<typeof registerPushTokenInputSchema>;

export const registeredPushDeviceSchema = z.object({
  deviceId: z.string().min(1),
  platform: z.enum(['ios', 'android', 'web']),
  timezone: ianaTimezoneSchema,
  updatedAt: utcIsoDateTimeSchema,
});

export type RegisteredPushDevice = z.infer<typeof registeredPushDeviceSchema>;

// =============================================================================
// H. Delta Sync & Real-Time Stream
// =============================================================================

export const calendarSyncResponseSchema = z.object({
  created: z.array(calendarEventEntitySchema),
  updated: z.array(calendarEventEntitySchema),
  deletedIds: z.array(z.string()),
  nextSyncToken: z.string().min(1),
  hasMore: z.boolean(),
});

export type CalendarSyncResponse = z.infer<typeof calendarSyncResponseSchema>;

export const calendarStreamMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('event.created'),
    event: calendarEventEntitySchema,
    serverTime: utcIsoDateTimeSchema,
  }),
  z.object({
    type: z.literal('event.updated'),
    event: calendarEventEntitySchema,
    serverTime: utcIsoDateTimeSchema,
  }),
  z.object({
    type: z.literal('event.deleted'),
    eventId: z.string().min(1),
    calendarId: z.string().min(1),
    serverTime: utcIsoDateTimeSchema,
  }),
  z.object({
    type: z.literal('sync.required'),
    reason: z.string().optional(),
    serverTime: utcIsoDateTimeSchema,
  }),
]);

export type CalendarStreamMessage = z.infer<typeof calendarStreamMessageSchema>;

// =============================================================================
// I. Import / Export & External Providers
// =============================================================================

export const externalCalendarProviderSchema = z.enum(['google', 'outlook', 'apple']);
export type ExternalCalendarProvider = z.infer<typeof externalCalendarProviderSchema>;

export interface IcsExportQuery {
  readonly calendarId?: string;
  readonly start?: string;
  readonly end?: string;
}

export const icsImportResultSchema = z.object({
  importedCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  errors: z.array(z.string()).default([]),
});

export type IcsImportResult = z.infer<typeof icsImportResultSchema>;

export const connectIntegrationInputSchema = z.object({
  authCode: z.string().min(1).optional(),
  redirectUri: z.string().min(1).optional(),
  accessToken: z.string().min(1).optional(),
  calendarExternalId: z.string().min(1).optional(),
});

export type ConnectIntegrationInput = z.infer<typeof connectIntegrationInputSchema>;

export const integrationStatusSchema = z.object({
  provider: externalCalendarProviderSchema,
  connected: z.boolean(),
  accountEmail: z.string().optional(),
  lastSyncedAt: utcIsoDateTimeSchema.nullable().optional(),
});

export type IntegrationStatus = z.infer<typeof integrationStatusSchema>;

// =============================================================================
// J. User Calendar Settings & Preferences
// =============================================================================

export const workingHoursDaySchema = z.object({
  enabled: z.boolean(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Expected HH:mm'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Expected HH:mm'),
});

export type WorkingHoursDay = z.infer<typeof workingHoursDaySchema>;

export const calendarUserSettingsSchema = z.object({
  timezone: ianaTimezoneSchema,
  weekStartDay: z.union([z.literal(0), z.literal(1)]),
  timeFormat: z.enum(['12h', '24h']),
  defaultView: z.enum(['month', 'week', 'agenda']),
  defaultCalendarId: z.string().nullable().optional(),
  defaultReminderMinutes: z.number().int().min(0).max(40320).nullable().optional(),
  workingHours: z.record(z.string(), workingHoursDaySchema).optional(),
});

export type CalendarUserSettings = z.infer<typeof calendarUserSettingsSchema>;

export const updateCalendarSettingsInputSchema = calendarUserSettingsSchema.partial();
export type UpdateCalendarSettingsInput = z.infer<typeof updateCalendarSettingsInputSchema>;
