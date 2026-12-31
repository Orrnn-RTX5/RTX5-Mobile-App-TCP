// =============================================================================
// FILE: chartSymbolPickerSheetController.ts
//
// Controls the "Select Symbol" sheet on the Chart screen. A symbol is a tradable market name such
// as EURUSD or XAUUSD. The user taps the symbol name at the top of the chart and a sheet slides up
// with a searchable list of symbols. To make that open fast, the sheet is built in advance and
// kept hidden (preloaded). This file is a tiny store, outside React, that holds:
// - the sheet settings and rows ("config"),
// - whether the sheet is visible,
// - a "host epoch" number that, when it changes, makes the sheet's native view get rebuilt.
// After each close, a brand new hidden sheet is built with the same rows. This is needed because
// Android can reuse the last "fully open" picture of the old sheet on the next open, which would
// show the sheet in the wrong place. Main pieces, in order: types, store state, publishSnapshot,
// subscribe / get functions, preload, show, hide, isActive, dispose, and a reset for tests. Used
// by ChartScreen.native.tsx (preloads and opens) and components/ChartSymbolPickerSheet.tsx (draws
// the sheet).
// =============================================================================

// Imports: only types. ActionSheet is the app's slide-up menu component.
import type { ComponentProps } from 'react';

import type { ActionSheet } from '../../ui/components/ActionSheet/ActionSheet';

/**
 * Owns the chart symbol picker's preloaded ActionSheet outside ChartScreen.
 * Each close replaces the hidden native host while preserving its exact rows,
 * so a repeat open cannot reuse Android's cached final pose from the prior one.
 */

/**
 * Settings for the symbol sheet: all ActionSheet props (title, rows, search box...) except
 * visibility and the close handler, which this store manages itself. "visualKey" is required here;
 * it names the look of the sheet.
 */
export type ChartSymbolPickerSheetConfig = Omit<
  ComponentProps<typeof ActionSheet>,
  'visible' | 'onClose' | 'visualKey'
> & Readonly<{ visualKey: string }>;

/**
 * The state that the sheet view reads.
 * - config: the sheet settings, or nothing before the chart has given any.
 * - hostEpoch: goes up when the hidden native sheet must be rebuilt.
 * - revision: goes up on every change.
 * - visible: true while the sheet is open.
 */
export type ChartSymbolPickerSheetSnapshot = Readonly<{
  config: ChartSymbolPickerSheetConfig | null;
  hostEpoch: number;
  revision: number;
  visible: boolean;
}>;

// Functions to call whenever the state changes (the sheet view subscribes here).
// A tiny external store lets one top-level host survive continuous chart renders.
const listeners = new Set<() => void>();

// Current state. Starts empty and closed.
let snapshot: ChartSymbolPickerSheetSnapshot = Object.freeze({
  config: null,
  hostEpoch: 0,
  revision: 0,
  visible: false,
});

// True from the moment the sheet opens until it is closed.
// These fields separate the currently visible interaction from a newer config
// that must wait until close.
let interactionActive = false;

// New rows that arrived while the sheet was open; they are used after it closes.
let deferredConfig: ChartSymbolPickerSheetConfig | null = null;

// Timestamp (Date.now()) when the symbol picker last transitioned from active/visible to closed.
// Used by the chart tap handler to ignore bleed-through taps while the sheet hides.
let lastClosedAtMs = 0;

// Saves a new state and tells every listener. When replaceNativeHost is true, the host epoch goes
// up so the sheet view is rebuilt.
const publishSnapshot = (
  config: ChartSymbolPickerSheetConfig | null,
  visible: boolean,
  replaceNativeHost = false,
) => {
  // Freeze each published value so subscribers always observe one coherent
  // config/visibility revision rather than partially updated controller state.
  snapshot = Object.freeze({
    config,
    hostEpoch: snapshot.hostEpoch + (replaceNativeHost ? 1 : 0),
    revision: snapshot.revision + 1,
    visible,
  });

  listeners.forEach((listener) => listener());
};

/**
 * Adds a listener for state changes. Returns a function that removes it.
 */
