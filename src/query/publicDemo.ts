// ============================================================================
// FILE: src/query/publicDemo.ts
// PURPOSE: TanStack Query hooks for the public demo account registration flow
//          (`useOrrnnDemoStatus`, `useOrrnnDemoGroups`, and
//          `useCreateOrrnnDemoAccount`).
//
// IN THE UI:
// - Powers the Demo Account Registration screen (`app/register.tsx`):
//   - `useOrrnnDemoStatus` checks whether the broker's public demo provisioning
//     service is online and polls every 30 seconds while the Register screen is
//     focused.
//   - `useOrrnnDemoGroups` loads selectable demo account groups/currencies/
//     leverage tiers once the demo service is ready.
//   - `useCreateOrrnnDemoAccount` submits the user's registration form to
//     create and sign into a new demo trading account.
// ============================================================================

// Import TanStack Query hooks for queries and mutations.
import { useMutation, useQuery } from '@tanstack/react-query';

// Import public demo API functions, request/response DTOs, and typed error class.
import {
  CreateOrrnnDemoAccountRequest,
  OrrnnDemoAccountResponse,
  getOrrnnDemoStatus,
  getOrrnnDemoGroups,
  createOrrnnDemoAccount,
  OrrnnDemoApiError,
  OrrnnDemoGroupsResponse,
  OrrnnDemoStatusResponse,
} from '../api/publicDemo';
import { shouldRetryQuery } from './retryPolicy';

// Query key for the public demo service status endpoint.
export const ORRNN_DEMO_STATUS_KEY = 'orrnnDemoStatus';

// Query key for the public demo selectable account groups endpoint.
export const ORRNN_DEMO_GROUPS_KEY = 'orrnnDemoGroups';

// Retries transient network (0), server (5xx), or rate-limit (429) errors up to 2 times,
// while respecting global abort, stale-session, background-suspend, and OTA-quiesce guards.
export function shouldRetryDemoStatus(failureCount: number, error: Error): boolean {
  if (!shouldRetryQuery(failureCount, error, 2)) {
    return false;
  }

  if (error instanceof OrrnnDemoApiError) {
    return error.statusCode === 0 || error.statusCode >= 500 || error.statusCode === 429;
  }

  return true;
}

/**
 * Queries and polls the availability of the public demo account registration service.
 */
export function useOrrnnDemoStatus(enabled = true) {
  return useQuery<OrrnnDemoStatusResponse, Error>({
    queryKey: [ORRNN_DEMO_STATUS_KEY],
    queryFn: getOrrnnDemoStatus,
    enabled,
    staleTime: 15 * 1000,
    refetchInterval: enabled ? 30 * 1000 : false,
    retry: shouldRetryDemoStatus,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
  });
}

/**
 * Fetches the list of available demo account groups and configurations.
 */
export function useOrrnnDemoGroups(enabled?: boolean) {
  const isEnabled = enabled ?? true;

  return useQuery<OrrnnDemoGroupsResponse, Error>({
    queryKey: [ORRNN_DEMO_GROUPS_KEY],
    queryFn: getOrrnnDemoGroups,
    enabled: isEnabled,
    staleTime: 5 * 60 * 1000,
    retry: shouldRetryDemoStatus,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
  });
}

/**
 * Mutation hook to provision a new demo trading account.
 */
export function useCreateOrrnnDemoAccount() {
  return useMutation<OrrnnDemoAccountResponse, Error, CreateOrrnnDemoAccountRequest>({
    mutationFn: createOrrnnDemoAccount,

    // Never auto-retry account creation POST requests so duplicate accounts are not created.
    retry: false,
  });
}
