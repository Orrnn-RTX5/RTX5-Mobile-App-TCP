// ============================================================================
// FILE: src/api/depth.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Provides live Level 2 Depth of Market (DOM) snapshot fetching from
//   Gateway `GET /api/v2/depth/{symbol}` plus real-time WebSocket (`depth.{SYM}`)
//   and Binary TCP (`0x24` FrameBinaryDepthBatch) updates.
//   Never fabricates or synthesizes depth levels; surfaces HTTP 501 cleanly as
//   "Depth unavailable (501)".
// ============================================================================

import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
} from '../state/activeBrokerSession';
import { getPublicBrokerContext, publicBrokerFetch } from '../state/publicBrokerContext';
import { apiClient } from './apiClient';
import { brokerApi } from './brokerApi';
import { createFeedWebSocket } from './ws/feedWebSocket';
import { resolveFullJitterBackoffMs } from './ws/reconnectBackoff';
import { isSocketAuthenticationFailure } from './ws/socketClosePolicy';
import { getAccountSpreadMarkup } from '../market/accountSpreadMarkup';
import { applySpreadMarkupToBookLevels } from '../market/spreadMarkup';
import {
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../utils/apiLatency';
import {
  isLoopbackBridgeUrl,
  waitForLoopbackBridgeReady,
} from '../utils/loopbackBridgeReady';

export const DEPTH_DEFAULT_LEVELS = 10;
export const DEPTH_UNAVAILABLE_501_MESSAGE = 'Depth unavailable (501)';
export const FRAME_BINARY_DEPTH_BATCH = 0x24;
export const DEPTH_WS_HEARTBEAT_INTERVAL_MS = 20_000;
export const DEPTH_WS_SILENCE_TIMEOUT_MS = 45_000;
export const DEPTH_ANDROID_RESUME_STAGGER_MS = 240;

const BINARY_SYMBOL_MAX_BYTES = 16;
const BINARY_DEPTH_MAX_LEVELS = 10;
const BINARY_DEPTH_HEADER_SIZE = 40;
const BINARY_DEPTH_LEVEL_SIZE = 16;
const BINARY_DEPTH_RECORD_SIZE = 360;
const TWO_POW_32 = 4294967296;

export interface DepthLevel {
  price: number;
  size: number;
  priceText: string;
  sizeText: string;
  total: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
  spread: string | null;
  timestamp: number;
  source: 'rest' | 'ws' | 'tcp';
}

export class DepthUnavailableError extends Error {
  constructor(
    public readonly status: number,
    message = status === 501 ? DEPTH_UNAVAILABLE_501_MESSAGE : `Depth unavailable (${status})`,
  ) {
    super(message);
    this.name = 'DepthUnavailableError';
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
);

export const normalizeDepthSymbol = (value: unknown): string => (
  typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '')
    : ''
);

const toPositiveFinite = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
};

const toLevelText = (raw: unknown, fallbackNum: number): string => {
  if (typeof raw === 'string' && raw.trim() !== '') return raw.trim();
  return String(fallbackNum);
};

const SIDE_BID_VALUES = new Set(['bid', 'buy', 'b', 'bid_market', 'buy_market', 'book_buy']);
const SIDE_ASK_VALUES = new Set(['ask', 'sell', 'a', 's', 'offer', 'ask_market', 'sell_market', 'book_sell']);

const countPriceDecimals = (priceText: string): number => {
  const trimmed = priceText.trim();
  const expMatch = trimmed.match(/e-(\d+)$/i);
  if (expMatch) {
    const exp = Number(expMatch[1]);
    return Number.isFinite(exp) ? Math.min(10, Math.max(0, exp)) : 0;
  }
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) return 0;
  return Math.min(10, Math.max(0, trimmed.length - dotIdx - 1));
};

