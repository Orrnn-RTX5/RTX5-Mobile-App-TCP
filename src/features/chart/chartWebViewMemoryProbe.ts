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
const pendingProbes: PendingProbe[] = [];

function createEmptyMemorySnapshot(mounted: boolean): ChartWebViewMemorySnapshot {
  return {
    mounted,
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
  };
}

function drainPendingProbes(snapshot: ChartWebViewMemorySnapshot): void {
  if (pendingProbes.length === 0) return;
  const waiters = pendingProbes.splice(0, pendingProbes.length);
  for (const waiter of waiters) {
    clearTimeout(waiter.timeoutId);
    waiter.resolve(snapshot);
  }
}

/**
 * Register a callback to be invoked when WebView memory stats are requested.
 * Returns an unregister function that should be called on cleanup.
 */
export function registerChartWebViewMemoryProbe(requester: () => void): () => void {
  registeredProbe = requester;
  return () => {
    if (registeredProbe === requester) {
      registeredProbe = null;
      drainPendingProbes(createEmptyMemorySnapshot(false));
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
 * Publish memory statistics from the WebView to all pending probes.
 * Called by ChartScreen when receiving WEBVIEW_MEMORY_STATS messages.
 */
export function publishChartWebViewMemoryStats(payload: Record<string, unknown>): void {
  if (pendingProbes.length === 0) return;

  const snapshot: ChartWebViewMemorySnapshot = {
    mounted: true,
    sampledAtMs: typeof payload.sampledAtMs === 'number' && Number.isFinite(payload.sampledAtMs)
      ? payload.sampledAtMs
      : Date.now(),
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

  drainPendingProbes(snapshot);
}

/**
 * Request memory statistics from the mounted Chart WebView.
 * If no probe is registered (Chart WebView not mounted), resolves immediately with mounted: false.
 * If registered, enqueues a pending resolver with timeout and coalesces concurrent requests
 * so every caller resolves cleanly without leaking hung promises.
 */
export function requestChartWebViewMemoryStats(timeoutMs = 650): Promise<ChartWebViewMemorySnapshot> {
  // No probe registered - Chart WebView not mounted yet
  if (!registeredProbe) {
    return Promise.resolve(createEmptyMemorySnapshot(false));
  }

  return new Promise((resolve) => {
    const shouldInvokeProbe = pendingProbes.length === 0;
    const entry: PendingProbe = {
      resolve,
      timeoutId: setTimeout(() => {
        const idx = pendingProbes.indexOf(entry);
        if (idx !== -1) {
          pendingProbes.splice(idx, 1);
          resolve(createEmptyMemorySnapshot(true));
        }
      }, timeoutMs),
    };

    pendingProbes.push(entry);

    if (!shouldInvokeProbe) {
      return;
    }

    // Invoke the registered probe function once for all coalesced waiters
    try {
      registeredProbe!();
    } catch (_e) {
      // Probe failed - resolve all pending waiters immediately with empty stats
      drainPendingProbes(createEmptyMemorySnapshot(true));
    }
  });
}