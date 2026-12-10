# Feature: Bar Replay Engine & Simulated Broker (src/features/bar-replay/)

- **Module ID:** `m17` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `33` files · `12,876` lines · `418.4 KB` · `26` chunks
- **Qwen 4 Tokens Used:** `320,432` (Input: `192,184`, Output: `128,248`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m17-c001 in=6683 out=4221 verified=true -->

## `src/features/bar-replay/abortError.ts` (Lines 1–25 of 25)
- **Purpose:** Provides Hermes-safe abort error creation and detection utilities. These helpers avoid reliance on `DOMException`, which is not guaranteed in React Native's Hermes runtime, by constructing standard `Error` instances with `name = 'AbortError'`. This is critical for the Bar Replay engine's cancellation mechanism.
- **Why We Use It:** React Native's Hermes engine lacks `DOMException`, so native browser patterns like `new DOMException('msg', 'AbortError')` throw runtime errors. This module provides a cross-runtime-safe abstraction for creating and identifying abort signals, which is essential for cancelling long-running replay playback operations (e.g., stopping a 30x-speed replay mid-session). The `isAbortError` guard is used in catch blocks throughout the feature to distinguish intentional cancellations from real failures.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–6:** JSDoc block comment explaining the Hermes constraint: Hermes does not guarantee a global `DOMException` constructor, so abort errors must be standard `Error` instances with `name = 'AbortError'`. This documents the engineering rationale for the entire module.
  - **L8–12:** `createAbortError(message = 'Aborted')` — Creates a standard `Error` instance with a default message of `'Aborted'` and sets `err.name = 'AbortError'`. This is the canonical way to create an abort error in Hermes-safe code. The default parameter allows callers to customize the message while maintaining a consistent `name` property.
  - **L14–24:** `isAbortError(error: unknown)` — Type guard that checks whether an unknown error is an abort error. L15: Guards against null/undefined or non-object types. L16: Casts to a loose structural type `{ name?: unknown; code?: unknown; message?: unknown }` to avoid assumptions about the exact error shape. L17–18: Checks `name === 'AbortError'` (our own convention) OR `code === 'ABORT_ERR'` (Node.js `AbortController` convention, for cross-platform compatibility). L20–21: As a fallback, checks if `message.toLowerCase() === 'aborted'` — this is a defensive heuristic for error objects from other libraries that may not set `name` or `code`. L23: Returns `false` as the default for non-abort errors.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** 
  - L17: Dual-check (`name === 'AbortError'` OR `code === 'ABORT_ERR'`) provides robust cross-platform detection.
  - L20–21: The message-based fallback is a pragmatic heuristic that catches edge cases from third-party libraries.
  - L16: The structural cast with optional properties avoids TypeScript strict-mode failures when inspecting unknown errors.
- **Issues, Bugs & Risks:** 
  - L20: The message-based fallback (`'aborted'` lowercase match) could produce false positives if a non-abort error happens to have a message of exactly `"aborted"` (e.g., a network error message). This is an unlikely but theoretically possible edge case.
  - L16: The `as` cast bypasses type safety — if `error` is e.g. a string, the property accesses `maybe.name` etc. would be `undefined` rather than causing an error, which is handled gracefully by the subsequent checks.
- **Recommended Changes & Improvements:** 
  - Consider adding an optional `Symbol.for('nodejs.writableAborted')` or `AbortSignal`-related check for forward compatibility with future polyfills.
  - The message-based fallback on L20 could be narrowed by also requiring `maybe.name === undefined && maybe.code === undefined` to reduce false-positive risk.

---

## `src/features/bar-replay/aggregation.ts` (Lines 1–421 of 421)
- **Purpose:** Core Bar Replay aggregation engine providing candle validation, timeframe resolution, zero-future-leak clamping, full rebuild aggregation, and O(k) incremental aggregation. This is the mathematical heart of the replay system — it takes base-timeframe bars (M1 or D1) and either fully rebuilds or incrementally merges them into target-timeframe candles (e.g., M5, H1, D1) up to a strictly enforced cursor position, preventing any future data leakage during playback.
- **Why We Use It:** The Bar Replay feature needs to simulate historical playback across multiple timeframes without peeking into future data. This module enforces the "zero future leak" invariant that is critical for fair replay simulation. It provides both full-rebuild (for initial load) and incremental (for high-speed tick-by-tick playback at 10x/30x) aggregation strategies. Callers include the replay controller and UI components that display aggregated candlestick charts during replay.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–4:** Module-level JSDoc summarizing the file's responsibilities: validators, update-interval resolver, zero-future-leak clamping, OHLC repair, full rebuild aggregation, and O(k) incremental aggregation.
  - **L6–12:** Imports `getTimeframePeriodSeconds` and `TIMEFRAME_SECONDS` from `./timeframeBoundary`, and type imports for `ReplayBaseTimeframe`, `ReplayCandle`, `ReplayTimeframe`, and `ReplayUpdateInterval`. The type imports define the candle structure and timeframe enums used throughout the module.
  - **L14–25:** `UPDATE_INTERVAL_SECONDS` — A `Readonly<Record>` mapping each non-`auto` update interval to its equivalent seconds: M1=60, M3=180, M5=300, M15=900, M30=1800, H1=3600, H4=14400, D1=86400. Uses underscore numeric separators for readability. The `Exclude<ReplayUpdateInterval, 'auto'>` type constraint ensures only concrete intervals are mapped.
  - **L27–36:** `ORDERED_UPDATE_INTERVALS` — A readonly array of all concrete update intervals in ascending time order: `['M1','M3','M5','M15','M30','H1','H4','D1']`. The `as const` assertion preserves the tuple type for compile-time checks.
  - **L38–45:** `UNSUPPORTED_NON_TIME_CHART_TYPES` — A `Set<string>` of chart types that should be rejected for replay: renko, kagi, point_and_figure, pnf, line_break, range. These are non-time-based chart types where bar replay semantics don't apply (they use price-based, not time-based bucketing).
  - **L47–58:** `SUPPORTED_CHART_TYPES` — A `Set<string>` of chart types that work with replay: candlestick, candles, bar, bars, line, area, hollow_candlestick, hollow, heikin_ashi. The comment on L47 explains it supports both canonical WebTerminal names and mobile ChartVisualType aliases.
  - **L60–61:** `FORMULA_SYMBOL_PATTERN` — Regex `/[+\-*/=()\s]/` detecting spread/formula symbols (e.g., symbols with arithmetic operators). `VALID_SYMBOL_PATTERN` — Regex `/^[A-Za-z0-9._#]+$/` allowing only alphanumeric, dot, underscore, and hash characters.
  - **L63–70:** `isChartTypeSupportedForReplay(chartType)` — Normalizes chartType via `trim().toLowerCase()`, rejects empty strings and unsupported non-time chart types, then checks against the supported set. Returns `false` for non-string input.
  - **L72–78:** `isSymbolSupportedForReplay(symbol)` — Validates symbol length (1–32 chars), rejects formula/spread symbols via `FORMULA_SYMBOL_PATTERN`, then validates against `VALID_SYMBOL_PATTERN`. This prevents spread betting symbols or formula-based instruments from being used in replay.
  - **L80–85:** `isTimeframeSupportedForReplay(timeframe)` — Type guard using `hasOwnProperty.call(TIMEFRAME_SECONDS, timeframe)` to check if a timeframe string is a known, valid timeframe constant.
  - **L87–102:** `getReplayUnsupportedReason(params)` — Diagnostic function that returns a human-readable reason string if any validation fails (symbol, chart type, or timeframe), or `null` if replay is supported. The parameter object bundles all three fields for a single diagnostic call.
  - **L104–106:** `getReplayBaseTimeframe(timeframe)` — Returns `'D1'` for weekly (`W1`) or monthly (`MN`) timeframes, otherwise `'M1'`. This determines the base granularity from which aggregation starts.
  - **L108–131:** `getSupportedUpdateIntervals(chartTimeframes)` — Returns available update intervals for a set of chart timeframes. L111–113: Returns `['auto','M1']` for empty/null input. L114–116: If any timeframe is W1 or MN, only `['D1']` is available. L118–122: Computes the minimum timeframe seconds across all inputs. L124–128: Filters `ORDERED_UPDATE_INTERVALS` to those that are ≤ minTfSec AND evenly divide all chart timeframe seconds. L130: Always prepends `'auto'` and falls back to `['M1']` if no concrete intervals qualify.
  - **L133–149:** `resolveUpdateIntervalSeconds(interval, chartTimeframe)` — Resolves the actual interval in seconds. L137–139: W1/MN always use D1. L141–142: `'auto'` uses the chart's own timeframe seconds. L144–148: Validates the candidate interval is finite, ≤ chartSec, and evenly divides chartSec; falls back to chartSec if invalid. This prevents invalid sub-splits.
  - **L151–179:** `formatUpdateIntervalLabel(interval, chartTimeframe)` — Converts interval enum to display string (e.g., `'M5'` → `'5m'`). Uses a switch statement for all 8 concrete intervals, with W1/MN returning `'1D'` and auto falling through to the effective interval.
  - **L181–184:** `finiteVolume(value: unknown)` — Private helper that coerces a value to a finite non-negative number, defaulting to `0`. Prevents NaN or negative volumes in candles.
  - **L186–202:** `repairCandleOhlc(candle)` — Ensures OHLC bounds are correct: `high = Math.max(open, high, low, close)`, `low = Math.min(open, high, low, close)`. Floors the time, sanitizes volume via `finiteVolume`, and conditionally includes optional fields (tickVolume, realVolume, closed) only if they exist on the source candle. This is critical for data integrity.
  - **L204–213:** `isValidOhlcBar(bar)` — Type guard checking that a bar is truthy and has finite `time`, `open`, `high`, `low`, `close`. Uses non-null assertions (`bar!`) after the `Boolean(bar)` check. This guards against corrupted or incomplete candle data from the backend.
  - **L215–246:** `clampCandlesToCursor(candles, cursorSec, countBack?)` — The zero-future-leak enforcement function. L224–226: Early returns `[]` for invalid inputs. L227: Floors cursorSec. L228–236: Uses a `Map<number, ReplayCandle>` keyed by floored time — later entries with the same timestamp overwrite earlier ones (last-write-wins deduplication), and bars exceeding `safeCursor` are strictly excluded. L238: Sorts ascending by time. L239–244: If `countBack` is specified, returns only the last `cap` entries (tail slice). L245: Returns full deduped array if no countBack.
  - **L248–306:** `aggregateBaseBarsUpToCursor(baseBars, targetTimeframe, cursorSec, boundaryOffsetSeconds)` — Full rebuild aggregation. L258–260: Clamps base bars to cursor. L262–267: M1 target is a pass-through with `closed` set based on whether `bar.time < safeCursor`. L269–301: For higher timeframes, buckets bars by `period.startTime` from `getTimeframePeriodSeconds`. First bar in a bucket seeds open/high/low/close/volume. Subsequent bars update high/low/close/volume (standard OHLC aggregation). L273: `isClosed` is determined by `period.closeTime <= safeCursor`. L303–305: Results sorted by time and repaired via `repairCandleOhlc`.
  - **L308–312:** `IncrementalAggregationResult` interface — Contains `candles` (the full array), `changedBars` (only bars modified in this step), and `appended` flag (whether new bars were added). Used by the incremental API to enable efficient diff-based UI updates.
  - **L314–400:** `applyIncrementalBaseBarsInPlace(targetCandles, stepBaseBars, targetTimeframe, cursorSec, boundaryOffsetSeconds)` — O(k) incremental aggregation that mutates `targetCandles` in place. L326–334: Clamps step bars; returns unchanged result if empty. L336–337: Tracks changes via `changedByTime` Map and `appended` flag. L339–392: For each step bar, computes bucket time (null period for M1, full period for others). L351–371: If last bar's time equals bucket time, merges (high=max, low=min, close=replace, volumes accumulate). L372–391: If bucket time is beyond last bar, seals the previous unclosed bar (L373–377) and creates a new candle via `repairCandleOhlc` (L378–388), pushes it, and marks `appended = true`. L395–399: Returns the mutated candles, sorted changed bars, and appended flag.
  - **L402–420:** `applyIncrementalBaseBars(existingChartBars, ...)` — Pure (non-mutating) wrapper that calls `applyIncrementalBaseBarsInPlace` with a shallow copy (`existingChartBars.slice()`). This provides a safe API for callers who don't want to manage mutation themselves.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module operates purely on in-memory candle data structures. However, the `ReplayCandle` type (imported from `./types`) is expected to match the backend's candle response schema, including fields: `time`, `open`, `high`, `low`, `close`, `volume`, optional `tickVolume`, `realVolume`, `closed`.
- **Strengths:** 
  - L215–246: The `clampCandlesToCursor` function is the core zero-future-leak guarantee, using Map-based deduplication (last-write-wins) which correctly handles overlapping data from the backend.
  - L181–184: The `finiteVolume` helper defensively handles NaN, undefined, and negative values, preventing corrupted data from propagating.
  - L314–400: The in-place incremental aggregation is explicitly designed for high-speed playback performance (10x/30x), avoiding the cost of cloning thousands of historical bars on every tick.
  - L308–312: The `IncrementalAggregationResult` with `changedBars` enables efficient UI diffing rather than full re-renders.
  - L38–45, L48–58: Comprehensive set-based validation for chart types prevents replay of incompatible chart formats.
  - L372–377: Sealing previous unclosed bars on bucket rollover correctly handles the edge case where the last bar in the target array wasn't closed.
- **Issues, Bugs & Risks:** 
  - L235: `repairCandleOhlc({ ...raw, time: t })` creates a new object for every bar even when no repair is needed, adding unnecessary allocation pressure during high-frequency calls.
  - L238: `Array.from(byTime.values())` creates a new array each time `clampCandlesToCursor` is called. For large datasets (thousands of bars), this could be a performance concern if called repeatedly.
  - L292: Volume accumulation (`finiteVolume(existing.volume) + finiteVolume(bar.volume)`) calls `finiteVolume` on the already-processed `existing.volume`. Since `existing.volume` was already sanitized during creation, this is redundant but not buggy.
  - L341–344: The ternary `targetTimeframe === 'M1' ? null : getTimeframePeriodSeconds(...)` means M1 gets `period = null`, and L346 falls through to `bar.time < safeCursor` for isClosed. This is correct but slightly inconsistent with the higher-timeframe path that uses `period.closeTime`.
  - L372: The `else if (!lastBar || bucketTime > lastBar.time)` condition doesn't handle the case where `bucketTime < lastBar.time` (out-of-order step bars). Such bars would be silently dropped, which could mask data integrity issues from the backend.
  - L414: `existingChartBars.slice()` is a shallow copy — the individual `ReplayCandle` objects are still shared by reference. If `repairCandleOhlc` on L352 doesn't create a fully new object but mutates nested properties, this could leak mutations back to the source array. However, `repairCandleOhlc` returns a new object literal, so this is safe in practice.
- **Recommended Changes & Improvements:** 
  - L235: Consider skipping `repairCandleOhlc` when the candle is already valid (all finite, high ≥ low, etc.) to reduce allocations in hot paths.
  - L372: Add an explicit handling or logging branch for `bucketTime < lastBar.time` to detect and surface out-of-order data rather than silently dropping it.
  - Consider adding unit tests for edge cases like: empty `stepBaseBars`, all bars exceeding `cursorSec`, duplicate timestamps within step bars, and W1/MN timeframe aggregation paths.
  - The `getSupportedUpdateIntervals` function at L130 uses `(['M1'] as const)` which TypeScript may infer as a readonly tuple — verify that downstream spread operators (`...validConcrete`) handle this correctly in all TypeScript versions used in the project.


---
<!-- chunk:m17-c002 in=3739 out=3639 verified=true -->

## `src/features/bar-replay/chartAdapter.ts` (Lines 1–224 of 224)

- **Purpose:** This file implements `createWebViewReplayChartAdapter`, a factory that produces a `ReplayChartAdapter` for driving a React Native `WebView`-embedded Lightweight Charts instance. It bridges the bar replay engine's state into JavaScript calls injected into the WebView via `injectJavaScript`, handling incremental candle updates, batch updates, live price line management, selection pick mode toggling, and live chart restoration. It serves as the chart rendering control surface for the Bar Replay feature within the RTX5 mobile trading terminal.

- **Why We Use It:** The bar replay engine needs to push candle data and price overlays into a JavaScript-based chart library (Lightweight Charts) running inside a React Native WebView. This adapter encapsulates all WebView ↔ Native bridge communication, serializes `ReplayCandle` objects into chart-compatible shapes (handling `line`/`area` vs OHLCV chart types differently), manages a monotonic `replayRevision` for stale-payload rejection, and cleanly disables live-price overlays during replay to prevent Y-axis auto-scale distortion. The factory pattern with injected `deps` enables testability and decoupling from the concrete WebView ref.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L12:** The JSDoc block header describes the adapter's purpose, its performance guarantees (incremental single-candle updates via `window.updateReplayTick` to avoid full-array serialization over the RN bridge, full rebuilds via `window.updateChartData`), the removal of live ASK/LAST/Bid guide lines on freeze to preserve Y-axis auto-scale, and clean toggling of touch-scissors pick mode. This is documentation-only.

  - **L14–L20:** Imports five types from `./types`: `ReplayBatchChartUpdate`, `ReplayCandle`, `ReplayChartAdapter`, `ReplayChartSnapshot`, and `ReplayPriceQuote`. These define the contracts for all data flowing through this adapter. `ReplayCandle` is the core data entity; `ReplayChartAdapter` is the interface this factory returns; the others are auxiliary data shapes used in batch/quote/snapshot operations.

  - **L22–L27:** `WebViewReplayAdapterDeps` interface defines the dependency injection surface: `injectJavaScript(script)` sends JS to the WebView; `getDataContextSig()` returns a context signature string for cache-busting/staleness detection; `getChartType()` returns the current chart type string; `onRestoreLiveChart(snapshot)` is a callback invoked when the user exits replay and restores the live chart. This abstraction enables mocking in tests and decoupling from the actual WebView ref management.

  - **L29–L52:** `serializeReplayBarForChart` converts a `ReplayCandle` into a flat object suitable for the Lightweight Charts API. It normalizes `chartType` via `.trim().toLowerCase()` (L30) for case-insensitive matching. For `line`/`area` chart types (L31–L41), it includes `time`, `value` (mapped from `close`), and full OHLCV fields—`value` is required by Lightweight Charts for line/area series. For all other chart types (L42–L51, default OHLCV), it returns `time`, `open`, `high`, `low`, `close`, `volume`, and conditionally includes `tickVolume` and `realVolume` via spread with undefined-guard ternaries (L49–L50). This conditional spread pattern avoids injecting `undefined` keys into the JSON payload.

  - **L54–L56:** `createWebViewReplayChartAdapter` factory function signature. Takes `WebViewReplayAdapterDeps` and returns a `ReplayChartAdapter`. The factory captures mutable `replayRevision` (L57, initialized to 1) in a closure, enabling monotonic revision tracking across all method calls.

  - **L57:** `let replayRevision = 1;` — Closure-scoped counter incremented on every `updateLatestCandle` and `updateReplayBatch` call. Used to allow the WebView side to reject stale out-of-order payloads.

  - **L59–L89:** `setSeriesData(candles, options)` method — handles full chart data rebuilds. L61–L62: reads `chartType` and `dataContextSig` from deps. L63: maps all `candles` through `serializeReplayBarForChart`. L64–L69: constructs an `opts` object with `preserveVisibleLogicalSpan` (inverted from `options?.resetVisibleRange`, so `true` when NOT resetting), `resetVisibleRange` (explicit boolean coercion), `dataContextSig`, and `replayMode: true`. L70–L88: injects a self-executing IIFE into the WebView. It defensively checks for `window.setCandleCountdownActive`, `window.setCandleCountdownLiveDataActive`, `window.setReplayModeActive`, and `window.updateChartData` before calling each, all wrapped in a try/catch that silently swallows errors (`catch (_e) {}`). The trailing `true;` at L87 is a return value sentinel for `injectJavaScript` evaluation.

  - **L91–L118:** `updateLatestCandle(candle, quote)` — incremental single-candle update. L92–L93: reads chart type and data context signature. L94: serializes the candle. L95: increments `replayRevision`. L97–L104: constructs payload with `candle`, `dataContextSig`, `livePrice` (uses `quote.bid` if quote exists, otherwise `candle.close`), `liveAsk` (null when no quote), `showLivePriceLine: true`, and `revision`. L106–L117: injects IIFE with fallback: prefers `window.updateReplayTick` (L109–L110) but falls back to `window.updateTick` (L111–L112) for compatibility with non-replay chart code paths. The `revision` field enables the WebView to reject stale payloads.

  - **L120–L160:** `updateReplayBatch(batch)` — batch update for multiple candles (e.g., 30x playback). L121: early return guard if `batch.candles` is null/undefined or empty. L122–L123: reads chart type and data context signature. L124: serializes all candles. L125: extracts the last candle for live price fallback. L126: increments `replayRevision`. L128–L135: constructs payload typed as `Record<string, unknown>`. L136–L140: conditional overlay logic — prefers `batch.overlayPayload` (whole overlay replacement) but falls back to `batch.overlayPatches` (incremental overlay patches). L142–L159: injects IIFE with three-tier fallback: `window.updateReplayBatch` (preferred, L145–L146) → `window.updateReplayTick` (fallback using only the last serialized candle, L147–L154) → no-op. The fallback at L148–L154 only sends the last candle from the batch, which is a data-loss scenario for intermediate candles but likely intentional for graceful degradation.

  - **L162–L188:** `clearLivePriceLines()` — disables all live price overlays during replay freeze. L166–L167: re-asserts `window.setReplayModeActive(true)`. L169–L170: sets ASK price line to `null` (removes it). L172–L173: sets BID price line to `null`. L175–L176: sets last price line invisible. L178–L179: disables candle countdown. L181–L182: disables candle countdown live data. All calls are guarded with `typeof` checks and wrapped in try/catch. This method's purpose is described in the file header (L9–L10): removing live prices prevents faraway live prices from compressing the historical Y-axis auto-scale.

  - **L190–L201:** `setSelectionPickMode(enabled)` — toggles the touch-scissors pick mode for the replay cut UI. L194–L195: calls `window.setReplayCutPickMode` with a boolean literal interpolated via ternary (`'true'`/`'false'`). This is guarded by a `typeof` check. The mode enables the user to tap on the chart to select a cut point without conflicting with native pan/pinch gestures.

  - **L203–L221:** `restoreLiveChart(snapshot)` — exits replay mode and restores the live chart. L207–L208: disables pick mode. L210–L211: deactivates replay mode (`setReplayModeActive(false)`). L213–L214: re-enables last price line visibility. After the JS injection, L220 calls `deps.onRestoreLiveChart(snapshot)` to notify the native side to re-establish the live data feed with the provided snapshot. Note that the `snapshot` parameter is NOT serialized into the injected JS — it is passed directly to the native callback, which is correct since it's React Native-side data.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is purely a client-side adapter that communicates via `injectJavaScript` (WebView bridge), not HTTP/WebSocket. The backend data contract is abstracted behind the `ReplayCandle`, `ReplayPriceQuote`, `ReplayBatchChartUpdate`, and `ReplayChartSnapshot` types imported from `./types`.

- **Strengths:**
  1. **Closure-scoped revision counter (L57, L95, L126):** The monotonic `replayRevision` enables the WebView side to discard stale/out-of-order payloads, preventing visual glitches during rapid batch playback.
  2. **Defensive typeof checks on all window method calls (L73–L84, L109–L112, L145–L154, L166–L183, L194–L195, L207–L214):** Every injected function call is guarded, preventing crashes from WebView lifecycle races (e.g., page still loading).
  3. **Graceful fallback chain in `updateReplayBatch` (L145–L155):** Three-tier fallback (`updateReplayBatch` → `updateReplayTick` → no-op) ensures compatibility across different WebView bundle versions.
  4. **Chart-type-aware serialization (L29–L52):** `serializeReplayBarForChart` correctly branches on `line`/`area` vs default OHLCV, including the `value` field required by Lightweight Charts for non-candlestick types.
  5. **Conditional property spreading (L49–L50):** Using `...(condition ? { key: val } : {})` avoids emitting `undefined` keys into JSON, which would cause issues with strict JSON parsers.
  6. **Clean separation of concerns via dependency injection (L22–L27, L54–L56):** The `WebViewReplayAdapterDeps` interface enables unit testing with mock dependencies.

- **Issues, Bugs & Risks:**
  1. **Silent error swallowing (L85, L114, L156, L184, L197, L216):** All `catch (_e) {}` blocks silently discard errors. If `window.updateReplayTick` throws (e.g., malformed payload), the failure is invisible. This makes debugging chart rendering issues extremely difficult in production. **Risk: Silent data loss / rendering failures.**
  2. **No `JSON.stringify` failure handling (L83, L110, L146):** If `serialized` or `payload` contains circular references or non-serializable values (e.g., if `ReplayCandle` is mutated to include a circular ref), `JSON.stringify` will throw an unhandled exception *before* the IIFE is even constructed, crashing the `injectJavaScript` call synchronously. The try/catch inside the IIFE cannot catch this.
  3. **`updateReplayBatch` fallback data loss (L147–L154):** When `window.updateReplayBatch` is unavailable, the fallback `updateReplayTick` only sends the last candle (`serialized[serialized.length - 1]`), discarding all intermediate candles in the batch. For 30x playback, this means 29 out of 30 candles are silently dropped. **This is a correctness risk.**
  4. **Potential XSS vector via `JSON.stringify` interpolation (L83, L110, L146):** While `JSON.stringify` output is generally safe for JS injection, if any string field (e.g., `dataContextSig`) contains `</script>` or similar, and the WebView's `injectJavaScript` implementation doesn't properly escape it, there's a theoretical injection risk. This is low severity given the controlled environment but worth noting.
  5. **`batch.candles` null-check but not undefined element check (L121):** The guard checks `!batch.candles || batch.candles.length === 0` but does not verify individual elements within the array. If `batch.candles` contains `undefined` or `null` elements, `serializeReplayBarForChart` will throw on property access (`candle.time`, `candle.open`, etc.).
  6. **`liveAsk` fallback inconsistency:** In `updateLatestCandle` (L101), `liveAsk` is `quote ? quote.ask : null`. In `updateReplayBatch` (L132), it's `batch.quote ? batch.quote.ask : null`. Both correctly use null for missing quotes, but the behavior when `quote.bid` is `0` or a falsy number could be confusing since ternary checks truthiness for `quote` object existence, not `bid` value — this is actually correct (checking `quote` existence, not `bid` truthiness).
  7. **No debounce/throttle on rapid `updateLatestCandle` calls:** During high-frequency replay, every call triggers `injectJavaScript` with `JSON.stringify`. If the WebView bridge has backpressure limits, rapid calls could queue up or drop. There's no batching window or requestAnimationFrame-like throttling.

- **Recommended Changes & Improvements:**
  1. **Add error logging in catch blocks (L85, L114, L156, L184, L197, L216):** Replace `catch (_e) {}` with `catch (e) { console.warn('[ReplayChart]', e); }` or a structured logger to enable production debugging of chart rendering failures.
  2. **Add `try/catch` around `JSON.stringify` calls:** Wrap the `JSON.stringify(serialized)` and `JSON.stringify(payload)` calls in try/catch before string interpolation into the script template, to handle serialization failures gracefully.
  3. **Document or fix the batch fallback data loss (L147–L154):** Either log a warning when the `updateReplayTick` fallback path is taken (indicating potential visual inconsistency), or iterate and send each candle individually as a secondary fallback.
  4. **Add input validation in `serializeReplayBarForChart` (L29):** Add a guard for null/undefined `candle` parameter at the top of the function, since the function is called from `updateReplayBatch` where individual array elements are not validated.
  5. **Consider adding a `destroy()` or `dispose()` method:** The closure captures `replayRevision` and `deps` permanently. If the adapter is recreated on every render without proper cleanup, `replayRevision` resets to 1, which could cause revision-based staleness rejection logic in the WebView to malfunction.
  6. **Add throttling/debouncing for `updateLatestCandle`:** Consider implementing a micro-batch window (e.g., 16ms / 1 frame) to coalesce multiple rapid calls into a single `injectJavaScript` invocation, reducing bridge overhead during high-speed playback.


---
<!-- chunk:m17-c003 in=9824 out=5246 verified=true -->

## `src/features/bar-replay/chunkBuffer.ts` (Lines 1–650 of 737)

- **Purpose:** This file implements a bounded-memory, windowed chunk buffer for the Bar Replay engine. It manages the caching, eviction, prefetching, and step-based retrieval of historical candlestick data for both M1 (minute) and D1 (daily) timeframes. It serves as the core data-availability layer for the replay playback system, ensuring the cursor always has sufficient bar data ahead of it for smooth playback, and supports seed hydration from warm snapshots for instant cuts (<2ms).

- **Why We Use It:** The bar replay feature requires a sophisticated data buffering strategy because: (1) mobile devices have finite memory, necessitating bounded caps with smart eviction; (2) historical data must be fetched in chunks from the backend with retry logic; (3) users can jump to arbitrary cut-points requiring both cold-load and warm-seed paths; (4) weekend/holiday gaps in market data must be bridged gracefully; (5) high-speed playback (5x+) needs dynamic prefetch overrides. This class encapsulates all of that complexity behind a clean API for the replay engine consumer.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–13:** Module-level JSDoc comment. Describes the purpose of the chunk buffer: a windowed, bounded-memory buffer for bar replay base bars. Lists all key features: 25K bar memory cap with 70/30 eviction split, M1/D1 window sizes, warmup compatibility fallback, synchronous seed hydration, non-blocking cold cut, weekend bridging, dynamic high-speed prefetch, and Hermes-safe AbortError. This is documentation only — no executable code.

  - **L15–17:** Imports. `createAbortError` and `isAbortError` from `./abortError` — Hermes-safe abort error utilities. `repairCandleOhlc` from `./aggregation` — OHLC repair logic. Type imports from `./types`: `ReplayBaseTimeframe`, `ReplayCandle`, `ReplayHistoryFetcher`.

  - **L19–27:** Exported constants. `REPLAY_MAX_CACHED_BASE_BARS_PER_SYMBOL = 25_000` — maximum bars per symbol in memory. `REPLAY_M1_WINDOW_SECONDS = 259_200` — 3 days of minute bars. `REPLAY_D1_WINDOW_SECONDS = 31_536_000` — 365 days of daily bars. `REPLAY_PREFETCH_THRESHOLD_BARS = 240` — prefetch trigger threshold. `REPLAY_DEFAULT_WARMUP_BARS = 500` — default warmup bar count. `REPLAY_MAX_FETCH_LIMIT = 5_000` — max fetch limit per request. `REPLAY_INITIAL_FORWARD_LIMIT = 1_500` — initial forward prefetch limit. `REPLAY_BACKGROUND_FORWARD_LIMIT = 3_000` — background prefetch limit. `REPLAY_DEFAULT_RETRY_DELAYS_MS = [250, 500, 1_000]` — retry delay schedule.

  - **L29–38:** `ReplayChunkBufferOptions` interface. Defines constructor options: `symbol`, `baseTimeframe`, `fetcher` (required), and optional overrides for `nowSecProvider`, `maxCachedBars`, `prefetchThresholdBars`, `retryDelaysMs`, `maxEmptyForwardWindows`. This is the configuration contract for instantiating a buffer.

  - **L40–43:** `InitialWindowLoadOptions` interface. Two optional fields: `awaitForwardBuffer` (boolean to block vs non-blocking forward prefetch) and `seedBars` (pre-warmed candles for fast hydration). Used by `loadInitialWindow`.

  - **L45–50:** `InitialWindowLoadResult` interface. Return type for initial window load: `actualCursorSec` (the real cursor after clamping), `clampedToEarliest` (whether cursor was clamped to earliest available), `warmupCount` (number of warmup bars), `hydratedFromSeed` (whether data came from seed hydration).

  - **L52–58:** `ReplayStepSlice` interface. Return type for `getNextStepSlice`: `bars` (the slice of candles), `nextCursorSec` (new cursor position), `remainingAhead` (bars left ahead of cursor), `needsBuffering` (whether more data is needed), `reachedDataEnd` (whether data is exhausted).

  - **L60–72:** `lowerBoundTime` function. Standard binary search lower bound — finds the first index where `bars[i].time >= targetSec`. Uses `(lo + hi) >>> 1` for unsigned midpoint calculation (avoids overflow issues). Essential for cursor-to-index mapping.

  - **L74–86:** `upperBoundTime` function. Standard binary search upper bound — finds the first index where `bars[i].time > targetSec`. This means `upperBoundTime` returns the count of bars with `time <= targetSec`. Critical for determining how many bars are "behind" or "ahead of" a given cursor.

  - **L88–107:** `dedupeAndSortBars` function. Deduplicates and sorts an array of `ReplayCandle` objects. Uses a `Map<number, ReplayCandle>` keyed by `Math.floor(bar.time)` to deduplicate by timestamp. Validates each bar has finite `time`, `open`, `high`, `low`, `close` values (L93–101) — invalid bars are silently skipped. Applies `repairCandleOhlc` to fix OHLC anomalies (L104). Returns sorted array by time (L106). This is a defensive data cleaning function.

  - **L109–125:** `sleepAbortable` function. Returns a promise that resolves after `ms` milliseconds or rejects if the `signal` is aborted. Checks `signal?.aborted` first (L110–112). Uses `setTimeout` with cleanup via `clearTimeout` (L116) and `addEventListener('abort', onAbort, { once: true })` (L123). This enables cooperative cancellation during retry delays.

  - **L127–148:** `ReplayChunkBuffer` class declaration. Readonly fields: `symbol`, `baseTimeframe`, `windowSeconds`, `baseStepSeconds`. Private mutable fields: `fetcher`, `nowSecProvider`, `maxCachedBars`, `prefetchThresholdBars`, `retryDelaysMs`, `maxEmptyForwardWindows`. Internal state: `bars` (the candle array), `loadedToSec`, `reachedDataEnd`, `reachedDataStart`, `earliestKnownTimeSec`, `inFlightForward`, `inFlightEarlier`, `abortController`, `disposed`. These track the buffer's data state and async operation lifecycle.

  - **L150–168:** Constructor. Sets all fields from options with safe defaults. `nowSecProvider` defaults to `() => Math.floor(Date.now() / 1_000)`. `maxCachedBars` is clamped to minimum 500. `prefetchThresholdBars` clamped to minimum 10. `retryDelaysMs` defaults to the exported constant. `maxEmptyForwardWindows` clamped to minimum 1. `windowSeconds` and `baseStepSeconds` are derived from `baseTimeframe` — D1 gets 86400s step, everything else gets 60s step.

  - **L170–209:** Accessor methods. `getSize()` returns bar count. `getEarliestBufferedTimeSec()` / `getLatestBufferedTimeSec()` return first/last bar times. `isAtDataEnd()` / `isAtDataStart()` return boundary flags. `getAllBufferedBarsCopy()` returns a shallow-cloned copy of all bars (defensive copy at L191). `hasDataAtOrBefore(cursorSec)` checks if first bar's time is <= cursor. `getRemainingBarsAhead(cursorSec)` uses `upperBoundTime` to count bars beyond cursor. `getBaseBarsUpTo(cursorSec)` returns a cloned slice of bars up to cursor.

  - **L211–217:** `dispose()` method. Sets `disposed = true`, aborts the `abortController`, nullifies in-flight promises, and clears the bars array. This is the cleanup lifecycle method to release all resources.

  - **L219–223:** `ensureActive()` private method. Throws `createAbortError()` if disposed or signal is already aborted. Called at the start of every async operation to guard against use-after-dispose.

  - **L225–260:** `fetchWithRetry` private method. Implements retry logic with configurable delays. Total attempts = 1 + retryDelaysMs.length. Each attempt calls `this.fetcher.fetchCandles()` with symbol, timeframe, from/to/limit params. Limit is clamped between 1 and `REPLAY_MAX_FETCH_LIMIT`. After a successful fetch, results are deduplicated and sorted. On error: if disposed/aborted/abortError, immediately throws abort error. Otherwise stores lastError and retries after the configured delay using `sleepAbortable`. If all attempts fail, throws the last error or a generic Error.

  - **L262–266:** `ingestBars` private method. Merges incoming bars with existing buffer via `dedupeAndSortBars`, then applies eviction via `evictToMemoryCap`. Ensures the buffer stays within bounds.

  - **L272–291:** `evictToMemoryCap` private method. Implements the 70/30 eviction policy: if sorted bars exceed `maxCachedBars`, finds cursor index via `lowerBoundTime`, keeps 70% of maxCachedBars behind cursor, fills remaining 30% with lookahead bars. Handles edge case where `endIdx` exceeds array bounds by adjusting `startIdx`. Returns the sliced array within bounds.

  - **L293–348:** `tryHydrateFromSeed` method. Synchronous seed hydration for <2ms instant cuts. Takes `requestedCursorSec`, `seedBars`, and optional `warmupBars`. Validates inputs (L303–305). Clamps request to `nowSec` (L308). Deduplicates seed bars (L309). Uses `upperBoundTime` to find `endIdx` at or before the clamped request (L312). Checks if seed data "straddles" the cut point or covers the right edge within timeframe-dependent lag tolerance (L317–321: D1 allows 4-day lag, M1 allows 15-minute lag). Requires minimum warmup coverage (L327–333: D1 needs 15 bars, M1 needs 60 bars minimum). Sets internal state: `bars`, `loadedToSec`, `reachedDataEnd`. Triggers `prefetchForwardIfNeeded`. Returns `InitialWindowLoadResult` with `hydratedFromSeed: true`.

  - **L355–449:** `loadInitialWindow` async method. Loads warmup window for the initial replay cut-point. First tries seed hydration if `options.seedBars` provided (L362–367). Clamps request to `nowSec` (L370). Computes warmup limit (L371, min 200, max REPLAY_MAX_FETCH_LIMIT). Fetches warmup candles with retry (L373–376). **Compatibility fallback** (L380–393): if all fetched bars are after `clampedRequest` (broker ignored `to`), re-fetches with explicit `from` range. Sets `actualCursorSec` from the last warmup bar before cursor (L399). If no bars exist before cursor, probes forward via `fetchForwardFrom` (L408) or unconstrained fetch (L417) to find earliest available data. Ingests seed bars if provided (L430–432). Either awaits forward buffer or fires non-blocking prefetch (L436–441). Returns `InitialWindowLoadResult`.

  - **L451–468:** `fetchForwardFrom` private method. Fetches forward from `startSec` to `nowSec`. First chunk fetches from `startSec` to `min(nowSec, startSec + windowSeconds)` (L452–457). If the first chunk has valid bars or the window reaches nowSec, returns them. Otherwise fetches a second chunk from `firstTo + 1` to `nowSec` (L462–467). Filters to bars within `[startSec, nowSec]`.

  - **L474–511:** `getNextStepSlice` method. Returns the next step of bars after `cursorSec`. Uses `upperBoundTime` to find start index (L476). If no bars ahead, returns empty slice with `reachedDataEnd`/`needsBuffering` flags. Computes `effectiveTarget` with weekend/holiday gap bridging (L493–496): if the next bar's time exceeds the nominal target, snaps to the next bar's time bucket. Creates slice from `startIdx` to `endIdx`, clones bars, computes `remainingAhead`. The `needsBuffering` flag is true when `remainingAhead === 0 && !reachedDataEnd` — meaning the buffer needs more data but data hasn't been confirmed exhausted.

  - **L513–523:** `prefetchForwardIfNeeded` method. Fires a background forward prefetch if `remainingBarsAhead` is below threshold. Skips if disposed, at data end, or if prefetch is already in flight (L514). Uses `void` to fire-and-forget with `.catch(() => {})` to swallow background errors (L520–522). This is the dynamic high-speed prefetch mechanism.

  - **L525–635:** `ensureForwardBuffer` async method. Ensures sufficient forward buffer bars are loaded. Checks threshold and in-flight state (L533–541). Creates an async task that: calculates `windowStart` from multiple sources (cursor, latest buffered, loadedToSec) (L548–552). If `windowStart > nowSec`, marks data end (L554–557). Uses `REPLAY_INITIAL_FORWARD_LIMIT` if buffer is empty, `REPLAY_BACKGROUND_FORWARD_LIMIT` otherwise (L559–562). Loop fetches chunks while below threshold and under `maxEmptyForwardWindows` (L568). Filters strictly new bars, updates `loadedToSec` carefully to avoid skipping middle bars (L584–587). Detects data end when `windowEnd >= nowSec` and fetched bars < limit (L592–600). Returns early if threshold met or max chunks reached (L602–607). Advances `windowStart` for next iteration (L609–614). Handles empty windows by incrementing `emptyWindows` counter (L617–619). Final data-end detection after loop (L622–624). The `inFlightForward` promise is stored and awaited, with cleanup in `finally` (L627–634).

  - **L640–650:** `loadEarlierHistory` async method (incomplete — slice ends at line 650). Validates active state (L641). If `reachedDataStart`, returns bars up to cursor directly (L643–644). If `inFlightEarlier` exists, returns it (L646–647). Creates an async task starting at L650.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - No direct HTTP URLs in this slice. The file delegates to `this.fetcher.fetchCandles()` (L236–243) which is an injected `ReplayHistoryFetcher` interface. Parameters passed: `{ symbol, timeframe, from?, to?, limit, signal }`. The fetcher contract is abstracted — actual REST endpoint URLs are defined elsewhere. Retry delays: `[250, 500, 1_000]` ms default. Max fetch limit: 5,000.

- **Strengths:**
  - **L60–86:** Clean binary search implementations for lower/upper bound with unsigned midpoint (`>>> 1`) preventing integer overflow.
  - **L88–107:** Defensive data validation — rejects non-finite OHLC values, applies OHLC repair, deduplicates by timestamp.
  - **L109–125:** Proper abortable sleep with timer cleanup, preventing memory leaks from orphaned timeouts.
  - **L147–148, L211–217:** Clean disposal pattern with `disposed` flag and `AbortController` to cancel all in-flight operations.
  - **L219–223:** `ensureActive()` guard prevents use-after-dispose bugs consistently.
  - **L225–260:** Robust retry logic with configurable delays, proper abort error propagation, and fallback error handling.
  - **L272–291:** Smart 70/30 eviction policy balances backward context vs forward lookahead.
  - **L355–449:** Compatibility fallback for brokers that ignore `to` without `from` (L380–393) demonstrates real-world integration awareness.
  - **L493–496:** Weekend/holiday gap bridging prevents playback stalls.
  - **L520–522:** Fire-and-forget prefetch with error swallowing prevents unhandled promise rejections in background.

- **Issues, Bugs & Risks:**
  - **L264:** `dedupeAndSortBars([...this.bars, ...incoming])` creates intermediate arrays on every ingestion. For large buffers (25K bars), this could cause GC pressure during frequent prefetch operations. Consider using a more memory-efficient merge strategy for the hot path.
  - **L280–288:** The eviction logic computes `keepBehind` as `Math.min(cursorIdx, Math.floor(this.maxCachedBars * 0.7))`. If `cursorIdx` is very small (e.g., 1), `keepBehind` will be 1, but `endIdx = startIdx + maxCachedBars` could still overflow if `startIdx` is small. The boundary check at L285–288 handles this, but the logic is slightly confusing — the 70/30 split doesn't guarantee 30% lookahead if there aren't enough bars ahead. This is likely intentional but could lead to suboptimal buffer utilization near the start of data.
  - **L303:** `if (!seedBars || seedBars.length === 0 || !Number.isFinite(requestedCursorSec))` — if `seedBars` is `undefined`, this returns `null`. However, the caller at L362 already checks `options.seedBars && options.seedBars.length > 0`, so this redundancy is harmless but slightly wasteful.
  - **L317:** `straddlesCut` check: `sorted[0].time <= clampedRequest && newestSeed.time >= clampedRequest`. If `sorted[0].time > clampedRequest`, the seed data is entirely after the cut point — this would fail the straddle check AND the `coversRightEdge` check (L320), correctly returning `null`. Good.
  - **L318–321:** `coversRightEdge` logic: checks `clampedRequest - latestBefore.time <= maxRightEdgeLagSec`. But `latestBefore` is `sorted[endIdx - 1]` which is the last bar at or before `clampedRequest`. If `endIdx` equals `sorted.length` (all bars are <= clampedRequest), then `latestBefore` could be the very last seed bar. This is correct behavior.
  - **L520:** `void this.ensureForwardBuffer(...).catch(() => {})` — swallowing all errors silently could hide genuine data loading failures. While the comment at L521 explains the rationale, a logged warning would aid debugging without breaking the fire-and-forget pattern.
  - **L548–552:** `windowStart` calculation uses `Math.max` of three sources: `safeCursor + 1`, `(latestBuffered ?? safeCursor) + 1`, `(this.loadedToSec ?? safeCursor) + 1`. If `loadedToSec` is null (initial state), this falls back to `safeCursor + 1`, which is correct. However, if `loadedToSec` is significantly ahead of `safeCursor` (e.g., after a seed hydration), `windowStart` could skip over bars between `safeCursor + 1` and `loadedToSec + 1`. This is by design (seed hydration pre-populates bars), but could cause issues if seed data is incomplete.
  - **L566:** `maxChunksPerPrefetch` is either 2 or 3 based on threshold vs `REPLAY_BACKGROUND_FORWARD_LIMIT`. This is a hard-coded cap that limits how much data can be fetched in a single prefetch cycle. For very high-speed playback, this might be too restrictive, but it prevents runaway fetch loops.
  - **L609:** `const nextStart = Math.max(coveredTo + 1, windowStart + 1)` — the `coveredTo + 1` ensures we don't re-fetch the same range, while `windowStart + 1` ensures forward progress. The guard at L610 (`if (nextStart <= windowStart) return`) prevents infinite loops. Good defensive coding.
  - **L640–650:** The `loadEarlierHistory` method is incomplete in this slice — it ends at line 650 with `const task = (async () => {`. The implementation is cut off, so we cannot audit the complete logic for left-scroll pagination.

- **Recommended Changes & Improvements:**
  1. **L264:** Consider using an in-place merge or a more efficient data structure (e.g., sorted array with binary insert) instead of spreading and re-sorting on every ingestion, especially for the 25K bar case.
  2. **L520:** Add a `console.warn` or logging mechanism inside the `.catch()` handler to surface background prefetch errors for debugging, while still preventing unhandled rejections.
  3. **L109–125:** The `sleepAbortable` function uses `{ once: true }` on the abort listener, which is good, but consider also adding a `removeEventListener` in the `setTimeout` callback for the non-abort path to ensure complete cleanup (L120 already does this — good).
  4. **L140–148:** Consider adding a `reset()` method that allows reusing the buffer instance for a new replay session without creating a new object, which could reduce allocation overhead.
  5. **L298–348:** The `tryHydrateFromSeed` method is well-designed for the <2ms requirement, but add telemetry/metrics to track seed hydration success rate vs cold load rate for performance monitoring.
  6. **L474–511:** The gap bridging logic at L493–496 is clever but could benefit from a unit test that specifically tests weekend transitions (Friday close → Monday open) to ensure no off-by-one errors.
  7. **L640–650:** Ensure the complete `loadEarlierHistory` implementation (beyond line 650) includes proper abort handling and deduplication consistent with the rest of the class.


---
<!-- chunk:m17-c004 in=6587 out=5363 verified=true -->

## `src/features/bar-replay/chunkBuffer.ts` (Lines 651–737 of 737)

- **Purpose:** This file segment implements the tail end of the `ChunkBuffer` class, a mechanism for paginating backwards through historical bar data to populate a bar replay engine. It provides two key methods: an unnamed async IIFE-backed method for fetching earlier bars up to a cursor position, and `findEarliestAvailableTime()` which probes backwards to discover the earliest available historical timestamp for a given symbol and timeframe. This is critical infrastructure for the Bar Replay feature, ensuring users can scrub backwards through historical candle data without gaps.

- **Why We Use It:** The chunked fetching pattern with retry logic and boundary detection exists because backend APIs typically paginate bar data, and a replay engine needs to know *when* data runs out (i.e., when there are no more historical bars available). The `reachedDataStart` flag is a terminal signal consumed by the replay engine to stop further backwards seeking. The `findEarliestAvailableTime()` method is used during session initialization to establish the leftmost boundary of available data, enabling the UI to display appropriate indicators and preventing infinite backward pagination.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–655:** Calculates `targetTo` as the minimum of `beforeSec - 1` and `safeCursor`. If `targetTo <= 0`, this means we've reached the beginning of time (or an invalid boundary), so the code sets `reachedDataStart = true` (terminal flag indicating no more historical data exists) and returns `getBaseBarsUpTo(safeCursor)` — a no-op path returning whatever is already buffered.
  - **L657–660:** Invokes `fetchWithRetry()` with the calculated `targetTo` and `REPLAY_MAX_FETCH_LIMIT` as the page size parameter. This is an async network call that handles retry logic internally, abstracting away transient failures.
  - **L661:** Filters the fetched bars to only include those with `time <= targetTo`, ensuring we don't ingest bars outside the requested time range. This defensive filter guards against server-side off-by-one issues or overlapping pagination windows.
  - **L663–664:** If `strictlyEarlier.length === 0`, the fetch returned no usable bars, meaning we've hit the data boundary. Sets `reachedDataStart = true`.
  - **L666–671:** Otherwise, captures `prevEarliest` (the earliest time currently in the buffer before ingesting), then calls `ingestBars(strictlyEarlier, safeCursor)` to merge new bars into the buffer. After ingestion, captures `newEarliest`. If both exist and `newEarliest >= prevEarliest`, the newly fetched bars didn't extend earlier than what we already had, so `reachedDataStart = true` is set. This is a convergence detection pattern preventing infinite loops.
  - **L674–675:** Returns `getBaseBarsUpTo(safeCursor)` — the wrapped result of the async IIFE, providing the caller with the current buffered bars up to the specified cursor.
  - **L677–684:** Stores the async task in `this.inFlightEarlier` for deduplication/concurrency tracking. The `try/finally` block ensures `inFlightEarlier` is only nulled if it still references this exact task (guards against stale cleanup if a newer task replaced it). This is a standard promise deduplication pattern.
  - **L685:** Closes the first method's closing brace.
  - **L687–690:** JSDoc comment explaining `findEarliestAvailableTime()` — probes backwards up to `maxProbes` pages of 5,000 bars to locate the earliest available historical timestamp for the symbol and base timeframe.
  - **L691:** Method signature: `async findEarliestAvailableTime(referenceSec?: number, maxProbes = 12): Promise<number | null>`. Accepts an optional reference time and max probe count (default 12), returns the earliest time or `null` if unknown.
  - **L692:** Calls `this.ensureActive()` — a guard that throws if the buffer instance has been deactivated (e.g., replay session ended), preventing operations on stale/destroyed state.
  - **L693–695:** Early-exit optimization: if `earliestKnownTimeSec` is already set AND `reachedDataStart` is true, returns the cached earliest time immediately without re-probing. This prevents redundant network calls on subsequent invocations.
  - **L697:** Initializes `cursorTo` to `Math.floor(referenceSec ?? this.nowSecProvider())` — uses the provided reference time or falls back to the current time provider.
  - **L698:** Initializes `earliest` to `this.getEarliestBufferedTimeSec()` — the current known earliest time in the buffer, which may be `null` if no bars are buffered yet.
  - **L699:** Clamps `probes` to `Math.max(1, Math.floor(maxProbes))` — ensures at least 1 probe and floors to integer.
  - **L701–706:** Loop up to `probes` iterations. Each iteration calls `this.ensureActive()` (guard against deactivation mid-loop) and fetches a page of bars with `to: cursorTo` and `limit: REPLAY_MAX_FETCH_LIMIT`.
  - **L707:** Filters `valid` bars to only those with `time <= cursorTo`.
  - **L708–711:** If no valid bars returned, sets `reachedDataStart = true` and breaks — we've hit the data boundary or an empty result.
  - **L713–717:** Captures `firstBarTime` from `valid[0].time` (the earliest bar in this page). If `earliest` is non-null AND `firstBarTime >= earliest`, we've converged (the server returned data at or after our known earliest), so `reachedDataStart = true` and break. This prevents re-fetching overlapping regions.
  - **L719–720:** Updates `earliest = firstBarTime` and caches it in `this.earliestKnownTimeSec` — we found a new earlier boundary.
  - **L722–725:** If `valid.length < REPLAY_MAX_FETCH_LIMIT`, the server returned a partial page, indicating this is the earliest data available. Sets `reachedDataStart = true` and breaks.
  - **L727–731:** Sets `cursorTo = firstBarTime - 1` for the next probe iteration (one second before the earliest bar found). If `cursorTo <= 0`, sets `reachedDataStart = true` and breaks — hit epoch/zero boundary.
  - **L734:** Returns `earliest` — the earliest timestamp discovered across all probes.
  - **L735–737:** Closes the method and class braces, followed by trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** The actual URL/endpoint is abstracted behind `fetchWithRetry()`. The contract expects: `{ to: number, limit: number }` request parameters, returning an array of bar objects with `{ time: number }` at minimum. `REPLAY_MAX_FETCH_LIMIT` is referenced but defined elsewhere (stated as 5,000 in the JSDoc). No HTTP methods or explicit URLs are visible in this slice.

- **Strengths:**
  - L693–695: Excellent early-exit caching prevents redundant network probes when data start is already known.
  - L699: Defensive clamping of `maxProbes` to `Math.max(1, ...)` prevents zero or negative probe counts.
  - L702: `ensureActive()` called inside the loop provides per-iteration lifecycle safety.
  - L714–717: Convergence detection (`firstBarTime >= earliest`) prevents infinite probing when server data doesn't regress.
  - L669–671: Similar convergence detection in the first method prevents redundant fetches.
  - L681: Stale-reference guard on `inFlightEarlier` cleanup prevents race conditions with concurrent task replacements.

- **Issues, Bugs & Risks:**
  - L713: `valid[0].time` assumes `valid[0]` is the earliest bar, but the sort order of fetched bars is not explicitly guaranteed here. If the server returns bars in descending time order, `valid[0]` would be the *latest* bar in the page, not the earliest, breaking the convergence logic. This relies on an implicit contract that `fetchWithRetry` returns ascending-time-sorted results.
  - L669: The convergence check `newEarliest >= prevEarliest` is correct but the comment doesn't explain *why* `>=` (rather than `>`) is used. If new data exactly equals `prevEarliest`, it means no progress was made, so `>=` is correct but non-obvious.
  - L727: `cursorTo = firstBarTime - 1` assumes time is in seconds. If timestamps are in milliseconds or another unit, this would probe the wrong range. This relies on implicit unit knowledge not documented in the method signature.
  - No error handling for network failures beyond `fetchWithRetry`'s internal retry mechanism. If all retries exhaust, the exception propagates unhandled to the caller.

- **Recommended Changes & Improvements:**
  - Add explicit documentation or a type assertion ensuring `fetchWithRetry` returns ascending-time-sorted bars, or explicitly sort `valid` before accessing `valid[0]`.
  - Add a comment at L669 explaining why `>=` is used for convergence (i.e., "equal means no forward progress").
  - Consider adding JSDoc to document the assumed time unit (seconds) at L727.
  - Add error boundary handling for exhausted retries in both methods to provide user-facing error states rather than unhandled promise rejections.

---

## `src/features/bar-replay/components/ChartBarReplayHost.tsx` (Lines 1–340 of 340)

- **Purpose:** This is the unified mobile Bar Replay overlay and lifecycle host component for RTX5. It coordinates all replay UI elements (status badges, bar selectors, toolbars, trading sheets, modals) within a chart panel, manages platform-specific behaviors (AppState pausing, Android hardware back button handling, network connectivity awareness), and ensures the replay session integrates cleanly with the host chart's layout and lifecycle.

- **Why We Use It:** This component serves as the central orchestration layer between the replay engine's state (managed by `useReplayStore`) and the visual/UI layer. It's exported as a memoized component to prevent unnecessary re-renders during high-frequency replay playback (up to 30x speed). The component exists separately from the chart itself to decouple replay concerns from chart rendering, following separation of concerns. It re-exports layout constants from `dockLayout` for consumer convenience, reducing import path complexity for parent components.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–3:** Standard React imports (`useEffect`, `useRef`, `useState`), React Native core imports (`AppState`, `BackHandler`, `Platform`, `StyleSheet`, `View`), and `NetInfo` for network connectivity monitoring.
  - **L4:** Imports `useIsDarkTheme` from the app's theme state module for theme-aware styling.
  - **L5–20:** Imports numerous dock layout constants and helper functions (`computeReplaySolidDockHeight`, `IOS_MAX_HARDWARE_BOTTOM_INSET`, etc.) from `../dockLayout`. These define the pixel heights and positioning logic for the replay dock UI elements.
  - **L21–22:** Imports `isReplayTradingEnabled` (feature flag) and `getReplayPalette` (theme color generator).
  - **L23–24:** Imports TypeScript types (`ReplayTimeframe`, `SimulatedPosition`) and the Zustand store selector/hooks (`selectIsReplayActive`, `useReplayStore`).
  - **L25–33:** Imports all replay sub-components: `ReplayBarSelectorOverlay`, `ReplayDatePickerModal`, `ReplayExitConfirmModal`, `ReplayResumeModal`, `ReplaySessionSummaryModal`, `ReplayStatusBadge`, `ReplayToolbar`, `ReplaySlTpEditModal`, `ReplayTradingSheet`.
  - **L35–50:** Re-exports dock layout constants and helpers for external consumption by parent components, avoiding deep import paths.
  - **L52–55:** `ReplayDockLayoutSpacerProps` interface — defines props for a spacer component: `panelId` (string identifying the chart panel) and `bottomInsetOffset` (number for safe area).
  - **L57–63:** JSDoc for `ReplayDockLayoutSpacer` — explains it reserves height below the chart WebView so the chart's time axis remains visible, and that it subscribes only to low-frequency layout flags (zero per-tick re-renders).
  - **L64–67:** `ReplayDockLayoutSpacer` component definition wrapped in `React.memo`. Props: `panelId`, `bottomInsetOffset`. The `React.memo` prevents re-renders when parent re-renders but props haven't changed.
  - **L68–71:** Subscribes to store state: `isDark` (theme), `isReplayActive` (replay on/off), `activePanelId` (which panel owns replay), `toolbarCollapsed` (toolbar visibility state).
  - **L73–75:** Early return `null` if replay is inactive OR this panel doesn't own the replay session (`activePanelId !== panelId`). This prevents rendering replay UI in non-replay panels.
  - **L77–82:** Computes `height` using `computeReplaySolidDockHeight()` with parameters: `toolbarCollapsed`, `tradingEnabled` (from feature flag), `bottomInsetOffset`, `platform`.
  - **L84:** If computed `height <= 0`, returns `null` — no space needed for the dock.
  - **L86–97:** Renders a `View` with `pointerEvents="none"` (non-interactive spacer), `testID="replay-dock-layout-spacer"`, styled with computed `height` and `palette.dockBg` background color.
  - **L100–113:** `ChartBarReplayHostProps` interface — defines the main component's props: `panelId`, `chartSymbol`, `chartTimeframe`, `chartWidth`, `chartHeight`, `topInsetOffset` (optional, default 56), `bottomInsetOffset`, `bottomQuickTradeHeight` (optional, inline Buy/Sell bar height), `showSyncAllCharts` (optional), `onQueryTimeAtX` callback, `onCommitCutTime` callback.
  - **L115–121:** JSDoc for `ChartBarReplayHost` — explains performance guarantee: does NOT subscribe to per-tick fields (`simQuote`, `candles`, `cursorSec`, `simPositions`), ensuring zero unnecessary re-renders during playback at 30x speed.
  - **L122–134:** `ChartBarReplayHost` component definition with destructured props and defaults: `topInsetOffset = 56`, `bottomQuickTradeHeight = 0`, `showSyncAllCharts = false`.
  - **L135–147:** Subscribes to Zustand store: `isDark`, `palette` (computed), `isReplayActive`, `activePanelId`, `toolbarCollapsed`, `replaySymbol`, `replayTimeframe`, `simSymbolSnapshot` (for trade position display), `simModifyPosition` (SL/TP editing action), `pause`, `saveCursorSnapshotNow`, `handleSymbolChanged`, `emitNotice`. All are low-frequency state slices.
  - **L149:** Local state `editingPosition` for SL/TP modal editing.
  - **L150:** `dismissToolbarPopoversRef` — mutable ref for a callback that dismisses toolbar popovers, used by the back handler.
  - **L151:** `prevConnectedRef` — tracks previous network connectivity state for transition detection.
  - **L153:** Computes `isOwnedByPanel` — true only when replay is active AND this panel is the active replay owner.
  - **L155–161:** **Effect 1 (Symbol Sync):** If chart's symbol doesn't match replay's symbol (case-insensitive comparison), calls `handleSymbolChanged(chartSymbol)` to sync replay to the chart's current symbol. Guards against unnecessary calls when symbols match.
  - **L163–176:** **Effect 2 (AppState Backgrounding):** Listens for AppState changes. When app goes to `background` or `inactive`: if replay is `playing` or `buffering`, calls `pause()` and `saveCursorSnapshotNow()`. Properly cleans up the listener on unmount. This prevents wasted resources and preserves user position across app switches.
  - **L178–199:** **Effect 3 (Network Connectivity):** Uses `NetInfo.addEventListener` to detect connectivity transitions. When transitioning from connected to disconnected: if replay is `buffering` or `error`, emits a warning notice informing the user that buffered bars remain playable but reconnection is needed for more history. Tracks `prevConnectedRef` to detect state transitions (only fires on connected→disconnected, not every callback).
  - **L201–251:** **Effect 4 (Android BackHandler Priority Stack):** Guards with `Platform.OS !== 'android'`. Implements a priority stack for hardware back button: (1) dismiss SL/TP edit modal, (2) dismiss toolbar popovers, (3) close date picker, (4) close exit confirm, (5) handle resume prompt, (6) dismiss summary modal, (7) collapse trading sheet, (8) handle selection state (pause or exit), (9) request exit replay. Each check returns `true` to consume the event if handled, or `false` to let the system handle it.
  - **L253–268:** Computes layout values: `effectiveTimeframe` (replay timeframe with fallback to chart timeframe), `tradingEnabled`, `safeBottomInset` (finite check with default 0), `safeBottomTradeHeight` (finite check with default 0), `solidDockHeight` (computed), `selectorBottomOffset` (dock + trade height), `noticeBottomOffset` (dock + trade height + 12px padding).
  - **L270–271:** Returns fragment wrapper.
  - **L273–288:** Renders overlay container with `pointerEvents="box-none"` (allows touch-through for chart interaction): `ReplayStatusBadge` (top status indicator), `ReplayBarSelectorOverlay` (bar selection UI with `onQueryTimeAtX` and `onCommitCutTime` callbacks).
  - **L290–309:** Comment explains the docked replay stack positioning. Conditionally renders (`isOwnedByPanel`): `View` with `bottom` offset calculated from `safeBottomTradeHeight + safeBottomInset`, containing `ReplayToolbar` and `ReplayTradingSheet`.
  - **L312–327:** Modal components rendered outside the overlay: `ReplaySlTpEditModal` (conditional on `editingPosition !== null`, with `onSave` that calls `simModifyPosition`), `ReplayDatePickerModal`, `ReplayResumeModal`, `ReplayExitConfirmModal`, `ReplaySessionSummaryModal`. These are rendered outside the `isOwnedByPanel` guard so modals can display after `exitReplay` (e.g., session summary).
  - **L329:** Closes the component.
  - **L331–339:** `StyleSheet.create` with `bottomDock` style: absolute positioning, left/right/bottom at 0, `zIndex: 28` for layering above chart elements.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All network calls are delegated to child components or the store. This component is purely a UI orchestration layer.

- **Strengths:**
  - L119–121: Explicit performance documentation — the component carefully avoids subscribing to per-tick state (`simQuote`, `candles`, `cursorSec`, `simPositions`), preventing 30x-speed re-render storms.
  - L64, 122: Both exported components use `React.memo` for render optimization.
  - L73–75, 153: Consistent ownership pattern (`isOwnedByPanel`) ensures replay UI only renders in the correct panel.
  - L155–161: Case-insensitive symbol comparison prevents false-positive symbol mismatch triggers.
  - L164–176: Proper AppState cleanup on unmount prevents memory leaks.
  - L186–196: NetInfo transition detection (`prevConnectedRef.current === true && !isConnected`) only fires on actual connectivity changes, not on every callback invocation.
  - L201–251: Well-ordered back handler priority stack ensures predictable Android navigation behavior with clear comments documenting the hierarchy.
  - L255–260: Defensive `Number.isFinite` checks with fallback values prevent layout crashes from NaN/undefined measurements.
  - L273: `pointerEvents="box-none"` on the overlay container allows chart touch events to pass through while still rendering replay UI.
  - L292: `isOwnedByPanel` guard on the docked stack prevents rendering toolbar/sheet in non-owning panels.

- **Issues, Bugs & Risks:**
  - L158: `chartSymbol.trim().toUpperCase()` — if `chartSymbol` is `undefined` or `null`, this will throw. The prop is typed as `string` but runtime safety depends on parent validation.
  - L170: `pause()` is called without `await` — if `pause()` is async and triggers state changes, there could be a race with `saveCursorSnapshotNow()` on L172.
  - L205: The BackHandler effect depends on `[editingPosition, panelId]` but reads many store values via `useReplayStore.getState()` (L215–247). This is intentional (reading current state at back-press time) but means the handler closure captures stale `editingPosition` if it changes between renders without re-registering the handler. However, since `editingPosition` is in the dependency array, this should be safe.
  - L232–234: The condition `!st.activePanelId || st.activePanelId !== panelId || st.status === 'idle'` returns `false` (allows system back handling) but only after checking earlier conditions. If replay is idle and no other modal is open, the back button passes through to the system, which is correct behavior.
  - L301: `onDismissPopoversRef` is passed as a ref to `ReplayToolbar` — if the toolbar component doesn't properly synchronize this ref's `.current` value, the back handler at L211 may not dismiss popovers correctly.
  - L337: `zIndex: 28` is a magic number without documentation of what other zIndex values exist in the app's layer hierarchy, risking z-order conflicts.

- **Recommended Changes & Improvements:**
  - Add null-safety check at L158: `(chartSymbol ?? '').trim().toUpperCase()` to handle edge cases where the prop might be undefined at runtime.
  - Add comment at L337 documenting the zIndex layer hierarchy or reference a constants file that defines all zIndex values.
  - Consider extracting the BackHandler logic into a custom hook (e.g., `useReplayBackHandler`) for better testability and separation of concerns.
  - Add `console.warn` or telemetry on L243 (`exitReplay({ saveSession: false, showSummary: false })`) to track how often users exit via back button without saving, which could inform UX improvements.


---
<!-- chunk:m17-c005 in=4417 out=4904 verified=true -->

## `src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx` (Lines 1–262 of 262)

- **Purpose:** This file implements `ReplayBarSelectorOverlay`, a non-blocking, TradingView-style touch overlay for the Bar Replay feature. It provides a draggable "scissors" handle that the user can position horizontally over the chart to select the exact bar at which replay should begin. The overlay also renders a dimmed shroud covering future bars to the right of the cut position, a vertical accent cut line, and a floating time-axis pill showing the formatted date/time at the selected position. It is scoped to appear only when the replay store indicates the current panel is in `'selecting'` status.

- **Why We Use It:** In the Bar Replay workflow, users need to visually scrub through historical candles and pick the precise bar where replay should start. This component wraps that interaction as a React Native overlay that coexists with an underlying WebView-rendered chart without blocking native 1-finger pan and 2-finger pinch-zoom gestures on the chart itself (achieved via `pointerEvents="box-none"` on the root container). It integrates tightly with the Zustand-based `useReplayStore` for state management and haptics feedback for mobile UX polish.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `React`, `useEffect`, `useMemo`, `useRef`, and `useState` — standard React hooks used for lifecycle effects, memoized pan-responder construction, refs for imperative access during gesture callbacks, and local state for drag position and drag-in-progress flag.

  - **L2–7:** Imports `PanResponder`, `StyleSheet`, `Text`, and `View` from `react-native`. `PanResponder` is the core interaction primitive enabling the horizontal drag gesture; `StyleSheet` provides compiled style objects; `Text` renders date labels; `View` provides layout containers.

  - **L8:** Imports `Ionicons` from `@expo/vector-icons/Ionicons`. Used later (L190) to render a "cut" icon inside the draggable scissors badge.

  - **L9:** Imports `useIsDarkTheme` from `../../../state/themeMode`. This custom hook returns a boolean indicating whether the app is in dark mode, which drives conditional background colors on the future shroud (L149).

  - **L10:** Imports `useTheme` from `../../../ui/theme/useTheme`. Returns a theme token object `T` whose `T.accent` property is used for the cut line color, scissors badge background, and pill background color.

  - **L11:** Imports `triggerReplayHapticImpact` and `triggerReplayHapticSelection` from `../haptics`. These provide haptic feedback during drag start (selection haptic) and drag release (medium impact haptic), standard mobile UX patterns for tactile confirmation.

  - **L12:** Imports `useReplayStore` from `../useReplayStore`. This is the Zustand store that holds global replay state including `activePanelId`, `status`, and `previewTimeSec`. The component subscribes to specific slices to avoid unnecessary re-renders.

  - **L14–22:** Defines the `ReplayBarSelectorOverlayProps` interface. `panelId` identifies which chart panel owns this overlay. `chartWidth` and `chartHeight` are the dimensions of the chart area. `onQueryTimeAtX` is a callback that asks the WebView to resolve which bar corresponds to a given X coordinate (optionally committing). `onCommitCutTime` directly commits a time value as the selected replay start bar. `topOffset` and `bottomOffset` are optional layout offsets defaulting to 56 and 96 respectively (presumably to account for toolbar/header areas).

  - **L24–25:** Defines `WEEKDAYS` and `MONTHS` constant arrays for formatting UTC dates. `as const` ensures these are treated as readonly tuples, which is good TypeScript practice for lookup tables.

  - **L27–39:** Exports `formatReplayAxisDateUtc(timeSec)` — a utility function that converts a Unix timestamp in seconds to a human-readable UTC date string like `"Re: Wed 15 Mar '24 09:30"`. Returns `"Re: Select bar"` for null/invalid/non-positive values (L28–30). Converts seconds to milliseconds (L31), extracts UTC day-of-week, date, month, 2-digit year, hour, and minute (L32–37). This is also used internally at L208 for the pill text display.

  - **L41–49:** JSDoc comment block explaining the component's design philosophy. Key insight: `pointerEvents="box-none"` on the root View allows touch events to pass through to the underlying WebView chart for 1-finger pan and 2-finger pinch-zoom, while the scissors handle itself still captures touches within its bounds. Users can tap the chart directly (triggering `REPLAY_START_BAR_SELECTED` from the WebView) or drag the scissors handle.

  - **L50:** Declares `ReplayBarSelectorOverlay` as `React.FC<ReplayBarSelectorOverlayProps>` wrapped in `React.memo`. The memoization prevents unnecessary re-renders when parent re-renders but props haven't changed. This is important for performance in a chart application that may re-render frequently.

  - **L51–58:** Destructures props: `panelId`, `chartWidth`, `chartHeight`, `onQueryTimeAtX`, `onCommitCutTime`. Sets default values for `topOffset = 56` and `bottomOffset = 96` (L56–57). These defaults position the overlay relative to the chart area.

  - **L59–60:** Calls `useIsDarkTheme()` to get `isDark` boolean and `useTheme()` to get theme token object `T`. These drive conditional styling (dark vs. light shroud opacity at L149).

  - **L62–64:** Subscribes to three specific slices of `useReplayStore` using individual selectors rather than destructuring the entire store. This is a Zustand best practice — selecting individual state slices minimizes re-render scope. `activePanelId` determines if this overlay is the active one, `status` determines if replay is in `'selecting'` mode, and `previewTimeSec` holds the currently-previewed time under the scissors position.

  - **L66–68:** Computes `isVisible` as true only when both `activePanelId === panelId` AND `status === 'selecting'` (L66). This ensures the overlay only renders for the currently active panel in selection mode. `safeWidth` and `safeHeight` clamp dimensions to minimum 120×160 to prevent layout breaks on very small or zero-sized containers (L67–68).

  - **L70–71:** `cutX` state initialized to 55% of safe width (rounded). This positions the scissors slightly right of center by default, a UX choice that gives more room for historical bars to the left. `dragging` tracks whether the user is actively dragging the handle.

  - **L73–78:** Refs for imperative access during gesture callbacks: `cutXRef` mirrors `cutX` state (L73–74), `dragStartXRef` stores the X position where the drag began (L75), `previewTimeRef` mirrors `previewTimeSec` (L76–77), and `lastQueryAtRef` tracks throttling timestamp (L78). These refs are necessary because PanResponder callbacks capture stale closure values; refs provide the latest values.

  - **L80–87:** `useEffect` that resets `cutX` to `Math.round(safeWidth * 0.55)` whenever the overlay becomes visible or the chart width changes (L81–87). The early return on `!isVisible` (L82) prevents unnecessary state updates when the overlay is hidden. It also calls `onQueryTimeAtX(initialX, false)` (L86) to trigger an initial bar query at the default position, so the time pill shows a meaningful value immediately upon entering selection mode.

  - **L89–129:** Memoized `PanResponder` created via `useMemo`. Dependencies: `[safeWidth, panelId, onQueryTimeAtX, onCommitCutTime]` (L128). This ensures the pan handler is recreated only when essential values change.
    - **L92:** `onStartShouldSetPanResponder: () => true` — unconditionally claims the touch. This is safe because the scissors handle is a small 48×48 target (L228–229), so it won't accidentally steal touches from other UI areas.
    - **L93:** `onMoveShouldSetPanResponder: () => true` — claims subsequent move touches unconditionally, continuing the gesture even if another responder tries to capture.
    - **L94–98:** `onPanResponderGrant` — saves the current `cutXRef.current` as `dragStartXRef.current` (L95), sets `dragging` to true (L96), and fires a selection haptic (L97). The haptic provides immediate tactile confirmation that the handle has been grabbed.
    - **L99–108:** `onPanResponderMove` — computes `clampedX` as `dragStartXRef.current + gesture.dx` clamped to `[24, safeWidth - 56]` (L100). The 24pt left margin and 56pt right margin (pillWidth + padding) prevent the handle from going off-screen. Updates `cutX` state and `cutXRef` (L101–102). Throttles `onQueryTimeAtX` calls to every 40ms (L103–107) using `Date.now()` comparison with `lastQueryAtRef`. This prevents overwhelming the WebView with query requests during rapid dragging while keeping the response smooth enough.
    - **L109–123:** `onPanResponderRelease` — sets `dragging` to false (L110), fires a medium impact haptic (L111). Calls `onQueryTimeAtX(cutXRef.current, true)` to ask the WebView to resolve and commit the exact bar at the release position (L113, comment on L112 explains this). Then checks if `previewTimeRef.current` is a finite number as a fallback (L114–115). If available, schedules a 140ms timeout (L116) that re-reads the store state via `useReplayStore.getState()` (L117) and conditionally calls `onCommitCutTime(fallbackTime)` (L119) only if the panel is still active and still in selecting mode (L118). This fallback handles the case where the WebView doesn't respond to the commit query — the preview time serves as the best available approximation.
    - **L124–126:** `onPanResponderTerminate` — resets `dragging` to false. This handles the case where the system interrupts the gesture (e.g., incoming phone call). Notably, it does NOT attempt to commit, which is a reasonable design choice since the gesture was interrupted.
    - **L128:** Dependency array for `useMemo` includes `safeWidth`, `panelId`, `onQueryTimeAtX`, `onCommitCutTime`. Notably does NOT include `isDark` or `T` because those only affect styling, not gesture logic.

  - **L131:** Early return of `null` when `!isVisible`. This is the guard that prevents rendering when the overlay shouldn't be shown.

  - **L133:** Computes `shroudLeft` as the clamped `cutX` position, representing the left edge of the future-shroud region. `Math.max(0, Math.min(safeWidth, cutX))` ensures it stays within bounds.

  - **L134:** Computes `handleTop` as `topOffset + Math.max(48, Math.round(safeHeight * 0.42))`. This places the handle vertically at 42% of the chart height (with a minimum of 48pt from the top offset), roughly centering it in the upper portion of the chart area.

  - **L135–136:** `pillWidth` is hardcoded at 172pt. `pillLeft` centers the pill on the cut position but clamps it within `[8, safeWidth - pillWidth - 8]` to prevent overflow on narrow screens.

  - **L139:** Root `<View>` uses `pointerEvents="box-none"` — the critical design decision that allows touches to pass through to the WebView underneath while still allowing child Views (the scissors handle) to capture their own touches.

  - **L141–152:** Renders the future shroud — a dimmed overlay covering the area to the right of the cut position. `pointerEvents="none"` (L142) ensures this overlay never captures touches. Uses absolute positioning with `top`, `bottom`, and `left` offsets. Background color is semi-transparent black in dark mode (0.42 opacity) or a subtle slate in light mode (0.14 opacity) at L149.

  - **L154–166:** Renders the 2pt vertical accent cut line at `shroudLeft - 1`. Uses the theme's `accent` color (L163). `pointerEvents="none"` (L156) ensures it doesn't intercept touches. The `-1` offset positions the line visually at the left edge of the shroud.

  - **L168–192:** Renders the draggable scissors handle. The outer View (L169–179) is a 48×48 touch target with `accessibilityRole="adjustable"` (L171) and a descriptive label (L172), meeting accessibility guidelines for touch targets. The inner badge View (L181–188) is a 36×36 circle with the accent background color and a scale transform of 1.12 when dragging (L186) — providing visual feedback during interaction. Contains an Ionicons "cut" icon at size 18 in white (L190).

  - **L194–210:** Renders the time-axis pill at the bottom of the chart area. `pointerEvents="none"` (L196) prevents it from capturing touches. Positioned at `bottomOffset + 6` from the bottom (L201). Width is the fixed `pillWidth` (172pt). Shows the formatted date/time text via `formatReplayAxisDateUtc(previewTimeSec)` (L208). `numberOfLines={1}` (L207) prevents text wrapping.

  - **L215–261:** StyleSheet definitions:
    - **L216–220:** `futureShroud` — absolute positioning, right-aligned, z-index 14.
    - **L221–225:** `cutLine` — absolute, 2pt width, z-index 15 (above shroud).
    - **L226–233:** `scissorsHitTarget` — absolute, 48×48, centered content, z-index 18 (above cut line).
    - **L234–245:** `scissorsBadge` — 36×36 circle (borderRadius: 18), centered, with shadow (iOS) and elevation 6 (Android) for cross-platform depth.
    - **L246–254:** `timeAxisPill` — absolute, 24pt height, rounded corners, centered content, z-index 17 (below scissors but above cut line).
    - **L255–260:** `timeAxisPillText` — white, 11pt font size, bold weight 700, tabular-nums for monospaced digit rendering.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI component that communicates with the WebView and Zustand store, not directly with backend services.

- **Strengths:**
  - **L139:** `pointerEvents="box-none"` on root is a well-reasoned architectural decision that allows the underlying WebView to retain native gesture handling (pan/zoom) while overlay children can still capture touches.
  - **L100:** Clamping `clampedX` to `[24, safeWidth - 56]` prevents the scissors handle from being dragged off-screen, a common edge case on narrow mobile screens.
  - **L103–107:** Throttling `onQueryTimeAtX` to 40ms intervals prevents WebView message flooding during rapid drag gestures while maintaining responsive visual feedback.
  - **L114–121:** The fallback mechanism using `previewTimeRef` with a 140ms timeout and store state re-check is a robust pattern for handling WebView commit failures gracefully.
  - **L171–172:** Accessibility attributes (`accessibilityRole="adjustable"`, `accessibilityLabel`) meet WCAG touch target guidelines.
  - **L62–64:** Individual Zustand selectors (`useReplayStore((s) => s.activePanelId)`, etc.) minimize re-render scope — a Zustand best practice.
  - **L27–39:** `formatReplayAxisDateUtc` is exported as a standalone utility, enabling reuse in other components (e.g., tooltips, legends).
  - **L228–229:** 48×48pt touch target meets Apple's and Google's minimum touch target recommendations (44×44pt).

- **Issues, Bugs & Risks:**
  - **L100:** The right clamp bound `safeWidth - 56` uses a hardcoded `56` that happens to match the default `topOffset`/`bottomOffset` value (L57). This is coincidental — the right clamp should arguably use `pillWidth + 8` (172 + 8 = 180) or a named constant, not a magic number that could diverge from the pill dimensions. As written, on a screen narrower than ~112pt, the clamp range would be negative (`24` to a negative number), potentially producing an invalid `Math.max(24, Math.min(negative, x))` which would always return 24.
  - **L70:** `cutX` is initialized to `Math.round(safeWidth * 0.55)` using the initial `safeWidth`, but `safeWidth` could change if the chart resizes. The `useEffect` at L81–87 handles this for `isVisible` transitions, but if the component renders with `isVisible=true` and `safeWidth` changes without `isVisible` toggling, the `cutX` state won't update (the effect depends on `safeWidth` so it would fire, but the dependency might cause unnecessary resets during resize while dragging).
  - **L116–121:** The 140ms `setTimeout` fallback is a magic number. On slow devices or under heavy load, 140ms might not be enough for the primary path to resolve, causing the fallback to fire incorrectly. Conversely, it adds an artificial delay to what could otherwise be immediate.
  - **L124–126:** `onPanResponderTerminate` only sets `dragging=false` but doesn't commit or clean up any pending state. If the system terminates the responder (e.g., app backgrounding), the user's selected position is silently lost without a commit attempt.
  - **L89–128:** The `useMemo` dependency array includes `onQueryTimeAtX` and `onCommitCutTime` — if these are not wrapped in `useCallback` at the call site, they would create a new function reference on every parent render, causing the `panResponder` to be recreated unnecessarily, defeating the purpose of `useMemo`.
  - **L149:** Dark mode opacity `0.42` and light mode `0.14` are hardcoded magic numbers. These should ideally be theme tokens for consistency and easy adjustment.
  - **L24–25:** `WEEKDAYS` and `MONTHS` are hardcoded in English. This won't work for localized apps.
  - **L50:** `React.memo` is used without a custom comparison function. If `onQueryTimeAtX` or `onCommitCutTime` are inline functions (not `useCallback`-wrapped), the memo will be ineffective since every render creates new function references.

- **Recommended Changes & Improvements:**
  - **L100:** Replace the magic number `56` with a named constant like `SCISSORS_RIGHT_MARGIN` that is semantically connected to the pill width or another meaningful UI constant.
  - **L116–121:** Make the 140ms timeout configurable via a constant (e.g., `FALLBACK_COMMIT_DELAY_MS`) with a comment explaining the rationale, and consider whether the fallback should check for a "pending" state flag to avoid racing with the primary commit path.
  - **L124–126:** Add commit logic to `onPanResponderTerminate` as a safety net, similar to `onPanResponderRelease`, so that interrupted gestures don't silently lose the user's selection.
  - **L24–25:** Consider making `WEEKDAYS` and `MONTHS` configurable or locale-aware if the app supports multiple languages.
  - **General:** Verify at the call site that `onQueryTimeAtX` and `onCommitCutTime` are wrapped in `useCallback` to ensure the `React.memo` and `useMemo` optimizations are effective.
  - **L149:** Extract the hardcoded opacity values (`0.42`, `0.14`) into the theme system for consistency with the rest of the theme token architecture.


---
<!-- chunk:m17-c006 in=9267 out=7244 verified=true -->

## `src/features/bar-replay/components/ReplayDatePickerModal.tsx` (Lines 1–471 of 471)

- **Purpose:** This file implements a full-featured UTC date/time picker modal specifically for the Bar Replay engine. It provides a Monday-first interactive calendar grid, free-form text inputs for `YYYY-MM-DD` date and `HH:MM` time, month navigation arrows, a "Select the first available day" shortcut CTA, inline validation with error messages, and Cancel / "Go to Date" confirmation actions. It is a self-contained modal component consumed within the bar replay feature.

- **Why We Use It:** During replay playback, users need to jump to a specific historical bar/period. This modal bridges the gap between precise manual date entry and quick calendar navigation, supporting UTC-only semantics (critical for deterministic replay). It is tightly coupled to the `useReplayStore` Zustand store — reading `datePickerOpen` to control visibility, and calling `selectDateTime` / `selectFirstAvailableDay` to commit the chosen timestamp back into the replay engine's cursor state. The component follows the project's design system (`FastPressable`, `OVERLAY_MODAL_PROPS`, `replayTheme` palette, shared typography tokens) and accessibility conventions.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `React`, `useEffect`, `useMemo`, `useState` — standard React hooks used for lifecycle initialization, memoized calendar cell computation, and local form state.
  
  - **L2–L10:** Imports React Native primitives: `Modal` (overlay), `Platform` (OS-specific sizing), `ScrollView` (scrollable modal content), `StyleSheet` (static styles), `Text`, `TextInput` (date/time input fields), `View` (layout containers).
  
  - **L11:** Imports `FastPressable` aliased as `Pressable` — a performance-optimized pressable component from the shared UI library, likely using native touch handling optimizations over the standard RN `Pressable`.
  
  - **L12:** Imports `OVERLAY_MODAL_PROPS` — a shared constant object spread into the `<Modal>` component to enforce project-wide modal configuration (animation, hardware back behavior, etc.).
  
  - **L13:** Imports typography design tokens (`FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS`) — ensures consistent font sizing, semibold/medium weights, tabular numeral rendering for numeric date displays, and platform-appropriate text metrics.
  
  - **L14:** Imports `Ionicons` from `@expo/vector-icons` — provides the icon set used for close button, navigation chevrons, and the flag icon on the "first available day" CTA.
  
  - **L15:** Imports `useIsDarkTheme` — a React hook from the theme mode state that returns a boolean indicating whether dark mode is active, used to select the correct color palette.
  
  - **L16:** Imports `triggerReplayHapticImpact` and `triggerReplayHapticSelection` — haptic feedback utilities specific to the replay feature. Selection haptics fire on day taps and month navigation; impact haptics fire on confirm actions with varying intensity levels.
  
  - **L17:** Imports `getReplayPalette` — factory function that returns a theme-aware color palette object (sheet background, input backgrounds, control backgrounds, borders, text colors, accent colors, etc.) based on dark/light mode.
  
  - **L18:** Imports `useReplayStore` — the Zustand store for the bar replay feature. This component subscribes to `datePickerOpen`, `cursorSec`, `setDatePickerOpen`, `selectDateTime`, and `selectFirstAvailableDay`.
  
  - **L20–L33:** Defines `MONTH_NAMES` as a const-asserted array of 12 English month names. Used in the month navigation header display at L226. The `as const` assertion ensures immutability.
  
  - **L35:** Defines `MONDAY_FIRST_DAYS` as a const-asserted array of 7 abbreviated day names starting with Monday. This is the Monday-first calendar convention (as opposed to Sunday-first), used for the weekday header row.
  
  - **L37–L39:** Utility function `pad2` — takes a number and returns a zero-padded 2-character string (e.g., `3` → `"03"`). Used for formatting day/month values in the date input string.
  
  - **L41–L51:** `buildMondayFirstCalendarCells` — constructs a flat array of `number | null` cells for a given year/month. Uses `Date.UTC` to avoid timezone drift. Computes `firstDowUtc` (0=Sun..6=Sat), then `(firstDowUtc + 6) % 7` to get leading blanks for Monday-first layout. `daysInMonth` is obtained via the `Date.UTC(year, monthIndex + 1, 0)` trick (day 0 of next month = last day of current month). Fills the array with nulls for leading blanks, then day numbers 1..daysInMonth, then trailing nulls to pad to a multiple of 7. This ensures a clean 7-column grid.
  
  - **L53–L56:** JSDoc comment describing the component as a UTC Date/Time picker modal with interactive Monday-first calendar, YYYY-MM-DD + HH:MM inputs, and "Select the first available day" CTA.
  
  - **L57:** Component signature — `ReplayDatePickerModal` as a functional component (`React.FC`). No props — all state is derived from the Zustand store and local state.
  
  - **L58–L59:** `isDark` from `useIsDarkTheme()` determines the color palette variant. `palette` is the full theme-aware color object from `getReplayPalette(isDark)`.
  
  - **L61–L65:** Zustand store subscriptions: `datePickerOpen` controls modal visibility; `cursorSec` is conditionally subscribed (only when modal is open) to avoid unnecessary re-renders; `setDatePickerOpen` closes the modal; `selectDateTime` commits a specific Unix timestamp; `selectFirstAvailableDay` jumps to the earliest available replay bar.
  
  - **L67–L72:** Local state for the date picker form: `viewYear` (calendar navigation year, defaults to 2026), `viewMonth` (calendar month index), `selectedDay` (currently highlighted day), `dateInput` (text input value for date string), `timeInput` (text input value for time string), `error` (validation error message or null).
  
  - **L74–L87:** `useEffect` for initialization when the modal becomes visible. Uses `cursorSec` as the base timestamp; if null, falls back to `Date.now() - 86_400_000` (24 hours ago). Extracts UTC year/month/day/hours/minutes and sets all form state fields. Clears any previous error. Dependencies are `[visible, cursorSec]` — reinitializes each time the modal opens or the cursor changes while open.
  
  - **L89–L92:** `useMemo` for `cells` — memoizes the calendar grid array computation based on `viewYear` and `viewMonth`. Avoids recomputing the calendar layout on every render.
  
  - **L94:** Early return `null` when `!visible` — the modal is not rendered when closed. This is redundant with the `<Modal visible={visible}>` but provides an additional guard.
  
  - **L96–L103:** Destructures palette colors into local variables for readability: `surfaceBg`, `inputBg`, `controlBg`, `borderCol`, `borderSubtle`, `textPrimary`, `textMuted`, `accent`. These are used throughout the JSX.
  
  - **L105–L110:** `shiftMonth` — triggers selection haptic feedback, computes the next month via `Date.UTC(viewYear, viewMonth + delta, 1)`, and updates `viewYear`/`viewMonth` state. Handles month wrapping correctly because `Date.UTC` normalizes month overflow/underflow.
  
  - **L112–L117:** `handleSelectDay` — triggers haptic, sets `selectedDay`, reconstructs the full `dateInput` string using the current `viewYear`, `viewMonth`, and the tapped day. Clears any error. This ensures clicking a calendar day updates the date input field in sync.
  
  - **L119–L146:** `handleConfirm` — validates both `dateInput` and `timeInput` via regex (`/^(\d{4})-(\d{2})-(\d{2})$/` and `/^(\d{2}):(\d{2})$/`). Checks month range (0–11), day range (1–31), hour range (0–23), minute range (0–59). Converts to Unix seconds via `Math.floor(Date.UTC(...) / 1_000)`. Checks `Number.isFinite` and positive timestamp. On success, triggers medium haptic impact and calls `void selectDateTime(unixSec)`. The `void` keyword explicitly discards the Promise return value.
  
  - **L148–L155:** Renders the `<Modal>` with `OVERLAY_MODAL_PROPS` spread, `transparent` background, `fade` animation, and `onRequestClose` handler (Android hardware back button) that closes the modal.
  
  - **L156–L157:** Modal root `View` with `styles.modalRoot`. A backdrop `Pressable` with `StyleSheet.absoluteFillObject` positioning — tapping outside the card dismisses the modal.
  
  - **L158–L163:** Card container `View` with theme-aware background and border. Contains a `ScrollView` with `showsVerticalScrollIndicator={false}`, `keyboardShouldPersistTaps="always"` (keeps keyboard visible when tapping other elements), and conditional `canCancelContentTouches` for iOS only.
  
  - **L164–L173:** Header row with title "Select Replay Date (UTC)" and a close button (`X` icon) positioned to the right. Close button has `hitSlop={8}` for accessibility and triggers `setDatePickerOpen(false)`.
  
  - **L175–L214:** Comment "YYYY-MM-DD + HH:MM inputs" labels the input row. Two `TextInput` fields side-by-side: the date input (L179–L199) with inline regex validation that updates `viewYear`/`viewMonth`/`selectedDay` when the typed date matches the expected format, and the time input (L203–L212) with simple error clearing on change. Both use theme-aware backgrounds and border colors.
  
  - **L216–L235:** Month navigation section. Comment "Month navigation". Left chevron calls `shiftMonth(-1)`, right chevron calls `shiftMonth(1)`. The month title displays `MONTH_NAMES[viewMonth]` followed by `viewYear`. Both nav buttons have `hitSlop={6}`.
  
  - **L237–L244:** Weekday header row labeled by comment "Monday-first weekday header". Maps over `MONDAY_FIRST_DAYS` to render 7 centered text cells.
  
  - **L246–L275:** Day cells grid labeled "Day cells". Maps over the memoized `cells` array. Null cells render as empty spacer views (L249–L251). Real day cells check if the day is selected by comparing `dateInput` against the current view's formatted date OR matching `selectedDay` (L252–L254). Selected days get accent background with `borderRadius: 18` for circular shape (L261). Day text is white when selected, otherwise theme primary color (L267).
  
  - **L277–L292:** "Select the first available day" CTA button. Triggers light haptic on press and calls `void selectFirstAvailableDay()`. Uses `accentSoft` background and `accentBorder` border color, with a flag-outline icon and accent-colored text.
  
  - **L294:** Conditional error message display — renders a red-colored text element only when `error` is non-null. Uses `palette.loss` color (red/negative theme color).
  
  - **L296–L309:** Footer with two action buttons: "Cancel" (closes modal, uses `controlBg` background with hairline border) and "Go to Date" (triggers `handleConfirm`, uses accent background). Both have flex:1 for equal width.
  
  - **L310–L315:** Closes `ScrollView`, card `View`, root `View`, and `Modal`. Component function ends at L315.
  
  - **L317:** `IS_IOS` constant — computed once at module level for platform-conditional styling throughout the stylesheet.
  
  - **L319–L470:** `StyleSheet.create` block defining all component styles. Each style uses the `IS_IOS` conditional pattern for cross-platform pixel-level tuning:
    - `modalRoot` (L320–L324): Flex container centering, platform-specific padding (20 iOS / 16 Android).
    - `backdrop` (L325–L327): Absolute fill overlay.
    - `card` (L328–L334): Rounded corners, border, max-height 86% to prevent overflow, z-index 2.
    - `header` (L335–L342): Row layout with space-between, bottom border separator.
    - `title` (L343–L349): Large semibold text with negative letter-spacing and text metrics.
    - `closeBtn` (L350–L356): Small square button with circular border-radius.
    - `inputRow` (L357–L361): Row with gap for date/time inputs side by side.
    - `inputColWide` (L362–L365): Flex 1.5 for the wider date input column.
    - `inputColTime` (L366–L369): Flex 1 for the narrower time input column.
    - `label` (L370–L374): Extra-small medium-weight text.
    - `input` (L375–L385): Styled text input with tabular nums font variant for aligned digits.
    - `monthHeader` (L386–L391): Row with space-between for month navigation.
    - `navBtn` (L392–L398): Small square buttons for month arrows.
    - `monthTitle` (L399–L403): Base-size semibold text for month name display.
    - `weekRow` (L404–L407): Row for weekday header cells.
    - `weekCell` (L408–L414): Equal-width centered text cells.
    - `daysGrid` (L415–L419): Wrapping row layout for the calendar grid.
    - `dayCell` (L420–L425): 14.285% width (1/7) cells with platform-specific height.
    - `dayText` (L426–L431): Medium-weight tabular-nums text.
    - `firstAvailBtn` (L432–L441): Centered row with gap, rounded corners, bottom margin.
    - `firstAvailText` (L442–L446): Small uiSemibold text for the CTA label.
    - `errorText` (L447–L453): Red error message styling.
    - `footer` (L454–L457): Row with gap for action buttons.
    - `actionBtn` (L458–L464): Equal-width buttons with platform-specific height.
    - `actionText` (L465–L469): Medium semibold button text.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All data flow is through the Zustand store (`useReplayStore`) which abstracts backend interaction.

- **Strengths:**
  1. **L41–L51:** `buildMondayFirstCalendarCells` correctly uses `Date.UTC` throughout, avoiding local timezone contamination — critical for a UTC-only replay system.
  2. **L62:** Conditional subscription pattern `s.datePickerOpen ? s.cursorSec : null` prevents unnecessary re-renders when the modal is closed and `cursorSec` changes frequently during playback.
  3. **L89–L92:** Memoized calendar cells computation avoids redundant grid recalculation.
  4. **L120–L143:** Thorough validation in `handleConfirm` with regex format checking, range validation, and `Number.isFinite` guard against invalid Date constructions.
  5. **L161–L162:** `keyboardShouldPersistTaps="always"` and platform-specific `canCancelContentTouches` ensure good UX when interacting with text inputs inside the modal.
  6. **L317:** `IS_IOS` computed once at module scope avoids per-render platform checks.
  7. **Platform-conditional styling throughout** (L320–L470) provides pixel-perfect rendering on both iOS and Android.

- **Issues, Bugs & Risks:**
  1. **L67–L68:** Default `viewYear` of 2026 and `viewMonth` of 0 (January) are arbitrary hardcoded values. If the modal opens without `cursorSec` being set and the `useEffect` hasn't run yet, there could be a brief flash of incorrect state. However, since the `useEffect` runs synchronously on mount when `visible=true`, this is a minor concern.
  2. **L135:** Day validation allows values up to 31 for all months, which would accept e.g., February 31. `Date.UTC` would silently roll this to March 2/3, but the user wouldn't know their input was invalid. The calendar click path (L112–L117) is safe because `daysInMonth` constrains valid days, but the manual text input path is permissive.
  3. **L252–L254:** The `isSelected` logic uses `||` (OR) between the date string comparison and `selectedDay` check. This means if the user types a date via the text input that doesn't match the current `viewYear`/`viewMonth`, the day cell could incorrectly highlight based on `selectedDay` alone. The `viewYear`/`viewMonth` state could be stale relative to `dateInput` if the user types a partial date.
  4. **L248:** `cells.map` key uses `day-${day}` which could have duplicate keys if the grid somehow contains duplicate day numbers. In practice this shouldn't happen given the algorithm, but a key collision is theoretically possible.
  5. **L145:** `void selectDateTime(unixSec)` discards the Promise. If `selectDateTime` throws or rejects, the error is silently swallowed. There's no error boundary or `.catch()` handler.
  6. **L76:** The fallback `Date.now() - 86_400_000` when `cursorSec` is null is a magic number (24 hours in ms). This could produce unexpected behavior if the replay data doesn't extend 24 hours back.
  7. **L294:** Error text uses `palette.loss` which is a semantic "loss" color (typically red in trading contexts). This is reused for validation errors, which could be confusing if the user associates "loss" with financial loss rather than input errors.

- **Recommended Changes & Improvements:**
  1. **L135:** Add per-month day count validation using a helper like `daysInMonthFn(y, m)` to reject impossible dates (e.g., Feb 30) at the `handleConfirm` level.
  2. **L145 & L281:** Add `.catch()` error handling to the `selectDateTime` and `selectFirstAvailableDay` Promise calls to surface any backend/store errors to the user.
  3. **L76:** Consider extracting `86_400_000` into a named constant like `ONE_DAY_MS` for readability.
  4. **L252–L254:** Consider simplifying the selection logic to rely solely on `dateInput` matching the current view's date format, rather than the `||` fallback to `selectedDay` which can cause visual inconsistency.
  5. **L294:** Consider using a dedicated `errorColor` token rather than `palette.loss` to separate validation error semantics from financial loss semantics.

---

## `src/features/bar-replay/components/ReplayExitConfirmModal.tsx` (Lines 1–177 of 177)

- **Purpose:** This file implements an exit/logout confirmation modal for the Bar Replay feature. It presents a "Log out of this replay?" dialog with a description warning that simulated trades and drawings will be discarded, an unchecked-by-default checkbox to optionally save the replay session, and Cancel / "Log out" action buttons. It serves as a safety gate before the user exits replay mode.

- **Why We Use It:** Exiting replay mode is a destructive action (discards simulated trades, drawings, and session state). This confirmation modal prevents accidental data loss by requiring explicit user confirmation. The "Save this replay" checkbox provides an opt-in mechanism to persist the session for later review. This component is tightly coupled to `useReplayStore` — it subscribes to `exitConfirmOpen` for visibility control, `setExitConfirmOpen` to close the modal, and `exitReplay` to execute the actual exit with the user's save preference.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `React`, `useEffect`, `useState` — hooks for lifecycle management (resetting checkbox on modal open) and local checkbox state.
  
  - **L2:** Imports `Modal`, `Platform`, `StyleSheet`, `Text`, `View` from React Native — no `TextInput` or `ScrollView` needed here since this is a simpler confirmation dialog without form inputs.
  
  - **L3:** Imports `FastPressable` aliased as `Pressable` — same performance-optimized pressable used across the codebase.
  
  - **L4:** Imports `OVERLAY_MODAL_PROPS` — shared modal configuration constant (consistent with the DatePickerModal pattern).
  
  - **L5:** Imports typography tokens (`FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TEXT_METRICS`) — note that `TABULAR_NUMS` is not imported here (unlike DatePickerModal) since there are no numeric/aligned displays in this modal.
  
  - **L6:** Imports `Ionicons` — used for the checkmark icon inside the checkbox when checked.
  
  - **L7:** Imports `useIsDarkTheme` — dark/light theme detection hook.
  
  - **L8:** Imports `triggerReplayHapticImpact` and `triggerReplayHapticSelection` — haptic feedback utilities for checkbox toggle (selection) and button presses (impact with varying intensity).
  
  - **L9:** Imports `getReplayPalette` — theme-aware color palette factory.
  
  - **L10:** Imports `useReplayStore` — Zustand store for replay state management.
  
  - **L12–L15:** JSDoc comment describing the component as an "Exit Confirmation Modal" with "Log out of this replay?" text, an unchecked-by-default "Save this replay" checkbox, and Cancel/Log out buttons.
  
  - **L16:** Component signature — `ReplayExitConfirmModal` as a `React.FC` with no props.
  
  - **L17–L18:** Theme detection and palette generation, identical pattern to other replay modals.
  
  - **L20–L22:** Store subscriptions: `exitConfirmOpen` (visibility flag), `setExitConfirmOpen` (close handler), `exitReplay` (the actual exit action that takes `{ saveSession, showSummary }` parameters).
  
  - **L24:** Local state `saveReplay` initialized to `false` — checkbox starts unchecked by default.
  
  - **L26–L31:** `useEffect` resets `saveReplay` to `false` whenever `visible` becomes true. Comment at L26: "Always reset checkbox to unchecked when modal opens." This ensures a clean state each time the modal is shown, preventing stale checkbox state from a previous invocation.
  
  - **L33:** Early return `null` when `!visible` — prevents rendering the modal when closed.
  
  - **L35–L39:** Destructures palette colors: `surfaceBg`, `borderCol`, `textPrimary`, `textMuted`, `accent`. Note: `textMuted` is declared but not used in this modal (the description text uses `palette.textSecondary` instead).
  
  - **L41–L48:** `<Modal>` with `OVERLAY_MODAL_PROPS`, `transparent`, `fade` animation, and `onRequestClose` for Android hardware back button dismissal.
  
  - **L49–L50:** Root `View` with backdrop `Pressable` that closes the modal on outside tap.
  
  - **L51–L55:** Card `View` with theme-aware styling. Title text "Log out of this replay?" and description text "Simulated trades and replay-only drawings are discarded when exiting Bar Replay." The description uses `palette.textSecondary` for a less prominent appearance.
  
  - **L57–L78:** Checkbox component built from a `Pressable` wrapping a `View` (checkbox box) and a `Text` (label). The `Pressable` has `accessibilityRole="checkbox"` and `accessibilityState={{ checked: saveReplay }}` for screen reader compatibility (L58–L59). On press, triggers selection haptic and toggles `saveReplay` via functional state updater (L60–L63). The checkbox box conditionally shows accent-colored background and border when checked (L70–L71), and renders a white checkmark icon when checked (L75). The label "Save this replay" is in primary text color (L77).
  
  - **L80–L102:** Actions section with two buttons in a row:
    - "Cancel" button (L81–L89): Triggers light haptic impact, calls `setExitConfirmOpen(false)` to close the modal without action. Uses `controlBg` background with hairline border.
    - "Log out" button (L90–L101): Triggers medium haptic impact, calls `exitReplay({ saveSession: saveReplay, showSummary: true })`. Uses `palette.sell` (red/negative) background to signal destructive action.
  
  - **L103–L107:** Closing tags for card `View`, root `View`, `Modal`, and component function.
  
  - **L109:** `IS_IOS` constant computed at module scope.
  
  - **L111–L176:** `StyleSheet.create` block:
    - `modalRoot` (L112–L116): Centered flex container with platform-specific padding.
    - `backdrop` (L117–L119): Absolute fill overlay.
    - `card` (L120–L126): Rounded corners, border, internal gap for vertical spacing between elements.
    - `title` (L127–L133): Large semibold text with negative letter-spacing.
    - `desc` (L134–L139): Small regular-weight description text.
    - `checkboxRow` (L140–L145): Row with gap and minimum height for touch target.
    - `checkboxBox` (L146–L153): 20×20 square with 1.5px border and rounded corners.
    - `checkboxLabel` (L154–L158): Medium-weight label text.
    - `actions` (L159–L163): Row with gap for action buttons, slight top margin.
    - `btn` (L164–L170): Equal-width buttons with platform-specific height and border-radius.
    - `btnText` (L171–L175): Medium semibold button text.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All actions delegate to `useReplayStore`'s `exitReplay` method.

- **Strengths:**
  1. **L58–L59:** Proper accessibility annotations (`accessibilityRole="checkbox"`, `accessibilityState`) ensure screen readers can identify and report the checkbox state.
  2. **L26–L31:** Checkbox reset on modal open prevents stale state leakage between modal invocations.
  3. **L62:** Functional state updater `(v) => !v` avoids potential stale closure issues with the boolean toggle.
  4. **L98:** Using `palette.sell` (red) for the "Log out" button correctly signals a destructive/irreversible action through established color semantics.
  5. **L93–L96:** The `exitReplay` call passes structured options `{ saveSession, showSummary }` — a clean API contract for the store action.
  6. **L144:** `minHeight` on `checkboxRow` ensures the touch target meets minimum accessibility size requirements (34–38px depending on platform).

- **Issues, Bugs & Risks:**
  1. **L38:** `textMuted` is destructured from the palette but never used in the component's JSX. This is dead code that adds unnecessary variable bindings.
  2. **L91–L96:** The `exitReplay` call's Promise return value is not handled with `void` or `.catch()`. If `exitReplay` is async and rejects, the error would result in an unhandled promise rejection. This is inconsistent with the DatePickerModal's pattern where `void selectDateTime(unixSec)` explicitly discards the Promise.
  3. **L91–L96:** There is no guard against double-clicking the "Log out" button. A user could tap it multiple times before the state updates, potentially calling `exitReplay` multiple times. A loading/disabled state or button disabling mechanism would prevent this.
  4. **L50:** The backdrop `Pressable` allows dismissing the modal without any confirmation, even if the user has checked "Save this replay" — this could lead to accidental dismissal without the user realizing their save preference hasn't been applied.
  5. **L94:** `showSummary: true` is hardcoded — it's unclear from this component whether the summary should always be shown on exit, or if this should be configurable based on the exit reason.

- **Recommended Changes & Improvements:**
  1. **L38:** Remove the unused `textMuted` destructuring to reduce dead code.
  2. **L91–L96:** Add `void` before `exitReplay(...)` for consistency with the codebase's Promise handling pattern, and/or add a `.catch()` handler to surface errors.
  3. **L91–L96:** Consider adding a local `submitting` or `loading` state that disables both buttons after one is pressed, preventing double-submit.
  4. **L50:** Consider adding a brief debounce or visual feedback on the backdrop press to prevent accidental dismissal, especially after the user has checked the "Save this replay" option.
  5. **General:** Consider adding `accessibilityLabel` to the checkbox `Pressable` to provide a more descriptive label than just the role, e.g., `accessibilityLabel="Save this replay checkbox"`.


---
<!-- chunk:m17-c007 in=7338 out=5913 verified=true -->

## `src/features/bar-replay/components/ReplayQuickTradeOverlay.tsx` (Lines 1–495 of 495)

- **Purpose:** This file implements the `ReplayQuickTradeOverlay` component — a native-parity inline Buy/Sell quick-trade bar designed specifically for the Bar Replay feature. It visually and functionally mirrors the live `ChartTradeInlineFooter` component, rendering SELL and BUY action tiles flanking a center lot stepper, with platform-specific adjustments for iOS. Orders are routed to an in-memory simulated broker (`simPlaceMarketOrder`) rather than a live backend. The component also includes a rejection banner for invalid trade attempts, throttled price quote updates at high replay speeds, and lot-size clamping/validation logic.

- **Why We Use It:** In the RTX5 Bar Replay feature, users need to practice simulated trading against historical candlestick data. This overlay provides the same UI as the live trading footer so users can build muscle memory. It is consumed by a parent replay panel that conditionally renders it inside the chart's top or bottom slot. The `React.memo` wrapper, throttled quote subscription, and imperative store reads are all performance optimizations to handle high-speed replay playback (≥5×) without overwhelming the React reconciler.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `React`, `useEffect`, and `useState` from the React library — standard hooks for component lifecycle, side-effect management, and local state for lot text, flash animations, and rejection messages.

  - **L2–8:** Imports `Platform`, `StyleSheet`, `Text`, `TextInput`, and `View` from `react-native` — core React Native primitives used to build the cross-platform trade overlay UI. `Platform` is used later to detect iOS for platform-specific style adjustments.

  - **L9:** Imports `FastPressable as Pressable` from a shared UI component — a performance-optimized pressable component used throughout the trade buttons instead of the standard `Pressable`, likely reducing tap latency or improving animation responsiveness.

  - **L10:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — used to render `chevron-down`, `chevron-up` (lot stepper arrows) and `information-circle` (rejection banner icon).

  - **L11:** Imports `useIsDarkTheme` from the theme state module — a custom hook that returns a boolean indicating whether the app is currently in dark mode, driving all color decisions throughout this component.

  - **L12:** Imports `splitFormattedChartTradePrice` from the chart's trade buttons feature — a utility that splits a formatted price string into `leading` and `trailing` parts (e.g., integer part and decimal/pip part), enabling the large-integer/small-decimal visual treatment matching live charts.

  - **L13–18:** Imports `baseStyles`, `darkStyles`, `lightStyles`, `textBaseStyles` from the `ChartTradeButtonsFeature/styles` module — these are shared style definitions ensuring visual parity between the live trade footer and this replay overlay. `baseStyles` provides common layout/typography, `darkStyles`/`lightStyles` provide theme-specific overrides for lot stepper icons, and `textBaseStyles` provides the lot input text styling.

  - **L19:** Imports `FONT_SIZE`, `FONT_WEIGHT`, `TEXT_METRICS` from the typography theme — used in the rejection banner text styling at L489–L492 to ensure consistent typography.

  - **L20:** Imports `isReplayTradingEnabled` from `../flags` — a feature flag gate. If replay trading is disabled, the entire component returns `null` at L179, preventing any trade UI from rendering.

  - **L21:** Imports `triggerReplayHapticImpact` and `triggerReplayHapticSelection` from `../haptics` — utility functions that fire platform-specific haptic feedback (impact for trade execution, selection for lot stepping) to provide tactile UX feedback.

  - **L22:** Imports `getReplayPalette` from `../replayTheme` — retrieves a color palette object specific to the replay feature, parameterized by dark/light mode. Contains colors like `sellPressed`, `buyPressed`, `sell`, `buy`, `dockBg`, `border`, `loss`, `textPrimary`, `sheetBg`, `accent`.

  - **L23:** Imports the `ReplayPriceQuote` type — a TypeScript type representing a bid/ask quote object with `bid` and `ask` numeric fields, used for the throttled quote display.

  - **L24:** Imports `useReplayStore` — a Zustand store hook for the replay state management. This store holds `activePanelId`, `status`, `simSymbolSnapshot`, `simQuote`, `simPlaceMarketOrder`, and speed information.

  - **L26–40:** Defines the `ReplayQuickTradeOverlayProps` interface. `panelId` (L27) identifies which replay panel this overlay belongs to. `placement` (L29) controls whether the bar sits at `top` or `bottom` (defaults to `bottom`), affecting rejection banner positioning. `displayDecimals` (L31) is a fallback decimal count. `fallbackBid`/`fallbackAsk` (L33–35) provide bid/ask values when the replay snapshot hasn't loaded yet. `buyColor`/`sellColor` (L37–39) allow the parent to override tile colors for exact live-chart parity.

  - **L42–46:** Helper function `getStepPrecision` — calculates the number of decimal places needed to represent a given step value. Converts the step to string, finds the decimal point, and returns the count of digits after it (capped at 4). This ensures lot values are displayed with appropriate precision matching the instrument's volume step.

  - **L48:** `IS_IOS` constant — `Platform.OS === 'ios'` check used extensively throughout to apply iOS-specific style adjustments (different padding, sizing, border treatment, text rendering).

  - **L50–64:** `ReplayPriceText` — a `React.memo`-wrapped sub-component that renders a price string using `splitFormattedChartTradePrice`. It splits the text into `parts.leading` (L58) and optional `parts.trailing` (L59–61), rendering the trailing part (decimal digits) in a different style (`actionBtnPriceTrailingText`). The `adjustsFontSizeToFit` prop (L56) only activates on non-iOS or when the text is longer than 7 characters, preventing iOS text sizing issues.

  - **L66–77:** JSDoc block explaining the component's purpose: it mounts in the same slot as `ChartTradeInlineFooter`, provides identical visual layout (`[SELL bid] [▾ lot ▴] [BUY ask]`, 40dp height), routes orders to `simPlaceMarketOrder`, and throttles quote repaints to ~12fps at high speeds while always reading the live quote for execution.

  - **L78–86:** Component definition — `React.memo`-wrapped functional component with destructured props: `panelId`, `placement` (default `'bottom'`), `displayDecimals`, `fallbackBid`/`fallbackAsk` (default `null`), `buyColor`, `sellColor`. The `React.memo` prevents unnecessary re-renders when parent props haven't changed.

  - **L87–89:** `isDark` from `useIsDarkTheme()`, `palette` from `getReplayPalette(isDark)`, and `themeStyles` conditionally selected based on dark mode — these drive all visual theming throughout the component.

  - **L91–94:** Zustand store selectors: `activePanelId` (which panel is active), `status` (replay lifecycle: `'idle'`, `'selecting'`, `'playing'`), `simSymbolSnapshot` (instrument info: symbol, volume constraints, digits), `simPlaceMarketOrder` (the simulated order placement function).

  - **L96–100:** Derived values from the symbol snapshot: `minVol` (minimum volume, defaults 0.01), `maxVol` (maximum volume, may be undefined), `stepVol` (volume step, defaults 0.01), `digits` (decimal places with fallback chain `simSymbolSnapshot?.digits → displayDecimals → 5`), `precision` (decimal precision from step via `getStepPrecision`).

  - **L102–104:** `displayQuote` state — initialized lazily from `useReplayStore.getState().simQuote`. This is the throttled display quote that may lag behind the actual store quote during high-speed playback.

  - **L105:** `lotText` state — initialized to `minVol.toFixed(precision)`, representing the current lot size input value as a string.

  - **L106:** `flashSide` state — tracks which side (`'BUY'`/`'SELL'`) is currently flashing for visual feedback on trade execution (150ms flash duration).

  - **L107:** `rejection` state — holds an error message string when a trade is rejected (invalid lot, selecting state, etc.), auto-cleared after 3200ms.

  - **L109–151:** Throttled quote subscription `useEffect`. The comment at L109 explains this provides instant updates when paused/slow, but throttles to ≤12fps at ≥5× speed. 
    - **L111–113:** Local variables: `lastEmitMs` tracks the last time a quote was emitted to state, `pendingTimer` holds an optional deferred timer for throttled updates, `lastFormatted` stores the last signature string to prevent duplicate re-renders.
    - **L115–121:** `pushQuote` helper: creates a signature from bid/ask with precision, returns early if unchanged (dedup), updates `lastEmitMs`, and calls `setDisplayQuote`.
    - **L123:** Initial push of current quote from the store.
    - **L125–143:** Zustand `subscribe` callback: filters to only react when the correct panel is active and status isn't `'idle'`. Computes `throttleMs` as 85ms when playing at ≥5× speed, otherwise 0ms. If throttle is 0 or elapsed time exceeds throttle, it clears any pending timer and pushes immediately. Otherwise, if no pending timer exists, it schedules a deferred push at `throttleMs - elapsed`.
    - **L145–150:** Cleanup function: unsubscribes from the store and clears any pending timer to prevent memory leaks and stale updates after unmount.
    - **L151:** Dependency array: `[panelId, digits]` — re-subscribes when the panel ID changes or digit precision changes.

  - **L153–171:** Lot text clamping `useEffect`. 
    - **L153:** `prevSymbolRef` tracks the previous symbol to detect symbol changes.
    - **L154–170:** When the symbol changes (L156), resets lot text to `minVol`. Otherwise, parses the current lot text (handling comma-as-decimal at L162), validates finiteness, clamps to `[minVol, maxVol]` range (L167–168), and only updates if clamping actually changed the value (L169 uses `1e-9` epsilon for float comparison).
    - **L171:** Dependencies: `[maxVol, minVol, precision, simSymbolSnapshot?.symbol]` — re-runs when any instrument constraint changes.

  - **L173–177:** Rejection auto-dismiss `useEffect` — sets a 3200ms timer to clear the rejection message, with proper cleanup. If `rejection` is falsy, returns early (no timer needed).

  - **L179:** Early return `null` if `isReplayTradingEnabled()` is false — feature flag gate prevents rendering entirely.

  - **L180:** Early return `null` if the panel isn't active or status is `'idle'` — only renders when this specific panel is the active replay.

  - **L182–190:** Derived validation values. `isSelecting` (L182) is true when status is `'selecting'` (user hasn't picked a starting bar). `parsedLot` (L183) converts lot text to number (replacing comma with dot). `lotValid` (L184–187) checks finiteness, minimum volume, and maximum volume. `canStepDown` (L189) checks if lot is above minimum. `canStepUp` (L190) checks if lot is below maximum (or max is undefined/unlimited).

  - **L192–195:** Effective bid/ask resolution — uses `displayQuote` if available, otherwise falls back to `fallbackBid`/`fallbackAsk` only if they are finite numbers. This ensures price tiles remain populated during the start-bar selection phase.

  - **L197–198:** Formatted bid/ask display strings — uses `toFixed(digits)` or shows `'--'` placeholder if no effective value is available.

  - **L200–208:** `stepLot` function — triggered by chevron press. Fires haptic selection feedback (L201), computes next lot value by adding delta × stepVol (L203), clamps to min/max bounds (L204–205), formats with precision (L206), and clears any existing rejection (L207).

  - **L210–236:** `handleOrder` function — handles BUY/SELL order submission. 
    - **L211–214:** Blocks if `isSelecting` — shows rejection message "Select a starting bar on the chart first" with haptic feedback.
    - **L216–219:** Blocks if no live simulated quote exists — reads directly from `useReplayStore.getState().simQuote` to get the most current quote.
    - **L221–224:** Blocks if lot is invalid — includes dynamic error message with min/max volume info.
    - **L226–228:** On valid order: fires medium haptic impact, sets flash side for visual feedback, schedules flash clear after 150ms.
    - **L230–235:** Calls `simPlaceMarketOrder` with side and volume, handles result — sets rejection on failure, clears on success.

  - **L238–244:** Resolved visual styles: `resolvedSellBg` and `resolvedBuyBg` use pressed colors when flashing, otherwise use the prop-supplied color or palette default. `lotBg` is dark/light dependent. `lotBorder` is dark/light dependent. `rowBorder` has platform-specific logic.

  - **L246–255:** Outer wrapper `View` — applies base wrapper styles plus iOS-specific overrides including placement-dependent padding (top vs bottom).

  - **L257–262:** Trade controls row `View` — horizontal row containing SELL, lot stepper, and BUY sections. Uses shared base styles plus iOS adjustments.

  - **L264–285:** SELL tile section. L264: Comment "SELL Tile". L265: Slot `View` with action button slot styling. L266–278: `Pressable` with accessibility label "Sell Market", calls `handleOrder('SELL')`, applies resolved background color, border color, and conditional opacity (0.72 for invalid lot, 0.85 for selecting, 1 otherwise). L280–282: Header with "SELL" label text. L283: `ReplayPriceText` showing bid display.

  - **L287–358:** Center lot stepper section. L287: Comment "Native-Parity Center Lot Stepper". L288: Lot slot `View` with fixed width constraints (116–136px on iOS). L289–297: Lot control `View` with conditional border color (theme border when valid, `palette.loss` when invalid — red border indicates error). L299–318: Decrease button (`chevron-down`) with disabled state when `canStepDown` is false, dynamic icon color. L320–335: `TextInput` for lot value — handles text change, uses `decimal-pad` keyboard, `selectTextOnFocus` for easy editing, conditional color based on validity. L337–356: Increase button (`chevron-up`) with disabled state when `canStepUp` is false, dynamic icon color.

  - **L360–381:** BUY tile section — mirrors SELL tile structure. Comment "BUY Tile" at L360. Uses `resolvedBuyBg`, accessibility label "Buy Market", calls `handleOrder('BUY')`, shows ask display price.

  - **L384–406:** Rejection banner — conditionally rendered when `rejection` is truthy. L385–395: `Pressable` banner with dismiss-on-press behavior, placement-aware positioning (`rejectionBannerAbove` for bottom placement, `rejectionBannerBelow` for top). L397–401: Information circle icon with conditional color (accent when selecting, loss/red otherwise). L402–404: Rejection message text with 2-line max.

  - **L411–494:** `StyleSheet.create` block defining all styles:
    - **L412–416:** `wrapper` — full width, relative positioning, high z-index (30) to layer above chart content.
    - **L417–427:** iOS-specific wrapper styles: `iosWrapper` (paddingHorizontal 12), `iosWrapperBottom` (paddingTop 6, paddingBottom 4), `iosWrapperTop` (paddingTop 5, paddingBottom 5).
    - **L428–434:** `iosTradeRow` — 44px height, 10px border radius, hairline border, overflow hidden.
    - **L435–443:** `iosActionSlot` and `iosActionBtn` — 44px height slots, specific padding, no border.
    - **L444–447:** `iosActionBtnHeader` — absolute positioning at top:3, left:8.
    - **L448–450:** `iosActionBtnPriceText` — marginTop 5 for spacing below header.
    - **L451–456:** `iosLotSlot` — width 124, min 116, max 136, height 44.
    - **L457–462:** `iosLotControl` — removes top/bottom borders, keeps left/right hairline borders for visual separation.
    - **L463–474:** `rejectionBanner` — absolute positioning, full width, horizontal layout with 6px gap, hairline border, z-index 40 (above trade controls).
    - **L475–481:** `iosRejectionBanner` — left/right insets of 12px, 10px border radius, larger padding.
    - **L482–487:** `rejectionBannerAbove` (bottom: 100%) and `rejectionBannerBelow` (top: 100%) — positions banner above or below the trade bar depending on placement.
    - **L488–493:** `rejectionText` — uses `FONT_SIZE.xs`, `FONT_WEIGHT.uiSemibold`, flexShrink 1, spreads `TEXT_METRICS` for consistent typography.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  None in this slice. All trade execution is routed to the in-memory `simPlaceMarketOrder` simulated broker function. No HTTP, WebSocket, or TCP calls are made from this component.

---

- **Strengths:**
  1. **L78, L50:** Extensive use of `React.memo` on both the main component and `ReplayPriceText` sub-component prevents unnecessary re-renders in a high-frequency update environment.
  2. **L109–151:** Sophisticated throttled quote subscription with signature-based deduplication (L116–117) prevents redundant state updates, critical for ≥5× replay speeds.
  3. **L145–150:** Proper cleanup of both the Zustand subscription and pending timeout prevents memory leaks on unmount.
  4. **L116–117:** String signature comparison (`bid.toFixed(digits)|ask.toFixed(digits)`) provides efficient deduplication that avoids object reference comparisons.
  5. **L153–171:** Robust lot text clamping with epsilon-based float comparison (L169) and comma-to-dot conversion (L162) handles locale-specific input gracefully.
  6. **L20, L179:** Feature flag gating ensures the component is completely inert when replay trading is disabled.
  7. **L266–278, L362–374:** Conditional opacity provides clear visual feedback about actionability (disabled lot = 0.72 opacity, selecting = 0.85, valid = 1.0).
  8. **L210–235:** Multi-layered validation in `handleOrder` (selecting check, quote existence check, lot validity check) with specific, user-friendly error messages.
  9. **L173–177:** Rejection messages auto-dismiss after 3200ms, preventing stale error states.
  10. **L488–493:** Uses centralized typography constants (`FONT_SIZE`, `FONT_WEIGHT`, `TEXT_METRICS`) ensuring design system consistency.

---

- **Issues, Bugs & Risks:**
  1. **L151:** The dependency array `[panelId, digits]` does not include `status` or `speed`. If the replay status transitions from `'playing'` to `'selecting'` without a `digits` change, the subscription won't re-evaluate and the throttle logic from L128 may operate on stale closure values for `state.speed` and `state.status`. However, since the subscription reads from the state parameter directly (L126–128), this is mitigated — the subscribe callback receives the latest state, not a closure variable. This is correct.
  2. **L228:** `setTimeout(() => setFlashSide(null), 150)` is not cleaned up if the component unmounts before 150ms elapses. This could cause a state update on an unmounted component. While React 18+ suppresses this warning, it's still a potential memory leak in edge cases. The timeout handle is not stored for cleanup.
  3. **L184–187:** The `lotValid` computation uses `1e-9` epsilon tolerance which is very tight. For instruments with high volume steps (e.g., step=0.01), floating point accumulation from repeated `stepLot` operations could theoretically drift below this tolerance. However, the `stepLot` function at L200–208 uses `toFixed(precision)` which should prevent this.
  4. **L295:** The border color uses `palette.loss` (a red color) when lot is invalid, which is a good visual indicator but may not be accessible for users with red-green color vision deficiency. No pattern or icon differentiation is provided beyond the color.
  5. **L323–324:** The `TextInput` `onChangeText` handler allows arbitrary text input including non-numeric characters. While `lotValid` will be false for such input, the user could type garbage that renders in red but doesn't get auto-corrected until a symbol change or stepper press. There's no input sanitization or validation on keystroke.
  6. **L128:** The throttle threshold `state.speed >= 5` is a magic number. If replay speed granularity changes or new speed levels are added (e.g., 4.5×), this boundary may need adjustment without clear documentation.
  7. **L175:** The 3200ms rejection auto-dismiss duration is a magic number with no apparent relationship to any other timing constant in the system.
  8. **L244:** `rowBorder` uses `'#9E9E9E'` as a hardcoded color for the light-mode non-iOS case, while the dark mode uses `palette.border`. This hardcoded value may drift from the design system over time.

---

- **Recommended Changes & Improvements:**
  1. **L228:** Store the flash timeout handle in a ref and clear it in a `useEffect` cleanup or at the start of `handleOrder` to prevent state updates on unmounted components:
     ```tsx
     const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
     // inside handleOrder:
     if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
     flashTimerRef.current = setTimeout(() => setFlashSide(null), 150);
     ```
  2. **L323–324:** Add input sanitization in `onChangeText` to filter out non-numeric characters (except comma/dot), or use a regex like `/^[0-9.,]*$/` to reject invalid input immediately rather than waiting for the clamping effect.
  3. **L128, L175:** Extract magic numbers (85ms throttle at ≥5× speed, 3200ms rejection timeout) into named constants at the top of the file for documentation and maintainability.
  4. **L244:** Replace the hardcoded `'#9E9E9E'` with a design system token from the shared theme module to prevent drift.
  5. **L295:** Consider adding a non-color accessibility indicator (e.g., an error icon or text prefix) alongside the red border for invalid lot, to support color-blind users.
  6. **General:** Consider adding `displayName` to the `React.memo`-wrapped component for better React DevTools profiling: `ReplayQuickTradeOverlay.displayName = 'ReplayQuickTradeOverlay'`.


---
<!-- chunk:m17-c008 in=8408 out=5264 verified=true -->

## `src/features/bar-replay/components/ReplayResumeModal.tsx` (Lines 1–190 of 190)
- **Purpose:** This file implements a modal dialog that prompts the user to either resume a previously saved Bar Replay session or start a new one. It displays a summary of the saved session (symbol, timeframe, cursor position, speed/interval settings) and presents two action buttons.
- **Why We Use It:** Provides a clean UX pattern for session recovery — users who accidentally exit replay mode or return to the app later can seamlessly continue from where they left off. This prevents data loss and improves user experience by persisting replay state across sessions.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L12:** Import statements for React, React Native components (Modal, Platform, StyleSheet, Text, View), custom UI components (FastPressable, OVERLAY_MODAL_PROPS), typography constants, Ionicons, theme hooks, and feature-specific utilities (formatUpdateIntervalLabel, triggerReplayHapticImpact, getReplayPalette, useReplayStore, formatReplayAxisDateUtc).
  - **L14–L17:** JSDoc comment explaining this is a "Saved-session resume modal" that shows cursor details and offers "Start new" vs "Continue" options.
  - **L18:** Component definition: `ReplayResumeModal` as a functional React component (`React.FC`).
  - **L19–L20:** Theme handling: retrieves dark mode state via `useIsDarkTheme()` hook and generates the appropriate color palette via `getReplayPalette(isDark)`.
  - **L22–L24:** Zustand store selectors: `resumePromptSession` (saved session data), `continueSavedSession` (action to resume saved session), and `startNewSession` (action to discard saved state and start fresh).
  - **L26:** Early return guard: renders `null` if no saved session exists (`!saved`).
  - **L28–L34:** Destructures palette colors for use throughout the component: `surfaceBg`, `borderCol`, `textPrimary`, `textSecondary`, `textMuted`, `boxBg`, and `accent`.
  - **L36–L39:** Formats the interval label using `formatUpdateIntervalLabel()`, handling the special case where `saved.autoSelectInterval` is true (displays 'auto' instead of the actual interval value).
  - **L42–L48:** Modal setup with `OVERLAY_MODAL_PROPS` spread, `visible` always true, `transparent` background, `fade` animation, and `onRequestClose` handler that calls `startNewSession()` as a fallback.
  - **L49–L50:** Backdrop and card container styling with palette colors for background and border.
  - **L51–L56:** Header section with an icon badge containing a "play-back" Ionicon, and a title "Resume saved Bar Replay?" styled with primary text color.
  - **L58–L60:** Description text explaining the user has a saved replay position and can continue or start fresh.
  - **L62–L81:** Summary box displaying three rows:
    - **L63–L68:** Symbol and Timeframe row showing `{saved.symbol} · {saved.timeframe}`.
    - **L69–L74:** Saved Cursor (UTC) row formatting the cursor timestamp, with regex to strip any "Re:" prefix from the formatted date string.
    - **L75–L80:** Speed and Interval row showing `{saved.speed}x · {intervalLabel}`.
  - **L83–L102:** Actions container with two buttons:
    - **L84–L92:** "Start new" button that triggers light haptic feedback and calls `startNewSession()`.
    - **L93–L101:** "Continue" button with accent background that triggers medium haptic feedback and calls `void continueSavedSession()` (void to suppress Promise warning).
  - **L104–L107:** Closing tags for the card, backdrop, and Modal components.
  - **L109:** Platform detection constant: `IS_IOS` for conditional styling.
  - **L111–L189:** StyleSheet definitions with iOS-specific adjustments (larger border-radius, padding, gaps) vs Android defaults:
    - **L112–L116:** Backdrop with flex layout, centered justification, and platform-specific padding.
    - **L117–L122:** Card with rounded corners, border, padding, and gap spacing.
    - **L123–L134:** Header, iconBadge with rounded square shape and centered content.
    - **L135–L147:** Typography styles for title and description using theme constants.
    - **L148–L154:** Summary box with hairline border, rounded corners, and padding.
    - **L155–L160:** Row layout with space-between justification.
    - **L161–L171:** Label and value text styles, using `TABULAR_NUMS` font variant for numeric alignment.
    - **L172–L188:** Button styles with flex:1 for equal width, fixed height, and centered content.
  - **L190:** Closing of the StyleSheet.create call.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (uses Zustand store actions that internally may call backend APIs).

- **Strengths:**
  - **L26:** Early return pattern prevents unnecessary rendering when no saved session exists.
  - **L36–L39:** Handles the edge case where `autoSelectInterval` is true, displaying meaningful 'auto' label instead of raw interval value.
  - **L72:** Regex replacement (`/^Re:\s*/`) defensively strips potential "Re:" prefix from formatted dates, ensuring clean display.
  - **L86, L95:** Haptic feedback ('light' for secondary action, 'medium' for primary) provides tactile UX feedback.
  - **L96:** `void` keyword suppresses floating Promise warning for the async `continueSavedSession()` call.
  - **L109–L189:** Platform-aware styling with conditional values based on `IS_IOS` for consistent cross-platform appearance.

- **Issues, Bugs & Risks:**
  - **L47:** `onRequestClose` calls `startNewSession()` which silently discards saved session without confirmation — users pressing back/Android hardware button lose their saved state unintentionally.
  - **L72:** Regex `/^Re:\s*/` assumes `formatReplayAxisDateUtc()` may prepend "Re:" but this contract is undocumented and could break if the utility function changes.
  - **L96:** `void continueSavedSession()` swallows potential errors — no error handling if the resume operation fails.
  - **L22–L24:** Store selectors create new subscriptions on every render; could benefit from `useShallow` or stable references if store structure changes frequently.

- **Recommended Changes & Improvements:**
  - Add confirmation dialog or toast when `onRequestClose` is triggered to prevent accidental session loss.
  - Add error boundary or try-catch wrapper around `continueSavedSession()` to handle resume failures gracefully.
  - Document the `formatReplayAxisDateUtc()` contract regarding "Re:" prefix stripping, or remove the regex if unnecessary.
  - Consider memoizing palette-derived values with `useMemo` to reduce unnecessary re-renders.

---

## `src/features/bar-replay/components/ReplaySessionSummaryModal.tsx` (Lines 1–287 of 287)
- **Purpose:** This file implements a post-session performance report card modal that displays comprehensive trading statistics after a replay session ends. Shows net P&L, win/loss ratios, drawdown, profit factor, and other key performance metrics in a visually organized layout.
- **Why We Use It:** Provides users with detailed performance analytics after each replay session, enabling them to evaluate their trading performance, identify strengths/weaknesses, and learn from simulated trading outcomes without real financial risk.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L10:** Import statements for React, React Native components (Modal, Platform, ScrollView, StyleSheet, Text, View), custom UI components (FastPressable, OVERLAY_MODAL_PROPS), typography constants, Ionicons, theme hooks, haptics utility, replay theme, and replay store.
  - **L12–L15:** Helper function `formatSigned(v, suffix)` that formats numbers with explicit +/- signs, using `toFixed(2)` for decimal precision and optional suffix (e.g., '%').
  - **L17–L20:** JSDoc comment explaining this is a "Post-exit institutional performance report card" for closed trades and open positions.
  - **L21:** Component definition: `ReplaySessionSummaryModal` as a functional React component.
  - **L22–L23:** Theme handling with `useIsDarkTheme()` and `getReplayPalette(isDark)`.
  - **L25–L26:** Store selectors: `summaryModal` (the summary data object) and `dismissSummaryModal` (action to close the modal).
  - **L28:** Early return guard: renders `null` if no summary exists.
  - **L30–L36:** Destructures palette colors: `surfaceBg`, `tileBg`, `borderCol`, `borderSubtle`, `textPrimary`, `textMuted`, and `accent`.
  - **L38–L41:** Color logic for net P&L display: uses `palette.profit` for positive, `palette.loss` for negative, `textPrimary` for zero; similarly for background (`profitSoft`, `lossSoft`, `tileBg`).
  - **L43–L48:** Profit factor text formatting: handles null (displays '—'), infinity (displays '∞'), and normal decimal values with `toFixed(2)`.
  - **L50–L55:** Profit factor color: null uses muted color, >=1 uses profit color, <1 uses loss color.
  - **L57–L111:** Statistics array with 11 metric objects, each containing `label`, `value`, and optional `color`:
    - **L58–L61:** Starting Balance with currency suffix.
    - **L62–L65:** Ending Balance with currency suffix.
    - **L66–L69:** Final Equity with currency suffix.
    - **L70–L73:** Total Trades count.
    - **L74–L77:** Wins/Losses ratio formatted as "XW / YL".
    - **L78–L82:** Win Rate percentage with conditional color (green if >=50%).
    - **L83–L92:** Realized P&L using `formatSigned()` with currency and conditional coloring.
    - **L93–L96:** Unrealized P&L and Commission separated by slash, commission always negative.
    - **L97–L101:** Max Drawdown in absolute value and percentage with loss coloring if >0.
    - **L102–L106:** Profit Factor with custom formatting and color logic.
    - **L107–L110:** Open Positions count at session exit.
  - **L114–L120:** Modal setup with `OVERLAY_MODAL_PROPS`, `fade` animation, and `onRequestClose` calling `dismissSummaryModal`.
  - **L121–L127:** Backdrop and card container with ScrollView for scrollable content and iOS-specific `canCancelContentTouches`.
  - **L128–L143:** Header section with kicker text ("REPLAY SESSION SUMMARY"), dynamic title showing symbol and timeframe, and a close button (X icon) with hitSlop for easier tapping.
  - **L145–L154:** Hero box displaying Net P&L prominently with return percentage, using dynamic background color based on P&L sign.
  - **L156–L172:** Grid layout for statistics using `map()` over the `stats` array, rendering tiles with label and value, applying conditional colors via nullish coalescing (`item.color ?? textPrimary`).
  - **L174–L182:** "Done" button with accent background, light haptic feedback, and `dismissSummaryModal()` action.
  - **L190:** Platform detection: `IS_IOS` constant.
  - **L192–L286:** StyleSheet definitions:
    - **L193–L203:** Backdrop and card with `maxHeight: '86%'` to prevent overflow on small screens.
    - **L204–L215:** Header and kicker typography with small font size and letter spacing.
    - **L216–L248:** Hero section styles with large font (`FONT_SIZE.hero`), bold weight, and tabular numerals for alignment.
    - **L249–L273:** Grid and tile styles using percentage widths (48.5% iOS, 48.8% Android) for two-column layout.
    - **L274–L285:** Done button and text styles with white color and semibold weight.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (displays pre-computed summary data from store).

- **Strengths:**
  - **L12–L15:** Reusable `formatSigned()` helper ensures consistent formatting of positive/negative values throughout the component.
  - **L43–L48:** Robust profit factor handling covers edge cases: null (undefined), infinity (edge case in profit factor calculation), and normal decimal values.
  - **L57–L111:** Comprehensive metric coverage including balance tracking, trade counts, win rates, P&L breakdown, drawdown, and profit factor — essential for trading performance analysis.
  - **L100:** Max drawdown colored with `palette.loss` when >0 provides immediate visual indication of losses.
  - **L123–L126:** ScrollView with `canCancelContentTouches` on iOS allows scrolling to begin immediately without requiring tap first.
  - **L138–L142:** Close button with `hitSlop={8}` improves tap target size for accessibility.
  - **L146–L154:** Hero box visually emphasizes Net P&L as the most important metric.
  - **L202:** `maxHeight: '86%'` prevents modal overflow on smaller device screens.

- **Issues, Bugs & Risks:**
  - **L95:** Hardcoded negative sign on commission (`-${summary.totalCommission.toFixed(2)}`) assumes commission is always positive in the data model; if commission can be negative (refunds?), this would display incorrectly.
  - **L80–L81:** Win rate threshold hardcoded at 50% — may not align with institutional trading standards or user expectations.
  - **L133:** Timeframe display uses conditional `{summary.timeframe ? \` · ${summary.timeframe}\` : ''}` but doesn't handle null/undefined gracefully if timeframe is missing.
  - **L160:** Uses `item.label` as React key — if labels ever contain dynamic data, this could cause key collisions.

- **Recommended Changes & Improvements:**
  - Use `Math.abs()` on commission before applying negative sign to handle edge cases where commission might already be negative.
  - Make win rate threshold configurable or document why 50% is the appropriate cutoff.
  - Add null/undefined guards for `summary.timeframe` and other optional fields.
  - Consider using `item.label + index` as key to prevent potential collisions if label structure changes.
  - Add accessibility labels to tiles for screen reader support (e.g., "Starting Balance: 10000 USD").

---

## `src/features/bar-replay/components/ReplayStatusBadge.tsx` (Lines 1–118 of 118)
- **Purpose:** This file implements a transient notification banner system for Bar Replay that displays temporary warnings, info messages, or error alerts. Unlike persistent UI elements, these notices auto-dismiss after 4 seconds (except errors) and appear as floating overlays above the chart.
- **Why We Use It:** Provides non-intrusive feedback for important events (data unavailability, session end, network errors) without cluttering the chart area. The auto-dismiss pattern keeps the UI clean while still surfacing critical information that users need to see.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L8:** Import statements for React (including `useEffect`), React Native components (StyleSheet, Text, View), FastPressable, typography constants, Ionicons, theme hooks, replay palette, and replay store.
  - **L10–L14:** Props interface definition with required `panelId` (for positioning context), optional `topOffset` (default positioning from top), and optional `bottomOffset` (for bottom-left placement).
  - **L16–L23:** JSDoc comment explaining this is a "Clean, clutter-free transient notice toaster" that renders ONLY for transient warnings/info/errors, not persistent state indicators.
  - **L24:** Component wrapped in `React.memo` for performance optimization, preventing unnecessary re-renders.
  - **L25–L27:** Destructured props with defaults: `topOffset = 64`, `bottomOffset = 112`.
  - **L28–L29:** Theme handling with `useIsDarkTheme()` and `getReplayPalette(isDark)`.
  - **L31–L32:** Store selectors: `notice` (the notification data) and `dismissNotice` (action to remove the notice).
  - **L34–L41:** Auto-dismiss useEffect hook:
    - **L36:** Early return if no notice exists OR if notice kind is 'error' (errors persist until manually dismissed).
    - **L37–L39:** Sets 4000ms timeout to call `dismissNotice()`.
    - **L40:** Cleanup function clears the timeout on unmount or dependency change.
    - **L41:** Dependency array `[notice, dismissNotice]` ensures effect re-runs when notice changes.
  - **L43:** Early return guard: renders `null` if no notice exists.
  - **L45–L52:** Background color logic based on notice kind:
    - **L46–L47:** Error: red `#B91C1C`
    - **L48–L49:** Warning: amber `#B45309`
    - **L50–L52:** Info: theme-dependent (`palette.sheetBg` for dark, `#111827` for light)
  - **L55:** Wrapper View with `pointerEvents="box-none"` to allow touches to pass through empty areas.
  - **L56–L66:** Pressable banner with:
    - **L57:** `accessibilityRole="alert"` for screen readers.
    - **L58:** `onPress={dismissNotice}` for manual dismissal.
    - **L59–L65:** Dynamic styling based on `notice.placement`: 'bottom-left' uses `bottomOffset`, otherwise centers at `topOffset`.
  - **L67–L77:** Ionicons based on notice kind: error='alert-circle', warning='warning', info='information-circle', all with white color and 15px size.
  - **L78–L80:** Notice message Text with 3-line truncation limit.
  - **L81:** Close icon (X) with semi-transparent white color for visual affordance.
  - **L87–L117:** StyleSheet definitions:
    - **L88–L103:** Notice banner with absolute positioning, row layout, rounded corners, max-width 88%, elevated z-index (35), and shadow for depth.
    - **L104–L109:** Placement variants: top-centered (default) and bottom-left options.
    - **L110–L116:** Text styles with white color, small font size, medium weight, and `flexShrink: 1` for text wrapping.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (displays store-managed notification data).

- **Strengths:**
  - **L24:** `React.memo` wrapper optimizes performance by preventing re-renders when props don't change.
  - **L34–L41:** Auto-dismiss pattern with 4-second timeout keeps UI clean while surfacing important information; errors intentionally excluded from auto-dismiss.
  - **L40:** Proper cleanup function prevents memory leaks and stale timer executions.
  - **L41:** Correct dependency array `[notice, dismissNotice]` ensures effect responds to notice changes.
  - **L55:** `pointerEvents="box-none"` allows users to interact with chart elements beneath the banner.
  - **L57:** `accessibilityRole="alert"` provides screen reader support for visually impaired users.
  - **L58:** Manual dismiss via `onPress` provides user control over error messages.
  - **L78:** `numberOfLines={3}` prevents long messages from overwhelming the UI.
  - **L97–L102:** Shadow properties (`shadowColor`, `shadowOpacity`, `shadowRadius`, `shadowOffset`) and `elevation: 6` create visual depth.

- **Issues, Bugs & Risks:**
  - **L11–L13:** Props `panelId`, `topOffset`, and `bottomOffset` are defined in interface but `panelId` is never used in the component — dead code or incomplete implementation.
  - **L50–L52:** Hardcoded `#111827` for light mode info background may not match actual theme; should use a palette-derived color.
  - **L47, L49:** Hardcoded hex colors (`#B91C1C`, `#B45309`) for error/warning backgrounds bypass theme system — may not respect user's color preferences.
  - **L41:** Dependency array includes `dismissNotice` which is likely a stable function reference from Zustand; if it changes, effect re-runs unnecessarily.
  - **L36:** If `notice.kind` is something other than 'error', 'warning', or 'info' (e.g., 'success'), the background color logic falls through to the else branch (info styling) which may be semantically incorrect.

- **Recommended Changes & Improvements:**
  - Remove unused `panelId` prop or document its intended purpose.
  - Move hardcoded colors (`#B91C1C`, `#B45309`, `#111827`) to the replay theme palette for consistency.
  - Add explicit handling for unknown notice kinds with a default fallback style.
  - Consider using `useCallback` for `dismissNotice` to ensure stable reference in the dependency array.
  - Add unit tests for the auto-dismiss behavior and cleanup logic.
  - Consider adding an animation (fade-in/fade-out) to the notice appearance/disappearance for smoother UX.


---
<!-- chunk:m17-c009 in=9132 out=4645 verified=true -->

## `src/features/bar-replay/components/ReplayToolbar.tsx` (Lines 1–650 of 1075)

- **Purpose:** This file implements the `ReplayToolbar` component for the Bar Replay feature in the RTX5 mobile trading terminal. It provides a horizontal scrollable toolbar with playback controls (play/pause, step forward/back, speed selection), update interval selection, a UTC cursor readout, sync-all-charts toggle, jump-to-realtime, toolbar collapse/expand, and an exit-replay button. It also contains an isolated `ReplayCursorChip` sub-component that subscribes to the replay store with throttling to avoid re-rendering the entire toolbar on every playback tick. A bottom action sheet (modal) is conditionally rendered for start-mode, speed, and interval selection popovers.

- **Why We Use It:** This is the primary user-facing control surface for the Bar Replay / Backtesting feature. It abstracts all replay state from a Zustand store (`useReplayStore`), allowing the parent component tree to remain decoupled from playback logic. The `ReplayCursorChip` isolation pattern is an intentional performance optimization to prevent the full toolbar from re-rendering on high-frequency store updates during playback. The component supports both phone and tablet layouts (via `showSyncAllCharts`), dark/light theme switching, and haptic feedback throughout.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `React`, `useEffect`, `useMemo`, and `useState` from React — the core hooks used for state management, memoization, and subscription lifecycle.
  - **L2–L11:** Imports React Native primitives: `ActivityIndicator` (for buffering state), `Modal` (for action sheets), `Platform` (for iOS-specific behavior), `ScrollView` (horizontal toolbar scrolling), `StyleSheet`, `Switch` (imported but not used in this slice — potential dead import), `Text`, and `View`.
  - **L12:** Imports `useSafeAreaInsets` for safe-area-aware padding on iOS notches/home indicators.
  - **L13:** Imports `FastPressable` aliased as `Pressable` — a custom touch-optimized pressable component likely wrapping RN's `Pressable` with performance enhancements.
  - **L14:** Imports `OVERLAY_MODAL_PROPS` — a shared constant defining standard modal overlay configuration (e.g., `statusBarTranslucent`, `animationType`, etc.) to ensure consistent modal behavior across the app.
  - **L15:** Imports typography constants: `FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS` — used for consistent text styling throughout the toolbar and sheets.
  - **L16:** Imports `Ionicons` from `@expo/vector-icons` — icon library used extensively for toolbar icons (play, pause, skip, close, etc.).
  - **L17:** Imports `useIsDarkTheme` hook for detecting dark mode, used to select the correct color palette.
  - **L18–L22:** Imports from `../aggregation`: `formatUpdateIntervalLabel` (formats interval labels for display), `getSupportedUpdateIntervals` (computes which intervals are valid for a timeframe), and `ORDERED_UPDATE_INTERVALS` (canonical ordering of interval options).
  - **L23:** Imports haptic helpers `triggerReplayHapticImpact` and `triggerReplayHapticSelection` from `../haptics` — used for tactile feedback on button presses.
  - **L24:** Imports `getReplayPalette` from `../replayTheme` — returns the color palette (light/dark) for all replay UI elements.
  - **L25–L30:** Imports types and constants from `../types`: `REPLAY_SPEED_OPTIONS` (array of valid speed values), `ReplaySpeed` type, `ReplayTimeframe` type, and `ReplayUpdateInterval` type.
  - **L31:** Imports `useReplayStore` — the Zustand store that holds all replay state and actions. This is the single source of truth for the entire replay feature.
  - **L33–L38:** Defines `ReplayToolbarProps` interface. `panelId` identifies which chart panel this toolbar belongs to. `timeframe` is the current chart's timeframe. `showSyncAllCharts` is an optional boolean for multi-chart (tablet) layouts. `onDismissPopoversRef` is an optional mutable ref that allows parent components to programmatically dismiss open popovers.
  - **L40:** Defines `SheetKind` type — a union of `'start' | 'speed' | 'interval' | null` representing which action sheet is currently open (or `null` if none).
  - **L42–L52:** Defines `SPEED_RATE_SHORT` — a lookup map from numeric `ReplaySpeed` values to human-readable labels (e.g., `0.1` → `'1 / 10s'`, `30` → `'30 / sec'`). This enables displaying both the numeric speed and a human-readable rate description in the speed sheet.
  - **L54–L64:** `formatUtcCursorShort` function converts a `cursorSec` (Unix seconds) to a compact `MM/DD HH:MM` UTC string. Handles `null`, non-finite, and non-positive values by returning `'--'`. Uses `Math.floor` for safety and `padStart(2, '0')` for zero-padded formatting.
  - **L66–L68:** JSDoc comment explaining the critical design intent: `ReplayCursorChip` is an **isolated** component so that the parent `ReplayToolbar` never re-renders on playback ticks — a key performance optimization.
  - **L69–L119:** `ReplayCursorChip` component wrapped in `React.memo`. It maintains its own local `cursorSec` state, initialized from `useReplayStore.getState().cursorSec` (L72). The `useEffect` (L75–L107) sets up a subscription to the store. A throttling mechanism (L87) applies 120ms throttle when `status === 'playing' && speed >= 5`, otherwise no throttle (0ms). This prevents UI thrashing at high speeds while keeping the cursor responsive at low speeds. The subscription callback (L86–L101) checks if enough time has elapsed since the last push; if the throttle window hasn't passed, it schedules a deferred `setTimeout` (L96–L99) to push the latest state after the remaining interval. The cleanup (L103–L106) unsubscribes and clears any pending timer. If `cursorSec` is `null`, returns `null` (L109) — no badge rendered. Otherwise renders a styled badge with the formatted UTC time string.
  - **L121–L126:** `ReplayToolbar` component defined with `React.memo`, accepting props via destructuring with `showSyncAllCharts` defaulting to `false`.
  - **L127–L129:** Retrieves dark theme state, computes the replay palette, and gets safe area insets.
  - **L131–L139:** Selects individual store state slices: `activePanelId`, `status`, `speed`, `updateInterval`, `autoSelectInterval`, `availableIntervals`, `canStepBack`, `toolbarCollapsed`, `syncAllCharts`. Each uses a selector function to minimize re-renders to only relevant state changes.
  - **L141–L154:** Selects store action functions: `enterSelectionMode`, `setDatePickerOpen`, `selectFirstAvailableDay`, `selectRandomBar`, `togglePlayPause`, `stepForward`, `stepBack`, `setSpeed`, `setUpdateInterval`, `setAutoSelectInterval`, `jumpToRealtime`, `requestExitReplay`, `setToolbarCollapsed`, `setSyncAllCharts`. These are stable references from Zustand (not recreated on re-render).
  - **L156–L157:** Local UI state: `openSheet` (which sheet is open) and `startLabelMode` (whether start mode is 'bar' or 'date').
  - **L159–L167:** Conditional assignment to `onDismissPopoversRef.current` — if the parent provides this ref, it's assigned a function that closes any open sheet and returns `true` if a sheet was open (or `false` if none). This allows parent components to programmatically dismiss the toolbar's popovers. **Note:** This assignment happens during render (not in an effect), which is intentional for ref synchronization but could cause issues with React strict mode.
  - **L169–L176:** `concreteIntervals` memoized computation: uses `availableIntervals` if available (non-empty), otherwise falls back to `getSupportedUpdateIntervals([timeframe])`. Filters `ORDERED_UPDATE_INTERVALS` against the allowed set to produce a canonical-ordered list. This ensures interval options respect both data availability and canonical ordering.
  - **L178–L179:** Visibility guard: toolbar only renders when `activePanelId === panelId` AND `status !== 'idle'`. Returns `null` otherwise — this means the toolbar only appears when replay is active for this specific panel.
  - **L181–L185:** Derived boolean flags: `isSelecting`, `isBuffering`, `isPlaying` from `status`. `playbackDisabled` combines `isSelecting || isBuffering` for disabling step buttons. `isWeeklyOrMonthly` checks for `W1` or `MN` timeframes (used elsewhere for interval filtering).
  - **L187–L191:** Computes `currentIntervalLabel` and `effectiveAutoLabel` using `formatUpdateIntervalLabel`, passing either `'auto'` or the actual `updateInterval` value depending on `autoSelectInterval` flag.
  - **L193–L202:** `speedIdx` finds current speed in `REPLAY_SPEED_OPTIONS`. `stepSpeed` helper (L194–L202) increments/decrements speed by index, clamping to valid range. Falls back to index 3 if current speed isn't found in options (defensive default). Triggers haptic feedback only when speed actually changes.
  - **L204–L214:** Destructures palette colors into local variables for readability: `surfaceBg`, `sheetBg`, `borderCol`, `borderSubtle`, `textPrimary`, `textSecondary`, `textMuted`, `pillBg`, `accent`, `accentSoft`, `accentBorder`.
  - **L216–L236:** **Collapsed toolbar state:** When `toolbarCollapsed` is true, renders only a minimal pill button (`play-back` icon + "Replay ▲" text) that expands the toolbar on press. Uses `pointerEvents="box-none"` on the wrapper to allow touch passthrough on empty areas.
  - **L238–L292:** **Expanded toolbar start:** Renders the full toolbar inside a horizontal `ScrollView`. The `SplitGroup` (L254) contains a main button (L255–L284) that toggles between bar-selection and date-selection modes, and a chevron button (L286–L297) that opens the 'start' sheet. The main button's label and icon change based on `startLabelMode`.
  - **L300–L316:** **Step Back button:** Disabled when `playbackDisabled || !canStepBack`. Uses 0.35 opacity when disabled. Triggers light haptic on press, calls `stepBack()`.
  - **L318–L341:** **Play/Pause button:** Shows `ActivityIndicator` when buffering, pause icon when playing, play icon otherwise. Disabled during selection or when status is 'ended'. Uses medium haptic feedback.
  - **L343–L359:** **Step Forward button:** Disabled when `playbackDisabled || status === 'ended'`. 0.35 opacity when disabled. Light haptic on press.
  - **L361–L391:** **Speed Selector Pill:** Shows current speed with "x" suffix and a chevron-down icon. Opens 'speed' sheet on press. Visual feedback (accent color) when sheet is open.
  - **L393–L423:** **Update Interval Pill:** Shows the current interval label (or "Auto" label) with a chevron-down. Opens 'interval' sheet on press. Same accent styling pattern as speed pill.
  - **L425–L426:** **Isolated UTC Cursor Readout:** Renders `ReplayCursorChip` with `pillBg` and `textMuted` props — this is the performance-critical isolation point.
  - **L428–L448:** **Sync All Charts button (conditional):** Only rendered when `showSyncAllCharts` is true (tablet/multi-chart mode). Toggles `syncAllCharts` store state. Uses accent background + border-radius when active.
  - **L450–L462:** **Jump to Real-Time button:** Calls `jumpToRealtime()` with medium haptic feedback.
  - **L464–L476:** **Hide/Collapse Toolbar button:** Calls `setToolbarCollapsed(true)` with selection haptic. Renders a chevron-down icon in muted color.
  - **L478–L491:** **Exit Replay (X) button:** Calls `requestExitReplay()` with light haptic. Uses `palette.loss` color for the close icon — visually distinct red/warning color.
  - **L494–L519:** **Bottom ActionSheet Modal:** Conditionally rendered when `openSheet !== null`. Uses `OVERLAY_MODAL_PROPS` for consistent modal behavior. Transparent background with `fade` animation. Includes a backdrop `Pressable` that dismisses on tap. The sheet card has iOS-specific bottom padding using `IS_IOS` constant and `insets.bottom`.
  - **L521–L523:** Sheet handle (drag indicator) — a small rounded bar at top of sheet card, standard bottom-sheet pattern.
  - **L525–L618:** **'start' sheet content:** Shows four options in a list: "Select Bar on Chart" (bar mode), "Select Date & Time…" (date mode), "First Available Date", and "Random Bar". Each option has an icon badge, title, subtitle, and forward chevron. Pressing any option triggers light haptic, calls the option's `onPress` handler, and closes the sheet. The `startLabelMode` is set to 'bar' or 'date' for the first two options; the last two use `void selectFirstAvailableDay()` and `void selectRandomBar()` respectively.
  - **L620–L650:** **'speed' sheet content (partial):** Shows a header row with "Playback Speed" title and a meta line showing speed as `{speed}x · {SPEED_RATE_SHORT[speed]}`. Includes step buttons (decrease/increase) with +/- icons. The decrease button is disabled when `speedIdx <= 0`. The increase button section is cut off at line 650.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side UI component that interacts with the Zustand store.

- **Strengths:**
  1. **L69–L119:** Excellent performance isolation — `ReplayCursorChip` is memoized and manages its own throttled subscription, preventing the entire toolbar from re-rendering on every cursor update during high-speed playback.
  2. **L87–L100:** Adaptive throttling (120ms at speed ≥ 5, 0ms otherwise) is a smart balance between responsiveness and performance.
  3. **L159–L167:** The `onDismissPopoversRef` pattern allows parent components to close child popovers without prop drilling or complex state lifting.
  4. **L178–L179:** Early return pattern (`if (!isVisible) return null`) cleanly prevents unnecessary rendering when this panel is not the active replay target.
  5. **L193–L202:** Defensive fallback (`curIdx = speedIdx >= 0 ? speedIdx : 3`) handles edge cases where speed might not be in the standard options array.
  6. **Lines 254–298:** The split-button pattern for start mode (main action + chevron for alternatives) is a clean, compact UI pattern that maximizes horizontal space on mobile.
  7. **L543–L615:** The option list in the 'start' sheet uses `.map()` with proper `key` props and dynamic border-width logic for separators, avoiding trailing borders on the last item.

- **Issues, Bugs & Risks:**
  1. **L8:** `Switch` is imported from `react-native` but never used in the visible code (lines 1–650). This is a dead import that increases bundle size slightly. It may be used in the remaining 425 lines, but if not, it should be removed.
  2. **L159–L167:** The `onDismissPopoversRef.current` assignment happens during render rather than in a `useEffect`. Under React strict mode (double-rendering), this could cause stale ref values or unexpected behavior. Should be wrapped in `useEffect(() => { onDismissPopoversRef.current = ...; return () => { onDismissPopoversRef.current = null; }; }, [openSheet])`.
  3. **L76–L101:** The `pendingTimer` cleanup in the effect's return function (L105) correctly clears the timer, but there's a subtle race condition: if the component unmounts between the `clearTimeout` check and the timeout firing, the `push` callback on L98 could still fire. The `unsub()` on L104 should prevent store updates, but the setTimeout callback (L96–L99) captures `useReplayStore.getState()` which is safe (not a React hook), so this is a minor risk.
  4. **L184:** `playbackDisabled` is defined as `isSelecting || isBuffering` but doesn't include `status === 'ended'`. Step-back (L304) only checks `playbackDisabled || !canStepBack`, meaning if status is 'ended' but `canStepBack` is true, stepping back might be allowed — this could be intentional (allow rewinding from end) or a bug depending on the intended UX.
  5. **L517:** References `IS_IOS` constant which is not imported or defined in the visible code (lines 1–650). This is either defined in the remaining 425 lines (unlikely for a constant) or is a global/ambient declaration. If it's not properly imported, this would cause a runtime error.
  6. **L495–L501:** The Modal's `onRequestClose` closes the sheet, but the backdrop `Pressable` (L504–L508) is nested inside the Modal's child `View` (L503). On Android, the Modal's `onRequestClose` handles hardware back button, which is correct. However, the backdrop Pressable has no `accessibilityRole` specified — wait, it does have `accessibilityRole="button"` on L505, so this is fine.

- **Recommended Changes & Improvements:**
  1. Remove unused `Switch` import on line 8 if it's not used in lines 651–1075.
  2. Move the `onDismissPopoversRef.current` assignment (L159–L167) into a `useEffect` with proper cleanup to avoid React strict mode issues and ensure the ref is nulled on unmount.
  3. Verify that `IS_IOS` (line 517) is properly defined/imported. If it's a platform constant, consider using `Platform.OS === 'ios'` directly (as done on line 251) for consistency.
  4. Consider adding a confirmation dialog or double-tap requirement for the "Exit Replay" button (L478–L491) to prevent accidental exits during rapid interaction, especially since it uses only light haptic feedback.
  5. The `formatUtcCursorShort` function (L54–L64) could benefit from a unit test to verify correct handling of edge cases (year boundaries, epoch 0, etc.).
  6. Add `React.memo` comparator function to `ReplayCursorChip` if the `pillBg` and `textMuted` strings could cause unnecessary re-renders when the palette object is recreated but values are the same. Consider using a shallow comparison or stabilizing the prop references upstream.


---
<!-- chunk:m17-c010 in=6226 out=3320 verified=true -->

## `src/features/bar-replay/components/ReplayToolbar.tsx` (Lines 651–1075 of 1075)

- **Purpose:** This file segment contains the tail end of a `ReplayToolbar` React Native component—specifically, the bottom-sheet modal UI for speed selection and interval selection, the closing JSX tags, the component's `memo()` wrapper, and the entire `StyleSheet.create()` block. It is part of the Bar Replay Engine feature, providing users with a polished, cross-platform bottom sheet for choosing replay speed and update interval in a mobile trading terminal.

- **Why We Use It:** The ReplayToolbar is used by the bar replay feature to let traders visually step through historical chart data at configurable speeds and intervals. The bottom sheet pattern is standard React Native UX for mobile controls that would otherwise crowd the toolbar. The `StyleSheet.create()` block uses extensive `IS_IOS` conditional branching because iOS and Android have different touch target minimums, font rendering metrics, and visual design conventions (corner radii, padding), ensuring pixel-perfect rendering on both platforms.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–663:** A "step speed up" `Pressable` button inside the speed bottom sheet. It is `disabled` when `speedIdx` is at the last position in `REPLAY_SPEED_OPTIONS` (i.e., fastest speed already selected). On press, it calls `stepSpeed(1)` to increment the speed index. The button is styled with `speedStepBtn` base style plus dynamic `backgroundColor: pillBg`, `borderColor: borderSubtle`, and conditional `opacity` (0.35 when disabled, 1 otherwise). The icon is an "add" Ionicon in `textPrimary` color. The comment "All 9 speeds visible at once in a clean 3x3 grid" on L676 clarifies intent but appears here at L676 below.

  - **L664–672:** A "Close" `Pressable` button for dismissing the bottom sheet. It sets `openSheet` state to `null`. Styled with `sheetCloseBtn` and `pillBg` background. Contains a "close" Ionicon in `textSecondary` color. `hitSlop={8}` provides a larger touch target than the visual button size.

  - **L673–674:** Closing `</View>` tags for the speed sheet header row and the speed sheet wrapper, maintaining the modal card layout hierarchy.

  - **L676–720:** Comment "All 9 speeds visible at once in a clean 3x3 grid" followed by the speed grid implementation. A `<View>` with `speedGrid` style contains a `.map()` over `REPLAY_SPEED_OPTIONS`. Each speed option renders as a `Pressable` cell with `accessibilityRole="button"`, `accessibilityLabel={`Set speed ${opt}x`}`, and `accessibilityState={{ selected }}`. On press, it triggers haptic feedback (`triggerReplayHapticSelection()`), sets the speed to the selected option, and closes the sheet (`setOpenSheet(null)`). Selected cells get `accent` background and border; unselected cells get `palette.inputBg` / `borderSubtle`. Each cell shows two lines: the speed multiplier (`{opt}x`) in `speedCellMain` style (bold, white if selected, `textPrimary` otherwise) and a short rate label (`SPEED_RATE_SHORT[opt]`) in `speedCellSub` style. Key is `String(opt)` for safe rendering.

  - **L721–722:** Closing `</>` fragment and `: null}` conditional gate—this is the end of the `openSheet === 'speed'` section.

  - **L724–810:** The `openSheet === 'interval'` conditional section. L726–738: Header row with "Update Interval" title text and a Close button (same pattern as speed sheet). L740–765: A conditional `Switch` card that only renders when `!isWeeklyOrMonthly`. The switch controls `autoSelectInterval`—when enabled, the interval auto-matches the chart timeframe. Shows `effectiveAutoLabel` as a subtitle. On toggle, triggers haptic feedback and sets `autoSelectInterval`. L766–808: A `ScrollView` with `sheetListMax` style and `optionList` content container. `keyboardShouldPersistTaps="always"` ensures taps work even with keyboard visible. `canCancelContentTouches` is set to `true` on iOS only (line 770). Inside the scroll view, `concreteIntervals` are mapped to `Pressable` rows. Each row shows `formatUpdateIntervalLabel(item, timeframe)` plus the raw `item` value. Selected state is `!autoSelectInterval && updateInterval === item`. Selected rows get `accentSoft` background, `accent` text color, and a checkmark icon. Non-selected rows get transparent background and `textPrimary` color. Bottom borders between rows use `StyleSheet.hairlineWidth` with `borderSubtle` color. On press, triggers haptic, sets update interval, and closes sheet.

  - **L811–817:** Closing tags: `</View>` (sheet card inner), `</View>` (modal content wrapper), `</Modal>`, conditional `: null}` for the entire modal, `</>` closing fragment, `return;`, and `})` closing the `memo()` wrapper. The component export ends at L817.

  - **L819:** `const IS_IOS = Platform.OS === 'ios';` — Module-level constant for platform-specific style branching throughout the stylesheet.

  - **L821–1074:** `StyleSheet.create({...})` block defining all component styles:
    - **L822–826 (`toolbarContainer`):** Top border, conditional `minHeight` (48 iOS / 42 Android), vertically centered.
    - **L827–833 (`toolbarScrollContent`):** Horizontal row layout, conditional padding horizontal (12/6), vertical (6/4), and gap (8/5).
    - **L834–841 (`splitGroup`):** Row layout, conditional border radius (9/7), hairline border, overflow hidden, fixed height 34.
    - **L842–848 (`splitMainBtn`):** Row layout, conditional gap (5/4), conditional horizontal padding (10/8), fixed height 34.
    - **L849–855 (`splitChevronBtn`):** Conditional width (26/24), fixed height 34, left hairline border, centered content.
    - **L856–862 (`iconBtn`):** 34×34 square, centered, conditional border radius (9/7).
    - **L863–869 (`playBtn`):** Conditional width/height (36/34), conditional border radius (18/17), centered.
    - **L870–878 (`pillBtn`):** Row layout, conditional gap (4/3), height 34, conditional padding (10/8), conditional border radius (9/7), hairline border.
    - **L879–883 (`pillLabel`):** Small font, UI semibold weight, `TEXT_METRICS` spread for consistent font rendering.
    - **L884–890 (`cursorBadge`):** Conditional height (30/28), conditional padding (9/7), conditional border radius (8/6), centered.
    - **L891–895 (`cursorText`):** XS font size, medium weight, `TEXT_METRICS` spread.
    - **L896–898 (`tabular`):** `TABULAR_NUMS` font variant for monospaced numeric alignment.
    - **L899–902 (`collapsedWrap`):** Centered alignment, conditional vertical padding (6/3).
    - **L903–912 (`collapsedPill`):** Row layout, gap 6, conditional height (34/30), conditional padding (14/12), conditional border radius (17/15), border width 1, elevation 3 for Android shadow.
    - **L913–917 (`collapsedText`):** XS font, UI semibold, `TEXT_METRICS` spread.
    - **L918–921 (`modalRoot`):** Full flex, bottom-aligned (`justifyContent: 'flex-end'`).
    - **L922–924 (`modalBackdrop`):** `StyleSheet.absoluteFillObject` spread for full-screen overlay.
    - **L925–933 (`sheetCard`):** Conditional top border radius (20/16), top border width 1, bottom padding 18, max height 72%, z-index 2, overflow hidden.
    - **L934–943 (`sheetHandleWrap` / `sheetHandle`):** Drag handle indicator: centered, conditional padding, 36×4 rectangle with border radius 2.
    - **L944–967 (`sheetHeaderRow` / `sheetHeaderTitleGroup` / `sheetHeading` / `sheetHeaderMeta`):** Header layout for bottom sheets. Conditional padding values. Heading uses `FONT_SIZE.lg`, semibold weight, -0.15 letter spacing. Meta uses XS font, medium weight.
    - **L968–974 (`sheetCloseBtn`):** Conditional size (30/28), conditional border radius (15/14), centered.
    - **L975–997 (`optionList` / `optionRow` / `optionIconBadge` / `optionTextCol`):** Option list items with icon badges. Conditional padding and gap. `optionTextCol` uses `flex: 1` and `minWidth: 0` for text truncation support.
    - **L998–1038 (Speed grid styles):** `speedStepGroup` (row layout), `speedStepBtn` (28-30px square), `speedGrid` (wrapping row), `speedCell` (31.2-31.6% width for 3-column grid), `speedCellMain` (base font, semibold), `speedCellSub` (micro font, regular weight).
    - **L1039–1074 (Interval styles):** `sheetListMax` (max height 300/280), `intervalRow` (row layout, min height 46/42), `sheetRowText` (base font, medium weight), `sheetRowSub` (sm font, regular weight), `sheetSwitchCard` (row layout, conditional margins/padding, conditional border radius).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI component with no network calls, WebSocket connections, or backend integrations. All data is provided via props.

- **Strengths:**
  - **L819:** `IS_IOS` constant avoids repeated `Platform.OS === 'ios'` checks, improving readability and performance.
  - **L665–666, L684–685, L731–732:** Thorough accessibility attributes (`accessibilityRole`, `accessibilityLabel`, `accessibilityState`) on all interactive elements.
  - **L687, L758, L786:** Consistent haptic feedback (`triggerReplayHapticSelection()`) on user selections for tactile UX.
  - **L658:** Proper disabled state visual feedback via conditional opacity (0.35 vs 1).
  - **L770:** Platform-specific `canCancelContentTouches` handling prevents touch conflicts on iOS scroll views.
  - **L781:** Dynamic bottom border removal on last list item avoids visual artifacts at list boundaries.
  - **L773:** Correct interval selection logic: `!autoSelectInterval && updateInterval === item` ensures items are only highlighted when auto-select is off.
  - **L1019:** Careful percentage widths (31.2% vs 31.6%) account for different gap values between platforms to achieve consistent 3-column grid.
  - **Consistent `TEXT_METRICS` spread** throughout the stylesheet ensures cross-platform font rendering consistency.

- **Issues, Bugs & Risks:**
  - **L682:** `key={String(opt)}` — If `REPLAY_SPEED_OPTIONS` contains duplicate speed values, React will warn about duplicate keys. This is a minor risk but unlikely given the nature of speed multipliers.
  - **L776:** `key={item}` — If `concreteIntervals` contains duplicate interval values, duplicate React key warnings will occur. Same low-probability risk.
  - **L930:** `maxHeight: '72%'` on `sheetCard` uses a percentage string which may behave inconsistently across React Native versions or device configurations. Consider using `Dimensions.get('window').height * 0.72` for more predictable results.
  - **L911:** `elevation: 3` is Android-only; there is no corresponding `shadowColor`/`shadowOpacity`/`shadowOffset`/`shadowRadius` for iOS, which means the collapsed pill will lack shadow on iOS. This may be intentional but is inconsistent with the `sheetCard` which also lacks iOS shadow properties.
  - **L1019:** `width: IS_IOS ? '31.2%' : '31.6%'` — Using percentage widths in a flex-wrap container can cause unexpected wrapping behavior when the container width changes or when device pixel ratios vary. This is fragile for 3-column layouts.
  - **No error boundary or loading state** visible in this slice — if `REPLAY_SPEED_OPTIONS` or `concreteIntervals` are empty arrays, the grid/list will render as empty containers without user feedback.

- **Recommended Changes & Improvements:**
  - Add `shadowColor`, `shadowOpacity`, `shadowOffset`, and `shadowRadius` properties alongside `elevation: 3` in `collapsedPill` (L911) for consistent cross-platform shadow rendering.
  - Consider using `Dimensions.get('window').height` percentage calculation instead of the string `'72%'` at L930 for more predictable max-height behavior.
  - Add a guard or empty-state message when `concreteIntervals` or `REPLAY_SPEED_OPTIONS` could be empty (e.g., show "No options available" text).
  - Consider extracting the repeated sheet header pattern (heading + close button) into a reusable sub-component to reduce duplication between the speed sheet (L677 area) and interval sheet (L726–738).
  - The `TABULAR_NUMS` spread at L897 is used in multiple styles but could be extracted into a shared style mixin for better maintainability.


---
<!-- chunk:m17-c011 in=8892 out=4057 verified=true -->

## `src/features/bar-replay/components/ReplayTradeOverlays.tsx` (Lines 1–586 of 586)

- **Purpose:** This file is the chart-overlay adapter for the Bar Replay feature in RTX5's mobile app. It translates Phase-2 simulated trading state (open positions, pending orders, closed trades) into the `ChartOverlayPayload` structure consumed by a native Lightweight Charts WebView via `window.setChartOverlays`. It also provides a `ReplaySlTpEditModal` component — a tap-to-edit Stop Loss / Take Profit modal that shows live estimated P&L at the user-entered price levels. The file bridges the in-app replay simulation engine to the visual chart rendering layer, enabling dashed entry lines, price badges, draggable SL/TP handles, pending order lines, buy/sell entry arrows, and closed-trade dashed connectors.

- **Why We Use It:** This adapter pattern decouples the replay simulation state (`SimulatedPosition`, `SimulatedPendingOrder`, `SimulatedClosedTrade`) from the chart overlay rendering contract (`ChartOverlayPayload`). Callers are the parent chart component that orchestrates bar-replay playback — it calls `buildReplayChartOverlayPayload` to produce the overlay payload, and `buildReplayOverlayPnlPatches` for lightweight per-tick label updates without full rebuilds. The `ReplaySlTpEditModal` is invoked when the user taps on an SL/TP handle on the chart, triggering `CHART_TRADE_LINE_DRAG` events that open the modal for precise numeric entry instead of drag-only adjustment. This pattern is essential because chart overlays require a specific JSON schema that differs from the raw simulation state shape.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–12:** File-level JSDoc comment block. Describes the file's role: bridging Phase-2 simulated positions/pending orders/closed trades into the native Lightweight Charts WebView overlay renderer. Enumerates visual features: dashed entry lines, right-axis price badges, draggable SL/TP handles, pending order lines, buy/sell entry arrows, closed-trade dashed connectors, and a tap-to-edit SL/TP modal.

  - **L14–46:** Import block. `React`, `useEffect`, `useState` from React. React Native primitives: `Modal`, `Platform`, `StyleSheet`, `Text`, `TextInput`, `View`. Custom `FastPressable` aliased as `Pressable` for performance. `OVERLAY_MODAL_PROPS` shared modal configuration. Typography constants (`FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS`). `Ionicons` for the close button icon. `useIsDarkTheme` hook for theme-aware colors. Chart overlay types (`CHART_LINE_STYLE`, `ChartOverlayMarker`, `ChartOverlayPayload`, `ChartOverlayPriceLine`, `ChartOverlayTradeHistorySegment`). `buildChartPositionStopDragKey` for generating unique drag identifiers. `LIVE_CHART_PNL_COLORS` and `resolveOpenPositionTradeColors` for P&L color resolution. `triggerReplayHapticImpact` for haptic feedback. `getReplayPalette` for theme-aware replay color palette. `useReplayStore` for accessing the Zustand replay store. Replay-specific types: `ReplayCandle`, `ReplaySymbolSnapshot`, `SimulatedClosedTrade`, `SimulatedPendingOrder`, `SimulatedPosition`.

  - **L48:** `REPLAY_CONNECTOR_LINE_WIDTH = 0.55` — thin dashed connector line width for closed trade visualization, matching the `4px/4px, 0.55px` pattern described in the file header.

  - **L50–56:** Color constants. `SIM_BUY_COLOR` derived from dark canvas profit color. `SIM_SELL_COLOR` from dark canvas loss color. `SIM_SL_COLOR` is hardcoded `#EF4444` (red). `SIM_TP_COLOR` is `#16A34A` (green). `SIM_PENDING_COLOR` is `#F59E0B` (amber). `SIM_PROFIT_COLOR` and `SIM_LOSS_COLOR` reuse the dark canvas P&L colors. These provide consistent visual language across replay overlays.

  - **L58–63:** `ReplayOverlayChartColors` type — a readonly object with optional `background`, `candlesUptrend`, `candlesDowntrend`, and `tradeOpen` color overrides. Used by `resolveSimTradeColors` to adapt overlay colors to the user's chart theme.

  - **L65–75:** `resolveSimTradeColors` function. Takes optional `chartColors` and delegates to `resolveOpenPositionTradeColors` with fallback `'​#121212'` background. Passes through `tradeOpen` and candle colors. Returns `{ buyColor, sellColor }` mapping profit to buy and loss to sell.

  - **L77–80:** `formatSignedMoney` utility. Formats a numeric value as a signed currency string (e.g., `+12.50 USD`). Handles positive, negative, and zero cases with appropriate sign prefix.

  - **L82–95:** `snapTimeToChartCandle` function. Given a `timeSec` and sorted `candles` array, finds the latest candle whose time is ≤ the given time. Returns `null` if the array is empty or the time is before the first candle. Uses a linear scan with early `break` — assumes candles are time-sorted ascending.

  - **L97–106:** `BuildReplayChartOverlayInput` interface. Defines the input shape for `buildReplayChartOverlayPayload`: `positions`, `pendingOrders`, `closedTrades`, `candles`, `accountCurrency`, `digits`, `dataContextSig`, and optional `chartColors`. The `dataContextSig` is used for overlay cache invalidation.

  - **L108–114:** JSDoc for `buildReplayChartOverlayPayload`. Documents that it translates Phase-2 simulated trades into the `ChartOverlayPayload` consumed by `window.setChartOverlays(payload, contextSig)` in `ChartWebViewHtml.ts`.

  - **L115–119:** Function body initialization. Creates empty arrays for `priceLines`, `markers`, `tradeHistorySegments`. Sets default currency to `'USD'` if `accountCurrency` is falsy. Resolves buy/sell colors via `resolveSimTradeColors`.

  - **L121–204:** Section 1: Open Simulated Positions. Iterates `input.positions`. For each position, determines `sideColor` from side (BUY/SELL). Computes `pnlColor` based on whether `unrealizedPnL` is positive, negative, or zero — using ternary chains. Formats `pnlLabel` via `formatSignedMoney`. Pushes a price line with: id `open-{pos.id}`, dashed style, side/volume title, P&L value text, position control metadata (`sessionScope: 'replay-sim'`, `dataContextSig`, `chartGeneration: 1`). Conditionally pushes SL price line if `pos.sl` is non-null, finite, and > 0 (L164–176). Conditionally pushes TP price line with same guard (L178–190). Snaps `pos.openTimeSec` to nearest candle and pushes entry arrow marker if time is found (L192–203).

  - **L206–227:** Section 2: Simulated Pending Orders. Iterates `input.pendingOrders`. Creates price lines with `pendingOrderControl` metadata. `typeLabel` replaces underscore with space (e.g., `BUY_LIMIT` → `BUY LIMIT`). Uses amber `SIM_PENDING_COLOR`. Ticket is set to `i + 1` (1-based index).

  - **L229–272:** Section 3: Closed Simulated Trades. Iterates `input.closedTrades`. Computes entry/exit colors (BUY→entry=buyColor, exit=sellColor; SELL→entry=sellColor, exit=buyColor). Pushes entry arrow marker at entry time. Pushes exit arrow marker at exit time. Pushes a trade history segment (dashed connector line) from entry to exit if both times are found. Uses `REPLAY_CONNECTOR_LINE_WIDTH` (0.55px).

  - **L274:** Sorts all markers by time ascending — required by Lightweight Charts' `series.addSeries` marker rendering.

  - **L276–280:** Returns the assembled `ChartOverlayPayload` with `priceLines`, `markers`, and `tradeHistorySegments`.

  - **L283–306:** `buildReplayOverlayPnlPatches` function. Lightweight label patches for `window.updateOverlayTradeLabelValues` — avoids full overlay rebuild on every tick. Maps positions to `{ id, title, labelValueText, labelValueColor }` patches. Uses same color logic as the full build for consistency. The `id` matches `open-{pos.id}` so patches can be applied to existing overlay elements without re-creation.

  - **L308–314:** `ReplaySlTpEditModalProps` interface. Props: `visible`, `position` (nullable), `symbolSnapshot` (nullable), `onClose` callback, `onSave` callback that takes `(positionId, sl, tp)` and returns `{ ok, error? }`.

  - **L316–341:** `ReplaySlTpEditModal` component definition. Uses `useIsDarkTheme` + `getReplayPalette` for theming. Selects `simQuote` from `useReplayStore` with a visibility guard (`visible ? s.simQuote : null`) to avoid unnecessary subscription cost. State: `slText`, `tpText`, `error`. `digits` fallback chain: `position?.digits` → `symbolSnapshot?.digits` → `5`. `useEffect` at L336–341 resets SL/TP text from position values and clears error when modal becomes visible or position changes.

  - **L343:** Early return `null` if `!visible || !position` — prevents rendering when modal should be hidden.

  - **L345–355:** `estimatePnlAt` inner function. Takes a raw string input (user-entered SL/TP price). Replaces comma with dot for locale compatibility. Returns `null` if invalid/non-positive. Computes estimated P&L using: direction multiplier (`dir`), `contractSize`, `lotDivisor`, `quoteToAccountRate` — all sourced from `symbolSnapshot` with fallbacks. Returns formatted signed money string.

  - **L357–375:** `handleSave` function. Trims and validates SL/TP text. For empty strings, passes `null`. Validates finite and positive. Triggers haptic feedback (`'medium'` impact) at L368. Calls `onSave` with `position.id`, `slVal`, `tpVal`. On failure, displays error from `res.error` or fallback message. On success, calls `onClose`.

  - **L377–382:** Destructures palette colors: `sheetBg`, `inputBg`, `border`, `textPrimary`, `textMuted`, `accent` for consistent theming.

  - **L384–385:** Computes `slEst` and `tpEst` by calling `estimatePnlAt` with current `slText`/`tpText` — provides real-time P&L estimation as the user types.

  - **L387–482:** JSX render. `<Modal>` with `OVERLAY_MODAL_PROPS`, fade animation, `onRequestClose`. Backdrop press dismisses. Card with header (title showing side + volume, close button with Ionicons). Sub-text showing entry price and current bid/ask. Stop Loss field row with label, estimated P&L, `TextInput` (decimal-pad keyboard), and conditional Clear button. Take Profit field row with identical structure. Error text display. Action row with Cancel and Save Levels buttons.

  - **L485:** `IS_IOS` constant — `Platform.OS === 'ios'` check for platform-specific styling.

  - **L487–586:** `StyleSheet.create` block. Platform-adaptive dimensions: iOS uses larger padding (22 vs 18), border radius (16 vs 12), input height (40 vs 36), button height (42 vs 38), gaps (12 vs 10). Uses `FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS` constants for typography consistency. `errorText` uses hardcoded `#EF4444` matching `SIM_SL_COLOR`. `backdrop` uses `StyleSheet.absoluteFillObject`. All text styles include `...TEXT_METRICS` for font smoothing/anti-aliasing.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side adapter and UI component file with no network calls.

- **Strengths:**
  1. **L48–56:** Well-defined color constants with semantic names prevent magic strings scattered through the codebase.
  2. **L82–95:** `snapTimeToChartCandle` correctly handles edge cases (empty array, time before first candle) and uses early break for efficiency on sorted arrays.
  3. **L164, L178:** Proper guard conditions (`!== null && Number.isFinite && > 0`) prevent rendering SL/TP lines with invalid values.
  4. **L286–306:** `buildReplayOverlayPnlPatches` provides a lightweight update path for per-tick P&L label updates, avoiding expensive full overlay rebuilds — important for performance on mobile.
  5. **L328:** Visibility-guarded store selector (`visible ? s.simQuote : null`) prevents unnecessary re-renders when the modal is hidden.
  6. **L346:** Comma-to-dot replacement (`raw.replace(',', '.')`) handles European locale decimal input gracefully.
  7. **L368:** Haptic feedback on save provides tactile confirmation for the user.
  8. **L485–586:** Platform-adaptive styles via `IS_IOS` ensure optimal appearance on both iOS and Android.
  9. **L209:** `ord.type.replace('_', ' ')` produces clean labels (`BUY LIMIT` instead of `BUY_LIMIT`).

- **Issues, Bugs & Risks:**
  1. **L209:** `ord.type.replace('_', ' ')` only replaces the first underscore. If a type string contains multiple underscores (e.g., hypothetical future types), only the first would be replaced. Should use `replaceAll` or a regex `/g` flag.
  2. **L274:** `markers.sort((a, b) => a.time - b.time)` — Lightweight Charts requires markers to be sorted by time, which is correct, but this mutates the array in place. If the caller reuses the `markers` reference, this could cause unexpected behavior. A non-mutating approach or documentation of the mutation would be safer.
  3. **L346, L358–359:** `raw.replace(',', '.')` only replaces the first comma. If a user enters multiple commas (e.g., `"1,234.56"`), only the first comma is replaced, resulting in an invalid number. Should use `replaceAll` or strip all commas and dots appropriately.
  4. **L82–95:** `snapTimeToChartCandle` performs a linear scan O(n). For large candle arrays with many positions/closed trades to process, this could become a performance bottleneck. A binary search would be O(log n).
  5. **L334:** `digits` fallback chain `position?.digits ?? symbolSnapshot?.digits ?? 5` — the magic number `5` is a forex-specific default. For non-forex instruments (stocks, crypto), this could display incorrect precision. Should derive from the instrument's actual specification.
  6. **L341:** `useEffect` dependency array `[visible, position, digits]` — if `position` is an object reference that changes identity on every parent render (e.g., recreated from a store selector without memoization), this effect will fire excessively, resetting user input mid-edit. This is a potential UX bug where the user's typing gets overwritten.
  7. **L349–352:** `estimatePnlAt` uses optional chaining on `symbolSnapshot` with fallbacks, but `contractSize` fallback to `position.contractSize` could produce incorrect P&L if the position's contract size differs from the instrument specification. No validation that the fallback values are sensible.
  8. **L52–53:** `SIM_SL_COLOR` and `SIM_TP_COLOR` are hardcoded hex values that don't participate in theme resolution. In a custom theme context, these would clash with the user's color scheme.
  9. **L370:** `onSave` return type is `{ ok: boolean; error?: string }` but there's no guarantee the caller implements this contract. A runtime type guard or stricter typing would prevent silent failures.

- **Recommended Changes & Improvements:**
  1. Replace `ord.type.replace('_', ' ')` on L209 with `ord.type.replace(/_/g, ' ')` for robustness against multiple underscores.
  2. Replace `raw.replace(',', '.')` on L346 and L358–359 with `raw.replaceAll(',', '.')` or a more robust locale-aware number parsing approach.
  3. Convert `snapTimeToChartCandle` to use binary search for O(log n) performance with large candle arrays.
  4. Memoize the `position` prop or use a stable reference (e.g., `position.id` as dependency) in the `useEffect` at L336–341 to prevent excessive re-fires that reset user input.
  5. Consider deriving `digits` from the instrument specification rather than defaulting to `5` for non-forex instruments.
  6. Document that `buildReplayChartOverlayPayload` returns mutable arrays, or return frozen copies to prevent accidental mutation by callers.
  7. Consider using theme-resolved colors instead of hardcoded hex for `SIM_SL_COLOR` and `SIM_TP_COLOR` to support custom themes.


---
<!-- chunk:m17-c012 in=9862 out=4438 verified=true -->

## `src/features/bar-replay/components/ReplayTradingSheet.tsx` (Lines 1–650 of 1108)

- **Purpose:** This file implements the `ReplayTradingSheet` component — an expandable bottom sheet used within the Bar Replay Engine for simulated paper trading. It presents a collapsible handle bar showing compact account metrics (balance, equity, floating P&L, open position count) and an expandable body with tabbed views for Positions, Pending Orders, Closed Trades, and Settings. It enables users to place, modify, and close simulated positions, manage pending orders (BUY_LIMIT, SELL_LIMIT, BUY_STOP, SELL_STOP), and configure broker simulation parameters. The component is the primary UI surface for mobile paper-trading interactions during bar replay backtesting sessions.

- **Why We Use It:** The Bar Replay Engine needs a mobile-native interface for users to interact with simulated broker state (open/close/double/reverse positions, place/cancel pending orders) without committing real capital. This component abstracts all broker simulation actions through `useReplayStore` selectors/actions, keeping the UI purely presentational. It uses a throttled broker view pattern (L102–168) to prevent excessive re-renders during high-speed playback (5x–30x), which is critical for maintaining smooth chart rendering on mobile devices. Consumers include the parent replay panel that conditionally renders this sheet when `activePanelId` matches and replay is active.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** Standard React/React Native imports. `React`, `useEffect`, `useState` for component logic; React Native primitives (`Platform`, `ScrollView`, `StyleSheet`, `Text`, `TextInput`, `useWindowDimensions`, `View`) for layout and device-specific behavior.
  - **L11:** Custom `FastPressable` aliased as `Pressable` — a performance-optimized touch target component used throughout for better press responsiveness.
  - **L12:** Typography constants (`FONT_SIZE`, `FONT_WEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS`) from the design system for consistent text rendering.
  - **L13:** `Ionicons` vector icon library for UI icons (chevrons, CTA icons).
  - **L14:** `useIsDarkTheme()` hook for dark/light theme detection.
  - **L15:** `resolveReplayTradingSheetHeights` — utility that computes responsive sheet heights based on window dimensions and platform.
  - **L16:** `isReplayTradingEnabled()` — feature flag gate; returns `null` (component not rendered) when trading is disabled.
  - **L17:** Haptic feedback helpers (`triggerReplayHapticImpact`, `triggerReplayHapticSelection`) for tactile UX feedback on user interactions.
  - **L18:** `getReplayPalette` — retrieves themed color palette for the replay module.
  - **L19:** Type imports: `SimulatedPendingOrderType`, `SimulatedPosition` — domain types for the simulated broker.
  - **L20:** `useReplayStore` — Zustand store hook providing all replay state and actions.
  - **L22–25:** `ReplayTradingSheetProps` interface: `panelId` identifies which replay panel owns this sheet; `onEditPositionSlTp` callback opens an SL/TP editing dialog for a given position.
  - **L27:** `SheetTab` type union: `'positions' | 'pending' | 'closed' | 'settings'` — defines the four tab views.
  - **L29–34:** `PENDING_TYPES` constant array — readonly array of four pending order types: `BUY_LIMIT`, `SELL_LIMIT`, `BUY_STOP`, `SELL_STOP`. Used for rendering the pending order type selector grid.
  - **L36–55:** `suggestPendingPrice()` helper: calculates a sensible default price for a pending order based on type, bid, ask, digits, and spread. For `BUY_LIMIT` it places below ask; `SELL_LIMIT` above bid; `BUY_STOP` above ask; `SELL_STOP` below bid. Uses `Math.max(20, spreadPoints * 2) * pt` for offset calculation, ensuring the offset is at least 20 points beyond the spread. The `Math.max(pt, ...)` guards prevent negative prices.
  - **L57–59:** `formatMoney()`: formats a number to 2 decimal places with a fallback of `'0.00'` for non-finite values. Defensive against NaN/Infinity.
  - **L61–64:** `formatSignedMoney()`: prepends `+` or `-` sign for P&L display; uses ternary chain for sign determination.
  - **L66–74:** JSDoc comment describing the component's behavior: collapsed handle shows compact metrics, expanded body shows tabs with mobile trade cards, pending order form, and account metrics footer.
  - **L75–78:** Component definition: `ReplayTradingSheet` as `React.FC` accepting `panelId` and `onEditPositionSlTp` props.
  - **L79–82:** Theme detection (`isDark`, `palette`), window dimensions, and sheet height resolution. Heights are platform-aware via `Platform.OS`.
  - **L84–88:** Store selectors: `activePanelId`, `status`, `tradingSheetExpanded`, `setTradingSheetExpanded`, `enterSelectionMode` — these control the sheet's visibility and expanded state.
  - **L90–91:** `simSymbolSnapshot` (symbol metadata like digits, min volume, volume step) and `simOverrides` (user-configurable broker simulation settings).
  - **L93–100:** Store action selectors: `simPlacePendingOrder`, `simClosePosition`, `simCloseAllPositions`, `simDoublePosition`, `simReversePosition`, `simCancelPendingOrder`, `simUpdateOverrides`, `simResetAccount` — all broker simulation mutation actions.
  - **L102–113:** Comment explains the throttled broker view pattern: prevents 30+ full bottom-sheet re-renders per second during high-speed playback. `brokerView` state is initialized from `useReplayStore.getState()` with a snapshot of `simQuote`, `simMetrics`, `simPositions`, `simPendingOrders`, `simClosedTrades`.
  - **L115–169:** `useEffect` for subscription-based throttling. Sets up a manual subscription via `useReplayStore.subscribe()`. Internal `pushBroker()` function (L120–136) computes a change signature from balance, equity, P&L, position/pending/closed counts, and revision. If signature matches `lastSig`, update is skipped. On each store change: checks if counts changed (L142–146) to determine if full update is needed; applies 120ms throttle when playing at ≥5x speed (L147–148); uses a `pendingTimer` for deferred updates when throttled (L157–161). Cleanup unsubscribes and clears timer (L165–168). Dependency array is `[panelId]` — re-subscribes when panel changes.
  - **L171:** Destructures `brokerView` into individual fields: `simQuote`, `simMetrics`, `simPositions`, `simPendingOrders`, `simClosedTrades`.
  - **L173–180:** UI state: `activeTab` (default `'positions'`), `showPendingForm`, `pendingType`, `pendingVolume`, `pendingPrice`, `pendingSl`, `pendingTp`, `actionError`.
  - **L182–194:** Settings draft inputs: `balanceDraft`, `leverageDraft`, `spreadDraft`, `commissionDraft` — initialized from `simOverrides` with null-checking for optional overrides.
  - **L196–198:** Derived symbol properties: `digits` (default 5), `minVol` (default 0.01), `stepVol` (default 0.01) from `simSymbolSnapshot` with fallbacks.
  - **L200–206:** Auto-suggest effect: when `showPendingForm` opens or `pendingType` changes, calls `suggestPendingPrice()` to populate `pendingPrice`. Dependencies include `simQuote?.spreadPoints` for live spread changes.
  - **L208–221:** Sync effect: synchronizes draft input states from `simOverrides` whenever overrides change. This ensures external override changes are reflected in the settings UI.
  - **L223–224:** Guard clauses: returns `null` if replay trading is disabled via feature flag, or if `activePanelId !== panelId` or `status === 'idle'`. These are early-exit guards after hooks — hooks must run unconditionally.
  - **L226–235:** Palette color extraction: `surfaceBg`, `cardBg`, `inputBg`, `borderCol`, `borderSubtle`, `textPrimary`, `textMuted`, `accent`, `accentSoft`, `accentBorder`.
  - **L237–241:** Account metrics: `balance` (fallback to `initialBalance`), `equity` (fallback to balance), `floating` P&L, `currency`, and `pnlColor` (green/red/muted based on sign).
  - **L243–254:** `parseSettingsDraft()`: parses all four draft strings into numeric values, converting commas to decimal points, with validation (finite, positive for balance/leverage, non-negative for spread/commission). Falls back to existing override values on invalid input.
  - **L256–271:** `handleSubmitPending()`: validates and submits a pending order. Parses volume/price/SL/TP from draft strings, triggers haptic feedback, calls `simPlacePendingOrder()`, and on failure sets `actionError`. On success, resets the form.
  - **L273–305:** JSX: Container `View` with collapsed handle `Pressable`. The handle bar contains: `PAPER` pill badge, balance, equity, signed P&L, position count, and a chevron icon. Tapping toggles `tradingSheetExpanded`.
  - **L307–337:** Expanded body conditional render. When `status === 'selecting'`: shows "Paper Trading Ready" empty CTA with a "Select starting bar" button that triggers selection mode.
  - **L339–412:** Tab strip: horizontally scrollable `ScrollView` containing four tab buttons (`positions`, `pending`, `closed`, `settings`) with active state styling. Also contains "Close All" (shown only when positions exist) and "Reset" quick action buttons. Each triggers haptic feedback and appropriate store actions.
  - **L414–416:** Error banner: conditionally renders `actionError` text.
  - **L418–425:** Scrollable tab body `ScrollView` with `maxHeight` from `sheetHeights`. Note L422 uses `!IS_IOS` and L424 uses `IS_IOS` — these reference a global `IS_IOS` constant.
  - **L426–517:** Positions tab: when empty shows placeholder text; otherwise maps `simPositions` to trade cards. Each card displays: side (BUY/SELL with color), volume, symbol, unrealized P&L, open/current prices, SL/TP levels. Action buttons: "SL/TP" (opens edit dialog), "2x" (double position), "Reverse", "½ Close" (conditional on volume), "Close" (full close). All trigger haptics and check `result.ok` for error handling.
  - **L520–627:** Pending tab: toggle button for showing/hiding pending order form. Form contains: type selector grid (2×2 grid of `PENDING_TYPES`), price/volume inputs in paired rows, optional SL/TP inputs, and a "Place" submit button.
  - **L629–650:** Pending orders list: maps `simPendingOrders` to cards showing type, volume, price, and a "Cancel" button. The slice ends mid-render of the SL/TP conditional display (L650 is cut off at `ord.sl !== null || ord.tp !== null ? (`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side component interacting with the local `useReplayStore` Zustand store for simulated broker operations. No REST calls, WebSocket connections, or Binary TCP messages originate from this file.

- **Strengths:**
  1. **Throttled re-render pattern (L102–168):** The manual Zustand subscription with signature-based change detection and time-based throttling is a sophisticated performance optimization. It correctly prevents re-renders during high-speed playback while ensuring eventual consistency via the `pendingTimer` fallback.
  2. **Defensive number formatting (L57–64):** `formatMoney()` and `formatSignedMoney()` handle non-finite values gracefully, preventing `NaN` or `Infinity` from appearing in the UI.
  3. **Feature flag gating (L223):** `isReplayTradingEnabled()` provides a clean kill-switch for the entire trading UI.
  4. **Panel identity guard (L224):** `activePanelId !== panelId` prevents stale panels from rendering after panel switches.
  5. **Comprehensive haptic feedback (L261, L280, L328, L363, L392, L403, L473, L483, L494, L505, L524, L548, L642):** Different haptic intensities (`light`, `medium`, `selection`) are used contextually — selection vs. destructive actions.
  6. **Pending price auto-suggestion (L200–206):** Automatically calculates sensible offset prices when the pending order type changes, reducing user input errors.
  7. **Volume step validation (L433–436):** Half-close button is conditionally shown only when `halfVol >= minVol` and `halfVol < pos.volume`, preventing invalid partial closes.

- **Issues, Bugs & Risks:**
  1. **`suggestPendingPrice` missing default return (L36–55):** If `type` is somehow not one of the four expected values (e.g., a new type added to `PENDING_TYPES` but not to the switch), the function returns `undefined`. While `PENDING_TYPES` is `readonly` and exhaustive, TypeScript won't catch this if the switch cases are ever modified without updating the type. A `default` case returning a sensible fallback would be safer.
  2. **`IS_IOS` used without import (L422, L424):** The global constant `IS_IOS` is referenced but its import is not visible in this slice (lines 1–650). If it's defined elsewhere as a global, it may be undefined in certain environments or cause a runtime error. This is a potential `ReferenceError` risk.
  3. **Settings draft not persisted on parse failure (L243–254):** `parseSettingsDraft()` returns fallback values for invalid inputs, but the draft states (`balanceDraft`, `leverageDraft`, etc.) are not reset to the valid values after a failed parse. The user sees stale invalid input in the text fields while the actual override uses the fallback.
  4. **Throttle subscription leak risk (L140–168):** The `useEffect` dependency is `[panelId]`, but if the component unmounts and remounts rapidly (e.g., during panel switching), the cleanup at L165–168 correctly unsubscribes. However, the `lastSig` and `pendingTimer` variables are local to the effect closure, which is correct — no race condition here.
  5. **`simQuote` null safety in effect (L202):** The guard `if (!showPendingForm || !simQuote) return` protects against null `simQuote`, but `simQuote` could become null between the guard check and the `suggestPendingPrice()` call if the store updates synchronously. In practice, Zustand's synchronous updates within a render cycle make this safe, but it's a subtle dependency.
  6. **No debouncing on `handleSubmitPending` (L256–271):** Rapid tapping of the "Place" button could submit multiple pending orders before the first one completes. There's no loading state or button disabling mechanism.
  7. **`brokerView` initialization timing (L104–113):** The `useState` initializer calls `useReplayStore.getState()` at component mount time. If the store is populated asynchronously (e.g., after a replay session starts), the initial snapshot may have stale/empty data until the first subscription update fires.
  8. **Missing `pendingPrice` validation (L256–271):** `handleSubmitPending()` converts `pendingPrice` to `Number` but doesn't validate that the result is finite and positive before passing it to `simPlacePendingOrder()`. The store action may or may not validate this — the component doesn't guard against `NaN` prices.
  9. **Comma-to-dot conversion inconsistency (L244, L257–258):** `parseSettingsDraft()` uses `replace(',', '.')` which only replaces the *first* comma. If a user enters `1,234.56` (thousands separator), it becomes `1.234.56` which is invalid. Similarly in `handleSubmitPending`.

- **Recommended Changes & Improvements:**
  1. **Add `default` case to `suggestPendingPrice` switch (L36–55):** Return a fallback price (e.g., `bid` or `ask`) for unhandled types to prevent `undefined` returns.
  2. **Import or define `IS_IOS` explicitly (L422, L424):** Ensure `IS_IOS` is imported from a shared constants module, or replace with `Platform.OS === 'ios'` for consistency and to avoid relying on global state.
  3. **Reset draft states after successful settings parse (L243–254):** After `parseSettingsDraft()` is used, sync the draft inputs back to the validated values to ensure UI consistency.
  4. **Add debouncing/disabling for pending order submission (L256–271):** Introduce a `submitting` state flag that disables the submit button until the store action resolves, preventing double-submissions.
  5. **Validate `pendingPrice` and `pendingVolume` as finite positive numbers (L257–258):** Add explicit `Number.isFinite()` checks before calling `simPlacePendingOrder()` and show a user-friendly error message for invalid input.
  6. **Use `replaceAll(',', '.')` or regex for comma conversion (L244, L257–258):** Replace `replace(',', '.')` with `replace(/,/g, '.')` or `replaceAll(',', '.')` to handle numbers with multiple commas (e.g., European locale `1.234,56` → needs more sophisticated parsing that also handles dot-as-thousands-separator).
  7. **Consider using `useShallow` from Zustand for `brokerView` (L104–113):** The manual throttling pattern works but could be simplified with Zustand's `useShallow` middleware or a derived store selector, reducing boilerplate. However, the current approach is more performant for this specific use case, so this is a trade-off consideration.
  8. **Add `key` extraction helper for pending order type labels (L565):** `pt.replace('_', ' ')` produces `"BUY LIMIT"` which loses the semantic distinction between `_` as a separator vs. a space. Consider using a lookup map for display labels.


---
<!-- chunk:m17-c013 in=8816 out=4639 verified=true -->

## `src/features/bar-replay/components/ReplayTradingSheet.tsx` (Lines 651–1108 of 1108)

- **Purpose:** This is the bottom portion of the `ReplayTradingSheet` React Native component (lines 651–1108), which renders simulated trading UI for the Bar Replay feature. It includes: closed trades card list rendering (L663–700), simulation settings form with editable balance/leverage/spread/commission fields (L702–785), account metrics footer (L788–805), and a comprehensive platform-aware `StyleSheet.create` block (L816–1107).

- **Why We Use It:** This component provides a fully simulated paper-trading interface inside the bar replay engine, enabling users to practice trading strategies on historical data without real financial risk. The tab-based UI (positions, closed, settings) follows a standard mobile pattern for complex multi-section views within a bottom sheet. The stylesheet uses `IS_IOS` conditional dimensions to achieve pixel-perfect native look on both platforms.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–656:** Renders SL (Stop Loss) and TP (Take Profit) values inside a `<Text>` element using conditional ternary operators. `ord.sl` is checked for non-null before rendering, then a separator `·` is conditionally shown only when both SL and TP exist. Uses `.toFixed(digits)` for price formatting, where `digits` is presumably derived from instrument metadata.

  - **L657–662:** Closes the conditional block for pending order cards. The `</View>` and fragment closing tags mark the end of the pending orders rendering section.

  - **L663–700:** The `activeTab === 'closed'` branch renders the closed simulated trades list. An empty-state message ("No closed simulated trades yet.") is shown when `simClosedTrades.length === 0` (L664–667). Otherwise, trades are rendered in reverse chronological order via `.slice().reverse().map()` (L669–671). Each trade card computes a color `col` based on `realizedPnL` sign: profit → `palette.profit`, loss → `palette.loss`, zero → `textMuted` (L673–678). The card displays side, volume, close reason, P&L, open→close prices, and optional commission (L680–697).

  - **L702–785:** The `activeTab === 'settings'` branch renders the simulation configuration form. It contains three `formPairRow` sections:
    - L704–714: Virtual Balance input with `decimal-pad` keyboard.
    - L716–728: Leverage input with `number-pad` keyboard and dynamic placeholder from `simSymbolSnapshot?.leverage`.
    - L731–743: Spread points input, similar pattern.
    - L745–757: Commission/Lot input.
    - L760–783: Two action buttons — "Apply" (`simUpdateOverrides`) and "Apply & Reset" (`simResetAccount`) — both parse `settingsDraft` via `parseSettingsDraft()`, check the result's `.ok` field for error handling, and switch to `positions` tab on success. Haptic feedback is triggered before each action (L763, L774).

  - **L788–805:** The account metrics footer displays four statistics: Free margin, used Margin, Margin Level (as percentage with fallback "—" for null/undefined), and Max Drawdown percent. Each uses `formatMoney()` or `.toFixed()` for formatting, with null-coalescing defaults (e.g., `simMetrics?.freeMargin ?? balance`).

  - **L806–813:** Closing tags for the component's JSX tree and the component function declaration.

  - **L814:** `const IS_IOS = Platform.OS === 'ios'` — platform detection constant used throughout the stylesheet for conditional dimension tuning.

  - **L816–848:** Styles for `container`, `handleBar`, `simPill`, `simPillText`, `metricCompact`, and `expandedBody`. The `expandedBody` has `maxHeight: 268` which is a static value (note: this is duplicated by the dynamic computation in `dockLayout.ts`). All styles use `IS_IOS` conditionals for padding/gap/border-radius adjustments.

  - **L851–900:** Empty state CTA box (`emptyCtaBox`, `emptyCtaTitle`, `emptyCtaSub`), tab header row (`tabHeaderRow`), tab scroll container (`tabScroll`), individual tab buttons (`tabBtn`), and tab labels (`tabLabel`). Tab buttons have conditional height (29 vs 26) and border-radius (8 vs 6) for iOS/Android.

  - **L901–933:** Quick action row (`quickActionRow`), small danger button (`smallDangerBtn` with hardcoded `#EF4444` red), small danger text (`smallDangerText`), small neutral button (`smallNeutralBtn`), and neutral text (`smallNeutralText`) — these form the inline action button cluster within the tab header.

  - **L934–957:** Error banner styling (`errorBanner` with hardcoded `#EF4444`), list scroll container (`listScroll` with `maxHeight: 212`), list content padding, and empty state text (`emptyText`).

  - **L958–1006:** Card styles for trade cards: `card` (with border, padding, gap), `cardTop` (flex row with space-between), `cardTitle` (semibold with tabular nums), `cardPnl` (semibold with tabular nums), `cardSub` (regular weight sub-details). `cardActions` row with `flexWrap` for wrapping action buttons. `cardActionBtn` has conditional height (30 vs 28). `cardActionText` uses `uiSemibold` weight.

  - **L1007–1040:** Pending order type selector styles: `addPendingToggle` with dashed border and center alignment, `addPendingText`, `pendingTypeGrid` (flex row with wrap), `pendingTypeBtn` with `flexGrow: 1` and `minWidth: '46%'` for two-column layout, and `pendingTypeText`.

  - **L1041–1077:** Form styles: `formPairRow` for side-by-side input pairs, `formCol` for column layout, `inputLabel` (micro font size), `input` with tabular nums and conditional height (34 vs 32), `secondaryCta` for secondary action buttons, and `secondaryCtaText`.

  - **L1078–1107:** Primary CTA styles: `primaryCta` with flex row, gap, and conditional padding/height. `primaryCtaText` has hardcoded `#FFFFFF` white color. `metricsFooter` with border-top, space-between layout. `footerStat` with micro font size and tabular nums.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is a pure presentation/component file. All data (`simMetrics`, `simClosedTrades`, `simSymbolSnapshot`) is consumed from props or parent state.

- **Strengths:**
  - L673–678: Clear ternary-based color assignment for P&L visualization follows standard trading UI conventions.
  - L669–671: `.slice().reverse()` avoids mutating the original array, which is a correct React/Immutable pattern.
  - L764–766, L775–777: Error handling on settings parse/apply with result checking (`.ok` pattern) prevents silent failures.
  - L814: `IS_IOS` constant is computed once and reused throughout all 38+ style definitions, avoiding repeated `Platform.OS` checks.
  - L791–804: Null-safe access with `??` operators on all metrics fields prevents runtime crashes from missing data.
  - L723, L739, L752: Dynamic placeholder values from `simSymbolSnapshot` provide context-aware defaults.

- **Issues, Bugs & Risks:**
  - **L849:** `maxHeight: 268` in the static stylesheet for `expandedBody` contradicts the dynamic `resolveReplayTradingSheetHeights()` in `dockLayout.ts` which returns platform-dependent values up to 392 for iOS. If both are applied, the static style will clamp iOS values. This is a potential layout bug if the dynamic computation is expected to override.
  - **L916, L935:** Hardcoded color `#EF4444` for danger elements will not adapt to dark/light theme changes or custom palette themes. Should use a theme-aware palette token.
  - **L1088:** Hardcoded `#FFFFFF` for `primaryCtaText` will be invisible on light-themed backgrounds if `accent` color is light. Should derive from theme.
  - **L710–713:** `balanceDraft` TextInput has no `maxLength` constraint, allowing arbitrary input length. A very long numeric string could cause performance issues or parsing errors in `parseSettingsDraft()`.
  - **L943:** `maxHeight: 212` in `listScroll` is static, but `dockLayout.ts` computes `listScrollMaxHeight` dynamically (up to 216 for iOS at 392px expanded). If the dynamic value is applied via inline style, the static 212 may be overridden correctly; if not, iOS lists will be unnecessarily clipped.
  - **L664–667:** No pagination or virtualization for `simClosedTrades` — a large number of closed trades will render all cards simultaneously, potentially causing scroll performance degradation on low-end devices.

- **Recommended Changes & Improvements:**
  - Replace hardcoded `#EF4444` and `#FFFFFF` with theme-derived color tokens to support dynamic theming.
  - Add `maxLength` constraints to all `TextInput` fields (e.g., `maxLength={15}` for balance, `maxLength={5}` for leverage).
  - Consider adding `FlatList` instead of `ScrollView` + `.map()` for `simClosedTrades` rendering if trade counts can exceed ~20.
  - Align the static `maxHeight: 268` on `expandedBody` (L849) with the dynamic values from `resolveReplayTradingSheetHeights()` — either remove the static constraint or use it as a fallback default.
  - Add input validation feedback (inline error messages per field) rather than only setting a global `actionError`.

---

## `src/features/bar-replay/dockLayout.ts` (Lines 1–127 of 127)

- **Purpose:** A pure utility module providing layout geometry constants and functions for positioning the Bar Replay bottom dock on mobile devices. It encapsulates platform-specific dimensions (iOS vs Android) for toolbar heights, trading handle heights, inline trade row heights, and computes responsive expanded heights based on window dimensions.

- **Why We Use It:** This module exists to centralize all dock positioning math so that unit tests can verify layout correctness without importing React Native. The comment on L4 explicitly states "Zero React Native / DOM imports so unit tests can verify dock positioning directly." It is consumed by the `ReplayTradingSheet` component, `ReplayToolbar`, and `ChartScreen` for accurate bottom-dock placement without overlapping system UI (home indicators, navigation bars).

- **Line-by-Line & Comment Walkthrough:**

  - **L1–5:** File-level JSDoc comment explaining the module's purpose: pure layout geometry helpers with zero React Native/DOM imports for testability. This is a deliberate architectural decision to separate layout math from UI rendering.

  - **L7–8:** `REPLAY_TOOLBAR_DOCK_HEIGHT = 43` — Android compact toolbar height (42dp content + 1dp border). The comment specifies the exact composition of the 43px value.

  - **L10–11:** `IOS_REPLAY_TOOLBAR_DOCK_HEIGHT = 49` — iOS toolbar height (48pt content + 1pt border). Larger than Android to match iOS design guidelines.

  - **L13–14:** `REPLAY_TRADING_HANDLE_HEIGHT = 35` — Android collapsed trading sheet handle bar (34dp + 1dp border).

  - **L16–17:** `IOS_REPLAY_TRADING_HANDLE_HEIGHT = 41` — iOS handle bar (40pt + 1pt border).

  - **L19–20:** `REPLAY_INLINE_TRADE_ROW_HEIGHT = 42` — Android Buy/Sell button row height (40dp + 2dp borders). Comment references `ChartTradeButtonsFeature` as the matching component.

  - **L22–23:** `IOS_REPLAY_INLINE_TRADE_ROW_HEIGHT = 54` — iOS trade row height (44pt + 6pt top + 4pt bottom padding). Larger to accommodate iOS touch targets.

  - **L25–26:** `REPLAY_QUICK_TRADE_HEIGHT = REPLAY_INLINE_TRADE_ROW_HEIGHT` — Legacy alias for backward compatibility, marked as "kept exported for compatibility."

  - **L28–29:** `IOS_MAX_HARDWARE_BOTTOM_INSET = 34` — Caps iOS home indicator inset at 34pt. Comment explicitly mentions "prevents stale iOS 26 UITabBarController >48pt ghost voids" — this is a defensive clamp against iOS version-specific layout bugs.

  - **L31–33:** `resolveReplayToolbarDockHeight(platform?)` — Simple ternary returning iOS vs Android toolbar height. Default (no platform) returns Android value.

  - **L35–37:** `resolveReplayTradingHandleHeight(platform?)` — Same pattern for trading handle height.

  - **L39–41:** `resolveReplayInlineTradeRowHeight(platform?)` — Same pattern for inline trade row height.

  - **L43–74:** `resolveReplayTradingSheetHeights(windowHeight, platform?)` — Core responsive layout function. For non-iOS (L53–57): returns fixed `{268, 212}`. For iOS (L59–73): validates `windowHeight` with `Number.isFinite` and positive check, defaulting to 844 (iPhone 14 height). Defines `chromeHeight = 74` (tab header + footer metrics, L60–61). For `safeHeight < 500` (L62–67): uses 42% of height with minimum 150, and scroll max is `expandedMaxHeight - 74` with floor of 76. For normal heights (L69–73): uses 45% clamped to `[250, 392]`, and scroll max is `expandedMaxHeight - 74` with floor of 176. This ensures the full Pending Order Form renders on small iOS devices while keeping chart candles visible.

  - **L76–103:** `resolveReplayBottomInsetOffset(options)` — Computes bottom inset for dock positioning. L92: combines `isChartExpanded` and `isMenubarHidden` into `menubarHidden` boolean. L93: returns 0 when menubar is visible (no double-counted gap). L94–97: validates `safeAreaBottom` with `Number.isFinite` and positive check, defaulting to 0. L98: early return for `raw <= 0`. L99–101: iOS-specific clamp — if `safeAreaBottom > 48` on iOS, caps to `IOS_MAX_HARDWARE_BOTTOM_INSET` (34). This handles the "iOS 26 NativeTabs >48pt insets" bug mentioned in the L84 comment. L102: returns raw value for Android.

  - **L105–126:** `computeReplaySolidDockHeight(options)` — Computes total opaque dock height by summing three components: toolbar height (0 if collapsed, L115–117), trading handle height (0 if trading disabled, L118–120), and safe inset (L121–124, validated with `Number.isFinite` and positive check). Returns the sum at L125. This is the final computed value used to position the dock at the screen bottom without overlapping system UI.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is a pure computation module with no network calls, no imports of platform APIs, and no external dependencies.

- **Strengths:**
  - L1–5: Clean separation of concerns — pure functions with no React Native dependency enables direct unit testing.
  - L59: Defensive `Number.isFinite` + positive check on `windowHeight` with sensible 844 fallback prevents NaN/Infinity from propagating into layout calculations.
  - L99–101: iOS-specific inset clamping at 48pt threshold is a well-documented workaround for a known iOS platform bug (iOS 26 UITabBarController).
  - L92: Compound boolean `isChartExpanded || isMenubarHidden` correctly models the "menubar is effectively hidden" state across multiple UI conditions.
  - L26: Legacy alias pattern (`REPLAY_QUICK_TRADE_HEIGHT`) preserves backward compatibility during refactoring.
  - L62–67 vs L69–73: Two-tier responsive logic for iOS (small vs normal screen) ensures graceful degradation on compact devices.

- **Issues, Bugs & Risks:**
  - **L59:** Default `windowHeight` of 844 is iPhone 14-specific. On iPhone SE (667pt) or iPhone 16 Pro Max (932pt), if `windowHeight` is not provided or is 0, the fallback assumes a specific device model. This could produce slightly incorrect layouts on edge-case devices.
  - **L63:** `Math.max(150, Math.round(safeHeight * 0.42))` — for `safeHeight < 500`, the minimum `expandedMaxHeight` of 150 could exceed `safeHeight * 0.42` on very small screens (e.g., 150 > 350*0.42=147), meaning the expanded sheet would occupy more than 42% of the screen. This is intentional (minimum floor) but should be documented.
  - **L92:** `options.isMenubarHidden === true` uses strict equality, which would return `false` for truthy non-boolean values (e.g., `1`, `"true"`). This is technically correct for typed interfaces but could be fragile if callers pass non-boolean values.
  - **L26:** `REPLAY_QUICK_TRADE_HEIGHT` is exported but marked as "kept for compatibility" with no deprecation plan. This could accumulate technical debt if never cleaned up.
  - **L66, L72:** The `listScrollMaxHeight` computation (`expandedMaxHeight - chromeHeight`) could produce a value smaller than the content requires if `chromeHeight` (74) is underestimated on devices with larger system font sizes or accessibility settings.
  - **No test file reference:** The module comments claim unit testability, but there's no indication that tests actually exist for these functions.

- **Recommended Changes & Improvements:**
  - Add a deprecation annotation (e.g., `@deprecated`) to `REPLAY_QUICK_TRADE_HEIGHT` (L26) with a removal timeline.
  - Consider making the default `windowHeight` fallback (L59, value 844) configurable or derived from `Dimensions.get('window')` at the call site rather than hardcoded.
  - Add JSDoc `@param` and `@returns` annotations to `resolveReplayTradingSheetHeights` and `resolveReplayBottomInsetOffset` for better IDE intellisense.
  - Consider extracting the magic number `74` (L61) into a named constant (e.g., `IOS_SHEET_CHROME_HEIGHT = 74`) for maintainability.
  - Add unit tests covering edge cases: `windowHeight = 0`, `windowHeight = NaN`, `safeAreaBottom = 49` on iOS, `toolbarCollapsed = true` combined with `tradingEnabled = false`.
  - For `resolveReplayBottomInsetOffset`, consider logging a warning when clamping iOS insets > 48 to aid debugging of layout issues on future iOS versions.


---
<!-- chunk:m17-c014 in=7013 out=4380 verified=true -->

## `src/features/bar-replay/drawingVisibility.ts` (Lines 1–284 of 284)
- **Purpose:** Implements drawing visibility logic and isolation for Bar Replay, ensuring pre-existing live drawings respect the current cursor position, ephemeral replay drawings are tracked separately, and live drawings are never permanently mutated during replay sessions.
- **Why We Use It:** This abstraction isolates replay-time drawings from persistent storage, allowing users to experiment with chart annotations during backtesting without corrupting their actual trading history. The `ReplayDrawingIsolationManager` class provides a controlled environment where ephemeral drawings can be created, queried, and safely discarded on replay exit.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** JSDoc header documenting three core rules: (1) pre-existing drawings hidden if any anchor has `time > cursorSec` except position boxes, (2) ephemeral drawings tracked separately and hidden when stepping back, (3) all ephemeral drawings deleted on replay exit while preserving live drawings.
  - **L16–21:** `ReplayDrawingPointLike` interface defines a duck-typed point structure accepting multiple time field names (`time`, `timestamp`, `t`) and an optional `price`, accommodating heterogeneous drawing formats from different sources.
  - **L23–37:** `ReplayDrawingRecordLike` interface provides flexible drawing record structure with multiple field naming conventions (`points`/`anchors`, `p1`/`p2`/`p3`) plus index signature `[key: string]: unknown` for unknown properties, maximizing compatibility with various drawing record shapes.
  - **L39–42:** `EphemeralReplayDrawingEntry<T>` generic interface wraps a drawing record with its `createdAtCursorSec`, enabling temporal queries for replay-created annotations.
  - **L44–55:** `POSITION_BOX_TYPES` Set contains all recognized position box type variants (`long_position`, `short_position`, hyphenated and concatenated forms) for identifying drawings whose right-edge time can extend beyond cursor without being hidden.
  - **L57–73:** `normalizeDrawingTimeSec()` function normalizes timestamps to Unix seconds: numeric values ≥1e12 treated as milliseconds and divided by 1000; strings parsed via `Number()` first, then `Date.parse()` as ISO fallback; returns `null` for invalid/zero/negative values.
  - **L75–78:** `readPointTimeSec()` extracts time from a point using fallback chain `point.time ?? point.timestamp ?? point.t`, returning `null` for null/non-object points.
  - **L80–85:** `isPositionBoxDrawing()` checks drawing type against `POSITION_BOX_TYPES` set after lowercasing and trimming, handling multiple type field names (`type`, `tool`, `kind`).
  - **L87–90:** JSDoc explaining anchor timestamp extraction with first entry as primary/entry anchor.
  - **L91–129:** `extractDrawingAnchorTimesSec()` extracts all anchor times using cascading priority: `points` array first, then `anchors` array, then explicit `p1`/`p2`/`p3` fields, finally `startTime`/`time`/`endTime` as last resort via `pushIfValid` helper (L94–97).
  - **L131–162:** `isLiveDrawingVisibleAtCursor()` determines visibility: returns `true` for non-finite cursor or no anchor times (L138, L143–145); position boxes visible only if primary entry anchor ≤ cursor (L149–152); other drawings hidden if ANY anchor > cursor (L155–158).
  - **L164–170:** JSDoc and class declaration for `ReplayDrawingIsolationManager<T>`, a generic isolation manager for live and ephemeral drawing tracking.
  - **L171–173:** Private fields: `liveSnapshot` (immutable copy of live drawings), `liveIds` (Set for O(1) lookup), `ephemeralMap` (Map<string, EphemeralReplayDrawingEntry<T>>).
  - **L175–178:** Constructor takes optional `liveDrawings` array, creates shallow copies via `{ ...d }` spread, builds `liveIds` Set from all drawing IDs.
  - **L180–182:** `getLiveDrawingsSnapshot()` returns defensive copies via `.map((d) => ({ ...d }))` to prevent external mutation.
  - **L184–189:** `getEphemeralDrawings()` returns shallow-copied array of all ephemeral entries, ensuring returned records cannot mutate internal state.
  - **L191–193:** `isEphemeralDrawing(id)` checks if a drawing ID exists in `ephemeralMap` after String coercion.
  - **L195–200:** JSDoc explaining `getVisibleDrawingsAtCursor()` combines visible live drawings and ephemeral drawings whose `createdAtCursorSec <= cursorSec` and pass anchor visibility check.
  - **L201–222:** `getVisibleDrawingsAtCursor(cursorSec)` implementation: floors cursor to integer, iterates `liveSnapshot` checking visibility via `isLiveDrawingVisibleAtCursor` (L205–210), then iterates `ephemeralMap` checking both `createdAtCursorSec <= safeCursor` AND anchor visibility (L212–219).
  - **L224–229:** JSDoc explaining `syncFromReplayChartDrawings()` reconciles `DRAWINGS_CHANGED` payloads, capturing new drawings as ephemeral while ignoring live drawing mutations and handling ephemeral deletions.
  - **L230–259:** `syncFromReplayChartDrawings(nextChartDrawings, cursorSec)` implementation: builds `seenEphemeralIds` Set, iterates incoming drawings skipping live IDs (L238–241), adds/updates ephemeral entries (L242–251), removes deleted ephemeral entries that existed at or before cursor (L255–259).
  - **L262–269:** `addEphemeralDrawing(drawing, cursorSec)` adds single ephemeral drawing, early-return if ID exists in `liveIds` to prevent live drawing contamination (L264).
  - **L271–273:** `removeEphemeralDrawing(id)` deletes ephemeral drawing by ID, returns boolean success indicator.
  - **L275–278:** JSDoc explaining `exitAndRestoreLiveDrawings()` clears all ephemeral drawings and returns untouched live drawings for chart restoration on replay exit.
  - **L279–282:** `exitAndRestoreLiveDrawings()` implementation clears `ephemeralMap` and returns defensive copy of `liveSnapshot`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (pure client-side visibility logic).
- **Strengths:**
  - Duck-typed interfaces (L16–37) accept multiple timestamp field naming conventions (`time`/`timestamp`/`t`), maximizing compatibility with heterogeneous drawing data sources.
  - Defensive copying via spread operators at L176, L181, L186–188, L208, L217, L245, L248, L266 prevents external mutation of internal state.
  - `POSITION_BOX_TYPES` Set (L44–55) includes extensive type variants (hyphenated, concatenated, underscored) for robust position box detection.
  - Cascading timestamp extraction priority (L99–126) handles diverse drawing schema structures gracefully.
  - `syncFromReplayChartDrawings` correctly ignores live drawing mutations (L238–241) preventing live storage corruption during replay.
- **Issues, Bugs & Risks:**
  - **L60:** `raw >= 1e12` millisecond detection threshold may incorrectly treat valid future Unix seconds beyond year 33658 as milliseconds; edge case for extreme future timestamps.
  - **L150–151:** Position box visibility uses `anchorTimes[0]` as "primary entry time" but assumes first array element is semantically meaningful; array ordering may not guarantee entry point semantics across all drawing formats.
  - **L255–259:** Ephemeral deletion logic removes entries where `createdAtCursorSec <= safeCursor && !seenEphemeralIds.has(id)` but does not handle the case where a drawing was created at a cursor position AFTER the current cursor (future creation), potentially causing unexpected behavior during backward scrubbing.
- **Recommended Changes & Improvements:**
  - Add explicit millisecond detection using range validation (e.g., `raw >= 1e12 && raw < 1e15`) to avoid false positives for extreme timestamps.
  - Document or validate the assumption that `anchorTimes[0]` represents the primary entry point for position boxes; consider adding a `isEntryPoint` flag to point structures if needed.
  - Add defensive check in `syncFromReplayChartDrawings` for future-created ephemeral drawings (`createdAtCursorSec > safeCursor`) to handle backward scrubbing gracefully.

---

## `src/features/bar-replay/flags.ts` (Lines 1–152 of 152)
- **Purpose:** Feature flags module for Bar Replay (Phase 1) and Simulated Paper Trading (Phase 2), providing multi-source flag resolution (global runtime config, environment variables, test overrides) with zero runtime overhead when disabled.
- **Why We Use It:** Enables gradual rollout and testing of replay features across environments (development, staging, production) while supporting test-driven flag manipulation via `testFlagOverrides` for deterministic unit testing without mutating `process.env`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** JSDoc header documenting three feature flags (`ENABLE_BAR_REPLAY`, `ENABLE_REPLAY_TRADING`, `REPLAY_ALLOW_TRADING_WHILE_PAUSED`) with defaults and dependency relationship (`ENABLE_REPLAY_TRADING` requires `ENABLE_BAR_REPLAY`).
  - **L12:** `REPLAY_ALLOW_TRADING_WHILE_PAUSED_DEFAULT` constant set to `true`, allowing bar-by-bar backtesting while paused or playing.
  - **L14–18:** `BarReplayFlagOverrides` interface defines optional overrides for `barReplay`, `replayTrading`, `allowTradingWhilePaused` for test mode.
  - **L20:** Module-level `testFlagOverrides` variable initialized to `null`, used to override production flags during testing.
  - **L22–35:** `parseBooleanFlag(value)` function parses boolean from multiple types: `boolean` returns directly; `number` returns truthy for non-zero finite values; `string` normalizes to lowercase and accepts `'true'`/`'1'`/`'yes'`/`'on'` as true, `'false'`/`'0'`/`'no'`/`'off'` as false; returns `undefined` for unparseable values.
  - **L37–57:** `readGlobalRuntimeConfigValue(keys)` reads from multiple global config containers (`__RTX5_RUNTIME_CONFIG__`, `__RTX_RUNTIME_CONFIG__`, `RUNTIME_CONFIG`, `__RUNTIME_CONFIG__`) with prototype-safe property access via `Object.prototype.hasOwnProperty.call()`.
  - **L59–68:** `readEnvFlag(envKeys)` reads from `process.env` with safe existence checks for both `process` and `process.env`.
  - **L70–82:** `resolveBooleanFlag(runtimeKeys, envKeys, defaultValue)` implements three-tier resolution priority: global runtime config → environment variable → default value, returning first parsed boolean found.
  - **L84–88:** `ENABLE_BAR_REPLAY` constant resolves via runtime keys `['ENABLE_BAR_REPLAY', 'EXPO_PUBLIC_ENABLE_BAR_REPLAY', 'enableBarReplay']` and env keys `['EXPO_PUBLIC_ENABLE_BAR_REPLAY', 'ENABLE_BAR_REPLAY']`, defaulting to `true`.
  - **L90–96:** `ENABLE_REPLAY_TRADING` constant requires `ENABLE_BAR_REPLAY` to be true (L91) AND resolves its own flags, implementing hierarchical feature dependency.
  - **L98–106:** `REPLAY_ALLOW_TRADING_WHILE_PAUSED` constant resolves via three runtime keys and two env keys, defaulting to `REPLAY_ALLOW_TRADING_WHILE_PAUSED_DEFAULT`.
  - **L108–117:** `isBarReplayEnabled()` function checks `testFlagOverrides?.barReplay` first (L109–111), otherwise re-resolves flags at call time (L112–116), allowing dynamic runtime flag changes during tests.
  - **L119–129:** `isReplayTradingEnabled()` returns `false` if `isBarReplayEnabled()` is false (L120), checks test override (L121–123), otherwise resolves flags, enforcing hierarchical dependency.
  - **L131–144:** `isReplayTradingAllowedWhilePaused()` checks test override for `allowTradingWhilePaused` (L132–134), otherwise resolves flags with same key arrays as the constant.
  - **L146–151:** `__setBarReplayFlagOverridesForTests()` JSDoc-marked internal test helper sets `testFlagOverrides` for deterministic flag manipulation without `process.env` mutation.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (client-side feature flag resolution only).
- **Strengths:**
  - Multi-source flag resolution (L70–82) supports global runtime config, environment variables, and test overrides for flexible deployment scenarios.
  - `parseBooleanFlag` (L22–35) accepts multiple string representations (`'true'`, `'1'`, `'yes'`, `'on'`) for cross-platform compatibility.
  - Hierarchical dependency enforcement (L90–96, L119–129) where `ENABLE_REPLAY_TRADING` requires `ENABLE_BAR_REPLAY` prevents invalid feature combinations.
  - Test override pattern (L20, L146–151) enables deterministic unit testing without mutating global `process.env`.
  - Prototype-safe property access via `Object.prototype.hasOwnProperty.call()` (L50) prevents prototype pollution attacks.
- **Issues, Bugs & Risks:**
  - **L84–106 vs L108–144:** Constants (`ENABLE_BAR_REPLAY`, etc.) are evaluated once at module load, while functions (`isBarReplayEnabled()`, etc.) re-resolve at call time, creating potential inconsistency if runtime config changes dynamically after module initialization.
  - **L24:** `parseBooleanFlag` for numeric values returns `undefined` for `NaN` and `Infinity` but treats `0` as `false` via `value !== 0`; this may be confusing if `0` is intended as a valid "off" state vs `undefined` as "not set".
  - **L37–57:** `readGlobalRuntimeConfigValue` iterates multiple global containers but returns first match, making precedence implicit and dependent on array order rather than explicit configuration.
- **Recommended Changes & Improvements:**
  - Document or add comments explaining the intentional dual pattern (constants for static imports vs functions for dynamic testing) and when to use each.
  - Consider adding explicit documentation for `parseBooleanFlag` behavior on edge cases (`NaN`, `Infinity`, `0`).
  - Add JSDoc to `readGlobalRuntimeConfigValue` explaining the container precedence order and rationale for the specific order chosen.

---

## `src/features/bar-replay/haptics.ts` (Lines 1–38 of 38)
- **Purpose:** Provides OTA-safe haptic feedback for Bar Replay controls, gracefully handling missing `ExpoHaptics` native module in older app binaries that receive OTA updates.
- **Why We Use It:** Prevents crashes when Expo OTA updates introduce haptic features to binaries compiled without `ExpoHaptics` linked; the dynamic `resolveOptionalExpoHaptics()` pattern allows new features to be delivered via OTA while maintaining backward compatibility with existing native binaries.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–6:** JSDoc header explaining OTA-safe design using `resolveOptionalExpoHaptics()` to prevent crashes on older Play Store/App Store binaries without `ExpoHaptics` native module.
  - **L8:** Imports `Platform` from `react-native` for platform detection.
  - **L9–13:** Imports `resolveOptionalExpoHaptics`, `HapticImpactStyle` type, and `PlatformDeviceLike` type from `../../ui/navigation/iosLiquidGlassHaptics` utility module.
  - **L15–25:** `triggerReplayHapticImpact(style)` function: early return if platform is not iOS/Android (L16); wrapped in try-catch for safety (L17); resolves optional haptics module via `resolveOptionalExpoHaptics()` (L18); checks both existence and `typeof haptics.impactAsync === 'function'` before calling (L19); uses `void Promise.resolve().catch(() => undefined)` pattern to silently swallow errors (L20); catch block (L22–24) provides safe no-op comment for binaries without native module.
  - **L27–37:** `triggerReplayHapticSelection()` function: same pattern as impact function but calls `haptics.selectionAsync()` instead (L31–32); identical platform check (L28), try-catch wrapper (L29, L34–36), and optional module resolution (L30).
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (native platform haptic feedback only).
- **Strengths:**
  - Platform guard (L16, L28) prevents haptic calls on web or unsupported platforms.
  - Try-catch wrapper (L17–24, L29–36) provides crash safety for missing native modules.
  - Optional module resolution pattern (L18, L30) via `resolveOptionalExpoHaptics()` enables graceful degradation.
  - Error swallowing via `.catch(() => undefined)` (L20, L32) prevents unhandled promise rejections from crashing the app.
  - Clear inline comments (L23, L35) documenting the no-op fallback behavior for maintainability.
- **Issues, Bugs & Risks:**
  - **L18:** `Platform as unknown as PlatformDeviceLike` type assertion may mask type incompatibilities if `Platform` structure changes; relies on `resolveOptionalExpoHaptics` accepting this type.
  - **L20, L32:** Silent error swallowing via `.catch(() => undefined)` may hide legitimate haptic failures (e.g., hardware malfunction) that could be useful for debugging.
  - **L15–37:** No logging or telemetry on haptic failure, making it difficult to diagnose issues in production if haptics frequently fail silently.
- **Recommended Changes & Improvements:**
  - Consider adding optional debug logging (e.g., `__DEV__` gated `console.warn`) inside catch blocks to aid debugging without impacting production performance.
  - Add a brief comment explaining why error swallowing is preferred over error propagation (OTA safety over debug visibility).
  - Consider adding a simple telemetry hook (e.g., optional `onHapticError` callback parameter) for apps that need haptic failure diagnostics.


---
<!-- chunk:m17-c015 in=8702 out=7055 verified=true -->

## `src/features/bar-replay/historyFetcher.ts` (Lines 1–345 of 345)

- **Purpose:** This module provides a read-only historical candle fetcher for the Bar Replay feature. It retrieves historical OHLCV data from the backend REST API, normalizes timestamps from various units (seconds, milliseconds, microseconds, nanoseconds), handles both array-tuple and object-based candle formats, and produces defensive clones that never mutate live candle caches. It acts as the data ingestion layer for the replay engine.

- **Why We Use It:** The Bar Replay feature needs to load historical candle data to simulate realistic trading sessions. This module abstracts away the complexity of backend response format variations (different broker APIs return different shapes), normalizes inconsistent timestamp units across data providers, and provides dependency-injectable fetchers for testability. The defensive cloning pattern prevents accidental mutation of shared candle caches used by live charting.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Module-level JSDoc comment documenting the purpose, the exact API endpoint format (`GET /api/v2/candles/{symbol}`), and four key guarantees: cookieless-safe headers for React Native, timestamp normalization to integer Unix seconds, dual array/object format support, and defensive clone-only returns.
  - **L15–19:** Imports: `captureActiveBrokerSession` retrieves the active broker's session credentials; `getPublicBrokerContext` provides fallback public broker context; `createAbortError`/`isAbortError` handle abort signal normalization; `repairCandleOhlc` fixes OHLC invariant violations (e.g., high < low); types for the replay candle interface.
  - **L21–22:** Exported constants: `REPLAY_HISTORY_MAX_LIMIT = 5_000` caps the maximum number of candles per request; `REPLAY_HISTORY_DEFAULT_TIMEOUT_MS = 25_000` sets a 25-second timeout for fetch operations.
  - **L24–45:** `normalizeUnixSeconds(raw)` function converts raw timestamp values to integer Unix seconds. Handles `number` type by detecting nanoseconds (≥1e17), microseconds (≥1e14), milliseconds (≥1e12), or already-seconds values. Handles `string` type by attempting numeric parsing first, then falling back to `Date.parse()` for ISO date strings. Returns `null` for invalid/zero/negative values. This handles the heterogeneous timestamp formats returned by different broker APIs.
  - **L47–56:** `toFiniteNumber(value)` helper safely converts unknown values to finite numbers, handling both numeric types and numeric strings, returning `null` for invalid inputs.
  - **L58–71:** `extractRawRows(payload)` extracts the actual candle array from various response envelope shapes: direct arrays, or objects with `candles`, `data`, `bars`, `items`, or `result` properties. Recursively unwraps nested objects if no array found at top level.
  - **L73–77:** JSDoc for `normalizeReplayCandlesPayload` explaining it normalizes both object arrays (`{time, open, high, low, close, volume}`) and tuple arrays (`[time, open, high, low, close, volume?]`).
  - **L78–175:** `normalizeReplayCandlesPayload(payload)` function:
    - **L79–80:** Extracts raw rows and returns empty array if none found.
    - **L82:** Creates a `Map<number, ReplayCandle>` keyed by timestamp to deduplicate candles.
    - **L84–96:** Loop over rows with local variable declarations for all candle fields (timeSec, open, high, low, close, volume, tickVolume, realVolume, closed).
    - **L98–106:** Array-tuple format handling: extracts time, open, high, low, close from indices 0-4, volume from index 5. Requires minimum 5 elements.
    - **L107–139:** Object format handling: supports multiple field name aliases (e.g., `time`/`t`/`timestamp`/`openTime`/`open_time`/`ts` for time field). Volume resolution priority: tickVolume > volume > realVolume, with fallback to any available value. Extracts `closed`/`isComplete` boolean flags.
    - **L140–142:** Skips rows that are neither arrays nor objects.
    - **L144–156:** Validation gate: skips candles with null OHLC values or non-positive prices (open, high, low, close must be > 0).
    - **L158–171:** Stores validated candle in map, passing through `repairCandleOhlc()` to fix invariant violations (e.g., high < low). Uses spread operators to conditionally include optional fields.
    - **L174:** Returns deduplicated, sorted array from map values, sorted by time ascending.
  - **L177–194:** `cloneReplayCandles(candles)` creates defensive deep clones of candle arrays using spread syntax, ensuring optional fields (tickVolume, realVolume, closed) are only included when defined.
  - **L196–200:** `ReplayEndpointContext` interface defines the endpoint resolution result: `baseUrl`, `brokerId`, and optional `accessToken`.
  - **L202–222:** `resolveReplayEndpointContext()` function resolves the endpoint context with fallback priority: first tries active broker session (authenticated), then public broker context (unauthenticated), returns `null` if neither available.
  - **L224–257:** `buildReplayCandlesUrl(baseUrl, options)` constructs the full URL:
    - **L228–229:** Appends `/api/v2` if not already present in base URL.
    - **L230:** URL-encodes the symbol parameter.
    - **L232–233:** Builds query parameter array starting with timeframe.
    - **L235–247:** Conditionally adds `from` and `to` parameters if defined and finite, normalizing timestamps to Unix seconds.
    - **L249–254:** Clamps limit to range [1, REPLAY_HISTORY_MAX_LIMIT] with default of 500.
    - **L256:** Returns full URL with query parameters joined by `&`.
  - **L259–263:** `DefaultReplayFetcherDeps` interface allows dependency injection for testing: custom context resolver, fetch implementation, and timeout value.
  - **L265–344:** `createDefaultReplayHistoryFetcher(deps?)` factory function:
    - **L268–270:** Resolves dependencies with defaults: `resolveReplayEndpointContext`, global `fetch`, and 25s timeout.
    - **L273–276:** Early abort check: throws abort error if signal already aborted before starting.
    - **L278–281:** Resolves endpoint context, throws if no active broker endpoint available.
    - **L283–293:** Builds request headers: `Accept: application/json`, `Cache-Control: no-store`, conditional `X-Broker-ID`, and conditional `Authorization: Bearer <token>`.
    - **L295–308:** Creates abort controller, sets up parent signal forwarding (L298-303), and timeout timer (L305-308).
    - **L310–317:** Fetches with GET method, no-store cache, credentials omitted, and abort signal.
    - **L319–324:** Checks response.ok, parses JSON payload, normalizes candles.
    - **L325–335:** Error handling cascade: parent abort → abort error; timeout → timeout error; other abort → normalized abort error; otherwise re-throw.
    - **L336–340:** Finally block clears timeout and removes parent abort listener.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `GET ${baseUrl}/api/v2/candles/{symbol}`
  - **Query Parameters:** `timeframe` (M1|D1), `from` (unix seconds), `to` (unix seconds), `limit` (1-5000, default 500)
  - **Headers:** `Accept: application/json`, `Cache-Control: no-store`, `X-Broker-ID: <brokerId>` (conditional), `Authorization: Bearer <token>` (conditional)
  - **Timeout:** 25,000ms default
  - **Response Format:** Flexible - accepts arrays, or objects with `candles`/`data`/`bars`/`items`/`result` properties
  - **Candle Format:** Tuple `[time, open, high, low, close, volume?]` or object `{time|t|timestamp|openTime|open_time|ts, open|o, high|h, low|l, close|c, volume|v, tickVolume|tick_volume, realVolume|real_volume, closed|isComplete}`

- **Strengths:**
  - L24-45: Robust timestamp normalization handles nanoseconds through seconds and ISO strings, critical for multi-broker compatibility.
  - L58-71: Flexible response envelope extraction supports multiple broker API response shapes.
  - L82: Map-based deduplication prevents duplicate candles when APIs return overlapping data.
  - L160: Integration with `repairCandleOhlc` ensures OHLC invariants (high ≥ max(open,close), low ≤ min(open,close)).
  - L259-263: Dependency injection pattern enables comprehensive unit testing without mocking global fetch.
  - L298-308: Proper abort signal forwarding and timeout handling with cleanup in finally block.
  - L325-335: Layered error handling distinguishes parent abort, timeout, and other errors for proper error classification.

- **Issues, Bugs & Risks:**
  - L131: Volume fallback `volume = v ?? tv ?? rv ?? 0` uses `??` which doesn't handle `0` correctly—if `v` is `0`, it falls through to `tv`. Should use explicit checks or `||` with 0 default.
  - L150-153: Validation rejects candles with `open <= 0` but crypto/forex markets can have zero-price candles during market open or pre-market sessions.
  - L230: `options.symbol.trim()` could fail if symbol is undefined/null; no null check before trim.
  - L252: Limit defaults to 500 but `REPLAY_HISTORY_MAX_LIMIT` is 5000—potential mismatch if caller expects max.
  - L302: Abort listener uses `{ once: true }` but L339 also removes it—double removal is harmless but redundant.

- **Recommended Changes & Improvements:**
  - L131: Change to `volume = v !== null && v > 0 ? v : (tv !== null && tv > 0 ? tv : (rv !== null && rv > 0 ? rv : 0))` for explicit priority.
  - L150-153: Add configurable minimum price threshold or make price validation optional for certain asset classes.
  - L230: Add null check: `options.symbol?.trim()` with fallback error message.
  - Add integration tests for edge cases: empty responses, malformed tuples, negative prices, extreme timestamps.

---

## `src/features/bar-replay/index.ts` (Lines 1–25 of 25)

- **Purpose:** Public barrel file (module index) for the Bar Replay feature, re-exporting all public APIs from the feature's internal modules. This establishes the feature's public API surface for consumers outside the module.

- **Why We Use It:** Barrel files provide a clean public API boundary, hide internal implementation details, and simplify imports for consuming code. This is the entry point for the entire Bar Replay feature, allowing other parts of the application to import from a single path (`src/features/bar-replay`) rather than individual files.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–3:** Module-level JSDoc identifying this as the "Public barrel for RTX5 Mobile Bar Replay" covering Phase 1 and Phase 2 functionality.
  - **L5:** Re-exports `./abortError` — abort error creation and detection utilities.
  - **L6:** Re-exports `./aggregation` — candle aggregation and OHLC repair logic.
  - **L7:** Re-exports `./chartAdapter` — adapter for integrating replay candles with chart rendering.
  - **L8:** Re-exports `./chunkBuffer` — buffering logic for chunked candle delivery.
  - **L9:** Re-exports `./dockLayout` — layout system for dockable replay panels.
  - **L10:** Re-exports `./drawingVisibility` — visibility toggling for chart drawings during replay.
  - **L11:** Re-exports `./flags` — feature flags for replay functionality.
  - **L12:** Re-exports `./haptics` — haptic feedback integration for replay events.
  - **L13:** Re-exports `./historyFetcher` — historical candle fetcher (analyzed above).
  - **L14:** Re-exports `./indicatorSyncScheduler` — indicator synchronization scheduler (analyzed above).
  - **L15:** Re-exports `./liveOrderGuard` — live trading kill-switch during replay (analyzed above).
  - **L16:** Re-exports `./replayController` — main replay controller orchestration.
  - **L17:** Re-exports `./replayTheme` — visual theming for replay mode.
  - **L18:** Re-exports `./sessionStorage` — replay session persistence.
  - **L19:** Re-exports `./simulatedBroker` — simulated broker for paper trading.
  - **L20:** Re-exports `./symbolSnapshotResolver` — symbol data resolution for replay context.
  - **L21:** Re-exports `./timeframeBoundary` — timeframe boundary calculations.
  - **L22:** Re-exports `./types` — TypeScript type definitions.
  - **L23:** Re-exports `./useChartScreenReplayBridge` — React hook bridging chart screen to replay.
  - **L24:** Re-exports `./useReplayStore` — Zustand store for replay state management.
  - **L25:** Empty line (file terminator).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice — this is a barrel file with only re-exports.

- **Strengths:**
  - L5-24: Comprehensive API surface covering all replay subsystems (history, indicators, simulated broker, UI bridge, store).
  - Organized exports suggest well-structured internal module decomposition.
  - Single import path reduces coupling for external consumers.

- **Issues, Bugs & Risks:**
  - L5-24: Using `export *` from all modules could cause naming collisions if multiple modules export symbols with the same name. No explicit named exports to prevent this.
  - No `export type` statements for type-only exports, which could cause issues with `isolatedModules` or bundler optimizations.

- **Recommended Changes & Improvements:**
  - Replace `export *` with explicit named exports to prevent naming collisions and make the public API contract explicit.
  - Add `export type { ... }` for type-only exports to improve tree-shaking and prevent runtime imports of types.
  - Consider adding a secondary barrel for internal-only exports if consumers should not depend on all modules.

---

## `src/features/bar-replay/indicatorSyncScheduler.ts` (Lines 1–166 of 166)

- **Purpose:** This module implements `ReplayIndicatorSyncScheduler`, a performance-optimized scheduler that keeps technical indicator computations in sync with the replay engine's candle progression. It minimizes redundant computation through O(1) incremental updates and adaptive throttling based on playback speed.

- **Why We Use It:** Technical indicators (SMA, EMA, RSI, MACD, etc.) are computationally expensive and must be re-calculated whenever new candles appear during replay. Without this scheduler, each tick would trigger full indicator recalculation. This module provides: (1) incremental updates for single candle changes, (2) throttled dispatch during fast playback, (3) zero work when no indicators are active, and (4) synchronous flush for discrete events (pause, step, jump).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** JSDoc explaining the scheduler's performance characteristics: O(1) incremental updates, zero work when no indicators active, synchronous dispatch for slow/paused states, throttled dispatch at 120ms for fast playback, and synchronous flush on discrete events.
  - **L12:** Imports types `ReplayCandle` and `ReplaySpeed` for type safety.
  - **L14:** Exported constant `REPLAY_INDICATOR_THROTTLE_MS = 120` — default throttle interval of 120ms between indicator updates.
  - **L16–21:** `ReplayIndicatorSyncSchedulerOptions` interface defines: `hasActiveIndicators()` callback to check if indicators exist, `onSyncOhlc()` callback for dispatching updates, optional `throttleMs`, and optional `nowMsProvider` for testability.
  - **L23–34:** Class `ReplayIndicatorSyncScheduler` with private fields:
    - **L24–27:** Stored references to options: `hasActiveIndicators`, `onSyncOhlc`, `throttleMs`, `nowMsProvider`.
    - **L29:** `ohlcMirror: ReplayCandle[]` — the mirrored candle array that indicators observe.
    - **L30:** `dirty: boolean` — flag indicating pending updates.
    - **L31:** `lastFlushAtMs: number` — timestamp of last flush for throttling.
    - **L32:** `timerHandle` — setTimeout handle for throttled dispatch.
    - **L33:** `rafHandle` — requestAnimationFrame handle for frame-synced dispatch.
    - **L34:** `disposed: boolean` — lifecycle flag preventing post-dispose operations.
  - **L36–41:** Constructor initializes all fields, clamping `throttleMs` to minimum 16ms (one frame at 60fps), defaulting to `REPLAY_INDICATOR_THROTTLE_MS`, and providing `Date.now` fallback for `nowMsProvider`.
  - **L43–45:** `getMirroredLength()` returns current mirror length for diagnostics/testing.
  - **L47–62:** `replaceAll(candles, options)` method for full mirror replacement (initial load, step back, timeframe switch):
    - **L51:** Early return if disposed.
    - **L52–57:** If no active indicators, clear mirror, mark clean, cancel pending work.
    - **L59:** Shallow-copies input array as the new mirror (`candles.slice()`).
    - **L60:** Marks state as dirty.
    - **L61:** Schedules or immediately flushes based on playback state.
  - **L64–90:** `applyIncremental(latestCandle, options)` method for O(1) single-candle updates:
    - **L71:** Early return if disposed or null candle.
    - **L72–76:** If no active indicators, clear dirty state and cancel pending work.
    - **L78–86:** Incremental update logic:
      - **L78:** Gets last index in mirror.
      - **L79–80:** If latest candle replaces existing timestamp, overwrite that entry.
      - **L81–86:** If new timestamp is later, close previous unclosed candle (L82-84) and push new candle (L85).
    - **L88:** Marks state as dirty.
    - **L89:** Schedules or immediately flushes.
  - **L92–113:** `scheduleOrFlush(isPlaying, speed)` private method for adaptive throttling:
    - **L93–96:** If paused or speed < 5, flush synchronously immediately.
    - **L98–99:** Gets current time and calculates elapsed since last flush.
    - **L100–104:** If elapsed >= throttleMs, schedule via requestAnimationFrame.
    - **L106–112:** Otherwise, if no pending timer/raf, set timeout for remaining throttle duration, then schedule RAF.
  - **L115–125:** `scheduleRafFlush()` private method for frame-synced dispatch:
    - **L116:** Early return if disposed, not dirty, or RAF already pending.
    - **L117–124:** If `requestAnimationFrame` available, use it; otherwise flush synchronously (fallback for non-browser environments).
  - **L127–140:** `flush()` method for immediate synchronous dispatch:
    - **L131:** Cancels any pending timer/RAF.
    - **L132:** Early return if disposed or not dirty.
    - **L133–136:** If no active indicators, clear dirty and return.
    - **L137:** Clears dirty flag.
    - **L138:** Records flush timestamp for throttling.
    - **L139:** Dispatches `onSyncOhlc` callback with mirror.
  - **L142–157:** `cancelPending()` method for cleanup:
    - **L143–146:** Clears and nullifies timer handle.
    - **L147–156:** Clears and nullifies RAF handle with try-catch for already-fired frames.
  - **L159–165:** `dispose()` method for lifecycle cleanup:
    - **L160:** Sets disposed flag.
    - **L161:** Cancels pending work.
    - **L162–163:** Clears mirror and dirty state.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice — this is a client-side performance scheduler with no network interaction.

- **Strengths:**
  - L50-62: `replaceAll` uses `.slice()` for defensive copying, preventing external mutation of the mirror.
  - L78-86: Incremental update logic correctly handles both replacement (same timestamp) and append (later timestamp) cases.
  - L93-96: Synchronous flush for slow/paused playback ensures immediate visual feedback.
  - L106-112: Throttled dispatch with RAF prevents frame drops during fast playback.
  - L117-124: Fallback to synchronous flush when `requestAnimationFrame` unavailable (Node.js/SSR environments).
  - L148-154: Try-catch around `cancelAnimationFrame` handles already-fired frame handles gracefully.
  - L159-164: Proper dispose pattern prevents memory leaks and post-dispose callbacks.

- **Issues, Bugs & Risks:**
  - L59: `replaceAll` uses `candles.slice()` (shallow copy) but if `ReplayCandle` objects are mutable, nested mutations could still affect the mirror.
  - L82-84: Setting `closed: true` on previous candle assumes the field exists; spread operator handles this but adds allocation overhead.
  - L116: `rafHandle !== null` check may miss edge case where RAF was just set but not yet fired.
  - No guard against recursive flush calls if `onSyncOhlc` synchronously triggers more updates.

- **Recommended Changes & Improvements:**
  - L59: Document that `candles` must be frozen/immutable or create deep copies.
  - Add reentrancy guard: `private flushing = false` with check at L130 to prevent recursive flush.
  - Consider adding telemetry hooks for throttle statistics (flush count, dropped updates) for performance monitoring.
  - Add JSDoc examples showing typical usage patterns with `replaceAll` vs `applyIncremental`.

---

## `src/features/bar-replay/liveOrderGuard.ts` (Lines 1–79 of 79)

- **Purpose:** This module implements the "Tier-1 Live-Order Kill-Switch" — a critical safety mechanism that prevents real trading operations (orders, position closes, account operations) from executing while Bar Replay mode is active. It maintains a synchronous, O(1) guard state that blocks live trading during any active replay session.

- **Why We Use It:** This is a non-negotiable safety feature. During replay/paper-trading, users should never accidentally place real orders. The guard is "wired synchronously into EVERY real-order egress point" (L9-14): REST order APIs, binary TCP order lanes, trading session guards, and order/position facades. The global module-level state ensures no code path can bypass the check.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** JSDoc explaining the module's purpose: synchronous O(1) guard with boolean `liveTradingBlocked`, engaged immediately in `openReplay(panelId)` and disengaged on `exitReplay()`. Lists all wired egress points: REST `/orders`, `/positions`, `/accounts/.../close-all`; Binary TCP fast-order lane; trading session guard; order/position API facades; UI live order controls.
  - **L17:** Exported constant `REPLAY_LIVE_ORDER_BLOCKED_CODE = 'REPLAY_MODE_LIVE_ORDER_BLOCKED'` — error code for identifying replay-blocked errors.
  - **L18:** Exported constant `REPLAY_TRADING_DISABLED_TOOLTIP = 'Trading is disabled during replay'` — user-facing tooltip text.
  - **L20–32:** `ReplayLiveOrderBlockedError` custom error class:
    - **L21:** `code` readonly property set to `REPLAY_LIVE_ORDER_BLOCKED_CODE`.
    - **L22:** `status` readonly property set to `403` (HTTP Forbidden equivalent).
    - **L23:** `retryable` readonly property set to `false`.
    - **L24:** `channel` property indicates which egress point triggered the block.
    - **L26–31:** Constructor with default `channel = 'unknown'`, sets name, channel, and uses `Object.setPrototypeOf` for proper prototype chain (required for extending built-ins in ES5 transpilation).
  - **L34–40:** `isReplayLiveOrderBlockedError(error)` type guard:
    - **L37:** Returns true if error is instance of `ReplayLiveOrderBlockedError`.
    - **L38:** Returns false for null/non-object errors.
    - **L39:** Returns true if error has matching `code` property — handles errors from serialized/deserialized contexts.
  - **L42:** Module-level `activeReplayPanels: Set<string>` tracks all active replay panels by ID.
  - **L43:** Module-level `liveTradingBlocked: boolean` — the O(1) kill-switch boolean.
  - **L45–49:** `registerReplayLiveTradingBlock(panelId)`:
    - **L46:** Normalizes panel ID (empty/null becomes 'default').
    - **L47:** Adds to active panels set.
    - **L48:** Sets `liveTradingBlocked = true`.
  - **L51–55:** `unregisterReplayLiveTradingBlock(panelId)`:
    - **L52:** Normalizes panel ID.
    - **L53:** Deletes from active panels set.
    - **L54:** Recomputes `liveTradingBlocked` as true only if any panels remain.
  - **L57–60:** `clearAllReplayLiveTradingBlocks()` — emergency reset:
    - **L58:** Clears all panels from set.
    - **L59:** Sets `liveTradingBlocked = false`.
  - **L62–64:** `isLiveTradingBlockedByReplay()` — O(1) check of current blocked state.
  - **L66–68:** `getActiveReplayGuardPanels()` — returns array of active panel IDs for diagnostics.
  - **L70–78:** `assertLiveOrdersAllowed(channel)` — the kill-switch assertion:
    - **L75–77:** If `liveTradingBlocked` is true, throws `ReplayLiveOrderBlockedError` with the channel.
    - This is the gate function called by all live order egress points.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Wired Into:** REST endpoints `/orders`, `/positions`, `/accounts/.../close-all` (via `brokerApi.ts`)
  - **Wired Into:** Binary TCP fast-order lane (via `binaryTcpOrderClient.ts`)
  - **Wired Into:** Trading session guard (via `tradingAccess.ts`)
  - **Error Response:** `ReplayLiveOrderBlockedError` with `code: 'REPLAY_MODE_LIVE_ORDER_BLOCKED'`, `status: 403`, `retryable: false`
  - **Tooltip:** `'Trading is disabled during replay'` for UI display

- **Strengths:**
  - L17-18: Exported constants for error code and tooltip enable consistent error handling and UI messaging.
  - L20-32: Custom error class with `code`, `status`, `retryable` properties enables machine-readable error handling.
  - L34-40: Type guard handles both class instances and duck-typed errors (serialized contexts).
  - L42-43: Module-level global state ensures all code paths see the same guard state.
  - L45-55: Set-based panel tracking allows multiple concurrent replay panels without conflicts.
  - L57-60: `clearAllReplayLiveTradingBlocks()` provides emergency reset for logout/account switch.
  - L74-78: Simple synchronous check with immediate throw — no async overhead, no race conditions.

- **Issues, Bugs & Risks:**
  - L42-43: Module-level mutable state could cause issues with code splitting or SSR where module state may not be properly isolated per request/context.
  - L46, L52: Normalization with `String(panelId || 'default').trim()` handles null/undefined but may mask bugs where panel IDs aren't properly passed.
  - No logging/telemetry when blocks are triggered — difficult to debug unexpected blocks in production.
  - No stack trace capture for debugging which code path triggered the block.

- **Recommended Changes & Improvements:**
  - Add optional logging callback to `registerReplayLiveTradingBlock`/`unregisterReplayLiveTradingBlock` for debugging.
  - Capture and log stack trace in `assertLiveOrdersAllowed` when throwing, to identify unexpected block triggers.
  - Consider adding a `reason` parameter to `ReplayLiveOrderBlockedError` for more descriptive error messages.
  - Add unit tests for edge cases: rapid register/unregister sequences, concurrent panels, clearAll during active checks.


---
<!-- chunk:m17-c016 in=9291 out=4018 verified=true -->

## `src/features/bar-replay/replayController.ts` (Lines 1–650 of 1107)

- **Purpose:** This file implements `ReplayController`, a pure state-machine playback controller for the Bar Replay feature in the RTX5 mobile trading terminal. It manages 8 states (`idle | selecting | ready | playing | paused | buffering | ended | error`), supports 9 playback speeds, drift-compensated timers, high-speed prefetch, and multiple start modes (bar, date, first-available, random). It coordinates between a `ReplayChunkBuffer` for data fetching and external callbacks for state/data/notice emission.

- **Why We Use It:** This controller is the central orchestration layer for the Bar Replay feature, which allows traders to replay historical candle data for backtesting and practice trading. It abstracts away the complexity of timer management, drift compensation, buffer management, incremental candle rendering, and step-by-step data delivery. It is consumed by the UI layer to drive playback controls and the simulated broker integration. The state-machine pattern ensures deterministic behavior and prevents race conditions in mobile environments where event-loop stalls from backgrounding are common.

---

- **L1–13:** File-level JSDoc block describing the controller's parity guarantees: 8 states, 9 speeds (0.1–30x), drift-compensated timer to prevent burst catch-up after backgrounding, high-speed prefetch logic (when speed ≥ 5), 4 start modes (bar, date, first-available, random), step forward/back behavior, mid-replay timeframe switch rules, and buffering auto-resume behavior. These comments serve as a contract specification for the implementation.

- **L15:** Imports `isAbortError` from `./abortError` to detect and handle abort errors gracefully without treating them as actual failures.

- **L16–22:** Imports aggregation utilities: `aggregateBaseBarsUpToCursor` (not used in this slice but likely used later), `applyIncrementalBaseBarsInPlace` for merging base bars into rendered candles incrementally, `getReplayBaseTimeframe` to determine the base timeframe for a given display timeframe, `getSupportedUpdateIntervals` for valid interval enumeration, and `resolveUpdateIntervalSeconds` to convert interval names to seconds.

- **L23–27:** Imports chunk buffer infrastructure: `REPLAY_DEFAULT_WARMUP_BARS` constant, `REPLAY_PREFETCH_THRESHOLD_BARS` constant, and `ReplayChunkBuffer` class for managing forward data prefetching and streaming.

- **L28–39:** Imports types and constants: `REPLAY_SPEED_OPTIONS` array, type aliases for `ReplayBaseTimeframe`, `ReplayCandle`, `ReplayDataOutput`, `ReplayHistoryFetcher`, `ReplayNotice`, `ReplaySpeed`, `ReplayStatus`, `ReplayTimeframe`, and `ReplayUpdateInterval`. These define the type contracts for the controller.

- **L41–44:** Exported notice message constants: `REPLAY_NOTICE_EARLY_DATE_CLAMPED` for when requested start time is earlier than available data, `REPLAY_NOTICE_END_OF_REPLAY` for end-of-data notification, and `REPLAY_NOTICE_DATA_POINT_UNAVAILABLE` for cross-base timeframe miss warnings.

- **L46–49:** Constants for random bar selection: `RANDOM_BAR_MIN_WARMUP_BARS = 60` (minimum bars before cut point), `RANDOM_BAR_MIN_LOOKAHEAD_BARS = 30` (minimum bars after cut point), `RANDOM_BAR_TAIL_LIMIT = 500` (cap on random selection range), and `RANDOM_BAR_SNAP_LIMIT = 10` (proximity limit for snapping to real bars).

- **L51:** Type alias `ReplayControllerNotice` omits the `id` field from `ReplayNotice`, indicating the controller generates notices without tracking IDs internally.

- **L53–63:** `ReplayControllerState` interface defines the observable state: `status` (8-state machine), `symbol`, `timeframe`, `cursorSec` (current position or null), `speed`, `updateInterval`, `autoSelectInterval` flag, `availableIntervals` array, and `canStepBack` boolean for UI enable/disable logic.

- **L65–71:** `ReplayControllerCallbacks` interface defines optional callbacks: `onStateChange` for state transitions, `onData` for incremental data delivery, `onStepBaseBars` for simulated broker evaluation on forward steps only (never on stepBack), and `onNotice` for user-facing notifications.

- **L73–86:** `ReplayControllerOptions` interface defines constructor parameters: `symbol`, `timeframe`, `fetcher` (ReplayHistoryFetcher), optional `callbacks`, `boundaryOffsetSeconds`, `seedBarsProvider` for pre-seeded candle data, `nowMsProvider`/`nowSecProvider`/`randomProvider` for testability injection, `retryDelaysMs` for retry configuration, `maxCachedBars` for buffer limits, and `prefetchThresholdBars` for prefetch tuning.

- **L88–102:** Class `ReplayController` with private readonly fields mirroring options: `symbol`, `fetcher`, `callbacks`, `boundaryOffsetSeconds`, `seedBarsProvider`, `nowMsProvider`, `nowSecProvider`, `randomProvider`, `retryDelaysMs`, `maxCachedBars`, and `prefetchThresholdBars`. These are immutable after construction.

- **L104–119:** Private mutable state fields: `status` initialized to `'selecting'`, `timeframe`, `cursorSec` (null initially), `speed` (default 1), `updateInterval` (default 'auto'), `autoSelectInterval` (default true), `availableIntervals` array, `buffer` (null initially), `renderedCandles` (empty array), `timerHandle` (null), `nextTickDueMs` (null for drift compensation), `resumeAfterBuffering` (false), `sessionEpoch` (0, incremented to invalidate stale async operations), `lastRandomCursorSec` (null for random mode repeat avoidance), and `disposed` (false lifecycle flag).

- **L121–137:** Constructor initializes all options to instance fields with fallback defaults: `callbacks` defaults to `{}`, `boundaryOffsetSeconds` to `0`, time providers default to `Date.now()` and `Math.floor(nowMs / 1000)`, `randomProvider` defaults to `Math.random`. Calls `getSupportedUpdateIntervals` to populate `availableIntervals` and `reconcileUpdateIntervalForTimeframe()` to validate interval selection.

- **L139–154:** `getState()` method returns a snapshot of current state. Computes `canStepBack` by checking if the buffer's earliest time is less than the current cursor. Returns defensive copies via `.slice()` for `availableIntervals` to prevent mutation.

- **L156–158:** `getRenderedCandles()` returns a defensive copy of `renderedCandles` array.

- **L160–168:** `dispose()` method sets `disposed = true`, increments `sessionEpoch` to invalidate pending async operations, stops timers, clears `resumeAfterBuffering`, disposes and nulls the buffer, and clears `renderedCandles`. This is the cleanup lifecycle method.

- **L170–176:** `enterSelectionMode()` resets to selection state: stops timer, clears resume flag, sets status to `'selecting'`, and emits state. Returns early if disposed.

- **L178–181:** `emitState()` private method guards against disposed state and calls `onStateChange` callback with current state.

- **L183–186:** `emitNotice()` private method guards against disposed state and calls `onNotice` callback.

- **L188–191:** `emitData()` private method guards against disposed state and calls `onData` callback with output data.

- **L193–203:** `createBuffer()` private factory method instantiates a new `ReplayChunkBuffer` with symbol, base timeframe, fetcher, time providers, and optional retry/cache/prefetch configuration.

- **L205–220:** `reconcileUpdateIntervalForTimeframe()` validates and reconciles the update interval: for weekly/monthly timeframes (`W1`, `MN`), forces `D1` interval and disables auto-select; otherwise, if auto-select is enabled, uses `'auto'` mode; if the current interval is no longer valid for the timeframe, resets to auto mode.

- **L222–225:** `getEffectiveStepSeconds()` resolves the effective step interval in seconds, handling auto-select mode by delegating to `resolveUpdateIntervalSeconds`.

- **L227–238:** `getRequiredPrefetchBarsAhead()` calculates how many bars to prefetch: computes base step in seconds, then base bars per step. For high speeds (≥5x), returns `max(prefetchThresholdBars, ceil(speed * 4 * baseBarsPerStep))`; otherwise returns `prefetchThresholdBars`.

- **L240–246:** `stopTimer()` clears the timer handle and nullifies `nextTickDueMs` for drift compensation reset.

- **L248–260:** `scheduleInitialTimerTick()` schedules the first timer tick: calculates step duration, computes initial delay (clamped to 16ms for fast switches, otherwise full step), stores `nextTickDueMs`, and sets timeout callback that clears handle and calls `onPlaybackTimerTick`.

- **L262–281:** `scheduleDriftCompensatedNextTick()` implements drift compensation: calculates next due time based on steps executed, detects drift (>600ms or 4×stepMs behind), resets to `now + stepMs` on drift to prevent burst catch-up. Comment explains mobile UX rationale: maintains ≥16ms frame gap at speed ≥10 to keep touch gestures responsive.

- **L283–286:** `onPlaybackTimerTick()` async method: early returns if disposed, not playing, no buffer, or null cursor. This is the main playback tick handler.

- **L288–295:** Calculates step seconds, step milliseconds, current time. Clamps stale due timestamps (post-backgrounding) by checking if `now - nextTickDueMs` exceeds drift threshold.

- **L297–304:** Computes `stepsDue` for catch-up: for high speeds (≥5x), calculates max steps per wakeup (2–8 based on speed), then computes how many steps are behind using floor division of time delta by step duration.

- **L306–310:** Initializes variables for batch step processing: `allStepBaseBars` array for callback, `changedByTime` map for deduplication, `executedSteps` counter, `reachedDataEnd` flag, and `nextCursor` starting from current cursor.

- **L312–345:** Main step execution loop: fetches next slice from buffer, breaks if no bars or data end reached, applies incremental aggregation via `applyIncrementalBaseBarsInPlace`, collects changed bars by time for deduplication, breaks on data end.

- **L347–373:** Post-loop handling: if steps executed, updates cursor, calls `onStepBaseBars` callback, builds changed bars array (sorted by time), computes latest candle, emits data output with incremental flag, emits state, triggers prefetch, transitions to ended if data exhausted, otherwise schedules next drift-compensated tick.

- **L375–380:** If no steps executed but data end reached, transitions to ended. Otherwise, calls `bufferAndApplyStep(true)` to fetch more data.

- **L383–407:** `applyStepSlice()` private method: applies a single step slice to rendered candles, calls `onStepBaseBars` callback (comment notes this is for forward steps only, never stepBack), builds data output with incremental flag, emits data and state.

- **L409–419:** `transitionToEnded()` sets status to `'ended'`, stops timer, clears resume flag, emits state and end-of-replay notice.

- **L421–431:** `bufferAndApplyStep()` async method: guards against disposed/no-buffer/null-cursor, captures epoch for invalidation, stops timer, sets `resumeAfterBuffering` based on parameter, transitions to `'buffering'` status, emits state.

- **L432–447:** Try block: calls `ensureForwardBuffer` to prefetch data, catches errors, returns early if disposed/epoch-mismatch/abort-error, otherwise sets error status, emits state and error notice.

- **L449–452:** Post-buffer checks: returns if disposed, epoch mismatch, or status changed from buffering (user paused/stepped/re-cut/exited).

- **L454–466:** Fetches next slice, checks for empty bars: if data end, transitions to ended; otherwise sets paused status and emits state.

- **L468–481:** If from playback timer and resume flag set: sets status to playing, applies step slice, prefetches forward, transitions to ended or schedules next tick.

- **L483–490:** Otherwise: sets status to paused, applies step slice, prefetches forward, transitions to ended if data exhausted.

- **L492–501:** `startAtTime()` JSDoc: explains fast-path synchronous <2ms seed hydration vs non-blocking cold cut with streaming forward buffer.

- **L502–507:** Guards against disposed/invalid time, increments session epoch, stops timer, clears resume flag.

- **L509–526:** Determines base timeframe, collects combined seeds from previous buffer (if same base TF), seed provider, and extra seed bars argument, with try-catch for seed provider failures.

- **L528–534:** Creates next buffer, attempts fast hydration via `tryHydrateFromSeed` if combined seeds exist.

- **L536–547:** Fast path: disposes old buffer, sets new buffer, sets cursor to actual hydration time, sets status to paused, rebuilds full series, prefetches forward.

- **L549–557:** Cold path: sets buffering status, emits state, calls `loadInitialWindow` with `awaitForwardBuffer: false` for non-blocking load.

- **L559–562:** Post-load checks: returns false if disposed or epoch mismatch, disposes buffer to prevent leaks.

- **L564–576:** Sets new buffer, cursor, paused status, rebuilds full series, emits early-date-clamped notice if `clampedToEarliest` is true.

- **L578–582:** Triggers prefetch forward, returns true on success.

- **L583–597:** Catch block: disposes buffer, returns early if disposed/epoch-mismatch/abort-error, sets error status, emits error notice.

- **L599–606:** `startAtFirstAvailable()` async method: guards against disposed, increments epoch, stops timer, clears resume flag, sets buffering status, emits state.

- **L608–613:** Creates probe buffer, calls `findEarliestAvailableTime` to probe for earliest data point, disposes probe buffer.

- **L615–627:** Post-probe checks: returns if disposed/epoch-mismatch, sets error status and notice if no earliest time found.

- **L629–644:** Calls `startAtTime(earliest)` to start replay, catch block disposes probe buffer and handles errors with status/notice emission.

- **L646–650:** `startAtRandomBar()` async method: guards against disposed, increments epoch, stops timer. (Code continues beyond line 650).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file orchestrates playback logic and does not directly make network calls; network calls are delegated to `ReplayChunkBuffer` and its `ReplayHistoryFetcher`.

- **Strengths:**
  - L104–119: Comprehensive state management with explicit `disposed` flag and `sessionEpoch` for invalidating stale async operations.
  - L262–281: Drift compensation logic prevents burst catch-up after mobile backgrounding, a critical UX consideration.
  - L273–276: Inline comments explain mobile touch responsiveness rationale (16ms frame gap at high speeds).
  - L432–447: Robust error handling with epoch-based invalidation prevents stale error notices from appearing after user actions.
  - L449–452: Post-buffer epoch checks correctly handle user interruptions during async data loading.
  - L139–154, L156–158: Defensive copying of arrays prevents external mutation of internal state.
  - L530–547: Fast-path seed hydration enables <2ms synchronous replay cuts when data is pre-seeded.

- **Issues, Bugs & Risks:**
  - L130: `randomProvider` defaults to `Math.random` which is not cryptographically secure, but acceptable for bar selection randomization.
  - L383–407: `applyStepSlice` doesn't validate `stepBars` length before applying, could result in empty step application if caller passes empty array.
  - L650: File is truncated mid-method (`startAtRandomBar` incomplete), cannot assess random bar selection logic correctness.
  - No explicit timeout handling for `ensureForwardBuffer` or `loadInitialWindow` calls; relies on underlying fetcher implementation.

- **Recommended Changes & Improvements:**
  - Add validation in `applyStepSlice` to skip processing when `stepBars.length === 0`.
  - Consider adding explicit timeout wrappers around async buffer operations with user-configurable timeouts for better UX on slow networks.
  - Add JSDoc to public methods (`startAtTime`, `startAtFirstAvailable`, `startAtRandomBar`) documenting expected behavior and return value semantics.
  - Consider extracting notice constants to a separate constants file for better organization and reuse.


---
<!-- chunk:m17-c017 in=9328 out=8274 verified=true -->

---

## `src/features/bar-replay/replayController.ts` (Lines 651–1107 of 1107)

- **Purpose:** This file slice is the latter portion of the `ReplayController` class — the core state machine that drives the Bar Replay feature in RTX5. It handles random bar selection logic, transport controls (play/pause/step), speed management, timeframe switching with cross-base buffer probing, earlier-history loading, and a full-series rebuild-and-emit mechanism. The file concludes the class definition at line 1107.

- **Why We Use It:** The `ReplayController` is the central orchestration unit for Bar Replay — a feature that lets users scrub through historical candlestick data at configurable speeds, step forward/backward, switch timeframes, and interact with a simulated broker. The transport methods (`play`, `pause`, `togglePlayPause`, `stepForward`, `stepBack`) are called by UI toolbar components; `switchTimeframe` is called by timeframe picker UI; `setSpeed` and `setUpdateInterval` are called by speed/interval selector UI. The random bar selection logic enables a "random starting point" feature so users don't always start at the same point. The epoch-based session guard prevents stale async operations from corrupting state after disposal or session resets.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–653:** Sets `resumeAfterBuffering` to `false` (clearing any pending auto-resume after a buffering state). Sets status to `'buffering'` and calls `emitState()` to notify observers that the controller is in a buffering/loading state.

  - **L655–656:** Derives `baseTf` via `getReplayBaseTimeframe(this.timeframe)` — this maps compound timeframes like `H4` back to their base resolution (`M1` for intraday). Sets `baseStepSec` to `86_400` for `D1` base timeframe, otherwise `60` seconds per step. This is used for timestamp arithmetic in random bar selection.

  - **L657–659:** Gets current time via injectable `nowSecProvider()`. Creates a `probeBuffer` for the base timeframe to determine data availability. Computes `prevCursor` from either the current cursor position or the last randomly selected cursor, used to avoid re-selecting the same bar.

  - **L661–668:** Wrapped in try-catch. Calls `probeBuffer.findEarliestAvailableTime(nowSec, 12)` to find the earliest available candle timestamp (probing backwards in steps). Then calls `this.fetcher.fetchCandles()` to get a tail sample of candles up to `nowSec`, using `RANDOM_BAR_TAIL_LIMIT` as the maximum count. These two network calls together determine the available data window.

  - **L669:** Immediately disposes the `probeBuffer` since its only purpose was probing; prevents memory leak.

  - **L671–673:** Epoch guard: checks if the controller was `disposed` or if `sessionEpoch` has advanced (meaning a new session started). Returns `false` to abort — prevents stale callbacks from corrupting state.

  - **L675–677:** Filters `tail` candles to only those with finite timestamps and `<= nowSec`, then sorts chronologically ascending. This sanitization ensures invalid data from the network doesn't corrupt the selection algorithm.

  - **L679–688:** If both `earliest` is null and `sortedTail` is empty, sets status to `'error'`, emits the state, and emits a user-facing error notice at placement `'top'` with message "No historical data available for this symbol". Returns `false`. This handles the complete-data-unavailable edge case.

  - **L690–692:** Computes `effectiveEarliest` — either the probed earliest time or the first tail candle's time as fallback. Computes `latestTimeSec` from the last sorted tail candle's time, or falls back to `nowSec`. These define the valid selection range.

  - **L694–695:** Defines `sampleUnit()` — a closure that returns a float in `[0, 1)` by clamping the result of `this.randomProvider()` between 0 and `0.999999999`. This is the random number generator for the entire selection algorithm.

  - **L697:** Declares `selectedTimeSec` — will hold the chosen timestamp for the random bar start.

  - **L699–714 (Case A):** When the tail contains candles at or before `effectiveEarliest`, the full history fits within the tail sample. Computes `minIdx` and `maxIdx` to constrain the random selection window. If the tail is long enough (> `RANDOM_BAR_MIN_WARMUP_BARS + RANDOM_BAR_MIN_LOOKAHEAD_BARS`), uses `RANDOM_BAR_MIN_WARMUP_BARS` as min index; otherwise uses half the tail length. Similarly for max: uses tail length minus `RANDOM_BAR_MIN_LOOKAHEAD_BARS`, or 75% of tail length. Picks a random index, then if the picked index matches `prevCursor`, shifts forward by 1 (wrapping back to `minIdx` if needed). Selects `sortedTail[pickedIdx].time`.

  - **L715–741 (Case B):** When the history is longer than the tail sample. Computes `minTarget` (earliest + warmup bars worth of seconds) and `maxTarget` (latest - lookahead bars worth of seconds). If `minTarget <= maxTarget`, samples a raw target in `[minTarget, maxTarget]`, applies prevCursor avoidance (shifts by `max(baseStepSec * 5, (maxTarget - minTarget) / 7)` if too close), then calls `snapTimestampToBar()` to snap to a real bar. If `minTarget > maxTarget` but tail exists, falls back to random tail index. Otherwise, generates a random time between earliest and latest.

  - **L743–745:** Second epoch/disposal guard after the async `snapTimestampToBar` call. Returns `false` if stale.

  - **L747–748:** Stores the selected time in `lastRandomCursorSec` and delegates to `startAtTime()` with the selected time, `REPLAY_DEFAULT_WARMUP_BARS`, and the `sortedTail` as context. Returns the result of `startAtTime`.

  - **L749–762:** Catch block: disposes `probeBuffer` (resource cleanup on error). Checks epoch/disposal/abort error — returns `false` silently if the operation was intentionally aborted. Otherwise sets status to `'error'`, emits state, and emits an error notice with the error message or a generic fallback string. Returns `false`.

  - **L765–771:** Method signature for `snapTimestampToBar` — takes `baseTf`, `rawTarget` timestamp, `minTarget`, `maxTarget`, and `fallbackTail` array. Returns a `Promise<number>` — the snapped timestamp.

  - **L772–785:** First attempt: fetches candles *before* `rawTarget` using `RANDOM_BAR_SNAP_LIMIT` as limit. Filters for finite timestamps `<= rawTarget`, sorts ascending. If the last candle before target exists and its time is `>= minTarget`, returns it directly — a valid snap found before the target.

  - **L787–798:** Second attempt: fetches candles *after* `rawTarget` up to `maxTarget`. Filters for `>= rawTarget` and `<= maxTarget`, sorts. If any valid after-candle exists, returns the first one's time.

  - **L800–802:** Fallback: if `lastBefore` exists (from the first fetch), returns its time.

  - **L803–805:** Catch block: silently falls through — comment says "Fallback to tail or rawTarget if snap probe fails." Uses empty catch pattern since any error here is non-fatal.

  - **L807–811:** Final fallback: if `fallbackTail` has entries, returns the first entry's time. Otherwise returns `rawTarget` directly as a last resort.

  - **L813–826 (`play`):** The `play()` method starts replay. Guards against disposed state, null buffer, null cursor. Returns early if already playing/selecting/ended. If currently buffering, sets `resumeAfterBuffering = true` (defers play until buffer loads). Otherwise sets status to `'playing'`, emits state, triggers forward prefetch if needed, and schedules the first timer tick.

  - **L828–836 (`pause`):** Stops the timer, clears `resumeAfterBuffering`. If currently playing or buffering, transitions to `'paused'` status and emits state. No-op for other states.

  - **L838–844 (`togglePlayPause`):** Convenience method: if currently playing, calls `pause()`; otherwise calls `play()`.

  - **L846–875 (`stepForward`):** Steps forward one step increment. Guards against disposed/null state. Stops timer, clears resume. Gets the next slice from buffer using `getEffectiveStepSeconds()`. If bars are available, applies the step via `applyStepSlice`, prefetches forward, and checks if data end is reached (transitions to `'ended'`). If no bars but data is at end, transitions to ended. Otherwise delegates to `bufferAndApplyStep(false)` to load more data.

  - **L877–904 (`stepBack`):** Steps backward. Stops timer, clears resume. Gets bars up to `cursorSec - 1`. If empty, returns false. Computes `nextCursor` by scanning backwards from the end of `prevBars` to find the first bar `<= nominalTarget`. Sets cursor, sets status to `'paused'`. Calls `rebuildAndEmitFullSeries` with a full non-incremental rebuild (comment at L901: "Rewind emits a full non-incremental rebuild with ZERO simulated broker ticks."). Returns true.

  - **L906–919 (`setSpeed`):** Validates speed is in `REPLAY_SPEED_OPTIONS`. No-op if same speed. Computes `wasSlower` for rescheduling logic. Sets new speed. If currently playing, calls `scheduleInitialTimerTick(wasSlower)` — comment at L912 explains: "Switching to a faster speed responds immediately (<= 16ms) instead of waiting out the old slow timer." Triggers forward prefetch if buffer exists and cursor is set. Emits state.

  - **L921–940 (`setUpdateInterval`):** For `W1` or `MN` timeframes, forces update interval to `'D1'` and disables auto-select — these higher timeframes don't need sub-daily update granularity. For `'auto'`, enables auto-selection mode. For concrete intervals, validates against `availableIntervals`, disables auto-select, and sets the interval. All paths emit state.

  - **L942–957 (`setAutoSelectInterval`):** Same W1/MN guard as `setUpdateInterval`. Sets `autoSelectInterval`. If enabling auto, sets interval to `'auto'`. If disabling auto from `'auto'`, falls back to the first concrete available interval or `'M1'` as ultimate default. Emits state.

  - **L959–964 (JSDoc):** Documents `switchTimeframe` behavior: same-base-TF switches (e.g., M1→H4) require 0 network calls and re-aggregate instantly; cross-base-TF switches (e.g., M1→D1) probe a candidate buffer and show a bottom-left warning if data is unavailable.

  - **L965–985 (`switchTimeframe`):** Guards against disposed state and same-timeframe no-op. If cursor is null or buffer is null, simply updates timeframe, reconciles update interval, emits state, returns true. Computes `prevBase` and `nextBase`. If same base resolution, updates timeframe, reconciles interval, rebuilds full series from current cursor with zero network calls, returns true. Comment at L979: "Same base resolution: 0 network calls!"

  - **L987–996:** Cross-base path: saves `wasPlaying`, `prevStatus`, `prevBuffer`, `cursor`, and `epoch`. Stops timer, sets status to `'buffering'`, emits state. Creates a `candidateBuffer` for the new base timeframe. Gets seed bars from `seedBarsProvider` or empty array.

  - **L1001–1022:** Calls `candidateBuffer.loadInitialWindow()` with cursor, warmup bars, and options. Guards against disposal/epoch mismatch (disposes candidate, returns false). If load result was clamped to earliest or buffer doesn't have data at/before cursor, disposes candidate, restores previous state, and emits a bottom-left warning notice with `REPLAY_NOTICE_DATA_POINT_UNAVAILABLE`. Returns false.

  - **L1024–1042:** Success path: assigns `candidateBuffer` as the new buffer, disposes the old `prevBuffer`. Updates timeframe and reconciles update interval. Restores status: `'playing'` if was playing, `'paused'` if was ended but remaining bars exist, or preserves previous status (mapping buffering→paused). Rebuilds full series, prefetches forward, reschedules timer if was playing. Returns true.

  - **L1043–1055:** Catch block: disposes candidate buffer. Checks disposal/epoch/abort — returns false silently. Otherwise restores previous state and emits warning notice about unavailable data. Returns false.

  - **L1058–1067 (`restoreAfterFailedTimeframeSwitch`):** Helper that restores controller state after a failed timeframe switch. If `wasPlaying`, restores to `'playing'` and reschedules timer. Otherwise, maps `'buffering'` to `'paused'` or preserves previous status. Emits state.

  - **L1069–1085 (`loadEarlierHistory`):** Loads earlier historical data before a given timestamp. Guards against disposed/null state (returns copy of `renderedCandles`). Captures epoch and cursor. Calls `buffer.loadEarlierHistory()` — if stale after the async call, returns current rendered candles. On success, rebuilds full series and returns a copy. On any error, silently returns current rendered candles (no user notification).

  - **L1087–1105 (`rebuildAndEmitFullSeries`):** Private method that rebuilds the entire candle series. Gets base bars up to `cursorSec` from buffer. Aggregates them using `aggregateBaseBarsUpToCursor` with the current timeframe, cursor, and boundary offset. Stores result in `renderedCandles`. Extracts the latest candle. Emits data with `incremental: false` (signaling a full rebuild, not incremental append). Emits state. This is the canonical method for non-incremental UI updates.

  - **L1106–1107:** Closes the class and file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `fetcher.fetchCandles({ symbol, timeframe, to, limit })` — Fetches candle data for the base timeframe. Parameters: `symbol` (string), `timeframe` (ReplayBaseTimeframe), `to` (number timestamp), `limit` (number). Used in random bar selection (L663–668) and snap timestamp lookup (L773–778).
  - `fetcher.fetchCandles({ symbol, timeframe, from, to, limit })` — Second variant with `from` parameter used in `snapTimestampToBar` after-target lookup (L787–793).
  - `buffer.loadInitialWindow(cursor, warmupBars, options)` — Loads initial data window with options `{ awaitForwardBuffer: false, seedBars }` (L1002–1006).
  - `buffer.loadEarlierHistory(beforeSec, cursor)` — Loads earlier history before a given timestamp (L1076).
  - All network calls are abstracted behind the `fetcher` interface; no direct URLs or HTTP methods are visible in this slice.

- **Strengths:**
  - **Epoch-based stale callback prevention** (L671–673, L743–745, L751, L1008, L1045, L1077): Every async operation checks `this.disposed || epoch !== this.sessionEpoch` before mutating state, preventing race conditions from overlapping sessions.
  - **Resource cleanup on all paths** (L669, L750, L1009, L1014, L1044): `probeBuffer` and `candidateBuffer` are always disposed, including in error paths — no memory leaks.
  - **Graceful degradation in snapTimestampToBar** (L803–811): Three-tier fallback (before → after → fallbackTail → rawTarget) ensures the method never throws.
  - **Cross-timeframe switch rollback** (L1013–1022, L1048–1054): Properly restores previous status and emits user-visible warnings when data is unavailable, rather than corrupting state.
  - **`wasSlower` optimization in setSpeed** (L909, L913): Passing `wasSlower` to `scheduleInitialTimerTick` allows immediate response when switching to faster speeds, improving UX.
  - **W1/MN guard in setUpdateInterval and setAutoSelectInterval** (L922–927, L943–948): Prevents invalid sub-daily intervals for weekly/monthly timeframes.
  - **Full non-incremental rebuild pattern** (L901–902, L1037, L1080, L1087–1104): Ensures consistency after rewind, timeframe switch, or history load by rebuilding the entire series rather than incremental updates.

- **Issues, Bugs & Risks:**
  - **L711–712 — prevCursor collision fix only in Case A:** The prevCursor avoidance logic in Case A (L711–712) uses a simple +1/wrap strategy, but Case B (L722–724) uses a different shift magnitude. The two strategies are inconsistent and could produce different UX behaviors depending on which case applies.
  - **L803–805 — Silent catch with empty pattern:** The bare `catch {}` swallows all errors silently. While intentional per the comment, this could mask network failures, authentication errors, or rate limiting that should be surfaced to the user.
  - **L884–897 — stepBack O(n) scan:** The backward scan at L892–896 iterates linearly from the end of `prevBars`. For large bar arrays, this could be slow. A binary search would be more efficient.
  - **L1069–1085 — loadEarlierHistory returns shallow copy:** Returns `this.renderedCandles.slice()` which is a shallow copy. If `ReplayCandle` objects are mutable and stored by reference, mutations in the caller could corrupt the controller's internal state.
  - **L969–974 — Null cursor early return in switchTimeframe:** When `cursorSec === null` or `!buffer`, the method updates timeframe without loading new data or validating data availability. The controller could be left in an inconsistent state with a timeframe that has no backing data.
  - **L1082–1084 — Silent error handling in loadEarlierHistory:** The catch block at L1082 swallows errors silently with no user notification, unlike other error paths in the class that emit notices. This could hide data loading failures from users.

- **Recommended Changes & Improvements:**
  - Add logging or telemetry inside the bare catch blocks (L803–805, L1082–1084) to aid debugging production issues without changing user-facing behavior.
  - Replace the linear scan in `stepBack` (L892–896) with binary search for O(log n) performance on large datasets.
  - Consider deep-copying `ReplayCandle` objects in `.slice()` calls if they contain nested mutable properties, or ensure they are treated as immutable.
  - Unify the prevCursor avoidance logic between Case A and Case B to provide consistent randomization behavior.
  - Add user-visible error notification in `loadEarlierHistory`'s catch block to match the error handling patterns used elsewhere in the class.

---

## `src/features/bar-replay/replayTheme.ts` (Lines 1–147 of 147)

- **Purpose:** This file defines a unified, frozen color palette system for all Bar Replay UI surfaces in both dark and light modes. It exports two `ReplayPalette` constants (`REPLAY_DARK_PALETTE` and `REPLAY_LIGHT_PALETTE`) along with a `ReplayPalette` interface that covers every visual surface used in the Bar Replay feature — dock backgrounds, toolbars, action sheets, modals, controls, borders, text, semantic trading colors (buy/sell/profit/loss/warning), and accent variants. A factory function `getReplayPalette(isDark)` selects the appropriate palette.

- **Why We Use It:** This is the design token layer that ensures Bar Replay UI elements blend seamlessly with the rest of the RTX5 application. By importing `GDark` and `GLight` from `src/ui/theme/glass.ts` (L11), every color is derived from the application's core design system rather than hardcoded independently. This prevents theme drift between the Bar Replay feature and the live Chart, Trade, Settings, and native ActionSheet chrome. The `Readonly<ReplayPalette>` + `Object.freeze()` pattern guarantees immutability — no runtime code can accidentally mutate a palette. Consumers (replay toolbar components, speed selectors, interval pickers, buy/sell simulation panels, dialog overlays) import the palette factory to get the correct colors for the current theme mode.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–9 (Block comment):** JSDoc header explaining the file's purpose: "Unified Dark & Light institutional color tokens for all Bar Replay surfaces, toolbars, ActionSheets, paper trading drawer, and dialogs." Documents that tokens are derived from `GDark`/`GLight` in `src/ui/theme/glass.ts` to ensure visual consistency with the rest of the app.

  - **L11:** Imports `GDark` and `GLight` from `../../ui/theme/glass` — the application's core design token module. This is the single source of truth for all theme colors.

  - **L13–72 (`ReplayPalette` interface):** Defines the shape of the palette object:
    - **L14:** `isDark: boolean` — theme mode flag for conditional rendering logic.
    - **L15–16:** `dockBg` — primary docked bottom bar surface, matching the chart/root app canvas.
    - **L17–18:** `toolbarBg` — replay transport toolbar surface.
    - **L19–20:** `sheetBg` — ActionSheets and centered dialogs, matching `ActionSheet` `T.glass2`.
    - **L21–22:** `cardBg` — elevated cards and form containers on `dockBg`.
    - **L23–24:** `modalCardBg` — recessed info/summary surface inside sheet dialogs.
    - **L25–26:** `controlBg` — subtle neutral control pills for speed, interval, steppers, icon buttons.
    - **L27–28:** `controlPressed` — pressed state for neutral controls and list rows.
    - **L29–30:** `inputBg` — recessed input background inside forms/dialogs.
    - **L31–32:** `border` — structural 1px borders around cards, dialogs, inputs.
    - **L33–34:** `borderSubtle` — hairline dividers between sections/rows.
    - **L35–36:** `borderStrong` — stronger border for focused inputs and active elements.
    - **L37–38:** `handleColor` — sheet drag handle pill color.
    - **L39–40:** `backdrop` — centered modal dialog scrim.
    - **L41–42:** `sheetBackdrop` — soft bottom ActionSheet scrim.
    - **L43–44:** `textPrimary` — high-contrast primary typography.
    - **L45–46:** `textSecondary` — secondary body/description text.
    - **L47–48:** `textMuted` — muted captions, kickers, timestamps.
    - **L49–50:** `accent` — RTX5 brand accent blue (`#347DFF` dark / `#2563EB` light), documented inline.
    - **L51–52:** `accentSoft` — soft tinted accent fill for selected option rows and badges.
    - **L53–54:** `accentBorder` — subtle accent border for selected chips/rows.
    - **L55–57:** `buy` / `buyPressed` — institutional Buy button fill and pressed shade.
    - **L58–60:** `sell` / `sellPressed` — institutional Sell button fill and pressed shade.
    - **L61–63:** `profit` / `profitSoft` — positive P&L and Take Profit semantic tones.
    - **L64–66:** `loss` / `lossSoft` — negative P&L, Stop Loss, destructive tones.
    - **L67–69:** `warning` / `warningSoft` — warning/pending semantic tones.
    - **L70–71:** `switchTrackOff` — inactive Switch track tint.
    - Each property has a JSDoc comment explaining its exact visual purpose and relationship to other surfaces.

  - **L74–107 (`REPLAY_DARK_PALETTE`):** Frozen constant object (`Object.freeze`) with `isDark: true`. All colors are derived from `GDark` tokens:
    - **L76–77:** `dockBg` and `toolbarBg` both use `GDark.bg` — the darkest background, matching the app canvas.
    - **L78:** `sheetBg` uses `GDark.glass2` — the glass/blur surface for sheets.
    - **L79:** `cardBg` uses `GDark.bgSecondary` — slightly lighter than base for elevated cards.
    - **L80:** `modalCardBg` hardcoded as `'#262626'` — not derived from `GDark`, which is a potential maintenance risk if `GDark` changes.
    - **L81:** `controlBg` uses `GDark.glass3` — the subtlest glass surface.
    - **L82:** `controlPressed` uses `rgba(255, 255, 255, 0.13)` — a semi-transparent white overlay.
    - **L83:** `inputBg` uses `GDark.bg` — same as dock for a recessed appearance.
    - **L84–86:** Border hierarchy: `GDark.border`, `GDark.borderSubtle`, `GDark.borderHi` — three tiers of border emphasis.
    - **L87:** `handleColor` uses `rgba(255, 255, 255, 0.22)` — visible but not prominent drag handle.
    - **L88–89:** Backdrop scrims: `rgba(0, 0, 0, 0.46)` for modal, `rgba(0, 0, 0, 0.28)` for action sheet — heavier scrim for modals.
    - **L90–92:** Typography: `GDark.text`, `GDark.textSub`, `GDark.textMuted` — three-level text hierarchy.
    - **L93:** `accent` uses `GDark.accent` — the brand blue.
    - **L94–95:** `accentSoft` and `accentBorder` use `rgba(52, 125, 255, ...)` — explicit `#347DFF` in RGBA with 14% and 34% opacity respectively.
    - **L96–99:** Buy/Sell colors from `GDark.trading.buy/sell.primary/active` — institutional trading button colors.
    - **L100–103:** Profit/loss from `GDark.trading.profit/loss` with `GDark.upGlow/downGlow` for soft variants.
    - **L104–105:** Warning colors hardcoded as `'#F59E0B'` and `rgba(245, 158, 11, 0.14)` — these are not derived from `GDark`.
    - **L106:** `switchTrackOff` uses `rgba(255, 255, 255, 0.20)`.

  - **L109–142 (`REPLAY_LIGHT_PALETTE`):** Frozen constant object with `isDark: false`. All colors derived from `GLight` tokens:
    - **L111–112:** `dockBg` and `toolbarBg` use `GLight.bgSecondary` — lighter than dark mode's base `GDark.bg`.
    - **L113:** `sheetBg` uses `GLight.glass2`.
    - **L114:** `cardBg` uses `GLight.bg` — the base white background.
    - **L115:** `modalCardBg` uses `GLight.glass1` — consistently derived unlike the dark palette's hardcoded `'#262626'`.
    - **L116:** `controlBg` uses `GLight.glass1` — same surface as modal card.
    - **L117:** `controlPressed` uses `GLight.border` — a solid border color instead of a semi-transparent overlay, appropriate for light mode.
    - **L118:** `inputBg` uses `GLight.glass1`.
    - **L119–121:** Borders: `GLight.border`, `GLight.borderSubtle`, `GLight.borderMedium`.
    - **L122:** `handleColor` uses `GLight.borderMedium`.
    - **L123–124:** Backdrops: `rgba(0, 0, 0, 0.30)` for modal, `rgba(0, 0, 0, 0.12)` for sheet — both lighter than dark mode equivalents.
    - **L125–127:** Typography: `GLight.text`, `GLight.textSub`, `GLight.textMuted`.
    - **L128:** `accent` uses `GLight.trading.buy.primary` — the light-mode blue.
    - **L129–130:** `accentSoft` and `accentBorder` use `rgba(37, 99, 235, ...)` with 10% and 28% opacity — matching the `#2563EB` light blue.
    - **L131–134:** Buy/Sell from `GLight.trading.buy/sell.primary/hover` — uses `hover` instead of `active` for pressed states, appropriate for light mode interaction feedback.
    - **L135–138:** Profit/loss from `GLight.trading.profit/loss` with `GLight.upGlow/downGlow`.
    - **L139–140:** Warning colors: `'#D97706'` (amber-600) and `rgba(217, 119, 6, 0.12)` — darker amber for light mode visibility.
    - **L141:** `switchTrackOff` uses `GLight.borderMedium`.

  - **L144–146 (`getReplayPalette`):** Factory function that returns `REPLAY_DARK_PALETTE` if `isDark` is true, otherwise `REPLAY_LIGHT_PALETTE`. The return type `Readonly<ReplayPalette>` ensures consumers cannot mutate the returned palette. This is the primary entry point for all Bar Replay UI components.

  - **L147:** File ends with a newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation/theme file with no network calls or backend integration.

- **Strengths:**
  - **Comprehensive surface coverage** (L13–72): The `ReplayPalette` interface covers 28 distinct color tokens spanning backgrounds, borders (3 tiers), text (3 levels), trading semantics (buy/sell/profit/loss/warning), accent variants, and interaction states — no visual surface is left unstyled.
  - **`Object.freeze()` + `Readonly<>`** (L74, L109): Double immutability guarantees prevent accidental runtime mutation, which is critical for shared theme objects.
  - **Inline JSDoc on every property** (L15–71): Each color token has a clear description of its visual purpose and relationship to other surfaces, making the file self-documenting.
  - **Derivation from core design tokens** (L76–106, L111–141): Most values reference `GDark`/`GLight` tokens rather than hardcoding colors, ensuring consistency when the core theme changes.
  - **Consistent opacity patterns** (L94–95 vs L129–130): Soft and border variants use consistent opacity ratios across dark and light modes, scaled appropriately for visibility.
  - **Distinct warning colors** (L104 vs L139): Dark uses `#F59E0B` (amber-500) and light uses `#D97706` (amber-600), providing appropriate contrast for each mode.

- **Issues, Bugs & Risks:**
  - **L80 — Hardcoded `'#262626'` for `modalCardBg`:** Unlike every other dark palette value which derives from `GDark`, this is a raw hex constant. If `GDark.bgSecondary` or `GDark.glass2` changes, this value won't track it, creating visual inconsistency.
  - **L104–105 — Hardcoded warning colors:** `'#F59E0B'` and `rgba(245, 158, 11, 0.14)` are not derived from any `GDark` token. If the core design system introduces a warning color, these won't update.
  - **L94–95 — Hardcoded accent RGBA values:** `rgba(52, 125, 255, 0.14)` and `rgba(52, 125, 255, 0.34)` hardcode the `#347DFF` brand color in RGBA form. If the brand accent changes, these must be manually updated. Same issue at L129–130 for light mode.
  - **L131–134 — Light mode buy/sell pressed states use `hover` variant:** Dark mode uses `active` for pressed states (L97, L99), but light mode uses `hover` (L132, L134). This is intentional (hover and press are distinct interaction states in light mode), but could cause confusion — a comment explaining the rationale would help.
  - **L82 — `controlPressed` opacity value `0.13`:** This magic number may need adjustment for accessibility (WCAG contrast ratios). No accessibility annotation exists.

- **Recommended Changes & Improvements:**
  - Replace the hardcoded `'#262626'` at L80 with a derived value from `GDark` tokens (e.g., `GDark.bgSecondary` with an overlay, or a dedicated token if one exists).
  - Consider adding a shared utility function `withAlpha(hexColor, alpha)` to generate soft/border variants from base colors, reducing hardcoded RGBA strings at L94–95, L104–105, L129–130, L139–140.
  - Add a brief inline comment at L132/L134 explaining why light mode uses `hover` instead of `active` for pressed states.
  - Consider extracting the warning colors into the core design token system (`GDark.warning` / `GLight.warning`) to centralize them and avoid drift.
  - Add WCAG contrast ratio documentation or annotations for `controlPressed` values to ensure accessibility compliance.


---
<!-- chunk:m17-c018 in=3159 out=3420 verified=true -->

## `src/features/bar-replay/sessionStorage.ts` (Lines 1–177 of 177)

- **Purpose:** This module provides per-account persistence for Bar Replay session state using React Native's `AsyncStorage`. It saves and restores cursor position, playback speed, symbol, timeframe, and other UI preferences so that a user can resume a bar replay session across app restarts. It is scoped by `brokerId + accountLogin` (or `'anonymous'` in guest mode), ensuring sessions don't bleed across broker accounts. It explicitly does **not** persist simulated trading state (positions, orders, balances) — only cursor and playback preferences. It auto-purges corrupted or invalid records on read.

- **Why We Use It:** Without this module, users would lose their bar replay cursor position and playback configuration every time the app restarts or the user navigates away. By persisting per-account session state, the app can offer a seamless "resume where you left off" experience. The `ReplayKeyValueStorage` abstraction enables unit-testability by allowing test code to inject a mock storage layer via `__setReplaySessionStorageForTests`. The schema versioning (`version: 1`) and validation (`isValidSavedReplaySession`) guard against schema evolution and corrupted data from older app versions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L11:** Module-level JSDoc block comment. Explains the file's purpose: per-account Bar Replay session persistence using schema v1. Documents that data is scoped by `brokerId + accountLogin` (or `'anonymous'`). Enumerates the persisted fields (`version`, `symbol`, `timeframe`, `cursorSec`, `status`, `speed`, `updateInterval`, `autoSelectInterval`, `savedAtMs`). Critically states that simulated positions, pending orders, closed trades, virtual balance, and chart style/type are **never** persisted — this is a deliberate design decision to separate replay UI state from trading simulation state. Mentions auto-purge of corrupted records on read.

  - **L13:** Imports `AsyncStorage` from `@react-native-async-storage/async-storage`. This is the default native key-value storage backend for React Native.

  - **L14:** Imports `captureActiveBrokerSession` from the active broker session module. This is used to dynamically resolve the current user's broker/account identity for scoping the storage key.

  - **L15–L19:** Imports `isSymbolSupportedForReplay`, `isTimeframeSupportedForReplay`, and `ORDERED_UPDATE_INTERVALS` from the `./aggregation` module. These validation functions and constants are used to verify that a saved session's symbol and timeframe are still supported by the replay engine (e.g., symbols may be delisted or timeframes may change between app versions).

  - **L20–L25:** Imports `REPLAY_SPEED_OPTIONS`, `ReplaySavedSession`, `ReplaySpeed`, and `ReplayUpdateInterval` types from `./types`. These define the valid speed values and the shape of the persisted session record.

  - **L27:** Defines `REPLAY_SESSION_STORAGE_PREFIX = 'rtx5-bar-replay-session-v1:'`. This constant forms the prefix for all AsyncStorage keys used by this feature. The `v1` suffix enables future schema migrations by changing to `v2:` without colliding with old data.

  - **L29:** Creates `VALID_UPDATE_INTERVALS` as a `Set<string>` containing `'auto'` plus all values from `ORDERED_UPDATE_INTERVALS`. This set is used for fast membership testing during session validation.

  - **L30:** Creates `VALID_SPEEDS` as a `Set<number>` from `REPLAY_SPEED_OPTIONS`. This set is used to validate that a saved speed value is one of the allowed playback speeds.

  - **L32–L36:** Defines `ReplayKeyValueStorage` interface with three methods: `getItem`, `setItem`, `removeItem`. These mirror the `AsyncStorage` API but allow synchronous returns (`string | null` / `void`) as well as Promise-returning variants (`Promise<string | null>` / `Promise<void>`). This dual-nature signature supports both the real async `AsyncStorage` and simple synchronous mock implementations for testing.

  - **L38:** Declares module-level mutable variable `customStorageOverride` initialized to `null`. This is the test override hook — when set to a non-null value, it replaces the production `AsyncStorage` backend.

  - **L40–L44:** Exports `__setReplaySessionStorageForTests(storage)` — a test-only function prefixed with double underscores to signal it's not for production use. It sets `customStorageOverride` to the provided storage implementation or `null` to revert to the default. This enables isolated unit testing without mocking the entire `@react-native-async-storage/async-storage` module.

  - **L46–L48:** Private helper `getStorage()` returns `customStorageOverride ?? AsyncStorage`. Uses the nullish coalescing operator to fall back to the real `AsyncStorage` when no test override is active. This centralizes the storage resolution logic so all read/write/delete operations use the same backend.

  - **L50–L65:** `resolveCurrentReplayAccountScopeKey(overrideScope?)` — resolves the account scope key for storage keying. First checks if an `overrideScope` string was provided and is non-empty after trimming (L51–L53), returning it directly. Otherwise, calls `captureActiveBrokerSession()` (L55) to get the currently active broker session. If the active session exists (L56), it constructs a key as `${brokerId}:${login}` (L59), defaulting to `'unknown'` for missing brokerId and `'guest'` for missing login (L57–L58). The `catch` block (L61–L63) handles the case where `captureActiveBrokerSession` throws (e.g., in unit test environments where no broker session module is available), falling through to return `'anonymous'` (L64).

  - **L67–L70:** `buildReplaySessionStorageKey(accountScopeKey?)` — constructs the full AsyncStorage key by combining `REPLAY_SESSION_STORAGE_PREFIX` with the URL-encoded account scope key. Uses `encodeURIComponent` (L69) to safely encode the scope which may contain special characters like `:` from the `brokerId:login` format.

  - **L72–L96:** `isValidSavedReplaySession(value: unknown): value is value is ReplaySavedSession` — a type guard that validates a parsed JSON object conforms to the expected `ReplaySavedSession` schema. Checks: `version` must be exactly `1` (L76); `symbol` must be a string and pass `isSymbolSupportedForReplay` (L77); `timeframe` must be a string and pass `isTimeframeSupportedForReplay` (L78–L80); `cursorSec` must be a finite number greater than zero (L81–L83); `status` must be either `'paused'` or `'ready'` (L84); `speed` must be a number in `VALID_SPEEDS` (L85); `updateInterval` must be a string in `VALID_UPDATE_INTERVALS` (L86–L91); `autoSelectInterval` must be a boolean (L92); `savedAtMs` must be a finite number (L93). Returns `true` if all checks pass (L95). This validation is critical for auto-purging corrupted records.

  - **L98–L128:** `saveReplaySession(session, accountScopeKey?)` — async function that persists a replay session. Takes a session object omitting `version` and `savedAtMs` (with `savedAtMs` optionally provided). Constructs a `ReplaySavedSession` object (L102–L115): sets `version` to `1`, trims `symbol`, floors `cursorSec`, normalizes `status` to `'ready'` or `'paused'`, coerces `autoSelectInterval` via `Boolean()`, and sets `savedAtMs` to the provided value (if finite) or `Date.now()`. Validates the normalized object with `isValidSavedReplaySession` (L117–L119), returning `null` if invalid. Then builds the storage key (L122), serializes to JSON, and calls `getStorage().setItem()` (L123). The `catch` block (L125–L127) silently returns `null` on any storage error.

  - **L130–L133:** Defines `LoadReplaySessionOptions` interface with optional `accountScopeKey` (for explicit scoping) and optional `isSymbolAvailable` callback (for checking if a saved symbol is still available in the current environment, e.g., market data subscription).

  - **L135–L167:** `loadReplaySession(options?)` — async function that loads a persisted replay session. Builds the storage key (L138), gets the storage backend (L139). Retrieves raw string data (L142); returns `null` if not found (L143). Attempts `JSON.parse` (L147); on parse failure, auto-purges the corrupted key via `removeItem` and returns `null` (L148–L151). Validates parsed data with `isValidSavedReplaySession` (L153); auto-purges invalid records (L154). If `isSymbolAvailable` callback is provided, checks the symbol (L158); auto-purges if symbol is unavailable (L159–L161). Returns the validated parsed session (L163). The outer `catch` (L164–L166) silently returns `null` on storage access errors.

  - **L169–L177:** `clearReplaySession(accountScopeKey?)` — async function that removes the persisted replay session for a given account scope. Builds the key, calls `removeItem`, and silently ignores errors (L174). This is used when the user explicitly resets or exits bar replay mode.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module is purely a local persistence layer using `AsyncStorage`. No network calls, WebSocket events, or backend API interactions occur here.

- **Strengths:**
  - **L27:** Storage key prefix includes schema version (`v1`), enabling clean schema migration paths for future versions.
  - **L50–L65:** Robust account scope resolution with graceful fallback to `'anonymous'` when no broker session is available, preventing crashes in edge cases.
  - **L69:** Uses `encodeURIComponent` on the scope key, preventing key collisions from special characters in broker IDs or login names.
  - **L72–L96:** Comprehensive type guard validation with field-by-field checks, making it resilient to schema evolution and data corruption.
  - **L102–L115:** Defensive normalization in `saveReplaySession` — uses `Math.floor` on `cursorSec`, `Boolean()` coercion on `autoSelectInterval`, and defaults `savedAtMs` to `Date.now()`, ensuring data integrity.
  - **L146–L161:** Three-tier auto-purge strategy in `loadReplaySession`: corrupted JSON → purge, invalid schema → purge, unavailable symbol → purge. This self-healing approach prevents stale/corrupt data from accumulating.
  - **L38–L48:** Test override pattern (`__setReplaySessionStorageForTests` + `getStorage()`) enables clean unit testing without module-level mocks.
  - **L9–L10:** Clear documentation of what is **never** persisted, making the boundary between replay UI state and trading simulation state explicit.

- **Issues, Bugs & Risks:**
  - **L38:** The module-level mutable `customStorageOverride` is a global side effect. If tests run in parallel or if production code accidentally calls `__setReplaySessionStorageForTests`, state leakage could occur. There is no guard (e.g., `__DEV__` check) to prevent the test override function from being called in production.
  - **L81:** `cursorSec` validation requires `> 0`, meaning a cursor at position `0` (the very beginning of the replay timeline) would be considered invalid. If position `0` is a legitimate value, this is a bug. The minimum valid cursor position appears to be `1`.
  - **L85:** The speed validation uses `VALID_SPEEDS.has(rec.speed as ReplaySpeed)` which relies on `Set.has()` with numeric values. This works correctly but the `as ReplaySpeed` cast is a type assertion without runtime validation of whether the number is actually in the `REPLAY_SPEED_OPTIONS` array — though in practice this is safe since `VALID_SPEEDS` is constructed from that same array.
  - **L107:** `session.status === 'ready' ? 'ready' : 'paused'` — this normalization means any status other than `'ready'` is coerced to `'paused'`. If new statuses are added in the future (e.g., `'stopped'`), they would be silently converted to `'paused'`, potentially losing information.
  - **L125–L127:** The `catch` block in `saveReplaySession` silently returns `null` without any logging. In production, a storage write failure (e.g., disk full) would be invisible, making debugging difficult.
  - **L164–L166:** Similarly, the `catch` block in `loadReplaySession` silently returns `null` without logging, which could mask persistent storage errors.
  - **L59:** The scope key format `${brokerId}:${login}` uses `:` as a delimiter. While `encodeURIComponent` in L69 encodes the entire scope string, if `brokerId` or `login` themselves contain `:`, the internal format could be ambiguous. However, since `encodeURIComponent` encodes `:` as `%3A`, the final key is safe. The risk is minimal but worth noting that the colon is used both as an internal delimiter and gets percent-encoded in the final key.
  - **No stale data cleanup mechanism beyond per-read validation:** If a user never loads a session (e.g., switches accounts frequently), old sessions for previous accounts persist indefinitely. There is no TTL or maximum-age expiration for saved sessions.

- **Recommended Changes & Improvements:**
  - Add a `__DEV__` guard around `__setReplaySessionStorageForTests` to prevent accidental test override leakage in production builds.
  - Add structured logging (e.g., `console.warn`) in the `catch` blocks at L125–L127 and L164–L166 to surface storage failures in production diagnostics.
  - Clarify whether `cursorSec === 0` is a valid replay position. If so, change the validation at L81 to `rec.cursorSec < 0` instead of `rec.cursorSec <= 0`.
  - Consider adding a maximum age check on `savedAtMs` (e.g., reject sessions older than 30 days) to prevent indefinitely stale session data from accumulating across account switches.
  - Consider documenting whether the status normalization at L107 is intentionally lossy or if future statuses should be explicitly enumerated.
  - Add a comment explaining the `encodeURIComponent` rationale on the scope key at L69, noting that broker IDs may contain colons.


---
<!-- chunk:m17-c019 in=9501 out=4475 verified=true -->

## `src/features/bar-replay/simulatedBroker.ts` (Lines 1–650 of 948)

- **Purpose:** This file implements a fully in-memory, zero-network simulated paper-trading broker for the Bar Replay feature. It models account balance, equity, margin, positions, pending orders, closed trades, commission, P&L, and drawdown tracking entirely in memory. The broker is designed for deterministic replay simulation where candles are replayed sequentially and SL/TP/pending orders are evaluated on a per-bar basis. It is discarded entirely on replay exit — no persistence, no network calls.

- **Why We Use It:** This class provides a realistic yet sandboxed trading environment for users to practice strategies against historical bar data without risking real capital. It mirrors real broker behaviors (bid/ask spread, margin requirements, commission, SL/TP fills, pending order gap fills) so the simulation is educationally faithful. Callers include the replay engine UI layer and the replay session orchestrator, which advance bars one-at-a-time via `syncFromBar()` and allow user-driven order placement between bar advances.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–17:** File-level JSDoc block. Documents that this is a Phase 2 implementation, 100% in-memory, zero network, zero persistence. Enumerates parity rules: bid OHLC candles with spread offset for ask, BUY fills at ask / SELL at bid, commission debited immediately, per-base-bar sequential evaluation order (SL/TP → pending → mark-to-market), conservative tie-break (SL wins), partial/full close, and `ReplaySessionSummary` with profit factor edge cases.

  - **L19:** Imports `isReplayTradingAllowedWhilePaused` from `./flags` — a feature flag gate controlling whether trading is permitted when the replay is paused.

  - **L20–27:** Imports `createDefaultReplayOverrides`, default constants (`DEFAULT_REPLAY_INITIAL_BALANCE`, `DEFAULT_REPLAY_LEVERAGE`, `DEFAULT_REPLAY_SPREAD_POINTS`), `isCurrencyEquivalent`, and `parseSymbolBaseQuote` from `./symbolMath`. These provide default configuration values, currency comparison logic, and symbol parsing for conversion mode determination.

  - **L28–41:** Type-only imports from `./types`: `ReplayBrokerOverrides`, `ReplayCandle`, `ReplayPriceQuote`, `ReplaySessionSummary`, `ReplaySymbolSnapshot`, `ReplayTimeframe`, `SimulatedAccountMetrics`, `SimulatedClosedTrade`, `SimulatedPendingOrder`, `SimulatedPendingOrderType`, `SimulatedPosition`, `SimulatedSide`. These define the domain model for the simulated broker.

  - **L43:** Re-exports `DEFAULT_REPLAY_INITIAL_BALANCE`, `DEFAULT_REPLAY_LEVERAGE`, `DEFAULT_REPLAY_SPREAD_POINTS` so consumers of this module can import defaults from a single entry point.

  - **L45:** Defines `ConversionMode` as a union type: `'quote_account' | 'base_account' | 'cross'`. This determines how P&L and margin are converted when the account currency differs from the instrument's quote or base currency.

  - **L47–50:** `roundMoney(value)`: Rounds a monetary value to 2 decimal places using `Math.round(value * 100) / 100`. Handles the `-0` edge case by converting it to `0` via `Object.is` check. This prevents negative-zero monetary values in account metrics.

  - **L52–61:** `getVolumePrecision(step)`: Derives decimal precision from a volume step value. Handles scientific notation (e.g., `1e-3` → precision 3) and standard decimal notation. Falls back to precision 2 if step is non-finite or ≤ 0. Clamps result to [0, 8] to prevent excessive precision.

  - **L63–107:** Class declaration and constructor. Instance fields: `snapshot` (immutable copy of symbol configuration), `conversionMode`, `volumePrecision`, `volumeTolerance`, `overrides`, `timeframe`, `balance`, `peakEquity`, `maxDrawdown`, `maxDrawdownPercent`, `quote`, `positions`, `pendingOrders`, `closedTrades`, `nextSeq`. Constructor: copies snapshot, creates default overrides merged with user overrides, initializes balance from overrides, sets peak equity = balance, computes volume precision/tolerance from step, and determines conversion mode by comparing parsed symbol base/quote against account currency. The fallback is `'quote_account'` when parsing fails.

  - **L109–111:** `setTimeframe(tf)`: Setter for the current replay timeframe.

  - **L113–135:** Getter methods: `getSymbolSnapshot()`, `getOverrides()`, `getQuote()`, `getPositions()`, `getPendingOrders()`, `getClosedTrades()`. All return defensive shallow copies (spread syntax) to prevent external mutation of internal state.

  - **L137–143:** `getEffectiveSpreadPoints()`: Returns the effective spread in points. Uses override if non-null, otherwise falls back to snapshot's spread points. Falls back to `DEFAULT_REPLAY_SPREAD_POINTS` if the resolved value is non-finite. Rounds and clamps to ≥ 0.

  - **L145–151:** `getEffectiveLeverage()`: Same pattern — override → snapshot → default. Validates positive finite number.

  - **L153–159:** `getEffectiveCommissionPerLot()`: Same override pattern. Validates finite and ≥ 0.

  - **L161–163:** `getPointSize()`: Computes `10 ^ -digits` to convert spread points to price units.

  - **L165–167:** `getSpreadPrice()`: Converts spread points to price by multiplying spread points by point size.

  - **L169–171:** `roundPrice(price)`: Rounds a price to the instrument's number of digits using `toFixed`. This ensures prices match the instrument's tick size.

  - **L173–178:** `assertTradingAllowed(isPlaying, bypassPauseGuard)`: Guard method. If `bypassPauseGuard` is true, skips the check entirely. Otherwise, throws if the replay is not playing AND the feature flag `isReplayTradingAllowedWhilePaused()` returns false. This controls whether users can place trades while paused.

  - **L180–201:** `normalizeAndValidateVolume(rawVolume)`: Validates volume is positive finite. Checks against min/max bounds using tolerance. Validates step alignment by computing `steps = Math.round((rawVolume - min) / step)` and snapping. Throws descriptive errors for violations. Returns the snapped volume (≥ min).

  - **L203–235:** `validateSlTp(side, sl, tp)`: Validates SL/TP values. Checks finite and positive. Rounds to instrument digits. Enforces directional logic: BUY requires SL < TP, SELL requires SL > TP. Returns `{ sl, tp }` object with `null` for absent values.

  - **L237–239:** `computeCommission(volume)`: Computes commission as `volume * effectiveCommissionPerLot`, rounded to 2 decimal places.

  - **L241–254:** `computePnL(side, openPrice, closePrice, volume)`: Computes P&L with direction multiplier (+1 for BUY, -1 for SELL). Formula: `(close - open) * direction * volume * contractSize / lotDivisor`. Handles conversion modes: `base_account` divides by closePrice; `cross` multiplies by quoteToAccountRate; `quote_account` uses raw value.

  - **L256–267:** `computeMargin(volume, openPrice)`: Computes margin with conversion factor for base/cross modes. Formula: `(volume * contractSize * openPrice * conversion) / (lotDivisor * leverage)`. Returns rounded result.

  - **L269–296:** `getMetrics()`: Aggregates account state into a `SimulatedAccountMetrics` object. Computes total margin (sum of position margins), floating P&L (sum of unrealized P&L), realized P&L (sum of closed trade realized P&L), equity (balance + floating), free margin (equity - margin), margin level (equity/margin * 100 or null if no margin), peak equity, max drawdown, and max drawdown percent. All values are rounded via `roundMoney`.

  - **L298–306:** `revaluePositions()`: Marks each open position to market using the current quote. BUY positions are marked at bid, SELL positions at ask. Recomputes `unrealizedPnL` for each position. This is called after seed, after SL/TP closures, and after pending order fills.

  - **L308–322:** `updateDrawdown()`: Computes floating P&L across all positions, calculates equity, updates `peakEquity` if equity exceeds it, computes drawdown as `peakEquity - equity`, updates `maxDrawdown` and `maxDrawdownPercent` if current values exceed stored maximums. Peak equity is only ever raised, never lowered.

  - **L324–339:** `seedFromCandle(candle)`: Seeds the broker's quote from a candle's close price without evaluating SL/TP or pending triggers. Used for initial cut, stepBack rewind, or full non-incremental rebuild. Validates candle exists and close is finite positive. Constructs bid/ask from close and spread. Calls `revaluePositions()` and `updateDrawdown()`.

  - **L341–476:** `syncFromBar(bar)`: The core per-bar evaluation method. Validates bar. Computes bid/ask/askOpen/askHigh/askLow from candle OHLC + spread. Sets quote. Then three sequential steps:
    - **Step 1 (L365–398):** Checks SL/TP on pre-existing positions. BUY: SL hits if `bar.low <= sl`, TP hits if `bar.high >= tp`. SELL: SL hits if `askHigh >= sl`, TP hits if `askLow <= tp`. Conservative tie-break: SL always wins if both hit. Calls `finalizePositionClose` for triggered positions. Remaining positions kept in `remainingPositions`.
    - **Step 2 (L400–471):** Checks pending orders. BUY_LIMIT triggers if `askLow <= price`, SELL_LIMIT if `bar.high >= price`, BUY_STOP if `askHigh >= price`, SELL_STOP if `bar.low <= price`. Fill price uses gap-fill logic (min/max of open and order price). Computes margin, checks free margin, debits commission, pushes new position.
    - **Step 3 (L473–475):** Final mark-to-market and drawdown update.

  - **L478–514:** `finalizePositionClose(pos, closeVolume, closePrice, closeTimeSec, reason)`: Creates a closed trade record. Handles partial vs full close: full close uses full volume and commission, partial close scales commission proportionally. Credits `grossPnL` to balance (commission already debited at open). Constructs `SimulatedClosedTrade` with unique ID from `nextSeq`. Pushes to `closedTrades`. Returns the trade.

  - **L516–563:** `placeMarketOrder(params)`: Places a market order. Validates trading allowed, quote exists, volume valid, SL/TP valid. Sets openPrice at ask (BUY) or bid (SELL). Computes margin, checks free margin, debits commission, creates position, pushes to positions array, updates drawdown. Returns copy of position.

  - **L565–618:** `placePendingOrder(params)`: Places a pending order. Validates trading allowed, quote exists, price positive. Determines side from order type. Validates volume and SL/TP. Enforces placement rules: BUY_LIMIT price < ask, SELL_LIMIT price > bid, BUY_STOP price > ask, SELL_STOP price < bid. Creates order object with unique ID and pushes to `pendingOrders`.

  - **L620–640:** `modifyPosition(params)`: Modifies SL/TP on an existing position. Finds position by ID, resolves new SL/TP (uses provided values or keeps existing), validates via `validateSlTp`, updates position fields in-place. Returns copy.

  - **L642–650:** `modifyPendingOrder(params)`: Begins modification of a pending order. Validates trading allowed, finds order by ID. (File continues beyond line 650.)

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely in-memory simulated broker with zero network calls by design.

- **Strengths:**
  - **L47–50:** `roundMoney` handles the `-0` edge case explicitly, preventing display artifacts.
  - **L52–61:** `getVolumePrecision` handles scientific notation in volume steps, a common edge case in broker APIs.
  - **L88:** Constructor copies snapshot defensively (`{ ...snapshot }`), preventing external mutation.
  - **L94–95:** Volume tolerance is derived from precision (`1 / 10^(precision+2)`), providing a principled tolerance rather than an arbitrary epsilon.
  - **L97–106:** Conversion mode determination is comprehensive, handling unparseable symbols, quote-matching, base-matching, and cross-currency scenarios.
  - **L113–135:** All getters return defensive copies, enforcing encapsulation.
  - **L137–159:** Effective value getters consistently follow the override → snapshot → default fallback pattern with finite-number validation.
  - **L347–348:** `syncFromBar` validates the bar parameter before processing, preventing undefined behavior from malformed data.
  - **L365–398:** Conservative tie-break (SL wins) is explicitly documented and implemented, matching real broker conventions where stops execute before limits in ambiguous cases.
  - **L400–471:** Pending order gap-fill logic uses `Math.min`/`Math.max` with bar open prices, correctly modeling realistic fill prices when price gaps past the order level.
  - **L443–446:** Margin check on pending order fill prevents negative free margin; insufficient margin keeps the pending order alive rather than cancelling it.
  - **L478–514:** `finalizePositionClose` correctly handles partial closes with proportional commission scaling.
  - **L589–601:** Pending order placement validation enforces directional correctness (BUY_LIMIT below ask, etc.), preventing nonsensical orders.

- **Issues, Bugs & Risks:**
  - **L95:** `volumeTolerance = 1 / 10 ** (this.volumePrecision + 2)` — for `volumePrecision = 8`, this yields `1e-10`. However, floating-point arithmetic in volume comparisons (L188, L191, L197) may still fail for extremely large step counts due to precision loss in `toFixed`.
  - **L195–198:** The step-alignment validation computes `steps = Math.round((rawVolume - min) / step)` and then checks alignment against the snapped value. However, if `step` itself is not a clean decimal (e.g., a recurring fraction due to floating point), the `toFixed(this.volumePrecision)` may not produce an exact match, causing false-positive validation errors for valid volumes.
  - **L247–248:** `computePnL` for `base_account` mode: when `closePrice <= 0`, returns 0. This guards division by zero but silently swallows the case — a zero close price is physically impossible but could mask upstream data corruption without a warning.
  - **L302:** `revaluePositions` uses `this.quote.bid` for BUY mark and `this.quote.ask` for SELL mark. This is correct for unrealized P&L on the close side, but note that if `quote` is null, the method returns early (L299) without updating any positions — positions opened before a seed/candle reset would retain stale `unrealizedPnL` values.
  - **L369–394:** The loop iterates over `this.positions` while building `remainingPositions`, then reassigns `this.positions = remainingPositions` at L394. This is safe because the loop reads from the original array and writes to a new one. However, if `finalizePositionClose` had any side effect on `this.positions` (it doesn't currently), this pattern would break.
  - **L382–391:** The conservative tie-break gives SL priority over TP on the same bar. The comment is clear, but there's no mechanism to report to the user that both were hit — a minor UX concern for replay realism.
  - **L412:** `BUY_LIMIT` fill price uses `Math.min(askOpen, order.price)`. This means if the bar gaps above the order price, the fill is at the order price (correct for limit orders — you get a better price). However, this assumes the open price is the gap price; if the bar has a large gap-down then rallies, the actual fill logic may be overly optimistic.
  - **L443–446:** Pending order margin check uses `metrics.freeMargin < requiredMargin`. The `getMetrics()` call at L442 recomputes metrics from scratch including the just-updated balance. This is correct but potentially expensive if many pending orders exist, as each triggers a full `reduce` across all positions and closed trades.
  - **L450:** `this.balance = roundMoney(this.balance - commission)` — if commission is 0, this is a no-op rounding. Not a bug, but worth noting that the balance is re-rounded on every pending order fill, which is correct.
  - **L528–529:** `placeMarketOrder` calls `normalizeAndValidateVolume` and `validateSlTp` before checking margin. If volume validation throws, the SL/TP validation is skipped — this is correct ordering (fail fast), but the error message for volume might be less helpful to users than one that also mentions SL/TP issues.
  - **L627:** `modifyPosition` finds the position by ID using `findIndex`. If position IDs are not unique (unlikely given `nextSeq` incrementing), this could match the wrong position. The monotonically increasing `nextSeq` mitigates this.
  - **L633–638:** `modifyPosition` mutates the position in-place (`pos.sl = validated.sl`). Since `getPositions()` returns shallow copies, external consumers hold independent snapshots — this is correct. However, the mutation bypasses any potential observers or reactive systems that might track position changes.

- **Recommended Changes & Improvements:**
  - Add a `destroy()` or `dispose()` method to explicitly null out `positions`, `pendingOrders`, and `closedTrades` arrays on replay exit, enabling garbage collection and preventing accidental use-after-dispose.
  - In `computePnL` (L247–248), consider logging a warning when `closePrice <= 0` in `base_account` mode rather than silently returning 0, to aid debugging of upstream data issues.
  - Add a `reset()` method to reinitialize the broker to its initial state (balance, empty positions/pending/closed, reset peak equity and drawdown) rather than requiring construction of a new instance for replay restarts.
  - Consider adding an event emitter or callback mechanism (e.g., `onPositionClosed`, `onPendingFilled`) so the replay UI can react to broker state changes without polling.
  - In `getMetrics()` (L269–296), the repeated `reduce` calls across `positions` and `closedTrades` could be optimized by caching intermediate results if called frequently during high-volume simulation scenarios.
  - Add JSDoc comments to all public methods (`placeMarketOrder`, `placePendingOrder`, `modifyPosition`, `modifyPendingOrder`) documenting parameter schemas, thrown errors, and return types for better IDE integration.
  - Consider adding a maximum pending orders limit to prevent unbounded growth of `pendingOrders` in long simulation sessions.


---
<!-- chunk:m17-c020 in=5733 out=4908 verified=true -->

## `src/features/bar-replay/simulatedBroker.ts` (Lines 651–948 of 948)

- **Purpose:** This file slice implements the latter portion of the `SimulatedBroker` class, covering pending order modification/cancellation, position closing (partial and full), position doubling/reversing, runtime override patching, account reset, activity detection, and session summary generation. It is the core business-logic engine that simulates realistic trading behavior (margin, PnL, drawdown, commission tracking) for the RTX5 bar replay feature without connecting to any live broker API.

- **Why We Use It:** The `SimulatedBroker` provides a self-contained, deterministic trading simulation environment used during historical bar replay sessions. It enables users to practice strategies against recorded market data with realistic fill prices (bid/ask spread), margin calculations, commission deductions, and drawdown tracking. This abstraction isolates simulation logic from React Native UI components and allows thorough unit testing. Callers include the replay session controller and UI overlay components that display account metrics and session summaries.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–653:** Checks if the index `idx` into `this.pendingOrders` is negative (i.e., the order was not found via a prior `findIndex` call). Throws a descriptive error if the pending order doesn't exist, preventing silent no-ops on modify operations.

  - **L655:** Retrieves the pending order at index `idx` from the `pendingOrders` array.

  - **L656:** Computes the next price for the pending order. If `params.price` is explicitly provided (not `undefined`), rounds it using `this.roundPrice()` (which accounts for instrument tick size); otherwise retains the existing `order.price`. This allows partial modifications without requiring all parameters.

  - **L657–659:** Validates that the resulting price is finite and positive. Guards against `NaN`, `Infinity`, or zero/negative values that could corrupt simulation state.

  - **L661–662:** Computes next stop-loss and take-profit values, using the provided parameter if defined, otherwise falling back to the existing order's values. This supports partial modifications (e.g., change only TP without touching SL).

  - **L663:** Calls `this.validateSlTp(order.side, nextSl, nextTp)` to ensure the SL/TP are on the correct side of the entry price (e.g., SL below price for BUY, TP above for BUY). Returns an object with validated `sl` and `tp`.

  - **L665–667:** Mutates the pending order in-place with the new price, validated SL, and validated TP.

  - **L668:** Returns a shallow copy of the modified order using spread syntax to prevent external mutation of internal state.

  - **L671–676:** `cancelPendingOrder` method. Asserts trading is allowed via `assertTradingAllowed`. Captures the previous length, filters out the order by `orderId`, and returns `true` if the order was found and removed (length decreased), `false` otherwise. Uses immutable filter-then-reassign pattern for safety.

  - **L678–685:** `closePosition` method signature accepting a `positionId` and a params object with optional `volume`, required `isPlaying` flag, and optional `reason` (either `'manual'` or `'session_end'`). Returns a `SimulatedClosedTrade`.

  - **L686–687:** Defaults `reason` to `'manual'` if not provided. Passes `reason === 'session_end'` as a boolean flag to `assertTradingAllowed`, which likely permits closing during session-end even if live trading would be blocked.

  - **L688–690:** Guards against missing quote data — throws if `this.quote` is null, since close price depends on current bid/ask.

  - **L692–695:** Finds the position by `positionId` in `this.positions`. Throws if not found, preventing invalid close attempts.

  - **L698:** Determines the close price based on position side: BUY positions close at `bid`, SELL positions close at `ask`. This correctly simulates the counterparty spread.

  - **L700–701:** Initializes `closeVolume` to the full position volume and `isFullClose` to `true` as defaults.

  - **L703–728:** Handles partial close logic. If `params.volume` is provided:
    - L704–706: Validates the close volume is finite and positive.
    - L707–709: If the requested close volume is >= the full position volume (within tolerance), treats it as a full close.
    - L711–714: If the normalized (rounded to volume precision) close volume is still >= position volume, full close again.
    - L716–727: Otherwise calculates `remainingVolume` after subtracting close volume, using `toFixed` with `volumePrecision` to avoid floating-point artifacts. Validates that remaining volume won't fall below `this.snapshot.minVolume` (broker constraint). Sets `isFullClose = false` for partial closes.

  - **L730–736:** Calls `this.finalizePositionClose()` with position, close volume, close price, current timestamp, and reason. This presumably handles PnL calculation, commission computation, and trade record creation.

  - **L738–746:** If full close, splices the position out of the array entirely. Otherwise performs a partial close: reduces volume, reduces commission by the proportional trade commission (clamped to 0 minimum), recomputes margin, updates current price, and recalculates unrealized PnL.

  - **L748–750:** Calls `this.revaluePositions()` to refresh floating PnL on remaining positions, then `this.updateDrawdown()` to update peak equity and max drawdown tracking. Returns a copy of the trade record.

  - **L753–765:** `closeAllPositions` method. Asserts trading allowed, collects all position IDs, then iterates calling `closePosition` for each. Returns array of all closed trades. Note: uses a snapshot of IDs to avoid mutation-during-iteration issues.

  - **L767–780:** `doublePosition` method. Finds an existing position, then places a new market order with the same side, same volume, same SL/TP as the found position. Allows users to scale into additional positions.

  - **L782–796:** `reversePosition` method. Finds position, determines opposite side (BUY↔SELL), captures volume, closes the original position first, then opens a new position on the opposite side with the same volume. The close-before-open ensures proper PnL realization.

  - **L798–830:** `updateOverrides` method accepting a partial `ReplayBrokerOverrides` patch. Builds a `next` overrides object with validation:
    - L800–805: `initialBalance` must be finite and positive; uses `roundMoney()` for precision.
    - L806–813: `leverageOverride` must be finite and positive, or explicitly `null` to clear.
    - L814–821: `spreadPointsOverride` must be finite and >= 0; uses `Math.round()` for integer precision.
    - L822–829: `commissionPerLotOverride` must be finite and >= 0, or `null` to clear.

  - **L832–840:** Detects if `initialBalance` changed. If so, and there are no active positions or closed trades (pristine account state), resets balance, peak equity, and drawdown metrics to the new initial balance. This prevents resetting mid-session when it would create accounting inconsistencies.

  - **L842–848:** If a quote exists, recalculates the ask price based on bid + effective spread (which now incorporates any `spreadPointsOverride`), and updates the `spreadPoints` field.

  - **L850–853:** Iterates all open positions and recomputes margin using the potentially updated leverage override.

  - **L855–857:** Calls `revaluePositions()` and `updateDrawdown()` to reflect new margin/leverage in equity calculations. Returns current overrides via `getOverrides()`.

  - **L860–872:** `resetAccount` method. Optionally applies override patches first (L861–863). Clears all positions, pending orders, and closed trades. Resets balance to the override's initial balance, sets peak equity equal to balance, zeros out drawdown. Returns fresh metrics.

  - **L874–876:** `hasActivity()` returns true if there are any closed trades or open positions, useful for UI guards (e.g., confirming before reset).

  - **L878–946:** `buildSessionSummary` method constructs a comprehensive `ReplaySessionSummary` object:
    - L879–884: Gets current metrics, counts total trades, initializes win/loss counters and gross profit/loss accumulators.
    - L886–895: Iterates all closed trades, categorizes by PnL sign, accumulates gross profit and gross loss (absolute value for losses).
    - L897–898: Rounds gross profit and loss using `roundMoney()`.
    - L900–901: Calculates win rate percentage; handles zero-trades edge case by returning 0.
    - L903–910: Computes profit factor: `grossProfit/grossLoss` if losses exist, `Infinity` if only wins exist (no losses but has profits), `null` if no activity at all.
    - L912–915: Sums total commission across both closed trades and currently open positions (using `reduce`).
    - L917: Calculates net PnL as `equity - initialBalance`.
    - L918–921: Calculates return percentage; guards against division by zero.
    - L923–945: Constructs and returns the full summary object with all calculated fields, including symbol, timeframe, currency, balance metrics, trade statistics, and open position count at session exit.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure simulation engine with no network calls or external API dependencies.

- **Strengths:**
  - Comprehensive validation at every entry point (L657, L704, L719, L802-804) prevents invalid state transitions.
  - Tolerance-based comparisons (L707, L712) handle floating-point imprecision gracefully.
  - Shallow copy returns (L668, L750) prevent external mutation of internal broker state.
  - Partial close logic (L700–728) correctly handles broker minimum volume constraints.
  - The `closeAllPositions` snapshot pattern (L759) avoids mutation-during-iteration bugs.
  - Profit factor calculation (L903–910) handles edge cases (no losses, no activity) with appropriate special values.
  - Override propagation (L842–856) correctly cascades changes to all derived values (spread, margin, equity).

- **Issues, Bugs & Risks:**
  - L742: `pos.commission` is reduced by `trade.commission` using `Math.max(0, ...)` — but if `trade.commission` represents the full proportional commission for the closed portion, this assumes the remaining position's commission is also proportionally reduced. If commission is lot-proportional, this is correct; if it's per-trade-fixed, this would under-report commission.
  - L741: `toFixed(this.volumePrecision)` may produce unexpected results if `volumePrecision` is high and the difference introduces floating-point noise beyond expected precision.
  - L762: `closeAllPositions` calls `closePosition` in a loop, but if any close throws (e.g., minimum volume constraint), subsequent positions won't be closed. No try-catch or rollback mechanism.
  - L790: `reversePosition` closes the position first, then opens the opposite. If the new order fails (e.g., insufficient margin), the user loses the original position without a replacement — a potentially destructive edge case.
  - L835: The condition `this.closedTrades.length === 0` prevents balance reset when closed trades exist, but this means after any trade activity, changing `initialBalance` via overrides won't propagate to `this.balance` — potentially confusing for users who expect a fresh start after override change.
  - L907: `profitFactor` as `Number.POSITIVE_INFINITY` may cause serialization issues if the summary is sent over JSON (which doesn't support Infinity).
  - L716–718: The `remainingVolume` calculation uses `toFixed()` then `Number()` conversion which can introduce floating-point representation errors (e.g., `0.1 + 0.2` class issues) even after rounding.

- **Recommended Changes & Improvements:**
  - Add error handling in `closeAllPositions` to collect successful closes without aborting on partial failures, or wrap in try-catch with rollback.
  - Consider adding a `reversePosition` guard that pre-checks margin availability before closing the original position.
  - Replace `Number.POSITIVE_INFINITY` with a finite sentinel (e.g., `Infinity` represented as a string `'∞'` in serialization) or document the serialization constraint.
  - Add unit tests specifically for partial close volume edge cases near the minimum volume threshold.
  - Document the behavior when `updateOverrides` is called mid-session with an `initialBalance` change that differs from the current balance.

---

## `src/features/bar-replay/symbolMath.ts` (Lines 1–85 of 85)

- **Purpose:** A pure utility module providing symbol parsing, default override creation, and currency equivalence checking functions. It is designed to be shared between `simulatedBroker.ts` and `symbolSnapshotResolver.ts` without any React Native dependencies, enabling it to be used in both runtime and testing contexts.

- **Why We Use It:** This module encapsulates symbol parsing logic (extracting base/quote currency from trading pair strings) and default configuration values for the replay broker. By isolating these pure functions from the broker class and React Native, it becomes testable in isolation and reusable across multiple modules. The `KNOWN_ASSETS` registry enables smart parsing of cryptocurrency symbols (USDT, USDC, BTC, ETH) alongside traditional forex pairs.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–4:** JSDoc comment explaining the module's purpose: "Pure, zero-RN-dependency symbol & default-override helpers shared by `simulatedBroker.ts` and `symbolSnapshotResolver.ts`." This establishes the contract that this file must remain free of React Native imports.

  - **L6:** Imports the `ReplayBrokerOverrides` type from a sibling `types` module. This is a type-only import (using `import type`), ensuring no runtime dependency is introduced.

  - **L8–10:** Exports three default constants: `DEFAULT_REPLAY_INITIAL_BALANCE = 10_000` (standard simulation account size), `DEFAULT_REPLAY_SPREAD_POINTS = 10` (default spread in points), and `DEFAULT_REPLAY_LEVERAGE = 100` (default leverage ratio). These serve as fallback values when no overrides are provided.

  - **L12–27:** `KNOWN_ASSETS` constant array declared `as const` for type narrowing. Contains cryptocurrency symbols (`USDT`, `USDC`, `BTC`, `ETH`, `XAU`, `XAG`) and fiat currency codes (`USD`, `EUR`, `GBP`, `JPY`, `CHF`, `CAD`, `AUD`, `NZD`). This registry enables prioritized matching in symbol parsing (e.g., recognizing `USDTUSD` as base=USDT, quote=USD rather than base=USD, quote=TUSD).

  - **L29–50:** `createDefaultReplayOverrides` factory function accepting an optional partial overrides object and returning a complete `ReplayBrokerOverrides`:
    - L32–37: Validates `initialBalance` — must be finite, positive; falls back to `DEFAULT_REPLAY_INITIAL_BALANCE`.
    - L40–48: Constructs the full overrides object with `initialBalance`, `leverageOverride`, `spreadPointsOverride`, and `commissionPerLotOverride`. Each optional override uses the provided value if defined, otherwise `null` (meaning "use system default").
    - Note: The function does NOT apply defaults for leverage/spread/commission overrides — it only validates they exist, leaving `null` to mean "no override active."

  - **L52–74:** `parseSymbolBaseQuote` function that parses a trading symbol string into `{ base, quote }` components:
    - L53–56: Cleans the input by trimming, uppercasing, and stripping non-alphabetic characters (`/[^A-Z]/g`). This handles symbols like "EUR/USD" → "EURUSD" or "BTCUSDT" → "BTCUSDT".
    - L57: Returns `null` if the cleaned string is shorter than 6 characters (minimum expected pair length).
    - L59–68: Attempts to match against `KNOWN_ASSETS` using `startsWith`. This priority-based matching ensures crypto symbols like `USDT` are recognized before generic `USD`, preventing incorrect parses like base=US, quote=DT.
    - L70–73: Fallback parsing for unknown symbols — takes first 3 chars as base, chars 3–6 as quote. This is a generic fallback for symbols not in the known registry.

  - **L76–84:** `isCurrencyEquivalent` function comparing two currency strings:
    - L77–78: Trims and uppercases both inputs.
    - L79: Returns false if either input is empty.
    - L80: Returns true for exact matches.
    - L81–82: Implements bidirectional equivalence between `USD` and stablecoins (`USDT`, `USDC`). Both directions are checked, meaning `isCurrencyEquivalent('USD', 'USDT')` and `isCurrencyEquivalent('USDT', 'USD')` both return true.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure computation utility module with no network or external dependencies.

- **Strengths:**
  - L56: Robust input sanitization removes non-alpha characters before parsing, handling various symbol formats (with slashes, colons, etc.).
  - L59–68: Priority-based matching with `KNOWN_ASSETS` prevents common misparses like treating `USDT` as `USD` + trailing `T`.
  - L81–82: Bidirectional stablecoin equivalence handles real-world forex/crypto confusion (e.g., a USD-denominated account trading USDT pairs).
  - L1–4: Clear JSDoc documenting the module's constraints and consumers prevents accidental coupling.
  - `as const` on `KNOWN_ASSETS` enables TypeScript literal type inference for exhaustive checking.

- **Issues, Bugs & Risks:**
  - L57: The minimum length check of 6 characters means 3-letter symbols like "BTC" alone would be rejected. However, valid pairs like "BTCUSD" (6 chars) work. But "XAUUSD" (6 chars) works while "XAUUSDJPY" (9 chars) would incorrectly parse as base=XAU, quote=USD (ignoring JPY suffix). No validation that the entire string is consumed.
  - L70–73: The fallback parsing assumes all symbols are exactly 6 characters (3+3). Symbols like "BTCUSDT" would be parsed as base=BTC, quote=USDT only if matched by KNOWN_ASSETS; otherwise the generic fallback gives base=USD, quote=DT... wait no — L59 checks `startsWith` against KNOWN_ASSETS first. But if a new crypto asset appears that isn't in KNOWN_ASSETS (e.g., "SOL"), the fallback at L70–73 would give incorrect base/quote splits for 7+ character symbols.
  - L81–82: The function only handles `USD` ↔ `USDT`/`USDC` equivalence but doesn't handle other stablecoin pairs (e.g., `USDC` ↔ `USDT`). This may be intentional (USDT/USDC are technically different currencies) but could surprise users expecting crypto-to-crypto equivalence.
  - L32–37: `createDefaultReplayOverrides` does not round or clamp `initialBalance` — if a caller passes `10000.123456789`, it's accepted without precision normalization, unlike `simulatedBroker.ts` which uses `roundMoney()`.
  - L42: `leverageOverride` accepts any value if defined (including negative or zero), unlike `simulatedBroker.ts` L807–812 which validates finiteness and positivity. This inconsistency could allow invalid overrides to be created here and then fail validation downstream.

- **Recommended Changes & Improvements:**
  - Add validation that the entire symbol string is consumed after base/quote extraction (L68 should verify `rest.length === quote.length` to consume the full string).
  - Add validation in `createDefaultReplayOverrides` for `leverageOverride`, `spreadPointsOverride`, and `commissionPerLotOverride` to ensure consistency with `simulatedBroker.ts` validation rules.
  - Consider expanding stablecoin equivalence to include `USDT` ↔ `USDC` if business requirements support it.
  - Add a comment documenting the 3+3 character assumption in the fallback parser and what happens with unexpected symbol formats.
  - Consider adding an `isKnownSymbol` export that checks against `KNOWN_ASSETS` for external validation without performing full base/quote parsing.


---
<!-- chunk:m17-c021 in=6868 out=7566 verified=true -->

## `src/features/bar-replay/symbolSnapshotResolver.ts` (Lines 1–310 of 310)

- **Purpose:** This file resolves a fully-populated, immutable `ReplaySymbolSnapshot` object for the simulated paper-trading (bar replay) engine. It aggregates instrument metadata, live quotes, trading state, and live account state into a deterministic snapshot containing digits, tick size, contract size, volume constraints, spread points (via a 5-tier waterfall), commission, leverage, account currency, lot divisor, and an optional cross-quotes conversion rate. This snapshot is the canonical frozen specification consumed by the replay simulation loop so that instrument parameters never drift mid-replay.

- **Why We Use It:** The replay engine needs a single frozen contract that captures all instrument/account metadata at replay start. Without this, live data mutations (quote updates, account changes) would leak into replay simulation, causing non-reproducible behavior. The waterfall/fallback pattern (e.g., meta → rawMeta → overrides → inferred defaults) ensures robustness against partial or missing instrument metadata from varied broker API schemas. This is the bridge between heterogeneous broker metadata and the uniform contract expected by the simulation engine.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L8:** Module-level JSDoc block. Documents that this module produces an immutable snapshot of instrument & account metadata at replay start. Lists all fields captured: digits, tickSize, contractSize, minVolume, maxVolume, volumeStep, stopsLevel, spreadPoints (5-tier waterfall), commissionPerLot, leverage, accountCurrency, lotDivisor, quoteToAccountRate. This comment serves as a high-level contract specification.
  
  - **L10–L14:** Imports from external modules: `getCachedInstrumentMeta` from instruments API (line 10), `captureActiveBrokerSession` from active broker session state (line 11), `useLiveAccountState` from live account state (line 12), `useTradingState` from trading state (line 13), `getCurrentLiveQuoteSnapshot` from live quotes (line 14). These are the data sources for the snapshot resolution.
  
  - **L15–L22:** Imports from the local `symbolMath` module: `createDefaultReplayOverrides`, `DEFAULT_REPLAY_INITIAL_BALANCE`, `DEFAULT_REPLAY_LEVERAGE`, `DEFAULT_REPLAY_SPREAD_POINTS`, `isCurrencyEquivalent`, `parseSymbolBaseQuote`. These provide utility functions and constants for currency comparison, symbol parsing, and default values used in the waterfall logic.
  
  - **L23:** Type-only import of `ReplaySymbolSnapshot` from `./types`. This is the return type contract.
  
  - **L25–L32:** Re-export block. Passes through `createDefaultReplayOverrides`, constants, and utility functions from `symbolMath` so consumers of this module don't need to import from both files. This is a convenience re-export for callers like the replay engine initialization.
  
  - **L34–L40:** `inferDefaultContractSize` function. Given a symbol string, trims and uppercases it, then returns a hardcoded default contract size based on prefix matching: XAU/GOLD → 100, XAG/SILVER → 5000, BTC/ETH/SOL → 1, everything else → 100_000. This is a heuristic fallback for when the broker API doesn't provide `contractSize`. The underscore numeric separators improve readability.
  
  - **L42–L45:** `positiveFinite` utility. Takes `unknown`, coerces to `Number`, returns the number if finite and > 0, else `null`. Used throughout the waterfall chains to safely validate metadata values that may be undefined, null, NaN, negative, or zero.
  
  - **L47–L50:** `nonNegativeFinite` utility. Same as above but allows `>= 0` instead of `> 0`. Used for fields like `stopsLevel` and `commissionPerLot` where zero is a valid value.
  
  - **L52–L61:** `resolveSpreadPoints` function signature. Accepts a parameter object with `digits`, optional `tickBid`, `tickAsk`, `tickSpread`, `instBid`, `instAsk`, `explicitSpreadPoints`, and `genericSpread`. Returns a `number`.
  
  - **L62:** Computes `pointSize = 10 ** -params.digits`. This is the value of a single point (e.g., for 5-digit FX, pointSize = 0.00001).
  
  - **L64–L74:** **Tier 1** — Live tick (ask - bid) / pointSize. Checks all four tick/ask values are non-null/undefined and bid > 0 and ask >= bid before computing. Returns `Math.max(0, Math.round(...))`. This is the highest-priority source: real-time tick data.
  
  - **L76–L86:** **Tier 2** — Instrument bid/ask. Same null-check pattern for `instBid` and `instAsk`. Computes spread in points the same way. This covers cases where instrument metadata has bid/ask but live ticks haven't arrived yet.
  
  - **L88–L91:** **Tier 3** — Explicit `spreadPoints` field. Uses the pre-computed spread points directly if provided and non-null/undefined.
  
  - **L93–L100:** **Tier 4** — Generic `spread` field. If `genericSpread` is exactly 0, returns 0. If digits > 0 and genericSpread < 1 and is non-integer, divides by pointSize (interpreting it as a price-unit spread). Otherwise rounds directly (interpreting it as already in points). This handles broker APIs that express spread inconsistently.
  
  - **L102–L105:** **Tier 5** — `tick.spread` in price units. Divides by `pointSize`. This is the lowest-priority live data source.
  
  - **L107–L108:** Default fallback returns `DEFAULT_REPLAY_SPREAD_POINTS` (imported constant) when no source provides a spread.
  
  - **L111–L132:** `lookupQuoteBid` function. Given a symbol name and a quotes map, attempts three strategies: (1) direct uppercase key lookup (L115–L119), (2) live quote snapshot for that symbol (L120–L123), (3) fuzzy prefix match by stripping non-alpha characters from keys and checking `startsWith` (L124–L130). This handles broker APIs that use variant symbol naming (e.g., "EUR.USD" vs "EURUSD").
  
  - **L134–L162:** `resolveCrossQuoteToAccountRate` function. For FX crosses (e.g., symbol is GBPUSD but account is in EUR), resolves the conversion rate. First parses symbol into base/quote components (L139). If quote or base matches account currency, returns `undefined` (no conversion needed, L142–L147). Then tries direct pair like `{quote}{accountCurrency}` (e.g., "EURUSD") via `lookupQuoteBid` (L150–L153). Falls back to inverse pair `{accountCurrency}{quote}` (e.g., "USDEUR") with reciprocal (L156–L159). Returns `undefined` if no conversion path exists.
  
  - **L164–L170:** `ResolveReplaySymbolSnapshotOverrides` interface. Defines optional fields that callers can use to override resolved values: `digits`, `contractSize`, `spreadPoints`, `leverage`, `accountCurrency`. This allows test harnesses or user-configured overrides.
  
  - **L172–L175:** `resolveReplaySymbolSnapshot` function signature. Takes `symbol` string and optional `fallbackOverrides`. Returns a `ReplaySymbolSnapshot`.
  
  - **L176–L184:** Data source assembly: trims symbol, captures active broker session (L177), extracts cache namespace (L178), fetches cached instrument metadata (L180), gets live quote snapshot (L181), gets trading quotes from Zustand state (L182–L183), gets live account state (L184). This is the waterfall candidate gathering phase.
  
  - **L186:** Casts `meta` to `Record<string, unknown>` as `rawMeta` for accessing snake_case fields from broker APIs that use non-standard naming conventions.
  
  - **L188–L195:** **Digits resolution waterfall:** meta?.digits → (if 0, use 0) → liveQuote?.digits → fallbackQuote?.digits → fallbackOverrides?.digits → default 5. Clamps result to [0, 12] with `Math.floor`. The `meta?.digits === 0` check on L190 is interesting — it catches the case where `positiveFinite` returns null for digits=0 (since 0 is not > 0), but zero-digit instruments (like JPY pairs) need digits=0 to be valid. However, this creates a subtle issue: `positiveFinite(meta?.digits)` at line 189 will return null if `meta.digits` is 0, so the `??` on line 190 will always evaluate the right side. Actually, `positiveFinite(0)` returns `null` because `0 > 0` is false. Then `(meta?.digits === 0 ? 0 : null)` evaluates to 0, which means zero-digit instruments work correctly. This is a deliberate design.
  
  - **L197:** `pointSize = Number((10 ** -digits).toFixed(digits))`. The `.toFixed(digits)` prevents floating-point artifacts from the exponentiation.
  
  - **L198–L203:** **TickSize waterfall:** meta?.tickSize → meta?.point → rawMeta.point_size → rawMeta.tick_size → pointSize default. Checks both camelCase and snake_case API conventions.
  
  - **L205–L210:** **ContractSize waterfall:** meta?.contractSize → rawMeta.contract_size → rawMeta.trade_contract_size → fallbackOverrides?.contractSize → inferred from symbol prefix (L34–L40).
  
  - **L212–L217:** **VolumeStep waterfall:** meta?.stepVolume → rawMeta.volume_step → rawMeta.volumeStep → rawMeta.lot_step → default 0.01.
  
  - **L219–L223:** **MinVolume waterfall:** meta?.minVolume → rawMeta.min_volume → rawMeta.volume_min → volumeStep (min volume defaults to step).
  
  - **L225–L229:** **MaxVolume waterfall:** meta?.maxVolume → rawMeta.max_volume → rawMeta.volume_max → `undefined`. Unlike other fields, maxVolume can legitimately be undefined (broker may not enforce a maximum).
  
  - **L231–L235:** **StopsLevel waterfall:** meta?.stopsLevel → rawMeta.stops_level → rawMeta.trade_stops_level → default 0. Uses `nonNegativeFinite` since 0 stops level is valid (meaning no distance restriction).
  
  - **L237–L241:** **CommissionPerLot waterfall:** meta?.commission → rawMeta.commissionPerLot → rawMeta.commission_per_lot → default 0.
  
  - **L243–L246:** **Leverage waterfall:** account.leverage (from live account state) → fallbackOverrides?.leverage → DEFAULT_REPLAY_LEVERAGE. Note: uses `positiveFinite(account.leverage)` which could return null if leverage is undefined, falling through to the next option.
  
  - **L248–L253:** **AccountCurrency waterfall:** account.currency (trimmed, uppercased, if non-empty string) → fallbackOverrides?.accountCurrency (trimmed, uppercased) → default 'USD'. Uses complex conditional with `??` chaining.
  
  - **L255–L256:** **LotDivisor waterfall:** rawMeta.lotDivisor → rawMeta.lot_divisor → default 1. This field appears to be specific to certain broker APIs.
  
  - **L258–L271:** Quote-related fields extraction: tickBid/tickAsk from liveQuote or fallbackQuote (L258–L259), tickSpread with type assertion to `Record<string, unknown>` for accessing non-standard `spread` field (L260–L263), instBid/instAsk from rawMeta (L264–L265), explicitSpreadPoints from four possible snake_case/camelCase names (L266–L270), genericSpread from meta?.spread or rawMeta.spread (L271).
  
  - **L273–L285:** **SpreadPoints resolution:** If `fallbackOverrides?.spreadPoints` is defined, use it directly (Math.max(0, Math.round(...))). Otherwise, delegate to `resolveSpreadPoints()` waterfall (L276–L285). This means overrides completely bypass the waterfall, which is intentional for test/user override scenarios.
  
  - **L287–L291:** Cross-quote rate resolution using `resolveCrossQuoteToAccountRate` with normalized symbol, account currency, and trading quotes map.
  
  - **L293–L309:** Return object construction. Assembles all resolved fields into a `ReplaySymbolSnapshot` object. Line 307 conditionally includes `quoteToAccountRate` only if it's not undefined, using spread operator pattern to avoid including a key with `undefined` value.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `getCachedInstrumentMeta(normalizedSymbol, cacheNamespace)` — likely calls a REST API endpoint for instrument metadata retrieval (e.g., `GET /instruments/{symbol}`). The response is expected to contain fields like `digits`, `tickSize`, `contractSize`, `stepVolume`, `minVolume`, `maxVolume`, `stopsLevel`, `commission`, `spread`, `bid`, `ask`, `spreadPoints`, `lotDivisor` in various naming conventions (camelCase and snake_case).
  - `getCurrentLiveQuoteSnapshot(normalizedSymbol)` — likely backed by a WebSocket subscription for live tick data containing `bid`, `ask`, `digits`, `spread` fields.
  - `useTradingState.getState().quotes` — Zustand store populated by WebSocket quote streams.
  - `useLiveAccountState.getState()` — Zustand store with account metadata: `leverage`, `currency`.
  - `captureActiveBrokerSession()` — captures the current broker session context including `session.cacheNamespace`.
  - No direct REST URL strings in this file slice; all API calls are abstracted through imported functions.

- **Strengths:**
  - **L52–L109:** Excellent 5-tier waterfall for spread resolution handles the extreme heterogeneity of broker APIs gracefully.
  - **L34–L40:** Prefix-based contract size inference provides reasonable defaults for major asset classes.
  - **L134–L162:** Cross-quote rate resolution handles both direct and inverse FX pairs, critical for multi-currency account support.
  - **L42–L50:** `positiveFinite`/`nonNegativeFinite` utilities provide clean separation of concerns for numeric validation.
  - **L307:** Conditional spread of `quoteToAccountRate` avoids serializing undefined properties, keeping the snapshot clean.
  - **L111–L132:** Fuzzy prefix matching in `lookupQuoteBid` handles real-world symbol naming inconsistencies (e.g., "EUR.USD" vs "EURUSD").

- **Issues, Bugs & Risks:**
  - **L189–L190:** The `digits` waterfall has a subtle operator precedence concern. `positiveFinite(meta?.digits)` returns null when digits is 0 (since 0 > 0 is false). The expression `(meta?.digits === 0 ? 0 : null)` handles this correctly, but if `positiveFinite` were ever refactored to accept 0, the cascade would break. A more robust pattern would use explicit `!== undefined && !== null` checks.
  - **L229:** `maxVolume` can be `undefined` in the returned snapshot. If downstream consumers assume it's always a number, this could cause unexpected behavior in volume validation logic.
  - **L244:** `positiveFinite(account.leverage)` — if `account` is from a Zustand store that hasn't been initialized, `account.leverage` could be undefined. The fallback chain handles this, but the caller must ensure `useLiveAccountState` is properly initialized before calling this function.
  - **L260–L263:** Type assertion `(liveQuote as Record<string, unknown> | undefined)?.spread` is unsafe — if `liveQuote` is a typed object without a `spread` property, this silently returns `undefined` rather than failing. This is intentional for flexibility but could mask missing data.
  - **L150:** `resolveCrossQuoteToAccountRate` constructs symbol names like `${parsed.quote}${accountCurrency}` — if `parsed.quote` is "USD" and `accountCurrency` is "USD", this produces "USDUSD" which is likely not a valid instrument. However, the early return on L143–L147 should catch this case since `isCurrencyEquivalent(parsed.quote, accountCurrency)` would be true.
  - **L124–L130:** The fuzzy prefix matching in `lookupQuoteBid` could match unintended symbols. For example, searching for "GBP" could match "GBPUSD" but also "GBPJPY" — whichever appears first in iteration order. This is a potential source of incorrect bid prices.

- **Recommended Changes & Improvements:**
  1. **L189–L190:** Consider using `nonNegativeFinite` instead of `positiveFinite` for digits, since 0 is a valid digit count for JPY pairs. The special-case handling works but is fragile.
  2. **L229:** Add explicit documentation or a type guard for `maxVolume` being potentially undefined, or always provide a reasonable upper bound.
  3. **L124–L130:** Add a comment clarifying the expected iteration order behavior of the fuzzy match, or use a more specific matching strategy (e.g., exact match after stripping separators).
  4. Consider adding input validation at the top of `resolveReplaySymbolSnapshot` to assert that `symbol` is non-empty and matches expected patterns.
  5. Consider memoizing the result per (symbol, accountCurrency) pair to avoid redundant waterfall computations during replay iterations.

---

## `src/features/bar-replay/timeframeBoundary.ts` (Lines 1–145 of 145)

- **Purpose:** This file provides pure UTC timeframe boundary alignment for all 21 RTX5 timeframes (M1 through MN). It defines the mapping from timeframe labels to seconds, normalizes raw timeframe strings (including aliases like "1M" → "M1", "1MO"/"MN1" → "MN"), and computes period start/close times for W1 (weekly) and MN (monthly) using exact calendar boundaries rather than fixed-duration arithmetic.

- **Why We Use It:** The bar replay engine needs deterministic boundary alignment to correctly segment historical data into bars. The W1 alignment to UTC Monday (not Thursday epoch) and MN alignment to exact calendar months (not 30-day chunks) ensure parity with the RTX5 Web Terminal's bar construction logic. This is a pure utility module with no side effects, making it easily testable and reusable.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L9:** Module-level JSDoc. Documents parity rules with RTX5 Web Terminal: W1 aligns to UTC Monday 00:00:00 (not Unix Thursday epoch), MN aligns to 1st of UTC month with exact calendar-month close, M1..D1 use floor division arithmetic. This comment establishes the engineering contract.

  - **L11:** Type-only import of `ReplayTimeframe` from `./types`. This is the union type of all valid timeframe labels.

  - **L13–L35:** `TIMEFRAME_SECONDS` constant. A `Readonly<Record<ReplayTimeframe, number>>` mapping each timeframe label to its duration in seconds. M1=60, M2=120, M3=180, M4=240, M5=300, M6=360, M10=600, M12=720, M15=900, M20=1200, M30=1800, H1=3600, H2=7200, H3=10800, H4=14400, H6=21600, H8=28800, H12=43200, D1=86400, W1=604800, MN=2592000. Line 34 has a critical comment: "Nominal 30d; actual MN close uses exact calendar-month boundaries." The underscore numeric separators improve readability for larger values.

  - **L37–L39:** `ALL_REPLAY_TIMEFRAMES` constant. Derived from `Object.keys(TIMEFRAME_SECONDS)` cast to `ReplayTimeframe[]`. This provides a complete list of all valid timeframe labels for enumeration and UI rendering.

  - **L41–L45:** `TimeframePeriodSeconds` interface. Defines the return shape: `startTime` (number), `closeTime` (number), `durationSeconds` (number). This is the contract returned by `getTimeframePeriodSeconds`.

  - **L47:** `WEEK_SECONDS = 604_800`. Named constant for one week in seconds, used in W1 boundary calculation.

  - **L49–L85:** `normalizeReplayTimeframe` function. Takes `unknown` raw input, returns `ReplayTimeframe | null`.
    - **L50:** Type guard: if not a string, return null.
    - **L51:** Trims and uppercases the input for case-insensitive matching.
    - **L52:** If trimmed result is empty, return null.
    - **L53:** Special case: "MN1", "1MO", or ("1M" AND original `raw.trim()` is exactly "1M" without uppercase normalization) → returns "MN". Wait — this logic is questionable. The condition is `trimmed === 'MN1' || trimmed === '1MO' || trimmed === '1M' && raw.trim() === '1M'`. Due to operator precedence, this is `(trimmed === 'MN1') || (trimmed === '1MO') || (trimmed === '1M' && raw.trim() === '1M')`. The last condition checks if the *original* raw input (before toUpperCase) is exactly "1M". This means lowercase "1m" would NOT match this branch — it would fall through to the aliasMap. This is intentional: "1M" (uppercase) is ambiguous (could mean 1 minute or 1 month), so only exact-match "1M" maps to MN. But wait, actually the logic seems backwards — normally "1M" should map to M1 (1 minute) in most trading contexts, and "1MO" or "MN1" should map to MN. Let me re-read... Actually, looking at L57, `aliasMap` has `'1M': 'M1'`, so the aliasMap would map "1M" to M1. The special case on L53 would catch "1M" and return "MN" *before* reaching the aliasMap. This means "1M" always maps to "MN" (month), not "M1" (minute). This is a **bug** — the condition `trimmed === '1M' && raw.trim() === '1M'` would match the input "1M" (trimmed and uppercased) only if the original raw.trim() is also "1M", which is always true since raw.trim() === "1M" when trimmed === "1M". Actually wait — if `raw = "1m"`, then `trimmed = "1M"` (uppercase), and `raw.trim() = "1m"`, so `trimmed === '1M' && raw.trim() === '1M'` would be `true && false` = false. So "1m" would NOT match this branch. But "1M" (exact uppercase) would match and return "MN". This means the function treats "1M" as "1 Month" but "1m" as... let's check: it would fall through to L78, and if "1M" is in TIMEFRAME_SECONDS... M1 is in TIMEFRAME_SECONDS, but "1M" is not — so L78 would return false, then L82 checks `lower === '1mo'` etc — "1m" doesn't match. Then L83 checks `aliasMap[trimmed]` = `aliasMap["1M"]` = "M1". So "1m" maps to M1 (1 minute) and "1M" maps to MN (1 month). This is actually intentional but extremely confusing — it relies on the original raw casing to disambiguate, which is fragile.
    - **L56–L77:** `aliasMap` for standard abbreviation mapping: "1M"→"M1", "2M"→"M2", ..., "1H"→"H1", "1D"→"D1", "1W"→"W1". Note that "1M" in the aliasMap would only be reached if L53's condition fails (i.e., raw.trim() !== '1M', meaning raw was lowercase '1m' or had extra whitespace).
    - **L78–L80:** Checks if trimmed string is a valid key in TIMEFRAME_SECONDS (e.g., "M1", "H4", "D1"). Returns cast to ReplayTimeframe.
    - **L81–L82:** Handles lowercase variants: "1mo", "mn1", "mn" → "MN". This provides additional flexibility for user input.
    - **L83–L84:** Falls back to aliasMap lookup with trimmed value. Returns mapped result or null.
    - **L53 Bug Analysis (revisited):** The expression `trimmed === '1M' && raw.trim() === '1M'` is always true when `trimmed === '1M'` AND the original input trimmed is exactly "1M" (not " 1M  " or "1m"). This means only the exact string "1M" (no whitespace) maps to MN. But if someone passes " 1M " (with spaces), `trimmed` is "1M" but `raw.trim()` is "1M" (after trim), so it would still match. Wait — `raw.trim()` strips whitespace, so `" 1M ".trim() === "1M"` is true. So the condition is: trimmed === '1M' AND raw.trim() === '1M'. Since `trimmed = raw.trim().toUpperCase()`, if raw.trim() is "1M", then trimmed is "1M" (already uppercase). If raw.trim() is "1m", then trimmed is "1M" but raw.trim() is "1m" which !== "1M". So the disambiguation only works for exact case preservation. This is a **design fragility** — different callers might normalize differently.

  - **L87–L136:** `getTimeframePeriodSeconds` function. Takes `timestampSeconds`, `timeframe`, optional `boundaryOffsetSeconds`. Returns `TimeframePeriodSeconds`.
    - **L92:** `safeTs = Math.floor(Number(timestampSeconds))` — coerces to number and floors.
    - **L93:** `offset = Number.isFinite(boundaryOffsetSeconds) ? Math.trunc(boundaryOffsetSeconds) : 0` — validates offset is finite.
    - **L95–L109:** **W1 (Weekly) handling:** Shifts timestamp by offset (L96), creates Date object (L97), computes `daysSinceMonday = (d.getUTCDay() + 6) % 7` (L98, converts Sunday=0..Saturday=6 to Mon=0..Sun=6), calculates start as `Date.UTC(year, month, date - daysSinceMonday)` (L99–L101), divides by 1000 for seconds. Subtracts offset from start and computes close as start + WEEK_SECONDS (L102–L103).
    - **L111–L125:** **MN (Monthly) handling:** Similar shift pattern (L112–L113), extracts year/month (L114–L115), computes start as 1st of month (L116), close as 1st of next month using `Date.UTC(year, month + 1, 1)` which correctly handles month/year rollover (L117). Subtracts offset from both (L118–L119). Duration is `closeTime - startTime` (L123) which correctly gives exact calendar month length (28/29/30/31 days).
    - **L127–L135:** **Generic (M1..D1) handling:** Uses floor division: `startTime = Math.floor(shifted / tfSec) * tfSec - offset` (L129), `closeTime = startTime + tfSec` (L130). This is the standard epoch-aligned calculation for sub-daily timeframes.

  - **L138–L144:** `alignTimeframeBoundarySeconds` convenience function. Delegates to `getTimeframePeriodSeconds` and returns only `startTime`. This provides a simpler API for callers who only need the boundary timestamp, not the full period.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure computation module with no network calls or external dependencies beyond the `ReplayTimeframe` type.

- **Strengths:**
  - **L13–L35:** Complete, well-documented mapping of all 21 timeframes with clear numeric constants.
  - **L95–L109:** W1 correctly aligns to UTC Monday (not Thursday epoch boundary), matching RTX5 Web Terminal behavior.
  - **L111–L125:** MN uses exact calendar month boundaries via `Date.UTC(year, month + 1, 1)`, correctly handling leap years and varying month lengths.
  - **L49–L85:** Robust normalization with multiple alias paths supports user input flexibility.
  - **L92–L93:** Input sanitization with `Math.floor(Number(...))` and `Math.trunc(...)` prevents NaN/Infinity propagation.
  - **L138–L144:** Clean delegation pattern for the simpler `alignTimeframeBoundarySeconds` API.

- **Issues, Bugs & Risks:**
  - **L53:** The "1M" → "MN" disambiguation logic (`trimmed === '1M' && raw.trim() === '1M'`) is extremely fragile. It relies on the caller passing the exact string "1M" without any preprocessing. If a caller uppercases the input before calling this function, the distinction between "1M" (month) and "1m" (minute) is lost. This is a **latent bug** that could cause incorrect timeframe resolution in production.
  - **L34:** The comment "Nominal 30d" for MN=2_592_000 seconds is slightly misleading — 2,592,000 seconds is exactly 30 days, but actual monthly boundaries can be 28–31 days. The comment does clarify that actual MN uses calendar boundaries, but the constant value could confuse developers who assume it's used for duration calculation.
  - **L78:** `Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, trimmed)` is correct for checking own properties, but since `TIMEFRAME_SECONDS` is a plain object literal, this is safe. However, if `TIMEFRAME_SECONDS` were ever refactored to use a class instance or prototype-modified object, this pattern would need maintenance.
  - **L98:** `(d.getUTCDay() + 6) % 7` — this correctly maps Sunday(0)→6, Monday(1)→0, ..., Saturday(6)→5. But the comment says "Mon=0 .. Sun=6" which is correct. No issue here.
  - **L93:** If `boundaryOffsetSeconds` is NaN, `Number.isFinite(NaN)` returns false, so offset defaults to 0. This is correct defensive behavior.

- **Recommended Changes & Improvements:**
  1. **L53:** Replace the fragile case-sensitive "1M" disambiguation with an explicit parameter or configuration flag. For example, accept a `monthAlias: boolean` parameter or use a dedicated function name like `normalizeMonthlyTimeframe` vs `normalizeMinuteTimeframe`.
  2. **L34:** Change the comment to: `// Nominal 30 days for reference; actual MN period uses exact calendar-month boundaries via getTimeframePeriodSeconds()`.
  3. Consider adding unit test assertions for edge cases: timestamps at exact boundaries, leap year February, year-end transitions, and the "1M" vs "1m" disambiguation.
  4. Add JSDoc to `getTimeframePeriodSeconds` documenting the `boundaryOffsetSeconds` parameter's purpose (broker-specific boundary offset) and expected units.
  5. Consider whether `MN: 2_592_000` is ever used as an actual duration or only as a sentinel. If only the latter, add a comment explaining it's never used in floor-division calculations.


---
<!-- chunk:m17-c022 in=4264 out=5910 verified=true -->

## `src/features/bar-replay/types.ts` (Lines 1–293 of 293)

- **Purpose:** This file defines the complete TypeScript type system for the Bar Replay feature and the Phase-2 Simulated Paper Trading subsystem within RTX5. It is a pure-TypeScript contract file with zero DOM or native dependencies, making it safe for both Hermes (React Native runtime) and Node.js (test runner / SSR). It models candles, replay state machines, speed options, simulated broker orders/positions/closed trades, account metrics, session summaries, price quotes, history fetch contracts, chart adapter interfaces, and the batch update payload structure.

- **Why We Use It:** Centralizing all replay and simulated-trading types in a single file ensures: (1) a single source of truth for all consumer modules (UI components, replay engine, simulated broker, bridge layers); (2) compile-time safety across the replay lifecycle (candle streaming → chart rendering → simulated order execution → session summary); (3) Hermes/Node compatibility since there are zero runtime imports—only type declarations and a single `const` array; (4) clear contracts between the chart adapter (presentation) and the replay/broker logic (domain), enabling independent evolution of charting libraries vs. simulation logic.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–4:** File-level JSDoc comment. Declares this file as the "Core Bar Replay & Phase-2 Simulated Paper Trading TypeScript contracts." Explicitly states the file is "Pure TypeScript (zero DOM / native dependencies — Hermes & Node safe)." This documents the runtime constraint: the file must never import platform-specific modules.

  - **L6–27:** `ReplayTimeframe` — A union type of string literals representing all supported replay timeframes. Covers minute candles (M1–M30), hourly candles (H1–H12), daily (D1), weekly (W1), and monthly (MN). The `MN` value at L27 uses the "monthly" abbreviation distinct from the numeric-minute prefix `M` + number, preventing ambiguity. The exhaustive union allows TypeScript to catch invalid timeframe strings at compile time.

  - **L29–35:** `ReplayChartType` — Union type for chart rendering modes: `candlestick`, `bar`, `line`, `area`, `hollow_candlestick`, and `heikin_ashi`. These cover standard OHLC visualizations plus advanced trading chart styles. The `hollow_candlestick` variant is typically used for Heikin-Ashi-style coloring conventions; the separate `heikin_ashi` entry represents a distinct chart that transforms OHLC values before rendering.

  - **L37–48:** `ReplayCandle` — The core OHLCV candle data structure. `time` (L39) is "Integer Unix seconds (start of candle bucket)" per the JSDoc comment—this is a critical contract assumption: all candle timestamps are integer seconds, not milliseconds, aligning with most trading data feeds. `open`/`high`/`low`/`close` (L40–43) are standard price fields. `volume` (L44) is required. `tickVolume` (L45) and `realVolume` (L46) are optional, supporting platforms that provide tick-level volume alongside standard volume. `closed` (L47) is optional boolean indicating whether the candle has finalized (vs. still forming), essential for incremental streaming where the latest candle may be incomplete.

  - **L50–58:** `ReplayStatus` — Union type modeling the replay state machine states: `idle` → `selecting` → `ready` → `playing` ↔ `paused` → `buffering` → `ended` → `error`. The `buffering` state handles loading intermediate data during step operations. `error` provides a terminal failure state. This is a finite state machine type that ensures only valid status transitions are possible in consumer code.

  - **L60:** `ReplaySpeed` — A numeric literal union type constraining valid playback speeds to exactly 9 values: 0.1x, 0.25x, 0.5x, 1x, 2x, 3x, 5x, 10x, 30x. This is stricter than a generic `number` type, preventing accidental invalid speed assignments at compile time.

  - **L62–72:** `REPLAY_SPEED_OPTIONS` — A `readonly` array constant enumerating the same speed values from the `ReplaySpeed` type, cast `as const` to preserve the literal type inference. This is a runtime companion to the type, likely used for UI select/picker components. The `readonly` + `as const` pattern prevents mutation while maintaining type narrowing.

  - **L74–83:** `ReplayUpdateInterval` — Union type for the replay's data granularity/update frequency. `'auto'` allows the engine to determine the appropriate interval automatically. The other values (M1 through D1) represent fixed timeframes for candle bucketing during replay. This is distinct from `ReplayTimeframe`—it controls the data aggregation interval, not the chart timeframe.

  - **L85:** `ReplayStartMode` — Union type: `'bar'` (start from a specific bar index), `'date'` (start from a specific date), `'first-available'` (begin from earliest data), `'random'` (random starting point for variety). This models the user's choice of how to begin a replay session.

  - **L87:** `ReplayBaseTimeframe` — A restricted union of only `'M1' | 'D1'`. This represents the fundamental timeframe granularity used for fetching/aggregating data, narrower than `ReplayTimeframe` which supports many more values. It constrains which base data can be fetched.

  - **L89–99:** `ReplaySavedSession` — Interface for persisting a replay session so users can resume later. `version: 1` (L90) enables schema migration/versioning. `symbol` (L91) is the trading instrument. `timeframe` (L92) uses the full `ReplayTimeframe` type. `cursorSec` (L93) stores the current playback position in Unix seconds. `status` (L94) is restricted to `'paused' | 'ready'` (not `'playing'` or `'error'`), meaning sessions are only saved in safe/stable states. `speed` (L95) uses `ReplaySpeed`. `updateInterval` (L96) uses `ReplayUpdateInterval`. `autoSelectInterval` (L97) is boolean for auto-scaling behavior. `savedAtMs` (L98) is a timestamp in milliseconds for the save event itself (distinct from `cursorSec`).

  - **L101–106:** `ReplayNotice` — Interface for user-facing notifications within the replay UI. `id` (L102) is a numeric identifier for deduplication/tracking. `kind` (L103) is `'info' | 'warning' | 'error'`. `message` (L104) is the display text. `placement` (L105) is optional with values `'top' | 'bottom-left'`, allowing positioning flexibility in the overlay UI.

  - **L108–123:** `ReplaySymbolSnapshot` — Interface capturing all symbol/instrument properties needed for simulated trading calculations. `symbol` (L109) is the ticker. `digits` (L110) is price precision. `tickSize` (L111) is minimum price increment. `contractSize` (L112) is the multiplier for lot-to-pip calculations. `minVolume`/`maxVolume` (L113–114) define volume constraints; `maxVolume` is explicitly `number | undefined` acknowledging some symbols may have no maximum. `volumeStep` (L115) is the minimum volume increment. `stopsLevel` (L116) is the minimum distance for SL/TP placement. `spreadPoints` (L117) is the broker spread. `commissionPerLot` (L118) is per-lot fee. `leverage` (L119) is the account leverage ratio. `accountCurrency` (L120) is the account's base currency. `lotDivisor` (L121) normalizes lot sizes. `quoteToAccountRate` (L122) is optional exchange rate when quote currency differs from account currency.

  - **L125–130:** `ReplayBrokerOverrides` — Interface for customizing broker parameters in simulation mode. `initialBalance` (L126) sets starting funds. `leverageOverride`, `spreadPointsOverride`, `commissionPerLotOverride` (L127–129) are nullable, meaning `null` means "use the real broker's value" while a number means "override with this simulated value." This enables users to simulate different broker conditions.

  - **L132:** `SimulatedSide` — Union type `'BUY' | 'SELL'` for trade direction in simulated orders.

  - **L134–138:** `SimulatedPendingOrderType` — Union type of pending order types: `BUY_LIMIT`, `SELL_LIMIT`, `BUY_STOP`, `SELL_STOP`. This covers the four standard pending order types in trading platforms, enabling limit and stop entry orders in the simulation.

  - **L140–155:** `SimulatedPosition` — Interface for an open simulated trading position. `id` (L141) is a unique string identifier. `symbol` (L142) is the instrument. `side` (L143) uses `SimulatedSide`. `volume` (L144) is the position size in lots. `openPrice` (L145) is the entry price. `currentPrice` (L146) is the latest market price (for P&L calculation). `openTimeSec` (L147) is the open timestamp in Unix seconds. `sl` (L148) and `tp` (L149) are nullable stop-loss/take-profit levels. `commission` (L150) is the paid commission. `unrealizedPnL` (L151) is the current floating profit/loss. `margin` (L152) is the margin reserved for this position. `digits` (L153) is price precision for display. `contractSize` (L154) is the lot multiplier for P&L computation.

  - **L157–168:** `SimulatedPendingOrder` — Interface for a pending (untriggered) order. `id` (L158) is unique identifier. `symbol` (L159) is the instrument. `type` (L160) uses `SimulatedPendingOrderType`. `side` (L161) is `SimulatedSide`. `volume` (L162) is lot size. `price` (L163) is the trigger price. `sl` (L164) and `tp` (L165) are nullable risk management levels. `createdTimeSec` (L166) is when the order was placed (Unix seconds). `digits` (L167) is price precision for display. Note: unlike `SimulatedPosition`, pending orders have no `unrealizedPnL` or `margin` since they haven't been filled.

  - **L170–184:** `SimulatedClosedTrade` — Interface for a completed trade record. `id` (L171) is unique identifier. `positionId` (L172) links back to the originating `SimulatedPosition`. `symbol` (L173) is the instrument. `side` (L174) is `SimulatedSide`. `volume` (L175) is lot size. `openPrice` (L176) is the entry price. `closePrice` (L177) is the exit price. `openTimeSec` (L178) is the original open time. `closeTimeSec` (L179) is when the trade closed. `closeReason` (L180) is `'manual' | 'sl' | 'tp' | 'session_end'` — a critical enum tracking why the trade was closed (user action, stop-loss hit, take-profit hit, or replay session termination). `commission` (L181) is the fee paid. `realizedPnL` (L182) is the final profit/loss. `digits` (L183) is price precision for display.

  - **L186–199:** `SimulatedAccountMetrics` — Interface for aggregate account state in simulation. `currency` (L187) is the account currency. `initialBalance` (L188) is the starting capital. `balance` (L189) is current realized balance. `equity` (L190) is balance + unrealized P&L. `margin` (L191) is total margin used. `freeMargin` (L192) is available margin. `marginLevel` (L193) is `number | null` — null when no positions are open (avoids division by zero). `floatingPnL` (L194) is total unrealized profit. `realizedPnL` (L195) is total realized profit. `peakEquity` (L196) is the highest equity reached (for drawdown calculation). `maxDrawdown` (L197) is the maximum peak-to-trough decline. `maxDrawdownPercent` (L198) is drawdown as percentage of peak equity.

  - **L201–223:** `ReplaySessionSummary` — Interface for the final summary statistics of a replay session. Contains performance metrics: `symbol` (L202), optional `timeframe` (L203), `currency` (L204), `initialBalance`/`finalBalance`/`finalEquity` (L205–207), `returnPercent` (L208), `totalTrades`/`winningTrades`/`losingTrades` (L209–211), `winRatePercent` (L212), `netPnL` (L213), `realizedPnL`/`floatingPnL` (L214–215), `grossProfit`/`grossLoss` (L216–217), `profitFactor` (L218, nullable when no trades), `totalCommission` (L219), `maxDrawdown`/`maxDrawdownPercent` (L220–221), and `openPositionsAtExit` (L222) counting positions still open when session ends.

  - **L225–230:** `ReplayPriceQuote` — Interface for the current market price quote during replay. `bid` (L226) is the buy price. `ask` (L227) is the sell price. `spreadPoints` (L228) is the difference/spread. `timeSec` (L229) is the quote timestamp in Unix seconds. This is distinct from candle data—it provides real-time-like quote data for order execution simulation.

  - **L232–239:** `ReplayHistoryFetchOptions` — Interface for requesting historical candle data. `symbol` (L233) is required. `timeframe` (L234) accepts both `ReplayBaseTimeframe` and `ReplayTimeframe` (union of both types), allowing fetching at base granularity or aggregated timeframes. `from`/`to` (L235–236) are optional Unix second timestamps for date range. `limit` (L237) is optional max candle count. `signal` (L238) is optional `AbortSignal` for cancellable fetch requests—critical for mobile where navigation might cancel in-flight requests.

  - **L241–243:** `ReplayHistoryFetcher` — Interface defining the contract for candle data fetching. Contains a single method `fetchCandles` (L242) that takes `ReplayHistoryFetchOptions` and returns `Promise<ReplayCandle[]>`. This is the Strategy pattern: different implementations can fetch from live APIs, cached data, or mock sources.

  - **L245–248:** `ReplayVisibleRange` — Simple interface with `from` and `to` numeric fields representing the visible X-axis range (timestamp bounds) on the chart.

  - **L250–256:** `ReplayChartSnapshot` — Interface for capturing chart state before entering replay mode. `panelId` (L251) is the chart panel identifier. `symbol` (L252) is the instrument. `timeframe` (L253) uses `ReplayTimeframe`. `chartType` (L254) is a plain `string` (not `ReplayChartType`), possibly because it captures any chart type including custom ones. `visibleRange` (L255) is nullable `ReplayVisibleRange`—null when the chart has no defined visible range.

  - **L258–265:** `ReplayDataOutput` — Interface for the data contract between the replay engine and consumers. `candles` (L259) is the full candle array. `latestCandle` (L260) is the most recent candle or null. `changedBars` (L262, optional) per the JSDoc comment contains "Candles modified or appended during this incremental tick (ordered ascending by time)" — this enables efficient partial updates rather than full redraws. `cursorSec` (L263) is the current replay position. `incremental` (L264) is a boolean flag indicating whether this output represents an incremental update vs. a full replacement.

  - **L267–277:** `ReplayBatchChartUpdate` — Interface for coalesced chart update payloads. `candles` (L268) is `readonly ReplayCandle[]` (using `readonly` array to enforce immutability). `quote` (L269) is nullable `ReplayPriceQuote`. `overlayPayload` (L270) is `unknown` type for arbitrary extension data. `overlayPatches` (L271–276) is an optional `ReadonlyArray` of objects with `id`, `title`, `labelValueText`, and `labelValueColor` fields—these represent visual annotation overlays on the chart (e.g., news events, indicator signals).

  - **L279–293:** `ReplayChartAdapter` — Interface defining the contract between the replay engine and the chart rendering layer. Uses the Adapter pattern to decouple replay logic from charting library specifics. Methods:
    - `setSeriesData` (L281, per JSDoc: "Replaces the entire displayed series (initial cut, step back, TF switch, earlier history)") — takes `readonly ReplayCandle[]` and optional `{ resetVisibleRange?: boolean }`.
    - `updateLatestCandle` (L283, per JSDoc: "Streams ONLY the single latest candle over the bridge (incremental step / 30x tick)") — takes a single `ReplayCandle` and nullable `ReplayPriceQuote`.
    - `updateReplayBatch` (L285, optional, per JSDoc: "Streams a coalesced frame batch of incremental candles (+ optional overlay patch) in 1 bridge call") — takes `ReplayBatchChartUpdate`.
    - `clearLivePriceLines` (L287, per JSDoc: "Removes live ASK/LAST price lines while replay is frozen so historical Y-axis auto-scale stays clean") — no parameters, removes dynamic price lines.
    - `setSelectionPickMode` (L289, optional, per JSDoc: "Enables or disables touch-scissors selection pick mode on the chart surface") — takes `boolean`.
    - `restoreLiveChart` (L291, per JSDoc: "Restores the live chart state upon exiting replay") — takes `ReplayChartSnapshot`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure type definition file with no network calls, no HTTP methods, no WebSocket events, and no runtime logic beyond a static `readonly` array.

- **Strengths:**
  1. **L6–27:** Exhaustive `ReplayTimeframe` union provides compile-time safety for timeframe strings—typos caught at build time.
  2. **L39:** JSDoc on `time` explicitly states "Integer Unix seconds (start of candle bucket)" — prevents millisecond/second confusion bugs.
  3. **L60, L62–72:** `ReplaySpeed` as a numeric literal union paired with a `readonly as const` runtime array provides both compile-time constraint and runtime enumeration for UI components.
  4. **L90:** `version: 1` on `ReplaySavedSession` enables future schema migrations without breaking existing persisted sessions.
  5. **L94:** Restricting `ReplaySavedSession.status` to `'paused' | 'ready'` prevents persisting invalid/transient states.
  6. **L114:** `maxVolume: number | undefined` correctly models that some symbols may lack a maximum volume constraint.
  7. **L180:** `closeReason: 'manual' | 'sl' | 'tp' | 'session_end'` provides explicit, exhaustive enumeration for trade closure reasons—enables detailed session analytics.
  8. **L193:** `marginLevel: number | null` correctly handles the zero-division edge case when no positions are open.
  9. **L238:** `signal?: AbortSignal` enables request cancellation on navigation, preventing memory leaks in React Native.
  10. **L241–243:** `ReplayHistoryFetcher` as an interface (Strategy pattern) allows swapping data sources without changing replay engine logic.
  11. **L268:** `readonly ReplayCandle[]` enforces immutability of the candle array passed in batch updates, preventing accidental mutation by downstream consumers.
  12. **L271–276:** `ReadonlyArray` on `overlayPatches` provides the same immutability guarantee for overlay annotation data.
  13. **L279–292:** `ReplayChartAdapter` as an interface decouples charting implementation from replay logic, enabling different chart libraries or rendering strategies without modifying the replay engine.

- **Issues, Bugs & Risks:**
  1. **L60:** `ReplaySpeed` includes `0.1` and `0.25` which are sub-1x speeds. If these are "slower than real-time" speeds, the semantics may be confusing—typically replay speeds ≥1x. Verify these are intentional slow-motion options and not typos.
  2. **L254:** `ReplayChartSnapshot.chartType` is typed as plain `string` rather than `ReplayChartType`. If chart types are enumerated elsewhere, this should use `ReplayChartType` for consistency and compile-time safety. Using `string` here suggests the snapshot may accept chart types from outside the replay domain, which could create type mismatches.
  3. **L270:** `overlayPayload?: unknown` is very loosely typed. While flexibility is good for extensions, `unknown` forces downstream consumers to perform type narrowing without any guidance on expected shapes. Consider using a branded type or at minimum a JSDoc example.
  4. **L280–281:** The JSDoc for `setSeriesData` says "Replaces the entire displayed series" but the `options?: { resetVisibleRange?: boolean }` parameter is undocumented inline. The semantics of `resetVisibleRange` (does `true` reset to full range? does `false` preserve current scroll position?) should be documented.
  5. **L89–99:** `ReplaySavedSession` has no `id` field. If multiple sessions can be saved/loaded (e.g., multiple symbols/timeframes), there's no way to distinguish them without additional keying. Consider adding a session identifier.
  6. **L234:** `ReplayHistoryFetchOptions.timeframe` accepts `ReplayBaseTimeframe | ReplayTimeframe`. Since `ReplayBaseTimeframe` is `'M1' | 'D1'` and `ReplayTimeframe` is a superset that already includes `'M1'`, the `ReplayBaseTimeframe` portion is redundant in the union. This could confuse developers about which timeframes are actually valid here.
  7. **L108–123:** `ReplaySymbolSnapshot` has no `version` field unlike `ReplaySavedSession`. If symbol specification changes between backend versions, there's no migration path.

- **Recommended Changes & Improvements:**
  1. Add JSDoc to `ReplayBatchChartUpdate.overlayPatches` explaining the expected data shape and lifecycle (e.g., "Overlay annotations such as news markers or indicator alerts; cleared on full series reset").
  2. Consider typing `ReplayChartSnapshot.chartType` as `ReplayChartType` instead of `string` unless there's a documented reason for it to accept arbitrary chart type strings from outside the replay domain.
  3. Add an `id?: string` field to `ReplaySavedSession` to support multiple saved sessions per symbol/timeframe combination.
  4. Replace `overlayPayload?: unknown` with a more specific type or add JSDoc documenting the expected shape (e.g., `overlayPayload?: Record<string, unknown>` or a branded type).
  5. Add a comment explaining why `ReplaySpeed` includes sub-1x values (0.1, 0.25, 0.5) — these represent slow-motion replay for educational/pattern-recognition use cases.
  6. For `ReplayHistoryFetchOptions.timeframe`, simplify to just `ReplayTimeframe` if all those values are valid, or document why `ReplayBaseTimeframe` is included separately.
  7. Consider adding a `version` field to `ReplaySymbolSnapshot` for future-proofing against broker API schema changes.


---
<!-- chunk:m17-c023 in=9693 out=6324 verified=true -->

## `src/features/bar-replay/useChartScreenReplayBridge.ts` (Lines 1–650 of 684)

- **Purpose:** This is a React hook (`useChartScreenReplayBridge`) that acts as the sole bridge between the ChartScreen native component and the Bar Replay engine inside a WebView. It coordinates incremental candle streaming, overlay P&L patching, drawing synchronization, timeframe switching, simulated broker position actions, and indicator syncing — all designed to avoid triggering React re-renders on the parent `ChartScreen.native.tsx`. It achieves this through imperative subscriptions to a Zustand store (`useReplayStore`), rAF-coalesced WebView IPC via `injectJavaScript`, and ref-based state tracking so the hook itself remains render-free.

- **Why We Use It:** The ChartScreen is a 20,000+ line component rendering complex trading charts inside a WebView. During Bar Replay playback at up to 30x speed, every candle tick would normally cause a React re-render cascade that would stall the chart rendering pipeline. This hook decouples replay state propagation from React's rendering cycle entirely: it uses refs instead of state variables for hot-path values, batches WebView IPC calls via `requestAnimationFrame` coalescing, and only fires `setSerializedDrawings` or overlay payloads when revision counters actually change. This pattern is consumed by the main ChartScreen component which passes in callbacks like `onSyncTimeframeAfterReplay`, `onRefreshLiveHistory`, and `injectJavaScript`. The hook also guards against session invalidation (logout) and unmount safety.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L12:** JSDoc block comment. Describes the architectural guarantees: (1) ChartScreen subscribes only to 3 coarse booleans (`isReplayActive`, `isReplayDataFrozen`, `isReplayPlaying`), guaranteeing zero re-renders during 30x playback. (2) Incremental candles and overlay P&L patches are sent via a single rAF-coalesced `window.updateReplayBatch(...)` IPC call per frame (≤60fps). (3) Drawings are only injected when `drawingsRevision` changes. (4) Top-left OHLC legend is synced imperatively via `onUpdateReplayOhlc` without React re-renders. These comments establish the "why" for the entire hook's design pattern.

  - **L14–L39:** Import block. Imports `useCallback`, `useEffect`, `useMemo`, `useRef` from React. `useUIState` from global UI state for menubar visibility. `EMPTY_CHART_OVERLAY_PAYLOAD` from chart overlay types for clearing overlays on replay exit. `parseChartPositionStopDragKey` for position stop drag key parsing (imported but not used in lines 1–650 — likely used after L650). `createWebViewReplayChartAdapter` for the adapter pattern that wraps `injectJavaScript`. `buildReplayChartOverlayPayload` and `buildReplayOverlayPnlPatches` from `ReplayTradeOverlays` for constructing overlay geometry. `ReplayDrawingRecordLike` type for drawing records. `isBarReplayEnabled` feature flag. `triggerReplayHapticImpact` for tactile feedback. `ReplayIndicatorSyncScheduler` for indicator OHLC sync. `normalizeReplayTimeframe` for timeframe validation. Types: `ReplayCandle`, `ReplayChartSnapshot`, `ReplayTimeframe`, `ReplayVisibleRange`. Store selectors: `selectIsReplayDataFrozen`, `useReplayStore`, `ReplayStoreState`.

  - **L41–L60:** `UseChartScreenReplayBridgeParams` interface definition. Documents all parameters the hook consumes: `panelId` (identifies which chart panel), `isAuthenticated` (defaults true, guards against logout), `chartSymbol`, `chartTimeframe`, `chartVisualType`, `chartColors` (overlay colors), `liveCandles` (readonly replay candle array), `liveDrawings` (readonly drawing records), `dataContextSig` (context signature for change detection), `webViewReady` and `chartCanvasReady` (surface readiness gates), `injectJavaScript` (the WebView IPC injection function), `onSyncTimeframeAfterReplay` (callback to sync parent timeframe after replay exit), `onRefreshLiveHistory` (refresh live data after replay exit), `onUpdateReplayOhlc` (imperative OHLC legend update callback, optional), `hasActiveIndicators` (optional indicator check), `onSyncIndicatorOhlc` (optional indicator sync callback).

  - **L62–L68:** `buildOverlayGeometrySig` helper function. Constructs a composite signature string from the replay store state by serializing: simulated positions as `id:volume:sl:tp` joined by `|`, pending orders as `id:price:sl:tp` joined by `|`, and the count of closed trades. The result is joined by `::`. This signature is used to detect whether overlay geometry has actually changed, preventing unnecessary full overlay rebuilds — a critical optimization for performance during fast replay.

  - **L70–L89:** Hook function signature and destructuring. Destructures all params with default `isAuthenticated = true`. The destructured values are the inputs to the entire bridge mechanism.

  - **L91–L98:** Three Zustand store subscriptions for coarse booleans: `isOwned` (L92–L94) — true when `activePanelId === panelId && status !== 'idle'`, meaning this panel currently owns the replay session. `isReplayDataFrozen` (L95) — uses `selectIsReplayDataFrozen` selector, true when data is frozen (not live-streaming). `isReplayPlaying` (L96–L98) — true when `activePanelId === panelId && status === 'playing'`. The comment on L91 explicitly states these 3 booleans are the ONLY reactive state that triggers ChartScreen re-renders, which is the core performance guarantee.

  - **L100–L124:** Ref mirroring pattern. Each parameter is mirrored into a `useRef` that is updated on every render. This is critical because the imperative subscription callbacks (like `handleStoreUpdate`) run outside React's render cycle and need access to current values without triggering re-renders. Refs for: `isReplayActiveRef`, `isReplayDataFrozenRef`, `isAuthenticatedRef`, `dataContextSigRef`, `chartVisualTypeRef`, `chartColorsRef`, `chartTimeframeRef`, `liveCandlesRef`, `liveDrawingsRef`, `webViewReadyRef`, `chartCanvasReadyRef`, `onUpdateReplayOhlcRef`. Each follows the identical pattern: create ref, assign `.current` on the next line.

  - **L126–L128:** Additional refs: `visibleRangeRef` initialized to `null` — tracks the chart's visible time range for replay context restoration. `lastTappedBarTimeRef` initialized to `null` — remembers the last bar the user tapped so "Replay from here" works even before replay starts. `queryReqIdRef` initialized to `1` — monotonically increasing request ID for query deduplication in the WebView.

  - **L130–L155:** `useMemo` for the `createWebViewReplayChartAdapter`. Creates the adapter once and memoizes on `[injectJavaScript, onSyncTimeframeAfterReplay, onRefreshLiveHistory]`. The adapter is configured with: `injectJavaScript` for IPC, `getDataContextSig` closure reading from `dataContextSigRef.current`, `getChartType` reading from `chartVisualTypeRef.current`, and `onRestoreLiveChart` callback that: (1) checks if snapshot has a different timeframe and calls `onSyncTimeframeAfterReplay`, (2) restores visible range via `window.restoreChartVisibleRange` with a 180ms `setTimeout` delay (L142–L149) to allow DOM settling, (3) calls `onRefreshLiveHistory()` to reload live data. The 180ms delay is a pragmatic workaround for WebView layout timing.

  - **L157–L168:** `useEffect` for `ReplayIndicatorSyncScheduler` lifecycle. Creates a new scheduler with `hasActiveIndicators` and `onSyncIndicatorOhlc` callbacks (with fallbacks `() => false` and `() => undefined`). The effect re-runs when these callbacks change, disposing the old scheduler via `scheduler.dispose()` and setting the ref to `null`. This ensures indicator syncing is properly cleaned up and recreated when indicator configuration changes.

  - **L170–L181:** Comment block explaining the imperative subscription engine design: zero ChartScreen React re-renders per tick, 1 rAF-coalesced WebView IPC call per frame even at 30x speed. Then declares closure-local mutable tracking variables inside the `useEffect`: `lastAppliedDataRevision = -1`, `lastAppliedSimRevision = -1`, `lastAppliedDrawingsRevision = -1` for change-detection gating. `lastOverlayGeomSig = ''` for overlay geometry dedup. `lastPickMode: boolean | null = null` for selection mode toggle detection. `lastFrozen = false` for freeze transition detection. `wasOwned = false` for ownership transition tracking. `lastSnapshot: ReplayChartSnapshot | null = null` for chart snapshot restoration.

  - **L182–L201:** `pendingBatchByTime` as a `Map<number, ReplayCandle>` keyed by candle time — this is the rAF coalescing buffer. `rafHandle` and `fallbackTimer` for canceling pending frames. The `cancelPendingFrame` function (L186–L201) cancels both the rAF and the fallback timer, with a try-catch around `cancelAnimationFrame` to handle already-fired frames gracefully. This dual-cancellation pattern is necessary because either one can fire first.

  - **L203:** `isSurfaceReady` helper — returns true only when both `webViewReadyRef.current` and `chartCanvasReadyRef.current` are true. This gates all IPC operations to prevent injecting JavaScript into an unready WebView.

  - **L205–L239:** `syncStandaloneOverlays` function. Called when overlay geometry changes but no candle batch is pending. Builds geometry signature, extracts currency (default `'USD'`) and digits (default `5`) from `simSymbolSnapshot`. If `forceFullRebuild` is true OR geometry changed, it calls `buildReplayChartOverlayPayload` and injects `window.setChartOverlays(...)` via `injectJavaScript`. Otherwise, if positions exist, it builds P&L patches via `buildReplayOverlayPnlPatches` and injects `window.updateOverlayTradeLabelValues(...)`. This is the "standalone overlay sync" path used when sim trading actions happen between ticks without new candle data.

  - **L241–L304:** `flushPendingBatchFrame` — the core rAF callback that flushes accumulated candle batches. First cancels any pending frame (L242). If batch is empty or surface not ready, clears and returns (L243–L246). Gets fresh state from `useReplayStore.getState()` (L248), checks ownership and frozen status (L249–L254). Sorts batch candles by time (L256), clears the map (L257). Extracts `latest` candle (L260), currency, digits, context sig, geometry sig from state (L261–L264). Determines overlay payload vs patches based on geometry change (L266–L285). Applies sim revision tracking (L286). Uses `adapter.updateReplayBatch` for batched candle + overlay update (L288–L294) or falls back to `adapter.updateLatestCandle` (L296). Calls `onUpdateReplayOhlcRef.current?.(latest)` for OHLC legend update (L299). Applies incremental indicator sync via `indicatorSchedulerRef.current?.applyIncremental(latest, ...)` with `isPlaying` and `speed` parameters (L300–L303).

  - **L306–L313:** `scheduleBatchFlush` — schedules a frame flush via rAF. Guards against double-scheduling by checking `rafHandle !== null || fallbackTimer !== null` (L307). Uses a fallback `setTimeout` of 24ms (L309) as insurance against Android WebView rAF stalling, plus the actual `requestAnimationFrame` call (L310–L312). This dual-scheduling pattern ensures frames are always processed even if rAF is delayed by WebView compositor backpressure.

  - **L315–L438:** `handleStoreUpdate` — the main store subscription handler, the heart of the bridge. Determines `owned`, `frozen`, `ready` from state (L316–L318). Captures `originalSnapshot` if owned (L320–L322). **Exit transition (L325–L357):** When `wasOwned && !owned`, cancels pending frames, clears state tracking vars, injects `EMPTY_CHART_OVERLAY_PAYLOAD` to clear overlays and `setSerializedDrawings` with live drawings to restore original chart state. Then restores the live chart via `adapter.restoreLiveChart(snapshot)` or falls back to `onRefreshLiveHistory()`. **Pick mode sync (L365–L370):** Syncs selection pick mode to WebView only when toggled via `adapter.setSelectionPickMode`. **Freeze transition (L372–L378):** Clears live ASK/LAST price lines once on freeze via `adapter.clearLivePriceLines()`. **Indicator flush on pause (L380–L383):** Flushes indicator scheduler synchronously when status is not 'playing'. **Data revision handling (L385–L417):** Three sub-branches: (1) incremental updates (L388–L404) — uses `lastChangedBars` or `latestCandle` fallback, populates `pendingBatchByTime` map, then either flushes synchronously if paused (single step forward for instant tap feel, L399–L401) or schedules rAF batch flush if playing (L403). (2) Non-incremental full rebuild (L405–L417) — cancels pending frames, clears batch, calls `adapter.setSeriesData` for full series replacement, updates OHLC, replaces all indicators, syncs standalone overlays with `forceFullRebuild=true`. (3) Standalone sim action without candle change (L418–L427) — syncs standalone overlays when sim revision changed but no candle batch is pending. **Drawing sync (L429–L438):** Only injects `setSerializedDrawings` when `drawingsRevision` actually changed, preventing unnecessary IPC.

  - **L441–L449:** Initial sync and subscription setup. Calls `handleStoreUpdate(useReplayStore.getState())` on mount (L442). Subscribes to store updates via `useReplayStore.subscribe(handleStoreUpdate)` (L444). Returns cleanup function that unsubscribes, cancels pending frames, and clears the batch map (L445–L449). The dependency array `[panelId, webViewReady, chartCanvasReady, adapter, injectJavaScript, onRefreshLiveHistory]` ensures the effect re-runs when the WebView becomes ready or the panel changes.

  - **L452–L456:** `useEffect` syncing global UI state. Calls `useUIState.getState().setChartBarReplayActive(isOwned)` whenever `isOwned` changes. This keeps the bottom menubar hidden while replay owns the panel and shows it immediately when replay exits. Depends only on `isOwned` — the coarse boolean from L92–L94.

  - **L458–L465:** Auth guard effect. When `isAuthenticated` is false, checks if replay is active for this panel and calls `teardownForSessionChange()` to cleanly disengage. This prevents replay state leaking after logout. Depends on `[isAuthenticated, panelId]`.

  - **L467–L476:** Unmount safety effect. The returned cleanup function checks if the current active panel matches and calls `teardownForSessionChange()`, then sets `setChartBarReplayActive(false)` on UI state. This is the "kill switch" pattern ensuring no orphaned replay state survives component unmount. Depends on `[panelId]`.

  - **L478–L510:** `openReplayInternal` callback. Guards with `isBarReplayEnabled()` feature flag and `isAuthenticatedRef.current`. If already owned and no explicit `initialCursorSec`, exits replay instead. Injects `window.requestChartVisibleRange()` to capture the current visible range before opening. Normalizes timeframe via `normalizeReplayTimeframe` with fallback to `'M1'`. Triggers `'light'` haptic feedback. Calls `st.openReplay(...)` with panelId, symbol, timeframe, chartType, visibleRange, initialCursorSec, chartCandlesHint, and liveDrawings. Dependencies: `[panelId, chartSymbol, injectJavaScript]`.

  - **L512–L514:** `openReplayFromToolbar` — simple wrapper calling `openReplayInternal(null)` (no cursor position, standard toolbar entry point).

  - **L516–L522:** `openReplayFromHere` — uses `lastTappedBarTimeRef.current` as fallback for the target time when no explicit time is provided. This enables the "Replay from here" feature where the user taps a bar then initiates replay from that point.

  - **L524–L536:** `queryTimeAtX` — queries the WebView for the timestamp at a given x-coordinate. Uses monotonically increasing `reqId` from `queryReqIdRef` for request deduplication. Injects `window.queryReplayTimeAtX(Math.round(x), reqId, commit)` where `commit` determines whether the selection is committed or preview-only. Guarded by surface readiness check.

  - **L538–L540:** `commitCutTime` — calls `selectBarTime` on the replay store with the provided time and live candles reference. Uses `void` to discard the returned promise. Note: empty dependency array `[]` — this callback captures no state and relies entirely on refs and store state.

  - **L542–L558:** `handleReplayTimeframeSwitch` — handles timeframe switching during replay. Guards with `isReplayActiveRef.current`. Normalizes timeframe via `normalizeReplayTimeframe`, returns `true` for valid timeframes. Calls `switchTimeframe(normTf)` on the store (async, `void` discarded) and chains `.then(ok => ...)` to call `onSyncTimeframeAfterReplay` on success. Depends on `[onSyncTimeframeAfterReplay]`.

  - **L560–L564:** Comment block + `handleReplayWebViewMessage` callback signature. Returns `boolean` indicating whether the message was handled by Bar Replay. The comment explains it intercepts replay-specific WebView messages AND isolates live mutations during Replay.

  - **L564–L600:** WebView message routing: `CHART_VISIBLE_RANGE_SNAPSHOT` (L567–L574) — extracts `from`/`to` as finite numbers and updates `visibleRangeRef`. `REPLAY_CUT_TIME_AT_X` (L576–L582) — extracts time and calls `setPreviewTimeSec` on the store. `REPLAY_START_BAR_SELECTED` (L584–L591) — triggers medium haptic and calls `selectBarTime` for bar selection confirmation. `CHART_TAP` (L594–L600) — tracks last tapped bar time for "Replay from here" support, returns `false` to allow passthrough to normal chart handling.

  - **L602–L613:** Guard for active replay: `isReplayActiveRef.current` must be true for the remaining message types. `DRAWINGS_CHANGED` (L607–L613) — comment explains these are ephemeral replay drawings that NEVER persist to live AsyncStorage. Casts `msg.drawings` to `ReplayDrawingRecordLike[]` and calls `syncReplayDrawingsFromChart`.

  - **L615–L623:** `ON_PAGINATE_HISTORY` (L616–L623) — routes left-scroll pagination to bounded historical replay pagination. Computes `earliest` time from first candle or cursor. Calls `loadEarlierReplayHistory(earliest)`. Guarded by `isReplayDataFrozenRef.current` — only paginates during frozen state.

  - **L625–L640:** `CHART_POSITION_ACTION` (L626–L640) — routes simulated position actions: `'close'` calls `simClosePosition`, `'add'`/`'double'` calls `simDoublePosition`, `'reverse'` calls `simReversePosition`, `'sl'`/`'tp'`/`'modify'` expands the trading sheet via `setTradingSheetExpanded(true)`. Extracts `posId` and `action` as strings from the message.

  - **L642–L650:** `CHART_PENDING_ORDER_ACTION` (L642–L645) — expands trading sheet on pending order interaction. `CHART_TRADE_LINE_DRAG` (L647–L650) — routes touch-draggable simulated SL/TP line drops to `SimulatedReplayBroker`. Extracts `dragKey` and `phase` from the message. This is the last visible code in the 650-line slice.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side bridge hook that communicates exclusively via `injectJavaScript` IPC to the embedded WebView, not via REST/HTTP/WebSocket endpoints. All backend communication happens through the store actions (e.g., `loadEarlierReplayHistory`, `switchTimeframe`) which are defined elsewhere.

- **Strengthes:**
  - **L91–L98:** Excellent separation of concerns — only 3 coarse boolean subscriptions from the store prevent ChartScreen re-renders, a critical performance optimization for a 20k-line component.
  - **L100–L124:** Comprehensive ref mirroring pattern ensures all imperative callbacks always see fresh values without triggering React renders.
  - **L62–L68:** Overlay geometry signature construction is a well-designed deduplication mechanism preventing redundant overlay rebuilds.
  - **L306–L313:** Dual rAF + fallback timer scheduling is robust against Android WebView compositor stalling, showing platform-aware engineering.
  - **L315–L438:** The `handleStoreUpdate` function systematically handles every replay state transition (exit, pick mode, freeze, data revision, sim revision, drawing revision) with clear change-gating.
  - **L467–L476:** Unmount safety kill switch prevents orphaned replay state, a critical safety pattern for mobile apps.
  - **L458–L465:** Auth guard correctly tears down replay on logout, preventing security issues with stale session data.
  - **L594–L600:** `CHART_TAP` returns `false` to allow passthrough, demonstrating correct separation between replay-handled and passthrough messages.

- **Issues, Bugs & Risks:**
  - **L142–L149:** The 180ms `setTimeout` for visible range restoration is a magic number that could race with slow devices. If the WebView DOM takes >180ms to settle, the `restoreChartVisibleRange` call may execute before the DOM is ready. This is a timing-dependent race condition.
  - **L248–L254:** `flushPendingBatchFrame` calls `useReplayStore.getState()` which is a synchronous read, but the state could change between this read and the `adapter.updateReplayBatch` call on L289. While Zustand's `getState()` is synchronous, the interleaving with the subscription handler `handleStoreUpdate` on L315 could lead to stale state reads if the store updates between the `flushPendingBatchFrame` rAF callback execution and the subscription handler execution.
  - **L388–L404:** The `lastChangedBars` fallback to `latestCandle` on L392–L393 may silently lose incremental update data if `lastChangedBars` is empty but `latestCandle` is also null — in that case, `changed` is `[]` and no candles are added to the batch, which may be intentional but the edge case is undocumented.
  - **L450:** The dependency array for the main `useEffect` includes `webViewReady` and `chartCanvasReady` but also `adapter` (which is a `useMemo` result). Since `adapter` depends on `injectJavaScript` and `onRefreshLiveHistory`, and these are in both dependency arrays, there is a potential for the main effect to re-create its closure variables (L173–L183) multiple times if dependencies change in rapid succession, potentially causing duplicate subscriptions or missed updates.
  - **L539:** `commitCutTime` has an empty dependency array `[]` but captures `liveCandlesRef` — this works because `liveCandlesRef` is a ref (stable reference), but it's a subtle pattern that could break if someone changes `liveCandlesRef` from a ref to a regular variable.
  - **L602–L604:** After the `isReplayActiveRef.current` guard, all subsequent message handlers (`DRAWINGS_CHANGED`, `ON_PAGINATE_HISTORY`, `CHART_POSITION_ACTION`, `CHART_PENDING_ORDER_ACTION`, `CHART_TRADE_LINE_DRAG`) return `true`, meaning they are fully consumed. However, if `isReplayActiveRef.current` is false but `isReplayDataFrozenRef.current` is also false, `ON_PAGINATE_HISTORY` on L616 would fall through without being handled and would reach `CHART_POSITION_ACTION` processing — this is a potential fall-through bug if message ordering is unexpected.
  - **L607–L613:** No validation that `msg.drawings` contains valid `ReplayDrawingRecordLike` objects. The `Array.isArray` check only validates array-ness, not element structure. Malformed drawing data could cause downstream errors in `syncReplayDrawingsFromChart`.
  - **L130–L155:** The `useMemo` for `adapter` uses `injectJavaScript` as a dependency, but `injectJavaScript` is passed as a prop — if the parent component doesn't memoize this callback, the adapter will be re-created on every parent render, causing the main `useEffect` on L172 to re-run and cancel/recreate the subscription.

- **Recommended Changes & Improvements:**
  - Replace the 180ms magic number on L142 with a configurable constant or a callback-based readiness signal from the WebView (e.g., listen for a `ready` message after DOM settling).
  - Add runtime validation (e.g., Zod schema or manual shape checks) for `msg.drawings` elements on L608–L610 to prevent malformed data from reaching the store.
  - Document the `lastChangedBars` / `latestCandle` fallback logic on L389–L394 with an explicit comment explaining when each branch is taken and why.
  - Consider extracting the `CHART_POSITION_ACTION` and `CHART_TRADE_LINE_DRAG` handlers into a separate message router function to reduce the complexity of `handleReplayWebViewMessage` as more message types are added.
  - The `parseChartPositionStopDragKey` import on L17 appears unused in lines 1–650. If it's used after L650, this is fine; if not, it should be removed to avoid dead code.
  - Add a comment explaining the relationship between `lastAppliedSimRevision` and `lastAppliedDataRevision` — these two revision counters gate different code paths and their interaction is non-obvious.
  - The fallback timer on L309 uses 24ms — consider making this configurable or documenting why 24ms was chosen (presumably ~1.5 frames at 60fps, providing a safety net slightly faster than the next frame).


---
<!-- chunk:m17-c024 in=1448 out=2185 verified=true -->

## `src/features/bar-replay/useChartScreenReplayBridge.ts` (Lines 651–684 of 684)

- **Purpose:** This is the tail segment of the `useChartScreenReplayBridge` hook, which serves as the bridge between chart WebView interactions and the replay store's simulated broker. This segment handles the final part of a drag-to-modify-position handler for stop-loss/take-profit price drag gestures, and then returns the full public API of the hook.

- **Why We Use It:** The drag handler enables users to visually drag SL/TP price levels on the chart to modify simulated positions in real time during bar replay. The return object exposes a clean, flat API surface for the chart screen to consume replay state and actions without coupling to internal implementation details. This pattern follows the bridge/adapter pattern commonly used in RTX5 to decouple the chart WebView layer from the Zustand replay store.

- **Line-by-Line & Comment Walkthrough:**
  - **L651:** `const price = Number(msg.price);` — Extracts the `price` property from the incoming WebView message (`msg`) and coerces it to a `Number`. This is the price value the user dragged to, likely representing a new SL or TP level.
  - **L652–657:** Multi-condition guard clause. The code checks:
    - **L653:** `dragKey.startsWith('position-stop:')` — Ensures the drag key is a "position-stop" type (distinguishing it from other draggable chart objects like lines or indicators).
    - **L654:** `(phase === 'end' || phase === 'commit' || phase === 'drop')` — Only fires on terminal drag phases (not `start` or `move`), meaning the position modification is applied once when the user releases the drag handle.
    - **L655:** `Number.isFinite(price)` — Validates that the coerced price is a finite number, rejecting `NaN`, `Infinity`, or `-Infinity`.
    - **L656:** `price > 0` — Ensures the price is positive, a sanity check since prices should always be positive in a trading context.
  - **L658:** `const parsed = parseChartPositionStopDragKey(dragKey);` — Parses the drag key string to extract structured data (position ID, whether it's an SL or TP stop). This is a utility function that decomposes the composite key.
  - **L659:** `if (parsed)` — Null-check on the parsed result; if the drag key format is unexpected or unparseable, the handler silently does nothing (no error thrown or logged).
  - **L660:** `const patch = parsed.kind === 'sl' ? { sl: price } : { tp: price };` — Constructs a partial patch object. If the stop type is `sl` (stop-loss), it patches `{ sl: price }`; otherwise it assumes `tp` (take-profit) and patches `{ tp: price }`. This creates an immutable object suitable for a Zustand state merge.
  - **L661:** `useReplayStore.getState().simModifyPosition(parsed.positionId, patch);` — Calls the Zustand store's `simModifyPosition` action, passing the extracted position ID and the price patch. This modifies the simulated position's SL/TP level in the replay engine's simulated broker. The use of `.getState()` is the imperative Zustand pattern for calling actions outside of React render cycles (appropriate inside a callback).
  - **L662–663:** Closing braces for the `if (parsed)` block and the outer `if` guard.
  - **L664:** `return true;` — Returns `true` to indicate the message was handled/consumed. This signals to the WebView message dispatcher that no further processing is needed.
  - **L665–668:** Lines 665–668 close the enclosing function. Line 665 (`}`) closes the `if` block that starts somewhere before L651. L667 (`return false;`) is the fallback — if none of the prior conditions matched, the handler returns `false` to indicate the message was NOT handled, allowing other handlers or default behavior to process it. L668 (`}, []);`) closes the `useCallback` with an empty dependency array, meaning this callback is created once and never re-created across re-renders. This is stable but relies on the store references (`useReplayStore.getState()`) being stable (which Zustand guarantees).
  - **L670–682:** The return statement constructs the hook's public API object with the following properties:
    - **L671:** `isReplayActive: isOwned` — Boolean flag indicating whether replay is currently active.
    - **L672:** `isReplayDataFrozen` — Boolean flag indicating whether replay data is frozen (paused/pending).
    - **L673:** `isReplayPlaying` — Boolean flag indicating whether replay playback is in progress.
    - **L674:** `isReplayActiveRef` — A React ref mirroring `isReplayActive` for use in non-React contexts (e.g., event handlers, imperative code).
    - **L675:** `isReplayDataFrozenRef` — A React ref mirroring `isReplayDataFrozen` for the same reason.
    - **L676:** `openReplayFromToolbar` — Action to open the replay panel from the toolbar UI.
    - **L677:** `openReplayFromHere` — Action to open replay starting from a specific chart position/time.
    - **L678:** `queryTimeAtX` — Utility to map a horizontal pixel coordinate on the chart to a timestamp.
    - **L679:** `commitCutTime` — Commits the "cut" time in the replay (likely splitting historical data at a user-chosen point).
    - **L680:** `handleReplayTimeframeSwitch` — Handles switching between timeframes during replay (e.g., from 1m to 5m).
    - **L681:** `handleReplayWebViewMessage` — The main message handler for incoming WebView messages (the function containing L651–667).
    - **L682:** Closing brace of the return object literal.
  - **L683:** `}` — Closing brace of the `useChartScreenReplayBridge` function/hook definition.
  - **L684:** Empty trailing line (end of file).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All interactions are with the local Zustand replay store (`useReplayStore`) and the chart WebView message bridge.

- **Strengths:**
  - **L652–657:** Robust multi-condition guard clause prevents accidental position modifications from invalid drag keys, incomplete drag phases, or non-finite/non-positive prices. This defensive coding is critical in a trading context where incorrect SL/TP values could cause real financial harm in live trading.
  - **L655–656:** `Number.isFinite(price)` combined with `price > 0` provides thorough input validation — catches `NaN`, `Infinity`, and negative prices.
  - **L668:** Empty dependency array `[]` on `useCallback` ensures referential stability of the handler, preventing unnecessary re-renders in the consuming component. Since the handler uses `useReplayStore.getState()` (imperative access) rather than subscribing to store state, this is safe.
  - **L660:** The ternary cleanly maps `sl` vs `tp` with a minimal patch object, following a partial-update pattern that Zustand handles efficiently.
  - **L664 vs L667:** The `true`/`false` return pattern enables a chain-of-responsibility or priority-based message dispatch system, allowing multiple handlers to coexist.

- **Issues, Bugs & Risks:**
  - **L660:** The ternary assumes any `kind` that is not `'sl'` must be `'tp'`. If `parseChartPositionStopDragKey` were to return a `kind` value other than `'sl'` or `'tp'` (e.g., due to a parsing bug or new stop type), the code would silently apply it as `tp`, which could be incorrect. A more defensive approach would explicitly check for `kind === 'tp'`.
  - **L659:** If `parsed` is `null` (unparseable drag key), the code silently returns `true` at L664, claiming the message was handled when it wasn't. This could mask bugs where a malformed drag key is sent. Consider logging a warning or returning `false` in this case.
  - **L661:** No error handling around `simModifyPosition`. If the `positionId` is invalid or the position doesn't exist, the behavior depends entirely on the store implementation — there's no try-catch or validation here.
  - **L654:** The `phase` variable is not declared in this slice; it's assumed to be available from an enclosing scope. If the enclosing function's signature changes, this could silently break. The slice is too small to fully verify this.

- **Recommended Changes & Improvements:**
  - Add an explicit check for `kind === 'tp'` instead of defaulting all non-`sl` values to `tp`, or add a runtime assertion/warning for unknown `kind` values.
  - Consider adding a debug-level log when `parsed` is `null` to aid in diagnosing malformed drag keys during development.
  - Add a guard or optional chaining on the `simModifyPosition` call result to handle cases where the position ID is stale (e.g., position was already closed).
  - Document the expected `phase` values and their source in the JSDoc for the `handleReplayWebViewMessage` callback to make the contract explicit.


---
<!-- chunk:m17-c025 in=9216 out=1286 verified=true -->

## `src/features/bar-replay/useReplayStore.ts` (Lines 1–650 of 1248)
- **Purpose:** This file implements the central Zustand store for the Bar Replay Engine, serving as the single source of truth for managing replay playback state, simulated trading interactions, and UI orchestration. It coordinates core subsystems including `ReplayController`, `SimulatedReplayBroker`, and drawing visibility managers, while enforcing a "Tier-1" safety block that prevents live trading while a simulation is active.
- **Why We Use It:** The store encapsulates the complex logic required to replay historical market data, allowing users to practice trading strategies safely. It abstracts the lifecycle management (opening, stepping, closing) and state synchronization between the historical data engine and the simulated broker, ensuring the UI remains reactive without leaking non-reactive engine instances into the React tree.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L13:** Documentation block defining the store's guarantees: Synchronous engagement of safety blocks (`registerReplayLiveTradingBlock`) and prewarming logic for cold symbols to ensure low-latency UI responsiveness.
  - **L15–L76:** Imports: Loads `candleMemoryCache` for seeding data, `ReplayController` for playback logic, `SimulatedReplayBroker` for virtual trading, and various type definitions.
  - **L78–L100:** Defines `REPLAY_NOTICE_SYMBOL_CHANGED` constant and interfaces `OpenReplayOptions` and `ExitReplayOptions` which configure how a replay session starts and ends.
  - **L102–L132:** Utility interfaces for simulated trading actions: `SimActionResult` (result wrapper), inputs for market orders, pending orders, and position modifications.
  - **L134–L246:** Interface `ReplayStoreState`: comprehensive state shape including playback status, current candles, drawing visibility, simulated broker state (positions, trades), and all action signatures for lifecycle, playback, and trading.
  - **L248–L260:** Module-level mutable variables: `activeController`, `activeBroker`, `activeDrawingManager`, and `activePrewarm`. These hold "hot" engine references outside the React state tree to avoid unnecessary re-renders or garbage collection issues during playback.
  - **L262–L275:** `ReplayPrewarmSlot` interface and `cancelActivePrewarm` logic to manage background data fetching for symbols not currently in focus.
  - **L285–L324:** `readWarmBaseBars`: defensively copies candles from `candleMemoryCache` and prewarm slots to prevent the replay engine from mutating live chart data.
  - **L330–L368:** `maybeStartSelectionPrewarm`: triggers background fetches for "cold" symbols (low bar count) to speed up future interactions.
  - **L370–L429:** Helpers: `makeNotice` for UI notifications, `buildBrokerSlice` to extract broker state for the store, `computeDrawingsSignature` for efficient drawing updates, and `intervalsEqual` utility.
  - **L431–L438:** `useReplayStore` creation: Zustand store initialization using `create`. Helper `syncBrokerIntoStore` pushes broker updates to the store.
  - **L440–L455:** `resolveChangedDrawingsPatch`: checks if drawing visibility has changed at the current cursor and prepares a state patch if needed.
  - **L457–L566:** `wireController`: creates a `ReplayController` and wires its callbacks (`onStateChange`, `onStepBaseBars`, `onData`) to the store. It handles incremental vs full updates, drawing isolation, and synchronizing simulated broker state with candle steps.
  - **L568–L608:** Initial state definition: sets default values for playback status, speed, empty candle arrays, and UI flags.
  - **L609–L626:** `openReplay`: validates replay support for the given symbol/timeframe and shows a warning notice if unsupported.
  - **L628–L650:** `openReplay` logic continued: Synchronously registers the live trading block (`registerReplayLiveTradingBlock`) to prevent accidental live orders, tears down previous sessions, and resolves configuration variables like `activeAccountScopeKey` and `activeBoundaryOffsetSeconds`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **Safety First (L628-629):** Synchronously blocks live trading immediately upon opening a replay session, preventing race conditions.
  - **Performance Optimization (L285-324):** Efficiently reuses cached data (`readWarmBaseBars`) to avoid redundant fetches.
  - **State Management (L431-566):** Clear separation between "hot" non-reactive engine objects and "reactive" Zustand state, optimizing rendering performance.
- **Issues, Bugs & Risks:**
  - **Complexity (L134-246):** The `ReplayStoreState` interface is very large, combining playback, UI, and trading logic, which increases cognitive load.
  - **Global Mutability (L251-260):** Reliance on module-level mutable variables (`activeController`, etc.) makes state tracking difficult and prone to errors if lifecycle methods are not called in the exact correct order.
- **Recommended Changes & Improvements:**
  - **Modularization:** Split `ReplayStoreState` into smaller, focused slices (e.g., `PlaybackState`, `TradingState`, `UIState`) if the store continues to grow.
  - **Documentation:** Enhance the JSDoc for module-level variables to explicitly state who is responsible for resetting them.


---
<!-- chunk:m17-c026 in=8777 out=5554 verified=true -->

## `src/features/bar-replay/useReplayStore.ts` (Lines 651–1248 of 1248)

- **Purpose:** This is the final segment of the `useReplayStore` Zustand store implementation for the Bar Replay Engine feature. It covers: store initialization with drawing/broker isolation (L651–709), session entry/cut logic (L711–746), session resumption and navigation (L749–807), playback controls (L809–846), symbol/timeframe change handling (L848–863), replay exit lifecycle (L865–958), teardown for session changes (L961–971), simple UI state setters (L973–983), history loading (L985–988), cursor snapshot persistence (L990–1007), drawing synchronization (L1009–1022), simulated broker trading operations (L1024–1233), and two convenience selectors exported at the module level (L1237–1248).

- **Why We Use It:** This segment is the "action surface" of the replay store — the methods consumed by UI components (toolbar buttons, date pickers, trading panels) and by the `ReplayController` lifecycle. It implements the command pattern: each UI action delegates to the `activeController` or `activeBroker` while synchronizing Zustand store state. The simulated broker operations are guarded by `isReplayTradingEnabled()` to ensure real-money trading is never accidentally simulated. The convenience selectors at the end are used by sibling chart panels to decide whether to freeze live data overlays.

- **Line-by-Line & Comment Walkthrough:**

  - **L651:** Sets `visibleRange` from `options.visibleRange`, defaulting to `null` if not provided. This is the tail end of an options object construction (likely for drawing manager configuration).

  - **L652:** Closes the options object literal.

  - **L654:** Instantiates `ReplayDrawingIsolationManager` with a snapshot of live drawings from `options.liveDrawings` (defaulting to `[]`). This manager isolates replay-specific drawings from the live chart drawings, ensuring the user's real drawings are preserved and restorable on exit.

  - **L655:** Takes a snapshot of the live drawings from the newly created drawing manager. This captures the initial state before any replay modifications.

  - **L656:** Computes a signature/hash of the drawing state for change detection. This `lastVisibleDrawingSig` is used later to avoid unnecessary re-renders when drawings haven't actually changed.

  - **L657:** Resets the `pendingBrokerDirtyInTick` flag to `false`. This flag tracks whether the broker state has been modified within the current tick and needs to be synced to the store.

  - **L659:** Checks `isReplayTradingEnabled()` — a feature gate that determines whether simulated trading functionality is available in this session. This prevents simulated orders from being placed when the feature is disabled.

  - **L660–661:** Resolves the symbol snapshot for the replay broker. Uses `options.symbolSnapshotOverride` if provided, otherwise falls back to `resolveReplaySymbolSnapshot(snapshot.symbol)`. This allows the caller to supply a pre-resolved symbol configuration (e.g., for symbols with specific contract specifications).

  - **L662–666:** Creates the `SimulatedReplayBroker` with the resolved symbol snapshot, initial balance from `DEFAULT_REPLAY_INITIAL_BALANCE`, and the current timeframe. The broker simulates realistic P&L, position management, and order execution within the replay context.

  - **L667–669:** When replay trading is disabled, sets `activeBroker` to `null`. This means all `sim*` methods will short-circuit with an error response.

  - **L671–676:** Calls `wireController()` to create the `ReplayController` instance, passing the symbol, timeframe, active data fetcher, and boundary offset seconds. The controller orchestrates the replay playback, candle loading, and time advancement.

  - **L678:** Computes `initialIntervals` from the supported update intervals for the given timeframe. This determines which interval sub-selections (e.g., D1 for W1/MN) are available.

  - **L680–709:** Zustand `set()` call with a function updater to reset the entire store state for the new replay session. Key fields:
    - **L681–683:** Sets `activePanelId`, `symbol`, `timeframe` from the snapshot.
    - **L684:** Sets `status` to `'selecting'` — the initial state where the user is choosing where to start the replay.
    - **L685–686:** Resets `cursorSec` to `null` (no bar selected yet) and `speed` to `1` (normal playback speed).
    - **L687:** Sets `updateInterval` to `'D1'` for weekly/monthly timeframes, otherwise `'auto'`.
    - **L688:** Sets `autoSelectInterval` based on whether the timeframe is W1 or MN.
    - **L689:** Sets `availableIntervals` from the computed intervals.
    - **L690–694:** Resets candle data, preview time, and incremental update flags.
    - **L695–702:** Resets all UI state: toolbar, date picker, exit confirmation, resume prompt, summary modal, trading sheet, settings.
    - **L703:** Sets `canStepBack` to `false` initially.
    - **L704:** Stores the `originalSnapshot` for potential restoration.
    - **L705:** Sets `visibleDrawings` from the drawing manager's current snapshot.
    - **L706:** Increments `drawingsRevision` to trigger drawing re-renders.
    - **L707:** Spreads `buildBrokerSlice()` to include broker state (balance, positions, orders).
    - **L708:** Increments `simRevision` to trigger broker UI re-renders.

  - **L711–724:** Handles the "Replay from here" feature — when the user long-presses/taps a specific bar on the chart. Validates `options.initialCursorSec` is defined, non-null, and finite (L713–716). Resolves the base timeframe (L717). Optionally clones chart candle hints for performance optimization when the timeframe matches the base timeframe (L719–721). Calls `controller.startAtTime()` to immediately cut to the specified time (L722). Returns `true` to indicate successful initialization.

  - **L726–727:** Comments explain this is a "selection-mode background prewarm on cold symbols." Calls `maybeStartSelectionPrewarm()` to prefetch data for the symbol/timeframe in the background, reducing latency when the user selects a start time.

  - **L729–744:** Attempts to load a saved replay session for the current account and symbol. If a saved session exists (L734), validates that it matches the current panel, is still in `'selecting'` status, and has a matching symbol (L736–741). If valid, sets `resumePromptSession` to show a resume prompt to the user.

  - **L746:** Returns `true` indicating the replay panel was successfully initialized.

  - **L749–764:** `continueSavedSession` — resumes a previously saved replay session. Retrieves the saved session data (L750), validates it exists and controller is active (L751). Clears the resume prompt (L753). Switches timeframe if different from current (L755–757). Applies saved speed, auto-select interval, and update interval settings (L758–762). Starts the replay at the saved cursor position (L763).

  - **L766–770:** `startNewSession` — starts a fresh session, clearing any saved session data. Clears the resume prompt (L767), clears the persisted session (L768), and enters selection mode on the controller (L769).

  - **L772–779:** `enterSelectionMode` — returns to the time selection screen. Validates controller exists (L773). Optionally triggers prewarm for the current symbol/timeframe (L774–777). Delegates to `activeController.enterSelectionMode()` (L778).

  - **L781–789:** `selectBarTime` — selects a specific bar time to start the replay. Clears resume prompt and date picker (L783). Resolves the base timeframe for candle hint optimization (L784–787). Calls `startAtTime()` with optional chart candle hints (L788).

  - **L791–795:** `selectDateTime` — selects a specific datetime. Clears UI state and calls `startAtTime()` without hints.

  - **L797–801:** `selectFirstAvailableDay` — jumps to the first available data point. Clears UI state and calls `startAtFirstAvailable()`.

  - **L803–807:** `selectRandomBar` — starts from a random bar. Clears UI state and calls `startAtRandomBar()`.

  - **L809–811:** `play` — resumes replay playback by delegating to `activeController.play()`.

  - **L813–815:** `pause` — pauses replay playback.

  - **L817–819:** `togglePlayPause` — toggles between play and pause states.

  - **L821–824:** `stepForward` — advances one bar forward. Returns `false` if no controller, otherwise delegates to controller.

  - **L826–829:** `stepBack` — steps back one bar. Returns `false` if no controller, otherwise delegates.

  - **L831–833:** `setSpeed` — sets the playback speed (e.g., 1x, 2x, 5x, 10x).

  - **L835–837:** `setUpdateInterval` — sets the candle update interval for the replay.

  - **L839–841:** `setAutoSelectInterval` — enables/disables automatic interval selection.

  - **L843–846:** `switchTimeframe` — switches to a different timeframe during replay. Delegates to controller's `switchTimeframe()`.

  - **L848–863:** `handleSymbolChanged` — handles symbol changes during an active replay. Validates state (L849–850). Checks if the symbol actually changed using `normalizeWarmSymbol()` (L851–853). If changed, calls `exitReplay()` with a notice message `REPLAY_NOTICE_SYMBOL_CHANGED`, saving the session and showing a summary (L854–862).

  - **L865–870:** `jumpToRealtime` — exits replay and returns to real-time data without saving the session or showing a summary.

  - **L872–882:** `requestExitReplay` — initiates the replay exit flow. Validates active state (L874). Pauses playback before showing confirmation (L876). If no cursor is set (L877), exits immediately without confirmation (L878–879). Otherwise shows the exit confirmation dialog (L881).

  - **L884–958:** `exitReplay` — the main cleanup method. Parameters control session persistence and summary display:
    - **L885–886:** Gets current state and panel ID.
    - **L888–889:** Resolves `saveSession` and `showSummary` flags with sensible defaults.
    - **L891–906:** Conditionally saves or clears the replay session based on flags. Saves symbol, timeframe, cursor, status, speed, interval settings (L892–903).
    - **L908–911:** Builds a session summary from the broker if it has activity and summary is requested.
    - **L913–915:** Restores live drawings by calling `exitAndRestoreLiveDrawings()` on the drawing manager, ensuring the user's original drawings are preserved.
    - **L917–923:** Disposes all active resources: cancels prewarm, disposes controller, nullifies broker/drawing manager, resets signatures and flags.
    - **L925–927:** Unregisters the live trading block for the panel ID if it exists.
    - **L928:** Sets `chartBarReplayActive` to `false` on the UI state store.
    - **L930–956:** Resets the entire store state to idle, incrementing `dataRevision` and `simRevision` to trigger necessary re-renders.
    - **L958:** Returns the restored live drawings.

  - **L961–971:** `teardownForSessionChange` — handles cleanup when the account session changes (e.g., user logs out). If no active panel and already idle, just clears the UI flag (L963–966). Otherwise calls `exitReplay()` without saving or showing summary (L967–970).

  - **L973–983:** Simple UI state setters: `setPreviewTimeSec` (L973–974, with equality check to avoid unnecessary updates), `setToolbarCollapsed` (L975), `setSyncAllCharts` (L976), `setDatePickerOpen` (L977), `setExitConfirmOpen` (L978), `setTradingSheetExpanded` (L979), `setSettingsOpen` (L980), `emitNotice` (L981), `dismissNotice` (L982), `dismissSummaryModal` (L983).

  - **L985–988:** `loadEarlierReplayHistory` — loads historical data for bars before a given timestamp. Delegates to `activeController.loadEarlierHistory()`.

  - **L990–1007:** `saveCursorSnapshotNow` — persists the current replay state to storage for session resumption. Validates required state fields exist (L992–994). Saves symbol, timeframe, cursor, status, speed, interval, and auto-select settings (L995–1006).

  - **L1009–1019:** `syncReplayDrawingsFromChart` — synchronizes drawing state between the chart and the replay drawing manager. Validates manager and cursor exist (L1011). Calls `syncFromReplayChartDrawings()` (L1012). Gets visible drawings at the current cursor (L1013). Computes new signature for change detection (L1014). Updates store state with new drawings and incremented revision (L1015–1018).

  - **L1021–1022:** `getLiveDrawingsToRestore` — returns the current live drawings snapshot from the drawing manager, or an empty array if no manager exists.

  - **L1024–1041:** `simPlaceMarketOrder` — places a simulated market order. Guards against disabled replay trading (L1025–1027). Calls broker's `placeMarketOrder()` with current playing status (L1029–1032). Syncs broker state to store (L1033). Returns result with proper error handling (L1034–1040).

  - **L1043–1060:** `simPlacePendingOrder` — places a simulated pending order. Same guard pattern as market orders. Includes error handling for failed operations.

  - **L1062–1083:** `simModifyPosition` — modifies SL/TP on an existing position. Supports both string ID and object input via type narrowing (L1067–1070). Normalizes input and delegates to broker (L1071–1074).

  - **L1085–1110:** `simClosePosition` — closes a simulated position. Handles both string and object input formats for position ID and volume (L1090–1096). Passes `reason: 'manual'` to distinguish from automatic closes.

  - **L1112–1129:** `simCloseAllPositions` — closes all open positions. Passes `reason: 'manual'` for consistency.

  - **L1131–1145:** `simDoublePosition` — doubles an existing position by placing an additional order in the same direction.

  - **L1147–1161:** `simReversePosition` — reverses an existing position by closing it and opening an opposite position.

  - **L1163–1184:** `simModifyPendingOrder` — modifies price/SL/TP on a pending order. Supports both string ID and object input via type narrowing (L1168–1171).

  - **L1186–1201:** `simCancelPendingOrder` — cancels a pending order. Supports both string and object input formats (L1191).

  - **L1203–1217:** `simUpdateOverrides` — updates broker configuration overrides (e.g., balance, leverage settings).

  - **L1219–1233:** `simResetAccount` — resets the simulated account to initial state, optionally with new overrides. Returns account metrics.

  - **L1234–1235:** Closes the store actions object and the `create()` call that defines the Zustand store.

  - **L1237–1240:** `selectIsReplayActive` — exported convenience selector. Returns `true` when `activePanelId` is non-null and `status` is not `'idle'`. Used by other components to check if any replay is active.

  - **L1242–1247:** `selectIsReplayDataFrozen` — exported convenience selector. Returns `true` when replay is active, the optional `panelId` matches (if provided), and status is not `'selecting'`. Used to determine whether live data overlays should be frozen (i.e., the replay is playing, not just in selection mode).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side Zustand store that interacts with the `SimulatedReplayBroker` and `ReplayController` abstractions. No direct HTTP/WebSocket calls are made.

- **Strengths:**
  - **L659, L1025–1027, L1044–1046, L1063–1065, L1086–1088, L1113–1115, L1132–1134, L1148–1150, L1164–1166, L1187–1189, L1204–1206, L1220–1222:** Consistent feature gating with `isReplayTradingEnabled()` across all simulated trading operations prevents accidental execution of simulated trades when the feature is disabled.
  - **L654–656:** The `ReplayDrawingIsolationManager` pattern cleanly separates replay drawings from live chart drawings, preventing data loss.
  - **L730–744:** Session persistence and resume capability with proper validation (panel match, status check, symbol normalization) ensures robust session recovery.
  - **L711–724:** The "Replay from here" optimization with candle hints reduces redundant data fetches when the chart already has the needed data.
  - **L884–958:** Comprehensive cleanup in `exitReplay()` — saves session, builds summary, restores drawings, disposes resources, unregisters blocks, resets all state — ensures no resource leaks.
  - **L1067–1070, L1090–1096, L1168–1171, L1191:** Flexible input normalization supporting both string IDs and full object inputs makes the API ergonomic for different caller patterns.
  - **L1237–1247:** Well-documented convenience selectors with clear JSDoc comments and sensible default behavior.

- **Issues, Bugs & Risks:**
  - **L705:** `activeDrawingManager?.getLiveDrawingsSnapshot()` uses optional chaining, but `activeDrawingManager` was just assigned on L654 and cannot be null at this point. The optional chaining is unnecessary and may mask a future bug if the assignment logic changes.
  - **L722:** `void controller.startAtTime(...)` — the promise is fire-and-forget. If `startAtTime` rejects (e.g., network error), the error is silently swallowed. There's no error handling for the initial data load.
  - **L730:** `void loadReplaySession(...)` — same fire-and-forget pattern. If session loading fails, the error is silently ignored. This is intentional (non-critical path) but could hide persistent storage errors.
  - **L755–757:** `continueSavedSession` awaits `switchTimeframe()` but has no try-catch. If the timeframe switch fails, the method throws and the store may be left in an inconsistent state (resume prompt already cleared on L753 but replay not started).
  - **L963:** `if (!state.activePanelId && state.status === 'idle')` — uses `&&` instead of `||`. This means the early return only triggers when BOTH conditions are true (no panel AND idle). If `activePanelId` is null but status is not `'idle'`, or if `activePanelId` is set but status is `'idle'`, the method falls through to `exitReplay()`. This may be intentional (defensive cleanup) but could cause unnecessary `exitReplay()` calls.
  - **L1029–1032:** The `isPlaying` flag is read from `get().status === 'playing'` at call time, but by the time the broker processes the order, the status may have changed (race condition if the user pauses while an order is being placed).
  - **L1038, L1057, L1080, L1107, L1126, L1142, L1158, L1181, L1198, L1214, L1230:** Error messages use `error instanceof Error ? error.message : '...'` pattern consistently, but the generic fallback strings like `'Failed to place simulated order'` don't include the original error type, making debugging harder in production.

- **Recommended Changes & Improvements:**
  - **L705:** Remove the unnecessary optional chaining on `activeDrawingManager` since it was just constructed on L654. Use `activeDrawingManager.getLiveDrawingsSnapshot()` directly.
  - **L722, L730:** Add `.catch()` handlers to the fire-and-forget promises. For L722, consider showing an error notice to the user if the initial data load fails. For L730, log the error for debugging while keeping the non-blocking behavior.
  - **L749–764:** Wrap `continueSavedSession` in a try-catch block to handle `switchTimeframe()` failures gracefully. On failure, restore the `resumePromptSession` so the user can retry.
  - **L963:** Consider changing `&&` to `||` if the intent is to skip cleanup when either condition indicates no active session, or add a code comment explaining why `&&` is the correct operator.
  - **L1029–1032, and all `sim*` methods:** Consider capturing `isPlaying` as a local variable before calling the broker to avoid the race condition: `const isPlaying = get().status === 'playing'; const position = activeBroker.placeMarketOrder({ ...params, isPlaying });`.
  - **Error messages:** Include the error type/name in the fallback message, e.g., `'Failed to place simulated order: ' + (error instanceof Error ? error.message : String(error))`.