const parseRawDepthItem = (
  item: unknown,
): { price: number; size: number; priceText: string; sizeText: string; side: 'bid' | 'ask' | null } | null => {
  let rawPrice: unknown;
  let rawSize: unknown;
  let side: 'bid' | 'ask' | null = null;

  if (Array.isArray(item)) {
    rawPrice = item[0];
    rawSize = item[1];
  } else {
    const rec = asRecord(item);
    if (!rec) return null;
    rawPrice = rec.price ?? rec.rate;
    rawSize = rec.size ?? rec.volume ?? rec.qty ?? rec.quantity ?? rec.amount ?? rec.lots;

    const rawSide = rec.side ?? rec.type ?? rec.book_side ?? rec.bookSide ?? rec.direction ?? rec.kind;
    if (typeof rawSide === 'string') {
      const normalizedSide = rawSide.trim().toLowerCase();
      if (SIDE_BID_VALUES.has(normalizedSide)) side = 'bid';
      else if (SIDE_ASK_VALUES.has(normalizedSide)) side = 'ask';
    } else if (typeof rec.is_bid === 'boolean') {
      side = rec.is_bid ? 'bid' : 'ask';
    } else if (typeof rec.isBid === 'boolean') {
      side = rec.isBid ? 'bid' : 'ask';
    }
  }

  const price = toPositiveFinite(rawPrice);
  const size = toPositiveFinite(rawSize);
  if (price === null || size === null) return null;

  return {
    price,
    size,
    priceText: toLevelText(rawPrice, price),
    sizeText: toLevelText(rawSize, size),
    side,
  };
};

const normalizeDepthSide = (
  rawLevels: unknown,
  maxLevels: number,
  direction: 'desc' | 'asc',
): DepthLevel[] => {
  if (!Array.isArray(rawLevels) || rawLevels.length === 0) return [];
  const byPrice = new Map<number, { price: number; size: number; priceText: string; sizeText: string }>();

  for (const item of rawLevels) {
    const parsed = parseRawDepthItem(item);
    if (!parsed) continue;
    const existing = byPrice.get(parsed.price);
    if (existing) {
      existing.size += parsed.size;
      existing.sizeText = String(existing.size);
    } else {
      byPrice.set(parsed.price, {
        price: parsed.price,
        size: parsed.size,
        priceText: parsed.priceText,
        sizeText: parsed.sizeText,
      });
    }
  }

  const sorted = Array.from(byPrice.values()).sort((a, b) => (
    direction === 'desc' ? b.price - a.price : a.price - b.price
  ));

  const out: DepthLevel[] = [];
  let runningTotal = 0;
  for (const level of sorted) {
    if (out.length >= maxLevels) break;
    runningTotal += level.size;
    out.push({
      price: level.price,
      size: level.size,
      priceText: level.priceText,
      sizeText: level.sizeText,
      total: runningTotal,
    });
  }
  return out;
};

const extractFlatDepthEntries = (
  rawEntries: unknown,
): { bids: unknown[]; asks: unknown[] } => {
  const bids: unknown[] = [];
  const asks: unknown[] = [];
  if (!Array.isArray(rawEntries)) return { bids, asks };

  for (const item of rawEntries) {
    const parsed = parseRawDepthItem(item);
    if (!parsed) continue;
    if (parsed.side === 'bid') bids.push(item);
    else if (parsed.side === 'ask') asks.push(item);
  }
  return { bids, asks };
};

const mergeTopOfBookSide = (
  existingSide: unknown[],
  rawPrice: unknown,
  rawSize: unknown,
): unknown[] => {
  const price = toPositiveFinite(rawPrice);
  const size = toPositiveFinite(rawSize);
  if (price === null || size === null) return existingSide;

  const alreadyHasPrice = existingSide.some((item) => {
    const parsed = parseRawDepthItem(item);
    return parsed !== null && parsed.price === price;
  });
  if (alreadyHasPrice) return existingSide;

  return [{ price: rawPrice, size: rawSize }, ...existingSide];
};

const computeSpreadText = (
  rawSpread: unknown,
  bids: readonly DepthLevel[],
  asks: readonly DepthLevel[],
): string | null => {
  if (typeof rawSpread === 'string' && rawSpread.trim() !== '') return rawSpread.trim();
  if (typeof rawSpread === 'number' && Number.isFinite(rawSpread) && rawSpread >= 0) {
    return String(rawSpread);
  }
  const bestBid = bids[0]?.price;
  const bestAsk = asks[0]?.price;
  if (bestBid !== undefined && bestAsk !== undefined && bestAsk >= bestBid) {
    const diff = bestAsk - bestBid;
    if (diff === 0) return '0';
    const decimals = Math.max(
      countPriceDecimals(bids[0].priceText),
      countPriceDecimals(asks[0].priceText),
      countPriceDecimals(String(bestBid)),
      countPriceDecimals(String(bestAsk)),
    );
    const formatted = diff.toFixed(decimals).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
    return formatted || '0';
  }
  return null;
};

