// ============================================================================
// FILE: src/ui/navigation/commitFastTabPress.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Commits the second phase of a fast bottom-tab press (`commitFastTabPress`)
//   to React Navigation after the visual tab switch has already painted:
//     1. Emits the preventable `'tabPress'` event on the navigator; if a
//        listener prevents default, immediately reverts the optimistic visual
//        switch back to the actual route.
//     2. Verifies `visualRevision` still matches the controller's latest
//        revision so an older tap cannot overwrite a newer rapid tap.
//     3. Reads live router state (`navigation.getState()`) rather than a
//        render-time `focused` closure, and dispatches `CommonActions.navigate`
//        when the target tab is not yet focused.
//     4. Explicitly adopts the live route via `setFastTabActualRoute` when the
//        user tapped the already-focused tab so its optimistic revision clears
//        immediately instead of lingering until the 5-second safety timer.
// ============================================================================

// Bottom-tab event map type (`tabPress`, `tabLongPress`) from React Navigation.
import type { BottomTabNavigationEventMap } from '@react-navigation/bottom-tabs';

// Core navigation helper, param list, and route types from React Navigation.
import type { NavigationHelpers, ParamListBase, Route } from '@react-navigation/native';

// Standard navigation action creators (`CommonActions.navigate`) from React Navigation routers.
import { CommonActions } from '@react-navigation/routers';

// React context factory used to pass the live tab-bar `navigation` object to tab buttons.
import { createContext } from 'react';

// Visual controller helpers to revert (`clearFastTabVisual`), inspect (`fastTabVisualController`), or adopt (`setFastTabActualRoute`) the active tab.
import { clearFastTabVisual, fastTabVisualController, setFastTabActualRoute } from './fastTabVisualController';

// Subset of `NavigationHelpers` required to emit `tabPress`, inspect live tab state, and dispatch `navigate`.
type TabPressNavigation = Pick<
  NavigationHelpers<ParamListBase, BottomTabNavigationEventMap>,
  'dispatch' | 'emit' | 'getState'
>;

// Screen navigation objects intentionally omit emit(). The tab-bar host
// supplies the navigator helpers that own tabPress events and live tab state.
export const FastTabPressNavigationContext = createContext<TabPressNavigation | null>(null);

/** Commit using live navigator state, including rapid taps back to the current tab. */
export function commitFastTabPress(
  navigation: TabPressNavigation,
  route: Route<string>,
  visualRevision: number | null,
): boolean {
  // Emit the standard React Navigation `tabPress` event so screen listeners can observe or cancel the press.
  const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });

  // If any listener called `event.preventDefault()`, revert the optimistic visual switch and abort.
  if (event.defaultPrevented) {
    if (visualRevision !== null) clearFastTabVisual(visualRevision);
    return false;
  }

  // If a newer tab tap occurred while waiting for this callback, abort so the newer tap wins.
  if (visualRevision !== null && fastTabVisualController.getSnapshot().revision !== visualRevision) return false;

  // BottomTabBar's standard handler captures `focused` at render time. That
  // value can be obsolete by the time our after-paint callback runs.
  const state = navigation.getState();

  // Look up the target route inside the navigator's current live routes list.
  const targetRoute = state.routes.find(candidate => candidate.key === route.key);

  // If the target route no longer exists in the navigator state, revert the optimistic visual switch and abort.
  if (!targetRoute) {
    if (visualRevision !== null) clearFastTabVisual(visualRevision);
    return false;
  }

  // Only dispatch `CommonActions.navigate` if the target route is not already the focused tab in live state.
  if (state.routes[state.index]?.key !== route.key) {
    navigation.dispatch({ ...CommonActions.navigate(targetRoute), target: state.key });
  }

  // Already-focused taps do not cause a React route effect. Explicitly adopt
  // the live route so their optimistic selection cannot survive for 5s and
  // override a subsequent Back/programmatic navigation.
  const committedState = navigation.getState();
  if (committedState.routes[committedState.index]?.key === route.key) {
    setFastTabActualRoute(route.name);
  }

  return true;
}
