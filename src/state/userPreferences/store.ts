// ============================================================================
// FILE: src/state/userPreferences/store.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Implements the global `useUserPreferences` Zustand store backed by
//   `AsyncStorage` (`rtx5-user-preferences-v2`, version 23) and a separate
//   drawing-records storage key (`rtx5-chart-drawing-records-v1`):
//     1. `normalizePersistedUserPreferencesState(persistedState, version)`:
//        Upgrades and sanitizes persisted preferences across 23 historical
//        schema versions so corrupted or legacy storage blobs never crash
//        the app or leak stale defaults into the UI.
//     2. `userPreferencesStorage` & `flushPendingPreferenceWrites`:
//        Coalesces rapid preference updates (such as theme toggles or volume
//        stepping) off the UI interaction frame (`requestAnimationFrame` +
//        100 ms background fallback timer), strips auth secrets before every
//        disk write, and recovers from AsyncStorage quota errors by pruning
//        obsolete session caches once.
//     3. Cold-start auth & drawing hydration (`getItem` + `onRehydrateStorage`):
//        Migrates legacy tokens into `SecureStore`, injects runtime-only
//        credentials when valid (or fails closed to logged-out state), applies
//        the restored theme mode immediately, and merges per-symbol chart
//        drawings in one atomic state publication.
//
// WHAT THIS DOES IN THE UI:
//   - Serves as the reactive source of truth for the Quotes watchlist & view
//     mode, Chart symbol/timeframe/visual type/colors/display settings/drawings,
//     One-Click trading bar, Trade & History summary drawers and date filters,
//     Account identity & Demo/Real badges, and Interface theme & language.
//
// WORDS YOU WILL SEE (plain English for new engineers — see JUNIOR_DEVELOPER_GUIDE.md):
// - Zustand store: a shared app-wide state box that screens subscribe to.
// - Hydration: loading saved settings from phone storage into memory on startup.
// - Coalesce: merging several rapid updates into one disk write after painting.
// - Fail-closed: defaulting to the safe logged-out state if saved credentials
//   are missing or corrupted instead of guessing.
// ============================================================================

// React Native key-value disk storage used to persist non-sensitive preferences and chart drawings.
import AsyncStorage from '@react-native-async-storage/async-storage';

// Core Zustand state-store factory.
import { create } from 'zustand';

// Zustand persistence middleware that hydrates from and writes to `userPreferencesStorage`.
import { persist } from 'zustand/middleware';

// TypeScript contracts for custom Zustand `PersistStorage` adapters and `{ state, version }` envelopes.
import type { PersistStorage, StorageValue } from 'zustand/middleware';
import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../activeBrokerSession';
import {
  consumePrefetchedUserPreferencesRaw,
  USER_PREFERENCES_STORAGE_KEY,
} from '../../utils/startupIoCache';

// Defaults and migration helpers for the Chart "Show on chart" overlay settings.
import {
  DEFAULT_CHART_SHOW_ON_CHART,
  buildChartShowOnChartSettingsFromLegacy,
  hasLegacyChartShowOnChartDefaults,
  normalizeChartShowOnChartSettings,
} from '../../features/chart/chartShowOnChart';

// Sanitization and bucket-key helpers for persisted per-symbol chart drawings.
import {
  type PersistedChartDrawingsBySymbol,
  getChartDrawingBucketKey,
  getChartDrawingLabels,
  sanitizePersistedChartDrawings,
} from '../../features/chart/drawingPersistence';
import {
  getActiveChartDrawingCacheScope,
  getChartDrawingScopeId,
  readAllScopedChartDrawingsForAccount,
  writeScopedSymbolDrawings,
  type ChartDrawingCacheScope,
} from '../../features/chart/chartDrawingsCache';
import { chartDrawingsSync } from '../../features/chart/chartDrawingsSync';

// Domain reducer and key builder for account-scoped Demo / Real / Contest environment state.
import {
  buildAccountEnvironmentKey,
  mergeAccountEnvironment,
  type AccountEnvironment,
  type AccountEnvironmentSource,
  type AccountEnvironmentState,
} from '../../domain/accountType';

// Normalizes raw timeframe strings (e.g. `'1m'`, `'M1'`) into canonical chart timeframe codes.
import { normalizeCandleHistoryTimeframe } from '../../domain/candles/core/candles';

// Default lot size (`0.01`) and volume clamp/step normalizer.
import { DEFAULT_TRADE_VOLUME, normalizeTradeVolume } from '../../utils/tradeVolume';

// Normalizes arbitrary locale strings into supported 2-letter `LanguageCode` values.
import { normalizeLanguageCode } from '../../i18n/translations';

// Public demo broker constants and fallback resolver for clean/logged-out installations.
import {
  ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL,
  resolveBrokerConnectionWithPublicDemoDefault,
} from '../../config/orrnnDemoPublicMarket';

// One-time migration helper that moves legacy plain-text tokens into hardware-backed `SecureStore`.
import {
  migrateLegacyAuthSessionCredentials,
} from '../brokerSessionStorage';

// Helpers to detect SQLite/AsyncStorage disk-full errors and evict old session caches to free space.
import {
  isAsyncStorageCapacityError,
  pruneObsoleteSessionCaches,
} from '../sessionCacheStorage';

// Built-in chart color presets, default color scheme, default colors, and default display toggles.
import {
  CHART_COLOR_SCHEME_PRESETS,
  DEFAULT_CHART_COLOR_SCHEME,
  DEFAULT_CHART_COLORS,
  DEFAULT_CHART_DISPLAY_SETTINGS,
} from './chartColors';

// Auth persistence helpers that strip secrets, tag partialized snapshots, or fail closed on restore error.
import {
  failClosedPersistedAuthState,
  markCleanPersistedPreferencesState,
  sanitizePreferenceAuthStorageValue,
} from './authPersistence';

// Priority-aware theme clock setter that paints navigation/drawer chrome before background persistence.
import { setImmediateThemeMode } from '../themeMode';
import { setTradeSoundsEnabled as syncTradeSoundsEnabled } from '../../services/tradeSoundEngine';

// Atomic merger that publishes restored chart drawings from disk into `useUserPreferences`.
import { completeChartDrawingHydration } from './chartDrawingHydration';

// Shared TypeScript types for `useUserPreferences`.
import type {
  ChartColorsConfig,
  ChartDisplaySettings,
  ChartTradeVolumeDisplayMode,
  ChartVisualType,
  LanguageCode,
  ThemeMode,
  UserPreferencesState,
} from './types';

// Default empty watchlist before the initial symbol set is seeded from the broker catalog.
const defaultSymbols: string[] = [];

// Trims a nullable broker ID into a clean string for case-preserving equality checks.
const normalizeBrokerConnectionId = (brokerId?: string | null): string =>
  String(brokerId ?? '').trim();

// Subset of `UserPreferencesState` that is serialized to AsyncStorage (excludes `hasHydrated` and all action methods).
type PersistedUserPreferencesState = Omit<
  UserPreferencesState,
  | 'hasHydrated'
  | 'setLanguage'
  | 'login'
  | 'logout'
  | 'updateTokens'
  | 'setQuoteViewMode'
  | 'setThemeMode'
  | 'addQuoteSymbol'
  | 'removeQuoteSymbol'
  | 'setQuoteSymbols'
  | 'setChartSymbol'
  | 'setChartTimeframe'
  | 'setTradeVolume'
  | 'setChartTradeVolumeDisplayMode'
  | 'setChartVisualType'
  | 'setChartViewportShowVolumePane'
  | 'setChartViewportShowDrawingToolbar'
  | 'setChartOneClickPanelAtBottom'
  | 'setChartVerticalScrollingLocked'
  | 'setChartAutoScaleEnabled'
  | 'addChartDrawing'
  | 'removeChartDrawing'
  | 'setChartDrawingRecordsForSymbol'
  | 'removeChartDrawingRecordForSymbol'
  | 'clearChartDrawingRecordsForSymbol'
  | 'applyRemoteChartDrawingsForSymbol'
  | 'clearChartDrawingsForSessionSwitch'
  | 'setChartLockAll'
  | 'setChartHideAll'
  | 'setChartShowOnChartItem'
  | 'setHistorySummaryDetailsVisible'
  | 'setTradeSummaryDetailsVisible'
  | 'setPriceSource'
  | 'setOpenOrderMode'
  | 'setOneClickAccepted'
  | 'setOneClickDisclaimerAccepted'
  | 'setHistoryRange'
  | 'setHistoryDateRange'
  | 'mergeAccountEnvironmentForAccount'
  | 'setBrokerId'
  | 'setBrokerConnection'
  | 'setHasSetInitialSymbols'
  | 'setChartColorScheme'
  | 'setChartColor'
  | 'setChartDisplaySetting'
  | 'setHasHydrated'
  | 'updateAccountDetails'
  | 'setBiometricLockEnabled'
  | 'setEnableNews'
  | 'setTradeSoundsEnabled'
>;

// Buffer of latest un-flushed preference snapshots keyed by storage name (`'rtx5-user-preferences-v2'`).
const pendingPreferenceWrites = new Map<string, StorageValue<PersistedUserPreferencesState>>(),
  preferenceWriteDebounceState: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };

// Tracks objects already returned by `normalizePersistedUserPreferencesState` so Zustand `merge`
// does not run a duplicate full normalization pass when `migrate` already normalized the payload.
const normalizedPersistedPreferenceStates = new WeakSet<object>();

// In-flight queue entries per storage key so rapid updates overwrite `value` in place while an earlier write is still running.
const queuedPreferenceWrites = new Map<string, {
  value: StorageValue<PersistedUserPreferencesState>;
  operation: Promise<void>;
}>();

// Flag indicating whether a post-frame / timer flush is already scheduled.
let preferenceWriteFlushScheduled = false;

// Handle to the 100 ms fallback timer that flushes pending writes even if `requestAnimationFrame` pauses in background.
let preferenceWriteFlushFallbackTimer: ReturnType<typeof setTimeout> | null = null;

// Serialized promise chain ensuring AsyncStorage writes and removals execute strictly in order.
let preferenceWriteQueue: Promise<void> = Promise.resolve();

// Queue chaining recovers after failures; explicit durability checks must see
// the unswallowed result even when the scheduled write has already started.
let preferenceWriteOperation: Promise<void> = Promise.resolve();

// Current schema version for `rtx5-user-preferences-v2` persisted state.
const PREFERENCES_STORAGE_VERSION = 25;

// Dedicated AsyncStorage key storing per-symbol chart drawing geometry records.
const CHART_DRAWING_RECORDS_STORAGE_KEY = 'rtx5-chart-drawing-records-v1';

// Former blue-candle default chart palette used in older app versions (detected during migration to upgrade to `green_on_black`).
const LEGACY_BLUE_DEFAULT_CHART_COLORS: ChartColorsConfig = {
  background: '#121212',
  foreground: '#94A3B8',
  grid: 'rgba(255,255,255,0.26)',
  candlesUptrend: '#2962FF',
  candlesDowntrend: '#EF5350',
  hollowBody: '#121212',
  barsUptrend: '#2962FF',
  barsDowntrend: '#EF5350',
  lineBody: '#2962FF',
  tradeOpen: '#2962FF',
  tradeTpSl: '#089981',
  tradeStopOut: '#DC2626',
};

// Keys compared when checking whether a persisted `chartColors` object is still untouched legacy blue defaults.
const LEGACY_BLUE_DEFAULT_REQUIRED_COLOR_KEYS: Array<keyof ChartColorsConfig> = [
  'background',
  'foreground',
  'grid',
  'candlesUptrend',
  'candlesDowntrend',
  'hollowBody',
  'barsUptrend',
  'barsDowntrend',
  'lineBody',
];

