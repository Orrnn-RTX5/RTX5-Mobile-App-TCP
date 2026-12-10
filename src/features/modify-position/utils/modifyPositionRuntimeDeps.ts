// Production adapter that wires the pure Modify Position submit orchestrators
// to the real app: positions/orders APIs, the positions and live-account
// stores, session-scoped query invalidation, and trade feedback sounds.
// This file intentionally touches app stores and network clients; the pure
// orchestrators in modifyPositionSubmission.ts never import any of that.

import type { QueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../api/apiClient';
import { createTradingApiError } from '../../../api/tradingErrors';
import { getCachedInstrumentMeta } from '../../../api/instrumentMeta';
import { positionsApi } from '../../../api/positions';
import { placeMarketOrder as placeMarketOrderApi } from '../../../api/orders/placeMarketOrder';
import {
  listPendingOrders,
  modifyPendingOrder as modifyPendingOrderApi,
  type PendingOrderReadModel,
} from '../../../api/orders/pendingOrders';
import { getCurrentLiveQuoteSnapshot } from '../../../features/quotes/useLiveQuotes';
import { normalizeSymbol } from '../../../domain/symbols';
import type { PositionItem } from '../../../domain/tradingModels';
import { captureActiveBrokerSession } from '../../../state/activeBrokerSession';
import { useLiveAccountState } from '../../../state/liveAccountState';
import { usePositionsState } from '../../../state/positionsState';
import { useTradingState } from '../../../state/tradingState';
import { invalidateSessionQueryRoots } from '../../../query/authenticatedQueryScope';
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
      if (payload.comment !== undefined) {
        // The SL/TP-only fast lane cannot carry a comment, so a comment change
        // goes through the REST modify endpoint with the changed fields only.
        const response = await apiClient(`/positions/${ticketId}`, {
          method: 'PUT',
          headers: {
            accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...(payload.price_sl !== undefined ? { price_sl: payload.price_sl } : {}),
            ...(payload.price_tp !== undefined ? { price_tp: payload.price_tp } : {}),
            comment: payload.comment,
          }),
          replayAfterAuthRefresh: false,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw createTradingApiError(response.status, body);
        }
        return response;
      }

      // Protection-only change: binary fast lane first, REST fallback inside.
      return positionsApi.modifyPosition(
        ticketId,
        {
          ...(payload.price_sl !== undefined ? { price_sl: payload.price_sl } : {}),
          ...(payload.price_tp !== undefined ? { price_tp: payload.price_tp } : {}),
        },
        { expectedSymbol: symbol },
      );
    },

    closePosition: async (ticketId, partialVolume) => {
      if (partialVolume === undefined) {
        return positionsApi.closePosition(ticketId);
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
      return positionsApi.closePositionPartial(ticketId, partialVolume, baseline);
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
        price: payload.price,
        ...(payload.price_limit !== undefined ? { price_limit: payload.price_limit } : {}),
        ...(payload.price_sl !== undefined ? { sl: payload.price_sl } : {}),
        ...(payload.price_tp !== undefined ? { tp: payload.price_tp } : {}),
        ...(payload.time_in_force ? { time_in_force: payload.time_in_force } : {}),
        ...(payload.expiry !== undefined ? { expiry: payload.expiry } : {}),
      }),

    // Reflects the saved protection levels in the open-positions store at once.
    onPatchPositionLocal: (ticketId, patch) => {
      usePositionsState.getState().patchPositionProtection(ticketId, {
        ...(patch.sl !== undefined ? { sl: patch.sl } : {}),
        ...(patch.tp !== undefined ? { tp: patch.tp } : {}),
      });
    },

    // Shrinks the stored position and frees the matching share of its margin.
    onCommitPartialCloseLocal: (ticketId, remainingVolume) => {
      const positionsState = usePositionsState.getState();
      const item =
        positionsState.positions.find(
          (position) => String(position.id) === String(ticketId),
        ) ?? positionsState.positionSnapshots[String(ticketId)];
      if (!item) {
        return;
      }

      const margin =
        typeof item.margin === 'number' && Number.isFinite(item.margin)
          ? item.margin
          : null;
      const marginRatio =
        margin !== null && item.volume > 0 ? remainingVolume / item.volume : null;
      const nextMargin =
        margin !== null && marginRatio !== null ? margin * marginRatio : null;
      const freedMargin =
        margin !== null && nextMargin !== null
          ? Math.max(0, margin - nextMargin)
          : null;

      positionsState.commitPartialPositionClose(ticketId, remainingVolume);

      if (freedMargin !== null && Number.isFinite(freedMargin)) {
        useLiveAccountState
          .getState()
          .applyOptimisticCloseBalanceDelta(0, { freedMargin });
      }
    },

    // Confirmed full close: tombstone for 60s and remove from the store.
    onTombstoneFullCloseLocal: (ticketId) => {
      usePositionsState.getState().finishOptimisticClose(ticketId);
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
