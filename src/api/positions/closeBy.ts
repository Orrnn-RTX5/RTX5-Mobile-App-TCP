import { apiClient } from '../apiClient';
import { assertLiveOrdersAllowed } from '../../features/bar-replay/liveOrderGuard';
import { createClosePositionClientOrderId, isValidClientOrderId } from '../tradeIdempotency';
import { createTradingApiError } from '../tradingErrors';
import { beginTradeSoundBatch, playTradeSound } from '../../services/tradeSoundEngine';
import type {
  CloseByMultiplePayload,
  CloseByMultipleResponse,
  CloseByPayload,
  CloseByResponse,
  JsonRecord,
} from './types';

export const CLOSE_BY_HTTP_TIMEOUT_MS = 35_000;

export type CloseByRequestInit = RequestInit & {
  timeoutMs?: number;
};

export type CloseByRequester = (
  endpoint: string,
  options?: CloseByRequestInit,
) => Promise<Response>;

const toPositiveInt = (value: unknown): number => {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : 0;
};

const toTicketList = (value: unknown): number[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const tickets = value
    .map((entry) => toPositiveInt(entry))
    .filter((ticket) => ticket > 0);
  return tickets;
};

const toFiniteNumber = (value: unknown): number | undefined => {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : undefined;
};

const toNonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

export const buildCloseByRequestBody = (payload: CloseByPayload): CloseByPayload => {
  const accountLogin = toPositiveInt(payload.account_login);
  const ticket = toPositiveInt(payload.ticket);
  const otherTicket = toPositiveInt(payload.other_ticket);

  if (accountLogin <= 0) {
    throw new Error('Close By requires a valid positive account login.');
  }
  if (ticket <= 0 || otherTicket <= 0) {
    throw new Error('Close By requires two valid position tickets.');
  }
  if (ticket === otherTicket) {
    throw new Error('Close By requires two distinct opposite positions.');
  }

  const clientOrderId = isValidClientOrderId(payload.client_order_id)
    ? payload.client_order_id
    : createClosePositionClientOrderId(ticket);

  return {
    client_order_id: clientOrderId,
    account_login: accountLogin,
    ticket,
    other_ticket: otherTicket,
  };
};

export const buildCloseByMultipleRequestBody = (
  payload: CloseByMultiplePayload,
): CloseByMultiplePayload => {
  const accountLogin = toPositiveInt(payload.account_login);
  const symbol = typeof payload.symbol === 'string' ? payload.symbol.trim() : '';

  if (accountLogin <= 0) {
    throw new Error('Multiple Close By requires a valid positive account login.');
  }
  if (!symbol) {
    throw new Error('Multiple Close By requires a valid symbol.');
  }

  const clientOrderId = isValidClientOrderId(payload.client_order_id)
    ? payload.client_order_id
    : createClosePositionClientOrderId(accountLogin);

  const uniqueTickets = Array.isArray(payload.tickets)
    ? Array.from(new Set(payload.tickets.map((t) => toPositiveInt(t)).filter((t) => t > 0)))
    : undefined;

  return {
    client_order_id: clientOrderId,
    account_login: accountLogin,
    symbol,
    ...(uniqueTickets && uniqueTickets.length > 0 ? { tickets: uniqueTickets } : {}),
  };
};

export const normalizeCloseByResponse = (
  raw: unknown,
  fallbackTicket: number,
  fallbackOtherTicket: number,
): CloseByResponse => {
  const record = (raw && typeof raw === 'object' ? raw : {}) as JsonRecord;
  return {
    status: toNonEmptyString(record.status) ?? 'closed',
    ticket: toPositiveInt(record.ticket) || fallbackTicket,
    other_ticket: toPositiveInt(record.other_ticket) || fallbackOtherTicket,
    symbol: toNonEmptyString(record.symbol),
    profit: toFiniteNumber(record.profit),
    swap: toFiniteNumber(record.swap),
    volume_closed: toFiniteNumber(record.volume_closed ?? record.volume),
    closed_tickets: toTicketList(record.closed_tickets),
    remaining_ticket: toPositiveInt(record.remaining_ticket) || undefined,
    remaining_volume: toFiniteNumber(record.remaining_volume),
    client_order_id: toNonEmptyString(record.client_order_id),
    command_id: toNonEmptyString(record.command_id),
    message: toNonEmptyString(record.message),
  };
};

export const normalizeCloseByMultipleResponse = (
  raw: unknown,
  fallbackSymbol: string,
): CloseByMultipleResponse => {
  const record = (raw && typeof raw === 'object' ? raw : {}) as JsonRecord;
  const closedTickets = toTicketList(record.closed_tickets);
  return {
    status: toNonEmptyString(record.status) ?? 'closed',
    symbol: toNonEmptyString(record.symbol) ?? fallbackSymbol,
    closed_count: toFiniteNumber(record.closed_count) ?? closedTickets?.length,
    closed_pairs: toFiniteNumber(record.closed_pairs),
    closed_tickets: closedTickets,
    remaining_tickets: toTicketList(record.remaining_tickets),
    total_profit: toFiniteNumber(record.total_profit ?? record.profit),
    message: toNonEmptyString(record.message),
  };
};

const parseJsonSafe = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const isVenueUnsupportedStatus = (status: number): boolean =>
  status === 404 || status === 405 || status === 501;