export const subscribeChartSymbolPickerSheet = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Returns the current state (read by React through useSyncExternalStore).
 */
export const getChartSymbolPickerSheetSnapshot = () => snapshot;

// Called by the chart screen whenever the symbol list changes. Returns true only when the hidden
// sheet was really updated.
/** Keeps the exact searchable symbol rows mounted before either chart launcher is touched. */
export function preloadChartSymbolPickerSheet(config: ChartSymbolPickerSheetConfig) {
  // The sheet is open right now: do not swap its rows under the user's finger. Keep the new rows
  // for later.
  if (interactionActive || snapshot.visible) {
    // Keep a visible interaction internally consistent. Fresh market-symbol
    // rows are adopted as soon as the current sheet closes.
    deferredConfig = config;
    return false;
  }

  // Same settings as before: nothing to do.
  if (snapshot.config === config) {
    return false;
  }

  // Put the new rows into the hidden sheet.
  publishSnapshot(config, false);

  return true;
}

// Opens the symbol sheet with the given rows. Returns true if it opened.
/**
 * Opens the already-mounted hidden host through one React visibility edge.
 * The preceding close has already replaced any host that reached a visible
 * final pose, keeping first and repeat opens on the same clean path.
 */
export function showChartSymbolPickerSheet(config: ChartSymbolPickerSheetConfig) {
  // The sheet is already open (for example a double tap). Do not open it twice. If the rows
  // differ, keep them for after the close. Returns false.
  if (interactionActive || snapshot.visible) {
    if (snapshot.config !== config) {
      deferredConfig = config;
    }

    return false;
  }

  // Open the sheet with these rows and mark the interaction as started.
  deferredConfig = null;
  interactionActive = true;
  publishSnapshot(config, true);

  return true;
}

/**
 * Closes the symbol sheet. Returns true if it was open (or opening), so the caller knows the close
 * did something.
 */
export function hideChartSymbolPickerSheet() {
  // Remember the state before closing.
  const wasVisible = snapshot.visible;
  const wasActive =
    interactionActive
    || snapshot.visible;

  interactionActive = false;

  if (wasVisible || wasActive) {
    lastClosedAtMs = Date.now();
  }

  // Use rows that arrived while the sheet was open, if there are any; otherwise keep the current
  // ones.
  // Adopt symbol-list changes deferred during the interaction only after
  // hiding; swapping rows while visible would reveal a mismatched sheet.
  const nextConfig = deferredConfig ?? snapshot.config;
  deferredConfig = null;

  // Only publish when something changed: the sheet was open, or the rows are new.
  if (snapshot.visible || snapshot.config !== nextConfig) {
    // Recreate only after a real visible interaction. The replacement mounts
    // hidden with the same preloaded rows, removing the previous compositor
    // surface before another symbol tap can reveal it.
    publishSnapshot(nextConfig, false, wasVisible);
  }

  return wasActive;
}

/**
 * True while the symbol sheet is open or opening.
 */
export function isChartSymbolPickerSheetActive() {
  return interactionActive || snapshot.visible;
}

/**
 * Timestamp (ms since epoch) when the symbol sheet was last closed, or 0 if never closed.
 */
export function getChartSymbolPickerLastClosedAtMs() {
  return lastClosedAtMs;
}

/**
 * Clears everything when the sheet view is removed from the app.
 */
export function disposeChartSymbolPickerSheet() {
  // The top-level host calls this only on a real unmount.
  interactionActive = false;
  deferredConfig = null;
  lastClosedAtMs = 0;

  // Only tell listeners if there was something to clear.
  if (snapshot.config !== null || snapshot.visible) {
    publishSnapshot(null, false);
  }
}

/**
 * Puts the store back to its starting state. Only used by tests, so each test starts clean.
 */
export function resetChartSymbolPickerSheetControllerForTests() {
  interactionActive = false;
  deferredConfig = null;
  lastClosedAtMs = 0;
  snapshot = Object.freeze({
    config: null,
    hostEpoch: 0,
    revision: 0,
    visible: false,
  });

  listeners.forEach((listener) => listener());
}
