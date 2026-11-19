import assert from 'node:assert/strict';
import test from 'node:test';

import type { OrderLatencySample } from '../../../../state/orderLatencyTelemetry';
import {
  JOURNAL_TIME_RANGES,
  buildJournalTsv,
  collapseRepeatedJournalRows,
  countJournalRecords,
  filterJournalRows,
  formatJournalDateTime,
  formatJournalMessage,
  formatJournalTableDateTime,
  formatLatency,
  formatVolume,
  journalRowKeys,
  localJournalRow,
  mergeJournalRows,
  mergeTerminalTradeJournalLogs,
  normalizeJournalResponse,
  resolveJournalTradeLatencyDisplay,
  scopedPlacementTerminalSamples,
  selectLastTradeLatencyMs,
  serverTerminalStatus,
  stripRestatedLatency,
  type JournalLogEntry,
} from './journalModel';
import { useSystemJournalStore } from '../../../../store/useSystemJournalStore';
import {
  formatOrderLatencyMs,
  normalizeOrderLatencySessionScope,
} from '../../../../services/orderLatencyTelemetry';

const SCOPE = 'authenticated|5001|fxtrust|https://fxtrustbrokerbackend.orrnn.com';
const NOW_MS = Date.UTC(2026, 8, 25, 12, 0, 0);
const NOW_S = Math.floor(NOW_MS / 1000);

const row = (overrides: Partial<JournalLogEntry> = {}): JournalLogEntry => ({
  code: 0,
  code_text: 'OK',
  type: 6,
  type_text: 'Trade',
  datetime: NOW_S,
  source: 'Gateway',
  message: 'Order sell XAUUSD 0.01 filled',
  ...overrides,
});

let sequence = 0;

const sample = (overrides: Partial<OrderLatencySample> = {}): OrderLatencySample => ({
  sequence: ++sequence,
  recordedAtEpochMs: NOW_MS,
  phase: 'placement_terminal',
  transport: 'rest',
  traceId: 'abcd1234',
  sessionScope: SCOPE,
  symbol: 'XAUUSD',
  side: 'buy',
  volume: 0.01,
  terminalStatus: 'filled',
  totalMs: 14.625,
  ...overrides,
});

const filterAll = (rows: JournalLogEntry[], overrides: Partial<Parameters<typeof filterJournalRows>[1]> = {}) =>
  filterJournalRows(rows, {
    timeRangeHours: 0,
    type: 0,
    mode: 2,
    search: '',
    responseMatchesRequest: true,
    nowMs: NOW_MS,
    ...overrides,
  });

// --- Formatting ------------------------------------------------------------

test('formatLatency matches the web vectors', () => {
  assert.equal(formatLatency(14.625), '14.63 ms');
  assert.equal(formatLatency(8.125), '8.13 ms');
  assert.equal(formatLatency(27.4), '27.4 ms');
  assert.equal(formatLatency(9), '9 ms');
  assert.equal(formatLatency(0), '0 ms');
  assert.equal(formatLatency(30000), '30000 ms');
  assert.equal(formatLatency(undefined), '—');
  assert.equal(formatLatency(-1), '—');
  assert.equal(formatLatency(Number.NaN), '—');
});

