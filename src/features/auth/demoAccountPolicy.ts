// =============================================================================
// FILE: src/features/auth/demoAccountPolicy.ts
//
// WHAT THIS FILE DOES (in simple words):
// Computes the broker name, leverage (e.g., 1:100), and account group to display
// on the Demo Account form. Before signup, it previews the broker's public
// defaults; after registration succeeds, it uses the actual leverage and
// account group assigned by the server.
// =============================================================================

const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

const positiveLeverage = (value: unknown): number | undefined => {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  if (typeof value === 'string' && !value.trim()) return undefined;
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/** Public defaults are a preview; only registration supplies the assigned account group. */
export function resolveDemoAccountPolicy(
  config: Record<string, unknown> | null,
  directoryBrokerName: string,
  registeredAccount?: Record<string, unknown>,
) {
  return {
    // The supported superadmin directory owns the selected broker's display name.
    brokerName: text(directoryBrokerName) || text(registeredAccount?.broker_name) || text(config?.broker_name),
    leverage: positiveLeverage(registeredAccount ? registeredAccount.leverage : config?.default_leverage),
    group: text(registeredAccount?.group),
  };
}
