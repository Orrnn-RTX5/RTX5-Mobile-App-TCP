// =============================================================================
// FILE: src/state/priceAlertMetadataStore.ts
//
// Session-scoped persistence & runtime store for Price Alerts desktop parity:
//   - Extended alert metadata (`source`, `action`, `sound`, `expiresAt`, `timeoutSec`, `maxIterations`)
//   - Client-only Time alerts (`ClientTimeAlert[]` with negative IDs, never sent to POST /api/v2/alerts)
//   - Per-alert enable/disable, expiry, and multi-iteration trigger overrides
//   - Automatic pruning of stale server alert metadata when server IDs disappear
//   - Safe AsyncStorage loading with an in-memory fallback for Node unit tests
// =============================================================================

import { create } from 'zustand';
import { captureActiveBrokerSession } from './activeBrokerSession';
import { registerMemoryPressureListener } from '../utils/memoryPressure';
import {
  ALERT_METADATA_STORAGE_KEY_PREFIX,
  normalizeAlertExtendedMetadata,
  type AlertExtendedMetadata,
  type AlertTriggeredOverride,
  type ClientTimeAlert,
} from '../features/chart/PriceAlertsScreen/alertParityModel';

export interface ScopedAlertParityBucket {
  metadataById: Record<number, AlertExtendedMetadata>;
  timeAlerts: ClientTimeAlert[];
  disabledIds: number[];
  expiredIds: number[];
  triggeredOverrides: Record<number, AlertTriggeredOverride>;
}

export const EMPTY_ALERT_PARITY_BUCKET: ScopedAlertParityBucket = {
  metadataById: {},
  timeAlerts: [],
  disabledIds: [],
  expiredIds: [],
  triggeredOverrides: {},
};

export interface AlertParityStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

const memoryFallbackMap = new Map<string, string>();
const fallbackMemoryStorage: AlertParityStorageAdapter = {
  getItem: async (key) => memoryFallbackMap.get(key) ?? null,
  setItem: async (key, value) => {
    memoryFallbackMap.set(key, value);
  },
  removeItem: async (key) => {
    memoryFallbackMap.delete(key);
  },
};

let customStorageOverride: AlertParityStorageAdapter | null = null;
let cachedNativeStorage: AlertParityStorageAdapter | null | undefined;

function resolveStorageAdapter(): AlertParityStorageAdapter {
  if (customStorageOverride) return customStorageOverride;
  if (cachedNativeStorage !== undefined) {
    return cachedNativeStorage ?? fallbackMemoryStorage;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as {
      default?: AlertParityStorageAdapter;
    } & Partial<AlertParityStorageAdapter>;
    const candidate = mod?.default ?? mod;
    if (
      candidate
      && typeof candidate.getItem === 'function'
      && typeof candidate.setItem === 'function'
      && typeof candidate.removeItem === 'function'
    ) {
      cachedNativeStorage = candidate as AlertParityStorageAdapter;
      return cachedNativeStorage;
    }
  } catch {
    // Node/headless environments without native AsyncStorage fall back to memory.
  }
  cachedNativeStorage = null;
  return fallbackMemoryStorage;
}

export function getAlertMetadataStorageKey(cacheNamespace: string): string {
  return `${ALERT_METADATA_STORAGE_KEY_PREFIX}:${encodeURIComponent(cacheNamespace)}`;
}

function asPlainRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeIdArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<number>();
  for (const item of value) {
    const id = Number(item);
    if (Number.isSafeInteger(id) && id !== 0) {
      unique.add(id);
    }
  }
  return Array.from(unique);
}

function normalizeTimeAlerts(value: unknown): ClientTimeAlert[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>();
  const normalized: ClientTimeAlert[] = [];
  for (const raw of value) {
    const rec = asPlainRecord(raw);
    const id = Number(rec.id);
    const targetTimeMs = Number(rec.targetTimeMs);
    const createdAt = Number(rec.created_at);
    if (
      !Number.isSafeInteger(id)
      || id >= 0
      || seen.has(id)
      || !Number.isFinite(targetTimeMs)
      || targetTimeMs <= 0
    ) {
      continue;
    }
    seen.add(id);
    normalized.push({
      id,
      symbol: typeof rec.symbol === 'string' ? rec.symbol.trim().toUpperCase() : '',
      condition: 'above',
      price: 0,
      message: typeof rec.message === 'string' ? rec.message : '',
      triggered: rec.triggered === true,
      triggeredAt: typeof rec.triggeredAt === 'number' && Number.isFinite(rec.triggeredAt) ? rec.triggeredAt : null,
      created_at: Number.isFinite(createdAt) && createdAt > 0 ? Math.trunc(createdAt) : 0,
      targetTimeMs: Math.trunc(targetTimeMs),
    });
  }
  return normalized;
}

