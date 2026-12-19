// =============================================================================
// FILE: src/api/superAdminBrokerLogos.ts
//
// WHAT THIS FILE DOES (in simple words):
// Resolves real broker brand logos from Super Admin so the Select Broker screen,
// Broker Detail / Login screens, Accounts list, and Sidebar drawer show the
// broker logo uploaded in Super Admin instead of dead local bridge placeholder
// URLs (`127.0.0.1:18404/brand/terminal-icon.png`).
//
// KEY RESPONSIBILITIES:
// 1. Detects hardcoded placeholder logo paths emitted by the headless local
//    Binary TCP bridge (`127.0.0.1:18404/brand/terminal-icon.png`, etc.).
// 2. Extracts per-broker logo URLs from Super Admin's `/broker/servers` JSON
//    payload and rewrites internal Super Admin loopback reverse-proxy origins
//    (e.g. `https://127.0.0.1:18102/api/v1/brokers/<id>/logo`) to Super Admin's
//    public origin (`https://superadmin.orrnn.com/api/v1/brokers/<id>/logo`).
// 3. Converts Windows `.ico` logos (`image/vnd.microsoft.icon`, which Android
//    Fresco `<Image>` cannot decode natively) into renderable `data:image/png`
//    (or `data:image/bmp`) data URIs by extracting the highest-resolution image
//    stored inside the `.ico` container, while passing standard PNG/JPEG/WebP/
//    GIF URLs through untouched.
// =============================================================================

// Candidate JSON property names where Super Admin or broker payloads may store a logo URL.
const SUPER_ADMIN_LOGO_KEYS = [
  'logo_url',
  'logoUrl',
  'logo',
  'logo_path',
  'logoPath',
  'image_url',
  'imageUrl',
  'icon_url',
  'iconUrl',
  'brand_logo_url',
  'brandLogoUrl',
] as const;

// Nested sub-objects where a broker record may store branding metadata.
const SUPER_ADMIN_LOGO_NESTED_KEYS = [
  'brand',
  'branding',
  'config',
  'theme',
] as const;

// Hardcoded placeholder paths emitted by the headless local TCP bridge or default
// broker config that return 404 on mobile builds (KindMobile has no embedded dist FS).
const LOCAL_BRIDGE_PLACEHOLDER_LOGO_PATHS = new Set([
  '/brand/terminal-icon.png',
  '/brand/rtx5-app-icon.png',
  '/rtx5-logo.png',
  '/admin-symbol.png',
  '/assets/logo.png',
]);

// Cache TTLs for fetched Super Admin logo inspection (10-minute success TTL +
// 10s low-internet timeout prevents re-downloading megabytes of PNGs on 2G/3G).
const SUPER_ADMIN_LOGO_SUCCESS_TTL_MS = 10 * 60 * 1000;
const SUPER_ADMIN_LOGO_MISSING_TTL_MS = 60 * 1000;
const SUPER_ADMIN_LOGO_FETCH_TIMEOUT_MS = 10_000;

type CachedLogoResolution = {
  uri: string;
  expiresAt: number;
  bytes: number;
};

import {
  applyIosLoopbackConnectionCloseHeader,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  subscribeTimedFetchLifecycle,
} from '../utils/apiLatency';
import { registerMemoryPressureListener } from '../utils/memoryPressure';
import { getMemoryBudgetScale } from '../utils/devicePerformanceTier';

const SUPER_ADMIN_LOGO_CACHE_MAX_ENTRIES = 40;
const SUPER_ADMIN_LOGO_CACHE_MAX_BYTES = 4 * 1024 * 1024;
const MAX_CONCURRENT_SUPER_ADMIN_LOGO_FETCHES = 2;
const DIRECT_RENDERABLE_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)(?:\?|#|$)/i;

const resolvedLogoCache = new Map<string, CachedLogoResolution>();
let resolvedLogoCacheBytes = 0;
const activeLogoFetchControllers = new Set<AbortController>();
let activeLogoFetchCount = 0;
const logoFetchWaitQueue: Array<(aborted: boolean) => void> = [];
let logoLifecycleSubscriptionInstalled = false;

function ensureLogoLifecycleSubscription(): void {
  if (logoLifecycleSubscriptionInstalled) {
    return;
  }
  logoLifecycleSubscriptionInstalled = true;
  subscribeTimedFetchLifecycle(() => {
    if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
      abortInFlightSuperAdminLogoFetches();
    }
  });
}