test('formatJournalDateTime renders seconds in local MM/DD/YY HH:mm:ss and falsy as an em dash', () => {
  assert.equal(formatJournalDateTime(0), '—');
  const local = new Date(1787754656 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  assert.equal(
    formatJournalDateTime(1787754656),
    `${pad(local.getMonth() + 1)}/${pad(local.getDate())}/${pad(local.getFullYear() % 100)} `
      + `${pad(local.getHours())}:${pad(local.getMinutes())}:${pad(local.getSeconds())}`,
  );
});

test('formatVolume drops float noise', () => {
  assert.equal(formatVolume(0.01), '0.01');
  assert.equal(formatVolume(1), '1');
  assert.equal(formatVolume(0.123456789), '0.12345679');
  assert.equal(formatVolume(undefined), '');
});

// --- Normalization (§12.23-25) ----------------------------------------------

test('normalization converts string numbers, keeps ids and unwraps the data envelope', () => {
  const result = normalizeJournalResponse({
    data: {
      count: '2',
      logs: [
        { id: 'r1', code: '0', code_text: 'OK', type: '6', type_text: 'Trade', datetime: '1787754656', source: 'Gateway', message: 'x' },
        'not-an-object',
      ],
    },
  });

  assert.equal(result.count, 2);
  assert.equal(result.logs.length, 1);
  assert.deepEqual(result.logs[0], {
    id: 'r1', code: 0, code_text: 'OK', type: 6, type_text: 'Trade', datetime: 1787754656, source: 'Gateway', message: 'x',
  });

  assert.throws(() => normalizeJournalResponse({ data: [] }), /Invalid Journal API response/);
  assert.equal(normalizeJournalResponse({ logs: [] }).count, 0);
});

test('latency_ms: missing, "", null, -1 and "Infinity" are absent; "0" is 0; correlation ids are kept', () => {
  const logs = normalizeJournalResponse({
    logs: [{}, { latency_ms: '' }, { latency_ms: null }, { latency_ms: -1 }, { latency_ms: 'Infinity' }, {
      latency_ms: '0', client_order_id: 'order-1', request_id: 7, order_ticket: '11', position_ticket: 12,
    }],
  }).logs;

  for (const log of logs.slice(0, 5)) assert.equal('latency_ms' in log, false);
  assert.equal(logs[5].latency_ms, 0);
  assert.equal(logs[5].client_order_id, 'order-1');
  assert.equal(logs[5].request_id, 7);
  assert.equal(logs[5].order_ticket, '11');
  assert.equal(logs[5].position_ticket, 12);
});

test('Gateway trade durations move from message to latency, rejections are untouched, canonical wins', () => {
  const normalize = (message: string, extra: Record<string, unknown> = {}) =>
    normalizeJournalResponse({ logs: [{ type: 6, type_text: 'Trade', source: 'Gateway', message, ...extra }] }).logs[0];

  assert.deepEqual(
    [normalize('Order buy XAUUSD 0.01 filled in 286ms')].map((l) => [l.message, l.latency_ms]),
    [['Order buy XAUUSD 0.01 filled', 286]],
  );

  const timing = normalize('Timing buy XAUUSD 0.01: prep 0ns · exec 286ms · total 286ms');
  assert.deepEqual([timing.message, timing.latency_ms], ['Timing buy XAUUSD 0.01', 286]);
  const close = normalize('Close sell BTCUSD ticket 4318 profit -0.96 in 423ms');
  assert.deepEqual([close.message, close.latency_ms], ['Close sell BTCUSD ticket 4318 profit -0.96', 423]);
  const modify = normalize('Modify BTCUSD ticket 24137 in 10ms');
  assert.deepEqual([modify.message, modify.latency_ms], ['Modify BTCUSD ticket 24137', 10]);
  const rejected = normalize('Order rejected buy BTCUSD 0.01: Quote is stale for BTCUSD in 2556ms');
  assert.equal(rejected.message, 'Order rejected buy BTCUSD 0.01: Quote is stale for BTCUSD in 2556ms');
  assert.equal(rejected.latency_ms, undefined);
  const canonical = normalize('Order sell XAUUSD 0.01 filled in 286ms', { latency_ms: 12.5 });
  assert.deepEqual([canonical.message, canonical.latency_ms], ['Order sell XAUUSD 0.01 filled', 12.5]);

  // Non-Gateway sources never parse durations.
  const terminal = normalizeJournalResponse({ logs: [{ type_text: 'Trade', source: 'Terminal', message: 'Order buy XAUUSD 0.01 filled in 286ms' }] }).logs[0];
  assert.equal(terminal.latency_ms, undefined);
});

test('a duration that only repeats the row latency is dropped from any message; other durations stay', () => {
  // TCP gateway (WriteTerminalJournalTimed): the message ends with " in <dur>"
  // and the same duration is stored as latency_ms.
  const normalize = (message: string, extra: Record<string, unknown> = {}) =>
    normalizeJournalResponse({ logs: [{ type: 6, type_text: 'Trade', source: 'Gateway', message, ...extra }] }).logs[0];

  const modify = normalize('Modify XAUUSD ticket 24137 (SL: 4000.00000, TP: 4100.00000) in 1.42ms', { latency_ms: 1.4234 });
  assert.deepEqual(
    [modify.message, modify.latency_ms],
    ['Modify XAUUSD ticket 24137 (SL: 4000.00000, TP: 4100.00000)', 1.4234],
  );

  // The gateway prints whole µs / ns below one millisecond.
  assert.equal(
    normalize('Pending buy_limit XAUUSD 0.01 @ 4000.00000 placed (#77) in 853µs', { latency_ms: 0.853712 }).message,
    'Pending buy_limit XAUUSD 0.01 @ 4000.00000 placed (#77)',
  );

  assert.equal(normalize('OCO 12 cancelled in 640ns', { latency_ms: 0.00064 }).message, 'OCO 12 cancelled');
  assert.equal(
    normalize('Pending #5 buy_limit XAUUSD 0.01 triggered -> position #7 filled @ 4000.00000 in 12.34ms', { latency_ms: 12.3449 }).message,
    'Pending #5 buy_limit XAUUSD 0.01 triggered -> position #7 filled @ 4000.00000',
  );

  // On a rejection the suffix is the request time the gateway appended.
  const rejected = normalize('Order rejected buy BTCUSD 0.01: Quote is stale for BTCUSD in 2.50ms', { latency_ms: 2.5031, code: 1 });
  assert.deepEqual(
    [rejected.message, rejected.latency_ms],
    ['Order rejected buy BTCUSD 0.01: Quote is stale for BTCUSD', 2.5031],
  );

  // A duration that is not the row latency is part of the text and stays.
  assert.equal(
    normalize('Order rejected buy BTCUSD 0.01: Quote is stale for BTCUSD in 2556ms', { latency_ms: 3.1, code: 1 }).message,
    'Order rejected buy BTCUSD 0.01: Quote is stale for BTCUSD in 2556ms',
  );

  assert.equal(
    normalize('Pending order 9 modified in 1.42ms', { latency_ms: 1.44 }).message,
    'Pending order 9 modified in 1.42ms',
  );

  // Engine rows have no suffix, only the field.
  const fill = normalize('Order buy XAUUSD 0.01 filled @ 4048.89000 (#5201234)', { latency_ms: 0.384 });
  assert.deepEqual([fill.message, fill.latency_ms], ['Order buy XAUUSD 0.01 filled @ 4048.89000 (#5201234)', 0.384]);

  // Without a latency field (non-TCP gateway) only the known shapes are parsed.
  assert.equal(stripRestatedLatency('Pending order 9 modified in 1.42ms', undefined), 'Pending order 9 modified in 1.42ms');
  assert.equal(stripRestatedLatency('in 5ms', 5), 'in 5ms');
});

test('the gateway status "succeeded" is a completed order, so its row replaces the local one', () => {
  // Order commands end as filled, succeeded, rejected or expired.
  assert.equal(serverTerminalStatus(row({ message: 'Order buy XAUUSD 0.01 succeeded' })), 'filled');
  assert.equal(serverTerminalStatus(row({ message: 'Order buy XAUUSD 0.01 filled @ 4048.89000 (#5201234)' })), 'filled');
  assert.equal(serverTerminalStatus(row({ message: 'Order rejected buy XAUUSD 0.01: Not enough money', code: 1, code_text: 'ERROR' })), 'rejected');
  assert.equal(serverTerminalStatus(row({ message: 'Pending order #7 buy_limit XAUUSD 0.01 expired' })), 'expired');
  assert.equal(serverTerminalStatus(row({ type: 4, type_text: 'History', message: 'Position history loaded' })), null);

  const merged = mergeTerminalTradeJournalLogs(
    [row({ message: 'Order buy XAUUSD 0.01 succeeded', latency_ms: 1.42 })],
    [sample({ clientOrderId: 'ord-1', totalMs: 300 })],
    SCOPE,
  );

  assert.equal(merged.length, 1, 'no duplicate local row next to the server row');
  assert.equal(merged[0].source, 'Gateway');
  assert.equal(merged[0].latency_ms, 1.42);

  // A non-order command that succeeded never claims an order sample.
  const unrelated = mergeTerminalTradeJournalLogs(
    [row({ message: 'Order modify_position #24137 succeeded', latency_ms: 0.9 })],
    [sample({ clientOrderId: 'ord-2', totalMs: 300 })],
    SCOPE,
  );

  assert.deepEqual(unrelated.map((log) => log.source).sort(), ['Gateway', 'Terminal']);
});

// --- Filters and copy (§12.10, 11, 13, 16) ---------------------------------

test('time chips include the expected rows, rolling from now', () => {
  const agesMinutes = [30, 90, 150, 300, 600, 1200, 2880, 11520, 57600];
  const rows = agesMinutes.map((minutes, index) =>
    row({ id: `r${index}`, datetime: NOW_S - minutes * 60, message: `Journal row ${index}` }));
  const counts = JOURNAL_TIME_RANGES.map((range) => filterAll(rows, { timeRangeHours: range.hours }).length);
  assert.deepEqual(counts, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(buildJournalTsv(filterAll(rows, { timeRangeHours: 1 })).split('\n').length, 2);
});

test('type + time + search combine; type/errors filters wait for the matching response', () => {
  const rows = [
    row({ id: 'a', message: 'needle trade', type: 6 }),
    row({ id: 'b', message: 'needle system', type: 2, type_text: 'System' }),
    row({ id: 'c', message: 'needle old', datetime: NOW_S - 48 * 3600 }),
    row({ id: 'd', message: 'failed', code: 1, code_text: 'ERROR' }),
  ];

  assert.deepEqual(filterAll(rows, { type: 6, timeRangeHours: 24, search: 'needle' }).map((r) => r.id), ['a']);

  // While the Type request is in flight, previous rows stay unfiltered by type.
  assert.equal(filterAll(rows, { type: 6, responseMatchesRequest: false }).length, 4);
  assert.deepEqual(filterAll(rows, { mode: 1 }).map((r) => r.id), ['d']);

  // Search matches source too, case-insensitively.
  assert.equal(filterAll(rows, { search: 'GATEWAY' }).length, 4);
});

test('TSV copy: header, stored Type, sanitized cells, 2-decimal latency, no trailing newline', () => {
  const rows = [
    row({ id: '1', latency_ms: 8.125 }),
    row({ id: '2', latency_ms: 17.4 }),
    row({ id: '3', message: 'Order filled\twithout\ntiming' }),
  ];

  const tsv = buildJournalTsv(rows);
  const lines = tsv.split('\n');
  assert.equal(lines[0], 'Time\tCode\tType\tSource\tLatency\tMessage');
  assert.match(tsv, /Gateway\t8\.13 ms\tOrder sell XAUUSD 0\.01 filled/);
  assert.match(lines[2], /\t17\.4 ms\t/);
  assert.match(lines[3], /\tTrade\tGateway\t—\tOrder filled without timing$/);
  assert.equal(tsv.endsWith('\n'), false);
});

test('row keys stay unique for same-second identical rows without ids', () => {
  const keys = journalRowKeys([
    row({ client_order_id: 'o1' }),
    row({ client_order_id: 'o1' }),
    row(),
    row(),
  ]);

  assert.equal(new Set(keys).size, 4);
});

// --- Local rows, merge and readout (§12.17-22) ----------------------------

test('local rows: executed / failed / rejected messages and codes', () => {
  assert.equal(localJournalRow(sample()).message, 'Order executed buy XAUUSD 0.01');
  const failed = localJournalRow(sample({
    terminalStatus: 'failed', side: 'sell', volume: 0.02, errorCode: 'HTTP_503', errorMessage: 'Gateway unavailable', totalMs: 27.4,
  }));

  assert.equal(failed.message, 'Order failed sell XAUUSD 0.02: HTTP_503: Gateway unavailable');
  assert.equal(failed.code_text, 'HTTP_503');
  assert.equal(formatLatency(failed.latency_ms), '27.4 ms');
  const rejected = localJournalRow(sample({ terminalStatus: 'rejected', errorMessage: 'Quote is stale' }));
  assert.equal(rejected.message, 'Order rejected buy XAUUSD 0.01: Quote is stale');
  assert.equal(rejected.code_text, 'REJECTED');
  assert.equal(rejected.source, 'Terminal');
  assert.equal(rejected.datetime, NOW_S);
});

test('scoped samples: latest per client_order_id, other scopes and non-terminal phases dropped', () => {
  const samples = [
    sample({ clientOrderId: 'o1', terminalStatus: 'failed', totalMs: 30 }),
    sample({ clientOrderId: 'o1', terminalStatus: 'filled', totalMs: 42 }),
    sample({ clientOrderId: 'o2', sessionScope: 'other' }),
    sample({ clientOrderId: 'o3', phase: 'order_accepted' }),
  ];

  const scoped = scopedPlacementTerminalSamples(samples, SCOPE);
  assert.equal(scoped.length, 1);
  const merged = mergeJournalRows([], scoped);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].message, 'Order executed buy XAUUSD 0.01');
  assert.equal(merged[0].latency_ms, 42);
});

