// =============================================================================
// FILE: src/features/settings/SettingsScreen/index.ts
//
// WHAT THIS FILE DOES (in simple words):
// Barrel export file that re-exports SettingsScreen cleanly from the
// SettingsScreen folder.
// =============================================================================

import { createElement, type ComponentType } from 'react';

// Lazily evaluate the full Settings tab module graph on first render instead of
// blocking cold app startup before the initial Quotes tab paints.
let cachedSettingsScreen: ComponentType | null = null;

function loadSettingsScreen(): ComponentType {
  if (!cachedSettingsScreen) {
    cachedSettingsScreen = (require('./SettingsScreen') as typeof import('./SettingsScreen')).SettingsScreen;
  }
  return cachedSettingsScreen;
}

// Re-export the main Settings screen from the folder entry point.
export const SettingsScreen: ComponentType = function LazySettingsScreen() {
  return createElement(loadSettingsScreen());
};