function releaseLogoFetchSlot(): void {
  activeLogoFetchCount = Math.max(0, activeLogoFetchCount - 1);
  while (activeLogoFetchCount < MAX_CONCURRENT_SUPER_ADMIN_LOGO_FETCHES && logoFetchWaitQueue.length > 0) {
    const next = logoFetchWaitQueue.shift();
    if (next) {
      activeLogoFetchCount += 1;
      next(false);
    }
  }
}

/**
 * Returns true when `logoUrl` is already a directly renderable image URI
 * (`data:image/...` or a standard `.png`/`.jpg`/`.jpeg`/`.webp`/`.gif` asset)
 * so `<Image>` can fetch and cache it natively without a redundant JS download.
 * Returns false for `.ico` files and extensionless proxy endpoints that may
 * serve `.ico` bytes.
 */
export function isDirectRenderableSuperAdminLogoUrl(logoUrl?: string | null): boolean {
  const raw = String(logoUrl ?? '').trim();
  if (!raw || isLocalBridgePlaceholderLogoUrl(raw)) return false;
  if (/^data:image\//i.test(raw)) return true;
  return DIRECT_RENDERABLE_IMAGE_EXT_RE.test(raw);
}

/**
 * Synchronously reads an unexpired cached logo resolution (`data:` URI,
 * versioned URL, or `''` for known 404), or returns `null` when not cached.
 */
export function getCachedSuperAdminLogoUri(logoUrl: string): string | null {
  const cleanUrl = String(logoUrl ?? '').trim();
  if (!cleanUrl) return '';
  if (/^data:image\//i.test(cleanUrl)) return cleanUrl;
  const cached = resolvedLogoCache.get(cleanUrl);
  if (cached && cached.expiresAt > Date.now()) {
    // Refresh LRU recency on hit so active broker logos stay warm.
    resolvedLogoCache.delete(cleanUrl);
    resolvedLogoCache.set(cleanUrl, cached);
    return cached.uri;
  }
  return null;
}

/** Aborts all currently in-flight Super Admin broker logo downloads (`RTX5-MOBILE-4` / `RTX5-MOBILE-6`). */
export function abortInFlightSuperAdminLogoFetches(): number {
  let abortedCount = 0;
  for (const controller of Array.from(activeLogoFetchControllers)) {
    abortedCount += 1;
    try {
      controller.abort();
    } catch {
      // Ignore abort listener errors during lifecycle teardown.
    }
  }
  activeLogoFetchControllers.clear();
  while (logoFetchWaitQueue.length > 0) {
    const waiter = logoFetchWaitQueue.shift();
    if (waiter) {
      abortedCount += 1;
      waiter(true);
    }
  }
  return abortedCount;
}

function getEffectiveLogoCacheMaxEntries(): number {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) {
    return SUPER_ADMIN_LOGO_CACHE_MAX_ENTRIES;
  }
  return Math.min(
    SUPER_ADMIN_LOGO_CACHE_MAX_ENTRIES,
    Math.max(8, Math.round(SUPER_ADMIN_LOGO_CACHE_MAX_ENTRIES * scale)),
  );
}

function getEffectiveLogoCacheMaxBytes(): number {
  return Math.max(512 * 1024, Math.round(SUPER_ADMIN_LOGO_CACHE_MAX_BYTES * getMemoryBudgetScale()));
}

function estimateLogoCacheEntryBytes(key: string, uri: string): number {
  return (key.length + uri.length) * 2 + 64;
}

function deleteResolvedLogoCacheEntry(key: string): void {
  const existing = resolvedLogoCache.get(key);
  if (!existing) return;
  resolvedLogoCache.delete(key);
  resolvedLogoCacheBytes = Math.max(0, resolvedLogoCacheBytes - existing.bytes);
}

function setResolvedLogoCacheEntry(key: string, entry: { uri: string; expiresAt: number }): void {
  deleteResolvedLogoCacheEntry(key);
  const maxEntries = getEffectiveLogoCacheMaxEntries();
  const maxBytes = getEffectiveLogoCacheMaxBytes();
  const entryBytes = estimateLogoCacheEntryBytes(key, entry.uri);
  if (entryBytes > maxBytes) {
    return;
  }
  resolvedLogoCache.set(key, {
    uri: entry.uri,
    expiresAt: entry.expiresAt,
    bytes: entryBytes,
  });
  resolvedLogoCacheBytes += entryBytes;
  while (resolvedLogoCache.size > maxEntries || resolvedLogoCacheBytes > maxBytes) {
    const oldestKey = resolvedLogoCache.keys().next().value;
    if (oldestKey === undefined) break;
    deleteResolvedLogoCacheEntry(oldestKey);
  }
}

export function clearSuperAdminBrokerLogoCache(): void {
  resolvedLogoCache.clear();
  resolvedLogoCacheBytes = 0;
}

registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' || reason === 'manual') {
    resolvedLogoCache.clear();
    resolvedLogoCacheBytes = 0;
    return;
  }
  if (resolvedLogoCache.size === 0) {
    return;
  }
  const scale = getMemoryBudgetScale();
  const maxBackgroundEntries = Math.max(4, Math.round(16 * scale));
  const maxBackgroundBytes = Math.max(256 * 1024, Math.round(getEffectiveLogoCacheMaxBytes() * 0.5));
  while (resolvedLogoCache.size > maxBackgroundEntries || resolvedLogoCacheBytes > maxBackgroundBytes) {
    const oldestKey = resolvedLogoCache.keys().next().value;
    if (oldestKey === undefined) break;
    deleteResolvedLogoCacheEntry(oldestKey);
  }
});
const inFlightLogoResolutions = new Map<string, Promise<string>>();

