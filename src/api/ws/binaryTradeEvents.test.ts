import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BINARY_TRADE_EVENT_KIND_ACCOUNT,
  BINARY_TRADE_EVENT_KIND_DEALING,
  BINARY_TRADE_EVENT_KIND_DEALS,
  BINARY_TRADE_EVENT_KIND_METRICS,
  BINARY_TRADE_EVENT_KIND_ORDERS,
  BINARY_TRADE_EVENT_KIND_POSITIONS,
  BINARY_TRADE_EVENT_KIND_STATE,
  BINARY_TRADE_EVENT_KIND_WORKSPACE_SYNC,
  FRAME_BINARY_TRADE_EVENT,
  channelPrefixForEventKind,
  createBinaryStreamAccumulator,
  parseBinaryStreamTradeEvents,
  toRealtimeSocketPayloadFromBinaryTradeEvent,
  type DecodedBinaryTradeEvent,
} from './binaryTradeEvents';

const makeEvent = (overrides: Partial<DecodedBinaryTradeEvent>): DecodedBinaryTradeEvent => ({
  eventKind: BINARY_TRADE_EVENT_KIND_POSITIONS,
  accountLogin: 200025,
  timestampMs: 1_760_000_000_000,
  channel: '',
  payload: { ok: true },
  rawText: '{}',
  ...overrides,
});

test('channelPrefixForEventKind maps known event kinds 1..6 and 8 while returning null for dealing (7) and unknown kinds', () => {
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_POSITIONS), 'positions');
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_ORDERS), 'orders');
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_ACCOUNT), 'account');
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_METRICS), 'metrics');
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_DEALS), 'deals');
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_STATE), 'state');
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_DEALING), null);
  assert.equal(channelPrefixForEventKind(BINARY_TRADE_EVENT_KIND_WORKSPACE_SYNC), 'workspace_sync');

  assert.equal(channelPrefixForEventKind(0), null);
  assert.equal(channelPrefixForEventKind(9), null);
  assert.equal(channelPrefixForEventKind(99), null);
  assert.equal(channelPrefixForEventKind(-1), null);
  assert.equal(channelPrefixForEventKind(Number.NaN), null);
});

test('eventKind = 8 emits workspace_sync.<login> socket payload cleanly', () => {
  const objectPayloadResult = toRealtimeSocketPayloadFromBinaryTradeEvent(
    makeEvent({
      eventKind: 8,
      accountLogin: 200025,
      channel: '',
      payload: { revision: 3, symbol: 'EURUSD', layoutId: 'main' },
    }),
  );

  assert.deepEqual(objectPayloadResult, {
    channel: 'workspace_sync.200025',
    account_login: 200025,
    data: { revision: 3, symbol: 'EURUSD', layoutId: 'main' },
  });

  const arrayPayloadResult = toRealtimeSocketPayloadFromBinaryTradeEvent(
    makeEvent({
      eventKind: 8,
      accountLogin: 200025,
      channel: '',
      payload: [{ id: 'draw-1' }],
    }),
  );

  assert.deepEqual(arrayPayloadResult, {
    channel: 'workspace_sync.200025',
    account_login: 200025,
    data: [{ id: 'draw-1' }],
  });

  const explicitChannelResult = toRealtimeSocketPayloadFromBinaryTradeEvent(
    makeEvent({
      eventKind: 8,
      accountLogin: 200025,
      channel: 'workspace_sync.200025',
      payload: { synced: true },
    }),
  );

  assert.deepEqual(explicitChannelResult, {
    channel: 'workspace_sync.200025',
    account_login: 200025,
    data: { synced: true },
  });

  const rtxWorkspaceChannelResult = toRealtimeSocketPayloadFromBinaryTradeEvent(
    makeEvent({
      eventKind: 8,
      accountLogin: 200025,
      channel: 'rtx5.workspace.demo.200025',
      payload: { kind: 'workspace_invalidation', rev: 9 },
    }),
  );

  assert.deepEqual(rtxWorkspaceChannelResult, {
    channel: 'rtx5.workspace.demo.200025',
    account_login: 200025,
    data: { kind: 'workspace_invalidation', rev: 9 },
  });

  // Even if an EventKind = 8 payload attempts to specify a non-workspace channel (like positions.*),
  // it stays confined to workspace_sync and cannot pollute positions.
  const spoofAttemptResult = toRealtimeSocketPayloadFromBinaryTradeEvent(
    makeEvent({
      eventKind: 8,
      accountLogin: 200025,
      channel: 'positions.200025',
      payload: { channel: 'positions.200025', kind: 'workspace_delta' },
    }),
  );

  assert.deepEqual(spoofAttemptResult, {
    channel: 'workspace_sync.200025',
    account_login: 200025,
    data: { channel: 'positions.200025', kind: 'workspace_delta' },
  });
});

