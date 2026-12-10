// =============================================================================
// FILE: src/state/liveRamOverlayState.ts
//
// WHAT THIS FILE DOES (in simple words):
// Lightweight, session-only Zustand flag controlling whether the draggable
// floating Live Running RAM Monitor overlay is visible across the app
// (Quotes, Chart, Trade, Order Ticket, History, and Settings).
//
// WHY IT EXISTS:
// Defaults to `false` on every launch with zero disk persistence so normal
// users incur 0 KB RAM, 0 timers, and 0 cold-start overhead. When toggled ON
// from Settings -> Memory & Performance, users can watch live running App RAM,
// Hermes JS heap, and Peak RAM while actively using every trading screen on
// both Android and iOS.
// =============================================================================

import { create } from 'zustand';

interface LiveRamOverlayState {
  /** Whether the floating live running RAM monitor pill is currently active. */
  enabled: boolean;
  /** Explicitly enables or disables the floating live running RAM monitor. */
  setEnabled: (enabled: boolean) => void;
  /** Toggles the floating live running RAM monitor on or off. */
  toggle: () => void;
}

export const useLiveRamOverlayState = create<LiveRamOverlayState>((set) => ({
  enabled: false,
  setEnabled: (enabled) => set({ enabled }),
  toggle: () => set((state) => ({ enabled: !state.enabled })),
}));