// Base64 alphabet for pure-JS encoding (works identically in Hermes, JSC, V8, and Node).
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_CODES = new Uint8Array(64);
for (let idx = 0; idx < 64; idx += 1) {
  BASE64_CODES[idx] = BASE64_ALPHABET.charCodeAt(idx);
}
const BASE64_PAD_CODE = 61; // '='
// Encode 1,536 input bytes (512 triplets -> 2,048 base64 chars) per String.fromCharCode
// block instead of allocating 34,000+ 4-char strings for ~100 KB PNG logos.
const BASE64_BLOCK_BYTES = 1536;
const BASE64_BLOCK_CHARS = 2048;

function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return '';

  const chunks: string[] = [];
  const blockLen = len < BASE64_BLOCK_BYTES ? Math.ceil(len / 3) * 4 : BASE64_BLOCK_CHARS;
  const codeBuf = new Array<number>(blockLen);

  let i = 0;
  while (i < len) {
    const blockEnd = Math.min(i + BASE64_BLOCK_BYTES, len);
    const fullTripletEnd = i + Math.floor((blockEnd - i) / 3) * 3;
    let out = 0;

    for (; i < fullTripletEnd; i += 3) {
      const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
      codeBuf[out++] = BASE64_CODES[(n >>> 18) & 63];
      codeBuf[out++] = BASE64_CODES[(n >>> 12) & 63];
      codeBuf[out++] = BASE64_CODES[(n >>> 6) & 63];
      codeBuf[out++] = BASE64_CODES[n & 63];
    }

    if (blockEnd === len && i < len) {
      const remaining = len - i;
      if (remaining === 1) {
        const n = bytes[i] << 16;
        codeBuf[out++] = BASE64_CODES[(n >>> 18) & 63];
        codeBuf[out++] = BASE64_CODES[(n >>> 12) & 63];
        codeBuf[out++] = BASE64_PAD_CODE;
        codeBuf[out++] = BASE64_PAD_CODE;
        i += 1;
      } else if (remaining === 2) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
        codeBuf[out++] = BASE64_CODES[(n >>> 18) & 63];
        codeBuf[out++] = BASE64_CODES[(n >>> 12) & 63];
        codeBuf[out++] = BASE64_CODES[(n >>> 6) & 63];
        codeBuf[out++] = BASE64_PAD_CODE;
        i += 2;
      }
    }

    chunks.push(
      out === codeBuf.length
        ? String.fromCharCode.apply(null, codeBuf)
        : String.fromCharCode.apply(null, codeBuf.slice(0, out)),
    );
  }

  return chunks.length === 1 ? chunks[0] : chunks.join('');
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>> 0
  );
}

