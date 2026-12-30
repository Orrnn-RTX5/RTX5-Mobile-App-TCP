// ============================================================================
// FILE: src/api/ws/binaryTradeEvents.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Connects to the embedded local Go bridge (`clientcore`) on
//   `127.0.0.1:18404` / `localhost:18404` / `10.0.2.2:18404` to receive
//   low-latency `0x3A` Binary Trade Events pushed over the multiplexed `:4443`
//   AES-256-GCM Binary TCP tunnel (the exact same fast-lane push mechanism the
//   WebTerminal uses so cross-device closes arrive in <5ms instead of waiting
//   for REST reconciliation).
//
// PROTOCOL (mirrors `native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_stream.go`):
//   - Account bind: `POST /__rtx5_binary_account_sub`
//       body: [AccountLogin:i64_le][TokenLen:u16_le][Token UTF-8]
//   - Binary stream: `GET /__rtx5_binary_stream`
//       frames: [FrameType:u8][Flags:u8][PayloadLen:u16_le][Payload]
//       Frame 0x3A (FrameBinaryTradeEvent):
//         [Ver=1:u8][EventKind:u8][AccountLogin:i64_le][TsMs:i64_le]
//         [ChannelLen:u16_le][Channel UTF-8][DataLen:u16_le][Data UTF-8 JSON]
//
// Kept free of React Native imports so pure encoders/decoders can be unit
// tested under plain Node and gracefully degrade when streaming `getReader`
// is unavailable on an older runtime.
// ============================================================================

import {
  applyIosLoopbackConnectionCloseHeader,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  subscribeTimedFetchLifecycle,
} from '../../utils/apiLatency';
import { resolveFullJitterBackoffMs } from './reconnectBackoff';

export const FRAME_BINARY_TICK_BATCH = 0x21;
export const FRAME_BINARY_CANDLE_BATCH = 0x22;
export const FRAME_BINARY_TRADE_EVENT = 0x3A;
export const BINARY_TRADE_EVENT_MIN_SIZE = 22;

const LOCAL_BRIDGE_HOSTS = new Set(['127.0.0.1', 'localhost', '10.0.2.2']);
const INITIAL_ACCUM_CAPACITY = 65_536;
const RECONNECT_MIN_DELAY_MS = 400;
const RECONNECT_MAX_DELAY_MS = 5_000;
const MAX_CONSECUTIVE_MISSING_BODY_RETRIES = 3;
const MAX_UNFILTERED_MARKET_FRAMES = 8;

export interface DecodedBinaryTradeEvent {
  readonly eventKind: number; // 1=positions, 2=orders, 3=account, 4=metrics, 5=deals, 6=state
  readonly accountLogin: number;
  readonly timestampMs: number;
  readonly channel: string;
  readonly payload: unknown;
  readonly rawText: string;
}

export interface BinaryStreamAccumulator {
  buf: Uint8Array;
  len: number;
  nonTradeMarketFrames?: number;
}

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const utf8Decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

const encodeUtf8 = (text: string): Uint8Array => {
  if (utf8Encoder) {
    return utf8Encoder.encode(text);
  }

  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0x7f;
  }

  return out;
};

const decodeUtf8 = (bytes: Uint8Array): string => {
  if (utf8Decoder) {
    return utf8Decoder.decode(bytes);
  }

  let out = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }

  return out;
};

const writeInt64LE = (view: DataView, offset: number, value: number): void => {
  if (typeof view.setBigInt64 === 'function' && typeof BigInt === 'function') {
    view.setBigInt64(offset, BigInt(Math.trunc(value)), true);
    return;
  }

  const safe = Math.trunc(value);
  const lo = safe >>> 0;
  const hi = Math.floor(safe / 4294967296) | 0;
  view.setUint32(offset, lo, true);
  view.setInt32(offset + 4, hi, true);
};

const readInt64LE = (view: DataView, offset: number): number => {
  if (typeof view.getBigInt64 === 'function') {
    return Number(view.getBigInt64(offset, true));
  }

  const lo = view.getUint32(offset, true);
  const hi = view.getInt32(offset + 4, true);
  return lo + hi * 4294967296;
};

