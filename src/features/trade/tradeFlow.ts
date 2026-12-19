// =============================================================================
// FILE: src/features/trade/tradeFlow.ts
//
// WHAT THIS FILE DOES (in simple words):
// Small pure helper functions shared across Trade screens: finds a single open
// position by ticket ID, formats friendly names for popular symbols and bulk
// close modes, filters open positions for bulk closing (All, Profitable,
// Losing, Buy, Sell, or by Symbol), and finds opposite-direction Close By pairs.
// =============================================================================

/**
 * Trade Feature Utilities: tradeFlow
 * 
 * Provides helper functions for managing and filtering trade positions,
 * resolving display names for symbols, and retrieving potential hedge
 * candidates for "Close By" operations.
 */

import { PositionItem, QuoteItem } from '../../domain/tradingModels';
import { normalizeSymbol } from '../../domain/symbols';
import { dedupePositionsById } from '../../state/positionsState.helpers';
import { resolveLivePositionEquityPnl } from './livePositionMetrics';

// Looks up a position matching `positionId` (accepting either a single string or route-param array).
export function findPositionById(positions: PositionItem[], positionId?: string | string[]) {
  if (!positionId) return undefined;
  const normalized = Array.isArray(positionId) ? positionId[0] : positionId;
  return positions.find((position) => position.id === normalized);
}

// Returns a human-readable description for well-known symbols, or falls back to the raw symbol code.
export function symbolDisplayName(symbol: string) {
  const map: Record<string, string> = {
    BTCUSD: 'Bitcoin vs US Dollar',
    XAUUSD: 'Gold vs US Dollar',
    MBTUSD: 'Micro Bitcoin vs US Dollar',
  };

  return map[normalizeSymbol(symbol)] ?? symbol;
}

// Maps a bulk-operation mode slug (e.g., 'profitable' or 'symbol:EURUSD') to its screen heading text.
export function bulkModeLabel(mode?: string | string[]) {
  const normalized = Array.isArray(mode) ? mode[0] : mode;
  const symbolPrefix = 'symbol:';

  switch (normalized) {
    case 'all':
      return 'Close All Positions';
    case 'profitable':
      return 'Close Profitable Positions';
    case 'losing':
      return 'Close Losing Positions';
    case 'buy':
      return 'Close Buy Positions';
    case 'sell':
      return 'Close Sell Positions';
    default:
      if (normalized?.startsWith(symbolPrefix)) {
        const symbol = normalized.slice(symbolPrefix.length).trim().replace(/\//g, '');
        return symbol ? `Close ${symbol} Positions` : 'Bulk Operation';
      }
      return 'Bulk Operation';
  }
}

// Filters and deduplicates open positions matching the selected bulk close mode using live P/L when quotes exist.
export function filterPositionsForBulk(
  positions: PositionItem[],
  mode?: string | string[],
  quotes?: Record<string, Partial<QuoteItem> | undefined>,
  accountCurrency?: string | null,
) {
  const normalized = Array.isArray(mode) ? mode[0] : mode;
  const resolvePnl = (position: PositionItem) =>
    resolveLivePositionEquityPnl(position, quotes?.[position.symbol], Date.now(), accountCurrency);

  if (normalized === 'profitable') {
    return dedupePositionsById(positions.filter((position) => resolvePnl(position) > 0));
  }

  if (normalized === 'losing') {
    return dedupePositionsById(positions.filter((position) => resolvePnl(position) < 0));
  }

  if (normalized === 'buy') {
    return dedupePositionsById(positions.filter((position) => position.side === 'buy'));
  }

  if (normalized === 'sell') {
    return dedupePositionsById(positions.filter((position) => position.side === 'sell'));
  }

  if (normalized?.startsWith('symbol:')) {
    const targetSymbol = normalizeSymbol(normalized.replace('symbol:', ''));

    return dedupePositionsById(
      positions.filter((position) => normalizeSymbol(position.symbol) === targetSymbol),
    );
  }

  return dedupePositionsById(positions);
}

// Finds opposite-direction open positions (BUY vs SELL) on the exact same symbol for Close By pairing.
export function positionPairCandidates(positions: PositionItem[], position?: PositionItem) {
  if (!position) return [];
  const targetSymbol = normalizeSymbol(position.symbol);

  return dedupePositionsById(
    positions.filter(
      (candidate) =>
        candidate.id !== position.id &&
        normalizeSymbol(candidate.symbol) === targetSymbol &&
        candidate.side !== position.side,
    ),
  );
}