// Narrowing helper: returns `value` as a plain record if it is a non-null, non-array object, or `{}` otherwise.
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

// Returns a trimmed non-empty string if `value` is a string with content, or `fallback` otherwise.
const asString = (value: unknown, fallback = ''): string => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
};

// Returns `value` if it is a boolean, or `fallback` otherwise.
const asBoolean = (value: unknown, fallback = false): boolean =>
  typeof value === 'boolean' ? value : fallback;

// Returns `value` if it is a finite number, or `fallback` (`number | null`) otherwise.
const asFiniteNumber = (value: unknown, fallback: number | null): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

// Canonicalizes a color value to lowercase without spaces for case/whitespace-insensitive equality checks.
const normalizeChartColorForComparison = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, '') : '';

// Extracts an array of non-empty trimmed strings from `value`, returning `[]` if `value` is not an array.
const asStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
    : [];

// Sanitizes a persisted One-Click disclaimer acceptance map, keeping only non-empty trimmed keys with strictly `true` values.
const normalizeOneClickDisclaimerAcceptedByAccount = (value: unknown): Record<string, boolean> => {
  const record = asRecord(value);
  const next: Record<string, boolean> = {};

  Object.entries(record).forEach(([key, accepted]) => {
    const accountKey = key.trim();
    if (accountKey && accepted === true) {
      next[accountKey] = true;
    }
  });

  return next;
};

// Sanitizes a persisted per-account One-Click enabled map, keeping only non-empty trimmed keys with boolean values.
const normalizeOneClickEnabledByAccount = (value: unknown): Record<string, boolean> => {
  const record = asRecord(value);
  const next: Record<string, boolean> = {};

  Object.entries(record).forEach(([key, enabled]) => {
    const accountKey = key.trim();
    if (accountKey && typeof enabled === 'boolean') {
      next[accountKey] = enabled;
    }
  });

  return next;
};

// Resolves the active signed-in account key for per-account One-Click tracking, or `''` when signed out.
const resolveActiveOneClickAccountKey = (
  state: Pick<UserPreferencesState, 'isLoggedIn' | 'accountDetails' | 'accountEnvironmentKey' | 'brokerId'>,
): string => {
  if (!state.isLoggedIn || !state.accountDetails?.id) return '';

  const trimmedEnvironmentKey = typeof state.accountEnvironmentKey === 'string'
    ? state.accountEnvironmentKey.trim()
    : '';

  // Prefer the canonical environment key when present; otherwise rebuild it from the broker and account login.
  return trimmedEnvironmentKey || buildAccountEnvironmentKey(state.brokerId ?? '', String(state.accountDetails.id).trim());
};

// Type guard checking whether `value` is a valid `ThemeMode` (`'light'` or `'dark'`).
const isThemeMode = (value: unknown): value is ThemeMode => value === 'light' || value === 'dark';

// Type guard checking whether `value` is a valid Quotes tab `quoteViewMode` (`'list'`, `'table'`, or `'edit'`).
const isQuoteViewMode = (value: unknown): value is UserPreferencesState['quoteViewMode'] =>
  value === 'list' || value === 'table' || value === 'edit';

// Type guard checking whether `value` is a valid Chart volume display mode (`'lots'` or `'margin'`).
const isChartTradeVolumeDisplayMode = (value: unknown): value is ChartTradeVolumeDisplayMode =>
  value === 'lots' || value === 'margin';

// Normalizes persisted or incoming chart visual types, migrating retired `'bars'` and unknown values to `'candles'`.
const normalizeChartVisualType = (value: unknown): ChartVisualType => {
  // OHLC bars are retired from the chart type picker, so migrate any old saved value to candles.
  if (value === 'bars') return 'candles';

  // Keep newly supported Area and Renko selections across relaunch, while an
  // unknown or obsolete stored value still falls back to a safe candle chart.
  return value === 'candles' || value === 'line' || value === 'area' || value === 'hollow' || value === 'renko'
    ? value
    : 'candles';
};

// Type guard checking whether `value` is a valid chart `priceSource` (`'bid'` or `'ask'`).
const isPriceSource = (value: unknown): value is UserPreferencesState['priceSource'] =>
  value === 'bid' || value === 'ask';

// Type guard checking whether `value` is a valid order entry mode (`'Regular'`, `'Risk calculator'`, or `'One-click'`).
const isOpenOrderMode = (value: unknown): value is UserPreferencesState['openOrderMode'] =>
  value === 'Regular' || value === 'Risk calculator' || value === 'One-click';

// Type guard checking whether `value` is a valid `ChartColorScheme`.
const isChartColorScheme = (value: unknown): value is UserPreferencesState['chartColorScheme'] =>
  value === 'custom'
  || (typeof value === 'string' && Object.prototype.hasOwnProperty.call(CHART_COLOR_SCHEME_PRESETS, value));

// Type guard checking whether `value` is any valid `AccountEnvironment` (including `'unknown'`).
const isAccountEnvironment = (value: unknown): value is AccountEnvironment =>
  value === 'demo' || value === 'real' || value === 'contest' || value === 'unknown';

// Type guard checking whether `value` is a resolved non-unknown `AccountEnvironment` (`'demo'`, `'real'`, or `'contest'`).
const isKnownAccountEnvironment = (
  value: unknown,
): value is Exclude<AccountEnvironment, 'unknown'> =>
  value === 'demo' || value === 'real' || value === 'contest';

// Type guard checking whether `value` is a recognized `AccountEnvironmentSource` provenance tag.
const isAccountEnvironmentSource = (value: unknown): value is AccountEnvironmentSource =>
  value === 'backend-explicit'
  || value === 'backend-group'
  || value === 'demo-registration'
  || value === 'initial-fallback'
  || value === 'legacy-persisted'
  || value === 'unknown';

// Converts a domain `AccountEnvironmentState | null` into the four synchronized store fields (including UI `isDemoAccount`).
const toAccountEnvironmentPatch = (
  environment: AccountEnvironmentState | null,
): Pick<
  UserPreferencesState,
  'accountType' | 'accountEnvironmentSource' | 'accountEnvironmentKey' | 'isDemoAccount'
> => environment
    ? {
      accountType: environment.accountType,
      accountEnvironmentSource: environment.accountEnvironmentSource,
      accountEnvironmentKey: environment.accountKey,
      isDemoAccount: environment.isDemoAccount,
    }
    : {
      accountType: 'unknown',
      accountEnvironmentSource: 'unknown',
      accountEnvironmentKey: '',
      isDemoAccount: false,
    };

// Reconstructs a domain `AccountEnvironmentState` from the current store state if a known classification is present.
const readCurrentAccountEnvironment = (
  state: Pick<
    UserPreferencesState,
    'accountType' | 'accountEnvironmentSource' | 'accountEnvironmentKey' | 'isDemoAccount'
  >,
): AccountEnvironmentState | null => (
  state.accountEnvironmentKey
    && isKnownAccountEnvironment(state.accountType)
    ? {
      accountKey: state.accountEnvironmentKey,
      accountType: state.accountType,
      accountEnvironmentSource: state.accountEnvironmentSource,
      isDemoAccount: state.accountType === 'demo',
    }
    : null
);

// Merges valid string color entries from `value` on top of `DEFAULT_CHART_COLORS`.
const normalizeChartColors = (value: unknown): ChartColorsConfig => {
  const record = asRecord(value);
  const next: ChartColorsConfig = { ...DEFAULT_CHART_COLORS };

  // Copy only non-empty string values for known `ChartColorsConfig` keys.
  (Object.keys(next) as Array<keyof ChartColorsConfig>).forEach((key) => {
    const color = asString(record[key]);
    if (color) {
      next[key] = color;
    }
  });

  return next;
};

// Returns `true` if `value` matches every core color of the retired `LEGACY_BLUE_DEFAULT_CHART_COLORS` palette.
const isLegacyBlueDefaultChartColors = (value: unknown): boolean => {
  const record = asRecord(value);

  return LEGACY_BLUE_DEFAULT_REQUIRED_COLOR_KEYS.every((key) =>
    normalizeChartColorForComparison(record[key]) === normalizeChartColorForComparison(LEGACY_BLUE_DEFAULT_CHART_COLORS[key]),
  );
};

// Builds a complete `ChartColorsConfig` for a named built-in preset (`green_on_black`, `black_on_white`, `yellow_on_black`).
const buildChartColorsForScheme = (scheme: Exclude<UserPreferencesState['chartColorScheme'], 'custom'>): ChartColorsConfig => ({
  ...DEFAULT_CHART_COLORS,
  ...CHART_COLOR_SCHEME_PRESETS[scheme].colors,
});

// Normalizes a persisted `chartDisplay` object, migrating legacy `showBidPriceLine` and `showOHLC` flags.
const normalizeChartDisplay = (value: unknown): ChartDisplaySettings => {
  const record = asRecord(value);
  const next: ChartDisplaySettings = { ...DEFAULT_CHART_DISPLAY_SETTINGS };

  // Check whether `showLivePriceLine` and `showOHLC` were explicitly written in the saved record.
  const hasPersistedLivePriceLine = typeof record.showLivePriceLine === 'boolean';
  const hasPersistedShowOHLC = typeof record.showOHLC === 'boolean';

  // Populate each boolean display flag, falling back to `DEFAULT_CHART_DISPLAY_SETTINGS[key]`.
  (Object.keys(next) as Array<keyof ChartDisplaySettings>).forEach((key) => {
    next[key] = asBoolean(record[key], next[key]);
  });

  // Migrate legacy `showBidPriceLine` into `showLivePriceLine` when `showLivePriceLine` was not yet stored.
  if (!hasPersistedLivePriceLine && typeof record.showBidPriceLine === 'boolean') {
    next.showLivePriceLine = record.showBidPriceLine;
  }

  // Historical default was showOHLC=false, which hid O/H/L/C under the symbol
  // picker. When the preference was never written, keep the new default on.
  if (!hasPersistedShowOHLC) {
    next.showOHLC = true;
  }

  // Keep `showBidPriceLine` mirrored to `showLivePriceLine` and normalize `showAskPriceLine`.
  next.showBidPriceLine = next.showLivePriceLine;
  next.showAskPriceLine = asBoolean(record.showAskPriceLine, false);

  return next;
};

// Normalizes persisted `accountDetails`, returning `null` if no valid `id` exists and attaching runtime `credentials` only when `accessToken` is present.
const normalizeAccountDetails = (value: unknown): UserPreferencesState['accountDetails'] => {
  const record = asRecord(value);
  const id = asString(record.id);

  // Without an account ID, there is no valid signed-in account identity.
  if (!id) return null;

  // Read optional runtime credentials injected during hydration.
  const credentials = asRecord(record.credentials);
  const accessToken = asString(credentials.accessToken);
  const refreshToken = asString(credentials.refreshToken);
  const expiresAt = asString(credentials.expiresAt);

  return {
    id,
    name: asString(record.name, `Account ${id}`),
    server: asString(record.server),
    ...(accessToken
      ? {
        credentials: {
          accessToken,
          refreshToken,
          expiresAt,
        },
      }
      : {}),
  };
};

// Normalizes a raw symbol-to-drawings map by canonicalizing each symbol bucket key and sanitizing its drawing array.
const normalizeDrawingRecordsBySymbol = (value: unknown): PersistedChartDrawingsBySymbol => {
  const record = asRecord(value);

  return Object.fromEntries(
    Object.entries(record).map(([symbol, drawings]) => [
      getChartDrawingBucketKey(symbol),
      sanitizePersistedChartDrawings(drawings),
    ]),
  );
};