const applyAccountSpreadMarkupToOrderBook = (
  symbol: string,
  bids: DepthLevel[],
  asks: DepthLevel[],
  rawSpread: unknown,
): { bids: DepthLevel[]; asks: DepthLevel[]; spread: string | null } => {
  const spreadEntry = getAccountSpreadMarkup(symbol);
  if (!spreadEntry) {
    return { bids, asks, spread: computeSpreadText(rawSpread, bids, asks) };
  }

  const formatShapedLevels = (rawLevels: DepthLevel[], shapedLevels: DepthLevel[]): DepthLevel[] => {
    if (shapedLevels === rawLevels) return rawLevels;
    let total = 0;
    return shapedLevels.map((level, index) => {
      total += level.size;
      const original = rawLevels[index];
      const priceText = original && original.price === level.price
        ? level.priceText
        : level.price.toFixed(spreadEntry.digits);
      return {
        ...level,
        priceText,
        total,
      };
    });
  };

  const shapedBidsRaw = applySpreadMarkupToBookLevels(bids, 'bid', spreadEntry, asks);
  const shapedAsksRaw = applySpreadMarkupToBookLevels(asks, 'ask', spreadEntry, bids);
  const shapedBids = formatShapedLevels(bids, shapedBidsRaw);
  const shapedAsks = formatShapedLevels(asks, shapedAsksRaw);
  const changed = shapedBids !== bids || shapedAsks !== asks;

  return {
    bids: shapedBids,
    asks: shapedAsks,
    spread: computeSpreadText(changed ? null : rawSpread, shapedBids, shapedAsks),
  };
};

export function normalizeOrderBookPayload(
  payload: unknown,
  fallbackSymbol: string,
  maxLevels = DEPTH_DEFAULT_LEVELS,
  source: OrderBookSnapshot['source'] = 'rest',
): OrderBookSnapshot | null {
  const root = asRecord(payload);
  if (!root) return null;
  const inner = asRecord(root.data) ?? asRecord(root.book) ?? root;

  const symbol = normalizeDepthSymbol(inner.symbol ?? root.symbol) || normalizeDepthSymbol(fallbackSymbol);
  if (!symbol) return null;

  const flat = extractFlatDepthEntries(inner.entries ?? inner.levels);
  const top = asRecord(inner.top);

  let rawBids: unknown[] = Array.isArray(inner.bids)
    ? inner.bids
    : flat.bids.length > 0
      ? flat.bids
      : Array.isArray(top?.bids)
        ? top.bids
        : [];
  let rawAsks: unknown[] = Array.isArray(inner.asks)
    ? inner.asks
    : flat.asks.length > 0
      ? flat.asks
      : Array.isArray(top?.asks)
        ? top.asks
        : [];

  if (top) {
    const topBidRec = asRecord(top.bid);
    const topAskRec = asRecord(top.ask);
    rawBids = mergeTopOfBookSide(
      rawBids,
      topBidRec ? (topBidRec.price ?? topBidRec.rate) : (top.bid ?? top.bid_price ?? top.bidPrice),
      topBidRec
        ? (topBidRec.size ?? topBidRec.volume ?? topBidRec.qty)
        : (top.bid_size ?? top.bidSize ?? top.bid_volume ?? top.bidVolume ?? top.bid_qty ?? top.bidQty),
    );
    rawAsks = mergeTopOfBookSide(
      rawAsks,
      topAskRec ? (topAskRec.price ?? topAskRec.rate) : (top.ask ?? top.ask_price ?? top.askPrice),
      topAskRec
        ? (topAskRec.size ?? topAskRec.volume ?? topAskRec.qty)
        : (top.ask_size ?? top.askSize ?? top.ask_volume ?? top.askVolume ?? top.ask_qty ?? top.askQty),
    );
  }

  const bids = normalizeDepthSide(rawBids, maxLevels, 'desc');
  const asks = normalizeDepthSide(rawAsks, maxLevels, 'asc');
  if (bids.length === 0 && asks.length === 0) return null;

  // Reject crossed order books (bestAsk < bestBid) — fail closed cleanly.
  if (bids.length > 0 && asks.length > 0 && asks[0].price < bids[0].price) {
    return null;
  }

  const rawTs = Number(inner.timestamp ?? inner.received_at_ms ?? root.timestamp ?? Date.now());
  const timestamp = Number.isFinite(rawTs) && rawTs > 0
    ? (rawTs < 100_000_000_000 ? rawTs * 1000 : rawTs)
    : Date.now();

  const shaped = applyAccountSpreadMarkupToOrderBook(symbol, bids, asks, inner.spread);

  return {
    symbol,
    bids: shaped.bids,
    asks: shaped.asks,
    spread: shaped.spread,
    timestamp,
    source,
  };
}

