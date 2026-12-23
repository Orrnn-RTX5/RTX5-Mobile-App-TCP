// ============================================================================
// FILE: src/query/calculators.ts
// PURPOSE: TanStack Query hooks for the backend trading calculators API
//          (`POST /api/v2/calculate/margin` and `POST /api/v2/calculate/profit`).
//          Treats idempotent calculation POST endpoints as cached queries keyed
//          by the active broker session namespace and full input payload.
//
// IN THE UI:
// - Powers pre-trade margin requirement and estimated profit/loss readouts in
//   trading calculator views and order ticket previews when the user adjusts
//   symbol, volume, side, leverage, or open/close prices.
// ============================================================================

/**
 * TanStack Query hooks for the calculators API.
 *
 * Both endpoints are POST requests that act as pure reads (idempotent given
 * the same inputs). We use useQuery with the full payload as the cache key
 * so React Query deduplicates and caches identical calculations automatically.
 *
 * Hooks:
 *  useMarginCalculation(payload) — POST /api/v2/calculate/margin
 *  useProfitCalculation(payload) — POST /api/v2/calculate/profit
 */

// Import TanStack Query's `useQuery` hook.
import { useQuery } from '@tanstack/react-query';

// React's external-store subscription, used to (un)gate calculator queries
// the moment feed health flips to/from `provider_down`.
import { useSyncExternalStore } from 'react';

// Import calculator API methods and request payload types.
import {
  calculatorsApi,
  isCalculatorCoolingDown,
  isCalculatorCooldownError,
  MarginCalcPayload,
  ProfitCalcPayload,
} from '../api/calculators';

