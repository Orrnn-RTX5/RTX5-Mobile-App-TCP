// =============================================================================
// FILE: src/features/algo-bots/algoBotsScreen.test.ts
// PURPOSE: Unit and source-contract test suite covering STEP-22 Mobile Live
//   Algo Bots & Backtest Report Viewer and STEP-24 e-Consent & Demo-only gate.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  ALGO_CONSENT_WAIVER_VERSION,
  AlgoBotsWorkspaceClient,
  AlgoWorkspaceError,
  MAX_REPORT_EQUITY_POINTS,
  buildDirectWorkspaceV2Url,
  buildWorkspaceV2Path,
  formatHoldingDuration,
  formatSha256Short,
  parseMt5BacktestReport,
  resolveLocalBridgeOrigin,
  resolveWorkspaceOrigin,
  type AlgoHttpRequestOptions,
} from './algoBotsApi';

const SCRIPT_ID = '11111111-1111-4111-8111-111111111111';
const BOT_ID_A = '22222222-2222-4222-8222-222222222222';
const BOT_ID_B = '33333333-3333-4333-8333-333333333333';
const SAMPLE_SHA = 'a'.repeat(64);

function jsonResponse(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeBotPayload(overrides: Record<string, unknown> = {}) {
  return {
    bot_id: BOT_ID_A,
    broker_id: 'orrnn-demo',
    account_login: 1001,
    script_id: SCRIPT_ID,
    rx5_sha256: SAMPLE_SHA,
    symbol: 'EURUSD',
    timeframe: 'M15',
    inputs_json: { fastPeriod: 12, slowPeriod: 26 },
    risk_limits_json: { maxLots: 1.0, runner_epoch: 7 },
    status: 'stopped',
    magic_number: 77001,
    entity_rev: 3,
    rev: 10,
    updated_at: '2026-11-24T10:00:00Z',
    ...overrides,
  };
}

function makeSnapshotPayload(overrides: Record<string, unknown> = {}) {
  return {
    broker_id: 'orrnn-demo',
    account_login: 1001,
    rev: 10,
    retention_days: 30,
    scripts: [
      {
        script_id: SCRIPT_ID,
        name: 'EMA Cross Pro',
        mode: 'algo',
        rx5_sha256: SAMPLE_SHA,
        version: 2,
        entity_rev: 2,
        updated_at: '2026-11-24T09:50:00Z',
      },
    ],
    algos: [makeBotPayload()],
    indicators: [],
    drawings: [],
    ...overrides,
  };
}

test('resolves local bridge 127.0.0.1:18404 and remote /api/v2 workspace URLs cleanly', () => {
  assert.equal(resolveLocalBridgeOrigin('http://127.0.0.1:18404/api/v2'), 'http://127.0.0.1:18404');
  assert.equal(resolveLocalBridgeOrigin('http://localhost/api/v1'), 'http://localhost:18404');
  assert.equal(resolveLocalBridgeOrigin('http://10.0.2.2:18404'), 'http://10.0.2.2:18404');
  assert.equal(resolveLocalBridgeOrigin('https://broker.orrnn.test/api/v2'), null);

  assert.equal(resolveWorkspaceOrigin(null), 'http://127.0.0.1:18404');
  assert.equal(resolveWorkspaceOrigin('https://broker.orrnn.test/api/v2'), 'https://broker.orrnn.test');
  assert.equal(buildWorkspaceV2Path('/workspace/snapshot'), '/workspace/snapshot');
  assert.equal(buildWorkspaceV2Path('/api/v2/algo/consent'), '/algo/consent');
  assert.equal(
    buildDirectWorkspaceV2Url('http://127.0.0.1:18404', '/workspace/algos/123/stop'),
    'http://127.0.0.1:18404/api/v2/workspace/algos/123/stop',
  );
});

test('enforces strict (brokerId, accountLogin) tenant isolation and wipes state on account switch', async () => {
  const requests: AlgoHttpRequestOptions[] = [];
  const client = new AlgoBotsWorkspaceClient({
    originClientId: 'mob-test-1',
    transport: async (req) => {
      requests.push(req);
      if (req.v2Path.startsWith('/workspace/snapshot')) {
        return jsonResponse(200, makeSnapshotPayload());
      }
      if (req.v2Path.startsWith('/algo/consent')) {
        return jsonResponse(200, { consented: true, waiver_version: ALGO_CONSENT_WAIVER_VERSION });
      }
      return jsonResponse(404, { error: 'NOT_FOUND' });
    },
  });

  client.setScope({
    brokerId: 'orrnn-demo',
    accountLogin: 1001,
    accountType: 'demo',
    apiBase: 'http://127.0.0.1:18404',
  });

  await client.loadSnapshot();
  await client.fetchConsent();

  let snap = client.getSnapshot();
  assert.equal(snap.bots.length, 1);
  assert.equal(snap.bots[0].scriptName, 'EMA Cross Pro');
  assert.equal(snap.bots[0].magicNumber, 77001);
  assert.equal(snap.consent.status, 'accepted');
  assert.ok(snap.logs.length >= 1);

  // Reject cross-tenant EventKind=8 push for another account or another broker.
  assert.equal(
    client.applyRealtimeMessage({
      channel: 'workspace_sync.2002',
      account_login: 2002,
      data: {
        kind: 'workspace_delta',
        broker_id: 'orrnn-demo',
        account_login: 2002,
        rev: 11,
        entity_type: 'algo',
        entity_id: BOT_ID_B,
        op: 'upsert',
        payload: makeBotPayload({ bot_id: BOT_ID_B, account_login: 2002 }),
      },
    }),
    false,
  );
  assert.equal(
    client.applyRealtimeMessage({
      kind: 'workspace_delta',
      broker_id: 'other-broker',
      account_login: 1001,
      rev: 11,
      entity_type: 'algo',
      entity_id: BOT_ID_B,
      op: 'upsert',
      payload: makeBotPayload({ bot_id: BOT_ID_B, broker_id: 'other-broker' }),
    }),
    false,
  );
  assert.equal(client.getSnapshot().bots.length, 1);

  // Reject cross-tenant snapshot payload if server/proxy ever misroutes.
  client.setTransport(async () =>
    jsonResponse(200, makeSnapshotPayload({ broker_id: 'other-broker', account_login: 9999 })),
  );
  await assert.rejects(
    () => client.loadSnapshot(),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'TENANT_MISMATCH',
  );

  // Switching to another account wipes all bots, logs, reports, and resets consent.
  client.setScope({
    brokerId: 'orrnn-demo',
    accountLogin: 2002,
    accountType: 'demo',
    apiBase: 'http://127.0.0.1:18404',
  });
  snap = client.getSnapshot();
  assert.equal(snap.bots.length, 0);
  assert.equal(snap.logs.length, 0);
  assert.equal(snap.consent.status, 'unknown');
  assert.equal(snap.revision, 0);
});

test('gates Start behind mandatory e-Consent waiver and resumes Start after POST /api/v2/algo/consent', async () => {
  let consentAcceptedOnServer = false;
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];

  const client = new AlgoBotsWorkspaceClient({
    originClientId: 'mob-consent-test',
    transport: async (req) => {
      calls.push({ method: req.method, path: req.v2Path, body: req.body });
      if (req.v2Path.startsWith('/workspace/snapshot')) {
        return jsonResponse(200, makeSnapshotPayload());
      }
      if (req.v2Path.startsWith('/algo/consent') && req.method === 'GET') {
        return jsonResponse(200, {
          consented: consentAcceptedOnServer,
          waiver_version: ALGO_CONSENT_WAIVER_VERSION,
          algo_live_accounts_enabled: false,
        });
      }
      if (req.v2Path === '/algo/consent' && req.method === 'POST') {
        consentAcceptedOnServer = true;
        return jsonResponse(200, {
          consented: true,
          waiver_version: ALGO_CONSENT_WAIVER_VERSION,
          accepted_at: '2026-11-24T12:00:00Z',
          algo_live_accounts_enabled: false,
        });
      }
      if (req.v2Path === `/workspace/algos/${BOT_ID_A}/start` && req.method === 'POST') {
        return jsonResponse(200, makeBotPayload({ status: 'running', entity_rev: 4, rev: 11 }));
      }
      return jsonResponse(404, { error: 'NOT_FOUND' });
    },
  });

  client.setScope({
    brokerId: 'orrnn-demo',
    accountLogin: 1001,
    accountType: 'demo',
  });
  await client.loadSnapshot();
  await client.fetchConsent();

  assert.equal(client.getSnapshot().consent.status, 'required');
  assert.equal(client.getSnapshot().consent.algoLiveAccountsEnabled, false);

  // Starting before accepting consent fails with CONSENT_REQUIRED and opens the modal.
  await assert.rejects(
    () => client.transitionBot(BOT_ID_A, 'start'),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'CONSENT_REQUIRED',
  );
  assert.equal(client.getSnapshot().consentModalVisible, true);
  assert.equal(client.getSnapshot().pendingStartBotId, BOT_ID_A);
  assert.equal(
    calls.some((c) => c.path.includes('/start')),
    false,
    'must not call /start before e-Consent is signed',
  );

  // Submitting without checkbox ticked is rejected cleanly.
  await assert.rejects(() => client.submitConsent(false));
  assert.equal(calls.some((c) => c.method === 'POST' && c.path === '/algo/consent'), false);

  // Accepting consent posts /api/v2/algo/consent and automatically resumes Start!
  await client.submitConsent(true, ALGO_CONSENT_WAIVER_VERSION);
  const finalSnap = client.getSnapshot();
  assert.equal(finalSnap.consent.status, 'accepted');
  assert.equal(finalSnap.consentModalVisible, false);
  assert.equal(finalSnap.pendingStartBotId, null);
  assert.equal(finalSnap.bots[0].status, 'running');
  assert.equal(finalSnap.bots[0].entityRev, 4);
});

