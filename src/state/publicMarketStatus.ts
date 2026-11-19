// ============================================================================
// FILE: src/state/publicMarketStatus.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Lightweight observable store for the unauthenticated (guest) public market
//   stream status (`'loading' | 'live' | 'offline' | 'reconnecting' | 'empty' | 'configuration-error'`).
//
// WHAT THIS DOES IN THE UI:
//   - Subscribed to by guest market surfaces (Quotes and Chart screens) to
//     display loading states, live status indicators, reconnection notices, or
//     configuration error messages while browsing in guest mode.
// ============================================================================

// UI: Possible connection/data states for the guest public market feed.
export type PublicMarketStatus = 'loading' | 'live' | 'offline' | 'reconnecting' | 'empty' | 'configuration-error';

// Current public market status (starts at `'loading'`).
let status: PublicMarketStatus = 'loading';

// Registered listener callbacks notified when `status` changes.
const listeners = new Set<() => void>();

// Returns the current `PublicMarketStatus`.
export const getPublicMarketStatus = () => status;

// Subscribes `listener` to status transitions and returns an unsubscribe cleanup function.
export const subscribePublicMarketStatus = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

// Updates `status` to `next` and notifies all subscribers when the value changes.
export function setPublicMarketStatus(next: PublicMarketStatus) { if (next !== status) { status = next; listeners.forEach(listener => listener()); } }
