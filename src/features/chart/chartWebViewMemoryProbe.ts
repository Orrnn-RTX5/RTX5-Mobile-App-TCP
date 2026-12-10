// On-demand zero-polling probe bridge between ChartScreen.native.tsx and memory diagnostics.
// This module provides lightweight WebView memory snapshots without background intervals or polling.
// Zero polling when diagnostics screen is closed - only responds to explicit requests.

export interface ChartWebViewMemorySnapshot {
  mounted: boolean;
  sampledAtMs: number;
  usedJSHeapSizeBytes: number | null;
  totalJSHeapSizeBytes: number | null;
  jsHeapSizeLimitBytes: number | null;
  canvasCount: number;
  canvasBitmapBytes: number;
  rawCandlesCount: number;
  snapshotCacheCount: number;
  domNodeCount: number;
  drawingCount: number;
  undoSnapshotCount: number;
  dpr: number | null;
}

interface PendingProbe {
  resolve: (snapshot: ChartWebViewMemorySnapshot) => void;
  timeoutId: ReturnType<typeof setTimeout>;
}

// Module-level state for probe registration and pending requests
let registeredProbe: (() => void) | null = null;
let pendingProbe: PendingProbe | null = null;

/**
 * Register a callback to be invoked when WebView memory stats are requested.
 * Returns an unregister function that should be called on cleanup.
 */
export function registerChartWebViewMemoryProbe(requester: () => void): () => void {
  registeredProbe = requester;
  return () => {
    if (registeredProbe === requester) {
      registeredProbe = null;
    }
  };
}

/**
 * Check if a probe is currently registered (Chart WebView mounted).
 */
export function isChartWebViewProbeRegistered(): boolean {
  return registeredProbe !== null;
}

/**
 * Publish memory statistics from the WebView to the pending probe.
 * Called by ChartScreen when receiving WEBVIEW_MEMORY_STATS messages.
 */
export function publishChartWebViewMemoryStats(payload: Record<string, unknown>): void {
  if (!pendingProbe) return;

  const snapshot: ChartWebViewMemorySnapshot = {
    mounted: true,
    sampledAtMs: payload.sampledAtMs as number || Date.now(),
    usedJSHeapSizeBytes: typeof payload.usedJSHeapSize === 'number' ? payload.usedJSHeapSize : null,
    totalJSHeapSizeBytes: typeof payload.totalJSHeapSize === 'number' ? payload.totalJSHeapSize : null,
    jsHeapSizeLimitBytes: typeof payload.jsHeapSizeLimit === 'number' ? payload.jsHeapSizeLimit : null,
    canvasCount: typeof payload.canvasCount === 'number' ? payload.canvasCount : 0,
    canvasBitmapBytes: typeof payload.canvasBitmapBytes === 'number' ? payload.canvasBitmapBytes : 0,
    rawCandlesCount: typeof payload.rawCandlesCount === 'number' ? payload.rawCandlesCount : 0,
    snapshotCacheCount: typeof payload.snapshotCacheCount === 'number' ? payload.snapshotCacheCount : 0,
    domNodeCount: typeof payload.domNodeCount === 'number' ? payload.domNodeCount : 0,
    drawingCount: typeof payload.drawingCount === 'number' ? payload.drawingCount : 0,
    undoSnapshotCount: typeof payload.undoSnapshotCount === 'number' ? payload.undoSnapshotCount : 0,
    dpr: typeof payload.dpr === 'number' ? payload.dpr : null,
  };

  clearTimeout(pendingProbe.timeoutId);
  const resolver = pendingProbe.resolve;
  pendingProbe = null;
  resolver(snapshot);
}

/**
 * Request memory statistics from the mounted Chart WebView.
 * If no probe is registered (Chart WebView not mounted), resolves immediately with mounted: false.
 * If registered, enqueues a pending resolver with timeout and invokes the registered requester.
 */
export function requestChartWebViewMemoryStats(timeoutMs = 650): Promise<ChartWebViewMemorySnapshot> {
  // No probe registered - Chart WebView not mounted yet
  if (!registeredProbe) {
    return Promise.resolve({
      mounted: false,
      sampledAtMs: Date.now(),
      usedJSHeapSizeBytes: null,
      totalJSHeapSizeBytes: null,
      jsHeapSizeLimitBytes: null,
      canvasCount: 0,
      canvasBitmapBytes: 0,
      rawCandlesCount: 0,
      snapshotCacheCount: 0,
      domNodeCount: 0,
      drawingCount: 0,
      undoSnapshotCount: 0,
      dpr: null,
    });
  }

  return new Promise((resolve) => {
    // Clear any existing pending probe (one request at a time)
    if (pendingProbe) {
      clearTimeout(pendingProbe.timeoutId);
    }

    // Set up timeout fallback
    const timeoutId = setTimeout(() => {
      if (pendingProbe && pendingProbe.timeoutId === timeoutId) {
        pendingProbe = null;
        resolve({
          mounted: true,
          sampledAtMs: Date.now(),
          usedJSHeapSizeBytes: null,
          totalJSHeapSizeBytes: null,
          jsHeapSizeLimitBytes: null,
          canvasCount: 0,
          canvasBitmapBytes: 0,
          rawCandlesCount: 0,
          snapshotCacheCount: 0,
          domNodeCount: 0,
          drawingCount: 0,
          undoSnapshotCount: 0,
          dpr: null,
        });
      }
    }, timeoutMs);

    // Store pending resolver
    pendingProbe = {
      resolve,
      timeoutId,
    };

    // Invoke the registered probe function (try/catch for safety)
    try {
      registeredProbe!();
    } catch (_e) {
      // Probe failed - resolve immediately with empty stats
      if (pendingProbe) {
        clearTimeout(pendingProbe.timeoutId);
        pendingProbe = null;
      }
      resolve({
        mounted: true,
        sampledAtMs: Date.now(),
        usedJSHeapSizeBytes: null,
        totalJSHeapSizeBytes: null,
        jsHeapSizeLimitBytes: null,
        canvasCount: 0,
        canvasBitmapBytes: 0,
        rawCandlesCount: 0,
        snapshotCacheCount: 0,
        domNodeCount: 0,
        drawingCount: 0,
        undoSnapshotCount: 0,
        dpr: null,
      });
    }
  });
}