test('merge enriches a matching server row when statuses agree', () => {
  const server = [row({ client_order_id: 'o1', message: 'Order rejected buy XAUUSD 0.01: Quote is stale', code: 1, code_text: 'ERROR' })];
  const merged = mergeJournalRows(server, [sample({ clientOrderId: 'o1', terminalStatus: 'rejected', totalMs: 31.25 })]);
  assert.equal(merged.length, 1);
  assert.equal(formatLatency(merged[0].latency_ms), '31.25 ms');
});

test('merge keeps the server row unchanged when statuses contradict', () => {
  const server = [row({ client_order_id: 'o1', message: 'Order buy XAUUSD 0.01 filled' })];
  const merged = mergeJournalRows(server, [sample({ clientOrderId: 'o1', terminalStatus: 'failed', errorMessage: 'boom' })]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].latency_ms, undefined);
  assert.equal(merged[0].message, 'Order buy XAUUSD 0.01 filled');
});

test('merge never matches without an exact client_order_id; ties keep local rows first', () => {
  const server = [row({ message: 'Order buy XAUUSD 0.01 filled' })];
  const merged = mergeJournalRows(server, [sample({ clientOrderId: 'o9' })]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].source, 'Terminal');
});

test('last trade latency readout follows the candidate rules', () => {
  assert.equal(selectLastTradeLatencyMs([], SCOPE), undefined);
  const samples = [
    sample({ totalMs: 14.625 }),
    sample({ phase: 'order_filled', transport: 'websocket', terminalRttMs: 6.789, totalMs: 9 }),
    sample({ phase: 'order_accepted', totalMs: 1 }),
    sample({ sessionScope: 'other', totalMs: 2 }),
  ];

  assert.equal(selectLastTradeLatencyMs(samples, SCOPE), 9);
  assert.equal(selectLastTradeLatencyMs([...samples, sample({ phase: 'rest_completed', totalMs: 15 })], SCOPE), 15);
  assert.equal(
    selectLastTradeLatencyMs([sample({ phase: 'rest_failed', totalMs: undefined, restRttMs: 4 })], SCOPE),
    4,
  );

  assert.equal(selectLastTradeLatencyMs([sample({ totalMs: undefined })], SCOPE), undefined);
});

