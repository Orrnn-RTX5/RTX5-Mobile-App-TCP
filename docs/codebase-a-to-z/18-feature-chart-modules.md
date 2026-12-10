# Feature: Chart Submodules, Indicators, Overlays, Trade Controls & Radial Menus

- **Module ID:** `m18` (Phase 1)
- **Status:** IN PROGRESS (63/169 chunks, 37.3%)
- **Scope:** `257` files · `83,562` lines · `3450.2 KB` · `169` chunks
- **Qwen 4 Tokens Used:** `612,295` (Input: `398,912`, Output: `213,383`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m18-c001 in=7232 out=5625 verified=true -->

## `src/features/chart/areaChartDirection.ts` (Lines 1–193 of 193)

- **Purpose:** This file determines the fill colour of the Area chart (a filled-line chart, as opposed to candlestick or OHLC charts). It resolves a direction (`'up'`, `'down'`, or `'unknown'`) by comparing the first and last usable price points, then maps that direction to a user-configured colour string. It supports both simple point-list comparison and range-aware comparison (e.g. when the user selects "5 Days" or "Auto").

- **Why We Use It:** The chart screens and live chart preview consume these pure functions to colour the area fill based on whether the asset moved up or down over the visible period. Extracting this into a dedicated module keeps the direction-resolution logic testable and reusable across multiple chart views. The range-based variant (`resolveAreaChartDirectionForRange`) exists because Auto and 1D presets can mirror the Quotes screen's daily change instead of re-deriving direction from raw points.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–20:** File header comment block. Documents the five main exports, their ordering, and cross-references to the time-range presets file. This is a documentation-only block with no runtime effect.
  - **L22–29:** Imports. `ChartColorsConfig` from user preferences (type-only), `CHART_DEFAULT_VISIBLE_BAR_MAX` from chart constants, and `filterCandlesForChartTimeRange` plus `ChartTimeRange` from the time-range presets file. These are the external dependencies the module relies on.
  - **L31–34:** Exported type `AreaChartDirection` — a string union `'up' | 'down' | 'unknown'`. The JSDoc explains `'unknown'` means insufficient data. Clean, minimal type definition.
  - **L36–44:** Exported type `AreaChartDirectionPoint` — a `Readonly<>` object with `time: number` and optional `value?` / `close?` fields. The comment explains the dual-source pattern (line data uses `value`, candle data uses `close`). Using `Readonly` prevents accidental mutation.
  - **L46–50:** Internal type `NormalizedAreaChartPoint` — a cleaned point guaranteed to have `value: number`. Not exported, so it's an implementation detail.
  - **L52–66:** `resolvePointValue` — reads price from `point.value` first (line data), then `point.close` (candle data), returning `null` if neither is a finite number. The inline comments on L54, L59, and L64 clearly explain each branch. Uses `Number.isFinite` to exclude `NaN` and `Infinity`.
  - **L68–74:** JSDoc for `resolveAreaChartDirection`. Explains the deduplication and sort strategy for handling out-of-order backend snapshots.
  - **L75–77:** Function signature for `resolveAreaChartDirection`. Takes a `readonly` array of `AreaChartDirectionPoint`, returns `AreaChartDirection`.
  - **L78–94:** Deduplication loop. Creates a `Map<number, NormalizedAreaChartPoint>` keyed by time. Points with non-finite time (L83) or no usable price (L88) are skipped via `continue`. Duplicate timestamps are overwritten (L93 comment: "later point replaces the earlier one"), implementing last-write-wins semantics.
  - **L96–99:** Sorting via `Array.from(...).sort()` by ascending time. The comment explains why: the server may send points out of order.
  - **L101–104:** Guard for fewer than 2 points — returns `'unknown'`. This is the correct minimum for computing a direction.
  - **L106–111:** Core comparison: `baseline` is the first point's value, `terminal` is the last. `terminal >= baseline` returns `'up'` (equal counts as up), otherwise `'down'`. This is deterministic and handles flat lines gracefully.
  - **L113–121:** Type `AreaChartRangeDirectionOptions` — the input shape for the range-aware variant. Includes `range`, `points`, optional `customDateValue`, optional `dailyChangePct`, and optional `autoVisiblePointCount` with a default.
  - **L123–129:** JSDoc for `resolveAreaChartDirectionForRange`. Explains the Auto/1D mirror-Quotes behavior vs. fixed-range comparison.
  - **L130–136:** Destructured function signature with default `autoVisiblePointCount = CHART_DEFAULT_VISIBLE_BAR_MAX`.
  - **L137–145:** Auto/1D branch: if `dailyChangePct` is a finite number, uses its sign (`>= 0` → `'up'`). This ensures chart colour matches the Quotes screen's daily percentage indicator.
  - **L147–152:** Calls `filterCandlesForChartTimeRange` to clip points to the selected time range. This delegates range-specific filtering to the shared time-range presets module.
  - **L154–157:** Fixed non-Auto ranges (e.g. "5 Days", "1 Month"): delegates to `resolveAreaChartDirection` on the filtered range points.
  - **L159–166:** Auto without daily change: takes the last `requestedVisibleCount` points. The count is floored and clamped to ≥ 2, falling back to `CHART_DEFAULT_VISIBLE_BAR_MAX` if `autoVisiblePointCount` is not finite. Uses `slice(-count)` to get the newest bars.
  - **L169–172:** JSDoc for `resolveAreaChartColor`. Maps direction to user-configured colours.
  - **L173–192:** `resolveAreaChartColor` — takes a direction and a `Pick<ChartColorsConfig, ...>` with only three needed fields (`candlesUptrend`, `candlesDowntrend`, `lineBody`). Returns the appropriate colour string. The three branches (up/down/unknown) each have clear inline comments.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side computation module.

- **Strengths:**
  - L79–93: Deduplication via Map with last-write-wins is robust against out-of-order backend data.
  - L55, L60: `Number.isFinite` checks guard against `NaN`, `Infinity`, and non-number types.
  - L139–144: Auto/1D daily change mirror ensures visual consistency with the Quotes screen.
  - L162–164: Defensive floor + max(2, …) prevents degenerate slicing with bad input.
  - L175–178: `Pick<>` narrows the colour config to only the fields actually needed, reducing coupling.

- **Issues, Bugs & Risks:**
  - **L97:** `Array.from(pointsByTime.values()).sort(...)` creates an intermediate array. For very large point sets this is O(n log n), but given the bounded candle counts (max ~480 per `areaChartHistoryPolicy.ts`), this is not a practical concern.
  - **L110:** `terminal >= baseline` treats equal prices as `'up'`. This is documented in the L106 comment ("Equal prices count as 'up'") and is a deliberate design choice, but if a caller needs to distinguish flat from rising, this collapses them. This is acceptable for colour purposes but worth noting.
  - **L148–152:** `filterCandlesForChartTimeRange` is called with `points` (the original array), not `normalizedPoints`. If the filter function expects normalized points, there could be a type mismatch. However, since `filterCandlesForChartTimeRange` likely accepts `AreaChartDirectionPoint[]`, this should be fine.
  - **L162–163:** When `autoVisiblePointCount` is `0` or negative, `Math.max(2, ...)` clamps to 2. This is correct but the comment on L161 says "a broken count falls back to the default" — actually `0` becomes `2`, not the default. Minor comment inaccuracy.

- **Recommended Changes & Improvements:**
  - L161: The comment says "a broken count falls back to the default number of visible bars" but `Math.max(2, Math.floor(0))` yields 2, not the default. Clarify the comment or change the fallback logic.
  - Consider extracting `resolvePointValue` as an exported utility if other modules need the same `value || close` resolution pattern.

---

## `src/features/chart/areaChartHistoryPolicy.ts` (Lines 1–105 of 105)

- **Purpose:** Defines how many historical candles the app requests from the server for each chart type and timeframe combination. Specifically, Area charts use a larger, timeframe-dependent history target to render a smooth filled line, while other chart types use the standard `INITIAL_HISTORY_LIMIT`. This module controls data-fetching volume, not rendering.

- **Why We Use It:** The chart screen and the "load more history" hook call `resolveChartHistoryTarget` to decide the `limit` parameter sent in the candle history API request. The per-timeframe table exists because longer timeframes (e.g. MN = monthly candles) have fewer data points per day, so fewer candles suffice to fill the same visual period. This prevents over-fetching on higher timeframes and under-fetching on lower ones.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File header comment. Documents the four exports, explains the rationale for Area having larger targets, and lists the timeframe hierarchy (M1 through MN).
  - **L20–27:** Imports. `Timeframe` type from candle domain, `normalizeTimeframeStrict` for normalizing timeframe strings (e.g. "h1" → "H1"), and `INITIAL_HISTORY_LIMIT` / `PAGINATED_HISTORY_LIMIT` from the live candle stream types.
  - **L29–35:** Comment block explaining the table's purpose. The JSDoc on L31–35 clarifies that Area is an overview (not a date-range selector) and that targets are bounded to avoid inventing price points.
  - **L36–58:** `AREA_HISTORY_TARGET_BY_TIMEFRAME` — a frozen `Record<Timeframe, number>` mapping each timeframe to its Area history count. M1 gets `PAGINATED_HISTORY_LIMIT` (the standard page size), and the values decrease monotonically as the timeframe grows longer (M2=480 down to MN=144). `Object.freeze` prevents runtime mutation. The `Readonly<Record<Timeframe, number>>` type ensures compile-time exhaustiveness if `Timeframe` is a union type.
  - **L60–72:** `resolveAreaChartHistoryTarget(timeframe: string)` — normalizes the timeframe via `normalizeTimeframeStrict`, then looks it up in the table. If the normalized result is falsy (unknown timeframe), falls back to `INITIAL_HISTORY_LIMIT` (L67–68). This defensive fallback handles malformed server responses.
  - **L74–90:** `resolveAreaChartVisibleBarTarget(timeframe, renderLimit?)` — computes the history target and then caps it by an optional `renderLimit`. L84: if `renderLimit` is not a finite number, returns the full history target. L89: uses `Math.min(historyTarget, Math.floor(renderLimit))` clamped to ≥ 1. This prevents the render layer from requesting fewer bars than 1.
  - **L92–100:** `resolveChartHistoryTarget(chartType, timeframe)` — dispatches: if `chartType === 'area'`, uses the Area-specific table; otherwise returns `INITIAL_HISTORY_LIMIT`. This is the main entry point for the chart screen to decide how many candles to fetch.
  - **L102–103:** `AREA_CHART_HISTORY_TARGETS` — re-exports the frozen table under a public name for test consumption. The comment on L102 explains the testing rationale.
  - **L105:** Trailing blank line. No functional content.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. However, the returned target values are consumed as the `limit` parameter in candle history API requests (the actual HTTP call is made by `liveCandleStream` consumers).

- **Strengths:**
  - L36: `Object.freeze` prevents accidental mutation of the shared table.
  - L36: `Readonly<Record<Timeframe, number>>` provides compile-time exhaustiveness checking.
  - L67–68: Graceful fallback to `INITIAL_HISTORY_LIMIT` for unknown timeframes.
  - L89: `Math.max(1, ...)` prevents zero or negative bar targets.
  - L98: Clean dispatch pattern separates Area from other chart types.

- **Issues, Bugs & Risks:**
  - **L36–58:** The table is manually maintained. If a new `Timeframe` variant is added to the union type but not to this table, TypeScript will flag a compile error (due to `Record<Timeframe, number>`), which is a strength rather than a risk.
  - **L103:** The public re-export `AREA_CHART_HISTORY_TARGETS` exposes the internal constant. If tests mutate it despite `Object.freeze`, the freeze would catch it in strict mode but the exposure is still a minor encapsulation leak. This is an acceptable trade-off for testability.

- **Recommended Changes & Improvements:**
  - None critical. The module is well-structured and defensively coded.

---

## `src/features/chart/auxiliaryChartTradeOverlays.ts` (Lines 1–81 of 81)

- **Purpose:** Builds horizontal price overlay lines (open price, stop-loss, take-profit) for the auxiliary (second) chart pane in a split-window layout. Each pane can display a different trading instrument, so this module ensures overlays are built against the pane's own symbol and live bid/ask prices, then appends any draft lines (e.g., user-placed SL/TP) routed specifically to this pane.

- **Why We Use It:** In a split-pane chart layout, users can view two symbols side by side. The auxiliary pane needs its own set of trade overlay lines that correspond to positions on *its* symbol, not the primary pane's symbol. This module delegates the core overlay construction to `buildChartOverlayPayload` (the shared builder) and then merges in extra lines. Without this, the auxiliary pane would either show wrong overlays or duplicate the primary pane's overlays.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header comment. Explains the dual-pane scenario, the meaning of SL/TP/Bid/Ask, and the relationship to the shared overlay builder.
  - **L17–23:** Imports. `PositionItem` (trading model), `ChartColorsConfig` (user preferences), `ChartShowOnChartSettings` (chart visibility toggles), `buildChartOverlayPayload` (shared overlay builder), and `PreviewOverlayPriceLine` (the price line type from the live chart preview component).
  - **L25–38:** `BuildAuxiliaryChartTradeOverlayPriceLinesInput` — a `Readonly<>` type defining the input shape: `symbol`, `positions`, `colors`, `sellColor`, `liveBid`, `liveAsk`, `showOnChart`, and optional `extraPriceLines`. The JSDoc on L26–28 lists all inputs clearly.
  - **L40–45:** JSDoc for the main export. The comment on L42–44 explains the symbol-ownership vs. pane-ownership distinction and why draft lines are routed explicitly.
  - **L46–55:** Destructured function signature with `extraPriceLines = []` default. The return type is `readonly PreviewOverlayPriceLine[]`.
  - **L56–69:** Calls `buildChartOverlayPayload` with hardcoded settings appropriate for the auxiliary pane: `candles: []` (no candles needed for lines), `activeTool: 'none'` (no drawing tool active), `allowPositionStopDragging: false` (SL/TP cannot be dragged in this pane). The `[...positions]` spread on L61 creates a defensive copy to prevent mutation of the caller's array.
  - **L71–72:** Early return: if no position lines exist, returns only `extraPriceLines`. This avoids unnecessary concatenation.
  - **L74–75:** Early return: if no extra lines, returns position lines as-is.
  - **L77–79:** When both exist, concatenates and sorts by price ascending. The `sort` mutates the new concatenated array (not the originals), which is safe.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side overlay composition module.

- **Strengths:**
  - L61: Defensive copy `[...positions]` prevents mutation of the source array.
  - L67–68: Hardcoded `activeTool: 'none'` and `allowPositionStopDragging: false` are correct for the auxiliary pane's non-interactive context.
  - L72, L75: Early returns avoid unnecessary allocation and sorting when one of the two sources is empty.
  - L78–79: Sort by price ensures visual consistency (lines stacked lowest to highest).

- **Issues, Bugs & Risks:**
  - **L72:** When `positionLines.length === 0`, the function returns `extraPriceLines` without sorting. If `extraPriceLines` is not pre-sorted, the result will be unsorted. The caller must guarantee sorted order, or this should sort unconditionally.
  - **L78–79:** The sort comparator uses `left.price - right.price`. If `price` is not a number (e.g., `undefined` or `null`), the subtraction will produce `NaN` and the sort will be unstable. However, `PreviewOverlayPriceLine` likely guarantees `price: number`, so this is low risk.

- **Recommended Changes & Improvements:**
  - L72: Consider sorting `extraPriceLines` before returning, or document the precondition that callers must provide pre-sorted extra lines. Alternatively, always sort the final result regardless of which sources are present.

---

## `src/features/chart/calculatorInput.ts` (Lines 1–74 of 74)

- **Purpose:** Provides helpers for the +/- step buttons in the trading calculator UI on the chart screen. `resolveCalculatorPriceStep` determines the minimum price increment for a symbol (tick size, point size, or derived from digit count). `stepCalculatorInput` increments or decrements a user-typed value by one step, clamping to a minimum/maximum range and formatting the result with appropriate decimal precision.

- **Why We Use It:** The trading calculator allows users to adjust price and volume with tap buttons instead of typing. Each symbol has a different price precision (e.g., EURUSD = 5 digits = 0.00001 step, XAUUSD = 2 digits = 0.01 step). This module abstracts that complexity so the calculator UI component only needs to pass the symbol metadata and get back a formatted string. The step resolution logic (tickSize → point → digits fallback) handles varying levels of metadata completeness from the broker API.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment. Explains the purpose, the two main functions, and that it's used by the trading calculator screen.
  - **L16–18:** Imports. `parsePositiveDecimalInput` from `../../utils/decimalInput` (parses user-typed text to a number) and `resolveDecimalsFromPriceStep` from `../../utils/pricePrecision` (counts decimal places in a step value).
  - **L20–24:** JSDoc for `resolveCalculatorPriceStep`. Explains the three-tier fallback: tickSize → point → digits → undefined.
  - **L25–38:** `resolveCalculatorPriceStep(meta)` — takes an optional metadata object with `tickSize?`, `point?`, `digits?`. L29–31: iterates `[meta?.tickSize, meta?.point]`, returns the first value that is a finite number > 0. L34–37: falls back to `digits` if it's a whole number 0–8, computing `10 ** -digits`. Otherwise returns `undefined`. The digit range [0, 8] is a reasonable guard against corrupted broker data.
  - **L40–44:** JSDoc for `stepCalculatorInput`. Explains direction (+1 or -1), clamping behavior, and return type.
  - **L45–52:** Function signature: `value` (string), `direction` (-1 | 1), `step` (number | undefined), optional `fallback`, `minimum` (defaults to `step`), `maximum` (defaults to `Infinity`). The default for `minimum` being `step` is clever — it means the value can't go below one step unless overridden.
  - **L53–54:** Guard: if `step` is undefined, non-finite, or ≤ 0, returns `undefined` (buttons do nothing). This is the correct defensive check.
  - **L56–58:** Reads current value: if `value.trim()` is non-empty, parses it via `parsePositiveDecimalInput`; otherwise uses `fallback`. This handles the case where the field is empty and the app should start from the live price.
  - **L60–61:** If the current value is undefined, non-finite, or ≤ 0, returns `undefined`. This rejects invalid input gracefully.
  - **L63–65:** Computes `next = Math.min(maximum, Math.max(minimum ?? step, current + direction * step))`. The `?? step` fallback on `minimum` handles the case where `minimum` is explicitly passed as `undefined`. Then guards against non-finite or ≤ 0 results.
  - **L67–70:** Precision formatting: `decimals` is the max of `resolveDecimalsFromPriceStep(step)` and `resolveDecimalsFromPriceStep(minimum)`. This ensures the output has enough decimal places to represent both the step and the minimum precisely. The `?? 0` fallbacks handle cases where the utility returns undefined.
  - **L72:** Returns `next.toFixed(decimals)` — a string with the exact number of decimal places needed.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure client-side computation.

- **Strengths:**
  - L29–31: Three-tier fallback (tickSize → point → digits) handles incomplete broker metadata gracefully.
  - L36: Digit range validation [0, 8] prevents corrupted metadata from producing absurd step values.
  - L54: Guard on step prevents division-by-zero or infinite-step scenarios.
  - L58: Empty-field fallback allows the calculator to start from a live price when the user hasn't typed anything.
  - L69–70: Taking the max of step and minimum decimals ensures no precision is lost during formatting.
  - L50: `minimum = step` default is a sensible invariant — the value shouldn't go below one minimum increment.

- **Issues, Bugs & Risks:**
  - **L64:** `Math.min(maximum, Math.max(minimum ?? step, current + direction * step))` — if `maximum` is `Infinity` (the default), `Math.min` with `Infinity` works correctly in JS. No issue here.
  - **L64:** If `direction` is neither -1 nor 1 (e.g., 0 or 2), the function will produce unexpected results. However, the type signature `direction: -1 | 1` enforces this at compile time, so this is a low risk.
  - **L58:** `parsePositiveDecimalInput(value)` may return `undefined` for invalid strings, which is handled by L61. However, if the user types a valid positive number with more decimal places than the step allows (e.g., "1.000001" with a 0.00001 step), the next step will snap to the step grid, which is correct behavior but could surprise users who manually typed precise values.

- **Recommended Changes & Improvements:**
  - **L64:** Consider adding a comment clarifying that `minimum ?? step` handles the edge case where `minimum` is explicitly passed as `undefined` vs. the default parameter. This is subtle and could confuse future maintainers.
  - **L69–70:** The `resolveDecimalsFromPriceStep` utility should be documented for its edge cases (e.g., step = 0.1 → 1 decimal, step = 0.01 → 2 decimals). If it returns `undefined` for unexpected inputs, the `?? 0` fallback is correct but masks potential bugs upstream.


---
<!-- chunk:m18-c002 in=7189 out=4268 verified=true -->

## `src/features/chart/chartActionLaunchController.ts` (Lines 1–491 of 491)

- **Purpose:** This file implements a lightweight state-machine controller for "instant-open" chart action panels (Objects, Calculator, Analytics, Specification, Indicators). It manages a visual handoff pattern where a lightweight "launch shell" is displayed immediately on tap while the real heavy page loads behind it, then transitions through phases until the real page is drawn and the shell is removed. The controller coordinates between the chart screen (which triggers the launch), a host component (which renders/dismantles the shell), and the destination pages (which signal when they are visually ready).

- **Why We Use It:** Building heavy chart sub-pages (calculator, analytics, specification) takes significant time on mobile. Without this controller, users would see a blank screen or loading spinner after tapping a "More" menu item. This pattern ensures zero perceived latency by showing a pre-mounted shell instantly, then swapping to the real page seamlessly. The singleton pattern with global persistence survives React Native hot-reloads during development, preventing race conditions where stale timers or listeners could corrupt the launch state. The revision-based staleness detection prevents old timers/pages from hiding a newer launch.

---

- **Line-by-Line & Comment Walkthrough:**

**L1–30:** The file header comment block explains the entire architecture in plain language. Lines 1-2: File identification. Lines 4-9: Describes the "launch shell" pattern—light copies of heavy pages shown instantly on tap, with real pages opening behind and removing the cover when drawn. Lines 11-16: Documents the four phases (prepared → launching → covered → hidden) and the revision system for staleness detection. Lines 18-29: Lists the main pieces (types, factory function, shared singleton, helper exports) and explains who calls what: chart screen calls `show`/`scheduleChartActionLaunchNavigation`, host draws shells via subscriptions, real pages call `scheduleChartActionLaunchCovered`.

**L32–34:** Imports the frame scheduling utilities (`scheduleAfterVisualFrame`, `scheduleAfterVisualFrames`) used to delay operations until the next rendered frame, and `normalizeSymbol` from the domain layer for canonicalizing currency pair symbols.

**L36–44:** Defines `ChartActionLaunchDestination` as a union of five literal strings: `'objects'`, `'calculator'`, `'analytics'`, `'specification'`, `'indicators'`—the five heavy chart pages that use this instant-open cover pattern.

**L46–53:** Defines `ChartActionLaunchPhase` as a union of four literal strings: `'prepared'` (ready but hidden), `'launching'` (cover on screen), `'covered'` (real page drawn, shell hidden), `'hidden'` (nothing shown).

**L55–67:** Defines `ChartActionLaunchSnapshot` as a readonly object containing `destination`, `navigationStarted` flag, `phase`, `revision` (monotonically increasing), `symbol`, and `visible` boolean. This is the immutable state object exposed by the controller.

**L69–75:** Defines `ChartActionLaunchVisualApplier` type—a function signature that takes a destination or `null` and applies/removes the visual cover. The host component registers one of these.

**L77–92:** Defines `ChartActionLaunchController` interface—a readonly object with nine methods: `complete`, `getSnapshot`, `hide`, `isVisible`, `markCovered`, `prepare`, `registerVisualApplier`, `show`, `startNavigation`, `subscribe`. Each method takes optional `revision` parameters to reject stale operations.

**L94–96:** Defines `CHART_ACTION_LAUNCH_FALLBACK_MS = 5_000`—a 5-second safety timeout that auto-hides the cover if the real page never reports drawing. This prevents users from being stuck behind a shell.

**L98–113:** The `createSnapshot` helper function creates frozen snapshot objects. Lines 98-99 document that `visible` is true only during `'launching'` phase. Line 111 normalizes the symbol (defaulting to `'EURUSD'` if empty). Line 112 sets `visible: phase === 'launching'`.

**L115–121:** JSDoc explains this factory builds a controller; tests use their own instances, the app uses a shared singleton. Lines 118-121 document the visual handoff: `show()` reveals the lightweight screen before React constructs the real route.

**L122–124:** Factory function signature: `createChartActionLaunchController(initialSymbol = 'EURUSD')`.

**L125–126:** Creates a `Set` to store listener callbacks that get notified on state changes.

**L128–132:** Initializes three mutable variables: `fallbackTimer` (the 5-second safety timer, initially null), `snapshot` (starting state is hidden with initial symbol), `visualApplier` (host callback, initially null).

**L134–140:** `clearFallbackTimer()` helper—safely clears the timeout if it exists and is running.

**L142–146:** `publish()` helper—assigns a new snapshot and iterates through all listeners, calling them to notify of state change.

**L148–174:** `reset()` function—transitions to `'hidden'` phase. Lines 148-149 document: hides cover, returns false if already hidden. Line 150: default parameter increments revision. Line 151: checks if already hidden. Line 152: clears safety timer. Lines 154-157: if cover is visible, applies `null` to remove it immediately. Lines 159-162: returns false if already hidden. Lines 164-171: publishes new hidden snapshot, keeping destination and symbol from previous state. Line 173: returns true.

**L176–177:** Comment notes the controller is frozen (read-only). Line 177: `Object.freeze()` on the returned controller object prevents function replacement.

**L178–190:** `complete()` method—ends launch for a destination. Lines 178-179 document: ignored when destination mismatch, phase is hidden, or revision is stale. Lines 181-187: guard clause checking these three conditions. Line 189: calls `reset()`.

**L192–193:** `getSnapshot()` method—returns current state.

**L195–203:** `hide()` method—hides cover (user back navigation, failure). Lines 195-196 document: with revision parameter, only works if launch is current. Lines 197-200: guard clause for stale revision. Line 202: calls `reset()`.

**L205–206:** `isVisible()` method—returns `snapshot.visible`.

**L208–237:** `markCovered()` method—real page has drawn itself, cover no longer needed. Lines 210-211 document: ignore if destination mismatch, stale revision, or phase not launching/covered. Lines 212-218: guard clause with three conditions. Line 220: comment about stopping safety timer. Line 221: clears timer. Line 222: applies null to hide visual. Lines 224-234: comment about transitioning to covered once; publishes new snapshot with `navigationStarted: true`. Line 236: returns true.

**L239–261:** `prepare()` method—gets shell ready for symbol before tap. Lines 239-240 document: prepares for chart's current symbol so first frame shows correct symbol. Lines 244-250 document: if launch is visible OR symbol unchanged, return early—prevents chart refresh from tearing down in-flight handoff. Line 242: normalizes symbol. Lines 244-250: guard clause checking visible/symbol-unchanged. Lines 252-260: publishes prepared state with new revision.

**L263–276:** `registerVisualApplier()` method—host registers its show-cover function. Lines 263-265 document: called immediately with current state, returns removal function. Line 267: stores applier. Line 268: immediately calls applier with current visibility. Lines 270-275: returns cleanup function that only removes if applier hasn't been replaced by a newer host.

**L278–320:** `show()` method—tap handler, shows cover, starts new launch. Lines 278-279 document: returns new revision for caller to pass to real page. Line 281: clears fallback timer. Lines 283-284 document: every tap gets new revision. Line 284: increments revision. Lines 286-287 document: symbol fallback chain (given → prepared → EURUSD). Line 287: normalizes symbol. Line 289: comment about synchronous visual write before React publish. Line 290: calls applier with destination. Lines 291-297: publishes launching snapshot. Lines 299-317: sets fallback timer—lines 303-304 document checking if same launch still waiting; line 304 checks phase AND revision match; line 305 hides visual; lines 307-315 publish hidden state with incremented revision to invalidate late callbacks. Line 319: returns revision.

**L322–343:** `startNavigation()` method—marks real page opening. Lines 322-323 document: returns false if hidden/replaced/already-started. Lines 325-331: guard clause with three conditions. Lines 333-340: publishes snapshot with `navigationStarted: true`. Line 342: returns true.

**L345–349:** `subscribe()` method—adds listener, returns unsubscribe function. Line 347: adds to set. Line 348: returns delete function.

**L353–357:** Defines `ChartActionLaunchControllerGlobal` type—extends `globalThis` with two optional fields: `__rtx5ChartActionLaunchController` and `__rtx5ChartActionLaunchControllerVersion`.

**L359–360:** Defines `CHART_ACTION_LAUNCH_CONTROLLER_VERSION = 6`—bump this when controller changes shape to prevent stale controller reuse.

**L361–362:** Casts `globalThis` to the custom type and reads existing controller.

**L364–374:** The singleton initialization. Lines 364-366 document: hot-reload survival pattern; reuse only if version matches AND has required functions. Lines 367-374: conditional reuse logic checking version equality and function existence (`prepare`, `markCovered`, `registerVisualApplier`), otherwise creates new controller.

**L376–378:** Saves controller and version on global object for next reload.

**L380–388:** `completeChartActionLaunch()` exported helper—delegates to shared controller's `complete()` method.

**L390–395:** `hideChartActionLaunch()` exported helper—delegates to shared controller's `hide()` method.

**L397–405:** `markChartActionLaunchCovered()` exported helper—delegates to shared controller's `markCovered()` method.

**L407–413:** `prepareChartActionLaunch()` exported helper—delegates to shared controller's `prepare()` method. Lines 408-409 document: chart screen calls when symbol changes.

**L415–423:** `showChartActionLaunch()` exported helper—delegates to shared controller's `show()` method.

**L425–443:** `scheduleChartActionLaunchNavigation()` exported helper—schedules navigation after one visual frame. Lines 425-428 document: ensures cover is on screen before router construction, returns cancel function. Lines 433-438 define `runIfCurrent` closure checking controller agreement. Lines 440-441 document: cover must receive one frame before heavy tree evaluation. Line 442: wraps in `scheduleAfterVisualFrame`.

**L445–455:** `getVisibleChartActionLaunchRevision()` exported helper—returns revision if destination is visible. Lines 445-448 document: for pages opened without route parameters (Indicators) that read revision at mount time. Lines 453-454: returns revision only if visible AND destination matches.

**L457–490:** `scheduleChartActionLaunchCovered()` exported helper—after two frames, marks covered. Lines 457-459 document: called by each real page, waits two frames for visibility. Lines 465-469 document: requires explicit revision, rejects non-finite numbers to prevent older instances hiding newer launches. Lines 471-482: guard clauses checking visibility, destination, revision. Lines 484-489: defines `markIfCurrent` closure, wraps in `scheduleAfterVisualFrames` (plural—two frames).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side state machine controller with no network calls.

---

- **Strengths:**
  - **L16, L64, L150, L184, L198, L214, L304, L327, L467, L479:** Comprehensive revision-based staleness detection prevents race conditions from old timers or stale pages. Every state-changing method accepts an optional revision and rejects stale operations.
  - **L94-96:** The 5-second fallback timer (L96, L300-317) prevents users from being permanently stuck behind a cover if the real page fails to load.
  - **L106, L177:** Both snapshot and controller objects are frozen with `Object.freeze()`, preventing accidental mutation.
  - **L244-250:** The `prepare()` method's guard clause at L248 prevents chart refreshes from tearing down in-flight visual handoffs.
  - **L268:** Immediate invocation of the registered applier with current state ensures late-mounting hosts show the correct cover.
  - **L271-274:** The cleanup function only removes the applier if it hasn't been replaced, preventing stale cleanup from breaking newer hosts.
  - **L289-290:** Synchronous visual write before React publish ensures the cover appears immediately without waiting for React's batched updates.
  - **L353-378:** The global singleton pattern with version checking (L360, L369) survives hot-reloads while rejecting incompatible stale controllers.
  - **L440-442:** The two-frame delay pattern (L489 uses `scheduleAfterVisualFrames` plural) ensures the real page is fully rendered before hiding the cover.

---

- **Issues, Bugs & Risks:**
  - **L111:** `normalizeSymbol(symbol || 'EURUSD')` uses `'EURUSD'` as default, but this may not be appropriate for all users/regions. The default is hardcoded rather than configurable.
  - **L130:** `fallbackTimer` is typed as `ReturnType<typeof setTimeout>` which is correct for React Native, but no explicit null-check before use at L136 could be fragile if types are bypassed.
  - **L145:** `listeners.forEach((listener) => listener())` iterates a Set while listeners could theoretically modify it during iteration (if a listener unsubscribes). This could cause skipped notifications.
  - **L150:** Default parameter `revision = snapshot.revision + 1` means every call to `reset()` without explicit revision increments it, which could cause unexpected behavior if callers don't understand the revision lifecycle.
  - **L215:** The condition `snapshot.phase !== 'launching' && snapshot.phase !== 'covered'` allows `markCovered` to be called multiple times on a `'covered'` phase, though L226 guards against redundant publishes.
  - **L287:** The fallback chain `symbol || snapshot.symbol || 'EURUSD'` could silently use stale symbols if the caller passes an empty string instead of undefined/null.
  - **L300-317:** The fallback timer at L300 uses a closure over `revision` but checks `snapshot.revision === revision` at L304. If the snapshot object is mutated between timer creation and execution (unlikely with frozen objects, but possible in edge cases), this could fail.
  - **L367-374:** The singleton reuse logic checks for three specific functions (`prepare`, `markCovered`, `registerVisualApplier`) but doesn't check for the newer ones added later. If more methods are added in future versions, the version check alone may not catch all incompatibilities.
  - **L467:** `!Number.isFinite(revision)` rejects `NaN` and `Infinity` but also rejects `0`, which is a valid revision. However, L284 starts revisions at 1, so this is likely intentional.

---

- **Recommended Changes & Improvements:**
  1. **L145:** Replace `listeners.forEach((listener) => listener())` with `Array.from(listeners).forEach((listener) => listener())` to create a safe snapshot before iteration, preventing issues if listeners unsubscribe during notification.
  
  2. **L111, L242, L287:** Extract the default symbol `'EURUSD'` to a constant at the top of the file (e.g., `const DEFAULT_SYMBOL = 'EURUSD'`) or make it configurable via the factory parameter to support regional defaults.
  
  3. **L367-374:** Add a comment explaining why only three specific functions are checked for compatibility, or make the version check the sole validation mechanism if the function checks become stale.
  
  4. **L150:** Add explicit documentation about the revision increment behavior in the JSDoc for `reset()` to clarify that omitting the revision parameter always increments it.
  
  5. **L215:** Consider simplifying the phase check to `!['launching', 'covered'].includes(snapshot.phase)` for better readability, though this is minor.
  
  6. **L360:** Add a changelog comment above `CHART_ACTION_LAUNCH_CONTROLLER_VERSION` documenting what changed in each version bump (e.g., `// v6: Added markCovered, registerVisualApplier`).
  
  7. **L467:** Consider using `Number.isInteger(revision) && revision > 0` instead of `Number.isFinite(revision)` to explicitly require positive integers, matching the actual revision semantics.


---
<!-- chunk:m18-c003 in=6802 out=3613 verified=true -->

## `src/features/chart/ChartActionLaunchHost.tsx` (Lines 1–448 of 448)

- **Purpose:** This file implements `ChartActionLaunchHost`, a root-mounted React Native component that provides instant visual feedback when the user taps a "heavy" chart action (Objects, Calculator, Analytics, Specification, Indicators). It creates hidden full-screen overlay layers that immediately become visible on tap using `setNativeProps` (bypassing React's reconciliation cycle), so the user perceives zero-latency response. The real page loads underneath; once it's drawn, the cover hides automatically. The host also manages Android back-button behavior, pending back presses during route transitions, and back-guard timers to prevent re-entrance.

- **Why We Use It:** On mobile trading terminals, "heavy" destinations (analytics, calculator, etc.) are full-featured pages with complex layouts. Loading them synchronously on tap would cause visible lag. This host pattern — an opaque cover that appears in the very first frame after a tap, then dissolves once the real page is committed — is a common mobile optimization to mask navigation latency. The component is consumed by the launch controller (`chartActionLaunchController`), which orchestrates which destination is visible and manages revision-based state to prevent stale updates. This file is the sole host that registers with that controller and provides the imperative native-layer flip mechanism.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–26:** File header comment block. Describes the component's role: mounted once at root, holds four (actually five) hidden layers for heavy destinations, uses `setNativeProps` for zero-frame visibility, handles back logic, and lists the main pieces (destinations, controller subscription, styles). Notes dependencies: launch controller, shell component, navigation helpers.

  - **L28–50:** Import block. Imports `usePathname` and `useRouter` from `expo-router` (routing context); React hooks (`useCallback`, `useEffect`, `useLayoutEffect`, `useMemo`, `useRef`, `useSyncExternalStore`, `type RefCallback`); `BackHandler`, `StyleSheet`, `View` from `react-native`; the controller singleton and its type from `./chartActionLaunchController`; `ChartActionLaunchShell` component; `scheduleAfterVisualFrame` utility; and `safeRouterBack`/`scheduleBackNavigationAfterVisualFrame` from navigation utils. Each import is purposeful: expo-router for pathname tracking, `useSyncExternalStore` for controller state, BackHandler for Android back press interception.

  - **L52–59:** `CHART_ACTION_LAUNCH_DESTINATIONS` constant array. Defines five destinations in drawing order: `'objects'`, `'calculator'`, `'analytics'`, `'specification'`, `'indicators'`. The comment says "four" but the array contains five entries — a minor documentation inconsistency introduced when `'indicators'` was added.

  - **L61–68:** `CHART_ACTION_LAUNCH_PATHS` constant record. Maps each destination to its router path (e.g., `'objects'` → `'/chart/objects'`). Used to detect when the real page's route has become the current screen, enabling deferred back-press resolution.

  - **L70–78:** Component declaration `ChartActionLaunchHost()`. JSDoc explains it's a root-level retained cover using the sidebar's imperative native-layer flip. Immediately initializes `router` (from `useRouter()`) for navigation and `pathname` (from `usePathname()`) for route tracking.

  - **L80–82:** `pathnameRef` — a `useRef` that mirrors the latest `pathname` value. Comment explains it's for use inside callbacks that cannot close over the current pathname due to React's closure semantics. This ref is updated on every render at L236.

  - **L84–85:** `backInFlightRef` — boolean ref set to `true` while a back action is running. Prevents duplicate back presses (double-tap on back button, or hardware + software back simultaneously).

  - **L87–92:** `pendingBackRef` — ref holding an object `{ destination, revision }` or `null`. Represents a back press that was received before the real page's route was active; it is resolved when the route path matches the destination path. The `revision` field ensures stale pending back presses (from a prior controller state) are discarded.

  - **L94–95:** `backGuardTimerRef` — ref to a `setTimeout` return value. Arms a guard timer that resets `backInFlightRef` after a configurable delay, preventing stuck "back in flight" states if the navigation callback never fires.

  - **L97–98:** `layerRefs` — ref holding a partial record mapping each destination to its native `View` instance. These refs allow imperative `setNativeProps` calls on each layer without triggering React re-renders.

  - **L100–106:** `nativeVisualDestinationRef` — ref tracking which destination is currently visually active on the native side. Initialized from the controller's current snapshot (visible state), so if the host mounts mid-transition, it picks up the correct initial state.

  - **L108–137:** `layerRefSetters` — `useMemo` with empty dependency array (created once). Creates an object of ref callbacks, one per destination. Each callback stores the `View` ref in `layerRefs.current[destination]`, then checks if the layer should be visible per the controller snapshot. If visible, sets `accessibilityElementsHidden: false`, `pointerEvents: 'auto'`, and the visible style; otherwise hides it. Uses `setNativeProps` for zero-frame visual update. The `as Record<...>` cast at L137 ensures TypeScript compatibility with `RefCallback<View>`.

  - **L139–156:** `sweepVisualDestinationNow` — `useCallback` that iterates ALL destinations and sets each layer's visibility based on the given `visualDestination`. Used on first application (when initial state is unknown) and after route changes. Sets accessibility, pointer events, and styles via `setNativeProps` on each layer, then updates `nativeVisualDestinationRef`.

  - **L158–186:** `applyVisualDestinationNow` — `useCallback` optimized for incremental updates on each tap. Only hides the *previous* destination's layer (if different from the new one) and shows the new one, avoiding unnecessary native prop updates on other layers. Uses `setNativeProps` for zero-frame application. Updates `nativeVisualDestinationRef.current` at the end.

  - **L188–225:** `subscribeAfterVisualFrame` — `useCallback` that wraps the controller's subscription mechanism. Creates a `notify` function that defers React state updates to the next visual frame using `scheduleAfterVisualFrame`. Uses `cancelled` and `scheduled` flags to coalesce multiple controller changes within a single frame into one React notification. Returns an unsubscribe function that sets `cancelled = true`, cancels any pending delivery, and unsubscribes from the controller.

  - **L227–233:** `useSyncExternalStore` call. Subscribes the component to the controller's state changes via `subscribeAfterVisualFrame`, using the controller's `getSnapshot` for both client and server snapshots. This allows the component to re-render when the controller's state (e.g., symbol) changes, enabling the shell to display the correct symbol.

  - **L235–236:** `pathnameRef.current = pathname` — updates the ref on every render to track the latest route path. This is intentionally done outside `useEffect` to ensure the ref is always current for callbacks that read it synchronously.

  - **L238–248:** `armBackGuard` — `useCallback` that clears any existing timer and sets a new `setTimeout` to reset `backInFlightRef.current = false` after `delayMs`. Prevents the back-in-flight guard from permanently blocking future back presses if a navigation callback is lost.

  - **L250–278:** `finishCommittedBack` — `useCallback` that completes a back press after the real page is confirmed open. First checks if the controller state still matches the expected destination and revision (guards against stale state from a prior launch cycle). If stale, clears `pendingBackRef` and allows new back presses. If valid, hides the cover via `chartActionLaunchController.hide(revision)`, arms a 700ms back guard, and schedules `safeRouterBack` to pop back to the chart tab after the next visual frame.

  - **L280–293:** `useEffect` for pending back resolution. Runs after every render and when `pathname` changes. If `pendingBackRef` is set and the current pathname matches the pending destination's path, calls `finishCommittedBack` to complete the deferred back press. This handles the case where the user presses back before the real page's route becomes active.

  - **L295–330:** `closeLaunch` — `useCallback` handling the back action (arrow or Android hardware button). First checks if a cover is visible and not already in-flight. If `navigationStarted` is false, hides the cover immediately (the real page hasn't opened yet). If `navigationStarted` is true but the current pathname doesn't match the destination path, stores a pending back press for later resolution. If the pathname matches, calls `finishCommittedBack` immediately.

  - **L332–353:** `useLayoutEffect` for controller registration. Registers a visual applier callback with the controller. Uses `firstApplication` flag (closure variable) to distinguish the initial sweep (all layers) from subsequent incremental updates. On subsequent calls, clears any pending back state and applies the new visual destination. Returns the controller's `registerVisualApplier` unsubscribe function for cleanup.

  - **L355–361:** `useEffect` cleanup on unmount. Clears `pendingBackRef` and cancels any active `backGuardTimerRef` timeout. Prevents memory leaks and stale timers after the component is removed.

  - **L363–381:** `useEffect` for Android back button handling. Registers a `hardwareBackPress` listener. If `backInFlightRef` is true, swallows the press (returns `true`). If the controller reports no visible layer, returns `false` (let the app handle it normally). Otherwise calls `closeLaunch()` and returns `true` (consumed). Cleanup removes the subscription.

  - **L383–416:** JSX return. The host is a `View` with `pointerEvents="box-none"` (allows touches through empty areas) and full-screen absolute positioning. Maps over all destinations, rendering each as a `View` layer with `collapsable={false}` (prevents Android from collapsing the view), dynamic `pointerEvents`, accessibility props, and styles based on `visualActive`. Each layer contains a `ChartActionLaunchShell` with `active`, `destination`, `symbol`, and `onBack` props.

  - **L419–447:** `StyleSheet.create` block. Defines four styles: `hostRoot` (absolute fill, elevation/zIndex 49), `layer` (absolute fill), `layerHidden` (elevation 0, opacity 0, zIndex 0), and `layerVisible` (elevation 1, opacity 1, zIndex 1). The high elevation on `hostRoot` ensures it sits above all normal screens.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side UI component with no network calls. It interacts with the in-memory `chartActionLaunchController` singleton.

- **Strengths:**
  - **L111–137:** The `useMemo` with empty deps for `layerRefSetters` ensures ref callbacks are stable across renders, preventing unnecessary child re-renders.
  - **L142–156:** `sweepVisualDestinationNow` provides a "full reset" path that guarantees all layers are in the correct state after uncertain conditions (e.g., first mount).
  - **L160–186:** `applyVisualDestinationNow` optimizes the common case by only touching the changed layer, reducing native prop updates.
  - **L192–225:** The `subscribeAfterVisualFrame` pattern elegantly coalesces multiple controller changes within a frame, preventing React work from blocking the tap response.
  - **L256–268:** Revision-based stale-state detection in `finishCommittedBack` prevents race conditions where a back press from a previous launch cycle could corrupt the current state.
  - **L366–378:** Proper Android hardware back press handling with guard against re-entrance.
  - **L399:** `collapsable={false}` prevents Android from optimizing away the wrapper view, ensuring `setNativeProps` works reliably.

- **Issues, Bugs & Risks:**
  - **L52–59:** The comment says "four hidden layers" but the array contains five destinations (`'indicators'` was added). This is a stale documentation comment that could confuse future developers. The comment at L6 also says "four."
  - **L102–106:** The initialization of `nativeVisualDestinationRef` calls `chartActionLaunchController.getSnapshot()` twice. If the controller state changes between the two calls (unlikely in synchronous JS but theoretically possible with concurrent features), the two values could be inconsistent.
  - **L239–248:** `armBackGuard` uses `setTimeout` with a fixed delay (700ms or 100ms). If the component unmounts and remounts quickly, the previous timer's callback could fire on a stale ref. However, the cleanup at L356–361 clears the timer, mitigating this.
  - **L292:** `finishCommittedBack` is called inside a `useEffect` without a dependency on `pendingBackRef.current` (which is a ref, not reactive). This means the effect only re-runs when `pathname` or `finishCommittedBack` changes. If the pending back is set but the pathname hasn't changed yet, the effect won't fire until the next pathname change — which is the intended behavior, but relies on the pathname ref update at L236 happening in the same render.
  - **L335:** The `firstApplication` flag is a closure variable inside `useLayoutEffect`. If the effect is re-registered (due to dependency changes at L353), `firstApplication` resets to `true`, which could cause an unintended full sweep. However, the dependencies (`applyVisualDestinationNow`, `sweepVisualDestinationNow`) are stable (`useCallback` with empty deps), so this shouldn't happen in practice.
  - **L392–413:** The JSX renders all five layers simultaneously but hides inactive ones via opacity/zIndex. This means all five `ChartActionLaunchShell` components are mounted at all times, which could be a memory/performance concern if the shells are heavy. The comment at L7 describes them as "light copies," suggesting this is intentional.

- **Recommended Changes & Improvements:**
  1. **Update comments at L6 and L52** to say "five" instead of "four" to reflect the addition of the `'indicators'` destination.
  2. **L102–106:** Consider calling `getSnapshot()` once and caching the result to avoid the double-call pattern: `const initial = chartActionLaunchController.getSnapshot(); const initialVisible = initial.visible ? initial.destination : null;`
  3. **L239–248:** Add a guard inside the `setTimeout` callback to check if the component is still mounted (e.g., via a `mountedRef`) before resetting `backInFlightRef`, as an extra safety measure beyond the cleanup effect.
  4. **Consider lazy mounting:** If `ChartActionLaunchShell` instances become heavy, consider mounting them only when their destination is first activated, then keeping them mounted for subsequent activations. This would reduce initial render cost while preserving the zero-latency feedback pattern.
  5. **L392–413:** Add a `React.memo` wrapper around `ChartActionLaunchShell` to prevent unnecessary re-renders of inactive shells when the snapshot changes (e.g., symbol updates while only one shell is active).


---
<!-- chunk:m18-c004 in=10305 out=4237 verified=true -->

## `src/features/chart/ChartActionLaunchShell.tsx` (Lines 1–587 of 587)

- **Purpose:** This file provides a lightweight "first frame" placeholder shell for four heavy chart sub-pages — Objects, Calculator, Analytics, and Specification. When a user taps one of these items in the chart's "More" menu, this shell is rendered instantly to give immediate visual feedback while the real, data-heavy page is still being constructed underneath. Objects (and Indicators) get a special treatment: their full display-only copy is pre-built during idle time after the chart appears, so the transition to the real page is visually seamless. The shell mimics the real page's header and opening cards using static placeholder values (dashes, fixed samples) rather than live data.

- **Why We Use It:** Heavy chart pages (Calculator with margin calculations, Analytics with performance data, Specification with instrument details, Objects with the full object list) are expensive to mount — they trigger queries, candle calculations, editor trees, and timers. Without this shell, users would see a blank screen or loading spinner after tapping. This component provides an instant "visual bridge" that makes navigation feel responsive. It is consumed by `ChartActionLaunchHost` which manages its lifecycle. The pre-built Objects/Indicators variant eliminates the visual gap entirely by having the full copy ready before the user even taps.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–27:** File-level documentation comment block. Explains the component's role as a "first frame" copy for four heavy chart pages, clarifies that values show dashes instead of real data, and lists the main pieces (shell, Objects body, Calculator/Analytics/Specification bodies, helpers, styles). Also includes trading domain glossary (lot, margin, spread, leverage) for developer onboarding.

  - **L29–50:** Import declarations. Pulls in `Ionicons`, React hooks (`memo`, `useEffect`, `useMemo`, `useState`, `useSyncExternalStore`, `ReactNode`), React Native primitives (`Platform`, `StyleSheet`, `Text`, `View`), `useSafeAreaInsets`, the domain `normalizeSymbol`, i18n `useTranslation`, theme utilities (`useActiveOrDeferredThemeMode`, `FastPressable`, `GDark`, `GLight`, `ThemeColors`), the idle-time scheduler (`scheduleIdleWork`), the chart action launch destination type, the Objects scope store (`getChartObjectsLaunchScope`, `subscribeChartObjectsLaunchScope`), the `ObjectsLaunchPage`, `IndicatorsLaunchPage`, and typography constants (`FONT_SIZE`, `FONT_WEIGHT`). The comment at L29–31 summarizes all imports and their purposes in plain language.

  - **L52–60:** Type definition for `ChartActionLaunchShellProps`. Four readonly properties: `active` (optional boolean — whether this shell is currently shown), `destination` (which page copy to render), `onBack` (callback for the back button), and `symbol` (the trading instrument). The JSDoc on L55 explains the `active` flag: keep the header mounted but only build the body when visible.

  - **L62–66:** JSDoc for the exported `ChartActionLaunchShell` component. Describes it as an "always-mounted, deliberately lightweight first frame" that mirrors headers and opening cards without starting queries, calculations, timers, or editor trees.

  - **L67–72:** Component declaration wrapped in `memo()` for render suppression when props haven't changed. Destructures `active`, `destination`, `onBack`, and `symbol` with a default of `false` for `active`.

  - **L73–75:** Symbol normalization: `normalizeSymbol(symbol || 'EURUSD')` provides a fallback to EURUSD if symbol is empty/null, then removes forward slashes so "EUR/USD" becomes "EURUSD" for title display. The comment explains the slash-removal purpose.

  - **L77–78:** Safe area insets for the phone's status bar, used to push the header below it.

  - **L80–83:** Theme mode resolution via `useActiveOrDeferredThemeMode(active, 240)`. The comment explains that hidden shells follow theme changes only after a 240ms delay, preventing four hidden shells from slowing down the theme switch itself. This is a performance optimization for the "More" menu scenario.

  - **L85–87:** Color set selection (`T`), translation function extraction, and a note that styles are memoized.

  - **L89–90:** `useMemo` for styles keyed on `[T, isDark]`. The comment explains what `useMemo` does — a plain-language explanation for the pattern.

  - **L92–101:** Title resolution: a chain of ternary expressions mapping `destination` to translated strings. 'objects' → `t('Objects')`, 'indicators' → `t('Indicators')`, 'calculator' → `t('Calculator')`, 'analytics' → `t('Analytics')`, else → `t('Specification')`. The comment notes these are translated header titles.

  - **L103–111:** `bodySafeAreaStyle` computed for iOS only — adds safe area insets as padding to `left`, `right`, and `bottom`. Set to `undefined` on other platforms. This prevents content from being hidden under notches or home indicators on iOS.

  - **L113–150:** Header JSX block. A `View` with inline styles combining `styles.header` with dynamic `paddingTop` (safe area inset + 8) and iOS-specific left/right padding. Contains:
    - **L124–139:** `FastPressable` back button with `arrow-back` icon. Uses `activateOnPressIn`, `activateOnTouchStart`, `unstable_pressDelay={0}` for zero-latency response. `latencyLabel` is set for performance profiling. `hitSlop` of 20px on all sides provides a large touch target. The comment explains the instant-feeling design.
    - **L141–145:** Header title `Text` with `numberOfLines={1}` and `adjustsFontSizeToFit`. Shows just the page name for 'objects'/'indicators', otherwise appends ` · ${displaySymbol}` (e.g., "Calculator · EURUSD").
    - **L147–148:** Empty `View` with `backButton` styles as a spacer to keep the title centered (symmetric with the back button).

  - **L152–176:** Return statement for the full shell. Root `View` has a `testID` for testing. The body rendering logic:
    - **L157–161:** For 'objects' destination, renders `ObjectsLaunchBody` (which includes its own header); for 'indicators', renders `IndicatorsLaunchBody`; otherwise uses the built-in `header`.
    - **L165–174:** Conditional body rendering only when `active` is true. Calculator → `CalculatorLaunchBody`, Analytics → `AnalyticsLaunchBody`, Specification → `SpecificationLaunchBody`. The comment explains: hidden shells keep only the header, so inactive shells cost almost nothing.

  - **L179–182:** Helper type aliases: `LaunchStyles` is the return type of `makeStyles`, and `Translate` is a string-keyed translation function type.

  - **L184–192:** Constants for idle-time build scheduling. `OBJECTS_LAUNCH_PAGE_BUILD_DELAY_MS = 120` — wait 120ms after chart is ready. `OBJECTS_LAUNCH_PAGE_IDLE_TIMEOUT_MS = 800` — maximum 800ms timeout. Comments explain the timing rationale. `isChartObjectsLaunchPrepared` is a snapshot getter checking if the chart's Objects launch scope is non-null.

  - **L194–257:** `ObjectsLaunchBody` component. JSDoc (L194–199) explains it is a display-only copy built in advance, staying mounted so the tap shows the finished page instantly.
    - **L216–220:** `useSyncExternalStore` subscribes to the chart's Objects scope store. The comment explains this hook pattern for reading external state. Uses the same function for both client and server snapshots (SSR safety).
    - **L222–224:** `useState` for `built` flag — tracks whether the Objects page copy has been constructed.
    - **L228–251:** `useEffect` with three branches: if already built → return (no-op), if `active` → set built immediately (user tapped before idle build), if not `prepared` → wait, otherwise schedule idle work with 120ms delay / 800ms timeout. The cleanup function returned by `scheduleIdleWork` cancels if the shell unmounts.
    - **L254–256:** Renders `ObjectsLaunchPage` when `built || active`, otherwise shows the fallback header.

  - **L259–305:** `IndicatorsLaunchBody` component. Structurally identical to `ObjectsLaunchBody` but renders `IndicatorsLaunchPage` instead of `ObjectsLaunchPage`. The JSDoc (L259–263) explains it works the same way: pre-built in idle time, kept mounted, real screen removes it after layout.
    - **L276–280:** Same `useSyncExternalStore` pattern for the Objects scope (shared between Objects and Indicators since the radial menu triggers both).
    - **L282–302:** Same `useState`/`useEffect` build pattern as Objects.
    - **L304:** Renders `IndicatorsLaunchPage` when built/active, otherwise fallback header.

  - **L307–375:** `CalculatorLaunchBody` — a static mockup of the trading calculator's opening UI. Contains:
    - **L320–326:** Buy/Sell segmented control with Buy active (static, non-interactive — purely visual).
    - **L328–334:** Volume stepper field with minus/plus icons and "0.01" default value.
    - **L336–341:** Leverage picker showing "1:2000 (Account leverage)" as a fixed sample.
    - **L343–349:** "Open at" price field with placeholder "Market price".
    - **L351–357:** "Close at" price field with placeholder "0.000".
    - **L359–372:** Summary card with five rows (Required Margin, Free Margin, Max Lots, Commission, Spread), each showing a dash "—" as placeholder value with an info icon. Last row uses `rowLast` style to remove the bottom border.

  - **L377–436:** `AnalyticsLaunchBody` — static mockup of the Analytics page. Contains:
    - **L394–408:** Performance card with five time periods (Hour, Today, Week, Month, Year), each showing an up arrow and "0.00%".
    - **L410–427:** Daily Range card with a "Live" pill (colored dot + text), a hero price placeholder "—", a range bar at 52% fill, and Low/High labels.
    - **L429–433:** High Margin Requirements card with title and subtitle only (static text).

  - **L438–487:** `SpecificationLaunchBody` — static mockup of the Specification page. Contains:
    - **L450–458:** Array of six info row labels (Minimum volume, Maximum volume, Step, Contract size, Spread, Stop level).
    - **L460–486:** Rendering: Trading Hours section with clock icon, "Loading..." text, and "--:--:--" placeholder; Info section with rows showing dashes as values.

  - **L489–497:** Two tiny helper components: `SectionLabel` (grey uppercase title above a card) and `FieldLabel` (grey label above an input field). Both accept `children` and `styles`.

  - **L499–573:** `createChartActionShellStyles` function — builds all styles for one theme. Uses `surface` variable (glass2 in dark, white in light) for card backgrounds. Defines styles for: root, header, backButton, headerTitle, body, sectionLabel, card, rowLast, actionLabel, actionSubtitle, segmented/segment controls, field labels, stepper/select fields, field values, summary rows, analytics cards, performance items, live pill, hero price, range bar, trading hours card, and time icon.

  - **L575–586:** Module-level pre-built style caches. `DARK_CHART_ACTION_SHELL_STYLES` and `LIGHT_CHART_ACTION_SHELL_STYLES` are created at module load time. The `makeStyles` function returns cached styles for standard dark/light themes via reference equality (`T === GDark`, `T === GLight`), falling back to creating new styles for custom color sets. Comment at L575–576 explains: "Build the dark and light style sets once when the app loads, so a shell never builds styles during a tap."

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This component is purely a UI placeholder; it does not make any network requests or use WebSocket connections.

- **Strengths:**
  - **L82–83:** Deferred theme mode (`useActiveOrDeferredThemeMode(active, 240)`) is a smart performance optimization — hidden shells don't eagerly react to theme changes, preventing unnecessary re-renders of background components.
  - **L126–136:** `FastPressable` with `activateOnPressIn` and `unstable_pressDelay={0}` ensures the back button responds on first touch-down, not finger lift, making the shell feel instant.
  - **L188–189:** Idle-time scheduling constants with specific delays (120ms/800ms) show careful tuning — building happens after the chart's critical first frames.
  - **L577–578:** Pre-cached style sets at module level eliminate style creation during tap interactions, which is critical for perceived performance on low-end devices.
  - **L216–220:** `useSyncExternalStore` correctly handles external state synchronization for the Objects scope, providing both client and server snapshot functions for SSR compatibility.
  - **L165–174:** Conditional body rendering (only when `active`) means inactive shells have minimal memory/render cost.
  - **L74:** Defensive fallback `symbol || 'EURUSD'` prevents crashes on null/undefined symbol.

- **Issues, Bugs & Risks:**
  - **L93–101:** The title resolution chain uses cascading ternaries. If a new `ChartActionLaunchDestination` value is added to the type union but not handled here, it will silently fall through to `t('Specification')`, which could confuse developers. A lookup map or exhaustive switch would be safer.
  - **L254–256 / L304:** The `built || active` pattern means once `built` is true, it stays true forever (no reset mechanism). If the shell is hidden and re-shown after a theme change, the pre-built page may show stale colors since the `ObjectsLaunchPage`/`IndicatorsLaunchPage` receives `isDark` but the built state persists. This could cause a visual inconsistency during theme transitions if the child component caches its own styles.
  - **L284–302:** The `IndicatorsLaunchBody` is an exact duplicate of `ObjectsLaunchBody`'s logic (L228–251) but renders `IndicatorsLaunchPage`. This duplication means any future bug fix must be applied in two places. A shared hook (e.g., `useIdleBuiltPage`) would reduce maintenance risk.
  - **L362:** The `summaryRow` rendering uses `label` as key in a `.map()`. If two translated labels happen to be identical (unlikely but possible with translations), React would warn about duplicate keys. Using `index` as key would be less safe; using a composite key would be ideal.
  - **L339:** Hard-coded "1:2000 ({t('Account leverage')})" as leverage sample value. The number "1:2000" is not translated and won't match the actual account's leverage ratio, potentially confusing users if their account uses different leverage.
  - **L417:** The `livePill` uses `T.up` for the dot color but does not check if this property exists on `ThemeColors`. If a custom theme doesn't define `up`, this would render `undefined` as background color.
  - **L152–176:** The conditional rendering structure for 'objects' and 'indicators' destinations at L157–161 places the body outside the `active` guard at L165, while other destinations place their body inside. This asymmetry could cause confusion: for 'objects'/'indicators', the body is always rendered (via the special body components), but for calculator/analytics/specification, the body only renders when `active`. This is intentional per the design but makes the code harder to reason about.

- **Recommended Changes & Improvements:**
  1. **Extract shared idle-build logic** (L228–251 and L284–302) into a reusable custom hook like `useDeferredIdleBuild(prepared, active)` to eliminate duplication between `ObjectsLaunchBody` and `IndicatorsLaunchBody`.
  2. **Replace the cascading ternary for title resolution** (L93–101) with a lookup map: `const DESTINATION_TITLES: Record<ChartActionLaunchDestination, string> = { objects: t('Objects'), ... }`. This makes adding new destinations type-safe and obvious.
  3. **Make leverage sample dynamic or generic** at L339 — instead of hardcoding "1:2000", use a neutral placeholder like "1:{N}" or fetch the actual account leverage to avoid user confusion.
  4. **Add a `themeMode` dependency to the `built` state** in `ObjectsLaunchBody` and `IndicatorsLaunchBody`, or reset `built` when the theme changes, so re-showing the shell after a theme switch shows the correct colors.
  5. **Use composite keys** in `.map()` calls (L362, L397, L477) — e.g., `key={\`${label}-${index}\`}` — to guard against duplicate translated strings across locales.
  6. **Add a comment or type guard** at L157 clarifying why 'objects'/'indicators' render their body unconditionally (their body components handle the `active` flag internally) while other destinations use the `active` guard in the parent.


---
<!-- chunk:m18-c005 in=8852 out=4505 verified=true -->

## `src/features/chart/ChartAnalyticsScreen.tsx` (Lines 1–487 of 1393)

- **Purpose:** This file implements the `ChartAnalyticsScreen` — a full-screen analytics panel accessible from the chart's "More" menu. It displays five sections: a Performance Snapshot (price change over Hour/Today/Week/Month/Year), a Daily Range card (live price, low/high, position-in-range bar), a High Margin Requirements card, a Trading Signal card, an Events card, and a News card. All data is live — fetched from WebSocket streams (`useMarketData`, `useLiveCandles`) and REST (`fetchBrokerNews`). It participates in the instant-open launch cover removal workflow via `chartActionLaunchController`.

- **Why We Use It:** This screen provides the user with contextual market intelligence (performance metrics, volatility, news, margin warnings) without leaving the chart workflow. The modular card-based layout allows each data section to be independently toggled/expanded. It consumes shared hooks (`useMarketData`, `useLiveCandles`) to avoid duplicating WebSocket subscriptions, and it respects the app's theming system (dark/light), i18n, and navigation conventions.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–32:** File-level header comment block. Describes the file's purpose (analytics page from "More" menu), lists the three main data sources (quotes WebSocket, candle stream, `/api/v2/depth/{symbol}` + binary `0x24`, `GET /api/v1/news`), enumerates the four main code sections (formatting helpers, ChartAnalyticsScreen component, JSX, styles), defines trading terminology (bid/ask, leverage, margin), and documents the launch controller integration pattern.

  - **L34–35:** Imports `FastPressable` aliased as `Pressable`. The `FastPressable` component responds to touches faster than the standard React Native `Pressable`, used for better UX on tap targets.

  - **L37–42:** JSDoc block identifying this as a Chart Feature UI component rendering fundamental data, news feeds, HMR periods, and performance metrics.

  - **L44–72:** Import block. Imports: `Ionicons` (icon set), `useLocalSearchParams`/`Stack`/`useRouter` (expo-router navigation), `useIsFocused` (screen focus detection), React core hooks (`useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`), React Native primitives (`ScrollView`, `StyleSheet`, `Text`, `View`, `LayoutAnimation`, `Linking`, `Platform`), `useSafeAreaInsets` (status bar padding), `Screen` (shared wrapper), `useTranslation` (i18n), `useIsDarkTheme` (theme mode), `useUserPreferences` (user chart timeframe), `useTheme`/`ThemeColors` (color tokens), `spacing`/`FONT_SIZE`/`FONT_WEIGHT` (design tokens), `useMarketData` (WebSocket quote subscriptions), `useLiveCandles` (candle stream hook), `safeRouterBack` (safe navigation), `formatBackendPrice`/`formatBackendDailyChange` (price formatting), `scheduleChartActionLaunchCovered` (instant-open cover removal), news API types and functions (`BrokerNewsError`, `deriveNewsSymbolCurrencies`, `fetchBrokerNews`, `BrokerNewsErrorKind`, `BrokerNewsItem`), and `DepthOfMarketPanel` (L2 depth sub-component).

  - **L74–76:** `PERF_LABELS` — a const tuple of five performance period labels: 'Hour', 'Today', 'Week', 'Month', 'Year'. Used as the iteration source for the Performance Snapshot card.

  - **L78–80:** `PERF_CANDLE_COUNTS` — a Record mapping each label to its duration in minutes (Hour=60, Today=1440, Week=10080, Month=43200, Year=525600). These values define how many candles back each period looks for the performance calculation.

  - **L82–93:** `TIMEFRAME_MINUTES` — a Record mapping chart timeframe strings (M1, M5, M15, M30, H1, H4, D1, W1, MN) to their minute durations. Used to convert period minute-counts into candle counts for the current chart timeframe.

  - **L95:** `NEWS_PREVIEW_COUNT = 3` — constant for the number of news items shown in collapsed preview mode.

  - **L97–102:** `formatTime(unixSec)` — converts a Unix timestamp in seconds to "HH:MM" string in local timezone. Uses `Date` constructor with milliseconds, pads hours and minutes to 2 digits. Used for sparkline/candle time labels.

  - **L104–114:** `formatNewsAge(publishedAtMs)` — converts a timestamp in milliseconds to a human-readable "age" string. Returns empty string for invalid/zero input. Uses progressive thresholds: "Just now" (<60s), "Xm ago" (<60min), "Xh ago" (<24h), "Xd ago" (≥24h). This provides relative time display for news items.

  - **L116–120:** `getDecimals(sym)` — heuristic for price decimal precision. Returns 3 for JPY-containing symbols (e.g., USD/JPY), 5 for all others. Used as fallback when the server doesn't supply `digits` in the quote.

  - **L122–126:** `ChartAnalyticsScreen` function declaration — exported React component. Route parameters: `launchRevision` (optional, for instant-open cover tracking) and `symbol` (the trading pair).

  - **L128–131:** `useLocalSearchParams` destructures `launchRevision` and `symbol` from the route with TypeScript generics.

  - **L133–137:** Retrieves `router`, theme object `T`, dark mode flag `isDark`, and safe area insets. These are used for rendering, styling, and header padding.

  - **L139–141:** `useMemo` for styles — memoizes `makeStyles(T, isDark)` result, recalculating only when theme or dark mode changes. This avoids unnecessary StyleSheet recreation on every render.

  - **L143–144:** `isScreenFocused` from `useIsFocused()` — boolean indicating whether this screen is currently visible/focused. Used to gate live data subscriptions.

  - **L146–150:** `parsedLaunchRevision` converts the string route param to a number. `resolvedLaunchRevision` is the number if finite, otherwise `undefined`. This guards against non-numeric route params.

  - **L152–155:** Two refs: `launchBodyLaidOutRef` (whether the page body has been laid out), `scheduledCoverageRevisionRef` (tracks which revision's cover was already scheduled for removal, preventing duplicate calls).

  - **L157–174:** `scheduleLaunchCoverageIfReady` — a `useCallback` that attempts to schedule the instant-open cover removal. Guards: must be focused, must have a resolved revision, must have been laid out, and must not have already scheduled this exact revision. On success, stores the revision in the ref and calls `scheduleChartActionLaunchCovered('analytics', resolvedLaunchRevision)`. The comment explains each guard condition clearly.

  - **L176–180:** `handleLaunchBodyLayout` — `useCallback` triggered when the page's body View gets its layout. Sets `launchBodyLaidOutRef.current = true` and calls `scheduleLaunchCoverageIfReady()` to attempt cover removal.

  - **L182–186:** `useEffect` that calls `scheduleLaunchCoverageIfReady()` whenever its dependency changes. This handles the case where focus/revision changes after initial layout.

  - **L188:** `useTranslation()` destructures `t` for internationalization string lookup.

  - **L190–192:** `currentSymbol` defaults to 'EUR/USD' if no symbol route param is provided. `chartTimeframe` reads the user's preferred chart timeframe from the user preferences store.

  - **L194–199:** `useMarketData([currentSymbol], isScreenFocused)` subscribes to live WebSocket quotes for the symbol, only while the screen is focused. `liveQuote` extracts the quote for the current symbol. `livePrice` uses `bid ?? 0` (the sell price), defaulting to 0 before the first quote arrives.

  - **L201–202:** `decimals` — uses the server-provided `digits` field if available, otherwise falls back to `getDecimals(currentSymbol)` heuristic.

  - **L204–206:** `useLiveCandles(currentSymbol, chartTimeframe, isScreenFocused)` subscribes to live candle data for the symbol and timeframe, only while focused.

  - **L208–244:** `rangeData` — a `useMemo` block computing Daily Range data from candles. If no candles exist, returns zeros and empty points array. Uses `toUtcDayKey` helper to extract UTC date strings from epoch seconds, filters candles to the latest day, computes low/high/open/current from those candles, and samples the last 20 candles for sparkline points. The comment notes the sparkline is not currently drawn.

  - **L246–276:** `performanceData` — a `useMemo` computing percentage price change for each of the 5 performance periods. Uses `rangeData.current` or `livePrice` as the current price. Maps over `PERF_LABELS`, calculates `barsForPeriod` by dividing `PERF_CANDLE_COUNTS[label]` by `tfMinutes` (candle timeframe in minutes), clamps `lookback` to available candle count, selects the past candle, computes percentage change, rounds to 2 decimals, and determines direction (`isDown`).

  - **L278–283:** State declarations for news: `newsItems` (array of `BrokerNewsItem`), `newsLoading`, `newsLoaded`, `newsErrorKind` (error type or null), `newsExpanded` (whether the news card is expanded to show all items).

  - **L285–312:** `useEffect` for fetching broker news. Guards on `isScreenFocused`. Creates an `AbortController` for cancellation. Calls `fetchBrokerNews({ limit: 50, signal })`. On success: sorts by `publishedAt` descending, derives currencies from `currentSymbol`, filters items by matching currency, falls back to all sorted items if no matches, sets loading/loaded states. On error: checks abort, classifies error as `BrokerNewsError` instance or generic 'failed', clears items. Cleanup function aborts the controller on unmount/symbol change/focus change.

  - **L314–318:** `toggleSection` — toggles a boolean state with `LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)` for smooth expand/collapse animation. Accepts a state setter function as parameter.

  - **L322–328:** JSX return begins. `Screen` component with `collapsable={false}`, `onLayout={handleLaunchBodyLayout}`, and screen styles.

  - **L329–330:** `Stack.Screen` with `headerShown: false` — hides the default navigation header since the page renders its own custom header.

  - **L332–358:** Custom header bar. A `View` with dynamic `paddingTop` from safe area insets plus 8px. Contains: a back `Pressable` button (calls `safeRouterBack(router, '/(tabs)/chart')`, has `hitSlop={16}` for larger touch target, shows `arrow-back` Ionicon), a centered title showing "Analytics · {currentSymbol}" (uses `pointerEvents="none"` to prevent blocking the back button), and an empty spacer View matching the back button width for title centering.

  - **L360–363:** `ScrollView` for the card body. Uses `keyboardShouldPersistTaps="always"`, `canCancelContentTouches` (iOS only), hides vertical scroll indicator.

  - **L365–391:** Performance Snapshot card. Renders a `View` card with header "Performance Snapshot", then maps over `performanceData` rendering each period as a column with: a divider between items (except first), the period label, an up/down arrow icon (color-coded: buy color for up, sell color for down), and the percentage change value formatted to 2 decimal places with `Math.abs()`.

  - **L393–487:** Daily Range card (IIFE pattern at L395). Computes: `current` (live bid or candle close), `range` (high minus low), `positionPct` (clamped 0–100%, defaults 50% when range is 0), `changePct` from live quote, `hasDailyChange` (is it a finite number), `isUp` (≥0), `accentColor` (profit/sell/muted based on change availability and direction), `volatilityPct` (range as % of price), `priceStr` (formatted), `zoneLabel` ("Upper" ≥66%, "Mid" ≥33%, "Lower" <33%), `zoneColor` (buy/muted/sell based on zone). Renders: header row with "Live" pill, hero row with split-decimal price and change pill (background color, border color, caret/remove icon, formatted change text), position-in-range row (zone label + percentage), and range bar (outer track, fill width at positionPct%, round thumb marker with shadow and border color adapting to dark/light mode).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/v1/news` — called via `fetchBrokerNews({ limit: 50, signal })`. Returns `BrokerNewsItem[]` with fields: `publishedAt`, `currency`, and other item fields. Error type: `BrokerNewsError` with `kind` of type `BrokerNewsErrorKind`.
  - WebSocket: `useMarketData([currentSymbol], isScreenFocused)` — provides quote objects with fields: `bid`, `digits`, `changePct`.
  - WebSocket: `useLiveCandles(currentSymbol, chartTimeframe, isScreenFocused)` — provides candle objects with fields: `time`, `low`, `high`, `open`, `close`.
  - Mentioned in header but not directly called in this slice: `/api/v2/depth/{symbol}` + binary TCP `0x24` opcode (handled by `DepthOfMarketPanel` component).

- **Strengths:**
  - **L80, L83–93:** Well-structured constant mappings for performance periods and timeframes make the code self-documenting and easy to extend.
  - **L148–150:** Proper `Number.isFinite()` guard prevents NaN propagation from malformed route params.
  - **L160–174:** Thorough guard conditions in `scheduleLaunchCoverageIfReady` prevent duplicate cover removal calls and handle race conditions between focus, layout, and revision tracking.
  - **L216–220:** `toUtcDayKey` uses `Number.isFinite()` and `Number.isFinite(d.getTime())` double-guard against invalid epoch values.
  - **L253–254:** Graceful fallback to zero values when candles are unavailable, preventing crashes.
  - **L285–312:** Proper AbortController usage in the news fetch effect prevents stale state updates on unmount or symbol change. The abort check in both `.then()` and `.catch()` is correct.
  - **L293–297:** Smart currency-based news filtering with fallback to all items when no matches found — ensures the user always sees relevant news.
  - **L338:** `safeRouterBack` with fallback path prevents navigation dead-ends.
  - **L349:** `pointerEvents="none"` on the title prevents it from intercepting touch events meant for the back button.
  - **L401:** `Math.max(0, Math.min(100, ...))` clamping prevents out-of-bounds position rendering.
  - **L444:** Dynamic background/border colors adapt to theme without hardcoding values.

- **Issues, Bugs & Risks:**
  - **L80:** `PERF_CANDLE_COUNTS` uses `Record<string, number>` instead of a stricter type keyed to `typeof PERF_LABELS[number]`. This allows typos in label lookups at runtime without TypeScript catching them.
  - **L232:** `Math.min(...activeRangeCandles.map(c => c.low))` uses spread on potentially large arrays. If `activeRangeCandles` has thousands of candles (e.g., Year period on M1 timeframe = 525600 candles), this could cause stack overflow.
  - **L263–264:** When `PERF_CANDLE_COUNTS[label] / tfMinutes` exceeds available candles, the code clamps to `candles.length`, meaning "Year" on an M1 chart with only 100 candles loaded will show the same value as "Hour" — this is documented behavior but could confuse users.
  - **L292:** `items.slice().sort(...)` creates a shallow copy then sorts — this is correct but relies on `items` being an array. If `fetchBrokerNews` ever returns undefined on success, this will throw.
  - **L295:** `currencies.includes(item.currency)` assumes `item.currency` is a simple string. If the API returns multi-currency items or different casing, the filter may silently miss items.
  - **L395:** The IIFE pattern `(() => { ... })()` for the Daily Range card is unusual in React. While functional, it creates a new closure on every render and cannot leverage React's reconciliation optimizations (no `key`, no `useMemo`). This is a minor anti-pattern.
  - **L444:** The inline style object `{ backgroundColor: ..., borderColor: ... }` is recreated on every render inside the IIFE, which defeats React's style memoization and causes unnecessary native style updates.
  - **L104–114:** `formatNewsAge` computes relative time at render time. Since it's called during render without a periodic re-render trigger, news ages will appear stale until the next state change (e.g., a new render caused by unrelated state update).
  - **L487:** The file is cut off mid-render at line 487 (the `rangeEndpointsRow` View). The remaining 906 lines presumably contain the High Margin card, Signal card, Events card, News card, and the full `makeStyles` function.

- **Recommended Changes & Improvements:**
  - **L80:** Tighten `PERF_CANDLE_COUNTS` type to `Record<typeof PERF_LABELS[number], number>` for compile-time safety.
  - **L232–233:** Replace spread-based `Math.min`/`Math.max` with `reduce()` to avoid stack overflow on large candle arrays: `activeRangeCandles.reduce((min, c) => Math.min(min, c.low), Infinity)`.
  - **L395:** Refactor the IIFE-based Daily Range card into a separate memoized component or at minimum use `useMemo` for the computed values to avoid re-computation and style object recreation on every parent render.
  - **L444:** Extract the inline style objects into the `makeStyles` function or memoize them to reduce native style update churn.
  - **L104–114:** Consider adding a periodic re-render interval (e.g., every 60 seconds) or using a relative time library that auto-updates, so news ages don't appear stale.
  - **L295:** Normalize currency comparison case-insensitively: `currencies.includes(item.currency.toUpperCase())` to handle potential casing mismatches between the symbol parser and API response.
  - **General:** Add a `testID` prop to key interactive elements (back button, expandable cards) for E2E test automation coverage.


---
<!-- chunk:m18-c006 in=9253 out=5594 verified=true -->

## `src/features/chart/ChartAnalyticsScreen.tsx` (Lines 488–1137 of 1393)

---

- **Purpose:** This slice constitutes the bottom-half of the `ChartAnalyticsScreen` component's JSX return (closing the Daily Range card, rendering the Depth-of-Market panel, empty-state stubs for Trading Signals and Upcoming Events, a live News card with expand/collapse behavior, and the final closing tags), followed by the complete `makeStyles()` function that defines all visual styles for the screen using theme-aware colors and constants. This is production code for a mobile trading analytics view.

- **Why We Use It:** The chart analytics screen aggregates market data (price ranges, performance, news, signals) into a vertically-scrollable card layout. The style definitions use a `makeStyles` factory pattern to inject theme colors at runtime rather than static StyleSheet definitions, enabling dark/light mode switching. The news section implements a preview/collapse pattern to keep the screen scannable. The DepthOfMarketPanel and signal metrics styles are prepared for features that may be in early or empty states.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L488–491:** A `View` container for the low-end endpoint of the range bar. Contains a label `Text` ("Low") and a value `Text` showing the low price formatted via `formatBackendPrice(rangeData.low)`. This is the left-hand endpoint label in the range visualization.

  - **L492–497:** A `View` container for the high-end endpoint of the range bar, with `alignItems: 'flex-end'` override for right-alignment. Contains "High" label and `formatBackendPrice(rangeData.high)` value. The closing `</View>` on L496 closes the row holding both endpoints, and L497 closes the Daily Range card section.

  - **L499–503:** Inline comment block explaining the four-stat grid: Open price, Range size, Volatility percent, and Daily change. Comment explains the visual treatment: split by thin lines, range uses symbol decimals, volatility in percent, change in accent color.

  - **L504–530:** The premium stats grid implemented as a horizontal `View` (`styles.rangeStatsRow`). Contains four `View` items (`styles.rangeStatItem`) separated by thin divider views (`styles.rangeStatDivider`). Items are: Open (formatted price), Range (decimal-adjusted), Volatility (percentage with 2 decimal places), and Change (colored by `accentColor`). Each item has a label `Text` and a value `Text`. The change value at L528 uses `formatBackendDailyChange(changePct)` and applies `accentColor` via inline style array.

  - **L531–533:** Closing braces for the card wrapper `</View>` and the IIFE `})()` for the Daily Range section.

  - **L535–541:** The `DepthOfMarketPanel` component is rendered with props: `symbol={currentSymbol}`, `active={isScreenFocused}`, `T={T}`, `isDark={isDark}`. The `active` prop controls whether WebSocket/TCP subscription is active based on screen focus. Comment references "live Gateway /api/v2/depth + WS/TCP updates."

  - **L543–549:** A placeholder card for "Trading Signals" with an empty state message "Trading signals feed unavailable." Uses `styles.card` wrapper with `cardHeader` title and an `emptyFeedBox` containing `emptyFeedText`. This is a stub until the broker signals feed is connected.

  - **L551–557:** A placeholder card for "Upcoming Events" with empty state "No upcoming economic events." Same structural pattern as the signals card.

  - **L559–621:** The "Latest News" card. L560 sets `marginBottom: 40` as the last card with extra spacing. L561–571 is a header row with the card title and a `Pressable` "View All" button that navigates to `/news` via `router.push`. The button has `hitSlop={10}`, `accessibilityRole="button"`, and `accessibilityLabel`. L572–620 handles four conditional rendering branches for news content: loading state (L572–575), error state with kind-specific messages (L576–581), empty state (L582–585), and the actual news list (L586–619). The news list conditionally slices items based on `newsExpanded` state vs `NEWS_PREVIEW_COUNT` (L588). Each news item is a `Pressable` that opens `item.url` via `Linking.openURL` (L592–596), with `.catch(() => undefined)` to silently handle failures. News items display `title` (truncated to 2 lines), `currency`, `source`, and `publishedAt` formatted via `formatNewsAge`. L611–618 renders a "Show Less"/"More Updates" toggle button when items exceed `NEWS_PREVIEW_COUNT`.

  - **L623–626:** Closing `</ScrollView>` and `</Screen>` tags, ending the component's return.

  - **L628–630:** The `makeStyles` function signature takes `T: ThemeColors` and `isDark: boolean`. Creates a local `cardBg = T.glass2` variable. This factory pattern enables runtime theme injection.

  - **L632–637:** `StyleSheet.create` call begins. `screen` style: `flex: 1`, `backgroundColor: T.bg`.

  - **L639–641:** `scrollContent`: `paddingTop: spacing.md` for top padding of scroll content.

  - **L643–650:** `header` style: `paddingHorizontal: 16`, `paddingBottom: 12`, bottom border using `StyleSheet.hairlineWidth` with theme-aware border color (`isDark ? T.borderSubtle : T.border`), `backgroundColor: T.bg`.

  - **L652–657:** `headerRow`: flexbox row with `space-between` justification and centered items.

  - **L659–664:** `headerBackBtn`: fixed 32×32 box, centered content via `alignItems/justifyContent: 'center'`.

  - **L666–671:** `headerTitleWrap`: `flex: 1` with centered alignment to hold the title text.

  - **L673–678:** `headerTitle`: `T.text` color, `FONT_SIZE.xl`, `FONT_WEIGHT.medium`, `letterSpacing: 0`.

  - **L680–694:** `card` style: horizontal margin, bottom margin, padding all use `spacing.md`. `borderRadius: 16`, `borderWidth: 1`, themed border color, `cardBg` background. Shadow uses platform-specific styling: `shadowColor` is `#000000` in dark / `#64748B` in light mode; `shadowOffset` height is 4/2; `shadowOpacity` is 0.08/0.06; `shadowRadius` is 16/8; `elevation` is 4/1. The differentiated shadow creates subtle depth perception.

  - **L696–702:** `cardHeaderRow`: flex row, `space-between`, centered items, `marginBottom: spacing.md`.

  - **L704–712:** `cardHeader`: `T.textMuted` color, `FONT_SIZE.sm`, `FONT_WEIGHT.uiSemibold`, `letterSpacing: 0.9`, `textTransform: 'uppercase'`, `marginBottom: 14`.

  - **L714–730:** `perfBlock`: flex row, centered items, `paddingVertical: 2`. `perfItem`: `flex: 1`, centered. `perfDivider`: 1px wide, 26px tall, themed background with dark-mode-specific rgba.

  - **L732–740:** `perfLabel`: `T.textMuted`, `FONT_SIZE.xs`, `FONT_WEIGHT.medium`, `letterSpacing: 0.4`, `textTransform: 'uppercase'`, `marginBottom: 6`.

  - **L742–748:** `perfChangeRow`: flex row, centered items, `gap: 2`. Comment explains the arrow+percent layout and tabular-nums for stable width.

  - **L750–755:** `perfValRed`: sell color (`T.trading.sell.primary`), `FONT_SIZE.base`, `uiSemibold`, `fontVariant: ['tabular-nums']`.

  - **L757–762:** `perfValBlue`: buy color (`T.trading.buy.primary`), same sizing as red variant.

  - **L764–771:** `rangeHeaderRow`: flex row, `space-between`, centered items, `marginBottom: 4`. Comment references "Daily Range — Modern Design."

  - **L773–784:** `rangeLivePill`: flex row, centered, `gap: 5`, `paddingHorizontal: 8`, `paddingVertical: 3`, `borderRadius: 999` (fully rounded), `backgroundColor: T.upGlow`, `borderWidth: 1`, `borderColor: "${T.trading.profit}33"` — note the string concatenation for transparency suffix (hex alpha).

  - **L786–800:** `rangeLiveDot`: 6×6 circle (`borderRadius: 3`), `T.trading.profit` background. `rangeLiveText`: `T.trading.profit`, `FONT_SIZE.xs`, `FONT_WEIGHT.medium`, `letterSpacing: 0.4`, `textTransform: 'uppercase'`.

  - **L802–809:** `rangeHeroRow`: flex row, centered, `space-between`, `marginBottom: 14`. Comment labels this "Hero row."

  - **L811–819:** `rangeHeroPrice`: `T.text`, `FONT_SIZE.displaySm`, `FONT_WEIGHT.bold`, `fontVariant: ['tabular-nums']`, `letterSpacing: -0.3`, `flex: 1`.

  - **L821–830:** `rangeChangePill`: flex row, centered, `gap: 4`, `paddingHorizontal: 9`, `paddingVertical: 5`, `borderRadius: 8`, `borderWidth: 1`. Note: `borderColor` is not set here — it's expected to be set via inline style in JSX based on change direction.

  - **L832–837:** `rangeChangePillText`: `FONT_SIZE.sm`, `FONT_WEIGHT.medium`, `fontVariant: ['tabular-nums']`, `letterSpacing: 0`.

  - **L839–846:** `rangePositionRow`: flex row, centered, `space-between`, `marginBottom: 16`. Shows position-in-range label and zone/percentage.

  - **L848–854:** `rangePositionLabel`: `T.textMuted`, `FONT_SIZE.sm`, `FONT_WEIGHT.medium`, `letterSpacing: 0.4`, `textTransform: 'uppercase'`.

  - **L856–861:** `rangePositionRight`: flex row, `alignItems: 'baseline'` for text alignment, `gap: 8`.

  - **L863–868:** `rangePositionZone`: `FONT_SIZE.xs`, `FONT_WEIGHT.medium`, `letterSpacing: 0.4`, `textTransform: 'uppercase'`. Color is set via inline style in JSX (zone-dependent).

  - **L870–875:** `rangePositionPct`: `T.text`, `FONT_SIZE.base`, `FONT_WEIGHT.medium`, `fontVariant: ['tabular-nums']`.

  - **L877–881:** `rangeBarSection`: `marginBottom: 16`. Container for the range bar visualization.

  - **L883–886:** `rangeBarOuter`: `position: 'relative'`, `paddingVertical: 12`. Provides relative positioning context for the thumb marker.

  - **L888–895:** `rangeBarTrack`: 6px height, `borderRadius: 3`, themed background (dark uses `rgba(255,255,255,0.06)`, light uses `rgba(0,0,0,0.05)`), `position: 'relative'`, `justifyContent: 'center'`.

  - **L897–905:** `rangeBarFill`: `position: 'absolute'`, stretched to top/bottom/left: 0, `borderRadius: 3`, `zIndex: 2`. Width and color are set dynamically via inline styles in JSX based on price position.

  - **L907–922:** `rangeBarThumb`: `position: 'absolute'`, `top: '50%'`, 14×14 size, `borderRadius: 7` (circle), `borderWidth: 3`, `marginLeft: -7`, `marginTop: -7` (centers the thumb on its position coordinate), `zIndex: 3` (above fill), shadow for depth (`shadowOffset/Opacity/Radius/elevation`). Color properties are set dynamically in JSX.

  - **L924–950:** Range endpoints row and columns. `rangeEndpointsRow`: flex row, `space-between`, `marginTop: 6`. `rangeEndpointCol`: `alignItems: 'flex-start'`. `rangeEndpointLabel`: `T.textMuted`, `FONT_SIZE.xs`, uppercase, `marginBottom: 2`. `rangeEndpointValue`: `T.text`, `FONT_SIZE.md`, `fontVariant: ['tabular-nums']`.

  - **L952–970:** Stats grid styles. `rangeStatsRow`: flex row, centered, `borderTopWidth: 1` with themed border, `paddingTop: 14`. `rangeStatItem`: `flex: 1`, centered. `rangeStatDivider`: 1px wide, 28px tall, themed background.

  - **L973–988:** `rangeStatLabel`: `T.textMuted`, `FONT_SIZE.xs`, `FONT_WEIGHT.medium`, `letterSpacing: 0.4`, `textTransform: 'uppercase'`, `marginBottom: 4`. `rangeStatValue`: `T.textSub`, `FONT_SIZE.sm`, `FONT_WEIGHT.medium`, `fontVariant: ['tabular-nums']`.

  - **L990–1001:** `listContainer`: `paddingBottom: 4`. `listItem`: flex row, `space-between`, centered, `paddingVertical: 13`.

  - **L1003–1014:** `listTexts`: `flex: 1`, `paddingRight: 16`. `listTimeRow`: flex row, centered, `gap: 8`, `marginBottom: 4`.

  - **L1016–1021:** `listTime`: `T.text`, `FONT_SIZE.base`, `FONT_WEIGHT.regular`, `fontVariant: ['tabular-nums']`.

  - **L1023–1029:** `leverageChip`: `paddingHorizontal: 6`, `paddingVertical: 2`, `borderRadius: 5`, themed background (rgba approach matching other dark-mode patterns).

  - **L1031–1037:** `leverageChipText`: `T.textMuted`, `FONT_SIZE.micro`, `FONT_WEIGHT.medium`, `letterSpacing: 0.3`, `fontVariant: ['tabular-nums']`.

  - **L1039–1045:** `listDesc`: `T.textSub`, `FONT_SIZE.md`, `lineHeight: 18`, `FONT_WEIGHT.regular`.

  - **L1047–1051:** `divider`: `borderTopWidth: 1`, themed border color (same dark/light pattern).

  - **L1053–1058:** `linkBtn`: `marginTop: spacing.sm`, `alignItems: 'center'`, `paddingVertical: 14`. Used for "View All" / "Show Less" toggle buttons.

  - **L1060–1066:** `linkText`: `T.trading.buy.hover`, `FONT_SIZE.md`, `FONT_WEIGHT.uiSemibold`, `letterSpacing: 0.4`, `textTransform: 'uppercase'`.

  - **L1068–1072:** `linkRow`: flex row, centered, `gap: 6`. Contains text and icon side by side.

  - **L1074–1083:** `signalMetricsGrid`: flex row, `marginTop: 16`, `borderRadius: 12`, themed background and border, `paddingVertical: 12`. Displays entry/target/stop-loss metrics in a bordered box.

  - **L1085–1089:** `signalMetricCol`: `flex: 1`, centered both axes.

  - **L1091–1094:** `signalMetricDiv`: 1px width, themed background color. Vertical divider between signal metric columns.

  - **L1096–1104:** `signalMetricLabel`: `T.textMuted`, `FONT_SIZE.xs`, `FONT_WEIGHT.medium`, `letterSpacing: 0.4`, `textTransform: 'uppercase'`, `marginBottom: 4`.

  - **L1106–1110:** `signalMetricVal`: `FONT_SIZE.lg`, `FONT_WEIGHT.uiSemibold`, `fontVariant: ['tabular-nums']`. Color is set dynamically in JSX (buy/sell colored).

  - **L1112–1117:** `signalSecondaryMetrics`: flex row, `gap: 12`, `marginTop: 16`. Container for risk/reward and confidence badges.

  - **L1119–1127:** `signalSecBadge`: flex row, centered, `gap: 4`, themed background, `paddingHorizontal: 8`, `paddingVertical: 4`, `borderRadius: 6`. Small rounded badge for secondary signal metrics.

  - **L1129–1133:** `signalSecText`: `T.textSub`, `FONT_SIZE.xs`, `FONT_WEIGHT.medium`. Text inside secondary badges.

  - **L1135–1137:** Comment and `signalsContainer`: `paddingBottom: 4`. Final style in this slice; the file continues beyond line 1137.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **GET /api/v2/depth** — Referenced in comment at L535 as the source for DepthOfMarketPanel live data via WS/TCP updates.
  - **GET /api/v1/news** — Referenced in comment at L559 as the news endpoint.
  - **Router push `/news`** — L564: client-side navigation to the news detail screen.
  - No direct HTTP calls, WebSocket connections, or binary TCP opcodes are defined in this slice — data fetching is delegated to external hooks/components (`useNewsData`, `DepthOfMarketPanel`).

- **Strengths:**
  - **Theme-aware styling throughout (L629–1137):** Every style uses theme color tokens (`T.bg`, `T.text`, `T.textMuted`, `T.textSub`, `T.border`, etc.) rather than hardcoded values, enabling seamless dark/light mode switching.
  - **Consistent `fontVariant: ['tabular-nums']` usage (L754, 761, 816, 835, 874, 949, 987, 1020, 1036, 1109):** Prevents layout jitter when numeric values update in real-time — critical for a live trading interface.
  - **Accessibility on the "View All" button (L566–567):** Includes `accessibilityRole="button"` and `accessibilityLabel`.
  - **Graceful error handling in news (L576–585):** Three-state rendering (loading → error with kind-specific message → empty → content) provides clear user feedback.
  - **Expand/collapse pattern for news (L588, L611–618):** Limits initial render to `NEWS_PREVIEW_COUNT` items, reducing visual clutter and improving scroll performance.
  - **Shadow differentiation by theme (L689–694):** Dark mode uses stronger shadow (opacity 0.08, radius 16, elevation 4) vs light mode (0.06, radius 8, elevation 1), accounting for different contrast requirements.
  - **Silent error catch on Linking (L594):** `.catch(() => undefined)` prevents unhandled promise rejection from `Linking.openURL` failing on malformed URLs.

- **Issues, Bugs & Risks:**
  - **L783 — String concatenation for hex alpha (`${T.trading.profit}33`):** This only works if `T.trading.profit` is a 6-character hex string (e.g., `#FF5733`). If it's an RGB value or 3-character hex, the concatenated string will be an invalid color, potentially causing a silent rendering failure or crash on some platforms.
  - **L592–595 — `Linking.openURL` with no URL validation:** If `item.url` is `undefined`, `null`, or an empty string, `Linking.openURL` will be called. The `.catch(() => undefined)` suppresses the error but doesn't prevent the call. The `if (item.url)` check partially mitigates this, but doesn't validate URL format.
  - **L822–830 — `rangeChangePill` has no default `borderColor`:** The comment says "Colours are set in the JSX by the change sign," but if the inline style fails to provide a `borderColor`, the border will be invisible or default to transparent on some platforms.
  - **L907–922 — `rangeBarThumb` uses `top: '50%'` with negative margins:** The `marginTop: -7` centers the 14px circle, but this assumes the parent has exactly 14px of content height. If the track height changes, the centering will break. This is fragile coupling between the thumb and track dimensions.
  - **L1137 — Truncated file:** The `signalsContainer` style definition appears to end at the file boundary. If the `StyleSheet.create` object is incomplete, the file would fail to compile. This may be an artifact of the line range extraction rather than a real bug, but worth verifying.
  - **General — No `memo` or `useMemo` optimization visible:** The component renders many child components and complex style objects. Without memoization on expensive computations (`formatBackendPrice`, `formatBackendDailyChange`, `formatNewsAge`), re-renders triggered by parent state changes could cause unnecessary recalculations in a live-trading context where updates are frequent.

- **Recommended Changes & Improvements:**
  - **L783:** Replace the string concatenation `` `${T.trading.profit}33` `` with a utility function like `addAlpha(T.trading.profit, 0.2)` to safely handle both hex and non-hex color formats.
  - **L592–595:** Add URL format validation before calling `Linking.openURL`, e.g., check that `item.url` starts with `http://` or `https://`.
  - **L822–830:** Add a default `borderColor` to `rangeChangePill` (e.g., themed border color) so it degrades gracefully if the inline style is missing.
  - **L907–922:** Consider using `transform: [{ translateY: '50%' }]` or a calculated absolute position instead of the `top: '50%'` + negative margin pattern, which is fragile to track dimension changes.
  - **General:** Consider extracting `makeStyles` into a separate file or a `useMemo`-wrapped hook to avoid re-creating the entire style tree on every render. In React Native, `StyleSheet.create` is idempotent but the theme-dependent values here mean the styles must be recreated on theme change — a `useMemo(() => makeStyles(T, isDark), [T, isDark])` pattern would be beneficial.
  - **General:** The news `Pressable` items (L589–608) could benefit from `accessibilityRole="link"` since they open external URLs, rather than the default button role.


---
<!-- chunk:m18-c007 in=8289 out=6502 verified=true -->

## `src/features/chart/ChartAnalyticsScreen.tsx` (Lines 1138–1393 of 1393)

- **Purpose:** This is the tail end of a `StyleSheet.create()` block in the Chart Analytics Screen component. It defines all visual styles for signal cards (hero rows, orbs, badges, active/inactive dots), event cards (flags, titles, meta rows, importance pills), news cards (images, headlines, meta rows), and an empty feed box. These styles support the analytics/news feed sub-views within the chart screen that display trading signals, economic events, and news items.

- **Why We Use It:** The styles are centralized in a `useMemo` (inferred from the closing `});` on L1391 and the `}` on L1392), likely dependent on theme variables like `isDark`. This pattern enables dynamic theming (dark/light) without recreating styles unnecessarily. The styles are consumed by the component's JSX render methods to create a polished trading analytics UI.

- **Line-by-Line & Comment Walkthrough:**
  - **L1138:** Closing brace of the previous style object definition.
  - **L1140–1147:** `signalHeroRow` – A row layout with centered alignment for the signal's hero section. Contains bottom margin (16), padding bottom (16), and a conditional border: dark theme uses `rgba(255,255,255,0.06)`, light theme uses the design token `T.borderSubtle`.
  - **L1149–1158:** Comment explains the style creates a "Round circle with a light up-colour tint around the trend icon." `signalOrb` is a 44×44 circle (`borderRadius: 22`) with background from `T.upGlow`, centered content via flexbox, and 12px right margin for spacing from adjacent elements.
  - **L1160–1162:** `signalHeroTexts` – A simple flex container (`flex: 1`) to hold text content beside the orb.
  - **L1164–1171:** Comment describes "Buy Opportunity" text styling. `signalPrimaryAction` uses the theme's buy color (`T.trading.buy.primary`), medium weight, base font size, 0.3 letter spacing, and uppercase transformation for a prominent call-to-action appearance.
  - **L1173–1178:** `signalSubAction` – Secondary text below the primary action. Uses muted color, smaller font (`FONT_SIZE.sm`), medium weight, and 2px top margin for vertical spacing.
  - **L1180–1192:** Comment explains the Active/Expired badge styling: "grey by default, profit colour when active, with a glowing dot or a grey dot." `signalBadge` is a row layout with 5px gap, conditional background/border colors (dark theme uses semi-transparent white, light theme uses semi-transparent black), 8px horizontal padding, 4px vertical padding, and pill shape (`borderRadius: 999`).
  - **L1194–1197:** `signalBadgeActive` – Override style when signal is active: uses the theme's up-glow background and profit color with 20% opacity (`${T.trading.profit}33` hex alpha).
  - **L1199–1210:** Comment: "Glowing dot in the profit colour for an active signal; plain grey dot for an expired one." `signalActiveDot` is a 6×6 circle with profit color background, shadow glow effect (profit color, 0.8 opacity, 4px radius), and elevation of 2 for Android shadow rendering.
  - **L1212–1217:** `signalInactiveDot` – A plain 6×6 circle with muted color, no glow effects, used when signal is expired/inactive.
  - **L1219–1226:** Comment: "Badge text; profit colour when the signal is active." `signalBadgeText` uses default text color, extra-small font size, medium weight, uppercase transformation, and 0.4 letter spacing.
  - **L1228–1230:** `signalBadgeTextActive` – Override making badge text use the profit color when signal is active.
  - **L1232–1235:** Comment: "Signal title and description text." `signalBody` has 4px bottom margin for spacing.
  - **L1237–1242:** `signalTitle` – Signal title text with main text color, extra-large font size, medium weight, and 6px bottom margin.
  - **L1244–1248:** `signalDesc` – Signal description text with sub-text color, base font size, and 20px line height for readability.
  - **L1250–1255:** Comment: "Events card: each row, the round flag picture, texts, title row, the country/time line." `eventItem` is a row layout with 13px vertical padding for economic event list items.
  - **L1257–1265:** Comment: "Round flag picture with a thin border." `flagIcon` is a 28×28 circle (`borderRadius: 14`) with 12px right margin and conditional border color (dark theme uses semi-transparent white, light theme uses `T.borderSubtle`).
  - **L1267–1270:** `eventTexts` – Flex container with center justification for event text content.
  - **L1272–1277:** `eventTitleRow` – Row layout with center alignment and space-between justification for title and metadata positioning.
  - **L1279–1286:** Comment: "Event title (takes the free space) and the country/time line." `eventTitle` uses main text color, large font size, medium weight, flex-grow of 1, and 8px right margin.
  - **L1288–1291:** `eventMetaRow` – Row layout with center alignment for event metadata.
  - **L1293–1297:** `eventMeta` – Metadata text with muted color, small font size, and regular weight.
  - **L1299–1307:** Comment: "The importance pill (LOW / MED / HIGH) with its dot and text." `impactPill` is a row layout with 4px gap, 6px horizontal padding, 3px vertical padding, and 6px border radius for a compact pill shape.
  - **L1309–1313:** `impactDot` – Tiny 5×5 circle (`borderRadius: 2.5`) for the importance indicator dot.
  - **L1315–1319:** `impactPillText` – Pill label text with micro font size, medium weight, and 0.4 letter spacing.
  - **L1321–1327:** Comment: "News card: each row, the picture, the headline, the bottom line with symbol, change and age, and the spacer that pushes the age to the right." `newsItem` is a row layout with 13px vertical padding and center alignment.
  - **L1329–1336:** Comment: "Rounded square news picture with a grey background while it loads." `newsImage` is a 52×52 rounded rectangle (`borderRadius: 10`) with 12px right margin and conditional background (dark: semi-transparent white, light: `T.glass1`).
  - **L1338–1340:** `newsTexts` – Flex container for news text content.
  - **L1342–1349:** Comment: "Headline text, then the bottom line with the symbol, change and age." `newsTitle` uses main text color, base font size, medium weight, 19px line height, and 6px bottom margin.
  - **L1351–1355:** `newsMetaRow` – Row layout with center alignment and 6px gap for news metadata elements.
  - **L1357–1359:** `newsMetaSpacer` – Flex spacer (`flex: 1`) to push subsequent elements to the right.
  - **L1361–1366:** Comment: "Symbol name, the change (sell colour unless the JSX makes it the buy colour) and the age." `newsPair` uses sub-text color, small font size, and medium weight for the symbol/pair name.
  - **L1368–1372:** `newsChange` – Price change text with sell color (`T.trading.sell.primary`), small font size, and medium weight. Note: JSX likely overrides to buy color for positive changes.
  - **L1374–1378:** `newsTime` – Timestamp text with muted color, small font size, and regular weight.
  - **L1380–1384:** `emptyFeedBox` – Centered container (`paddingVertical: 14`, center alignment) for empty state messages.
  - **L1386–1390:** `emptyFeedText` – Empty state text with muted color, medium font size (`FONT_SIZE.md`), and center text alignment.
  - **L1391:** Closing of `StyleSheet.create()` call.
  - **L1392–1393:** Closing brace of the enclosing function/component and file end.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — purely style definitions.

- **Strengths:**
  - L1146, L1186, L1191, L1264, L1335: Consistent dark/light theme conditional styling throughout.
  - L1199–1210: Effective use of shadow glow for active signal indicator creates visual hierarchy.
  - L1149, L1164, L1180, L1250, L1321: Inline comments clearly explain design intent for each style group.
  - L1138–1393: Well-organized grouping of related styles (signals → events → news → empty states).

- **Issues, Bugs & Risks:**
  - L1369: `newsChange` hardcodes sell color as default, but comment acknowledges "the JSX makes it the buy colour" — this suggests runtime color switching that may be fragile if the JSX logic isn't consistently applied.
  - L1191: Using magic numbers (`'rgba(255,255,255,0.06)'`, `'rgba(255,255,255,0.08)'`, etc.) instead of theme tokens reduces maintainability and consistency.
  - No obvious accessibility concerns addressed (e.g., minimum touch targets, contrast ratios for muted text).

- **Recommended Changes & Improvements:**
  - Replace hardcoded rgba values with semantic theme tokens for better maintainability.
  - Add accessibility attributes (accessibilityLabel, role) in the consuming JSX components.
  - Consider extracting repeated border patterns (L1145–1146, L1190–1191, L1263–1264) into shared border style constants.

---

## `src/features/chart/chartBrokerSymbols.ts` (Lines 1–83 of 83)

- **Purpose:** This utility module builds and reconciles the list of available chart symbols (e.g., EURUSD, XAUUSD) based on the user's broker catalog. It handles case-insensitive matching and provides fallback symbol selection when the user's saved symbol isn't available from the current broker.

- **Why We Use It:** Brokers/trading servers each have their own catalog of available instruments. Users may have saved preferences from previous sessions, but symbol naming conventions differ between brokers (case sensitivity). This module ensures:
  1. The chart picker shows only symbols available from the connected broker.
  2. Previously saved symbols are "repaired" (case-normalized) or replaced with sensible fallbacks.
  - Consumed by chart screens on both phone and web platforms.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** File header comment block explaining purpose: "Builds the list of symbols the user can pick on the chart, and fixes a saved chart symbol that the current broker does not offer." Documents that broker symbols are compared case-insensitively. Lists the main pieces: `symbolKey`, `buildAvailableChartSymbols`, `resolveBrokerChartSymbol`. Notes usage by "chart screens (phone and web)."
  - **L19–20:** Import of `DEFAULT_CHART_SYMBOLS` from `./chartSymbolMetadata` – the built-in fallback symbol list used before broker catalog loads.
  - **L22–23:** Comment: "Upper-case name without spaces, so 'eurusd ' and 'EURUSD' count as the same symbol." `symbolKey` is a helper that trims whitespace and uppercases the input string for consistent comparison.
  - **L25–27:** Comment explains `buildAvailableChartSymbols` returns "the symbol list for the chart picker. When the broker's catalog has loaded, only its symbols are used (even if it is empty). Before that, the chart's symbol and the built-in list are used."
  - **L28:** JSDoc: "A loaded broker catalog is authoritative, including an empty catalog."
  - **L29–32:** Function signature for `buildAvailableChartSymbols` accepting `chartSymbol: string` and optional `brokerSymbols?: readonly string[]`.
  - **L33–34:** Comment: "One entry per symbol, found by its upper-case name." Uses a `Map<string, string>` to store symbol deduplication.
  - **L36–41:** Comment: "Add every symbol once. When the same symbol appears twice with different case, the upper-case spelling wins." Iterates over `brokerSymbols ?? [chartSymbol, ...DEFAULT_CHART_SYMBOLS]`. For each symbol: trims whitespace, computes key, and sets in map only if key exists AND either the key doesn't exist OR the trimmed symbol equals its uppercase key (L41). This prevents non-uppercase variants from overwriting the canonical form.
  - **L43–46:** Comment: "Find the chart's current symbol in the list." Computes `selectedKey` and looks up `selected` from the map.
  - **L48–52:** Comment: "It is in the list: move it to the front." If the chart's symbol exists in the map, delete it from its current position and prepend it to the returned array.
  - **L54–55:** Comment: "The chart's symbol is not offered: return the list as it is." Returns the map values as-is when the saved symbol isn't found.
  - **L58–59:** Comment explains `resolveBrokerChartSymbol`: "Checks the saved chart symbol against the broker's catalog. Returns the symbol to switch to, or null when no change is needed."
  - **L60:** JSDoc: "Repair a saved selection only after this broker has supplied its catalog."
  - **L61–64:** Function signature accepting `chartSymbol: string` and optional `brokerSymbols?: readonly string[]`.
  - **L65–66:** Comment: "The catalog has not loaded yet: do not change anything." Returns `null` when `brokerSymbols` is undefined.
  - **L67–68:** Builds the available list using `buildAvailableChartSymbols` and computes `selectedKey` for comparison.
  - **L70–71:** Comment: "Look for the saved symbol in the catalog (any case)." Uses `find()` with case-insensitive key comparison.
  - **L73–74:** Comment: "Found: no change if spelled the same, else use the broker's spelling." Returns `null` if the broker's spelling matches the saved symbol exactly, otherwise returns the broker's canonical spelling.
  - **L76–81:** Comment: "Not offered by this broker: pick XAUUSD (gold), else EURUSD, else the first symbol, else null when the catalog is empty." Implements fallback chain: try XAUUSD → EURUSD → first available → null. Uses nullish coalescing (`??`) for the chain.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — pure utility functions operating on in-memory symbol lists.

- **Strengths:**
  - L23: Clean, focused helper function for symbol normalization.
  - L34, L41: Effective use of Map for deduplication with case-sensitivity handling.
  - L66: Early return pattern for unloaded catalog prevents unnecessary processing.
  - L76–81: Sensible fallback hierarchy (XAUUSD → EURUSD → first) provides graceful degradation.
  - L41: Clever logic preventing non-uppercase variants from overwriting canonical symbols.

- **Issues, Bugs & Risks:**
  - L38: When `brokerSymbols` is undefined, the fallback is `[chartSymbol, ...DEFAULT_CHART_SYMBOLS]`, but if `chartSymbol` is also in `DEFAULT_CHART_SYMBOLS`, it appears twice (though Map deduplication handles this).
  - L41: The condition `(!symbols.has(key) || trimmed === key)` may have subtle edge cases if a lowercase variant appears first — the `trimmed === key` check ensures uppercase wins, but the logic could be clearer with a comment.
  - No validation that `chartSymbol` parameter is non-empty/non-null at function entry.

- **Recommended Changes & Improvements:**
  - Add input validation at function entry points to handle empty/null `chartSymbol`.
  - Consider adding JSDoc examples showing typical usage patterns.
  - Add unit test coverage for edge cases like empty catalogs, duplicate symbols with different casing.

---

## `src/features/chart/chartCandleCountdown.ts` (Lines 1–201 of 201)

- **Purpose:** This module calculates and formats the countdown timer displayed on trading charts — the time remaining until the current candle closes and a new one begins. It handles multiple timeframes (M1 through MN) with appropriate formatting rules for each.

- **Why We Use It:** Traders need to see candle close countdowns to time their trades. The countdown badge is displayed on the chart UI and also sent to the chart WebView. This module encapsulates the complex logic of timeframe-aligned countdown calculation, edge cases (device clock skew, broken timestamps), and format variations per timeframe type.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File header comment explains purpose: "Works out the countdown shown on the chart: how much time is left until the current candle closes and a new one starts." Lists main components: `CHART_CANDLE_COUNTDOWN_FIXED_SECONDS`, `resolveChartCandleCloseTimeMs`, `getChartCandleCountdownSeconds`, `formatChartCandleCountdown`. Notes usage by "the countdown badge on the chart and by the chart WebView page."
  - **L20–27:** Comment: "Timeframe helpers: start of a candle's time slot, start of the next slot, clean timeframe name, and a time reader that returns seconds." Imports from `../../domain/candles/core/timeframeUtils`: `getBucketStart`, `getExpectedNextCandleTime`, `normalizeTimeframeStrict`, `normalizeTimestampToSeconds`.
  - **L29–52:** Comment: "Length of each timeframe in seconds. A month has no fixed length, so MN is null." `CHART_CANDLE_COUNTDOWN_FIXED_SECONDS` is a frozen object mapping timeframe names to seconds. M1=60s, M2=120s, … M30=1800s, H1=3600s, … H12=43200s, D1=86400s, W1=604800s, MN=null. Frozen with `as const` for type safety.
  - **L54–60:** Comment explains `ChartCandleCountdownInput` type: "Inputs: open time of the current candle, the time now (for tests; default is the clock) and the timeframe." Type has `candleOpenTime: unknown`, optional `nowMs?: number`, and `timeframe: unknown` — `unknown` types suggest defensive normalization inside the functions.
  - **L62–64:** JSDoc: "Returns when the current candle closes, in milliseconds, or null when the inputs are not usable."
  - **L65–68:** Function signature for `resolveChartCandleCloseTimeMs` accepting `candleOpenTime: unknown` and `timeframe: unknown`.
  - **L69–70:** Normalizes timeframe via `normalizeTimeframeStrict` and converts timestamp via `normalizeTimestampToSeconds`.
  - **L72–75:** Comment: "Unknown timeframe or unreadable open time." Returns `null` if either normalization fails.
  - **L77–79:** Comment: "Move the open time to the exact start of its time slot (for example 10:00:00 for an H1 candle)." Calls `getBucketStart(candleOpenSeconds, normalizedTimeframe)`.
  - **L81–84:** Comment: "The slot start could not be found." Returns `null` if bucket start is unavailable.
  - **L86–87:** Comment: "The close is the start of the next slot." Returns `getExpectedNextCandleTime(candleBucketOpenSeconds, normalizedTimeframe) * 1000` — converts seconds to milliseconds.
  - **L90–97:** JSDoc for `getChartCandleCountdownSeconds`: "Returns the selected timeframe's remaining whole display seconds. The current candle timestamp is aligned to the selected timeframe's market bucket before its close is calculated. Once that boundary is reached this remains at zero until the candle engine receives the first tick for the next bucket; this helper never creates bars." This is critical documentation explaining the zero-state behavior.
  - **L98–102:** Function signature with destructured input: `candleOpenTime`, `nowMs = Date.now()` (defaulting to current time), `timeframe`.
  - **L103–104:** Normalizes timeframe and converts open time to seconds.
  - **L106–114:** Comment: "Unknown timeframe, unreadable open time, or a broken clock value: no countdown." Returns `null` if timeframe invalid, open time invalid, `nowMs` not finite, or negative.
  - **L116–120:** Comment: "Find the slot start of the current candle, as above." Gets bucket start and returns `null` if unavailable.
  - **L122–127:** Comment: "Close time, the full length of the slot, and the seconds left (rounded up, never below 0)." Calculates `closeTimeMs`, then `bucketDurationSeconds` using `Math.max(0, Math.round(closeTimeMs / 1000 - candleBucketOpenSeconds))` to get the full timeframe duration.
  - **L129:** Calculates `remainingSeconds` as `Math.max(0, Math.ceil((closeTimeMs - nowMs) / 1000))` — rounds up, never negative.
  - **L131–133:** Comment: "A device clock that is behind the candle open must not display more than one complete selected-timeframe bucket." Returns `Math.min(bucketDurationSeconds, remainingSeconds)` — caps the display at one full bucket duration to handle clock skew.
  - **L136–137:** Comment: "Writes a number with at least two digits (5 becomes '05')." Helper `padCountdownUnit` uses `String(value).padStart(2, '0')`.
  - **L139–142:** JSDoc for `formatChartCandleCountdown`: "Turns the seconds left into countdown text. Returns null when there is no valid number. The format depends on the timeframe."
  - **L143–146:** Function signature accepting `remainingSeconds: number | null` and optional `timeframe?: unknown`.
  - **L147–150:** Comment: "No countdown to show." Returns `null` for invalid input: null, non-finite, or negative values.
  - **L152–161:** Comment: "Split the seconds into days, hours, minutes and seconds. The 'total' values are not cut by the bigger unit (for example 90 total minutes)." Calculates: normalizes timeframe, floors totalSeconds, extracts seconds (mod 60), totalMinutes, minutes, totalHours, hours (mod 24), days.
  - **L163–166:** Comment: "H1: minutes and seconds, like '59:30'." For H1 timeframe, returns `${padCountdownUnit(totalMinutes)}:${padCountdownUnit(seconds)}`.
  - **L168–178:** Comment: "H2..H12, D1, W1 and MN: total hours, minutes and seconds, like '03:59:30' or '120:00:00'." For H2, H3, H4, H6, H8, H12 timeframes, returns total hours:minutes:seconds format.
  - **L180–182:** D1 timeframe returns the same format as H2-H12.
  - **L184–186:** W1 and MN timeframes return the same format as H2-H12.
  - **L188–191:** Comment: "Other timeframes, a day or more left: days first, like '1d 02:00:00'." When days > 0, formats as `${days}d ${padCountdownUnit(hours)}:${padCountdownUnit(minutes)}:${padCountdownUnit(seconds)}`.
  - **L193–196:** Comment: "An hour or more left: hours, minutes and seconds." For `totalHours > 0`, returns same format without days prefix.
  - **L198–199:** Comment: "Less than an hour: minutes and seconds." Default returns `${padCountdownUnit(totalMinutes)}:${padCountdownUnit(seconds)}`.
  - **L200–201:** File end.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — pure calculation/formatting utilities.

- **Strengths:**
  - L30–52: `Object.freeze` with `as const` ensures immutable timeframe constants.
  - L106–114: Thorough defensive validation of all inputs (null checks, finite checks, negative checks).
  - L131–133: Handles device clock skew gracefully by capping at bucket duration.
  - L124–127: Uses `Math.round` and `Math.ceil` appropriately for seconds rounding.
  - L54–60: Well-documented input type with `unknown` types for defensive programming.
  - L163–199: Comprehensive timeframe-specific formatting logic covering all cases.

- **Issues, Bugs & Risks:**
  - L168–186: The format logic for H2-H12, D1, W1, MN all return identical formats (`HH:MM:SS`), which is redundant. This could be consolidated into a single condition checking if `totalHours >= 0` or using a Set lookup for cleaner code.
  - L51: MN is `null` in `CHART_CANDLE_COUNTDOWN_FIXED_SECONDS`, but L184 references MN in formatting — there's no explicit handling of what happens when MN is selected (it would fall through to the default logic).
  - L98–102: The `unknown` types for `candleOpenTime` and `timeframe` rely entirely on downstream normalization functions to handle edge cases — this could mask type errors if the normalization functions don't cover all cases.
  - No handling for timezone-specific countdown adjustments (assumes UTC or local time consistently).

- **Recommended Changes & Improvements:**
  - Consolidate the repetitive format logic (L168–186) using a Set or switch statement: `if (['H2','H3','H4','H6','H8','H12','D1','W1','MN'].includes(normalizedTimeframe))`.
  - Add explicit documentation for MN timeframe behavior since it's `null` in the fixed seconds map.
  - Add unit tests for clock skew scenarios and timezone edge cases.
  - Consider adding a `countdownDisplayMode` parameter to customize formatting per use case (compact badge vs. detailed tooltip).


---
<!-- chunk:m18-c008 in=6790 out=3490 verified=true -->

## `src/features/chart/ChartColorsScreen.tsx` (Lines 1–396 of 396)

- **Purpose:** This file implements the Chart Colors settings screen, which allows users to customize colors for chart drawing components organized into four groups: Candles (uptrend/downtrend), Hollow Candles (body), Bars (uptrend/downtrend), and Line (body). Each row displays a color swatch and hex code; tapping opens a bottom modal panel with preset color options. When switching from a ready-made color scheme to "custom", all other colors are first frozen to preserve their current theme-resolved appearance.

- **Why We Use It:** This screen provides professional traders with fine-grained control over chart visualization colors, enabling personalization for accessibility, brand consistency, or trading style preferences. The component uses Zustand store selectors for reactive preference management and theme-aware styling. It is accessed via route `app/chart/colors.tsx` and depends on the user preferences store for persistence.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–22:** File header comment block explaining the file's purpose: chart colors page listing colors in four groups (Candles, Hollow Candles, Bars, Line). Describes the interaction model (tap row → panel opens → tap preset saves color) and the scheme-switching behavior (preset-to-custom freezes all other colors first). Notes the route file location and storage mechanism.

  - **L24–25:** Imports `FastPressable` aliased as `Pressable` from the shared UI components, used throughout for touch-sensitive elements with reduced latency feedback.

  - **L27–32:** JSDoc block describing the component as providing a premium interface for professional traders to customize chart component colors.

  - **L34–49:** Imports for icons (`Ionicons`), React hooks (`useMemo`, `useState`), React Native components (`Modal`, `ScrollView`, `StyleSheet`, `Text`, `View`, `Platform`), safe area utilities, theme system, dark theme detection, user preferences (chart colors), translation system, glass theme colors, overlay modal props, the `ChartColorsConfig` type, and typography constants (`FONT_SIZE`, `FONT_WEIGHT`).

  - **L51–52:** Defines `ColorRow` type with `label: string` for display text and `keyId: keyof ChartColorsConfig` for the preference key being edited.

  - **L54–82:** Defines `SECTIONS` constant array containing four groups: "CANDLES" (uptrend/downtrend rows with keys `candlesUptrend`, `candlesDowntrend`), "HOLLOW CANDLES" (body with key `hollowBody`), "BARS" (uptrend/downtrend with keys `barsUptrend`, `barsDowntrend`), and "LINE" (body with key `lineBody`).

  - **L84–86:** JSDoc for `ChartColorsScreen` component function.

  - **L87–94:** Component function declaration. Retrieves translation function `t`, theme colors `T`, dark mode flag `isDark`, safe area insets `insets`, and chart colors state via Zustand selector.

  - **L96–97:** Comment notes the router is loaded but unused in this page. Imports `useRouter()` from expo-router.

  - **L99–101:** `useMemo` for theme-dependent styles, recalculating when `T` or `isDark` changes. Calls `makeStyles(T, isDark)`.

  - **L103–105:** `useState` for `activeKey` (type `keyof ChartColorsConfig | null`), tracking which color row is being edited. When non-null, the color panel is displayed.

  - **L107–109:** Retrieves `chartColorScheme` (current scheme or 'custom') and `setChartColor` function from user preferences store via selectors.

  - **L111–116:** `useMemo` computing `resolvedChartColors` by calling `resolveChartColorsForTheme(chartColors, chartColorScheme, isDark)`, which accounts for dark/light mode adjustments that preset schemes apply.

  - **L118–123:** Defines `PRESET_COLORS` array with 11 color options: `#2962FF`, `#EF5350`, `#26A69A`, `#F59E0B`, `#8B5CF6`, `#EC4899`, `#14B8A6`, `#1E293B`, `#F8FAFC`, `#FFFFFF`, `#000000`, and `transparent`.

  - **L125–127:** Defines `resolveHexLabel` helper function returning uppercase hex code or translated "Transparent" text for display.

  - **L129–150:** Defines `handleSelectColor(color)` callback: early return if `activeKey` is null; if scheme is not 'custom', iterates all palette keys and saves resolved colors for other keys (freezing theme-adjusted values); then saves the chosen color for `activeKey` and closes panel by setting `activeKey` to null.

  - **L152–153:** Comment and JSX return statement beginning.

  - **L154–155:** `Screen` wrapper component with dynamic styles.

  - **L156–158:** `ScrollView` with `keyboardShouldPersistTaps="always"`, conditional `canCancelContentTouches` for iOS, theme styles, and hidden vertical scroll indicator.

  - **L159–161:** Maps `SECTIONS` to views; first section gets `marginTop: 8`, others get `marginTop: 24`.

  - **L162–165:** Section header row with translated section title text.

  - **L167–168:** Rounded card container (`sectionCard` with `cardShadow`) wrapping the section's items.

  - **L169–170:** Maps `section.items` to individual row containers keyed by `item.label`.

  - **L171–178:** `Pressable` for each color row with dynamic style callback for pressed state feedback (light overlay in dark mode, dark overlay in light mode).

  - **L179–182:** Left side of row containing the translated label text.

  - **L184–193:** Right side of row: hex code text via `resolveHexLabel()`, color swatch wrapper with background color from `resolvedChartColors`, highlight overlay, and forward chevron icon.

  - **L195–197:** Conditional separator view between rows (not rendered after last item in section).

  - **L204–205:** Empty spacer `View` with height 60 at end of scroll content.

  - **L207–209:** Comment placeholder and empty lines.

  - **L210–211:** Comment describing the color panel: transparent modal without animation, closed by Android back button.

  - **L212–225:** Conditional `Modal` rendered when `activeKey` is set: transparent background, `animationType="none"`, spread `OVERLAY_MODAL_PROPS`, non-translucent navigation/status bars for Android geometry consistency, and `onRequestClose` handler.

  - **L226–227:** Outer `Pressable` with semi-transparent black background (`rgba(0,0,0,0.5)`) and flex-end justification; tap closes panel by setting `activeKey` to null.

  - **L228–231:** Inner `Pressable` for the bottom panel with theme-aware background, rounded top corners (20px), padding, and platform-specific bottom padding accounting for iPhone home indicator inset. Taps call `e.stopPropagation()`.

  - **L232–233:** Panel title text "Select Color" with theme-aware colors, XL font size, semibold weight, centered alignment, and 16px bottom margin.

  - **L235–236:** Container for color preset circles with row direction, flex wrap, 12px gap, and centered justification.

  - **L237–254:** Maps `PRESET_COLORS` to circular buttons (42×42px, borderRadius 21): each button has the preset color as background, conditional border width (1px for transparent, 2px otherwise), theme-aware border colors, centered content, and overflow hidden. The transparent preset includes a red slash line (`#EF5350`, 2px height, 45deg rotation).

  - **L256–259:** Closing tags for inner Pressable, outer Pressable, and conditional Modal.

  - **L261–264:** Closing `Screen` tag and component return statement.

  - **L266–267:** `makeStyles` function declaration taking `ThemeColors` and `isDark` boolean parameters.

  - **L268–273:** Returns `StyleSheet.create` object starting with `screen` style: theme background color and zero horizontal padding.

  - **L275–277:** `scrollView` style: flex 1 to fill available space.

  - **L279–281:** `scrollContent` style: 48px bottom padding.

  - **L283–290:** `sectionHeaderRow` style: row direction, centered alignment, 22px horizontal padding, 10px bottom padding, 8px gap.

  - **L292–298:** `sectionHeader` style: small font size, semibold weight, theme-aware color (40% white or `#64748B`), 1.2 letter spacing, uppercase transformation.

  - **L300–308:** `sectionCard` style: theme-aware background (40% opacity dark slate or white), 16px horizontal margin, 18px border radius, overflow hidden, 1px border with theme-aware color.

  - **L310–326:** `cardShadow` style using `Platform.select` for cross-platform shadows: iOS with shadow color/offset/opacity/radius, Android with elevation, web with box-shadow.

  - **L328–336:** `colorRow` style: row direction, centered alignment, space-between justification, 14px vertical padding, 16px horizontal padding, 56px minimum height.

  - **L338–341:** `rowLeft` style: row direction with centered alignment.

  - **L343–349:** `rowLabel` style: XL font size, medium weight, theme-aware text color (`#F8FAFC` dark / `#0F172A` light), 0.3 letter spacing.

  - **L351–356:** `rowRight` style: row direction, centered alignment, 8px gap.

  - **L358–363:** `hexText` style: small font size, medium weight, theme-aware muted color (30% white or `#94A3B8`), tabular numeric font variant.

  - **L365–374:** `colorSwatchWrap` style: 32×32px dimensions, 10px border radius, overflow hidden, 2px theme-aware border, relative positioning.

  - **L376–378:** `colorSwatch` style using `StyleSheet.absoluteFillObject` to fill parent container.

  - **L380–386:** `colorSwatchHighlight` style: absolute fill, 10% white background, 1px top border (30% white), 8px border radius for the shine effect.

  - **L388–393:** `separator` style: 1px height, theme-aware background (4% white or `#F1F5F9`), 60px left margin indent.

  - **L394–396:** Closing braces for StyleSheet.create, makeStyles function, and end of file.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely UI component consuming local user preferences via Zustand store.

---

- **Strengths:**
  - **L113–116:** Excellent use of `useMemo` with proper dependency arrays to prevent unnecessary recomputation of resolved colors.
  - **L134–144:** Thoughtful scheme-switching logic that freezes theme-resolved palette values before switching to custom, preserving visual consistency.
  - **L173–177:** Good accessibility consideration with pressed state visual feedback adapting to theme.
  - **L212–259:** Proper modal pattern with transparent background, conditional rendering, and Android back button support.
  - **L310–326:** Cross-platform shadow implementation using `Platform.select` for consistent appearance across iOS, Android, and web.
  - **L252:** Visual affordance for "transparent" option with red diagonal slash line.

---

- **Issues, Bugs & Risks:**
  - **L97:** Unused `router` import — `const router = require('expo-router').useRouter();` is retrieved but never used. This adds unnecessary runtime overhead and suggests dead code or an incomplete refactor.
  - **L119–123:** `PRESET_COLORS` is defined inside the component body, causing it to be recreated on every render. This should be extracted to module scope or wrapped in `useMemo` for performance.
  - **L139–144:** The forEach iteration over `resolvedChartColors` may include keys not defined in `ChartColorsConfig` if the resolution function returns unexpected properties, potentially causing silent failures or type issues.
  - **L170:** Using `item.label` as the key is fragile — if labels are ever duplicated or localized identically, React reconciliation could break. Consider using `item.keyId` as key instead.
  - **L231:** `e.stopPropagation()` on the inner Pressable may cause issues on some Android versions where touch events need special handling. The platform comment acknowledges complexity but doesn't fully mitigate edge cases.
  - **L246:** The border color logic has complex nested ternaries that are difficult to maintain and read; consider extracting to helper functions or constants.

---

- **Recommended Changes & Improvements:**
  1. **Remove unused router:** Delete line 97 (`const router = require('expo-router').useRouter();`) or document why it's needed if there's a planned future use.
  2. **Extract PRESET_COLORS to module scope:** Move lines 119–123 outside the component to avoid recreation on every render, improving performance.
  3. **Use stable keys for list items:** Change L170 from `key={item.label}` to `key={item.keyId}` for more reliable React reconciliation.
  4. **Extract border color logic:** Create helper functions for the complex border color determination in L246 to improve readability and maintainability.
  5. **Add TypeScript strict null checks:** Ensure `resolvedChartColors[item.keyId]` access handles potential undefined cases gracefully, especially for the `resolveHexLabel` function.
  6. **Consider adding haptic feedback:** For the color selection interaction, add haptic feedback on button press for enhanced mobile UX.
  7. **Add accessibility labels:** Include `accessibilityLabel` and `accessibilityRole` props on interactive elements for screen reader support.


---
<!-- chunk:m18-c009 in=8777 out=6689 verified=true -->

## `src/features/chart/chartConfigDestinationController.ts` (Lines 1–260 of 260)

- **Purpose:** This module implements a stateful controller that tracks which Chart Preferences settings page (Schema & Colors, Price Source, Open Order Mode, or Alerts) is currently open as an overlay layer. It provides a two-phase open protocol (`show` → `revealMounted`) to prevent half-rendered pages from appearing on screen, a global singleton pattern with hot-reload survival, and a revision-based concurrency guard to discard stale open/hide requests.

- **Why We Use It:** The chart screen in RTX5 has four settings pages that open as overlay layers without navigating away. These layers must appear fully-rendered (no blank frames) to the user, so the controller decouples the "publish intent" phase (triggering React to mount the component) from the "reveal" phase (showing the native layer after layout). The revision counter is critical because fast repeated taps on different settings rows could produce stale callbacks from earlier opens. The global singleton pattern (L214–L238) solves the React Native hot-reload problem where module re-execution would otherwise lose the controller and orphan open pages.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L25:** Header comment block explaining the file's purpose, the two-step open protocol (show + revealMounted), the revision mechanism for discarding stale messages, and the three consumers (Chart Preferences screen, host, chart screen). This is documentation-only, not executable code.
  - **L27–L34:** JSDoc block describing the controller as a "sidebar-style retained destination controller" with two-phase handoff semantics.
  - **L36–L42:** `CHART_CONFIG_DESTINATIONS` is a frozen tuple of four string literals: `'schema-colors'`, `'price-source'`, `'open-order-mode'`, `'alerts'`. The `as const` assertion enables TypeScript to infer the narrow union type and makes the array immutable.
  - **L44–L45:** `ChartConfigDestination` is a union type derived from the array element type. This ensures the type stays in sync with the constant array.
  - **L47–L56:** `ChartConfigDestinationSnapshot` is a `Readonly<>` type with four fields: `destination` (which page, or `null`), `ready` (whether layout is complete), `revision` (monotonic counter for stale-discard), and `visible` (whether any page is currently shown). The `Readonly` wrapper prevents accidental mutation by consumers.
  - **L58–L64:** `ChartConfigDestinationVisualApplier` is a callback type the host registers to immediately show or hide native layers. It takes either a `ChartConfigDestination` (show) or `null` (hide all).
  - **L66–L77:** `ChartConfigDestinationController` is a `Readonly<>` interface defining the controller's public API: `getSnapshot`, `hide`, `isVisible`, `registerVisualApplier`, `revealMounted`, `show`, and `subscribe`. Each method is typed with explicit parameter and return types.
  - **L79–L85:** `CLOSED` is a frozen initial snapshot with `destination: null`, `ready: false`, `revision: 0`, `visible: false`. This is the default state before any settings page is opened.
  - **L87–L88:** `CHART_CONFIG_CONTROLLER_VERSION = 2` is a version sentinel stored on `globalThis` so that a hot-reload can detect whether the existing controller's shape is still compatible.
  - **L90–L93:** `createChartConfigDestinationController()` factory function declaration. Comment notes the app uses a single shared instance created below.
  - **L94–L98:** Internal mutable state: `listeners` (a `Set` of subscriber callbacks), `visualApplier` (the host's native layer show/hide function, initially `null`), and `snapshot` (initialized to `CLOSED`).
  - **L100–L104:** `publish` helper sets the module-level `snapshot` to the new value and then iterates all listeners, calling each one. No error handling—if a listener throws, subsequent listeners will not fire.
  - **L106–L107:** The controller object is wrapped in `Object.freeze()` to prevent property replacement or monkey-patching at runtime.
  - **L108–L109:** `getSnapshot` returns the current `snapshot` reference. Since snapshots are frozen objects, consumers can safely cache the reference and compare with `!==`.
  - **L111–L136:** `hide(revision?)` method. If an optional `revision` is provided and doesn't match the current snapshot's revision, it returns `false` immediately (stale call guard, L115–L117). If nothing is visible, it still calls `visualApplier?.(null)` to ensure layers are hidden but returns `false` (no state change, L119–L123). Otherwise, it calls `visualApplier(null)` to hide layers, then publishes a new frozen snapshot with `ready: false`, incremented revision, `visible: false`, but preserving `destination` (L125–L133). Returns `true` (L135).
  - **L138–L139:** `isVisible()` returns `snapshot.visible`—a simple boolean query.
  - **L141–L153:** `registerVisualApplier(applier)` stores the applier function and immediately invokes it with the current state (`snapshot.visible && snapshot.ready ? snapshot.destination : null`). It returns an unregister function that only nullifies `visualApplier` if it still points to the same function (preventing a newer host's applier from being clobbered by an older cleanup, L148–L153).
  - **L156–L182:** `revealMounted(revision)` checks four conditions: not visible, already ready, stale revision, or null destination. If any condition is true, returns `false`. Otherwise, calls `visualApplier?.(current.destination)` to show the layer, then publishes a new snapshot with `ready: true` spread from current state (L175–L179). Returns `true`.
  - **L184–L204:** `show(destination)` increments the revision, checks if a previously revealed destination exists (`snapshot.ready`) and conceals it via `visualApplier?.(null)` (L191–L193), then publishes a new snapshot with `visible: true` and `ready: false` (L196–L201). Returns the new revision number.
  - **L206–L211:** `subscribe(listener)` adds the listener to the `Set` and returns a cleanup function that deletes it. Uses `Set` so the same listener function cannot be added twice.
  - **L214–L218:** `ChartConfigControllerGlobal` type augments `typeof globalThis` with two optional properties for storing the controller and its version on the global object during hot-reload.
  - **L220–L234:** Singleton initialization logic. Reads the existing controller from `globalThis`, and if the version matches and required methods exist (`show`, `revealMounted`, `registerVisualApplier`), reuses it; otherwise creates a fresh one. This allows hot-reload to preserve open pages.
  - **L236–L238:** Saves the controller and version back to `globalThis` so the next hot-reload can find them.
  - **L240–L259:** Three exported convenience functions (`showChartConfigDestination`, `hideChartConfigDestination`, `isChartConfigDestinationVisible`) that delegate directly to the shared singleton controller. These simplify the API for consumers.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side state controller with no network interaction.

- **Strengths:**
  - **Revision-based concurrency guard (L115, L165, L186):** Prevents stale `hide()` and `revealMounted()` calls from corrupting state when the user rapidly switches between settings pages.
  - **Frozen snapshots (L102, L128, L176, L196):** All published states are `Object.freeze()`-d, making them safe for reference-equality checks and immune to accidental mutation.
  - **Hot-reload singleton (L227–L234):** The version-checking pattern with `typeof` guards ensures graceful fallback if the controller shape changes between development sessions.
  - **Idempotent `registerVisualApplier` cleanup (L149–L152):** The identity check (`visualApplier === applier`) prevents an older component's cleanup from destroying a newer registration.

- **Issues, Bugs & Risks:**
  - **L103 — No error isolation in `publish`:** If any listener throws, subsequent listeners in the `Set` iteration are skipped. In a React Native app where subscribers call React state setters, this is low-risk but not zero-risk (e.g., if a component is unmounted mid-render).
  - **L88 — Version bump discipline:** `CHART_CONFIG_CONTROLLER_VERSION = 2` is manually maintained. If a developer changes the controller's API shape without incrementing this version, a hot-reloaded app will silently use a stale controller with missing methods. The `typeof` checks at L230–L232 partially mitigate this, but only for three methods—`subscribe`, `hide`, `isVisible`, and `getSnapshot` are not checked.
  - **L121 — `visualApplier?.(null)` when not visible:** When `snapshot.visible` is `false`, the code still calls `visualApplier?.(null)`. This is intentional defensive behavior (ensure layers are hidden), but it could cause an unnecessary native bridge call on every redundant `hide()` invocation.
  - **L207–L209 — `Set` iteration order:** The `listeners.forEach()` at L103 relies on `Set` insertion order, which is guaranteed in ES2015+ but means listener ordering affects the sequence of React state updates. If two components subscribe and one's update triggers a re-render that modifies the other's state, React batching behavior may vary.

- **Recommended Changes & Improvements:**
  - Add `typeof existing.hide === 'function'` and `typeof existing.subscribe === 'function'` to the version-compatibility checks at L230–L232 to fully guard against shape changes.
  - Consider wrapping `listeners.forEach` in a try-catch per listener to prevent one misbehaving listener from blocking others.
  - Add a `version` field to the snapshot type itself (separate from the revision counter) for debugging/logging purposes to trace state transitions in production.

---

## `src/features/chart/ChartConfigDestinationHost.tsx` (Lines 1–244 of 244)

- **Purpose:** This React component is the visual host that renders four settings page layers (Schema & Colors, Price Source, Open Order Mode, Alerts) on top of the chart's Preferences screen. It mounts at the app root, subscribes to the `chartConfigDestinationController`, and uses native `setNativeProps` for immediate visibility toggling without waiting for a React re-render cycle. It handles Android hardware back button interception and iOS foreground-resume re-assertion.

- **Why We Use It:** The chart screen must display settings pages as overlays without destroying the chart's rendering context. Using `setNativeProps` for visibility (L71–L76) bypasses React's reconciliation to avoid blank frames during the transition. The component is `memo`-wrapped because it has no props and should never re-render from parent updates—only from its external store subscription. It acts as the bridge between the controller's abstract state machine and the actual native view tree.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L20:** Header comment explaining the host's role: mounted at root, holds four fixed layers, uses `setNativeProps` for immediate native visibility, and coordinates with the controller for two-phase show.
  - **L22–L35:** Import block. React hooks (`memo`, `useCallback`, `useEffect`, `useSyncExternalStore`), React Native primitives (`BackHandler`, `StyleSheet`, `View`), four screen components (`ChartOpenOrderModeScreen`, `ChartPriceSourceScreen`, `PriceAlertsScreen`, `ChartPropertiesScreen`), the controller, `IosRetainedSlideLayer` for iOS swipe-back gesture, and `registerInteractionLifecycleHandler` for foreground lifecycle events.
  - **L37–L43:** `DESTINATION_ORDER` is a typed array listing the four destination names in drawing order. This controls the iteration order for both visibility application and JSX rendering.
  - **L45–L51:** `memo()` wrapping of `ChartConfigDestinationHost`. The comment explains that since the component has no props, memoization prevents unnecessary redraws from parent re-renders.
  - **L52–L54:** `layerRefs` is a `useRef` holding a `Partial<Record<ChartConfigDestination, View | null>>` — a map from destination name to the native `View` reference. This allows imperative `setNativeProps` calls outside the React render cycle.
  - **L56–L62:** `useSyncExternalStore` subscribes to the controller. The second argument is `getSnapshot` for the React render, the third is `getServerSnapshot` (same function for SSR compatibility). Changes to the controller's state trigger a re-render.
  - **L64–L78:** `writeVisibilityNow` is a `useCallback`-wrapped function that iterates `DESTINATION_ORDER` and calls `setNativeProps` on each layer's native view. For each layer, it sets `accessibilityElementsHidden`, `importantForAccessibility`, `pointerEvents`, and `style` (toggling between `layerVisible` and `layerHidden`). The empty dependency array `[]` means this function is stable across all renders.
  - **L80–L85:** `useEffect` registers `writeVisibilityNow` as the controller's visual applier via `registerVisualApplier`. The return value (the unregister function) is used as the effect's cleanup. This ensures the registration is removed when the host unmounts.
  - **L87–L94:** A second `useEffect` registers an interaction lifecycle handler for iOS foreground resume. On `'resume'`, it re-asserts native visibility to prevent stale Fabric `nativeProps_DEPRECATED` from leaving a layer blocking touches. This is a defensive workaround for an iOS Fabric bug.
  - **L96–L99:** `closeHost` is a stable `useCallback` that calls `chartConfigDestinationController.hide()`. It's passed as the back action to each hosted screen.
  - **L101–L114:** `useEffect` for Android hardware back button. Subscribes to `'hardwareBackPress'`; if the controller reports visible, it calls `closeHost()` and returns `true` (consuming the event). Otherwise returns `false` (letting the system handle it). The cleanup removes the subscription.
  - **L116–L122:** Root `View` with `pointerEvents="box-none"` (lets touches pass through to underlying views in empty areas), `styles.hostRoot` for full-screen positioning, and a `testID` for testing.
  - **L123–L200:** The `DESTINATION_ORDER.map()` renders one layer per destination. For each destination:
    - **L127:** `mounted = snapshot.visible && snapshot.destination === destination` — the page is built only when it's the active destination.
    - **L128:** `active = mounted && snapshot.ready` — the page is interactive only after layout is confirmed.
    - **L131–L143:** The outer `View` for each layer: uses `ref` callback to store native view references, `collapsable={false}` (iOS), `pointerEvents` and accessibility props driven by `active`, `style` array with base `layer` style plus conditional `layerVisible`/`layerHidden`.
    - **L147–L197:** Conditional rendering: only renders child content when `mounted` is true.
    - **L152–L154:** `onLayout` callback calls `revealMounted(snapshot.revision)` — this is the trigger that tells the controller the page has completed its first layout.
    - **L160–L195:** `IosRetainedSlideLayer` wraps the page content, receiving `active` and `onSwipeBack={closeHost}`. Inside, conditional rendering selects the correct screen component based on destination name: `ChartPropertiesScreen` for `'schema-colors'`, `ChartPriceSourceScreen` for `'price-source'`, `ChartOpenOrderModeScreen` for `'open-order-mode'`, `PriceAlertsScreen` for `'alerts'`. Each receives `hosted`, `hostedActive`, and `onHostedBack` props.
  - **L205–L243:** Styles:
    - **L206–L214:** `hostRoot`: absolute fill with `elevation: 40` and `zIndex: 40` to sit above tabs/chart preferences but below ActionSheet (9999).
    - **L217–L223:** `layer`: absolute fill with transparent background. Comment notes this prevents Android from compositing an opaque background before descendants are drawn.
    - **L226–L228:** `mountedScreen`: `flex: 1` to fill its parent layer.
    - **L231–L235:** `layerHidden`: `elevation: 0`, `opacity: 0`, `zIndex: 0`.
    - **L238–L242:** `layerVisible`: `elevation: 41`, `opacity: 1`, `zIndex: 41`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a UI presentation layer that renders screens provided by other modules.

- **Strengths:**
  - **`setNativeProps` for visibility (L71–L76):** Bypasses React reconciliation for visibility toggles, eliminating the blank-frame flash that would occur with standard state-driven rendering.
  - **Accessibility handling (L72–L73, L140–L141):** Both hidden and visible states explicitly set `accessibilityElementsHidden` and `importantForAccessibility`, preventing screen readers from exposing hidden layers.
  - **Android back button handling (L103–L114):** Correctly returns `false` when no page is open, preserving default navigation behavior.
  - **iOS foreground resume re-assertion (L87–L94):** Defensive workaround for stale Fabric nativeProps that could block touches after app backgrounding.
  - **Memo with empty deps (L51):** `memo()` prevents parent re-renders from triggering unnecessary work since the component is driven by `useSyncExternalStore`.
  - **Transparent layer background (L222):** Explicit `backgroundColor: 'transparent'` prevents Android compositing artifacts during the transition between hidden and visible states.

- **Issues, Bugs & Risks:**
  - **L153 — Stale revision in `onLayout`:** `snapshot.revision` is captured at render time. If the controller publishes a new state between the render and the `onLayout` callback firing (e.g., a rapid `show()` followed by another `show()`), the `revealMounted` call uses the old revision. However, the controller's own guard at L165 (`current.revision !== revision`) handles this correctly by rejecting the stale call—this is safe.
  - **L82–L85 — Cleanup registration timing:** The `useEffect` registers the visual applier and returns its cleanup. If the component unmounts before `registerVisualApplier` finishes (unlikely in React's synchronous effect model, but possible in concurrent mode), the cleanup may not correctly unregister. React's effect lifecycle should guarantee this runs in order, but it's worth noting.
  - **L127 — `snapshot.destination` comparison:** The `mounted` check uses `===` on string values, which is correct for primitive strings. However, if the controller ever changes to use object-based destinations, this would break silently.
  - **L160 — `IosRetainedSlideLayer` wrapping:** The slide layer is inside each destination layer, but the `active` prop controls whether the swipe-back gesture works. When `active` is `false` (page is mounted but not yet revealed), the user could theoretically see the page content before `revealMounted` fires, depending on the native rendering pipeline timing. The `opacity: 0` in `layerHidden` mitigates this.
  - **L67–L78 — `writeVisibilityNow` depends on `DESTINATION_ORDER` and `styles` being in scope:** These are module-level constants, so they are stable. However, if `styles` were ever moved into the component, the empty dependency array would cause stale closures.

- **Recommended Changes & Improvements:**
  - Consider adding a `testID` to the `IosRetainedSlideLayer` wrapper for easier E2E testing of the slide gesture.
  - The `onLayout` at L152 uses `snapshot.revision` from the render closure. If React batches multiple state updates, this could fire with an older revision. Adding a comment clarifying that the controller's revision guard handles this case (which it does at controller L165) would improve maintainability.
  - For defensive accessibility, consider adding `accessibilityRole` to the layer views to help screen readers announce the layer context.

---

## `src/features/chart/chartContextCommitScheduler.ts` (Lines 1–118 of 118)

- **Purpose:** This module implements a scheduler that coordinates two-phase symbol/timeframe switching in the chart. It ensures that when a user rapidly changes symbols or timeframes, only the last request's commit is applied—intermediate requests are cancelled. It uses a revision counter to track request freshness and supports both normal scheduling and synchronous test injection.

- **Why We Use It:** Switching a chart symbol is expensive (network requests for candles, symbol details) and rendering the new chart is slow. If the user taps a new symbol while a previous switch is still committing, the old work must be abandoned. This scheduler provides a clean abstraction for that: `request()` starts a switch, `cancelPending()` drops an in-flight switch. It's used by the chart screen on mobile to handle rapid symbol changes without race conditions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** Header comment explaining the two-step protocol: `prepare` (start loading data) and `commit` (apply to chart screen after one frame). Explains the revision mechanism for discarding stale requests and names the main consumer (chart screen on phone).
  - **L17–L18:** Import of `scheduleAfterFirstFrame` from `../../utils/startupScheduler`. This is the default scheduling function that defers work until after the next animation frame.
  - **L20–L21:** `ScheduleCommit` type: a function that takes a work callback and returns a cancel function. The comment notes tests can inject their own implementation.
  - **L23–L27:** `ChartContextCommitRequest` type: an object with `prepare` (start loading data) and `commit` (apply the result to the chart) methods.
  - **L29–L35:** `ChartContextCommitScheduler` type: the public interface with `request` (start a switch) and `cancelPending` (drop a pending switch).
  - **L37–L42:** `createChartContextCommitScheduler` factory function. Accepts an optional `schedule` parameter defaulting to `scheduleAfterFirstFrame`, enabling test injection.
  - **L43–L46:** Internal mutable state: `revision` (monotonically increasing counter for staleness detection) and `pendingCancel` (the cancel function for the currently scheduled commit, or `null`).
  - **L48–L54:** `cancelPending` function: increments `revision` (making all prior requests stale), captures the current `pendingCancel`, nulls it, and calls the cancel function if it exists. This invalidates any in-flight commit.
  - **L56–L110:** `request` function (the core logic):
    - **L58–L60:** Increments `revision` and captures `requestRevision` as the local constant for this request's identity.
    - **L62–L65:** Captures and nulls `pendingCancel`, then calls the old cancel function to stop any previously scheduled commit.
    - **L67–L69:** Calls `prepare()` immediately. The comment explains this is the critical boundary: React Native can dispatch native requests during symbol-changing renders.
    - **L71–L74:** After `prepare()`, checks if `requestRevision !== revision` — if `prepare()` itself triggered a newer request or cancel (re-entrancy), the current request is stale and should stop.
    - **L76–L77:** Sets up a local `callbackRan` flag to track whether the scheduled callback has already executed.
    - **L78–L93:** Schedules the commit via `schedule()`. The callback first checks `callbackRan` to avoid double execution, then checks `requestRevision !== revision` to detect if a newer request superseded this one. If both checks pass, it nulls `pendingCancel` and calls `commit()`.
    - **L95–L100:** After `schedule()` returns, checks `callbackRan` — handles the edge case where the scheduler ran the work synchronously (injected test scheduler). If so, nothing is pending.
    - **L102–L106:** Checks `requestRevision !== revision` again — handles the case where the revision changed between scheduling and assignment. If stale, calls `cancel()` to undo the schedule and returns.
    - **L108–L109:** If not stale, assigns `pendingCancel = cancel` to enable future cancellation.
  - **L112–L116:** Returns the `{ request, cancelPending }` object as the scheduler's public API.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure scheduling utility with no network interaction—it coordinates when to apply data that other modules fetch.

- **Strengths:**
  - **Revision-based staleness (L59, L72, L86):** The revision counter provides a simple, race-condition-free mechanism for detecting stale requests without locks or mutexes.
  - **Synchronous scheduler support (L79–L81, L95–L100):** The `callbackRan` flag handles the edge case where an injected test scheduler runs work synchronously, preventing the scheduler from storing a stale `pendingCancel`.
  - **Re-entrancy guard (L72–L74):** If `prepare()` triggers a new `request()` or `cancelPending()` call (e.g., a synchronous side effect), the outer request detects the revision mismatch and exits cleanly.
  - **Separation of concerns (L23–L27):** The `ChartContextCommitRequest` type cleanly separates the `prepare` phase (data fetching) from the `commit` phase (chart rendering), enabling independent testing and flexible composition.
  - **Dependency injection (L41):** The `schedule` parameter enables unit testing with synchronous schedulers without mocking timers or animation frames.

- **Issues, Bugs & Risks:**
  - **L69 — `prepare()` is called unconditionally:** If `prepare()` throws, the exception propagates without cleaning up `pendingCancel` or incrementing `revision` further. The caller would see an exception but the scheduler's internal state could be inconsistent (revision incremented but no pending commit stored).
  - **L86 — Revision check after `callbackRan`:** The check `if (callbackRan) { return; }` at L79 prevents double execution, but the `requestRevision !== revision` check at L86 happens after `callbackRan = true`. If the revision changed between `schedule()` returning and the callback executing, the callback correctly detects it. However, the `pendingCancel = null` at L91 only runs if the revision matches—if the revision doesn't match, `pendingCancel` is never nulled here, but it was already nulled at L64 by a newer request's `cancelPending()`. This is correct.
  - **L103–L106 — Cancel-after-stale detection:** If the revision changes between `schedule()` returning and the `requestRevision !== revision` check at L103, the code calls `cancel()` and returns. This is correct but subtle—the cancel function from `schedule()` must be safe to call even after the scheduled work has potentially started executing.
  - **No error boundary:** If `commit()` at L92 throws, the scheduler's state remains as-is (`pendingCancel` is already nulled, `revision` is stable). This is acceptable behavior but could leave the chart in an inconsistent state if `commit()` partially applies changes.

- **Recommended Changes & Improvements:**
  - Wrap `prepare()` at L69 in a try-catch to handle synchronous exceptions and potentially increment revision or log the error, preventing silent failures.
  - Add JSDoc to `request` explaining the re-entrancy guarantees explicitly (the comment at L67–L68 is good but could be more formal).
  - Consider adding a `isPending()` query method to allow consumers to check whether a commit is scheduled without tracking it externally.
  - Add a unit test that injects a synchronous scheduler to verify the `callbackRan` logic at L79 and L98 works correctly in all edge cases.


---
<!-- chunk:m18-c010 in=9516 out=6486 verified=true -->

## `src/features/chart/chartContextScopedCandles.ts` (Lines 1–42 of 42)

- **Purpose:** This file provides a pure resolver function (`resolveContextScopedChartCandles`) that decides which candle set the chart should display after the user switches symbols or timeframes. It guards against showing stale candles from a previous symbol/timeframe context when canonical candles are unavailable, preventing incorrect price data from bleeding across contexts.

- **Why We Use It:** The chart screen persists a "retained" copy of candles as a fallback so the UI does not flash blank during transitions. However, if the user switches to a different symbol or timeframe, the retained candles are stale and must not be displayed. This module encapsulates that staleness-detection logic so the chart screen can simply call the resolver rather than reimplement the comparison.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L11:** File header block comment. Explains that the file chooses which candles the chart draws immediately after a symbol/timeframe switch. It clarifies that the chart keeps a saved copy as a fallback but only reuses it when the context (symbol + timeframe) matches exactly; otherwise the chart starts empty.
  - **L13–L14:** Imports the `Candle` type from the domain layer (`candleTypes`). This is a type-only import (`import type`), so it is erased at compile time and carries no runtime cost.
  - **L16–L22:** Defines `ContextScopedChartCandles`, a `Readonly` type alias with two fields: `contextKey` (a string encoding symbol + timeframe) and `candles` (a readonly array of `Candle`). The `Readonly` wrapper prevents accidental mutation by consumers.
  - **L24–L28:** JSDoc for `resolveContextScopedChartCandles`. Explains the rationale: a retained chart surface may outlive several symbol/timeframe selections, and only fallback candles captured for the active context should be reused.
  - **L29–L33:** Function signature. Three parameters: `activeContextKey` (string), `canonicalCandles` (readonly `Candle[]`), and `retained` (`ContextScopedChartCandles`). Returns `readonly Candle[]`.
  - **L34–L37:** Primary branch: if canonical candles have data (`length > 0`), return them directly. This is the happy path — the main candle store already has fresh data for the current selection.
  - **L39–L40:** Fallback branch: only return the retained candles if their `contextKey` matches the `activeContextKey`. Otherwise return an empty array, ensuring the chart never displays stale data from a different symbol/timeframe.
  - **L42:** Blank line / end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - L19–L22: `Readonly<>` wrapper on the type enforces immutability at the TypeScript level.
  - L35–L37: Early return for the common case (canonical data available) is clean and avoids unnecessary comparison work.
  - L40: Simple, correct equality check prevents stale data leakage across contexts.
  - Pure function with no side effects — easily testable and predictable.

- **Issues, Bugs & Risks:**
  - None observed in this slice. The logic is straightforward and handles both the canonical-available and fallback scenarios correctly.

- **Recommended Changes & Improvements:**
  - Consider adding a brief unit test reference (e.g., `@see chartContextScopedCandles.test.ts`) in the header comment to help future developers locate test coverage.
  - The `contextKey` construction logic is assumed to live in callers; documenting the expected format (e.g., `"account:symbol:timeframe"`) in the JSDoc at L16–L22 would reduce integration errors.

---

## `src/features/chart/chartLiveTickAccumulator.ts` (Lines 1–374 of 374)

- **Purpose:** This module implements a real-time tick accumulator that merges incoming live bid-price ticks into a forming ("live") candle between the regular candle-store updates. It handles out-of-order quotes, context-scoped staleness, and produces a final projected candle list safe for rendering in the chart WebView.

- **Why We Use It:** The canonical candle store refreshes on a timer (e.g., every few seconds). Between refreshes, live WebSocket bid ticks arrive individually and must be reflected on the chart immediately for a responsive user experience. This module builds an in-memory "accumulator" candle that merges tick-level price changes into OHLCV data, then projects the final series without mutating canonical data.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L21:** File header comment. Describes the four main pieces: time helpers, `makeTickCandle`/`mergeBidIntoCandle`, `accumulateChartBidTick`, and `projectChartLiveTickCandles`. Explains context-key scoping and that it is used by the chart screen.
  - **L23–L27:** Imports: `normalizeQuoteTickTimestampToMs` for parsing quote timestamps, `Candle` type, `getBucketStart`/`normalizeTimeframe` for slot calculation, and `ExactChartQuoteSnapshot` type.
  - **L29–L33:** Constants `FRESH_FEED_CLOCK_WINDOW_MS = 5_000` and `MAX_FEED_CLOCK_AHEAD_MS = 60_000`. These define the tolerance window: the server tick time is trusted if it's within 5s behind the receive time or up to 60s ahead.
  - **L35–L46:** Type `ChartLiveTickAccumulator`: a `Readonly` object containing `contextKey`, `timeframe`, `quoteOrderMs` (nullable), `quoteMonotonicOrderMs` (nullable), `candle` (the forming `Candle`), and `bid` (the last bid value). This represents the accumulator state.
  - **L48–L54:** Input type `AccumulateChartBidTickInput`: `contextKey`, `timeframe`, optional `canonicalTail`, and `quote` (an `ExactChartQuoteSnapshot`).
  - **L56–L65:** Export type `ChartLiveTickProjection`: `candles` (final candle list), `activeCandle`, `usedAccumulator` flag, and `quoteOnlyBootstrap` flag. These are the fields sent to the chart WebView.
  - **L67–L70:** `getQuoteOrderMs`: returns `receivedAt` normalized to ms, falling back to `feedTickAt`. Used for ordering quotes.
  - **L72–L79:** `getQuoteMonotonicOrderMs`: extracts a monotonic (steady-clock) timestamp from `receiptMonotonicAt`. Validates it is a finite number > 0; returns null otherwise. This protects against wall-clock jumps.
  - **L81–L99:** `getQuoteCandleTimeMs`: determines the candle slot time. If `feedTickAtMs` is available and within the freshness window (5s behind receive, 60s ahead), use it; otherwise fall back to `receivedAtMs` or `feedTickAtMs`.
  - **L101–L106:** `mergeOptionalMaxVolume`: merges two optional volume numbers, returning the max. Handles undefined/NaN by checking `typeof` and `isFinite`. Returns `undefined` if neither value is valid.
  - **L108–L118:** `makeTickCandle`: creates a new `Candle` from a single bid price and time. Sets open=high=low=close=bid, volume=1, tickVolume=1, closed=false.
  - **L120–L167:** `mergeBidIntoCandle`: merges a bid tick into an existing candle.
    - L130: Checks if `canonicalTail` belongs to the same bucket; if it's closed, returns it as-is (no further merge).
    - L135: `delta` is 1 when `incrementVolume` is true, else 0.
    - L136–L141: Computes `nextLocalVolume` and `nextLocalTickVolume` by adding delta.
    - L142–L146: Merges volumes using `Math.max` to never shrink the forming candle's volume below the canonical tail's volume.
    - L147–L150: Merges `realVolume` if present.
    - L152–L167: Returns the merged candle. L158: uses canonical tail's `open` when available (authoritative). L159: `high` = max of base, tail, and bid. L160: `low` = min of base, tail, and bid. L161: `close` = latest bid. L163–L164: conditionally spreads `tickVolume`/`realVolume` only when defined.
  - **L169–L177:** JSDoc and signature for `accumulateChartBidTick`. Parameters: `previous` accumulator (nullable/undefined), `input`. Returns nullable accumulator.
  - **L178–L186:** Input sanitization: trims context key, normalizes timeframe, extracts bid. Guards against empty context key, non-finite bid, or bid ≤ 0.
  - **L188–L195:** Computes `bucketTime` via `getBucketStart`. If `quoteTimeMs` is null (no usable time), returns `previous` if same context, else null.
  - **L197–L199:** Checks `sameContext` by comparing both `contextKey` and `timeframe`.
  - **L201–L218:** Out-of-order detection: uses monotonic clock when both previous and current have it; falls back to wall-clock comparison. Quotes without order times count as older.
  - **L220–L223:** If `isOlderQuote`, returns `previous` unchanged. This prevents older prices from overwriting newer ones.
  - **L225–L234:** Computes `receiptBucketTime`, `feedBucketTime`, and `canonicalTailBucketTime` using `getBucketStart` on each timestamp.
  - **L236–L244:** If the canonical tail is in the same bucket, uses the tail's time (more precise alignment).
  - **L246–L249:** Computes `currentKnownBucket`: the newest known slot from canonical tail or the previous accumulator.
  - **L251–L265:** Rollover tolerance: if the known bucket is newer than the quote's bucket but within 60 seconds, the quote is placed in the known bucket. This handles clock drift between device and broker server.
  - **L267–L270:** If the quote's bucket is older than the previous accumulator's candle, the quote is ignored.
  - **L272–L275:** If canonical tail has moved past the quote's bucket, the quote is ignored.
  - **L277–L288:** Selects the base candle: uses previous accumulator's candle if same slot, canonical tail if same slot, or creates a new tick candle for a new bucket.
  - **L290–L298:** Returns the new accumulator with merged candle, recording `quoteOrderMs`, `quoteMonotonicOrderMs`, and `bid`.
  - **L301–L317:** `projectChartLiveTickCandles`: projects the final candle list for the WebView. If accumulator is null or mismatched context, returns canonical candles as-is.
  - **L319–L329:** If no canonical candles exist, returns only the forming candle with `quoteOnlyBootstrap: true`.
  - **L331–L338:** If the canonical tail is ahead of the accumulator (by time), the canonical candles are used alone.
  - **L340–L345:** If a new slot has started beyond the canonical tail, the tail is marked closed and the accumulated candle is appended.
  - **L348–L352:** If the canonical tail is already `closed: true`, trust its final values and discard the accumulator.
  - **L354–L372:** Same-slot merge: takes the tail's `open`, max high, min low, latest bid as close, max volumes, and marks `closed: false`. Returns the merged result.
  - **L373:** Blank line / end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - Relies on `ExactChartQuoteSnapshot` fields: `bid`, `receivedAt`, `feedTickAt`, `receiptMonotonicAt`.
  - Uses WebSocket quote data (implied by "live bid prices" and `feedTickAt`). No direct HTTP endpoint in this slice.

- **Strengths:**
  - L32–L33: Well-defined constants for clock tolerance prevent magic numbers scattered in logic.
  - L74–L79: Monotonic clock validation (`isFinite`, `> 0`) guards against corrupt timestamp data.
  - L130–L133: Early return for closed canonical tails prevents unnecessary work and data corruption.
  - L142–L146: `Math.max` merge strategy for volumes ensures canonical data is never weakened by late-arriving ticks.
  - L207–L218: Sophisticated out-of-order detection with monotonic fallback handles real-world network jitter correctly.
  - L251–L265: Rollover tolerance window (60s) prevents chart freezing during boundary transitions between candle buckets.
  - L301: `projectChartLiveTickCandles` does not mutate `canonicalCandles` — it creates new arrays, preserving immutability contracts.
  - L354–L372: Clean merge logic for the same-slot case correctly combines accumulator and canonical data.

- **Issues, Bugs & Risks:**
  - L226: `getBucketStart(input.quote.receivedAt, timeframe)` — if `receivedAt` is `null`, this could throw or return an unexpected value depending on `getBucketStart`'s implementation. No null-check before calling `getBucketStart`.
  - L105: `Math.max(hasLeft ? left! : 0, hasRight ? right! : 0)` — the non-null assertions (`left!`, `right!`) are safe given the guards on L102–L103, but they rely on the reader understanding the type narrowing. A comment noting this would improve clarity.
  - L163–L164: Conditional spread (`...(mergedTickVolume !== undefined ? { tickVolume: mergedTickVolume } : {})`) means if `tickVolume` is `undefined`, the key is entirely absent from the returned object. Downstream consumers may expect the key to always exist. This is a potential contract mismatch depending on how `Candle` is typed.
  - L258: The 60-second tolerance (`currentKnownBucket - bucketTime <= 60`) uses a hardcoded literal rather than referencing a named constant. This could drift from `MAX_FEED_CLOCK_AHEAD_MS` if either is changed independently.
  - L268: `sameContext && previous && bucketTime < previous.candle.time` — if `previous` is not null but `previous.candle` is somehow undefined (shouldn't happen given the type), this would crash. The type system should protect this, but it's worth noting.
  - L335: `tail.time > accumulated.time` — if both candles have the same time but different data (edge case with equal buckets), this branch is skipped and falls through to the merge logic, which is correct.

- **Recommended Changes & Improvements:**
  - Extract the magic number `60` on L258 into a named constant (e.g., `ROLLOVER_TOLERANCE_MS = 60_000`) to maintain consistency with `MAX_FEED_CLOCK_AHEAD_MS`.
  - Add a null-guard on L226 before calling `getBucketStart(input.quote.receivedAt, timeframe)` to handle cases where `receivedAt` is null/undefined.
  - Consider always including `tickVolume` and `realVolume` keys in the returned candle (defaulting to 0 or the input value) to avoid downstream `undefined` checks.
  - Add a unit test reference in the header comment for discoverability.

---

## `src/features/chart/ChartMenuOrderScreen.tsx` (Lines 1–130 of 130)

- **Purpose:** This is a stub/placeholder screen component for the "Order of menu items" settings page within the chart feature. It renders a header with a back button and title, and an empty body area. It serves as a navigational destination that will presumably be populated with draggable menu reordering functionality in a future iteration.

- **Why We Use It:** The route file `app/chart/menu-order.tsx` likely delegates to this component. It exists as a placeholder to establish navigation flow and visual structure before the actual menu-ordering logic is implemented. It follows the app's standard screen patterns (theme, safe-area insets, translation, back navigation).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L9:** File header comment. Explains this is the "Order of menu items" page, currently a stub with just a header and empty body.
  - **L12:** Imports `FastPressable` aliased as `Pressable` — a touch-reactive button component optimized for rapid response.
  - **L15–L27:** Imports: `Ionicons` (icon library), `router` (expo-router), `React`/`useMemo`, React Native primitives (`StyleSheet`, `Text`, `View`), `useSafeAreaInsets`, `Screen` component, `safeRouterBack` helper, `useIsDarkTheme`, `useTheme`, `useTranslation`, `ThemeColors`, `FONT_SIZE`/`FONT_WEIGHT`.
  - **L29–L31:** JSDoc and component declaration: `ChartMenuOrderScreen` function component.
  - **L33–L37:** Hook calls: `t` for translations, `T` for theme colors, `isDark` for dark mode flag, `insets` for safe area padding.
  - **L39–L41:** `useMemo` for styles — recalculates only when `T` or `isDark` changes.
  - **L43–L44:** Returns a `Screen` wrapper with background style.
  - **L46:** Header `View` with horizontal padding, `paddingTop` calculated from safe area inset (max of inset or 0) plus 8px.
  - **L47:** `headerRow` View for flex row layout.
  - **L48–L57:** Back button: `Pressable` with `onPress` calling `safeRouterBack(router, '/(tabs)/chart')` (fallback to chart tab if no history). Uses `activateOnPressIn` for instant response and `hitSlop={16}` for a larger touch target. Contains an `Ionicons` arrow-back icon colored by theme.
  - **L59–L64:** Title area: a `View` with `pointerEvents="none"` (so it never intercepts touches), containing centered `Text` with the translated string `'Order of menu items'`, limited to 1 line with `adjustsFontSizeToFit`.
  - **L66–L67:** Empty spacer `View` matching `headerBackBtn` style to keep the title centered (symmetric layout technique).
  - **L69:** Closing the header View.
  - **L71–L72:** Empty content area with `flex: 1` to fill remaining space.
  - **L73–L75:** Closing the Screen component.
  - **L77–L78:** `makeStyles` function accepting `ThemeColors` and `isDark`.
  - **L80–L84:** `screen` style: background color from theme, zero horizontal padding.
  - **L86–L93:** `header` style: 16px horizontal padding, 12px bottom padding, hairline bottom border (color depends on dark mode), background from theme.
  - **L95–L99:** `headerRow` style: flex row, centered items, space-between justification.
  - **L101–L107:** `headerBackBtn` style: 32×32 square box, centered content (used for both the back button and the spacer).
  - **L109–L115:** `headerTitleWrap` style: flex 1, centered, 8px horizontal padding.
  - **L117–L122:** `headerTitle` style: theme-dependent color, `FONT_SIZE.titleSm` size, medium weight, 0.3 letter spacing.
  - **L124–L127:** `content` style: flex 1 to fill remaining space.
  - **L128–L130:** Closing `StyleSheet.create` and function, blank line.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely presentational component with no network calls.

- **Strengths:**
  - L51: `safeRouterBack` with a fallback route prevents navigation dead-ends if the user navigates directly to this screen.
  - L52–L53: `activateOnPressIn` and `hitSlop={16}` provide excellent touch responsiveness and accessibility.
  - L60: `pointerEvents="none"` on the title prevents touch interference with the back button behind it.
  - L41: `useMemo` prevents unnecessary style object recreation on every render.
  - L67: Symmetric spacer ensures title remains visually centered regardless of back button width.
  - L78–L129: Styles are theme-aware and properly separated into a `makeStyles` factory function.

- **Issues, Bugs & Risks:**
  - L56: Hard-coded color values (`'#F8FAFC'` and `'#0F172A'`) instead of referencing theme tokens. If the theme system changes these values, this icon color will become inconsistent.
  - L91: Hard-coded border color `'rgba(255,255,255,0.08)'` for dark mode — should ideally come from a theme constant rather than being duplicated here.
  - L118: Same issue — hard-coded `'\'#F8FAFC\' : \'#0F172A\'` colors instead of using semantic theme tokens like `T.textPrimary`.
  - The screen is entirely empty below the header (L72). While intentional as a stub, there's no visual indicator to the user that content is expected here, which could confuse users navigating to this page.
  - No accessibility labels (`accessibilityLabel`) on the back button `Pressable` — screen readers may not announce its purpose.

- **Recommended Changes & Improvements:**
  - Replace hard-coded colors with theme tokens (e.g., `T.textPrimary`, `T.border`) to maintain consistency with the design system.
  - Add `accessibilityLabel={t('Back')}` and `accessibilityRole="button"` to the back button `Pressable` for screen reader support.
  - Add a placeholder message in the content area (e.g., "Content coming soon") so users aren't confused by an empty page.
  - Consider adding `testID` prop for automated testing.

---

## `src/features/chart/chartObjectsLaunchScope.ts` (Lines 1–68 of 68)

- **Purpose:** This file implements a lightweight shared store (singleton pattern) that tracks which chart pane the "Objects" page should display drawings for. It enables pre-building the Objects page content before the user taps, by broadcasting pane-scope changes to subscribed components.

- **Why We Use It:** When the chart is split into multiple windows/panes ("Chart Windows" feature), each pane has its own set of drawings (lines, shapes, etc.). The Objects page needs to know which pane is active to show the correct drawings. This store decouples the chart screen (which sets the scope) from the Objects page (which subscribes to scope changes), enabling pre-rendering without tight coupling.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L16:** File header comment. Explains the store's purpose: tracks which pane the Objects page opens for, supports pre-building in `ChartActionLaunchShell`, and lists the exported functions.
  - **L18–L26:** Type `ChartObjectsLaunchScope`: a `Readonly` type with a single field `chartWindowPaneId` (string or null). Null when the chart hasn't been on screen yet; otherwise contains the pane identifier.
  - **L28–L31:** Module-level mutable state: `scope` initialized to `null` (set once chart is on screen), and `listeners` as a `Set` of callback functions (subscriber management).
  - **L33–L45:** `prepareChartObjectsLaunch(chartWindowPaneId)`: sets the scope and notifies listeners.
    - L38–L40: Guards against unnecessary notifications: if the pane ID hasn't changed, returns early.
    - L43: Stores the new scope wrapped in `Object.freeze()` for immutability.
    - L44: Calls every listener synchronously via `forEach`.
  - **L47–L48:** `getChartObjectsLaunchScope()`: returns the current scope (or null). Simple getter for polling-based access.
  - **L50–L58:** `subscribeChartObjectsLaunchScope(listener)`: adds a listener to the Set and returns an unsubscribe function. The returned closure deletes the listener from the Set, enabling cleanup in component unmount.
  - **L60–L67:** `__resetChartObjectsLaunchScopeForTests()`: test utility that clears the scope and all listeners. Double-underscore prefix signals internal/test-only usage.
  - **L68:** Blank line / end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side state management module with no network interaction.

- **Strengths:**
  - L38–L40: Early return on unchanged pane prevents redundant re-renders in subscribers.
  - L43: `Object.freeze()` enforces immutability of the scope object, preventing accidental mutation by consumers.
  - L53–L58: The returned unsubscribe function follows the standard React subscription pattern (add in effect, remove in cleanup), making integration with React lifecycle straightforward.
  - L64–L67: Dedicated test reset function with clear naming convention (`__reset...ForTests`) prevents test pollution between test cases.
  - The module-level singleton pattern is appropriate here since there is exactly one "active chart scope" at any time.

- **Issues, Bugs & Risks:**
  - L30–L31: Module-level mutable state (`scope`, `listeners`) is shared across all consumers. If multiple chart instances exist (e.g., during navigation transitions), they could interfere with each other. The `contextKey` scoping pattern used in other modules is not applied here.
  - L44: `listeners.forEach((listener) => listener())` — if a listener throws an exception, subsequent listeners will not be called. There is no error boundary around individual listener invocations.
  - L31: Using a `Set` for listeners is good for deduplication, but there's no protection against a listener being added and removed during iteration (though `Set.forEach` handles this safely in modern JS engines).
  - L30: No TypeScript strict-null discipline issue, but the module relies on mutable module-level variables which could be problematic for server-side rendering (SSR) if this code path is ever executed in a Node.js environment where module state persists across requests.
  - The store has no mechanism for cleanup of stale subscriptions if a component forgets to call the unsubscribe function — this relies entirely on React's cleanup lifecycle.

- **Recommended Changes & Improvements:**
  - Wrap individual listener calls in try-catch blocks on L44 to prevent one misbehaving subscriber from breaking others: `listeners.forEach((listener) => { try { listener(); } catch (e) { console.error('ChartObjectsLaunch listener error', e); } })`.
  - Add a comment documenting whether this module is safe for SSR or should be dynamically imported only on the client.
  - Consider adding a `WeakRef`-based listener pattern if memory management of subscribers becomes a concern in long-running sessions.
  - Add JSDoc `@internal` or `@module` annotation to clarify the singleton lifecycle and expected usage pattern (set on chart mount, subscribe in Objects page, reset on test teardown).


---
<!-- chunk:m18-c011 in=4280 out=3790 verified=true -->

## `src/features/chart/ChartOpenOrderModeScreen.tsx` (Lines 1–253 of 253)

- **Purpose:** This file implements the "Open Order Mode" settings page within the Chart feature. It allows users to select among three trading order-entry modes: Regular, Risk calculator, or One-click. The screen persists the selection in user preferences, supports both standalone routing and hosted-in-layer usage, and provides themed UI for both light and dark modes. It is opened from Chart Preferences and serves as a sub-settings screen for trading behavior configuration.

- **Why We Use It:** In the RTX5 mobile trading terminal, users need to configure how order entry behaves — whether standard order placement, a risk calculator overlay, or a rapid one-click flow is used. This screen isolates that configuration into a dedicated page so it can be accessed from Chart Preferences without cluttering the chart canvas itself. The dual-mode design (route vs. hosted layer) allows it to be reused as a modal/presented layer above the app shell, avoiding redundant navigation stack duplication.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L16:** File header block comment. Describes the file's role: an "Open order mode" settings page with three choices (Regular, Risk calculator, One-click), accessed from Chart Preferences. Documents the two operational modes — normal route (back goes to Chart Preferences) and hosted inside `ChartConfigDestinationHost` (back calls host's close function). Names the main pieces: `ChartOpenOrderModeScreen` component and styles.

  - **L19:** Imports `FastPressable` aliased as `Pressable` from `../../ui/components/FastPressable`. This is a touch-responsive button component that reacts immediately to `pressIn` rather than waiting for the full `pressOut` cycle, giving faster perceived touch feedback for all interactive rows.

  - **L21–L26:** JSDoc block describing the component: toggles preferred order entry mode (Regular, Risk Calculator, One-Click) directly from the chart.

  - **L28–L41:** Import statements: `Ionicons` for vector icons (back arrow, checkmark), `useRouter` from expo-router for navigation, `React`/`useMemo`, `ScrollView`/`StyleSheet`/`Text`/`View`/`Platform` from react-native, `useSafeAreaInsets` for device status bar spacing, `useUserPreferences` for persisting and reading the order mode choice, `useTranslation` for i18n, `ThemeColors` type and `useTheme` hook for dynamic theming, `useIsDarkTheme` for dark/light detection, `safeRouterBack` utility for safe back navigation, and typography constants `FONT_SIZE`/`FONT_WEIGHT`.

  - **L43–L51:** Type definition `ChartOpenOrderModeScreenProps`. A `Readonly` object type with three optional properties: `hosted` (boolean, default false) enables hosted-layer mode; `hostedActive` (boolean, default false) signals whether the hosted layer is currently on-screen; `onHostedBack` (callback) closes the hosted layer.

  - **L53–L60:** Function signature of `ChartOpenOrderModeScreen`. Destructures props with defaults: `hosted = false`, `hostedActive = false`, and `onHostedBack` (no default). The component is exported for use by parent navigation or host containers.

  - **L62–L63:** `useRouter()` provides the expo-router navigation instance. `useTranslation()` returns `{ t }`, the translation function for localizable strings.

  - **L65–L69:** Theme activation logic. `themeActive` is `true` when the screen is NOT hosted OR when it IS hosted and `hostedActive`. This deferred theme activation prevents hidden hosted pages from re-rendering on theme changes until they become visible. `useTheme({ active: themeActive })` returns `T`, the themed color palette. `useIsDarkTheme({ active: themeActive })` returns `isDark`, a boolean for dark/light mode detection.

  - **L72:** `useSafeAreaInsets()` retrieves `insets` — device status bar and notch dimensions for safe layout positioning.

  - **L74–L76:** `useMemo` caches the result of `makeStyles(T, isDark)` with dependencies `[T, isDark]`. This ensures styles are only recalculated when the theme or dark-mode state changes, avoiding unnecessary StyleSheet.create calls on every render.

  - **L79–L80:** `useUserPreferences` (a Zustand store selector) extracts `s.openOrderMode` — the currently saved order mode preference string. `setOpenOrderMode` is the setter function to persist a new mode selection.

  - **L83–L85:** `handleSelect` function accepting a `mode` parameter typed as `'Regular' | 'Risk calculator' | 'One-click'`. Calls `setOpenOrderMode(mode)` to save the selection in user preferences. The comment notes the check mark moves immediately (synchronous store update).

  - **L88–L95:** `handleBack` function. If in hosted mode (`hosted && onHostedBack`), it calls `onHostedBack()` to close the layer and returns early. Otherwise, calls `safeRouterBack(router, '/chart/settings')` — the safe back utility navigates to `/chart/settings`, falling back gracefully if the navigation history doesn't exist.

  - **L98:** `screenBg` is set to `T.bgRoot` — the theme's root background color for the page.

  - **L100–L101:** Root `<View>` with combined style `styles.screen` and inline `backgroundColor: screenBg`. The screen fills available flex space.

  - **L103:** Status bar spacer `<View>` with height equal to `insets.top` and background matching `screenBg`, pushing content below the device status bar.

  - **L106–L114:** Header `<View>` with flex-row layout. Conditionally applies iOS-specific left/right padding (`12 + insets.left` / `12 + insets.right`) to account for iPhone notch/safe areas. Uses `styles.header` base plus `screenBg` background override.

  - **L117–L126:** Back button `<Pressable>`. Uses `onPress={handleBack}`. The `activateOnPressIn`, `activateOnTouchStart`, and `unstable_pressDelay={0}` props make the button react instantly on first touch (no delay). `hitSlop={16}` expands the touch target beyond the visual bounds for easier tapping. Renders an `Ionicons` "arrow-back" icon sized 22 in `T.text` color.

  - **L129–L132:** Centered title `<Text>` displaying `t('Open order mode')` with `numberOfLines={1}` to prevent wrapping. Followed by an empty `<View>` styled as `styles.headerBtn` to balance the back button's width, keeping the title visually centered.

  - **L136–L148:** `<ScrollView>` with `keyboardShouldPersistTaps="always"` (taps work even when keyboard is open), `canCancelContentTouches={Platform.OS === 'ios'}` for iOS touch responsiveness. `contentContainerStyle` includes base `styles.scrollContent` plus iOS-specific safe area padding (`insets.left`, `insets.right`, `Math.max(40, insets.bottom + 24)` for bottom safe area).

  - **L149–L177:** Card `<View>` containing three `<Pressable>` rows for the order mode options:
    - **L151–L156:** "Regular" row — `onPress` calls `handleSelect('Regular')`. Displays `t('Regular')` label. Conditionally renders a checkmark icon (`T.accent` color, size 24) when `openOrderMode === 'Regular'`.
    - **L159:** Separator line between rows.
    - **L162–L167:** "Risk calculator" row — same pattern, `handleSelect('Risk calculator')`, conditional checkmark.
    - **L168:** Separator line.
    - **L171–L176:** "One-click" row — `handleSelect('One-click')`, conditional checkmark.
    Each row uses `styles.row` for flex-row layout with `space-between` justification, label on left, checkmark on right.

  - **L184–L252:** `makeStyles` function — a private helper that constructs `StyleSheet.create` styles. Parameters: `T: ThemeColors` and `isDark: boolean`.
    - **L185–L187:** Theme-dependent colors: `cardBg` is `T.glass2` in dark mode or `#FFFFFF` in light mode. `cardBorder` is `T.border` (dark) or `#E2E8F0` (light). `divider` is `T.borderSubtle` (dark) or `#E2E8F0` (light).
    - **L191–L193:** `screen` style: `flex: 1` — fills available space.
    - **L196–L203:** `header` style: row direction, centered items, 48px height, 12px horizontal padding, hairline bottom border with `divider` color.
    - **L205:** `headerBtn` style: fixed 40×48 box for button alignment.
    - **L206:** `headerTitle` style: flex 1, `FONT_SIZE.titleSm`, medium weight, centered text, 0.2 letter spacing.
    - **L209–L211:** `scrollView` style: `flex: 1`.
    - **L213–L216:** `scrollContent` style: 40px bottom padding, 16px top padding.
    - **L219–L226:** `card` style: themed background, 12px border radius, 16px horizontal margin, `overflow: hidden` (clips content to rounded corners), 1px border.
    - **L229–L236:** `row` style: flex row, center alignment, space-between, 14px vertical padding, 16px horizontal padding, 52px minimum height.
    - **L239–L243:** `rowLabel` style: `FONT_SIZE.xl`, medium weight, `T.text` color.
    - **L246–L250:** `separator` style: 1px height, `divider` background color, 16px left margin (inset from card edge).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All state is managed locally via `useUserPreferences` (client-side Zustand store). No network calls, WebSocket events, or backend endpoints are referenced.

- **Strengths:**
  - **L19:** Using `FastPressable` with aliased import provides a reusable, performance-optimized touch component consistently across the app.
  - **L67–L69:** Deferred theme activation (`!hosted || hostedActive`) prevents unnecessary re-renders of hidden hosted layers during theme switches — a smart performance optimization.
  - **L76:** `useMemo` for styles avoids recalculating StyleSheet on every render, only recomputing when theme or dark-mode changes.
  - **L88–L95:** Clean dual-mode back navigation (hosted vs. route) with a safe fallback to `/chart/settings`.
  - **L103:** Proper safe-area inset handling for the status bar spacer prevents content overlap on notched devices.
  - **L110–L113:** Platform-conditional iOS padding for notch/safe area ensures correct layout on iOS without affecting Android.
  - **L121–L122:** `hitSlop={16}` on the back button expands the touch target beyond visual boundaries for better accessibility.
  - **L130, L152, L163, L172:** All user-visible strings use `t()` for internationalization support.
  - **L149–L177:** Three-option card pattern with conditional checkmarks is clean, data-driven, and easily extensible.
  - **L185–L187:** Theme-aware card backgrounds adapt between light (`#FFFFFF`) and dark (`T.glass2`) modes consistently.

- **Issues, Bugs & Risks:**
  - **L79–L80:** Two separate `useUserPreferences` selector calls (`s.openOrderMode` and `s.setOpenOrderMode`) could cause the component to re-render unnecessarily if the store structure changes. Consider combining selectors or using a single selector that returns both.
  - **L83:** The `mode` parameter type `'Regular' | 'Risk calculator' | 'One-click'` is hardcoded as a union literal. If new modes are added, this type must be updated in sync. Consider extracting this as a named type (e.g., `type OrderMode = 'Regular' | 'Risk calculator' | 'One-click'`) for reuse and consistency.
  - **L94:** `safeRouterBack(router, '/chart/settings')` assumes `/chart/settings` is always a valid fallback route. If the navigation stack is manipulated or this route is renamed, the fallback could fail silently.
  - **L138:** `canCancelContentTouches={Platform.OS === 'ios'}` is iOS-only. On Android, `ScrollView` touch behavior defaults to `false` (cancelable), which may cause unexpected behavior if a keyboard input interferes with scrolling on Android devices.
  - **L132:** The empty spacer `<View style={styles.headerBtn} />` to balance the title assumes the back button is always 40px wide. If the back button width changes, the title centering will break.
  - **L151, L162, L171:** Inline arrow functions `() => handleSelect('Regular')` create new function references on every render. While unlikely to cause performance issues in this small component, extracting them or using `useCallback` would be more performant in complex scenarios.
  - **L205:** `headerBtn` uses fixed `width: 40`. On very small screens or with larger accessibility font scaling, this may clip content or cause layout issues.
  - **L214:** `paddingBottom: 40` in `scrollContent` may be insufficient on devices with large bottom safe areas (e.g., iPhone SE with gesture navigation). The iOS-specific override at L145 (`Math.max(40, insets.bottom + 24)`) mitigates this for iOS but Android devices with gesture navigation may still be cramped.
  - **L246–L250:** Separator lines between rows have `marginLeft: 16` but no `marginRight`, making them asymmetric. This is intentional design but worth noting for consistency review.
  - **General:** No accessibility labels (`accessibilityRole`, `accessibilityLabel`, `accessibilityState`) are provided on the `Pressable` rows or checkmarks. Screen readers may not announce the current selection state or role of each row as a selectable option.
  - **General (L149–L177):** The three options are hardcoded. Adding a fourth mode would require duplicating the entire row block. A data-driven approach (mapping over an array of mode descriptors) would be more maintainable.

- **Recommended Changes & Improvements:**
  1. **Extract mode type:** Define `export type OrderMode = 'Regular' | 'Risk calculator' | 'One-click'` at module scope and import it in `handleSelect` to avoid duplication and ensure type consistency across the codebase.
  2. **Data-driven rows:** Replace the three hardcoded `Pressable` blocks with a `.map()` over an array of `{label, mode}` objects to reduce repetition and make future mode additions trivial.
  3. **Accessibility:** Add `accessibilityRole="button"`, `accessibilityLabel={t('Select mode') + label}`, and `accessibilityState={{ selected: openOrderMode === mode }}` to each row for screen reader support.
  4. **Combine store selectors:** Use a single `useUserPreferences` call returning both the mode value and setter, e.g., `const { openOrderMode, setOpenOrderMode } = useUserPreferences((s) => ({ openOrderMode: s.openOrderMode, setOpenOrderMode: s.setOpenOrderMode }))`, to reduce hook calls.
  5. **Android bottom padding:** Apply a minimum bottom padding formula (e.g., `Math.max(40, insets.bottom + 24)`) for Android as well, not just iOS, to handle gesture-navigation devices.
  6. **Spacer robustness:** Consider using `styles.headerBtn`'s width as a named constant or derive the spacer width from the back button's actual measured size to prevent centering misalignment if the button changes.


---
<!-- chunk:m18-c012 in=10261 out=3899 verified=true -->

## `src/features/chart/chartOverlays/buildPayload.ts` (Lines 1–650 of 724)

- **Purpose:** This file is the primary builder for chart overlay elements in the RTX5 mobile trading application. It composes price lines (open trade positions, SL/TP levels, pending orders), candle markers (pattern arrows, trade history entry/exit arrows), and live P/L label patches into a unified `ChartOverlayPayload` that a WebView chart engine renders over candlestick data. It provides three exported functions: `buildChartOverlayMarkers` for candle-anchored markers, `buildChartOpenPositionLabelPatches` for per-tick label updates without full payload rebuild, and `buildChartOverlayPayload` for the complete overlay composition.

- **Why We Use It:** This module sits between the raw trading data (positions, orders, deals, quotes) and the chart WebView's rendering protocol. It encapsulates all overlay-drawing logic—symbol filtering, side visibility preferences, SL/TP level computation, live P/L color assignment, and position control metadata—so the chart screen receives a clean, deduplicated, sorted payload. The separation of marker building and label patching enables performance optimization: the native chart host can memoize markers from candle data while updating P/L labels on every tick without rebuilding the entire payload.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L27:** File header comment block. Explains the file's role: building chart overlays from trades, orders, history, and settings. Defines trading vocabulary for non-domain developers (position = open trade, SL/TP = stop loss/take profit, P/L = profit/loss, lots = volume, MT5 = MetaTrader 5). Describes what gets drawn: dashed lines per open trade at open price with "BUY 0.10" labels and live P/L, SL/TP lines (potentially draggable), pending order lines, entry/exit arrows from completed trades, and candle pattern arrows. Lists main code sections: input types, marker builder, label patches for fast updates, and full payload builder.

  - **L29–L41:** JSDoc for the top-level overlay-payload builder. Explains that it composes per-feature builders into a single deduplicated, sorted `ChartOverlayPayload`. Documents the side-gating model: "Show buy trade" / "Show sell trade" preferences control position visibility; "SL/TP levels" preference controls protective lines; trade history is an independent toggle; pattern markers remain independent.

  - **L42–L68:** Import statements. Type imports from API layer: `PriceAlert` (alerts), `Deal` (deals), `LoginOrder` (orders), `ClosedPosition` (positions). Domain models: `PositionItem`, `QuoteItem`. State: `ChartColorsConfig`. Utility functions: `formatLivePositionPnl`, `resolveLivePositionPnl` for P/L calculations; `formatPositionLots`, `positionProfitDisplay`, `positionControlKey`, `ChartPositionScope` for position controls; `ChartShowOnChartSettings` for display preferences; marker collection helpers (`addUniqueMarker`, `addUniquePriceLine`, `buildPatternMarkers`, `sanitizeCandles`); `buildChartTradeHistoryOverlay` for history; `formatTpSlOverlayLabel`, `formatTpSlOverlayValueLabel` for SL/TP formatting; `buildChartPositionStopDragKey` for drag keys; `buildPendingOrderLines` for pending orders; `resolveLiveChartPnlColor`, `resolveOpenPositionTradeColors` for color resolution; `normalizeChartOverlaySymbol` for symbol normalization.

  - **L70–L80:** Type and constant imports: `CHART_LINE_STYLE` (line style enum), `EMPTY_CHART_OVERLAY_PAYLOAD`, `EMPTY_OVERLAY_MARKERS` (shared empty values), `ChartOverlayCandle`, `ChartOverlayLiveAccount`, `ChartOverlayMarker`, `ChartOverlayPayload`, `ChartOverlayPriceLine` (types).

  - **L82–L127:** Type definition `BuildChartOverlayPayloadInput`. Aggregates all inputs: `chartSymbol` (string), `candles` (candle array), `positions` (open positions), optional `orders`, `closedPositions`, `deals`, `alerts`, `colors` (ChartColorsConfig), `sellColor` (string). Live market data: optional `liveBid`, `liveAsk`, `liveQuote` (Partial<QuoteItem>), `liveAccount`, `accountCurrency`. Login session and control data: optional `positionControlScope`, `positionModifyDisabledReason`, `positionTradingDisabledReason`. Display settings: optional `fontScale`, `priceDigits`, `volumeStep`, `showOnChart` (ChartShowOnChartSettings), `showTradeHistory`, `chartTimeframe`, `activeTool`. Control flag: optional `allowPositionStopDragging` with JSDoc explaining it must be opt-in after broker capability check.

  - **L129–L131:** Helper function `hasEnabledTradeSides` returns true when either buy or sell trade visibility is enabled in settings.

  - **L133–L137:** Helper function `isTradeSideEnabled` checks if a specific trade side ('buy' or 'sell') is enabled, using the appropriate setting from `showOnChart`.

  - **L139–L149:** Type `BuildChartOverlayMarkersInput` defines the input for the marker-only builder. Uses `Pick` to select relevant fields from the full input type, plus optional fields: `positions`, `chartTimeframe`, `showTradeHistory`, `buyColor`, `sellColor`.

  - **L151–L159:** JSDoc for `buildChartOverlayMarkers` explains it builds candle-anchored markers independently from quote-driven price lines. Documents the performance benefit: native Chart host memoizes this result from candle-time/history inputs, avoiding repeated scans of closed history or symbol normalization on bid/ask ticks.

  - **L160–L221:** Exported function `buildChartOverlayMarkers`. Takes destructured input with defaults: `positions = []`, `closedPositions = []`, `deals = []`, `chartTimeframe = 'M1'`, `showTradeHistory = true`, `buyColor = '#2962FF'`, `sellColor = '#F23645'`. L173: Checks if pattern markers are needed (`activeTool === 'patterns'`). L177–L178: Determines if closed trade markers are needed (trade history enabled AND has positions/closedPositions/deals). L181–L183: Returns `EMPTY_OVERLAY_MARKERS` if no markers needed. L186–L189: Sanitizes candles and returns empty markers if no usable candles. L192: Creates a `Map` for deduplication. L193–L195: If patterns needed, calls `buildPatternMarkers` and adds each marker via `addUniqueMarker`. L198–L213: If closed trade markers needed, calls `buildChartTradeHistoryOverlay` with chart symbol, timeframe, sanitized candles, positions, deals, closedPositions, colors, and adds each returned marker. L216–L218: Returns empty markers if map is empty. L220: Returns sorted markers by time using `Array.from().sort()`.

  - **L223–L235:** Comment block explaining `applyRightAxisLabelVisibility` disables library's built-in axis labels because WebView draws custom outlined price boxes. Documents multiple-position clustering behavior within 100 ppm (parts per million) to handle float-noise drift. Function L233–L235 maps lines and sets `axisLabelVisible: false`.

  - **L237–L245:** Type `ChartOpenPositionLabelPatch` uses `Pick` to select label-related fields from `ChartOverlayPriceLine`: `id`, `title`, `color`, `labelSideColor`, `labelValueText`, `labelValueColor`. JSDoc explains this represents the parts that update on every price tick.

  - **L247–L253:** Type `BuildChartOpenPositionLabelPatchesInput` picks relevant fields from full input plus optional `liveQuote`.

  - **L255–L296:** Helper function `buildOpenPositionLabelPatch` builds a single position label. L264–L267: Returns null if position has no id, invalid volume, or invalid/non-positive parsed price. L272–L273: Computes profit using `positionProfitDisplay` with fallback to `resolveLivePositionPnl`. L274–L275: Formats currency (default 'USD') and live P/L text. L279–L286: Resolves trade colors using `resolveOpenPositionTradeColors`, determines side color (sell uses lossColor) and P/L color (negative uses lossColor). L288–L295: Returns patch object with id prefixed "open-", title combining side/lots/label, colors, and label fields.

  - **L298–L355:** Exported function `buildChartOpenPositionLabelPatches`. L317–L319: Returns empty array if no trade sides enabled. L323–L331: Resolves live quote from `liveQuote` or constructs one from `liveBid`/`liveAsk` when valid. L333: Normalizes chart symbol. L336–L354: Uses `flatMap` to build one patch per visible position on this symbol, filtering by symbol match and side enabled, calling `buildOpenPositionLabelPatch` and including only non-null results.

  - **L357–L406:** Exported function `applyChartOpenPositionLabelPatches` applies label patches to existing payload. L365–L367: Returns unchanged payload if no patches or no price lines. L370: Creates lookup map by patch id. L371: Initializes `changed` flag. L372–L402: Maps over payload's `priceLines`, looking up patches by line id. L376–L388: Returns line unchanged if no patch or if all label fields already match. L392–L401: Sets `changed = true` and returns new line object with updated title, colors, and label values from patch. L405: Returns new payload with updated lines only if any changed, otherwise returns original payload.

  - **L408–L412:** JSDoc for `buildChartOverlayPayload` explains it builds the full overlay payload: open trade lines with SL/TP, pending order lines, trade history markers/segments, and pattern markers. States lines sorted by price, markers by time, returns shared empty payload when nothing to draw.

  - **L413–L437:** Exported function `buildChartOverlayPayload` with full input destructuring and defaults: `orders = []`, `closedPositions = []`, `deals = []`, `showTradeHistory = true`, `chartTimeframe = 'M1'`, `allowPositionStopDragging = false`, `fontScale = 1`.

  - **L438–L447:** Computes visibility flags: `needsPatternMarkers`, `showTradeSides`, `needsTradeHistory`. Returns `EMPTY_CHART_OVERLAY_PAYLOAD` if nothing to show (no trade sides, no patterns, no trade history, no orders).

  - **L449–L460:** Normalizes chart symbol and resolves live quote from `liveQuote` or constructs from `liveBid`/`liveAsk` with validity checks.

  - **L462–L470:** Filters positions by chart symbol match and enabled trade side, storing in `symbolPositions`.

  - **L472–L477:** Creates `priceLines` Map. Calls `buildPendingOrderLines` with filtered orders and adds each line via `addUniquePriceLine`.

  - **L479–L566:** Iterates over `symbolPositions` to build open trade lines. L481–L484: Parses open price, skips if invalid. L487–L495: Builds label patch, skips if null. L499–L508: Resolves colors, builds side label string, computes TP/SL colors with fallbacks. L509–L516: Computes `openLineLiveBid` and `openLineLiveAsk` with fallback chain: resolved quote → live param → undefined. L519–L521: Formats level using `priceDigits` or quote digits. L526–L533: Builds `positionControl` object with session scope, symbol, position id/key, modify/trading disabled reasons, font scale. L534–L538: Computes `allowHoldStopDrag` boolean (requires `allowPositionStopDragging` AND no disabled reasons). L541–L566: Adds open trade price line with id, price, color, dashed style, title, two-part label (side text + P/L value text), colors, placement, position metadata, live bid/ask, drag permission, and position control.

  - **L568–L650 (incomplete):** SL/TP level handling. L569: Checks if SL/TP levels setting enabled. L570–L620: For TP: computes TP value, checks validity, builds color, creates points value label via `formatTpSlOverlayValueLabel`, adds price line with id `tp-${position.id}`, dashed style, formatted title with fallback, two-part label, colors, placement, position control, and conditional drag key if allowed. L622–L650: For SL: similar structure, computes SL value, checks validity, builds color, creates points value label, adds price line with id `sl-${position.id}`. Code is cut off at line 650 mid-expression for the SL title field.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure payload-building module with no network calls.

- **Strengths:**
  - **L160–L221:** Separation of marker building from full payload construction enables memoization and performance optimization on tick updates.
  - **L192, L473:** Use of `Map` for deduplication prevents duplicate price lines/markers.
  - **L264–L267, L484:** Defensive validation of position data (id, volume, price) prevents invalid lines.
  - **L272–L273:** Graceful fallback from primary profit source to secondary resolution function handles newly opened positions without server snapshots.
  - **L323–L331, L452–L460:** Flexible live quote resolution from full quote or individual bid/ask handles varying data availability.
  - **L365–L367, L405:** Returns original payload object when unchanged, enabling reference equality checks for React/Expo rendering optimization.
  - **L526–L533:** Comprehensive position control metadata enables UI to disable dangerous operations (modify, trading) with clear reasons.
  - **L534–L538:** Drag permission requires both caller opt-in AND no disabled reasons, providing defense in depth.

- **Issues, Bugs & Risks:**
  - **L186–L189, L438–L447:** If `candles` array is empty but positions/orders exist, the marker builder returns empty but the full payload builder may still produce lines without markers, creating visual inconsistency (lines without corresponding entry/exit arrows).
  - **L274:** `accountCurrency?.trim() || 'USD'` silently defaults to USD without logging, potentially masking configuration errors in multi-currency accounts.
  - **L520–L521:** `digits` validation `digits! <= 10` is overly permissive; most brokers use 3-5 digits for forex, 8 for crypto. Values >10 may indicate data corruption.
  - **L529–L530:** `Number(position.id) <= 0` check may reject valid positions if id is a negative integer (though negative ticket IDs are unusual, the semantics are unclear).
  - **L650 (truncated):** File is incomplete at line 650, cutting off mid-expression in the SL line title construction. Cannot verify if SL logic mirrors TP logic correctly or if the full payload assembly (sorting, return) is complete.

- **Recommended Changes & Improvements:**
  - **L177–L178, L441–L442:** Add explicit null checks for `positions`, `closedPositions`, `deals` before checking `.length` to handle undefined gracefully.
  - **L274:** Log warning when defaulting currency to 'USD' to aid debugging configuration issues.
  - **L520:** Add stricter digit validation with broker-specific ranges or warning when digits > 8.
  - **L529:** Clarify whether negative position IDs are valid and adjust check to `!Number.isFinite(Number(position.id)) || Number(position.id) === 0` unless negative IDs are explicitly invalid.
  - **L650:** Obtain and analyze the complete file to verify SL line construction, full payload assembly, sorting logic, and return statement match the documented behavior in the JSDoc.
  - Add unit tests covering edge cases: empty candles with orders, zero/negative volumes, invalid prices, missing control scopes, and all combinations of trade side visibility toggles.
  - Document the expected `ChartOverlayPayload` structure explicitly in the JSDoc to help consumers understand the contract.


---
<!-- chunk:m18-c013 in=7205 out=5858 verified=true -->

## `src/features/chart/chartOverlays/buildPayload.ts` (Lines 651–724 of 724)

- **Purpose:** This is the tail end of the main `buildChartOverlayPayload` function that assembles the final overlay payload for a chart. It handles SL line finalization, trade history overlay generation, pattern marker merging, result assembly, and an early-return optimization for empty payloads.

- **Why We Use It:** This is the convergence point where all sub-builders (pending orders, SL/TP lines, patterns, trade history) merge their outputs into a single unified payload consumed by the chart rendering engine. The empty-payload early return avoids unnecessary re-renders by returning a stable reference when there's nothing to draw.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–655:** Closes a conditional expression for the SL label value text. When `slValueLabel` is truthy, it uses a pre-formatted multi-part label string (e.g., "SL +25.00, 250 points") built via `formatTpSlOverlayLabel`. Otherwise it falls back to the simpler `formatLevel(slValue)` which shows just the price level. The ternary is wrapped in parentheses across lines.
  - **L657–658:** Inline comment explains this is a "Two-part label" for the SL line. `labelSideText` is set to the literal string `'SL'` which is the left-side badge shown on the chart.
  - **L659:** `labelValueText` uses `slPointsValueLabel` if available (pre-computed profit/loss + points text), otherwise falls back to `formatLevel(slValue)` for a plain price label.
  - **L660–661:** Both `labelSideColor` and `labelValueColor` are set to the same `slColor` variable — consistent coloring for the entire SL label widget.
  - **L662:** `labelPlacement: 'line'` positions the label relative to the price line rather than floating freely.
  - **L663:** `positionControl` carries drag/edit metadata for the position's stop-loss, enabling user interaction.
  - **L665–668:** Conditional spread: the SL line is made draggable only when `allowPositionStopDragging` is true AND there is no `modifyDisabledReason` AND no `tradingDisabledReason` on the `positionControl`. This mirrors the TP line's draggability logic as noted in the comment. The `dragKey` is constructed via `buildChartPositionStopDragKey` with the position's ID and `'sl'` as the kind.
  - **L669–672:** Closes the inner callback that pushes SL price lines into the `priceLines` map/array, then closes the outer `.forEach` loop over positions.
  - **L674–686:** Comment explains this builds entry/exit arrows for trade history. The `historyOverlay` is conditionally built only when `needsTradeHistory` is true. It calls `buildChartTradeHistoryOverlay` with chart symbol, timeframe, candles, open positions, deals, closed positions, and buy/sell colors. The fallback colors `'#2962FF'` (blue) and `'#F23645'` (red) are sensible defaults. When trade history is disabled, a static empty object `{ markers: [], tradeHistorySegments: [] }` is used.
  - **L688–696:** Comment explains that pattern markers are built with `showTradeHistory: false` because trade history was already handled above — this prevents duplicate markers. Parameters include `chartSymbol`, `candles`, `closedPositions: []` (intentionally empty since history is separate), `showOnChart`, `activeTool`, and the trade history flag.
  - **L698–702:** Pattern and history markers are merged. If `patternMarkers` is empty, only history markers are used (avoids unnecessary spread). Otherwise, both arrays are concatenated and sorted by `time` then by `id` (via `localeCompare`) for stable ordering — critical for deterministic rendering.
  - **L704–711:** The `result` object is assembled with three fields: `priceLines` (sorted by price via `Array.from` + `.sort`, wrapped in `applyRightAxisLabelVisibility`), `markers`, and `tradeHistorySegments` from the history overlay.
  - **L713–719:** Early-return optimization: if all three result arrays are empty, return the shared constant `EMPTY_CHART_OVERLAY_PAYLOAD`. This likely returns a module-level singleton or frozen object to enable referential equality checks in React `useMemo`/`memo` comparisons, preventing unnecessary re-renders.
  - **L722–724:** Normal return of `result` and the closing brace of the function.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side data assembly function.

- **Strengths:**
  - L699–702: Dual-key sort (`time` then `id.localeCompare`) ensures deterministic rendering order, preventing flickering on re-render.
  - L714–719: The empty-payload early return with a shared constant is a well-known React performance pattern to avoid allocation churn.
  - L665–668: The draggability guard checks three separate conditions, correctly handling both permission and state-based disabling.
  - L680: `openPositions: positions` passes live position data into trade history for accurate arrow placement.

- **Issues, Bugs & Risks:**
  - L653: `Number(position.volume)` could silently coerce `NaN` if volume is undefined/malformed, which would propagate into the SL label. No guard exists.
  - L683–684: The fallback colors `'#2962FF'` and `'#F23645'` are hardcoded; if `colors.tradeOpen` is an empty string (falsy), the `||` operator will use the fallback, but if it's `'#000000'` (valid but invisible on dark backgrounds), the color would be incorrect. This is a minor UX risk.
  - L707: `Array.from(priceLines.values())` — if `priceLines` is a `Map`, iteration order depends on insertion order, which is non-deterministic across different JS engines for certain key orderings. The subsequent `.sort()` mitigates this, but only by price — two lines at the same price have undefined relative order.

- **Recommended Changes & Improvements:**
  - Add a secondary sort key (e.g., `id` comparison) at L707 for price lines at identical prices, mirroring the marker sort pattern at L702.
  - Consider validating `position.volume` with `Number.isFinite()` before passing to `formatTpSlOverlayLabel` at L653 to avoid NaN in rendered labels.
  - Document the contract between `EMPTY_CHART_OVERLAY_PAYLOAD` and the consumer — ensure it's truly immutable (frozen) to prevent accidental mutation.

---

## `src/features/chart/chartOverlays/index.ts` (Lines 1–77 of 77)

- **Purpose:** This is the barrel/index file for the `chartOverlays` module. It re-exports all public symbols from the submodule files (`types`, `symbolUtils`, `livePnlColors`, `orderHelpers`, `buildPayload`, `positionStopDragKeys`, `tradeHistory`) so that external consumers can import from a single path (`'./chartOverlays'` or `'./chartOverlays/index'`).

- **Why We Use It:** This follows the barrel-file pattern common in React Native/TypeScript projects. It provides a stable public API boundary, allowing internal file restructuring (as noted in the comment — the 500-line ceiling split) without breaking consumers. Callers include chart components, position management UIs, and drag handlers.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** A block comment explaining the file's role as "the front door" of the chart overlays folder. It enumerates what's available: shared types, symbol name cleaner, P&L colors, SL/TP helpers, the main builder, drag keys, and trade history. This serves as developer documentation.
  - **L18–29:** A JSDoc comment explaining the architectural split: `types.ts` (shared types), `symbolUtils.ts` (broker-symbol normalization), `orderHelpers.ts` (order/status normalization + formatters), `markerCollections.ts` (pattern/signal/HMR markers), `tradeHistory.ts` (entry/exit arrows), `lineBuilders.ts` (pending-order/alert/stop-out lines), and `buildPayload.ts` (top-level orchestrator). The comment references a "500-line ceiling" suggesting a code review or linting policy.
  - **L30–40:** Re-exports from `./types`: `CHART_LINE_STYLE` constant, types for `ChartOverlayPriceLine`, `ChartOverlayMarkerPosition`, `ChartOverlayMarkerShape`, `ChartOverlayMarker`, `ChartOverlayTradeHistorySegment`, `ChartOverlayPayload`, `ChartOverlayCandle`, and the constant `EMPTY_OVERLAY_TRADE_HISTORY_SEGMENTS`. These are the core data contracts.
  - **L42–44:** Re-exports from utility modules: `normalizeChartOverlaySymbol` from `./symbolUtils` for broker-symbol cleaning (e.g., "EURUSDm" → "EURUSD"), and `LIVE_CHART_PNL_COLORS` + `resolveLiveChartPnlColor` from `./livePnlColors` for dynamic profit/loss text coloring.
  - **L46–51:** Re-exports from `./orderHelpers`: `calculatePositionTargetPnl` (target profit calculation), `formatTpSlOverlayLabel` (TP/SL label text formatting), and `formatTpSlOverlayValueLabel` (alternative value-only label format).
  - **L53–60:** Re-exports from `./buildPayload`: `applyChartOpenPositionLabelPatches`, `buildChartOpenPositionLabelPatches` (quick label updates for open trades without full rebuild), `buildChartOverlayMarkers`, `buildChartOverlayPayload` (the main entry point), and the type `ChartOpenPositionLabelPatch`.
  - **L62–68:** Re-exports from `./positionStopDragKeys`: `buildChartPositionStopDragKey` and `parseChartPositionStopDragKey` (construct/destructure drag identifiers), plus types `ChartPositionStopDragTarget` and `ChartPositionStopKind`.
  - **L70–77:** Re-exports from `./tradeHistory`: `buildChartTradeHistoryOverlay` and related types `BuildChartTradeHistoryOverlayInput`, `ChartTradeHistoryOpenPosition`, `ChartTradeHistoryOverlay`. These handle closed-position entry/exit visualization.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure re-export barrel file with no runtime logic.

- **Strengths:**
  - L19–29: Excellent developer documentation explaining the file split rationale and each submodule's responsibility — aids onboarding and maintenance.
  - L30–76: Clean separation of concerns with explicit grouping by functional area (types, utils, helpers, builders, drag keys, trade history).
  - The `export type` annotations (L33–39, L59, L66–67, L73–75) correctly use TypeScript's `type` keyword for type-only exports, enabling tree-shaking and avoiding runtime imports of types.
  - The barrel pattern enables internal refactoring (e.g., splitting files under the 500-line ceiling) without consumer breakage.

- **Issues, Bugs & Risks:**
  - The barrel file does not re-export `buildPriceAlertLines`, `buildPendingOrderLines`, or `buildPotentialStopOutLine` from `lineBuilders.ts`, despite `lineBuilders.ts` being listed in the JSDoc at L27. If consumers need these, they must import directly from `./lineBuilders`, breaking the encapsulation intent. This may be intentional (these are internal-only) or an oversight.
  - Similarly, `markerCollections.ts` is mentioned in the JSDoc (L25) but its exports (e.g., `buildChartOverlayMarkers` is re-exported from `buildPayload` at L57, not from `markerCollections` directly) are not transparently sourced — a consumer reading the barrel might not realize `buildChartOverlayMarkers` lives in `buildPayload` rather than `markerCollections`.

- **Recommended Changes & Improvements:**
  - If `lineBuilders.ts` exports (`buildPendingOrderLines`, `buildPriceAlertLines`, `buildPotentialStopOutLine`) are needed by consumers, add explicit re-exports. If they're internal-only, add a comment noting this.
  - Consider adding a brief comment at L57 noting that `buildChartOverlayMarkers` is re-exported from `buildPayload` (which internally delegates to `markerCollections`) to clarify the indirection.
  - The file is 77 lines — well within the 500-line ceiling mentioned in the JSDoc, which is good.

---

## `src/features/chart/chartOverlays/lineBuilders.ts` (Lines 1–287 of 287)

- **Purpose:** This file provides three specialized builder functions for chart price lines: (1) `buildPendingOrderLines` for pending orders with their TP/SL levels, (2) `buildPriceAlertLines` for user-configured price alerts, and (3) `buildPotentialStopOutLine` for an estimated stop-out warning line. These are consumed by `buildPayload.ts` to populate the chart's price-line overlay layer.

- **Why We Use It:** Extracting line-building logic into a dedicated module keeps `buildPayload.ts` focused on orchestration and merging. Each function has a distinct responsibility: pending orders show what's waiting to execute, alerts show user-defined triggers, and the stop-out line warns of margin exhaustion risk. This separation follows single-responsibility principles.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** Block comment explaining the file's purpose, listing the three exported builders, and defining trading terminology (stop-limit, margin, equity, stop-out) for developers unfamiliar with financial trading concepts. Notes that `buildPayload` consumes the pending order lines.
  - **L19–39:** Import block. Imports `resolveLiveChartPnlColor` from `./livePnlColors`, types from API and domain modules (`PriceAlert`, `LoginOrder`, `PositionItem`, `ChartColorsConfig`), helpers from `./orderHelpers` and `../chartPositionControls`, `inferContractSize`/`normalizeChartOverlaySymbol` from `./symbolUtils`, and constants/types from `./types` including `CHART_LINE_STYLE` and `STOP_OUT_MARGIN_LEVEL_FRACTION`.
  - **L41–46:** JSDoc for `buildPendingOrderLines`: explains it creates up to four lines per pending order (entry, stop-limit, TP, SL), uses sell/buy colors, and optionally attaches a `pendingOrderControl` scope.
  - **L47–52:** Function signature: takes `orders` (array of `LoginOrder`), `colors` (user preferences), `sellColor` (string), and optional `scope` (for position controls). Returns `ChartOverlayPriceLine[]`.
  - **L53:** Uses `Array.reduce` to accumulate price lines, starting with an empty array.
  - **L55:** Guards with `isActivePendingOrder(order)` — skips market orders and already-filled/cancelled/expired orders.
  - **L57–62:** Extracts prices: `entryPrice` from `order.price_open`, `slValue` from `order.price_sl`, `tpValue` from `order.price_tp`, and `stopLimitValue` with fallback chain `order.stopLimitPrice ?? order.stop_limit_price ?? order.price_stop_limit` to handle inconsistent server field naming.
  - **L64–70:** Determines `pendingType` via `normalizeOrderType(order.type).toUpperCase()`. Checks if it's a sell order via `order.side === 'sell'` or regex `/\bSELL\b/` on the type. Detects stop-limit orders via `.includes('STOP LIMIT')`. Sets `entryColor` based on sell/buy.
  - **L72–76:** Constructs `typeLabel` for the order's badge text. If the type string already contains "BUY" or "SELL", uses it directly; otherwise prepends the side.
  - **L78–101:** Builds the entry price line if `entryPrice` is finite and positive. Creates an object with: unique `id` (`order-entry-${ticket}`), `price`, `color`, `lineWidth: 1`, `CHART_LINE_STYLE.Dotted`, hidden axis label, full `title` from `buildPendingOrderLabel`, split `labelSideText`/`labelValueText` (type + lots), and conditionally adds `pendingOrderControl` if `scope` is provided.
  - **L104–126:** Stop-limit sub-line: only for `isStopLimitOrder` with a finite, positive `stopLimitValue`. Creates a second dotted line at the limit execution price with its own label and optional control. Comment clarifies that single-price pending orders never emit this line.
  - **L128–151:** TP line: conditional on `tpValue` being finite and positive. Uses `colors.tradeTpSl` or resolved live P&L color. Solid line style. Label via `formatTpSlOverlayLabel('tp', ...)` with order symbol, side, entry price, TP price, and volume.
  - **L153–174:** SL line: conditional on `slValue` being finite and positive. Uses `colors.tradeStopOut` or red fallback. Solid line style. Label via `formatTpSlOverlayLabel('sl', ...)`.
  - **L176–177:** Returns the accumulated array from the reduce.
  - **L180–183:** JSDoc for `buildPriceAlertLines`: dotted lines for unfired alerts, color-coded by condition type.
  - **L184–187:** Function signature: takes `alerts` array and `chartSymbol` string.
  - **L188:** Normalizes the chart symbol for comparison.
  - **L190–193:** Filters alerts: keeps only non-triggered alerts whose normalized symbol matches the chart symbol.
  - **L194–214:** Maps each alert to a price line object with: `id` (`alert-${id}`), `price`, condition-based color (green `#10B981` for "above", blue `#60A5FA` for "cross", orange `#F59E0B` for "below"), `CHART_LINE_STYLE.SparseDotted`, and a title like "ALERT ABOVE"/"ALERT CROSS"/"ALERT BELOW".
  - **L217–224:** JSDoc for `buildPotentialStopOutLine`: explains the stop-out estimation formula (equity minus stop-out level, divided by total exposure, projected in the losing direction).
  - **L225–230:** Function signature: takes `positions`, `candles`, `liveAccount` (nullable), and `colors`. Returns a single `ChartOverlayPriceLine | null`.
  - **L232:** Early return `null` if no positions or no live account data.
  - **L234–235:** Extracts `equity` and `margin` as numbers with `?? 0` fallback.
  - **L238–240:** Guards against non-finite or non-positive equity/margin — returns `null`.
  - **L243–245:** Calculates `stopOutEquity` as `margin * STOP_OUT_MARGIN_LEVEL_FRACTION` (likely 0.5 or 0.2 based on broker rules). Computes `lossBudget = equity - stopOutEquity`. Returns `null` if the budget is non-positive (already at or past stop-out).
  - **L248–252:** Computes `totalExposure`: sums signed volumes (buy=+volume, sell=-volume) multiplied by contract size for each position. This is the net directional exposure.
  - **L255:** Guards against zero exposure (buys and sells perfectly hedged) — returns `null`.
  - **L259–264:** Determines `currentPrice`: prefers the last candle's close price; falls back to a volume-weighted average of position current prices.
  - **L267:** Guards against non-finite or non-positive current price.
  - **L270–271:** Computes `priceDelta = lossBudget / |totalExposure|` and `stopOutPrice = currentPrice - sign(totalExposure) * priceDelta`. For net-long exposure, the stop-out is below current price; for net-short, it's above.
  - **L274:** Guards against a stop-out price that's non-finite or ≤ 0.
  - **L277–285:** Returns the stop-out line object: fixed `id: 'potential-stop-out'`, computed `price`, red color (`#DC2626` fallback), `LargeDashed` style, and title `'STOP OUT'`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - Indirectly depends on `LoginOrder` type fields: `ticket`, `price_open`, `price_sl`, `price_tp`, `stopLimitPrice`/`stop_limit_price`/`price_stop_limit`, `type`, `side`, `symbol`, `volume`.
  - Depends on `PriceAlert` type fields: `id`, `symbol`, `price`, `triggered`, `condition`.
  - Depends on `PositionItem` type fields: `symbol`, `side`, `volume`, `currentPrice`.
  - Depends on `ChartOverlayLiveAccount` type fields: `equity`, `margin`.
  - No direct HTTP calls, WebSocket events, or endpoint URLs in this slice — these are consumed by the caller.

- **Strengths:**
  - L62: The fallback chain for `stopLimitValue` (`stopLimitPrice ?? stop_limit_price ?? price_stop_limit`) is defensive against inconsistent server API naming.
  - L238, L245, L255, L267, L274: Multiple guard clauses prevent invalid computations and return `null` early rather than producing nonsensical lines.
  - L250–251: Correct handling of net exposure by using signed volumes — a buy of 1 lot and a sell of 1 lot cancel to zero exposure, correctly suppressing the stop-out line.
  - L280–282: The stop-out line uses `LargeDashed` style and red color, making it visually distinct from TP/SL lines and alert lines.
  - The `buildPendingOrderLines` function at L53 uses `reduce` for accumulation, which is a clean pattern for building arrays of heterogeneous sub-elements.

- **Issues, Bugs & Risks:**
  - L62: The fallback chain `order.stopLimitPrice ?? order.stop_limit_price ?? order.price_stop_limit` relies on `??` (nullish coalescing), meaning if `stopLimitPrice` is `0` (a valid number), it won't fall through to the next option. If the server sends `stopLimitPrice: 0` as a placeholder, the actual limit price in `stop_limit_price` would be ignored. This could cause a missing stop-limit line.
  - L135: `resolveLiveChartPnlColor(1, colors.background, '#4597FF')` is called for TP lines, but `1` is a magic number presumably meaning "profit direction." This lacks a named constant, reducing readability.
  - L260–262: The `weightedPositionPrice` calculation uses `Math.abs(position.volume)` for both numerator and denominator. If all positions have zero volume, the denominator would be `Math.max(1, 0) = 1`, avoiding division by zero, but the numerator would be `0`, yielding a `weightedPositionPrice` of `0` which would then fail the `currentPrice <= 0` guard at L267. This is correct behavior but the two-pass reduction over positions is slightly inefficient.
  - L199–203: The alert colors are hardcoded (`#10B981`, `#60A5FA`, `#F59E0B`) rather than using a configurable palette, which could conflict with theme/dark-mode requirements if not handled upstream.
  - L248–252: The `totalExposure` calculation assumes that buys and sells of the same symbol perfectly offset. In reality, brokers may use different contract sizes or margin treatments for hedged positions. This is a simplification that may produce inaccurate stop-out estimates for complex portfolios.
  - L271: `Math.sign(totalExposure)` returns `-1` for negative exposure. For a net-short position, `stopOutPrice = currentPrice - (-1) * priceDelta = currentPrice + priceDelta`, meaning the stop-out is above current price. This is correct for shorts, but the JSDoc at L218–224 doesn't explicitly explain the sign convention, which could confuse developers.

- **Recommended Changes & Improvements:**
  - L62: Consider using a more robust fallback strategy, e.g., checking each candidate with `Number.isFinite()` rather than relying solely on `??`, to handle `0` values from the server.
  - L135: Replace magic number `1` with a named constant (e.g., `PROFIT_DIRECTION`) or use `resolveLiveChartPnlColor` with a descriptive parameter.
  - L260–262: Consider combining the two `.reduce()` calls into a single pass for performance, especially if position counts are large.
  - Add unit tests covering edge cases: all positions hedged to zero, missing `liveAccount`, `equity < margin * STOP_OUT_MARGIN_LEVEL_FRACTION`, and `totalExposure` near zero.
  - L199–203: Document that alert colors are intentionally hardcoded and not themed, or expose them as configurable parameters if dark-mode support is needed.


---
<!-- chunk:m18-c014 in=6580 out=1821 verified=true -->

## `src/features/chart/chartOverlays/livePnlColors.ts` (Lines 1–357 of 357)

- **Purpose:** This file provides utility functions for resolving display colors for live Profit/Loss (P/L) indicators and open position trade lines on the RTX5 charting module. It ensures that P/L numbers and trade line overlays remain visually distinct from candlestick colors (e.g., green for bullish, red for bearish) and maintain high WCAG contrast ratios against the user's selected chart background (dark or light canvas). It handles color parsing (hex, RGB, named colors), luminance calculations, perceptual color distance (CIE Lab), and semantic color mapping for profit/loss scenarios.

- **Why We Use It:** Trading interfaces require overlays (lines, labels, P/L tags) that are instantly readable and distinct from the underlying price action (candles). Standard colors often blend into green/red candles. This file implements an "auto-upgrade" mechanism that detects default colors and swaps them for high-contrast variants if they conflict with the background or specific candle palettes. It prevents visual ambiguity for users with color blindness or those using custom high-contrast themes.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** File header comments explaining the module's purpose: selecting colors for live P/L numbers on trade lines, ensuring contrast against dark/light backgrounds, and listing the internal components (Color constants, Parsers, Brightness maths, Resolution logic).
  - **L19–27:** Documentation for `LIVE_CHART_PNL_COLORS`, explaining the rationale for "candle-distinct" colors (royal cobalt blue vs standard blue) to avoid merging with standard chart greens and reds.
  - **L33–42:** Definition of `LIVE_CHART_PNL_COLORS`. Exports a constant object containing specific hex codes for `darkCanvas` (Profit: `#5CA8FF`, Loss: `#FF0000`) and `lightCanvas` (Profit: `#0026A3`, Loss: `#C00000`). These are tuned for high contrast.
  - **L46–52:** Constants definition. Defines `MIN_CANDLE_DELTA_E` (20) for perceptual distance and `MIN_CANVAS_CONTRAST_RATIO` (4.5). Defines arrays of fallback candidate colors for dark and light modes (e.g., `DARK_PROFIT_CANDIDATES`).
  - **L56–82:** Sets definition. `DEFAULT_CHART_PROFIT_BLUE_COLORS` and `DEFAULT_CHART_LOSS_RED_COLORS` containing standard TradingView/chart defaults (like `#2962FF` or `#EF5350`). This allows the system to identify if a color is a "default" that should be auto-upgraded vs a user-specific color.
  - **L85:** Type definition for `RgbColor` as a readonly tuple.
  - **L89–113:** `parseHexColor` implementation. Parses `#RGB`, `#RRGGBB`, `#RRGGBBAA` formats. Handles shorthand expansion (doubling digits) and standard 6-digit parsing. Returns `null` on invalid input.
  - **L117–130:** `parseRgbColor` implementation. Uses regex to parse `rgb(...)` and `rgba(...)` strings. Validates channels are between 0–255.
  - **L133–139:** `parseCssColor` wrapper. Attempts to parse named colors ('black', 'white') first, then falls back to hex, then RGB.
  - **L142–148:** `toLinearChannel` utility. Converts sRGB channel values (0-255) to linear light intensity using the standard threshold formula (`0.04045`).
  - **L151–155:** `getRelativeLuminance`. Calculates luminance based on sRGB weights (0.2126 R, 0.7152 G, 0.0722 B).
  - **L158–162:** `getContrastRatio`. Calculates WCAG contrast ratio `(L1 + 0.05) / (L2 + 0.05)` where L1 is brighter luminance.
  - **L165–177:** `rgbToLab`. Converts sRGB to CIE L*a*b* (D65 standard). Used for perceptual color distance calculations.
  - **L179–186:** `getPerceptualColorDistance`. Calculates Euclidean distance in Lab space.
  - **L188–192:** `isDarkCanvasBackground`. Determines if background is "dark" based on luminance threshold (0.35).
  - **L194–232:** `pickCandleDistinctCandidate`. Iterates through candidate colors to find the best match. Checks against `avoidColors` (candle colors) to ensure perceptual distance (`>= 20`) and contrast ratio (`>= 4.5`). Logic: Prioritizes contrast, then maximizes distance from conflicting candle colors.
  - **L235–253:** `pickCanvasContrastColor`. Chooses between a dark-shade and light-shade of a color based on which has better contrast against the actual background.
  - **L260–285:** `resolveLiveChartPnlColor`. Main entry for P/L text colors. Returns neutral color if P/L is 0. Maps positive P/L to blue and negative to red.
  - **L287–290:** `ChartCandleColorPair` type definition for optional up/down candle colors.
  - **L302–336:** `resolveOpenPositionTradeColors`. Resolves colors for trade lines. Logic:
    1. Check if input color is a default (blue/red) or empty.
    2. If default/empty, select from candidate list avoiding candle colors.
    3. If custom, preserve exactly as is.
  - **L342–357:** `resolveOpenPositionPnlColor`. Determines final color based on P/L sign. If `livePnl < 0`, uses `lossColor`, otherwise `profitColor`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **Accessibility Compliance:** Implements rigorous WCAG contrast ratio calculations (L158-162) and perceptual distance checks (L219) to ensure readability.
  - **Robust Parsing:** `parseHexColor` (L89) and `parseRgbColor` (L117) handle various CSS color formats safely with regex validation.
  - **Dynamic Adaptation:** The logic in `resolveOpenPositionTradeColors` (L302) intelligently distinguishes between "system defaults" (which get upgraded for contrast) and "user custom colors" (which are preserved), respecting user intent while fixing default visibility.
  - **Type Safety:** Uses TypeScript types (`RgbColor`, `ChartCandleColorPair`) and explicit readonly constraints.

- **Issues, Bugs & Risks:**
  - **Performance (Low):** `resolveOpenPositionTradeColors` calls `rgbToLab` inside a loop (L216) for every candidate color and every avoid color. While the arrays are small (<6 items), this happens on every render/update. Caching these conversions if the palette is static could be slightly faster, but likely negligible.
  - **Logic Edge Case (L215):** `contrastOk` checks contrast against background. If background is complex (e.g., image), this assumes a single hex string. (Context suggests background is a solid color).
  - **Comment Accuracy:** L339 mentions "loss (< 0) -> high-contrast warm/crimson loss tone", but L275 maps loss to `#FF0000` (Pure Red) or `#C00000` (Dark Red). This is accurate, but "warm/crimson" might be slightly descriptive variance.

- **Recommended Changes & Improvements:**
  - None required. The file is well-implemented, documented, and handles edge cases (invalid colors, zero P/L) gracefully.


---
<!-- chunk:m18-c015 in=6240 out=3146 verified=true -->

## `src/features/chart/chartOverlays/markerCollections.ts` (Lines 1–370 of 370)

- **Purpose:** This file builds small visual markers (arrows, circles, squares) that are overlaid on candlestick charts. It provides a set of pure builder functions that generate markers for different features: pattern detection (hammer-like candle shapes), trading signals (moving average crossovers), high-magnitude range (HMR) anomalies, and closed position exits. Each builder returns an array of `ChartOverlayMarker` objects that can be composed together by a main payload builder without touching React state.

- **Why We Use It:** The file exists as a pure-function module to keep chart overlay generation testable and composable. By avoiding React state coupling, the builders can be unit-tested independently and composed in any order inside `buildChartOverlayPayload`. The pattern of using `Map<string, ...>` keyed by `id` for deduplication ensures that multiple overlay features (patterns, signals, HMR, closed positions) can coexist on the same chart without duplicating markers at the same candle time.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–20:** File header comment block. Describes the overall purpose: building small markers on candles and offering helpers to add lines/markers without duplicates. Enumerates the six main functions in order: `sanitizeCandles`, `addUniquePriceLine`/`addUniqueMarker`, `findNearestCandleTime`, `buildPatternMarkers`, `buildTradingSignalMarkers`, `buildHmrMarkers`, and `buildClosedPositionMarkers`. Notes that all are plain functions with no React state, enabling free composition.
  
  - **L22–40:** Import block. `resolveLiveChartPnlColor` is imported from `./livePnlColors` for resolving profit/loss colors. `ClosedPosition` type is imported from `../../../api/positions` to type closed trade data. `ChartColorsConfig` is imported from `../../../state/userPreferences` for user-configured chart colors. `normalizeChartOverlaySymbol` is imported from `./symbolUtils` to normalize symbol strings. `toUpper` is imported from `./orderHelpers` for case-insensitive comparison. Constants `MAX_CLOSED_POSITION_MARKERS` and `MAX_HMR_MARKERS` are imported from `./types` to cap the number of markers. Types `ChartOverlayCandle`, `ChartOverlayMarker`, and `ChartOverlayPriceLine` are also imported from `./types`.

  - **L42–46:** `clampMarkerSize` function. Returns a marker size clamped between 1 and 1.8, defaulting to 1 when the value is missing or non-finite. Line 44 checks `Number.isFinite(value)` and returns 1 early if the value is `NaN` or `Infinity`. Line 45 uses `Math.max(1, Math.min(value ?? 1, 1.8))` to enforce the bounds, with the `?? 1` providing a default if `value` is `undefined`.

  - **L48–62:** `sanitizeCandles` function. Filters candles to keep only those where `time`, `open`, `high`, `low`, and `close` are all finite numbers (lines 56–60), then sorts them oldest-to-newest by `time` (line 62). The optional chaining (`candle?.time`) guards against null/undefined candles in the input array.

  - **L64–75:** `addUniquePriceLine` function. Adds a price line to a `Map` by its `id`, replacing any existing line with the same id. Line 72 parses `line.price` as a number. Line 73 returns early (skipping the line) if the parsed price is non-finite or ≤ 0. Line 74 stores the line with the parsed numeric price via spread syntax, preserving other fields.

  - **L77–99:** `addUniqueMarker` function. Adds a marker to a `Map` by its `id`, with validation. Line 82 parses `marker.time` and returns early if non-finite. Lines 85–91 handle the optional `price` field: if present, it's parsed as a number and validated to be finite and positive. Line 93–98 stores the marker with parsed `time`, `price`, and a clamped `size` via `clampMarkerSize`.

  - **L101–132:** `findNearestCandleTime` function. Uses binary search to find the candle time closest to `rawTime`. Lines 107–120 implement standard binary search: `low` and `high` pointers, `mid` calculation, exact match check (line 115), and pointer adjustment (lines 116–120). Lines 124–131 handle the no-exact-match case: compares the candle just before (`high`) and just after (`low`) the search point, returning the closer one. Lines 126–127 handle edge cases where one boundary is out of range by returning the other.

  - **L134–184:** `buildPatternMarkers` function. Generates arrows for hammer-like candle patterns when `activeTool === 'patterns'`. Line 144 returns early if the tool is off or there are no candles. Lines 149–153 calculate candle geometry: `isGreen`, `isRed`, `body` (absolute close-open), `upperShadow`, and `lowerShadow`. Lines 156–166: a green candle with a lower tail > 1.5× body and upper tail < 0.5× body gets an upward green arrow (`#089981`) below the bar. Lines 168–179: a red candle with an upper tail > 1.5× body and lower tail < 0.5× body gets a downward red arrow (`#F23645`) above the bar. All markers have `size: 1` and `text: 'Pattern'`.

  - **L186–236:** `buildTradingSignalMarkers` function. Places one arrow on the newest candle based on moving average crossover. Line 196 returns empty if fewer than 20 candles (insufficient for the 20-candle average). Lines 198–208 define a local `average` helper that computes the mean of the last `window` candles with an optional `offset`. Lines 212–215 compute four values: `fastNow` (5-candle), `slowNow` (20-candle), `fastPrev` (5-candle, offset 1), `slowPrev` (20-candle, offset 1). Line 217: `isBullish` is true when `fastNow >= slowNow`. Line 220: `label` is `'Signal'` if the gap between fast and slow changed sign (or is zero), else `'Trend'`. Lines 222–235 return a single marker with position, color (using user-configured `tradeTpSl`/`tradeStopOut` with fallbacks), shape, text, and `size: 1.1`.

  - **L238–286:** `buildHmrMarkers` function. Marks candles with the largest high-to-low ranges (top 15th percentile). Line 244 returns empty if fewer than 12 candles. Lines 247–250 compute all candle ranges, filter valid ones, and sort ascending. Lines 255–256 calculate the 85th percentile threshold. Line 259 sets a minimum gap of 4 candles or 8% of the list. Lines 264–281 iterate candles: skip candles below threshold or too close to the last accepted mark (line 268–269), add a yellow square (`#F59E0B`) with text `'HMR'` for qualifying candles. Line 285 returns only the newest `MAX_HMR_MARKERS` markers via `.slice(-MAX_HMR_MARKERS)`.

  - **L288–300:** `toChartCandleTimeSeconds` function. Normalizes close times to Unix seconds. Line 292 converts `raw` to a number. Line 293 returns `null` if non-finite or ≤ 0. Lines 296–297 check if the value looks like a millisecond timestamp (> 1e12 or > 1e10) and divide by 1000 to convert to seconds. Line 299 returns the floored value for already-second-based timestamps.

  - **L302–369:** `buildClosedPositionMarkers` function. Places markers where closed trades ended. Line 313 returns empty if no candles or no closed positions. Lines 317–318 compute the time range covered by loaded candles. Lines 322–328 filter positions by symbol match, map to objects with `closeTime` (normalized via `toChartCandleTimeSeconds`) and `closePrice` (using `price_close` or fallback to `price_current`). Lines 331–338 filter out entries with missing/invalid close time or price, or close times outside the candle range. Line 341 sorts oldest-first, then line 342 keeps only the newest `MAX_CLOSED_POSITION_MARKERS`. Lines 345–368 reduce to markers: finds the nearest candle time via `findNearestCandleTime`, determines if it's a buy or sell (line 351), and pushes a marker with shape `circle` for buy or `square` for sell, color `#64748B`, and `text: undefined` (line 363, comment explains this avoids covering live candles with persistent text).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side marker builder module.

- **Strengths:**
  - **L52–62:** Robust candle sanitization with explicit finite checks on all required fields prevents downstream errors from malformed data.
  - **L68–75, L81–99:** Deduplication via `Map` keyed by `id` is a clean pattern that naturally handles overlapping overlays from different sources.
  - **L104–132:** Binary search implementation is correct and efficient (O(log n)) for finding nearest candle times on potentially long candle lists.
  - **L156, L169:** Pattern detection ratios (1.5× body for shadow, 0.5× body for opposite shadow) are reasonable heuristics for hammer-like shapes.
  - **L220:** The crossover detection `(fastNow - slowNow) * (fastPrev - slowPrev) <= 0` elegantly catches both positive-to-negative and negative-to-positive sign changes.
  - **L285, L342:** Respecting `MAX_HMR_MARKERS` and `MAX_CLOSED_POSITION_MARKERS` constants prevents visual clutter and unbounded marker growth.
  - **L363:** Setting `text: undefined` for closed position markers is a deliberate design choice to avoid obscuring live candle data.

- **Issues, Bugs & Risks:**
  - **L296–297:** The timestamp normalization has redundant conditions: `value > 1e12` and `value > 1e10` both return the same result. This is not a bug but is confusing; the `1e10` threshold may be overly aggressive (Unix seconds in year 2286 are ~1e10, but typical Unix seconds today are ~1.7e9).
  - **L327:** `position.price_close ?? position.price_current` assumes `price_current` is always available as a fallback. If both are missing or invalid, the marker is silently dropped (L334–335), which could hide data quality issues.
  - **L220:** The `<= 0` crossover detection includes the case where both differences are exactly zero, which could happen if all values are identical. This is mathematically correct but may produce unexpected `'Signal'` labels in flat markets.
  - **L144:** The pattern detection uses hardcoded ratios (1.5, 0.5) that may not be appropriate for all asset classes or timeframes. These should potentially be configurable or documented as tuning parameters.
  - **L259:** The HMR minimum gap calculation `Math.max(4, Math.floor(candles.length * 0.08))` means very short candle lists (< 50 candles) will have a minimum gap of 4, which may be too restrictive for small datasets.
  - **L316:** `normalizeChartOverlaySymbol` is called but its implementation is not shown; if it performs complex normalization (e.g., stripping exchange prefixes), symbol matching may be fragile.

- **Recommended Changes & Improvements:**
  1. **L296–297:** Consolidate the timestamp normalization logic into a single threshold or add a comment explaining why both thresholds exist. Consider using a library like `date-fns` for timestamp normalization if available.
  2. **L327:** Add logging or a metrics counter when positions are dropped due to missing/invalid `price_close` and `price_current` to aid debugging data quality issues.
  3. **L156, L169, L259:** Extract magic numbers (1.5, 0.5, 0.85, 0.08) into named constants at the top of the file with documentation explaining the rationale, or make them configurable via user preferences.
  4. **L220:** Add a comment explaining that `<= 0` intentionally includes the zero case for crossover detection, or change to `< 0` if zero should not trigger a signal.
  5. **General:** Add unit tests for edge cases: empty candle arrays, single-candle arrays, candles with identical times, missing optional fields, and symbols with no matching positions.
  6. **L363:** Consider adding optional tooltip text or a data attribute for closed position markers to enable future hover/click interactions without changing the visual appearance.


---
<!-- chunk:m18-c016 in=8157 out=4655 verified=true -->

## `src/features/chart/chartOverlays/orderHelpers.ts` (Lines 1–296 of 296)

- **Purpose:** Provides utility functions for formatting trade/order overlay labels on the chart, including volume labels, profit/loss calculations for open positions and target prices, stop-loss/take-profit labels, order type/status normalization, and pending order label construction. These helpers are consumed by the chart overlay builders to render trade lines with descriptive text.

- **Why We Use It:** Chart overlays need human-readable labels that convey trade direction, volume, P/L, and stop/target information directly on the chart canvas. Centralizing these formatters ensures consistent formatting across all overlay builders and prevents duplicated logic. The P/L calculation functions are critical for live profit display and target price annotations on trade lines.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–21:** File header comment block documenting the file's purpose: helpers for chart trade/order line labels. Defines trading terminology (position, volume, P/L, SL/TP, bid/ask, swap, commission, point) and lists the five main categories of functions: label formatters, live P/L calculation, target P/L calculation, SL/TP labels, and order type/status cleaners.

  - **L23–28:** Module imports: `LoginOrder` type from the API orders module for pending order type definitions, `inferContractSize` and `resolvePointSize` from `symbolUtils` for P/L calculations, and `TERMINAL_ORDER_STATUSES` from types for determining which statuses mean "no longer active."

  - **L30–33:** `toUpper` — simple utility that trims whitespace and converts to uppercase. Used for normalizing order status text.

  - **L35–39:** `formatPositionVolumeLabel` — formats a volume number to 2 decimal places (e.g., "0.10"). Returns "0.00" for non-finite values, providing a safe fallback for missing/invalid data.

  - **L41–52:** `formatSignedUsdOverlayLabel` — formats monetary values with explicit sign and "USD" suffix (e.g., "+12.50 USD"). Lines 47-48 normalize negative zero to positive zero using `Object.is()` to prevent confusing "-0.00" display. Line 49 uses ternary chain for sign selection: positive gets "+", negative gets "-", zero gets no sign.

  - **L54–62:** `formatOpenPositionOverlayLabel` — constructs full open position label combining side ("BUY"/"SELL"), volume, and P/L. Ternary on line 62 maps `'sell'` to "SELL" and anything else to "BUY", composing three parts into the final label string.

  - **L64–74:** `OpenPositionLivePnlInput` type definition — input shape for live P/L calculation: symbol, side, volume, openPrice, and optional bid/ask/swap/commission fields. The optional fields reflect that some brokers may not send all data.

  - **L76–78:** `toFiniteOrZero` — private helper that converts null/undefined/non-finite values to 0. Used for safe handling of optional swap/commission fields.

  - **L80–121:** `calculateOpenPositionLivePnl` — calculates live P/L for an open trade. Lines 94-95 safely coerce openPrice and volume to numbers. Lines 97-99 select close price: buy positions close at bid, sell positions close at ask, with fallback to the other price if one is missing. Lines 102-111 return null when any required value is invalid (non-finite, non-positive). Lines 113-120 calculate gross P/L as `(closePrice - openPrice) * directionMultiplier * contractSize * volume`, then add swap and commission.

  - **L123–130:** `PositionTargetPnlInput` type — input shape for target P/L calculation (entry price → target price instead of live bid/ask).

  - **L132–168:** `calculatePositionTargetPnl` — calculates P/L if price moves to a target (e.g., SL or TP). Lines 143-145 safely coerce inputs. Lines 148-157 return null for invalid inputs using the same validation pattern as live P/L. Lines 160-167 calculate target P/L with reversed direction for sells.

  - **L170–208:** `formatTpSlOverlayValueLabel` — formats the value portion of SL/TP labels showing projected P/L and distance in points. Lines 182-188 call `calculatePositionTargetPnl`. Lines 191-193 return empty string when calculation fails. Lines 196-200 calculate point distance using `resolvePointSize`, with a `Math.max(1, ...)` guard to prevent zero-point labels. Lines 203-207 build the formatted output with space after sign.

  - **L210–237:** `formatTpSlOverlayLabel` — constructs full SL/TP label combining the kind ("TP"/"SL") with the value label. Lines 223-229 call the value formatter. Lines 232-234 return just the uppercase kind when value is empty. Line 236 returns the combined label format.

  - **L239–247:** `normalizeOrderType` — normalizes order type to lowercase, replaces underscores/hyphens with spaces (e.g., "BUY_LIMIT" → "buy limit"). Uses `String(value ?? '')` for safe null handling.

  - **L249–259:** `normalizeOrderStatus` — normalizes order status to uppercase with same underscore/hyphen replacement, wrapping `toUpper()` call.

  - **L261–265:** `isPendingOrderType` — checks if order type contains "limit" or "stop" (pending orders waiting for price trigger).

  - **L267–278:** `isActivePendingOrder` — determines if a pending order is still active (not filled/cancelled). Line 273 early-returns false for non-pending types. Line 277 checks against `TERMINAL_ORDER_STATUSES` set to exclude filled/cancelled orders from chart display.

  - **L280–295:** `buildPendingOrderLabel` — constructs pending order display label (e.g., "#123 BUY LIMIT 0.10 @ 1.0850"). Lines 289-292 use type directly if it contains "BUY"/"SELL", otherwise prepend the side. Line 294 assembles ticket, type, volume, and price with trim() to remove trailing whitespace.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is pure client-side formatting logic.

- **Strengths:**
  - **L39, L45, L77-78, L94-95, L102-111, L143-157:** Consistent defensive validation using `Number.isFinite()` and positivity checks prevents NaN/Infinity leaking into labels.
  - **L48, L203:** Negative zero normalization using `Object.is()` prevents confusing "-0.00" display edge case.
  - **L99:** Bidirectional fallback (`bid ?? ask`, `ask ?? bid`) handles cases where one price is missing from server data.
  - **L115, L165:** Delegation to `inferContractSize` centralizes contract size knowledge, avoiding duplication.
  - **L197-200:** `Math.max(1, ...)` prevents zero-point distance labels that would be meaningless.
  - **L277:** Set-based lookup for terminal statuses is O(1) and easily extensible.

- **Issues, Bugs & Risks:**
  - **L271-278:** The `isActivePendingOrder` function depends on `order.type` and `order.status` being pre-normalized by `normalizeOrderType`/`normalizeOrderStatus`, but the caller must remember this convention. If raw unnormalized values are passed, behavior may be incorrect.
  - **L120:** The P/L formula assumes `contractSize` represents units per lot. For some broker configurations or exotic instruments, this assumption may produce incorrect estimates.
  - **L264-265:** `isPendingOrderType` checks for substring "limit" or "stop", which could match unintended types like "limited_quantity" if such types exist in the broker API.

- **Recommended Changes & Improvements:**
  - Add unit tests for edge cases: negative zero P/L, missing bid/ask fields, invalid contract sizes, and all terminal status combinations.
  - Consider adding a comment documenting the expected pre-normalized input contract for `isActivePendingOrder`.
  - Add explicit type narrowing for `TERMINAL_ORDER_STATUSES` to ensure it's a properly typed Set.

---

## `src/features/chart/chartOverlays/positionStopDragKeys.ts` (Lines 1–73 of 73)

- **Purpose:** Creates and parses "drag keys" for stop-loss and take-profit lines on chart trade overlays. These keys uniquely identify which SL/TP line belongs to which position, enabling drag-and-drop interaction where users can reposition stops/targets by dragging the chart lines.

- **Why We Use It:** When users drag SL/TP lines on the candlestick chart, the charting library needs a way to identify which position's stop line is being dragged. The key encodes both the kind (SL or TP) and position ID in a parseable format that can be extracted when the drag event fires. This enables the app to update the correct position's stop levels on the server.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–14:** File header comment explaining drag key purpose: encoding kind (SL/TP) and position ID for drag interaction. Documents example key format "position-stop:sl:12345" and usage by overlay builders (to set keys) and chart screen (to parse keys on drag events).

  - **L16–19:** `ChartPositionStopKind` type export — defines the two possible line kinds: 'sl' (stop loss) or 'tp' (take profit). This is the vocabulary for all drag keys in the system.

  - **L21–22:** `POSITION_STOP_DRAG_KEY_PREFIX` constant — fixed prefix "position-stop" to namespace these keys and prevent collision with other draggable chart elements.

  - **L24–30:** `ChartPositionStopDragTarget` type — describes the parsed result of a valid drag key: the `kind` field indicates SL/TP, and `positionId` identifies the trade position.

  - **L32–39:** `buildChartPositionStopDragKey` — constructs the encoded key string. Line 39 uses `encodeURIComponent(String(positionId))` to safely encode the position ID, preventing special characters (colons, spaces) from breaking the key format. The pattern is `position-stop:<kind>:<encoded-id>`.

  - **L41–46:** `parseChartPositionStopDragKey` — parses a drag key string back to its components. Line 45 accepts `unknown` type for safety since keys come from external chart events.

  - **L47–50:** Early return null if the drag key is not a string type, handling invalid input gracefully.

  - **L52–56:** Regex match on line 53 uses pattern `^position-stop:(sl|tp):(.+)$` to extract kind and ID. The `(.+ )` group captures the URI-encoded position ID. Returns null if pattern doesn't match, filtering out non-position-stop drag keys.

  - **L58–71:** Try-catch block for decoding: line 62 uses `decodeURIComponent(match[2])` to recover the original position ID. Lines 66-70 catch decoding errors (malformed URI encoding) and fall back to using the raw encoded value, ensuring the function never throws even with corrupted input.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is pure client-side key formatting/parsing logic.

- **Strengths:**
  - **L39:** `encodeURIComponent` prevents special characters in position IDs from breaking the key format.
  - **L48-50:** Type guard for non-string input prevents runtime errors from malformed chart events.
  - **L53:** Strict regex pattern `^position-stop:(sl|tp):(.+)$` ensures only valid position-stop keys are parsed.
  - **L59-70:** Try-catch with graceful fallback handles malformed URI encoding without crashing the app.

- **Issues, Bugs & Risks:**
  - **L61:** The `as ChartPositionStopKind` cast trusts the regex match output. If the regex pattern is changed but the cast is not updated, type safety could be compromised.
  - **L69:** The fallback on decode error uses `match[2]` directly, which may still be encoded. This could cause downstream issues if the caller expects decoded values.
  - **No validation** that `positionId` is non-empty after parsing; empty IDs could cause lookup failures.

- **Recommended Changes & Improvements:**
  - Add a comment documenting the expected character set for position IDs and why URI encoding is used.
  - Consider adding validation that `match[2]` is non-empty before returning the parsed target.
  - Add unit tests for edge cases: empty position ID, ID containing colons, ID containing special characters, malformed encoding.

---

## `src/features/chart/chartOverlays/symbolUtils.ts` (Lines 1–148 of 148)

- **Purpose:** Provides utilities for normalizing broker-specific symbol names (e.g., "EURUSDm" → "EURUSD") and inferring display properties (precision, contract size, point size) from the base symbol. This enables chart overlays to correctly match and display trade information across different broker symbol naming conventions.

- **Why We Use It:** Brokers use inconsistent symbol suffixes (pro, ecn, m, micro, etc.) for the same underlying instrument. The chart needs to match trades to chart data, so symbols must be normalized to a canonical form. Additionally, profit calculations require knowledge of contract sizes and point values, which vary by instrument type (forex, metals, indices, crypto).

- **Line-by-Line & Comment Walkthrough:**

  - **L1–19:** File header comment documenting purpose: normalize broker symbols to base names, infer display precision, contract size, and point size. Explains broker suffix problem and lists the four main exported functions.

  - **L21–25:** Module-level JSDoc comment restating the file's purpose in more technical terms.

  - **L26:** Import of `normalizeSymbol` from domain module — provides base symbol normalization (uppercase, trim).

  - **L28–34:** `KNOWN_BASE_SYMBOLS` Set — contains non-standard 6-character forex symbols: index symbols (US30, SPX500, NAS100, GER40, UK100, FRA40, JP225) and commodity symbols (USOIL, UKOIL, NGAS). These must be handled specially because they're shorter than standard forex pairs.

  - **L36–38:** `KNOWN_BASE_SYMBOLS_BY_LENGTH` — sorted array of known symbols, longest first. This ordering ensures longer matches win when multiple base symbols could match a broker symbol (e.g., "USOIL" before "US30").

  - **L40–43:** `BROKER_SUFFIXES_RE` regex — matches common MT5 broker suffixes at end of symbol: PRO, ECN, STD, STP, RAW, ZERO, CENT, MICRO, MINI, NANO, FIX, VAR, SWAP, NDD, PRIME, CLASSIC, STANDARD, and single letters M, C, E, X, S, R, B, F, K.

  - **L45–46:** `BROKER_SUFFIX_ONLY_RE` regex — same suffixes but anchored to match the entire string, used to verify that a symbol is *only* a suffix (for validating known base symbol + suffix combinations).

  - **L48–97:** `normalizeChartOverlaySymbol` — main normalization function converting broker symbols to base names.
    - **L54:** Calls `normalizeSymbol` for basic normalization.
    - **L57:** Strips everything after separator characters (`.`, `_`, `-`) using regex.
    - **L58:** Converts to uppercase for consistent comparison.
    - **L62:** Early return if already a known non-6-char base symbol (e.g., "US30").
    - **L69-73:** Checks if symbol starts with a known base and remainder is only a broker suffix (e.g., "USOILM" → "USOIL"). This handles index/commodity symbols with broker suffixes.
    - **L76:** Returns known base if found, preventing incorrect stripping.
    - **L80:** Returns as-is if exactly 6 characters (standard forex pair like "EURUSD").
    - **L84-93:** For longer symbols, tries to strip broker suffix using `BROKER_SUFFIXES_RE`. Lines 88-89 accept result if 5-6 chars (reasonable forex length). Line 92 fallback takes first 6 characters.
    - **L96:** Returns as-is for short symbols that didn't match any pattern.

  - **L99–110:** `resolveDisplayPrecision` — determines decimal places for price display. Lines 105-107 return 3 for JPY pairs, 2 for precious metals (XAU/XAG) and crypto (BTC/ETH), and 5 for all other forex.

  - **L112–136:** `inferContractSize` — estimates units per lot for P/L calculations. Lines 118-119 return 100 for metals, 1 for crypto. Lines 122-130 return 10 for stock indices (US30, SPX, NAS, GER, UK). Lines 132-133 return 1000 for JPY pairs. Line 135 returns 100000 (standard forex lot) as default.

  - **L138–147:** `resolvePointSize` — calculates smallest price step. Line 142 calls `resolveDisplayPrecision`. Lines 144-146 calculate point size as `Math.pow(10, -precision)`, returning 1 for invalid precision.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is pure client-side symbol normalization logic.

- **Strengths:**
  - **L31-34:** Explicit Set of known base symbols handles edge cases for non-6-character symbols.
  - **L37-38:** Longest-first sorting prevents incorrect matches when multiple patterns could apply.
  - **L54:** Delegates basic normalization to domain layer, avoiding duplication.
  - **L69-73:** Two-stage matching (known bases first, then generic 6-char rule) handles broker naming variations correctly.
  - **L88-89:** Reasonable length guard (5-6 chars) prevents overly aggressive stripping.
  - **L145:** Defensive check for invalid precision returns safe fallback value.

- **Issues, Bugs & Risks:**
  - **L43:** Single-letter suffixes (M, C, E, X, S, R, B, F, K) may incorrectly strip legitimate symbol parts. For example, a symbol like "USBR" could lose the "R".
  - **L92:** Hard fallback to first 6 characters may produce incorrect results for symbols with complex naming. For example, "EURUSDTRY" (if such existed) would become "EURUSD".
  - **L106:** Gold/silver detection uses substring match (`includes('XAU')`), which could match unintended symbols like "XAUCOIN" if such existed.
  - **L122-130:** Stock index detection uses substring matching, which could match forex pairs containing these substrings.
  - **L133:** JPY pair detection happens after metals/crypto checks, but before the generic forex default, which is correct ordering.

- **Recommended Changes & Improvements:**
  - Add explicit tests for edge cases: symbols with single-letter suffixes, symbols that are substrings of known symbols, mixed-case inputs.
  - Consider using word-boundary matching instead of substring matching for index detection to avoid false positives.
  - Document the expected input format and normalization guarantees for downstream consumers.
  - Add logging or validation warnings when normalization produces unexpected results (e.g., very short output).


---
<!-- chunk:m18-c017 in=9861 out=5882 verified=true -->

## `src/features/chart/chartOverlays/tradeHistory.ts` (Lines 1–650 of 1221)

- **Purpose:** This file implements the trade-history overlay system for a charting component, modeled after MetaTrader 5 (MT5). It draws visual indicators on a candlestick chart representing buy/sell executions: upward arrows for buy orders, downward arrows for sell orders, placed at the exact price on the candle where the execution occurred. Additionally, it draws thin connector lines from each trade's entry to its exit. The file normalizes deal data from multiple sources (deals, open positions, closed positions), deduplicates them, matches entries to exits (including partial closes), aligns executions to loaded candles via binary search, and produces `ChartOverlayMarker` and `ChartOverlayTradeHistorySegment` arrays for rendering.

- **Why We Use It:** This module is the core of the "trade history" visual layer in the RTX5 mobile chart. Without it, users would have no visual indication of where trades occurred on the price chart. It is consumed by `buildPayload` (the main overlay builder). The MT5-style pattern is well-known to traders, providing a familiar UX. The multi-source normalization (deals → open positions → closed positions) is necessary because the server's deal data may lag behind real-time events, so open positions serve as a fallback to keep entry arrows visible during the brief window before the deal list catches up.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–33:** File header comment block. Describes the file's purpose: drawing trade history arrows and connector lines on the chart, analogous to MT5. Defines domain vocabulary: "deal" = one buy/sell, "in" deal = entry, "out" deal = exit, "position" = trade, "ticket" = id. Documents the trust hierarchy of data sources: (1) deals (most exact), (2) open trades (fallback for entry arrows), (3) closed trade rows (fill gaps). Lists the six major sections of the file: types, normalization functions, pairing logic, candle timeline, marker builder, and the main `buildChartTradeHistoryOverlay` orchestrator. Notes it is used by `buildPayload`.

  - **L34:** Blank separator line.

  - **L35–44:** Import block. Imports `Deal` type from `../../../api/deals` (server deal records), `ClosedPosition` from `../../../api/positions` (closed trade rows), `getTimeframeSeconds`, `normalizeTimeframe`, `normalizeTimestampToSeconds` from the timeframe utilities (to convert candle timestamps to seconds and get standard candle durations), `normalizeChartOverlaySymbol` from `./symbolUtils` (to normalize symbol names across sources), and the overlay types `ChartOverlayCandle`, `ChartOverlayMarker`, `ChartOverlayTradeHistorySegment` from `./types`.

  - **L46–49:** Type alias `TradeAction = 'buy' | 'sell'` — represents whether a deal is a buy or sell. Type alias `DealEntry = 'in' | 'out'` — represents whether a deal opens or closes a trade. The comments explain these represent one buy/sell that either opens or closes a trade.

  - **L54–64:** Type `NormalizedDealExecution` — a fully normalized, clean representation of a deal execution. Fields: `identity` (unique dedup key), `sourceTicket` (deal's own id, nullable), `positionTicket` (the trade/position it belongs to, nullable), `symbol`, `action` (buy/sell), `entry` (in/out), `volume`, `price`, `time` (Unix seconds). This is the canonical form used throughout the file regardless of the raw source shape.

  - **L66–70:** Type `OpeningLot` — an entry execution paired with a `remainingVolume` counter. Used during the entry/exit matching phase to track how much of an entry's volume has been consumed by partial closes. The `execution` field holds the normalized deal, and `remainingVolume` decreases as exits consume it.

  - **L72–76:** Type `MatchedExecution` — a pair of one opening execution and one closing execution. Each matched pair will produce a connector line segment on the chart. Fields: `opening` and `closing`, both `NormalizedDealExecution`.

  - **L78–84:** Type `CandleTimeline` — holds the sorted unique open times of all loaded candles (`times`), the standard duration of a candle in seconds (`expectedDurationSeconds`), and whether the timeframe is monthly (`isMonthly`). Monthly candles are special-cased because calendar months vary in length (28–31 days).

  - **L86–99:** Exported type `BuildChartTradeHistoryOverlayInput` — the input contract for the main builder function. Fields: `chartSymbol` (string), `chartTimeframe` (string), `candles` (array of `ChartOverlayCandle`), `openPositions` (optional, readonly, nullable array of `ChartTradeHistoryOpenPosition`), `deals` (optional, readonly, nullable array of `Deal`), `closedPositions` (optional, readonly, nullable array of `ClosedPosition`), `buyColor` (string), `sellColor` (string). The JSDoc explains it needs chart symbol, timeframe, loaded candles, open trades, deals, closed trades, and buy/sell colors.

  - **L101–117:** Exported type `ChartTradeHistoryOpenPosition` — a structural contract for the open position fallback. Accepts both camelCase fields (`id`, `ticket`, `openPrice`, `openTime`, `volume`) and snake_case aliases (`price_open`, `time_create`). The JSDoc notes runtime chart positions use camelCase while raw broker rows may use snake_case. Fields: `id?`, `ticket?`, `symbol`, `side`, `openPrice?`, `price_open?`, `openTime?`, `time_create?`, `volume?`. The `side` field is typed as `string` (not `TradeAction`) because it comes from external sources that may use varied naming.

  - **L119–125:** Exported type `ChartTradeHistoryOverlay` — the return type of the main builder. Contains `markers` (array of `ChartOverlayMarker`) for arrows, and `tradeHistorySegments` (array of `ChartOverlayTradeHistorySegment`) for connector lines. JSDoc: "The result: arrows and joining lines."

  - **L127–128:** Constant `VOLUME_EPSILON = 1e-9`. This is a tolerance threshold for floating-point volume comparisons. Volumes smaller than this are treated as zero to avoid floating-point rounding noise (e.g., `0.1 + 0.2 !== 0.3` in IEEE 754).

  - **L130–132:** Constant `TRADE_HISTORY_CONNECTOR_LINE_WIDTH = 0.55`. Set to match the open trade line thickness (`1px * scaleY(0.55)` = 0.55 CSS px), ensuring history connectors have the same sleek visual weight as open trade lines. The comment explicitly ties the value to the visual design.

  - **L134–141:** Exported constants `TRADE_HISTORY_SEGMENT_OVERLAP_PX = 8` and `TRADE_HISTORY_ARROW_OVERLAP_PX = 8`. These define the screen-space pixel thresholds used to collapse stacked/overlapping segments and arrows. When many trades at the same price exist (e.g., 50 trades opened at 45000), they collapse into one crisp line/arrow. When the user zooms in and they separate beyond 8px, each renders individually. Exporting them allows consumers (renderers) to reference these thresholds.

  - **L143–156:** Exported types `RenderedTradeHistorySegmentBounds` and `RenderedTradeHistoryArrowPoint`. These represent the already-rendered state of segments and arrows for overlap detection. `RenderedTradeHistorySegmentBounds` has `fromX`, `fromY`, `toX`, `toY`, `color`. `RenderedTradeHistoryArrowPoint` has `x`, `y`, `shape`, `color`.

  - **L162–180:** Function `isOverlappingTradeHistorySegment` — checks if a candidate segment visually overlaps any already-accepted connector of the same color within `tolerancePx` (default 8px) at all four endpoints (fromX, fromY, toX, toY). Uses a linear scan with early return on first match. The comparison requires color AND all four coordinate deltas to be within tolerance, meaning segments that partially overlap but differ in any coordinate are not collapsed.

  - **L186–203:** Function `isOverlappingTradeHistoryArrow` — analogous overlap check for execution arrows. Compares `shape` (e.g., "up" or "down"), `color`, and both `x` and `y` coordinates against all accepted arrows within tolerance. Returns true on first match found.

  - **L205–209:** Utility `toFinitePositiveNumber(value: unknown): number | null` — converts `value` to `Number`, returns it only if it is finite and greater than zero; otherwise returns `null`. Used to safely extract volume and price fields from server data that may contain `null`, `undefined`, `NaN`, or non-positive values.

  - **L211–216:** Utility `toPositiveIdentifier(value: unknown): string | null` — converts `value` to `Number`, returns truncated whole-number string if finite and > 0, else `null`. Used for ticket numbers which should be integers. The `Math.trunc` handles float ticket ids gracefully.

  - **L218–226:** Function `normalizeAction(value: unknown): TradeAction | null` — normalizes deal action strings to `'buy'` or `'sell'`. Trims, lowercases, replaces whitespace/hyphens with underscores. Accepts `'buy'`, `'deal_buy'`, `'sell'`, `'deal_sell'`. Returns `null` for anything else (e.g., balance operations), which acts as a filter for non-trade deals.

  - **L228–249:** Function `normalizeEntry(value: unknown): DealEntry | null` — normalizes entry/exit direction strings. Trims, lowercases, replaces whitespace/hyphens with underscores. Returns `'in'` for `'in'`, `'entry_in'`, `'deal_entry_in'`. Returns `'out'` for `'out'`, `'out_by'`, `'entry_out'`, `'entry_out_by'`, `'deal_entry_out'`, `'deal_entry_out_by'`. The `'out_by'` variants handle the "closing deal" pattern where a trade is closed by an opposite deal. Returns `null` for unrecognized values.

  - **L251–253:** Function `oppositeAction(action: TradeAction): TradeAction` — flips buy↔sell. A buy trade is closed by a sell deal and vice versa. This is the fundamental pairing logic: opposite sides of the same position.

  - **L255–260:** Function `numberIdentity(value: number): string` — converts a number to its string representation for use inside composite identity keys. The comment explains that `String(value)` normalizes equivalent numeric payloads (e.g., `1.1000` and `1.1` both become `"1.1"`) so identical deals produce deterministic identities.

  - **L262–288:** Function `buildDealIdentity(sourceTicket, positionTicket, symbol, action, entry, time, price, volume): string` — builds a unique key for a deal. If `sourceTicket` exists, uses `deal-${sourceTicket}` (the deal's own number is sufficient). Otherwise, constructs a composite key from all details: `deal-no-ticket-${positionTicket}-${symbol}-${action}-${entry}-${time}-${price}-${volume}`. This ensures deals without explicit ticket numbers still get deterministic, unique identities for deduplication.

  - **L290–303:** Function `compareNormalizedExecutions(left, right): number` — comparator for sorting. Primary sort by `time` ascending. Secondary by `sourceTicket` (nulls treated as `Number.MAX_SAFE_INTEGER`, so tickets sort first). Tertiary: entries (`'in'`) sort before exits (`'out'`). Final tiebreaker: `identity.localeCompare`. This ordering ensures FIFO matching semantics work correctly.

  - **L305–374:** Function `normalizeDealExecutions(deals, normalizedChartSymbol): NormalizedDealExecution[]` — transforms raw `Deal[]` into clean `NormalizedDealExecution[]` for a specific chart symbol. Uses a `Map<string, NormalizedDealExecution>` keyed by identity for deduplication. For each deal: (1) casts to `Record<string, unknown>` for forgiving field access (L315); (2) skips canceled/cancelled deals (L316–318); (3) normalizes symbol via `normalizeChartOverlaySymbol` (L319); (4) normalizes action, entry, volume, price, time using the utility functions (L320–324); (5) skips deals with wrong symbol, missing action/entry, or null volume/price/time (L328–337); (6) extracts sourceTicket and positionTicket via `toPositiveIdentifier` (L340–341); (7) builds identity via `buildDealIdentity` (L342–351); (8) inserts into map only if identity not already present (L356–369) — comment explains broker pagination can repeat boundary deals, so dedup is essential. Returns sorted array of unique executions (L373).

  - **L376–425:** Function `normalizeOpenPositionExecutions(openPositions, normalizedChartSymbol): NormalizedDealExecution[]` — converts open trade rows into synthetic "in" executions for the chart symbol. Maps each position: normalizes symbol, side (via `normalizeAction`), openPrice (accepts `openPrice` or `price_open`), openTime (accepts `openTime` or `time_create`). Skips entries with wrong symbol, missing side, openPrice, or openTime (L390–397). Builds identity from `position-open-${ticket}-${symbol}-${side}-${time}-${price}`. Volume defaults to 0 when missing (L417). Filters nulls and sorts by `compareNormalizedExecutions` (L424–425).

  - **L427–450:** Function `isEligibleOpening(lot, closing, requireExactPosition): boolean` — determines if a waiting opening lot can be closed by a given exit execution. Checks: (1) `remainingVolume > VOLUME_EPSILON` — not already fully consumed (L435); (2) same symbol (L436); (3) opposite action (L437) — a buy entry can only be closed by a sell exit; (4) in strict mode (`requireExactPosition=true`), closing must have a `positionTicket` matching the lot's `positionTicket` (L440–445); (5) in non-strict mode, a ticketed close must not consume a different ticketed position, but may use a no-ticket entry (L447–449). The comment at L447–449 explains the "loose" matching rule for deals where the broker omitted the entry's ticket link.

  - **L452–476:** Function `consumeOpeningLots(openings, closing, remainingCloseVolume, requireExactPosition, matches): number` — consumes volume from waiting opening lots, oldest first (FIFO). Iterates through `openings` array. For each lot: skips if `remaining <= VOLUME_EPSILON` (all volume matched); skips if `isEligibleOpening` returns false. Computes `matchedVolume = Math.min(remaining, lot.remainingVolume)`. Pushes a `MatchedExecution` pair. Decrements both `lot.remainingVolume` and `remainingCloseVolume`. Returns the leftover unmatched volume. This implements partial close tracking: a 0.5 lot partial close consumes 0.5 from one lot, leaving 0.5 remaining.

  - **L478–506:** Function `pairAtomicDeals(executions): { matches: MatchedExecution[]; openings: OpeningLot[] }` — the main pairing algorithm. Iterates all executions in time order. Entries (`'in'`) are pushed as `OpeningLot`s with full volume. Exits (`'out'`) are first matched against entries with the same `positionTicket` (strict mode, L496–498). If leftover volume remains, a second pass uses the loose rule (non-strict mode, L500–502). Returns both the matched pairs and the remaining opening lots (entries not fully closed). The two-pass approach ensures ticketed exits match their exact positions first, then fall back to unmatched entries.

  - **L508–525:** Function `buildCandleTimeline(candles, timeframe): CandleTimeline` — collects all unique candle open times (converted to seconds, deduplicated via `Set`, sorted ascending). Computes `expectedDurationSeconds` via `getTimeframeSeconds(timeframe)`. Sets `isMonthly` flag by normalizing the timeframe and comparing to `'MN'`. This timeline is used by `alignExecutionToLoadedCandle` to map execution timestamps to specific candles.

  - **L527–573:** Function `resolveExpectedCandleEnd(candleTime, timeline): number` — calculates when a candle ends. For non-monthly timeframes, simply `candleTime + expectedDurationSeconds`. For monthly candles (L534–572): uses three candidate month starts (previous, current, next month) computed via `Date.UTC`. Finds the nearest month start to `candleTime` (L554–562, linear scan). Then computes the next month start after that month. The return value adds the offset between `candleTime` and the nearest month start to the next month start (L572: `nextMonthStart + (candleTime - nearestMonthStart)`). The comment at L541–543 explains why a flat 30-day boundary fails: it can hide January-31 executions or pull March executions into February.

  - **L575–635:** Function `alignExecutionToLoadedCandle(executionTime, timeline): number | null` — maps an execution timestamp to the open time of the candle it belongs to. Returns `null` if the event is outside loaded candles or in a gap. Binary search (L591–602) finds the latest candle with `times[middle] <= executionTime`. If no candle found (event before all loaded candles), returns null (L605). Computes candle end using `resolveExpectedCandleEnd`. Determines the actual boundary: if the next candle is within 1.5× expected duration, uses `nextCandleTime`; otherwise uses `expectedEnd` (L613–617). If `executionTime < candleEnd`, returns `candleTime` (L620). For the latest candle (no next candle) and non-monthly timeframe, allows a "live tail grace" of `max(expectedDuration * 15, 4 hours)` — comment at L624–627 explains fresh trades can arrive before the next candle loads. Otherwise returns null (L634).

  - **L637–650 (partial):** Function `buildExecutionMarker(execution, role, alignedTime, buyColor, sellColor): ChartOverlayMarker` — begins constructing the marker for a single buy/sell. Determines `isBuy` from `execution.action`. Starts building the marker id as `trade-history-${role}-${execution.identity}`. The function is cut off at line 650 (end of this slice).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  None in this slice. This file consumes already-fetched data types (`Deal`, `ClosedPosition`, `ChartTradeHistoryOpenPosition`) but does not make any HTTP/WebSocket calls. It is a pure data transformation and rendering-preparation module.

- **Strengths:**
  1. **L311, L356:** Deduplication via `Map<string, NormalizedDealExecution>` is a robust pattern that handles broker pagination boundary repeats, preventing duplicate arrows/segments.
  2. **L315:** The `as unknown as Record<string, unknown>` cast on L315 enables forgiving field access on raw server data, accommodating different broker API shapes.
  3. **L290–303:** The multi-key sort comparator (time → ticket → entry/exit → identity) ensures deterministic ordering, critical for FIFO matching correctness.
  4. **L427–450:** The `isEligibleOpening` function with strict/loose mode separation correctly handles partial closes and ticket mismatches.
  5. **L527–573:** The monthly candle end calculation using candidate month starts is mathematically sound for varying month lengths (28–31 days), addressing a real-world edge case.
  6. **L575–635:** Binary search for candle alignment is O(log n) and handles real-world broker clock offsets via the live tail grace mechanism.
  7. **L127–128, L140–141:** Constants for epsilon and overlap thresholds are well-documented with engineering rationale tied to visual design requirements.
  8. **L46–84:** Type definitions are precise and well-commented, serving as self-documenting contracts.

- **Issues, Bugs & Risks:**
  1. **L162–180 / L186–203:** Both overlap-detection functions use linear scan (`for` loop through all accepted items). If hundreds or thousands of segments/arrows are rendered, this becomes O(n²) per frame. For dense trade histories (e.g., scalping strategies), this could cause frame drops on mobile devices.
  2. **L206–209:** `toFinitePositiveNumber` uses `Number(value)` which can silently convert unexpected types (e.g., `Boolean` → `0`/`1`, `Date` → timestamp in ms). This could mask data corruption.
  3. **L220–226:** `normalizeAction` replaces whitespace/hyphens with underscores (`replace(/[\s-]+/g, '_')`), but this could mangle actions like `"buy-sell"` into `"buy_sell"` which won't match any known action, silently dropping valid deals.
  4. **L316:** The canceled deal check (`record.canceled === true || record.cancelled === true`) uses strict equality on boolean. If the server sends `"true"` (string) or `1`, the deal won't be filtered out, potentially showing canceled trades on the chart.
  5. **L340–341:** `toPositiveIdentifier(record.ticket)` — if `record.ticket` is `0`, `toPositiveIdentifier` returns `null` because of the `numeric > 0` check. A ticket of `0` is technically valid in some broker systems.
  6. **L417:** `toFinitePositiveNumber(record.volume) ?? 0` — when volume is missing, it defaults to `0`. This means a zero-volume entry will have `remainingVolume = 0`, making it eligible for instant consumption by any matching exit, which could produce incorrect matches if the entry has real volume on the server.
  7. **L544:** `new Date(candleTime * 1_000)` — for very large timestamps (far future), JavaScript's `Date` can overflow. No guard against this.
  8. **L627:** The live tail grace `Math.max(expectedDurationSeconds * 15, 4 * 60 * 60)` — for M15 timeframe, this gives 3.75 hours of grace. If the chart shows many M15 candles, a stale execution from 3+ hours ago could incorrectly map to the latest candle.
  9. **L612–615:** The `1.5×` multiplier for plausible next boundary is somewhat arbitrary. If a broker's candle spacing is exactly 1.5× expected duration, the boundary detection could produce inconsistent results at the edge.
  10. **L494–502:** The two-pass matching (strict then loose) could result in an exit being matched to two different openings if the first pass doesn't fully consume it and the second pass matches to a different lot. This is likely intentional but could confuse debugging.

- **Recommended Changes & Improvements:**
  1. **Overlap detection (L162–203):** Consider spatial partitioning (e.g., grid-based bucketing by price level) to reduce overlap checks from O(n) to O(1) amortized for dense trade histories.
  2. **Type coercion (L206–209):** Add explicit type guards to `toFinitePositiveNumber` to reject `boolean` and `Date` inputs explicitly, preventing silent data corruption.
  3. **Canceled deal check (L316):** Broaden the check to handle string representations: `String(record.canceled).toLowerCase() === 'true' || record.canceled === true`.
  4. **Ticket validation (L340–341):** Document whether ticket value `0` is valid in the target broker ecosystem. If so, change `toPositiveIdentifier` to allow `>= 0`.
  5. **Zero-volume entries (L417):** Add a minimum meaningful volume threshold (e.g., `MIN_MEANINGFUL_VOLUME = 1e-6`) rather than defaulting to `0`, to avoid zero-volume entries polluting the matching pool.
  6. **Live tail grace (L627):** Consider making the grace period timeframe-dependent rather than a fixed `max(duration * 15, 4h)`. For M1 charts, 15 candles = 15 minutes, which is more appropriate than 4 hours.
  7. **`buildExecutionMarker` function:** This function is incomplete in the slice (ends at L650). The remaining portion (L651–1221) should be audited when available to ensure the marker rendering logic correctly handles all edge cases.
  8. **General:** The file is well-structured with clear separation of concerns. The documentation comments are thorough and explain the "why" behind design decisions, which is excellent for maintainability.


---
<!-- chunk:m18-c018 in=8640 out=4471 verified=true -->

## `src/features/chart/chartOverlays/tradeHistory.ts` (Lines 651–1221 of 1221)

- **Purpose:** This is the tail section of a trade history overlay module for a trading chart. It converts atomic trade executions (deals) and fallback closed-position rows into visual markers (arrows) and connector lines drawn on a candlestick chart in MT5 (MetaTrader 5) style. The code handles entry/exit pairing, deduplication, alignment to loaded candle timestamps, and produces a deterministic sorted result containing both arrow markers and entry-to-exit connector line segments.

- **Why We Use It:** This module bridges the gap between raw trade execution data (deals, open/closed positions) and chart rendering. In MT5-style charting, trades are visually annotated with arrows at entry/exit points and thin lines connecting them, providing traders with immediate visual context about where trades were opened and closed relative to price action. The complexity arises from needing to handle multiple data sources (deal feed vs. closed-position fallback), deduplication across sources, and deterministic rendering to avoid unnecessary chart redraws.

---

- **L651–658:** Completion of an execution marker object construction. The `time` is set to `alignedTime` (pre-aligned to a candle boundary), `price` comes from the execution. The `position` property determines vertical placement on the candle: `'atPriceBottom'` for buys (arrow below candle), `'atPriceTop'` for sells (arrow above candle). The `shape` mirrors this: `'arrowUp'` for buys, `'arrowDown'` for sells. Color and size (2) complete the marker definition. This is the final piece of a marker builder function that creates visual annotations at trade execution points.

---

- **L660–674:** `fallbackTradeSignature` creates a composite key from five trade attributes: side, open time, open price, close time, and close price. The comment explains this is used to identify when a closed-position row represents the same trade that was already shown by deal data. The pipe-delimited format with `numberIdentity()` for prices ensures consistent string representation regardless of numeric precision variations.

---

- **L676–682:** `fallbackOpeningSignature` creates a key for an entry execution including its trade ticket. When `positionTicket` is null, it uses the literal string `'no-position'` as a placeholder, allowing entries without tickets to still be uniquely identified. This handles cases where broker data lacks ticket numbers.

---

- **L684–689:** `fallbackOpeningLocationSignature` creates a simpler key using only side, time, and price—no ticket. This is specifically for rows without a position ticket, where ticket-based identification is unavailable. The pipe-delimited combination provides a location-based fingerprint.

---

- **L691–697:** `positionCloseSignature` creates a unique key for a specific exit of a trade. It combines the position ticket, side, close time, and close price. This enables detection when the same exit event appears in multiple data sources, preventing duplicate exit arrow rendering.

---

- **L699–714:** `segmentGeometrySignature` creates a key based on exact chart geometry: color, from-time, from-price, to-time, to-price. The comment explains the motivation: multiple bulk trades opened and closed at identical candle and price coordinates would otherwise stack N identical connector lines on top of each other. This signature enables deduplication so visually identical segments render only once.

---

- **L716–734:** `sortOverlayResult` deterministically sorts both markers and trade history segments. Markers sort by time first, then price (with null coalescing to 0), then id for tiebreaking. Lines sort by fromTime, then toTime, then id. The comment explains the rationale: "A fixed order means the same data always gives the same result, so the chart is not redrawn for nothing." This is critical for React rendering optimization—deterministic output prevents unnecessary re-renders when data hasn't actually changed.

---

- **L736–744:** JSDoc for the main exported function `buildChartTradeHistoryOverlay`. The documentation establishes the contract: "Atomic deals are the source of truth when a completed pair is available. Closed-position rows fill only positions for which the deal feed did not provide a usable pair." This clarifies the data precedence hierarchy. "Events outside the currently loaded candle range are omitted rather than snapped onto the first or last visible candle" specifies the boundary handling philosophy—no clamping, strict exclusion.

---

- **L745–754:** Function signature for `buildChartTradeHistoryOverlay`. It accepts an input object with required properties: `chartSymbol`, `chartTimeframe`, `candles`. Optional array properties with empty defaults: `openPositions`, `deals`, `closedPositions`. Color properties `buyColor` and `sellColor` allow theme customization. The return type is `ChartTradeHistoryOverlay` containing markers and tradeHistorySegments arrays.

---

- **L755–762:** Early-exit guard clauses. Line 756: "No candles, no symbol, or no usable candle times: nothing can be placed"—returns empty overlay if no candles exist. Line 758: Normalizes the chart symbol via `normalizeChartOverlaySymbol()`, returning empty if normalization fails (empty/invalid symbol). Line 761: Builds the `timeline` from candles and timeframe. Line 762: Returns empty if timeline has zero entries. These guards prevent downstream errors and wasted computation on invalid input.

---

- **L764–777:** State initialization for deduplication. `result` starts empty. `markerIds`, `segmentIds`, `segmentGeometryKeys` are Sets for tracking what has already been rendered. The critical deduplication sets: `pairedPositionCloseSignatures`, `pairedOpeningSignatures`, `pairedOpeningLocationSignatures`, `pairedNoTicketOpeningLocationSignatures`, `atomicOpeningPositionTickets`, `pairedFallbackSignatures`. The comment explains: "remember which entries, exits and whole trades are already covered by deals. The closed trade rows later check these sets to avoid drawing the same trade again."

---

- **L779–808:** Deal normalization and entry tracking. Line 780: Normalizes deals via `normalizeDealExecutions()`, filtering by symbol, returning sorted oldest-first. Lines 784–808: For each entry deal (`execution.entry === 'in'`), computes the location signature, then stores it in multiple sets depending on whether a `positionTicket` exists. With ticket: stores ticket in `atomicOpeningPositionTickets` AND stores full opening signature AND location signature. Without ticket: only stores location signature in `pairedNoTicketOpeningLocationSignatures`. This dual-indexing strategy handles both ticketed and ticket-less trade scenarios.

---

- **L810–851:** Open position filtering to avoid duplication with deals. Lines 814–834: Filters `normalizeOpenPositionExecutions()` results, keeping only entries NOT already covered by deals. The filter logic: skip if `pairedNoTicketOpeningLocationSignatures.has(locationSignature)` (ticket-less deal exists at same location), OR for ticketed entries: skip if ticket is in `atomicOpeningPositionTickets` OR location matches `pairedOpeningLocationSignatures`. The comment at L811-813 explains: "Keep the live-position opening as a temporary execution source. This is what preserves the entry arrow during the close handoff when the position disappears before the broker's history endpoint publishes both deals." This handles a race condition where the broker removes positions before deal history catches up.

---

- **L836–851:** Adds retained open position entries to the deduplication sets. Lines 837–851: For each retained execution, adds both the full opening signature and location signature to their respective sets. This ensures subsequent closed-position fallback logic won't duplicate these entries.

---

- **L853–895:** Atomic deal pairing and closure status tracking. Line 854: Combines normalized deals with retained open executions, sorts by time, then passes to `pairAtomicDeals()` which returns `matches` (paired entry-exit pairs) and `openings` (opening lots). Lines 860-863: Sets to track fully-closed vs. partially-open tickets and locations. Lines 864-895: For each paired opening lot, determines closure status: a lot is "fully closed" when `volume > VOLUME_EPSILON && remainingVolume <= VOLUME_EPSILON`. Ticketed entries: if fully closed, add to `fullyClosedPositionTickets`; otherwise add to `partiallyOpenPositionTickets` and remove from fully-closed. No-ticket entries: same logic but using location signatures instead. The deletion on line 875/893 (`fullyClosedPositionTickets.delete()`) handles cases where a ticket appears both fully and partially closed—the partial state takes precedence.

---

- **L897–921:** Drawing arrows for normalized deals. Lines 903-921: Iterates all normalized deals, aligns execution time to loaded candle via `alignExecutionToLoadedCandle()`. If alignment returns null (deal is outside loaded candle range), skips—no arrow drawn. Otherwise builds marker via `buildExecutionMarker()` with entry/role indicator ('open' or 'close'), aligned time, and buy/sell colors. Lines 917-920: Deduplication check—only adds marker if its id is not already in `markerIds`. The comment at L897-902 explains the MT5 philosophy: "the entry arrow shows as soon as the entry exists; the exit arrow and the line come later. Pairing below is therefore only responsible for finite entry-to-exit connector geometry."

---

- **L923–941:** Entry arrows for retained open positions. Lines 924-941: Same pattern as deals—align time, skip if outside loaded range, build marker, check deduplication. These are open-position entries that weren't covered by deals but need arrows anyway.

---

- **L943–1012:** Pair matching and connector line creation. Lines 945-1012: For each atomic match `{opening, closing}`: stores the position ticket close signature in `pairedPositionCloseSignatures` (L952-958), stores opening signatures (L962-973), stores the full trade signature (L976-982). Lines 984-985: If either entry or exit is outside loaded candle range, skip the line (both ends required). Lines 987-1000: Creates segment using opening/closing identity, determines color from action, builds geometry key, checks both segment id AND geometry key for deduplication. Lines 1003-1011: Pushes the segment with fromTime, fromPrice, toTime, toPrice, color, and lineWidth.

---

- **L1014–1052:** Closed position fallback processing. Lines 1016-1052: Iterates `closedPositions` as raw records, normalizes symbol, side, open price, and close price (with fallback to `price_current` when `price_close` is missing). Lines 1030-1038: Special handling for close time—prefers `time_close`, falls back to `time_update`. Lines 1035-1038: "Clock noise" handling: if close time is within 60 seconds before open time, uses open time instead (broker clock skew correction). Lines 1042-1052: Skip conditions: wrong symbol, missing side/prices/times, or close time before open time.

---

- **L1054–1080:** Fallback deduplication against deal data. Lines 1055-1061: Computes ticket, signature, and opening location signature. Lines 1063-1080: Skip the row if any of these conditions hold: (1) ticketed position has fully-closed ticket OR matching close signature, (2) no-ticket location is fully closed, (3) whole trade signature matches. This comprehensive check prevents duplicate rendering when both deals and closed positions describe the same trade.

---

- **L1082–1106:** Identity construction for fallback rows. Lines 1083-1102: Builds composite identities using volume, ticket (or 'no-position'), symbol, side/action, times, and prices. The `openingIdentity` uses prefix `'closed-open'`, `closingIdentity` uses `'closed-close'`. The `rowIdentity` concatenates both with pipe delimiter. Lines 1104-1106: Deduplication within fallback rows themselves via `fallbackRows` Set—handles cases where the same closed position appears twice in the input.

---

- **L1108–1136:** Building execution objects from fallback row data. Lines 1109-1110: Aligns open and close times to loaded candles. Lines 1113-1123: Constructs `openingExecution` with all required fields including identity, ticket, symbol, action, entry type 'in', volume, price, and time. Lines 1126-1136: Constructs `closingExecution` with opposite action (`oppositeAction(side)`)—a buy trade closes with a sell. Note the close time is the raw time, not aligned—alignment happens after this block.

---

- **L1138–1172:** Opening arrow deduplication logic. Lines 1145-1155: Checks if entry arrow is already drawn. For ticketed entries: checks full opening signature (ticket+side+time+price) OR no-ticket location signature. For ticket-less entries: only checks location signature. The comment explains: "A ticketed fallback must only reuse the opening arrow for that exact position. Two independent trades can legitimately open at the same second and price. Location-only reuse is reserved for rows whose broker omitted the position ticket." Lines 1158-1171: Only draws entry arrow if `alignedOpenTime !== null` AND not already represented, with marker id deduplication.

---

- **L1174–1189:** Exit arrow drawing for fallback rows. Lines 1175-1189: Draws exit arrow if `alignedCloseTime !== null`, using closing execution, with deduplication via `markerIds`.

---

- **L1191–1216:** Connector line creation for fallback rows. Lines 1192: Requires both aligned times to be non-null. Lines 1195-1206: Builds segment id, determines color, builds geometry key, checks both segment and geometry deduplication sets. Lines 1207-1215: Pushes the segment object identical in structure to deal-derived segments.

---

- **L1218–1221:** Return statement. Line 1219: Returns `sortOverlayResult(result)`—the final deterministic sort ensures stable rendering order. Lines 1220-1221: Closes the function.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure data transformation/rendering logic module that operates on already-normalized inputs. No HTTP requests, WebSocket connections, or protocol interactions occur here.

---

- **Strengths:**
  1. **Comprehensive Deduplication Strategy (L766-777, L1063-1080):** Multiple sets track different dimensions of duplication (ticket-based, location-based, geometry-based), preventing visual artifacts from redundant data sources.
  2. **Clock Skew Handling (L1033-1038):** The 60-second tolerance for close-before-open is pragmatic—handles broker clock inconsistencies without discarding valid trades.
  3. **MT5 Fidelity (L897-902):** Explicitly follows MT5 behavior of showing entry arrows immediately, not waiting for pairing completion.
  4. **Deterministic Sorting (L716-734, L1219):** Stable output prevents unnecessary React re-renders.
  5. **Geometry-Based Deduplication (L699-714, L987-1000):** Prevents stacking of identical lines from bulk trades at the same chart coordinates.
  6. **Graceful Degradation (L1027-1031):** Fallback from `time_close` to `time_update` handles broker adapter inconsistencies.
  7. **Early Return Guards (L756, L759, L762):** Defensive programming prevents downstream errors.

---

- **Issues, Bugs & Risks:**
  1. **Performance Risk - Set Operations (L1066-1078):** The skip condition for closed positions uses complex nested checks across multiple Sets. For large trade histories, this could become O(n×m) complexity. Consider pre-computing lookup structures.
  2. **Magic Number - 60 Second Tolerance (L1036):** The threshold `60` seconds is hardcoded without documentation of why this specific value was chosen. Should be a named constant with rationale.
  3. **Missing Validation - Volume Coercion (L1083):** `toFinitePositiveNumber(record.volume) ?? 0` silently defaults missing volume to 0. If volume is legitimately 0, this conflates "no data" with "zero volume". Should distinguish these cases.
  4. **Type Casting Vulnerability (L1018):** `position as unknown as Record<string, unknown>` bypasses type safety. If the ClosedPosition interface changes, this won't catch mismatches until runtime.
  5. **Incomplete Exit Arrow Logic (L1174-1189):** The exit arrow is drawn based solely on `alignedCloseTime !== null`, but there's no check against `pairedPositionCloseSignatures` for ticketed exits specifically. This could lead to duplicate exit arrows in edge cases.
  6. **Race Condition Comment Indicates Known Issue (L811-813):** The comment acknowledges a race condition between position removal and deal history publication. While the code handles this, the underlying race condition is a broker/API design issue that should be documented as a known limitation.
  7. **Potential Infinite Loop Risk (L854-856):** If `pairAtomicDeals()` returns malformed data, the iteration could theoretically hang. No defensive timeout or iteration limit is present.

---

- **Recommended Changes & Improvements:**
  1. **Extract Magic Numbers:** Define `CLOCK_SKEW_TOLERANCE_SECONDS = 60` and `VOLUME_EPSILON` as named constants at module level with documentation explaining the rationale.
  2. **Add Type Guards:** Replace `as unknown as Record<string, unknown>` (L1018) with proper type narrowing or validation functions that check required fields exist before casting.
  3. **Volume Field Validation:** Instead of `?? 0` on L1083, add explicit handling: `if (record.volume === undefined || record.volume === null) { skip row }` to distinguish missing volume from zero volume.
  4. **Performance Optimization:** For large trade histories, consider using a Map instead of multiple Sets for deduplication lookups, or pre-compute a combined lookup structure.
  5. **Add Exit Deduplication:** For L1174-1189, add a check against `pairedPositionCloseSignatures` before drawing exit arrows to prevent potential duplicates.
  6. **Document Known Race Condition:** Add explicit comment or documentation about the broker timing issue mentioned in L811-813, including expected behavior and workarounds.
  7. **Add Iteration Safety:** Consider adding a maximum iteration count to the forEach loops (L784, L903, L924, L945, L1016) as defensive programming against malformed input data.
  8. **Improve Error Context:** When markers/segments are skipped due to null alignment, add debug logging with the original time values and timeline bounds for troubleshooting.


---
<!-- chunk:m18-c019 in=8740 out=6141 verified=true -->

## `src/features/chart/chartOverlays/types.ts` (Lines 1–194 of 194)

- **Purpose:** Defines shared TypeScript types and constants for chart overlay rendering in RTX5. Overlays are visual annotations drawn on top of candlestick charts inside a WebView — horizontal price lines (open trades, pending orders, SL/TP, alerts, stop-out levels), candle markers (arrows, circles), and slanted lines joining entry/exit of completed trades. This file establishes the payload schema sent from the React Native side to the Lightweight Charts WebView.

- **Why We Use It:** Centralizes the overlay data contract between the RN builder code and the JS-in-WebView renderer. All other files in the `chartOverlays/` folder and the chart screen consume these types, making them the single source of truth for what overlays exist and what data shapes they carry. The shared empty lists pattern (`EMPTY_OVERLAY_*`) allows React memoization and diff-skipping when no overlays need rendering.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L24:** File header comment block. Describes the full inventory of overlay types in numbered order, explains the WebView architecture (Lightweight Charts library), and identifies downstream consumers ("used by every other file in this folder and by the chart screen"). No code; purely documentation.
  - **L26–L33:** `CHART_LINE_STYLE` is a const object mapping names like `Solid`, `Dotted`, `Dashed` to numeric codes (0–4). The `as const` assertion narrows the type to literal values, enabling exhaustive switch checks downstream. These are the line style enums understood by the Lightweight Charts library.
  - **L35–L37:** `STOP_OUT_MARGIN_LEVEL_FRACTION = 0.5`. Defines the margin level fraction at which stop-out occurs (equity falls to half the used margin). The comment explains it is used to place a stop-out line on the chart.
  - **L39–L40:** `MAX_CLOSED_POSITION_MARKERS = 8`. Limits the number of markers shown for closed trades to prevent chart crowding.
  - **L42–L44:** `MAX_HMR_MARKERS = 3`. Limits "HMR" markers — candles with an unusually big high-to-low range — to 3 maximum.
  - **L46–L56:** `TERMINAL_ORDER_STATUSES` is a `Set` containing strings like `'FILLED'`, `'CLOSED'`, `'CANCELED'`, `'CANCELLED'`, `'REJECTED'`, `'EXPIRED'`, `'DONE'`. These represent order states where the order is finished. Orders in these states are no longer drawn as pending lines. Using a `Set` allows O(1) membership checks.
  - **L58–L68:** JSDoc comment for `ChartOverlayPriceLine`. Explains it represents one horizontal line at a price. Documents the two-part label system (side + value text with separate colors), label placements (`'floating'` vs `'line'`), `labelMinTop` to avoid chart header overlap, `dragKey` for draggable price lines, and `positionControl`/`pendingOrderControl` for rendering close/cancel buttons.
  - **L69–L103:** `ChartOverlayPriceLine` type definition. Fields: `id`, `price`, `color`, `lineWidth`, `lineStyle`, `axisLabelVisible`, `title` are required. Optional two-part label fields (`labelSideText`, `labelValueText`, `labelSideColor`, `labelValueColor`, `labelPlacement`, `labelMinTop`) are at L79–L84. Structured open-position metadata (`positionSide`, `positionVolume`, `positionProfitColor`, `positionLossColor`, `positionTpColor`, `positionSlColor`, `positionLiveBid`, `positionLiveAsk`, `allowHoldStopDrag`) at L89–L97 enable clustered labels, profit/loss coloring, and press-and-hold SL/TP dragging. `dragKey` at L100 is set when the user can drag the line. `positionControl` at L101 uses an inline `import()` type to reference `ChartPositionControl` from outside the folder. `pendingOrderControl` at L102 carries ticket number, session scope, data context signature, chart generation, and symbol for pending order controls.
  - **L105–L114:** `ChartOverlayMarkerPosition` union type: `'aboveBar'`, `'belowBar'`, `'atPriceTop'`, `'atPriceBottom'`, `'atPriceMiddle'`. Describes where a marker sits relative to the candle.
  - **L116–L119:** `ChartOverlayMarkerShape` union type: `'arrowUp'`, `'arrowDown'`, `'circle'`, `'square'`. Describes the visual shape.
  - **L121–L134:** `ChartOverlayMarker` type. Fields: `id`, `time` (Unix seconds), `position`, `color`, `shape` are required. Optional `text`, `size`, `price` (for exact price placement).
  - **L136–L149:** `ChartOverlayTradeHistorySegment` type. Represents a completed trade's entry-to-exit path. Fields: `id`, `fromTime`, `fromPrice`, `toTime`, `toPrice`, `color`, `lineWidth`. Comment at L137–L140 clarifies times are candle-open Unix seconds and prices are exact execution prices from trade history.
  - **L151–L158:** `ChartOverlayPayload` type. Aggregates `priceLines`, `markers`, and `tradeHistorySegments` arrays into one object sent to the WebView.
  - **L160–L170:** `ChartOverlayCandle` type. One candle with `time` (Unix seconds), `open`, `high`, `low`, `close` required, and optional `volume`.
  - **L172–L180:** `ChartOverlayLiveAccount` type. Contains `equity`, `margin`, and optional `marginLevel`. Comment explains these are used for stop-out line calculation.
  - **L182–L193:** Shared empty constant arrays: `EMPTY_OVERLAY_PRICE_LINES`, `EMPTY_OVERLAY_MARKERS`, `EMPTY_OVERLAY_TRADE_HISTORY_SEGMENTS`, `EMPTY_OVERLAY_CANDLES`. Comment at L182–L183 explains: using the same empty object every time lets the screen see "nothing changed" and skip sending identical empty data to the chart. `EMPTY_CHART_OVERLAY_PAYLOAD` at L189–L193 composes the empty payload from those references.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure type-definition file with no network calls.

- **Strengths:**
  - L27–L33: `as const` assertion on `CHART_LINE_STYLE` prevents accidental mutation and enables discriminated union patterns.
  - L48–L56: `Set` for `TERMINAL_ORDER_STATUSES` provides O(1) lookup; including both American (`CANCELED`) and British (`CANCELLED`) spellings handles broker API inconsistency.
  - L184–L193: Shared empty object references (`EMPTY_OVERLAY_*`) enable referential identity checks for React memoization, avoiding unnecessary WebView postMessage calls.
  - L101: Inline `import()` type for `ChartPositionControl` avoids circular dependencies while maintaining type safety.

- **Issues, Bugs & Risks:**
  - L95: `positionLiveBid` and `positionLiveAsk` (L96) carry live market prices inside an overlay type. If the chart re-renders frequently (e.g., tick-by-tick), these fields cause constant object allocation and potential GC pressure on the RN side.
  - L102: `pendingOrderControl` uses an inline object type with specific fields (`ticket`, `sessionScope`, `dataContextSig`, `chartGeneration`, `symbol`). This type is not extracted as a named export, making it harder to validate and reuse in other contexts without duplication.
  - L37: `STOP_OUT_MARGIN_LEVEL_FRACTION = 0.5` is hardcoded. If the broker's stop-out level differs (e.g., 0.3 or 0.7), this constant must be manually updated. No runtime override mechanism exists.
  - L169: `volume` on `ChartOverlayCandle` is optional but no consumer contract enforces whether it must be present; a consumer could accidentally omit it if the data source lacks volume.

- **Recommended Changes & Improvements:**
  - Extract `pendingOrderControl`'s inline type into a named export type (e.g., `PendingOrderControlPayload`) for reuse and validation.
  - Consider making `STOP_OUT_MARGIN_LEVEL_FRACTION` configurable from broker settings rather than a compile-time constant, to support brokers with different stop-out margin levels.
  - Add a JSDoc `@example` block for `ChartOverlayPayload` showing a realistic filled payload to improve developer onboarding.

---

## `src/features/chart/chartPositionControls.ts` (Lines 1–307 of 307)

- **Purpose:** Defines rules, helpers, and validation logic for position controls drawn on the chart overlay. An open trade ("position") gets a line on the chart with interactive buttons (details, TP, SL, close, share, add, reverse) and draggable TP/SL lines. This file validates incoming user intents from the WebView, gates duplicate actions, computes live P/L display values, and provides a reverse-position workflow (close then open opposite).

- **Why We Use It:** The chart WebView sends structured messages (button taps, drag events) back to the React Native app. Without validation, stale messages from previous chart states, duplicate requests, or malformed data could cause double-trades, incorrect P/L display, or UI inconsistencies. This file is the security boundary between the WebView's user gestures and the app's trading logic. It is consumed by `useChartPositionControls` hook, the chart overlay builder, and the chart screen.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L23:** File header comment. Describes the file's purpose (position controls on chart), the button set (details, TP, SL, close, share, add, reverse), the drag mechanism for TP/SL, the intent/message validation pattern, and lists the main pieces (types, `positionControlKey`, `formatPositionLots`, `positionProfitDisplay`, `validatePositionIntent`, `validatePositionLevelIntent`, `createPositionActionGate`, `reverseConfirmedPosition`). Identifies consumers: `useChartPositionControls`, chart overlay builder, chart screen.
  - **L25–L31:** Imports. `PositionItem` and `QuoteItem` from `tradingModels`, `MARKET_QUOTE_STALE_AFTER_MS` from `quotePolicy`, `resolveLivePositionPnl` from `livePositionMetrics`, `normalizeChartOverlaySymbol` from `symbolUtils`, and `parseChartPositionStopDragKey` from `positionStopDragKeys`. Comment at L25–L26 describes the import bundle's purpose.
  - **L34:** `POSITION_ACTIONS` array: `['details', 'tp', 'sl', 'close', 'share', 'add', 'reverse']`. The `as const` assertion narrows each element to a literal type. This defines the universe of valid chart button actions.
  - **L36:** `ChartPositionAction` type alias derived from `typeof POSITION_ACTIONS[number]` — a union of all seven action strings.
  - **L38–L45:** `ChartPositionScope` type. A `Readonly` object with `sessionScope`, `dataContextSig`, `chartGeneration`, and `symbol`. Comment explains: messages from an older chart are ignored because scope mismatch means stale data.
  - **L47–L55:** `ChartPositionControl` type extends `ChartPositionScope`. Adds `positionId`, `positionKey`, optional `modifyDisabledReason`, optional `tradingDisabledReason`, and `fontScale`. This is what the chart receives to render control UI for one position.
  - **L57–L66:** `ChartPositionIntent` type extends `ChartPositionScope`. A button tap message with `type: 'CHART_POSITION_ACTION'`, `positionId`, `positionKey`, `requestId`, `action`, and optional `groupPositionIds`.
  - **L68–L73:** `ChartPositionLevelIntent` type extends `ChartPositionScope`. A TP/SL drag message with `type: 'CHART_TRADE_LINE_DRAG'`, `positionId`, `positionKey`, `requestId`, `dragKey`, `phase` (start/move/end/cancel), `levelRole` (tp/sl), and `price`.
  - **L75–L79:** `positionControlKey` function. Generates a unique key per position using `JSON.stringify([scope, id, symbol])`. Comment at L75–L77 explains: JSON tuples avoid delimiter collisions and never convert broker ticket numbers to `Number`, preserving very long ticket numbers as strings.
  - **L81–L104:** `formatPositionLots` function. Takes `volume` (number) and optional `step`. Returns a formatted string or `'—'` (em dash) for invalid/zero volume (L85). Defines inner helper `countSignificantDecimals` at L87–L91 that counts meaningful decimal places after trailing-zero removal. L93 computes volume's own decimal count. L97–L99: With a step, uses `Math.min(8, Math.max(0, stepDecimals, ceil(-log10(step))))` to match the step's precision. Without a step, uses `Math.min(8, Math.max(2, volumeDecimals))`. L103: Uses `Math.max(decimals, volumeDecimals)` to never round an actual remaining volume to the broker's order increment.
  - **L106–L112:** JSDoc comment for `positionProfitDisplay`. Explains two-tier P/L computation: (1) broker-calibrated live P/L when snapshot moved away from entry, (2) fallback to shared `resolveLivePositionPnl` for newly opened trades. Also documents the stale-quote fallback.
  - **L113–L184:** `positionProfitDisplay` function implementation. Parameters: `position: PositionItem`, optional `quote: Partial<QuoteItem>`, `now = Date.now()`. 
    - L118: `reported = Number(position.pnl)` — server-reported P/L value.
    - L122–L124: If `position.pnlReported === false` or `reported` is not finite, returns `{ value: null, estimated: false }` — signals no authoritative baseline exists.
    - L126: `liquidation` selects `quote?.bid` for buy positions, `quote?.ask` for sell positions.
    - L127–L128: `hasLiquidation` checks that liquidation is a finite number > 0.
    - L129: `stamp` extracts timestamp from `quote?.lastReceivedAt` or `quote?.lastTickAt`.
    - L130–L139: `fresh` check: quote must not be `stale`, must not be `tradable: false`, and timestamp must be within `[-5_000, MARKET_QUOTE_STALE_AFTER_MS]` of `now`. The `-5_000` negative tolerance handles clock skew between server and device.
    - L141–L179: When fresh and hasLiquidation:
      - L142: `direction = position.side === 'buy' ? 1 : -1`.
      - L143–L146: Extracts `currentPrice` and `openPrice`, validates both are finite > 0.
      - L149–L164: Broker-calibrated live P/L: computes `delta = direction * (currentPrice - openPrice)`, adds `swap + commission` as `charges`. If `|delta| > 1e-10`, computes `factor = (reported - charges) / delta`. If factor is finite and positive, and liquidation differs from currentPrice, returns projected P/L as `reported + direction * (liquidation - currentPrice) * factor` marked as `estimated: true`.
      - L170–L178: Fallback for newly opened trades: if `hasOpenPrice` and liquidation is not the same as currentPrice/openPrice, calls `resolveLivePositionPnl` with a sanitized quote (timestamps undefined to avoid re-parsing). Returns `estimated` based on whether the live value differs from reported or liquidation.
    - L182–L183: Final fallback: returns server-reported P/L as `{ value: reported, estimated: false }`.
  - **L186–L214:** `validatePositionIntent` function. Validates a raw button message against scope, position list, and field constraints.
    - L196–L206: Massive boolean chain rejecting messages that: have wrong type, mismatched session/dataContext/generation/symbol, missing/too-long positionId, invalid requestId (not safe integer > 0), unknown action, broken groupPositionIds (not array, > 5000 entries, non-string ids, empty ids, ids > 256 chars, duplicate ids via `Set.size` check), or positionKey mismatch against `positionControlKey`.
    - L209–L211: Finds position by id+symbol in the positions array. Rejects if not found, or `openPrice` not finite > 0, or `volume` not finite > 0.
    - L213: Returns `raw as ChartPositionIntent` — a type assertion after all validations pass.
  - **L216–L233:** `validatePositionLevelIntent` function. Validates TP/SL drag messages.
    - L222: Checks `type === 'CHART_TRADE_LINE_DRAG'` and phase is in `['start','move','end','cancel']`.
    - L225: Delegates to `validatePositionIntent` with `action: raw.levelRole` — reuses button validation for drag messages.
    - L228: Parses `dragKey` via `parseChartPositionStopDragKey`.
    - L229–L230: Cross-validates: target must exist, match positionId, match kind to action, price must be finite number > 0.
    - L232: Returns `raw as ChartPositionLevelIntent`.
  - **L235–L238:** JSDoc comment for `createPositionActionGate`. Describes deduplication (seen requests), busy tracking, listener notifications for UI spinners.
  - **L239–L283:** `createPositionActionGate` factory function.
    - L242–L245: Internal state: `seen` (Set of processed request keys), `busy` (Set of busy position keys), `listeners` (Map of key → Set of callbacks), `requestScope` (string tracking current chart scope).
    - L248: `publish` helper calls all listeners for a given key.
    - L252: `isBusy(key)` returns whether a position key is in the busy set.
    - L255–L259: `subscribe(key, listener)` adds a listener to a position key's group. Returns cleanup function that deletes the listener and removes the group if empty.
    - L263–L273: `claim(intent)` checks if a request should be accepted. L264: Builds `nextScope` from session+dataContext+generation. L267: If scope changed, clears `seen` set. L268: Builds `requestKey` from full scope + requestId. L269: Returns false if request already seen or position is busy. L270: Adds requestKey to seen.
    - L277–L282: `run<T>(key, work)` async method. Throws if position is already busy. Adds to busy, publishes, awaits work, then in `finally` removes from busy and publishes again.
  - **L286–L306:** `reverseConfirmedPosition` function. Takes `deps` object with `close`, `isCurrent`, `openOpposite`.
    - L293: Awaits `deps.close()`.
    - L294: If `!deps.isCurrent()`, returns early (chart changed, don't open new order).
    - L298–L305: Try/catch around `openOpposite()`. On failure, creates an error with a descriptive message including the original error's message, attaches the original error as `replacementFailure` property, and throws.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. The file validates messages from the WebView but does not make HTTP/WebSocket calls itself. It references `resolveLivePositionPnl` from `../trade/livePositionMetrics` which may internally use server data.

- **Strengths:**
  - L196–L206: Extremely thorough validation chain prevents injection of stale/malformed intents. The `normalizeChartOverlaySymbol` comparison at L199 handles symbol casing/alias differences gracefully.
  - L269: Deduplication via `seen` Set prevents double-fire of the same request, even under race conditions.
  - L267: Scope-change detection clears the seen set, ensuring stale request numbers from a previous chart generation don't block new requests in the current generation.
  - L281: `finally` block guarantees busy state cleanup even if `work()` throws — prevents deadlock.
  - L298–L304: Error wrapping with `replacementFailure` preserves the original broker error reason while adding context about what happened (close succeeded, open failed).
  - L78–L79: JSON-tuple key format avoids delimiter collisions that could occur with pipe/colon separators in broker ticket numbers.
  - L84–L103: `formatPositionLots` carefully handles edge cases: non-finite volume, zero volume, step-based precision, and never rounds actual remaining volume below its true decimal precision.

- **Issues, Bugs & Risks:**
  - L153: `factor = (reported - charges) / delta` — if `delta` is very small but > `1e-10`, the factor could be extremely large or numerically unstable. While `1e-10` is a guard, a value like `delta = 1e-9` with `reported - charges = 0.01` gives `factor = 10_000_000`, which produces absurd P/L extrapolations.
  - L203–L205: `groupPositionIds.length > 5000` is an extremely high limit. While it prevents unbounded arrays, 5000 is likely far beyond any real use case and wastes memory for validation checks. A limit of 100–200 would be more practical.
  - L269: `if (seen.has(requestKey) || busy.has(intent.positionKey)) return false` — this means a new requestId for the same position is rejected if the position is still busy. This is intentional (prevents overlapping actions) but means the user cannot queue a second action until the first completes, which could feel unresponsive if the first action has high latency.
  - L277–L278: `if (busy.has(key)) throw new Error('A position action is already pending.')` — this throws an Error inside what appears to be a React-driven flow. If the caller doesn't catch this, it could crash the app. The error is not integrated with the `claim` mechanism.
  - L209: `positions.find(row => row.id === raw.positionId && row.symbol === raw.symbol)` — this is an O(n) scan on every validation call. If the position list is large (hundreds of positions) and validation runs on every WebView message, this could become a performance bottleneck.
  - L171: `const verifiedLiveQuote = { ...quote, lastReceivedAt: undefined, lastTickAt: undefined }` — spreading a potentially large object and then setting two keys to `undefined` creates unnecessary garbage. The `resolveLivePositionPnl` function should accept timestamps as optional parameters instead.
  - L300: String interpolation in error message `${error instanceof Error ? error.message : 'Broker rejected the order.'}` — if the original error message contains sensitive information (account numbers, internal IDs), it leaks into the user-visible error.

- **Recommended Changes & Improvements:**
  - Add a tighter upper bound on `factor` (e.g., cap at a reasonable multiplier like 1000) or add a secondary guard on `delta` magnitude relative to `openPrice`.
  - Reduce `groupPositionIds.length` limit from 5000 to a more realistic value (e.g., 100 or 200) based on actual UI constraints.
  - Replace the O(n) `positions.find()` in `validatePositionIntent` with a pre-indexed Map lookup if positions are validated frequently.
  - Consider making `createPositionActionGate`'s `run` method return a result object instead of throwing, to avoid unhandled exception crashes in React rendering paths.
  - Sanitize error messages in `reverseConfirmedPosition` to avoid leaking internal details to the user-facing error string.

---

## `src/features/chart/ChartPreferencesScreen.tsx` (Lines 1–12 of 12)

- **Purpose:** A thin re-export barrel file. It exposes `ChartSettingsScreen` (from `./ChartSettingsScreen`) under the alias `ChartPreferencesScreen`. This allows the chart preferences route (`app/chart/preferences.tsx`) to import a distinctly-named component without duplicating the implementation.

- **Why We Use It:** The route naming convention (`chart/preferences`) differs from the implementation filename (`ChartSettingsScreen.tsx`). This re-export satisfies the router's expected import path while keeping the actual implementation in a single location. It prevents code duplication and ensures a single source of truth for chart settings UI.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L8:** File header comment block. Identifies this as a naming convenience file. States the route file is `app/chart/preferences.tsx`, that it imports `ChartPreferencesScreen` from here, and that this is the same component as `ChartSettingsScreen`. Explains the real code lives in `ChartSettingsScreen.tsx`.
  - **L10:** Comment: "Re-export the settings screen under the name ChartPreferencesScreen."
  - **L11:** `export { ChartSettingsScreen as ChartPreferencesScreen } from './ChartSettingsScreen'` — re-exports `ChartSettingsScreen` with an alias. The named export `ChartPreferencesScreen` points to the same component object as `ChartSettingsScreen`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure re-export with no runtime logic.

- **Strengths:**
  - L11: Clean re-export pattern with zero duplication. The alias clearly communicates intent to future developers.
  - L1–L8: Thorough header documentation explains the relationship between the route name and the implementation filename, reducing developer confusion.

- **Issues, Bugs & Risks:**
  - No issues observed in this slice. This is a minimal, correctly-formed re-export file.

- **Recommended Changes & Improvements:**
  - None required. The file is minimal, well-documented, and serves its purpose correctly.


---
<!-- chunk:m18-c020 in=7040 out=3176 verified=true -->

## `src/features/chart/chartPricePrecision.ts` (Lines 1–206 of 206)
- **Purpose:** This module determines the appropriate number of decimal places for rendering financial instrument prices on charts. It resolves this by evaluating metadata from symbol details, live quotes, and actual candle prices using a strict priority chain. It specifically addresses the common financial data issue where server metadata (e.g., 8 digits for a forex pair) exceeds the practical precision seen in actual price streams (e.g., 3 digits), clamping the display to the observed reality.
- **Why We Use It:** Financial instruments have varying decimal precisions (e.g., JPY pairs often have 2, XAUUSD 2-3, Crypto 8). Hardcoding precision causes display truncation or excessive clutter. This module abstracts the complex logic of prioritizing server-provided metadata while sanity-checking it against live data, ensuring consistent and readable chart Y-axes.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File header describing the purpose: determining chart decimals via metadata, live quotes, or prices, handling "over-precise" server metadata cases.
  - **L21–25:** Imports shared helpers `normalizePriceDigits`, `resolveDecimalsFromPriceValue`, and `resolveDecimalsFromPriceStep` from `../../utils/pricePrecision`.
  - **L28:** Defines `DEFAULT_CHART_DISPLAY_DECIMALS = 2` as the fallback when no other source is available.
  - **L30–33:** Defines constants for detecting "over-precise" metadata: `OVER_PRECISE_METADATA_DECIMALS = 8` and `OVER_PRECISE_DECIMAL_GAP = 2`.
  - **L35–52:** Defines `ChartDisplayDecimalInput` type containing instrument metadata (digits, point, tick size), live quote details (digits, bid, ask), and candle prices.
  - **L57–59:** Exports `normalizeChartDisplayDecimals`, a direct wrapper around `normalizePriceDigits`.
  - **L64–66:** Exports `normalizeChartPriceStepDecimals`, a wrapper for `resolveDecimalsFromPriceStep`.
  - **L71–77:** Exports `inferChartPriceDecimalsFromValues`, which maps over an array of values, filters for valid numbers, and returns the maximum decimal count found.
  - **L79–102:** Implements `reconcileMetadataDecimalsWithObservedPrices` (internal). Checks if metadata is "over-precise" (metadata >= 8 AND metadata - observed >= 2). If so, returns the `observedPriceDecimals` instead of metadata.
  - **L104–121:** Exports `resolveChartDisplayDecimals`. Destructures input properties: `instrumentDigits`, `instrumentPoint`, `instrumentTickSize`, `liveQuoteDigits`, `liveQuoteBid/Ask/Last`, and `candlePrices`.
  - **L122–128:** Calculates `inferredPriceDecimals` by passing bid, ask, last price, and candle prices to `inferChartPriceDecimalsFromValues`.
  - **L130–138:** Priority 1: Uses `instrumentDigits` passed through the reconciliation logic.
  - **L140–148:** Priority 2: Uses `instrumentPoint` passed through reconciliation.
  - **L150–158:** Priority 3: Uses `instrumentTickSize` passed through reconciliation.
  - **L160–170:** Priority 4: Uses `liveQuoteDigits` (only if `liveQuoteDigitsFromBackend` is true) passed through reconciliation.
  - **L172–180:** Priority 5: Uses `liveQuotePoint` passed through reconciliation.
  - **L182–190:** Priority 6: Uses `liveQuoteTickSize` passed through reconciliation.
  - **L192–195:** Priority 7: Uses `inferredPriceDecimals` directly if available.
  - **L197–201:** Priority 8: Uses raw `liveQuoteDigits` (ignoring backend flag) if defined.
  - **L203–204:** Returns `DEFAULT_CHART_DISPLAY_DECIMALS` (2) as the final fallback.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **Robust Reconciliation (L81–102):** The logic correctly handles cases where server metadata provides excessive precision (e.g., 8 digits) while market data only uses 3, which is common in FX trading.
  - **Granular Fallback Chain (L109–204):** Systematically attempts to derive precision from Instrument Metadata -> Live Quote -> Actual Prices -> Default, ensuring the best available data is used.
  - **Type Safety (L40–52):** Clear interface definition allowing flexible input from various data sources.
- **Issues, Bugs & Risks:**
  - **Redundant Priority Levels (L182–190 vs L197–201):** Priority 6 checks `liveQuoteTickSize`. Priority 8 checks `liveQuoteDigits`. If `liveQuoteDigits` is invalid, it likely doesn't matter, but the order seems slightly unconventional compared to Priority 4 (L160) which already checks `liveQuoteDigits` but restricts it to backend origin.
  - **Inferred Precision Logic (L71–77):** `inferChartPriceDecimalsFromValues` returns the *maximum* decimals found. If one candle has 1 decimal and another has 3, it returns 3. This is safe but assumes consistency.
- **Recommended Changes & Improvements:**
  - Consider consolidating the `liveQuote` priority chain (L160–190) to explicitly handle cases where `liveQuoteDigits` is present but not from the backend, ensuring the priority intent is clear.

---

## `src/features/chart/chartPriceScaleTypography.ts` (Lines 1–21 of 21)
- **Purpose:** Defines standard typography constants for price labels on the chart's Y-axis (Price Scale). These values ensure consistency between the main chart view and any split/split-screen chart panes.
- **Why We Use It:** Centralizing typography constants prevents layout drift between different chart components. It explicitly separates price scale styling from general chart layout settings (like time axis) to avoid unintended side effects.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Header comment explaining the file holds text size settings for the right-side price scale, shared by full and split charts.
  - **L10–16:** JSDoc comment explaining that these values avoid changing Lightweight Charts' internal layout `fontSize` accidentally.
  - **L17:** Defines `CHART_PRICE_SCALE_LABEL_HEIGHT = 17` (pixels).
  - **L18:** Defines `CHART_PRICE_SCALE_LABEL_FONT_SIZE = 12` (pixels).
  - **L19:** Defines `CHART_PRICE_SCALE_LABEL_FONT_WEIGHT = '500'` (Medium weight).
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **Explicit Constants (L17–19):** Provides clear, magic-number-free constants for chart styling.
  - **Good Documentation (L12–16):** clearly explains the rationale for separating these from standard chart layout configs.
- **Issues, Bugs & Risks:** None observed in this slice.
- **Recommended Changes & Improvements:** None.

---

## `src/features/chart/ChartPriceSourceScreen.tsx` (Lines 1–239 of 239)
- **Purpose:** A settings screen allowing users to choose the data source for the chart price line: 'Bid' (sell price) or 'Ask' (buy price). It persists this choice to user preferences.
- **Why We Use It:** Traders often need to visualize specific price streams (e.g., execution price vs. mid price). This screen provides the UI control for this configuration.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Header comment describing the screen as a "Price source" settings page accessible from Chart Preferences, supporting bid/ask selection.
  - **L18:** Imports `FastPressable` as `Pressable` for faster touch response.
  - **L20–25:** Component JSDoc identifying `ChartPriceSourceScreen`.
  - **L27–39:** Imports dependencies: `Ionicons`, `useRouter`, `React`, `StyleSheet`, `useSafeAreaInsets`, `useUserPreferences`, `useTranslation`, `useTheme`, `safeRouterBack`, `FONT_SIZE`, `FONT_WEIGHT`.
  - **L41–50:** Defines `ChartPriceSourceScreenProps` type. Includes `hosted` (boolean), `hostedActive` (boolean), and `onHostedBack` (callback).
  - **L55–59:** Function definition `ChartPriceSourceScreen` taking `hosted=false`, `hostedActive=false`, `onHostedBack`.
  - **L60–62:** Initializes `router` and translation function `t`.
  - **L64–65:** Calculates `themeActive` based on `!hosted || hostedActive` to freeze theme updates when inactive.
  - **L67–70:** Retrieves theme object `T` and `isDark` boolean using the calculated `themeActive` flag.
  - **L72–74:** Memoizes `styles` using `useMemo(() => makeStyles(T, isDark), [T, isDark])`.
  - **L76–79:** retrieves `insets` for safe area, `priceSource` state, and `setPriceSource` action from `useUserPreferences`.
  - **L81–84:** Defines `handleSelect` callback which calls `setPriceSource(source)` ('bid' or 'ask').
  - **L86–94:** Defines `handleBack`. If `hosted` and `onHostedBack` exists, calls it. Otherwise, calls `safeRouterBack` to `/chart/settings`.
  - **L99–102:** Renders root `View` with `styles.screen` and background color `T.bg`. Adds status bar spacer using `insets.top`.
  - **L104–114:** Renders Header `View`. Uses `styles.header`. Applies specific padding logic for iOS (`Platform.OS === 'ios'`) incorporating `insets.left` and `insets.right`.
  - **L115–125:** Renders Back button (`Pressable`). Uses `handleBack`. Includes `Ionicons` arrow.
  - **L127–131:** Renders Title `Text` using `t('Price source')` and an empty spacer `View` for layout balance.
  - **L134–168:** Renders `ScrollView` containing the options card.
  - **L148–155:** Renders "Bid price" row. `Pressable` calls `handleSelect('bid')`. Shows checkmark if `priceSource === 'bid'`.
  - **L157–158:** Renders separator line.
  - **L160–166:** Renders "Ask price" row. `Pressable` calls `handleSelect('ask')`. Shows checkmark if `priceSource === 'ask'`.
  - **L174–238:** Defines `makeStyles(T, isDark)` function.
  - **L177–179:** `screen` style: `flex: 1`.
  - **L182–189:** `header` style: `flexDirection: row`, `height: 48`, conditional `borderBottomColor` based on `isDark`.
  - **L191–192:** `headerBtn` and `headerTitle` styles.
  - **L195–202:** `scrollView` and `scrollContent` styles.
  - **L205–212:** `card` style: `borderRadius: 12`, conditional `backgroundColor` and `borderColor`.
  - **L215–222:** `row` style: `flexDirection: row`, `space-between`, padding.
  - **L225–229:** `rowLabel` style.
  - **L232–236:** `separator` style.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **State Integration (L78–84):** Directly binds UI selection to `useUserPreferences`, ensuring immediate persistence without needing a "Save" button.
  - **Visual Clarity (L152–154, L163–165):** Uses conditional rendering of checkmarks (`Ionicons`) to clearly indicate the active selection.
  - **Layout Stability (L127–131):** Uses a spacer View to center the title despite the absolute positioning of buttons or flex constraints.
  - **Theming Logic (L64–74):** Correctly handles `themeActive` logic for nested/modal views, preventing unnecessary re-renders or calculation errors when hidden.
- **Issues, Bugs & Risks:**
  - **Type Safety (L174):** `makeStyles(T: any, ...)` uses `any` for the theme object `T`. This reduces type safety within the style definition, potentially allowing invalid theme properties to pass unnoticed.
  - **Platform Specificity (L109–112):** iOS-specific padding logic `paddingLeft: 12 + insets.left` is hardcoded. While common in React Native, this requires careful testing if layout requirements change on iOS (e.g., Dynamic Island handling).
- **Recommended Changes & Improvements:**
  - Replace `any` in `makeStyles` (L174) with the specific Theme type interface used in the application to enforce type safety.
  - Ensure `setPriceSource` is robust against rapid taps if the backend update is slow (though `useUserPreferences` usually handles local state efficiently).


---
<!-- chunk:m18-c021 in=6111 out=4020 verified=true -->

## `src/features/chart/chartProtectionDraftLifecycle.ts` (Lines 1–204 of 204)

- **Purpose:** This module manages the lifecycle of "protection drafts" — visual stop-loss/take-profit lines drawn on the chart before a trade is placed. It ensures these draft lines persist on screen until the broker confirms the order or the resulting position is detected, preventing visual glitches where lines vanish and reappear. It provides two pub/sub event channels: one for draft submission events ("a draft was sent") and one for draft execution events ("the broker confirmed/rejected the order").

- **Why We Use It:** Without this abstraction, the trade buttons code and chart screen would need tightly coupled references to manage draft visibility. By centralizing draft ID generation, deduplication guards, and event broadcasting, any consumer (chart screen, trade panel) can subscribe/unsubscribe independently. This is critical for mobile trading UX where visual feedback must feel instantaneous and consistent.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L23:** Header comment block explaining the module's purpose: protecting draft SL/TP lines from vanishing before order confirmation, listing main pieces (types, signature builder, reconciliation function, draft ID guard, two message channels), and usage context.

  - **L25–L33:** `ChartProtectionDraftExecutionEvent` type — a frozen result object with `draftId` (string), `executionConfirmed` (boolean), and optional `ticket` (string) for the broker's position ticket number.

  - **L35–L47:** `ChartProtectionPositionSnapshot` type — a snapshot of position fields used for change detection: `symbol`, `side`, `volume`, `openPrice`, `sl`, `tp`, `openTime`. All fields are `unknown` type, allowing flexible comparison.

  - **L49–L65:** `buildChartProtectionPositionSignature` function — converts a position snapshot into a JSON string fingerprint. Uses `String()` coercion for symbol/side/openTime, `Number()` coercion for volume/openPrice/sl/tp, with fallbacks (`?? ''` or `?? 0`) for missing values. This enables simple string comparison to detect position changes.

  - **L67–L95:** `hasChartProtectionDraftReconciled` function — determines if a draft can be removed. Returns `true` if `terminalTicketObserved` (L80-82: ticket already appears in closed trades). Returns `false` if `currentPosition` is null/undefined (L85-87: position not in list yet). Otherwise returns `true` if `baselineSignature` is undefined (no earlier snapshot) OR if current signature differs from baseline (L91-94: position changed since order sent).

  - **L97–L108:** Internal state declarations. `ChartProtectionDraftExecutionListener` and `ChartProtectionDraftSubmissionListener` function types. `executionListeners` and `submissionListeners` are `Set` collections for subscribers. `activeSubmissionDraftIds` tracks drafts currently being sent. `draftSequence` is a counter for generating unique IDs.

  - **L110–L116:** `createChartProtectionDraftId` function — generates unique draft IDs using format `${scopeKey}:${Date.now().toString(36)}:${draftSequence.toString(36)}`. The sequence wraps at `Number.MAX_SAFE_INTEGER` to prevent overflow. Base-36 encoding keeps IDs compact.

  - **L118–L131:** `tryBeginChartProtectionDraftSubmission` function — marks a draft as "being sent" to prevent double-submission. Trims `draftId`, returns `false` if empty or already in `activeSubmissionDraftIds`, otherwise adds to the set and returns `true`.

  - **L133–L141:** `releaseChartProtectionDraftSubmission` function — clears the "being sent" mark by trimming and deleting from `activeSubmissionDraftIds` if non-empty.

  - **L143–L164:** `publishChartProtectionDraftExecution` function — broadcasts execution result to all subscribers. Trims `draftId`, returns early if empty. Creates `normalizedEvent` via `Object.freeze()` with strict `=== true` check for `executionConfirmed` and conditional `ticket` spread only when non-empty. Invokes all `executionListeners`.

  - **L166–L177:** `subscribeChartProtectionDraftExecution` function — adds listener to `executionListeners`, returns unsubscribe function that deletes the listener.

  - **L179–L190:** `publishChartProtectionDraftSubmission` function — broadcasts draft submission to all subscribers. Trims `draftId`, returns early if empty, then invokes all `submissionListeners`.

  - **L192–L204:** `subscribeChartProtectionDraftSubmission` function — adds listener to `submissionListeners`, returns unsubscribe function that deletes the listener.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is pure in-memory pub/sub logic.

- **Strengths:**
  - L114: Sequence wrap with `% Number.MAX_SAFE_INTEGER` prevents integer overflow.
  - L124, L138: Consistent trimming of draft IDs prevents whitespace-related bugs.
  - L157: `Object.freeze()` prevents accidental mutation of normalized events by listeners.
  - L159: Strict `=== true` comparison avoids truthy/falsy ambiguity.
  - L70-95: Well-structured reconciliation logic with clear precedence (terminal ticket → position existence → signature comparison).

- **Issues, Bugs & Risks:**
  - L105-106: Using `Set` for listeners means insertion order is preserved but duplicates are silently rejected; if same listener function is added twice, only one copy exists — this could confuse developers expecting Set-like behavior.
  - L59-63: `Number()` coercion on unknown types could produce `NaN` for malformed input, which would serialize to `"null"` in JSON, potentially causing signature mismatches.
  - L91-94: When `baselineSignature === undefined`, the function returns `true` immediately, meaning a draft is reconciled even without any position change — this could prematurely remove drafts if baseline is never set.
  - No memory leak protection: listeners are never garbage collected if unsubscribe functions are not called.

- **Recommended Changes & Improvements:**
  - Add explicit handling for `NaN` values in `buildChartProtectionPositionSignature` (e.g., fallback to `0` explicitly).
  - Consider using array with deduplication instead of Set for listeners to make duplicate-addition behavior explicit.
  - Document the lifecycle contract: when must `releaseChartProtectionDraftSubmission` be called after `tryBeginChartProtectionDraftSubmission`?
  - Add debug logging for signature mismatches to aid troubleshooting reconciliation logic.

---

## `src/features/chart/chartRenderIsolation.ts` (Lines 1–66 of 66)

- **Purpose:** Prevents unnecessary chart redraws by creating compact "signature" strings from position data and candle data. Live price ticks change P&L and current price every second, but these fields don't affect chart line geometry. These signatures let the chart screen compare old vs. new data and only rebuild visual elements when structural changes occur, not on every tick.

- **Why We Use It:** Mobile charting performance is critical. Without render isolation, every price tick would trigger React re-renders and canvas redraws, causing jank and battery drain. By isolating structural changes (position ID, symbol, side, SL, TP) from live data (currentPrice, P&L), the chart can skip redraws for non-geometric updates.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L17:** Header comment block explaining the file's purpose: avoiding unnecessary redraws, describing two signature builders (position structural signature and marker candle time signature), and noting it's used by the chart screen.

  - **L19–L21:** Import statements for `PositionItem` from `../../domain/tradingModels` and `ChartOverlayCandle` from `./chartOverlays`.

  - **L23–L41:** `buildChartPositionStructuralSignature` function — creates a signature string for open positions. Starts with position count (`${positions.length}\u001e`). For each position, concatenates: `id`, `symbol`, `side`, `volume`, `openPrice`, `swap`, `commission ?? 'n'`, `openTime`, `sl ?? 'n'`, `tp ?? 'n'`, separated by `\u001f` (unit separator). Uses `\u001e` (record separator) between positions. Comment explains this excludes live price/P&L that change on every tick.

  - **L43–L65:** `buildChartMarkerCandleTimeSignature` function — creates a hash of candle times only (not prices). Uses FNV-1a hash algorithm (L51: well-known simple hash). For each candle: reads time, splits into low/high 32-bit parts (L57-58: `>>> 0` for unsigned conversion), mixes into hash with `Math.imul` and prime `16_777_619` (L59-60). Returns signature string with candle count, first time, last time, and fingerprint (L64). Comment explains this allows retaining marker-input array while forming candle's OHLC changes.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure signature/hash computation.

- **Strengths:**
  - L31, L37: Uses Unicode control characters (`\u001e`, `\u001f`) as delimiters to avoid collision with data content.
  - L53: FNV-1a hash constant `2_166_136_261` is correct for 32-bit FNV offset basis.
  - L57-58: `Number.isFinite()` check before bit operations prevents `NaN` propagation.
  - L59-60: `Math.imul` ensures proper 32-bit integer multiplication (avoids JavaScript's float precision issues).
  - L64: Composite signature includes count, boundaries, and hash — enables quick invalidation detection.

- **Issues, Bugs & Risks:**
  - L35-37: No null-checking on `position` fields beyond `?? 'n'` for optional fields. If `position.id` is undefined, the signature becomes `"undefined..."` which could cause false equality.
  - L56: `Number(candle.time)` could produce `NaN` if time is invalid, but L57 handles this with `isFinite` check — however, the comment doesn't explain what constitutes a "broken" time.
  - L64: If `candles` is empty, `candles[0]?.time ?? ''` returns empty string, but the signature would be `"::${hash}"` which might collide with other empty states.
  - No consideration for timezone or time format normalization — different candle sources might have different time formats.

- **Recommended Changes & Improvements:**
  - Add validation that `position.id` exists before building signature, or use a fallback like `position.id ?? 'unknown'`.
  - Document what constitutes a "broken" time value (negative? zero? non-numeric?).
  - Consider normalizing candle times to a standard format (e.g., Unix epoch) before hashing.
  - Add unit tests for edge cases: empty arrays, single element arrays, positions with all optional fields missing.

---

## `src/features/chart/chartResumeHistoryRefresh.ts` (Lines 1–130 of 130)

- **Purpose:** Determines when the chart should reload historical candle data after the app returns from background. When the app is backgrounded, the live price feed pauses, creating a "hole" in the candle data. This module tracks app state transitions and triggers a single reload when: (1) absence exceeded minimum time, (2) app became active, and (3) first live price arrived (proving connection is alive).

- **Why We Use It:** Without this logic, charts would show gaps in candle data when users switch apps and return. Polling for data would waste battery and network. This stateful helper ensures exactly one reload happens when needed, with no polling overhead, and is testable without React/device APIs.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L21:** Header comment explaining the problem (missing candles during background), the solution (reload on resume when first live tick arrives), and design principles (no React, testable, single reload).

  - **L23–L24:** `CHART_RESUME_HISTORY_REFRESH_MIN_AWAY_MS` constant set to 15 seconds — absences shorter than this are ignored (e.g., permission dialogs, notification shade).

  - **L26–L41:** `ChartResumeHistoryRefreshOptions` type — defines configuration: `waitForFirstLiveTick` (starts listening, calls `onTick`, returns stop function), `refreshHistory` (reloads candles), optional `minAwayMs` (defaults to 15s), optional `now` (clock function for testing).

  - **L43–L49:** `ChartResumeHistoryRefresh` type — defines the returned controller: `handleAppState` (call on app state changes), `dispose` (stop pending waits).

  - **L51–L66:** `createChartResumeHistoryRefresh` factory function — creates the refresh controller. L54: defaults `now` to `Date.now`. L55: defaults `minAwayMs` to constant, ensures non-negative with `Math.max(0, ...)`. L58: `leftAtMs` tracks when app left (null while on screen). L62: `refreshOwed` flag indicates reload is needed but not yet done. L65-66: `stopWaiting` tracks active "wait for first live price" subscription, `disposed` tracks controller disposal.

  - **L68–L72:** `cancelWait` helper — captures `stopWaiting` in local `stop`, nullifies `stopWaiting`, then calls `stop?.()` to clean up the subscription.

  - **L74–L94:** `startWaitingForLiveTick` function — starts waiting for first live price. L76: `ticked` flag prevents multiple ticks. L77: calls `options.waitForFirstLiveTick` with callback. L79-85: callback checks `ticked` and `disposed`, sets `ticked = true`, calls `cancelWait()`, checks `refreshOwed`, sets `refreshOwed = false`, calls `options.refreshHistory()`. L88-91: handles race condition where tick arrives during listener setup — if `ticked` is already true, call `stop()` and return. L93: assigns `stop` function to `stopWaiting`.

  - **L96–L129:** Returned object with two methods. `handleAppState(state)` (L97-122): returns early if `disposed` (L98). If state is `'background'` or `'inactive'` (L100): records `leftAtMs` if null (L103), calls `cancelWait()` (L104), returns. If state is not `'active'` (L110): returns (ignores unknown states). If `leftAtMs` is not null (L113): calculates `awayMs` (L114), nullifies `leftAtMs` (L115), sets `refreshOwed = true` if `awayMs >= minAwayMs` (L116). If `refreshOwed` and `stopWaiting === null` (L119): calls `startWaitingForLiveTick()` (L120). `dispose()` (L124-127): sets `disposed = true`, calls `cancelWait()`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure state machine logic.

- **Strengths:**
  - L55: `Math.max(0, ...)` ensures minimum away time is never negative.
  - L79-85: Tick handler checks both `ticked` and `disposed` flags to prevent stale callbacks.
  - L88-91: Handles race condition where tick arrives before listener is fully set up.
  - L100-106: Correctly handles both `'background'` and `'inactive'` states (iOS/React Native specifics).
  - L113-116: Only triggers refresh if absence exceeded minimum, preventing unnecessary reloads for short interruptions.
  - L119-121: Prevents multiple concurrent waits with `stopWaiting === null` check.
  - Testability: Accepts injectable `now` function and `waitForFirstLiveTick` for mocking.

- **Issues, Bugs & Risks:**
  - L79-85: If `options.waitForFirstLiveTick` throws, the exception propagates uncaught, potentially leaving `stopWaiting` in inconsistent state.
  - L119-121: If `startWaitingForLiveTick` is called multiple times before `refreshOwed` is cleared, it could cause multiple concurrent subscriptions (though `cancelWait()` at L75 mitigates this).
  - No protection against rapid app state toggling (e.g., background → active → background → active within milliseconds) could cause multiple `refreshOwed` flags.
  - `disposed` flag is set but never checked in `startWaitingForLiveTick`'s callback setup — if disposed during setup, the callback might still be registered.

- **Recommended Changes & Improvements:**
  - Wrap `options.waitForFirstLiveTick` in try-catch to handle errors gracefully.
  - Add additional guard in L79 to check `disposed` before processing tick (already partially done, but could be clearer).
  - Consider adding debounce logic for rapid app state changes to prevent multiple `refreshOwed` flags.
  - Document the expected call sequence for `handleAppState` to clarify when multiple calls are safe.
  - Add unit tests for race conditions: tick during setup, dispose during callback execution, rapid state toggling.


---
<!-- chunk:m18-c022 in=7436 out=4299 verified=true -->

## `src/features/chart/ChartScreen.constants.ts` (Lines 1–400 of 400)

- **Purpose:** This file centralizes all magic numbers, layout constants, type definitions, and pure utility/helper functions used by the chart screen in the RTX5 mobile trading application. The chart is rendered inside a WebView using the Lightweight Charts library, and this file provides the configuration constants sent to that WebView as well as helper functions for trade volume calculations, stop-loss/take-profit price resolution, and overlay positioning.

- **Why We Use It:** Extracting all chart-related constants and helpers into a single file prevents scattered magic numbers across multiple components, makes visual tuning reproducible, and provides shared utility functions for trade volume validation and price placement. The file serves as the contract between the React Native chart orchestration layer and the embedded Lightweight Charts WebView, ensuring consistent behavior across the trade execution UI.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L21:** File header comment block. Describes the file's purpose: shared numbers, small types, and helper functions for the chart screen. Explains that the chart is drawn in a WebView using Lightweight Charts. Lists three main sections: sizes/limits for chart parts, timeframe list/types, and helper functions. Provides a glossary of trading terms (lot, margin, free margin, SL/TP, pending order) for developers unfamiliar with trading terminology.

  - **L23–L26:** Import statements. Imports `TradeVolumeBounds` type and `resolveTradeVolumeBounds` function from a trade volume utility, `normalizeSymbol` from a domain symbols module, and `CANDLE_HISTORY_TIMEFRAMES` from a timeframe utilities module. These dependencies provide lot size validation logic, symbol name normalization, and the canonical list of chart timeframes.

  - **L28–L30:** Defines `CHART_TRADE_SLIDER_THUMB_SIZE = 20` — the pixel size of the round handle on the trade slider. This constant controls the visual size of the draggable thumb element in the trade volume picker.

  - **L32–L37:** Defines fallback dimensions for the symbol/price header overlay in the chart's top-left corner: `CHART_META_FALLBACK_WIDTH = 196`, `CHART_META_FALLBACK_HEIGHT = 34`, `CHART_META_DEFAULT_LEFT = 12`, `CHART_META_DEFAULT_TOP = 10`. These are used before the component's actual measured size is available, ensuring stable initial layout.

  - **L39–L47:** Defines constants for the mini chart preview inside the trade panel: `CHART_TRADE_MINI_PREVIEW_AXIS_WIDTH = 72`, `CHART_TRADE_MINI_PREVIEW_LEFT_PAD = 0`, `CHART_TRADE_MINI_PREVIEW_HEIGHT = 316`, `CHART_TRADE_MINI_PREVIEW_TOP_PAD = 14`, `CHART_TRADE_MINI_PREVIEW_BOTTOM_PAD = 16`, `CHART_TRADE_MINI_PREVIEW_TAG_WIDTH = 68`, `CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT = 22`. These control the layout of the small embedded chart preview within the trade configuration panel.

  - **L49–L50:** Defines `CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH = 62` — the minimum width of the price scale displayed on the right side of the chart, ensuring readable price labels.

  - **L52–L53:** Defines `CHART_DRAWING_MAGNET_THRESHOLD_PX = 18` — the snap distance for the drawing magnet feature; when drawing lines, points within 18 pixels of a candle price will snap onto that candle's price level.

  - **L55–L58:** Defines normal candle chart bar visibility constants: `CHART_DEFAULT_VISIBLE_BAR_MAX = 88`, `CHART_DEFAULT_VISIBLE_BAR_TARGET_PX = 8`, `CHART_DEFAULT_VISIBLE_BAR_MIN = 42`. These control how many candle bars are shown in the normal (non-area) chart mode.

  - **L60–L70:** Defines area chart constants: `CHART_AREA_VISIBLE_BAR_MAX = 500`, `CHART_AREA_VISIBLE_BAR_TARGET_PX = 0.65`, `CHART_AREA_VISIBLE_BAR_MIN = 120`, `CHART_AREA_TIME_SCALE_MIN_BAR_SPACING = 0.5`, `CHART_AREA_LINE_WIDTH = 1`. The comments explain that area charts stay faithful to every candle close by allowing subpixel spacing, compressing history more tightly than candle charts. The line width of 1 pixel ensures crisp rendering.

  - **L72–L75:** Defines default time scale bar spacing: `CHART_DEFAULT_TIME_SCALE_BAR_SPACING = 9`, `CHART_DEFAULT_RESET_BAR_SPACING_MAX = 11`, `CHART_DEFAULT_RESET_BAR_SPACING_MIN = 5`. These control the default zoom level and the bounds when the user resets the chart view.

  - **L77–L97:** Defines right offset and zoom bounds for the time scale: `CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET = 7`, `CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING = 0.875`, `CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING = 28`. The extensive comment block explains why right offset is non-zero: with `rightOffset=0`, the last candle is flush against the right edge, and when the next candle forms, it renders off-screen. The comments document that values were measured from live MT5 mobile (1080x2400 @ 400dpi/DPR 2.5), with max zoom-in at 70px and min zoom-out at 2.1875px, giving a 32x (2^5) pinch-zoom span.

  - **L99–L106:** Defines time scale edge behavior flags: `CHART_TIME_SCALE_FIX_LEFT_EDGE = false`, `CHART_TIME_SCALE_FIX_RIGHT_EDGE = false`. Setting both to false allows users to freely scroll the chart without edge-clamping, enabling them to pull candles off-screen and back without snapping.

  - **L108–L125:** Defines grid line styling constants: `CHART_GRID_LINE_STYLE = 4` (SparseDotted), `CHART_GRID_HORIZONTAL_LINE_COUNT = 32`, `CHART_GRID_FIRST_INTERIOR_HORIZONTAL_OFFSET = 28`, `CHART_GRID_HORIZONTAL_SPACING = 28`. The extensive comment explains LightweightCharts v5 LineStyle enum values and notes that v4 typings used different ordering. The grid dimensions match measured MT5 mobile reference recordings with 32x28 CSS px cells, 4px dash/3px gap, and 0.85px stroke width.

  - **L127–L131:** Defines vertical grid spacing: `CHART_GRID_VERTICAL_SPACING = 32`, `CHART_GRID_DASH_PATTERN = '4 3'`. These match MT5 mobile's measured visual spacing for vertical guides.

  - **L133–L138:** Defines grid stroke and axis divider styling: `CHART_GRID_STROKE_WIDTH = 0.85`, `CHART_AXIS_DIVIDER_STROKE_WIDTH = 1`, `CHART_AXIS_DIVIDER_DARK_COLOR = 'rgba(148,163,184,0.38)'`, `CHART_AXIS_DIVIDER_LIGHT_COLOR = '#CBD5E1'`. These provide theme-aware colors for the axis divider lines in dark and light modes.

  - **L140–L142:** Defines candle opacity: `CHART_CANDLE_RENDER_OPACITY = 1`, `CHART_BEARISH_CANDLE_RENDER_OPACITY = 1`. Values of 1 mean fully solid candles matching MT5's `#26A69A` (bullish) and `#EF5350` (bearish) colors.

  - **L144–L148:** Defines tap menu behavior constants: `CHART_TAP_MENU_PADDING = 10` pixels from edges, `CHART_TAP_MENU_LOT_INPUT_SUPPRESSION_MS = 450` milliseconds. The suppression prevents the tap menu from opening when the user taps to close the lot size editor.

  - **L150–L151:** Defines `CHART_TRADE_INLINE_FOOTER_FALLBACK_HEIGHT = 72` — the fallback height of the trade bar before measurement.

  - **L153–L155:** Defines `CHART_TRADE_COMPACT_SHEET_TOP_GAP = 0` — the compact sheet expands to the divider below the chart toolbar, keeping the toolbar fully visible without artificial spacing.

  - **L157–L160:** Defines trade panel and lot picker dimensions: `CHART_TRADE_SHEET_TOP_GAP = 10`, `FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT = 44`, `FOOTER_LOT_PICKER_VALUE_ITEM_WIDTH = 56`.

  - **L162–L164:** Defines `CHART_VIEWPORT_TOUCH_FAILSAFE_MS = 2500` — a safety timeout to release viewport touches after 2.5 seconds if the touch end event never fires (common on iOS WKWebView gesture capture issues).

  - **L166–L168:** Defines symbol picker prefetch settings: `CHART_SYMBOL_PICKER_PREFETCH_LIMIT = 8`, `CHART_SYMBOL_PICKER_PREFETCH_DELAY_MS = 32`. The picker loads data for at most 8 symbols ahead of time with 32ms delay between each.

  - **L170–L171:** Defines `timeframes = [...CANDLE_HISTORY_TIMEFRAMES]` — spreads the canonical timeframe list (M1, M5, M15, M30, H1, H4, D1, W1, MN) into a local array for chart timeframe selection.

  - **L173–L179:** Defines type `ChartTapMenuViewport` with fields `x`, `y`, `width`, `height` — represents the position and size of the chart area for tap menu placement.

  - **L181–L187:** Defines types for trade UI state: `ChartTradeTypeTabLayout = { x: number; width: number }` for order type tab positioning, `ChartTradePreviewDragKey = 'entry' | 'stopLimit' | 'sl' | 'tp'` for identifying which draggable line is being manipulated, and `TextInputCommitEvent = { nativeEvent: { text: string } }` for text input confirmation events.

  - **L189–L195:** Defines `clampValue(value, min, max)` function marked as `'worklet'` for react-native-reanimated. The worklet annotation allows this function to run on the animation thread. Returns `Math.min(Math.max(value, min), max)` to clamp a value within bounds.

  - **L197–L209:** Defines `clampOverlayOffset(value, containerSize, overlaySize)` function, also marked as `'worklet'`. Keeps a popup (like the tap menu) fully inside its container with padding on each side. Uses `clampValue` with minimum padding of `CHART_TAP_MENU_PADDING` and maximum of `containerSize - overlaySize - CHART_TAP_MENU_PADDING`, ensuring the overlay stays visible within bounds.

  - **L211–L217:** Defines `formatLooseTradeVolumeLabel(value, bounds?)` function. Formats a lot size using the symbol's decimal precision but strips trailing zeros (e.g., `0.10` becomes `"0.1"`). Resolves bounds, gets decimals, uses `toFixed(decimals)` then `Number().toString()` to remove unnecessary zeros.

  - **L219–L253:** Defines `resolveMaxTradeVolumeForMargin(freeMargin, marginPerLot, bounds)` function. Calculates the largest lot size affordable with available free margin, rounded down to a valid step size. Returns 0 when no trade is possible. Key logic: checks for valid finite `freeMargin > 0` and `marginPerLot > 0` (L227); calculates raw volume as `Math.min(resolved.maxVolume, freeMargin / marginPerLot)` (L232); returns 0 if below minimum lot size (L235-237); rounds to valid step using `minVolume + Math.floor((rawMaxVolume - minVolume) / stepVolume + 1e-9) * stepVolume` where `1e-9` protects against floating-point rounding errors (L241-243); clamps final result between 0 and maxVolume using the symbol's decimals (L246-252).

  - **L255–L266:** Defines `getChartTradeContractSize(symbol)` function. Returns a rough contract size (units per lot) based on symbol name heuristics: returns 100 for gold (XAU) and silver (XAG), 1 for Bitcoin (BTC) and Ethereum (ETH), 10 for stock indices (US30, SPX, NAS, GER, UK), and defaults to 100,000 for currency pairs. Uses `normalizeSymbol()` to standardize the symbol name before checking.

  - **L268–L282:** Defines `resolveTradeStopPreviewPrice(kind, entryPrice, side, offset, roundPrice)` function. Calculates initial SL/TP line placement: `direction = 1` for buy, `-1` for sell; `signedOffset = offset * direction` for TP, `-offset * direction` for SL; returns `roundPrice(entryPrice + signedOffset)`. This correctly places TP above entry for buys and below entry for sells, and SL below entry for buys and above entry for sells.

  - **L284–L290:** Defines type `ChartVisiblePriceRange = Readonly<{ from: number; to: number }>` — represents the lowest and highest prices currently visible on the chart.

  - **L292–L319:** Defines `resolveVisiblePendingEntryPrice(visibleRange, roundPrice)` function. Calculates midpoint of visible price range for new pending order placement. Returns `null` if visible range is invalid (L301-308). Calculates midpoint as `visibleRange.from / 2 + visibleRange.to / 2` (L312) to match MT5 behavior of starting new pending types at the plot center. Validates midpoint > 0 (L315) and returns rounded price only if finite and positive (L318).

  - **L321–L399:** Defines `resolveVisibleTradeStopPreviewPrice(kind, entryPrice, side, offset, minimumPriceStep, visibleRange, roundPrice)` function. Places SL/TP lines while ensuring visibility outside header/footer zones. Key logic: calculates fallback price if entry or visible range invalid (L334-348); computes lower/upper bounds and range span (L352-354); determines direction based on side and kind (L355); sets minimum offset using `minimumPriceStep` or `Number.EPSILON` (L358-360); applies 15% edge padding to keep guides out of header/sheet zones (L362-365); calculates padded and full directional room in the line's direction (L367-375); returns fallback if entry is at/past screen edge (L377-380); selects smallest of requested offset, 18% of visible height, and available room (L382-390); returns fallback if visible offset is not positive (L392-395); returns `roundPrice(entryPrice + direction * visibleOffset)` (L398).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file contains only constants, types, and pure functions with no network calls or API interactions.

- **Strengths:**
  - **L1-21:** Excellent documentation with trading terminology glossary makes the file accessible to developers unfamiliar with trading concepts.
  - **L81-94:** Thorough justification for right offset with specific MT5 mobile measurements (1080x2400 @ 400dpi/DPR 2.5) provides empirical grounding for the constants.
  - **L110-121:** Detailed LightweightCharts v5 LineStyle enum documentation prevents confusion about enum value ordering differences between versions.
  - **L192-195, L201-202:** Worklet annotations on clamp functions enable use on the animation thread, critical for smooth reanimated gestures.
  - **L227-253:** Robust `resolveMaxTradeVolumeForMargin` with proper handling of edge cases: non-finite values, zero margin, step rounding with epsilon protection against floating-point errors.
  - **L321-399:** Sophisticated `resolveVisibleTradeStopPreviewPrice` with multi-layer fallback logic ensures SL/TP lines remain visible outside header/footer zones regardless of chart state.

- **Issues, Bugs & Risks:**
  - **L261-263:** The `getChartTradeContractSize` function uses heuristic symbol matching that could produce incorrect results. For example, a symbol like "USDXAU" would incorrectly match XAU and return 100 instead of potentially a different contract size. The function assumes symbol naming conventions that may not hold for all broker symbol mappings.
  - **L243:** The `1e-9` epsilon in step rounding is a reasonable protection against floating-point errors, but the magic number could be extracted to a named constant with documentation explaining why this specific epsilon value was chosen.
  - **L365:** The 15% edge padding (`rangeSpan * 0.15`) is a magic number without explanation of why 15% was chosen over other values. The comment explains the purpose but not the rationale for this specific percentage.
  - **L389:** The 18% preferred visible offset (`rangeSpan * 0.18`) is another undocumented magic number percentage.
  - **L378, L393:** Using `!(condition)` instead of `!condition` is unnecessarily verbose and could reduce readability, though it is functionally correct.

- **Recommended Changes & Improvements:**
  1. **L243:** Extract the `1e-9` epsilon to a named constant like `FLOATING_POINT_EPSILON` with a comment explaining it prevents cumulative floating-point rounding errors in step calculations.
  2. **L261-266:** Add documentation about the heuristic nature of contract size inference and consider adding unit tests for edge cases like ambiguous symbol names (e.g., symbols containing multiple matches).
  3. **L365, L389:** Extract the 15% and 18% percentages to named constants like `EDGE_PADDING_RATIO = 0.15` and `PREFERRED_VISIBLE_RATIO = 0.18` with comments explaining the visual rationale for these specific values.
  4. **L378, L393:** Replace `!(condition)` with `!condition` for cleaner, more idiomatic TypeScript.
  5. **General:** Consider adding a visual diagram or ASCII art showing the relationship between header zone, footer zone, and the visible price range to help developers understand the spatial logic in `resolveVisibleTradeStopPreviewPrice`.
  6. **L171:** The spread operator `[...CANDLE_HISTORY_TIMEFRAMES]` creates a defensive copy, which is good practice, but consider whether this copy is actually necessary or if direct reference would suffice for performance.


---
<!-- chunk:m18-c023 in=10186 out=3049 verified=true -->

## `src/features/chart/ChartScreen.styles.ts` (Lines 1–650 of 2896)

- **Purpose:** This file provides a comprehensive, theme-aware style sheet for the chart screen in the RTX5 mobile trading application. It covers layout, colors, and typography for all visual elements including headers, chart containers, trade receipts, order panels, symbol pickers, and toolbar controls. The styles are designed to be built once per theme (dark/light) and cached for performance.

- **Why We Use It:** This is a centralized style definition file that ensures visual consistency across the chart screen and its sub-components. It exists to prevent style duplication, handle dark/light theme switching efficiently, and work around Android Fabric/Yoga rendering quirks. The file is consumed by `ChartScreen.native.tsx` and related chart components like trade controls and symbol overlays. The caching pattern prevents expensive StyleSheet recreation when switching between themes.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–30:** File header comment explaining the file's purpose, structure, and usage context. Mentions that styles cover the chart screen WebView wrapper, trade panel, and various UI controls. Notes that tests read this file as text, so style names must remain exact.

  - **L34–38:** Import statements for constants (`FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT`), theme colors (`GDark`, `GLight`, `ThemeColors`), spacing/font utilities, React Native core (`StyleSheet`, `Platform`), and header positioning (`MENU_BTN_GUTTER`, `MENU_BUTTON_VISUAL_LEFT`). These provide the foundation for theme-aware styling.

  - **L41–42:** Cache variables for dark and light theme style sheets. Initialized as `null` to enable lazy creation on first access.

  - **L44–61:** `makeStyles()` factory function that returns cached styles for standard themes or creates fresh styles for custom themes. Uses `??=` (nullish coalescing assignment) to cache only when needed. Lines 50–52 handle dark theme, L55–57 handle light theme, L60 creates fresh for other themes.

  - **L64–82:** `createChartStyles()` function begins. L67–70 calculate layout insets for symbol alignment with menu button. L75–82 define core color constants: `APP_BG`, `CHART_CANVAS_BG` (white in light mode), `BOTTOM_AREA_BG`, `BLUE`/`RED` for trading actions, `TEXT_MUTED`, `HEADER_CONTROL_COLOR`, and `TOOLBAR_TEXT_STYLE`.

  - **L84–99:** Trade panel color palette definitions. L89–99 define background, panel, soft/active fills, borders, and four text shades for the trade order sheet. Comments explain this prevents dark theme switches from leaving light panels behind.

  - **L101–119:** `StyleSheet.create()` begins. L103–105 `flex1` fills available space. L108–112 `chartScrollContent` allows scroll growth. L115–119 `chartScrollContentCompactLocked` locks to screen height with overflow hidden.

  - **L121–146:** Calendar overlay and container styles. L123–128 dark overlay with centering and high zIndex (9999). L131–146 date picker card with rounded corners, glass background, borders, and shadows using both iOS and Android elevation.

  - **L148–155:** `screen` background style (L149) and `headerWrapper` with background color and zIndex (L152–155).

  - **L157–169:** Legacy top bar styles: `topBar` row layout (L158–165) and `topBarSide` width (L167–169).

  - **L171–185:** Compact header styles (L173–185): row layout with spacing, minimum height 58px, background color conditional on theme, transparent bottom border.

  - **L187–205:** Menu button styles: `chartHeaderMenuButton` (L188–195) uses `MENU_BTN_GUTTER` width and padding. `chartCrosshairButton` (L198–205) square button with border radius.

  - **L207–236:** Symbol section styles: `symbolSection` (L209–213) has numeric maxWidth 360 to prevent Android Fabric collapse. `symbolSectionTapTarget` (L216–224) uses calculated `COMPACT_SYMBOL_DROPDOWN_LEFT_INSET`. `symbolSectionContent` (L228–236) avoids negative margins that cause Yoga clipping.

  - **L238–260:** Flag and symbol name styles: `flagCircle` (L239–246) round currency flags with borders. `flagOverlap` (L248–250) negative margin for overlapping flags. `symbolNameRow` (L255–260) row with gap for name/chevron/badge.

  - **L262–293:** Symbol text styles: `symbolText` (L266–275) uses explicit lineHeight and `TEXT_METRICS` to prevent Android font clipping, `flexShrink: 0` prevents crushing. `fxBadge` (L278–286) and `fxBadgeText` (L288–293) for category badges.

  - **L295–323:** Meta information rows: `symbolMetaRow` (L296–303) with max-width constraint. `symbolSubText` (L305–313) small details text. `symbolOhlcRow` (L316–323) OHLC price row with no-wrap flex.

  - **L325–351:** OHLC pair styles: `symbolOhlcPair` (L327–331) label/value container. `symbolOhlcLabel` (L334–341) uses `fontVariant: ['tabular-nums']` for equal-width digits. `symbolOhlcValue` (L344–351) price value styling.

  - **L353–380:** Header actions viewport: `compactHeaderActionsViewport` (L354–359) flex container with max-height 48. `compactHeaderActionsContent` (L362–371) scrollable row with gap spacing. `compactHeaderToolbarSlot` (L374–380) uniform 44dp button slots.

  - **L382–394:** Text-based toolbar slots: `compactHeaderToolbarTextSlot` (L383–388) auto-width. `compactHeaderTimeframeText` (L391–394) timeframe label styling.

  - **L396–446:** Legacy price section: `priceSection` (L398–402) center alignment. `quoteSection` (L405–408) right-aligned quotes. `quoteRow` (L411–416) row layout. `quoteValueText` (L419–425) large tabular-nums price. `quoteValuePlaceholder` (L428–430) grey placeholder. `livePriceText` (L433–439) main price. `priceChangeText` (L441–446) change percentage.

  - **L448–486:** Balance section: `rightSection` (L450–455) with translateY offset. `balanceContainer` (L458–460) right-aligned block. `balanceLabel` (L463–470) uppercase small label. `balanceText` (L473–479) large balance amount. `currencyText` (L482–486) currency code.

  - **L488–536:** Header actions and account indicators: `headerActions` (L489–494) icon row. `headerTitleContainer` (L496–500) centered title. `headerTitleText` (L502–506) title styling. `accountDot` (L509–513) round indicator. `dotDemo` (L515–517) profit color. `dotLive` (L519–521) yellow/orange. `accountTypeText` (L524–528) type label. `textDemo`/`textLive` (L530–536) text colors.

  - **L538–576:** Main card and chart container: `card` (L540–543) transparent background. `chartContainer` (L546–552) flex fill with overflow hidden. `chartContainerRow` (L556–559) absolute-fill row for split panes. `chartContainerRowFrozen` (L561–563) top-aligned during resize. `chartViewport` (L566–570) individual pane. `chartTradeReceiptViewportOverlay` (L573–576) absolute overlay area.

  - **L578–650:** Trade receipt styles: `chartTradeReceiptHost` (L580–588) absolute positioned at bottom with high zIndex. `chartTradeReceiptBar` (L592–611) thin card with colored left border, shadow, and glass background. `chartTradeReceiptSymbol` (L614–621) symbol text with flex-grow. `chartTradeReceiptSide` (L624–631) buy/sell indicator. `chartTradeReceiptVolume` (L634–644) volume with tabular-nums. `chartTradeReceiptDoneButton` (L647–650) done button tap area (incomplete at line 650).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure styling file with no network calls or API contracts.

- **Strengths:**
  - **L41–42, L50–52, L55–57:** Excellent caching pattern using `??=` prevents redundant style sheet creation for standard themes.
  - **L69, L222:** Proper calculation of layout insets with `Math.max(0, ...)` prevents negative values that break Yoga layout.
  - **L208, L264–265, L273:** Explicit comments and use of numeric maxWidth (360, 180) instead of percentage values prevents Android Fabric/Yoga 3.x rendering bugs.
  - **L269, L337, L346, L423, L437, L477:** Consistent use of `fontVariant: ['tabular-nums']` ensures digits don't jump during updates.
  - **L84–99:** Comprehensive trade panel color palette prevents theme switching artifacts.
  - **L141–145, L605–609:** Proper cross-platform shadow implementation using both iOS shadow properties and Android `elevation`.

- **Issues, Bugs & Risks:**
  - **L41–42:** Cache variables are module-level mutable state. If `makeStyles()` is called with different `T` objects that equal `GDark`/`GLight` by value but aren't the same reference, cache won't work correctly. This could happen if theme objects are recreated.
  - **L127:** `zIndex: 9999` is extremely high and may cause stacking context issues with other overlays in complex screens.
  - **L162:** `paddingLeft: 56` appears to be a magic number without explanation of its source or relationship to other layout values.
  - **L249:** `marginLeft: -10` for flag overlap may cause rendering issues on some Android devices if not properly tested.
  - **L581:** `position: 'absolute' as any` type cast suggests TypeScript friction, possibly indicating React Native version compatibility issues.
  - **L643:** `fontVariant: ['tabular-nums'] as any` type cast again suggests TypeScript/React Native type definition issues.
  - **L650:** File is incomplete at line 650 (of 2896 total), so we cannot verify the complete implementation.

- **Recommended Changes & Improvements:**
  - **L41–42:** Add comment explaining the cache invalidation strategy or consider using a WeakMap if theme objects can be recreated.
  - **L127:** Reduce `zIndex` to a more reasonable value (e.g., 1000) and document why such a high value is needed, or use theme-provided z-index constants.
  - **L162:** Document the source of `paddingLeft: 56` or derive it from layout constants rather than hardcoding.
  - **L581, L643:** Investigate the type casts and either fix the underlying type definitions or add comments explaining why casts are necessary.
  - Add unit tests for theme switching to verify cache behavior works correctly with different theme object instances.
  - Add comments explaining the Android Fabric/Yoga workarounds to prevent future developers from "fixing" them incorrectly.


---
<!-- chunk:m18-c024 in=9087 out=6111 verified=true -->

## `src/features/chart/ChartScreen.styles.ts` (Lines 651–1300 of 2896)

- **Purpose:** This slice contains the StyleSheet definitions for chart toolbar controls, chart type menus, the trade/order panel, and various quick-action chips and buttons used in the RTX5 mobile trading interface. These styles define the visual appearance and layout of UI components for chart interaction and trade execution.
- **Why We Use It:** These styles are consumed by chart-related components (ChartScreen, TradePanel, ChartTypeMenu, etc.) to provide consistent visual theming with dark/light mode support, proper touch targets for mobile usability, and platform-specific optimizations for iOS/Android.

---

- **L651–654:** The closing properties for a container that uses `alignSelf: 'stretch'` to fill available width, `alignItems: 'flex-end'` to push content to the right edge, and `justifyContent: 'center'` for vertical centering. This pattern is used for right-aligned content containers.

- **L656–663:** `chartTradeReceiptDone` defines the "Done" confirmation text style. Uses `BLUE` color constant for visual consistency with primary actions, `FONT_SIZE.md` for medium-sized text, `FONT_WEIGHT.uiSemibold` for emphasis, `letterSpacing: 0` to prevent spacing issues, and `textAlign: 'right'` to align with the parent container's flex-end alignment.

- **L665–680:** `footerLotKeyboardProxyInput` is a nearly invisible input field positioned absolutely at top-left (1px offset) with tiny 2x2px dimensions. The `opacity: 0.01` makes it effectively invisible while remaining functional. `zIndex: 180` and `elevation: 180` ensure it sits above other UI elements for keyboard input capture in the lot size editor. The transparent colors and zero padding/margin prevent any visual artifacts.

- **L682–687:** `chartTypeMenuLayer` uses `StyleSheet.absoluteFillObject` to create a full-screen overlay layer for the chart type selection menu. `zIndex: 48` and `elevation: 140` position it above most UI elements but below modals, allowing the menu to appear as an overlay on the chart.

- **L689–704:** `chartTypeMenuCard` defines the centered menu card container. `position: 'absolute'` with `alignSelf: 'center'` centers it horizontally. Fixed `width: 228` ensures consistent sizing. `borderRadius: 14` provides rounded corners. Theme-aware `borderColor` and `backgroundColor` adapt to dark/light mode. Shadow properties create depth effect with `shadowOpacity` varying by theme (0.3 dark, 0.12 light), `shadowOffset` pushing down 10px, and `shadowRadius: 24` for soft edges. `elevation: 18` for Android shadow support, `overflow: 'hidden'` clips content to the rounded boundary.

- **L706–714:** `chartTypeMenuOption` defines individual menu option rows. `flexDirection: 'row'` enables horizontal layout, `alignItems: 'center'` vertically centers content, `justifyContent: 'space-between'` pushes left content and right indicator apart. `minHeight: 46` ensures adequate touch target size. `paddingHorizontal: 14` provides horizontal breathing room. `backgroundColor: 'transparent'` allows parent background to show through.

- **L716–719:** `chartTypeMenuOptionDivider` adds a bottom border to separate menu options. Uses `borderBottomWidth: 1` and theme-aware `borderBottomColor` (subtle dark mode variant vs light gray).

- **L721–723:** `chartTypeMenuOptionActive` highlights the selected option with a semi-transparent blue background. Uses theme-aware alpha values (0.16 dark, 0.08 light) with the RGB base of `(37,99,235)` blue color.

- **L725–731:** `chartTypeMenuOptionLeft` contains the icon and text for each option. `flexDirection: 'row'` and `alignItems: 'center'` align content horizontally. `gap: 10` separates icon from text. `flexShrink: 1` allows the container to shrink if needed.

- **L733–737:** `chartTypeMenuOptionText` styles the option label text with theme-aware color (`#E5E7EB` dark, `#0F172A` light), `FONT_SIZE.base` for standard sizing, and `FONT_WEIGHT.medium` for medium weight emphasis.

- **L739–741:** `chartTypeMenuOptionTextActive` overrides text color to `BLUE` when the option is selected, providing visual feedback for the current selection.

- **L743–756:** `chartTopToolbar` defines the toolbar row above the chart. `flexDirection: 'row'` for horizontal layout, `alignItems: 'center'` for vertical centering, `justifyContent: 'flex-start'` left-aligns content. Compact padding (`horizontal: 4`, `vertical: 3`), `marginTop: 8` adds spacing from content above. Theme-aware background. Uses `borderTopWidth: 1` with theme-aware color instead of bottom border, indicating this is the top element of a stacked layout.

- **L758–765:** `chartMetaOverlay` positions the symbol/OHLC overlay box absolutely at top-left of the chart. `position: 'absolute' as any` bypasses TypeScript strict typing for cross-platform compatibility. `zIndex: 30` and `elevation: 24` layer it above chart content but below controls.

- **L767–777:** `chartOverlaySymbolSection` defines the symbol tap area over the chart. Uses absolute positioning at `top: 16`, `left: 8`. The comment explains that `maxWidth: 360` with `alignItems: 'flex-start'` prevents "UNDEFINED-width Yoga shrink collapse on Android"—a critical fix for Android layout engine quirks. `zIndex: 20` and `elevation: 10` position below the meta overlay.

- **L779–789:** `chartMetaOhlc` styles the OHLC (Open/High/Low/Close) values display. `flexDirection: 'row'` with `alignItems: 'center'` aligns labels/values horizontally. `flexWrap: 'nowrap'` prevents wrapping. `gap: 12` provides spacing between data pairs. Compact padding (`horizontal: 8`, `vertical: 4`). Semi-transparent background (0.78 dark, 0.82 light) allows chart visibility underneath. `borderRadius: 6` rounds the container.

- **L791–796:** `chartMetaPair` defines a single label/value pair container. `flexDirection: 'row'` and `alignItems: 'center'` align horizontally. `gap: 4` provides tight spacing between label and value.

- **L798–804:** `chartMetaLabel` styles the small label text (O, H, L, C). Theme-aware color (`#94A3B8` dark, `#64748B` light), `FONT_SIZE.micro` for small text, `FONT_WEIGHT.regular` for normal weight, `letterSpacing: 0.3` for slight character spacing.

- **L806–811:** `chartMetaValue` styles the OHLC value text. `fontSize: FONT_SIZE.xs` slightly larger than label, `FONT_WEIGHT.regular`. The `fontVariant: ['tabular-nums']` enables equal-width digits (monospace-like numbers) for stable alignment.

- **L813–818:** `inlineActionGroup` defines a horizontal row of inline buttons. `flexDirection: 'row'`, `alignItems: 'center'`, `flex: 1` to fill available space.

- **L820–826:** `toolbarButtonRow` is the toolbar container with equal-sized slots. `flex: 1` to fill space, `flexDirection: 'row'` horizontal layout, `alignItems: 'stretch'` for full-height slots, `width: '100%'` full width.

- **L828–833:** `toolbarSlotFirst` defines the first slot in a toolbar (no left border). `flex: 1` for equal width, `alignItems: 'center'` and `justifyContent: 'center'` center content within the slot.

- **L835–842:** `toolbarSlot` defines subsequent toolbar slots with left borders. Same flex/alignment as first slot, plus `borderLeftWidth: 1` and theme-aware `borderLeftColor` to visually separate slots.

- **L844–852:** `toolbarSymbolButton` styles the symbol display button in the toolbar. `flexDirection: 'row'`, `alignItems: 'center'`, `gap: 4` between icon and text, `minHeight: 28` for touch target, `paddingHorizontal: 6` for internal spacing.

- **L854–863:** `toolbarTimeframeButton` styles the timeframe selector button. `width: '100%'` fills slot, `minHeight: 44` for iOS-compliant touch target, `flexDirection: 'row'` horizontal layout, `alignItems: 'center'`, `gap: 3` tight spacing, `paddingHorizontal: 0` removes internal padding (slot handles spacing), `justifyContent: 'center'` centers content.

- **L865–873:** `toolbarComboButton` styles a button with both icon and text. `flexDirection: 'row'`, `alignItems: 'center'`, `gap: 3` between elements, fixed `height: 26`, `paddingHorizontal: 2` minimal padding, `justifyContent: 'center'` centers content.

- **L875–881:** `toolbarIconButton` styles an icon-only button. `width: '100%'` fills slot, `height: 44` matches iOS touch target, `alignItems: 'center'` and `justifyContent: 'center'` center the icon.

- **L883–893:** `toolbarTradeButton` styles the trade button in the toolbar. `width: '100%'`, `minWidth: 44`, `minHeight: 44` ensure adequate touch target, `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'center'` center content, `gap: 2` tight spacing between elements, `paddingHorizontal: 0` removes internal padding.

- **L895–897:** `toolbarTradeButtonLocked` dims the trade button when trading is locked/disabled. `opacity: 0.58` provides visual disabled state indication.

- **L899–903:** `toolbarTrailingGroup` contains buttons at the end of the toolbar. `flexDirection: 'row'`, `alignItems: 'center'` for horizontal layout with vertical centering.

- **L905–910:** `toolbarSeparator` is a thin vertical separator between toolbar sections. Fixed `width: 1`, `height: 16` for a short vertical line, theme-aware background color, `marginHorizontal: 4` provides spacing on both sides.

- **L912–914:** `toolbarFlexSpacer` is a flexible spacer element. `flex: 1` expands to push trailing elements to the right.

- **L916–924:** `redBoxIcon` styles a small red square container behind an icon. `backgroundColor: RED` (error/alert indicator), fixed `width: 24`, `height: 24`, `borderRadius: 4` slight rounding, `alignItems: 'center'` and `justifyContent: 'center'` center the inner icon.

- **L926–937:** `chartTradeSheetLayer` defines the full-screen layer for the trade panel at the bottom. Uses `StyleSheet.absoluteFillObject`, `justifyContent: 'flex-end'` pushes panel to bottom, `zIndex: 120` and `elevation: 120` layer above chart content. The comment explains that collapsed/hidden modes keep the sheet mounted but translated below the host, and `overflow: 'hidden'` clips animations at the safe boundary.

- **L939–943:** `chartTradeSheetBackdrop` is the dimmed overlay behind the trade panel. `StyleSheet.absoluteFillObject` covers full screen, `backgroundColor: 'rgba(0,0,0,0.18)'` provides subtle dark backdrop.

- **L945–960:** `chartTradeSheet` defines the main trade panel (order sheet). `backgroundColor: TRADE_SHEET_BG` themed background, `borderTopLeftRadius: 18` and `borderTopRightRadius: 18` rounded top corners only (bottom edge is flat against screen bottom). `borderTopWidth: 1` with `borderColor: TRADE_SHEET_BORDER`. `overflow: 'hidden'` clips content. Shadow creates depth effect with `shadowColor: '#000'`, upward `shadowOffset` (`height: -8`), theme-aware `shadowOpacity` (0.35 dark, 0.2 light), `shadowRadius: 16`, `elevation: 24`.

- **L962–971:** `chartTradeSheetPending` is the flat pending order variant. Uses `isDark ? T.bg : '#F5F6F8'` background, removes top corner radius and border, disables shadow (`shadowOpacity: 0`, `shadowRadius: 0`, `elevation: 0`) for a flat appearance without depth effect.

- **L973–987:** `chartTradeSheetFrame` positions the panel at the bottom. Absolute positioning with `left: -8`, `right: -8` makes it slightly wider than screen (for edge-to-edge bleed effect), `bottom: 0` anchors to bottom, `zIndex: 40` and `elevation: 40` layer above chart. `chartTradeSheetOverlayFrame` is the overlay variant with `left: 0`, `right: 0` for exact screen width without bleed.

- **L989–1005:** `chartTradeSheetInline` is the inline (non-floating) panel variant. Top-only rounded corners (`borderTopLeftRadius: 18`, `borderTopRightRadius: 18`, bottom corners: 0), `marginTop: 10`, `marginBottom: 14` for spacing, `overflow: 'hidden'`. `chartTradeSheetInlineFloating` removes the margins and adds `flex: 1` for full-height fill mode.

- **L1007–1025:** `chartTradeSheetDragRegion` is the draggable strip at the panel top. `backgroundColor: TRADE_SHEET_BG`, `paddingTop: 2`. Variant styles: `chartTradeSheetDragRegionPending` for pending layout background, `chartTradeSheetDragRegionCompact` with `minHeight: 9` for reduced compact mode, `chartTradeSheetDragSpacer` with `height: 4` as a spacer below the drag region.

- **L1027–1041:** Scroll and drag surface styles for panel content. `chartTradeSheetContent`: `flexGrow: 1`, `paddingBottom: 14` for scrollable content area. `chartTradeSheetContentScroll`: `flex: 1`, `minHeight: 0` for proper flex scrolling behavior. `chartTradeSheetCollapsedDragSurface`: `flex: 1`, `minHeight: 0` for the drag surface when panel is collapsed.

- **L1043–1056:** `chartTradeSheetHandleWrap` is the grab handle container. `alignItems: 'center'`, `justifyContent: 'center'` center the handle, `minHeight: 30`, `paddingTop: 8`, `paddingBottom: 6` for touch area. `chartTradeSheetHandleWrapCompact` reduces to `minHeight: 8`, `paddingTop: 1`, `paddingBottom: 1` for compact mode.

- **L1058–1069:** `chartTradeSheetHandle` is the visual grab handle (rounded gray bar). `width: 52`, `height: 5`, `borderRadius: 999` (fully rounded ends), themed background (`rgba(148,163,184,0.5)` dark, `#CBD5E1` light). `chartTradeSheetHandleCompact` is smaller: `width: 44`, `height: 4`.

- **L1071–1083:** `chartTradeQuickBar` is the quick actions bar at panel top. `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'space-between'` spreads content, `paddingHorizontal: 16`, `paddingBottom: 6`, `gap: 10`. `chartTradeQuickBarActionsOnly` variant uses `justifyContent: 'flex-end'` to push buttons right (no title).

- **L1085–1090:** `chartTradeQuickActions` groups quick action buttons. `flexDirection: 'row'`, `alignItems: 'center'`, `gap: 6` between buttons.

- **L1092–1102:** `chartTradeQuickChip` styles SL/TP quick toggle chips. `width: 42`, `height: 30`, `borderRadius: 8`, `alignItems: 'center'`, `justifyContent: 'center'`, `borderWidth: 1`, `backgroundColor: TRADE_SHEET_PANEL_SOFT`. Comment explains: SL has red outline/solid, TP has profit-color outline/solid, white text when active.

- **L1104–1107:** `chartTradeQuickChipSl` is the inactive SL chip with theme-aware red border (`rgba(248,113,113,0.38)` dark, `#F5C7C7` light).

- **L1109–1113:** `chartTradeQuickChipSlActive` is the active SL chip with solid red (`#EF4444`) border and background.

- **L1115–1118:** `chartTradeQuickChipTp` is the inactive TP chip with profit-colored border (`${T.trading.profit}60` dark, `T.upGlow` light). Note the hex alpha suffix `60` appended to theme color for transparency.

- **L1120–1124:** `chartTradeQuickChipTpActive` is the active TP chip with solid profit color (`T.trading.profit`) border and background.

- **L1126–1136:** `chartTradeQuickChipText` styles chip label text. `fontSize: FONT_SIZE.sm`, `fontWeight: FONT_WEIGHT.medium`, `color: TRADE_SHEET_TEXT_SUB`, `letterSpacing: 0`. `chartTradeQuickChipTextActive` overrides to `color: '#FFFFFF'` for active state.

- **L1138–1148:** `chartTradeQuickExpandButton` is the expand button to open full panel. `width: 34`, `height: 30`, `borderRadius: 8`, `alignItems: 'center'`, `justifyContent: 'center'`, `borderWidth: 1`, `borderColor: TRADE_SHEET_BORDER_SOFT`, `backgroundColor: TRADE_SHEET_PANEL_SOFT`.

- **L1150–1160:** `chartTradeSheetHeader` is the panel header row with symbol. `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'space-between'` for left/right content distribution, `paddingHorizontal: 16`, `paddingTop: 10`, `paddingBottom: 8`, `gap: 12` for spacing.

- **L1162–1172:** Header variants for different layouts: `chartTradeSheetHeaderPending` reduces padding (`paddingTop: 8`, `paddingBottom: 6`), `chartTradeSheetHeaderCompact` minimizes padding (`paddingTop: 1`, `paddingBottom: 1`).

- **L1174–1184:** `chartTradeSheetSymbolBlock` is the symbol display area. `flex: 1` fills space, `minWidth: 0` prevents flex overflow, `paddingRight: 10` for spacing from right content. `chartTradeSheetSymbolBlockCompact` reduces `paddingRight: 4` for compact mode.

- **L1186–1189:** `chartTradeSheetSymbolButton` is the tappable symbol area (opens symbol picker). `alignSelf: 'flex-start'` aligns to start of cross axis.

- **L1191–1196:** `chartTradeSheetSymbolRow` contains symbol name and arrow icon. `flexDirection: 'row'`, `alignItems: 'center'`, `gap: 4` between elements.

- **L1198–1208:** `chartTradeSheetSymbolText` styles the symbol name. `color: BLUE` for prominence, `fontSize: FONT_SIZE.titleSm`, `lineHeight: LINE_HEIGHT.titleSm`, `fontWeight: FONT_WEIGHT.semibold`, `letterSpacing: 0`, `flexShrink: 0` prevents shrinking, `maxWidth: 160` limits width, `...TEXT_METRICS` spreads additional text measurement properties.

- **L1210–1217:** `chartTradeSheetSymbolMeta` styles secondary metadata under symbol name. `color: TRADE_SHEET_TEXT_MUTED`, `fontSize: FONT_SIZE.xs`, `lineHeight: LINE_HEIGHT.xs`, `fontWeight: FONT_WEIGHT.regular`, `marginTop: 2`, `...TEXT_METRICS`.

- **L1219–1224:** `chartTradeOrderTypeSummary` displays the chosen order type text. `color: TRADE_SHEET_TEXT_SUB`, `fontSize: FONT_SIZE.xl`, `fontWeight: FONT_WEIGHT.semibold`.

- **L1226–1232:** `chartTradeInstrumentMeta` displays instrument details line. `color: TRADE_SHEET_TEXT_DIM`, `fontSize: FONT_SIZE.md`, `fontWeight: FONT_WEIGHT.regular`, `paddingHorizontal: 16`, `paddingBottom: 6`.

- **L1234–1246:** `chartTradeTypeTabsScroll` is the scrollable order type tabs container. `flexGrow: 0`, `flexShrink: 0` prevents flex behavior, `minHeight: 44`, `maxHeight: 48` constrains height. `chartTradeTypeTabsScrollPending` maintains same dimensions with `marginTop: 0`.

- **L1248–1257:** `chartTradeSheetBody` is the main panel body container. `paddingHorizontal: 16`, `gap: 10` between child elements. `chartTradeSheetBodyPending` variant has wider side padding (`paddingHorizontal: 28`) for pending layout.

- **L1259–1269:** `chartTradeVolumeCard` is the bordered volume card container. `flexDirection: 'row'`, `alignItems: 'stretch'` for full-height children, `borderWidth: 1`, `borderColor: TRADE_SHEET_BORDER_SOFT`, `borderRadius: 8`, `backgroundColor: TRADE_SHEET_PANEL`, `minHeight: 48`, `marginTop: 6` spacing.

- **L1271–1275:** `chartTradeVolumeCardPending` is the pending variant with larger `minHeight: 58`, same `borderRadius: 8` and `borderColor: TRADE_SHEET_BORDER_SOFT`.

- **L1277–1284:** `chartTradeVolumeSide` is the volume value side of the card. `flex: 1` fills available space, `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'space-between'` for left/right content, `paddingHorizontal: 10`. `chartTradeVolumeSidePending` increases padding to `16` for pending layout.

- **L1291–1300:** `chartTradeVolumeUnitSide` is the unit dropdown side of the volume card. `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'space-between'`, `paddingHorizontal: 10`, `minWidth: 112` ensures minimum width for unit display, `gap: 6` between dropdown elements.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure StyleSheet definition file with no API calls, network requests, or backend interactions.

- **Strengths:**
  - **L665–680:** Excellent use of invisible proxy input technique for keyboard handling—small opacity preserves accessibility while being visually unobtrusive.
  - **L696–701:** Consistent dark/light theme support with theme-aware color values and shadow opacity variations.
  - **L767–777:** Critical Android Yoga layout fix documented inline—`maxWidth: 360` prevents width collapse bugs.
  - **L857, L878, L887:** Proper 44px minimum touch targets for iOS accessibility compliance.
  - **L810:** `fontVariant: ['tabular-nums']` ensures stable number alignment—important for financial data display.
  - **L926–937:** Well-documented trade sheet layer with clear explanation of collapsed/hidden state handling.
  - **L1177:** `minWidth: 0` prevents flex container overflow issues.
  - **L1205–1206:** `flexShrink: 0` with `maxWidth: 160` provides explicit symbol text sizing control.

- **Issues, Bugs & Risks:**
  - **L760:** `'absolute' as any` type assertion bypasses TypeScript safety—may indicate missing type definition or cross-platform compatibility hack.
  - **L770:** Same `'absolute' as any` pattern repeated—suggests systemic type issue with position property across React Native versions.
  - **L1117:** String concatenation `${T.trading.profit}60` for hex alpha may break if `T.trading.profit` doesn't follow strict 6-digit hex format—potential color rendering bug.
  - **No visible error boundaries or fallback styles** for missing theme constants—would benefit from defensive defaults.

- **Recommended Changes & Improvements:**
  - Add runtime validation for theme color constants, especially `T.trading.profit` before hex alpha concatenation.
  - Consider creating typed theme constants enum to prevent color string concatenation errors.
  - Add comment documentation for `zIndex` layering strategy to clarify overlap behavior between chart overlays, trade panel, and modals.
  - Document the relationship between `elevation` (Android) and `zIndex` values for cross-platform parity understanding.
  - Consider extracting common shadow patterns into reusable style mixins to reduce duplication across menu cards and trade sheets.


---
<!-- chunk:m18-c025 in=9410 out=7048 verified=true -->

## `src/features/chart/ChartScreen.styles.ts` (Lines 1301–1950 of 2896)

- **Purpose:** This file slice defines the complete styling specification for the chart screen's trade order panel UI elements — volume stepper controls, order type tabs, price/volume input fields, slider components, position selector, SL/TP (stop-loss / take-profit) protection blocks, and various interactive button styles. It supports two distinct layout modes: a standard compact layout and a "pending" (pre-submission confirmation) layout that is visually larger and more prominent.

- **Why We Use It:** This is the single source of truth for all visual styling of the trade execution sheet overlaid on the chart screen. It uses `StyleSheet.create` patterns to centralize design tokens (`TRADE_SHEET_BORDER`, `TRADE_SHEET_PANEL`, `FONT_SIZE`, `FONT_WEIGHT`) and theme-aware conditional colors (`isDark`). The pending layout variants are necessary because the app must visually distinguish the confirmation step before order submission from the editing step. The design uses tabular numerals (`fontVariant: ['tabular-nums']`) extensively to prevent layout jitter when numeric values change in real-time trading contexts.

- **Line-by-Line & Comment Walkthrough:**
  - **L1301–L1306:** Defines `chartTradeVolumeUnitSidePending` — a container for the volume unit selector in the "pending" (confirmation) layout. It uses wider horizontal padding (14px), minimum width of 128px, and 6px gap between child elements. The comment confirms this is the "wider unit half" in the pending layout, contrasting with a narrower standard mode.
  - **L1308–L1313:** `chartTradeVolumeDivider` — a 1px-wide vertical divider line between volume unit halves and between value/button groups. Uses the design token `TRADE_SHEET_BORDER` for its background color, serving as a visual separator in the trade volume row layout.
  - **L1315–L1319:** `chartTradeVolumeValueGroup` — a horizontal flex row container for volume value display elements. Uses `alignItems: 'center'` for vertical centering and an 8px gap between child items (likely the value text and stepper buttons).
  - **L1321–L1325:** `chartTradeStepperStack` — a vertical stack container for stepper buttons (plus/minus or up/down). Uses zero gap for tight stacking, centered alignment for both axes.
  - **L1327–L1333:** `chartTradeCardLabel` — styling for small grey card labels used in the trade panel (e.g., "Volume", "Price" labels). Uses muted text color, medium font weight, and zero letter-spacing for tight rendering.
  - **L1335–L1341:** `chartTradeCardLabelPending` — a larger variant of the card label used in the pending confirmation layout. Bumps font size from `FONT_SIZE.md` to `FONT_SIZE.base` and upgrades weight from `medium` to `uiSemibold` for visual prominence in the confirmation step.
  - **L1343–L1349:** `chartTradeCardValue` — the bold displayed value text for trade cards (e.g., the numeric value beside a label). Uses `FONT_SIZE.xl`, semibold weight, and tabular numerals (`fontVariant: ['tabular-nums']`) to ensure digit widths remain consistent when values update.
  - **L1351–L1355:** `chartTradeCardValuePending` — a larger value variant for the pending layout. Bumps font size to `FONT_SIZE.titleSm` while keeping semibold weight, making values more readable in the confirmation context.
  - **L1357–L1369:** `chartTradePriceCard` — a bordered card for displaying the order price. Features a row layout with `space-between` justification, 1px soft border, 8px border-radius, panel background, 14px horizontal padding, and minimum height of 48px. The comment explains that in the pending layout it gains a red left edge and increased height.
  - **L1371–L1377:** `chartTradePriceCardPending` — the pending variant of the price card. Adds a 3px left border with a theme-dependent red color: `rgba(248,113,113,0.54)` in dark mode, solid `#EF4444` in light mode. This red accent visually signals that the order is in a pending/confirmation state.
  - **L1379–L1384:** `chartTradePriceCardPendingMt` — a taller pending price card variant (`minHeight: 58` vs. 48 in the base). Uses a larger border-radius and soft border color, likely for "Mt" (market/modified) layout contexts.
  - **L1386–L1392:** `chartTradeMetaLink` — an underlined blue link text inside a panel (hardcoded `#2563EB`). Uses regular font weight and base font size, designed as a clickable informational link.
  - **L1394–L1397:** `chartTradeMetaLinkPending` — a pending layout variant of the meta link. Keeps the underline decoration and base font size, likely used in the confirmation step's metadata display.
  - **L1399–L1407:** `chartTradeTypeTabs` — the container row for order type tabs (e.g., "Market", "Limit"). Uses 14px horizontal padding, 5px vertical padding, 6px gap, centered alignment, and a minimum height of 44px for touch-target compliance.
  - **L1409–L1415:** `chartTradeTypeTabsPending` — the pending layout variant of the order type tabs row. Slightly wider padding (16px horizontal) but maintains the same gap, padding, and minimum height as the standard variant.
  - **L1417–L1430:** `chartTradeTypeTab` — a single order type tab styled as a small bordered box. Uses `flexShrink: 0` to prevent compression, 34px minimum height, soft border, 8px border-radius, panel-soft background, and centered content alignment.
  - **L1432–L1445:** `chartTradeTypeTabPending` — a pending layout tab with fixed dimensions: 38px height, 148px width. The fixed width ensures consistent tab alignment across different order types. Uses row direction for horizontal content layout.
  - **L1447–L1452:** `chartTradeTypeTabPendingMarketExecution` — a narrower variant specifically for the "Market Execution" tab in the pending layout. Width reduced to 132px and horizontal padding to 10px, likely because "Market Execution" text is longer and needs custom sizing to fit proportionally.
  - **L1454–L1458:** `chartTradeTypeTabActive` — the active/selected tab state. Features a theme-dependent blue border (`rgba(96,165,250,0.45)` dark, `#BFD3F7` light) and the active panel background color for visual selection indication.
  - **L1460–L1463:** `chartTradeTypeTabPendingActive` — the active state variant for pending layout tabs. Uses the same blue border and active panel background as the standard active state, ensuring consistent selection feedback across both layout modes.
  - **L1465–L1470:** `chartTradeTypeTabLocked` — styling for disabled/locked tabs that cannot be selected. Reduces opacity to 0.58 and uses row direction with 6px gap to accommodate a lock icon alongside the text.
  - **L1472–L1478:** `chartTradeTypeTabText` — default (unselected) tab text. Muted color, base font size, semibold weight (`uiSemibold`), and zero letter-spacing for compact tab label rendering.
  - **L1480–L1487:** `chartTradeTypeTabTextPending` — centered tab text variant for the pending layout. Adds `textAlign: 'center'` and `width: '100%'` to fill the fixed-width pending tab completely.
  - **L1489–L1492:** `chartTradeTypeTabTextPendingMarketExecution` — smaller text override for the Market Execution tab in pending layout. Reduces font size to `FONT_SIZE.md` to fit the narrower 132px container.
  - **L1494–L1497:** `chartTradeTypeTabTextActive` — blue text color (`#2563EB`) for the active/selected tab, overriding the default muted color.
  - **L1499–L1502:** `chartTradeTypeTabTextPendingActive` — blue text for the active tab in the pending layout. Uses a slightly different blue (`#1D6DE8`) compared to the standard active state's `#2563EB`, likely a design-system refinement for the pending context.
  - **L1504–L1508:** `chartTradeTypeTabTextLocked` — sizing override for text in a locked tab. Uses `width: 'auto'` and `flexShrink: 1` so the text fits naturally alongside the lock icon without overflowing.
  - **L1510–L1519:** `chartTradeCard` — a rounded card container wrapping groups of trade fields. Uses 12px horizontal margin, panel background, 14px border-radius, 1px border, 14px padding, and 12px gap between child field groups.
  - **L1521–L1527:** `chartTradeFieldRow` — a field row inside a card with label on the left and controls on the right. Uses row direction, centered items, `space-between` justification, and 12px gap.
  - **L1529–L1534:** `chartTradeFieldLabel` — field label text styling. Muted color, base font size, medium weight for unobtrusive field identification.
  - **L1536–L1540:** `chartTradeFieldRight` — the right-side controls group (stepper buttons, value displays). Horizontal row with centered alignment and 8px gap between interactive elements.
  - **L1542–L1550:** `chartTradeStepperBtn` — a small square plus/minus stepper button. Fixed 28×28 dimensions, 8px border-radius, panel-soft background, and centered content alignment.
  - **L1552–L1563:** `chartTradeStepperLaunchButton` — a button that opens the number stepper pop-up. Slightly smaller (26×28), 6px border-radius, panel background, 1px soft border, centered content. The comment explains it's taller and borderless in the pending layout.
  - **L1565–L1572:** `chartTradeStepperLaunchButtonPending` — the pending variant of the stepper launch button. Narrower width (22px), taller height (42px), no border, transparent background — designed to be more subtle and integrated in the confirmation layout.
  - **L1574–L1579:** `chartTradeStepperLaunchIconStack` — a container for tightly stacked up/down icons inside the launch button. Centered alignment with a `-2` gap to create visual overlap/compaction of the chevron icons.
  - **L1581–L1598:** `chartTradeVolumeInput` — the volume text input field. Centered bold digits in a bordered box: 68px minimum width, 34px height, 10px horizontal padding, 8px border-radius, panel-soft background, 1px border, centered text alignment, theme-aware text color, `FONT_SIZE.lg`, semibold weight, 20px line height, and tabular numerals for stable rendering.
  - **L1600–L1606:** `chartTradeVolumeInputPending` — a larger volume input in the pending layout. Wider minimum width (78px), taller height (42px), bumped font size (`FONT_SIZE.titleSm`), and increased line height (22px) for the confirmation context.
  - **L1608–L1619:** `chartTradePriceInput` — the price text input field. Right-aligned bold digits: 100px minimum width, 32px height, semibold weight, tabular numerals, and theme-aware text color. The comment notes the pending layout uses red coloring.
  - **L1621–L1624:** `chartTradePriceInputPending` — red price text in the pending layout. Uses `#FCA5A5` (light red/pink) in dark mode and `#DC2626` (red) in light mode, indicating a warning or special state for the pending order price.
  - **L1627–L1631:** `chartTradePriceInputPendingMt` — a wider, larger red price variant for the "pending with market type" context. Wider minimum width (112px), larger font size (`FONT_SIZE.titleSm`), and the same theme-dependent red coloring as the base pending variant.
  - **L1633–L1638:** `chartTradeFieldSuffix` — small grey text appended after fields (e.g., unit labels like "lots", "USD"). Muted color, base font size, medium weight for secondary information display.
  - **L1640–L1646:** `chartTradeSliderTouch` — the touch area container for the volume slider. Positioned relative, 32px height, vertically centered content, with 10px horizontal margin for inset alignment.
  - **L1648–L1654:** `chartTradeSliderTrack` — the thin background track of the slider. 3px height, 2px border-radius, theme-dependent light blue color (`rgba(59,130,246,0.22)` dark, `#DBEAFE` light), and `overflow: 'visible'` to allow the thumb to extend beyond bounds.
  - **L1656–L1661:** `chartTradeSliderFill` — the filled portion of the slider track (up to the current handle position). Same dimensions as the track (3px height, 2px radius) but with solid `#3B82F6` blue background to show progress/value.
  - **L1664–L1678:** `chartTradeSliderThumb` — the round slider handle. Absolutely positioned at top:7, 18×18px, 9px border-radius (circular), solid blue (`#3B82F6`) background, 3px border in `TRADE_SHEET_BG` creating a ring effect, and shadow properties (`#000` at 0.15 opacity, 3px radius, 1px vertical offset) plus `elevation: 2` for Android shadow compatibility.
  - **L1680–L1686:** `chartTradeMetaRow` — a row container for small info cards (margin, spread, etc.). Horizontal layout with stretch alignment, 6px gap, and zero top margin to eliminate unwanted spacing.
  - **L1688–L1692:** `chartTradeMetaText` — grey informational text within the meta row. Muted color, small font size (`FONT_SIZE.sm`), regular weight for secondary metrics display.
  - **L1694–L1707:** `chartTradeMetricCard` — a small info card with flex-based sizing. Uses `flex: 1` with `minWidth: 0` for even distribution, 48px minimum height, 8px border-radius, soft border, panel-soft background, 8px horizontal padding, 7px vertical padding, centered content, and 3px gap between label and value.
  - **L1709–L1713:** `chartTradeMetricLabel` — the label inside a metric card. Extra-small font size (`FONT_SIZE.xs`) with medium weight for compact metric identification text.
  - **L1715–L1722:** `chartTradeMetricValue` — the bold value inside a metric card. Main text color, small font size, 15px line height, semibold weight (`uiSemibold`), and tabular numerals to prevent width changes when metric values update dynamically.
  - **L1724–L1728:** `chartTradeMetaSummary` — summary text in the info row with flex growth. Uses `flex: 1` for proportional space allocation and `textDecorationLine: 'none'` to explicitly prevent underline inheritance from parent link styles.
  - **L1730–L1733:** `chartTradeMetaSummaryValue` — the bold portion of summary text within the info row. Main text color and bold weight (`FONT_WEIGHT.bold`) to emphasize key summary values.
  - **L1735–L1737:** `chartTradeMetaRowPending` — the pending layout variant of the meta row. Only specifies `marginTop: 0` to eliminate top margin, inheriting the base row's horizontal layout.
  - **L1739–L1742:** `chartTradeMetaTextPending` — pending layout variant of the meta text. Muted color and small font size, matching the base metric text but adapted for the pending context.
  - **L1744–L1748:** `chartTradePositionSelector` — the position picker container for selecting which open trade an action targets. Uses 7px gap and 2px top margin. The comment explains items wrap onto new lines.
  - **L1750–L1754:** `chartTradePositionSelectorList` — the list container inside the position selector. Uses row direction with `flexWrap: 'wrap'` to allow items to flow onto multiple lines, with 7px gaps between items.
  - **L1756–L1769:** `chartTradePositionSelectorItem` — a single position item in the selector. 132px minimum width, 48px minimum height, `flexGrow: 1` for flexible sizing, 8px border-radius, soft border, panel-soft background, 10px horizontal padding, 7px vertical padding, centered content with 2px gap.
  - **L1771–L1774:** `chartTradePositionSelectorItemSelected` — the selected state of a position item. Blue border (using the `BLUE` design token) and theme-dependent light blue fill (`rgba(37,99,235,0.18)` dark, `#E8F0FF` light).
  - **L1776–L1781:** `chartTradePositionSelectorTicket` — the ticket number text on a position selector item. Main text color, small font size, semibold weight for prominent ticket display.
  - **L1783–L1786:** `chartTradePositionSelectorTicketSelected` — blue ticket number on the selected position item. Theme-dependent: `#93C5FD` (light blue) in dark mode, `#1D4ED8` (dark blue) in light mode.
  - **L1788–L1793:** `chartTradePositionSelectorMeta` — grey detail text on a position selector item. Muted color, extra-small font size (`FONT_SIZE.xs`), regular weight for secondary position details.
  - **L1795–L1800:** `chartTradePositionSelectorError` — red error text under the position picker. Theme-dependent red (`#FCA5A5` dark, `#B91C1C` light), extra-small font size, 15px line height for error message display.
  - **L1802–L1811:** `chartTradeProtectionHeader` — the header row for the SL/TP (protection) block. Horizontal layout with space-between justification, 12px gap, 38px minimum height, 2px horizontal padding, and 2px top margin. Contains the eyebrow text on the left and status pill on the right.
  - **L1813–L1818:** `chartTradeProtectionTitleGroup` — a group container for two title lines (eyebrow + main title). Uses `flex: 1` for proportional space, `minWidth: 0` for overflow protection, and 2px gap between lines.
  - **L1820–L1826:** `chartTradeProtectionEyebrow` — small grey text above the main title. Uses dim text color (`TRADE_SHEET_TEXT_DIM`), extra-small font size, medium weight, and zero letter-spacing for the section header eyebrow.
  - **L1828–L1834:** `chartTradeProtectionTitle` — the bold main title text for the protection block. Main text color, base font size, semibold weight (`uiSemibold`), and zero letter-spacing.
  - **L1836–L1847:** `chartTradeProtectionStatus` — the status pill indicator for SL/TP state. 52px minimum width, 26px minimum height, 8px border-radius, soft border, panel-soft background, centered content, 9px horizontal padding. Grey when SL/TP is off.
  - **L1849–L1853:** `chartTradeProtectionStatusActive` — the active state pill (SL/TP enabled). Theme-dependent border: dark mode uses `${T.trading.profit}60` (profit color with 60 alpha), light mode uses `T.upGlow`. Background is always `T.upGlow` — a green tint indicating the protection is active and profitable.
  - **L1855–L1861:** `chartTradeProtectionStatusText` — the text inside the status pill. Muted grey color, extra-small font size, medium weight, zero letter-spacing for compact pill text rendering.
  - **L1863–L1865:** `chartTradeProtectionStatusTextActive` — green text color for the active status pill. Theme-dependent: `#86EFAC` (light green) in dark mode, `#15803D` (dark green) in light mode.
  - **L1867–L1876:** `chartTradeStopButton` — the "Add SL/TP" button. 48px minimum height, 8px border-radius, panel background, 1px border with theme-dependent blue tint (`rgba(96,165,250,0.28)` dark, `#C7D7F4` light), 12px horizontal padding, and vertically centered content.
  - **L1878–L1882:** `chartTradeStopButtonPending` — the pending layout variant of the stop button. Taller (54px minHeight) with the same border-radius and panel background, making it more prominent in the confirmation step.
  - **L1884–L1891:** `chartTradeStopButtonContent` — the content row inside the stop button. Horizontal layout with space-between justification, 10px gap, and `minWidth: 0` to prevent overflow issues.
  - **L1893–L1901:** `chartTradeStopButtonIcon` — a small light blue icon box inside the stop button. Fixed 30×30 dimensions, 8px border-radius, centered content, and `TRADE_SHEET_BLUE_SOFT` background for the icon container.
  - **L1903–L1910:** `chartTradeStopButtonText` — the blue button text label. Uses `flex: 1` for proportional width, `#2563EB` blue color, large font size (`FONT_SIZE.lg`), semibold weight, and zero letter-spacing.
  - **L1912–L1915:** `chartTradeStopButtonTextPending` — bigger text variant for the pending layout stop button. Extra-large font size (`FONT_SIZE.xl`) for enhanced readability in the confirmation step.
  - **L1917–L1920:** `chartTradeStopsBlock` — the container for the SL/TP fields block. Uses 10px gap between child field elements.
  - **L1922–L1932:** `chartTradeStopUnitRow` — the segmented switch for choosing SL/TP input mode (e.g., price vs. points). Horizontal layout with 4px gap, 3px padding, 8px border-radius, soft border, and panel-soft background creating a segmented control appearance.
  - **L1934–L1945:** `chartTradeStopUnitTab` — a single tab in the SL/TP unit switch. Full-width flex (`flex: 1`), 30px minimum height, transparent background, transparent border/borderColor (invisible until selected), 6px border-radius, 6px vertical padding, and centered content.
  - **L1947–L1950:** `chartTradeStopUnitTabActive` — the active/selected tab in the unit switch. Uses `TRADE_SHEET_PANEL` background (white/opaque) and 1px border to create a raised/selected appearance. The slice ends mid-definition here (the property value for `borderWidth` is not completed within the visible lines).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely presentational StyleSheet definition with no network requests, WebSocket connections, or backend API contract references.

- **Strengths:**
  - Comprehensive use of `fontVariant: ['tabular-nums']` (L1348, L1597, L1618, L1721) prevents layout reflow when numeric values change — critical for a trading application where values update frequently.
  - Theme-aware color definitions using `isDark` conditionals (L1375, L1456, L1652, L1773, L1785, L1797, L1851, L1864, L1873) ensure proper contrast in both dark and light modes.
  - Consistent design token usage (`TRADE_SHEET_BORDER`, `TRADE_SHEET_PANEL`, `TRADE_SHEET_TEXT`, `FONT_SIZE`, `FONT_WEIGHT`) throughout enables maintainability and theme consistency.
  - Clear inline comments (L1308, L1327, L1357, L1371, L1417, L1447, L1552, L1581, etc.) document the purpose and visual intent of each style, improving code readability.
  - Pending layout variants are systematically organized alongside their base styles, making the relationship between standard and pending states immediately clear.
  - Touch-target sizes meet accessibility guidelines: minimum 44px height for tabs (L1406), 28×28 for stepper buttons (L1544-1545).

- **Issues, Bugs & Risks:**
  - **L1578:** `gap: -2` in `chartTradeStepperLaunchIconStack` — negative gap values are not officially supported in React Native's StyleSheet specification and may produce inconsistent rendering across platforms (especially on Android). This relies on implementation-specific behavior that could break with RN updates.
  - **L1375:** The hardcoded RGBA `rgba(248,113,113,0.54)` for the dark mode red border is a magic number that bypasses the design token system. If the dark theme's red palette changes, this won't be updated automatically.
  - **L1501:** The active pending tab text uses `#1D6DE8` while L1496 uses `#2563EB` — two different blues for what appears to be the same semantic purpose (active state). This could confuse maintainers or indicate an incomplete design token consolidation.
  - **L1652:** The dark mode track color `rgba(59,130,246,0.22)` is a semi-transparent version of the fill color `#3B82F6` (L1660), but using raw RGBA here instead of a computed opacity makes the relationship between track and fill implicit.
  - **L1950:** The slice ends mid-property definition (`borderWidth: 1,` with no value on the closing brace). This indicates the style definition continues beyond line 1950, but within this slice's scope, there's an incomplete definition that could cause issues if treated as a standalone block.
  - **L1697:** `minWidth: 0` on `chartTradeMetricCard` is necessary for flex items to shrink below content size, but `flex: 1` combined with `minWidth: 0` can cause content overflow if the parent row has insufficient space — there's no `overflow` property specified.
  - **L1671–L1672:** The slider thumb's `borderWidth: 3` with `borderColor: TRADE_SHEET_BG` creates a ring effect, but on platforms where `borderRadius` doesn't perfectly clip borders on circles, this may render as a square-with-rounded-corners rather than a true circle.

- **Recommended Changes & Improvements:**
  - Replace `gap: -2` at L1578 with a different approach for overlapping icons (e.g., negative `marginTop` on the second icon, or using absolute positioning) to avoid platform-specific rendering inconsistencies.
  - Consolidate the blue color palette: `#2563EB` (L1388, L1496, L1906), `#1D6DE8` (L1501), and `#3B82F6` (L1660, L1670) should be documented as intentional design variations or unified into a design token.
  - Add explicit `overflow: 'hidden'` or `overflow: 'visible'` to `chartTradeMetricCard` (L1695) to handle content overflow gracefully when multiple metric cards are squeezed.
  - Consider extracting the theme-conditional red colors (`isDark ? 'rgba(248,113,113,0.54)' : '#EF4444'` at L1375, `isDark ? '#FCA5A5' : '#DC2626'` at L1623, L1630, `isDark ? '#FCA5A5' : '#B91C1C'` at L1797) into a shared color constant object to reduce duplication and ensure consistency.
  - Add `platform: { linux: { ... } }` blocks or `nativeID` accessibility identifiers to interactive elements like `chartTradeStepperBtn` and `chartTradeStopButton` for testing and accessibility tooling support.
  - The `chartTradeSliderThumb` (L1664–L1678) should include `alignSelf: 'center'` or explicit horizontal positioning logic to ensure cross-platform consistency of the absolutely-positioned thumb.


---
<!-- chunk:m18-c026 in=9686 out=5821 verified=true -->

## `src/features/chart/ChartScreen.styles.ts` (Lines 1951–2600 of 2896)

- **Purpose:** This segment of the ChartScreen stylesheet defines styles for the trade sheet's stop-loss/take-profit configuration panel, comment editor (inline and docked variants), number stepper modal, place-order button, chart overlay states (loading/error/no-data), a floating auto-scale button, the bottom toolbar area, and TradingView-style time-range selector buttons.

- **Why We Use It:** These styles are consumed by the trade sheet modal component that overlays the chart when a user initiates a trade. They provide consistent theming (dark/light), visual affordances for stop-loss vs. take-profit distinction, stepper modal ergonomics, and overlay states for asynchronous chart data loading. The naming convention groups related sub-components (e.g., `chartTradeStopPair*`) for maintainability.

- **Line-by-Line & Comment Walkthrough:**

  - **L1951–1952:** Defines a `borderColor` for a tab container; uses a semi-transparent blue (`rgba(96,165,250,0.34)`) in dark mode, light steel-blue (`#BFD3F7`) in light mode. Closes a style object that is not fully visible in this slice.

  - **L1954–1960:** `chartTradeStopUnitTabText` — tab text styling: muted color (`TRADE_SHEET_TEXT_MUTED`), medium font size (`FONT_SIZE.md`), medium weight, zero letter spacing. Represents inactive tab state for SL/TP mode selection.

  - **L1962–1965:** `chartTradeStopUnitTabTextActive` — active tab state: bright blue (`#2563EB`), semibold weight. Used when the user selects a specific stop-unit tab (e.g., points vs pips).

  - **L1967–1972:** `chartTradeStopPairRow` — horizontal flexbox row containing SL and TP cards side by side. Uses `alignItems: 'stretch'` for equal-height cards, `gap: 8` for spacing.

  - **L1974–1987:** `chartTradeStopPairCard` — base card style for SL/TP cards. `flex: 1` for equal width, `minWidth: 0` to prevent overflow, `minHeight: 86`, 8px border-radius, 1px border with soft border color, panel background, 12px horizontal / 10px vertical padding, `space-between` justification, 6px gap between child elements.

  - **L1989–1991:** `chartTradeStopPairCardInactive` — opacity 0.72 applied when the stop level is disabled/off, creating a faded visual indication.

  - **L1993–2000:** `chartTradeStopPairHeader` — card header row: horizontal flex, items centered, space-between alignment, minimum height 30, 8px gap. Comment notes SL cards have red border, TP cards have profit-colour border.

  - **L2002–2004:** `chartTradeStopPairCardSl` — SL-specific card border: semi-transparent red (`rgba(248,113,113,0.24)`) in dark, light pink (`#F5C7C7`) in light mode.

  - **L2006–2008:** `chartTradeStopPairCardTp` — TP-specific card border: profit colour with `60` alpha suffix in dark mode, `T.upGlow` in light mode. Note: the template literal `` `${T.trading.profit}60` `` concatenates a hex colour with an alpha suffix (e.g., `#00C85360`), which is valid 8-digit hex.

  - **L2010–2017:** `chartTradeStopPairBadge` — 30×30 square badge with 8px border-radius, centered alignment. Used for SL (red) or TP (profit-colour) badges.

  - **L2019–2021:** `chartTradeStopPairBadgeSl` — light red badge background: `rgba(239,68,68,0.14)` dark, `#FEE2E2` light.

  - **L2023–2025:** `chartTradeStopPairBadgeTp` — TP badge background uses `T.upGlow` for both dark and light modes. This is redundant but explicit; both branches evaluate to the same value.

  - **L2027–2033:** `chartTradeStopPairLabel` — muted label text: `TRADE_SHEET_TEXT_MUTED` color, small font size, medium weight, zero letter spacing.

  - **L2035–2041:** `chartTradeStopPairValue` — large price display: trade sheet text color, title font size, 22px line height, semibold weight, tabular-nums for aligned digits.

  - **L2043–2045:** `chartTradeStopPairValueMuted` — dimmed variant when no value is set: `TRADE_SHEET_TEXT_DIM` color.

  - **L2047–2055:** `chartTradeStopPairLock` — 30×30 lock button: 8px border-radius, centered content, soft panel background. Allows users to lock/unlock a stop level.

  - **L2057–2059:** `chartTradeStopPairLockActive` — active lock state: soft blue background (`TRADE_SHEET_BLUE_SOFT`).

  - **L2061–2069:** `chartTradeStopValue` — centered SL/TP price value: min-width 96, centered text, trade sheet text color, large font size, semibold weight, tabular-nums for monospace digit alignment.

  - **L2071–2085:** `chartTradeInfoRow` — bordered info row (e.g., expiration): horizontal flex, centered items, space-between, 42px min-height, 8px gap, 8px border-radius, 1px border, soft border color, panel background, 10px horizontal / 8px vertical padding. Comment notes a "pending layout" variant exists for larger dimensions.

  - **L2087–2093:** `chartTradeInfoRowPending` — larger variant for pending-order layout: 46px min-height, 8px gap, 12px horizontal / 9px vertical padding.

  - **L2095–2102:** `chartTradeInfoLabel` — info row label: muted color, medium font size, 82px min-width, zero letter spacing.

  - **L2104–2109:** `chartTradeInfoLabelPending` — pending layout label override: full text color (`TRADE_SHEET_TEXT`), base font size, 104px min-width for wider labels.

  - **L2111–2118:** `chartTradeInfoValue` — blue value on right: flex 1, bright blue (`#2563EB`), base font size, semibold weight, right-aligned text.

  - **L2120–2124:** `chartTradeInfoValuePending` — pending layout value override: large font size, slightly different blue (`#1D6DE8`) for visual differentiation.

  - **L2126–2134:** `chartTradeCommentInput` — comment text field: flex 1, 32px min-height, blue color (`#2563EB`), base font size, regular weight, zero vertical padding.

  - **L2136–2141:** `chartTradeCommentBlock` — order comment container: 6px gap, zero padding/margin. Wraps comment-related UI elements.

  - **L2143–2147:** `chartTradeCommentBlockPending` — pending layout version: zero gap/padding/margin for compact pending-state display.

  - **L2149–2154:** `chartTradeCommentInfoRowActive` — active comment editing state: 8px border-radius, semi-transparent blue border (`rgba(96,165,250,0.38)` dark / `#BFD3F7` light), active panel background. Indicates the comment field is being edited.

  - **L2156–2160:** `chartTradeCommentInlineLabel` — inline comment label: 82px min-width. Sits inside the comment card row.

  - **L2162–2169:** `chartTradeCommentInlineValue` — saved comment text on right: flex 1, trade sheet text color, base font size, regular weight, right-aligned.

  - **L2171–2175:** `chartTradeCommentInlinePlaceholder` — blue placeholder when no comment exists: `#2563EB` color, regular weight. Suggests "add comment" to the user.

  - **L2177–2181:** `chartTradeCommentInlineValueActive` — active edit text: blue (`#2563EB`), regular weight. Text while the comment is actively being edited.

  - **L2183–2190:** `chartTradeCommentEditorInlineRow` — inline comment editor row: 42px min-height (matches Expiration/SL/TP row height), horizontal flex, centered items, 8px gap. Comment notes this avoids duplicate inner box/border layer.

  - **L2192–2200:** `chartTradeCommentEditorInlineInputWrap` — transparent wrapper: flex 1, 42px min-height, zero border, transparent background, centered content, zero horizontal padding. Ensures TextInput shares the outer card's single background/border rather than creating a nested box.

  - **L2202–2210:** `chartTradeCommentEditorInlineInput` — the text field itself: flex 1, trade sheet text color, medium font size, regular weight, zero vertical padding, transparent background. Inherits container styling.

  - **L2212–2222:** `chartTradeCommentEditorInlineSubmit` — compact confirm button: 30×30, 7px border-radius, active panel background, 1px border (semi-transparent blue dark / `#DBEAFE` light), centered content. Fits neatly inside the 42px comment card.

  - **L2224–2229:** `chartTradeCommentEditorInlineSubmitDisabled` — disabled state: transparent background, zero border, transparent border color. Prevents duplicate inner box appearance inside the card.

  - **L2231–2235:** `chartTradeCommentDock` — docked comment editor above keyboard: 4px horizontal padding only. Positioned by the parent layout system above the soft keyboard.

  - **L2237–2243:** `chartTradeCommentEditorRow` — row with text box and confirm button: 46px min-height, horizontal flex, centered items, 6px gap. Used in the docked variant.

  - **L2245–2255:** `chartTradeCommentEditorInputWrap` — bordered text field box: flex 1, 46px min-height, 8px border-radius, 1px border (`TRADE_SHEET_BORDER`), soft panel background, centered content, 8px horizontal padding. Docked variant has visible border unlike inline variant.

  - **L2257–2264:** `chartTradeCommentEditorInput` — docked text field: flex 1, trade sheet text color, base font size, regular weight, zero vertical padding.

  - **L2266–2276:** `chartTradeCommentEditorSubmit` — square light blue confirm button: 46×46, 7px border-radius, active panel background, 1px border (semi-transparent blue / `#DBEAFE`), centered content. Larger than inline variant.

  - **L2278–2282:** `chartTradeCommentEditorSubmitDisabled` — grey disabled state: soft panel background, regular border color. Visually indicates button cannot be used.

  - **L2284–2291:** `stepperModalLayer` — number stepper modal overlay: absolute fill, semi-transparent dark background (0.62 dark / 0.35 light), centered alignment, 24px padding. Creates a see-through backdrop that centers the stepper card.

  - **L2293–2309:** `stepperModalCard` — stepper card container: 88% width, 360px max-width, panel background, 14px border-radius, 1px border, 18px horizontal / 14px top / 6px bottom padding, shadow (0.25 opacity, 18px radius, offset 0/6), elevation 18. Rounded card with drop shadow for modal presentation.

  - **L2311–2318:** `stepperModalTitle` — grey title: centered text, muted color, medium font size, medium weight, 8px bottom margin. Card title displaying the stepper purpose.

  - **L2320–2326:** `stepperModalBody` — middle row: horizontal flex, centered items, space-between, 6px vertical padding. Contains minus button, value stack, plus button.

  - **L2328–2333:** `stepperModalStack` — value stack container: flex 1, centered alignment, 14px horizontal padding. Holds current value, divider, and faded ghost values.

  - **L2335–2340:** `stepperModalDivider` — horizontal divider line: 72% width, 1px height, trade sheet text color as background, 6px vertical margin. Separates current value from ghost neighbours.

  - **L2342–2348:** `stepperModalMain` — big current value: trade sheet text color, heading font size, semibold weight, tabular-nums for digit alignment. The primary value display.

  - **L2350–2358:** `stepperModalMainInput` — text field version of the main value: 82% width, 34px min-height, zero horizontal/vertical padding, centered text and text-vertical, 28px line height. Allows direct numeric input in the stepper.

  - **L2360–2367:** `stepperModalGhost` — faded neighbour values: dark grey (`#475569`) dark / `#CBD5E1` light, small title size, semibold weight, tabular-nums. Shows previous/next values in a wheel-picker style.

  - **L2369–2374:** `stepperModalDragHint` — drag hint text: muted color, small font size, centered, 6px top margin. Instructs users to drag the wheel.

  - **L2376–2378:** `stepperModalWheelSelection` — wheel selection frame: standard border color (`TRADE_SHEET_BORDER`). Visual highlight around the selected wheel row.

  - **L2380–2388:** `stepperModalMinus` — red minus button: 52×44, 10px border-radius, semi-transparent red background (`rgba(239,68,68,0.18)` dark / `#FEE2E2` light), centered content. Decrements the value.

  - **L2390–2395:** `stepperModalMinusText` — minus sign text: red (`#EF4444`), hero font size, bold weight, 28px line height. Large minus symbol for touch targeting.

  - **L2397–2405:** `stepperModalPlus` — blue plus button: 52×44, 10px border-radius, semi-transparent blue background (`rgba(37,99,235,0.2)` dark / `#DBEAFE` light), centered content. Increments the value.

  - **L2407–2412:** `stepperModalPlusText` — plus sign text: blue (`#2563EB`), hero font size, bold weight, 26px line height. Large plus symbol.

  - **L2414–2421:** `stepperModalActions` — bottom action row: horizontal flex, right-justified, 22px gap, 8px top / 6px bottom padding. Contains Cancel and OK buttons.

  - **L2423–2429:** `stepperModalCancel` — blue "Cancel" text: `#2563EB`, large font size, semibold weight, 0.4px letter spacing. Dismisses the modal without applying changes.

  - **L2431–2437:** `stepperModalOk` — bold blue "OK" text: same styling as Cancel. Confirms and applies the stepper value.

  - **L2439–2449:** `chartTradePlaceButton` — full-width place-order button: 50px min-height, 8px border-radius, 100% width, stretch alignment, 16px horizontal padding, centered content, 4px top margin. Comment notes colour is set by screen code (dynamic).

  - **L2451–2457:** `chartTradePlaceButtonDisabled` — disabled state: 50px min-height, 8px border-radius, light grey background (`#DEDEDF`), 4px top margin. Greyed out when order cannot be placed.

  - **L2459–2467:** `chartTradePlaceButtonText` — white centered button text: white (`#FFFFFF`), extra-large font size, semibold weight, zero letter spacing, 100% width, centered text. High-contrast readable button label.

  - **L2469–2472:** `chartTradePlaceButtonTextDisabled` — disabled button text: grey (`#A5A7AB`), small title size. Diminished appearance for unavailable state.

  - **L2474–2483:** `chartTradeMiniPreview` — pending order mini preview chart: 16px top margin, negative 28px horizontal margin (extends to panel edges), 10px vertical padding, no top border, trade sheet background, hidden overflow. A compact chart preview embedded in the trade panel.

  - **L2485–2495:** `chartOverlay` — overlay for loading/error/no-data states: absolute fill, semi-transparent background (0.85 alpha), centered content, z-index 50, 24px horizontal / 16px vertical padding. Covers chart when data is unavailable or loading.

  - **L2497–2504:** `overlayText` — overlay message title: theme text color, 12px top margin, extra-large font size, semibold weight, centered text. Primary error/status message.

  - **L2506–2513:** `overlaySubText` — smaller explanation: muted color, 8px top margin, medium font size, 20px line height, centered text, 320px max-width. Secondary detail text beneath the main message.

  - **L2515–2523:** `overlayActions` — row of action buttons: 20px top margin, horizontal flex, wrap enabled, centered, 10px gap, 100% max-width. Contains buttons like "Retry".

  - **L2525–2536:** `overlayAction` — individual bordered action button: 44px min-height, 16px horizontal / 12px vertical padding, 10px border-radius, glass background, 1px subtle border, centered content, 100% max-width. Single retry/action button.

  - **L2538–2544:** `overlayActionText` — blue button text: `BLUE` constant color, base font size, semibold weight, centered text. Action button label.

  - **L2546–2560:** `floatingAutoBtn` — small floating button near bottom-right of chart: absolute position, 56px from right, 24px from bottom, 28×28 size, 14px border-radius (circular), semi-transparent background (0.7 dark / 0.8 light), centered content, 1px border, z-index 100. Toggles auto-scale behavior on the chart.

  - **L2562–2566:** `floatingAutoText` — text inside the floating button: small font size, medium weight. Label for the auto-scale toggle.

  - **L2568–2579:** `bottomArea` — area below the chart: theme background, zero padding, overflow visible, z-index 20, no top border, theme border color. Container for the bottom toolbar section.

  - **L2581–2589:** `tvBottomToolbar` — time range button row: horizontal flex, space-between, centered items, 8px bottom padding, 10px gap. Holds left-aligned time ranges and right-aligned controls (TradingView-style).

  - **L2591–2592:** `tvRangesLeft` and `tvRangesRight` — left group: horizontal flex, centered. Right group: horizontal flex, centered, 12px gap, `marginLeft: 'auto'` pushes to right edge. Splits time-range controls into logical groups.

  - **L2593–2598:** `tvRangeButton` — individual time range button: horizontal flex, centered items, min-width 0, 2px right padding. Each selectable time period button.

  - **L2600:** `tvRangeText` — range button text: small extra-small font size, regular weight, grey color (`#787B86`). Inactive time range label styling.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure styling file with no network, API, or protocol definitions.

- **Strengths:**
  - **L1951–2600:** Consistent dark/light theme adaptation throughout via ternary `isDark` checks.
  - **L2035–2041:** Use of `fontVariant: ['tabular-nums']` ensures price alignment for readability.
  - **L2185–2200:** Thoughtful inline comment editor design avoids duplicate nested borders, reducing visual clutter.
  - **L2284–2291:** Modal layer pattern with semi-transparent backdrop is a standard, user-expected UX pattern.
  - **L2439–2449:** Full-width place-order button with dynamic color note shows intentional design flexibility.
  - **L2546–2560:** Floating auto-scale button with proper z-index (100) ensures it stays above other chart elements.

- **Issues, Bugs & Risks:**
  - **L2024:** `chartTradeStopPairBadgeTp` uses identical value (`T.upGlow`) for both dark and light mode ternary branches. While functional, this is redundant and may confuse future maintainers about whether the values should differ.
  - **L2007:** Template literal `` `${T.trading.profit}60` `` produces 8-digit hex (e.g., `#00C85360`). This is valid CSS but **not all React Native renderers consistently support 8-digit hex on older Android/iOS**. Risk of rendering failure on older devices.
  - **L2286:** `StyleSheet.absoluteFillObject` spread for `stepperModalLayer` is a React Native pattern but relies on the parent having `position: 'relative'`. If the parent doesn't establish a positioning context, the modal layer will not fill correctly.
  - **L2477:** `marginHorizontal: -28` assumes the parent container has exactly 28px horizontal padding. If the parent padding changes, the mini-preview will misalign or overflow unexpectedly. This is a fragile coupling.
  - **L2554:** `floatingAutoBtn` uses `position: 'absolute'` without specifying a positioned parent in this slice. The z-index 100 could conflict with other absolutely-positioned elements if they share the same stacking context.
  - **L2592:** `marginLeft: 'auto'` on `tvRangesRight` may not work as expected in all React Native flex implementations on all platforms (particularly older Android). Consider using a `Spacer` component instead.

- **Recommended Changes & Improvements:**
  - **L2007:** Replace the 8-digit hex template literal with `rgba()` format for better cross-platform compatibility, e.g., convert the profit color to RGBA programmatically.
  - **L2024:** Add a comment explaining why both branches use the same value, or differentiate dark/light backgrounds for the TP badge (e.g., slightly darker tint in dark mode).
  - **L2477:** Extract the `-28` margin as a named constant or derive it from the parent's padding value to reduce coupling fragility.
  - **L2592:** Replace `marginLeft: 'auto'` with a flex spacer `<View style={{ flex: 1 }} />` pattern for better cross-platform flex behavior.
  - **General:** Consider extracting repeated patterns (e.g., `borderRadius: 8`, `borderRadius: 10`, the 30×30 badge dimensions) into shared base style constants to reduce duplication and ensure consistency across the codebase.


---
<!-- chunk:m18-c027 in=5904 out=5996 verified=true -->

## `src/features/chart/ChartScreen.styles.ts` (Lines 2601–2896 of 2896)

- **Purpose:** This file is the final segment of a large StyleSheet definition for the Chart screen in the RTX5 mobile trading application. It defines styles for buyer/seller sentiment indicators (labels and colored bar), the bottom trade dock with Sell/Lot/Buy controls, a multi-mode lot size picker (quick buttons and scrollable value lists in both horizontal and vertical variants), an older-style lot stepper selector bar, and a floating drawing tools button. These styles support critical trading functionality — users configure lot sizes and execute buy/sell orders directly from the chart screen.

- **Why We Use It:** Trading interfaces demand pixel-perfect, theme-aware controls for order execution. This StyleSheet uses `isDark` branching throughout to support dark and light modes. The lot picker has multiple layout variants (vertical vs. horizontal/sideways) because different screen orientations and picker designs are needed. The dock and floating button patterns are reused across the trading UI for consistency. The `FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT` constant reference indicates externalized dimension constants used for scroll-to-item calculations in the lot list.

- **Line-by-Line & Comment Walkthrough:**
  - **L2601:** `tvRangeAutoText` style: small font size (`FONT_SIZE.xs`), regular weight, gray color `#787B86`. Used for the "Auto" label in the time-range selector overlay.
  - **L2603–2608:** `sentimentLabelsRow`: Comment explains these are buyer/seller sentiment labels. Uses `flexDirection: 'row'` with `justifyContent: 'space-between'` to place sell and buy labels at opposite ends. `marginBottom: 0` removes default spacing.
  - **L2610–2615:** `sentimentLabelSell`: Red color using `RED` constant, `FONT_SIZE.micro`, regular weight, `letterSpacing: 0`. Represents the seller side in the sentiment display.
  - **L2617–2622:** `sentimentLabelBuy`: Blue color using `BLUE` constant, `FONT_SIZE.micro`, regular weight, `letterSpacing: 0`. Represents the buyer side in the sentiment display.
  - **L2624–2633:** `sentimentBarRow`: Comment describes a thin two-color bar where red = seller share, blue = buyer share. Height is 2px, `borderRadius: 3`, `overflow: 'hidden'` clips children to rounded corners, `gap: 2` spaces the two halves apart.
  - **L2635–2639:** `sentimentHalf`: Comment says "One part of the bar." `height: '100%'` fills parent, `borderRadius: 3` rounds each segment.
  - **L2641–2644:** `sentimentSell`: Comment "Sellers' part in red." Sets `backgroundColor: RED`.
  - **L2646–2649:** `sentimentBuy`: Comment "Buyers' part in blue." Sets `backgroundColor: BLUE`.
  - **L2651–2656:** `footerTradeDockLayer`: Comment describes "Full-screen layer for the Sell / Lot / Buy dock." Uses `StyleSheet.absoluteFillObject` spread to cover entire parent, `zIndex: 140` and `elevation: 140` — very high z-order to ensure the trade dock floats above all chart elements.
  - **L2658–2679:** `footerTradeDock`: Comment explains this is the dock at the bottom with Sell button, lot size, and Buy button. Lines 2666–2669 provide critical context: the dock sits on the resized Android viewport, and the `paddingBottom: 20` provides "stable keyboard clearance" so the Sell/Lot/Buy row stays away from the keyboard edge without requiring a large keyboard-height calculation. Background uses `isDark` ternary (`T.bg` vs `T.glass2`). Has top border with `T.border` color. Shadow configuration: `#000` with offset `{0, -4}`, opacity `0.08`, radius `10`, plus Android `elevation: 10`.
  - **L2681–2686:** `footerLotPickerLayer`: Comment "Full-screen layer for the lot size picker." `zIndex: 72` and `elevation: 72` — lower than the trade dock (140) so the picker appears behind the dock overlay when active.
  - **L2688–2702:** `footerLotPickerCard`: Comment says "The lot picker card with a shadow; the vertical version has rounded corners." Uses `absolute` positioning, `alignSelf: 'center'` for horizontal centering. Background is `isDark ? '#1E1E1E' : '#FFFFFF'`. Border color uses dark-specific `rgba(148, 163, 184, 0.24)` vs light `#D7DEE7`. Shadow opacity varies by theme: `0.28` dark vs `0.14` light. `paddingVertical: 10`, `paddingHorizontal: 10`.
  - **L2704–2708:** `footerLotPickerCardVertical`: Comment "Vertical picker: rounded corners." `borderRadius: 14`, `overflow: 'hidden'`.
  - **L2710–2717:** `footerLotPickerVerticalBody`: Comment "Body of the vertical picker: quick buttons on top, the list of values below." `flexDirection: 'column'`, `alignItems: 'stretch'`, `gap: 8`, `flexShrink: 1`, `minHeight: 0` — the `minHeight: 0` allows flex shrinking below content size, preventing overflow issues.
  - **L2719–2725:** `footerLotPickerQuickRail`: Comment "Rows of quick lot buttons. Each button is light blue when chosen." `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'space-between'`, `gap: 4`.
  - **L2727–2734:** `footerLotPickerQuickRow`: Comment "A wider row of quick buttons with space below it." Same row layout but `gap: 12` for wider spacing, `marginBottom: 14` to separate from the value list below.
  - **L2736–2744:** `footerLotPickerQuickButton`: Comment "One quick lot button." `flex: 1` for equal-width distribution, `minHeight: 40` for touch target, `borderRadius: 8`.
  - **L2746–2749:** `footerLotPickerQuickButtonActive`: Comment "Chosen quick button: light blue." Uses theme-dependent background: `rgba(59, 130, 246, 0.14)` for dark mode, `#E8F1FF` for light mode.
  - **L2751–2757:** `footerLotPickerQuickText`: Comment "Quick button text: blue, bold when chosen." Color `#3B82F6`, `FONT_SIZE.sm`, `FONT_WEIGHT.medium`, `fontVariant: ['tabular-nums']` for aligned numeric digits in lot values.
  - **L2759–2762:** `footerLotPickerQuickTextActive`: Color `#2563EB` (darker blue), `FONT_WEIGHT.uiSemibold` for the selected state.
  - **L2764–2768:** `footerLotPickerValuesScroll`: Comment "Scrolling list of lot values (sideways, or up and down in the vertical picker)." `flex: 1` to fill remaining space, `marginHorizontal: 0`.
  - **L2770–2776:** `footerLotPickerValuesScrollVertical`: Comment "The list in the vertical picker; it may shrink to fit." `flexGrow: 0`, `flexShrink: 1`, `minHeight: 0` — allows the scroll area to shrink when viewport is constrained (e.g., keyboard visible).
  - **L2778–2783:** `footerLotPickerValuesContent`: Comment "Items of the sideways list." `alignItems: 'center'`, `gap: 4`, `paddingHorizontal: 0`.
  - **L2785–2790:** `footerLotPickerValuesContentVertical`: Comment "Items of the vertical list, full width." `alignItems: 'stretch'`, `gap: 4`, `paddingVertical: 0`.
  - **L2792–2800:** `footerLotPickerValueButton`: Comment "One lot value button. In the vertical list each item has a fixed height so the list can scroll to an exact item." `minHeight: 42` for touch target, `borderRadius: 10`, `paddingHorizontal: 6`.
  - **L2802–2805:** `footerLotPickerValueButtonVertical`: Sets explicit `height: FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT` (external constant) and `width: '100%'` — the fixed height enables programmatic scroll-to-item positioning in the vertical picker.
  - **L2807–2810:** `footerLotPickerValueButtonActive`: Comment "Chosen value: light blue fill." Theme-dependent: `rgba(59, 130, 246, 0.18)` dark vs `#E8F1FF` light.
  - **L2812–2814:** `footerLotPickerValueButtonRange`: Comment references "Values inside the selected range: a lighter fill." `rgba(59, 130, 246, 0.1)` dark vs `#F3F7FF` light — even lighter than active, used for range-highlighted lots.
  - **L2816–2822:** `footerLotPickerValueText`: Comment "Value text; blue and bold when chosen or inside the range." Theme-dependent color: `#F8FAFC` dark vs `#111827` light (near-black for light mode readability). `FONT_SIZE.lg`, `FONT_WEIGHT.medium`, `fontVariant: ['tabular-nums']`.
  - **L2824–2832:** `footerLotPickerValueTextActive` and `footerLotPickerValueTextRange`: Both use `color: '#2563EB'` and `FONT_WEIGHT.uiSemibold` — the active and range text states are visually identical in weight, differing only in the button background from the active/range styles above.
  - **L2834–2844:** `lotSelectorBar`: Comment "Older lot selector: a rounded bar with minus/plus buttons, a small label and the lot field." Uses theme-dependent semi-transparent backgrounds (`rgba(255,255,255,0.03)` dark vs `rgba(0,0,0,0.03)` light). `borderRadius: 10`, `padding: 4`, subtle border.
  - **L2846–2854:** `lotStepperBtn`: Comment "Minus/plus button of the older lot selector." Fixed `40×32` dimensions, `borderRadius: 6`, theme-dependent subtle backgrounds.
  - **L2856–2861:** `lotLabelText`: Comment "Small 'Lot' label." `FONT_SIZE.sm`, `FONT_WEIGHT.medium`, color `isDark ? '#64748B' : TEXT_MUTED`.
  - **L2863–2872:** `lotInput`: Comment "The lot number field, centred." `flex: 1` to fill available width, theme-dependent color (`#E2E8F0` dark vs `#0F172A` light), `FONT_SIZE.lg`, `FONT_WEIGHT.semibold`, `fontVariant: ['tabular-nums']`, `textAlign: 'center'`, `paddingVertical: 0`.
  - **L2874–2893:** `floatingDrawBtn`: Comment "Round floating drawing button near the bottom left of the chart, with a shadow." `position: 'absolute'`, `left: 12`, `bottom: 30`, `44×44` dimensions, `borderRadius: 22` (half of width/height for perfect circle). Theme-dependent background. Shadow: `#000`, offset `{0, 4}`, opacity `0.3`, radius `6`, elevation `6`. Border: theme-dependent opacity. `zIndex: 40` — above chart canvas but below trade dock (140) and lot picker (72).
  - **L2894–2896:** Closes the `StyleSheet.create()` call with `});` and the enclosing function/module scope with `}`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure styling definition file with no network calls, API endpoints, or data contracts.

- **Strengths:**
  - **L2666–2670:** Excellent inline documentation explaining the Android keyboard clearance rationale — this is non-obvious platform-specific behavior that future developers need to understand.
  - **L2601–2893:** Consistent theme branching (`isDark`) across all interactive elements ensures accessibility in both modes.
  - **L2803:** Use of external constant `FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT` enables programmatic scroll-to-item behavior in the lot picker, which is essential for trading UX.
  - **L2654–2655:** Careful z-index hierarchy (dock=140, picker=72, draw button=40) prevents overlay stacking conflicts.
  - **L2631:** `overflow: 'hidden'` on the sentiment bar prevents child segments from visually escaping the rounded container.
  - **L2756, 2821:** `fontVariant: ['tabular-nums']` ensures numeric lot values and prices are visually aligned, critical for financial UIs.

- **Issues, Bugs & Risks:**
  - **L2671:** The `backgroundColor: isDark ? T.bg : T.glass2` uses a `glass2` theme token that may not have sufficient contrast in light mode for the trade dock background — the dock sits behind the lot picker and should be visually distinct.
  - **L2692–2694:** Hard-coded hex colors (`#1E1E1E`, `#FFFFFF`, `rgba(148, 163, 184, 0.24)`, `#D7DEE7`) bypass the theme token system used elsewhere (`T.bg`, `T.glass2`, `T.border`). This creates inconsistency — if the theme changes, these values won't update.
  - **L2748, 2809, 2813:** Hard-coded `rgba(59, 130, 246, ...)` and `#E8F1FF` / `#F3F7FF` colors for active/range states are not theme-tokenized, creating maintenance burden if brand colors change.
  - **L2803:** `FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT` is referenced but not defined in this slice — if the constant is out of sync with actual rendered height, scroll-to-item positioning will be off by pixels.
  - **L2834–2872:** The "older lot selector" styles (`lotSelectorBar`, `lotStepperBtn`, `lotLabelText`, `lotInput`) appear to be legacy code coexisting with the newer `footerLotPicker*` styles. This dual-system could cause confusion about which lot selector is actively used.

- **Recommended Changes & Improvements:**
  - Replace hard-coded color literals (`#1E1E1E`, `#FFFFFF`, `#E8F1FF`, `rgba(59, 130, 246, ...)`) with theme tokens from the `T` object to ensure consistency across dark/light modes and future brand updates.
  - Add a deprecation comment to the "older lot selector" styles (L2834–2872) if `footerLotPicker*` is the replacement, or document which component consumes which selector style.
  - Verify that `FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT` is defined and matches the actual `footerLotPickerValueButton` height to prevent scroll-to-item misalignment.
  - Consider extracting the sentiment bar styles (L2603–2649) into a shared component or style module if used across multiple screens, rather than being defined inline in `ChartScreen.styles.ts`.

---

## `src/features/chart/ChartScreen.ts` (Lines 1–66 of 66)

- **Purpose:** This is the platform-routing entry point for the Chart screen feature. It conditionally loads either `ChartScreen.web.tsx` (for browser/web builds) or `ChartScreen.native.tsx` (for Android/iOS native builds) based on `Platform.OS`. It provides a lazy-loading mechanism via `cachedChartScreen` and a `preloadChartScreenModule()` warm-up function to eliminate synchronous bundle stalls when users tap the Chart tab.

- **Why We Use It:** In RTX5, the chart screen has divergent implementations: web uses HTML5 canvas/Skia for rendering, native uses platform-specific WebView. This file acts as a platform adapter pattern, allowing the rest of the app to import `ChartScreen` without knowing platform details. The lazy-loading with caching is critical for performance — Expo Router cold startup should not synchronously evaluate the full Chart module graph before the initial Quotes tab paints. The `preloadChartScreenModule()` function enables pre-warming during idle time for zero-stall tab transitions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** File header comment block. Explains the dual-platform architecture: `ChartScreen.web.tsx` for browsers, `ChartScreen.native.tsx` for phones. States this file "picks the right one when the app starts and exports it under one name." This is a standard React Native platform-specific file resolution pattern.
  - **L12–17:** JSDoc block. Describes the component as a "Chart Feature: Platform Router" that "conditionally exports the appropriate ChartScreen implementation based on the compilation platform (web vs. native) to handle Skia/HTML5 canvas differences." This documents the engineering rationale: Skia rendering differs between web and native, requiring separate implementations.
  - **L19:** Section comment "Imports." Followed by actual imports.
  - **L20:** `import { createElement, type ComponentType } from 'react';` — imports React's `createElement` for programmatic component instantiation and `ComponentType` for type annotations. The `type` keyword indicates TypeScript type-only import.
  - **L21:** `import { Platform } from 'react-native';` — imports the React Native `Platform` module to detect the runtime environment (`'web'`, `'ios'`, `'android'`).
  - **L23–25:** Comment explains the lazy-loading strategy: "Load only the file for the current platform lazily on first render so Expo Router cold startup does not synchronously evaluate the full Chart module graph before the initial Quotes tab paints and lifts the boot logo." This is a performance optimization — deferring the heavy Chart module evaluation until the user actually navigates to the Chart tab.
  - **L26:** `let cachedChartScreen: ComponentType | null = null;` — module-level cache variable initialized to `null`. The `ComponentType` type annotation ensures type safety. This cache persists for the app's lifetime to avoid repeated `require()` calls.
  - **L28–37:** `function loadChartScreen(): ComponentType {` — private helper function that loads and caches the platform-specific ChartScreen component.
    - **L29:** `if (!cachedChartScreen)` — checks cache before loading.
    - **L30–33:** Platform detection: `Platform.OS === 'web'` loads `./ChartScreen.web`, otherwise loads `./ChartScreen.native`. Uses `require()` for lazy module loading (not `import`).
    - **L34:** `cachedChartScreen = chartModule.ChartScreen as ComponentType;` — extracts the `ChartScreen` export from the module and casts to `ComponentType`. The `as` cast is necessary because the module's type may not be statically known.
    - **L36:** `return cachedChartScreen;` — returns the cached (or newly loaded) component.
  - **L39–43:** JSDoc for `preloadChartScreenModule()`: "Warms the platform ChartScreen module (and on native, the cached Chart WebView HTML bundle) during post-paint idle time so tapping the Chart tab — especially under lazy iOS 26 NativeTabs — incurs zero synchronous require/bundle stalls." References "iOS 26 NativeTabs" which is likely an internal codename or typo for iOS 16+.
  - **L44:** `export function preloadChartScreenModule(): void {` — exported warm-up function. Returns `void` as it's fire-and-forget.
  - **L45–56:** Try-catch block wraps the entire preload logic.
    - **L46:** `loadChartScreen();` — triggers the lazy load and cache.
    - **L47–53:** Platform-specific warm-up: `if (Platform.OS !== 'web')` loads `./ChartScreen.native` again (cached by module system) and calls `preloadChartWebViewPayload?.()` if it exists. The optional chaining `?.()` safely handles cases where the native module doesn't export this function.
    - **L48:** `// eslint-disable-next-line @typescript-eslint/no-require-imports` — suppresses linting for the `require()` call on L49, which is intentional for lazy loading.
    - **L49–51:** Type assertion: `as { preloadChartWebViewPayload?: () => void }` — narrows the type to optionally include a preload function.
    - **L52:** `nativeMod.preloadChartWebViewPayload?.();` — calls the preload function if it exists. The optional chaining prevents runtime errors if the function is not exported.
    - **L54–56:** Catch block with comment "Non-critical warm-up; first render still loads synchronously if needed." This is a resilience pattern — if preloading fails, the fallback is the synchronous lazy load on first render.
  - **L59–61:** JSDoc for the exported `ChartScreen` component: "The Chart screen component for the current platform. Other files import this and do not need to know which version they get." Documents the abstraction — consumers are decoupled from platform-specific implementation details.
  - **L63–65:** `export const ChartScreen: ComponentType = function LazyChartScreen() { return createElement(loadChartScreen()); };` — the exported component is a function component that calls `loadChartScreen()` to get the actual platform-specific component, then wraps it in `createElement()`. The function name `LazyChartScreen` is descriptive of its behavior. Note: This component will re-evaluate `loadChartScreen()` on every render, but since `loadChartScreen()` caches after first call, subsequent renders return the cached component immediately.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a platform-routing module with no network calls or API contracts.

- **Strengths:**
  - **L23–25:** Excellent performance documentation explaining why lazy loading is necessary for Expo Router cold startup — future developers understand the engineering constraint.
  - **L29, 34:** Module-level caching (`cachedChartScreen`) prevents repeated `require()` calls and module re-evaluation.
  - **L44–56:** The `preloadChartScreenModule()` function enables proactive warm-up during idle time, eliminating tab-switch latency.
  - **L52:** Optional chaining `?.()` on `preloadChartWebViewPayload` provides graceful degradation if the native module doesn't export this function.
  - **L54–56:** Try-catch wrapping the preload ensures failures don't crash the app — synchronous fallback on first render.
  - **L30–33:** Clean platform detection with explicit ternary for `web` vs `native` — easy to extend if additional platforms are added.

- **Issues, Bugs & Risks:**
  - **L42:** The comment references "iOS 26 NativeTabs" which is almost certainly a typo — iOS versions are 15, 16, 17, 18, but not 26. This could confuse developers or indicate a stale/incorrect comment.
  - **L63–65:** The `LazyChartScreen` component calls `loadChartScreen()` on every render. While the cache prevents re-evaluation, this is semantically awkward — the component should be defined once and reused, not recreated each render. A better pattern would be to export the result of `loadChartScreen()` directly after module initialization.
  - **L49–52:** The double `require('./ChartScreen.native')` on L33 and L49 is redundant — L46 already loads it via `loadChartScreen()`. The second require on L49 should use the cached module or be removed.
  - **L47–53:** The platform check `if (Platform.OS !== 'web')` is outside the try-catch, but the `require()` inside could fail if the module path is incorrect. The error handling should wrap the entire preload logic.
  - **L34:** The type cast `as ComponentType` is necessary but fragile — if `ChartScreen` is not exported from the module, this will silently produce an invalid component.

- **Recommended Changes & Improvements:**
  - Fix the typo on L42: Change "iOS 26 NativeTabs" to the correct iOS version (likely "iOS 16 NativeTabs" or remove the version reference entirely).
  - Refactor L63–65 to export the component directly: Instead of wrapping in `LazyChartScreen`, export `loadChartScreen()` result after module initialization, or use `React.lazy()` if the bundler supports it.
  - Remove the redundant `require('./ChartScreen.native')` on L49 — the module is already loaded and cached by `loadChartScreen()` on L46.
  - Add type guards or error handling to verify that `chartModule.ChartScreen` exists before casting on L34.
  - Consider adding a runtime assertion in development mode to catch missing exports early: `if (__DEV__ && !chartModule.ChartScreen) throw new Error('ChartScreen not exported');`.


---
<!-- chunk:m18-c028 in=9407 out=4513 verified=true -->

## `src/features/chart/ChartScreen.web.styles.ts` (Lines 1–650 of 911)

- **Purpose:** This file is a centralized StyleSheet factory for the web-based chart screen (`ChartScreen.web.tsx`) in the RTX5 mobile trading terminal. It produces a complete set of React Native styles—covering header layout, chart area, drawing tools, toolbar, sentiment bar, trade buttons, axis labels, and overlay widgets—dynamically themed for both dark and light modes based on a passed `ThemeColors` object and `isDark` boolean flag.

- **Why We Use It:** The pattern isolates all visual styling for the chart screen from the component logic, enabling consistent theming, easier maintenance, and platform-specific overrides (web vs. native). It is consumed by `ChartScreen.web.tsx` and possibly other sub-components that reference these style keys. The factory approach allows runtime theme switching (dark/light) without re-declaring styles in multiple places. This abstraction reduces duplication and ensures visual consistency across trading UI elements like buy/sell buttons, sentiment indicators, and toolbar icons.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File header comment block describing the scope: styles for the web chart screen. Mentions grouping (header, card, chart helpers, bottom trading, overlays, legend), notes unused styles are retained, and defines domain terms (`bid` = sell price, `ask` = buy price, `lot` = trade size). Serves as documentation for developers.
  
  - **L18–21:** Imports `StyleSheet` from React Native, `ThemeColors` type from a custom glass theme module, and `FONT_SIZE`/`FONT_WEIGHT` constants from a typography module. These are foundational dependencies for building themed styles.
  
  - **L23–26:** JSDoc comment explains the function’s purpose: builds all styles for one theme and dark/light mode. Function signature takes `T: ThemeColors` and `isDark: boolean`, indicating it's a dynamic style generator.
  
  - **L27–33:** Defines shared color constants: `APP_BG` (page background), `CHART_CANVAS_BG` (chart background), `BOTTOM_AREA_BG` (bottom trading area), `BLUE` (buy), `RED` (sell), `TEXT_MUTED` (muted text). These are conditionally set based on `isDark`, using hardcoded hex values for dark mode and theme colors otherwise.
  
  - **L35–37:** Returns `StyleSheet.create({...})` with the first style: `screen`, setting `backgroundColor` to `APP_BG` and `paddingHorizontal` to 0. Represents the root container.
  
  - **L39–46:** Defines `headerWrapper`: a container for the header with background color (dark/light conditional), bottom border (color conditional on theme), and `zIndex: 10` for stacking context. Comment describes it as a "2-row" header wrapper.
  
  - **L48–56:** `topBar`: centers content with `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'center'`, fixed height 40, and top margin 16. Intended for the centered title.
  
  - **L58–62:** `hamburgerBtn`: menu button area with padding 4 and negative left margin (-4) to align flush left.
  
  - **L64–74:** `compactHeader`: second header row with symbol on left, price on right. Uses `space-between` justification, horizontal padding 20, vertical padding adjustments, and negative top margin (-4) for tight spacing.
  
  - **L76–83:** `symbolSection`: tap target for symbol list. Contains flag stack, symbol name, and group badge. Uses `flex: 1` to expand, gap 10 between elements, and negative top margin (-8) for alignment.
  
  - **L85–89:** `flagStack`: horizontal container for two overlapping country flags. Aligns items center.
  
  - **L91–98:** `flagCircle`: single round flag (30x30), border radius 15, border width 2, border color conditional on theme. Comment notes second flag overlaps first.
  
  - **L100–102:** `flagOverlap`: applies negative left margin (-10) to force second flag to overlap the first.
  
  - **L104–109:** `symbolNameRow`: container for symbol name and group badge. Horizontal layout with gap 5.
  
  - **L111–116:** `symbolText`: symbol name text style. Color conditional on theme, font size `FONT_SIZE.md`, weight `medium`, no letter spacing.
  
  - **L118–124:** `fxBadge`: small grey badge for symbol group (e.g., FOREX, METAL). Background conditional on theme, padding 5/1, border radius 3.
  
  - **L126–131:** `fxBadgeText`: badge text style. Color conditional on theme (`#94A3B8` dark, `#64748B` light), font size `micro`, weight `medium`, letter spacing 0.5.
  
  - **L133–139:** `symbolSubText`: full symbol name below short name. Color conditional on theme, font size `md`, weight `regular`, top margin 1.
  
  - **L141–147:** `priceSection`: live price block. Centers content vertically and horizontally, expands with `flex: 1`.
  
  - **L149–156:** `livePriceText`: big live price text. Color conditional on theme, font size `titleSm`, weight `semibold`, tabular numbers enabled, no letter spacing.
  
  - **L158–164:** `priceChangeText`: small change text under price. Font size `xs`, weight `medium`, tabular numbers, top margin 1.
  
  - **L166–171:** `rightSection`: right side of header. Aligns items to flex-end, expands with `flex: 1`.
  
  - **L173–176:** `balanceContainer`: container for balance amount. Aligns items flex-end.
  
  - **L178–184:** `balanceText`: balance amount text. Color conditional on theme, font size `xl`, weight `semibold`, tabular numbers, no letter spacing.
  
  - **L186–194:** `balanceLabel`: upper-case label above balance. Color conditional on theme, font size `sm`, weight `medium`, text-transform uppercase, letter spacing 0.8, bottom margin 1.
  
  - **L196–200:** `currencyText`: currency text style. Font size `micro`, color conditional on theme, weight `medium`.
  
  - **L202–208:** `priceChangePct`: daily percent change under live price. Font size `xs`, weight `medium`, tabular numbers, top margin 1.
  
  - **L210–216:** `headerActions`: row for small header buttons. Horizontal layout, centered alignment, gap 4, top margin 3.
  
  - **L218–222:** `headerTitleContainer`: container for "Chart" title. Centers content vertically and horizontally.
  
  - **L224–229:** `headerTitleText`: "Chart" title text. Color conditional on theme, font size `title`, weight `medium`, letter spacing 0.3.
  
  - **L231–236:** `accountDot`: small dot for account type (demo/live). Width/height 6, border radius 3.
  
  - **L238–240:** `dotDemo`: green dot for demo account. Uses `T.trading.profit` color.
  
  - **L242–244:** `dotLive`: yellow dot for live account. Color conditional on theme (`#FACC15` dark, `#D97706` light).
  
  - **L246–251:** `accountTypeText`: account type text (DEMO/LIVE). Font size `sm`, weight `medium`, letter spacing 0.5.
  
  - **L253–255:** `textDemo`: demo text color. Uses `T.trading.profit`.
  
  - **L257–259:** `textLive`: live text color. Color conditional on theme (`#FACC15` dark, `#D97706` light).
  
  - **L261–266:** `card`: main body under header. Expands with `flex: 1`, transparent background.
  
  - **L268–273:** `chartContainer`: holds toolbar and chart. Expands with `flex: 1`, background set to `CHART_CANVAS_BG`, positioned relatively.
  
  - **L275–285:** `leftToolbar`: fixed-width (50px) drawing toolbar. Constrains width with `minWidth`/`maxWidth`, prevents shrinking/growing, sets background conditional on theme, adds right border.
  
  - **L287–299:** `leftToolbarOverlay`: floating toolbar overlay when not in fullscreen. Positioned absolutely, covers full height, high z-index (50), semi-transparent background (conditional on theme), right border.
  
  - **L301–322:** `floatingDrawBtn`: round floating button at bottom left. Absolute positioning, 44x44 size, border radius 22, background conditional on theme, centered content, soft shadow (color, offset, opacity, radius), elevation 8, border width 1, border color conditional on theme.
  
  - **L324–329:** `leftToolbarContent`: tool icons stacked vertically. Centered alignment, vertical padding 8, gap 2.
  
  - **L331–338:** `toolIcon`: single tool button (38x38). Centered content, border radius 5.
  
  - **L340–343:** `toolIconActive`: active tool state. Light blue background (conditional opacity), border radius 5.
  
  - **L345–351:** `toolSeparator`: thin line between tool groups. 24px wide, 1px height, background conditional on theme, vertical margin 2.
  
  - **L353–363:** `chartTopToolbar`: toolbar row above chart. Horizontal layout, centered items, horizontal padding 10, height 32, background conditional on theme, bottom border, z-index 10.
  
  - **L365–371:** `chartMetaOverlay`: position for O/H/L/C box. Absolutely positioned top-left, z-index 20.
  
  - **L373–383:** `chartMetaOhlc`: O/H/L/C box. Horizontal layout, centered items, no wrap, gap 12, padding 8/4, semi-transparent background (conditional on theme), border radius 6.
  
  - **L385–390:** `chartMetaPair`: one letter + value pair. Horizontal layout, centered items, gap 4.
  
  - **L392–398:** `chartMetaLabel`: letter (O/H/L/C) in small grey text. Color conditional on theme, font size `micro`, weight `regular`, letter spacing 0.3.
  
  - **L400–405:** `chartMetaValue`: value text. Font size `xs`, weight `regular`, tabular numbers. Color set per value by screen.
  
  - **L407–412:** `inlineActionGroup`: toolbar layout with scroll content and right-aligned button row. Horizontal layout, centered items, expands with `flex: 1`.
  
  - **L414–416:** `toolbarScrollContent`: scrollable content area. Grows with `flexGrow: 1`.
  
  - **L418–426:** `toolbarButtonRow`: row of toolbar buttons pushed right. Grows with `flexGrow: 1`, horizontal layout, centered items, justified right, height 100%, right padding 12.
  
  - **L428–433:** `toolbarLeadingGroup`: symbol name and plus button group. Horizontal layout, centered items, gap 6.
  
  - **L435–439:** `toolbarSymbolButton`: symbol name button. Min height 28, centered content.
  
  - **L441–447:** `toolbarTimeframeButton`: timeframe button. 38x28 size, centered content.
  
  - **L449–455:** `toolbarIconButton`: square icon button. 32x28 size, centered content.
  
  - **L457–463:** `toolbarSeparator`: thin vertical line between toolbar buttons. 1px width, 16px height, background conditional on theme, horizontal margin 6.
  
  - **L465–468:** `toolbarFlexSpacer`: empty space pushing buttons right. Expands with `flex: 1`.
  
  - **L470–478:** `redBoxIcon`: small red square icon box. Background set to `RED`, 24x24 size, border radius 4, centered content.
  
  - **L480–487:** `gestureWrap` and `canvas`: touch area and drawing canvas. Both expand with `flex: 1`.
  
  - **L489–497:** `xAxis`: time axis row at bottom. Absolutely positioned bottom, left/right 0, height 24, horizontal layout.
  
  - **L499–505:** `xTick`: one time label. Absolutely positioned, color set to `TEXT_MUTED`, font size `md`, top margin 4.
  
  - **L507–513:** `axisLabelY`: price label on right side. Absolutely positioned right 8, color set to `TEXT_MUTED`, font size `md`.
  
  - **L515–523:** `priceTagWrap`: price tag at right edge. Absolutely positioned right 0, padding 4/2, left border radius 4.
  
  - **L525–531:** `priceTagText`: price tag text. Color conditional on theme (`#fff` dark, `#0F172A` light), font size `md`, weight `medium`, tabular numbers.
  
  - **L533–537:** `crosshairText`: text next to crosshair. Color conditional on theme (`#E2E8F0` dark, `#475569` light), font size `sm`.
  
  - **L539–547:** `bottomArea`: bottom trading area. Background conditional on theme, padding 14/12/10, top border, border color conditional on theme.
  
  - **L549–554:** `sentimentLabelsRow`: sentiment texts row. Horizontal layout, justified space-between, bottom margin 0.
  
  - **L556–561:** `sentimentLabelSell`: "xx% SELL" text. Color set to `RED`, font size `micro`, weight `regular`, letter spacing 0.3.
  
  - **L563–569:** `sentimentLabelBuy`: "xx% BUY" text. Color set to `BLUE`, font size `micro`, weight `regular`, letter spacing 0.3.
  
  - **L571–579:** `sentimentBarRow`: thin sentiment bar. Horizontal layout, height 2, bottom margin 4, border radius 3, overflow hidden, gap 2.
  
  - **L581–585:** `sentimentHalf`: one part of the bar. Height 100%, border radius 3.
  
  - **L587–589:** `sentimentSell`: red sentiment segment. Background set to `RED`.
  
  - **L591–593:** `sentimentBuy`: blue sentiment segment. Background set to `BLUE`.
  
  - **L595–601:** `tradeControlsRow`: Sell/Buy buttons row. Horizontal layout, horizontal margin 40, bottom margin 10, gap 12.
  
  - **L603–610:** `actionBtn`: trade button base style. Expands with `flex: 1`, border radius 10, padding 4/4, border width 1.
  
  - **L612–616:** `actionBtnSell`: red Sell button. Background set to `RED`, no border.
  
  - **L618–621:** `actionBtnBuy`: blue Buy button. Background set to `BLUE`, no border.
  
  - **L623–626:** `actionSpacer`: zero-width spacer between buttons. Width 0.
  
  - **L628–634:** `actionBtnHeader`: top line of button (label and arrow). Horizontal layout, justified space-between, centered items, bottom margin 0.
  
  - **L636–642:** `actionBtnLabelTitle`: button label text (SELL/BUY). Color white, font size `xl`, weight `medium`, letter spacing 1.
  
  - **L644–646:** `actionBtnLabelSell`: sell button label. Color white.
  
  - **L648–650:** `actionBtnLabelBuy`: buy button label. Color white.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely presentational style definition file with no network calls, API endpoints, WebSocket events, or data contracts.

- **Strengths:** 
  - Lines 27–33: Centralized color constants (`APP_BG`, `BLUE`, `RED`, etc.) ensure consistent theming across components.
  - Lines 149–156, 178–184, 400–405: Use of `fontVariant: ['tabular-nums']` prevents layout jitter during live price updates.
  - Lines 301–322: Floating button uses proper shadow implementation with cross-platform support (`shadowColor`, `elevation`).
  - Lines 549–593: Sentiment bar and labels are visually distinct with clear color coding (red/blue) matching trading conventions.
  - Lines 26–650: Comprehensive comment coverage explains intent, grouping, and conditional logic for dark/light modes.

- **Issues, Bugs & Risks:** 
  - Lines 290, 303: Use of `as any` type assertion (`position: 'absolute' as any`) suggests potential type safety issues or React Native version incompatibility. This could mask underlying type errors.
  - Lines 644–650: `actionBtnLabelSell` and `actionBtnLabelBuy` both set color to `'#FFFFFF'` (white), making them visually identical despite different backgrounds. This may be intentional but reduces semantic clarity.
  - No explicit error handling for missing `ThemeColors` properties or invalid `isDark` values.
  - Potential performance risk if `StyleSheet.create` is called frequently without memoization (not visible in this slice).

- **Recommended Changes & Improvements:** 
  - Replace `as any` type assertions with proper TypeScript typing or React Native compatibility checks.
  - Add validation for `ThemeColors` object properties to prevent runtime errors.
  - Consider memoizing the `makeStyles` result if used in performance-critical paths.
  - Clarify the purpose of `actionBtnLabelSell` and `actionBtnLabelBuy` having identical white color—ensure this matches design intent.
  - Add unit tests for style generation logic to catch regressions in theme switching.


---
<!-- chunk:m18-c029 in=4259 out=7605 verified=true -->

## `src/features/chart/ChartScreen.web.styles.ts` (Lines 651–911 of 911)

- **Purpose:** This file segment is the concluding portion of a React Native (Expo) StyleSheet definition for a TradingView-inspired chart screen in the RTX5 Mobile trading terminal. It defines styles for lot/volume selectors, chart overlays (loading/error/no-data states), action buttons, a TradingView-style legend (symbol title, price, change, status pill, dropdown), and a bottom toolbar with time-range pills and date/time indicators. All styles use theme-aware conditional branching (dark vs. light mode) and design-token constants (`FONT_SIZE`, `FONT_WEIGHT`, `BLUE`, `T.*` colors).

- **Why We Use It:** This StyleSheet provides the visual presentation layer for the chart feature module. It is consumed by chart sub-component renderers that display instrument data, lot selectors, overlay messages (retry/error states), and TradingView-mimicking legends/bottom toolbars. The theme-aware design ensures consistent appearance across dark and light modes. The `tabular-nums` font variant prevents numeric jitter during live price updates.

- **Line-by-Line & Comment Walkthrough:**
  - **L651:** Empty line — purely whitespace separator before the next style definition block.
  - **L652:** Inline comment explaining `actionBtnPriceText` style: it displays price under a label and uses equal-width digits to prevent visual jumping during price updates.
  - **L653:** Opens `actionBtnPriceText` style property assignment.
  - **L654:** Sets text color to semi-transparent white (`rgba(255,255,255,0.85)`) — used in dark mode context; likely overridden elsewhere for light mode.
  - **L655:** Applies medium-large font size via `FONT_SIZE.md` token.
  - **L656:** Sets font weight to semibold for emphasis.
  - **L657:** Applies `tabular-nums` font variant — critical for trading UI where prices update rapidly; prevents digit-width changes from causing layout jitter.
  - **L658:** Closes `actionBtnPriceText` style object with trailing comma.
  - **L659:** Empty line — separator between style definitions.
  - **L660:** Inline comment: "Volume (lot) box with its minus and plus buttons" — describes the container for a lot selector UI component.
  - **L661:** Opens `lotSelectorBar` style property.
  - **L662:** `flexDirection: 'row'` — horizontal layout for the lot selector bar.
  - **L663:** `alignItems: 'center'` — vertically centers children within the bar.
  - **L664:** `justifyContent: 'center'` — horizontally centers children within the bar.
  - **L665:** Theme-aware background color: subtle white overlay in dark mode, subtle black overlay in light mode.
  - **L666:** `borderRadius: 10` — rounded corners for the lot selector container.
  - **L667:** `padding: 2` — minimal padding inside the selector bar.
  - **L668:** `borderWidth: 1` — thin border around the container.
  - **L669:** Theme-aware border color: subtle white in dark, subtle black in light.
  - **L670:** Closes `lotSelectorBar` style.
  - **L671:** Empty line — separator.
  - **L672:** Inline comment: "Minus / plus button" — describes stepper button for lot increment/decrement.
  - **L673:** Opens `lotStepperBtn` style.
  - **L674:** `width: 40` — fixed width for stepper buttons.
  - **L675:** `height: 20` — compact height for stepper buttons.
  - **L676:** `alignItems: 'center'` — centers content horizontally within button.
  - **L677:** `justifyContent: 'center'` — centers content vertically within button.
  - **L678:** `borderRadius: 6` — rounded corners on stepper buttons.
  - **L679:** Closes `lotStepperBtn` style.
  - **L680:** Empty line — separator.
  - **L681:** Inline comment: "Lot:" label — text label preceding the lot input.
  - **L682:** Opens `lotLabelText` style.
  - **L683:** `fontSize: FONT_SIZE.sm` — small font for secondary label text.
  - **L684:** `fontWeight: FONT_WEIGHT.medium` — medium weight for label readability.
  - **L685:** Theme-aware color: slate gray `#64748B` in dark mode, `TEXT_MUTED` token in light mode.
  - **L686:** Closes `lotLabelText` style.
  - **L687:** Empty line — separator.
  - **L688:** Inline comment: "Typed volume, centred" — the actual lot quantity input field styling.
  - **L689:** Opens `lotInput` style.
  - **L690:** `flex: 1` — input expands to fill available space within parent.
  - **L691:** Theme-aware text color: light gray `#E2E8F0` in dark, dark `#0F172A` in light.
  - **L692:** `fontSize: FONT_SIZE.base` — base font size for input text.
  - **L693:** `fontWeight: FONT_WEIGHT.semibold` — semibold weight for input emphasis.
  - **L694:** `fontVariant: ['tabular-nums']` — equal-width digits to prevent layout shift during value changes.
  - **L695:** `textAlign: 'center'` — centered text alignment within the input.
  - **L696:** `paddingVertical: 0` — no vertical padding on the input field itself.
  - **L697:** Closes `lotInput` style.
  - **L698:** Empty line — separator.
  - **L699:** Inline comment: "One horizontal grid line" — a single grid line rendered on the chart.
  - **L700:** Opens `gridLine` style.
  - **L701:** `position: 'absolute'` — absolute positioning for chart overlay grid lines.
  - **L702:** `left: 0` — anchored to left edge.
  - **L703:** `right: 0` — stretches to right edge.
  - **L704:** `height: 1` — single pixel height for thin grid line.
  - **L705:** Theme-aware background: semi-transparent white in dark mode, `T.borderSubtle` token in light mode.
  - **L706:** Closes `gridLine` style.
  - **L707:** Empty line — separator.
  - **L708:** Inline comment: "Layer over the chart for the loading, error and 'no data' messages" — describes a full-screen overlay for chart state messages.
  - **L709:** Opens `chartOverlay` style.
  - **L710:** `...StyleSheet.absoluteFillObject` — spreads absolute positioning properties to fill parent entirely.
  - **L711:** `zIndex: 10` — high z-index to ensure overlay appears above chart content.
  - **L712:** `alignItems: 'center'` — horizontal centering of overlay content.
  - **L713:** `justifyContent: 'center'` — vertical centering of overlay content.
  - **L714:** Theme-aware semi-transparent background: near-black with 85% opacity in dark mode, near-white with 85% opacity in light mode. This creates a dimming effect over the chart.
  - **L715:** `paddingHorizontal: 24` — horizontal padding for overlay content.
  - **L716:** `paddingVertical: 16` — vertical padding for overlay content.
  - **L717:** Closes `chartOverlay` style.
  - **L718:** Empty line — separator.
  - **L719:** Inline comment: "Main message text, and the smaller text under it" — primary message displayed in the overlay.
  - **L720:** Opens `overlayText` style.
  - **L721:** `color: T.text` — uses theme token for primary text color.
  - **L722:** `fontSize: FONT_SIZE.xl` — extra-large font for primary overlay message.
  - **L723:** `fontWeight: FONT_WEIGHT.semibold` — semibold weight for emphasis.
  - **L724:** `marginTop: 12` — top margin spacing from above element (likely an icon above).
  - **L725:** `textAlign: 'center'` — centered text alignment.
  - **L726:** Closes `overlayText` style.
  - **L727:** Empty line — separator.
  - **L728:** Inline comment: "Smaller grey text under the message, at most 320 wide" — secondary helper text below the main overlay message.
  - **L729:** Opens `overlaySubText` style.
  - **L730:** `color: T.textMuted` — muted theme token for secondary text.
  - **L731:** `fontSize: FONT_SIZE.md` — medium font size, smaller than main overlay text.
  - **L732:** `lineHeight: 20` — fixed line height for readability of wrapped text.
  - **L733:** `marginTop: 8` — top margin separating from main overlay text above.
  - **L734:** `textAlign: 'center'` — centered alignment.
  - **L735:** `maxWidth: 320` — constrains maximum width to prevent text stretching on wide screens; good responsive design.
  - **L736:** Closes `overlaySubText` style.
  - **L737:** Empty line — separator.
  - **L738:** Inline comment: "Row of buttons under the message (it wraps on small screens)" — container for action buttons like "Retry" or "Select Symbol".
  - **L739:** Opens `overlayActions` style.
  - **L740:** `marginTop: 20` — top margin separating buttons from message text.
  - **L741:** `flexDirection: 'row'` — horizontal button layout.
  - **L742:** `flexWrap: 'wrap'` — allows buttons to wrap on small screens; critical for responsive design.
  - **L743:** `justifyContent: 'center'` — centers button row horizontally.
  - **L744:** `gap: 10` — spacing between wrapped button rows.
  - **L745:** `maxWidth: '100%'` — constrains container width to parent width percentage.
  - **L746:** Closes `overlayActions` style.
  - **L747:** Empty line — separator.
  - **L748:** Inline comment: "One message button (Retry, Select Symbol), and its blue text" — individual action button within the overlay actions row.
  - **L749:** Opens `overlayAction` style.
  - **L750:** `minHeight: 44` — minimum 44pt height ensures touch target accessibility (WCAG/iOS HIG compliance).
  - **L751:** `paddingHorizontal: 16` — horizontal padding inside button.
  - **L752:** `paddingVertical: 12` — vertical padding inside button.
  - **L753:** `borderRadius: 10` — rounded button corners.
  - **L754:** `backgroundColor: T.glass2` — uses glass/frosted theme token for background.
  - **L755:** `borderWidth: 1` — thin border on button.
  - **L756:** `borderColor: T.borderSubtle` — subtle theme border color.
  - **L757:** `justifyContent: 'center'` — centers content vertically within button.
  - **L758:** `maxWidth: '100%'` — constrains button width to parent.
  - **L759:** Closes `overlayAction` style.
  - **L760:** Empty line — separator.
  - **L761:** Inline comment: "Blue button text" — text color within overlay action buttons.
  - **L762:** Opens `overlayActionText` style.
  - **L763:** `color: BLUE` — blue color for actionable text, consistent with interactive element convention.
  - **L764:** `fontSize: FONT_SIZE.base` — base font size for button text.
  - **L765:** `fontWeight: FONT_WEIGHT.uiSemibold` — semibold weight for UI element emphasis.
  - **L766:** `textAlign: 'center'` — centered text alignment.
  - **L767:** Closes `overlayActionText` style.
  - **L768:** Empty line — separator.
  - **L769:** Inline comment: "Small legend at the top left of the chart, in the style of TradingView" — TradingView-style legend positioned at chart top-left corner.
  - **L770:** Opens `tvLegendContainer` style.
  - **L771:** `position: 'absolute'` — absolute positioning over chart canvas.
  - **L772:** `top: 10` — 10px from top edge.
  - **L773:** `left: 14` — 14px from left edge.
  - **L774:** `zIndex: 10` — high z-index to appear above chart canvas.
  - **L775:** `flexDirection: 'column'` — vertical stacking of legend elements.
  - **L776:** Closes `tvLegendContainer` style.
  - **L777:** Empty line — separator.
  - **L778:** Inline comment: "One legend row and the symbol title" — a single row within the legend containing the instrument symbol.
  - **L779:** Opens `tvLegendRow` style.
  - **L780:** `flexDirection: 'row'` — horizontal layout for legend row contents.
  - **L781:** `alignItems: 'center'` — vertical centering of row items.
  - **L782:** `gap: 6` — spacing between items in the row.
  - **L783:** Closes `tvLegendRow` style.
  - **L784:** Empty line — separator.
  - **L785:** Opens `tvLegendSymbolTitle` style.
  - **L786:** Theme-aware color: `#D1D4DC` in dark, `#131722` in light — TradingView's actual color palette values.
  - **L787:** `fontSize: FONT_SIZE.base` — base font size for symbol title.
  - **L788:** `fontWeight: FONT_WEIGHT.uiSemibold` — semibold weight for emphasis.
  - **L789:** `letterSpacing: 0` — no extra letter spacing, matching TradingView appearance.
  - **L790:** Closes `tvLegendSymbolTitle` style.
  - **L791:** Empty line — separator.
  - **L792:** Inline comment: "Small round status sign with a short line inside" — a circular status indicator with an internal dash/line, mimicking TradingView's connection/status indicator.
  - **L793:** Opens `tvLegendStatusPill` style.
  - **L794:** `width: 14` — small circular dimensions.
  - **L795:** `height: 14` — small circular dimensions.
  - **L796:** `borderRadius: 7` — makes the 14×14 element perfectly circular (radius = half width).
  - **L797:** Theme-aware background: `#1E1E1E` dark, `#E0E3EB` light — muted background for status pill.
  - **L798:** `alignItems: 'center'` — centers the inner status dot.
  - **L799:** `justifyContent: 'center'` — vertically centers the inner status dot.
  - **L800:** Closes `tvLegendStatusPill` style.
  - **L801:** Empty line — separator.
  - **L802:** Inline comment: "Short line inside the status sign" — the dash/line indicator inside the status pill circle.
  - **L803:** Opens `tvLegendStatusDot` style.
  - **L804:** `width: 6` — narrow width for dash shape.
  - **L805:** `height: 2` — thin height reinforcing the line/dash appearance.
  - **L806:** Theme-aware background: `#D1D4DC` dark, `#131722` light — matches the symbol title color for visual consistency.
  - **L807:** Closes `tvLegendStatusDot` style.
  - **L808:** Empty line — separator.
  - **L809:** Inline comment: "Legend price and change texts" — displays current price and percentage change in the legend.
  - **L810:** Opens `tvLegendPriceValue` style.
  - **L811:** `fontSize: FONT_SIZE.md` — medium font size for price display.
  - **L812:** `fontWeight: FONT_WEIGHT.semibold` — semibold weight for price emphasis.
  - **L813:** Closes `tvLegendPriceValue` style.
  - **L814:** Empty line — separator.
  - **L815:** Opens `tvLegendPriceChange` style.
  - **L816:** `fontSize: FONT_SIZE.md` — medium font size for change percentage.
  - **L817:** `fontWeight: FONT_WEIGHT.regular` — regular weight, lighter than price value for visual hierarchy.
  - **L818:** Closes `tvLegendPriceChange` style.
  - **L819:** Empty line — separator.
  - **L820:** Inline comment: "Small drop-down button in the legend, and its text" — a dropdown button within the legend for symbol/indicator selection.
  - **L821:** Opens `tvLegendDropdownBtn` style.
  - **L822:** `flexDirection: 'row'` — horizontal layout for dropdown button contents.
  - **L823:** `alignItems: 'center'` — vertically centers button contents.
  - **L824:** Theme-aware background: `#1E1E1E` dark, `#FFFFFF` light.
  - **L825:** `borderWidth: 1` — border on dropdown button.
  - **L826:** Theme-aware border color: `#2A2E39` dark, `#E2E8F0` light.
  - **L827:** `borderRadius: 4` — slight rounding on dropdown button corners.
  - **L828:** `paddingHorizontal: 6` — horizontal padding inside dropdown.
  - **L829:** `height: 22` — fixed compact height for dropdown button.
  - **L830:** `gap: 4` — spacing between dropdown button content items (icon + text).
  - **L831:** Closes `tvLegendDropdownBtn` style.
  - **L832:** Empty line — separator.
  - **L833:** Inline comment: "Drop-down button text" — text label inside the dropdown button.
  - **L834:** Opens `tvLegendDropdownText` style.
  - **L835:** `fontSize: FONT_SIZE.sm` — small font for compact dropdown text.
  - **L836:** `fontWeight: FONT_WEIGHT.medium` — medium weight for dropdown text.
  - **L837:** Theme-aware color: `#D1D4DC` dark, `#131722` light — consistent with legend text colors.
  - **L838:** Closes `tvLegendDropdownText` style.
  - **L839:** Empty line — separator.
  - **L840:** Inline comment: "Bottom bar under the chart with the time ranges" — toolbar at chart bottom containing time range selection pills.
  - **L841:** Opens `tvBottomToolbar` style.
  - **L842:** `flexDirection: 'row'` — horizontal layout for bottom toolbar.
  - **L843:** `alignItems: 'center'` — vertically centers toolbar contents.
  - **L844:** `justifyContent: 'space-between'` — pushes left group and right group apart.
  - **L845:** `paddingHorizontal: 12` — horizontal padding for toolbar.
  - **L846:** `paddingVertical: 4` — minimal vertical padding.
  - **L847:** Theme-aware background: `#121212` dark, `#F8FAFC` light — slightly different from chart background for visual separation.
  - **L848:** `borderTopWidth: 1` — top border separating toolbar from chart.
  - **L849:** Theme-aware border color: `#2A2E39` dark, `#E5E7EB` light.
  - **L850:** Closes `tvBottomToolbar` style.
  - **L851:** Empty line — separator.
  - **L852:** Inline comment: "Left group of range buttons; each range button, and the chosen one" — container for time range selection pills on the left side.
  - **L853:** Opens `tvRangesLeft` style.
  - **L854:** `flexDirection: 'row'` — horizontal layout for range pills.
  - **L855:** `gap: 4` — spacing between range pill buttons.
  - **L856:** Closes `tvRangesLeft` style.
  - **L857:** Empty line — separator.
  - **L858:** Opens `tvRangePill` style.
  - **L859:** `paddingHorizontal: 6` — horizontal padding inside range pill.
  - **L860:** `paddingVertical: 4` — vertical padding inside range pill.
  - **L861:** `borderRadius: 4` — slight rounding on pill corners.
  - **L862:** Closes `tvRangePill` style.
  - **L863:** Empty line — separator.
  - **L864:** Opens `tvRangePillActive` style — the active/selected state of a range pill.
  - **L865:** Theme-aware background: `#1E1E1E` dark, `#E2E8F0` light — highlights the active time range selection.
  - **L866:** Closes `tvRangePillActive` style.
  - **L867:** Empty line — separator.
  - **L868:** Inline comment: "Range button text, and the chosen range text" — text styling for range pill labels (inactive state).
  - **L869:** Opens `tvRangeText` style.
  - **L870:** Theme-aware color: `#758696` dark, `#787B86` light — muted gray for inactive range text.
  - **L871:** `fontSize: FONT_SIZE.sm` — small font for compact range labels.
  - **L872:** `fontWeight: FONT_WEIGHT.medium` — medium weight for readability.
  - **L873:** Closes `tvRangeText` style.
  - **L874:** Empty line — separator.
  - **L875:** Opens `tvRangeTextActive` style — active/selected range text.
  - **L876:** Theme-aware color: `#F8FAFC` dark, `#0F172A` light — bright/high-contrast for active state.
  - **L877:** Closes `tvRangeTextActive` style.
  - **L878:** Empty line — separator.
  - **L879:** Inline comment: "Right group of the bottom bar: date button, clock and 'auto'" — container for right-side toolbar elements.
  - **L880:** Opens `tvRangesRight` style.
  - **L881:** `flexDirection: 'row'` — horizontal layout for right group.
  - **L882:** `alignItems: 'center'` — vertical centering.
  - **L883:** `gap: 4` — spacing between right-side toolbar items.
  - **L884:** Closes `tvRangesRight` style.
  - **L885:** Empty line — separator.
  - **L886:** Inline comment: "Date Range text" — label text for date range dropdown/button.
  - **L887:** Opens `tvRangeDropdownText` style.
  - **L888:** `color: isDark ? '#787B86' : '#787B86'` — note: both branches resolve to the same color `#787B86`.
  - **L889:** `fontSize: FONT_SIZE.sm` — small font for compact label.
  - **L890:** `fontWeight: FONT_WEIGHT.regular` — regular weight for secondary text.
  - **L891:** `marginRight: 2` — small right margin for spacing.
  - **L892:** Closes `tvRangeDropdownText` style.
  - **L893:** Empty line — separator.
  - **L894:** Inline comment: "Clock text" — timestamp/clock display text.
  - **L895:** Opens `tvRangeTimeText` style.
  - **L896:** `color: isDark ? '#787B86' : '#787B86'` — again, both theme branches use the same color.
  - **L897:** `fontSize: FONT_SIZE.sm` — small font size.
  - **L898:** `fontWeight: FONT_WEIGHT.regular` — regular weight.
  - **L899:** `marginLeft: 4` — left margin for spacing from date range text.
  - **L900:** Closes `tvRangeTimeText` style.
  - **L901:** Empty line — separator.
  - **L902:** Inline comment: "Blue 'auto' text" — indicates automatic mode for time range selection.
  - **L903:** Opens `tvRangeAutoText` style.
  - **L904:** `color: '#2962FF'` — hardcoded blue color, matching TradingView's blue accent for interactive elements.
  - **L905:** `fontSize: FONT_SIZE.sm` — small font size.
  - **L906:** `fontWeight: FONT_WEIGHT.regular` — regular weight.
  - **L907:** `marginLeft: 8` — left margin for separation from clock text.
  - **L908:** Closes `tvRangeAutoText` style.
  - **L909:** `});` — closes the StyleSheet.create() call (the entire StyleSheet definition ends here).
  - **L910:** Empty line — end of file.
  - **L911:** Empty line — end of file (may be trailing newline).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is a pure style definition file with no network or API contract references.

- **Strengths:**
  - **L657, L694:** Excellent use of `tabular-nums` font variant to prevent price/value layout jitter during live updates — critical for trading UI stability.
  - **L750:** `minHeight: 44` on `overlayAction` ensures touch target accessibility compliance (iOS HIG / WCAG 2.5.5 minimum touch target).
  - **L742:** `flexWrap: 'wrap'` on `overlayActions` ensures responsive behavior on narrow screens — prevents overflow.
  - **L735:** `maxWidth: 320` on `overlaySubText` prevents text stretching on wide devices while maintaining readability.
  - **L714:** Semi-transparent overlay with 85% opacity creates effective visual dimming while keeping chart partially visible for context.
  - **Consistent theming:** All styles use `isDark` ternary branching with design tokens (`T.*`, `FONT_SIZE.*`, `FONT_WEIGHT.*`), ensuring maintainable and consistent dark/light mode support.
  - **L796:** `borderRadius: 7` on a 14×14 element creates a perfect circle — geometric precision for status indicator.
  - **Clear comment documentation:** Every style block has a descriptive inline comment explaining its purpose and visual role.

- **Issues, Bugs & Risks:**
  - **L888:** `color: isDark ? '#787B86' : '#787B86'` — both theme branches resolve to identical color `#787B86`. This is redundant; the ternary is unnecessary. While not a bug, it suggests either a missing dark-mode-specific color or an intentional choice that defeats the purpose of the ternary pattern. If the dark mode color should be different (e.g., lighter), this is a visual bug.
  - **L896:** Same issue as L888 — `color: isDark ? '#787B86' : '#787B86'` — redundant ternary with identical branches for both themes.
  - **L654:** `actionBtnPriceText` uses `rgba(255,255,255,0.85)` without a corresponding dark/light mode check. If this style is used in both themes, light mode will have white text that is invisible on light backgrounds. However, this may be handled elsewhere (e.g., light mode overrides or component-level theme switching).
  - **L830:** `gap: 4` uses the flexbox `gap` property which has inconsistent support in React Native across older versions (requires RN 0.71+). If targeting older React Native/Expo versions, this could fail silently or cause layout issues.
  - **L744:** Same concern — `gap: 10` in `overlayActions` requires modern React Native support.
  - **L855, L883:** Same `gap` usage concern for `tvRangesLeft` and `tvRangesRight`.
  - **No explicit `accessibilityRole` guidance in styles:** While styles are correct, the comments don't indicate whether accessibility roles (e.g., `button`, `heading`) are applied at the component level — this is outside this StyleSheet's scope but worth noting for completeness.

- **Recommended Changes & Improvements:**
  - **L888 & L896:** Remove the redundant ternary `isDark ? '#787B86' : '#787B86'` and use a single color value, OR fix the dark mode color to be appropriately distinct (e.g., a lighter gray like `#94A3B8` for dark mode readability against dark backgrounds).
  - **L654:** Verify that `actionBtnPriceText` color works in both light and dark themes. If light mode needs a different color, add a theme-aware conditional: `color: isDark ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.85)'`.
  - **L744, L830, L855, L883:** If supporting older React Native versions (< 0.71), replace `gap` with explicit `margin` on individual items. If gap is already used project-wide and the minimum RN version is 0.71+, this is acceptable.
  - **Consider adding `testID` comments** near style definitions to help QA engineers identify components in test automation, especially for overlay states (error, loading, no-data) that are critical to test.
  - **L797:** The `tvLegendStatusPill` background color (`#1E1E1E` dark / `#E0E3EB` light) might benefit from dynamic theming based on connection status (e.g., green for connected, red for disconnected) rather than a static style — consider if this should be a base style with modifier variants.


---
<!-- chunk:m18-c030 in=11084 out=3193 verified=true -->

## `src/features/chart/ChartScreen.web.tsx` (Lines 1–650 of 3094)

- **Purpose:** This is the web-specific charting screen for the RTX5 mobile trading application. It renders a full technical analysis interface inside a browser DOM element using the Lightweight Charts library (`lightweight-charts`). The screen is selected via platform-specific file resolution (`ChartScreen.web.tsx` vs `ChartScreen.native.tsx`). It displays candlestick data, live prices, trade buttons, volume bars, drawing tool overlays, and trade receipt cards, all driven by WebSocket-fed market data and local state stores.

- **Why We Use It:** This file exists as the browser-targeted implementation of the chart screen, separate from the native mobile version (`ChartScreen.native.tsx`). The web version draws charts directly in the DOM without an embedded WebView, enabling faster rendering and native browser interactions. The micro-component pattern (LivePriceHeader, LiveTradeButtons, LiveTvLegend) isolates frequently-updating price data into small subtrees, preventing full-screen re-renders on every WebSocket tick — a critical performance optimization for real-time financial data display.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–26:** File-level documentation header. Describes the full visual hierarchy of the chart screen from top to bottom: header with symbol and live price, toolbar with timeframe/chart-type selectors, optional drawing tools sidebar, the chart canvas itself with OHLC values and trade markers, bottom time-range bar, and the trading area with Sell/Buy buttons and lot-size input. Lists trading terminology glossary (bid = sell price, ask = buy price, lot = trade size, position = open trade, pending order = waiting order, SL/TP = stop loss/take profit) for developer onboarding.

  - **L28–96:** Import block organized by concern: styles/FastPressable, React/React Native core views, toolbar icons and drawing tools, state management (settings/theme/account), live candle/quote hooks, order/position/deal/alert queries, Lightweight Charts library types and functions, chart helpers (Renko, colors, time ranges, overlays), and trade helper utilities. The imports reference Zustand stores (`useUserPreferences`, `usePositionsState`), React Query hooks (`useOrdersByLoginQuery`, `usePendingOrdersQuery`), and domain-specific modules (`liveCandleStream`, `customCandlestickSeries`).

  - **L98–113:** Lightweight Charts library imports: `createChart`, `createSeriesMarkers`, `IChartApi`, `ISeriesApi`, color types, crosshair modes, series types (AreaSeries, BarSeries, LineSeries, LineStyle, LineType, HistogramSeries). These provide the chart rendering engine that draws inside a DOM canvas element.

  - **L114–132:** Additional imports for position state management, active broker session capture, trading signal modals, WebSocket market data (`hasLiveQuoteFeedData`, `useMarketData`), executable quote resolution, quote integrity checks (`quoteActionBlockMessage`, `recordBlockedPriceAction`), live clock, trading error classification, position history, deals, alerts, and demo trade authentication prompts.

  - **L134–193:** Chart rendering module imports: custom candlestick series (`buildRTX5CustomCandlestickSeriesOptions`, `createRTX5CustomCandlestickPaneView`, `mapCandlesToRTX5CustomCandlestickData`), custom volume series, chart volume helpers (`CHART_MAIN_PRICE_SCALE_MARGINS_WITH_VOLUME`, `getDisplayVolume`, `resolveVolumeBarColors`), Renko brick generation, live chart sync (`buildChartSeriesSnapshot`, `EMPTY_CHART_SERIES_SNAPSHOT`), overlay payloads, trade history overlap detection, price precision (`resolveChartDisplayDecimals`), area chart direction, time range presets, Zustand shallow comparison, market sentiment calculation, candle normalization, trade volume utilities, and trade action builders.

  - **L194–217:** Symbol metadata and chart constants imports: `SYMBOL_FLAGS`, `SYMBOL_LOGOS`, symbol category/name/key resolvers, and chart layout constants (`CHART_AREA_TIME_SCALE_MIN_BAR_SPACING`, `CHART_AREA_LINE_WIDTH`, `CHART_CANDLE_RENDER_OPACITY`, `CHART_DEFAULT_TIME_SCALE_BAR_SPACING`, `CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH`, etc.).

  - **L218–228:** Timeframe constants array from `CANDLE_HISTORY_TIMEFRAMES` (M=minutes, H=hours, D1=day, W1=week, MN=month). OHLC color constants: neutral dark (`#FFFFFF`), neutral light (`#0F172A`), high=green (from theme profit color), low=red (`#F23645`).

  - **L231–253:** `applyWebAreaRecentViewport` function: positions the area chart viewport to show the most recent data. Takes chart API instance, data length, and visible bar target. Returns early if no data. Calculates visible bars as minimum of data length and the target. Sets minimum bar spacing via `chart.timeScale().applyOptions()` then sets the visible logical range from `(rightEdge - visibleBars)` to `rightEdge`, where rightEdge is `Math.max(0.5, dataLength - 0.5)`. This ensures the newest candle is fully visible at the right edge.

  - **L259–294:** `shouldExpandUntouchedWebAreaViewport` function: determines whether to widen the viewport when older history is loaded. Returns `false` if no previous range exists, previous length ≤ 0, next length ≤ previous length, or if the new first time is not older than previous (not a history load). Returns `false` if the user scrolled back from the newest bar (previous right edge comparison). Widens only when default bar count increased AND current span matches default width within tolerance (`Math.max(2, priorDefaultBars * 0.03)`). This prevents fighting user scroll position while allowing automatic expansion when the user hasn't interacted.

  - **L298–307:** `VolumeSourceCandle` type definition: fields required for volume bar rendering — `time`, `open`, `close`, optional `volume`, `tickVolume`, `realVolume`, `closed`.

  - **L311–351:** `withAlpha` utility function: takes a color string and alpha value (0–1), returns color with modified transparency. Handles `rgba(...)` format by parsing comma-separated RGB values and replacing alpha. Handles `rgb(...)` format similarly. Handles hex colors by expanding 3-char shorthand (`#abc` → `#aabbcc`), then parsing hex pairs for R/G/B values. Returns unchanged string for unrecognized formats. Falls back to grey (`rgba(148, 163, 184, ${alpha})`) when no color provided.

  - **L356–367:** `getVolumeBarColor` function: determines color for a single volume bar based on candle direction. Uses uptrend color when `close >= open`, downtrend color otherwise. Falls back to `#2962FF` (blue) or `#EF5350` (red) defaults. Applies higher opacity (0.78) for active/hovered bars vs 0.32 for inactive.

  - **L370–398:** `buildVolumeDatum` function: constructs a volume bar data point for the chart. Calls `getDisplayVolume()` with volume settings to get raw value. Applies minimum value floor if provided. Resolves visual colors based on chart type. Returns object with `time`, `value`, and direction-based color (upColor or downColor).

  - **L405–448:** `LivePriceHeader` micro-component wrapped in `React.memo`. Takes `symbol`, `styles`, `displayDecimals`, `priceSource`, and `active` props. Uses `useMarketData([symbol], active)` to fetch live quotes. Selects bid or ask based on `priceSource` preference. Renders placeholder `---` when price is null. Displays "LIVE PRICE" vs "DELAYED SNAPSHOT" label based on `resolveSessionQuoteActionAvailability()`. Shows formatted price and daily change percentage with directional coloring (green for profit, `#F23645` for loss, muted grey for unknown).

  - **L456–626:** `LiveTradeButtons` micro-component. Uses `useExecutableQuote(symbol, active, 16)` for throttled quote updates. Extracts `latestBid` and `latestAsk` with zero-fallback for unknown values. Checks `isPublicDemoTradePrompt` from user preferences state. Resolves `quoteActionAvailability` via `resolveChartTradeQuoteAvailability()`. The `handleTrade(side)` function performs: (1) `markTradeIntent()` for telemetry, (2) checks one-click trading state from preferences, (3) calls `requestOrrnnDemoTradeAuth()` for unauthenticated users, (4) navigates to order-ticket screen if one-click is off, (5) reads current executable quote and validates availability, (6) records blocked price actions and shows alert when unavailable, (7) captures broker session provenance via `captureActiveBrokerSessionProvenance()`, (8) validates trading login matches session account, (9) builds market order payload with `buildChartMarketOrderPayload()` and unique `frontendIntentId`, (10) calls `placeOrder()` with receipt callback. Renders Sell button (red, chevron-down icon, bid price) and Buy button (blue, chevron-up icon, ask price) with `disabled` state when quotes unavailable. Uses `runCriticalTradeAction()` wrapper with `activateOnPressIn`, `activateOnTouchStart`, `unstable_pressDelay={0}` for instant response.

  - **L631–650:** `LiveTvLegend` micro-component. Uses `useLiveTick(symbol, undefined, active)` for latest candle data and `useMarketData([symbol], active)` for daily change. Returns null when no tick or fewer than 2 candles. Extracts `latestBid` from `latestTick.close`, calculates `changePct` from live quotes. Renders legend container with price change percentage colored by direction (profit color, `#F23645` red, or muted).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None explicitly defined in this slice. The code references WebSocket feeds (`candlesSocket`/`quotesSocket`), order placement via `usePlaceOrderExecutor()`, and query hooks (`useOrdersByLoginQuery`, `usePendingOrdersQuery`, `useAlertsQuery`) but actual endpoints are encapsulated in imported modules.

- **Strengths:**
  - **Micro-component isolation (L405, L456, L631):** LivePriceHeader, LiveTradeButtons, and LiveTvLegend are wrapped in `React.memo` with isolated render cycles, preventing full-screen re-renders on WebSocket price ticks — critical for 60fps chart interactivity.
  - **Trade safety guards (L485–556):** Comprehensive validation chain before order execution: telemetry marking, one-click state check, authentication prompt, session provenance capture, trading login validation, and blocked price recording. Prevents trading on stale quotes or mismatched accounts.
  - **Viewport management logic (L231–294):** `applyWebAreaRecentViewport` and `shouldExpandUntouchedWebAreaViewport` correctly preserve user scroll position while auto-expanding for history loads, with tolerance-based detection of user interaction.
  - **Color parsing robustness (L311–351):** `withAlpha` handles rgba, rgb, and hex formats including 3-char shorthand expansion, with graceful fallback for unknown formats.
  - **Fast press handling (L586–589, L609–612):** `activateOnPressIn`, `activateOnTouchStart`, `unstable_pressDelay={0}` ensures instant button response for time-sensitive trading actions.

- **Issues, Bugs & Risks:**
  - **L405, L456, L631:** All three micro-components use `any` type for props, bypassing TypeScript type safety. This allows prop mismatches to compile without error and could cause runtime crashes if parent components pass incorrect shapes.
  - **L409:** `useMarketData([symbol], active)` is called inside `LivePriceHeader` but the returned data structure (`liveQuotes[symbol]`) is accessed without null-checking the symbol key existence, which could cause undefined property access if the symbol is not in the market data map.
  - **L548:** Trading login comparison `String(tradingLogin) !== actionProvenance.identity.accountLogin` uses string coercion which may mask type mismatches (e.g., numeric login vs string comparison). Should use strict equality with consistent types.
  - **L282:** Magic number `1.25` tolerance for user scroll detection lacks documentation explaining why this specific value was chosen. Could cause viewport expansion edge cases if tolerance is too tight or too loose for different chart configurations.
  - **L389:** `Math.max(minValue, rawValue)` logic assumes `rawValue > 0` check on L389 but the condition `typeof minValue === 'number' && rawValue > 0` could evaluate incorrectly if `rawValue` is `NaN` — `NaN > 0` is false but the intent is unclear.

- **Recommended Changes & Improvements:**
  - Replace `any` prop types on L405, L456, L631 with proper TypeScript interfaces defining the expected shape for styles, displayDecimals, lotSize, candles, etc.
  - Add explicit null-check for `liveQuotes[symbol]` before accessing `.ask`, `.bid`, `.changePct` properties in LivePriceHeader and LiveTvLegend.
  - Use strict type equality instead of `String()` coercion on L548; ensure `tradingLogin` and `actionProvenance.identity.accountLogin` are the same type or normalize both to string consistently.
  - Document the `1.25` tolerance value on L282 with rationale (e.g., "accounts for sub-pixel rendering variance in chart libraries").
  - Add `Number.isFinite()` check before comparing `rawValue > 0` on L389 to handle `NaN` and `Infinity` edge cases.
  - Extract the trade order validation logic (L485–576) into a reusable `validateAndExecuteTrade()` function to reduce duplication if other chart components need similar order flows.
  - Add JSDoc comments to `buildVolumeDatum` and `getVolumeBarColor` explaining the volume settings resolution logic and active/inactive state semantics.


---
<!-- chunk:m18-c031 in=11581 out=4139 verified=true -->

## `src/features/chart/ChartScreen.web.tsx` (Lines 651–1300 of 3094)

- **Purpose:** This slice is a continuation of the web-specific `ChartScreen` component for the RTX5 mobile application. It contains helper components (`CustomDatePicker`), utility functions for timeframe mapping, date resolution, chart tick labels, candle data mapping for various chart types (line, area, candles, Renko), and the beginning of the main `ChartScreen` component itself which orchestrates chart state management, theme integration, live market data subscriptions, user preferences, trade volume management, and chart visual data transformations.

- **Why We Use It:** This code exists specifically for web/browser deployment of the RTX5 trading platform. The `.web.tsx` suffix indicates this is a platform-specific implementation that runs only in web contexts, separate from native mobile implementations. The helper functions handle complex scenarios like multiple timestamp formats from backend servers, Renko brick path-dependency calculations, and chart type-specific data transformations required by the Lightweight Charts library.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–657:** Continuation of a JSX component that displays formatted backend price and daily change percentage. This appears to be part of a symbol display or quote card. The closing braces indicate the end of this component definition, with `formatBackendPrice` and `formatBackendDailyChange` utility functions being called.

  - **L659–661:** Comments describing `CustomDatePicker`: a simple month calendar used on web, drawn with plain div elements, highlighting today, allowing month navigation, day selection, Today button, and Clear button.

  - **L662:** Function signature for `CustomDatePicker` accepting props: `visible`, `onClose`, `onSelectDate`, `bg`, `text`, `accent`, `borderColor`, all typed as `any`.

  - **L665:** `useState(new Date())` initializes `currentDate` to track which month the calendar displays; comment explains useState as a remembered value that triggers redraws.

  - **L668:** Early return of `null` when `visible` is false, preventing calendar rendering when closed.

  - **L670–671:** Extract `year` and `month` from `currentDate` using `getFullYear()` and `getMonth()`.

  - **L674–676:** Calculate `daysInMonth` using day 0 of next month (JavaScript trick), `firstDay` weekday, and `startDay` adjusted to Monday-start weeks (converting Sunday=0 to 6, otherwise subtract 1).

  - **L679–680:** Arrow button handlers for previous/next month navigation; `e.stopPropagation()` prevents click events from bubbling to the backdrop overlay.

  - **L683–685:** Build array of day cells: empty `null` cells for `startDay` offset, then one cell per day in the month.

  - **L690:** Fixed-position dark backdrop overlay with `rgba(0,0,0,0.3)` background, `zIndex: 9998`, and `onClick` handler to close calendar.

  - **L694–710:** Calendar container styling: centered fixed position with transform, `zIndex: 9999`, configurable background color, border using `borderColor || accent` fallback, 20px padding, 16px border radius, responsive width with `min(300px, calc(100vw - 32px))`, box-sizing border-box, max-height constraint, overflow auto, configurable text color, and box shadow.

  - **L712–718:** Month header with navigation: flex layout showing current month/year using `toLocaleString`, gap-12 flex container with up/down arrow icons styled as pointers, calling `handlePrev` and `handleNext`.

  - **L721–723:** Weekday header grid: 7-column grid layout displaying abbreviated weekday names (Mo, Tu, We, Th, Fr, Sa, Su) with accent color and medium font weight.

  - **L727–743:** Calendar days grid: 7-column grid, clicking a day calls `onSelectDate(d)` and `onClose()` if day exists; today's cell gets accent background and white text; empty cells have opacity 0 for invisibility.

  - **L746–749:** Bottom action buttons: "Clear" closes without selection, "Today" selects today and closes; both use `stopPropagation()` to prevent backdrop click interference.

  - **L755–765:** `mapTf` function converts timeframe codes to short labels: M5→"5 m", H1→"1 h", D1→"1 d", W1→"1 w", MN→"1 M"; falls back to original string for unrecognized formats.

  - **L768:** `CHART_MONTHS` constant array of abbreviated month names for time label formatting.

  - **L770–797:** `resolveChartDate` function handles multiple timestamp formats: empty string→null, numeric string→convert to number, text date→parse or null; uses magnitude thresholds to determine if value is nanoseconds (>4.2e16), microseconds (>4.2e13), milliseconds (>4.2e10), or seconds (default).

  - **L799–815:** `formatChartTickLabel` produces UTC time strings: "HH:MM" without date, or "DD Mon HH:MM" with date inclusion.

  - **L817–831:** `formatXLabel` formats Unix timestamps for x-axis: "day/month" for daily/weekly/monthly charts, "HH:MM" for intraday timeframes.

  - **L833–839:** `getLastCandleSignature` creates a string signature from last candle's time/open/high/low/close/volume for change detection optimization.

  - **L841–888:** `mapWebChartData` transforms candles to chart-type-specific data shapes: line/area use close price only, candles/hollow/renko use custom candlestick format with up/down colors; Renko uses path-dependent brick building from full history.

  - **L890–898:** `mapWebChartTick` converts single candle for live updates using same rules as `mapWebChartData`; noted for time-based modes only, Renko requires full history context.

  - **L900–904:** `getSafeChartDimensions` ensures minimum 1×1 pixel chart size to prevent library failures.

  - **L906–908:** `getContainerChartDimensions` calculates chart size from container minus small margins (4px width, 8px height).

  - **L912–919:** JSDoc comment describing the main `ChartScreen`: web browser chart screen with Lightweight Charts, header, toolbar, drawing toolbar, O/H/L/C values, sentiment, Buy/Sell buttons, volume control, and time range bar.

  - **L920–928:** Component state initialization: `useMarketTradeReceipts()` for order progress cards, `useIsFocused()` for visibility tracking, `useTheme()` for theme colors, `useIsDarkTheme()` for dark mode, `useMemo(() => makeStyles(T, isDark))` for dynamic styles.

  - **L931–933:** Theme color extraction: `BLUE` for buy primary, `RED` for sell primary, `TEXT_MUTED` for grey text.

  - **L936–967:** `useUserPreferences` with `useShallow` selector destructures chart settings: symbol, timeframe, visual type, price source, colors, color scheme, display options, trade volume, and their setters; comment explains `useShallow` prevents unnecessary redraws.

  - **L970–972:** Additional preference selectors: `preferencesHydrated` (storage loaded flag), `chartShowOnChart`, `chartAutoScaleEnabled`.

  - **L974–979:** `resolvedChartColors` useMemo computing final chart colors based on chart colors, color scheme, and dark/light mode.

  - **L981–982:** `baseSymbol` useMemo resolving base symbol key from MT4/MT5 suffix like 'm', '.c', '_std'.

  - **L985–989:** Live data hooks: `useMarketData` for quotes, `chartLiveQuote` extraction, `useInstrumentMeta` for symbol details, `chartLiveQuoteDigitsSource` for precision source, `hasLiveChartQuote` validation.

  - **L992–996:** UI state: `setSidebarOpen` from UI state store, local states for timeframe picker, symbol picker, and signal details visibility.

  - **L999–1001:** Position state: `refreshPositions` from positions store, `accountLogin` for resolved trading login, `activeBrokerQuerySession` for current session.

  - **L1004–1016:** `useEffect` for position refresh: runs when screen focused and account exists, immediate refresh plus 10-second interval, cleanup with `clearInterval`.

  - **L1018–1037:** Refs declaration with comment explaining refs as boxes that persist between redraws without triggering redraws: `showTemplatesMenu` state, `scrollRef`, `chartContainerRef`, `chartRef` (IChartApi), `seriesRef`, `overlayMarkersRef`, `tradeHistoryPrimitiveRef` (complex type with series/primitive/requestUpdate/payload), `volumeSeriesRef`, `lastVolumePointRef`, `lastCandleLengthRef`, `lastRenderedCandleSignatureRef`, `renderedSeriesSnapshotRef`.

  - **L1039–1054:** Screen state declarations: `chartLayout` dimensions, `chartType` alias, `showChartTypeMenu`, `showMoreMenu`, `overlaySyncRevision`, `isChartExpanded` from UI state, `setIsChartExpanded`, `activeTool`, `showDrawingToolbar`, `toolbarNeutralIconColor`, `toolbarFullscreenIconColor` (blue when expanded), `showCalendar`.

  - **L1056–1058:** `drawingToolsRef` for drawing tools manager, `overlayRevision` counter state.

  - **L1060–1065:** `apiSymbols` from `useMarketSymbols` hook, `availableSymbols` useMemo building chart symbol list from current symbol and API data.

  - **L1067–1075:** `tradeVolumeBounds` useMemo extracting min/max/step volume from instrument metadata.

  - **L1078:** `lotInput` state initialized with formatted trade volume.

  - **L1080–1090:** `useEffect` for volume normalization: validates against bounds, saves normalized value if changed, otherwise just formats for display.

  - **L1092–1101:** `updateTradeVolume` useCallback for saving normalized volume and updating input display.

  - **L1103–1112:** `commitLotDraft` useCallback for user input commit: empty input reverts to saved volume, otherwise normalizes and saves typed value.

  - **L1114–1116:** State for active date range (quick time ranges) and custom date value from calendar.

  - **L1118–1119:** `chartDataActive` flag set to screen focus state for conditional data loading.

  - **L1121–1130:** `useLiveCandles` hook destructures: candles array, history availability, loading state, error state, refresh function, and paginate function for live candle data with symbol and timeframe.

  - **L1132–1143:** `useAreaChartHistoryExpansion` hook manages area chart bar visibility expansion: accepts active state, chart type, symbol, timeframe, cache scope key, candle count, history availability, loading state, and paginate function.

  - **L1145–1149:** `sanitizedCandles` useMemo for clean candle data: sorted, deduplicated, valid values via `sanitizeCandlesForChart`.

  - **L1151–1155:** `latestChartPrecisionPrices` useMemo extracting latest candle's OHLC prices for decimal precision fallback.

  - **L1157–1188:** `displayDecimals` useMemo resolving display precision from instrument metadata, live quote properties, and candle prices fallback; comment explains recalculation triggers on symbol/quote detail changes.

  - **L1190–1193:** `renkoExplicitInstrumentTickSize` extracted from instrument metadata using type assertion for tick_size property.

  - **L1195–1220:** `renkoMinimumPriceIncrement` useMemo resolving Renko brick grid size: prefers broker tick/point metadata, falls back to decimal precision as last unit; recalculates on any price step source or decimals change.

  - **L1222–1241:** `resolveCachedRenkoBrickSize` useCallback for stable Renko brick size calculation with cache key based on namespace, symbol, timeframe, and price increment; rebuilds when account/symbol/timeframe/price step changes.

  - **L1243–1245:** `chartDailyRangeCandle` from daily candle hook for day high/low, `hasCandles` boolean check.

  - **L1247–1248:** `timeRangeCandlesRef` ref storing latest sanitized candles for code running outside redraws.

  - **L1250–1259:** `chartCandles` useMemo filtering candles by active date range and custom date value via `filterCandlesForChartTimeRange`.

  - **L1261–1270:** `areaChartDirection` useMemo resolving up/down direction for area chart coloring based on range, points, custom date, and live change percentage.

  - **L1272–1276:** `areaChartColor` useMemo resolving area color (up or down color) based on direction and resolved chart colors.

  - **L1278–1285:** `areaChartColorRef` ref storing latest area color, with `useEffect` updating `timeRangeCandlesRef` after each render.

  - **L1287–1291:** `formatChartValue` useCallback formatting prices with server's decimal count via `formatBackendPrice`.

  - **L1293–1294:** `chartMetaLastCandle` extracted as last candle in range for O/H/L/C display.

  - **L1296–1300:** `chartSentimentQuote` useMemo beginning: object construction for market sentiment bar using live bid/ask or last close, plus today's high/low; continues beyond this slice.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (hooks like `useLiveCandles`, `useMarketData`, `useInstrumentMeta`, `useMarketSymbols` abstract backend interactions; actual endpoints are in hook implementations).

- **Strengths:**
  - Comprehensive timestamp resolution logic (L770–797) handles nanoseconds, microseconds, milliseconds, and seconds with magnitude-based detection.
  - Good use of `useMemo` and `useCallback` throughout (L976, 982, 1062, 1094, 1105, 1146, 1152, 1159, 1199, 1251, 1262, 1273) to prevent unnecessary recalculations.
  - Robust trade volume normalization (L1082–1090) with epsilon comparison (L1084) for floating-point tolerance.
  - Renko brick caching strategy (L1224–1241) with proper dependency tracking to prevent size jumping during live updates.
  - Clear inline comments explaining complex logic (L770–772, L789–790, L859–860, L877–878, L1018–1020).
  - Responsive calendar width calculation with `min()` CSS function (L704).
  - Proper event propagation handling with `stopPropagation()` in calendar controls (L679–680, L731, L747–748).

- **Issues, Bugs & Risks:**
  - **L662:** `CustomDatePicker` props typed as `any` loses type safety; should use proper interface definition.
  - **L736–737:** Today highlight logic checks both `getDate()` and `getMonth()` but not year; edge case when viewing future months with same day/month as today in different years.
  - **L1192–1193:** Type assertion `(Record<string, unknown> & { tick_size?: unknown })` may hide runtime issues if backend response structure changes unexpectedly.
  - **L1299–1300:** Slice ends mid-expression (`bid:`) with no closing bracket, making it impossible to verify complete object structure.
  - Multiple `useMemo` dependencies on optional chaining properties (L1074, 1176–1188, 1212–1218) may cause unnecessary recalculations if optional properties resolve from `undefined` to `undefined` (no change detection).

- **Recommended Changes & Improvements:**
  - Create explicit TypeScript interface for `CustomDatePicker` props instead of `any` types (L662).
  - Add year check to today highlight logic (L736–737) to prevent incorrect highlighting when viewing different years.
  - Add defensive runtime checks for `tick_size` field or document expected backend response contract (L1192–1193).
  - Consider using lodash `isEqual` or similar for deep object comparison in useMemo dependencies if optional chaining causes issues (L1176–1188).
  - Add JSDoc comments to exported utility functions (`mapTf`, `resolveChartDate`, `formatChartTickLabel`, `formatXLabel`, `getLastCandleSignature`, `mapWebChartData`, `mapWebChartTick`, `getSafeChartDimensions`, `getContainerChartDimensions`).
  - Extract color constants (`BLUE`, `RED`, `TEXT_MUTED`, `CHART_MONTHS`) to a shared constants file for reuse across components (L768, L931–933).


---
<!-- chunk:m18-c032 in=11108 out=3124 verified=true -->

## `src/features/chart/ChartScreen.web.tsx` (Lines 1301–1950 of 3094)

- **Purpose:**  
This file segment is a critical slice of the `ChartScreen.web.tsx` file in the RTX5 trading terminal. It bridges live streaming quote/market data, chart rendering via TradingView's `lightweight-charts`, user-configurable chart submodules/indicators/volume overlays, interactive trade controls (positions, pending orders, OHLC metrics), and mobile-friendly UX affordances (radial/quick time-range menus, symbol picker prefetching). It coordinates state between live WebSocket/ZMQ-like data stores, REST queries, theming, and the underlying chart canvas lifecycle.

- **Why We Use It:**  
  - **Decoupled Lifecycle:** Separating chart initialization (`L1471-1596`) from data updates (`L1598-1758`) prevents memory leaks during hot reloads/chart-type changes and isolates cleanup (`L1576-1595`).
  - **Performance Optimization:** Memoization (`L1316, L1326, L1360, L1378, L1439`) prevents unnecessary recalculations. Deferring volume recalculations to a `useRef` (`L1762-1763`) prevents expensive re-renders on every live price tick.
  - **Trade Integration:** Fetching closed positions, pending orders, and alerts (`L1349-1368`) enables rendering "Show on Chart" overlays, providing traders visual context for executed trades and resting limit/stop orders.
  - **Prefetching/Idle Work:** `prefetchSymbolPickerHistory` and `scheduleIdleWork` (`L1894-1931`) keep background chart states warm so symbol switching is instantaneous.

- **Line-by-Line & Comment Walkthrough:**
  - **L1301–1312:** Safely extracts `bid` and `ask` from `chartLiveQuote`. Uses fallback logic if the live quote is missing or `<= 0`, falling back to `chartMetaLastCandle.close` to prevent negative/zero boundary errors in sentiment calculations.
  - **L1314–1319:** Computes `sentiment` via `calculateMarketSentiment` using the live quote and daily range candle. Memoized on `chartDailyRangeCandle` and `chartSentimentQuote`.
  - **L1321–1322:** Determines `chartMetaNeutralColor` based on `isDark` theme flag to ensure proper contrast in dark/light modes.
  - **L1324–1337:** Memoizes `chartMetaItems` (Open, High, Low, Close) displayed at the top-left of the chart. Applies specific colors (`CHART_OHLC_HIGH_COLOR`, etc.) based on theme/dark mode and maps to `formatChartValue`.
  - **L1339–1344:** Computes `showChartMetaRow`. Checks if `chartDisplay.showOHLC` is enabled, `chartType !== 'renko'` (since Renko aggregates candles, OHLC is misleading), and `chartMetaItems.length > 0`.
  - **L1346–1355:** Fetches `closedPositions` and `chartDeals` via `usePositionHistoryQuery` and `useChartDealsQuery`. Enabled conditionally via `isScreenFocused` to pause fetching when the user navigates away.
  - **L1357–1360:** Fetches `activePendingOrders` and maps them via `pendingOrdersToChartOrders` for chart overlay rendering.
  - **L1361–1368:** Fetches `alerts` and `accountSummary` (balance, margin, margin level) for account metrics displayed on the chart.
  - **L1370–1374:** Extracts live account values (`liveAccountEquity`, `liveAccountMargin`, `liveAccountMarginLevel`) from `useLiveAccountState` via Zustand/state selector.
  - **L1376–1397:** Computes `overlayAccountMetrics`. Uses live metrics if finite and `> 0`, otherwise falls back to the REST `accountSummary` or `0`. Memoized to prevent render thrashing.
  - **L1399–1402:** Defines `requestOverlaySync` which increments `overlaySyncRevision` to force a redraw of chart primitives (markers, lines) when trade data changes.
  - **L1404–1428:** Defines `refreshShowOnChartSources` which triggers `requestOverlaySync`, `refreshPositions`, and various `refetch` calls for orders, closed positions, deals, alerts, and summary. Ensures overlay data is fully synchronized when the user returns to the screen.
  - **L1430–1436:** Uses `useFocusEffect` to automatically trigger `refreshShowOnChartSources` whenever the screen regains focus, keeping trade overlays fresh.
  - **L1438–1439:** Serializes `resolvedChartColors` to a string (`chartColorsSignature`) to easily track visual state changes.
  - **L1441–1451:** Manages a `forceHideLoading` state. If `sanitizedCandles` remains empty for 10 seconds (`L1449`), loading spinner is hidden to prevent infinite spinners on dead feeds. Timer resets when `chartSymbol` or `chartTimeframe` changes.
  - **L1453–1458:** Resets `forceHideLoading` if candles suddenly become available after the timeout.
  - **L1460–1466:** Derives UI states: `isError` (if `chartDataError` && no candles), `isLoading` (if 0 candles && not error && loading/within 10s), and `isNoMarketData` (0 candles, no loading, no error).
  - **L1468–1560:** Initializes `lightweight-charts`. Sets dimensions via `getContainerChartDimensions`. Configures `layout`, `grid` (SparseDotted if `showGrid`), `crosshair` (Hidden mode, custom styling), `localization` (`formatChartTickLabel`), and `timeScale` (bar spacing, `fixLeftEdge`, `fixRightEdge`). `rightPriceScale` uses `chartAutoScaleEnabled` and specific scale margins (`top: 0.08, bottom: 0.25`).
  - **L1562–1595:** Cleanup function for the chart initialization. Removes `drawingToolsRef`, `overlayMarkersRef`, `tradeHistoryPrimitiveRef`, and detaches `seriesRef`. Uses `try/catch` blocks defensively because lightweight-charts primitives can throw if detached in the wrong order or if the chart is already disposed.
  - **L1598–1611:** Series initialization. Applies `timeScale` options based on `chartType` (e.g., `CHART_AREA_TIME_SCALE_MIN_BAR_SPACING` for area charts).
  - **L1613–1621:** Resolves colors based on `chartType`. Uses `UP_COLOR`/`DOWN_COLOR` for trends, `HOLLOW_BODY` for hollow candles, and specific colors for bars.
  - **L1623–1628:** Constructs `priceFormatInfo` using `displayDecimals` to enforce precision (`minMove: 1 / Math.pow(10, displayDecimals)`).
  - **L1630–1646:** Safely removes old series and markers before adding new ones, preventing duplicate series errors.
  - **L1648–1670:** Adds a custom volume series (`createRTX5CustomVolumePaneView`) *before* the main price series if `chartType` is not area/renko. Configures opacity and style (spikes vs columns).
  - **L1672–1695:** Adds custom candle series (`createRTX5CustomCandlestickPaneView`) for `candles`, `hollow`, and `renko` types. Sets opacity, border colors, wick visibility (hidden for renko), and `lastValueVisible: false`.
  - **L1696–1704:** Adds `BarSeries` for `bars` chart type with up/down colors.
  - **L1705–1718:** Adds `AreaSeries` for `area` chart type with alpha gradients (`0.32` top, `0.04` bottom).
  - **L1719–1728:** Adds `LineSeries` for standard `line` chart type.
  - **L1731–1737:** Instantiates `DrawingToolsManager` and attaches it to the new series.
  - **L1739–1744:** Adjusts `rightPriceScale` margins (`scaleMargins`) based on `initialShowVolume` to prevent volume bars from overlapping the price axis.
  - **L1748–1756:** Resets `dataSignatureRef`, `renderedSeriesSnapshotRef`, and `lastRenderedCandleSignatureRef` to force a full data reload into the new series. Increments `overlayRevision` to redraw markers.
  - **L1760–1763:** Uses `latestVolumeSourceCandlesRef` to store the latest candles without triggering a React re-render, optimizing volume toggles.
  - **L1765–1800:** Handles volume toggling (`showRealVolumes` vs `showTickVolumes`). Applies volume data via `setData` and updates scale margins.
  - **L1816–1834:** Recolors the area chart (`applyOptions`) when `areaChartColor` changes without rebuilding the entire series, preserving the user's viewport/scroll position.
  - **L1840–1858:** Defines `applyWebTimeRange` to handle time range button clicks (e.g., "Auto", "All"). "Auto" resets `autoScale` and scrolls to real-time.
  - **L1860–1874:** Handles specific date ranges (e.g., "1D", "Custom Date") by resolving the range and calling `setVisibleRange`.
  - **L1877–1892:** `handleRangePress` and `handleCustomDateRange` manage active date range state and apply the visual range to the chart.
  - **L1894–1897:** `prefetchChartTimeframeHistory` delegates to `liveCandlesEngine.prefetchHistory`.
  - **L1899–1931:** `prefetchSymbolPickerHistory` uses `scheduleIdleWork` to prefetch history for other symbols when the symbol picker opens. Limits prefetch to `CHART_SYMBOL_PICKER_PREFETCH_LIMIT` and uses `scheduleIdleWork` to avoid blocking the UI thread. Logs failures only in `__DEV__`.
  - **L1933–1945:** `refreshSelectedChartHistory` normalizes the symbol/timeframe and triggers `liveCandlesEngine.prefetchHistory` and `refreshHistoryForContext`.
  - **L1947–1950:** `handleOpenSymbolPicker` closes other menus (like `tfOpen`) and opens the symbol picker.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None directly in this slice (REST calls are abstracted via React Query hooks like `usePositionHistoryQuery`, `useAlertsQuery`, `useAccountSummary`).
  - WebSocket/Streaming data is handled via `liveCandlesEngine` and `useLiveAccountState`.

- **Strengths:**
  - **Defensive Cleanup:** Extensive use of `try/catch` in cleanup blocks (`L1576-1595`, `L1630-1646`) prevents crashes when switching chart types or disposing of the component.
  - **Performance:** `latestVolumeSourceCandlesRef` (`L1762`) prevents expensive volume recalculations on every live tick.
  - **UX Resilience:** The 10-second timeout for loading spinners (`L1443-1451`) prevents infinite spinners on dead feeds.
  - **Modularity:** Clear separation of chart initialization (`L1471`) and data updates (`L1598`).

- **Issues, Bugs & Risks:**
  - **L1596:** Dependency array `[isDark, BLUE, RED, displayDecimals, resolvedChartColors, chartDisplay.showGrid]` might be too granular or cause excessive re-initialization if `resolvedChartColors` object identity changes frequently (e.g., on every render if not memoized correctly upstream).
  - **L1660:** `as any` type assertion on `buildRTX5CustomVolumeSeriesOptions` hides potential type mismatches between the custom options and the lightweight-charts library.
  - **L1694:** `as any` type assertion on `buildRTX5CustomCandlestickSeriesOptions` similarly hides type safety.
  - **L1885:** `handleCustomDateRange` uses `e: any`, reducing type safety for the date event.
  - **L1917:** `prefetchChartTimeframeHistory` catches errors but only logs them in `__DEV__`. In production, silent failures might hide prefetch issues.

- **Recommended Changes & Improvements:**
  - Replace `as any` assertions in `L1660` and `L1694` with proper type definitions from `lightweight-charts` or custom interfaces to enforce type safety.
  - Ensure `resolvedChartColors` is strictly memoized upstream to prevent unnecessary chart re-initializations.
  - Add production-level error reporting (e.g., Sentry) in `L1917` for prefetch failures, not just `__DEV__` logs.
  - Type the `handleCustomDateRange` event parameter properly (e.g., `React.ChangeEvent<HTMLInputElement>`).


---
<!-- chunk:m18-c033 in=10813 out=4893 verified=true -->

## `src/features/chart/ChartScreen.web.tsx` (Lines 1951–2600 of 3094)

- **Purpose:** This slice covers the chart data synchronization engine, overlay rendering system, layout management, and the beginning of the JSX return block for the RTX5 mobile chart screen. It bridges canonical candle data into Lightweight Charts (LWC) series rendering, manages trade-history primitives (solid arrows and dashed connector lines), computes chart overlay annotations (positions, SL/TP, pending orders, alerts), and renders the header UI with symbol info, live price, and balance display.

- **Why We Use It:** This is the core rendering pipeline for the trading chart. It exists to: (1) efficiently synchronize real-time candle data with the chart library via incremental updates rather than full redraws, (2) draw user-visible overlays like trade positions, alerts, and trade history paths directly onto the chart canvas, (3) adapt to broker-specific symbol resolution, and (4) provide a responsive layout that works in both normal and fullscreen modes. Callers include the parent `<Screen>` component, Lightweight Charts library internals, and Zustand store selectors.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1951–1957:** Closes a `useCallback` handler. It closes three menus (`setShowChartTypeMenu`, `setShowMoreMenu`, `setShowTemplatesMenu`), opens the symbol picker (`setSymbolPickerOpen(true)`), and calls `prefetchSymbolPickerHistory()` to pre-load data. The dependency array only includes `prefetchSymbolPickerHistory`, which is notable — menu-close setters are stable from `useState` so they don't need to be listed.

  - **L1959–1965:** `handleTimeframeSelect` callback. Comment explains: "The user picked a timeframe: reset the time range, load fresh history, and save the choice." Resets `activeDateRange` to `'auto'`, clears `customDateValue` to `null`, calls `refreshSelectedChartHistory` with the current symbol and new timeframe, then sets the chart timeframe. Dependencies are `[chartSymbol, refreshSelectedChartHistory, setChartTimeframe]`.

  - **L1967–1977:** `handleSymbolSelect` callback. Comment: "The user picked a symbol: same steps. Picking the current symbol does nothing." Guards against re-selecting the same symbol with an early return (L1969–1971). Otherwise resets date range, refreshes history, and sets the new chart symbol. Dependencies: `[chartSymbol, chartTimeframe, refreshSelectedChartHistory, setChartSymbol]`.

  - **L1979–1985:** `useEffect` for broker symbol resolution. Comment explains: "If the saved symbol is not offered by this broker (or is written differently), switch to the broker's matching or first available symbol." Guards on `isScreenFocused` (L1982) to avoid running when the screen is backgrounded. Calls `resolveBrokerChartSymbol` and conditionally triggers `handleSymbolSelect`. Dependencies: `[apiSymbols, chartSymbol, handleSymbolSelect, isScreenFocused]`.

  - **L1987–1992:** `useEffect` for time range application. Comment: "When candles first arrive, or the range or timeframe changes, move the view to the chosen range." Guards on `hasCandles` (L1990). Calls `applyWebTimeRange` with `activeDateRange` and `customDateValue`. Dependencies include `hasCandles` to trigger when candle data first loads.

  - **L1994–2004:** Main candle synchronization `useEffect` begins. Comment block (L1994–1999) explains the dual-mode strategy: full reload on context changes, incremental updates for live price ticks. L2001–2004 guards: returns early if `seriesRef.current` is null (chart not yet built).

  - **L2006–2008:** Constructs a data signature `sig` from `${chartSymbol}-${chartTimeframe}-${isDark}-${chartType}-${chartColorsSignature}` (L2007). Comment explains this is used to detect context changes requiring a full reload. `safeCandles` is assigned from `sanitizedCandles` (L2008).

  - **L2010–2013:** Renko-specific brick size resolution. If `chartType === 'renko'`, resolves a cached Renko brick size via `resolveCachedRenkoBrickSize`; otherwise sets `renkoBrickSize` to `undefined`.

  - **L2015–2019:** Renko data mapping. Comment explains: "Renko is path-dependent: one source-candle update can complete several boxes. Diff the rendered bricks, not only the canonical candle list." Maps chart data via `mapWebChartData` only for Renko; `null` otherwise.

  - **L2021–2026:** Snapshot capture. Comment: "A short summary of what the chart showed before and what it should show now, plus the current view range (needed for the area chart check further down)." Captures `previousSnapshot` from `renderedSeriesSnapshotRef.current` and `previousVisibleLogicalRange` from the chart's time scale (L2024–2026).

  - **L2028–2030:** Builds the next snapshot via `buildChartSeriesSnapshot` using either Renko-mapped data or `safeCandles` directly (L2029).

  - **L2032–2038:** Update mode determination. Comment: "Choose how to update: full reload when the context changed or all candles disappeared; otherwise compare old and new summaries to pick 'nothing', 'update last bar' or 'full reload'." Computes `contextChanged` by comparing `dataSignatureRef.current` to `sig`. Uses a ternary: if context changed OR all candles disappeared but previously had some, mode is `'full_reload'`; otherwise delegates to `getChartSeriesUpdateMode`.

  - **L2040–2043:** Early return if `updateMode === 'noop'` — nothing changed, skip rendering entirely. Comment: "Nothing changed: skip."

  - **L2045–2074:** `try` block begins. **Full reload branch** (L2047): When `safeCandles.length === 0` OR `updateMode === 'full_reload'`. Maps data via `mapWebChartData` (L2048–2049), calls `seriesRef.current.setData()` (L2050). Then rebuilds volume bars if `volumeSeriesRef.current` exists (L2053): checks `shouldShowChartVolume`, builds volume data array via `buildVolumeDatum` for each candle (L2057–2062), applies to volume series (L2064), stores last volume point (L2065–2069). If volume should not be shown, clears volume data to empty array (L2071) and nullifies `lastVolumePointRef` (L2072).

  - **L2075–2108:** **Incremental update branch** (else). Comment (L2076): "Small update: only send the newest bar (or newest Renko brick) and its volume bar." Extracts last candle from `safeCandles` (L2077), maps via either Renko data or `mapWebChartTick` (L2078–2080). Guards if `mappedTick` is null (L2083–2085). Calls `seriesRef.current.update()` (L2088). Updates volume incrementally if volume enabled (L2091–2108): builds volume datum, updates volume series, stores last volume point.

  - **L2111–2136:** Area chart viewport logic. Comment (L2111–2112): "Area chart: show the newest bars on first load, after a context change, or when older history arrived and the user has not moved the view." Complex condition (L2113–2128): checks `chartType === 'area'`, candles exist, chart ref exists, AND either context changed, previous snapshot was empty, or `shouldExpandUntouchedWebAreaViewport` returns true (checking if user has manually scrolled). If true, calls `applyWebAreaRecentViewport` (L2131–2135).

  - **L2138–2142:** Comment: "Remember what was sent, so the next run can compare." Stores `sig`, `nextSnapshot`, candle length, and last candle signature into refs for the next comparison cycle.

  - **L2143–2145:** Catch block. Comment: "Chart might be disposed." Silently swallows errors — this is intentional to prevent crashes when the chart component is being torn down.

  - **L2146–2156:** Dependency array for the main candle sync effect: `[sanitizedCandles, isDark, chartSymbol, chartTimeframe, chartType, chartColorsSignature, areaVisibleBarTarget, resolvedChartColors, resolveCachedRenkoBrickSize]`.

  - **L2158–2160:** Positions state from Zustand (`usePositionsState`) and `positionLinesRef` initialization. Comment: "Open positions, and a box for the price lines currently drawn on the chart."

  - **L2162–2173:** Bid/ask resolution via `useMemo`. Comment: "Bid and ask for the overlay: live prices when there is a live feed, otherwise the last close price." Calls `resolveChartTradeButtonQuote` with live bid/ask (conditionally based on `hasLiveChartQuote`) and fallback to last candle close. Dependencies include `chartLiveQuote?.ask`, `chartLiveQuote?.bid`, `chartMetaLastCandle?.close`, `hasLiveChartQuote`.

  - **L2175–2191:** `overlayLiveBid` and `overlayLiveAsk` via `useMemo`. Comment (L2175): "Only real positive prices are used; otherwise 'no price'." Validates with `Number.isFinite` and `> 0` guard for bid (L2177–2182) and ask (L2185–2191).

  - **L2193–2241:** Overlay payload construction via `useMemo`. Comment (L2193–2194): "Everything drawn on top of the price series: price lines (positions, SL/TP, pending orders, alerts, live price) and markers (trade arrows)." Guards on `preferencesHydrated` (L2198–2200) to avoid flash of unstyled items. Calls `buildChartOverlayPayload` with comprehensive inputs (L2205–2224). Adds dashed ASK price line conditionally (L2228–2233) when `chartDisplay.showAskPriceLine` is true and live ask exists. For Renko (L2239–2241), strips markers but keeps price lines since "Renko bricks do not have real candle times."

  - **L2271–2272:** `overlayPayloadSignature` via `JSON.stringify` — comment: "The overlay as text, so it is only redrawn when something really changed." This serializes the entire overlay payload for comparison.

  - **L2274–2278:** Overlay rendering effect. Comment: "Draws the overlay on the price series: remove the old lines and markers, then add the new ones." Guards on `seriesRef.current` (L2278).

  - **L2280–2288:** Removes old price lines and markers. Iterates `positionLinesRef.current` to remove each line (L2281–2283, try-catch for safety), resets the ref array (L2285), detaches overlay markers (L2287–2288).

  - **L2290–2306:** Creates new price lines. Comment: "Add each horizontal price line. Errors are logged and do not stop the other lines." Iterates `overlayPayload.priceLines`, creates price lines via `seriesRef.current.createPriceLine()` (L2294–2301), pushes to `positionLinesRef.current`. Try-catch per line (L2303–2305) with console.error logging.

  - **L2308–2318:** Trade history arrow separation. Comment (L2308–2309): "Separate trade-history execution arrows (drawn on canvas with pinpoint anchors & solid connectors) from library markers (patterns/alerts)." Defines `isTradeArrow` predicate (L2310–2316): checks for `id.startsWith('trade-history-')` AND shape is `arrowUp`/`arrowDown`. Filters into `nativeMarkers` and `tradeArrowMarkers` (L2317–2318).

  - **L2320–2480:** Canvas primitive for trade history. Comment (L2320): "Attach/update canvas primitive for solid trade connectors + filled institutional execution arrows." Checks if primitive is attached to the correct series (L2323–2334), creates holder object with series, primitive, requestUpdate, and payload (L2337–2346). Defines `paneView` with renderer (L2347–2456): uses `useBitmapCoordinateSpace` for HiDPI rendering (L2359), calculates arrow dimensions based on bar spacing (L2364–2367), draws trade history segments as dashed lines (L2371–2406) and trade arrows as filled geometric shapes (L2409–2449) with overlap detection (`isOverlappingTradeHistorySegment`, `isOverlappingTradeHistoryArrow`). Creates primitive object with `attached`, `detached`, `updateAllViews`, `paneViews` (L2457–2466). Attaches to active series (L2469–2470) or updates existing holder payload (L2473–2478). Triggers update via `requestUpdate` (L2479).

  - **L2482–2493:** Adds non-trade-history markers (patterns/alerts) via `createSeriesMarkers` (L2485–2488). Dependencies: `[isDark, overlayPayloadSignature, overlayRevision, overlaySyncRevision]` (L2493).

  - **L2495–2507:** Chart layout handler. `CHART_HEIGHT` derived from `chartLayout.height` (L2495). `handleLayout` callback (L2498–2507): updates chart layout state with width/height, applies chart dimensions via `getSafeChartDimensions` accounting for 4px and 8px padding.

  - **L2509–2518:** Fullscreen resize effect. Comment: "After switching fullscreen on or off, resize the chart shortly after the layout has settled." Uses `setTimeout(..., 50)` to wait for layout to settle, then applies dimensions via `getContainerChartDimensions`. Dependencies: `[isChartExpanded]`.

  - **L2520–2526:** Symbol display metadata. Comment: "Header details of the symbol: name without slashes, flags, full name, group (FOREX, METAL...) and logo." Computes `displaySymbol` (slash-removed), `symbolFlags`, `symbolName`, `symbolCategory`, `symbolLogo` from lookup maps.

  - **L2528–2548:** Dynamic X-axis labels. Comment: "Three evenly spaced time labels taken from the candles, with their position in percent." `useMemo` computing labels at 1/4, 2/4, 3/4 positions (L2536–2545), using `formatXLabel` with the chart timeframe. Dependencies: `[chartCandles, chartTimeframe]`.

  - **L2550–2600:** JSX return block begins. L2552: `<Screen>` wrapper. L2553: Conditional header rendering when `!isChartExpanded` (fullscreen hides header). L2556–2566: Header row 1 with "Chart" title centered via flex layout. L2570–2593: Header row 2 with symbol section — `Pressable` for symbol picker, symbol name display, category badge, chevron-down icon, and full symbol name. L2595–2600: Right section with `LivePriceHeader` component for balance, price, and P/L display.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None directly in this slice. The code references `refreshSelectedChartHistory(chartSymbol, nextTimeframe)` at L1963 and `refreshSelectedChartHistory(nextSymbol, chartTimeframe)` at L1975, which presumably trigger backend data fetches, but the actual endpoints are abstracted away.
  - The `resolveBrokerChartSymbol` function at L1983 depends on `apiSymbols` which are populated elsewhere.

- **Strengths:**
  1. **Efficient incremental update strategy (L2035–2038):** The `getChartSeriesUpdateMode` pattern avoids full `setData` calls for simple tick updates, significantly reducing rendering overhead for live trading charts.
  2. **Comprehensive error isolation (L2303–2305, L2287):** Per-item try-catch blocks for price line creation prevent one bad line from breaking the entire overlay render cycle.
  3. **HiDPI-aware canvas rendering (L2359–2367):** Uses `useBitmapCoordinateSpace` with `horizontalPixelRatio` and `verticalPixelRatio` for crisp rendering on retina displays — essential for mobile trading charts.
  4. **Overlap detection (L2390, L2423):** `isOverlappingTradeHistorySegment` and `isOverlappingTradeHistoryArrow` prevent visual clutter when multiple trades occur at similar price/time points.
  5. **Preferences hydration guard (L2198–2200):** Prevents UI flash by returning empty overlay payload until preferences are loaded, avoiding the "flash of hidden items" problem.
  6. **Screen focus awareness (L1982):** The broker symbol resolution effect only runs when the screen is focused, preventing unnecessary work during background states.

- **Issues, Bugs & Risks:**
  1. **Memory leak risk in position lines (L2281–2285):** While old lines are removed before new ones are added, if the component unmounts between the removal loop and the array reset (L2285), lines could leak. The `try-catch` at L2282 mitigates but doesn't fully address this.
  2. **Silent error swallowing (L2143–2145, L2287, L2332):** Multiple empty catch blocks suppress all errors. While intentional for disposal scenarios, this could mask real bugs in production. The comment at L2144 ("Chart might be disposed") helps but logging at debug level would be safer.
  3. **JSON.stringify for signature comparison (L2272):** Serializing the entire overlay payload with `JSON.stringify` for change detection is potentially expensive if the payload is large. This runs on every render cycle where dependencies change.
  4. **Dependency array size (L2245–2268):** The overlay payload `useMemo` has 20 dependencies. While comprehensive, this increases the risk of stale closures or missed updates if any dependency is accidentally omitted.
  5. **Timeout magic number (L2516):** The `setTimeout(..., 50)` at L2516 is arbitrary — if the layout settles slower on low-end devices, 50ms may not be enough, leading to incorrect chart dimensions.
  6. **Renko marker limitation (L2239–2241):** Stripping all markers for Renko charts means trade execution indicators are invisible, which could confuse users trading Renko-based strategies.
  7. **LivePriceHeader component boundary (L2600):** The `LivePriceHeader` is rendered with `candles={sanitizedCandles}` — if this is a large array, passing it as a prop to a child component could cause unnecessary re-renders if the component isn't properly memoized.

- **Recommended Changes & Improvements:**
  1. **Add debug-level logging in catch blocks:** Replace silent catches at L2143, L2287, L2332 with `console.debug` or a debug logger to aid troubleshooting without cluttering production logs.
  2. **Optimize overlay signature:** Consider using a hash function or shallow comparison instead of `JSON.stringify` at L2272 for large overlay payloads.
  3. **Increase timeout flexibility at L2516:** Use a configurable timeout or requestAnimationFrame-based approach instead of hardcoded 50ms.
  4. **Document Renko marker omission:** Add explicit user-facing note or UI indicator when markers are hidden for Renko charts to set expectations.
  5. **Memoize LivePriceHeader candles prop:** Ensure `sanitizedCandles` is stable-reference-memoized to prevent cascading re-renders in the header component.
  6. **Add primitive detachment cleanup:** Ensure `tradeHistoryPrimitiveRef` is properly cleaned up on component unmount to prevent orphaned canvas primitives.
  7. **Consider extracting canvas drawing logic:** The inline canvas primitive at L2347–2456 is complex (~110 lines). Extracting to a separate utility file would improve testability and maintainability.


---
<!-- chunk:m18-c034 in=10039 out=5195 verified=true -->

## `src/features/chart/ChartScreen.web.tsx` (Lines 2601–3094 of 3094)

- **Purpose:** This is the final segment of the chart screen web implementation, covering the main chart body (integrated toolbar, drawing tools sidebar, chart rendering area with overlays), bottom trading controls (sentiment bar, buy/sell buttons, lot selector), and all action sheets/modals (timeframe picker, symbol picker, templates, chart type, options menu, signal details, trade receipts). It is the visual and interactive core of the RTX5 charting page in mobile web context.

- **Why We Use It:** This file serves as the web-based chart page in the RTX5 trading terminal, providing a TradingView-style trading interface with integrated drawing tools, timeframe/symbol selection, market sentiment visualization, and trade execution. It abstracts the chart rendering into a `div` container that Lightweight Charts library draws into, and layers React Native components over it for a hybrid web+native experience. The structure follows a card-based layout with toolbar → chart area → bottom trading panel.

- **Line-by-Line & Comment Walkthrough:**

  - **L2601–2604:** Closing tags for a previous conditional block (likely a header or sub-section rendered before the main chart body). These close `</View>`, `</View>`, `</View>`, and `)}` respectively.

  - **L2606–2608:** Comment describes "Main body: toolbar, drawing toolbar and the chart." followed by the opening `<View style={styles.card}>` which is the container card for the entire chart section including toolbar and chart area.

  - **L2609:** Opening `<View style={styles.chartContainer}>` that wraps both the top toolbar and the chart row.

  - **L2610–2611:** Inline comment explaining the toolbar: "Toolbar above the chart. It scrolls sideways when the window is narrow. Each button reacts on touch-down for speed." This establishes the UX pattern for the toolbar.

  - **L2613–2614:** Comment "Top Integrated Toolbar (TradingView Exact Style)" and opening `<View style={styles.chartTopToolbar}>` for the horizontal scrollable toolbar container.

  - **L2615–2617:** A `ScrollView` configured for horizontal scrolling with `keyboardShouldPersistTaps="always"`, `showsHorizontalScrollIndicator={false}`, and `style={{ flex: 1 }}`. Content container uses `styles.toolbarScrollContent`. This allows the toolbar buttons to scroll horizontally on narrow viewports.

  - **L2618:** `<View style={styles.toolbarButtonRow}>` — the actual row container for toolbar buttons.

  - **L2619–2628:** **Symbol & Add button group** (`styles.toolbarLeadingGroup`). Contains two `Pressable` elements: (1) a text button showing `displaySymbol` that opens the symbol picker via `handleOpenSymbolPicker` on `onPressIn` with `hitSlop={8}` and `unstable_pressDelay={0}` for immediate response; (2) a plus icon button also opening the symbol picker. Both use conditional dark/light color (`#D1D4DC` vs `#131722`). The `unstable_pressDelay={0}` is a React Native Web specific prop to eliminate press delay.

  - **L2630:** A separator `<View style={styles.toolbarSeparator} />` between button groups.

  - **L2632–2636:** **Timeframe button** (comment: "Current timeframe; opens the timeframe list"). `Pressable` with `onPressIn` calling `runImmediateAction('chart.web.timeframePicker.open', () => setTfOpen(true))` — a named action string for analytics/telemetry. Displays `chartTimeframe.toUpperCase()`.

  - **L2638:** Separator.

  - **L2640–2644:** **Candles Type button** (comment: "Chart type menu (candles, line, area...)"). `Pressable` opening `setShowChartTypeMenu(true)` via `runImmediateAction('chart.web.chartType.open', ...)`. Renders `<TvCandles>` custom icon.

  - **L2646:** Separator.

  - **L2648–2652:** **Templates/Grid button** (comment: "Templates menu"). Opens `setShowTemplatesMenu(true)`. Renders `<TvGrid4>` icon.

  - **L2654:** Separator.

  - **L2656–2660:** **Expand/Fullscreen toggle button**. Toggles `isChartExpanded` state via `runImmediateAction('chart.web.expand.toggle', ...)`. Icon switches between `"contract-outline"` and `"expand-outline"` based on `isChartExpanded`.

  - **L2662:** Separator.

  - **L2664–2668:** **More menu button**. Opens `setShowMoreMenu(true)`. Renders `<Ionicons name="ellipsis-vertical">` (vertical dots icon).

  - **L2669–2671:** Closing tags for the button row, ScrollView, and top toolbar container.

  - **L2673–2674:** Comment describes "Row with the drawing toolbar on the left and the chart on the right." followed by `<View style={{ flex: 1, flexDirection: 'row' }}>` — the horizontal layout container.

  - **L2675–2678:** Multi-line comment explaining the left drawing toolbar: visible in fullscreen or when `showDrawingToolbar` is true; floating overlay otherwise; each tool has a `title` attribute for browser tooltip; selecting a tool tells the drawing tools manager and closes the toolbar.

  - **L2679–2686:** Conditional rendering `(isChartExpanded || showDrawingToolbar)` wraps a `ScrollView` with `keyboardShouldPersistTaps="always"`, `canCancelContentTouches={Platform.OS === 'ios'}`, dynamic style combining `styles.leftToolbar` and optional `styles.leftToolbarOverlay` for non-fullscreen floating state. Vertical scroll indicator hidden; content container uses `styles.leftToolbarContent`.

  - **L2687–2690:** **Crosshair tool button** (comment: "the normal pointer, no drawing"). A `<div title="Crosshair">` wrapper containing a `Pressable` that sets active tool to `'crosshair'`, calls `drawingToolsRef.current?.setActiveTool('crosshair')`, and closes the toolbar. Icon uses conditional `BLUE` or `TEXT_MUTED` color based on `activeTool === 'crosshair'`.

  - **L2692–2696:** **Trend Line tool button**. Same pattern as crosshair; sets active tool to `'trendline'`. Comment describes "Drawing tools: trend line, Fibonacci levels, text, and a long position (prediction) box."

  - **L2697–2699:** **Fib Retracement tool button**. Sets active tool to `'fib'`.

  - **L2701–2704:** **Text tool button**. Comment: "Text tool." Sets active tool to `'text'`.

  - **L2706–2709:** **Long Position tool button**. Comment: "Long position box (shows entry, target and stop on the chart)." Sets active tool to `'prediction'`.

  - **L2710:** Tool separator.

  - **L2712–2715:** **Measure tool button**. Comment: "Measure and zoom tools." Sets active tool to `'measure'`.

  - **L2716–2718:** **Zoom tool button**. Sets active tool to `'zoom'`.

  - **L2719:** Tool separator.

  - **L2721–2724:** **Stay in Drawing Mode button**. Comment: "Modes: stay in drawing mode, lock all drawings, hide all drawings." Sets active tool to `'stay_in_drawing_mode'`.

  - **L2726–2729:** **Lock All Drawings button**. Comment: "Lock all drawings so they cannot be moved." Sets active tool to `'lock'`.

  - **L2731–2734:** **Hide All Drawings button**. Comment: "Hide all drawings." Sets active tool to `'hide'`.

  - **L2735:** Tool separator.

  - **L2737–2740:** **Remove Drawings button** (trash icon). Comment: "Delete all drawings and go back to the crosshair." Calls `drawingToolsRef.current?.removeAllDrawings()` and resets `activeTool` to `'crosshair'`. Unlike other tool buttons, this one does NOT set `activeTool` via `setActiveTool` in the same pattern — it directly calls `setActiveTool('crosshair')` without a guard condition, which is correct for a one-shot action.

  - **L2741–2742:** Closing `</ScrollView>` and `)}` for the conditional drawing toolbar.

  - **L2744–2745:** Comment "The chart area. Its size changes are passed to the chart." followed by `<View style={{ flex: 1, position: 'relative' }} onLayout={handleLayout}>` — the chart rendering container with layout change handler.

  - **L2746–2747:** `<style>{`#tv-attr-logo { display: none !important; }`}</style>` — hides the Lightweight Charts attribution logo via CSS injection. This is a common practice in TradingView-based charting but technically violates the library's attribution requirements.

  - **L2749–2768:** **OHLC Meta Overlay** (shown when `showChartMetaRow` is true). `pointerEvents="none"` allows touch passthrough to the chart. Contains mapped `chartMetaItems` rendering label+value pairs with per-item color, each wrapped in a key-value pair layout (`styles.chartMetaPair`, `styles.chartMetaLabel`, `styles.chartMetaValue`).

  - **L2771–2778:** **Loading Spinner overlay**. Conditional on `isLoading`. Shows `<ActivityIndicator>` with `BLUE` color and "Loading chart data..." text over `styles.chartOverlay`.

  - **L2780–2801:** **Error/Retry overlay**. Conditional on `isError && !isLoading`. Shows a cloud-offline icon, "Unable to load chart" title, `chartDataError` message (with fallback "Waiting for market data connection..."), and two action buttons: "Retry" (calls `refreshChartHistory`) and "Select Symbol" (calls `handleOpenSymbolPicker`). Both have `accessibilityRole="button"`.

  - **L2803–2819:** **No Market Data overlay**. Conditional on `isNoMarketData`. Shows analytics icon, "No market data available" message, "Waiting for backend candle data..." subtext, and same Retry/Select Symbol buttons. This handles the edge case where the backend simply hasn't sent data yet (not an error per se).

  - **L2821–2826:** **Chart container div**. Comment: "The plain web element that Lightweight Charts draws the chart into." A `<div>` with `ref={chartContainerRef}`, styled to fill the area (`width: '100%', height: '100%', position: 'absolute', top: 0, left: 0'`). This is the Lightweight Charts mount point.

  - **L2828–2844:** **Candle Countdown Badge**. Comment explains it counts down to current candle close, shown only when live price line is on, candles exist, and chart is not Renko. The `<ChartCandleCountdownBadge>` receives many props: `active` (focused + not renko), `candle` (last sanitized candle or null), `chartContainerRef`, `chartRef`, `displayDecimals`, colors for up/down, `seriesRef`, `timeframe`, and `visible` (live price line enabled + candles available + not renko). Comment at L2831-2832 explains Renko exclusion: "A Renko brick closes at a price threshold, not a timeframe boundary, so no truthful time countdown exists below price."

  - **L2846:** Comment noting chart overlays handled natively or not needed.

  - **L2851–2852:** **Live TV Legend**. Comment: "Small legend with the latest price and daily change." `<LiveTvLegend>` component receives `symbol`, `styles`, `displayDecimals`, `candles`, and `active` props.

  - **L2854–2855:** Closing `</View>` for chart area container and closing `</View>` for the flex row container.

  - **L2857–2858:** Comment: "Bottom bar under the chart: quick time ranges on the left; date, clock and 'auto' on the right." `<View style={styles.tvBottomToolbar}>` opens the bottom toolbar.

  - **L2860–2886:** **Time Range Selector** (left side). Comment explains: "Browser drop-down list with quick time ranges (1 day ... 1 year). Picking one moves the view. The hidden first option shows the name of the current range." A native `<select>` element with value bound to `activeDateRange` (falls back to 'auto' if not in the standard set). Options: hidden "auto" option showing current range label, then "1 Day", "5 Days", "1 Month", "6 Months", "1 Year". Inline styles include system font stack, transparent background, gray color `#787B86`, and conditional dark/light option backgrounds.

  - **L2887–2918:** **Right side of bottom toolbar**. Contains: (1) A date range trigger (`div` with `onClick` opening `showCalendar`) showing `customDateValue` formatted as "Mon D" or "Date Range" placeholder with a chevron icon; (2) A `<CustomDatePicker>` component (L2901–2917) that formats picked dates as "YYYY-MM-DD" strings via manual year/month/day extraction and calls `handleCustomDateRange` with a cast-to-any synthetic event; (3) Colors for dark/light mode and accent.

  - **L2920–2921:** **Live Clock**. Comment: "A ticking clock with a fixed time zone label." `<LiveClock>` with suffix "(UTC+5:30)" — hardcoded to Indian Standard Time.

  - **L2923–2926:** **Auto button**. Comment: "go back to the automatic view (blue while it is active)." `Pressable` calling `handleRangePress('auto')`. Text gets `BLUE` color when `activeDateRange === 'auto'`.

  - **L2928–2929:** Closing tags for bottom toolbar and chart container.

  - **L2931–2977:** **Bottom Trading Area** (hidden in fullscreen, conditional on `!isChartExpanded`). Contains:
    - **Sentiment display** (L2936–2943): Labels showing sell/buy percentages, plus a proportional bar using `flex` based on `sentiment.sellPct` and `sentiment.buyPct`.
    - **Live Trade Buttons** (L2946): `<LiveTradeButtons>` with symbol, styles, displayDecimals, lotSize, seriesRef, createTradeReceipt, and active state.
    - **Lot Selector** (L2950–2975): Minus button (decrement via `incrementTradeVolume(tradeVolume, -1, tradeVolumeBounds)`), "Lot:" label, `<TextInput>` with `sanitizeTradeVolumeDraft` for input sanitization, `decimal-pad` keyboard, `commitLotDraft` on blur/submit, placeholder showing formatted volume, and plus button for increment.

  - **L2978:** Closing `</View>` for the card.

  - **L2980–2988:** **Timeframe Action Sheet**. Comment: "Timeframe list (a grid like in MT5). The current timeframe is marked." Uses `<ActionSheet>` with `presentation="mt5TimeframeGrid"`, `detent="auto"`, `instantOpen`, and mapped timeframe actions with selected state.

  - **L2990–3007:** **Symbol Picker Action Sheet**. Comment: "Symbol list with a search box." `searchable={true}`, `compactText`, `detent='adaptive'`, actions mapped from `availableSymbols` with subtitle from `resolveChartSymbolFullName`.

  - **L3009–3021:** **Templates Action Sheet**. Comment: "Templates and layouts menu. Its items only close the menu for now." Three actions: "Save Indicator Template", "Apply Default Template", "Multi-Chart Layout" — all currently just close the menu (placeholder implementations).

  - **L3023–3042:** **Chart Type Action Sheet**. Comment explains five chart types and that Area/Renko use the same persisted selection flow. `presentation="mt5Plain"`, `detent="auto"`. Actions: Candlestick, Hollow Candles, Renko, Line, Area — each calling `setChartVisualType()`.

  - **L3044–3071:** **More/Options Action Sheet**. Comment: "More menu ('Options')." Two actions with icons: "Chart Preferences" (opens settings via `runImmediateAction`, closes menu, hides chart config destination, shows chart settings host) and "Analytics" (navigates to `/chart/analytics` with symbol param).

  - **L3073–3078:** **Trading Signal Details Modal**. Comment: "Pop-up with trading signal details (closed until opened)." `<TradingSignalDetailsModal>` with `visible`, `onClose`, and `symbol` props.

  - **L3080–3090:** **Trade Receipt Stack**. Comment: "Small cards that show the progress and result of orders placed from the Sell / Buy buttons." `<ChartTradeReceiptStack>` with controller, isDark, colors (BLUE for buy, RED for sell), offsets, and pending label.

  - **L3091–3094:** Closing `</Screen>` tag and end of component/function.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Navigation to `/chart/analytics` with `{ symbol: chartSymbol }` params (L3068) — internal route, not a backend URL.
  - No direct REST endpoints, WebSocket events, or binary TCP opcodes in this slice. All data fetching is handled elsewhere and passed in via props/state.

- **Strengths:**
  - **L2622–2625:** Using `onPressIn` instead of `onPress` for toolbar buttons provides faster perceived interaction on touch devices.
  - **L2634, 2642, 2650, 2658, 2666:** Using `runImmediateAction` with descriptive action strings (`'chart.web.timeframePicker.open'`, etc.) provides excellent telemetry/analytics coverage for user interaction tracking.
  - **L2751:** `pointerEvents="none"` on the OHLC overlay prevents it from blocking chart interactions — thoughtful touch-through design.
  - **L2784–2819:** Three distinct overlay states (loading, error, no-data) with appropriate fallback messages provide clear user feedback for different failure modes.
  - **L2833–2843:** Renko exclusion from countdown badge is well-justified with inline documentation explaining the technical reason.
  - **L2962:** Input sanitization via `sanitizeTradeVolumeDraft` prevents invalid characters in the lot input field.
  - **L2879:** Hidden first option pattern for the `<select>` provides a clean way to show the current active range label without it being selectable.

- **Issues, Bugs & Risks:**
  - **L2747:** Hiding the TradingView attribution logo (`#tv-attr-logo { display: none !important; }`) may violate Lightweight Charts' licensing/attribution requirements and could be a legal risk.
  - **L2911:** `handleCustomDateRange({ target: { value: `${yyyy}-${mm}-${dd}` } } as any)` uses `as any` type casting to construct a synthetic event — this is fragile and bypasses type safety. If the handler's expected shape changes, this will silently break.
  - **L2921:** Hardcoded `"(UTC+5:30)"` timezone suffix assumes all users are in Indian Standard Time. This should be dynamic based on user locale or a configurable setting.
  - **L2835:** `sanitizedCandles[sanitizedCandles.length - 1]` assumes the array is non-empty when checking length > 0, but if the array could be mutated between the length check and the array access (race condition in concurrent React renders), this could produce undefined. The ternary guard is adequate in practice but the pattern is fragile.
  - **L3016–3020:** Template actions ("Save Indicator Template", "Apply Default Template", "Multi-Chart Layout") are placeholder implementations that only close the menu — this could confuse users who expect these actions to do something.
  - **L2962–2963:** The `lotInput` state is separate from `tradeVolume`, but there's no clear synchronization mechanism shown — if `tradeVolume` changes externally (e.g., after a trade fills), `lotInput` may become stale until the user blurs the field.
  - **L2864:** The time range `<select>` uses `'auto'` as fallback when `activeDateRange` is not in `['1d', '5d', '1m', '6m', '1y']` — this silently hides custom range values from the user, who might not know their current range is non-standard.

- **Recommended Changes & Improvements:**
  - **L2747:** Consider whether hiding the attribution logo is permissible under the Lightweight Charts license; if not, add a subtle attribution display or obtain explicit permission.
  - **L2911:** Create a proper event-like object type or refactor `handleCustomDateRange` to accept a simpler `{ value: string }` interface rather than requiring `as any` casts.
  - **L2921:** Make the timezone suffix configurable or derive it from the user's timezone setting rather than hardcoding UTC+5:30.
  - **L2952, 2972:** Consider disabling the minus/plus stepper buttons when at bounds (e.g., minus disabled when at minimum lot size) for better UX feedback.
  - **L3016–3020:** Either implement the template actions or add `disabled: true` / visual indication that these are unavailable features, to avoid user confusion.
  - **L2864:** Consider adding a visual indicator (e.g., different styling) when `activeDateRange` is a custom value not in the standard set, so users understand their current view differs from the presets.
  - **General:** The file at 3094 lines is extremely long. Consider extracting sub-components (drawing toolbar, bottom trading panel, action sheets) into separate files to improve maintainability and reduce cognitive load.


---
<!-- chunk:m18-c035 in=5735 out=5097 verified=true -->

## `src/features/chart/ChartSettingsHost.tsx` (Lines 1–170 of 170)

- **Purpose:** This component is the always-present, pre-mounted host layer that holds the Chart Preferences panel (a settings screen for chart indicators, overlays, and trade controls). It sits in the app's root layout permanently but conditionally renders its content only when the panel is "open." The controller `chartSettingsHostController.ts` manages the open/closed state externally, and this component bridges that external state into React rendering while also applying immediate native-level visibility changes for perceived instantaneity.

- **Why We Use It:** The retained-host pattern avoids router navigation entirely. Instead of `router.push` (which would mount/unmount the entire settings tree and incur layout cost), the layer stays in the view hierarchy at all times. Only the inner content (`ChartSettingsScreen`) is conditionally rendered. This yields near-zero latency on open (the native view is already there) and zero-cost close (just flip opacity/pointerEvents). The `memo` wrapper and `useCallback`/`useRef` patterns ensure the host itself never re-renders unnecessarily. Callers/consumers: chart screens invoke `showChartSettingsHost()` from the toolbar; the Android `BackHandler` and iOS swipe-back delegate to `closeHost`.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–13:** File header comment block. Describes the component's role: a persistent overlay layer for Chart Preferences, controlled by `chartSettingsHostController.ts`. Enumerates the two main pieces (the host component and styles) and the external state source.

  - **L15–16:** Comment describing the imports section. States these are React tools, the settings screen, and controllers.

  - **L17:** Imports `memo`, `useCallback`, `useEffect`, `useRef`, and `useSyncExternalStore` from React. `useSyncExternalStore` is critical—it subscribes to an external store (the controller) so React re-renders only when the open/closed state changes, avoiding unnecessary reconciliation.

  - **L18:** Imports `BackHandler`, `StyleSheet`, and `View` from React Native. `BackHandler` is for Android hardware back button interception. `StyleSheet` creates styles. `View` is the basic container.

  - **L19:** Imports `ChartSettingsScreen`—the actual settings UI rendered inside the panel when open.

  - **L20:** Imports `IosRetainedSlideLayer`—a native-backed iOS slide-back gesture wrapper that enables swipe-to-dismiss on iOS.

  - **L21:** Imports `registerInteractionLifecycleHandler`—a utility that lets the component react to app lifecycle events (e.g., foreground resume) to re-assert native property correctness.

  - **L22–25:** Destructured import from `chartSettingsHostController` module: `chartSettingsHostController` (the singleton controller), `hideChartSettingsHost` (helper to close the panel), and `hideChartSettingsHost` is also used in the `closeHost` callback.

  - **L26:** Imports `hideChartConfigDestination` from `chartConfigDestinationController`—a deeper nested config panel that must be closed before closing this host, to prevent visual flashing.

  - **L28–33:** JSDoc comment. Explains that `React.memo` prevents unnecessary redraws (no props), and describes the component as a "sidebar-style retained host" with a native layer that is retained while the settings tree exists only during visibility.

  - **L34:** `export const ChartSettingsHost = memo(function ChartSettingsHost() {` — The component is wrapped in `memo()` and exported. Since it accepts no props, `memo` effectively prevents any re-render unless the parent forces it (which it shouldn't in this architecture).

  - **L35–37:** `const layerRef = useRef<View | null>(null);` — A mutable ref holding the native View element. The comment explains refs persist across renders without triggering re-renders. This ref is used to imperatively call `setNativeProps` for instant visibility changes.

  - **L39–45:** `useSyncExternalStore` subscribes to `chartSettingsHostController`. Three arguments: `subscribe` registers a listener for state changes, `getSnapshot` returns current state, and the third argument (SSR fallback) is the same as `getSnapshot`—meaning no special server-side rendering handling is needed (or it mirrors client behavior). The snapshot provides `visible` which drives the conditional rendering.

  - **L47–58:** `writeVisibilityNow` callback. Uses `layerRef.current?.setNativeProps(...)` to immediately change native view properties without waiting for React reconciliation. Properties set:
    - `accessibilityElementsHidden` — hides from screen readers when invisible.
    - `importantForAccessibility` — set to `'no-hide-descendants'` when hidden.
    - `pointerEvents` — `'none'` when hidden (touch pass-through), `'auto'` when visible.
    - `style` — applies `layerVisible` or `layerHidden` style arrays.
    The `useCallback` with empty dependency `[]` ensures this function identity is stable across all renders.

  - **L60–66:** `useEffect` registering the visual applier with the controller. The effect calls `chartSettingsHostController.registerVisualApplier(writeVisibilityNow)` and returns that result (a cleanup function) which unregisters on unmount. Dependency `[writeVisibilityNow]` — stable due to `useCallback([])`, so this effect runs only once on mount.

  - **L68–74:** Second `useEffect` for app lifecycle re-assertion. On `'resume'` phase (foreground resume), it re-applies visibility from the controller's current state. This handles iOS Fabric's `nativeProps_DEPRECATED` issue where stale native properties could leave the retained host blocking touches after backgrounding.

  - **L76–81:** `closeHost` callback. Calls `hideChartConfigDestination()` first (to close nested config layers and prevent them flashing), then `hideChartSettingsHost()` to close this panel. Wrapped in `useCallback` with empty deps for stable identity.

  - **L83–97:** `useEffect` for Android hardware back button. Adds a `BackHandler` listener: if the panel is NOT visible, returns `false` (let app handle back normally). If visible, calls `closeHost()` and returns `true` (consuming the back press). Cleanup removes the subscription on unmount. Dependency `[closeHost]` is stable.

  - **L99–100:** `const active = snapshot.visible;` — Extracts visibility boolean from the external store snapshot. Used as the gate for conditional rendering of the inner panel content.

  - **L102–133:** JSX return.
    - **L105–109:** Outer `<View>` with `pointerEvents="box-none"`, absolute fill style, and `testID`. `box-none` means the view itself doesn't capture touches but children can.
    - **L112–119:** Inner `<View>` (the panel layer) with `ref={layerRef}`, `collapsable={false}` (ensures a real native view exists for `setNativeProps`), and conditional accessibility/pointer props based on `active`.
    - **L122–130:** Conditional rendering: when `active`, renders `IosRetainedSlideLayer` wrapping `ChartSettingsScreen`. The slide layer provides swipe-back on iOS. `ChartSettingsScreen` receives `hosted`, `hostedActive`, and `onHostedBack` props. When not active, `null` is rendered—no settings tree in memory.
    - **L131–133:** Closing tags for inner layer, outer view, and component.

  - **L136–169:** `StyleSheet.create({...})` block:
    - **L139–145:** `hostRoot` — absolute fill, `elevation: 35`, `zIndex: 35`. Positioned above chart chrome/tabs but below ChartConfigDestinationHost (elevation 40) and ActionSheet (elevation 9999).
    - **L148–154:** `layer` — absolute fill, `backgroundColor: 'transparent'`. Comment notes ChartSettingsScreen paints its own opaque background, so this layer stays neutral to avoid light-mode dark flashes.
    - **L157–161:** `layerHidden` — `elevation: 0`, `opacity: 0`, `zIndex: 0`. Invisible and pushed back.
    - **L164–168:** `layerVisible` — `elevation: 36`, `opacity: 1`, `zIndex: 36`. Fully visible and in front.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a client-side UI component with no network calls.

- **Strengths:**
  - **L34:** `memo()` wrapper eliminates redundant re-renders of a prop-less component.
  - **L37, L52–57:** `setNativeProps` for instant native visibility changes—critical perceived performance optimization.
  - **L51–58:** `useCallback` with empty deps ensures stable function identity for registration/unregistration patterns.
  - **L100, L122:** Conditional rendering of heavy settings tree only when visible—avoids idle SharedValues/GestureDetectors overhead.
  - **L114:** `collapsable={false}` correctly ensures `setNativeProps` can reach the native view directly.
  - **L78–79:** `hideChartConfigDestination()` called before `hideChartSettingsHost()` prevents nested panels from flashing over the chart during close.
  - **L83–97:** Android back button handling prevents accidental chart navigation when settings panel is open.

- **Issues, Bugs & Risks:**
  - **L64:** The `useEffect` on line 63 returns the result of `registerVisualApplier` which is a cleanup function. However, if `writeVisibilityNow` changes (which it shouldn't with `[]` deps), the old applier might not be properly cleaned up. This is a theoretical risk given the `useCallback` stability, but worth documenting.
  - **L56:** `style: visible ? styles.layerVisible : styles.layerHidden` — `setNativeProps` with style arrays can be fragile on some React Native versions; if the style resolution doesn't flatten correctly, the native props might not apply as expected.
  - **L70–74:** The lifecycle handler registers on mount but there's no explicit cleanup shown for the `registerInteractionLifecycleHandler` return value in case the component unmounts. The `useEffect` does return the result, so React handles cleanup—but the interaction lifecycle handler's own cleanup semantics depend on its implementation.
  - **L96:** `subscription.remove()` — assumes the subscription object has a `remove` method. This is standard for React Native's `BackHandler` but should be verified against the RN version used.

- **Recommended Changes & Improvements:**
  - Add a comment or assertion at L64 clarifying that `registerVisualApplier` returns a cleanup function and that React's `useEffect` contract handles calling it.
  - Consider adding `Platform.OS` guards or comments around the Android `BackHandler` usage for clarity in multi-platform contexts.
  - Add a `testID` on the `ChartSettingsScreen` component itself (L124–128) for E2E testing of the settings panel interaction flow.
  - Consider whether the `IosRetainedSlideLayer` should also be gated behind `Platform.OS === 'ios'` to avoid unnecessary overhead on Android if it's iOS-specific.

---

## `src/features/chart/chartSettingsHostController.ts` (Lines 1–190 of 190)

- **Purpose:** This file implements a lightweight external state controller for the Chart Preferences panel's open/closed lifecycle. It provides a singleton controller pattern using `useSyncExternalStore` semantics (subscribe/getSnapshot), with revision tracking for stale-request elimination, a visual applier registration mechanism for immediate native updates, and global-object persistence for React Native hot reload resilience. It serves as the "brain" behind the `ChartSettingsHost.tsx` component.

- **Why We Use It:** This controller exists to decouple the panel's visibility state from React's rendering cycle. By using an external store pattern (`useSyncExternalStore`), the state can be read/written imperatively from anywhere (toolbar taps, back buttons, programmatic close) without triggering unnecessary React re-renders in unrelated components. The revision system prevents race conditions where an old close request could accidentally close a newer panel instance. The global singleton pattern with version checking ensures hot reload doesn't create orphaned duplicate controllers during development.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–14:** File header comment. Describes the controller as a "tiny open/closed switch" for Chart Preferences. Explains the design rationale: the panel is pre-mounted, the controller just toggles visibility for instant open/close. Enumerates main pieces: types, factory function, global singleton, and helper functions. Notes consumers: `ChartSettingsHost.tsx` and chart screens.

  - **L16–21:** JSDoc block for the module. Describes the "sidebar-style retained host controller" pattern. Explains that tapping reveals a pre-mounted layer in the same JS turn (no router.push needed), and back only flips visibility for lag-free return to chart.

  - **L23–30:** `export type ChartSettingsHostSnapshot`. A readonly type with two fields: `revision: number` (incremented on every show/hide, used to reject stale requests) and `visible: boolean` (panel open state). The `Readonly<>` wrapper prevents mutation.

  - **L32–36:** `export type ChartSettingsHostVisualApplier`. A function type `(visible: boolean) => void` that the host view provides to directly manipulate native view properties without waiting for React reconciliation.

  - **L38–48:** `export type ChartSettingsHostController`. Readonly type defining the full controller interface:
    - `getSnapshot()` — returns current state.
    - `hide(revision?)` — closes panel, optionally checking revision to reject stale requests.
    - `isVisible()` — synchronous visibility check.
    - `registerVisualApplier(applier)` — registers a function for immediate native updates; returns an unregister function.
    - `show()` — opens panel; returns new revision number.
    - `subscribe(listener)` — adds a listener for state changes; returns unsubscribe function.
    All methods are readonly (cannot be replaced by callers).

  - **L50–54:** `const CLOSED: ChartSettingsHostSnapshot = Object.freeze({revision: 0, visible: false})`. The initial state object, frozen to prevent accidental mutation. Comment explains `Object.freeze` stops mutation.

  - **L56–58:** `const CHART_SETTINGS_HOST_CONTROLLER_VERSION = 1`. Version constant for detecting stale controllers on hot reload. Comment explains it should be raised when code changes so old controllers are replaced.

  - **L60–67:** JSDoc and factory function start. `createChartSettingsHostController()` creates the controller with: `listeners` (Set of callbacks), `visualApplier` (nullable function from the host view), and `snapshot` (initialized to `CLOSED`).

  - **L69–73:** `const publish = (next) => { snapshot = next; listeners.forEach((listener) => listener()); }`. Saves new state and notifies all listeners. The `forEach` iterates the Set of listeners.

  - **L75–78:** `return Object.freeze({...})` with `getSnapshot: () => snapshot`. Returns a frozen controller object. `getSnapshot` returns current snapshot for `useSyncExternalStore`.

  - **L80–101:** `hide` method. Complex logic:
    - **L83–85:** If `revision` is provided and doesn't match current revision, return `false` immediately (stale request rejection). This prevents closing a panel that was opened after the request was generated.
    - **L88–91:** If already closed, call `visualApplier?.(false)` (belt-and-suspenders native sync) and return `false`. Comment notes this handles the case where native view is out of step.
    - **L93–100:** If was visible: first call `visualApplier?.(false)` for immediate native hiding, then `publish` new frozen snapshot with incremented revision and `visible: false`. Returns `true`. Comment at L93 notes "UI-thread / native visibility first" ordering matches sidebar hosts pattern.

  - **L103–104:** `isVisible: () => snapshot.visible`. Simple synchronous check of current visibility state.

  - **L106–118:** `registerVisualApplier` method. Sets `visualApplier = applier`, immediately calls `applier(snapshot.visible)` to sync native state. Returns a cleanup function that nulls `visualApplier` only if it hasn't been replaced by a newer applier (L114: `if (visualApplier === applier)`). Comment explains the "called once right away" and "only if no newer view has replaced it" semantics.

  - **L120–132:** `show` method. Increments revision, calls `visualApplier?.(true)` for immediate native show, then `publish` new frozen snapshot with `visible: true`. Returns the new revision number for the caller to use in future close requests. Comment explains "shows native view first (fast, same frame)" then updates React state.

  - **L134–138:** `subscribe` method. Adds listener to the Set, returns unsubscribe function (`listeners.delete(listener)`).

  - **L140:** Closing brace of `createChartSettingsHostController` function.

  - **L142–146:** Type definition for the global object shape. Adds optional fields `__rtx5ChartSettingsHostController` and `__rtx5ChartSettingsHostControllerVersion` to `globalThis`. Uses `typeof globalThis &` intersection type for type-safe global access.

  - **L148–152:** Gets existing controller from global object. Comment explains hot reload scenario: reusing the old controller keeps panels connected to the same switch across file reloads.

  - **L154–164:** Singleton controller assignment. Uses ternary chain:
    - If `existing` exists AND version matches AND `show` is a function AND `registerVisualApplier` is a function → reuse existing.
    - Otherwise → create fresh.
    The structural checks (`typeof existing.show === 'function'`) guard against partial/corrupted global state from incompatible hot reloads.

  - **L166–168:** Saves the controller and version on the global object for future hot reload survival. Comment explains this is for the "next hot reload."

  - **L170–175:** `export function showChartSettingsHost()`. Simple wrapper calling `chartSettingsHostController.show()`. Returns revision number. JSDoc explains it returns the revision of this opening.

  - **L177–182:** `export function hideChartSettingsHost(revision?)`. Wrapper calling `chartSettingsHostController.hide(revision)`. JSDoc explains the optional revision parameter for closing specific openings.

  - **L184–189:** `export function isChartSettingsHostVisible()`. Wrapper calling `chartSettingsHostController.isVisible()`. Returns boolean visibility state.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side state management with no network calls.

- **Strengths:**
  - **L27–30:** Readonly types with frozen initial state (`Object.freeze`) prevent accidental mutation of shared state.
  - **L83–85:** Revision-based stale request rejection prevents race conditions in async close operations.
  - **L88–91:** Belt-and-suspenders `visualApplier?.(false)` even when already hidden ensures native view consistency.
  - **L58, L159–163:** Version-gated global singleton pattern handles hot reload gracefully without creating orphaned controllers.
  - **L114:** Guarded applier cleanup (`if (visualApplier === applier)`) prevents stale cleanup from corrupting a newer registration.
  - **L109–111:** Immediate applier invocation on registration ensures native state is synced from the moment the host view mounts.
  - **L75:** `Object.freeze` on the returned controller prevents callers from accidentally replacing methods.

- **Issues, Bugs & Risks:**
  - **L72:** `listeners.forEach((listener) => listener())` — if a listener throws an exception, subsequent listeners won't be called. No try-catch protection exists. In production, a buggy listener could silently break state notification for all subscribers.
  - **L114:** The identity check `visualApplier === applier` works correctly, but if the same function reference is registered twice (unlikely but possible), the second cleanup would null it. This is an edge case worth documenting.
  - **L151:** `globalThis as ChartSettingsHostControllerGlobal` — type assertion bypasses TypeScript safety. If `globalThis` doesn't have the expected shape at runtime (e.g., in a test environment without the global assignment), this could cause issues.
  - **L159–163:** The structural validation (`typeof existing.show === 'function'`) is good defensive programming, but the `&&` chain means if `existing` is truthy but `show` is not a function, the controller is recreated. This is correct behavior but could mask subtle hot-reload bugs where the global is partially set.
  - **L58:** The version constant `1` is manually maintained. If developers forget to increment it when changing the controller's shape, stale controllers from hot reload could persist with incompatible APIs.

- **Recommended Changes & Improvements:**
  - Add try-catch around `listeners.forEach` in `publish` to prevent one failing listener from breaking others, or at minimum document this risk.
  - Consider adding a `dispose` or `destroy` method to the controller for explicit cleanup in test environments, especially since the global singleton pattern makes lifecycle management harder.
  - Add a runtime assertion or dev-mode warning when the version mismatch occurs (L159–163) to help developers notice hot-reload incompatibilities early.
  - Document the expected lifecycle ordering: `registerVisualApplier` should be called before `show()`, and `show()` should be called before `hide()` with a revision parameter.
  - Consider making the helper functions (`showChartSettingsHost`, `hideChartSettingsHost`, `isChartSettingsHostVisible`) readonly or adding TypeScript strict null checks to prevent accidental misuse.


---
<!-- chunk:m18-c036 in=10758 out=4619 verified=true -->

## `src/features/chart/ChartSettingsScreen.tsx` (Lines 1–650 of 1113)
- **Purpose:** This file implements the "Chart Preferences" screen — a settings interface layered over or replacing the live chart. It exposes toggles and navigation links for chart visual elements (OHLC, grid, tick volumes, trade levels, etc.), chart-scale behaviors (auto-scale, vertical scroll lock), trading panel placement, and sub-pages for schema/colors, price source, order mode, and alerts. It is a core part of the RTX5 mobile app's chart customization UX, enabling users to tailor the chart rendering pipeline and trading interaction model.
- **Why We Use It:** This is the single entry point for users to control which visual layers the chart engine renders, how the price scale behaves, and where the quick-trading panel sits. The component is designed to work in two modes: *hosted* (rendered as an overlay layer over the live chart for instant dismiss) and *standalone* (rendered as a full navigation page). The `useUserPreferences` store is the single source of truth; the chart component reads from the same store reactively, ensuring settings changes propagate without tight coupling between the settings screen and the chart renderer.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–23:** File header comment block. Documents the full layout of the screen from top to bottom: top bar with back arrow, CHART CONFIGURATION section (schema, colors, price source, order mode), CHART SCALE section (scroll-to-last-bar, reset-vertical-scale, auto-scale, vertical movement), TRADING section (one-click panel at bottom), SHOW ON CHART section (ticker, OHLC, grid, trade levels, buy/sell trades), and ALERTS link. Notes that all values are persisted via `useUserPreferences` and that the main code blocks are imports, row lists, swipe helpers, the screen component, sub-components, and styles.

  - **L25–63:** Import declarations. Imports: `Ionicons` for vector icons; `router` from expo-router for navigation; `React` hooks (`useCallback`, `useMemo`); `PanResponder`, `ScrollView`, `StyleSheet`, `Text`, `View`, `Platform`, `Switch` from react-native; `useSafeAreaInsets` for notch-aware layouts; `Screen` wrapper; `FastPressable` for low-latency touch responses; `safeRouterBack` and `scheduleBackNavigationAfterVisualFrame` for deferred navigation; `useUserPreferences` and `ChartDisplaySettings` type for persisted chart toggles; `useTranslation` for i18n; `useUIState` and `PendingChartCommand` for one-time chart commands; `GDark`, `GLight`, `ThemeColors` for glass theme tokens; `useTheme` for current theme context; `useIsDarkTheme` for dark mode detection; `runImmediateAction` for latency-tagged action wrapping; `navigateMountedSidebarTab` for sidebar tab navigation; `showFastTabVisual` for instant tab switching; `showChartConfigDestination` and `ChartConfigDestination` type for opening sub-settings; `CHART_SHOW_ON_CHART_ITEMS` and `ChartShowOnChartKey` for trade visibility items; `FONT_SIZE` and `FONT_WEIGHT` for typography.

  - **L65–76:** Props type definition `ChartSettingsScreenProps`. An exported `Readonly` type with three optional fields: `hosted` (boolean, defaults to false) indicating whether the screen is rendered as an overlay layer over the live chart; `hostedActive` (boolean) indicating whether that overlay layer is currently visible; `onHostedBack` (callback) to dismiss the hosted layer. The inline comment at L65–70 explains each prop's purpose clearly for future maintainers.

  - **L79–84:** `SHOW_ON_CHART_ICONS` constant. Maps each `ChartShowOnChartKey` to a specific Ionicons glyph: `buyTrade` → `'trending-up-outline'`, `sellTrade` → `'trending-down-outline'`, `slTpLevels` → `'shield-checkmark-outline'`. Used by the `ToggleRow` sub-component to render the correct icon per trade visibility switch.

  - **L86–113:** `CHART_SETTINGS_DISPLAY_ITEMS` constant. An array of 13 display setting descriptors, each containing `key` (a `keyof ChartDisplaySettings`), `label` (human-readable name), `description` (helper text explaining what the toggle does), and `icon` (an Ionicons glyph). These map directly to user-visible toggle rows in the SHOW ON CHART section: showTicker, showOHLC, showQuickTradingButtons, showLivePriceLine, showAskPriceLine, showLastPriceLine, showGrid, periodSeparators, showTickVolumes, showRealVolumes, showObjectDescriptions, showTradeLevels, showTradeHistory.

  - **L115–125:** `CHART_DISPLAY_TO_SHOW_ON_CHART_KEY` mapping. A partial record that maps `showTradeLevels` (a display key) to `slTpLevels` (a show-on-chart key). This allows both toggle UIs (display toggle and trade visibility toggle) to stay synchronized — toggling either one updates the other. `CHART_TRADE_VISIBILITY_ITEMS` at L123–125 filters `CHART_SHOW_ON_CHART_ITEMS` to exclude `slTpLevels`, since it's already controlled by the display toggle, avoiding duplicate UI.

  - **L127–158:** Swipe-back gesture constants and helper functions. Four constants define swipe thresholds: `CLAIM_DISTANCE = 18` (minimum leftward movement to claim the gesture), `NAVIGATE_DISTANCE = 72` (distance sufficient to trigger navigation), `NAVIGATE_VELOCITY = 0.45` (velocity threshold for a flick), and `HORIZONTAL_SWIPE_RATIO = 1.35` (how much more horizontal than vertical the movement must be). `isChartSettingsLeftSwipeIntent` (L137–146) checks: dx is negative (leftward), horizontal distance ≥ claim threshold, and horizontal distance > vertical distance × ratio. `shouldNavigateFromChartSettingsSwipe` (L149–158) combines: the swipe intent must be valid, AND either the distance ≥ navigate distance OR the velocity is sufficiently negative (fast flick).

  - **L160–165:** `IOS_CHART_CONFIG_ROUTES` mapping. Maps each `ChartConfigDestination` to a route string: `'schema-colors'` → `'/chart/schema-colors'`, `'price-source'` → `'/chart/price-source'`, `'open-order-mode'` → `'/chart/open-order-mode'`, `'alerts'` → `'/chart/alerts'`. Used in the non-hosted iOS/Android path where native stack navigation is preferred over the sidebar controller.

  - **L167–174:** Component signature `ChartSettingsScreen`. Destructures props with defaults: `hosted = false`, `hostedActive = false`, `onHostedBack` (no default). The JSDoc at L167–169 describes it as "Screen where users can toggle various chart visual preferences."

  - **L176–186:** Theme and safe-area setup. `useTranslation()` provides `t()` for i18n. `themeActive` at L179 is computed as `!hosted || hostedActive` — when hosted but inactive, theme computation is skipped to avoid unnecessary re-renders. `useTheme({ active: themeActive })`, `useIsDarkTheme({ active: themeActive })`, `useSafeAreaInsets()`, and `useMemo(() => makeStyles(T, isDark), [T, isDark])` follow. The `themeActive` gating pattern ensures that when the settings overlay is hidden behind the chart, theme computation is frozen.

  - **L188–201:** Store bindings. Reads from `useUserPreferences` with granular selectors: `priceSource`, `openOrderMode`, `chartOneClickPanelAtBottom`, `chartVerticalScrollingLocked`, `chartAutoScaleEnabled`, `chartDisplay`, `chartShowOnChart` (state values), and `setChartOneClickPanelAtBottom`, `setChartVerticalScrollingLocked`, `setChartAutoScaleEnabled`, `setChartDisplaySetting`, `setChartShowOnChartItem` (setter functions). Each selector ensures only relevant state changes trigger re-renders. Also reads `queueChartCommand` from `useUIState` at L205 for one-time commands like "scroll to last bar."

  - **L208–230:** `handleReturnToChart` callback. JSDoc at L208–212 explains the dual-path behavior. Implementation at L213–230: if `hosted && onHostedBack`, call `onHostedBack()` immediately (no stack pop, no chart re-mount). If `Platform.OS === 'ios' || 'android'`, call `safeRouterBack(router, '/(tabs)/chart')` immediately for native OS transition. Otherwise, defer via `scheduleBackNavigationAfterVisualFrame` so the frame renders before the stack pop. The dependency array `[hosted, onHostedBack]` is correct.

  - **L232–266:** Config destination openers. `openConfigDestination` (L238–246) wraps the action in `runImmediateAction` for latency measurement, then either pushes a native route (iOS/Android non-hosted) or calls `showChartConfigDestination` (sidebar controller). Four handler callbacks follow: `handleOpenSchemaColors` (L249–251), `handleOpenPriceSource` (L254–256), `handleOpenOrderMode` (L259–261), `handleOpenPriceAlerts` (L264–266). Each is a thin wrapper around `openConfigDestination` with a descriptive label.

  - **L268–282:** `handleOpenChartTab` callback. Inside `runImmediateAction`, first calls `onHostedBack()` if hosted (to dismiss the overlay instantly), then calls `showFastTabVisual('chart')` for immediate tab switch, then tries `navigateMountedSidebarTab('/chart')` and falls back to `router.push('/(tabs)/chart')` if the tab is not mounted. This two-tier approach maximizes responsiveness for the common case while handling the edge case.

  - **L284–295:** `getChartDisplaySettingEnabled` callback. For linked display settings (where `CHART_DISPLAY_TO_SHOW_ON_CHART_KEY` has a mapping), reads from `chartShowOnChart` instead of `chartDisplay`. Otherwise reads `Boolean(chartDisplay[key])`. The `[chartDisplay, chartShowOnChart]` dependency array is correct.

  - **L300–310:** `handleToggleChartDisplaySetting` callback. Calls `setChartDisplaySetting(key, value)` and, if the key has a linked show-on-chart mapping, also calls `setChartShowOnChartItem(linkedKey, value)`. This two-write pattern ensures both the display preference and the show-on-chart trade visibility stay in sync. Dependencies `[setChartDisplaySetting, setChartShowOnChartItem]` are correct.

  - **L312–326:** `handleToggleChartVerticalMovement` callback. Inverts the `enabled` boolean to `locked` (because the store stores `chartVerticalScrollingLocked`, not `enabled`). If `enabled` is true AND `chartAutoScaleEnabled` is true, disables auto-scale to avoid a conflict where auto-scale silently blocks manual panning. Dependencies `[chartAutoScaleEnabled, setChartAutoScaleEnabled, setChartVerticalScrollingLocked]` are correct.

  - **L328–349:** `handleToggleShowOnChart` (L332–337) saves a buy/sell trade visibility toggle via `setChartShowOnChartItem`. `handleRunChartCommand` (L342–349) queues a `PendingChartCommand` via `queueChartCommand` and then calls `handleReturnToChart` to return to the chart where the command executes. Both have correct dependency arrays.

  - **L351–382:** Swipe-left PanResponder setup via `useMemo`. `onStartShouldSetPanResponder` returns false (plain taps pass through). `onMoveShouldSetPanResponder` and `onMoveShouldSetPanResponderCapture` both use `isChartSettingsLeftSwipeIntent` to claim the gesture only on clear leftward movement. `onPanResponderRelease` checks `shouldNavigateFromChartSettingsSwipe` (distance OR velocity) and calls `handleReturnToChart` if the swipe qualifies. `onPanResponderTerminationRequest` returns true to yield to other views. The `[handleReturnToChart]` dependency is correct.

  - **L384–588:** JSX return. The outer `<Screen>` contains a `<View>` with `{...chartReturnSwipePanResponder.panHandlers}` for swipe-back support. The header (L389–411) has a `FastPressable` back arrow with `activateOnPressIn`, `activateOnTouchStart`, `unstable_pressDelay={0}`, `hitSlop={16}`, and a centered title with `pointerEvents="none"`. The `ScrollView` (L415–585) contains: CHART CONFIGURATION section (NavRows for Schema & Colors, Chart tab, Price source, Open order mode with separators), CHART SCALE section (ActionPreferenceRows for scroll-to-last-bar and reset-vertical-scale, PreferenceToggleRows for Auto-scale and Vertical movement), TRADING section (PreferenceToggleRow for One Click panel at bottom), SHOW ON CHART section (mapped PreferenceToggleRows for display items and ToggleRows for trade visibility items), and a note row explaining settings apply to all trading accounts.

  - **L591–649:** `ToggleRow` component definition. Takes `item`, `enabled`, `isDark`, `onValueChange`, and `styles` as props. Computes colors: `accentColor` (blue for dark/light), `offTrackColor`, `onTrackColor`, `thumbColor`. On iOS (L620–648), renders a `FastPressable` left section (icon + label + description) paired with a native `Switch` that uses platform-specific props (`activeThumbColor`, `activeTrackColor`, `thumbTintColor`) cast via `as any`. The iOS branch exists to enable the native "Liquid Glass" toggle animation.

  - **L650:** Incomplete — the Android return path begins at L650 but is not included in this slice (file continues to line 1113).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `router.push('/(tabs)/chart')` — expo-router push to the Chart tab (L223, L228, L279).
  - `IOS_CHART_CONFIG_ROUTES` at L160–165: `'/chart/schema-colors'`, `'/chart/price-source'`, `'/chart/open-order-mode'`, `'/chart/alerts'` — sub-settings route paths pushed via native router.
  - `navigateMountedSidebarTab('/chart')` — sidebar tab navigation (L278).
  - No direct REST endpoints, HTTP methods, WebSocket events, or backend API calls in this slice. All navigation is client-side routing.

- **Strengths:**
  - **L179:** The `themeActive` gating pattern (`!hosted || hostedActive`) is an excellent performance optimization — it freezes theme computation when the settings overlay is hidden, preventing unnecessary re-renders and theme recalculations.
  - **L208–230:** The `handleReturnToChart` dual-path (hosted vs. standalone) correctly handles both the overlay dismissal case and the native stack navigation case, with platform-specific branching for iOS/Android native transitions.
  - **L284–310:** The linked display/show-on-chart synchronization pattern (L117–119, L287–293, L304–307) prevents UI inconsistency between the "Show trade levels" toggle and the "SL/TP levels" toggle — a common source of bugs in settings screens.
  - **L315–326:** The auto-scale conflict resolution in `handleToggleChartVerticalMovement` is a thoughtful UX detail — when the user enables manual vertical movement, auto-scale is automatically disabled to prevent the two modes from fighting each other.
  - **L127–158:** The swipe-back gesture helpers are well-separated, testable pure functions with clear thresholds and documented constants.
  - **L351–382:** The PanResponder setup correctly uses `onMoveShouldSetPanResponderCapture` to win over child ScrollView gestures, which is essential for swipe-back to work inside a scrollable list.

- **Issues, Bugs & Risks:**
  - **L241:** `router.push(IOS_CHART_CONFIG_ROUTES[destination] as any)` — the `as any` cast bypasses type checking. If a new `ChartConfigDestination` is added to the type but not to `IOS_CHART_CONFIG_ROUTES`, this will produce a runtime `undefined` route push with no compile-time error.
  - **L292:** `Boolean(chartDisplay[key])` — if `chartDisplay[key]` is `undefined` (e.g., a new display key added to the type but not yet persisted in user preferences), `Boolean(undefined)` returns `false`, which may silently show a toggle as off rather than indicating missing data.
  - **L306:** `setChartShowOnChartItem(linkedShowOnChartKey, value)` — this call happens unconditionally when a linked key exists, but the `linkedShowOnChartKey` type is `ChartShowOnChartKey`, not `keyof ChartDisplaySettings`. If the mapping grows incorrectly, this could call the setter with an invalid key.
  - **L318:** `setChartVerticalScrollingLocked(!enabled)` — the inversion logic is correct but fragile. If the store's semantics change (e.g., storing `enabled` instead of `locked`), this would silently break.
  - **L321–322:** `chartAutoScaleEnabled` is read from the outer scope but is not listed in the dependency array of `handleToggleChartVerticalMovement` at L325. Wait — actually it IS listed at L325: `[chartAutoScaleEnabled, setChartAutoScaleEnabled, setChartVerticalScrollingLocked]`. This is correct.
  - **L564–575:** The trade visibility items use `CHART_TRADE_VISIBILITY_ITEMS` which is computed at module load time from `CHART_SHOW_ON_CHART_ITEMS.filter(...)`. If `CHART_SHOW_ON_CHART_ITEMS` changes at runtime (e.g., dynamic items added), this filter would be stale. However, since both are constants defined in the same module, this is not a practical risk.
  - **L644:** `{...({ activeThumbColor: accentColor, activeTrackColor: onTrackColor, thumbTintColor: thumbColor } as any)}` — the `as any` cast is necessary because these iOS-specific `Switch` props are not in the React Native type definitions. This is a known workaround but should be documented with a comment explaining why the cast is needed.
  - **L406:** `{t('Chart Preferences')}` — the string `'Chart Preferences'` is used as a translation key. If the i18n system expects snake_case or specific key formats, this may fail to resolve.

- **Recommended Changes & Improvements:**
  - **L241:** Replace `as any` with a properly typed route map. Define a type-safe mapping: `type ChartConfigRoute = typeof IOS_CHART_CONFIG_ROUTES[ChartConfigDestination]` and use it to ensure exhaustiveness.
  - **L292:** Add defensive handling for missing keys: `const val = chartDisplay[key]; return val === undefined ? false : Boolean(val);` with a logging warning if `val` is undefined, to help diagnose persistence issues.
  - **L318:** Add a comment explicitly stating the inversion semantics: `// Store stores "locked=true means no manual movement", but the switch shows "enabled=true means movement allowed".`
  - **L644:** Add a comment explaining the `as any` cast: `// iOS Switch requires these platform-specific props not yet typed in React Native.`
  - **General:** Consider extracting the `IOS_CHART_CONFIG_ROUTES` mapping into the `chartConfigDestinationController` module to keep route definitions colocated with the controller that consumes them.
  - **General:** The file is 1113 lines total; at 650 lines shown, roughly 40% is cut off (likely the `ToggleRow` Android path, `ActionPreferenceRow`, `PreferenceToggleRow`, `NavRow` components, and styles). The remaining code should be audited separately to verify the style definitions match the referenced style names.


---
<!-- chunk:m18-c037 in=9132 out=3607 verified=true -->

## `src/features/chart/ChartSettingsScreen.tsx` (Lines 651–1113 of 1113)

- **Purpose:** This file segment contains the tail-end UI component definitions for the Chart Settings Screen, specifically three reusable toggle/action row components (`PreferenceToggleRow`, `ActionPreferenceRow`, `NavRow`) and the theme-aware style factory (`createChartSettingsStyles`) along with pre-computed dark/light style caches. These components render individual settings rows in a list format where users can toggle chart display preferences, execute chart actions, or navigate to sub-menu pages.

- **Why We Use It:** These components form the building blocks for the Chart Preferences UI. They abstract repetitive row layouts into reusable functions, enforce consistent spacing/typography across the settings screen, and provide theme-aware styling that supports both dark and light modes. The pre-computed style caching pattern (lines 1104–1105) avoids recreating identical styles on every render cycle, improving performance in React Native's rendering pipeline.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–652:** Comments explain that the entire row acts as a button and responds to finger lift (not touch-down) to prevent accidental toggle flips during scrolling.
  - **L653–658:** `FastPressable` wraps the row with custom styling that responds to the `pressed` state. The `latencyLabel` enables performance tracking for tap responsiveness measurement.
  - **L660–668:** Left-side layout with icon wrapper (`toggleIconWrap`) and text column containing translated label and description with 2-line truncation limits.
  - **L670–683:** Right-side `Switch` component with `pointerEvents="none"` to prevent double-fire events — only the parent `FastPressable` handles taps. Uses theme-aware colors for track and thumb based on enabled state.
  - **L686–690:** Comments introduce `PreferenceToggleRow` as a variant for scale/trading/display switches with external title/icon parameters.
  - **L691–711:** Function signature defining props: `title`, `description`, `iconName` (Ionicons key type), `enabled` state, `isDark` theme flag, `onValueChange` callback, `styles` object, and `latencyLabel` for performance measurement.
  - **L713–717:** Translation hook `useTranslation()` and theme-aware color constants: `accentColor` (blue), `offTrackColor`/`onTrackColor` (grey/blue variants), and `thumbColor` (accent when enabled, neutral otherwise).
  - **L719–721:** Platform-specific comment explains iOS native toggle animation support. Line 721 branches on `Platform.OS === 'ios'`.
  - **L722–748:** iOS-specific rendering: `FastPressable` for left-side content, native `Switch` with iOS-specific props (`activeThumbColor`, `activeTrackColor`, `thumbTintColor`) spread via `as any` cast for Liquid Glass animation compatibility.
  - **L751–783:** Android fallback rendering: same structure as lines 653–683 but uses `preferenceToggleRow` style and includes `pointerEvents="none"` on the Switch to delegate tap handling to the parent row.
  - **L786–789:** Comments introduce `ActionPreferenceRow` for command actions like "Scroll to last bar" rather than boolean toggles.
  - **L790–808:** Function signature with props: `title`, `description`, `iconName`, `onPress` handler, `styles`, `isDark`, and `latencyLabel`.
  - **L809–832:** Renders action row with translated content and a chevron-forward icon on the right (instead of a switch) indicating navigation/action behavior.
  - **L835–838:** Comments introduce `NavRow` for deeper settings page navigation.
  - **L839–851:** Function signature with props: `label`, `value`, `onPress`, and `styles`.
  - **L852–868:** Renders navigation row with label text, optional value display (when non-empty), and chevron-forward icon.
  - **L871–872:** `createChartSettingsStyles` factory function builds all styles for one theme.
  - **L873–889:** `screen`, `swipeHost`, `scroll`, and `content` styles defining background, flex layout, and bottom padding.
  - **L891–905:** `header`, `headerRow`, and `headerBackBtn` styles for the top navigation bar with border styling.
  - **L907–927:** `headerTitleWrap` and `headerTitle` styles centering the title with theme-aware color and font size.
  - **L929–946:** `sectionHeader` and `sectionTitle` styles for section labels (small icon + uppercase text).
  - **L948–961:** `card` style with rounded corners, border, shadow configuration for dark/light variants.
  - **L963–968:** `separator` style for dividing rows with hairline width and left margin offset.
  - **L970–981:** `row` and `rowPressed` styles for generic clickable rows with minimum height and pressed-state background.
  - **L983–992:** `toggleRow` style for buy/sell trade switch rows with padding and flex layout.
  - **L994–1003:** `preferenceToggleRow` style for other toggle rows, identical structure to `toggleRow`.
  - **L1005–1013:** `toggleLeft` style for left-side content with flex layout and `minWidth: 0` allowing text wrapping.
  - **L1015–1020:** `preferenceToggleText` style for title and description column layout.
  - **L1022–1030:** `toggleIconWrap` style creating a round icon background with theme-aware color.
  - **L1032–1045:** `toggleLabel` and `preferenceToggleTitle` styles for row titles with theme-aware colors.
  - **L1047–1053:** `toggleDescription` style for smaller grey help text below titles.
  - **L1055–1058:** `toggleSwitch` style scaling switches to 86% size for visual consistency.
  - **L1060–1080:** `rowLabel`, `navRight`, and `navValue` styles for navigation rows with tabular number alignment.
  - **L1082–1098:** `noteRow` and `preferencesNote` styles for bottom informational text.
  - **L1100–1105:** Pre-computed style constants `DARK_CHART_SETTINGS_STYLES` and `LIGHT_CHART_SETTINGS_STYLES` built once at module load time to avoid recreation during renders.
  - **L1107–1112:** `makeStyles` function returning cached styles for standard themes or building new styles for custom themes.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - Lines 1104–1105: Pre-computed style caching pattern eliminates redundant StyleSheet creation for dark/light themes, improving render performance.
  - Lines 674, 774: `pointerEvents="none"` on Switch components prevents iOS/Android double-fire events, ensuring single-source-of-truth toggle behavior.
  - Lines 719–748 vs 751–783: Platform-specific branching enables iOS-native Liquid Glass animations while maintaining Android compatibility.
  - Lines 967: Separator `marginLeft: 56` aligns with icon width for visual consistency with iOS HIG.
  - Lines 1007, 1012: `minWidth: 0` on flex containers allows text truncation instead of layout overflow.

- **Issues, Bugs & Risks:**
  - Lines 745: `as any` type cast on iOS-specific props bypasses TypeScript type safety, potentially masking prop incompatibilities or future breaking changes.
  - Lines 651–658, 753–758: `unstable_pressDelay={0}` relies on experimental API that may change between React Native versions.
  - Lines 676, 776: `onValueChange` passed to Switch but `pointerEvents="none"` makes this prop unreachable — dead code that could confuse maintainers.
  - Lines 958: `shadowOpacity` is iOS-only; Android requires `elevation` (line 960) but shadow behavior differs across Android versions.
  - Lines 1057: `transform` scaling may cause blurriness on some Android devices due to non-integer pixel alignment.

- **Recommended Changes & Improvements:**
  1. Replace `as any` at line 745 with platform-specific conditional spread using TypeScript's discriminated unions or a platform adapter pattern.
  2. Remove unreachable `onValueChange` from Switch components (lines 676, 776) since `pointerEvents="none"` prevents user interaction.
  3. Add platform-specific shadow handling documentation or use a shadow component library for consistent cross-platform appearance.
  4. Consider integer transform values (e.g., `scaleX: 0.875` instead of `0.86`) to avoid subpixel rendering issues.

---

## `src/features/chart/chartShowOnChart.ts` (Lines 1–139 of 139)

- **Purpose:** This file defines the "Show on Chart" feature configuration system — a data model and utility functions that manage which trading elements (buy trades, sell trades, SL/TP levels) are displayed on the price chart. It includes type definitions, default settings, legacy migration support, and normalization functions for backward compatibility.

- **Why We Use It:** This module serves as the single source of truth for chart overlay visibility preferences. It is consumed by `ChartSettingsScreen.tsx` (which renders the toggle UI), the user preferences store (which persists settings), and the chart renderer (which decides what to draw). The separation of concerns between data definition and UI rendering enables independent testing and evolution of each layer.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File header comment block explaining the module's purpose, listing main components (items list, type definitions, defaults, legacy format, normalization functions), and identifying consumers (ChartSettingsScreen, preferences store, chart renderer).
  - **L18–20:** Comment explaining the `CHART_SHOW_ON_CHART_ITEMS` array structure: `key` for storage, `label` for display text, `description` for help text. Notes that `as const` preserves literal types for TypeScript key inference.
  - **L21–25:** JSDoc comment describing `CHART_SHOW_ON_CHART_ITEMS` as the definitive list of visual trading elements controlled by chart settings.
  - **L26–47:** `CHART_SHOW_ON_CHART_ITEMS` array with three items: `buyTrade` (open buy positions), `sellTrade` (open sell positions), `slTpLevels` (stop loss/take profit lines). Each has a key, label, and description with `as const` for type preservation.
  - **L49–52:** `ChartShowOnChartKey` type extracted from the items array using indexed access type, ensuring type safety and automatic synchronization with the items list.
  - **L54–57:** `ChartShowOnChartSettings` type defined as `Record<ChartShowOnChartKey, boolean>` — a map where each key maps to a boolean visibility flag.
  - **L59–66:** `DEFAULT_CHART_SHOW_ON_CHART` constant defining default visibility state: all options enabled (`true`) for a new user.
  - **L68–82:** `LegacyChartShowOnChartState` type for backward compatibility with older app versions. Comment explains that old formats had richer fields (open positions, TP/SL, closed positions, signals, HMR, alerts, stop-out) but only `showTpSlStopLimit` maps to the current model. All fields are `Partial` since old saves may have any subset.
  - **L84–87:** JSDoc for `normalizeChartShowOnChartSettings` explaining it safely parses stored preferences and reverts corrupted/missing keys to defaults.
  - **L88–96:** Function signature accepting `value?: unknown`. Lines 93–96 perform runtime type checking: only plain objects pass validation; arrays, null, numbers, or broken data default to empty object `{}`.
  - **L98–107:** Return statement explicitly checks each key's type (`typeof record.buyTrade === 'boolean'`) before using the saved value, falling back to defaults otherwise. This defensive pattern prevents type coercion bugs from malformed storage data.
  - **L110–113:** JSDoc for `buildChartShowOnChartSettingsFromLegacy` explaining it migrates old preferences to the current format, mapping legacy keys to new standards.
  - **L114–126:** Migration function spreads defaults then conditionally overrides `slTpLevels` only if `showTpSlStopLimit` is a boolean. Other legacy keys (closed positions, signals, HMR, alerts, stop-out) are silently dropped as they have no current equivalent.
  - **L128–132:** JSDoc for `hasLegacyChartShowOnChartDefaults` explaining this is a deprecated compatibility stub that always returns `false`.
  - **L133–138:** Stub function implementation returning `false` unconditionally, with comment explaining the legacy reset path no longer applies under the new buy/sell model. The underscore-prefixed `_state` parameter indicates intentional unused status.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - Lines 26–47: `as const` assertion enables TypeScript's type narrowing and prevents accidental mutation of the items array.
  - Lines 52, 57: Indexed access types (`(typeof CHART_SHOW_ON_CHART_ITEMS)[number]['key']`) ensure type safety automatically stays synchronized with the items array.
  - Lines 93–96: Defensive runtime type checking prevents crashes from malformed stored data (arrays, null, primitives).
  - Lines 119–125: Spread-then-override pattern (`...DEFAULT_CHART_SHOW_ON_CHART`) ensures any new keys added to defaults are automatically included in migrations.
  - Lines 133–138: Backward compatibility stub allows existing callers to compile without changes while documenting the deprecation path.

- **Issues, Bugs & Risks:**
  - Lines 68–82: `LegacyChartShowOnChartState` type is overly permissive — fields like `showClosedPositions`, `showTradingSignals`, `showHmrPeriods` have no migration path and are silently dropped, potentially confusing users who had configured them.
  - Lines 120–124: Migration drops all legacy fields except `showTpSlStopLimit` without logging or user notification, which could be a silent data loss issue.
  - Lines 133–138: Deprecated stub returns `false` unconditionally but has no runtime detection or deprecation warning for callers that still invoke it.

- **Recommended Changes & Improvements:**
  1. Add a deprecation warning or telemetry event in `hasLegacyChartShowOnChartDefaults` to track remaining callers and schedule cleanup.
  2. Document the migration data loss explicitly in user-facing release notes or add a one-time migration banner warning users about removed options.
  3. Consider adding a `migrateFromLegacy()` wrapper that logs dropped keys for debugging migration issues.
  4. Add unit tests covering edge cases: `null` input, partial legacy objects, malformed types (numbers instead of booleans), and all legacy key combinations.


---
<!-- chunk:m18-c044 in=10757 out=2714 verified=true -->

## `src/features/chart/ChartTradingCalculatorScreen.tsx` (Lines 1–650 of 680)

- **Purpose:** This file implements a trade simulation calculator screen (`ChartTradingCalculatorScreen`) for a single trading instrument within the RTX5 mobile trading application. It allows users to preview trade parameters—such as required margin, free margin, spread, swap, pip value, and profit/loss—without actually placing a live trade. The screen fetches real-time market data and server-calculated financial metrics, rendering them in a responsive UI with stepper controls for lot size and price adjustments.

- **Why We Use It:** This component provides a critical "sandbox" feature for traders to understand margin requirements and potential P/L before committing capital. It abstracts complex financial calculations (margin, pip value) by delegating them to server-side endpoints (`/api/v2/calculate/margin` and `/api/v2/calculate/profit`) to ensure accuracy regarding account leverage and broker rules, rather than relying on client-side approximations. It also manages the "Launch Cover" state to provide immediate visual feedback when transitioning from the chart menu.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** Header comment block describing the file's purpose: a trade calculator accessed via the chart menu. It calculates margin, spread, swap, and P/L using server data for accuracy and local logic for spread/swap.
  - **L19:** Imports `FastPressable` aliased as `Pressable` for responsive touch handling.
  - **L21–26:** JSDoc comment describing the component's role in estimating profit/loss and margin.
  - **L28–50:** Imports dependencies: Icons (`Ionicons`), navigation (`expo-router`), React hooks, native components (`ScrollView`, `TextInput`), safe area context, and custom hooks for instrument metadata (`useInstrumentMeta`), market data (`useMarketData`), server calculations (`useMarginCalculation`, `useProfitCalculation`), account details, theme, and translation.
  - **L52–60:** Helper functions `fmtMoney` and `fmtPipValue`. `fmtMoney` formats currency with 2 decimals or returns an em-dash (`—`) for `undefined`/non-finite values. `fmtPipValue` uses 4 decimals for precision.
  - **L65:** Definition of the functional component `ChartTradingCalculatorScreen`.
  - **L67–70:** Extracts `launchRevision` and `symbol` from route parameters using `useLocalSearchParams`.
  - **L75–80:** Retrieves theme context (`T`), translation function `t`, dark mode boolean `isDark`, safe area `insets`, and memoized styles based on theme/dark mode.
  - **L84–87:** Parses `launchRevision` to a number, defaulting to `undefined` if invalid.
  - **L91–92:** Refs `launchBodyLaidOutRef` and `scheduledCoverageRevisionRef` to track layout state and prevent duplicate coverage scheduling.
  - **L97–111:** `scheduleLaunchCoverageIfReady` callback. Checks if the screen is focused, has a valid revision, is laid out, and hasn't already scheduled this revision. If valid, updates the ref and calls `scheduleChartActionLaunchCovered`.
  - **L114–117:** `handleLaunchBodyLayout` callback. Sets `launchBodyLaidOutRef` to true and triggers the coverage check.
  - **L121–123:** `useEffect` to trigger `scheduleLaunchCoverageIfReady` when dependencies change.
  - **L126:** Sets `currentSymbol` to the route symbol or defaults to `'XAU/USD'`.
  - **L130–132:** Fetches instrument metadata (`meta`) and live market quotes (`liveQuotes`) conditional on `isScreenFocused`.
  - **L136–140:** Calculates `liveBid`, `liveAsk`, and `liveMid`. Uses `liveBid`/`liveAsk` if available, otherwise falls back to available values or `undefined`.
  - **L145–148:** State declarations for trade `side` (buy/sell), `lotSize`, `openPrice`, and `closePrice`.
  - **L155–164:** `adjustLotSize` function. Adjusts lot size by `amount` using `stepCalculatorInput`, clamping between `minVolume` and `maxVolume`. Uses `meta?.stepVolume` or defaults to `0.01`.
  - **L169–171:** Resolves `accountLogin` and fetches account details (`account`) to get `leverage`.
  - **L174:** Parses `lotSize` string to number using `parsePositiveDecimalInput`.
  - **L178–179:** Calculates `marketOpen` and `marketClose` based on the selected `side`. Buy uses Ask for open, Bid for close. Sell uses Bid for open, Ask for close.
  - **L182–183:** Calculates `effectiveOpen` and `effectiveClose`. Uses parsed typed prices if non-empty, otherwise uses market prices.
  - **L186:** Resolves `priceStep` from metadata.
  - **L190–194:** `adjustPrice` function. Adjusts price fields by `direction` using `stepCalculatorInput`.
  - **L197:** Determines `pipMultiplier` (100 for JPY pairs, 10000 otherwise) based on symbol string.
  - **L200:** Sets `profitCurrency` from metadata or defaults to `'USD'`.
  - **L206–210:** `useMarginCalculation` hook. Fetches server-side margin data (`POST /api/v2/calculate/margin`) using `accountLogin`, `symbol`, `side`, and `volume`. Condition: `accountLogin` exists and `lots > 0`.
  - **L216–226:** `useProfitCalculation` hook. Fetches server-side profit data (`POST /api/v2/calculate/profit`) using `symbol`, `volume`, `side`, `open_price`, and `close_price`. Condition: `lots > 0` and both effective prices exist.
  - **L232:** Calculates `effectivePriceStep`. Uses resolved `priceStep` or fallback `1 / pipMultiplier`.
  - **L233–235:** Calculates `spread` in points. `(Ask - Bid) / effectivePriceStep`.
  - **L239–241:** Calculates `swapPerDay`. `lots * swapLong/Short`. Uses `NaN` if metadata is missing.
  - **L245–247:** Extracts final values: `margin` from `marginResult`, `pipValue` from `marginResult` (fallback to `profitResult`), and `profitLoss` from `profitResult`.
  - **L252–256:** Renders `Screen` component. `collapsable={false}` and `onLayout` handle launch coverage.
  - **L258–280:** Header section. Back button (`Pressable`) calls `safeRouterBack`. Title displays "Calculator · {symbol}".
  - **L283–285:** `ScrollView` configuration for the body content.
  - **L288–304:** Segmented control for Buy/Sell selection. Updates `side` state.
  - **L309–328:** Volume input section. Stepper buttons (`-`/`+`) call `adjustLotSize`. `TextInput` for manual entry.
  - **L331–336:** Leverage display. Shows `1:{leverage}` or em-dash.
  - **L340–369:** Open Price section. Stepper buttons call `adjustPrice`. `TextInput` shows placeholder with live market price.
  - **L373–401:** Close Price section. Similar structure to Open Price.
  - **L409–446:** Summary Table rendering. Maps over an array of results including "Required Margin", "Free Margin", "Max Lots", "Commission", "Swap / day" (conditional), "Spread", "Pip Value", and "P/L". Uses `fmtMoney` and `fmtPipValue`. P/L color logic applied.
  - **L452–457:** Footer warning text indicating this is a preview.
  - **L465–650:** `makeStyles` function defining the visual layout. Includes styles for header, segmented controls, input boxes, stepper buttons, and the summary table. Uses theme variables (`T.bg`, `T.text`, `T.trading.buy.primary`, etc.) and adapts to `isDark`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `POST /api/v2/calculate/margin`:
    - **Request:** `{ account_login: string, symbol: string, side: 'buy'|'sell', volume: number }`
    - **Response Contract (inferred):** `required_margin`, `free_margin`, `max_lots`, `pip_value`.
  - `POST /api/v2/calculate/profit`:
    - **Request:** `{ symbol: string, volume: number, side: 'buy'|'sell', open_price: number, close_price: number }`
    - **Response Contract (inferred):** `profit`, `pip_value`.

- **Strengths:**
  - **Server-Side Calculation (L206–226):** Delegates complex margin and profit logic to the backend, ensuring accuracy against real account leverage and broker specifications rather than using fragile client-side math.
  - **Dynamic Layout Handling (L97–123):** Robust mechanism to remove the "Launch Cover" only when the screen is fully laid out and focused, preventing visual glitches during transitions.
  - **Context-Aware Pricing (L136–140):** Correctly handles the Bid/Ask spread for Buy vs. Sell sides.
  - **Defensive Formatting (L55–60):** Helper functions gracefully handle `undefined` and non-finite numbers, preventing UI crashes or `NaN` displays.
  - **Accessibility (L350, L366):** Includes `accessibilityLabel` for stepper buttons.

- **Issues, Bugs & Risks:**
  - **Redundant Info Icons (L440):** An `Ionicons` information icon is rendered for *every* row in the summary table. This is likely unintended UI clutter, especially if icons are not clickable or do not serve a specific per-row purpose.
  - **Hardcoded Fallback Symbol (L126):** Defaults to `'XAU/USD'`. If the navigation route is missing parameters (e.g., deep link failure), the user sees Gold data instead of an error state, which might be confusing.
  - **Pip Multiplier Heuristic (L197):** Using `symbol.includes('JPY')` to determine pip size is a heuristic. While standard, it assumes symbol naming conventions strictly follow this pattern.
  - **Swap NaN Handling (L240):** Uses `NaN` as a fallback for missing swap data. While L417 checks `Number.isFinite`, using `null` might be semantically cleaner in JS/TS contexts than `NaN`.
  - **Incomplete File:** The audit covers lines 1–650. The remaining 30 lines (closing brace of `makeStyles` and module export) are not visible, but the structure implies standard closure.

- **Recommended Changes & Improvements:**
  - **Refine Summary Icons:** Remove the generic information icon from the table rows (L440) unless a specific tooltip/popover is implemented for each metric.
  - **Validation Feedback:** If `parsePositiveDecimalInput` fails (e.g., user types "abc"), the UI currently ignores it silently. Consider showing a validation error or border highlight on the input.
  - **Loading States:** While `isFetching` is used to show "…" in the summary table (L438), ensure the stepper buttons are disabled during fetches to prevent race conditions if the user taps while data is loading.


---
<!-- chunk:m18-c047 in=7207 out=3371 verified=true -->

## `src/features/chart/chartWindowState.ts` (Lines 1–521 of 521)

- **Purpose:** This file implements a pure-function state machine for managing split-chart "window panes" in the chart screen. It models the MT5-style multi-pane chart concept: the user can have up to two chart windows displayed simultaneously (side by side or stacked vertically), each showing a different symbol and timeframe. The file exports types, action definitions, and reducer functions that `useChartWindowsFeature.ts` consumes via `useReducer`.

- **Why We Use It:** Following MT5's split-chart paradigm, mobile users need to view multiple symbols simultaneously (e.g., EURUSD H1 and GBPUSD H4). The pure-function approach ensures predictable state transitions, avoids side effects, enables React's referential equality checks for render optimization, and makes the state logic independently testable. The `useReducer` pattern is used because state changes depend on complex conditional logic that would be unwieldy as simple `useState`.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–18:** File header comment block. Describes the entire file's purpose: rules for chart "windows" written as pure functions. Explains the MT5 inspiration, the concept of panes (each with symbol/timeframe), and the main pieces: limits/types, helper functions, per-action functions, and the reducer. Notes that returning the same state object when nothing changes helps React skip work. States the consumer: `useChartWindowsFeature.ts`.

  - **L20–22:** Defines `CHART_WINDOW_MAX_PANES = 2` (at most two chart windows) and `DEFAULT_CHART_WINDOW_LAYOUT = 'horizontal'` (side-by-side starting layout). The `as const` ensures TypeScript infers literal types rather than `number`/`string`.

  - **L24–25:** Defines `CHART_WINDOW_PANE_ID_PREFIX = 'chart-window-'` as a constant string prefix used to generate pane IDs like `"chart-window-1"`.

  - **L27–30:** Defines `ChartWindowLayout` type as `'horizontal' | 'vertical'` — the two ways windows can be arranged on screen. JSDoc explains pane IDs are plain text.

  - **L32:** Defines `ChartWindowPaneId` as a type alias for `string`. This is the identity of a chart pane/window.

  - **L34–40:** Defines `ChartWindowContext` as a `Readonly` type with `symbol: string` and `timeframe: string`. This represents what a window *shows* (e.g., EURUSD on H1).

  - **L42–47:** Defines `ChartWindowPane` as `Readonly<ChartWindowContext & { id: ChartWindowPaneId }>`. A pane is a context (symbol + timeframe) plus a unique identifier.

  - **L49–61:** Defines `ChartWindowState` as a `Readonly` type containing: `activePaneId` (the window drawn by main chart engine), `toolbarTargetPaneId` (nullable — `null` means toolbar acts on all panes), `layout`, `nextPaneSequence` (counter for generating new IDs), and `panes` (readonly array of `ChartWindowPane`). The JSDoc explains `activePaneId` drives the main chart engine and `nextPaneSequence` is used for new window IDs.

  - **L63–69:** Defines `CreateChartWindowStateInput` — the input needed to create the initial state: a `ChartWindowContext` plus an optional `paneId`.

  - **L71–83:** Defines `ChartWindowAction` as a discriminated union of all possible state-change actions: `new-window`, `select-pane`, `claim-toolbar-target`, `select-pane-from-tap`, `update-active-pane`, `update-toolbar-target`, `set-layout`, `remove-pane`, `move-pane`. Each action is a `Readonly` object with a `type` discriminant and relevant payload fields.

  - **L85–93:** `createPane` helper — freezes a new `ChartWindowPane` object from an `id` and `ChartWindowContext`. The `Object.freeze` ensures immutability. Extracts `symbol` and `timeframe` from the context.

  - **L95–122:** `createState` helper — central state factory. Takes `panes`, `activePaneId`, `toolbarTargetPaneId`, `layout`, `nextPaneSequence`. Key logic at L106–111: normalizes `toolbarTargetPaneId` — it only survives if there are >1 panes AND the target is non-null AND the target ID still exists in the pane list. Otherwise it becomes `null` (toolbar acts on all). L113–121: Returns `Object.freeze`'d state. L119–120: Reuses already-frozen pane arrays or freezes a copy to maintain immutability guarantees.

  - **L124–141:** `resolveNextPaneIdentity` — finds a unique pane ID by incrementing from `nextPaneSequence`, skipping IDs already in use (via `Set`). Returns the chosen `id` and the next sequence value (`sequence + 1`). L130: Builds set of existing IDs. L131: Ensures sequence is at least 1, whole number. L135–138: Loop increments until no collision.

  - **L143–161:** `createInitialChartWindowState` — creates the initial state with one pane. L151: Uses provided `paneId` or defaults to `"chart-window-1"`. L152: Creates initial pane. L154–160: Calls `createState` with one pane, that pane as active, `null` toolbar target, default horizontal layout, and sequence 2 (since ID 1 is taken).

  - **L163–170:** `getActiveChartWindowPane` — returns the active pane, falling back to `state.panes[0]` if the `activePaneId` isn't found. Uses `??` for fallback.

  - **L172–184:** `getChartWindowToolbarTargetPaneIds` — resolves which pane IDs a toolbar button should affect. If `toolbarTargetPaneId` is `null`, returns all pane IDs in screen order. Otherwise returns only the single target pane ID. Both return values are frozen.

  - **L186–191:** `canOpenNewChartWindow` — returns `true` if fewer than `CHART_WINDOW_MAX_PANES` panes exist.

  - **L193–220:** `openNewChartWindow` — adds a duplicate of the active pane. L198–199: Returns unchanged state if already at max. L202: Gets active pane. L204–206: Safety check if active pane is somehow undefined. L210: Resolves next unique ID. L211: Creates copy of active pane with new ID. L213–219: Builds new state with appended pane, new pane as active, `null` toolbar target (reset to broadcast mode), preserved layout, and updated sequence.

  - **L222–245:** `selectChartWindowPane` — makes a window the active one without changing toolbar target. L230–234: Returns same state if already active or pane doesn't exist. L238–244: Preserves all fields except `activePaneId`.

  - **L247–276:** `claimChartWindowToolbarTarget` — records pointer-down ownership without moving active pane. L260–265: Returns unchanged state if only one window, already the target, or pane doesn't exist. L268–275: Changes only `toolbarTargetPaneId`, keeping active pane the same.

  - **L278–306:** `selectChartWindowPaneFromTap` — after confirmed single tap, sets both active and toolbar target. L286–288: Returns unchanged if pane doesn't exist. L291–295: Returns unchanged if already both active AND target. L298–305: Sets both `activePaneId` and `toolbarTargetPaneId` to the tapped pane.

  - **L308–341:** `updateActiveChartWindowContext` — patches active pane's symbol/timeframe. L317–319: Finds active pane index, returns unchanged if not found. L323–328: Computes new symbol/timeframe via nullish coalescing (`??`), returns unchanged if nothing actually changed. L331–332: Copies pane array, replaces active pane with updated version. L334–340: Builds new state.

  - **L343–386:** `updateToolbarTargetChartWindowContext` — applies patch to toolbar target panes (broadcast or explicit). L356: Gets target IDs as a Set. L361–369: Maps panes, updating only those in the target set. L372: If explicit target exists, that becomes active; otherwise keep current active. L375–376: Returns unchanged if no effective changes. L379–385: Builds new state.

  - **L388–407:** `setChartWindowLayout` — changes layout between horizontal/vertical. L395–396: Returns unchanged if layout is the same. L399–406: Creates new state with changed layout.

  - **L409–442:** `removeChartWindowPane` — closes a window (default: active). L417–418: Returns unchanged if only one pane (can't close last). L422–424: Returns unchanged if pane doesn't exist. L429: Filters out the pane. L430–432: If removed pane was active, selects the pane at `min(removedIndex, panes.length-1)` — handles edge case where last pane was removed. L435–441: Builds new state.

  - **L444–481:** `moveChartWindowPane` — reorders a pane in the list. L452: Finds source index. L455–457: Returns unchanged if pane unknown or target index not finite. L460–463: Clamps target index to valid range using `Math.max/min/trunc`. L465–466: Returns unchanged if already in place. L470–472: Splices pane out and re-inserts at target. L474–480: Builds new state.

  - **L483–520:** `chartWindowReducer` — the main reducer dispatching to individual action functions via `switch`. L491: Discriminant on `action.type`. Cases map directly to exported functions. L516–518: `default` returns unchanged state for unknown actions.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side state logic with no network calls.

- **Strengths:**
  - **L86–93, L97–122:** Consistent use of `Object.freeze` on all returned objects and pane arrays, enforcing immutability and preventing accidental mutation bugs.
  - **L95–96:** Centralized `createState` ensures `toolbarTargetPaneId` normalization logic is in one place (L106–111), preventing stale target references after pane removal.
  - **L124–141:** `resolveNextPaneIdentity` uses a `Set` for O(1) collision detection and handles edge cases (non-integer sequences, reused IDs after removals).
  - **L197–199, L417–418:** Guard clauses prevent invalid states (opening beyond max, closing last pane).
  - **L326–328:** No-op optimization — returns same state reference when symbol/timeframe haven't actually changed, enabling React render skipping.
  - **L455–457:** Defensive validation of `toIndex` with `Number.isFinite` and `Math.trunc` prevents NaN/infinity/fractional index bugs.
  - **L516–518:** Exhaustive default case handles unknown actions gracefully, making the reducer future-proof.

- **Issues, Bugs & Risks:**
  - **L232:** `!state.panes.some(...)` uses `pane` as the parameter name but compares `pane.id === paneId` — this is correct but the shadowing of `pane` (the outer scope variable from L202) could be confusing. Minor readability concern, not a bug.
  - **L107–111:** The toolbar target normalization requires `panes.length > 1`, but after a `remove-pane` action, if the removed pane was the toolbar target, the target becomes `null` (broadcast mode). This is intentional per L104–105 comments, but consumers must understand that toolbar targeting is automatically reset on pane removal.
  - **L430–432:** The active pane fallback logic `panes[Math.min(removedIndex, panes.length - 1)]` is correct but assumes `panes` is non-empty after filtering. The guard at L417 ensures this, so it's safe.
  - **L140:** `resolveNextPaneSequence` returns `sequence + 1`, meaning after generating ID `"chart-window-5"`, the next sequence is 6. This is correct but could lead to ID reuse if a pane with ID 5 is removed and then 6 panes are opened — however, since max is 2 panes, this is not a practical concern.
  - **General:** The file assumes `state.panes` is always a valid, non-empty array. If `createInitialChartWindowState` is called with invalid input, downstream functions could fail. However, the initial creation at L147–161 always creates at least one pane, so this is safe by construction.

- **Recommended Changes & Improvements:**
  - **L30:** Consider using a more restrictive `ChartWindowLayout` type if only two layouts are ever needed, or add runtime validation if new layouts are planned.
  - **L74–83:** The action type union is well-structured, but consider adding JSDoc examples for each action type to help future developers understand usage patterns.
  - **L86–93:** Add input validation to `createPane` to ensure `id` and `context` are valid before freezing.
  - **L106–111:** Consider extracting the toolbar target normalization into a named helper function for clarity and testability.
  - **L455–457:** Add logging when `toIndex` is invalid to aid debugging if callers pass bad values.
  - **General:** Add unit test coverage for all edge cases (removing active pane, moving to same position, opening/closing sequences) to ensure the guard clauses work correctly.


---
<!-- chunk:m18-c048 in=2893 out=3137 verified=true -->

## `src/features/chart/chartWindowVisualPreferences.ts` (Lines 1–168 of 168)

- **Purpose:** This module manages per-window visual preferences for a split chart screen in the RTX5 trading terminal. When the chart view is split into two panes (e.g., two instruments side-by-side), each pane must maintain its own independent set of visual settings—chart type, color scheme, display options, volume pane visibility, drawing toolbar, scroll lock, auto-scale, lock-all, hide-all, show-on-chart overlays, and price source (bid/ask). The module provides: (1) the `ChartWindowVisualPreferences` type definition, (2) `cloneChartWindowVisualPreferences` to deep-freeze a settings object, (3) `buildChartWindowVisualPreferencesSignature` to produce a JSON string signature for cheap equality comparison, (4) `reconcileChartWindowVisualPreferences` to synchronize the settings map with the current set of window pane IDs (adding new panes with fallback settings, removing stale ones), and (5) `syncChartWindowVisualPreferences` to propagate visual preference changes to specific target panes or broadcast to all panes depending on whether a toolbar target is set. This is consumed by `useChartWindowVisualPreferences.ts` and `ChartWindowsLayout.tsx`.

- **Why We Use It:** In the RTX5 mobile trading terminal, users can split the chart area into two independent windows to compare two instruments simultaneously. Each window needs its own visual preferences (candle colors, chart type, visible overlays, etc.) so that changing colors in one pane does not inadvertently change the other. This module encapsulates the data structure and the reconciliation/synchronization logic needed to keep the per-pane settings map consistent as windows are opened, closed, or receive preference changes from the toolbar UI. The pattern avoids redundant re-renders by using a signature-based equality check and returns the same object reference when nothing changed.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header block comment. Explains the module's purpose: per-window look settings for the split chart screen. Lists the main exports in order: `ChartWindowVisualPreferences` (the settings one window keeps), `cloneChartWindowVisualPreferences` (frozen copy), `buildChartWindowVisualPreferencesSignature` (JSON text signature for cheap comparison), `reconcileChartWindowVisualPreferences` (adds/drops window settings to match pane list), and `syncChartWindowVisualPreferences` (copies settings to target windows). Notes that it is used by `useChartWindowVisualPreferences.ts` and `ChartWindowsLayout.tsx`.
  
  - **L17–23:** Type-only imports from `../../state/userPreferences/types`: `ChartColorScheme`, `ChartColorsConfig`, `ChartDisplaySettings`, `ChartVisualType`. These are the foundational types for chart colors, color themes, display settings, and visual types (candles, line, area, Renko, etc.) defined in the user preferences module. The `import type` syntax ensures no runtime import is emitted for type-only usage.
  
  - **L24:** Type import of `ChartShowOnChartSettings` from the sibling module `./chartShowOnChart`. This type represents additional items that can be shown on the chart (e.g., specific indicators or annotations).
  
  - **L26–31:** JSDoc comment for `ChartWindowVisualPreferences`. Describes all fields: chart visual type (candles, line, area, Renko...), colors, color scheme/theme, display options, which panels/toolbars show, scroll and zoom locks, lock or hide all drawings, extra show-on-chart items, and whether prices use bid (sell) or ask (buy) price.
  
  - **L32–46:** The `ChartWindowVisualPreferences` type definition. Uses `Readonly<{...}>` to make all properties immutable. Contains: `chartVisualType: ChartVisualType` (candles/line/area/Renko), `chartColors: ChartColorsConfig`, `chartColorScheme: ChartColorScheme`, `chartDisplay: ChartDisplaySettings`, `chartViewportShowVolumePane: boolean`, `chartViewportShowDrawingToolbar: boolean`, `chartOneClickPanelAtBottom: boolean`, `chartVerticalScrollingLocked: boolean`, `chartAutoScaleEnabled: boolean`, `chartLockAll: boolean`, `chartHideAll: boolean`, `chartShowOnChart: ChartShowOnChartSettings`, `priceSource: 'bid' | 'ask'`. The `Readonly<>` wrapper enforces immutability at the TypeScript level, preventing accidental mutation of the settings object.
  
  - **L48–53:** JSDoc + type definition for `ChartWindowVisualPreferencesByPane`. This is a `Readonly<Record<string, ChartWindowVisualPreferences>>`—a frozen record mapping pane IDs (strings) to their visual preferences. Used as the top-level state shape where each open chart pane is keyed by its unique ID.
  
  - **L55–66:** `cloneChartWindowVisualPreferences` function. Takes a `ChartWindowVisualPreferences` and returns a frozen deep copy. Uses `Object.freeze` on the outer object and each nested object (`chartColors`, `chartDisplay`, `chartShowOnChart`). The comment explains: nested objects are copied so a later change to the saved settings cannot change this window's copy. The spread operator (`...`) creates shallow copies of each nested object, and `Object.freeze` makes them immutable. This prevents accidental shared mutation between the source and the clone.
  
  - **L68–90:** `buildChartWindowVisualPreferencesSignature` function. Serializes all preferences into a single JSON string via `JSON.stringify([...])`. The comment at L75–76 explains: visual type is pane-local; including it forces the auxiliary renderer to repaint when that pane switches to Area or Renko. The function serializes all 13 fields in order into an array and stringifies it. This signature enables cheap equality comparison—two equal strings mean settings are identical, avoiding field-by-field comparison logic. The array-based serialization is deterministic since fields are always in the same order.
  
  - **L92–119:** `reconcileChartWindowVisualPreferences` function. Purpose (per comment L92–95): makes per-window settings match the current window list. New windows get a copy of fallback settings; closed windows' settings are dropped. Returns the same object when the list already matches. Takes `current` (existing by-pane map), `paneIds` (readonly array of active pane IDs), and `fallback` (default settings for new panes). L103: creates a `Set` of pane IDs for O(1) lookup. L104: gets current keys. L105: checks if any pane in `paneIds` has no entry in `current` (`missingPane`). L106: checks if any existing entry's pane ID is no longer in the active set (`stalePane`). L109: if no missing or stale panes, returns `current` unchanged (referential equality optimization to prevent re-renders). L112–116: builds a new map by iterating `paneIds`; existing panes keep their settings (`current[paneId]`), new panes get a frozen clone of `fallback`. L118: freezes and returns the new map.
  
  - **L121–127:** Comment block explaining `syncChartWindowVisualPreferences`. Describes: copies new settings into windows that the toolbar acts on—every window when no toolbar target, or only the target window. Windows that already have the same settings are left alone. JSDoc at L124–127 adds: a null toolbar target is the untouched/broadcast state; once a pane owns the toolbar, only that pane receives later visual preference changes.
  
  - **L128–167:** `syncChartWindowVisualPreferences` function. Signature: takes `current` (by-pane map), `paneIds` (active pane IDs), `toolbarTargetPaneId` (string or null), and `preferences` (new settings to propagate). L135: clones the incoming preferences into a frozen copy. L136: builds a signature of the new preferences. L139–141: determines target pane IDs—if `toolbarTargetPaneId` is null, targets all panes (broadcast mode); otherwise filters to only the matching pane ID. L144: if `targetIds` is empty (toolbar target pane no longer exists), returns `current` unchanged—a safety guard for stale toolbar references. L147: initializes `changed = false`. L148: shallow-copies `current` into `next`. L151–163: iterates target pane IDs; for each, gets `previous` settings, builds its signature, and compares to `nextSignature`. If equal, skips (early return inside forEach). If different, assigns `nextPreferences` to that pane and sets `changed = true`. L166: returns `Object.freeze(next)` if changed, otherwise returns `current` (referential equality to avoid unnecessary re-renders).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side utility module with no network calls, no WebSocket interactions, no REST endpoints, and no backend contract dependencies. It operates entirely on in-memory data structures.

- **Strengths:**
  - **L32–46:** Immutability enforced at the type level via `Readonly<>`, preventing accidental mutation of visual preferences by consumers.
  - **L59–66:** Deep freezing via `Object.freeze` on nested objects (`chartColors`, `chartDisplay`, `chartShowOnChart`) ensures that even shallow spread copies are truly immutable, preventing subtle shared-reference bugs.
  - **L72–90:** Signature-based equality comparison via `JSON.stringify` is a well-known pattern for cheap deep equality checks, avoiding the need for manual field-by-field comparison logic that is error-prone and harder to maintain.
  - **L109:** Returns `current` when nothing changes—this referential equality optimization prevents unnecessary React re-renders, which is critical for chart performance in a mobile trading app.
  - **L144:** Safety guard when `targetIds` is empty prevents crashes when the toolbar target pane has been closed but the toolbar state hasn't been updated yet.
  - **L166:** Final `changed` flag ensures referential stability—returns the same object reference when no updates occurred, preventing cascading re-renders.
  - **L103:** Uses `Set` for pane ID lookup, providing O(1) membership testing instead of O(n) array scanning, which is important when the number of panes grows.
  - **Clear documentation:** Every function has a JSDoc comment explaining its purpose, inputs, and behavior, making the module self-documenting.

- **Issues, Bugs & Risks:**
  - **L74–90:** `JSON.stringify` on an array containing nested objects relies on JavaScript's object property serialization order, which is technically insertion-order-dependent. If `chartColors` or `chartDisplay` objects have properties added in different orders across different instances, the signature strings could differ even when the logical content is the same. This is a subtle correctness risk, though in practice these types are likely constructed consistently from the same code paths.
  - **L105–106:** The `missingPane` and `stalePane` checks use `.some()` which iterates all items. For very large pane lists (unlikely in a split-screen scenario), this could be optimized, but practically this is not a concern since split-screen typically has 2–4 panes.
  - **L118:** `Object.freeze(next)` is applied to the returned map, but the nested `ChartWindowVisualPreferences` values within the map are only frozen if they came from `cloneChartWindowVisualPreferences`. If a value from `current[paneId]` was already frozen (which it should be, given the reconcile pattern), this is fine. However, there's no explicit guarantee that values in `current` were previously frozen—if a consumer passes an unfrozen object, the frozen map would contain unfrozen nested values.
  - **L161:** When assigning `next[paneId] = nextPreferences`, all target panes share the same frozen reference. This is intentional (they should all get identical settings), but if any downstream code attempts to mutate it, the `Object.freeze` will prevent it silently (in non-strict mode) or throw (in strict mode). This is actually a strength, not a bug, but worth noting for consumers.
  - **No defensive check for null/undefined `current` parameter** in either `reconcileChartWindowVisualPreferences` or `syncChartWindowVisualPreferences`. If called with `null` or `undefined`, the function would throw at runtime. TypeScript should catch this at compile time, but runtime safety depends on callers.
  - **L139–141:** The `filter` on `paneIds` to find `toolbarTargetPaneId` could theoretically match zero items if the target pane ID is invalid. The guard at L144 handles this correctly, but it means the function silently does nothing rather than signaling an error—this could mask bugs in the toolbar target logic upstream.

- **Recommended Changes & Improvements:**
  - Add runtime guards at the top of `reconcileChartWindowVisualPreferences` and `syncChartWindowVisualPreferences` to handle `null`/`undefined` inputs gracefully (e.g., `if (!current) return fallback;` or throw a descriptive error).
  - Consider using a deterministic serialization method for `buildChartWindowVisualPreferencesSignature` that sorts object keys (e.g., a custom `stableStringify`) to guarantee consistent signatures regardless of property insertion order in nested objects.
  - Add unit tests specifically for edge cases: empty `paneIds`, duplicate pane IDs, `toolbarTargetPaneId` that doesn't exist in `paneIds`, and preferences objects with identical signatures but different object references.
  - Consider adding a `version` or `revision` field to `ChartWindowVisualPreferences` to enable more efficient change detection without full signature computation, especially if the number of fields grows in future phases.
  - Document in the module header the expected lifecycle: `reconcile` is called when the pane layout changes (windows opened/closed), while `sync` is called when user preferences change via the toolbar UI. This would make the separation of concerns clearer to future maintainers.


---
<!-- chunk:m18-c050 in=0 out=0 verified=true -->

## `src/features/chart/components/AuxiliaryChartPane.tsx` (Lines 651–1006 of 1006)

- **Purpose:** This is the final segment (lines 651–1006) of the `AuxiliaryChartPane` component, a secondary/auxiliary chart pane used when the Chart screen is split into multiple panes. This segment covers: (1) the conditional rendering of the chart WebView vs. a hidden placeholder when the screen is unfocused, (2) the floating header overlay with ticker symbol and OHLC values, (3) a trade row with SELL/BUY buttons and lot adjustment controls, (4) the complete StyleSheet definitions for all visual elements.

- **Why We Use It:** The auxiliary chart pane gives traders a synchronized secondary view (e.g., a different timeframe or instrument) with full trading capability. The trade row and lot controls let users execute trades directly from the auxiliary pane. The conditional hidden surface saves memory/battery when the pane is not the focused chart. The density-driven layout ensures the pane adapts to narrow (compact) or short contexts gracefully.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–659:** Props passed to the chart WebView component: `autoScaleEnabled`, `verticalScrollingLocked`, `showVolumePane` (all booleans controlling chart behavior), `drawings` (drawings data array), `drawingsHidden` (from `chartHideAll`), `showObjectDescriptions` (conditionally true), `viewportCommand` (imperative viewport control), and `overlayPriceLines` (combined array of overlay price lines from multiple sources).

  - **L660:** Inline comment: "Tap callbacks: first touch, confirmed single tap, double tap." — clarifies the intent of the following three callback props.

  - **L661–663:** Three tap-related callbacks passed to the chart: `onTapIntent` (first touch detection), `onTap` (confirmed single tap → `singleTapAction`), `onDoubleTap` (double tap → `doubleTapAction`). These allow the chart to distinguish between accidental touches and intentional taps/double-taps for placing drawings or other interactions.

  - **L665–667:** Comment explains that the chart reports its newest candle via `onLatestCandleChange` so the header can display OHLC values. `handleLatestHeaderCandleChange` is the handler that updates the `latestHeaderCandle` state used by the `ChartSymbolHeaderOverlay`.

  - **L669–676:** Conditional rendering: when the screen


---
<!-- chunk:m18-c057 in=0 out=0 verified=true -->

## `src/features/chart/components/ChartTapRadialMenu.tsx` (Lines 651–1247 of 1247)

- **Purpose:** This file segment renders the `ChartTapRadialMenu` component — a visually rich, gesture-aware radial menu overlay that appears on a chart screen when the user taps. It provides timeframe buttons (M1, M5, M15, etc.) and tool-action icons (Indicators, Select Symbol, Chart Options, Drawing Tools, Tile Windows) arranged in a circular ring. It supports drag-to-reposition, backdrop dismissal, imperative show/hide via refs, and platform-specific rendering (iOS Liquid Glass radial dial vs. Android flat theme ring).

- **Why We Use It:** In a real-time trading terminal, chart interactions must feel instantaneous. A radial menu at the tap point reduces navigational friction vs. modal sheets. The imperative `showNow`/`hideNow` API lets the chart screen bypass React reconciliation latency. `React.memo` prevents unrelated live-price updates from disturbing the entrance animation. Platform branching (`isIOS`) ensures the native iOS Liquid Glass API is leveraged while Android retains a proven flat-pattern ring.

---

### Line-by-Line & Comment Walkthrough

- **L651–656:** *Sync-frame scheduling inside `resolveMenuPosition`.* If `syncFrameRef.current` is already `null`, a new `requestAnimationFrame` is scheduled that (a) sets the ref back to `null` inside the callback and (b) commits `menuPositionRef.current` into React state via `setMenuPosition`. This batches the position update into the next paint frame, preventing stale layout reads. If a frame is already pending (`syncFrameRef.current !== null


---
<!-- chunk:m18-c067 in=0 out=0 verified=true -->

## `src/features/chart/components/ChartTradeControls.tsx` (Lines 651–824 of 824)

- **Purpose:** This segment is the final portion of a custom slider component used in the chart trade controls area. It implements a lot-size slider widget built on React Native Reanimated shared values and Reanimated gesture handlers. The component converts finger touch positions into quantized lot-size values (snapped to defined steps and decimal precision), coordinates animated visual feedback (track fill + thumb position), and commits the final value to a parent callback while throttling intermediate updates to one-per-frame during drag. It also manages commit deduplication to avoid sending redundant values.

- **Why We Use It:** This slider is part of the RTX5 mobile trading terminal's volume/lot selection UI. Using shared values and worklets ensures that gesture-driven animations run on the UI thread at 60/120fps without JS-thread bridge contention, which is critical for responsive trading controls. The commit-deduplication logic (`flushPendingCommit`) prevents redundant state updates to the parent component, reducing re-renders during rapid slider interaction — a meaningful performance optimization in a trading context where UI responsiveness directly affects user decision-making speed.

- **Line-by-Line & Comment Walkthrough:**
  - **L651:** Resets `pendingCommitValueRef.current` to `null`, clearing any pending commit value after the current frame's flush is complete. This ensures no stale value persists across invocations.
  - **L652:** Blank separator line for readability.
  - **L653–656:** Guard clause: if `nextValue` is `null`, there is nothing to commit. The comment confirms this is a "nothing waiting" early-exit. Returns immediately to avoid unnecessary work.
  - **L658:** Computes an epsilon as `resolvedRef.current.stepVolume / 1000`. This provides a tolerance band proportional to the volume step size, used to determine whether a new value differs meaningfully from the last committed value.
  - **L660–663:** Comment explains this is a dedup check. If the absolute difference between `nextValue` and `lastCommittedValueRef.current` is within the epsilon threshold, the commit is skipped (early return). This prevents redundant callbacks for values that are effectively identical within floating-point precision.
  - **L665:** Updates `lastCommittedValueRef.current` to the new value being committed, storing it for future deduplication checks.
  - **L666:** Invokes `onChangeRef.current(nextValue)` to propagate the committed lot value to the parent component.
  - **L667:** Closes the `flushPendingCommit` callback definition with `[]` dependency array (empty deps means it's stable across renders, relying on refs).
  - **L669:** Comment describes the `scheduleCommit` function: it plans sending a lot value at most once per animation frame during dragging, or immediately when the drag ends.
  - **L670:** Defines `scheduleCommit` as a `React.useCallback` accepting `nextValue: number` and an optional `immediate = false` parameter.
  - **L671:** Stores the pending value in `pendingCommitValueRef.current` so the flush function can pick it up later.
  - **L673–682:** Comment explains: "Drag ended: cancel the waiting frame and send now." If `immediate` is true, cancels any existing animation frame (L675–677) using `cancelAnimationFrame`, nullifies the frame ref, then calls `flushPendingCommit()` synchronously and returns early. This ensures the final drag position is always committed immediately on finger lift.
  - **L684–687:** Comment explains: if a frame is already scheduled (`commitFrameRef.current !== null`), returns early because the existing frame will pick up the newest pending value. This is the per-frame deduplication.
  - **L689:** If no frame is scheduled, requests a new animation frame by calling `requestAnimationFrame(flushPendingCommit)`, storing the frame ID in `commitFrameRef.current`. This defers the commit to the next frame.
  - **L690:** Closes `scheduleCommit` with dependency `[flushPendingCommit]`.
  - **L692:** Comment: "When the slider goes away, cancel a planned send." This is cleanup on unmount.
  - **L693–697:** An anonymous `useEffect` returns a cleanup function that cancels any pending animation frame on unmount. This prevents memory leaks or stale callbacks firing after component removal. The cleanup checks `commitFrameRef.current !== null` before calling `cancelAnimationFrame`.
  - **L699:** Comment: "Remembers whether the user is dragging (called from the UI thread)." This sets the `sliderDraggingRef`.


---
<!-- chunk:m18-c070 in=0 out=0 verified=true -->

## `src/features/chart/components/ChartTradeFeature.tsx` (Lines 1301–1950 of 3216)

- **Purpose:** This slice renders the bottom portion of the chart trade sheet, including live bid/ask display, trigger/stop-limit price cards with +/- steppers and drag controls, stop-loss/take-profit sections, expiration picker, comment field with inline editing, market/pending order action buttons, and the pinned header with symbol selector and order type tabs. It serves as the primary user-facing trade parameter panel for MetaTrader-style order placement in the RTX5 mobile app.

- **Why We Use It:** This component is the core trade execution UI for pending and market orders. It bridges the backend order model (bid/ask, trigger prices, stop limits, expiration, comments) with user interaction (steppers, drag controls, inline comment editing). The separation of `LiveTradeButtons` for market orders vs. a simple `Pressable` for pending orders reflects the divergent placement workflows. The pinned header pattern ensures critical controls (symbol selector, order type tabs) remain accessible while scrolling through trade parameters.

---

### Line-by-Line & Comment Walkthrough

- **L1301–1306:** Renders a component (likely `ChartTradeStopLevelsSection` or similar) passing `styles`, `colors`, `sheet`, `handlers`, and `useMtPendingTradeSheetLayout` as props. This delegates stop-loss/take-profit rendering to a dedicated subcomponent. The `useMt


---
<!-- chunk:m18-c074 in=0 out=0 verified=true -->

## `src/features/chart/components/ChartTradeReceiptStack.tsx` (Lines 1–502 of 502)

- **Purpose:** This file implements a "receipt stack" UI component for the RTX5 Mobile trading terminal. It displays a vertically stacked list of recently sent trade receipt cards (e.g., "EURUSD Buy 0.10 done"). Each card shows trade details (symbol, buy/sell side, volume, status), transitions from a spinner while pending to a terminal status word, and auto-dismisses or supports tap-to-dismiss. It serves as a lightweight, non-blocking notification layer overlaid on chart screens.

- **Why We Use It:** This component decouples trade confirmation feedback from the main chart interaction, allowing users to see immediate feedback on trade submissions without navigating away. The `useSyncExternalStore` pattern integrates with an external controller (`chartTradeReceiptStackController`) that manages trade lifecycle events, making this component stateless from the screen's perspective. Multiple screens (chart, order ticket, symbol details) consume this same component with different controller instances.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–13:** File header comment block. Describes the component's purpose: a stack of receipt cards showing trade results ("done", "placed", "check", "failed"), how cards appear with spinners then transition to results, and references the companion controller file `chartTradeReceiptStackController.ts`.

  - **L15–16:** Imports React hooks: `useCallback`, `useLayoutEffect`, `useMemo`, `useRef`, `useState`, and `useSyncExternalStore`. The `useSyncExternalStore` is critical for subscribing to the external controller's state changes without relying on React context.

  -


---
<!-- chunk:m18-c075 in=4718 out=3124 verified=true -->

## `src/features/chart/components/chartTradeReceiptStackController.ts` (Lines 1–322 of 322)

- **Purpose:** This file implements the data layer for trade receipt cards — the small visual cards that appear after a user taps Buy or Sell in the mobile charting interface. It manages an immutable list of receipt cards, responds to trade lifecycle events (creation, status updates, cancellation), and automatically dismisses finished cards after configurable delays. It is a pure controller pattern with no UI code, intended to be consumed by chart screens, order ticket views, and market receipt hooks.

- **Why We Use It:** This controller decouples trade receipt display logic from the React component tree, enabling independent testing, predictable state management, and clean separation of concerns. The immutable snapshot pattern avoids stale-closure bugs common in React Native event handling, while the per-card timer system prevents memory leaks and phantom dismissals. Screens create one controller instance each, allowing scoped ownership and disposal aligned with navigation lifetimes.

---

### Line-by-Line & Comment Walkthrough:

- **L1–L13:** File header comment block. Describes the controller's role: holding trade receipt cards, responding to trade events (add/update/remove), and auto-dismissing finished cards after one second. Lists the main components: event types, pane filter, apply function, remove function, and factory function. Identifies consumers: trade buttons send events, ChartTradeReceiptStack.tsx draws cards, and screens create one controller each.

- **L15–L16:** Import statement for `TradeSide` type from domain layer. Comment explains it represents "buy" or "sell" direction.

- **L18–L29:** `ChartTradeQueueStatus` type union defining six trade lifecycle stages: `pending` (on its way), `confirmed` (market trade done), `placed` (pending order accepted), `failed`, `unconfirmed` (result unclear, user should check), and `cancelled` (never sent). Comment provides user-friendly explanations of each status.

- **L31–L54:** `ChartTradeQueueFeedback` type representing the full trade result payload. Comment explains it's the "structural counterpart" of chart trade feedback, kept local to decouple queue UI from modal implementation. Fields include: `visible`, `type` ('success'|'error'), optional `title`, `message`, `side`, `symbol`, `ticket`, `price`, `volume`, `executedAt`, `executionConfirmed`, and `protectionDraftId`. L52–L53 adds immutable `chartWindowPaneId` captured at submission time.

- **L56–L70:** `ChartTradeQueueEvent` type representing one trade event. Comment explains `queueId` is a unique number per tap so later updates find the same card. Fields: `queueId`, `status`, `side`, `symbol`, `volume`, optional `chartWindowPaneId` (immutable owner), and optional `feedback`.

- **L72–L76:** `ChartTradeReceiptSnapshot` type alias for readonly array of `ChartTradeQueueEvent`. Comment emphasizes the list is "never changed in place; each change makes a new list" — immutable pattern for React rendering.

- **L78–L88:** `selectChartTradeReceiptSnapshotForPane` function filters snapshot to only cards belonging to a specific chart window pane. Comment explains this is for "split chart view" to keep only cards of trades from one chart window. Uses `filter()` with `chartWindowPaneId` equality check.

- **L90–L93:** Constants for auto-dismiss timing. Comment explains finished cards stay "one second" and "failed order receipts stay slightly longer" (2 seconds) so traders see the red "order failed" marker before auto-dismiss. Values: `TERMINAL_DISMISS_MS = 1000`, `FAILED_DISMISS_MS = 2000`.

- **L95–L97:** `isTerminalStatus` helper function returns true for final stages that won't change anymore. Lists terminal statuses: `confirmed`, `placed`, `failed`, `unconfirmed`.

- **L99–L105:** Comment block explaining `reduceChartTradeReceiptStack` function. States it "returns the same list object when nothing really changed" to prevent unnecessary redraws, and "deliberately has no maximum length" because FlatList virtualizes large bursts.

- **L106–L158:** `reduceChartTradeReceiptStack` function implementation. Takes snapshot and event, returns new snapshot. L110–L111 finds existing card by `queueId`. L113–L117 handles cancellation: removes card if exists, returns same list if not found. L119–L122 adds new trade cards at end in click order. L124–L139 merges updates into existing cards, with L130–L135 comment emphasizing card "stays with the chart window where the user tapped" and "Queue ownership belongs to the initiating tap" to prevent pane migration. L137–L138 keeps old feedback when new event has none. L141–L151 checks if nothing visible changed (comparing status, side, symbol, volume, paneId, feedback) and returns same list to avoid redraws. L153–L157 copies list and replaces updated card at same index.

- **L160–L170:** `removeChartTradeReceipt` function removes one card by `queueId`. Comment states it "returns the same list when the card is not there". Uses `findIndex()` then `filter()` pattern.

- **L172–L183:** `ChartTradeReceiptStackController` type defining the store interface. Comment lists capabilities: subscribe to changes, read list, apply event, remove one card, remove all cards, and shut down. Methods: `subscribe(listener)`, `getSnapshot()`, `applyEvent(event)`, `dismiss(queueId)`, `clear()`, `dispose()`.

- **L185–L192:** `ChartTradeReceiptStackControllerOptions` type for optional timings: `terminalDismissMs`, `failedDismissMs`, and `pendingDismissMs`. Comment explains these control how long finished cards stay and optional pending card lifetime.

- **L194–L223:** `createChartTradeReceiptStackController` factory function. Comment explains it "keeps the list, the listeners, and one removal timer per card". L200–L215 sets dismiss timing with validation: uses explicit values if finite numbers, otherwise falls back to defaults (`TERMINAL_DISMISS_MS`, `FAILED_DISMISS_MS`), and `pendingDismissMs` defaults to `null` meaning pending cards stay until trade finishes. L217–L222 initializes internal state: `listeners` Set, `dismissTimers` Map, `snapshot` array, and `disposed` flag.

- **L224–L227:** `emit` function notifies all listeners when list changes. Comment states it "tells every listener that the list changed". Uses `forEach()` to call all listeners.

- **L229–L235:** `clearDismissTimer` helper stops removal timer for one card. Comment explains it "stops the removal timer of one card, if it has one". Gets timer from map, returns early if none, calls `clearTimeout()`, and deletes from map.

- **L237–L245:** `dismiss` function removes one card immediately. Comment explains it removes "after a tap or when its timer ends". Clears timer first, returns if disposed, calls `removeChartTradeReceipt()`, returns early if snapshot unchanged, updates snapshot, and emits.

- **L247–L256:** `scheduleDismiss` function starts or restarts removal timer. Comment explains it "starts (or restart) the timer that removes one card later". Clears existing timer, creates new `setTimeout()` that deletes timer from map then calls `dismiss()`, stores timer in map. Default delay is `terminalDismissMs`.

- **L258–L264:** `subscribe` method adds listener and returns unsubscribe function. Comment states it "does nothing after shut down". Returns no-op function if disposed, otherwise adds to listeners set and returns removal function.

- **L266–L269:** `getSnapshot` method returns current list. Comment simply says "return the current list".

- **L271–L299:** `applyEvent` method handles one trade event. Comment explains it "updates the list and tells listeners only when it really changed". L275–L278 clears old timer for pending cards when `pendingDismissMs` is null (pending cards must not vanish). L280–L285 reduces snapshot and emits only if changed. L287–L298 sets timers: no timer for cancelled (already removed), pending timer if set, or terminal/failed timer using appropriate delay (`failedDismissMs` for failed, `terminalDismissMs` otherwise).

- **L300:** `dismiss` property exposes the dismiss function.

- **L302–L309:** `clear` method removes all cards and stops all timers. Comment gives example: "when the account changes". Clears all timers, clears timer map, returns early if disposed or empty, sets empty snapshot, and emits.

- **L311–L319:** `dispose` method permanently shuts down the store. Comment states it "stops timers, forgets listeners and cards". Returns early if already disposed, sets disposed flag, clears all timers, clears timer map, clears listeners set, and sets empty snapshot.

- **L320–L322:** Closing brace of factory function and file end.

---

### Backend URLs, Endpoints, Protocols & Response Contracts:
**None in this slice.** This is a pure client-side controller with no network calls, WebSocket connections, or backend protocol interactions. It consumes trade events from the application layer and manages display state only.

---

### Strengths:

1. **Immutable snapshot pattern (L76, L106–L158):** Prevents stale closure bugs and enables predictable React rendering by creating new arrays instead of mutating existing ones.

2. **Comprehensive event lifecycle coverage (L106–L158):** Handles all trade state transitions (new, update, cancel) with clear logic for each case.

3. **Per-card timer management (L219–L256):** Uses Map to track individual card timers, enabling precise control over auto-dismissal and preventing memory leaks.

4. **Defensive disposal pattern (L311–L319):** Sets disposed flag, clears all resources (timers, listeners), and prevents further operations after shutdown.

5. **Change detection optimization (L141–L151):** Compares all relevant fields before emitting to avoid unnecessary redraws when nothing visible changed.

6. **Pane ownership stability (L130–L135):** Explicit comment and logic prevent receipt migration between chart panes, maintaining visual consistency.

7. **Configurable timing (L188–L215):** Options allow callers to customize dismiss delays for different use cases while providing sensible defaults.

8. **Clear separation of concerns (L1–L13):** Well-documented file structure with explicit purpose and consumer identification.

---

### Issues, Bugs & Risks:

1. **Potential memory leak with disposed listeners (L261):** The `subscribe` method returns `() => listeners.delete(listener)` even when disposed, but the disposed check at L261 only prevents adding new listeners, not removing existing ones. If a listener is added before disposal and then unsubscribed after disposal, the delete operation will work on an already-cleared set (L317), which is harmless but wasteful.

2. **No protection against rapid successive events (L272–L299):** The `applyEvent` method doesn't debounce or batch rapid events, which could cause performance issues if many trades arrive simultaneously. However, the comment at L104 states "FlatList virtualizes large bursts" so this is mitigated by the rendering layer.

3. **Timer race condition potential (L248–L256):** If `scheduleDismiss` is called multiple times rapidly for the same queueId, the `clearDismissTimer()` at L249 prevents double-timers, but there's a theoretical window where a timer could fire between the clear and set operations. In practice, JavaScript's single-threaded event loop makes this unlikely.

4. **Feedback field comparison uses reference equality (L148):** The comparison `current.feedback === updated.feedback` uses object reference equality, which may not detect deep changes in feedback objects. However, the immutable pattern suggests feedback objects are replaced entirely rather than mutated, so this is likely intentional.

5. **No maximum snapshot length enforcement (L104):** Comment explicitly states "deliberately no maximum length" relying on FlatList virtualization, but this could be problematic if the controller is used outside FlatList contexts or if memory constraints are tight.

---

### Recommended Changes & Improvements:

1. **Add snapshot length monitoring (L104):** Consider adding optional maximum length configuration or warning when snapshot exceeds a threshold (e.g., 100 cards) to catch unexpected usage patterns.

2. **Clarify feedback comparison semantics (L148):** Add comment explaining that feedback objects are expected to be immutable and replaced wholesale, not mutated, to prevent confusion about reference equality behavior.

3. **Add event batching option (L272–L299):** Consider optional debounce/batch configuration for high-frequency event scenarios, though current design may be intentional for real-time responsiveness.

4. **Enhance disposal safety (L261):** Consider clearing the listeners set explicitly in dispose() before setting disposed flag, though the current implementation is functionally correct.

5. **Add debug logging option (optional):** Consider optional debug logging for event processing and timer scheduling to aid troubleshooting in development environments.

6. **Document timer behavior more explicitly (L248–L256):** Add comment explaining the exact sequence of operations when restarting a timer to prevent confusion about race conditions.

7. **Consider snapshot versioning (L76):** For complex use cases, consider adding version numbers or timestamps to snapshots to enable more sophisticated change detection and debugging.


---
<!-- chunk:m18-c079 in=0 out=0 verified=true -->

## `src/features/chart/components/IosLiquidGlassRadialMenu.tsx` (Lines 1–650 of 1316)

- **Purpose:** This file implements a strictly iOS-only interactive frosted glass hollow radial ring menu component (`IosLiquidGlassRadialMenu`). It provides a circular radial menu with 15 slots (9 timeframes + 6 chart tools), a 120Hz animated glass "droplet" that glides along the ring track, optical proximity magnification of nearby items, haptic feedback, and dual-layer active/inactive highlighting. It is designed to match the visual language of the existing `IosLiquidGlassTabBar.tsx` component and serves as a radial alternative to linear navigation within the trading terminal's chart submodule.

- **Why We Use It:** This component provides an iOS-native-feeling radial selection interface for trading timeframes and chart tools, mimicking iOS system-level circular controls. The pattern abstracts polar coordinate math into reusable slot types (timeframe vs. action), uses Reanimated shared values for 120Hz UI-thread animations (avoiding JS-thread jank), and conditionally loads `RNCMaskedView` for smooth frosted-glass masking only when the native module is available. This ensures graceful degradation and OTA safety on devices where the optional native dependency may not be present.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–20:** File header comment block. Describes the component as a "Strictly iOS-only interactive frosted glass hollow radial ring menu." Documents the layered z-stack architecture: z0 = masked hollow ring via `RNCMaskedView` with SVG fallback, z1 = 120Hz radial liquid glass capsule/droplet, z2 = 15 radial slots with proximity magnification and haptics. Also documents dismiss UX behavior (outside tap or hollow center tap dismisses, timeframe switching keeps menu open).
  - **L22–23:** Imports `BlurView` from `expo-blur` and `LinearGradient` from `expo-linear-gradient` for the frosted glass material effect.
  - **L24:** Imports React core utilities: `memo`, `useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`, and `type ComponentType`.
  - **L25–35:** Imports React Native primitives: `AccessibilityInfo` (for motion/transparency preferences), `PanResponder` (for touch gesture handling), `Platform`, `StyleSheet`, `Text`, `UIManager` (for native module probing), `View`, and gesture type definitions.
  - **L36–45:** Imports Reanimated animation primitives: `cancelAnimation`, `interpolate`, `useAnimatedStyle`, `useSharedValue`, `withSequence`, `withSpring`, `withTiming`, and `type SharedValue`. These enable UI-thread 120Hz animations.
  - **L46–51:** Imports SVG primitives: `Circle`, `Defs`, `LinearGradient as SvgLinearGradient`, `Stop` from `react-native-svg`. Used for the hollow ring mask path as a fallback.
  - **L52:** Imports `createIphoneMenubarHapticsController` for iOS Taptic Engine feedback consistent with the menubar component.
  - **L53:** Imports `GDark`, `GLight` glass theme palettes for dark/light mode colors.
  - **L54:** Imports `FONT_SIZE`, `FONT_WEIGHT` typography constants for slot text styling.
  - **L55:** Imports `registerInteractionLifecycleHandler` for centralized interaction lifecycle management.
  - **L56–72:** Imports numerous radial glass model utilities from `./iosRadialGlassModel`: constants (`IOS_RADIAL_ENTRANCE_TRANSFORM_SETTLE_MS`, `IOS_RADIAL_LENS_HEIGHT`, `IOS_RADIAL_LENS_WIDTH`, `IOS_RADIAL_RESTING_PILL_HEIGHT`, `IOS_RADIAL_RESTING_PILL_WIDTH`) and functions (`buildIosRadialGlassPalette`, `computePolarFromCenter`, `computeRadialLiquidJellyScale`, `isIosRadialOpeningDoubleTap`, `normalizeAngle360`, `resolveIosRadialGlassMode`, `resolveNearestRadialSlotIndex`, `resolveRadialTouchZone`, `shortestAngleDelta`, `unwrapRadialAngle`). These provide the mathematical and configuration foundation for the radial layout.
  - **L74–100:** `loadOptionalIosMaskedView` function safely probes for `@react-native-masked-view/masked-view` availability. Returns `null` for non-iOS platforms. Uses `UIManager.getViewManagerConfig('RNCMaskedView')` to check if the native module is linked. Wraps `require()` in try/catch to gracefully handle missing module scenarios (OTA safety). Caches result in module-level `cachedIosMaskedView` variable.
  - **L102–122:** Defines timing constants and spring physics configurations: `HOLD_LENS_DELAY_MS = 85` (delay before lens appears), `SCRUB_START_DISTANCE_PX = 3` (minimum distance to start scrubbing), `PILL_SETTLE_SPRING` (damping:22, stiffness:320, mass:0.68 for resting position), `DRAG_FOLLOW_SPRING` (damping:24, stiffness:520, mass:0.42 for drag following), `LENS_INFLATE_SPRING` (damping:19, stiffness:310, mass:0.60 for lens inflation effect).
  - **L124–125:** Calculates resting pill scale ratios: `RESTING_SCALE_X = IOS_RADIAL_RESTING_PILL_WIDTH / IOS_RADIAL_LENS_WIDTH` and `RESTING_SCALE_Y = IOS_RADIAL_RESTING_PILL_HEIGHT / IOS_RADIAL_LENS_HEIGHT`.
  - **L127–131:** Defines `IosRadialTimeframeSlotInput` type: readonly object with `key`, `angle`, and `width` properties representing a timeframe slot in the radial menu.
  - **L133–140:** Defines `IosRadialActionSlotInput` type: readonly object with `key`, `angle`, optional `boxSize`, `accessibilityLabel`, `render` function (takes color string, returns ReactNode), and `onPress` callback for chart tool action slots.
  - **L142–147:** Defines `IosRadialOpenSession` type: tracks menu open state with `openId`, `openedAtMs`, `anchorOffsetX`, `anchorOffsetY` for session management.
  - **L149–165:** Defines `IosLiquidGlassRadialMenuProps` type: readonly component props interface containing `size`, `ringWidth`, `visible`, `anchorKey`, optional `openSessionRef`, `splitPaneScale`, `activeTimeframe`, `mutedColor`, `isDark`, `timeframeItems`, `actionItems`, `timeframeMenuLabel`, and callbacks `onSelectTimeframe`, `onSelectAction`, `onOutsideTap`.
  - **L167–185:** Defines `UnifiedRadialSlot` discriminated union type. Two variants: `kind: 'timeframe'` (with `slotIndex`, `key`, `angle`, `width`, `label`) and `kind: 'action'` (with additional `boxSize`, `render`, `onPress`). This unifies timeframe and action slots into a single array for rendering.
  - **L187–193:** `getUprightRadialTextRotation` function computes upright tangential rotation for timeframe labels. Normalizes angle so labels remain readable: if angle ≤ 180° use as-is, if > 180° subtract 360°, then if rotation > 90° subtract 180°, if rotation < -90° add 180°. Returns CSS rotation string.
  - **L195–209:** `getRadialSlotPosition` function computes top-left corner position for an item centered on the ring. Uses polar-to-Cartesian conversion: `rad = ((angleFromTop - 90) * π / 180)`, then `left = center + cos(rad) * radius - itemWidth/2`, `top = center + sin(rad) * radius - itemHeight/2`.
  - **L213–333:** `RadialSlotView` memoized component renders individual radial slot items. Props include `slot`, `menuSize`, `trackRadius`, `mutedColor`, `activeColor`, `isDark`, shared values `lensAngleDeg`, `lensProgress`, `highlightedSlotShared`. Computes item dimensions based on slot kind (timeframe uses `width` and fixed height 30, action uses `boxSize`). Creates `magnifierStyle` animated style implementing 120Hz proximity optical


---
<!-- chunk:m18-c080 in=10014 out=2361 verified=true -->

## `src/features/chart/components/IosLiquidGlassRadialMenu.tsx` (Lines 651–1300 of 1316)

- **Purpose:** This file implements the iOS-specific "Liquid Glass" radial menu component for the RTX5 mobile trading terminal. It provides a circular dial UI with timeframe slots and action buttons arranged radially. The component features sophisticated animated lens/droplet effects that mimic iOS watch-crown tactile feedback, including jelly-spring deformation, haptic rolling ticks, and smooth glass-crystal magnification overlays. It handles touch-and-scrub gestures to select timeframes without dismissing the menu.

- **Why We Use It:** This pattern is used to provide a premium iOS-native feel for the chart timeframe selector, differentiating RTX5 from standard dropdown menus. It encapsulates complex gesture handling (radial scrubbing, tap-to-dismiss, hold-to-inflate lens) and animation synchronization (spring physics, lens orbit) into a single reusable component. It is consumed by the main Chart screen to allow quick timeframe switching via a visually distinct, physics-based interaction model.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–653:** Closes a `useEffect` dependency array. The comment introduces the "resting glass pill synchronization" logic.
  - **L654–675:** Synchronization logic for when the menu visibility changes. If the menu becomes hidden (`visible` is false), it aggressively resets all interaction state (`isTouching`, `isScrubbing`, `lastHoveredSlot`), cancels animations (`cancelAnimation`), and resets shared animation values (`lensAngleDeg`, `lensProgress`, `stretchTangent`, `squishRadial`) to ensure a clean slate for the next open.
  - **L677–692:** Logic for when the menu is open but not touched. If the active slot angle changes (e.g., via an external update), it snaps the lens to the new angle using `unwrapRadialAngle` and a `PILL_SETTLE_SPRING` (L691) to avoid spinning the long way around.
  - **L693–704:** `useEffect` dependencies list, ensuring re-sync when angle or visibility changes.
  - **L706–712:** Cleanup effect. On unmount, it ensures hold timers are cleared and haptic feedback states are reset to prevent orphaned timers or stale haptic states.
  - **L714–737:** iOS Interaction Lifecycle handling. Listens for `registerInteractionLifecycleHandler`. If the phase is `'suspend'` (e.g., Face ID prompt or Control Center), it forcefully settles the lens and resets state, preventing the menu from being stuck in a "scrubbing" state when the app resumes.
  - **L738–746:** Dependencies for the lifecycle handler.
  - **L748–757:** Comment block explaining the `radialPanResponder`: it handles tap-to-dismiss, touch-and-hold inflation, radial scrubbing, and smooth settling behavior.
  - **L758–803:** `resolveDeltaFromCenter` helper: calculates touch `dx` and `dy` relative to the dial center. It handles complex coordinate systems, checking for `pageX/Y` first, then `gestureState.moveX/Y`, and falling back to `locationX/Y` adjusted for the dial size (L759-803).
  - **L805–811:** `beginLensInflation`: triggers the glass lens expansion. If `reduceMotion` is true, it uses a fast 75ms timing function; otherwise, it uses `LENS_INFLATE_SPRING`.
  - **L813–833:** `glideLensToAngle`: moves the lens during scrubbing. It unwraps the angle to prevent 360-degree spins. It includes a "jelly spring" effect calculation (L829-831) that deforms the lens based on angular velocity, throttled to 32ms to match tab bar performance.
  - **L835–868:** `settleToRestAngle`: returns the lens to the active slot when the finger is lifted. It uses a `pulse` flag to optionally play a "pop" animation sequence (`withSequence`) if the user just tapped a new slot, enhancing tactile feedback (L850-862).
  - **L870–877:** `PanResponder.create` configuration. Uses capture-phase handlers (`onStartShouldSetPanResponderCapture`) to aggressively claim touches, preventing parent scroll views from intercepting gestures.
  - **L878–916:** `onPanResponderGrant`: Handles touch start. Checks `openSession` to handle "stale" center measurements if the native view moved recently. Validates coordinates against the "entrance" settle time to prevent calibration errors during the menu open animation.
  - **L918–928:** Zone resolution: If the touch is outside the ring or in the center, it dismisses the menu (`callbacksRef.current.onOutsideTap()`).
  - **L930–951:** Double-tap guard: Prevents accidental actions on rapid taps near the anchor (likely an artifact of the opening animation or nearby UI elements).
  - **L953–974:** Scrubbing initialization: Sets `isScrubbingRef.current = true` after a hold delay (`HOLD_LENS_DELAY_MS`). This delay distinguishes between a quick tap and a deliberate radial scrub.
  - **L977–1037:** `onPanResponderMove`: Handles radial movement. Calculates polar coordinates and maps the finger position to the nearest slot (`resolveNearestRadialSlotIndex`). Triggers haptics (`notifyScrubMove`) and updates the lens position (`glideLensToAngle`) as the finger moves along the ring.
  - **L1040–1094:** `onPanResponderRelease`: Handles finger lift. If the release is on a valid slot, it calls `onSelectTimeframe` (L1089) without hiding the menu, allowing multiple timeframe checks in quick succession.
  - **L1096–1114:** `onPanResponderTerminate` / `Reject`: Safety handlers for system interruptions, ensuring all refs are reset and animations are cancelled.
  - **L1116–1123:** `useMemo` dependencies for the PanResponder configuration.
  - **L1126–1141:** `unifiedLensAnimatedStyle`: Calculates the lens transform (orbit position, rotation, scale) based on `lensAngleDeg` and `lensProgress`. Applies dynamic scaling based on `stretchTangent` and `squishRadial` for the jelly effect.
  - **L1144–1151:** `restingFillAnimatedStyle` and `dropletShellAnimatedStyle`: Controls the opacity of the lens fill and border shell based on inflation progress.
  - **L1154–1168:** `hollowRingMaskElement`: Uses `View` with `borderRadius` and `borderWidth` to create a mask for the blurred background, ensuring the center of the radial menu remains transparent/clear while the ring is blurred.
  - **L1170–1182:** Component guards and mode resolution. Checks `isIOS` (L1171) and resolves the visual mode (`masked-blur-ring`, `reduced-transparency`, `instant-backing`) based on platform capabilities and user accessibility settings.
  - **L1184–1192:** Root View setup. Attaches `radialPanResponder.panHandlers` and sets accessibility labels.
  - **L1194–1227:** Background Rendering (z0): Uses `NativeMaskedView` (L1198) with the `hollowRingMaskElement` to apply `BlurView` only to the ring area, creating the "frosted glass" look. Falls back to `Svg` circle (L1229) if masking is unavailable.
  - **L1268–1292:** Lens Rendering (z1): Renders the `Animated.View` using `unifiedLensAnimatedStyle`. Renders both the "resting pill fill" (L1275) and the "droplet shell" border (L1282) to create the glass depth effect.
  - **L1294–1300:** Slots Rendering (z2): Maps over `unifiedSlots` to render individual `RadialSlotView` components (implementation continues outside this segment).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **Robust Coordinate Calculation (L758–803):** The `resolveDeltaFromCenter` logic handles various edge cases (native event variations, scaled views) by cascading checks from `pageX` to `gestureState` to `locationX`.
  - **Aggressive Capture (L871–872):** Uses `onStartShouldSetPanResponderCapture` to ensure the radial menu works even inside scrollable containers.
  - **Stale State Protection (L884–889):** Checks `openSession` and `lastSeenOpenIdRef` to ignore measurements taken while the menu is still animating open.
  - **Smooth Jelly Physics (L825–832):** Implements throttled jelly deformation based on velocity, mimicking high-end iOS animations without taxing the UI thread.
  - **Lifecycle Safety (L715–737):** Explicitly handles `suspend` events to reset the scrubbing state if the app is interrupted.

- **Issues, Bugs & Risks:**
  - **None observed in this slice.** The code appears well-hardened against race conditions and coordinate system anomalies.

- **Recommended Changes & Improvements:**
  - **Extract `resolveDeltaFromCenter` (L758–803):** This helper is complex and purely geometric. It could be moved to a shared utility file (e.g., `utils/radialMath.ts`) to be reused by other radial components.
  - **Haptic Tuning:** The `HOLD_LENS_DELAY_MS` (L974) and `SCRUB_START_DISTANCE_PX` (L983) are critical for feel. Ensure these are constants exported for easy tuning.
  - **Dependency Cleanup (L1116):** `useMemo` for `radialPanResponder` depends on `clearHoldTimer`. If `clearHoldTimer` changes identity frequently (e.g., defined inside the component without `useCallback`), the PanResponder will be re-created often. Ensure `clearHoldTimer` is stable.


---
<!-- chunk:m18-c082 in=0 out=0 verified=true -->

## `src/features/chart/components/PendingOrderPreviewChart.tsx` (Lines 1–520 of 520)

- **Purpose:** This file implements `PendingOrderPreviewChart`, a lightweight SVG-based mini chart that visually represents where a pending order would sit relative to current market prices. It is designed to be rendered inside a trade panel (`ChartTradeFeature.tsx`) and shows dashed guide lines, candle price traces, order level lines (entry, stop-limit, stop-loss, take-profit), live bid/ask lines, and colored price tags that automatically avoid overlapping. It is wrapped in `React.memo` to prevent unnecessary re-renders.

- **Why We Use It:** The component provides a compact visual preview of pending order placement within the mobile trade panel without relying on the full chart WebView. This reduces complexity for a secondary display that must remain readable at small sizes. The SVG approach is lightweight, avoids a full charting library dependency, and the overlap-avoidance algorithm ensures labels remain legible even when multiple price levels cluster together. Constants are imported from `ChartScreen.constants` to keep sizing consistent across the chart screen.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–15:** File-level documentation block. Describes the component's purpose: a small SVG picture showing pending order levels relative to current price. Lists what is drawn (dashed guide lines, bid/ask traces, entry/stop-limit/SL/TP/ask/bid lines with colored tags), explains that price tags are moved apart to avoid overlap, and notes the component is consumed by `ChartTradeFeature.tsx`. Mentions sizes come from `ChartScreen.constants.ts`.

  - **L17–18:** Import section comment. Identifies imports: price formatting, theme, React, SVG shapes, types, preview size constants, and the `clampValue` helper.

  - **L19:** Imports `formatBackendPrice` from utility for formatting numeric prices into display strings.

  - **L20:** Imports `useTheme` hook from the theme module for accessing the current color palette.

  - **L21:** Imports `React`, `useCallback`, `useMemo`, `useState` from React. These are all used: `useState` for layout width, `useMemo` for computed values, `useCallback` for `yForPrice`.

  - **L22:** Imports `View` from `react-native`, used as the outer container.

  - **L23:** Imports SVG primitives: `Circle`, `G`, `Line`, `Polyline`, `Rect`, and `Text as SvgText` from `react-native-svg`. These are the drawing elements used in the SVG rendering.

  - **L25–34:** Unused type imports (`TradeVolumeBounds`, `ChartTimeRange`, `FooterLotPickerMode`). These appear to be leftover imports from a shared type module that are not referenced anywhere in the component body.

  - **L36:** Imports constants from `ChartScreen.constants`: `CHART_TRADE_MINI_PREVIEW_AXIS_WIDTH`, `CHART_TRADE_MINI_PREVIEW_LEFT_PAD`, `CHART_TRADE_MINI_PREVIEW_HEIGHT`, `CHART_TRADE_MINI_PREVIEW_TOP_PAD`, `CHART_TRADE_MINI_PREVIEW_BOTTOM_PAD`, `CHART_TRADE_MINI_PREVIEW_TAG_WIDTH`, `CHART_TRADE_MINI_PREVIEW_TAG_HEIGHT`, and `clampValue`. All are used for sizing and constraining the mini preview chart.

  - **L39–43:** JSDoc comment explaining the component is wrapped in `React.memo`, listing its props (candles, bid, ask, entry, stop limit, SL, TP, display flags, decimals, colors), and noting that memo skips redraws when props are unchanged.

  - **L44:** `React.memo()` wraps the component definition. Props are destructured inline.

  - **L45–59:** Destructured props: `styles`, `candles`, `bid`, `ask`, `entryPrice`, `entryLabel`, `stopLimitPriceEnabled`, `stopLimitPrice`, `stopLossEnabled`, `stopLossPrice`, `takeProfitEnabled`, `takeProfitPrice`, `displayDecimals`, `buyColor`, `sellColor`. All typed as `any` (implicitly).

  - **L60:** Closing brace of the destructured props and `:` followed by the arrow function body.

  - **L61–62:** Comment and `const T = useTheme()`. Gets the current theme object, used later for take-profit color.

  - **L64–66:** Comment explains


---
<!-- chunk:m18-c083 in=0 out=0 verified=true -->

## `src/features/chart/DataAnalyzer.ts` (Lines 1–176 of 176)

- **Purpose:** A developer-only diagnostic tool that validates candle data quality from the backend. It downloads 1000 historical candles for four test symbols across multiple timeframes, analyses them for data integrity issues (gaps, invalid OHLC geometry, stale candles), then listens to WebSocket live candle events for 30 seconds. It is exclusively a development-time utility, never activated in production builds.

- **Why We Use It:** During development and QA, backend candle data quality issues (missing time buckets, invalid OHLC values, stale feeds) can cause downstream chart rendering bugs and user-facing trading errors. This tool surfaces those issues early by programmatically querying the same REST/WebSocket endpoints the chart consumes, printing diagnostics to the console. The lazy-loading pattern ensures zero production cost.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File-level comment block explaining that this is a developer-only test tool, describing candle/OHLC terminology, listing the test symbols (EURUSD, GBPUSD, XAUUSD, BTCUSD), the timeframes tested, what is checked (gaps, invalid prices, candle age), and the activation requirements (dev build + `EXPO_PUBLIC_ENABLE_DATA_ANALYZER=true`).

  - **L18–20:** Comment explaining that React's `useEffect` and type-only imports are used, while heavy candle/WebSocket modules are lazily required inside the guard clause so production builds never evaluate dev-only dependencies.

  - **L21:** `import { useEffect } from 'react';` — the React hook import needed for the component lifecycle.

  - **L22:** `import type { CandleStreamEvent } from '../../domain/candles/core/candles';` — type-only import of the event shape used by the WebSocket listener callback; erased at runtime.

  - **L24–25:** Comment and constant `TEST_SYMBOLS = ['EURUSD', 'GBPUSD', 'XAUUSD', 'BTCUSD'];` — four symbols covering forex majors, a commodity (gold), and crypto, providing diverse data sources for validation.

  - **L26:** `const ENABLE_DATA_ANALYZER_ENV = 'true';` — the expected value of the environment variable that gates this tool.

  - **L28–33:** `isDataAnalyzerEnabled()` — a guard function that returns true only when: (1) `__DEV__` is defined and truthy (development build check), AND (2) the environment variable `EXPO_PUBLIC_ENABLE_DATA_ANALYZER` equals `'true'`. The `typeof __DEV__ !== 'undefined'` check prevents a ReferenceError if `__DEV__` is not defined in certain bundling configurations.

  - **L35–38:** JSDoc comment describing `useDataAnalyzer` as a hook that starts the check once after 5 seconds, only logs to console, and changes nothing.

  - **L39:** `export function useDataAnalyzer()` — the exported hook signature.

  - **L40–41:** Comment explaining `useEffect` runs after draw, and the empty dependency array `[]` means run-once semantics.

  - **L42:** `useEffect(() => {` — effect body begins.

  - **L44–46:** Early return guard: `if (!isDataAnalyzerEnabled()) { return; }` — in production or without the env flag, the hook is a no-op.

  - **L49:** `const runAnalysis = async () => {` — inner async function containing all analysis logic.

  - **L50–57:** Four lazy `require()` calls with `eslint-disable-next-line @typescript-eslint/no-require-imports` annotations. These import: (1) `getCandleHistory` from the candles API, (2) `CANDLE_HISTORY_TIMEFRAMES`, `getBucketGapCount`, `normalizeTimeframeStrict` from timeframe utilities, (3) `getStoredAccessToken` from the WebSocket auth module, (4) `CandlesWebSocketService` singleton


---
<!-- chunk:m18-c084 in=0 out=0 verified=true -->

## `src/features/chart/DepthOfMarketScreen.tsx` (Lines 1–227 of 227)

- **Purpose:** This file implements a standalone Level 2 Depth of Market (DOM) screen, routed at `/chart/dom`. It presents a live bid/ask order book depth visualization using the `DepthOfMarketPanel` component, alongside a compact live quote strip displaying the current Bid, Spread, and Ask for the active trading instrument. It serves as a dedicated DOM view within the RTX5 mobile trading terminal, allowing traders to inspect market depth without leaving the chart context.

- **Why We Use It:** This screen is essential for traders who need to understand order book liquidity, bid/ask imbalances, and spread dynamics before executing trades. The DOM view provides critical market microstructure insight that complements the candlestick chart, particularly for scalping or short-term trading strategies. It is invoked via expo-router navigation, typically from the chart screen or instrument selector, and relies on real-time WebSocket market data feeds to keep the order book current.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–7:** File header comment block. Identifies the file path (`src/features/chart/DepthOfMarketScreen.tsx`), describes it as a standalone Level 2 DOM screen routed at `/chart/dom`, and explains its purpose: displaying live bid/ask order book depth via `DepthOfMarketPanel` with a compact live quote strip for the active symbol.

  - **L9–14:** Import statements for React Native core components (`Platform`, `ScrollView`, `StyleSheet`, `Text`, `View`), navigation hooks (`useIsFocused`, `useLocalSearchParams`, `useRouter`), React hooks (`useMemo`), Ionicons for back arrow icon, and safe area context (`useSafeAreaInsets`).

  - **L15–16:** Domain imports: `normalizeSymbol` from symbols domain module for consistent symbol formatting, and `useTranslation` for i18n support across locales.

  - **L17–18:** Query layer imports: `useInstrumentMeta` fetches instrument metadata (digits, point values), `useMarketData` subscribes to WebSocket market data streams for real-time bid/ask updates.

  - **L19–20:** State imports: `useIsDarkTheme` for theme detection, `useUserPreferences` for accessing user-selected chart symbol preference.

  - **L21–22:** UI component imports: `FastPressable` for optimized touch handling with reduced latency feedback, `Screen` wrapper for consistent screen layout.

  - **L23–25:** Theme system imports: `GDark`, `GLight` glass theme constants, `ThemeColors` type, `spacing` for consistent margin/padding values, `FONT_SIZE`, `FONT_WEIGHT` typography tokens.

  - **L26–30:** Utility imports: `useTheme` hook for theme colors, `formatBackendPrice` for consistent price formatting, `safeRouterBack` for safe navigation back, `calculateQuoteSpreadPoints` and `resolveQuoteDisplayDigits` for quote spread calculations, and `DepthOfMarketPanel` component import from local sibling file.

  - **L32–36:** Helper function `firstParam` normalizes Expo Router's `useLocalSearchParams` return value which can be `string`, `string[]`, or `undefined`. Returns the first string value if array, the string itself if string, or `undefined` if neither—handles edge cases where params arrive as arrays.

  - **L38–39:** Component function `DepthOfMarketScreen` declaration and router access via `useRouter()` for navigation control.

  - **L40–42:** Extract `symbol` parameter from route params with type annotation `{ symbol?: string | string[] }`. Uses `firstParam` to handle array cases, falls back to user's `chartSymbol` preference, then defaults to `'EURUSD'`, with `.trim()` to remove whitespace.

  - **L43:** `normalizedSymbol` memoized calculation normalizes the symbol using domain-specific normalization rules, recomputing only when `symbol` changes.

  - **L45–46:** `isScreenFocused` from `useIsFocused()` determines if screen is active (affects data polling), `isDark` from `useIsDarkTheme()` detects dark mode for theme-aware styling.

  - **L47–48:** Theme context `T` via `useTheme()` provides all theme colors, `t` translation function from `useTranslation()` for localized UI strings.

  - **L49–50:** Safe area insets via `useSafeAreaInsets()` captures device notch/status bar dimensions. Styles memoized via `makeDomStyles` factory, recomputing when theme, dark mode, or insets change.

  - **L52–54:** `quoteSymbols` array memoized to contain single normalized symbol or empty array. `useMarketData` subscribes to WebSocket for live bid/ask data, enabled only when screen focused AND symbol exists. Quote lookup tries normalized symbol first, falls back to raw symbol for edge cases.

  - **L55–58:** `useInstrumentMeta` fetches instrument metadata (decimal places, point values), enabled when screen focused AND symbol exists. Uses normalized symbol or falls back to raw symbol for metadata lookup.

  - **L60–61:** Bid and ask extracted from quote with null safety: checks `typeof === 'number'` AND `Number.isFinite()` to reject NaN, Infinity, or non-numeric values. Falls back to `null` if invalid.

  - **L62–67:** `explicitDigits` resolution chain: first tries `instrumentMeta.digits` (validated as finite number), then `quote.digits` (validated), then `undefined`. Nested ternary handles multi-source digit precision lookup.

  - **L68–73:** `digits` calculation via `resolveQuoteDisplayDigits` utility, using symbol, bid/ask price, explicit digits from metadata, and point size (from instrumentMeta, quote, or tickSize fallback).

  - **L74–76:** `spreadPoints` calculated when BOTH bid AND ask are non-null, using `calculateQuoteSpreadPoints(bid, ask, digits)`. Returns `null` if spread calculation fails or prices missing.

  - **L78–79:** Return JSX root `Screen` component with dynamic styles for consistent theming.

  - **L80–92:** Header section with back button. `FastPressable` with `activateOnPressIn` and `unstable_pressDelay={0}` for sub-100ms navigation response. `latencyLabel="chart.dom.back"` for analytics. HitSlop extends touch target by 14px all sides. Accessibility role="button" with localized label. Ionicons back arrow icon at 22px size using theme text color.

  - **L93–96:** Title container with main title "Depth of Market" and subtitle showing current symbol. Both use `numberOfLines={1}` to prevent wrapping.

  - **L97:** Empty spacer View (38×38) for header layout symmetry, balancing the back button on the left.

  - **L100–106:** ScrollView with flex layout, custom content container style, `keyboardShouldPersistTaps="always"` to prevent keyboard dismissal on tap, `canCancelContentTouches={Platform.OS === 'ios'}` for iOS scroll behavior, hidden vertical scroll indicator for cleaner UI.

  - **L107–113:** Quote strip row containing Bid metric. Label "Bid" with `t()` translation, value formatted via `formatBackendPrice(bid, quote?.bidText, digits)` showing "--" fallback when bid is null. Buy color applied via `T.trading.buy.primary`.

  - **L114–119:** Center metric showing Spread. Label "Spread", value displays spread in points with "pts" suffix, or "--" fallback. Uses theme text color.

  - **L120–126:** Right metric showing Ask price. Label "Ask", value formatted via `formatBackendPrice(ask, quote?.askText, digits)` with "--" fallback. Sell color applied via `T.trading.sell.primary`.

  - **L128:** `DepthOfMarketPanel` component receives `symbol`, `levels={12}` (showing 12 order book levels), `active={isScreenFocused}`, theme `T`, and `isDark` flag for order book depth visualization.

  - **L134–137:** `makeDomStyles` factory function accepting theme colors `T`, dark mode flag, safe area top/bottom insets. Defines `cardBg` (dark: `#1E1E1E`, light: `#FFFFFF`) and `borderColor` (dark: semi-transparent white, light: semi-transparent slate).

  - **L138–143:** `StyleSheet.create` call. `flex` style for full-height expansion. `screen` style with flex:1 and theme-aware background (dark: `GDark.bg` with fallback `#121212`, light: `GLight.bg`).

  - **L144–153:** Header style: row layout, center-aligned items, space-between justification, 16px horizontal padding, dynamic top padding respecting safe area (`Math.max(safeTop, 0) + 8`), 12px bottom padding, hairline bottom border using theme border color.

  - **L154–161:** Back button style: 38×38 circular button (borderRadius: 19), centered content, semi-transparent background (dark: white 6% opacity, light: slate 5% opacity).

  - **L162–166:** Header title wrapper: flex:1 for space filling, center alignment, 12px horizontal padding.

  - **L167–171:** Header title text: theme text color, XL font size, semibold weight from typography tokens.

  - **L172–177:** Header subtitle text: muted text color, XS font size, medium weight, 1px top margin for spacing.

  - **L178–181:** Header right spacer: 38×38 invisible container for layout symmetry matching back button dimensions.

  - **L182–185:** Content container: `spacing.md` top padding, bottom padding using safe area (`Math.max(safeBottom, 16) + 24`) ensuring minimum 16px bottom padding plus extra margin.

  - **L186–198:** Quote strip container: row layout, center-aligned, space-between, `spacing.md` horizontal margins and padding, 12px vertical padding, 14px border radius, 1px border, theme border color and card background.

  - **L199–203:** Quote metric (left): flex:1, left-aligned items, 2px gap between label and value.

  - **L204–208:** Quote metric center: flex:1, center alignment, 2px gap.

  - **L209–213:** Quote metric right: flex:1, right-aligned items, 2px gap.

  - **L214–219:** Quote label: muted text color, XS font size, uppercase transform, 0.4 letter spacing for label styling.

  - **L220–224:** Quote value: LG font size, semibold weight, `tabular-nums` font variant for monospace-aligned numeric digits preventing layout jitter on price updates.

  - **L225–227:** Closing braces for StyleSheet, makeDomStyles function, and empty line at end.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This component consumes data from `useMarketData` WebSocket hook and `useInstrumentMeta` query hook, but does not define or expose any backend URLs, REST endpoints, HTTP methods, WebSocket channels, or Binary TCP opcodes/frames directly. The actual WebSocket subscription details are encapsulated in the `../../query/websocket` module.

- **Strengths:**
  - **L32–36:** Robust `firstParam` helper handles multiple parameter types gracefully, preventing runtime errors from malformed route params.
  - **L42–43:** Triple fallback symbol resolution (route param → user preference → EURUSD default) ensures component never crashes due to missing symbol.
  - **L53–54:** Dual lookup strategy (`marketQuotes[normalizedSymbol] ?? marketQuotes[symbol]`) handles edge cases where normalization fails but raw symbol exists.
  - **L60–61:** Rigorous numeric validation using both `typeof` check and `Number.isFinite()` prevents NaN/Infinity propagation to UI.
  - **L62–67:** Cascading digit resolution (instrumentMeta → quote → undefined) provides maximum compatibility across data source variations.
  - **L81–86:** `FastPressable` with `unstable_pressDelay={0}` and `latencyLabel` enables sub-100ms navigation response with analytics tracking.
  - **L128:** Explicit `levels={12}` parameterization allows future configurability for different DOM depth requirements.
  - **L134–226:** Theme-aware style factory encapsulates all dark/light mode variations,


---
<!-- chunk:m18-c091 in=0 out=0 verified=true -->

## `src/features/chart/drawingTools/runtime/elliottWaveRuntime.ts` (Lines 1–465 of 465)

- **Purpose:** This file defines the Elliott Wave drawing tool runtime for the RTX5 charting system. It implements a 6-point zig-zag polyline primitive representing a five-wave Elliott impulse sequence (Wave 1 through Wave 5 with an origin point). The file exports a single `EnhancedDrawingToolRuntime` object that wraps an inner script string (`script`) intended to be injected into a Lightweight Charts WebView. The tool supports tap-to-place interaction (6 points), hit testing, drag-to-edit individual pivots, serialization to a persistent record, and registration with a global drawing manager via `registerEnhancedDrawingTool`.

- **Why We Use It:** This pattern—wrapping a chart primitive as a script string inside a TypeScript file—allows the drawing tool to be injected into the chart's WebView sandbox without polluting the main application bundle. It follows the established convention used by all enhanced drawing tools in RTX5: a `tool` identifier, a `script` string containing ES5-compatible JavaScript that relies on shared helpers (`BaseTool`, `PrimitiveBase`, `clonePoints`, `roundRectPath`, `resolveCoordinateFromTime`, `isFiniteNumber`, `shouldRenderObjectDescriptions`) from the drawing engine. The runtime pattern ensures consistency across all drawing tools (trend lines, Fibonacci, Gann boxes, etc.) and enables hot-reloading of chart annotations without app restarts.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–43:** File


---
<!-- chunk:m18-c092 in=0 out=0 verified=true -->

## `src/features/chart/drawingTools/runtime/ellipseRuntime.ts` (Lines 1–503 of 503)

- **Purpose:** This file defines the complete "Circle / Ellipse" drawing tool as a JavaScript script string (`ellipseEnhancedDrawingToolRuntime`) that is injected into a chart WebView at runtime. It implements a full drawing primitive — oval/ellipse shape drawn between two opposite corner points — with interactive handles, hit-testing, label rendering, style normalization, and lifecycle management within the Lightweight Charts drawing engine. It is part of the RTX5 mobile trading terminal's enhanced drawing tools subsystem.

- **Why We Use It:** The chart layer needs user-drawable geometric annotations (ellipses) on price charts. By packaging the tool as a script string stored in a TypeScript export, the tool can be dynamically injected into the chart's embedded WebView (Lightweight Charts library) rather than being part of the main React Native bundle. This isolates chart rendering logic from the app's React Native thread, enables hot-reloadable drawing tools, and lets the script reuse shared helpers (`BaseTool`, `PrimitiveBase`, `clonePoints`, `roundRectPath`, `normalizeHighlightLineStyle`, `highlightDashPattern`, `drawHighlightHandle`, `distanceToHighlightPoint`) already available in the WebView context.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L46:** A comprehensive file header comment block. It describes the tool ("Circle / Ellipse", tool id "ellipse"), explains the architecture (script stored as text string, runs inside chart WebView, uses shared helpers from `drawingTools/runtime/index.ts` and `highlightBoxRuntime.ts`), documents the user interaction model (2 points = 2 opposite corners, first tap sets one corner, preview follows finger, second tap or finger lift completes), and enumerates all internal parts (`normalizeEllipseStyle`, `normalizeEllipseRecord`, `resolveEllipseRenderBox`, `drawEllipsePath`, `buildEllipseLabel`, `createEllipsePrimitive`, `buildEllipseRecord`, `EllipseTool`, `registerEnhancedDrawingTool`). This serves as developer documentation for the entire script.

  - **L48–L49:** Imports the `EnhancedDrawingToolRuntime` type from `../types`. This type defines the contract for tool runtime objects: a `tool` string id and a `script` string containing the JavaScript source to be injected into the WebView.

  - **L51–L54:** JSDoc comment explaining that `ellipseEnhancedDrawingToolRuntime` is collected by the runtime index and runs inside the chart WebView, not in the React Native app process.

  - **L55:** Declares the exported constant `ellipseEnhancedDrawingToolRuntime` typed as `EnhancedDrawingToolRuntime`. This is the module's public API surface.

  - **L56


---
<!-- chunk:m18-c093 in=0 out=0 verified=true -->

## `src/features/chart/drawingTools/runtime/extendedLineRuntime.ts` (Lines 1–174 of 174)

- **Purpose:** This file defines the "Extended Line" drawing tool (tool id `extendedLine`) for the charting module. The Extended Line is a straight line through two points that extends to the edges of the chart in both directions. It exports an `EnhancedDrawingToolRuntime` object containing a tool id and an inline JavaScript script string that is injected into the chart's Lightweight Charts WebView at runtime. The script implements a full tool lifecycle: point collection, preview rendering, finalization, and removal.

- **Why We Use It:** This is one of multiple drawing tool runtimes that are aggregated by `drawingTools/runtime/index.ts` and loaded into the chart WebView via `plugins/enhancedDrawingToolsString.ts`. The pattern of wrapping an inline script as a template-literal string allows the tool to be injected into the sandboxed chart rendering context rather than running in the React Native JS thread, which is critical for performance and correctness of canvas-based drawing operations. Traders use this tool to draw trend lines that extend infinitely in both directions, commonly used for support/resistance or trend channel analysis.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–33:** Extensive header comment block. Lines 1–5 identify the file as the "Extended Line" tool with a purple default color. Lines 7–11 explain the architecture: the script is stored as a text string, joined by `drawingTools/runtime/index.ts`, and pasted into the drawing engine via `plugins/enhancedDrawingToolsString.ts`. It also notes shared helpers available: `BaseTool`, `clonePoint`, `clonePoints`, and `createTrendLinePrimitive`. Lines 13–17 describe user interaction: 2-point placement, dashed preview following the finger, ignoring same-point placement, and what gets saved (points, style colors, extendMode "both"). Lines 19–33 provide a detailed table


---
<!-- chunk:m18-c094 in=9107 out=3158 verified=true -->

## `src/features/chart/drawingTools/runtime/fibZoneRuntime.ts` (Lines 1–487 of 825)

- **Purpose:** This file defines the Fibonacci Retracement drawing tool (`fib`) for the chart module, and also exports a shared primitive (`createFibZonePrimitive`) reused by the Fibonacci Extension tool. It consists of a large JavaScript script string (wrapped in an `EnhancedDrawingToolRuntime` object) that is injected into a chart WebView. The script provides: normalizers for levels/styles/zones, a level-price formula, label generation, handle rendering, geometric distance helpers, and the full `FibZonePaneRenderer` draw pipeline. It is consumed by `drawingTools/runtime/index.ts` and `plugins/enhancedDrawingToolsString.ts`.

- **Why We Use It:** Traders need a standard Fibonacci Retracement tool to identify potential pullback levels. The runtime-as-string pattern allows the tool to execute inside a sandboxed WebView using the Lightweight Charts library's rendering API, keeping it decoupled from the React Native rendering layer. The normalization functions defend against corrupted or partial saved state, ensuring drawing robustness across persistence boundaries.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–56:** Header comment block. Identifies the file as the "Fibonacci Retracement" drawing tool (tool id `"fib"`). Documents the 7 Fibonacci ratios (0, 0.236, 0.382, 0.5, 0.618, 0.786, 1), label format, user interaction (2-point placement), editing behavior (handle drag, segment drag), persisted fields (points, levels, style, extendMode, goldenPocket, oteZone), and lists all major functions in the script.

  - **L59:** Imports `EnhancedDrawingToolRuntime` type from `'../types'`. This type constrains the shape of the exported runtime object (tool id + script text).

  - **L61–65:** JSDoc comment. Explains that this export collects all Fibonacci drawing code, runs inside the chart WebView (not the app process), and is consumed by `drawingTools/runtime/index.ts`.

  - **L66–68:** Export declaration of `fibZoneEnhancedDrawingToolRuntime` with `tool: 'fib'`. The tool id is a stable identifier used in persistence and tool registration.

  - **L70–72:** Comment explaining that the script text itself cannot hold comments (they'd be sent to the WebView), so the file header documents the parts. The script string begins at L72.

  - **L76–78:** `normalizeFibExtendMode(value)` — accepts only `'left'`, `'right'`, `'both'`; any other value defaults to `'none'`. This controls whether levels stretch to pane edges.

  - **L83–85:** `normalizeFibLineStyle(value)` — accepts `'dashed'` or `'dotted'`; everything else becomes `'solid'`. Used for both level lines and anchor line.

  - **L90–95:** `fibDashPattern(style, ratio)` — returns `[7*ratio, 5*ratio]` for dashed, `[2*ratio, 5*ratio]` for dotted, or `[]` (solid) for anything else. The `ratio` parameter scales dash patterns for device pixel ratio.

  - **L100–102:** `calculateFibPrice(anchorA, anchorB, levelValue)` — formula: `anchorA.price + (anchorB.price - anchorA.price) * levelValue`. Linear interpolation between anchor prices.

  - **L107–135:** `createDefaultFibLevels()` — creates 7 default levels with values [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]. Each has a generated id (`fib_` + value with `-`→`neg_` and `.`→`_` replacement), label, color (blue `#2962FF` for 0 and 1, grey `#64748B` for others), lineWidth 1.4 for anchor levels vs 1 for others, solid line style, alternating fill colors (`rgba(100,116,139,0.06)` and `rgba(41,98,255,0.05)`), fillOpacity 0.1, and showPrice/showPercent both true.

  - **L140–160:** `normalizeFibLevel(level, fallbackIndex)` — sanitizes a single level from saved data. Uses `createDefaultFibLevels()` as fallback source (clamped by index). Validates: `value` (must be finite number), `label` (non-empty string), `id` (non-empty string), `visible` (defaults true unless explicitly false), `color`/`lineColor` (string check), `lineWidth` (clamped 1–5), `lineStyle` (via normalizeFibLineStyle), `fillColor` (string check), `fillOpacity` (clamped 0–0.6), `showPrice`/`showPercent` (default true unless false).

  - **L165–170:** `normalizeFibLevels(levels)` — normalizes an array of levels. Falls back to defaults if input is not a non-empty array. Maps through `normalizeFibLevel`, then filters out levels whose `value` is not a finite number.

  - **L175–203:** `normalizeFibStyle(style, draft)` — normalizes the style configuration object. Defaults: lineColor `#787B86`, textColor `#D1D5DB`, fontSize 11 (clamped 9–14), lineWidth 1 (clamped 1–4), anchorLineColor `#2962FF`, anchorLineWidth 1 (clamped 1–4), anchorLineStyle `'dashed'`, fillOpacity 0.08 (draft) or 0.14, labelBackground `rgba(15,23,42,0.84)`, labelTextColor `#FFFFFF`, showLevelLabels/showPriceLabels/showPercentLabels/showZoneFills/showAnchorLine all default true unless false, showHandles default false (opt-in), handleSize 9 (clamped 4–12), selectedHandleSize 13 (clamped 8–18), handleColor/selectedColor `#2962FF`, hoverColor `#5B9DFF`, labelPosition `'right'` (or left/inside/outside), avoidLabelOverlap default true.

  - **L208–218:** `normalizeFibZoneConfig(config, fallback)` — normalizes a zone config (Golden Pocket or OTE). Validates `enabled` (defaults to `fallback.enabled`), `from`/`to` (finite numbers), `color`/`label` (strings), `showLabel` (defaults to `fallback.showLabel`).

  - **L223–252:** `normalizeFibRecord(record, draft)` — normalizes a complete saved record. Sets type to `'fibRetracement'`, paneId default `'main'`, normalizes levels/style/extendMode. Boolean coercion with `!!` for `reverse`/`locked`/`selected`. Visible check: false if `source.visible === false` OR `source.hidden === true`. Defines default goldenPocket config (0.618–0.65, amber color) and oteZone config (0.62–0.79, blue color), both disabled by default.

  - **L257–263:** `buildFibLabel(level, price, style, series)` — assembles label text from parts: level.label (if showLevelLabels), percentage (if showPercentLabels && level.showPercent), price via `formatCrosshairPrice` (if showPriceLabels && level.showPrice). Joins with space.

  - **L268–280:** `resolveFibRenderRange(p1, p2, extendMode, paneWidth)` — computes left/right x bounds for rendering. Extends to 0 for 'left'/'both', extends to paneWidth for 'right'/'both'. Swaps if right < left. Ensures right >= left+1.

  - **L285–295:** `drawFibHandle(ctx, x, y, radius, fill, stroke, ratio, selected)` — draws a filled circle. Uses `stroke` color as fill when selected, otherwise uses `fill` color. Border is white when selected, otherwise uses `stroke`. lineWidth is `max(1.5, 2*ratio)`.

  - **L300–305:** `distanceToFibPoint(a, b)` — Euclidean distance between two points. Returns `POSITIVE_INFINITY` if any coordinate is not a finite number.

  - **L310–318:** `distanceToFibSegment(point, a, b)` — perpendicular distance from a point to a line segment. Projects point onto segment using parametric interpolation `t` clamped to [0,1], then measures distance to the projected point.

  - **L323:** `createFibZonePrimitive(anchorA, anchorB, record, draft)` — factory function that creates the chart primitive object. Uses prototype-based OO pattern suitable for the WebView environment.

  - **L327–330:** `FibZonePaneRenderer` constructor — stores `_source` (the primitive/options) and `_geometry` (computed pixel positions for each level).

  - **L335–363:** `FibZonePaneRenderer.prototype._drawSpecialZone(ctx, scope, config, labelText, p1, p2, range, style)` — draws a special zone (Golden Pocket or OTE). Calculates from/to prices via `calculateFibPrice`, converts to Y coordinates via `series.priceToCoordinate`. Scales coordinates by `ratioY` for bitmap space. Draws filled rectangle clipped to bitmap bounds. If object descriptions should render (`shouldRenderObjectDescriptions`), draws a label with round-rect background.

  - **L368–487+ (continues past 487):** `FibZonePaneRenderer.prototype.draw(target)` — main render method. Uses `target.useBitmapCoordinateSpace` callback. Computes `ratioX`, `ratioY`, `paneWidth`, `paneHeight` from bitmap dimensions. Resolves render range from extendMode. Filters visible levels, sorts by Y coordinate. Draws zone fills between consecutive levels (if showZoneFills). Draws Golden Pocket and OTE zones. Draws each level line (with optional dash pattern). Draws anchor line (if showAnchorLine). Renders level labels with anti-overlap logic: measures text, positions labels at left or right edge, clamps to pane bounds, pushes labels apart to avoid overlap, and corrects overflow/underflow by iterating backward through label layouts.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a client-side chart rendering script.

- **Strengths:**
  - L140–160: Robust defensive normalization — every property is validated with type checks and clamped to safe ranges, preventing rendering crashes from corrupted persisted data.
  - L107–135: Clean default level generation with systematic id naming convention (`fib_` prefix + transformed value).
  - L310–318: Correct geometric distance-to-segment implementation with degenerate case handling (near-zero segment length falls back to point distance).
  - L257–263: Composable label building that respects multiple independent style toggles.
  - L175–203: Comprehensive style normalization with sensible defaults and tight clamping ranges preventing extreme values.
  - L268–280: Extend mode logic correctly handles all combinations (left, right, both, none) and guards against degenerate ranges.

- **Issues, Bugs & Risks:**
  - **L141:** `normalizeFibLevel` calls `createDefaultFibLevels()` every time it's invoked, which allocates 7 objects per level normalization. For 7 levels, that's 7 redundant allocations per normalize cycle. Could be cached.
  - **L371:** The `draw` method checks `!geometry.p1.x` etc. with `isFiniteNumber` but does NOT guard against `geometry.levels` being undefined or empty — if `geometry.levels` is undefined, line 389 `geometry.levels.filter(...)` would throw.
  - **L392:** `levels.sort(function (a, b) { return a.y - b.y; })` mutates the array in place. This could cause unintended side effects if the same geometry object is reused across frames, though in practice Lightweight Charts likely provides fresh geometry each frame.
  - **L456–480:** The label overlap resolution logic (pushing labels apart, then correcting overflow/underflow) is complex and the backward iteration at L477 could produce incorrect positioning if `labelLayouts` has only one element after overflow correction shifts it beyond bounds. The logic at L482 (`underflow`) shifts all labels up uniformly, potentially undoing the anti-overlap spacing.
  - **L487:** The file is truncated mid-function at line 487. The `draw` method is incomplete — the remaining code (handles rendering, hit testing, tool lifecycle) is in lines 488–825 which are not provided. This means the audit is incomplete for this segment.

- **Recommended Changes & Improvements:**
  - Cache the result of `createDefaultFibLevels()` or accept a pre-computed defaults array to avoid repeated allocations in `normalizeFibLevel`.
  - Add a guard at L389 for `Array.isArray(geometry.levels)` before calling `.filter()`.
  - Consider using immutable sort (`[].concat(levels).sort(...)`) at L392 to avoid mutating shared state.
  - The label overflow/underflow correction at L470–487 could be simplified or use a more standard constraint-satisfaction approach to avoid edge cases where a single remaining label is pushed out of bounds.
  - Add explicit null checks for `source._options` properties accessed in the draw method (e.g., `source._options.style` could be undefined if normalization failed upstream).


---
<!-- chunk:m18-c095 in=5320 out=4151 verified=true -->

## `src/features/chart/drawingTools/runtime/fibZoneRuntime.ts` (Lines 488–825 of 825)

- **Purpose:** This file segment is the second half (continuation) of a Fibonacci Retracement drawing tool runtime module (`fibZoneRuntime.ts`). It contains: (1) the `FibZonePaneView` class that computes geometric coordinates for rendering, (2) the `FibZonePrimitive` class representing a concrete primitive drawing object, (3) the `buildFibZoneRecord` function for serialization/persistence, (4) the `FibZoneTool` class handling interactive two-point drawing workflows (click-to-place anchors, preview updates, completion), and (5) the `registerEnhancedDrawingTool` call that registers this tool kind into the global drawing manager.

- **Why We Use It:** This is a modular drawing tool following a standard charting library pattern (Primitive → PaneView → Renderer). The primitive encapsulates geometric state, the pane view computes screen coordinates from data/time axes, the renderer draws to canvas, and the Tool manages user interaction lifecycle. This separation of concerns allows independent testing and composition. The file is part of a larger drawing tools framework used across the RTX5 mobile app's charting subsystem for trade annotation.

- **Line-by-Line & Comment Walkthrough:**
  - **L488–489:** Closing braces for previous conditional blocks (likely label filtering/visibility logic from the renderer method). These close out preceding control flow structures for zone segment drawing.
  - **L490–496:** Iterates over `labelLayouts` array using `forEach`. For each layout, it draws a rounded rectangle background (`roundRectPath`) at the layout's position with width/height from the layout object and corner radius `5 * ratioX`. Then fills with the configured `labelBackground` color, switches `fillStyle` to `labelTextColor`, and draws the text at an offset position (`padding` horizontal, `labelHeight - padding * 0.7` vertical for baseline alignment). This renders level labels (e.g., "0.618 — 1234.56") on the Fibonacci zones.
  - **L497:** Closes the label-related conditional block.
  - **L499–503:** Conditionally draws drag handles for the Fibonacci anchor points. The condition checks if the primitive is `selected`, `hovered`, in `draft` mode, or if `showHandles` style option is true. Computes `radius` based on whether selected (larger) or normal handle size, scaled by `ratioX`. Draws two handles at `geometry.p1` and `geometry.p2` positions using `drawFibHandle` with white fill (`'#FFFFFF'`), configured handle color, scale factor, and selected state for visual emphasis.
  - **L504:** `ctx.restore()` — restores the canvas context state (saved earlier before zone/label drawing began).
  - **L505–506:** Closes the `forEach` iteration over zones and the `renderer()` method closing brace.
  - **L508–514:** JSDoc comment "Helper function: FibZonePaneView." followed by the constructor. Creates a `FibZonePaneView` instance storing a reference to `_source` (the `FibZonePrimitive`). Initializes `_geometry` with null p1, null p2, empty levels array, and null range — placeholder state before `update()` computes actual coordinates.
  - **L516–518:** JSDoc "Helper function: update." Comment for the `update()` method.
  - **L519–538:** `FibZonePaneView.prototype.update` — Core geometry computation. Resolves `p1` and `p2` screen coordinates from time/price using `resolveCoordinateFromTime` and `series.priceToCoordinate`. Maps over `this._source._options.levels` to compute each level's price via `calculateFibPrice` and its y-coordinate. Stores result in `_geometry` object with p1, p2, levels, and optionally the existing range. Also syncs back to `this._source._geometry`. Uses `Object.assign` for level objects to avoid mutation of the original level definitions.
  - **L540–545:** JSDoc "Helper function: renderer." The `renderer()` method creates and returns a new `FibZonePaneRenderer` instance, passing the source primitive and current geometry. This is the factory pattern connecting pane views to their rendering logic.
  - **L547–549:** JSDoc "Helper function: FibZonePrimitive." Comment for the primitive constructor.
  - **L550–559:** `FibZonePrimitive` constructor. Calls `PrimitiveBase.call(this)` for base initialization. Sets `_p1` and `_p2` from cloned points. Builds `_options` by normalizing the Fibonacci record with `normalizeFibRecord` and setting `draft` flag. Initializes `_geometry` to null (will be populated by PaneView). Creates `_paneViews` array with a single `FibZonePaneView` instance.
  - **L561–562:** Prototype inheritance: `FibZonePrimitive.prototype` inherits from `PrimitiveBase.prototype` via `Object.create`. Sets `constructor` back to `FibZonePrimitive` for proper instance identification.
  - **L563–568:** JSDoc "Helper function: updateAllViews." Iterates `_paneViews` and calls `update()` on each view to recalculate geometry.
  - **L569–574:** JSDoc "Helper function: paneViews." Returns the `_paneViews` array — standard accessor for the view pipeline.
  - **L576–581:** JSDoc "Helper function: setVisible." Sets the `visible` option as a boolean coercion (`!!visible`) and calls `requestUpdate()` to trigger re-rendering.
  - **L583–588:** JSDoc "Helper function: setSelected." Sets `selected` boolean option and requests update — visual highlight toggle.
  - **L589–592:** `setHovered` method (no JSDoc here). Sets `hovered` boolean and requests update — mouse-over highlight.
  - **L593–600:** JSDoc "Helper function: updatePoints." Updates `_p1` and `_p2` with cloned points and triggers `requestUpdate()` — used when dragging anchor points to new positions.
  - **L601–606:** JSDoc "Helper function: getPoints." Returns cloned copies of the two anchor points via `clonePoints` utility — prevents external mutation of internal state.
  - **L607–618:** JSDoc "Helper function: getLevelPrices." Maps over configured levels, returning objects with `id`, `value`, and computed `price` using `calculateFibPrice(this._p1, this._p2, level.value)`. Uses `this` context binding for the callback.
  - **L619–655:** JSDoc "Helper function: hitTest." Complex hit-testing logic. First calls `updateAllViews()` to ensure geometry is current. Validates geometry existence and finite coordinates. Determines `isTouch` context for threshold adjustment. Uses `distanceToFibPoint` to check proximity to p1/p2 handles (threshold: 28px touch, 12px mouse). Computes `range` from min/max x coordinates. Filters visible levels with finite y. Iterates levels to check if point is within `lineThreshold` of any level line horizontally within the range bounds. Falls through to check if point is within the overall body region (minY to maxY with threshold). Finally checks `distanceToFibSegment` for the diagonal line. Returns `{ part: 'p1'|'p2'|'body' }` for hit detection or `null`.
  - **L656:** Factory function `createFibZonePrimitive` call returning a new `FibZonePrimitive` instance — this is the exported factory for creating fib zone primitives from anchor points and record data.
  - **L657:** Closing brace for the factory function.
  - **L659–661:** JSDoc: "Builds a serialized record object representing the current state of the drawing tool for persistence."
  - **L662–694:** `buildFibZoneRecord` function. Takes `points`, `style`, `levels`, and `extendMode` parameters. Returns a plain object record with: `type: 'fibRetracement'`, `paneId: 'main'`, cloned points (slice 0..2), normalized levels, normalized style, normalized extend mode, `reverse: false`, `locked: false`, `visible: true`, `selected: false`, `goldenPocket` config (enabled:false, 0.618–0.65, amber color, "Golden Pocket" label), `oteZone` config (enabled:false, 0.62–0.79, blue color, "OTE" label), and `createdAt`/`updatedAt` timestamps using `Date.now()`. This record is suitable for persistence in a database and rehydration of the drawing.
  - **L696–698:** JSDoc "Constructor function for the drawing tool class."
  - **L699–713:** `FibZoneTool` constructor. Calls `BaseTool.call(this, 'fib', chart, series, manager)`. Initializes `_points` as empty array, `_preview` as null, `_style` with normalized defaults, `_levels` with default Fibonacci levels (0, 0.236, 0.382, 0.5, 0.618, 0.786, 1), `_extendMode` as 'none'. Binds `_handleClick` and `_handleMove` to instance. Sets `_usesNativeChartInput` based on `!manager.shouldUseDirectTouchInput()`. Conditionally subscribes to chart click and crosshair move events if using native chart input.
  - **L715–716:** Prototype inheritance for `FibZoneTool` from `BaseTool.prototype` and constructor reference.
  - **L717–723:** JSDoc "Initiates the drawing process for the tool." `startDrawing` calls base `startDrawing` then `_resetDrawingSession()` to clear previous state.
  - **L724–730:** JSDoc for `_resetDrawingSession`. Resets `_points` to empty array and calls `_removePreview()` to detach any existing preview primitive.
  - **L731–737:** JSDoc "Terminates the active drawing process." `stopDrawing` calls base method then `_resetDrawingSession()` — cleanup on tool deactivation.
  - **L738–746:** JSDoc "Removes the tool and cleans up." `_removePreview` checks if `_preview` exists, wraps `detachPrimitive` in try/catch (swallows errors), and nulls out `_preview`. The try/catch guards against detached/destroyed series.
  - **L747–752:** JSDoc for `_isSamePoint`. Compares two points by time and price equality — used to reject zero-length drawings (same anchor twice).
  - **L753–760:** JSDoc "Helper function: _startPreview." Creates a preview primitive using `createFibZonePrimitive` with both points set to the same position initially. Inline comment explains: "Draft and final drawings share the same Fib calculation path, so preview prices match the committed object." Attaches preview to series.
  - **L761–773:** JSDoc "Helper function: _completeFibZone." Completes the drawing with a `secondPoint`. Validates that first point exists, second point exists, and they're not the same point. Clones points, removes preview, builds a serialized record, and calls `_completeDrawing` with a new primitive (non-draft) and the serialized record for persistence/undo.
  - **L774–787:** JSDoc "Handles click events." `_handleClick` checks `_drawing` flag, resolves point from parameter, returns early if no valid point. On first click (empty `_points`), stores first point and starts preview. On second click, calls `_completeFibZone`.
  - **L788–796:** JSDoc "Helper function: _handleMove." `_handleMove` checks drawing state, preview existence, and single-point state. Resolves point and calls `updatePoints` on the preview primitive — live preview tracking during drawing.
  - **L797–806:** JSDoc "Removes the tool." `remove` calls `stopDrawing()` for cleanup, then conditionally unsubscribes click and crosshair move handlers if using native chart input.
  - **L808–822:** JSDoc "Registers this drawing tool with the global drawing manager." Calls `registerEnhancedDrawingTool` with: `kind: 'fib'`, `defaultLabel: 'Fibonacci Retracement'`, `requiredPointCount: 2`, `createTool` factory function, and `createPrimitiveFromRecord` factory for hydration from persisted data (extracts points array, normalizes record, creates primitive).
  - **L823–825:** Template literal closing backtick, semicolon, and closing brace — end of the module export object and file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side drawing tool module with no direct network calls.

- **Strengths:**
  - **L550–559:** Clean constructor pattern with proper `Object.assign` for options normalization, ensuring defaults are applied consistently.
  - **L622–655:** Thorough hit-testing with multiple geometric checks (handle proximity, level line proximity, body region, segment distance) and adaptive touch/mouse thresholds (L629–630) — excellent UX for mobile.
  - **L662–694:** Complete serialization record with all necessary metadata for persistence, including specialized zones (golden pocket, OTE) with their own configurations.
  - **L741–746:** Defensive try/catch on `detachPrimitive` prevents crashes from already-destroyed series references.
  - **L757–758:** Inline comment documenting design decision about preview/final sharing calculation paths — good engineering documentation.
  - **L800–806:** Proper cleanup in `remove()` method unsubscribing event handlers prevents memory leaks.
  - **L811–822:** Standard registration pattern with `createPrimitiveFromRecord` enabling hydration from persisted database records.

- **Issues, Bugs & Risks:**
  - **L625:** The `hitTest` method calls `this.updateAllViews()` which recomputes geometry on every hit test invocation. If hit testing is called frequently (e.g., every mouse move), this could cause performance degradation due to repeated geometry computation. Consider caching with a dirty flag.
  - **L640:** `geometry.levels.filter(...)` creates a new array on every hit test call. In a hot path, this generates GC pressure. Could pre-compute visible levels during `update()`.
  - **L653:** Uses `distanceToFibSegment` as a fallback for body detection, but the logic at L646–651 already checks individual level lines. If `lineThreshold` is large enough that level lines don't cover the full range, the segment fallback at L653 may produce false positives for areas between levels.
  - **L708:** `_usesNativeChartInput` logic: `!manager.shouldUseDirectTouchInput()` — the double-negative makes the code harder to reason about. If the manager's semantics change, this could break silently.
  - **L770–772:** In `_completeFibZone`, `_removePreview()` is called before building the serialized record. If `_completeDrawing` fails or the primitive creation throws, the preview is already removed with no way to recover the drawing state.
  - **L792:** `_handleMove` checks `this._preview` existence but doesn't check if `this._points.length === 1` was already validated at L792 via `this._points.length !== 1`. The guard is correct but the condition `this._points.length !== 1` on L792 would also match when `_points.length === 0` (before first click), which is fine since the preview wouldn't exist in that case.
  - **L743:** The empty catch block `catch (_error) {}` silently swallows all errors from `detachPrimitive`. While defensive, this could mask legitimate bugs (e.g., wrong series reference, permission errors).
  - **L820:** `createPrimitiveFromRecord` does not validate that `record.points` has at least 2 elements before accessing `points[0]` and `points[1]`. If a malformed record is persisted/loaded, `points[1]` would be `undefined`.

- **Recommended Changes & Improvements:**
  1. **L622–655 (hitTest caching):** Add a `_geometryDirty` flag set by `updateAllViews()` and cleared after hit test computation. Skip redundant `updateAllViews()` calls if geometry is already fresh for the current frame.
  2. **L640 (pre-compute visible levels):** Move the `filter` operation into `FibZonePaneView.update()` so `hitTest` can use the pre-computed array directly.
  3. **L770–772 (atomic completion):** Reverse the order — build the serialized record and create the primitive first, then remove the preview only after successful creation. Alternatively, wrap in a transaction-like pattern.
  4. **L820 (input validation):** Add validation: `if (!points || points.length < 2) throw new Error('FibZone requires at least 2 points')` before accessing `points[0]` and `points[1]`.
  5. **L743 (error logging):** Replace the empty catch with a conditional log: `catch (_error) { if (_error && _error.message) console.warn('[FibZone] detachPrimitive failed:', _error.message); }` to aid debugging while maintaining resilience.
  6. **L708 (readability):** Consider renaming or adding a comment explaining the inverse logic: `// Native input mode means the chart framework handles touch events rather than us.`
  7. **L757–758:** Consider adding a guard for `point` being null/undefined before creating the preview primitive, especially since `_startPreview` is called from `_handleClick` which already validates the point — but defensive programming is valuable here.


---
<!-- chunk:m18-c098 in=11061 out=5253 verified=true -->

## `src/features/chart/drawingTools/runtime/highlightBoxRuntime.ts` (Lines 1–650 of 791)

- **Purpose:** This file defines the "Highlight" drawing tool (tool id `"brush"`) as a JavaScript script string that runs inside a chart WebView powered by the Lightweight Charts library. The tool creates filled, rounded-corner boxes marking price zones over time spans (e.g., supply/demand zones). It provides a complete lifecycle: input normalization, primitive construction, canvas rendering (fill, border, label, 8 drag handles), hit-testing for touch/mouse interaction, edit-point computation for resizing, and serialization for persistence. It also exports reusable box-drawing code consumed by the Rectangle tool.

- **Why We Use It:** The Highlight tool is a core chart annotation for traders who need to visually mark price zones (supply, demand, range, session, neutral, custom). By packaging the entire tool as a self-contained script string (`highlightBoxEnhancedDrawingToolRuntime`), it can be injected into the WebView's drawing engine via `drawingTools/runtime/index.ts` and `plugins/enhancedDrawingToolsString.ts`, avoiding direct DOM coupling while leveraging shared helpers (`BaseTool`, `PrimitiveBase`, `clonePoints`, `roundRectPath`, `formatCrosshairPrice`). The normalization helpers guarantee graceful handling of corrupt or partial persisted records.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L53:** Extensive file header comment block. Explains the tool's purpose (zone marking with label like "Highlight SUPPLY 1.0850-1.0900"), how it runs inside the chart WebView, user interaction model (2-point placement, 8-handle resize, body/border drag), persisted fields (points, style, extendMode, zoneType, extendUntil, alertMetadata), and a roadmap of all functions defined below (normalizers, box builders, primitive class, tool class, registration). Notes that the Rectangle tool reuses `createHighlightBoxPrimitive`.

  - **L55–L56:** `import type { EnhancedDrawingToolRuntime } from '../types'` — Type-only import of the runtime contract interface. The tool object must conform to this shape (tool id + script text). Uses `import type` to avoid runtime cost.

  - **L58–L67:** Export declaration and JSDoc for `highlightBoxEnhancedDrawingToolRuntime`. Assigns `tool: 'brush'` (L67). The comment explains the naming quirk: the tool id is `"brush"` (not `"highlight"`) while the display name is "Highlight"; the freehand pen uses a separate id `"freehand"`.

  - **L69–L70:** Comment explaining that the `script` property below is a JavaScript template string, and that comments inside the string literal cannot exist (because they would alter the payload sent to the WebView). This is why the file-level header comment (L1–L53) serves as documentation.

  - **L71:** Beginning of the `script` template literal. All code inside backticks is the JavaScript payload injected into the chart WebView.

  - **L75–L77:** `normalizeHighlightExtendMode(value)` — Whitelist validator for extend modes. Accepts `'left'`, `'right'`, or `'both'`; returns `'none'` for anything else. Prevents invalid extension directions from being stored.

  - **L82–L84:** `normalizeHighlightLineStyle(value)` — Whitelist validator for border styles. Accepts `'dashed'` or `'dotted'`; defaults to `'solid'`. Used to map user-selected line styles into valid CSS-like dash patterns.

  - **L89–L94:** `highlightDashPattern(style, ratio)` — Converts a line style string into a `[dashLength, gapLength]` array for `ctx.setLineDash()`. `ratio` scales the pattern for device pixel ratio (DPR). Dashed = `[8*ratio, 5*ratio]`, dotted = `[2*ratio, 5*ratio]`, solid = `[]` (empty = solid line).

  - **L99–L104:** `normalizeHighlightZoneType(value)` — Whitelist validator for zone classification. Accepts six values: `'supply'`, `'demand'`, `'range'`, `'session'`, `'neutral'`, `'custom'`. Defaults to `'neutral'`.

  - **L109–L111:** `normalizeHighlightExtendUntil(value)` — Validates the extend-until field. Requires a non-empty string; defaults to `'none'`. This field likely specifies a temporal boundary (e.g., "next-session") for how far a zone box extends beyond its anchor points.

  - **L116–L140:** `normalizeHighlightStyle(style, draft)` — Comprehensive style normalizer. Fills in all missing style properties with sensible defaults:
    - `fillColor` (L119): `'rgba(41, 98, 255, 0.08)'` for draft, `'rgba(41, 98, 255, 0.15)'` for finalized — lower opacity for in-progress boxes.
    - `borderColor` (L120): `'#{2962FF}'` — blue.
    - `selectedBorderColor` (L121): `'#1D4ED8'` — darker blue for selected state.
    - `hoverBorderColor` (L122): `'#60A5FA'` — lighter blue for hover state.
    - `borderWidth` (L123): clamped to `[1, 6]`, default `1.2`.
    - `borderStyle` (L124): via `normalizeHighlightLineStyle`.
    - `opacity` (L125): clamped `[0.08, 1]`, default `0.72` for draft, `1` for finalized.
    - `cornerRadius` (L126): clamped `[0, 12]`, default `6`.
    - `showLabel` (L127): boolean, defaults `true`.
    - `label` (L128): string, default `'Highlight'`.
    - `labelPosition` (L129): whitelisted to `'topLeft'`, `'bottomLeft'`, `'topRight'`, `'bottomRight'`; default `'topLeft'`.
    - `fontSize` (L130): clamped `[9, 15]`, default `11`.
    - `labelBackgroundColor` (L131): default `'rgba(30, 64, 175, 0.92)'` — dark blue with high alpha.
    - `labelTextColor` (L132): default `'#DBEAFE'` — light blue.
    - `showPriceRange` (L133): boolean, default `true`.
    - `showHandles` (L134): boolean, default `true`.
    - `handleFillColor` (L135): default `'#FFFFFF'`.
    - `handleStrokeColor` (L136): default `'#2962FF'`.
    - `handleRadius` (L137): clamped `[3, 9]`, default `4.5`.
    - `selectedHandleRadius` (L138): clamped `[5, 12]`, default `6.5`.
    All `isFiniteNumber` checks guard against NaN, Infinity, or null values from corrupt persisted data.

  - **L145–L158:** `resolveHighlightBounds(pointA, pointB)` — Computes the bounding box from two anchor points. Uses `timeToComparableValue` to determine which point is temporally left/right (L148–L149), then takes `Math.min`/`Math.max` of prices for low/high (L150–L151). Returns `{startTime, endTime, lowPrice, highPrice}`. This is the canonical way to determine a zone's price-time extent.

  - **L163–L174:** `buildHighlightZoneMetadata(points, zoneType, extendMode)` — Builds the zone metadata object for alert system integration. Computes bounds from points (L164), then constructs an object with `type: 'highlightBox'`, normalized zoneType/extendMode, and price-time boundaries from the bounds. Used when creating the initial alert metadata for a zone.

  - **L179–L201:** `normalizeHighlightAlertMetadata(metadata, points, zoneType, extendMode)` — Preserves existing alert metadata if it's already a valid object (L181–L183, shallow-cloned via `Object.assign({}, source)`). Otherwise builds fresh metadata from scratch with 6 supported alert events: `'enter-zone'`, `'exit-zone'`, `'touch-top'`, `'touch-bottom'`, `'close-inside'`, `'close-beyond'` (L186–L192). Also stores `priceTop`, `priceBottom`, `startTime`, `endTime`, `zoneType`, `extendMode` derived from zone bounds (L194–L200).

  - **L206–L225:** `normalizeHighlightRecord(record, draft)` — Normalizes a full persisted record. Clones first 2 points (L208), normalizes zoneType/extendMode (L209–L210), then assembles the record:
    - `paneId` (L213): defaults `'main'`.
    - `style` (L214): via `normalizeHighlightStyle`.
    - `visible` (L220): uses `=== false || hidden === true` pattern, meaning only explicit `false` or `hidden: true` hides the box.
    - `draft` (L223): boolean coercion from `draft` parameter.
    - `selected`/`hovered` (L221–L222): double-negation coercion.

  - **L230–L246:** `resolveHighlightRenderBox(p1, p2, extendMode, paneWidth)` — Translates two logical points into a renderable rectangle. Applies extend modes (L236–L237): `'left'` or `'both'` stretches left to x=0; `'right'` or `'both'` stretches right to `paneWidth`. Returns `anchorLeft`/`anchorRight` as well as the extended `left`/`right` (L243–L244). Enforces minimum 1-pixel width/height to avoid zero-size rectangles (L240, L242).

  - **L251–L261:** `drawHighlightHandle(ctx, x, y, radius, fill, stroke, ratio, selected)` — Draws a single circular resize handle. Uses `ctx.arc` for a circle, fills with `stroke` color when selected (inverted colors for visual feedback, L255), white stroke when selected for contrast (L257), normal stroke otherwise. Line width scales with ratio. Uses `save()`/`restore()` to isolate canvas state.

  - **L266–L273:** `distanceToHighlightPoint(a, b)` — Euclidean distance between two coordinate objects. Guards against null/undefined/non-finite inputs by returning `POSITIVE_INFINITY` (L268), ensuring callers always get a numeric result.

  - **L278–L290:** `buildHighlightLabel(source)` — Constructs the label text string. Conditionally includes: style label (L282), zone type uppercased if not 'neutral'/'custom' (L283), price range if `showPriceRange` is true and series exists (L284–L287). Uses `formatCrosshairPrice` for proper decimal formatting. Joins parts with spaces (L289).

  - **L295–L432:** `createHighlightBoxPrimitive(pointA, pointB, record, draft)` — Factory function for the chart primitive. Defines `HighlightBoxPaneRenderer` (L299–L302), `HighlightBoxPaneView` (L385–L388), and `HighlightBoxPrimitive` (L417–L432):
    - Constructor (L417–L432): Clones anchor points, normalizes the record, conditionally overrides type to `'rectangle'` for Rectangle tool reuse (L423–L426), clears `alertMetadata` for rectangles (L425), wraps in `Object.assign` with draft flag (L427–L429). Creates a single pane view (L431).

  - **L434–L435:** Prototype chain setup: `HighlightBoxPrimitive.prototype = Object.create(PrimitiveBase.prototype)` and `constructor` assignment. Standard prototypal inheritance pattern for the Lightweight Charts primitive API.

  - **L439–L441:** `updateAllViews` — Iterates pane views and calls `update()` on each. Standard chart primitive lifecycle method.

  - **L445–L447:** `paneViews` — Returns the pane views array for the chart to render.

  - **L451–L454:** `setVisible(visible)` — Sets visibility and triggers redraw via `requestUpdate()`.

  - **L458–L461:** `setSelected(selected)` — Sets selection state and triggers redraw. Selection changes border color, handle radius, and handle fill color.

  - **L465–L468:** `setHovered(hovered)` — Sets hover state and triggers redraw.

  - **L472–L487:** `updatePoints(pointA, pointB)` — Updates anchor points and recalculates alert metadata. For `highlightBox` type, clones existing metadata if valid, or creates new metadata (L477–L479), then updates `priceTop`, `priceBottom`, `startTime`, `endTime` from recalculated bounds (L480–L483). Triggers redraw (L486).

  - **L488–L495:** `getSerializableState()` — Returns serializable alert metadata for persistence. Only for `highlightBox` type with existing metadata. Uses `cloneSerializable` to deep-clone.

  - **L499–L501:** `getPoints()` — Returns cloned points for external consumers.

  - **L505–L507:** `getLogicalBounds()` — Returns logical bounding box via `resolveHighlightBounds`.

  - **L511–L533:** `getHandleCoordinates()` — Computes all 8 handle positions from the geometry. Handles are: 4 corners (`top-left`, `top-right`, `bottom-left`, `bottom-right`) and 4 side midpoints (`top`, `bottom`, `left`, `right`). Guards against invalid geometry (L514–L516). Each handle has a `part` string identifier and `x`/`y` coordinates (L523–L532).

  - **L537–L561:** `getGeometry()` — Returns geometry including `p1`, `p2`, `anchorRect`, and `visibleRect`. The `visibleRect` may differ from `anchorRect` when extend modes stretch the box to pane edges (L544). Guards against invalid geometry (L540–L542).

  - **L565–L606:** `hitTest(point, context)` — Touch/mouse hit detection. Three-tier detection:
    1. Handle hit test (L588–L594): checks all 8 handles against the point, with a dynamic threshold that shrinks for small boxes (L583–L585).
    2. Border hit test (L602): within `edgeThreshold` of any box edge.
    3. Body hit test (L603): inside the box but not near edges.
    Touch thresholds are larger than mouse (L572–L573): handles at 28px/12px, edges at 14px/7px. Returns `{part: 'top-left'}` / `{part: 'border'}` / `{part: 'body'}` etc.

  - **L610–L631:** `buildEditPoints(part, originalPoints, startPoint, editPoint)` — Computes new points when dragging a handle. Maps part names to indices (L616–L619) based on temporal and price ordering. Uses helper `applyTimeMetadata` (L620–L625) to copy time, timestamp, and dataIndex properties. Returns updated point clones or `null` for body/border drags (L612).

  - **L632:** `return new HighlightBoxPrimitive(pointA, pointB, record, draft)` — Final construction of the primitive, returned to the chart engine.

  - **L638–L650:** `buildHighlightBoxRecord(points, style, extendMode, zoneType, extendUntil, alertMetadata)` — Builds the persistable record. Normalizes extendMode, zoneType, clones first 2 points (L642), normalizes style without draft (L647), and normalizes extendUntil (L650). This function continues beyond line 650 (cut off in this slice).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file runs entirely inside the WebView as client-side drawing code. It does not make HTTP requests or establish WebSocket connections.

- **Strengths:**
  - **Defensive normalization pattern** (L75–L140, L206–L225): Every input field is validated with whitelist checks, `isFiniteNumber` guards, and clamping to safe ranges, making the system resilient to corrupt persisted data.
  - **DPR-aware rendering** (L313–L314, L321–L324, L336, L340, L347–L348, L361–L362): All pixel coordinates are multiplied by `horizontalPixelRatio`/`verticalPixelRatio` for crisp rendering on high-DPI screens.
  - **Comprehensive hit-test system** (L565–L606): Touch-adaptive thresholds (28px vs 12px) ensure usability on mobile devices while maintaining precision on desktop.
  - **Alert metadata integration** (L179–L201, L472–L487): Alert metadata is built from zone geometry and updated on point changes, enabling price alert triggers tied to zone boundaries.
  - **Clean inheritance pattern** (L434–L435, L418): `HighlightBoxPrimitive` properly inherits from `PrimitiveBase`, integrating with the Lightweight Charts plugin API.
  - **Reusable for Rectangle tool** (L423–L426): The `createHighlightBoxPrimitive` factory conditionally overrides the type to `'rectangle'`, allowing Rectangle tool reuse without duplicating code.
  - **Canvas state isolation** (L252, L260, L329, L378): All drawing operations use `ctx.save()`/`ctx.restore()` to prevent state leakage between renderers.

- **Issues, Bugs & Risks:**
  - **L148–L149:** `resolveHighlightBounds` assumes `pointA` and `pointB` are always valid objects. If either is null/undefined, `timeA`/`timeB` will be null, and the comparison `timeA > timeB` (L148) will produce unexpected results. No guard exists before L150 where `pointA.price` and `pointB.price` are accessed.
  - **L164:** `buildHighlightZoneMetadata` guards with `points && points.length >= 2` but L180 in `normalizeHighlightAlertMetadata` has redundant checks: `metadata && typeof metadata === 'object'` is tested twice (L180 and L181), creating confusing control flow. The first check on L180 assigns `source`, the second on L181 returns early. If `metadata` is falsy, `source` becomes `{}` and then L181's condition is false, falling through to build from scratch — this works but is unnecessarily convoluted.
  - **L220:** `visible` logic `source.visible === false || source.hidden === true ? false : true` means a record with `visible: 0` (falsy but not `=== false`) would result in `visible: true`. This could be intentional strictness but may cause bugs if upstream code sends non-boolean falsy values.
  - **L315–L316:** `paneWidth` and `paneHeight` fallback calculations use `Math.max(geometry.p1.x, geometry.p2.x, 1)` — this means if `bitmapSize` is missing, the pane width is the max of the two x coordinates, which may be far smaller than the actual chart width. This could cause the box to be clipped incorrectly.
  - **L346:** `shouldRenderObjectDescriptions(source)` is called but not defined in this slice. If this function is not available in the shared helpers, the label will silently fail to render.
  - **L349:** Font is hardcoded as `'700 ' + fontSize + 'px Arial'` — Arial may not be available in all WebView environments (e.g., some Android configurations). Consider using a web-safe fallback like `'Arial, sans-serif'`.
  - **L370:** Handle visibility condition includes `source._options.draft` — draft boxes show handles even when `showHandles` is false. This means draft boxes always show handles regardless of style preference, which may be intentional for editing but could confuse users who explicitly disabled handles.
  - **L612:** `buildEditPoints` returns `null` for `'body'` or `'border'` parts, meaning moving the entire box (body drag) is not supported through this method. The engine must handle body/border movement separately, which could lead to inconsistent behavior if the engine expects `buildEditPoints` to handle all part types.
  - **L638–L650 (incomplete):** The `buildHighlightBoxRecord` function is cut off at line 650. The `now = Date.now()` variable on L639 is assigned but not yet used in the visible portion — it likely sets a `createdAt` or `updatedAt` timestamp in the remainder of the file.

- **Recommended Changes & Improvements:**
  - Add null-safety guards in `resolveHighlightBounds` (L145) before accessing `pointA.time` and `pointB.time`, or document that callers must always provide valid point objects.
  - Simplify the redundant metadata check in `normalizeHighlightAlertMetadata` (L179–L183) to a single `typeof` check.
  - Use `'Arial, Helvetica, sans-serif'` as the font fallback string on L349 for cross-platform WebView compatibility.
  - Add a comment at L220 explaining why `=== false` strict comparison is used instead of falsy check for the `visible` field.
  - Consider adding error logging or a fallback in `buildHighlightLabel` (L287) if `formatCrosshairPrice` is unavailable, to prevent label rendering failures in edge cases.
  - Add JSDoc or inline documentation for the `shouldRenderObjectDescriptions` dependency (L346) to clarify when labels are visible.


---
<!-- chunk:m18-c100 in=2654 out=1840 verified=true -->

## `src/features/chart/drawingTools/runtime/index.ts` (Lines 1–118 of 118)

- **Purpose:** This is the barrel/aggregator module for all enhanced drawing tool runtime scripts used inside the chart WebView. It collects every individual tool's runtime entry (tool ID + script text), re-exports them for the rest of the app, assembles them into an ordered array, and concatenates all scripts into a single JavaScript text string (`ENHANCED_DRAWING_TOOLS_RUNTIME_JS`) that is injected into the Lightweight Charts WebView's drawing engine. This enables the chart to register and instantiate drawing tools (trend lines, Fibonacci zones, Elliott Waves, pitchforks, etc.) when a user selects a tool.

- **Why We Use It:** The chart rendering happens inside a WebView (a sandboxed browser context), not in the React Native app process. The drawing engine inside that WebView needs all tool registration scripts concatenated into one executable string. This file serves as the single source of truth for the ordered collection of tool scripts, ensuring consistent join order and providing both individual named exports (for selective consumption by the app's tool-picker UI) and a pre-joined string (for bulk injection into the chart engine). The pattern exists because Lightweight Charts does not natively support custom drawing tools — this custom runtime layer bridges that gap.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Block comment serving as file-level documentation. Explains that this file collects chart-side code for every drawing tool, that each runtime file holds one tool's script as text, that scripts run inside the chart WebView (using Lightweight Charts library), and that this file imports/re-exports every tool runtime, lists them in a fixed order array, and joins all scripts into one text. It also references `plugins/enhancedDrawingToolsString.ts` as a downstream consumer that pastes the joined text into the chart drawing engine after shared helpers.
  - **L15–43:** Import section. Line 16 imports the `EnhancedDrawingToolRuntime` type from `../types`, establishing the contract shape (tool id + script). Lines 17–43 import 27 individual runtime entries from sibling files, each representing a distinct drawing tool: `arrowMarker`, `crosshair`, `ellipse`, `elliottWave`, `extendedLine`, `fibExtension`, `fibZone`, `freehandBrush`, `gannFan`, `highlightBox`, `horizontalLine`, `horizontalRay`, `longPosition`, `measureRange`, `parallelChannel`, `patternPath`, `pitchfork`, `ray`, `rectangle`, `regressionChannel`, `shortPosition`, `sticker`, `textLabel`, `textLevel`, `trendLine`, `verticalLine`, `xabcd`. Imports are alphabetically sorted by tool name for maintainability.
  - **L45–72:** Re-export block. All 27 runtime entries are re-exported using named re-exports so that other modules in the app (e.g., tool-picker UI components, drawing tools index) can access individual tool definitions without importing from the runtime subdirectory directly. This creates a clean public API for the drawing tools module.
  - **L74–78:** JSDoc comment for the `ENHANCED_DRAWING_TOOL_RUNTIMES` constant. Explicitly states that order matters because scripts may depend on each other's helpers (e.g., `extendedLine` uses `trendLine`'s drawing code) and that all scripts end up concatenated in one WebView script context.
  - **L79–107:** The `ENHANCED_DRAWING_TOOL_RUNTIMES` array definition, typed as `EnhancedDrawingToolRuntime[]`. Contains all 27 tools in a deliberate execution order: `crosshair` first (likely a base/primitive), then `trendLine`, `arrowMarker`, then line/ray/vertical tools, then Fibonacci tools, then geometric shapes, then text labels, then pattern/path tools, then position tools, then analytical tools (pitchfork, Gann fan, regression channel, Elliott wave, XABCD), then `sticker` and `measureRange`. The order appears to be: basic primitives → extended derivatives → complex analytical tools → utility tools.
  - **L109–111:** JSDoc comment for `ENHANCED_DRAWING_TOOLS_RUNTIME_JS`. Describes the constant as all tool scripts joined into one text, one after another.
  - **L112–117:** The `ENHANCED_DRAWING_TOOLS_RUNTIME_JS` constant definition. It maps each runtime to its `.script` property, filters out empty scripts (with an inline comment noting the crosshair has none), and joins them with newline separators. This produces the final concatenated JavaScript text string consumed by the chart drawing engine's injection mechanism.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is purely a client-side aggregation of static script text strings. No network calls, WebSocket events, or backend interactions occur here.

- **Strengths:**
  - **L1–13:** Excellent documentation explaining the WebView injection architecture and the relationship to `plugins/enhancedDrawingToolsString.ts`, making the module's purpose clear to future developers.
  - **L17–43:** Imports are alphabetically sorted, improving maintainability and discoverability.
  - **L79–107:** Deliberate ordering with documentation explaining cross-tool dependencies (L75–77), which is critical since scripts are concatenated and may reference each other's helpers.
  - **L116:** The `trim().length > 0` filter correctly guards against empty scripts that could produce syntax errors when concatenated (e.g., the crosshair intentionally has no script).
  - **L45–72:** Complete re-export block allows selective consumption by upstream modules without deep imports into the runtime directory.

- **Issues, Bugs & Risks:**
  - **L79 vs L72:** The array on line 79 contains `xabcdEnhancedDrawingToolRuntime` but it is **not** re-exported in lines 45–72. This means if a consumer tries to import `xabcdEnhancedDrawingToolRuntime` from this barrel file, it will fail. The re-export block is missing the `xabcd` entry. This is a **bug** — the array includes a tool that cannot be individually imported from this module.
  - **L112–117 (concatenation strategy risk):** Joining all scripts with `'\n'` means that if any individual script uses top-level `const` or `class` declarations without proper scoping (e.g., without an IIFE wrapper), name collisions could occur across tools at runtime in the WebView. The file comment acknowledges cross-tool dependencies but doesn't address namespace collision prevention.
  - **L79–107 (ordering fragility):** If any tool script depends on another being defined first (as stated in L75–77), the ordering is implicit and fragile. Adding a new tool or reordering could break dependent tools silently.
  - **L79–107 (missing tools vs imports):** The imports include 27 tools but the array only contains 27 entries. However, if the crosshair (L80) has no script (filtered at L116), then its inclusion in the array is harmless but potentially confusing — the array advertises a tool that produces no output script.

- **Recommended Changes & Improvements:**
  - **Add missing re-export:** Line 72 should include `export { xabcdEnhancedDrawingToolRuntime } from './xabcdRuntime';` to match the array membership, unless this is intentionally omitted (which would suggest the array shouldn't contain it either).
  - **Document ordering contract explicitly:** Instead of an informal comment about ordering, consider defining an explicit dependency graph or using a registry pattern where tools declare their dependencies, enabling automated order validation at build time.
  - **Add runtime validation:** Consider adding a build-time or startup-time check that validates all imported runtimes are included in the `ENHANCED_DRAWING_TOOL_RUNTIMES` array and vice versa, catching drift between imports and the assembled list.
  - **Namespace safety:** Document whether each individual script is expected to be wrapped in an IIFE or uses unique variable names to prevent collisions when concatenated. If not, this is a latent runtime bug risk.
  - **Consider frozen array:** Use `Object.freeze()` on `ENHANCED_DRAWING_TOOL_RUNTIMES` to prevent accidental mutation of the tool ordering at runtime, since order correctness is critical.


---
<!-- chunk:m18-c102 in=0 out=0 verified=true -->

## `src/features/chart/drawingTools/runtime/measureRangeRuntime.ts` (Lines 1–140 of 140)

- **Purpose:** This file defines the "Scale" (measure) drawing tool for RTX5's chart system. It is a measure tool that displays a light grey box between two user-placed points, with a label showing the price change, percentage, bar count, and duration between those two points. The file exports a single `EnhancedDrawingToolRuntime` object containing the tool identifier (`'measure'`) and an inline JavaScript script string that runs inside the chart's WebView environment. The tool requires exactly 2 points to create a measurement box.

- **Why We Use It:** This is a fundamental user-facing drawing tool in the RTX5 trading terminal. Users need to measure price movement between two points to analyze trends, support/resistance levels, and trade setups. The measure tool provides quantitative context (price delta, percentage change, bar count, time duration) that helps traders understand the magnitude of price moves. It's collected by `drawingTools/runtime/index.ts` and pasted into the drawing engine via `plugins/enhancedDrawingToolsString.ts`, running inside the chart WebView rather than the app's main runtime for performance isolation and reuse of the Lightweight Charts library's drawing primitives.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L30:** File header comment block explaining the purpose of the measure tool, how it integrates into the chart WebView system, and documenting all helper functions in the script. Comments describe: the tool displays price change between two points, uses the shared BoxTool pattern, requires 2 taps, and saves points plus box style. Lists all major parts: `formatMeasurePercent`, `formatMeasureBars`, `formatMeasureLabel`, `normalizeMeasureRangeStyle`, and `registerEnhancedDrawingTool`.
  - **L32–L33:** Type import statement importing `EnhancedDrawingToolRuntime` type from `'../types'`. This establishes the contract for what properties the exported runtime object must have.
  - **L35–L38:** JSDoc comment explaining this is a script for the measure ("Scale") drawing tool that runs inside the chart WebView, not in the app itself.
  - **L39–L41:** Export statement creating `measureRangeEnhancedDrawingToolRuntime` constant typed as `EnhancedDrawingToolRuntime`. Sets the tool identifier to `'measure'`.


---
<!-- chunk:m18-c103 in=9725 out=2484 verified=true -->

## `src/features/chart/drawingTools/runtime/parallelChannelRuntime.ts` (Lines 1–567 of 567)

- **Purpose:** This file defines the "Parallel Channel" enhanced drawing tool for an RTX5 charting system. It exports a runtime descriptor containing a JavaScript script string that executes inside a chart WebView. The tool allows traders to place two parallel lines (with optional fill and midline) to visually mark a price channel. It manages point placement (3 taps), rendering (via Lightweight Charts canvas primitives), hit-testing for editing, and serialization for persistence.

- **Why We Use It:** This pattern encapsulates drawing logic into self-contained script strings injected into the chart rendering engine. This separation allows the drawing tools to run in the same context as the chart library (Lightweight Charts), enabling direct access to canvas APIs and coordinate systems while keeping the tool logic modular and dynamically registerable. It serves as the definitive implementation for visualizing trend channels on price charts.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–46:** File header comment block describing the tool's purpose (Parallel Channel), placement logic (3 taps), and architecture (script string inside `EnhancedDrawingToolRuntime`).
  - **L48:** Imports `EnhancedDrawingToolRuntime` type, ensuring the exported object matches the expected contract for tool registration.
  - **L54–59:** Defines the export `parallelChannelEnhancedDrawingToolRuntime` object with `tool: 'parallelChannel'` and the `script` property containing the JavaScript implementation as a template literal string.
  - **L60–83:** Defines `normalizeParallelChannelStyle(style, draft)`. This function provides safe default values for style properties (colors, line widths, opacity) using ternary checks for type safety. It defaults to a teal color scheme (`#14B8A6`) and sets logical boundaries for numeric values (e.g., `lineWidth` clamped 1-5).
  - **L85–90:** Defines `normalizeParallelChannelExtendMode(value)`. Validates the extension mode string, allowing `'none'`, `'left'`, `'both'`, or defaulting to `'right'`.
  - **L92–100:** Defines `parallelChannelDashPattern(style, ratio)`. Converts style strings (`'dashed'`, `'dotted'`) into canvas `setLineDash` arrays scaled by the pixel ratio.
  - **L102–112:** Defines `pointOnChannelLineAtX(a, b, x)`. Calculates a point on the line segment between `a` and `b` at a specific X coordinate, handling vertical lines as a special case.
  - **L114–172:** Defines `resolveParallelChannelSegments(c1, c2, c3, paneWidth, paneHeight, extendMode)`. This is the core geometry engine. It calculates the actual screen coordinates for the base line, parallel line, midline, and fill polygon based on the 3 anchor points and extension settings. It handles vertical lines separately and applies logic to extend lines to pane edges (`'left'`, `'right'`, `'both'`).
  - **L174–181:** Defines `drawParallelChannelLine(ctx, line, ratioX, ratioY)`. Helper to draw a line segment on the canvas context, applying X/Y scaling ratios.
  - **L183–193:** Defines `distanceToParallelChannelPoint(a, b)`. Calculates Euclidean distance between two points, returning infinity if coordinates are invalid.
  - **L195–210:** Defines `distanceToParallelChannelSegment(point, a, b)`. Calculates distance from a point to a line segment using projection clamped between 0 and 1.
  - **L212–226:** Defines `pointInParallelChannelPolygon(point, polygon)`. Standard Ray Casting algorithm to determine if a coordinate lies inside the polygon defined by the channel corners.
  - **L228–238:** Defines `ParallelChannelPaneRenderer` constructor, storing source data and geometry.
  - **L240–315:** Defines `ParallelChannelPaneRenderer.prototype.draw`. This is the rendering logic executed on the canvas.
    - **L246:** Guard clause to prevent drawing if source visibility is false or geometry is missing.
    - **L247–314:** Uses `useBitmapCoordinateSpace`.
    - **L264–277:** Draws the filled area between lines if `showFill` is true, using `globalAlpha`.
    - **L279–289:** Draws the primary lines. Color depends on `selected`/`hovered` state. Applies dash patterns.
    - **L291–298:** Draws the midline if `showMidline` is true.
    - **L301–312:** Draws anchor points (handles) if selected, hovered, or explicitly shown.
  - **L317–323:** Defines `ParallelChannelPaneView` constructor.
  - **L325–337:** Defines `ParallelChannelPaneView.prototype.update`. Converts data points (Time/Price) to screen coordinates (`x`/`y`) using `resolveCoordinateFromTime` and `priceToCoordinate`.
  - **L339–344:** Defines `ParallelChannelPaneView.prototype.renderer`, returning a new renderer instance.
  - **L346–365:** Defines `ParallelChannelPrimitive` constructor. Initializes primitive state (`_p1`, `_p2`, `_p3`) and options (`draft`, `visible`, `style`).
  - **L367–368:** Sets up prototype chain inheritance from `PrimitiveBase`.
  - **L369–416:** Standard primitive methods: `updateAllViews`, `paneViews`, `setVisible`, `setSelected`, `setHovered`, `updatePoints`, `getPoints`. These manage the state and trigger redraws.
  - **L417–423:** Defines `getGeometry`, forcing a view update and returning current geometry data.
  - **L424–460:** Defines `hitTest(point, context)`.
    - **L430:** Checks validity of geometry.
    - **L433–449:** Checks proximity to handle points (`p1`, `p2`, `p3`) using defined thresholds (larger for touch).
    - **L453–459:** Checks proximity to line segments or inside the polygon to identify the "body" of the channel for selection.
  - **L461–472:** Defines `buildEditPoints`. Logic to update specific points (`p1`, `p2`, `p3`) based on user drag interaction.
  - **L473:** Returns a new `ParallelChannelPrimitive` instance.
  - **L476–493:** Defines `buildParallelChannelRecord`. Creates a serializable object structure for persisting the drawing, including a timestamp (`createdAt`, `updatedAt`).
  - **L495–508:** Defines `ParallelChannelTool` constructor. Inherits `BaseTool`, initializes state, and binds click handler. Checks `shouldUseDirectTouchInput` to decide event subscription strategy.
  - **L510–511:** Prototype chain setup for `ParallelChannelTool`.
  - **L512–518:** Defines `startDrawing`, resetting the tool state.
  - **L519–525:** Defines `stopDrawing`, cleaning up state.
  - **L526–539:** Defines `_handleClick`. Logic for the 3-tap interaction model:
    - **L533:** Pushes clicked point to `_points`.
    - **L534–538:** Once 3 points are collected, builds the record and calls `_completeDrawing`.
  - **L540–548:** Defines `remove`, cleaning up event listeners (`unsubscribeClick`).
  - **L550–564:** Calls `registerEnhancedDrawingTool`. Registers the `'parallelChannel'` tool, mapping `createTool` to `ParallelChannelTool` and `createPrimitiveFromRecord` for loading saved drawings.
  - **L565–567:** Closes the script template literal and the runtime object export.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. (Note: This file constructs a record object via `buildParallelChannelRecord` that is presumably sent to a backend, but the network call is not present here).

- **Strengths:**
  - **Defensive Geometry Calculation (L117-172):** `resolveParallelChannelSegments` robustly handles vertical line cases and edge extension logic, preventing NaN coordinates which are common in charting math.
  - **Touch Optimization (L433-435):** `hitTest` explicitly checks `context.isTouch` to apply larger interaction thresholds (28px vs 12px), significantly improving usability on mobile devices.
  - **Style Safety (L64-83):** `normalizeParallelChannelStyle` enforces strict types and value ranges, preventing canvas corruption from invalid style data.
  - **Clear Separation of Concerns:** Logic is nicely split between geometric calculation (`resolve...`), rendering (`draw...`), and interaction logic (`hitTest`, `_handleClick`).

- **Issues, Bugs & Risks:**
  - **Script Injection Risk (L565):** The entire tool implementation is stored as a JavaScript string inside `script`. If this string is concatenated with other tools or loaded via `eval`/`new Function` in the WebView, and if any part of the input data can influence the string construction, this is a high-severity security risk.
  - **Redundant Geometry Calculation (L453):** `hitTest` calls `resolveParallelChannelSegments` every time. Since `hitTest` can be called frequently (e.g., on mouse move), this might be computationally expensive if the geometry hasn't changed. It would be better to cache the channel geometry.
  - **Magic Numbers (L97, L434):** Hardcoded thresholds like `8 * px` for dashes and `28` for touch handles might need adjustment based on specific DPI requirements or accessibility guidelines.
  - **Missing Preview Logic (L14):** The header notes "There is no preview while placing." While documented, this might be a UX gap compared to other drawing tools that show lines as you click.

- **Recommended Changes & Improvements:**
  - **Cache Geometry in `hitTest`:** Calculate the channel geometry once in `updateAllViews` (which is already called at L428) and store it in `this._geometry.channel`. Use this cached channel in `hitTest` instead of recalculating it.
  - **Implement Preview:** Update the `_handleClick` logic to temporarily store the first point and render a temporary line if possible, to provide visual feedback during placement.
  - **Extract Constants:** Move magic numbers (dash patterns, thresholds) to a configuration object at the top of the script for easier tuning.
  - **Verify Script Context:** Ensure the WebView environment strictly sanitizes the inputs if this runtime object is ever constructed dynamically from user input (unlikely here, but good practice).


---
<!-- chunk:m18-c120 in=7132 out=2997 verified=true -->

## `src/features/chart/liveChartSync.ts` (Lines 1–470 of 470)

- **Purpose:** This file provides helper utilities for synchronizing chart data in the RTX5 mobile trading terminal. It determines how a chart should be updated when new candle data arrives (noop, incremental, or full reload) by comparing lightweight "snapshots" of candle lists rather than re-sending all data. It also detects gaps in candle series where data is missing between consecutive bars, which is critical for maintaining accurate visual representation in the chart WebView. The module is consumed by `ChartScreen.native.tsx` and `ChartScreen.web.tsx`.

- **Why We Use It:** In a trading terminal, sending the entire candle list on every WebSocket update is prohibitively expensive for bandwidth and rendering performance. This file enables efficient delta-based updates by computing compact signatures of candle series and determining whether only the tail needs updating (`incremental`) or a full re-render is required (`full_reload`). It prevents chart flickering and reduces WebView message overhead. The gap detection is essential for displaying warning indicators when data feeds are incomplete or stale, which directly impacts trading decisions.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L20:** File header comment block documenting the purpose of the module: deciding chart update modes when candles arrive, defining candle/gap terminology, explaining the snapshot comparison strategy, listing the main pieces (types, viewport reset checks, signature builders, gap helpers, snapshot/sync functions), noting consumers (`ChartScreen.native.tsx`, `ChartScreen.web.tsx`), and pointing to the timeframe math source (`domain/candles/core/timeframeUtils`).

  - **L22–L30:** Imports timeframe helper functions from `../../domain/candles/core/timeframeUtils`: `getBucketGapCount` (count bars between two times), `getBucketStart` (find step start for alignment), `getExpectedNextCandleTime` (calculate expected next candle timestamp), `getTimeframeSeconds` (get step length in seconds), and `normalizeTimeframe` (clean up timeframe name). These provide canonical time arithmetic that prevents drift from the system's single source of truth.

  - **L32–L45:** Export type `RenderableChartCandle` defines the shape of one candle ready to draw: required fields `time` (Unix seconds), `open`, `high`, `low`, `close` prices; optional fields `volume`, `tickVolume`, `realVolume`, and `closed` flag. The `closed` flag distinguishes finalized candles from in-progress ones.

  - **L47–L58:** Export type `ChartSeriesSnapshot` is a compact summary of a candle list for cheap comparison: `length`, `firstTime`, `lastTime` (nullable Unix seconds), plus signature strings `lastSignature`, `previousLastSignature`, and `tailWithoutLastSignature` for detecting changes without comparing entire arrays.

  - **L60–L63:** Export type `ChartSeriesUpdateMode` is a union of three literal strings: `'noop'` (nothing changed), `'incremental'` (only last candle changed or one added), `'full_reload'` (anything else requires full redraw).

  - **L65–L79:** Export type `ChartCandleGap` represents a missing data region: `fromTime` (last candle before gap), `expectedTime` (where next candle should be), `toTime` (next real candle or "now"), `missingSeconds`, `missingBars` (whole-bar count, >=1 when gap exists), and `label` (human-readable string like "3 bars"). Comment explains the bar count semantics.

  - **L81–L91:** Export constant `EMPTY_CHART_SERIES_SNAPSHOT` is the canonical empty snapshot used when candle lists have zero entries. All fields are zeroed: `length: 0`, `firstTime: null`, `lastTime: null`, all signature strings are empty strings.

  - **L93–L106:** Export function `shouldResetViewportForClosedMarketClamp` returns true when market is closed AND both snapshots have non-null `lastTime` AND `next.lastTime < previous.lastTime`. Comment explains this detects when candle lists are "cut back" (newer candles removed) and the viewport should reset rather than pointing past available data. This handles data truncation scenarios.

  - **L108–L126:** Export function `shouldResetViewportForHistorylessBootstrap` returns true when a "drawn without history" pending context exists AND matches current context AND both snapshots have candles AND `nextHasHistoryCandles` is true. Comment explains this handles the case where chart was initially drawn with only live candles (no history), then real history arrives — the viewport should reset to show full history. Lines 120-126 contain the logic checking all five conditions with AND operators.

  - **L128–L136:** Private function `buildCandleSignature` converts one candle to a comparison string. Line 131-133 returns empty string for undefined candles (edge case: list too short). Line 135 concatenates all fields with colons: `time:open:high:low:close:volume:tickVolume:realVolume`, using nullish coalescing (`??`) to default `volume` to 0 and leave `tickVolume`/`realVolume` as empty strings when absent. This signature is used for change detection.

  - **L138–L174:** Private function `isCandleAlignedToTimeframe` checks if a candle's time aligns to the timeframe's bucket boundaries. Lines 140-144 comment explains the delegation pattern: calendar timeframes use `getBucketStart` for date arithmetic, while others use modulo. Lines 150-152 return false for non-finite or negative times. Lines 154-168 handle D1/W1/MN using `getBucketStart` (with special case for time=0 at epoch). Lines 171-173 handle other timeframes using modulo arithmetic (`time % intervalSeconds === 0`).

  - **L176–L239:** Export function `formatCandleGapForTimeframe` formats a gap as bars/time for a given timeframe. Lines 178-189 explain the function returns missing bar counts and labels that vary by timeframe (M5 gap of 5min = 1 bar vs M1 gap = 5 bars). Lines 196-198 sanitize inputs: floor finite values, clamp to non-negative, ensure `safeTo >= safeFrom`. Lines 201-203 return "0s" label for zero gaps. Line 206 calls `getBucketGapCount` for bar count. Lines 209-215 return time-only label when `missingBars === 0` (sub-bar gap). Lines 218-238 build labels like "1 bar", "3 bars", "3 bars (17m 0s)" depending on whether gap is a clean multiple (exact) or has residual seconds.

  - **L241–L270:** Export function `formatCandleGapDuration` converts seconds to human-readable duration string. Lines 246-251 split seconds into days, hours, minutes, remaining seconds. Lines 255-269 conditionally build parts array: days shown if >0, hours shown if >0 OR parts already non-empty, minutes shown if >0 OR parts already non-empty, seconds always shown. Returns space-joined string like "1d 2h 5m 0s". Comment at lines 242-244 explains the "skip leading zeros" behavior.

  - **L272–L387:** Export function `resolveLatestCandleGap` finds the most recent gap in a candle series. Lines 273-275 document the signature: returns gap or null. Lines 283-297 filter candles with finite times, track whether sorted, build `sortedCandles` array. Lines 300-302 sort by time if not already sorted. Lines 305-307 return null for empty arrays. Lines 309-322 check bucket alignment guard: if last candle isn't aligned to requested timeframe (transient state during timeframe switch), return null to suppress false gaps. Lines 324-329 also check second-to-last candle alignment. Lines 332-334 return null if fewer than 2 candles. Line 337 extract optional `nowSeconds` from options. Lines 340-357 check gap from last candle to "now" when `nowSeconds > 0`: calculate expected time, compare, format gap if `missingBars >= 1`. Lines 361-383 walk backward through candle pairs to find most recent in-between gap, returning first gap with `missingBars >= 1`. Lines 386 return null if no gap found.

  - **L389–L417:** Export function `buildChartSeriesSnapshot` builds a comparison snapshot from a candle array with optional `tailSize` (default 12). Lines 398-400 return `EMPTY_CHART_SERIES_SNAPSHOT` for empty arrays. Lines 403-406 extract first candle, last candle, previous-last candle, and `tailWithoutLast` slice (last N candles excluding the final one). Lines 409-416 return snapshot object with length, first/last times, signatures from `buildCandleSignature`, and pipe-joined tail signatures.

  - **L419–L469:** Export function `getChartSeriesUpdateMode` compares previous and next snapshots to determine update strategy. Line 427-429: empty next returns 'noop'. Line 432-434: empty previous returns 'full_reload'. Lines 437-439: different `firstTime` returns 'full_reload' (history loaded). Lines 442-444: candles removed or >1 added returns 'full_reload'. Lines 447-449: exactly one candle added returns 'incremental' only if `previousLastSignature` matches, else 'full_reload'. Lines 452-457: same length, same last signature, same tail returns 'noop'. Lines 460-465: same lastTime and tail but different lastSignature returns 'incremental' (forming candle updated). Line 468: anything else returns 'full_reload'.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure computation module with no network calls.

- **Strengths:**
  - Lines 128-136: Defensive `buildCandleSignature` handles undefined candles gracefully with early return.
  - Lines 145-174: `isCandleAlignedToTimeframe` correctly handles edge cases (non-finite times, time=0 epoch, calendar vs modulo timeframes).
  - Lines 196-198: `formatCandleGapForTimeframe` sanitizes all inputs with `Math.max(0, ...)` and `Number.isFinite` checks.
  - Lines 309-322: Bucket alignment guard prevents false gap detection during timeframe transitions, documented with clear rationale.
  - Lines 361-383: Bidirectional gap scan (last-to-now first, then backward through pairs) ensures most recent gap is found.
  - Lines 419-469: `getChartSeriesUpdateMode` uses exhaustive comparison logic with proper fallback to 'full_reload' for unrecognized patterns.

- **Issues, Bugs & Risks:**
  - **L135:** The signature concatenation uses `??` (nullish coalescing) for `volume` but raw `??` semantics may mask bugs if volume is explicitly `null` vs `undefined` — however, the comment doesn't clarify intended behavior for null volumes.
  - **L206:** `formatCandleGapForTimeframe` calls `getBucketGapCount` but doesn't validate that `timeframe` is a recognized timeframe string before passing to the helper.
  - **L337:** `resolveLatestCandleGap` uses `Number(options.nowSeconds)` which could produce `NaN` if the value is a non-numeric type; the `Number.isFinite` check at L337 catches this but the fallback `0` means gaps are silently suppressed when `nowSeconds` is invalid.
  - **L406:** `buildChartSeriesSnapshot` slices `tailWithoutLast` using `candles.length - tailSize` without checking if `tailSize > 0`; negative or zero `tailSize` would produce unexpected slice behavior.
  - **L432-434:** `getChartSeriesUpdateMode` returns 'full_reload' when `previous.length === 0` but doesn't distinguish between "never drawn" and "drawn then cleared" scenarios.

- **Recommended Changes & Improvements:**
  - Add input validation for `timeframe` parameter in `formatCandleGapForTimeframe` and `formatCandleGapDuration` to reject unrecognized timeframes early.
  - Add explicit documentation for the `tailSize` parameter bounds in `buildChartSeriesSnapshot` (e.g., "must be >= 1").
  - Consider adding a debug mode or logging to track when gaps are suppressed due to bucket alignment failures (L320, L326) to aid troubleshooting timeframe transition issues.
  - Add unit tests covering edge cases: empty candle arrays, single-candle arrays, unsorted candles, invalid timeframe strings, and `nowSeconds` edge cases.


---
<!-- chunk:m18-c123 in=6579 out=2616 verified=true -->

## `src/features/chart/ObjectsScreen/drawingStyleEditor.ts` (Lines 1–442 of 442)

- **Purpose:** This module implements the style editor logic for chart drawings in RTX5's Objects Screen. It allows users to modify visual properties of drawings—such as color, line width, line style (solid/dashed/dotted), opacity, and extension direction. The file abstracts the inconsistency between different drawing tools that historically saved style data under different field names (e.g., `color` vs `lineColor` vs `borderColor`).

- **Why We Use It:**
  1.  **Data Normalization:** Persisted chart drawings from legacy versions or different tool types use heterogeneous schema keys for visual styles. This file unifies these reads.
  2.  **Redundancy for Robustness:** To ensure any downstream renderer or picker recognizes the style change, the write logic (`applyDrawingStylePatch`) redundantly updates all known style field aliases (`lineColor`, `borderColor`, `anchorLineColor`, etc.).
  3.  **Level Propagation:** It handles specific logic for "Text Levels" and "Fibonacci" extensions, ensuring style changes propagate correctly to child levels.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–23:** Header comments explaining the file's purpose: normalizing "dirty" drawing style data and exposing an editor interface for the `ObjectsScreen`.
  - **L25–30:** Imports `ChartDrawingKind`, `PersistedChartDrawing`, `PersistedDrawingStyle`, and `PersistedTextLevelLineStyle` from `../drawingPersistence`. This establishes the dependency on the persistence layer.
  - **L35:** Defines `DrawingStyleLineStyle` type (`'solid' | 'dashed' | 'dotted'`), standardizing line rendering options.
  - **L40:** Defines `DrawingStyleExtendMode` type (`'none' | 'left' | 'right' | 'both'`), controlling how lines extend beyond drawn points.
  - **L45–52:** Defines `DrawingStyleEditorValues` interface. This is the strict contract returned to the UI for rendering the style picker. Includes `supportsExtendMode` to conditionally show/hide UI controls.
  - **L57–63:** Defines `DrawingStylePatch` interface. This allows partial updates to styles, enabling granular user changes (e.g., changing only color without affecting width).
  - **L66–76:** `DRAWING_STYLE_COLOR_SWATCHES`: Defines the allowed color palette. Uses `as const` to ensure type safety, restricting colors to this specific set for consistency.
  - **L79–83:** `DRAWING_STYLE_LINE_STYLE_OPTIONS`: Maps user-friendly labels ("Solid", "Dashed") to internal values (`'solid'`, `'dashed'`).
  - **L86–91:** `DRAWING_STYLE_EXTEND_MODE_OPTIONS`: Defines options for line extension behavior.
  - **L94–121:** `DEFAULT_COLOR_BY_KIND`: A mapping record defining a default fallback color for every supported `ChartDrawingKind`. This ensures every drawing type has a visual representation even if data is missing.
  - **L124–151:** `STYLE_EDITOR_KINDS`: A `Set` listing drawing kinds that support the style editor. Currently, this seems to include almost all defined tools.
  - **L154–162:** `EXTEND_MODE_KINDS`: A `Set` listing tools that support extension logic (e.g., rays, channels).
  - **L167–168:** `drawingSupportsStyleEditor`: Helper checking if a specific `kind` exists in `STYLE_EDITOR_KINDS`.
  - **L173–174:** `drawingSupportsExtendMode`: Helper checking if a specific `kind` exists in `EXTEND_MODE_KINDS`.
  - **L178–188:** `getDefaultExtendMode`: Logic to infer default behavior. `extendedLine` defaults to `'both'`, `parallelChannel` to `'right'`, others to `'none'`.
  - **L191–192:** `clamp` utility: Standard math clamping helper to restrict values between min and max bounds.
  - **L195–198:** `normalizeWidth`: Validates line width. Ensures it is a finite number, rounds it, and clamps it between 1 and 8. Fallback is 2.
  - **L201–204:** `normalizeOpacity`: Validates opacity. Ensures finite number, clamps between 0.1 and 1. Prevents drawings from being fully invisible (0 opacity).
  - **L207–208:** `normalizeLineStyle`: Checks if value is `'dashed'` or `'dotted'`. Defaults to `'solid'` otherwise.
  - **L211–214:** `normalizeExtendMode`: Validates extend mode strings against allowed literals.
  - **L218–230:** `getStyleColor`: Resolves the color. Checks specific aliases in order (`levelLine`, `color`, `lineColor`, `borderColor`, etc.), falling back to `DEFAULT_COLOR_BY_KIND`.
  - **L233–244:** `getStyleWidth`: Resolves line width using alias resolution (`levelLine`, `width`, `lineWidth`, `borderWidth`, `anchorLineWidth`), defaulting to 2.
  - **L247–251:** `getStyleOpacity`: Resolves opacity, defaulting to 1.
  - **L255–271:** `colorWithAlpha`: Helper to convert hex colors (3 or 6 chars) to `rgba` strings.
    - L262–264: Handles shorthand 3-digit hex by doubling characters.
    - L266–268: Parses RGB components.
    - L270: Returns formatted `rgba` string with clamped alpha.
  - **L277–301:** `getDrawingStyleEditorValues`: **Main Reader Function**.
    - L280: Defaults `style` to empty object if missing.
    - L283: Logic: `levelLine` is only relevant for `textLevel` kind.
    - L287–289: Logic: Extends defaults based on kind (`textLevel` defaults to `'right'`).
    - L291–300: Constructs the return object using helper functions defined above.
  - **L304–326:** `applyColorToStyle`: **Internal Writer**.
    - L310–314: Aggressively sets all color-related fields (`color`, `lineColor`, `borderColor`, `anchorLineColor`, `midlineColor`) to the new value to ensure compatibility across all potential renderer expectations.
    - L317–319: Special handling for `text` kind (updates `textColor`).
    - L323–325: Special handling for filled tools (`brush`, `rectangle`, `ellipse`, `fib`, etc.). Sets `fillColor` using `colorWithAlpha` with a max opacity of 0.32 to keep underlying charts visible.
  - **L329–334:** `applyWidthToStyle`: Sets `width`, `lineWidth`, `borderWidth`, `anchorLineWidth`.
  - **L337–342:** `applyLineStyleToStyle`: Sets `lineStyle`, `borderStyle`, `anchorLineStyle`, `midlineStyle`.
  - **L346–366:** `getNextLevelLine`: Logic specific to `textLevel` drawings.
    - L352–354: Returns `undefined` if the drawing isn't a text level and doesn't already have a `levelLine` object.
    - L360–364: Merges patch values with existing values or editor defaults.
  - **L372–441:** `applyDrawingStylePatch`: **Main Writer Function**.
    - L378: Reads current values first to establish a baseline.
    - L379: Clones the existing style object to avoid mutation side-effects.
    - L382–388: Validates inputs. Trims strings, checks existence.
    - L391–401: Applies Color, Width, and LineStyle patches using the helper functions (`applyColorToStyle`, etc.).
    - L404–409: Handles Opacity. If valid, sets `style.opacity`. For filled tools, sets `fillOpacity` (max 0.45).
    - L412–416: Constructs the new drawing object, updating `updatedAt` to `now`.
    - L419–422: Updates `levelLine` if the helper returns a valid object.
    - L425–427: Updates `extendMode` if the patch contains it and the tool supports it.
    - L430–437: Propagation Logic: If the drawing has `levels` (e.g., Fibonacci extensions), maps over them and applies the new color/width/style to the sub-levels.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. (This is a local utility module operating on in-memory objects).

- **Strengths:**
  - **Defensive Normalization (L195–214):** Robustly handles "dirty" data (null, undefined, wrong types) by enforcing ranges and valid enums.
  - **Alias Strategy (L310–314, L330–333):** Writing to multiple field names (`color`, `lineColor`, `borderColor`) ensures forward and backward compatibility with different rendering engines or legacy data consumers.
  - **Visual Safety (L323–325, L406–408):** Explicit logic to cap fill opacity (0.32/0.45) prevents "filled" drawings from completely obscuring the trading chart context.

- **Issues, Bugs & Risks:**
  - **L323 & L406 (Maintenance Hazard):** The list of "filled kinds" (`'brush'`, `'rectangle'`, `'ellipse'`, etc.) is hardcoded and repeated in two places. Adding a new filled drawing type requires updating both locations or risks visual inconsistency.
  - **L256 (Alpha Formatting):** `toFixed(2)` is used for alpha. While functional, some canvas implementations might prefer standard floats if precision isn't strictly enforced, though `rgba` string format is generally safe.
  - **L430 (Level Propagation Assumption):** The code assumes `drawing.levels` is an array of objects with `lineColor`, `lineWidth`, etc. If a future drawing type uses `levels` for a different purpose (e.g., price levels data vs style objects), this could corrupt data. However, based on `PersistedChartDrawing` definitions (not visible here), this is likely safe.

- **Recommended Changes & Improvements:**
  - **Extract "Filled Kinds" Logic:** Define a constant `FILLED_KINDS` set or a property on the tool definition to avoid repeating the check `if (drawing.kind === 'brush' || ...)` in multiple places.
  - **Type Narrowing:** In `applyDrawingStylePatch`, `patch` allows partial updates. Ensure `patch.color` validation rejects invalid CSS strings if the input comes from an untrusted source (e.g., a shared link), though the `colorWithAlpha` helper partially mitigates this by defaulting to standard colors.
  - **Redundancy Cleanup:** Investigate if writing to all aliases (`borderColor`, `midlineColor`) is strictly necessary for all drawing kinds, or if a "Style V1 vs V2" distinction can be made to reduce memory footprint.


---
<!-- chunk:m18-c140 in=0 out=0 verified=true -->

## `src/features/chart/preview/chartPreviewShared.ts` (Lines 1–232 of 232)

- **Purpose:** Shared utility module for small live chart previews used in both phone and web versions of LiveChartPreview. Provides candle data sanitization, color manipulation (alpha transparency), volume bar construction, chart-type-specific data mapping (candles, hollow, line, area, Renko), and a signature function for change detection on the newest candle.

- **Why We Use It:** This module centralizes preview-specific data transformations so that both the web and native LiveChartPreview components consume identical preprocessing logic. It abstracts away chart-type branching (e.g., Renko brick building vs. standard candles vs. line/area points) behind reusable helpers, preventing duplication between platform-specific preview implementations.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File header comment block describing the module's purpose: shared helpers for small live chart previews (split-screen chart, settings sample chart). Documents the logical sections: PreviewChartType, PreviewSourceCandle, withAlpha, buildVolumeDatum, sanitizePreviewCandles, mapPreviewCandles, and getLastPreviewCandleSignature.

  - **L18–19:** Comment explaining imports are sourced from candle validation, chart color settings, chart visual type, custom candlestick rendering, volume bar rendering, and Renko brick building.

  - **L20:** Imports `isStructurallyValidCandle` from domain candle core — used to validate candle structural integrity before preview rendering.

  - **L21:** Imports `ChartColorsConfig` type and `ChartVisualType` type from user preferences state — `ChartVisualType` is re-exported as `PreviewChartType` to ensure preview chart types stay in sync with the main chart's type union.

  - **L22:** Imports `mapCandlesToRTX5CustomCandlestickData` from custom candlestick series renderer — converts candle OHLCV data into the format lightweight-charts expects for custom candlestick rendering.

  - **L23–27:** Imports `getDisplayVolume`, `resolveVolumeBarColors`, and `ChartVolumeSettings` type from chart volume rendering module — handles volume display logic including tick/real volume toggles and color resolution per chart type.

  - **L28:** Imports `buildRenkoBricks` from Renko module — converts raw candles into equal-size bricks for Renko chart rendering.

  - **L30–34:** `PreviewChartType` is defined as a type alias for `ChartVisualType` (line 34). The comment explains this ensures a new chart type like Area cannot silently disappear from the settings or split-chart pane because the preview consumes the production union directly.

  - **L36–40:** `LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET` constant set to `4` bars. Comment explains this reserves about 52px of space after the newest candle (at 13px bar spacing) to keep the forming candle clear of the right price scale and allow the live-price line to reach its axis label.

  - **L42–55:** `PreviewSourceCandle` type definition — time (seconds), open, high, low, close prices, optional volume, optional tickVolume, optional realVolume, optional closed flag. JSDoc describes it as "one candle."

  - **L57–60:** JSDoc for `withAlpha` — returns same color with given alpha level as rgba text. Works with rgba, rgb, 3-digit hex, and 6-digit hex colors.

  - **L61:** `withAlpha` function signature: takes `color: string | undefined` and `alpha: number`, returns `string`.

  - **L63–65:** If no color provided, returns a semi-transparent grey (`rgba(148, 163, 184, ${alpha})`) as a sensible default fallback.

  - **L67:** Trims whitespace from the input color string.

  - **L69–75:** Handles `rgba(` prefixed colors: slices off the prefix and closing paren, splits on comma, trims parts, and if 3+ components exist, reconstructs with the provided alpha replacing the original alpha component.

  - **L77–83:** Handles `rgb(` prefixed colors: same logic as rgba — slices, splits, trims, reconstructs with provided alpha.

  - **L85–90:** Handles hex colors: removes `#`, expands 3-digit shorthand (e.g., "f80" → "ff8800") by duplicating each character.

  - **L92–98:** Validates 6-digit hex with regex `/^[0-9a-fA-F]{6}$/`. If valid, parses R, G, B components via `parseInt(hex, 16)` and returns `rgba(r, g, b, alpha)`.

  - **L100–101:** Fallback: any other color format (like a CSS color name) is returned unchanged without alpha modification.

  - **L104–108:** JSDoc for `buildVolumeDatum` — builds one volume bar colored by rising/falling candle direction, with active bar as stronger. `minValue` ensures tiny volumes stay visible.

  - **L109–118:** `buildVolumeDatum` signature: takes a candle (Pick of time/open/close/volume/tickVolume/realVolume), colors config, optional `_isActive` boolean (default false), optional `minValue`, and options object with `volumeSettings` and `chartType`.

  - **L119–121:** Computes `rawValue` via `getDisplayVolume` — uses provided `volumeSettings` if available, otherwise defaults to `{ showTickVolumes: true, showRealVolumes: false }`.

  - **L122:** Applies `minValue` floor: if minValue is a number, uses `Math.max(minValue, rawValue)` to ensure minimum bar height.

  - **L124–126:** Guard clause: if value is not finite or ≤ 0, returns a minimal datum with only `time` (no value/color) — effectively an empty/zero-height bar placeholder.

  - **L128:** Resolves volume bar colors via `resolveVolumeBarColors` passing the colors config and chartType (defaults to `'candles'`).

  - **L129–130:** Determines base color: uses `resolvedColors.upColor` if candle close ≥ open (bullish), otherwise `resolvedColors.downColor` (bearish).

  - **L132–137:** Returns volume datum object with `time`, `value`, and `color` properties.

  - **L139–142:** JSDoc for `sanitizePreviewCandles` — drops broken candles, deduplicates by time (later wins), sorts oldest to newest.

  - **L143:** `sanitizePreviewCandles` takes an array of `PreviewSourceCandle`.

  - **L144:** Filters candles using `isStructurallyValidCandle` to remove malformed candles.

  - **L145:** Deduplicates by time using a Map — `new Map(sanitized.map(...))` keeps the last entry per time key (Map insertion order semantics).

  - **L146:** Sorts the deduplicated array ascending by time (`a.time - b.time`).

  - **L148:** Returns the sanitized, deduplicated, sorted array.

  - **L151–154:** JSDoc for `mapPreviewCandles` — converts candles to chart-type-specific data format. Renko first converts to bricks.

  - **L155–161:** `mapPreviewCandles` signature: takes candles array, chartType, colors (Pick of uptrend/downtrend colors and optional hollowBody), and optional renkoBrickSize.

  - **L162–167:** Conditional Renko transformation: if chartType is `'renko'`, builds Renko bricks using `buildRenkoBricks(candles, { brickSize: renkoBrickSize })`. Comment explains this prevents a settings/divided-pane preview from showing raw candles when Renko mode is selected. Otherwise uses candles as-is.

  - **L169–172:** Comment explains line and area charts consume one point per candle at close price, with open/high/low/volume kept for coloring. Each renderer decides stroke-only vs. area fill.

  - **L173–189:** For `'line'` or `'area'` chart types: maps each candle to `{ time, value: close, open, high, low, close, volume }`, conditionally spreading `tickVolume`/`realVolume` only if they exist as finite numbers, and `closed` only if it exists as boolean. This preserves volume metadata for downstream volume bars while providing the close-price series data.

  - **L192–194:** Comment explains candles, hollow, and Renko all reach the shared OHLC body renderer. Renko caller disables wicks; Hollow replaces body fill color.

  - **L19
