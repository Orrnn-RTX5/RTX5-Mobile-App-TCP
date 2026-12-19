import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  BIN_ACTION_MODIFY_PENDING,
  BIN_ACTION_PLACE_PENDING,
  BIN_EXTRA_TAG_TIME_TYPE,
  BIN_FLAG_HAS_EXPIRATION,
  BIN_FLAG_HAS_EXTRAS,
  BIN_RESP_TAG_RETCODE,
  BINARY_ORDER_REQ_HEADER_SIZE,
  BINARY_ORDER_RESP_HEADER_SIZE,
  buildBinaryOrderExtrasTrailer,
  buildBinaryOrderResponseBody,
  decodeBinaryOrderFastResp,
  encodeBinaryOrderFastReq,
  encodeWsBinaryOrderFrame,
} from '../api/binaryTcpOrderClient';
import { buildPendingOrderRequestBody } from '../api/orders/pendingOrderPayload';
import { modifyPendingOrder, normalizePendingOrderDto } from '../api/orders/pendingOrders';
import {
  endOfUtcDaySeconds,
  ORDER_TIME_DAY,
  ORDER_TIME_GTC,
  ORDER_TIME_SPECIFIED,
  ORDER_TIME_SPECIFIED_DAY,
  pendingExpiry,
  validatePendingOrder,
} from './pendingOrders';
import { acceptTradingHydration } from '../services/tradingAccess';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from '../state/activeBrokerSession';
import { registerInteractionLifecycleHandler } from '../utils/interactionLifecycle';
import { safeRouterBack } from '../utils/navigation';

test('BUG-0147 binaryTcpOrderClient encodes timeType 0x19 for 0..3, hasExpiration=true clear, and decodes 0x20 retcode', () => {
  // 1. timeType: 0 (GTC) still sets BIN_FLAG_HAS_EXTRAS and emits TLV 0x19,1,0
  const gtcTrailer = buildBinaryOrderExtrasTrailer({
    action: BIN_ACTION_MODIFY_PENDING,
    timeType: 0,
  });
  assert.deepEqual(Array.from(gtcTrailer), [3, 0, BIN_EXTRA_TAG_TIME_TYPE, 1, 0]);

  const clearReq = {
    action: BIN_ACTION_MODIFY_PENDING,
    login: 9003,
    ticket: 4242,
    hasExpiration: true,
    expiration: 0,
    timeType: 0,
    symbol: 'EURUSD',
    clientOrderId: 'cid-clear-gtc',
  };

  const httpFrame = encodeBinaryOrderFastReq(clearReq, 'jwt-token');
  const httpDv = new DataView(httpFrame.buffer, httpFrame.byteOffset, httpFrame.byteLength);
  const httpFlags = httpDv.getUint16(4, true);
  assert.notEqual(httpFlags & BIN_FLAG_HAS_EXPIRATION, 0, 'BIN_FLAG_HAS_EXPIRATION must be set on clear-to-GTC');
  assert.notEqual(httpFlags & BIN_FLAG_HAS_EXTRAS, 0, 'BIN_FLAG_HAS_EXTRAS must be set for timeType=0');
  assert.equal(httpDv.getBigInt64(64, true), 0n, 'expiration must be 0 when clearing to GTC');

  const wsModeA = encodeWsBinaryOrderFrame(11, clearReq, null);
  const wsDv = new DataView(wsModeA.buffer, wsModeA.byteOffset, wsModeA.byteLength);
  assert.notEqual(wsDv.getUint16(8, true) & BIN_FLAG_HAS_EXPIRATION, 0);
  assert.notEqual(wsDv.getUint16(8, true) & BIN_FLAG_HAS_EXTRAS, 0);
  assert.equal(wsDv.getUint16(4 + BINARY_ORDER_REQ_HEADER_SIZE, true), 0);
  assert.deepEqual(
    Array.from(wsModeA.slice(4 + BINARY_ORDER_REQ_HEADER_SIZE + 2)),
    [3, 0, BIN_EXTRA_TAG_TIME_TYPE, 1, 0],
  );

  // 2. Response TLV tag 0x20 retcode decoding (including skipping unknown TLV tags)
  const errBytes = new TextEncoder().encode('INVALID_EXPIRY');
  const msgBytes = new TextEncoder().encode('Bad expiration');
  const tlvBytes = new Uint8Array([
    0x7f, 2, 0xaa, 0xbb, // unknown tag skipped cleanly
    BIN_RESP_TAG_RETCODE, 4, 0x16, 0x27, 0x00, 0x00, // 10006 LE
  ]);
  const respBuf = new Uint8Array(
    BINARY_ORDER_RESP_HEADER_SIZE + 2 + errBytes.byteLength + 2 + msgBytes.byteLength + tlvBytes.byteLength,
  );
  const respDv = new DataView(respBuf.buffer);
  respDv.setUint8(0, 1);
  respDv.setUint8(1, BIN_ACTION_PLACE_PENDING);
  respDv.setUint16(2, 400, true);
  let off = BINARY_ORDER_RESP_HEADER_SIZE;
  respDv.setUint16(off, errBytes.byteLength, true);
  off += 2;
  respBuf.set(errBytes, off);
  off += errBytes.byteLength;
  respDv.setUint16(off, msgBytes.byteLength, true);
  off += 2;
  respBuf.set(msgBytes, off);
  off += msgBytes.byteLength;
  respBuf.set(tlvBytes, off);

  const decoded = decodeBinaryOrderFastResp(respBuf);
  assert.ok(decoded);
  assert.equal(decoded.retcode, 10006);
  const body = buildBinaryOrderResponseBody(decoded, { action: BIN_ACTION_PLACE_PENDING });
  assert.equal(body.retcode, 10006);
  assert.equal(body.error, 'INVALID_EXPIRY');
});