export async function executeCloseBy(
  payload: CloseByPayload,
  options: { requestFn?: CloseByRequester; signal?: AbortSignal } = {},
): Promise<CloseByResponse> {
  assertLiveOrdersAllowed('positions:closeBy');
  const body = buildCloseByRequestBody(payload);
  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn('/positions/close-by', {
    method: 'POST',
    body: JSON.stringify(body),
    signal: options.signal,
    timeoutMs: CLOSE_BY_HTTP_TIMEOUT_MS,
  });

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    if (isVenueUnsupportedStatus(response.status)) {
      throw createTradingApiError(response.status, {
        error: 'CLOSE_BY_UNSUPPORTED_FOR_ACCOUNT',
        message:
          'Close By is not supported on this account type or venue. Close each position individually.',
      });
    }
    throw createTradingApiError(response.status, data ?? {});
  }

  const normalized = normalizeCloseByResponse(data, body.ticket, body.other_ticket);
  try {
    playTradeSound('close', { dedupeKey: `close-by:${body.client_order_id}` });
  } catch {
    // Sound feedback must never disrupt close-by settlement.
  }
  return normalized;
}

export async function executeCloseByMultiple(
  payload: CloseByMultiplePayload,
  options: { requestFn?: CloseByRequester; signal?: AbortSignal } = {},
): Promise<CloseByMultipleResponse> {
  assertLiveOrdersAllowed('positions:closeByMultiple');
  const body = buildCloseByMultipleRequestBody(payload);
  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn('/positions/close-by-multiple', {
    method: 'POST',
    body: JSON.stringify(body),
    signal: options.signal,
    timeoutMs: CLOSE_BY_HTTP_TIMEOUT_MS,
  });

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    const validFallbackPairs = Array.isArray(payload.pairs)
      ? payload.pairs.filter(
          (pair) =>
            toPositiveInt(pair?.ticket) > 0 &&
            toPositiveInt(pair?.other_ticket) > 0 &&
            toPositiveInt(pair?.ticket) !== toPositiveInt(pair?.other_ticket),
        )
      : [];

    if ((response.status === 404 || response.status === 501) && validFallbackPairs.length > 0) {
      let closedPairs = 0;
      const closedTickets = new Set<number>();
      const remainingTickets = new Set<number>();
      let totalProfit = 0;
      let firstError: unknown = null;

      // Play at most one close confirmation sound across the bounded-concurrency pair fallback.
      const CLOSE_BY_FALLBACK_CONCURRENCY = 2;
      const releaseSoundBatch = beginTradeSoundBatch('close');
      type PairFallbackOutcome =
        | { ok: true; singleRes: CloseByResponse }
        | { ok: false; error: unknown };
      const outcomes = new Array<PairFallbackOutcome>(validFallbackPairs.length);
      try {
        let nextIndex = 0;
        const workerCount = Math.min(CLOSE_BY_FALLBACK_CONCURRENCY, validFallbackPairs.length);
        const workers = Array.from({ length: workerCount }, async () => {
          while (true) {
            const pairIndex = nextIndex;
            nextIndex += 1;
            if (pairIndex >= validFallbackPairs.length) return;
            const pair = validFallbackPairs[pairIndex];
            try {
              const singleRes = await executeCloseBy(
                {
                  account_login: body.account_login,
                  ticket: pair.ticket,
                  other_ticket: pair.other_ticket,
                },
                options,
              );
              outcomes[pairIndex] = { ok: true, singleRes };
            } catch (pairError) {
              outcomes[pairIndex] = { ok: false, error: pairError };
            }
          }
        });
        await Promise.all(workers);

        // Merge outcomes in original pair order for deterministic closed/remaining ticket lists.
        for (let i = 0; i < validFallbackPairs.length; i += 1) {
          const pair = validFallbackPairs[i];
          const outcome = outcomes[i];
          if (outcome?.ok) {
            closedPairs += 1;
            const { singleRes } = outcome;
            if (Array.isArray(singleRes.closed_tickets) && singleRes.closed_tickets.length > 0) {
              singleRes.closed_tickets.forEach((id) => closedTickets.add(id));
            } else {
              closedTickets.add(pair.ticket);
              closedTickets.add(pair.other_ticket);
            }
            if (singleRes.remaining_ticket && singleRes.remaining_ticket > 0) {
              remainingTickets.add(singleRes.remaining_ticket);
            }
            if (typeof singleRes.profit === 'number' && Number.isFinite(singleRes.profit)) {
              totalProfit += singleRes.profit;
            }
          } else {
            if (!firstError) {
              firstError = outcome?.error ?? null;
            }
            remainingTickets.add(pair.ticket);
            remainingTickets.add(pair.other_ticket);
          }
        }
      } finally {
        releaseSoundBatch();
      }

      if (closedPairs === 0 && firstError) {
        throw firstError;
      }

      const failedSome = remainingTickets.size > 0;
      return {
        status: failedSome ? 'partial' : 'closed',
        symbol: body.symbol,
        closed_count: closedTickets.size,
        closed_pairs: closedPairs,
        closed_tickets: Array.from(closedTickets),
        remaining_tickets: failedSome ? Array.from(remainingTickets) : undefined,
        total_profit: totalProfit,
        message: failedSome
          ? `Closed ${closedPairs} pair(s); ${remainingTickets.size} ticket(s) remain open.`
          : undefined,
      };
    }

    if (isVenueUnsupportedStatus(response.status)) {
      throw createTradingApiError(response.status, {
        error: 'CLOSE_BY_MULTIPLE_UNAVAILABLE',
        message:
          'Multiple Close By is unavailable on this venue. Use paired Close By or close positions individually.',
      });
    }
    throw createTradingApiError(response.status, data ?? {});
  }

  const normalized = normalizeCloseByMultipleResponse(data, body.symbol);
  try {
    playTradeSound('close', { dedupeKey: `close-by-multi:${body.client_order_id}` });
  } catch {
    // Sound feedback must never disrupt close-by settlement.
  }
  return normalized;
}
