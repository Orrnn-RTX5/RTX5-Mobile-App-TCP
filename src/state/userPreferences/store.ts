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

// Defaults and migration helpers for the Chart "Show on chart" overlay settings.
import {
  DEFAULT_CHART_SHOW_ON_CHART,
  buildChartShowOnChartSettingsFromLegacy,
  hasLegacyChartShowOnChartDefaults,
  normalizeChartShowOnChartSettings,
  type ChartShowOnChartSettings,
} from '../../features/chart/chartShowOnChart';

// Sanitization and bucket-key helpers for persisted per-symbol chart drawings & indicators.
import {
  type ChartPersistenceTenant,
  type PersistedChartDrawingsBySymbol,
  type PersistedChartIndicator,
  type PersistedChartIndicatorsBySymbol,
  buildScopedChartBucketKey,
  getChartDrawingBucketKey,
  getChartDrawingLabels,
  getChartTenantScopePrefix,
  mergeTenantSymbolRecordsIntoScopedMap,
  migrateLegacyScopedRecords,
  normalizeChartPersistenceTenant,
  projectTenantRecordsBySymbol,
  sanitizePersistedChartDrawings,
  sanitizePersistedChartIndicators,
} from '../../features/chart/drawingPersistence';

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
  ORRNN_DEMO_PUBLIC_BROKER_ID,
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

// Auth persistence helpers that strip secrets, inject runtime credentials, or fail closed on restore error.
import {
  failClosedPersistedAuthState,
  injectRuntimeCredentials,
  sanitizePreferenceAuthStorageValue,
} from './authPersistence';

// Priority-aware theme clock setter that paints navigation/drawer chrome before background persistence.
import { setImmediateThemeMode } from '../themeMode';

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
  | 'setChartDrawings'
  | 'setChartDrawingRecordsForSymbol'
  | 'removeChartDrawingRecordForSymbol'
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
>;

// Buffer of latest un-flushed preference snapshots keyed by storage name (`'rtx5-user-preferences-v2'`).
const pendingPreferenceWrites = new Map<string, StorageValue<PersistedUserPreferencesState>>();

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
const PREFERENCES_STORAGE_VERSION = 23;

// Dedicated AsyncStorage key storing per-symbol chart drawing geometry records.
const CHART_DRAWING_RECORDS_STORAGE_KEY = 'rtx5-chart-drawing-records-v1';

// Dedicated AsyncStorage key storing per-(tenant, symbol) chart indicator configurations.
const CHART_INDICATOR_RECORDS_STORAGE_KEY = 'rtx5-chart-indicator-records-v1';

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
  value === 'green_on_black' || value === 'black_on_white' || value === 'yellow_on_black' || value === 'custom';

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

// Multi-tenant in-memory mirrors keyed by `${brokerId.toLowerCase()}::${accountLogin}::${symbol}`.
// Stored on disk under `CHART_DRAWING_RECORDS_STORAGE_KEY` and `CHART_INDICATOR_RECORDS_STORAGE_KEY`
// so switching accounts or logging out never leaks or erases another tenant's chart setup.
let scopedChartDrawingRecordsByKey: PersistedChartDrawingsBySymbol = {};
let scopedChartIndicatorRecordsByKey: PersistedChartIndicatorsBySymbol = {};

// Tracks scoped `${brokerId.toLowerCase()}::${accountLogin}::${symbol}` buckets written in memory
// before async cold-start disk hydration finishes so disk reads never clobber live edits.
const touchedScopedDrawingBuckets = new Set<string>();
const touchedScopedIndicatorBuckets = new Set<string>();

// Shared cold-start read promises kicked off in `userPreferencesStorage.getItem` before awaiting preferences JSON.
let initialRawChartDrawingRecordsReadPromise: Promise<string | null> | null = null;
let initialRawChartIndicatorRecordsReadPromise: Promise<string | null> | null = null;
let initialChartDrawingRecordsReadPromise: Promise<PersistedChartDrawingsBySymbol> | null = null;
let initialChartIndicatorRecordsReadPromise: Promise<PersistedChartIndicatorsBySymbol> | null = null;

// Subscribers notified whenever tenant-scoped persisted chart indicators change or hydrate.
const chartIndicatorRecordListeners = new Set<() => void>();

function notifyChartIndicatorListeners(): void {
  for (const listener of chartIndicatorRecordListeners) {
    try {
      listener();
    } catch (error) {
      console.error('[UserPreferences] Chart indicator listener failed', error);
    }
  }
}

function getTenantFromPreferencesSnapshot(snapshot: {
  isLoggedIn?: boolean;
  brokerId?: string | null;
  accountDetails?: { id?: string | null } | null;
} | null | undefined): ChartPersistenceTenant | null {
  if (!snapshot?.isLoggedIn) {
    return null;
  }

  const brokerId = asString(snapshot.brokerId);
  const accountLogin = asString(snapshot.accountDetails?.id);
  if (!brokerId || !accountLogin) {
    return null;
  }

  return normalizeChartPersistenceTenant({ brokerId, accountLogin });
}

