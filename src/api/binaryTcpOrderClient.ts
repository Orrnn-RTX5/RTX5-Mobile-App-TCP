// ============================================================================
// FILE: src/api/binaryTcpOrderClient.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Implements the Binary TCP Order Fast-Lane client (`0x38` BinaryOrderFastReq
//   -> `0x39` BinaryOrderFastResp) that talks to the embedded local `clientcore`
//   bridge on `127.0.0.1:18404`.
//   - `encodeBinaryOrderFastReq`: Packs trade parameters (action, side, subType,
//     flags, login, ticket, volume, price, SL, TP, expiration, 16-byte symbol,
//     40-byte clientOrderId) into a 128-byte little-endian binary header plus
//     a 2-byte length-prefixed JWT token.
//   - `decodeBinaryOrderFastResp`: Unpacks the 136-byte binary response header
//     plus optional UTF-8 `errorCode` and `message` trailers.
//   - `executeBinaryOrderFast` / `executeBinaryOrderAsHttpResponse`: Sends the
//     binary frame over `ws://127.0.0.1:18404/__rtx5_binary_order_ws` (falling
//     back to `POST http://127.0.0.1:18404/__rtx5_binary_order`) and synthesizes
//     a standard JSON `Response` so order/position callers can process fast-lane
//     and REST responses identically.
// ============================================================================

/**
 * Binary TCP Order Fast-Lane Client (0x38 BinaryOrderFastReq -> 0x39 BinaryOrderFastResp)
 *
 * Bridges mobile trade execution (Market, Pending, Close, Modify Position,
 * Modify Pending, Cancel Pending) to the embedded local clientcore Binary TCP
 * bridge at `ws://127.0.0.1:18404/__rtx5_binary_order_ws` (or
 * `POST http://127.0.0.1:18404/__rtx5_binary_order`), which forwards the
 * 128-byte little-endian binary header + JWT token (0x38) over the multiplexed
 * Encrypted Binary TCP tunnel (:4443) and unpacks the 136-byte response (0x39).
 */
// Import active broker session reader to obtain the current JWT and API base URL
import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../state/activeBrokerSession';

// Import foreground lifecycle state so background session updates never open raw TCP sockets
import { interactionLifecycle } from '../utils/interactionLifecycle';

// Import latency-instrumented fetch and lifecycle suspension gates for the fast-lane
import {
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  subscribeTimedFetchLifecycle,
  timedFetch,
} from '../utils/apiLatency';

// Tier-1 Bar Replay kill-switch: must throw immediately so callers never fall back to HTTP during replay
import { assertLiveOrdersAllowed } from '../features/bar-replay/liveOrderGuard';

// Lazy AppState shape used only to check background state without a top-level react-native import
type LazyBinaryOrderAppState = {
  currentState?: string;
};

let cachedBinaryOrderAppState: LazyBinaryOrderAppState | null | undefined;

const loadBinaryOrderAppStateSafe = (): LazyBinaryOrderAppState | null => {
  if (cachedBinaryOrderAppState !== undefined) {
    return cachedBinaryOrderAppState;
  }
  try {
    // Lazy require keeps pure-Node binary order tests free of react-native imports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { AppState?: LazyBinaryOrderAppState };
    cachedBinaryOrderAppState = rn?.AppState ?? null;
  } catch {
    cachedBinaryOrderAppState = null;
  }
  return cachedBinaryOrderAppState;
};

/**
 * Returns true when binary order work must not open or write to the persistent
 * fast-lane WebSocket because the app is background-suspended or quiesced for
 * an OTA reload. Checking this first keeps a reclaimed background socket from
 * being written to after iOS suspends the app.
 */
export function isBinaryOrderLifecycleSuspended(): boolean {
  if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
    return true;
  }
  const AppState = loadBinaryOrderAppStateSafe();
  return AppState?.currentState === 'background';
}

let binaryOrderLifecycleSubscribed = false;

// Subscribes once, on first fast-lane use, so background suspension or OTA
// quiesce immediately resets any open fast-lane socket and fails pending
// requests fast for HTTP fallback or caller retry.
const ensureBinaryOrderLifecycleSubscription = (): void => {
  if (binaryOrderLifecycleSubscribed) return;
  binaryOrderLifecycleSubscribed = true;
  try {
    subscribeTimedFetchLifecycle(() => {
      if (isBinaryOrderLifecycleSuspended()) {
        resetBinaryOrderFastLaneSocket();
      }
    });
  } catch {
    binaryOrderLifecycleSubscribed = false;
  }
};

// Fixed byte length of the 0x38 request header before the JWT token trailer
export const BINARY_ORDER_REQ_HEADER_SIZE = 128;

// Fixed byte length of the 0x39 response header before error/message trailers
export const BINARY_ORDER_RESP_HEADER_SIZE = 136;

// Binary action codes for 0x38 requests
export const BIN_ACTION_PLACE_MARKET = 1;
export const BIN_ACTION_CLOSE_POSITION = 2;
export const BIN_ACTION_MODIFY_POSITION = 3;
export const BIN_ACTION_PLACE_PENDING = 4;
export const BIN_ACTION_MODIFY_PENDING = 5;
export const BIN_ACTION_CANCEL_PENDING = 6;
export const BIN_ACTION_CLOSE_BULK = 7;

// Binary side codes
export const BIN_SIDE_NONE = 0;
export const BIN_SIDE_BUY = 1;
export const BIN_SIDE_SELL = 2;

// Binary order subtype codes
export const BIN_SUBTYPE_MARKET = 0;
export const BIN_SUBTYPE_BUY_LIMIT = 1;
export const BIN_SUBTYPE_SELL_LIMIT = 2;
export const BIN_SUBTYPE_BUY_STOP = 3;
export const BIN_SUBTYPE_SELL_STOP = 4;
export const BIN_SUBTYPE_BUY_STOP_LIMIT = 5;
export const BIN_SUBTYPE_SELL_STOP_LIMIT = 6;

// Bitmask flags for optional fields and clear intents in the 0x38 header
export const BIN_FLAG_HAS_SL = 0x0001;
export const BIN_FLAG_HAS_TP = 0x0002;
export const BIN_FLAG_PARTIAL_CLOSE = 0x0004;
export const BIN_FLAG_CLEAR_SL = 0x0008;
export const BIN_FLAG_CLEAR_TP = 0x0010;
export const BIN_FLAG_HAS_PRICE = 0x0020;
export const BIN_FLAG_HAS_STOP_LIMIT = 0x0040;
export const BIN_FLAG_HAS_EXPIRATION = 0x0080;
export const BIN_FLAG_HAS_TRAILING = 0x0100;
export const BIN_FLAG_CLEAR_TRAILING = 0x0200;
export const BIN_FLAG_HAS_EXTRAS = 0x0400;

// TLV limits matching broker-backend-v2-tcp-new `binary_tcp_order_server.go`
export const BINARY_ORDER_EXTRAS_MAX_BYTES = 512;
export const BINARY_ORDER_COMMENT_MAX_BYTES = 64;
export const BINARY_ORDER_TRAILING_MAX_POINTS = 100_000;

// Optional TLV extras tags appended after JWT token when BIN_FLAG_HAS_EXTRAS is set
export const BIN_EXTRA_TAG_COMMENT = 0x01;
export const BIN_EXTRA_TAG_MAGIC = 0x02;
export const BIN_EXTRA_TAG_TRAILING_STOP = 0x03;
export const BIN_EXTRA_TAG_TRAILING_STEP = 0x04;
export const BIN_EXTRA_TAG_REASON = 0x06;
export const BIN_EXTRA_TAG_PRICE_DEVIATION = 0x13;
export const BIN_EXTRA_TAG_FILL_POLICY = 0x18;
export const BIN_EXTRA_TAG_TIME_TYPE = 0x19;
export const BIN_RESP_TAG_RETCODE = 0x20;
export const BIN_RESP_TAG_QUOTED_REQ_ID = 0x21;
export const BIN_RESP_TAG_DEALER_BID = 0x22;
export const BIN_RESP_TAG_DEALER_ASK = 0x23;

