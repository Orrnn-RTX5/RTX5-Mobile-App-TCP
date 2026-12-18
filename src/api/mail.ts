// ============================================================================
// FILE: src/api/mail.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Session-isolated Broker Mailbox API (V2) client for:
//     - GET    /api/v2/mail
//     - POST   /api/v2/mail/{id}/read
//     - DELETE /api/v2/mail/{id}
//     - POST   /api/v2/mail/reply
//   Normalizes heterogeneous gateway payloads, enforces active broker session
//   provenance via `apiJsonClient` + `commitApiJson`, and distinguishes
//   unauthenticated / unavailable states cleanly without mock data.
// ============================================================================

import { apiClient, apiJsonClient, commitApiJson } from './apiClient';
import { StaleBrokerSessionError } from './brokerApi';
import { captureActiveBrokerSession } from '../state/activeBrokerSession';
import { normalizeTimestampToSeconds } from '../domain/candles/core/timeframeUtils';

export interface MailMessage {
  id: string;
  subject: string;
  body: string;
  from: string;
  to?: string;
  timestamp: number;
  read: boolean;
  parentId?: string;
}

export interface ReplyMailPayload {
  mailId?: string | number;
  to?: string;
  toName?: string;
  account?: string;
  subject: string;
  body: string;
}

export interface ReplyMailResult {
  success: boolean;
  message: string;
  id?: string;
}

export class MailUnauthenticatedError extends Error {
  public constructor(message = 'Sign in to access your broker mailbox.') {
    super(message);
    this.name = 'MailUnauthenticatedError';
  }
}

export class MailServiceUnavailableError extends Error {
  public readonly status: number;

  public constructor(status: number, message = 'Mailbox service is unavailable on this broker server.') {
    super(message);
    this.name = 'MailServiceUnavailableError';
    this.status = status;
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const readString = (record: Record<string, unknown>, keys: readonly string[]): string => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }
  return '';
};

const readBoolean = (record: Record<string, unknown>, keys: readonly string[]): boolean => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
    if (value === 1 || value === '1' || value === 'true') return true;
    if (value === 0 || value === '0' || value === 'false') return false;
  }
  return false;
};

const readTimestampSeconds = (record: Record<string, unknown>): number => {
  for (const key of ['timestamp', 'time', 'created_at', 'createdAt', 'sent_at', 'sentAt', 'date', 'datetime']) {
    const normalized = normalizeTimestampToSeconds(record[key]);
    if (normalized !== null) {
      return normalized;
    }
  }
  return 0;
};

const extractServerErrorMessage = (payload: unknown, fallback: string): string => {
  const record = asRecord(payload);
  if (!record) return fallback;
  const raw = record.message ?? record.error ?? record.detail;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : fallback;
};

const isUnavailableStatus = (status: number): boolean =>
  status === 404 || status === 405 || status === 501 || status === 503;

const isUnauthenticatedStatus = (status: number): boolean =>
  status === 401 || status === 403;

/** Normalizes one raw backend mail item, or returns null when missing a valid id. */
export function mapMailMessage(row: unknown): MailMessage | null {
  const record = asRecord(row);
  if (!record) return null;

  const id = readString(record, ['id', 'mail_id', 'mailId', 'message_id', 'messageId']);
  if (!id) return null;

  const subject = readString(record, ['subject', 'title']) || '(No subject)';
  const body = readString(record, ['body', 'content', 'message', 'text', 'html']);
  const from = readString(record, ['from', 'sender', 'from_name', 'fromName', 'author']) || 'Broker';
  const to = readString(record, ['to', 'recipient', 'to_name', 'toName']) || undefined;
  const parentId = readString(record, ['parent_id', 'parentId', 'reply_to', 'replyTo']) || undefined;
  const read = readBoolean(record, ['read', 'is_read', 'isRead', 'seen']);
  const timestamp = readTimestampSeconds(record);

  return {
    id,
    subject,
    body,
    from,
    ...(to ? { to } : {}),
    timestamp,
    read,
    ...(parentId ? { parentId } : {}),
  };
}

/** Extracts and sorts mail messages (newest first) from raw gateway payloads. */
export function mapMailList(payload: unknown): MailMessage[] {
  let rows: unknown[] = [];
  if (Array.isArray(payload)) {
    rows = payload;
  } else {
    const record = asRecord(payload);
    if (record) {
      const nestedData = asRecord(record.data);
      const candidates = [
        record.mails,
        record.messages,
        record.mail,
        record.items,
        record.results,
        record.data,
        nestedData?.mails,
        nestedData?.messages,
        nestedData?.items,
      ];
      for (const candidate of candidates) {
        if (Array.isArray(candidate)) {
          rows = candidate;
          break;
        }
      }
    }
  }

  const sorted = rows
    .map(mapMailMessage)
    .filter((item): item is MailMessage => item !== null)
    .sort((left, right) => right.timestamp - left.timestamp);

  // Deduplicate by `item.id` after newest-first sorting so the newest (or first on tie) entry wins.
  const seenIds = new Set<string>();
  const deduped: MailMessage[] = [];
  for (const item of sorted) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    deduped.push(item);
  }
  return deduped;
}