const decodeFixedAsciiSymbol = (bytes: Uint8Array, offset: number): string => {
  let len = 0;
  while (len < BINARY_SYMBOL_MAX_BYTES && bytes[offset + len] !== 0) {
    len += 1;
  }
  if (len === 0) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out.trim().toUpperCase();
};

const readUint64LE = (view: DataView, offset: number): number => (
  view.getUint32(offset, true) + view.getUint32(offset + 4, true) * TWO_POW_32
);

/** Pure decoder for Gateway/bridge `0x24` `FrameBinaryDepthBatch` payloads. */
export function decodeBinaryDepthBatchPayload(
  payload: Uint8Array,
  maxLevels = DEPTH_DEFAULT_LEVELS,
): OrderBookSnapshot[] {
  if (!payload || payload.byteLength < 2) return [];
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const count = view.getUint16(0, true);
  const maxRecords = Math.min(count, Math.floor((payload.byteLength - 2) / BINARY_DEPTH_RECORD_SIZE));
  const books: OrderBookSnapshot[] = [];
  let off = 2;

  for (let i = 0; i < maxRecords; i += 1, off += BINARY_DEPTH_RECORD_SIZE) {
    const symbol = decodeFixedAsciiSymbol(payload, off);
    if (!symbol) continue;

    const rawTsMs = readUint64LE(view, off + 16);
    const bidCount = Math.min(payload[off + 32], BINARY_DEPTH_MAX_LEVELS, maxLevels);
    const askCount = Math.min(payload[off + 33], BINARY_DEPTH_MAX_LEVELS, maxLevels);

    const bids: DepthLevel[] = [];
    let bidTotal = 0;
    const bidsBase = off + BINARY_DEPTH_HEADER_SIZE;
    for (let b = 0; b < bidCount; b += 1) {
      const levelOff = bidsBase + b * BINARY_DEPTH_LEVEL_SIZE;
      const price = view.getFloat64(levelOff, true);
      const size = view.getFloat64(levelOff + 8, true);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(size) && size > 0) {
        bidTotal += size;
        bids.push({ price, size, priceText: String(price), sizeText: String(size), total: bidTotal });
      }
    }

    const asks: DepthLevel[] = [];
    let askTotal = 0;
    const asksBase = off + BINARY_DEPTH_HEADER_SIZE + BINARY_DEPTH_MAX_LEVELS * BINARY_DEPTH_LEVEL_SIZE;
    for (let a = 0; a < askCount; a += 1) {
      const levelOff = asksBase + a * BINARY_DEPTH_LEVEL_SIZE;
      const price = view.getFloat64(levelOff, true);
      const size = view.getFloat64(levelOff + 8, true);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(size) && size > 0) {
        askTotal += size;
        asks.push({ price, size, priceText: String(price), sizeText: String(size), total: askTotal });
      }
    }

    if (bids.length === 0 && asks.length === 0) continue;
    if (bids.length > 0 && asks.length > 0 && asks[0].price < bids[0].price) continue;

    const shaped = applyAccountSpreadMarkupToOrderBook(symbol, bids, asks, null);

    books.push({
      symbol,
      bids: shaped.bids,
      asks: shaped.asks,
      spread: shaped.spread,
      timestamp: rawTsMs > 0 ? rawTsMs : Date.now(),
      source: 'tcp',
    });
  }
  return books;
}

