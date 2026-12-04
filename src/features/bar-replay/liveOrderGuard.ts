/**
 * NON-NEGOTIABLE Tier-1 Live-Order Kill-Switch.
 *
 * Maintains a synchronous O(1) guard (`activeReplayPanels` + cached boolean
 * `liveTradingBlocked`) that engages IMMEDIATELY inside `openReplay(panelId)`
 * before any UI mounts, and disengages only when `exitReplay()` runs (or on
 * unmount / logout / account switch).
 *
 * Wired synchronously into EVERY real-order egress point:
 * - HTTP REST `/orders`, `/positions`, `/accounts/.../close-all` (`brokerApi.ts`)
 * - Binary TCP fast-order lane (`binaryTcpOrderClient.ts`)
 * - Trading session guard (`tradingAccess.ts`)
 * - Order & Position API facades (before optimistic local store writes)
 * - UI live order controls
 */

export const REPLAY_LIVE_ORDER_BLOCKED_CODE = 'REPLAY_MODE_LIVE_ORDER_BLOCKED' as const;
export const REPLAY_TRADING_DISABLED_TOOLTIP = 'Trading is disabled during replay' as const;

export class ReplayLiveOrderBlockedError extends Error {
  readonly code = REPLAY_LIVE_ORDER_BLOCKED_CODE;
  readonly status = 403 as const;
  readonly retryable = false as const;
  readonly channel: string;

  constructor(channel = 'unknown') {
    super('Live trading is disabled while Bar Replay is active');
    this.name = 'ReplayLiveOrderBlockedError';
    this.channel = channel;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isReplayLiveOrderBlockedError(
  error: unknown,
): error is ReplayLiveOrderBlockedError {
  if (error instanceof ReplayLiveOrderBlockedError) return true;
  if (!error || typeof error !== 'object') return false;
  return (error as { code?: unknown }).code === REPLAY_LIVE_ORDER_BLOCKED_CODE;
}

const activeReplayPanels = new Set<string>();
let liveTradingBlocked = false;

export function registerReplayLiveTradingBlock(panelId: string): void {
  const normalized = String(panelId || 'default').trim() || 'default';
  activeReplayPanels.add(normalized);
  liveTradingBlocked = true;
}

export function unregisterReplayLiveTradingBlock(panelId: string): void {
  const normalized = String(panelId || 'default').trim() || 'default';
  activeReplayPanels.delete(normalized);
  liveTradingBlocked = activeReplayPanels.size > 0;
}

export function clearAllReplayLiveTradingBlocks(): void {
  activeReplayPanels.clear();
  liveTradingBlocked = false;
}

export function isLiveTradingBlockedByReplay(): boolean {
  return liveTradingBlocked;
}

export function getActiveReplayGuardPanels(): readonly string[] {
  return Array.from(activeReplayPanels);
}

/**
 * Synchronous O(1) kill-switch assertion.
 * Throws `ReplayLiveOrderBlockedError` immediately if ANY Bar Replay session is active.
 */
export function assertLiveOrdersAllowed(channel = 'unknown'): void {
  if (liveTradingBlocked) {
    throw new ReplayLiveOrderBlockedError(channel);
  }
}