function normalizeTriggeredOverrides(value: unknown): Record<number, AlertTriggeredOverride> {
  const raw = asPlainRecord(value);
  const out: Record<number, AlertTriggeredOverride> = {};
  for (const [rawId, entry] of Object.entries(raw)) {
    const id = Number(rawId);
    const rec = asPlainRecord(entry);
    const triggeredAt = Number(rec.triggeredAt);
    const lastTriggeredAt = Number(rec.lastTriggeredAt);
    const triggerPrice = Number(rec.triggerPrice);
    const iterationCount = Number(rec.iterationCount);
    if (!Number.isSafeInteger(id) || id === 0 || !Number.isFinite(triggeredAt) || triggeredAt <= 0) {
      continue;
    }
    out[id] = {
      triggeredAt: Math.trunc(triggeredAt),
      lastTriggeredAt: Number.isFinite(lastTriggeredAt) && lastTriggeredAt > 0
        ? Math.trunc(lastTriggeredAt)
        : Math.trunc(triggeredAt),
      triggerPrice: Number.isFinite(triggerPrice) ? triggerPrice : 0,
      iterationCount: Number.isFinite(iterationCount) && iterationCount >= 0 ? Math.trunc(iterationCount) : 1,
      completed: typeof rec.completed === 'boolean' ? rec.completed : true,
    };
  }
  return out;
}

const MAX_ALERT_METADATA_ENTRIES = 200;
const MAX_TIME_ALERTS = 100;
const MAX_TRIGGERED_OVERRIDES = 200;
const MAX_ALERT_ID_LIST = 200;
const ALERT_BUCKET_PERSIST_DEBOUNCE_MS = 150;

function capRecordByInsertionOrder<T>(
  record: Record<number, T>,
  maxEntries: number,
): Record<number, T> {
  const entries = Object.entries(record);
  if (entries.length <= maxEntries) return record;
  const kept = entries.slice(entries.length - maxEntries);
  const out: Record<number, T> = {};
  for (const [k, v] of kept) {
    out[Number(k)] = v;
  }
  return out;
}

function capAlertParityBucket(bucket: ScopedAlertParityBucket): ScopedAlertParityBucket {
  const metadataKeys = Object.keys(bucket.metadataById);
  const overrideKeys = Object.keys(bucket.triggeredOverrides);
  const needsMetaCap = metadataKeys.length > MAX_ALERT_METADATA_ENTRIES;
  const needsTimeCap = bucket.timeAlerts.length > MAX_TIME_ALERTS;
  const needsDisabledCap = bucket.disabledIds.length > MAX_ALERT_ID_LIST;
  const needsExpiredCap = bucket.expiredIds.length > MAX_ALERT_ID_LIST;
  const needsOverrideCap = overrideKeys.length > MAX_TRIGGERED_OVERRIDES;

  if (!needsMetaCap && !needsTimeCap && !needsDisabledCap && !needsExpiredCap && !needsOverrideCap) {
    return bucket;
  }

  return {
    metadataById: needsMetaCap ? capRecordByInsertionOrder(bucket.metadataById, MAX_ALERT_METADATA_ENTRIES) : bucket.metadataById,
    timeAlerts: needsTimeCap ? bucket.timeAlerts.slice(-MAX_TIME_ALERTS) : bucket.timeAlerts,
    disabledIds: needsDisabledCap ? bucket.disabledIds.slice(-MAX_ALERT_ID_LIST) : bucket.disabledIds,
    expiredIds: needsExpiredCap ? bucket.expiredIds.slice(-MAX_ALERT_ID_LIST) : bucket.expiredIds,
    triggeredOverrides: needsOverrideCap
      ? capRecordByInsertionOrder(bucket.triggeredOverrides, MAX_TRIGGERED_OVERRIDES)
      : bucket.triggeredOverrides,
  };
}

