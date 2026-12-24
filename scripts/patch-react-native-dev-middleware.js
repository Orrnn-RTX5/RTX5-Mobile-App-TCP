/**
 * FILE: scripts/patch-react-native-dev-middleware.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Comprehensive postinstall patcher that applies 11 idempotent compatibility,
 *   startup, and tunnel-reliability fixes inside `node_modules/` right after
 *   dependencies are installed:
 *     1. React Native DevTools browser launcher (`DefaultBrowserLauncher.js`)
 *     2. Bridges `@react-navigation/*` to `expo-router`'s vendored React
 *        Navigation (SDK 58+) and restores v7/v8 runtime + TypeScript parity
 *     3. Restores `StyleSheet.absoluteFillObject` in React Native 0.88+
 *     4. Fixes `react-native-webview` default generic type (`P = {}`)
 *     5. Restores `View`, `ScrollView`, and `TextInput` ref instance types
 *     6. Hardens `@expo/ws-tunnel` & `@expo/cli` (ws@8 bridge, DNS fallbacks,
 *        tunnel reconnects, bundle keep-alive heartbeats, TCP bridge routing)
 *     7. Makes `expo export:embed` exit cleanly for Android Gradle release builds
 *     8. Configures `@expo/cli` `ManifestMiddleware` for single-bundle mode
 *     9. Patches `expo-router` & Metro for Frame-0 `X5StartupSplash`, HTTP/WS
 *        proxying to `127.0.0.1:18404`, stable linking options, and single-shot
 *        redirects
 *    10. Forces Metro single-bundle mode (`lazy: false`) across parser, options,
 *        serializer, and async-require so Expo Go never triggers split-bundle storms
 *    11. Makes `expo-asset` (`ExpoAsset.js`) and `expo/winter` (`runtime.native.js`)
 *        resolve native modules lazily with safe fallbacks so local iOS / Expo Go
 *        launches never fail at boot with `Cannot find native module 'ExpoAsset'`
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   - Automatically runs after `npm install` via `package.json` `postinstall`.
 *   - Also re-run automatically before Metro starts in `scripts/android/start-dev-client-usb.js`.
 *   - Manually via: node scripts/patch-react-native-dev-middleware.js
 *
 * SAFETY NOTE:
 *   Every patch checks a marker or exact original snippet before writing, so
 *   running this script multiple times is safe (idempotent).
 */

const fs = require('fs');
const path = require('path');

const projectRoot = path.join(__dirname, '..');
const nodeModulesDir = path.join(projectRoot, 'node_modules');

// ---------------------------------------------------------------------------
// PATCH 1: React Native DevTools browser launcher (`DefaultBrowserLauncher.js`)
// Resolves on process "spawn" (and detaches via unref) instead of waiting for
// browser stdout "data", which could hang on Windows when opening DevTools.
// ---------------------------------------------------------------------------
// 1. Patch React Native DevTools browser launcher if present.
const launcherPath = path.join(
  nodeModulesDir,
  '@react-native',
  'dev-middleware',
  'dist',
  'utils',
  'DefaultBrowserLauncher.js',
);

if (fs.existsSync(launcherPath)) {
  const source = fs.readFileSync(launcherPath, 'utf8');
  const before = `      childProcess.on("data", () => {
        resolve();
      });`;
  const after = `      childProcess.on("spawn", () => {
        childProcess.unref();
        resolve();
      });
      childProcess.on("error", reject);`;
  if (!source.includes('childProcess.on("spawn", () => {') && source.includes(before)) {
    fs.writeFileSync(launcherPath, source.replace(before, after));
    console.log('[postinstall] Patched React Native DevTools browser launcher.');
  }
}