test('mergeTerminalTradeJournalLogs supports Pass 2 15s heuristic match and unit conversions', () => {
  const server = [
    row({
      datetime: NOW_S + 2,
      message: 'Order buy XAUUSD 0.01 filled',
      latency_ms: undefined,
    }),
  ];

  const merged = mergeTerminalTradeJournalLogs(
    server,
    [sample({ clientOrderId: 'local-only-id', symbol: 'XAUUSD', side: 'buy', volume: 0.01, totalMs: 18.45 })],
    SCOPE,
  );

  assert.equal(merged.length, 1);
  assert.equal(formatOrderLatencyMs(merged[0].latency_ms), '18.45 ms');

  const usNormalized = normalizeJournalResponse({
    logs: [{ type: 6, type_text: 'Trade', source: 'Gateway', message: 'Order buy EURUSD 0.1 filled in 1500us' }],
  }).logs[0];

  assert.equal(usNormalized.latency_ms, 1.5);
  assert.equal(
    normalizeOrderLatencySessionScope({ brokerId: 'FXTrust', serverUrl: 'https://fxtrustbrokerbackend.orrnn.com/api/v2', accountId: 5001 }),
    SCOPE,
  );
});

test('useSystemJournalStore deduplicates rapid identical messages within 1 second', () => {
  useSystemJournalStore.getState().clearEntries();
  useSystemJournalStore.getState().addEntry('info', 'Login as account 200025');
  useSystemJournalStore.getState().addEntry('info', 'Login as account 200025');
  assert.equal(useSystemJournalStore.getState().entries.length, 1);
});