export function normalizeScopedAlertParityBucket(raw: unknown): ScopedAlertParityBucket {
  const record = asPlainRecord(raw);
  const metadataById: Record<number, AlertExtendedMetadata> = {};
  for (const [rawId, metaEntry] of Object.entries(asPlainRecord(record.metadataById))) {
    const id = Number(rawId);
    if (Number.isSafeInteger(id) && id !== 0) {
      metadataById[id] = normalizeAlertExtendedMetadata(metaEntry);
    }
  }
  const timeAlerts = normalizeTimeAlerts(record.timeAlerts);
  for (const timeAlert of timeAlerts) {
    if (!metadataById[timeAlert.id]) {
      metadataById[timeAlert.id] = normalizeAlertExtendedMetadata({
        source: 'time',
        targetTimeMs: timeAlert.targetTimeMs,
      });
    }
  }
  return capAlertParityBucket({
    metadataById,
    timeAlerts,
    disabledIds: normalizeIdArray(record.disabledIds),
    expiredIds: normalizeIdArray(record.expiredIds),
    triggeredOverrides: normalizeTriggeredOverrides(record.triggeredOverrides),
  });
}

interface PriceAlertMetadataStoreState {
  buckets: Record<string, ScopedAlertParityBucket>;
  hydratedNamespaces: Record<string, boolean>;
  rearmRevisions: Record<string, number>;
}

export const usePriceAlertMetadataStore = create<PriceAlertMetadataStoreState>(() => ({
  buckets: {},
  hydratedNamespaces: {},
  rearmRevisions: {},
}));

const hydrationInFlight = new Map<string, Promise<void>>();
const dirtyNamespaces = new Set<string>();
const pendingBucketWrites = new Map<string, ScopedAlertParityBucket>();
const pendingBucketDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingBucketMicrotaskScheduled = new Set<string>();
const bucketWriteChains = new Map<string, Promise<void>>();
let lastAccessedNamespace = '';

function flushBucketWriteNow(cacheNamespace: string): void {
  const timer = pendingBucketDebounceTimers.get(cacheNamespace);
  if (timer) {
    clearTimeout(timer);
    pendingBucketDebounceTimers.delete(cacheNamespace);
  }
  pendingBucketMicrotaskScheduled.delete(cacheNamespace);

  const latestBucket = pendingBucketWrites.get(cacheNamespace);
  if (!latestBucket) return;
  pendingBucketWrites.delete(cacheNamespace);

  const storage = resolveStorageAdapter();
  const key = getAlertMetadataStorageKey(cacheNamespace);
  const runWrite = async () => {
    // If a newer write arrived while waiting for the previous write to settle,
    // skip serializing this superseded snapshot; the latest flush will persist it.
    if (pendingBucketWrites.has(cacheNamespace)) return;
    await storage.setItem(key, JSON.stringify(latestBucket));
  };
  const prevChain = bucketWriteChains.get(cacheNamespace);
  const nextChain = (prevChain ? prevChain.catch(() => {}).then(runWrite) : runWrite())
    .catch(() => {})
    .finally(() => {
      if (bucketWriteChains.get(cacheNamespace) === nextChain) {
        bucketWriteChains.delete(cacheNamespace);
      }
    });
  bucketWriteChains.set(cacheNamespace, nextChain);
}

function flushAllPendingBucketWritesNow(): void {
  for (const ns of Array.from(pendingBucketWrites.keys())) {
    flushBucketWriteNow(ns);
  }
}

export function flushPendingAlertMetadataWrites(): Promise<void> {
  flushAllPendingBucketWritesNow();
  const inFlight = Array.from(bucketWriteChains.values());
  return inFlight.length > 0 ? Promise.all(inFlight).then(() => undefined) : Promise.resolve();
}

