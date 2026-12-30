// ============================================================================
// FILE: src/ui/navigation/lazyTabPreloadBridge.ts
//
// Pure-JS coordination store shared between `FastTabNavigator` (Android/iOS
// `FastTabs`) and `LazyTabGate` (iOS 26 `NativeTabs` & memory-conserving tabs).
//
// Kept free of React Native / React Navigation imports so `RetainedRoutePrewarm`
// can subscribe without creating circular dependencies or adding Frame-0 weight.
// ============================================================================

const preloadedLazyTabRouteNames = new Set<string>();
const lazyTabPreloadListeners = new Set<() => void>();

function normalizeLazyTabRouteName(routeName: string): string {
  return routeName.trim().replace(/^\/+/, '').toLowerCase();
}

export function markLazyTabRoutePreloaded(routeName: string): void {
  const normalized = normalizeLazyTabRouteName(routeName);
  if (!normalized || preloadedLazyTabRouteNames.has(normalized)) {
    return;
  }
  preloadedLazyTabRouteNames.add(normalized);
  lazyTabPreloadListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Keep preload subscribers isolated.
    }
  });
}

export function isLazyTabRoutePreloaded(routeName: string): boolean {
  const normalized = normalizeLazyTabRouteName(routeName);
  return normalized.length > 0 && preloadedLazyTabRouteNames.has(normalized);
}

export function subscribeLazyTabRoutePreload(listener: () => void): () => void {
  lazyTabPreloadListeners.add(listener);
  return () => {
    lazyTabPreloadListeners.delete(listener);
  };
}

export function resetLazyTabRoutePreloadsForTests(): void {
  preloadedLazyTabRouteNames.clear();
  lazyTabPreloadListeners.clear();
}
