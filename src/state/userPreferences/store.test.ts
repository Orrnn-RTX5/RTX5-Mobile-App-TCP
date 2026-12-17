// ============================================================================
// FILE: src/state/userPreferences/store.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Source-level contract tests for `src/state/userPreferences/store.ts`.
//   Verifies that:
//     1. Persisted user preferences are normalized across all schema versions
//        (`PREFERENCES_STORAGE_VERSION = 23`), including quote symbols, chart
//        symbol/timeframe/visual type/scroll lock/auto-scale, One-Click defaults,
//        chart display migrations (`showLivePriceLine`, `showTradeHistory`),
//        legacy blue chart color migration, separate chart drawing hydration,
//        public demo broker defaults, account environment reconciliation, and
//        post-frame coalesced AsyncStorage write flushing with capacity-error
//        recovery.
//     2. Plain-text AsyncStorage blobs strip auth credentials before writing
//        and migrate legacy tokens to SecureStore on cold-start hydration.
//     3. Candidate broker setters (`setBrokerId`, `setBrokerConnection`) refuse
//        to rebind an already authenticated session.
//     4. Account environment classification (`accountType`,
//        `accountEnvironmentSource`, `accountEnvironmentKey`, `isDemoAccount`)
//        is scoped to the signed-in account, derived atomically, and reset on
//        logout without any independent `setIsDemoAccount` setter.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Synchronous file reader used to inspect `store.ts` source text.
import { readFileSync } from 'node:fs';

// Path resolver used to locate `src/state/userPreferences/store.ts` from the repo root.
import { resolve } from 'node:path';

// Built-in Node.js test runner.
import test from 'node:test';

// Helper that reads the current UTF-8 source text of `src/state/userPreferences/store.ts`.
const source = () => readFileSync(resolve(process.cwd(), 'src/state/userPreferences/store.ts'), 'utf8');