test('enforces Demo-only live account lock and Investor read-only protection', async () => {
  let writeAttempts = 0;
  const client = new AlgoBotsWorkspaceClient({
    originClientId: 'mob-policy-test',
    transport: async (req) => {
      if (req.method !== 'GET') writeAttempts += 1;
      if (req.v2Path.startsWith('/workspace/snapshot')) {
        return jsonResponse(
          200,
          makeSnapshotPayload({
            account_login: 5555,
            algos: [makeBotPayload({ account_login: 5555 })],
          }),
        );
      }
      if (req.v2Path.startsWith('/algo/consent')) {
        return jsonResponse(200, {
          consented: true,
          waiver_version: ALGO_CONSENT_WAIVER_VERSION,
          algo_live_accounts_enabled: false,
        });
      }
      return jsonResponse(200, makeBotPayload({ account_login: 5555, status: 'stopped' }));
    },
  });

  // Real account blocked from starting bots when algo_live_accounts_enabled = false.
  client.setScope({
    brokerId: 'orrnn-demo',
    accountLogin: 5555,
    accountType: 'real',
    investor: false,
  });
  await client.loadSnapshot();
  await client.fetchConsent();

  await assert.rejects(
    () => client.transitionBot(BOT_ID_A, 'start'),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'DEMO_ONLY_REQUIRED',
  );
  assert.equal(writeAttempts, 0);

  // Stopping/killing an existing bot on real account is still permitted for safety.
  await client.transitionBot(BOT_ID_A, 'stop');
  assert.equal(writeAttempts, 1);

  // Investor session cannot run any mutating action (Start, Stop, Kill, Delete, Consent).
  client.setScope({
    brokerId: 'orrnn-demo',
    accountLogin: 5555,
    accountType: 'demo',
    investor: true,
  });
  await client.loadSnapshot();
  const prevWrites = writeAttempts;
  await assert.rejects(
    () => client.transitionBot(BOT_ID_A, 'stop'),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'INVESTOR_READ_ONLY',
  );
  await assert.rejects(
    () => client.deleteBot(BOT_ID_A),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'INVESTOR_READ_ONLY',
  );
  await assert.rejects(
    () => client.submitConsent(true),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'INVESTOR_READ_ONLY',
  );
  assert.equal(writeAttempts, prevWrites);
});