test('BUG-0147 pendingOrderPayload sends time_type 0..3 across all TIF modes', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const futureSec = nowSec + 3600;

  const gtc = buildPendingOrderRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    price: 1.08,
    time_in_force: 'GTC',
  });
  assert.equal(gtc.time_type, ORDER_TIME_GTC);

  const day = buildPendingOrderRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    price: 1.08,
    time_in_force: 'DAY',
  });
  assert.equal(day.time_type, ORDER_TIME_DAY);

  const gtd = buildPendingOrderRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    price: 1.08,
    time_in_force: 'GTD',
    expiry: futureSec,
  });
  assert.equal(gtd.time_type, ORDER_TIME_SPECIFIED);

  const specDay = buildPendingOrderRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    price: 1.08,
    time_in_force: 'SPECIFIED_DAY',
    expiry: futureSec + 86400,
  });
  assert.equal(specDay.time_type, ORDER_TIME_SPECIFIED_DAY);
});

test('BUG-0147 domain pendingOrders uses UTC EOD for DAY, >= 60s window for GTD/SPECIFIED_DAY, and stop-limit priceLimit side check', () => {
  const middayMs = Date.UTC(2030, 4, 10, 12, 0, 0);
  const middaySec = Math.floor(middayMs / 1000);

  // DAY uses 23:59:59 UTC
  assert.equal(pendingExpiry('DAY', null, middayMs), endOfUtcDaySeconds(middaySec));

  // GTD enforces >= nowSec + 60
  assert.throws(() => pendingExpiry('GTD', middaySec + 59, middayMs), /1 minute/);
  assert.equal(pendingExpiry('GTD', middaySec + 60, middayMs), middaySec + 60);

  // SPECIFIED_DAY enforces >= nowSec + 60
  const nearMidnightMs = Date.UTC(2030, 4, 10, 23, 59, 15);
  assert.throws(() => pendingExpiry('SPECIFIED_DAY', Math.floor(nearMidnightMs / 1000), nearMidnightMs), /1 minute/);

  // Stop-limit priceLimit side validation
  assert.ok(
    validatePendingOrder({
      type: 'buy_stop_limit',
      price: 1.1,
      priceLimit: 1.1,
      bid: 1.08,
      ask: 1.0802,
      digits: 5,
      stopsLevel: 0,
    }),
  );
  assert.ok(
    validatePendingOrder({
      type: 'buy_stop_limit',
      price: 1.1,
      priceLimit: 1.11,
      bid: 1.08,
      ask: 1.0802,
      digits: 5,
      stopsLevel: 0,
    }),
  );
  assert.equal(
    validatePendingOrder({
      type: 'buy_stop_limit',
      price: 1.1,
      priceLimit: 1.095,
      bid: 1.08,
      ask: 1.0802,
      digits: 5,
      stopsLevel: 0,
    }),
    null,
  );

  assert.ok(
    validatePendingOrder({
      type: 'sell_stop_limit',
      price: 1.05,
      priceLimit: 1.05,
      bid: 1.08,
      ask: 1.0802,
      digits: 5,
      stopsLevel: 0,
    }),
  );
  assert.ok(
    validatePendingOrder({
      type: 'sell_stop_limit',
      price: 1.05,
      priceLimit: 1.04,
      bid: 1.08,
      ask: 1.0802,
      digits: 5,
      stopsLevel: 0,
    }),
  );
  assert.equal(
    validatePendingOrder({
      type: 'sell_stop_limit',
      price: 1.05,
      priceLimit: 1.055,
      bid: 1.08,
      ask: 1.0802,
      digits: 5,
      stopsLevel: 0,
    }),
    null,
  );
});

