// =============================================================================
// FILE: src/api/chartDrawings.ts
//
// Authenticated REST client for cross-device server-side chart drawings on
// `rtx5-gateway`:
//   - GET    /api/v2/chart-state/drawings?symbol=<SYM>
//   - PUT    /api/v2/chart-state/drawings?symbol=<SYM>
//            body: { drawings, drawings_hidden, expected_revision, client_id }
//   - DELETE /api/v2/chart-state/drawings?symbol=<SYM>&expected_revision=N&client_id=<id>
//
// Bound to the active broker session via `brokerApi` so:
//   - Bearer auth, proactive refresh, and 401 rotation happen automatically.
//   - Session transitions abort in-flight requests and reject stale responses.
//   - 409 REVISION_CONFLICT returns the authoritative server state cleanly
//     instead of throwing so the sync engine can reconcile local state in-place.
// =============================================================================

import {
  isRevisionConflictPayload,
  normalizeServerDrawingSymbol,
  parseServerChartDrawingsEnvelope,
  serializeChartDrawingsForServer,
  type SerializedServerChartDrawing,
  type ServerChartDrawingsState,
} from '../features/chart/chartDrawingWireFormat';
import {
  sanitizePersistedChartDrawings,
  type PersistedChartDrawing,
} from '../features/chart/drawingPersistence';
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  type ActiveBrokerSessionIdentity,
} from '../state/activeBrokerSession';
import { brokerApi, StaleBrokerSessionError, type BrokerApiRequestInit } from './brokerApi';

export type ChartDrawingsPutBody = Readonly<{
  drawings: SerializedServerChartDrawing[];
  drawings_hidden: boolean;
  expected_revision: number;
  client_id: string;
}>;

export type ChartDrawingsFetchResult = Readonly<{
  status: 'ok';
  state: ServerChartDrawingsState;
  identity: ActiveBrokerSessionIdentity;
  cacheNamespace: string;
}>;

export type ChartDrawingsSaveResult = Readonly<{
  status: 'saved' | 'conflict';
  state: ServerChartDrawingsState;
  identity: ActiveBrokerSessionIdentity;
  cacheNamespace: string;
}>;

export type ChartDrawingsClearResult = Readonly<{
  status: 'cleared' | 'conflict';
  state: ServerChartDrawingsState;
  identity: ActiveBrokerSessionIdentity;
  cacheNamespace: string;
}>;

export class ChartDrawingsApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.name = 'ChartDrawingsApiError';
    this.status = status;
    this.data = data;
  }
}

export type ChartDrawingsRequestFn = (
  endpoint: string,
  options?: BrokerApiRequestInit,
) => Promise<Response>;

// Stable per-process client identifier sent in PUT/DELETE requests and matched
// against `origin_client_id` on `/ws/v2` `drawings.<account_login>` frames to
// ignore self-echoed broadcasts.
let cachedClientId: string | null = null;

function generateClientId(): string {
  const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (typeof cryptoObj?.randomUUID === 'function') {
    return `mobile-${cryptoObj.randomUUID()}`;
  }
  const timePart = Date.now().toString(36);
  const randA = Math.random().toString(36).slice(2, 10);
  const randB = Math.random().toString(36).slice(2, 10);
  return `mobile-${timePart}-${randA}${randB}`;
}

export function getChartDrawingsClientId(): string {
  if (!cachedClientId) {
    cachedClientId = generateClientId();
  }
  return cachedClientId;
}

/** Test-only helper to pin or reset the client_id for deterministic echo tests. */
export function setChartDrawingsClientIdForTest(nextClientId: string | null): void {
  cachedClientId = nextClientId;
}

export function buildGetChartDrawingsEndpoint(symbol: string): string {
  const upperSymbol = normalizeServerDrawingSymbol(symbol);
  return `/chart-state/drawings?symbol=${encodeURIComponent(upperSymbol)}`;
}

export function buildPutChartDrawingsEndpoint(symbol: string): string {
  const upperSymbol = normalizeServerDrawingSymbol(symbol);
  return `/chart-state/drawings?symbol=${encodeURIComponent(upperSymbol)}`;
}

export function buildDeleteChartDrawingsEndpoint(
  symbol: string,
  expectedRevision: number,
  clientId: string,
): string {
  const upperSymbol = normalizeServerDrawingSymbol(symbol);
  const safeRevision =
    typeof expectedRevision === 'number' && Number.isFinite(expectedRevision) && expectedRevision >= 0
      ? Math.floor(expectedRevision)
      : 0;
  return `/chart-state/drawings?symbol=${encodeURIComponent(upperSymbol)}&expected_revision=${safeRevision}&client_id=${encodeURIComponent(clientId)}`;
}

