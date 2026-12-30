// Pure calculations for the Modify Position sheet: pip steps, preset prices,
// money impact if a level triggers, risk to reward, and short hint text.
// This file has no React Native imports so plain Node tests can import it.

import {
  formatPriceWithDigits,
  isValidSideTowardLower,
  priceToPoints,
  roundLevelOutwardToTick,
} from './protectionMath';
import {
  inferSymbolContractSize,
  resolvePositionPriceToAccountPnlFactor,
} from '../../../utils/currencyConversion';

// Quick preset distances offered in the sheet, measured in pips.
export const PROTECTION_PRESET_PIPS = [10, 25, 50, 100] as const;

// Money and distance preview for one stop loss or take profit level.
export interface ProtectionImpactMetrics {
  pointsFromMarket: number;
  pipsFromMarket: number;
  estAmount: number | null;
  estSign: '+' | '-' | '';
}

// Risk to reward preview when both protection levels are valid.
export interface RiskRewardMetrics {
  ratio: number;
  label: string;
  slShare: number;
  tpShare: number;
}

// Returns the pip step: ten points for two or more digits, else one point.
export function computeProtectionPipStep(
  digits: number | null,
  tickSize?: number | null,
): number {
  const baseStep = tickSize && tickSize > 0
    ? tickSize
    : digits !== null
      ? Math.pow(10, -digits)
      : 0.01;
  return digits !== null && digits >= 2 ? baseStep * 10 : baseStep;
}

// Builds a preset level price a set number of pips from the reference price.
export function computePresetProtectionPrice(params: {
  side: 'BUY' | 'SELL';
  role: 'SL' | 'TP';
  pips: number;
  refPrice: number;
  digits: number | null;
  tickSize?: number | null;
  stopsLevel?: number | null;
}): string | null {
  const { side, role, pips, refPrice, digits, tickSize, stopsLevel } = params;
  if (!(refPrice > 0) || !(pips > 0) || digits === null) {
    return null;
  }
  const pipStep = computeProtectionPipStep(digits, tickSize);
  const minStopsDist = stopsLevel && stopsLevel > 0
    ? stopsLevel * Math.pow(10, -digits)
    : 0;
  const offset = Math.max(pips * pipStep, minStopsDist);
  const towardLower = isValidSideTowardLower(side, role);
  const raw = towardLower ? refPrice - offset : refPrice + offset;
  const rounded = roundLevelOutwardToTick(raw, towardLower, digits, tickSize);
  if (!(rounded > 0)) {
    return null;
  }
  if (towardLower ? !(rounded < refPrice) : !(rounded > refPrice)) {
    return null;
  }
  return formatPriceWithDigits(rounded, digits);
}

// Estimates distance from market and money result if the level triggers.
export function computeProtectionImpact(params: {
  side: 'BUY' | 'SELL';
  role: 'SL' | 'TP';
  targetPrice: number;
  openPrice: number;
  refPrice: number;
  volume: number;
  digits: number | null;
  tickSize?: number | null;
  tickValue?: number | null;
  contractSize?: number | null;
  symbol?: string;
  accountCurrency?: string | null;
}): ProtectionImpactMetrics | null {
  const {
    side,
    targetPrice,
    openPrice,
    refPrice,
    volume,
    digits,
    tickSize,
    tickValue,
    contractSize,
    symbol,
    accountCurrency,
  } = params;
  if (!(targetPrice > 0) || !(refPrice > 0)) {
    return null;
  }
  const pointsFromMarket = priceToPoints(targetPrice, refPrice, digits);
  const pipStep = computeProtectionPipStep(digits, tickSize);
  const pipsFromMarket = pipStep > 0
    ? Math.round((Math.abs(targetPrice - refPrice) / pipStep) * 10) / 10
    : 0;
  const anchor = openPrice > 0 ? openPrice : refPrice;
  const signedDiff = side === 'BUY' ? targetPrice - anchor : anchor - targetPrice;
  let estAmount: number | null = null;
  if (tickSize && tickSize > 0 && tickValue && tickValue > 0 && volume > 0) {
    estAmount = (signedDiff / tickSize) * tickValue * volume;
  } else if (contractSize && contractSize > 0 && volume > 0) {
    // Crypto safety: a generic backend default (100 / 100000) must never be
    // trusted for BTC/ETH-style symbols — inferSymbolContractSize clamps
    // explicit crypto sizes > 1 coin down to 1 coin per lot.
    const effectiveContractSize = symbol
      ? inferSymbolContractSize(symbol, contractSize)
      : contractSize;
    const quoteAmount = signedDiff * effectiveContractSize * volume;
    const isJpyQuoted = symbol?.toUpperCase().endsWith('JPY') && refPrice > 0;
    estAmount = isJpyQuoted ? quoteAmount / refPrice : quoteAmount;
  } else if (symbol && volume > 0 && Boolean(accountCurrency)) {
    // Fallback for pending orders / symbols whose quote hasn't delivered tickValue
    // or contractSize yet: resolve converted account-currency P&L factor so pending
    // SL/TP previews still show USD impact instead of falling back to pips-only.
    const resolved = resolvePositionPriceToAccountPnlFactor({
      symbol,
      volume,
      accountCurrency,
      entryPrice: anchor,
      targetPrice,
    });
    if (resolved && resolved.converted && Number.isFinite(resolved.factor) && resolved.factor > 0) {
      estAmount = signedDiff * resolved.factor;
    }
  }
  const estSign: '+' | '-' | '' = estAmount === null
    ? ''
    : estAmount > 0.004
      ? '+'
      : estAmount < -0.004
        ? '-'
        : '';
  return { pointsFromMarket, pipsFromMarket, estAmount, estSign };
}

// Compares reward distance with risk distance from the anchor price.
export function computeRiskRewardRatio(params: {
  side: 'BUY' | 'SELL';
  anchorPrice: number;
  slPrice: number;
  tpPrice: number;
}): RiskRewardMetrics | null {
  const { side, anchorPrice, slPrice, tpPrice } = params;
  if (!(anchorPrice > 0) || !(slPrice > 0) || !(tpPrice > 0)) {
    return null;
  }
  const risk = side === 'BUY' ? anchorPrice - slPrice : slPrice - anchorPrice;
  const reward = side === 'BUY' ? tpPrice - anchorPrice : anchorPrice - tpPrice;
  if (!(risk > 0) || !(reward > 0)) {
    return null;
  }
  const ratio = reward / risk;
  const total = risk + reward;
  const slShare = Math.min(0.85, Math.max(0.15, risk / total));
  const tpShare = 1 - slShare;
  const label = ratio >= 10 ? `1 : ${Math.round(ratio)}` : `1 : ${ratio.toFixed(1)}`;
  return { ratio, label, slShare, tpShare };
}

// Shortens a long violation message by removing the level and price prefix.
export function formatConciseViolationHint(violation: string | null): string | null {
  if (!violation) {
    return null;
  }
  const match = violation.match(/^(?:SL|TP)\s+[\d,]+(?:\.\d+)?\s+(.*)$/);
  if (!match) {
    return violation;
  }
  const rest = match[1].trim();
  if (!rest) {
    return violation;
  }
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}