function areSameChartPersistenceTenants(
  left: Partial<ChartPersistenceTenant> | null | undefined,
  right: Partial<ChartPersistenceTenant> | null | undefined,
): boolean {
  return getChartTenantScopePrefix(left) === getChartTenantScopePrefix(right);
}

function mergeDiskScopedRecordsPreservingTouched<T>(
  currentScoped: Readonly<Record<string, T[]>>,
  diskScoped: Readonly<Record<string, T[]>>,
  touchedScopedKeys: ReadonlySet<string>,
): Record<string, T[]> {
  const merged: Record<string, T[]> = { ...diskScoped };

  for (const touchedKey of touchedScopedKeys) {
    if (Object.prototype.hasOwnProperty.call(currentScoped, touchedKey)) {
      merged[touchedKey] = currentScoped[touchedKey];
    }
  }

  return merged;
}

function hasNonEmptyScopedRecordEntries<T>(
  recordsByScopedKey: Readonly<Record<string, T[]>>,
): boolean {
  return Object.values(recordsByScopedKey).some((items) => items.length > 0);
}

async function readScopedRecordsFromStorage<T>(options: {
  storageKey: string;
  label: string;
  tenantOverride?: Partial<ChartPersistenceTenant> | null;
  prestartedRawReadPromise?: Promise<string | null> | null;
  fallbackRawRecords?: unknown;
  sanitizeItems: (value: unknown) => T[];
  getCurrentScopedMap: () => Readonly<Record<string, T[]>>;
  setCurrentScopedMap: (next: Record<string, T[]>) => void;
  touchedScopedKeys: ReadonlySet<string>;
}): Promise<Record<string, T[]>> {
  try {
    const value = await (options.prestartedRawReadPromise ?? AsyncStorage.getItem(options.storageKey));
    const targetTenant = options.tenantOverride !== undefined
      ? normalizeChartPersistenceTenant(options.tenantOverride)
      : getTenantFromPreferencesSnapshot(useUserPreferences.getState());

    if (value !== null) {
      const parsedRaw = JSON.parse(value);
      const { recordsByScopedKey: diskScopedRecords, migratedLegacyKeys } = migrateLegacyScopedRecords(
        parsedRaw,
        targetTenant,
        options.sanitizeItems,
      );
      const mergedScoped = mergeDiskScopedRecordsPreservingTouched(
        options.getCurrentScopedMap(),
        diskScopedRecords,
        options.touchedScopedKeys,
      );
      options.setCurrentScopedMap(mergedScoped);

      const hadUnflushedDiskEntriesDuringTouchedEdit =
        options.touchedScopedKeys.size > 0 &&
        Object.keys(diskScopedRecords).some((key) => !options.touchedScopedKeys.has(key));
      if (migratedLegacyKeys || hadUnflushedDiskEntriesDuringTouchedEdit) {
        void AsyncStorage.setItem(options.storageKey, JSON.stringify(mergedScoped)).catch((writeError) => {
          console.error(`[UserPreferences] Failed to persist migrated ${options.label}`, writeError);
        });
      }

      return projectTenantRecordsBySymbol(mergedScoped, targetTenant);
    }

    if (options.fallbackRawRecords !== undefined) {
      const { recordsByScopedKey: fallbackScoped, migratedLegacyKeys } = migrateLegacyScopedRecords(
        options.fallbackRawRecords,
        targetTenant,
        options.sanitizeItems,
      );
      if (Object.keys(fallbackScoped).length > 0) {
        const mergedScoped = mergeDiskScopedRecordsPreservingTouched(
          options.getCurrentScopedMap(),
          fallbackScoped,
          options.touchedScopedKeys,
        );
        options.setCurrentScopedMap(mergedScoped);

        if (hasNonEmptyScopedRecordEntries(mergedScoped) || migratedLegacyKeys) {
          void AsyncStorage.setItem(options.storageKey, JSON.stringify(mergedScoped)).catch((writeError) => {
            console.error(`[UserPreferences] Failed to persist migrated ${options.label}`, writeError);
          });
        }

        return projectTenantRecordsBySymbol(mergedScoped, targetTenant);
      }
    }

    const preservedOnly = mergeDiskScopedRecordsPreservingTouched(
      options.getCurrentScopedMap(),
      {},
      options.touchedScopedKeys,
    );
    options.setCurrentScopedMap(preservedOnly);
    return projectTenantRecordsBySymbol(preservedOnly, targetTenant);
  } catch (error) {
    console.error(`[UserPreferences] Ignoring invalid persisted ${options.label}`, error);
    void AsyncStorage.removeItem(options.storageKey).catch((removeError) => {
      console.error(`[UserPreferences] Failed to clear invalid persisted ${options.label}`, removeError);
    });

    return {};
  }
}

// Asynchronously persists the active tenant's per-symbol chart drawings into the multi-tenant AsyncStorage map.
function persistChartDrawingRecordsBySymbol(
  recordsBySymbol: PersistedChartDrawingsBySymbol,
  tenantOverride?: Partial<ChartPersistenceTenant> | null,
): void {
  const targetTenant = tenantOverride !== undefined
    ? tenantOverride
    : getTenantFromPreferencesSnapshot(useUserPreferences.getState());
  scopedChartDrawingRecordsByKey = mergeTenantSymbolRecordsIntoScopedMap(
    scopedChartDrawingRecordsByKey,
    targetTenant,
    recordsBySymbol,
  );
  void AsyncStorage.setItem(
    CHART_DRAWING_RECORDS_STORAGE_KEY,
    JSON.stringify(scopedChartDrawingRecordsByKey),
  ).catch((error) => {
    console.error('[UserPreferences] Failed to persist chart drawings', error);
  });
}

