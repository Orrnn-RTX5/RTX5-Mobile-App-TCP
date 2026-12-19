// ============================================================================
// FILE: src/api/alerts.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Manages server-side price alerts (`GET /alerts`, `POST /alerts`, and
//   `DELETE /alerts/{id}`) for the authenticated trading account in Contract v3.
//   Normalizes alert conditions (`'above' | 'below' | 'cross'`), target prices,
//   optional notes, and triggered states.
//
// IN THE UI:
//   - Powers the Price Alerts screen (`src/features/alerts/AlertsScreen.tsx`):
//     - `alertsApi.getAlerts()` populates the Active and Triggered alert lists.
//     - `alertsApi.createAlert()` submits the "Create Alert" modal form when the
//       user picks a symbol, condition (Above / Below / Cross), target price,
//       and optional note.
//     - `alertsApi.deleteAlert()` removes an alert when the user taps the trash
//       / delete button on an alert row.
// ============================================================================

/**
 * Price Alerts API (V2, contract v3)
 *
 * Manage server-side price alerts. All endpoints are JWT-resolved (no login param).
 *
 * Endpoints:
 *  POST   /api/v2/alerts       — body `{symbol, condition:"above"|"below"|"cross", price, message?}`;
 *                                returns `201 {id, symbol, condition, price}`
 *  GET    /api/v2/alerts       — returns a bare array
 *  DELETE /api/v2/alerts/{id}  — returns `{id, status:"deleted"}`
 */

// Import authenticated HTTP client (handles JWT header and 401 refresh)
import { apiClient } from './apiClient';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/** Condition direction for a price alert */
export type AlertCondition = 'above' | 'below' | 'cross';

// Allowed Contract v3 alert condition values
const ALERT_CONDITIONS: readonly AlertCondition[] = ['above', 'below', 'cross'];

/**
 * A price alert returned by GET /api/v2/alerts.
 * `triggered` is true once the server has fired the alert (false when absent).
 */
export interface PriceAlert {
  // Unique server-assigned alert ID
  id: number;

  // Instrument symbol being watched (e.g., 'EURUSD')
  symbol: string;

  // Trigger condition ('above', 'below', or 'cross') shown as a badge in the UI
  condition: AlertCondition;

  // Target trigger price displayed on the alert card
  price: number;

  // Optional user note displayed under the alert symbol/price
  message: string;

  /** Whether the alert has already been triggered */
  triggered: boolean;

  /** Unix timestamp (seconds) when the alert triggered, if present. */
  triggered_at?: number | null;

  /** Unix timestamp (seconds) when the alert was created; 0 when absent. */
  created_at: number;
}

/** Payload for POST /api/v2/alerts */
export interface CreateAlertPayload {
  // Instrument symbol selected in the Create Alert form
  symbol: string;

  // Condition direction selected in the Create Alert form
  condition: AlertCondition;

  // Target price entered by the user
  price: number;

  /** Optional human-readable note shown when alert fires */
  message?: string;
}

// Result returned after deleting an alert
export interface DeleteAlertResult {
  // ID of the deleted alert
  id: number;

  // Deletion confirmation status
  status: 'deleted';
}

// ─────────────────────────────────────────────────────────────────────────────
// Mapping
// ─────────────────────────────────────────────────────────────────────────────

// Parses a number or numeric string into a finite number, or undefined if invalid
const finiteNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : undefined;
};

// Normalizes an arbitrary condition string to `'above' | 'below' | 'cross'` or null
export function normalizeAlertCondition(value: unknown): AlertCondition | null {
  const normalized = String(value ?? '').trim().toLowerCase();

  return (ALERT_CONDITIONS as readonly string[]).includes(normalized)
    ? (normalized as AlertCondition)
    : null;
}