// High-level input structure for encoding a 0x38 fast-lane order request
export interface BinaryOrderFastRequestInput {
  action: number;
  side?: number;
  subType?: number;
  flags?: number;
  login?: number | string;
  ticket?: number | string;
  volume?: number | string;
  price?: number | string;
  stopLimitPrice?: number | string;
  sl?: number | string | null;
  tp?: number | string | null;
  expiration?: number | null;
  /**
   * Explicitly sets `BIN_FLAG_HAS_EXPIRATION` even when `expiration` is `0`/`null`,
   * matching `ram_mt5_engine.go:5329-5339` where clearing a pending order's GTD
   * expiry back to GTC requires `BIN_FLAG_HAS_EXPIRATION` with `expiration == 0`.
   */
  hasExpiration?: boolean;
  symbol?: string;
  clientOrderId?: string;
  comment?: string;
  magic?: number | bigint;
  trailingStop?: number;
  trailingStep?: number;
  reason?: number;
  deviation?: number;
  priceDeviation?: number;
  fillPolicyCode?: number;
  timeType?: number;
}

// Decoded representation of a 0x39 fast-lane order response
export interface BinaryOrderFastResponseDecoded {
  version: number;
  action: number;
  status: number;
  execMicros: number;
  orderTicket: number;
  positionTicket: number;
  dealTicket: number;
  fillPrice: number;
  volume: number;
  profit: number;
  commission: number;
  sl: number;
  tp: number;
  symbol: string;
  clientOrderId: string;
  errorCode: string;
  message: string;
  retcode?: number;
  quotedReqId?: number;
  dealerBid?: number;
  dealerAsk?: number;
}

// Writes a zero-padded fixed-width ASCII string into `buf` at `[offset..offset+maxLen)`
const writeAsciiFixed = (
  buf: Uint8Array,
  offset: number,
  maxLen: number,
  str: string | undefined,
): void => {
  // Zero out the entire fixed slot first
  buf.fill(0, offset, offset + maxLen);
  if (!str) return;
  const n = Math.min(str.length, maxLen);
  for (let i = 0; i < n; i += 1) {
    buf[offset + i] = str.charCodeAt(i) & 0x7f;
  }
};

// Reads a null-terminated fixed-width ASCII string from `buf` at `[offset..offset+maxLen)`
const readAsciiFixed = (
  buf: Uint8Array,
  offset: number,
  maxLen: number,
): string => {
  let end = offset;
  const limit = offset + maxLen;

  // Scan until the first null byte or end of slot
  while (end < limit && buf[end] !== 0) {
    end += 1;
  }

  let out = '';
  for (let i = offset; i < end; i += 1) {
    out += String.fromCharCode(buf[i]);
  }

  return out.trim();
};

// Converts a numeric or string ID into a non-negative 64-bit BigInt
const toBigInt64 = (value: number | string | undefined | null): bigint => {
  if (value === undefined || value === null || value === '') return 0n;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0n;
    return BigInt(Math.trunc(value));
  }

  const trimmed = String(value).trim();
  if (!/^\d+$/.test(trimmed)) return 0n;

  return BigInt(trimmed);
};

// Converts a number or numeric string into a finite IEEE-754 float64 (or 0)
const toFloat64 = (value: number | string | undefined | null): number => {
  if (value === undefined || value === null || value === '') return 0;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(num) ? num : 0;
};

// Reused TextEncoder / cached token UTF-8 bytes so rapid order bursts avoid re-encoding the JWT.
let cachedTextEncoder: TextEncoder | null = null;
let cachedTextDecoder: TextDecoder | null = null;
let cachedCleanToken = '';
let cachedTokenUtf8: Uint8Array | null = null;

// Encodes a JavaScript string into UTF-8 bytes
const encodeUtf8 = (text: string): Uint8Array => {
  if (typeof TextEncoder !== 'undefined') {
    if (!cachedTextEncoder) cachedTextEncoder = new TextEncoder();
    return cachedTextEncoder.encode(text);
  }

  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    out[i] = text.charCodeAt(i) & 0xff;
  }

  return out;
};

// Returns normalized token string and cached UTF-8 byte slice.
const getCachedTokenUtf8 = (rawToken: string): { cleanToken: string; tokenBytes: Uint8Array } => {
  const cleanToken = rawToken.replace(/^Bearer\s+/i, '').trim();
  if (cleanToken === cachedCleanToken && cachedTokenUtf8) {
    return { cleanToken, tokenBytes: cachedTokenUtf8 };
  }

  const tokenBytes = encodeUtf8(cleanToken);
  cachedCleanToken = cleanToken;
  cachedTokenUtf8 = tokenBytes;

  return { cleanToken, tokenBytes };
};

// Decodes UTF-8 bytes back into a JavaScript string
const decodeUtf8 = (bytes: Uint8Array): string => {
  if (typeof TextDecoder !== 'undefined') {
    if (!cachedTextDecoder) cachedTextDecoder = new TextDecoder();
    return cachedTextDecoder.decode(bytes);
  }

  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }

  return out;
};

const resolveBinaryPriceDeviation = (req: BinaryOrderFastRequestInput): number | undefined => {
  const raw = req.priceDeviation ?? req.deviation;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return undefined;
  }
  return Math.min(10_000, Math.trunc(raw));
};

const resolveBinaryCommentBytes = (comment: unknown): Uint8Array | null | undefined => {
  if (comment === undefined || comment === null) return undefined;
  if (typeof comment !== 'string') return null;
  const trimmed = comment.trim();
  if (!trimmed) return undefined;
  const bytes = encodeUtf8(trimmed);
  if (bytes.byteLength < 1 || bytes.byteLength > BINARY_ORDER_COMMENT_MAX_BYTES) {
    return null;
  }
  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0) return null;
  }
  return bytes;
};

const resolveBinaryMagic = (magic: unknown): bigint | undefined => {
  if (typeof magic === 'bigint') {
    return magic !== 0n ? magic : undefined;
  }
  if (typeof magic === 'number' && Number.isSafeInteger(magic) && magic !== 0) {
    return BigInt(magic);
  }
  return undefined;
};

const resolveBinaryTrailingPoints = (value: unknown): number | null | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > BINARY_ORDER_TRAILING_MAX_POINTS) {
    return null;
  }
  return parsed;
};

/**
 * Returns true when `comment` can be transported losslessly on Binary TCP `0x38`
 * via TLV `0x01` (absent/empty OR 1..64 UTF-8 bytes without NUL bytes).
 */
export const canEncodeBinaryOrderComment = (comment: unknown): boolean => {
  return resolveBinaryCommentBytes(comment) !== null;
};

/**
 * Returns true when `trailingStop`/`trailingStep` can be transported on Binary
 * TCP `0x38` via TLV `0x03`/`0x04` (uint32 integer points in 0..100000).
 */
export const canEncodeBinaryOrderTrailing = (
  trailingStop: unknown,
  trailingStep?: unknown,
): boolean => {
  const stop = resolveBinaryTrailingPoints(trailingStop);
  if (stop === null) return false;
  const step = resolveBinaryTrailingPoints(trailingStep);
  if (step === null) return false;
  if (step !== undefined && step > 0 && !(stop !== undefined && stop > 0)) {
    return false;
  }
  return true;
};

// Writes the 128-byte little-endian 0x38 header into `buf` starting at `headerOffset`.
const writeBinaryOrderReqHeader = (
  buf: Uint8Array,
  dv: DataView,
  headerOffset: number,
  req: BinaryOrderFastRequestInput,
  hasExtrasOverride?: boolean,
): void => {
  let flags = req.flags ?? 0;
  const slNum = toFloat64(req.sl);
  const tpNum = toFloat64(req.tp);
  const priceNum = toFloat64(req.price);
  const stopLimitNum = toFloat64(req.stopLimitPrice);
  const expNum = toBigInt64(req.expiration ?? 0);
  const trailingStop = resolveBinaryTrailingPoints(req.trailingStop);

  const hasExtras = hasExtrasOverride ?? (buildBinaryOrderExtrasTrailer(req).byteLength > 0);

  if (slNum > 0) flags |= BIN_FLAG_HAS_SL;
  if (tpNum > 0) flags |= BIN_FLAG_HAS_TP;
  if (priceNum > 0) flags |= BIN_FLAG_HAS_PRICE;
  if (stopLimitNum > 0) flags |= BIN_FLAG_HAS_STOP_LIMIT;
  if (req.hasExpiration === true || (req.hasExpiration !== false && expNum > 0n)) {
    flags |= BIN_FLAG_HAS_EXPIRATION;
  }
  if (
    trailingStop !== undefined &&
    trailingStop !== null &&
    trailingStop > 0 &&
    (flags & BIN_FLAG_CLEAR_TRAILING) === 0
  ) {
    flags |= BIN_FLAG_HAS_TRAILING;
  }
  if (hasExtras) {
    flags |= BIN_FLAG_HAS_EXTRAS;
  }

  dv.setUint8(headerOffset, 1); // Version = 1
  dv.setUint8(headerOffset + 1, req.action & 0xff);
  dv.setUint8(headerOffset + 2, (req.side ?? 0) & 0xff);
  dv.setUint8(headerOffset + 3, (req.subType ?? 0) & 0xff);
  dv.setUint16(headerOffset + 4, flags & 0xffff, true);
  dv.setUint16(headerOffset + 6, 0, true); // Reserved uint16
  dv.setBigInt64(headerOffset + 8, toBigInt64(req.login), true);
  dv.setBigInt64(headerOffset + 16, toBigInt64(req.ticket), true);
  dv.setFloat64(headerOffset + 24, toFloat64(req.volume), true);
  dv.setFloat64(headerOffset + 32, priceNum, true);
  dv.setFloat64(headerOffset + 40, stopLimitNum, true);
  dv.setFloat64(headerOffset + 48, slNum, true);
  dv.setFloat64(headerOffset + 56, tpNum, true);
  dv.setBigInt64(headerOffset + 64, expNum, true);

  // Write 16-byte uppercase Symbol at [headerOffset+72..+87] and 40-byte ClientOrderID at [headerOffset+88..+127]
  writeAsciiFixed(buf, headerOffset + 72, 16, (req.symbol ?? '').trim().toUpperCase());
  writeAsciiFixed(buf, headerOffset + 88, 40, (req.clientOrderId ?? '').trim());
};