test('formatJournalTableDateTime renders YYYY.MM.DD HH:mm:ss.SSS and resolveJournalTradeLatencyDisplay falls back to server trade latency', () => {
  const epochMs = 1794045289853;
  const local = new Date(epochMs);
  const pad2 = (v: number) => String(v).padStart(2, '0');
  const pad3 = (v: number) => String(v).padStart(3, '0');
  const expected = `${local.getFullYear()}.${pad2(local.getMonth() + 1)}.${pad2(local.getDate())} `
    + `${pad2(local.getHours())}:${pad2(local.getMinutes())}:${pad2(local.getSeconds())}.${pad3(local.getMilliseconds())}`;
  assert.equal(formatJournalTableDateTime({ datetime: Math.floor(epochMs / 1000), datetime_ms: epochMs }), expected);
  assert.equal(formatJournalTableDateTime({ datetime: 0 }), '—');

  const serverFallback = resolveJournalTradeLatencyDisplay(
    [],
    [row({ latency_ms: 2.63, type: 6, type_text: 'Trade', message: 'Order buy BTCUSD 0.01 filled' })],
    SCOPE,
  );

  assert.equal(serverFallback.text, '2.63 ms');
  assert.equal(serverFallback.latencyMs, 2.63);
});

// --- Repeated rows -----------------------------------------------------------