// Coalesced timer window for chart drawing local disk writes so drag/move bursts write once.
const CHART_DRAWING_PERSIST_DEBOUNCE_MS = 500;
let chartDrawingScopedPersistTimer: ReturnType<typeof setTimeout> | null = null;
const pendingScopedDrawingDiskWrites = new Map<
  string,
  { scope: ChartDrawingCacheScope; drawings: PersistedChartDrawingsBySymbol[string]; hidden: boolean }
>();

// Tracks the most recently mutated symbol bucket so scoped persistence writes
// only the modified `(broker_id, account_login, UPPER(symbol))` entry.
let lastMutatedDrawingSymbol: string | null = null;
let lastMutatedDrawingHiddenOverride: boolean | undefined = undefined;

function flushPendingChartDrawingPersist(): Promise<void> {
  if (chartDrawingScopedPersistTimer !== null) {
    clearTimeout(chartDrawingScopedPersistTimer);
    chartDrawingScopedPersistTimer = null;
  }
  const diskFlushes: Promise<void>[] = [];
  if (pendingScopedDrawingDiskWrites.size > 0) {
    for (const [bucketKey, item] of pendingScopedDrawingDiskWrites.entries()) {
      diskFlushes.push(
        writeScopedSymbolDrawings(item.scope, {
          symbol: bucketKey,
          revision: chartDrawingsSync.getSymbolRevision(bucketKey),
          drawings: item.drawings,
          drawingsHidden: item.hidden,
        }),
      );
    }
    pendingScopedDrawingDiskWrites.clear();
  }
  diskFlushes.push(chartDrawingsSync.flushPendingMutations());
  return Promise.allSettled(diskFlushes).then(() => undefined);
}

// Persists chart drawing records scoped strictly by `(broker_id, account_login, UPPER(symbol))`
// and syncs local mutations to `rtx5-gateway` when authenticated. Never writes to the obsolete
// device-global `CHART_DRAWING_RECORDS_STORAGE_KEY`.
function persistChartDrawingRecordsBySymbol(recordsBySymbol: PersistedChartDrawingsBySymbol): void {
  const mutatedSymbol = lastMutatedDrawingSymbol;
  const hiddenOverride = lastMutatedDrawingHiddenOverride;
  lastMutatedDrawingSymbol = null;
  lastMutatedDrawingHiddenOverride = undefined;

  if (mutatedSymbol) {
    const bucketKey = getChartDrawingBucketKey(mutatedSymbol);
    chartDrawingsSync.syncLocalDrawingsSave(
      mutatedSymbol,
      recordsBySymbol[bucketKey] ?? [],
      hiddenOverride !== undefined ? { drawingsHidden: hiddenOverride } : undefined,
    );
    return;
  }

  const state = useUserPreferences.getState();
  const scope = getActiveChartDrawingCacheScope({
    brokerId: state.brokerId,
    accountLogin: state.accountDetails?.id,
    isLoggedIn: state.isLoggedIn,
  });
  for (const [bucketKey, drawings] of Object.entries(recordsBySymbol)) {
    pendingScopedDrawingDiskWrites.set(bucketKey, {
      scope,
      drawings,
      hidden: chartDrawingsSync.getCachedHiddenForSymbol(bucketKey) ?? false,
    });
  }
  if (chartDrawingScopedPersistTimer !== null) {
    clearTimeout(chartDrawingScopedPersistTimer);
  }
  chartDrawingScopedPersistTimer = setTimeout(() => {
    void flushPendingChartDrawingPersist();
  }, CHART_DRAWING_PERSIST_DEBOUNCE_MS);
  (chartDrawingScopedPersistTimer as { unref?: () => void }).unref?.();
}

// Reads and sanitizes chart drawings exclusively for the active `(broker_id, account_login)`
// scope (or isolated guest scope when logged out). Never hydrates legacy device-global drawings
// across accounts, and cleans up the obsolete global key if present.
async function readChartDrawingRecordsBySymbol(): Promise<PersistedChartDrawingsBySymbol> {
  try {
    const state = useUserPreferences.getState();
    const scope = getActiveChartDrawingCacheScope({
      brokerId: state.brokerId,
      accountLogin: state.accountDetails?.id,
      isLoggedIn: state.isLoggedIn,
    });

    void AsyncStorage.removeItem(CHART_DRAWING_RECORDS_STORAGE_KEY).catch(() => undefined);

    const hydrated = await readAllScopedChartDrawingsForAccount(scope);
    chartDrawingsSync.seedFromHydratedCacheEntries(scope, hydrated.entriesBySymbol);
    return hydrated.recordsBySymbol;
  } catch (error) {
    console.error('[UserPreferences] Ignoring invalid persisted chart drawings', error);
    return {};
  }
}

// Hydrates scoped local chart drawings for a newly activated account or guest scope
// while verifying that the active scope has not changed during the async read.
function hydrateScopedChartDrawingsForScope(targetScope: ChartDrawingCacheScope): void {
  const targetScopeId = getChartDrawingScopeId(targetScope);
  const drawingsBeforeRead = useUserPreferences.getState().chartDrawingRecordsBySymbol;
  void readAllScopedChartDrawingsForAccount(targetScope)
    .then((hydrated) => {
      const latest = useUserPreferences.getState();
      const latestScope = getActiveChartDrawingCacheScope({
        brokerId: latest.brokerId,
        accountLogin: latest.accountDetails?.id,
        isLoggedIn: latest.isLoggedIn,
      });
      if (getChartDrawingScopeId(latestScope) !== targetScopeId) {
        return;
      }

      chartDrawingsSync.seedFromHydratedCacheEntries(targetScope, hydrated.entriesBySymbol);
      const activeHidden = chartDrawingsSync.getCachedHiddenForSymbol(latest.chartSymbol);

      useUserPreferences.setState((current) => ({
        ...completeChartDrawingHydration(current, drawingsBeforeRead, hydrated.recordsBySymbol),
        ...(typeof activeHidden === 'boolean' ? { chartHideAll: activeHidden } : {}),
      }));
    })
    .catch((error) => {
      console.error('[UserPreferences] Failed to hydrate account-scoped chart drawings', error);
    });
}

