// ============================================================================
// FILE: src/ui/navigation/FastTabNavigator.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Implements our custom high-speed bottom-tab navigator (`FastTabs` and
//   `FastTabView`), used as a drop-in Expo Router replacement for `<Tabs>`.
//   How it works in the UI:
//     1. Retained Screen Layers (`SceneLayer` & `SceneContent`):
//        Once any of the 5 main tab screens (Quotes, Chart, Trade, History,
//        Settings) is loaded, it stays mounted in memory inside an absolute-fill
//        native `View` layer. Only the active tab layer has `opacity: 1`,
//        `zIndex: 1`, and `pointerEvents: 'auto'`; all other mounted tabs sit
//        hidden behind it (`opacity: 0`, `zIndex: 0`, `pointerEvents: 'none'`)
//        so switching tabs never rebuilds screens or loses scroll/chart state.
//     2. Instant Native Touch-Down Handoff (`applyNativeVisualRouteNow`):
//        When the user's finger touches a bottom-tab button, this navigator
//        immediately calls `setNativeProps` on the native scene views BEFORE
//        React re-renders: it reveals the destination screen first (at
//        `zIndex: 2` so Android never flashes an empty background between frames)
//        and then hides the outgoing screen.
//     3. React Navigation Catch-Up (`setFastTabActualRoute`):
//        On the next frame, React Navigation commits the real route change,
//        adopting the screen that is already visible on screen without
//        repeating native writes.
// ============================================================================

// Import bottom-tab bar components, contexts, and TypeScript option/prop types from `@react-navigation/bottom-tabs`.
import {
  BottomTabBar,
  BottomTabBarHeightCallbackContext,
  BottomTabBarHeightContext,
  type BottomTabBarButtonProps,
  type BottomTabBarProps,
  type BottomTabHeaderProps,
  type BottomTabNavigationEventMap,
  type BottomTabNavigationOptions,
  type BottomTabNavigationProp,
  type BottomTabNavigatorProps,
} from '@react-navigation/bottom-tabs';

// Import header and screen container primitives from `@react-navigation/elements`.
import {
  getHeaderTitle,
  Header,
  SafeAreaProviderCompat,
  Screen,
} from '@react-navigation/elements';

// Import core navigator factory, router, actions, and builder hooks from `@react-navigation/native`.
import {
  CommonActions,
  createNavigatorFactory,
  NavigationProvider,
  StackActions,
  TabRouter,
  useLinkBuilder,
  type NavigatorTypeBagBase,
  type ParamListBase,
  type StaticConfig,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
  type TypedNavigator,
  useNavigationBuilder,
} from '@react-navigation/native';

// Import Expo Router's `Link` component and `withLayoutContext` higher-order navigator wrapper.
import {
  Link,
  withLayoutContext,
  type Href,
  type LinkProps,
} from 'expo-router';

// Import React hooks, component wrappers, and ref/prop helper types.
import {
  forwardRef,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type RefCallback,
} from 'react';
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';