/**
 * Resolves the local Go bridge HTTP origin (`http://127.0.0.1:18404`, etc.)
 * ONLY when `apiBase` points at the local embedded bridge; returns `null` for
 * remote HTTPS brokers where no local binary stream endpoint exists.
 */
export function resolveLocalBridgeOrigin(apiBase: string | null | undefined): string | null {
  if (!apiBase || typeof apiBase !== 'string') return null;
  try {
    const parsed = new URL(apiBase);
    if (!LOCAL_BRIDGE_HOSTS.has(parsed.hostname)) {
      return null;
    }

    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * Encodes `0x3B` (`POST /__rtx5_binary_account_sub`) payload:
 * `[AccountLogin:i64_le][TokenLen:u16_le][Token UTF-8]`.
 */
export function encodeBinaryAccountSub(accountLogin: number, token: string): Uint8Array {
  const cleanLogin =
    Number.isFinite(accountLogin) && accountLogin > 0 ? Math.trunc(accountLogin) : 0;
  const effectiveToken = cleanLogin > 0 && token ? token.trim() : '';
  const encodedToken = effectiveToken ? encodeUtf8(effectiveToken) : new Uint8Array(0);
  const tokenBytes =
    encodedToken.byteLength > 65_535 ? encodedToken.subarray(0, 65_535) : encodedToken;

  const rawBuf = new ArrayBuffer(10 + tokenBytes.byteLength);
  const buf = new Uint8Array(rawBuf);
  const view = new DataView(rawBuf);
  writeInt64LE(view, 0, cleanLogin);
  view.setUint16(8, tokenBytes.byteLength, true);
  if (tokenBytes.byteLength > 0) {
    buf.set(tokenBytes, 10);
  }

  return buf;
}

/**
 * Decodes a single `0x3A` (`FrameBinaryTradeEvent`) payload body.
 */
export function decodeBinaryTradeEvent(payload: Uint8Array): DecodedBinaryTradeEvent | null {
  if (!payload || payload.byteLength < BINARY_TRADE_EVENT_MIN_SIZE || payload[0] !== 1) {
    return null;
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const eventKind = payload[1];
  const accountLogin = readInt64LE(view, 2);
  const timestampMs = readInt64LE(view, 10);
  const channelLen = view.getUint16(18, true);

  if (BINARY_TRADE_EVENT_MIN_SIZE + channelLen > payload.byteLength) {
    return null;
  }

  const channel = decodeUtf8(payload.subarray(20, 20 + channelLen));
  const dataLen = view.getUint16(20 + channelLen, true);
  if (BINARY_TRADE_EVENT_MIN_SIZE + channelLen + dataLen > payload.byteLength) {
    return null;
  }

  const rawText = decodeUtf8(payload.subarray(22 + channelLen, 22 + channelLen + dataLen));
  let parsedPayload: unknown = rawText;
  try {
    parsedPayload = JSON.parse(rawText);
  } catch {
    parsedPayload = rawText;
  }

  return Object.freeze({
    eventKind,
    accountLogin,
    timestampMs,
    channel,
    payload: parsedPayload,
    rawText,
  });
}

const MAX_ACCUM_CAPACITY = 4 * 1024 * 1024;
const SHRINK_THRESHOLD_CAPACITY = INITIAL_ACCUM_CAPACITY * 2;

export function createBinaryStreamAccumulator(): BinaryStreamAccumulator {
  return {
    buf: new Uint8Array(INITIAL_ACCUM_CAPACITY),
    len: 0,
  };
}

/**
 * Appends a raw stream chunk into `state` and extracts every complete `0x3A`
 * binary trade event frame while skipping tick/candle/depth/ping frames in O(1).
 */
export function parseBinaryStreamTradeEvents(
  chunk: Uint8Array,
  state: BinaryStreamAccumulator,
): DecodedBinaryTradeEvent[] {
  if (!chunk || chunk.byteLength === 0) {
    return [];
  }

  let required = state.len + chunk.byteLength;
  if (required > MAX_ACCUM_CAPACITY) {
    // Hard safety cap: drop corrupted/unbounded backlog instead of growing heap without limit.
    state.len = 0;
    if (state.buf.byteLength > INITIAL_ACCUM_CAPACITY) {
      state.buf = new Uint8Array(INITIAL_ACCUM_CAPACITY);
    }
    if (chunk.byteLength > MAX_ACCUM_CAPACITY) {
      return [];
    }
    required = chunk.byteLength;
  }

  if (required > state.buf.byteLength) {
    let nextCap = Math.max(INITIAL_ACCUM_CAPACITY, state.buf.byteLength * 2);
    while (nextCap < required) nextCap *= 2;
    nextCap = Math.min(nextCap, MAX_ACCUM_CAPACITY);
    const grown = new Uint8Array(nextCap);
    if (state.len > 0) {
      grown.set(state.buf.subarray(0, state.len), 0);
    }

    state.buf = grown;
  }

  state.buf.set(chunk, state.len);
  state.len += chunk.byteLength;

  const events: DecodedBinaryTradeEvent[] = [];
  const buf = state.buf;
  const view = new DataView(buf.buffer, buf.byteOffset, state.len);
  let offset = 0;

  while (state.len - offset >= 4) {
    const frameType = buf[offset];
    const payloadLen = view.getUint16(offset + 2, true);
    const frameEnd = offset + 4 + payloadLen;
    if (frameEnd > state.len) {
      break;
    }

    if (frameType === FRAME_BINARY_TRADE_EVENT && payloadLen >= BINARY_TRADE_EVENT_MIN_SIZE) {
      const decoded = decodeBinaryTradeEvent(buf.subarray(offset + 4, frameEnd));
      if (decoded) {
        events.push(decoded);
      }
    } else if (frameType === FRAME_BINARY_TICK_BATCH || frameType === FRAME_BINARY_CANDLE_BATCH) {
      state.nonTradeMarketFrames = (state.nonTradeMarketFrames ?? 0) + 1;
    }

    offset = frameEnd;
  }

  if (offset > 0) {
    const remaining = state.len - offset;
    if (remaining > 0) {
      buf.copyWithin(0, offset, state.len);
    }

    state.len = remaining;
  }

  // Reclaim temporary burst capacity once the accumulator drains.
  if (state.len <= INITIAL_ACCUM_CAPACITY / 2 && state.buf.byteLength > SHRINK_THRESHOLD_CAPACITY) {
    const shrunk = new Uint8Array(INITIAL_ACCUM_CAPACITY);
    if (state.len > 0) {
      shrunk.set(state.buf.subarray(0, state.len), 0);
    }
    state.buf = shrunk;
  }

  return events;
}

const channelPrefixForEventKind = (eventKind: number): string => {
  switch (eventKind) {
    case 1:
      return 'positions';
    case 2:
      return 'orders';
    case 3:
      return 'account';
    case 4:
      return 'metrics';
    case 5:
      return 'deals';
    case 6:
      return 'state';
    case 7:
      return 'dealing';
    default:
      return 'positions';
  }
};

/**
 * Normalizes a decoded `0x3A` binary trade event into the exact `{ channel, data }`
 * frame object that `BrokerRealtimeService.handleMessage` consumes (matching
 * WebTerminal's `toBinaryTradeSocketMessage`).
 */
export function toRealtimeSocketPayloadFromBinaryTradeEvent(
  event: DecodedBinaryTradeEvent,
): Record<string, unknown> | null {
  const loginStr =
    Number.isFinite(event.accountLogin) && event.accountLogin > 0
      ? String(Math.trunc(event.accountLogin))
      : '';
  const resolvedChannel =
    event.channel.trim() ||
    (loginStr ? `${channelPrefixForEventKind(event.eventKind)}.${loginStr}` : '');

  if (!resolvedChannel) {
    return null;
  }

  if (event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)) {
    const record = event.payload as Record<string, unknown>;
    if (typeof record.channel === 'string' && record.channel.trim()) {
      return {
        ...record,
        ...(loginStr && record.account_login === undefined ? { account_login: event.accountLogin } : {}),
      };
    }

    return {
      channel: resolvedChannel,
      ...(loginStr ? { account_login: event.accountLogin } : {}),
      data: record,
    };
  }

  if (Array.isArray(event.payload)) {
    return {
      channel: resolvedChannel,
      ...(loginStr ? { account_login: event.accountLogin } : {}),
      data: event.payload,
    };
  }

  return null;
}

const UNSUPPORTED_HTTP_STATUSES = new Set([404, 405, 501]);

const isEndpointUnsupportedStatus = (status: number): boolean =>
  UNSUPPORTED_HTTP_STATUSES.has(status);

const isReactNativeXhrFetchRuntime = (): boolean =>
  typeof navigator !== 'undefined' && navigator?.product === 'ReactNative';

export const hasReadableStreamCapability = (): boolean => {
  if (typeof ReadableStream !== 'function' || isReactNativeXhrFetchRuntime()) {
    return false;
  }
  if (typeof Response === 'function' && Response.prototype && !('body' in Response.prototype)) {
    return false;
  }
  return true;
};

export interface BinaryTradeEventStreamTarget {
  readonly apiBase: string;
  readonly accountLogin: string;
  readonly accessToken: string;
  readonly onPayload: (payload: Record<string, unknown>) => void;
}

/**
 * Manages the `POST /__rtx5_binary_account_sub` (`0x3B`) binding and optional
 * `GET /__rtx5_binary_stream` (`0x3A`) reader against the embedded local Go
 * bridge. Silently degrades to a no-op when running against a remote broker or
 * on a JS engine without readable fetch streams.
 */
export class BinaryTradeEventSubscriber {
  private abortController: AbortController | null = null;
  private accountSubControllers = new Set<AbortController>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private consecutiveMissingBodyCount = 0;
  private running = false;
  private streamUnsupported = false;
  private accountSubUnsupported = false;
  private generation = 0;
  private activeOrigin: string | null = null;
  private boundKey: string | null = null;
  private target: BinaryTradeEventStreamTarget | null = null;
  private lifecycleUnsubscribe: (() => void) | null = null;

  public start(target: BinaryTradeEventStreamTarget): void {
    const origin = resolveLocalBridgeOrigin(target.apiBase);
    const loginNum = Number(String(target.accountLogin ?? '').trim());
    const cleanToken = String(target.accessToken ?? '').trim();

    if (
      !origin ||
      !Number.isSafeInteger(loginNum) ||
      loginNum <= 0 ||
      !cleanToken ||
      typeof fetch !== 'function'
    ) {
      this.stop(false);
      return;
    }

    const nextKey = `${origin}:${loginNum}:${cleanToken}`;
    const originChanged = this.activeOrigin !== origin;
    if (originChanged) {
      this.streamUnsupported = false;
      this.accountSubUnsupported = false;
      this.consecutiveMissingBodyCount = 0;
    }

    this.target = target;
    this.activeOrigin = origin;

    if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
      this.running = false;
      if (this.boundKey !== nextKey) {
        this.boundKey = null;
      }
      return;
    }

    if (!hasReadableStreamCapability()) {
      // Stand down cleanly before issuing any 0x3B/0x3A fetch when the JS runtime lacks
      // streaming Fetch bodies (such as React Native's XHR-backed fetch, which hangs open
      // chunked responses). `/ws/v2` delivers live `position_updated` (`update_kind:"pnl"`)
      // and `metrics_update` frames without blocking a loopback socket.
      this.streamUnsupported = true;
      this.running = false;
      return;
    }

    this.ensureLifecycleSubscription();

    if (this.boundKey !== nextKey) {
      this.boundKey = nextKey;
      if (!this.accountSubUnsupported) {
        void this.postAccountSub(origin, loginNum, cleanToken);
      }
    }

    if (this.streamUnsupported) {
      return;
    }

    if (this.running && !originChanged) {
      return;
    }

    this.restartStream();
  }

  public stop(unbindAccount = false): void {
    const previousOrigin = this.activeOrigin;
    this.clearLifecycleSubscription();
    this.generation += 1;
    this.running = false;
    this.target = null;
    this.boundKey = null;
    this.reconnectAttempts = 0;

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {
        // Ignore abort cleanup errors.
      }

      this.abortController = null;
    }

    for (const subController of Array.from(this.accountSubControllers)) {
      try {
        subController.abort();
      } catch {
        // Ignore abort cleanup errors.
      }
    }
    this.accountSubControllers.clear();

    if (unbindAccount && previousOrigin && !this.accountSubUnsupported && typeof fetch === 'function') {
      void this.postAccountSub(previousOrigin, 0, '');
    }

    if (unbindAccount) {
      this.activeOrigin = null;
    }
  }

  private ensureLifecycleSubscription(): void {
    if (this.lifecycleUnsubscribe) {
      return;
    }
    this.lifecycleUnsubscribe = subscribeTimedFetchLifecycle(() => {
      if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
        this.abortInFlightForLifecycleSuspension();
      }
    });
  }

  private clearLifecycleSubscription(): void {
    if (this.lifecycleUnsubscribe) {
      try {
        this.lifecycleUnsubscribe();
      } catch {
        // Ignore lifecycle unsubscribe cleanup errors.
      }
      this.lifecycleUnsubscribe = null;
    }
  }

  private abortInFlightForLifecycleSuspension(): void {
    this.generation += 1;
    this.running = false;
    this.boundKey = null;

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {
        // Ignore abort cleanup errors.
      }
      this.abortController = null;
    }

    for (const subController of Array.from(this.accountSubControllers)) {
      try {
        subController.abort();
      } catch {
        // Ignore abort cleanup errors.
      }
    }
    this.accountSubControllers.clear();
  }

  private restartStream(): void {
    this.generation += 1;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {
        // Ignore abort cleanup errors.
      }

      this.abortController = null;
    }

    this.running = true;
    const runGen = this.generation;
    void this.connectLoop(runGen);
  }

  private async postAccountSub(origin: string, accountLogin: number, token: string): Promise<void> {
    if (this.accountSubUnsupported || isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
      return;
    }

    const timeoutController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (timeoutController) {
      this.accountSubControllers.add(timeoutController);
    }
    const timeoutId = timeoutController
      ? setTimeout(() => {
        try {
          timeoutController.abort();
        } catch {
          // Ignore abort cleanup errors.
        }
      }, 5000)
      : null;

    try {
      const body = encodeBinaryAccountSub(accountLogin, token);
      const subUrl = `${origin}/__rtx5_binary_account_sub`;
      const resp = await fetch(
        subUrl,
        applyIosLoopbackConnectionCloseHeader(subUrl, {
          method: 'POST',
          signal: timeoutController?.signal,
          headers: {
            'Content-Type': 'application/octet-stream',
          },
          body: body as BodyInit,
          cache: 'no-store',
        }),
      );
      if (resp && isEndpointUnsupportedStatus(resp.status)) {
        this.accountSubUnsupported = true;
      }
    } catch {
      // Best-effort acceleration; /ws/v2 remains active in parallel.
      // Clear cached binding on transient failure so the next resume/start retries 0x3B.
      if (accountLogin > 0 && this.boundKey === `${origin}:${accountLogin}:${token}`) {
        this.boundKey = null;
      }
    } finally {
      if (timeoutController) {
        this.accountSubControllers.delete(timeoutController);
      }
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }
  }

  private async connectLoop(runGen: number): Promise<void> {
    if (!this.running || this.generation !== runGen || !this.target || !this.activeOrigin) {
      return;
    }
    if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
      this.running = false;
      this.boundKey = null;
      return;
    }

    if (typeof AbortController === 'undefined' || !hasReadableStreamCapability()) {
      this.streamUnsupported = true;
      this.running = false;
      return;
    }

    const controller = new AbortController();
    this.abortController = controller;
    const origin = this.activeOrigin;
    const accum = createBinaryStreamAccumulator();

    let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const streamUrl = `${origin}/__rtx5_binary_stream?only=trade`;
      const resp = await fetch(
        streamUrl,
        applyIosLoopbackConnectionCloseHeader(streamUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Accept: 'application/octet-stream',
          },
          cache: 'no-store',
        }),
      );

      if (!resp.ok || !resp.body || typeof resp.body.getReader !== 'function') {
        if (resp.ok) {
          this.consecutiveMissingBodyCount += 1;
        }
        // Permanently stand down on 404/405/501, lack of Web Streams support, or repeated
        // missing-body 200 responses so older runtimes never spin in a reconnect loop.
        if (
          isEndpointUnsupportedStatus(resp.status) ||
          (resp.ok && (!hasReadableStreamCapability() || this.consecutiveMissingBodyCount >= MAX_CONSECUTIVE_MISSING_BODY_RETRIES))
        ) {
          this.streamUnsupported = true;
          this.running = false;
          return;
        }

        throw new Error(resp.ok ? 'Binary stream body unavailable' : `HTTP ${resp.status}`);
      }

      this.consecutiveMissingBodyCount = 0;
      const wasReconnect = this.reconnectAttempts > 0;

      // Only re-bind account on reconnect (`start()` already posted the initial 0x3B binding).
      if (wasReconnect && this.target && this.generation === runGen) {
        const loginNum = Number(String(this.target.accountLogin ?? '').trim());
        if (Number.isSafeInteger(loginNum) && loginNum > 0 && this.target.accessToken) {
          void this.postAccountSub(origin, loginNum, this.target.accessToken);
        }
      }

      const reader = resp.body.getReader();
      activeReader = reader;
      let receivedValidTradeFrame = false;
      while (this.running && this.generation === runGen && !controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const events = parseBinaryStreamTradeEvents(value, accum);
          for (let i = 0; i < events.length; i += 1) {
            if (!this.running || this.generation !== runGen || !this.target) break;
            const normalized = toRealtimeSocketPayloadFromBinaryTradeEvent(events[i]);
            if (normalized) {
              // Reset reconnect backoff only after receiving a valid parsed 0x3A frame,
              // never on bare HTTP fetch-resolve, so flapping bridges cannot cause a dial storm.
              if (!receivedValidTradeFrame) {
                receivedValidTradeFrame = true;
                this.reconnectAttempts = 0;
              }
              try {
                this.target.onPayload(normalized);
              } catch {
                // Keep stream alive even if one handler throws.
              }
            }
          }

          // Guard against legacy native Store bridges (e.g., iOS Build #43 / Android #102)
          // whose `binary_stream.go` ignores `?only=trade` and blasts all 198-symbol ticks
          // through ExpoFetchModule `didReceiveResponseData` continuously on boot.
          // `/ws/v2` delivers all trade/position/order events cleanly without JSI flooding.
          if ((accum.nonTradeMarketFrames ?? 0) >= MAX_UNFILTERED_MARKET_FRAMES) {
            this.streamUnsupported = true;
            this.running = false;
            try {
              controller.abort();
            } catch {
              // Ignore abort cleanup errors.
            }
            break;
          }
        }
      }
    } catch {
      // Transient drop or abort; reconnect below if still active.
    } finally {
      if (activeReader) {
        try {
          void activeReader.cancel?.().catch(() => undefined);
        } catch {
          // Ignore stream cancel errors.
        }
        try {
          activeReader.releaseLock?.();
        } catch {
          // Ignore lock release errors.
        }
        activeReader = null;
      }

      if (this.abortController === controller) {
        this.abortController = null;
      }

      if (
        this.running &&
        this.generation === runGen &&
        !controller.signal.aborted &&
        !this.streamUnsupported &&
        !isTimedFetchBackgroundSuspended() &&
        !isTimedFetchOtaReloadQuiesced()
      ) {
        const delayMs = Math.max(
          RECONNECT_MIN_DELAY_MS,
          resolveFullJitterBackoffMs({
            attempt: this.reconnectAttempts,
            baseMs: RECONNECT_MIN_DELAY_MS,
            capMs: RECONNECT_MAX_DELAY_MS,
          }),
        );
        this.reconnectAttempts += 1;
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
            this.running = false;
            this.boundKey = null;
            return;
          }
          void this.connectLoop(runGen);
        }, delayMs);
      } else if (this.generation === runGen && (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced())) {
        this.running = false;
        this.boundKey = null;
      }
    }
  }
}
