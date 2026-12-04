import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertLiveOrdersAllowed,
  clearAllReplayLiveTradingBlocks,
  getActiveReplayGuardPanels,
  isLiveTradingBlockedByReplay,
  isReplayLiveOrderBlockedError,
  registerReplayLiveTradingBlock,
  REPLAY_LIVE_ORDER_BLOCKED_CODE,
  REPLAY_TRADING_DISABLED_TOOLTIP,
  ReplayLiveOrderBlockedError,
  unregisterReplayLiveTradingBlock,
} from '../liveOrderGuard';

const readWorkspaceFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('liveOrderGuard blocks synchronously in O(1) and only disengages when all panels exit', () => {
  clearAllReplayLiveTradingBlocks();
  assert.equal(isLiveTradingBlockedByReplay(), false);
  assert.doesNotThrow(() => assertLiveOrdersAllowed('rest'));

  registerReplayLiveTradingBlock('panel-1');
  assert.equal(isLiveTradingBlockedByReplay(), true);
  assert.deepEqual(getActiveReplayGuardPanels(), ['panel-1']);

  assert.throws(
    () => assertLiveOrdersAllowed('binary-tcp:executeBinaryOrderFast'),
    (err: unknown) => {
      assert.equal(isReplayLiveOrderBlockedError(err), true);
      assert.ok(err instanceof ReplayLiveOrderBlockedError);
      assert.equal(err.code, REPLAY_LIVE_ORDER_BLOCKED_CODE);
      assert.equal(err.status, 403);
      assert.equal(err.retryable, false);
      assert.equal(err.channel, 'binary-tcp:executeBinaryOrderFast');
      return true;
    },
  );

  // Multi-panel reference counting: closing panel-1 keeps panel-2 blocked
  registerReplayLiveTradingBlock('panel-2');
  unregisterReplayLiveTradingBlock('panel-1');
  assert.equal(isLiveTradingBlockedByReplay(), true);
  assert.throws(() => assertLiveOrdersAllowed('rest'));

  unregisterReplayLiveTradingBlock('panel-2');
  assert.equal(isLiveTradingBlockedByReplay(), false);
  assert.doesNotThrow(() => assertLiveOrdersAllowed('rest'));
  assert.equal(REPLAY_TRADING_DISABLED_TOOLTIP, 'Trading is disabled during replay');
});

test('Tier-1 live-order kill-switch is wired into EVERY real-order transport, facade, and session teardown', () => {
  const requiredChokePoints = [
    ['src/api/brokerApi.ts', 'assertLiveOrdersAllowed('],
    ['src/api/binaryTcpOrderClient.ts', "assertLiveOrdersAllowed('binary-tcp:executeBinaryOrderFast')"],
    ['src/api/binaryTcpOrderClient.ts', "assertLiveOrdersAllowed('binary-tcp:ws')"],
    ['src/services/tradingAccess.ts', "assertLiveOrdersAllowed('trading-session')"],
    ['src/api/orders/placeMarketOrder.ts', "assertLiveOrdersAllowed('orders:placeMarketOrder')"],
    ['src/api/orders/placePendingOrder.ts', "assertLiveOrdersAllowed('orders:placePendingOrder')"],
    ['src/api/orders/pendingOrders.ts', "assertLiveOrdersAllowed('orders:modifyPendingOrder')"],
    ['src/api/orders/pendingOrders.ts', "assertLiveOrdersAllowed('orders:cancelPendingOrder')"],
    ['src/api/orders/requestQuote.ts', "assertLiveOrdersAllowed('orders:requestQuote')"],
    ['src/api/orders/requestQuote.ts', "assertLiveOrdersAllowed('orders:confirmRequestQuote')"],
    ['src/api/positions/index.ts', "assertLiveOrdersAllowed('positions:closePosition')"],
    ['src/api/positions/index.ts', "assertLiveOrdersAllowed('positions:modifyPosition')"],
    ['src/api/positions/closeBy.ts', "assertLiveOrdersAllowed('positions:closeBy')"],
    ['src/api/positions/closeBy.ts', "assertLiveOrdersAllowed('positions:closeByMultiple')"],
    ['src/hooks/useInvestorReadOnlySession.ts', 'isLiveTradingBlockedByReplay()'],
    ['src/features/trade/closePositionFlow.ts', 'assertLiveOrdersAllowed('],
    ['src/features/trade/pendingBulkFlow.ts', 'isLiveTradingBlockedByReplay()'],
    ['src/features/chart/useChartPositionControls.ts', 'assertLiveOrdersAllowed('],
    ['src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts', 'isLiveTradingBlockedByReplay()'],
    ['src/services/brokerSessionCoordinator.ts', 'clearAllReplayLiveTradingBlocks()'],
  ] as const;

  for (const [filePath, needle] of requiredChokePoints) {
    const source = readWorkspaceFile(filePath);
    assert.ok(
      source.includes(needle),
      `Expected ${filePath} to contain Tier-1 kill-switch hook "${needle}"`,
    );
  }
});