// Import React Native core components, styling utilities, platform info, and window dimension hook.
import {
  Keyboard,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { FastPressable } from '../components/FastPressable';

// Import safe-area inset context and type from `react-native-safe-area-context`.
import {
  SafeAreaInsetsContext,
  type EdgeInsets,
} from 'react-native-safe-area-context';
import { AndroidAnimatedTabBarLift } from '../components/AndroidKeyboardInsetHost';
import { IosLiquidGlassTabBar } from './IosLiquidGlassTabBar';
import { shouldConserveDeviceMemory } from '../../utils/devicePerformanceTier';

// Import fast-tab visual controller constants, hooks, and registration helpers.
import {
  FAST_TAB_ROUTE_NAMES,
  registerFastTabVisualApplier,
  setFastTabActualRoute,
  useFastTabVisualSnapshot,
  type FastTabRouteName,
} from './fastTabVisualController';

// Import theme render priority context so hidden retained tabs defer theme updates until after the visible screen.
import { ThemeModeRenderPriorityContext } from '../../state/themeMode';

// Import context used to supply the live tab-bar `navigation` object to `FastTabBarButton`.
import { FastTabPressNavigationContext } from './commitFastTabPress';
import { markLazyTabRoutePreloaded } from './lazyTabPreloadBridge';

// Direct preload registry for lazy Android tabs (`FastTabView`).
// Expo Router SDK 58's vendored `TabRouter` ignores `CommonActions.preload` for
// already-declared tab routes (never stamping `isPreloaded: true`), leaving
// `state.preloadedRouteKeys` empty. This registry guarantees offscreen pre-mount
// when the Quotes ActionSheet, Sidebar Drawer, or high-RAM startup warmup
// requests a lazy tab preload.
const preloadedFastTabRouteNames = new Set<string>();
const fastTabPreloadListeners = new Set<() => void>();
let fastTabPreloadRevision = 0;

export function preloadFastTabRoute(routeName: string): void {
  const normalized = routeName.trim().replace(/^\/+/, '');
  if (!normalized || preloadedFastTabRouteNames.has(normalized)) {
    if (normalized) {
      markLazyTabRoutePreloaded(normalized);
    }
    return;
  }
  preloadedFastTabRouteNames.add(normalized);
  fastTabPreloadRevision += 1;
  markLazyTabRoutePreloaded(normalized);
  fastTabPreloadListeners.forEach((listener) => listener());
}

export function isFastTabRoutePreloaded(routeName: string): boolean {
  const normalized = routeName.trim().replace(/^\/+/, '');
  return normalized.length > 0 && preloadedFastTabRouteNames.has(normalized);
}

const subscribeFastTabPreloads = (listener: () => void) => {
  fastTabPreloadListeners.add(listener);
  return () => {
    fastTabPreloadListeners.delete(listener);
  };
};

const getFastTabPreloadRevision = () => fastTabPreloadRevision;

// Map of route keys to their React Navigation descriptor objects.
type DescriptorMap = BottomTabBarProps['descriptors'];

// Navigation helper object type passed to the bottom tab bar.
type TabNavigation = BottomTabBarProps['navigation'];

// Props accepted by `FastTabView`.
type FastTabViewProps = Pick<
  BottomTabNavigatorProps,
  'detachInactiveScreens' | 'safeAreaInsets' | 'tabBar'
> & {
  descriptors: DescriptorMap;
  navigation: TabNavigation;
  state: TabNavigationState<ParamListBase>;
};

// Props accepted by each tab's outer `SceneLayer` wrapper.
type SceneLayerProps = {
  // React Navigation descriptor for this tab route (contains `render`, `options`, `route`, `navigation`).
  descriptor: DescriptorMap[string];

  // Whether React Navigation's committed state currently marks this route as focused.
  navigationFocused: boolean;

  /**
   * True for the one screen and menu item that should be visible now.
   */
  visualFocused: boolean;

  // Current window `{ width, height }` dimensions.
  layout: { width: number; height: number };

  // Measured or configured height of the bottom tab bar in pixels.
  tabBarHeight: number;

  // Position of the tab bar (`'bottom'`, `'top'`, `'left'`, or `'right'`).
  tabBarPosition: BottomTabNavigationOptions['tabBarPosition'];

  // Ref callback that registers this tab's underlying native `View` instance in `layerRefs`.
  layerRef: RefCallback<View>;
};

// Props accepted by `SceneContent` (omits `visualFocused` and `layerRef` so visual flips don't re-render screen content).
type SceneContentProps = Omit<SceneLayerProps, 'visualFocused' | 'layerRef'>;

// Lightweight bottom tab bar used on Android and iOS when every tab provides a
// custom `tabBarButton` (our 5-tab `FastTabBarButton` chrome). Unlike React
// Navigation's built-in `BottomTabBar`, which calls `useIsKeyboardShown()`
// unconditionally and forces a React ShadowTree commit on every keyboard
// show/hide (even when `tabBarHideOnKeyboard` is false), this component ONLY
// subscribes to Keyboard events when `tabBarHideOnKeyboard === true`. That
// eliminates mid-glide TabBar commits during Android and iOS Chart footer lot
// editing so Reanimated's Fabric commit hook never skips frames.
const TAB_ACCESSIBILITY_STATE_SELECTED = { selected: true } as const;
const TAB_ACCESSIBILITY_STATE_UNSELECTED = { selected: false } as const;

type FastAndroidTabBarItemProps = {
  route: BottomTabBarProps['state']['routes'][number];
  focused: boolean;
  stateKey: string;
  navigation: BottomTabBarProps['navigation'];
  descriptor: BottomTabBarProps['descriptors'][string];
  href: string | undefined;
};

const FastAndroidTabBarItem = memo(function FastAndroidTabBarItem({
  route,
  focused,
  stateKey,
  navigation,
  descriptor,
  href,
}: FastAndroidTabBarItemProps) {
  const { options } = descriptor;
  const renderTabButton = options.tabBarButton!;
  const latestRef = useRef({ focused, navigation, route, stateKey });
  latestRef.current = { focused, navigation, route, stateKey };

  const handlePress = useCallback(() => {
    const current = latestRef.current;
    const event = current.navigation.emit({
      type: 'tabPress',
      target: current.route.key,
      canPreventDefault: true,
    });

    if (!current.focused && !event.defaultPrevented) {
      current.navigation.dispatch({
        ...CommonActions.navigate(current.route.name, current.route.params),
        target: current.stateKey,
      });
    }
  }, []);

  const handleLongPress = useCallback(() => {
    const current = latestRef.current;
    current.navigation.emit({
      type: 'tabLongPress',
      target: current.route.key,
    });
  }, []);

  const itemStyle = useMemo(
    () =>
      options.tabBarItemStyle
        ? [styles.fastBottomTabBarItem, options.tabBarItemStyle]
        : styles.fastBottomTabBarItem,
    [options.tabBarItemStyle],
  );

  return (
    <NavigationProvider
      route={route}
      navigation={descriptor.navigation}
    >
      {renderTabButton({
        href,
        onPress: handlePress,
        onLongPress: handleLongPress,
        accessibilityRole: 'tab',
        accessibilityState: focused
          ? TAB_ACCESSIBILITY_STATE_SELECTED
          : TAB_ACCESSIBILITY_STATE_UNSELECTED,
        'aria-selected': focused,
        accessibilityLabel: options.tabBarAccessibilityLabel,
        testID: options.tabBarButtonTestID,
        style: itemStyle,
        children: null,
      })}
    </NavigationProvider>
  );
});

function FastAndroidBottomTabBar(props: BottomTabBarProps) {
  const { state, navigation, descriptors } = props;
  const { buildHref } = useLinkBuilder();
  const onHeightChange = useContext(BottomTabBarHeightCallbackContext);
  const focusedRoute = state.routes[state.index];
  const focusedOptions = descriptors[focusedRoute.key].options;
  const {
    tabBarPosition = 'bottom',
    tabBarHideOnKeyboard = false,
    tabBarStyle,
    tabBarBackground,
  } = focusedOptions;

  const canRenderCustomFastBar =
    (Platform.OS === 'android' || Platform.OS === 'ios') &&
    tabBarPosition === 'bottom' &&
    state.routes.every((route) => typeof descriptors[route.key]?.options.tabBarButton === 'function');

  const [isKeyboardShown, setIsKeyboardShown] = useState(false);

  useEffect(() => {
    if (!canRenderCustomFastBar || !tabBarHideOnKeyboard) {
      setIsKeyboardShown(false);
      return;
    }

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => {
      setIsKeyboardShown(true);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setIsKeyboardShown(false);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [canRenderCustomFastBar, tabBarHideOnKeyboard]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextHeight = event.nativeEvent.layout.height;
      if (nextHeight > 0) {
        onHeightChange?.(nextHeight);
      }
    },
    [onHeightChange],
  );

  if (!canRenderCustomFastBar) {
    return <BottomTabBar {...props} />;
  }

  const hiddenForKeyboard = tabBarHideOnKeyboard && isKeyboardShown;

  // On iOS, render the floating centered Liquid Glass capsule tab bar with
  // real-time frosted blur, spring-gliding selection pill, and interactive
  // drag-to-scrub prismatic magnifying lens. Android stays 100% unchanged below.
  if (Platform.OS === 'ios') {
    return (
      <IosLiquidGlassTabBar
        state={state}
        navigation={navigation}
        descriptors={descriptors}
        buildHref={buildHref}
        onHeightChange={onHeightChange}
        hiddenForKeyboard={hiddenForKeyboard}
        tabBarStyle={tabBarStyle as StyleProp<ViewStyle>}
      />
    );
  }

  const renderedBackground = tabBarBackground?.();

  return (
    <View
      style={[
        styles.fastBottomTabBar,
        tabBarStyle as StyleProp<ViewStyle>,
        hiddenForKeyboard && styles.fastBottomTabBarHiddenForKeyboard,
      ]}
      pointerEvents={hiddenForKeyboard ? 'none' : 'auto'}
      onLayout={handleLayout}
    >
      {renderedBackground ? (
        <View pointerEvents="none" style={styles.fastBottomTabBarBackground}>
          {renderedBackground}
        </View>
      ) : null}
      <View role="tablist" style={styles.fastBottomTabBarContent}>
        {state.routes.map((route, index) => (
          <FastAndroidTabBarItem
            key={route.key}
            route={route}
            focused={index === state.index}
            stateKey={state.key}
            navigation={navigation}
            descriptor={descriptors[route.key]}
            href={buildHref(route.name, route.params)}
          />
        ))}
      </View>
    </View>
  );
}

// Default fallback function that renders our zero-keyboard-churn Android tab bar (or React Navigation's `BottomTabBar`).
const renderDefaultTabBar = (props: BottomTabBarProps) => (
  <FastAndroidBottomTabBar {...props} />
);

// Default fallback function that renders React Navigation's standard screen `Header`.
const renderDefaultHeader = ({
  layout,
  options,
  route,
}: BottomTabHeaderProps) => (
  <Header
    {...options}
    layout={layout}
    title={getHeaderTitle(options, route.name)}
  />
);

/**
 * Keeps an inactive screen unchanged unless its own route or options change.
 */
const SceneContent = memo(function SceneContent({
  descriptor,
  navigationFocused,
  layout,
  tabBarHeight,
  tabBarPosition,
}: SceneContentProps) {
  // Destructure header and scene style options from this tab's screen descriptor.
  const {
    header = renderDefaultHeader,
    headerShown,
    headerStatusBarHeight,
    headerTransparent,
    sceneStyle,
  } = descriptor.options;

  // Render the tab screen content wrapped in `BottomTabBarHeightContext.Provider` (and `<Screen>` when a header is shown).
  // Omit the redundant intermediate `<View style={styles.sceneLayer}>` when `headerShown === false` and no custom
  // `sceneStyle` is set because `SceneLayer` already owns that exact full-screen native ViewGroup (`RTX5-MOBILE-E` / `2G`).
  const content = (
    <BottomTabBarHeightContext.Provider
      value={tabBarPosition === 'bottom' ? tabBarHeight : 0}
    >
      {headerShown === false ? (
        descriptor.render()
      ) : (
        <Screen
          focused={navigationFocused}
          route={descriptor.route}
          navigation={descriptor.navigation}
          headerShown={headerShown}
          headerStatusBarHeight={headerStatusBarHeight}
          headerTransparent={headerTransparent}
          header={header({
            layout,
            route: descriptor.route,
            navigation:
              descriptor.navigation as BottomTabNavigationProp<ParamListBase>,
            options: descriptor.options,
          })}
        >
          {descriptor.render()}
        </Screen>
      )}
    </BottomTabBarHeightContext.Provider>
  );

  if (headerShown === false && !sceneStyle) {
    return content;
  }

  return (
    <View style={[styles.sceneLayer, sceneStyle as StyleProp<ViewStyle>]}>
      {content}
    </View>
  );
});

// Memoized native view layer for a single tab screen; controls opacity, z-index, touch interception, and accessibility visibility.
const SceneLayer = memo(function SceneLayer({
  descriptor,
  navigationFocused,
  visualFocused,
  layout,
  tabBarHeight,
  tabBarPosition,
  layerRef,
}: SceneLayerProps) {
  // Only the chosen screen can be seen or touched. The other main screens stay
  // mounted in the background so the next menu tap does not rebuild them.
  return (
    <View
      ref={layerRef}
      collapsable={false}
      needsOffscreenAlphaCompositing={false}
      accessibilityElementsHidden={Platform.OS === 'ios' ? !visualFocused : undefined}
      importantForAccessibility={visualFocused ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.sceneLayer,
        visualFocused ? styles.sceneLayerVisible : styles.sceneLayerHidden,
      ]}
      pointerEvents={visualFocused ? 'auto' : 'none'}
    >
      {/* Give the visible screen `'immediate'` theme priority while hidden retained tabs update with `'retained'` priority. */}
      <ThemeModeRenderPriorityContext.Provider
        value={visualFocused ? 'immediate' : 'retained'}
      >
        <SceneContent
          descriptor={descriptor}
          navigationFocused={navigationFocused}
          layout={layout}
          tabBarHeight={tabBarHeight}
          tabBarPosition={tabBarPosition}
        />
      </ThemeModeRenderPriorityContext.Provider>
    </View>
  );
}, (previous, next) => {
  // Re-render `SceneLayer` if its navigation focus, visual focus, or ref callback changed.
  if (
    previous.navigationFocused !== next.navigationFocused
    || previous.visualFocused !== next.visualFocused
    || previous.layerRef !== next.layerRef
  ) {
    return false;
  }

  // Otherwise skip re-rendering as long as route, navigation, sceneStyle, dimensions, and tab bar layout are identical.
  return (
    previous.descriptor.route === next.descriptor.route &&
    previous.descriptor.navigation === next.descriptor.navigation &&
    previous.descriptor.options.sceneStyle === next.descriptor.options.sceneStyle &&
    previous.layout.width === next.layout.width &&
    previous.layout.height === next.layout.height &&
    previous.tabBarHeight === next.tabBarHeight &&
    previous.tabBarPosition === next.tabBarPosition
  );
});

// Merges explicitly configured safe-area insets with inherited safe-area insets, defaulting missing edges to `0`.
function resolveInsets(
  configuredInsets: BottomTabNavigatorProps['safeAreaInsets'],
  inheritedInsets: EdgeInsets | null,
): EdgeInsets {
  return {
    top: configuredInsets?.top ?? inheritedInsets?.top ?? 0,
    right: configuredInsets?.right ?? inheritedInsets?.right ?? 0,
    bottom: configuredInsets?.bottom ?? inheritedInsets?.bottom ?? 0,
    left: configuredInsets?.left ?? inheritedInsets?.left ?? 0,
  };
}

// Extracts an explicit numeric `height` from the focused tab's `tabBarStyle` option if present, or returns `0`.
function resolveExplicitTabBarHeight(
  descriptors: DescriptorMap,
  focusedRouteKey: string,
): number {
  const flattenedStyle = StyleSheet.flatten(
    descriptors[focusedRouteKey]?.options.tabBarStyle,
  ) as { height?: unknown } | undefined;

  return typeof flattenedStyle?.height === 'number' ? flattenedStyle.height : 0;
}

// Props accepted by `FastTabBarHost`.
type FastTabBarHostProps = {
  state: TabNavigationState<ParamListBase>;
  descriptors: DescriptorMap;
  navigation: TabNavigation;
  safeAreaInsets: BottomTabNavigatorProps['safeAreaInsets'];
  tabBar: NonNullable<FastTabViewProps['tabBar']>;
  setTabBarHeight: (height: number) => void;
};

// Memoized host that renders the bottom tab bar and provides `FastTabPressNavigationContext` and height measurement context.
const FastTabBarHost = memo(function FastTabBarHost({
  state,
  descriptors,
  navigation,
  safeAreaInsets,
  tabBar,
  setTabBarHeight,
}: FastTabBarHostProps) {
  return (
    <FastTabPressNavigationContext.Provider value={navigation}>
      <SafeAreaInsetsContext.Consumer>
        {(inheritedInsets) => (
          <BottomTabBarHeightCallbackContext.Provider value={setTabBarHeight}>
            {tabBar({
              state,
              descriptors,
              navigation,
              insets: resolveInsets(safeAreaInsets, inheritedInsets),
            })}
          </BottomTabBarHeightCallbackContext.Provider>
        )}
      </SafeAreaInsetsContext.Consumer>
    </FastTabPressNavigationContext.Provider>
  );
});

/**
 * Keeps each main screen mounted and switches which one is visible.
 * Tab changes and Back therefore reuse the screen and its current state.
 */
export function FastTabView({
  state,
  navigation,
  descriptors,
  safeAreaInsets,
  tabBar = renderDefaultTabBar,
}: FastTabViewProps) {
  // Identify the route object and key currently focused in React Navigation's state.
  const focusedRoute = state.routes[state.index];
  const focusedRouteKey = focusedRoute.key;

  // During a tap, use one temporary choice for both the visible screen and the
  // selected menu item. This keeps the menu and page on the same tab.
  const visualSnapshot = useFastTabVisualSnapshot();

  // Find the index of the optimistically revealed tab route (or `-1` when no optimistic override is active).
  const visualRouteIndex = visualSnapshot.routeName === null
    ? -1
    : state.routes.findIndex((route) => route.name === visualSnapshot.routeName);

  // Derive the effective visible state (using `visualRouteIndex` if valid, otherwise `state`).
  const visibleState = visualRouteIndex >= 0 && visualRouteIndex !== state.index
    ? { ...state, index: visualRouteIndex }
    : state;

  // Resolve the route name that should currently be visible on screen.
  const visibleRouteName = visibleState.routes[visibleState.index]?.name
    ?? focusedRoute.name;

  // Map of tab route names to their mounted native `View` layer instances.
  const layerRefs = useRef<Partial<Record<FastTabRouteName, View | null>>>({});

  // Route keys whose scene layer has finished its first Fabric commit. A route
  // enters this set only from the layout effect below, after React commits the
  // tree, so a discarded concurrent render can never mark it as committed.
  const committedRouteKeysRef = useRef<Set<string>>(new Set());

  // Latest route list for resolving a route name to its stable route key inside
  // the stable touch-down callback below.
  const routesRef = useRef(state.routes);
  routesRef.current = state.routes;

  // Tracks which tab route is currently shown on the native `SceneLayer` views.
  const nativeVisualRouteRef = useRef<FastTabRouteName>(focusedRoute.name as FastTabRouteName);

  // Stable map of ref-setter callbacks for each of the 5 tab route names.
  const layerRefSetters = useMemo(() => Object.fromEntries(
    FAST_TAB_ROUTE_NAMES.map((routeName) => [
      routeName,
      (layer: View | null) => {
        layerRefs.current[routeName] = layer;
        if (!layer) {
          const matchingRouteKey = routesRef.current.find((route) => route.name === routeName)?.key;
          if (matchingRouteKey) {
            committedRouteKeysRef.current.delete(matchingRouteKey);
          }
          committedRouteKeysRef.current.delete(routeName);
        }
      },
    ]),
  ) as Record<FastTabRouteName, RefCallback<View>>, []);

  // Imperatively switches the visible tab scene on the native view hierarchy via `setNativeProps` during touch-down.
  const applyNativeVisualRouteNow = useCallback((routeName: FastTabRouteName, force = false) => {
    const previousRouteName = nativeVisualRouteRef.current;
    const nextLayer = layerRefs.current[routeName];

    // Never conceal the current scene unless the retained destination is
    // actually mounted and can cover it in this same handoff.
    if (!nextLayer) {
      return;
    }

    // A destination whose scene layer has not committed to Fabric yet (for
    // example a never-visited chart tab still mounting its windows layout)
    // has no live shadow node to receive native props. Skip the imperative
    // reveal and let the normal React commit show it atomically instead.
    // Routes already in the committed set keep the instant touch-down swap.
    const nextRouteKey = routesRef.current.find((route) => route.name === routeName)?.key ?? routeName;
    if (!committedRouteKeysRef.current.has(nextRouteKey)) {
      return;
    }

    // React's route commit adopts the scene already revealed by touch-down.
    // Reapplying the same native layer would repeat the handoff needlessly.
    if (previousRouteName === routeName && !force) return;

    // Reveal the destination before concealing the current scene. Android can
    // composite consecutive setNativeProps calls in separate frames; the old
    // hide-first order exposed the navigator background for one frame during
    // a rapid Chart -> Trade switch. The temporary higher z-index guarantees
    // the destination wins regardless of sibling order until React commits.
    // Omit iOS-only `accessibilityElementsHidden` from Android imperative writes
    // to avoid concurrent Fabric `AccessibilityProps` mutation crashes (`RTX5-MOBILE-2P`),
    // and pass flat plain style objects (no nested arrays) to `setNativeProps` (`RTX5-MOBILE-3X`).
    const isIos = Platform.OS === 'ios';
    try {
      nextLayer.setNativeProps({
        pointerEvents: 'auto',
        ...(isIos ? { accessibilityElementsHidden: false } : null),
        importantForAccessibility: 'auto',
        style: isIos
          ? [styles.sceneLayer, styles.sceneLayerVisible, styles.sceneLayerOptimistic]
          : SCENE_LAYER_VISIBLE_OPTIMISTIC_NATIVE_STYLE,
      });

      if (!force && previousRouteName !== routeName) {
        layerRefs.current[previousRouteName]?.setNativeProps({
          pointerEvents: 'none',
          ...(isIos ? { accessibilityElementsHidden: true } : null),
          importantForAccessibility: 'no-hide-descendants',
          style: isIos
            ? [styles.sceneLayer, styles.sceneLayerHidden]
            : SCENE_LAYER_HIDDEN_NATIVE_STYLE,
        });
      }

      nativeVisualRouteRef.current = routeName;
      if (force) {
        for (const otherRouteName of FAST_TAB_ROUTE_NAMES) {
          if (otherRouteName === routeName) continue;
          if (otherRouteName !== previousRouteName && !committedRouteKeysRef.current.has(
            routesRef.current.find((route) => route.name === otherRouteName)?.key ?? otherRouteName,
          )) {
            continue;
          }
          layerRefs.current[otherRouteName]?.setNativeProps({
            pointerEvents: 'none',
            ...(isIos ? { accessibilityElementsHidden: true } : null),
            importantForAccessibility: 'no-hide-descendants',
            style: isIos
              ? [styles.sceneLayer, styles.sceneLayerHidden]
              : SCENE_LAYER_HIDDEN_NATIVE_STYLE,
          });
        }
      }
    } catch {
      // Ignore transient detached Fabric ShadowNode references (`RTX5-MOBILE-3B`);
      // React Navigation's commit adopts the active route cleanly on the next frame.
    }
  }, []);

  const previousFocusedRouteKeyRef = useRef(focusedRouteKey);

  // Set of route keys that have been visited/loaded at least once and must remain mounted in memory.
  const loadedRouteKeysRef = useRef(new Set<string>([focusedRouteKey]));

  // Stagger hidden `lazy: false` tabs one per visual frame AFTER the initial
  // focused tab paints and lifts the boot logo so Frame 0 only commits Quotes.
  // Tapping any tab early bypasses staging via `visibleRouteName` / `focusedRouteKey`.
  const [stagedEagerCount, setStagedEagerCount] = useState(0);
  const eagerHiddenRouteCount = state.routes.reduce(
    (count, route) => (
      route.key !== focusedRouteKey && descriptors[route.key]?.options.lazy === false
        ? count + 1
        : count
    ),
    0,
  );

  useEffect(() => {
    if (Platform.OS === 'android' && shouldConserveDeviceMemory()) {
      // On low-RAM / 128 MiB-heap Android devices, keep hidden tabs lazy until
      // tapped so `ViewRootImpl.doTraversal -> HardwareRenderer.syncAndDrawFrame`
      // never stalls on ART GC while mounting hidden trees (`7911576105`).
      return undefined;
    }
    if (stagedEagerCount >= eagerHiddenRouteCount) {
      return undefined;
    }
    return scheduleAfterVisualFrame(() => {
      setStagedEagerCount((current) => Math.min(eagerHiddenRouteCount, current + 1));
    });
  }, [eagerHiddenRouteCount, stagedEagerCount]);

  // Read current window width and height for screen headers and layout context.
  const { width, height } = useWindowDimensions();
  const layout = useMemo(() => ({ width, height }), [height, width]);

  // Track the height of the bottom tab bar so screens can pad their bottom content appropriately.
  const [tabBarHeight, setTabBarHeight] = useState(() =>
    resolveExplicitTabBarHeight(descriptors, focusedRouteKey),
  );

  // Mark a route as committed only after React commits its scene layer, in a
  // layout effect and never during render. The layer ref is attached by then,
  // so this proves the Fabric shadow node exists for the touch-down handoff.
  useLayoutEffect(() => {
    for (const route of state.routes) {
      if (layerRefs.current[route.name as FastTabRouteName]) {
        committedRouteKeysRef.current.add(route.key);
      }
    }
  });

  // Register `applyNativeVisualRouteNow` with the global fast-tab visual controller before paint.
  useLayoutEffect(
    () => registerFastTabVisualApplier(applyNativeVisualRouteNow),
    [applyNativeVisualRouteNow],
  );

  useLayoutEffect(() => {
    // Navigation has now caught up with the tap. Make the real route the source
    // of truth so normal navigation and Android Back show the correct screen.
    setFastTabActualRoute(focusedRoute.name);
  }, [focusedRoute.name]);

  // Re-render when an explicit offscreen tab preload (`preloadFastTabRoute`) is requested.
  useSyncExternalStore(
    subscribeFastTabPreloads,
    getFastTabPreloadRevision,
    getFastTabPreloadRevision,
  );

  // Once a main screen has loaded, keep it mounted for later taps and Back.
  // Loaded only decides mounting, so it may be recorded here during render.
  // It never proves a Fabric commit happened; the committed set above is
  // filled in the layout effect instead, after React actually commits.
  loadedRouteKeysRef.current.add(focusedRouteKey);
  for (const routeKey of state.preloadedRouteKeys) {
    loadedRouteKeysRef.current.add(routeKey);
  }
  if (preloadedFastTabRouteNames.size > 0) {
    for (const route of state.routes) {
      if (preloadedFastTabRouteNames.has(route.name)) {
        loadedRouteKeysRef.current.add(route.key);
      }
    }
  }

  let eagerHiddenSlot = 0;
  for (const route of state.routes) {
    if (descriptors[route.key].options.lazy === false) {
      if (route.key === focusedRouteKey || route.name === visibleRouteName) {
        loadedRouteKeysRef.current.add(route.key);
      } else {
        if (eagerHiddenSlot < stagedEagerCount) {
          loadedRouteKeysRef.current.add(route.key);
        }
        eagerHiddenSlot += 1;
      }
    }
  }

  // Emit `transitionStart` and `transitionEnd` events (and handle `popToTopOnBlur` for nested stacks) when focus changes.
  useEffect(() => {
    const previousRouteKey = previousFocusedRouteKeyRef.current;

    if (previousRouteKey !== focusedRouteKey) {
      navigation.emit({ type: 'transitionStart', target: focusedRouteKey });

      if (descriptors[previousRouteKey]?.options.popToTopOnBlur) {
        const previousRoute = state.routes.find(
          (route) => route.key === previousRouteKey,
        );

        if (previousRoute?.state?.type === 'stack' && previousRoute.state.key) {
          navigation.dispatch({
            ...StackActions.popToTop(),
            target: previousRoute.state.key,
          });
        }
      }

      navigation.emit({ type: 'transitionEnd', target: focusedRouteKey });
      previousFocusedRouteKeyRef.current = focusedRouteKey;
    }
  }, [descriptors, focusedRouteKey, navigation, state.routes]);

  // Read the options of the currently focused tab to determine `tabBarPosition` (`'bottom'` by default).
  const focusedOptions = descriptors[focusedRouteKey].options;
  const { tabBarPosition = 'bottom' } = focusedOptions;

  // Build the bottom tab bar element wrapped in `FastTabBarHost`.
  const tabBarElement = (
    // Press handlers need real focus; an optimistic reveal must not suppress
    // the tab dispatch that will make navigation catch up with those pixels.
    <FastTabBarHost
      state={state}
      descriptors={descriptors}
      navigation={navigation}
      safeAreaInsets={safeAreaInsets}
      tabBar={tabBar}
      setTabBarHeight={setTabBarHeight}
    />
  );

  const isHorizontalTabBar = tabBarPosition === 'left' || tabBarPosition === 'right';
  const safeAreaContainerStyle = useMemo(
    () => (isHorizontalTabBar ? [styles.container, styles.horizontalContainer] : styles.container),
    [isHorizontalTabBar],
  );

  // Render the safe-area container, top/left tab bar (if configured), stacked retained scene layers, and bottom/right tab bar.
  return (
    <SafeAreaProviderCompat style={safeAreaContainerStyle}>
      {(tabBarPosition === 'top' || tabBarPosition === 'left') &&
        tabBarElement}

      <View style={styles.scenes}>
        {state.routes.map((route, index) => {
          const descriptor = descriptors[route.key];
          const navigationFocused = index === state.index;
          const lazy = descriptor.options.lazy ?? true;
          const loaded = loadedRouteKeysRef.current.has(route.key);

          // Do not mount a lazy tab until it has been loaded/visited at least once.
          if (lazy && !loaded && !navigationFocused) {
            return null;
          }

          // Hold hidden `lazy: false` tabs off Frame 0 until their post-paint
          // frame adds them to `loadedRouteKeysRef` (tapping early mounts immediately).
          if (!loaded && !navigationFocused && route.name !== visibleRouteName) {
            return null;
          }

          return (
            <SceneLayer
              key={route.key}
              descriptor={descriptor}
              navigationFocused={navigationFocused}
              visualFocused={route.name === visibleRouteName}
              layerRef={layerRefSetters[route.name as FastTabRouteName]}
              layout={layout}
              tabBarHeight={tabBarHeight}
              tabBarPosition={tabBarPosition}
            />
          );
        })}
      </View>

      {(tabBarPosition === 'bottom' || tabBarPosition === 'right') && (
        tabBarPosition === 'bottom' ? (
          <AndroidAnimatedTabBarLift>{tabBarElement}</AndroidAnimatedTabBarLift>
        ) : (
          tabBarElement
        )
      )}
    </SafeAreaProviderCompat>
  );
}

// React Navigation component that wires `useNavigationBuilder(TabRouter, ...)` into `FastTabView`.
function FastTabNavigator({
  id,
  initialRouteName,
  backBehavior,
  UNSTABLE_routeNamesChangeBehavior,
  children,
  layout,
  screenListeners,
  screenOptions,
  screenLayout,
  UNSTABLE_router,
  ...viewProps
}: BottomTabNavigatorProps) {
  const { state, descriptors, navigation, NavigationContent } =
    useNavigationBuilder<
      TabNavigationState<ParamListBase>,
      TabRouterOptions,
      TabActionHelpers<ParamListBase>,
      BottomTabNavigationOptions,
      BottomTabNavigationEventMap
    >(TabRouter, {
      id,
      initialRouteName,
      backBehavior,
      UNSTABLE_routeNamesChangeBehavior,
      children,
      layout,
      screenListeners,
      screenOptions,
      screenLayout,
      UNSTABLE_router,
    });

  return (
    <NavigationContent>
      <FastTabView
        {...viewProps}
        state={state}
        descriptors={descriptors}
        navigation={navigation}
      />
    </NavigationContent>
  );
}

// Factory function that creates a typed `FastTabNavigator` instance using `@react-navigation/native`.
export function createFastTabNavigator<
  const ParamList extends ParamListBase,
  const NavigatorID extends string | undefined = string | undefined,
  const TypeBag extends NavigatorTypeBagBase = {
    ParamList: ParamList;
    NavigatorID: NavigatorID;
    State: TabNavigationState<ParamList>;
    ScreenOptions: BottomTabNavigationOptions;
    EventMap: BottomTabNavigationEventMap;
    NavigationList: {
      [RouteName in keyof ParamList]: BottomTabNavigationProp<
        ParamList,
        RouteName,
        NavigatorID
      >;
    };
    Navigator: typeof FastTabNavigator;
  },
  const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config?: Config): TypedNavigator<TypeBag, Config> {
  return createNavigatorFactory(FastTabNavigator)(config);
}

