// =============================================================================
// FILE: src/features/trade/OrderTickExecutionGraph/index.ts
//
// WHAT THIS FILE DOES (in simple words):
// Barrel export for the Order Tick Execution Graph folder — exposes the pure
// SVG graph component, its live quote-subscribed wrapper, and their shared
// TypeScript types from one clean import path.
// =============================================================================

/**
 * Public entry for the order tick-execution graph. Split for the 500-line ceiling:
 *   - `types.ts`                       — shared types & layout constants
 *   - `tickHelpers.ts`                 — pure tick-shape helpers
 *   - `useOrderExecutionTicks.ts`      — observed broker-tick subscription hook
 *   - `OrderTickExecutionGraph.tsx`    — SVG renderer + Live wrapper
 */
// Re-export the pure presentation graph and the live tick-subscribed wrapper component.
export {
  OrderTickExecutionGraph,
  LiveOrderTickExecutionGraph,
} from './OrderTickExecutionGraph';

// Re-export the public tick point and component prop types.
export type {
  TickPoint,
  OrderTickExecutionGraphProps,
  LiveOrderTickExecutionGraphProps,
} from './types';
