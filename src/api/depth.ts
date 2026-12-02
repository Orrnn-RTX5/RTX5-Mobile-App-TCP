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
import { resolveLocalBridgeOrigin } from './ws/binaryTradeEvents';
import { createFeedWebSocket } from './ws/feedWebSocket';

export const DEPTH_DEFAULT_LEVELS = 10;
export const DEPTH_UNAVAILABLE_501_MESSAGE = 'Depth unavailable (501)';
export const FRAME_BINARY_DEPTH_BATCH = 0x24;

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

const normalizeDepthSide = (rawLevels: unknown, maxLevels: number): DepthLevel[] => {
  if (!Array.isArray(rawLevels) || rawLevels.length === 0) return [];
  const out: DepthLevel[] = [];
  let runningTotal = 0;

  for (const item of rawLevels) {
    if (out.length >= maxLevels) break;
    let rawPrice: unknown;
    let rawSize: unknown;
    if (Array.isArray(item)) {
      rawPrice = item[0];
      rawSize = item[1];
    } else {
      const rec = asRecord(item);
      if (!rec) continue;
      rawPrice = rec.price ?? rec.rate;
      rawSize = rec.size ?? rec.volume ?? rec.qty ?? rec.quantity ?? rec.amount ?? rec.lots;
    }
    const price = toPositiveFinite(rawPrice);
    const size = toPositiveFinite(rawSize);
    if (price === null || size === null) continue;
    runningTotal += size;
    out.push({
      price,
      size,
      priceText: toLevelText(rawPrice, price),
      sizeText: toLevelText(rawSize, size),
      total: runningTotal,
    });
  }
  return out;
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
    return (bestAsk - bestBid).toFixed(5).replace(/\.?0+$/, '') || '0';
  }
  return null;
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

  const bids = normalizeDepthSide(inner.bids, maxLevels);
  const asks = normalizeDepthSide(inner.asks, maxLevels);
  if (bids.length === 0 && asks.length === 0) return null;

  const rawTs = Number(inner.timestamp ?? inner.received_at_ms ?? root.timestamp ?? Date.now());
  const timestamp = Number.isFinite(rawTs) && rawTs > 0
    ? (rawTs < 100_000_000_000 ? rawTs * 1000 : rawTs)
    : Date.now();

  return {
    symbol,
    bids,
    asks,
    spread: computeSpreadText(inner.spread, bids, asks),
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

    books.push({
      symbol,
      bids,
      asks,
      spread: computeSpreadText(null, bids, asks),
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
    if (response.status === 501 || response.status === 404) {
      throw new DepthUnavailableError(501, DEPTH_UNAVAILABLE_501_MESSAGE);
    }
    const errBody = await response.json().catch(() => null) as { message?: string } | null;
    throw new DepthUnavailableError(
      response.status,
      typeof errBody?.message === 'string' && errBody.message.trim()
        ? errBody.message
        : `Depth unavailable (${response.status})`,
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
  onSnapshot: (book: OrderBookSnapshot) => void;
  onUnavailable: (message: string) => void;
}

/**
 * Fetches initial `GET /api/v2/depth/{symbol}` and attaches live WebSocket
 * (`depth.{SYM}`) + local Binary TCP (`0x24`) stream listeners when available.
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

  let active = true;
  const restController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const tcpController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let ws: WebSocket | null = null;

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

  void resolveWsUrl()
    .then((wsUrl) => {
      if (!active || !wsUrl) return;
      if (identity && !isActiveBrokerSessionCurrent(identity)) return;
      const channel = `depth.${cleanSymbol}`;
      const resolvedPlatformOs = callbacks.platformOs ?? (
        typeof document !== 'undefined' && (typeof navigator === 'undefined' || navigator.product !== 'ReactNative')
          ? 'web'
          : 'native'
      );
      const socket = createFeedWebSocket(wsUrl, resolvedPlatformOs);
      ws = socket;
      socket.onopen = () => {
        if (!active || ws !== socket) {
          socket.close();
          return;
        }
        try {
          socket.send(JSON.stringify({ type: 'subscribe', channel }));
        } catch {
          // Ignore send failure on closing socket.
        }
      };
      socket.onmessage = (event) => {
        if (!active || ws !== socket) return;
        if (identity && !isActiveBrokerSessionCurrent(identity)) return;
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          const msgChannel = typeof msg.channel === 'string' ? msg.channel.toUpperCase() : '';
          const msgType = typeof msg.type === 'string' ? msg.type.toLowerCase() : '';
          if (msgChannel !== channel && msgType !== 'depth') return;
          const book = normalizeOrderBookPayload(msg.data ?? msg, cleanSymbol, maxLevels, 'ws');
          if (book) callbacks.onSnapshot(book);
        } catch {
          // Ignore non-JSON or unrelated frames.
        }
      };
    })
    .catch(() => {
      // REST / 501 status remains authoritative if WS fails.
    });

  // Optional local Binary TCP (`0x24`) stream when bound to local Go bridge
  const bridgeOrigin = capture ? resolveLocalBridgeOrigin(capture.session.apiBase) : null;
  if (bridgeOrigin && tcpController && typeof fetch === 'function') {
    void (async () => {
      try {
        const resp = await fetch(`${bridgeOrigin}/__rtx5_binary_stream`, {
          method: 'GET',
          signal: tcpController.signal,
          headers: { Accept: 'application/octet-stream' },
          cache: 'no-store',
        });
        if (!resp.ok || !resp.body || typeof resp.body.getReader !== 'function') return;
        const reader = resp.body.getReader();
        let accum = new Uint8Array(65_536);
        let len = 0;
        while (active && !tcpController.signal.aborted) {
          const { value, done } = await reader.read();
          if (done || !value) break;
          if (len + value.byteLength > accum.byteLength) {
            const grown = new Uint8Array(Math.max(accum.byteLength * 2, len + value.byteLength));
            grown.set(accum.subarray(0, len), 0);
            accum = grown;
          }
          accum.set(value, len);
          len += value.byteLength;
          const view = new DataView(accum.buffer, accum.byteOffset, len);
          let offset = 0;
          while (len - offset >= 4) {
            const frameType = accum[offset];
            const payloadLen = view.getUint16(offset + 2, true);
            const frameEnd = offset + 4 + payloadLen;
            if (frameEnd > len) break;
            if (frameType === FRAME_BINARY_DEPTH_BATCH && payloadLen >= 2) {
              const books = decodeBinaryDepthBatchPayload(accum.subarray(offset + 4, frameEnd), maxLevels);
              const matched = books.find((b) => b.symbol === cleanSymbol);
              if (matched && active) callbacks.onSnapshot(matched);
            }
            offset = frameEnd;
          }
          if (offset > 0) {
            const remaining = len - offset;
            if (remaining > 0) accum.copyWithin(0, offset, len);
            len = remaining;
          }
        }
      } catch {
        // Best-effort local bridge acceleration.
      }
    })();
  }

  return () => {
    active = false;
    try { restController?.abort(); } catch { /* ignore */ }
    try { tcpController?.abort(); } catch { /* ignore */ }
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'unsubscribe', channel: `depth.${cleanSymbol}` }));
        }
        ws.close();
      } catch {
        // Ignore close error.
      }
      ws = null;
    }
  };
}