// Test 1: Verifies normalization, migration, chart drawing hydration, and post-frame write coalescing in `store.ts`.
test('persisted user preferences are normalized before second-launch hydration reaches UI', () => {
  // Load `store.ts` source text.
  const storeSource = source();

  // Schema version 25 and separate drawing storage key must be defined.
  assert.match(storeSource, /const PREFERENCES_STORAGE_VERSION = 25/);
  assert.match(storeSource, /if \(\(version \?\? 0\) < 24\) \{[\s\S]*nextChartDisplay\.showTicker = true;/);
  assert.match(storeSource, /\(version \?\? 0\) < 25[\s\S]*\? 'light'/);
  assert.match(storeSource, /themeMode: 'light' as ThemeMode/);
  assert.match(storeSource, /const CHART_DRAWING_RECORDS_STORAGE_KEY = 'rtx5-chart-drawing-records-v1'/);

  // Persisted state normalizer function must exist.
  assert.match(storeSource, /normalizePersistedUserPreferencesState/);

  // Watchlist symbols, default chart symbol (`GBPUSD`), and candle timeframe normalization must be enforced.
  assert.match(storeSource, /quoteSymbols: asStringArray\(state\.quoteSymbols\)/);
  assert.match(storeSource, /chartSymbol = asString\(state\.chartSymbol, 'GBPUSD'\)/);
  assert.match(storeSource, /chartTimeframe: normalizeCandleHistoryTimeframe\(state\.chartTimeframe\)/);

  // `normalizeChartVisualType` migrates retired `'bars'` to `'candles'` and preserves valid chart types.
  assert.match(storeSource, /const normalizeChartVisualType = \(value: unknown\): ChartVisualType => \{[\s\S]*if \(value === 'bars'\) return 'candles';[\s\S]*value === 'candles' \|\| value === 'line' \|\| value === 'area' \|\| value === 'hollow' \|\| value === 'renko'/);
  assert.match(storeSource, /chartVisualType: normalizeChartVisualType\(state\.chartVisualType\)/);

  // Vertical scroll lock, auto-scale, and One-Click trading flags default to `false`
  // so trading without One-Click opens the Order Ticket directly without showing a popup.
  assert.match(storeSource, /chartVerticalScrollingLocked: asBoolean\(state\.chartVerticalScrollingLocked, false\)/);
  assert.match(storeSource, /chartAutoScaleEnabled: asBoolean\(state\.chartAutoScaleEnabled, false\)/);
  // One-Click normalization preserves the legacy safety invariant: a persisted
  // `{ oneClickAccepted: true, oneClickDisclaimerAccepted: false }` half-state
  // normalizes to OFF, while `{ oneClickAccepted: false, oneClickDisclaimerAccepted: true }`
  // (accepted before, currently toggled OFF) keeps its disclaimer acceptance.
  assert.match(storeSource, /const persistedOneClickAccepted = asBoolean\(state\.oneClickAccepted, false\);/);
  assert.match(storeSource, /const persistedOneClickDisclaimerAccepted = asBoolean\(state\.oneClickDisclaimerAccepted, false\);/);
  assert.match(storeSource, /const normalizedOneClickAccepted = persistedOneClickAccepted && persistedOneClickDisclaimerAccepted;/);
  assert.match(storeSource, /let normalizedOneClickDisclaimerAccepted = persistedOneClickDisclaimerAccepted;/);
  assert.match(storeSource, /oneClickAccepted: normalizedOneClickAccepted,/);
  assert.match(storeSource, /oneClickDisclaimerAccepted: normalizedOneClickDisclaimerAccepted,/);
  assert.match(storeSource, /oneClickAccepted: false/);

  // Per-account One-Click tracking: sanitizers, legacy migration seeding, and
  // persisted maps must be present so acceptance survives logout/restarts per account.
  assert.match(storeSource, /normalizeOneClickDisclaimerAcceptedByAccount/);
  assert.match(storeSource, /normalizeOneClickEnabledByAccount/);
  assert.match(storeSource, /resolveActiveOneClickAccountKey/);
  assert.match(storeSource, /oneClickDisclaimerAcceptedByAccount: nextOneClickDisclaimerAcceptedByAccount,/);
  assert.match(storeSource, /oneClickEnabledByAccount: nextOneClickEnabledByAccount,/);
  assert.match(storeSource, /oneClickDisclaimerAcceptedByAccount: \{\}/);
  assert.match(storeSource, /oneClickEnabledByAccount: \{\}/);
  assert.match(storeSource, /oneClickDisclaimerAcceptedByAccount: state\.oneClickDisclaimerAcceptedByAccount,/);
  assert.match(storeSource, /oneClickEnabledByAccount: state\.oneClickEnabledByAccount,/);
  assert.match(storeSource, /const disclaimerAcceptedForAccount =[\s\S]*Boolean\(state\.oneClickDisclaimerAcceptedByAccount\[accountKey\]\)/);
  assert.match(storeSource, /oneClickAccepted: oneClickEnabledForAccount,/);
  assert.match(storeSource, /oneClickDisclaimerAccepted: disclaimerAcceptedForAccount,/);

  // Turning One-Click OFF preserves disclaimer acceptance; turning it ON records
  // per-account acceptance and enabled state for the active account.
  assert.match(
    storeSource,
    /setOneClickAccepted: \(accepted\) =>[\s\S]*oneClickDisclaimerAccepted:\s*state\.oneClickDisclaimerAccepted \|\| Boolean\(accountKey && state\.oneClickDisclaimerAcceptedByAccount\[accountKey\]\)/,
  );
  assert.match(
    storeSource,
    /setOneClickDisclaimerAccepted: \(accepted\) =>[\s\S]*if \(accountKey && state\.oneClickDisclaimerAcceptedByAccount\[accountKey\]\) \{[\s\S]*oneClickDisclaimerAccepted: true/,
  );

  // `logout()` resets only the active session flags and never wipes the per-account maps.
  const logoutStart = storeSource.indexOf('logout: () => {');
  const logoutEnd = storeSource.indexOf('updateTokens:', logoutStart);
  const logoutSource = storeSource.slice(logoutStart, logoutEnd);
  assert.match(logoutSource, /oneClickAccepted: false/);
  assert.match(logoutSource, /oneClickDisclaimerAccepted: false/);
  assert.doesNotMatch(logoutSource, /oneClickDisclaimerAcceptedByAccount:/);
  assert.doesNotMatch(logoutSource, /oneClickEnabledByAccount:/);

  // Legacy `showBidPriceLine` migrates to `showLivePriceLine` while `showAskPriceLine` defaults to `false`.
  assert.match(storeSource, /hasPersistedLivePriceLine = typeof record\.showLivePriceLine === 'boolean'/);
  assert.match(storeSource, /!hasPersistedLivePriceLine && typeof record\.showBidPriceLine === 'boolean'[\s\S]*next\.showLivePriceLine = record\.showBidPriceLine/);
  assert.match(storeSource, /next\.showAskPriceLine = asBoolean\(record\.showAskPriceLine, false\)/);

  // Legacy `showClosedPositions` migrates to `chartDisplay.showTradeHistory`.
  assert.match(
    storeSource,
    /typeof persistedChartDisplay\.showTradeHistory !== 'boolean'[\s\S]*nextChartDisplay\.showTradeHistory = legacyShowOnChartState\.showClosedPositions/,
  );

  assert.match(storeSource, /chartDisplay: nextChartDisplay/);

  // Legacy blue default chart colors migrate to `DEFAULT_CHART_COLOR_SCHEME` (`green_on_black`).
  assert.match(storeSource, /DEFAULT_CHART_COLOR_SCHEME/);
  assert.match(storeSource, /LEGACY_BLUE_DEFAULT_CHART_COLORS/);
  assert.match(storeSource, /isLegacyBlueDefaultChartColors\(state\.chartColors\)/);
  assert.match(storeSource, /chartColorScheme: nextChartColorScheme/);
  assert.match(storeSource, /chartColors: nextChartColors/);
  assert.match(storeSource, /chartColorScheme: DEFAULT_CHART_COLOR_SCHEME/);
  assert.match(storeSource, /chartColors: buildChartColorsForScheme\(DEFAULT_CHART_COLOR_SCHEME\)/);

  // `setChartVisualType` normalizes incoming chart types and does not use a loose `isChartVisualType` guard.
  assert.match(storeSource, /setChartVisualType: \(chartType\) => set\(\{ chartVisualType: normalizeChartVisualType\(chartType\) \}\)/);
  assert.doesNotMatch(storeSource, /const isChartVisualType/);

  // Chart drawings persist to their dedicated key and hydrate atomically via `completeChartDrawingHydration`.
  assert.match(storeSource, /persistChartDrawingRecordsBySymbol\(nextRecordsBySymbol\)/);
  assert.match(storeSource, /readChartDrawingRecordsBySymbol\(\)[\s\S]*\.then\(\(storedRecordsBySymbol\) => \{[\s\S]*useUserPreferences\.setState\(current => completeChartDrawingHydration\([\s\S]*\.catch\(\(restoreError\) => \{[\s\S]*setHasHydrated\(true\)/);

  // `onRehydrateStorage` must not re-serialize or re-persist chart drawings during startup hydration.
  const restoreSource = storeSource.slice(storeSource.indexOf('onRehydrateStorage:'));
  assert.doesNotMatch(restoreSource, /state\.setChartDrawingRecordsForSymbol|persistChartDrawingRecordsBySymbol|JSON\.stringify/);

  // Obsolete market-news bookmark state must not exist in `store.ts`.
  assert.doesNotMatch(storeSource, /marketNewsSavedIds|setMarketNewsSavedIds|toggleMarketNewsSavedId/);

  // Logged-in state requires an `accessToken`, and clean installs default to the public demo gateway.
  assert.match(storeSource, /Boolean\(accountDetails\?\.credentials\?\.accessToken\)/);
  assert.match(storeSource, /resolveBrokerConnectionWithPublicDemoDefault\(\{/);
  assert.match(storeSource, /brokerId: ''/);
  assert.match(storeSource, /brokerServerUrl: ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL/);

  // Account environment keys and legacy persisted environment migrations are wired through `mergeAccountEnvironment`.
  assert.match(storeSource, /buildAccountEnvironmentKey\(brokerId, accountDetails\.id\)/);
  assert.match(storeSource, /source: 'legacy-persisted'/);
  assert.match(storeSource, /allowInitialFallback: true/);
  assert.match(storeSource, /accountType: state\.accountType/);
  assert.match(storeSource, /accountEnvironmentSource: state\.accountEnvironmentSource/);
  assert.match(storeSource, /accountEnvironmentKey: state\.accountEnvironmentKey/);

  // Zustand `merge` normalizes persisted state and logs/clears invalid persisted JSON.
  assert.match(storeSource, /merge: \(persistedState, currentState\) => \(\{/);
  assert.match(storeSource, /Ignoring invalid persisted preferences/);

  // Post-frame write coalescing, 100 ms background fallback timer, auth sanitization, and quota-error retry must be present.
  assert.match(storeSource, /let preferenceWriteFlushScheduled = false/);
  assert.match(storeSource, /let preferenceWriteFlushFallbackTimer: ReturnType<typeof setTimeout> \| null = null/);
  assert.match(storeSource, /function schedulePreferenceWriteFlush\(\) \{[\s\S]*if \(preferenceWriteFlushScheduled\) return;[\s\S]*preferenceWriteFlushScheduled = true;[\s\S]*setTimeout\(flushPendingPreferenceWrites, 0\)/);
  assert.match(storeSource, /preferenceWriteFlushFallbackTimer = setTimeout\(flushPendingPreferenceWrites, 100\)/);
  assert.match(
    storeSource,
    /function flushPendingPreferenceWrites\(\) \{[\s\S]*sanitizePreferenceAuthStorageValue\(value\)[\s\S]*AsyncStorage\.setItem\(name, JSON\.stringify\(sanitized\)\)/,
  );

  assert.match(
    storeSource,
    /setItem: \(name, value\) => \{\s*pendingPreferenceWrites\.set\(name, value\);\s*schedulePreferenceWriteFlush\(\);\s*\}/,
  );

  assert.match(storeSource, /isAsyncStorageCapacityError\(error\)/);
  assert.match(storeSource, /await pruneObsoleteSessionCaches\(\);[\s\S]*await persistWrite\(\)/);
  assert.match(storeSource, /export const flushUserPreferencesPersistence/);
});

// Test 2: Verifies that `store.ts` strips secret tokens from plain AsyncStorage and migrates legacy credentials to SecureStore.
test('persisted preferences strip credentials and migrate the legacy blob before hydration', () => {
  // Load `store.ts` source text.
  const storeSource = source();

  // Cold-start `getItem` sanitizes the parsed blob, migrates legacy credentials, and rewrites or removes unsafe blobs.
  assert.match(storeSource, /sanitizePreferenceAuthStorageValue\(parsed\)/);
  assert.match(storeSource, /migrateLegacyAuthSessionCredentials\(\{/);
  assert.match(storeSource, /await AsyncStorage\.setItem\(name, JSON\.stringify\(persistedStorageValue\)\)/);
  assert.match(storeSource, /AsyncStorage\.removeItem\(name\)/);

  // `partializeUserPreferences` keeps only `id`, `name`, and `server` inside `accountDetails`.
  assert.match(
    storeSource,
    /accountDetails: state\.accountDetails[\s\S]*id: state\.accountDetails\.id,[\s\S]*name: state\.accountDetails\.name,[\s\S]*server: state\.accountDetails\.server/,
  );

  // Verify that `partializeUserPreferences` never references `accessToken`, `refreshToken`, `expiresAt`, or `credentials:`.
  const partializeStart = storeSource.indexOf('function partializeUserPreferences');
  const partializeEnd = storeSource.indexOf('\nexport const useUserPreferences', partializeStart);
  const partializeSource = storeSource.slice(partializeStart, partializeEnd);
  assert.doesNotMatch(partializeSource, /accessToken|refreshToken|expiresAt|credentials:/);

  // Missing/stale plain preferences must not call `clearAuthSessionTokens` to erase the authoritative SecureStore bundle.
  assert.doesNotMatch(storeSource, /clearAuthSessionTokens/);
  assert.match(
    storeSource,
    /Missing\/stale plain preferences must not erase it/,
  );
});

// Test 3: Verifies that `setBrokerId` and `setBrokerConnection` are no-ops while `state.isLoggedIn` is `true`.
test('candidate broker setters cannot rebind an authenticated session', () => {
  // Load `store.ts` source text.
  const storeSource = source();

  // `setBrokerId` returns `state` unchanged when `state.isLoggedIn` is truthy.
  assert.match(
    storeSource,
    /setBrokerId: \(id\) =>[\s\S]*set\(\(state\) => state\.isLoggedIn \? state : \{ brokerId: id \}\)/,
  );

  // `setBrokerConnection` returns `state` unchanged when `state.isLoggedIn` is truthy.
  assert.match(
    storeSource,
    /setBrokerConnection: \(brokerId, serverUrl = '', logoUrl = ''\) =>[\s\S]*if \(state\.isLoggedIn\) \{[\s\S]*return state;/,
  );
});

// Test 4: Verifies that account environment classification is account-scoped, derived from `mergeAccountEnvironment`, and cleared on logout.
test('account environment is account scoped, atomically derived, and cleared on logout', () => {
  // Load `store.ts` source text.
  const storeSource = source();

  // `login` initializes the account environment via `mergeAccountEnvironment(null, { ..., allowInitialFallback: true })`.
  assert.match(
    storeSource,
    /const accountEnvironment = mergeAccountEnvironment\(null,[\s\S]*allowInitialFallback: true/,
  );

  // `mergeAccountEnvironmentForAccount` verifies `accountKey === currentAccountKey` and `state.accountEnvironmentKey === currentAccountKey`.
  assert.match(
    storeSource,
    /mergeAccountEnvironmentForAccount: \(accountKey, resolved, source\) =>[\s\S]*accountKey !== currentAccountKey[\s\S]*state\.accountEnvironmentKey !== currentAccountKey[\s\S]*allowInitialFallback: false/,
  );

  // `logout` resets `accountType`, `accountEnvironmentSource`, `accountEnvironmentKey`, and `isDemoAccount` together.
  assert.match(
    storeSource,
    /logout: \(\) => \{[\s\S]*accountType: 'unknown'[\s\S]*accountEnvironmentSource: 'unknown'[\s\S]*accountEnvironmentKey: ''[\s\S]*isDemoAccount: false/,
  );

  // `isDemoAccount` is always derived from `environment.isDemoAccount`, with no standalone `setIsDemoAccount` action.
  assert.match(
    storeSource,
    /isDemoAccount: environment\.isDemoAccount/,
  );

  assert.doesNotMatch(storeSource, /setIsDemoAccount/);
});
