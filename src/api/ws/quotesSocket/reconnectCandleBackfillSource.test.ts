import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readSource = (path: string): string => readFileSync(path, 'utf8');

test('quotes socket onopen triggers candle history backfill after quote reconcile', () => {
  const source = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const onOpen = source.slice(
    source.indexOf('socket.onopen ='),
    source.indexOf('socket.onmessage ='),
  );

  const reconcileAt = onOpen.indexOf('requestQuoteSnapshotReconcile(identity)');
  const backfillAt = onOpen.indexOf('refreshHistoryAfterReconnect');

  assert.ok(reconcileAt >= 0, 'quotes onopen must still reconcile quote snapshots');
  assert.ok(backfillAt > reconcileAt, 'candle backfill must run on quotes socket open');
  assert.match(onOpen, /typeof liveCandleStream\.refreshHistoryAfterReconnect === 'function'/);
});

test('candles socket onopen triggers candle history backfill after resubscribe', () => {
  const source = readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts');
  const onOpen = source.slice(
    source.indexOf('socket.onopen ='),
    source.indexOf('socket.onmessage ='),
  );

  const resubscribeAt = onOpen.indexOf('this.sendSubscriptions()');
  const backfillAt = onOpen.indexOf('refreshHistoryAfterReconnect');

  assert.ok(resubscribeAt >= 0, 'candles onopen must still resubscribe streams');
  assert.ok(backfillAt > resubscribeAt, 'candle backfill must run on candles socket open');
  assert.match(onOpen, /typeof liveCandlesEngine\.refreshHistoryAfterReconnect === 'function'/);
});