export function buildBinaryOrderExtrasTrailer(req: BinaryOrderFastRequestInput): Uint8Array {
  const entries: number[] = [];

  const commentBytes = resolveBinaryCommentBytes(req.comment);
  if (commentBytes && commentBytes.byteLength > 0) {
    entries.push(BIN_EXTRA_TAG_COMMENT, commentBytes.byteLength, ...commentBytes);
  }

  const magic = resolveBinaryMagic(req.magic);
  if (magic !== undefined) {
    const magicBytes = new Uint8Array(8);
    new DataView(magicBytes.buffer).setBigInt64(0, magic, true);
    entries.push(BIN_EXTRA_TAG_MAGIC, 8, ...magicBytes);
  }

  const trailingStop = resolveBinaryTrailingPoints(req.trailingStop);
  if (trailingStop !== undefined && trailingStop !== null && trailingStop > 0) {
    const stopBytes = new Uint8Array(4);
    new DataView(stopBytes.buffer).setUint32(0, trailingStop >>> 0, true);
    entries.push(BIN_EXTRA_TAG_TRAILING_STOP, 4, ...stopBytes);
  }

  const trailingStep = resolveBinaryTrailingPoints(req.trailingStep);
  if (
    trailingStep !== undefined &&
    trailingStep !== null &&
    (trailingStep > 0 || (trailingStop !== undefined && trailingStop !== null && trailingStop > 0))
  ) {
    const stepBytes = new Uint8Array(4);
    new DataView(stepBytes.buffer).setUint32(0, trailingStep >>> 0, true);
    entries.push(BIN_EXTRA_TAG_TRAILING_STEP, 4, ...stepBytes);
  }

  if (
    typeof req.reason === 'number' &&
    Number.isInteger(req.reason) &&
    req.reason >= 0 &&
    req.reason <= 255
  ) {
    entries.push(BIN_EXTRA_TAG_REASON, 1, req.reason & 0xff);
  }

  const priceDeviation = resolveBinaryPriceDeviation(req);
  if (priceDeviation !== undefined) {
    const devBytes = new Uint8Array(8);
    new DataView(devBytes.buffer).setBigUint64(0, BigInt(priceDeviation), true);
    entries.push(BIN_EXTRA_TAG_PRICE_DEVIATION, 8, ...devBytes);
  }
  if (req.fillPolicyCode !== undefined && req.fillPolicyCode > 0 && req.fillPolicyCode <= 4) {
    entries.push(BIN_EXTRA_TAG_FILL_POLICY, 1, req.fillPolicyCode & 0xff);
  }
  if (req.timeType !== undefined && req.timeType >= 0 && req.timeType <= 3) {
    entries.push(BIN_EXTRA_TAG_TIME_TYPE, 1, req.timeType & 0xff);
  }
  if (entries.length === 0 || entries.length > BINARY_ORDER_EXTRAS_MAX_BYTES) {
    return new Uint8Array(0);
  }

  const trailer = new Uint8Array(2 + entries.length);
  const dv = new DataView(trailer.buffer, trailer.byteOffset, trailer.byteLength);
  dv.setUint16(0, entries.length, true);
  trailer.set(entries, 2);
  return trailer;
}

/**
 * Encodes a 0x38 BinaryOrderFastReq frame matching `clientcore/binary_order_bridge.go`:
 * - [0..127]: 128-byte fixed header (`[72..87]` Symbol, `[88..127]` ClientOrderID)
 * - [128..129]: uint16 LE `tokenLen`
 * - [130..130+tokenLen]: UTF-8 raw JWT access token
 * - optional extras trailer when `BIN_FLAG_HAS_EXTRAS` is set
 */
export function encodeBinaryOrderFastReq(
  req: BinaryOrderFastRequestInput,
  rawToken: string,
  precomputedExtrasTrailer?: Uint8Array,
): Uint8Array {
  const { tokenBytes } = getCachedTokenUtf8(rawToken);
  const extrasTrailer = precomputedExtrasTrailer ?? buildBinaryOrderExtrasTrailer(req);
  const totalLen = BINARY_ORDER_REQ_HEADER_SIZE + 2 + tokenBytes.byteLength + extrasTrailer.byteLength;
  const buf = new Uint8Array(totalLen);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  writeBinaryOrderReqHeader(buf, dv, 0, req, extrasTrailer.byteLength > 0);

  // Append uint16 token length and raw UTF-8 JWT bytes at [128..]
  dv.setUint16(128, tokenBytes.byteLength, true);
  buf.set(tokenBytes, 130);

  if (extrasTrailer.byteLength > 0) {
    buf.set(extrasTrailer, BINARY_ORDER_REQ_HEADER_SIZE + 2 + tokenBytes.byteLength);
  }

  return buf;
}

/**
 * Decodes a 0x39 BinaryOrderFastResp frame (136-byte fixed header + optional
 * variable-length errorCode and message).
 */
export function decodeBinaryOrderFastResp(
  raw: ArrayBuffer | Uint8Array,
): BinaryOrderFastResponseDecoded | null {
  const u8 = raw instanceof Uint8Array ? raw : new Uint8Array(raw);

  // Reject frames shorter than the 136-byte fixed response header
  if (u8.byteLength < BINARY_ORDER_RESP_HEADER_SIZE) {
    return null;
  }

  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const version = dv.getUint8(0);

  // Only protocol version 1 is supported
  if (version !== 1) return null;

  // Read fixed numeric and ASCII slots from the 136-byte header
  const action = dv.getUint8(1);
  const status = dv.getUint16(2, true);
  const execMicros = dv.getUint32(4, true);
  const orderTicket = Number(dv.getBigInt64(8, true));
  const positionTicket = Number(dv.getBigInt64(16, true));
  const dealTicket = Number(dv.getBigInt64(24, true));
  const fillPrice = dv.getFloat64(32, true);
  const volume = dv.getFloat64(40, true);
  const profit = dv.getFloat64(48, true);
  const commission = dv.getFloat64(56, true);
  const sl = dv.getFloat64(64, true);
  const tp = dv.getFloat64(72, true);
  const symbol = readAsciiFixed(u8, 80, 16);
  const clientOrderId = readAsciiFixed(u8, 96, 40);

  // Unpack optional length-prefixed errorCode and message trailers after byte 136,
  // followed by optional response TLV tags (e.g. 0x20 retcode).
  let errorCode = '';
  let message = '';
  let retcode: number | undefined;
  let quotedReqId: number | undefined;
  let dealerBid: number | undefined;
  let dealerAsk: number | undefined;
  if (u8.byteLength >= BINARY_ORDER_RESP_HEADER_SIZE + 2) {
    const errCodeLen = dv.getUint16(136, true);
    let offset = 138;
    if (errCodeLen > 0 && offset + errCodeLen <= u8.byteLength) {
      errorCode = decodeUtf8(u8.subarray(offset, offset + errCodeLen));
      offset += errCodeLen;
    } else if (errCodeLen > 0) {
      offset = u8.byteLength;
    }

    if (offset + 2 <= u8.byteLength) {
      const msgLen = dv.getUint16(offset, true);
      offset += 2;
      if (msgLen > 0 && offset + msgLen <= u8.byteLength) {
        message = decodeUtf8(u8.subarray(offset, offset + msgLen));
        offset += msgLen;
      } else if (msgLen > 0) {
        offset = u8.byteLength;
      }
    }

    while (offset + 2 <= u8.byteLength) {
      const tag = u8[offset];
      const valLen = u8[offset + 1];
      offset += 2;
      if (offset + valLen > u8.byteLength) {
        break;
      }
      if (tag === BIN_RESP_TAG_RETCODE && valLen === 4) {
        retcode = dv.getUint32(offset, true);
      } else if (tag === BIN_RESP_TAG_QUOTED_REQ_ID && valLen === 8) {
        quotedReqId = Number(dv.getBigUint64(offset, true));
      } else if (tag === BIN_RESP_TAG_DEALER_BID && valLen === 8) {
        const val = dv.getFloat64(offset, true);
        if (Number.isFinite(val) && val > 0) dealerBid = val;
      } else if (tag === BIN_RESP_TAG_DEALER_ASK && valLen === 8) {
        const val = dv.getFloat64(offset, true);
        if (Number.isFinite(val) && val > 0) dealerAsk = val;
      }
      offset += valLen;
    }
  }

  return {
    version,
    action,
    status,
    execMicros,
    orderTicket,
    positionTicket,
    dealTicket,
    fillPrice,
    volume,
    profit,
    commission,
    sl,
    tp,
    symbol,
    clientOrderId,
    errorCode,
    message,
    ...(retcode !== undefined ? { retcode } : {}),
    ...(quotedReqId !== undefined ? { quotedReqId } : {}),
    ...(dealerBid !== undefined ? { dealerBid } : {}),
    ...(dealerAsk !== undefined ? { dealerAsk } : {}),
  };
}