function persistBucket(cacheNamespace: string, bucket: ScopedAlertParityBucket): void {
  if (!cacheNamespace) return;
  pendingBucketWrites.set(cacheNamespace, bucket);

  // In unit tests injecting a custom storage override, coalesce synchronously on a single microtask
  // so rapid mutations in one turn still collapse to one serialized write while honoring `await Promise.resolve()`.
  if (customStorageOverride) {
    if (!pendingBucketMicrotaskScheduled.has(cacheNamespace)) {
      pendingBucketMicrotaskScheduled.add(cacheNamespace);
      void Promise.resolve().then(() => flushBucketWriteNow(cacheNamespace));
    }
    return;
  }

  const existingTimer = pendingBucketDebounceTimers.get(cacheNamespace);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  const timer = setTimeout(() => {
    flushBucketWriteNow(cacheNamespace);
  }, ALERT_BUCKET_PERSIST_DEBOUNCE_MS);
  (timer as { unref?: () => void }).unref?.();
  pendingBucketDebounceTimers.set(cacheNamespace, timer);
}

function getBucket(cacheNamespace: string): ScopedAlertParityBucket {
  if (cacheNamespace) {
    lastAccessedNamespace = cacheNamespace;
  }
  return usePriceAlertMetadataStore.getState().buckets[cacheNamespace] ?? EMPTY_ALERT_PARITY_BUCKET;
}

function updateBucket(
  cacheNamespace: string,
  updater: (current: ScopedAlertParityBucket) => ScopedAlertParityBucket,
): ScopedAlertParityBucket {
  if (!cacheNamespace) return EMPTY_ALERT_PARITY_BUCKET;
  lastAccessedNamespace = cacheNamespace;
  let nextBucket = EMPTY_ALERT_PARITY_BUCKET;
  let didChange = false;
  usePriceAlertMetadataStore.setState((state) => {
    const current = state.buckets[cacheNamespace] ?? EMPTY_ALERT_PARITY_BUCKET;
    const rawComputed = updater(current);
    if (rawComputed === current) {
      nextBucket = current;
      return state;
    }
    const computed = capAlertParityBucket(rawComputed);
    nextBucket = computed;
    didChange = true;
    return {
      buckets: {
        ...state.buckets,
        [cacheNamespace]: computed,
      },
    };
  });
  if (!didChange) {
    return nextBucket;
  }
  dirtyNamespaces.add(cacheNamespace);
  persistBucket(cacheNamespace, nextBucket);
  return nextBucket;
}

export async function hydrateAlertMetadataScope(cacheNamespace: string): Promise<void> {
  if (!cacheNamespace) return;
  lastAccessedNamespace = cacheNamespace;
  if (usePriceAlertMetadataStore.getState().hydratedNamespaces[cacheNamespace]) return;
  const existing = hydrationInFlight.get(cacheNamespace);
  if (existing) return existing;

  const task = (async () => {
    const pendingWrite = bucketWriteChains.get(cacheNamespace);
    if (pendingWrite) {
      await pendingWrite.catch(() => {});
    }
    const storage = resolveStorageAdapter();
    const key = getAlertMetadataStorageKey(cacheNamespace);
    try {
      const raw = await storage.getItem(key);
      if (!raw) {
        usePriceAlertMetadataStore.setState((state) => ({
          hydratedNamespaces: { ...state.hydratedNamespaces, [cacheNamespace]: true },
        }));
        return;
      }
      const parsed = normalizeScopedAlertParityBucket(JSON.parse(raw));
      usePriceAlertMetadataStore.setState((state) => {
        const current = state.buckets[cacheNamespace];
        const merged: ScopedAlertParityBucket = dirtyNamespaces.has(cacheNamespace) && current
          ? {
              metadataById: { ...parsed.metadataById, ...current.metadataById },
              timeAlerts: [
                ...current.timeAlerts,
                ...parsed.timeAlerts.filter((p) => !current.timeAlerts.some((c) => c.id === p.id)),
              ],
              disabledIds: Array.from(new Set([...parsed.disabledIds, ...current.disabledIds])),
              expiredIds: Array.from(new Set([...parsed.expiredIds, ...current.expiredIds])),
              triggeredOverrides: { ...parsed.triggeredOverrides, ...current.triggeredOverrides },
            }
          : parsed;
        return {
          buckets: { ...state.buckets, [cacheNamespace]: merged },
          hydratedNamespaces: { ...state.hydratedNamespaces, [cacheNamespace]: true },
        };
      });
    } catch {
      void storage.removeItem(key).catch(() => {});
      usePriceAlertMetadataStore.setState((state) => ({
        hydratedNamespaces: { ...state.hydratedNamespaces, [cacheNamespace]: true },
      }));
    } finally {
      hydrationInFlight.delete(cacheNamespace);
    }
  })();

  hydrationInFlight.set(cacheNamespace, task);
  return task;
}