function writeUint16LE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
}

function writeUint32LE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
}

function hasPngSignature(bytes: Uint8Array, offset = 0): boolean {
  return (
    bytes.length >= offset + 8 &&
    bytes[offset] === 0x89 &&
    bytes[offset + 1] === 0x50 &&
    bytes[offset + 2] === 0x4e &&
    bytes[offset + 3] === 0x47 &&
    bytes[offset + 4] === 0x0d &&
    bytes[offset + 5] === 0x0a &&
    bytes[offset + 6] === 0x1a &&
    bytes[offset + 7] === 0x0a
  );
}

function hasJpegSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function hasGifSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  );
}

function hasWebpSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function hasIcoSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 22 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    bytes[3] === 0x00
  );
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '10.0.2.2' || host === '0.0.0.0' || host === '::1';
}

/** Returns true when `url` points to a loopback / local-bridge host. */
export function isLoopbackOriginUrl(url?: string | null): boolean {
  const raw = String(url ?? '').trim();
  if (!raw) return false;
  try {
    return isLoopbackHostname(new URL(raw).hostname);
  } catch {
    return false;
  }
}

/**
 * Returns true when `logoUrl` is one of the headless local TCP bridge's
 * non-existent placeholder asset paths (e.g. `http://127.0.0.1:18404/brand/terminal-icon.png`
 * or `http://127.0.0.1:18404/assets/logo.png`).
 */
export function isLocalBridgePlaceholderLogoUrl(logoUrl?: string | null): boolean {
  const raw = String(logoUrl ?? '').trim();
  if (!raw) return false;
  if (/^data:image\//i.test(raw)) return false;

  if (LOCAL_BRIDGE_PLACEHOLDER_LOGO_PATHS.has(raw.toLowerCase())) {
    return true;
  }

  try {
    const parsed = new URL(raw);
    const pathname = parsed.pathname.toLowerCase();
    return (
      isLoopbackHostname(parsed.hostname) &&
      LOCAL_BRIDGE_PLACEHOLDER_LOGO_PATHS.has(pathname)
    );
  } catch {
    return false;
  }
}

/**
 * Extracts the public HTTPS origin of a Super Admin directory base URL
 * (e.g. `https://superadmin.orrnn.com` from `https://superadmin.orrnn.com/api/v2`).
 * Returns `''` for loopback or invalid URLs.
 */
export function resolveSuperAdminOrigin(directoryBaseUrl?: string | null): string {
  const raw = String(directoryBaseUrl ?? '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (isLoopbackHostname(parsed.hostname)) return '';
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    parsed.protocol = 'https:';
    return parsed.origin;
  } catch {
    return '';
  }
}

/**
 * Normalizes a logo URL returned by Super Admin against Super Admin's public origin.
 * Rewrites internal reverse-proxy loopback URLs (such as
 * `https://127.0.0.1:18102/api/v1/brokers/orrnn/logo`) and relative paths
 * (`/api/v1/brokers/orrnn/logo`) to `https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo`.
 */
export function normalizeSuperAdminLogoUrl(
  rawLogoUrl: string | null | undefined,
  superAdminBaseUrl: string,
): string {
  const raw = String(rawLogoUrl ?? '').trim();
  if (!raw) return '';
  if (/^data:image\//i.test(raw)) return raw;

  const superAdminOrigin = resolveSuperAdminOrigin(superAdminBaseUrl);

  if (/^\/\//.test(raw)) {
    return `https:${raw}`;
  }

  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (isLoopbackHostname(parsed.hostname)) {
        if (!superAdminOrigin) return '';
        const rewritten = new URL(`${parsed.pathname}${parsed.search}`, `${superAdminOrigin}/`);
        return rewritten.toString();
      }
      if (parsed.protocol === 'http:') {
        parsed.protocol = 'https:';
      }
      return parsed.toString();
    } catch {
      return '';
    }
  }

  if (!superAdminOrigin) return '';

  try {
    const base = raw.startsWith('/')
      ? `${superAdminOrigin}/`
      : `${superAdminBaseUrl.replace(/\/+$/, '')}/`;
    const resolved = new URL(raw, base);
    if (resolved.protocol === 'http:' && !isLoopbackHostname(resolved.hostname)) {
      resolved.protocol = 'https:';
    }
    return resolved.toString();
  } catch {
    return '';
  }
}