// Reads and migrates the multi-tenant chart drawings map from AsyncStorage, projecting only `tenantOverride` (or active tenant).
async function readChartDrawingRecordsBySymbol(
  tenantOverride?: Partial<ChartPersistenceTenant> | null,
  prestartedRawReadPromise?: Promise<string | null> | null,
  fallbackRawRecords?: unknown,
): Promise<PersistedChartDrawingsBySymbol> {
  return readScopedRecordsFromStorage({
    storageKey: CHART_DRAWING_RECORDS_STORAGE_KEY,
    label: 'chart drawings',
    tenantOverride,
    prestartedRawReadPromise,
    fallbackRawRecords,
    sanitizeItems: sanitizePersistedChartDrawings,
    getCurrentScopedMap: () => scopedChartDrawingRecordsByKey,
    setCurrentScopedMap: (next) => {
      scopedChartDrawingRecordsByKey = next;
    },
    touchedScopedKeys: touchedScopedDrawingBuckets,
  });
}

// Asynchronously persists the active tenant's per-symbol chart indicator configurations into multi-tenant AsyncStorage.
function persistChartIndicatorRecordsBySymbol(
  recordsBySymbol: PersistedChartIndicatorsBySymbol,
  tenantOverride?: Partial<ChartPersistenceTenant> | null,
): void {
  const targetTenant = tenantOverride !== undefined
    ? tenantOverride
    : getTenantFromPreferencesSnapshot(useUserPreferences.getState());
  scopedChartIndicatorRecordsByKey = mergeTenantSymbolRecordsIntoScopedMap(
    scopedChartIndicatorRecordsByKey,
    targetTenant,
    recordsBySymbol,
  );
  void AsyncStorage.setItem(
    CHART_INDICATOR_RECORDS_STORAGE_KEY,
    JSON.stringify(scopedChartIndicatorRecordsByKey),
  ).catch((error) => {
    console.error('[UserPreferences] Failed to persist chart indicators', error);
  });
}

// Reads and migrates tenant-scoped chart indicator records from AsyncStorage, projecting only the active tenant.
export async function readChartIndicatorRecordsBySymbol(
  tenantOverride?: Partial<ChartPersistenceTenant> | null,
  prestartedRawReadPromise?: Promise<string | null> | null,
): Promise<PersistedChartIndicatorsBySymbol> {
  return readScopedRecordsFromStorage({
    storageKey: CHART_INDICATOR_RECORDS_STORAGE_KEY,
    label: 'chart indicators',
    tenantOverride,
    prestartedRawReadPromise,
    sanitizeItems: sanitizePersistedChartIndicators,
    getCurrentScopedMap: () => scopedChartIndicatorRecordsByKey,
    setCurrentScopedMap: (next) => {
      scopedChartIndicatorRecordsByKey = next;
    },
    touchedScopedKeys: touchedScopedIndicatorBuckets,
  });
}

/** Returns the active authenticated (or guest) tenant's symbol-keyed persisted indicator map. */
export function getActiveChartIndicatorRecordsBySymbol(): PersistedChartIndicatorsBySymbol {
  const activeTenant = getTenantFromPreferencesSnapshot(useUserPreferences.getState());
  return projectTenantRecordsBySymbol(scopedChartIndicatorRecordsByKey, activeTenant);
}

/** Returns sanitized persisted indicators for `symbol` under the active `(brokerId, accountLogin)` tenant. */
export function getChartIndicatorRecordsForSymbol(symbol: string): PersistedChartIndicator[] {
  const bucketKey = getChartDrawingBucketKey(symbol);
  return getActiveChartIndicatorRecordsBySymbol()[bucketKey] ?? [];
}

/** Replaces persisted indicators for `symbol` strictly under the active `(brokerId, accountLogin)` tenant. */
export function setChartIndicatorRecordsForSymbol(
  symbol: string,
  indicators: PersistedChartIndicator[],
): void {
  const bucketKey = getChartDrawingBucketKey(symbol);
  const nextIndicators = sanitizePersistedChartIndicators(indicators);
  const activeTenant = getTenantFromPreferencesSnapshot(useUserPreferences.getState());
  touchedScopedIndicatorBuckets.add(buildScopedChartBucketKey(activeTenant, bucketKey));

  const nextRecordsBySymbol: PersistedChartIndicatorsBySymbol = {
    ...projectTenantRecordsBySymbol(scopedChartIndicatorRecordsByKey, activeTenant),
    [bucketKey]: nextIndicators,
  };
  persistChartIndicatorRecordsBySymbol(nextRecordsBySymbol, activeTenant);
  notifyChartIndicatorListeners();
}

