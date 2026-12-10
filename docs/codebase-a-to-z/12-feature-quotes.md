# Feature: Quotes, Watchlist, Symbol Details & Market Statistics (src/features/quotes/)

- **Module ID:** `m12` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `35` files · `19,049` lines · `699.8 KB` · `36` chunks
- **Qwen 4 Tokens Used:** `487,225` (Input: `306,445`, Output: `180,780`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m12-c001 in=9236 out=6681 verified=true -->

## `src/features/quotes/addSymbolCatalog.ts` (Lines 1–119 of 119)
- **Purpose:** This file builds the list of tradable symbols (e.g., EURUSD, XAUUSD) displayed on the "Add Symbol" screen in the Quotes feature. It handles both the server-provided symbol catalog and a built-in fallback catalog, ensuring the user always has symbols to select from even when the broker's server returns an empty or watchlist-scoped catalog. It serves as a defensive data-assembly layer between the backend symbol API and the mobile UI.

- **Why We Use It:** In a mobile trading terminal, the "Add Symbol" screen is a critical user flow — without symbols to display, the user cannot build a watchlist or access live quotes. This module exists because broker APIs can return inconsistent or empty symbol lists (e.g., during maintenance, misconfiguration, or when returning only watchlist-scoped results). The fallback catalog and deduplication logic guarantee a usable experience. It is consumed by the Quotes screen component.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** Header comment block. Describes the file's purpose: building the symbol picker list for the "Add Symbol" screen (opened via the "+" button). Explains the fallback strategy — when the server sends nothing or only watchlist-scoped symbols, the built-in default catalog fills the gaps. Identifies the consumer as the Quotes screen.
  
  - **L17–L21:** Imports `DEFAULT_QUOTE_WATCHLIST` and `isMarketSymbolCatalogScopedToWatchlist` from the sibling module `quoteWatchlistDefaults`. These provide the default watchlist symbols and a predicate to detect whether the server's catalog is merely reflecting the user's watchlist rather than the full available symbol universe.
  
  - **L23–L64:** Definition of `DEFAULT_ADD_SYMBOL_CATALOG`, exported as a frozen (`Object.freeze`) readonly string array. The comment at L23–L25 explains this is the built-in fallback: default watchlist symbols plus additional currency pairs, metals, crypto, stock indices, and energy/commodities. L27 spreads `DEFAULT_QUOTE_WATCHLIST` as the base, then appends curated groups: currency pairs (L30–L39: AUDCAD, AUDCHF, AUDJPY, AUDUSD, EURGBP, EURJPY, GBPJPY, NZDUSD, USDCAD, USDCHF), metals (L42–L44: XAGUSD, XPTUSD, XPDUSD), crypto (L47–L49: ETHUSD, LTCUSD, XRPUSD), stock indices (L52–L57: US30, NAS100, SPX500, GER40, UK100, JPN225), and energy/commodities (L60–L63: WTIUSD, BRENTUSD, NATGAS, COPPERUSD). `Object.freeze` ensures immutability — callers cannot accidentally mutate this catalog.
  
  - **L66–L80:** `pushUniqueSymbol` helper function. Takes a mutable `target` array, a `seen` Set for dedup, and a possibly null/undefined `symbol`. L70: trims whitespace; L71: early-returns if the result is empty (falsy, so "0" would also be rejected — though symbols should never be "0"). L74: creates an uppercase key for case-insensitive duplicate detection. L75: skips if already seen. L78–L79: adds the key to `seen` and pushes the *trimmed original-spelling* (not uppercased) value to the target array, preserving server casing for display.
  
  - **L82–L118:** `buildAddSymbolCatalog` function — the main export. Accepts `apiSymbols` (server-provided, nullable) and `existingSymbols` (user's current watchlist, defaults to `[]`). Returns a deduplicated `string[]`.
    - L93–L94: Creates the output array and a `seen` Set for dedup tracking.
    - L97: Null-coalesces `apiSymbols` to `[]`.
    - L101–L103: Determines `shouldAppendFallbackCatalog`: true when the server returned zero symbols OR when the server's list is scoped to the user's watchlist (detected via `isMarketSymbolCatalogScopedToWatchlist`). This predicate is critical — it prevents the scenario where a server returning only 2-3 watchlist items would cause the fallback catalog to be omitted, leaving the user with an incomplete picker.
    - L106: Adds server symbols first using `pushUniqueSymbol`, preserving server order.
    - L109–L111: If `shouldAppendFallbackCatalog` is false (server sent a "real" full list), returns early with just the server symbols.
    - L114–L115: Otherwise, appends existing watchlist symbols then the built-in fallback catalog. `pushUniqueSymbol` naturally deduplicates against already-added server symbols.
    - L117: Returns the final deduplicated, ordered result.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module operates purely on already-fetched symbol arrays; the server API call is made elsewhere.

- **Strengths:**
  - **L26:** `Object.freeze` on the default catalog prevents accidental runtime mutation — a strong defensive pattern for a module-level constant consumed by multiple call sites.
  - **L68–L80:** Case-insensitive deduplication via uppercase key while preserving original casing for display is a thoughtful design that handles broker inconsistencies (e.g., "eurusd" vs "EURUSD").
  - **L101–L103:** The `shouldAppendFallbackCatalog` logic handles the subtle edge case where a server returns a watchlist-scoped catalog (fewer symbols than expected), ensuring the user isn't limited to only their existing watchlist entries when trying to add new ones.
  - **L88–L91:** Clean parameter signature with nullable/undefined tolerance (`apiSymbols: readonly string[] | null | undefined`) and sensible defaults (`existingSymbols: readonly string[] = []`).

- **Issues, Bugs & Risks:**
  - **L71:** `if (!trimmed) return;` — the falsy check also rejects the string `"0"`. While `"0"` is unlikely as a symbol, if a future broker adds numeric-keyed symbols, this would silently drop them. A more precise check (`if (trimmed === '' || trimmed === undefined)`) would be safer.
  - **L97:** `apiSymbols ?? []` handles `null` and `undefined` but not an empty string if the type system is weakened. This is acceptable given the TypeScript type annotation at L89.
  - **L106:** Server symbols are added *before* the fallback catalog, which means if the server's list is partial, duplicates between server and fallback are resolved by keeping the server's version (correct behavior). However, if the server returns garbage symbols (e.g., internal IDs), they would appear in the picker without validation.
  - **No defensive copy of `existingSymbols`:** The function reads `existingSymbols` but does not defensively copy it. If a caller passes a live reference that mutates between calls, the dedup state could become inconsistent. This is a minor concern since `pushUniqueSymbol` only reads, not mutates, the input.

- **Recommended Changes & Improvements:**
  - Replace `if (!trimmed) return;` at L71 with `if (trimmed === undefined || trimmed === '')` to avoid rejecting falsy-but-valid string values like `"0"`.
  - Consider adding input validation on `apiSymbols` items (e.g., minimum length, allowed character set) to filter out garbage server responses before they appear in the picker.
  - Add a unit test that verifies `buildAddSymbolCatalog` with overlapping server/watchlist/default symbols to confirm deduplication works correctly across all three sources.

---

## `src/features/quotes/liveQuoteSnapshot.ts` (Lines 1–457 of 457)
- **Purpose:** This file defines the `LiveQuoteSnapshot` type and the pure functions for building and updating quote price data in the mobile trading app. It transforms incoming WebSocket tick events into merged snapshots that represent the latest known bid/ask prices, session highs/lows, volume, spread, and market metadata for each trading symbol. It handles UTC day rollovers, invalid price detection, spread calculation, volume resolution, and freshness/staleness checks. It is the core data-model layer for live market prices.

- **Why We Use It:** A trading terminal must display accurate, real-time prices with minimal latency and maximum resilience. This module exists to: (1) normalize incoming WebSocket ticks from potentially unreliable sources into a consistent internal format, (2) protect against bad ticks (wrong symbol, missing price, inverted bid/ask), (3) correctly handle day rollovers so stale daily-open data doesn't persist into a new trading day, (4) compute derived fields like spread and freshness from raw tick data, and (5) provide staleness detection so the UI can indicate when data is outdated. It is consumed by `useLiveQuotes.ts` (the in-memory price store) and screens that check quote freshness.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L21:** Header comment block. Describes the file as defining the live quote snapshot type and its update rules. Introduces trading vocabulary: bid (sell price), ask (buy price), spread (gap in points), tick (one price update), digits (decimal places). Lists the main sections: type definition, small checks, `buildInitialLiveQuoteSnapshot`, and `applyLiveQuoteTickToSnapshot`. Identifies consumers: `useLiveQuotes.ts` and freshness-checking screens. Clarifies this file is stateless computation only.

  - **L23–L32:** Import statements. L25: `normalizeQuoteTickTimestampToMs` from `../../api/ws/quoteTimestamp` — converts tick timestamps to milliseconds. L26: `QuoteTickEvent` type from `../../api/ws/quoteTickNormalizer` — the incoming tick data structure. L27: `normalizeSymbol` from `../../domain/symbols` — cleans symbol names. L28: `QuoteItem` type from `../../domain/tradingModels` — the base quote data type. L29: `hasQuotePriceChange` from `../../utils/quotePriceChange` — detects price changes. L30: `calculateQuoteSpreadPoints` and `resolveQuoteDisplayDigits` from `../../utils/quoteSpread` — spread and decimal calculations. L31: `resolveBackendQuoteVolume` from `../../utils/quoteVolume` — volume provenance logic. L32: `MARKET_QUOTE_STALE_AFTER_MS` from `../../market/quotePolicy` — the app-wide stale threshold.

  - **L34–L36:** `LIVE_QUOTE_STALE_MS` constant, aliased from `MARKET_QUOTE_STALE_AFTER_MS`. The comment explains this is the app-wide market rule (15 seconds): a price with no update for this long is considered stale. This centralizes the staleness policy.

  - **L38–L66:** `LiveQuoteSnapshot` type definition. It extends `Partial<QuoteItem>` and adds fields: `symbol` (always present, L47), `dailyOpen`/`previousClose` (L48–L49), `bidHigh`/`bidLow`/`askHigh`/`askLow` (L50–L53), `high24h`/`low24h` (L54–L55), `dailyChange` (L56), `bidVolume`/`askVolume` (L57–L58), and `updateSeq` (L59). L61–L65 add `cachedVolume` with a detailed comment explaining it's a display-only fallback restored from disk on cold open, deliberately separated from `volume`/`volumeSource` so it never feeds the refetch logic. This prevents the disk-restored volume from being mistaken for a live backend value.

  - **L68:** `MS_PER_UTC_DAY = 86_400_000` — constant for converting milliseconds to UTC day integers.

  - **L70–L75:** `getUtcQuoteDay` helper. Accepts `unknown` timestamp, normalizes to milliseconds via `normalizeQuoteTickTimestampToMs`, then divides by `MS_PER_UTC_DAY` and floors the result. Returns `null` for invalid timestamps. This enables UTC day rollover detection.

  - **L77–L80:** `toPositiveFinite` helper. Converts value via `toFiniteNumber`, returns `undefined` if not positive. Used for fields that must be strictly positive (prices, highs).

  - **L82–L85:** `toNonNegativeFinite` helper. Same pattern but allows zero. Used for volume fields where zero is valid (no trading activity).

  - **L87–L96:** `maxPositive` variadic helper. Iterates over values, returns the maximum among all positive finite numbers, or `undefined` if none exist. Used for session high calculations.

  - **L98–L107:** `minPositive` variadic helper. Same pattern but returns the minimum among positive finite numbers. Used for session low calculations.

  - **L109–L125:** `toFiniteNumber` helper. L113: accepts native finite numbers directly. L118–L120: attempts to parse non-empty strings via `Number()`, rejects `NaN`/`Infinity`. L124: returns `undefined` for everything else. This is the foundation for all numeric validation in this file.

  - **L127–L143:** `getQuoteFreshnessAnchor` exported function. L136: prefers `lastReceivedAt` (device receive time). L142: falls back to `lastTickAt` (market tick time). Returns `undefined` if neither is available. This is the time source used by all freshness checks.

  - **L145–L165:** `hasFreshLiveQuote` exported function. L154: gets the freshness anchor. L158–L164: returns true only when all conditions are met: quote exists, bid is a valid finite number, ask is a valid finite number, freshness anchor exists, and `now - anchor <= LIVE_QUOTE_STALE_MS`. The `now` parameter defaults to `Date.now()` for testability. This is the primary freshness gate used by UI components.

  - **L167–L176:** `hasDisplayableLiveQuotePrice` exported function. L174–L176: returns true when bid and ask are both finite numbers, regardless of age. This answers a different question: "can we show any price at all?" vs. "is this price fresh?" Used when staleness is irrelevant (e.g., showing cached prices with a warning indicator).

  - **L178–L235:** `buildInitialLiveQuoteSnapshot` exported function. L182–L185: accepts `rawSymbol` and optional `liveQuote`. L187: normalizes symbol via `normalizeSymbol`. L190–L192: returns `undefined` for empty symbol. L195–L197: returns `undefined` for missing liveQuote. L200–L203: merges liveQuote with cleaned symbol. L208: resolves display digits from symbol, bid, digits, and point. L211: recalculates spread from bid/ask rather than trusting saved values. L214: resolves volume via `resolveBackendQuoteVolume` with incoming `volume`. L215–L218: resolves `tickVolume` similarly, checking if the previous source was backend-sourced. L219–L222: resolves `realVolume` with the same pattern. L226–L234: constructs the return object, conditionally spreading `tickVolume`, `realVolume`, setting `volumeSource` to `'backend'` only when volume exists, and conditionally spreading `spread`.

  - **L237–L456:** `applyLiveQuoteTickToSnapshot` exported function — the main tick-merge engine.
    - **L243–L249:** Parameters: `rawSymbol`, `previous` snapshot, `tick` event, `updateSeq` number, `now` timestamp (defaults to `Date.now()`).
    - **L251–L259:** Normalizes both `requestedSymbol` and `tickSymbol`. L255: uses requested symbol or falls back to tick symbol. L258: returns `previous` unchanged if no symbol or symbol mismatch — protects against cross-symbol contamination.
    - **L263–L269:** Extracts bid/ask via `toFiniteNumber`. L268: rejects tick if bid is undefined, ask is undefined, or `ask < bid` (impossible in real markets) — a critical validation that prevents corrupted data from replacing valid prices.
    - **L272–L282:** `base` is the previous snapshot. L276: normalizes `tick.receivedAt` to milliseconds, falls back to `now`. L279: normalizes `tick.feedTickAt`. L282: `lastTickAt` prefers market time over receive time.
    - **L285–L290:** Resolves display digits from tick's `digits`/`point`, falling back to previous snapshot values. This handles ticks that omit digit information.
    - **L294–L298:** Detects price changes: `bidChanged`/`askChanged` for color coding; `priceChanged` via `hasQuotePriceChange` for the `lastPriceChangedAt` field.
    - **L300–L304:** UTC day rollover detection. L301: gets previous snapshot's UTC day from `feedTickAt` → `lastTickAt` → `lastReceivedAt` chain. L302: gets tick's UTC day similarly. L303: `sameUtcDay` is true when both days are known and equal. L304: `isUtcDayRollover` is true when both days are known and different.
    - **L307–L310:** `previousClose`: prefers tick's value, falls back to base's value only within the same UTC day. `dailyOpen`: same pattern. This prevents stale daily-open data from a previous trading day.
    - **L313–L315:** `open`: falls back to tick's `open`, then to base's `open` only if no UTC day rollover occurred.
    - **L318–L325:** Session highs and lows. L318–L321: `bidHigh`/`bidLow`/`askHigh`/`askLow` use `maxPositive`/`minPositive` with base values (only if same UTC day) and tick values, always including raw `bid`/`ask` as candidates. L322–L325: `high`/`low` include additional fallbacks (`tick.high`, `tick.bidHigh`). L324–L325: `high24h`/`low24h` only carry forward from base (no tick fallback, since they're 24h-specific aggregates).
    - **L327–L339:** `changePct` and `dailyChange` handling. L330: detects "invalid explicit" values — when the tick provides a `changePct` field but it's not a finite number (e.g., `NaN`). L331–L333: uses incoming value if valid; otherwise preserves base value only if same UTC day AND not an invalid explicit override. This triple-condition prevents NaN from replacing valid data while also preventing stale values from persisting across day boundaries.
    - **L341–L344:** `bidVolume`/`askVolume` use `toNonNegativeFinite` (allows zero), same same-UTC-day preservation pattern.
    - **L349–L357:** Volume resolution via `resolveBackendQuoteVolume` for `volume`, `tickVolume`, and `realVolume`, each with backend-source checks to prevent built-in defaults from contaminating the data.
    - **L361:** Spread calculation: `calculateQuoteSpreadPoints(bid, ask, digits)`, falling back to previous spread, then to `0`.
    - **L363–L382:** UTC day rollover cleanup block. L363–L365: shallow-copies `base` into `baseSpreadFields`. L366–L382: if `isUtcDayRollover`, deletes all day-dependent fields (`changePct`, `dailyChange`, `previousClose`, `dailyOpen`, `open`, `high`, `low`, `bidHigh`, `bidLow`, `askHigh`, `askLow`, `high24h`, `low24h`, `bidVolume`, `askVolume`) from the spread object. This ensures a new trading day starts clean without residual data from the previous day.
    - **L384–L455:** Final snapshot construction. L386: spreads `baseSpreadFields` (cleaned for rollovers). L387–L389: sets symbol, bid, ask. L393–L394: `prevBid`/`prevAsk` — when a price changed, stores the old value for UI color coding; otherwise preserves existing previous. L395–L396: digits and spread. L397–L404: conditionally spreads all high/low variants using the `=== undefined ? {} : { field }` pattern to avoid setting undefined values. L405: open. L408: `close` from `tick.last` with fallback. L409–L413: volume fields conditionally spread. L416: `volumeSource` set to `'backend'` only when volume exists. L419–L420: `changePct` and `dailyChange`. L423–L425: time fields (`feedTickAt`, `lastTickAt`, `lastReceivedAt`). L428: `lastPriceChangedAt` updated only when price actually changed. L429–L430: `previousClose`/`dailyOpen`. L434–L435: `source`/`authority` from tick with fallback. L440–L445: transport/stale/tradable/marketState/degraded/degradationReason — NOT carried over, always from the latest tick. L448–L451: sequence/tickId/ageMs/ageSec from tick. L454: `updateSeq` from the store's monotonic counter. L455: `as LiveQuoteSnapshot` type assertion.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. This module processes `QuoteTickEvent` objects that arrive via WebSocket connections established elsewhere. The tick fields consumed are: `symbol`, `bid`, `ask`, `last`, `digits`, `point`, `receivedAt`, `feedTickAt`, `previousClose`, `dailyOpen`, `open`, `bidHigh`, `bidLow`, `askHigh`, `askLow`, `high`, `low`, `high24h`, `low24h`, `changePct`, `dailyChange`, `bidVolume`, `askVolume`, `tickVolume`, `realVolume`, `volume`, `source`, `authority`, `transport`, `stale`, `tradable`, `marketState`, `degraded`, `degradationReason`, `sequence`, `tickId`, `ageMs`, `ageSec`.

- **Strengths:**
  - **L268:** The `ask < bid` validation is an excellent defensive check — real markets never have crossed/locked books, so rejecting inverted prices prevents data corruption from bad ticks.
  - **L300–L304:** UTC day rollover detection with `getUtcQuoteDay` is a robust approach that correctly handles timezone-independent day boundaries, essential for a global trading platform.
  - **L330–L333 and L336–L339:** The `hasInvalidExplicitChangePct` / `hasInvalidExplicitDailyChange` guards distinguish between "field was omitted" and "field was provided with an invalid value" — a sophisticated distinction that prevents both stale data and NaN contamination.
  - **L366–L382:** The explicit deletion of day-dependent fields on rollover is thorough and prevents 14 different stale fields from persisting into a new trading session.
  - **L248:** `now = Date.now()` as a default parameter enables deterministic testing without mocking the clock.
  - **L61–L65:** The `cachedVolume` field's detailed comment explaining its purpose as a display-only fallback, deliberately separated from `volume`/`volumeSource`, is excellent documentation of a non-obvious design decision.
  - **L440–L445:** Transport/status fields are explicitly NOT carried over from the previous snapshot, ensuring they always reflect the latest tick's status — this prevents stale transport info from misleading the UI.

- **Issues, Bugs & Risks:**
  - **L393–L394:** `prevBid`/`prevAsk` logic: `bidChanged ? base?.bid : base?.prevBid` — if the base is `undefined` (first tick), `base?.bid` evaluates to `undefined`, and `prevBid` will be `undefined`. This is correct but means the first tick always has no previous-value color reference, which is expected behavior but should be documented.
  - **L455:** The `as LiveQuoteSnapshot` type assertion at the end of the large spread object is necessary because TypeScript cannot verify that all conditional spread fields satisfy the type. However, it suppresses potential type mismatches — if `QuoteItem` changes, errors in the constructed object would not be caught.
  - **L318–L325:** The asymmetry between `bidHigh`/`bidLow`/`askHigh`/`askLow` (using `sameUtcDay`) and `high`/`low` (using `!isUtcDayRollover`) could be confusing. When `prevUtcDay === null` (no base), `isUtcDayRollover` is false, so `base?.high` is used even though no base exists — this is safe (`base?.high` is `undefined`) but the logic is inconsistent.
  - **L361:** `calculateQuoteSpreadPoints(bid, ask, digits) ?? base?.spread ?? 0` — the fallback to `0` when calculation fails could mask issues. If the spread function returns `undefined` for valid bid/ask due to a bug, the UI would show 0 spread instead of flagging an error.
  - **L71 (from addSymbolCatalog context, but L111 here):** The `toFiniteNumber` function at L111–L125 does not handle `boolean` inputs explicitly — `typeof true === 'boolean'` falls through to L124, returning `undefined`, which is correct. No issue.
  - **L301:** `base?.feedTickAt ?? base?.lastTickAt ?? base?.lastReceivedAt` — if none of these exist on the base (possible for a manually constructed snapshot), `getUtcQuoteDay(undefined)` returns `null`, making `sameUtcDay` false and potentially discarding valid preservation logic. This is an edge case for malformed base snapshots.
  - **L214–L222 (buildInitialLiveQuoteSnapshot):** The `tickVolume` and `realVolume` resolution checks `liveQuote?.volumeSource === 'backend'` — but `liveQuote` is typed as `Partial<QuoteItem>`, which may not have a `volumeSource` field depending on the type definition. If `QuoteItem` doesn't include `volumeSource`, this would be a type error.
  - **Performance concern at L101–L115 (addSymbolCatalog):** Not applicable here, but in `applyLiveQuoteTickToSnapshot` (L384–L455), the large object spread with 30+ fields creates a new object on every tick. For high-frequency updates (multiple ticks per second across many symbols), this generates significant garbage collection pressure. This is inherent to immutable data patterns in React Native but worth noting for performance-sensitive paths.

- **Recommended Changes & Improvements:**
  - Add a comment at L393–L394 documenting that `prevBid`/`prevAsk` will be `undefined` on the first tick (no previous value to color against).
  - Consider replacing `as LiveQuoteSnapshot` at L455 with a more type-safe construction pattern, such as building the object incrementally with explicit type narrowing, or at minimum adding a runtime validation step.
  - Add input validation for the `tick` parameter at the top of `applyLiveQuoteTickToSnapshot` to detect and log when ticks are rejected (L258–L269), which would aid debugging in production.
  - Consider adding a `tickCount` or `tickReceivedAt` field to help diagnose tick ordering issues in debugging sessions.
  - For the `buildInitialLiveQuoteSnapshot` function, add defensive checks for `liveQuote?.volumeSource` existence before accessing it at L217 and L221, or ensure the `QuoteItem` type includes this field in its definition.
  - The `LIVE_QUOTE_STALE_MS` at L36 is 15 seconds (from `MARKET_QUOTE_STALE_AFTER_MS`). Consider adding a comment about what happens during network disconnections — if the app reconnects after 30 seconds, all quotes will be stale until the next tick arrives. A re-subscription or batch-fetch mechanism on reconnection should be documented.


---
<!-- chunk:m12-c002 in=1137 out=1219 verified=true -->

## `src/features/quotes/MarketStatisticsScreen/index.ts` (Lines 1–9 of 9)

- **Purpose:** This file serves as the barrel/entry-point for the `MarketStatisticsScreen` sub-feature within the `src/features/quotes/` directory. It re-exports the `MarketStatisticsScreen` component from its co-located module (`./MarketStatisticsScreen`) so that consumers—such as navigation configuration files, feature index aggregators, or parent feature modules—can import the screen by referencing the folder path (`src/features/quotes/MarketStatisticsScreen`) without needing to know the internal file structure. This follows the standard React Native / Expo feature-based module pattern where each screen folder exposes a single public API via its `index.ts` barrel file.

- **Why We Use It:** This barrel-file pattern is a foundational architectural convention in this codebase. It decouples the import path from the internal file organization of each feature. Navigation stacks, route registries, or lazy-loading wrappers elsewhere in the app can import `MarketStatisticsScreen` from `@/features/quotes/MarketStatisticsScreen` (or a relative equivalent) rather than drilling into the implementation file (e.g., `MarketStatisticsScreen.tsx`). This reduces coupling, simplifies refactoring (internal file renames don't break external imports), and enables tree-shaking by exposing only the public API surface. Without this barrel, every consumer would need to know the exact filename (e.g., `MarketStatisticsScreen.tsx`), creating fragile import paths.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L6:** A block comment serves as a file header. It identifies the file name (`index.ts`), explains the purpose of this module (entry point for the Market Statistics folder), and states its role: to re-export the screen so other files can import it by the folder name. The `=====` lines are purely decorative visual delimiters, a convention used throughout this codebase for consistent file headers.
  - **L7:** Blank line for visual separation between the header comment block and the actual code content. This is a formatting convention that improves readability.
  - **L8:** `export { MarketStatisticsScreen } from './MarketStatisticsScreen';` — This is a re-export statement. It imports the named export `MarketStatisticsScreen` from the sibling file `./MarketStatisticsScreen` (which resolves to `./MarketStatisticsScreen.tsx` or `./MarketStatisticsScreen.ts` depending on the project's module resolution) and immediately re-exports it under the same name. This is the core and only functional line of the file. It uses the named re-export syntax (`{ Name }`), not a default export, which means the consuming module must also use a named import. The relative path `./MarketStatisticsScreen` assumes the actual component lives at `src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx` (or `.ts`), following the convention where the folder name and file name match.
  - **L9:** Trailing blank line. This is standard practice to satisfy POSIX text file conventions and some linters (e.g., `eol-at-uline` / `no-missing-final-newline`) that require a newline at the end of the file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **L8:** Clean, minimal barrel export — exposes exactly one named export (`MarketStatisticsScreen`), following the principle of least surface area. Consumers get only what they need.
  - **L1–L6:** Comprehensive header comment clearly documents the file's purpose, making onboarding and code navigation easier for developers.
  - The entire file correctly implements the feature-folder barrel pattern, ensuring internal file reorganization within `MarketStatisticsScreen/` does not break external import sites.

- **Issues, Bugs & Risks:**
  - **L8 (Implicit Dependency):** The re-export assumes the file `./MarketStatisticsScreen` exists and exports a named export called `MarketStatisticsScreen`. If the component file uses a `default export` instead of a named export, this will fail at compile time with a confusing re-export error. The actual export style of the target module must be verified.
  - **L8 (No `type` keyword):** If `MarketStatisticsScreen` is a React component function (which is typical), this is fine. However, if the project uses TypeScript strict mode with `isolatedModules`, and the export is type-only, the `export type` syntax would be needed. This is likely a runtime component, so this is a low risk.
  - **L8 (Single export only):** The barrel only re-exports `MarketStatisticsScreen`. If `MarketStatisticsScreen.tsx` also exports types, interfaces, constants, or sub-components that consumers might need (e.g., prop types for the screen), those are not forwarded. This could force consumers to bypass the barrel and import directly from the implementation file, defeating the purpose of the barrel pattern. This is a design decision rather than a bug, but worth noting.

- **Recommended Changes & Improvements:**
  - Verify that `./MarketStatisticsScreen` (i.e., `./MarketStatisticsScreen.tsx`) uses a named export (`export const MarketStatisticsScreen` or `export { MarketStatisticsScreen }`) rather than a default export. If it uses a default export, this barrel will break.
  - Consider whether related types (e.g., `MarketStatisticsScreenProps`) should also be re-exported from this barrel to provide a complete public API for the feature folder, especially if other files in the quotes feature module need to type-reference this screen's props.
  - No other changes are necessary — the file is minimal, correct, and follows established conventions.


---
<!-- chunk:m12-c003 in=10784 out=7893 verified=true -->

## `src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx` (Lines 1–650 of 654)

---

- **Purpose:** This file implements the "Market Statistics" screen within the RTX5 mobile trading application. It presents real-time instrument price data (BID/ASK), session-level analytics (high/low, open, previous close, mid price, volume, last tick time), a day-range caliper visualization, and a live/snapshot status indicator. It acts as a read-only analytics dashboard for a selected trading instrument, derived from WebSocket live quotes, REST-backed instrument metadata, and daily candle data. The screen is routed at `/quotes/market-statistics`.

- **Why We Use It:** This screen serves as a dedicated, zero-overhead analytics view that avoids duplicating trade-execution logic (which lives in the Quote Details screen) or static contract rules (which live on Properties). It leverages a shared `quoteInfoLaunchController` store to coordinate launch animations between parent navigation and this route, uses `useDeferredRouteContentReady` for lazy mounting, and delegates heavy computation to `useMemo` to prevent re-renders during rapid WebSocket price updates. The component separation between `MarketStatisticsScreen` (shell/gate) and `MarketStatisticsInteractiveContent` (body) enables a lightweight launch skeleton to display while the heavy content mounts.

---

### Line-by-Line & Comment Walkthrough

- **L1–15:** File-level comment block. Describes the screen as a "dedicated Market Statistics screen" with "zero internal duplication and zero static contract rules." Explicitly enumerates the visual sections from top to bottom: Apple HIG header, instrument masthead, BID/ASK tick card with 3-column strip, session prices key-value list, and day range card. This documents the screen's layout contract and design intent for maintainers.

- **L17–55:** Import block. Pulls in:
  - `FastPressable` (aliased to `Pressable`) — an optimized touch target wrapper (L17).
  - `Ionicons` for vector icons (L18).
  - `useLocalSearchParams`, `useRouter` from expo-router for route params and programmatic navigation (L19).
  - `useIsFocused` from React Navigation for focus-state gating (L20).
  - React hooks: `useCallback`, `useEffect`, `useMemo`, `useRef`, `useSyncExternalStore` (L21).
  - React Native core: `ScrollView`, `Text`, `View`, `Platform` (L22).
  - `useSafeAreaInsets` for notch/status-bar padding (L23).
  - Domain types and hooks: `QuoteItem`, `useMarketData`, `useLiveQuoteSnapshot`, `useIosScrollPauseHandlers`, `useIsDarkTheme`, `useTheme`, `fmt`, `formatBackendPrice`, `formatBackendDailyChange` (L25–33).
  - Navigation helpers: `safeRouterBack`, `scheduleBackNavigationAfterVisualFrame` (L34–37).
  - Symbol normalization: `normalizeSymbol` (L38).
  - Instrument metadata from REST: `useInstrumentMeta` (L39).
  - Daily candle data: `useLatestDailyCandle` (L40).
  - Day-range resolution: `resolveQuoteDayRange` (L41).
  - i18n: `useTranslation` (L42).
  - iOS-specific UI components: `IosGlassSurface`, `splitIosTicketPrice` (L43–44).
  - Instrument metadata lookup: `getMeta` (L45).
  - Styles factory: `makeMarketStatisticsStyles` (L46).
  - Launch shell component: `QuoteInfoLaunchShell` (L47).
  - Launch controller state machine: `beginQuoteInfoBackCover`, `completeQuoteInfoLaunch`, `markQuoteInfoLaunchCovered`, `quoteInfoLaunchController`, `scheduleQuoteInfoBackCoverRemoval` (L48–54).
  - Deferred mount utility: `useDeferredRouteContentReady` (L55).

- **L57:** `MARKET_STATS_IOS_HEADER` constant — boolean flag set to `true` only on iOS, used to conditionally render the Apple HIG borderless header with glass back orb vs. the standard Android back arrow.

- **L59:** `StatDirection` type — union of `'up' | 'down' | 'neutral'` used for tick-direction coloring of bid/ask values.

- **L61–64:** `StatRow` type — `{ label: string; value: string }` used for the session prices key-value list. Simple data shape for mapping over UI rows.

- **L66:** `clampPercent` utility — clamps a numeric value to [0, 100]. Used for the day-range position percentage to prevent visual overflow beyond the track bounds.

- **L68–69:** `finiteOr` utility — returns the `value` if it is a finite number, otherwise returns `fallback`. Guards against `NaN`, `Infinity`, `undefined`, and `null` values propagated from incomplete WebSocket data.

- **L71–76:** `formatVolume` function — formats volume for display: returns `'--'` for non-finite values, abbreviates ≥1M as `X.XXM`, ≥1K as `X.XK`, otherwise uses `toLocaleString()`. This prevents oversized numbers from breaking the compact card layout.

- **L78–81:** `formatMarketPrice` function — formats a price value using `formatBackendPrice` if the value is a positive finite number, otherwise returns `'--'`. Guards against zero/negative/N/A prices.

- **L83–88:** `formatMidPrice` function — formats a mid-price with adaptive decimal precision. Detects half-point prices (e.g., 1.2345 with 2-digit precision) by checking if `value * 10^digits` has a fractional remainder > 1e-6, then uses `digits + 1` (capped at 6) to show the extra decimal place. This handles the common case where mid = (bid + ask) / 2 produces a half-pip result.

- **L90–93:** `formatTickTime` function — formats a timestamp as a 24-hour `en-GB` locale time string, or `'--'` if the timestamp is missing/invalid.

- **L95–104:** `pickLatestTimestamp` function — aggregates multiple possible timestamp fields from a `QuoteItem` (`lastReceivedAt`, `lastTickAt`, `feedTickAt`, `lastPriceChangedAt`), filters to finite numbers, and returns the maximum or `undefined`. This ensures the "Last Tick" display uses the most recent known update regardless of which field the backend populates.

- **L106–111:** `resolveDirection` function — compares `current` against `previous` to determine tick direction. Returns `'neutral'` if `previous` is undefined/non-finite (e.g., on first tick), `'up'` if current > previous, `'down'` if current < previous, else `'neutral'`.

- **L113–116:** JSDoc comment for the `MarketStatisticsScreen` export. Describes it as the route component for `/quotes/market-statistics`, painting a "lightweight launch shell until focused, then mounts the full interactive Market Statistics body."

- **L117:** Component declaration `export function MarketStatisticsScreen()`.

- **L118:** `isScreenFocused` — uses `useIsFocused()` to detect whether this route is the currently focused screen in the navigation stack.

- **L120–124:** `useSyncExternalStore` subscription to `quoteInfoLaunchController`. Subscribes to the external launch controller store to get `launchSnapshot`. Uses `getSnapshot` for both client and server snapshots (no SSR in React Native, so this is safe).

- **L126–127:** `launchCovers` — boolean derived from `launchSnapshot.visible && launchSnapshot.destination === 'market-statistics'`. Indicates whether the launch animation overlay is currently covering this destination.

- **L129:** `deferredReady` — uses `useDeferredRouteContentReady(0, isScreenFocused)` with a 0ms delay. This defers heavy content mounting until after the screen focus transition settles, preventing jank during navigation.

- **L131–136:** `bodyMountedRef` logic — imperative `useRef` that tracks whether the body content should be mounted. When the screen loses focus, it resets to `false` (unmount body to save memory). When focused AND either `deferredReady` is true or `launchCovers` is true, it sets to `true` (mount body). This conditional mounting avoids rendering the full component tree during navigation transitions.

- **L138:** `contentReady` — combined boolean: `isScreenFocused && bodyMountedRef.current`. Both conditions must be true for the interactive content to render.

- **L140:** `routeSymbol` — extracted from route params, defaults to `'EURUSD'`.

- **L141:** `symbol` — normalized via `normalizeSymbol()` and memoized on `routeSymbol`. Normalization likely handles case/format differences.

- **L142:** `router` — expo-router instance for programmatic navigation.

- **L144–145:** Refs for focus tracking: `wasFocusedRef` tracks whether the screen has ever been focused (to detect unfocus transitions), `backNavigationStartedRef` prevents duplicate back navigations.

- **L147–165:** `useEffect` for focus lifecycle management:
  - When focused (L148–156): sets `wasFocusedRef = true`, resets `backNavigationStartedRef`, and if `contentReady` is true, calls `markQuoteInfoLaunchCovered('market-statistics')` to inform the launch controller that this screen is now fully visible.
  - When unfocused (L159–164): if the screen was previously focused, resets `wasFocusedRef`, and if back navigation hasn't started (i.e., this is a tab switch away, not a back press), calls `completeQuoteInfoLaunch('market-statistics')` to clean up the launch controller state.

- **L167–185:** `handleBack` callback:
  - Guards against duplicate invocations via `backNavigationStartedRef` (L168–170).
  - For iOS/Android (L174–177): calls `safeRouterBack` immediately to `/(tabs)/quotes`.
  - For other platforms (L179–184): uses the launch controller's back-cover mechanism — begins a back cover animation, schedules navigation after the next visual frame, then removes the cover. This provides a smooth animated transition.
  - Dependencies: `[router, symbol]`.

- **L187–197:** Conditional render: if `!contentReady`, renders `QuoteInfoLaunchShell` — a lightweight placeholder with back button, destination label, symbol, and a localized back-latency label. This avoids mounting the heavy content tree during navigation.

- **L199:** If `contentReady` is true, renders `MarketStatisticsInteractiveContent` with the `onBack` handler.

- **L202–206:** `MarketStatisticsInteractiveContentProps` type definition. Props: `onBack` (required callback), `symbol` (optional override), `active` (optional override for focus state). Exported for external testing or embedding.

- **L208–212:** `MarketStatisticsInteractiveContent` component declaration with destructured props.

- **L213:** `t` — i18n translation function from `useTranslation()`.

- **L215–219:** Symbol resolution: uses `symbolOverride` prop first, falls back to route param `routeSymbol`, normalized via `normalizeSymbol()`. Memoized on `[routeSymbol, symbolOverride]`.

- **L221–222:** `T` — theme tokens from `useTheme()`. `isDark` — boolean dark-mode flag.

- **L223:** `insets` — safe area insets for device notch/status bar.

- **L225–227:** `isScreenFocused` for detecting focus state. `active` — uses `activeOverride` prop if provided, otherwise falls back to `isScreenFocused`. `iosScrollPauseHandlers` — scroll event handlers for pausing animations during scrolling on iOS.

- **L229:** `liveQuotes` — fetches live WebSocket market data for the current symbol, gated by `active`.

- **L230:** `liveSnapshot` — live quote snapshot for the symbol, with platform-specific refresh interval (120ms on iOS, 0 on Android).

- **L231:** `remoteMeta` — instrument metadata fetched from a REST endpoint (name, category, sector, digits, point, contractSize).

- **L232:** `dailyRangeCandle` — daily candle data for the symbol, used for range calculations.

- **L234–278:** `q` (quote) — the core merged quote object, computed via `useMemo`:
  - **L235:** Casts `liveQuotes[symbol]` to `Partial<QuoteItem> | undefined`.
  - **L236–242:** Volume resolution cascade: prefers `live.volume`, then `liveSnapshot.volume`, then falls back to `dailyRangeCandle.volume` if the live/candle volume is positive or undefined.
  - **L243:** Volume source tracking — uses `live.volumeSource` or `liveSnapshot.volumeSource`, defaults to `'backend'`.
  - **L244–245:** Bid/Ask extraction via `finiteOr()` with `NaN` fallback.
  - **L247:** Digits resolution: `live.digits ?? liveSnapshot.digits ?? remoteMeta.digits ?? 2` — multi-source fallback chain.
  - **L248:** Point/tick size: `remoteMeta?.point ?? live?.point ?? live?.tickSize ?? liveSnapshot?.point ?? (1 / 10^digits)` — prioritizes REST metadata over WebSocket fields.
  - **L250–255:** Spread computation: uses raw spread if > 0, otherwise computes `|ask - bid| / point` if both are finite and point > 0, else 0.
  - **L257–271:** Merges `liveSnapshot` and `live` into the base quote, overrides bid/ask with `finiteOr`-guarded values, conditionally sets volume/volumeSource, and includes changePct, high, low, contractSize, swapLong, swapShort, and computedSpread.
  - **L273–275:** Post-merge override: `remoteMeta.contractSize` takes precedence over the merged base.
  - **L278:** Dependencies: `[dailyRangeCandle, liveQuotes, liveSnapshot, symbol, remoteMeta]`.

- **L280–287:** `quoteForRange` — extracts bid/high/low for the day-range calculation, using `bidHigh`/`bidLow` from `liveSnapshot` if available (cast via type assertion), falling back to `q.high`/`q.low`.

- **L289–292:** `dayRange` — calls `resolveQuoteDayRange()` with `quoteForRange` and `dailyRangeCandle` to compute the day's high/low range.

- **L294:** `bidHigh` — resolves to `dayRange.dayHigh` if finite and positive, otherwise `q.high`.

- **L295:** `bidLow` — resolves to `dayRange.dayLow` if not `Infinity`, otherwise `q.low`. Note: uses `!== Infinity` rather than `Number.isFinite()` — this is intentional to allow the sentinel value `Infinity` from `resolveQuoteDayRange` to trigger the fallback.

- **L297–311:** `askHigh` and `askLow` — resolved via type-cast access on `liveSnapshot` and `q` objects, with finite/positive checks, falling back to `NaN`. These are computed outside `useMemo` despite being derived values (potential issue noted below).

- **L313–322:** `openPrice` — resolved with priority: `dailyRangeCandle.open` (if finite > 0), then `liveSnapshot.dailyOpen ?? liveSnapshot.open`, then `q.open ?? snapshotOpen`, finally `NaN`. This multi-source cascade handles varying backend data availability.

- **L324–330:** `previousClosePrice` — resolved from `liveSnapshot.previousClose` or `q.previousClose` with finite/positive checks, NaN fallback.

- **L332–335:** Derived display values:
  - `isUp` — daily change direction based on `changePct >= 0`.
  - `priceDigits` — instrument decimal precision, default 2.
  - `pip` — pip value = `1 / 10^priceDigits`.
  - `midPrice` — arithmetic average of bid and ask, defaulting to 0 for non-finite values.

- **L337–340:** Computed change metrics:
  - `absoluteChange` — bid minus open price, only if both bid and open are finite and positive.
  - `pointsChange` — absolute change divided by pip, NaN-guarded.

- **L342–347:** Day-range percentage calculations:
  - `rangeSpan` — high minus low.
  - `rangePositionPct` — where mid sits within the range as a percentage (clamped to [0, 100]), defaults to 50 if data is incomplete.
  - `rangePct` — range as a percentage of the low price, 0 if data is invalid.

- **L349–350:** `latestTickAt` — resolved via `pickLatestTimestamp(q)`. `hasQuotePrice` — boolean indicating valid bid/ask pair exists.

- **L352–353:** Color constants: `liveEmerald` (dark: `#22C55E`, light: `#16A34A`) and `snapshotAmber` (dark: `#F59E0B`, light: `#D97706`) for status indicators.

- **L354–355:** Feed state booleans:
  - `isFeedLive` — true when has valid price, trade is allowed, and transport is WebSocket.
  - `isFeedSnapshot` — true when has valid price, trade is allowed, but transport is NOT WebSocket.

- **L357–363:** `marketStatusLabel` — tri-state label: "Unavailable" (no price), "Closed" (trade not allowed), "Live" (WebSocket feed), or "Snapshot" (other transport).

- **L365–385:** Status visual styling — multi-level ternary chain for color, background, and border:
  - Live → emerald green
  - Snapshot → amber
  - Closed → red (`T.down`)
  - Unavailable → muted gray

- **L387–394:** Instrument metadata resolution:
  - `localMeta` — static fallback from `getMeta(symbol)`.
  - `instrumentName`, `instrumentCategory`, `instrumentSector` — remote metadata takes precedence over local.
  - `instrumentDescriptor` — category and sector joined with ` · `, each translated via `t()`.

- **L396–397:** Tick direction resolution for bid and ask using `resolveDirection()`.

- **L399–405:** Performance display values:
  - `hasDailyChange` — checks if `changePct` is finite.
  - `changeAccent` — green for up, red for down, muted for no change.
  - `signedChange` — formatted via `formatBackendDailyChange()`.
  - `signedPoints` — formatted with sign prefix and locale string, or `'--'`.
  - `spreadPointsText` — spread value formatted to 2 decimal places then parsed back to remove trailing zeros.

- **L407–418:** `sessionRows` — memoized array of `StatRow` objects for the session prices table: Bid High, Bid Low, Ask High, Ask Low, Open Price, Prev Close, Mid Price, Volume, Last Tick. Each uses `formatMarketPrice()` or `formatMidPrice()` or `formatVolume()` or `formatTickTime()`. Dependencies include all resolved values.

- **L420:** `styles` — memoized style object from `makeMarketStatisticsStyles(T, isDark)`.

- **L421:** `displaySymbol` — formatted symbol string via `fmt.symbol()`.

- **L423–426:** BID/ASK text formatting: `bidText`/`askText` formatted via `formatMarketPrice()`, then split into components (lead, big, raised) via `splitIosTicketPrice()` for the iOS-style typographic layout.

- **L428–430:** Tick coloring: emerald for uptick, `T.down` (red) for downtick, `T.text` for neutral. Comment documents the "unified institutional live-tick coloring" pattern.

- **L432–482:** Header JSX:
  - Root `View` with `styles.root` (L432).
  - Header container with safe area insets applied as padding (L435–443).
  - Header row with three slots: left (back button), center (title), right (spacer) (L445–481).
  - Back button (L447–473): `FastPressable` with `activateOnPressIn` for instant feedback, `hitSlop={15}` for larger touch target, accessibility role/label. Conditionally renders `IosGlassSurface` on iOS (L458–465), and uses platform-specific icons (`chevron-back` on iOS, `arrow-back` on Android) with appropriate sizing (L467–472).
  - Title text "Market Statistics" (L477).
  - Right spacer for layout balance (L480).

- **L484–500:** ScrollView configuration:
  - `keyboardShouldPersistTaps="always"` for input handling (L485).
  - `canCancelContentTouches` enabled on iOS (L486).
  - iOS scroll pause handlers for animation pausing during scroll (L487–490).
  - Content container with bottom padding accounting for safe area + 14px, and left/right insets (L492–499).
  - Vertical scroll indicator hidden (L500).

- **L502–516:** Instrument masthead section:
  - Top row with symbol text and status badge (L504–509).
  - Status badge includes a colored dot and label text with background/border styling (L506–509).
  - Instrument name text (L512).
  - Conditional instrument descriptor (category · sector) (L513–515).

- **L518–582:** BID/ASK tick card + performance strip:
  - Card container (L519).
  - Quote row with BID side (L521–537) and ASK side (L541–557), separated by a divider (L539).
  - Each side has: label row with directional arrow icon (L522–527, L542–547), and a price line split into lead/big/raised components (L528–536, L548–556).
  - Performance strip (L560–581): three items separated by dividers — Net Change (signed percentage), Points (signed integer), Spread (numeric value). Each uses colored text based on direction.

- **L584–598:** Session Prices section:
  - Section header with "Session Prices" label and "Realtime" meta tag (L585–588).
  - Card with mapped `sessionRows` (L589–598): each row shows a translated label and formatted value, with border separation between rows.

- **L600–649:** Day Range caliper card:
  - Header with title "Day Range" and readout showing range percentage and position percentage (L601–608).
  - Visual range track (L610–625): a horizontal bar with a fill view (width = `rangePositionPct%`) and a knob view (positioned at `rangePositionPct%`). Uses `as any` type assertion for the CSS percentage strings.
  - Three endpoint blocks in a row (L627–648): Low value, Current (bid) value, High value — each with label and formatted price.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **No direct URL literals in this file.** All data is consumed via hooks (`useMarketData`, `useLiveQuoteSnapshot`, `useInstrumentMeta`, `useLatestDailyCandle`) that abstract the underlying WebSocket subscriptions and REST API calls.
  - Implicit data contracts:
    - `QuoteItem` shape: expects fields `bid`, `ask`, `bidHigh`, `bidLow`, `askHigh`, `askLow`, `digits`, `point`, `tickSize`, `spread`, `volume`, `volumeSource`, `changePct`, `high`, `low`, `contractSize`, `swapLong`, `swapShort`, `open`, `prevBid`, `prevAsk`, `tradeAllowed`, `transport`, `lastReceivedAt`, `lastTickAt`, `feedTickAt`, `lastPriceChangedAt`, `dailyOpen`, `previousClose`.
    - `remoteMeta` shape: expects `name`, `category`, `sector`, `digits`, `point`, `contractSize`.
    - `dailyRangeCandle` shape: expects `open`, `volume`.
  - `transport` field determines whether the data source is WebSocket ('websocket') or REST snapshot.
  - `tradeAllowed` boolean controls market open/closed status display.

---

### Strengths

1. **Robust null/NaN defense (L66–111):** The `finiteOr`, `clampPercent`, `formatMarketPrice`, and `formatMidPrice` utilities consistently guard against NaN, Infinity, undefined, and null values from incomplete WebSocket data, preventing display corruption.

2. **Multi-source fallback cascades (L234–278, L313–322):** The quote merge strategy uses a well-defined priority chain (live quotes → live snapshot → remote metadata → candle data → defaults), ensuring data availability even when some sources are temporarily unavailable.

3. **Launch controller integration (L120–165):** The `quoteInfoLaunchController` store subscription with `useSyncExternalStore` provides a clean external-state pattern for coordinating navigation animations without prop drilling.

4. **Deferred mounting pattern (L129–138, L187–197):** The separation between `MarketStatisticsScreen` (shell) and `MarketStatisticsInteractiveContent` (body) with `useDeferredRouteContentReady` prevents heavy component rendering during navigation transitions.

5. **Bidirectional back handler (L167–185):** The `handleBack` callback correctly prevents duplicate navigations via `backNavigationStartedRef` and uses platform-specific back strategies (immediate for iOS/Android, animated cover for other platforms).

6. **Session row memoization (L408–418):** All session price values are computed in a single `useMemo` block with complete dependency arrays, minimizing unnecessary re-renders during rapid price updates.

7. **Accessibility support (L455–456):** The back button includes `accessibilityRole="button"` and `accessibilityLabel` for screen reader support.

8. **iOS scroll pause integration (L227, L487–490):** Proper integration of `useIosScrollPauseHandlers` prevents animation jank during scrolling on iOS devices.

---

### Issues, Bugs & Risks

1. **`askHigh`/`askLow` computed outside `useMemo` (L297–311):** Unlike `bidHigh` (L294) and `bidLow` (L295) which are simple inline expressions, `askHigh` and `askLow` are also inline expressions that depend on `liveSnapshot` and `q`. These are recalculated on every render without memoization, unlike the other derived values. While not a bug per se, it is inconsistent with the memoization pattern used elsewhere and could cause unnecessary recalculations during rapid updates.

2. **Type assertions via `as` casts (L283, L298, L306, L317, L325):** Multiple `(liveSnapshot as { bidHigh?: number } | undefined)` and similar casts are used to access fields not present in the declared `QuoteItem` type. This suggests a type mismatch between the hook's return type and the actual runtime data. If the backend adds/removes these fields, TypeScript won't catch the discrepancy.

3. **`as any` type assertion for percentage strings (L615, L621):** The `width: \`${rangePositionPct}%\` as any` pattern is a React Native style type workaround. While functional, this bypasses type checking and could mask style errors.

4. **Potential stale closure in `handleBack` (L167–185):** The `handleBack` callback captures `symbol` in its dependency array but uses it inside `beginQuoteInfoBackCover`. If `symbol` changes between renders (e.g., user navigates to a different instrument), the stale `handleBack` could reference the old symbol. The dependency array `[router, symbol]` should mitigate this, but the `backNavigationStartedRef` guard (L168–170) could prevent the new handler from firing if the old one already set the ref.

5. **`midPrice` calculation uses `||` instead of nullish coalescing (L335):** `(q.bid || 0) + (q.ask || 0)` will treat `0` as falsy, but more importantly, if `q.bid` is a valid `0` (unlikely for prices but possible in edge cases), it would be replaced by `0` anyway. The `||` operator is used instead of `??` (nullish coalescing), which is inconsistent with the rest of the file's pattern.

6. **Missing `export default` (L200):** The file exports `MarketStatisticsScreen` as a named export only. Depending on the expo-router file-based routing convention, a default export may be required for the route to be registered correctly. This should be verified against the router configuration.

7. **`pointsChange` color logic inconsistency (L570):** The points color uses `pointsChange >= 0 ? T.up : T.down`, but when `pointsChange` is `NaN`, `NaN >= 0` evaluates to `false`, showing `T.down` (red) for missing data. This should arguably show `T.textMuted` like the `changeAccent` logic on L400.

8. **File appears truncated at 650 lines (total 654):** The file is listed as having 654 total lines but only 650 are provided. The closing of the component (closing `</ScrollView>`, `</View>`, and the function closing brace `}`) plus potentially an `export default` statement are missing from this slice.

9. **Volume resolution cascade complexity (L236–242):** The volume resolution logic has a nested ternary with mixed conditions that is difficult to follow. The condition `dailyRangeCandle && (dailyRangeCandle.volume > 0 || rawQuoteVolume === undefined)` on L240 could produce unexpected results when `dailyRangeCandle.volume` is `0` but `rawQuoteVolume` is defined and positive — the `rawQuoteVolume > 0` check on L238 would have already selected it, so the `dailyRangeCandle` branch only fires when `rawQuoteVolume` is undefined or ≤ 0, which is correct but fragile.

10. **No error boundary or loading state:** The component assumes data hooks (`useMarketData`, `useLiveQuoteSnapshot`, etc.) will always resolve. If the WebSocket connection fails or the REST endpoint returns an error, the component will render with NaN/`'--'` values but provide no explicit error indication to the user beyond the status badge.

---

### Recommended Changes & Improvements

1. **Add explicit `export default` for expo-router compatibility** if the file-based routing system requires it. Verify against the router's convention.

2. **Fix `pointsChange` color for NaN case (L570):** Change to `(Number.isFinite(pointsChange) && pointsChange >= 0 ? T.up : Number.isFinite(pointsChange) ? T.down : T.textMuted)` to handle the NaN edge case consistently with `changeAccent`.

3. **Replace `||` with `??` for midPrice calculation (L335):** Use `((q.bid ?? 0) + (q.ask ?? 0)) / 2` for nullish coalescing consistency with the rest of the file's patterns.

4. **Consider memoizing `askHigh`/`askLow` (L297–311):** Wrap in `useMemo` with `[liveSnapshot, q]` dependencies for consistency, or better yet, move the type assertions into a shared utility that properly types the extended quote fields.

5. **Define an extended quote type** that includes `bidHigh`, `bidLow`, `askHigh`, `askLow`, `dailyOpen`, `previousClose` to eliminate the need for `as` type assertions at L283, L298, L306, L317, L325.

6. **Add error/empty state handling:** Consider adding a check for when no data is available at all (e.g., all fields are NaN/undefined) to show a meaningful "No data available" message rather than a grid of `'--'` values.

7. **Simplify volume resolution (L236–242):** Refactor the nested ternary into a clear cascade with early returns or a helper function to improve readability:
   ```ts
   const resolveVolume = (raw: number | undefined, candle: typeof dailyRangeCandle) => {
     if (raw !== undefined && raw > 0) return raw;
     if (candle && candle.volume > 0) return candle.volume;
     return raw;
   };
   ```

8. **Add `Platform.OS` guard for `IosGlassSurface` (L458–465):** The `MARKET_STATS_IOS_HEADER` flag already handles this, but the conditional rendering of `IosGlassSurface` inside the `Pressable` means the glass surface won't appear on Android even if the iOS styling is desired for cross-platform consistency in future iterations.

9. **Consider adding analytics/telemetry events** for screen view, symbol changes, and back navigation to support product analytics and debugging.


---
<!-- chunk:m12-c004 in=6839 out=7447 verified=true -->

## `src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx` (Lines 651–654 of 654)

- **Purpose:** This is the final closing segment of the MarketStatisticsScreen component file. It closes the JSX return tree and the function body of the top-level component export.

- **Why We Use It:** Standard React functional component structure — the closing `</View>` tag and `}` brace terminate the component's render output and function scope, respectively. The trailing blank line (L654) is a conventional file-ending newline.

- **Line-by-Line & Comment Walkthrough:**
  - **L651:** `</View>` — Closes the outermost `<View>` container that wraps the entire Market Statistics screen layout. This corresponds to the root `styles.root` style defined in `styles.ts` at L27–30, which provides `flex: 1` and the themed background color.
  - **L652:** `);` — Closes the JSX expression passed to the component's return statement.
  - **L653:** `}` — Closes the function body of the `MarketStatisticsScreen` component.
  - **L654:** Empty trailing newline — standard POSIX file-termination convention.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This segment contains only closing syntax with no network or data-fetching logic.

- **Strengths:** Clean, minimal closure without superfluous code. The component structure is standard and unambiguous.

- **Issues, Bugs & Risks:** None observed in this slice. This is a trivial closing segment of a larger file; no logic errors can exist in closing braces alone.

- **Recommended Changes & Improvements:** None. This segment is purely structural.

---

## `src/features/quotes/MarketStatisticsScreen/styles.ts` (Lines 1–407 of 407)

- **Purpose:** This file defines the complete stylesheet for the Market Statistics screen, which displays detailed instrument statistics (bid/ask quotes, performance metrics, session prices, and a day-range visual caliper). The styles follow a "monochrome institutional" design language shared across the RTX5 app, with dark/light theme support, platform-specific adaptations for iOS vs Android, and tabular numerals for financial data alignment.

- **Why We Use It:** This is a factory-function pattern (`makeMarketStatisticsStyles`) that accepts `ThemeColors` and an `isDark` boolean parameter. This pattern is necessary because React Native's `StyleSheet.create` is evaluated once at module load time, but dynamic theming requires re-creation when the theme changes. The file is consumed by the `MarketStatisticsScreen` component to produce a consistent visual presentation for market data across dark/light modes and iOS/Android platforms.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–7:** File header comment block. Declares the file as `styles.ts`, describes its purpose as "monochrome institutional styles" for the Market Statistics screen. Documents that it shares the `#121212`/`#1E1E1E` dark backgrounds, `16px` card radius, and hairline divider grammar with Quote Details and Properties screens for visual consistency.
  - **L9:** Imports `Platform` and `StyleSheet` from `react-native`. `Platform` is used for iOS/Android conditional styling; `StyleSheet` provides the style creation API and `hairlineWidth` constant.
  - **L10:** Imports the `ThemeColors` type from the shared glass UI theme module (`../../../ui/theme/glass`). This type defines all semantic color tokens (e.g., `T.text`, `T.bg`, `T.textSub`, `T.textMuted`).
  - **L11–17:** Imports typography constants from `../../../ui/theme/typography`: `FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, and `TABULAR_NUMS`. These are design system tokens ensuring consistent font rendering across the app. `TABULAR_NUMS` provides the `fontVariant: 'tabular-nums'` property for monospaced digit alignment in financial data.
  - **L19:** Export of the factory function `makeMarketStatisticsStyles(T: ThemeColors, isDark: boolean)`. Accepts the resolved theme object and a boolean dark-mode flag.
  - **L20:** `const isIos = Platform.OS === 'ios';` — Caches the platform check to avoid repeated `Platform.OS` access. Used throughout for iOS-specific header dimensions and border treatment.
  - **L21:** `const pageBg = isDark ? '#121212' : T.bg;` — Hard-codes `#121212` for dark mode background instead of using `T.bg`. This ensures a consistent deep-black background in dark mode regardless of theme token drift.
  - **L22:** `const panelBg = isDark ? '#1E1E1E' : '#FFFFFF';` — Dark panel background of `#1E1E1E` (slightly lighter than page) for card elevation; light mode uses pure white `#FFFFFF`.
  - **L23:** `const cardBorder = isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0';` — Card border color. Dark mode uses a semi-transparent slate color; light mode uses a solid light gray.
  - **L24:** `const hairline = isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7';` — Hairline divider color for separating rows within cards. Very low opacity in dark mode for subtlety.
  - **L26:** `return StyleSheet.create({` — Begins the style definition object. All styles are created at factory invocation time, not at module load time.
  - **L27–30 (`root`):** Root container style. `flex: 1` fills available space; `backgroundColor: pageBg` applies the themed background.
  - **L32–37 (`headerContainer`, comment + definition):** Comment at L32 explains "Native borderless top bar on iOS; clean bordered top bar on Android." L33–37 define the header container with `pageBg` background and a conditional bottom border — zero-width on iOS (native navigation bar handles it), hairline-width on Android. The border color varies by dark/light mode with low opacity.
  - **L38–44 (`headerRow`):** Header row layout. Height differs by platform (44pt iOS vs 52pt Android). Uses `space-between` justification with platform-specific horizontal padding (14 iOS, 10 Android).
  - **L45–49 (`headerSideSlot`):** Left side slot for navigation buttons. Fixed 44pt width, left-aligned.
  - **L50–64 (`backButton`):** Back button uses a ternary: iOS gets a 36×36 circular button (`borderRadius: 18`), Android gets a 42×42 rectangular button with 4pt padding. This accommodates platform navigation conventions.
  - **L65–69 (`headerCenter`):** Centered header content area with `flex: 1` and `minWidth: 0` to allow text truncation.
  - **L70–76 (`headerTitle`):** Title text with platform-conditional font sizing (titleSm on iOS, xl on Android), weight (semibold iOS, medium Android), and letter spacing (only iOS gets the title letter spacing). Colors from theme token `T.text`.
  - **L77–80 (`headerRightSpacer`):** Fixed-size invisible spacer (44×36) to balance the left slot for symmetric header layout.
  - **L82–85 (`scrollView`):** Scrollable container with `flex: 1` and themed background.
  - **L86–88 (`scrollContent`):** Content wrapper inside the scroll view. Platform-conditional top padding (0 iOS, 4 Android) for visual spacing below the header.
  - **L90–95 (`masthead`, comment + definition):** Comment: "Pure typographic instrument masthead directly on the screen canvas." Padding of 16 horizontal, 4 top, 10 bottom — provides breathing room for the instrument symbol display.
  - **L96–101 (`mastheadTopRow`):** Horizontal row for the symbol and status badge. `space-between` layout with 10pt gap.
  - **L102–109 (`symbolText`):** Hero-sized symbol text. `flexShrink: 1` allows truncation if the symbol is very long. Bold weight, negative letter spacing (-0.6) for tight display typography.
  - **L110–119 (`statusRow`):** Pill-shaped status indicator. Uses a 999pt border radius for full rounding, 1pt border, 5pt gap between dot and text, and small padding for compact pill appearance.
  - **L120–124 (`statusDot`):** 6×6 circle (`borderRadius: 3`) for the status indicator dot. Color is set dynamically (not in this stylesheet — likely applied inline).
  - **L125–130 (`statusText`):** Small semibold text inside the status pill. `letterSpacing: 0.2` for slight tracking.
  - **L131–137 (`instrumentName`):** Secondary text for instrument name (e.g., "Bitcoin/US Dollar"). Uses `T.textSub` (subtle color), medium font size, regular weight.
  - **L138–144 (`instrumentDescriptor`):** Tertiary text for instrument description. Uses `T.textMuted` (even more subtle), small font size, regular weight.
  - **L146–155 (`card`, comment + definition):** Comment: "Unified monochrome institutional card (zero heavy shadows, crisp 1px border)." 14pt horizontal margin, 10pt bottom margin, 16pt border radius, `overflow: 'hidden'` to clip children to rounded corners, `panelBg` background, 1pt border with `cardBorder`.
  - **L157–162 (`quoteRow`, comment + definition):** Comment: "Live read-only BID / ASK split-pip tick band." Horizontal flex row with `direction: 'ltr'` and `alignItems: 'stretch'` so both sides match height.
  - **L163–169 (`quoteSide`):** Each quote side (bid or ask). Equal flex distribution (`flex: 1`), `minWidth: 0` for overflow protection, 10/11/14pt padding (top/bottom/horizontal).
  - **L170–173 (`quoteDivider`):** Vertical hairline between bid and ask columns. Uses `StyleSheet.hairlineWidth` for 1-device-pixel precision; themed `hairline` background.
  - **L174–179 (`quoteLabelRow`):** Label row within each quote side. `space-between` with 4pt bottom margin for the price below.
  - **L180–186 (`quoteLabel`):** Small uppercase label ("BID" / "ASK"). Uses `T.textMuted`, extra-small font, semibold weight, 0.7 letter spacing for a label-like appearance.
  - **L187–191 (`quotePriceLine`):** Container for the price value. Baseline-aligned, center-justified horizontal row.
  - **L192–199 (`quotePriceLead`):** Price prefix text (e.g., currency symbol). Uses `T.text`, extra-large font, medium weight, tabular nums, -0.2 letter spacing.
  - **L200–206 (`quotePriceBig`):** Main price value. Hero font size, semibold weight, tabular nums, -0.5 letter spacing. Color is intentionally not set here — expected to be applied dynamically based on bid/ask semantics (green/red).
  - **L207–214 (`quotePriceRaised`):** Raised superscript portion of a pip (e.g., the decimal fraction). Small font size, semibold weight, tabular nums, 1pt left margin, -8pt translateY for visual superscript effect.
  - **L216–224 (`perfStrip`, comment + definition):** Comment: "Integrated 3-column performance strip: Net Change · Points · Spread (shown once)." Horizontal row with hairline top border (`hairline` color), 8pt vertical and horizontal padding.
  - **L225–230 (`perfItem`):** Each performance metric column. Equal flex distribution, center-aligned, 4pt horizontal padding.
  - **L231–236 (`perfDivider`):** Hairline divider between performance columns. `alignSelf: 'stretch'` for full-height separation, 2pt vertical margin.
  - **L237–243 (`perfLabel`):** Small label for performance metrics (e.g., "Net Change"). `T.textMuted`, extra-small font, medium weight, subtle letter spacing.
  - **L244–251 (`perfValue`):** Value text for performance metrics. `T.text`, medium font, semibold weight, tabular nums, 2pt top margin from label.
  - **L253–261 (`sectionLabelRow`, comment + definition):** Comment: "Clean grouped section header above Session Prices card." Horizontal row with `space-between`, 18pt horizontal margin, 2pt top margin, 6pt bottom margin.
  - **L262–269 (`sectionLabel`):** Uppercase section label text. `T.textMuted`, extra-small font, semibold weight, 0.5 letter spacing, `textTransform: 'uppercase'`.
  - **L270–275 (`sectionMeta`):** Right-aligned metadata text (e.g., timestamp). `T.textMuted`, extra-small font, regular weight.
  - **L277–286 (`statRow`, comment + definition):** Comment: "Unified Session Prices key-value rows." Minimum height 37pt, horizontal row with `space-between`, 14pt horizontal / 8pt vertical padding, 12pt gap.
  - **L287–290 (`statRowBorder`):** Bottom border variant for stat rows. Hairline-width bottom border in `hairline` color. Used as a modifier alongside `statRow`.
  - **L291–298 (`statLabel`):** Label text in a stat row. `flex: 1`, `minWidth: 0` for truncation, platform-conditional color (dark: `rgba(255,255,255,0.62)`, light: `#64748B`), medium font, regular weight.
  - **L299–307 (`statValue`):** Value text in a stat row. `maxWidth: '54%'` to prevent overflow past the label, `T.text` color, base font size, semibold weight, tabular nums, right-aligned text.
  - **L309–319 (`analyticsCard`, comment + definition):** Comment: "Precision neutral Day Range caliper card." Similar structure to `card` but with explicit padding (14pt horizontal, 12pt vertical) instead of relying on child padding. Same 16pt border radius and themed colors.
  - **L320–325 (`analyticsHeader`):** Header row within analytics card. Baseline-aligned, `space-between`, 10pt gap.
  - **L326–331 (`analyticsTitle`):** Title text for analytics section. `T.text`, medium font, semibold weight.
  - **L332–338 (`analyticsReadout`):** Primary readout value. `T.text`, small font, semibold weight, tabular nums.
  - **L339–342 (`analyticsReadoutMuted`):** Muted readout override. `T.textMuted`, regular weight. Likely applied as a secondary style modifier.
  - **L344–349 (`rangeTrackWrap`, comment + definition):** Comment: "Day Range neutral caliper track & precision thumb." Container wrapper with 10pt top margin, 9pt bottom margin, 4pt vertical padding.
  - **L350–355 (`rangeTrack`):** The background track of the range indicator. 3pt height, 1.5pt border radius, platform-conditional background (dark: `rgba(255,255,255,0.12)`, light: `#E2E8F0`), `position: 'relative'` for absolute-positioned children.
  - **L356–363 (`rangeFill`):** The filled portion of the range track. Absolutely positioned from left, full top-to-bottom span. Platform-conditional color (dark: `rgba(255,255,255,0.34)`, light: `#94A3B8`). Width is set dynamically via inline styles.
  - **L364–374 (`rangeKnob`):** The thumb/indicator on the range track. Absolutely positioned, 12×12 circle (`borderRadius: 6`), centered vertically at -4.5pt top offset, 6pt left margin offset for centering. Platform-conditional colors (dark: `#FFFFFF`, light: `#0F172A`), 2pt border in `panelBg` for a gap effect against the track.
  - **L375–380 (`rangeEndpointsRow`):** Row for low/high endpoint labels below the track. `space-between` layout, 8pt gap.
  - **L381–384 (`rangeEndpointBlock`):** Generic endpoint block with `flex: 1` and `minWidth: 0`.
  - **L385–387 (`rangeEndpointCenter`):** Center-aligned variant for the middle endpoint label.
  - **L388–390 (`rangeEndpointRight`):** Right-aligned variant for the right endpoint label.
  - **L391–397 (`rangeEndpointLabel`):** Small label above each endpoint value. `T.textMuted`, extra-small font, regular weight, 2pt bottom margin.
  - **L398–404 (`rangeEndpointValue`):** Value text for endpoint prices. `T.text`, medium font, semibold weight, tabular nums.
  - **L405:** Closes the `StyleSheet.create` call.
  - **L406:** Closes the `makeMarketStatisticsStyles` function body.
  - **L407:** Trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation/style definition file with no network calls, API contracts, or data-fetching logic.

- **Strengths:**
  - **L19:** Factory function pattern (`makeMarketStatisticsStyles`) correctly enables dynamic theme re-creation without `StyleSheet.create` caching issues.
  - **L20–24:** Pre-computed local variables for repeated colors (`isIos`, `pageBg`, `panelBg`, `cardBorder`, `hairline`) reduce redundancy and improve maintainability.
  - **L102–109:** `flexShrink: 1` and `minWidth: 0` on `symbolText` properly handles edge cases with very long instrument symbols.
  - **L197, L204, L211, L250, L305, L337, L403:** Consistent use of `TABULAR_NUMS` across all financial data displays ensures digits align vertically in price/value columns.
  - **L146–155:** Zero shadow design (`overflow: 'hidden'` + border-only elevation) provides a clean, flat institutional aesthetic.
  - **L299–300:** `maxWidth: '54%'` on `statValue` prevents long values from pushing labels out of view.
  - **L364–374:** The range knob with 2pt border in `panelBg` creates a visually distinct thumb with a "gap" effect from the track, improving readability.

- **Issues, Bugs & Risks:**
  - **L21:** The hard-coded `#121212` for dark mode page background bypasses the theme system. If the theme's `T.bg` for dark mode is updated, this will silently diverge. The comment at L4–6 acknowledges this is intentional for consistency, but it creates a maintenance burden — any future dark theme color change must also update this file.
  - **L300:** `maxWidth: '54%'` uses a string percentage, which is supported in React Native but can behave inconsistently across older React Native versions (<0.70). If the app targets older RN versions, this could cause layout bugs.
  - **L207–214 (`quotePriceRaised`):** The `transform: [{ translateY: -8 }]` for superscript rendering is fragile — if the parent container has `overflow: 'hidden'` (which `card` at L151 does), the raised text could be clipped at the top edge.
  - **L39:** `height: isIos ? 44 : 52` — The 52pt Android header height may not account for status bar overlap on Android devices with different status bar heights (e.g., Samsung with notch). This could cause the header to be partially obscured.
  - **L294:** Platform-conditional inline color `isDark ? 'rgba(255,255,255,0.62)' : '#64748B'` for `statLabel` is inconsistent with the token-based approach used elsewhere. The raw color values are duplicated from the theme system rather than using theme tokens like `T.textSub`.
  - **General:** No `testID` properties are defined on any style, which could complicate automated UI testing of these screen elements.

- **Recommended Changes & Improvements:**
  - **L21–22:** Consider using theme tokens for dark mode backgrounds instead of hard-coded hex values, or at minimum add a unit test that asserts these values match the expected dark theme palette.
  - **L294:** Replace raw color values with theme tokens (`T.textSub` or `T.textMuted`) for consistency with the rest of the style definitions and to ensure theme updates propagate correctly.
  - **L207–214:** Test the `quotePriceRaised` superscript element in combination with the parent `card`'s `overflow: 'hidden'` to ensure no clipping occurs at the top boundary.
  - **Add `testID` properties** to key interactive elements (back button, status indicator) for automated testing support.
  - **Consider extracting** the color computation block (L20–24) into a shared utility since these dark/light background colors are documented as "shared" with Quote Details and Properties screens (L4–6). A shared `resolvePanelColors(isDark)` function would eliminate duplication and ensure consistency.

---

## `src/features/quotes/quoteCardLayout.ts` (Lines 1–61 of 61)

- **Purpose:** This file provides a pure function `resolveQuoteCardLayout` that computes the column widths and layout mode (normal vs. stacked) for each row ("card") in the Quotes/Watchlist screen. It handles responsive layout adaptation for different screen widths and user font-size accessibility settings. It also exports the inferred `QuoteCardLayout` type for use by consuming components.

- **Why We Use It:** This file exists because the Quotes list must display three pieces of data (symbol name, bid price, ask price) in a single row, but on narrow phones or when the user has enabled large system fonts, these columns cannot all fit horizontally. The algorithm determines whether a "stacked" layout (prices below symbol) is needed and computes exact column widths. This pattern is essential for accessibility compliance (large font support) and multi-device compatibility (iPhone SE through Pro Max). The comment at L53–54 explicitly documents that this eliminates the need for "per-tick CoreText binary-search shrinking" — a performance concern in React Native's layout engine.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment block. Describes the file's purpose: computing sizes for quote row columns in the watchlist. Documents the "stacked" fallback layout for narrow phones or large fonts. Identifies the consumer as "the Quotes screen when it draws each row."
  - **L16–17:** JSDoc comment explaining the function signature: takes `availableWidth` (in dp) and `fontScale` (1 = normal).
  - **L18:** Duplicate JSDoc line — `/** Geometry for the watchlist's symbol column and two bounded price columns. */` — redundant with L16–17 but provides a more concise summary.
  - **L19:** Function signature: `export function resolveQuoteCardLayout(availableWidth: number, fontScale = 1)`. Exported for use by the Quotes screen component. `fontScale` defaults to 1 (normal system font size).
  - **L20–22:** Input validation comment and implementation. `width` is clamped to `Math.max(1, availableWidth)` if finite, otherwise defaults to 1. This prevents `NaN`, `Infinity`, or negative values from breaking downstream calculations.
  - **L23:** `const textScale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;` — Same defensive pattern for font scale. Ensures font scale is at least 1, guarding against invalid values (e.g., 0 or negative from accessibility API edge cases).
  - **L25–27:** Compact mode detection. `compact = width / textScale < 360` — this is a normalized width check: if the effective width (raw width divided by font scale) is less than 360dp, use compact padding. `horizontalPadding` is 12pt for compact, 16pt otherwise.
  - **L29–32:** Content width calculation. `contentWidth = Math.max(1, width - 32 - 2 - horizontalPadding * 2)`. Subtracts: 32 for list gutters (16×2), 2 for card border (1×2), and double the card's horizontal padding. The `Math.max(1, ...)` guard prevents zero or negative content width.
  - **L34–36:** Gap constants. `columnGap = 8` is fixed between symbol and prices. `priceGap` is 8pt for compact, 12pt for normal — slightly tighter spacing on narrow screens.
  - **L38–40:** Minimum column widths. `minimumSymbolWidth = 100 * textScale` and `minimumPriceWidth = 64 * textScale`. These scale linearly with font size to ensure text remains readable at larger accessibility sizes.
  - **L42–43:** Stacked layout decision. `stacked = contentWidth < minimumSymbolWidth + minimumPriceWidth * 2 + columnGap + priceGap`. If the content area is narrower than the sum of all minimum widths plus gaps, the layout switches to stacked mode (prices below symbol name).
  - **L45–51:** Price column width computation. Comment explains the dual-mode logic. In stacked mode: each price gets `(contentWidth - priceGap) / 2` — equal halves minus the gap. In side-by-side mode: each price gets `Math.min(84 * textScale, (contentWidth - minimumSymbolWidth - columnGap - priceGap) / 2)` — capped at 84pt scaled, or the remaining space split evenly. The comment at L47–48 references 8–9 character BTCUSD/XAUUSD prices fitting "across all iPhone sizes (SE, mini, base, Pro, Pro Max)."
  - **L53–54:** Return object. Bundles all computed layout values: `compact`, `stacked`, `horizontalPadding`, `contentWidth`, `columnGap`, `priceGap`, `priceColumnWidth`. These are consumed by the Quotes screen's row rendering logic.
  - **L57–59:** JSDoc comment for the type alias.
  - **L60:** `export type QuoteCardLayout = ReturnType<typeof resolveQuoteCardLayout>;` — Inferential type export using `ReturnType<>` utility type. This ensures the type always matches the function's return shape without manual maintenance.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure layout computation module with no network calls or data contracts.

- **Strengths:**
  - **L22–23:** Robust input validation with `Number.isFinite()` and `Math.max(1, ...)` guards against NaN, Infinity, and zero-width edge cases.
  - **L19:** Default parameter `fontScale = 1` simplifies the API for callers who don't need to customize font scaling.
  - **L26:** The `width / textScale < 360` normalization correctly accounts for the inverse relationship between font scale and available text space — a 1.5× font effectively reduces usable width.
  - **L49–51:** The `Math.min(84 * textScale, ...)` cap prevents price columns from consuming excessive width on wide screens, leaving room for the symbol name.
  - **L60:** `ReturnType<typeof ...>` type inference eliminates type duplication and keeps the type in sync with the function automatically.
  - **L1–14:** Exceptional documentation — the comment block reads like a technical specification, clearly explaining the purpose, the stacked fallback behavior, and the consumer.

- **Issues, Bugs & Risks:**
  - **L26:** `width / textScale < 360` — If `textScale` is exactly 1, this reduces to `width < 360`. However, for `textScale = 1.5` and `width = 375` (iPhone SE width), the effective width is 250, triggering compact mode. This seems correct but the threshold of 360 is a magic number with no documented rationale for why 360 was chosen over, say, 375 or 350.
  - **L32:** Hard-coded `32` and `2` values for gutters and border. If the parent list's gutter or card border width changes, this calculation will silently produce incorrect layout. These magic numbers should ideally reference shared constants or be parameterized.
  - **L39–40:** The minimum widths (`100` for symbol, `64` for price) are empirical magic numbers. At `textScale = 3.0` (maximum accessibility zoom), `minimumSymbolWidth = 300` and `minimumPriceWidth = 192`, totaling 684pt — far exceeding any phone screen width, guaranteeing stacked mode. This is likely the intended behavior but is not documented.
  - **L49–51:** In the non-stacked path, `priceColumnWidth` could theoretically be less than `minimumPriceWidth` if `contentWidth - minimumSymbolWidth - columnGap - priceGap` is smaller than `minimumPriceWidth` but the `stacked` condition at L43 was not triggered. However, the stacked condition at L43 specifically checks `contentWidth < minimumSymbolWidth + minimumPriceWidth * 2 + columnGap + priceGap`, which is a superset condition, so this cannot happen. The math is correct.
  - **L18:** Duplicate JSDoc comment (L16–17 and L18) is redundant. Not a bug, but a minor documentation inconsistency.

- **Recommended Changes & Improvements:**
  - **L26, L32, L39–40:** Extract magic numbers (`360`, `32`, `2`, `100`, `64`, `84`) into named constants at the top of the file with documentation explaining the rationale for each value. For example: `const LIST_GUTTER_DP = 16; const CARD_BORDER_DP = 1; const COMPACT_THRESHOLD_DP = 360;`.
  - **L16–18:** Remove the duplicate JSDoc comment. Keep only the more detailed version (L16–17) or the more concise version (L18), not both.
  - **Add unit tests:** The function is a pure function with clear inputs and outputs, making it an ideal candidate for comprehensive unit testing. Test cases should include: `fontScale = 1` at various widths (320, 375, 414), `fontScale = 1.5` and `fontScale = 2.0`, edge cases like `availableWidth = 0` or `availableWidth = NaN`, and verification that `stacked` is `true` for all narrow screen / large font combinations.
  - **Consider adding a `maxPriceColumnWidth` parameter** to make the 84pt cap configurable for different content requirements (e.g., if instrument names are longer in a future feature).


---
<!-- chunk:m12-c005 in=9559 out=5553 verified=true -->

## `src/features/quotes/quoteCryptoFallback.ts` (Lines 1–650 of 711)

---

- **Purpose:** This file implements pure policy helpers that govern the Quotes screen's fallback behavior when main (non-crypto) instrument market data (e.g., Forex pairs like EURUSD, Metals like XAUUSD) is unavailable from the backend. The core use case is weekends/holidays when the Liquidity Provider (LP) or SuperAdmin disables Forex/Metals feeds, while 24×7 crypto instruments remain live. The module determines whether to suppress main symbols from display and substitute them with active crypto symbols, without destructively deleting the user's saved watchlist. It covers symbol classification, snapshot liveness evaluation, crypto pair deduplication, and the full fallback decision tree.

- **Why We Use It:** In a trading terminal, users must see live prices at all times. During weekend windows when traditional markets are closed, the app must gracefully degrade to showing only crypto instruments. This module encapsulates that complex decision logic as pure functions with zero React/RN dependencies, enabling full unit-testability in Node.js. Callers are likely the Quotes screen hook/controller that monitors WebSocket state and decides what to render and subscribe to.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–19:** File-level header comment block. Documents that this module provides pure policy helpers for the "default main symbol + 24×7 crypto fallback" behavior. Explains three key behaviors: (1) default keeps user's main symbols, (2) when main symbols lack data but crypto is live, show only active crypto without deleting saved main symbols, (3) when main data resumes, restore main symbols. Notes zero React imports for testability.

  - **L21–24:** Imports `isCryptoSymbol` and `normalizeQuoteSymbolKey` from `../../domain/symbols`. These are domain-layer utilities for identifying crypto instruments and normalizing symbol keys (e.g., uppercasing, trimming) for consistent comparison.

  - **L25–29:** Imports `getQuoteFreshnessAnchor`, `hasDisplayableLiveQuotePrice`, and the `LiveQuoteSnapshot` type from `./liveQuoteSnapshot`. These provide the primitives for evaluating whether a quote snapshot is live, displayable, and has a usable freshness timestamp.

  - **L31–53:** `DEFAULT_CRYPTO_FALLBACK_ORDER` — A constant ordered array of 16 crypto symbols (`BTCUSD`, `ETHUSD`, `SOLUSD`, etc.) plus their USDT variants. This establishes the preferred ranking order when supplementing fallback crypto rows from the broker catalog. Declared `as const` for type narrowing. The comment explains only broker-catalog-offered symbols are selected.

  - **L55–56:** `DEFAULT_CRYPTO_FALLBACK_MAX_COUNT = 5` — Caps how many supplementary crypto symbols can be added beyond the user's existing watchlist crypto symbols. This prevents the fallback view from being cluttered with too many instruments.

  - **L58–63:** `MAIN_SYMBOL_DATA_GRACE_MS = 2_500` — A grace period (2.5 seconds) after live crypto ticks prove the feed is connected before switching to crypto-only mode. Prevents flash-of-wrong-state during weekday cold starts where BTC ticks arrive slightly before EURUSD.

  - **L65–70:** `CRYPTO_PROBE_DELAY_MS = 3_000` — Delay before probing broker crypto symbols when the watchlist has zero crypto symbols and zero main ticks have arrived while the feed is active. This is a separate probe mechanism for discovering whether 24×7 crypto is available at all.

  - **L72–76:** `MAIN_SYMBOL_LIVE_WINDOW_MS = 60_000` — Maximum receipt age (60 seconds) for a WebSocket tick to count as actively streaming backend data. Aligned with `QUOTE_WS_SILENT_RECONNECT_MS = 60s` referenced in the comment.

  - **L78–79:** `QUOTE_CLOCK_SKEW_TOLERANCE_MS = 5_000` — Tolerance for small negative clock skew (phone clock slightly behind receipt timestamp). Prevents false rejection of valid ticks due to minor timing differences.

  - **L81–91:** `CLOSED_OR_OFFLINE_MARKET_STATES` — A `Set` of strings representing market states that indicate the instrument is not trading: `closed`, `market_closed`, `halted`, `paused`, `suspended`, `unavailable`, `offline`, `disabled`, `off`. Used to detect when a market state string signals the instrument is unavailable.

  - **L93–94:** `FALLBACK_CRYPTO_SUFFIX_RE` — A regex pattern matching common broker account-group suffixes (`PRO`, `ECN`, `STD`, `STP`, `RAW`, `ZERO`, `CENT`, `MICRO`, `MINI`, `NANO`, `FIX`, `VAR`, `SWAP`, `NDD`, `PRIME`, `CLASSIC`, `STANDARD`, `M`, `C`, `E`, `X`, `S`, `R`, `B`, `F`, `K`). Used to strip broker-specific suffixes from crypto symbols for deduplication.

  - **L96:** `FALLBACK_CRYPTO_QUOTES` — Array of known quote currencies for crypto pairs: `USDT`, `USDC`, `USD`, `EUR`, `GBP`, `JPY`, `BTC`, `ETH`. Declared `as const`. Used by pair-family resolution logic.

  - **L98–100:** `CRYPTO_FALLBACK_RANK_BY_PAIR` — A `Map<string, number>` built from `DEFAULT_CRYPTO_FALLBACK_ORDER`, mapping each pair to its priority index. Used to rank crypto pairs so that `BTCUSD` (index 0) beats `DOGEUSDT` (index 15).

  - **L102–107:** `isCryptoInstrumentCategory` — Exported predicate. Returns `true` when a broker-reported category/sector string contains the word "crypto" (case-insensitive, word-boundary match via `/\bcrypto/i`). Handles `null`/`undefined` gracefully.

  - **L109–116:** `isCryptoQuoteSymbol` — Exported predicate combining two checks: symbol identity via `isCryptoSymbol` OR broker metadata via `isCryptoInstrumentCategory`. The `category` parameter is optional.

  - **L118–121:** `normalizeMarketState` — Private helper. Trims, lowercases, and replaces spaces/hyphens with underscores. Returns empty string for non-string input. Used to normalize market state strings for lookup in `CLOSED_OR_OFFLINE_MARKET_STATES`.

  - **L123–126:** `isClosedOrOfflineMarketState` — Private helper. Normalizes the market state and checks membership in the `CLOSED_OR_OFFLINE_MARKET_STATES` set. Returns `false` for empty/undefined market states (no information is not the same as a closed market).

  - **L128–134:** `isValidPositiveBidAsk` — Private type-guard predicate. Validates that a snapshot has: a displayable live quote price (via `hasDisplayableLiveQuotePrice`), numeric `bid` and `ask`, both strictly positive, and `ask >= bid` (no crossed markets). This is the fundamental validity check for any quote.

  - **L136–159:** `isExplicitlyAgedUnmovedSnapshot` — Private helper. Checks if a snapshot is an "aged unmoved replay" — a quote that hasn't moved but is too old. L140–144: If `prevBid` or `prevAsk` is defined, the snapshot is actively streaming (moving quotes are live even with lagging metadata age). L146–153: Extracts `ageMs` and `ageSec` fields, validating they are finite numbers. L155–158: Returns `true` only if the reported age exceeds `maxAgeMs`.

  - **L161–197:** `hasActiveLiveBackendQuote` — Exported predicate. The most comprehensive liveness check. L175–177: Rejects invalid bid/ask. L179–188: Rejects non-WebSocket transport, stale flags, degraded flags, non-tradable, closed/offline market state, or explicitly aged unmoved snapshots. L190–193: Requires a freshness anchor (timestamp). L195–196: Checks that `ageMs` is within `[-QUOTE_CLOCK_SKEW_TOLERANCE_MS, maxAgeMs]`, tolerating minor clock skew.

  - **L199–216:** `hasUsableNonStaleBackendQuote` — Exported predicate. A weaker check than `hasActiveLiveBackendQuote` — accepts any non-stale, non-closed backend price including REST-only snapshots. Used as a tie-breaker when NO symbols have live WebSocket ticks (e.g., Saturday public catalog where crypto has REST prices and forex has `has_quote: false`).

  - **L218–238:** `partitionWatchlistSymbols` — Exported utility. Splits watchlist symbols into `mainSymbols` (non-crypto) and `cryptoSymbols` buckets, preserving input order. Accepts an optional custom `isCrypto` predicate for testability/extensibility.

  - **L240–267:** `resolveCryptoPairFamily` — Private helper. Derives a family key (e.g., `BTCUSD`) from broker-suffixed symbols like `BTCUSD.pro`, `BTCUSDm`, `ETHUSDT_ECN`. L247–250: Normalizes the symbol, returns empty string for invalid input. L252: Strips transport suffixes (`.`, `_`, `-` delimited). L253: Strips broker suffixes via `FALLBACK_CRYPTO_SUFFIX_RE`. L255–264: Tries both the transport-stripped and broker-stripped variants against all known quote currencies. L266: Falls back to the transport-stripped symbol if no known quote currency matches.

  - **L269–278:** `resolveCryptoCoinBase` — Private helper. Extracts the base coin from a pair family (e.g., `BTC` from `BTCUSD`). Used for deduplication so `BTCUSD`, `BTCUSDm`, `BTCUSD.pro` all map to the same base `BTC`.

  - **L280–292:** `extractBrokerSuffix` — Private helper. Extracts the broker account-group suffix from a symbol. First checks for explicit `._-` delimiters. Falls back to computing the difference between the normalized symbol and its pair family.

  - **L294–303:** `resolvePreferredWatchlistSuffixes` — Private helper. Collects all broker suffixes from the user's watchlist into a `Set`, used to prefer the user's existing broker account group when deduplicating catalog symbols.

  - **L305–340:** `preferCanonicalBrokerSymbol` — Private helper. Compares two crypto symbols and returns the preferred one. L317–323: If the user's watchlist has a specific broker suffix (e.g., `.pro`), prefer matching variants (`ETHUSD.pro` over `ETHUSDm`). L325–330: Exact unsuffixed canonical pair (`BTCUSD`) beats suffixed variants. L332–336: Canonical case (`BTCUSD`) beats non-canonical case (`btcusd`). L338–339: Keeps the first-seen entry when equally canonical (deterministic catalog ordering).

  - **L342–348:** `ResolveCatalogFallbackCryptoOptions` type — Input type for `resolveCatalogFallbackCryptoSymbols`. Fields: `watchlistSymbols`, `catalogSymbols`, optional `dismissedSymbols`, `maxCount`, optional custom `isCrypto`.

  - **L350–443:** `resolveCatalogFallbackCryptoSymbols` — Exported function. Builds the ordered list of 24×7 crypto symbols for fallback. L369–373: Defines `isDismissed` helper checking both raw symbol and normalized key against `dismissedSymbols`. L375–387: Phase 1 — iterates `watchlistSymbols`, includes non-dismissed crypto symbols in their saved order, deduplicating by key and tracking seen bases. L389–392: Early return if watchlist crypto already meets `targetCount` or catalog is empty. L397: Computes `preferredSuffixes` from watchlist. L398–428: Phase 2 — deduplicates catalog crypto by coin base using `bestByCoinBase` map, ranking by `CRYPTO_FALLBACK_RANK_BY_PAIR` priority, then applying `preferCanonicalBrokerSymbol` for tie-breaking. L430–440: Sorts extras by rank then catalog order, appends up to `targetCount`.

  - **L445–456:** Type definitions for `QuoteDisplayFallbackMode` (`'main' | 'probe_crypto' | 'crypto_only'`) and `QuoteDisplayFallbackDecision` — the decision output with `mode`, `displaySymbols`, `extraDisplaySymbols`, `subscriptionExtraSymbols`, `hasActiveMainData`, `hasActiveCryptoData`, `latestMainReceivedAt`, and `nextMainExpiryDelayMs`.

  - **L458–474:** `ResolveQuoteDisplayFallbackOptions` type — Complex input type with `watchlistSymbols`, `catalogSymbols`, `getSnapshot` callback, optional `now`, `graceElapsed`, optional `probeGraceElapsed`, optional `previouslyConfirmedCryptoFallback`, optional `dismissedSymbols`, `maxFallbackCryptoCount`, `liveWindowMs`, optional custom `isCrypto`.

  - **L476–494:** JSDoc for `resolveQuoteDisplayFallbackDecision`. Documents the three modes: `'main'` (keep user's watchlist when main data is live), `'probe_crypto'` (subscribe to candidate crypto when main has no data after grace), `'crypto_only'` (display only active crypto when main has no data and crypto is confirmed live). Explains that main symbols remain subscribed in background for instant return when LP re-opens.

  - **L495–507:** Function signature with destructured parameters and defaults: `now = Date.now()`, `probeGraceElapsed = graceElapsed`, `previouslyConfirmedCryptoFallback = false`, `maxFallbackCryptoCount = DEFAULT_CRYPTO_FALLBACK_MAX_COUNT`, `liveWindowMs = MAIN_SYMBOL_LIVE_WINDOW_MS`, `isCrypto = isCryptoSymbol`.

  - **L508–527:** Early exit path when `mainSymbols.length === 0` (empty watchlist or 100% crypto). Returns mode `'main'` with the user's list untouched, computes `hasActiveCryptoData` from crypto symbols' live status, and returns zero/empty for all other fields.

  - **L529–545:** Main symbol liveness scan. Iterates all `mainSymbols`, evaluates each against `hasActiveLiveBackendQuote` for live WebSocket data and `hasUsableNonStaleBackendQuote` for any usable data. Tracks `hasLiveWsMain`, `hasAnyUsableMain`, and `latestMainReceivedAt`.

  - **L547–549:** Builds `watchlistKeySet` — a `Set` of all normalized watchlist symbol keys for efficient membership testing.

  - **L551–557:** Calls `resolveCatalogFallbackCryptoSymbols` to build the fallback crypto pool from both watchlist and catalog symbols.

  - **L559–561:** Filters `extraCryptoCandidates` — crypto symbols from the fallback pool that are NOT already in the user's watchlist (i.e., supplemental broker catalog additions).

  - **L563–576:** Crypto liveness scan. Iterates `fallbackCryptoPool`, evaluates each symbol's snapshot for live WebSocket status (`liveWsCryptoKeySet`) and general usability (`usableCryptoKeySet`).

  - **L578–579:** Derives boolean flags `hasLiveWsCrypto` and `hasAnyUsableCrypto` from the set sizes.

  - **L581–598:** **Mode `'main'` path (main data IS live):** When `hasLiveWsMain` is true, returns immediately with `mode: 'main'`, the full `watchlistSymbols` as `displaySymbols`, no extras, `hasActiveMainData: true`, and computes `nextMainExpiryDelayMs` as the time until the main tick expires from the live window (with 1-second minimum and 50ms buffer).

  - **L600–605:** **Fallback eligibility check:** `cryptoStreamBeatsMissingMain` is true when either live WebSocket crypto exists OR main has no usable data while crypto has usable data. `fallbackPermitted` is true when grace has elapsed OR crypto fallback was previously confirmed in this session.

  - **L607–649:** **Mode `'crypto_only'` path:** When both conditions are met, builds the crypto-only display. L608: Selects `activeExtraKeySet` — prefers live WebSocket crypto keys, falls back to usable crypto keys. L609–611: Filters watchlist crypto that aren't dismissed. L613–615: Filters extra candidates to only those with active data. L617–633: Assembles `displaySymbols` — first adds watchlist crypto (preserving user order), then appends active extras up to `maxFallbackCryptoCount`, deduplicating by normalized key. L635–649: If `displaySymbols` is non-empty, returns `mode: 'crypto_only'` with computed `extraDisplaySymbols` (those not in the original watchlist), all `extraCryptoCandidates` as `subscriptionExtraSymbols` (for background subscription), and `hasActiveCryptoData: true`.

  - **L650:** Closes the `if (displaySymbols.length > 0)` block. The remaining code (lines 651–711, not shown in this slice) would handle the `'probe_crypto'` and potentially other fallback modes.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module is a pure policy engine with no network calls. It consumes `LiveQuoteSnapshot` objects that are produced elsewhere by WebSocket/REST handlers.

---

- **Strengths:**
  - **L1–19:** Excellent documentation header explaining the business rationale, edge cases, and design decisions upfront.
  - **L36–53:** `DEFAULT_CRYPTO_FALLBACK_ORDER` provides deterministic, predictable ranking of crypto symbols, preventing random ordering.
  - **L63, 70, 76, 79:** Well-documented constants with clear engineering rationale in comments (grace periods prevent flash-of-wrong-state; clock skew tolerance prevents false rejections).
  - **L81–91:** Comprehensive set of closed/offline market states covers many broker reporting formats.
  - **L128–134:** `isValidPositiveBidAsk` validates `ask >= bid` to prevent crossed-market data corruption.
  - **L136–159:** The `isExplicitlyAgedUnmovedSnapshot` function correctly distinguishes actively streaming quotes (with `prevBid`/`prevAsk`) from stale replays.
  - **L170–197:** `hasActiveLiveBackendQuote` is a thorough, multi-layered liveness check covering transport type, staleness flags, market state, and time-based freshness.
  - **L240–267:** `resolveCryptoPairFamily` handles both transport-delimited (`BTCUSD.pro`) and non-delimited (`BTCUSDm`) broker suffixes.
  - **L305–340:** `preferCanonicalBrokerSymbol` has a clear three-tier precedence: broker suffix match → canonical pair → canonical case → catalog order.
  - **L350–443:** `resolveCatalogFallbackCryptoSymbols` implements a two-phase approach (watchlist first, catalog supplement) with proper deduplication by coin base.
  - **L476–494:** Comprehensive JSDoc on the main decision function explains all three modes and their business logic.
  - **Pure functions with injected dependencies:** All functions accept optional `isCrypto` predicates and `now` timestamps, enabling thorough unit testing without mocking.

---

- **Issues, Bugs & Risks:**
  - **L94:** `FALLBACK_CRYPTO_SUFFIX_RE` includes single-letter suffixes `M`, `C`, `E`, `X`, `S`, `R`, `B`, `F`, `K`. This is aggressive — a symbol like `USDC` could theoretically match the `C` suffix if processed incorrectly. However, L93's `$` anchor and the two-pass approach (L253 vs L252) mitigate this somewhat. Still, edge cases with unusual broker naming could cause incorrect suffix stripping.
  - **L134:** `isValidPositiveBidAsk` requires `ask >= bid` but does not enforce `ask > bid` strictly. A zero-spread snapshot (`ask === bid`) passes. In some broker implementations this might indicate invalid/placeholder data rather than a genuinely tight spread.
  - **L146–153:** The function reads `snapshot.ageMs` and `snapshot.ageSec` but only if they're finite numbers. If a snapshot has `ageMs: NaN` or `ageSec: Infinity`, these are silently treated as `undefined`. This is correct but relies on the caller not depending on NaN/Infinity being propagated.
  - **L196:** The negative age check `ageMs >= -QUOTE_CLOCK_SKEW_TOLERANCE_MS` uses `QUOTE_CLOCK_SKEW_TOLERANCE_MS = 5_000` (5 seconds). On mobile devices with significant clock drift (e.g., user manually sets clock wrong), a tick could be validly rejected if its timestamp is more than 5 seconds in the future relative to `now`.
  - **L389:** `Math.max(0, Math.floor(maxCount))` — if `maxCount` is `NaN`, `Math.floor(NaN)` returns `NaN`, and `Math.max(0, NaN)` returns `NaN`. This would cause `result.length >= targetCount` to always be false, potentially leading to an infinite loop or unexpected behavior. However, the default value at L366 (`DEFAULT_CRYPTO_FALLBACK_MAX_COUNT = 5`) prevents `NaN` unless explicitly passed.
  - **L583–586:** `nextMainExpiryDelayMs` calculation: `Math.max(1_000, liveWindowMs - Math.max(0, now - latestMainReceivedAt) + 50)`. The `+ 50` buffer is hardcoded with no comment explaining the rationale. If `liveWindowMs` is reduced significantly (e.g., testing), the 1000ms floor could override it.
  - **L650 (end of slice):** The file is cut off at line 650 of 711. The remaining ~61 lines likely handle `'probe_crypto'` mode and any other fallback scenarios, plus potential exports. Without seeing these, there could be incomplete error handling for edge cases where neither main nor crypto data exists.
  - **L445–456:** `QuoteDisplayFallbackDecision` declares `'probe_crypto'` as a valid mode, but the implementation in the visible slice (L495–650) never returns this mode. The `probe_crypto` logic must be in lines 651–711 (the unseen portion), creating a risk that the type allows a mode the visible code cannot produce.

---

- **Recommended Changes & Improvements:**
  1. **L94:** Add a comment documenting which broker implementations use single-letter suffixes and validating that `C` as a suffix won't conflict with the quote currency `USDC` (which it shouldn't due to the `$` anchor, but deserves explicit documentation).
  2. **L583–586:** Extract the magic number `50` into a named constant (e.g., `EXPIRY_CHECK_BUFFER_MS`) with a comment explaining the race condition it prevents.
  3. **L389:** Add input validation for `maxCount`: `const targetCount = Number.isFinite(maxCount) ? Math.max(0, Math.floor(maxCount)) : DEFAULT_CRYPTO_FALLBACK_MAX_COUNT;`
  4. **General:** Consider adding unit test references or a `@testFile` tag in the header comment pointing to the corresponding test file, since the comment at L18 emphasizes unit-testability.
  5. **L196:** Document the assumption about maximum expected clock skew. If devices can have larger drift, consider increasing `QUOTE_CLOCK_SKEW_TOLERANCE_MS` or making it configurable.
  6. **L507:** The function has 8 parameters with 4 optional ones and complex branching. Consider using a builder pattern or at minimum adding an inline state diagram comment showing the decision tree (main → probe_crypto → crypto_only) for readability.


---
<!-- chunk:m12-c006 in=7665 out=5602 verified=true -->

## `src/features/quotes/quoteCryptoFallback.ts` (Lines 651–711 of 711)

- **Purpose:** This is the tail-end of a larger state-resolution function (`resolveQuotesDisplayState` or similar) that determines the current display mode for the Quotes screen based on live data availability. The final segment handles the case where the user's watchlist contains main symbols but no backend data has arrived, and decides whether to show broker crypto fallback symbols or maintain the default main symbols. It also exports `mergeUniqueFeedSymbols`, a deduplication utility for merging primary and supplemental crypto feed symbols.

- **Why We Use It:** This fallback logic is essential for a trading terminal that must gracefully degrade when primary broker data feeds are unavailable (e.g., during market holidays, connectivity issues, or broker outages). Crypto fallback ensures users always see actionable market data even when traditional FX/commodities feeds are dark. The `mergeUniqueFeedSymbols` utility prevents duplicate symbol subscriptions that could waste bandwidth or cause rendering glitches. Consumers include the main Quotes screen component and any subscription management layer.

- **Line-by-Line & Comment Walkthrough:**
  - **L651:** Closing brace of the previous conditional block (likely a `crypto` mode branch). This terminates an earlier `if` block that handled the case where crypto data was actively available.
  - **L653–L656:** Inline comment explaining the rationale for the `probe_crypto` mode: when the watchlist has main symbols but no backend data arrives after the probe delay, the system should keep broker crypto candidates subscribed during probing and grace periods. This prevents a race condition where a crypto symbol might be unsubscribed just before it starts producing ticks.
  - **L657:** `const probePermitted = probeGraceElapsed || previouslyConfirmedCryptoFallback;` — Determines whether the probe phase is allowed. `probeGraceElapsed` is true when the initial grace period has passed; `previouslyConfirmedCryptoFallback` is true if crypto was previously confirmed as a working fallback. This double-condition prevents premature mode switching.
  - **L658:** `if (probePermitted && extraCryptoCandidates.length > 0)` — Guard condition: only enter probe mode if probing is permitted AND there are crypto candidates to probe.
  - **L659–L668:** Returns the `probe_crypto` mode configuration object. `displaySymbols: watchlistSymbols` keeps the user's main watchlist visible. `subscriptionExtraSymbols: extraCryptoCandidates` subscribes to additional crypto symbols as fallback candidates. `hasActiveCryptoData: cryptoStreamBeatsMissingMain` indicates whether crypto data arrived before main data expiry. `latestMainReceivedAt: 0` and `nextMainExpiryDelayMs: null` reset main data tracking since no main data is active.
  - **L671–L672:** Comment explaining the fallback case: during initial grace period or offline state, maintain default main symbols to prevent blank screens.
  - **L673–L682:** Returns the default `main` mode configuration. This is the "cold boot" or "offline" fallback — when neither main nor crypto data is available, show the watchlist symbols without any supplemental crypto. `subscriptionExtraSymbols: []` ensures no crypto subscriptions are added. This prevents the UI from going blank during transient states.
  - **L683:** Closing brace of the outer function.
  - **L685–L688:** JSDoc comment for `mergeUniqueFeedSymbols`. Explains the function merges base watchlist symbols with optional crypto fallback symbols, deduplicating while preserving order.
  - **L689–L692:** Function signature: `export const mergeUniqueFeedSymbols = (primaryFeedSymbols: readonly string[], extraFeedSymbols: readonly string[]): string[]` — Takes two readonly string arrays (primary and extra feed symbols) and returns a merged array. The `readonly` annotations indicate inputs are not mutated.
  - **L693–L695:** Early exit optimization: if `extraFeedSymbols` is empty, return a shallow copy of `primaryFeedSymbols`. This avoids Set allocation overhead when no merge is needed.
  - **L697:** `const merged = [...primaryFeedSymbols];` — Creates a mutable copy of the primary symbols array using spread syntax.
  - **L698–L700:** `const seen = new Set(primaryFeedSymbols.map((symbol) => normalizeQuoteSymbolKey(symbol)).filter(Boolean));` — Builds a Set of normalized symbol keys from the primary array for O(1) deduplication lookups. `normalizeQuoteSymbolKey` standardizes symbol format (e.g., "EUR/USD" → "EURUSD"). `.filter(Boolean)` removes falsy values (empty strings, null) that normalization might produce.
  - **L702:** `for (const symbol of extraFeedSymbols)` — Iterates over supplemental crypto symbols.
  - **L703:** `const key = normalizeQuoteSymbolKey(symbol);` — Normalizes each extra symbol to a canonical key for comparison.
  - **L704:** `if (!key || seen.has(key)) continue;` — Skips symbols that normalize to empty/falsy values or duplicates already in the Set.
  - **L705:** `seen.add(key);` — Adds the normalized key to the Set to track for future deduplication.
  - **L706:** `merged.push(symbol);` — Appends the non-duplicate extra symbol to the result array.
  - **L707–L711:** Closing braces and file termination.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side state resolution logic.

- **Strengths:**
  - **L657:** Dual-condition probe permission (`probeGraceElapsed || previouslyConfirmedCryptoFallback`) prevents race conditions where crypto could be unsubscribed before confirming it works.
  - **L693–L695:** Early return optimization avoids unnecessary Set allocation when no merge is needed.
  - **L698–L700:** Using a Set for deduplication provides O(1) lookups instead of O(n) array searches, critical for performance with large symbol lists.
  - **L699:** `.filter(Boolean)` defensively removes null/undefined/empty results from normalization, preventing runtime errors downstream.
  - **L685–L688:** Clear JSDoc explains the function's purpose and behavior (deduplication + order preservation).

- **Issues, Bugs & Risks:**
  - **L699:** The `normalizeQuoteSymbolKey` function is not shown in this slice. If it throws on malformed input or returns inconsistent results, the deduplication could fail silently. The `.filter(Boolean)` suggests the function might return falsy values, but this is not documented.
  - **L704:** `if (!key || seen.has(key)) continue;` — If `normalizeQuoteSymbolKey` returns an empty string for a valid symbol (e.g., malformed input), that symbol is silently dropped. This could cause missing market data without any error or warning.
  - **Performance Risk:** For large symbol lists (>1000 symbols), the Set construction at L698–L700 could be slow. However, this is unlikely in a trading terminal where watchlists are typically <100 symbols.
  - **L657–L668:** The `probe_crypto` mode logic depends on `probeGraceElapsed`, `previouslyConfirmedCryptoFallback`, and `cryptoStreamBeatsMissingMain` variables that are not defined in this slice. Without seeing their computation, we cannot verify the correctness of the race condition prevention.

- **Recommended Changes & Improvements:**
  1. Add error handling or logging when `normalizeQuoteSymbolKey` returns a falsy value for a non-empty input, to catch malformed symbol data early.
  2. Document the contract for `normalizeQuoteSymbolKey` (what inputs are valid, what outputs are expected, whether it can throw).
  3. Add unit tests for `mergeUniqueFeedSymbols` covering: empty extras, duplicate symbols, symbols with different formats (e.g., "EUR/USD" vs "EURUSD"), and empty/invalid symbol strings.
  4. Consider adding telemetry/logging when crypto fallback is activated, to help diagnose market data availability issues in production.

---

## `src/features/quotes/quoteInfoLaunchController.ts` (Lines 1–462 of 462)

- **Purpose:** This file implements a "launch shell" pattern for smooth transitions between screens in the Quotes feature. When a user taps a symbol and selects "Properties" or "Market Statistics," a lightweight shell appears immediately while the heavy real screen loads behind it. Once the real screen paints, the shell is removed. This creates an illusion of instant screen transitions, improving perceived performance. The controller manages the state machine: `prepared` → `launching` → `covered` → `hidden`.

- **Why We Use It:** Real screen construction (especially Market Statistics with charts and tables) can take hundreds of milliseconds. Without this shell pattern, users would see a blank screen or loading spinner during that gap. The shell provides immediate visual feedback. The controller pattern with global singleton and hot-reload support (`__rtx5QuoteInfoLaunchController`) allows React Native's Fast Refresh to reuse the controller instead of recreating it, preserving state during development. Consumers include the Quotes screen (triggering `show`), the shell host component (`registerVisualApplier`), and the real screens (`markCovered`, `complete`).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L30:** File header comment explaining the purpose, the four phases (`prepared`, `launching`, `covered`, `hidden`), the 5-second safety timer, revision-based stale action prevention, and the global singleton pattern for hot reload compatibility.
  - **L32–L34:** Import statement: `import { scheduleAfterVisualFrame, scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';` — Imports helpers that defer execution until after the next painted frame (or two frames), with fallback timers for dropped frames. Also imports `normalizeSymbol` (line 40).
  - **L36–L39:** JSDoc for the controller type, explaining it controls the handoff from symbol options to Properties/Market Statistics screens.
  - **L40:** `import { normalizeSymbol } from '../../domain/symbols';` — Imports the symbol normalization function used throughout the file.
  - **L42–L43:** `export type QuoteInfoLaunchDestination = 'details' | 'properties' | 'market-statistics';` — Type union defining the three possible screen destinations.
  - **L45–L52:** `export type QuoteInfoLaunchPhase = 'prepared' | 'launching' | 'covered' | 'hidden';` — Type union defining the four state machine phases, with inline comment explaining each phase's meaning.
  - **L54–L72:** `export type QuoteInfoLaunchSnapshot = Readonly<{...}>;` — Type definition for the immutable state snapshot. Fields: `destination` (which screen), `navigationStarted` (real screen opening requested), `phase` (current step), `revision` (increments on every launch to detect stale actions), `symbol` (symbol being shown), `visible` (true only during `launching` phase). The `Readonly<>` wrapper prevents accidental mutation.
  - **L74–L80:** `export type QuoteInfoLaunchVisualApplier = (destination: QuoteInfoLaunchDestination | null) => void;` — Type for the host-provided function that shows/hides the shell. `null` hides it.
  - **L82–L96:** `export type QuoteInfoLaunchController = Readonly<{...}>;` — Type definition for the controller interface. Methods: `complete` (end launch), `getSnapshot` (read state), `hide` (end launch with optional revision check), `isVisible` (check shell visibility), `markCovered` (real screen painted), `prepare` (store tapped symbol early), `registerVisualApplier` (host registers show/hide function), `show` (start launch), `startNavigation` (mark navigation started), `subscribe` (add state change listener).
  - **L98–L99:** `const QUOTE_INFO_LAUNCH_FALLBACK_MS = 5_000;` — Constant defining the 5-second safety timer duration.
  - **L101–L120:** `const createSnapshot = (...)` — Factory function that creates frozen snapshot objects. L109: `Object.freeze({...})` prevents mutation. L116: `symbol: normalizeSymbol(symbol || 'EURUSD')` — normalizes symbol, defaults to EURUSD. L119: `visible: phase === 'launching'` — computes visibility from phase.
  - **L122–L125:** JSDoc for `createQuoteInfoLaunchController` function, explaining it starts hidden with Properties destination and configurable initial symbol (default EURUSD).
  - **L126–L128:** `export function createQuoteInfoLaunchController(initialSymbol = 'EURUSD'): QuoteInfoLaunchController` — Function signature creating a new controller instance.
  - **L130:** `const listeners = new Set<() => void>();` — Set storing subscriber callbacks for state change notifications.
  - **L132–L135:** Mutable state variables: `fallbackTimer` (5-second safety timer), `snapshot` (current state, initialized to hidden/properties/initialSymbol), `visualApplier` (host's show/hide function).
  - **L137–L143:** `const clearFallbackTimer = () => {...}` — Helper to stop the safety timer if it's running. L139: `if (fallbackTimer)` check prevents errors when timer is already null.
  - **L145–L149:** `const publish = (nextSnapshot) => {...}` — Updates snapshot and notifies all subscribers. L147: `snapshot = nextSnapshot;` replaces state. L148: `listeners.forEach((listener) => listener());` calls all registered callbacks.
  - **L151–L182:** `const reset = () => {...}` — Ends the current launch. L155: `const alreadyHidden = snapshot.phase === 'hidden';` checks if already hidden. L156: `clearFallbackTimer();` stops safety timer. L163–L165: `if (snapshot.visible) { visualApplier?.(null); }` — hides shell only if visible (optimization to avoid redundant visual writes during Back navigation). L168–L170: Early return if already hidden. L173–L179: `publish(createSnapshot('hidden', ...))` transitions to hidden phase, preserving destination/symbol, bumping revision.
  - **L184–L344:** `return Object.freeze({...})` — Returns the frozen controller object with all methods.
  - **L186–L193:** `complete: (destination) => {...}` — Ends launch if destination matches and phase is not already hidden. L188: `if (snapshot.destination !== destination || snapshot.phase === 'hidden') return false;` guard.
  - **L195–L196:** `getSnapshot: () => snapshot,` — Returns current state snapshot.
  - **L198–L205:** `hide: (revision?) => {...}` — Ends launch, optionally checking revision to prevent stale actions. L200: `if (revision !== undefined && snapshot.revision !== revision) return false;` revision check.
  - **L207–L208:** `isVisible: () => snapshot.visible,` — Returns whether shell is currently visible.
  - **L210–L237:** `markCovered: (destination) => {...}` — Called by real screen after painting. L214–L218: Guard checks destination match and phase is `launching` or `covered`. L222: `clearFallbackTimer();` stops safety timer. L223: `visualApplier?.(null);` hides shell. L226–L234: `if (snapshot.phase !== 'covered')` prevents redundant publishes, transitions to `covered` phase with `navigationStarted: true`.
  - **L239–L265:** `prepare: (symbol) => {...}` — Stores tapped symbol early while options sheet is visible. L244: `normalizeSymbol(symbol || 'EURUSD')` normalizes input. L247: `if (snapshot.symbol === normalizedSymbol && snapshot.phase !== 'launching') return;` early exit if already prepared. L252–L255: Cancels any running launch (clears timer, hides shell). L258–L264: `publish(createSnapshot('prepared', ...))` transitions to prepared phase with new symbol and bumped revision.
  - **L267–L278:** `registerVisualApplier: (applier) => {...}` — Host registers show/hide function. L271: `applier(snapshot.visible ? snapshot.destination : null);` immediately applies current state. L273–L277: Returns cleanup function that only nullifies if applier hasn't been replaced.
  - **L280–L318:** `show: (destination, symbol) => {...}` — Starts a launch, shows shell, returns revision. L284: `clearFallbackTimer();` stops old timer. L285: `const revision = snapshot.revision + 1;` increments revision. L286: `normalizeSymbol(symbol || snapshot.symbol || 'EURUSD')` normalizes with fallback chain. L289: `visualApplier?.(destination);` shows shell immediately. L290–L296: `publish(createSnapshot('launching', ...))` transitions to launching phase. L300–L314: Safety timer at L300: `setTimeout(() => {...}, QUOTE_INFO_LAUNCH_FALLBACK_MS)`. L304: `if (snapshot.phase === 'launching' && snapshot.revision === revision)` checks if still current launch. L305–L312: Hides shell and transitions to hidden if timeout fires.
  - **L320–L337:** `startNavigation: (revision) => {...}` — Marks navigation started. L323: `if (snapshot.phase !== 'launching' || snapshot.revision !== revision) return false;` guard ensures only current launch can start navigation. L328–L334: `publish(createSnapshot('launching', ..., true, revision))` sets `navigationStarted: true`.
  - **L339–L343:** `subscribe: (listener) => {...}` — Adds listener to Set, returns removal function. L342: `return () => listeners.delete(listener);` cleanup.
  - **L347–L351:** Type definition `QuoteInfoLaunchControllerGlobal` extending `globalThis` with optional fields for singleton controller and version number.
  - **L353–L354:** `const QUOTE_INFO_LAUNCH_CONTROLLER_VERSION = 2;` — Version constant for hot reload compatibility checking.
  - **L356–L358:** `const controllerGlobal = globalThis as QuoteInfoLaunchControllerGlobal;` and `const existingController = controllerGlobal.__rtx5QuoteInfoLaunchController;` — Accesses global singleton.
  - **L360–L371:** `export const quoteInfoLaunchController = ...` — Singleton pattern: reuses existing controller if version matches and all required methods exist, otherwise creates new. L366: Version check prevents incompatible reuse. L367–L369: Method existence checks (`prepare`, `markCovered`, `registerVisualApplier`) ensure API compatibility.
  - **L373–L375:** Stores controller and version on global object for hot reload persistence.
  - **L377–L430:** Exported helper functions: `completeQuoteInfoLaunch`, `hideQuoteInfoLaunch`, `markQuoteInfoLaunchCovered`, `prepareQuoteInfoLaunch`, `showQuoteInfoLaunch`, `beginQuoteInfoBackCover` — thin wrappers around controller methods for external use.
  - **L432–L450:** `scheduleQuoteInfoLaunchNavigation: (revision, action) => {...}` — Schedules real screen navigation after one visual frame, only if launch is still current. L441–L444: `runIfCurrent` checks `startNavigation(revision)` before running action. L449: `scheduleAfterVisualFrame(runIfCurrent)` defers execution.
  - **L452–L462:** `scheduleQuoteInfoBackCoverRemoval: (revision) => {...}` — Schedules back-cover shell removal after two visual frames. L456–L458: `hideIfCurrent` calls `hide(revision)`. L460: `scheduleAfterVisualFrames(hideIfCurrent)` defers removal.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side UI state management logic with no network calls.

- **Strengths:**
  - **L99:** 5-second fallback timer prevents shell from being stuck visible indefinitely if real screen never opens.
  - **L69, L285, L311:** Revision-based stale action prevention ensures old tap actions don't interfere with new launches.
  - **L109:** `Object.freeze({...})` prevents accidental snapshot mutation, enforcing immutability.
  - **L163–L165:** Optimized shell hiding only when visible, avoiding redundant visual writes during Back navigation.
  - **L247:** Early exit in `prepare` when symbol hasn't changed prevents unnecessary state updates.
  - **L304:** Safety timer checks both phase AND revision, preventing stale timer callbacks from affecting newer launches.
  - **L347–L375:** Global singleton pattern with version checking enables React Native Fast Refresh to reuse controllers during hot reload, preserving state and preventing memory leaks.
  - **L441–L444:** `runIfCurrent` pattern ensures navigation only proceeds if the launch is still current, preventing race conditions.
  - **L1–L30:** Excellent inline documentation explaining the rationale, phases, and safety mechanisms.

- **Issues, Bugs & Risks:**
  - **L130:** `listeners` is a Set, but there's no protection against duplicate listeners if `subscribe` is called multiple times with the same function reference. This could cause redundant notifications.
  - **L271:** `applier(snapshot.visible ? snapshot.destination : null);` — If `visualApplier` is called during registration with an invalid destination, it could cause undefined behavior. No validation of `snapshot.destination` before passing to applier.
  - **L300–L314:** The fallback timer uses `setTimeout` but doesn't clear it in all code paths. If `reset()` is called without `clearFallbackTimer()`, the timer could fire later and try to update stale state.
  - **L367–L369:** Method existence checks (`typeof existingController.prepare === 'function'`) are good, but there's no check for `show`, `hide`, `complete`, or other methods. If the API changes, the version check should catch it, but the explicit method checks are incomplete.
  - **L427–L429:** `beginQuoteInfoBackCover` calls `show` then `startNavigation` without checking if the first call succeeded. If `show` fails (returns undefined or throws), `startNavigation` could operate on invalid state.
  - **Memory Leak Risk:** If `registerVisualApplier` is called but the cleanup function is never invoked, the applier closure could prevent garbage collection. The cleanup at L273–L277 only works if called explicitly.
  - **L354:** Version is hardcoded to `2`. If the API changes but version isn't incremented, incompatible controllers could be reused.

- **Recommended Changes & Improvements:**
  1. Add validation in `show` to ensure `destination` is one of the valid values (`'details'`, `'properties'`, `'market-statistics'`) before proceeding.
  2. Document the expected lifecycle: `subscribe` → `registerVisualApplier` → `prepare` → `show` → `startNavigation` → `markCovered` → `hide`/`complete`.
  3. Add telemetry/logging when the 5-second fallback timer fires, to diagnose slow screen loads in production.
  4. Consider using a WeakSet for listeners instead of Set, to automatically clean up when listener functions are garbage collected.
  5. Add unit tests covering: revision-based stale action prevention, timer cleanup, subscriber notification, and singleton reuse across hot reloads.
  6. Add a `destroy()` method to explicitly clean up all resources (timers, listeners, appliers) instead of relying on garbage collection.
  7. Document which methods are safe to call from which contexts (UI thread vs. background thread) to prevent threading bugs.


---
<!-- chunk:m12-c007 in=6846 out=5811 verified=true -->

## `src/features/quotes/QuoteInfoLaunchHost.tsx` (Lines 1–424 of 424)

- **Purpose:** This file implements the `QuoteInfoLaunchHost` component — a lightweight, always-mounted overlay shell layer that sits above all normal app screens. It provides instant visual feedback ("launch shells") for three Quote Info destinations: **Properties** (Contract Specification), **Market Statistics**, and **Quote Details** (Live Quote & Quick Execution Hub). The shells use Reanimated shared values on the UI thread to appear on the very first frame of a tap, before the real heavyweight route has loaded. It also manages Back navigation (both on-screen back arrows and Android hardware back) while any shell is visible.

- **Why We Use It:** In a trading terminal, perceived responsiveness is critical. When a user taps "Properties" or "Market Statistics" from the Quotes options sheet, the real destination route loads behind a shell — a minimal visual placeholder that appears instantly on the UI thread without waiting for React's render cycle. This pattern (shared via `OrderTicketLaunchHost`) ensures the user sees immediate feedback. The component is placed once at the root layout level so it never needs to mount/unmount with route changes, eliminating mount cost from the critical path.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–25:** File-level header comment block. Documents: (1) The file draws "launch shell" screens for Properties and Market Statistics. (2) It is mounted once at root, always present but invisible (opacity 0) until needed. (3) The "visual applier" writes a numeric destination code (0=none, 1=Properties, 2=Market Statistics) to a UI-thread shared value so the shell appears on the same frame. (4) It explains the three Reanimated concepts used: shared value, animated style, and worklet. (5) It explains Back handling via on-screen arrow and Android hardware back. This block is critical documentation for maintainers unfamiliar with the UI-thread-first pattern.

  - **L29:** Imports `useRouter` from `expo-router`. Provides navigation stack access (`canGoBack`, back/pop) needed for closing shells and popping underlying routes.

  - **L30:** Imports `useCallback`, `useEffect`, `useRef`, and `useSyncExternalStore` from React. `useSyncExternalStore` (L146–150) is used to subscribe to the external `quoteInfoLaunchController` store — a React 18 pattern for subscribing to a non-React state source without causing stale reads during concurrent rendering.

  - **L31:** Imports `BackHandler`, `Dimensions`, `Platform`, `StyleSheet`, and `type ViewProps` from React Native. `BackHandler` is used for Android hardware back interception; `Dimensions` computes the iOS slide-in offset; `Platform` gates iOS-specific animation behavior; `StyleSheet` defines layout styles; `ViewProps` types the `useAnimatedProps` generic for `pointerEvents`.

  - **L32–41:** Imports from `react-native-reanimated`: `Animated` (animated container component), `Easing` (cubic easing function), `cancelAnimation` (cancel in-flight animations on shared values), `executeOnUIRuntimeSync` (run a worklet synchronously on the UI thread), `makeMutable` (create a mutable shared value), `useAnimatedProps` (derive animated props like `pointerEvents`), `useAnimatedStyle` (derive animated styles like `opacity`/`zIndex`/`transform`), `withTiming` (define a timing animation), and `type SharedValue<number>` (type annotation for mutable shared values). All are essential to the UI-thread-first animation architecture.

  - **L42:** Imports `QuoteInfoLaunchShell` — the child component that renders each individual shell's visual content (header, symbol, back button). Used three times inside the host (one per destination layer).

  - **L43–46:** Imports `quoteInfoLaunchController` (the external store singleton managing shell visibility state, revision tracking, and subscription) and `type QuoteInfoLaunchDestination` (union type `'properties' | 'market-statistics' | 'details'` for the three possible destination types).

  - **L47–50:** Imports `safeRouterBack` and `scheduleBackNavigationAfterVisualFrame` from navigation utilities. `safeRouterBack` wraps router back with a fallback route; `scheduleBackNavigationAfterVisualFrame` defers navigation until the next visual frame to avoid mid-frame route transitions.

  - **L53–56:** TypeScript type augmentation: `QuoteInfoLaunchHostGlobal` extends `typeof globalThis` with two optional fields: `__rtx5QuoteInfoLaunchDestination` and `__rtx5QuoteInfoLaunchTranslateX`, both `SharedValue<number>`. This allows the shared values to survive hot reload by persisting on the global object rather than being recreated each time the module re-evaluates.

  - **L58–60:** Creates `hostGlobal` by casting `globalThis` to the augmented type. Comment explains: shared values are created once and stored on the global object so hot reload reuses them.

  - **L62–63:** Initializes `quoteInfoLaunchDestination` — uses the existing global shared value if present (hot reload case), otherwise creates a new `makeMutable(0)`. Value `0` means "no shell shown."

  - **L65–66:** Initializes `quoteInfoLaunchTranslateX` — similarly reuses global or creates new `makeMutable(0)`. This shared value controls the horizontal translation for the iOS slide-in animation.

  - **L68–69:** Stores both shared values back onto the global object for future hot reloads.

  - **L71–80:** `destinationToIndex` function: maps a string destination (`'properties'`→1, `'market-statistics'`→2, `'details'`→3) to a numeric index for the shared value. Returns 0 for null/unknown. This numeric encoding is necessary because shared values must be primitive numbers for UI-thread worklets.

  - **L82–121:** `writeQuoteInfoLaunchDestinationNow` — the "visual applier" function. This is the critical function called by the launch controller to make a shell visible (or hidden) instantly on the UI thread.

    - **L84–86:** Function signature: accepts `destination: QuoteInfoLaunchDestination | null`.

    - **L88:** Computes `nextValue` via `destinationToIndex`.

    - **L89–92:** Computes `startOffset`: on iOS when showing a shell (value ≠ 0), calculates a slide offset proportional to screen width (28% of window width, clamped between 84–160px). Default window width fallback is 390px. On non-iOS, offset is always 0. This creates a smooth right-to-left slide animation on iOS.

    - **L93–109:** Uses `executeOnUIRuntimeSync` to run a worklet synchronously. Inside the worklet:
      - **L97:** `'worklet'` directive tells Reanimated compiler this runs on the UI thread.
      - **L98:** `cancelAnimation(quoteInfoLaunchTranslateX)` cancels any in-flight slide animation.
      - **L99:** Sets the destination shared value to the new numeric code.
      - **L100–105:** If a shell is being shown (value ≠ 0) and there's a slide offset > 0 (iOS case): sets the translateX to the offset, then animates it to 0 with 220ms duration using cubic-out easing. This creates the slide-in-from-right effect.
      - **L106–108:** Otherwise (hiding or non-iOS): sets translateX to 0 immediately.
      - **L109:** Invokes the worklet with `nextValue` and `startOffset` arguments.

    - **L111–120:** Catch block: if `executeOnUIRuntimeSync` throws (e.g., unavailable in certain environments), falls back to setting the shared values directly (async fallback). In development (`__DEV__`), logs a diagnostic message. This defensive error handling ensures the app doesn't crash if the sync UI-thread API is unavailable.

  - **L123–132:** JSDoc block for the `QuoteInfoLaunchHost` component. Documents the architectural pattern: two lightweight shells kept always mounted, tap flips a UI-thread shared value for opacity, `prepare()` pre-sets the symbol while the action sheet is open, and full interactive routes load behind the shell. This is explicitly noted as the same model as `OrderTicketLaunchHost`.

  - **L133:** Component declaration: `export function QuoteInfoLaunchHost()`.

  - **L135:** `useRouter()` — gets the expo-router navigation object for stack manipulation.

  - **L139:** `backInFlightRef` — a `useRef(false)` to track whether a Back operation is currently being processed. Using `useRef` avoids triggering re-renders; the value persists between renders but doesn't drive them. This prevents rapid double-tap Back from causing double-pop navigation.

  - **L142:** `backGuardTimerRef` — a `useRef<ReturnType<typeof setTimeout> | null>(null)` storing the timer ID for the back-guard timeout. Cleared after a delay to allow future Back operations.

  - **L146–150:** `useSyncExternalStore` subscribes to `quoteInfoLaunchController`:
    - First arg: `subscribe` function for change notifications.
    - Second arg: `getSnapshot` for current state (used during render).
    - Third arg: `getSnapshot` for SSR hydration (same function, standard pattern).
    This is the correct React 18 pattern for external store subscription that avoids tearing in concurrent mode.

  - **L157–166:** `hostAnimatedStyle` — `useAnimatedStyle` that reads `quoteInfoLaunchDestination.value` on the UI thread:
    - **L158:** Computes `visible` by checking if destination ≠ 0.
    - **L161:** `elevation: visible ? 48 : 0` — Android stacking level; 48 is high enough to be above all route screens.
    - **L162:** `opacity: visible ? 1 : 0` — instant visibility toggle.
    - **L163:** `zIndex: visible ? 48 : 0` — general stacking order.
    - **L164:** `transform: [{ translateX: quoteInfoLaunchTranslateX.value }]` — horizontal position for iOS slide-in.
    The comments on L155–156 explain why this must be at root level: tab-level hosts would sit under route screens and couldn't cover on Back.

  - **L170–172:** `hostAnimatedProps` — `useAnimatedProps<ViewProps>` controls `pointerEvents`: set to `'auto'` when visible (destination ≠ 0), `'none'` when hidden. This prevents the invisible host from blocking touches on screens below.

  - **L175–178:** `propertiesAnimatedStyle` — opacity and zIndex driven by destination === 1. Only the Properties shell is visible when the destination value is 1.

  - **L180–182:** `propertiesAnimatedProps` — pointer events gated on destination === 1.

  - **L185–188:** `statisticsAnimatedStyle` — opacity and zIndex for Market Statistics (destination === 2).

  - **L190–192:** `statisticsAnimatedProps` — pointer events for Market Statistics.

  - **L195–198:** `detailsAnimatedStyle` — opacity and zIndex for Quote Details (destination === 3).

  - **L200–202:** `detailsAnimatedProps` — pointer events for Quote Details.

  - **L204–237:** `popRouteWhenReady` — `useCallback` that attempts to pop the navigation stack. This handles the case where the real screen was pushed behind the shell and needs to be removed when the shell closes:
    - **L208–209:** Uses an incrementing `attempt` counter for retry logic.
    - **L210–215:** Tries `router.canGoBack()` — if true, calls `safeRouterBack` with `/(tabs)/quotes` as fallback and returns.
    - **L217–220:** Catch block: if navigation is unavailable (e.g., during teardown), returns silently.
    - **L222–226:** Increments attempt counter; gives up after 4 retries (total 5 attempts including initial).
    - **L228–233:** Schedules retry via `requestAnimationFrame` if available, otherwise `setTimeout(16)`. This handles the race condition where the real route hasn't been pushed onto the stack yet.
    - **L236:** Invokes `tryPop()` immediately for the first attempt.
    - **L237:** Dependency array `[router]` — re-creates when router changes.

  - **L241–271:** `closeLaunch` — `useCallback` that handles Back while a shell is visible:
    - **L242:** Gets current snapshot from the controller.
    - **L245–247:** Early return if no shell is visible or a Back is already in flight.
    - **L250:** Sets `backInFlightRef.current = true` to block further Back taps.
    - **L251:** Captures `navigationStarted` from the snapshot — indicates whether the real route was already pushed.
    - **L254:** Calls `quoteInfoLaunchController.hide(currentSnapshot.revision)` to hide the shell.
    - **L258–265:** Clears any existing back guard timer, then sets a new one. Duration is 700ms if a real screen was pushed (needs more time for route removal), 100ms otherwise.
    - **L268–270:** If `navigationStarted`, calls `scheduleBackNavigationAfterVisualFrame(popRouteWhenReady)` to pop the route after the next visual frame.
    - **L271:** Dependency `[popRouteWhenReady]`.

  - **L275–280:** `useEffect` — registers the visual applier (`writeQuoteInfoLaunchDestinationNow`) with the launch controller on mount. The cleanup function (returned by `registerVisualApplier`) unregisters it. Empty dependency array means this runs once on mount. This is the bridge between the controller and the UI-thread animation system.

  - **L283–287:** `useEffect` — watches `snapshot.visible` and `snapshot.revision`. When a new shell becomes visible, resets `backInFlightRef.current = false`. This allows the next Back press to work after a new launch. Dependencies ensure it re-runs on visibility change.

  - **L290–294:** `useEffect` with empty deps — cleanup function clears `backGuardTimerRef` on unmount. Prevents stale timer callbacks after component teardown.

  - **L297–316:** `useEffect` for Android hardware back button:
    - **L298:** Listens to `'hardwareBackPress'` via `BackHandler.addEventListener`.
    - **L300–302:** If `backInFlightRef.current` is true, swallows the press (returns true = handled, prevents default).
    - **L305–307:** If the launch controller reports no shell visible, returns false (lets the app handle it normally).
    - **L310–312:** If a shell is visible, calls `closeLaunch()` and returns true (handled).
    - **L315:** Cleanup removes the subscription.
    - **L316:** Dependencies `[closeLaunch]` — re-registers when closeLaunch changes.

  - **L318–323:** Computes React-side boolean flags for each destination's active state:
    - **L321:** `propertiesActive` = visible AND destination === 'properties'
    - **L322:** `statisticsActive` = visible AND destination === 'market-statistics'
    - **L323:** `detailsActive` = visible AND destination === 'details'
    These are used for React-level pointer events and accessibility, complementing the UI-thread-driven animation values. Comment explains that `active` gates both live ticks and the preview body — the shell header stays mounted but only the active shell receives live data.

  - **L327–397:** JSX return — the rendered output:
    - **L328–344:** Root `Animated.View` with:
      - `animatedProps={hostAnimatedProps}` for pointer events
      - `pointerEvents` prop (React-side redundancy for accessibility/touch)
      - `accessibilityElementsHidden={!snapshot.visible}` — hides from screen readers when invisible
      - `importantForAccessibility={snapshot.visible ? 'auto' : 'no-hide-descendants'}` — accessibility attribute
      - `style` array combining base `hostRoot` style, animated style, and conditional `hostVisible`
      - `testID="quote-info-launch-host"` for testing
    - **L346–361:** Properties layer — `Animated.View` with `propertiesAnimatedProps`, `propertiesActive` gating pointer events and accessibility, `propertiesAnimatedStyle` for opacity/zIndex, and a `QuoteInfoLaunchShell` with `destination="properties"`, current symbol, `onBack={closeLaunch}`, and a localized back label key.
    - **L364–378:** Market Statistics layer — identical structure, `destination="market-statistics"`.
    - **L381–395:** Quote Details layer — identical structure, `destination="details"`.
    - **L396–397:** Closing tags.

  - **L401–423:** `StyleSheet.create` with three styles:
    - **L404–411:** `hostRoot`: `absoluteFillObject` (full screen fill), `elevation: 47`, `zIndex: 47`. Comment explains positioning: above route screens but below ActionSheet (9999) and RegisterLaunchHost (50).
    - **L414–417:** `hostVisible`: `elevation: 49`, `zIndex: 49`. Slightly higher stacking when visible to ensure coverage.
    - **L420–422:** `layer`: `absoluteFillObject` — each shell layer fills the entire host.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI-layer component with no network calls or backend interaction.

- **Strengths:**
  1. **L93–120:** Robust error handling with `try/catch` around `executeOnUIRuntimeSync`, including a graceful async fallback path. This prevents crashes when the synchronous UI-thread API is unavailable.
  2. **L58–69:** Hot-reload-safe global singleton pattern for shared values — prevents creating orphaned shared values during development hot reloads, a common source of subtle animation bugs in Reanimated.
  3. **L146–150:** Correct use of `useSyncExternalStore` for external state — avoids stale reads and tearing in React 18 concurrent mode, which is the recommended pattern for subscribing to non-React stores.
  4. **L170–172, L180–182, L190–192, L200–202:** Every animated layer has both a UI-thread-driven `animatedProps` for `pointerEvents` AND a React-side `pointerEvents` prop — double-layered touch gating ensures no invisible layer ever blocks interaction.
  5. **L207–237:** Retry logic with frame-based scheduling (`requestAnimationFrame` fallback to `setTimeout(16)`) handles the race condition where a route hasn't been pushed onto the stack yet.
  6. **L239–271:** Sophisticated back-guard mechanism with configurable timeout (700ms vs 100ms) based on whether a real screen needs to be popped — balances safety against responsiveness.
  7. **L275–294:** Three well-separated `useEffect` hooks with correct dependency arrays and cleanup functions — registration, visibility reset, and timer cleanup are independently managed.
  8. **L297–316:** Android hardware back handling correctly checks `backInFlightRef` first, preventing double-pop on rapid presses.
  9. **L321–323:** Clear separation of "active" state (React-side, for live data gating) vs. visibility state (UI-thread, for animation) — enables the shell to stay mounted but only receive live ticks when active.

- **Issues, Bugs & Risks:**
  1. **L90–92 (Minor):** `Dimensions.get('window').width` is called every time `writeQuoteInfoLaunchDestinationNow` is invoked. On Android, `Dimensions.get('window')` may not account for multi-window/split-screen scenarios. The `|| 390` fallback only triggers on `undefined`/`null`, not on `0`. If `width` is legitimately 0 (extremely unlikely but possible during initialization), `Math.max(0 * 0.28, 84)` = 84, which is safe but the fallback would not fire.
  2. **L142 (Potential):** `backGuardTimerRef` is typed as `ReturnType<typeof setTimeout>` which can be `number` (web) or `NodeJS.Timeout` (Node/native). The null check on L258 and L291 is correct, but if `setTimeout` returns `0` (theoretically impossible in practice but valid in some runtimes), the falsy check `if (backGuardTimerRef.current)` would skip the clearTimeout. This is a theoretical risk only.
  3. **L224 (Off-by-one clarity):** The comment says "After 5 tries, stop" but the condition is `attempt > 4`, meaning attempts 1, 2, 3, 4 are retried and attempt 5 stops. This is actually 5 total attempts (initial + 4 retries), but the comment could be misread as 5 retries (6 total). The behavior is correct but the comment is ambiguous.
  4. **L262–265 (Race condition edge case):** If `closeLaunch` is called, then a new shell appears (resetting `backInFlightRef` on L285), and then the old timer fires on L262–265, it would set `backInFlightRef.current = false` (already false) and clear `backGuardTimerRef.current = null`. The `clearTimeout` on L259 prevents a stale timer from firing if a new close happens, but if a new launch appears between the old `setTimeout` scheduling and the old timer firing, the old timer could still fire. However, the `backGuardTimerRef` is replaced on L262, so the old timer's callback would set `backInFlightRef.current = false` which is harmless if a new launch already happened. This is a very narrow edge case but worth documenting.
  5. **L341 (Conditional null in style array):** `snapshot.visible ? styles.hostVisible : null` — using `null` in a style array is valid in React Native but produces a minor inefficiency as the style resolution iterates over null entries. Using `false` would be equally valid and slightly more idiomatic in RN.
  6. **L53–56 (Global namespace pollution):** The global variables `__rtx5QuoteInfoLaunchDestination` and `__rtx5QuoteInfoLaunchTranslateX` are prefixed with `__rtx5` which is good, but there's no cleanup mechanism if the module is fully unloaded (e.g., in a test teardown). These shared values would persist across test runs, potentially causing cross-test contamination.
  7. **L297–316 (Missing iOS consideration):** The hardware back handler only applies to Android (via `BackHandler`), which is correct, but there's no corresponding iOS gesture-back handling for the shells. If iOS swipe-back is enabled on the navigation stack, a user could swipe back while a shell is visible, potentially causing inconsistent state. This may be handled elsewhere but is not addressed here.

- **Recommended Changes & Improvements:**
  1. **L224:** Clarify the comment to say "After 4 retries (5 total attempts including initial), stop" to avoid ambiguity.
  2. **L341:** Consider using `false` instead of `null` for the conditional style entry for consistency with React Native conventions.
  3. **L90–92:** Consider caching the window dimensions in a variable computed once (or at least memoized) rather than calling `Dimensions.get('window')` on every invocation, to reduce overhead in the critical path. Alternatively, use `useWindowDimensions` if this runs in a React render context, though it runs inside a worklet so this may not apply — a module-level cached value with a resize listener could work.
  4. **L53–56:** Add a test-only cleanup mechanism (e.g., a `_cleanup()` export or a `beforeEach` hook in tests) that deletes the global shared values to prevent cross-test state leakage.
  5. **General:** Consider adding TypeScript strict null checks on the `backGuardTimerRef.current` assignments — currently the types are correct but the dual `number | null` could be made more explicit with a branded type or a dedicated wrapper to prevent accidental reuse.
  6. **L297–316:** Document whether iOS gesture navigation is handled elsewhere (e.g., in the navigation configuration or the shell component itself) or if there's a gap in iOS back handling when a shell is visible.


---
<!-- chunk:m12-c008 in=9289 out=5399 verified=true -->

## `src/features/quotes/QuoteInfoLaunchShell.tsx` (Lines 1–650 of 808)

---

- **Purpose:** This file implements `QuoteInfoLaunchShell`, a lightweight, fast-to-draw "skeleton cover" component for the Properties, Quote Details, and Market Statistics screens. It is rendered as an immediate visual placeholder while the real, heavier screens are built behind it, providing instant perceived responsiveness. The shell displays a top bar with back navigation, a hero card showing bid/ask prices with a market open/closed status chip, a metrics strip (Net Change, Points, Spread), and a destination-specific section (skeleton placeholders for Properties; real high/low/open data for Quote Details and Market Statistics). It uses `memo` and deferred theme switching to minimize unnecessary redraws, especially when hidden.

- **Why We Use It:** This is a performance optimization pattern common in trading apps where users expect near-instant navigation. By showing a pre-rendered shell immediately on tap, the app eliminates the perceived latency of loading full-featured screens. The shell is consumed by `QuoteInfoLaunchHost` (app root cover) and the Symbol Details / Market Statistics screens. The `active` prop gates live quote subscription and body rendering, preventing background redraws from consuming resources when the shell is not the frontmost view.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–18:** File-level header comment block. Explains that this is a lightweight copy of the Properties/Quote Details/Market Statistics screens, shown briefly as a visual cover while heavier screens load. Documents the user-visible elements (top bar, card, bid/ask, change/points/spread strip, high/low/open table). Defines trading terminology for non-domain developers (bid=sell price, ask=buy price, spread, points, change). Identifies consumers: `QuoteInfoLaunchHost`, Symbol Details, and Market Statistics screens.

  - **L20–42:** Import block with explanatory comment. Imports `Ionicons` for icons; `memo`, `useMemo`, `ReactNode` from React; `Platform`, `StyleSheet`, `Text`, `View` from React Native; `useSafeAreaInsets` for notch/status-bar awareness; `normalizeSymbol` from domain/symbols; `useTranslation` for i18n; `FastPressable` for latency-optimized touch; `GDark`/`GLight` glass theme color tokens; `ThemeColors` type; `useActiveOrDeferredThemeMode` for deferred theme switching; `formatBackendPrice` and `formatBackendDailyChange` formatters; `QuoteInfoLaunchDestination` type from the controller; `hasDisplayableLiveQuotePrice` and `LiveQuoteSnapshot` type from live quote snapshot; `getMeta` from instrument metadata; `useLiveQuoteSnapshot` hook; and `FONT_SIZE`/`FONT_WEIGHT` typography constants. Each import serves a specific purpose documented inline.

  - **L44–58:** Props type definition (`QuoteInfoLaunchShellProps`). Documented as a `Readonly` type. Five properties: `active` (optional boolean, gates live tick updates and body rendering), `backLatencyLabel` (optional string for speed measurement labeling), `destination` (required, discriminates between Properties/Quote Details/Market Statistics), `onBack` (required callback for back navigation), and `symbol` (required, the financial instrument symbol). The `active` prop's comment explicitly states "when false only the top bar is drawn."

  - **L60–62:** `finiteOrUndefined` utility function. Returns the value if it is a finite number; otherwise returns `undefined`. Guards against `NaN`, `Infinity`, `-Infinity`, and `null`/`undefined` inputs. This is critical for financial data where backend may send unexpected values.

  - **L64–65:** `formatPriceOrDash` — delegates to `formatBackendPrice`, returning formatted price or `"--"` for missing values. Inline comment: "Price text, or '--' when missing."

  - **L67–68:** `formatPctOrDash` — delegates to `formatBackendDailyChange`, formatting percent change like "+0.25%" or "--". Comment explains the output format.

  - **L70–75:** `formatPointsOrDash` — formats point values as whole numbers with an explicit `+` sign for non-negative values (e.g., "+12"). Returns `"--"` for undefined. Uses `toFixed(0)` to round to integer, suitable for point counts.

  - **L77–89:** `LaunchQuoteReadout` type definition. A `Readonly` record containing all pre-formatted display texts: `askText`, `bidText`, `highText`, `lowText`, `openText`, `pointsText`, `spreadText`, `changeText`, plus `changePct` (raw number, may be undefined), and `isUp` boolean. This type is the output of `buildLaunchQuoteReadout` and is used by the component's rendering logic.

  - **L91–136:** `buildLaunchQuoteReadout` function. Converts a `LiveQuoteSnapshot` (or undefined) into the `LaunchQuoteReadout` display structure.
    - **L94:** Calls `hasDisplayableLiveQuotePrice(quote)` to determine if bid/ask are present and usable.
    - **L97:** Clamps `digits` between 0 and 8, defaulting to 5 if not specified. This controls the pip size calculation downstream.
    - **L98–99:** Extracts bid/ask only if `displayable` is true, applying `finiteOrUndefined` guard.
    - **L102–103:** Extracts high/low with finite guards.
    - **L106:** Open price uses a cascade: `open ?? close ?? bid` — prefers the actual open, falls back to previous close, then to current bid. This is a pragmatic fallback chain for instruments with missing open data.
    - **L109–110:** Extracts `changePct` and `spread` with finite guards.
    - **L113:** Calculates pip size as `1 / Math.pow(10, digits)`. For 5-decimal instruments, pip = 0.00001.
    - **L116–118:** Points calculation: `(bid - open) / pip` only when bid, open, and pip are all defined and pip > 0. This gives the number of smallest price steps the bid has moved from the open.
    - **L122–135:** Returns the constructed `LaunchQuoteReadout`. Note `isUp` at L128 uses `(changePct ?? 0) >= 0`, meaning missing change is treated as "up" (neutral-positive). Spread at L132–134 uses `parseFloat(toFixed(2)).toString()` to limit to 2 decimal places without trailing zeros.

  - **L138–150:** Component definition. `QuoteInfoLaunchShell` wrapped in `memo` for render skipping. JSDoc at L139–143 describes it as a "New-Order-weight launch shell" that is "always cheap to paint." Props destructured with defaults: `active = false`, `backLatencyLabel = 'quoteInfo.shell.back'`, plus required `destination`, `onBack`, `symbol`.

  - **L151–153:** Symbol normalization. Empty string defaults to `'EURUSD'`, then removes `"/"` characters for display purposes. This handles currency pairs like "EUR/USD" gracefully.

  - **L155–161:** Safe area insets and theme. `useSafeAreaInsets()` provides notch/status-bar dimensions. `useActiveOrDeferredThemeMode(active, 240)` defers theme updates by 240ms when the shell is inactive, preventing unnecessary repaints. `isDark` derived from the resolved theme mode.

  - **L163–167:** Theme tokens (`T`), translation function (`t`), and memoized styles. `T` switches between `GDark` and `GLight`. Styles are created via `useMemo` keyed on `[T, isDark]` to avoid recreating the full StyleSheet on every render.

  - **L169–174:** Live quote subscription and readout computation. `useLiveQuoteSnapshot(normalizedSymbol, active)` subscribes to live price data only when `active` is true, preventing background tick overhead. `buildLaunchQuoteReadout(liveQuote)` is memoized on `[liveQuote]` to avoid recomputing display texts on every render.

  - **L176–183:** Title resolution based on destination. Three branches: `'details'` → "Quote Details", `'properties'` → "Properties", else → "Market Statistics". This ternary chain discriminates the destination prop.

  - **L185–191:** Instrument metadata. `getMeta(normalizedSymbol)` provides local instrument metadata (name, category, sector). `propertiesDescriptor` joins category and sector with " · " separator, filtering out falsy parts. Memoized on `[localMeta.category, localMeta.sector, t]` to update when language changes.

  - **L193–198:** Change color logic. Three-way: undefined changePct → `T.textSub` (grey), up → `T.up` (green), down → `T.down` (red). This drives the visual indicator of market direction.

  - **L200–203:** Market status. `marketOpen` is true unless `tradeAllowed` is explicitly `false` (strict comparison). Color is green when open, red when closed. This controls the status chip in the hero card.

  - **L205–210:** Root `<View>` with `styles.root` and dynamic `testID` for E2E testing: `'quote-info-launch-shell-' + destination`.

  - **L211–257:** Header section. Contains back button (`FastPressable` with `activateOnPressIn` for touch-down response, `latencyBudgetMs={50}`, `unstable_pressDelay={0}`, large `hitSlop` of 24px on all sides), title text (conditionally applying iOS-specific style), and a spacer view for centering. Platform-specific iOS padding includes `insets.left`/`insets.right`. The back icon switches between `chevron-back` (iOS) and `arrow-back` (Android) per HIG guidelines. Note: L239 sets `size` to `24` for both platforms (the ternary is redundant but harmless).

  - **L259–394:** Conditional body rendering gated by `active`. When `active` is false, `null` is rendered, showing only the top bar.
    - **L260:** `{active ? (` — the body block only renders when active.
    - **L261–272:** An outer `<View>` with iOS-specific padding using insets for left, right, and bottom.
    - **L273–312:** Properties destination branch (`isProperties`). Renders an editorial masthead (symbol, name, category/sector descriptor), a 2×2 KPI preview card with skeleton placeholders for "Contract Size" and "Volume Range" / "Swap L/S", plus real values for "Spread". Then a `LaunchSection` with "Contract & Pricing" containing Symbol and Spread rows.
    - **L313–389:** Non-Properties branch (Quote Details and Market Statistics). Hero card with instrument row (icon, symbol, name, market status chip), quote band (SELL/BUY or BID/ASK labels with bid/ask values using `adjustsFontSizeToFit`), change strip (Net Change, Points, Spread metrics), and destination-specific sections: "More Information" for details (navigation links to Properties/Market Statistics) or "Session Prices" for market statistics (Bid High, Bid Low, Open Price).
    - **L390–394:** Closing fragments and conditional termination.

  - **L396–397:** Closing of the component and `memo` wrapper.

  - **L399–400:** `LaunchStyles` type alias derived from `ReturnType<typeof makeStyles>`. Used by sub-components below to accept the full style set.

  - **L402–419:** `LaunchSection` sub-component. Renders a wrapper with an uppercase section title and a bordered card containing children. Comment: "A titled card that holds rows."

  - **L421–440:** `LaunchRow` sub-component. Renders a label-value row. Accepts an optional `last` prop to suppress the bottom border line on the final row in a section.

  - **L442–461:** `LaunchMetric` sub-component. Renders a metric with a small uppercase label above and a value below. Accepts optional `valueColor` for conditional coloring (e.g., green/red for change direction).

  - **L463–650:** `createQuoteInfoShellStyles` function (partially visible, lines 464–650 of the shown slice). Defines all visual styles:
    - **L467–472:** `backButton` — 44×42 fixed dimensions, flex-start alignment, centered vertically.
    - **L474–479:** `body` — padding 14 horizontal, 12 top, 28 bottom.
    - **L481–490:** `changeStrip` — glass1 background, bordered, rounded corners, row layout, 12px top margin, overflow hidden.
    - **L492–501:** `header` — centered alignment, dark-mode hardcoded background `#121212`, conditional bottom border (hairlineWidth on Android, 0 on iOS), 44px min height, 10px horizontal padding.
    - **L503–506:** `headerSpacer` — 42px width matching back button for title centering.
    - **L508–515:** `headerTitle` — text color, flex 1, xl font size, medium weight, centered text.
    - **L517–522:** `headerTitleIosProperties` — smaller title size (`titleSm`), semibold weight, negative letter spacing (-0.3) to match iOS nav bar styling.
    - **L524–535:** `hero` — glass1 background, bordered, 20px border radius, shadow with platform-specific opacity (0.22 dark, 0.07 light), 8px vertical offset, 20px blur radius.
    - **L537–548:** `instrumentCopy` and `instrumentName` — flex 1, 10px left margin for text container; secondary text color and small font for the instrument name.
    - **L550–555:** `instrumentRow` — centered row layout with 14px padding.
    - **L557–567:** `marketChip` — pill shape (borderRadius 999), bordered, row layout, 5px gap, 9px horizontal / 5px vertical padding.
    - **L569–574:** `marketChipText` — micro font size, medium weight, uppercase transform.
    - **L576–581:** `marketDot` — 6×6 round dot.
    - **L583–590:** `metric` — centered, flex 1, right hairline border, 12px vertical padding.
    - **L592–598:** `metricLabel` — secondary text color, micro font, medium weight, uppercase.
    - **L600–606:** `metricValue` — primary text color, lg font, semibold weight, 4px top margin.
    - **L608–614:** `quoteBand` — glass2 background, hairline top border, row layout.
    - **L616–620:** `quoteDivider` — hairline-width vertical line.
    - **L622–628:** `quoteLabel` — micro font, medium weight, 0.9 letter spacing.
    - **L630–635:** `quoteSide` — centered, flex 1, 12px vertical padding.
    - **L637–644:** `quoteValue` — primary text, hero font size, tabular-nums font variant (prevents digit width jumping), bold weight, 4px top margin.
    - **L646–650:** `root` — dark-mode hardcoded `#121212` background (matching the three quote info screens' canvas), flex 1.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. The component consumes data via `useLiveQuoteSnapshot` which presumably subscribes to a WebSocket or polling mechanism for live quote data (`LiveQuoteSnapshot` type). The fields consumed from the snapshot are: `bid`, `ask`, `high`, `low`, `open`, `close`, `changePct`, `spread`, `digits`, and `tradeAllowed`. No direct HTTP/WS calls in this file.

---

- **Strengths:**
  1. **L60–62:** `finiteOrUndefined` guards against `NaN`/`Infinity` from backend data, preventing rendering of nonsensical values in a financial context.
  2. **L52–53, L160, L171:** The `active` prop pattern with deferred theme mode (240ms delay) and conditional live quote subscription prevents unnecessary background repaints — a critical performance optimization for a trading app with frequent tick updates.
  3. **L106:** The cascading fallback `open ?? close ?? bid` is a pragmatic solution for instruments missing open price data, common in some market segments.
  4. **L138, L144:** `memo` wrapper ensures the component only re-renders when its props actually change, reducing render tree work.
  5. **L174:** `useMemo` on `buildLaunchQuoteReadout` prevents recomputation of display strings on every render unless `liveQuote` changes.
  6. **L225–231:** `FastPressable` with `activateOnPressIn`, `latencyBudgetMs={50}`, and `unstable_pressDelay={0}` ensures back navigation feels instant, which is essential in a latency-sensitive trading context.
  7. **L641:** `fontVariant: ['tabular-nums']` on `quoteValue` prevents price digit widths from jumping during live updates — a critical UX detail for trading displays.
  8. **L152:** Defensive default `symbol || 'EURUSD'` prevents crashes on empty symbol strings.
  9. **L284–306:** Properties section uses skeleton placeholders for data not yet loaded (Contract Size, Volume Range, Swap L/S), clearly communicating loading state to users.

---

- **Issues, Bugs & Risks:**
  1. **L106:** The cascade `finiteOrUndefined(quote?.open) ?? finiteOrUndefined(quote?.close) ?? bid` — if `close` is `0` (a valid price for some instruments at certain market conditions), `finiteOrUndefined` will return `0`, but `0` is falsy in JavaScript. The `??` operator only checks for `null`/`undefined`, so `0` would pass through correctly. However, this is fragile and relies on `finiteOrUndefined` returning `0` (which it does since `Number.isFinite(0)` is true). **No bug here**, but the pattern is worth documenting.
  2. **L97:** `Math.floor(quote?.digits ?? 5)` — if `digits` is a non-integer float like `5.5`, `Math.floor` handles it, but this could indicate a backend data issue that goes undetected.
  3. **L128:** `isUp: (changePct ?? 0) >= 0` — when `changePct` is `undefined`, the component treats the instrument as "up" (green). This could be misleading: a missing change value might indicate no data rather than positive movement. Consider using `T.textSub` (grey) when changePct is undefined, which is already handled at L194–198 for the accent color, but the `isUp` field in the readout is independently computed.
  4. **L239:** `size={Platform.OS === 'ios' ? 24 : 24}` — the ternary always evaluates to 24 regardless of platform. This is a dead branch; the code should either remove the ternary or use different sizes if intended.
  5. **L260–394:** The `active` conditional wraps the body in a fragment (`<>...</>`) at L274 and L314, but the indentation at L262 and L391–393 is inconsistent (the outer `<View>` at L261 and closing `</View>` at L392–393 appear to have mismatched nesting). Specifically, L260 `{active ? (` opens a conditional, L261 `<View>` starts the body wrapper, but L390 `</>` and L391 `)}` close a fragment, while L392 `</View>` and L393 `</View>` close two Views. The structure appears to be: `active ? (<View><>content</></View>) : null` which would require the `</>` to be inside the outer `<View>`. The indentation suggests the closing `</>` at L390 is at the wrong nesting level — it closes the fragment opened at L274, but the outer `<View>` from L261 is not properly closed before the `)}`.
  6. **L495, L648:** Hardcoded `#121212` for dark mode background — while functional, this is a magic number not derived from the theme system. If the theme changes, these values would not update.
  7. **L132–134:** `parseFloat(Number(spread).toFixed(2)).toString()` — `Number(spread)` is redundant since `spread` is already a number (returned by `finiteOrUndefined`). This adds a useless conversion chain.
  8. **No error boundary:** The component has no error boundary protection. If `liveQuote` contains unexpected data structures, the rendering could crash the entire screen.

---

- **Recommended Changes & Improvements:**
  1. **L128:** Reconsider `isUp: (changePct ?? 0) >= 0`. When `changePct` is undefined (no market data), showing a green "up" indicator may mislead users. Consider a tri-state approach or explicitly treating undefined as neutral.
  2. **L239:** Remove the redundant ternary: `size={24}` since both branches produce the same value. If different sizes are intended per platform, document which.
  3. **L134:** Simplify to `spread.toFixed(2)` (or `parseFloat(spread.toFixed(2)).toString()` without the intermediate `Number()` call) since `spread` is already guaranteed to be a number at that point.
  4. **L260–394:** Verify JSX nesting structure. The fragment/View closing pattern at L390–394 should be audited to ensure proper matching, particularly the relationship between `</>` and `</View>`.
  5. **L495, L648:** Consider using a theme token for `#121212` instead of hardcoding it, to maintain consistency with the theme system and simplify future theme changes.
  6. **General:** Add an error boundary around the live quote rendering path to prevent data anomalies from crashing the navigation stack in production.
  7. **L106:** Add a comment documenting the cascade priority rationale for future maintainers, specifically noting which market segments require the `close` fallback.


---
<!-- chunk:m12-c009 in=8213 out=8631 verified=true -->

## `src/features/quotes/QuoteInfoLaunchShell.tsx` (Lines 651–808 of 808)

- **Purpose:** This file segment defines the bottom half of a `StyleSheet.create()` call inside a `createQuoteInfoShellStyles()` factory function. It establishes visual styling for the "Quote Info" launch shell — a detail/summary view for individual trading instruments. It covers table rows (label/value pairs), a properties masthead with KPI grid, section titles, symbol display, and a square icon mark. The segment also pre-computes dark and light theme style sets at module load time and provides a `makeStyles()` lookup function for runtime theme resolution.

- **Why We Use It:** This pattern separates style definitions into a theme-aware factory so that dark/light (and any future custom theme) can be applied without duplicating every style declaration. Pre-computing `DARK_QUOTE_INFO_SHELL_STYLES` and `LIGHT_QUOTE_INFO_SHELL_STYLES` at module evaluation time avoids re-creating identical style objects on every render — a performance optimization important for the Quotes screen which can render many rows. The `makeStyles` function acts as a fast-path cache: identity checks (`T === GDark`, `T === GLight`) avoid unnecessary `StyleSheet.create()` calls for the two standard themes, while still supporting non-standard/custom color sets.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–661:** Defines the `row` style: a flexbox row with center vertical alignment, a hairline-width bottom border using `T.border`, `space-between` horizontal justification, a minimum height of 45px, and 14px horizontal padding. The comment on L652 explains these are "Table rows and their label/value texts."
  - **L663–668:** Defines `rowLabel` — the grey label text on the left side of each row. Uses `T.textSub` for color, `FONT_SIZE.md` for size, and `FONT_WEIGHT.medium` for weight. The comment on L663 says "Grey row label."
  - **L670–673:** Defines `rowLast` — overrides `borderBottomWidth` to 0 for the final row so no trailing border appears. The comment on L670 explains "The last row has no line below it."
  - **L675–681:** Defines `rowValue` — the bold right-aligned value text. Uses `T.text`, `FONT_SIZE.md`, `tabular-nums` font variant (equal-width digits for financial data alignment), and `FONT_WEIGHT.medium`. The comment on L675 notes "Bold row value with equal-width digits." The `fontVariant: ['tabular-nums']` is critical for financial data readability — digits align vertically.
  - **L683–690:** Defines `sectionCard` — a card container for table sections. Uses theme-aware background (`#1E1E1E` dark / `#FFFFFF` light), theme-aware border (`rgba(148,163,184,0.16)` dark / `#E3E8F0` light), 16px border radius, 1px border width, and `overflow: 'hidden'` to clip children to the rounded corners. The comment on L683 describes "Table card, its small upper-case title, and the space above it."
  - **L692–696:** Defines `propertiesMasthead` — padding for the "Institutional Properties" masthead area. Minimal horizontal padding (2px) and 14px bottom padding. The comment on L692 says it "matches SymbolPropertiesScreen."
  - **L697–703:** Defines `propertiesSymbol` — the hero-level symbol text in the properties masthead. Uses `T.text`, `FONT_SIZE.hero`, explicit `lineHeight: 29`, `FONT_WEIGHT.bold`, and tight `letterSpacing: -0.6` for a large prominent display.
  - **L704–708:** Defines `propertiesName` — the subtitle/name below the symbol. Uses `T.textSub`, `FONT_SIZE.md`, and `marginTop: 3` for spacing.
  - **L709–713:** Defines `propertiesDescriptor` — a muted secondary descriptor text. Uses `T.textMuted`, `FONT_SIZE.sm`, and `marginTop: 4`.
  - **L714–720:** Defines `propertiesCard` — a second card container for the KPI grid, identical styling to `sectionCard` (dark/light backgrounds, 16px radius, 1px border, overflow hidden). This appears to be a duplicate of `sectionCard` with a different name, likely used in the properties section context.
  - **L721–724:** Defines `propertiesKpiRow` — a flex row with `alignItems: 'stretch'` for KPI cells to align vertically.
  - **L725–728:** Defines `propertiesKpiRowBottom` — a bottom row variant with a hairline top border (theme-aware color) to separate the first and second rows of the KPI grid.
  - **L729–734:** Defines `propertiesKpiCell` — a flexible cell (`flex: 1`) with `minWidth: 0` (prevents overflow in flex layouts), 14px horizontal padding, and 12px vertical padding.
  - **L735–738:** Defines `propertiesKpiCellRight` — adds a hairline left border (theme-aware) to the right cell in a KPI row pair, creating a visual column separator.
  - **L739–745:** Defines `propertiesKpiLabel` — small uppercase label text for KPI cells. Uses `T.textMuted`, `FONT_SIZE.xs`, `FONT_WEIGHT.semibold`, `letterSpacing: 0.45`, and `textTransform: 'uppercase'`.
  - **L746–752:** Defines `propertiesKpiVal` — the value text for KPI cells. Uses `T.text`, `FONT_SIZE.xl`, `tabular-nums` (equal-width digits), `FONT_WEIGHT.semibold`, and `marginTop: 6`.
  - **L753–758:** Defines `propertiesSkeleton` — a skeleton/placeholder block for loading states. Uses theme-aware background (translucent white in dark mode, solid grey in light), 5px border radius, 16px height, and 8px top margin. This is the shimmer placeholder shown while data loads.
  - **L760–768:** Defines `sectionTitle` — small grey uppercase section header text. Uses `T.textSub`, `FONT_SIZE.micro`, `FONT_WEIGHT.medium`, wide `letterSpacing: 0.8`, `marginBottom: 7`, and `textTransform: 'uppercase'`. The comment on L760 describes it as "Small grey upper-case table title."
  - **L770–773:** Defines `sectionWrap` — a wrapper with 16px top margin for spacing above sections. The comment on L770 says "Space above the table."
  - **L775–781:** Defines `symbol` — the main symbol text in the header area. Uses `T.text`, `FONT_SIZE.title`, `FONT_WEIGHT.semibold`, and `letterSpacing: 0.3`. The comment on L775 describes "Symbol text and the square icon box."
  - **L783–793:** Defines `symbolMark` — a 40×40 square icon container. Uses theme-aware background (`rgba(59,130,246,0.14)` dark / `rgba(37,99,235,0.08)` light — blue tints), `T.border` border color, 10px border radius, 1px border width, center alignment via flexbox, and fixed 40×40 dimensions. The comment on L783 describes it as "Square icon box with a light blue tint."
  - **L794:** Closes the `StyleSheet.create()` call with `});`.
  - **L795:** Closes the `createQuoteInfoShellStyles` function with `}`.
  - **L797–799:** Pre-computes two module-level constants: `DARK_QUOTE_INFO_SHELL_STYLES` (built from `GDark` with `isDark=true`) and `LIGHT_QUOTE_INFO_SHELL_STYLES` (built from `GLight` with `isDark=false`). The comment on L797 explains these are "Ready-made style sets for the two standard themes, built once when the file loads."
  - **L801–807:** Defines `makeStyles(T, isDark)` — a theme lookup function. Uses reference equality (`T === GDark && isDark`) to return pre-computed `DARK_QUOTE_INFO_SHELL_STYLES`, or (`T === GLight && !isDark`) for `LIGHT_QUOTE_INFO_SHELL_STYLES`. Falls back to `createQuoteInfoShellStyles(T, isDark)` for non-standard themes. The comments on L801–802 explain this caching strategy.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a styling/presentation file.

- **Strengths:**
  - **L679, L749:** `fontVariant: ['tabular-nums']` ensures financial numbers align vertically — essential for trading UIs.
  - **L797–807:** Pre-computing and caching standard theme styles avoids repeated `StyleSheet.create()` calls — a meaningful performance optimization.
  - **L686–687, L715–716:** Consistent theme-aware color handling with explicit dark/light values.
  - **L731:** `minWidth: 0` on `propertiesKpiCell` prevents flex overflow in constrained layouts.
  - **L753–758:** Skeleton placeholder styling for loading states provides a polished loading experience.

- **Issues, Bugs & Risks:**
  - **L684–690 vs L714–720:** `sectionCard` and `propertiesCard` have identical style definitions. This is a maintainability concern — if one is updated, the other may be forgotten, leading to visual inconsistency. Consider extracting a shared `baseCard` style or using a factory.
  - **L804:** The reference equality check `T === GDark` relies on object identity. If the theme object is ever cloned, spread, or reconstructed (e.g., through theme context wrapping or HMR), the cache will miss and fall through to `createQuoteInfoShellStyles()` on every call, negating the performance benefit. This is a fragile assumption.
  - **L686:** Dark mode border color `rgba(148,163,184,0.16)` has very low opacity — may be invisible on some Android devices with OLED screens or poor color reproduction.

- **Recommended Changes & Improvements:**
  - Extract the duplicated card style (`sectionCard` / `propertiesCard`) into a shared base style to reduce duplication and maintenance burden.
  - Consider using a WeakMap cache keyed by theme reference instead of reference equality checks, to be more resilient to theme object wrapping.
  - Add a comment noting the intentional duplication of `sectionCard` and `propertiesCard` if they serve different layout contexts, or consolidate them.

---

## `src/features/quotes/quoteInitialLoading.ts` (Lines 1–53 of 53)

- **Purpose:** This file provides a pure utility function `shouldShowInitialQuotesSkeleton()` that determines whether the Quotes screen should display grey placeholder/skeleton rows while waiting for initial data. The logic distinguishes between the very first data load (show skeleton) and subsequent refreshes or reconnections (keep real data visible).

- **Why We Use It:** Without this logic, every background refresh or WebSocket reconnection would cause the entire quote list to flash back to placeholder skeletons, creating a jarring user experience. By only showing skeletons during the initial load, the app maintains visual stability. The function is called by the Quotes screen component. It encapsulates the decision logic in a pure, testable function rather than inlining it in a component.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File header comment block. Explains the purpose: deciding whether to show grey placeholder rows ("skeleton") during data loading. The rule stated is "show the skeleton only during the very first load, when there is nothing real to show yet." Later refreshes and live-feed reconnects keep showing real rows. Used by the Quotes screen.
  - **L15–28:** Defines the `QuoteInitialLoadingState` type as a `Readonly<>` type alias with five boolean fields:
    - `quoteCatalogActive` (L23): whether the catalog view is currently active.
    - `quoteWatchlistActive` (L24): whether the watchlist view is currently active.
    - `hasRenderableQuotes` (L25): whether at least one real quote row can be displayed.
    - `catalogIsLoading` (L26): whether the catalog's first request is still pending.
    - `watchlistIsLoading` (L27): whether the watchlist's first request is still pending.
    The comment block (L16–21) explains each field in plain language. The `Readonly<>` wrapper prevents accidental mutation.
  - **L30–36:** JSDoc comment for `shouldShowInitialQuotesSkeleton`. Critically notes that callers should pass TanStack Query's `isLoading` (not `isFetching`), and that local rows should be preserved so refreshes don't flash placeholders. This is an important integration contract note.
  - **L37–43:** Function signature — destructures all five boolean fields from the `QuoteInitialLoadingState` parameter and returns `boolean`. The function name clearly communicates its purpose.
  - **L44–47:** First branch: if the catalog is not active (`!quoteCatalogActive`) or real rows already exist (`hasRenderableQuotes`), return `false` immediately — no skeleton needed. This handles both the case where the user isn't viewing the catalog and the case where data is already available.
  - **L49–51:** Return the skeleton condition: `catalogIsLoading || (quoteWatchlistActive && watchlistIsLoading)`. The comment on L49–50 explains this shows the skeleton "while the catalog is loading for the first time, or while the watchlist (when used) is loading for the first time." The watchlist loading check is gated by `quoteWatchlistActive` to avoid showing a skeleton for an inactive watchlist.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure decision logic utility.

- **Strengths:**
  - **L22–28:** `Readonly<>` type wrapper enforces immutability at the type level.
  - **L31–35:** Excellent integration documentation explicitly warns callers about `isLoading` vs `isFetching` semantics with TanStack Query — prevents a common React Query misuse pattern.
  - **L37–52:** Pure function with no side effects — fully testable and deterministic.
  - **L44–47:** Early return pattern makes the logic clear: no skeleton if catalog is inactive or data already exists.

- **Issues, Bugs & Risks:**
  - **L45:** The condition `!quoteCatalogActive` causes the function to return `false` (no skeleton) even when the watchlist is active and loading. If a user navigates to the watchlist tab and the catalog is inactive but the watchlist is in its initial loading state, the skeleton would NOT be shown. This may be intentional (the function may only be called when the catalog is the active view), but the function name and parameter set suggest it should handle watchlist-only scenarios. The interaction between `quoteCatalogActive` and `quoteWatchlistActive` could be clearer.
  - **L51:** If `quoteCatalogActive` is true, `catalogIsLoading` is false, and `quoteWatchlistActive` is true with `watchlistIsLoading` is true, the function returns `true` — but only because `catalogIsLoading` is false and the watchlist condition is met. However, if the catalog has already loaded data (`hasRenderableQuotes` is true), L45 would have already returned `false`, so the watchlist loading state is never checked. This means if the user is viewing the catalog (which has data) AND the watchlist is loading, no skeleton is shown — which seems correct but should be verified against the intended UX.

- **Recommended Changes & Improvements:**
  - Add unit tests covering the edge case where `quoteCatalogActive` is false but `quoteWatchlistActive` is true and `watchlistIsLoading` is true — verify the skeleton behavior matches the intended UX.
  - Consider adding a JSDoc example showing typical call sites with TanStack Query to make the `isLoading` vs `isFetching` distinction more concrete.

---

## `src/features/quotes/quoteLiveProof.ts` (Lines 1–222 of 222)

- **Purpose:** This file implements a state machine that validates and tracks real-time price ticks ("live proof") to determine whether the Quotes screen header can display a "LIVE" indicator. It uses two proof levels: "sustained" (3+ good ticks over 3+ seconds, for authenticated users) and "accepted" (1+ good tick, for guest/demo users). Each tick produces a new immutable state object following a pure functional pattern.

- **Why We Use It:** In a trading application, showing "LIVE" to users without actual evidence is misleading and potentially dangerous — users may make trading decisions based on stale data. This module provides rigorous validation: checking tick source (websocket only), symbol membership, price validity (positive bid/ask, ask ≥ bid), timestamp freshness (no stale or future timestamps), and server-side quality flags. The immutable state pattern prevents accidental mutation and makes the proof state safe for React's state management.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** File header comment block. Explains the purpose: deciding when the Quotes screen header may claim prices are "LIVE." Documents two proof levels: "sustained" (3 ticks over 3 seconds) and "accepted" (1 tick). Notes the proof is a frozen read-only state object. Defines trading terms: bid = sell price, ask = buy price, tick = price update.
  - **L23–25:** Imports `QuoteTickEvent` type from the WebSocket normalizer and `normalizeQuoteSymbolKey` from the symbols domain module. These are external dependencies that provide tick type definitions and symbol normalization.
  - **L27–28:** `QUOTE_LIVE_PROOF_MIN_TICKS = 3` — exported constant for the minimum number of qualifying ticks. The comment explains "Sustained proof needs at least 3 good ticks..."
  - **L30–31:** `QUOTE_LIVE_PROOF_MIN_SPAN_MS = 3_000` — exported constant for the minimum time span (3 seconds) between first and last qualifying ticks. Uses numeric separator for readability.
  - **L33–35:** `QUOTE_LIVE_PROOF_MAX_FUTURE_SKEW_MS = 5_000` — private constant allowing server timestamps to be up to 5 seconds "in the future" compared to the phone clock. The comment on L33–34 explains clock skew tolerance.
  - **L37–49:** Defines `QuoteLiveProofState` as a `Readonly<>` type with four fields: `qualifyingTickCount` (capped at 3), `firstQualifyingTickAt` (0 = none), `lastQualifyingTickAt` (0 = none), and `sustained` (boolean). The JSDoc (L37–43) explains each field.
  - **L51–57:** Defines `QuoteLiveProofAdvanceResult` as a `Readonly<>` type containing `accepted` (boolean) and `state` (the new proof state). This is the return type of the advance function.
  - **L59–67:** `createQuoteLiveProofState()` factory function returns an empty/initial proof state wrapped in `Object.freeze()`. All counters are 0, `sustained` is false. The comment on L60 explains "Object.freeze makes the object read-only."
  - **L69–71:** `isFinitePositive()` — private utility checking if a value is a finite number greater than zero. Uses `typeof` guard, `Number.isFinite`, and `> 0`. This is used for validating bid, ask, feedTickAt, and receivedAt.
  - **L73–84:** `isRequestedSymbol()` — checks if a tick's symbol is in the set of symbols the screen is subscribed to. L79–81: Creates candidates from both `tick.rawSymbol` and `tick.symbol`, normalizes each via `normalizeQuoteSymbolKey`, and filters out empty strings. L83: Returns true if any candidate is in `requestedSymbols`. The comment on L73–74 explains it checks "Both the broker's exact name and the general name."
  - **L86–102:** `hasFreshServerTimestamp()` — validates timestamp freshness. L94: Computes `ageMs = receivedAt - feedTickAt`. L96–101: Returns true when `staleAfterMs` is finite and positive, `ageMs >= -QUOTE_LIVE_PROOF_MAX_FUTURE_SKEW_MS` (not too far in the future), and `ageMs <= staleAfterMs` (not too old). The comment on L86–87 explains the dual constraint.
  - **L104–114:** JSDoc for `advanceQuoteLiveProof` — the main state machine function. The second JSDoc block (L106–113) adds important context: the transport has already fenced by broker/account/credential owner, and this function adds additional gates for requested symbol, valid bid/ask pair, and real server timestamp. It explicitly notes that REST snapshot fallback ticks "cannot claim a live feed in the Quotes header."
  - **L115–143:** `advanceQuoteLiveProof()` function body — validates a single tick against all criteria. L126–141: A large condition block checks: transport is 'websocket' (L128), symbol is requested (L129), bid is finite positive (L131), ask is finite positive (L132), ask ≥ bid (L133), feedTickAt is valid (L135), receivedAt is valid (L136), server timestamp is fresh (L137), tick is not stale (L139), and tick is not degraded (L140). L142: Returns `Object.freeze({ accepted: false, state: previous })` — the previous state is preserved unchanged on rejection.
  - **L145–152:** Gap detection logic. L147–152: If there was a previous qualifying tick (`previous.lastQualifyingTickAt > 0`) and either the current `receivedAt` went backwards (phone clock jump) or the gap exceeds `staleAfterMs`, a reset is needed. This handles network disconnections, clock jumps, and data gaps.
  - **L154–155:** `base` selection: uses the empty state after a gap reset, otherwise continues from `previous`. The comment on L154 explains "an empty one after a gap, otherwise the previous one."
  - **L157–161:** `firstQualifyingTickAt` — uses the base's existing first tick time, or defaults to `tick.receivedAt` if this is the first qualifying tick in the run.
  - **L163–167:** `qualifyingTickCount` — capped at `QUOTE_LIVE_PROOF_MIN_TICKS` (3) via `Math.min`. This prevents unnecessary growth and is explicitly noted: "never above 3."
  - **L169–176:** `sustained` calculation: remains true if already sustained (sticky), or becomes true when count ≥ 3 AND span ≥ 3 seconds. The comment on L169–170 explains "Sustained stays true once reached (until a gap resets it)."
  - **L178–188:** Returns the accepted result with a deeply frozen state. L180: `Object.freeze` on the result wrapper. L182: `Object.freeze` on the inner state object. This creates a deeply immutable result. The comment on L178–179 explains the return semantics.
  - **L191–203:** `hasFreshSustainedQuoteLiveProof()` — checks sustained proof freshness for logged-in users. L200: Requires `state.sustained` to be true. L201: Requires `now` to be finite. L202: Requires `now >= state.lastQualifyingTickAt` (no future check needed). L203: Requires the latest tick to be within `staleAfterMs`. The JSDoc (L191–194) explains this is for "logged-in users."
  - **L205–221:** `hasFreshAcceptedQuoteLiveProof()` — checks accepted proof freshness for guest/demo users. L218: Requires `state.qualifyingTickCount > 0` (at least one accepted tick). L219–221: Same freshness check as the sustained version but without requiring `sustained`. The JSDoc (L207–212) explains "One fresh accepted WebSocket tick is sufficient to show anonymous users that prices are live."

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Imports `QuoteTickEvent` from `../../api/ws/quoteTickNormalizer` — WebSocket tick events.
  - Uses `tick.transport` field (must equal `'websocket'`) — filters out REST/non-websocket ticks.
  - Uses `tick.rawSymbol`, `tick.symbol` — symbol identification fields.
  - Uses `tick.bid`, `tick.ask` — price fields (must be positive, ask ≥ bid).
  - Uses `tick.feedTickAt`, `tick.receivedAt` — timestamp fields.
  - Uses `tick.stale`, `tick.degraded` — server quality flags.
  - No direct REST endpoint URLs in this slice.

- **Strengths:**
  - **L62–67, L142, L180–188:** Consistent use of `Object.freeze()` on all state objects ensures immutability — critical for React state management and preventing accidental mutation.
  - **L115–188:** Pure functional design: no side effects, deterministic, fully testable. Each tick produces a new state without mutating the previous one.
  - **L126–141:** Comprehensive validation: checks transport type, symbol membership, price validity, timestamp freshness, and server quality flags — defense in depth for a trading application.
  - **L145–152:** Gap detection handles clock jumps and network disconnections gracefully, resetting the proof state.
  - **L163–167:** Capping `qualifyingTickCount` at 3 prevents unbounded growth.
  - **L191–221:** Two-tier proof system appropriately differentiates between authenticated and guest users.

- **Issues, Bugs & Risks:**
  - **L79–81:** `normalizeQuoteSymbolKey(String(symbol ?? ''))` — if `symbol` is `null`/`undefined`, `String(null)` yields `"null"` and `String(undefined)` yields `"undefined"`. The `filter(Boolean)` on L81 would NOT filter out the string `"null"` or `"undefined"` (they are truthy strings). This could cause a false match if `requestedSymbols` contains these strings. However, this is unlikely in practice.
  - **L94:** `ageMs = receivedAt - feedTickAt` — the computation assumes `receivedAt` and `feedTickAt` are in the same timezone reference frame. If `feedTickAt` is from the server's local time rather than Unix epoch, the comparison would be incorrect. The code relies on `isFinitePositive` checks (L97–98, L135–136) to catch obvious errors but cannot detect timezone mismatches.
  - **L133:** `tick.ask < tick.bid` — rejects ticks where ask is below bid. In normal markets this is correct, but during flash events or market orders, bid-ask inversions can occur. This validation may reject legitimate market data during volatile periods, though this is likely intentional for safety.
  - **L148–152:** The gap detection uses `staleAfterMs` as both the validation threshold and the gap reset threshold. If `staleAfterMs` is set very high (e.g., 30 seconds), a 25-second gap would be treated as "no gap" and the proof would continue accumulating, potentially showing "LIVE" with stale data during reconnection periods.

- **Recommended Changes & Improvements:**
  - Add a runtime guard in `isRequestedSymbol` to explicitly filter out the strings `"null"` and `"undefined"` before checking `requestedSymbols.has()`.
  - Add a unit test for the edge case where `feedTickAt` is exactly equal to `receivedAt` (zero age) to verify the boundary conditions.
  - Consider exporting `QUOTE_LIVE_PROOF_MAX_FUTURE_SKEW_MS` for documentation/testing purposes, or at least reference it in the JSDoc for `hasFreshServerTimestamp`.
  - Add a test for the sustained proof reset behavior: verify that a gap > `staleAfterMs` correctly resets `sustained` to false.

---

## `src/features/quotes/quoteRowActivity.ts` (Lines 1–117 of 117)

- **Purpose:** This file manages which rows in the Quotes list receive live price updates. It implements a visibility-aware system where only visible rows (plus the first 8 rows as a baseline) receive real-time price updates, while off-screen rows stop redrawing. It also provides a per-symbol subscription store (`QuoteRowVisibilityStore`) that notifies only the rows whose visibility actually changed, avoiding full-list re-renders during scroll.

- **Why We Use It:** In a trading app with real-time price updates, a FlatList with many rows can become a performance bottleneck if every row re-renders on every tick. By tracking which rows are visible and only updating those, the app maintains smooth scrolling and tap responsiveness. The `QUOTE_INITIAL_LIVE_ROW_COUNT = 8` constant ensures the first screenful is always live even before `FlatList` delivers its first `onViewableItemsChanged` event. The store pattern (`createQuoteRowVisibilityStore`) avoids React state overhead by using an external store with per-symbol listeners.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–11:** File header comment block. Explains the purpose: deciding which rows get live price updates. Only visible rows (plus first few) are "live." Rows scrolled out of view stop redrawing. When they come back into view they read the newest stored price. Used by the Quotes screen with "which rows are visible" events.
  - **L13–18:** `QUOTE_INITIAL_LIVE_ROW_COUNT = 8` — exported constant. The comment on L13–14 explains "The first 8 rows are always live, because the list has not yet reported which rows are visible when it first appears." The additional comment on L15–17 elaborates: "Keep the first screenful live before FlatList delivers its first viewability event."
  - **L20–31:** `isQuoteRowLive()` function — returns true when a row should receive live updates. L29: `feedActive` must be true (the live feed must be on). L30: The row is live if its `index < QUOTE_INITIAL_LIVE_ROW_COUNT` (within first 8) OR it's in `visibleSymbols`. The JSDoc on L20–23 explains the logic clearly.
  - **L33–52:** `reconcileVisibleQuoteSymbols()` function — builds a new `Set` from the input array and checks if it differs from the previous set. L43: Creates `next = new Set(symbols)`. L46: If `previous.size === next.size` AND every element in `next` exists in `previous`, returns the old set object (identity check optimization). L51: Otherwise returns the new set. This prevents unnecessary React re-renders when the visible set hasn't actually changed. The JSDoc on L33–37 explains this pattern.
  - **L54–63:** Type definition for `QuoteRowVisibilityStore` — an external visibility store with three methods: `getVisibleSymbols()`, `setVisibleSymbols()`, and `subscribeSymbol()`. The JSDoc on L54–58 explains this is a "Lightweight external visibility store so FlatList's `onViewableItemsChanged` updates only the individual rows whose visibility actually flipped."
  - **L65:** `createQuoteRowVisibilityStore()` factory function — creates a new visibility store instance using closures.
  - **L66:** `visibleSymbols` initialized as `new Set()` — starts empty.
  - **L67:** `listenersBySymbol` — a `Map<string, Set<() => void>>` mapping symbol strings to sets of listener callbacks. This enables per-symbol subscriptions.
  - **L69–73:** `notifySymbol()` helper — retrieves listeners for a symbol from `listenersBySymbol` and calls each one. L71: Returns early if no listeners exist for the symbol. L72: Iterates over all listeners for the symbol.
  - **L75–76:** Returns the store object with `getVisibleSymbols` — a getter returning the current `visibleSymbols`.
  - **L77–96:** `setVisibleSymbols()` method — updates visible symbols and notifies only changed rows. L78: Captures the previous set. L79: Calls `reconcileVisibleQuoteSymbols` to compute the new set. L80–82: If the sets are identical (same object reference), returns early — no notifications. L84: Updates `visibleSymbols` to the new set. L86–91: Iterates over the previous set's symbols and notifies those that are NOT in the new set (visibility removed). L92–96: Iterates over the new set's symbols and notifies those NOT in the previous set (visibility added). This diff-based notification pattern ensures only rows that actually changed visibility are notified.
  - **L98–113:** `subscribeSymbol()` method — adds a listener for a specific symbol and returns an unsubscribe function. L99–103: Gets or creates the listener set for the symbol. L104: Adds the listener. L106–113: Returns an unsubscribe cleanup function that removes the listener from the set, and deletes the symbol entry entirely if the set becomes empty (L110–112). This prevents memory leaks from stale listener entries.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side visibility management utility.

- **Strengths:**
  - **L18:** `QUOTE_INITIAL_LIVE_ROW_COUNT = 8` provides a sensible default that covers the typical first screenful on most mobile devices.
  - **L46:** The `reconcileVisibleQuoteSymbols` set-equality check is a critical optimization — returning the same object reference when the content hasn't changed prevents unnecessary React re-renders.
  - **L86–96:** The diff-based notification pattern (checking membership in both previous and new sets) is more precise than notifying all symbols, reducing unnecessary work.
  - **L98–113:** Per-symbol subscription pattern with proper cleanup — the unsubscribe function handles the case where the listener set becomes empty by deleting the map entry, preventing memory leaks.
  - **L54–58:** Excellent documentation explaining the motivation: avoiding full-screen re-renders mid-scroll.
  - **L29–30:** The `isQuoteRowLive` function is concise and clear: `feedActive && (index < 8 || visibleSymbols.has(symbol))`.

- **Issues, Bugs & Risks:**
  - **L66:** `visibleSymbols` is a mutable closure variable. If `setVisibleSymbols` is called from multiple places concurrently (e.g., during rapid scroll events), there could be a race condition where the `previous` capture on L78 is stale. However, in React's single-threaded model, this is unlikely unless called from async contexts.
  - **L99–103:** The `subscribeSymbol` function does not check for duplicate listeners. If the same listener function is added twice (e.g., due to a React component re-mounting without proper cleanup), it will be stored once in the `Set` (Sets deduplicate by reference). This is actually correct behavior for `Set`, but if different closures with the same logical purpose are added, they will accumulate.
  - **L106–113:** The unsubscribe function captures `listenersBySymbol` by closure. If the store is garbage collected but the unsubscribe function is still referenced elsewhere, the closure keeps `listenersBySymbol` alive. This is a minor concern but could cause memory leaks in long-running sessions with many symbols.
  - **L46:** `[...next].every(...)` spreads the entire Set into an array just to check membership in `previous`. For large visible sets, this creates unnecessary array allocations. A more efficient approach would iterate using `for...of` without spreading, though in practice the visible set is small (typically < 50 symbols).

- **Recommended Changes & Improvements:**
  - Add a comment noting that `subscribeSymbol` relies on `Set`'s reference-equality deduplication, and document that callers should use stable listener references (e.g., `useCallback` in React) to avoid duplicate subscriptions.
  - Consider replacing `[...next].every(...)` with a `for...of` loop to avoid array allocation: `let changed = false; for (const s of next) { if (!previous.has(s)) { changed = true; break; } }` — though this is a minor optimization.
  - Add unit tests for the `reconcileVisibleQuoteSymbols` function to verify that identical sets return the same reference (the key optimization for preventing unnecessary re-renders).
  - Consider adding a `destroy()` method to the store that clears all listeners and the visible symbols set, to ensure clean teardown when the Quotes screen unmounts.


---
<!-- chunk:m12-c010 in=6861 out=6149 verified=true -->

## `src/features/quotes/quoteRowFreshness.ts` (Lines 1–210 of 210)

- **Purpose:** This file implements the freshness-status logic for individual rows in the Quotes list UI. It determines whether a quote row is "live" (fresh, tradeable), "stale" (too old, should display a STALE warning label), or "delayed" (not old but not tradeable for other reasons, showing a DELAYED label). It also computes the remaining time until a currently-fresh row should visually transition to stale, enabling proactive timer-based repaints without waiting for a new tick.

- **Why We Use It:** In a real-time trading terminal, displaying stale prices without visual warnings is dangerous — users could execute orders at incorrect prices. This module centralizes the decision logic so the UI can unambiguously label each row, prevent unsafe trades, and schedule self-expiring visual updates. It is consumed by the Quotes screen rendering layer and likely by any component that displays instrument prices. By delegating tradeability to the shared `resolveQuoteActionAvailability` and using a configurable `MARKET_QUOTE_STALE_AFTER_MS`, it avoids duplicating policy logic.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L18:** File header block comment. Describes the file's role: deciding row status as "live", "stale", or "delayed". Explains trading vocabulary (bid, ask, tick, feed health). Documents the consumer (the Quotes screen). This serves as a human-readable contract for the module.
  - **L20–L28:** Import block. `normalizeQuoteTickTimestampToMs` normalizes varying timestamp units (seconds, milliseconds, microseconds) into epoch milliseconds. `resolveQuoteActionAvailability` and `ExecutableQuoteInput` provide the shared tradeability check from the market integrity module. `MARKET_QUOTE_STALE_AFTER_MS` is the configurable threshold (15 seconds per comments) after which a quote is considered stale. `FeedHealthReasonCategory` is the type for feed-level health categorization.
  - **L30–L32:** `QUOTE_CLOCK_SKEW_TOLERANCE_MS = 5_000` — allows up to 5 seconds of clock skew between the phone and the broker server. This prevents falsely marking WebSocket quotes as STALE when the phone's clock runs slightly behind the broker's. The comment references alignment with `quoteIntegrity.ts`.
  - **L34–L45:** Type definitions. `QuoteRowFreshnessStatus` is a union of `'live' | 'stale' | 'delayed'`. `QuoteRowFreshnessModel` is a `Readonly` object with `status`, an optional `label` (`'STALE' | 'DELAYED' | null`), and an `executable` boolean. The `Readonly` wrapper and `Object.freeze` usage later ensure immutability.
  - **L47–L54:** `QuoteRowFeedHealth` type. A `Readonly` object with `actionsAllowed` (boolean) and optional `reasonCategory` (a `FeedHealthReasonCategory`). This encapsulates what the feed health subsystem reports to each row.
  - **L56–L61:** `STALE_FEED_REASONS` is a `Set` containing `'local_tick_stale'` and `'server_status_stale'`. These are the feed health reasons that map directly to the "STALE" visual label. Using a `Set` provides O(1) lookup.
  - **L63–L67:** `positiveFiniteNumber` helper. Accepts `unknown`, coerces to number, returns the value only if it is finite and strictly positive; otherwise returns `null`. This safely parses potentially malformed age fields from server responses.
  - **L69–L73:** `toNormalizedTimestampMs` helper. Delegates to `normalizeQuoteTickTimestampToMs` for unit normalization, then returns `null` if the result is null or non-positive. Wraps the external normalizer with an additional safety guard.
  - **L75–L80:** `isTimestampFresh`. Returns `true` when `timestampMs` is within the window `[-QUOTE_CLOCK_SKEW_TOLERANCE_MS, MARKET_QUOTE_STALE_AFTER_MS]` relative to `now`. The lower bound allows minor future timestamps from clock skew; the upper bound is the staleness threshold. Returns `false` immediately for `null` input.
  - **L83–L117:** `quoteHasExpiredTimestamp`. The core staleness evaluation function:
    - **L84–L88:** If `quote` is null/undefined, returns `false` — a missing quote is not "expired", just absent.
    - **L90–L91:** An explicit `quote.stale === true` flag from the server always overrides, returning `true`.
    - **L93–L98:** Normalizes `lastReceivedAt` (falling back to `lastTickAt`) and `feedTickAt` via `toNormalizedTimestampMs`. Computes `receiptFresh` and `sourceFresh` using `isTimestampFresh`.
    - **L100–L106:** For WebSocket transport, staleness is only true when BOTH receipt and source timestamps are NOT fresh. The comment explains this prevents false STALE labels when only one clock source lags.
    - **L108–L109:** For non-WebSocket (REST) quotes, parses `ageMs` and `ageSec` as positive finite numbers with fallback to 0.
    - **L111–L116:** Returns `true` if any of: receivedAt exists and is stale, feedTickAt exists and is stale, reportedAgeMs exceeds threshold, or reportedAgeSec×1000 exceeds threshold. This is a comprehensive multi-signal check for REST snapshots.
  - **L119–L157:** `resolveQuoteRowFreshness` — the main exported function:
    - **L122–L126:** Takes `quote`, `feedHealth`, and optional `now` (defaults to `Date.now()`). Returns `QuoteRowFreshnessModel`.
    - **L128:** Calls `resolveQuoteActionAvailability(quote, now)` — the shared tradeability gate.
    - **L131–L133:** Computes `feedExplicitlyStale` by checking if `feedHealth.reasonCategory` is in the `STALE_FEED_REASONS` set.
    - **L137:** `executable` is true only when all three conditions hold: availability.allowed, feedHealth.actionsAllowed, and NOT feedExplicitlyStale. This triple-gate prevents trading on stale data.
    - **L140–L141:** If executable, returns a frozen `{ status: 'live', label: null, executable: true }` — the happy path with no visual warning.
    - **L144–L149:** For non-tradable rows, computes the `stale` boolean as true if any of: `quoteHasExpiredTimestamp`, availability reason is `'stale_quote'`, or feed is explicitly stale. Otherwise it is "delayed" (e.g., REST-only data that isn't technically old).
    - **L152–L156:** Returns frozen result with status, label text, and `executable: false`.
  - **L159–L209:** `getQuoteRowFreshnessRefreshDelayMs` — computes the one-shot timer delay for proactive row repaint:
    - **L163–L166:** Takes `quote` and optional `now`, returns `number | null`.
    - **L167–L168:** Returns `null` if no quote or quote is already marked stale — no timer needed for already-expired rows.
    - **L170–L172:** Normalizes `receivedAt`. Returns `null` if missing or if clock skew is too extreme (`now - receivedAt < -5s`).
    - **L174–L175:** `elapsedSinceReceipt` clamped at 0 via `Math.max(0, now - receivedAt)` to handle negative clock offsets.
    - **L177–L185:** For WebSocket transport: returns `null` if elapsed exceeds threshold (already stale), otherwise returns `MARKET_QUOTE_STALE_AFTER_MS - elapsedSinceReceipt + 1` (at least 1ms). The `+1` ensures the timer fires just after the boundary, not exactly on it.
    - **L187–L200:** For REST/other transport: normalizes `feedTickAt`, parses `ageMs` and `ageSec`, then computes `effectiveAgeMs` as the maximum of all age signals — this conservative max ensures the row goes stale as soon as ANY signal indicates staleness.
    - **L202–L205:** Returns `null` if effective age exceeds threshold or is not finite — already stale, no timer needed.
    - **L207–L208:** Returns `Math.max(1, MARKET_QUOTE_STALE_AFTER_MS - effectiveAgeMs + 1)` — the delay until the row should repaint as stale.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. This module consumes data from `ExecutableQuoteInput` (which has fields `stale`, `lastReceivedAt`, `lastTickAt`, `feedTickAt`, `ageMs`, `ageSec`, `transport`) and `QuoteRowFeedHealth`, which are populated elsewhere by WebSocket/REST layers.

- **Strengths:**
  - L32: Clock skew tolerance prevents false-positive STALE labels in real-world mobile scenarios where device clocks drift.
  - L58–L61: Using a `Set` for `STALE_FEED_REASONS` provides clean, O(1) categorization.
  - L64–L67: `positiveFiniteNumber` safely handles `unknown` types from potentially malformed server responses.
  - L76–L80: Bidirectional window check (`>= -tolerance && <= threshold`) is mathematically sound.
  - L104–L106: WebSocket-specific logic correctly requires BOTH timestamps to be stale before flagging, reducing false STALE during live streaming.
  - L141, L152: `Object.freeze` on all return values prevents accidental mutation by downstream consumers.
  - L125: Default `now = Date.now()` enables easy testing with injected timestamps.
  - L195–L200: Using `Math.max` of multiple age signals for REST quotes is a conservative approach that errs on the side of marking stale rather than showing potentially outdated prices.

- **Issues, Bugs & Risks:**
  - **L97–L98 / L104–L105:** The comment on L103 mentions `ageMs`/`feedTickAt` lag for WebSocket, but the WebSocket branch (L104–L106) doesn't actually use `ageMs` or `ageSec` at all. If a WebSocket quote has only `ageMs` metadata and no `lastReceivedAt` or `feedTickAt`, neither `receiptFresh` nor `sourceFresh` would be computed from the age fields — this is a minor inconsistency but unlikely in practice since WebSocket quotes should carry `lastReceivedAt`.
  - **L108–L109:** `positiveFiniteNumber(quote.ageMs) ?? 0` — if `ageMs` is negative (e.g., server bug), it silently becomes 0. This could mask server-side data errors rather than surfacing them. Consider logging or validation.
  - **L131–L133:** `Boolean(feedHealth.reasonCategory && STALE_FEED_REASONS.has(...))` — if `feedHealth.reasonCategory` is `undefined`, the `&&` short-circuits correctly. However, if a new stale-related reason category is added to `FeedHealthReasonCategory` but not to `STALE_FEED_REASONS`, this code will silently miss it. This is a maintenance risk.
  - **L172:** `now - receivedAt < -QUOTE_CLOCK_SKEW_TOLERANCE_MS` — this returns `null` (no timer) when the timestamp is far in the future. However, the caller might interpret `null` as "no timer needed because already stale" vs "data is unreliable". Consider distinguishing these cases.
  - **L184:** `Math.max(1, MARKET_QUOTE_STALE_AFTER_MS - elapsedSinceReceipt + 1)` — the `+1` is a clever way to ensure the timer fires just past the threshold, but `elapsedSinceReceipt` was computed at function entry time. If there's any async gap between computing this delay and scheduling the timer, the actual firing could be 1ms+ late. This is minor but worth noting for precision-sensitive UIs.
  - **L196–L197:** `feedTickAt && now >= feedTickAt ? now - feedTickAt : 0` — if `feedTickAt` is truthy but `now < feedTickAt` (clock is behind server), this contributes 0. This means a future-dated `feedTickAt` doesn't suppress the timer, which is correct behavior but the conditional logic is subtle and could benefit from an explicit comment about the future-clock case.

- **Recommended Changes & Improvements:**
  - Add a runtime assertion or dev-mode warning when `positiveFiniteNumber` rejects a non-null, non-zero value (e.g., negative `ageMs`), to catch server-side data issues early.
  - Consider exporting `STALE_FEED_REASONS` or adding a test that enumerates all `FeedHealthReasonCategory` values and verifies each is accounted for in the staleness logic.
  - Add unit tests covering edge cases: `receivedAt` exactly at threshold boundary, `feedTickAt` in the future, missing `transport` field, and `ageMs` being a string-encoded negative number.
  - Document the assumption that WebSocket quotes always carry `lastReceivedAt` or `lastTickAt` — if this invariant is violated upstream, the freshness check degrades silently.

---

## `src/features/quotes/quotesAddSymbolHostController.ts` (Lines 1–207 of 207)

- **Purpose:** This file implements a "host controller" pattern for the "Add Symbol" screen (opened via a "+" button on the Quotes screen). Instead of creating/destroying a new navigation route, the Add Symbol screen is pre-mounted but hidden as an overlay layer. The controller manages show/hide visibility state, supports revision-based stale-request rejection, and provides subscription/notification mechanisms for React components and native visual layers.

- **Why We Use It:** On mobile, especially Android, programmatically presenting a modal or new screen causes the underlying list to redraw, which is expensive and visually jarring. By pre-mounting the Add Symbol screen as a hidden layer and toggling its visibility synchronously on touch-down, the app achieves sub-frame response times without triggering FlatList re-renders. The revision counter prevents race conditions where an old "hide" callback fires after a new "show" has already occurred. The global singleton pattern with version checking enables safe hot-reload during development.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L22:** File header comment block. Explains the pre-mount pattern: the Add Symbol screen is drawn ahead of time and hidden. Documents the revision-based state management, the "visual applier" concept for synchronous native updates, and the global singleton with hot-reload reuse.
  - **L24–L30:** JSDoc for the module. Describes it as a "retained host controller" that reveals a pre-mounted full-screen layer "synchronously in the touch-down turn" without allocating a native Android Modal window.
  - **L32–L38:** `QuotesAddSymbolHostSnapshot` type. A `Readonly` object with `revision: number` (monotonically increasing counter) and `visible: boolean`. The revision enables stale-request rejection.
  - **L40–L43:** `QuotesAddSymbolHostVisualApplier` type. A function `(visible: boolean) => void` that instantly shows or hides the pre-drawn native layer. This is the bridge between the JS controller and the native view system.
  - **L45–L48:** `QuotesAddSymbolHostCloseListener` type. A callback `() => void` invoked after the Add Symbol screen closes, used for cleanup or side effects.
  - **L50–L63:** `QuotesAddSymbolHostController` type. A `Readonly` interface defining the full public API: `getSnapshot()`, `hide(revision?)`, `isVisible()`, `onClosed(listener)`, `registerVisualApplier(applier)`, `show()`, and `subscribe(listener)`. Each subscription method returns an unsubscribe function.
  - **L65–L69:** `CLOSED` constant. `Object.freeze({ revision: 0, visible: false })` — the initial state snapshot. Frozen to prevent mutation.
  - **L71–L73:** `QUOTES_ADD_SYMBOL_HOST_CONTROLLER_VERSION = 1` — a version number for the controller's API contract. Used during hot-reload to determine if an existing global controller is compatible.
  - **L75–L78:** Factory function `createQuotesAddSymbolHostController()` — creates a new controller instance with its own state and listener sets.
  - **L79–L81:** `listeners` (a `Set<() => void>`) tracks change subscribers. `closeListeners` (a `Set<QuotesAddSymbolHostCloseListener>`) tracks close-event subscribers. Sets are used instead of arrays for O(1) add/delete and automatic deduplication.
  - **L83–L84:** `visualApplier: QuotesAddSymbolHostVisualApplier | null = null` — the native view bridge function, initially null until the screen registers one.
  - **L86–L87:** `snapshot: QuotesAddSymbolHostSnapshot = CLOSED` — mutable internal state, initialized to the frozen closed snapshot.
  - **L89–L93:** `publish` function. Sets `snapshot` to `next` and iterates all `listeners`, calling each. This is the notification mechanism — note it does NOT guard against re-entrant modification of the `listeners` set during iteration (see Issues below).
  - **L95:** `return Object.freeze({...})` — the controller object itself is frozen, preventing addition/removal of methods after creation.
  - **L96–L97:** `getSnapshot: () => snapshot` — returns the current immutable snapshot.
  - **L99–L123:** `hide: (revision?: number) => { ... }`:
    - **L103–L105:** If `revision` is provided and doesn't match `snapshot.revision`, returns `false` — this is the stale-request rejection. If the screen was re-opened between the old `show()` call and this `hide()` call, the old hide is discarded.
    - **L108–L111:** If already hidden, calls `visualApplier?.(false)` to ensure native layer is hidden, but returns `false` since nothing actually closed. This is a defensive no-op that still syncs the native state.
    - **L113–L118:** Hides: calls `visualApplier?.(false)` for immediate native effect, then `publish` with incremented revision and `visible: false`.
    - **L120:** Fires all `closeListeners` — these are separate from general `subscribe` listeners and specifically handle the "screen closed" event.
    - **L122:** Returns `true` indicating a real close occurred.
  - **L125–L126:** `isVisible: () => snapshot.visible` — simple accessor for current visibility.
  - **L128–L132:** `onClosed: (listener) => { ... }` — adds to `closeListeners`, returns cleanup function that deletes the listener from the set.
  - **L134–L144:** `registerVisualApplier: (applier) => { ... }`:
    - **L137:** Sets `visualApplier` to the new applier.
    - **L138:** Immediately calls `applier(snapshot.visible)` to sync the native layer with current state — handles the case where the screen registers its applier after the controller was already shown.
    - **L140–L144:** Returns cleanup function that only nulls `visualApplier` if it still matches the registered applier (identity check prevents a stale applier's cleanup from clearing a newer one).
  - **L147–L158:** `show: () => { ... }`:
    - **L150:** Increments revision: `snapshot.revision + 1`.
    - **L151:** Calls `visualApplier?.(true)` for synchronous native layer show.
    - **L152–L155:** Publishes new snapshot with incremented revision and `visible: true`.
    - **L157:** Returns the new revision number so the caller can pass it to `hide()` later for stale-request rejection.
  - **L160–L164:** `subscribe: (listener) => { ... }` — adds to `listeners` set, returns cleanup function. Standard pub/sub pattern.
  - **L166:** Closes the returned frozen object.
  - **L168–L172:** Type augmentation: `QuotesAddSymbolHostControllerGlobal` extends `typeof globalThis` with two optional fields: `__rtx5QuotesAddSymbolHostController` and `__rtx5QuotesAddSymbolHostControllerVersion`. Uses `typeof globalThis &` intersection to avoid declaring ambient module augmentation.
  - **L174–L176:** Casts `globalThis` to the augmented type, reads existing controller from `__rtx5QuotesAddSymbolHostController`.
  - **L178–L187:** Singleton resolution:
    - **L182–L186:** Uses `existing` (truthy check), version match, and `typeof existing.show === 'function'` (duck-typing validation) as a three-part guard. If all pass, reuses the existing controller; otherwise creates a new one. The duck-type check on `.show` guards against corrupted or partially-initialized global state.
  - **L189–L191:** Stores the controller and version on the global object for future hot-reload reuse.
  - **L193–L198:** `showQuotesAddSymbolHost()` — convenience wrapper that calls `quotesAddSymbolHostController.show()` and returns the revision.
  - **L200–L206:** `hideQuotesAddSymbolHost(revision?)` — convenience wrapper that calls `quotesAddSymbolHostController.hide(revision)`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side state management with no network interaction.

- **Strengths:**
  - L66–L69: `Object.freeze` on the initial `CLOSED` snapshot prevents accidental mutation of the shared constant.
  - L80–L81: Using `Set` for listeners ensures no duplicate registrations and provides clean removal semantics.
  - L103–L105: Revision-based stale-request rejection is a well-known pattern (similar to React's reconciliation keys) that prevents race conditions in async UI flows.
  - L108–L111: The defensive no-op path for "already hidden" still calls `visualApplier?.(false)` to ensure native state consistency — handles edge cases where the JS and native states might diverge.
  - L138: Calling `applier(snapshot.visible)` immediately on registration handles the timing gap between controller creation and screen mounting.
  - L140–L144: Identity-check cleanup (`visualApplier === applier`) prevents a stale cleanup from removing a newer registration.
  - L182–L186: Three-part guard (existence, version match, duck-type) for global singleton reuse is robust against partial corruption from hot-reload cycles.
  - L73: Versioned controller allows safe evolution — incrementing the version forces recreation on incompatible changes.

- **Issues, Bugs & Risks:**
  - **L92:** `listeners.forEach((listener) => listener())` — if any listener calls `subscribe()` or modifies the `listeners` set during iteration (e.g., a listener that unsubscribes itself), the behavior depends on JavaScript's `Set.forEach` semantics. `Set.forEach` iterates a snapshot in practice, but the spec says it iterates elements added during iteration. This could cause unexpected re-entrant behavior. Consider iterating over a copied array: `[...listeners].forEach(...)`.
  - **L120:** Same re-entrancy concern for `closeListeners.forEach((listener) => listener())`. A close listener that triggers another hide/show cycle could cause unexpected state.
  - **L175:** `const controllerGlobal = globalThis as QuotesAddSymbolHostControllerGlobal` — using `globalThis` is a development-only pattern (hot-reload singleton). In production, this pollutes the global namespace. Consider wrapping this in a `__DEV__` guard or using a module-level variable instead, which would survive hot-reload via Metro's module caching without explicit global storage.
  - **L182–L187:** The duck-typing check `typeof existing.show === 'function'` is good, but doesn't validate all required methods (`hide`, `getSnapshot`, `subscribe`, etc.). A partially-corrupted controller could pass this check but fail at runtime. Consider checking all critical methods.
  - **L150:** `snapshot.revision + 1` — if `snapshot` is somehow `CLOSED` (revision 0) and `show()` is called multiple times without `hide()`, the revision increments correctly. However, there's no guard against calling `show()` when already visible, which would increment the revision unnecessarily and potentially confuse callers holding stale revision references.
  - **L100:** `hide: (revision?: number)` — when `revision` is `undefined`, the revision check is skipped entirely (L103). This means any caller can hide without a revision, bypassing the stale-request protection. The API allows this for convenience but it weakens the guarantee.
  - **Global singleton pattern (L174–L191):** In a multi-instance testing scenario (e.g., Jest with module isolation), the global pollution could leak state between tests. The version check helps but doesn't fully isolate test runs.

- **Recommended Changes & Improvements:**
  - Replace `listeners.forEach(...)` and `closeListeners.forEach(...)` with spread-copy iteration (`[...listeners].forEach(...)`) to prevent re-entrancy bugs.
  - Add a guard in `show()` to handle the case where the screen is already visible — either return the current revision without incrementing, or increment but document the behavior explicitly.
  - Consider adding a `destroy()` method for cleanup in testing scenarios, which clears all listeners and nullifies the visual applier.
  - Wrap the global singleton pattern in `if (__DEV__)` or use a module-scoped variable with a comment explaining why it persists across hot-reload (Metro's module registry behavior).
  - Add JSDoc to `hide(revision?)` explicitly documenting the behavior when `revision` is omitted (unconditional hide, bypasses stale-request protection).
  - Consider adding a maximum revision overflow guard, though in practice a 32-bit integer would take ~68 years of continuous show/hide cycles at 1 per second to overflow.


---
<!-- chunk:m12-c011 in=8328 out=5550 verified=true -->

## `src/features/quotes/QuotesHeaderSearch.tsx` (Lines 1–410 of 410)

- **Purpose:** This component renders the Quotes screen's top bar with an expandable/collapsible search field. It overlays a search bar on top of the standard header bar (`AppHeader`), animating it from a small circle (the search button position) to a full-width input field. It supports platform-specific visual treatments including Apple "Liquid Glass" (iOS 26+), frosted blur on older iOS, and solid fallback on Android. The component is used by `QuotesScreen.tsx`.

- **Why We Use It:** The Quotes screen is a core feature for browsing financial instruments. The search functionality needs a polished, animated reveal pattern that overlays the existing header without destroying it. The `IosGlassSurface` abstraction handles platform-specific visual rendering (Liquid Glass, blur, solid), so this component delegates visual concerns cleanly. The component uses `react-native-reanimated` shared values for smooth 60fps animations even while live price ticks are streaming, avoiding JS thread contention.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–26:** File-level documentation block. Explains the visual behavior: a search button in the top bar grows into a full-width search field from right-to-left. Documents the two design rules: (1) nothing above the glass is faded (Apple glass breaks when views above become see-through), (2) hidden tabs use see-through rendering so the glass is only drawn while Quotes is visible. Notes that padding values come from `AppHeader.tsx` to align the field with the top bar's row.
  - **L28–29:** Imports `Ionicons` for icon rendering and core React/RN primitives (`useCallback`, `useEffect`, `useRef`, `useState`, `ReactNode`).
  - **L30–37:** Imports from `react-native`: `BackHandler` (Android hardware back), `Platform` (OS detection), `StyleSheet`, `TextInput`, `View`, and `LayoutChangeEvent` type.
  - **L38–45:** Imports from `react-native-reanimated`: `Animated` (default export), `Easing` (animation curves), `Extrapolation` (clamp behavior), `interpolate` (value mapping), `useAnimatedStyle` (UI-thread style computation), `useSharedValue` (UI-thread state), `withTiming` (duration-based animation).
  - **L47–50:** Imports app-specific components: `useAppHeaderContentInsets` (hook for header padding), `FastPressable` (touch-responsive button), `IosGlassSurface` (platform-specific glass/blur/solid background), and typography constants (`FONT_SIZE`, `FONT_WEIGHT`).
  - **L52–53:** `SEARCH_BAR_HEIGHT = 40` — constant defining the height of the search field and the close button circle diameter.
  - **L55–56:** `SEARCH_CLOSE_GAP = 8` — gap between the search field's right edge and the close button.
  - **L58–60:** `SEARCH_OPEN_MS = 380` and `SEARCH_CLOSE_MS = 260` — animation durations. Open is slower for visual impact; close is snappier.
  - **L62–94:** `QuotesHeaderSearchProps` type definition. Defines all props: `open` (search visible), `active` (Quotes is visible screen), `value`/`onChangeText` (controlled text input), `onRequestClose` (close handler for X button or back), `placeholder`, `closeLabel`/`clearLabel` (screen reader labels), theme colors (`isDark`, `textColor`, `mutedColor`, `placeholderColor`, `surfaceColor`, `borderColor`), and `children` (the top bar to overlay).
  - **L96–118:** Function signature and destructuring of props for `QuotesHeaderSearch`. JSDoc explains it draws the top bar and overlays the search field when `open` is true.
  - **L119–121:** `progress = useSharedValue(0)` — UI-thread shared value controlling animation progress (0 = closed, 1 = fully open). Lives on UI thread to remain smooth during price tick updates on the JS thread.
  - **L123–127:** `lingering` state tracks whether the overlay should remain mounted after `open` becomes false (during close animation). The pattern `if (open && !lingering) setLingering(true)` ensures the overlay mounts immediately on open.
  - **L129–130:** `inputRef = useRef<TextInput>(null)` — ref to the TextInput for programmatic focus/blur.
  - **L132–137:** `hostWidth` state and `handleHostLayout` callback — measures the top bar's total width from `onLayout` event. Used to compute `rowWidth` for positioning the search field.
  - **L139–141:** `contentInsets` from `useAppHeaderContentInsets()` hook, and `rowWidth = Math.max(0, hostWidth - contentInsets.left - contentInsets.right)` — the usable width inside the header padding.
  - **L143–145:** `collapsedLeft = Math.max(0, rowWidth - SEARCH_BAR_HEIGHT)` — the left position where the collapsed search circle sits (right edge of the row, minus the circle's width).
  - **L147–165:** `useEffect` for open/close animation. When `open` is true, animates `progress` to 1 with `Easing.out(Easing.poly(4))` over 380ms. When `open` is false, animates to 0 with `Easing.inOut(Easing.cubic)` over 260ms, then sets `lingering` to false after `SEARCH_CLOSE_MS + 60`ms (buffer for animation completion). Returns cleanup function to clear the timeout.
  - **L167–176:** `useEffect` for keyboard management. When closing, blurs the input. When opening, uses `requestAnimationFrame` to focus the input after the render cycle completes (prevents focus timing issues on some platforms).
  - **L178–189:** `useEffect` for Android back button handling. Only registers `BackHandler` on Android, when search is open AND the Quotes screen is active. Returns `true` to consume the back press, preventing navigation away from the screen.
  - **L191–194:** `handleClear` callback — empties the search field by calling `onChangeText('')`.
  - **L196–199:** `headerAnimatedStyle` — fades the original header bar out during the first 45% of the open animation using `interpolate` with `CLAMP` extrapolation.
  - **L201–206:** `barAnimatedStyle` — the search field's `left` property animates from `collapsedLeft` (collapsed position) to 0 (full width), and `right` animates from 0 to `(SEARCH_BAR_HEIGHT + SEARCH_CLOSE_GAP)` to make room for the close button.
  - **L208–214:** `fieldAnimatedStyle` and `closeIconAnimatedStyle` — fade in the text content and close icon respectively, using different interpolation ranges ([0.35, 1] and [0.3, 0.85]) to create staggered visual effects.
  - **L216–322:** JSX return. The root `View` has `onLayout={handleHostLayout}` for width measurement. The header is wrapped in `Animated.View` with `pointerEvents={open ? 'none' : 'auto'}` to disable header touches while search is open. The overlay is conditionally rendered based on `overlayMounted`, with dynamic padding from `contentInsets`. The close button uses `IosGlassSurface` with circular radius, `FastPressable` with zero delay for responsiveness, and `hitSlop={8}` for easier tapping. The search field is an `Animated.View` with `barAnimatedStyle`, containing a magnifier icon, the `TextInput`, and a clear button.
  - **L286–301:** The `TextInput` configuration: `autoCapitalize="characters"` (for stock ticker symbols), `autoCorrect={false}`, `autoFocus`, `maxFontSizeMultiplier={1.4}` (prevents system large text from breaking layout), `returnKeyType="search"`, platform-aware `keyboardAppearance`, and `underlineColorAndroid="transparent"`.
  - **L304–314:** Clear button: `FastPressable` with `disabled={value.length === 0}`, conditional `clearButtonHidden` style for opacity, and `hitSlop={10}`.
  - **L325–409:** `StyleSheet.create` defining all styles. `overlay` uses `absoluteFillObject` to cover the entire header area. `bar` is `position: 'absolute'` with `top: 0, bottom: 0` for the animated field. `barContent` has `borderRadius` and `overflow: 'hidden'` to clip content inside the rounded pill shape. `barIconSlot` is a square slot for the search icon. `field` has `flex: 1, minWidth: 0` to fill remaining space. `input` has zero padding and `FONT_SIZE.lg`. `clearButton` is 18×18 centered. `closeButton` is `position: 'absolute', right: 0` fixed at the right edge.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI component with no network calls.

- **Strengths:**
  - Excellent documentation (L1–26) explaining design constraints, platform-specific behavior, and integration points.
  - UI-thread animation via `useSharedValue` and `useAnimatedStyle` (L119–214) ensures smooth 60fps performance even under heavy JS thread load from live price updates.
  - Proper Android back button handling with platform/active guards (L178–189) preventing interference with other screens.
  - Clean separation of concerns: delegates glass/blur rendering to `IosGlassSurface`, typography to theme constants, and header padding to `useAppHeaderContentInsets`.
  - Accessibility support with `accessibilityRole`, `accessibilityLabel`, and screen reader labels (L257–258, L309–310).
  - Staggered fade animations (L208–214) create polished visual hierarchy.

- **Issues, Bugs & Risks:**
  - **L290:** The `{ outlineStyle: 'none' } as any` cast is fragile. If `outlineStyle` is not recognized by the TypeScript types for `ViewStyle`, this will silently break on type updates. A more robust approach would use `StyleSheet.flatten` or a dedicated style constant.
  - **L126:** The pattern `if (open && !lingering) setLingering(true)` is a render-time state mutation. While React batches this correctly in concurrent mode, it can cause unexpected re-renders in strict mode or if the component is not properly isolated.
  - **L163:** The `setTimeout(() => setLingering(false), SEARCH_CLOSE_MS + 60)` relies on a magic number (60ms buffer). If animation timing changes, this buffer may become stale, causing the overlay to unmount before the animation completes or linger too long.
  - **L174:** `requestAnimationFrame` for focus may not be available in all React Native environments (e.g., SSR, testing). A try-catch or environment check would be safer.
  - **L307:** The clear button is disabled when `value.length === 0`, but the disabled state is only visual (`clearButtonHidden` opacity). The underlying `FastPressable` should also be disabled to prevent touch events.

- **Recommended Changes & Improvements:**
  1. Replace `{ outlineStyle: 'none' } as any` with a properly typed style constant or use `StyleSheet.flatten([{ outlineStyle: 'none' }])` if the type is available.
  2. Extract the magic number `60` in L163 into a named constant like `LINGERING_BUFFER_MS` with documentation.
  3. Add a fallback for `requestAnimationFrame` in L174 for test environments: `const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : setTimeout`.
  4. Consider adding a comment explaining why `overflow: 'hidden'` on `barContent` (L353) is necessary — it clips content inside the rounded pill during animation.

---

## `src/features/quotes/quoteSnapshotContinuity.ts` (Lines 1–106 of 106)

- **Purpose:** This file provides an in-memory store (`QuoteSnapshotContinuity`) that preserves the last known price quotes for financial symbols during background token renewal ("token rotation"). When a user's login token rotates, live quote streams may temporarily pause, causing price rows to go blank. This store keeps the last valid quotes visible (marked as stale/not tradable) until fresh data arrives from the new token. It ensures one session's prices cannot leak to another session (logout, account switch, broker change).

- **Why We Use It:** During token rotation, there's a brief window where the old quote stream is disconnected and the new one hasn't connected yet. Without this continuity store, users would see blank prices or flickering rows. The `QuoteSnapshotDisplayScope` type separates `sessionKey` (broker+account+login, stable across token rotations) from `credentialKey` (includes the current token, changes on rotation), allowing the store to detect stale data. Used by `useLiveQuotes.ts` to prevent visual disruption during authentication refreshes.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** File documentation. Explains the purpose: keep last real prices during token rotation, mark them stale/not tradable, and throw everything away on session change. Defines trading terms (bid=sell, ask=buy) and lists the consumer (`useLiveQuotes.ts`).
  - **L19:** Import type `LiveQuoteSnapshot` from `./liveQuoteSnapshot` — the data structure representing a price quote.
  - **L21–29:** `QuoteSnapshotDisplayScope` type with `sessionKey` (broker+account+login, stable) and `credentialKey` (session+token, changes on rotation). The JSDoc explains the distinction clearly.
  - **L31–42:** `markQuoteSnapshotUnavailable` function. Takes a quote and returns a copy with `stale: true`, `tradable: false`, `degraded: true`. The comment at L34 is contradictory: "Preserve the last real prices without renewing their execution eligibility" — this is confusing because the function explicitly sets `tradable: false`. The function returns `undefined` if input is `undefined` (L37), using the `&&` operator for early return.
  - **L44–48:** JSDoc for `QuoteSnapshotContinuity` class. Explains it's memory-only, for in-place token rotation only, and uses session keys to prevent cross-session data leaks.
  - **L49–57:** Class properties: `sessionKey` (private, defaults to empty string), and `snapshots` (private `Map<string, { credentialKey, quote }>`).
  - **L59–69:** `selectSession` method. Checks if the incoming scope's `sessionKey` differs from the stored one. If so, calls `clear()` and updates `sessionKey`. Returns `Boolean(scope.sessionKey && scope.credentialKey)` — false if either is missing, signaling "do not read or save".
  - **L71–82:** `retain` method. Validates the scope via `selectSession`, then validates the quote: `bid` must be a positive finite number, `ask` must be a finite number >= `bid`. If valid, stores `{ credentialKey, quote }` in the map keyed by symbol. If any validation fails, returns early without storing.
  - **L84–98:** `read` method. Validates scope, retrieves the retained snapshot for the symbol. Returns `undefined` if not found or scope invalid. If the retained `credentialKey` matches the current scope's `credentialKey`, returns the quote as-is. Otherwise (stale token), returns the quote marked unavailable via `markQuoteSnapshotUnavailable`.
  - **L100–105:** `clear` method. Resets `sessionKey` to empty and clears the snapshots map. Used by `selectSession` when switching sessions, and can be called externally on logout.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure in-memory data structure with no network calls or external protocols.

- **Strengths:**
  - Clear session isolation (L62–69, L73–78) prevents cross-account data leakage, a critical security requirement.
  - Defensive validation in `retain` (L74–77) ensures only valid numeric prices are stored, preventing NaN/Infinity propagation.
  - The `credentialKey` comparison in `read` (L95–97) correctly distinguishes fresh data from stale data after token rotation.
  - Good documentation with trading domain context (L14, L31–34).

- **Issues, Bugs & Risks:**
  - **L34:** The comment "Preserve the last real prices without renewing their execution eligibility" is misleading. The function marks the quote as NOT tradable, so execution eligibility is explicitly removed. This should read "Preserve the last real prices while marking them unavailable for execution" or similar.
  - **L68:** `Boolean(scope.sessionKey && scope.credentialKey)` — if either key is an empty string, this returns `false`. However, empty strings are falsy, so a legitimate empty key (unlikely but possible) would be treated as invalid. Consider using `!== undefined && !== null` for more explicit checks.
  - **L74–76:** The validation chain is complex and hard to read. Consider extracting into a separate `isValidQuote` helper function for clarity and testability.
  - **L81:** The `snapshots.set` call stores the entire `quote` object by reference. If `LiveQuoteSnapshot` is mutable, external mutations could corrupt the stored data. Consider storing a frozen copy or documenting the immutability contract.
  - **L95–97:** The ternary operator is clear, but the logic assumes that if `credentialKey` differs, the quote is stale. This is correct for token rotation, but if the token can rotate back to a previous value (e.g., token A → B → A), the store would incorrectly treat the second A as fresh. This is unlikely in practice but worth documenting.

- **Recommended Changes & Improvements:**
  1. Fix the misleading comment at L34 to accurately describe the function's behavior.
  2. Extract the validation logic in `retain` into a separate `isValidQuote(quote): boolean` helper for testability.
  3. Add a comment at L81 documenting that `quote` objects are expected to be immutable (or use `Object.freeze` if they're not already).
  4. Consider adding a test case for the edge case where `sessionKey` is the same but `credentialKey` changes multiple times (token A → B → C → B).

---

## `src/features/quotes/quotesRoutePreloads.ts` (Lines 1–49 of 49)

- **Purpose:** This file exports lazy-loading functions for three detail screens accessible from the Quotes list's symbol action sheet: Symbol Details ("Properties"), Symbol Properties (Contract Specification), and Market Statistics. Each loader uses dynamic `import()` for code splitting, allowing the app to load screen code on-demand rather than at startup. The file also defines cache keys for module caching and documents that these routes are preloaded at boot via `actionRouteWarmup` for instant navigation.

- **Why We Use It:** Lazy loading reduces the initial bundle size and startup time. The Quotes list is a high-traffic screen, so users frequently tap into detail views. By using `import()` with cache keys, the app can preload these modules in the background at startup (via `actionRouteWarmup`), making the first tap feel instant while keeping the main bundle small. The cache keys (`'quotes/details'`, `'quotes/properties'`, `'quotes/market-statistics'`) are used by the module system to avoid duplicate loads.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–12:** File documentation. Explains that this file provides lazy loaders for Symbol Details and Market Statistics screens, opened from the symbol action sheet. Documents the lazy loading pattern: code is loaded on first need, but preloaded at boot for instant UX. Mentions cache keys as fixed names for module deduplication.
  - **L14–24:** `SYMBOL_DETAILS_ROUTE_MODULE_CACHE_KEY = 'quotes/details'` — cache key for the Symbol Details screen. The JSDoc (L15–22) explains that routes mount a "light launch preview first" so taps don't pay the heavy screen mount cost inside the navigation commit. Also mentions `actionRouteWarmup` preloads these at boot.
  - **L26–30:** `loadSymbolDetailsScreenRoute` function. Uses dynamic `import('./SymbolDetailsScreen')` and returns a promise that resolves to `module.SymbolDetailsScreen`. The JSDoc describes it as loading the "Quote Details" screen component.
  - **L32–33:** `SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY = 'quotes/properties'` — cache key for the Symbol Properties (Contract Specification) screen.
  - **L35–39:** `loadSymbolPropertiesScreenRoute` function. Uses dynamic `import('./SymbolPropertiesScreen')` and resolves to `module.SymbolPropertiesScreen`.
  - **L41–42:** `MARKET_STATISTICS_ROUTE_MODULE_CACHE_KEY = 'quotes/market-statistics'` — cache key for the Market Statistics screen.
  - **L44–48:** `loadMarketStatisticsScreenRoute` function. Uses dynamic `import('./MarketStatisticsScreen')` and resolves to `module.MarketStatisticsScreen`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file only contains lazy-loading functions for local screen components, with no network calls or external protocols.

- **Strengths:**
  - Clear separation of concerns: each screen has its own cache key and loader function (L24, L33, L42).
  - Good documentation explaining the lazy loading pattern and the relationship to `actionRouteWarmup` (L8–11, L15–22).
  - Consistent naming convention: `SCREEN_NAME_ROUTE_MODULE_CACHE_KEY` and `loadScreenNameRoute` pattern makes the code self-documenting.
  - The cache keys use a hierarchical path structure (`'quotes/details'`, `'quotes/properties'`, `'quotes/market-statistics'`) that is logical and namespace-friendly.

- **Issues, Bugs & Risks:**
  - **L24 vs L23:** The comment at L23 says "Cache key for the Symbol Details ("Quote Details") screen" but L14 says "Cache key for the Symbol Details screen." The JSDoc at L15–22 mentions "Quote Details" as an alternative name. This inconsistency could cause confusion about whether "Symbol Details" and "Quote Details" are the same screen.
  - **L29–30, L38–39, L47–48:** The dynamic imports use relative paths (`'./SymbolDetailsScreen'`). If these files are renamed or moved, the imports will fail at runtime, not at compile time. Consider adding TypeScript path aliases or a barrel export for better refactoring safety.
  - **Missing error handling:** The loader functions do not handle import failures (e.g., if a screen file is missing or has a syntax error). The promises will reject, but there's no retry logic or fallback. This is acceptable for a preload pattern (the error will propagate to the navigation system), but worth documenting.
  - **L15–22:** The JSDoc mentions "light launch preview" and "heavy screen mounts" but doesn't explain what these mean or how they relate to the cache keys. A brief explanation would help future maintainers.

- **Recommended Changes & Improvements:**
  1. Clarify the relationship between "Symbol Details" and "Quote Details" in the comments (L23 vs L14). Are they the same screen with two names, or different screens?
  2. Add a comment explaining what "light launch preview" means (L19) and how it relates to the lazy loading strategy.
  3. Consider adding error handling documentation: "If the import fails, the navigation system will handle the error and show an error boundary."
  4. Add a barrel export file (`src/features/quotes/index.ts`) that re-exports these loaders to centralize the quotes feature's public API.


---
<!-- chunk:m12-c012 in=10587 out=5333 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 1–650 of 6025)

- **Purpose:** This is the opening segment (650 of 6025 lines) of the Quotes/Watchlist screen for the RTX5 mobile trading application. It defines the file-level documentation header, imports all dependencies, and establishes foundational constants, helper functions, color palettes, type definitions, and the `FeedHealthBanner` component. This segment sets up the visual and behavioral infrastructure that the rest of the 6000+ line screen depends on, covering layout sizing, theme color definitions, press-gesture utilities, feed health presentation, and animated theme rotation scaffolding.

- **Why We Use It:** The Quotes screen is the primary live-price watchlist in the trading app, consuming real-time WebSocket price ticks and rendering them as interactive rows. This segment exists because the file is extremely large (6000+ lines) and needs a well-organized foundation of constants, helpers, and small components before the main screen logic. The imports at the top wire together the app's state management (Zustand stores), WebSocket service, theme system, navigation, i18n, performance utilities, and domain-specific helpers. The `FeedHealthBanner` is extracted as a memoized component to avoid re-rendering the banner on every quote tick. The `scheduleQuoteSheetVisualBoundary` helper is essential for ensuring tap actions on quote rows feel instant while still coordinating with the animation system.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–26:** File-level documentation block. Describes the Quotes tab as the live price list (watchlist) showing BID/ASK prices for instruments like EURUSD or XAUUSD. Documents the Advanced view features (daily change, volume, spread, low/high). Explains user interactions: live price arrows (green/red), tap for options sheet (New Order, Chart, Properties, Market Statistics, Simple/Advanced view; guests get Create Demo Account and Login), long-press for Chart/Properties/Hide, `+` button for Add Symbol, search button. Describes the broker-time/feeds-status line below the title. Lists the file's internal structure: helpers, feed banner, loading rows, QuoteCard, edit row, picker, Add Symbol screen, QuotesScreenInner, exported wrapper, styles, and the Updated clock/Speed counter. Notes that live prices come from `useLiveQuotes.ts` and the options sheet is `QuotesSymbolActionSheet.tsx`. This serves as a comprehensive map for developers navigating the file.

  - **L28–37:** JSDoc block describing the Quotes Watchlist Screen. Lists key features: dynamic sub-rendering via FastList for 100+ ticker updates, deep integration with `QuotesWebSocketService` for hardware-accelerated ticking, and List/Table view modes persisted to local storage. Provides high-level context for the screen's purpose.

  - **L39–53:** Icon and core React Native imports. `Ionicons` for vector icons, `useIsFocused` for navigation focus state, `useAuthMarketDemandAllowed` for visibility rules, `useRouter` for navigation, `useSafeAreaInsets` for device safe areas. React hooks imported: `useCallback`, `useDeferredValue`, `useEffect`, `useRef`, `useMemo`, `useState`, `useSyncExternalStore`. React Native components: `AccessibilityInfo`, `Animated`, `BackHandler`, `Easing`, `FlatList`, `Keyboard`, `ScrollView`, `StyleSheet`, `Text`, `TextInput`, `View`, `Modal`, `Platform`, `useWindowDimensions`, plus `GestureResponderEvent` type. `LinearGradient` from expo-linear-gradient for card highlights. The comment explains these are the basic building blocks for views, text, lists, animation, modal, keyboard, and back-button handling.

  - **L55–59:** App-wide state imports. `useUserPreferences` provides saved settings (watchlist, view mode, login). `useActiveOrDeferredThemeMode` and `useIsDarkTheme` control dark/light theme. `useUIState` provides UI state. These are Zustand stores used throughout the screen.

  - **L61–66:** Live price connection imports. `quotesWsService` is the WebSocket price service. `isOrrnnDemoPublicMarketSelection` determines demo market selection. `getPublicBrokerContext`/`subscribePublicBrokerContext` manage broker context. `getPublicMarketStatus`/`subscribePublicMarketStatus` manage market status. `formatLatencyWithUnit`/`useConnectionLatency` show connection latency.

  - **L68–78:** Theme colors and server data imports. `useTheme` for theme context. `GDark`, `GLight`, `ThemeColors` for glass theme definitions. `useMarketSymbols` fetches the broker's symbol list. Watchlist CRUD operations: `useWatchlistQuery`, `useAddToWatchlistMutation`, `useRemoveWatchlistMutation`, `useReplaceWatchlistMutation` — these are React Query hooks for reading/adding/removing/replacing the user's saved watchlist on the server.

  - **L80–86:** Text formatting and shared components. `fmt` for symbol/price formatting. `formatBackendPrice` for backend price display. `resolveQuoteDisplayDigits` for decimal precision. `formatBackendDailyChange` for daily change display. `AppHeader` and `Screen` are shared UI components used in the layout.

  - **L88–89:** `QuotesHeaderSearch` import — the search field that grows from the search button in the top bar, documented as being in a separate file.

  - **L91–101:** Local helper imports from the same folder. `resolveQuoteCardLayout`/`QuoteCardLayout` for card size rules. `formatQuoteUpdatedTime` for the "Updated" timestamp text. `createQuoteRowVisibilityStore`, `isQuoteRowLive`, `QUOTE_INITIAL_LIVE_ROW_COUNT`, `QuoteRowVisibilityStore` — these track which rows have live data. `isIosScrollPaused`/`useIosScrollPauseHandlers` for iOS scroll pause behavior.

  - **L103–107:** `FastPressable` is imported twice — once as `FastPressable` and once aliased as `Pressable` — so every usage in the file gets a faster touch response than the standard `Pressable`. `useTranslation` provides i18n. `OVERLAY_MODAL_PROPS` provides shared modal configuration props.

  - **L109–137:** Navigation helper imports. `prefetchChartSelectionHistory`/`prefetchOrderTicketData` for preloading data before navigation. `resolveTradingLoginString` for login state. Order ticket launch controller: `hideOrderTicketLaunch`, `prepareOrderTicketLaunch`, `scheduleOrderTicketLaunchNavigation`, `showOrderTicketLaunch`. `requestOrrnnDemoTradeAuth`/`requestAccountEntry` for auth flows. Quote info launch controller: `hideQuoteInfoLaunch`, `prepareQuoteInfoLaunch`, `scheduleQuoteInfoLaunchNavigation`, `showQuoteInfoLaunch`, `QuoteInfoLaunchDestination`. Route preloading: `SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY`, `loadSymbolPropertiesScreenRoute`. `preloadDeferredRouteModule` for deferred route loading. `prefetchSymbolSpecification` for spec preloading. `navigateMountedSidebarTab` for sidebar navigation. `showFastTabVisual` for tab visual feedback.

  - **L139–144:** Utility imports. `runImmediateAction` for tap timing. `isCryptoSymbol`/`normalizeQuoteSymbolKey`/`normalizeSymbol` for symbol name normalization. `useNextFrameValue` for "one frame later" hook. `useAppForeground` for app foreground detection. `useTcpStatusPoller` for TCP status polling.

  - **L146–152:** Quote latency metrics. `quoteLatencyMonotonicNow`, `recordQuoteListCommit`, `recordQuoteRowVisible` — these measure how long it takes from a new price arriving to the row showing it, for performance monitoring. `hasDisplayableLiveQuotePrice` checks if a price can be displayed.

  - **L154–161:** Watchlist defaults. `buildDefaultQuoteWatchlist`, `DEFAULT_QUOTE_WATCHLIST`, `isMarketSymbolCatalogScopedToWatchlist`, `resolveQuoteFeedSymbols` — the starter watchlist (EURUSD, GBPUSD, etc.) and rules for matching saved symbols to the broker's real symbol names.

  - **L163–167:** Loading and catalog helpers. `shouldShowInitialQuotesSkeleton` decides when to show grey loading placeholder rows. `buildAddSymbolCatalog` builds the full symbol list for the "Add symbol" screen. `mergeUniqueFeedSymbols`/`useQuoteCryptoFallback` handle crypto symbol fallback when the broker doesn't list them.

  - **L169–176:** Active broker session management. `captureActiveBrokerSession`, `getActiveBrokerSessionIdentity`, `isActiveBrokerSessionCurrent`, `subscribeActiveBrokerSession` — these track which broker/account the app is currently connected to. `useActiveBrokerCredentialScopeKey` provides a scope key for authenticated queries.

  - **L178–198:** Feed health system. Types: `FeedHealthReasonCategory`, `FeedHealthIdentity`, `FeedHealthState`, `FeedHealthStatus`. Functions: `feedHealthAllowsPriceActions`, `feedHealthStateMatchesIdentity`, `initialFeedHealthState` — these determine if the live price feed is working, delayed, or down for the current broker. Presentation helpers: `buildFeedHealthBannerModel`, `resolveCompactFeedStatusLabel`. Runtime management: `bindFeedHealthSession`, `getFeedHealthRenderSnapshot`, `requestFeedHealthRetry`, `subscribeFeedHealth`, `unbindFeedHealthSession`.

  - **L200–213:** Live quote snapshot store. `getCurrentLiveQuoteSnapshot`, `pauseLiveQuoteSnapshotNotifications`, `useLiveQuoteSnapshot`, `useWatchlistLiveQuotes` — the in-memory store of latest live prices per symbol with redraw pausing. `useWatchlistCandleVolumeBackfill` for candle volume backfill. Row freshness: `getQuoteRowFreshnessRefreshDelayMs`, `resolveQuoteRowFreshness` — rules deciding if a row's price is live, delayed, or stale.

  - **L215–225:** Action sheet and add symbol controller imports. `hideQuotesSymbolActionSheet`, `presentQuotesSymbolActionSheet`, `QuotesSymbolActionSheetConfig` — the bottom sheet with symbol options. `hideQuotesAddSymbolHost`, `quotesAddSymbolHostController`, `showQuotesAddSymbolHost` — the full-screen "Add symbol" layer controller.

  - **L227–232:** Performance and typography utilities. `scheduleIdleWork` for deferred work. `registerInteractionLifecycleHandler` for lifecycle management. `registerMemoryPressureListener` for memory pressure handling. `shouldConserveDeviceMemory` for device performance tiering. Typography constants: `FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TEXT_METRICS`.

  - **L234–239:** Layout constants. `QUOTE_ROW_HEIGHT = 88` for Advanced view card height. `QUOTE_ROW_SIMPLE_HEIGHT = 64` for Simple view. `QUOTE_ROW_SPACING = 16` for gap under each card. These are fixed pixel values for consistent row sizing.

  - **L241–247:** Platform-specific rendering and skeleton constants. `QUOTES_IOS_PLAIN_ROWS` is `true` on iOS (rows drawn directly on background without card surface) and `false` on Android (keeps cards). `QUOTE_INITIAL_SKELETON_ROWS = [0, 1, 2, 3, 4]` defines five placeholder rows. `QUOTE_SKELETON_PRICE_COLUMNS = [0, 1]` defines two placeholder price columns (bid and ask) per skeleton row.

  - **L249–253:** `EMPTY_QUOTE_SYMBOLS` is a shared empty array constant — using the same reference every time prevents unnecessary re-renders when the list is empty (memoization optimization). `quoteSymbolKeyExtractor` is an identity function extracting the symbol string as the key — used by FlatList's `keyExtractor`.

  - **L255–256:** `QUOTE_ROW_VIEWABILITY_CONFIG` sets `itemVisiblePercentThreshold: 1` — a row counts as "on screen" when just 1% is visible, enabling early visibility detection for performance tracking.

  - **L258–278:** Timing constants for the symbol options sheet. `QUOTE_SHEET_OPEN_FEED_PAUSE_MS = 15_000` — max 15s feed redraw pause when a row is tapped, keeping the tap and sheet smooth. `QUOTE_SHEET_OPTION_FEED_PAUSE_MS = 900` — pause after an option that stays on the Quotes screen. `QUOTE_SHEET_ROUTE_FEED_PAUSE_MS = 2_500` — pause after an option opening another screen. `QUOTE_SHEET_PRESS_CANCEL_MOVE_PX = 10` — finger movement threshold (pixels) to distinguish scroll from tap. `QUOTE_SHEET_PRESS_OUT_CANCEL_DELAY_MS = 160` — delay after finger lift before confirming press. `QUOTE_SHEET_VISUAL_BOUNDARY_FALLBACK_MS = 34` — maximum wait for "next frame drawn" (about two screen frames). `QUOTE_SHEET_DESTINATION_PREP_DELAY_MS = 300` — delay before preparing retained destination shells after the sheet's entry animation.

  - **L280–341:** `scheduleQuoteSheetVisualBoundary` function — runs a job after the next screen frame is drawn, with a 34ms fallback. Uses `cancelled`/`completed` flags to ensure the work runs at most once. The `clearPending` helper cancels all pending animation frames and timeouts. The `run` function guards against double execution. A safety `fallbackTask` timer fires after `QUOTE_SHEET_VISUAL_BOUNDARY_FALLBACK_MS` in case `requestAnimationFrame` never fires (throttled Android). The normal path uses `requestAnimationFrame` followed by a zero-delay `setTimeout` to ensure the frame is truly on screen. Returns a cancel function for cleanup. The inline comments explain the throttled-Android edge case and the rationale for the dual rAF+setTimeout approach.

  - **L343–346:** `subscribeActiveBrokerCapture` — a thin wrapper around `subscribeActiveBrokerSession` that discards event details (the screen only needs to know "something changed" and re-reads the session itself).

  - **L348–355:** `unavailableFeedStateForIdentity` — builds an empty "we know nothing yet" feed health state for a given broker identity using `Object.freeze` on `initialFeedHealthState` spread with the identity. Used when the stored feed health belongs to a different broker or account.

  - **L357–394:** Type definitions and utility for press gestures. `QuoteSheetPressPoint` is `{x: number, y: number}`. `QuoteSheetPressGesture` tracks `sequence` (monotonically increasing, invalidates stale timers), `symbol`, `start` (finger down position, cleared when press is decided), `accepted` (tap confirmed, sheet opens), `cancelled` (finger moved/scrolled, no sheet). `getQuoteSheetPressPoint` extracts `pageX`/`pageY` from a `GestureResponderEvent`. `hasQuoteSheetPressMovedBeyondThreshold` uses squared Euclidean distance (avoids `Math.sqrt`) to compare against `QUOTE_SHEET_PRESS_CANCEL_MOVE_PX`.

  - **L396–420:** Dark theme color constants specific to the Quotes screen (matching Settings screen palette). `QUOTES_DARK_BACKGROUND = '#121212'`, `QUOTES_DARK_SURFACE = '#1E1E1E'`, `QUOTES_DARK_SURFACE_RAISED = '#1E1E1E'`, borders at various alpha levels, text colors (white, muted, subtle, placeholder), accent colors (purple `rgba(169,112,255,...)`). Card highlight gradients: dark mode is fully transparent (no shine), light mode has a faint white gradient from top.

  - **L422–436:** `pairLabel` helper — delegates to `fmt.symbol()` for display name formatting. `formatFastThousands` — a zero-locale integer thousands formatter that avoids Hermes ICU `toLocaleString` overhead on every quote tick. Manually inserts commas by iterating through the string in groups of 3 from the remainder position.

  - **L438–447:** `volumeLabel` — formats traded volume into short text. Returns `'--'` for non-finite, negative, or undefined volumes. Rounds to integer, shortens millions to `X.XM` format (e.g., `2.4M`), otherwise uses `formatFastThousands` for separator-formatted integers.

  - **L449–460:** `prepareChartSymbol` — reads user preferences via `useUserPreferences.getState()` (direct Zustand store access, not a React hook, to avoid triggering re-renders). Only calls `setChartSymbol` when the symbol actually changes (prevents unnecessary Chart redraws). Returns the current `chartTimeframe` for the chart screen.

  - **L462–490:** Type definitions for theme rotation. `QuotesRotationTheme` has `fullscreenBackground` and `cardBackground`. `AnimatedColorValue` is either a string or `Animated.AnimatedInterpolation<string | number>`. `QuoteSheetOptionOptions` has optional `routeChange` boolean. `QUOTES_THEME_ROTATION_DARK` and `QUOTES_THEME_ROTATION_LIGHT` are single-entry arrays (colors never actually change today, but the infrastructure supports future rotation). Rotation timing: `QUOTES_THEME_ROTATION_INTERVAL_MS = 5_000`, `QUOTES_THEME_ROTATION_TRANSITION_MS = 900`.

  - **L492–549:** `QuotesPalette` type and `getQuotesPalette` function. The type defines 13 color fields covering shell background/border/highlight, search background/border/placeholder, card border, meta background/border, secondary/eyebrow text, empty background, and action background/border. The function branches on `isDark`: dark mode uses the hardcoded `QUOTES_DARK_*` constants; light mode uses the shared `ThemeColors` (`T.glass2`, `T.border`, `T.textMuted`, etc.) plus a light card highlight gradient. This centralizes all Quotes-specific color decisions.

  - **L551–635:** `FeedHealthBanner` component. Props type `FeedHealthBannerProps` is `Readonly<{state, brokerName, T, onRetry}>`. The component is wrapped in `React.memo` to skip re-renders when props are unchanged. Uses `useTranslation` for i18n. `useMemo` builds the banner model from `buildFeedHealthBannerModel(state, brokerName)`. Returns `null` when `!model.visible` (today the model always hides the banner; each row shows its own stale state instead). Computes `critical` boolean from `model.tone === 'critical'`, derives accent color (red `#EF4444` for critical, amber `#F59E0B` for delayed), and matching backgrounds. `lastSuccess` formats `model.lastSuccessAt` or shows "No successful live update yet". The JSX renders an `alert`-role View with an icon (cloud-offline for critical, time-outline for delayed), a text column (title with broker label, reason, last success time), and a conditional `FastPressable` retry button with accessibility labels.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. This segment imports hooks (`useWatchlistQuery`, `useAddToWatchlistMutation`, `useRemoveWatchlistMutation`, `useReplaceWatchlistMutation`) that abstract REST API calls, and references `quotesWsService` for WebSocket price feeds, but the actual URLs/endpoints are defined in the imported modules, not in these 650 lines.

- **Strengths:**
  - **L1–26:** Excellent file-level documentation — serves as a navigable map for a 6000+ line file, listing all internal sections and their purposes.
  - **L249–251:** `EMPTY_QUOTE_SYMBOLS` as a shared constant prevents unnecessary FlatList re-renders — a subtle but important performance optimization.
  - **L282–341:** `scheduleQuoteSheetVisualBoundary` is robustly implemented with dual `requestAnimationFrame` + `setTimeout` and a 34ms fallback timer, handling the throttled-Android edge case where `requestAnimationFrame` may never fire.
  - **L383–394:** Squared distance calculation for touch threshold avoids `Math.sqrt` — a micro-optimization appropriate for gesture handlers called frequently.
  - **L426–436:** `formatFastThousands` avoids `toLocaleString` overhead on every quote tick, which is critical for performance in a real-time price display context.
  - **L511–549:** `getQuotesPalette` cleanly separates dark/light theme color decisions into a single function, making theme changes maintainable.
  - **L563:** `React.memo` on `FeedHealthBanner` prevents the banner from re-rendering on every price tick — important for performance.
  - **L574–577:** `useMemo` on the banner model recalculation is properly scoped to `[brokerName, state]` dependencies.

- **Issues, Bugs & Risks:**
  - **L427–435:** `formatFastThousands` only handles positive integers correctly. For negative numbers, `String(n)` produces a string like `"-1234"`, and the remainder calculation `s.length % 3` would be off by one due to the minus sign, producing incorrect comma placement (e.g., `"-1,234"` might become `"-,1234"` depending on exact length). The function should handle the sign character separately.
  - **L441:** `volumeLabel` returns `'--'` for `volume < 0`, but a legitimate `volume` of exactly `0` would pass the guard and produce `"0"` — this is likely correct behavior, but the comment says "broken value: show '--'" without explicitly documenting that zero volume is considered valid.
  - **L450–460:** `prepareChartSymbol` calls `useUserPreferences.getState()` directly outside of React's rendering cycle. While this is intentional (the comment says "without making this screen redraw"), it bypasses React's state management and could lead to stale reads if called at unpredictable times. The function name suggests it's a utility, but it has side effects (`setChartSymbol`) which could be surprising.
  - **L588–589:** `new Date(model.lastSuccessAt).toLocaleString()` uses locale-dependent formatting, which is inconsistent with the app's explicit decision to avoid `toLocaleString` elsewhere (see `formatFastThousands` at L426). If the device locale changes, the displayed timestamp format changes unexpectedly.
  - **L243:** `QUOTES_IOS_PLAIN_ROWS` is evaluated at module load time via `Platform.OS === 'ios'`. This is fine for React Native (platform doesn't change at runtime), but if this code were ever run in a web context (Expo web), it would silently default to `false`.

- **Recommended Changes & Improvements:**
  - **L427–435:** Add explicit handling for negative numbers in `formatFastThousands` by stripping the sign, processing the absolute value, and re-prepending it.
  - **L588–589:** Replace `toLocaleString()` with a deterministic date formatting function consistent with the rest of the app's formatting approach, or use the existing `fmt` utility family.
  - **L450–460:** Consider renaming `prepareChartSymbol` to something like `setChartSymbolAndReturnTimeframe` to make the side effect explicit, or add a JSDoc comment documenting that it mutates global state.
  - **General:** Given the file is 6025 lines, consider splitting into smaller modules (e.g., `QuotesScreenStyles.ts`, `QuotesScreenHelpers.ts`, `FeedHealthBanner.tsx`, `QuoteCard.tsx`) to improve maintainability and reduce merge conflict frequency.


---
<!-- chunk:m12-c013 in=10070 out=4971 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 651–1300 of 6025)

---

- **Purpose:** This slice contains three major components: (1) `useQuotesThemeRotation` — a custom hook that rotates background gradient color pairs over time for visual theming, (2) `QuoteInitialSkeletonRows` — a skeleton/loading placeholder component shown while the initial symbol list is being fetched, and (3) the beginning of `QuoteCard` — the main watchlist row component that displays live BID/ASK prices, daily change percentages, volume, and spread for each financial instrument. Together they form the visual foundation of the Quotes/Watchlist screen in RTX5.

- **Why We Use It:** These abstractions decouple visual theming, loading UX, and per-row live-price rendering from the parent screen component. The skeleton prevents layout shifts (CLS), the theme rotation hook provides dynamic visual polish, and the QuoteCard memoization pattern ensures that only the specific row receiving a new price tick re-renders rather than the entire list — critical for a high-frequency financial trading terminal.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L651–654:** Comment block explaining the purpose of `useQuotesThemeRotation`. It rotates between color pairs for backgrounds, with a note that when only one color pair exists per theme, no timer is started.

  - **L655–659:** Function signature accepting `isDark` (boolean for theme detection) and `enabled` (boolean to gate the rotation timer). Inside, `QUOTES_THEME_ROTATION` selects between `QUOTES_THEME_ROTATION_DARK` and `QUOTES_THEME_ROTATION_LIGHT` based on `isDark`. This dual-palette approach allows the same hook to serve both light and dark themes without branching logic inside the animation logic itself.

  - **L661–664:** Comment explains that `useState` stores `activeIndex` (currently displayed color pair) and `previousIndex` (the pair the fade transitions from). Both are initialized to `0`. These two indices are necessary for cross-fade animations — the "from" and "to" states.

  - **L666–668:** `transition` is an `Animated.Value` stored via `useRef(new Animated.Value(1)).current`. It starts at `1` (fully showing the new color). Using `.current` unwraps the ref so the Animated.Value is used directly rather than accessed via `.current` every frame. The comment explains this represents fade progress (0 = old colors, 1 = new colors).

  - **L670–672:** `activeIndexRef` is a mutable ref tracking the current active index, accessible from timers/closures without causing re-renders. `rotationLength` caches `QUOTES_THEME_ROTATION.length` to avoid repeated property access in the timer callback.

  - **L674–675:** Comment explains the `useEffect` runs after render and re-runs when dependencies change, and returns a cleanup function. This sets up the color rotation timer.

  - **L676–688:** The guard clause: when `!enabled` or `rotationLength <= 1`, the function stops any running animation, sets transition to `1` (final state), and returns a cleanup that stops animation. The inline comment explains this avoids running a forever-interval when there's nothing to rotate — a performance optimization for single-palette themes.

  - **L690–691:** Comment explains the 5-second interval that cycles to the next color pair (wrapping around). The `setInterval` begins at L691.

  - **L692–693:** Inside the interval: reads `activeIndexRef.current` (not the React state, which would be stale in closures), then calculates `nextIndex` using modulo arithmetic `(currentIndex + 1) % QUOTES_THEME_ROTATION.length` to wrap around.

  - **L695–698:** Sets both `previousIndex` (to the old index) and `activeIndex` (to the new index) via React state setters. Crucially, `activeIndexRef.current` is also updated synchronously so the next interval tick reads the correct value even if React batches state updates.

  - **L700–711:** Restarts the fade: `transition.stopAnimation()` halts any in-progress animation, `transition.setValue(0)` resets to the "old" state, then `Animated.timing` animates to `1` over `QUOTES_THEME_ROTATION_TRANSITION_MS` with cubic easing. `useNativeDriver: false` is required because color interpolation cannot use the native animation driver on React Native.

  - **L712–718:** The interval duration is `QUOTES_THEME_ROTATION_INTERVAL_MS`. The cleanup function clears the interval and stops the animation, preventing memory leaks and zombie timers when the component unmounts or dependencies change.

  - **L719:** Dependency array: `[enabled, rotationLength, transition]`. Note: `isDark` is NOT in the dependency array despite changing `QUOTES_THEME_ROTATION` — this is a potential bug if the theme changes dynamically (see Issues section).

  - **L721–723:** Computes `previousTheme` and `activeTheme` from the rotation array using the two indices. These represent the "from" and "to" color pairs for the cross-fade.

  - **L725–740:** Conditional logic: when `rotationLength <= 1`, uses plain (non-animated) color values from the active theme. Otherwise, calls `interpolateThemeColor()` with the transition value, previous colors, and active colors. Both `animatedFullscreenBackground` and `animatedCardBackground` follow this pattern — one for the screen background, one for card backgrounds.

  - **L742–748:** Returns an object with `activeTheme` (the full theme config), `animatedFullscreenBackground`, and `animatedCardBackground`. The consumer uses the animated colors in `Animated.View` style props for smooth cross-fading.

  - **L750–754:** Section comment introducing `QuoteInitialSkeletonRows`. Comment explains these are grey, softly-pulsing placeholders shown during initial load, matching real card dimensions to prevent layout shift.

  - **L755–767:** `QuoteInitialSkeletonRows` is wrapped in `React.memo`. Props: `isDark`, `palette` (QuotesPalette), `cardBackground` (AnimatedColorValue | string), `viewMode` ('list' | 'table' | 'edit'), `layout` (QuoteCardLayout). The component type definition spans L761–L767.

  - **L768–769:** Uses `useTranslation()` for i18n and `useAppForeground()` to detect if the app is in the foreground (for pausing animations when backgrounded).

  - **L771–772:** `pulse` is an `Animated.Value` initialized at `0.55` — the "dim" opacity of the skeleton bars. This is the value that will oscillate between 0.55 and 1.0.

  - **L774–775:** `reduceMotionEnabled` state starts as `true` (conservative default: assume reduce-motion is on until the system reports otherwise). This prevents animation jank before the system setting is known.

  - **L777–778:** `isSimpleMode` is true when `viewMode === 'table'` — the compact/Simple view with fewer columns per row.

  - **L780–787:** Defines `fillColor` and `mutedFillColor` for the skeleton bars. Dark theme uses `rgba(255,255,255,0.14)` and `rgba(255,255,255,0.09)` (white with low alpha), light theme uses `rgba(15,23,42,0.12)` and `rgba(15,23,42,0.07)` (dark navy with low alpha). These create subtle grey placeholders in both themes.

  - **L789–812:** Effect for monitoring `reduceMotionChanged`. Uses a `mounted` flag to prevent state updates after unmount. Subscribes to `AccessibilityInfo.addEventListener('reduceMotionChanged', ...)`. Also makes an initial `isReduceMotionEnabled()` promise call to get the current setting. Cleanup sets `mounted = false` and calls `subscription.remove()`.

  - **L814–853:** Effect for the pulse animation. Stops any existing animation first. If `reduceMotionEnabled` or `!appForeground`, sets opacity to a static `0.72` and returns early (no pulsing). Otherwise, creates a looping sequence: 700ms timing to opacity 1, then 700ms timing back to 0.55, both using `Easing.inOut(Easing.quad)` with `useNativeDriver: true` and `isInteraction: false`. The `isInteraction: false` prevents blocking interaction managers. Cleanup stops both the loop and the underlying animation value.

  - **L855–871:** The outer wrapper `<View>` has accessibility attributes: `accessible`, `accessibilityLabel` combining translated "Quotes" and "Loading...", `accessibilityRole="progressbar"`, `accessibilityState={{ busy: true }}`, and `accessibilityLiveRegion="polite"`. Inside, maps `QUOTE_INITIAL_SKELETON_ROWS` to placeholder cards. Each skeleton row is marked `accessible={false}` and `importantForAccessibility="no-hide-descendants"` to prevent screen readers from reading individual skeleton placeholders.

  - **L873–882:** Card styling: applies `sc.card`, conditionally `sc.cardSimple` for simple mode, horizontal padding from layout, card border color, shadow variants for dark/light mode, and `sc.cardPlain` for iOS plain rows.

  - **L884–892:** The card background uses `Animated.View` with `StyleSheet.absoluteFillObject` and the passed `cardBackground` value. `pointerEvents="none"` ensures it doesn't intercept touches.

  - **L894–897:** The pulsing content container applies the `pulse` animated value to opacity, and respects `layout.stacked` for narrow screens and `layout.columnGap`.

  - **L899–915:** Left side: a symbol name placeholder bar using `fillColor`, plus a secondary meta bar (volume/spread) using `mutedFillColor` only in Advanced view (not simple mode).

  - **L918–965:** Right side: price columns rendered by mapping `QUOTE_SKELETON_PRICE_COLUMNS`. Each column contains a label bar (muted), a price value bar (fill color), and optionally a low/high meta bar (muted) for Advanced view only. Width is set from `layout.priceColumnWidth`.

  - **L967–972:** Closing tags for the skeleton rows component.

  - **L974–981:** JSDoc comment for `QuoteCard`. Explains it shows symbol name, daily change %, volume, spread (Advanced only), BID price, ASK price with up/down arrows. Notes that each row reads from a shared price store, so a tick redraws only that row.

  - **L982–1029:** `QuoteCard` component definition with extensive props:
    - `symbol`, `feedSymbol` — display name vs broker's exact name for price lookup
    - `T` (ThemeColors), `isDark`, `cardBackground`
    - `viewMode` — 'list' | 'table' | 'edit'
    - `liveUpdatesActive` — default true; false for off-screen rows to reduce redraws
    - `feedActionsAllowed`, `feedHealthReason`, `feedHealthStatus` — price feed health indicators
    - Touch handlers: `onPress`, `onPressIn`, `onPressOut`, `onTouchMove`, `onLongPress`
    - `suppressPressFeedback` — dims without shrinking
    - `layout`, `fontScale`

  - **L1030:** `useTranslation()` for i18n.

  - **L1032–1034:** Performance optimization: `shouldAdjustFontSize` disables CoreText `adjustsFontSizeToFit` on iOS when not stacked and at normal text scale (≤1.15). This avoids expensive binary-search font scaling on high-frequency numeric fields.

  - **L1035–1036:** `isStaticCardBackground` checks if the background is a plain string (no animation). `rowPressDelay` is 95ms on iOS (prevents double-commit issues during scroll-start) and 0 on Android.

  - **L1038–1039:** `normalizedSymbol` is memoized via `useMemo` using `normalizeSymbol(symbol)`.

  - **L1041–1048:** Symbol-aware event handlers wrapped in `useCallback` with stable dependencies. These allow memoized cards to skip re-renders from unnecessary closure recreation. Each handler passes `symbol` to the parent's callback.

  - **L1050–1054:** `isSimpleMode` check and `liveSymbol` resolution: uses `feedSymbol` if available, otherwise falls back to `symbol` for price store lookups.

  - **L1056–1063:** `useLiveQuoteSnapshot` hook with platform-specific rate limiting: 80ms on iOS (~12.5Hz) and 33ms on Android (~30Hz). This throttles React/Fabric commits to prevent layout/touch dispatch saturation during tick bursts.

  - **L1065–1071:** `liveItem` resolution: uses `observedLiveItem` if available, otherwise falls back to `getCurrentLiveQuoteSnapshot(liveSymbol)` for paused rows. The comment explains this maintains display continuity for hidden rows during native tab handoffs.

  - **L1073–1074:** `noData` is true when there's no displayable bid/ask price yet.

  - **L1076–1077:** `latencySessionKey` captures the active broker session's cache namespace for speed measurements.

  - **L1079–1080:** `freshnessEvaluationNow` state initialized with `Date.now()`. This drives freshness re-evaluation without relying solely on incoming ticks.

  - **L1082–1088:** `rowFreshness` is computed via `resolveQuoteRowFreshness()` using the live item, feed health state, and a `Math.max(freshnessEvaluationNow, Date.now())` to ensure the clock never goes backward.

  - **L1090–1094:** `liveItemRef` tracks the latest snapshot via ref. `hasLiveItem` is a boolean check. The ref pattern allows the freshness timer to read the latest value without being in the useEffect dependency array.

  - **L1096–1134:** Effect for the freshness timer. Only runs when `liveUpdatesActive` and `hasLiveItem`. Uses `scheduleCheck()` pattern: calculates the delay until the price becomes stale via `getQuoteRowFreshnessRefreshDelayMs()`, sets a timeout that checks remaining time (reschedules if >250ms remaining), and calls `setFreshnessEvaluationNow()` when the price actually becomes stale. Cleanup uses a `cancelled` flag and clears the timeout. Dependencies: `[hasLiveItem, liveUpdatesActive, rowFreshness.status]`.

  - **L1136–1165:** Dev-only latency measurement effect. Records frame visibility timing via `recordQuoteRowVisible()` using `requestAnimationFrame` when available, with a `setTimeout(0)` fallback. Gated by `__DEV__`, `liveUpdatesActive`, `latencySessionKey`, and `typeof currentUpdateSeq !== 'number'`. This eliminates 100+ redundant rAF callbacks/sec in release builds on iOS.

  - **L1167–1174:** Early return for `noData` state: draws a simplified row with symbol name and status text instead of full price data. Defines card colors based on dark/light theme using constants like `QUOTES_DARK_BORDER`, `QUOTES_LIGHT_CARD_HIGHLIGHT`, etc.

  - **L1176–1209:** The `<Pressable>` for the no-data state card. Style applies card styles, minimum height, padding, border, and press feedback variants (shrink vs no-shrink). Uses `unstable_pressDelay={rowPressDelay}` for iOS scroll optimization. Touch handlers wired to the memoized callbacks with `delayLongPress={260}`.

  - **L1211–1233:** Conditional `Animated.View` overlay for interpolated card backgrounds (only when not static), and a `LinearGradient` shine effect for light mode non-plain rows (skipped in dark mode).

  - **L1235–1271:** Content for the no-data row: a grey dot (8×8 circle, 50% opacity), the symbol name text (XL, semibold, `adjustsFontSizeToFit` with 0.82 minimum scale), and a status text using `resolveCompactFeedStatusLabel()` with italic styling and `marginLeft: 'auto'` for right-alignment.

  - **L1276–1287:** Below the early return, constructs the `item` variable using `liveItem` or a zero-valued fallback object with `digits: 5` as a safety default.

  - **L1289–1298:** Computes `hasDailyChange` (finite check), `isUp` (≥0), resolves POSITIVE/NEGATIVE theme colors, and determines the main `color` for the row (green/red/grey based on daily change direction).

  - **L1300:** Comment introducing the next section (card border, shine, and text colors) — continues beyond this slice.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a UI/presentation layer component file. The live quote data comes from a shared price store (likely WebSocket-backed) consumed via `useLiveQuoteSnapshot`, but the endpoint definitions are elsewhere.

---

- **Strengths:**
  1. **L679–688:** Excellent early-exit guard for single-palette themes — avoids unnecessary interval timers and JS-driven color animations when there's nothing to rotate.
  2. **L789–812:** Proper accessibility reduce-motion handling with mounted-flag pattern to prevent stale state updates.
  3. **L1056–1063:** Platform-specific rate limiting (80ms iOS / 33ms Android) on live quote snapshots is a sophisticated performance optimization for high-frequency financial data.
  4. **L1090–1134:** The freshness timer uses a `cancelled` flag pattern and `liveItemRef` to avoid stale closure reads, preventing memory leaks and ensuring accurate staleness detection even between ticks.
  5. **L1136–1165:** Dev-only latency measurement with `__DEV__` guard eliminates production overhead.
  6. **L1041–1048:** Stable callback refs via `useCallback` with symbol-aware dependencies enable effective memoization of list rows.
  7. **L1034:** Disabling `adjustsFontSizeToFit` on iOS for numeric fields prevents expensive CoreText binary-search on every re-render.

---

- **Issues, Bugs & Risks:**
  1. **L719 (Missing dependency):** `isDark` is not in the `useEffect` dependency array for the theme rotation timer. If `isDark` changes (e.g., user toggles dark mode), `QUOTES_THEME_ROTATION` changes but the effect doesn't re-run, so the old palette's indices/colors persist until the next dependency change. This could cause visual glitches when switching themes mid-rotation.
  2. **L1278 (Type safety):** `const item: any = ...` uses `any` type annotation, defeating TypeScript's type checking for the price data. A proper interface (e.g., `LiveQuoteSnapshot`) should be used.
  3. **L1036 (Platform constant):** `rowPressDelay` is 95ms on iOS — this means touch-to-action latency is non-zero on iOS, which could be noticeable for users rapidly tapping between symbols. This is documented but may need UX testing.
  4. **L1077 (Potential stale key):** `latencySessionKey` is computed every render via `captureActiveBrokerSession()?.session.cacheNamespace ?? ''`. If the session changes but no prop changes trigger a re-render, this ref could be stale. However, since it's used only in a dev-only effect, the impact is limited.
  5. **L1080 (Unnecessary re-render trigger):** `freshnessEvaluationNow` is set via `Date.now()` inside a timeout. Every time a price becomes stale, a state update triggers a re-render of every card. For a list with many symbols all going stale simultaneously, this could cause a thundering-herd re-render.
  6. **L1070–1071:** The fallback to `getCurrentLiveQuoteSnapshot(liveSymbol)` for paused rows reads from what appears to be a global/module-level cache. If this cache is not cleared on symbol removal, stale data could persist across watchlist edits.

---

- **Recommended Changes & Improvements:**
  1. Add `isDark` to the `useEffect` dependency array at L719, or restructure to use a derived `rotationKey` that changes when the palette changes.
  2. Replace `any` at L1278 with a concrete `LiveQuoteItem` interface.
  3. Consider batching `setFreshnessEvaluationNow` calls across cards (e.g., via a shared timer at the list level) to avoid individual card re-renders when many symbols go stale simultaneously.
  4. Add a comment or mechanism to ensure `getCurrentLiveQuoteSnapshot` cache is invalidated when a symbol is removed from the watchlist.
  5. Consider extracting the repeated `!isSimpleMode ? ... : null` pattern (L908, L956) into a reusable sub-component to reduce duplication between skeleton and real card rendering.


---
<!-- chunk:m12-c014 in=10510 out=3067 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 1301–1950 of 6025)

- **Purpose:** This segment renders individual quote card rows (bid/ask, change percentage, volume, spread, low/high), an edit-mode row for watchlist reordering/removal, a legacy "Add Asset" modal picker with searchable symbol list, and type definitions for a folder-based "Add Symbol" tree UI modeled after MT5's instrument classification.
- **Why We Use It:** These components form the primary interactive surface of the Quotes feature. The quote card is the core trading-terminal UI element displayed in a FlatList; the edit row enables watchlist management; the legacy modal is a fallback symbol picker. The folder-type definitions lay groundwork for a hierarchical symbol-browser screen replacing the legacy flat list.
- **Line-by-Line & Comment Walkthrough:**
  - **L1301–1307:** Defines theme-aware color constants for card chrome: `cardBorder`, `primaryText`, `mutedText`, `secondaryText`. Comments explain that card surfaces use a fixed light/dark palette (`#FFFFFF`/`#1E1E1E`) independent of quote freshness or tick direction. Uses ternary branching on `isDark` to select between `QUOTES_DARK_*` constants and `T.*` theme values.
  - **L1309–1310:** Computes `hasDelayedPrice` — true when there is data but the freshness status is not `'live'`. This flag suppresses directional carets and indicates stale/delayed pricing to the user.
  - **L1312–1320:** Extracts display values: `displaySymbol` via `pairLabel()` (formats raw symbol to user-friendly name like "EUR/USD"), `quotePriceDigits` via `resolveQuoteDisplayDigits()` (resolves decimal precision from symbol, bid, digits, and point), and `pct` via `formatBackendDailyChange()` (formats percentage change string like "+0.25%").
  - **L1322–1338:** Computes `bidDirection` and `askDirection` — `'up'`, `'down'`, or `'neutral'` — by comparing current bid/ask to `prevBid`/`prevAsk`. Falls back to `'neutral'` when no previous value exists (first tick).
  - **L1340–1357:** Determines `bidColor` and `askColor`: muted grey when no data, green (`POSITIVE`) on upward tick, red (`NEGATIVE`) on downward tick, or the daily change color (`color`) when neutral. Uses cascading ternary operators.
  - **L1359–1367:** Computes caret visibility (`showBidCaret`, `showAskCaret`) — only shown for live prices when direction changed or on first price. Computes caret direction (`bidCaret`, `askCaret`) — uses tick direction if non-neutral, otherwise falls back to daily change direction (`isUp`).
  - **L1369–1387:** Pre-formats all display strings once per tick: `bidText`, `askText` (placeholder `'--'` when no data), `lowText`/`highText` (only in Advanced mode with positive values), `volLabelText`/`spreadLabelText` (i18n translations), `volDisplayText`/`spreadDisplayText` (formatted numbers). Computes `availableSymbolColWidth` and `estimatedMetaRowWidth` to determine if `shouldFitMetaRow` (font-size auto-shrinking) is needed. The width estimation at L1386 uses a rough heuristic: character count × 6.6 pixels.
  - **L1389–1416:** Returns the `Pressable` card wrapper. Applies conditional styles: simple mode, dark/light shadow (platform-aware: skipped on iOS), plain rows for iOS, press feedback (with/without shrink animation). `unstable_pressDelay` prevents scroll-triggered false presses on iOS. Handlers for `onPress`, `onLongPress` (260ms delay), `onPressIn`, `onPressOut`, `onTouchMove`.
  - **L1417–1427:** Conditionally renders an `Animated.View` overlay for dynamic card background color interpolation when `isStaticCardBackground` is false.
  - **L1429–1477:** Left column layout: symbol name with `adjustsFontSizeToFit` (triggered at >10 chars), daily change pill (Advanced mode only) with color based on `noData`, volume and spread on a single line with `ellipsizeMode="tail"` and font-shrinking capability.
  - **L1480–1563:** Right side: BID and ASK price blocks side by side. Each block contains a label with optional directional caret icon (`caret-up`/`caret-down`), the price value with conditional font-shrinking for 9+ character prices, and optionally the daily low/high (`L:`/`H:` prefix). Comments note the 84pt column width fits standard prices natively; CoreText shrinking only engages for extreme cases.
  - **L1568:** Closes the memoized quote card component.
  - **L1570–1575:** Comment block describes the edit-mode row: shows a red minus button for removal, up/down arrows for reordering. Notes that drag-to-reorder is not implemented; arrows are used instead.
  - **L1576–1663:** `EditQuoteRow` component. Accepts props: `symbol`, `index`, `total`, `T`, `isDark`, `cardBackground`, `onRemove`, `onMoveUp`, `onMoveDown`. Renders a card with a red `remove-circle` icon button on the left, the symbol name (formatted via `fmt.symbol()`), and two arrow buttons (chevron-up/chevron-down circles) on the right. Move-up is disabled at `index === 0`; move-down is disabled at `index === total - 1`. Disabled state shown via `opacity: 0.3`.
  - **L1665–1669:** Comment block and JSDoc for `LegacyAddSymbolModal`: describes it as an older, simpler flat searchable list of broker symbols, superseded by the full-screen "Add symbol" screen.
  - **L1670–1693:** `LegacyAddSymbolModal` component signature with `any` typing. Uses `useMarketSymbols(visible)` hook (conditional fetch only while modal is open), `useTranslation()` for i18n, local `query` state for search filtering, and `existingBasesSet` (memoized Set of lowercased existing symbols for O(1) "already added?" lookups). Comments explain the set was used instead of filtering because filtering emptied the picker when the initial seed populated the watchlist with all backend symbols.
  - **L1696–1706:** Computes `available` symbols via `useMemo`: filters `apiSymbols` by trimmed lowercase query. Returns `null` when `visible` is false.
  - **L1708–1731:** Renders the modal backdrop (semi-transparent dark overlay) and a bottom panel (80% height, 430px max-width on web, rounded top corners, border). Uses `palette.shellBg`/`shellBorder` for theming.
  - **L1733–1763:** Header section with "Add Asset" title and a `FastPressable` close button with `latencyLabel` for performance instrumentation.
  - **L1765–1783:** Search bar with `TextInput` (`autoCapitalize="characters"` for symbol names), conditional placeholder text based on `isLoading` state.
  - **L1785–1854:** `FlatList` with `keyboardShouldPersistTaps="always"`, tuned rendering (`initialNumToRender: 10`, `maxToRenderPerBatch: 8`, `windowSize: 5`). Each row shows the symbol name, a status note ("Already in your watchlist" vs "Add to live quotes desk"), and a conditional icon (checkmark for added, plus for available). Already-added rows have `opacity: 0.55` and the press handler is guarded with `if (!alreadyAdded)`.
  - **L1856–1893:** `ListEmptyComponent` shows "Fetching markets..." while loading or "No matching assets available." Otherwise. Platform branching: web renders as absolute-positioned overlay with `zIndex: 1000`; native uses `Modal` with `animationType="none"` and `OVERLAY_MODAL_PROPS` spread, with `onRequestClose` for Android back button.
  - **L1895–1924:** Type definitions for the Add Symbol tree: `AddSymbolLeafCategory` (6 categories matching MT5), `AddSymbolFolderKey` (5 folder keys + leaf categories), `SymbolKind` (6 instrument types), `AddSymbolFolderRow` (folder metadata with symbols array and added count), `AddSymbolListItem` (union of string or folder row), `AddSymbolFolderLogoMeta` (icon name and optional size).
  - **L1926–1950:** `ADD_SYMBOL_FOLDER_LOGO_META` constant: maps folder keys to Ionicons — `root`→`home`, `quotes`→`stats-chart`, `forex`→`earth`, `metals`→`diamond`, `commodities`→`flame`, `cryptocurrenciesMtt`→`logo-bitcoin` (size 24), `forexMarket`→`earth`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None explicitly in this slice. The `useMarketSymbols(visible)` hook at L1680 is an indirect consumer of a backend API for fetching broker symbol lists, but the endpoint definition is not in this segment.

- **Strengths:**
  - Lines 1369–1381: Pre-formatting all display strings once per tick reduces redundant `formatBackendPrice` calls, improving rendering performance in large watchlists.
  - Lines 1310, 1361–1367: Thoughtful separation of delayed/stale data handling from live data, with clear visual indicators (carets only on live data).
  - Lines 1439, 1467, 1501–1504: Systematic use of `adjustsFontSizeToFit` with conditional triggering thresholds prevents text overflow on narrow screens without unnecessary font shrinking in normal cases.
  - Lines 1408–1409: `unstable_pressDelay` correctly addresses iOS scroll-vs-tap gesture conflict.
  - Lines 1691–1693: `existingBasesSet` as a `Set` provides O(1) lookup performance for the "already added" check, with a clear comment explaining the design decision over filtering.
  - Lines 1788–1791: Well-tuned FlatList rendering parameters balance initial render speed with scrolling smoothness.

- **Issues, Bugs & Risks:**
  - **L1576–1599:** `EditQuoteRow` is typed with `ThemeColors` and `AnimatedColorValue` but `cardBackground` as `AnimatedColorValue` may not be an animatable React Native style value on all platforms — verify Expo compatibility.
  - **L1670:** `LegacyAddSymbolModal` is typed with `any` for its props, defeating TypeScript safety. Should be properly typed with an interface.
  - **L1665–1666:** Comment explicitly states "Nothing in the app uses it now" — this is dead code that increases bundle size and maintenance burden.
  - **L1386:** The meta-row width estimation `(chars) * 6.6` is a rough heuristic that may be inaccurate for proportional fonts, potentially causing unnecessary font shrinking or text overflow.
  - **L1780:** `outlineStyle: 'none'` cast as `any` suggests a platform-specific workaround; may break on React Native version upgrades.
  - **L1804:** The `onPress` guard `if (!alreadyAdded) onAdd(sym)` silently does nothing for already-added items without visual feedback beyond the opacity reduction. A brief haptic or toast could improve UX clarity.
  - **L1634:** `T.down` for the remove button color is a theme token for price decline (red), which semantically may not represent "danger/destructive action" in all theme configurations.
  - **L1903–1905:** `AddSymbolFolderKey` includes both `'quotes'` and `'forexMarket'` which may overlap with `'forex'` — potential for duplicate folder entries in the tree.

- **Recommended Changes & Improvements:**
  - Remove `LegacyAddSymbolModal` entirely if confirmed unused, or gate it behind a feature flag to prevent accidental bundle inclusion.
  - Replace `any` prop typing on `LegacyAddSymbolModal` with a concrete interface, even if the component is legacy.
  - Consider using `Intl.NumberFormat` or a measured-width utility instead of the `chars * 6.6` heuristic for meta-row width estimation.
  - Add a visual feedback mechanism (e.g., brief shake animation or inline tooltip) when the user taps an already-added symbol row.
  - Add unit tests for `bidDirection`/`askDirection` logic at L1322–1338 to verify edge cases (e.g., bid === prevBid with non-null prevBid correctly returns `'neutral'`).
  - Validate that `ADD_SYMBOL_FOLDER_LOGO_META` covers all `AddSymbolFolderKey` values exhaustively — if a new key is added to the union type but not to the record, TypeScript should catch this, but a runtime assertion could provide an extra safety net.


---
<!-- chunk:m12-c015 in=11295 out=2816 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 1951–2600 of 6025)

- **Purpose:** This segment defines the symbol classification system, folder navigation model, theme palette, and React UI components for the "Add Symbol" screen within the Quotes feature. It provides the infrastructure for categorizing broker symbols (forex, metals, crypto, commodities, indices, other), rendering folder rows and individual symbol rows with add/checkmark buttons, and the `AddSymbolModal` component that allows users to browse and add symbols to their watchlist.

- **Why We Use It:** This segment is essential for the Quotes feature's symbol management UI. The classification system (`classifyCleanSymbol`, `classifyMarketSymbol`) automatically categorizes broker symbols into logical groups, enabling folder-based browsing similar to MT5's desktop interface. The caching layer (`classifiedMarketSymbolCache`, `describedMarketSymbolCache`) prevents redundant re-computation during list rendering. The `AddSymbolModal` component provides the user-facing interface for symbol selection, with platform-specific animation handling and theme support.

- **Line-by-Line & Comment Walkthrough:**

  - **L1951–1960:** Defines the `ADD_SYMBOL_FOLDER_LOGO_META` object with icon configurations for different folder types. Each folder key maps to an icon name: `indices` uses 'bar-chart', `metalsMtt` uses 'diamond', and `other` uses 'apps'. This metadata drives the folder icon rendering.

  - **L1962–1985:** Defines `AddSymbolFolderLogo`, a UI component that renders the rounded square with folder icon at the left of each folder row. Takes `folderKey` and `isDark` as props. The component looks up the icon metadata from `ADD_SYMBOL_FOLDER_LOGO_META` and renders a `View` with theme-aware background/border colors and an `Ionicons` component. Background is `rgba(148,163,184,0.12)` in dark mode or `#F8FAFC` in light mode. The icon size defaults to 23 unless overridden by `meta.iconSize`. Icon colors are `#E5E7EB` (dark) or `#111827` (light).

  - **L1987–1992:** Defines `FX_CODES` as a `Set` containing 24 currency codes: AUD, BRL, CAD, CHF, CNH, CZK, DKK, EUR, GBP, HKD, HUF, ILS, INR, JPY, MXN, NOK, NZD, PLN, RUB, SEK, SGD, TRY, USD, ZAR. These represent valid forex currencies.

  - **L1994–2020:** Defines `CURRENCY_NAMES` as a `Record<string, string>` mapping currency codes to full names (e.g., 'AUD' → 'Australian Dollar', 'USD' → 'US Dollar'). Used in descriptions like "Euro vs US Dollar".

  - **L2022–2027:** Defines `CRYPTO_CODES` as a `Set` containing 19 crypto coin codes: ADA, ALGO, ATOM, AVAX, BCH, BNB, BTC, DOGE, DOT, ETH, FIL, LINK, LTC, MATIC, NEAR, SOL, UNI, XLM, XRP.

  - **L2029–2049:** Defines `CRYPTO_NAMES` as a `Record<string, string>` mapping crypto codes to full names (e.g., 'BTC' → 'Bitcoin', 'ETH' → 'Ethereum'). Used in crypto symbol descriptions.

  - **L2051–2057:** Defines `METAL_NAMES` for 3-letter metal codes: XAG (Silver), XAU (Gold), XPD (Palladium), XPT (Platinum). These are standard ISO codes for precious metals.

  - **L2059–2064:** Defines `METAL_ALIASES` for word-based metal names: GOLD, SILVER, PALLADIUM, PLATINUM. Handles brokers that use descriptive names instead of 3-letter codes.

  - **L2066–2068:** Defines `QUOTE_ASSET_CODES` array: ['USDT', 'USD', 'EUR', 'GBP', 'JPY', 'BTC', 'ETH']. Used to split crypto symbols like "BTCUSDT" into asset (BTC) and quote currency (USDT).

  - **L2070–2081:** Defines `QUOTES_CATEGORY_DEFS` array specifying folder order: commodities, cryptocurrenciesMtt, forexMarket, indices, metalsMtt, other. The 'other' category is a catch-all for unrecognized broker symbols, hidden when empty.

  - **L2083–2095:** Defines `ADD_SYMBOL_FOLDER_LABELS` as a `Record<AddSymbolFolderKey, string>` mapping folder keys to display labels. Root has empty string (no title), other folders have human-readable labels like 'Forex', 'Metals MTT', etc.

  - **L2097–2100:** Defines `stripTransportSuffix` function that cleans broker symbol names by: trimming, uppercasing, removing slashes/spaces, and removing any suffix starting with dot, underscore, or dash. Example: "EURUSD.pro" → "EURUSD".

  - **L2102–2105:** Defines `stripLegacySuffix` function that removes a trailing 'M' from symbols longer than 3 characters. Example: "EURUSDM" → "EURUSD". Handles broker account naming conventions.

  - **L2107–2117:** Defines `splitQuotedAsset` function that splits crypto symbols into asset and quote currency. Iterates through `QUOTE_ASSET_CODES`, checking if symbol ends with a known quote currency. Returns `{ asset, quote }` object or `null` if no match found.

  - **L2119–2131:** Defines `resolveMetalName` function that identifies metal symbols. First tries 3-letter code at start (XAU, XAG, XPD, XPT) using `METAL_NAMES`, then falls back to word aliases (GOLD, SILVER, etc.) using `METAL_ALIASES`. Returns metal name or `null`.

  - **L2133–2172:** Defines `classifyCleanSymbol` function that determines instrument kind based on symbol pattern. Checks run in order: (1) Forex - exactly 6 letters with both halves being known FX codes; (2) Metal - starts with metal code or alias; (3) Crypto - uses `isCryptoSymbol()` from shared domain, or fallback to `splitQuotedAsset()` + `CRYPTO_CODES`; (4) Commodity - contains oil/brent/WTI/gas/coffee/etc keywords; (5) Index - contains digit or known index words (DAX, DOW, NASDAQ, etc.); (6) Default to 'other'.

  - **L2174–2180:** Defines `resolveSymbolAnalysisBase` function that creates the clean base name for classification. Applies `stripTransportSuffix`, then conditionally applies `stripLegacySuffix` only if the direct classification returns 'other'. This preserves real names ending in 'M' while cleaning broker suffixes.

  - **L2182–2199:** Defines `classifiedMarketSymbolCache` as a `Map<string, SymbolKind>` and `classifyMarketSymbol` function that caches classification results. Clears cache when size exceeds 4,000 entries to prevent memory leaks. Uses `resolveSymbolAnalysisBase` to get the clean base before classification.

  - **L2201–2260:** Defines `describedMarketSymbolCache` and `describeMarketSymbol` function that generates human-readable descriptions. Forex: "Euro vs US Dollar". Metal: "Gold vs US Dollar" or "Gold Spot". Crypto: "Bitcoin / US Dollar" or "<name> Instrument". Commodity: "CFD based on spot on UK Oil" or "Commodity CFD". Index: "Cash index CFD". Default: "<name> Instrument". Uses same cache clearing strategy as classification cache.

  - **L2262–2273:** Defines `getAddSymbolParentFolder` function that determines Back button navigation. Root has no parent (returns null). Forex/Metals go back to 'quotes'. Quotes is top-level. All category folders go back to 'quotes'.

  - **L2275–2280:** Defines `getAddSymbolBreadcrumb` function that returns breadcrumb path array. Root returns empty array. Forex/Metals/Quotes return `[folder]`. Other categories return `['quotes', folder]`.

  - **L2282–2299:** Defines `AddSymbolPalette` type with 14 color properties: screenBg, headerBorder, searchBg, searchBorder, rowBg, rowBorder, rowPressed, iconBg, chipBg, chipBorder, chipText, mutedText, actionBg, actionText, actionAddedBg. Encapsulates all theme colors for the Add Symbol screen.

  - **L2301–2342:** Defines `getAddSymbolPalette` function that returns theme-specific color palettes. Dark theme uses constants like `QUOTES_DARK_BACKGROUND`, `QUOTES_DARK_SURFACE`, etc. Light theme uses hardcoded colors like `#F2F4F8` for background, `#FFFFFF` for surfaces, `#1D4ED8` for accent text.

  - **L2344–2353:** Defines `SYMBOL_KIND_META` record mapping each `SymbolKind` to visual metadata. Each kind has: label (FX, METAL, CRYPTO, CFD, INDEX, SYMBOL), accent color, and tint colors for dark/light modes. Forex uses blue (#2563EB), Metal uses amber (#D97706), Crypto uses purple (#7C3AED), etc.

  - **L2355–2356:** Defines `addSymbolListKeyExtractor` helper function that extracts a unique key from list items, handling both string items and objects with `key` property.

  - **L2358–2421:** Defines `AddSymbolFolderRowItem` React.memo component that renders a folder row. Takes `item`, `isDark`, `T`, `addPalette`, and `onSelectFolder` props. Uses `useTranslation()` for i18n. Shows folder logo, title, symbol count, and "added/total" pill. Disabled state has 0.52 opacity. Press handling uses platform-specific delays: 95ms on iOS, 0ms on other platforms.

  - **L2423–2500:** Defines `AddSymbolRow` React.memo component that renders individual symbol rows. Takes `item`, `alreadyAdded`, `isDark`, `T`, `addPalette`, and `onAdd` props. Shows symbol name with classification pill (using `SYMBOL_KIND_META`), description, and action button. Already-added symbols show checkmark with `T.trading.profit` color; new symbols show 'add' icon.

  - **L2502–2512:** Defines `AddSymbolModal` component documentation comment. Explains two modes: hosted (always-mounted, instant open) and not-hosted (native Modal with slide-up animation). Describes the MT5-like folder browsing interface.

  - **L2513–2535:** Defines `AddSymbolModal` component signature with props: `visible`, `onClose`, `onAdd`, `T`, `isDark`, `existingSymbols`, `cardBackground`, `hosted`, `prewarmed`. Props include optional `cardBackground` (accepted but unused), `hosted` flag, and `prewarmed` flag for optimization.

  - **L2536–2556:** Defines modal state: `useTranslation()`, `useSafeAreaInsets()`, `query` state for search text, `folder` state initialized to 'quotes', `apiSymbols` from `useMarketSymbols(visible)` hook, `addPalette` via `useMemo`, and animation refs: `sheetTranslateY`, `sheetOpacity`, `folderTranslateX`, `folderOpacity`.

  - **L2558–2600:** Defines `prevFolderRef` for slide direction tracking and `useEffect` for reset/opening animation. Hosted mode: when closed, resets folder to 'quotes' and clears query; sets animation values to final state (0 translate, 1 opacity). Modal mode closed: resets to initial invisible state (28px translate, 0 opacity). Modal mode opening: starts at 'quotes' folder with empty query, animates slide-up 28px and fade-in using `Animated.parallel` with cubic easing over 195ms duration, native driver enabled.


---
<!-- chunk:m12-c016 in=10434 out=4782 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 2601–3250 of 6025)

- **Purpose:** This file slice implements the core UI of the "Add Symbol" modal/host layer within the Quotes feature of the RTX5 mobile trading terminal. It manages folder-based symbol browsing (Forex, Metals, Quotes categories), search filtering, animation transitions, breadcrumb navigation, and dual presentation modes (hosted layer vs. standalone modal). It also exports `QuotesAddSymbolHost` — an always-mounted, prewarmed host layer that provides instant show/hide of the Add Symbol screen using native props manipulation and external store subscription patterns.

- **Why We Use It:** This pattern exists to deliver a sub-perceptual open experience for the Add Symbol picker. By maintaining a prewarmed hidden view with `useSyncExternalStore` and `setNativeProps` for visibility toggling, the app avoids re-creating a modal from scratch on every tap — critical for low-memory mobile devices where modal creation is expensive. The folder/symbol grouping and search system lets users efficiently navigate hundreds of broker symbols through a categorized tree rather than a flat list.

- **Line-by-Line & Comment Walkthrough:**

  - **L2601–2606:** Continues a previously-started `Animated.parallel` sequence: `toValue: 1`, `duration: 150`, `easing: Easing.out(Easing.quad)`, `useNativeDriver: true`. This is part of an entry animation (likely opacity/scale) for a sheet or panel. The `useNativeDriver` flag offloads animation to the native thread for smooth 60fps performance.

  - **L2608–2612:** Comment explains "Start the animation; the cleanup stops it." `anim.start()` kicks off the parallel animation. The returned cleanup function `() => anim.stop()` ensures the animation is cancelled if the component re-renders or unmounts before completion, preventing memory leaks and orphaned animation callbacks.

  - **L2614–2653:** A `useEffect` for the folder-change sideways slide animation. When `hosted` is true (L2617), it only records `prevFolderRef.current = folder` and resets `folderTranslateX` and `folderOpacity` to neutral values — no animation needed in hosted mode. When the folder actually changes and the screen is visible (L2626), it determines direction: `isGoingBack` is true when navigating to `'quotes'` or `'root'` (left-side entry), false otherwise (right-side entry). It sets initial offset (`-16` for back, `16` for forward) and opacity (`0.68`), then runs a parallel animation: `folderTranslateX` moves to 0 over 165ms with `Easing.out(Easing.cubic)`, and `folderOpacity` moves to 1 over 140ms with `Easing.out(Easing.quad)`. Both use native driver. Cleanup stops animation on re-render.

  - **L2655–2660:** `allSymbols` is a `useMemo` that calls `buildAddSymbolCatalog(apiSymbols, existingSymbols)` — builds the full catalog of symbols that can be added, combining broker-provided symbols with existing watchlist symbols. Memoized on `apiSymbols` and `existingSymbols`.

  - **L2662–2672:** `existingSymbolKeys` builds a `Set<string>` of lowercased symbol keys for O(1) "already added?" lookups. It applies both `stripTransportSuffix` (removes broker-specific suffixes like `.m`) and `resolveSymbolAnalysisBase` (gets the base analysis symbol) to each existing symbol, adding both forms to the set. This handles broker naming variations.

  - **L2674–2680:** `isSymbolAdded` is a `useCallback` that checks if a given symbol exists in `existingSymbolKeys` using either the stripped transport suffix or the analysis base form. This bidirectional check prevents duplicate entries regardless of naming convention differences.

  - **L2682–2708:** `groupedSymbols` is a `useMemo` that categorizes all symbols into exactly one of six category buckets: `commodities`, `cryptocurrenciesMtt`, `forexMarket`, `indices`, `metalsMtt`, `other`. Uses `classifyMarketSymbol` to determine category, with fallback to `'other'` for unrecognized symbols — ensuring no broker symbol silently disappears.

  - **L2710–2714:** `quoteBranchSymbols` flattens all symbols from the `QUOTES_CATEGORY_DEFS` definitions into a single deduplicated array via `new Set` + `Array.from`. This represents the union of all category symbols shown under the "Quotes" aggregate view.

  - **L2716–2724:** `currentScopeSymbols` determines which symbols are visible based on the current folder navigation state. Root shows all, `'forex'` shows forex market, `'metals'` shows metals, `'quotes'` shows the quote branch union, and category folders show their respective grouped symbols.

  - **L2726–2737:** `visibleSymbols` filters `currentScopeSymbols` by the search query. If query is empty, all scope symbols are shown. Otherwise, symbols are filtered by matching against both the formatted symbol label (`fmt.symbol`) and the `describeMarketSymbol` description, both lowercased for case-insensitive matching.

  - **L2739–2743:** `countAdded` is a `useCallback` that reduces over a symbol array, counting how many are already in the watchlist via `isSymbolAdded`. Used for the counter pill in the header.

  - **L2745–2779:** `folderRows` is a `useMemo<AddSymbolFolderRow[]>` that determines what folder rows to display. When searching (`query.trim()` is truthy), returns empty array (show symbols instead). At root level, returns Forex, Metals, and Quotes folder rows with their symbol counts. Inside the Quotes folder, returns category subfolder rows (filtering out 'other' if empty to maintain the 5-folder layout). Category folders return empty (they hold symbols, not sub-folders).

  - **L2781–2786:** `shouldShowSymbols` is true when searching or inside a category folder (not root, not quotes). `listData` is either the filtered `visibleSymbols` or `folderRows` depending on `shouldShowSymbols`.

  - **L2788–2795:** Header details: `breadcrumb` from `getAddSymbolBreadcrumb`, `parentFolder` from `getAddSymbolParentFolder`, `activeFolderLabel` (localizable folder name), and `activeScopeAdded` (count of added symbols in current scope via `countAdded`).

  - **L2797–2798:** `addSymbolIosScrollPauseHandlers` — a hook that pauses background live quote commits on iOS while the user is scrolling the Add Symbol catalog, preventing jank during scroll interactions.

  - **L2800–2803:** `handleSelectAddSymbolFolder` — callback that navigates to a new folder and clears the search query. Wrapped in `useCallback` with empty deps (stable reference).

  - **L2805–2831:** `renderAddSymbolItem` — a `useCallback` that renders either an `AddSymbolFolderRowItem` (for folder objects) or an `AddSymbolRow` (for string symbol items). Distinguishes by `typeof item !== 'string'`. Passes dark mode, theme tokens, palette, and handlers as props. Deps include all rendering dependencies.

  - **L2833–2848:** `addSymbolListEmptyComponent` — a memoized empty state view showing a search icon and text. Differentiates between "Fetching markets..." (loading with no data) and "No matching assets available" (empty search results). Uses `addPalette` colors and `T.textMuted`.

  - **L2850–2861:** `handleHeaderBack` — dismisses keyboard, then navigates to parent folder (clearing search) if available, otherwise calls `onClose()` to dismiss the entire modal. `useCallback` depends on `onClose` and `parentFolder`.

  - **L2863–2873:** Android hardware back button handling. When the screen is hosted and visible, subscribes to `'hardwareBackPress'` event via `BackHandler`. The handler calls `handleHeaderBack()` and returns `true` to indicate the press was consumed. Cleanup removes the subscription.

  - **L2875–2876:** Early return of `null` when the screen is not visible AND (not hosted OR not prewarmed) — prevents rendering unnecessary content when the modal is closed and not kept in a ready state.

  - **L2878–2894:** The main content `Animated.View` — full-screen container with safe-area padding (`Math.max` for top/bottom), dynamic opacity (`sheetOpacity` when not hosted, 1 when hosted), and translateY transform (only when not hosted, for modal slide-in effect).

  - **L2895–2912:** Header row with a `FastPressable` back button. Uses `activateOnPressIn` and `activateOnTouchStart` for zero-latency response. `latencyLabel="quotes.addSymbol.back"` for performance instrumentation. `hitSlop={12}` extends touch target. Pressed state changes background color.

  - **L2914–2920:** Title block showing "Add symbol" text and the active folder label as a subtitle with `numberOfLines={1}`.

  - **L2922–2932:** Counter pill showing `activeScopeAdded/currentScopeSymbols.length` — e.g., "5/42" — with styled chip background and border colors from the palette.

  - **L2935–2967:** Search row with icon, `TextInput` (auto-capitalize characters, no auto-correct for symbol names), and a clear button. The clear button is disabled when query is empty and uses `FastPressable`-style props for instant response. Placeholder changes between "Loading assets..." and "Find symbols" based on loading state.

  - **L2969–3034:** Horizontal breadcrumb `ScrollView` with `keyboardShouldPersistTaps="always"` to allow chip taps while keyboard is open. Contains a home chip (navigates to 'quotes' folder, clears search) and dynamic breadcrumb chips from the `breadcrumb` array. Each chip is a `Pressable` with platform-specific `activateOnPressIn` (disabled on iOS to avoid conflict with system gestures). Active folder chip is highlighted with different background/border colors. Chevron separators between chips.

  - **L3036–3069:** `Animated.View` wrapper for the FlatList, applying folder-level opacity and translateX transforms (only when not hosted). The `FlatList` uses `listData` as data source, `addSymbolListKeyExtractor` for keys, `keyboardShouldPersistTaps="always"`, `canCancelContentTouches` on iOS, dynamic `initialNumToRender`/`maxToRenderPerBatch`/`windowSize` (14/14/5 when visible, 3/3/2 when prewarmed/hidden — saves work for hidden screens), `removeClippedSubviews` on Android for memory savings, and custom `contentContainerStyle` with safe-area bottom padding.

  - **L3073–3094:** Conditional return logic: if `hosted`, returns content directly (host layer covers screen). If web, wraps in absolute-fill `View` with `zIndex: 1000`. Otherwise (native without host), wraps in a `Modal` with `animationType="none"` and `OVERLAY_MODAL_PROPS`, with `onRequestClose` mapped to `handleHeaderBack`.

  - **L3095:** Closes the `AddSymbolModal` component definition (likely wrapped in `React.memo` or `React.forwardRef` above line 2601).

  - **L3097–3124:** `quotesAddSymbolHostStyles` — `StyleSheet.create` definitions for the host layer. `hostRoot`: absolute fill, elevation 44, zIndex 44. `layer`: absolute fill, transparent background. `layerHidden`: elevation 0, opacity 0, zIndex 0. `layerVisible`: elevation 45, opacity 1, zIndex 45. The 1-unit elevation difference between hidden (0) and visible (45) ensures proper layer ordering.

  - **L3126–3131:** JSDoc comment explaining `QuotesAddSymbolHost`: an always-mounted full-screen layer placed once in the app root. Showing it flips visibility without creating new native windows, avoiding redrawing the busy Quotes list.

  - **L3132–3134:** Component declaration: `React.memo(function QuotesAddSymbolHost()`. Uses `useRef` for `layerRef` to get direct native view access for imperative visibility changes.

  - **L3136–3142:** `useSyncExternalStore` subscribes to `quotesAddSymbolHostController` — an external store that manages add-symbol visibility state. The triple pattern (subscribe, getSnapshot, getServerSnapshot) is the standard external store integration in React 18+, with `getSnapshot` used for both client and server snapshot.

  - **L3144–3146:** `prewarmed` state boolean, `active` derived from `snapshot.visible` — controls whether the hidden screen content is rendered.

  - **L3148–3152:** `useActiveOrDeferredThemeMode(active, 440)` — defers theme updates by 440ms when the layer is hidden, preventing unnecessary re-renders during theme switches that happen while the user isn't looking at the Add Symbol screen.

  - **L3154–3158:** State connections: `quoteSymbols` (saved watchlist), `addQuoteSymbol` (local add action), `isLoggedIn` (login state), `serverAdd` (server mutation for adding to watchlist). All from `useUserPreferences` store and `useAddToWatchlistMutation`.

  - **L3160–3168:** Prewarm effect: schedules idle work 320ms after mount to set `prewarmed=true`, but only if `shouldConserveDeviceMemory()` is false (skips prewarming on 2GB-class devices). Uses `scheduleIdleWork` for deferred execution during idle periods.

  - **L3170–3178:** Memory pressure listener effect: registers for OS memory warnings. On `'memoryWarning'` or `'background'` reasons, if the host is not visible, resets `prewarmed` to false to release the hidden React tree and free memory.

  - **L3180–3189:** `writeVisibilityNow` — imperative native visibility setter using `setNativeProps` on the layer ref. Sets `accessibilityElementsHidden`, `importantForAccessibility`, `pointerEvents`, and `style` directly on the native view without React reconciliation — achieves zero-latency show/hide.

  - **L3191–3196:** Registers `writeVisibilityNow` with the controller via `registerVisualApplier`, so the controller can trigger visibility changes synchronously at the moment of tap without waiting for React state updates.

  - **L3198–3204:** Interaction lifecycle handler: on `'resume'` phase (app foreground), re-asserts native `pointerEvents` and opacity via `writeVisibilityNow` to fix stale iOS Fabric `nativeProps_DEPRECATED` issues that could leave the host blocking touches after backgrounding.

  - **L3206–3210:** `handleClose` callback: dismisses keyboard and calls `hideQuotesAddSymbolHost()` to hide the layer via the controller.

  - **L3212–3219:** `handleAddSymbol` callback: adds symbol to local watchlist immediately via `addQuoteSymbol(symbol)`, then conditionally calls `serverAdd(symbol)` if logged in — optimistic local update with background server sync.

  - **L3221–3250:** Render output: outer `View` with `pointerEvents="box-none"` (allows touches to pass through to app content below, except on the layer itself). Inner layer `View` with `collapsable={false}` (prevents React from merging it into parent, ensuring stable ref identity), conditional `pointerEvents`, accessibility props, and style based on `active` state. Conditionally renders `AddSymbolModal` when `active || prewarmed` — passes `hosted`, `prewarmed`, `visible`, `onClose`, and `onAdd` props.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. The actual server call is delegated to `useAddToWatchlistMutation()` which is defined elsewhere. This slice is purely UI rendering and local state management.

- **Strengths:**
  1. **L3132–3196:** Excellent use of `useSyncExternalStore` + `setNativeProps` pattern for zero-latency visibility toggling — avoids React reconciliation overhead on every open/close.
  2. **L3160–3178:** Sophisticated memory management with device capability detection (`shouldConserveDeviceMemory`) and OS pressure listeners to release prewarmed content under memory pressure.
  3. **L3198–3204:** Defensive handling of iOS Fabric stale native props on app resume — prevents touch-blocking bugs that are hard to reproduce.
  4. **L2682–2708:** Exhaustive symbol categorization with fallback to `'other'` ensures no broker symbol is lost.
  5. **L2797–2798:** iOS scroll pause handlers prevent live quote updates from causing jank during scroll.
  6. **L3058–3061:** Dynamic `initialNumToRender`/`windowSize` based on visibility state reduces work for prewarmed but hidden screens.
  7. **L3221–3226:** `pointerEvents="box-none"` on the host root allows underlying content to remain interactive.

- **Issues, Bugs & Risks:**
  1. **L2629:** `isGoingBack` checks `folder === 'quotes' || folder === 'root'` but `folder` could be a category key like `'forex'` — the logic correctly routes all non-quotes/non-root folders as "going deeper" (right entry), which is correct behavior.
  2. **L2867–2869:** The `BackHandler` subscription captures `handleHeaderBack` which depends on `parentFolder` and `onClose`. If these change after the effect runs but before the effect re-subscribes, there's a brief window where the old handler is used. However, the dependency array `[handleHeaderBack, hosted, visible]` should trigger re-subscription on changes.
  3. **L3162–3168:** The prewarm effect has `[prewarmed]` as dependency but calls `setPrewarmed(true)` inside — this creates a self-referencing effect that runs once (when prewarmed transitions from false to true) but the `shouldConserveDeviceMemory()` check at L3163 could return different values over time without re-triggering the effect.
  4. **L3171–3178:** `registerMemoryPressureListener` is called with `[]` deps but accesses `quotesAddSymbolHostController.getSnapshot()` inside — this is correct since the controller is a module-level singleton, not a React dependency.
  5. **L2949:** `placeholderTextColor` uses `isDark` directly instead of `addPalette` — potential inconsistency if palette changes override the theme detection.
  6. **L3244:** The condition `active || prewarmed` means the `AddSymbolModal` content stays mounted even after closing (when `prewarmed` is true), which is the intended behavior for fast re-open but means the component tree is never truly unmounted unless memory pressure triggers `setPrewarmed(false)`.

- **Recommended Changes & Improvements:**
  1. **L3162–3168:** Add `shouldConserveDeviceMemory` to the dependency array or use a ref to capture it at mount time, preventing potential stale closure issues if device memory state changes.
  2. **L2949:** Consider using `addPalette` for placeholder text color instead of direct `isDark` check, for consistency with the rest of the palette-driven theming.
  3. **L3233:** `collapsable={false}` is deprecated in newer React Native versions in favor of `react-native-essential-alerts` patterns or `removeClippedSubviews` alternatives. Verify compatibility with current RN version.
  4. **L2712:** The `new Set()` + `Array.from()` pattern for deduplication in `quoteBranchSymbols` is correct but could be expensive for very large symbol catalogs (>1000 symbols). Consider benchmarking with real broker catalogs.
  5. **L3193–3196:** The effect returns the result of `registerVisualApplier` — verify that this function returns a proper cleanup function, otherwise the registration will leak on re-renders.


---
<!-- chunk:m12-c017 in=11001 out=5084 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 3251–3900 of 6025)

- **Purpose:** This file segment contains the tail end of a conditional render block, the definition of `QuoteListRow` (a memoized row component for individual quote cards), and the core of `QuotesScreenInner` — the main screen component that orchestrates watchlist management, live price feed health, server-side watchlist synchronization, search functionality, and crypto fallback symbol dismissal. It is the heart of the Quotes/Watchlist feature in the RTX5 mobile trading terminal.

- **Why We Use It:** The screen uses extensive `React.memo`, `useSyncExternalStore`, `useMemo`, and `useCallback` patterns to minimize unnecessary re-renders during scroll and live tick updates. A visibility store (`QuoteRowVisibilityStore`) is used so `FlatList`'s `onViewableItemsChanged` only marks individual rows as visible/hidden rather than triggering a full parent re-render. Server-side watchlist mutations are fire-and-forget with in-flight deduplication, ensuring the Zustand local store remains the primary UI source of truth while persisting changes to the backend.

- **Line-by-Line & Comment Walkthrough:**

  - **L3251–3259:** Closes a conditional render block (`T={T}`, `isDark={isDark}`, `existingSymbols={quoteSymbols}`) followed by closing `</View>` tags and the end of a `React.memo` wrapper (`});`). This is the tail of a preceding component definition (likely an add-symbols or symbol-management sub-component).

  - **L3261–3263:** Comment block explaining that `QuoteListRow` is a memoized row-level visibility subscriber so FlatList's `onViewableItemsChanged` only re-renders the individual row entering/leaving the viewport instead of triggering a full-screen re-render mid-scroll.

  - **L3264–3304:** `QuoteListRow` is defined via `React.memo` with a function expression. It accepts a rich prop set: `visibilityStore`, `sym`, `index`, `feedSymbol`, theme props (`T`, `isDark`, `cardBackground`), `viewMode` (list/table/edit), feed state (`quoteStickyFeedActive`, `feedActionsAllowed`, `feedHealthReason`, `quoteFeedHealthStatus`), gesture handlers (`handleSymbolPressIn`, `handleSymbolPressOut`, `handleSymbolPressMove`, `handleSymbolTap`, `handleSymbolLongPress`), and layout/font props (`quoteCardLayout`, `fontScale`). The type annotation at L3284–3304 is a comprehensive inline type with 18 typed properties.

  - **L3305–3314:** `useState` initializes `visibleQuoteSymbols` from `visibilityStore.getVisibleSymbols()`. A `useEffect` subscribes to the store via `visibilityStore.subscribeSymbol(sym, callback)`, re-reading visible symbols on every store change. The cleanup function returned by the effect unsubscribes. Dependencies are `[sym, visibilityStore]`.

  - **L3316–3338:** Returns a `<QuoteCard>` with all the forwarded props. Notably, `liveUpdatesActive` is computed via `isQuoteRowLive(quoteStickyFeedActive, sym, index, visibleQuoteSymbols)` — only rows currently in the viewport AND within the sticky feed's active range get live updates. `suppressPressFeedback` is set to avoid double haptic feedback on mobile.

  - **L3340–3346:** JSDoc comment explaining `QuotesScreenInner`: `isScreenFocused` is true only while the Quotes tab is visible and login screens are not covering it. When false, live prices, server requests, and timers are turned off. The screen stays mounted while hidden for instant return.

  - **L3347:** `QuotesScreenInner` is defined with `React.memo`, accepting `{ isScreenFocused: boolean }`.

  - **L3348–3350:** `quoteVisibilityStore` is created once via `useMemo(() => createQuoteRowVisibilityStore(), [])` — an external visibility store updated by FlatList's `onViewableItemsChanged`.

  - **L3352–3357:** `handleViewableQuoteRowsChanged` is stored in a `.useRef().current` pattern (not `useCallback`) because FlatList does not allow this function to change across renders. It extracts symbols from `viewableItems` and calls `quoteVisibilityStore.setVisibleSymbols(symbols)`.

  - **L3359–3361:** `useWindowDimensions()` provides `width` and `fontScale`. `useSafeAreaInsets()` provides safe area edges.

  - **L3363–3367:** `quoteCardLayout` is memoized based on `[windowWidth, safeInsets.left, safeInsets.right, fontScale]`. It computes card column widths from usable width minus insets and font scale via `resolveQuoteCardLayout`.

  - **L3369–3370:** `stackedQuoteLayout` extracted from `quoteCardLayout.stacked` — true when screen is too narrow and prices go under the symbol name.

  - **L3372–3374:** `useRouter()` and `useTranslation()` for navigation and i18n.

  - **L3376–3384:** `screenThemeMode` via `useActiveOrDeferredThemeMode(isScreenFocused, 380)` — theme changes reach hidden screens 380ms later to spread work. `isDark` and `T` (theme colors `GDark`/`GLight`) derived from it. `rowIsDark` and `rowT` alias the same values for row-level usage.

  - **L3386–3388:** `isLoggedIn` and `selectedBrokerId` from `useUserPreferences` — determines broker account state.

  - **L3390–3396:** `useSyncExternalStore` subscribes to public broker context changes to trigger redraws. The value is not consumed; the subscription is purely for re-render triggering.

  - **L3398–3403:** `isPublicDemoMarket` computed via `isOrrnnDemoPublicMarketSelection` — true when no one is logged in and the selected broker offers a public demo market with display-only prices.

  - **L3405–3407:** `accountDetails` from user preferences. `palette` memoized from `getQuotesPalette(T, isDark)`.

  - **L3409–3414:** `activeBrokerCapture` via `useSyncExternalStore(subscribeActiveBrokerCapture, captureActiveBrokerSession, captureActiveBrokerSession)` — subscribes to the current broker session.

  - **L3416–3421:** `feedHealthSnapshot` via `useSyncExternalStore(subscribeFeedHealth, getFeedHealthRenderSnapshot, getFeedHealthRenderSnapshot)` — app-wide live price feed health status.

  - **L3423–3429:** `activeFeedIdentity` memoized from `activeBrokerCapture` — extracts session identity for feed health matching.

  - **L3431–3437:** `scopedFeedHealth` — feed health used only when it matches the current account identity; otherwise an "unavailable" state prevents showing another broker's status.

  - **L3439–3444:** `scopedFeedActionsAllowed` — public demo always allows actions (display-only); broker accounts require fresh ticks.

  - **L3446–3454:** `publicMarketStatus` from external store. `quoteFeedHealthStatus` maps public demo status words to feed health categories (live→healthy, offline→provider_down, etc.) or uses account feed health. This is a complex nested ternary chain.

  - **L3456–3461:** `activeFeedBrokerName` — account server name when matching the active identity, otherwise broker ID. Used for the feed status banner.

  - **L3463–3464:** `quoteLatencySessionKey` — broker session cache namespace for speed measurements.

  - **L3466–3468:** `quoteLiveProofGenerationKey` from `useActiveBrokerCredentialScopeKey()` — changes on broker login/credential change, triggering LIVE check and clock restart.

  - **L3470–3475:** An effect with no dependency array runs after every render, calling `recordQuoteListCommit(quoteLatencySessionKey)` — aggregate-only proof that row updates remain isolated.

  - **L3477–3499:** Effect binds feed health session to the current broker. Guards: not logged in, no session, or no identity → `unbindFeedHealthSession()`. Otherwise calls `bindFeedHealthSession` with `transportConfigured: Boolean(session.feedWsBase)` and `credentialApproved: true`. Comment references "Contract v3" where `/ws/feed` needs no token. Dependencies: `[activeBrokerCapture, activeFeedIdentity, isLoggedIn]`.

  - **L3501–3515:** `retryActiveFeed` callback — guards against stale identity or disallowed retry, then calls `quotesWsService.connect()` for a bounded retry against the validated endpoint. Dependencies: `[activeFeedIdentity]`.

  - **L3517–3528:** `useAppForeground()` for foreground detection. `useQuotesThemeRotation` provides animated backgrounds. `animatedCardBackground` is `'transparent'` on iOS (plain rows) or themed card color on Android.

  - **L3530–3534:** Watchlist symbol management: `quoteSymbols`, `addQuoteSymbol`, `removeQuoteSymbol`, `setQuoteSymbols` from `useUserPreferences`.

  - **L3536–3548:** `hideActionSheet` from UI state. Refs for sheet press gesture state (`quoteSheetPressGestureRef`), sequence counter (`quoteSheetPressSequenceRef`), and press-out timer (`quoteSheetPressOutTimerRef`).

  - **L3555–3559:** Activity flags: `quoteRouteActive = isScreenFocused`, `quoteCatalogActive = quoteRouteActive`, `quoteWatchlistActive = quoteCatalogActive && isLoggedIn`.

  - **L3561–3565:** `useMarketSymbols(quoteCatalogActive)` fetches broker's full symbol list.

  - **L3567–3568:** `feedAwareSymbols = apiSymbols` — alias for matching saved names to broker's exact names.

  - **L3570–3577:** Server-side watchlist sync: `useWatchlistQuery(quoteWatchlistActive)` fetches server watchlist. Comment explains local Zustand is primary UI source; server is fire-and-forget sync target.

  - **L3579–3586:** `shouldShowInitialQuotesSkeleton` — shows grey loading rows only during first load when no rows exist yet.

  - **L3588–3591:** Server mutation hooks: `serverAdd`, `serverRemove`, `serverReplace` for add/remove/replace watchlist operations.

  - **L3593–3595:** `watchlistReplaceInFlightRef` and `pendingWatchlistReplaceRef` — deduplication for "replace whole list" requests; only one runs at a time, newest list waits.

  - **L3597–3599:** `quoteWatchlistLoggedInRef` — ref mirror of `isLoggedIn` for callbacks that need the current login state.

  - **L3601–3612:** `syncServerAdd` and `syncServerRemove` — guarded by `isLoggedIn`, fire-and-forget mutations.

  - **L3614–3658:** `syncServerReplace` — complex serialization: if logged out, drops pending list. `startReplace` inner function checks logout mid-flight, marks in-flight, calls `serverReplace` with `onSettled` that checks for pending symbols and chains recursively. If a replace is already in flight, the new list is stored in `pendingWatchlistReplaceRef`. This is a coalescing pattern ensuring only the newest replace is sent.

  - **L3660–3662:** `hasSetInitialSymbols` and `setHasSetInitialSymbols` — persisted flag that watchlist was set up once, survives restarts and logouts.

  - **L3664–3671:** Cleanup effect clears sticky WS subscriptions on unmount (`quotesWsService.setSubscriptions([])`). Comment notes not clearing on mount since bootstrap may have warmed the feed.

  - **L3673–3677:** `quoteSymbolsRef` — ref mirror of `quoteSymbols` to avoid infinite loop in the seeding effect (listing `quoteSymbols` as dependency caused `setQuoteSymbols → quoteSymbols changes → effect re-runs → repeat`).

  - **L3679–3682:** `serverSeedDoneRef` — prevents server seed from running twice within the same mount cycle.

  - **L3684–3689:** Comment block explaining the watchlist seeding/repair algorithm: wait for data, repair existing lists, or use server watchlist / starter list for first setup.

  - **L3690–3706:** Seeding effect body. Reads `currentSymbols` from ref. Public demo with no symbols and no broker list: returns early. Creates `availableSymbolsSet` and `resolveAvailableSymbols` helper that maps saved names to broker's exact names and filters to available symbols.

  - **L3708–3720:** First-setup guard: waits while screen is hidden, catalog loading, or watchlist loading.

  - **L3722–3725:** No broker list yet: returns early (nothing to check names against).

  - **L3727–3768:** "Already initialised" branch: never lets server override local state. Empty list → re-seed with defaults (L3738–3741). Bloated legacy state (≥20 or 80% of catalog) → reset to defaults (L3744–3748). Catalog scoped to watchlist → skip (L3752–3754). Otherwise validates/deduplicates/case-migrates current symbols (L3758–3766). Critical comment at L3768: no server override after first init.

  - **L3771–3799:** "First launch only" branch: server watchlist sorted by `sort_order`, symbols resolved and deduplicated. If fewer than 5 symbols, supplemented with `DEFAULT_QUOTE_WATCHLIST` extras. Sets `hasSetInitialSymbols = true` and `serverSeedDoneRef.current = true`.

  - **L3802–3804:** Fallback: curated defaults when server watchlist is unavailable.

  - **L3806–3818:** Effect dependencies: `[feedAwareSymbols, serverWatchlist, setQuoteSymbols, hasSetInitialSymbols, setHasSetInitialSymbols, quoteCatalogActive, quoteWatchlistActive, catalogIsLoading, watchlistIsLoading, isPublicDemoMarket]`.

  - **L3820–3823:** Search state: `search` via `useState`, `deferredSearch` via `useDeferredValue` for responsive typing.

  - **L3825–3834:** Search open/close state: `quoteSearchOpen`, `openQuoteSearch`, `closeQuoteSearch` (clears text on close).

  - **L3836–3845:** `showAddModal = false` — add screen is now a separate host layer, not part of this screen. `setShowAddModal` calls `showQuotesAddSymbolHost()`/`hideQuotesAddSymbolHost()`.

  - **L3847–3850:** `isEditing` state initialized to `false` — edit mode kept for future use but no entry point currently exists.

  - **L3852–3858:** Feed activity flags: `quoteStickyFeedActive` (logged-in or public demo), `authenticatedQuoteStickyFeedActive` (logged-in only), `quoteRestFallbackActive` (logged-in only).

  - **L3860–3866:** `quoteFallbackSessionScopeKey` and `quoteFallbackCredentialScopeKey` — session scoping for crypto fallback symbol dismissal.

  - **L3868–3880:** `dismissedFallbackSymbols` — `ReadonlySet<string>` of user-dismissed crypto fallback symbols. `dismissFallbackSymbol` callback normalizes the key and adds to the set, with dedup check.

  - **L3882–3884:** Effect resets dismissed fallback symbols when `quoteFallbackSessionScopeKey` changes (broker/account switch).

  - **L3886–3900:** Effect prunes dismissed fallback symbols that are no longer in the watchlist. Iterates over `dismissedFallbackSymbols`, checks against `watchlistKeys`, and if any need pruning, creates a new set excluding them.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `/ws/feed` — WebSocket endpoint for live price feed (referenced in L3488–3490 comment as "Contract v3", needs no token).
  - `useMarketSymbols(quoteCatalogActive)` — implies a REST endpoint for fetching broker's full symbol catalog.
  - `useWatchlistQuery(quoteWatchlistActive)` — implies a REST endpoint for fetching server-side watchlist.
  - `useAddToWatchlistMutation()` / `useRemoveWatchlistMutation()` / `useReplaceWatchlistMutation()` — implies REST endpoints for watchlist CRUD operations.
  - `quotesWsService.connect()` (L3514) — WebSocket connection for live quotes.
  - `quotesWsService.setSubscriptions([])` (L3669) — WebSocket subscription management.
  - Response contract: `serverWatchlist` items have `{ symbol: string, sort_order: number }` shape (inferred from L3777–3778).

- **Strengths:**
  - **L3305–3314:** Visibility store subscription pattern prevents full-screen re-renders during scroll — excellent performance optimization for large watchlists.
  - **L3350:** `useMemo(() => createQuoteRowVisibilityStore(), [])` ensures the visibility store is created exactly once.
  - **L3431–3437:** Feed health scoping by broker identity prevents cross-broker data leakage.
  - **L3593–3658:** Coalescing replace pattern with `watchlistReplaceInFlightRef` and `pendingWatchlistReplaceRef` elegantly serializes concurrent replace requests.
  - **L3673–3677:** Using a ref mirror for `quoteSymbols` in the seeding effect avoids a documented infinite loop — shows deep understanding of React effect dependency pitfalls.
  - **L3727–3768:** Comprehensive repair logic for already-initialized watchlists handles empty lists, bloated legacy state, catalog-scoped data, and symbol case migration.
  - **L3664–3671:** Cleanup effect correctly clears WS subscriptions only on unmount, not on mount.

- **Issues, Bugs & Risks:**
  - **L3354–3357:** The `.useRef().current` pattern for `handleViewableQuoteRowsChanged` is fragile — the comment acknowledges FlatList's constraint but this pattern is non-idiomatic and could break if the ref is reassigned. A `useMemo` or stable callback via `useCallback` with empty deps would be more conventional.
  - **L3453:** The deeply nested ternary chain for `quoteFeedHealthStatus` mapping is difficult to read and maintain. This should be extracted into a helper function or lookup table.
  - **L3470–3475:** An effect with no dependency array runs after *every* render. While documented as intentional for commit tracking, this is a performance concern on low-end devices — `recordQuoteListCommit` is called on every render including those triggered by unrelated state changes.
  - **L3616–3658:** `syncServerReplace` uses recursive `startReplace` inside `onSettled`. If many rapid replaces occur, this could create deep recursion chains. An iterative approach or a single-flight queue would be more robust.
  - **L3774:** `serverSeedDoneRef.current` is set to `true` but never reset on component unmount/remount within the same session — if the component remounts, this ref is re-created (since it's defined inside the component), so the guard may not work as intended across remounts.
  - **L3886–3900:** The pruning effect at L3886–3900 appears incomplete — the code cuts off at line 3900 without showing the final `setDismissedFallbackSymbols` call or the closing brace. This may be a truncation artifact rather than a bug, but the incomplete slice makes it impossible to verify correctness.
  - **L3838:** `showAddModal = false` is a constant, making the `setShowAddModal` callback dead code in the current flow. This could confuse future developers.

- **Recommended Changes & Improvements:**
  1. **Extract the nested ternary at L3453** into a named helper function (e.g., `mapPublicMarketStatusToFeedHealthStatus(status: string): FeedHealthStatus`) with a switch statement or lookup map for readability and testability.
  2. **Consider using `useMemo` instead of `.useRef().current`** for `handleViewableQuoteRowsChanged` (L3354) to follow React conventions more closely, unless there's a specific FlatList constraint documented in React Native's API.
  3. **Convert `syncServerReplace`'s recursive `startReplace`** to an iterative approach or use a dedicated single-flight queue utility to prevent potential stack overflow under rapid successive replace calls.
  4. **Add a comment or guard** clarifying the lifecycle of `serverSeedDoneRef` (L3682) — document whether it persists across remounts or is reset, and whether that behavior is correct.
  5. **Remove or document the dead `showAddModal = false` path** (L3838) — if the add modal is always managed externally, the local state variable serves no purpose and should be removed to reduce cognitive load.
  6. **The effect at L3470–3475 with no dependency array** should include `quoteLatencySessionKey` in its dependency array or be documented as intentionally running on every render to avoid React linting warnings.


---
<!-- chunk:m12-c018 in=10840 out=3701 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 3901–4550 of 6025)

- **Purpose:** This file segment is the core of the `QuotesScreen` component, handling live market data subscription management, crypto fallback logic during main market outages, symbol action sheet configurations (tap and long-press), and navigation to detail/properties/statistics/order-ticket sub-screens. It serves as the primary trading terminal interface where users view, manage, and interact with their watchlisted financial instruments.

- **Why We Use It:** This is a production-grade React Native trading terminal feature. The `useMemo`/`useEffect` patterns are essential for performance in a high-frequency financial data display. The comment at L3909–3914 explicitly warns against gating subscriptions on React Navigation focus state because tab transitions cause false-negative focus reports, which would leave visible quote rows without live data. The crypto fallback system (L3920–3934) handles weekend/holiday scenarios where forex/metals markets are closed but crypto trades 24x7.

- **Line-by-Line & Comment Walkthrough:**

  - **L3901–3907:** A `useMemo` callback that filters symbols through a `next.add(key)` pattern, building a set of symbols that are NOT already in `watchlistKeys`. This appears to be a set-difference computation, likely resolving which symbols need to be added vs. already tracked. The dependency array is `[dismissedFallbackSymbols, quoteSymbols]`.

  - **L3909–3918:** Critical architectural comment explaining why `watchlistFeedSymbols` is NOT gated on focus state. React Navigation can briefly report `false` during tab transitions, causing the Quotes list to remain visible but unsubscribed. The `useMemo` at L3915–3918 calls `resolveQuoteFeedSymbols(quoteSymbols, feedAwareSymbols)` to map user-friendly symbol names to broker-exact names for the live feed subscription.

  - **L3920–3934:** The `cryptoFallbackState` hook manages the scenario where main market (non-crypto) data is unavailable—e.g., weekends when LP/SuperAdmin disables Forex/Metals like XAUUSD. It non-destructively shows only 24x7 crypto symbols while keeping main symbols subscribed so they return automatically when backend data resumes. Parameters include `watchlistSymbols`, `watchlistFeedSymbols`, `catalogSymbols`, `active`, scope keys for session/credential/instrument namespace, and `dismissedSymbols`.

  - **L3936–3942:** `quoteFeedSymbols` is a `useMemo` that merges watchlist feed symbols with any supplemental crypto fallback symbols via `mergeUniqueFeedSymbols`. This combined list is what gets sent to the WebSocket for live tick streaming. Comment explains the rationale: main-market recovery is detected automatically because the saved watchlist is always included.

  - **L3944–3967:** `quoteFeedSymbolByDisplay` builds a `Map` from display names (shown in UI rows) to broker's exact feed names. L3946–3949 maps each `quoteSymbols` entry to its resolved feed symbol. L3951–3958 conditionally adds extra crypto fallback symbols by calling `resolveQuoteFeedSymbols` again on `cryptoFallbackState.extraDisplaySymbols`. The dependency array includes all four source arrays.

  - **L3969–3970:** `quoteFeedSymbolsKey` is a pipe-delimited string of all feed symbols, used to detect when the subscription list actually changes (string comparison is faster than array comparison for `useEffect` dependency).

  - **L3972–3985:** A `useEffect` that manages WebSocket subscriptions. L3975 checks if the user is authenticated AND has symbols to subscribe to; if not, it clears all subscriptions. L3980 calls `quotesWsService.setSubscriptions(quoteFeedSymbols)` to tell the broker socket which symbols to stream. The cleanup function at L3982–3984 clears subscriptions when the component unmounts or dependencies change.

  - **L3987–3991:** `useWatchlistLiveQuotes` hook listens to live ticks for watchlist symbols and saves them in a shared price store. Each row reads its own price from that store. The `restFallbackActive` parameter enables REST API fallback when WebSocket data is unavailable.

  - **L3993–3994:** `useWatchlistCandleVolumeBackfill` backfills session volume from today's D1 candle when live ticks or REST `/quotes` omit volume data. This handles edge cases where the primary data source doesn't include volume.

  - **L3996–4005:** `pauseQuoteSheetFeed` is a callback that pauses price redraws for a duration (default `QUOTE_SHEET_OPEN_FEED_PAUSE_MS`). It calls `deferReconnectForInteraction` on the WebSocket service and stores a release function in a ref. This prevents rows from competing with sheet interactions.

  - **L4007–4012:** `releaseQuoteSheetFeedPause` ends the pause immediately by calling the stored release function, clearing the ref, and calling `resumeReconnectAfterInteraction` to allow the socket to reconnect.

  - **L4014–4020:** `closeAddSymbolModal` is documented as "Not called anywhere at the moment" and simply sets `showAddModal` to `false`. This is dead code kept for potential future use.

  - **L4022–4031:** `openAddSymbolModal` opens the 'Add Symbol' modal. It first calls `pauseQuoteSheetFeed()`, then hides various action sheets (`hideQuotesSymbolActionSheet`, `hideActionSheet`), then shows the add modal. The dependency array includes the functions and setters it uses.

  - **L4033–4037:** A `useEffect` that listens to `quotesAddSymbolHostController.onClosed` and calls `releaseQuoteSheetFeedPause` when the add screen closes. This ensures the pause is lifted when the user returns from the add flow.

  - **L4039–4048:** `moveQuote` rearranges a symbol in the watchlist (used by edit-mode arrows). L4041 creates a copy of `quoteSymbols`, L4042 splices out the element at `fromIndex`, L4043 splices it in at `toIndex`. L4046 updates local state immediately for instant UI, then L4047 calls `syncServerReplace(newQueue)` to persist the new order to the backend.

  - **L4050–4052:** Comment explaining that server timestamp display is isolated in `BrokerQuoteUpdatedTime` component to prevent the 1-second interval from re-rendering the entire QuotesScreen (which would force all FlatList items to re-evaluate).

  - **L4054–4059:** `activeQuoteDisplaySymbols` selects between `quoteSymbols` (during editing mode) and `cryptoFallbackState.displaySymbols` (during normal operation with crypto fallback active). This determines which symbols are actually rendered.

  - **L4061–4071:** `filtered` memo applies search filtering. L4062 trims and lowercases the deferred search query. L4064–4069 comment explicitly warns against hiding individual quiet rows during normal market hours—only the `cryptoFallbackState.displaySymbols` should narrow the list when main market data is absent. L4070 filters by checking if each symbol's lowercase form includes the search query.

  - **L4073–4075:** `quoteViewMode` and its setter are retrieved from user preferences. The comment notes 'list' = Advanced view and 'table' = Simple view.

  - **L4077–4082:** Refs for managing delayed "prepare the option screens" work: `quoteSheetDestinationPrepRevisionRef` (grows on every cancel to mark old work as stale), `quoteSheetDestinationPrepFrameRef` (frame request ID), and `quoteSheetDestinationPrepTimerRef` (timer ID).

  - **L4084–4086:** `quoteSheetOptionCloseExpectedRef` tracks whether a sheet close was caused by an option tap (true) vs. backdrop/back button (false). When true, the option's own short pause should be preserved.

  - **L4088–4101:** `cancelPendingQuoteSheetDestinationPreparation` cancels any waiting preparation: increments the revision ref, cancels the animation frame if present, and clears the timer. This prevents stale preparation work from executing.

  - **L4103–4115:** `handleQuotesSymbolSheetClosed` is called when the symbol options sheet closes. L4105 cancels pending preparation. L4108–4111 checks if the close was from an option tap; if so, it clears the marker and returns (preserving the option's pause). L4114 releases the feed pause for backdrop/back button closes.

  - **L4117–4129:** `useEffect` for screen focus state. When focused, it releases the feed pause. When not focused, it hides the action sheet and cancels pending preparation. This handles tab switching scenarios.

  - **L4131–4141:** Cleanup `useEffect` for when the screen is removed. It hides the action sheet, cancels pending preparation, and releases any feed pause. This prevents resource leaks on unmount.

  - **L4143–4167:** `runQuoteSheetOption` executes an action from the sheet with a short pause of redraws. L4149 cancels pending preparation. L4152 pauses feeds with either route-change duration or option duration. L4155 sets the "option close expected" marker. L4158–4166 wraps the action in try/finally, with the finally block clearing the marker after a `setTimeout(0)` to handle the ActionSheet's immediate close publication.

  - **L4169–4221:** `openQuoteInfoForSymbol` opens Properties/Market Statistics screens. L4182 checks Platform for iOS/Android to push directly onto native Stack (natively animated). L4186–4192 routes to details, properties, or market-statistics based on destination. L4196–4219 handles other platforms with a placeholder shell pattern: `prepareQuoteInfoLaunch`, `showQuoteInfoLaunch`, then `scheduleQuoteInfoLaunchNavigation` to open the real screen after the placeholder paints.

  - **L4223–4248:** Short helper callbacks: `goDetail` calls `openQuoteInfoForSymbol('details')`. `openPropertiesForSymbol` preloads the route module and prefetches specification data, then opens properties. `openMarketStatisticsForSymbol` opens market statistics. `openSpecificationForSymbol` prefetches and pushes to the chart specification route.

  - **L4250–4288:** `openChartTabForSymbol` switches to the Chart tab. L4259 has a dense one-liner: gets the target symbol from the map, prepares chart symbol, prefetches candle history. L4263–4277 defines `revealRequestedChart` which first tries `showFastTabVisual`, falls back to router push. L4286 schedules this at the next visual boundary (max 34ms on Android throttled rAF).

  - **L4290–4295:** `openGuestAccountEntryForSymbol` opens demo account creation or login form for non-authenticated users via `requestAccountEntry`.

  - **L4297–4339:** `openOrderTicketForSymbol` opens the order ticket. L4300–4306 checks for trading session auth; if unavailable, shows login prompt instead. L4309–4316 handles iOS/Android with native stack push. L4319–4337 handles other platforms with the placeholder shell pattern similar to `openQuoteInfoForSymbol`.

  - **L4341–4490:** `quoteTapActionSheetConfigs` builds action sheet configurations for normal taps. L3448 defines `buildTapConfig` which constructs title (symbol name + description), `visualKey` (for row key generation on language changes), `onClose` handler, and an array of actions. L4378–4401 conditionally shows Order (logged in) or Create Demo Account + Login (guests). L4404–4471 adds Chart, Quote Details, Market Statistics, Properties, Specification, and view mode toggles. L4476–4484 builds configs for all watchlist symbols plus crypto fallback extras.

  - **L4492–4550:** `quoteLongPressActionSheetConfigs` builds simpler menus for long-press. L4497 defines `buildLongPressConfig` with title (symbol only), visualKey, onClose, and actions: Chart, Properties, and Hide (danger-styled). L4529–4537 handles the Hide action which dismisses fallback symbols and removes watchlist symbols via `syncServerRemove`. L4542–4549 builds configs for all symbols.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - WebSocket subscriptions managed via `quotesWsService.setSubscriptions()` (L3976, 3980, 3983)
  - REST fallback referenced at L3990 (`restFallbackActive`) and L3993 for `/quotes` endpoint
  - D1 candle endpoint for volume backfill (L3994)
  - Route paths: `/quotes/details`, `/quotes/properties`, `/quotes/market-statistics`, `/quotes/details`, `/chart/specification`, `/(tabs)/chart`, `/trade/order-ticket`
  - No explicit HTTP methods, headers, or response schemas defined in this slice

- **Strengths:**
  - Excellent architectural comment at L3909–3914 warning against React Navigation focus gating for subscriptions (prevents stale data bugs)
  - Robust crypto fallback system (L3920–3934) handling weekend/holiday market closure scenarios
  - Proper use of refs for pause/release tracking (L4080–4086) prevents race conditions
  - Comprehensive visual key composition (L4356–4370) enables proper React re-rendering on language changes
  - Platform-specific optimizations (L4182–4194, L4310–4316) for native stack navigation
  - Clean separation of tap vs. long-press action sheets with consistent patterns

- **Issues, Bugs & Risks:**
  - **L4259:** Dense one-liner combining multiple operations (`quoteFeedSymbolByDisplay.get(sym) ?? sym; const chartTimeframe = prepareChartSymbol(targetSymbol); void prefetchChartSelectionHistory(targetSymbol, chartTimeframe)`) reduces readability and debuggability
  - **L4014–4020:** Dead code (`closeAddSymbolModal`) with comment "Not called anywhere at the moment" should be removed to reduce maintenance burden
  - **L3970:** String concatenation for `quoteFeedSymbolsKey` could be expensive for large symbol lists (O(n) string allocation on every render)
  - **L4158–4166:** The `setTimeout(0)` pattern for clearing the marker is fragile; if ActionSheet timing changes, this could cause subtle race conditions
  - **L4490:** Extremely long dependency array (16 items) is error-prone and difficult to maintain; missed dependencies would cause stale closures

- **Recommended Changes & Improvements:**
  1. Refactor L4259 into multiple statements for readability: split the dense one-liner into separate variable declarations and function calls
  2. Remove dead code at L4014–4020 (`closeAddSymbolModal`) if confirmed unused
  3. Consider using a hash-based key instead of string concatenation for `quoteFeedSymbolsKey` if performance becomes an issue
  4. Add explicit error handling for WebSocket subscription failures rather than relying solely on REST fallback
  5. Document the exact timing assumptions for the `setTimeout(0)` pattern at L4163–4165 to make the code more maintainable
  6. Extract the action sheet config builders (`buildTapConfig`, `buildLongPressConfig`) into separate utility functions to reduce component complexity
  7. Add logging for crypto fallback state transitions to aid debugging market data availability issues


---
<!-- chunk:m12-c019 in=10439 out=4101 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 4551–5200 of 6025)

- **Purpose:** This segment covers the final portion of the `QuotesScreen` component — specifically the quote-sheet gesture/press orchestration system, the FlatList rendering of quote rows, the overall screen layout (header, search, sub-header, feed health banner, quote list), the `QuotesScreen` wrapper component, and the beginning of the stylesheet definitions. The gesture system implements a sophisticated press-and-hold gesture tracking mechanism to ensure smooth sheet presentation by distinguishing confirmed taps from scrolls and cancelled gestures.

- **Why We Use It:** The gesture tracking system exists because on mobile, a tap on a quote row must open a symbol action sheet, but the user might accidentally scroll instead. Without this system, every scroll gesture would trigger a sheet opening, degrading the experience. The `prepareSymbolDestinationShellsAfterSheetSettle` pattern defers expensive prefetch work (chart history, order ticket, properties module) until after the sheet animation settles, preventing jank during the sheet presentation animation. The `QuotesScreen` wrapper at L5178 uses a deferred focus pattern so that the heavy inner component doesn't re-render on every bottom-tab switch.

- **Line-by-Line & Comment Walkthrough:**

  - **L4551–4552:** The end of a `useMemo` block returning `configs`, with a dependency array that includes `cryptoFallbackState.extraDisplaySymbols`, `dismissFallbackSymbol`, `handleQuotesSymbolSheetClosed`, `openChartTabForSymbol`, `openPropertiesForSymbol`, `quoteSymbols`, `removeQuoteSymbol`, `runQuoteSheetOption`, `syncServerRemove`, and `t`. These are the configurations for the symbol action sheets.

  - **L4554–4561:** `prepareSymbolDestinationShellsAfterSheetSettle` is a `useCallback` that takes `sym` (symbol string) and `prefetchChartHistory` (boolean). Its purpose is to defer preparation of destination screens (order ticket, properties, market statistics) until after the action sheet animation settles, avoiding jank during sheet presentation.

  - **L4562–4564:** Calls `cancelPendingQuoteSheetDestinationPreparation()` to cancel any in-progress preparation, then captures the current revision number from `quoteSheetDestinationPrepRevisionRef.current`. This revision-based cancellation pattern ensures stale preparation work is abandoned when a newer press or close supersedes it.

  - **L4567–4571:** Defines inner function `prepareDestinationShells` which immediately checks if the revision has changed (meaning a newer press or close occurred). If so, it returns early — a stale guard pattern.

  - **L4573:** Clears the timer ref to `null` after confirming the revision is still current.

  - **L4575–4583:** If `prefetchChartHistory` is true, destructures `chartTimeframe` from `useUserPreferences.getState()`, resolves the target symbol via `quoteFeedSymbolByDisplay.get(sym) ?? sym`, and calls `prefetchChartSelectionHistory(targetSymbol, chartTimeframe)`. The comment explains this is a normal-tap-only operation deferred to avoid stealing the first animation frame during cold bundle initialization.

  - **L4585–4593:** Prepares the order ticket launch for the symbol, prepares the quote info launch, preloads the symbol properties screen route module (using `SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY` and `loadSymbolPropertiesScreenRoute`), and prefetches the symbol specification. All of these are "warm the caches so the user sees results immediately when they tap an option" operations.

  - **L4595–4606:** Defines `startSettleDelay` which checks the revision guard again, then sets a `setTimeout` for `QUOTE_SHEET_DESTINATION_PREP_DELAY_MS` (300ms per the comment at L4555). This is the delay between frame callback firing and actual preparation execution.

  - **L4608–4614:** Uses `globalThis.requestAnimationFrame` if available to schedule `startSettleDelay`. This ensures the delay starts after the next paint frame, aligning with React Native's rendering pipeline.

  - **L4616–4620:** Fallback path when `requestAnimationFrame` is unavailable: uses a single timer of `QUOTE_SHEET_DESTINATION_PREP_DELAY_MS + 16` (approximately one extra frame of 16ms). This is a graceful degradation for environments without rAF.

  - **L4621:** Dependency array: `[cancelPendingQuoteSheetDestinationPreparation, quoteFeedSymbolByDisplay]`.

  - **L4623–4630:** `openQuotesSymbolSheet` is a `useCallback` that takes `config` (action sheet configuration), `actionName`, `sym`, and optional `gestureSequence`. It orchestrates sheet presentation with gesture validation.

  - **L4633–4645:** Defines inner closure `currentGestureIsAccepted()` which validates whether the press that requested the sheet is still the latest one. If `gestureSequence` is undefined, returns true (no press tracking). Otherwise checks that the current gesture's sequence matches, the symbol matches, the gesture is accepted, and is not cancelled.

  - **L4647–4651:** If the gesture is not accepted (a newer press or cancel occurred), releases the quote sheet feed pause and returns early without opening the sheet.

  - **L4653–4661:** Uses `runImmediateAction` with `actionName` to present the action sheet. The callback presents the sheet via `presentQuotesSymbolActionSheet(config)` and then starts deferred preparation via `prepareSymbolDestinationShellsAfterSheetSettle(sym, actionName === 'quotes.symbolSheet.tap.open')`. Chart history is only prefetched for a "normal tap" (not long press).

  - **L4662–4665:** Dependencies: `[prepareSymbolDestinationShellsAfterSheetSettle, releaseQuoteSheetFeedPause]`.

  - **L4667–4673:** `clearQuoteSheetPressOutTimer` — clears the "finger lifted" timer if one exists. Simple cleanup utility.

  - **L4675–4695:** `cancelSymbolSheetPreview` — takes optional `sequence` number. Returns `true` if it successfully cancelled. First checks if the gesture is already decided (accepted/cancelled) or if the sequence doesn't match — returns false in those cases. Otherwise marks the gesture as cancelled, clears the start point, and releases the feed pause. This is the core "give up on this press" logic.

  - **L4697–4719:** `handleSymbolPressIn` — records a new press gesture. Increments the sequence counter, stores the gesture state (sequence, symbol, start point, accepted=false, cancelled=false), clears any leftover timers/preparation from older presses, and pauses the quote feed for smooth animation. Dependencies include `cancelPendingQuoteSheetDestinationPreparation`, `clearQuoteSheetPressOutTimer`, and `pauseQuoteSheetFeed`.

  - **L4721–4736:** `handleSymbolPressMove` — checks if the finger has moved beyond a 10px threshold. If so (and the press is not already accepted or cancelled), cancels the sheet preview. Uses `hasQuoteSheetPressMovedBeyondThreshold` to compare current position against the gesture's start point.

  - **L4738–4754:** `handleSymbolPressOut` — implements a 160ms grace period after finger lift. If the gesture belongs to this symbol and hasn't been decided yet, sets a timeout (`QUOTE_SHEET_PRESS_OUT_CANCEL_DELAY_MS`) to cancel the press. This handles the case where the finger lifts but no tap is confirmed within the grace period.

  - **L4756–4799:** `handleSymbolTap` — the main tap handler. Checks if the add modal is visible (returns early if so). Looks up the action sheet config for the symbol. Validates the gesture state: checks cancellation, checks if the finger moved beyond threshold from start to current event point. If the press is valid, accepts it (sets `accepted=true`, clears start, clears press-out timer). Then calls `openQuotesSymbolSheet` with the config, action name `'quotes.symbolSheet.tap.open'`, symbol, and gesture sequence.

  - **L4801–4829:** `handleSymbolLongPress` — similar to tap but uses `quoteLongPressActionSheetConfigs` (shorter context menu) and action name `'quotes.symbolSheet.longPress.open'`. Checks if the press was cancelled (finger moved), accepts valid presses, and opens the sheet.

  - **L4831–4834:** Cleanup effect — clears the press-out timer when the component unmounts. Prevents memory leaks from orphaned timers.

  - **L4836–4842:** `handleSearchChange` — simple setter for the search text state.

  - **L4844–4852:** `quotesIosScrollPauseHandlers` — uses `useIosScrollPauseHandlers` hook to coordinate iOS scroll-pause state. Both `onScrollBeginDrag` and `onMomentumScrollBegin` cancel the symbol sheet preview. The type assertion casts to `Partial<Pick<...>>` to extract only the needed FlatList props.

  - **L4854–4901:** `quotesListEmptyComponent` — memoized empty state component. Shows `QuoteInitialSkeletonRows` during initial loading, otherwise shows a contextual message: "No matching instruments" when searching, "Watchlist is empty" in edit mode, or "Awaiting live instruments" otherwise. Each case has both a title and descriptive subtitle text with localization via `t()`.

  - **L4903–4910:** `quoteSymbolIndexMap` — builds a `Map<string, number>` from `quoteSymbols` array. The comment explicitly states this is O(1) lookup for edit mode, avoiding O(N²) `indexOf` scans with 1,000+ symbols.

  - **L4912–4986:** `renderQuoteItem` — the `FlatList` `renderItem` callback. In edit mode, renders an `EditQuoteRow` with remove/move-up/move-down handlers. In normal mode, renders a `QuoteListRow` with visibility store subscription, feed symbol resolution, theme/layout/font-scale props, and all gesture handlers (`handleSymbolPressIn`, `handleSymbolPressOut`, `handleSymbolPressMove`, `handleSymbolTap`, `handleSymbolLongPress`). The dependency array is exhaustive with 20+ items.

  - **L4988–5165:** The JSX render tree. Root `View` wraps an `Animated.View` for the full-screen background (pointer-events none). Inside a `Screen` wrapper (with `noBottomInset`), the layout contains:
    - **L5009–5067:** `QuotesHeaderSearch` wrapping `AppHeader` with title "Quotes", an "add" button (`+` icon, `FastPressable` with `activateOnPressIn`), and a "search" button (`search` icon, platform-dependent activation behavior).
    - **L5069–5093:** Sub-header row with `BrokerQuoteUpdatedTime` (keyed by generation+broker+demo to force fresh start on changes) and `QuotesPingControl`.
    - **L5095–5103:** `FeedHealthBanner` shown only when `isLoggedIn`.
    - **L5105–5161:** `FlatList` with extensive performance configuration: `EMPTY_QUOTE_SYMBOLS` during skeleton, `quoteSymbolKeyExtractor` for keys, composite `extraData` string for re-render triggering, platform-specific `removeClippedSubviews`, `initialNumToRender`, `maxToRenderPerBatch`, `updateCellsBatchingPeriod`, `windowSize`, and `ListEmptyComponent`.

  - **L5166:** Closes the `QuotesScreenInner` component (likely wrapped in `React.memo`).

  - **L5168–5184:** `QuotesScreen` wrapper function. Uses `useIsFocused()` and `useAuthMarketDemandAllowed()` hooks, then combines them with `useNextFrameValue` to create a deferred focus signal. The deferred pattern means the inner heavy component renders one frame after focus changes, preventing the tab switch animation from competing with re-renders.

  - **L5186–5200:** Start of `addSymbolStyles` StyleSheet. Defines `root` (flex:1, width:100%) and `header` (minHeight:72, flexDirection:row, alignItems:center) — the beginning of the "Add Symbol" screen styles.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All data flow is through WebSocket-driven quote feeds and internal React state management. The `prefetchChartSelectionHistory` and `preloadDeferredRouteModule` calls are client-side cache warming, not network requests.

- **Strengths:**
  1. **Revision-based cancellation pattern (L4563-4571, L4597-4599):** Prevents stale preparation work from executing after a newer press supersedes it. This is a robust guard against race conditions in async UI preparation.
  2. **Graceful degradation for rAF (L4608-4620):** Checks for `requestAnimationFrame` availability and falls back to a fixed timer, ensuring the code works in non-browser environments (e.g., Hermes without rAF polyfill).
  3. **O(1) symbol index map (L4903-4910):** Explicitly avoids O(N²) scans for 1,000+ symbol watchlists, a clear performance optimization for large lists.
  4. **Platform-specific FlatList tuning (L5134-5156):** Uses different `maxToRenderPerBatch`, `updateCellsBatchingPeriod`, and `windowSize` for iOS vs Android, and different `initialNumToRender` based on focus state. This shows deep understanding of platform rendering differences.
  5. **Gesture state machine (L4677-4695, L4699-4719, L4740-4754, L4761-4799):** Well-structured press-in/press-move/press-out/tap lifecycle with explicit acceptance and cancellation states, preventing accidental sheet openings during scrolls.
  6. **Deferred focus pattern (L5178-5184):** `useNextFrameValue` delays the heavy component's focus state by one frame, preventing tab-switch animation jank.
  7. **Composite extraData string (L5118):** Single string concatenation of all relevant state dimensions avoids object reference comparison issues in FlatList.

- **Issues, Bugs & Risks:**
  1. **L4581 — Dense single-line destructuring:** `const { chartTimeframe } = useUserPreferences.getState(); const targetSymbol = ...; void prefetchChartSelectionHistory(targetSymbol, chartTimeframe);` — Three statements on one line reduces readability and makes debugging harder. The `void` operator discards the return value but if `prefetchChartSelectionHistory` is async and throws, the error is unhandled.
  2. **L4641 — Potential null dereference:** `currentGesture` from `quoteSheetPressGestureRef.current` could be `null` if accessed before initialization. The code checks `currentGesture.sequence === gestureSequence` without a null check. If the ref is initialized to `null` before first press-in, this would throw.
  3. **L4678-4687 — Same null dereference risk:** `const gesture = quoteSheetPressGestureRef.current;` followed by `gesture.accepted` without null check. If `cancelSymbolSheetPreview` is called before any press-in, `gesture` could be null/undefined.
  4. **L4730 — `getQuoteSheetPressPoint(event)` called in threshold check:** If `event` has unexpected structure (e.g., native event without proper coordinates), this could throw or return NaN, causing the threshold comparison to always pass or fail unpredictably.
  5. **L4763 — `quotesAddSymbolHostController.isVisible()`:** This method call happens inside a `useCallback` but is not listed in the dependency array (L4799). If the controller's visibility state changes, the callback won't be recreated. However, since this is a method call on a ref-like controller, it may be intentionally excluded (reading live state at call time).
  6. **L4929 — Inline arrow in render:** `onRemove={() => { removeQuoteSymbol(sym); syncServerRemove(sym); }}` creates a new function on every render inside `renderQuoteItem`. For 1,000+ symbols in edit mode, this generates significant GC pressure.
  7. **L5118 — extraData as string:** While clever, the composite string approach means ANY change to any listed property triggers ALL visible rows to re-render, not just the changed ones. For a large visible window this could be expensive.
  8. **L5078 — String concatenation for key:** `key={...}` with template literal creates a new string on every render. While React handles key comparison by value, this is a minor allocation concern.

- **Recommended Changes & Improvements:**
  1. **L4581:** Break the dense single-line into multiple lines for readability. Wrap `prefetchChartSelectionHistory` in a try-catch or `.catch()` handler to surface errors.
  2. **L4641, L4678:** Add null guards: `if (!currentGesture) return false;` and `if (!gesture) return false;` before property access on refs that may be uninitialized.
  3. **L4929-4931:** Consider extracting the edit-mode handlers into stable callbacks using `useCallback` with the symbol as a parameter, or use a factory pattern with memoized callbacks per symbol.
  4. **L5118:** Consider using a hash or object-based approach for `extraData` that allows React to identify which specific dimension changed, though this may require a custom FlatList wrapper.
  5. **General:** Add TypeScript strict null checks or runtime assertions for all `quoteSheetPressGestureRef.current` accesses to catch the potential null dereferences at development time.


---
<!-- chunk:m12-c020 in=9031 out=6205 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 5201–5850 of 6025)

- **Purpose:** This file slice covers the latter portion of the `QuotesScreen.tsx` file, specifically the StyleSheet definitions for three distinct UI sections: (1) the "Folder/Symbol Picker" sub-screen styles, (2) the "Main Quotes Screen" styles, and (3) the beginning of "Quote Card" styles. It defines the visual appearance of folder rows, symbol rows, search bars, breadcrumb chips, feed health banners, skeleton loading states, and individual quote cards (including pressed states, simple variants, and stacked layouts).

- **Why We Use It:** These StyleSheet.create() calls define the complete visual language for the quotes and watchlist browsing experience. The folder/symbol picker allows users to organize instruments into navigable groups. The main quotes screen presents live market data with status indicators (ping, server time, feed health). The quote card styles support both standard and "simple" compact views, plus a platform-specific "plain" mode for iPhone's Liquid Glass tab pill area. Separating styles into named StyleSheet objects (`headerStyles`, `s`, `quoteSkeletonStyles`, `sc`) provides maintainability and reuse across different screen components.

- **Line-by-Line & Comment Walkthrough:**
  - **L5201–5205:** Padding, bottom padding, gap, and bottom border width for the header section of the folder/symbol picker screen. The `paddingBottom: 12` and `gap: 12` create spacing between header sub-elements, and the `borderBottomWidth: 1` separates the header from the content below.
  - **L5207–5215:** Styles for a square "Back" button with rounded corners (`borderRadius: 12`). Fixed 40×40 dimensions, 1px border, centered content via `justifyContent: 'center'` and `alignItems: 'center'`. The comment describes it as "The square Back button with rounded corners."
  - **L5217–5221:** `titleBlock` — container for the title and folder name in the middle of the header. `flex: 1` makes it fill available space, `minWidth: 0` prevents text overflow issues in flex layouts.
  - **L5223–5227:** `title` — the main title text using `FONT_SIZE.title`, `FONT_WEIGHT.medium`, and `letterSpacing: 0` for consistent typography.
  - **L5229–5233:** `subtitle` — secondary text below the title, using `marginTop: 3`, `FONT_SIZE.sm`, and `FONT_WEIGHT.regular` for de-emphasized display.
  - **L5235–5244:** `headerCountPill` — an "added / total" pill showing instrument count. `minWidth: 62`, `minHeight: 32`, `borderRadius: 999` (fully rounded pill shape), 1px border, centered content with 10px horizontal padding.
  - **L5246–5250:** `headerCountText` — text inside the count pill using `FONT_SIZE.md`, `FONT_WEIGHT.uiSemibold`, and `fontVariant: ['tabular-nums']` to prevent digit-width jitter when numbers change.
  - **L5252–5264:** `searchRow` — the search box container with `minHeight: 54`, `marginHorizontal: 16`, `marginTop: 14`, `marginBottom: 8`, `borderRadius: 16`, 1px border, row layout with 10px gap between icon and input.
  - **L5266–5273:** `searchInput` — the text field inside the search row, `flex: 1` to fill space, `minWidth: 0` for truncation, 44px height, uses `FONT_SIZE.titleSm` and regular weight. Comment notes this is "the text field, and the clear button (invisible when the search is empty)."
  - **L5275–5284:** `searchClearButton` — a 22×22 centered clear button. `searchClearButtonHidden` uses `opacity: 0` to hide it when search is empty, keeping it in layout but invisible.
  - **L5286–5292:** `breadcrumbScroll` — scrollable container for path breadcrumb chips. `flexGrow: 0` prevents it from growing beyond content, fixed `height: 60`, negative `marginTop: -6` to tighten spacing with the search row above.
  - **L5294–5301:** `breadcrumbRow` — the row containing breadcrumb chips inside the scroll view. `minHeight: 60`, 16px horizontal padding, 10px bottom padding, row layout with 8px gap between chips.
  - **L5303–5312:** `breadcrumbChip` — individual round path chip. `height: 42`, `borderRadius: 999` (pill shape), 1px border, 11px horizontal padding, row layout with centered content.
  - **L5314–5317:** `breadcrumbText` — text inside breadcrumb chips using `FONT_SIZE.base` and `FONT_WEIGHT.uiSemibold`.
  - **L5319–5323:** `listContent` — spacing around the FlatList. 16px horizontal padding, 4px top padding.
  - **L5325–5336:** `folderRow` — a folder row container with icon box, name/count on left, count pill and arrow on right. `minHeight: 76`, row layout, `justifyContent: 'space-between'`, `borderRadius: 18`, 1px border, 14px horizontal padding, 12px vertical padding, 10px bottom margin between rows.
  - **L5338–5344:** `folderLeft` — left section of a folder row containing icon and text. Row layout with 12px gap, `flex: 1` to fill available space, `minWidth: 0` for text truncation.
  - **L5346–5359:** `folderLogoBox` — the rounded icon box for folder icons. 46×46 dimensions, `borderRadius: 14`, 1px border, centered content, `overflow: 'hidden'` to clip images, with shadow effects (`shadowOpacity: 0.08`, `shadowRadius: 8`, `shadowOffset: {width: 0, height: 3}`, `elevation: 2` for Android).
  - **L5361–5365:** `folderTextCol` — the text column beside the folder icon. `flex: 1`, `minWidth: 0` for truncation support.
  - **L5367–5370:** `folderTitle` — folder name text using `FONT_SIZE.xl` and `FONT_WEIGHT.uiSemibold`.
  - **L5372–5376:** `folderMeta` — the "N symbols" metadata line below folder title. `marginTop: 4`, `FONT_SIZE.sm`, regular weight.
  - **L5378–5384:** `folderRight` — right section of a folder row with count pill and arrow. Row layout, 8px gap, `marginLeft: 10` for separation from text column.
  - **L5386–5395:** `folderCountPill` — the "added / total" pill in folder rows. `minWidth: 62`, `minHeight: 30`, `borderRadius: 999`, 1px border, 10px horizontal padding, centered content.
  - **L5397–5402:** `folderCount` — number text inside the count pill. `FONT_SIZE.md`, `FONT_WEIGHT.uiSemibold`, `fontVariant: ['tabular-nums']`, right-aligned.
  - **L5404–5416:** `symbolRow` — a symbol row showing name, kind tag, description on left, + button on right. `minHeight: 82`, row layout, `justifyContent: 'space-between'`, `borderRadius: 18`, 1px border, 14px horizontal padding, 13px vertical padding, 10px bottom margin, `overflow: 'hidden'`.
  - **L5418–5423:** `symbolTextCol` — left text column of symbol row with `flex: 1`, 12px right padding, `minWidth: 0`.
  - **L5425–5430:** `symbolNameRow` — the line containing symbol name and kind tag. Row layout, 8px gap, `minWidth: 0`.
  - **L5432–5438:** `symbolName` — the symbol name text. `FONT_SIZE.title`, `FONT_WEIGHT.semibold`, `letterSpacing: 0`, `flexShrink: 1` to allow truncation.
  - **L5440–5446:** `symbolKindPill` — small tag like "FX", "METAL". `borderRadius: 999`, 1px border, 7px horizontal padding, 2px vertical padding.
  - **L5448–5452:** `symbolKindText` — text inside the kind tag pill. `FONT_SIZE.xs`, `FONT_WEIGHT.medium`, `letterSpacing: 0`.
  - **L5454–5459:** `symbolDescription` — description line below symbol name. `marginTop: 6`, `FONT_SIZE.md`, `FONT_WEIGHT.medium`.
  - **L5461–5468:** `symbolActionButton` — the round + or check button. 38×38 dimensions, `borderRadius: 19` (fully circular), 1px border, centered content.
  - **L5470–5479:** `emptyCard` — card shown when no symbol matches search/filter. `minHeight: 140`, `marginTop: 24`, `borderRadius: 20`, 1px border, centered content, 22px horizontal padding.
  - **L5481–5487:** `emptyText` — text inside the empty card. `marginTop: 12`, centered, `FONT_SIZE.lg`, regular weight. Closing of the first StyleSheet definition at L5487.
  - **L5489–5494:** Second StyleSheet `s` for the main Quotes screen. `root` and `safe` both use `flex: 1`. `screen` adds `paddingTop: 16`.
  - **L5496–5502:** `headerActions` — container for + and search buttons. Row layout, 10px gap, 4px right padding.
  - **L5504–5511:** `headerActionButton` — individual action buttons. 32×32 dimensions, `borderRadius: 10`, 0.5px border, centered content.
  - **L5513–5523:** `subheaderRow` — "Server Time / Ping" line. Row layout with `justifyContent: 'space-between'`, `marginTop: -4` (tighter spacing), `marginBottom: 10`, 16px horizontal padding, `flexWrap: 'nowrap'`, 6px column gap.
  - **L5525–5526:** `subLeft` — "Server Time" text. `minWidth: 0`, `flexShrink: 1`, `maxWidth: '54%'` to keep HH:MM:SS readable, `fontSize: FONT_SIZE.md`, `lineHeight: 18`, regular weight. Comment explains the 54% max-width constraint.
  - **L5528–5529:** `subheaderStatus` — right-side status area. `flex: 1`, `minWidth: 0`, right-aligned items. Comment: "pushed to the right edge, and its clickable Ping / Trade Time readout."
  - **L5531–5537:** `pingToggleButton` — clickable ping display button. 6px vertical padding, 4px horizontal padding, `borderRadius: 6`, right-aligned content, vertically centered.
  - **L5539–5545:** `subRight` — right-side status text. `minWidth: 0`, `FONT_SIZE.sm`, `lineHeight: 18`, right-aligned, `fontVariant: ['tabular-nums']` for stable digit widths.
  - **L5547–5549:** `subGrey` and `subLive` — label vs. live-value text styling. Both use `letterSpacing: 0`; `subGrey` is regular weight, `subLive` is semibold with `fontVariant: ['tabular-nums']`.
  - **L5551–5563:** `feedHealthBanner` — warning banner for feed health issues. `minHeight: 82`, 16px horizontal margin, 10px bottom margin, 1px border, `borderRadius: 16`, 12px horizontal padding, 11px vertical padding, row layout, 10px gap.
  - **L5565–5572:** `feedHealthIconWrap` — round icon container in the banner. 30×30 dimensions, `borderRadius: 15` (fully circular), centered content.
  - **L5574–5578:** `feedHealthCopy` — text column in the banner (title, reason, last success time). `flex: 1`, `minWidth: 0`.
  - **L5580–5583:** `feedHealthTitle` — banner title. `FONT_SIZE.md`, `FONT_WEIGHT.medium`.
  - **L5585–5589:** `feedHealthReason` — banner reason text. `marginTop: 3`, `FONT_SIZE.sm`, regular weight.
  - **L5591–5595:** `feedHealthLastSuccess` — last success timestamp in banner. `marginTop: 3`, `FONT_SIZE.xs`, regular weight.
  - **L5597–5606:** `feedHealthRetry` — Retry button in banner. `minWidth: 54`, `minHeight: 34`, 10px horizontal padding, 1px border, `borderRadius: 10`, centered content.
  - **L5608–5611:** `feedHealthRetryText` — Retry button text. `FONT_SIZE.sm`, `FONT_WEIGHT.uiSemibold`.
  - **L5613–5625:** `searchBar` — legacy search box marked as "old, unused" in the comment. Note: the active search is in `QuotesHeaderSearch.tsx`. 1px border, `borderRadius: 20`, `minHeight: 52`, row layout, 16px horizontal padding, 16px horizontal margin, 12px bottom margin, 10px gap.
  - **L5627–5628:** `searchInput` — text field inside the legacy search bar. `flex: 1`, `minWidth: 0`, `FONT_SIZE.lg`, regular weight. Comment explicitly notes this is for the "old, unused symbol picker."
  - **L5630–5632:** `list` and `listPad` — the FlatList container. `flex: 1`, 16px horizontal padding. `listPad` uses platform-conditional bottom padding: 116px on iOS (to clear the floating Liquid Glass tab pill) and 32px on other platforms.
  - **L5634–5642:** `emptyWrap` — empty state card. `marginTop: 24`, 1px border, `borderRadius: 22`, 20px horizontal padding, 24px vertical padding, centered content.
  - **L5644–5649:** `emptyTitle` — title in empty state. `FONT_SIZE.titleSm`, semibold weight, 8px bottom margin, centered.
  - **L5651–5657:** `emptyText` — body text in empty state. `FONT_SIZE.md`, regular weight, `lineHeight: 19`, centered. Closing of StyleSheet `s` at L5657.
  - **L5659–5663:** Comment "Card Styles" header, followed by `quoteSkeletonStyles` StyleSheet for grey loading placeholder rows. Comment describes "grey loading rows" with "Simple" variants being smaller.
  - **L5664–5672:** `rows` — container for skeleton rows, full width. `content` — inner flex row with centered items.
  - **L5674–5678:** `symbolColumn` — left column with symbol bar and meta bar underneath. `flex: 1`, `minWidth: 0`.
  - **L5680–5685:** `symbol` — skeleton bar for symbol name placeholder. 82px width, `maxWidth: '100%'`, 16px height, `borderRadius: 8`.
  - **L5687–5693:** `meta` — skeleton bar for metadata placeholder. 126px width, `maxWidth: '100%'`, 10px height, `borderRadius: 5`, 14px top margin.
  - **L5695–5700:** `prices` — container for price skeleton columns. Row layout, 14px gap.
  - **L5702–5704:** `pricesSimple` — reduced gap (10px) for the simple/compact skeleton variant.
  - **L5706–5709:** `priceColumn` — individual price skeleton column. 68px width, right-aligned items.
  - **L5711–5713:** `priceColumnSimple` — narrower 62px width for the simple variant.
  - **L5715–5720:** `priceLabel` — small skeleton bar for price label. 28px width, 8px height, `borderRadius: 4`.
  - **L5722–5728:** `priceValue` — skeleton bar for price value. 64px width, `maxWidth: '100%'`, 16px height, `borderRadius: 8`, 6px top margin.
  - **L5730–5732:** `priceValueSimple` — 56px width for the simple variant price bar.
  - **L5734–5740:** `priceMeta` — skeleton bar for low/high metadata. 48px width, 8px height, `borderRadius: 4`, 6px top margin. Closing at L5740.
  - **L5742–5755:** `sc` StyleSheet for quote cards. `card` — the main quote card with `minHeight: QUOTE_ROW_HEIGHT`, `marginBottom: QUOTE_ROW_SPACING`, `borderRadius: 16`, 1px border, 12px vertical padding, 24px left padding, 20px right padding, `overflow: 'hidden'`. Comment explains rounded corners, border, min height, gap, and overflow for background layers.
  - **L5757–5763:** `cardSimple` — smaller card variant. `minHeight: QUOTE_ROW_SIMPLE_HEIGHT`, 10px vertical padding, 20px left padding, 18px right padding.
  - **L5765–5775:** `cardPlain` — iPhone-specific "plain" mode removing border, rounding, gap, and side padding. `marginBottom: 0`, `borderRadius: 0`, `borderWidth: 0`, `paddingLeft: 0`, `paddingRight: 0`, `shadowOpacity: 0`. Comment explains alignment with the screen edge for the Liquid Glass tab pill area.
  - **L5777–5778:** `cardFill` — absolute fill layer for background color. Uses `StyleSheet.absoluteFillObject` to fill the entire card bounds.
  - **L5780–5795:** `cardShadowLight` and `cardShadowDark` — shadow variants for light and dark themes. Light: `#0F172A` color, 0.03 opacity, 16 radius, elevation 0. Dark: `#000000` color, 0.22 opacity, 16 radius, elevation 0. Comment notes "Elevation 0 means no Android shadow" — shadows are iOS-only in this design.
  - **L5797–5799:** `cardPressed` and `cardPressedNoShrink` — pressed/touch states. Standard: 0.9 opacity + 0.985 scale. NoShrink: 0.8 opacity + grey tint background `rgba(128,128,128,0.1)` for cases where scale animation is undesirable.
  - **L5801–5806:** `cardInner` — card content container. Row layout, centered items. Comment describes "side by side, a smaller Simple version, and the stacked version for narrow screens."
  - **L5808–5810:** `cardInnerSimple` — simple variant inner content. `minHeight: 40`.
  - **L5812:** `cardInnerStacked` — stacked layout for narrow screens. Column direction, stretch alignment, 10px gap.
  - **L5814–5816:** `symbolCol` and `symbolColStacked` — symbol column variants. Standard: `flex: 1`, `minWidth: 0`. Stacked: `flex: 0`, `flexBasis: 'auto'`, `width: '100%'` for full-width in stacked layout.
  - **L5818–5825:** `cardRow1` — first line with symbol name and daily change. Row layout, 8px gap, 8px bottom margin, `flexWrap: 'wrap'` for responsive behavior.
  - **L5827–5829:** `cardRowSimple` — removes bottom margin (`marginBottom: 0`) for the compact simple view.
  - **L5831–5838:** `symbolText` — symbol name text in quote card. `FONT_SIZE.xl`, `FONT_WEIGHT.semibold`, `letterSpacing: 0`, `flexShrink: 1`, `minWidth: 0` for truncation.
  - **L5840–5844:** `changePill` — daily change percentage pill. 2px vertical padding, `marginLeft: -2` for tight spacing with symbol name.
  - **L5846–5850:** `changePillText` — text inside the change pill. `FONT_SIZE.xs`, `FONT_WEIGHT.medium`. Slice ends here.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a StyleSheet definition section with no network calls or API contracts.

- **Strengths:**
  - **L5235, L5386, L5397–5401:** Consistent use of `fontVariant: ['tabular-nums']` across all numeric displays (header count, folder count, subheader status) prevents layout jitter during live data updates — critical for a trading terminal.
  - **L5492–5494:** Platform-aware padding at L5632 (`Platform.OS === 'ios' ? 116 : 32`) correctly accommodates the iOS Liquid Glass tab pill, showing platform-specific design awareness.
  - **L5742–5755:** Well-structured quote card system with `card`, `cardSimple`, and `cardPlain` variants demonstrates thoughtful responsive design for different screen sizes and context modes.
  - **L5663–5740:** Skeleton loading states are comprehensive with detailed sizing matching real content dimensions, providing smooth loading transitions.
  - **L5780–5795:** Light and dark theme shadow variants (`cardShadowLight`, `cardShadowDark`) properly separate visual theming from layout concerns.
  - **L5613–5614:** Clear documentation comment marking the legacy `searchBar`/`searchInput` as "old, unused" with a reference to the replacement (`QuotesHeaderSearch.tsx`).

- **Issues, Bugs & Risks:**
  - **L5613–5628:** Dead code risk — the `searchBar` and `searchInput` styles are explicitly marked as "old, unused" but remain in the codebase. This creates maintenance burden and potential confusion about which search implementation is active.
  - **L5628:** Naming collision risk — `searchInput` is defined in both the first StyleSheet (L5267, for the folder picker) and the second StyleSheet `s` (L5628, for the legacy search bar). While these are in different StyleSheet objects and won't conflict at runtime, the duplicate name increases cognitive load during code review.
  - **L5786, L5794:** `elevation: 0` in shadow styles means Android devices will have no card shadow at all. If visual depth is desired on Android, this is a platform-specific visual downgrade that may not be intentional.
  - **L5747–5748:** Magic number dependency — `QUOTE_ROW_HEIGHT` and `QUOTE_ROW_SPACING` are referenced but not defined in this slice. If these constants change without updating dependent measurements, layout inconsistencies could occur.
  - **L5798–5799:** The `cardPressedNoShrink` variant uses a semi-transparent background (`rgba(128,128,128,0.1)`) that may not provide sufficient visual feedback on all device backgrounds, especially light backgrounds where a 10% grey overlay is nearly invisible.

- **Recommended Changes & Improvements:**
  - Remove the legacy `searchBar` and `searchInput` (L5613–5628) entirely if confirmed unused, or add a `@deprecated` JSDoc tag and a removal timeline to prevent accidental reuse.
  - Consider renaming the duplicate `searchInput` key to something like `legacySearchInput` or consolidating to a single definition to reduce confusion.
  - Add a comment explaining the rationale for `elevation: 0` on both shadow styles — whether this is intentional (no Android shadow by design) or a bug that should use a positive elevation value.
  - Consider increasing the `cardPressedNoShrink` background opacity from 0.1 to 0.15 or higher for better visibility on light backgrounds, or use a theme-aware color token instead of a hardcoded `rgba(128,128,128,0.1)`.
  - Extract `QUOTE_ROW_HEIGHT`, `QUOTE_ROW_SPACING`, and `QUOTE_ROW_SIMPLE_HEIGHT` into a shared constants file with validation that these values are consistent with other measurements that reference them.


---
<!-- chunk:m12-c021 in=3543 out=4010 verified=true -->

## `src/features/quotes/QuotesScreen.tsx` (Lines 5851–6025 of 6025)

- **Purpose:** This is the final segment of the `QuotesScreen.tsx` file, comprising two sections: (1) the tail end of a `StyleSheet.create()` block defining styles for quote cards (volume/spread text, bid/ask price columns, low/high rows), and (2) two self-contained React function components — `BrokerQuoteUpdatedTime` (displays broker-sourced server time) and `QuotesPingControl` (displays a toggleable gateway ping / trade latency readout). Together they close out the quotes feature's visual layer.

- **Why We Use It:** The styles enforce a strict visual grid for quote cards (tabular-nums for non-jittering numbers, explicit column alignment, responsive spacing). The `BrokerQuoteUpdatedTime` component isolates a 1-second timer into its own component so the parent list does not re-render on every tick. The `QuotesPingControl` component encapsulates a user-toggleable latency readout (gateway vs. trade) with accessibility support, so the quotes subheader can show live connection quality without polluting the main quote-rendering logic.

- **Line-by-Line & Comment Walkthrough:**

  - **L5851–5857:** Comment on L5851 explains that "volume and spread" is kept on a single horizontal line. `cardRow2` style (L5852–5857) sets `flexDirection: 'row'`, `alignItems: 'center'`, `flexWrap: 'nowrap'`, and `minWidth: 0` — preventing any wrapping and allowing the row to shrink below intrinsic content size to avoid overflow in narrow containers.

  - **L5859–5867:** `volSpreadText` style for the volume/spread text inside `cardRow2`. Uses `flex: 1` + `minWidth: 0` to fill available space, `FONT_SIZE.sm` / `LINE_HEIGHT.sm` for compact sizing, `FONT_WEIGHT.medium` for readability, `fontVariant: ['tabular-nums']` to prevent digit-width jitter on value changes, and `...TEXT_METRICS` spread for platform-specific text rendering (likely iOS CoreText optimization flags).

  - **L5869:** `statValue` is a minimal override applying only `FONT_WEIGHT.medium` — presumably spread on top of a base stat style elsewhere to make stat values slightly bolder.

  - **L5871–5876:** Comment on L5871 explains BID/ASK columns are "side by side, closer in the Simple view, spread out when stacked." `pricesRow` sets `flexDirection: 'row'`, `gap: 14`, `alignItems: 'center'` — a base row for the bid/ask columns.

  - **L5878–5880:** `pricesRowSimple` overrides only `gap: 10` — a tighter gap for the compact "Simple" view variant.

  - **L5882:** `pricesRowStacked` sets `width: '100%'` and `justifyContent: 'space-between'` — when the card stacks vertically, the bid and ask columns spread to opposite edges.

  - **L5884–5889:** Comment on L5884 says "One price column, aligned to the right." `priceBlock` uses `alignItems: 'flex-end'` (right-align), `minWidth: 0` (shrinkable), and `flexShrink: 0` (never compressed below content size) — each bid/ask column is right-aligned and never shrinks.

  - **L5891–5902:** Comment on L5891 says "The 'BID' / 'ASK' label with its small arrow." `labelWithTick` is a row with `alignItems: 'center'` and `marginBottom: 2` for a label-plus-arrow row. `priceLabel` uses `FONT_SIZE.xs`, `FONT_WEIGHT.medium`, `letterSpacing: 0` — a very small label above each price.

  - **L5904–5911:** Comment on L5904 explains "All digits have the same width, so the number does not jump when it changes." `priceValue` uses `maxWidth: '100%'`, `FONT_SIZE.xl`, `FONT_WEIGHT.semibold`, `fontVariant: ['tabular-nums']`, `textAlign: 'right'` — the main price display in a large, stable-width, right-aligned format.

  - **L5913–5926:** Comment on L5913 notes this row is "not used by the cards at the moment" — a low/high price row. `lowHighRow` is a flex-row with `justifyContent: 'flex-end'`, `gap: 16`, `marginTop: 2`. `lowHighText` uses `maxWidth: '100%'`, `FONT_SIZE.sm`, `FONT_WEIGHT.regular`, `fontVariant: ['tabular-nums']`.

  - **L5927:** `});` closes the `StyleSheet.create()` call.

  - **L5929–5932:** Block comment explains `BrokerQuoteUpdatedTime`: "Server Time: 12:34:56" is the broker's time of the newest price among watchlist symbols. It has its own 1-second timer so only this small text redraws, not the whole list. It never uses the phone's own clock. The JSDoc on L5932 summarizes: "Reads broker-owned timestamps without subscribing the whole list to price ticks."

  - **L5933:** `BrokerQuoteUpdatedTime` function signature. Props: `style: any` (untyped — see Issues), `active: boolean` (whether the screen is visible/active), `symbols: string[]` (watchlist symbol names to poll for quote data).

  - **L5934:** `const { t } = useTranslation()` — i18n translation function, used on L5963 for the "Server Time" label.

  - **L5935:** `const appForeground = useAppForeground()` — a custom hook returning whether the app is in the foreground. Used to pause timers when the app is backgrounded.

  - **L5938:** `const [updatedTime, setUpdatedTime] = useState('--')` — initial state is a placeholder dash string, displayed until the first broker timestamp is read.

  - **L5941:** `const symbolsKey = symbols.join('|')` — a pipe-delimited string key derived from the symbols array. This is used as a stable dependency in the useEffect below (L5960), avoiding re-subscription on every render as long as the symbol set hasn't changed.

  - **L5944–5960:** `useEffect` for the polling timer. L5946: Early return if `!active || !appForeground` — no timer when screen is hidden or app is backgrounded. L5949–5953: `readServerTime` inner function. L5950: On iOS, if `isIosScrollPaused()` returns true, the read is skipped (presumably to avoid jank during scroll animations). L5951–5953: `formatQuoteUpdatedTime` is called with an array of live quote snapshots obtained by splitting `symbolsKey` back into individual symbols, filtering out empty strings, and mapping each through `getCurrentLiveQuoteSnapshot`. L5956: Immediate first read. L5957: `setInterval` at 1000ms. L5959: Cleanup clears the interval. L5960: Dependency array is `[active, appForeground, symbolsKey]` — the effect restarts only when visibility, foreground state, or the symbol set changes.

  - **L5962–5963:** Comment explains "One line of text that shrinks a little if it does not fit (skip CoreText binary-search on iOS)." The JSX renders a `<Text>` with `numberOfLines={1}`, `adjustsFontSizeToFit` set to `Platform.OS !== 'ios'` (disabled on iOS to avoid CoreText performance penalty), and `minimumFontScale={0.75}`. Content is `{t('Server Time')}: {updatedTime}`.

  - **L5964:** Closing brace of `BrokerQuoteUpdatedTime`.

  - **L5966–5969:** Block comment describes `QuotesPingControl`: a clickable ping readout on the right side of the Quotes subheader. Default shows `Ping: <gatewayTime>` (Binary TCP wire RTT). On tap toggles to `Trade Time: <tradeTime>` (latest order execution latency). Tap again returns to gateway ping.

  - **L5970–5980:** `QuotesPingControl` function signature and type annotation. Props: `T: ThemeColors`, `palette: QuotesPalette`, `active: boolean`, `generationKey: string` (changes when broker/account session changes).

  - **L5981:** `const { t } = useTranslation()` — i18n for label text.

  - **L5982:** `const appForeground = useAppForeground()` — foreground detection.

  - **L5983:** `const [showTradeTime, setShowTradeTime] = useState(false)` — toggle state, defaulting to showing gateway ping.

  - **L5984:** `useTcpStatusPoller({ enabled: active && appForeground })` — a hook that polls TCP connection status, enabled only when the screen is active and the app is foregrounded.

  - **L5985:** `const { gatewayLatencyMs, tradeLatencyMs } = useConnectionLatency(active)` — a custom hook providing two latency values: gateway-level RTT and trade-level latency.

  - **L5988–5990:** `useEffect` that resets `showTradeTime` to `false` whenever `generationKey` changes — i.e., when the broker/account session changes, the display resets to gateway ping mode.

  - **L5992–5994:** `handleToggleMode` is a `useCallback` that toggles `showTradeTime` using the functional updater form `(current) => !current`, avoiding stale closure issues.

  - **L5996–5998:** `activeLatencyMs` selects `tradeLatencyMs` or `gatewayLatencyMs` based on toggle state. `formattedLatency` formats the numeric latency into a display string via `formatLatencyWithUnit`. `hasLatency` checks whether `activeLatencyMs` is a finite number.

  - **L5999–6003:** Color logic: if no latency data (`!hasLatency`), use `palette.secondaryText` (muted). If latency < 200ms, use `T.trading.profit` (green). Otherwise use hardcoded `'#F59E0B'` (amber/warning). This provides visual connection-quality feedback.

  - **L6005:** `labelText` is either `t('Trade Time')` or `t('Ping')` based on `showTradeTime`.

  - **L6007–6023:** JSX return. L6008: `FastPressable` wrapper (a performance-optimized touchable, likely from a library like `react-native-gesture-handler` or a custom component). L6009: `onPress={handleToggleMode}`. L6010: `hitSlop={8}` for accessibility/touch target expansion. L6011: `unstable_pressDelay={0}` — zero delay for immediate response. L6012: `latencyLabel="quotes.ping.toggle"` — likely used by the FastPressable for performance instrumentation. L6013–6014: Accessibility role and label with dynamic content. L6015: Style `s.pingToggleButton`. L6017: Outer `<Text>` with `numberOfLines={1}`, `adjustsFontSizeToFit` (disabled on iOS), `minimumFontScale={0.75}`. L6018: Inner `<Text>` for the label portion (`labelText`) with `s.subGrey` + dynamic `color: palette.secondaryText`. L6019: A space character. L6020: Inner `<Text>` for the latency value with `s.subLive` + dynamic `color: valueColor`.

  - **L6024:** Closing brace of `QuotesPingControl`.

  - **L6025:** Empty final line (file end).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. The components consume data from hooks (`useConnectionLatency`, `getCurrentLiveQuoteSnapshot`, `useTcpStatusPoller`) and utility functions (`formatLatencyWithUnit`, `formatQuoteUpdatedTime`) defined elsewhere. The comment on L5967 references "Binary TCP wire RTT / gateway ping" indicating an underlying Binary TCP protocol, but no raw protocol details are in this slice.

- **Strengths:**
  1. **L5935, L5982:** Foreground-aware timer gating (`useAppForeground`) prevents wasted CPU/battery when the app is backgrounded.
  2. **L5941:** Using `symbols.join('|')` as a derived key for the useEffect dependency array is a clean pattern to avoid re-subscription on reference-inequality-only changes.
  3. **L5950:** iOS scroll-pause awareness (`isIosScrollPaused()`) prevents unnecessary state updates during scroll animations, improving scroll performance.
  4. **L5963, L6017:** `adjustsFontSizeToFit={Platform.OS !== 'ios'}` correctly disables CoreText binary-search on iOS, avoiding a well-known iOS performance issue.
  5. **L5988–5990:** Resetting toggle state on `generationKey` change prevents stale display after session changes.
  6. **L5992–5994:** Functional state updater in `handleToggleMode` avoids stale closure bugs.
  7. **L6013–6014:** Proper accessibility role and dynamic label for screen readers.
  8. **L5865, L5909, L5925:** `fontVariant: ['tabular-nums']` used consistently for all numeric displays, preventing layout jitter on value changes.

- **Issues, Bugs & Risks:**
  1. **L5933:** `style: any` — the `style` prop is untyped. This defeats TypeScript's type checking. Should be `TextStyle` or `StyleProp<TextStyle>`.
  2. **L5952:** `symbolsKey.split('|').filter(Boolean)` — if a symbol name itself contains a pipe character `|`, the split/join round-trip on L5941 and L5952 would produce incorrect results. This is unlikely in practice for financial instrument symbols but is a latent parsing bug.
  3. **L5950:** `isIosScrollPaused()` is called inside the interval callback but is not listed in the dependency array (L5960). If the scroll-pause state changes between ticks, the interval won't re-create — but since it's read dynamically inside the callback rather than as a React dependency, this is acceptable as a guard, though it means the guard is evaluated at poll time rather than at subscription time.
  4. **L5996–6003:** The color logic has three branches (no data → secondary, <200ms → profit/green, ≥200ms → amber `'#F59E0B'`). There is no threshold for "very bad" latency (e.g., >1000ms could warrant red), and the 200ms threshold is a magic number without documentation.
  5. **L5984:** `useTcpStatusPoller` is called but its return value is not captured or used. If this hook has side effects that the component depends on, the omission is intentional; if the hook returns useful status data, discarding it may be wasteful.
  6. **L6011:** `unstable_pressDelay={0}` — the `unstable_` prefix signals an API that may change. If the underlying library updates, this could break silently.
  7. **L5963:** `minimumFontScale={0.75}` — if the text is very long (e.g., a very long locale string for "Server Time"), 0.75 scale might still overflow on narrow screens. No truncation fallback is provided beyond `numberOfLines={1}`.

- **Recommended Changes & Improvements:**
  1. **L5933:** Replace `style: any` with `style: StyleProp<TextStyle>` for proper type safety.
  2. **L5941:** Consider using a more robust key derivation, e.g., `JSON.stringify(symbols)` or a hash, to avoid the pipe-delimiter parsing fragility if symbol names ever contain `|`.
  3. **L5999–6003:** Extract the 200ms threshold to a named constant (e.g., `LATENCY_GOOD_THRESHOLD_MS = 200`) and consider adding a "bad" tier (e.g., >500ms → red) for clearer visual feedback on poor connectivity.
  4. **L5984:** If `useTcpStatusPoller` returns useful data (e.g., connection state enum), capture and use it to provide richer status context (e.g., "Reconnecting..." vs. just hiding latency).
  5. **General:** Add a brief JSDoc comment above `QuotesPingControl` describing the expected `generationKey` format and its lifecycle (when it changes, what triggers it) for future maintainers.


---
<!-- chunk:m12-c022 in=10451 out=2754 verified=true -->

## `src/features/quotes/QuotesSymbolActionSheet.tsx` (Lines 1–650 of 1608)

- **Purpose:** This file implements a Quotes-screen-specific Liquid Glass bottom action sheet that opens when a user taps or long-presses a symbol row. It provides iOS-native Apple Liquid Glass visual effects (UIGlassEffect on iOS 26+, fallback frosted BlurView on iOS 16–18) and Android blur via `expo-blur`. The sheet contains configurable action rows (New Order, Chart, Properties, Market Statistics, etc.) and supports drag-to-dismiss on iOS, reduce-motion accessibility, and dynamic theme adaptation (dark/light). It operates via a module-level external store pattern, deliberately isolated from the app's shared action sheet infrastructure.

- **Why We Use It:** The component is designed as a Quotes-only sheet to avoid coupling with the shared UI store, preventing cross-screen performance degradation. The iOS Liquid Glass architecture (lines 12–25) specifically targets iOS 26+ hardware UIKit `UIGlassEffect` with safe runtime probing (`loadNativeIosGlassRuntime`) for OTA safety. The external store pattern (lines 154–172) enables synchronous state management without React context overhead. The `useSyncExternalStore` integration (line 535) provides React 18 concurrent-safe subscription to module-level state.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–36:** File header comment describing the sheet's purpose, iOS Liquid Glass architecture (iOS 26+ native UIGlassEffect vs iOS 16–18 BlurView fallback), Android blur behavior, and isolation from shared UI store. Comments explain the design rationale for keeping ancestor opacity at 1 to prevent UIKit from dropping UIGlassEffect.

  - **L38–83:** Import statements for React Native primitives (`View`, `Text`, `StyleSheet`), animation libraries (`react-native-gesture-handler`, `react-native-reanimated`), expo modules (`expo-blur`, `expo-linear-gradient`), and internal utilities (`useDeferredThemeMode`, `FastPressable`, `resolveOptionalExpoHaptics`, `loadNativeIosGlassRuntime`, typography constants, `registerInteractionLifecycleHandler`).

  - **L85:** Type alias `QuotesSymbolActionSheetIconName` extracting Ionicons component prop type for type-safe icon names.

  - **L87–99:** Type definition `QuotesSymbolActionSheetAction` with fields: `label` (required), `icon?` (optional Ionicons name), `selected?` (active mode indicator), `danger?` (destructive red styling), `disabled?` (non-interactive), `activateOnPressIn?` (fires on touch-down instead of press-up), `onPress?` (callback). Comments explain each field's purpose.

  - **L101–108:** Type definition `QuotesSymbolActionSheetConfig` containing `title`, `visualKey` (for React list keys), `actions` array, and optional `onClose` callback. Comments explain each field.

  - **L110–115:** Type `QuotesSymbolActionSheetSnapshot` storing internal state: `config` (sheet configuration or null), `revision` (monotonic counter for race condition prevention), `visible` (boolean visibility flag).

  - **L117–120:** Exported `quotesSymbolActionSheetBlurTargetRef` shared ref for Android optical glass blur targeting. Comment explains it enables blur strictly inside the sheet card while keeping background sharp.

  - **L122–131:** Animation timing constants: `QUOTES_SHEET_OPEN_BACKDROP_MS` (160ms backdrop fade-in), `QUOTES_SHEET_OPEN_SURFACE_MS` (200ms sheet slide-up), `QUOTES_SHEET_CLOSE_MS` (150ms close), drag dismiss distance (72px), velocity threshold (650 px/s), rubber-band max stretch (36px), iOS close orb size (36px) and gap (10px).

  - **L133–143:** Spring animation configs: `QUOTES_IOS_OPEN_SPRING` (damping 24, stiffness 340, mass 0.74) and `QUOTES_IOS_SETTLE_SPRING` (damping 22, stiffness 360, mass 0.72) for critical-damped buoyant iOS 26 Liquid Glass motion.

  - **L145–152:** Layout constants: sheet handle height (20px), title height (40px), row height (51px), max width (460px), corner radius (28px), rim width (1px iOS, 1.5px other platforms).

  - **L154–160:** Module-level external store initialization: `listeners` Set for subscribers, `snapshot` object frozen with initial hidden state (config null, revision 0, visible false).

  - **L162–165:** `publishSnapshot` function: freezes next snapshot, iterates listeners to notify all subscribers. Immutable state pattern prevents mutation bugs.

  - **L167–170:** `subscribe` function: adds listener to Set, returns unsubscribe function that deletes from Set. Standard external store subscription pattern.

  - **L172:** `getSnapshot` function: returns current snapshot for `useSyncExternalStore` compatibility.

  - **L174–191:** `commitHidden` function: validates revision matches before closing (race condition prevention), increments revision, publishes hidden snapshot, calls optional `onClose` callback. Returns boolean indicating success.

  - **L193–200:** Exported `presentQuotesSymbolActionSheet` function: synchronously publishes new snapshot with provided config, increments revision, sets visible true. Entry point for opening the sheet.

  - **L202–209:** Exported `hideQuotesSymbolActionSheet` function: checks visibility guard, calls `commitHidden` with current revision. Returns false if already closed.

  - **L211–224:** `triggerIosGlassTaptic` function: optional iOS haptic feedback with platform guard (iOS only), try-catch for safe fallback, resolves `expo-haptics` module, fires `impactAsync` with light/soft style, catches promise rejections silently. Comments explain OTA safety (silent on Android or missing ExpoHaptics).

  - **L226–261:** `writeHiddenValuesOnUI` function: executes worklet on UI thread to cancel all animations, sets host opacity to 1 on iOS (critical invariant to prevent UIKit from dropping UIGlassEffect) or 0 on other platforms, resets backdrop to 0, sheet to entry position, scale to 1. Comment emphasizes the iOS 26 invariant at lines 253–254.

  - **L263–331:** `startOpenAnimationOnUI` function: worklet that cancels existing animations, sets host opacity to 1, branches on `motionReduced` (immediate snap vs animated). Animated path: backdrop fades in with cubic easing (160ms), sheet slides from entry position using spring on iOS or timing on Android (200ms). Comment explains pure 1:1 scale for iOS 26 to avoid distorted scaling artifacts.

  - **L333–398:** `startCloseAnimationOnUI` function: worklet that cancels animations, branches on `motionReduced`, animates backdrop fade-out (quad easing) and sheet slide-down (cubic easing) using `closeDuration`, keeps scale at 1 on iOS. Parameterized duration allows flexible close timing.

  - **L400–429:** Type `LiquidGlassThemeSpec` defining all theme colors for dark/light modes: backdrop, blur settings, glass hairline border, rim gradient, body gradient, bevel colors, shadows, handle, title, divider, row icon/text, danger, disabled, selected check, pressed pill, close orb, reduced transparency background.

  - **L431–481:** `buildLiquidGlassTheme` dark mode return value: transparent backdrop, iOS uses `systemThinMaterialDark` at intensity 94 for silky frosted glass bokeh, Android uses `systemUltraThinMaterialDark` at intensity 46. Rim gradients, body gradients, and all color values tuned for dark mode Apple glass aesthetics. Comments explain frosted glass depth vs bare transparency.

  - **L484–527:** Light mode return value: transparent backdrop, iOS uses `systemThinMaterialLight` at intensity 96, Android uses `default` at intensity 44. Bright rim gradients, subtle body gradients, dark text colors for light mode contrast. Consistent pattern with dark mode but adjusted for light aesthetics.

  - **L529–537:** Component definition `QuotesSymbolActionSheetHost` with memo wrapper. Uses `useSyncExternalStore` to subscribe to module store, extracts `config` and `isIOS` flag. Comment explains deliberate bypass of shared UI store.

  - **L539–547:** Theme mode logic: uses `useDeferredThemeMode(140)` for deferred updates when sheet is closed, `useThemeModeState` with callback that selects immediate theme when visible or deferred when hidden. Prevents theme switches from blocking the visible screen.

  - **L549–550:** Computes `isDark` boolean, memoizes `glass` theme using `buildLiquidGlassTheme` to avoid rebuilding on every render.

  - **L552–557:** Memoized `nativeIosGlass` runtime resolution: loads iOS 26 `expo-glass-effect` runtime if iOS, returns null otherwise. Comment explains OTA safety for iOS 16–18 or binaries without Xcode 26 SDK.

  - **L559–560:** Safe area insets and window dimensions hooks for layout calculations.

  - **L562–563:** State for accessibility: `reduceMotion` and `reduceTransparency` booleans.

  - **L565–569:** Android blur activation state: `androidBlurActive` with comment explaining the two-frame delay pattern (line 566–568) to ensure `blurTargetId` resolves before `blurMethod` switches to `dimezisBlurViewSdk31Plus`.

  - **L571–575:** Refs for closing state tracking: `isClosing` state, `isClosingRef` (sync ref), `openedRevisionRef` (tracks current open revision), `closeTimerRef` (timeout handle), `hasWrittenHiddenRef` (hidden state guard).

  - **L577–581:** Shared values for animations: `hostOpacity` (1 on iOS, 0 on Android initially), `backdropOpacity` (0), `sheetTranslateY` (windowHeight), `sheetScaleX` and `sheetScaleY` (1). These control the sheet's visual position and scale.

  - **L583–596:** Layout calculations: `actionCount` from config, `hasTitle` boolean, `bottomInset` (min 14px), `iosOrbReserveHeight` (46px on iOS), `estimatedMainCardHeight` (handle + title + rows + padding), `maxMainCardHeight` (windowHeight minus insets), `needsScroll` boolean when estimated exceeds max.

  - **L598–601:** `entryTranslateY` calculation: min of 86% window height or sum of card height + orb reserve + bottom inset + 28px padding. This positions the sheet's offscreen starting point.

  - **L602–605:** Refs syncing layout values: `entryTranslateYRef` and `reduceMotionRef` keep latest values for worklet access without stale closures.

  - **L607–612:** `clearCloseTimer` callback: clears timeout if exists, sets to null. Prevents memory leaks from dangling timers.

  - **L614–632:** useEffect for Android blur activation: returns early if not Android, resets `androidBlurActive` when hidden, sets to true in `requestAnimationFrame` when visible. Cleanup cancels animation frame. Comment explains the blur target resolution timing issue.

  - **L634–650:** useEffect for accessibility: sets `mounted` flag, asynchronously checks `isReduceMotionEnabled` and `isReduceTransparencyEnabled` (iOS only), updates state if still mounted. Prevents state updates after unmount.


---
<!-- chunk:m12-c023 in=9154 out=4026 verified=true -->

## `src/features/quotes/QuotesSymbolActionSheet.tsx` (Lines 651–1300 of 1608)

- **Purpose:** This file segment is the rendering and interaction logic for `QuotesSymbolActionSheet`, a floating action sheet component used in the Quotes feature of the RTX5 mobile trading terminal. It manages the sheet's open/close lifecycle, iOS-specific drag-to-dismiss gestures with Liquid Glass visual effects, action row rendering, close orb buttons, and accessibility-aware animation orchestration using Reanimated shared values.

- **Why We Use It:** This component provides a polished, platform-native action sheet experience for symbol-related operations (e.g., adding to watchlist, setting alerts) that appears contextually when users interact with trading symbols. The iOS Liquid Glass treatment mirrors Apple's iOS 26 design language for a premium feel. The extensive accessibility handling (reduce motion, reduce transparency) ensures WCAG compliance. The drag-to-dismiss gesture gives native iOS users an expected interaction pattern. Consumers are likely the Quotes list items or symbol detail views that trigger this sheet.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–664:** Sets up `AccessibilityInfo` listeners for `reduceMotionChanged` and iOS-only `reduceTransparencyChanged` accessibility preferences. The cleanup function in the returned effect sets `mounted = false`, removes both subscriptions. The iOS-only transparency subscription is conditionally created (`transparencySub`). This ensures the component respects system-level accessibility settings and updates its visual rendering accordingly.

  - **L666–721:** `useLayoutEffect` manages the entry animation lifecycle. When `!current.visible || !config`, it clears timers, resets refs (`openedRevisionRef`, `isClosingRef`), and writes "hidden" values to UI (opacity 0, translate off-screen) via `writeHiddenValuesOnUI`. Lines 688–693 add a guard: if `openedRevisionRef.current === current.revision`, the effect bails early—this prevents layout/accessibility updates from re-triggering entry animations or re-opening a dismissing sheet (which would trap touches on iOS due to `zIndex: 10000`). Lines 695–709 clear any pending close timer, set the revision ref, reset closing state, and call `startOpenAnimationOnUI` with all shared values and the entry translateY. The dependency array at L710–721 includes all shared values and config properties to re-run when animation parameters change.

  - **L723–770:** `useEffect` registers an interaction lifecycle handler via `registerInteractionLifecycleHandler`. On `'suspend'` phase (Control Center, Notification Center, Face ID, incoming call, app switch), it force-resets the sheet to hidden state: clears timers, resets refs, writes hidden UI values, and calls `hideQuotesSymbolActionSheet()` if the snapshot shows visible. For non-suspend phases, if the sheet isn't visible, it similarly resets to hidden state. The comment at L723–725 explicitly states this prevents `zIndex: 10000` overlays from blocking touches after system interruptions—critical on iOS where such interruptions are common. Dependencies at L762–770 mirror the shared values used.

  - **L772:** Simple cleanup effect: returns `clearCloseTimer` as the cleanup function, ensuring the timer is cleared on unmount.

  - **L774–818:** `finishAnimatedCloseWithDuration` is a `useCallback` that handles the close animation with configurable duration and optional haptic feedback. Lines 775–777 guard against double-close (`!current.visible || isClosingRef.current`). Line 779–781 triggers `triggerIosGlassTaptic('light')` if `withHaptic` is true—provides tactile feedback mimicking native iOS interactions. Lines 783–797 capture the current revision, set closing state, clear any existing timer, and call `startCloseAnimationOnUI`. Lines 799–802 short-circuit for `reduceMotion` accessibility: immediately commits hidden without animation. Lines 804–807 set a timer for `durationMs` to call `commitHidden` after the animation completes. Dependency array includes all shared values and `current.revision`/`current.visible`.

  - **L820–822:** `finishAnimatedClose` is a convenience wrapper calling `finishAnimatedCloseWithDuration` with the standard `QUOTES_SHEET_CLOSE_MS` duration and no haptic. Used for programmatic/back-button closes.

  - **L824–826:** `handleCloseOrbPress` calls `finishAnimatedCloseWithDuration` with haptic enabled—used when the user taps the `×` close orb button, providing the iOS-native haptic tap confirmation.

  - **L828–834:** `completeDragDismissFromUI` calculates a dynamic close duration based on drag velocity. The formula clamps `velocityY` to max 1600, subtracts 3% of it from `QUOTES_SHEET_CLOSE_MS`, and clamps the result between 105–185ms. This makes fast flicks dismiss faster while gentle drags take longer—mimicking iOS native sheet physics. Calls `finishAnimatedCloseWithDuration` with the computed duration and haptic.

  - **L836–847:** `useEffect` registers a `BackHandler` for Android hardware back button. If the sheet is visible, it calls `finishAnimatedClose()` and returns `true` to consume the event. The cleanup removes the subscription. This ensures Android users can dismiss the sheet with the back button.

  - **L849–859:** `hideImmediately` writes hidden values directly to UI without animation—used for instant visual reset. Note: uses `entryTranslateY` (not `entryTranslateYRef.current`) which is likely a prop value for the resting position.

  - **L861–875:** `runAction` handles tapping an action row. Guards against disabled/selected actions and invisible sheet. Captures the current revision, clears close timer, hides immediately (no animation), then calls `action.onPress?.()` in a try/finally block. The `finally` always calls `commitHidden(revision)` to ensure state consistency even if `onPress` throws. This pattern prevents orphaned animation states.

  - **L877–948:** `iosDragPanGesture` is a `useMemo`-ized Reanimated `Gesture.Pan()` for iOS drag-to-dismiss. Comment at L877–879 explains the 120Hz elastic rubber-band behavior. Lines 885–888 configure the gesture: enabled only when visible and not closing, with `activeOffsetY([-8, 8])` and `failOffsetX([-24, 24])` to distinguish vertical dismiss from horizontal scroll. Lines 889–905 (`onUpdate`): downward drag (`ty >= 0`) moves 1:1 with finger and fades backdrop; upward drag (`ty < 0`) applies iOS hyperbolic rubber-band with damped translation and subtle scale stretch (max 2.2% scaleY, 0.77% scaleX compression). Lines 907–920 (`onEnd`): determines dismissal via distance threshold (`QUOTES_IOS_DRAG_DISMISS_DISTANCE_PX`) or velocity threshold (`QUOTES_IOS_DRAG_DISMISS_VELOCITY_PX_S`). Dismissal calls `completeDragDismissFromUI` via `runOnJS`; non-dismissal springs back to rest position. Lines 921–937 (`onFinalize`): handles cancelled gestures (system banner, notification, app switcher)—either finishes dismiss if past threshold or springs back. The comment at L924–927 emphasizes preventing stranded offscreen sheets with blocking `zIndex: 10000`.

  - **L938–948:** Dependency array for `iosDragPanGesture` includes all shared values, `current.visible`, `isClosing`, `isIOS`, and `completeDragDismissFromUI`—ensures gesture recreation when state changes.

  - **L950–952:** `hostStyle` uses `useAnimatedStyle` for the host container opacity. On iOS, opacity is always 1 (the sheet manages its own visibility); on other platforms, it uses the animated `hostOpacity` value.

  - **L954–956:** `backdropStyle` applies the animated `backdropOpacity` shared value directly—controls the dimming overlay behind the sheet.

  - **L958–964:** `sheetStyle` applies the animated transform: `translateY`, `scaleX`, `scaleY` from shared values—used for the drag gesture's 1:1 tracking and rubber-band stretch.

  - **L966–968:** Logic for native iOS Liquid Glass: `useNativeIosLiquidGlass` is true only when `isIOS && nativeIosGlass && !reduceTransparency`. `NativeGlassView` resolves the actual component (or null). `glassColorScheme` maps `isDark` to `'dark'`/`'light'` for the native glass appearance.

  - **L970–980:** `cardOuterStyle` is platform-conditional: iOS uses shadow properties (`shadowColor`, `shadowOpacity`, `shadowRadius: 28`, `shadowOffset: {0, 12}`); other platforms use a hairline border with `glass.outerContactBorderColor`. This differentiates the visual treatment per platform.

  - **L982–1050:** `renderActionRows` renders the action items. Lines 983–985 return null if no config. Lines 987–999 map over `config.actions`, computing `disabled` state, `showDivider` (shown for non-first items or when `hasTitle` is true), `inkColor` (text color based on disabled/danger/normal), and `iconColor` similarly. Lines 1001–1049 render each row as a `React.Fragment` with optional divider `View` and a `FastPressable` containing the icon, label text, and optional checkmark. Key at L1002 includes `config.visualKey`, `action.label`, and `index` for unique identification. Lines 1010–1023: `FastPressable` has accessibility props, `activateOnPressIn` for non-iOS fast activation, `latencyLabel` for performance monitoring, and pressed-state styling with pill background. Lines 1025–1045: renders optional icon (Ionicons), label text (truncated to 1 line), and optional checkmark for selected state.

  - **L1052–1157:** `renderIosCloseOrb` renders the iOS-only circular close button. Lines 1054–1057 return null for non-iOS. Lines 1059–1073 define `orbButtonContent` as a `FastPressable` with "close" icon, accessibility label, and testID. Lines 1075–1100: if `NativeGlassView` exists (iOS 26+), wraps the orb in a native glass container with shadow. Lines 1103–1156: fallback for iOS 16–18 uses a `LinearGradient` rim with inner bevel border, conditional rendering for `reduceTransparency` (solid background vs `BlurView` + gradient wash), and the orb content. The comment at L1052–1053 references Apple's iOS 26 Notification Centre glass button as design inspiration.

  - **L1159–1196:** `renderCardHeader` renders the grab handle pill and optional title. Lines 1162–1184 define `headerContent` with a centered grab handle pill (for drag affordance) and optional symbol title text. Lines 1187–1193: if iOS with scroll needed and drag gesture available, wraps header in `GestureDetector` with the `iosDragPanGesture`—allows dragging from the header area to dismiss. Lines 1195: otherwise returns unwrapped content.

  - **L1198–1220:** `renderCardInnerBody` composes the header and action rows. Lines 1203–1213: if `needsScroll` is true (short landscape viewports), wraps action rows in a `ScrollView` with `bounces={false}`, `showsVerticalScrollIndicator={false}`, `keyboardShouldPersistTaps="always"`, and `canCancelContentTouches` on iOS. Lines 1214–1217: otherwise renders action rows in a plain `View`.

  - **L1222–1300:** `renderMainGlassCard` renders the main floating card. Lines 1222–1228 comment block explains the three rendering paths: iOS 26+ native `GlassView`, iOS 16–18 `BlurView` with Fresnel rim, and Android `BlurView`. Lines 1230–1261: native glass path uses `NativeGlassView` with `glassEffectStyle="regular"`, includes a hairline specular rim overlay, and renders `renderCardInnerBody()` inside. Lines 1264–1300: fallback path uses `LinearGradient` for the diagonal Fresnel rim (colors from `glass.rimGradient`, locations `[0, 0.34, 0.68, 1]`), inner surface with bevel border, and conditional blur layer—`reduceTransparency` gets a solid background color, otherwise uses `BlurView` with configurable intensity/tint. The `testID` props enable E2E testing.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI rendering component with no direct network calls.

- **Strengths:**
  - Lines 688–693: The revision guard pattern prevents subtle race conditions where mid-animation state changes could re-trigger animations or trap touches—a sophisticated solution to a real iOS bug class.
  - Lines 723–770: The interaction lifecycle handler is production-hardened against iOS system interruptions (Control Center, notifications, Face ID) that commonly leave sheets in zombie states.
  - Lines 799–802: `reduceMotion` accessibility is properly handled by skipping animations entirely and committing immediately—respecting user preferences.
  - Lines 877–948: The iOS drag gesture implementation faithfully reproduces Apple's native sheet physics with hyperbolic rubber-band, velocity-based dismissal thresholds, and proper finalization handling.
  - Lines 921–937: The `onFinalize` handler explicitly handles gesture cancellation (system banners, app switcher) to prevent stranded invisible overlays—a commonly overlooked edge case.
  - Lines 861–875: The `try/finally` pattern in `runAction` guarantees state consistency even if `action.onPress()` throws an exception.
  - Lines 1010–1023: `FastPressable` with `latencyLabel` enables performance telemetry; `activateOnPressIn` for non-iOS provides snappier touch response.
  - Lines 1001–1002: Unique `key` generation using `config.visualKey`, label, and index prevents React reconciliation issues.

- **Issues, Bugs & Risks:**
  - Line 772: `useEffect(() => clearCloseTimer, [clearCloseTimer])` only clears the timer on unmount. If `clearCloseTimer` identity changes between renders (unlikely but possible with a non-memoized dependency), the previous timer won't be cleaned up. This is a minor risk given the ref-based pattern but worth noting.
  - Line 831: The velocity-based duration formula `Math.round(QUOTES_SHEET_CLOSE_MS - Math.min(velocityY, 1600) * 0.03)` could produce unexpected results if `QUOTES_SHEET_CLOSE_MS` is less than 105ms (the minimum clamp). While unlikely in practice, the constant should be validated.
  - Lines 889–905: The `onUpdate` worklet doesn't account for `reduceMotion` preference—if accessibility reduce motion is active and the gesture is somehow still enabled, it would animate. However, L886's `.enabled(current.visible && !isClosing)` should prevent this in most cases, and `reduceMotion` would have already hidden the sheet.
  - Lines 950–952: The `hostStyle` opacity is hardcoded to `1` for iOS. If the sheet ever needs to animate in/out as a whole unit on iOS (rather than just the inner card), this would need adjustment.
  - Line 1013: `activateOnPressIn` depends on `!needsScroll`—if `needsScroll` changes dynamically (e.g., orientation change), the press-in activation behavior changes mid-lifecycle, which could confuse users.
  - Lines 1088, 1243: The `key` props on `NativeGlassView` include `current.revision`—this forces component recreation on every open, which is intentional for native glass but could cause performance issues if sheets are opened/closed rapidly.

- **Recommended Changes & Improvements:**
  - Add a comment documenting the expected range of `QUOTES_SHEET_CLOSE_MS` and validate it's greater than the minimum clamp value (105ms) to avoid the velocity formula producing inconsistent results.
  - Consider adding a `testID` to the backdrop element for E2E test coverage of backdrop tap-to-dismiss behavior.
  - The `renderActionRows` function at L982 could benefit from memoization (`useMemo`) if the config object is stable across renders, avoiding re-renders of the action list on unrelated state changes.
  - Lines 1287–1300 are cut off (mid-expression). Ensure the `BlurView` intensity/tint props and the closing tags are complete in the subsequent slice to avoid syntax errors.
  - Consider extracting the glass theme configuration (colors, gradients, blur settings) into a separate theming utility to reduce coupling and enable consistent glass styling across other sheet/modal components in the app.


---
<!-- chunk:m12-c024 in=8139 out=6807 verified=true -->

## `src/features/quotes/QuotesSymbolActionSheet.tsx` (Lines 1301–1608 of 1608)

- **Purpose:** This is the final segment of a React Native action sheet component (`QuotesSymbolActionSheet`) that provides an iOS/Android-native-feeling bottom sheet for symbol-related actions (e.g., adding/removing symbols from a watchlist). It handles the glass/blurred backdrop, the floating sheet layout, close interactions, and all associated StyleSheet definitions.

- **Why We Use It:** This component provides a modally-dismissible, visually polished action sheet for symbol interactions within the Quotes feature. It uses `react-native-gesture-handler` for drag-to-dismiss on iOS, `react-native-reanimated` for animated show/hide transitions, and a layered glass/blur effect to match modern iOS design language (liquid glass aesthetic). The component is consumed by the Quotes screen to surface per-symbol actions to the user.

- **Line-by-Line & Comment Walkthrough:**
  - **L1301–1313:** A blur layer configuration inside the main glass card. Sets `blurReductionFactor` from the glass config, conditionally applies `blurMethod` on Android (uses `'dimezisBlurViewSdk31Plus'` when active, otherwise `'none'`), and sets `blurTarget` on Android to a ref for blur sampling. On iOS, both are `undefined` (native iOS glass handles it). This is the final property set of a `BlurView` component (closing `/>` at L1313).
  - **L1314:** Closes the conditional render (`{... && (<BlurView .../>)}` pattern) for the Android blur layer.
  - **L1315:** Blank separator line.
  - **L1316–1323:** A `LinearGradient` that provides a translucent "liquid crystal glass wash" effect (comment: no white top shadow). Colors come from `glass.bodyGradient`, direction is top-to-bottom (`{x:0.5, y:0}` to `{x:0.5, y:1}`), `pointerEvents="none"` makes it non-interactive, and it fills the parent via `StyleSheet.absoluteFillObject`.
  - **L1325:** Renders `renderCardInnerBody()` — the actual action items, title, and other content inside the glass card.
  - **L1326–1330:** Closes the inner card `<View>`, the outer `LinearGradient` wrapper, the outer `<View>`, and ends the `renderMainGlassCard` function.
  - **L1332–1357:** `renderFloatingSheetContent` — renders the complete floating sheet content. Returns `null` if `config` is falsy (L1333–1335). Builds a `stack` containing `renderIosCloseOrb()` and `renderMainGlassCard()` inside a `floatingStack` View (L1339–1344). Comment at L1337–1338 warns against nesting non-direct-child Views inside `UIGlassContainerEffect` (causes UIKit backdrop sampling to collapse into bare transparency). On iOS, when `needsScroll` is false and `iosDragPanGesture` exists, wraps the stack in a `GestureDetector` with a `dragGestureWrap` (L1346–1354). Otherwise returns the bare `stack` (L1356).
  - **L1359:** Computes `isInteractive` — true only when the sheet is visible and not in a closing animation state.
  - **L1361–1405:** The component's main return JSX. The root `<View>` at L1362 sets `pointerEvents` based on `isInteractive` (L1363), hides accessibility elements when non-interactive (L1364), makes it a modal for accessibility (L1365), sets `importantForAccessibility` (L1366), applies host styles with a `hiddenHost` opacity barrier when invisible (L1367), and has a `testID` for testing (L1368). Inside, a `Reanimated.View` at L1370 wraps everything with animated host styling (L1372). A backdrop `Reanimated.View` (L1375–1386) contains a `FastPressable` that triggers `finishAnimatedClose` on press, with accessibility label and latency label. The sheet position `Reanimated.View` (L1389–1402) positions the sheet at the bottom with dynamic padding for safe areas (`bottomInset`, `insets.left`, `insets.right`), using `Math.max(16, ...)` to ensure minimum padding. Inside it renders `renderFloatingSheetContent()` (L1401).
  - **L1406:** Closes the `forwardRef` / `memo` component definition.
  - **L1408–1607:** `StyleSheet.create` block defining all component styles.
  - **L1409–1411:** `animatedHost` — absolute fill positioning for the animated wrapper.
  - **L1413–1418:** `hiddenHost` — sets `opacity: 0` as a non-animated visibility barrier. Comment explains this prevents stale child opacity from making backdrop/sheet pixels visible after an interrupted UI-thread animation.
  - **L1420–1424:** `host` — absolute fill with very high `elevation` (10000) and `zIndex` (10000) to ensure the sheet renders above all other content.
  - **L1426–1432:** `sheetPosition` — absolute positioning at bottom, full width, with 16px horizontal padding.
  - **L1434–1437:** `dragGestureWrap` — centers content with full width.
  - **L1439–1443:** `floatingStack` — centers itself, uses `QUOTES_SHEET_MAX_WIDTH` for max width constraint.
  - **L1445–1450:** `iosCloseOrbRow` — flex-end aligned row for the iOS close orb, with bottom margin from `QUOTES_IOS_CLOSE_ORB_GAP`.
  - **L1452–1456:** `iosCloseOrbShadow` — shadow styling with border radius from orb size / 2, offset height 6, blur radius 16.
  - **L1458–1466:** `iosNativeGlassNativeGlass` — circular glass orb with continuous border curve, 1px border, fixed square dimensions from `QUOTES_IOS_CLOSE_ORB_SIZE`.
  - **L1468–1474:** `iosCloseOrbRim` — slightly larger circle (orb size + 2) with 1px padding, serving as a rim/border around the orb.
  - **L1476–1484:** `iosCloseOrbSurface` — inner surface of the orb with hairline border, continuous border curve, and overflow hidden.
  - **L1486–1492:** `iosCloseOrbPressable` — the tappable pressable area matching orb dimensions.
  - **L1494–1496:** `mainCardOuter` — outer border radius combining sheet radius and rim width.
  - **L1498–1501:** `iosNativeGlassCardClip` — continuous border curve for the native glass card clip.
  - **L1503–1507:** `iosNativeGlassBackdrop` — absolute fill with continuous border curve and sheet radius.
  - **L1509–1515:** `iosNativeGlassRimOverlay` — absolute fill overlay with 1px border and `zIndex: 2` to layer above other glass elements.
  - **L1517–1521:** `liquidRimFrame` — conditionally applies `borderCurve: 'continuous'` on iOS only, uses sheet radius + rim width, with padding equal to rim width.
  - **L1523–1528:** `mainCardSurface` — conditionally applies `borderCurve` on iOS, hairline border, overflow hidden.
  - **L1530–1533:** `mainBlurLayer` — absolute fill with sheet radius for the blur background layer.
  - **L1535–1540:** `handleWrap` — centered flex container for the drag handle pill, with top/bottom padding.
  - **L1542–1546:** `handlePill` — small pill shape (4px height, 40px width, 999 border radius) for the drag indicator.
  - **L1548–1552:** `titleWrap` — padding container for the title text.
  - **L1554–1560:** `titleText` — medium font size, semibold weight, with letter spacing and line height from design tokens.
  - **L1562–1564:** `actionsScroll` — `flexGrow: 0` to prevent the scroll container from growing unnecessarily.
  - **L1566–1568:** `actionsContent` — bottom padding for the actions content area.
  - **L1570–1573:** `divider` — hairline horizontal rule with 18px horizontal margin.
  - **L1575–1587:** `actionRow` — individual action row with center alignment, transparent border (for hit testing), continuous border curve on iOS, 18px border radius, hairline border, row direction with 14px gap, horizontal margin, minimum height from `QUOTES_SHEET_ROW_HEIGHT`, and 12px padding.
  - **L1589–1593:** `actionIconSlot` — fixed 24px width container for action icons.
  - **L1595–1602:** `actionLabel` — flexible text with xl font size, medium weight, subtle letter spacing.
  - **L1604–1606:** `selectedCheckIcon` — small left margin for a checkmark indicator.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI component with no network calls.

- **Strengths:**
  - L1337–1338: Excellent inline documentation of a known UIKit backdrop sampling bug, preventing future regressions.
  - L1413–1418: The `hiddenHost` opacity barrier is a robust defense against animation interruption race conditions on Android.
  - L1359–1366: Thoughtful accessibility handling with `accessibilityViewIsModal` and `importantForAccessibility` toggled based on visibility state.
  - L1394–1396: Uses `Math.max(16, insets.left + 8)` to ensure minimum padding even on devices with unusual safe area insets.
  - L1517–1528: Platform-conditional `borderCurve` application avoids Android crashes from unsupported properties.
  - L1240–1250 (referenced): Guard against stale closure captures of the latest `symbol`.

- **Issues, Bugs & Risks:**
  - L1422: `elevation: 10000` and `zIndex: 10000` are extremely high values. While effective, they may cause unexpected stacking context issues if other overlays (toasts, modals) also use high z-index values. A named constant would be more maintainable.
  - L1304: The blur method string `'dimezisBlurViewSdk31Plus'` is hardcoded; if the library version changes or the blur method name differs, this will silently fail on Android SDK 31+ devices.
  - L1470–1473: The `iosCloseOrbRim` dimensions (`QUOTES_IOS_CLOSE_ORB_SIZE + 2`) assume a 1px rim, but the `padding: 1` at L1472 may not perfectly align with the border radius math if the orb size is odd.
  - No explicit memory cleanup or `useEffect` cleanup is visible in this slice for gesture detector or animation subscriptions (though those may be in earlier segments of the file).

- **Recommended Changes & Improvements:**
  - Extract magic numbers like `10000` (elevation/zIndex) into named constants (e.g., `SHEET_Z_INDEX`).
  - Add a comment explaining why `elevation: 10000` is necessary (likely to override other high-z overlays in the app).
  - Consider using a configuration constant for the Android blur method string to decouple from library implementation details.

---

## `src/features/quotes/quoteUpdatedTime.ts` (Lines 1–33 of 33)

- **Purpose:** Provides a utility function `formatQuoteUpdatedTime` that extracts the newest server-supplied tick timestamp from an array of quote objects and formats it as an "HH:MM:SS" time string in broker time. Returns `"--"` when no valid server timestamps exist. This is used on the Quotes screen to show users when prices were last updated according to the trading server.

- **Why We Use It:** Separating timestamp formatting into its own module follows single-responsibility principle. The function is intentionally designed to use only server time (not client receive time) to avoid timezone confusion and ensure consistency with the broker's authoritative clock. It's consumed by the Quotes screen UI to display the "Updated at" label.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** File header comment block. Documents the file's purpose: formatting the "updated at" time text shown on the Quotes screen, using only broker (trading server) time, and showing "--" when no server time is available.
  - **L11–13:** Import statements. `normalizeQuoteTickTimestampToMs` converts various timestamp formats to milliseconds. `formatBrokerTime` formats timestamps in broker-specific timezone.
  - **L15–16:** JSDoc comment for `formatQuoteUpdatedTime`. Documents that it returns the newest server tick time as "HH:MM:SS" in broker time, or "--". The additional comment at L16 emphasizes that client receive/freshness clocks are excluded by design.
  - **L17:** Function signature: accepts `quotes: ReadonlyArray<{ feedTickAt?: unknown } | undefined>`. The return type is `string`. The parameter type allows `undefined` elements and uses `unknown` for `feedTickAt` to be defensive about the input shape.
  - **L19:** Initializes `latest` to `null` — tracks the newest timestamp found across all quotes.
  - **L20:** Iterates over each `quote` in the `quotes` array.
  - **L22:** Calls `normalizeQuoteTickTimestampToMs(quote?.feedTickAt)` — uses optional chaining (`quote?.`) to handle potentially undefined quote entries safely. Comment explains it returns null if missing or unreadable.
  - **L25:** Validates the timestamp: checks `timestamp !== null` and `Number.isFinite(new Date(timestamp).getTime())`. This double-check ensures the value is both non-null AND represents a valid date (not `NaN`).
  - **L26:** Updates `latest` using `Math.max(latest, timestamp)` — ternary for first assignment vs. subsequent comparisons.
  - **L28:** Closes the for loop.
  - **L30–31:** If `latest` is null, returns `"--"`. Otherwise, calls `formatBrokerTime(latest)` which returns `"YYYY-MM-DD HH:MM:SS"`, then `.slice(11, 19)` extracts characters 11–18 (the "HH:MM:SS" portion). Comment explains the slice indices.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure utility function with no network calls. It depends on `feedTickAt` field being populated by the WebSocket quote feed (server-provided data).

- **Strengths:**
  - L16: Excellent documentation of the design decision to exclude client receive time.
  - L22: Uses optional chaining (`quote?.feedTickAt`) to handle potentially malformed input arrays.
  - L25: Double validation (`!== null` AND `Number.isFinite`) prevents both null and NaN/Invalid Date from propagating.
  - Clear, concise comments that explain the "why" (e.g., why only server time is used).

- **Issues, Bugs & Risks:**
  - L31: The `.slice(11, 19)` assumes `formatBrokerTime` always returns a string in the exact format `"YYYY-MM-DD HH:MM:SS"`. If the format changes (e.g., adds milliseconds, changes date format, uses different separator), the slice will extract the wrong substring. This is a fragile contract dependency.
  - L17: The parameter type `{ feedTickAt?: unknown }` is very loose. While defensive, it could mask upstream type errors where the wrong field name is used.

- **Recommended Changes & Improvements:**
  - Add a runtime assertion or unit test that validates `formatBrokerTime` output format to catch format drift early.
  - Consider adding a named constant for the slice indices (e.g., `BROKER_TIME_HMS_START = 11`, `BROKER_TIME_HMS_END = 19`) with a comment explaining the expected format, to make the contract explicit.
  - Add JSDoc `@param` and `@returns` annotations for better IDE autocompletion support.

---

## `src/features/quotes/quoteWatchlistDefaults.ts` (Lines 1–174 of 174)

- **Purpose:** Provides helper functions for managing the Quotes screen's watchlist: defining default symbols for new users, resolving user-facing symbol names to broker-specific exact names (handling suffixes like `.pro`, `m`), detecting when the broker's symbol catalog is scoped only to the user's watchlist, and building the default watchlist by matching against available broker symbols.

- **Why We Use It:** Brokers use different symbol naming conventions (e.g., "EURUSD.pro" vs "EURUSD"), and the live price feed requires exact broker names. This module abstracts that complexity away from the UI layer. It also handles the edge case where a broker only returns the user's watchlist symbols instead of the full catalog, which affects the "Add Symbol" flow.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header comment. Documents the three responsibilities: default watchlist, symbol name matching (with broker suffix handling), and catalog scoping detection. Lists consumers: Quotes screen and `addSymbolCatalog.ts`.
  - **L17–20:** Imports. `normalizeQuoteTransportSymbol` for feed-compatible symbol names. `normalizeQuoteSymbolKey` and `normalizeSymbol` for comparison key generation.
  - **L22–29:** `DEFAULT_QUOTE_WATCHLIST` constant — a `readonly` tuple of 5 default symbols: EURUSD, GBPUSD, USDJPY, XAUUSD (gold), BTCUSD (bitcoin). Uses `as const` for type narrowing.
  - **L31–54:** `preferCanonical` function — resolves conflicts between duplicate symbol entries (e.g., "BTCUSD" vs "btcusd"). Comment at L33–37 explains the rationale: prefer the entry whose raw symbol already matches its normalized key (canonical form) so subscriptions land on the instrument that actually streams prices. Logic: if no existing, use candidate (L44); if existing is already canonical, keep it (L47); if candidate is canonical, switch to it (L50); otherwise keep existing (L53).
  - **L56–69:** `buildAvailableSymbolLookup` — builds a `Map<string, string>` from symbol arrays using `normalizeSymbol` as the key. Skips empty normalized names (L64). Uses `preferCanonical` to handle duplicates (L65).
  - **L71–83:** `buildAvailableSymbolKeyLookup` — same as above but uses `normalizeQuoteSymbolKey` instead. This is used first for exact key matching (L71 comment).
  - **L85–124:** `isMarketSymbolCatalogScopedToWatchlist` — returns true when the broker's available symbols list contains nothing except symbols already in the watchlist. Comment explains this indicates the server returned only the user's own symbols. Logic: returns false if either list is empty (L95–97); normalizes watchlist keys into a Set (L100–104); returns false if watchlist keys are empty (L106–108); normalizes available symbol keys into an array of unique keys (L111–115); returns false if available keys count exceeds watchlist keys count (L118–120); otherwise checks if every available key exists in the watchlist set (L123).
  - **L126–155:** `resolveQuoteFeedSymbols` — maps requested symbols to broker's exact names for live feed subscription. If broker list is unknown (L135–137), just normalizes with `normalizeQuoteTransportSymbol`. Otherwise builds both lookup tables (L140–141), then for each requested symbol tries exact key match first (L145–148), then normalized name match (L151–153), falling back to the original symbol name.
  - **L157–173:** `buildDefaultQuoteWatchlist` — builds the starting watchlist for a new user. If broker list is empty, uses built-in defaults (L162–164). Otherwise resolves defaults to broker names and filters to only those the broker offers (L168–169). If none of the defaults exist at this broker, falls back to the first 5 broker symbols (L172).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure utility module. However, it depends on data shapes from the broker's symbol catalog API (array of strings) and expects specific naming conventions (e.g., suffixes like `.pro`, `m`).

- **Strengths:**
  - L31–54: Excellent `preferCanonical` function with thorough comments explaining the real-world broker duplicate symbol problem.
  - L100–104, L111–115: Uses `Set` for efficient membership testing and deduplication.
  - L135–137: Graceful degradation when broker symbol list is unavailable.
  - L168–172: Sensible fallback behavior when default symbols don't exist at a particular broker.
  - Clear, well-structured code with good comments explaining the "why" behind each design decision.

- **Issues, Bugs & Risks:**
  - L118: The condition `availableKeys.length > watchlistKeys.size` assumes the comparison is meaningful. However, if `availableKeys` has duplicates that were removed by `Set` but the original count was higher, the logic might incorrectly classify the catalog. The `new Set` on L111 handles this correctly, but the comment could be clearer.
  - L169: Uses `.includes(symbol)` on an array — this is O(n) lookup. For large symbol catalogs, a `Set` would be more efficient.
  - L143–154: The `resolveQuoteFeedSymbols` function builds two lookup maps on every call. If called frequently (e.g., on every re-render), this could be a performance concern. Consider memoization.
  - L29: The `as const` assertion makes the array readonly and narrows types, but also makes it impossible to extend without changing the type — this is intentional but worth noting for maintainability.

- **Recommended Changes & Improvements:**
  - Replace `availableSymbols.includes(symbol)` on L169 with a `Set` for O(1) lookup: `const availableSet = new Set(availableSymbols)`.
  - Add `useMemo` or caching in the calling component for `resolveQuoteFeedSymbols` results to avoid rebuilding lookup tables on every render.
  - Add unit tests covering edge cases: empty arrays, duplicate symbols with different casings, symbols with special characters, and empty normalized keys.
  - Consider adding TypeScript strict null checks or runtime validation for the input arrays to catch malformed data early.

---

## `src/features/quotes/resetQuoteRuntimeState.ts` (Lines 1–22 of 22)

- **Purpose:** Provides a single function `resetQuoteRuntimeState` that clears all in-memory quote data (live prices, listeners, timers, pending requests) across multiple quote-related modules. This is called during user logout or account/broker switching to prevent data leakage between sessions.

- **Why We Use It:** This is a critical security and correctness measure. Without resetting quote state on session changes, prices from the old broker/account could persist and display incorrectly in the new session. The "coordinator seam" pattern (L17) centralizes cleanup logic so that new quote-related modules only need to register their cleanup in one place.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** File header comment. Documents the purpose: clears all quote data kept in memory by quote modules, called by broker session coordinator on logout/account switch, prevents cross-session data leakage, explicitly notes that the user's watchlist is not touched.
  - **L11–14:** Import statements. `resetLiveSymbolQuoteRuntimeState` from the query/websocket layer (per-symbol live quotes). `resetLiveQuoteSnapshotRuntimeState` from the local `useLiveQuotes` hook (live price store for quote screens).
  - **L16–17:** JSDoc comment. Describes this as a "single coordinator seam" for clearing module-level quote runtime state.
  - **L18:** Function signature: `resetQuoteRuntimeState` returns `void`, takes no parameters.
  - **L19:** Calls `resetLiveSymbolQuoteRuntimeState()` — clears WebSocket-level quote subscriptions and listeners.
  - **L20:** Calls `resetLiveQuoteSnapshotRuntimeState()` — clears the in-memory snapshot store used by quote UI components.
  - **L21:** Closes the function.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a cleanup/reset function with no network calls. However, it indirectly affects WebSocket subscription lifecycle by clearing the underlying state that manages subscriptions.

- **Strengths:**
  - L1–9: Excellent documentation explaining the security rationale (preventing cross-session data leakage).
  - L17: The "coordinator seam" pattern is a good architectural choice — it centralizes cleanup logic and makes it easy to add new quote modules.
  - L13–14: Clean separation of concerns — delegates to module-specific reset functions rather than trying to do everything inline.
  - Clear explanation of what is NOT reset (watchlist) at L8.

- **Issues, Bugs & Risks:**
  - No error handling: if either `resetLiveSymbolQuoteRuntimeState` or `resetLiveQuoteSnapshotRuntimeState` throws, the other won't execute. This could leave the app in an inconsistent state. Consider wrapping each call in try-catch or using `Promise.allSettled` if these are async.
  - No idempotency guarantee documented: if `resetQuoteRuntimeState` is called multiple times (e.g., rapid logout/login cycles), it's unclear whether the underlying reset functions are safe to call repeatedly.
  - The function assumes both imported modules exist and export the expected reset functions. No runtime validation or defensive checks.

- **Recommended Changes & Improvements:**
  - Add try-catch blocks around each reset call to ensure one failure doesn't prevent the other from executing:
    ```typescript
    export const resetQuoteRuntimeState = (): void => {
      try { resetLiveSymbolQuoteRuntimeState(); } catch (e) { console.warn('...', e); }
      try { resetLiveQuoteSnapshotRuntimeState(); } catch (e) { console.warn('...', e); }
    };
    ```
  - Add documentation about idempotency expectations for the underlying reset functions.
  - Consider adding a TypeScript type guard or runtime check to verify the imported functions are actually callable.
  - Add unit tests that verify the reset functions are called and that state is properly cleared.

---

## `src/features/quotes/SymbolDetailsScreen/index.ts` (Lines 1–9 of 9)

- **Purpose:** Barrel/index file for the `SymbolDetailsScreen` directory. Re-exports the `SymbolDetailsScreen` component from its implementation file so that consumers can import it using the folder path rather than the full file path.

- **Why We Use It:** This is a standard React/TypeScript pattern for module organization. It provides a clean public API for the `SymbolDetailsScreen` feature folder, hiding internal file structure from consumers. Consumers import from `'./SymbolDetailsScreen'` (folder) rather than `'./SymbolDetailsScreen/SymbolDetailsScreen'` (specific file), making the codebase more maintainable and allowing internal file reorganization without breaking imports.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–6:** File header comment. Documents that this is the entry point for the Symbol Details folder and that it only re-exports the screen for convenience imports.
  - **L8:** `export { SymbolDetailsScreen } from './SymbolDetailsScreen';` — re-exports the named export from the implementation file. Uses named export (not default) for better tree-shaking and explicit imports.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure re-export module with no runtime behavior.

- **Strengths:**
  - Clean, minimal barrel file following React/TypeScript conventions.
  - Uses named export instead of default export, which is better for tree-shaking and explicit imports.
  - Clear documentation of the file's purpose.

- **Issues, Bugs & Risks:**
  - No issues observed in this slice. This is a trivial re-export file.

- **Recommended Changes & Improvements:**
  - None required. This file follows standard conventions and is correctly implemented.
  - Optional: Consider adding `export type { ... }` if the module also exports TypeScript types/interfaces related to the Symbol Details screen, to support `isolatedModules` and better type-only import semantics.


---
<!-- chunk:m12-c025 in=3176 out=2708 verified=true -->

## `src/features/quotes/SymbolDetailsScreen/instrumentMeta.ts` (Lines 1–145 of 145)

- **Purpose:** This file provides static, built-in metadata for trading instruments (financial instruments displayed on the Symbol Details screen). It supplies fallback descriptive information (name, category, sector, spread mode, stops level, calculation method, chart mode, trading sessions) for symbols the server hasn't provided details for, plus utilities for color selection based on value sign, sign-prefix formatting, currency-to-country flag mapping, asset icon lookups, and normalization of trading-hours strings.

- **Why We Use It:** This is a pure-data / pure-function module used by the Quote Details screen and its sub-components. It exists because the server does not always supply instrument metadata, so the app needs a local fallback table. It also centralizes flag-URL generation, icon lookups, and session-hours normalization to avoid duplication in UI components.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** A multi-line block comment serving as the file header. It enumerates the file's responsibilities: colors for up/down/zero, currency→country flag mapping, asset icons, per-symbol descriptive metadata with defaults, and helpers for cleaning trading hours text. It also identifies the consumers: the Quote Details screen, its sub-components, and the quote info launch shell.

  - **L17–21:** Import of `Ionicons` from `@expo/vector-icons/Ionicons`. The JSDoc comment describes this module as providing static instrument metadata, flag mappings, and asset-icon fallbacks. The import is used for the `ASSET_ICONS` lookup table (typing only, per the comment on L17).

  - **L24–27:** Exported helper `dCol(c: number, T: any)` — returns a color theme token: `T.up` when `c > 0`, `T.down` when `c < 0`, `T.textMuted` when zero. The parameter `T` is typed as `any`, meaning any theme object shape is accepted without compile-time validation.

  - **L30–32:** Exported helper `sgn(c: number)` — returns `'+'` for positive numbers, empty string otherwise. The comment clarifies that negative numbers already carry a `'-'` sign. Simple and correct.

  - **L35–42:** Exported constant `CC` — a `Record<string, string>` mapping ISO 4217 currency codes to two-letter country codes used for flag image URLs. Contains 22 entries (EUR→eu, USD→us, etc.). The comment provides examples (EUR→eu, USD→us).

  - **L44–47:** Exported function `flagUrl(cc: string)` — constructs a flag CDN URL in the form `https://flagcdn.com/w80/{cc}.png`. The comment says "80-pixel-wide flag image."

  - **L50–56:** Exported constant `ASSET_ICONS` — a `Record<string, keyof typeof Ionicons.glyphMap>` mapping 3-letter symbol prefixes to Ionicons glyph names. Maps BTC→`logo-bitcoin`, ETH→`diamond-outline`, XAU→`ellipse`, XAG→`ellipse`, SPX/US3/NAS/UK1→`trending-up`. The comment lists the covered assets.

  - **L58–77:** Exported type `Meta` — defines the shape of instrument metadata with fields: `name`, `category`, `sector`, `spreadMode`, `stopsLevel`, `calculation`, `chartMode`, and `sessions` (array of `[string, string]` pairs). Each field has an inline JSDoc comment describing its purpose (e.g., `stopsLevel` is the minimum distance for SL/TP in points, `chartMode` is bid or last).

  - **L79–90:** Exported constant `DEFAULT_SESSIONS` — an `Array<[string, string]>` containing six trading-session entries for Sunday through Friday with typical forex hours. Sunday starts at 23:05 (market open), Friday ends at 22:59 (market close). The comment explains this is the default when nothing else is known.

  - **L92–99:** Exported constant `META` — a `Record<string, Partial<Meta>>` with entries for `BTCUSD` and `XAUUSD`. Each entry overrides specific fields from the defaults. BTCUSD is categorized as Crypto/Digital Asset with Exchange calculation; XAUUSD is Commodity/Precious Metal with CFD calculation. The comment notes that symbols not listed here get defaults via `getMeta`.

  - **L101–110:** Exported function `normalizeSessionHours(hours: string)` — chains four string transformations: (1) replaces en-dash/em-dash variants with `' - '`, (2) normalizes spaces around the dash, (3) collapses multiple spaces to one, (4) trims. The comment describes the expected output format as `"00:00 - 24:00"`.

  - **L112–116:** Exported function `normalizeTradingSessions(sessions: Array<[string, string]>)` — maps over each `[day, hours]` pair and applies `normalizeSessionHours` to the hours string. Returns a new array with `[string, string]` tuple type assertion.

  - **L118–144:** Exported function `getMeta(sym: string): Meta` — constructs a `Meta` object by: (1) building a `base` object with defaults (name derived from `sym.replace(/m$/i, '') + ' Instrument'`, category `'Major'`, sector `'Currency'`, spread mode `'Floating'`, stops level `'0'`, calculation `'Forex'`, chart mode `'By Bid'`, sessions `DEFAULT_SESSIONS`), (2) spreading `META[sym]` over the base so known values override defaults, (3) returning the result with sessions normalized via `normalizeTradingSessions`. The comment on L125 explains the name heuristic: strip a trailing `m` (broker suffix) and append `" Instrument"`. The comment on L135 clarifies that `META` values take precedence. The comment on L139 confirms the final return includes normalized hours.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **External URL:** `https://flagcdn.com/w80/${cc}.png` (L47) — HTTP GET for flag images, 80px wide PNGs. No timeout, retry, or error handling is specified; this is a URL template only (actual fetching is presumably done elsewhere).
  - No REST endpoints, WebSocket events, Binary TCP opcodes, or backend API calls are in this file.

- **Strengths:**
  - Clear, comprehensive JSDoc comments on every export (L18–21, L24–26, L30, L35, L44, L50, L58, L79, L92, L101, L112, L118).
  - The `getMeta` function (L123–144) uses a clean spread-based composition pattern: defaults first, then known overrides, then session normalization — making it easy to extend.
  - `ASSET_ICONS` is typed with `keyof typeof Ionicons.glyphMap` (L53), providing compile-time safety against invalid glyph names.
  - `CC` mapping (L37–42) is comprehensive with 22 currencies covering major global markets.
  - `normalizeSessionHours` (L105–110) handles multiple dash variants (en-dash, em-dash, and standard dash), making it robust against inconsistent data sources.

- **Issues, Bugs & Risks:**
  - **L27:** `dCol` parameter `T` is typed as `any`. This defeats TypeScript's type safety — a wrong property name or missing theme token would only fail at runtime. Should be typed with a specific theme interface (e.g., `ThemeColors`).
  - **L47:** `flagUrl` has no validation that `cc` is non-empty or contains safe characters. If called with an empty string or user-controlled input, it could produce `https://flagcdn.com/w80/.png` or an unintended URL path. No allowlist check against the `CC` keys.
  - **L53–56:** `ASSET_ICONS` uses `Record<string, ...>` but only maps exact 3-letter keys. There is no guard against partial matches — a symbol like `"BTCXYZ"` would not match `"BTC"` unless the caller does prefix extraction. The comment says "first 3 letters" but the lookup logic is not in this file, creating a hidden contract.
  - **L84:** `DEFAULT_SESSIONS` includes `['Sunday', '23:05 - 24:00']` — the start time `23:05` is specific to a particular broker's timezone. This could be incorrect for other timezones or brokers. The comment does not explain why 23:05 is chosen.
  - **L89:** Friday ends at `22:59` rather than `24:00` — this is unconventional. Most forex references use `23:59` or `22:00`. This may cause confusion or incorrect market-open detection if consumers compare against standard session times.
  - **L96–99:** `META` only has two entries (BTCUSD, XAUUSD). The set of "known instruments" is extremely limited. Many common symbols (EURUSD, GBPUSD, stocks, indices) will all fall through to defaults with potentially inaccurate metadata (e.g., all get `category: 'Major'`, `sector: 'Currency'`).
  - **L107:** The regex `/–|—|–|—/g` contains duplicate alternatives (the en-dash and em-dash characters appear twice). This is harmless but indicates possible copy-paste error or confusion about Unicode dash codepoints.
  - **L126:** The regex `/m$/i` strips a trailing `m` from the symbol name. This assumes all broker-suffixed symbols end with lowercase `m`. If a symbol ends with `M` (uppercase) or the suffix is something other than `m` (e.g., `m.pro`, `.raw`), the name will be incorrect. The case-insensitive flag handles `M` but not other suffixes.
  - **L133:** `sessions: DEFAULT_SESSIONS` assigns the same array reference. If `DEFAULT_SESSIONS` is later mutated, all objects sharing this reference would be affected. In practice, `normalizeTradingSessions` returns a new array, but the intermediate `base.sessions` still aliases `DEFAULT_SESSIONS`.

- **Recommended Changes & Improvements:**
  1. **L27:** Replace `T: any` with a concrete theme type, e.g., `T: { up: string; down: string; textMuted: string }`, to get compile-time safety.
  2. **L47:** Add a guard or assertion that `cc` is a known country code, ideally by checking against `Object.keys(CC)`. This prevents broken flag images and potential URL injection.
  3. **L107:** Clean up the regex to avoid duplicate alternatives. Verify the exact Unicode codepoints intended: `/\u2013|\u2014/g` (en-dash and em-dash) would be clearer.
  4. **L84/L89:** Add a comment explaining the broker-specific timezone assumption for `23:05` start time, or make `DEFAULT_SESSIONS` configurable.
  5. **L126:** Document and test the `m$` suffix-stripping regex more broadly. Consider whether other suffixes (`.pro`, `.raw`, `m.`) should also be handled.
  6. **L96–99:** Consider expanding the `META` table to cover more common instrument types (forex majors, stock indices, commodities) to avoid incorrect default metadata being displayed.
  7. **L133:** Use a spread copy of `DEFAULT_SESSIONS` (e.g., `[...DEFAULT_SESSIONS]`) to avoid shared mutable reference.


---
<!-- chunk:m12-c026 in=11370 out=7001 verified=true -->

## `src/features/quotes/SymbolDetailsScreen/styles.ts` (Lines 1–578 of 578)

- **Purpose:** This file defines the complete design system (styles) for the `SymbolDetailsScreen` in the RTX5 mobile trading terminal. It is a single exported factory function `makeSymbolDetailsStyles` that receives theme colors (`ThemeColors`) and a boolean `isDark` flag, returning all style groups used across the Quote Details screen and its sub-components. The styles cover flag/icon areas, collapsible section cards, label/value table rows, metric pills, day-range bars, sentiment (buyer/seller) bars, trading session dots, navigation bar elements, the "glass hero" main card, SELL/BUY ticker panels, action buttons, and platform-specific iOS-only institutional design variants.

- **Why We Use It:** This pattern centralizes all visual design tokens for the Symbol Details feature into a single theme-aware factory function, consumed by `SymbolDetailsScreen.tsx` and `SubComponents.tsx`. The `makeSymbolDetailsStyles(T, isDark)` pattern is standard for React Native style modules — it enables runtime theme switching (dark/light mode) by injecting `ThemeColors` rather than importing a singleton. The `ReturnType<typeof ...>` type export at L577 enables downstream consumers to strongly type their style references without duplicating the interface definition.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–21:** File header comment block. Documents that this file contains all styles for the Quote Details screen and its sub-components. Enumerates the 11 style groups (`fl`, `sec`, `rw`, `mp`, `rangeB`, `mom`, `ses`, `nav`, `glassHero`, `hero`, `ticker`, `act`) with plain-English descriptions of each group's visual purpose. Identifies the consumers: `SymbolDetailsScreen.tsx` and `SubComponents.tsx`. This serves as an architectural overview for developers unfamiliar with the feature.

  - **L23–26:** Import statements. L24 imports `StyleSheet` from React Native — the standard style-creation utility. L25 imports the design system's typography and spacing constants (`spacing`, `FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, `TABULAR_NUMS`) from the shared theme index. L26 imports the `ThemeColors` type from a glass-theme module, establishing the color token contract.

  - **L28–30:** JSDoc comment for `makeSymbolDetailsStyles`. Documents that `T` is the theme colors object and `isDark` is a boolean for dark mode detection. Sets expectations for the function signature.

  - **L31:** Function signature: `export function makeSymbolDetailsStyles(T: ThemeColors, isDark: boolean)`. This is the entry point of the module. It accepts theme colors and a dark-mode flag, following the standard React Native themed-style factory pattern. The function is exported for use by screen/component consumers.

  - **L32–38:** Shared color variables derived from `isDark` and `T`. `cardBg` (L35) resolves to `#1E1E1E` in dark mode or `T.glass2` in light mode — the base card background color. `nestedSurface` (L36) uses the same dark value but `T.glass1` for light — a slightly different inner surface. `cardBorder` (L37) uses a semi-transparent blue-grey (`rgba(148,163,184,0.18)`) in dark mode vs `T.border` in light. `nestedBorder` (L38) is a subtler version at `rgba(148,163,184,0.14)`. These variables are reused across multiple style groups to ensure visual consistency.

  - **L40–49:** **Flags group (`fl`)**. L43–49 defines flag/asset icon styles. `wrap` (L44) is a horizontal row container with `marginRight: 14`. `ring` (L45) creates a 40×40 circular border (`borderRadius: 20`) with conditional colors — dark uses `rgba(59,130,246,0.2)` border, light uses `T.border`; includes shadow properties with platform-specific `elevation: 0`. `overlap` (L46) applies `marginLeft: -12` for the second flag overlapping the first. `img` (L47) is a 40×40 circular image. `iconWrap` (L48) is a 44×44 rounded box (`borderRadius: 14`) for non-flag assets (metals, crypto, indices) with conditional backgrounds and borders.

  - **L51–58:** **Section card group (`sec`)**. L53–58 defines collapsible section styling. `card` (L54) uses `cardBg`, `cardBorder`, `borderRadius: 16`, horizontal margin from `spacing.md`, bottom margin 12, and a shadow with conditional opacity. `headerGrad` (L55) is a row layout for the section header with icon and title. `iconBox` (L56) is a 26×26 rounded box for section icons. `title` (L57) styles section titles with uppercase text, medium weight, and sub-color text.

  - **L60–65:** **Table row group (`rw`)**. L61–65 defines label/value rows. `row` (L62) uses `space-between` justification with conditional bottom border. `key` (L63) styles labels with sub-color and medium weight. `val` (L64) styles values with `fontVariant: ['tabular-nums']` for aligned numeric columns, `maxWidth: '65%'`, and right-aligned text.

  - **L67–73:** **Metric pill group (`mp`)**. L68–73 defines small metric chips (Mid, Open, Prev, Vol). `chip` (L69) uses conditional `nestedSurface`/`glass2` background, border, rounded corners (12), and padding. `iconRow` (L70) lays out an icon with gap. `lbl` (L71) styles metric labels in muted color, uppercase, small font. `val` (L72) styles metric values with semibold weight and `tabular-nums`.

  - **L75–81:** **Range bar group (`rangeB`)**. L77–81 defines a day-range visualization. `track` (L78) is a 3px-tall horizontal bar with conditional background and `position: 'relative'` for absolute child positioning. `fill` (L79) is an absolute-positioned colored fill from the left edge. `knob` (L80) is a 14×14 round knob (`borderRadius: 7`) with `marginLeft: -7` to center it, `top: -6` to overflow the track vertically, and a background matching `cardBg`.

  - **L83–100:** **Sentiment bar group (`mom`)**. L85–100 defines a buyers/sellers market sentiment visualization. `container` (L86) has margins and padding. `header` (L87) adds bottom margin. `title` (L88) is muted, small, uppercase. `barRow` (L89) is a row layout for the bar and percentage labels. `pctText` (L92) has a fixed `width: 38` to prevent layout shift when percentage values change (inline comment at L91 explains this rationale). `barTrack` (L95) is a 6px-tall flex container with `overflow: 'hidden'` for the green/red bar. `barFillLeft`/`barFillRight` (L96–97) are unstyled height-only placeholders (coloring done at render time). `labelRow` (L98) spaces labels with `paddingHorizontal: 48`. `label` (L99) uses `micro` font size for tiny BUYERS/SELLERS labels.

  - **L102–106:** **Session dots group (`ses`)**. L103–106 defines trading session indicator dots. `dot` (L104) is a 6×6 grey circle (`borderRadius: 3`) using `T.borderMedium`. `dotActive` (L105) overrides with `T.up` color and a glow effect (`shadowOpacity: 0.6`, `shadowRadius: 4`).

  - **L108–118:** **Navigation bar group (`nav`)**. L110–118 defines top bar styling. `bar` (L111) uses `paddingTop: 44` for status bar clearance, space-between layout. `back` (L112) is a 38×38 rounded button (`borderRadius: 12`) for back navigation. `center` (L113) is a row with 6px gap for center content. `liveDot` (L114) is a 6×6 green dot (`T.up`) with glow — the "live" data indicator. `categoryText` (L115) is muted, uppercase, spaced. `rightGroup` (L116) is a row with 6px gap. `iconBtn` (L117) mirrors the back button style for right-side action buttons.

  - **L120–138:** **Glass hero card group (`glassHero`)**. L122–138 defines the main hero card. `container` (L123) has 24px border radius, `cardBg` background, conditional shadow. `borderHighlight` (L124) is a 1px top-edge highlight line (`rgba(255,255,255,0.15)`) — a glass-morphism effect. `header` (L125) is a space-between row for the card header. `priceRow` (L126) is a row for the big price display. `bigPrice` (L129) uses `FONT_SIZE.displayLg`, bold weight, `tabular-nums`, and conditional text shadow (`rgba(0,0,0,0.4)` in dark mode). `ptsTxt` (L130) shows point change text in sub-color. `metricsRow` (L131) is a row with 8px gap for metric pills. `rangeCard` (L134) is a nested card with `nestedSurface` background, 12px border radius. `rangeTop` (L135) is a space-between row for low/high labels. `rangeLbl` (L136) styles small muted labels. `rangeVal` (L137) styles large semibold values with `tabular-nums`.

  - **L140–149:** **Hero text group (`hero`)**. L141–149 defines symbol text styling. `sym` (L142) is the large symbol name in `FONT_SIZE.hero`. `name` (L143) is sub-color full name. `statusBadge` (L144) is a centered row with gap. `statusDot` (L145) is a 6×6 circle for status indication. `statusTxt` (L146) is small medium-weight status text. `changePill` (L147) is a row for the change badge. `changeTxt` (L148) styles change values with `tabular-nums`.

  - **L151–189:** **Ticker/SELL-BUY panel group (`ticker`)**. L154–189 is the most complex style group. `container` (L155) has 16px border radius with `nestedSurface` background and `overflow: 'hidden'`. `spreadBadge` (L158) is an absolute-positioned badge hanging from the top edge (`top: -1`, `alignSelf: 'center'`, `zIndex: 10`) with conditional dark/light backgrounds, rounded bottom corners only, and no top border. `spreadVal`/`spreadLbl` (L159–160) style the spread value and label. `inner` (L164) forces `direction: 'ltr'` — the inline comment at L162–163 explains this keeps SELL on the left even in RTL locales, a critical financial UI requirement. `side` (L167) is a flex-1 button area with `paddingTop: 26` (space for the spread badge). `sideHeader` (L168) is a row for side labels. `sideLabel` (L169) styles SELL/BUY text. `arrowWrap` (L170) is a 16×16 round arrow button. `priceWrap` (L173) aligns price segments at baseline. `priceBase` (L174) is the main price text in heading size. `pipHighlight` (L175) makes the last two digits bigger/bolder. `accentBar` (L176) is a colored underline bar at 80% width. `dividerCol` (L179) is a 44px-wide center column. `dividerLine` (L180) is an absolute full-height 1px divider. `pipBadge` (L181) is a white floating badge (`zIndex: 2`) showing the pip/spread value with shadow. `pipVal`/`pipUnit` (L182–183) style badge text with conditional dark/light colors. `infoStrip` (L186) is a bottom status strip. `infoItem` (L187) is a row for status items. `infoTxt` (L188) styles status text in sub-color.

  - **L191–200:** **Action buttons group (`act`)**. L193–200 defines Trade Now / Full Chart buttons. `row` (L194) is a flex row with 8px gap and horizontal margins. `btn` (L195) is a flex-1 button base with 14px border radius, centered content. `buyBtn` (L196) adds a blue glow shadow (`#2563EB`, `shadowOpacity: 0.4`). `buyTxt` (L197) is white text in large semibold. `chartBtn` (L198) uses `cardBg` background with conditional border and shadow. `chartTxt` (L199) uses `FONT_WEIGHT.uiSemibold` for the chart button text.

  - **L202–570:** **iOS-specific institutional design system (`ios`)**. This entire block (L206–570) is a separate `StyleSheet.create` call for an iOS-only "Apple Stocks / Bloomberg-grade terminal" design. The comment at L202–205 explains this is "Strictly iOS-only" and "Android never applies these," using the same monochrome card surface and hairline grammar for a cohesive look.

    - **L209–249:** iOS navigation bar. `navBar` (L209–215) is a 44px-high row with space-between layout and 14px horizontal padding. `navLeftSlot` (L216–220) is a fixed 76px-wide left slot. `navBackOrb` (L221–227) is a 36×36 circular back button (`borderRadius: 18`). `navTitle` (L228–236) is centered, flex-1, using `TITLE_SM` font size with heading letter spacing. `navRightSlot` (L237–243) is a fixed 76px-wide right slot for action icons. `navIconBtn` (L244–249) is a 34×34 icon button.

    - **L251–354:** iOS editorial masthead. `masthead` (L252–256) is a padded container. `mastheadTopRow` (L257–262) is a space-between row for symbol and status. `mastheadSymbol` (L263–270) uses `FONT_SIZE.hero` with negative letter spacing (`-0.5`) for tight, editorial typography. `mastheadStatus` (L271–276) is a row with flex-shrink:0 for status indicators. `mastheadStatusHalo` (L277–283) is a 12×12 glow halo. `mastheadStatusDot` (L284–288) is a 6×6 status dot inside the halo. `mastheadStatusText` (L289–294) is small medium-weight status text. `mastheadName` (L295–302) is a sub-color instrument name. `mastheadCategoryMuted` (L303–305) overrides color to muted. `mastheadSpotPrice` (L306–314) is the large spot price in `FONT_SIZE.displayLg` with `TABULAR_NUMS` for digit alignment. `mastheadDeltaRow` (L315–321) is a space-between row for change data. `mastheadChangeGroup` (L322–327) is a row for change indicators. `mastheadChangeText` (L328–334) is semibold change text with tabular-nums. `mastheadTodayText` (L335–341) is muted "Today" context text. `execModeLabel` (L342–348) is a tiny, flex-shrink:0 execution mode indicator. `mastheadDivider` (L349–354) uses `StyleSheet.hairlineWidth` for a crisp 1px separator with conditional background.

    - **L356–462:** iOS execution deck (SELL/BUY panel). `execDeck` (L357–361) is a relatively-positioned container. `quoteRow` (L362–367) is a LTR-forced row with 10px gap (same RTL safety as L164). `quoteSide` (L368–375) is a flex-1 rounded panel (14px radius) with 1px border. `quoteSideSell` (L376–379) uses dark red background (`#1B1315`/`#FEF2F2`) with red borders. `quoteSideBuy` (L380–383) uses dark blue background (`#121925`/`#EFF6FF`) with blue borders. `quoteSideSellPressed` (L384–386) provides a darker pressed state for sell. `quoteSideBuyPressed` (L387–389) provides a pressed state for buy. `quoteSideHeaderLeft`/`quoteSideHeaderRight` (L390–401) are aligned header rows. `quoteSideLabel` (L402–407) is bold, uppercase label text. `quotePriceLine` (L408–412) is a baseline-aligned price row. `quotePriceLead` (L413–420) is the leading portion of the price in muted color. `quotePriceBig` (L421–428) is the large trailing portion in full-contrast color. `quotePriceRaised` (L429–437) is a raised superscript-style text with `translateY: -8` for fractional digits. `spreadBridgeWrap` (L438–446) is an absolute-positioned centered wrapper for the spread pill (`zIndex: 2`). `spreadBridgePill` (L447–454) is a small rounded pill with conditional backgrounds and borders. `spreadBridgeText` (L455–462) styles the spread text with tabular-nums.

    - **L464–512:** iOS institutional card and action bar. `card` (L465–473) is a 16px-radius card with conditional background (`#1E1E1E`/`#FFFFFF`) and border. `actionsRow` (L476–481) is a flex row with 10px gap. `actionBtn` (L482–490) is a flex-1, 44px-high button with 12px radius. `actionPrimary` (L491–493) uses inverted colors — white background in dark mode, dark background in light mode — for high contrast. `actionPrimaryText` (L494–500) inverts again for text contrast. `actionSecondary` (L501–505) uses the card background with a border. `actionSecondaryText` (L506–512) uses standard theme text color.

    - **L514–570:** iOS drill-down link rows. `linkSectionLabel` (L515–525) is a muted uppercase section header with margins. `linkRow` (L526–533) is a space-between row with 12px gap for navigation items. `linkRowPressed` (L534–536) is a subtle press-state overlay. `linkRowDivider` (L537–541) is a hairline separator with `marginLeft: 56` to align with content. `linkIconBox` (L542–550) is a 30×30 rounded icon container with conditional backgrounds and `flexShrink: 0`. `linkCopy` (L551–554) is a flex-1 text container with `minWidth: 0` (prevents text overflow in flex layouts). `linkTitle` (L555–561) is large semibold title text. `linkSubtitle` (L562–569) is smaller muted subtitle text with tabular-nums for live data previews.

  - **L572:** Closing brace of the `makeSymbolDetailsStyles` function.

  - **L574–577:** JSDoc comment at L574–576 describes the type export. L577 exports `SymbolDetailsStyles` as `ReturnType<typeof makeSymbolDetailsStyles>` — this type derivation pattern allows consumers to type their style references without manually duplicating the shape. This is a standard TypeScript inference pattern for style modules.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure style definition file with no network calls, WebSocket connections, or binary protocol references.

- **Strengths:**
  1. **Factory pattern with theme injection (L31):** Passing `ThemeColors` and `isDark` as parameters rather than importing a global theme singleton enables testability, hot-reloading, and potential multi-theme support.
  2. **RTL layout safety (L164, L364):** The `direction: 'ltr'` property on the SELL/BUY ticker rows is a critical financial UI requirement — sell orders must always appear on the left regardless of locale, preventing costly misinterpretation by traders in RTL languages.
  3. **Tabular numerals everywhere (L64, L72, L92, L130, L137, L148, L159, L174–175, L182, L312, L333, L418, L426, L434, L460, L567):** Consistent use of `fontVariant: ['tabular-nums']` or `TABULAR_NUMS` across all numeric display elements ensures fixed-width digits, preventing layout jitter when prices update in real-time.
  4. **iOS/Android platform differentiation (L202–205):** The clearly commented iOS-only `StyleSheet.create` block establishes a separate "institutional" design language for iOS without affecting Android rendering, with the comment explicitly stating "Android never applies these."
  5. **Comprehensive documentation comments (L1–21, L32–34, L41–42, L51–52, L60, L67, L75–76, L83–84, L91, L94, L102, L108–109, L120–121, L128, L133, L140, L151–153, L157, L162–163, L166, L172, L178, L185, L191–192, L202–205, L207–208, L251, L356, L438, L464, L475, L514):** Every style group has a descriptive comment explaining its visual purpose, making the file self-documenting.
  6. **Fixed-width percentage labels (L92):** The `width: 38` on `pctText` with the inline comment at L91 explicitly documents the rationale — preventing layout shift when sentiment percentages change dynamically.
  7. **Type derivation via `ReturnType` (L577):** Avoids manual type duplication and keeps the type in sync with the implementation automatically.

- **Issues, Bugs & Risks:**
  1. **Inconsistent shadow platform strategy (L45, L54, L69, etc.):** Some styles set `elevation: 0` for Android (L45, L69, L114) while others set `elevation: 4` (L54, L123, L196). The `fl.ring` at L45 uses `elevation: 0` but has a shadowOpacity of 0 in dark mode, suggesting shadows are intentionally suppressed in dark mode — but the logic is inconsistent: `sec.card` at L54 uses `elevation: 4` regardless of `isDark`, which could cause visual inconsistency on Android.
  2. **Hardcoded color values bypass theme system (L377, L378, L381, L382):** The iOS section uses hardcoded colors like `'#1B1315'`, `'#FEF2F2'`, `'#121925'`, `'#EFF6FF'` for sell/buy backgrounds rather than deriving from `T` tokens. If the theme system changes (e.g., accent colors, contrast levels), these values will not update, creating a potential contract mismatch.
  3. **Hardcoded colors in iOS section (L448, L450, L456, L470, L472, L492, L495, L502, L504, L535, L540, L548):** Extensive use of hardcoded hex colors (e.g., `'#121212'`, `'#FFFFFF'`, `'#CBD5E1'`, `'#0F172A'`, `'#334155'`) in the iOS-specific styles means theme customization (branding, accessibility contrast adjustments) will not propagate to these elements.
  4. **`spreadBadge` overflow risk (L158):** The badge uses `position: 'absolute'` with `top: -1` and `zIndex: 10`, but the parent `container` at L155 has `overflow: 'hidden'`. Depending on the React Native version, the spread badge may be clipped at the top edge. The comment says it "hangs centered from the top edge" but `overflow: 'hidden'` contradicts this intent.
  5. **No `platform` guard inside the factory (L206):** The iOS-specific `StyleSheet.create` block is always created regardless of platform. While the consumer presumably checks `Platform.OS`, the styles are still instantiated in memory on Android, wasting resources. There is no `if (Platform.OS === 'ios')` guard inside the function.
  6. **`quotePriceRaised` translateY fragility (L436):** The `transform: [{ translateY: -8 }]` creates a superscript effect, but the value `-8` is a magic number not derived from font metrics. If font sizes change in the theme, this offset will break alignment.
  7. **Missing `flexShrink` on some flex containers (L89, L95):** The `barRow` at L89 and `barTrack` at L95 could overflow on very narrow screens if the percentage text and bar are both wide, though `barTrack` uses `flex: 1` which should absorb remaining space.
  8. **`linkRowDivider` marginLeft coupling (L539):** The `marginLeft: 56` is a magic number that must match the sum of `linkIconBox.width` (30) + some gap + some padding. If `linkIconBox` dimensions change, this divider alignment will break silently.

- **Recommended Changes & Improvements:**
  1. **Replace hardcoded hex colors in the iOS section with theme tokens:** Colors like `#1B1315`, `#FEF2F2`, `#121925`, `#EFF6FF` at L377–388 should be added to the `ThemeColors` interface and consumed via `T` properties to ensure theme consistency and maintainability.
  2. **Add a platform parameter or conditional creation for iOS styles (L206):** Accept an optional `platform: 'ios' | 'android'` parameter and skip creating the `ios` StyleSheet on Android, or at minimum document the platform-gating contract more explicitly in the function signature.
  3. **Fix the `spreadBadge` / `overflow: 'hidden'` conflict (L155, L158):** Either remove `overflow: 'hidden'` from the container, reposition the badge inside the bounds, or move the badge to a separate overlay outside the container.
  4. **Derive `quotePriceRaised` offset from font metrics (L436):** Replace the magic number `-8` with a computed value based on `FONT_SIZE` differences, or add a comment documenting the visual alignment contract.
  5. **Extract the `marginLeft: 56` constant (L539):** Define a named constant for the link row indent that is derived from the icon box dimensions and spacing, e.g., `linkIconBox.width + gap + padding`, to prevent silent misalignment when component dimensions change.
  6. **Standardize elevation strategy across groups:** Document whether shadows are intentionally suppressed in dark mode (as `fl.ring` at L45 does) and apply the same strategy to `sec.card` (L54) and `glassHero.container` (L123) for Android consistency.


---
<!-- chunk:m12-c027 in=4524 out=3732 verified=true -->

## `src/features/quotes/SymbolDetailsScreen/SubComponents.tsx` (Lines 1–217 of 217)

- **Purpose:** This file provides a collection of small, reusable UI sub-components for the `SymbolDetailsScreen` in the quotes feature of the RTX5 mobile trading app. It exports `SymbolFlags`, `Section`, `Row`, `MetricPill`, `RangeBar`, and `MomentumBar` — each rendering a distinct visual building block used to compose the symbol details view: currency-pair flag overlays, collapsible section cards, key/value table rows, metric chips, a day-range indicator bar, and a buy/sell sentiment bar.

- **Why We Use It:** Decomposing the symbol details screen into atomic sub-components promotes reuse, testability, and maintainability. Each component encapsulates its own styling via `makeSymbolDetailsStyles`, theme awareness via `useTheme`/`useIsDarkTheme`, and its own prop interface. This pattern isolates presentational logic from data-fetching or navigation concerns in the parent screen, enabling independent evolution of visual layout without disturbing business logic.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–15:** File-level header comment block. Documents that this file contains small building blocks for the Quote Details screen: `SymbolFlags` (overlapping country flags or asset icons), `Section` (collapsible card with title), `Row` (label-value pair), `MetricPill` (icon + label + value chip), `RangeBar` (day low-to-high position indicator), and `MomentumBar` (buyers/sellers sentiment visualization). Notes that each part reads the theme itself and takes its own style group from `styles.ts`.

  - **L17–33:** Import statements. `FastPressable` (aliased as `Pressable`) from the shared UI components — a performance-optimized touchable wrapper. `React`, `useMemo`, `useState` from React. `Image`, `Text`, `View` from React Native. `Ionicons` from `@expo/vector-icons`. `LinearGradient` from `expo-linear-gradient`. Theme hooks `useIsDarkTheme` and `useTheme` from internal state/theme modules. `MarketSentimentSnapshot` type from the domain layer. `ASSET_ICONS`, `CC` (country-code lookup table), and `flagUrl` from the local `instrumentMeta` module. `makeSymbolDetailsStyles` from the local `styles` module.

  - **L35–38:** JSDoc for `SymbolFlags`: explains the component shows two overlapping round flags for currency pairs, an icon for known assets (BTC, XAU, indices), or a globe fallback.

  - **L39:** Function signature: `export function SymbolFlags({ symbol }: { symbol: string })`. Accepts a single `symbol` string prop. No memoization or React.memo wrapping at this level.

  - **L40–44:** Retrieves theme tokens via `useTheme()` and dark-mode boolean via `useIsDarkTheme()`. Uses `useMemo` with dependencies `[T, isDark]` to compute `fl` (the `.fl` sub-group of symbol-detail styles). This memoization avoids re-creating the style object on every render when theme and dark-mode haven't changed.

  - **L46–50:** Symbol parsing logic. `core` strips a trailing `"m"` (case-insensitive) to handle broker-specific suffixes (e.g., `"EURUSDm"` → `"EURUSD"`). `base3` takes the first 3 characters (base currency, e.g., `"EUR"`). `quote3` takes characters 3–5 only if the string is at least 6 characters long; otherwise it's an empty string (handles short/unknown symbols gracefully).

  - **L52–56:** Country-code and asset-icon lookups. `baseCC` and `quoteCC` index into the `CC` mapping table using the parsed 3-letter codes. `assetIcon` checks whether `base3` maps to a known asset icon (e.g., Bitcoin, gold).

  - **L58–66:** Branch for currency pairs: when both `baseCC` and `quoteCC` exist and there is no `assetIcon`, renders two overlapping circular flag images inside styled views. The second flag uses an additional `fl.overlap` style to offset it on top of the first.

  - **L68–75:** Branch for known assets (e.g., BTC, XAU): renders a single Ionicons icon from `assetIcon` in blue (`#3B82F6`) inside the `fl.iconWrap` container.

  - **L77–83:** Fallback branch: renders a generic `globe-outline` icon in the muted theme text color (`T.textMuted`) for unrecognized symbols.

  - **L85–88:** JSDoc for `Section`: a card with header (icon, title, chevron arrow). Tapping toggles fold state. Starts expanded.

  - **L89:** Function signature: `export function Section({ title, icon, children }: { title: string; icon: keyof typeof Ionicons.glyphMap; children: React.ReactNode })`. Props: `title` string, `icon` constrained to valid Ionicons glyph names, `children` for the collapsible content.

  - **L90–92:** Theme/dark-mode hooks and memoized `sec` styles from `.sec` sub-group.

  - **L94–95:** Local `useState(true)` for `expanded` state — starts open by default.

  - **L97–117:** Render logic. Outer `View` with `sec.card` style. Header is wrapped in `Pressable` with an `onPress` toggle. Inside the header is a `LinearGradient` with theme-dependent translucent blue (dark) or black (light) gradient, containing: an icon box, title text, a flexible spacer (`{ flex: 1 }`), and a conditional chevron icon (`chevron-up` when expanded, `chevron-down` when collapsed). Below the header, `children` are conditionally rendered only when `expanded` is true.

  - **L119–122:** JSDoc for `Row`: a table row with label left, value right, optional accent color, and a `last` prop to suppress the bottom border on the final row.

  - **L123:** Function signature: `export function Row({ label, value, accent, last = false }: { label: string; value: string; accent?: string; last?: boolean })`. The `last` prop defaults to `false`.

  - **L124–126:** Theme hooks and memoized `rw` styles from the `.rw` sub-group.

  - **L128–134:** Render: outer `View` with base row style plus conditional `borderBottomWidth: 0` when `last` is true. Two `Text` children: `rw.key` for the label, and `rw.val` with optional inline accent color override.

  - **L136–139:** JSDoc for `MetricPill`: a small chip with icon + label on top, value below. Optional accent color tints both icon and value.

  - **L140:** Function signature: `export function MetricPill({ label, value, accent, icon }: { label: string; value: string; accent?: string; icon: keyof typeof Ionicons.glyphMap })`.

  - **L141–143:** Theme hooks and memoized `mp` styles from the `.mp` sub-group.

  - **L145–155:** Render: outer `View` (`mp.chip`), inner row (`mp.iconRow`) with an Ionicons icon (color = `accent ?? T.textSub` — nullish coalescing for fallback to subtext color) and label text, then a value text with optional accent color.

  - **L157–159:** JSDoc for `RangeBar`: a thin bar with a knob. `pos` is a number from 0 (day low) to 100 (day high).

  - **L160:** Function signature: `export function RangeBar({ pos, color }: { pos: number; color: string })`.

  - **L161–163:** Theme hooks and memoized `rangeB` styles from the `.rangeB` sub-group.

  - **L165–178:** Render: outer track `View` (`rangeB.track`). Inside: a `LinearGradient` for the filled portion from `"transparent"` to the given `color`, with width set to `"${pos}%"` (cast to `any`). A second `View` for the knob positioned at `"${pos}%"` with `borderColor`, `shadowColor`, `shadowOpacity: 0.15`, `shadowRadius: 2`, and zero offset — creates a soft glow effect in the same color as the bar.

  - **L181–184:** JSDoc for `MomentumBar`: the "Market Sentiment" bar showing buyers percent (green, left) and sellers percent (red, right) with a gradient bar between them.

  - **L185:** Function signature: `export function MomentumBar({ sentiment }: { sentiment: MarketSentimentSnapshot })`. Destructures `buyPct` and `sellPct` from the sentiment snapshot.

  - **L186–189:** Theme hooks and memoized `mom` styles from `.mom` sub-group. Destructures `buyPct` and `sellPct` from the `sentiment` prop.

  - **L191–216:** Render: outer container (`mom.container`), title row with "MARKET SENTIMENT" text, bar row containing: left-aligned buy percentage text (colored `T.up`), a `barTrack` view with two overlapping `LinearGradient` elements — the left fill (green to green-glow) sized to `buyPct%` and the right fill (red-glow to red) sized to `sellPct%` — and right-aligned sell percentage text (colored `T.down`). Below: a label row with "BUYERS" (green) and "SELLERS" (red) text.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely presentational layer with no network calls, WebSocket subscriptions, or data-fetching logic. The `MarketSentimentSnapshot` type and `instrumentMeta` data are consumed as already-resolved props/imports.

---

- **Strengths:**
  1. **L44, L92, L126, L143, L163, L188:** Consistent and correct use of `useMemo` with `[T, isDark]` dependencies to avoid unnecessary style re-creation on every render — this is a measurable performance optimization for React Native.
  2. **L48:** The regex `/m$/i` for stripping broker suffixes handles both uppercase and lowercase variants defensively.
  3. **L50:** Guard `core.length >= 6` prevents `slice(3, 6)` from producing partial or garbage strings on short/unexpected symbols.
  4. **L59:** The condition `baseCC && quoteCC && !assetIcon` ensures the currency-pair rendering only triggers when all data is valid, preventing broken flag displays.
  5. **L101:** The functional state updater `e => !e` avoids stale closure issues with the toggle.
  6. **L102:** Theme-aware gradient with explicit RGBA values provides subtle, non-distracting header backgrounds in both dark and light modes.
  7. **L129:** The `last` boolean prop with default `false` allows callers to easily suppress the separator line on the final row without duplicating logic.
  8. **L149:** Nullish coalescing (`accent ?? T.textSub`) is used correctly to allow `undefined` accent without breaking on falsy-but-defined values.
  9. **Overall architecture:** Each component is self-contained, reads its own theme, and extracts only its needed style sub-group — a clean separation of concerns that makes individual components independently testable.

---

- **Issues, Bugs & Risks:**
  1. **L72:** The hardcoded color `"#3B82F6"` for asset icons does not adapt to theme. In light mode this may clash with a light-blue background or reduced-contrast theme variant. All other colors in the file derive from the theme object (`T.textMuted`, `T.up`, `T.down`, etc.). This is an inconsistency and potential accessibility issue (WCAG contrast).
  2. **L172, L176, L203, L204:** The `as any` type casts on `${pos}%` / `${buyPct}%` / `${sellPct}%` width values bypass TypeScript's type checking. While `expo-linear-gradient` may require this workaround, it silently hides potential invalid style values if `pos` is `NaN`, `undefined`, or out of bounds (e.g., `-5` or `150`), which would produce invisible or broken UI with no runtime warning.
  3. **L48:** The regex `/m$/i` will incorrectly strip a trailing "m" from symbols that legitimately end in "m" without being a broker suffix (e.g., a hypothetical symbol `"PLATm"` where "m" is part of the name). The assumption that any trailing "m" is a broker suffix is fragile.
  4. **L89, L140:** The `Section` and `MetricPill` components are not wrapped in `React.memo()`. Given that these are small, pure, presentational components likely rendered multiple times in lists, they will re-render on every parent render even when props haven't changed.
  5. **L102:** The dark-mode gradient uses hardcoded `rgba(59,130,246,0.06)` rather than deriving from the theme's `T.trading.buy.primary` color. If the theme's primary color changes, this gradient will become inconsistent.
  6. **L160:** `RangeBar` does not clamp `pos` to `[0, 100]`. If `pos` exceeds 100 or goes negative (e.g., from a computation error in the parent), the bar and knob will render outside the track boundaries with no visual error indication.
  7. **L185:** `MomentumBar` does not validate that `buyPct + sellPct` equals 100 or that both values are non-negative. Invalid data from the sentiment API would produce a broken visual with overlapping gradients.
  8. **L195:** The string `"MARKET SENTIMENT"` is hardcoded in uppercase. This prevents localization/i18n and is inconsistent with the other labels in the component set which come from props.
  9. **L102:** The `LinearGradient` inside the `Pressable` may intercept touch events on some Android versions, preventing `onPress` from firing. A `pointerEvents="box-only"` or wrapping the gradient in a `Pressable` at the outer level may be needed for robustness.

---

- **Recommended Changes & Improvements:**
  1. **Replace L72's hardcoded `"#3B82F6"`** with a theme-derived color (e.g., `T.trading.buy.primary` or a dedicated `T.accent` token) to maintain dark/light mode consistency and accessibility compliance.
  2. **Add runtime clamping in `RangeBar` (L160):** `const clampedPos = Math.min(100, Math.max(0, pos));` before using the value, eliminating a class of rendering bugs from bad upstream data.
  3. **Wrap `Section`, `Row`, `MetricPill`, `RangeBar`, and `MomentumBar` in `React.memo()`** with shallow prop comparison to prevent unnecessary re-renders in parent list views.
  4. **Add input validation or a default fallback in `MomentumBar`** (L185): e.g., guard against `buyPct`/`sellPct` being `NaN` or negative with sensible defaults.
  5. **Consider making `"MARKET SENTIMENT"` (L195) a prop or i18n key** to support future localization.
  6. **Document or add a comment at L48** about the broker-suffix regex assumption, and consider making the pattern configurable or at least listing known edge cases where symbols legitimately end in "m".
  7. **Test `Pressable` + `LinearGradient` interaction on Android** (L101–102) and add `pointerEvents` if touch interception is observed.


---
<!-- chunk:m12-c028 in=10730 out=4717 verified=true -->

## `src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx` (Lines 1–650 of 1237)

- **Purpose:** This file implements the "Quote Details" screen — a focused live quote and quick execution hub within the RTX5 mobile trading terminal. It displays real-time bid/ask prices, daily change, spread, daily point movement, and provides drill-down links to Market Statistics, Properties, and Chart views. It also supports one-click market order execution and standard order ticket navigation from this screen. It is registered at route `/quotes/details?symbol=XXX`.

- **Why We Use It:** This screen serves as the primary pre-trade analysis and execution point. Users navigate here from the Quotes list to inspect live prices, review instrument specifications, and execute trades. The separation into a "launch shell" (`QuoteInfoLaunchShell`) and an "interactive content" (`SymbolDetailsInteractiveContent`) allows the app to show a lightweight skeleton immediately while heavier data (instrument metadata, daily candles, order ticket prefetching) loads asynchronously. The `useSyncExternalStore` pattern for the launch controller enables imperative, non-React-managed visibility control across multiple screens.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L20:** File header comment block describing the screen's purpose, route (`/quotes/details?symbol=XXX`), and visual layout: top bar with back/Price Alert/Share, feed health banner, instrument masthead, Bid/Ask execution card, Trade Now/Full Chart quick actions, drill-down links to Market Statistics and Properties, and pop-up receipts. This is documentation-only.

  - **L26–L33:** Import of `FastPressable` (aliased as `Pressable`) for performance-optimized touch targets, `Ionicons` for iconography, `LinearGradient` for visual effects, `router`/`useLocalSearchParams` from expo-router for navigation and query parameters, `useIsFocused` for focus detection, `useSafeAreaInsets` for device notch/home-indicator handling, React hooks (`useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`, `useSyncExternalStore`), and React Native primitives (`Alert`, `ScrollView`, `Share`, `StyleSheet`, `Text`, `View`, `Platform`).

  - **L35–L52:** Data imports: `QuoteItem` type from trading models, `useMarketData` WebSocket hook for live prices, `useLiveQuoteSnapshot` for snapshot data, `useIsDarkTheme` for theme detection, `useIosScrollPauseHandlers` for iOS scroll optimization, `useUserPreferences` for user settings, `captureActiveBrokerSessionProvenance` for session provenance, `useTheme` for color tokens, `usePlaceOrderExecutor` for order submission, `createMarketOrderIntentId` for order deduplication, `ChartTradeReceiptStack` for order receipt popups, `useMarketTradeReceipts` for receipt management, `useInstrumentMeta` for server-side instrument specifications, and `useLatestDailyCandle` for daily candle data.

  - **L55–L77:** Helper imports: `resolveTradingLogin`/`resolveTradingLoginString` for account resolution, `formatBackendPrice` for price formatting, `formatBackendDailyChange` for percentage formatting, `splitFormattedChartTradePrice` for visual price decomposition, `normalizeSymbol` for symbol standardization, `quoteActionBlockMessage`/`recordBlockedPriceAction`/`resolveSessionQuoteActionAvailability` for quote integrity validation, `createFrontendTradingError` for error display, `safeRouterBack`/`scheduleBackNavigationAfterVisualFrame` for safe back navigation, `CRITICAL_TRADE_ACTION_MAX_LATENCY_MS` for latency constants, `prefetchChartSelectionHistory`/`prefetchOrderTicketData` for data prefetching, `useTranslation` for i18n, `dCol`/`getMeta`/`normalizeTradingSessions` from local instrument meta module, and `makeSymbolDetailsStyles` for theme-aware styles.

  - **L79–L113:** Fast-open and launch controller imports: `QuoteInfoLaunchShell` for the lightweight loading skeleton, multiple functions from `quoteInfoLaunchController` (`beginQuoteInfoBackCover`, `completeQuoteInfoLaunch`, `hideQuoteInfoLaunch`, `markQuoteInfoLaunchCovered`, `prepareQuoteInfoLaunch`, `quoteInfoLaunchController`, `scheduleQuoteInfoBackCoverRemoval`, `scheduleQuoteInfoLaunchNavigation`, `showQuoteInfoLaunch`) for managing screen visibility transitions, route preload constants/loaders for Market Statistics, Symbol Properties, and Order Ticket screens, and order ticket launch controller functions (`hideOrderTicketLaunch`, `prepareOrderTicketLaunch`, `scheduleOrderTicketLaunchNavigation`, `showOrderTicketLaunch`).

  - **L115–L123:** Additional imports: `scheduleAfterVisualFrame` for frame-accurate scheduling, `showFastTabVisual` for tab-switch animation, `BrokerFeedHealthBanner` for feed status display, `requestOrrnnDemoTradeAuth` for demo trade authentication prompts, `markTradeIntent` for telemetry timestamps, `IosGlassSurface` for iOS-specific visual effects, `splitIosTicketPrice` for iOS ticket layout, and typography constants (`FONT_SIZE`, `FONT_WEIGHT`).

  - **L125–L131:** Constants: `FULL_CHART_REVEAL_FALLBACK_MS = 34` — maximum wait time in milliseconds for a visual frame when switching to Chart, matching the Quotes sheet's Chart handoff behavior. `QUOTE_DETAILS_IOS_PREMIUM` — platform check for iOS-only institutional UI rendering.

  - **L133–L148:** Utility functions defined at module scope: `resolveDetailNumber` returns the first finite number from a set of candidates or `undefined`; `formatDetailPrice` formats a positive price with instrument precision digits, returning `"--"` for invalid/non-positive values; `formatCompactVolume` formats volume with M/K suffixes for large numbers (≥1M shows 2 decimal places with "M", ≥1K shows 1 decimal with "K", otherwise uses locale string).

  - **L150–L165:** `SymbolDetailsScreen` function component. Uses `useIsFocused()` to track screen focus state. Uses `useSyncExternalStore` to subscribe to `quoteInfoLaunchController` — this external store pattern allows the launch controller to imperatively control visibility without requiring React re-renders from parent components. The snapshot provides `visible` and `destination` fields.

  - **L167–L180:** `launchCovers` — true when the launch shell is visible AND the destination is 'details'. `deferredReady` — becomes true once the screen has been focused, using `useDeferredRouteContentReady` with delay 0. `bodyMountedRef` — a ref that becomes true and stays true once the screen is focused AND either deferred-ready or covered by the launch shell. `contentReady` — determines whether to render the real body vs. the launch shell.

  - **L182–L210:** Route parameter extraction: `symbol` defaults to `'BTCUSD'` and is normalized via `normalizeSymbol`. Refs for tracking focus history: `wasFocusedRef` and `backNavigationStartedRef`. `useEffect` on focus changes: when focused, marks launch as covered if content is ready; when unfocused, completes the launch if back navigation hasn't started.

  - **L212–L231:** `handleBack` callback: prevents duplicate navigation via `backNavigationStartedRef` guard. On iOS/Android, directly calls `safeRouterBack` to the quotes tab. On other platforms (web?), uses `beginQuoteInfoBackCover` to show a cover overlay, then schedules back navigation after a visual frame, and removes the cover after navigation completes.

  - **L233–L247:** Conditional rendering: when `!contentReady`, renders `QuoteInfoLaunchShell` with active state, destination "details", symbol, back handler, and i18n key for back latency label. When ready, renders `SymbolDetailsInteractiveContent` with the back handler.

  - **L250–L265:** Type definition `SymbolDetailsInteractiveContentProps`: `onBack` (required callback), optional `symbol` (overrides route param), optional `active` (overrides focus state for pre-mounted launch hosts).

  - **L271–L284:** `SymbolDetailsInteractiveContent` function component. Uses `useTranslation` for i18n. Extracts symbol from props override or route param, normalized via `useMemo`.

  - **L286–L301:** User preferences: `setChartSymbol` for changing the active chart symbol, `chartTimeframe` for the chart's current timeframe, `oneClickAccepted` combining one-click and disclaimer acceptance. `isPublicDemoTradePrompt` — true when user is not logged in. `placeOrder` from `usePlaceOrderExecutor` for order submission. `tradeReceiptController` and `createTradeReceipt` from `useMarketTradeReceipts` for receipt popups.

  - **L303–L322:** `active` computed as `activeOverride ?? isScreenFocused`. `handleOpenMarketStatistics` callback: on iOS/Android uses direct `router.push`; on other platforms uses the launch controller pattern with `prepareQuoteInfoLaunch`, `showQuoteInfoLaunch`, `scheduleQuoteInfoLaunchNavigation`, and error handling via try/catch that hides the launch on failure.

  - **L324–L344:** `handleOpenProperties` callback: preloads the Symbol Properties route module via `preloadDeferredRouteModule` and prefetches symbol specification data. Same iOS/Android vs. other-platform branching pattern as Market Statistics, with identical error handling.

  - **L346–L351:** `fullChartRevealCancelRef` — ref to store a cancellation function for the chart reveal animation. Cleanup effect calls the cancel function and nullifies the ref on unmount.

  - **L353–L380:** `handleOpenFullChart` callback: guards against duplicate presses via `fullChartRevealCancelRef`. Prefetches chart selection history and sets chart symbol. Uses `scheduleAfterVisualFrame` with `FULL_CHART_REVEAL_FALLBACK_MS` (34ms) to show fast tab visual and dismiss to `/(tabs)/chart`. Comments explain that pushing `/(tabs)/chart` from a root-stack route creates a cold duplicate of the tab navigator, so `dismissTo` is used instead to pop back to the mounted tabs and select Chart atomically.

  - **L382–L394:** Live data: `liveQuotes` from `useMarketData([symbol], active)` — subscribes to WebSocket updates only when active. `liveSnapshot` from `useLiveQuoteSnapshot` with iOS-specific timeout of 250ms (0 for other platforms). `liveQuote` extracted from the quotes map. `quoteActionAvailability` resolved from the live quote. Theme colors `T`, dark mode flag `isDark`, safe area `insets`, iOS scroll pause handlers, and computed styles `s` via `useMemo`.

  - **L396–L397:** `screenBg` — dark mode uses hardcoded `'#121212'`, otherwise uses theme background color.

  - **L399–L421:** `remoteMeta` from `useInstrumentMeta(symbol, active)` for server-side instrument specifications. `useEffect` on active/symbol: preloads Order Ticket, Symbol Properties, and Market Statistics route modules, plus prefetches order ticket data and symbol specification data when active.

  - **L423–L463:** `q` memo combining live quote data with server metadata. Base object spreads `liveQuote`, then resolves individual fields (`bid`, `ask`, `changePct`, `high`, `low`) using `resolveDetailNumber` with `NaN` fallbacks. Contract size, swap longs/shorts, and spread prefer server values (`remoteMeta`) over quote values. When `remoteMeta` exists, additional fields are overridden: `contractSize`, `minVolume`, `maxVolume`, `stepVolume`, `point`, `tickSize`, `marginInitial`, `marginMaintenance`, `baseCurrency`, `profitCurrency`. Swap values are re-resolved after the remoteMeta block (lines 458–460) to prioritize server data.

  - **L465–L483:** `meta` memo: combines local metadata from `getMeta(symbol)` with server `remoteMeta`. Server values override local values for `category`, `sector`, `spreadMode`, `stopsLevel` (stringified), `calculation`, `chartMode`, and `sessions` (normalized via `normalizeTradingSessions`).

  - **L485–L493:** `dailyRangeCandle` from `useLatestDailyCandle(symbol, active)`. Decimal precision `d` defaults to 2. `hasDailyChange` checks if `changePct` is finite. `col` uses `dCol(q.changePct, T)` for colored change display, or `T.textMuted` when unknown.

  - **L495–L499:** Price texts formatted via `formatDetailPrice` with instrument digits. Split into visual parts via `splitFormattedChartTradePrice` for bid and ask.

  - **L501–L509:** `dynOpen` memo: uses daily candle's open when available, otherwise falls back to quote's `open`, `close`, or `bid`, or `0`.

  - **L511–L524:** `pip` calculated as `1 / Math.pow(10, d)`. `point` prefers `remoteMeta.point`, then `q.point`, then `q.tickSize`, then `pip`. `rawSpreadPoints` uses quote's spread if positive, otherwise calculates from `|ask - bid| / point`, otherwise 0. `hasFractionalPip` true for 3 or 5 digit instruments. `spp` converts points to pips (divides by 10 for fractional-pip instruments).

  - **L526–L533:** `ptsRaw` calculates points moved today: `(bid - dynOpen) / pip` when both bid and dynOpen are finite. `pts` formats with sign prefix and locale-aware number formatting, or `"--"` when NaN.

  - **L535–L540:** `isUp` boolean from `changePct >= 0`. `isMarketOpen` combines `quoteActionAvailability.allowed` with `tradeAllowed !== false`.

  - **L542–L572:** `handleShare` async function: constructs a display name by stripping trailing "m" and slashes from symbol. Formats bid, ask, change percentage, and spread. Builds multi-line share message with emoji headers and app branding. Calls `Share.share()` with the message and title. Error handling silently ignores user cancellation or share failures.

  - **L574–L595:** `handleTrade(side)` function for buy/sell execution. Marks trade intent for telemetry. Reads one-click state synchronously via `useUserPreferences.getState()`. Checks `requestOrrnnDemoTradeAuth` for login prompts — if it returns true, the function exits early (login prompt shown).

  - **L597–L603:** One-click disabled path: navigates to order ticket via `router.navigate` with symbol, side, and origin params, then prefetches order ticket data. Comment notes that opening the ticket never submits an order.

  - **L605–L611:** Quote availability check: re-resolves `currentQuoteAvailability` at tap time. If not allowed, records the blocked action via `recordBlockedPriceAction` and shows an alert with the block message.

  - **L613–L623:** Session provenance check: captures active broker session provenance. If unavailable, creates a frontend trading error with authentication message and shows alert.

  - **L625–L636:** Trading login validation: resolves trading login and compares with provenance's account login. Mismatch or missing login triggers an account error alert.

  - **L638–L650:** Volume clamping: `savedVolume` from user preferences (default 0.01), `minVol` from quote or default 0.01, `maxVol` from quote or default 500. `resolvedVolume` clamps saved volume between min and max. `placeOrder` is called with order parameters including a unique ID via `createMarketOrderIntentId` (comment at line 647-650 is truncated, continuing beyond this slice).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - No direct REST endpoint URLs are visible in this slice. The screen consumes data via hooks: `useMarketData` (WebSocket subscription), `useInstrumentMeta` (instrument specification endpoint, URL defined elsewhere), `useLatestDailyCandle` (daily candle endpoint, URL defined elsewhere).
  - Navigation routes referenced: `/quotes/details`, `/quotes/market-statistics`, `/quotes/properties`, `/trade/order-ticket`, `/(tabs)/chart`.
  - No explicit HTTP methods, headers, or status codes are handled directly in this slice.

- **Strengths:**
  - **L161–L165:** Excellent use of `useSyncExternalStore` for launch controller state, enabling imperative cross-screen visibility control without React re-render coupling.
  - **L172–L180:** Deferred content mounting pattern prevents unnecessary work during screen transitions.
  - **L184–L185:** Symbol normalization via `normalizeSymbol` ensures consistent symbol handling.
  - **L212–L231:** Back navigation guard via `backNavigationStartedRef` prevents duplicate navigation actions.
  - **L308–L344:** Platform-aware navigation (iOS/Android direct push vs. other platforms' launch controller pattern) with proper error handling.
  - **L353–L380:** Sophisticated chart tab switching using `dismissTo` instead of `push` to avoid cold-duplicating the tab navigator, with frame-synchronized visual updates.
  - **L425–L463:** Comprehensive data merging with server-first priority and `NaN` fallbacks for missing values.
  - **L578–L650:** Multi-layer safety checks in trade execution: login prompt, quote availability, session provenance, account validation, and volume clamping.

- **Issues, Bugs & Risks:**
  - **L134–L135:** `resolveDetailNumber` uses `Array.find()` which returns `undefined` for empty arrays but the type signature suggests it handles `number | null | undefined` — the `null` case is handled by `typeof value === 'number'` check, but this could be documented more explicitly.
  - **L295–L297:** `isPublicDemoTradePrompt` is computed but never used in the visible slice — may be dead code or used later in the truncated portion.
  - **L385:** `useLiveQuoteSnapshot` receives `Platform.OS === 'ios' ? 250 : 0` as a timeout parameter — the 0 for non-iOS platforms may cause immediate timeout/skip behavior that needs verification.
  - **L536:** `isUp` is computed from `q.changePct >= 0` but when `changePct` is `NaN`, `NaN >= 0` is `false`, which may incorrectly show "down" styling for unknown values.
  - **L552:** `parseFloat(Number(rawSpreadPoints || 0).toFixed(2)).toString()` — this double conversion (number→string→parse float→string) is unnecessarily complex and may introduce floating-point precision issues.
  - **L582:** `useUserPreferences.getState()` is called inside a callback — this is correct for imperative reads but should be verified that the state is current at tap time, not stale from the last render.
  - **L641–L644:** Volume clamping uses hardcoded defaults (0.01 min, 500 max) when server data is unavailable — these magic numbers should ideally be documented or configurable.
  - **L650:** The file is truncated mid-statement — the `placeOrder` call and its parameters are incomplete, preventing full audit of order submission logic.

- **Recommended Changes & Improvements:**
  - **L295–L297:** Remove or document `isPublicDemoTradePrompt` if unused; verify it's not dead code.
  - **L536:** Add explicit check for `Number.isFinite(q.changePct)` before computing `isUp` to avoid NaN comparison issues.
  - **L552:** Simplify spread formatting: use `rawSpreadPoints.toFixed(2)` directly instead of the double conversion.
  - **L641–L644:** Extract default min/max volume constants to a named configuration object for maintainability.
  - **General:** The file is truncated at line 650 of 1237 — a complete audit requires the remaining 587 lines to verify order submission, receipt handling, and full render logic.
  - **L220–L222:** The `if (Platform.OS === 'ios' || Platform.OS === 'android')` check followed by `return` means the subsequent `beginQuoteInfoBackCover` code only runs on web/other platforms — this should be documented as intentional platform branching.


---
<!-- chunk:m12-c029 in=10802 out=3176 verified=true -->

## `src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx` (Lines 651–1237 of 1237)
- **Purpose:** This slice contains the final portion of the `SymbolDetailsScreen` component, including the trade execution dispatch logic (market order intent + receipt), the "Trade Now" button handler with platform-specific routing strategies, computed display variables for prices/spread/status, and the complete JSX render tree featuring dual layout paths — a premium iOS-native "Bloomberg editorial" layout and an Android "glass card" layout. It also renders drill-down navigation rows for Market Statistics and Properties, plus an overlay layer for trade receipt pop-ups.

- **Why We Use It:** This is the primary detail screen accessible from the Quotes list, serving as the launchpad for order ticket creation, full chart navigation, and drill-down into market statistics and instrument properties. It uses a dual-layout pattern (`QUOTE_DETAILS_IOS_PREMIUM` flag) to provide an Apple Stocks-inspired masthead layout on iOS and a traditional glass-card layout on Android. The deferred navigation strategy for non-Apple platforms prevents UI thread blocking during order-ticket mount.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–666:** Constructs a market order payload with `frontendIntentId` from `createMarketOrderIntentId()`, sets `account_login` from `tradingLogin`, `symbol`, `side`, `volume: resolvedVolume`, and zeros out SL/TP/trailing/magic fields (this is a simplified market order without protective levels). Then calls `createTradeReceipt` at L665 with `{ symbol, side, volume: resolvedVolume }` and the `actionProvenance.cacheNamespace` to generate a receipt pop-up tied to the current session. This is the tail end of a `handleTrade` callback.
  
  - **L667–668:** Closes the `handleTrade` function body and a blank line.
  
  - **L669–671:** Comment explains "Trade Now" button opens the order ticket. `handleTradeNow` is defined via `useCallback` with dependency `[symbol]`.
  
  - **L672–679:** Calls `requestOrrnnDemoTradeAuth` with `kind: 'order-ticket'`, `symbol`, and `origin: 'quotes'`. If this returns truthy (meaning login is required), the function returns early — showing a login pop-up instead of proceeding.
  
  - **L681–687:** Platform check: on iOS/Android native platforms, pushes directly to `/trade/order-ticket` route with `symbol` and `origin: 'quotes'` params, then calls `prefetchOrderTicketData` with `resolveTradingLoginString()` and `symbol`. Returns immediately after — no deferred strategy needed.
  
  - **L689–702:** For non-native platforms (web), uses a deferred launch pattern. Comment at L689-693 explains: "Navigating directly froze this screen until that mount had finished." Calls `prepareOrderTicketLaunch(symbol, 'quotes')` to prepare, then `showOrderTicketLaunch(symbol, 'quotes')` which returns a `launchRevision` token. Then `scheduleOrderTicketLaunchNavigation` wraps the actual `router.navigate` in a try-catch — if navigation fails, `hideOrderTicketLaunch(launchRevision)` is called to dismiss the shell.
  
  - **L704–706:** Prefetches order ticket data for the given symbol after the navigation is scheduled. Comment says "Start loading the ticket's data."
  
  - **L708:** Computes `displaySymbol` by stripping trailing 'm' and forward slashes from the symbol string (e.g., "XAUUSDm" → "XAUUSD").
  
  - **L709:** Computes `spreadPointsText` as a fixed-point string of `rawSpreadPoints` with 2 decimal places, defaulting to 0.
  
  - **L710–711:** Splits bid and ask price texts into `lead`/`big`/`raised` components using `splitIosTicketPrice` for the iOS premium layout's typographic treatment.
  
  - **L713–725:** Market status logic: `liveEmerald` is `#22C55E` (dark) or `#16A34A` (light). `marketStatusLabel` is "Live" when market is open, "Closed" when `q.tradeAllowed === false`, otherwise "Unavailable". `marketStatusColor` and `marketStatusHaloBg` use emerald green for live, red for closed, and muted gray for unavailable, with dark/light mode variants for the halo background.
  
  - **L727–740:** `priceDeltaText` is memoized. Computes price change from either the broker's `changePct` (by reverse-engineering implied previous close: `bid / (1 + changePct/100)`) or falls back to `dynOpen` (daily open price). Returns `null` if inputs are invalid, otherwise formats as signed price string.
  
  - **L742–744:** `spreadBridgeLabel` uses fractional pips (`${spp} pips`) if `hasFractionalPip`, otherwise points (`${spreadPointsText} pts`).
  
  - **L746–759:** Live data-driven subtitles. `previewLow`/`previewHigh` come from `dailyRangeCandle` with fallback to `q.low`/`q.high`. `previewVolume` from `liveQuote`/`liveSnapshot`/`dailyRangeCandle`. `marketStatsSubtitle` is memoized, joins low-high range and volume into a dot-separated string, with fallback text "Session highs, lows, volume & day range".
  
  - **L761–771:** `propertiesSubtitle` is memoized. Shows contract size, min volume, and digits if available, with fallback "Contract size, swaps, margin & trading hours".
  
  - **L773:** `tradeSideDisabled` is `true` when the user hasn't accepted one-click trading, has accepted it, AND quote action is not allowed — this is a guard against premature trade execution. Note: the logic appears inverted for the non-one-click case (should likely be `isPublicDemoTradePrompt || !oneClickAccepted`), but this is the actual production logic as written.
  
  - **L775–786:** Root container `<View>` with `flex: 1` and background color. Inner top bar applies `insets.top/left/right` padding, conditional bottom border (hairline on Android, none on iOS premium).
  
  - **L788–816:** Navigation bar row: back button with `Pressable` using `activateOnPressIn`, `latencyBudgetMs: 50`, zero press delay, and 15pt hitSlop. On iOS premium, uses `IosGlassSurface` with glass styling; otherwise a simple 42×42 container. Uses `chevron-back` (iOS) or `arrow-back` (Android) Ionicons.
  
  - **L818–824:** Title "Quote Details" centered with `numberOfLines={1}`.
  
  - **L826–839:** Conditional right slot: on iOS premium shows a Share button; on Android renders an empty 42-wide spacer for symmetry.
  
  - **L844–858:** ScrollView with `keyboardShouldPersistTaps="always"`, `canCancelContentTouches` on iOS, iOS scroll pause handlers, hidden scroll indicator, and dynamic padding based on insets.
  
  - **L860–865:** `BrokerFeedHealthBanner` component for feed connectivity warnings, compact mode, with retry capability.
  
  - **L867–1012:** **iOS Premium Layout Branch (`QUOTE_DETAILS_IOS_PREMIUM === true`):**
    - **L870–911:** Masthead with symbol, market status indicator (emerald dot), instrument name with category, spot price (`bidPriceText` with `adjustsFontSizeToFit`), change delta row (caret icon + price delta + percent), and one-click trading status label.
    - **L913:** Separator divider.
    - **L916–983:** SELL/BUY execution deck with bid/ask price splits, conditional disabled opacity (0.45), pressed state styling, and a floating spread pill bridge between the two sides.
    - **L986–1011:** Action row with "Trade Now" (flash icon) and "Full Chart" (stats-chart icon) buttons.
  
  - **L1013–1167:** **Android Layout Branch (`QUOTE_DETAILS_IOS_PREMIUM === false`):**
    - **L1017–1026:** Glass hero card with dark-mode gradient overlay and border highlight.
    - **L1027–1039:** Card header with symbol, name, and share button.
    - **L1041–1051:** Big bid price with change pill (caret + percent) and points-today text.
    - **L1053–1136:** Trading panel with spread badge, SELL/BUY pressable buttons (with gradient fills), bid/ask price with pip highlighting, divider column with pip badge, and market status info strip.
    - **L1138–1165:** Action buttons row: "Trade Now" with blue gradient and "Full Chart" with stats icon.
  
  - **L1169–1215:** "Instrument Data" section label with two drill-down rows: Market Statistics (pulse icon, live data subtitle) and Properties (document icon, contract/min-volume subtitle). Both have `accessibilityRole="button"`, disabled when `!active`, zero press delay, and chevron-forward indicators.
  
  - **L1217–1233:** Order receipt overlay layer (`pointerEvents="box-none"` at `zIndex: 24`). `ChartTradeReceiptStack` positioned below top bar and above bottom edge, using buy/sell colors from theme tokens, with "sent" pending label.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This slice is purely presentational/interaction logic. Backend data is consumed via props (`q`, `meta`, etc.) passed in from parent state management.

- **Strengths:**
  - **L673–679:** Good authentication guard pattern — checks for valid trading session before allowing trade actions, showing login dialog as fallback.
  - **L681–687 vs L689–702:** Platform-specific routing strategy avoids UI thread blocking by using deferred navigation on web while using direct push on native.
  - **L728–740:** Mathematically sound delta computation using implied previous close from `changePct`, with proper null guards and fallback to `dynOpen`.
  - **L773:** Clear trade-side disable logic preventing execution when conditions aren't met.
  - **L794–797:** Latency instrumentation on back button with explicit budget (`50ms`) and zero press delay for responsive UX.
  - **L922, 950:** Conditional opacity (0.45) for disabled trade sides provides clear visual affordance.
  - **L1221:** `pointerEvents="box-none"` correctly allows touch-through for receipt overlay while still rendering visually.

- **Issues, Bugs & Risks:**
  - **L699:** Empty catch block `catch {}` silently swallows navigation errors, potentially masking routing failures without any logging or user feedback. Should at minimum log the error.
  - **L709:** `parseFloat(Number(rawSpreadPoints || 0).toFixed(2)).toString()` is redundant — `toFixed(2)` already returns a string; wrapping in `parseFloat` then `toString` is a no-op round-trip. Not a bug but wasted computation.
  - **L773:** The `tradeSideDisabled` logic (`!isPublicDemoTradePrompt && oneClickAccepted && !quoteActionAvailability.allowed`) may be logically inverted. If the user has NOT accepted one-click trading, trades should arguably be disabled too. The expression disables only when `oneClickAccepted` is true AND actions aren't allowed — if `oneClickAccepted` is false, the button is enabled, which may allow trades before consent.
  - **L731:** Edge case: when `changePct` is exactly `-100`, `1 + changePct/100 = 0`, causing division by zero → `Infinity`. The guard `Math.abs(1 + q.changePct / 100) > 1e-6` catches this, which is good.
  - **L886:** `adjustsFontSizeToFit` with `minimumFontScale: 0.76` may produce very small text on narrow devices for long symbol names, though `numberOfLines={1}` prevents overflow.
  - **L1073, 1107:** Using `StyleSheet.absoluteFillObject` with `LinearGradient` inside Pressable could cause touch area issues on some Android versions if the gradient overlay intercepts touches.

- **Recommended Changes & Improvements:**
  - **L699:** Add error logging in the catch block: `catch (e) { console.error('Order ticket navigation failed:', e); hideOrderTicketLaunch(launchRevision); }` to surface routing failures.
  - **L709:** Simplify to `const spreadPointsText = Number(rawSpreadPoints || 0).toFixed(2);` — remove unnecessary `parseFloat`/`toString` round-trip.
  - **L773:** Verify the `tradeSideDisabled` logic is intentional. Consider whether `!oneClickAccepted` should also disable trade sides, or if the current logic assumes one-click is always accepted at this stage.
  - **General:** Consider extracting the iOS premium and Android layout branches into separate components (e.g., `IOSPremiumLayout`, `AndroidGlassLayout`) to reduce this file's complexity and improve testability.
  - **L1073:** Verify that `StyleSheet.absoluteFillObject` on `LinearGradient` inside `Pressable` doesn't interfere with touch events on older Android versions; consider using `pointerEvents="none"` on the gradient overlay.


---
<!-- chunk:m12-c030 in=8735 out=10456 verified=true -->

## `src/features/quotes/SymbolPropertiesScreen/index.ts` (Lines 1–6 of 6)

- **Purpose:** Barrel/index re-export module for the `SymbolPropertiesScreen` feature directory. It exposes the screen component, its interactive content sub-component, and the associated props type to external consumers.
- **Why We Use It:** This is a standard barrel pattern for feature encapsulation. By re-exporting `SymbolPropertiesInteractiveContent` and `SymbolPropertiesInteractiveContentProps`, the module allows other feature modules (e.g., lazy-load wrappers, modal presenters, or test harnesses) to import from a stable path (`.../SymbolPropertiesScreen`) without coupling to the internal file structure. The `type` export on line 4 uses TypeScript's `type` keyword for type-only re-export, ensuring zero runtime cost and proper tree-shaking.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–5:** `export { SymbolPropertiesInteractiveContent, SymbolPropertiesScreen, type SymbolPropertiesInteractiveContentProps } from './SymbolPropertiesScreen';` — Re-exports three symbols from the sibling `SymbolPropertiesScreen.tsx` file. `SymbolPropertiesScreen` is the outer route-level component; `SymbolPropertiesInteractiveContent` is the inner fully-rendered body component (exported for use in deferred/lazy contexts); `SymbolPropertiesInteractiveContentProps` is a type-only export for consumers that need to type-check props passed to the interactive content component. The trailing semicolon is required for valid TypeScript module syntax.
  - **L6:** Empty trailing line — standard POSIX file-ending newline.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Clean separation of public API from implementation (L1–5). Type-only export (`type` keyword on L4) prevents accidental runtime imports and aids dead-code elimination.
- **Issues, Bugs & Risks:** None observed in this slice.
- **Recommended Changes & Improvements:** No changes needed. This is a minimal, well-formed barrel file.

---

## `src/features/quotes/SymbolPropertiesScreen/styles.ts` (Lines 1–178 of 178)

- **Purpose:** Defines a factory function `makeSymbolPropertiesStyles` that produces a complete `StyleSheet` object for the Symbol Properties screen. It encodes a "monochrome institutional" design system with dark/light theme support, iOS/Android platform-specific header styling, and editorial typographic hierarchy.
- **Why We Use It:** The factory pattern (`makeSymbolPropertiesStyles(T, isDark)`) allows dynamic theme and platform resolution at call time rather than at module load time. This is essential because `ThemeColors` and `isDark` are runtime values that change when the user toggles dark mode. The styles are consumed by `SymbolPropertiesScreen.tsx` (L172: `useMemo(() => makeSymbolPropertiesStyles(T, isDark), [T, isDark])`) and ensure pixel-level harmonization with the `MarketStatisticsScreen` and `SymbolDetailsScreen` as stated in the header comment (L5).
- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** File header comment block. Documents the file path, purpose ("Monochrome institutional styles"), design harmonization targets (MarketStatisticsScreen, SymbolDetailsScreen), color values (`#121212`/`#1E1E1E` dark, `#F2F4F8`/`#FFFFFF` light), 16px card radius, 1px border, and platform-specific navigation bar styles (Apple HIG borderless glass on iOS, Material on Android).
  - **L11:** Imports `Platform` and `StyleSheet` from `react-native` — standard React Native primitives for platform detection and style creation.
  - **L12:** Imports `ThemeColors` type from the shared glass theme module. This type parameterizes the entire style sheet with the application's design token system.
  - **L13–19:** Imports typography constants: `FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, `TEXT_METRICS`. These are centralized design tokens from `../../../ui/theme/typography`, ensuring consistent typographic scales across the entire app.
  - **L21:** Function signature: `export function makeSymbolPropertiesStyles(T: ThemeColors, isDark: boolean)`. Factory pattern — takes theme colors object and dark mode boolean, returns a `StyleSheet.NamedStyles` record.
  - **L22:** `const isIos = Platform.OS === 'ios';` — Platform detection cached in a local variable for repeated conditional use throughout the style sheet.
  - **L23:** `const pageBg = isDark ? '#121212' : T.bg;` — Page background color. Uses hardcoded `#121212` in dark mode (a deep near-black) rather than `T.bg`, likely to ensure a consistent dark canvas regardless of theme token drift. Falls back to theme's `bg` token in light mode.
  - **L24:** `const panelBg = isDark ? '#1E1E1E' : '#FFFFFF';` — Card/panel background. Dark mode uses `#1E1E1E` (Material Design dark surface), light mode uses pure white.
  - **L25:** `const cardBorder = isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0';` — Card border color. Dark mode uses a semi-transparent slate-blue (16% opacity) for a subtle luminous edge; light mode uses a solid light gray `#E3E8F0`.
  - **L26:** `const hairline = isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7';` — Hairline separator color. Very low opacity white (7%) in dark mode for barely-visible separators; solid light gray in light mode.
  - **L28:** `return StyleSheet.create({...});` — Creates the named stylesheet object. `StyleSheet.create` enables React Native's style interning and serialization optimization.
  - **L29–32:** `root` style: `flex: 1` fills available space; `backgroundColor: pageBg` applies the computed page background. This is the outermost container.
  - **L34:** Comment: "Navigation Bar (Apple HIG borderless on iOS; clean bordered bar on Android)" — documents the dual-platform header strategy.
  - **L35–39:** `headerWrap` style: `backgroundColor: pageBg` matches the page canvas. `borderBottomWidth: isIos ? 0 : StyleSheet.hairlineWidth` — removes the bottom border entirely on iOS (borderless glass look per Apple HIG) while retaining a hairline border on Android. `borderBottomColor` uses conditional opacity-adjusted colors for each theme.
  - **L40–46:** `headerRow` style: `height: isIos ? 44 : 52` — iOS gets a compact 44px height (Apple HIG standard for large titles), Android gets 52px (Material toolbar height). Flexbox row layout with `alignItems: 'center'` and `justifyContent: 'space-between'` for the three-slot header pattern (back button | title | share button). `paddingHorizontal` differs per platform: 14px on iOS, 10px on Android.
  - **L47–51:** `headerSideSlot` style: Fixed `width: 44` ensures symmetrical layout with the right slot. `alignItems: 'flex-start'` and `justifyContent: 'center'` position the left-side button.
  - **L52–56:** `headerRightSlot` style: Mirrors `headerSideSlot` but with `alignItems: 'flex-end'` for right-alignment of the share button.
  - **L57–63:** `iosGlassOrb` style: 36×36px circle (`borderRadius: 18`) for iOS glass orb buttons. Centered content via flexbox alignment. This is the visual container for the `IosGlassSurface` backdrop effect.
  - **L64–70:** `androidHeaderBtn` style: 42×42px circle (`borderRadius: 21`) for Android button containers. Slightly larger than iOS orbs for Material Design touch targets.
  - **L71–77:** `androidBackBtn` style: 42×42px with `alignItems: 'flex-start'` (left-aligned content) and `padding: 4` for the Android back button, creating a Material-style back icon alignment.
  - **L78–87:** `headerTitle` style: `flex: 1` allows the title to fill remaining space between side slots. `textAlign: 'center'` centers the title text. Font size/weight differ by platform: iOS uses `FONT_SIZE.titleSm`/`semibold` (matching Apple's title2 weight), Android uses `FONT_SIZE.xl`/`medium` (Material headline style). `letterSpacing` is only applied on iOS via `LETTER_SPACING.title`. The spread `...TEXT_METRICS` applies shared typographic rendering properties (likely `includeFontPadding`, `textAlignVertical`, etc.).
  - **L89:** Comment: "Scroll Body" — section divider.
  - **L90–93:** `scrollView` style: `flex: 1` fills remaining vertical space below the header. `backgroundColor: pageBg` ensures seamless background continuity.
  - **L95:** Comment: "Editorial Instrument Masthead (directly on canvas, zero nested boxes)" — documents the flat, non-carded masthead design philosophy.
  - **L96–100:** `masthead` style: `paddingHorizontal: 16` for consistent left/right margins. `paddingTop` differs by platform: 4px on iOS (tighter because iOS nav bar is shorter), 8px on Android. `paddingBottom: 14` provides space below the masthead content.
  - **L101–109:** `symbolText` style: The hero-level symbol ticker display. `flexShrink: 1` prevents long symbols from overflowing. `fontSize: FONT_SIZE.hero` uses the largest typographic scale. `lineHeight: 29` is a fixed value tuned for the hero font size. `fontWeight: FONT_WEIGHT.bold` and `letterSpacing: -0.6` create a tight, high-impact display typeface appearance. `...TEXT_METRICS` applied.
  - **L110–118:** `instrumentName` style: Secondary instrument name below the symbol. `marginTop: 3` provides tight vertical spacing. Uses `T.textSub` (secondary text color), `FONT_SIZE.md`, `FONT_WEIGHT.regular`, and `LETTER_SPACING.subtle` for a clean, understated appearance. `...TEXT_METRICS` applied.
  - **L119–125:** `metaFooterRow` style: Horizontal row for descriptor text and official link pill. `marginTop: 5`, `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'space-between'`, `gap: 10`. This row sits below the instrument name.
  - **L126–134:** `descriptorText` style: `flex: 1` with `minWidth: 0` allows text truncation. Uses `T.textMuted` color, `FONT_SIZE.sm`, `FONT_WEIGHT.regular`. `...TEXT_METRICS` applied.
  - **L135–146:** `officialLinkPill` style: A pill-shaped button for the "Official Info" link. Uses `flexDirection: 'row'` with `gap: 4` for icon+text layout. Compact padding (`9` horizontal, `4` vertical). `borderRadius: 999` creates a fully rounded pill shape. Background uses `panelBg` (card surface), border uses `cardBorder` with `borderWidth: 1`. `flexShrink: 0` prevents the pill from compressing.
  - **L147–153:** `officialLinkText` style: `color` is conditionally `'#60A5FA'` (Tailwind blue-400 equivalent) in dark mode, or `T.trading.buy.primary` in light mode (a theme-appropriate blue). `FONT_SIZE.xs` with `FONT_WEIGHT.semibold` for a compact, legible link label. `...TEXT_METRICS` applied.
  - **L155:** Comment: "Specification Surface Container" — section divider.
  - **L156–158:** `specWrap` style: `marginHorizontal: 14` — the specification surface gets standard 14px horizontal margins matching the header.
  - **L160:** Comment: "Institutional Footnote" — section divider.
  - **L161–167:** `footnoteWrap` style: `marginHorizontal: 18` (slightly more inset than content), `marginTop: 18` for spacing above. `paddingTop: 12` with `borderTopWidth: StyleSheet.hairlineWidth` and `borderTopColor: hairline` creates a subtle separator above the footnote.
  - **L168–175:** `footnoteText` style: `T.textMuted` color for de-emphasis, `FONT_SIZE.xs` for small text, `FONT_WEIGHT.regular`, `textAlign: 'center'` for centered footnote placement. `...TEXT_METRICS` applied.
  - **L176–178:** Closes the `StyleSheet.create` call and function. Empty trailing line.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** 
  - Factory pattern (L21) enables dynamic theme resolution without module-level side effects.
  - Excellent use of shared typography tokens (L13–19) ensures cross-screen consistency.
  - Platform-specific header heights (L41) and button sizes (L57–77) follow Apple HIG and Material Design guidelines precisely.
  - Color constants extracted to local variables (L23–26) avoid duplication and improve readability.
  - Hairline border uses `StyleSheet.hairlineWidth` (L37, L165) for sub-pixel rendering correctness.
  - Comment sections (L34, L89, L95, L155, L160) clearly delineate logical style groups.
- **Issues, Bugs & Risks:** 
  - L23: Hardcoded `#121212` for dark mode page background could drift from a centralized dark theme token. If the theme system changes, this must be manually updated.
  - L148: Hardcoded `'#60A5FA'` for dark mode link color is a Tailwind-specific value. If the design system evolves, this magic string will need tracking. Consider adding it to the theme token system.
  - L105: `lineHeight: 29` is a magic number with no corresponding token in the imported `LINE_HEIGHT` set. This should ideally be a named constant for maintainability.
- **Recommended Changes & Improvements:**
  1. Add the dark-mode page background (`#121212`) and link color (`#60A5FA`) to the `ThemeColors` interface or a shared dark-mode constant map to prevent drift.
  2. Replace the magic `lineHeight: 29` on L105 with a named constant in the typography module (e.g., `LINE_HEIGHT.hero`).
  3. Consider whether `paddingBottom: 14` on the masthead (L99) should also vary by platform alongside `paddingTop`.

---

## `src/features/quotes/SymbolPropertiesScreen/SymbolPropertiesScreen.tsx` (Lines 1–442 of 442)

- **Purpose:** This is the main route-level screen component for `/quotes/properties`. It displays the contract specification details for a financial instrument (symbol). The screen features a deferred-mount architecture where a lightweight shell renders until the screen is focused, then the full interactive content loads. It includes platform-specific navigation bars (iOS glass orbs / Android Material buttons), an editorial instrument masthead, a full institutional contract specification surface with section-based navigation, a share button, and an "Official Info" external link.
- **Why We Use It:** This screen is a critical part of the quotes feature set, providing users with detailed contract specifications (lot sizes, margin requirements, trading sessions, commissions, etc.) for any traded instrument. It's accessed via the route `/quotes/properties?symbol=XXX`. The deferred-mount pattern (L83–89) optimizes initial app load by rendering a placeholder shell until the screen is actually focused, reducing startup overhead. The component demonstrates sophisticated React patterns: `useSyncExternalStore` for external state management, `useDeferredRouteContentReady` for lazy content mounting, and ref-based scroll position tracking for section synchronization.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File header comment. Documents the file path, purpose ("Dedicated Properties screen"), route (`/quotes/properties?symbol=XXX`), and content structure: native headers, editorial masthead, full institutional SymbolSpecificationSurface with 2x2 KPI grid, quick-jump pills, grouped sections (Contract, Execution, Volume, Overnight Swaps, Commissions, Margin & Collateral, Trading Sessions).
  - **L20:** `import Ionicons from '@expo/vector-icons/Ionicons';` — Icon library for back arrows, share icons, and link indicators.
  - **L21:** `import { useIsFocused } from '@react-navigation/native';` — React Navigation hook to detect when this screen is the active/focused screen. Critical for the deferred-mount pattern.
  - **L22:** `import { router, useLocalSearchParams } from 'expo-router';` — Expo Router imports for programmatic navigation (`router`) and reading URL query parameters (`useLocalSearchParams`).
  - **L23:** `import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';` — React hooks: `useCallback` for stable callback references, `useEffect` for lifecycle side effects, `useMemo` for computed value caching, `useRef` for mutable refs, `useState` for local state, `useSyncExternalStore` for subscribing to the external `quoteInfoLaunchController` store.
  - **L24–33:** React Native component imports: `Linking` (external URL opening), `Platform` (OS detection), `ScrollView` (scrollable container), `Share` (native sharing), `Text`, `View`, `NativeScrollEvent`, `NativeSyntheticEvent` (scroll event types).
  - **L34:** `import { useSafeAreaInsets } from 'react-native-safe-area-context';` — Safe area handling for notch/status bar awareness.
  - **L36:** `import { normalizeSymbol } from '../../../domain/symbols';` — Domain utility to normalize symbol strings (e.g., removing suffixes, standardizing format).
  - **L37:** `import { useTranslation } from '../../../i18n/useTranslation';` — Internationalization hook for multi-language support.
  - **L38:** `import { useInstrumentMeta } from '../../../query/instruments';` — Data-fetching hook for remote instrument metadata (name, category, sector).
  - **L39:** `import { useIsDarkTheme } from '../../../state/themeMode';` — Dark mode state detection.
  - **L40:** `import { useDeferredRouteContentReady } from '../../../ui/components/DeferredRouteMount';` — Custom hook that coordinates deferred mounting of heavy route content, likely using `requestAnimationFrame` or `InteractionManager` to delay rendering until idle.
  - **L41:** `import { FastPressable as Pressable } from '../../../ui/components/FastPressable';` — Performance-optimized pressable component replacing standard `Pressable`. Likely uses native touch feedback for reduced latency.
  - **L42:** `import { IosGlassSurface } from '../../../ui/components/IosGlassSurface';` — iOS-specific glass morphism backdrop effect component.
  - **L43:** `import { useTheme } from '../../../ui/theme/useTheme';` — Theme colors hook providing the `T` design token object.
  - **L44:** `import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';` — Utility hook that manages scroll event pause/resume state, likely for coordinating scroll animations with other UI elements.
  - **L45:** `import { safeRouterBack, scheduleBackNavigationAfterVisualFrame } from '../../../utils/navigation';` — Navigation utilities: `safeRouterBack` wraps `router.back()` with safety checks; `scheduleBackNavigationAfterVisualFrame` defers navigation to the next visual frame for smoother transitions.
  - **L46:** `import { resolveSymbolDescription } from '../../../utils/symbolDescription';` — Utility to resolve human-readable instrument descriptions from symbol strings.
  - **L47:** `import { SymbolSpecificationSurface } from '../../specification/SymbolSpecificationModal';` — The reusable specification display surface component imported from the specification feature.
  - **L48:** `import { buildSymbolSpecificationSnapshot } from '../../specification/symbolSpecificationModel';` — Model builder that constructs a snapshot of specification data from instrument/fallback instrument data.
  - **L49–53:** Imports from `symbolSpecificationPresentation`: `formatSpecificationShareText` (formats spec data for sharing), `safeSpecificationWebUrl` (validates/sanitizes URLs), `SpecificationSectionId` (type for section identifiers).
  - **L54:** `import { useSymbolSpecification } from '../../specification/useSymbolSpecification';` — Hook that fetches and manages the full specification data for a symbol.
  - **L55:** `import { QuoteInfoLaunchShell } from '../QuoteInfoLaunchShell';` — Lightweight placeholder shell rendered while the main content is deferred.
  - **L56–62:** Imports from `quoteInfoLaunchController`: `beginQuoteInfoBackCover` (creates a cover overlay during back navigation), `completeQuoteInfoLaunch` (signals launch completion), `markQuoteInfoLaunchCovered` (marks the launch area as covered), `quoteInfoLaunchController` (the external store instance), `scheduleQuoteInfoBackCoverRemoval` (removes back cover after navigation completes).
  - **L63:** `import { getMeta } from '../SymbolDetailsScreen/instrumentMeta';` — Local metadata lookup for symbols, providing fallback names/categories/sectors.
  - **L64:** `import { makeSymbolPropertiesStyles } from './styles';` — The style factory analyzed above.
  - **L66:** `const PROPERTIES_IOS_NATIVE_HEADER = Platform.OS === 'ios';` — Module-level constant for iOS detection, used repeatedly in JSX to conditionally render iOS-specific glass orb buttons vs. Android Material buttons.
  - **L68–71:** JSDoc comment: Documents the `SymbolPropertiesScreen` function as the route screen for `/quotes/properties`, explaining it paints a lightweight launch shell until focused, then mounts the full interactive body.
  - **L72:** `export function SymbolPropertiesScreen() {` — The outer route-level component. This is a stateful orchestrator that manages the deferred-mount lifecycle.
  - **L73:** `const isScreenFocused = useIsFocused();` — Tracks whether this screen is currently the active/focused screen in the navigation stack.
  - **L74–78:** `const launchSnapshot = useSyncExternalStore(quoteInfoLaunchController.subscribe, quoteInfoLaunchController.getSnapshot, quoteInfoLaunchController.getSnapshot);` — Subscribes to an external store (`quoteInfoLaunchController`) using React 18's `useSyncExternalStore`. The third argument (server snapshot) is the same as the client snapshot, indicating no SSR support (expected for a React Native app). This provides the current state of the quote info launch overlay system.
  - **L80–81:** `const launchCovers = launchSnapshot.visible && launchSnapshot.destination === 'properties';` — Boolean flag indicating whether the launch controller's overlay is currently covering the 'properties' destination. This is used to determine when the body can mount.
  - **L83:** `const deferredReady = useDeferredRouteContentReady(0, isScreenFocused);` — Deferred content readiness hook with 0ms delay. The `isScreenFocused` parameter likely gates mounting until the screen is focused.
  - **L84:** `const bodyMountedRef = useRef(false);` — A mutable ref that tracks whether the body content has been mounted. Using a ref (instead of state) avoids triggering re-renders when the body mount status changes.
  - **L85–87:** `if (isScreenFocused && (deferredReady || launchCovers)) { bodyMountedRef.current = true; }` — Conditional mounting logic: the body is marked as mounted only when the screen is focused AND either the deferred content is ready OR the launch controller covers this destination. This is a one-way latch — once set to `true`, it never resets (the `if` guard only adds `true`, never assigns `false`).
  - **L89:** `const contentReady = bodyMountedRef.current;` — Reads the ref value for use in the render path. Note: since this is a ref, changes to `bodyMountedRef.current` won't trigger a re-render on their own — a re-render must be triggered by another state change (like `isScreenFocused`).
  - **L91:** `const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();` — Extracts the `symbol` parameter from the route URL, defaulting to `'EURUSD'` if not provided. The type assertion `<{ symbol?: string }>` tells Expo Router the shape of the query params.
  - **L92:** `const symbol = useMemo(() => normalizeSymbol(routeSymbol), [routeSymbol]);` — Normalizes the raw route symbol through the domain normalization function. Cached by `routeSymbol` dependency.
  - **L94:** `const wasFocusedRef = useRef(false);` — Tracks whether the screen has been focused at least once. Used to distinguish initial mount from subsequent focus/unfocus cycles.
  - **L95:** `const backNavigationStartedRef = useRef(false);` — Tracks whether a back navigation has been initiated. Prevents duplicate back navigation calls.
  - **L97–113:** `useEffect(() => { ... }, [contentReady, isScreenFocused]);` — Lifecycle effect managing the quote info launch controller state. When focused (L98–104): sets `wasFocusedRef = true`, resets `backNavigationStartedRef = false`, and marks the launch as covered if content is ready. When unfocused (L106–112): if previously focused, resets `wasFocusedRef` and completes the quote info launch if no back navigation was started. This coordinates the overlay system to prevent stale overlays.
  - **L115–131:** `const handleBack = useCallback(() => { ... }, [symbol]);` — Back navigation handler. Lines 116–118: Early return if back navigation already started (prevents double-tap issues). L120: Sets `backNavigationStartedRef = true`. L121–123: On iOS or Android, uses `safeRouterBack` to navigate to `/(tabs)/quotes` directly. L125: On other platforms (likely web), begins a back cover overlay via `beginQuoteInfoBackCover`. L127–130: Schedules navigation after the next visual frame, then schedules cover removal. This dual-path approach handles platform-specific navigation timing requirements.
  - **L133–143:** Conditional render of `QuoteInfoLaunchShell`: When `!contentReady`, renders a lightweight placeholder shell with the back button, destination label, and symbol. The `backLatencyLabel` prop (`"quoteInfo.properties.initial.back"`) is a localization key for the back button label.
  - **L145:** `return <SymbolPropertiesInteractiveContent onBack={handleBack} />;` — When content is ready, renders the full interactive content component.
  - **L148–152:** `export type SymbolPropertiesInteractiveContentProps = Readonly<{ onBack: () => void; symbol?: string; active?: boolean; }>;` — Type definition for the interactive content component's props. `Readonly` wrapper prevents prop mutation. `symbol` is optional (allows override for testing). `active` is optional (allows override for non-focus-driven activation).
  - **L154–158:** `export function SymbolPropertiesInteractiveContent({ onBack, symbol: symbolOverride, active: activeOverride, }: SymbolPropertiesInteractiveContentProps) {` — The inner interactive content component. Destructures props with renaming: `symbolOverride` and `activeOverride` to avoid naming collisions with local variables.
  - **L159:** `const { t } = useTranslation();` — Translation function for i18n.
  - **L160:** `const { symbol: routeSymbol = 'EURUSD' } = useLocalSearchParams<{ symbol?: string }>();` — Re-reads the route symbol parameter (also available in the parent, but this component can be used independently).
  - **L161–164:** `const symbol = useMemo(() => normalizeSymbol(symbolOverride || routeSymbol), [routeSymbol, symbolOverride]);` — Symbol resolution with override support: uses `symbolOverride` if provided, otherwise falls back to `routeSymbol`. Normalized through domain function.
  - **L166:** `const isScreenFocused = useIsFocused();` — Focus state for the interactive content.
  - **L167:** `const active = activeOverride ?? isScreenFocused;` — Uses the override if provided, otherwise falls back to focus state. This allows external contexts to control the active state.
  - **L168:** `const T = useTheme();` — Theme colors object.
  - **L169:** `const isDark = useIsDarkTheme();` — Dark mode boolean.
  - **L170:** `const insets = useSafeAreaInsets();` — Safe area insets for notch/status bar handling.
  - **L171:** `const iosScrollPauseHandlers = useIosScrollPauseHandlers();` — Scroll pause handler callbacks for iOS scroll coordination.
  - **L172:** `const styles = useMemo(() => makeSymbolPropertiesStyles(T, isDark), [T, isDark]);` — Memoized style creation. Only recomputes when theme or dark mode changes, avoiding expensive `StyleSheet.create` calls on every render.
  - **L174:** `const scrollViewRef = useRef<ScrollView>(null);` — Ref to the ScrollView for programmatic scrolling (used by section jump-to functionality).
  - **L175:** `const specWrapOffsetYRef = useRef(0);` — Ref storing the Y offset of the specification wrapper, used to calculate relative section positions.
  - **L176:** `const sectionOffsetsRef = useRef<Readonly<Partial<Record<SpecificationSectionId, number>>>>({});` — Ref storing Y offsets for each specification section. `Readonly<Partial<Record<...>>>` allows missing sections and prevents mutation of the type-level contract.
  - **L177:** `const [activeSectionId, setActiveSectionId] = useState<SpecificationSectionId>('contract');` — React state for the currently active section, defaulting to `'contract'`. Used for highlighting the active section pill.
  - **L179:** `const { data: remoteMeta } = useInstrumentMeta(symbol, active);` — Fetches remote instrument metadata when the symbol changes or the component becomes active. The `active` parameter gates the fetch to avoid unnecessary network calls when the screen is not visible.
  - **L180:** `const spec = useSymbolSpecification(symbol, active, remoteMeta);` — Fetches the full specification data, combining the symbol, active state, and remote metadata.
  - **L182–185:** `const snapshot = useMemo(() => buildSymbolSpecificationSnapshot(spec.instrument, spec.fallbackInstrument), [spec.fallbackInstrument, spec.instrument]);` — Builds a normalized snapshot from the specification data. Memoized to avoid reconstruction on every render when dependencies haven't changed.
  - **L187:** `const localMeta = useMemo(() => getMeta(symbol), [symbol]);` — Local metadata lookup for fallback values.
  - **L188:** `const displaySymbol = symbol.replace(/m$/i, '').replace(/\//g, '');` — Constructs the display symbol by removing trailing 'm' suffix (micro lot indicator) and forward slashes. This creates a cleaner display format (e.g., "EURUSDm" → "EURUSD").
  - **L189–191:** `const instrumentName = resolveSymbolDescription(symbol, snapshot.description ?? remoteMeta?.name) || localMeta.name;` — Resolves the instrument display name with a priority chain: snapshot description → remote metadata name → local metadata name. The `||` operator provides the final fallback.
  - **L192:** `const category = snapshot.category ?? remoteMeta?.category ?? localMeta.category;` — Three-level fallback chain for category: snapshot → remote → local.
  - **L193:** `const sector = snapshot.sector ?? remoteMeta?.sector ?? localMeta.sector;` — Three-level fallback chain for sector.
  - **L194:** `const exchange = snapshot.exchange;` — Exchange from snapshot only (no fallback).
  - **L195–198:** `const descriptor = [category, sector, exchange].filter((part): part is string => Boolean(part && part.trim())).map((part) => t(part)).join(' · ');` — Constructs a descriptor string by joining category, sector, and exchange with middle dots. Uses a type-guard filter (`part is string`) to exclude null/undefined/empty values, then translates each part and joins with `' · '` separator.
  - **L200–203:** `const officialPageUrl = useMemo(() => safeSpecificationWebUrl(snapshot.pageUrl), [snapshot.pageUrl]);` — Sanitizes and validates the specification web URL. Memoized to avoid repeated validation.
  - **L205–210:** `const handleSectionOffsetsChange = useCallback((offsets) => { sectionOffsetsRef.current = offsets; }, []);` — Callback for receiving section offset data from `SymbolSpecificationSurface`. Stores offsets in a ref to avoid triggering re-renders. Empty dependency array means the callback reference is stable.
  - **L212:** Comment: "Sync active section pill strictly when scroll settles (zero per-frame scroll overhead)." — Documents the design decision to only update the active section on scroll end, not during scrolling.
  - **L213–229:** `const syncActiveSectionFromScroll = useCallback((scrollY: number) => { ... }, []);` — Section synchronization algorithm. L214: Extracts section offset entries. L215: Early return if no sections registered. L217: Sorts entries by Y position (ascending). L218: Calculates relative scroll position by subtracting the spec wrapper offset and adding 36px (offset for sticky header/pill area). L219–226: Iterates through sorted entries, updating `current` to the last section whose Y is ≤ the relative scroll position. L228: Uses functional state update to only trigger re-render if the active section actually changed (`prev === current ? prev : current`).
  - **L231–237:** `const handleScrollEndDrag = useCallback((event) => { ... }, [iosScrollPauseHandlers, syncActiveSectionFromScroll]);` — Handles scroll end drag events: delegates to iOS scroll pause handler, then syncs the active section from the current scroll offset.
  - **L239–245:** `const handleMomentumScrollEnd = useCallback((event) => { ... }, [iosScrollPauseHandlers, syncActiveSectionFromScroll]);` — Handles momentum scroll end events (iOS scroll deceleration completion): delegates to scroll pause handler, then syncs active section.
  - **L247–257:** `const handleJumpToOffset = useCallback((relativeY: number) => { ... }, []);` — Jump-to-section handler. L248: Extracts section entries. L249: Finds the section matching the given relative Y offset. L250–252: If found, sets the active section ID. L253–256: Scrolls the ScrollView to the target position with animation, calculating absolute Y as `specWrapOffsetYRef.current + relativeY - 8`. The `-8` provides a small visual offset above the section start.
  - **L259–270:** `const handleShareSpecification = useCallback(() => { ... }, [descriptor, displaySymbol, instrumentName, snapshot, t]);` — Share handler. L260–265: Formats the specification data into a shareable text message. L266–269: Uses React Native's `Share.share` API with a title combining the display symbol and translated "Properties" label. The `void` operator on L266 discards the Promise return, and `.catch(() => undefined)` silently swallows any sharing errors (e.g., user cancellation).
  - **L272–441:** JSX return block rendering the full screen.
  - **L273:** `<View style={styles.root}>` — Root container with flex layout and page background.
  - **L274–345:** Navigation header section. L275–284: `headerWrap` View with dynamic padding from safe area insets (`insets.top`, `insets.left`, `insets.right`). L285–314: Left side slot with back button. L287–313: `Pressable` with `onBack` handler, `activateOnPressIn` for immediate touch feedback, `latencyLabel` for performance tracking, `latencyBudgetMs={50}` (50ms latency target), `unstable_pressDelay={0}` (zero delay for responsiveness), `hitSlop={15}` for extended touch area. Conditionally renders `IosGlassSurface` (L299–306) on iOS with `solidColor={T.glass1}` and `solidBorderColor={T.border}`. Ionicons chevron-back on iOS (L308, size 21, marginLeft -1) or arrow-back on Android (L308, size 24). L316–318: Header title with `numberOfLines={1}` truncation. L320–343: Right side slot with share button, same platform-conditional glass orb pattern.
  - **L347–438:** Scrollable content area. L348–363: `ScrollView` with `keyboardShouldPersistTaps="always"` (taps work during keyboard interaction), `canCancelContentTouches={Platform.OS === 'ios'}` (iOS-specific touch behavior), scroll event handlers for pause coordination and section syncing. `contentContainerStyle` applies dynamic padding: `paddingBottom: Math.max(44, insets.bottom + 24)` ensures adequate bottom spacing, `paddingTop` varies by platform (0 on iOS, 4 on Android), horizontal padding from safe area insets.
  - **L365–408:** Editorial masthead section. L366–408: Masthead View with instrument symbol (`symbolText`, L367–374: `numberOfLines={1}`, `adjustsFontSizeToFit`, `minimumFontScale={0.8}`), instrument name (L376–378), and conditional metadata footer row. L380–407: Conditional rendering of descriptor text and official info link pill. L391–404: `Pressable` for opening external URLs with `hitSlop={8}`, `accessibilityRole="link"`, and `accessibilityLabel={t('Official Info')}`. The `onPress` handler uses `void Linking.openURL(officialPageUrl)` to fire-and-forget the URL opening.
  - **L410–430:** Specification surface section. L411–415: `View` wrapper with `onLayout` callback that captures the Y offset into `specWrapOffsetYRef.current` for section offset calculations. L417–429: `SymbolSpecificationSurface` component with props: `symbol`, `instrument`, `fallbackInstrument`, `requestStatus`, `scrollable={false}` (scrolling handled by parent ScrollView), `showIdentityBanner={false}`, `showQuickNav` (enables section pills), `activeSectionId`, `onSectionOffsetsChange`, `onJumpToOffset`, and `onRetry={spec.retry}` for error recovery.
  - **L432–437:** Footnote section. L433–437: Footnote View with translated disclaimer text: "Contract terms are provided by your broker server and may vary by account type."
  - **L438–441:** Closing tags for ScrollView, root View, and function.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - Route: `/quotes/properties?symbol=XXX` — reads `symbol` query parameter.
  - External URL opening via `Linking.openURL(officialPageUrl)` — `officialPageUrl` is derived from `snapshot.pageUrl` and sanitized by `safeSpecificationWebUrl`.
  - Native share via `Share.share({ title, message })` — uses React Native's native sharing API.
  - No direct REST/WebSocket calls in this file; data fetching is delegated to `useInstrumentMeta` and `useSymbolSpecification` hooks.
- **Strengths:** 
  - Excellent deferred-mount pattern (L83–89) using `useSyncExternalStore` and `useDeferredRouteContentReady` for optimized initial render performance.
  - Sophisticated launch controller integration (L74–113) with proper lifecycle management preventing stale overlays.
  - Back navigation guard (L116–118, L120) prevents double-tap race conditions.
  - Platform-specific button rendering (L294, L298–312, L324, L328–341) with iOS glass orbs and Android Material buttons.
  - Efficient scroll-based section tracking (L213–229) that only updates on scroll end, avoiding per-frame re-renders.
  - Good accessibility: `accessibilityRole`, `accessibilityLabel` on all interactive elements (L295–296, L325–326, L395–396).
  - Memoization throughout (L92, L161–164, L172, L182–185, L187, L200–203) prevents unnecessary recomputation.
  - Proper error handling on share (L269: `.catch(() => undefined)`).
  - Uses `FastPressable` with `activateOnPressIn` and `latencyBudgetMs` for performance tracking (L289–292).
- **Issues, Bugs & Risks:** 
  - L89: `const contentReady = bodyMountedRef.current;` — Since this reads from a ref, the value is captured at render time but won't trigger a re-render when the ref changes. If `bodyMountedRef.current` changes from `false` to `true` without a concurrent state update, the component won't re-render to show the interactive content. This relies on `isScreenFocused` or `deferredReady` changing to trigger a re-render after the ref is set on L86.
  - L91: Default symbol `'EURUSD'` — If the route is accessed without a `symbol` parameter, the screen silently defaults to EURUSD. This could mask navigation bugs where the wrong route is used.
  - L121–123: The platform check `Platform.OS === 'ios' || Platform.OS === 'android'` excludes web platform from the direct `safeRouterBack` path, using the cover-based approach instead. This assumes web is the only non-iOS/Android platform, which may not account for future platforms.
  - L188: `symbol.replace(/m$/i, '').replace(/\//g, '')` — The regex `/m$/i` removes a trailing 'm' regardless of case. This could incorrectly strip a legitimate trailing 'm' from symbols like "XRM" (if such a symbol exists). The intent is to remove micro-lot suffixes, but the pattern is overly broad.
  - L218: `const relativeScrollY = scrollY - specWrapOffsetYRef.current + 36;` — The magic number `36` represents an offset for the sticky section pill area. If the pill height changes, this value must be manually updated, creating a fragile coupling.
  - L266: `void Share.share({...})` — The `void` operator discards the Promise, but if `Share.share` throws synchronously (unlikely but possible in edge cases), the error would be unhandled. The `.catch()` only handles rejected promises.
  - L392: `void Linking.openURL(officialPageUrl)` — No error handling for invalid URLs or platforms where `Linking.openURL` is not supported. If `officialPageUrl` is malformed, this could cause an unhandled promise rejection.
- **Recommended Changes & Improvements:**
  1. **L89 ref-read pattern:** Add a comment explaining the render-timing dependency, or consider using a state variable instead of a ref for `bodyMounted` to guarantee re-render on change. Alternatively, ensure `deferredReady` or `isScreenFocused` always transitions after the ref is set.
  2. **L188 symbol display:** Make the micro-lot suffix removal more specific, e.g., only strip 'm' when preceded by a digit: `symbol.replace(/\dm$/i, '')`.
  3. **L218 magic number 36:** Extract as a named constant (e.g., `const SECTION_PILL_OFFSET = 36;`) with a comment explaining its relationship to the sticky pill height.
  4. **L392 URL opening:** Add error handling: `Linking.openURL(officialPageUrl).catch((err) => console.warn('Failed to open URL:', err));`
  5. **L121–123 platform exclusion:** Consider using a positive check for known platforms (`Platform.OS === 'ios' || Platform.OS === 'android'`) and adding a comment explaining the web-specific code path rationale.
  6. **General:** The component is well-structured but quite large (288 lines for the interactive content). Consider extracting the header navigation bar (L274–345) into a separate component for better readability and reusability.


---
<!-- chunk:m12-c031 in=3789 out=4323 verified=true -->

## `src/features/quotes/useExecutableQuote.ts` (Lines 1–198 of 198)

- **Purpose:** This file implements a shared "can I trade at this price right now?" gate for a single financial instrument symbol. It is consumed by every trading action control in the mobile app — Close Position, Close By, Modify Position (Stop Loss / Take Profit), Pending Order creation, and chart Buy/Sell buttons. The gate is intentionally designed to "fail closed": when the price is missing, stale, from a non-live transport, or when the data feed is unhealthy, the returned `availability` indicates the action is not allowed, and the consuming button renders as disabled. Two main exports are provided: `toExecutableQuoteInput` (a pure normalizer function) and `useExecutableQuote` (a React hook that orchestrates live subscription, health monitoring, a 1-second freshness clock, and tap-time re-evaluation).

- **Why We Use It:** Without this shared gate, each individual trading control would need to independently implement freshness checks, feed-health guards, and transport-origin validation — leading to divergence, stale-price bugs, and security gaps. Centralizing the check ensures every button enforces the same rules. The "fail closed" philosophy is a safety-critical pattern in financial software: rather than optimistically allowing trades and rejecting on the backend, the UI proactively disables trading controls when the local state is uncertain. The hook pattern (as opposed to a plain function) allows React to re-render the button's disabled state automatically whenever the underlying quote or feed health changes, without manual polling in each consumer.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–22:** File-level documentation block. Explains the purpose of the file: a shared trade-ability gate. Describes all consumers (Close Position, Close By, Modify Position with SL/TP, Pending Order, chart Buy/Sell). Clarifies the "fails closed" principle. Lists the two main exports (`toExecutableQuoteInput`, `useExecutableQuote`). Defines domain vocabulary: bid = sell price, ask = buy price, tick = one price update. States dependencies: `useLiveQuotes.ts`, feed health runtime, and `market/quoteIntegrity`. This is thorough and serves as an onboarding reference for new developers.

  - **L24–25:** Imports from React: `useCallback`, `useEffect`, `useMemo`, `useState`, and `useSyncExternalStore`. These are all standard React hooks. `useSyncExternalStore` is a React 18 hook for subscribing to an external store — used here to consume the feed health state without `useState`/`useEffect` ceremony.

  - **L27–30:** Imports `getFeedHealthRenderSnapshot` and `subscribeFeedHealth` from the feed health runtime module. These provide the uSES-compatible subscribe and snapshot functions for the external feed health store. The render snapshot is used (not the always-fresh state) to maintain stable object identity between React notifications.

  - **L31–35:** Imports `resolveSessionQuoteActionAvailability`, `ExecutableQuoteInput`, and `QuoteActionAvailability` from `../../market/quoteIntegrity`. These are the core trade-check logic and its type contracts. `resolveSessionQuoteActionAvailability` is the pure function that evaluates whether a given quote, at a given point in time, is safe to trade against.

  - **L36–40:** Imports `getCurrentLiveQuoteSnapshot`, `useLiveQuoteSnapshot`, and `useLiveQuoteSubscription` from `./useLiveQuotes`. These provide the live quote store: subscription management (start/stop WS subscription for a symbol), snapshot reading (render-friendly hook), and imperative reading (for tap-time freshness checks).

  - **L41:** Imports `isAndroidKeyboardGlidePaused` — a platform-specific guard that prevents state updates while the Android keyboard's "glide" (gesture-based continuous input) animation is in progress, avoiding unnecessary re-renders or state thrashing.

  - **L42:** Imports `useAppForeground` — a hook that reports whether the app is in the foreground. Used to gate the 1-second clock so it doesn't waste battery/CPU when the app is backgrounded.

  - **L43:** Imports the `LiveQuoteSnapshot` type — the TypeScript shape of a live quote snapshot from the price store.

  - **L45–49:** `toPositivePrice` — a defensive utility. Accepts `unknown`, coerces to number via `Number()`, then checks: (1) `Number.isFinite` (rejects NaN, Infinity), and (2) `parsed > 0` (rejects zero, negative values, which are nonsensical prices). Returns `undefined` on failure. This is a pure function with no side effects.

  - **L51–56:** JSDoc comment for `toExecutableQuoteInput`. Explains it normalizes a live snapshot into the execution gate's expected shape, and that all trade buttons (Close, SL/TP modify, bulk close) share this normalization to ensure consistent bid/ask + receipt-time treatment.

  - **L57–59:** Function signature of `toExecutableQuoteInput`. Takes a `LiveQuoteSnapshot | null | undefined`, returns `ExecutableQuoteInput | null`. The union with `null | undefined` in the input type accommodates the case where the live quote store hasn't received any data yet.

  - **L60–61:** Null guard: if `quote` is falsy (`null` or `undefined`), returns `null` immediately. This is the first fail-closed check — no snapshot means no trade.

  - **L63–65:** Extracts `bid` and `ask` via `toPositivePrice`. This applies the same defensive validation described above to both price fields.

  - **L67–74:** If either `bid` or `ask` is `undefined` (invalid/non-positive), the function returns a spread copy of the original quote with only `transport` explicitly passed through. The comment explains that the downstream `resolveSessionQuoteActionAvailability` will reject this input because it still has invalid price fields. This is a deliberate pass-through — the function doesn't try to fix bad data; it lets the integrity check reject it.

  - **L76–89:** Happy path: both prices are valid. Constructs the return object:
    - Spreads original quote properties.
    - Overwrites `bid` and `ask` with the validated positive numbers.
    - Sets `lastReceivedAt` to `quote.lastReceivedAt ?? quote.lastTickAt` — prefers the client receipt time, falls back to the server tick time. This dual-fallback ensures the freshness check always has a timestamp to evaluate.
    - Sets `feedTickAt` from the snapshot.
    - **L85–88:** Transport normalization: if the original transport is `'rest_snapshot'`, it stays `'rest_snapshot'` (REST snapshots are permanently marked and can never be promoted to live). If the transport is something else, it defaults to `'websocket'` (anything without an explicit mark came through the live subscription path). The comment explicitly calls out the security invariant: REST data can never masquerade as a live tick.

  - **L92–100:** Comment block for `useExecutableQuote`. Documents the parameters (`symbol`, `active`, `renderIntervalMs`) and return values (`quote`, `availability`, `getCurrentAvailability`, `getCurrentExecutableQuoteState`). Explains that the hook re-checks on a 1-second clock and whenever feed health changes, not just on tick arrival.

  - **L101–106:** JSDoc for the hook. Emphasizes the "fail-closed" design: the health subscription and 1-second clock disable controls when status/freshness changes even without a new tick arriving. This is critical for cases where the WS connection drops silently.

  - **L107–111:** Function signature: `useExecutableQuote(symbol: string, active = true, renderIntervalMs = 0)`. `symbol` is the financial instrument identifier (e.g., EURUSD). `active` defaults to `true` — when `false`, the feed subscription and clock are paused. `renderIntervalMs` defaults to `0` (re-render on every price change); a positive value throttles re-renders.

  - **L112–113:** `useLiveQuoteSubscription(symbol, active)` — starts/stops the WebSocket subscription for this symbol based on the `active` flag. This ensures the live quote store receives data for this symbol.

  - **L115–116:** `useLiveQuoteSnapshot(symbol, active, renderIntervalMs)` — returns the latest render-friendly snapshot. Respects `renderIntervalMs` for throttling. Returns `null` when no data is available.

  - **L118–127:** `useSyncExternalStore` for feed health. The subscribe function is `subscribeFeedHealth`, and both the client snapshot and server snapshot use `getFeedHealthRenderSnapshot` (same function for SSR compatibility, though SSR is likely irrelevant in a React Native app). The comment (L118–122) explains that the health value is not used directly in the return — it serves as a "recalculate now" signal via `useMemo` dependency arrays. The render snapshot (not the always-fresh state) is used to maintain stable object identity between notifications, preventing unnecessary re-renders.

  - **L129–131:** `useState(() => Date.now())` — a lazily-initialized state variable holding the current timestamp. Used as the evaluation time for the trade check. The lazy initializer avoids calling `Date.now()` on every re-render.

  - **L132–133:** `useAppForeground()` — reads whether the app is currently in the foreground. `isClockActive` is `active && appForeground` — the 1-second clock only runs when both conditions are true.

  - **L135–146:** `useEffect` for the 1-second clock:
    - **L139:** Guard: if `!isClockActive`, returns early — no clock is set up. This prevents CPU waste when the screen is hidden or the app is backgrounded.
    - **L140:** Immediately sets `setNow(Date.now())` — ensures the clock is in sync right when the effect runs (handles the case where the app just came back to the foreground).
    - **L141–144:** `setInterval` at 1000ms. Inside the callback, `isAndroidKeyboardGlidePaused()` is checked — if true, the tick is skipped (L142: `return`). This prevents state updates during Android keyboard glide animations, which is a platform-specific performance optimization.
    - **L145:** Cleanup function: `clearInterval(timer)` — properly cleans up the interval when the effect re-runs or the component unmounts.
    - **L146:** Dependency array: `[isClockActive]` — the effect re-runs only when `isClockActive` changes (toggling between foreground/active and background/inactive).

  - **L148–150:** `useMemo` for `executableQuote`. Converts the raw `quote` snapshot via `toExecutableQuoteInput`. The dependency is `[quote]` — recalculates only when the quote object reference changes. This avoids running the conversion on every render cycle.

  - **L152–159:** `useMemo` for `availability`. Calls `resolveSessionQuoteActionAvailability(executableQuote, Math.max(now, Date.now()))`. The `Math.max(now, Date.now())` clamping is a critical race-condition fix: if a fresh tick arrives between when `now` was last set and when this `useMemo` runs, the tick's timestamp might be "in the future" relative to the stale `now` value. By clamping `now` up to `Date.now()`, the freshness check won't incorrectly reject a valid recent tick as "future-skewed." Dependencies: `[health, now, executableQuote]` — re-evaluates when any of the three change (feed health changed, clock ticked, or new quote arrived).

  - **L161–182:** `getCurrentExecutableQuoteState` — a `useCallback` for imperative, tap-time evaluation:
    - **L168–170:** When `active`, reads the absolute latest snapshot via `getCurrentLiveQuoteSnapshot(symbol)` (bypasses React's render cycle to get the freshest possible data). When `inactive`, falls back to the `quote` from the last render.
    - **L173–179:** Returns an object with `quote` (the latest snapshot) and `availability` (the result of re-running the trade check at `Date.now()` — the exact moment of the tap). The `as const` assertion makes the return type readonly, preventing accidental mutation.
    - **L181:** Dependencies: `[active, quote, symbol]`. Note that this callback is stable as long as none of these change, which is important for consumers that pass it as a prop to memoized children.

  - **L184–188:** `getCurrentAvailability` — a convenience wrapper that returns only the `availability` property from `getCurrentExecutableQuoteState()`. Useful for consumers that only need the boolean check without the full quote data.

  - **L190–197:** Return object: `{ quote, availability, getCurrentAvailability, getCurrentExecutableQuoteState } as const`. The `as const` ensures the returned object is frozen at the type level, preventing consumers from accidentally mutating the return shape.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. This file is a pure client-side React hook that consumes data from `useLiveQuotes` (which manages the WebSocket subscription) and `feedHealthRuntime` (which tracks feed connectivity). No HTTP calls, WebSocket connections, or direct backend interactions occur here. The transport field (`'rest_snapshot'` vs `'websocket'`) is a logical classification, not a network operation.

- **Strengths:**
  - **L9–10, L101–106:** The "fail-closed" philosophy is explicitly documented and implemented — every edge case (null quote, invalid price, stale price, unhealthy feed) results in trading being blocked.
  - **L152–159:** The `Math.max(now, Date.now())` clamp (L157) is a sophisticated race-condition fix. Without it, a tick arriving during a React render cycle could be incorrectly classified as stale.
  - **L161–182:** The tap-time re-evaluation pattern (`getCurrentExecutableQuoteState`) reads the absolute latest data from the store at the moment of the user's tap, bypassing potentially stale React render state. This is essential for financial correctness.
  - **L85–88:** Transport normalization prevents REST snapshots from being promoted to live ticks — a critical security invariant that prevents stale REST data from being traded against.
  - **L142:** The Android keyboard glide check (L142) prevents unnecessary state updates during a known Android performance anti-pattern.
  - **L131–133, L135–146:** The clock is gated on both `active` and `appForeground`, preventing battery/CPU waste when the app is backgrounded.
  - **L191–196:** `as const` on the return object provides type-level immutability, preventing consumers from accidentally modifying the hook's return shape.

- **Issues, Bugs & Risks:**
  - **L67–74:** When `bid` or `ask` is `undefined` (invalid), the function returns `{ ...quote, transport: quote.transport }`. The comment says the downstream check will reject it, but this spread still includes the raw, unvalidated `bid`/`ask` values (which could be `NaN`, negative, or zero). If any downstream consumer inspects the quote fields directly without going through the integrity check, it could observe invalid price data. This is a low risk since the integrity check is the designed gate, but it's worth noting.
  - **L131:** `useState(() => Date.now())` — the initial value is set once at mount. If the component mounts at time T and the first render uses this value, but the `useMemo` at L156 runs immediately after with `Math.max(now, Date.now())`, there is a very brief window where `now` could be slightly stale (by milliseconds). This is mitigated by the `Math.max` clamp at L157, so the practical risk is negligible.
  - **L150:** `useMemo(() => toExecutableQuoteInput(quote), [quote])` — if `quote` is the same object reference but has been mutated in-place upstream, the memo will not recalculate. This depends on `useLiveQuotes` producing new object references (not mutating). The `useLiveQuotes` contract should guarantee immutable snapshots, but this is an implicit dependency.
  - **L168–170:** When `active` is `false`, the fallback uses the `quote` from the last render. However, if the component re-renders multiple times while `active=false` and `quote` hasn't changed, the closure captures the stale `quote` reference. This is the intended behavior (the quote won't change while inactive), but it means the tap-time check when inactive is only as fresh as the last render — which is acceptable since the button should be disabled anyway when inactive.
  - **L181:** The dependency array `[active, quote, symbol]` for `getCurrentExecutableQuoteState` does not include `renderIntervalMs`. If `renderIntervalMs` changes, the callback captures a potentially stale `quote` — but since `quote` is already in the dependency array and would change when `renderIntervalMs` affects it, this is effectively safe.

- **Recommended Changes & Improvements:**
  - **L67–74:** Consider explicitly setting `bid` and `ask` to `undefined` (or `0`) in the return value when they fail `toPositivePrice`, rather than passing through the raw invalid values. This would make the invalid state unambiguous and prevent any downstream code from accidentally using a raw `NaN` or negative value:
    ```ts
    if (bid === undefined || ask === undefined) {
      return { ...quote, bid, ask, transport: quote.transport };
    }
    ```
  - **L137–146:** The `useEffect` for the 1-second clock calls `setNow(Date.now())` at L140 immediately (outside the interval). This is intentional to synchronize on effect start, but it causes an extra render on mount. Consider whether this initial set is necessary, or if the lazy `useState` initializer at L131 is sufficient for the first render.
  - **L156–159:** The `useMemo` for `availability` depends on `[health, now, executableQuote]`. Since `now` changes every second, this memo recalculates every second even if nothing else changed. This is by design (the freshness check needs to run periodically), but consumers should be aware that any component using this hook will re-render every second. Consider documenting this performance characteristic.
  - **L41:** The `isAndroidKeyboardGlidePaused` import is specific to React Native / Android. Ensure the platform-specific module is properly tree-shaken or conditionally imported for iOS-only builds to avoid unnecessary bundle size.
  - **General:** Consider adding a unit test for `toExecutableQuoteInput` that explicitly tests the edge case where `bid` is `0` or negative — ensuring it correctly returns `undefined` and the downstream integrity check rejects it.


---
<!-- chunk:m12-c032 in=9994 out=3612 verified=true -->

## `src/features/quotes/useLiveQuotes.ts` (Lines 1–650 of 1989)

- **Purpose:** This file implements the app's in-memory live quote store for real-time trading prices. It maintains the latest price snapshot for each financial instrument (e.g., EURUSD, XAUUSD), manages scoped access by broker/account/session, batches notifications to prevent UI thrashing, and exposes React hooks for components to subscribe to price updates. It serves as the single source of truth for all price display across quote lists, charts, order tickets, and pending order panels.

- **Why We Use It:** In a mobile trading application, price data flows continuously via WebSocket connections from broker feeds. Without centralized store management, each screen would need independent WebSocket subscriptions, leading to duplicate connections, memory leaks, and inconsistent prices across the UI. This file provides: (1) a singleton store preventing redundant subscriptions, (2) scope-based isolation ensuring broker A prices never leak to broker B sessions, (3) notification batching (16ms) to batch multiple ticks into single redraws for smooth scrolling/touch handling, and (4) pause mechanisms for heavy UI operations like modal transitions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–32:** Header documentation block explaining file purpose, trading terminology (bid, ask, spread, tick), price sources (WebSocket ticks + REST snapshots), and major architectural components (module storage, scope helpers, notification helpers, tick/REST ingestion, React hooks, reset function). Clarifies that price-merging logic lives in `liveQuoteSnapshot.ts`.
  - **L34–83:** Import block. React hooks (`useCallback`, `useEffect`, `useMemo`, `useRef`, `useSyncExternalStore`), React Native `Platform`, API client, WebSocket utilities (quote tick normalizer, broker quotes socket, public market socket), symbol normalization functions, app state stores (trading state, user preferences, active broker session, public broker context), security utilities (`redactDiagnosticValue`), latency metrics, quote reconciliation runtime, market order burst detection, platform-specific scroll/keyboard pause states, execution quote reader registration, quote snapshot continuity tracking, and core live quote snapshot utilities (`applyLiveQuoteTickToSnapshot`, `buildInitialLiveQuoteSnapshot`, `getQuoteFreshnessAnchor`, `hasDisplayableLiveQuotePrice`, `LIVE_QUOTE_STALE_MS`).
  - **L85–87:** Defines `SnapshotListener` type—a zero-argument callback function. The listener takes no data because consumers read the new snapshot themselves from the store, avoiding stale data passed through closure captures.
  - **L89–90:** `snapshotsBySymbol` Map stores the newest snapshot per symbol. Keys are composite strings `"scope|SYMBOL"` combining credential scope and symbol name. Value is `LiveQuoteSnapshot | undefined` to handle missing/not-yet-available prices.
  - **L92–94:** `quoteSnapshotContinuity` instance of `QuoteSnapshotContinuity` class retains last known prices across token renewals. Marked as "not tradable" until fresh ticks arrive, preventing stale prices from being used in order execution.
  - **L96–97:** `listenersBySymbol` Map tracks which components want updates per symbol. Keys match snapshot store keys; values are `Set<SnapshotListener>` allowing multiple subscribers per symbol.
  - **L99–100:** `pendingNotifySymbols` Set holds symbols awaiting notification—symbols whose price changed but whose listeners haven't been notified yet (waiting for batch timer).
  - **L102–104:** `updateSeq` counter increments on every accepted update, providing monotonic ordering for snapshots to detect out-of-order or stale data.
  - **L106–107:** `quoteRuntimeGeneration` increments on full reset, allowing detection of stale REST responses that started before a reset.
  - **L109–114:** `notifyAnimationFrame` (number | null) stores pending animation frame handle; `notifyTimer` stores pending setTimeout handle. Both are used for batching notifications but only the timer actually schedules flushes.
  - **L116–117:** `snapshotNotificationPauseDepth` counter tracks active pauses. While > 0, listeners are not notified. Supports overlapping pause requests (e.g., modal open + theme change).
  - **L119–120:** `snapshotPauseTimers` Set stores safety timer handles for auto-ending pauses, enabling cancellation on scope reset.
  - **L122–123:** `pauseResumeListeners` Set holds deferred REST repair callbacks waiting for pause to end.
  - **L125–133:** `PendingBackendVolume` type and `pendingBackendVolumeBySymbol` Map store volume-only data received before priced ticks. Cleared on session change/reset to prevent cross-broker volume leakage.
  - **L135–142:** Constants: `WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS` (16ms) batches multiple ticks into one redraw; `QUOTE_REST_SNAPSHOT_STALE_MS` (2000ms) defines staleness threshold for REST replacement; `QUOTE_SNAPSHOT_NOTIFICATION_PAUSE_MS` (2500ms) default pause duration.
  - **L144–176:** `getQuoteCacheNamespace()` IIFE function computes credential-scoped key. Checks guest public market first (fixed namespace), then authenticated session using broker ID + account + token generation + credential identity. Returns empty string when no active session. Comments explain security: persisting symbol-only volume cache could leak broker A data into broker B, so scoping is memory-only and session-bound.
  - **L178–193:** `getQuoteDisplayScope()` returns `{sessionKey, credentialKey}`. Session key stays stable across token renewal for same account; credential key changes on token renewal. Used for continuity tracking and scope synchronization.
  - **L195–250:** `synchronizeQuoteSnapshotScope()` function validates and updates store scope. If credential key unchanged, returns early (normal case). On scope change: if same session key (token renewal), retains snapshots in continuity store for display continuity; if different session (account/broker change), clears continuity entirely. Then clears all stores (`snapshotsBySymbol`, `pendingBackendVolumeBySymbol`, `listenersBySymbol`, `pendingNotifySymbols`), cancels pending animation frame and timer. Returns new credential key.
  - **L252–278:** `subscribeQuoteCacheNamespace()` subscribes to three sources: public broker context changes, active broker session changes (login/logout/token renewal), user preferences changes (isLoggedIn, brokerId). Returns cleanup function unsubscribing all three. Enables automatic scope invalidation when any relevant state changes.
  - **L280–283:** Module-level subscription to namespace changes calls `synchronizeQuoteSnapshotScope` to release old credential scopes even when no quote row is mounted. Runs for app lifetime.
  - **L285–291:** Subscribes to iOS scroll pause state; when scroll deceleration ends (`!paused`), flushes pending notifications immediately rather than waiting for next tick.
  - **L293–295:** `getQuoteCacheNamespaceSnapshot()` wrapper calls `synchronizeQuoteSnapshotScope()` for `useSyncExternalStore`.
  - **L297–308:** `getServerQuoteCacheNamespaceSnapshot()` returns empty string for SSR (not used). `useActiveQuoteCacheNamespace()` hook uses `useSyncExternalStore` with subscribe/snapshot/serverSnapshot pattern to reactively track credential namespace changes.
  - **L310–315:** `scopeQuoteSnapshotKey(symbolKey)` builds composite store key `"credentialKey|symbolKey"`. Returns empty string when no active user/symbol (signals "do not store").
  - **L317–327:** `getTickSymbolKey(tick)` normalizes tick's raw symbol or symbol field; `getSnapshotKeys(symbol)` returns deduplicated array of raw and canonical symbol keys to handle broker-specific naming (e.g., "EURUSD.pro").
  - **L329–331:** `uniqueQuoteSymbolKeys(symbols)` flattens and deduplicates symbol keys for batch operations.
  - **L333–338:** `notifySymbol(symbol)` retrieves listener Set for symbol key and calls each listener. Simple iteration without error handling—assumes listeners are safe to call.
  - **L340–372:** `flushPendingNotifications()` cancels scheduled animation frame and timer, checks if `pendingNotifySymbols` is empty (early return), checks if any pause is active (pause depth > 0, Android keyboard glide, or iOS scroll pause), defers to keyboard glide settle if needed, then copies and clears pending symbols, notifies each symbol's listeners.
  - **L374–378:** Exported `areLiveQuoteSnapshotNotificationsPaused()` returns whether pause depth > 0 for external consumers.
  - **L380–436:** Exported `pauseLiveQuoteSnapshotNotifications(durationMs)` increments pause depth, creates `release()` function with idempotency guard (`released` flag), cancels timeout on release, decrements depth with `Math.max(0, ...)` guard, and when depth reaches 0, flushes pending notifications and invokes all deferred `pauseResumeListeners` with try-catch isolation (one failure must not block others). Returns `release` function for caller to manually end pause early; safety timeout also added to `snapshotPauseTimers` for cleanup.
  - **L438–442:** `notifySymbolImmediately(symbol)` removes symbol from pending set and notifies immediately, bypassing batch timer.
  - **L444–462:** Subscribes to public quote invalidation events. Only applies to guest public market (not authenticated users). Marks retained snapshot as unavailable, stores it, retains for continuity, notifies immediately—ensures stale prices are visually marked stale when public feed signals data unavailability.
  - **L464–500:** `scheduleSymbolNotification(symbol, immediate)` checks pause states first (pause depth, keyboard glide, scroll pause), defers to keyboard settle if active; immediate flag bypasses timer; otherwise adds to pending set and schedules `flushPendingNotifications` on 16ms timer if no timer already scheduled.
  - **L502–513:** `getStateQuote(symbol)` reads from `useTradingState.getState().quotes` using normalized symbol key or base symbol fallback, builds initial snapshot via `buildInitialLiveQuoteSnapshot`.
  - **L515–540:** `ensureSnapshot(symbol)` normalizes symbol, builds scoped key, returns undefined if no active user/symbol, checks if key exists in store, if not creates entry from continuity store (token renewal) or trading state, sets entry (may be undefined), and retains for future continuity.
  - **L542–573:** `subscribeSnapshot(symbol, listener)` maps symbol keys to scoped keys, returns no-op cleanup if keys empty, adds listener to each key's Set (creating Set if needed), returns cleanup function that removes listener and deletes empty Sets.
  - **L575–591:** `isLiveExecutableWebsocketSnapshot(snapshot, now)` validates snapshot is fresh WebSocket transport, not stale/degraded/non-tradable, and freshness anchor is within valid range (-5s to LIVE_QUOTE_STALE_MS). Used for execution integrity checks.
  - **L593–643:** `resolveSnapshot(symbol)` finds best snapshot across multiple keys, preferring live executable WebSocket snapshots over REST/unavailable, then by updateSeq, then by anchor timestamp. Iterates all candidate snapshots comparing live status first, then anchor presence, then sequence number and anchor value for ties.
  - **L645–650:** Comment block explaining imperative latest-value read for execution-time integrity checks, with truncated documentation about render notification coalescing for touch responsiveness.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **WebSocket Endpoints:** Two socket services referenced: `quotesWsService` (authenticated broker quotes), `orrnnDemoPublicMarketSocket` (public guest market). No explicit URL paths in this slice.
  - **REST Endpoint:** `/quotes` mentioned in L17-18 for snapshot repair, filling missing prices and volume data. Actual fetch not shown in this slice.
  - **WebSocket Events:** `QuoteTickEvent` type from `quotesSocket` module (line 45).
  - **Protocols:** WebSocket for real-time ticks, REST for snapshot repair.
  - **Response Fields:** `rawSymbol`, `symbol`, `volume`, `tickVolume`, `realVolume` referenced in tick normalization and pending volume structures.
  - **Timeouts:** 16ms batch notification timer (L136), 2000ms REST staleness threshold (L139), 2500ms default pause duration (L142).

- **Strengths:**
  - **L89-90, L195-250:** Composite scope-based keys (`"credentialKey|symbolKey"`) prevent cross-session data leakage with explicit synchronization logic handling token renewal vs. full session changes.
  - **L135-136, L464-500:** 16ms batch notification timer coalesces multiple ticks per frame, critical for smooth 60fps scrolling in trading lists.
  - **L380-436:** Overlapping pause mechanism with idempotent release, safety timeouts, and try-catch isolation prevents one failed callback from blocking all deferred repairs.
  - **L92-94, L213-224:** Continuity store retains last known prices across token renewals (same account) while marking them non-tradable, balancing UX continuity with execution safety.
  - **L252-283:** Triple subscription (public broker, active session, user preferences) ensures automatic scope invalidation without manual lifecycle management.
  - **L575-643:** Sophisticated snapshot resolution logic prioritizes live executable WebSocket data over REST fallbacks, essential for order execution integrity.

- **Issues, Bugs & Risks:**
  - **L333-338:** `notifySymbol` has no error handling—if one listener throws, subsequent listeners are skipped. Should wrap each listener call in try-catch.
  - **L285-291:** iOS scroll pause subscription calls `flushPendingNotifications()` which is defined later in file (L342). Relies on function hoisting; fragile if code is reorganized.
  - **L360:** Triple condition check (`snapshotNotificationPauseDepth > 0 || isAndroidKeyboardGlidePaused() || isIosScrollPaused()`) may have unexpected behavior if conditions have side effects or race conditions.
  - **L120:** `snapshotPauseTimers` Set grows during long sessions; no explicit size limit or pruning mechanism beyond pause release, potential memory leak.
  - **L62:** Import of `redactDiagnosticValue` is unused in this slice—dead import or missing usage.
  - **L71:** Import of `getMarketOrderBurstRemainingMs` and `isMarketOrderBurstActive` unused in visible code—may indicate incomplete implementation or dead code.
  - **L589-590:** Freshness check uses `now - anchor >= -5_000` allowing 5-second future timestamps; unclear if intentional clock skew tolerance or bug.

- **Recommended Changes & Improvements:**
  - **L333-338:** Wrap listener invocations in try-catch: `try { listener(); } catch (e) { console.error('Snapshot listener error', e); }` to prevent one failure from blocking others.
  - **L62, L71:** Remove unused imports (`redactDiagnosticValue`, `getMarketOrderBurstRemainingMs`, `isMarketOrderBurstActive`) or verify they're used in the truncated portion (lines 651+).
  - **L120:** Add size guard: `if (snapshotPauseTimers.size > 10) console.warn('Excessive pause timers');` to detect potential leaks.
  - **L589-590:** Document the 5-second future tolerance explicitly: `// Allow 5s future anchor for clock skew tolerance between client/server`.
  - **General:** Add TypeScript strict null checks validation for all Map.get() results; add metrics for pause depth > 5 as anomaly detection; consider WeakRef for listener cleanup if memory pressure becomes an issue.


---
<!-- chunk:m12-c033 in=11482 out=4076 verified=true -->

## `src/features/quotes/useLiveQuotes.ts` (Lines 651–1300 of 1989)

- **Purpose:** This file segment implements core quote snapshot management functions for a real-time trading terminal. It handles: (1) retrieving live quote snapshots for symbols, (2) subscribing/unsubscribing to symbol price changes, (3) computing freshness anchors for stale-data detection, (4) ingesting live WebSocket ticks and REST quote snapshots into an in-memory store, (5) merging backend volume data and session anchors (open, close, high, low, changePct) from REST into existing live snapshots without downgrading live price provenance, and (6) normalizing various backend response shapes into a unified quote array format. It serves as the centralized in-memory quote state management layer for the mobile trading app.

- **Why We Use It:** This module provides a single source of truth for quote data across the trading terminal. The order-sending code (L657-663) reads prices from this store without coupling to the UI. The freshness anchor (L694) detects frozen market feeds. The dual ingestion paths (WebSocket `ingestLiveQuoteTick` vs REST `ingestRestQuoteSnapshot`) allow the app to handle both real-time streaming and polled/batch data. The `ingestRestQuoteVolumeOnly` function specifically addresses a scenario where live WebSocket prices are already flowing but the backend REST endpoint provides supplementary volume/session data that must not override live bid/ask. The flexible `asQuoteSnapshotArray` unwrapping handles inconsistent backend response shapes across API versions.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–655:** `getCurrentLiveQuoteSnapshot` is an accessor that takes a symbol string, normalizes it via `normalizeQuoteSymbolKey`, and resolves the current in-memory snapshot via `resolveSnapshot`. The comment explains this accessor returns the newest in-memory WebSocket snapshot.

  - **L657–663:** `registerExecutionQuoteReader` registers a callback that the order-sending code uses to read prices. The comment explains it lives outside the UI. The callback checks if the current session key matches the namespace it's asked about; if so it returns the snapshot for that symbol, otherwise `undefined`. This provides a session-scoped quote reader for order execution logic.

  - **L665–688:** `subscribeLiveQuoteSnapshots` subscribes a listener to multiple symbols. It first deduplicates symbols via `uniqueQuoteSymbolKeys` (L673). If no symbols are given, it returns a no-op cleanup function (L676-678). Otherwise it subscribes to each symbol individually via `subscribeSnapshot` (L681-683), collecting unsubscribers. The returned cleanup function iterates all unsubscribers and calls them (L685-687). The comments explain: "No symbols given: nothing to do" and "Subscribe to each symbol, and on clean-up remove every subscription."

  - **L690–711:** `getLiveQuoteFreshnessAnchorForSymbols` computes the newest price update timestamp among given symbols, returning 0 if none have a price. It reduces over deduplicated symbols, resolving each snapshot, skipping symbols without displayable prices (`hasDisplayableLiveQuotePrice`), and keeping the maximum freshness anchor. The comment explains screens use this to show "last updated" and detect a frozen feed.

  - **L713–777:** `ingestLiveQuoteTick` is the main entry point for applying price updates. It extracts the symbol key (L718), scopes it (L719), and bails if either is empty (L722). It retrieves the previous snapshot via `ensureSnapshot` (L725). Lines 729-748 handle a critical edge case: when `pendingBackendVolumeBySymbol` has volume data for a symbol that arrived from REST before any WebSocket tick. If the incoming tick omits volume, it looks up and applies the pending volume from the scope-matched key, then deletes that pending entry. Line 751 increments the global `updateSeq`. Line 755 applies the tick via `applyLiveQuoteTickToSnapshot` — the comment notes a "bad tick" leaves the previous snapshot intact. Lines 758-759 store the result and retain it in `quoteSnapshotContinuity`. Lines 763-773 record latency diagnostics for WebSocket ticks that were truly accepted (checking `next?.updateSeq === nextUpdateSeq`). Finally, line 776 schedules the UI notification.

  - **L779–894:** `ingestRestQuoteSnapshot` handles REST `/quotes` responses. Line 788 checks if the existing snapshot is already a "live executable WebSocket snapshot" — if so, it delegates to `ingestRestQuoteVolumeOnly` instead (L789) to avoid downgrading live data. Lines 795-801 normalize the payload via `normalizeQuoteTickPayload`. Lines 819-858 construct the tick event with extensive optional field spreading — including `bidHigh`, `bidLow`, `askHigh`, `askLow`, `high24h`, `low24h`, `dailyChange`, `tickVolume`, `realVolume`, `bidVolume`, `askVolume`, `digits`. The tick is flagged `transport: 'rest_snapshot'`, `tradable: false`, `degraded: true` (L849-851), meaning orders still wait for a real live tick. Lines 863-891 mirror the same data into `useTradingState` so other parts of the app see it, with volume explicitly marked as `volumeSource: 'backend'`.

  - **L896–904:** Two utility functions: `toPositiveOptionalRestNumber` returns a number only if finite and > 0; `toFiniteOptionalRestNumber` returns a number if finite (can be negative). Both accept number or string types, handling coercion from string values with empty-check.

  - **L906–911:** `getRestUtcDay` converts a raw timestamp to a UTC day number. It handles both seconds and milliseconds (and microseconds) by checking magnitude: <100B is seconds, >10T is microseconds. This enables the stale-session-anchor check.

  - **L913–927:** `pickRestAnchorNumber` iterates records and keys, returning the first successfully parsed number. It uses either `toPositiveOptionalRestNumber` or `toFiniteOptionalRestNumber` based on the `positiveOnly` flag. This supports the flexible key-name matching for backend response fields.

  - **L929–967:** `extractRestSessionAnchors` extracts session-level statistics from a REST payload. It defensively unwraps nested objects at `data`, `quote`, `session`, `stats` keys (L932-937). It searches for `open`, `previousClose`, `bidHigh`, `bidLow`, `askHigh`, `askLow`, `high24h`, `low24h`, `high`, `low`, `changePct`, `dailyChange` using extensive alias lists (L939-950). The `high`/`low` fields fall back to `high24h`/`low24h` via `??` (L947-948). Returns a comprehensive session anchors object.

  - **L969–1186:** `ingestRestQuoteVolumeOnly` merges backend volume and session anchors into an existing live snapshot without downgrading bid/ask or transport provenance. Key logic:
    - L977-983: Normalizes the payload.
    - L986-995: Extracts volume fields, using `extractBackendQuoteVolumeFields` as fallback when normalization fails.
    - L997-1010: Extracts session anchors, using `extractRestSessionAnchors` as fallback.
    - L1012-1028: Bails early if no volume AND no session anchors exist.
    - L1031-1058: Builds candidate keys from both the normalized symbol and the requested symbol, finding the first key with an existing snapshot.
    - L1062-1078: If no priced snapshot exists, stashes the volume in `pendingBackendVolumeBySymbol` for later adoption by the first live tick.
    - L1080-1085: Checks UTC day staleness — prevents merging anchors from an older trading day than the live tick.
    - L1087-1098: Defines `widenMax`/`widenMin` helpers that take the maximum/minimum of two optional numbers, ensuring session high/low values only widen (never narrow) the existing range.
    - L1100-1116: Computes next values for all session anchors using `allowSessionMerge` gating and the widen helpers.
    - L1118-1143: Short-circuits if neither volume nor session anchors changed — avoids unnecessary re-renders.
    - L1147-1170: Constructs the next snapshot with spread-merge of only defined fields, increments `updateSeq`, stores it, retains continuity, and schedules notification.
    - L1172-1185: Mirrors merged data to `useTradingState` only if a quote already exists there (L1175 check), preventing creation of price-less entries.

  - **L1188–1266:** `ingestLiveQuoteVolumeUpdate` applies a backend volume reading onto an existing snapshot. It resolves volume with priority: `tickVolume > directVolume > realVolume` (L1201-1207), with positive-only preferred. L1230-1237 skips if existing backend volume is positive and neither `allowReplacePositive` nor `preferHigher` is set. L1239-1258 computes next tick/real volume using `preferHigher` (monotonic increase) logic. L1260-1265 delegates to `ingestRestQuoteVolumeOnly` with snake_case volume field names (`tick_volume`, `real_volume`).

  - **L1268–1300:** `asQuoteSnapshotArray` normalizes various backend response shapes into a flat array. It handles: direct arrays (L1273-1274), objects with known container keys (`data`, `items`, `quotes`, `symbols`, `ticks`, `results`) (L1280), recursive unwrapping for nested structures (L1287-1289), and symbol-keyed object maps where entries lack a `symbol` field (L1293-1299). The comment explains this handles "several shapes" that the `/quotes` answer has come in over time.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - REST endpoint: `/quotes` (referenced in comments at L779, L1268) — returns quote data in multiple possible shapes: direct array, `{ data: [...] }`, `{ items: [...] }`, `{ quotes: [...] }`, `{ symbols: {...} }` (symbol-keyed map), `{ ticks: [...] }`, or `{ results: [...] }`.
  - Fields consumed from REST response: `symbol`, `bid`, `ask`, `last`, `high`, `low`, `bidHigh`/`bid_high`, `bidLow`/`bid_low`, `askHigh`/`ask_high`, `askLow`/`ask_low`, `high24h`/`high_24h`, `low24h`/`low_24h`, `open`/`daily_open`/`dayOpen`, `previousClose`/`previous_close`/`prev_close`, `changePct`/`daily_change_pct`/`change_percent`, `dailyChange`/`daily_change`/`net_change`, `volume`, `tickVolume`/`tick_volume`, `realVolume`/`real_volume`, `bidVolume`, `askVolume`, `digits`, `timestamp`, `timestampSource`.
  - WebSocket protocol: `transport: 'websocket'` ticks with fields `feedTickAt`, `receivedAt`, `receiptMonotonicAt`.
  - Volume source contract: `volumeSource: 'backend'` — backend is the only trusted source of volume.
  - No explicit HTTP methods, headers, status codes, timeouts, or retry policies visible in this slice.

- **Strengths:**
  - **L729-748:** Sophisticated pending-volume resolution prevents race conditions between REST volume arriving before the first WebSocket tick.
  - **L788-791:** Prevents downgrading a live executable WebSocket snapshot to a non-tradable REST snapshot — critical for trading safety.
  - **L1060-1078:** The `pendingBackendVolumeBySymbol` stash mechanism elegantly handles the ordering problem where volume arrives before price.
  - **L1080-1085:** UTC day staleness check prevents merging stale anchors from a previous trading session.
  - **L1087-1098:** `widenMax`/`widenMin` helpers ensure session high/low only expand, never contract — correct for intraday statistics.
  - **L1118-1143:** Short-circuit on unchanged data avoids unnecessary React re-renders.
  - **L929-967:** Comprehensive alias matching for session anchors handles inconsistent backend field naming across API versions.
  - **L1268-1300:** Flexible response unwrapping handles real-world backend response variability without requiring API changes.

- **Issues, Bugs & Risks:**
  - **L730-734:** The chained `.map()` calls on `getSnapshotKeys(symbol)` could silently produce `undefined` entries in the array if `scopeQuoteSnapshotKey` returns falsy, then `.find()` would skip them. This is functionally correct but the intermediate array contains `undefined` values that are wasteful — a single `.reduce()` or `.find()` with inline logic would be cleaner.
  - **L751:** `++updateSeq` is a non-atomic increment. In a concurrent environment (e.g., multiple async tick handlers resolving simultaneously), this could produce duplicate sequence numbers. However, in a single-threaded JS runtime this is safe.
  - **L897:** `toPositiveOptionalRestNumber` silently converts string `"0"` to `undefined` (since `num > 0` fails). This is correct behavior but could confuse developers expecting zero-volume symbols to return `0`.
  - **L909:** The magnitude-based heuristic for timestamp unit detection (`< 100_000_000_000` = seconds, `> 10_000_000_000_000` = microseconds) is fragile. A timestamp of exactly `100_000_000_000` (seconds = year 5138, ms = year 1973) would be ambiguous. This is unlikely in practice but the boundary is not well-documented.
  - **L1031-1034:** `Array.from(new Set(...))` creates a new array on every call in a potentially hot path. For high-frequency volume updates this could cause GC pressure.
  - **L1165:** `++updateSeq` inside `ingestRestQuoteVolumeOnly` increments the global sequence counter. If this function is called concurrently with `ingestLiveQuoteTick` for the same symbol (which is possible given async scheduling), the ordering of sequence numbers may not reflect actual causal ordering.
  - **L1174:** `normalizeSymbol(stateSymbol)` is used as the key into `useTradingState.getState().quotes` but the `setQuote` call at L1176 uses `stateSymbol` (un-normalized). This inconsistency could cause a read-check on one key but a write on a different key representation.
  - **L1201-1207:** The priority resolution chain `(tickVolume > 0) ?? (directVolume > 0) ?? (realVolume > 0) ?? tickVolume ?? directVolume ?? realVolume` has a subtle issue: if `tickVolume` is `0` (normalized to `undefined` by `normalizeQuoteVolume`), the first branch is `undefined`, then it tries `directVolume > 0`. But if `tickVolume` was `normalizeQuoteVolume(payload.tickVolume)` which returned `undefined` because input was `0`, then `tickVolume` is `undefined` and the final fallback `tickVolume` at L1205 is also `undefined`. This means a zero volume cannot be set — which may be intentional but is undocumented.
  - **L1263-1264:** Uses snake_case field names `tick_volume`, `real_volume` in the payload passed to `ingestRestQuoteVolumeOnly`, but the function at L977 normalizes via `normalizeQuoteTickPayload`. If that normalizer expects camelCase, these snake_case fields might be silently dropped depending on the normalizer's implementation (not visible in this slice).

- **Recommended Changes & Improvements:**
  - **L730-734:** Consider simplifying the chained `.map().map().find()` into a single `.reduce()` or loop for clarity and to avoid intermediate array allocation.
  - **L909:** Add explicit documentation for the timestamp heuristic boundaries, or consider using a library like `dayjs` with explicit unit specification from the backend.
  - **L1174:** Audit that `normalizeSymbol()` produces the same key format as what's used to populate `quotes` in the store, to prevent the read/write key mismatch risk.
  - **L1201-1207:** Document the zero-volume handling behavior explicitly, or add a comment explaining why zero volumes are intentionally discarded.
  - **L1263-1264:** Verify that `normalizeQuoteTickPayload` handles both snake_case (`tick_volume`, `real_volume`) and camelCase (`tickVolume`, `realVolume`) field names, or normalize to camelCase before passing.
  - **General:** Consider extracting the session anchor merge logic (L1080-1166) into a separate pure function for testability, as it contains complex branching that would benefit from unit test isolation.


---
<!-- chunk:m12-c034 in=10323 out=1870 verified=true -->

## `src/features/quotes/useLiveQuotes.ts` (Lines 1301–1950 of 1989)
- **Purpose:** This file slice (lines 1301–1950) completes the implementation of the live quotes module by providing the REST repair/fallback mechanism, the core `useLiveQuoteSubscription` and `useWatchlistLiveQuotes` hooks for subscribing to live tick data, the `useLiveQuoteSnapshot` hook for rendering price data with coalescing/throttling logic for mobile performance, and `useLiveQuoteFreshnessAnchor` for tracking the latest update timestamp across a set of symbols. It acts as the bridge between raw websocket/REST data ingestion and the React component rendering layer, managing session scoping, stale-price repair, and render-burst suppression during user interactions like iOS scrolling or Android keyboard glides.

- **Why We Use It:** This file is critical for the "Quotes" and "Watchlist" features, enabling real-time market data display. It abstracts the complexity of dual-source data (WebSocket vs. REST) to ensure a smooth user experience even when connectivity is unstable. It uses `useSyncExternalStore` to integrate the custom mutable store with React's concurrency model efficiently, which is mandatory for high-frequency financial data in a React Native environment. The logic explicitly handles "cold start" gaps where websocket history is missing by fetching data via REST.

- **Line-by-Line & Comment Walkthrough:**
  - **L1301–1315:** The code parses a raw `record` object to extract quote data. It handles specific edge cases where the data might be a map (key-value pairs) instead of a standard list, filtering for objects containing bid/ask/volume properties.
  - **L1317–1323:** Defines fallback behavior if the input isn't a list or map, returning an empty array to prevent crashes.
  - **L1325–1336:** `isRestQuotePriceStale` checks if a symbol's price is old. It uses a logic gate: if a live executable websocket snapshot exists, it is *not* considered stale, preventing REST polling from overwriting live data during quiet periods.
  - **L1338–1340:** `hasBackendQuoteVolume` checks if valid volume data exists, specifically from a 'backend' source, normalized safely.
  - **L1344–1352:** `needsRestQuoteSnapshot` determines if a REST request is necessary based on price staleness or missing backend volume.
  - **L1357–1453:** `fetchRestQuoteSnapshots` performs the actual network request. It constructs a `GET /quotes?symbols=...` request. It uses `captureActiveBrokerSession` to ensure that data arriving after a user logout or switch is discarded (race condition prevention). It applies a "filter-match" logic: if the filtered request returns 0 matches, it falls back to a generic `GET /quotes` request.
  - **L1455–1456:** Defines bounded retry delays (1.5s and 4s) for initial cold-start failures.
  - **L1462–1592:** `useRestQuoteSnapshotRepair` hook. It manages a "repair loop" that runs when the component mounts or when the socket reconnects. It respects `areLiveQuoteSnapshotNotificationsPaused` to avoid network calls during heavy UI animations (e.g., drawer closing). It schedules retries if the initial fetch fails to return volume data.
  - **L1598–1636:** `useLiveQuoteSubscription` hook. It subscribes to the `quotesWsService` (or demo socket) for a single symbol. It uses `ingestLiveQuoteTick` to push data into the store, coalescing notifications to the 16ms frame rate to prevent UI saturation.
  - **L1644–1729:** `useWatchlistLiveQuotes` hook. This is the multi-symbol variant. It normalizes symbol keys, deduplicates them, and manages subscriptions for a whole list. It integrates the `useRestQuoteSnapshotRepair` hook, but explicitly disables REST repair for the "Public Market" (Guest) namespace, likely because that uses a different data pipeline.
  - **L1739–1903:** `useLiveQuoteSnapshot` hook. This is a sophisticated wrapper around `useSyncExternalStore`. It handles `renderIntervalMs` to throttle renders. It includes specific logic for `isMarketOrderBurstActive` and `isIosScrollPaused` to defer renders until the user finishes a swipe or burst, optimizing CPU/GPU usage during interactions.
  - **L1909–1944:** `useLiveQuoteFreshnessAnchor` hook. Returns the timestamp of the latest update across a list of symbols, used to show "stale" indicators if data hasn't updated recently.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `GET /quotes?symbols=${symbolsQuery}` (Lines 1419, 1435)
  - **Parameters:** `symbols` (comma-separated string).
  - **Protocol:** HTTP/REST (fallback and repair mechanism).
  - **Protocol:** WebSocket (Primary source via `quotesWsService`).
  - **Response Fields:** `symbol`/`Symbol`/`s`, `bid`/`Bid`, `ask`/`Ask`, `volume`/`tick_volume`.

- **Strengths:**
  - **Race Condition Mitigation (L1374–1377, L1424–1428):** Captures session stamps and checks generation counters before applying data, ensuring data from a previous session doesn't corrupt the current state.
  - **Adaptive Throttling (L1821–1849):** The `useLiveQuoteSnapshot` hook dynamically adjusts render intervals based on user interaction (scrolling, market order bursts), which is crucial for mobile performance.
  - **Resilient Fallbacks (L1434–1449):** If the symbol-filtered REST request fails (e.g., server ignores params), it falls back to fetching all quotes to ensure the UI isn't empty.
  - **Session Scoping:** Heavy use of `cacheNamespace` and session ownership checks ensures data isolation between different users/accounts.

- **Issues, Bugs & Risks:**
  - **JSON.stringify in Dependencies (L1469, L1653, L1668, L1913):** Using `JSON.stringify` to create a dependency key for `useEffect` or `useMemo` is risky if the object structure changes slightly or if the order of keys varies, potentially causing unnecessary re-renders. While common for array-of-primitives, it's brittle for complex objects.
  - **Implicit Globals (L1515, L1565, L1574, L1840):** The code relies on numerous functions and state variables (`pauseResumeListeners`, `areLiveQuoteSnapshotNotificationsPaused`, `isMarketOrderBurstActive`, `isIosScrollPaused`) that are imported from elsewhere. This tight coupling makes the "repair" logic hard to test in isolation.
  - **Complexity of `useLiveQuoteSnapshot` (L1739–1903):** This hook has become a "god object" for rendering logic, handling symbol scoping, throttling, platform-specific pauses (iOS vs Android), and burst suppression all in one place. This increases cyclomatic complexity and maintenance risk.

- **Recommended Changes & Improvements:**
  - **Refactor Rendering Logic:** Split `useLiveQuoteSnapshot` into smaller, composable hooks. Create a `useThrottledRender` hook that encapsulates the interval logic and platform-specific pause logic separately from the subscription logic.
  - **Stabilize Dependency Keys:** Instead of `JSON.stringify(symbols)`, consider using a custom hash function or a specialized library (like `react-use`'s `useMemo` with stable hashing) if the symbol list is large or complex.
  - **Documentation:** The inline comments are excellent and very readable ("plain english"). Maintain this standard.
  - **Error Handling:** In `fetchRestQuoteSnapshots`, the fallback to `GET /quotes` (L1435) happens if `matchedRows === 0`. If the server returns 500 errors, the code returns early (L1437) without logging (unless `__DEV__`). Adding a centralized error reporting mechanism for non-dev environments would be beneficial.


---
<!-- chunk:m12-c035 in=6891 out=5038 verified=true -->

## `src/features/quotes/useLiveQuotes.ts` (Lines 1951–1989 of 1989)
- **Purpose:** This is the final segment of the live quote store module, providing the `resetLiveQuoteSnapshotRuntimeState()` function — a comprehensive teardown/reset utility that purges all accumulated module-level state (snapshots, metrics, timers, listeners, continuity data) to ensure a clean slate, typically on logout or broker/account switch.

- **Why We Use It:** In a mobile trading app, stale quote data from a previous session must never bleed into a new session (e.g., after switching broker accounts). This function serves as the single authoritative cleanup point, called when the user logs out or switches sessions. Without it, orphaned listeners, stale snapshots, and dangling timers would cause memory leaks, ghost price updates, and incorrect UI rendering.

- **Line-by-Line & Comment Walkthrough:**
  - **L1951–1952:** Closing of a JSDoc comment block describing the function's contract: it cancels pending notification/cache timers without touching the user's watchlist. This clarifies the boundary of responsibility — the function only manages quote runtime state, never watchlist persistence.
  - **L1953:** Function signature `export const resetLiveQuoteSnapshotRuntimeState = (): void =>` — exported, no parameters, returns void. This is the public API for resetting the entire live quote runtime.
  - **L1954–1955:** `quoteRuntimeGeneration += 1;` — Bumps the generation counter. Any in-flight REST responses that captured the old generation will be discarded when they arrive, preventing stale data from overwriting fresh state. This is a generation-based race condition guard.
  - **L1957–1958:** `resetQuoteLatencyMetrics();` — Resets the latency diagnostics subsystem. This clears any recorded round-trip or processing time metrics so diagnostics start fresh for the new session.
  - **L1960–1964:** Checks if `notifyAnimationFrame` is non-null, then cancels it via `cancelAnimationFrame()` and sets it to null. This prevents a pending React Native `InteractionManager`-like redraw callback from firing after the runtime has been reset, which could cause a render against cleared data.
  - **L1966–1969:** Checks if `notifyTimer` (a `setTimeout`) is set, clears it, and sets to null. Same rationale as the animation frame — prevents a batched notification timer from firing after teardown.
  - **L1971–1974:** Iterates over `snapshotPauseTimers` Map, clears each timer, then calls `.clear()` on the Map. Also clears `pauseResumeListeners`. This is the "pause safety" subsystem — these timers manage deferred resume callbacks when the user temporarily pauses quote updates (e.g., backgrounding the app). All must be cancelled to prevent orphaned callbacks.
  - **L1976–1985:** The big cleanup block:
    - `snapshotsBySymbol.clear()` — Empties the main price snapshot store keyed by symbol.
    - `pendingBackendVolumeBySymbol.clear()` — Clears pending volume data from the backend.
    - `snapshotCacheScope = { sessionKey: '', credentialKey: '' }` — Resets the cache scope to empty strings, invalidating any cache-scope-based logic.
    - `quoteSnapshotContinuity.clear()` — Clears the continuity tracking (previous tick values for computing change/direction).
    - `listenersBySymbol.clear()` — Removes all per-symbol subscription callbacks.
    - `pendingNotifySymbols.clear()` — Clears the set of symbols awaiting notification batching.
    - `snapshotNotificationPauseDepth = 0` — Resets the nesting depth counter for pause notifications to zero.
    - `updateSeq = 0` — Resets the monotonically increasing update sequence counter.
  - **L1988–1989:** Trailing comment: `// No symbol-only quote cache is restored across broker sessions.` — Documents that quote caches are intentionally NOT preserved across broker sessions, reinforcing the design decision that each session starts with clean state.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side runtime state management.

- **Strengths:**
  - L1955: Generation counter pattern (`quoteRuntimeGeneration += 1`) is an excellent race condition guard for async REST responses.
  - L1961–1964: Proper null-check before `cancelAnimationFrame` prevents exceptions.
  - L1972–1974: Iterating and clearing the entire `snapshotPauseTimers` Map ensures no orphaned timers survive a reset.
  - L1978–1985: Comprehensive cleanup of all 9 module-level state variables ensures complete teardown with no memory leaks.

- **Issues, Bugs & Risks:**
  - L1980: `snapshotCacheScope = { sessionKey: '', credentialKey: '' }` — assigning empty strings rather than `null` could cause subtle logic errors if downstream code checks `if (snapshotCacheScope)` expecting nullish to mean "no scope set." An empty object is truthy in JavaScript.
  - L1972–1973: The `snapshotPauseTimers.forEach` + `.clear()` pattern is correct, but there's no null-check on `snapshotPauseTimers` itself. If this module-level variable could ever be reassigned to `null`/`undefined` before this reset runs, it would throw. However, as a module-level `Map`, this is likely safe.
  - No explicit guard against calling this function during an active subscription cycle — if a caller invokes reset while a `subscribeLiveQuoteSnapshots` callback is mid-execution, the callback could operate on partially cleared state. This is mitigated by the generation counter pattern but worth documenting.

- **Recommended Changes & Improvements:**
  - Consider setting `snapshotCacheScope` to `null` instead of `{ sessionKey: '', credentialKey: '' }` if downstream code uses nullish checks, or document the contract that empty-string scope means "no active scope."
  - Add a defensive guard at L1953 to log if reset is called while subscriptions are still active (e.g., `if (listenersBySymbol.size > 0) console.warn(...)`).
  - Consider wrapping the entire reset in a try-catch to ensure partial failures (e.g., one timer already cleared) don't prevent subsequent cleanup steps.

---

## `src/features/quotes/useQuoteCryptoFallback.ts` (Lines 1–438 of 438)
- **Purpose:** A React hook (`useQuoteCryptoFallback`) that determines which symbols to display on the Quotes screen — primarily traditional market symbols ("main"), but falling back to cryptocurrency symbols ("crypto_only") when main symbol market data is unavailable (e.g., weekends, market holidays, backend outages). It also manages supplemental crypto feed subscriptions for 24/7 data availability.

- **Why We Use It:** The trading app serves global markets. During weekends/holidays, main symbols (stocks, futures) have no live data. Rather than showing empty screens, the app falls back to crypto symbols that trade 24/7. This hook encapsulates that complex fallback logic with grace periods, session-scoped memory, and serialization-based change detection to minimize unnecessary re-renders. It's consumed by `QuotesScreen` and related UI components.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** File-level header comment block. Documents the hook's purpose (wiring crypto fallback to live quote store), performance guarantees (only subscribes when active, uses serialization dedup to avoid re-renders, uses bounded setTimeout not setInterval, session-scoped memory for tab switches). This is a thorough engineering documentation header explaining WHY this hook exists — preventing re-render storms on tick updates.
  - **L21–37:** Imports:
    - React primitives (`useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`).
    - `getCachedInstrumentMeta` — instrument metadata for crypto category detection.
    - `isCryptoSymbol`, `normalizeQuoteSymbolKey` — symbol classification utilities.
    - Crypto fallback constants and helpers (`CRYPTO_PROBE_DELAY_MS`, `DEFAULT_CRYPTO_FALLBACK_MAX_COUNT`, `isCryptoQuoteSymbol`, `MAIN_SYMBOL_DATA_GRACE_MS`, `resolveCatalogFallbackCryptoSymbols`, `resolveQuoteDisplayFallbackDecision`, `QuoteDisplayFallbackMode`).
    - `resolveQuoteFeedSymbols` — resolves display symbols to broker feed symbols.
    - `getCurrentLiveQuoteSnapshot`, `subscribeLiveQuoteSnapshots` — live quote store access.
  - **L39–51:** Type definition `UseQuoteCryptoFallbackParams` — Readonly parameters: `watchlistSymbols`, `watchlistFeedSymbols`, `catalogSymbols`, `active`, `sessionScopeKey`, `credentialScopeKey`, `instrumentMetaNamespace`, `dismissedSymbols`. Comments at L44–49 explain the semantics of scope keys (session scope for tab switching, credential scope for token rotation, instrument meta namespace for category lookup).
  - **L53–58:** Return type `QuoteCryptoFallbackState` — mode, displaySymbols, extraDisplaySymbols, subscriptionExtraFeedSymbols. This is what the hook returns to consumers.
  - **L60–64:** Module-level `confirmedCryptoFallbackSessions = new Set<string>()` — Session-scoped memory of confirmed crypto fallback. Comment explains it prevents re-running the 2.5s grace delay on tab switches during weekends. `MAX_CONFIRMED_FALLBACK_SESSIONS = 16` caps memory usage.
  - **L67–73:** `markSessionCryptoFallbackConfirmed` — Adds session key to the confirmed set. If set exceeds 16 entries, clears the entire set first (bounded memory pattern). The empty-string guard at L68 prevents adding invalid keys.
  - **L75–78:** `clearSessionCryptoFallbackConfirmed` — Removes a session key from the confirmed set. Same empty-string guard.
  - **L80–81:** `isSessionCryptoFallbackConfirmed` — Boolean check. Uses `Boolean(sessionScopeKey)` to guard against empty/undefined keys.
  - **L83–86:** `__resetQuoteCryptoFallbackSessionCacheForTests` — Test helper to clear the module-level session cache. Double-underscore prefix is a React/JS convention for internal test utilities.
  - **L88:** `EMPTY_SYMBOLS` — A frozen empty array. Using `Object.freeze` prevents accidental mutation and provides a stable reference for empty state returns.
  - **L90–93:** `ScopedFallbackState` type — pairs a scopeKey with the fallback state for comparison purposes.
  - **L95–102:** `serializeFallbackState` — Serializes scope + state into a string using `\x1f` (unit separator) between array elements and `\x1e` (record separator) between fields. This is used for deep equality comparison via string comparison, avoiding reference equality issues with arrays.
  - **L104–118:** JSDoc for the main hook. Parameters: `watchlistSymbols`, `watchlistFeedSymbols`, `catalogSymbols`, `active`, `sessionScopeKey`, `credentialScopeKey`, `instrumentMetaNamespace`, `dismissedSymbols`.
  - **L119–131:** `isCrypto` callback — checks if a symbol is crypto. First tries the static `isCryptoSymbol()` check, then falls back to instrument metadata lookup via `getCachedInstrumentMeta`. Uses `meta?.category ?? meta?.sector` for category resolution (L128). Dependency on `[instrumentMetaNamespace]`.
  - **L133–140:** `watchlistFeedByDisplay` useMemo — Maps watchlist display symbols to exact broker feed symbols. Falls back to the display symbol itself if no feed symbol mapping exists (`?? watchlistSymbols[i]`). This handles cases where the broker uses different naming conventions.
  - **L142–155:** `fallbackCryptoCandidates` useMemo — Pre-filters candidate crypto symbols from the catalog, respecting watchlist, dismissed symbols, max count, and the `isCrypto` predicate. Comment explains this is pre-computed to keep tick-triggered checks O(10) instead of scanning the entire broker catalog.
  - **L157–167:** `fallbackCryptoFeedByDisplay` useMemo — Resolves fallback crypto display symbols to their broker feed symbols using `resolveQuoteFeedSymbols`. Builds a Map from candidate display symbols to feed symbols.
  - **L169–181:** `monitoredFeedSymbols` useMemo — Deduplicates and combines watchlist feed symbols with fallback crypto feed symbols. Uses a `Set` for dedup via `normalizeQuoteSymbolKey`. This is the set of symbols the hook subscribes to for live updates.
  - **L183–185:** Key strings for dependency tracking: `monitoredFeedSymbolsKey`, `watchlistSymbolsKey`, `fallbackCandidatesKey`. These string keys enable reference-stability comparison in the useEffect dependency array.
  - **L187–236:** `computeCurrentState` useCallback — The core state computation function:
    - L193–199: `getSnapshot` helper resolves a display symbol to its feed symbol and gets the current live snapshot.
    - L201–212: Calls `resolveQuoteDisplayFallbackDecision` with all necessary context (watchlist, candidates, snapshot getter, grace flags, session state, dismissed symbols, max count, isCrypto predicate). This is the pure decision function from `quoteCryptoFallback.ts`.
    - L214–216: Maps decision's `subscriptionExtraSymbols` to feed symbols for subscription purposes.
    - L218–223: Constructs the `QuoteCryptoFallbackState` object.
    - L227–235: Dependency array includes all relevant references.
  - **L238–251:** `useState` for `scopedFallback` — Initial state uses `computeCurrentState(false, false)` if active, otherwise a default "main" mode state with empty extras. The scope key is stored alongside state for session-change detection.
  - **L253–255:** `lastSerializedRef` — useRef initialized with the serialized current state. Used for change detection in the useEffect.
  - **L257–409:** Main `useEffect` — The core reactive logic:
    - L258–265: `commitIfChanged` — Serializes the new state and compares with the last serialized value. Only calls `setScopedFallback` if the serialized result differs. This is the key optimization preventing unnecessary re-renders.
    - L267–284: Inactive path — When `active` is false (app backgrounded, logged out), keeps previously confirmed crypto fallback only if the session hasn't changed. Otherwise mirrors watchlist with zero subscriptions/timers. Comment at L268–270 explains the logic.
    - L287–292: Local mutable state: `cancelled` flag, `cryptoGraceElapsed`, `probeGraceElapsed`, and three timer references.
    - L294–313: Three timer cleanup functions (`clearCryptoGraceTimer`, `clearProbeGraceTimer`, `clearMainExpiryTimer`) — each null-checks before clearing.
    - L315–381: `evaluate()` function — The core evaluation logic:
      - L316: Early return if cancelled (prevents post-unmount state updates).
      - L318–321: Computes current state with grace flags.
      - L323–338: If main data IS arriving: clears session crypto fallback confirmation, resets grace flags, clears grace timers, and optionally arms a one-shot expiry timer for when the market closes. L338 calls `.unref?.()` to prevent the timer from keeping the Node.js event loop alive (useful in testing/server-side rendering).
      - L340–377: If main data is NOT arriving:
        - L341: Clears main expiry timer.
        - L343–346: If mode is `crypto_only`, marks session as confirmed and clears grace timers.
        - L347–376: Otherwise, arms two potential grace timers:
          - L350–357: Crypto grace timer (`MAIN_SYMBOL_DATA_GRACE_MS`) — starts only when crypto data has been observed, proving the backend feed is online.
          - L362–376: Probe grace timer (`CRYPTO_PROBE_DELAY_MS`) — starts when there are main symbols but no crypto data yet, allowing watchlists without crypto symbols to discover 24/7 broker crypto feeds.
      - L380: Calls `commitIfChanged` with the computed state.
    - L383: Immediate `evaluate()` call on effect mount.
    - L385–388: Subscribes to live quote snapshots for monitored feed symbols, using `evaluate` as the callback. Falls back to a no-op function if no symbols to monitor.
    - L390–396: Cleanup function — sets `cancelled = true`, clears all three timers, and unsubscribes.
    - L397–409: Dependency array includes all relevant keys and references.
  - **L411–436:** Return value computation:
    - L413: `isCurrentScope` — checks if the scoped fallback's scope key matches the current `sessionScopeKey`. Prevents leaking fallback symbols across broker/account switches "even for a single frame."
    - L414: `effectiveState` — null if scope doesn't match.
    - L416–436: `useMemo` return — If no effective state (scope mismatch), returns default "main" mode with current watchlist symbols. If mode is not `crypto_only`, mirrors `watchlistSymbols` as display symbols but preserves `subscriptionExtraFeedSymbols`. If `crypto_only`, returns the effective state directly.
    - L436: Dependency array `[effectiveState, watchlistSymbols]`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. This hook consumes data from `useLiveQuotes` (which handles the actual WebSocket/REST connections). The hook's contract is purely about symbol resolution and fallback mode determination.

- **Strengths:**
  - L258–264: Serialization-based change detection (`serializeFallbackState`) is a sophisticated pattern preventing unnecessary React re-renders by comparing deep state equality via string serialization.
  - L60–86: Session-scoped crypto fallback memory with bounded size (max 16 sessions) prevents unbounded memory growth while preserving fallback state across tab switches.
  - L88: `Object.freeze(EMPTY_SYMBOLS)` prevents accidental mutation of the empty array reference.
  - L287–396: Comprehensive cleanup in the useEffect return — all timers, subscriptions, and the cancelled flag are properly managed.
  - L315–316: The `cancelled` flag pattern prevents post-unmount state updates, a common React memory leak prevention technique.
  - L333–338: The `.unref?.()` pattern on timers is a best practice for preventing Node.js event loop retention in server-side rendering or testing contexts.
  - L119–131: Dual crypto detection (static symbol check + instrument metadata lookup) provides robust crypto classification.
  - L350–357: The crypto grace timer only starts after crypto data is actually observed, preventing premature fallback activation during normal market hours when data hasn't arrived yet.

- **Issues, Bugs & Risks:**
  - L397–409: The dependency array includes both `monitoredFeedSymbols` (array reference) AND `monitoredFeedSymbolsKey` (string). Since `monitoredFeedSymbolsKey` is derived from `monitoredFeedSymbols.join('|')`, and `monitoredFeedSymbols` is already a useMemo dependency, including the string key is redundant. More critically, `fallbackCandidatesKey` and `watchlistSymbolsKey` are included but are also derivable from their source arrays — this creates potential confusion about which dependency actually triggers re-execution.
  - L174: `if (!key || seen.has(key)) return;` — The `!key` check silently drops symbols that normalize to empty/null. This could mask bugs where symbol normalization fails. Consider logging a warning instead.
  - L271–283: The inactive path logic is complex and uses ternary operators that could be difficult to follow. The comment helps but the logic itself (checking `crypto_only` mode three times for three different fields) is fragile.
  - L350: `decision.hasActiveCryptoData` is used to gate the crypto grace timer, but `decision` is computed from `computeCurrentState` which uses `getCurrentLiveQuoteSnapshot` — if the live quote store updates between the `evaluate()` call and the `computeCurrentState` call, the decision could be stale. This is a subtle race condition inherent in the event-driven design.
  - L362: `fallbackCryptoCandidates.length > 0` guard means that if no crypto candidates exist (e.g., a broker with no crypto products), the probe timer never starts. This is correct behavior but should be documented more explicitly.
  - L436: The return useMemo dependency on `[effectiveState, watchlistSymbols]` could cause unnecessary re-computation if `effectiveState` reference changes without actual content changes. The `isCurrentScope` check at L413 helps mitigate this but doesn't eliminate the dependency chain.
  - General: The hook is complex (400+ lines) with multiple interacting grace timers and session-level state. Testing this thoroughly would require careful mocking of both the live quote store and the instrument metadata system.

- **Recommended Changes & Improvements:**
  - Simplify the dependency array at L397–409 by removing redundant keys (`monitoredFeedSymbolsKey`, `fallbackCandidatesKey`, `watchlistSymbolsKey`) if their source arrays are already included, or document why both are needed.
  - Add defensive logging at L174 when `normalizeQuoteSymbolKey` returns an empty string, to help debug symbol normalization issues.
  - Extract the inactive path logic (L271–283) into a separate helper function for readability and testability.
  - Consider adding a `useRef` for `cryptoGraceElapsed` and `probeGraceElapsed` instead of local variables within the useEffect closure, to make the grace state more explicit and debuggable.
  - Add inline comments explaining the relationship between `CRYPTO_PROBE_DELAY_MS` and `MAIN_SYMBOL_DATA_GRACE_MS` constants (how they interact with the fallback decision tree).
  - Consider adding a maximum iteration guard on the `evaluate()` function to prevent infinite timer loops if the decision logic has a bug that repeatedly schedules timers.


---
<!-- chunk:m12-c036 in=4378 out=6479 verified=true -->

## `src/features/quotes/useWatchlistCandleVolumeBackfill.ts` (Lines 1–264 of 264)

- **Purpose:** This is a React hook (`useWatchlistCandleVolumeBackfill`) that backfills trading volume data for watchlist symbols. When broker WebSocket ticks (`/ws/feed`) and REST quote snapshots (`/quotes`) omit volume fields (showing "Vol: --" on the Quotes screen), this hook performs a one-shot D1 (daily) candle backfill from the broker's candle history endpoints and ingests the extracted volume into `useLiveQuotes` so Quotes cards can display real volume. It operates in both logged-in broker sessions and public demo sessions, gating execution on component focus (`active`) and resolving a composite scope key to prevent redundant work across session boundaries.

- **Why We Use It:** Broker APIs frequently omit the `volume` field from real-time tick streams and quote snapshot payloads, particularly in demo/public environments. Without this backfill, the Quotes screen displays "Vol: --" for every instrument, degrading user experience. The D1 candle endpoint is a secondary data source that reliably carries `tick_volume`, `real_volume`, or `volume`. This hook exists as a focused, session-aware fallback that runs exactly once per symbol per session scope, avoiding polling loops, and uses concurrency-limited parallel workers to minimize latency while respecting abort/unmount boundaries. It is consumed by the Quotes screen component tree, which passes the current watchlist symbols array and focus state.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–13:** File header comment block. Describes the problem (broker WS/REST ticks omitting volume), the solution (D1 candle backfill), the mechanism (focus-gated, session-scoped, one-shot), and the outcome (real volume on Quotes cards in both logged-in and public demo sessions). This documents the motivation for the entire module.

  - **L15:** Imports `useEffect` from React — the sole React primitive used; this is a side-effect-only hook with no state rendering responsibility.

  - **L16–19:** Imports `getOrrnnDemoPublicCandles` and `ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE` from the public demo market API module. These are used for the public demo branch of the backfill, fetching D1 candles for symbols without authentication.

  - **L20:** Imports `getCandleHistory` from the domain candle API module — the authenticated broker candle history endpoint used for non-public (logged-in) sessions.

  - **L21:** Imports `normalizeHistoryCandle` — normalizes raw candle data from the broker API into a canonical shape with standardized `volume`/`tickVolume`/`realVolume` fields.

  - **L22:** Imports `candleMemoryCache` — an in-memory cache of previously fetched candle data. Used for the "fast path" at L155–162 where D1 candles are already warm and no network request is needed.

  - **L23:** Imports `normalizeQuoteSymbolKey` — normalizes symbol strings (e.g., trimming whitespace, uppercasing) for consistent Set lookups in `attemptedSymbols`.

  - **L24–28:** Imports `captureActiveBrokerSession`, `captureActiveBrokerSessionOwnerStamp`, and `isActiveBrokerSessionOwnerStampCurrent` from the active broker session state module. These capture and validate the current authenticated broker session, used in the non-public-demo branch to ensure the session hasn't changed mid-backfill.

  - **L29:** Imports `getPublicBrokerContext` and `isPublicBrokerContextCurrent` from the public broker context state module. These manage the public demo broker context and validate it hasn't been invalidated during async operations.

  - **L30–33:** Imports `getCurrentLiveQuoteSnapshot` and `ingestLiveQuoteVolumeUpdate` from `useLiveQuotes`. The former reads current quote state to check if volume is already available; the latter writes backfilled volume into the live quote store.

  - **L35–36:** Comment explaining the rationale for the delay constant. Direct WS ticks and REST `/quotes` calls may resolve within ~600ms; this delay lets them complete before the backfill runs, avoiding redundant volume fetches for symbols that already received volume from the primary source.

  - **L37:** `CANDLE_VOLUME_BACKFILL_DELAY_MS = 600` — the delay in milliseconds before starting the backfill. Chosen to give primary data sources a "head start."

  - **L38:** `CANDLE_VOLUME_BACKFILL_CONCURRENCY = 4` — maximum number of concurrent parallel candle-fetching workers. Limits parallel network requests to avoid overwhelming the broker API.

  - **L39:** `CANDLE_VOLUME_BACKFILL_MAX_SYMBOLS = 24` — hard cap on how many symbols are backfilled per invocation. Prevents runaway processing on very large watchlists.

  - **L41–42:** Comment explaining the module-scoped deduplication tracking. `(scopeKey|SYMBOL)` pairs are tracked so each symbol is queried at most once per active broker session scope, preventing redundant API calls.

  - **L43:** `let attemptedScopeKey = ''` — module-level variable tracking the current scope. When the scope changes (e.g., user logs in, switches credentials), the attempted set is cleared to allow re-backfill.

  - **L44:** `const attemptedSymbols = new Set<string>()` — module-level Set of cleaned symbol keys that have already been backfilled in the current scope.

  - **L46–58:** `resolveBackfillScopeKey` function. For public demo mode: constructs a scope key from `ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE` + `publicContext.cacheNamespace`. For authenticated mode: constructs a composite key from `owner.cacheNamespace` + `owner.credentialGeneration` + `owner.credentialIdentity`. Returns empty string if the context/session is unavailable, which causes the caller to bail early. This scoping ensures the backfill state resets when the broker session changes.

  - **L47–51:** Public demo branch: gets public broker context, returns a namespaced scope key or empty string if context is null.

  - **L54–57:** Authenticated branch: captures the owner stamp and returns a composite key incorporating cache namespace, credential generation, and credential identity. This uniquely identifies the broker session.

  - **L60–65:** `syncAttemptedScope` function. If the incoming `scopeKey` differs from the stored `attemptedScopeKey`, it updates the stored key and clears the `attemptedSymbols` set. This ensures that a session change (new login, credential refresh) resets the deduplication state.

  - **L67–75:** `hasPositiveBackendVolume` function. Checks if a symbol already has a positive, finite numeric volume from a backend source in the live quote snapshot. This is the guard that prevents unnecessary backfill for symbols that already received volume from WS ticks or REST snapshots.

  - **L68:** Gets the current live quote snapshot for the given symbol.

  - **L69–74:** Returns true only if: volume source is `'backend'`, volume is a number type, is finite, and is strictly greater than 0. This triple-check prevents false positives from null/undefined/NaN/zero values.

  - **L77–99:** `extractLatestCandleVolume` function. Accepts a candle object with optional `volume`, `tickVolume`, or `realVolume` fields. Returns a normalized object containing only the valid volume fields, or null if none are present.

  - **L80:** Early return null if candle is null/undefined.

  - **L81–84:** Computes `hasVolume` by checking three conditions OR'd together: `volume` is a finite number ≥ 0, OR `tickVolume` is a finite number ≥ 0, OR `realVolume` is a finite number ≥ 0. This handles broker APIs that use different field names for volume.

  - **L86:** If no volume field is valid, returns null.

  - **L88–98:** Constructs the return object using conditional spreads. Each of `volume`, `tickVolume`, `realVolume` is conditionally included only if it is a valid, finite, non-negative number. This avoids spreading undefined/null values and ensures the downstream `ingestLiveQuoteVolumeUpdate` receives only clean data.

  - **L101–104:** JSDoc comment for the exported hook. States the hook is "one-shot, focus-gated, D1 candle volume backfill" that "never invents prices, never polls on a timer, and respects session boundaries."

  - **L105–109:** Hook signature: accepts `symbols` (readonly string array of watchlist symbols), `active` (boolean for component focus state), and `isPublicDemoMarket` (boolean distinguishing public demo from authenticated broker sessions).

  - **L110:** `symbolsKey = symbols.join('|')` — creates a string key from the symbols array for use in the `useEffect` dependency array. This is necessary because array references change on every render even if contents are identical; the joined string provides referential stability.

  - **L112:** `useEffect` begins. Dependencies at L262 are `[active, isPublicDemoMarket, symbolsKey]`.

  - **L113–115:** Early return guard: if the hook is not active (component is blurred/unfocused) or the symbols array is empty, exit immediately. No backfill is attempted.

  - **L117:** Resolves the scope key using `resolveBackfillScopeKey(isPublicDemoMarket)`.

  - **L118–120:** If scope key is empty (no valid session context), bail early. This prevents backfill when the broker session is unavailable.

  - **L122:** `syncAttemptedScope(scopeKey)` — resets the attempted symbols set if the scope has changed.

  - **L124:** `let cancelled = false` — cancellation flag for the async backfill operation. Set to true in the cleanup function.

  - **L125:** `const abortController = new AbortController()` — creates an abort controller for cancelling in-flight fetch requests when the component unmounts or dependencies change.

  - **L127:** `const runBackfill = async () => {` — the main async backfill function definition.

  - **L128–130:** Guard check: if `cancelled` is true or the scope key has changed since the effect started (checked by re-resolving the scope key), bail immediately. This handles race conditions where the session changes between effect scheduling and execution.

  - **L132:** `const publicContext = isPublicDemoMarket ? getPublicBrokerContext() : null` — captures the public broker context for public demo mode, or null for authenticated mode.

  - **L133:** `const authCapture = isPublicDemoMarket ? null : captureActiveBrokerSession()` — captures the active broker session for authenticated mode, or null for public demo.

  - **L134:** `const authOwner = isPublicDemoMarket ? null : captureActiveBrokerSessionOwnerStamp()` — captures the owner stamp for authenticated mode, or null for public demo.

  - **L136–138:** Validation guard using a ternary expression. For public demo: checks `publicContext` exists. For authenticated: checks both `authCapture` and `authOwner` exist. If any required context is missing, bail early. This prevents fetching candles without valid session credentials.

  - **L140:** `const pendingSymbols: string[] = []` — accumulator for symbols that need network-based candle fetching.

  - **L142:** `for (const rawSymbol of symbols)` — iterates over all watchlist symbols.

  - **L143:** `const cleanSymbol = normalizeQuoteSymbolKey(rawSymbol)` — normalizes the symbol for consistent Set deduplication.

  - **L144–146:** If the normalized symbol is empty or already in the `attemptedSymbols` set, skip. This prevents re-processing symbols that were already handled in a previous effect invocation within the same scope.

  - **L148–151:** If the symbol already has positive backend volume (from WS ticks or REST snapshots), add it to `attemptedSymbols` and skip — no backfill needed.

  - **L153–154:** Comment: "Fast path: if today's D1 candle is already warm in memory cache, apply its backend volume immediately without any network request."

  - **L155:** `const cachedDaily = candleMemoryCache.get(rawSymbol, 'D1')` — attempts to retrieve D1 candle data from the in-memory cache. This avoids a network request if the candle data was previously fetched (e.g., by a chart view).

  - **L156:** `const cachedLatest = cachedDaily[cachedDaily.length - 1]` — gets the last (most recent) candle from the cached array.

  - **L157:** `const cachedVolume = extractLatestCandleVolume(cachedLatest)` — extracts valid volume fields from the cached candle.

  - **L158:** `if (cachedVolume && (cachedVolume.volume ?? 0) > 0)` — checks that the extracted volume exists and is positive. Note: only checks `volume` field, not `tickVolume`/`realVolume`.

  - **L159:** `ingestLiveQuoteVolumeUpdate(rawSymbol, cachedVolume, { preferHigher: true })` — applies the cached volume to the live quote store with `preferHigher` semantics to avoid overwriting a higher existing value.

  - **L160:** Adds the symbol to `attemptedSymbols` — marks it as processed.

  - **L161:** `continue` — skips to the next symbol.

  - **L164:** `pendingSymbols.push(rawSymbol)` — adds the symbol to the list of symbols requiring network fetching.

  - **L165–167:** `if (pendingSymbols.length >= CANDLE_VOLUME_BACKFILL_MAX_SYMBOLS) { break; }` — caps the number of symbols at 24 to prevent runaway processing on large watchlists.

  - **L170–172:** If no symbols need network fetching (all were resolved from cache or already had volume), return early — no further work needed.

  - **L174–181:** `isScopeStillCurrent` helper function. Checks `cancelled` flag, then validates the appropriate session context based on mode. For public demo: validates `publicContext` via `isPublicBrokerContextCurrent`. For authenticated: validates `authOwner` via `isActiveBrokerSessionOwnerStampCurrent`. This re-validation before each network fetch catches session changes that occurred during concurrent operations.

  - **L183:** `let cursor = 0` — shared cursor for the concurrent worker pool. Multiple workers increment this to claim different symbols.

  - **L184:** `const worker = async () => {` — worker function definition for the concurrent fetching pool.

  - **L185:** `while (cursor < pendingSymbols.length && isScopeStillCurrent())` — loop condition: process next symbol if cursor hasn't exhausted the list and the session is still valid. The `isScopeStillCurrent()` check inside the loop body ensures we stop processing if the session changes mid-flight.

  - **L186:** `const targetSymbol = pendingSymbols[cursor++]` — claims the next symbol by incrementing the cursor. This is the worker's share of work.

  - **L187:** `const cleanKey = normalizeQuoteSymbolKey(targetSymbol)` — normalizes the target symbol for deduplication checking.

  - **L188–190:** If the cleaned key is empty or already in `attemptedSymbols`, skip. This provides a second deduplication check inside the worker loop (in case the symbol was processed by the initial scan or another worker).

  - **L192:** `attemptedSymbols.add(cleanKey)` — marks the symbol as attempted before fetching, preventing duplicate fetches across concurrent workers.

  - **L193–195:** Double-checks `hasPositiveBackendVolume(targetSymbol)` — volume may have arrived between the initial scan and this worker's execution. If volume is now available, skip the fetch.

  - **L197:** `try {` — wraps the fetch logic in a try-catch block.

  - **L198:** `let latestVolume: { volume?: number; tickVolume?: number; realVolume?: number } | null = null` — declares the variable to hold extracted volume data.

  - **L200:** `if (isPublicDemoMarket)` — branches for public demo mode.

  - **L201–202:** Comment: "Fetch 2 daily bars so if the newly opened UTC day bar has synthetic volume=0, we still pick the most recent bar with positive volume."

  - **L203–208:** `await getOrrnnDemoPublicCandles(targetSymbol, '1d', 2, abortController.signal)` — fetches up to 2 daily candles from the public demo API. The `abortController.signal` enables cancellation on unmount.

  - **L209–216:** Iterates candles in reverse order (most recent first). For each candle, normalizes it via `normalizeHistoryCandle`, then extracts volume via `extractLatestCandleVolume`. If a candidate with valid volume is found, assigns it to `latestVolume` and breaks. This reverse iteration ensures the most recent non-zero volume is used, handling the edge case of a new day's synthetic zero-volume bar.

  - **L217:** `else if (authCapture)` — authenticated branch. Uses the captured auth session.

  - **L218–226:** `await getCandleHistory(targetSymbol, 'D1', 2, { cacheNamespace: authCapture.session.cacheNamespace, signal: abortController.signal })` — fetches candle history for authenticated broker sessions, using the captured session's cache namespace and abort signal.

  - **L227:** `latestVolume = extractLatestCandleVolume(res.currentCandle ?? null)` — first tries to extract volume from the current candle in the response. The `?? null` handles the case where `currentCandle` is undefined.

  - **L228–236:** If `currentCandle` volume extraction fails (null result), falls back to iterating `res.candles` in reverse to find a candle with valid volume. Same reverse-iteration pattern as the public demo branch for consistency.

  - **L237:** Closes the if/else-if chain.

  - **L239–241:** `if (latestVolume && isScopeStillCurrent())` — final guard before ingesting. Checks both that volume was extracted and the session is still valid. Then calls `ingestLiveQuoteVolumeUpdate(targetSymbol, latestVolume, { preferHigher: true })` to apply the volume to the live quote store.

  - **L242–244:** Empty catch block with comment: "Expected when offline, aborted on blur/unmount, or unsupported symbol." Silently swallows errors since backfill is best-effort — failure to fetch volume is not a critical error.

  - **L245:** `}` — closes the worker's while loop.

  - **L246:** `}` — closes the worker function.

  - **L248:** `const workerCount = Math.min(CANDLE_VOLUME_BACKFILL_CONCURRENCY, pendingSymbols.length)` — computes the actual number of concurrent workers. Uses `min` of the concurrency limit (4) and the number of pending symbols to avoid spawning unnecessary workers.

  - **L249:** `await Promise.all(Array.from({ length: workerCount }, () => worker()))` — spawns `workerCount` concurrent workers and awaits all of them completing. Each worker processes symbols sequentially via the shared cursor, but multiple workers run in parallel.

  - **L250:** `}` — closes `runBackfill`.

  - **L252–254:** `const timer = setTimeout(() => { void runBackfill(); }, CANDLE_VOLUME_BACKFILL_DELAY_MS)` — schedules the backfill with a 600ms delay. The `void` operator discards the returned promise since we don't need to await it at this level.

  - **L255:** `(timer as { unref?: () => void }).unref?.()` — Node.js-only optimization. Calls `unref()` on the timer so it doesn't prevent process exit in Node.js environments (e.g., SSR, testing). The optional chaining and type assertion handle environments where `unref` doesn't exist (browser React Native).

  - **L257–261:** Cleanup function returned by `useEffect`. Sets `cancelled = true`, clears the timeout to prevent the backfill from starting after cleanup, and aborts the abort controller to cancel any in-flight fetch requests.

  - **L262:** Dependency array: `[active, isPublicDemoMarket, symbolsKey]`. The effect re-runs when focus state changes, demo/auth mode changes, or the watchlist symbols change.

  - **L263–264:** Closing brace of the hook function and end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **`getOrrnnDemoPublicCandles(targetSymbol, '1d', 2, abortController.signal)`** — Public demo candle endpoint. Parameters: symbol, interval `'1d'`, count `2`. Returns `{ candles: [...] }` array of raw candle objects. Each candle may have `volume`, `tickVolume`, `realVolume` fields.
  - **`getCandleHistory(targetSymbol, 'D1', 2, { cacheNamespace, signal })`** — Authenticated broker candle endpoint. Parameters: symbol, interval `'D1'`, count `2`, options with `cacheNamespace` and abort signal. Returns `{ currentCandle, candles: [...] }`.
  - No direct URL construction visible in this file — URLs are abstracted behind the imported API functions.
  - No WebSocket events defined in this file — consumed indirectly via `getCurrentLiveQuoteSnapshot`.
  - No binary TCP opcodes in this slice.

- **Strengths:**
  - **L37–39:** Well-chosen constants with clear naming and rationale for delay (600ms), concurrency (4), and max symbols (24).
  - **L46–58:** Sophisticated scope key resolution that handles both public demo and authenticated broker sessions with composite keys.
  - **L60–65:** Clean scope synchronization that properly resets deduplication state on session changes.
  - **L67–75:** Triple-validated volume check (`backend` source, `number` type, `isFinite`, `> 0`) prevents false positives.
  - **L77–99:** Robust volume extraction handling three different broker API volume field naming conventions (`volume`, `tickVolume`, `realVolume`).
  - **L124–125:** Proper cancellation and abort controller pattern for clean resource management.
  - **L128–130:** Double scope-check guard at the beginning of `runBackfill` catches race conditions between effect scheduling and execution.
  - **L153–162:** "Fast path" optimization using the in-memory candle cache avoids unnecessary network requests.
  - **L165–167:** Hard cap of 24 symbols prevents runaway processing.
  - **L174–181:** `isScopeStillCurrent()` re-validates session state before each worker iteration, catching mid-flight session changes.
  - **L183–249:** Concurrent worker pool pattern with shared cursor enables parallel processing while bounding concurrency.
  - **L209–216:** Reverse iteration of candles handles the edge case of new-day synthetic zero-volume bars gracefully.
  - **L255:** `unref()` call prevents Node.js process hanging in SSR/testing environments.
  - **L257–261:** Comprehensive cleanup function properly cancels all pending operations.

- **Issues, Bugs & Risks:**
  - **L158:** Inconsistency in cache fast-path volume check: `(cachedVolume.volume ?? 0) > 0` only checks the `volume` field, but `extractLatestCandleVolume` can return objects with only `tickVolume` or only `realVolume` (e.g., `{ tickVolume: 100 }`). In that case, `cachedVolume.volume` is `undefined`, `undefined ?? 0` is `0`, and the condition fails — the cached volume would not be applied even though valid volume exists. This is a **bug** where the cache fast-path silently skips valid volume from `tickVolume`/`realVolume` sources. The same check is not applied in the network fetch branch (L209–216), which correctly accepts any extracted candidate.
  - **L148:** `hasPositiveBackendVolume(rawSymbol)` uses the raw symbol, but `attemptedSymbols` stores `cleanSymbol`. At L144, `cleanSymbol` is added to the set, but L148 checks `rawSymbol` — these could differ if normalization trims whitespace or changes case. This means a symbol could be added to `attemptedSymbols` under one key but checked under another, leading to duplicate processing.
  - **L193:** Same issue at L193: `hasPositiveBackendVolume(targetSymbol)` uses the raw symbol while `attemptedSymbols` at L192 stores the `cleanKey`. The inconsistency between raw and cleaned symbol keys could cause redundant processing.
  - **L43–44:** Module-level mutable state (`attemptedScopeKey`, `attemptedSymbols`) is shared across all instances of the hook. If two instances of `useWatchlistCandleVolumeBackfill` mount simultaneously (e.g., in different screens), they would share the same deduplication set, potentially causing incorrect behavior where one instance's symbols block another instance's processing.
  - **L136:** Complex ternary in a guard clause (`isPublicDemoMarket ? !publicContext : !authCapture || !authOwner`) is hard to read and verify. The operator precedence of `!` vs `||` is correct here (`(!authCapture) || (!authOwner)`), but the expression is dense and error-prone for maintenance.
  - **L242:** Empty catch block swallows all errors silently. While the comment explains this is intentional for offline/unmount scenarios, it also swallows unexpected errors (e.g., programming bugs in `normalizeHistoryCandle`, JSON parse errors) that should ideally be logged in development mode.
  - **L110:** `symbolsKey = symbols.join('|')` — if a symbol string contains `|`, the join would create ambiguous keys. While unlikely in practice (symbol names rarely contain pipe characters), this is a theoretical collision risk.
  - **L255:** The `unref` type assertion `(timer as { unref?: () => void }).unref?.()` is a Node.js-specific pattern applied in what appears to be a React Native context. In React Native, `setTimeout` returns a number (not a Node.js `Timeout` object), so `unref` would be `undefined` and the optional chaining would silently skip it. This is functionally correct but the type assertion is misleading.

- **Recommended Changes & Improvements:**
  - **L158:** Fix the cache fast-path volume check to be consistent with `extractLatestCandleVolume`'s output shape. Change `(cachedVolume.volume ?? 0) > 0` to check all three fields: `((cachedVolume.volume ?? 0) > 0 || (cachedVolume.tickVolume ?? 0) > 0 || (cachedVolume.realVolume ?? 0) > 0)` or restructure to check if any valid volume exists.
  - **L148 and L193:** Ensure `hasPositiveBackendVolume` is called with the same symbol representation used for `attemptedSymbols` keys. Either normalize before calling `hasPositiveBackendVolume`, or document that the function handles both raw and clean symbols.
  - **L43–44:** Consider moving `attemptedScopeKey` and `attemptedSymbols` into the hook's closure scope (e.g., `useRef`) instead of module-level state, to avoid cross-instance interference if multiple instances mount simultaneously.
  - **L136:** Decompose the complex ternary guard into two separate if-blocks for readability:
    ```ts
    if (isPublicDemoMarket && !publicContext) return;
    if (!isPublicDemoMarket && (!authCapture || !authOwner)) return;
    ```
  - **L242:** Add development-mode logging to the catch block: `if (__DEV__) console.warn(...)`, or at minimum log the error type for debugging unexpected failures.
  - **L110:** Consider using a collision-resistant join separator (e.g., `\0` or a UUID-based separator) or a hash function if symbol names could theoretically contain `|`.
  - **L255:** Add a comment clarifying that `unref` is a no-op in React Native/browser environments and is only meaningful in Node.js SSR/testing contexts.
