// =============================================================================
// FILE: src/features/settings/JournalScreen/deferredRoute.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides the lazy-loader helper and cache key used by the app's router so
// `JournalScreen` JavaScript code is only imported when the Journal route is
// actually needed, keeping initial app startup faster.
// =============================================================================

import type { ComponentType } from 'react';

// Unique cache identifier used by the deferred route loader for the Journal screen.
export const JOURNAL_ROUTE_CACHE_KEY = 'settings/journal';

// Dynamically imports the Journal screen bundle on first navigation to reduce startup cost.
export function loadJournalScreenRoute(): Promise<ComponentType> {
  return import('./index').then((module) => module.JournalScreen);
}