// Maps a pending order type string (e.g. 'buy_limit') to its binary side and subtype constants
export function encodePendingOrderSubType(typeStr: string): { side: number; subType: number } {
  switch (typeStr.trim().toLowerCase()) {
    case 'buy_limit':
      return { side: BIN_SIDE_BUY, subType: BIN_SUBTYPE_BUY_LIMIT };
    case 'sell_limit':
      return { side: BIN_SIDE_SELL, subType: BIN_SUBTYPE_SELL_LIMIT };
    case 'buy_stop':
      return { side: BIN_SIDE_BUY, subType: BIN_SUBTYPE_BUY_STOP };
    case 'sell_stop':
      return { side: BIN_SIDE_SELL, subType: BIN_SUBTYPE_SELL_STOP };
    case 'buy_stop_limit':
      return { side: BIN_SIDE_BUY, subType: BIN_SUBTYPE_BUY_STOP_LIMIT };
    case 'sell_stop_limit':
      return { side: BIN_SIDE_SELL, subType: BIN_SUBTYPE_SELL_STOP_LIMIT };
    default:
      return { side: BIN_SIDE_NONE, subType: BIN_SUBTYPE_MARKET };
  }
}

type PendingBinaryWsOrderRequest = {
  reqId: number;
  clientOrderId: string;
  sentAuthToken: string;
  sentWithCachedToken: boolean;
  wsFrame: Uint8Array | null;
  sent: boolean;
  finish: (value: BinaryOrderFastResponseDecoded | null) => void;
};

type PersistentBinaryOrderSocketState = {
  wsUrl: string;
  ws: WebSocket | null;
  connectTimer: ReturnType<typeof setTimeout> | null;
  syncedAuthToken: string | null;
  pendingByReqId: Map<number, PendingBinaryWsOrderRequest>;
};

// Maximum time to wait for `/__rtx5_binary_order_ws` TCP/WS handshake before
// aborting a stalled socket and falling back to HTTP `POST /__rtx5_binary_order`.
// Prevents orders and closes on iOS from hanging for the full 35s HTTP timeout
// if a persistent socket is wedged or half-open after sleep/resume.
const WS_CONNECT_TIMEOUT_MS = 2_500;

type NativeBinaryWebSocketConstructor = new (
  url: string,
  protocols?: string | string[] | null,
  options?: { headers?: Record<string, string> } | null,
) => WebSocket;

// Opens `/__rtx5_binary_order_ws` with an explicit empty Origin header on native
// React Native (iOS SRWebSocket / Android OkHttp) so mobile handshakes never
// send an auto-generated non-loopback Origin, while keeping standard 1-arg
// construction on web browsers and pure-Node test doubles.
const openBinaryOrderWebSocket = (wsUrl: string): WebSocket => {
  // Never dial a new fast-lane socket while lifecycle-suspended; getOrOpen
  // treats this throw as unavailable and fails pending work fast.
  if (isBinaryOrderLifecycleSuspended()) {
    throw new Error('binary order fast lane suspended');
  }
  const isNativeRnWebSocket =
    typeof document === 'undefined' &&
    typeof WebSocket === 'function' &&
    WebSocket.length >= 3;

  if (isNativeRnWebSocket) {
    const NativeWS = WebSocket as unknown as NativeBinaryWebSocketConstructor;
    return new NativeWS(wsUrl, null, { headers: { origin: '' } });
  }

  return new WebSocket(wsUrl);
};

const clearPersistentConnectTimer = (state: PersistentBinaryOrderSocketState): void => {
  if (state.connectTimer) {
    clearTimeout(state.connectTimer);
    state.connectTimer = null;
  }
};

// Reusable 132-byte Mode A WebSocket packet (4-byte reqId + 128-byte fixed header, 0 JWT bytes)
// used when `ws.readyState === 1` so bursts avoid allocating a 132B/650B buffer per order.
const FAST_WS_MODE_A_FRAME_SIZE = 4 + BINARY_ORDER_REQ_HEADER_SIZE;
const fastWsTxBuffer = new ArrayBuffer(FAST_WS_MODE_A_FRAME_SIZE);
const fastWsTxPacket = new Uint8Array(fastWsTxBuffer);
const fastWsTxView = new DataView(fastWsTxBuffer);

let nextBinaryOrderReqId = 1;
let persistentOrderSocket: PersistentBinaryOrderSocketState | null = null;

const allocateBinaryOrderReqId = (): number => {
  const reqId = nextBinaryOrderReqId >>> 0 || 1;
  nextBinaryOrderReqId = ((reqId + 1) & 0x7fffffff) || 1;
  return reqId;
};

const flushPendingBinaryOrderFrames = (state: PersistentBinaryOrderSocketState) => {
  // Never write queued frames into a socket after lifecycle suspension; the
  // lifecycle listener resets the socket and fails pending requests fast.
  if (isBinaryOrderLifecycleSuspended()) return;
  const ws = state.ws;
  if (!ws || ws.readyState !== 1) return;
  for (const entry of state.pendingByReqId.values()) {
    if (entry.sent || !entry.wsFrame) continue;
    try {
      const frame = entry.wsFrame;
      entry.wsFrame = null;
      entry.sent = true;
      ws.send(frame);
    } catch {
      entry.sent = false;
      state.pendingByReqId.delete(entry.reqId);
      entry.finish(null);
    }
  }
};

const failAllPendingBinaryOrderFrames = (state: PersistentBinaryOrderSocketState) => {
  const entries = [...state.pendingByReqId.values()];
  state.pendingByReqId.clear();
  for (const entry of entries) {
    entry.wsFrame = null;
    entry.finish(null);
  }
};

// Fail already-dispatched (`sent === true`) orders immediately when replacing a
// closed/dead socket on the same URL so callers do not hang until the 30s timeout,
// while preserving unsent queued entries for `flushPendingBinaryOrderFrames`.
const failSentPendingBinaryOrderFrames = (state: PersistentBinaryOrderSocketState) => {
  for (const [reqId, entry] of [...state.pendingByReqId.entries()]) {
    if (!entry.sent) continue;
    state.pendingByReqId.delete(reqId);
    entry.wsFrame = null;
    entry.finish(null);
  }
};

