/**
 * Pure, zero-RN-dependency symbol & default-override helpers shared by
 * `simulatedBroker.ts` and `symbolSnapshotResolver.ts`.
 */

import type { ReplayBrokerOverrides } from './types';

export const DEFAULT_REPLAY_INITIAL_BALANCE = 10_000;
export const DEFAULT_REPLAY_SPREAD_POINTS = 10;
export const DEFAULT_REPLAY_LEVERAGE = 100;

const KNOWN_ASSETS = [
  'USDT',
  'USDC',
  'BTC',
  'ETH',
  'XAU',
  'XAG',
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'CHF',
  'CAD',
  'AUD',
  'NZD',
] as const;

export function createDefaultReplayOverrides(
  overrides?: Partial<ReplayBrokerOverrides>,
): ReplayBrokerOverrides {
  const initialBalance =
    overrides?.initialBalance !== undefined &&
    Number.isFinite(overrides.initialBalance) &&
    overrides.initialBalance > 0
      ? overrides.initialBalance
      : DEFAULT_REPLAY_INITIAL_BALANCE;

  return {
    initialBalance,
    leverageOverride:
      overrides?.leverageOverride !== undefined ? overrides.leverageOverride : null,
    spreadPointsOverride:
      overrides?.spreadPointsOverride !== undefined ? overrides.spreadPointsOverride : null,
    commissionPerLotOverride:
      overrides?.commissionPerLotOverride !== undefined
        ? overrides.commissionPerLotOverride
        : null,
  };
}

export function parseSymbolBaseQuote(symbol: string): { base: string; quote: string } | null {
  const cleaned = symbol
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (cleaned.length < 6) return null;

  for (const base of KNOWN_ASSETS) {
    if (cleaned.startsWith(base)) {
      const rest = cleaned.slice(base.length);
      for (const quote of KNOWN_ASSETS) {
        if (rest.startsWith(quote)) {
          return { base, quote };
        }
      }
    }
  }

  return {
    base: cleaned.slice(0, 3),
    quote: cleaned.slice(3, 6),
  };
}

export function isCurrencyEquivalent(currency: string, accountCurrency: string): boolean {
  const c = currency.trim().toUpperCase();
  const a = accountCurrency.trim().toUpperCase();
  if (!c || !a) return false;
  if (c === a) return true;
  if (a === 'USD' && (c === 'USDT' || c === 'USDC')) return true;
  if (c === 'USD' && (a === 'USDT' || a === 'USDC')) return true;
  return false;
}
