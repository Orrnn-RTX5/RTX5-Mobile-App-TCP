import { useCallback } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

import {
  getSessionQueryCacheNamespace,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';
import { POSITION_HISTORY_KEY } from './positions';

/**
 * Reloads the session's on-screen closed-position history only when it may be
 * out of date: a close invalidated it, its last load failed, or it is older
 * than its stale window. A load that is already running is joined, not
 * restarted.
 *
 * Screens use this for "make sure it is current" moments such as focus or a
 * finished order. A forced refetch there repeats the multi-request history
 * walk after every entry, and the gateway writes a "Position history loaded"
 * row to the account journal for each request.
 */
export function refetchStalePositionHistory(
  queryClient: QueryClient,
  cacheNamespace: string,
): Promise<void> {
  return queryClient.refetchQueries(
    { queryKey: [POSITION_HISTORY_KEY, cacheNamespace], type: 'active', stale: true },
    { cancelRefetch: false },
  );
}

/** Stable `refetchStalePositionHistory` bound to the active broker session. */
export function useRefetchStalePositionHistory(): () => Promise<void> {
  const queryClient = useQueryClient();
  const cacheNamespace = getSessionQueryCacheNamespace(useActiveBrokerQuerySession());
  return useCallback(
    () => refetchStalePositionHistory(queryClient, cacheNamespace),
    [cacheNamespace, queryClient],
  );
}