export function buildPutChartDrawingsBody(input: {
  symbol: string;
  drawings: readonly PersistedChartDrawing[];
  drawingsHidden: boolean;
  expectedRevision: number;
  clientId: string;
}): ChartDrawingsPutBody {
  const upperSymbol = normalizeServerDrawingSymbol(input.symbol);
  const safeRevision =
    typeof input.expectedRevision === 'number' &&
    Number.isFinite(input.expectedRevision) &&
    input.expectedRevision >= 0
      ? Math.floor(input.expectedRevision)
      : 0;

  return Object.freeze({
    drawings: serializeChartDrawingsForServer(input.drawings, upperSymbol),
    drawings_hidden: Boolean(input.drawingsHidden),
    expected_revision: safeRevision,
    client_id: input.clientId,
  });
}

async function parseOptionalJsonBody(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return {};
  }
  const text = await response.text();
  const trimmed = text.trim();
  if (!trimmed) {
    return {};
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return {};
  }
}

function requireActiveSessionSnapshot() {
  const capture = captureActiveBrokerSession();
  if (!capture || !capture.credentials.accessToken) {
    throw new ChartDrawingsApiError('No authenticated broker session available.', 401, null);
  }
  return {
    identity: getActiveBrokerSessionIdentity(capture.session),
    cacheNamespace: capture.session.cacheNamespace,
  };
}