const getOrOpenPersistentBinaryOrderSocket = (
  wsUrl: string,
): PersistentBinaryOrderSocketState | null => {
  ensureBinaryOrderLifecycleSubscription();
  if (isBinaryOrderLifecycleSuspended()) {
    return null;
  }

  if (typeof WebSocket === 'undefined') {
    return null;
  }

  if (
    persistentOrderSocket &&
    persistentOrderSocket.wsUrl === wsUrl &&
    persistentOrderSocket.ws &&
    (persistentOrderSocket.ws.readyState === 0 || persistentOrderSocket.ws.readyState === 1)
  ) {
    return persistentOrderSocket;
  }

  if (persistentOrderSocket && persistentOrderSocket.wsUrl !== wsUrl) {
    const prev = persistentOrderSocket;
    persistentOrderSocket = null;
    clearPersistentConnectTimer(prev);
    try {
      prev.ws?.close();
    } catch {
      // ignore
    }

    failAllPendingBinaryOrderFrames(prev);
  }

  const state: PersistentBinaryOrderSocketState =
    persistentOrderSocket && persistentOrderSocket.wsUrl === wsUrl
      ? persistentOrderSocket
      : {
        wsUrl,
        ws: null,
        connectTimer: null,
        syncedAuthToken: null,
        pendingByReqId: new Map(),
      };

  clearPersistentConnectTimer(state);
  if (state.ws) {
    const staleWs = state.ws;
    state.ws = null;
    staleWs.onopen = null;
    staleWs.onmessage = null;
    staleWs.onerror = null;
    staleWs.onclose = null;
    try {
      staleWs.close();
    } catch {
      // ignore
    }
  }
  failSentPendingBinaryOrderFrames(state);
  state.syncedAuthToken = null;
  persistentOrderSocket = state;

  try {
    const ws = openBinaryOrderWebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    state.ws = ws;

    const handleDisconnect = () => {
      clearPersistentConnectTimer(state);
      if (state.ws === ws) {
        state.ws = null;
        state.syncedAuthToken = null;
      }

      failAllPendingBinaryOrderFrames(state);
    };

    if (ws.readyState === 0) {
      state.connectTimer = setTimeout(() => {
        state.connectTimer = null;
        if (state.ws === ws && ws.readyState === 0) {
          try {
            ws.close();
          } catch {
            // ignore
          }

          handleDisconnect();
        }
      }, WS_CONNECT_TIMEOUT_MS);
      (state.connectTimer as { unref?: () => void }).unref?.();
    }

    ws.onopen = () => {
      if (state.ws !== ws) return;
      clearPersistentConnectTimer(state);
      flushPendingBinaryOrderFrames(state);
    };

    ws.onmessage = (event: MessageEvent) => {
      if (state.ws !== ws) return;
      let rawBytes: Uint8Array | null = null;
      if (event.data instanceof ArrayBuffer) {
        rawBytes = new Uint8Array(event.data);
      } else if (ArrayBuffer.isView(event.data)) {
        rawBytes = new Uint8Array(
          event.data.buffer,
          event.data.byteOffset,
          event.data.byteLength,
        );
      }

      if (!rawBytes || rawBytes.byteLength < 4 + BINARY_ORDER_RESP_HEADER_SIZE) {
        return;
      }

      const respReqId = new DataView(
        rawBytes.buffer,
        rawBytes.byteOffset,
        4,
      ).getUint32(0, true);

      const decoded = decodeBinaryOrderFastResp(rawBytes.subarray(4));
      let matched = state.pendingByReqId.get(respReqId);
      if (!matched && decoded?.clientOrderId) {
        const normalizedRespCid = decoded.clientOrderId.trim();
        for (const candidate of state.pendingByReqId.values()) {
          if (candidate.clientOrderId && candidate.clientOrderId === normalizedRespCid) {
            matched = candidate;
            break;
          }
        }
      }

      // Never fall back to resolving an unrelated sole in-flight request when
      // neither `respReqId` nor `clientOrderId` matched — a late 0x39 frame from
      // a previously timed-out order would otherwise corrupt the next order's result.
      if (matched) {
        state.pendingByReqId.delete(matched.reqId);
        if (decoded) {
          if (decoded.status === 401) {
            if (state.syncedAuthToken === matched.sentAuthToken) {
              state.syncedAuthToken = null;
            }
          } else if (!matched.sentWithCachedToken && matched.sentAuthToken) {
            // Once clientcore accepts a Mode B frame, it caches the JWT on this bridge/session
            // so subsequent orders can send compact 132-byte Mode A frames.
            state.syncedAuthToken = matched.sentAuthToken;
          }
        }

        matched.finish(decoded);
      }
    };

    ws.onerror = handleDisconnect;
    ws.onclose = handleDisconnect;

    return state;
  } catch {
    clearPersistentConnectTimer(state);
    state.ws = null;
    state.syncedAuthToken = null;
    failAllPendingBinaryOrderFrames(state);

    return null;
  }
};

/**
 * Pre-warms the persistent `/__rtx5_binary_order_ws` WebSocket when the active
 * broker session points at the local `clientcore` bridge so the first trade
 * dispatches with zero WebSocket handshake latency.
 */
export function prewarmBinaryOrderFastLane(): void {
  if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
    return;
  }
  ensureBinaryOrderLifecycleSubscription();
  if (isBinaryOrderLifecycleSuspended()) {
    return;
  }
  try {
    const capture = captureActiveBrokerSession();
    if (!capture?.credentials.accessToken) return;
    const parsed = new URL(capture.session.apiBase);
    if (
      parsed.hostname !== '127.0.0.1' &&
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '10.0.2.2'
    ) {
      return;
    }

    const wsOrigin = `${parsed.protocol === 'https:' ? 'wss:' : 'ws:'}//${parsed.host}`;
    getOrOpenPersistentBinaryOrderSocket(`${wsOrigin}/__rtx5_binary_order_ws`);
  } catch {
    // ignore prewarm errors
  }
}

/**
 * Resets the persistent Binary TCP order WebSocket (used on session transition or in tests).
 */
export function resetBinaryOrderFastLaneSocket(): void {
  // Always scrub cached JWT string & UTF-8 bytes on logout/broker-switch even
  // if no fast-lane socket was opened yet so stale tokens never linger in heap.
  cachedCleanToken = '';
  cachedTokenUtf8 = null;

  if (!persistentOrderSocket) return;
  const current = persistentOrderSocket;
  persistentOrderSocket = null;
  clearPersistentConnectTimer(current);
  current.syncedAuthToken = null;
  if (current.ws) {
    current.ws.onopen = null;
    current.ws.onmessage = null;
    current.ws.onerror = null;
    current.ws.onclose = null;
  }
  try {
    current.ws?.close();
  } catch {
    // ignore
  }

  failAllPendingBinaryOrderFrames(current);
}

subscribeActiveBrokerSession((event) => {
  if (event.type === 'transition') {
    resetBinaryOrderFastLaneSocket();
  } else if (event.type === 'credentials_updated' && persistentOrderSocket) {
    // Clear cached Mode-A auth sync so the next order frame re-binds the freshly rotated JWT.
    persistentOrderSocket.syncedAuthToken = null;
  }

  if (interactionLifecycle.isForeground()) {
    prewarmBinaryOrderFastLane();
  }
});

// Builds a single direct WS frame:
// - Mode A without extras: 132B (`[reqId(4) | header(128)]`)
// - Mode A with extras: `[reqId(4) | header(128) | tokenLen=0(2) | extras]`
// - Mode B: `[reqId(4) | header(128) | tokenLen(2) | token | extras?]`
export const encodeWsBinaryOrderFrame = (
  reqId: number,
  input: BinaryOrderFastRequestInput,
  tokenBytes: Uint8Array | null,
  precomputedExtrasTrailer?: Uint8Array,
): Uint8Array => {
  const extrasTrailer = precomputedExtrasTrailer ?? buildBinaryOrderExtrasTrailer(input);
  const hasToken = tokenBytes !== null;
  const hasExtras = extrasTrailer.byteLength > 0;
  const needsTokenLenSlot = hasToken || hasExtras;
  const tokenLen = tokenBytes ? tokenBytes.byteLength : 0;
  const totalLen = needsTokenLenSlot
    ? FAST_WS_MODE_A_FRAME_SIZE + 2 + tokenLen + extrasTrailer.byteLength
    : FAST_WS_MODE_A_FRAME_SIZE;

  const wsFrame = new Uint8Array(totalLen);
  const dv = new DataView(wsFrame.buffer, wsFrame.byteOffset, wsFrame.byteLength);
  dv.setUint32(0, reqId, true);
  writeBinaryOrderReqHeader(wsFrame, dv, 4, input, hasExtras);
  if (needsTokenLenSlot) {
    dv.setUint16(FAST_WS_MODE_A_FRAME_SIZE, tokenLen, true);
    if (tokenBytes && tokenLen > 0) {
      wsFrame.set(tokenBytes, FAST_WS_MODE_A_FRAME_SIZE + 2);
    }
    if (hasExtras) {
      wsFrame.set(extrasTrailer, FAST_WS_MODE_A_FRAME_SIZE + 2 + tokenLen);
    }
  }

  return wsFrame;
};

