import { apiClient } from './apiClient';
import { redactSensitiveString } from '../utils/securityRedaction';

export type SubscriptionsRequester = (
  endpoint: string,
  options?: RequestInit,
) => Promise<Response>;

export interface TraderSubscription {
  subscriptionId: string;
  productId: string;
  tierId: string;
  status: string;
  autoProlong: boolean;
  cancelAtPeriodEnd: boolean;
  startedAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelledAt: string | null;
  currency: string;
  lastChargedAmount: number;
  failedChargeCount: number;
}

export interface ActiveSubscriptionsResponse {
  subscriptions: TraderSubscription[];
}

export interface FetchSubscriptionsParams {
  login?: string | number;
  brokerId?: string;
}

type JsonRecord = Record<string, unknown>;

const asRecord = (value: unknown): JsonRecord =>
  value && typeof value === 'object' ? (value as JsonRecord) : {};

const readString = (record: JsonRecord, keys: readonly string[], fallback = ''): string => {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return fallback;
};

const readNullableString = (record: JsonRecord, keys: readonly string[]): string | null => {
  const val = readString(record, keys, '');
  return val || null;
};

const readBoolean = (record: JsonRecord, keys: readonly string[], fallback = false): boolean => {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'boolean') return val;
  }
  return fallback;
};

const readNumber = (record: JsonRecord, keys: readonly string[], fallback = 0): number => {
  for (const key of keys) {
    const val = record[key];
    const num = typeof val === 'number' ? val : Number(val);
    if (Number.isFinite(num)) return num;
  }
  return fallback;
};

const SUBSCRIPTION_STATUS_BY_CODE: Record<number, string> = {
  1: 'trial',
  2: 'active',
  3: 'past_due',
  4: 'suspended',
  5: 'cancelled',
  6: 'expired',
};

export const normalizeSubscriptionStatus = (raw: unknown): string => {
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) {
    return SUBSCRIPTION_STATUS_BY_CODE[raw] ?? 'active';
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const code = Number(trimmed);
      return SUBSCRIPTION_STATUS_BY_CODE[code] ?? 'active';
    }
    const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, '_');
    if (normalized === 'canceled') return 'cancelled';
    if (normalized) return normalized;
  }
  return 'active';
};

export const parseRatOrNumber = (value: unknown, fallback = 0): number => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const ratMatch = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/.exec(trimmed);
    if (ratMatch) {
      const numerator = Number(ratMatch[1]);
      const denominator = Number(ratMatch[2]);
      if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator !== 0) {
        return numerator / denominator;
      }
      return fallback;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
};

const readRatOrNumber = (record: JsonRecord, keys: readonly string[], fallback = 0): number => {
  for (const key of keys) {
    if (key in record && record[key] !== null && record[key] !== undefined && record[key] !== '') {
      const parsed = parseRatOrNumber(record[key], Number.NaN);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
};

export const normalizeSubscriptionItem = (raw: unknown): TraderSubscription => {
  const record = asRecord(raw);
  return {
    subscriptionId: readString(record, ['SubscriptionID', 'subscription_id', 'subscriptionId', 'id']),
    productId: readString(record, ['ProductID', 'product_id', 'productId', 'product'], 'RTX5 Plan'),
    tierId: readString(record, ['TierID', 'tier_id', 'tierId', 'tier'], 'Standard'),
    status: normalizeSubscriptionStatus(record.Status ?? record.status),
    autoProlong: readBoolean(record, ['AutoProlong', 'auto_prolong', 'autoProlong'], false),
    cancelAtPeriodEnd: readBoolean(record, ['CancelAtPeriodEnd', 'cancel_at_period_end', 'cancelAtPeriodEnd'], false),
    startedAt: readNullableString(record, ['StartedAt', 'started_at', 'startedAt']),
    trialEndsAt: readNullableString(record, ['TrialEndsAt', 'trial_ends_at', 'trialEndsAt']),
    currentPeriodStart: readNullableString(record, ['CurrentPeriodStart', 'current_period_start', 'currentPeriodStart']),
    currentPeriodEnd: readNullableString(record, ['CurrentPeriodEnd', 'current_period_end', 'currentPeriodEnd']),
    cancelledAt: readNullableString(record, ['CancelledAt', 'cancelled_at', 'cancelledAt']),
    currency: readString(record, ['Currency', 'currency'], 'USD'),
    lastChargedAmount: readRatOrNumber(record, ['LastChargedAmount', 'last_charged_amount', 'lastChargedAmount'], 0),
    failedChargeCount: readNumber(record, ['FailedChargeCount', 'failed_charge_count', 'failedChargeCount'], 0),
  };
};

export const normalizeActiveSubscriptionsResponse = (raw: unknown): ActiveSubscriptionsResponse => {
  const list = Array.isArray(raw)
    ? raw
    : (() => {
        const record = asRecord(raw);
        if (Array.isArray(record.subscriptions)) return record.subscriptions;
        if (Array.isArray(record.data)) return record.data;
        return [];
      })();

  const seenSubscriptionIds = new Set<string>();
  const subscriptions: TraderSubscription[] = [];
  for (const rawItem of list) {
    const item = normalizeSubscriptionItem(rawItem);
    if (!item.subscriptionId && !item.productId) continue;
    if (item.subscriptionId) {
      if (seenSubscriptionIds.has(item.subscriptionId)) continue;
      seenSubscriptionIds.add(item.subscriptionId);
    }
    subscriptions.push(item);
  }

  return { subscriptions };
};

export async function fetchActiveSubscriptions(
  params: FetchSubscriptionsParams = {},
  options: { requestFn?: SubscriptionsRequester; signal?: AbortSignal } = {},
): Promise<ActiveSubscriptionsResponse> {
  const query = new URLSearchParams();
  if (params.login !== undefined && String(params.login).trim()) {
    query.set('login', String(params.login).trim());
  }
  if (params.brokerId && params.brokerId.trim()) {
    query.set('broker_id', params.brokerId.trim());
  }

  const queryString = query.toString();
  const endpoint = queryString ? `/subscriptions/active?${queryString}` : '/subscriptions/active';
  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn(endpoint, {
    method: 'GET',
    signal: options.signal,
  });

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    if (response.status === 404 || response.status === 501) {
      return { subscriptions: [] };
    }
    const record = asRecord(data);
    const message =
      readString(record, ['message', 'detail', 'error']) ||
      'Unable to load active subscriptions right now.';
    throw new Error(redactSensitiveString(message));
  }

  return normalizeActiveSubscriptionsResponse(data);
};
