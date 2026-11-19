// ============================================================================
// FILE: src/state/pendingOrderNotifications.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Session-guarded Zustand store (`usePendingOrderNotifications`) for
//   short-lived pending-order lifecycle notifications:
//     1. `notifyPendingOrder(owner, id, message)` verifies that `owner` still
//        matches the current active broker session and credential generation,
//        deduplicates by `${owner.cacheNamespace}|${id}` (up to 1,000 recent
//        IDs), keeps at most the 3 newest non-expired notifications for the
//        current namespace, and schedules auto-dismissal after 8,000 ms.
//     2. `dismissPendingOrderNotification(id)` removes a notification from the
//        store when its 8-second timer expires or the user dismisses it.
//
// WHAT THIS DOES IN THE UI:
//   - Drives the transient in-app notification banners/toasts shown when a
//     pending limit/stop order is triggered, filled, cancelled, or expired.
// ============================================================================

// Zustand store factory.
import { create } from 'zustand';

// Strong session owner-stamp validator and type.
import { isActiveBrokerSessionOwnerStampCurrent, type ActiveBrokerSessionOwnerStamp } from './activeBrokerSession';

// UI: Single pending-order notification banner item.
type Notification = { id: string; message: string; namespace: string; createdAt: number };

// UI: Global Zustand store holding the currently visible pending-order notifications (max 3).
export const usePendingOrderNotifications = create<{ notifications: Notification[] }>(() => ({ notifications: [] }));

// Bounded LRU-like set of already-shown notification keys (`<cacheNamespace>|<id>`) to prevent duplicate toasts.
const seen = new Set<string>();

// Publishes a deduplicated pending-order notification for `owner` and auto-dismisses it after 8 seconds.
export function notifyPendingOrder(owner: ActiveBrokerSessionOwnerStamp, id: string, message: string): void {
  // Drop notifications from stale sessions or prior credential generations.
  if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;
  const key = `${owner.cacheNamespace}|${id}`;

  // Ignore duplicate events for the same order lifecycle transition.
  if (seen.has(key)) return;
  seen.add(key);

  // Evict the oldest seen key once the deduplication set exceeds 1,000 entries.
  if (seen.size > 1000) seen.delete(seen.values().next().value!);

  // UI: Keep only notifications from the active namespace younger than 8 seconds, append the new one, and cap at 3.
  usePendingOrderNotifications.setState(state => ({
    notifications: [...state.notifications.filter(row => row.namespace === owner.cacheNamespace && Date.now() - row.createdAt < 8000),
      { id: key, message, namespace: owner.cacheNamespace, createdAt: Date.now() }].slice(-3),
  }));

  // UI: Automatically dismiss the banner after 8,000 ms.
  setTimeout(() => dismissPendingOrderNotification(key), 8000);
}

// UI: Removes the notification with `id` from `usePendingOrderNotifications`.
export function dismissPendingOrderNotification(id: string): void {
  usePendingOrderNotifications.setState(state => ({ notifications: state.notifications.filter(row => row.id !== id) }));
}
