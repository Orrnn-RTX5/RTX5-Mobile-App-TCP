// =============================================================================
// FILE: src/services/connectionNetworkRescan.ts
// PURPOSE: Implements the "Network Rescan" button action from the Connection
//   Details sheet: cleanly reconnects active trading/quote WebSockets and
//   immediately refreshes `/api/tcp-client/status`.
// =============================================================================

import { brokerRealtimeService } from '../api/ws/BrokerRealtimeService';
import { orrnnDemoPublicMarketSocket } from '../api/ws/orrnnDemoPublicMarketSocket';
import { quotesWsService } from '../api/ws/quotesSocket';
import { wsService } from '../api/ws/socket';
import { captureActiveBrokerSession } from '../state/activeBrokerSession';
import { probeGatewayLatencyOnce } from '../state/connectionLatency';
import { getPublicBrokerContext } from '../state/publicBrokerContext';
import { useConnectionTelemetryStore } from '../state/useConnectionTelemetryStore';

const MODERN_TRADE_WS_V2_OR_LOOPBACK_PATTERN =
  /(?:\/ws\/v2(?:$|[/?#])|^wss?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$))/i;

/**
 * Returns `true` only when the active session uses a legacy non-v2, non-loopback
 * trading WebSocket endpoint. Modern `/ws/v2` and embedded loopback sessions are
 * served exclusively by `brokerRealtimeService`, so reconnecting legacy `wsService`
 * would open a redundant idle socket.
 */
export function shouldRescanLegacyTradingSocket(
  tradeWsBase: string | null | undefined,
): boolean {
  const normalized = String(tradeWsBase ?? '').trim();
  if (!normalized) {
    return false;
  }
  return !MODERN_TRADE_WS_V2_OR_LOOPBACK_PATTERN.test(normalized);
}

/**
 * Forces a clean transport rescan:
 * 1. Resets stale WS latency & marks connection as `reconnecting`.
 * 2. Reconnects authenticated sockets (`brokerRealtimeService`, `quotesWsService`,
 *    and legacy `wsService` only for non-v2 fallback endpoints) OR guest public
 *    demo market socket (`orrnnDemoPublicMarketSocket`).
 * 3. Immediately probes `/api/tcp-client/status` for fresh wire RTT.
 */
export function performConnectionNetworkRescan(): void {
  const telemetry = useConnectionTelemetryStore.getState();
  telemetry.resetWsLatency();
  telemetry.setStale(false);
  if (telemetry.isOnline) {
    telemetry.setConnectionState('reconnecting');
  }

  const activeSession = captureActiveBrokerSession();
  if (activeSession) {
    try {
      brokerRealtimeService.reconnect();
    } catch {
      // Best-effort rescan.
    }

    try {
      quotesWsService.connect();
    } catch {
      // Best-effort rescan.
    }

    if (shouldRescanLegacyTradingSocket(activeSession.session?.tradeWsBase)) {
      try {
        wsService.connect();
      } catch {
        // Best-effort rescan.
      }
    }
  } else if (getPublicBrokerContext()) {
    try {
      orrnnDemoPublicMarketSocket.rescan();
    } catch {
      // Best-effort rescan.
    }
  }

  void probeGatewayLatencyOnce();
}
