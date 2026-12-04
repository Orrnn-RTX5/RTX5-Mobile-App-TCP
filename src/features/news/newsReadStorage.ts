/**
 * Persistent read-state manager for Market News (`rtx.news.read.v1`).
 *
 * Guarantees:
 * - Persists read item IDs as a JSON array of strings (`String(item.id)`), ordered
 *   chronologically (oldest first, most recently read last).
 * - Strictly capped at `MAX_READ_IDS = 500` (FIFO eviction via `.slice(-500)`).
 * - Resilient to storage read/write exceptions and corrupt/non-array JSON: falls
 *   back gracefully to in-memory read state for the current session without crashing.
 */

import { NEWS_READ_STORAGE_KEY } from './newsService';

export const MAX_READ_IDS = 500;

export interface NewsStorageAdapter {
  getItem: (key: string) => Promise<string | null> | string | null;
  setItem: (key: string, value: string) => Promise<void> | void;
}

let cachedDefaultStorage: NewsStorageAdapter | null = null;

function getDefaultStorageAdapter(): NewsStorageAdapter {
  if (!cachedDefaultStorage) {
    // Lazy-loaded so Node unit tests with an injected adapter never evaluate React Native modules.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as {
      default?: NewsStorageAdapter;
    };
    const asyncStorage = mod.default;
    cachedDefaultStorage = {
      getItem: (key) => (asyncStorage ? asyncStorage.getItem(key) : Promise.resolve(null)),
      setItem: (key, value) =>
        asyncStorage ? asyncStorage.setItem(key, value) : Promise.resolve(),
    };
  }
  return cachedDefaultStorage;
}

let testStorageOverride: NewsStorageAdapter | null = null;

export function __setNewsReadStorageForTests(storage: NewsStorageAdapter | null): void {
  testStorageOverride = storage;
}

function resolveStorage(explicit?: NewsStorageAdapter): NewsStorageAdapter {
  return explicit ?? testStorageOverride ?? getDefaultStorageAdapter();
}

export function sanitizeReadIdsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const value = raw[i];
    if (typeof value !== 'string' || value.length === 0) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    ordered.push(value);
  }
  return ordered.slice(-MAX_READ_IDS);
}

/**
 * Pure helper that appends a newly read ID (FIFO capped at 500).
 * Returns the original array reference if `idKey` is already present.
 */
export function appendReadId(currentOrder: readonly string[], id: number | string): string[] {
  const key = String(id);
  if (!key || currentOrder.includes(key)) {
    return currentOrder as string[];
  }
  const next = [...currentOrder, key];
  return next.length > MAX_READ_IDS ? next.slice(-MAX_READ_IDS) : next;
}

export async function loadReadIds(storage?: NewsStorageAdapter): Promise<string[]> {
  try {
    const raw = await resolveStorage(storage).getItem(NEWS_READ_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return sanitizeReadIdsList(parsed);
  } catch {
    return [];
  }
}

export async function saveReadIds(
  ids: readonly string[],
  storage?: NewsStorageAdapter,
): Promise<void> {
  try {
    const capped = sanitizeReadIdsList(ids);
    await resolveStorage(storage).setItem(NEWS_READ_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // Storage may be unavailable or full; read state gracefully stays in memory for this session.
  }
}