test('BUG-0147 normalizePendingOrderDto derives GTD when time_in_force is missing and expiry !== null, and sendModify forwards binary expiry/timeType', async () => {
  const base = {
    ticket: 5001,
    account_login: 200074,
    symbol: 'EURUSD',
    type: 'buy_limit',
    status: 'pending',
    time_setup: 1_784_800_000,
    volume: '0.1',
    price: '1.08000',
  };

  assert.equal(normalizePendingOrderDto({ ...base, time_expiry: 1_800_000_000 }).timeInForce, 'GTD');
  assert.equal(normalizePendingOrderDto({ ...base, time_type: 1, time_expiry: 1_800_035_199 }).timeInForce, 'DAY');
  assert.equal(normalizePendingOrderDto({ ...base, time_type: 2, time_expiry: 1_800_000_000 }).timeInForce, 'GTD');
  assert.equal(normalizePendingOrderDto({ ...base, time_type: 3, time_expiry: 1_800_035_199 }).timeInForce, 'SPECIFIED_DAY');
  assert.equal(normalizePendingOrderDto({ ...base }).timeInForce, 'GTC');

  // Verify binary fast-lane flags & TLV on modifyPendingOrder
  const OriginalWebSocket = globalThis.WebSocket;
  const OriginalFetch = globalThis.fetch;
  const sentHeaders: Array<{ flags: number; expiration: bigint; timeType: number | null }> = [];

  class InspectWs {
    readyState = 1;
    binaryType = 'arraybuffer';
    onopen?: () => void;
    onmessage?: (ev: MessageEvent) => void;
    onerror?: () => void;
    onclose?: () => void;

    send(data: Uint8Array) {
      const frame = new Uint8Array(data);
      const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      const reqId = dv.getUint32(0, true);
      const flags = dv.getUint16(4 + 4, true);
      const expiration = dv.getBigInt64(4 + 64, true);
      const tokenLen = frame.byteLength > 4 + BINARY_ORDER_REQ_HEADER_SIZE
        ? dv.getUint16(4 + BINARY_ORDER_REQ_HEADER_SIZE, true)
        : 0;
      let timeType: number | null = null;
      if ((flags & BIN_FLAG_HAS_EXTRAS) !== 0) {
        const extrasOff = 4 + BINARY_ORDER_REQ_HEADER_SIZE + 2 + tokenLen;
        const extrasLen = dv.getUint16(extrasOff, true);
        let p = extrasOff + 2;
        const end = p + extrasLen;
        while (p + 2 <= end) {
          const tag = frame[p];
          const len = frame[p + 1];
          if (tag === BIN_EXTRA_TAG_TIME_TYPE && len === 1) {
            timeType = frame[p + 2];
          }
          p += 2 + len;
        }
      }
      sentHeaders.push({ flags, expiration, timeType });

      const resp = new Uint8Array(4 + BINARY_ORDER_RESP_HEADER_SIZE);
      const rdv = new DataView(resp.buffer);
      rdv.setUint32(0, reqId, true);
      rdv.setUint8(4, 1);
      rdv.setUint8(5, BIN_ACTION_MODIFY_PENDING);
      rdv.setUint16(6, 200, true);
      rdv.setBigInt64(12, 5001n, true);
      queueMicrotask(() => this.onmessage?.({ data: resp.buffer } as MessageEvent));
    }
    close() {
      this.readyState = 3;
    }
  }

  globalThis.WebSocket = InspectWs as unknown as typeof WebSocket;
  globalThis.fetch = (async () => new Response('[]', { status: 200 })) as typeof fetch;

  try {
    __resetActiveBrokerSessionForTests();
    const capture = activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'local',
        accountLogin: '200063',
        apiBase: 'http://127.0.0.1:18404/api/v2',
        feedWsBase: 'ws://127.0.0.1:18404/ws/feed',
        tradeWsBase: 'ws://127.0.0.1:18404/ws/v2',
        feedStatusUrl: 'http://127.0.0.1:18404/ws/feed/status',
        servicesDomain: '127.0.0.1:18404',
        configVersion: '1',
      },
      {
        accessToken: 'jwt-wave3',
        refreshToken: 'refresh-wave3',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    );
    acceptTradingHydration(
      capture.session.cacheNamespace,
      {},
      { login: 200063 },
      [{ symbol: 'EURUSD', trade_mode: 4, volume_min: 0.01, volume_max: 100, volume_step: 0.01 }],
    );

    // 1. SL-only edit must NOT set BIN_FLAG_HAS_EXPIRATION or timeType
    await modifyPendingOrder(5001, { sl: '1.07' });
    assert.equal(sentHeaders[0].flags & BIN_FLAG_HAS_EXPIRATION, 0);
    assert.equal(sentHeaders[0].timeType, null);

    // 2. Clear-to-GTC sets BIN_FLAG_HAS_EXPIRATION with expiration=0 and timeType=0
    await modifyPendingOrder(5001, { time_in_force: 'GTC', expiry: null });
    assert.notEqual(sentHeaders[1].flags & BIN_FLAG_HAS_EXPIRATION, 0);
    assert.equal(sentHeaders[1].expiration, 0n);
    assert.equal(sentHeaders[1].timeType, 0);

    // 3. DAY sets timeType=1 and UTC EOD expiration
    await modifyPendingOrder(5001, { time_in_force: 'DAY' });
    assert.notEqual(sentHeaders[2].flags & BIN_FLAG_HAS_EXPIRATION, 0);
    assert.ok(sentHeaders[2].expiration > 0n);
    assert.equal(sentHeaders[2].timeType, 1);
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
    globalThis.fetch = OriginalFetch;
    __resetActiveBrokerSessionForTests();
  }
});