// Upgrades and normalizes a raw persisted preference object from any historical schema `version` into a valid `PersistedUserPreferencesState`.
export function normalizePersistedUserPreferencesState(
  persistedState: unknown,
  version = PREFERENCES_STORAGE_VERSION,
): PersistedUserPreferencesState {
  const state = asRecord(persistedState);

  // Extract legacy top-level "Show on chart" booleans from early schema versions.
  const legacyShowOnChartState = {
    showOpenPositions: typeof state.showOpenPositions === 'boolean' ? state.showOpenPositions : undefined,
    showTpSlStopLimit: typeof state.showTpSlStopLimit === 'boolean' ? state.showTpSlStopLimit : undefined,
    showClosedPositions: typeof state.showClosedPositions === 'boolean' ? state.showClosedPositions : undefined,
    showTradingSignals: typeof state.showTradingSignals === 'boolean' ? state.showTradingSignals : undefined,
    showHmrPeriods: typeof state.showHmrPeriods === 'boolean' ? state.showHmrPeriods : undefined,
    showPriceAlerts: typeof state.showPriceAlerts === 'boolean' ? state.showPriceAlerts : undefined,
    showPotentialStopOut: typeof state.showPotentialStopOut === 'boolean' ? state.showPotentialStopOut : undefined,
  };

  // Versions prior to v4 had inverted/legacy defaults that should be reset to `DEFAULT_CHART_SHOW_ON_CHART`.
  const shouldResetLegacyShowOnChartFlags =
    (version ?? 0) < 4 && hasLegacyChartShowOnChartDefaults(legacyShowOnChartState);
  const nextChartShowOnChart = shouldResetLegacyShowOnChartFlags
    ? { ...DEFAULT_CHART_SHOW_ON_CHART }
    : normalizeChartShowOnChartSettings(
      state.chartShowOnChart ?? buildChartShowOnChartSettingsFromLegacy(legacyShowOnChartState),
    );

  // Normalize any drawings embedded in the preference state and derive active labels for `chartSymbol`.
  const nextDrawingRecordsBySymbol = normalizeDrawingRecordsBySymbol(state.chartDrawingRecordsBySymbol);
  const chartSymbol = asString(state.chartSymbol, 'GBPUSD');
  const activeDrawingLabels = getChartDrawingLabels(
    nextDrawingRecordsBySymbol[getChartDrawingBucketKey(chartSymbol)] ?? [],
  );

  // Normalize `accountDetails` and require a runtime `accessToken` for `isLoggedIn` to remain `true`.
  const accountDetails = normalizeAccountDetails(state.accountDetails);
  const isLoggedIn =
    asBoolean(state.isLoggedIn, false) &&
    Boolean(accountDetails?.credentials?.accessToken);

  const persistedBrokerId = asString(state.brokerId);
  const persistedBrokerServerUrl = asString(state.brokerServerUrl);

  // A clean install starts on the public demo broker, but an explicit saved
  // broker selection remains available for the user's next login. Anonymous
  // Quotes/Chart activation depends only on logged-out state, not this value.
  const {
    brokerId,
    serverUrl: brokerServerUrl,
  } = resolveBrokerConnectionWithPublicDemoDefault({
    brokerId: persistedBrokerId,
    serverUrl: persistedBrokerServerUrl,
    isLoggedIn,
  });

  // Compute the canonical `brokerId:accountId` key for the signed-in account.
  const expectedAccountEnvironmentKey = isLoggedIn && accountDetails?.id && brokerId
    ? buildAccountEnvironmentKey(brokerId, accountDetails.id)
    : '';

  const persistedEnvironmentKey = asString(state.accountEnvironmentKey);
  const persistedEnvironmentSource = isAccountEnvironmentSource(state.accountEnvironmentSource)
    ? state.accountEnvironmentSource
    : 'unknown';

  let normalizedAccountEnvironment: AccountEnvironmentState | null = null;

  // Reconcile the account's Demo/Real environment classification only when signed in with a valid account key.
  if (expectedAccountEnvironmentKey) {
    if (
      persistedEnvironmentKey === expectedAccountEnvironmentKey
      && isAccountEnvironment(state.accountType)
    ) {
      // Persisted key matches the current account: preserve its `accountType` and `persistedEnvironmentSource`.
      normalizedAccountEnvironment = mergeAccountEnvironment(null, {
        accountKey: expectedAccountEnvironmentKey,
        resolved: state.accountType,
        source: persistedEnvironmentSource,
        allowInitialFallback: true,
      });
    } else if (
      (version ?? 0) < 23
      && typeof state.isDemoAccount === 'boolean'
    ) {
      // Upgrade pre-v23 boolean `isDemoAccount` into a `'legacy-persisted'` environment classification.
      normalizedAccountEnvironment = mergeAccountEnvironment(null, {
        accountKey: expectedAccountEnvironmentKey,
        resolved: state.isDemoAccount ? 'demo' : 'real',
        source: 'legacy-persisted',
        allowInitialFallback: true,
      });
    } else {
      // Key mismatch or missing classification: initialize as `'unknown'` until the account snapshot arrives.
      normalizedAccountEnvironment = mergeAccountEnvironment(null, {
        accountKey: expectedAccountEnvironmentKey,
        resolved: 'unknown',
        source: 'unknown',
        allowInitialFallback: true,
      });
    }
  }

  // Convert the resolved domain environment into the store patch (`accountType`, `accountEnvironmentSource`, `accountEnvironmentKey`, `isDemoAccount`).
  const normalizedAccountEnvironmentPatch = toAccountEnvironmentPatch(
    normalizedAccountEnvironment,
  );

  // Migrate pre-v11 default `'Last 6 months'` history range (without custom bounds) to `'All time'`.
  const nextHistoryRange =
    (version ?? 0) < 11 &&
      state.historyRange === 'Last 6 months' &&
      state.historyFromMs == null &&
      state.historyToMs == null
      ? 'All time'
      : asString(state.historyRange, 'All time');

  // Migrate legacy blue default chart colors to the `'green_on_black'` default scheme while preserving custom user palettes.
  const hasPersistedChartColors = Object.keys(asRecord(state.chartColors)).length > 0;
  const persistedChartColorScheme = isChartColorScheme(state.chartColorScheme)
    ? state.chartColorScheme
    : undefined;

  const shouldUseDefaultChartColorScheme =
    (!persistedChartColorScheme && (!hasPersistedChartColors || isLegacyBlueDefaultChartColors(state.chartColors))) ||
    (persistedChartColorScheme === 'custom' && isLegacyBlueDefaultChartColors(state.chartColors));

  const nextChartColorScheme = shouldUseDefaultChartColorScheme
    ? DEFAULT_CHART_COLOR_SCHEME
    : persistedChartColorScheme ?? 'custom';

  const nextChartColors = nextChartColorScheme === 'custom'
    ? normalizeChartColors(state.chartColors)
    : buildChartColorsForScheme(nextChartColorScheme);

  const hasPersistedCustomChartColors = Object.keys(asRecord(state.customChartColors)).length > 0;
  const nextCustomChartColors = hasPersistedCustomChartColors
    ? normalizeChartColors(state.customChartColors)
    : nextChartColorScheme === 'custom'
      ? nextChartColors
      : null;

  // Normalize `chartDisplay` flags and migrate legacy `showClosedPositions` into `showTradeHistory`.
  const nextChartDisplay = normalizeChartDisplay(state.chartDisplay);
  const persistedChartDisplay = asRecord(state.chartDisplay);
  if ((version ?? 0) < 24) {
    // Restore `showTicker: true` once for upgrades from <= v23 where users could
    // accidentally hide the chart's top-left symbol ticker via the radial settings
    // sheet (where active toggles render muted).
    nextChartDisplay.showTicker = true;
  }
  if (
    typeof persistedChartDisplay.showTradeHistory !== 'boolean'
    && typeof legacyShowOnChartState.showClosedPositions === 'boolean'
  ) {
    // Older builds stored this preference as showClosedPositions. Preserve
    // the user's choice when migrating to the clearer Show trade history row.
    nextChartDisplay.showTradeHistory = legacyShowOnChartState.showClosedPositions;
  }

  // Synchronize legacy `chartViewportShowVolumePane` with `chartDisplay.showTickVolumes`
  // / `chartDisplay.showRealVolumes` so all volume toggles share one persisted source of truth.
  const persistedShowVolumePane = asBoolean(state.chartViewportShowVolumePane, false);
  const hasPersistedTickVolumes = typeof persistedChartDisplay.showTickVolumes === 'boolean';
  const hasPersistedRealVolumes = typeof persistedChartDisplay.showRealVolumes === 'boolean';
  if (persistedShowVolumePane && !nextChartDisplay.showTickVolumes && !nextChartDisplay.showRealVolumes) {
    nextChartDisplay.showTickVolumes = true;
  } else if (!hasPersistedTickVolumes && !hasPersistedRealVolumes) {
    nextChartDisplay.showTickVolumes = persistedShowVolumePane;
    nextChartDisplay.showRealVolumes = false;
  }
  const nextChartViewportShowVolumePane = Boolean(
    nextChartDisplay.showTickVolumes || nextChartDisplay.showRealVolumes,
  );

  // Migrate pre-v25 installations once to the new White (Light) default theme.
  // Users who subsequently switch to Dark Mode (persisted at v25+) keep Dark Mode across relaunches.
  const nextThemeMode: ThemeMode =
    (version ?? 0) < 25
      ? 'light'
      : isThemeMode(state.themeMode)
        ? state.themeMode
        : 'light';

  // One-Click disclaimer acceptance is tracked per account so the risk popup
  // appears at most once per account — never again after the app is closed
  // and reopened, after logout/login, or after switching accounts and back.
  const persistedOneClickAccepted = asBoolean(state.oneClickAccepted, false);
  const persistedOneClickDisclaimerAccepted = asBoolean(state.oneClickDisclaimerAccepted, false);

  // Preserve the legacy safety invariant: `{ oneClickAccepted: true, oneClickDisclaimerAccepted: false }`
  // normalizes to One-Click OFF, while `{ oneClickAccepted: false, oneClickDisclaimerAccepted: true }`
  // (accepted before, currently toggled OFF) keeps its disclaimer acceptance.
  const normalizedOneClickAccepted = persistedOneClickAccepted && persistedOneClickDisclaimerAccepted;
  let normalizedOneClickDisclaimerAccepted = persistedOneClickDisclaimerAccepted;

  const nextOneClickDisclaimerAcceptedByAccount = normalizeOneClickDisclaimerAcceptedByAccount(
    state.oneClickDisclaimerAcceptedByAccount,
  );
  const nextOneClickEnabledByAccount = normalizeOneClickEnabledByAccount(
    state.oneClickEnabledByAccount,
  );

  // Legacy migration for users upgrading from builds before per-account tracking:
  // seed the maps from the scalar flags of the persisted (last signed-in) account.
  const legacyAccountKey = persistedEnvironmentKey || (persistedBrokerId && accountDetails?.id
    ? buildAccountEnvironmentKey(persistedBrokerId, accountDetails.id)
    : '');

  if (legacyAccountKey && normalizedOneClickDisclaimerAccepted) {
    if (!nextOneClickDisclaimerAcceptedByAccount[legacyAccountKey]) {
      nextOneClickDisclaimerAcceptedByAccount[legacyAccountKey] = true;
    }
    if (typeof nextOneClickEnabledByAccount[legacyAccountKey] !== 'boolean') {
      nextOneClickEnabledByAccount[legacyAccountKey] = normalizedOneClickAccepted;
    }
  }

  // When the persisted signed-in account already accepted for this account, restore disclaimer acceptance.
  if (expectedAccountEnvironmentKey && nextOneClickDisclaimerAcceptedByAccount[expectedAccountEnvironmentKey]) {
    normalizedOneClickDisclaimerAccepted = true;
  }

  // Return the fully normalized persisted state ready to merge into `useUserPreferences`.
  const normalized: PersistedUserPreferencesState = {
    themeMode: nextThemeMode,
    quoteSymbols: asStringArray(state.quoteSymbols),
    quoteViewMode: isQuoteViewMode(state.quoteViewMode) ? state.quoteViewMode : 'list',
    chartSymbol,
    chartTimeframe: normalizeCandleHistoryTimeframe(state.chartTimeframe),
    tradeVolume:
      typeof state.tradeVolume === 'number' && Number.isFinite(state.tradeVolume) && state.tradeVolume > 0
        ? state.tradeVolume
        : normalizeTradeVolume(state.tradeVolume ?? DEFAULT_TRADE_VOLUME),
    chartTradeVolumeDisplayMode: isChartTradeVolumeDisplayMode(state.chartTradeVolumeDisplayMode)
      ? state.chartTradeVolumeDisplayMode
      : 'lots',
    chartVisualType: normalizeChartVisualType(state.chartVisualType),
    chartViewportShowVolumePane: nextChartViewportShowVolumePane,
    chartViewportShowDrawingToolbar: asBoolean(state.chartViewportShowDrawingToolbar, false),
    chartOneClickPanelAtBottom: asBoolean(state.chartOneClickPanelAtBottom, true),
    chartVerticalScrollingLocked: asBoolean(state.chartVerticalScrollingLocked, false),
    chartAutoScaleEnabled: asBoolean(state.chartAutoScaleEnabled, false),
    chartDrawings: activeDrawingLabels.length > 0 ? activeDrawingLabels : asStringArray(state.chartDrawings),
    chartDrawingRecordsBySymbol: nextDrawingRecordsBySymbol,
    chartLockAll: asBoolean(state.chartLockAll, false),
    chartHideAll: asBoolean(state.chartHideAll, false),
    chartShowOnChart: nextChartShowOnChart,
    historySummaryDetailsVisible:
      typeof state.historySummaryDetailsVisible === 'boolean'
        ? state.historySummaryDetailsVisible
        : typeof state.tradeSummaryDetailsVisible === 'boolean'
          ? state.tradeSummaryDetailsVisible
          : true,
    tradeSummaryDetailsVisible: asBoolean(state.tradeSummaryDetailsVisible, true),
    priceSource: isPriceSource(state.priceSource) ? state.priceSource : 'bid',
    openOrderMode: isOpenOrderMode(state.openOrderMode) ? state.openOrderMode : 'Regular',

    // One-click trading starts OFF until the user explicitly enables it and
    // accepts the disclaimer. Any legacy persisted `{ oneClickAccepted: true,
    // oneClickDisclaimerAccepted: false }` state normalizes to OFF so trading
    // without One-Click opens the Order Ticket directly with no One-Click popup.
    // The per-account maps below preserve each account's one-time acceptance
    // across logout, app restarts, and account switches.
    oneClickAccepted: normalizedOneClickAccepted,
    oneClickDisclaimerAccepted: normalizedOneClickDisclaimerAccepted,
    oneClickDisclaimerAcceptedByAccount: nextOneClickDisclaimerAcceptedByAccount,
    oneClickEnabledByAccount: nextOneClickEnabledByAccount,
    historyRange: nextHistoryRange,
    historyFromMs: asFiniteNumber(state.historyFromMs, null),
    historyToMs: asFiniteNumber(state.historyToMs, null),
    ...normalizedAccountEnvironmentPatch,
    isLoggedIn,
    hasSetInitialSymbols: asBoolean(state.hasSetInitialSymbols, false),
    brokerId,
    brokerServerUrl,
    brokerLogoUrl: asString(state.brokerLogoUrl),
    accountDetails,
    chartColorScheme: nextChartColorScheme,
    chartColors: nextChartColors,
    customChartColors: nextCustomChartColors,
    chartDisplay: nextChartDisplay,
    language: normalizeLanguageCode(state.language),
    biometricLockEnabled: asBoolean(state.biometricLockEnabled, false),
    enableNews: asBoolean(state.enableNews, true),
    tradeSoundsEnabled: asBoolean(state.tradeSoundsEnabled, true),
  };
  normalizedPersistedPreferenceStates.add(normalized);
  return normalized;
}

