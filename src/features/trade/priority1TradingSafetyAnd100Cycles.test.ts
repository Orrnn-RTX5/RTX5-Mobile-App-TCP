import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  claimCloseTickets,
  hasInFlightCloseTickets,
  isPendingCloseError,
  releaseCloseTickets,
  resolveBulkCloseFeedback,
  runBulkClose,
} from './bulkClose';
import {
  normalizeModifyPositionRequest,
  parseModifyPositionAck,
} from '../../api/positions/modifyPositionWire';
import {
  positionControlKey,
  validatePositionLevelIntent,
} from '../chart/chartPositionControls';
import { validatePositionLevelChange } from './positionLevelValidation';
import { buildChartMarketOrderPayload } from '../chart/chartTradeActions';
import {
  readRawAccountGroup,
  resolveAccountEnvironment,
} from '../../domain/accountType';
import {
  resolveLivePositionPnl,
} from './livePositionMetrics';

test('GuestFlowHost and guestAuthentication preserve backend environment metadata without forcing Demo or Real', () => {
  const guestAuthSrc = readFileSync(resolve(process.cwd(), 'src/api/guestAuthentication.ts'), 'utf8');
  const guestHostSrc = readFileSync(resolve(process.cwd(), 'src/features/auth/GuestFlowHost.tsx'), 'utf8');
  const brokerDetailSrc = readFileSync(resolve(process.cwd(), 'src/features/settings/BrokerDetailScreen.tsx'), 'utf8');
  const brokerShellSrc = readFileSync(resolve(process.cwd(), 'src/features/settings/BrokerDetailLaunchShell.tsx'), 'utf8');

  assert.match(guestAuthSrc, /'is_demo'/);
  assert.match(guestAuthSrc, /'account_type'/);
  assert.match(guestAuthSrc, /'account_group'/);
  assert.match(guestAuthSrc, /resolveAccountEnvironment\(metadata,\s*true\)/);
  assert.match(guestAuthSrc, /readRawAccountGroup\(metadata\)/);
  assert.match(guestHostSrc, /const sessionRawGroup = session\.rawGroup;/);
  assert.match(guestHostSrc, /session\.accountType && session\.accountType !== 'unknown'/);
  assert.match(brokerDetailSrc, /resolveSettingsAccountEnvironment\([\s\S]*=== 'real'/);
  assert.match(brokerShellSrc, /resolveSettingsAccountEnvironment\([\s\S]*=== 'real'/);

  // Verify domain resolver never forces Demo on missing/unrecognized evidence.
  assert.equal(resolveAccountEnvironment({ Group: 'Orrnn\\Demo\\Standard' }), 'demo');
  assert.equal(resolveAccountEnvironment({ Group: 'Orrnn\\Live\\Standard' }), 'real');
  assert.equal(resolveAccountEnvironment({ account_type: 'standard' }), 'unknown');
  assert.equal(readRawAccountGroup({ Group: 'Orrnn\\Demo\\Standard' }), 'Orrnn\\Demo\\Standard');
});

test('SL/TP modify wire parser accepts IEEE-754 float-epsilon echoes while rejecting mismatched prices and 0-as-clear', () => {
  const slOnly = normalizeModifyPositionRequest({ price_sl: 1.095 });
  assert.deepEqual(slOnly, { price_sl: 1.095 });

  // Float rounding noise from gateway JSON serialization within 1e-9 is accepted.
  const ack = parseModifyPositionAck(
    {
      ticket: 5001,
      symbol: 'EURUSD',
      status: 'modified',
      time: 1750000000,
      sl: 1.0950000000000002,
      price_sl: 1.095,
    },
    { ticket: 5001, symbol: 'EURUSD', request: slOnly },
  );
  assert.equal(ack.sl, 1.095);

  // Genuine mismatch outside 1e-9 is still rejected as ambiguous.
  assert.throws(() =>
    parseModifyPositionAck(
      {
        ticket: 5001,
        symbol: 'EURUSD',
        status: 'modified',
        time: 1750000000,
        sl: 1.0951,
      },
      { ticket: 5001, symbol: 'EURUSD', request: slOnly },
    ),
  );

  // Clear still strictly rejects numeric 0 echo (must be null or absent).
  assert.throws(() =>
    parseModifyPositionAck(
      {
        ticket: 5001,
        symbol: 'EURUSD',
        status: 'modified',
        time: 1750000000,
        sl: 0,
      },
      { ticket: 5001, symbol: 'EURUSD', request: { price_sl: 0 } },
    ),
  );
});

test('Chart SL/TP drag cancel intent succeeds without price > 0 and chart close uses risk-reducing quote rule', () => {
  const scope = {
    sessionScope: 'sess-1',
    chartGeneration: 3,
    dataContextSig: 'EURUSD|H1',
    symbol: 'EURUSD',
  };
  const positions = [
    {
      id: '5001',
      symbol: 'EURUSD',
      side: 'buy' as const,
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 10,
      swap: 0,
      openTime: '2026-08-01T10:00:00.000Z',
    },
  ];
  const cancelIntent = validatePositionLevelIntent(
    {
      type: 'CHART_TRADE_LINE_DRAG',
      phase: 'cancel',
      sessionScope: scope.sessionScope,
      chartGeneration: scope.chartGeneration,
      dataContextSig: scope.dataContextSig,
      symbol: 'EURUSD',
      positionId: '5001',
      positionKey: positionControlKey(scope.sessionScope, '5001', 'EURUSD'),
      requestId: 1,
      levelRole: 'sl',
      dragKey: 'position-stop:sl:5001',
      price: 0,
    },
    scope,
    positions,
  );
  assert.ok(cancelIntent, 'Cancel drag intent must be accepted even with price 0');
  assert.equal(cancelIntent.phase, 'cancel');

  const controlsSrc = readFileSync(resolve(process.cwd(), 'src/features/chart/useChartPositionControls.ts'), 'utf8');
  assert.match(controlsSrc, /resolveClosePositionQuoteAvailability/);
  assert.match(controlsSrc, /phase === 'pending' \|\| .*phase === 'reconciling'/);

  const chartSrc = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');
  assert.match(chartSrc, /slChanged \? \{ price_sl:/);
  assert.match(chartSrc, /tpChanged \? \{ price_tp:/);
});

test('Cross-screen close lock blocks duplicate ticket submissions and BulkClose tracks confirmed/pending/rejected/skipped counts', async () => {
  const acct = 'orrnn:200034';
  assert.equal(hasInFlightCloseTickets(), false);
  const claimed = claimCloseTickets(acct, ['7001', '7002']);
  assert.deepEqual(claimed, ['7001', '7002']);
  assert.equal(hasInFlightCloseTickets(), true);
  // Second concurrent caller gets only unclaimed tickets.
  const secondClaim = claimCloseTickets(acct, ['7001', '7003']);
  assert.deepEqual(secondClaim, ['7003']);
  releaseCloseTickets(acct, ['7001', '7002', '7003']);
  assert.equal(hasInFlightCloseTickets(), false);

  // Pending-close classifier detects HTTP 202 ORDER_CONFIRMATION_PENDING, COMMAND_COMMIT_UNCERTAIN, 504, TimeoutError.
  assert.equal(isPendingCloseError({ status: 202, code: 'ORDER_CONFIRMATION_PENDING' }), true);
  assert.equal(isPendingCloseError({ code: 'COMMAND_COMMIT_UNCERTAIN' }), true);
  assert.equal(isPendingCloseError({ status: 504 }), true);
  assert.equal(isPendingCloseError(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), true);
  assert.equal(isPendingCloseError({ status: 400, code: 'INVALID_VOLUME' }), false);

  // Mixed outcome bulk close: 1 confirmed, 1 rejected, 1 pending (stops remaining 1 -> skipped).
  const summary = await runBulkClose(
    [{ id: '901' }, { id: '902' }, { id: '903' }, { id: '904' }],
    async (item) => {
      if (item.id === '901') return { profit: 12.5 };
      if (item.id === '902') throw Object.assign(new Error('Invalid volume'), { status: 400, code: 'INVALID_VOLUME' });
      if (item.id === '903') throw Object.assign(new Error('Confirmation pending'), { status: 202, code: 'ORDER_CONFIRMATION_PENDING' });
      return { profit: 1 };
    },
  );
  assert.equal(summary.confirmed, 1);
  assert.equal(summary.rejected, 1);
  assert.equal(summary.pending, 1);
  assert.equal(summary.skipped, 1);
  const feedback = resolveBulkCloseFeedback(summary);
  assert.ok(feedback);
  assert.match(feedback.message, /Confirmed: 1/);
  assert.match(feedback.message, /Pending: 1/);
  assert.match(feedback.message, /Rejected: 1/);
  assert.match(feedback.message, /Skipped: 1/);
});

test('100-cycle isolated simulated Demo trading matrix (50 Android + 50 iOS) reconciles every open, modify, partial close, bulk close, and History entry with zero duplicates or leftovers', async () => {
  type SimPos = {
    ticket: string;
    symbol: string;
    side: 'buy' | 'sell';
    volume: number;
    openPrice: number;
    sl: number;
    tp: number;
  };
  type SimHistoryRow = {
    ticket: string;
    symbol: string;
    volume: number;
    profit: number;
    platform: 'android' | 'ios';
    bucket: string;
  };

  // Simulated isolated demo broker state (verified demo group).
  assert.equal(resolveAccountEnvironment({ Group: 'Orrnn\\Demo\\Standard', is_demo: true }), 'demo');

  const acct = 'orrnn:200034';
  let nextTicket = 100001;
  let balance = 100_000;
  const openPositions = new Map<string, SimPos>();
  const history: SimHistoryRow[] = [];
  const seenClientOrderIds = new Set<string>();
  let duplicateExecutions = 0;

  const quotes: Record<string, { bid: number; ask: number; digits: number; point: number }> = {
    EURUSD: { bid: 1.1000, ask: 1.1002, digits: 5, point: 0.00001 },
    GBPUSD: { bid: 1.2700, ask: 1.2702, digits: 5, point: 0.00001 },
    USDJPY: { bid: 150.00, ask: 150.02, digits: 3, point: 0.001 },
  };

  const openDemoPosition = (
    symbol: string,
    side: 'buy' | 'sell',
    volume: number,
    sl?: number,
    tp?: number,
    clientOrderId?: string,
  ): SimPos => {
    if (clientOrderId) {
      if (seenClientOrderIds.has(clientOrderId)) {
        duplicateExecutions += 1;
        throw new Error(`Duplicate clientOrderId: ${clientOrderId}`);
      }
      seenClientOrderIds.add(clientOrderId);
    }
    const payload = buildChartMarketOrderPayload({
      accountLogin: '200034',
      symbol,
      side,
      volume,
      stopLossPrice: sl ?? null,
      takeProfitPrice: tp ?? null,
    });
    assert.equal(payload.symbol, symbol);
    assert.equal(payload.volume, volume);
    const q = quotes[symbol];
    const openPrice = side === 'buy' ? q.ask : q.bid;
    const ticket = String(nextTicket++);
    const pos: SimPos = {
      ticket,
      symbol,
      side,
      volume,
      openPrice,
      sl: sl ?? 0,
      tp: tp ?? 0,
    };
    openPositions.set(ticket, pos);
    return pos;
  };

  const modifyDemoPosition = (ticket: string, patch: { price_sl?: number; price_tp?: number }) => {
    const pos = openPositions.get(ticket);
    assert.ok(pos, `Position ${ticket} must exist before modify`);
    const q = quotes[pos.symbol];
    const req = normalizeModifyPositionRequest(patch);
    const marketPrice = pos.side === 'buy' ? q.bid : q.ask;
    const reqSl = typeof req.price_sl === 'number' ? req.price_sl : undefined;
    const reqTp = typeof req.price_tp === 'number' ? req.price_tp : undefined;
    if (reqSl !== undefined) {
      const err = validatePositionLevelChange({
        side: pos.side,
        role: 'sl',
        proposed: reqSl,
        previous: pos.sl,
        marketPrice,
        tickSize: q.point,
        point: q.point,
        stopsLevel: 10,
        freezeLevel: 0,
      });
      assert.equal(err, null, `SL validation failed for ${ticket}: ${err}`);
    }
    if (reqTp !== undefined) {
      const err = validatePositionLevelChange({
        side: pos.side,
        role: 'tp',
        proposed: reqTp,
        previous: pos.tp,
        marketPrice,
        tickSize: q.point,
        point: q.point,
        stopsLevel: 10,
        freezeLevel: 0,
      });
      assert.equal(err, null, `TP validation failed for ${ticket}: ${err}`);
    }
    if (reqSl !== undefined) pos.sl = reqSl;
    if (reqTp !== undefined) pos.tp = reqTp;
    // Simulate IEEE-754 echo round-trip and verify strict parser accepts it.
    const ack = parseModifyPositionAck(
      {
        ticket: Number(ticket),
        symbol: pos.symbol,
        status: 'modified',
        time: 1750000000,
        ...(reqSl !== undefined ? { sl: reqSl === 0 ? null : reqSl + 1e-12 } : {}),
        ...(reqTp !== undefined ? { tp: reqTp === 0 ? null : reqTp - 1e-12 } : {}),
      },
      { ticket: Number(ticket), symbol: pos.symbol, request: req },
    );
    if (reqSl !== undefined) assert.equal(ack.sl, reqSl === 0 ? null : reqSl);
    if (reqTp !== undefined) assert.equal(ack.tp, reqTp === 0 ? null : reqTp);
  };

  const closeDemoPosition = (
    platform: 'android' | 'ios',
    bucket: string,
    ticket: string,
    closeVolume?: number,
  ) => {
    const claimed = claimCloseTickets(acct, [ticket]);
    assert.deepEqual(claimed, [ticket], `Ticket ${ticket} must not already be claimed`);
    try {
      const pos = openPositions.get(ticket);
      assert.ok(pos, `Position ${ticket} must be open to close`);
      const vol = closeVolume ?? pos.volume;
      assert.ok(vol > 0 && vol <= pos.volume + 1e-9);
      const q = quotes[pos.symbol];
      const pnlInput = {
        id: pos.ticket,
        symbol: pos.symbol,
        side: pos.side,
        volume: vol,
        openPrice: pos.openPrice,
        currentPrice: pos.side === 'buy' ? q.bid : q.ask,
        pnl: 0,
        swap: 0,
        openTime: '2026-08-01T10:00:00.000Z',
      };
      const pnl = resolveLivePositionPnl(pnlInput, { bid: q.bid, ask: q.ask }, 2);
      balance = Math.round((balance + pnl) * 100) / 100;
      const remaining = Math.round((pos.volume - vol) * 100) / 100;
      history.push({ ticket, symbol: pos.symbol, volume: vol, profit: pnl, platform, bucket });
      if (remaining <= 0) {
        openPositions.delete(ticket);
      } else {
        pos.volume = remaining;
      }
      return { profit: pnl, remaining };
    } finally {
      releaseCloseTickets(acct, [ticket]);
    }
  };

  let completedCycles = 0;
  const perPlatformCounts = { android: 0, ios: 0 };

  for (const platform of ['android', 'ios'] as const) {
    // 1. Order ticket: 10 cycles (Buy & Sell with valid initial SL/TP).
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? 'buy' : 'sell';
      const sl = side === 'buy' ? 1.0950 : 1.1050;
      const tp = side === 'buy' ? 1.1050 : 1.0950;
      const pos = openDemoPosition('EURUSD', side, 0.1, sl, tp, `${platform}-ot-${i}`);
      assert.equal(pos.sl, sl);
      assert.equal(pos.tp, tp);
      closeDemoPosition(platform, 'order_ticket', pos.ticket);
      completedCycles += 1;
      perPlatformCounts[platform] += 1;
    }

    // 2. Chart controls & one-click: 10 cycles (single execution, exact side/volume).
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? 'buy' : 'sell';
      const pos = openDemoPosition('GBPUSD', side, 0.05, undefined, undefined, `${platform}-oc-${i}`);
      closeDemoPosition(platform, 'chart_one_click', pos.ticket);
      completedCycles += 1;
      perPlatformCounts[platform] += 1;
    }

    // 3. Modify protection (mixed SL-only, TP-only, drag + form + clear): 10 cycles.
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? 'buy' : 'sell';
      const pos = openDemoPosition('EURUSD', side, 0.1, undefined, undefined, `${platform}-mod-${i}`);
      const sl1 = side === 'buy' ? 1.0960 : 1.1040;
      const tp1 = side === 'buy' ? 1.1040 : 1.0960;
      // Set SL only (must not disturb TP = 0).
      modifyDemoPosition(pos.ticket, { price_sl: sl1 });
      assert.equal(openPositions.get(pos.ticket)?.sl, sl1);
      assert.equal(openPositions.get(pos.ticket)?.tp, 0);
      // Set TP only (must preserve SL!).
      modifyDemoPosition(pos.ticket, { price_tp: tp1 });
      assert.equal(openPositions.get(pos.ticket)?.sl, sl1);
      assert.equal(openPositions.get(pos.ticket)?.tp, tp1);
      // Clear SL only (must preserve TP!).
      modifyDemoPosition(pos.ticket, { price_sl: 0 });
      assert.equal(openPositions.get(pos.ticket)?.sl, 0);
      assert.equal(openPositions.get(pos.ticket)?.tp, tp1);
      closeDemoPosition(platform, 'modify_protection', pos.ticket);
      completedCycles += 1;
      perPlatformCounts[platform] += 1;
    }

    // 4. Partial close (0.20 -> close 0.08 -> remaining 0.12 -> final close 0.12): 10 cycles.
    for (let i = 0; i < 10; i++) {
      const pos = openDemoPosition('USDJPY', i % 2 === 0 ? 'buy' : 'sell', 0.2, undefined, undefined, `${platform}-pc-${i}`);
      const part1 = closeDemoPosition(platform, 'partial_close', pos.ticket, 0.08);
      assert.equal(part1.remaining, 0.12);
      assert.equal(openPositions.get(pos.ticket)?.volume, 0.12);
      const part2 = closeDemoPosition(platform, 'partial_close', pos.ticket, 0.12);
      assert.equal(part2.remaining, 0);
      assert.equal(openPositions.has(pos.ticket), false);
      completedCycles += 1;
      perPlatformCounts[platform] += 1;
    }

    // 5. Grouped closes (2 batches of 5 = 10 distinct tickets closed via runBulkClose).
    for (let batch = 0; batch < 2; batch++) {
      const group: SimPos[] = [];
      for (let j = 0; j < 5; j++) {
        group.push(
          openDemoPosition(j % 2 === 0 ? 'EURUSD' : 'GBPUSD', j % 2 === 0 ? 'buy' : 'sell', 0.05, undefined, undefined, `${platform}-grp-${batch}-${j}`),
        );
      }
      const bulkSummary = await runBulkClose(
        group.map((p) => ({ id: p.ticket })),
        async (item) => closeDemoPosition(platform, 'grouped_close', item.id),
      );
      assert.equal(bulkSummary.confirmed, 5);
      assert.equal(bulkSummary.rejected, 0);
      assert.equal(bulkSummary.pending, 0);
      assert.equal(bulkSummary.skipped, 0);
      completedCycles += 5;
      perPlatformCounts[platform] += 5;
    }
  }

  assert.equal(completedCycles, 100);
  assert.equal(perPlatformCounts.android, 50);
  assert.equal(perPlatformCounts.ios, 50);
  assert.equal(duplicateExecutions, 0);
  assert.equal(openPositions.size, 0, 'Zero leftover test positions after 100 cycles');
  assert.equal(hasInFlightCloseTickets(), false, 'Zero leaked close locks after 100 cycles');
  // 80 full closes + 20 partial closes (2 rows each) = 120 history records, sum matching balance delta.
  assert.equal(history.length, 120);
  const totalHistoryPnl = Math.round(history.reduce((acc, r) => acc + r.profit, 0) * 100) / 100;
  assert.equal(Math.round((balance - 100_000) * 100) / 100, totalHistoryPnl);
});