test('handles entity_rev CAS 409 conflicts, killed terminal lock, and delete tombstone non-resurrection', async () => {
  let serverBot = makeBotPayload({ status: 'stopped', entity_rev: 3, rev: 10 });
  let conflictOnce = true;

  const client = new AlgoBotsWorkspaceClient({
    originClientId: 'mob-cas-test',
    transport: async (req) => {
      if (req.v2Path.startsWith('/workspace/snapshot')) {
        return jsonResponse(200, makeSnapshotPayload({ algos: [serverBot], rev: serverBot.rev }));
      }
      if (req.v2Path.startsWith('/algo/consent')) {
        return jsonResponse(200, { consented: true, waiver_version: ALGO_CONSENT_WAIVER_VERSION });
      }
      if (req.v2Path.endsWith('/start') && req.method === 'POST') {
        const sent = req.body as { base_entity_rev: number };
        if (conflictOnce) {
          conflictOnce = false;
          serverBot = makeBotPayload({ status: 'running', entity_rev: 4, rev: 11 });
          return jsonResponse(409, {
            error: 'REVISION_CONFLICT',
            message: `stale base_entity_rev ${sent.base_entity_rev}; current entity_rev is 4`,
            current_entity_rev: 4,
          });
        }
        serverBot = makeBotPayload({ status: 'running', entity_rev: sent.base_entity_rev + 1, rev: 12 });
        return jsonResponse(200, serverBot);
      }
      if (req.v2Path.endsWith('/kill') && req.method === 'POST') {
        serverBot = makeBotPayload({ status: 'killed', entity_rev: 5, rev: 13 });
        return jsonResponse(200, serverBot);
      }
      if (req.v2Path.startsWith(`/workspace/algos/${BOT_ID_A}`) && req.method === 'DELETE') {
        return jsonResponse(200, {
          rev: 14,
          entity_type: 'algo',
          entity_id: BOT_ID_A,
          bot_id: BOT_ID_A,
          entity_rev: 6,
          status: 'deleted',
          deleted_at: '2026-11-24T12:05:00Z',
        });
      }
      return jsonResponse(404, { error: 'NOT_FOUND' });
    },
  });

  client.setScope({ brokerId: 'orrnn-demo', accountLogin: 1001, accountType: 'demo' });
  await client.loadSnapshot();
  await client.fetchConsent();

  // First start hits 409 conflict, rolls back, records error, and triggers snapshot reconciliation.
  await assert.rejects(
    () => client.transitionBot(BOT_ID_A, 'start'),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'REVISION_CONFLICT',
  );
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(client.getSnapshot().bots[0].entityRev, 4);
  assert.equal(client.getSnapshot().bots[0].status, 'running');

  // Kill marks bot terminal; subsequent start is blocked locally with BOT_KILLED.
  await client.transitionBot(BOT_ID_A, 'kill');
  assert.equal(client.getSnapshot().bots[0].status, 'killed');
  await assert.rejects(
    () => client.transitionBot(BOT_ID_A, 'start'),
    (err: unknown) => err instanceof AlgoWorkspaceError && err.info.code === 'BOT_KILLED',
  );

  // Delete creates tombstone at rev 14; older EventKind=8 or stale snapshot cannot resurrect it.
  await client.deleteBot(BOT_ID_A);
  assert.equal(client.getSnapshot().bots.length, 0);

  assert.equal(
    client.applyRealtimeMessage({
      channel: 'workspace_sync.1001',
      account_login: 1001,
      data: {
        kind: 'workspace_delta',
        broker_id: 'orrnn-demo',
        account_login: 1001,
        rev: 12,
        entity_type: 'algo',
        entity_id: BOT_ID_A,
        op: 'upsert',
        payload: makeBotPayload({ rev: 12, entity_rev: 5 }),
      },
    }),
    false,
  );
  assert.equal(client.getSnapshot().bots.length, 0);

  // Strictly newer rev > 14 supersedes the tombstone.
  assert.equal(
    client.applyRealtimeMessage({
      channel: 'workspace_sync.1001',
      account_login: 1001,
      data: {
        kind: 'workspace_delta',
        broker_id: 'orrnn-demo',
        account_login: 1001,
        rev: 15,
        entity_type: 'algo',
        entity_id: BOT_ID_A,
        op: 'upsert',
        payload: makeBotPayload({ status: 'running', rev: 15, entity_rev: 7 }),
      },
    }),
    true,
  );
  assert.equal(client.getSnapshot().bots.length, 1);
  assert.equal(client.getSnapshot().bots[0].entityRev, 7);
});