test('raw 0x3A binary frames decode EventKind 8 while ignoring EventKind 7 and unknown > 8', () => {
  const encodeTradeFrame = (eventKind: number, login: number, channel: string, jsonObj: unknown): Uint8Array => {
    const enc = new TextEncoder();
    const ch = enc.encode(channel);
    const data = enc.encode(JSON.stringify(jsonObj));
    const payload = new Uint8Array(22 + ch.byteLength + data.byteLength);
    const pv = new DataView(payload.buffer);
    payload[0] = 1;
    payload[1] = eventKind;
    pv.setBigInt64(2, BigInt(login), true);
    pv.setBigInt64(10, BigInt(1_760_000_000_000), true);
    pv.setUint16(18, ch.byteLength, true);
    payload.set(ch, 20);
    pv.setUint16(20 + ch.byteLength, data.byteLength, true);
    payload.set(data, 22 + ch.byteLength);

    const frame = new Uint8Array(4 + payload.byteLength);
    const fv = new DataView(frame.buffer);
    frame[0] = FRAME_BINARY_TRADE_EVENT;
    frame[1] = 0;
    fv.setUint16(2, payload.byteLength, true);
    frame.set(payload, 4);
    return frame;
  };

  const frame7 = encodeTradeFrame(7, 200025, 'dealing.200025', { ticket: 1 });
  const frame8 = encodeTradeFrame(8, 200025, '', { kind: 'workspace_invalidation', rev: 42 });
  const frame9 = encodeTradeFrame(9, 200025, 'positions.200025', { ticket: 2 });

  const wire = new Uint8Array(frame7.byteLength + frame8.byteLength + frame9.byteLength);
  wire.set(frame7, 0);
  wire.set(frame8, frame7.byteLength);
  wire.set(frame9, frame7.byteLength + frame8.byteLength);

  const accum = createBinaryStreamAccumulator();
  const decoded = parseBinaryStreamTradeEvents(wire, accum);
  assert.equal(decoded.length, 3);

  const normalized = decoded
    .map((evt) => toRealtimeSocketPayloadFromBinaryTradeEvent(evt))
    .filter((item): item is Record<string, unknown> => item !== null);
  assert.deepEqual(normalized, [
    {
      channel: 'workspace_sync.200025',
      account_login: 200025,
      data: { kind: 'workspace_invalidation', rev: 42 },
    },
  ]);
});

test('eventKind = 7 (Dealing) returns null and never pollutes positions channel', () => {
  assert.equal(
    toRealtimeSocketPayloadFromBinaryTradeEvent(
      makeEvent({
        eventKind: 7,
        accountLogin: 200025,
        channel: '',
        payload: { requestId: 'deal-req-1', status: 'pending' },
      }),
    ),
    null,
  );

  assert.equal(
    toRealtimeSocketPayloadFromBinaryTradeEvent(
      makeEvent({
        eventKind: 7,
        accountLogin: 200025,
        channel: 'dealing.200025',
        payload: { requestId: 'deal-req-2' },
      }),
    ),
    null,
  );

  assert.equal(
    toRealtimeSocketPayloadFromBinaryTradeEvent(
      makeEvent({
        eventKind: 7,
        accountLogin: 200025,
        channel: 'positions.200025',
        payload: { channel: 'positions.200025', positionId: 'pos-99' },
      }),
    ),
    null,
  );
});

test('unknown eventKind (e.g. 99) returns null and never falls back to positions', () => {
  assert.equal(
    toRealtimeSocketPayloadFromBinaryTradeEvent(
      makeEvent({
        eventKind: 99,
        accountLogin: 200025,
        channel: '',
        payload: { unknown: true },
      }),
    ),
    null,
  );

  assert.equal(
    toRealtimeSocketPayloadFromBinaryTradeEvent(
      makeEvent({
        eventKind: 99,
        accountLogin: 200025,
        channel: 'positions.200025',
        payload: { channel: 'positions.200025', id: 'spoof' },
      }),
    ),
    null,
  );

  assert.equal(
    toRealtimeSocketPayloadFromBinaryTradeEvent(
      makeEvent({
        eventKind: 10,
        accountLogin: 200025,
        payload: [1, 2, 3],
      }),
    ),
    null,
  );
});

test('existing event kinds 1..6 continue routing to their expected channels', () => {
  const expectations: Array<[number, string]> = [
    [1, 'positions.200025'],
    [2, 'orders.200025'],
    [3, 'account.200025'],
    [4, 'metrics.200025'],
    [5, 'deals.200025'],
    [6, 'state.200025'],
  ];

  for (const [kind, expectedChannel] of expectations) {
    const result = toRealtimeSocketPayloadFromBinaryTradeEvent(
      makeEvent({
        eventKind: kind,
        accountLogin: 200025,
        channel: '',
        payload: { kind },
      }),
    );
    assert.deepEqual(result, {
      channel: expectedChannel,
      account_login: 200025,
      data: { kind },
    });
  }
});
