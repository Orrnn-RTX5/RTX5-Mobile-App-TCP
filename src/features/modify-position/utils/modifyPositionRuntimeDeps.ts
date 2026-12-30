// Production adapter that wires the pure Modify Position submit orchestrators
// to the real app: positions/orders APIs, the positions and live-account
// stores, session-scoped query invalidation, and trade feedback sounds.
// This file intentionally touches app stores and network clients; the pure
// orchestrators in modifyPositionSubmission.ts never import any of that.

import { unstable_batchedUpdates } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../api/apiClient';
import { assertActiveExistingPositionSltpAllowed } from '../../../api/sltpCapabilityGuard';
import { createTradingApiError } from '../../../api/tradingErrors';
import { assertLiveOrdersAllowed } from '../../bar-replay/liveOrderGuard';
import {
  recordModifyPositionGatewayLatency,
  recordModifyPositionJournalFailure,
  recordModifyPositionJournalRequest,
  recordModifyPositionJournalSuccess,
} from '../../../state/terminalJournalState';
import { getApiLatencyNow } from '../../../utils/apiLatency';
import { getCachedInstrumentMeta } from '../../../api/instrumentMeta';
import { positionsApi, type ClosePositionResponse } from '../../../api/positions';
import { placeMarketOrder as placeMarketOrderApi } from '../../../api/orders/placeMarketOrder';
import {
  cancelPendingOrder as cancelPendingOrderApi,
  listPendingOrders,
  modifyPendingOrder as modifyPendingOrderApi,
  type PendingOrderReadModel,
} from '../../../api/orders/pendingOrders';
import { getCurrentLiveQuoteSnapshot } from '../../../features/quotes/useLiveQuotes';
import { normalizeSymbol } from '../../../domain/symbols';
import type { PositionItem } from '../../../domain/tradingModels';
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  captureActiveBrokerSessionProvenance,
} from '../../../state/activeBrokerSession';
import { removePendingOrder } from '../../../state/pendingOrdersState';
import { markOptimisticCloseConfirmed, useLiveAccountState } from '../../../state/liveAccountState';
import { isRenderablePositionSymbol } from '../../../state/positionsMapper';
import { usePositionsState } from '../../../state/positionsState';
import { beginProtectedPositionsMutation } from '../../../state/positionsMutationBarrier';
import { useTradingState } from '../../../state/tradingState';
import { invalidateSessionQueryRoots } from '../../../query/authenticatedQueryScope';
import {
  applyAuthoritativeCloseResponseMetrics,
  applyImmediateCloseBalanceDelta,
  computeRemainingOpenEquityFloating,
  computeRemainingOpenFloating,
  extractConfirmedCloseMetrics,
  resolveCurrentAccountLeverage,
  splitGrossTradeProfit,
  syncAuthoritativeAccountSummaryAfterClose,
} from '../../trade/closePositionFlow';
import {
  resolveLivePositionEquityPnl,
  resolveLivePositionMargin,
  resolveLivePositionPnl,
  resolveLivePositionPrice,
} from '../../trade/livePositionMetrics';
import type { ModifyPositionTarget, PendingExpiryMode } from '../types';
import { readTradeValidationQuote } from './protectionMath';
import { playTradeExecutionSound, triggerWarningHaptic } from './hapticsAndSound';
import type {
  ModifyPositionSubmissionDeps,
  SessionGuard,
} from './modifyPositionSubmission';