// Create the singleton navigator factory instance wrapped by Expo Router below.
const FastTabNavigatorFactory = createFastTabNavigator();

// Extend `BottomTabNavigationOptions` with Expo Router's `href` screen option.
type FastTabScreenOptions = BottomTabNavigationOptions & {
  href?: Href | null;
};

// Connect `FastTabNavigator` to Expo Router's file-based layout context and `href` link handling.
const ExpoFastTabs = withLayoutContext<
  FastTabScreenOptions,
  typeof FastTabNavigatorFactory.Navigator,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  BottomTabNavigationEventMap
>(FastTabNavigatorFactory.Navigator, (screens) =>
  screens.map((screen) => {
    if (
      typeof screen.options === 'function' ||
      screen.options?.href === undefined
    ) {
      return screen;
    }

    const { href, ...options } = screen.options;

    if (options.tabBarButton) {
      throw new Error('Cannot use `href` and `tabBarButton` together.');
    }

    return {
      ...screen,
      options: {
        ...options,

        // Hide the tab bar item in the UI when `href` is explicitly `null`.
        tabBarItemStyle:
          href == null ? { display: 'none' as const } : options.tabBarItemStyle,
        tabBarButton: (props: BottomTabBarButtonProps) => {
          if (href == null) {
            return null;
          }

          const linkProps = props as unknown as Omit<LinkProps, 'href'>;
          const children =
            Platform.OS === 'web' ? (
              props.children
            ) : (
              <FastPressable hitSlop={0}>{props.children}</FastPressable>
            );

          return (
            <Link
              {...linkProps}
              href={href}
              asChild={Platform.OS !== 'web'}
              style={[{ display: 'flex' }, props.style] as LinkProps['style']}
            >
              {children}
            </Link>
          );
        },
      },
    };
  }),
  true,
);