// Drains `pendingPreferenceWrites`, coalesces rapid updates per storage key, strips auth secrets, and writes to AsyncStorage.
function flushPendingPreferenceWrites() {
  // Clear scheduled flags and cancel both the 200 ms debounce timer and 100 ms fallback timer since we are flushing now.
  if (preferenceWriteDebounceState.timer !== null) {
    clearTimeout(preferenceWriteDebounceState.timer);
    preferenceWriteDebounceState.timer = null;
  }
  preferenceWriteFlushScheduled = false;
  if (preferenceWriteFlushFallbackTimer !== null) {
    clearTimeout(preferenceWriteFlushFallbackTimer);
    preferenceWriteFlushFallbackTimer = null;
  }

  // Snapshot and clear all pending `[name, value]` entries accumulated during the frame.
  const writes = Array.from(pendingPreferenceWrites.entries());
  pendingPreferenceWrites.clear();

  // If nothing new was queued, return the most recent write operation promise so callers can still await durability.
  if (writes.length === 0) {
    return preferenceWriteOperation;
  }

  let lastOperation = preferenceWriteOperation;
  for (const [name, value] of writes) {
    const queued = queuedPreferenceWrites.get(name);
    if (queued) {
      // Slow native storage must not retain and serialize a separate full
      // preference snapshot for every frame while the prior write is pending.
      queued.value = value;
      lastOperation = queued.operation;
      continue;
    }

    // Create a new queue slot holding the latest snapshot `value` for `name`.
    const write = { value, operation: Promise.resolve() };
    queuedPreferenceWrites.set(name, write);

    // Chain the actual sanitization + JSON serialization + AsyncStorage write onto `preferenceWriteQueue`.
    const operation = preferenceWriteQueue.then(async () => {
      if (queuedPreferenceWrites.get(name) === write) queuedPreferenceWrites.delete(name);
      const value = write.value;
      const persistWrite = async () => {
        // Deep auth redaction and serialization stay off the interaction frame.
        // `partializeUserPreferences` already omits runtime credentials, and this
        // final sanitizer still guarantees that only a clean envelope reaches disk.
        const sanitized = sanitizePreferenceAuthStorageValue(value).sanitizedStorageValue;
        await AsyncStorage.setItem(name, JSON.stringify(sanitized));
      };

      try {
        await persistWrite();
      } catch (error) {
        if (!isAsyncStorageCapacityError(error)) {
          throw error;
        }

        // Reclaim obsolete caches and retry the same clean snapshot once.
        await pruneObsoleteSessionCaches();
        await persistWrite();
      }
    });

    write.operation = operation;
    preferenceWriteOperation = operation;

    // Swallow errors on the internal serial queue link so a failed write does not block subsequent writes.
    preferenceWriteQueue = operation.catch(() => undefined);

    // Explicit session commits await the original operation and still receive
    // its error; a rejected write must not poison later preference updates.
    void operation.catch((error) => {
      console.error('[UserPreferences] Failed to persist preferences', error);
    });

    lastOperation = operation;
  }

  return lastOperation;
}

/** Waits until the current preference snapshot and any debounced chart drawings have reached AsyncStorage. */
export const flushUserPreferencesPersistence = (): Promise<void> =>
  Promise.all([flushPendingPreferenceWrites(), flushPendingChartDrawingPersist()]).then(() => undefined);

// Schedules `flushPendingPreferenceWrites` with a 200 ms trailing debounce (so continuous
// drags/steppers do not serialize & write SQLite 60x/s) followed by post-frame scheduling
// and a 100 ms background fallback timer.
function schedulePreferenceWriteFlush() {
  if (preferenceWriteDebounceState.timer !== null) {
    clearTimeout(preferenceWriteDebounceState.timer);
    preferenceWriteDebounceState.timer = null;
  }

  if (preferenceWriteFlushScheduled) {
    preferenceWriteFlushScheduled = false;
    if (preferenceWriteFlushFallbackTimer !== null) {
      clearTimeout(preferenceWriteFlushFallbackTimer);
      preferenceWriteFlushFallbackTimer = null;
    }
  }

  preferenceWriteDebounceState.timer = setTimeout(() => {
    preferenceWriteDebounceState.timer = null;
    // No-op if a flush is already scheduled for the current frame.
    if (preferenceWriteFlushScheduled) return;
    preferenceWriteFlushScheduled = true;

    // Prefer `requestAnimationFrame` so disk I/O runs after the UI frame paints; fall back to a 16 ms timeout in headless tests.
    const scheduleAfterFrame =
      typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame
        : (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 16);

    // Yield one macrotask after the animation frame so React commit & layout finish first.
    scheduleAfterFrame(() => {
      if (preferenceWriteFlushScheduled) {
        setTimeout(flushPendingPreferenceWrites, 0);
      }
    });

    // requestAnimationFrame can pause as soon as the app backgrounds. Keep a
    // short timer fallback so a just-selected theme is not stranded in memory.
    preferenceWriteFlushFallbackTimer = setTimeout(flushPendingPreferenceWrites, 100);
  }, 200);
  (preferenceWriteDebounceState.timer as { unref?: () => void }).unref?.();
}

// Custom Zustand `PersistStorage` adapter that sanitizes auth tokens, migrates legacy credentials, and coalesces writes.
const userPreferencesStorage: PersistStorage<PersistedUserPreferencesState, void> = {
  // Reads persisted preferences on cold start, returns a sanitized logged-out projection immediately,
  // and runs any legacy credential migration or secret-scrubbing rewrite in the background.
  getItem: async (name) => {
    try {
      // Reuse the pre-warmed AsyncStorage read started in `entry-classic.js` before
      // route evaluation when available, avoiding an extra SQLite round trip on cold launch.
      // Chart drawings are deliberately read AFTER `setHasHydrated(true)` in `onRehydrateStorage`
      // so a large drawing map never queues ahead of core preferences on Android's serial SQLite executor.
      const prefetched = name === USER_PREFERENCES_STORAGE_KEY
        ? consumePrefetchedUserPreferencesRaw()
        : null;
      const value = prefetched ? await prefetched : await AsyncStorage.getItem(name);
      if (!value) return null;

      // Parse the persisted `{ state, version }` envelope and run the auth secret sanitizer.
      const parsed = JSON.parse(value) as StorageValue<PersistedUserPreferencesState>;
      const authSnapshot = sanitizePreferenceAuthStorageValue(parsed);
      let persistedStorageValue = authSnapshot.sanitizedStorageValue;
      let didFailClosedRewrite = false;

      // Cold-start S-F2: `restoreBrokerSession()` is the sole cold-start session authority and
      // reads SecureStore in parallel. Never block preference hydration on a sequential Keychain /
      // Keystore XPC call; kick off legacy plain-text credential migration in the background.
      if (
        authSnapshot.shouldRestoreAuthenticatedSession &&
        authSnapshot.accountIdentity &&
        authSnapshot.brokerId
      ) {
        if (authSnapshot.legacyCredentials) {
          const legacyBrokerId = authSnapshot.brokerId;
          const legacyAccountLogin = authSnapshot.accountIdentity.id;
          const legacyCredentials = authSnapshot.legacyCredentials;
          void migrateLegacyAuthSessionCredentials({
            brokerId: legacyBrokerId,
            accountLogin: legacyAccountLogin,
            credentials: legacyCredentials,
          }).catch((error) => {
            console.error('[UserPreferences] Background legacy auth migration failed', error);
          });
        }
      } else {
        // Incomplete session metadata or orphaned legacy tokens: fail closed so partial auth state never hydrates.
        if (authSnapshot.shouldRestoreAuthenticatedSession || authSnapshot.legacyCredentials) {
          persistedStorageValue = failClosedPersistedAuthState(persistedStorageValue);
          didFailClosedRewrite = true;
        }

        // A SecureStore manifest + credential bundle is the cold-start session
        // authority. Missing/stale plain preferences must not erase it; the
        // broker session coordinator validates that secure pair after hydration.
      }

      // If legacy secrets were stripped or fail-closed state altered the envelope, overwrite the plain AsyncStorage blob in the background.
      if (authSnapshot.containedAuthSecrets || didFailClosedRewrite) {
        void (async () => {
          try {
            await AsyncStorage.setItem(name, JSON.stringify(persistedStorageValue));
          } catch (rewriteError) {
            // If a token-bearing legacy blob cannot be rewritten safely, remove
            // the whole preference blob rather than leave credentials in place.
            await AsyncStorage.removeItem(name).catch(() => undefined);
            console.error('[UserPreferences] Failed to rewrite sanitized preferences', rewriteError);
          }
        })();
      }

      // Return the sanitized logged-out projection immediately without injecting runtime credentials
      // (`restoreBrokerSession()` activates the verified session right after hydration).
      const runtimeStorageValue = authSnapshot.shouldRestoreAuthenticatedSession
        ? {
          ...persistedStorageValue,
          state: {
            ...(persistedStorageValue.state && typeof persistedStorageValue.state === 'object'
              ? (persistedStorageValue.state as Record<string, unknown>)
              : {}),
            isLoggedIn: false,
          },
        }
        : persistedStorageValue;

      return runtimeStorageValue as StorageValue<PersistedUserPreferencesState>;
    } catch (error) {
      // Corrupted JSON or unrecoverable storage error: clear the broken key and start with clean defaults.
      console.error('[UserPreferences] Ignoring invalid persisted preferences', error);
      void AsyncStorage.removeItem(name).catch((removeError) => {
        console.error('[UserPreferences] Failed to clear invalid persisted preferences', removeError);
      });

      return null;
    }
  },

  // Enqueues a preference snapshot for post-frame coalesced persistence without blocking the UI thread.
  setItem: (name, value) => {
    pendingPreferenceWrites.set(name, value);
    schedulePreferenceWriteFlush();
  },
  removeItem: (name) => {
    // Discard any un-flushed in-memory snapshot for `name`.
    pendingPreferenceWrites.delete(name);

    // Removal orders after started/queued writes. A later set gets a fresh
    // queue entry so it cannot be merged into a write before this barrier.
    queuedPreferenceWrites.delete(name);
    const operation = preferenceWriteQueue.then(() => AsyncStorage.removeItem(name));
    preferenceWriteOperation = operation;
    preferenceWriteQueue = operation.catch(() => undefined);

    return operation;
  },
};

// Projects `UserPreferencesState` down to the serializable `PersistedUserPreferencesState` fields (omitting runtime auth tokens).
function partializeUserPreferences(state: UserPreferencesState): PersistedUserPreferencesState {
  return markCleanPersistedPreferencesState({
    themeMode: state.themeMode,
    quoteSymbols: state.quoteSymbols,
    quoteViewMode: state.quoteViewMode,
    chartSymbol: state.chartSymbol,
    chartTimeframe: state.chartTimeframe,
    tradeVolume: state.tradeVolume,
    chartTradeVolumeDisplayMode: state.chartTradeVolumeDisplayMode,

    // Persist only the chosen visual type. Renko bricks and their ATR cache are
    // regenerated from canonical candles, so synthetic chart data never goes stale.
    chartVisualType: state.chartVisualType,
    chartViewportShowVolumePane: state.chartViewportShowVolumePane,
    chartViewportShowDrawingToolbar: state.chartViewportShowDrawingToolbar,
    chartOneClickPanelAtBottom: state.chartOneClickPanelAtBottom,
    chartVerticalScrollingLocked: state.chartVerticalScrollingLocked,
    chartAutoScaleEnabled: state.chartAutoScaleEnabled,
    // Chart drawings are already stored in `CHART_DRAWING_RECORDS_STORAGE_KEY` and hydrated via
    // `readChartDrawingRecordsBySymbol()` + `completeChartDrawingHydration()`. Avoid duplicating
    // potentially multi-MB drawing arrays inside the main user-preferences JSON blob.
    chartDrawings: [],
    chartDrawingRecordsBySymbol: {},
    chartLockAll: state.chartLockAll,
    chartHideAll: state.chartHideAll,
    chartShowOnChart: state.chartShowOnChart,
    historySummaryDetailsVisible: state.historySummaryDetailsVisible,
    tradeSummaryDetailsVisible: state.tradeSummaryDetailsVisible,
    priceSource: state.priceSource,
    openOrderMode: state.openOrderMode,
    oneClickAccepted: state.oneClickAccepted,
    oneClickDisclaimerAccepted: state.oneClickDisclaimerAccepted,
    oneClickDisclaimerAcceptedByAccount: state.oneClickDisclaimerAcceptedByAccount,
    oneClickEnabledByAccount: state.oneClickEnabledByAccount,
    historyRange: state.historyRange,
    historyFromMs: state.historyFromMs,
    historyToMs: state.historyToMs,
    accountType: state.accountType,
    accountEnvironmentSource: state.accountEnvironmentSource,
    accountEnvironmentKey: state.accountEnvironmentKey,
    isDemoAccount: state.isDemoAccount,
    isLoggedIn: state.isLoggedIn,
    hasSetInitialSymbols: state.hasSetInitialSymbols,
    brokerId: state.brokerId,
    brokerServerUrl: state.brokerServerUrl,
    brokerLogoUrl: state.brokerLogoUrl,

    // Persist only non-sensitive account identity (`id`, `name`, `server`) — never secret tokens.
    accountDetails: state.accountDetails
      ? {
        id: state.accountDetails.id,
        name: state.accountDetails.name,
        server: state.accountDetails.server,
      }
      : null,
    chartColorScheme: state.chartColorScheme,
    chartColors: state.chartColors,
    customChartColors: state.customChartColors,
    chartDisplay: state.chartDisplay,
    language: state.language,
    biometricLockEnabled: state.biometricLockEnabled,
    enableNews: state.enableNews,
    tradeSoundsEnabled: state.tradeSoundsEnabled,
  });
}