/** Builds Super Admin's canonical broker logo endpoint URL for a broker ID. */
export function buildSuperAdminBrokerLogoUrl(
  brokerId: string,
  superAdminBaseUrl: string,
): string {
  const cleanId = String(brokerId ?? '').trim();
  const superAdminOrigin = resolveSuperAdminOrigin(superAdminBaseUrl);
  if (!cleanId || !superAdminOrigin) return '';
  return `${superAdminOrigin}/api/v1/brokers/${encodeURIComponent(cleanId)}/logo`;
}

function readRawLogoFromRecord(record: Record<string, unknown>): string {
  for (const key of SUPER_ADMIN_LOGO_KEYS) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }

  for (const nestedKey of SUPER_ADMIN_LOGO_NESTED_KEYS) {
    const nested = record[nestedKey];
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) continue;
    const nestedRecord = nested as Record<string, unknown>;
    for (const key of SUPER_ADMIN_LOGO_KEYS) {
      const val = nestedRecord[key];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
  }

  return '';
}

/**
 * Extracts a map of `lowercase(broker_id) -> normalized Super Admin logo URL`
 * from a raw Super Admin `/broker/servers` payload, even when endpoint validation
 * rejects raw-IP routing rows on Binary TCP builds.
 */
export function extractSuperAdminBrokerLogos(
  payload: unknown,
  directoryBaseUrl: string,
): ReadonlyMap<string, string> {
  const logos = new Map<string, string>();
  const envelope = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : null;

  const rows: unknown[] = Array.isArray(payload)
    ? payload
    : Array.isArray(envelope?.brokers)
      ? envelope.brokers
      : Array.isArray(envelope?.servers)
        ? envelope.servers
        : Array.isArray(envelope?.value)
          ? envelope.value
          : Array.isArray(envelope?.data)
            ? envelope.data
            : [];

  for (const item of rows) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (record.enabled === false || record.active === false) continue;

    const brokerId = typeof record.broker_id === 'string' ? record.broker_id.trim().toLowerCase() : '';
    if (!brokerId || logos.has(brokerId)) continue;

    const rawLogo = readRawLogoFromRecord(record);
    if (!rawLogo) continue;

    const normalized = normalizeSuperAdminLogoUrl(rawLogo, directoryBaseUrl);
    if (normalized && !isLocalBridgePlaceholderLogoUrl(normalized)) {
      logos.set(brokerId, normalized);
    }
  }

  return logos;
}

/**
 * Converts a Windows `.ico` binary payload into a `data:image/png;base64,...`
 * (when an embedded PNG entry exists, the standard for modern >=256px icons) or
 * `data:image/bmp;base64,...` (for legacy uncompressed DIB entries).
 *
 * Returns `null` if the buffer is not a valid `.ico` image.
 */
