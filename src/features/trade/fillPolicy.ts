// =============================================================================
// FILE: src/features/trade/fillPolicy.ts
//
// WHAT THIS FILE DOES (in simple words):
// Normalizes and resolves supported MT5/RTX5 order Fill Policies (`FOK`, `IOC`,
// `RETURN`, `BOC`) from broker symbol metadata (`fill_flags`, `trade_fill_flags`,
// `filling_mode`, `fill_policy`, etc.) and the active order type.
// =============================================================================

import type { ChartOrderType } from '../chart/chartTradeOrderUtils';

export type OrderFillPolicy = 'FOK' | 'IOC' | 'RETURN' | 'BOC';

export const ALL_ORDER_FILL_POLICIES: readonly OrderFillPolicy[] = [
  'FOK',
  'IOC',
  'RETURN',
  'BOC',
] as const;

export const FILL_POLICY_LABELS: Readonly<Record<OrderFillPolicy, string>> = {
  FOK: 'Fill or Kill',
  IOC: 'Immediate or Cancel',
  RETURN: 'Return',
  BOC: 'Book or Cancel',
};

export const FILL_POLICY_SHORT_LABELS: Readonly<Record<OrderFillPolicy, string>> = {
  FOK: 'FOK',
  IOC: 'IOC',
  RETURN: 'RETURN',
  BOC: 'BOC',
};

// Matches gateway `services/gateway/handlers/order_commands.go` binary fill-policy codes.
export const ORDER_FILL_POLICY_CODES: Readonly<Record<OrderFillPolicy, number>> = {
  FOK: 1,
  IOC: 2,
  RETURN: 3,
  BOC: 4,
};

// Matches MT5 / gateway `SYMBOL_FILLING_*` bitmask constants (`order_commands.go:819`).
const FILL_FLAG_FOK = 1 << 0;
const FILL_FLAG_IOC = 1 << 1;
const FILL_FLAG_RETURN = 1 << 2;
const FILL_FLAG_BOC = 1 << 3;

export function normalizeOrderFillPolicy(value: unknown): OrderFillPolicy | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!normalized) {
    return null;
  }

  if (normalized === 'fok' || normalized === 'fillorkill' || normalized === 'orderfillingfok') {
    return 'FOK';
  }
  if (
    normalized === 'ioc' ||
    normalized === 'immediateorcancel' ||
    normalized === 'orderfillingioc'
  ) {
    return 'IOC';
  }
  if (normalized === 'return' || normalized === 'orderfillingreturn') {
    return 'RETURN';
  }
  if (normalized === 'boc' || normalized === 'bookorcancel' || normalized === 'orderfillingboc') {
    return 'BOC';
  }

  return null;
}

export function isBocAllowedForOrderType(orderType: ChartOrderType): boolean {
  return orderType === 'Buy Limit' || orderType === 'Sell Limit';
}

function parseNumericFillFlags(raw: number): OrderFillPolicy[] {
  if (!Number.isFinite(raw) || raw <= 0) {
    return [];
  }
  const flags = Math.trunc(raw);
  const out: OrderFillPolicy[] = [];
  if ((flags & FILL_FLAG_FOK) !== 0) out.push('FOK');
  if ((flags & FILL_FLAG_IOC) !== 0) out.push('IOC');
  if ((flags & FILL_FLAG_RETURN) !== 0) out.push('RETURN');
  if ((flags & FILL_FLAG_BOC) !== 0) out.push('BOC');
  return out;
}

function parseFillPolicyField(value: unknown): OrderFillPolicy[] {
  if (typeof value === 'number') {
    return parseNumericFillFlags(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (/^\d+$/.test(trimmed)) {
      return parseNumericFillFlags(Number(trimmed));
    }
    const items = trimmed
      .split(/[,|]+/)
      .map((part) => normalizeOrderFillPolicy(part))
      .filter((item): item is OrderFillPolicy => item !== null);
    return Array.from(new Set(items));
  }
  if (Array.isArray(value)) {
    const items = value
      .flatMap((entry) => parseFillPolicyField(entry))
      .filter((item): item is OrderFillPolicy => item !== null);
    return Array.from(new Set(items));
  }
  return [];
}

/**
 * Resolves the list of supported fill policies for a symbol and order type,
 * respecting `fill_flags` / `trade_fill_flags` / `filling_mode` metadata.
 */
export function resolveSupportedFillPolicies(
  meta?: unknown,
  orderType: ChartOrderType = 'Market Execution',
): OrderFillPolicy[] {
  const allowBoc = isBocAllowedForOrderType(orderType);
  const record =
    typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>) : null;

  let detected: OrderFillPolicy[] = [];
  if (record) {
    const candidates = [
      record.fill_flags,
      record.fillFlags,
      record.trade_fill_flags,
      record.tradeFillFlags,
      record.filling_mode,
      record.fillingMode,
      record.filling_modes,
      record.fillingModes,
      record.fill_policy,
      record.fillPolicy,
      record.fill_policies,
      record.fillPolicies,
    ];

    for (const candidate of candidates) {
      const parsed = parseFillPolicyField(candidate);
      if (parsed.length > 0) {
        detected = parsed;
        break;
      }
    }
  }

  // If the symbol has no explicit fill flag restriction, permit the standard policies.
  const base: OrderFillPolicy[] =
    detected.length > 0
      ? detected
      : allowBoc
        ? ['FOK', 'IOC', 'RETURN', 'BOC']
        : ['FOK', 'IOC', 'RETURN'];

  const filtered: OrderFillPolicy[] = allowBoc ? base : base.filter((policy) => policy !== 'BOC');
  if (filtered.length > 0) {
    return filtered;
  }

  return ['FOK', 'IOC', 'RETURN'];
}

/**
 * Picks the default Fill Policy for a symbol + order type when the user has not overridden it.
 */
export function resolveDefaultFillPolicy(
  meta?: unknown,
  orderType: ChartOrderType = 'Market Execution',
): OrderFillPolicy {
  const supported = resolveSupportedFillPolicies(meta, orderType);
  if (supported.includes('IOC')) return 'IOC';
  if (supported.includes('FOK')) return 'FOK';
  if (supported.includes('RETURN')) return 'RETURN';
  return supported[0] ?? 'IOC';
}
