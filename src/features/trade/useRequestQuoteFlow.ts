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
  subscribeCountdown: (listener: () => void) => () => void;
  getRemainingMs: () => number;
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
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<unknown | null>(null);

  const mountedRef = useRef(true);
  const flowEpochRef = useRef(0);
  const countdownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteRef = useRef<QuoteRequestRecord | null>(null);
  const phaseRef = useRef<RequestQuoteFlowPhase>('idle');
  // Keep 10 Hz countdown ticks outside React state so host screens only re-render on
  // structural phase/expiry transitions while leaf countdown labels subscribe directly.
  const remainingMsRef = useRef(0);
  const expiresAtMsRef = useRef<number | null>(null);
  const countdownListenersRef = useRef<Set<() => void>>(new Set());
  const scheduleTimerRef = useRef<() => void>(() => {});

  quoteRef.current = quote;
  phaseRef.current = phase;

  const notifyCountdownListeners = useCallback(() => {
    countdownListenersRef.current.forEach((listener) => listener());
  }, []);

  const setCountdownRemaining = useCallback(
    (nextRemaining: number) => {
      if (remainingMsRef.current === nextRemaining) return;
      remainingMsRef.current = nextRemaining;
      notifyCountdownListeners();
    },
    [notifyCountdownListeners],
  );

  const getRemainingMs = useCallback(() => remainingMsRef.current, []);

  const subscribeCountdown = useCallback((listener: () => void) => {
    const listeners = countdownListenersRef.current;
    const hadListeners = listeners.size > 0;
    listeners.add(listener);
    if (!hadListeners && expiresAtMsRef.current !== null && phaseRef.current === 'quoted') {
      scheduleTimerRef.current();
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && expiresAtMsRef.current !== null && phaseRef.current === 'quoted') {
        scheduleTimerRef.current();
      }
    };
  }, []);

  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      clearTimeout(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const resetQuote = useCallback(() => {
    flowEpochRef.current += 1;
    expiresAtMsRef.current = null;
    clearCountdownTimer();
    setCountdownRemaining(0);
    if (!mountedRef.current) return;
    setPhase('idle');
    setQuote(null);
    setExpired(false);
    setError(null);
  }, [clearCountdownTimer, setCountdownRemaining]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      expiresAtMsRef.current = null;
      clearCountdownTimer();
    };
  }, [clearCountdownTimer]);

  // Reset quote cleanly whenever symbol, volume, accountLogin, orderType, executionMode, or enabled changes.
  useEffect(() => {
    resetQuote();
  }, [enabled, symbol, volume, accountLogin, orderType, executionMode, resetQuote]);

  // Drive isolated 10 Hz leaf countdown updates via recursive `setTimeout` when subscribers
  // are attached, or a single exact-expiry timeout otherwise (zero 10 Hz host re-renders).
  useEffect(() => {
    clearCountdownTimer();
    expiresAtMsRef.current = null;
    scheduleTimerRef.current = () => {};
    if (!enabled || phase !== 'quoted' || !quote || quote.state !== 'TA_PRICE') {
      return;
    }

    const expiresAtMs = quote.expires_at_ms;
    if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
      return;
    }

    expiresAtMsRef.current = expiresAtMs;

    const scheduleTick = () => {
      clearCountdownTimer();
      const nextRemaining = Math.max(0, expiresAtMs - Date.now());
      if (!mountedRef.current) return;
      setCountdownRemaining(nextRemaining);
      if (nextRemaining <= 0) {
        expiresAtMsRef.current = null;
        setExpired(true);
        return;
      }

      const delay =
        countdownListenersRef.current.size > 0
          ? Math.min(COUNTDOWN_TICK_MS, nextRemaining)
          : nextRemaining;
      countdownTimerRef.current = setTimeout(scheduleTick, delay);
    };

    scheduleTimerRef.current = scheduleTick;
    scheduleTick();

    return () => {
      expiresAtMsRef.current = null;
      scheduleTimerRef.current = () => {};
      clearCountdownTimer();
    };
  }, [clearCountdownTimer, enabled, phase, quote, setCountdownRemaining]);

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
      expiresAtMsRef.current = null;
      clearCountdownTimer();
      setCountdownRemaining(0);

      if (mountedRef.current) {
        setPhase('requesting');
        setQuote(null);
        setExpired(false);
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
          setCountdownRemaining(0);
          setExpired(false);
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
          setCountdownRemaining(0);
          setExpired(false);
          setError(expiredError);
          throw expiredError;
        }

        const normalizedQuote: QuoteRequestRecord = {
          ...record,
          expires_at_ms: resolvedExpiresAt,
        };

        setQuote(normalizedQuote);
        setCountdownRemaining(nextRemaining);
        setExpired(false);
        setPhase('quoted');
        setError(null);
        return normalizedQuote;
      } catch (err) {
        if (mountedRef.current && flowEpochRef.current === requestEpoch) {
          setPhase('error');
          setQuote(null);
          setCountdownRemaining(0);
          setExpired(false);
          setError(err);
        }
        throw err;
      }
    },
    [accountLogin, clearCountdownTimer, comment, enabled, executionMode, executionPolicy, setCountdownRemaining, sl, symbol, tp, volume],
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
      expiresAtMsRef.current = null;
      clearCountdownTimer();
      setCountdownRemaining(0);
      if (mountedRef.current) {
        setExpired(true);
        setError(expiredError);
      }
      throw expiredError;
    }

    const confirmEpoch = flowEpochRef.current;
    expiresAtMsRef.current = null;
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
        setCountdownRemaining(0);
        setExpired(false);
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
          setCountdownRemaining(0);
          setExpired(false);
          setPhase('error');
        } else {
          // Keep idle/error state clean so user does not confirm a stale request twice.
          setQuote(null);
          setCountdownRemaining(0);
          setExpired(false);
          setPhase('error');
        }
        setError(err);
      }
      throw err;
    }
  }, [accountLogin, clearCountdownTimer, enabled, executionMode, setCountdownRemaining]);

  const remainingMs = remainingMsRef.current;
  const isExpired = quote !== null && (expired || remainingMs <= 0);
  const busy = phase === 'requesting' || phase === 'confirming';

  return {
    phase,
    quote,
    remainingMs,
    isExpired,
    busy,
    error,
    subscribeCountdown,
    getRemainingMs,
    requestSideQuote,
    confirmActiveQuote,
    resetQuote,
  };
}
