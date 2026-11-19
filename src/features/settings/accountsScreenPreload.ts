// ============================================================================
// FILE: accountsScreenPreload.ts
//
// WHAT THIS FILE DOES (in simple words):
// The Accounts screen is a big file. Loading it takes a little time. To make the
// screen open instantly, the app loads its code early in the background. That
// early loading is called "preload".
//
// This file gives ONE shared name (cache key) and ONE shared loader. Every place
// in the app that preloads or opens the Accounts screen must use these two, so
// the code is loaded only once and reused.
// ============================================================================
//
// ComponentType = the TypeScript type that means "a React component".
import type { ComponentType } from 'react';

// preloadDeferredRouteModule = helper that loads a screen's code early and keeps
// it in a cache (a memory box) for later.
import { preloadDeferredRouteModule } from '../../ui/components/DeferredRouteMount';

// The name of the Accounts screen inside that cache. Everyone must use this same text.
/**
 * Shared loader for the /settings/accounts route module. The route file and
 * every preload site must use the SAME cache key + loader so the module lands
 * in DeferredRouteModule's cache and the route can mount the real screen
 * synchronously on first render instead of flashing the launch preview.
 */
export const ACCOUNTS_ROUTE_MODULE_CACHE_KEY = 'settings/accounts';

// loadAccountsScreenRoute: loads the AccountsScreen file only when it is called
// (this is a "lazy import").
export const loadAccountsScreenRoute = () =>
  // When the file is loaded, take the AccountsScreen component out of it.
  import('./AccountsScreen').then((module) => module.AccountsScreen as ComponentType);

// preloadAccountsScreen: call this to start loading the Accounts screen early.
// It returns a Promise that finishes when the screen code is ready.
export function preloadAccountsScreen(): Promise<ComponentType> {
  // Ask the shared cache to load it now, or reuse it if it is already loaded.
  return preloadDeferredRouteModule(ACCOUNTS_ROUTE_MODULE_CACHE_KEY, loadAccountsScreenRoute);
}