// ---------------------------------------------------------------------------
// PATCH 2: Bridge `@react-navigation/*` to `expo-router`'s vendored copy
// Expo SDK 58+ bundles its own React Navigation inside `expo-router/build/react-navigation`.
// Re-exporting every `@react-navigation/*` package from that single copy avoids
// duplicate React Context instances crashing navigation hooks at runtime.
// ---------------------------------------------------------------------------
// 2. Bridge @react-navigation/* to expo-router's vendored react-navigation in SDK 58+.
const vendoredReactNavRoot = path.join(nodeModulesDir, 'expo-router', 'build', 'react-navigation');
if (fs.existsSync(vendoredReactNavRoot)) {
  const navPackages = [
    'native',
    'bottom-tabs',
    'elements',
    'routers',
    'core',
    'stack',
    'drawer',
    'native-stack',
    'material-top-tabs',
  ];
  const scopeDir = path.join(nodeModulesDir, '@react-navigation');
  fs.mkdirSync(scopeDir, { recursive: true });

  // Write thin wrapper `package.json`, `index.js`, and `index.d.ts` shims pointing to expo-router's copy.
  for (const pkgName of navPackages) {
    const targetDir = path.join(vendoredReactNavRoot, pkgName);
    if (!fs.existsSync(targetDir)) continue;
    const pkgDir = path.join(scopeDir, pkgName);
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, 'package.json'),
      JSON.stringify(
        {
          name: `@react-navigation/${pkgName}`,
          version: '8.0.0-expo-router',
          main: 'index.js',
          types: 'index.d.ts',
        },
        null,
        2,
      ) + '\n',
    );
    fs.writeFileSync(
      path.join(pkgDir, 'index.js'),
      `module.exports = require('../../expo-router/build/react-navigation/${pkgName}');\n`,
    );
    fs.writeFileSync(
      path.join(pkgDir, 'index.d.ts'),
      `export * from '../../expo-router/build/react-navigation/${pkgName}';\n`,
    );
  }
  console.log('[postinstall] Bridged @react-navigation/* to expo-router vendored navigation.');

  // Helper that reads `filePath`, skips if `marker` is already present, applies `replacer`, and saves only on diff.
  // 2b. Patch expo-router vendored navigation types & runtime for RN v7/v8 compatibility.
  const patchFileOnce = (filePath, marker, replacer) => {
    if (!fs.existsSync(filePath)) return;
    const src = fs.readFileSync(filePath, 'utf8');
    if (marker && src.includes(marker)) return;
    const next = replacer(src);
    if (next !== src) {
      fs.writeFileSync(filePath, next);
    }
  };

  // Restore missing React Navigation v7/v8 TypeScript fields (`beforeRemove`, `StaticConfig`, `DescriptorRoute`).
  const coreTypesPath = path.join(vendoredReactNavRoot, 'core', 'types.d.ts');
  patchFileOnce(coreTypesPath, 'UNSTABLE_routeNamesChangeBehavior', (src) =>
    src
      .replace(
        '    UNSTABLE_router?: <Action extends NavigationAction>(original: Router<State, Action>) => Partial<Router<State, Action>>;',
        "    UNSTABLE_routeNamesChangeBehavior?: 'lastUnhandled' | 'initialRoute';\n    UNSTABLE_router?: <Action extends NavigationAction>(original: Router<State, Action>) => Partial<Router<State, Action>>;",
      )
      .replace(
        '    removePrevented: {',
        '    beforeRemove: {\n        data: {\n            action: NavigationAction;\n        };\n        canPreventDefault: true;\n    };\n    removePrevented: {',
      )
      .replace(
        'export type DescriptorRoute<Route extends RouteProp<any, any>> = Omit<Route, \'key\'> & Readonly<{\n    key: string | undefined;\n}>;',
        'export type DescriptorRoute<Route extends RouteProp<any, any>> = Route;',
      )
      .replace(
        'export type TypedNavigator<Bag extends NavigatorTypeBagBase> =',
        'export type StaticConfig<Bag extends NavigatorTypeBagBase = NavigatorTypeBagBase> = Record<string, any>;\nexport type TypedNavigator<Bag extends NavigatorTypeBagBase, _Config = unknown> =',
      ),
  );

  // Allow optional static config argument on `createNavigatorFactory` return type.
  const createNavFactoryDtsPath = path.join(vendoredReactNavRoot, 'core', 'createNavigatorFactory.d.ts');
  patchFileOnce(createNavFactoryDtsPath, '(config?: any)', (src) =>
    src.replace(
      'export declare function createNavigatorFactory(Navigator: React.ComponentType<any>): () => any;',
      'export declare function createNavigatorFactory(Navigator: React.ComponentType<any>): (config?: any) => any;',
    ),
  );

  // Allow optional `isCustomNavigator` third parameter in `withLayoutContext` types.
  const withLayoutContextDtsPath = path.join(nodeModulesDir, 'expo-router', 'build', 'layouts', 'withLayoutContext.d.ts');
  patchFileOnce(withLayoutContextDtsPath, 'isCustomNavigator?: boolean): ForwardRefExoticComponent', (src) =>
    src.replace(
      'name: string;\n})[]): ForwardRefExoticComponent',
      'name: string;\n})[], isCustomNavigator?: boolean): ForwardRefExoticComponent',
    ),
  );

  // Re-export `BottomTabNavigatorProps` and keep `navigation` on `BottomTabBarProps` for custom tab bars.
  const bottomTabsIndexDtsPath = path.join(vendoredReactNavRoot, 'bottom-tabs', 'index.d.ts');
  patchFileOnce(bottomTabsIndexDtsPath, 'BottomTabNavigatorProps', (src) =>
    src.replace(
      'BottomTabNavigationProp,',
      'BottomTabNavigationProp, BottomTabNavigatorProps,',
    ),
  );

  const bottomTabsTypesPath = path.join(vendoredReactNavRoot, 'bottom-tabs', 'types.d.ts');
  patchFileOnce(bottomTabsTypesPath, 'BottomTabNavigatorProps', (src) =>
    src.replace(
      'export type BottomTabBarProps = {\n    state: BottomTabViewState;\n    descriptors: BottomTabDescriptorMap;\n    emitter: BottomTabEmitter;\n    navigateToTab: (routeKey: string) => void;\n    insets: EdgeInsets;\n};',
      `export type BottomTabBarProps = {
    state: TabNavigationState<ParamListBase>;
    descriptors: BottomTabDescriptorMap;
    navigation: import('../native').NavigationHelpers<ParamListBase, BottomTabNavigationEventMap>;
    emitter?: BottomTabEmitter;
    navigateToTab?: (routeKey: string) => void;
    insets: EdgeInsets;
};
export type BottomTabNavigatorProps = import('../native').DefaultNavigatorOptions<
    ParamListBase,
    string | undefined,
    TabNavigationState<ParamListBase>,
    BottomTabNavigationOptions,
    BottomTabNavigationEventMap,
    BottomTabNavigationProp<ParamListBase>
> & import('../native').TabRouterOptions & BottomTabNavigationConfig;`,
    ),
  );

  // Fall back to `navigation` when older callers render `BottomTabBar` without v8 `emitter`/`navigateToTab` props.
  const bottomTabBarJsPath = path.join(vendoredReactNavRoot, 'bottom-tabs', 'views', 'BottomTabBar.js');
  patchFileOnce(bottomTabBarJsPath, 'emitter = emitter ?? navigation', (src) =>
    src.replace(
      'function BottomTabBar({ state, descriptors, emitter, navigateToTab, insets, style }) {',
      `function BottomTabBar({ state, descriptors, navigation, emitter, navigateToTab, insets, style }) {
    emitter = emitter ?? navigation;
    navigateToTab = navigateToTab ?? ((routeKey) => {
        const route = state.routes.find((r) => r.key === routeKey);
        if (route && navigation) {
            navigation.navigate(route.name, route.params);
        }
    });`,
    ),
  );

  // Emit the v7-style `beforeRemove` event before removal so screen exit guards keep working.
  const useDescriptorsJsPath = path.join(vendoredReactNavRoot, 'core', 'useDescriptors.js');
  patchFileOnce(useDescriptorsJsPath, "type: 'beforeRemove'", (src) =>
    src.replace(
      '    const emitRemovalEvent = _react().useCallback((routeKey, type, action)=>emitter.emit({\n            type,\n            target: routeKey,\n            data: {\n                action\n            }\n        }), [\n        emitter\n    ]);',
      `    const emitRemovalEvent = _react().useCallback((routeKey, type, action)=>{
        emitter.emit({
            type: 'beforeRemove',
            target: routeKey,
            canPreventDefault: true,
            data: {
                action
            }
        });
        return emitter.emit({
            type,
            target: routeKey,
            data: {
                action
            }
        });
    }, [
        emitter
    ]);`,
    ),
  );

  // Restore `preloadedRouteKeys`, `getInitialState`, and `getRehydratedState` type declarations for router consumers.
  const tabRouterDtsPath = path.join(vendoredReactNavRoot, 'routers', 'TabRouter.d.ts');
  patchFileOnce(tabRouterDtsPath, 'preloadedRouteKeys', (src) =>
    src.replace(
      '    type?: \'tab\';',
      "    type?: 'tab';\n    preloadedRouteKeys: string[];",
    ),
  );

  const routerTypesDtsPath = path.join(vendoredReactNavRoot, 'routers', 'types.d.ts');
  patchFileOnce(routerTypesDtsPath, 'getInitialState(', (src) =>
    src
      .replace(
        '    routeNames: string[];\n    routeGetIdList:',
        '    routeNames: string[];\n    routeParamList?: Record<string, object | undefined>;\n    routeGetIdList:',
      )
      .replace(
        '    getStateForAction(state: State, action: Action, options: RouterConfigOptions): RouterActionResult<State> | RouterActionHandling.Unhandled | null;',
        '    getInitialState(options: RouterConfigOptions): State;\n    getRehydratedState(partialState: PartialState<State> | State, options: RouterConfigOptions): State;\n    getStateForAction(state: State, action: Action, options: RouterConfigOptions): (RouterActionResult<State> & State) | null;',
      ),
  );

  const extendRouterDtsPath = path.join(vendoredReactNavRoot, 'routers', 'extendRouter.d.ts');
  patchFileOnce(extendRouterDtsPath, 'getInitialState(', (src) =>
    src.replace(
      'export type ExtendedRouter<State extends NavigationState, Action extends NavigationAction> = Omit<Router<State, Action>, \'getStateForAction\'> & {\n    getStateForAction(state: State, action: Action, options: RouterConfigOptions): RouterActionResult<State> | RouterActionHandling.Unhandled;\n};',
      `export type ExtendedRouter<State extends NavigationState, Action extends NavigationAction> = Omit<Router<State, Action>, 'getStateForAction'> & {
    getInitialState(options: RouterConfigOptions): State;
    getRehydratedState(partialState: any, options: RouterConfigOptions): State;
    getStateForAction(state: State, action: Action, options: RouterConfigOptions): (RouterActionResult<State> & State) | null;
};`,
    ),
  );

  // Add v7/v8 runtime compatibility to `extendRouter.js`: populates `preloadedRouteKeys`,
  // implements `getInitialState` / `getRehydratedState`, and returns hybrid action-result objects.
  const extendRouterJsPath = path.join(vendoredReactNavRoot, 'routers', 'extendRouter.js');
  patchFileOnce(extendRouterJsPath, 'getInitialState (configOptions)', (src) =>
    src
      .replace(
        '        const finish = (state, stateType)=>{\n            const stamped = stamp(state);\n            const typed = stateType === undefined ? stamped : (0, _ensureStateType.ensureStateType)(stamped, stateType);\n            return normalizeState ? normalizeState(typed) : typed;\n        };',
        `        const finish = (state, stateType)=>{
            const stamped = stamp(state);
            const typed = stateType === undefined ? stamped : (0, _ensureStateType.ensureStateType)(stamped, stateType);
            const normalized = normalizeState ? normalizeState(typed) : typed;
            const preloadedRouteKeys = Array.isArray(normalized.routes)
                ? normalized.routes.filter((r) => r && r.isPreloaded).map((r) => r.key)
                : [];
            return Array.isArray(normalized.preloadedRouteKeys) && normalized.preloadedRouteKeys.length === preloadedRouteKeys.length
                ? normalized
                : { ...normalized, preloadedRouteKeys };
        };`,
      )
      .replace(
        '        return {\n            ...router,\n            getStateForDeclaredRoutes (state, routeNames) {',
        `        return {
            ...router,
            getInitialState (configOptions) {
                const routeNames = configOptions?.routeNames ?? [];
                const initialName = options?.initialRouteName !== undefined && routeNames.includes(options.initialRouteName)
                    ? options.initialRouteName
                    : routeNames[0];
                const isTab = type === 'tab';
                const routes = isTab
                    ? routeNames.map((name, idx) => ({
                        key: \`\${name}:\${idx}\`,
                        name,
                        ...(configOptions?.routeParamList?.[name] !== undefined ? { params: configOptions.routeParamList[name] } : {}),
                    }))
                    : initialName !== undefined
                        ? [{
                            key: \`\${initialName}:0\`,
                            name: initialName,
                            ...(configOptions?.routeParamList?.[initialName] !== undefined ? { params: configOptions.routeParamList[initialName] } : {}),
                        }]
                        : [];
                const seedState = {
                    stale: false,
                    type,
                    key: 'navigator:root',
                    routeKeySeq: routes.length,
                    index: isTab ? Math.max(0, routeNames.indexOf(initialName)) : 0,
                    routeNames,
                    routes,
                    preloadedRouteKeys: [],
                };
                return this.getStateForDeclaredRoutes(seedState, routeNames);
            },
            getRehydratedState (partialState) {
                return partialState && partialState.state ? partialState.state : partialState;
            },
            getStateForDeclaredRoutes (state, routeNames) {`,
      )
      .replace(
        `                return finishedState === resolved.state ? resolved : {
                    ...resolved,
                    state: finishedState
                };`,
        `                const hybridResult = { ...finishedState };
                Object.defineProperties(hybridResult, {
                    state: { value: finishedState, enumerable: false, configurable: true },
                    affectedRouteKey: { value: resolved.affectedRouteKey, enumerable: false, configurable: true },
                    browserHistory: { value: resolved.browserHistory, enumerable: false, configurable: true }
                });
                return hybridResult;`,
      )
      .replace(
        `                    if (browserHistory !== resolved.browserHistory) {
                        return {
                            ...resolved,
                            state: finishedState,
                            browserHistory
                        };
                    }`,
        `                    if (browserHistory !== resolved.browserHistory) {
                        const hybridWithHistory = { ...finishedState };
                        Object.defineProperties(hybridWithHistory, {
                            state: { value: finishedState, enumerable: false, configurable: true },
                            affectedRouteKey: { value: resolved.affectedRouteKey, enumerable: false, configurable: true },
                            browserHistory: { value: browserHistory, enumerable: false, configurable: true }
                        });
                        return hybridWithHistory;
                    }`,
      ),
  );

  // Update `useNavigationBuilder.js` to accept raw state returns from custom routers and keep tab routes synced.
  const useNavBuilderJsPath = path.join(vendoredReactNavRoot, 'core', 'useNavigationBuilder.js');
  patchFileOnce(useNavBuilderJsPath, 'res && typeof res === \'object\' && !(\'state\' in res)', (src) =>
    src.replace(
      '    const reduce = (0, _useLatestCallback.default)((registryState, action)=>// The registry stores states from different router types; this entry only receives its own state key.\n        router.getStateForAction(registryState, action, {\n            routeNames,\n            routeGetIdList\n        }));',
      `    const reduce = (0, _useLatestCallback.default)((registryState, action)=>{
        const res = router.getStateForAction(registryState, action, {
            routeNames,
            routeGetIdList
        });
        if (res && typeof res === 'object' && !('state' in res) && Array.isArray(res.routes)) {
            return {
                state: res,
                affectedRouteKey: res.routes[res.index]?.key
            };
        }
        return res;
    });`,
    ),
  );
  patchFileOnce(useNavBuilderJsPath, 'hasMissingTabRoutes', (src) =>
    src
      .replace(
        '        const committed = committedState;\n        if ((0, _isArrayEqual.isArrayEqual)(committed.routeNames, routeNames)) {',
        `        const committed = committedState;
        const hasMissingTabRoutes = router.type === 'tab' && (committed.routes.length !== routeNames.length || committed.routes.some((r, idx)=>r.name !== routeNames[idx]));
        if ((0, _isArrayEqual.isArrayEqual)(committed.routeNames, routeNames) && !hasMissingTabRoutes) {`,
      )
      .replace(
        '    const navigation = (0, _useNavigationHelpers.useNavigationHelpers)({\n        id: options.id,\n        handleAction: onAction,\n        state: committedState,\n        emitter,\n        router\n    });',
        `    const navigation = (0, _useNavigationHelpers.useNavigationHelpers)({
        id: options.id,
        handleAction: onAction,
        state: state,
        emitter,
        router
    });`,
      ),
  );

  // Update `TabRouter.js` so all declared tab routes always stay present in `state.routes` (never silently dropped).
  const tabRouterJsPath = path.join(vendoredReactNavRoot, 'routers', 'TabRouter.js');
  patchFileOnce(tabRouterJsPath, 'ensureAllDeclaredRoutes', (src) =>
    src
      .replace(
        'function tabRouterExtension({ baseRouter, nextKey, options: { initialRouteName, backBehavior = \'firstRoute\' } }) {',
        `function tabRouterExtension({ baseRouter, nextKey, options: { initialRouteName, backBehavior = 'firstRoute' } }) {
    const ensureAllDeclaredRoutes = (routes, routeNames)=>{
        if (!Array.isArray(routeNames) || routeNames.length === 0) {
            return routes;
        }
        const filtered = routes.filter((route)=>routeNames.includes(route.name));
        if (filtered.length === routeNames.length && filtered.every((route, idx)=>route.name === routeNames[idx])) {
            return filtered.length === routes.length ? routes : filtered;
        }
        return routeNames.map((name)=>{
            const existing = filtered.find((route)=>route.name === name);
            return existing ?? {
                name,
                key: nextKey(name)
            };
        });
    };`,
      )
      .replace(
        `        getStateForDeclaredRoutes (state, routeNames) {
            const declared = baseRouter.getStateForDeclaredRoutes(state, routeNames);
            if (declared.history != null && (0, _isArrayEqual.isArrayEqual)(declared.routeNames, routeNames)) {
                return declared;
            }
            return normalizeHistory((0, _isArrayEqual.isArrayEqual)(declared.routeNames, routeNames) ? declared : {
                ...declared,
                routeNames
            });
        },`,
        `        getStateForDeclaredRoutes (state, routeNames) {
            const declared = baseRouter.getStateForDeclaredRoutes(state, routeNames);
            const focusedRoute = state.routes[state.index] ?? declared.routes[declared.index];
            const routes = ensureAllDeclaredRoutes(declared.routes, routeNames);
            const focusedIndex = focusedRoute ? routes.findIndex((route)=>route.key === focusedRoute.key || route.name === focusedRoute.name) : -1;
            const index = routes.length === 0 ? -1 : Math.max(0, focusedIndex);
            const withAllRoutes = routes === declared.routes && index === declared.index && (0, _isArrayEqual.isArrayEqual)(declared.routeNames, routeNames) ? declared : {
                ...declared,
                routeNames,
                routes,
                index
            };
            if (withAllRoutes.history != null && (0, _isArrayEqual.isArrayEqual)(declared.routeNames, routeNames) && routes === declared.routes) {
                return withAllRoutes;
            }
            return normalizeHistory(withAllRoutes);
        },`,
      )
      .replace(
        `                case 'ROUTE_NAMES_CHANGED':
                    {
                        const routeNames = action.payload.routeNames;
                        if ((0, _isArrayEqual.isArrayEqual)(state.routeNames, routeNames)) {
                            return {
                                state: normalizeHistory(state),
                                affectedRouteKey: state.routes[state.index]?.key
                            };
                        }
                        const routes = addFallbackRouteIfEmpty(state.routes.filter((route)=>routeNames.includes(route.name)), routeNames, initialRouteName, nextKey);
                        if (routes.length === 0) {
                            return {
                                state: {
                                    ...state,
                                    routeNames,
                                    routes,
                                    index: -1,
                                    history: []
                                },
                                affectedRouteKey: undefined
                            };
                        }
                        const focusedKey = state.routes[state.index]?.key;
                        const focusedIndex = routes.findIndex((route)=>route.key === focusedKey);`,
        `                case 'ROUTE_NAMES_CHANGED':
                    {
                        const routeNames = action.payload.routeNames;
                        if ((0, _isArrayEqual.isArrayEqual)(state.routeNames, routeNames) && state.routes.length === routeNames.length && state.routes.every((route, idx)=>route.name === routeNames[idx])) {
                            return {
                                state: normalizeHistory(state),
                                affectedRouteKey: state.routes[state.index]?.key
                            };
                        }
                        const routes = ensureAllDeclaredRoutes(addFallbackRouteIfEmpty(state.routes.filter((route)=>routeNames.includes(route.name)), routeNames, initialRouteName, nextKey), routeNames);
                        if (routes.length === 0) {
                            return {
                                state: {
                                    ...state,
                                    routeNames,
                                    routes,
                                    index: -1,
                                    history: []
                                },
                                affectedRouteKey: undefined
                            };
                        }
                        const focusedRoute = state.routes[state.index];
                        const focusedKey = focusedRoute?.key;
                        const focusedIndex = routes.findIndex((route)=>route.key === focusedKey || (focusedRoute && route.name === focusedRoute.name));`,
      )
      .replace(
        '                        const { routes, index } = addRouteIfMissing(state.routes, action.payload.name, ()=>{',
        '                        const { routes, index } = addRouteIfMissing(ensureAllDeclaredRoutes(state.routes, state.routeNames), action.payload.name, ()=>{',
      ),
  );

  // Teach expo-router's global state reducers to unwrap both v8 `{ state, affectedRouteKey }` and raw v7 state returns.
  const globalStateRoot = path.join(nodeModulesDir, 'expo-router', 'build', 'global-state');
  const resolveNavDestPath = path.join(globalStateRoot, 'resolveNavigationDestination.js');
  patchFileOnce(resolveNavDestPath, 'const state = result.state ??', (src) =>
    src.replace(
      `function getSelection(result) {
    if (result === undefined || !(0, _utils.isActionHandled)(result) || result.state.stale !== false || result.affectedRouteKey === undefined) {
        return undefined;
    }
    const route = result.state.routes.find((route)=>route.key === result.affectedRouteKey);
    return route && {
        state: result.state,
        route
    };
}`,
      `function getSelection(result) {
    if (result === undefined || !(0, _utils.isActionHandled)(result)) {
        return undefined;
    }
    const state = result.state ?? (Array.isArray(result.routes) ? result : undefined);
    const affectedRouteKey = result.affectedRouteKey ?? state?.routes?.[state.index]?.key;
    if (!state || state.stale !== false || affectedRouteKey === undefined) {
        return undefined;
    }
    const route = state.routes.find((route)=>route.key === affectedRouteKey);
    return route && {
        state,
        route
    };
}`,
    ),
  );

  const reduceNavTreePath = path.join(globalStateRoot, 'reduceNavigationTree.js');
  patchFileOnce(reduceNavTreePath, 'resolvedAffectedKey', (src) =>
    src.replace(
      `        const nextSlice = result?.state ?? node.state;
        handler = {
            node,
            nextSlice,
            browserHistory: result?.browserHistory,
            shouldFocus: entry.shouldActionChangeFocus?.(action) ?? false,
            affectedRouteKey: result?.affectedRouteKey
        };`,
      `        const nextSlice = result?.state ?? (Array.isArray(result?.routes) ? result : node.state);
        const resolvedAffectedKey = result?.affectedRouteKey ?? (Array.isArray(result?.routes) ? result.routes[result.index]?.key : undefined);
        handler = {
            node,
            nextSlice,
            browserHistory: result?.browserHistory,
            shouldFocus: entry.shouldActionChangeFocus?.(action) ?? false,
            affectedRouteKey: resolvedAffectedKey
        };`,
    ),
  );
}

// ---------------------------------------------------------------------------
// PATCH 3: Restore `StyleSheet.absoluteFillObject` (RN 0.88+)
// React Native 0.88 removed `absoluteFillObject` in favor of `absoluteFill`.
// Re-exporting it in JS and both `.d.ts` files keeps existing UI libraries working.
// ---------------------------------------------------------------------------
// 3. Ensure StyleSheet.absoluteFillObject exists at runtime and in types for RN 0.88+.
const styleSheetJsPath = path.join(
  nodeModulesDir,
  'react-native',
  'Libraries',
  'StyleSheet',
  'StyleSheetExports.js',
);
if (fs.existsSync(styleSheetJsPath)) {
  const jsSource = fs.readFileSync(styleSheetJsPath, 'utf8');
  if (!jsSource.includes('absoluteFillObject')) {
    const patchedJs = jsSource.replace(
      '  absoluteFill,\n',
      '  absoluteFill,\n  absoluteFillObject: absoluteFill,\n',
    );
    if (patchedJs !== jsSource) {
      fs.writeFileSync(styleSheetJsPath, patchedJs);
    }
  }
}