export const useUserPreferences = create<UserPreferencesState>()(
  persist(
    (set, get) => ({
      // UI: Flip to `true` once AsyncStorage preferences and chart drawings have finished hydrating.
      hasHydrated: false,

      // UI: Default to White (Light) Mode terminal palette on first launch.
      themeMode: 'light' as ThemeMode,

      // UI: Initial Quotes watchlist symbols (empty until seeded from broker instruments).
      quoteSymbols: defaultSymbols,

      // UI: Default Quotes tab view mode (`'list'`).
      quoteViewMode: 'list',

      // UI: Default Chart instrument symbol (`'GBPUSD'`).
      chartSymbol: 'GBPUSD',

      // UI: Default Chart candle timeframe (`'M1'` = 1 minute).
      chartTimeframe: 'M1',

      // UI: Default order volume in lots (`0.01`).
      tradeVolume: DEFAULT_TRADE_VOLUME,

      // UI: Default Chart quick-trade volume unit (`'lots'`).
      chartTradeVolumeDisplayMode: 'lots',

      // UI: Default Chart series style (`'candles'`).
      chartVisualType: 'candles',

      // UI: Hide lower Volume sub-pane by default on the Chart screen.
      chartViewportShowVolumePane: false,

      // UI: Hide floating Drawing Toolbar by default on the Chart screen.
      chartViewportShowDrawingToolbar: false,

      // UI: Dock the One-Click trading panel at the bottom of the Chart screen by default.
      chartOneClickPanelAtBottom: true,

      // UI: Allow vertical price-scale dragging on the Chart canvas by default (`false` = unlocked).
      chartVerticalScrollingLocked: false,

      // UI: Keep manual vertical zoom unlocked by default (`false` = auto-scale off).
      chartAutoScaleEnabled: false,

      // UI: Active chart symbol's drawing labels for the Chart Objects list.
      chartDrawings: [],

      // UI: Map of symbol bucket keys to persisted drawing geometry arrays.
      chartDrawingRecordsBySymbol: {},

      // UI: Allow dragging chart drawings on the canvas by default (`false` = unlocked).
      chartLockAll: false,

      // UI: Show chart drawings on the canvas by default (`false` = not hidden).
      chartHideAll: false,

      // UI: Default per-layer "Show on chart" overlay settings.
      chartShowOnChart: { ...DEFAULT_CHART_SHOW_ON_CHART },

      // UI: Show expanded summary details on the History tab by default.
      historySummaryDetailsVisible: true,

      // UI: Show expanded account metrics on the Trade tab by default.
      tradeSummaryDetailsVisible: true,

      // UI: Default chart price source (`'bid'`).
      priceSource: 'bid',

      // UI: Default order ticket mode (`'Regular'`).
      openOrderMode: 'Regular',

      // UI: One-Click trading starts OFF until explicitly enabled by the user.
      oneClickAccepted: false,

      // UI: Tracks explicit acceptance of the One-Click disclaimer modal (`false` initially).
      oneClickDisclaimerAccepted: false,

      // UI: Per-account One-Click disclaimer acceptance map (`brokerId:accountLogin` -> `true` once accepted).
      oneClickDisclaimerAcceptedByAccount: {},

      // UI: Per-account One-Click ON/OFF map (`brokerId:accountLogin` -> boolean).
      oneClickEnabledByAccount: {},

      // UI: Default History tab period filter (`'All time'`).
      historyRange: 'All time',

      // UI: Custom History start timestamp bound (`null` when using a preset range).
      historyFromMs: null,

      // UI: Custom History end timestamp bound (`null` when using a preset range).
      historyToMs: null,

      // UI: Canonical account environment (`'unknown'` until login or snapshot classification).
      accountType: 'unknown',

      // Provenance source for `accountType`.
      accountEnvironmentSource: 'unknown',

      // Scoped `brokerId:accountLogin` key for `accountType`.
      accountEnvironmentKey: '',

      // UI: Derived boolean driving Demo account badges (`false` when signed out or Real).
      isDemoAccount: false,

      // UI: Whether an authenticated session is currently active.
      isLoggedIn: false,

      // Whether the initial watchlist symbols have been populated for the current session.
      hasSetInitialSymbols: false,

      // Active or selected candidate broker ID.
      brokerId: '',

      // Default REST/WS gateway URL pointing to the public demo market server.
      brokerServerUrl: ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL,

      // Active or selected broker logo URL displayed on login and account cards.
      brokerLogoUrl: '',

      // Signed-in account identity and runtime credentials (`null` when signed out).
      accountDetails: null,

      // UI: Default chart color preset (`'green_on_black'`).
      chartColorScheme: DEFAULT_CHART_COLOR_SCHEME,

      // UI: Default chart color palette derived from `DEFAULT_CHART_COLOR_SCHEME`.
      chartColors: buildChartColorsForScheme(DEFAULT_CHART_COLOR_SCHEME),

      // UI: Preserved user custom chart palette (populated on first custom edit or entry).
      customChartColors: null,

      // UI: Default chart overlay visibility flags.
      chartDisplay: DEFAULT_CHART_DISPLAY_SETTINGS,

      // UI: Default interface language (`'en'`).
      language: 'en' as LanguageCode,

      // UI: Biometric lock is disabled until explicitly opted in.
      biometricLockEnabled: false,

      // UI: Market News feed is enabled by default and toggleable in Settings.
      enableNews: true,

      // UI: Trade execution sounds (Buy / Sell / Close) are enabled by default and toggleable from the Chart 3-dot menu.
      tradeSoundsEnabled: true,

      // UI Action: Toggles the local biometric lock preference.
      setBiometricLockEnabled: (enabled) => set({ biometricLockEnabled: Boolean(enabled) }),

      // UI Action: Enables or disables the Market News feed.
      setEnableNews: (enabled) => set({ enableNews: Boolean(enabled) }),

      // UI Action: Enables or disables trade execution confirmation sounds immediately and persists the preference.
      setTradeSoundsEnabled: (enabled) => {
        const next = Boolean(enabled);
        syncTradeSoundsEnabled(next);
        set({ tradeSoundsEnabled: next });
      },

      // UI Action: Normalizes and updates the active interface language code.
      setLanguage: (lang) => set({ language: normalizeLanguageCode(lang) }),

      // UI Action: Commits a newly authenticated session, broker connection metadata, and initial Demo/Real environment state.
      login: (id, name, server, tokens, brokerId, brokerConnection) => {
        let switchedAccount = false;
        let resolvedBrokerId = '';
        set((state) => {
          const nextBrokerId = brokerId || state.brokerId || '';
          resolvedBrokerId = nextBrokerId;
          const sameBroker =
            normalizeBrokerConnectionId(state.brokerId) === normalizeBrokerConnectionId(nextBrokerId);
          const nextServerUrl = brokerConnection?.serverUrl || (sameBroker ? state.brokerServerUrl : '') || '';
          const nextLogoUrl = brokerConnection?.logoUrl || (sameBroker ? state.brokerLogoUrl : '') || '';
          const accountEnvironment = mergeAccountEnvironment(null, {
            accountKey: buildAccountEnvironmentKey(nextBrokerId, id),
            resolved: brokerConnection?.accountType ?? 'unknown',
            source: brokerConnection?.accountEnvironmentSource ?? 'unknown',
            allowInitialFallback: true,
          });

          const sameAccount = String(state.accountDetails?.id ?? '') === String(id)
            && normalizeBrokerConnectionId(state.brokerId) === normalizeBrokerConnectionId(nextBrokerId);
          switchedAccount = !sameAccount;

          // Restore this account's persisted One-Click state from the per-account maps.
          // The disclaimer appears at most once per account: an account that already
          // accepted keeps `oneClickDisclaimerAccepted: true` (and its saved ON/OFF
          // choice) across app restarts, logout/login, and account switches, while a
          // brand-new account starts with both flags `false` and sees the popup once.
          const accountKey = buildAccountEnvironmentKey(nextBrokerId, id);
          const disclaimerAcceptedForAccount =
            Boolean(state.oneClickDisclaimerAcceptedByAccount[accountKey]) ||
            (sameAccount && state.oneClickDisclaimerAccepted);
          const oneClickEnabledForAccount =
            disclaimerAcceptedForAccount &&
            (typeof state.oneClickEnabledByAccount[accountKey] === 'boolean'
              ? state.oneClickEnabledByAccount[accountKey]
              : sameAccount && state.oneClickAccepted);
          const nextOneClickDisclaimerAcceptedByAccount =
            disclaimerAcceptedForAccount && !state.oneClickDisclaimerAcceptedByAccount[accountKey]
              ? {
                ...state.oneClickDisclaimerAcceptedByAccount,
                [accountKey]: true,
              }
              : state.oneClickDisclaimerAcceptedByAccount;
          const nextOneClickEnabledByAccount =
            disclaimerAcceptedForAccount && typeof state.oneClickEnabledByAccount[accountKey] !== 'boolean'
              ? {
                ...state.oneClickEnabledByAccount,
                [accountKey]: oneClickEnabledForAccount,
              }
              : state.oneClickEnabledByAccount;

          return {
            isLoggedIn: true,
            oneClickAccepted: oneClickEnabledForAccount,
            oneClickDisclaimerAccepted: disclaimerAcceptedForAccount,
            oneClickDisclaimerAcceptedByAccount: nextOneClickDisclaimerAcceptedByAccount,
            oneClickEnabledByAccount: nextOneClickEnabledByAccount,
            ...toAccountEnvironmentPatch(accountEnvironment),

            // Never leak drawings from a previous account or guest session into this account.
            ...(switchedAccount
              ? {
                chartDrawingRecordsBySymbol: {},
                chartDrawings: [],
                chartHideAll: false,
              }
              : {}),

            // Persist brokerId atomically with login to prevent race conditions.
            // Falls back to existing brokerId if not provided (e.g., for register flow).
            brokerId: nextBrokerId,
            brokerServerUrl: nextServerUrl,
            brokerLogoUrl: nextLogoUrl,
            accountDetails: {
              id,
              name,
              server,
              credentials: {
                accessToken: tokens.access_token,
                refreshToken: tokens.refresh_token,
                expiresAt: tokens.expires_at,
              },
            },
          };
        });

        if (switchedAccount) {
          const nextScope = getActiveChartDrawingCacheScope({
            brokerId: resolvedBrokerId,
            accountLogin: id,
            isLoggedIn: true,
          });
          hydrateScopedChartDrawingsForScope(nextScope);
        }
      },

      // UI Action: Clears signed-in session state, account environment badges, and watchlist while keeping broker selection for next login.
      logout: () => {
        // Preserve the broker selection for a convenient next login. Public
        // Quotes and Chart remain active for every logged-out selection.
        set({
          isLoggedIn: false,
          accountDetails: null,
          accountType: 'unknown',
          accountEnvironmentSource: 'unknown',
          accountEnvironmentKey: '',
          isDemoAccount: false,
          // Reset only the active session flags. The per-account maps
          // (`oneClickDisclaimerAcceptedByAccount` / `oneClickEnabledByAccount`)
          // are intentionally left untouched so each account's one-time
          // One-Click disclaimer acceptance survives logout and app restarts.
          oneClickAccepted: false,
          oneClickDisclaimerAccepted: false,
          quoteSymbols: [],
          hasSetInitialSymbols: false,
          // Clear in-memory account drawings immediately so signed-in drawings
          // never bleed into logged-out/guest mode or the next account.
          chartDrawingRecordsBySymbol: {},
          chartDrawings: [],
          chartHideAll: false,
        });
      },

      // Action: Updates the runtime JWT tokens in `accountDetails.credentials` after a token refresh.
      updateTokens: (accessToken, refreshToken, expiresAt) =>
        set((state) => {
          if (!state.accountDetails) return state;

          return {
            accountDetails: {
              ...state.accountDetails,
              credentials: {
                accessToken,
                refreshToken,
                expiresAt,
              },
            },
          };
        }),

      // UI Action: Updates the Quotes tab layout mode (`'list'`, `'table'`, or `'edit'`).
      setQuoteViewMode: (mode) => set({ quoteViewMode: mode }),

      // UI Action: Switches the app between Light and Dark theme modes.
      setThemeMode: (mode) => {
        // Advance the lightweight visual clock before mirroring the durable
        // preference. Storage sanitizing and serialization remain deferred.
        setImmediateThemeMode(mode);
        if (get().themeMode !== mode) {
          set({ themeMode: mode });
        }
      },
      addQuoteSymbol: (symbol) => {
        // UI Action: Appends `symbol` to the Quotes watchlist if not already present.
        const current = get().quoteSymbols;
        if (!current.includes(symbol)) {
          set({ quoteSymbols: [...current, symbol] });
        }
      },

      // UI Action: Removes `symbol` from the Quotes watchlist.
      removeQuoteSymbol: (symbol) => {
        set({ quoteSymbols: get().quoteSymbols.filter((item) => item !== symbol) });
      },

      // UI Action: Replaces the Quotes watchlist symbol array.
      setQuoteSymbols: (symbols) => set({ quoteSymbols: symbols }),

      // UI Action: Switches the active Chart symbol and updates `chartDrawings` labels and per-symbol hidden state.
      setChartSymbol: (symbol) =>
        set((state) => {
          const nextKey = getChartDrawingBucketKey(symbol);
          const nextDrawings = state.chartDrawingRecordsBySymbol[nextKey] ?? [];
          const cachedHidden = chartDrawingsSync.getCachedHiddenForSymbol(symbol);

          return {
            chartSymbol: symbol,
            chartDrawings: getChartDrawingLabels(nextDrawings),
            chartHideAll: typeof cachedHidden === 'boolean' ? cachedHidden : false,
          };
        }),

      // UI Action: Normalizes and updates the active Chart candle timeframe.
      setChartTimeframe: (timeframe) => set({ chartTimeframe: normalizeCandleHistoryTimeframe(timeframe) }),

      // UI Action: Updates the default lot volume used by the Chart quick-trade bar and Order Ticket.
      setTradeVolume: (volume) => {
        // The caller (ChartScreen) already normalizes against the active
        // instrument's bounds (min/max/stepVolume). Re-normalizing here
        // with default bounds (step = 0.01) would silently override
        // instrument-specific step rounding for symbols whose step isn't
        // 0.01 — e.g., a value the caller intended as "1.5 lots on a
        // step=0.5 instrument" stays 1.5, but if the caller passed a
        // raw user input like "0.001" we still need a finite-number
        // safety net. Just clamp to a positive finite number.
        const next = typeof volume === 'number' && Number.isFinite(volume) && volume > 0
          ? volume
          : normalizeTradeVolume(volume);

        if (get().tradeVolume === next) {
          return;
        }
        set({ tradeVolume: next });
      },

      // UI Action: Switches the Chart quick-trade volume control between `'lots'` and `'margin'`.
      setChartTradeVolumeDisplayMode: (mode) => set({ chartTradeVolumeDisplayMode: mode }),

      // UI Action: Updates the Chart series rendering type (normalizing retired `'bars'` to `'candles'`).
      setChartVisualType: (chartType) => set({ chartVisualType: normalizeChartVisualType(chartType) }),

      // UI Action: Quick Volumes toggle — turns chart volume on/off by setting
      // `showTickVolumes = visible` and `showRealVolumes = false` atomically.
      setChartViewportShowVolumePane: (visible) =>
        set((state) => ({
          chartViewportShowVolumePane: visible,
          chartDisplay: {
            ...state.chartDisplay,
            showTickVolumes: visible,
            showRealVolumes: false,
          },
        })),

      // UI Action: Shows or hides the floating Drawing Toolbar on the Chart screen.
      setChartViewportShowDrawingToolbar: (visible) => set({ chartViewportShowDrawingToolbar: visible }),

      // UI Action: Docks the Chart One-Click panel at the bottom (`true`) or top (`false`).
      setChartOneClickPanelAtBottom: (visible) => set({ chartOneClickPanelAtBottom: visible }),

      // UI Action: Locks or unlocks vertical chart scrolling/scaling.
      setChartVerticalScrollingLocked: (locked) => set({ chartVerticalScrollingLocked: locked }),

      // UI Action: Enables or disables automatic vertical price-axis scaling on the Chart.
      setChartAutoScaleEnabled: (enabled) => set({ chartAutoScaleEnabled: enabled }),

      // UI Action: Appends a drawing label to the active chart's `chartDrawings` array.
      addChartDrawing: (drawing) => {
        const list = get().chartDrawings;
        set({ chartDrawings: [...list, drawing] });
      },

      // UI Action: Removes a drawing label from the active chart's `chartDrawings` array.
      removeChartDrawing: (drawing) => {
        set({ chartDrawings: get().chartDrawings.filter((item) => item !== drawing) });
      },

      // UI Action: Sanitizes and saves the drawing array for `symbol`, persists scoped by `(broker_id, account_login, UPPER(symbol))`, and syncs to server.
      setChartDrawingRecordsForSymbol: (symbol, drawings) =>
        set((state) => {
          const bucketKey = getChartDrawingBucketKey(symbol);
          const nextDrawings = sanitizePersistedChartDrawings(drawings);
          const nextRecordsBySymbol: PersistedChartDrawingsBySymbol = {
            ...state.chartDrawingRecordsBySymbol,
            [bucketKey]: nextDrawings,
          };

          lastMutatedDrawingSymbol = symbol;
          lastMutatedDrawingHiddenOverride =
            getChartDrawingBucketKey(state.chartSymbol) === bucketKey
              ? state.chartHideAll
              : undefined;
          persistChartDrawingRecordsBySymbol(nextRecordsBySymbol);

          return {
            chartDrawingRecordsBySymbol: nextRecordsBySymbol,
            chartDrawings: getChartDrawingBucketKey(state.chartSymbol) === bucketKey
              ? getChartDrawingLabels(nextDrawings)
              : state.chartDrawings,
          };
        }),

      // UI Action: Removes a single drawing by `drawingId` from `symbol`'s bucket, persists scoped storage, and syncs to server.
      removeChartDrawingRecordForSymbol: (symbol, drawingId) =>
        set((state) => {
          const bucketKey = getChartDrawingBucketKey(symbol);
          const currentDrawings = state.chartDrawingRecordsBySymbol[bucketKey] ?? [];
          const nextDrawings = currentDrawings.filter((drawing) => drawing.id !== drawingId);
          const nextRecordsBySymbol: PersistedChartDrawingsBySymbol = {
            ...state.chartDrawingRecordsBySymbol,
            [bucketKey]: nextDrawings,
          };

          lastMutatedDrawingSymbol = symbol;
          lastMutatedDrawingHiddenOverride =
            getChartDrawingBucketKey(state.chartSymbol) === bucketKey
              ? state.chartHideAll
              : undefined;
          persistChartDrawingRecordsBySymbol(nextRecordsBySymbol);

          return {
            chartDrawingRecordsBySymbol: nextRecordsBySymbol,
            chartDrawings: getChartDrawingBucketKey(state.chartSymbol) === bucketKey
              ? getChartDrawingLabels(nextDrawings)
              : state.chartDrawings,
          };
        }),

      // UI Action: Clears every drawing for `symbol`, updates scoped storage, and issues server DELETE when authenticated.
      clearChartDrawingRecordsForSymbol: (symbol) =>
        set((state) => {
          const bucketKey = getChartDrawingBucketKey(symbol);
          const nextRecordsBySymbol: PersistedChartDrawingsBySymbol = {
            ...state.chartDrawingRecordsBySymbol,
            [bucketKey]: [],
          };
          const isActiveSymbol = getChartDrawingBucketKey(state.chartSymbol) === bucketKey;

          chartDrawingsSync.syncLocalDrawingsClear(symbol);

          return {
            chartDrawingRecordsBySymbol: nextRecordsBySymbol,
            chartDrawings: isActiveSymbol ? [] : state.chartDrawings,
            ...(isActiveSymbol ? { chartHideAll: false } : {}),
          };
        }),

      // Sync Action: Applies authoritative drawings from server GET, 409 conflict, or /ws/v2 without echoing a PUT back.
      applyRemoteChartDrawingsForSymbol: (symbol, drawings, drawingsHidden) =>
        set((state) => {
          const bucketKey = getChartDrawingBucketKey(symbol);
          const nextDrawings = sanitizePersistedChartDrawings(drawings);
          const nextRecordsBySymbol: PersistedChartDrawingsBySymbol = {
            ...state.chartDrawingRecordsBySymbol,
            [bucketKey]: nextDrawings,
          };
          const isActiveSymbol = getChartDrawingBucketKey(state.chartSymbol) === bucketKey;

          return {
            chartDrawingRecordsBySymbol: nextRecordsBySymbol,
            chartDrawings: isActiveSymbol
              ? getChartDrawingLabels(nextDrawings)
              : state.chartDrawings,
            ...(isActiveSymbol && typeof drawingsHidden === 'boolean'
              ? { chartHideAll: drawingsHidden }
              : {}),
          };
        }),

      // Session Action: Clears in-memory chart drawings immediately on account switch or logout.
      clearChartDrawingsForSessionSwitch: () =>
        set({
          chartDrawingRecordsBySymbol: {},
          chartDrawings: [],
          chartHideAll: false,
        }),

      // UI Action: Locks or unlocks all chart drawings against drag edits on the canvas.
      setChartLockAll: (lock) => set({ chartLockAll: lock }),

      // UI Action: Hides or shows all chart drawings on the active symbol and syncs `drawings_hidden` to the server.
      setChartHideAll: (hide) => {
        const nextHidden = Boolean(hide);
        const activeSymbol = get().chartSymbol;
        set({ chartHideAll: nextHidden });
        if (activeSymbol) {
          chartDrawingsSync.syncLocalDrawingsHidden(activeSymbol, nextHidden);
        }
      },

      // UI Action: Updates a single toggle inside `chartShowOnChart`.
      setChartShowOnChartItem: (key, value) =>
        set((state) => ({
          chartShowOnChart: {
            ...state.chartShowOnChart,
            [key]: value,
          },
        })),

      // UI Action: Shows or hides the collapsible summary details on the History tab.
      setHistorySummaryDetailsVisible: (visible) => set({ historySummaryDetailsVisible: visible }),

      // UI Action: Shows or hides the collapsible account metrics on the Trade tab.
      setTradeSummaryDetailsVisible: (visible) => set({ tradeSummaryDetailsVisible: visible }),

      // UI Action: Updates the chart price source (`'bid'` or `'ask'`).
      setPriceSource: (source) => set({ priceSource: source }),

      // UI Action: Updates the preferred order entry mode (`'Regular'`, `'Risk calculator'`, or `'One-click'`).
      setOpenOrderMode: (mode) => set({ openOrderMode: mode }),

      // UI Action: Enables or disables One-Click trading execution.
      // Turning OFF preserves disclaimer acceptance so re-enabling One-Click
      // for an account that already accepted never re-shows the popup.
      setOneClickAccepted: (accepted) =>
        set((state) => {
          const accountKey = resolveActiveOneClickAccountKey(state);

          if (accepted) {
            return {
              oneClickAccepted: true,
              oneClickDisclaimerAccepted: true,
              ...(accountKey
                ? {
                  oneClickDisclaimerAcceptedByAccount: {
                    ...state.oneClickDisclaimerAcceptedByAccount,
                    [accountKey]: true,
                  },
                  oneClickEnabledByAccount: {
                    ...state.oneClickEnabledByAccount,
                    [accountKey]: true,
                  },
                }
                : {}),
            };
          }

          return {
            oneClickAccepted: false,
            oneClickDisclaimerAccepted:
              state.oneClickDisclaimerAccepted || Boolean(accountKey && state.oneClickDisclaimerAcceptedByAccount[accountKey]),
            ...(accountKey
              ? {
                oneClickEnabledByAccount: {
                  ...state.oneClickEnabledByAccount,
                  [accountKey]: false,
                },
              }
              : {}),
          };
        }),

      // UI Action: Records acceptance of the One-Click trading disclaimer modal.
      // Once an account has accepted, a later `false` must never erase that record.
      setOneClickDisclaimerAccepted: (accepted) =>
        set((state) => {
          const accountKey = resolveActiveOneClickAccountKey(state);

          if (accepted) {
            return {
              oneClickDisclaimerAccepted: true,
              ...(accountKey
                ? {
                  oneClickDisclaimerAcceptedByAccount: {
                    ...state.oneClickDisclaimerAcceptedByAccount,
                    [accountKey]: true,
                  },
                }
                : {}),
            };
          }

          if (accountKey && state.oneClickDisclaimerAcceptedByAccount[accountKey]) {
            return { oneClickDisclaimerAccepted: true };
          }

          return { oneClickDisclaimerAccepted: false };
        }),

      // UI Action: Selects a preset History date filter and clears custom `historyFromMs`/`historyToMs` bounds.
      setHistoryRange: (range) => {
        if (typeof get === 'function') {
          const current = get();
          if (current.historyRange === range && current.historyFromMs === null && current.historyToMs === null) {
            return;
          }
        }
        set({ historyRange: range, historyFromMs: null, historyToMs: null });
      },

      // UI Action: Saves custom History start/end millisecond bounds (and optional range label) in one update.
      setHistoryDateRange: (fromMs, toMs, range) => set({
        historyFromMs: fromMs,
        historyToMs: toMs,
        ...(range !== undefined ? { historyRange: range } : {}),
      }),

      // UI Action: Reconciles a resolved account environment (`'demo'` | `'real'`) if `accountKey` still matches the active signed-in account.
      mergeAccountEnvironmentForAccount: (accountKey, resolved, source) =>
        set((state) => {
          const currentAccountKey = state.isLoggedIn && state.accountDetails?.id && state.brokerId
            ? buildAccountEnvironmentKey(state.brokerId, state.accountDetails.id)
            : '';

          if (
            !accountKey
            || accountKey !== currentAccountKey
            || state.accountEnvironmentKey !== currentAccountKey
          ) {
            return state;
          }

          const merged = mergeAccountEnvironment(
            readCurrentAccountEnvironment(state),
            {
              accountKey,
              resolved,
              source,
              allowInitialFallback: false,
            },
          );

          return merged
            ? toAccountEnvironmentPatch(merged)
            : state;
        }),

      // UI Action: Updates the candidate `brokerId` while logged out; refuses to rebind an already authenticated session.
      setBrokerId: (id) =>
        set((state) => state.isLoggedIn ? state : { brokerId: id }),

      // UI Action: Updates the candidate broker ID, server URL, and logo URL while logged out (preserving same-broker URL/logo when omitted).
      setBrokerConnection: (brokerId, serverUrl = '', logoUrl = '') =>
        set((state) => {
          if (state.isLoggedIn) {
            return state;
          }

          const sameBroker =
            normalizeBrokerConnectionId(state.brokerId) === normalizeBrokerConnectionId(brokerId);

          return {
            brokerId,
            brokerServerUrl: serverUrl || (sameBroker ? state.brokerServerUrl : '') || '',
            brokerLogoUrl: logoUrl || (sameBroker ? state.brokerLogoUrl : '') || '',
          };
        }),

      // Action: Marks whether the initial default watchlist symbols have been seeded.
      setHasSetInitialSymbols: (hasSet) => set({ hasSetInitialSymbols: hasSet }),

      // UI Action: Selects a built-in chart color preset (populating `chartColors`) or marks the
      // scheme as `'custom'` (restoring previously saved `customChartColors` when available, or
      // freezing the caller-provided theme-resolved palette on first entry).
      setChartColorScheme: (scheme, freezeColors) =>
        set((state) => {
          if (scheme === 'custom') {
            if (state.customChartColors) {
              return {
                chartColorScheme: 'custom',
                chartColors: { ...DEFAULT_CHART_COLORS, ...state.customChartColors },
              };
            }
            if (freezeColors) {
              const frozen = { ...DEFAULT_CHART_COLORS, ...freezeColors };
              return {
                chartColorScheme: 'custom',
                chartColors: frozen,
                customChartColors: frozen,
              };
            }
            return { chartColorScheme: 'custom' };
          }

          return {
            chartColorScheme: scheme,
            chartColors: buildChartColorsForScheme(scheme),
          };
        }),

      // UI Action: Updates a single chart color property, switches `chartColorScheme` to `'custom'`,
      // and snapshots the updated palette into `customChartColors` so switching back restores it.
      setChartColor: (key, color) =>
        set((state) => {
          if (state.chartColorScheme === 'custom' && state.chartColors[key] === color) {
            return state;
          }
          const nextColors = { ...state.chartColors, [key]: color };
          return {
            chartColorScheme: 'custom',
            chartColors: nextColors,
            customChartColors: nextColors,
          };
        }),

      // UI Action: Updates a single boolean property inside `chartDisplay`, keeping
      // `chartViewportShowVolumePane` synchronized with tick/real volume toggles.
      setChartDisplaySetting: (key, value) =>
        set((state) => {
          if (state.chartDisplay[key] === value) {
            return state;
          }
          const nextChartDisplay = { ...state.chartDisplay, [key]: value };
          return {
            chartDisplay: nextChartDisplay,
            ...(key === 'showTickVolumes' || key === 'showRealVolumes'
              ? {
                chartViewportShowVolumePane: Boolean(
                  nextChartDisplay.showTickVolumes || nextChartDisplay.showRealVolumes,
                ),
              }
              : {}),
          };
        }),

      // Action: Updates the `hasHydrated` readiness flag.
      setHasHydrated: (hydrated) =>
        set((state) => (state.hasHydrated === hydrated ? state : { hasHydrated: hydrated })),

      // UI Action: Partially updates `accountDetails` while preserving existing runtime credentials if `updates.credentials` is omitted.
      updateAccountDetails: (updates) =>
        set((state) => {
          if (!state.accountDetails) return state;

          return {
            accountDetails: {
              ...state.accountDetails,
              ...updates,
              credentials: updates.credentials ?? state.accountDetails.credentials,
            },
          };
        }),
    }),
    {
      // AsyncStorage key for the persisted user preferences envelope.
      name: 'rtx5-user-preferences-v2',

      // Current schema version passed to `migrate` when upgrading older envelopes.
      version: PREFERENCES_STORAGE_VERSION,

      // Custom storage adapter with auth redaction and post-frame write coalescing.
      storage: userPreferencesStorage,

      // Strip action functions and runtime credentials before persisting.
      partialize: partializeUserPreferences,

      // Upgrade persisted state from older schema versions via `normalizePersistedUserPreferencesState`.
      migrate: (persistedState, version) => normalizePersistedUserPreferencesState(persistedState, version),

      // Normalize persisted state during merge unless `migrate` already produced a normalized snapshot.
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...(persistedState && typeof persistedState === 'object' && normalizedPersistedPreferenceStates.has(persistedState as object)
          ? (persistedState as Partial<PersistedUserPreferencesState>)
          : normalizePersistedUserPreferencesState(persistedState)),
      }),

      // Lifecycle hook invoked when AsyncStorage hydration finishes: syncs theme mode and completes chart drawing restoration.
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error('[UserPreferences] Failed to rehydrate persisted preferences', error);
        }

        // Apply the restored theme mode immediately to all priority visual appliers and retained scenes.
        if (state?.themeMode) {
          setImmediateThemeMode(state.themeMode, { deferRetained: false });
        }

        // Sync persisted trade sound preference into the audio engine immediately on hydration.
        syncTradeSoundsEnabled(state?.tradeSoundsEnabled ?? true);

        // Mark preferences hydrated immediately once the core preferences blob is
        // loaded so Quotes can paint without waiting on potentially large per-symbol
        // chart drawing JSON parsing; drawings merge atomically in the background below.
        state?.setHasHydrated(true);

        // Capture the pre-read drawing map reference so in-flight user edits during startup are preserved.
        // Reading chart drawings AFTER core preferences avoids blocking Android's serial SQLite executor during cold boot.
        const drawingsBeforeRead = state?.chartDrawingRecordsBySymbol ?? {};
        void readChartDrawingRecordsBySymbol()
          .then((storedRecordsBySymbol) => {
            if (!state) return;

            // The disk reader already sanitized every record. Publish the
            // restored map and readiness atomically; per-symbol edit actions
            // would repeatedly serialize/write the entire map during startup.
            useUserPreferences.setState(current => completeChartDrawingHydration(
              current, drawingsBeforeRead, storedRecordsBySymbol,
            ));
          })
          .catch((restoreError) => {
            console.error('[UserPreferences] Failed to restore chart drawing state', restoreError);
            state?.setHasHydrated(true);
          });
      },
    }
  )
);

