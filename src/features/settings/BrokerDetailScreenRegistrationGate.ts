// =============================================================================
// FILE: src/features/settings/BrokerDetailScreenRegistrationGate.ts
//
// WHAT THIS FILE DOES (in simple words):
// Asks a broker's public configuration endpoint whether new Demo or Real
// account sign-ups are enabled, and returns simple true/false flags so the
// Broker Detail screen (and its fast launch cover) know which sign-up buttons
// to show or hide.
//
// HOW IT WORKS:
// Uses TanStack Query (a caching library for network requests) to fetch
// `/broker/config` once and share the result for 5 minutes across both the
// launch cover and the full BrokerDetailScreen without making duplicate calls.
// While loading, sign-up buttons stay hidden so they never flash and disappear.
//
// WORDS USED:
// - Sign-up gate: Simple true/false visibility rules controlling registration UI.
// - TanStack Query (useQuery): Manages fetching, caching, and retrying API data.
// - REST API base: The broker's web server address (for example,
//   https://example.com/api/v2) used to request public config.
// =============================================================================

import { useQuery } from '@tanstack/react-query';
import {
  getPublicBrokerConfig,
  resolveBrokerSignUpAvailability,
  type BrokerSignUpAvailability,
} from '../../api/broker';
import { ensureBrokerRestApiBase } from '../../api/brokerRouting';
import { createBoundedQueryRetry } from '../../query/retryPolicy';

export const PUBLIC_BROKER_SIGN_UP_CONFIG_KEY = 'publicBrokerSignUpConfig';

export type BrokerSignUpGate = Readonly<{
  /** Real-account sign-up may be shown. */
  real: boolean;

  /** Demo-account sign-up may be shown. */
  demo: boolean;

  /** Any sign-up entry point may be shown. */
  any: boolean;
}>;

const visible = (availability: BrokerSignUpAvailability, loading: boolean): boolean =>
  // Hidden while loading (no flash for brokers that disallow sign-up) and when
  // the broker says "false". A failed or flag-less config keeps the legacy UI.
  !loading && availability !== 'disabled';

/**
 * Contract v3: sign-up follows the selected broker's public
 * `/broker/config` `registration_enabled` / `demo_registration_enabled`.
 * Both Trivanta and Orrnn report false, so their sign-up entries are hidden.
 */
export function useBrokerSignUpGate(serverUrl: string | null | undefined): BrokerSignUpGate {
  const apiBase = ensureBrokerRestApiBase(serverUrl ?? '');
  const query = useQuery({
    queryKey: [PUBLIC_BROKER_SIGN_UP_CONFIG_KEY, apiBase],
    queryFn: () => getPublicBrokerConfig(apiBase),
    enabled: Boolean(apiBase),
    staleTime: 5 * 60 * 1000,
    retry: createBoundedQueryRetry(1),
  });

  if (!apiBase) {
    return { real: true, demo: true, any: true };
  }

  const loading = query.isPending && query.fetchStatus !== 'idle';
  const config = query.isError ? null : query.data;

  return {
    real: visible(resolveBrokerSignUpAvailability(config, 'real'), loading),
    demo: visible(resolveBrokerSignUpAvailability(config, 'demo'), loading),
    any: visible(resolveBrokerSignUpAvailability(config, 'any'), loading),
  };
}