export function setAlertExtendedMetadata(
  cacheNamespace: string,
  alertId: number,
  metadata: AlertExtendedMetadata,
): void {
  if (!cacheNamespace || !Number.isSafeInteger(alertId) || alertId === 0) return;
  const normalized = normalizeAlertExtendedMetadata(metadata);
  updateBucket(cacheNamespace, (current) => ({
    ...current,
    metadataById: {
      ...current.metadataById,
      [alertId]: normalized,
    },
    disabledIds: current.disabledIds.filter((id) => id !== alertId),
    expiredIds: current.expiredIds.filter((id) => id !== alertId),
  }));
}

export function getAlertExtendedMetadata(
  cacheNamespace: string,
  alertId: number,
): AlertExtendedMetadata | undefined {
  return getBucket(cacheNamespace).metadataById[alertId];
}

export interface CreateClientTimeAlertInput {
  symbol?: string;
  message?: string;
  targetTimeMs: number;
  metadata: AlertExtendedMetadata;
  nowMs?: number;
}

export function createClientTimeAlert(
  cacheNamespace: string,
  input: CreateClientTimeAlertInput,
): ClientTimeAlert {
  const nowMs = input.nowMs ?? Date.now();
  const normalizedMeta = normalizeAlertExtendedMetadata({
    ...input.metadata,
    source: 'time',
    targetTimeMs: input.targetTimeMs,
  });
  let created!: ClientTimeAlert;
  updateBucket(cacheNamespace, (current) => {
    const minId = current.timeAlerts.reduce((acc, item) => Math.min(acc, item.id), 0);
    const id = minId - 1;
    created = {
      id,
      symbol: input.symbol?.trim().toUpperCase() || '',
      condition: 'above',
      price: 0,
      message: input.message?.trim() || '',
      triggered: false,
      triggeredAt: null,
      created_at: Math.floor(nowMs / 1000),
      targetTimeMs: normalizedMeta.targetTimeMs ?? input.targetTimeMs,
    };
    return {
      ...current,
      timeAlerts: [created, ...current.timeAlerts],
      metadataById: {
        ...current.metadataById,
        [id]: normalizedMeta,
      },
      disabledIds: current.disabledIds.filter((item) => item !== id),
      expiredIds: current.expiredIds.filter((item) => item !== id),
    };
  });
  return created;
}

export function deleteAlertMetadata(cacheNamespace: string, id: number): void {
  if (!cacheNamespace || !Number.isSafeInteger(id) || id === 0) return;
  updateBucket(cacheNamespace, (current) => {
    const nextMeta = { ...current.metadataById };
    delete nextMeta[id];
    const nextOverrides = { ...current.triggeredOverrides };
    delete nextOverrides[id];
    return {
      metadataById: nextMeta,
      timeAlerts: id < 0 ? current.timeAlerts.filter((item) => item.id !== id) : current.timeAlerts,
      disabledIds: current.disabledIds.filter((item) => item !== id),
      expiredIds: current.expiredIds.filter((item) => item !== id),
      triggeredOverrides: nextOverrides,
    };
  });
}

export function toggleAlertEnabledState(cacheNamespace: string, id: number): boolean {
  if (!cacheNamespace || !Number.isSafeInteger(id) || id === 0) return false;
  let nextEnabled = false;
  updateBucket(cacheNamespace, (current) => {
    const override = current.triggeredOverrides[id];
    if (override?.completed) {
      const nextOverrides = { ...current.triggeredOverrides };
      delete nextOverrides[id];
      nextEnabled = true;
      return {
        ...current,
        disabledIds: current.disabledIds.filter((item) => item !== id),
        expiredIds: current.expiredIds.filter((item) => item !== id),
        triggeredOverrides: nextOverrides,
        timeAlerts: id < 0
          ? current.timeAlerts.map((item) => (item.id === id ? { ...item, triggered: false, triggeredAt: null } : item))
          : current.timeAlerts,
      };
    }

    const wasDisabled = current.disabledIds.includes(id);
    nextEnabled = wasDisabled;
    return {
      ...current,
      disabledIds: wasDisabled
        ? current.disabledIds.filter((item) => item !== id)
        : [...current.disabledIds, id],
    };
  });
  return nextEnabled;
}