// The gateway journals one of these for every closed-position history request.
const historyLoaded = (id: number, datetimeMs: number): JournalLogEntry => row({
  id,
  type: 4,
  type_text: 'History',
  source: 'History',
  message: 'Position history loaded',
  datetime: Math.floor(datetimeMs / 1000),
  datetime_ms: datetimeMs,
});

test('a burst of one repeated line folds into a single row with its count and first time', () => {
  const fill = row({
    id: 86867,
    datetime_ms: NOW_MS + 233,
    latency_ms: 0.384,
    message: 'Order buy XAUUSD 0.01 filled @ 4048.89000 (#5201234)',
  });

  // 41 history rows land above the fill within 23 s, newest first.
  const burst = Array.from({ length: 41 }, (_, index) => historyLoaded(86908 - index, NOW_MS + 23_000 - index * 500));
  const earlier = historyLoaded(86860, NOW_MS - 5_000);

  const table = collapseRepeatedJournalRows([...burst, fill, earlier]);

  assert.equal(table.length, 3);
  assert.equal(table[0].id, 86908, 'the kept row is the newest of the run');
  assert.equal(table[0].datetime_ms, NOW_MS + 23_000);
  assert.equal(table[0].repeat_count, 41);
  assert.equal(table[0].repeat_since_ms, NOW_MS + 23_000 - 40 * 500);
  assert.equal(formatJournalMessage(table[0]), 'Position history loaded (×41)');

  // The trade row is untouched and is now the second row instead of the 42nd.
  assert.equal(table[1], fill);
  assert.equal(formatLatency(table[1].latency_ms), '0.38 ms');

  // A single occurrence is not marked as repeated.
  assert.equal(table[2], earlier);
  assert.equal(formatJournalMessage(table[2]), 'Position history loaded');
  assert.equal(countJournalRecords(table), 43);
  assert.equal(new Set(journalRowKeys(table)).size, 3);
});

