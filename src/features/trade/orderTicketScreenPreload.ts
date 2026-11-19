// =============================================================================
// FILE: src/features/trade/orderTicketScreenPreload.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides the cache key and dynamic `import()` loader used to preload the
// heavy Order Ticket screen code in the background before the user taps Buy,
// Sell, or New Order.
// =============================================================================

/**
 * Deferred-route module loader for the Order Ticket screen.
 *
 * The route mounts a light launch preview first so the quotes/trade action
 * taps never pay the heavy OrderTicketScreen mount inside the navigation
 * commit; this loader is also warmed at boot by actionRouteWarmup.
 */
// Shared cache identifier used by the deferred route loader so the module loads only once.
export const ORDER_TICKET_ROUTE_MODULE_CACHE_KEY = 'trade/order-ticket';

// Lazily imports and returns the real OrderTicketScreen component on demand.
export const loadOrderTicketScreenRoute = () =>
  import('./OrderTicketScreen').then((module) => module.OrderTicketScreen);
