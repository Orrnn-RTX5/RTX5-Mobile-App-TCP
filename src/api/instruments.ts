// ============================================================================
// FILE: src/api/instruments.ts
// PURPOSE: Fetches the authenticated broker instrument catalog (`GET /instruments`)
//          with single-flight request deduplication per session/credential
//          generation and resolves per-symbol metadata (`fetchInstrumentMeta`).
//
// WHAT IT DOES IN THE UI:
//   - Powers the Market Watch / Symbol Picker search catalog on the Watchlist
//     and Dashboard screens.
//   - Supplies per-symbol metadata (`digits`, `point`, `tickSize`, volume limits,
//     `stopsLevel`, contract size) to the Order Ticket, Position Modify modal,
//     Chart screen, and Symbol Specification screen.
// ============================================================================

// Import authenticated JSON API client and session-safe cache commit helper.
import { apiJsonClient, commitApiJson } from './apiClient';

// Import stale-session error and typed JSON response envelope.
import { StaleBrokerSessionError, type BrokerApiJsonResponse } from './brokerApi';

// Import active broker session provenance capture to bind requests to the current account and token generation.
import { captureActiveBrokerSession, captureActiveBrokerSessionProvenance } from '../state/activeBrokerSession';

// Import the bounded loopback bridge readiness wait and lifecycle suspension check.
import { isLoopbackBridgeUrl, waitForLoopbackBridgeReady } from '../utils/loopbackBridgeReady';
import { isAbortOrLifecycleSuspensionError } from '../utils/apiLatency';

// Import symbol normalization utilities for human-readable error labels.
import { normalizeQuoteSymbolKey, normalizeSymbol } from '../domain/symbols';

// Import instrument metadata cache and payload normalization helpers.
import {
  cacheInstrumentMeta,
  findInstrumentMetaInCatalogPayload,
  getCachedInstrumentMeta,
  normalizeInstrumentMetaPayload,
  primeInstrumentMetaCacheFromCatalogPayload,
  type InstrumentMetaDTO,
} from './instrumentMeta';

// Re-export the normalized InstrumentMetaDTO type and cache helpers for feature modules.
export type { InstrumentMetaDTO };

export {
  getCachedInstrumentMeta,
  normalizeInstrumentMetaPayload,
  primeInstrumentMetaCacheFromCatalogPayload,
};

/**
 * Bootstrap, the symbol picker and individual metadata lookups share a single
 * in-flight catalog read for the same session and credential generation.
 */
const catalogRequests = new Map<string, Promise<BrokerApiJsonResponse<unknown>>>();

/**
 * Fetches the full `/instruments` catalog for the active broker session identified by `cacheNamespace`.
 * Coalesces concurrent requests from app bootstrap, the symbol picker, and order ticket metadata queries
 * into a single HTTP GET call while verifying session ownership before returning.
 */
