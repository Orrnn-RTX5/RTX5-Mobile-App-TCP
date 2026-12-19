// ============================================================================
// FILE: src/utils/actionRouteWarmup.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   This file warms up deferred screen JS modules (Order Ticket, Journal,
//   Accounts, Brokers, Broker Detail, Symbol Details, Market Statistics) one
//   at a time during idle turns after startup, and kicks off a background fetch
//   of the public broker server directory.
//
//   HOW IT CONNECTS TO THE UI:
//   - Mounted by the bottom-tabs layout (`app/(tabs)/_layout.tsx`) so that when
//     a user taps "New Order", "Manage accounts", "+" (Find Broker), or a symbol's
//     "Properties" / "Statistics" sheet item, the target screen module is already
//     in memory and mounts immediately without a first-open lag.
// ============================================================================

import { JOURNAL_ROUTE_CACHE_KEY, loadJournalScreenRoute } from '../features/settings/JournalScreen/deferredRoute';
import {
  ACCOUNTS_ROUTE_MODULE_CACHE_KEY,
  loadAccountsScreenRoute,
} from '../features/settings/accountsScreenPreload';
import {
  BROKERS_ROUTE_MODULE_CACHE_KEY,
  loadBrokersScreenRoute,
} from '../features/settings/BrokersScreen/brokersScreenPreload';
import {
  BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY,
  loadBrokerDetailScreenRoute,
} from '../features/settings/brokerDetailScreenPreload';
import {
  MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY,
  SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
  loadMarketStatisticsScreenRoute,
  loadSymbolPropertiesScreenRoute,
} from '../features/quotes/quotesRoutePreloads';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from '../features/trade/orderTicketScreenPreload';
import { preloadDeferredRouteModule } from '../ui/components/DeferredRouteMount';
import { prefetchBrokerServers } from '../query/broker';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from './devicePerformanceTier';
import { scheduleIdleWork } from './startupScheduler';
import { isStartupBackgroundWorkAllowed, subscribeStartupBackgroundWork } from './startupWorkGate';
import { createStartupWorkQueue } from './startupWorkQueue';

// Initial delay (180ms) before the first deferred screen module warmup is scheduled.
const ACTION_DEFERRED_MODULE_WARMUP_DELAY_MS = 180;

// Ordered list of heavy action-destination route modules to pre-evaluate during idle turns.
// Quotes is the landing tab, so warm Order Ticket and the three quote info routes first.
const ACTION_DEFERRED_MODULE_WARMUPS = [
  { cacheKey: ORDER_TICKET_ROUTE_MODULE_CACHE_KEY, load: loadOrderTicketScreenRoute },

  // Quotes symbol action-sheet destinations hide their heavy screens behind
  // DeferredRouteModule so the sheet tap commits only a light launch preview;
  // warm their modules early so the preview hands off in a single frame.
  { cacheKey: SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY, load: loadSymbolPropertiesScreenRoute },
  { cacheKey: MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY, load: loadMarketStatisticsScreenRoute },

  { cacheKey: JOURNAL_ROUTE_CACHE_KEY, load: loadJournalScreenRoute },

  // /settings/accounts hides its heavy screen behind DeferredRouteModule. Warm
  // only that module so the first "Manage accounts" tap does not wait for
  // evaluation; prefetching the route itself mounts a hidden navigation tree.
  { cacheKey: ACCOUNTS_ROUTE_MODULE_CACHE_KEY, load: loadAccountsScreenRoute },

  // Accounts' + action shows a mounted Brokers shell first; keep the real
  // screen module warm so the shell-to-route handoff completes within frames.
  { cacheKey: BROKERS_ROUTE_MODULE_CACHE_KEY, load: loadBrokersScreenRoute },

  // A broker row shows a live-data shell immediately; warm the full account
  // form so the shell is replaced by interactive controls within a few frames.
  { cacheKey: BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY, load: loadBrokerDetailScreenRoute },
] as const;

// Tracks whether the one-time broker directory network prefetch has been triggered.
let directoryWarmupStarted = false;

// Reference count of active callers holding `warmActionRoutes()` open.
let warmupOwners = 0;

// Unsubscribe handle for the shared startup background work gate and device RAM tier changes.
let unsubscribeWorkGate: (() => void) | null = null;
let unsubscribeMemoryTier: (() => void) | null = null;

// Sequential idle work queue that evaluates at most one deferred route module per idle turn.
const moduleWarmupQueue = createStartupWorkQueue({
  tasks: ACTION_DEFERRED_MODULE_WARMUPS.map(module => () => {
    if (shouldConserveDeviceMemory() || !hasConfirmedHighRamDevice()) return;
    return preloadDeferredRouteModule(module.cacheKey, module.load);
  }),
  canRun: isStartupBackgroundWorkAllowed,
  schedule: (work, index) => scheduleIdleWork(work, {
    delayMs: index === 0 ? ACTION_DEFERRED_MODULE_WARMUP_DELAY_MS : 0,
    timeoutMs: 1200,
  }),
});

const syncActionWarmupQueueActivation = () => {
  moduleWarmupQueue.setActive(warmupOwners > 0 && hasConfirmedHighRamDevice());
};

// Starts warming action destination modules and the broker server list; returns a cleanup function for `useEffect`.
export function warmActionRoutes() {
  if (!directoryWarmupStarted) {
    directoryWarmupStarted = true;

    // Directory reads are coalesced independently from optional module work;
    // the initial broker picker needs this data while auth prewarming pauses.
    void prefetchBrokerServers().catch(() => undefined);
  }

  // Skip speculative background module preloading immediately when already classified
  // as memory-conserving (<= 4 GB / low-end tier). When physical RAM has not yet been
  // probed, stay subscribed via `subscribeDeviceMemoryConservation` so only confirmed
  // > 4.25 GiB devices actually activate the deferred module warmup queue.
  if (shouldConserveDeviceMemory()) {
    return () => {};
  }

  // Increment active owner count and activate the idle module queue only once high RAM is confirmed.
  warmupOwners += 1;
  if (warmupOwners === 1) {
    unsubscribeWorkGate = subscribeStartupBackgroundWork(moduleWarmupQueue.refresh);
    unsubscribeMemoryTier = subscribeDeviceMemoryConservation(syncActionWarmupQueueActivation);
    syncActionWarmupQueueActivation();
  }

  let disposed = false;

  // Cleanup callback that pauses the warmup queue if all owners unmount.
  return () => {
    if (disposed) return;
    disposed = true;
    warmupOwners -= 1;
    if (warmupOwners === 0) {
      unsubscribeWorkGate?.();
      unsubscribeWorkGate = null;
      unsubscribeMemoryTier?.();
      unsubscribeMemoryTier = null;
      moduleWarmupQueue.setActive(false);
    }
  };
}
