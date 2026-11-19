// =============================================================================
// FILE: src/features/trade/exposure.ts
//
// WHAT THIS FILE DOES (in simple words):
// Calculates a trader's portfolio "exposure" — a breakdown showing how much of
// each currency or asset (plus available cash) the account is currently exposed
// to across all open positions, and what percentage is Long (buying) vs Short
// (selling). This powers the Exposure breakdown view on the Trade screen.
//
// HOW IT WORKS:
// 1. Looks up each open position's base asset (e.g., EUR for EURUSD) and its
//    exact contract size from backend position data or the broker's instrument
//    catalog. Following the white-label rule, if no explicit contract size is
//    provided by the backend, that position is skipped rather than guessed.
// 2. Sums signed volume, units, notional value, and margin per base asset
//    (positive for BUY/LONG, negative for SELL/SHORT) so opposite positions on
//    the same asset naturally net against each other.
// 3. Appends a cash row for the account currency and computes overall Long %
//    and Short % shares of total exposure.
//
// WORDS USED:
// - Exposure: How much financial value in each asset a trader currently holds.
// - Base asset / Base currency: The first asset in a trading pair (e.g., `EUR`
//   in `EURUSD`, or `XAU` in `XAUUSD`).
// - Contract size: How many units of the asset equal 1.00 lot (e.g., 100,000
//   units for standard forex, 100 oz for gold — always taken from the broker).
// - Lot / Volume: The trade size multiplier (e.g., 0.10 lots).
// - Signed notional value: Total market value of a position (`direction *
//   volume * contractSize * currentPrice`).
// - Leverage: Multiplier allowing a trader to control a larger trade with less
//   margin deposit (e.g., 100 means 1:100 leverage, so margin = notional / 100).
// - LONG / SHORT / FLAT: Net buying exposure, net selling exposure, or neutral.
// =============================================================================

import { readBackendNumber, resolveAccountCurrency } from '../../utils/accountCurrency';
import { resolveTradeAccountMetrics } from '../../utils/accountMetrics';

// Single asset (or cash) row displayed in the Exposure breakdown table.
export interface ExposureAssetRow {
  asset: string;
  volume: number;
  signedUnits: number;
  signedNotional: number;
  marginValue: number;
  netExposurePercent: number;
  side: 'LONG' | 'SHORT' | 'FLAT';
  isCash: boolean;
}

// Complete portfolio exposure summary returned for the Trade screen Exposure view.
export interface AccountExposureSummary {
  rows: ExposureAssetRow[];
  cashRow: ExposureAssetRow | null;
  cashBasis: number;
  longValue: number;
  shortValue: number;
  longPercent: number;
  shortPercent: number;
  totalAbsExposure: number;
}

// Subset of broker instrument metadata used to look up base currency and contract size.
export interface InstrumentCatalogEntry {
  symbol?: string;
  base_currency?: string;
  baseCurrency?: string;
  contract_size?: number | string;
  contractSize?: number | string;
}

// Inputs required to calculate account-wide exposure across open positions and free cash.
export interface CalculateAccountExposureInput {
  positions: readonly any[] | null | undefined;
  account: any;
  contractSizesBySymbol?: ReadonlyMap<string, number> | Record<string, number>;
  baseCurrenciesBySymbol?: ReadonlyMap<string, string> | Record<string, string>;
  instruments?: readonly InstrumentCatalogEntry[] | null;
}

// Reads a numeric value from either a Map or a plain object dictionary by key.
const lookupMapOrRecordNumber = (
  source: ReadonlyMap<string, number> | Record<string, number> | undefined,
  key: string,
): number | undefined => {
  if (!source || !key) return undefined;
  if (typeof (source as ReadonlyMap<string, number>).get === 'function') {
    const val = (source as ReadonlyMap<string, number>).get(key);
    return readBackendNumber(val);
  }

  return readBackendNumber((source as Record<string, unknown>)[key]);
};

// Reads and uppercases a non-empty string value from either a Map or a plain object dictionary.
const lookupMapOrRecordString = (
  source: ReadonlyMap<string, string> | Record<string, string> | undefined,
  key: string,
): string | undefined => {
  if (!source || !key) return undefined;
  if (typeof (source as ReadonlyMap<string, string>).get === 'function') {
    const val = (source as ReadonlyMap<string, string>).get(key);
    return typeof val === 'string' && val.trim() ? val.trim().toUpperCase() : undefined;
  }

  const val = (source as Record<string, unknown>)[key];

  return typeof val === 'string' && val.trim() ? val.trim().toUpperCase() : undefined;
};