const isTimeoutLikeError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const record = error as { name?: unknown; isTimeout?: unknown; message?: unknown };
  if (record.isTimeout === true || record.name === 'TimeoutError') return true;
  return typeof record.message === 'string' && /timed out|timeout/i.test(record.message);
};

const createAmbiguousTimeoutBinaryResponse = (
  input: BinaryOrderFastRequestInput,
  status = 504,
  errorCode = 'REQUEST_TIMEOUT',
  message = 'Order request timed out after dispatch. Checking server state before retrying.',
): BinaryOrderFastResponseDecoded => ({
  version: 1,
  action: input.action,
  status,
  execMicros: 0,
  orderTicket: 0,
  positionTicket: Number(input.ticket) || 0,
  dealTicket: 0,
  fillPrice: 0,
  volume: toFloat64(input.volume),
  profit: 0,
  commission: 0,
  sl: toFloat64(input.sl),
  tp: toFloat64(input.tp),
  symbol: (input.symbol ?? '').trim().toUpperCase(),
  clientOrderId: (input.clientOrderId ?? '').trim(),
  errorCode,
  message,
});

// Sends a 0x38 binary payload over the persistent multiplexed WebSocket fast-lane endpoint and awaits the 0x39 reply
const sendViaWebSocketOnce = (
  wsUrl: string,
  input: BinaryOrderFastRequestInput,
  cleanToken: string,
  tokenBytes: Uint8Array,
  forceFullToken: boolean,
  timeoutMs: number,
  signal?: AbortSignal,
  precomputedExtrasTrailer?: Uint8Array,
): Promise<{
  resp: BinaryOrderFastResponseDecoded | null;
  usedModeA: boolean;
  dispatched: boolean;
  timedOut: boolean;
}> => {
  assertLiveOrdersAllowed('binary-tcp:ws');
  return new Promise((resolve) => {
    if (signal?.aborted || timeoutMs <= 0) {
      resolve({ resp: null, usedModeA: false, dispatched: false, timedOut: false });
      return;
    }

    const state = getOrOpenPersistentBinaryOrderSocket(wsUrl);
    if (!state) {
      resolve({ resp: null, usedModeA: false, dispatched: false, timedOut: false });
      return;
    }

    const reqId = allocateBinaryOrderReqId();
    const useModeA =
      !forceFullToken && Boolean(cleanToken) && state.syncedAuthToken === cleanToken;
    const isWsOpen = Boolean(state.ws && state.ws.readyState === 1);

    let settled = false;
    let didTimeout = false;
    let entry: PendingBinaryWsOrderRequest | null = null;
    const finish = (value: BinaryOrderFastResponseDecoded | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      state.pendingByReqId.delete(reqId);
      resolve({
        resp: value,
        usedModeA: useModeA,
        dispatched: Boolean(entry?.sent),
        timedOut: didTimeout,
      });
    };

    const onAbort = () => finish(null);
    const timer = setTimeout(() => {
      didTimeout = true;
      finish(null);
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      finish(null);
      return;
    }

    const extrasTrailer = precomputedExtrasTrailer ?? buildBinaryOrderExtrasTrailer(input);
    const hasExtras = extrasTrailer.byteLength > 0;
    const canSendZeroAllocModeA = isWsOpen && useModeA && !hasExtras;

    entry = {
      reqId,
      clientOrderId: (input.clientOrderId ?? '').trim(),
      sentAuthToken: cleanToken,
      sentWithCachedToken: useModeA,
      wsFrame: canSendZeroAllocModeA
        ? null
        : encodeWsBinaryOrderFrame(reqId, input, useModeA ? null : tokenBytes, extrasTrailer),
      sent: false,
      finish,
    };

    state.pendingByReqId.set(reqId, entry);

    if (isWsOpen && state.ws) {
      if (canSendZeroAllocModeA) {
        try {
          fastWsTxView.setUint32(0, reqId, true);
          writeBinaryOrderReqHeader(fastWsTxPacket, fastWsTxView, 4, input, false);
          entry.sent = true;
          state.ws.send(fastWsTxPacket);
        } catch {
          entry.sent = false;
          const brokenWs = state.ws;
          state.ws = null;
          state.syncedAuthToken = null;
          try {
            brokenWs?.close();
          } catch {
            // ignore
          }

          state.pendingByReqId.delete(reqId);
          finish(null);
        }
      } else {
        flushPendingBinaryOrderFrames(state);
      }
    }
  });
};

// Older native clientcore bridge binaries (prior to TLV 0x0400 extras support)
// slice binary order frames to `128 + 2 + tokenLen` while leaving BIN_FLAG_HAS_EXTRAS
// set in the header, causing the gateway to reject extras-bearing binary frames with
// 400 INVALID_BINARY_ORDER. Track any such bridge origin and fall back cleanly to
// REST JSON so OTA JS updates keep working seamlessly on existing store builds.
const originsWithoutBinaryExtrasSupport = new Set<string>();

export function isBinaryExtrasUnsupportedBridgeResponse(
  resp: BinaryOrderFastResponseDecoded | null | undefined,
): boolean {
  if (!resp || resp.status !== 400) return false;
  const code = (resp.errorCode ?? '').trim().toUpperCase();
  const msg = (resp.message ?? '').trim().toLowerCase();
  return (
    code === 'INVALID_BINARY_ORDER' ||
    code === 'INVALID_EXTRAS' ||
    code === 'BINARY_DECODE_ERROR' ||
    msg.includes('extras') ||
    msg.includes('binary order') ||
    msg.includes('truncated')
  );
}

const FAST_LANE_UNAVAILABLE_CODES = new Set([
  'TCP_TUNNEL_DISCONNECTED',
  'FAST_CHANNEL_UNAVAILABLE',
  'FAST_LANE_UNAVAILABLE',
  'BINARY_ORDER_UNAVAILABLE',
  'CHANNEL_UNAVAILABLE',
  'BRIDGE_SUSPENDED',
]);

const FAST_LANE_UNAVAILABLE_MSG_RE =
  /fast\s+order\s+channel\s+unavailable|fast\s+channel\s+unavailable|tcp\s+tunnel\s+disconnected|encrypted\s+binary\s+tcp\s+uplink\s+disconnected|mobile\s+bridge\s+suspended/i;

/**
 * Returns `true` when the binary fast-lane returned a `503` indicating the fast
 * channel itself is unavailable (including `503 NO_FRESH_QUOTE: Fast order channel
 * unavailable` or `503 TCP_TUNNEL_DISCONNECTED`) — OR a `503 NO_FRESH_QUOTE` on a
 * risk-reducing position close (`BIN_ACTION_CLOSE_POSITION` / `BIN_ACTION_CLOSE_BULK`).
 *
 * Returning `null` from `executeBinaryOrderFast` in these cases seamlessly falls
 * back to the authoritative `apiClient` REST route (`POST /api/v2/positions/{ticket}/close`
 * or `POST /api/v2/orders`) with the exact same `client_order_id` idempotency key.
 */
export function isFastLaneChannelUnavailableResponse(
  resp: BinaryOrderFastResponseDecoded | null | undefined,
  action?: number,
): boolean {
  if (!resp || resp.status !== 503) return false;
  const code = (resp.errorCode ?? '').trim().toUpperCase();
  const msg = (resp.message ?? '').trim();

  if (FAST_LANE_UNAVAILABLE_CODES.has(code)) {
    return true;
  }
  if (msg && FAST_LANE_UNAVAILABLE_MSG_RE.test(msg)) {
    return true;
  }
  if (
    code === 'NO_FRESH_QUOTE' &&
    (action === BIN_ACTION_CLOSE_POSITION || action === BIN_ACTION_CLOSE_BULK)
  ) {
    return true;
  }
  return false;
}

/** @internal Test seam to reset cached binary-extras bridge compatibility state. */
export function __resetBinaryOrderExtrasCompatForTests(): void {
  originsWithoutBinaryExtrasSupport.clear();
}

/**
 * Executes a `0x38 -> 0x39` Binary TCP Fast-Lane order over `/__rtx5_binary_order_ws`
 * (with HTTP `/__rtx5_binary_order` fallback). Returns `null` if the active
 * session is not backed by the local `clientcore` bridge or if the fast-lane
 * transport is unavailable, allowing the caller to fall back cleanly to `apiClient`.
 */
export async function executeBinaryOrderFast(
  input: BinaryOrderFastRequestInput,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    allowAmbiguousFallback?: boolean;
  },
): Promise<BinaryOrderFastResponseDecoded | null> {
  // NON-NEGOTIABLE: Throw immediately during Bar Replay (never return null, which would trigger HTTP fallback).
  assertLiveOrdersAllowed('binary-tcp:executeBinaryOrderFast');

  if (options?.signal?.aborted) {
    return null;
  }

  const allowAmbiguousFallback = options?.allowAmbiguousFallback ?? true;

  // Require an active broker session with an access token
  let capture = captureActiveBrokerSession();
  if (!capture?.credentials.accessToken) {
    return null;
  }

  // If the access JWT is within 60s of expiry, refresh cleanly through `brokerApi` first so
  // binary fast-lane orders never fail with a stale-JWT 401 after long idle or OTA reload.
  const rawExpiresAt = capture.credentials.expiresAt;
  if (rawExpiresAt) {
    const parsedExpNum = Number(rawExpiresAt);
    const expiresAtMs = Number.isFinite(parsedExpNum) && parsedExpNum > 0
      ? (parsedExpNum > 1e12 ? parsedExpNum : parsedExpNum * 1000)
      : Date.parse(rawExpiresAt);
    if (Number.isFinite(expiresAtMs) && expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000) {
      try {
        const { brokerApi } = await import('./brokerApi');
        await brokerApi.getValidAccessToken(false);
        if (options?.signal?.aborted) {
          return null;
        }
        capture = captureActiveBrokerSession();
        if (!capture?.credentials.accessToken) {
          return null;
        }
      } catch {
        // Fall through to let the normal REST/apiClient path handle auth error reporting.
        return null;
      }
    }
  }

  if (options?.signal?.aborted) {
    return null;
  }

  // Only use the binary fast-lane when `apiBase` points at the local clientcore bridge
  let httpOrigin = 'http://127.0.0.1:18404';
  let dedicatedFastHttpOrigin: string | null = 'http://127.0.0.1:18414';
  let wsOrigin = 'ws://127.0.0.1:18404';
  try {
    const parsed = new URL(capture.session.apiBase);
    if (
      parsed.hostname !== '127.0.0.1' &&
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '10.0.2.2'
    ) {
      return null;
    }

    httpOrigin = `${parsed.protocol}//${parsed.host}`;
    dedicatedFastHttpOrigin =
      parsed.port === '18404' ? `${parsed.protocol}//${parsed.hostname}:18414` : null;
    wsOrigin = `${parsed.protocol === 'https:' ? 'wss:' : 'ws:'}//${parsed.host}`;
  } catch {
    return null;
  }

  // Build extras trailer once per order and thread through WS + HTTP fallback encoders.
  const extrasTrailer = buildBinaryOrderExtrasTrailer(input);
  const hasExtras = extrasTrailer.byteLength > 0;
  if (hasExtras && originsWithoutBinaryExtrasSupport.has(httpOrigin)) {
    return null;
  }

  const { cleanToken, tokenBytes } = getCachedTokenUtf8(capture.credentials.accessToken);
  // Align default WS fast-lane timeout with the gateway + bridge 30s order execution window
  // and share ONE overall deadline across all transport fallbacks so worst-case latency never stacks.
  const effectiveTimeoutMs = options?.timeoutMs ?? 30_000;
  const startedAtMs = Date.now();
  const deadlineAt = startedAtMs + effectiveTimeoutMs;

  if (options?.signal?.aborted) {
    return null;
  }

  // Attempt the persistent multiplexed WebSocket fast-lane first (Mode A 132B after JWT cache sync).
  const wsUrl = `${wsOrigin}/__rtx5_binary_order_ws`;
  let wsAttempt = await sendViaWebSocketOnce(
    wsUrl,
    input,
    cleanToken,
    tokenBytes,
    false,
    Math.max(1, deadlineAt - Date.now()),
    options?.signal,
    extrasTrailer,
  );

  if (options?.signal?.aborted) {
    return null;
  }

  if (
    wsAttempt.usedModeA &&
    wsAttempt.resp &&
    wsAttempt.resp.status === 401
  ) {
    const retryRemainingMs = deadlineAt - Date.now();
    if (retryRemainingMs > 0) {
      // If clientcore cleared its cached token (e.g. reconnect/restart), retry once with full Mode B frame.
      wsAttempt = await sendViaWebSocketOnce(
        wsUrl,
        input,
        cleanToken,
        tokenBytes,
        true,
        retryRemainingMs,
        options?.signal,
        extrasTrailer,
      );
    }
  }

  if (options?.signal?.aborted) {
    return null;
  }

  const wsResp = wsAttempt.resp;
  if (wsResp && wsResp.status !== 0 && wsResp.status !== 502 && wsResp.status !== 504) {
    if (wsResp.status === 401) {
      // Return `null` on terminal Mode-B 401 so the caller seamlessly falls back to `apiClient`,
      // which runs single-flight `/auth/refresh` (and silent saved-credential recovery) + 1 retry.
      return null;
    }
    if (isFastLaneChannelUnavailableResponse(wsResp, input.action)) {
      // Fast order channel unavailable (e.g. `503 NO_FRESH_QUOTE: Fast order channel unavailable`
      // or `503 TCP_TUNNEL_DISCONNECTED` or close-position `503 NO_FRESH_QUOTE`): fall back cleanly
      // to `apiClient` REST using the exact same `client_order_id` idempotency key.
      return null;
    }
    if (hasExtras && isBinaryExtrasUnsupportedBridgeResponse(wsResp)) {
      originsWithoutBinaryExtrasSupport.add(httpOrigin);
      return null;
    }
    return wsResp;
  }

  // For non-idempotent callers (e.g., pending order creation), NEVER fall through to secondary
  // transports after a frame was dispatched upstream and timed out or returned 502/504.
  if (!allowAmbiguousFallback) {
    if (wsResp && (wsResp.status === 502 || wsResp.status === 504)) {
      return wsResp;
    }
    if (wsAttempt.dispatched) {
      return createAmbiguousTimeoutBinaryResponse(input, 504, 'REQUEST_TIMEOUT');
    }
  }

  // Share the overall deadline across HTTP fallbacks, with a minimum 10s grace (capped at
  // `effectiveTimeoutMs`) if the primary WS failed fast locally before dispatching anything.
  const minFallbackGraceMs = Math.min(effectiveTimeoutMs, 10_000);
  const fallbackDeadlineAt =
    !wsAttempt.dispatched && Date.now() - startedAtMs <= 5_000
      ? Math.max(deadlineAt, Date.now() + minFallbackGraceMs)
      : deadlineAt;

  // Fallback to HTTP POST /__rtx5_binary_order (preferring dedicated fast-order port 18414 when available).
  // Go `binary_order_bridge.go` extracts the JWT directly from the binary 0x38 body, so omit redundant header JWT.
  const reqBytes = encodeBinaryOrderFastReq(input, cleanToken, extrasTrailer);
  const fallbackOrigins = dedicatedFastHttpOrigin
    ? [dedicatedFastHttpOrigin, httpOrigin]
    : [httpOrigin];

  for (const origin of fallbackOrigins) {
    if (options?.signal?.aborted) {
      return null;
    }

    const attemptTimeoutMs = fallbackDeadlineAt - Date.now();
    if (attemptTimeoutMs <= 0) {
      break;
    }

    const controller = new AbortController();
    let localTimedOut = false;
    const onAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onAbort, { once: true });
    if (options?.signal?.aborted) {
      controller.abort();
      options.signal.removeEventListener('abort', onAbort);
      return null;
    }

    const timer = setTimeout(() => {
      localTimedOut = true;
      controller.abort();
    }, attemptTimeoutMs);

    try {
      const res = await timedFetch(
        `${origin}/__rtx5_binary_order`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            Accept: 'application/octet-stream',
          },
          body: reqBytes as unknown as BodyInit,
          signal: controller.signal,
        },
        {
          label: 'binaryTcp.order',
          method: 'POST',
          endpoint: '/__rtx5_binary_order',
          source: 'trade',
          timeoutMs: attemptTimeoutMs,
        },
      );

      if (res.status === 404) {
        continue;
      }

      if (res.status === 502 || res.status === 504) {
        if (!allowAmbiguousFallback) {
          const maybeBuf = await res.arrayBuffer().catch(() => null);
          const maybeDecoded = maybeBuf ? decodeBinaryOrderFastResp(maybeBuf) : null;
          if (maybeDecoded && maybeDecoded.status >= 400) {
            return maybeDecoded;
          }
          return createAmbiguousTimeoutBinaryResponse(
            input,
            res.status,
            res.status === 504 ? 'REQUEST_TIMEOUT' : 'BAD_GATEWAY',
          );
        }
        continue;
      }

      const buf = await res.arrayBuffer();
      const decoded = decodeBinaryOrderFastResp(buf);
      if (!decoded || decoded.status === 0) {
        continue;
      }

      if (decoded.status === 502 || decoded.status === 504) {
        if (!allowAmbiguousFallback) {
          return decoded;
        }
        continue;
      }

      if (decoded.status === 401) {
        return null;
      }
      if (isFastLaneChannelUnavailableResponse(decoded, input.action)) {
        return null;
      }
      if (hasExtras && isBinaryExtrasUnsupportedBridgeResponse(decoded)) {
        originsWithoutBinaryExtrasSupport.add(httpOrigin);
        return null;
      }

      return decoded;
    } catch (error) {
      if (options?.signal?.aborted) {
        return null;
      }
      if (!allowAmbiguousFallback && (localTimedOut || isTimeoutLikeError(error))) {
        return createAmbiguousTimeoutBinaryResponse(input, 504, 'REQUEST_TIMEOUT');
      }
      // try next fallback origin
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onAbort);
    }
  }

  return null;
}

export type BinaryOrderHttpResponseOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  allowAmbiguousFallback?: boolean;
  expectedModifyEcho?: {
    price_sl?: number | null;
    price_tp?: number | null;
  };
};

/** Maps a decoded `0x39` binary response directly into the JSON body shape expected by REST callers. */
export function buildBinaryOrderResponseBody(
  resp: BinaryOrderFastResponseDecoded,
  input: BinaryOrderFastRequestInput,
  options?: Pick<BinaryOrderHttpResponseOptions, 'expectedModifyEcho'>,
): Record<string, unknown> {
  // Map the decoded 0x39 binary response into the JSON body shape expected by REST callers
  if (resp.status >= 400) {
    // Error envelope (`{"error":"<CODE>","code":"<CODE>","message":"..."}`)
    return {
      error: resp.errorCode || 'ORDER_REJECTED',
      code: resp.errorCode || 'ORDER_REJECTED',
      message: resp.message || resp.errorCode || 'Order rejected by trading server.',
      ...(resp.retcode !== undefined ? { retcode: resp.retcode } : {}),
      ...(resp.quotedReqId !== undefined ? { quoted_req_id: resp.quotedReqId } : {}),
      ...(resp.dealerBid !== undefined ? { dealer_bid: resp.dealerBid, bid: resp.dealerBid } : {}),
      ...(resp.dealerAsk !== undefined ? { dealer_ask: resp.dealerAsk, ask: resp.dealerAsk } : {}),
    };
  }

  if (resp.status === 202) {
    // Asynchronous 202 accepted envelope
    return {
      status: 'order_accepted',
      client_order_id: resp.clientOrderId || input.clientOrderId || '',
      order_ticket: resp.orderTicket || 0,
      ticket: resp.positionTicket || resp.orderTicket || Number(input.ticket) || 0,
      ...(resp.retcode !== undefined ? { retcode: resp.retcode } : {}),
    };
  }

  // Synchronous 200/201 fill or mutation confirmation per action type
  switch (input.action) {
    case BIN_ACTION_PLACE_MARKET: {
      const posTicket = resp.positionTicket || resp.orderTicket;
      const side = input.side === BIN_SIDE_SELL ? 'sell' : 'buy';

      return {
        status: 'filled',
        action: 'opened',
        side,
        symbol: resp.symbol || input.symbol || '',
        order_ticket: resp.orderTicket || posTicket,
        position_ticket: posTicket,
        deal_ticket: resp.dealTicket || 0,
        ticket: posTicket,
        price: resp.fillPrice,
        price_open: resp.fillPrice,
        open_price: resp.fillPrice,
        volume: resp.volume || Number(input.volume) || 0,
        ...(resp.sl > 0 ? { sl: resp.sl, price_sl: resp.sl } : {}),
        ...(resp.tp > 0 ? { tp: resp.tp, price_tp: resp.tp } : {}),
        client_order_id: resp.clientOrderId || input.clientOrderId || '',
      };
    }
    case BIN_ACTION_CLOSE_POSITION: {
      const isPartial = ((input.flags ?? 0) & BIN_FLAG_PARTIAL_CLOSE) !== 0;

      return {
        status: isPartial ? 'partial_closed' : 'closed',
        ticket: resp.positionTicket || Number(input.ticket) || 0,
        order_ticket: String(resp.orderTicket || resp.dealTicket || input.ticket || '0'),
        deal_ticket: String(resp.dealTicket || resp.orderTicket || '0'),
        price: resp.fillPrice,
        close_price: resp.fillPrice,
        volume: resp.volume || Number(input.volume) || 0,
        profit: resp.profit,
        commission: resp.commission,
        client_order_id: resp.clientOrderId || input.clientOrderId || '',
      };
    }
    case BIN_ACTION_MODIFY_POSITION: {
      const nowSec = Math.floor(Date.now() / 1000);
      // Always surface the authoritative SL/TP values returned by the server in the
      // 0x39 frame (`ram_mt5_engine.go:4922-4928`) rather than faking caller echo.
      const slActual = resp.sl > 0 ? resp.sl : null;
      const tpActual = resp.tp > 0 ? resp.tp : null;

      return {
        ticket: Number(input.ticket) || resp.positionTicket || 0,
        symbol: resp.symbol || input.symbol || '',
        status: 'modified',
        time: nowSec,
        sl: slActual,
        price_sl: slActual,
        tp: tpActual,
        price_tp: tpActual,
      };
    }
    case BIN_ACTION_PLACE_PENDING: {
      const ordTicket = resp.orderTicket || resp.positionTicket;
      const entryPrice = resp.fillPrice || Number(input.price) || 0;

      return {
        status: 'pending',
        side: input.side === BIN_SIDE_SELL ? 'sell' : 'buy',
        ticket: ordTicket,
        order_ticket: ordTicket,
        symbol: resp.symbol || input.symbol || '',
        price: entryPrice,
        price_open: entryPrice,
        volume: resp.volume || Number(input.volume) || 0,
        ...(resp.sl > 0 ? { sl: resp.sl, price_sl: resp.sl } : {}),
        ...(resp.tp > 0 ? { tp: resp.tp, price_tp: resp.tp } : {}),
        client_order_id: resp.clientOrderId || input.clientOrderId || '',
      };
    }
    case BIN_ACTION_MODIFY_PENDING:
      return {
        ticket: Number(input.ticket) || resp.orderTicket || 0,
        status: 'modified',
        time: Math.floor(Date.now() / 1000),
      };
    case BIN_ACTION_CANCEL_PENDING:
      return {
        ticket: Number(input.ticket) || resp.orderTicket || 0,
        status: 'cancelled',
        time: Math.floor(Date.now() / 1000),
      };
    default:
      return { status: 'ok' };
  }
}

