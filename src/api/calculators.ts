// ============================================================================
// FILE: src/api/calculators.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module calls the trading server's authoritative calculation endpoints:
//   1. `POST /calculate/margin` (`calculatorsApi.calculateMargin`) — computes
//      required margin, remaining free margin, max tradable lots, pip value,
//      and contract value for a proposed order.
//   2. `POST /calculate/profit` (`calculatorsApi.calculateProfit`) — computes
//      projected profit/loss in the account's deposit currency, pip distance,
//      and pip value for a given entry and exit price.
//
// HOW THIS WORKS IN THE UI:
//   - Order Ticket / New Order Sheet & Pre-Trade Margin Check:
//     Uses `calculateMargin` as the user adjusts lot size or side ('buy'/'sell')
//     so the UI can display exact required margin, available free margin, and
//     prevent submitting orders that exceed `free_margin` / `max_lots`.
//   - Trading Calculators / SL & TP Preview UI:
//     Uses `calculateProfit` to show estimated P&L in account currency and pips
//     when previewing Stop Loss, Take Profit, or hypothetical trade scenarios.
// ============================================================================

/**
 * Calculators API (V2)
 *
 * Server-side margin and profit calculations. Results are authoritative —
 * the server applies the account's actual leverage, broker contract specs,
 * and live pricing, so values match exactly what the trading engine will use.
 *
 * Endpoints:
 *  POST /api/v2/calculate/margin  — required margin, free margin, max lots, pip value
 *  POST /api/v2/calculate/profit  — profit/loss in account currency and pips
 *
 * NOTE on real vs. Swagger response shapes:
 *  Margin: real response returns {contract_value, free_margin, max_lots, pip_value,
 *          required_margin} — Swagger also lists symbol/volume/leverage/currency which
 *          are NOT present in the real response.
 *  Profit: real response returns {pip_value, pips, profit} — Swagger also echoes back
 *          symbol/volume/side/open_price/close_price which are NOT in the real response.
 */

// Import the authenticated session-isolated HTTP client wrapper
import { apiClient } from './apiClient';

// ─────────────────────────────────────────────────────────────────────────────
// 503 CIRCUIT BREAKER (shared by margin + profit)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * When the gateway answers 503 ("service unavailable") repeatedly, every
 * further margin/profit POST just adds another failing request (the Sentry
 * storm showed 40+ in a row). After this many consecutive 503s for one
 * session we pause new calculator calls for the cooldown window; any
 * success (or a different session key) starts clean.
 */
export const CALCULATOR_503_FAILURE_THRESHOLD = 3;
export const CALCULATOR_503_COOLDOWN_MS = 12_000;

type CalculatorBreakerState = {
  consecutive503Count: number;
  cooldownUntilMs: number;
};

const calculatorBreakerBySession = new Map<string, CalculatorBreakerState>();
const MAX_TRACKED_CALCULATOR_SESSIONS = 16;

const breakerStateFor = (sessionKey: string): CalculatorBreakerState => {
  let state = calculatorBreakerBySession.get(sessionKey);
  if (!state) {
    if (calculatorBreakerBySession.size >= MAX_TRACKED_CALCULATOR_SESSIONS) {
      const oldestKey = calculatorBreakerBySession.keys().next().value;
      if (oldestKey !== undefined) calculatorBreakerBySession.delete(oldestKey);
    }
    state = { consecutive503Count: 0, cooldownUntilMs: 0 };
    calculatorBreakerBySession.set(sessionKey, state);
  }
  return state;
};

/** True while this session's calculator calls are paused after repeated 503s. */
export function isCalculatorCoolingDown(sessionKey: string, nowMs: number = Date.now()): boolean {
  const state = calculatorBreakerBySession.get(sessionKey);
  return Boolean(state && state.cooldownUntilMs > nowMs);
}

/** Remaining pause in ms (0 when calls are allowed). */
export function getCalculatorCooldownRemainingMs(sessionKey: string, nowMs: number = Date.now()): number {
  const state = calculatorBreakerBySession.get(sessionKey);
  return state ? Math.max(0, state.cooldownUntilMs - nowMs) : 0;
}

/** Records one calculator response outcome; 503s arm the cooldown at the threshold. */
export function noteCalculatorResponseStatus(
  status: number,
  sessionKey: string,
  nowMs: number = Date.now(),
): void {
  const state = breakerStateFor(sessionKey);
  if (status === 503) {
    state.consecutive503Count += 1;
    if (state.consecutive503Count >= CALCULATOR_503_FAILURE_THRESHOLD) {
      state.cooldownUntilMs = nowMs + CALCULATOR_503_COOLDOWN_MS;
    }
    return;
  }
  state.consecutive503Count = 0;
  state.cooldownUntilMs = 0;
}

/** Manually clears one session's breaker (session change / tests). */
export function resetCalculatorCircuitBreaker(sessionKey?: string): void {
  if (sessionKey === undefined) {
    calculatorBreakerBySession.clear();
    return;
  }
  calculatorBreakerBySession.delete(sessionKey);
}

export const __resetCalculatorsForTests = (): void => {
  calculatorBreakerBySession.clear();
};