// Determines which base asset (e.g., 'EUR', 'XAU', 'BTC') a position exposes
// the account to, checking position metadata, symbol maps, then symbol text.
export const extractPositionBaseAsset = (
  position: any,
  baseCurrenciesBySymbol?: ReadonlyMap<string, string> | Record<string, string>,
  instrumentsBySymbol?: ReadonlyMap<string, InstrumentCatalogEntry>,
): string | null => {
  // Prefer an explicit base currency directly attached to the position object.
  const directBase = position?.base_currency ?? position?.baseCurrency;
  if (typeof directBase === 'string' && directBase.trim()) {
    return directBase.trim().toUpperCase();
  }

  const rawSymbol = String(position?.symbol ?? '').trim().toUpperCase();
  if (!rawSymbol) return null;

  // Next, check the lookup map or instrument catalog for the symbol's base currency.
  const catalogBase =
    lookupMapOrRecordString(baseCurrenciesBySymbol, rawSymbol) ??
    instrumentsBySymbol?.get(rawSymbol)?.base_currency?.trim().toUpperCase() ??
    instrumentsBySymbol?.get(rawSymbol)?.baseCurrency?.trim().toUpperCase();

  if (catalogBase) {
    return catalogBase;
  }

  // Fallback: strip broker suffixes (like ".pro" or "-m") and infer from standard 6-letter FX pairs.
  const cleaned = rawSymbol.replace(/[._/-].*$/, '');
  if (/^[A-Z]{6}/.test(cleaned)) {
    return cleaned.slice(0, 3);
  }

  if (/^[A-Z0-9]{3,10}$/.test(cleaned)) {
    return cleaned;
  }

  return null;
};

// Looks up the exact contract size provided by the backend or instrument
// catalog. Returns null instead of guessing when the broker did not send one.
export const resolveExplicitContractSize = (
  position: any,
  contractSizesBySymbol?: ReadonlyMap<string, number> | Record<string, number>,
  instrumentsBySymbol?: ReadonlyMap<string, InstrumentCatalogEntry>,
): number | null => {
  const direct = readBackendNumber(position?.contractSize ?? position?.contract_size);
  if (direct !== undefined && direct > 0) {
    return direct;
  }

  const symbolKey = String(position?.symbol ?? '').trim().toUpperCase();
  if (!symbolKey) return null;

  const fromMap = lookupMapOrRecordNumber(contractSizesBySymbol, symbolKey);
  if (fromMap !== undefined && fromMap > 0) {
    return fromMap;
  }

  const instrument = instrumentsBySymbol?.get(symbolKey);
  if (instrument) {
    const fromInstrument = readBackendNumber(instrument.contractSize ?? instrument.contract_size);
    if (fromInstrument !== undefined && fromInstrument > 0) {
      return fromInstrument;
    }
  }

  // White-label rule: NEVER guess or fallback to 100,000 or symbol heuristics.
  return null;
};