/** Removes a persisted indicator instance from `symbol` under the active `(brokerId, accountLogin)` tenant. */
export function removeChartIndicatorRecordForSymbol(
  symbol: string,
  indicatorInstanceId: string,
): void {
  const bucketKey = getChartDrawingBucketKey(symbol);
  const activeTenant = getTenantFromPreferencesSnapshot(useUserPreferences.getState());
  const currentForTenant = projectTenantRecordsBySymbol(scopedChartIndicatorRecordsByKey, activeTenant);
  const nextIndicators = (currentForTenant[bucketKey] ?? []).filter(
    (indicator) => indicator.id !== indicatorInstanceId,
  );
  touchedScopedIndicatorBuckets.add(buildScopedChartBucketKey(activeTenant, bucketKey));

  persistChartIndicatorRecordsBySymbol(
    {
      ...currentForTenant,
      [bucketKey]: nextIndicators,
    },
    activeTenant,
  );
  notifyChartIndicatorListeners();
}

/** Subscribes to tenant-scoped indicator changes and returns an unsubscribe callback. */
export function subscribeChartIndicatorRecords(listener: () => void): () => void {
  chartIndicatorRecordListeners.add(listener);
  return () => {
    chartIndicatorRecordListeners.delete(listener);
  };
}

/** Resets module-level tenant persistence caches (intended solely for deterministic unit test isolation). */
export function resetScopedChartPersistenceCacheForTests(): void {
  scopedChartDrawingRecordsByKey = {};
  scopedChartIndicatorRecordsByKey = {};
  touchedScopedDrawingBuckets.clear();
  touchedScopedIndicatorBuckets.clear();
  initialRawChartDrawingRecordsReadPromise = null;
  initialRawChartIndicatorRecordsReadPromise = null;
  initialChartDrawingRecordsReadPromise = null;
  initialChartIndicatorRecordsReadPromise = null;
}

function getHydrationDrawingBaseline(
  current: UserPreferencesState,
  hydratedTenant: ChartPersistenceTenant | null,
  drawingsBeforeRead: PersistedChartDrawingsBySymbol,
): PersistedChartDrawingsBySymbol {
  return areSameChartPersistenceTenants(getTenantFromPreferencesSnapshot(current), hydratedTenant)
    ? drawingsBeforeRead
    : {};
}

function resolveHydratedDrawingsForCurrentTenant(
  current: UserPreferencesState,
  hydratedTenant: ChartPersistenceTenant | null,
  storedRecordsBySymbol: PersistedChartDrawingsBySymbol,
): PersistedChartDrawingsBySymbol {
  const currentTenant = getTenantFromPreferencesSnapshot(current);
  if (areSameChartPersistenceTenants(currentTenant, hydratedTenant)) {
    return storedRecordsBySymbol;
  }
  return projectTenantRecordsBySymbol(scopedChartDrawingRecordsByKey, currentTenant);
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

  const chartSymbol = asString(state.chartSymbol, 'GBPUSD');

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
      (version ?? 0) < PREFERENCES_STORAGE_VERSION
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

  // Normalize `chartDisplay` flags and migrate legacy `showClosedPositions` into `showTradeHistory`.
  const nextChartDisplay = normalizeChartDisplay(state.chartDisplay);
  const persistedChartDisplay = asRecord(state.chartDisplay);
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

  // Scope embedded drawing records strictly to the verified signed-in tenant (or guest when logged out)
  // so legacy unscoped or foreign-account drawings never leak across accounts.
  const activeTenant = isLoggedIn && accountDetails?.id && brokerId
    ? normalizeChartPersistenceTenant({ brokerId, accountLogin: accountDetails.id })
    : null;
  const authFailedClosed = state.isLoggedIn === true && !isLoggedIn;
  const { recordsByScopedKey: scopedDrawingsFromPrefs } = migrateLegacyScopedRecords(
    state.chartDrawingRecordsBySymbol,
    activeTenant,
    sanitizePersistedChartDrawings,
  );
  const nextDrawingRecordsBySymbol = projectTenantRecordsBySymbol(
    scopedDrawingsFromPrefs,
    activeTenant,
  );
  const activeDrawingLabels = getChartDrawingLabels(
    nextDrawingRecordsBySymbol[getChartDrawingBucketKey(chartSymbol)] ?? [],
  );

  // Return the fully normalized persisted state ready to merge into `useUserPreferences`.
  return {
    themeMode: isThemeMode(state.themeMode) ? state.themeMode : 'dark',
    quoteSymbols: asStringArray(state.quoteSymbols),
    quoteViewMode: isQuoteViewMode(state.quoteViewMode) ? state.quoteViewMode : 'list',
    chartSymbol,
    chartTimeframe: normalizeCandleHistoryTimeframe(state.chartTimeframe),
    tradeVolume: normalizeTradeVolume(state.tradeVolume ?? DEFAULT_TRADE_VOLUME),
    chartTradeVolumeDisplayMode: isChartTradeVolumeDisplayMode(state.chartTradeVolumeDisplayMode)
      ? state.chartTradeVolumeDisplayMode
      : 'lots',
    chartVisualType: normalizeChartVisualType(state.chartVisualType),
    chartViewportShowVolumePane: nextChartViewportShowVolumePane,
    chartViewportShowDrawingToolbar: asBoolean(state.chartViewportShowDrawingToolbar, false),
    chartOneClickPanelAtBottom: asBoolean(state.chartOneClickPanelAtBottom, true),
    chartVerticalScrollingLocked: asBoolean(state.chartVerticalScrollingLocked, false),
    chartAutoScaleEnabled: asBoolean(state.chartAutoScaleEnabled, false),
    chartDrawings: activeDrawingLabels.length > 0
      ? activeDrawingLabels
      : (authFailedClosed || Object.keys(scopedDrawingsFromPrefs).length > 0)
        ? []
        : asStringArray(state.chartDrawings),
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

    // One-click trading is the product default. An explicitly persisted false
    // still wins, so a user who turns it off keeps the Order Ticket flow after
    // every restart.
    oneClickAccepted: asBoolean(state.oneClickAccepted, true),
    oneClickDisclaimerAccepted: asBoolean(state.oneClickDisclaimerAccepted, false),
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
    chartDisplay: nextChartDisplay,
    language: normalizeLanguageCode(state.language),
  };
}