test('BUG-0147 PendingOrderScreen tracks isDirty, disables type/volume, preserves unchanged expiry, and gates Save on validation', async () => {
  type Element = { type: string; props: Record<string, any>; children: unknown[] };
  type Hook = { value?: any; dependencies?: unknown[]; cleanup?: () => void };

  const compiled = ts.transpileModule(
    readFileSync(resolve(process.cwd(), 'src/features/trade/PendingOrderScreen.tsx'), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React } },
  ).outputText;

  const descendants = (node: unknown): Element[] => {
    if (Array.isArray(node)) return node.flatMap(descendants);
    if (!node || typeof node !== 'object') return [];
    const el = node as Element;
    return [el, ...(el.children ?? []).flatMap(descendants)];
  };

  const pendingRules = await import('./pendingOrders');
  const futureExpiry = Math.floor(Date.now() / 1000) + 7200;
  const hooks: Hook[] = [];
  let cursor = 0;
  let dirty = false;
  const modifications: Array<{ ticket: number; body: Record<string, unknown> }> = [];
  const next = () => hooks[cursor++] ?? (hooks[cursor - 1] = {});
  const changed = (hook: Hook, dependencies: unknown[]) =>
    !hook.dependencies ||
    dependencies.length !== hook.dependencies.length ||
    dependencies.some((value, index) => !Object.is(value, hook.dependencies![index]));

  const react = {
    createElement: (type: string, props: object, ...children: unknown[]): Element => ({
      type,
      props: props ?? {},
      children,
    }),
    useRef: (initial: unknown) => {
      const hook = next();
      return (hook.value ??= { current: initial });
    },
    useState: (initial: unknown) => {
      const hook = next();
      if (!('value' in hook)) hook.value = initial;
      return [
        hook.value,
        (value: unknown) => {
          if (!Object.is(hook.value, value)) dirty = true;
          hook.value = value;
        },
      ];
    },
    useCallback: (callback: unknown, dependencies: unknown[]) => {
      const hook = next();
      if (changed(hook, dependencies)) {
        hook.value = callback;
        hook.dependencies = dependencies;
      }
      return hook.value;
    },
    useMemo: (factory: () => unknown, dependencies: unknown[]) => {
      const hook = next();
      if (changed(hook, dependencies)) {
        hook.value = factory();
        hook.dependencies = dependencies;
      }
      return hook.value;
    },
    useEffect: (effect: () => void | (() => void), dependencies: unknown[]) => {
      const hook = next();
      if (changed(hook, dependencies)) {
        hook.cleanup?.();
        hook.dependencies = dependencies;
        hook.cleanup = effect() || undefined;
      }
    },
  };

  const owner = { cacheNamespace: 'account-A', accountLogin: '123' };
  const order = {
    ticket: 99,
    accountLogin: 123,
    symbol: 'EURUSD',
    type: 'buy_limit',
    price: '100',
    priceLimit: null,
    sl: '95',
    tp: '110',
    volume: '0.1',
    timeInForce: 'GTD',
    expiry: futureExpiry,
  };
  const modules: Record<string, unknown> = {
    react,
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    'react-native': {
      Platform: { OS: 'ios' },
      StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
      ActivityIndicator: 'Spinner',
      ScrollView: 'ScrollView',
      Text: 'Text',
      View: 'View',
      Alert: { alert: () => {} },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }) },
    'expo-router': {
      Stack: { Screen: 'StackScreen' },
      useLocalSearchParams: () => ({ ticket: '99', accountScope: 'account-A' }),
      router: { replace: () => {} },
    },
    '@react-navigation/native': {
      useIsFocused: () => true,
      useNavigation: () => ({ isFocused: () => true, canGoBack: () => true, goBack: () => {}, addListener: () => () => {} }),
      useFocusEffect: () => {},
    },
    '@tanstack/react-query': { useQueryClient: () => ({}) },
    '../../query/pendingOrders': { usePendingOrdersQuery: () => ({ data: [order], isError: false, refetch() {} }) },
    '../../query/account': { useAccountSummary: () => ({ data: { balance: 10000, freeMargin: 9800, leverage: 100, currency: 'USD' } }) },
    '../../query/authenticatedQueryScope': { useActiveBrokerQuerySession: () => owner, invalidateSessionQueryRoots: () => {} },
    '../../state/activeBrokerSession': { captureActiveBrokerSessionOwnerStamp: () => owner, isActiveBrokerSessionOwnerStampCurrent: () => true },
    '../../query/instruments': { useInstrumentMeta: () => ({ data: { digits: 2, tickSize: 0.01, stopsLevel: 0 } }) },
    '../quotes/useExecutableQuote': { useExecutableQuote: () => ({ quote: { bid: 101, ask: 102 }, getCurrentAvailability: () => ({ allowed: true, bid: 101, ask: 102 }) }) },
    '../../utils/iosScrollPauseState': { useIosScrollPauseHandlers: () => ({}) },
    '../../utils/interactionLifecycle': { registerInteractionLifecycleHandler },
    '../../state/themeMode': { useIsDarkTheme: () => true },
    '../../api/orders/pendingOrders': {
      modifyPendingOrder: async (ticket: number, body: Record<string, unknown>) => {
        modifications.push({ ticket, body });
      },
      cancelPendingOrder: async () => {},
    },
    '../../domain/pendingOrders': pendingRules,
    './PendingOrderFields': { PendingOrderFields: 'Fields' },
    './OrderTickExecutionGraph': { LiveOrderTickExecutionGraph: 'LiveOrderTickExecutionGraph' },
    '../../ui/theme/useTheme': { useTheme: () => ({}) },
    '../../ui/theme/typography': {
      FONT_SIZE: { micro: 10, xs: 11, sm: 12, md: 13, base: 14, lg: 16, xl: 18 },
      FONT_WEIGHT: { medium: '500', semibold: '600', uiSemibold: '600', bold: '700' },
    },
    '../../ui/components/FastPressable': { FastPressable: 'Button' },
    '../../ui/components/Screen': { Screen: 'Screen' },
    '../../hooks/useInvestorReadOnlySession': { blockInvestorTradeAction: () => false, useInvestorReadOnlySession: () => false },
    '../../hooks/useAppForeground': { useAppForeground: () => true },
    '../../api/tradingErrors': { classifyTradingError: (e: Error) => ({ message: e.message }) },
    '../../utils/navigation': { safeRouterBack },
  };

  const exports: { PendingOrderScreen?: () => Element } = {};
  runInNewContext(compiled, {
    exports,
    React: react,
    require: (name: string) => modules[name],
  });

  const render = () => {
    let tree: Element;
    let guard = 0;
    do {
      assert.ok(++guard < 10);
      dirty = false;
      cursor = 0;
      tree = exports.PendingOrderScreen!();
    } while (dirty);
    return tree!;
  };

  const findSave = () => descendants(render()).find((n) => n.props.accessibilityLabel === 'Save pending order')!;
  const findFields = () => descendants(render()).find((n) => n.type === 'Fields')!.props;

  // 1. Initially unmodified -> Save disabled, type tabs & volume disabled
  assert.equal(findSave().props.disabled, true);
  const decVol = descendants(render()).find((n) => n.props.accessibilityLabel === 'Decrease Volume')!;
  const incVol = descendants(render()).find((n) => n.props.accessibilityLabel === 'Increase Volume')!;
  assert.equal(decVol.props.disabled, true);
  assert.equal(incVol.props.disabled, true);

  // 2. Invalid SL (above entry) -> Save remains disabled even though dirty
  findFields().onSl(105);
  assert.equal(findSave().props.disabled, true);

  // 3. Valid SL edit without touching expiration -> Save enabled, omits unchanged expiry/TIF
  findFields().onSl(94);
  assert.equal(findSave().props.disabled, false);
  await findSave().props.onPress();
  assert.equal(modifications.length, 1);
  assert.equal(modifications[0].body.sl, 94);
  assert.equal('expiry' in modifications[0].body, false);
  assert.equal('time_in_force' in modifications[0].body, false);
});