export function rearmAlertState(cacheNamespace: string, id: number): void {
  if (!cacheNamespace || !Number.isSafeInteger(id) || id === 0) return;
  updateBucket(cacheNamespace, (current) => {
    const nextOverrides = { ...current.triggeredOverrides };
    delete nextOverrides[id];
    return {
      ...current,
      disabledIds: current.disabledIds.filter((item) => item !== id),
      expiredIds: current.expiredIds.filter((item) => item !== id),
      triggeredOverrides: nextOverrides,
      timeAlerts: id < 0
        ? current.timeAlerts.map((item) => (item.id === id ? { ...item, triggered: false, triggeredAt: null } : item))
        : current.timeAlerts,
    };
  });
  usePriceAlertMetadataStore.setState((state) => ({
    rearmRevisions: {
      ...state.rearmRevisions,
      [cacheNamespace]: (state.rearmRevisions[cacheNamespace] ?? 0) + 1,
    },
  }));
}

export function recordAlertEvaluationUpdates(
  cacheNamespace: string,
  updates: {
    triggered?: Array<{ id: number; nextOverride: AlertTriggeredOverride; completed: boolean }>;
    expiredIds?: number[];
    unExpiredIds?: number[];
  },
): void {
  const triggeredList = updates.triggered ?? [];
  const newlyExpired = updates.expiredIds ?? [];
  const unExpired = updates.unExpiredIds ?? [];
  if (triggeredList.length === 0 && newlyExpired.length === 0 && unExpired.length === 0) {
    return;
  }

  updateBucket(cacheNamespace, (current) => {
    const nextOverrides = { ...current.triggeredOverrides };
    let nextTimeAlerts = current.timeAlerts;
    let timeAlertsChanged = false;

    for (const item of triggeredList) {
      nextOverrides[item.id] = item.nextOverride;
      if (item.id < 0 && item.completed) {
        nextTimeAlerts = nextTimeAlerts.map((ta) => {
          if (ta.id !== item.id) return ta;
          timeAlertsChanged = true;
          return { ...ta, triggered: true, triggeredAt: item.nextOverride.lastTriggeredAt };
        });
      }
    }

    const expiredSet = new Set(current.expiredIds);
    let expiredChanged = false;
    for (const id of newlyExpired) {
      if (!expiredSet.has(id)) {
        expiredSet.add(id);
        expiredChanged = true;
      }
    }
    for (const id of unExpired) {
      if (expiredSet.delete(id)) {
        expiredChanged = true;
      }
    }

    if (triggeredList.length === 0 && !expiredChanged && !timeAlertsChanged) {
      return current;
    }

    return {
      ...current,
      timeAlerts: nextTimeAlerts,
      expiredIds: expiredChanged ? Array.from(expiredSet) : current.expiredIds,
      triggeredOverrides: nextOverrides,
    };
  });
}

/**
 * Removes metadata/runtime entries for server alerts (`id > 0`) that are no longer
 * returned by `GET /api/v2/alerts`. Negative client-local time alert IDs are preserved.
 */