// Parses the broker catalog stops level (sent as text) into a safe number.
function parseStopsLevel(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

// Reads the catalog precision fields for one symbol, keeping only defined ones.
function readBrokerMetaFields(symbol: string): Partial<ModifyPositionTarget> {
  const meta = getCachedInstrumentMeta(symbol);
  if (!meta) {
    return {};
  }
  const stopsLevel = parseStopsLevel(meta.stopsLevel);
  return {
    ...(meta.digits !== undefined ? { digits: meta.digits } : {}),
    ...(meta.tickSize !== undefined ? { tickSize: meta.tickSize } : {}),
    ...(meta.tickValue !== undefined ? { tickValue: meta.tickValue } : {}),
    ...(stopsLevel !== undefined ? { stopsLevel } : {}),
    ...(meta.stepVolume !== undefined ? { volumeStep: meta.stepVolume } : {}),
    ...(meta.minVolume !== undefined ? { minVolume: meta.minVolume } : {}),
    ...(meta.maxVolume !== undefined ? { maxVolume: meta.maxVolume } : {}),
    ...(meta.contractSize !== undefined ? { contractSize: meta.contractSize } : {}),
    ...(meta.name !== undefined ? { description: meta.name } : {}),
  };
}

// Parses an exact decimal string from a pending-order row, or returns null.
function parseDecimalString(value: string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

// Maps a pending order expiry mode onto the dialog's three expiry modes.
function mapPendingTimeInForce(
  value: PendingOrderReadModel['timeInForce'],
): PendingExpiryMode {
  switch (value) {
    case 'DAY':
      return 'DAY';
    case 'GTD':
    case 'SPECIFIED_DAY':
      return 'GTD';
    default:
      return 'GTC';
  }
}

// Converts one open-position list row into the dialog's edit target.
export function positionItemToModifyTarget(item: PositionItem): ModifyPositionTarget {
  const stateVersion =
    item.stateVersion !== undefined ? Number(item.stateVersion) : Number.NaN;
  return {
    id: Number(item.id),
    symbol: item.symbol,
    side: item.side === 'buy' ? 'BUY' : 'SELL',
    volume: item.volume,
    openPrice: item.openPrice,
    sl: item.sl ?? 0,
    tp: item.tp ?? 0,
    ...readBrokerMetaFields(item.symbol),
    ...(item.contractSize !== undefined ? { contractSize: item.contractSize } : {}),
    ...(Number.isFinite(stateVersion) ? { stateVersion } : {}),
    ...(Number.isFinite(item.pnl)
      ? { pnl: item.pnl - (Number.isFinite(item.commission) ? (item.commission ?? 0) : 0) }
      : {}),
    ...(item.pnlReported !== undefined ? { pnlReported: item.pnlReported } : {}),
    ...(Number.isFinite(item.swap) ? { swap: item.swap } : {}),
    ...(Number.isFinite(item.currentPrice) && item.currentPrice > 0 ? { currentPrice: item.currentPrice } : {}),
  };
}

// Converts one pending-order list row into the dialog's edit target.
export function pendingOrderToModifyTarget(
  order: PendingOrderReadModel,
): ModifyPositionTarget {
  const stateVersion =
    order.stateVersion !== null && order.stateVersion !== undefined
      ? Number(order.stateVersion)
      : Number.NaN;
  return {
    id: order.ticket,
    symbol: order.symbol,
    side: order.type.startsWith('buy') ? 'BUY' : 'SELL',
    orderType: order.type,
    volume: parseDecimalString(order.volume) ?? 0,
    openPrice: parseDecimalString(order.price) ?? 0,
    limitPrice: parseDecimalString(order.priceLimit),
    sl: parseDecimalString(order.sl) ?? 0,
    tp: parseDecimalString(order.tp) ?? 0,
    expiry: order.expiry ?? null,
    timeInForce: mapPendingTimeInForce(order.timeInForce),
    ...readBrokerMetaFields(order.symbol),
    ...(order.comment !== null && order.comment !== undefined
      ? { comment: order.comment }
      : {}),
    ...(Number.isFinite(stateVersion) ? { stateVersion } : {}),
  };
}

// Snapshot of the session identity captured when the dialog opens.
export interface DialogSessionSnapshot {
  sessionScope: string;
  accountId: string;
  isAuthenticated: boolean;
}

// Captures the active broker session identity for later stale-session checks.
export function captureDialogSessionSnapshot(): DialogSessionSnapshot {
  const capture = captureActiveBrokerSession();
  return {
    sessionScope: capture?.session.cacheNamespace ?? '',
    accountId: capture?.session.accountLogin ?? '',
    isAuthenticated: Boolean(capture?.credentials.accessToken),
  };
}

// True only when the captured identity still matches the active session.
export function isDialogSessionSnapshotCurrent(
  captured: DialogSessionSnapshot,
): boolean {
  const current = captureDialogSessionSnapshot();
  return (
    current.sessionScope === captured.sessionScope &&
    current.accountId === captured.accountId &&
    current.isAuthenticated === captured.isAuthenticated
  );
}

// Builds the production deps: real APIs, real stores, real feedback helpers.
export function createProductionModifyPositionDeps(options: {
  isSessionCurrent: SessionGuard;
  queryClient?: QueryClient | null;
}): ModifyPositionSubmissionDeps {
  const { queryClient } = options;

  return {
    isSessionCurrent: options.isSessionCurrent,

    // Freshest executable quote first, trading-state quote as the fallback.
    getFreshValidationQuote: (symbol) => {
      const liveQuote = readTradeValidationQuote(getCurrentLiveQuoteSnapshot(symbol));
      if (liveQuote !== null) {
        return liveQuote;
      }
      const quote = useTradingState.getState().quotes[normalizeSymbol(symbol)];
      return readTradeValidationQuote(quote);
    },

    modifyPosition: async (ticketId, payload, symbol) => {
      const releaseMutationBarrier = beginProtectedPositionsMutation();
      try {
        if (payload.comment !== undefined) {
          // Defense in depth: enforce bar-replay kill-switch, SL/TP capability gate,
          // and Terminal Journal recording on comment-bearing REST modify calls too.
          assertLiveOrdersAllowed('positions:modifyPosition');
          assertActiveExistingPositionSltpAllowed();
          const requestPayload = {
            ...(payload.price_sl !== undefined ? { price_sl: payload.price_sl } : {}),
            ...(payload.price_tp !== undefined ? { price_tp: payload.price_tp } : {}),
            comment: payload.comment,
          };
          const ticketKey = String(ticketId);
          recordModifyPositionJournalRequest(ticketKey, requestPayload);
          let failureRecorded = false;
          const sentAtMs = getApiLatencyNow();

          try {
            // The SL/TP-only fast lane cannot carry a comment, so a comment change
            // goes through the REST modify endpoint with the changed fields only.
            const response = await apiClient(`/positions/${ticketId}`, {
              method: 'PUT',
              headers: {
                accept: 'application/json',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(requestPayload),
              replayAfterAuthRefresh: false,
            });
            recordModifyPositionGatewayLatency(ticketKey, getApiLatencyNow() - sentAtMs);
            if (!response.ok) {
              const body = await response.json().catch(() => ({}));
              const error = createTradingApiError(response.status, body);
              failureRecorded = true;
              recordModifyPositionJournalFailure(ticketKey, requestPayload, error);
              throw error;
            }
            const ackBody =
              typeof response.clone === 'function'
                ? await response.clone().json().catch(() => undefined)
                : undefined;
            recordModifyPositionJournalSuccess(
              ticketKey,
              requestPayload,
              ackBody && typeof ackBody === 'object' ? ackBody : undefined,
            );
            return response;
          } catch (error) {
            if (!failureRecorded) {
              recordModifyPositionJournalFailure(ticketKey, requestPayload, error);
            }
            throw error;
          }
        }

        // Protection-only change: binary fast lane first, REST fallback inside.
        const submitProtectionOnly = () => {
          return positionsApi.modifyPosition(
            ticketId,
            {
              ...(payload.price_sl !== undefined ? { price_sl: payload.price_sl } : {}),
              ...(payload.price_tp !== undefined ? { price_tp: payload.price_tp } : {}),
            },
            { expectedSymbol: symbol },
          );
        };
        return await submitProtectionOnly();
      } finally {
        releaseMutationBarrier();
      }
    },

    closePosition: async (ticketId, partialVolume) => {
      const releaseMutationBarrier = beginProtectedPositionsMutation();
      try {
        if (partialVolume === undefined) {
          return await positionsApi.closePosition(ticketId);
        }
        // Pass the current position snapshot as the reconciliation baseline so
        // a partial close can be matched against the volume we started from.
        const positionsState = usePositionsState.getState();
        const current =
          positionsState.positions.find(
            (position) => String(position.id) === String(ticketId),
          ) ?? positionsState.positionSnapshots[String(ticketId)];
        const stateVersion =
          current?.stateVersion !== undefined ? Number(current.stateVersion) : Number.NaN;
        const baseline = current
          ? {
              volume: current.volume,
              ...(Number.isFinite(stateVersion) ? { stateVersion } : {}),
            }
          : undefined;
        return await positionsApi.closePositionPartial(ticketId, partialVolume, baseline);
      } finally {
        releaseMutationBarrier();
      }
    },

    placeMarketOrder: async (payload) => {
      const accountLogin = captureActiveBrokerSession()?.session.accountLogin ?? '';
      return placeMarketOrderApi({
        account_login: Number(accountLogin) || accountLogin,
        symbol: payload.symbol,
        side: payload.side === 'BUY' ? 'buy' : 'sell',
        volume: payload.volume,
        // Only the canonical sl/tp names may be sent here. Sending both the
        // canonical and the older price_sl/price_tp names is rejected.
        ...(payload.price_sl ? { sl: payload.price_sl } : {}),
        ...(payload.price_tp ? { tp: payload.price_tp } : {}),
        ...(payload.comment ? { comment: payload.comment } : {}),
      });
    },

    modifyPendingOrder: async (ticketId, payload) =>
      modifyPendingOrderApi(ticketId, {
        ...(payload.price !== undefined ? { price: payload.price } : {}),
        ...(payload.price_limit !== undefined ? { price_limit: payload.price_limit } : {}),
        ...(payload.price_sl !== undefined ? { sl: payload.price_sl === 0 ? null : payload.price_sl } : {}),
        ...(payload.price_tp !== undefined ? { tp: payload.price_tp === 0 ? null : payload.price_tp } : {}),
        ...(payload.time_in_force ? { time_in_force: payload.time_in_force } : {}),
        ...(payload.expiry !== undefined ? { expiry: payload.expiry } : {}),
      }),

    cancelPendingOrder: async (ticketId) => cancelPendingOrderApi(ticketId),

    onRemovePendingOrderLocal: (ticketId) => {
      const owner = captureActiveBrokerSessionOwnerStamp();
      if (owner) {
        removePendingOrder(owner, ticketId);
      }
    },

    // Reflects the saved protection levels in the open-positions store at once.
    onPatchPositionLocal: (ticketId, patch) => {
      usePositionsState.getState().patchPositionProtection(ticketId, {
        ...(patch.sl !== undefined ? { sl: patch.sl } : {}),
        ...(patch.tp !== undefined ? { tp: patch.tp } : {}),
      });
    },

    // Shrinks the stored position and immediately settles realized P/L + freed margin
    // for the closed slice across liveAccountState, tradingState, and accountSummary.
    onCommitPartialCloseLocal: (ticketId, remainingVolume, closeResponse) => {
      const positionsState = usePositionsState.getState();
      const item =
        positionsState.positions.find(
          (position) => String(position.id) === String(ticketId),
        ) ?? positionsState.positionSnapshots[String(ticketId)];
      if (!item) {
        return;
      }

      const provenance = captureActiveBrokerSessionProvenance();
      const accountLogin = provenance?.identity.accountLogin;
      const cacheNamespace = provenance?.cacheNamespace;
      const liveQuote = getCurrentLiveQuoteSnapshot(item.symbol);
      const closedFraction =
        item.volume > 0
          ? Math.max(0, Math.min(1, (item.volume - remainingVolume) / item.volume))
          : 0;
      const leverage = resolveCurrentAccountLeverage(cacheNamespace, accountLogin);
      const totalMargin = resolveLivePositionMargin(item, liveQuote, leverage);
      const freedMargin =
        Number.isFinite(totalMargin) && totalMargin > 0
          ? Math.max(0, totalMargin * closedFraction)
          : 0;

      const resp =
        closeResponse && typeof closeResponse === 'object'
          ? (closeResponse as ClosePositionResponse)
          : undefined;
      const respProfit =
        typeof resp?.profit === 'number' && Number.isFinite(resp.profit)
          ? resp.profit
          : undefined;
      const respSwap =
        typeof resp?.swap === 'number' && Number.isFinite(resp.swap)
          ? resp.swap
          : Number.isFinite(item.swap)
            ? item.swap * closedFraction
            : 0;
      const exitCommission =
        typeof resp?.commission === 'number' && Number.isFinite(resp.commission)
          ? resp.commission
          : 0;
      const respFee =
        typeof resp?.fee === 'number' && Number.isFinite(resp.fee)
          ? resp.fee
          : 0;
      const accountCurrency = useLiveAccountState.getState().currency;
      const fallbackSliceDelta = resolveLivePositionEquityPnl(item, liveQuote, Date.now(), accountCurrency) * closedFraction;
      const realizedBalanceDelta =
        respProfit !== undefined
          ? respProfit + respSwap + exitCommission + respFee
          : Number.isFinite(fallbackSliceDelta)
            ? fallbackSliceDelta
            : 0;

      const runBatched = (fn: () => void) => {
        if (typeof unstable_batchedUpdates === 'function') {
          unstable_batchedUpdates(fn);
        } else {
          fn();
        }
      };

      let appliedDirectResponseMetrics = false;
      runBatched(() => {
        positionsState.commitPartialPositionClose(ticketId, remainingVolume);
        const remainingPositions = usePositionsState
          .getState()
          .positions.filter((position) => isRenderablePositionSymbol(position.symbol));
        appliedDirectResponseMetrics = applyAuthoritativeCloseResponseMetrics(resp, {
          cacheNamespace,
          accountLogin,
          ticketIds: [ticketId],
        });
        if (!appliedDirectResponseMetrics) {
          applyImmediateCloseBalanceDelta(realizedBalanceDelta, {
            remainingOpenPositions: remainingPositions.length,
            freedMargin,
            remainingFloating: computeRemainingOpenFloating(remainingPositions),
            remainingEquityFloating: computeRemainingOpenEquityFloating(remainingPositions),
            ticketIds: [ticketId],
            cacheNamespace,
            accountLogin,
          });
          markOptimisticCloseConfirmed([ticketId], {
            expectedFlat: remainingPositions.length === 0,
          });
        }
      });

      if (provenance && !appliedDirectResponseMetrics) {
        syncAuthoritativeAccountSummaryAfterClose(provenance, accountLogin, {
          bypassInFlight: true,
          ticketIds: [ticketId],
        });
      }
    },

    // Confirmed full close: settle realized balance/equity/margin delta immediately,
    // tombstone for 60s, remove from the store, and sync authoritative account metrics.
    onTombstoneFullCloseLocal: (ticketId, closeResponse) => {
      const positionsState = usePositionsState.getState();
      const item =
        positionsState.positions.find(
          (position) => String(position.id) === String(ticketId),
        ) ?? positionsState.positionSnapshots[String(ticketId)];
      const provenance = captureActiveBrokerSessionProvenance();
      const accountLogin = provenance?.identity.accountLogin;
      const cacheNamespace = provenance?.cacheNamespace;

      const runBatched = (fn: () => void) => {
        if (typeof unstable_batchedUpdates === 'function') {
          unstable_batchedUpdates(fn);
        } else {
          fn();
        }
      };

      const resp =
        closeResponse && typeof closeResponse === 'object'
          ? (closeResponse as ClosePositionResponse)
          : undefined;

      if (!item) {
        let appliedDirect = false;
        runBatched(() => {
          positionsState.finishOptimisticClose(ticketId);
          appliedDirect = applyAuthoritativeCloseResponseMetrics(resp, {
            cacheNamespace,
            accountLogin,
            ticketIds: [ticketId],
          });
        });
        if (provenance && !appliedDirect) {
          syncAuthoritativeAccountSummaryAfterClose(provenance, accountLogin, {
            bypassInFlight: true,
            ticketIds: [ticketId],
          });
        }
        return;
      }

      const liveQuote = getCurrentLiveQuoteSnapshot(item.symbol);
      const fallbackClosePrice = resolveLivePositionPrice(item, liveQuote);
      const confirmed = extractConfirmedCloseMetrics(
        item,
        resp,
        Number.isFinite(fallbackClosePrice) && fallbackClosePrice > 0
          ? fallbackClosePrice
          : undefined,
      );
      const accountCurrency = useLiveAccountState.getState().currency;
      const fallbackNetPnl = resolveLivePositionPnl(item, liveQuote, Date.now(), accountCurrency);
      const fallbackBalanceDelta = resolveLivePositionEquityPnl(item, liveQuote, Date.now(), accountCurrency);
      const { grossProfit: fallbackGrossProfit } = splitGrossTradeProfit(item, fallbackNetPnl);
      const balanceDelta =
        confirmed.settledNetPnl ??
        (Number.isFinite(fallbackBalanceDelta) ? fallbackBalanceDelta : 0);
      const leverage = resolveCurrentAccountLeverage(cacheNamespace, accountLogin);
      const freedMargin = resolveLivePositionMargin(item, liveQuote, leverage);

      let appliedDirectResponseMetrics = false;
      runBatched(() => {
        positionsState.recordClosedPosition(item, {
          closePrice: confirmed.closePrice,
          profit: confirmed.grossProfit ?? fallbackGrossProfit,
          swap: confirmed.swap,
          commission: confirmed.commission,
          fee: confirmed.fee,
          dealTicket: confirmed.dealTicket,
          orderTicket: confirmed.orderTicket,
          closeTimeSeconds: confirmed.closeTimeSeconds,
          accountLogin,
        });
        positionsState.finishOptimisticClose(ticketId);
        const remainingPositions = usePositionsState
          .getState()
          .positions.filter((position) => isRenderablePositionSymbol(position.symbol));
        appliedDirectResponseMetrics = applyAuthoritativeCloseResponseMetrics(resp, {
          cacheNamespace,
          accountLogin,
          ticketIds: [ticketId],
        });
        if (!appliedDirectResponseMetrics) {
          applyImmediateCloseBalanceDelta(balanceDelta, {
            remainingOpenPositions: remainingPositions.length,
            freedMargin,
            remainingFloating: computeRemainingOpenFloating(remainingPositions),
            remainingEquityFloating: computeRemainingOpenEquityFloating(remainingPositions),
            ticketIds: [ticketId],
            cacheNamespace,
            accountLogin,
          });
          markOptimisticCloseConfirmed([ticketId], {
            expectedFlat: remainingPositions.length === 0,
          });
        }
      });

      if (provenance && !appliedDirectResponseMetrics) {
        syncAuthoritativeAccountSummaryAfterClose(provenance, accountLogin, {
          bypassInFlight: true,
          ticketIds: [ticketId],
        });
      }
    },

    // Broker says the position is gone (404): remove without tombstoning.
    onRemovePositionLocal: (ticketId) => {
      usePositionsState.getState().removePosition(ticketId);
    },

    onRefreshPositions: () => {
      const accountLogin = captureActiveBrokerSession()?.session.accountLogin;
      if (accountLogin) {
        void usePositionsState
          .getState()
          .refreshPositions(accountLogin)
          .catch(() => undefined);
      }
    },

    onRefreshPendingOrders: () => {
      void listPendingOrders().catch(() => undefined);
    },

    onRefreshHistory: () => {
      const cacheNamespace = captureActiveBrokerSession()?.session.cacheNamespace;
      if (queryClient && cacheNamespace) {
        void invalidateSessionQueryRoots(queryClient, cacheNamespace, [
          'positionHistory',
          'accountDeals',
        ]).catch(() => undefined);
      }
    },

    onFeedbackSuccess: (side) => {
      playTradeExecutionSound(side);
    },

    onFeedbackWarning: () => {
      triggerWarningHaptic();
    },
  };
}