/**
 * Maps a `0x39` status code to the HTTP status expected by mobile REST callers.
 */
export const resolveBinaryOrderHttpStatus = (respStatus: number): number =>
  respStatus >= 200 && respStatus < 300 && respStatus !== 202
    ? 200
    : respStatus >= 200 && respStatus <= 599
      ? respStatus
      : 200;

/**
 * Wraps `executeBinaryOrderFast` as a standard HTTP `Response` object with the
 * exact JSON payload expected by the mobile order/position callers.
 */
export async function executeBinaryOrderAsHttpResponse(
  input: BinaryOrderFastRequestInput,
  options?: BinaryOrderHttpResponseOptions,
): Promise<Response | null> {
  assertLiveOrdersAllowed('binary-tcp:http-adapter');
  // Execute the binary order and return null if the fast-lane is not active
  const resp = await executeBinaryOrderFast(input, options);
  if (!resp) return null;

  const bodyObj = buildBinaryOrderResponseBody(resp, input, options);
  const httpStatus = resolveBinaryOrderHttpStatus(resp.status);

  return new Response(JSON.stringify(bodyObj), {
    status: httpStatus,
    headers: {
      'Content-Type': 'application/json',
      'X-RTX5-Transport': 'binary-tcp-0x38-0x39',
      'Server-Timing': `rtx5_bin;dur=${Number((resp.execMicros / 1000).toFixed(3))}`,
    },
  });
}