// Import session-scoping helpers to isolate calculator caches per broker session.
import {
  getSessionQueryCacheNamespace,
  runSessionBoundQuery,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';
import { createBoundedQueryRetry } from './retryPolicy';

// Live feed-health snapshot/subscription (read-only use of the market feed
// state machine): calculators are gated while the provider is down so a
// dead upstream does not turn into a POST storm.
import {
  getFeedHealthRenderSnapshot,
  subscribeFeedHealth,
} from '../market/feedHealthRuntime';
import {
  feedHealthStateMatchesIdentity,
  type FeedHealthIdentity,
  type FeedHealthState,
} from '../market/feedHealthState';
import type { ActiveBrokerSession } from '../state/activeBrokerSession';

// Root query key identifier for all calculator queries.
export const CALCULATOR_KEY = 'calc';

/** Builds the feed-health identity for a broker session (null without one). */
export function buildCalculatorFeedIdentity(
  session: ActiveBrokerSession | null,
): FeedHealthIdentity | null {
  if (!session) return null;
  return {
    brokerId: session.brokerId,
    accountLogin: String(session.accountLogin ?? ''),
    sessionEpoch: session.sessionEpoch,
  };
}

/**
 * True only when the feed-health state belongs to this exact session and
 * reports `provider_down`. A mismatched/unbound feed state never gates
 * calculators (the price socket may simply not be bound yet).
 */
export function isCalculatorFeedProviderDown(
  state: FeedHealthState,
  identity: FeedHealthIdentity | null,
): boolean {
  return Boolean(
    identity &&
    state.status === 'provider_down' &&
    feedHealthStateMatchesIdentity(state, identity),
  );
}

// Subscribes the render to meaningful feed-health transitions and reports
// whether this session's provider is down.
function useCalculatorProviderDown(session: ActiveBrokerSession | null): boolean {
  const snapshot = useSyncExternalStore(
    subscribeFeedHealth,
    getFeedHealthRenderSnapshot,
  );
  return isCalculatorFeedProviderDown(snapshot, buildCalculatorFeedIdentity(session));
}

// Retry once on transient failure, but never on a breaker-cooldown rejection
// (no request was sent; retrying would just spin locally and re-fail).
const calculatorRetry = createBoundedQueryRetry(1);
const retryCalculatorQuery = (failureCount: number, error: unknown): boolean =>
  !isCalculatorCooldownError(error) && calculatorRetry(failureCount, error);

// Builds a session-scoped query key for a margin calculation payload.
export const getMarginCalculationQueryKey = (
  cacheNamespace: string,
  payload: MarginCalcPayload | null,
) => [CALCULATOR_KEY, cacheNamespace, 'margin', payload] as const;

// Builds a session-scoped query key for a profit calculation payload.
export const getProfitCalculationQueryKey = (
  cacheNamespace: string,
  payload: ProfitCalcPayload | null,
) => [CALCULATOR_KEY, cacheNamespace, 'profit', payload] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Margin calculation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch margin metrics from the server for a proposed trade.
 *
 * Enabled only when all required fields are valid (account_login, symbol,
 * volume > 0). The query is keyed on the full payload so changing any input
 * triggers a new server fetch automatically.
 *
 * @param payload - Calculation inputs (pass null to disable)
 */
export function useMarginCalculation(payload: MarginCalcPayload | null) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Gate while this session's feed provider is down or the 503 breaker is cooling.
  const providerDown = useCalculatorProviderDown(session);

  // Enable the query only when a session exists and the payload has valid account_login, symbol, and positive volume.
  const enabled =
    Boolean(session) &&
    !providerDown &&
    !isCalculatorCoolingDown(cacheNamespace) &&
    payload !== null &&
    !!payload.account_login &&
    !!payload.symbol &&
    payload.volume > 0;

  // Register and return the TanStack Query observer for the margin calculation.
  return useQuery({
    // Key the cache entry by session namespace and full calculation input payload.
    queryKey: getMarginCalculationQueryKey(cacheNamespace, payload),

    // Execute the POST calculation inside the session-bound provenance guard.
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => calculatorsApi.calculateMargin(payload!, cacheNamespace),
    ),

    // Gate execution on valid session and input fields.
    enabled,

    // Cache for 30s — live prices shift margin slightly but not dramatically
    staleTime: 30_000,

    // Retry once on transient failure (skipping 4xx/aborts/suspension and breaker cooldowns).
    retry: retryCalculatorQuery,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Profit calculation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch profit/loss estimate from the server for a price scenario.
 *
 * Enabled only when all fields are present and both prices are non-zero.
 * The query re-runs whenever open_price or close_price changes.
 *
 * @param payload - Calculation inputs (pass null to disable)
 */
export function useProfitCalculation(payload: ProfitCalcPayload | null) {
  // Read the active authenticated broker session snapshot.
  const session = useActiveBrokerQuerySession();

  // Resolve the session's immutable cache namespace.
  const cacheNamespace = getSessionQueryCacheNamespace(session);

  // Gate while this session's feed provider is down or the 503 breaker is cooling.
  const providerDown = useCalculatorProviderDown(session);

  // Enable the query only when a session exists and symbol, volume, open_price, and close_price are all positive/valid.
  const enabled =
    Boolean(session) &&
    !providerDown &&
    !isCalculatorCoolingDown(cacheNamespace) &&
    payload !== null &&
    !!payload.symbol &&
    payload.volume > 0 &&
    payload.open_price > 0 &&
    payload.close_price > 0;

  // Register and return the TanStack Query observer for the profit calculation.
  return useQuery({
    // Key the cache entry by session namespace and full profit calculation payload.
    queryKey: getProfitCalculationQueryKey(cacheNamespace, payload),

    // Execute the POST calculation inside the session-bound provenance guard.
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => calculatorsApi.calculateProfit(payload!, cacheNamespace),
    ),

    // Gate execution on valid session and input fields.
    enabled,

    // Keep identical profit scenario results fresh for 30 seconds.
    staleTime: 30_000,

    // Retry once on transient failure (skipping 4xx/aborts/suspension and breaker cooldowns).
    retry: retryCalculatorQuery,
  });
}