export async function fetchOrderBookDepth(
  symbol: string,
  levels = DEPTH_DEFAULT_LEVELS,
  signal?: AbortSignal,
): Promise<OrderBookSnapshot> {
  const cleanSymbol = normalizeDepthSymbol(symbol);
  if (!cleanSymbol) {
    throw new DepthUnavailableError(400, 'Symbol is required');
  }

  const clampedLevels = Math.max(1, Math.min(100, Math.trunc(levels)));
  const hasSession = Boolean(captureActiveBrokerSession());
  const hasPublicContext = Boolean(getPublicBrokerContext());
  if (!hasSession && !hasPublicContext) {
    throw new DepthUnavailableError(501, DEPTH_UNAVAILABLE_501_MESSAGE);
  }

  const response = hasSession
    ? await apiClient(`/depth/${encodeURIComponent(cleanSymbol)}?levels=${clampedLevels}`, { signal })
    : await publicBrokerFetch(`/api/v2/depth/${encodeURIComponent(cleanSymbol)}?levels=${clampedLevels}`, signal);

  if (!response.ok) {
    const errBody = await response.json().catch(() => null) as {
      error?: string;
      code?: string;
      message?: string;
    } | null;
    const errCode = String(errBody?.error ?? errBody?.code ?? '').trim().toUpperCase();
    if (response.status === 501 || errCode === 'DEPTH_UNSUPPORTED') {
      throw new DepthUnavailableError(501, DEPTH_UNAVAILABLE_501_MESSAGE);
    }
    const serverMessage = typeof errBody?.message === 'string' && errBody.message.trim()
      ? errBody.message.trim()
      : null;
    throw new DepthUnavailableError(
      response.status,
      serverMessage ?? (response.status === 404 ? 'Depth not found (404)' : `Depth unavailable (${response.status})`),
    );
  }

  const payload = await response.json().catch(() => null);
  const book = normalizeOrderBookPayload(payload, cleanSymbol, clampedLevels, 'rest');
  if (!book) {
    throw new DepthUnavailableError(501, DEPTH_UNAVAILABLE_501_MESSAGE);
  }
  return book;
}

export interface DepthSubscriptionCallbacks {
  levels?: number;
  platformOs?: string;
  heartbeatIntervalMs?: number;
  silenceTimeoutMs?: number;
  onSnapshot: (book: OrderBookSnapshot) => void;
  onUnavailable: (message: string) => void;
}

type LazyAppState = {
  currentState?: string;
  addEventListener?: (
    type: 'change' | 'blur' | 'focus',
    listener: (nextState?: string) => void,
  ) => { remove?: () => void } | undefined;
};

const loadReactNativeAppStateSafe = (): LazyAppState | null => {
  try {
    // Lazy require keeps pure-Node depth unit tests free of react-native imports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { AppState?: LazyAppState };
    return rn?.AppState ?? null;
  } catch {
    return null;
  }
};

const loadReactNativePlatformOsSafe = (): string | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: unknown } } | null;
    return typeof rn?.Platform?.OS === 'string' ? rn.Platform.OS : null;
  } catch {
    return null;
  }
};

// Registry of every live depth subscription so OTA quiesce can close all
// depth sockets at once without depending on screens unmounting first.
type DepthSubscriptionHandle = {
  suspend: () => void;
  resume: () => void;
};
const activeDepthSubscriptions = new Set<DepthSubscriptionHandle>();

/**
 * Closes every active depth WebSocket and cancels its reconnect and heartbeat
 * timers cleanly, without unsubscribing the owning screens. Safe to call when
 * no depth socket is active, and it never throws.
 */
export function suspendAllDepthSockets(): void {
  for (const handle of [...activeDepthSubscriptions]) {
    try {
      handle.suspend();
    } catch {
      // Best-effort OTA suspend only: one bad socket must not block the rest.
    }
  }
}

/** Alias kept for callers that describe this as closing every depth socket. */
export const closeAllDepthSockets = suspendAllDepthSockets;

/**
 * Reopens depth sockets that `suspendAllDepthSockets()` closed, when the OTA
 * reload failed or stalled and the quiesce was released. Safe and never throws.
 */
export function resumeAllDepthSockets(): void {
  for (const handle of [...activeDepthSubscriptions]) {
    try {
      handle.resume();
    } catch {
      // Best-effort OTA recovery only: one bad socket must not block the rest.
    }
  }
}

/**
 * Fetches initial `GET /api/v2/depth/{symbol}` and attaches live WebSocket
 * (`depth.{SYM}`) updates with AppState background suspend/resume lifecycle
 * handling and clean disposal.
 */
