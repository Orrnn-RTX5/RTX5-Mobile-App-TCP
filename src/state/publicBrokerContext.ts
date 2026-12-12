// ============================================================================
// FILE: src/state/publicBrokerContext.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Manages the unauthenticated (guest) public broker routing context
//   (`PublicBrokerContext`) and provides the abortable `publicBrokerFetch`
//   helper for anonymous market data requests (instrument catalog, snapshots,
//   candles, and public configuration):
//     1. `createPublicBrokerContext(record)`: Validates a verified broker
//        directory record via `resolveBrokerEndpointSet`, resolves
//        `extendedApiBase` and `candleWsBase` (`/ws/v2`), rejects unverified
//        `'bridge'` protocols, and returns a frozen `PublicBrokerContext` with
//        a unique `generation` and `cacheNamespace`.
//     2. `setPublicBrokerContext(record)`: Aborts all in-flight anonymous HTTP
//        requests from the prior broker selection, advances `generation`,
//        stores the new context, and notifies subscribers.
//     3. `publicBrokerFetch(path, signal, extended)`: Executes a timed,
//        credential-less `GET` request with header `'X-Broker-ID'` and rejects
//        if the active public broker context changes before the response arrives.
// ============================================================================

// Broker endpoint-set resolver and HTTPS/API URL normalizers.
import { resolveBrokerEndpointSet, normalizeBrokerHttpsUrl, ensureBrokerRestApiBase } from '../api/brokerRouting';

// Type describing a broker service discovery record from the directory.
import type { BrokerServiceDiscovery } from '../api/brokerRouting';

// Timed `fetch` wrapper that records API latency telemetry and enforces timeouts.
import { timedFetch } from '../utils/apiLatency';

// Immutable descriptor for the currently selected guest/public broker context.
export type PublicBrokerContext = Readonly<{
  brokerId: string; name: string; apiBase: string; extendedApiBase: string;
  feedWsBase: string; candleWsBase: string; feedStatusUrl: string;
  feedBrokerId: string; protocolMode: 'gateway-v2' | 'bridge';
  configVersion: string; generation: number; cacheNamespace: string;
  endpoints: Extract<ReturnType<typeof resolveBrokerEndpointSet>, { ok: true }>['endpoints'];
}>;

// Directory record shape accepted by `createPublicBrokerContext` / `setPublicBrokerContext`.
export type PublicBrokerRecord = BrokerServiceDiscovery & {
  broker_name?: string; extended_api_url?: string; extended_api_origin?: string;
  feed_broker_id?: string; protocol_mode?: string;
};

// Monotonically increasing counter incremented on every guest broker switch.
let generation = 0;

// Currently active guest broker context, or `null` when none is selected.
let current: PublicBrokerContext | null = null;

// Registered listener callbacks notified when `current` changes.
const listeners = new Set<() => void>();

// Set of active `AbortController` instances for in-flight `publicBrokerFetch` requests.
const requests = new Set<AbortController>();

/** Only supported directory records can activate routing. Persisted URLs are never input. */
export function createPublicBrokerContext(record: PublicBrokerRecord): PublicBrokerContext {
  // Validate the directory record's core endpoint set (`apiBase`, `feedWsBase`, `feedStatusUrl`, `servicesDomain`).
  const result = resolveBrokerEndpointSet(record);
  if (!result.ok) throw new Error(result.message);
  const endpoints = result.endpoints;

  // Normalize optional `extended_api_url` / `extended_api_origin`, falling back to `endpoints.apiBase`.
  const extended = record.extended_api_url ?? record.extended_api_origin;
  const extendedApiBase = extended ? ensureBrokerRestApiBase(normalizeBrokerHttpsUrl(extended)) : endpoints.apiBase;
  if (!extendedApiBase) throw new Error('Invalid directory extended API origin.');

  // Only `'gateway-v2'` is supported for guest market data.
  if (record.protocol_mode && !['gateway-v2', 'bridge'].includes(record.protocol_mode)) throw new Error('Unsupported public market protocol.');
  if (record.protocol_mode === 'bridge') throw new Error('Bridge provider has not been verified for guest market data.');

  // Derive the `/ws/v2` candle WebSocket URL from `endpoints.apiBase`.
  const root = new URL(endpoints.apiBase);
  const wsProto = root.protocol === 'http:' ? 'ws:' : 'wss:';

  // Return the frozen `PublicBrokerContext` bound to the next `generation`.
  return Object.freeze({ brokerId: endpoints.brokerId, name: record.broker_name || endpoints.brokerId,
    apiBase: endpoints.apiBase, extendedApiBase, feedWsBase: endpoints.feedWsBase,
    candleWsBase: `${wsProto}//${root.host}/ws/v2`, feedStatusUrl: endpoints.feedStatusUrl,
    feedBrokerId: record.feed_broker_id?.trim() || endpoints.brokerId, protocolMode: 'gateway-v2',
    configVersion: endpoints.configVersion, generation: generation + 1,
    cacheNamespace: `public-market:${encodeURIComponent(endpoints.brokerId)}:${generation + 1}`, endpoints });
}