const throwHttpMailError = (status: number, payload: unknown, fallback: string): never => {
  const serverMessage = extractServerErrorMessage(payload, fallback);
  if (isUnauthenticatedStatus(status)) {
    throw new MailUnauthenticatedError(serverMessage);
  }
  if (isUnavailableStatus(status)) {
    throw new MailServiceUnavailableError(status, serverMessage);
  }
  throw new Error(`API Error ${status}: ${serverMessage}`);
};

const rethrowMailTransportError = (error: unknown): never => {
  if (error instanceof StaleBrokerSessionError && !captureActiveBrokerSession()) {
    throw new MailUnauthenticatedError();
  }
  throw error;
};

/** Fetches the authenticated account's mailbox messages via `GET /api/v2/mail`. */
export async function listMail(options?: {
  signal?: AbortSignal;
  cacheNamespace?: string;
}): Promise<MailMessage[]> {
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture) {
    throw new MailUnauthenticatedError();
  }

  const expectedNamespace = options?.cacheNamespace ?? sessionCapture.session.cacheNamespace;
  const result = await apiJsonClient<unknown>('/mail', {
    method: 'GET',
    signal: options?.signal,
  }).catch(rethrowMailTransportError);

  if (!result.ok) {
    throwHttpMailError(result.status, result.data, 'Failed to load mailbox messages');
  }

  return commitApiJson(result, expectedNamespace, (payload) => mapMailList(payload));
}

/** Marks a mailbox message as read via `POST /api/v2/mail/{id}/read`. */
export async function markMailRead(id: string | number): Promise<{ id: string; read: boolean }> {
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture) {
    throw new MailUnauthenticatedError();
  }

  const normalizedId = String(id ?? '').trim();
  if (!normalizedId) {
    throw new Error('Mail message id is required.');
  }

  const response = await apiClient(`/mail/${encodeURIComponent(normalizedId)}/read`, {
    method: 'POST',
  }).catch(rethrowMailTransportError);

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throwHttpMailError(response.status, payload, 'Failed to mark message as read');
  }

  return { id: normalizedId, read: true };
}

/** Deletes a mailbox message via `DELETE /api/v2/mail/{id}`. */
export async function deleteMail(id: string | number): Promise<{ id: string; deleted: boolean }> {
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture) {
    throw new MailUnauthenticatedError();
  }

  const normalizedId = String(id ?? '').trim();
  if (!normalizedId) {
    throw new Error('Mail message id is required.');
  }

  const response = await apiClient(`/mail/${encodeURIComponent(normalizedId)}`, {
    method: 'DELETE',
  }).catch(rethrowMailTransportError);

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throwHttpMailError(response.status, payload, 'Failed to delete message');
  }

  return { id: normalizedId, deleted: true };
}

/** Sends a mail reply via `POST /api/v2/mail/reply`. */
export async function replyMail(payload: ReplyMailPayload): Promise<ReplyMailResult> {
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture) {
    throw new MailUnauthenticatedError();
  }

  const subject = String(payload.subject ?? '').trim();
  const body = String(payload.body ?? '').trim();
  if (!subject) {
    throw new Error('Mail reply subject is required.');
  }
  if (!body) {
    throw new Error('Mail reply body is required.');
  }

  const mailId = payload.mailId !== undefined && payload.mailId !== null
    ? String(payload.mailId).trim()
    : '';

  const requestBody: Record<string, unknown> = {
    subject,
    body,
    ...(mailId ? { mail_id: mailId } : {}),
    ...(payload.to?.trim() ? { to: payload.to.trim() } : {}),
    ...(payload.toName?.trim() ? { to_name: payload.toName.trim() } : {}),
    ...(payload.account?.trim() ? { account: payload.account.trim() } : {}),
  };

  const response = await apiClient('/mail/reply', {
    method: 'POST',
    body: JSON.stringify(requestBody),
  }).catch(rethrowMailTransportError);

  const parsed = await response.json().catch(() => null);
  if (!response.ok) {
    throwHttpMailError(response.status, parsed, 'Failed to send mail reply');
  }

  const parsedRecord = asRecord(parsed);
  return {
    success: parsedRecord?.success !== false,
    message: extractServerErrorMessage(parsed, 'Mail reply sent'),
    ...(parsedRecord ? { id: readString(parsedRecord, ['id', 'mail_id', 'mailId']) || undefined } : {}),
  };
}
