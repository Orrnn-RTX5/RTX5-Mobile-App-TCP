/**
 * ============================================================================
 * FILE: src/utils/settingsRouteWarmup.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file preloads the deferred screen modules reachable from the Settings
 * tab (`Register`, `Accounts`, `Brokers`, `BrokerDetail`, `EconomicCalendar`,
 * `Interface`, `Journal`, and `Help`) one by one during idle CPU slices via
 * `scheduleIdleWork`.
 *
 * Why this matters for the UI:
 * Warming these JS modules in the background while the user is browsing
 * Settings ensures that tapping any Settings row mounts the destination screen
 * immediately without waiting for dynamic module loading.
 * ============================================================================
 */

// Import the Journal route cache key and loader function.
import { JOURNAL_ROUTE_CACHE_KEY, loadJournalScreenRoute } from '../features/settings/JournalScreen/deferredRoute';

// Import the Register screen preloader.
import { preloadRegisterScreen } from '../features/settings/registerScreenPreload';

// Import the Accounts screen cache key and loader function.
import {
  ACCOUNTS_ROUTE_MODULE_CACHE_KEY,
  loadAccountsScreenRoute,
} from '../features/settings/accountsScreenPreload';

// Import the Brokers directory screen cache key and loader function.
import {
  BROKERS_ROUTE_MODULE_CACHE_KEY,
  loadBrokersScreenRoute,
} from '../features/settings/BrokersScreen/brokersScreenPreload';

// Import the Broker Detail login screen cache key and loader function.
import {
  BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY,
  loadBrokerDetailScreenRoute,
} from '../features/settings/brokerDetailScreenPreload';

// Import the shared deferred route module cache preloader.
import { preloadDeferredRouteModule } from '../ui/components/DeferredRouteMount';

import { Platform } from 'react-native';

// Import the idle scheduler so module preloading yields to animations and touch events.
import { scheduleIdleWork } from './startupScheduler';
import { shouldConserveDeviceMemory } from './devicePerformanceTier';

// Delay before warming the first Settings destination module (after Settings settles on Android).
const SETTINGS_ROUTE_MODULE_WARMUP_INITIAL_DELAY_MS = Platform.OS === 'android' ? 280 : 0;

// Delay between warming consecutive Settings destination modules (gentle idle spacing on Android).
const SETTINGS_ROUTE_MODULE_WARMUP_BATCH_DELAY_MS = Platform.OS === 'android' ? 60 : 12;

// Maximum idle timeout for the first warmup step (350ms).
const SETTINGS_ROUTE_MODULE_WARMUP_INITIAL_TIMEOUT_MS = 350;

// Maximum idle timeout for each subsequent warmup step (500ms).
const SETTINGS_ROUTE_MODULE_WARMUP_BATCH_TIMEOUT_MS = 500;

// Ordered list of Settings sub-route modules to preload into `DeferredRouteMount`'s cache
// once the user opens the Settings tab so every Settings option opens with 0ms module-load lag.
const SETTINGS_ROUTE_MODULE_LOADERS = [
  { key: ACCOUNTS_ROUTE_MODULE_CACHE_KEY, load: loadAccountsScreenRoute },
  { key: BROKERS_ROUTE_MODULE_CACHE_KEY, load: loadBrokersScreenRoute },
  { key: BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY, load: loadBrokerDetailScreenRoute },
  { key: 'settings/economic-calendar', load: () => import('../features/settings/EconomicCalendarScreen').then((module) => module.EconomicCalendarScreen) },
  { key: 'settings/interface', load: () => import('../features/settings/InterfaceScreen').then((module) => module.InterfaceScreen) },
  { key: 'news', load: () => import('../features/news/NewsScreen').then((module) => module.NewsScreen) },
  { key: JOURNAL_ROUTE_CACHE_KEY, load: loadJournalScreenRoute },
  { key: 'settings/memory-performance', load: () => import('../features/settings/MemoryPerformanceScreen').then((module) => module.MemoryPerformanceScreen) },
  { key: 'settings/help', load: () => import('../features/settings/HelpScreen').then((module) => module.HelpScreen) },
  { key: 'settings/about', load: () => import('../features/settings/AboutScreen').then((module) => module.AboutScreen) },
  { key: 'settings/contact-developer', load: () => import('../features/settings/BugReportScreen').then((module) => module.BugReportScreen as any) },
  { key: 'settings/user-guide', load: () => import('../features/settings/UserGuideScreen').then((module) => module.UserGuideScreen) },
] as const;