// Pass-through router override preserving Expo Router's `TabRouter` state handling.
const expoTabRouterOverride: NonNullable<
  BottomTabNavigatorProps['UNSTABLE_router']
> = (original) => ({
  ...original,
  getStateForAction(state, action, options) {
    return original.getStateForAction(state, action, options);
  },
});

// Forward-ref wrapper component that attaches `expoTabRouterOverride` to `ExpoFastTabs`.
const FastTabsComponent = forwardRef<
  unknown,
  ComponentProps<typeof ExpoFastTabs>
>(function FastTabsComponent(props, ref) {
  return (
    <ExpoFastTabs
      {...props}
      ref={ref}
      UNSTABLE_router={expoTabRouterOverride}
    />
  );
});

/** Expo Router-compatible navigator used as a drop-in replacement for Tabs. */
export const FastTabs = Object.assign(FastTabsComponent, {
  Screen: ExpoFastTabs.Screen,
  Protected: ExpoFastTabs.Protected,
});

export default FastTabs;

// Styles for the navigator container and the stacked absolute-fill scene layers.
// Flat plain style constants passed to imperative `setNativeProps` (avoiding
// nested style arrays inside RN 0.88 Fabric `nativeProps_DEPRECATED`, `RTX5-MOBILE-3X`).
const SCENE_LAYER_VISIBLE_OPTIMISTIC_NATIVE_STYLE = {
  opacity: 1,
} as const;