export function pruneServerAlertMetadata(
  cacheNamespace: string,
  activeServerIds: readonly number[],
): void {
  if (!cacheNamespace) return;
  // Never prune before namespace hydration finishes; otherwise pre-hydration
  // empty buckets could mask or race persisted entries on disk.
  if (!usePriceAlertMetadataStore.getState().hydratedNamespaces[cacheNamespace]) return;
  const liveIds = new Set(activeServerIds.filter((id) => Number.isSafeInteger(id) && id > 0));
  updateBucket(cacheNamespace, (current) => {
    let changed = false;

    const nextMeta: Record<number, AlertExtendedMetadata> = {};
    for (const [rawId, meta] of Object.entries(current.metadataById)) {
      const id = Number(rawId);
      if (id < 0 || liveIds.has(id)) {
        nextMeta[id] = meta;
      } else {
        changed = true;
      }
    }

    const nextOverrides: Record<number, AlertTriggeredOverride> = {};
    for (const [rawId, override] of Object.entries(current.triggeredOverrides)) {
      const id = Number(rawId);
      if (id < 0 || liveIds.has(id)) {
        nextOverrides[id] = override;
      } else {
        changed = true;
      }
    }

    const nextDisabled = current.disabledIds.filter((id) => {
      const keep = id < 0 || liveIds.has(id);
      if (!keep) changed = true;
      return keep;
    });

    const nextExpired = current.expiredIds.filter((id) => {
      const keep = id < 0 || liveIds.has(id);
      if (!keep) changed = true;
      return keep;
    });

    if (!changed) return current;

    return {
      ...current,
      metadataById: nextMeta,
      disabledIds: nextDisabled,
      expiredIds: nextExpired,
      triggeredOverrides: nextOverrides,
    };
  });
}

export function setPriceAlertMetadataStorageForTests(storage: AlertParityStorageAdapter | null): void {
  customStorageOverride = storage;
}

export function resetPriceAlertMetadataStoreForTests(): void {
  for (const timer of pendingBucketDebounceTimers.values()) {
    clearTimeout(timer);
  }
  pendingBucketDebounceTimers.clear();
  pendingBucketWrites.clear();
  pendingBucketMicrotaskScheduled.clear();
  bucketWriteChains.clear();
  memoryFallbackMap.clear();
  hydrationInFlight.clear();
  dirtyNamespaces.clear();
  lastAccessedNamespace = '';
  usePriceAlertMetadataStore.setState({ buckets: {}, hydratedNamespaces: {}, rearmRevisions: {} });
}

// Evict inactive session alert-metadata namespaces under memory pressure or
// backgrounding; persisted buckets re-hydrate lazily when revisited.
registerMemoryPressureListener((reason) => {
  if (reason !== 'memoryWarning' && reason !== 'manual' && reason !== 'background') {
    return;
  }

  // Flush pending coalesced storage writes BEFORE evicting inactive
  // namespaces (or entering background) so queued alert metadata edits are
  // never silently dropped. Deferred to the next macrotask: the synchronous
  // trim turn must never run JSON.stringify / AsyncStorage writes inline.
  setTimeout(() => {
    flushAllPendingBucketWritesNow();
  }, 0);

  const activeNamespace = captureActiveBrokerSession()?.session.cacheNamespace || lastAccessedNamespace;
  usePriceAlertMetadataStore.setState((state) => {
    const bucketKeys = Object.keys(state.buckets);
    const hydratedKeys = Object.keys(state.hydratedNamespaces);
    const revisionKeys = Object.keys(state.rearmRevisions);

    const hasInactive =
      bucketKeys.some((ns) => ns !== activeNamespace) ||
      hydratedKeys.some((ns) => ns !== activeNamespace) ||
      revisionKeys.some((ns) => ns !== activeNamespace);

    if (!hasInactive) {
      return state;
    }

    const nextBuckets: Record<string, ScopedAlertParityBucket> = {};
    const nextHydrated: Record<string, boolean> = {};
    const nextRevisions: Record<string, number> = {};

    if (activeNamespace) {
      if (state.buckets[activeNamespace]) {
        nextBuckets[activeNamespace] = state.buckets[activeNamespace];
      }
      if (state.hydratedNamespaces[activeNamespace]) {
        nextHydrated[activeNamespace] = state.hydratedNamespaces[activeNamespace];
      }
      if (state.rearmRevisions[activeNamespace] !== undefined) {
        nextRevisions[activeNamespace] = state.rearmRevisions[activeNamespace];
      }
    }

    for (const ns of Array.from(dirtyNamespaces)) {
      if (ns !== activeNamespace) {
        dirtyNamespaces.delete(ns);
        // Defensively flush if any write was queued synchronously before eviction.
        // Deferred like the flush above so no serialization runs on the trim turn.
        setTimeout(() => {
          flushBucketWriteNow(ns);
        }, 0);
      }
    }

    return {
      buckets: nextBuckets,
      hydratedNamespaces: nextHydrated,
      rearmRevisions: nextRevisions,
    };
  });
});