export function createChartDrawingsApi(
  requestFn: ChartDrawingsRequestFn = (endpoint, options) => brokerApi.request(endpoint, options),
) {
  return {
    /**
     * GET /api/v2/chart-state/drawings?symbol=<SYM>
     */
    async fetchDrawings(
      symbol: string,
      options?: { signal?: AbortSignal },
    ): Promise<ChartDrawingsFetchResult> {
      const upperSymbol = normalizeServerDrawingSymbol(symbol);
      if (!upperSymbol) {
        throw new ChartDrawingsApiError('Symbol is required to load chart drawings.', 400, null);
      }

      const { identity, cacheNamespace } = requireActiveSessionSnapshot();
      const response = await requestFn(buildGetChartDrawingsEndpoint(upperSymbol), {
        method: 'GET',
        signal: options?.signal,
      });

      if (!isActiveBrokerSessionCurrent(identity)) {
        throw new StaleBrokerSessionError();
      }

      if (response.status === 404) {
        return Object.freeze({
          status: 'ok' as const,
          state: Object.freeze({
            symbol: upperSymbol,
            revision: 0,
            drawings: [],
            drawingsHidden: false,
          }),
          identity,
          cacheNamespace,
        });
      }

      const json = await parseOptionalJsonBody(response);
      if (!isActiveBrokerSessionCurrent(identity)) {
        throw new StaleBrokerSessionError();
      }

      if (!response.ok) {
        throw new ChartDrawingsApiError(
          `Failed to load chart drawings (${response.status}).`,
          response.status,
          json,
        );
      }

      const parsed = parseServerChartDrawingsEnvelope(json, upperSymbol);
      return Object.freeze({
        status: 'ok' as const,
        state: Object.freeze({
          symbol: parsed.symbol || upperSymbol,
          revision: parsed.revision,
          drawings: parsed.drawings,
          drawingsHidden: parsed.drawingsHidden,
          ...(parsed.updatedAt !== undefined ? { updatedAt: parsed.updatedAt } : {}),
        }),
        identity,
        cacheNamespace,
      });
    },

    /**
     * PUT /api/v2/chart-state/drawings?symbol=<SYM>
     * Body: { drawings, drawings_hidden, expected_revision, client_id }
     */
    async saveDrawings(input: {
      symbol: string;
      drawings: readonly PersistedChartDrawing[];
      drawingsHidden: boolean;
      expectedRevision: number;
      clientId?: string;
      signal?: AbortSignal;
    }): Promise<ChartDrawingsSaveResult> {
      const upperSymbol = normalizeServerDrawingSymbol(input.symbol);
      if (!upperSymbol) {
        throw new ChartDrawingsApiError('Symbol is required to save chart drawings.', 400, null);
      }

      const { identity, cacheNamespace } = requireActiveSessionSnapshot();
      const clientId = input.clientId ?? getChartDrawingsClientId();
      const safeExpectedRevision =
        typeof input.expectedRevision === 'number' &&
        Number.isFinite(input.expectedRevision) &&
        input.expectedRevision >= 0
          ? Math.floor(input.expectedRevision)
          : 0;
      const body = buildPutChartDrawingsBody({
        symbol: upperSymbol,
        drawings: input.drawings,
        drawingsHidden: input.drawingsHidden,
        expectedRevision: safeExpectedRevision,
        clientId,
      });

      const response = await requestFn(buildPutChartDrawingsEndpoint(upperSymbol), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: input.signal,
      });

      if (!isActiveBrokerSessionCurrent(identity)) {
        throw new StaleBrokerSessionError();
      }

      const json = await parseOptionalJsonBody(response);
      if (!isActiveBrokerSessionCurrent(identity)) {
        throw new StaleBrokerSessionError();
      }

      if (isRevisionConflictPayload(response.status, json)) {
        const latest = parseServerChartDrawingsEnvelope(json, upperSymbol);
        return Object.freeze({
          status: 'conflict' as const,
          state: Object.freeze({
            symbol: latest.symbol || upperSymbol,
            revision: latest.revision,
            drawings: latest.drawings,
            drawingsHidden: latest.drawingsHidden,
            ...(latest.updatedAt !== undefined ? { updatedAt: latest.updatedAt } : {}),
          }),
          identity,
          cacheNamespace,
        });
      }

      if (!response.ok) {
        throw new ChartDrawingsApiError(
          `Failed to save chart drawings (${response.status}).`,
          response.status,
          json,
        );
      }

      const parsed = parseServerChartDrawingsEnvelope(json, upperSymbol);
      const savedDrawings = parsed.hasDrawings
        ? parsed.drawings
        : sanitizePersistedChartDrawings(input.drawings);
      const savedHidden = parsed.hasDrawingsHidden
        ? parsed.drawingsHidden
        : Boolean(input.drawingsHidden);
      const savedRevision = parsed.hasRevision ? parsed.revision : safeExpectedRevision + 1;

      return Object.freeze({
        status: 'saved' as const,
        state: Object.freeze({
          symbol: parsed.symbol || upperSymbol,
          revision: savedRevision,
          drawings: savedDrawings,
          drawingsHidden: savedHidden,
          ...(parsed.updatedAt !== undefined ? { updatedAt: parsed.updatedAt } : {}),
        }),
        identity,
        cacheNamespace,
      });
    },

    /**
     * DELETE /api/v2/chart-state/drawings?symbol=<SYM>&expected_revision=N&client_id=<id>
     */
    async clearDrawings(input: {
      symbol: string;
      expectedRevision: number;
      clientId?: string;
      signal?: AbortSignal;
    }): Promise<ChartDrawingsClearResult> {
      const upperSymbol = normalizeServerDrawingSymbol(input.symbol);
      if (!upperSymbol) {
        throw new ChartDrawingsApiError('Symbol is required to clear chart drawings.', 400, null);
      }

      const { identity, cacheNamespace } = requireActiveSessionSnapshot();
      const clientId = input.clientId ?? getChartDrawingsClientId();
      const safeExpectedRevision =
        typeof input.expectedRevision === 'number' &&
        Number.isFinite(input.expectedRevision) &&
        input.expectedRevision >= 0
          ? Math.floor(input.expectedRevision)
          : 0;

      const response = await requestFn(
        buildDeleteChartDrawingsEndpoint(upperSymbol, safeExpectedRevision, clientId),
        {
          method: 'DELETE',
          signal: input.signal,
        },
      );

      if (!isActiveBrokerSessionCurrent(identity)) {
        throw new StaleBrokerSessionError();
      }

      const json = await parseOptionalJsonBody(response);
      if (!isActiveBrokerSessionCurrent(identity)) {
        throw new StaleBrokerSessionError();
      }

      if (isRevisionConflictPayload(response.status, json)) {
        const latest = parseServerChartDrawingsEnvelope(json, upperSymbol);
        return Object.freeze({
          status: 'conflict' as const,
          state: Object.freeze({
            symbol: latest.symbol || upperSymbol,
            revision: latest.revision,
            drawings: latest.drawings,
            drawingsHidden: latest.drawingsHidden,
            ...(latest.updatedAt !== undefined ? { updatedAt: latest.updatedAt } : {}),
          }),
          identity,
          cacheNamespace,
        });
      }

      if (!response.ok) {
        throw new ChartDrawingsApiError(
          `Failed to clear chart drawings (${response.status}).`,
          response.status,
          json,
        );
      }

      const parsed = parseServerChartDrawingsEnvelope(json, upperSymbol);
      const clearedRevision = parsed.hasRevision ? parsed.revision : safeExpectedRevision + 1;
      const clearedHidden = parsed.hasDrawingsHidden ? parsed.drawingsHidden : false;

      return Object.freeze({
        status: 'cleared' as const,
        state: Object.freeze({
          symbol: parsed.symbol || upperSymbol,
          revision: clearedRevision,
          drawings: [],
          drawingsHidden: clearedHidden,
          ...(parsed.updatedAt !== undefined ? { updatedAt: parsed.updatedAt } : {}),
        }),
        identity,
        cacheNamespace,
      });
    },
  };
}

export const chartDrawingsApi = createChartDrawingsApi();