// Activates a new `PublicBrokerContext` (or `null`), aborting all in-flight guest requests and notifying subscribers.
export function setPublicBrokerContext(record: PublicBrokerRecord | null): PublicBrokerContext | null {
  const next = record ? createPublicBrokerContext(record) : null;
  requests.forEach(controller => controller.abort()); requests.clear(); generation += 1;
  current = next; listeners.forEach(listener => listener()); return current;
}

// Returns the currently active `PublicBrokerContext`, or `null` if none is selected.
export const getPublicBrokerContext = () => current;

// Returns the currently active `PublicBrokerContext`, or throws if none is selected.
export function requirePublicBrokerContext(): PublicBrokerContext {
  if (!current) throw new Error('Select a verified broker before loading market data.'); return current;
}

// Returns `true` if `context` is still the active `PublicBrokerContext`.
export const isPublicBrokerContextCurrent = (context: PublicBrokerContext) => current === context;

// Subscribes `listener` to guest broker context changes and returns an unsubscribe function.
export function subscribePublicBrokerContext(listener: () => void): () => void {
  listeners.add(listener); return () => { listeners.delete(listener); };
}

// `news-backend` behind the broker TCP access server rejects client-supplied
// `X-Broker-ID` headers on `/api/v1/news*` and `/api/v1/calendar*` with HTTP 401
// (`unauthorized tenant spoof attempt`); omit `X-Broker-ID` on those routes.
function isPublicNewsServicePath(path: string): boolean {
  const pathname = path.split('?', 1)[0];
  return (
    pathname === '/api/v1/news' ||
    pathname.startsWith('/api/v1/news/') ||
    pathname === '/api/v1/calendar' ||
    pathname.startsWith('/api/v1/calendar/')
  );
}

/** Anonymous policy shared by catalog, snapshots, candles, news, calendar, and public configuration. */
export async function publicBrokerFetch(path: string, signal?: AbortSignal, extended = false): Promise<Response> {
  // Capture the active guest broker context and wire an `AbortController` to both `signal` and `requests`.
  const context = requirePublicBrokerContext(); const controller = new AbortController();
  const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort(); requests.add(controller);

  // Select the base URL (`origin` for root `/api/...` paths, `extendedApiBase` when `extended === true`, else `apiBase`).
  const base = path.startsWith('/api/') ? new URL(context.apiBase).origin : (extended ? context.extendedApiBase : context.apiBase);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (!isPublicNewsServicePath(path)) {
    headers['X-Broker-ID'] = context.brokerId;
  }
  try {
    // Perform an unauthenticated `GET` request (omitting `X-Broker-ID` on news/calendar routes).
    const response = await timedFetch(`${base}${path}`, {
      method: 'GET', credentials: 'omit', headers, signal: controller.signal,
    }, { label: 'guest.public', method: 'GET', endpoint: path.split('?')[0], source: 'candles', timeoutMs: (path.startsWith('/candles/') || path.startsWith('/api/v1/candles')) ? 0 : 10000 });

    // Reject if the guest broker context changed while the fetch was in flight.
    if (!isPublicBrokerContextCurrent(context)) throw new Error('Broker selection changed.'); return response;
  } finally { requests.delete(controller); signal?.removeEventListener('abort', abort); }
}