// Aggregates all open positions plus available account cash into per-asset
// exposure rows and overall Long vs Short percentages.
export const calculateAccountExposure = ({
  positions,
  account,
  contractSizesBySymbol,
  baseCurrenciesBySymbol,
  instruments,
}: CalculateAccountExposureInput): AccountExposureSummary => {
  // Index the instrument catalog by uppercase symbol for fast O(1) lookups per position.
  const instrumentsBySymbol = new Map<string, InstrumentCatalogEntry>();
  if (Array.isArray(instruments)) {
    for (const inst of instruments) {
      const sym = String(inst?.symbol ?? '').trim().toUpperCase();
      if (sym) {
        instrumentsBySymbol.set(sym, inst);
      }
    }
  }

  // Extract account equity, leverage, and available cash basis (Free Margin -> Equity -> Balance).
  const accountMetrics = resolveTradeAccountMetrics(account);
  const rawLeverage = readBackendNumber(account?.leverage);
  const accountLeverage = rawLeverage !== undefined && rawLeverage > 0 ? rawLeverage : null;

  const freeMargin = accountMetrics.freeMargin ?? 0;
  const equity = accountMetrics.equity ?? 0;
  const balance = accountMetrics.balance ?? 0;
  const accountEquity = equity > 0 ? equity : balance > 0 ? balance : 0;
  const cashBasis =
    freeMargin > 0
      ? freeMargin
      : equity > 0
        ? equity
        : balance > 0
          ? balance
          : 0;

  // Accumulate signed exposure per base asset so BUY (+) and SELL (-) positions net against each other.
  const assetMap = new Map<
    string,
    {
      asset: string;
      volume: number;
      signedUnits: number;
      signedNotional: number;
      marginValue: number;
      isCash: boolean;
    }
  >();

  if (Array.isArray(positions)) {
    for (const position of positions) {
      const contractSize = resolveExplicitContractSize(
        position,
        contractSizesBySymbol,
        instrumentsBySymbol,
      );

      if (contractSize === null) {
        // Skip position rather than guessing contract size
        continue;
      }

      const baseAsset = extractPositionBaseAsset(
        position,
        baseCurrenciesBySymbol,
        instrumentsBySymbol,
      );

      if (!baseAsset) continue;

      const volume = readBackendNumber(
        position?.volume ?? position?.volume_lots ?? position?.quantity,
      );

      const currentPrice = readBackendNumber(
        position?.currentPrice ??
          position?.current_price ??
          position?.price_current ??
          position?.openPrice ??
          position?.open_price ??
          position?.price_open,
      );

      if (volume === undefined || volume <= 0 || currentPrice === undefined || currentPrice <= 0) {
        continue;
      }

      // Compute signed units, notional value, and leveraged margin (+1 for BUY, -1 for SELL).
      const rawSide = String(position?.side ?? '').trim().toUpperCase();
      const direction =
        rawSide === 'SELL' || rawSide === 'SHORT' || Number(position?.action) === 1 ? -1 : 1;

      const signedUnits = direction * volume * contractSize;
      const signedNotional = signedUnits * currentPrice;
      const rawPositionMargin =
        accountLeverage !== null
          ? (volume * contractSize * currentPrice) / accountLeverage
          : (readBackendNumber(position?.margin ?? position?.used_margin) ?? 0);

      const signedPositionMargin = direction * rawPositionMargin;

      const existing = assetMap.get(baseAsset);
      if (existing) {
        existing.volume += direction * volume;
        existing.signedUnits += signedUnits;
        existing.signedNotional += signedNotional;
        existing.marginValue += signedPositionMargin;
      } else {
        assetMap.set(baseAsset, {
          asset: baseAsset,
          volume: direction * volume,
          signedUnits,
          signedNotional,
          marginValue: signedPositionMargin,
          isCash: false,
        });
      }
    }
  }

  // Build the optional unallocated cash row for the account's deposit currency (e.g., USD).
  let cashRow: ExposureAssetRow | null = null;
  const accountCurrency = resolveAccountCurrency(account);
  if (accountCurrency) {
    const netExposurePercent = accountEquity > 0 ? (Math.abs(cashBasis) / accountEquity) * 100 : 0;
    cashRow = {
      asset: accountCurrency,
      volume: cashBasis,
      signedUnits: cashBasis,
      signedNotional: cashBasis,
      marginValue: cashBasis,
      netExposurePercent,
      side: cashBasis > 0 ? 'LONG' : 'FLAT',
      isCash: true,
    };
  }

  // Convert netted per-asset buckets into display rows and sum total Long vs Short exposure.
  const rows: ExposureAssetRow[] = [];
  let longValue = 0;
  let shortValue = 0;

  for (const entry of assetMap.values()) {
    const netExposurePercent =
      accountEquity > 0 ? (Math.abs(entry.marginValue) / accountEquity) * 100 : 0;
    const side: 'LONG' | 'SHORT' | 'FLAT' =
      entry.signedNotional > 0 ? 'LONG' : entry.signedNotional < 0 ? 'SHORT' : 'FLAT';

    if (entry.marginValue > 0) {
      longValue += entry.marginValue;
    } else if (entry.marginValue < 0) {
      shortValue += Math.abs(entry.marginValue);
    }

    rows.push({
      asset: entry.asset,
      volume: entry.volume,
      signedUnits: entry.signedUnits,
      signedNotional: entry.signedNotional,
      marginValue: entry.marginValue,
      netExposurePercent,
      side,
      isCash: false,
    });
  }

  if (cashRow) {
    rows.push(cashRow);
  }

  // Calculate overall Long % and Short % split across all non-cash asset exposure.
  const totalAbsExposure = longValue + shortValue;
  const longPercent = totalAbsExposure > 0 ? (longValue / totalAbsExposure) * 100 : 0;
  const shortPercent = totalAbsExposure > 0 ? (shortValue / totalAbsExposure) * 100 : 0;

  return {
    rows,
    cashRow,
    cashBasis,
    longValue,
    shortValue,
    longPercent,
    shortPercent,
    totalAbsExposure,
  };
};