export const CALCULATOR_COOLDOWN_ERROR_CODE = 'CALCULATOR_503_COOLDOWN';

/** True for the synthetic error thrown while the 503 cooldown is active (no request was sent). */
export function isCalculatorCooldownError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  if (record.code === CALCULATOR_COOLDOWN_ERROR_CODE) return true;
  const response = record.response as Record<string, unknown> | undefined;
  const data = response?.data as Record<string, unknown> | undefined;
  return data?.code === CALCULATOR_COOLDOWN_ERROR_CODE;
}

// Throws the shared cooldown error shape (same {response:{data,status}} form
// as a real 503, plus a machine-readable code) without touching the network.
const throwIfCalculatorCoolingDown = (sessionKey: string): void => {
  if (!isCalculatorCoolingDown(sessionKey)) return;
  throw {
    code: CALCULATOR_COOLDOWN_ERROR_CODE,
    response: {
      data: { code: CALCULATOR_COOLDOWN_ERROR_CODE, message: 'Calculator temporarily unavailable (503 cooldown)' },
      status: 503,
    },
  };
};

// One POST /calculate/* call behind the breaker.
const postCalculator = async <TResult>(
  path: string,
  payload: unknown,
  sessionKey: string,
): Promise<TResult> => {
  throwIfCalculatorCoolingDown(sessionKey);
  const response = await apiClient(path, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    noteCalculatorResponseStatus(response.status, sessionKey);
    throw { response: { data: err, status: response.status } };
  }
  noteCalculatorResponseStatus(response.status, sessionKey);
  return response.json();
};

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/** Payload for POST /api/v2/calculate/margin */
export interface MarginCalcPayload {
  // Numeric MT5 account login ID
  account_login: number;

  // Instrument symbol name (e.g., 'EURUSD', 'XAUUSD')
  symbol: string;

  // Order direction ('buy' or 'sell')
  side: 'buy' | 'sell';

  // Proposed trade volume in lots (e.g., 0.1)
  volume: number;
}

/**
 * Result from POST /api/v2/calculate/margin.
 * Field names match the real server response (not the Swagger schema).
 */
export interface MarginCalcResult {
  /** Total value of the position in account currency */
  contract_value: number;

  /** Current account free margin before opening the trade */
  free_margin: number;

  /** Available free margin remaining after opening this trade */
  free_margin_after?: number;

  /** Whether current free margin covers `required_margin` */
  affordable?: boolean;

  /** Maximum volume tradeable given current free margin */
  max_lots: number;

  /** P&L per pip move in account currency */
  pip_value: number;

  /** Margin the broker will lock for this trade */
  required_margin: number;

  /** Optional account deposit currency code and precision returned by `/account/{login}/calc/margin` */
  currency?: string;
  currency_digits?: number;
  commission?: number;
}

/** Payload for POST /api/v2/calculate/profit */
export interface ProfitCalcPayload {
  // Instrument symbol name (e.g., 'EURUSD')
  symbol: string;

  // Trade volume in lots
  volume: number;

  // Trade direction ('buy' or 'sell')
  side: 'buy' | 'sell';

  // Entry price for the calculation
  open_price: number;

  // Exit/target price for the calculation
  close_price: number;
}

/**
 * Result from POST /api/v2/calculate/profit.
 * Field names match the real server response (not the Swagger schema).
 */
export interface ProfitCalcResult {
  /** P&L per pip move in account currency */
  pip_value: number;

  /** Price difference in pips */
  pips: number;

  /** Profit/loss in account currency */
  profit: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// API
// ─────────────────────────────────────────────────────────────────────────────

// Exported API object containing server-side margin and profit calculators
export const calculatorsApi = {
  /**
   * Calculate required margin and position metrics for a proposed trade.
   *
   * POST /api/v2/calculate/margin
   *
   * Uses the account's actual leverage and broker contract specs — more accurate
   * than the client-side formula (lots * contractSize * price / leverage).
   *
   * @param payload - account_login, symbol, side, volume
   * @returns Server-computed margin, free_margin, max_lots, pip_value, contract_value
   */
  calculateMargin: async (
    payload: MarginCalcPayload,
    sessionKey?: string,
  ): Promise<MarginCalcResult> => {
    // Send POST request to `/calculate/margin` with JSON payload (behind the 503 breaker).
    return postCalculator<MarginCalcResult>(
      '/calculate/margin',
      payload,
      sessionKey ?? `login:${payload.account_login}`,
    );
  },

  /**
   * Calculate potential profit/loss for a trade scenario.
   *
   * POST /api/v2/calculate/profit
   *
   * Requires positive `open_price` and `close_price` (the gateway rejects <= 0
   * with `400 INVALID_INPUT`). The server applies the correct contract size and
   * currency conversion.
   *
   * @param payload - symbol, volume, side, open_price, close_price
   * @returns profit (account currency), pips, pip_value
   */
  calculateProfit: async (
    payload: ProfitCalcPayload,
    sessionKey?: string,
  ): Promise<ProfitCalcResult> => {
    // Send POST request to `/calculate/profit` with JSON payload (behind the 503 breaker).
    return postCalculator<ProfitCalcResult>(
      '/calculate/profit',
      payload,
      sessionKey ?? 'default',
    );
  },
};