const styleSheetDtsPath = path.join(
  nodeModulesDir,
  'react-native',
  'types_generated',
  'Libraries',
  'StyleSheet',
  'StyleSheetExports.d.ts',
);
if (fs.existsSync(styleSheetDtsPath)) {
  const dtsSource = fs.readFileSync(styleSheetDtsPath, 'utf8');
  if (!dtsSource.includes('absoluteFillObject')) {
    const patchedDts = dtsSource.replace(
      'export declare const absoluteFill: AbsoluteFillStyle;\nexport declare type absoluteFill = typeof absoluteFill;',
      'export declare const absoluteFill: AbsoluteFillStyle;\nexport declare type absoluteFill = typeof absoluteFill;\nexport declare const absoluteFillObject: AbsoluteFillStyle;\nexport declare type absoluteFillObject = typeof absoluteFillObject;',
    );
    if (patchedDts !== dtsSource) {
      fs.writeFileSync(styleSheetDtsPath, patchedDts);
    }
  }
}

const styleSheetDeprecatedDtsPath = path.join(
  nodeModulesDir,
  'react-native',
  'types_DEPRECATED',
  'Libraries',
  'StyleSheet',
  'StyleSheet.d.ts',
);
if (fs.existsSync(styleSheetDeprecatedDtsPath)) {
  const depSource = fs.readFileSync(styleSheetDeprecatedDtsPath, 'utf8');
  if (!depSource.includes('absoluteFillObject')) {
    const patchedDep = depSource.replace(
      '  export const absoluteFill: AbsoluteFillStyle;',
      '  export const absoluteFill: AbsoluteFillStyle;\n  export const absoluteFillObject: AbsoluteFillStyle;',
    );
    if (patchedDep !== depSource) {
      fs.writeFileSync(styleSheetDeprecatedDtsPath, patchedDep);
    }
  }
}

