// =============================================================================
// FILE: src/features/trade/useRequestQuoteFlow.ts
//
// WHAT THIS FILE DOES:
//   Manages the 2-step Request Execution flow:
//     1) `requestQuote(side)` -> `POST /orders/request-quote` (`auto_quote: true`)
//        and transitions into a live `TA_PRICE` state with countdown timer.
//     2) `confirmQuote()` -> `POST /orders/request-quote/{request_id}/confirm`
//        strictly while un-expired and still in `TA_PRICE`.
//   Uses recursive `setTimeout` ticks, `mountedRef` safety,
//   and automatic reset when ticket inputs change.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SymbolExecutionMode } from '../../api/instrumentMeta';
import {
  RequestQuoteApiError,
  confirmRequestQuote,
  requestQuote,
  type ConfirmRequestQuoteResponse,
  type QuoteRequestRecord,
} from '../../api/orders/requestQuote';
import { getTradingErrorCode } from '../../api/tradingErrors';
import type { TradeSide } from '../../domain/tradeSide';
import type { ChartOrderType } from '../chart/chartTradeOrderUtils';
import type { OrderFillPolicy } from './fillPolicy';

export type RequestQuoteFlowPhase = 'idle' | 'requesting' | 'quoted' | 'confirming' | 'error';

export interface UseRequestQuoteFlowParams {
  enabled: boolean;
  symbol: string;
  volume: number;
  accountLogin?: number;
  orderType: ChartOrderType;
  executionMode: SymbolExecutionMode;
  sl?: number;
  tp?: number;
  comment?: string;
  executionPolicy?: OrderFillPolicy;
}

export interface RequestQuoteFlowResult {
  phase: RequestQuoteFlowPhase;
  quote: QuoteRequestRecord | null;
  remainingMs: number;
  isExpired: boolean;
  busy: boolean;
  error: unknown | null;
  requestSideQuote: (side: TradeSide, overrideParams?: { volume?: number; sl?: number; tp?: number }) => Promise<QuoteRequestRecord>;
  confirmActiveQuote: () => Promise<ConfirmRequestQuoteResponse>;
  resetQuote: () => void;
}

const COUNTDOWN_TICK_MS = 100;