// Drains `pendingPreferenceWrites`, coalesces rapid updates per storage key, strips auth secrets, and writes to AsyncStorage.
function flushPendingPreferenceWrites() {
  // Clear scheduled flags and cancel the 100 ms fallback timer since we are flushing now.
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

/** Waits until the current preference snapshot has reached AsyncStorage. */
export const flushUserPreferencesPersistence = (): Promise<void> =>
  flushPendingPreferenceWrites();

// Schedules `flushPendingPreferenceWrites` to run after the current UI animation frame (plus a 100 ms background timer).
function schedulePreferenceWriteFlush() {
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
}

// Custom Zustand `PersistStorage` adapter that sanitizes auth tokens, migrates legacy credentials, and coalesces writes.
const userPreferencesStorage: PersistStorage<PersistedUserPreferencesState, void> = {
  // Reads persisted preferences on cold start, migrates legacy tokens to SecureStore, and re-attaches runtime credentials.
  getItem: async (name) => {
    try {
      // Kick off separate chart-drawings & chart-indicators disk reads in parallel with the main preferences read.
      if (!initialRawChartDrawingRecordsReadPromise) {
        initialRawChartDrawingRecordsReadPromise = AsyncStorage.getItem(CHART_DRAWING_RECORDS_STORAGE_KEY);
      }
      if (!initialRawChartIndicatorRecordsReadPromise) {
        initialRawChartIndicatorRecordsReadPromise = AsyncStorage.getItem(CHART_INDICATOR_RECORDS_STORAGE_KEY);
      }

      // Read the raw JSON string from AsyncStorage; return `null` on a clean install.
      const value = await AsyncStorage.getItem(name);
      if (!value) {
        if (!initialChartDrawingRecordsReadPromise) {
          initialChartDrawingRecordsReadPromise = readChartDrawingRecordsBySymbol(
            null,
            initialRawChartDrawingRecordsReadPromise,
          );
        }
        if (!initialChartIndicatorRecordsReadPromise) {
          initialChartIndicatorRecordsReadPromise = readChartIndicatorRecordsBySymbol(
            null,
            initialRawChartIndicatorRecordsReadPromise,
          );
        }
        initialRawChartDrawingRecordsReadPromise = null;
        initialRawChartIndicatorRecordsReadPromise = null;
        return null;
      }

      // Parse the persisted `{ state, version }` envelope and run the auth secret sanitizer.
      const parsed = JSON.parse(value) as StorageValue<PersistedUserPreferencesState>;
      const authSnapshot = sanitizePreferenceAuthStorageValue(parsed);
      let persistedStorageValue = authSnapshot.sanitizedStorageValue;
      let runtimeStorageValue = persistedStorageValue;
      let verifiedStartupTenant: ChartPersistenceTenant | null = null;
      let didFailClosedRewrite = false;

      // If the persisted state was logged in with a valid account identity and broker ID, restore or migrate SecureStore credentials.
      if (
        authSnapshot.shouldRestoreAuthenticatedSession &&
        authSnapshot.accountIdentity &&
        authSnapshot.brokerId
      ) {
        const bundle = await migrateLegacyAuthSessionCredentials({
          brokerId: authSnapshot.brokerId,
          accountLogin: authSnapshot.accountIdentity.id,
          credentials: authSnapshot.legacyCredentials,
        }).catch(async (error) => {
          console.error('[UserPreferences] Secure auth restore failed closed', error);
          return null;
        });

        if (bundle) {
          verifiedStartupTenant = normalizeChartPersistenceTenant({
            brokerId: authSnapshot.brokerId,
            accountLogin: authSnapshot.accountIdentity.id,
          });
          // Inject verified credentials into the in-memory hydration envelope only.
          runtimeStorageValue = injectRuntimeCredentials(
            persistedStorageValue,
            bundle,
            authSnapshot.accountIdentity,
          );
        } else {
          // Secure credential restore failed: reset persisted and runtime auth/environment fields to logged-out defaults.
          persistedStorageValue = failClosedPersistedAuthState(persistedStorageValue);
          runtimeStorageValue = persistedStorageValue;
          didFailClosedRewrite = true;
        }
      } else {
        // Incomplete session metadata or orphaned legacy tokens: fail closed so partial auth state never hydrates.
        if (authSnapshot.shouldRestoreAuthenticatedSession || authSnapshot.legacyCredentials) {
          persistedStorageValue = failClosedPersistedAuthState(persistedStorageValue);
          runtimeStorageValue = persistedStorageValue;
          didFailClosedRewrite = true;
        }

        // A SecureStore manifest + credential bundle is the cold-start session
        // authority. Missing/stale plain preferences must not erase it; the
        // broker session coordinator validates that secure pair after hydration.
      }

      const rawPrefsState = asRecord(persistedStorageValue.state);
      const { recordsByScopedKey: seededDrawingsFromPrefs } = migrateLegacyScopedRecords(
        rawPrefsState.chartDrawingRecordsBySymbol,
        verifiedStartupTenant,
        sanitizePersistedChartDrawings,
      );
      if (Object.keys(seededDrawingsFromPrefs).length > 0) {
        scopedChartDrawingRecordsByKey = mergeDiskScopedRecordsPreservingTouched(
          scopedChartDrawingRecordsByKey,
          seededDrawingsFromPrefs,
          touchedScopedDrawingBuckets,
        );
      }
      if (!initialChartDrawingRecordsReadPromise) {
        initialChartDrawingRecordsReadPromise = readChartDrawingRecordsBySymbol(
          verifiedStartupTenant,
          initialRawChartDrawingRecordsReadPromise,
          rawPrefsState.chartDrawingRecordsBySymbol,
        );
      }
      if (!initialChartIndicatorRecordsReadPromise) {
        initialChartIndicatorRecordsReadPromise = readChartIndicatorRecordsBySymbol(
          verifiedStartupTenant,
          initialRawChartIndicatorRecordsReadPromise,
        );
      }
      initialRawChartDrawingRecordsReadPromise = null;
      initialRawChartIndicatorRecordsReadPromise = null;

      // If legacy secrets were stripped or fail-closed state altered the envelope, overwrite the plain AsyncStorage blob immediately.
      if (authSnapshot.containedAuthSecrets || didFailClosedRewrite) {
        try {
          await AsyncStorage.setItem(name, JSON.stringify(persistedStorageValue));
        } catch (rewriteError) {
          // If a token-bearing legacy blob cannot be rewritten safely, remove
          // the whole preference blob rather than leave credentials in place.
          await AsyncStorage.removeItem(name).catch(() => undefined);
          throw rewriteError;
        }
      }

      return runtimeStorageValue as StorageValue<PersistedUserPreferencesState>;
    } catch (error) {
      initialRawChartDrawingRecordsReadPromise = null;
      initialRawChartIndicatorRecordsReadPromise = null;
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
  const activeTenant = getTenantFromPreferencesSnapshot(state);
  const shouldSyncActiveTenantDrawings =
    state.hasHydrated || Object.keys(state.chartDrawingRecordsBySymbol).length > 0;
  const scopedChartDrawingRecords = shouldSyncActiveTenantDrawings
    ? mergeTenantSymbolRecordsIntoScopedMap(
        scopedChartDrawingRecordsByKey,
        activeTenant,
        state.chartDrawingRecordsBySymbol,
      )
    : scopedChartDrawingRecordsByKey;

  return {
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
    chartDrawings: state.chartDrawings,
    chartDrawingRecordsBySymbol: scopedChartDrawingRecords,
    chartLockAll: state.chartLockAll,
    chartHideAll: state.chartHideAll,
    chartShowOnChart: state.chartShowOnChart,
    historySummaryDetailsVisible: state.historySummaryDetailsVisible,
    tradeSummaryDetailsVisible: state.tradeSummaryDetailsVisible,
    priceSource: state.priceSource,
    openOrderMode: state.openOrderMode,
    oneClickAccepted: state.oneClickAccepted,
    oneClickDisclaimerAccepted: state.oneClickDisclaimerAccepted,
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
    chartDisplay: state.chartDisplay,
    language: state.language,
  };
}

export const useUserPreferences = create<UserPreferencesState>()(
  persist(
    (set, get) => ({
      // UI: Flip to `true` once AsyncStorage preferences and chart drawings have finished hydrating.
      hasHydrated: false,

      // UI: Default to Dark Mode terminal palette on first launch.
      themeMode: 'dark' as ThemeMode,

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

      // UI: Enable One-Click trading by default.
      oneClickAccepted: true,

      // UI: Require one-time acceptance of the One-Click disclaimer modal (`false` initially).
      oneClickDisclaimerAccepted: false,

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

      // UI: Default chart overlay visibility flags.
      chartDisplay: DEFAULT_CHART_DISPLAY_SETTINGS,

      // UI: Default interface language (`'en'`).
      language: 'en' as LanguageCode,

      // UI Action: Normalizes and updates the active interface language code.
      setLanguage: (lang) => set({ language: normalizeLanguageCode(lang) }),

      // UI Action: Commits a newly authenticated session, broker connection metadata, and initial Demo/Real environment state.
      login: (id, name, server, tokens, brokerId, brokerConnection) => {
        set((state) => {
          const nextBrokerId = brokerId || state.brokerId || '';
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

          const sameAccount = String(state.accountDetails?.id ?? '') === String(id);
          const previousTenant = getTenantFromPreferencesSnapshot(state);
          if (state.hasHydrated || Object.keys(state.chartDrawingRecordsBySymbol).length > 0) {
            scopedChartDrawingRecordsByKey = mergeTenantSymbolRecordsIntoScopedMap(
              scopedChartDrawingRecordsByKey,
              previousTenant,
              state.chartDrawingRecordsBySymbol,
            );
          }
          const nextTenant = normalizeChartPersistenceTenant({
            brokerId: nextBrokerId,
            accountLogin: asString(id),
          });
          const sameTenant = areSameChartPersistenceTenants(previousTenant, nextTenant);
          const nextDrawingRecordsBySymbol = sameTenant
            ? state.chartDrawingRecordsBySymbol
            : projectTenantRecordsBySymbol(scopedChartDrawingRecordsByKey, nextTenant);
          const nextDrawingLabels = sameTenant
            ? state.chartDrawings
            : getChartDrawingLabels(
                nextDrawingRecordsBySymbol[getChartDrawingBucketKey(state.chartSymbol)] ?? [],
              );

          return {
            isLoggedIn: true,
            ...(sameAccount
              ? {}
              : {
                  oneClickAccepted: true,
                  oneClickDisclaimerAccepted: false,
                }),
            ...toAccountEnvironmentPatch(accountEnvironment),

            // Persist brokerId atomically with login to prevent race conditions.
            // Falls back to existing brokerId if not provided (e.g., for register flow).
            brokerId: nextBrokerId,
            brokerServerUrl: nextServerUrl,
            brokerLogoUrl: nextLogoUrl,
            chartDrawingRecordsBySymbol: nextDrawingRecordsBySymbol,
            chartDrawings: nextDrawingLabels,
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
        notifyChartIndicatorListeners();
      },

      // UI Action: Clears signed-in session state, account environment badges, and watchlist while keeping broker selection for next login.
      logout: () => {
        // Preserve the broker selection for a convenient next login, keep cached
        // per-account drawings/indicators isolated on disk, and reset active UI
        // state to the guest scope.
        set((state) => {
          const previousTenant = getTenantFromPreferencesSnapshot(state);
          if (state.hasHydrated || Object.keys(state.chartDrawingRecordsBySymbol).length > 0) {
            scopedChartDrawingRecordsByKey = mergeTenantSymbolRecordsIntoScopedMap(
              scopedChartDrawingRecordsByKey,
              previousTenant,
              state.chartDrawingRecordsBySymbol,
            );
          }
          const guestDrawingRecordsBySymbol = projectTenantRecordsBySymbol(
            scopedChartDrawingRecordsByKey,
            null,
          );
          const guestDrawingLabels = getChartDrawingLabels(
            guestDrawingRecordsBySymbol[getChartDrawingBucketKey(state.chartSymbol)] ?? [],
          );

          return {
            isLoggedIn: false,
            accountDetails: null,
            accountType: 'unknown',
            accountEnvironmentSource: 'unknown',
            accountEnvironmentKey: '',
            isDemoAccount: false,
            oneClickAccepted: true,
            oneClickDisclaimerAccepted: false,
            quoteSymbols: [],
            hasSetInitialSymbols: false,
            chartDrawingRecordsBySymbol: guestDrawingRecordsBySymbol,
            chartDrawings: guestDrawingLabels,
          };
        });
        notifyChartIndicatorListeners();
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

      // UI Action: Switches the active Chart symbol and updates `chartDrawings` labels to match that symbol's drawing bucket.
      setChartSymbol: (symbol) =>
        set((state) => {
          const nextKey = getChartDrawingBucketKey(symbol);
          const nextDrawings = state.chartDrawingRecordsBySymbol[nextKey] ?? [];

          return {
            chartSymbol: symbol,
            chartDrawings: getChartDrawingLabels(nextDrawings),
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

      // UI Action: Replaces the active chart's `chartDrawings` label array.
      setChartDrawings: (drawings) => set({ chartDrawings: drawings }),

      // UI Action: Sanitizes and saves the drawing array for `symbol`, persists to tenant-scoped AsyncStorage, and updates active labels if `symbol` is active.
      setChartDrawingRecordsForSymbol: (symbol, drawings) =>
        set((state) => {
          const bucketKey = getChartDrawingBucketKey(symbol);
          const nextDrawings = sanitizePersistedChartDrawings(drawings);
          const nextRecordsBySymbol: PersistedChartDrawingsBySymbol = {
            ...state.chartDrawingRecordsBySymbol,
            [bucketKey]: nextDrawings,
          };
          const activeTenant = getTenantFromPreferencesSnapshot(state);
          touchedScopedDrawingBuckets.add(buildScopedChartBucketKey(activeTenant, bucketKey));

          persistChartDrawingRecordsBySymbol(nextRecordsBySymbol);

          return {
            chartDrawingRecordsBySymbol: nextRecordsBySymbol,
            chartDrawings: getChartDrawingBucketKey(state.chartSymbol) === bucketKey
              ? getChartDrawingLabels(nextDrawings)
              : state.chartDrawings,
          };
        }),

      // UI Action: Removes a single drawing by `drawingId` from `symbol`'s bucket, persists to tenant-scoped AsyncStorage, and updates active labels.
      removeChartDrawingRecordForSymbol: (symbol, drawingId) =>
        set((state) => {
          const bucketKey = getChartDrawingBucketKey(symbol);
          const currentDrawings = state.chartDrawingRecordsBySymbol[bucketKey] ?? [];
          const nextDrawings = currentDrawings.filter((drawing) => drawing.id !== drawingId);
          const nextRecordsBySymbol: PersistedChartDrawingsBySymbol = {
            ...state.chartDrawingRecordsBySymbol,
            [bucketKey]: nextDrawings,
          };
          const activeTenant = getTenantFromPreferencesSnapshot(state);
          touchedScopedDrawingBuckets.add(buildScopedChartBucketKey(activeTenant, bucketKey));

          persistChartDrawingRecordsBySymbol(nextRecordsBySymbol);

          return {
            chartDrawingRecordsBySymbol: nextRecordsBySymbol,
            chartDrawings: getChartDrawingBucketKey(state.chartSymbol) === bucketKey
              ? getChartDrawingLabels(nextDrawings)
              : state.chartDrawings,
          };
        }),

      // UI Action: Locks or unlocks all chart drawings against drag edits on the canvas.
      setChartLockAll: (lock) => set({ chartLockAll: lock }),

      // UI Action: Hides or shows all chart drawings on the canvas.
      setChartHideAll: (hide) => set({ chartHideAll: hide }),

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
      setOneClickAccepted: (accepted) =>
        set({
          oneClickAccepted: accepted,
          ...(accepted ? {} : { oneClickDisclaimerAccepted: false }),
        }),

      // UI Action: Records acceptance of the One-Click trading disclaimer modal.
      setOneClickDisclaimerAccepted: (accepted) => set({ oneClickDisclaimerAccepted: accepted }),

      // UI Action: Selects a preset History date filter and clears custom `historyFromMs`/`historyToMs` bounds.
      setHistoryRange: (range) => set({ historyRange: range, historyFromMs: null, historyToMs: null }),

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

      // UI Action: Selects a built-in chart color preset (populating `chartColors`) or marks the scheme as `'custom'`.
      setChartColorScheme: (scheme) =>
        set(() => {
          if (scheme === 'custom') {
            return { chartColorScheme: scheme };
          }

          return {
            chartColorScheme: scheme,
            chartColors: buildChartColorsForScheme(scheme),
          };
        }),

      // UI Action: Updates a single chart color property and switches `chartColorScheme` to `'custom'`.
      setChartColor: (key, color) =>
        set((state) => ({
          chartColorScheme: 'custom',
          chartColors: { ...state.chartColors, [key]: color },
        })),

      // UI Action: Updates a single boolean property inside `chartDisplay`, keeping
      // `chartViewportShowVolumePane` synchronized with tick/real volume toggles.
      setChartDisplaySetting: (key, value) =>
        set((state) => {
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
      setHasHydrated: (hydrated) => set({ hasHydrated: hydrated }),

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

      // Normalize persisted state again during merge so same-version malformed payloads are also sanitized.
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...normalizePersistedUserPreferencesState(persistedState),
      }),

      // Lifecycle hook invoked when AsyncStorage hydration finishes: syncs theme mode and completes chart drawing/indicator restoration.
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error('[UserPreferences] Failed to rehydrate persisted preferences', error);
        }

        // Apply the restored theme mode immediately to all priority visual appliers and retained scenes.
        if (state?.themeMode) {
          setImmediateThemeMode(state.themeMode, { deferRetained: false });
        }

        const hydratedTenantSnapshot = getTenantFromPreferencesSnapshot(state);
        const pendingInitialIndicators = initialChartIndicatorRecordsReadPromise;
        initialChartIndicatorRecordsReadPromise = null;
        void (pendingInitialIndicators ?? readChartIndicatorRecordsBySymbol(hydratedTenantSnapshot))
          .then(() => {
            notifyChartIndicatorListeners();
          })
          .catch((restoreError) => {
            console.error('[UserPreferences] Failed to restore chart indicator state', restoreError);
          });

        // Capture the pre-read drawing map reference so in-flight user edits during startup are preserved.
        const drawingsBeforeRead = state?.chartDrawingRecordsBySymbol ?? {};
        const pendingInitialDrawings = initialChartDrawingRecordsReadPromise;
        initialChartDrawingRecordsReadPromise = null;
        void (pendingInitialDrawings ?? readChartDrawingRecordsBySymbol())
          .then((storedRecordsBySymbol) => {
            if (!state) return;

            // The disk reader already sanitized every record. Publish the
            // restored map and readiness atomically; per-symbol edit actions
            // would repeatedly serialize/write the entire map during startup.
            useUserPreferences.setState(current => completeChartDrawingHydration(
              current,
              getHydrationDrawingBaseline(current, hydratedTenantSnapshot, drawingsBeforeRead),
              resolveHydratedDrawingsForCurrentTenant(current, hydratedTenantSnapshot, storedRecordsBySymbol),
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