export function convertIcoBytesToImageDataUri(bytes: Uint8Array): string | null {
  if (!hasIcoSignature(bytes)) return null;

  const entryCount = readUint16LE(bytes, 4);
  if (entryCount === 0 || bytes.length < 6 + entryCount * 16) return null;

  let bestPng: { area: number; slice: Uint8Array } | null = null;
  let bestDib: { area: number; bpp: number; slice: Uint8Array } | null = null;

  for (let i = 0; i < entryCount; i += 1) {
    const dirOffset = 6 + i * 16;
    const width = bytes[dirOffset] === 0 ? 256 : bytes[dirOffset];
    const height = bytes[dirOffset + 1] === 0 ? 256 : bytes[dirOffset + 1];
    const bpp = readUint16LE(bytes, dirOffset + 6);
    const dataSize = readUint32LE(bytes, dirOffset + 8);
    const dataOffset = readUint32LE(bytes, dirOffset + 12);

    if (dataSize === 0 || dataOffset < 6 + entryCount * 16 || dataOffset + dataSize > bytes.length) {
      continue;
    }

    const area = width * height;
    if (hasPngSignature(bytes, dataOffset)) {
      if (!bestPng || area > bestPng.area) {
        bestPng = { area, slice: bytes.subarray(dataOffset, dataOffset + dataSize) };
      }
      continue;
    }

    // Standard BITMAPINFOHEADER inside ICO is 40 bytes.
    if (dataSize >= 40 && readUint32LE(bytes, dataOffset) === 40) {
      if (!bestDib || area > bestDib.area || (area === bestDib.area && bpp > bestDib.bpp)) {
        bestDib = { area, bpp, slice: bytes.subarray(dataOffset, dataOffset + dataSize) };
      }
    }
  }

  if (bestPng) {
    return `data:image/png;base64,${encodeUint8ArrayToBase64(bestPng.slice)}`;
  }

  if (bestDib) {
    const dib = bestDib.slice;
    const headerSize = readUint32LE(dib, 0);
    const width = readUint32LE(dib, 4);
    const rawHeight = readUint32LE(dib, 8);
    const bitCount = readUint16LE(dib, 14);
    const colorsUsed = readUint32LE(dib, 32);

    if (width > 0 && rawHeight >= 2 && (bitCount === 32 || bitCount === 24 || bitCount === 8 || bitCount === 4 || bitCount === 1)) {
      const actualHeight = rawHeight >>> 1;
      const paletteEntries = colorsUsed > 0 ? colorsUsed : (bitCount <= 8 ? (1 << bitCount) : 0);
      const paletteBytes = paletteEntries * 4;
      const rowStride = ((width * bitCount + 31) >>> 5) * 4;
      const pixelBytes = rowStride * actualHeight;
      const usableDibLength = Math.min(dib.length, headerSize + paletteBytes + pixelBytes);

      const bmp = new Uint8Array(14 + usableDibLength);
      // BITMAPFILEHEADER ("BM")
      bmp[0] = 0x42;
      bmp[1] = 0x4d;
      writeUint32LE(bmp, 2, bmp.length);
      writeUint16LE(bmp, 6, 0);
      writeUint16LE(bmp, 8, 0);
      writeUint32LE(bmp, 10, 14 + headerSize + paletteBytes);

      // Copy DIB header + palette + XOR pixel rows and fix doubled ICO height.
      bmp.set(dib.subarray(0, usableDibLength), 14);
      writeUint32LE(bmp, 14 + 8, actualHeight);
      writeUint32LE(bmp, 14 + 20, Math.max(0, usableDibLength - headerSize - paletteBytes));

      return `data:image/bmp;base64,${encodeUint8ArrayToBase64(bmp)}`;
    }
  }

  return null;
}

function appendQueryParam(url: string, key: string, value: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set(key, value);
    return parsed.toString();
  } catch {
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
}