export function subscribeOrderBookDepth(
  symbol: string,
  callbacks: DepthSubscriptionCallbacks,
): () => void {
  const cleanSymbol = normalizeDepthSymbol(symbol);
  const maxLevels = Math.max(1, Math.min(100, Math.trunc(callbacks.levels ?? DEPTH_DEFAULT_LEVELS)));
  if (!cleanSymbol) {
    callbacks.onUnavailable(DEPTH_UNAVAILABLE_501_MESSAGE);
    return () => {};
  }

  const appState = loadReactNativeAppStateSafe();
  const runtimePlatformOs = callbacks.platformOs ?? loadReactNativePlatformOsSafe();
  let active = true;
  let authFailed = false;
  let isBackground = appState?.currentState === 'background';
  let needsLoopbackReadyCheckOnWake = isBackground;
  const restController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let ws: WebSocket | null = null;
  let wsGeneration = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeWakeTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempts = 0;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let lastFrameAt = 0;
  let pingUnsupported = false;

  const resolvedHeartbeatIntervalMs =
    typeof callbacks.heartbeatIntervalMs === 'number' &&
    Number.isFinite(callbacks.heartbeatIntervalMs) &&
    callbacks.heartbeatIntervalMs > 0
      ? callbacks.heartbeatIntervalMs
      : DEPTH_WS_HEARTBEAT_INTERVAL_MS;
  const resolvedSilenceTimeoutMs =
    typeof callbacks.silenceTimeoutMs === 'number' &&
    Number.isFinite(callbacks.silenceTimeoutMs) &&
    callbacks.silenceTimeoutMs > 0
      ? callbacks.silenceTimeoutMs
      : DEPTH_WS_SILENCE_TIMEOUT_MS;

  const clearReconnectTimer = (): void => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const clearResumeWakeTimer = (): void => {
    if (resumeWakeTimer) {
      clearTimeout(resumeWakeTimer);
      resumeWakeTimer = null;
    }
  };

  const stopHeartbeat = (): void => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  void fetchOrderBookDepth(cleanSymbol, maxLevels, restController?.signal)
    .then((book) => {
      if (active) callbacks.onSnapshot(book);
    })
    .catch((err) => {
      if (!active || restController?.signal.aborted) return;
      if (err instanceof DepthUnavailableError && err.status === 501) {
        callbacks.onUnavailable(DEPTH_UNAVAILABLE_501_MESSAGE);
        return;
      }
      callbacks.onUnavailable(err instanceof Error ? err.message : DEPTH_UNAVAILABLE_501_MESSAGE);
    });

  // Live WebSocket subscription on `depth.{SYMBOL}`
  const capture = captureActiveBrokerSession();
  const publicCtx = getPublicBrokerContext();
  const identity = capture ? getActiveBrokerSessionIdentity(capture.session) : null;
  const resolveWsUrl = async (): Promise<string> => {
    if (capture?.session.tradeWsBase) {
      return brokerApi.getWebSocketUrl();
    }
    return publicCtx?.candleWsBase ?? '';
  };

  const isLifecycleSuspended = (): boolean =>
    isBackground ||
    appState?.currentState === 'background' ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced();

  const closeDepthSocket = (sendUnsubscribe = true): void => {
    stopHeartbeat();
    clearReconnectTimer();
    clearResumeWakeTimer();
    wsGeneration += 1;
    const current = ws;
    ws = null;
    if (!current) return;
    current.onopen = null;
    current.onmessage = null;
    current.onerror = null;
    current.onclose = null;
    try {
      const canSendUnsubscribe =
        sendUnsubscribe &&
        !isLifecycleSuspended() &&
        (!appState || appState.currentState === 'active');
      if (canSendUnsubscribe && current.readyState === WebSocket.OPEN) {
        current.send(JSON.stringify({ type: 'unsubscribe', channel: `depth.${cleanSymbol}` }));
      }
      current.close();
    } catch {
      // Ignore close error.
    }
  };

  const scheduleReconnect = (): void => {
    if (reconnectTimer || !active || authFailed || isLifecycleSuspended()) return;
    if (identity && !isActiveBrokerSessionCurrent(identity)) return;
    const delayMs = resolveFullJitterBackoffMs({
      attempt: reconnectAttempts,
      baseMs: 1_000,
      capMs: 30_000,
    });
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      openDepthSocket();
    }, delayMs);
  };

  const startHeartbeat = (socket: WebSocket, generation: number): void => {
    stopHeartbeat();
    if (
      !active ||
      authFailed ||
      isLifecycleSuspended() ||
      ws !== socket ||
      generation !== wsGeneration ||
      (appState?.currentState && appState.currentState !== 'active')
    ) {
      return;
    }
    lastFrameAt = Date.now();
    heartbeatTimer = setInterval(() => {
      if (
        !active ||
        authFailed ||
        isLifecycleSuspended() ||
        ws !== socket ||
        generation !== wsGeneration ||
        (appState?.currentState && appState.currentState !== 'active')
      ) {
        stopHeartbeat();
        return;
      }
      if (Date.now() - lastFrameAt >= resolvedSilenceTimeoutMs) {
        // Silently dead depth socket: tear down without writing onto dead transport and reconnect.
        closeDepthSocket(false);
        scheduleReconnect();
        return;
      }
      if (!pingUnsupported && socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(JSON.stringify({ type: 'ping' }));
        } catch {
          // Ignore send failure on closing socket; silence watchdog or onclose handles recovery.
        }
      }
    }, resolvedHeartbeatIntervalMs);
    (heartbeatTimer as { unref?: () => void }).unref?.();
  };

  const openDepthSocket = (): void => {
    if (!active || authFailed || isLifecycleSuspended() || ws) return;
    clearReconnectTimer();
    clearResumeWakeTimer();
    const generation = ++wsGeneration;
    void resolveWsUrl()
      .then(async (wsUrl) => {
        if (!active || authFailed || isLifecycleSuspended() || generation !== wsGeneration || !wsUrl) return;
        if (identity && !isActiveBrokerSessionCurrent(identity)) return;
        if (needsLoopbackReadyCheckOnWake && isLoopbackBridgeUrl(wsUrl)) {
          await waitForLoopbackBridgeReady(wsUrl, {
            shouldContinue: () =>
              active && !authFailed && !isLifecycleSuspended() && generation === wsGeneration,
          });
          if (!active || authFailed || isLifecycleSuspended() || generation !== wsGeneration) {
            // Preserve the wake barrier if we were re-suspended mid-await.
            needsLoopbackReadyCheckOnWake = true;
            return;
          }
          if (identity && !isActiveBrokerSessionCurrent(identity)) return;
        }
        needsLoopbackReadyCheckOnWake = false;
        const channel = `depth.${cleanSymbol}`;
        const resolvedPlatformOs = callbacks.platformOs ?? (
          typeof document !== 'undefined' && (typeof navigator === 'undefined' || navigator.product !== 'ReactNative')
            ? 'web'
            : 'native'
        );
        const socket = createFeedWebSocket(wsUrl, resolvedPlatformOs);
        ws = socket;
        socket.onopen = () => {
          if (!active || authFailed || isLifecycleSuspended() || ws !== socket || generation !== wsGeneration) {
            try { socket.close(); } catch { /* ignore */ }
            return;
          }
          pingUnsupported = false;
          try {
            socket.send(JSON.stringify({ type: 'subscribe', channel }));
          } catch {
            // Ignore send failure on closing socket.
          }
          startHeartbeat(socket, generation);
        };
        socket.onmessage = (event) => {
          if (!active || isBackground || ws !== socket || generation !== wsGeneration) return;
          if (identity && !isActiveBrokerSessionCurrent(identity)) return;
          lastFrameAt = Date.now();
          try {
            const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
            const msgType = typeof msg.type === 'string' ? msg.type.trim().toLowerCase() : '';
            if (msgType === 'pong' || msgType === 'heartbeat' || msgType === 'ack') {
              return;
            }
            if (
              msgType === 'error' &&
              typeof msg.code === 'string' &&
              msg.code.trim().toLowerCase() === 'unsupported_request' &&
              typeof msg.request === 'string' &&
              msg.request.trim().toLowerCase() === 'ping'
            ) {
              pingUnsupported = true;
              return;
            }
            const rawChannel = typeof msg.channel === 'string' ? msg.channel.trim() : '';
            const expectedChannelUpper = channel.toUpperCase();
            const msgChannelLower = rawChannel.toLowerCase();
            const expectedChannel = channel.toLowerCase();
            const channelMatches = msgChannelLower === expectedChannel
              || rawChannel.toUpperCase() === expectedChannelUpper
              || (msgChannelLower.startsWith('depth.') && normalizeDepthSymbol(rawChannel.slice(6)) === cleanSymbol);
            if (!channelMatches && msgType !== 'depth') return;
            const book = normalizeOrderBookPayload(msg.data ?? msg, cleanSymbol, maxLevels, 'ws');
            if (book && book.symbol === cleanSymbol) {
              reconnectAttempts = 0;
              callbacks.onSnapshot(book);
            }
          } catch {
            // Ignore non-JSON or unrelated frames.
          }
        };
        socket.onclose = (event) => {
          if (ws === socket) {
            stopHeartbeat();
            ws = null;
            const closeCode = (event as { code?: unknown } | undefined)?.code;
            if (isSocketAuthenticationFailure(closeCode)) {
              authFailed = true;
              clearReconnectTimer();
              return;
            }
            if (active && !authFailed && !isLifecycleSuspended()) {
              scheduleReconnect();
            }
          }
        };
        socket.onerror = () => {
          // Ignore transport error; onclose cleans up the socket handle.
        };
      })
      .catch(() => {
        // REST / 501 status remains authoritative if WS fails; retry WS with backoff while active.
        if (active && !authFailed && !isLifecycleSuspended() && !ws && generation === wsGeneration) {
          scheduleReconnect();
        }
      });
  };

  const appStateSub = appState?.addEventListener?.('change', (nextState) => {
    if (!active) return;
    if (nextState === 'background') {
      isBackground = true;
      needsLoopbackReadyCheckOnWake = true;
      // Do not write an unsubscribe frame onto a closing loopback socket during background transition.
      closeDepthSocket(false);
      return;
    }
    if (nextState === 'inactive') {
      stopHeartbeat();
      clearResumeWakeTimer();
      return;
    }
    if (nextState === 'active') {
      const wasBackground = isBackground;
      isBackground = false;
      if (authFailed) return;
      reconnectAttempts = 0;
      clearReconnectTimer();
      clearResumeWakeTimer();
      if (wasBackground || !ws) {
        if (wasBackground && runtimePlatformOs === 'android') {
          resumeWakeTimer = setTimeout(() => {
            resumeWakeTimer = null;
            if (active && !authFailed && !isLifecycleSuspended() && !ws) {
              openDepthSocket();
            }
          }, DEPTH_ANDROID_RESUME_STAGGER_MS);
          (resumeWakeTimer as { unref?: () => void }).unref?.();
        } else {
          openDepthSocket();
        }
      } else if (ws.readyState === WebSocket.OPEN) {
        startHeartbeat(ws, wsGeneration);
      }
    }
  });

  const appStateBlurSub = appState?.addEventListener?.('blur', () => {
    if (!active) return;
    stopHeartbeat();
  });

  const appStateFocusSub = appState?.addEventListener?.('focus', () => {
    if (!active || authFailed || isLifecycleSuspended()) return;
    if (ws && ws.readyState === WebSocket.OPEN && (!appState?.currentState || appState.currentState === 'active')) {
      startHeartbeat(ws, wsGeneration);
    }
  });

  // Register this subscription so OTA quiesce can suspend and later resume
  // this socket without unmounting the screen that owns it.
  const depthSubscriptionHandle: DepthSubscriptionHandle = {
    suspend: () => {
      try {
        // Close without an unsubscribe frame: the runtime is being torn down
        // or lifecycle-suspended, so no frame may be written to this socket.
        closeDepthSocket(false);
      } catch {
        // Ignore close error during OTA suspend.
      }
    },
    resume: () => {
      if (active && !authFailed && !isLifecycleSuspended() && !ws && !isBackground) {
        reconnectAttempts = 0;
        openDepthSocket();
      }
    },
  };
  activeDepthSubscriptions.add(depthSubscriptionHandle);

  if (!isBackground) {
    openDepthSocket();
  }

  return () => {
    activeDepthSubscriptions.delete(depthSubscriptionHandle);
    active = false;
    stopHeartbeat();
    try { appStateSub?.remove?.(); } catch { /* ignore */ }
    try { appStateBlurSub?.remove?.(); } catch { /* ignore */ }
    try { appStateFocusSub?.remove?.(); } catch { /* ignore */ }
    try { restController?.abort(); } catch { /* ignore */ }
    closeDepthSocket(!isLifecycleSuspended() && (!appState || appState.currentState === 'active'));
  };
}