// Bind the chart drawing sync engine to this store without creating a circular import.
chartDrawingsSync.registerStoreBridge({
  getChartSymbol: () => useUserPreferences.getState().chartSymbol,
  getChartHideAll: () => useUserPreferences.getState().chartHideAll,
  getDrawingsForSymbol: (symbol) =>
    useUserPreferences.getState().chartDrawingRecordsBySymbol[getChartDrawingBucketKey(symbol)] ?? [],
  applyRemoteDrawings: ({ symbol, drawings, drawingsHidden }) => {
    useUserPreferences.getState().applyRemoteChartDrawingsForSymbol(symbol, drawings, drawingsHidden);
  },
  clearInMemoryDrawingsForSessionSwitch: () => {
    useUserPreferences.getState().clearChartDrawingsForSessionSwitch();
  },
});

// Keep UI preferences synchronized whenever `brokerApi` rotates access/refresh tokens.
subscribeActiveBrokerSession((event) => {
  if (event.type !== 'credentials_updated') {
    return;
  }
  const capture = captureActiveBrokerSession();
  if (!capture || !capture.credentials.accessToken) {
    return;
  }
  const current = useUserPreferences.getState();
  const currentCreds = current.accountDetails?.credentials;
  if (
    current.isLoggedIn &&
    (currentCreds?.accessToken !== capture.credentials.accessToken ||
      currentCreds?.refreshToken !== capture.credentials.refreshToken ||
      currentCreds?.expiresAt !== capture.credentials.expiresAt)
  ) {
    current.updateTokens(
      capture.credentials.accessToken,
      capture.credentials.refreshToken,
      capture.credentials.expiresAt,
    );
  }
});