/** Maps one alert row; rows without an id, symbol, condition or price are dropped. */
export function mapPriceAlert(row: unknown): PriceAlert | null {
  // Ignore non-object rows
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;

  // Parse required numeric and string fields
  const id = finiteNumber(record.id);
  const price = finiteNumber(record.price);
  const condition = normalizeAlertCondition(record.condition);
  const symbol = typeof record.symbol === 'string' ? record.symbol.trim() : '';

  // Drop malformed rows missing any required field or non-positive alert IDs
  if (id === undefined || !Number.isSafeInteger(id) || id <= 0 || price === undefined || !condition || !symbol) return null;

  const triggeredAt = finiteNumber(record.triggered_at);

  // Return the normalized PriceAlert object for the AlertsScreen list
  return {
    id,
    symbol,
    condition,
    price,
    message: typeof record.message === 'string' ? record.message : '',
    triggered: record.triggered === true,
    ...(triggeredAt !== undefined ? { triggered_at: triggeredAt } : {}),
    created_at: finiteNumber(record.created_at) ?? 0,
  };
}

// Normalizes the `GET /alerts` response body into a clean array of `PriceAlert` items
export function mapPriceAlertList(body: unknown): PriceAlert[] {
  // Contract: a bare array. `{data:[...]}` is tolerated for older gateways.
  const rows = Array.isArray(body)
    ? body
    : Array.isArray((body as { data?: unknown } | null)?.data)
      ? (body as { data: unknown[] }).data
      : [];

  // Map each row, filter out malformed entries, and deduplicate by alert ID.
  const seenIds = new Set<number>();
  const alerts: PriceAlert[] = [];
  for (const row of rows) {
    const alert = mapPriceAlert(row);
    if (!alert || seenIds.has(alert.id)) continue;
    seenIds.add(alert.id);
    alerts.push(alert);
  }
  return alerts;
}

/** Builds the POST body with only the contract keys. */
export function buildCreateAlertBody(payload: CreateAlertPayload): CreateAlertPayload {
  // Trim the optional message and omit the key entirely when blank
  const message = payload.message?.trim();

  return {
    symbol: payload.symbol,
    condition: payload.condition,
    price: payload.price,
    ...(message ? { message } : {}),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// API
// ─────────────────────────────────────────────────────────────────────────────

export const alertsApi = {
  /**
   * Fetch all price alerts for the authenticated user.
   *
   * GET /api/v2/alerts — a bare array.
   */
  getAlerts: async (): Promise<PriceAlert[]> => {
    // Request the user's price alerts from the active broker's v2 endpoint
    const response = await apiClient('/alerts');

    // Throw structured error object if the server returned a non-2xx status
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw { response: { data: err, status: response.status } };
    }

    // Parse and normalize the alert list for the AlertsScreen UI
    return mapPriceAlertList(await response.json());
  },

  /**
   * Create a new price alert.
   *
   * POST /api/v2/alerts — returns 201 `{id, symbol, condition, price}`.
   */
  createAlert: async (payload: CreateAlertPayload): Promise<Partial<PriceAlert>> => {
    // Send the sanitized creation payload to POST /alerts
    const response = await apiClient('/alerts', {
      method: 'POST',
      body: JSON.stringify(buildCreateAlertBody(payload)),
    });

    // Throw structured error object on failure so the UI modal can display the message
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw { response: { data: err, status: response.status } };
    }

    // Parse the 201 response and merge the submitted message if the response omitted it
    const created = await response.json().catch(() => ({}));

    return mapPriceAlert({ message: payload.message ?? '', ...(created as object) }) ?? {};
  },

  /**
   * Delete a price alert by ID.
   *
   * DELETE /api/v2/alerts/{id} — returns `{id, status:"deleted"}`.
   */
  deleteAlert: async (id: number): Promise<DeleteAlertResult> => {
    // Send DELETE request for the specified alert ID
    const response = await apiClient(`/alerts/${encodeURIComponent(String(id))}`, { method: 'DELETE' });

    // Surface non-2xx errors to the UI mutation handler
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw { response: { data: err, status: response.status } };
    }

    // Parse optional JSON body and return the normalized deletion result
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;

    return { id: finiteNumber(body?.id) ?? id, status: 'deleted' };
  },
};