// ---------------------------------------------------------------------------
// PATCH 4: Fix `react-native-webview` default generic type (`P = {}`)
// Using `P = undefined` causes TypeScript intersection `WebViewProps & undefined`
// to collapse to `never`, breaking type-checking on `<WebView>` components.
// ---------------------------------------------------------------------------
// 4. Fix react-native-webview@14.0.1 default generic P = undefined reducing WebViewProps & P to never.
const webviewDtsPath = path.join(nodeModulesDir, 'react-native-webview', 'index.d.ts');
if (fs.existsSync(webviewDtsPath)) {
  const webviewSource = fs.readFileSync(webviewDtsPath, 'utf8');
  if (webviewSource.includes('declare class WebView<P = undefined>')) {
    fs.writeFileSync(
      webviewDtsPath,
      webviewSource.replace(
        'declare class WebView<P = undefined>',
        'declare class WebView<P = {}>',
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// PATCH 5: Restore instance types for core RN components (RN 0.88)
// Replaces circular `typeof $$View` aliases with `*Instance` so React refs to
// View, ScrollView, and input fields type-check properly.
// ---------------------------------------------------------------------------
// 5. Restore instance type aliases for View, ScrollView, and TextInput in RN 0.88 types_generated.
const patchInstanceType = (relPath, fromDecl, toDecl) => {
  const fullPath = path.join(nodeModulesDir, 'react-native', 'types_generated', relPath);
  if (!fs.existsSync(fullPath)) return;
  const content = fs.readFileSync(fullPath, 'utf8');
  if (content.includes(fromDecl)) {
    fs.writeFileSync(fullPath, content.replace(fromDecl, toDecl));
  }
};

patchInstanceType(
  'Libraries/Components/View/View.d.ts',
  'declare type $$View = typeof $$View;',
  'declare type $$View = ViewInstance;',
);
patchInstanceType(
  'Libraries/Components/ScrollView/ScrollView.d.ts',
  'declare type $$ScrollView = typeof $$ScrollView;',
  'declare type $$ScrollView = ScrollViewInstance;',
);
patchInstanceType(
  'Libraries/Components/TextInput/TextInput.d.ts',
  'declare type $$TextInput = typeof $$TextInput;',
  'declare type $$TextInput = TextInputInstance;',
);

// ---------------------------------------------------------------------------
// PATCH 6: Hardening `@expo/ws-tunnel`, `ws`, and `@expo/cli` tunnel resilience
// Applies five fixes so `npm start --tunnel` stays stable on flaky networks and
// proxies broker TCP bridge paths (`/api/`, `/ws`, `/health`, etc.) to `127.0.0.1:18404`.
// ---------------------------------------------------------------------------
// 6. Ensure @expo/ws-tunnel resolves ws@8.x (with named WebSocket constructor) when root ws is 7.x.
const rootWsIndexPath = path.join(nodeModulesDir, 'ws', 'index.js');
if (fs.existsSync(rootWsIndexPath)) {
  const wsSource = fs.readFileSync(rootWsIndexPath, 'utf8');
  if (!wsSource.includes('WebSocket.WebSocket = WebSocket;')) {
    fs.writeFileSync(
      rootWsIndexPath,
      wsSource.replace(
        'module.exports = WebSocket;',
        'WebSocket.WebSocket = WebSocket;\nWebSocket.WebSocketServer = WebSocket.Server;\n\nmodule.exports = WebSocket;',
      ),
    );
  }
}

// Bridge `@expo/cli`'s bundled `ws@8` into `@expo/ws-tunnel/node_modules/ws` so named exports always resolve.
const expoCliWsDir = path.join(nodeModulesDir, '@expo', 'cli', 'node_modules', 'ws');
const wsTunnelDir = path.join(nodeModulesDir, '@expo', 'ws-tunnel');
if (fs.existsSync(wsTunnelDir) && fs.existsSync(expoCliWsDir)) {
  const wsTunnelWsDir = path.join(wsTunnelDir, 'node_modules', 'ws');
  fs.mkdirSync(wsTunnelWsDir, { recursive: true });
  fs.writeFileSync(
    path.join(wsTunnelWsDir, 'package.json'),
    JSON.stringify(
      {
        name: 'ws',
        version: '8.22.1',
        main: 'index.js',
      },
      null,
      2,
    ) + '\n',
  );
  fs.writeFileSync(
    path.join(wsTunnelWsDir, 'index.js'),
    "module.exports = require('../../../cli/node_modules/ws');\n",
  );
}

// Patch `@expo/ws-tunnel/build/index.js` for public DNS fallback, retry/reconnect stability, bundle keep-alives, and TCP bridge routing.
const wsTunnelIndexJsPath = path.join(wsTunnelDir, 'build', 'index.js');
if (fs.existsSync(wsTunnelIndexJsPath)) {
  let tunnelSource = fs.readFileSync(wsTunnelIndexJsPath, 'utf8');
  let changed = false;

  // 6a. Support both ws@8 named `WebSocket` and ws@7 default export constructors.
  if (tunnelSource.includes('new s.WebSocket(')) {
    tunnelSource = tunnelSource.replace('new s.WebSocket(', 'new (s.WebSocket || s)(');
    changed = true;
  }

  // 6b. Add Cloudflare/Google public DNS lookup fallback when local ISP DNS fails to resolve Expo tunnel subdomains.
  const origCreateWsModule = '363:(e,t,r)=>{"use strict";Object.defineProperty(t,"__esModule",{value:true});t.createWebSocket=createWebSocket;const s=r(441);function createWebSocket(e){const t=new (s.WebSocket || s)(e,{skipUTF8Validation:true,maxPayload:1024*1024,perMessageDeflate:!process.versions.webcontainer});t.binaryType="arraybuffer";return t}}';
  const patchedCreateWsModule = '363:(e,t,r)=>{"use strict";Object.defineProperty(t,"__esModule",{value:true});t.createWebSocket=createWebSocket;const s=r(441);const dns=require("node:dns");function rtx5TunnelLookup(hostname,opts,cb){if(typeof opts==="function"){cb=opts;opts={}}else if(typeof opts==="number"){opts={family:opts}}else{opts=opts||{}}const wantAll=Boolean(opts.all);const deliver=ips=>wantAll?cb(null,ips.map(ip=>({address:ip,family:4}))):cb(null,ips[0],4);dns.lookup(hostname,opts,(err,address,family)=>{if(!err&&address&&(!wantAll||Array.isArray(address)&&address.length>0)){return cb(null,address,family)}const resolver=new dns.Resolver();try{resolver.setServers(["1.1.1.1","8.8.8.8","1.0.0.1","8.8.4.4"])}catch{}resolver.resolve4(hostname,(rErr,ips)=>{if(!rErr&&ips&&ips.length>0){return deliver(ips)}if(hostname.endsWith(".on.expo.app")){return resolver.resolve4("on.expo.app",(pErr,pIps)=>{if(!pErr&&pIps&&pIps.length>0)return deliver(pIps);return deliver(["104.18.20.213","104.18.21.213"])})}if(hostname.endsWith(".boltexpo.dev")){return resolver.resolve4("boltexpo.dev",(pErr,pIps)=>{if(!pErr&&pIps&&pIps.length>0)return deliver(pIps);return deliver(["172.67.219.71","104.21.65.231"])})}return cb(err||rErr)})})}function createWebSocket(e){let host="";try{host=new URL(String(e)).hostname}catch{}const isLocal=host==="localhost"||host==="127.0.0.1"||host==="[::1]";const t=new (s.WebSocket || s)(e,{skipUTF8Validation:true,maxPayload:1024*1024,perMessageDeflate:!process.versions.webcontainer,handshakeTimeout:3e4,...(isLocal?{}:{lookup:rtx5TunnelLookup})});t.binaryType="arraybuffer";t.on("error",(()=>{}));return t}}';
  if (!tunnelSource.includes('rtx5TunnelLookup') && tunnelSource.includes(origCreateWsModule)) {
    tunnelSource = tunnelSource.replace(origCreateWsModule, patchedCreateWsModule);
    changed = true;
  }

  // 6c. Add initial connection retries (up to 3x), faster bounded reconnect backoff (max 5s, 20 tries), tolerant heartbeat during large bundle uploads, and safe socket shutdown.
  const origCreateTunnelFn = 'function createTunnel(){let e=null;let t="created";let r=0;let s=0;let n=null;let a=null;return{async start(c){if(t!=="stopped"){this.stop()}const{maxReconnect:i=10,onStatusChange:g}=c;const h=(0,o.makeContext)(c);if(e&&e.readyState===e.OPEN){return h.proxyUrl}const{promise:b,resolve:m,reject:C}=(0,u.withResolvers)();const onSocketClose=e=>{if(t!=="started")return;if(isIntentionalClose(e.code)||r>i){this.stop();return g?.("disconnected")}const s=Math.min(f*2**r,p);g?.("reconnecting");r+=1;this.stop();n=setTimeout((()=>{n=null;this.start(c)}),s)};const onHeartbeat=()=>{s++};const onMessage=t=>{try{s++;if(e)handleTunnelMessage(e,h,t)}catch(e){d(e)}};try{g?.("connecting");e=(0,l.createWebSocket)(h.apiUrl);t="started";e.once("error",C);e.once("open",m);e.once("close",onSocketClose);e.on("ping",onHeartbeat);e.on("pong",onHeartbeat);e.on("message",onMessage);await b;r=0;s=1;if(a){clearInterval(a)}a=setInterval((()=>{if(!e||e.readyState!==e.OPEN){}else if(s>0){s=0;e.ping()}else{e.terminate()}}),y);g?.("connected");return h.proxyUrl}catch(e){this.stop();throw e}finally{e?.on("error",(()=>{}))}},stop(){t="stopped";if(a){clearInterval(a);a=null}if(n){clearTimeout(n);n=null}e?.close();e=null}}}';
  const prevPatchedCreateTunnelFn = 'function createTunnel(){let e=null;let t="created";let r=0;let s=0;let n=null;let a=null;return{async start(c,isReconnectAttempt=false){if(t!=="stopped"){this.stop()}const{maxReconnect:i=20,onStatusChange:g}=c;const h=(0,o.makeContext)(c);if(e&&e.readyState===e.OPEN){return h.proxyUrl}const scheduleReconnect=()=>{if(r>i){this.stop();g?.("disconnected");return false}const delay=Math.min(f*2**r,5e3);g?.("reconnecting");r+=1;this.stop();n=setTimeout((()=>{n=null;this.start(c,true).catch((err=>{d(err)}))}),delay);return true};const onSocketClose=ev=>{if(t!=="started")return;if(isIntentionalClose(ev?.code)){this.stop();return g?.("disconnected")}scheduleReconnect()};const onHeartbeat=()=>{s++};const onMessage=msg=>{try{s++;if(e)handleTunnelMessage(e,h,msg)}catch(err){d(err)}};const maxInitialAttempts=isReconnectAttempt?1:3;let lastErr;for(let attempt=1;attempt<=maxInitialAttempts;attempt++){const{promise:b,resolve:m,reject:C}=(0,u.withResolvers)();try{g?.("connecting");const sock=(0,l.createWebSocket)(h.apiUrl);e=sock;t="started";sock.once("error",C);sock.once("open",m);sock.once("close",onSocketClose);sock.on("ping",onHeartbeat);sock.on("pong",onHeartbeat);sock.on("message",onMessage);await b;r=0;s=1;if(a){clearInterval(a)}a=setInterval((()=>{if(!e||e.readyState!==e.OPEN){}else if(s>0){s=0;e.ping()}else{e.terminate()}}),y);g?.("connected");return h.proxyUrl}catch(err){lastErr=err;this.stop();if(!isReconnectAttempt&&attempt<maxInitialAttempts){await new Promise((res=>setTimeout(res,400*attempt)));continue}}}if(isReconnectAttempt){scheduleReconnect();return h.proxyUrl}throw lastErr},stop(){t="stopped";if(a){clearInterval(a);a=null}if(n){clearTimeout(n);n=null}const sock=e;e=null;if(sock){try{sock.on("error",(()=>{}));if(sock.readyState===0)sock.terminate();else sock.close()}catch{}}}}}';
  const patchedCreateTunnelFn = 'function createTunnel(){let e=null;let t="created";let r=0;let s=0;let missedHeartbeats=0;let n=null;let a=null;return{async start(c,isReconnectAttempt=false){if(t!=="stopped"){this.stop()}const{maxReconnect:i=20,onStatusChange:g}=c;const h=(0,o.makeContext)(c);if(e&&e.readyState===e.OPEN){return h.proxyUrl}const scheduleReconnect=()=>{if(r>i){this.stop();g?.("disconnected");return false}const delay=Math.min(f*2**r,5e3);g?.("reconnecting");r+=1;this.stop();n=setTimeout((()=>{n=null;this.start(c,true).catch((err=>{d(err)}))}),delay);return true};const onSocketClose=ev=>{if(t!=="started")return;if(isIntentionalClose(ev?.code)){this.stop();return g?.("disconnected")}scheduleReconnect()};const onHeartbeat=()=>{s++;missedHeartbeats=0};const onMessage=msg=>{try{s++;missedHeartbeats=0;if(e)handleTunnelMessage(e,h,msg)}catch(err){d(err)}};const maxInitialAttempts=isReconnectAttempt?1:3;let lastErr;for(let attempt=1;attempt<=maxInitialAttempts;attempt++){const{promise:b,resolve:m,reject:C}=(0,u.withResolvers)();try{g?.("connecting");const sock=(0,l.createWebSocket)(h.apiUrl);e=sock;t="started";sock.once("error",C);sock.once("open",m);sock.once("close",onSocketClose);sock.on("ping",onHeartbeat);sock.on("pong",onHeartbeat);sock.on("message",onMessage);await b;r=0;s=1;missedHeartbeats=0;if(a){clearInterval(a)}a=setInterval((()=>{if(!e||e.readyState!==e.OPEN){}else if(s>0||e.bufferedAmount>0){s=0;missedHeartbeats=0;e.ping()}else if(missedHeartbeats<2){missedHeartbeats+=1;e.ping()}else{e.terminate()}}),y);g?.("connected");return h.proxyUrl}catch(err){lastErr=err;this.stop();if(!isReconnectAttempt&&attempt<maxInitialAttempts){await new Promise((res=>setTimeout(res,400*attempt)));continue}}}if(isReconnectAttempt){scheduleReconnect();return h.proxyUrl}throw lastErr},stop(){t="stopped";if(a){clearInterval(a);a=null}if(n){clearTimeout(n);n=null}const sock=e;e=null;if(sock){try{sock.on("error",(()=>{}));if(sock.readyState===0)sock.terminate();else sock.close()}catch{}}}}}';
  if (!tunnelSource.includes('missedHeartbeats')) {
    for (const candidate of [prevPatchedCreateTunnelFn, origCreateTunnelFn]) {
      if (tunnelSource.includes(candidate)) {
        tunnelSource = tunnelSource.replace(candidate, patchedCreateTunnelFn);
        changed = true;
        break;
      }
    }
  }

  // 6d. Stream periodic keep-alives during slow `.bundle` compilations for BOTH JS (Android) and `multipart/mixed` (iOS) so tunnel edge proxies and iOS NSURLSession never drop idle responses.
  const origProxiedFetch = 'let g;let h=0;while(!g&&!f.aborted&&h++<i){if(h===1){c("Fetching",r.id,r.method,y)}else{c(`Retrying request (attempt ${h}/${i})`,r.id,r.method,y)}try{g=await(0,s.fetch)(y,{signal:d.signal,method:r.method,headers:o,body:p,connectTimeout:3e4});c(`Request completed (attempt ${h})`,r.id,r.method,g.status,y)}catch(e){if(e?.code!=="ECONNREFUSED"){break}else{c("Request failed for request ID",r.id,e);g=undefined;await wait((h+1)*100)}}}if(!g){u.delete(r.id);if(!f.aborted){e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}return}try{for await(const t of encodeResponse(r.id,g,f)){await new Promise(((r,s)=>e.send(t,(e=>{if(e){s(e)}else{r()}}))))}}catch{e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}finally{l.delete(r.id);u.delete(r.id)}';
  const prevPatchedProxiedFetch = 'let g;let h=0;while(!g&&!f.aborted&&h++<i){if(h===1){c("Fetching",r.id,r.method,y)}else{c(`Retrying request (attempt ${h}/${i})`,r.id,r.method,y)}try{g=await(0,s.fetch)(y,{signal:d.signal,method:r.method,headers:o,body:p,connectTimeout:3e4,redirect:"manual"});c(`Request completed (attempt ${h})`,r.id,r.method,g.status,y)}catch(e){if(e?.code!=="ECONNREFUSED"){break}else{c("Request failed for request ID",r.id,e);g=undefined;await wait((h+1)*100)}}}if(!g){u.delete(r.id);if(!f.aborted){e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}return}try{for await(const t of encodeResponse(r.id,g,f)){await new Promise(((r,s)=>e.send(t,(e=>{if(e){s(e)}else{r()}}))))}}catch{e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}finally{l.delete(r.id);u.delete(r.id)}';
  const prevPatchedProxiedFetch3e5 = prevPatchedProxiedFetch.replace('connectTimeout:3e4', 'connectTimeout:3e5');
  const prevPatchedProxiedFetchJsOnly = 'const isBundleKeepAlive=r.method==="GET"&&y.pathname.endsWith(".bundle")&&!(o.get("accept")||"").includes("multipart/mixed");let earlySent=false;let keepAliveTimer=null;let earlyHeaderTimer=null;let sendChain=Promise.resolve();const sendRaw=bytes=>{sendChain=sendChain.then((()=>new Promise(((res,rej)=>e.send(bytes,(err=>{if(err)rej(err);else res()}))))));return sendChain};const clearKeepAlive=()=>{if(earlyHeaderTimer){clearTimeout(earlyHeaderTimer);earlyHeaderTimer=null}if(keepAliveTimer){clearInterval(keepAliveTimer);keepAliveTimer=null}};if(isBundleKeepAlive){const spaceChunk=new Uint8Array([32]);earlyHeaderTimer=setTimeout((()=>{earlyHeaderTimer=null;if(f.aborted)return;earlySent=true;const earlyHeaders=new Headers({"content-type":"application/javascript; charset=UTF-8","cache-control":"no-store, no-cache, must-revalidate, proxy-revalidate"});sendRaw((0,n.encodeMessage)({type:n.MessageType.Response,id:r.id,hasContent:true,status:200,headers:earlyHeaders})).catch((()=>{}));sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:spaceChunk})).catch((()=>{}));keepAliveTimer=setInterval((()=>{if(f.aborted)return;sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:spaceChunk})).catch((()=>{}))}),5e3)}),12e3)}let g;let h=0;while(!g&&!f.aborted&&h++<i){if(h===1){c("Fetching",r.id,r.method,y)}else{c(`Retrying request (attempt ${h}/${i})`,r.id,r.method,y)}try{g=await(0,s.fetch)(y,{signal:d.signal,method:r.method,headers:o,body:p,connectTimeout:3e5,redirect:"manual"});c(`Request completed (attempt ${h})`,r.id,r.method,g.status,y)}catch(e){if(e?.code!=="ECONNREFUSED"){break}else{c("Request failed for request ID",r.id,e);g=undefined;await wait((h+1)*100)}}}clearKeepAlive();await sendChain.catch((()=>{}));if(!g){u.delete(r.id);if(!f.aborted){e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}return}try{if(earlySent){if(g.status!==200||!g.body){e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}else{for await(const chunk of(0,n.bodyToChunks)(g.body,{signal:f})){if(f.aborted)break;await sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:chunk.done,data:chunk.value||null}))}}}else{for await(const t of encodeResponse(r.id,g,f)){await sendRaw(t)}}}catch{e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}finally{clearKeepAlive();l.delete(r.id);u.delete(r.id)}';
  const nextPatchedProxiedFetch = 'const isBundleReq=r.method==="GET"&&y.pathname.endsWith(".bundle");const isMultipartBundleKeepAlive=isBundleReq&&(o.get("accept")||"").includes("multipart/mixed");const isBundleKeepAlive=isBundleReq&&!isMultipartBundleKeepAlive;const mpBoundary="3beqjf3apnqeu3h5jqorms4i";const mpEncoder=new TextEncoder;const mpPreambleBytes=mpEncoder.encode("If you are seeing this, your client does not support multipart response");const mpPulseBytes=mpEncoder.encode(`\\r\\n--${mpBoundary}\\r\\nContent-Type: application/json\\r\\n\\r\\n{"done":0,"total":1,"percent":0}`);let earlySent=false;let keepAliveTimer=null;let earlyHeaderTimer=null;let sendChain=Promise.resolve();const sendRaw=bytes=>{sendChain=sendChain.then((()=>new Promise(((res,rej)=>e.send(bytes,(err=>{if(err)rej(err);else res()}))))));return sendChain};const clearKeepAlive=()=>{if(earlyHeaderTimer){clearTimeout(earlyHeaderTimer);earlyHeaderTimer=null}if(keepAliveTimer){clearInterval(keepAliveTimer);keepAliveTimer=null}};if(isBundleKeepAlive){const spaceChunk=new Uint8Array([32]);earlyHeaderTimer=setTimeout((()=>{earlyHeaderTimer=null;if(f.aborted)return;earlySent=true;const earlyHeaders=new Headers({"content-type":"application/javascript; charset=UTF-8","cache-control":"no-store, no-cache, must-revalidate, proxy-revalidate"});sendRaw((0,n.encodeMessage)({type:n.MessageType.Response,id:r.id,hasContent:true,status:200,headers:earlyHeaders})).catch((()=>{}));sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:spaceChunk})).catch((()=>{}));keepAliveTimer=setInterval((()=>{if(f.aborted)return;sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:spaceChunk})).catch((()=>{}))}),4e3)}),8e3)}else if(isMultipartBundleKeepAlive){earlyHeaderTimer=setTimeout((()=>{earlyHeaderTimer=null;if(f.aborted)return;earlySent=true;const earlyHeaders=new Headers({"content-type":`multipart/mixed; boundary="${mpBoundary}"`,"cache-control":"no-store, no-cache, must-revalidate, proxy-revalidate"});sendRaw((0,n.encodeMessage)({type:n.MessageType.Response,id:r.id,hasContent:true,status:200,headers:earlyHeaders})).catch((()=>{}));sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:mpPreambleBytes})).catch((()=>{}));sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:mpPulseBytes})).catch((()=>{}));keepAliveTimer=setInterval((()=>{if(f.aborted)return;sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:mpPulseBytes})).catch((()=>{}))}),4e3)}),8e3)}let g;let h=0;while(!g&&!f.aborted&&h++<i){if(h===1){c("Fetching",r.id,r.method,y)}else{c(`Retrying request (attempt ${h}/${i})`,r.id,r.method,y)}try{g=await(0,s.fetch)(y,{signal:d.signal,method:r.method,headers:o,body:p,connectTimeout:3e5,redirect:"manual"});c(`Request completed (attempt ${h})`,r.id,r.method,g.status,y)}catch(e){if(e?.code!=="ECONNREFUSED"){break}else{c("Request failed for request ID",r.id,e);g=undefined;await wait((h+1)*100)}}}clearKeepAlive();await sendChain.catch((()=>{}));if(!g){u.delete(r.id);if(!f.aborted){e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}return}try{if(earlySent&&isMultipartBundleKeepAlive){const gCt=(g.headers.get("content-type")||"").toLowerCase();if(g.status===200&&g.body&&gCt.includes("multipart/mixed")){let strippingPreamble=true;let preambleBuf=new Uint8Array(0);for await(const chunk of(0,n.bodyToChunks)(g.body,{signal:f})){if(f.aborted)break;let bytes=chunk.value||null;if(strippingPreamble&&bytes&&bytes.byteLength>0){const merged=new Uint8Array(preambleBuf.byteLength+bytes.byteLength);merged.set(preambleBuf,0);merged.set(bytes,preambleBuf.byteLength);let boundaryIdx=-1;for(let k=0;k<=merged.byteLength-4;k++){if(merged[k]===13&&merged[k+1]===10&&merged[k+2]===45&&merged[k+3]===45){boundaryIdx=k;break}}if(boundaryIdx>=0){strippingPreamble=false;bytes=merged.slice(boundaryIdx);preambleBuf=new Uint8Array(0)}else if(chunk.done||merged.byteLength>256){strippingPreamble=false;bytes=merged;preambleBuf=new Uint8Array(0)}else{preambleBuf=merged;continue}}await sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:chunk.done,data:bytes}))}}else if(g.body){let partHead=`\\r\\n--${mpBoundary}\\r\\nX-Http-Status: ${g.status}\\r\\n`;for(const[hk,hv]of(0,a.filterResponseHeaders)(g.headers)){partHead+=`${hk}: ${hv}\\r\\n`}partHead+="\\r\\n";await sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:mpEncoder.encode(partHead)}));for await(const chunk of(0,n.bodyToChunks)(g.body,{signal:f})){if(f.aborted)break;if(chunk.value&&chunk.value.byteLength>0){await sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:false,data:chunk.value}))}}if(!f.aborted){await sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:true,data:mpEncoder.encode(`\\r\\n--${mpBoundary}--\\r\\n`)}))}}else{e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}}else if(earlySent){if(g.status!==200||!g.body){e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}else{for await(const chunk of(0,n.bodyToChunks)(g.body,{signal:f})){if(f.aborted)break;await sendRaw((0,n.encodeMessage)({type:n.MessageType.ResponseBodyChunk,id:r.id,end:chunk.done,data:chunk.value||null}))}}}else{for await(const t of encodeResponse(r.id,g,f)){await sendRaw(t)}}}catch{e.send((0,n.encodeMessage)({type:n.MessageType.ResponseAbort,id:r.id,errored:true}))}finally{clearKeepAlive();l.delete(r.id);u.delete(r.id)}';
  if (!tunnelSource.includes('isMultipartBundleKeepAlive')) {
    for (const candidate of [prevPatchedProxiedFetchJsOnly, origProxiedFetch, prevPatchedProxiedFetch, prevPatchedProxiedFetch3e5]) {
      if (tunnelSource.includes(candidate)) {
        tunnelSource = tunnelSource.replace(candidate, nextPatchedProxiedFetch);
        changed = true;
        break;
      }
    }
  }

  // 6e. Route broker TCP bridge HTTP and WebSocket paths directly to the host bridge on `127.0.0.1:18404`.
  const origGetTargetUrl = 'getTargetUrl(e){const r=new URL(e);if(r.protocol==="ws:"||r.protocol==="wss:"){r.port="";r.protocol=t.protocol==="https:"||t.protocol==="wss:"?"wss:":"ws:"}else if(r.protocol==="http:"||r.protocol==="https:"){r.port="";r.protocol=t.protocol==="https:"||t.protocol==="wss:"?"https:":"http:"}r.host=t.host;r.port=t.port;return r}';
  const prevPatchedGetTargetUrl = 'getTargetUrl(e,asWs=false){const r=new URL(e);const isBridge=/^\\/(?:api\\/|ws(?:\\/|$)|health(?:\\/|$)|readiness(?:\\/|$)|livez(?:\\/|$)|readyz(?:\\/|$)|brand\\/|history(?:\\/|$)|fix-ws(?:\\/|$))/.test(r.pathname);if(asWs||r.protocol==="ws:"||r.protocol==="wss:"){r.port="";r.protocol=isBridge?"ws:":t.protocol==="https:"||t.protocol==="wss:"?"wss:":"ws:"}else if(r.protocol==="http:"||r.protocol==="https:"){r.port="";r.protocol=isBridge?"http:":t.protocol==="https:"||t.protocol==="wss:"?"https:":"http:"}r.host=isBridge?"127.0.0.1:18404":t.host;r.port=isBridge?"18404":t.port;return r}';
  const patchedGetTargetUrl = 'getTargetUrl(e,asWs=false){const r=new URL(e);const isBridge=/^\\/(?:api\\/|ws(?:\\/|$)|health(?:\\/|$)|readiness(?:\\/|$)|livez(?:\\/|$)|readyz(?:\\/|$)|brand\\/|history(?:\\/|$)|fix-ws(?:\\/|$)|__rtx5_[a-z0-9_]+(?:\\/|$))/.test(r.pathname);if(asWs||r.protocol==="ws:"||r.protocol==="wss:"){r.port="";r.protocol=isBridge?"ws:":t.protocol==="https:"||t.protocol==="wss:"?"wss:":"ws:"}else if(r.protocol==="http:"||r.protocol==="https:"){r.port="";r.protocol=isBridge?"http:":t.protocol==="https:"||t.protocol==="wss:"?"https:":"http:"}r.host=isBridge?"127.0.0.1:18404":t.host;r.port=isBridge?"18404":t.port;return r}';
  if (!tunnelSource.includes('__rtx5_[a-z0-9_]+')) {
    if (tunnelSource.includes(prevPatchedGetTargetUrl)) {
      tunnelSource = tunnelSource.replace(prevPatchedGetTargetUrl, patchedGetTargetUrl);
      changed = true;
    } else if (tunnelSource.includes(origGetTargetUrl)) {
      tunnelSource = tunnelSource.replace(origGetTargetUrl, patchedGetTargetUrl);
      changed = true;
    }
  }

  const origCreateProxiedWsCall = 'o=(0,a.createWebSocket)(t.getTargetUrl(r.url));';
  const patchedCreateProxiedWsCall = 'o=(0,a.createWebSocket)(t.getTargetUrl(r.url,true));';
  if (!tunnelSource.includes(patchedCreateProxiedWsCall) && tunnelSource.includes(origCreateProxiedWsCall)) {
    tunnelSource = tunnelSource.replace(origCreateProxiedWsCall, patchedCreateProxiedWsCall);
    changed = true;
  }

  // Ensure proxied HTTP requests aimed at the local 127.0.0.1:18404 TCP bridge send a
  // loopback Host & Origin header instead of the public Expo tunnel hostname.
  const origBridgeTargetLookup = 'const y=t.getTargetUrl(r.url);';
  const patchedBridgeTargetLookup = 'const y=t.getTargetUrl(r.url);if(y.host==="127.0.0.1:18404"){o.set("Host",y.host);o.set("Origin","http://127.0.0.1:18404");}';
  if (!tunnelSource.includes('o.set("Origin","http://127.0.0.1:18404")') && tunnelSource.includes(origBridgeTargetLookup)) {
    tunnelSource = tunnelSource.replace(origBridgeTargetLookup, patchedBridgeTargetLookup);
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(wsTunnelIndexJsPath, tunnelSource);
    console.log('[postinstall] Patched @expo/ws-tunnel DNS lookup fallback, iOS multipart keep-alive, reconnect stability, and TCP bridge proxy (127.0.0.1:18404).');
  }
}

// 6f. Patch Metro's `MultipartResponse.js` (both root `metro` and `@expo/metro`'s nested copy)
// to emit a lightweight JSON progress heartbeat every 4s while bundling or serializing so
// iOS NSURLSession (60s read timeout) and Expo tunnel edge proxies never drop slow builds.
const metroMultipartResponsePaths = [
  path.join(nodeModulesDir, 'metro', 'src', 'Server', 'MultipartResponse.js'),
  path.join(nodeModulesDir, '@expo', 'metro', 'node_modules', 'metro', 'src', 'Server', 'MultipartResponse.js'),
];
for (const metroMultipartResponsePath of metroMultipartResponsePaths) {
  if (fs.existsSync(metroMultipartResponsePath)) {
    const mpSrc = fs.readFileSync(metroMultipartResponsePath, 'utf8');
    const origMpBody = `  constructor(res) {
    this.res = res;
    this.headers = {};
    res.writeHead(200, {
      "Content-Type": \`multipart/mixed; boundary="\${BOUNDARY}"\`,
    });
    res.write(
      "If you are seeing this, your client does not support multipart response",
    );
  }
  writeChunk(headers, data, isLast = false) {
    if (this.res.finished) {
      return;
    }
    this.res.write(\`\${CRLF}--\${BOUNDARY}\${CRLF}\`);
    if (headers) {
      this.res.write(MultipartResponse.serializeHeaders(headers) + CRLF + CRLF);
    }
    if (data != null) {
      this.res.write(data);
    }
    if (isLast) {
      this.res.write(\`\${CRLF}--\${BOUNDARY}--\${CRLF}\`);
    }
  }`;
    const patchedMpBody = `  // RTX5 multipart keep-alive
  constructor(res) {
    this.res = res;
    this.headers = {};
    this._ended = false;
    this._lastWriteAt = Date.now();
    this._lastProgress = '{"done":0,"total":1,"percent":0}';
    this._clearKeepAlive = () => {
      if (this._keepAliveTimer) {
        clearInterval(this._keepAliveTimer);
        this._keepAliveTimer = null;
      }
    };
    res.once("close", this._clearKeepAlive);
    res.once("finish", this._clearKeepAlive);
    res.writeHead(200, {
      "Content-Type": \`multipart/mixed; boundary="\${BOUNDARY}"\`,
    });
    res.write(
      "If you are seeing this, your client does not support multipart response",
    );
    this._keepAliveTimer = setInterval(() => {
      if (this._ended || this.res.finished || this.res.writableEnded || this.res.destroyed) {
        this._clearKeepAlive();
        return;
      }
      if (Date.now() - this._lastWriteAt >= 4000) {
        this.writeChunk({ "Content-Type": "application/json" }, this._lastProgress, false);
        if (this.res.socket != null && typeof this.res.socket.uncork === "function") {
          this.res.socket.uncork();
        }
      }
    }, 4000);
    if (typeof this._keepAliveTimer.unref === "function") {
      this._keepAliveTimer.unref();
    }
  }
  writeChunk(headers, data, isLast = false) {
    if (this.res.finished || this.res.writableEnded || this.res.destroyed) {
      this._clearKeepAlive();
      return;
    }
    this._lastWriteAt = Date.now();
    if (!isLast && headers && headers["Content-Type"] === "application/json" && typeof data === "string") {
      this._lastProgress = data;
    }
    if (isLast) {
      this._ended = true;
      this._clearKeepAlive();
    }
    this.res.write(\`\${CRLF}--\${BOUNDARY}\${CRLF}\`);
    if (headers) {
      this.res.write(MultipartResponse.serializeHeaders(headers) + CRLF + CRLF);
    }
    if (data != null) {
      this.res.write(data);
    }
    if (isLast) {
      this.res.write(\`\${CRLF}--\${BOUNDARY}--\${CRLF}\`);
    }
  }`;
    if (!mpSrc.includes('// RTX5 multipart keep-alive') && mpSrc.includes(origMpBody)) {
      fs.writeFileSync(metroMultipartResponsePath, mpSrc.replace(origMpBody, patchedMpBody));
      console.log(`[postinstall] Patched ${path.relative(projectRoot, metroMultipartResponsePath)} with 4s keep-alive heartbeats for iOS tunnel stability.`);
    }
  }
}

// Patch `@expo/cli`'s `AsyncWsTunnel.js` to fall back to the legacy tunnel endpoint if Expo account tunnel setup fails on port 8081.
const asyncWsTunnelJsPath = path.join(
  nodeModulesDir,
  '@expo',
  'cli',
  'build',
  'src',
  'start',
  'server',
  'AsyncWsTunnel.js',
);
if (fs.existsSync(asyncWsTunnelJsPath)) {
  const wsTunnelServerSrc = fs.readFileSync(asyncWsTunnelJsPath, 'utf8');
  const beforeStart = `        try {
            this.serverUrl = await _wstunnel().startAsync({
                ...await this.getTunnelOptionsAsync(),
                onStatusChange (status) {
                    if (status === 'disconnected') {
                        _log.error(_chalk().default.red('Tunnel connection has been closed. This is often related to intermittent connection problems with the tunnel service. Restart the dev server to try connecting again.') + _chalk().default.gray('\\nCheck the Expo status page for outages: https://status.expo.dev/'));
                    }
                }
            });
        } catch (error) {`;
  const afterStart = `        const onStatusChange = (status) => {
            if (status === 'disconnected') {
                _log.error(_chalk().default.red('Tunnel connection has been closed. This is often related to intermittent connection problems with the tunnel service. Restart the dev server to try connecting again.') + _chalk().default.gray('\\nCheck the Expo status page for outages: https://status.expo.dev/'));
            }
        };
        try {
            let tunnelOptions;
            try {
                tunnelOptions = await this.getTunnelOptionsAsync();
            } catch (optError) {
                if (this.options.useExpoAccount && this.port === 8081) {
                    tunnelOptions = getLegacyTunnelOptions(this.port);
                } else {
                    throw optError;
                }
            }
            try {
                this.serverUrl = await _wstunnel().startAsync({
                    ...tunnelOptions,
                    onStatusChange
                });
            } catch (primaryError) {
                if (this.options.useExpoAccount && this.port === 8081 && tunnelOptions.apiUrl) {
                    this.serverUrl = await _wstunnel().startAsync({
                        ...getLegacyTunnelOptions(this.port),
                        onStatusChange
                    });
                } else {
                    throw primaryError;
                }
            }
        } catch (error) {`;
  if (!wsTunnelServerSrc.includes('let tunnelOptions;') && wsTunnelServerSrc.includes(beforeStart)) {
    fs.writeFileSync(asyncWsTunnelJsPath, wsTunnelServerSrc.replace(beforeStart, afterStart));
    console.log('[postinstall] Patched @expo/cli AsyncWsTunnel fallback to legacy ws-tunnel.');
  }
}

// Patch `@expo/cli/build/src/utils/errors.js` so transient tunnel DNS/network blips and
// Node 24 undici WebStream double-close races log a warning instead of killing Metro.
const expoCliErrorsJsPath = path.join(
  nodeModulesDir,
  '@expo',
  'cli',
  'build',
  'src',
  'utils',
  'errors.js',
);
if (fs.existsSync(expoCliErrorsJsPath)) {
  const errorsSrc = fs.readFileSync(expoCliErrorsJsPath, 'utf8');
  const eol = errorsSrc.includes('\r\n') ? '\r\n' : '\n';
  const tunnelGuard = [
    `    if (error && typeof error === 'object' && ('code' in error) && ['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT'].includes(error.code) && typeof error.hostname === 'string' && (error.hostname.endsWith('.on.expo.app') || error.hostname.endsWith('.boltexpo.dev') || error.hostname.endsWith('.exp.direct'))) {`,
    `        (0, _log.warn)(\`[tunnel] Transient network error for \${error.hostname} (\${error.code}); keeping dev server alive.\`);`,
    `        return;`,
    `    }`,
  ].join(eol);
  const webStreamGuard = [
    `    if (error && typeof error === 'object' && ('code' in error) && error.code === 'ERR_INVALID_STATE' && typeof error.message === 'string' && /ReadableStream|Controller is already closed/i.test(error.message) && typeof error.stack === 'string' && /webstreams\\/readablestream|deps\\/undici/i.test(error.stack)) {`,
    `        (0, _log.warn)('[dev-server] Ignored transient Node WebStream close race (ERR_INVALID_STATE); keeping Metro alive.');`,
    `        return;`,
    `    }`,
  ].join(eol);
  const emfileComment = "    // Only enable special logging when running on macOS and are running into the `EMFILE` error";
  const beforeErrors = `function handleTooManyOpenFileErrors(error) {${eol}${emfileComment}`;
  const afterTunnelOnly = `function handleTooManyOpenFileErrors(error) {${eol}${tunnelGuard}${eol}${emfileComment}`;
  const afterBothErrors = `function handleTooManyOpenFileErrors(error) {${eol}${tunnelGuard}${eol}${webStreamGuard}${eol}${emfileComment}`;

  if (!errorsSrc.includes('.on.expo.app') && errorsSrc.includes(beforeErrors)) {
    fs.writeFileSync(expoCliErrorsJsPath, errorsSrc.replace(beforeErrors, afterBothErrors));
    console.log('[postinstall] Patched @expo/cli uncaughtException handler for transient tunnel DNS & Node WebStream errors.');
  } else if (errorsSrc.includes('.on.expo.app') && !errorsSrc.includes('ERR_INVALID_STATE') && errorsSrc.includes(afterTunnelOnly)) {
    fs.writeFileSync(expoCliErrorsJsPath, errorsSrc.replace(afterTunnelOnly, afterBothErrors));
    console.log('[postinstall] Patched @expo/cli uncaughtException handler for transient Node WebStream close races (ERR_INVALID_STATE).');
  }
}

// ---------------------------------------------------------------------------
// PATCH 7: Clean process exit for `expo export:embed` (Android Gradle builds)
// Awaits dev-server shutdown and exits with code 0 after bundling so Gradle
// release tasks never hang waiting on lingering background handles.
// ---------------------------------------------------------------------------
// 7. Ensure `expo export:embed` awaits devServerManager.stopAsync() and exits cleanly in Gradle Exec tasks.
const exportEmbedAsyncPath = path.join(
  nodeModulesDir,
  '@expo',
  'cli',
  'build',
  'src',
  'export',
  'embed',
  'exportEmbedAsync.js',
);
if (fs.existsSync(exportEmbedAsyncPath)) {
  let embedSource = fs.readFileSync(exportEmbedAsyncPath, 'utf8');
  const nextEmbedSource = embedSource
    .replace(
      '    } finally{\n        devServerManager.stopAsync();\n    }',
      '    } finally{\n        await devServerManager.stopAsync();\n    }',
    )
    .replace(
      '    await exportEmbedInternalAsync(projectRoot, options);\n    // Ensure the process closes after bundling\n    (0, _exit.ensureProcessExitsAfterDelay)();',
      '    await exportEmbedInternalAsync(projectRoot, options);\n    // Ensure the process closes after bundling\n    await new Promise((resolve) => setTimeout(resolve, 250));\n    process.exit(0);',
    );
  if (nextEmbedSource !== embedSource) {
    fs.writeFileSync(exportEmbedAsyncPath, nextEmbedSource);
    console.log('[postinstall] Patched @expo/cli exportEmbedAsync clean process exit for Gradle.');
  }
}

// ---------------------------------------------------------------------------
// PATCH 8: `@expo/cli` `ManifestMiddleware.js` single-bundle configuration
// Preserves relative manifest URLs when requested and sets `lazy: false` to stop
// Expo from splitting every dynamic import into redundant network bundles.
// ---------------------------------------------------------------------------
// 8. Ensure @expo/cli ManifestMiddleware keeps relative manifest URLs when requested and disables
// Metro lazy split-bundle storms (which otherwise re-bundle 1,000–2,500 duplicate modules per dynamic import).
const manifestMiddlewarePath = path.join(
  nodeModulesDir,
  '@expo',
  'cli',
  'build',
  'src',
  'start',
  'server',
  'middleware',
  'ManifestMiddleware.js',
);
if (fs.existsSync(manifestMiddlewarePath)) {
  const manifestSrc = fs.readFileSync(manifestMiddlewarePath, 'utf8');
  const nextManifestSrc = manifestSrc
    .replace(
      'await this.mutateManifestWithAssetsAsync(projectConfig.exp, absoluteBundleUrl, false);',
      'await this.mutateManifestWithAssetsAsync(projectConfig.exp, absoluteBundleUrl, !!shouldUseRelativeManifestUrls);',
    )
    .replace(/lazy:\s*!_env\.env\.EXPO_NO_METRO_LAZY/g, 'lazy: false');
  if (nextManifestSrc !== manifestSrc) {
    fs.writeFileSync(manifestMiddlewarePath, nextManifestSrc);
    console.log('[postinstall] Configured @expo/cli ManifestMiddleware single-bundle mode.');
  }
}

// ---------------------------------------------------------------------------
// PATCH 9: Immediate Frame-0 `X5StartupSplash`, Metro TCP bridge proxy, and
// Expo Router runtime stability fixes (`renderRootComponent`, `MetroBundlerDevServer`,
// `entry-classic`, `ExpoRoot`, `Redirect`, and `router-store` stub).
// ---------------------------------------------------------------------------
// 9. Patch expo-router renderRootComponent and entry-classic.js so entry.bundle renders
// X5StartupSplash on Frame 0 (hiding the native white splash immediately) and defers
// qualified-entry evaluation to the next tick so only a single X5 splash appears.
const renderRootComponentPath = path.join(
  nodeModulesDir,
  'expo-router',
  'build',
  'renderRootComponent.js',
);
if (fs.existsSync(renderRootComponentPath)) {
  const renderRootSrc = fs.readFileSync(renderRootComponentPath, 'utf8');
  const nextRenderRootSrc = renderRootSrc.replace(
    '        setTimeout(()=>{\n            _splash._internal_preventAutoHideAsync?.();\n        });\n        _react().startTransition(()=>{\n            (0, _expo().registerRootComponent)(Component);\n        });',
    '        _splash.hideAsync?.();\n        (0, _expo().registerRootComponent)(Component);',
  );
  if (nextRenderRootSrc !== renderRootSrc) {
    fs.writeFileSync(renderRootComponentPath, nextRenderRootSrc);
    console.log('[postinstall] Patched expo-router renderRootComponent for immediate X5StartupSplash handoff.');
  }
}

// 9b. Inject an HTTP + WebSocket reverse proxy into Metro (`MetroBundlerDevServer.js`)
// forwarding broker/bridge paths (`/api/`, `/ws`, `/health`, `/brand/`, `/history`, `/fix-ws`, `/__rtx5_*`)
// to the host TCP bridge on `127.0.0.1:18404` so iOS/LAN/Tunnel Expo Go clients work seamlessly.
const metroDevServerPath = path.join(
  nodeModulesDir,
  '@expo',
  'cli',
  'build',
  'src',
  'start',
  'server',
  'metro',
  'MetroBundlerDevServer.js',
);
if (fs.existsSync(metroDevServerPath)) {
  const metroDevServerSrc = fs.readFileSync(metroDevServerPath, 'utf8');
  const beforePrependManifest = '            (0, _mutations.prependMiddleware)(middleware, manifestMiddleware.getHandler());';
  const prevAfterPrependManifest = `            (0, _mutations.prependMiddleware)(middleware, manifestMiddleware.getHandler());
            const rtx5BridgePathRe = /^\\/(?:api\\/|ws(?:\\/|$)|health(?:\\/|$)|readiness(?:\\/|$)|livez(?:\\/|$)|readyz(?:\\/|$)|brand\\/|history(?:\\/|$)|fix-ws(?:\\/|$))/;
            (0, _mutations.prependMiddleware)(middleware, (req, res, next) => {
              const reqUrl = String(req.url || '');
              const pathname = reqUrl.split('?')[0];
              if (!rtx5BridgePathRe.test(pathname)) return next();
              const httpMod = require('node:http');
              const proxyReq = httpMod.request({
                hostname: '127.0.0.1',
                port: 18404,
                path: reqUrl,
                method: req.method,
                headers: { ...req.headers, host: '127.0.0.1:18404' },
              }, (proxyRes) => {
                res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
                proxyRes.pipe(res);
              });
              proxyReq.on('error', () => {
                if (!res.headersSent) {
                  res.writeHead(502, { 'Content-Type': 'application/json' });
                }
                res.end(JSON.stringify({ error: 'Local TCP bridge (127.0.0.1:18404) unavailable' }));
              });
              req.pipe(proxyReq);
            });
            server.on('upgrade', (req, socket, head) => {
              const reqUrl = String(req.url || '');
              const pathname = reqUrl.split('?')[0];
              if (!rtx5BridgePathRe.test(pathname)) return;
              const netMod = require('node:net');
              const upstream = netMod.connect(18404, '127.0.0.1', () => {
                const lines = [\`\${req.method || 'GET'} \${reqUrl} HTTP/\${req.httpVersion || '1.1'}\`];
                const rawHeaders = req.rawHeaders || [];
                for (let i = 0; i < rawHeaders.length; i += 2) {
                  const k = rawHeaders[i];
                  const v = rawHeaders[i + 1];
                  if (String(k).toLowerCase() === 'host') {
                    lines.push('Host: 127.0.0.1:18404');
                  } else {
                    lines.push(\`\${k}: \${v}\`);
                  }
                }
                lines.push('', '');
                upstream.write(lines.join('\\r\\n'));
                if (head && head.length) upstream.write(head);
                socket.pipe(upstream).pipe(socket);
              });
              upstream.on('error', () => {
                try { socket.destroy(); } catch {}
              });
              socket.on('error', () => {
                try { upstream.destroy(); } catch {}
              });
            });`;
  const afterPrependManifest = `            (0, _mutations.prependMiddleware)(middleware, manifestMiddleware.getHandler());
            const rtx5BridgePathRe = /^\\/(?:api\\/|ws(?:\\/|$)|health(?:\\/|$)|readiness(?:\\/|$)|livez(?:\\/|$)|readyz(?:\\/|$)|brand\\/|history(?:\\/|$)|fix-ws(?:\\/|$)|__rtx5_[a-z0-9_]+(?:\\/|$))/;
            (0, _mutations.prependMiddleware)(middleware, (req, res, next) => {
              const reqUrl = String(req.url || '');
              const pathname = reqUrl.split('?')[0];
              if (!rtx5BridgePathRe.test(pathname)) return next();
              const httpMod = require('node:http');
              const proxyReq = httpMod.request({
                hostname: '127.0.0.1',
                port: 18404,
                path: reqUrl,
                method: req.method,
                headers: { ...req.headers, host: '127.0.0.1:18404' },
              }, (proxyRes) => {
                res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
                proxyRes.pipe(res);
              });
              proxyReq.on('error', () => {
                if (!res.headersSent) {
                  res.writeHead(502, { 'Content-Type': 'application/json' });
                }
                res.end(JSON.stringify({ error: 'Local TCP bridge (127.0.0.1:18404) unavailable' }));
              });
              req.pipe(proxyReq);
            });
            server.on('upgrade', (req, socket, head) => {
              const reqUrl = String(req.url || '');
              const pathname = reqUrl.split('?')[0];
              if (!rtx5BridgePathRe.test(pathname)) return;
              const isLocalBridgeBinaryWs = pathname.startsWith('/__rtx5_');
              const netMod = require('node:net');
              const upstream = netMod.connect(18404, '127.0.0.1', () => {
                const lines = [\`\${req.method || 'GET'} \${reqUrl} HTTP/\${req.httpVersion || '1.1'}\`];
                const rawHeaders = req.rawHeaders || [];
                for (let i = 0; i < rawHeaders.length; i += 2) {
                  const k = rawHeaders[i];
                  const v = rawHeaders[i + 1];
                  const lowerK = String(k).toLowerCase();
                  if (lowerK === 'host') {
                    lines.push('Host: 127.0.0.1:18404');
                  } else if (isLocalBridgeBinaryWs && lowerK === 'origin') {
                    lines.push('Origin: http://127.0.0.1:18404');
                  } else {
                    lines.push(\`\${k}: \${v}\`);
                  }
                }
                lines.push('', '');
                upstream.write(lines.join('\\r\\n'));
                if (head && head.length) upstream.write(head);
                socket.pipe(upstream).pipe(socket);
              });
              upstream.on('error', () => {
                try { socket.destroy(); } catch {}
              });
              socket.on('error', () => {
                try { upstream.destroy(); } catch {}
              });
            });`;
  if (!metroDevServerSrc.includes('isLocalBridgeBinaryWs')) {
    if (metroDevServerSrc.includes(prevAfterPrependManifest)) {
      fs.writeFileSync(metroDevServerPath, metroDevServerSrc.replace(prevAfterPrependManifest, afterPrependManifest));
      console.log('[postinstall] Upgraded MetroBundlerDevServer.js HTTP/WS proxy for /__rtx5_* binary lanes & iOS Origin rewrite.');
    } else if (metroDevServerSrc.includes(beforePrependManifest)) {
      fs.writeFileSync(metroDevServerPath, metroDevServerSrc.replace(beforePrependManifest, afterPrependManifest));
      console.log('[postinstall] Patched MetroBundlerDevServer.js with HTTP/WS proxy to 127.0.0.1:18404 for iOS/LAN/Tunnel.');
    }
  }
}

// 9c. Replace `expo-router/entry-classic.js` with our Frame-0 bootstrap entry that:
//   - Initializes Expo's WinterCG runtime (`import 'expo'`) BEFORE wrapping `globalThis.fetch`
//     so `expo/winter/runtime.native.js` never overwrites our Expo Go bridge proxy on iOS
//   - Rewrites `127.0.0.1:18404` & `127.0.0.1:18414` HTTP/WS URLs to Metro's LAN/tunnel host in Expo Go ONLY
//     (never hijacking standalone native iOS/Android builds that run the embedded Go bridge on 127.0.0.1:18404)
//   - Immediately hides the native white splash and renders `X5StartupSplash` on Frame 0
//   - Starts `startStartupWarmup()` before loading `qualified-entry` on the next tick
const entryClassicPath = path.join(nodeModulesDir, 'expo-router', 'entry-classic.js');
if (fs.existsSync(entryClassicPath)) {
  const entryClassicSrc = `// \`@expo/metro-runtime\` MUST be the first import to ensure Fast Refresh works
// on web.
import '@expo/metro-runtime';
// Import \`expo\` BEFORE installing the Expo Go dev bridge proxy so
// \`expo/winter/runtime.native.js\` installs its lazy \`globalThis.fetch\` getter
// first and cannot overwrite our wrapped \`fetch\` when \`renderRootComponent\` runs.
import 'expo';
import React, { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { NativeModules, StyleSheet, TurboModuleRegistry, View } from 'react-native';
import Constants from 'expo-constants';
import * as SplashScreen from 'expo-splash-screen';
import { renderRootComponent } from 'expo-router/build/renderRootComponent';
import { X5StartupSplash } from '../../src/components/X5StartupSplash';
import {
  activateOtaSafeRecovery,
  beginOtaBootWatch,
  getOtaRecoverySnapshot,
  installOtaFatalErrorInterceptor,
  reportBootstrapCrashToSentry,
  setOtaRecoveryHostMounted,
  subscribeOtaRecovery,
  waitForOtaBootWatch,
} from '../../src/utils/otaCrashRecovery';
import { OtaSafeRecoveryScreen } from '../../src/ui/components/OtaSafeRecoveryScreen';

let activeDevBridgeRewriteHttp = null;

function wrapGlobalFetchForDevBridge() {
  if (typeof activeDevBridgeRewriteHttp !== 'function') return;
  if (typeof globalThis.fetch !== 'function') return;
  if (globalThis.fetch.__rtx5DevProxyWrapped) return;
  const origFetch = globalThis.fetch;
  const rewriteHttp = activeDevBridgeRewriteHttp;
  const wrappedFetch = function (input, init) {
    if (typeof input === 'string') {
      return origFetch.call(this, rewriteHttp(input), init);
    }
    if (input && typeof input === 'object') {
      if (typeof input.url === 'string') {
        const nextUrl = rewriteHttp(input.url);
        if (nextUrl !== input.url) {
          try {
            if (typeof Request === 'function' && input instanceof Request) {
              return origFetch.call(this, new Request(nextUrl, input), init);
            }
          } catch {}
          return origFetch.call(this, nextUrl, init);
        }
      } else if (typeof input.href === 'string') {
        const nextHref = rewriteHttp(input.href);
        if (nextHref !== input.href) {
          return origFetch.call(this, nextHref, init);
        }
      }
    }
    return origFetch.call(this, input, init);
  };
  wrappedFetch.__rtx5DevProxyWrapped = true;
  globalThis.fetch = wrappedFetch;
}

function installRtx5DevBridgeProxy() {
  if (globalThis.__rtx5DevBridgeProxyInstalled) {
    wrapGlobalFetchForDevBridge();
    return;
  }
  globalThis.__rtx5DevBridgeProxyInstalled = true;
  try {
    // Only proxy through Metro/tunnel in Expo Go, where the custom native Go
    // TCP bridge (librtx5tcp.a / librtx5tcp.so) cannot be embedded. Standalone
    // iOS/Android builds and Dev Clients run the native bridge on 127.0.0.1:18404.
    const isExpoGoClient =
      (Constants && Constants.appOwnership === 'expo') ||
      (Constants && Constants.executionEnvironment === 'storeClient');

    if (!isExpoGoClient) return;

    const candidates = [];
    try {
      const turboSc =
        TurboModuleRegistry && typeof TurboModuleRegistry.get === 'function'
          ? TurboModuleRegistry.get('SourceCode')
          : null;
      const sc = turboSc || (NativeModules && NativeModules.SourceCode);
      const scriptURL =
        (sc && typeof sc.getConstants === 'function' && sc.getConstants() && sc.getConstants().scriptURL) ||
        (sc && sc.scriptURL);
      if (typeof scriptURL === 'string' && /^https?:\\/\\//i.test(scriptURL)) {
        candidates.push(scriptURL);
      }
    } catch {}
    try {
      const expUrl = Constants && Constants.experienceUrl;
      if (typeof expUrl === 'string' && expUrl.trim()) {
        candidates.push(expUrl.replace(/^exp:\\/\\//i, 'http://').replace(/^exps:\\/\\//i, 'https://'));
      }
    } catch {}
    try {
      const hostUris = [
        Constants && Constants.expoGoConfig && Constants.expoGoConfig.debuggerHost,
        Constants && Constants.expoConfig && Constants.expoConfig.hostUri,
        Constants && Constants.manifest2 && Constants.manifest2.extra && Constants.manifest2.extra.expoClient && Constants.manifest2.extra.expoClient.hostUri,
        Constants && Constants.manifest2 && Constants.manifest2.extra && Constants.manifest2.extra.expoGo && Constants.manifest2.extra.expoGo.debuggerHost,
      ];
      for (const rawHostUri of hostUris) {
        if (typeof rawHostUri === 'string' && rawHostUri.trim()) {
          const h = rawHostUri.trim();
          if (/^https?:\\/\\//i.test(h)) {
            candidates.push(h);
          } else {
            const isTunnel = /\\.(?:on\\.expo\\.app|boltexpo\\.dev|exp\\.direct)(?::\\d+)?(?:\\/|$)/i.test(h);
            candidates.push(\`\${isTunnel ? 'https' : 'http'}://\${h}\`);
          }
        }
      }
    } catch {}

    let proxyHttpOrigin = null;
    let proxyWsOrigin = null;
    let loopbackHttpOrigin = null;
    let loopbackWsOrigin = null;
    for (const raw of candidates) {
      try {
        const u = new URL(raw);
        const host = u.hostname.toLowerCase();
        if (host && host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
          const isTunnel = /\\.(?:on\\.expo\\.app|boltexpo\\.dev|exp\\.direct)$/i.test(host);
          const httpProto = isTunnel ? 'https:' : u.protocol;
          const wsProto = httpProto === 'https:' ? 'wss:' : 'ws:';
          proxyHttpOrigin = \`\${httpProto}//\${u.host}\`;
          proxyWsOrigin = \`\${wsProto}//\${u.host}\`;
          break;
        }
        if (
          !loopbackHttpOrigin &&
          (host === '127.0.0.1' || host === 'localhost') &&
          u.port &&
          u.port !== '18404' &&
          u.port !== '18414'
        ) {
          const wsProto = u.protocol === 'https:' ? 'wss:' : 'ws:';
          loopbackHttpOrigin = \`\${u.protocol}//\${u.host}\`;
          loopbackWsOrigin = \`\${wsProto}//\${u.host}\`;
        }
      } catch {
        const m = String(raw).match(/^(https?):\\/\\/([^\\/?#]+)/i);
        if (m) {
          const proto = \`\${m[1].toLowerCase()}:\`;
          const hostPort = m[2];
          const hostOnly = hostPort.replace(/:\\d+$/, '').toLowerCase();
          if (hostOnly && hostOnly !== '127.0.0.1' && hostOnly !== 'localhost' && hostOnly !== '::1') {
            const isTunnel = /\\.(?:on\\.expo\\.app|boltexpo\\.dev|exp\\.direct)$/i.test(hostOnly);
            const httpProto = isTunnel ? 'https:' : proto;
            const wsProto = httpProto === 'https:' ? 'wss:' : 'ws:';
            proxyHttpOrigin = \`\${httpProto}//\${hostPort}\`;
            proxyWsOrigin = \`\${wsProto}//\${hostPort}\`;
            break;
          }
          const portMatch = hostPort.match(/:(\\d+)$/);
          if (
            !loopbackHttpOrigin &&
            (hostOnly === '127.0.0.1' || hostOnly === 'localhost') &&
            portMatch &&
            portMatch[1] !== '18404' &&
            portMatch[1] !== '18414'
          ) {
            const wsProto = proto === 'https:' ? 'wss:' : 'ws:';
            loopbackHttpOrigin = \`\${proto}//\${hostPort}\`;
            loopbackWsOrigin = \`\${wsProto}//\${hostPort}\`;
          }
        }
      }
    }

    // In Expo Go --localhost (Android USB via adb reverse & iOS Simulator), route
    // 127.0.0.1:18404/18414 traffic through Metro's built-in host TCP bridge proxy
    // (127.0.0.1:<metroPort>) so quotes and account calls work reliably even if no
    // standalone on-device bridge process is running.
    if (!proxyHttpOrigin && loopbackHttpOrigin && loopbackWsOrigin) {
      proxyHttpOrigin = loopbackHttpOrigin;
      proxyWsOrigin = loopbackWsOrigin;
    }

    if (!proxyHttpOrigin || !proxyWsOrigin) return;

    const rewriteHttp = (url) => {
      if (typeof url !== 'string') return url;
      return url.replace(/^https?:\\/\\/(?:127\\.0\\.0\\.1|localhost):(?:18404|18414)(?=\\/|$)/i, proxyHttpOrigin);
    };
    const rewriteWs = (url) => {
      if (typeof url === 'string') {
        return url.replace(/^wss?:\\/\\/(?:127\\.0\\.0\\.1|localhost):(?:18404|18414)(?=\\/|$)/i, proxyWsOrigin);
      }
      if (url && typeof url === 'object' && typeof url.href === 'string') {
        const nextHref = url.href.replace(/^wss?:\\/\\/(?:127\\.0\\.0\\.1|localhost):(?:18404|18414)(?=\\/|$)/i, proxyWsOrigin);
        return nextHref !== url.href ? nextHref : url;
      }
      return url;
    };

    activeDevBridgeRewriteHttp = rewriteHttp;
    globalThis.__rtx5RewriteBridgeHttpUrl = rewriteHttp;

    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype && typeof XMLHttpRequest.prototype.open === 'function') {
      const origOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        return origOpen.call(this, method, rewriteHttp(url), ...rest);
      };
    }

    wrapGlobalFetchForDevBridge();

    if (typeof globalThis.WebSocket === 'function') {
      const OrigWS = globalThis.WebSocket;
      const PatchedWS = function (url, protocols, options) {
        const nextUrl = rewriteWs(url);
        if (arguments.length === 1) return new OrigWS(nextUrl);
        if (arguments.length === 2) return new OrigWS(nextUrl, protocols);
        return new OrigWS(nextUrl, protocols, options);
      };
      PatchedWS.prototype = OrigWS.prototype;
      Object.assign(PatchedWS, OrigWS);
      PatchedWS.CONNECTING = OrigWS.CONNECTING ?? 0;
      PatchedWS.OPEN = OrigWS.OPEN ?? 1;
      PatchedWS.CLOSING = OrigWS.CLOSING ?? 2;
      PatchedWS.CLOSED = OrigWS.CLOSED ?? 3;
      globalThis.WebSocket = PatchedWS;
    }
  } catch {}
}

function installBridgelessRctEventEmitterCompat() {
  if (globalThis.__rtx5RctEventEmitterCompatInstalled) return;
  if (globalThis.RN$Bridgeless !== true || typeof globalThis.RN$registerCallableModule !== 'function') return;
  try {
    const noopEmitter = { receiveEvent() {}, receiveTouches() {} };
    globalThis.RN$registerCallableModule('RCTEventEmitter', () => noopEmitter);
    globalThis.__rtx5RctEventEmitterCompatInstalled = true;
  } catch {}
}

installRtx5DevBridgeProxy();
installBridgelessRctEventEmitterCompat();
try {
  installOtaFatalErrorInterceptor();
  void beginOtaBootWatch();
} catch {}
// Dispatch read-only AsyncStorage (userPreferences), SecureStore (manifest +
// credentials), and local Go bridge status onto native threads right alongside
// beginOtaBootWatch() so all 4 overlap with Frame-0 splash paint & watchdog I/O.
try {
  require('../../src/utils/startupIoPrewarm').prewarmStartupIo();
} catch {}

try {
  SplashScreen.hide();
} catch {}

const DeferredAppHost = memo(function DeferredAppHost() {
  const [AppComp, setAppComp] = useState(null);

  useEffect(() => {
    let cancelled = false;
    // useEffect fires right after React commits the Frame-0 X5StartupSplash;
    // await the already-in-flight boot watchdog immediately without an extra setTimeout tick.
    void (async () => {
      try {
        const decision = await waitForOtaBootWatch();
        if (cancelled || decision === 'recover') {
          return;
        }
      } catch {}
      if (cancelled) return;
      // Re-verify the Expo Go fetch proxy right before startup warmup in case
      // any polyfill replaced globalThis.fetch lazily during bootstrap.
      wrapGlobalFetchForDevBridge();
      // Start the reads the first screen waits on BEFORE evaluating the app.
      // Evaluating the route tree blocks this thread far longer than they
      // take, so they complete underneath it instead of after it.
      try {
        require('../../src/services/startupWarmup').startStartupWarmup();
      } catch (error) {
        // Never block the launch on an optional head start.
        console.warn('[Startup] warmup skipped', String(error && error.message));
      }
      // Ensure read-only startup I/O prewarm has run (idempotent no-op when
      // already started alongside beginOtaBootWatch() at module bootstrap).
      try {
        require('../../src/utils/startupIoPrewarm').prewarmStartupIo();
      } catch {}
      try {
        const mod = require('expo-router/build/qualified-entry');
        if (!cancelled) {
          setAppComp(() => mod.App);
        }
      } catch (error) {
        try {
          reportBootstrapCrashToSentry('module-load-error', error);
        } catch {}
        activateOtaSafeRecovery('module-load-error', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return AppComp ? React.createElement(AppComp) : null;
});

function StartupSplashOverlay() {
  const [splashVisible, setSplashVisible] = useState(true);

  useEffect(() => {
    try {
      SplashScreen.hide();
    } catch {}
    globalThis.__rtx5BootstrapSplashActive = true;
    // The app calls this once its first screen has painted. There is no
    // minimum display time: the logo covers real startup work only.
    globalThis.__rtx5NotifyAppReady = () => {
      setSplashVisible(false);
    };
    return () => {
      globalThis.__rtx5BootstrapSplashActive = false;
    };
  }, []);

  if (!splashVisible) {
    return null;
  }

  return React.createElement(
    View,
    { style: styles.overlay, pointerEvents: 'auto' },
    React.createElement(X5StartupSplash, {
      // Steady logo: reveal once and hold. Match the #0a0c10 native splash
      // surface so dark-mode launches never flash a bright light-mode frame.
      singleSplash: true,
      theme: 'dark',
      onLayout: () => {
        try {
          SplashScreen.hide();
        } catch {}
      },
    }),
  );
}

function BootstrapApp() {
  const recovery = useSyncExternalStore(
    subscribeOtaRecovery,
    getOtaRecoverySnapshot,
    getOtaRecoverySnapshot,
  );

  useEffect(() => {
    setOtaRecoveryHostMounted(true);
    return () => {
      setOtaRecoveryHostMounted(false);
    };
  }, []);

  if (recovery.active) {
    return React.createElement(
      View,
      { style: styles.root },
      React.createElement(OtaSafeRecoveryScreen),
    );
  }

  return React.createElement(
    View,
    { style: styles.root },
    React.createElement(DeferredAppHost, { key: 'rtx5-app-host-' + recovery.retryNonce }),
    React.createElement(StartupSplashOverlay, { key: 'rtx5-splash-' + recovery.retryNonce }),
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0a0c10',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 99999,
  },
});

renderRootComponent(BootstrapApp);
wrapGlobalFetchForDevBridge();
`;
  const currentEntryClassic = fs.readFileSync(entryClassicPath, 'utf8');
  if (currentEntryClassic !== entryClassicSrc) {
    fs.writeFileSync(entryClassicPath, entryClassicSrc);
    console.log('[postinstall] Patched expo-router/entry-classic.js for Frame-0 X5StartupSplash and deferred qualified-entry.');
  }
}

// 9d. Hoist `DEFAULT_LINKING_OPTIONS = {}` in `ExpoRoot.js` so `ContextNavigator` gets a stable object reference across renders.
const expoRootPath = path.join(nodeModulesDir, 'expo-router', 'build', 'ExpoRoot.js');
if (fs.existsSync(expoRootPath)) {
  const expoRootSrc = fs.readFileSync(expoRootPath, 'utf8');
  const nextExpoRootSrc = expoRootSrc.replace(
    'function ContextNavigator({ context, location: initialLocation = initialUrl, wrapper: WrapperComponent = _react().Fragment, linking = {} }) {',
    'const DEFAULT_LINKING_OPTIONS = {};\nfunction ContextNavigator({ context, location: initialLocation = initialUrl, wrapper: WrapperComponent = _react().Fragment, linking = DEFAULT_LINKING_OPTIONS }) {',
  );
  if (nextExpoRootSrc !== expoRootSrc) {
    fs.writeFileSync(expoRootPath, nextExpoRootSrc);
    console.log('[postinstall] Patched expo-router/build/ExpoRoot.js to stabilize default linking options.');
  }
}

// 9e. Guard `<Redirect>` in `expo-router/build/link/Redirect.js` with a ref + memoized callback so it dispatches replace only once.
const expoRedirectPath = path.join(nodeModulesDir, 'expo-router', 'build', 'link', 'Redirect.js');
if (fs.existsSync(expoRedirectPath)) {
  const redirectSrc = fs.readFileSync(expoRedirectPath, 'utf8');
  const nextRedirectSrc = redirectSrc.replace(
    `function Redirect({ href, relativeToDirectory, withAnchor }) {
    const router = (0, _useRouter.useRouter)();
    const isPreview = (0, _PreviewRouteContext.useIsPreview)();
    (0, _useFocusEffect.useFocusEffect)(()=>{
        if (!isPreview) {
            try {
                router.replace(href, {
                    relativeToDirectory,
                    withAnchor
                });
            } catch (error) {
                console.error(error);
            }
        }
    });
    return null;
}`,
    `const _react = require("react");
function Redirect({ href, relativeToDirectory, withAnchor }) {
    const router = (0, _useRouter.useRouter)();
    const isPreview = (0, _PreviewRouteContext.useIsPreview)();
    const didRedirectRef = _react.useRef(false);
    (0, _useFocusEffect.useFocusEffect)(_react.useCallback(()=>{
        if (!isPreview && !didRedirectRef.current) {
            didRedirectRef.current = true;
            try {
                router.replace(href, {
                    relativeToDirectory,
                    withAnchor
                });
            } catch (error) {
                console.error(error);
            }
        }
    }, [href, isPreview, relativeToDirectory, router, withAnchor]));
    return null;
}`,
  );
  if (nextRedirectSrc !== redirectSrc) {
    fs.writeFileSync(expoRedirectPath, nextRedirectSrc);
    console.log('[postinstall] Patched expo-router/build/link/Redirect.js to prevent duplicate replace dispatches.');
  }
}

// 9f. Create a lightweight `router-store.js` stub if missing so older modules probing it do not throw module-not-found errors.
const routerStoreStubPath = path.join(
  nodeModulesDir,
  'expo-router',
  'build',
  'global-state',
  'router-store.js',
);
if (
  fs.existsSync(path.dirname(routerStoreStubPath)) &&
  !fs.existsSync(routerStoreStubPath)
) {
  fs.writeFileSync(routerStoreStubPath, '"use strict";\nmodule.exports = { store: null };\n');
}

// ---------------------------------------------------------------------------
// PATCH 10: Force single-bundle mode (`lazy: false`) across Metro & Expo
// Expo Go on Android appends `lazy=true` to bundle URLs, which causes split
// bundles that re-download thousands of duplicate modules over slow tunnels.
// These four patches disable lazy splitting in the URL parser, CLI options,
// JS serializer, and runtime async-require helper.
// ---------------------------------------------------------------------------
// 10. Prevent @expo/metro-config serializer, metro URL option parser, and expo asyncRequireModule
// from enabling lazy split-bundle storms when Expo Go appends lazy=true on Android.
const metroParseBundleOptionsPaths = [
  path.join(
    nodeModulesDir,
    'metro',
    'src',
    'lib',
    'parseBundleOptionsFromBundleRequestUrl.js',
  ),
  path.join(
    nodeModulesDir,
    '@expo',
    'metro',
    'node_modules',
    'metro',
    'src',
    'lib',
    'parseBundleOptionsFromBundleRequestUrl.js',
  ),
];
for (const metroParseBundleOptionsPath of metroParseBundleOptionsPaths) {
  if (fs.existsSync(metroParseBundleOptionsPath)) {
    const parseSrc = fs.readFileSync(metroParseBundleOptionsPath, 'utf8');
    const nextParseSrc = parseSrc.replace(
      'lazy: getBoolQueryParam(searchParams, "lazy", false),',
      'lazy: false,',
    );
    if (nextParseSrc !== parseSrc) {
      fs.writeFileSync(metroParseBundleOptionsPath, nextParseSrc);
      console.log(`[postinstall] Patched ${path.relative(nodeModulesDir, metroParseBundleOptionsPath)} to force lazy: false.`);
    }
  }
}

// 10b. Force `lazy: false` in `@expo/cli`'s Metro middleware URL option parser (`metroOptions.js`).
const expoMetroOptionsPath = path.join(
  nodeModulesDir,
  '@expo',
  'cli',
  'build',
  'src',
  'start',
  'server',
  'middleware',
  'metroOptions.js',
);
if (fs.existsSync(expoMetroOptionsPath)) {
  const metroOptsSrc = fs.readFileSync(expoMetroOptionsPath, 'utf8');
  const nextMetroOptsSrc = metroOptsSrc.replace(
    "lazy: isTruthy(getStringParam('lazy') ?? 'false'),",
    'lazy: false,',
  );
  if (nextMetroOptsSrc !== metroOptsSrc) {
    fs.writeFileSync(expoMetroOptionsPath, nextMetroOptsSrc);
    console.log('[postinstall] Patched @expo/cli metroOptions.js to force lazy: false.');
  }
}

// 10c. Patch `@expo/metro-config`'s JS serializer (`serializer/fork/js.js`) to only emit async split paths for web workers.
const expoSerializerJsPath = path.join(
  nodeModulesDir,
  '@expo',
  'metro-config',
  'build',
  'serializer',
  'fork',
  'js.js',
);
if (fs.existsSync(expoSerializerJsPath)) {
  const serializerSrc = fs.readFileSync(expoSerializerJsPath, 'utf8');
  const nextSerializerSrc = serializerSrc
    .replace(
      `            } else if (options.includeAsyncPaths) {
                if (options.sourceUrl) {
                    hasPaths = true;
                    // TODO: Only include path if the target is not in the bundle
                    // Construct a server-relative URL for the split bundle, propagating
                    // most parameters from the main bundle's URL.
                    const { searchParams } = new URL(_jscsafeurl().default.toNormalUrl(options.sourceUrl));`,
      `            } else if (options.includeAsyncPaths) {
                const { searchParams } = options.sourceUrl
                    ? new URL(_jscsafeurl().default.toNormalUrl(options.sourceUrl))
                    : { searchParams: new URLSearchParams() };
                if (options.sourceUrl && dependency.data.data.asyncType === 'worker') {
                    hasPaths = true;`,
    )
    .replace(
      "if (options.sourceUrl && (dependency.data.data.asyncType === 'worker' || searchParams.get('lazy') === 'true')) {",
      "if (options.sourceUrl && dependency.data.data.asyncType === 'worker') {",
    );
  if (nextSerializerSrc !== serializerSrc) {
    fs.writeFileSync(expoSerializerJsPath, nextSerializerSrc);
    console.log('[postinstall] Patched @expo/metro-config serializer/fork/js.js to skip split bundle paths when lazy=false.');
  }
}

// 10d. Patch `expo/build/async-require/asyncRequireModule.js` to short-circuit if a module is already inside the main bundle.
const asyncRequireModulePath = path.join(
  nodeModulesDir,
  'expo',
  'build',
  'async-require',
  'asyncRequireModule.js',
);
if (fs.existsSync(asyncRequireModulePath)) {
  const asyncReqSrc = fs.readFileSync(asyncRequireModulePath, 'utf8');
  const targetFn = `function maybeLoadBundle(moduleID, paths) {
    const loadBundle = globalThis[\`\${__METRO_GLOBAL_PREFIX__ ?? ''}__loadBundleAsync\`];`;
  const replacementFn = `function maybeLoadBundle(moduleID, paths) {
    const metroReq = typeof __r === 'function' ? __r : typeof require === 'function' ? require : null;
    const modules = metroReq && typeof metroReq.getModules === 'function' ? metroReq.getModules() : null;
    if (modules && (typeof modules.has === 'function' ? modules.has(moduleID) || modules.has(Number(moduleID)) : modules[moduleID] != null)) {
        return undefined;
    }
    const loadBundle = globalThis[\`\${__METRO_GLOBAL_PREFIX__ ?? ''}__loadBundleAsync\`];`;
  const nextAsyncReqSrc = asyncReqSrc.replace(targetFn, replacementFn);
  if (nextAsyncReqSrc !== asyncReqSrc) {
    fs.writeFileSync(asyncRequireModulePath, nextAsyncReqSrc);
    console.log('[postinstall] Patched expo/build/async-require/asyncRequireModule.js to resolve in-bundle modules synchronously.');
  }
}

// ---------------------------------------------------------------------------
// PATCH 11: Safe lazy native-module resolution for `expo-asset` and `expo/winter`
// Stock `expo-asset/build/ExpoAsset.js` calls `requireNativeModule('ExpoAsset')`
// eagerly at top-level import time (pulled in by `import 'expo'` -> `Expo.fx.js`
// before `renderRootComponent` runs). When opening the app locally on an iPhone
// whose runtime / Expo Go client does not register `'ExpoAsset'`, that throws
// `[runtime not ready]: Error: Cannot find native module 'ExpoAsset'`.
// Making the lookup lazy with FileSystem / ExponentFileSystem fallbacks keeps
// native `ExpoAsset` behavior unchanged where present and prevents boot crashes
// where absent.
// ---------------------------------------------------------------------------
const expoAssetJsPath = path.join(nodeModulesDir, 'expo-asset', 'build', 'ExpoAsset.js');
if (fs.existsSync(expoAssetJsPath)) {
  const expoAssetSrc = fs.readFileSync(expoAssetJsPath, 'utf8');
  const expoAssetMarker = '// RTX5 safe lazy ExpoAsset resolution';
  const nextExpoAssetSrc = `${expoAssetMarker}
import { requireOptionalNativeModule } from 'expo-modules-core';

let cachedAssetModule;
function getAssetModule() {
    if (cachedAssetModule === undefined) {
        const mod =
            requireOptionalNativeModule('ExpoAsset') ??
            requireOptionalNativeModule('expoAsset');
        if (mod && typeof mod.downloadAsync === 'function') {
            cachedAssetModule = mod;
        } else {
            // Do not permanently cache null so a late-registered native module can still be picked up.
            return null;
        }
    }
    return cachedAssetModule;
}

function hashAssetKey(value) {
    let h1 = 0x811c9dc5;
    let h2 = 5381;
    const str = String(value ?? '');
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 = Math.imul(h2, 33) ^ ch;
    }
    return \`\${(h1 >>> 0).toString(16).padStart(8, '0')}\${(h2 >>> 0).toString(16).padStart(8, '0')}\`;
}

function joinCacheUri(cacheDir, fileName) {
    if (typeof cacheDir !== 'string' || !cacheDir) {
        return null;
    }
    const normalizedDir = cacheDir.startsWith('file://')
        ? cacheDir
        : \`file://\${cacheDir.startsWith('/') ? '' : '/'}\${cacheDir}\`;
    return normalizedDir.endsWith('/')
        ? \`\${normalizedDir}\${fileName}\`
        : \`\${normalizedDir}/\${fileName}\`;
}

/**
 * Downloads the asset from the given URL to a local cache and returns the local URL of the cached
 * file.
 *
 * If there is already a locally cached file and its MD5 hash matches the given \`md5Hash\` parameter,
 * if present, the remote asset is not downloaded. The \`hash\` property is included in Metro's asset
 * metadata objects when this module's \`hashAssetFiles\` plugin is used, which is the typical way the
 * \`md5Hash\` parameter of this function is provided.
 */
export async function downloadAsync(url, md5Hash, type) {
    const assetModule = getAssetModule();
    if (assetModule) {
        return assetModule.downloadAsync(url, md5Hash, type);
    }

    if (typeof url === 'string' && url.startsWith('file://')) {
        return url;
    }

    const sanitizedHash =
        typeof md5Hash === 'string'
            ? md5Hash.trim().replace(/[^a-zA-Z0-9_-]/g, '')
            : '';
    const cacheFileId = sanitizedHash || hashAssetKey(url);
    const sanitizedExt =
        typeof type === 'string'
            ? type.trim().replace(/^\\.+/, '').replace(/[^a-zA-Z0-9_-]/g, '')
            : '';
    const fileName = sanitizedExt
        ? \`ExponentAsset-\${cacheFileId}.\${sanitizedExt}\`
        : \`ExponentAsset-\${cacheFileId}\`;

    // Fallback 1: Modern \`expo-file-system\` native module (\`FileSystem\`)
    const modernFs = requireOptionalNativeModule('FileSystem');
    if (
        modernFs &&
        typeof modernFs.downloadFileAsync === 'function' &&
        typeof modernFs.FileSystemFile === 'function'
    ) {
        const targetUri = joinCacheUri(modernFs.cacheDirectory, fileName);
        if (targetUri) {
            try {
                const targetFile = new modernFs.FileSystemFile(targetUri);
                if (targetFile.exists) {
                    const existingMd5 =
                        typeof targetFile.md5 === 'string' ? targetFile.md5.toLowerCase() : null;
                    if (!sanitizedHash || existingMd5 === sanitizedHash.toLowerCase()) {
                        return targetFile.uri || targetUri;
                    }
                }
                let downloadedUri;
                try {
                    downloadedUri = await modernFs.downloadFileAsync(
                        url,
                        targetFile,
                        { idempotent: true },
                    );
                } catch {
                    downloadedUri = await modernFs.downloadFileAsync(
                        url,
                        targetFile,
                        { idempotent: true },
                        undefined,
                    );
                }
                if (typeof downloadedUri === 'string' && downloadedUri) {
                    return downloadedUri;
                }
                return targetFile.uri || targetUri;
            } catch {}
        }
    }

    // Fallback 2: Legacy \`expo-file-system\` native module (\`ExponentFileSystem\`)
    const legacyFs = requireOptionalNativeModule('ExponentFileSystem');
    if (legacyFs && typeof legacyFs.downloadAsync === 'function') {
        const targetUri = joinCacheUri(legacyFs.cacheDirectory, fileName);
        if (targetUri) {
            try {
                if (typeof legacyFs.getInfoAsync === 'function') {
                    const info = await legacyFs.getInfoAsync(targetUri, {
                        md5: Boolean(sanitizedHash),
                    });
                    if (info && info.exists) {
                        const existingMd5 =
                            typeof info.md5 === 'string' ? info.md5.toLowerCase() : null;
                        if (!sanitizedHash || existingMd5 === sanitizedHash.toLowerCase()) {
                            return info.uri || targetUri;
                        }
                    }
                }
            } catch {}
            try {
                const result = await legacyFs.downloadAsync(url, targetUri, { md5: false });
                if (typeof result === 'string' && result) {
                    return result;
                }
                if (result && typeof result.uri === 'string' && result.uri) {
                    return result.uri;
                }
                return targetUri;
            } catch {}
        }
    }

    // Final fallback: keep app bootable even if no native file downloader is registered.
    return url;
}

//# sourceMappingURL=ExpoAsset.js.map
`;
  if (expoAssetSrc !== nextExpoAssetSrc) {
    fs.writeFileSync(expoAssetJsPath, nextExpoAssetSrc);
    console.log('[postinstall] Patched expo-asset/build/ExpoAsset.js for safe lazy native-module resolution.');
  }
}

// 11b. Fall back to React Native's built-in fetch if `ExpoFetchModule` is missing on an older local iOS runtime.
const winterRuntimeNativePath = path.join(nodeModulesDir, 'expo', 'build', 'winter', 'runtime.native.js');
if (fs.existsSync(winterRuntimeNativePath)) {
  const winterSrc = fs.readFileSync(winterRuntimeNativePath, 'utf8');
  const origInstallFetch = "    install('fetch', ()=>require('./fetch').fetch);";
  const patchedInstallFetch = `    const rtx5RnFetchFallback = typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined;
    install('fetch', ()=>{
        try {
            return require('./fetch').fetch;
        } catch (err) {
            if (typeof rtx5RnFetchFallback === 'function') {
                return rtx5RnFetchFallback;
            }
            throw err;
        }
    });`;
  if (!winterSrc.includes('rtx5RnFetchFallback') && winterSrc.includes(origInstallFetch)) {
    fs.writeFileSync(winterRuntimeNativePath, winterSrc.replace(origInstallFetch, patchedInstallFetch));
    console.log('[postinstall] Patched expo/build/winter/runtime.native.js with safe RN fetch fallback.');
  }
}






