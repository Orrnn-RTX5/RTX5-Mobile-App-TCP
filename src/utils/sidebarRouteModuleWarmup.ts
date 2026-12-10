/**
 * ============================================================================
 * FILE: src/utils/sidebarRouteModuleWarmup.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file preloads the deferred screen modules reachable from the Sidebar
 * drawer (`Trade`, `Settings`, `About`, `UserGuide`, `Help`, `Journal`,
 * `EconomicCalendar`, `Accounts`, and `Interface`) one by one during idle CPU
 * slices via `scheduleIdleWork`.
 *
 * Why this matters for the UI:
 * Warming these screen modules in the background ensures that selecting any
 * destination from the Sidebar drawer reveals the target screen immediately
 * without waiting on a cold dynamic `import()`.
 * ============================================================================
 */

// Import the Journal route cache key and loader function.
import { JOURNAL_ROUTE_CACHE_KEY, loadJournalScreenRoute } from '../features/settings/JournalScreen/deferredRoute';

// Import the Accounts route cache key and loader function.
import {
  ACCOUNTS_ROUTE_MODULE_CACHE_KEY,
  loadAccountsScreenRoute,
} from '../features/settings/accountsScreenPreload';

// Import the shared deferred route module cache preloader.
import { preloadDeferredRouteModule } from '../ui/components/DeferredRouteMount';

import { Platform } from 'react-native';

// Import the idle scheduler so module preloading never competes with animations or user touches.
import { scheduleIdleWork } from './startupScheduler';
import { shouldConserveDeviceMemory } from './devicePerformanceTier';

// Delay before warming the first Sidebar destination module (0ms -> next idle slot).
const SIDEBAR_ROUTE_MODULE_WARMUP_INITIAL_DELAY_MS = 0;

// Delay between warming consecutive Sidebar destination modules (16ms).
const SIDEBAR_ROUTE_MODULE_WARMUP_BATCH_DELAY_MS = 16;

// Maximum idle timeout for the first warmup slice (450ms).
const SIDEBAR_ROUTE_MODULE_WARMUP_INITIAL_TIMEOUT_MS = 450;

// Maximum idle timeout for each subsequent warmup slice (650ms).
const SIDEBAR_ROUTE_MODULE_WARMUP_BATCH_TIMEOUT_MS = 650;

// Ordered list of Sidebar destination screen modules to preload into `DeferredRouteMount`'s cache.
const SIDEBAR_ROUTE_MODULE_LOADERS = [
  { key: 'trade/index', load: () => import('../features/trade/TradeScreen').then((module) => module.TradeScreen) },
  { key: 'settings/index', load: () => import('../features/settings/SettingsScreen').then((module) => module.SettingsScreen) },
  { key: 'settings/about', load: () => import('../features/settings/AboutScreen').then((module) => module.AboutScreen) },
  { key: 'settings/user-guide', load: () => import('../features/settings/UserGuideScreen').then((module) => module.UserGuideScreen) },
  { key: 'settings/help', load: () => import('../features/settings/HelpScreen').then((module) => module.HelpScreen) },
  { key: JOURNAL_ROUTE_CACHE_KEY, load: loadJournalScreenRoute },
  { key: 'settings/economic-calendar', load: () => import('../features/settings/EconomicCalendarScreen').then((module) => module.EconomicCalendarScreen) },
  { key: ACCOUNTS_ROUTE_MODULE_CACHE_KEY, load: loadAccountsScreenRoute },
  { key: 'settings/interface', load: () => import('../features/settings/InterfaceScreen').then((module) => module.InterfaceScreen) },
] as const;

// Module-level guard ensuring the Sidebar route warmup sequence runs only once.
let sidebarRouteModuleWarmupStarted = false;

// Starts idle-sliced preloading of all Sidebar destination modules and returns a cancel function.
export function warmSidebarRouteModules() {
  // On Android (or memory-conservation devices), skip speculative idle route-module warmups
  // so Metro `inlineRequires` loads unvisited Sidebar screens on demand instead of pinning heap.
  if (Platform.OS === 'android' || sidebarRouteModuleWarmupStarted || shouldConserveDeviceMemory()) {
    return () => {};
  }

  sidebarRouteModuleWarmupStarted = true;
  let cancelled = false;
  const cancelScheduledWork: Array<() => void> = [];
  let cursor = 0;

  // Loads one Sidebar destination module per idle slice, then schedules the next slice.
  const warmNextModule = () => {
    if (cancelled || cursor >= SIDEBAR_ROUTE_MODULE_LOADERS.length) {
      return;
    }

    const module = SIDEBAR_ROUTE_MODULE_LOADERS[cursor];
    cursor += 1;
    void preloadDeferredRouteModule(module.key, module.load).catch(() => undefined);

    // If more modules remain, schedule the next module load in a subsequent idle slot.
    if (cursor < SIDEBAR_ROUTE_MODULE_LOADERS.length) {
      const cancel = scheduleIdleWork(warmNextModule, {
        delayMs: SIDEBAR_ROUTE_MODULE_WARMUP_BATCH_DELAY_MS,
        timeoutMs: SIDEBAR_ROUTE_MODULE_WARMUP_BATCH_TIMEOUT_MS,
      });

      cancelScheduledWork.push(cancel);
    }
  };

  // Kick off the first idle warmup slice.
  const cancelInitialWarmup = scheduleIdleWork(warmNextModule, {
    delayMs: SIDEBAR_ROUTE_MODULE_WARMUP_INITIAL_DELAY_MS,
    timeoutMs: SIDEBAR_ROUTE_MODULE_WARMUP_INITIAL_TIMEOUT_MS,
  });

  cancelScheduledWork.push(cancelInitialWarmup);

  // Return a cleanup callback that cancels any pending idle timers and resets the start flag if incomplete.
  return () => {
    cancelled = true;
    if (cursor < SIDEBAR_ROUTE_MODULE_LOADERS.length) {
      sidebarRouteModuleWarmupStarted = false;
    }

    cancelScheduledWork.forEach((cancel) => cancel());
    cancelScheduledWork.length = 0;
  };
}