const SCENE_LAYER_HIDDEN_NATIVE_STYLE = {
  opacity: 0,
} as const;

const styles = StyleSheet.create({
  // Vertical column flex layout when the tab bar is at the top or bottom.
  container: {
    flex: 1,
    flexDirection: 'column',
  },

  // Horizontal row flex layout when the tab bar is on the left or right.
  horizontalContainer: {
    flexDirection: 'row',
  },

  // Clipped flex container holding all mounted `SceneLayer` views.
  scenes: {
    flex: 1,
    overflow: 'hidden',
  },

  // Stretches each tab scene layer to fill the entire `scenes` area.
  sceneLayer: {
    ...StyleSheet.absoluteFillObject,
  },

  // Visible active tab scene (`opacity: 1`). Keep `zIndex` constant across all
  // 5 scenes so React Native Fabric never calls ViewGroup removeView/addView
  // (`REMOVE=4 / INSERT=4`) to re-sort sibling SceneLayers — which detached and
  // re-attached the Chromium Chart WebView twice on every tab switch (40-46ms).
  sceneLayerVisible: {
    opacity: 1,
  },

  // Reveal-first marker style applied during touch-down handoff without mutating zIndex.
  sceneLayerOptimistic: {
    opacity: 1,
  },

  // Hidden retained tab scene (`opacity: 0`), kept mounted in fixed child order for instant switching.
  sceneLayerHidden: {
    opacity: 0,
  },

  // Keep elevation at 0 on Android (the bar sits inside AndroidAnimatedTabBarLift
  // with zIndex 30 and a hairline top border); elevation 8 forced Skia to re-draw
  // a full-width drop shadow over the live Chromium Chart WebView every glide frame.
  fastBottomTabBar: {
    left: 0,
    right: 0,
    bottom: 0,
    elevation: 0,
  },

  fastBottomTabBarBackground: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },

  fastBottomTabBarHiddenForKeyboard: {
    position: 'absolute',
    opacity: 0,
  },

  fastBottomTabBarContent: {
    flex: 1,
    flexDirection: 'row',
  },

  fastBottomTabBarItem: {
    flex: 1,
  },
});
