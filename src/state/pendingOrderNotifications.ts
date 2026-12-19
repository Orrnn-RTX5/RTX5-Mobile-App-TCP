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

// Strong session owner-stamp validator, lifecycle subscription, and type.
import {
  isActiveBrokerSessionOwnerStampCurrent,
  subscribeActiveBrokerSession,
  type ActiveBrokerSessionOwnerStamp,
} from './activeBrokerSession';
import { registerMemoryPressureListener } from '../utils/memoryPressure';

// UI: Single pending-order notification banner item.
type Notification = { id: string; message: string; namespace: string; createdAt: number };

// UI: Global Zustand store holding the currently visible pending-order notifications (max 3).
export const usePendingOrderNotifications = create<{ notifications: Notification[] }>(() => ({ notifications: [] }));

// Bounded LRU-like set of already-shown notification keys (`<cacheNamespace>|<id>`) to prevent duplicate toasts.
const seen = new Set<string>();

// Active 8,000 ms auto-dismiss timer handles keyed by notification id so manual dismiss cancels them cleanly.
const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>();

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

  const now = Date.now();
  // UI: Keep only notifications from the active namespace younger than 8 seconds, append the new one, and cap at 3.
  usePendingOrderNotifications.setState((state) => {
    const nextNotifications = [
      ...state.notifications.filter((row) => row.namespace === owner.cacheNamespace && now - row.createdAt < 8000),
      { id: key, message, namespace: owner.cacheNamespace, createdAt: now },
    ].slice(-3);

    const retainedIds = new Set(nextNotifications.map((row) => row.id));
    for (const [timerId, handle] of dismissTimers) {
      if (!retainedIds.has(timerId)) {
        clearTimeout(handle);
        dismissTimers.delete(timerId);
      }
    }

    return { notifications: nextNotifications };
  });

  // UI: Automatically dismiss the banner after 8,000 ms.
  const existingTimer = dismissTimers.get(key);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  const timer = setTimeout(() => {
    dismissTimers.delete(key);
    dismissPendingOrderNotification(key);
  }, 8000);
  (timer as { unref?: () => void }).unref?.();
  dismissTimers.set(key, timer);
}

// UI: Removes the notification with `id` from `usePendingOrderNotifications`.
export function dismissPendingOrderNotification(id: string): void {
  const timer = dismissTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    dismissTimers.delete(id);
  }

  usePendingOrderNotifications.setState((state) => {
    if (!state.notifications.some((row) => row.id === id)) {
      return state;
    }
    return { notifications: state.notifications.filter((row) => row.id !== id) };
  });
}

/** Clears all pending-order notifications, active auto-dismiss timers, and deduplication keys (logout / session transition). */
export function resetPendingOrderNotifications(): void {
  for (const timer of dismissTimers.values()) {
    clearTimeout(timer);
  }
  dismissTimers.clear();
  seen.clear();
  usePendingOrderNotifications.setState((state) =>
    state.notifications.length === 0 ? state : { notifications: [] },
  );
}

if (typeof registerMemoryPressureListener === 'function') {
  registerMemoryPressureListener((reason) => {
    if (reason === 'memoryWarning' || reason === 'manual') {
      const activeIds = new Set(
        usePendingOrderNotifications.getState().notifications.map((row) => row.id),
      );
      seen.clear();
      for (const activeId of activeIds) {
        seen.add(activeId);
      }
    }
  });
}

if (typeof subscribeActiveBrokerSession === 'function') {
  subscribeActiveBrokerSession((event) => {
    if (event.type === 'transition') {
      resetPendingOrderNotifications();
    }
  });
}
