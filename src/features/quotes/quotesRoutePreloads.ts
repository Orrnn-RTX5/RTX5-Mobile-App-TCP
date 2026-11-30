// =============================================================================
// FILE: quotesRoutePreloads.ts
//
// What this file does:
// Lazy loaders for two screens opened from a symbol's action sheet in the Quotes list: Symbol
// Details ("Properties") and Market Statistics.
//
// "Lazy" means the screen's code is only loaded when it is first needed. The app also loads these
// early in the background at start-up (see the action route warm-up file), so the first tap feels
// instant. Each loader has a cache key: a fixed name the app uses to remember that the module is
// already loaded.
// =============================================================================

// Cache key for the Symbol Details screen.
/**
 * Deferred-route module loaders for the quotes detail destinations (symbol
 * Properties and Market Statistics).
 *
 * The routes mount a light launch preview first so the symbol action-sheet
 * taps never pay the heavy screen mounts inside the navigation commit; these
 * loaders are also warmed at boot by actionRouteWarmup.
 */
// Cache key for the Symbol Details ("Quote Details") screen.
export const SYMBOL_DETAILS_ROUTE_MODULE_CACHE_KEY = 'quotes/details';

/**
 * Loads the Symbol Details ("Quote Details") screen code and returns the screen component.
 */
export const loadSymbolDetailsScreenRoute = () =>
  import('./SymbolDetailsScreen').then((module) => module.SymbolDetailsScreen);

// Cache key for the Symbol Properties (Contract Specification) screen.
export const SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY = 'quotes/properties';

/**
 * Loads the Symbol Properties (Contract Specification) screen code and returns the screen component.
 */
export const loadSymbolPropertiesScreenRoute = () =>
  import('./SymbolPropertiesScreen').then((module) => module.SymbolPropertiesScreen);

// Cache key for the Market Statistics screen.
export const MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY = 'quotes/market-statistics';

/**
 * Loads the Market Statistics screen code and returns the screen component.
 */
export const loadMarketStatisticsScreenRoute = () =>
  import('./MarketStatisticsScreen').then((module) => module.MarketStatisticsScreen);