// Module-level guard ensuring the Settings route warmup sequence runs only once.
const SETTINGS_SINGLE_DESTINATION_LOADERS: Readonly<Record<string, () => Promise<unknown>>> = {
  '/settings/accounts': () => preloadDeferredRouteModule(ACCOUNTS_ROUTE_MODULE_CACHE_KEY, loadAccountsScreenRoute),
  '/settings/brokers': () => preloadDeferredRouteModule(BROKERS_ROUTE_MODULE_CACHE_KEY, loadBrokersScreenRoute),
  '/settings/economic-calendar': () => import('../features/settings/EconomicCalendarScreen'),
  '/settings/interface': () => import('../features/settings/InterfaceScreen'),
  '/news': () => import('../features/news/NewsScreen'),
  '/settings/journal': () => import('../features/settings/JournalScreen'),
  '/settings/memory-performance': () => import('../features/settings/MemoryPerformanceScreen'),
  '/settings/help': () => import('../features/settings/HelpScreen'),
  '/settings/about': () => import('../features/settings/AboutScreen'),
  '/settings/user-guide': () => import('../features/settings/UserGuideScreen'),
  '/settings/account-deletion': () => import('../features/settings/AboutScreen'),
  '/settings/contact-developer': () => Promise.all([
    import('../features/settings/AboutScreen'),
    import('../features/settings/BugReportScreen'),
  ]),
  '/register-entry': () => import('../features/auth/DemoAccountScreen'),
  '/register': () => import('../features/auth/DemoAccountScreen'),
};

const warmedSingleDestinations = new Set<string>();

/**
 * Warms ONLY the single destination module the user's finger just pressed down on
 * (`onPressIn`). Zero speculative idle RAM is pinned on Android 4 GB devices, while
 * Hermes finishes evaluating that single screen during the ~80-120 ms finger-down
 * window before `onPress` fires `router.push(...)`.
 */
export function warmSettingsDestinationModule(routePath: string): void {
  if (warmedSingleDestinations.has(routePath)) {
    return;
  }
  const loader = SETTINGS_SINGLE_DESTINATION_LOADERS[routePath];
  if (!loader) {
    return;
  }
  warmedSingleDestinations.add(routePath);
  void loader().catch(() => {
    warmedSingleDestinations.delete(routePath);
  });
}

let settingsRouteWarmupStarted = false;
let settingsWarmupPauseUntilMs = 0;

/**
 * Temporarily yields background idle Settings module warming while a native Stack
 * push animation is in flight so speculative `import()` slices never steal frames.
 */
export function pauseSettingsRouteWarmupForTransition(durationMs = 360): void {
  const nextUntil = Date.now() + Math.max(0, durationMs);
  if (nextUntil > settingsWarmupPauseUntilMs) {
    settingsWarmupPauseUntilMs = nextUntil;
  }
}

// Starts idle-sliced preloading of all Settings sub-route modules (strictly off cold start —
// invoked only after the user opens Settings) and returns a cancel function. Low-RAM conserving
// devices stay protected and continue loading screens strictly on demand.
export function warmSettingsRouteModules() {
  if (settingsRouteWarmupStarted || shouldConserveDeviceMemory()) {
    return () => {};
  }

  settingsRouteWarmupStarted = true;
  let cancelled = false;
  const cancelScheduledWork: Array<() => void> = [];
  let cursor = 0;

  // Loads one module per idle slice, then schedules the next slice until all modules are warm.
  const warmNextModule = () => {
    if (cancelled || shouldConserveDeviceMemory()) {
      return;
    }

    const pauseRemainingMs = settingsWarmupPauseUntilMs - Date.now();
    if (pauseRemainingMs > 0) {
      const cancelDeferred = scheduleIdleWork(warmNextModule, {
        delayMs: pauseRemainingMs + 20,
        timeoutMs: pauseRemainingMs + SETTINGS_ROUTE_MODULE_WARMUP_BATCH_TIMEOUT_MS,
      });
      cancelScheduledWork.push(cancelDeferred);
      return;
    }

    // On the first slice, also trigger the standalone Register screen preloader.
    if (cursor === 0) {
      void preloadRegisterScreen().catch(() => undefined);
    }

    if (cursor >= SETTINGS_ROUTE_MODULE_LOADERS.length) {
      return;
    }

    const module = SETTINGS_ROUTE_MODULE_LOADERS[cursor];
    cursor += 1;
    void preloadDeferredRouteModule(module.key, module.load).catch(() => undefined);

    // If more modules remain, schedule the next module load in a subsequent idle slot.
    if (cursor < SETTINGS_ROUTE_MODULE_LOADERS.length) {
      const cancel = scheduleIdleWork(warmNextModule, {
        delayMs: SETTINGS_ROUTE_MODULE_WARMUP_BATCH_DELAY_MS,
        timeoutMs: SETTINGS_ROUTE_MODULE_WARMUP_BATCH_TIMEOUT_MS,
      });

      cancelScheduledWork.push(cancel);
    }
  };

  // Kick off the first idle warmup slice.
  const cancelInitialWarmup = scheduleIdleWork(warmNextModule, {
    delayMs: SETTINGS_ROUTE_MODULE_WARMUP_INITIAL_DELAY_MS,
    timeoutMs: SETTINGS_ROUTE_MODULE_WARMUP_INITIAL_TIMEOUT_MS,
  });

  cancelScheduledWork.push(cancelInitialWarmup);

  // Return a cleanup callback that cancels any pending idle timers and resets the start flag if incomplete.
  return () => {
    cancelled = true;
    if (cursor < SETTINGS_ROUTE_MODULE_LOADERS.length) {
      settingsRouteWarmupStarted = false;
    }

    cancelScheduledWork.forEach((cancel) => cancel());
    cancelScheduledWork.length = 0;
  };
}