export async function fetchInstrumentCatalogResponse(
  cacheNamespace: string,
): Promise<BrokerApiJsonResponse<unknown>> {
  // Capture the active session provenance and reject immediately if `cacheNamespace` is no longer active.
  const provenance = captureActiveBrokerSessionProvenance();
  if (!provenance || provenance.cacheNamespace !== cacheNamespace) {
    throw new StaleBrokerSessionError();
  }

  // Key the in-flight map by namespace, credential generation, and credential identity so token rotation starts a fresh request.
  const key = `${cacheNamespace}:${provenance.credentialGeneration}:${provenance.credentialIdentity}`;
  let request = catalogRequests.get(key);
  if (!request) {
    // Issue a single authenticated GET request to `/instruments`. A loopback
    // bridge session first waits briefly for the local bridge to accept
    // connections, and retries once after another readiness wait when the
    // first attempt fails for a non-abort, still-current-session reason.
    // Non-loopback sessions go straight to the request with no extra calls.
    request = (async () => {
      const apiBase = captureActiveBrokerSession()?.session.apiBase ?? '';
      if (!isLoopbackBridgeUrl(apiBase)) {
        return apiJsonClient<unknown>('/instruments');
      }

      await waitForLoopbackBridgeReady(apiBase, { maxWaitMs: 2500 });
      try {
        const firstResult = await apiJsonClient<unknown>('/instruments');
        // Retry once if the loopback bridge returned transient 502/503/504 while its
        // upstream Binary TCP mux tunnel was still finishing cold-start handshake.
        if (
          !firstResult.ok &&
          (firstResult.status === 502 || firstResult.status === 503 || firstResult.status === 504) &&
          captureActiveBrokerSessionProvenance()?.cacheNamespace === cacheNamespace
        ) {
          await waitForLoopbackBridgeReady(apiBase, { maxWaitMs: 2500 });
          return await apiJsonClient<unknown>('/instruments');
        }
        return firstResult;
      } catch (error) {
        if (isAbortOrLifecycleSuspensionError(error)) throw error;
        if (captureActiveBrokerSessionProvenance()?.cacheNamespace !== cacheNamespace) throw error;
        await waitForLoopbackBridgeReady(apiBase, { maxWaitMs: 2500 });
        return apiJsonClient<unknown>('/instruments');
      }
    })();
    catalogRequests.set(key, request);
    const ownedRequest = request;

    // Remove the in-flight promise once it settles so future refreshes fetch fresh server data.
    const release = () => {
      if (catalogRequests.get(key) === ownedRequest) catalogRequests.delete(key);
    };

    void request.then(release, release);
  }

  // Wait for the shared in-flight request to settle.
  const result = await request;

  // Each caller revalidates the response owner after its own await. A shared
  // promise never authorizes a write after broker/account/credential changes.
  return commitApiJson(result, cacheNamespace, () => {
    // Throw an HTTP status-annotated Error when the backend responds with a non-2xx status.
    if (!result.ok) {
      throw Object.assign(new Error('Failed to fetch the instrument catalog'), { status: result.status });
    }

    return result;
  });
}

/**
 * Resolve one instrument's metadata.
 *
 * Contract v3: `GET /instruments/{symbol}` does not exist (404). The symbol is
 * looked up in the cached `GET /instruments` list (a bare array), fetching the
 * list once when the cache has no entry for this session.
 */
export async function fetchInstrumentMeta(
  symbol: string,
  cacheNamespace: string,
): Promise<InstrumentMetaDTO> {
  // Require a non-empty session cache namespace.
  if (!cacheNamespace) {
    throw new Error('Instrument metadata requires an active session cache namespace.');
  }

  // Reject immediately if the caller's session is no longer the active broker session.
  if (captureActiveBrokerSessionProvenance()?.cacheNamespace !== cacheNamespace) {
    throw new StaleBrokerSessionError();
  }

  // Return immediately if the symbol's metadata is already cached for this session namespace.
  const cached = getCachedInstrumentMeta(symbol, cacheNamespace);
  if (cached) return cached;

  // Otherwise fetch (or join the in-flight fetch for) the session's `/instruments` catalog.
  const result = await fetchInstrumentCatalogResponse(cacheNamespace);

  // Commit the catalog to the session-scoped metadata cache only if this session still owns the runtime.
  const found = commitApiJson(result, cacheNamespace, (catalog) => {
    // Another metadata caller or bootstrap may have primed this shared catalog
    // while we awaited it. Avoid re-normalizing every instrument for each row
    // of a newly opened symbol picker/order ticket.
    const primed = getCachedInstrumentMeta(symbol, cacheNamespace);
    if (primed) return primed;

    // Prime the entire catalog into the session-scoped cache once.
    primeInstrumentMetaCacheFromCatalogPayload(catalog, cacheNamespace);

    // Look up the requested symbol in the primed cache or directly in the catalog payload.
    const meta = getCachedInstrumentMeta(symbol, cacheNamespace)
      ?? findInstrumentMetaInCatalogPayload(catalog, symbol);
    if (meta) cacheInstrumentMeta(meta, cacheNamespace);

    return meta;
  });

  // Return the resolved metadata when found in the broker's catalog.
  if (found) return found;

  // Throw a descriptive error if the requested symbol does not exist in the broker's catalog.
  const label = normalizeSymbol(symbol) || normalizeQuoteSymbolKey(symbol) || symbol;
  throw new Error(`Instrument ${label} is not in the broker catalog`);
}

/** @internal Test seam to clear in-flight catalog requests between unit tests. */
export const __resetInstrumentCatalogRequestsForTests = (): void => {
  catalogRequests.clear();
};
