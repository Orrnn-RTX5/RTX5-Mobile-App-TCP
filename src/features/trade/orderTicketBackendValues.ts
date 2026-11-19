// =============================================================================
// FILE: src/features/trade/orderTicketBackendValues.ts
//
// WHAT THIS FILE DOES (in simple words):
// Pure helper functions for requesting and formatting the backend-calculated
// "Required Margin" shown on the Order Ticket before a user places a trade.
//
// WORDS USED:
// - Required Margin: The minimum deposit/collateral the broker will lock from
//   the trader's account to open a trade of the chosen symbol and lot volume.
// - Debounce (`ORDER_TICKET_MARGIN_DEBOUNCE_MS = 150`): Waiting 150ms after the
//   user stops tapping volume +/- before calling the margin calculator API so
//   rapid taps don't flood the backend.
// =============================================================================

import type { MarginCalcPayload } from '../../api/calculators';
import {
  formatAccountAmount,
  METRIC_UNAVAILABLE,
  readBackendNumber,
  resolveAccountCurrency,
  resolveAccountCurrencyDigits,
} from '../../utils/accountCurrency';
import { formatExactBackendValue } from '../../utils/exactBackendValue';

// Wait 150ms after the user stops tapping volume +/- before requesting a fresh margin quote.
export const ORDER_TICKET_MARGIN_DEBOUNCE_MS = 150;

// Builds the validated backend payload for the margin calculator, or null if any input is invalid.
export function buildOrderTicketMarginPayload(
  accountLogin: unknown,
  symbol: unknown,
  volume: unknown,
): MarginCalcPayload | null {
  const loginNum = Number(accountLogin);
  const selectedSymbol = typeof symbol === 'string' ? symbol.trim() : '';
  const volumeNum = Number(volume);
  if (!Number.isFinite(loginNum) || loginNum <= 0) return null;
  if (!selectedSymbol) return null;
  if (!Number.isFinite(volumeNum) || !(volumeNum > 0)) return null;

  return {
    account_login: loginNum,
    symbol: selectedSymbol,
    side: 'buy',
    volume: volumeNum,
  };
}

// Extracts the non-negative required margin number from a calculator API response (flat or nested).
export function resolveOrderTicketRequiredMargin(
  response: unknown,
  options?: { isLoading?: boolean; isError?: boolean },
): number | null {
  if (options?.isLoading || options?.isError || !response || typeof response !== 'object') {
    return null;
  }

  const record = response as Record<string, unknown>;
  const nestedData =
    record.data && typeof record.data === 'object'
      ? (record.data as Record<string, unknown>)
      : null;

  const parsed = readBackendNumber(record.required_margin ?? nestedData?.required_margin);

  return parsed !== undefined && parsed >= 0 ? parsed : null;
}

// Formats the backend-calculated required margin using the account's currency and decimal precision.
export function formatOrderTicketRequiredMargin(
  response: unknown,
  account: unknown,
  options?: { isLoading?: boolean; isError?: boolean; includeCurrency?: boolean },
): string {
  const estimatedMargin = resolveOrderTicketRequiredMargin(response, options);
  if (estimatedMargin === null) {
    return METRIC_UNAVAILABLE;
  }

  // Prefer the currency echoed in the margin response; otherwise use the account's deposit currency.
  const record =
    response && typeof response === 'object' ? (response as Record<string, unknown>) : null;
  const responseCurrency =
    record && typeof record.currency === 'string' && record.currency.trim()
      ? record.currency.trim().toUpperCase()
      : '';

  const accountCurrency = resolveAccountCurrency(account);
  const currency = responseCurrency || accountCurrency;

  // Match the broker's currency decimal places so USD shows 2 decimals, JPY shows 0, etc.
  const digits =
    resolveAccountCurrencyDigits(
      account,
      record?.currency_digits ?? record?.currencyDigits,
    ) ?? resolveAccountCurrencyDigits(currency);

  const formatted = formatAccountAmount(estimatedMargin, digits);
  if (!formatted) {
    return METRIC_UNAVAILABLE;
  }

  if (options?.includeCurrency && currency) {
    return `${formatted} ${currency}`;
  }

  return formatted;
}

// Formats a margin debit string for compact preview labels (e.g., "-$12.50" or "-12.50 EUR").
export function orderTicketMarginDisplay(value: unknown, currency: unknown): string {
  const parsed = readBackendNumber(value);
  if (
    parsed === undefined ||
    parsed < 0 ||
    typeof currency !== 'string' ||
    !currency.trim()
  ) {
    return '--';
  }

  const amount = formatExactBackendValue(parsed);

  return currency === 'USD' ? `-$${amount}` : `-${amount} ${currency}`;
}
