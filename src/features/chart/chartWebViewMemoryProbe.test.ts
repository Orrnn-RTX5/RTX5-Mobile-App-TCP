import assert from 'node:assert/strict';
import test from 'node:test';

import { parseChartBridgeMessage } from './chartWebViewBoundary';
import {
  publishChartWebViewMemoryStats,
  registerChartWebViewMemoryProbe,
  requestChartWebViewMemoryStats,
} from './chartWebViewMemoryProbe';

test('parseChartBridgeMessage allows WEBVIEW_MEMORY_STATS with finite/null telemetry fields', () => {
  const valid = parseChartBridgeMessage(
    JSON.stringify({
      type: 'WEBVIEW_MEMORY_STATS',
      sampledAtMs: 1_700_000_000_000,
      usedJSHeapSize: 12_500_000,
      totalJSHeapSize: 20_000_000,
      jsHeapSizeLimit: null,
      canvasCount: 2,
      canvasBitmapBytes: 4_096_000,
      rawCandlesCount: 300,
      snapshotCacheCount: 1,
      domNodeCount: 84,
      drawingCount: 3,
      undoSnapshotCount: 2,
      dpr: 2,
    }),
  );

  assert.ok(valid !== null);
  assert.equal(valid.type, 'WEBVIEW_MEMORY_STATS');
  assert.equal(valid.canvasCount, 2);

  // Reject malformed non-finite/non-numeric probe fields
  const invalid = parseChartBridgeMessage(
    JSON.stringify({
      type: 'WEBVIEW_MEMORY_STATS',
      canvasCount: 'not-a-number',
    }),
  );
  assert.equal(invalid, null);
});

test('requestChartWebViewMemoryStats resolves all concurrent waiters without leaking promises', async () => {
  let probeInvocations = 0;
  const unregister = registerChartWebViewMemoryProbe(() => {
    probeInvocations += 1;
    setTimeout(() => {
      publishChartWebViewMemoryStats({
        sampledAtMs: 123456,
        usedJSHeapSize: 5_000_000,
        canvasCount: 3,
        canvasBitmapBytes: 1_048_576,
        rawCandlesCount: 250,
        snapshotCacheCount: 2,
        domNodeCount: 40,
        drawingCount: 1,
        undoSnapshotCount: 0,
        dpr: 1.5,
      });
    }, 10);
  });

  try {
    const [first, second, third] = await Promise.all([
      requestChartWebViewMemoryStats(500),
      requestChartWebViewMemoryStats(500),
      requestChartWebViewMemoryStats(500),
    ]);

    assert.equal(probeInvocations, 1, 'concurrent probes should coalesce into a single WebView IPC request');
    for (const snap of [first, second, third]) {
      assert.equal(snap.mounted, true);
      assert.equal(snap.usedJSHeapSizeBytes, 5_000_000);
      assert.equal(snap.canvasCount, 3);
      assert.equal(snap.dpr, 1.5);
    }
  } finally {
    unregister();
  }
});

test('unregistering the memory probe immediately resolves queued waiters with mounted: false', async () => {
  const unregister = registerChartWebViewMemoryProbe(() => {
    // Deliberately never publish stats
  });
  const pending = requestChartWebViewMemoryStats(5_000);
  unregister();
  const snap = await pending;
  assert.equal(snap.mounted, false);
});