test('rows with a latency or an order identity, or that differ in any column, never fold', () => {
  const api = (id: number, latencyMs: number) => row({
    id, type: 7, type_text: 'API', message: 'POST calculate/margin ok', latency_ms: latencyMs,
  });

  const distinct = [
    api(1, 10.33),
    api(2, 20.25),
    row({ id: 3, message: 'Order accepted', client_order_id: 'o1' }),
    row({ id: 4, message: 'Order accepted', client_order_id: 'o2' }),
    row({ id: 5, message: 'Order accepted', request_id: 7 }),
    row({ id: 6, message: 'Order accepted', order_ticket: 11 }),
    row({ id: 7, message: 'Order accepted', position_ticket: 12 }),
    row({ id: 8, type: 3, type_text: 'Network', source: 'Network', message: 'Trading socket connected' }),
    row({ id: 9, type: 3, type_text: 'Network', source: 'Network', message: 'Trading socket disconnected' }),
    row({ id: 10, type: 3, type_text: 'Network', source: 'Network', message: 'Trading socket disconnected', code: 1006, code_text: 'ABNORMAL' }),
    row({ id: 11, type: 3, type_text: 'Network', source: 'Terminal', message: 'Trading socket disconnected', code: 1006, code_text: 'ABNORMAL' }),
  ];

  assert.deepEqual(collapseRepeatedJournalRows(distinct), distinct);
  assert.equal(countJournalRecords(distinct), distinct.length);

  // Identical neighbours fold, a different row between them keeps two runs.
  const socket = (id: number) => row({
    id, type: 3, type_text: 'Network', source: 'Network', message: 'Trading socket disconnected', datetime: NOW_S - id,
  });

  const runs = collapseRepeatedJournalRows([socket(1), socket(2), api(3, 5), socket(4), socket(5), socket(6)]);
  assert.deepEqual(runs.map((log) => [log.id, log.repeat_count]), [[1, 2], [3, undefined], [4, 3]]);

  // Second-precision rows still report when the run started.
  assert.equal(runs[2].repeat_since_ms, (NOW_S - 6) * 1000);

  // Folding an already folded list changes nothing.
  assert.deepEqual(collapseRepeatedJournalRows(runs), runs);
  assert.deepEqual(collapseRepeatedJournalRows([]), []);
});

test('the copied TSV carries the repeat count once instead of every duplicate line', () => {
  const table = collapseRepeatedJournalRows([
    historyLoaded(3, NOW_MS + 2_000),
    historyLoaded(2, NOW_MS + 1_000),
    row({ id: 1, latency_ms: 0.384 }),
  ]);

  const lines = buildJournalTsv(table).split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /\tHistory\tHistory\t—\tPosition history loaded \(×2\)$/);
  assert.match(lines[2], /\tTrade\tGateway\t0\.38 ms\tOrder sell XAUUSD 0\.01 filled$/);
});