function normalizeEtagToken(rawEtag: string | null | undefined): string {
  const cleaned = String(rawEtag ?? '')
    .trim()
    .replace(/^W\//i, '')
    .replace(/^"+|"+$/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '');
  return cleaned;
}

/**
 * Fetches a Super Admin broker logo URL (bypassing stale 1-hour HTTP/native
 * image caches on refresh) and returns a URI guaranteed to render cleanly in
 * React Native `<Image>` on both Android (Fresco) and iOS:
 * - Standard PNG / JPEG / WebP / GIF: returns the HTTPS URL stamped with Super
 *   Admin's `ETag` / version query param (`?v=...`) so native `<Image>` drops
 *   old cached bytes the instant the logo is replaced in Super Admin.
 * - Windows `.ico` (`image/vnd.microsoft.icon`): extracts the embedded PNG (or
 *   BMP) and returns a fresh `data:image/png;base64,...` URI so Android Fresco
 *   renders it reliably without failing on `.ico`.
 * - HTTP 404 / non-image body: returns `''` so the UI shows clean initials.
 */
export async function resolveRenderableSuperAdminLogoUri(
  logoUrl: string,
  options?: { timeoutMs?: number; forceRefresh?: boolean },
): Promise<string> {
  const cleanUrl = String(logoUrl ?? '').trim();
  if (!cleanUrl) return '';
  if (/^data:image\//i.test(cleanUrl)) return cleanUrl;

  const forceRefresh = options?.forceRefresh === true;
  const now = Date.now();
  const cached = resolvedLogoCache.get(cleanUrl);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    resolvedLogoCache.delete(cleanUrl);
    resolvedLogoCache.set(cleanUrl, cached);
    return cached.uri;
  }

  // Standard directly-renderable image extensions (`.png`/`.jpg`/`.jpeg`/`.webp`/`.gif`)
  // never need a JS `arrayBuffer()` probe on non-forced loads: let `<Image>` download
  // once and honor native HTTP caching instead of fetching every logo twice.
  if (!forceRefresh && isDirectRenderableSuperAdminLogoUrl(cleanUrl)) {
    setResolvedLogoCacheEntry(cleanUrl, {
      uri: cleanUrl,
      expiresAt: now + SUPER_ADMIN_LOGO_SUCCESS_TTL_MS,
    });
    return cleanUrl;
  }

  if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
    return cached?.uri || cleanUrl;
  }

  const inFlightKey = `${cleanUrl}::${forceRefresh ? '1' : '0'}`;
  const pending = inFlightLogoResolutions.get(inFlightKey);
  if (pending) {
    return pending;
  }

  const timeoutMs = options?.timeoutMs ?? SUPER_ADMIN_LOGO_FETCH_TIMEOUT_MS;
  // Acquire a bounded concurrency slot synchronously when available so single
  // logo fetches still initiate on the current turn (zero extra microtask delay).
  const acquiredSynchronously = activeLogoFetchCount < MAX_CONCURRENT_SUPER_ADMIN_LOGO_FETCHES;
  if (acquiredSynchronously) {
    activeLogoFetchCount += 1;
  }

  const request = (async (): Promise<string> => {
    let holdsSlot = acquiredSynchronously;
    if (!holdsSlot) {
      const abortedWhileQueued = await new Promise<boolean>((resolve) => {
        logoFetchWaitQueue.push(resolve);
      });
      if (abortedWhileQueued || isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
        if (!abortedWhileQueued) {
          releaseLogoFetchSlot();
        }
        return cached?.uri || cleanUrl;
      }
      holdsSlot = true;
    }

    ensureLogoLifecycleSubscription();

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    if (controller) {
      activeLogoFetchControllers.add(controller);
    }
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    // Super Admin sends `Cache-Control: public, max-age=3600` on `/api/v1/brokers/:id/logo`.
    // Bust OkHttp/NSURLSession/proxy caches with both no-cache headers and a timestamp query
    // parameter ONLY on explicit `forceRefresh` so cold starts reuse cached assets.
    const fetchUrl = forceRefresh
      ? appendQueryParam(cleanUrl, '_rtx5v', String(Date.now()))
      : cleanUrl;

    try {
      const fetchInit = applyIosLoopbackConnectionCloseHeader(fetchUrl, {
        method: 'GET',
        ...(forceRefresh ? { cache: 'no-store' as const } : {}),
        headers: forceRefresh
          ? {
            accept: 'image/png,image/webp,image/jpeg,image/*,*/*;q=0.8',
            'cache-control': 'no-cache, no-store, max-age=0',
            pragma: 'no-cache',
          }
          : {
            accept: 'image/png,image/webp,image/jpeg,image/*,*/*;q=0.8',
          },
        ...(controller ? { signal: controller.signal } : {}),
      });
      const response = await fetch(fetchUrl, fetchInit);

      if (!response.ok) {
        if (response.status === 404 || response.status === 410) {
          setResolvedLogoCacheEntry(cleanUrl, {
            uri: '',
            expiresAt: Date.now() + SUPER_ADMIN_LOGO_MISSING_TTL_MS,
          });
          return '';
        }
        return cached?.uri || cleanUrl;
      }

      const contentType = String(response.headers?.get?.('content-type') ?? '').toLowerCase();
      const etagToken = normalizeEtagToken(response.headers?.get?.('etag'));
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);

      if (bytes.length === 0) {
        setResolvedLogoCacheEntry(cleanUrl, {
          uri: '',
          expiresAt: Date.now() + SUPER_ADMIN_LOGO_MISSING_TTL_MS,
        });
        return '';
      }

      if (hasIcoSignature(bytes) || contentType.includes('icon')) {
        const converted = convertIcoBytesToImageDataUri(bytes);
        if (converted) {
          setResolvedLogoCacheEntry(cleanUrl, {
            uri: converted,
            expiresAt: Date.now() + SUPER_ADMIN_LOGO_SUCCESS_TTL_MS,
          });
          return converted;
        }
      }

      if (
        hasPngSignature(bytes) ||
        hasJpegSignature(bytes) ||
        hasWebpSignature(bytes) ||
        hasGifSignature(bytes)
      ) {
        const versionedUrl = etagToken
          ? appendQueryParam(cleanUrl, 'v', etagToken)
          : cleanUrl;
        setResolvedLogoCacheEntry(cleanUrl, {
          uri: versionedUrl,
          expiresAt: Date.now() + SUPER_ADMIN_LOGO_SUCCESS_TTL_MS,
        });
        return versionedUrl;
      }

      // Non-image response (e.g. JSON or HTML error page with 200 status).
      setResolvedLogoCacheEntry(cleanUrl, {
        uri: '',
        expiresAt: Date.now() + SUPER_ADMIN_LOGO_MISSING_TTL_MS,
      });
      return '';
    } catch {
      // Transient timeout / offline: preserve last known logo (or let `<Image>` try directly).
      return cached?.uri || cleanUrl;
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (controller) activeLogoFetchControllers.delete(controller);
      inFlightLogoResolutions.delete(inFlightKey);
      if (holdsSlot) {
        releaseLogoFetchSlot();
      }
    }
  })();

  inFlightLogoResolutions.set(inFlightKey, request);
  return request;
}

/** Test helper to clear the in-memory Super Admin logo inspection cache. */
export function __clearSuperAdminBrokerLogoCacheForTests(): void {
  abortInFlightSuperAdminLogoFetches();
  activeLogoFetchCount = 0;
  resolvedLogoCache.clear();
  inFlightLogoResolutions.clear();
}

/** Returns read-only diagnostics about the broker logo cache. */
export function getSuperAdminBrokerLogoCacheStats(): { entryCount: number; approxBytes: number } {
  let approxBytes = 0;
  for (const [key, entry] of resolvedLogoCache.entries()) {
    // JS UTF-16 strings use ~2 bytes per code unit (data:image/png base64 logos dominate).
    approxBytes += (key.length + (entry.uri?.length ?? 0)) * 2;
  }
  return {
    entryCount: resolvedLogoCache.size,
    approxBytes,
  };
}
