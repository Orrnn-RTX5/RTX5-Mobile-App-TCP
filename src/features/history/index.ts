// =============================================================================
// FILE: src/features/history/index.ts
//
// WHAT THIS FILE DOES (in simple words):
// Lazy barrel export for the History tab screen so Expo Router cold startup
// does not synchronously evaluate the full History module graph before the
// initial Quotes tab paints and lifts the boot logo.
// =============================================================================

import { createElement, type ComponentType } from 'react';

let cachedHistoryScreen: ComponentType | null = null;

function loadHistoryScreen(): ComponentType {
  if (!cachedHistoryScreen) {
    cachedHistoryScreen = (require('./HistoryScreen') as typeof import('./HistoryScreen')).HistoryScreen;
  }
  return cachedHistoryScreen;
}

export const HistoryScreen: ComponentType = function LazyHistoryScreen() {
  return createElement(loadHistoryScreen());
};