export function useRequestQuoteFlow({
  enabled,
  symbol,
  volume,
  accountLogin,
  orderType,
  executionMode,
  sl,
  tp,
  comment,
  executionPolicy,
}: UseRequestQuoteFlowParams): RequestQuoteFlowResult {
  const [phase, setPhase] = useState<RequestQuoteFlowPhase>('idle');
  const [quote, setQuote] = useState<QuoteRequestRecord | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const [error, setError] = useState<unknown | null>(null);

  const mountedRef = useRef(true);
  const flowEpochRef = useRef(0);
  const countdownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteRef = useRef<QuoteRequestRecord | null>(null);
  const phaseRef = useRef<RequestQuoteFlowPhase>('idle');

  quoteRef.current = quote;
  phaseRef.current = phase;

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      clearTimeout(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const resetQuote = useCallback(() => {
    flowEpochRef.current += 1;
    clearCountdownTimer();
    if (!mountedRef.current) return;
    setPhase('idle');
    setQuote(null);
    setRemainingMs(0);
    setError(null);
  }, [clearCountdownTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearCountdownTimer();
    };
  }, [clearCountdownTimer]);

  // Reset quote cleanly whenever symbol, volume, accountLogin, orderType, executionMode, or enabled changes.
  useEffect(() => {
    resetQuote();
  }, [enabled, symbol, volume, accountLogin, orderType, executionMode, resetQuote]);

  // Schedule smooth recursive `setTimeout` ticks while holding a priced `TA_PRICE` quote.
  useEffect(() => {
    clearCountdownTimer();
    if (!enabled || phase !== 'quoted' || !quote || quote.state !== 'TA_PRICE') {
      return;
    }

    const expiresAtMs = quote.expires_at_ms;
    if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
      return;
    }

    const scheduleTick = () => {
      const nextRemaining = Math.max(0, expiresAtMs - Date.now());
      if (!mountedRef.current) return;
      setRemainingMs(nextRemaining);
      if (nextRemaining <= 0) {
        countdownTimerRef.current = null;
        return;
      }

      const delay = Math.min(COUNTDOWN_TICK_MS, nextRemaining);
      countdownTimerRef.current = setTimeout(scheduleTick, delay);
    };

    scheduleTick();

    return () => {
      clearCountdownTimer();
    };
  }, [clearCountdownTimer, enabled, phase, quote]);

  const requestSideQuote = useCallback(
    async (
      side: TradeSide,
      overrideParams?: { volume?: number; sl?: number; tp?: number },
    ): Promise<QuoteRequestRecord> => {
      if (!enabled || executionMode !== 'request') {
        throw new RequestQuoteApiError(
          400,
          'INVALID_INPUT',
          'Request quote is only available for Request Execution symbols.',
          { error: 'INVALID_INPUT' },
        );
      }

      const requestEpoch = flowEpochRef.current + 1;
      flowEpochRef.current = requestEpoch;
      clearCountdownTimer();

      if (mountedRef.current) {
        setPhase('requesting');
        setQuote(null);
        setRemainingMs(0);
        setError(null);
      }

      const effectiveVolume = overrideParams?.volume ?? volume;
      const effectiveSl = overrideParams?.sl ?? sl;
      const effectiveTp = overrideParams?.tp ?? tp;

      try {
        const record = await requestQuote({
          symbol,
          side,
          volume: effectiveVolume,
          auto_quote: true,
          ...(accountLogin !== undefined && accountLogin > 0 ? { account_login: accountLogin } : {}),
          ...(effectiveSl !== undefined && effectiveSl > 0 ? { sl: effectiveSl } : {}),
          ...(effectiveTp !== undefined && effectiveTp > 0 ? { tp: effectiveTp } : {}),
          ...(comment && comment.trim() ? { comment: comment.trim() } : {}),
          ...(executionPolicy ? { execution_policy: executionPolicy } : {}),
        });

        if (!mountedRef.current || flowEpochRef.current !== requestEpoch) {
          return record;
        }

        const now = Date.now();
        const resolvedExpiresAt =
          typeof record.expires_at_ms === 'number' && Number.isFinite(record.expires_at_ms)
            ? record.expires_at_ms
            : record.re_timeout_ms > 0
              ? now + record.re_timeout_ms
              : now + 5_000;

        if (record.state !== 'TA_PRICE') {
          const code =
            record.state === 'EXPIRED'
              ? 'QUOTE_EXPIRED'
              : record.state === 'REJECTED'
                ? 'ORDER_REJECTED'
                : 'QUOTE_NOT_PRICED';
          const stateError = new RequestQuoteApiError(
            409,
            code,
            code === 'QUOTE_EXPIRED'
              ? 'The quoted price expired before confirmation.'
              : 'No executable quote is currently priced for this symbol.',
            { error: code },
          );
          setPhase('error');
          setQuote(null);
          setRemainingMs(0);
          setError(stateError);
          throw stateError;
        }

        const nextRemaining = Math.max(0, resolvedExpiresAt - now);
        if (nextRemaining <= 0) {
          const expiredError = new RequestQuoteApiError(
            408,
            'QUOTE_EXPIRED',
            'The quoted price expired before execution. Request a fresh quote and try again.',
            { error: 'QUOTE_EXPIRED' },
          );
          setPhase('error');
          setQuote(null);
          setRemainingMs(0);
          setError(expiredError);
          throw expiredError;
        }

        const normalizedQuote: QuoteRequestRecord = {
          ...record,
          expires_at_ms: resolvedExpiresAt,
        };

        setQuote(normalizedQuote);
        setRemainingMs(nextRemaining);
        setPhase('quoted');
        setError(null);
        return normalizedQuote;
      } catch (err) {
        if (mountedRef.current && flowEpochRef.current === requestEpoch) {
          setPhase('error');
          setQuote(null);
          setRemainingMs(0);
          setError(err);
        }
        throw err;
      }
    },
    [accountLogin, clearCountdownTimer, comment, enabled, executionMode, executionPolicy, sl, symbol, tp, volume],
  );

  const confirmActiveQuote = useCallback(async (): Promise<ConfirmRequestQuoteResponse> => {
    const activeQuote = quoteRef.current;
    const activePhase = phaseRef.current;

    if (!enabled || executionMode !== 'request' || !activeQuote || activePhase !== 'quoted' || activeQuote.state !== 'TA_PRICE') {
      const notPricedError = new RequestQuoteApiError(
        409,
        'QUOTE_NOT_PRICED',
        'No active quote is ready for confirmation. Request a fresh quote first.',
        { error: 'QUOTE_NOT_PRICED' },
      );
      if (mountedRef.current) {
        setError(notPricedError);
      }
      throw notPricedError;
    }

    const now = Date.now();
    if (typeof activeQuote.expires_at_ms === 'number' && activeQuote.expires_at_ms <= now) {
      const expiredError = new RequestQuoteApiError(
        408,
        'QUOTE_EXPIRED',
        'The quoted price expired before execution. Request a fresh quote and try again.',
        { error: 'QUOTE_EXPIRED' },
      );
      clearCountdownTimer();
      if (mountedRef.current) {
        setRemainingMs(0);
        setError(expiredError);
      }
      throw expiredError;
    }

    const confirmEpoch = flowEpochRef.current;
    clearCountdownTimer();
    if (mountedRef.current) {
      setPhase('confirming');
      setError(null);
    }

    try {
      const confirmed = await confirmRequestQuote({
        request_id: activeQuote.request_id,
        ...(accountLogin !== undefined && accountLogin > 0 ? { account_login: accountLogin } : {}),
      });

      if (mountedRef.current && flowEpochRef.current === confirmEpoch) {
        setPhase('idle');
        setQuote(null);
        setRemainingMs(0);
        setError(null);
      }

      return confirmed;
    } catch (err) {
      if (mountedRef.current && flowEpochRef.current === confirmEpoch) {
        const code = getTradingErrorCode(err);
        const terminalErrorCodes = new Set([
          'QUOTE_EXPIRED',
          'QUOTE_NOT_PRICED',
          'QUOTE_ALREADY_CONFIRMED',
          'LP_ACTION_UNSUPPORTED',
          'INVESTOR_READ_ONLY',
        ]);
        if (code && terminalErrorCodes.has(code)) {
          setQuote(null);
          setRemainingMs(0);
          setPhase('error');
        } else {
          // Keep idle/error state clean so user does not confirm a stale request twice.
          setQuote(null);
          setRemainingMs(0);
          setPhase('error');
        }
        setError(err);
      }
      throw err;
    }
  }, [accountLogin, clearCountdownTimer, enabled, executionMode]);

  const isExpired = quote !== null && remainingMs <= 0;
  const busy = phase === 'requesting' || phase === 'confirming';

  return {
    phase,
    quote,
    remainingMs,
    isExpired,
    busy,
    error,
    requestSideQuote,
    confirmActiveQuote,
    resetQuote,
  };
}
