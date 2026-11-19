// ============================================================================
// FILE: src/market/marketDataSupportSnapshot.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Assembles a single frozen, redacted, in-memory diagnostic snapshot
//   (`getMarketDataSupportSnapshot`) combining:
//     - `generatedAt`: Current wall-clock timestamp (`Date.now()`).
//     - `latency`: Aggregate p50/p95/p99 quote pipeline latency metrics.
//     - `operational`: Live quote socket count and reconnect duration counters.
//     - `events`: Bounded (max 200), secret-redacted market-data telemetry events.
// ============================================================================

// Import operational metrics and redacted telemetry event snapshot getters.
import {
  getMarketDataOperationalMetricsSnapshot,
  getMarketDataTelemetrySnapshot,
} from './marketDataTelemetry';

// Import aggregate quote latency percentiles snapshot getter.
import { getQuoteLatencyMetricsSnapshot } from './quoteLatencyMetrics';

/**
 * Redacted, in-memory support snapshot. It deliberately contains no tokens,
 * URLs with query values, account payloads, or persisted device identifiers.
 */
// Builds and freezes the combined support diagnostics object on demand.
export const getMarketDataSupportSnapshot = () => Object.freeze({
  // Timestamp (ms) when this support snapshot was generated.
  generatedAt: Date.now(),

  // Aggregate quote delivery and row-visibility latency percentiles.
  latency: getQuoteLatencyMetricsSnapshot(),

  // Current live socket count and reconnect operational counters.
  operational: getMarketDataOperationalMetricsSnapshot(),

  // Recent redacted market-data lifecycle events (up to 200).
  events: getMarketDataTelemetrySnapshot(),
});