test('consumes EventKind=8 deltas, catches rev gaps via /changes, and falls back to snapshot on HTTP 410', async () => {
  let changesCalls = 0;
  let snapshotCalls = 0;
  let serverHeadRev = 10;
  let serverBots = [makeBotPayload({ status: 'stopped', entity_rev: 3, rev: 10 })];

  const client = new AlgoBotsWorkspaceClient({
    originClientId: 'mob-sync-test',
    transport: async (req) => {
      if (req.v2Path.startsWith('/workspace/snapshot')) {
        snapshotCalls += 1;
        return jsonResponse(200, makeSnapshotPayload({ algos: serverBots, rev: serverHeadRev }));
      }
      if (req.v2Path.startsWith('/workspace/changes')) {
        changesCalls += 1;
        if (req.v2Path.includes('since_rev=10')) {
          return jsonResponse(410, {
            error: 'FULL_RESYNC_REQUIRED',
            message: 'delta history gap',
            current_rev: 25,
          });
        }
        return jsonResponse(200, {
          broker_id: 'orrnn-demo',
          account_login: 1001,
          since_rev: 25,
          current_rev: 26,
          rev: 26,
          next_since_rev: 26,
          has_more: false,
          retention_days: 30,
          changes: [
            {
              kind: 'workspace_delta',
              broker_id: 'orrnn-demo',
              account_login: 1001,
              rev: 26,
              entity_type: 'algo',
              entity_id: BOT_ID_A,
              op: 'status',
              entity_rev: 9,
              payload: makeBotPayload({ status: 'circuit_open', entity_rev: 9, error_reason: 'Gas cap hit' }),
            },
          ],
        });
      }
      return jsonResponse(404, {});
    },
  });

  client.setScope({ brokerId: 'orrnn-demo', accountLogin: 1001, accountType: 'demo' });
  await client.loadSnapshot();
  assert.equal(snapshotCalls, 1);

  // Gap on rev 10 -> 14 triggers pullChanges(since_rev=10) -> 410 -> automatic snapshot recovery.
  serverHeadRev = 25;
  serverBots = [makeBotPayload({ status: 'running', entity_rev: 8, rev: 25 })];
  client.applyRealtimeMessage({
    channel: 'workspace_sync.1001',
    account_login: 1001,
    data: {
      kind: 'workspace_delta',
      broker_id: 'orrnn-demo',
      account_login: 1001,
      rev: 14,
      entity_type: 'algo',
      entity_id: BOT_ID_A,
      op: 'status',
      payload: makeBotPayload({ status: 'running', entity_rev: 5, rev: 14 }),
    },
  });

  await new Promise((r) => setTimeout(r, 25));
  assert.equal(changesCalls, 1);
  assert.equal(snapshotCalls, 2);
  assert.equal(client.getSnapshot().revision, 25);
  assert.equal(client.getSnapshot().bots[0].entityRev, 8);

  // Invalidation stub fetches incremental /changes from rev 25 -> applies circuit_open update.
  client.applyRealtimeMessage({
    channel: 'workspace_sync.1001',
    account_login: 1001,
    data: {
      kind: 'workspace_invalidation',
      rev: 26,
      entity_type: 'algo',
      entity_id: BOT_ID_A,
    },
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(changesCalls, 2);
  assert.equal(client.getSnapshot().revision, 26);
  assert.equal(client.getSnapshot().bots[0].status, 'circuit_open');
  assert.equal(client.getSnapshot().bots[0].errorReason, 'Gas cap hit');
});

test('parses MT5 backtest reports, freeze_level warning, equity downsampling, and 2D heatmap splits', () => {
  const largeCurve = Array.from({ length: 1200 }, (_, i) => ({
    index: i,
    time_label: `Bar ${i}`,
    balance: 10000 + i * 2,
    equity: 10000 + i * 2 + (i === 500 ? -850 : i === 900 ? 1100 : Math.sin(i / 10) * 50),
    drawdown_pct: i === 500 ? 7.8 : 1.2,
  }));

  const report = parseMt5BacktestReport({
    report_id: 'rpt-100',
    broker_id: 'orrnn-demo',
    account_login: 1001,
    script_id: SCRIPT_ID,
    script_name: 'SMC OrderBlock EA',
    rx5_sha256: SAMPLE_SHA,
    symbol: 'XAUUSD',
    timeframe: 'M5',
    period_label: '2025.01 - 2026.01',
    modeling_mode: 'Every tick based on real ticks',
    deposit_currency: 'USD',
    leverage: 100,
    margin_mode: 'Hedging',
    freeze_level: 25,
    metrics: {
      initial_deposit: 10000,
      total_net_profit: 3420.5,
      gross_profit: 5890.0,
      gross_loss: -2469.5,
      balance_drawdown_absolute: 120,
      balance_drawdown_maximal_amount: 640,
      balance_drawdown_maximal_pct: 5.9,
      balance_drawdown_relative_pct: 5.9,
      balance_drawdown_relative_amount: 640,
      equity_drawdown_absolute: 210,
      equity_drawdown_maximal_amount: 850,
      equity_drawdown_maximal_pct: 7.8,
      equity_drawdown_relative_pct: 7.8,
      equity_drawdown_relative_amount: 850,
      profit_factor: 2.38,
      expected_payoff: 28.5,
      recovery_factor: 4.02,
      sharpe_ratio: 1.94,
      ahpr_pct: 0.42,
      ghpr_pct: 0.39,
      lr_correlation: 0.96,
      lr_standard_error: 145.2,
      on_tester_result: 912.4,
      margin_level_min_pct: 615.0,
      z_score: -1.85,
      z_score_confidence_pct: 93.6,
      total_trades: 120,
      total_deals: 240,
      short_trades_count: 58,
      short_trades_won_pct: 60.3,
      long_trades_count: 62,
      long_trades_won_pct: 64.5,
      profit_trades_count: 75,
      loss_trades_count: 45,
      largest_profit_trade: 410.0,
      largest_loss_trade: -195.0,
      max_consecutive_wins_count: 7,
      max_consecutive_wins_money: 890,
      max_consecutive_losses_count: 3,
      max_consecutive_losses_money: -360,
      maximal_consecutive_profit_money: 950,
      maximal_consecutive_profit_count: 6,
      maximal_consecutive_loss_money: -420,
      maximal_consecutive_loss_count: 3,
      average_consecutive_wins: 2.8,
      average_consecutive_losses: 1.6,
      average_holding_seconds: 5400,
      min_holding_seconds: 120,
      max_holding_seconds: 43200,
      total_commission: -144.0,
      total_swap: -38.5,
      total_slippage: -22.0,
      average_mae: -35.0,
      average_mfe: 92.5,
    },
    equity_curve: largeCurve,
    trades: [
      {
        id: '9001',
        side: 'BUY',
        symbol: 'XAUUSD',
        volume: 0.25,
        entry_price: 2640.5,
        exit_price: 2652.0,
        net_profit: 287.5,
        holding_seconds: 3600,
        mae: -18.0,
        mfe: 310.0,
      },
    ],
    heatmap: {
      x_param: 'FastEMA',
      y_param: 'SlowEMA',
      metric_label: 'Recovery Factor',
      forward_split_ratio: 0.7,
      in_sample_summary: {
        total_net_profit: 2510,
        profit_factor: 2.52,
        recovery_factor: 4.3,
        sharpe_ratio: 2.1,
        equity_drawdown_relative_pct: 6.4,
        total_trades: 84,
      },
      out_of_sample_summary: {
        total_net_profit: 910.5,
        profit_factor: 2.08,
        recovery_factor: 3.1,
        sharpe_ratio: 1.62,
        equity_drawdown_relative_pct: 7.8,
        total_trades: 36,
      },
      cells: [
        { x: 10, y: 30, value: 2.1, in_sample_score: 2.3, out_of_sample_score: 1.7, profit: 1800, drawdown_pct: 9.1, total_trades: 110 },
        { x: 12, y: 30, value: 4.02, in_sample_score: 4.3, out_of_sample_score: 3.1, profit: 3420.5, drawdown_pct: 7.8, total_trades: 120 },
        { x: 10, y: 40, value: -0.4, in_sample_score: 0.9, out_of_sample_score: -0.8, profit: -320, drawdown_pct: 14.5, total_trades: 76 },
        { x: 12, y: 40, value: 3.05, in_sample_score: 3.2, out_of_sample_score: 2.6, profit: 2490, drawdown_pct: 8.2, total_trades: 102 },
      ],
    },
  });

  assert.equal(report.freezeLevel, 25);
  assert.equal(report.freezeLevelParityWarning, true);
  assert.match(report.parityNotice || '', /freeze_level=25/);

  assert.equal(report.rawEquityPointCount, 1200);
  assert.ok(report.equityCurve.length <= MAX_REPORT_EQUITY_POINTS);
  assert.equal(report.equityCurve[0].index, 0);
  assert.equal(report.equityCurve[report.equityCurve.length - 1].index, 1199);

  assert.equal(report.metrics.sharpeRatio, 1.94);
  assert.equal(report.metrics.zScoreConfidencePct, 93.6);
  assert.equal(report.metrics.profitTradesPct, 62.5);
  assert.equal(report.metrics.totalCommission, -144);
  assert.equal(report.trades[0].side, 'BUY');

  assert.ok(report.heatmap);
  assert.deepEqual(report.heatmap.xValues, [10, 12]);
  assert.deepEqual(report.heatmap.yValues, [30, 40]);
  const bestCell = report.heatmap.cells.find((c) => c.isBest);
  assert.ok(bestCell);
  assert.equal(bestCell.x, 12);
  assert.equal(bestCell.y, 30);
  assert.equal(bestCell.value, 4.02);
  assert.equal(report.heatmap.forwardSplitRatio, 0.7);
  assert.equal(report.heatmap.outOfSampleSummary?.profitFactor, 2.08);
});

test('enforces zero invented colors/fonts, zero embedded VM, and Mobile theme token reuse across algo-bots files', () => {
  const dir = resolve(process.cwd(), 'src/features/algo-bots');
  const files = ['algoBotsApi.ts', 'AlgoBotsScreen.tsx', 'BacktestReportViewerScreen.tsx', 'index.ts'];

  for (const file of files) {
    const src = readFileSync(resolve(dir, file), 'utf8');

    // Never embed backtester VM / runtime in Mobile bundle.
    assert.doesNotMatch(src, /@orrnn\/mt5-simulator|@orrnn\/runtime-js|WebAssembly/);

    // Never invent raw hex colors, rgb()/rgba() literals, @font-face, or custom fontFamily strings.
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, `${file} must use ThemeColors tokens instead of hex colors`);
    assert.doesNotMatch(src, /\brgba?\s*\(/, `${file} must use ThemeColors tokens instead of rgb/rgba`);
    assert.doesNotMatch(src, /@font-face|fontFamily\s*:/, `${file} must not invent custom fonts`);
  }

  const botsScreenSrc = readFileSync(resolve(dir, 'AlgoBotsScreen.tsx'), 'utf8');
  assert.match(botsScreenSrc, /useTheme\(/);
  assert.match(botsScreenSrc, /OVERLAY_MODAL_PROPS/);
  assert.match(botsScreenSrc, /BinaryTradeEventSubscriber/);
  assert.match(botsScreenSrc, /apiClient/);

  const viewerSrc = readFileSync(resolve(dir, 'BacktestReportViewerScreen.tsx'), 'utf8');
  assert.match(viewerSrc, /useTheme\(/);
  assert.match(viewerSrc, /MetricRow/);
  assert.match(viewerSrc, /SectionHeader/);
  assert.match(viewerSrc, /freeze_level/);
  assert.match(viewerSrc, /Walk-Forward IS vs OOS Check/);
  assert.match(viewerSrc, /freeze-level-parity-badge/);

  assert.match(botsScreenSrc, /algo-demo-only-banner/);
  assert.match(botsScreenSrc, /algo-consent-checkbox/);
  assert.match(botsScreenSrc, /algo-consent-submit-btn/);
  assert.match(botsScreenSrc, /algo-confirm-action-btn/);
  assert.match(botsScreenSrc, /AlgoBotsScreenInner/);
  assert.match(viewerSrc, /BacktestReportViewerScreenInner/);

  const barrelSrc = readFileSync(resolve(dir, 'index.ts'), 'utf8');
  assert.match(barrelSrc, /AlgoBotsScreen/);
  assert.match(barrelSrc, /BacktestReportViewerScreen/);
});

test('handles report import validation errors, empty reports, cross-tenant report guard, and formatters', () => {
  assert.equal(formatHoldingDuration(0), '0s');
  assert.equal(formatHoldingDuration(45), '45s');
  assert.equal(formatHoldingDuration(125), '2m 5s');
  assert.equal(formatHoldingDuration(7320), '2h 2m');
  assert.equal(formatHoldingDuration(90000), '1d 1h');

  assert.equal(formatSha256Short(''), '—');
  assert.equal(formatSha256Short('abcdef0123456789'), 'abcdef01…6789');

  assert.throws(() => parseMt5BacktestReport(''), /empty/i);
  assert.throws(() => parseMt5BacktestReport('[]'), /JSON object/i);
  assert.throws(() => parseMt5BacktestReport('{invalid'), /JSON/i);

  const emptyCurveReport = parseMt5BacktestReport({
    report_id: 'rpt-empty',
    script_name: 'Summary Only EA',
    symbol: 'EURUSD',
    timeframe: 'H1',
    freeze_level: 0,
    metrics: { total_net_profit: 100, profit_trades_count: 2, loss_trades_count: 1 },
  });
  assert.equal(emptyCurveReport.freezeLevelParityWarning, false);
  assert.equal(emptyCurveReport.equityCurve.length, 0);
  assert.equal(emptyCurveReport.heatmap, null);

  const client = new AlgoBotsWorkspaceClient({ originClientId: 'mob-rpt-test' });
  client.setScope({ brokerId: 'orrnn-demo', accountLogin: 1001, accountType: 'demo' });

  // Reject report belonging to another broker or account.
  assert.throws(
    () =>
      client.importReportJson({
        report_id: 'rpt-wrong-tenant',
        broker_id: 'orrnn-demo',
        account_login: 9999,
        script_name: 'Other Account',
        symbol: 'GBPUSD',
      }),
    /active session is orrnn-demo:1001/,
  );

  // Accept matching tenant report cleanly.
  const imported = client.importReportJson({
    report_id: 'rpt-ok',
    broker_id: 'orrnn-demo',
    account_login: 1001,
    script_name: 'London Breakout',
    symbol: 'GBPUSD',
    timeframe: 'M15',
    freeze_level: 10,
  });
  assert.equal(imported.reportId, 'rpt-ok');
  assert.equal(client.getSnapshot().reports.length, 1);
});