test('a fresh trade keeps its latency on screen when history reloads are journaled after it', () => {
  // The shape the gateway really returns: canonical latency_ms on the Trade
  // row, no client_order_id, and one "Position history loaded" row per request.
  const response = {
    count: 44,
    logs: [
      ...Array.from({ length: 41 }, (_, index) => ({
        id: 86908 - index,
        code: 0,
        code_text: 'OK',
        type: 4,
        type_text: 'History',
        datetime: Math.floor((NOW_MS + 23_000 - index * 500) / 1000),
        datetime_ms: NOW_MS + 23_000 - index * 500,
        source: 'History',
        message: 'Position history loaded',
      })),
      {
        id: 86867,
        code: 0,
        code_text: 'OK',
        type: 6,
        type_text: 'Trade',
        datetime: NOW_S,
        datetime_ms: NOW_MS + 233,
        source: 'Gateway',
        message: 'Order buy XAUUSD 0.01 filled @ 4048.89000 (#5201234)',
        latency_ms: 0.384,
      },
      {
        id: 86859,
        code: 0,
        code_text: 'OK',
        type: 7,
        type_text: 'API',
        datetime: NOW_S - 2,
        datetime_ms: NOW_MS - 1_731,
        source: 'Gateway',
        message: 'POST calculate/margin ok',
        latency_ms: 10.330572,
      },
      {
        id: 86777,
        code: 0,
        code_text: 'OK',
        type: 3,
        type_text: 'Network',
        datetime: NOW_S - 600,
        datetime_ms: NOW_MS - 600_000,
        source: 'Network',
        message: 'Trading socket (Gateway /ws/v2) connected',
      },
    ],
  };

  // The phone's own tap-to-fill sample for that order.
  const placed = sample({ clientOrderId: 'ord-a08de85e', totalMs: 419.888, recordedAtEpochMs: NOW_MS + 1_500 });

  const merged = mergeTerminalTradeJournalLogs(normalizeJournalResponse(response).logs, [placed], SCOPE);
  const table = collapseRepeatedJournalRows(filterAll(merged));

  // Before the fold the fill sat under 41 dash-latency History rows.
  assert.equal(merged.findIndex((log) => log.id === 86867), 41);
  assert.deepEqual(
    table.map((log) => [log.type_text, log.source, formatLatency(log.latency_ms), formatJournalMessage(log)]),
    [
      ['History', 'History', '—', 'Position history loaded (×41)'],
      ['Trade', 'Gateway', '0.38 ms', 'Order buy XAUUSD 0.01 filled @ 4048.89000 (#5201234)'],
      ['API', 'Gateway', '10.33 ms', 'POST calculate/margin ok'],
      ['Network', 'Network', '—', 'Trading socket (Gateway /ws/v2) connected'],
    ],
  );

  // The server row is authoritative: no duplicate local row, server latency kept.
  assert.equal(table.some((log) => log.source === 'Terminal'), false);
  assert.equal(countJournalRecords(table), 44);

  // The readout still reports the phone's own tap-to-fill time when backendLatencyMs is absent.
  assert.equal(resolveJournalTradeLatencyDisplay([placed], merged, SCOPE).text, '419.89 ms');

  // When backend execution latency is present (`backendLatencyMs` from 0x39.execMicros or header),
  // both `Last trade latency` and local rows report the backend duration without capping/hardcoding.
  const backendTimed = sample({
    clientOrderId: 'ord-backend-timing',
    backendLatencyMs: 0.793,
    totalMs: 669.76,
    recordedAtEpochMs: NOW_MS + 2_000,
  });

  const mergedBackend = mergeTerminalTradeJournalLogs([], [backendTimed], SCOPE);
  assert.equal(mergedBackend[0].latency_ms, 0.793);
  assert.equal(resolveJournalTradeLatencyDisplay([backendTimed], mergedBackend, SCOPE).text, '0.79 ms');
});
