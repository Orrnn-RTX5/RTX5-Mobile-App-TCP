# Features: Trade History & Contract Specification (src/features/history/, specification/)

- **Module ID:** `m14` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `19` files · `11,266` lines · `413.7 KB` · `21` chunks
- **Qwen 4 Tokens Used:** `281,874` (Input: `181,580`, Output: `100,294`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m14-c001 in=10946 out=5576 verified=true -->

## `src/features/history/derivedClosedPositions.ts` (Lines 1–650 of 814)

- **Purpose:** This module derives synthetic `ClosedPosition` records from raw MT5 deal data to populate the History screen. It handles brokers that provide immediate deal-level data but may have delayed or empty position history endpoints. The file implements multiple strategies: deriving closed positions from deals, merging server history with deal-derived records using deduplication, and collapsing multiple deals of the same position into aggregated rows with weighted averages. It is consumed by the History screen, Net Profit/Loss screen, chart screen, and Journal.

- **Why We Use It:** Some broker backends (notably the "orrnn demo broker") populate the deals table instantly on trade closure but lag on or never populate the dedicated `/positions/{login}/history` endpoint. Without this derivation logic, freshly-closed trades would not appear in History until the backend syncs, creating a poor user experience. The module guarantees trade visibility by reconstructing closed positions from the authoritative deals stream, with fallback pairing strategies for brokers that omit `position_ticket`.

---

- **L1–23:** File header comment block documenting the purpose, rationale, and key functions. Explains the domain concept: a "deal" is one executed buy/sell; a "position" is opened by an "entry_in" deal and closed by one or more "entry_out" deals (partial closes create multiple deals). Lists the four main exported functions in logical order and identifies downstream consumers (History, Net P/L, chart, Journal screens).

- **L25–38:** JSDoc for `deriveClosedPositionsFromDeals`. Documents the broker backend problem: the `/positions/{login}/history` endpoint may lag or be empty, while the deals stream is populated immediately. Explains the derivation strategy: each `entry_out` deal becomes a separate synthetic record, with the earliest `entry_in` supplying open price, side, and open time.

- **L39–41:** Type imports. `Deal` from `../../api/deals` represents raw broker execution records. `ClosedPosition` from `../../api/positions` is the normalized record shape expected by UI screens. `readBackendNumber` from `../../utils/accountCurrency` is a utility for safely parsing numeric values that may arrive as strings from the backend.

- **L43–45:** `dealTimeAsc` sort helper. Compares two deals by their `time` property, treating missing or non-numeric times as `0`. This ensures deterministic oldest-first ordering for pairing logic. Side effect: none (pure comparison function). Error handling: gracefully handles undefined/non-number time fields by defaulting to 0.

- **L47–50:** `hasUsablePositionTicket` type guard. Returns true when `deal.position_ticket` is a finite number greater than 0. This check is critical because some brokers omit position tickets entirely or use 0 as a sentinel for "no position." The type predicate `deal is Deal & { position_ticket: number }` enables TypeScript narrowing for subsequent code.

- **L52–56:** JSDoc for `deriveClosedPositionsFromDeals`. Summarizes the function contract: produces one row per closing deal, returns empty array for no deals or no closing deals.

- **L57:** Function signature. `deriveClosedPositionsFromDeals` accepts `deals: Deal[] | undefined | null` and returns `ClosedPosition[]`. The union type handles backend responses that may be null, undefined, or malformed.

- **L59–61:** Guard clause. Returns empty array immediately if `deals` is not an array or is empty. Prevents runtime errors on malformed input and handles the "no trades yet" case.

- **L63–64:** Filter admin-canceled deals. Removes deals where `deal.canceled === true` before processing. These are deals canceled by administrative action, not user-initiated closes, and should not appear in user-facing history.

- **L66–70:** Filter entry-out deals. Keeps deals with entry types: `entry_out` (full close), `entry_inout` (netting reversal), `entry_out_by` (close by opposite position), and `out_by` (variant naming). The `String().trim().toLowerCase()` pattern normalizes case and whitespace variations from different broker backends.

- **L72–75:** Early return for no closing deals. If no entry-out deals exist, the user hasn't closed anything, so return empty array.

- **L77–78:** Sort entry-out deals chronologically. Ensures pairing with opening deals happens in deterministic order. The comment explains this prevents non-repeatable pairing results.

- **L80–84:** Collect closed symbols. Builds a `Set<string>` of symbols that have at least one closing deal. This set is used to filter relevant opening deals.

- **L86–90:** Filter entry-in deals for closed symbols only. Keeps opening deals whose symbol appears in `closedSymbols`. Opening deals for symbols that were never closed are excluded—they represent still-open positions.

- **L92–95:** Comment explaining primary pairing strategy. The `openByPosition` map uses `position_ticket` as key. The comment notes this is "non-consuming"—a single opening deal can match multiple partial closes, and the earliest entry_in wins to capture original open price/side/time.

- **L96–106:** Build `openByPosition` map. For each entry-in deal with a usable position ticket, store it in the map. The condition on L103 (`!existing || (typeof deal.time === 'number' && deal.time < existing.time)`) ensures only the earliest opening deal per position is stored. Error handling: skips deals without usable position tickets (L99 `continue`).

- **L108–116:** Comment explaining fallback pairing strategy. The `openQueueBySymbol` and `openQueueCursorBySymbol` maps implement per-symbol FIFO queues. The comment documents a real bug: the orrnn demo backend omits `position_ticket`, causing all opens to collapse under a single `undefined` key, stamping wrong instrument prices (e.g., USDJPY 160.256) onto unrelated symbols.

- **L117–125:** Build FIFO queues for deals without position tickets. Filters entry-in deals lacking usable position tickets, sorts by time, and groups them by symbol. Each symbol gets an array of opening deals in chronological order.

- **L127–130:** Comment for `resolveOpenDeal` function. Explains the function finds the opening deal for a closing deal, never matching across different symbols (e.g., GBPUSD close won't inherit USDJPY open price).

- **L131:** Function signature. `resolveOpenDeal` accepts an `out: Deal` (closing deal) and returns `Deal | undefined`.

- **L133–138:** Primary lookup path. If the closing deal has a usable position ticket, look up the opening deal in `openByPosition`. Safety check on L137: only return if the symbol matches, preventing cross-instrument price contamination from bad server data.

- **L140–154:** Fallback queue path. For deals without position tickets, use the symbol-specific FIFO queue. L144: return undefined if no queue exists (history truncated). L145: get cursor for this symbol. L148–151: if cursor is within queue bounds, advance cursor and return the deal. L154: return undefined if all opens exhausted.

- **L157–158:** Initialize `synthesized` array. This will hold the derived `ClosedPosition` records.

- **L160–161:** Comment explaining iteration order. Entry-out deals are sorted chronologically so FIFO fallback pairs earliest open with earliest close deterministically.

- **L162–164:** Main loop over entry-out deals. For each closing deal, call `resolveOpenDeal` to find the matching opening deal.

- **L166–176:** Determine trade side. The side logic (L174–176) is: if an opening deal exists, use its action (inverted: `deal_sell` → position is SELL, otherwise BUY). Without an opening deal, infer inverse from closing deal (comment explains: closing a BUY is a `deal_sell`, closing a SELL is a `deal_buy`).

- **L178–185:** Compute ticket number. Priority: position_ticket from the closing deal, then position_ticket from the opening deal, then the closing deal's own ticket. Comment explains this ensures deduplication against authoritative history records.

- **L187–195:** Compute closed volume. For `entry_inout` reversals, use `deal.volume_closed` if present and valid (the closed portion of prior position). Otherwise use `deal.volume`. This handles netting account behavior where reversals close part of a position.

- **L196–199:** Compute open price. Use `deal.price_position` if valid (the prior position's open price for netting reversals), otherwise fall back to `open?.price ?? 0`.

- **L201–207:** Compute combined commission. Adds `openCommissionShare` to `deal.commission`. The share is proportional: `(closedVolume / open.volume) * open.commission` when `open.volume > 0`, else full commission. Comment references `ram_mt5_engine.go:4294-4297` for backend behavior where entry commission is recorded on the opening deal rather than duplicated on close.

- **L209–233:** Push synthesized record. Creates a `ClosedPosition` object with all fields: `ticket`, `account_login`, `symbol`, `side`, `volume` (closed volume), `price_open`, `price_close`, `profit`, `swap`, `commission` (combined), `fee` (duck-typed, see L212-214 comment), `comment` (trimmed or undefined), `time_create` (from open or close), `time_update`, `time_close`. The `as ClosedPosition` cast bypasses type checking because `fee` is not in the type but is read by downstream code via duck-typing (L212-214 comment explains dropping it would understate Net P/L).

- **L236:** Return synthesized array.

- **L239–246:** JSDoc and comment for `normalizeTimestampToSeconds`. Converts seconds, milliseconds, microseconds, or nanoseconds to whole seconds. Returns null for missing, zero, or negative values. The comment explains why: backends may return `time_close` in ms while `deals.time` is in seconds, causing dedup key collisions without normalization.

- **L247:** Function signature. `normalizeTimestampToSeconds(value: unknown): number | null`.

- **L249:** Parse value. Accepts numbers directly or numbers-as-strings via `Number(value)`.

- **L252:** Validate. Returns null if not finite or non-positive.

- **L253:** Nanosecond detection. Values > 4.2e16 are nanoseconds; divide by 1e9 and floor.

- **L254:** Microsecond detection. Values > 4.2e13 are microseconds; divide by 1e6 and floor.

- **L255:** Millisecond detection. Values > 4.2e10 are milliseconds; divide by 1e3 and floor.

- **L257:** Seconds fallback. Values are already seconds; floor to whole number.

- **L260–268:** JSDoc for `closedPositionDedupKey`. Builds a dedup key from ticket + normalized close time. Explains that partial closes produce separate keys, and unit normalization prevents ms-vs-seconds mismatches from creating duplicate rows.

- **L269:** Function signature. `closedPositionDedupKey(record: ClosedPosition): string`.

- **L270–273:** Extract fields. Casts `record` to generic object to access `close_deal`/`closeDeal` (alternative field names) and `time_close`/`time_update` (fallback field).

- **L275–277:** Build key components. Uses normalized close time, falls back to raw value if normalization fails. Comment explains the key includes `close_deal` when present to prevent same-second partial closes from colliding.

- **L279:** Return dedup key. Format: `${ticket}|${closeTime}|${closeDeal}` when closeDeal exists, else `${ticket}|${closeTime}`.

- **L282–288:** JSDoc for `mergeClosedPositionSources`. Explains the merge strategy: history records win on collisions (source of truth), derived records fill gaps. Comment explains v3 contract deal rows lack `position_ticket`, so matching uses ticket, close execution, or opening execution identity.

- **L289–292:** Function signature. `mergeClosedPositionSources` accepts two `ClosedPosition[]` arrays and returns merged `ClosedPosition[]`.

- **L294–310:** Internal `PoolEntry` type definition. Contains `index` (position in history array), `dedupKey`, `execKey`, `openKey`, and `consumed` flag. Comment explains pre-indexing enables O(N+M) merging instead of O(N*M) for large datasets (5,000+ rows).

- **L312–318:** Initialize hash maps. `byDedupKey`, `byExecKey`, `byOpenKey` are bucketed arrays for fast lookup. `historyTicketKeys` is a set for O(1) membership testing.

- **L320–328:** `pushToBucket` helper. Adds an entry to a bucketed map, creating the bucket array if needed.

- **L330–346:** Index history records. For each record at index `i`, compute all three keys, create a `PoolEntry`, add its dedup key to `historyTicketKeys`, and push to all three bucket maps. This enables the merge algorithm to find matches in O(1) per key lookup.

- **L348–360:** `findEarliestUnconsumed` helper. Iterates a bucket, returns the earliest-index unconsumed entry, or `currentBest` if no match. Used to find the first available server record matching a derived record.

- **L362–363:** Initialize `byKey` map. Stores the final merged result, keyed by dedup key.

- **L364–390:** Process derived records. For each derived record: compute all keys (L365-367), find earliest unconsumed match via dedup key (L370), exec keys (L371-373), or open keys (L374-376). If matched, mark entry consumed (L380-382) to prevent duplicate consumption. Skip if dedup key exists in `historyTicketKeys` or a match was found (L386). Otherwise, add to `byKey` (L389). Comment explains: same ticket = history wins, same execution = drop duplicate, new = keep.

- **L392–395:** Add all history records. Server rows replace any rebuilt rows with the same key (L394 `byKey.set` overwrites).

- **L397:** Return merged result. `Array.from(byKey.values())` extracts the deduplicated, merged array.

- **L400–406:** JSDoc for `closedPositionExecutionKeys`. Explains the function builds three keys (exact second, ±1 second) to handle rounding differences between server lists.

- **L407:** Function signature. `closedPositionExecutionKeys(record: ClosedPosition): string[]`.

- **L409–414:** Extract and normalize fields. Casts to generic object, extracts symbol (trimmed/uppercased), volume (Number), closeSeconds (normalized from `time_close` or `time_update`).

- **L416–419:** Validate. Returns empty array if symbol, volume, or closeSeconds is invalid.

- **L421–422:** Normalize volume. `toFixed(8)` ensures 0.1 and 0.10000000 produce the same key.

- **L424–427:** Build three keys. Maps over `[closeSeconds, closeSeconds - 1, closeSeconds + 1]`, creating `${symbol}|${volumeKey}|${seconds}` for each.

- **L429–436:** JSDoc for `closedPositionOpeningKeys`. Explains the function builds opening identity keys so optimistic session-retained closes reconcile with broker deal/history rows.

- **L437:** Function signature. `closedPositionOpeningKeys(record: ClosedPosition): string[]`.

- **L438–443:** Extract fields. Symbol (trimmed/uppercased), side (buy/sell only), volume, openPrice, openSeconds (normalized from `time_create`).

- **L445–456:** Validate. Returns empty array if any field is missing or invalid (symbol, side, volume > 0, openPrice > 0, openSeconds).

- **L458–460:** Normalize volume and price. `toFixed(8)` for consistent text representation.

- **L462–465:** Build three keys. Maps over `[openSeconds, openSeconds - 1, openSeconds + 1]`, creating `open:${symbol}|${side}|${volumeKey}|${openPriceKey}|${seconds}`.

- **L467–480:** Interface `CollapsedClosedPosition`. Extends `ClosedPosition` with friendlier field names (`positionId`, `openPrice`, `closePrice`, `openTime`, `closeTime`) and computed fields (`fee`, `netProfit`).

- **L482–494:** `isEntryInDeal` helper. Accepts multiple entry type representations: `entry_in`, `in`, `0`, or number `0`. Returns boolean.

- **L496–517:** `isEntryOutDeal` helper. Accepts multiple entry types: `entry_out`, `entry_inout`, `entry_out_by`, `out`, `inout`, `out_by`, `1`, `2`, `3`, or numbers `1`, `2`, `3`. Returns boolean.

- **L519–540:** `resolveDealPositionGroupId` helper. Tries multiple field names in order: `position_id`, `positionId`, `position`, `position_ticket`, `order`. Returns null for missing/null/undefined, or if numeric value ≤ 0. Returns stringified/trimmed value otherwise.

- **L542–549:** `isSellAction` helper. Accepts `deal_sell`, `sell`, `1`, or number `1`. Returns boolean.

- **L551–555:** JSDoc for `collapseDealHistory`. Explains the function groups all deals per position into one row with volume-weighted averages and summed profit/commission/swap/fee. Positions never closed are excluded.

- **L556:** Function signature. `collapseDealHistory(deals: readonly any[] | null | undefined): CollapsedClosedPosition[]`.

- **L558–560:** Guard clause. Returns empty array for non-array or empty input.

- **L562–583:** Filter and sort trading deals. Keeps deals with: valid object, not canceled, volume > 0, non-empty symbol, and entry type matching `isEntryInDeal` or `isEntryOutDeal`. Uses `readBackendNumber` for flexible numeric parsing. Calls `.slice()` to avoid mutating caller's array. Sorts by time (tries `time` then `timestamp`).

- **L585–592:** `PositionGroup` type. Contains `positionId`, `symbol`, `accountLogin`, `entries[]`, and `exits[]`.

- **L594–595:** Initialize `groupsByKey` map. Keyed by `${symbol}|${posId}`.

- **L597–600:** Initialize FIFO fallback structures. `fifoOpenQueueBySymbol` maps symbol → opening deals queue. `fifoGroups` is an array of position groups without IDs.

- **L602–603:** Iterate trading deals.

- **L604–605:** Extract symbol and position ID for current deal.

- **L607–624:** Handle deals with position ID. Builds group key as `${symbol}|${posId}`. Creates group if new (L614-623). Pushes to `entries` if entry-in (L627-628), `exits` if entry-out (L629-631).

- **L633–650 (partial):** Handle deals without position ID. Entry-in deals go to symbol's FIFO queue (L636-639). Entry-out deals match oldest waiting open via `q.shift()` (L643-645). Computes fallback ID from deal fields or running counter (L647-650).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** References `/positions/{login}/history` endpoint (L31) which may lag or be empty. No direct HTTP calls in this slice—this is a data transformation module operating on data fetched elsewhere. Response contract expects `Deal` objects with fields: `entry`, `time`, `position_ticket`, `symbol`, `action`, `volume`, `price`, `profit`, `swap`, `commission`, `fee`, `comment`, `account_login`, `ticket`, `canceled`, `volume_closed`, `price_position`, `commission` (on entry_in deals). ClosedPosition expects: `ticket`, `account_login`, `symbol`, `side`, `volume`, `price_open`, `price_close`, `profit`, `swap`, `commission`, `fee`, `comment`, `time_create`, `time_update`, `time_close`.

- **Strengths:**
  - **L44-45, L581-582:** Robust time normalization handles missing/invalid time fields gracefully.
  - **L66-70, L496-517:** Comprehensive entry type handling supports multiple broker naming conventions.
  - **L92-125:** Dual pairing strategy (position_ticket primary, FIFO fallback) handles brokers with missing position IDs.
  - **L137:** Cross-instrument safety check prevents wrong price contamination.
  - **L247-258:** Timestamp normalization handles seconds/ms/μs/ns inconsistencies across backends.
  - **L312-318, L330-346:** O(N+M) hash-based deduplication scales to large datasets.
  - **L562-576:** Defensive filtering with `.slice()` prevents mutation of caller's array.

- **Issues, Bugs & Risks:**
  - **L215-233:** `as ClosedPosition` cast bypasses type safety. The `fee` field is not in `ClosedPosition` type but is added anyway, relying on downstream duck-typing. This is fragile—type changes to consumers could silently break.
  - **L270:** `record as unknown as Record<string, unknown>` cast is a code smell indicating type mismatches between expected and actual record shapes.
  - **L409, L438:** Same unsafe casting pattern for accessing alternative field names.
  - **L521-540:** `resolveDealPositionGroupId` returns `null` for ID ≤ 0, but the logic at L534 only checks `num <= 0` after confirming `Number.isFinite(num)`. This means string `"0"` passes the finite check but returns null correctly—however, the comment is slightly misleading.
  - **L650:** File is truncated mid-function. The `collapseDealHistory` function is incomplete, missing the group aggregation logic, weighted average calculations, and return statement. Cannot assess completeness or correctness of the final output.
  - **No input validation:** Functions like `deriveClosedPositionsFromDeals` accept `Deal[] | undefined | null` but don't validate individual deal structure before processing, potentially causing runtime errors on malformed records.

- **Recommended Changes & Improvements:**
  - Add explicit type guards or schema validation (e.g., using zod) for `Deal` and `ClosedPosition` objects to catch malformed data early.
  - Document the `fee` field duck-typing contract more explicitly, or add `fee` to the `ClosedPosition` interface if it's universally expected.
  - Add unit tests covering: partial closes, netting reversals, missing position tickets, timestamp normalization edge cases, and cross-instrument matching prevention.
  - Consider extracting the pairing logic into a separate strategy pattern module to make it easier to test and extend for new broker conventions.
  - Add runtime logging/metrics when fallback pairing is used, to monitor how often brokers provide incomplete data.
  - Complete the truncated `collapseDealHistory` function with full aggregation logic and weighted average calculations.


---
<!-- chunk:m14-c002 in=9918 out=6023 verified=true -->

## `src/features/history/derivedClosedPositions.ts` (Lines 651–814 of 814)

- **Purpose:** This file slice completes the `collapseDealHistory` function and exports `resolveClosedPositionsHistory`. The function aggregates raw deal records from the backend into `CollapsedClosedPosition` rows — each row represents a single closed trade position with summed volumes, weighted average prices, total profit/commission/swap/fee, and derived metadata (side, ticket, open/close times). `resolveClosedPositionsHistory` is a top-level dispatch function that chooses between grouping raw deals or falling back to a pre-built positions list.

- **Why We Use It:** Different backend servers use inconsistent field names for the same concept (e.g., `volume` vs `volume_lots` vs `quantity`), so the collapse logic normalizes across multiple naming conventions. The resulting `CollapsedClosedPosition` objects are consumed by the History screen to display trade rows and compute totals. The fallback mechanism in `resolveClosedPositionsHistory` ensures the History screen works even when deal-level data is unavailable.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–660:** Completes the construction of a FIFO-matched group object. `fallbackId` is used as the `positionId`, `symbol` and `accountLogin` are read (with fallback `deal.account_login ?? deal.login` for the account number, defaulting to `0`). `matchedOpen` is used if available (from prior pairing logic), otherwise `entries` is an empty array. `exits` is always `[deal]`.
  - **L662–665:** Closes the FIFO pairing loop. `allGroups` merges two collection sources: `groupsByKey` (key-based pairing from earlier logic) and `fifoGroups` (FIFO-matched positions), spread into a single array.
  - **L666–672:** Iterates over `allGroups`. If a group has zero exits (no closing deals), it is skipped — this means the position is still open and does not belong in closed trade history.
  - **L674–701:** Computes running totals for entry-side aggregation: `entryVolSum`, `entryWeightedPriceSum`, `exitVolSum`, `exitWeightedPriceSum`, `profitSum`, `commissionSum`, `swapSum`, `feeSum`. For each entry deal, volume is read from `volume` / `volume_lots` / `quantity` fallback chain (L687), price from `price` / `open_price` / `openPrice` (L688). Only entries with positive volume and price contribute to the weighted average (L691). Money amounts (`profit`, `commission`, `swap`/`storage`, `fee`) are always summed with `?? 0` for missing fields (L697–700).
  - **L703–727:** Symmetric exit-side aggregation. Volume for exits uses a more complex fallback: `volume_closed` / `volumeClosed` first, then `volume` / `volume_lots` / `quantity` (L705–708). Price uses `price` / `close_price` / `closePrice` (L709). A special case at L715–721 handles positions where `entryVolSum` is zero: if no entry deals were found, the exit deal's `price_position` / `pricePosition` is used as the entry price instead.
  - **L729–734:** Computes weighted average open and close prices. If no entry volume was accumulated, `openPrice` is `0` (unknown). Same for `closePrice`. The final `volume` is the exit volume sum if available, otherwise the entry volume sum.
  - **L736–748:** Derives trade `side`. If the first entry exists, `isSellAction()` on its `action`/`type` determines buy/sell. If no entry exists (only exits), the side is the *opposite* of the first exit's action — a sell-to-close means a buy trade, and vice versa.
  - **L750–758:** Resolves `openTime` from the first entry's `time`/`timestamp`, falling back to the first exit's time, then to `0`. `closeTime` comes from the last exit's time, falling back to `openTime`.
  - **L760–762:** Derives `ticket` as a numeric version of `positionId`. If `Number()` produces a non-finite or non-positive result, it defaults to `0`.
  - **L764–793:** Constructs the final `CollapsedClosedPosition` row object pushed into `collapsed`. Prices and times are stored under both old snake_case field names (`price_open`, `price_close`, `time_create`, `time_update`, `time_close`) and newer friendly names (`openTime`, `closeTime`) for backward compatibility with various consuming screens (L775–789). `netProfit` is computed as `profitSum + commissionSum + swapSum + feeSum` (L784), with the comment noting costs are negative numbers. The `comment` field uses the last exit's comment, falling back to the first entry's comment, trimmed, with empty strings coerced to `undefined` (L792).
  - **L796:** Returns the `collapsed` array.
  - **L799–813:** `resolveClosedPositionsHistory` is an exported utility that acts as a router: if `dealHistory` is a non-empty array, it delegates to `collapseDealHistory` (the most granular source). Otherwise, it falls back to `fallbackPositionsHistory` (returned as a shallow copy to prevent mutation), or an empty array if neither source is available.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is pure data transformation logic.

- **Strengths:**
  - Robust field-name fallback chains (L687–688, L705–709) handle real-world backend inconsistency across different MetaTrader/server versions.
  - The `readBackendNumber` wrapper (used throughout) centralizes numeric parsing with `?? 0` defaults, preventing NaN propagation.
  - L715–721 handles the edge case of exit-only positions (no matching entry deal), which can occur in partial data scenarios.
  - L792 defensively handles comment fields with `String()` conversion and `.trim() || undefined`.
  - L812 returns `[...fallbackPositionsHistory]` — a defensive copy that prevents callers from mutating the source data.

- **Issues, Bugs & Risks:**
  - **L656:** `readBackendNumber(deal.account_login ?? deal.login)` — the `??` operator means if `deal.account_login` is `0` (falsy but valid), it falls through to `deal.login`. This may incorrectly use the wrong account login. The `??` operator only catches `null`/`undefined`, so `0` would pass through — actually `??` catches only null/undefined, so this is correct. No bug here.
  - **L706–708:** The exit volume fallback logic uses `closedVol !== undefined && closedVol > 0` but `readBackendNumber` returns `number | null` (not `undefined`). If `readBackendNumber` returns `null` for missing fields, the `undefined` check will never match, and the logic will always fall through to the secondary fallback. This may be a type mismatch depending on `readBackendNumber`'s return type.
  - **L761:** `Number(group.positionId)` — if `positionId` is a string like `"abc123"`, `Number()` returns `NaN`, and `Number.isFinite(NaN)` is `false`, so `ticket` becomes `0`. This is handled, but the `0` ticket may collide with other records that also have no valid position ID.
  - **L730:** When `entryVolSum === 0`, `openPrice` is set to `0`. This means a position with only exit deals (no entries) will display a price of `0`, which could confuse users or downstream calculations.

- **Recommended Changes & Improvements:**
  - At L706, verify that `readBackendNumber` returns `null` vs `undefined` consistently; if it returns `null`, the `undefined` check should be `!= null` or `!== null`.
  - Consider adding a warning log when `openPrice === 0` after collapse, as it indicates incomplete data that may affect P&L calculations.
  - The `netProfit` formula at L784 assumes all cost fields are negative. If a backend sends positive costs, the net profit would be inflated. Consider documenting this assumption or adding a sign-normalization step.

---

## `src/features/history/historyDateRange.ts` (Lines 1–301 of 301)

- **Purpose:** This file provides utilities for filtering history records (closed positions, deals, orders) by date range. It resolves preset names ("Today", "Last week", etc.) into start/end timestamps, coerces heterogeneous timestamp formats (seconds, milliseconds, microseconds, nanoseconds, ISO strings, dotted dates) into a unified millisecond representation, and exposes filter functions for both closed records and order records.

- **Why We Use It:** The History screen allows users to filter trades by date range. Different backend servers return timestamps in incompatible units and formats, so this file normalizes everything. The preset resolution logic avoids the classic JavaScript month-overflow bug (e.g., subtracting one month from March 31). The file is consumed by the History screen and its summary totals.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header comment block explaining the file's purpose: date range filtering for the History screen, covering preset resolution, timestamp coercion, and record filtering.
  - **L17–22:** `ResolvedHistoryDateRange` type defines the output shape: `fromMs` and `toMs`, both `number | null` where `null` means "no limit on this side."
  - **L24–48:** `ClosedHistoryTimeRecord` type enumerates all possible time field names the server might use: `time_close`, `timeClose`, `close_time`, `closeTime`, `time_done`, `timeDone`, `closed_at`, `time`, `time_setup`, `timeSetup`, `time_update`, `timeUpdate`, `updated_at`, `time_create`, `timeCreate`, `open_time`, `openTime`, `time_open`, `timeOpen`, `created_at`. All fields accept `number | string` to handle both numeric and text timestamps.
  - **L50–56:** `startOfDay` creates a new Date with hours set to 00:00:00.000. Uses `new Date(date.getTime())` to avoid mutating the input — a defensive copy pattern.
  - **L58–63:** `endOfDay` creates a new Date with hours at 23:59:59.999. Same defensive copy pattern.
  - **L65–83:** `subtractMonths` handles JavaScript's month overflow problem. The algorithm: (1) save the original day, (2) set day to 1 to prevent overflow, (3) subtract months, (4) compute last day of the new month via `new Date(year, month+1, 0).getDate()`, (5) clamp to `Math.min(day, lastDay)`. This correctly handles cases like subtracting 1 month from March 31 → February 28/29.
  - **L85–128:** `resolvePresetHistoryDateRange` maps preset names to date ranges via a switch statement. Known presets: 'All time' (null/null), 'Today' (start/end of today), 'Last week' (7 days back), 'Last month' (1 month back), 'Last 3 months', 'Last 6 months', 'Last year' (12 months back). Unknown names (e.g., 'Custom') return `null`.
  - **L130–154:** `resolveEffectiveHistoryDateRange` is the main exported entry point. Priority: (1) known preset computed fresh from `now`, (2) saved custom `historyFromMs`/`historyToMs` dates, (3) no filtering. The comment at L139–140 explains that older app versions persisted stale computed dates, which this fix addresses by always recomputing presets.
  - **L156–214:** `coerceTimestampToMs` converts any backend timestamp to milliseconds. Handles: numeric input directly (L167–168), string input as number (L178–180), or string input as date text (L183–191 with dot-to-hyphen normalization for `2024.05.08` format). Magnitude detection at L204–213: `> 4.2e16` → nanoseconds (÷1M), `> 4.2e13` → microseconds (÷1K), `> 4.2e10` → milliseconds, else → seconds (×1000). Returns `null` for zero, negative, or unreadable values.
  - **L216–241:** `resolveClosedRecordTimeMs` tries 20 different field names in priority order using `??` chaining: close times first, then update times, then open/create times. The first non-null result wins.
  - **L244–267:** `filterOrderRecordsByDateRange` filters orders by date range. It distinguishes completed orders (`status === 'closed'` or `'canceled'`) from in-progress ones: completed orders use `time_done`, in-progress use `time_setup`, with a fallback to `resolveClosedRecordTimeMs` for records missing the expected field.
  - **L269–300:** `filterClosedRecordsByDateRange` filters closed positions/deals by date range. Uses `resolveClosedRecordTimeMs` for time resolution. Records with no readable time are hidden (`return false`). Range boundaries are inclusive: `timeMs >= fromMs` and `timeMs <= toMs`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is pure data transformation and filtering logic. However, it implicitly documents the backend's timestamp contract: the backend may return timestamps in seconds, milliseconds, microseconds, nanoseconds, ISO strings, or dotted-format strings (`2024.05.08 14:02`).

- **Strengths:**
  - L65–83: `subtractMonths` is a well-known, correct implementation of the JavaScript month-overflow problem. This is a commonly overlooked bug that many implementations get wrong.
  - L139–141: The comment explains a real bug fix (stale persisted dates from older app versions), providing valuable context for future maintainers.
  - L156–214: The multi-format timestamp coercion is thorough and handles real-world backend inconsistency. The threshold constants (4.2e16, 4.2e13, 4.2e10) are standard epoch magnitude boundaries.
  - L219–241: The 20-field priority chain in `resolveClosedRecordTimeMs` is exhaustive and handles every naming convention observed across server versions.
  - L253–254: Early return for null range (`fromMs == null && toMs == null`) is an efficient fast path.
  - L258: Order status handling correctly distinguishes between completed and in-progress orders.

- **Issues, Bugs & Risks:**
  - **L53–54, L60–61:** `startOfDay` and `endOfDay` use local timezone implicitly via `setHours()`. This could produce incorrect results if the device timezone differs from the server timezone, or if the user travels across timezones. No UTC normalization is applied.
  - **L186:** The regex `/^(\d{4})\.(\d{2})\.(\d{2})/` only handles dates in `YYYY.MM.DD` format. Other date formats (e.g., `DD.MM.YYYY` European format) would not be normalized and would fail `Date.parse`. This is a potential gap if the backend uses European date formats.
  - **L204:** The nanosecond threshold `4.2e16` is `42,000,000,000,000,000`. Current nanosecond timestamps (~1.7e18) exceed this, but the threshold is quite generous. A nanosecond timestamp from 1971 (~1e16) would be below the threshold and misclassified as milliseconds. This is unlikely in practice for trading data.
  - **L248:** The generic type constraint `T extends ClosedHistoryTimeRecord & { status?: string }` uses `ClosedHistoryTimeRecord` which is not exported. If a caller outside this file needs to use `filterOrderRecordsByDateRange`, the type constraint may cause type errors since the record type is private.
  - **L261:** When `completed` is true but `time_done` is null/undefined, the fallback to `resolveClosedRecordTimeMs` may pick an open/create time instead of a done time, potentially showing the order in the wrong date range bucket.

- **Recommended Changes & Improvements:**
  - Add timezone documentation or consider using UTC-based calculations for consistency across timezones, especially for mobile apps used internationally.
  - Extend the date normalization regex at L186 to also handle `DD.MM.YYYY` format if the backend uses European date conventions.
  - Export `ClosedHistoryTimeRecord` or create a public-facing type alias so external consumers can use the filter functions without type errors.
  - Add a unit test for `subtractMonths` covering edge cases like March 31 minus 1 month, January 31 minus 1 month, and leap year boundaries.
  - Consider adding a `console.warn` when `resolveClosedRecordTimeMs` returns null for a record, as this indicates missing data that may affect filtering accuracy.

---

## `src/features/history/HistoryFilterHost.tsx` (Lines 1–167 of 167)

- **Purpose:** This file implements `HistoryFilterHost`, a memoized React Native component that serves as a persistent overlay layer for the History Filter screen. Instead of navigating to a new page (which causes a full page transition), the filter slides in as a full-screen overlay on top of the History tab. It manages visibility state via an external store (`historyFilterHostController`), handles Android hardware back button to close the filter, and uses native prop manipulation (`setNativeProps`) for immediate visual feedback.

- **Why We Use It:** The History Filter screen is accessed frequently from the History tab. Using a persistent overlay avoids the latency of a full navigation transition. The `memo` wrapper prevents unnecessary re-renders since the component has no props. The `useSyncExternalStore` pattern allows the external controller to drive re-renders without requiring context or props drilling. The `IosRetainedSlideLayer` provides iOS-style swipe-back gesture support.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File header comment explains the component's role: a full-screen overlay for the History filter, placed in the root layout, controlled by an external controller, with Android back button support.
  - **L20–29:** Imports: React hooks (`memo`, `useCallback`, `useEffect`, `useRef`, `useSyncExternalStore`), React Native (`BackHandler`, `StyleSheet`, `View`), the filter screen, the iOS slide layer component, interaction lifecycle utilities, and the external store controller.
  - **L31–37:** JSDoc comment describes the component as a "chart-options-class retained host" for the history date filter, noting the native layer is retained while the calendar UI only exists while visible.
  - **L38:** `memo()` wraps the component, preventing re-renders when props don't change (the component has no props).
  - **L41:** `layerRef` is a `useRef<View | null>` to hold a reference to the native View for direct `setNativeProps` manipulation.
  - **L45–49:** `useSyncExternalStore` subscribes to `historyFilterHostController`. The subscribe function is `historyFilterHostController.subscribe`, and both the client and server snapshot getters are `historyFilterHostController.getSnapshot`. This is the standard pattern for external state management in React 18+.
  - **L54–61:** `writeVisibilityNow` is a `useCallback`-wrapped function that uses `layerRef.current?.setNativeProps()` to directly manipulate native properties: `accessibilityElementsHidden`, `importantForAccessibility`, `pointerEvents`, and `style` (toggling between `layerVisible` and `layerHidden`). This bypasses React's reconciliation for immediate visual feedback.
  - **L65–68:** `useEffect` registers `writeVisibilityNow` as a visual applier on the controller. The cleanup function (returned by `registerVisualApplier`) unregisters it when the component unmounts.
  - **L72–76:** `useEffect` registers an interaction lifecycle handler that re-asserts native pointer events and opacity on `phase === 'resume'`. This prevents stale iOS Fabric `nativeProps_DEPRECATED` from leaving the host blocking touches after app resume.
  - **L79–81:** `closeHost` is a simple `useCallback` wrapper around `hideHistoryFilterHost()`.
  - **L84–97:** `useEffect` adds an Android `hardwareBackPress` listener. When the filter is visible, it calls `closeHost()` and returns `true` (consuming the event). When not visible, it returns `false` (letting other handlers process the back press). Cleanup removes the listener.
  - **L99–100:** `active` is derived from `snapshot.visible` — the current visibility state from the external store.
  - **L102–133:** JSX return. The outer `View` uses `pointerEvents="box-none"` to create a transparent touch passthrough frame. The inner `View` (the layer) has dynamic `pointerEvents`, `accessibilityElementsHidden`, and `importantForAccessibility` based on `active`. When `active` is true, it renders `IosRetainedSlideLayer` wrapping `HistoryFilterScreen` with `hosted`, `hostedActive`, and `onHostedBack` props. When not active, it renders `null` to avoid idle SharedValues/GestureDetectors.
  - **L136–166:** `StyleSheet.create` defines four styles: `hostRoot` (absolute fill, elevation/zIndex 42), `layer` (absolute fill, transparent background), `layerHidden` (elevation 0, opacity 0, zIndex 0), and `layerVisible` (elevation 43, opacity 1, zIndex 43). The elevation values are carefully chosen to sit above History tab chrome but below ActionSheet (9999) and RegisterLaunch (50).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this is a pure UI component with no network calls.

- **Strengths:**
  - L45–49: `useSyncExternalStore` is the correct React 18+ pattern for subscribing to external stores, avoiding common pitfalls of `useState` + `useEffect` for external state.
  - L54–61: Using `setNativeProps` for immediate visibility changes bypasses React's batching, providing instant visual feedback on tap — critical for a filter overlay that users expect to appear immediately.
  - L72–76: The interaction lifecycle handler for iOS Fabric resume is a thoughtful edge case fix for stale native props after app backgrounding.
  - L84–97: Android back button handling correctly checks visibility before consuming the event, allowing other screens to handle back presses when the filter is closed.
  - L122–130: Conditionally rendering the filter screen only when `active` avoids unnecessary resource consumption (SharedValues, GestureDetectors) when the filter is closed.
  - L139–144: Elevation/zIndex values are well-documented with references to competing layers (ActionSheet at 9999, RegisterLaunch at 50).

- **Issues, Bugs & Risks:**
  - **L45–49:** `useSyncExternalStore` is called with `historyFilterHostController.subscribe` and `historyFilterHostController.getSnapshot` without binding. If these are instance methods rather than standalone functions, they may lose their `this` context. This depends on the controller's implementation.
  - **L54–61:** `setNativeProps` is used for visibility toggling, but the same properties are also set via React props at L115–118. This creates a dual-source-of-truth risk: if React re-renders and sets props while `setNativeProps` has already been called, the native props may be overwritten or conflict.
  - **L65–68:** The dependency array `[writeVisibilityNow]` is correct since `writeVisibilityNow` is wrapped in `useCallback` with `[]` deps. However, if the controller's `registerVisualApplier` method changes identity between renders, the effect won't re-register.
  - **L115–118:** The React props (`pointerEvents`, `accessibilityElementsHidden`, `style`) duplicate the `setNativeProps` calls from L55–60. This is intentional (native props for immediate feedback, React props for re-render consistency), but it means every state change triggers both paths, which could cause visual flicker if the timing is off.
  - **L100:** `snapshot.visible` assumes the controller's snapshot always has a `visible` property. If the controller's state shape changes, this will silently become `undefined` (falsy), which may coincidentally work but is fragile.

- **Recommended Changes & Improvements:**
  - Add a comment explaining the intentional duplication between `setNativeProps` (L55–60) and React props (L115–118), clarifying that `setNativeProps` provides immediate feedback while React props ensure consistency after re-renders.
  - Verify that `historyFilterHostController.subscribe` and `historyFilterHostController.getSnapshot` are bound or standalone functions to avoid `this` context loss with `useSyncExternalStore`.
  - Consider adding a `testID` to the `HistoryFilterScreen` component for testing, as the current `testID` is only on the wrapper layers.
  - Add a unit test that verifies the Android back button handler returns `false` when the filter is not visible, to prevent regression.
  - Document the elevation/zIndex values (L143–144, L155–157, L161–164) in a central style constants file to prevent layer conflicts as the app grows.


---
<!-- chunk:m14-c003 in=5708 out=5068 verified=true -->

## `src/features/history/historyFilterHostController.ts` (Lines 1–193 of 193)

- **Purpose:** This file implements a singleton controller for managing the open/closed visibility state of the History Filter layer (a pre-mounted overlay panel toggled by a clock icon on the History screen). It avoids router navigation by controlling a layer that is always present in the component tree, toggling visibility imperatively via a "visual applier" function registered by the consumer. The controller follows a publish-subscribe pattern, storing an immutable snapshot of state (`visible` + `revision` counter) and notifying listeners on changes. It is intended to survive React Native / Expo hot reloads by stashing itself on `globalThis`.

- **Why We Use It:** The History screen needs to show a filter panel instantly—without a route transition—so that first-paint latency is zero. A pre-mounted, visibility-toggled layer achieves this. The controller encapsulates visibility state so that the History screen, the filter host component, and the tab layout can all coordinate without owning the state themselves. The revision counter prevents stale `hide` calls from closing a newer opening. This pattern is common in mobile navigation shells where performance matters.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–23:** Block comment header. Documents the file's purpose ("keeps track of whether the History Filter layer is open or closed"), rationale ("tapping the clock icon should open the filter at once"), architecture (pre-mounted layer, fast function that changes native view directly before React redraws), and enumerates the main pieces. Also lists consumers: History screen (`show`), filter host layer (`hide`, `listen`), tab layout (`hide`).

  - **L25–30:** JSDoc for the controller concept. Describes it as a "sidebar-style retained host controller" for the History date filter. Key insight: "no router.push is required for first paint" and "back only flips visibility so return to History stays lag-free."

  - **L32–39:** `HistoryFilterHostSnapshot` type: a `Readonly` object with `revision: number` and `visible: boolean`. The comment explains the revision is a monotonically-increasing counter so a caller can hide only the opening it started (prevents stale-hide race). The `Readonly` wrapper prevents accidental mutation.

  - **L41–44:** `HistoryFilterHostVisualApplier` type: `(visible: boolean) => void`. This is the fast imperative callback that the host layer registers to show/hide the native view immediately, bypassing React's render cycle.

  - **L46–57:** `HistoryFilterHostController` type: a `Readonly` object with six methods: `getSnapshot()`, `hide(revision?)`, `isVisible()`, `registerVisualApplier(applier)`, `show()`, and `subscribe(listener)`. Each method's purpose is documented in the comment.

  - **L59–63:** `CLOSED` constant: a frozen initial snapshot with `revision: 0` and `visible: false`. Comment explains it is frozen "so nobody can change it by mistake."

  - **L65–67:** `HISTORY_FILTER_HOST_CONTROLLER_VERSION = 1`. Comment explains this is a shape version: raising it forces a fresh controller on hot reload instead of reusing an incompatible old one.

  - **L69–77:** `createHistoryFilterHostController()` factory function. Creates three closure-scoped variables: `listeners` (a `Set<() => void>`), `visualApplier` (initially `null`), and `snapshot` (initialized to `CLOSED`). The comment labels each variable's purpose.

  - **L79–83:** `publish` helper. Assigns `snapshot = next` then calls every listener. This is the single notification point; all state changes flow through here.

  - **L85–86:** The returned object is `Object.freeze`'d, making the controller's public API immutable. `getSnapshot` returns the current `snapshot` closure variable.

  - **L88–110:** `hide(revision?)` method. **L92–94:** If a `revision` argument is provided and doesn't match the current snapshot's revision, returns `false` immediately—stale-hide guard. **L97–100:** If already closed, calls `visualApplier?.(false)` as a safety sync (in case the visual state drifted), but returns `false` since no state change occurred. **L103–107:** Otherwise, applies `visualApplier?.(false)` first (fast visual feedback), then publishes a new frozen snapshot with incremented revision and `visible: false`. Returns `true` to indicate a real hide happened.

  - **L112:** `isVisible()` delegates to `snapshot.visible`.

  - **L114–125:** `registerVisualApplier(applier)`. Sets `visualApplier` to the new applier, then immediately calls `applier(snapshot.visible)` to synchronize the visual state with the current logical state (L118). Returns an unregister function that only nulls `visualApplier` if it still references the same applier—prevents a newer registration from being accidentally unregistered (L121).

  - **L127–138:** `show()`. Increments revision, calls `visualApplier?.(true)` first (fast), publishes new frozen snapshot with `visible: true`. Returns the new revision so the caller can later pass it to `hide` for a guarded close.

  - **L140–144:** `subscribe(listener)`. Adds to the `Set`, returns a removal closure. Uses `Set` so duplicate subscriptions are naturally deduplicated.

  - **L148–154:** `HistoryFilterHostControllerGlobal` type extends `typeof globalThis` with two optional properties: `__rtx5HistoryFilterHostController` and `__rtx5HistoryFilterHostControllerVersion`. Cast on L154.

  - **L155–156:** Reads any previously stashed controller from `globalThis`.

  - **L161–167:** The singleton export `historyFilterHostController`. The ternary reuses the existing global controller only if: it exists, its version matches the current version constant, and it still has `show` and `registerVisualApplier` as functions (duck-typing sanity check). Otherwise creates a fresh one. This guards against hot reload replacing the controller with an incompatible shape.

  - **L170–171:** Stores the chosen controller and its version back onto `globalThis` for future hot reloads.

  - **L173–178:** `showHistoryFilterHost()` — convenience wrapper calling `historyFilterHostController.show()`.

  - **L180–185:** `hideHistoryFilterHost(revision?)` — convenience wrapper with optional revision guard.

  - **L187–193:** `isHistoryFilterHostVisible()` — convenience wrapper for visibility check.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side state management module.

- **Strengths:**
  - **L36–39, L60–63, L104–107, L132–135:** Immutability enforced via `Readonly` type and `Object.freeze` on every snapshot, preventing accidental mutation bugs.
  - **L92–94:** The revision-guarded `hide` is a well-designed race condition prevention pattern, critical for concurrent show/hide sequences in async mobile environments.
  - **L116–125:** The `registerVisualApplier` pattern with self-referential unregister guard (L121: `if (visualApplier === applier)`) prevents stale closures from unregistering a newer registration.
  - **L161–167:** Hot-reload survival with version checking and duck-type validation is robust for React Native development workflows.
  - **L65–67:** Version constant pattern is forward-compatible; future shape changes can increment the version to force controller recreation.
  - **L140–144:** Using `Set` for listeners provides natural deduplication, unlike an array that would need manual duplicate checks.

- **Issues, Bugs & Risks:**
  - **L75:** The `listeners` Set uses `forEach` (L82) for iteration. If a listener removes itself or another listener during iteration (e.g., an `once` pattern), JavaScript `Set.forEach` behavior with concurrent mutation is implementation-dependent and could skip or re-invoke callbacks. A safer pattern would iterate over a snapshot copy: `[...listeners].forEach(...)`.
  - **L82:** No error handling around `listener()` invocation. If one listener throws, the remaining listeners in the `Set` will not be called, and the exception propagates to the caller of `publish`. A `try/catch` per listener (or `try/catch` wrapping `forEach`) would be more resilient.
  - **L97–99:** When `hide` is called on an already-closed layer, `visualApplier?.(false)` is still called. This is documented as intentional ("make sure the screen agrees") but could cause unnecessary native bridge calls if the visual state is already in sync. This is a minor performance concern, not a bug.
  - **L148–167:** Global variable pollution (`__rtx5HistoryFilterHostController`). In production builds (non-hot-reload), this is unnecessary and adds a small surface area for cross-module coupling via global state. Consider guarding the global stash behind `__DEV__`.
  - **L161–167:** The duck-type checks (`typeof existing.show === 'function'`) are good but don't check all six methods on the controller. A corrupted or partially-initialized controller could pass these checks but be missing other methods.

- **Recommended Changes & Improvements:**
  - **L82:** Change `listeners.forEach((listener) => listener())` to `[...listeners].forEach((listener) => { try { listener(); } catch (e) { console.error(e); } })` for resilience against individual listener failures and concurrent Set mutation.
  - **L161–167:** Guard the global stash pattern with `if (__DEV__)` to avoid polluting `globalThis` in production builds.
  - **L164–165:** Consider checking all exported methods (`typeof existing.hide === 'function'`, etc.) rather than just two, for a more thorough duck-type check.
  - Add a `destroy()` or `dispose()` method to the controller for explicit cleanup of listeners and visual applier, which would be useful for testing and for teardown in navigation stack removal.

---

## `src/features/history/HistoryFilterScreen/dateUtils.ts` (Lines 1–170 of 170)

- **Purpose:** This file provides pure date/calendar utility functions for the History Filter screen's calendar grid. It exports period preset labels, English day/month name arrays, a `SelectionMode` type, and functions for: computing days in a month, finding the first weekday column, calculating Monday–Sunday week ranges, converting dates to/from `"YYYY-MM-DD"` string keys, and formatting dates in English or locale-specific formats. These helpers are used by the History filter screen's calendar component.

- **Why We Use It:** The History screen has a date-range filter with a calendar grid that needs to lay out days in a Monday-first grid, support preset periods ("Last week", "Last 3 months"), and display localized month/weekday names. Rather than embedding date logic inside the UI component, these are extracted as pure, testable functions. The Monday-first convention aligns with ISO 8601 and is the expected layout in most trading/history UIs.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–18:** Block comment header. Describes the file as "small date helpers for the calendar on the History filter screen." Enumulates main pieces: presets, day/month names, calendar maths, date keys, formatting. Notes these are "pure functions (no screen, no saved state), so they are easy to test." Identifies consumer: the History filter screen.

  - **L20–22:** JSDoc: "Pure date / calendar helpers for the history filter calendar grid."

  - **L24–37:** `PRESETS` constant array: `['All time', 'Today', 'Last week', 'Last month', 'Last 3 months', 'Last 6 months', 'Last year', 'Custom']`. Comment explains "Custom" lets the user pick own dates. These are display-order strings used directly as button labels on the filter UI.

  - **L39–45:** `DAYS` array: `['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']` — English weekday abbreviations for fallback. `MONTHS` array: full English month names. Comment explains these are "used when the phone cannot format dates in its own language."

  - **L47–50:** `SelectionMode` type: `'range' | 'single' | 'week'`. Comment explains: "How taps on the calendar select dates: a From/To range, one day, or a whole week."

  - **L52–58:** `getDaysInMonth(year, month)`. Uses the classic JavaScript trick: `new Date(year, month + 1, 0).getDate()` — day 0 of the next month gives the last day of the current month. Comment explains "Day 0 of the next month is the last day of this month." Note: `month` is 0-indexed (January = 0).

  - **L60–68:** `getFirstDayOfMonth(year, month)`. Returns the Monday-first column index (0=Monday, 6=Sunday) of the 1st of the month. Converts JavaScript's `getDay()` (0=Sunday) to Monday-first via `day === 0 ? 6 : day - 1`. The inline comment on L67 explicitly notes "Monday-first."

  - **L70–86:** `getWeekDates(date: Date): [Date, Date]`. Returns `[monday, sunday]` tuple for the ISO week containing `date`. L77: `mondayOffset = day === 0 ? -6 : 1 - day` — Sunday (day=0) goes back 6 days, Monday (day=1) offset is 0, etc. L78–79: Creates a copy of `date` then adjusts to Monday. L82–83: Sunday is Monday + 6 days. L85: Returns the tuple. This uses `setDate()` which correctly handles month/year boundaries.

  - **L88–94:** `toDateKey(year, month, day)`. Produces `"YYYY-MM-DD"` string. L93: `month + 1` converts from 0-indexed to 1-indexed, `padStart(2, '0')` ensures two-digit month and day. Comment on L91 notes the month is stored from 0, so 1 is added.

  - **L96–98:** Comment block: explains the reverse operation, returns `null` for invalid input. L98 has an inline JSDoc: "Parses a calendar key as local time instead of UTC midnight."

  - **L99–117:** `fromDateKey(value: string): Date | null`. L100: Regex `/^(\d{4})-(\d{2})-(\d{2})$/` validates format. L103: Returns `null` if regex doesn't match. L105–107: Extracts year, month (minus 1 for 0-indexed), day. L110: Constructs `new Date(year, month, day)` in local time—comment on L109 explains this avoids UTC midnight shifting. L114–116: Validates the constructed date by comparing all three components; if JavaScript rolled the date over (e.g., February 31 → March 2), returns `null`. This correctly rejects invalid dates like `2024-02-31`.

  - **L119–124:** `formatDate(d: Date)`. English format: `"8 May 2024"`. Uses `MONTHS[d.getMonth()].slice(0, 3)` to get 3-letter abbreviation ("May" stays "May", "January" becomes "Jan").

  - **L126–136:** `formatLocalizedDate(d, locale)`. Uses `Intl.DateTimeFormat` with `{ day: 'numeric', month: 'short', year: 'numeric' }`. L133: `catch` block falls back to English `formatDate(d)`. The `catch` without a parameter binding is valid ES2019+ syntax.

  - **L138–148:** `formatMonthYear(year, month, locale)`. Uses `Intl.DateTimeFormat` with `{ month: 'long', year: 'numeric' }` on a first-of-month date. L146: Fallback uses the English `MONTHS` array. Note: the fallback doesn't use the short 3-letter form, producing e.g. "January 2024" instead of "Jan 2024"—this is intentional for a title/header context where full names are more appropriate.

  - **L150–169:** `getWeekdayLabels(locale)`. Uses `Intl.DateTimeFormat` with `{ weekday: 'short' }`. L159: Uses August 2, 2021 (a known Monday) as a reference point. L161–165: Maps over `DAYS` array, computing each weekday by adding an offset to the Monday reference. L167: Falls back to the hardcoded English `DAYS` array if `Intl` throws. The approach of deriving weekday labels from a known-Monday reference date is locale-safe and avoids manual date arithmetic for localization.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. These are pure client-side utility functions with no network calls.

- **Strengths:**
  - **L56–58:** Classic `new Date(year, month + 1, 0)` trick for `getDaysInMonth` is correct and handles leap years automatically.
  - **L63–68:** The Monday-first conversion `day === 0 ? 6 : day - 1` is correct and well-documented.
  - **L99–117:** `fromDateKey` validates both format (regex) and logical validity (round-trip check), correctly rejecting impossible dates like February 31.
  - **L130–136, L142–148, L154–169:** All three `Intl`-based formatters have `try/catch` fallback to English, making the code resilient to unsupported locales.
  - **L159:** Using August 2, 2021 as a Monday anchor is a well-known technique that avoids manual weekday computation.
  - All functions are pure (no side effects, no global state, no network calls), making them trivially unit-testable.
  - **L28–37:** The `PRESETS` array is a simple constant, easy to extend or localize.

- **Issues, Bugs & Risks:**
  - **L73–86 (`getWeekDates`):** The function uses `new Date(date)` to copy the input date, then mutates the copy via `setDate()`. However, `new Date(date)` creates a new Date from a Date—this works but creates a new object whose internal time is a copy. The `setDate()` call then modifies this copy. If `date` has time components (hours, minutes, seconds, milliseconds), those are preserved in the copy, which may cause subtle comparison issues downstream (e.g., `===` comparisons would fail against a midnight-normalized date). Consider normalizing to midnight: `monday.setHours(0, 0, 0, 0)`.
  - **L93 (`toDateKey`):** If `year` is less than 1000 (e.g., year 999), the output would be `"999-05-08"` rather than `"0999-05-08"`, which wouldn't round-trip correctly through `fromDateKey`'s regex. This is unlikely in practice for a trading app but is a theoretical edge case.
  - **L100 (`fromDateKey`):** The regex allows month `00` and day `00` which would fail the round-trip check at L114 but only after constructing an invalid Date object. The behavior is correct (returns `null`) but a stricter regex (e.g., validating month 01–12) could fail faster.
  - **L122–124 (`formatDate`):** The `.slice(0, 3)` abbreviation is locale-independent English-only truncation. For months like "September" → "Sep" (3 chars) vs "September".slice(0,3) = "Sep", this works. But this is not the same as `Intl`'s locale-aware short form. If this function is ever used where a localized string is expected, it could produce inconsistent output.
  - **L161 (`getWeekdayLabels`):** The `DAYS.map((_, offset) => ...)` discards the array values and uses only the offset. While functional, this is slightly unconventional; `Array.from({ length: 7 }, (_, offset) => ...)` would be more explicit about the intent.

- **Recommended Changes & Improvements:**
  - **L78–79:** Consider normalizing the returned Monday and Sunday dates to midnight (`monday.setHours(0, 0, 0, 0)`, `sunday.setHours(0, 0, 0, 0)`) to avoid time-component mismatches in downstream date comparisons.
  - **L100:** Consider a stricter regex for `fromDateKey` that validates month range (01–12) and day range (01–31) to fail fast rather than relying on the round-trip validation.
  - **L122–124:** If `formatDate` is used alongside `formatLocalizedDate`, ensure callers don't mix them in ways that produce inconsistent display formats. Consider documenting that `formatDate` is the English-only fallback, not the primary formatter.
  - Add unit tests for edge cases: December 31 (year boundary), February 28/29 (leap year), Sunday input to `getWeekDates` (offset = -6), and invalid date keys like `"2024-13-01"`.


---
<!-- chunk:m14-c004 in=9793 out=6178 verified=true -->

## `src/features/history/HistoryFilterScreen/HistoryFilterScreen.tsx` (Lines 1–650 of 718)

- **Purpose:** This file implements the History Filter screen for an RTX5 trading terminal mobile app (React Native / Expo). It provides users with a dual-mode filter interface: a list of predefined time period presets ("All time", "Today", "Last week", etc.) and an interactive calendar for selecting custom date ranges. The chosen filter is persisted in a user preferences store and consumed by the History tab to control which trade history records are displayed.

- **Why We Use It:** The screen exists to give traders quick access to time-windowed history filtering. It supports two rendering modes — a normal navigation route and a "hosted" mode where it is drawn as an overlay on top of the History tab via a `HistoryFilterHost`, enabling instant show/hide without full route transitions. The use of `useMemo`/`useCallback` throughout ensures minimal re-renders on a complex interactive screen (calendar grid, preset list). The pattern of computing derived state (e.g., `isInRange`, `canNavigateNextMonth`) via memoized callbacks allows the calendar grid rows to be pure-render components that only recalculate when their dependencies change.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–22:** File header comment block. Documents the screen's purpose (choosing date filters for trade history), the UI layout (top bar, preset list, calendar card with month navigation and day grid), the data flow (saved to `userPreferences` store, read by History screens), and the dual-mode operation (normal route vs. hosted overlay). The comments describe date helpers from `dateUtils` and style generation from `styles`.

  - **L26:** Imports `FastPressable` aliased as `Pressable`. This is a custom React Native `Pressable` replacement that responds to touch events faster than the standard implementation, used throughout the app for performance-critical tap targets.

  - **L30–35:** JSDoc block. Summarizes the component as providing "an interactive calendar and preset toggle interface for explicitly defining the time window of historical trades to pull from the backend."

  - **L36–43:** Imports `React`, `useState`, `useMemo`, `useCallback`, `useRef` from React; `View`, `Text`, `ScrollView`, `Platform`, `useWindowDimensions` from `react-native`. These provide the core React rendering primitives and platform detection.

  - **L44:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — the icon library used for back arrows, check circles, and chevron navigation throughout the screen.

  - **L45:** Imports `router` from `expo-router` — used for programmatic navigation back to the History tab.

  - **L46:** Imports `useSafeAreaInsets` from `react-native-safe-area-context` — provides device-specific safe area measurements (notch, status bar, home indicator) so content is not hidden behind system UI.

  - **L47:** Imports `Screen` component and `SCREEN_H_PAD` constant — a shared layout wrapper used across the app, with a standard horizontal padding constant.

  - **L48:** Imports `useTranslation` — the app's i18n hook, returning `t` (translation function) and `language` (locale code for date formatting).

  - **L49:** Imports `useUserPreferences` — a Zustand (or similar) store selector for persisted user settings. The screen reads and writes `historyRange`, `historyFromMs`, `historyToMs`, `setHistoryRange`, and `setHistoryDateRange` from this store.

  - **L50:** Imports `useTheme` — provides the current theme's color palette (e.g., `T.text`, `T.accent`, `T.textMuted`) for dynamic styling.

  - **L51:** Imports `safeRouterBack` — a utility that safely navigates back, falling back to a specified route if there is no previous screen.

  - **L53–61:** Imports date utilities from `./dateUtils`: `PRESETS` (the array of preset period names), `fromDateKey` (string `"YYYY-MM-DD"` → `Date`), `formatLocalizedDate` (Date → locale-aware string), `formatMonthYear` (year+month → month title string), `getDaysInMonth`, `getFirstDayOfMonth`, `getWeekdayLabels`, `toDateKey` (year+month+day → `"YYYY-MM-DD"` string).

  - **L62:** Imports `makeHistoryFilterStyles` — a factory function that generates the StyleSheet object given a theme object `T`.

  - **L63:** Imports `resolveEffectiveHistoryDateRange` — a function from a sibling module that resolves the actual start/end milliseconds from the stored range configuration (handling presets like "Today" → computed from current date, vs. custom ranges stored as explicit timestamps).

  - **L65–74:** Type definition for `HistoryFilterScreenProps`. The type is `Readonly` and has three optional properties: `hosted` (boolean, indicates overlay mode), `hostedActive` (boolean, indicates whether this instance is the currently visible layer), and `onHostedBack` (callback to dismiss the overlay). The comment explains these are only used in the hosted scenario.

  - **L76–83:** Component function signature. Uses destructured props with defaults: `hosted = false`, `hostedActive = false`, `onHostedBack` (no default). The empty default `= {}` on the destructuring allows the component to be rendered with no props at all (standalone route usage).

  - **L84–85:** Destructures `t` and `language` from `useTranslation()`. The comment explains `t` translates text keys into the user's language, and `language` is used for locale-aware date formatting.

  - **L87–93:** Five individual `useUserPreferences` selector subscriptions. Each subscribes to exactly one slice of the preferences store: `historyRange` (the preset name or custom label), `historyFromMs` and `historyToMs` (epoch milliseconds for custom range boundaries), `setHistoryRange` (action to save a preset), and `setHistoryDateRange` (action to save a custom date range). The comment explains this granular subscription pattern minimizes unnecessary re-renders.

  - **L95–97:** Computes `themeActive` as `!hosted || hostedActive` — a hidden pre-built copy of the screen (hosted but not active) skips theme updates. `useTheme` is called with `{ active: themeActive }` to control whether it subscribes to theme changes.

  - **L99–100:** Calls `useSafeAreaInsets()` to get `insets` — the device's safe area measurements (top, bottom, left, right) for positioning content away from notches and system bars.

  - **L102–104:** Calls `useWindowDimensions()` to get `viewportWidth` and `fontScale`. Computes `contentWidth` by subtracting left and right insets from viewport width. These values drive the responsive layout decision on the next line.

  - **L106–108:** Computes `stackDateFields` — a boolean flag that is `true` when the content area is narrower than 360 pixels or the user's font scale exceeds 1.2. When `true`, start/end date boxes stack vertically instead of being side by side. This is a responsive design accommodation for narrow screens and accessibility (large text).

  - **L110–112:** `useMemo` for styles: `makeHistoryFilterStyles(T)` is called and memoized on `[T]`. This ensures the StyleSheet object is only recreated when the theme object changes, avoiding unnecessary style recomputation on every render.

  - **L114–118:** `useMemo` for `initialRange`: calls `resolveEffectiveHistoryDateRange(historyRange, historyFromMs, historyToMs)` and memoizes on `[historyRange, historyFromMs, historyToMs]`. This converts the stored filter configuration into concrete `fromMs`/`toMs` epoch values, resolving presets like "Today" into actual date boundaries.

  - **L120–124:** `useMemo` for `initialCalendarDate`: defaults to `new Date()` (today) if `initialRange.fromMs` is null, otherwise creates a `Date` from `initialRange.fromMs`. Memoized on `[initialRange.fromMs]`.

  - **L126–137:** `useMemo` for `initialStartDate`: converts `initialRange.fromMs` into a `"YYYY-MM-DD"` key string using `toDateKey(year, month, date)`, or `null` if `fromMs` is null. This key is used by the calendar grid to mark which day cells are selected. Depends on both `initialRange.fromMs` and `initialCalendarDate`.

  - **L139–143:** `useMemo` for `initialEndDate`: similar to `initialStartDate` but for `initialRange.toMs`. Returns `null` if `toMs` is null, otherwise a date key string. Depends only on `[initialRange.toMs]`.

  - **L145–148:** Computes `initialCustomMode` — `true` if the saved `historyRange` is literally `'Custom'` or is not found in the `PRESETS` array. This detects whether the stored filter is a custom range (whose label would be a formatted date string, not a preset name) and should open the calendar immediately.

  - **L150–155:** Three `useRef` declarations: `scrollRef` (reference to the `ScrollView` for programmatic scrolling), `calendarOffset` (stores the Y position of the calendar card for scroll-to calculations), and `revealCalendarOnLayout` (a flag that triggers a scroll-to-calendar action once the calendar has been laid out, initialized to `initialCustomMode`).

  - **L157–163:** Five `useState` declarations: `calYear`/`calMonth` (the currently displayed month/year in the calendar, initialized from `initialCalendarDate`), `isCustom` (whether the custom date picker is shown, initialized from `initialCustomMode`), `startDate`/`endDate` (the selected date key strings, initialized from `initialStartDate`/`initialEndDate`).

  - **L165–170:** Two `useMemo` values: `weekdayLabels` (localized weekday names via `getWeekdayLabels(language)`, memoized on `[language]`) and `monthLabel` (formatted month/year title via `formatMonthYear(calYear, calMonth, language)`, memoized on `[calYear, calMonth, language]`).

  - **L172–180:** `useMemo` for `todayDate` (a `Date` created once via `new Date()`, memoized on `[]` — stable for the lifetime of the component) and `today` (its `"YYYY-MM-DD"` key string, memoized on `[todayDate]`). The comment notes "taken once when the screen opens."

  - **L182–185:** Computes `canNavigateNextMonth` — `true` only when the displayed month is before the current calendar month. This prevents users from navigating to future months since there is no future trade history. The comparison uses `<` for year and `===` + `<` for month.

  - **L187–189:** Computes `customPresetSelected` — `true` if `isCustom` state is true, or the stored `historyRange` is `'Custom'`, or the range is not in `PRESETS`. This determines the visual selection state of the "Custom" preset in the radio list.

  - **L191–226:** `handlePresetPress` function — handles tapping a preset period in the list. If the preset is `'Custom'`: sets `revealCalendarOnLayout` if the calendar isn't already open, scrolls to the calendar if it is, sets `isCustom(true)`, and if coming from a non-custom preset, clears start/end dates and resets the calendar to the current month. For any other preset: calls `setHistoryRange(preset)` to save it, sets `isCustom(false)` to close the calendar, and calls `handleBack()` to navigate away. **Potential issue on L223–225:** `setHistoryRange(preset)` is called without also clearing the custom date range state in the preferences store (only `setHistoryRange` is called, not `setHistoryDateRange`). This may leave stale `historyFromMs`/`historyToMs` values in the store, though `resolveEffectiveHistoryDateRange` likely handles this by ignoring `fromMs`/`toMs` for known presets.

  - **L228–251:** `handleDayPress` — a `useCallback` memoized on `[startDate, endDate]`. Implements the date range selection logic: first tap sets `startDate` and clears `endDate`; second tap before the first swaps them (using string comparison since `"YYYY-MM-DD"` sorts correctly as text); second tap on or after the first sets `endDate`. This enables an intuitive "tap start, tap end" or "tap start, tap earlier date to auto-swap" interaction.

  - **L253–264:** Three `useCallback` helpers: `isInRange` (checks if a key falls between `startDate` and `endDate` inclusive, returns false if either is null), `isStart` (checks if key equals `startDate`), and `isEnd` (checks if key equals `endDate`). These are used by the calendar grid rendering to apply range-highlighting styles.

  - **L266–293:** `applyCustomRange` function — saves the custom date range and navigates back. Uses `fromDateKey` to parse the `startDate` and `endDate` strings back into `Date` objects (L270–271). Guards against parse failures (L274). Computes a human-readable label: single date if start equals end, or `"start – end"` format with em dash (L278–281). Calls `setHistoryDateRange` with start of day (`00:00:00.000`) and end of day (`23:59:59.999`) to include the full end date (L284–288). Sets `isCustom(false)` and calls `handleBack()`. **Note on L284–286:** `sDate.setHours(0,0,0,0)` and `eDate.setHours(23,59,59,999)` mutate the `Date` objects in place and return the timestamp as a number, which is the expected behavior for `setHistoryDateRange`.

  - **L295–312:** `prevMonth` and `nextMonth` functions — calendar month navigation. `prevMonth` wraps from January (month 0) to December (month 11) of the previous year. `nextMonth` is guarded by `canNavigateNextMonth` and wraps from December to January of the next year. Neither function uses `useCallback`, which means they are recreated on every render — this is acceptable for event handlers attached to simple elements but could cause unnecessary re-renders if passed to memoized children.

  - **L314–325:** `handleBack` — a `useCallback` memoized on `[hosted, onHostedBack]`. In hosted mode, it calls `onHostedBack()` to let the parent dismiss the overlay. In normal route mode, it calls `safeRouterBack(router, '/(tabs)/history')` to navigate back to the History tab, with a fallback if no previous route exists.

  - **L327–354:** `calendarGrid` — a `useMemo` that builds a 2D array of `(number | null)[]` representing the calendar grid. It calculates `daysInMonth` and `firstDay` (weekday offset), then fills rows of 7 cells each. Leading nulls pad the first row to align day 1 with the correct weekday column. Trailing nulls pad the last row. This is a standard calendar grid construction algorithm. Memoized on `[calYear, calMonth]`.

  - **L356–367:** Two `useMemo` values for display labels: `selectedStartLabel` and `selectedEndLabel`. Each parses the date key string via `fromDateKey`, formats it with `formatLocalizedDate`, and returns `null` if the date is not set or parsing fails.

  - **L369–370:** `customSelectionReady` — a simple boolean (`Boolean(startDate)`) indicating whether the "Apply Custom Range" button should be enabled. The button is only active once a start date is selected.

  - **L372–424:** JSX return — the screen layout. `Screen` wrapper with `noBottomInset noSideInset` (the component handles its own spacing). Inner `View` with `s.page` style. Header area uses `s.header` with dynamic padding calculated from `insets.top` (status bar), `insets.left`, and `insets.right` (notch/side bars). The header contains: a back button `Pressable` with `activateOnPressIn`, `activateOnTouchStart`, `unstable_pressDelay={0}`, `hitSlop={16}`, and an `accessibilityLabel` for screen readers (L391–403); a centered title `Text` with `numberOfLines={2}`, `adjustsFontSizeToFit`, and `minimumFontScale={0.75}` (L406–415); and an empty spacer `View` for symmetry (L419). Below the header row, an intro text explains the screen's purpose (L423).

  - **L426–503:** The `ScrollView` contains the preset list. It uses `keyboardShouldPersistTaps="always"` and platform-specific `canCancelContentTouches` (L432–433). Dynamic `paddingBottom` adjusts based on whether the calendar is open (L439). The preset list renders `PRESETS.map(...)` as radio-style options (L452–502). Each option uses `Pressable` with `android_ripple={{ color: 'transparent' }}` (ripple disabled, selection shown via styling instead). The `selected` state uses a compound condition: for "Custom" it uses `customPresetSelected`; for others it checks `historyRange === preset && !isCustom` (L455–458). Each row has `accessibilityRole="radio"`, `accessibilityState={{ checked: selected }}`, and an `accessibilityHint` for the Custom option (L468–471). The visual rendering includes the preset name text (L481–483), a detail subtitle for "Custom" (L484–486), and a check/ellipse icon (L490–498).

  - **L505–521:** The calendar card is conditionally rendered when `isCustom` is true. It uses an `onLayout` handler to capture the calendar's Y offset and trigger a scroll-to animation if `revealCalendarOnLayout.current` is true (L512–521). The flag is consumed (set to false) after the first layout event to prevent repeated scrolls.

  - **L523–569:** Calendar heading ("Custom range" text), month navigation bar with previous/next chevron buttons. The previous button calls `prevMonth`, the next button calls `nextMonth` and is `disabled` when `!canNavigateNextMonth`. Both have `accessibilityLabel` and the next button also has `accessibilityState={{ disabled: !canNavigateNextMonth }}`.

  - **L572–650:** The day grid renders `calendarGrid.map(row => ...)` as rows of cells. Each cell: if `day === null`, renders an empty `View` (L586–588). Otherwise, computes `key` via `toDateKey`, then checks `isFuture` (key > today), `isToday`, `selected` (isStart or isEnd), `inRange` (isInRange && !selected), `isRangeStart`, and `isRangeEnd` (L593–601). Each day cell is a `Pressable` with dynamic styles for range highlighting, `disabled={isFuture}`, `accessibilityRole="button"`, `accessibilityLabel` with the full localized date, and `accessibilityState` with `disabled` and `selected` (L606–628). The day number text uses conditional styling for selected, today, in-range, and disabled states (L640–649).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side UI component that reads/writes to a local user preferences store. The resolved date range is presumably consumed by backend API calls elsewhere in the history feature.

- **Strengths:**
  1. **Granular state subscriptions (L89–93):** Each preference value has its own `useUserPreferences` selector, preventing cascading re-renders when unrelated store values change.
  2. **Extensive `useMemo`/`useCallback` usage (L112, L115–118, L121–124, L127–137, L139–143, L166–170, L173–180, L230–251, L254–264, L329–354, L357–367):** Every derived computation is memoized with precise dependency arrays, critical for a complex interactive screen with a calendar grid.
  3. **Accessibility (L399–400, L468–471, L537, L560–562, L620–628):** All interactive elements have `accessibilityRole`, `accessibilityLabel`, and `accessibilityState` props, including dynamic disabled states for future dates and selection states for the radio presets.
  4. **Responsive layout (L106–108):** The `stackDateFields` flag gracefully handles narrow screens and large font sizes.
  5. **Safe area handling (L99–100, L379–386):** Uses `useSafeAreaInsets` consistently with `Math.max(insets.top, 0)` guards against negative insets.
  6. **Hosted mode optimization (L95–97):** The `themeActive` flag prevents unnecessary theme updates for hidden background instances.
  7. **Date range auto-swap (L241–244):** Tapping an earlier date as the second tap automatically swaps start/end, improving UX.

- **Issues, Bugs & Risks:**
  1. **L173 — `todayDate` memoized on `[]`:** This means `today` is computed once at component mount and never updated. If the user leaves the app open past midnight, `today` will be stale, and dates from the new day will incorrectly appear as "future" and be disabled. This is a subtle but real bug for users who keep the app open overnight.
  2. **L296–301, L304–312 — `prevMonth`/`nextMonth` not wrapped in `useCallback`:** These functions are recreated on every render. While this may not cause visible bugs, it could trigger unnecessary re-renders in any child component that receives them as props. More importantly, they lack dependency stability guarantees.
  3. **L223 — `setHistoryRange(preset)` does not clear custom date state:** When switching from a custom range back to a preset (e.g., "All time"), only `setHistoryRange` is called. The previously saved `historyFromMs`/`historyToMs` values remain in the store. If `resolveEffectiveHistoryDateRange` does not properly ignore these stale values for known presets, this could cause incorrect date filtering.
  4. **L230–251 — `handleDayPress` has `[startDate, endDate]` as dependencies:** This means a new function reference is created every time the user taps a day (twice, in fact — once for `setStartDate` and once for `setEndDate`, each triggering a re-render with a new `handleDayPress`). This could cause the entire calendar grid to re-render more times than necessary. Using a `useRef` to track current dates or a reducer pattern could reduce this.
  5. **L284–286 — `sDate.setHours(0,0,0,0)` mutates the Date object in place:** While functionally correct (the return value is the timestamp number), this is a side effect that could be confusing. The `fromDateKey` function on L270 creates a new Date, so mutation here is safe, but it's worth noting.
  6. **L594 — `isFuture` comparison `key > today` uses string comparison:** This works correctly only if both `key` and `today` are in `"YYYY-MM-DD"` format. If `today`'s format changes (e.g., due to a locale change in `toDateKey`), this comparison could silently break. A comment or assertion would add safety.
  7. **L582 — `calendarGrid.map((row, rowIdx) => ...)` uses `rowIdx` as the React key:** Using array index as key is generally discouraged in React, but acceptable here since the grid rows are fully replaced on month change (the entire array is recreated). However, if rows could be reordered, this would cause rendering bugs.
  8. **No cleanup of `revealCalendarOnLayout` ref:** The ref is initialized once but its lifecycle is not managed beyond L515 where it's set to false after consumption. If the component unmounts and remounts, the ref reinitializes, which is correct behavior for `useRef`.

- **Recommended Changes & Improvements:**
  1. **L173:** Replace `useMemo(() => new Date(), [])` with a `useEffect` + state pattern or a hook that tracks midnight transitions, so `today` updates if the component remains mounted across a day boundary. Alternatively, document that the screen is expected to be mounted/unmounted on navigation.
  2. **L296–312:** Wrap `prevMonth` and `nextMonth` in `useCallback` with `[calMonth, calYear, canNavigateNextMonth]` dependencies for consistency with other handlers and to prevent unnecessary child re-renders.
  3. **L223:** When selecting a preset, also call `setHistoryDateRange(null, null, preset)` or equivalent to clear stale custom date values from the store, ensuring no residual state interferes with future custom range selections.
  4. **L230–251:** Consider using `useReducer` for the date selection state machine (`startDate`/`endDate` pairs) to reduce re-renders. A single dispatch action could atomically update both dates, halving the number of re-renders per tap.
  5. **L582:** While `rowIdx` as key is acceptable for this use case, adding a comment explaining why index-based keys are safe here (the grid is fully recreated on month change) would improve maintainability.
  6. **General:** The `stackDateFields` computed variable (L108) is defined but never referenced in the visible code slice (lines 1–650). It is likely used in the remaining 68 lines (lines 651–718) that are not included in this slice. Verify its usage.


---
<!-- chunk:m14-c005 in=7276 out=6816 verified=true -->

## `src/features/history/HistoryFilterScreen/HistoryFilterScreen.tsx` (Lines 651–718 of 718)

- **Purpose:** This is the terminal rendering block of the `HistoryFilterScreen` component. It renders the bottom portion of the filter UI: the tail end of the preset period list, the "Start date" and "End date" display boxes, and a conditionally rendered footer bar containing the "Apply Custom Range" button. This is the final segment of the component file (lines 651–718 of 718).

- **Why We Use It:** This block provides the user with a visual confirmation of selected date range boundaries (start/end) and a clear call-to-action button to commit a custom date range filter on the trade history view. The conditional rendering (`isCustom ?`) ensures the "Apply" button only appears when the user has chosen a custom date range rather than a preset period, reducing visual clutter.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–657:** Closing tags (`</View>`, `</Pressable>`) for the preset period list items rendered inside a `.map()` loop. Line 654 closes the map iteration (`})`), line 655 closes the outer container `View`, and line 656 closes an outer wrapper `View`, indicating nested list/group rendering for period presets.
  - **L659–660:** Inline comment explaining the "Start date" and "End date" boxes. It clarifies that a dash (`—`) means no date chosen yet, and if only a start day is selected, the end mirrors the start.
  - **L661–662:** A `View` container with `s.selectionInfo` style. Inside it, another `View` wraps the date fields, applying `s.selectionFieldsStacked` when `stackDateFields` is true — a responsive layout toggle for small screens.
  - **L663–673:** Comment "Start date box." followed by a `View` styled with `s.selectionField` (and stacked variant). Inside: a `Text` with `s.selectionFieldLabel` displaying `t('Start date')` (i18n label), and another `Text` with `s.selectionFieldValue` displaying `selectedStartLabel ?? '—'` (em-dash fallback when no start is chosen).
  - **L675–683:** Comment "End date box." Same structural pattern. The end value displays `selectedEndLabel ?? selectedStartLabel ?? '—'`, implementing the comment's logic: if end is unset but start is set, the end displays the start value; if both are unset, a dash is shown.
  - **L684–688:** Closing `</View>` tags for the selection fields wrapper, selection info box, and a conditional block that renders only when `isCustom` is truthy (line 688 `null`).
  - **L689–690:** Closes the parent `View` and the `ScrollView` container.
  - **L692–701:** Comment explains the bottom bar. A conditional block renders only when `isCustom` is true. The `View` uses `s.footer` plus inline padding that accounts for safe-area insets (`insets.left`, `insets.right`) and a minimum bottom padding of 12 points via `Math.max(insets.bottom, 12)`.
  - **L702–711:** Comment: "The Apply button. It stays faded and disabled until a start day is chosen." The `Pressable` applies `s.applyBtnDisabled` and `disabled` prop both controlled by `!customSelectionReady`. `accessibilityRole="button"` and `accessibilityState={{ disabled: !customSelectionReady }}` provide screen-reader support. On press, `applyCustomRange` is called. The label text uses `t('Apply Custom Range')` for i18n.
  - **L712–718:** Closing tags for the footer `View`, the root `View`, and the `<Screen>` wrapper. Line 717 closes the component function body. Line 718 is a trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI rendering block with no network calls or API references.

- **Strengths:**
  - **L671, L681:** Nullish coalescing (`??`) with em-dash fallback provides graceful empty-state handling for unset dates.
  - **L681:** The `selectedEndLabel ?? selectedStartLabel ?? '—'` chain correctly implements the documented behavior (end mirrors start when end is unset).
  - **L704–708:** Disabled state is communicated through both visual styling (`applyBtnDisabled`) and accessibility (`accessibilityState.disabled`), which is a proper a11y pattern.
  - **L697–699:** Safe-area inset handling with `Math.max(insets.bottom, 12)` prevents content from being obscured by device notches or home indicators.

- **Issues, Bugs & Risks:**
  - **L706:** The `disabled` prop on `Pressable` is deprecated in newer React Native versions in favor of the `disabled` style callback approach. This may produce console warnings in future React Native upgrades.
  - **L671:** `selectedStartLabel` and `selectedEndLabel` are used but their origin and type safety are outside this slice — if they could be empty strings rather than `null`/`undefined`, the `??` operator would not trigger and an empty string would render instead of the em-dash.
  - **L693–713:** The footer is conditionally rendered based on `isCustom` but there is no `key` prop on the conditional block; if `isCustom` toggles rapidly, React may reuse the `Pressable` with stale `customSelectionReady` state (low risk given typical user interaction pacing).

- **Recommended Changes & Improvements:**
  - Consider using `selectedStartLabel || '—'` (logical OR) instead of `??` if empty strings are possible values, to ensure a visible placeholder in all edge cases.
  - Verify that `customSelectionReady` correctly resets to `false` when the user clears their selection, to prevent the Apply button from remaining enabled with stale data.

---

## `src/features/history/HistoryFilterScreen/index.ts` (Lines 1–9 of 9)

- **Purpose:** This is the barrel/entry-point file for the `HistoryFilterScreen` folder. It re-exports the `HistoryFilterScreen` component so consumers can import from the folder path rather than the full file path.

- **Why We Use It:** Following React/React Native convention, barrel files simplify import paths and encapsulate the module's public API. Consumers import `HistoryFilterScreen` from `'./HistoryFilterScreen'` (the folder) rather than `'./HistoryFilterScreen/HistoryFilterScreen'`, which is a cleaner module boundary.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–6:** A block comment identifying the file as the entry point, explaining it passes through the filter screen component for convenience imports.
  - **L8:** `export { HistoryFilterScreen } from './HistoryFilterScreen';` — Named re-export of the `HistoryFilterScreen` component from the co-located file with the same base name. This is the standard barrel pattern.
  - **L9:** Empty trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **L8:** Clean named re-export following standard module convention.
  - **L1–6:** Clear documentation explaining the file's purpose and usage pattern.

- **Issues, Bugs & Risks:** None observed in this slice. This is a trivial barrel file.

- **Recommended Changes & Improvements:**
  - No changes needed. This is a standard, well-documented barrel file.

---

## `src/features/history/HistoryFilterScreen/styles.ts` (Lines 1–212 of 212)

- **Purpose:** Defines all visual styles for the `HistoryFilterScreen`, including the top header bar, preset period list, calendar grid, selected-date display boxes, and the Apply button footer. Styles are built per theme (dark/light) and cached for reuse.

- **Why We Use It:** Separating styles into a dedicated file follows the established codebase pattern (colocated `styles.ts`). This enables theme-aware styling through a factory function pattern that pre-computes and caches style objects for the two standard themes (dark/light), avoiding re-creation on every render.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–12:** Block comment explaining the file's purpose, noting that colors come from the theme system, styles are built once at app load and reused, and the file is consumed by the History Filter screen.
  - **L14:** Imports `StyleSheet` from `react-native` for style creation.
  - **L15:** Imports `GDark`, `GLight`, and `ThemeColors` type from the glass theme module — these are the standard dark and light theme color objects used throughout the app.
  - **L16:** Imports `FONT_SIZE` and `FONT_WEIGHT` from the typography theme module for consistent text styling.
  - **L18–19:** Comment and the `createHistoryFilterStyles` factory function signature accepting `T: ThemeColors`. This factory builds all screen styles for a given theme.
  - **L20–23:** `StyleSheet.create` call. `screen` style sets background to `T.bg`. `page` style uses `flex: 1` for full-height layout with theme background.
  - **L25–31:** Header styles. `header` has `paddingBottom: 12` and theme background. Comment explains buttons are at least 44pt for tap accessibility.
  - **L32–40:** `headerRow` uses `minHeight: 44`, row direction, center alignment. `headerBackButton` is a 44×44 centered container. `headerSideSlot` is a 44×44 empty placeholder for layout balance.
  - **L41:** `headerTitleWrap` uses `flex: 1, minWidth: 0, paddingHorizontal: 8` — `minWidth: 0` prevents flex item overflow issues common in React Native.
  - **L43–50:** `headerTitle` style: centered text using `FONT_SIZE.title`, `lineHeight: 24`, `FONT_WEIGHT.medium`, and `T.text` color.
  - **L52–55:** Scroll area styles. `scrollView` is `flex: 1`. `scrollContent` has `flexGrow: 1, paddingTop: 16`. `contentColumn` constrains to `maxWidth: 600` and centers — this prevents content from stretching too wide on tablets.
  - **L57–68:** `intro` style: muted color, base font size, centered, 4pt top margin, 4px horizontal padding, full width capped at 600, self-centered.
  - **L70–72:** `sectionHeader` has 8pt bottom margin. `sectionTitle` uses xl font size, uiSemibold weight, 22px line height.
  - **L74–81:** `presetList` is a rounded box (`borderRadius: 10`) with hidden overflow, 1px border, and glass2 background.
  - **L83–97:** Option/period row styles. `optionPressTarget` has `minHeight: 52` and hidden overflow. `option` has padding, row direction, center alignment, 12px gap, and glass2 background. `optionDivider` uses `StyleSheet.hairlineWidth` for a crisp 1px border. `optionSelected` uses `T.accentGlow` for selected row background tinting.
  - **L99–105:** Row text styles. `optionCopy` wraps text with `flex: 1, minWidth: 0`. `optionText` uses lg size, medium weight. `optionTextSelected` overrides to accent color. `optionDetail` is a small muted hint. `optionStatus` is a 22×22 container for a check/status icon.
  - **L107–113:** Calendar card section: 24px top margin, 20px top padding, hairline top border for visual separation.
  - **L115–121:** `calendarHeading` has 14px bottom margin. `calendarSurface` has padding for the calendar grid.
  - **L123–127:** Month navigation bar. `monthNav` is a row with 44px min height. `monthNavButton` is 44×44. `monthNavButtonDisabled` uses `opacity: 0.32` for disabled state. `monthLabel` is flex-centered with xl font size.
  - **L129–133:** Day header row and cell styles. `dayHeaderRow` is a row with 6px bottom margin. `dayHeaderText` uses sm font, muted color, centered. `calRow` is a simple row. `calCell` has `minHeight: 44, flex: 1` for equal-width day columns.
  - **L135–139:** Range band styling. `calCellInRange` fills with accent glow. `calCellRangeStart` rounds left corners (22px radius). `calCellRangeEnd` rounds right corners — creating a pill-shaped highlight spanning the selected date range.
  - **L141–144:** Day circle marker. `calDayCircle` is 36×36 with `borderRadius: 18` (perfect circle). `calDaySelected` fills with accent color. `calDayToday` uses 1px accent border (outline only).
  - **L146–152:** Day text variants: `calDayText` (normal, tabular-nums for alignment), `calDayTextSelected` (white, semibold), `calDayTextToday` (accent color), `calDayTextInRange` (accent), `calDayTextDisabled` (dimmed, 0.5 opacity).
  - **L154–177:** Selection info boxes. `selectionFields` uses row direction with 10px gap. `selectionFieldsStacked` overrides to column layout for narrow screens. `selectionField` uses `flexGrow: 1, flexBasis: 0, minWidth: 0` for equal-width flexible boxes with 8px border radius, glass2 background, and border. `selectionFieldStacked` resets to `flexBasis: 'auto', width: '100%'` for vertical stacking. Labels use sm font/muted color; values use base font with tabular-nums.
  - **L179–195:** Footer and Apply button. `footer` has hairline top border and theme background. `applyBtn` is full-width (max 600), centered, with 10px border radius and accent background. `applyBtnDisabled` uses `opacity: 0.4`. `applyBtnText` is white, lg font, semibold, centered.
  - **L196–197:** Closing `StyleSheet.create` and factory function.
  - **L199–201:** Pre-built cached style objects for dark and light themes: `DARK_HISTORY_FILTER_STYLES` and `LIGHT_HISTORY_FILTER_STYLES`. These are created once at module load time.
  - **L203–211:** `makeHistoryFilterStyles` function. Uses reference equality (`===`) to return cached styles for `GDark` or `GLight`. For any other `ThemeColors` object, it calls the factory to create fresh styles. This is a performance optimization — standard themes avoid re-creation.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure styling module.

- **Strengths:**
  - **L19–197:** Factory function pattern allows dynamic theme generation while supporting caching.
  - **L200–201, L208–209:** Pre-cached dark/light styles prevent redundant `StyleSheet.create` calls on every render — a meaningful performance optimization.
  - **L85, L133:** Consistent 44px minimum touch targets throughout (options, calendar cells, nav buttons) for accessibility.
  - **L96:** Use of `StyleSheet.hairlineWidth` ensures crisp borders on all device pixel ratios.
  - **L148:** `fontVariant: ['tabular-nums']` ensures numeric alignment in the calendar grid and date displays.
  - **L138–139:** Rounded pill-shaped range highlights (22px radius on start/end) provide clear visual feedback for date range selection.

- **Issues, Bugs & Risks:**
  - **L208–209:** The `===` reference equality check means if `GDark` or `GLight` objects are ever cloned/spread (e.g., `{...GDark, customField: true}`), the cache will miss and fall through to `createHistoryFilterStyles` on every call. This is by design but could be a subtle bug if a consumer modifies the theme object.
  - **L139:** `borderTopRightRadius: 22` and `borderBottomRightRadius: 22` on `calCellRangeEnd` — if the range is a single day (start === end), both `calCellRangeStart` and `calCellRangeEnd` could be applied to the same cell, potentially creating conflicting border-radius overrides depending on style array order.
  - **L195:** Hard-coded `'#FFFFFF'` for button text color. If a future theme introduces a light background accent color, white text would become unreadable. This should ideally reference a theme token (e.g., `T.onAccent`).

- **Recommended Changes & Improvements:**
  - Replace hard-coded `'#FFFFFF'` on L149 and L195 with a theme-provided token like `T.onAccent` or `T.buttonText` to support future theming flexibility.
  - Add a comment clarifying that `===` on L208–209 is intentional reference equality, not deep equality, and documenting the contract that `GDark`/`GLight` must remain singletons.
  - Consider adding a guard for the single-day range case where both range-start and range-end styles might conflict.

---

## `src/features/history/HistoryIosDetails.tsx` (Lines 1–103 of 103)

- **Purpose:** An iOS-specific component that displays account details (Account ID, Deposit, Commission) as a simple vertical list with label-value pairs, matching the iOS design pattern used elsewhere in the app (e.g., the Trade screen's Balance/Equity/Margin display).

- **Why We Use It:** This file exists specifically for the iOS platform presentation of history account details. Android uses a different two-column grid card layout (documented in the file header). Separating platform-specific components keeps the main `HistoryScreen.tsx` cleaner and allows platform-specific design without complex conditional rendering within the main screen.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** Extensive block comment explaining the iOS-specific nature of this file, contrasting it with the Android grid layout, and documenting that "Range" is intentionally excluded from this list because the summary lines already show the period from the clock in the title bar.
  - **L18–19:** Imports `React` and `memo` from `react`, plus `StyleSheet`, `Text`, `View` from `react-native`.
  - **L21:** Imports `ThemeColors` type from the glass theme module.
  - **L22:** Imports `FONT_SIZE`, `FONT_WEIGHT`, and `spacing` from the theme index — note this uses `'../../ui/theme/index'` (different path depth from the filter screen styles).
  - **L23:** Imports `fmt` from `../../utils/format` for number formatting utilities.
  - **L25–43:** `DetailLine` helper component: Takes `label`, `value`, `labelColor`, `valueColor` props. Renders a `View` with `styles.line` containing two `Text` elements — the label (left) and value (right). Both use `numberOfLines={1}` for truncation. Colors are passed as inline style overrides.
  - **L45–48:** JSDoc comment explaining this is a memoized component showing the same values/formatted data as the Android grid.
  - **L49–61:** `HistoryIosDetailsList` is a memoized component accepting `T` (theme), `t` (i18n function), `accountLogin` (string), `deposit` (number), and `closedCommission` (number) as props. TypeScript type annotation provides compile-time safety.
  - **L63–67:** Renders three `DetailLine` instances: Account ID (using `t('Account ID')`), Deposit (formatted via `fmt.int()`), and Commission (formatted via `fmt.pnl()`). All use `T.text` for both label and value colors — consistent, non-prominent display.
  - **L69:** Closes the memoized component.
  - **L71–78:** `styles.list`: `paddingHorizontal: spacing.md + 12` aligns with the Balance row above. Zero vertical padding, 5px gap between lines.
  - **L80–86:** `styles.line`: Row direction, center-aligned, `space-between` justification, 12px column gap, 22px minimum height.
  - **L88–93:** Comment explains the label keeps full width while long values get truncated. `styles.label`: `flexShrink: 0` (fixed width label), lg font size, regular weight.
  - **L95–101:** `styles.value`: `flexShrink: 1` (truncatable value), right-aligned, lg font, regular weight, tabular-nums for numeric alignment.
  - **L102–103:** Closing of `StyleSheet.create` and file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation component.

- **Strengths:**
  - **L1–16:** Excellent documentation explaining the platform-specific design rationale and what data is intentionally excluded and why.
  - **L26–43:** Extracted `DetailLine` as a reusable sub-component reduces repetition for the three detail rows.
  - **L49:** `memo()` prevents unnecessary re-renders when parent props haven't changed.
  - **L39–40:** `numberOfLines={1}` prevents text overflow from breaking the layout.
  - **L90:** `flexShrink: 0` on labels ensures they never collapse, with truncation deferred to values (L96 `flexShrink: 1`).
  - **L65–66:** Uses centralized formatting utilities (`fmt.int`, `fmt.pnl`) ensuring consistency with other parts of the app.

- **Issues, Bugs & Risks:**
  - **L22:** Import path `'../../ui/theme/index'` differs from the filter screen's `'../../../ui/theme/typography'` — this inconsistency suggests different directory nesting levels or module resolution strategies between files. Not a bug but worth verifying path correctness.
  - **L51:** The `t` prop type is `(key: string) => string` — a loose typing that doesn't constrain which i18n keys are valid. If the i18n system supports typed keys, this should use the stricter type.
  - **L64–66:** Both `labelColor` and `valueColor` are always set to `T.text` — the color customization via props is unused flexibility. If all detail lines always use the same colors, the color props add unnecessary indirection.
  - **L77:** `gap: 5` between detail lines is quite tight; depending on font metrics, text could visually crowd.

- **Recommended Changes & Improvements:**
  - If `labelColor` and `valueColor` are always `T.text`, consider removing them from `DetailLine` props and using `T.text` directly, reducing API surface.
  - Consider using typed i18n keys (e.g., `TranslationKey` enum) instead of plain `string` for the `t` function prop.
  - Verify the import path `'../../ui/theme/index'` resolves correctly at build time; if the theme module structure changes, this could break.

---

## `src/features/history/HistoryIosHeaderActions.tsx` (Lines 1–77 of 77)

- **Purpose:** An iOS-specific component rendering a filter icon button in the top-right corner of the History screen header bar. It provides access to the date filter (time period selection) via an Ionicons clock icon.

- **Why We Use It:** On iOS, header actions are represented as compact icon buttons in the navigation bar's trailing slot, unlike Android which uses a row of four tabs inside the list. This file encapsulates the iOS-specific header action pattern, allowing `HistoryScreen.tsx` to conditionally render platform-appropriate controls. The `FastPressable` component ensures tap responsiveness matching iOS conventions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Block comment explaining: this file is for the iPhone look only, Android uses four tabs in the list instead. The filter icon opens the date filter. The icon fires on finger lift (iOS convention). Used by `HistoryScreen.tsx`.
  - **L16:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — the Expo vector icon library for iOS-style icons.
  - **L17:** Imports `React` and `memo` from `react`.
  - **L18:** Imports `StyleSheet` and `View` from `react-native`.
  - **L20:** Imports `FastPressable` from `../../ui/components/FastPressable` — a custom pressable component optimized for latency-sensitive interactions (likely removes the default Android ripple delay and uses touch-end firing).
  - **L22–23:** Comment and constant `BUTTON_SIZE = 32` — defines the icon button dimensions as 32 points.
  - **L25–29:** JSDoc explaining this exported constant provides the width for the top bar's side slots, keeping the title centered. `HISTORY_IOS_HEADER_ACTIONS_WIDTH = BUTTON_SIZE` — exported so the parent can size layout slots consistently.
  - **L31–44:** `HistoryIosHeaderActions` is a memoized component with three props: `color` (string, icon color from the top bar's text color), `filterLabel` (string, screen-reader accessibility label), and `onFilter` (callback, opens the date filter).
  - **L45–46:** Renders a `View` with `styles.row`.
  - **L47:** Comment: "History filter (the date range)."
  - **L48–56:** `FastPressable` with: `onPress={onFilter}`, `latencyLabel="history.range.open"` (performance profiling tag), `unstable_pressDelay={0}` (fires immediately on touch, bypassing default delay), `hitSlop={4}` (extends touch target by 4 points beyond visual bounds), `accessibilityRole="button"`, `accessibilityLabel={filterLabel}`, `testID="history-ios-header-filter"` for E2E testing.
  - **L57–59:** `Ionicons` rendering: `name="time-outline"` (clock icon), `size={22}`, `color={color}` (theme-driven).
  - **L60–62:** Closing tags for the `View` and memo wrapper.
  - **L64–76:** `StyleSheet.create` with two styles: `row` (flex-direction row, center alignment) and `button` (32×32 centered content).
  - **L77:** Empty trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI component.

- **Strengths:**
  - **L23, L29:** Exported `BUTTON_SIZE` constant and `HISTORY_IOS_HEADER_ACTIONS_WIDTH` allow the parent to consistently size layout containers without magic numbers.
  - **L50–51:** `latencyLabel="history.range.open"` enables performance monitoring/profiling of this specific interaction path.
  - **L52:** `unstable_pressDelay={0}` ensures instant response to user taps, matching iOS native feel.
  - **L53:** `hitSlop={4}` extends the effective touch area beyond the 32×32 visual bounds, improving usability on small screens.
  - **L54:** `accessibilityLabel={filterLabel}` provides meaningful screen-reader context.
  - **L55:** `testID="history-ios-header-filter"` enables automated testing.
  - **L31:** `memo()` prevents unnecessary re-renders.

- **Issues, Bugs & Risks:**
  - **L51:** `unstable_pressDelay={0}` — the `unstable_` prefix indicates this is an experimental or non-standard API from `FastPressable`. If the underlying component library changes, this prop name could break silently.
  - **L23:** `BUTTON_SIZE = 32` is smaller than the iOS recommended 44×44 tap target. While `hitSlop={4}` on L52 compensates (effective 40×40), this is still below Apple's Human Interface Guidelines recommendation of 44×44 minimum for primary actions. Consider increasing to 44.
  - **L32–33:** `filterLabel` prop name is generic — if multiple header actions exist in future, this could be confusing. A more specific name like `filterAccessibilityLabel` would be clearer.

- **Recommended Changes & Improvements:**
  - Consider increasing `BUTTON_SIZE` to 44 to meet Apple's HIG minimum tap target requirement, or document that `hitSlop` is relied upon for accessibility compliance.
  - Add a comment explaining why `unstable_pressDelay={0}` is used (i.e., iOS convention of immediate response without animation delay).
  - Verify that `FastPressable` is properly memoized or stable across renders to avoid breaking the `memo()` optimization on the parent component.


---
<!-- chunk:m14-c006 in=8911 out=4820 verified=true -->

## `src/features/history/historyMoney.ts` (Lines 1–613 of 613)

---

- **Purpose:** This file implements all monetary calculations for the History and Net Profit/Loss screens in the RTX5 mobile app. It extracts, normalizes, sums, and formats financial metrics—profit, loss, swap, commission, fee, deposit, withdrawal, and credit—from backend deal records and closed-position records. It acts as a domain-specific financial aggregation layer that bridges raw (and potentially inconsistent) server JSON payloads into typed summary objects suitable for UI display.

- **Why We Use It:** Backend APIs across different broker integrations use inconsistent field names for the same monetary concepts (e.g., `netPnl` vs `net_pnl` vs `net_profit`). This file abstracts away that inconsistency through "key-try" arrays (`NET_PROFIT_KEYS`, `PROFIT_KEYS`, etc.) so that consuming screens do not need to know broker-specific naming conventions. It also separates trade P&L from account balance operations (deposits/withdrawals) to avoid double-counting, which is a critical correctness requirement for financial displays. Consumers include the History screen component and the Net Profit/Loss summary component.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L24:** File-level header comment block. Describes the file's role: "Money maths for the History screens." Enumerates the trading vocabulary used (`deal`, `closed position`, `P/L`, `swap`, `commission`, `fee`) and notes that costs arrive as negative numbers. Lists the main pieces in order: (1) small readers for server records with changing field names, (2) `resolveClosedPositionNetProfit`, (3) `resolveDealBalanceOperation`, (4) `calculateHistoryMoneySummary`, (5) `calculateHistoryFinancialSummary`, (6) `filterHistoryByPeriodAndSymbol`, (7) `formatHistoryBalanceMetric`. States consumers: History screen and Net Profit/Loss screen.

  - **L26–L41:** Import block. Imports type `Deal` from `../../api/deals`, type `ClosedPosition` from `../../api/positions`, `normalizeBalanceLedgerOperation` and `BalanceLedgerOperation` type from `../../api/transactions`, and utility functions `formatAccountAmount`, `METRIC_UNAVAILABLE`, `readBackendNumber`, `resolveAccountCurrencyDigits` from `../../utils/accountCurrency`, plus `resolveTradeAccountMetrics` from `../../utils/accountMetrics`. The imports establish that this module depends on external API types and currency/metrics utilities.

  - **L43–L44:** Defines a local type alias `JsonRecord = Record<string, unknown>` — a plain object read from the server with arbitrary fields. This is used throughout to allow dynamic field-name lookups without compile-time type checking against a rigid schema.

  - **L46–L52:** Defines five constant arrays of candidate field names:
    - `NET_PROFIT_KEYS = ['netPnl', 'net_pnl', 'net_profit']` — camelCase, snake_case, and alternate snake_case variants.
    - `PROFIT_KEYS = ['profit', 'pnl', 'pl', 'close_profit', 'closed_profit']` — five possible names for the raw profit value.
    - `SWAP_KEYS = ['swap', 'swaps']`
    - `COMMISSION_KEYS = ['commission', 'commissions']`
    - `FEE_KEYS = ['fee', 'fees']`
    These are tried in order; the first that holds a finite number wins.

  - **L54–L64:** Defines `BALANCE_OPERATION_TEXT_KEYS` — an array of eight field names (`action`, `entry`, `type`, `deal_type`, `dealType`, `operation`, `category`, `reason`) that may contain text like "deposit" or "deal_balance." These are concatenated into a searchable string by `pickText`.

  - **L66–L75:** Defines `BALANCE_OPERATION_AMOUNT_KEYS` — seven possible field names for the monetary amount of a balance operation: `amount`, `balance_change`, `balanceChange`, `change`, `profit`, `value`, `money`.

  - **L77–L78:** Defines `BALANCE_OPERATION_PATTERN` — a word-boundary regex `/\b(balance|deposit|withdraw|withdrawal|fund|funding|cash)\b/` used to detect whether a row's text fields indicate a non-trade balance movement.

  - **L80–L81:** Defines `WITHDRAWAL_PATTERN` — regex `/\b(withdraw|withdrawal)\b/` specifically for identifying withdrawals.

  - **L83–L94:** Defines exported type `HistoryMoneySummary` with fields: `closedSwap: number`, `closedCommission: number`, `totalClosedPnl: number`, `deposit: number`, `depositSource: 'balance-operations' | 'balance-minus-closed-pnl'`. The `depositSource` discriminant tells consumers whether the deposit was found from real balance rows or estimated as `balance - closedPnl`.

  - **L96–L102:** Defines exported type `DealBalanceOperation` with fields: `amount: number`, `kind: 'deposit' | 'withdrawal' | 'balance'`.

  - **L104–L107:** Defines `isRecord(value: unknown): value is JsonRecord` — a type guard that returns true for plain objects (not null, not arrays). Used to reject non-object inputs early.

  - **L109–L124:** Defines `toFiniteNumber(value: unknown): number | undefined` — reads a number from either a native number type (if finite) or a non-empty string that can be parsed as a finite number. Returns `undefined` for anything else. This handles server payloads where numbers arrive as strings.

  - **L126–L136:** Defines `pickFiniteNumber(source: JsonRecord, keys: string[]): number | undefined` — iterates over the given key names, calls `toFiniteNumber` on each field, and returns the first successful result. This is the core "key-try" mechanism for handling inconsistent server field names.

  - **L138–L147:** Defines `pickText(source: JsonRecord, keys: string[]): string` — maps over keys, filters to string/number values, trims and lowercases each, filters empty strings, then joins with spaces. The result is a single searchable text string used by regex-based detection in `resolveDealBalanceOperation`.

  - **L149–L181:** Defines `resolveClosedPositionMoney(position: ClosedPosition)` — reads net P&L, swap, and commission for one closed trade. Casts position to `JsonRecord` (L156). If `netPnl` is found directly (L160), it trusts that value and only reads swap/commission alongside it. Otherwise (L168–L180), it reads `profit`, `swap`, `commission`, and `fee` individually and computes `netProfit = profit + swap + commission + fee`. The comment on L174–L175 explains the formula: "Closed-trade net P/L is the broker profit plus all settled charges."

  - **L183–L188:** Exported `resolveClosedPositionNetProfit(position)` — a convenience wrapper that calls `resolveClosedPositionMoney` and returns only the `netProfit` field. Used when consumers only need net P&L without swap/commission breakdown.

  - **L190–L251:** Exported `resolveDealBalanceOperation(deal: unknown): DealBalanceOperation | null` — classifies a row as a deposit, withdrawal, or generic balance operation, or returns null for normal trades.
    - L196–L198: Returns null if not a record.
    - L202–L213: Early-return for plain `deal_buy`/`deal_sell` rows with no extra type fields — these are clearly trades, not balance operations.
    - L219–L227: Concatenates all `BALANCE_OPERATION_TEXT_KEYS` values into text, tests against `BALANCE_OPERATION_PATTERN` or literal `'deal_balance'`. Returns null if no balance words found.
    - L230–L235: Reads amount from `BALANCE_OPERATION_AMOUNT_KEYS`. Returns null if amount is undefined.
    - L239–L244: If text matches `WITHDRAWAL_PATTERN` and amount is positive, negates it and returns `kind: 'withdrawal'`.
    - L247–L250: Otherwise uses sign: positive → `'deposit'`, negative → `'withdrawal'`, zero → `'balance'`.

  - **L253–L274:** `calculateDepositFromBalanceOperations(deals: Deal[]): number | null` — iterates all deals, calls `resolveDealBalanceOperation` on each, accumulates positive amounts as deposit total. Returns `null` if no balance operations were found (so caller can use fallback estimate), or the total (even if 0) if at least one was found.

  - **L276–L327:** Exported `calculateHistoryMoneySummary` — takes `closedPositions`, `deals`, and `balance`. Sums swap, commission, and net P&L across all closed positions. Tries `calculateDepositFromBalanceOperations` first. If balance rows exist, uses their total with `depositSource: 'balance-operations'`. Otherwise falls back to `balance - totalClosedPnl` with `depositSource: 'balance-minus-closed-pnl'` (L320–L326). The fallback is documented as an estimate that may be inaccurate if withdrawals or history-range filters have affected the balance.

  - **L329–L343:** Exported interface `HistoryFinancialSummary` — a richer summary with nullable fields (`profit`, `grossProfit`, `commission`, `swap`, `fee`, `credit`, `deposit`, `withdrawal`). Null means "source data not loaded," allowing the UI to show "unknown" instead of a wrong 0.

  - **L345–L358:** `CASH_OR_CANCELED_DEAL_TYPES` — a `Set` of strings representing deal types that are not real trades: `'balance'`, `'deal_balance'`, `'credit'`, `'deposit'`, `'withdrawal'`, `'bonus'`, `'charge'`, `'correction'`, `'canceled'`, `'cancelled'` (both spellings).

  - **L360–L368:** `VALID_DEAL_TYPES` — a `Set` containing `'buy'`, `'sell'`, `'deal_buy'`, `'deal_sell'`, `'0'`, `'1'`. Only these are considered real trading deals for profit summation.

  - **L370–L420:** `isTradingDealRecord(deal: any): boolean` — determines if a row is a real buy/sell trade.
    - L372: Guards against null/non-object.
    - L376–L378: Excludes rows with `historySource === 'order'` or `'closed-position'` to prevent double-counting.
    - L381–L383: Excludes rows with `canceled === true` or `cancelled === true`.
    - L386–L397: Normalizes type/entry/status fields by reading from multiple possible keys (`type ?? action`, `entry`, `status ?? state`), lowercasing.
    - L400–L406: Returns false if any normalized field matches `CASH_OR_CANCELED_DEAL_TYPES`.
    - L409–L411: If a raw type exists, checks against `VALID_DEAL_TYPES`.
    - L414–L419: If no type field at all, counts the row only if it carries at least one readable monetary value (`profit`, `commission`, `swap`, `fee`).

  - **L422–L501:** Exported `calculateHistoryFinancialSummary(deals, balanceOperations)` — builds `HistoryFinancialSummary`.
    - L437–L463: If `deals` is an array, initializes all trade totals to 0 and iterates. Skips non-trading deals via `isTradingDealRecord`. Reads `profit`, `commission`, `swap` (with fallback to `storage`), and `fee` using `readBackendNumber`. Accumulates `grossProfit` (raw profit only) and `profit` (profit + all costs).
    - L465–L488: If `balanceOperations` is an array, initializes credit/deposit/withdrawal to 0. Uses `normalizeBalanceLedgerOperation` to clean each raw row. Categorizes by `op.type`: `'credit'`, `'deposit'`, or `'withdrawal'` (forced negative via `-Math.abs(op.amount)`).
    - L490–L501: Returns the summary. Fields remain `null` if their source data was not loaded.

  - **L503–L520:** `normalizeRecordTimestampMs(record: any): number | null` — reads timestamp from `timestamp`, `time`, `created_at`, or `time_close`. If numeric, values below 1e11 are treated as seconds and multiplied by 1000. If string, parsed with `Date.parse`. Returns null if unusable.

  - **L522–L595:** Exported `filterHistoryByPeriodAndSymbol` — generic function filtering deals and balance operations by date range and optional symbol.
    - L542–L548: Normalizes the symbol; treats empty string, `'ALL'`, and `'ALL SYMBOLS'` as no-filter (null).
    - L551–L570: `isWithinPeriod` closure checks a record's timestamp against `fromMs`/`toMs`. Records with no usable timestamp are hidden when a range is specified.
    - L575–L586: Filters deals by both period and symbol (if symbol filter is active).
    - L589: Filters balance operations by period only (never by symbol, since deposits/withdrawals are not symbol-specific).
    - L591–L594: Returns `{ deals, balanceOperations }`.

  - **L597–L612:** Exported `formatHistoryBalanceMetric(account: unknown): string` — uses `resolveTradeAccountMetrics` to extract balance, returns `METRIC_UNAVAILABLE` if balance is null, otherwise formats with `formatAccountAmount` using the account's currency digits.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is a pure computation/formatting layer; it does not make HTTP calls or open WebSocket connections. It consumes already-fetched data through its parameters.

---

- **Strengths:**
  1. **Resilient field-name resolution (L48–L75, L127–L136):** The key-try arrays (`NET_PROFIT_KEYS`, `PROFIT_KEYS`, etc.) handle multiple broker naming conventions without branching on broker type, making the code portable across heterogeneous backend APIs.
  2. **Separation of trade vs. balance operations (L194–L251, L345–L358):** Explicit exclusion of deposits/withdrawals from trade P&L totals prevents double-counting, which is a common financial calculation bug.
  3. **Nullable totals for "not loaded" states (L334–L343, L430–L435, L465–L467):** Using `null` rather than `0` for unloaded data allows the UI to distinguish "zero" from "unknown," improving accuracy of financial displays.
  4. **Generic typing on `filterHistoryByPeriodAndSymbol` (L527–L529):** `<TDeal extends Record<string, any>, TBalanceOp extends Record<string, any>>` allows reuse with different record types without code duplication.
  5. **Comprehensive guard clauses (L105–L107, L110–L124, L196–L198, L233–L235, L372):** Multiple early returns for invalid inputs reduce error propagation.
  6. **Clear documentation of fallback strategy (L315–L319):** The comment explicitly warns that `balance - closedPnl` is only an estimate, which helps future maintainers understand limitations.

---

- **Issues, Bugs & Risks:**

  1. **Double-counting risk between `calculateHistoryMoneySummary` and `resolveClosedPositionMoney` (L168–L177 vs L294–L299):** When a `ClosedPosition` does not have `netPnl` directly, `resolveClosedPositionMoney` computes `netProfit = profit + swap + commission + fee`. However, `calculateHistoryMoneySummary` (L298) then adds `money.netProfit` to `totalClosedPnl` while also separately accumulating `money.swap` and `money.commission`. If a consumer sums `totalClosedPnl + closedSwap + closedCommission`, swap and commission are double-counted because they are already embedded in `totalClosedPnl` when `netPnl` is absent. This depends on how consumers use the summary, but the type definition does not prevent misuse.

  2. **`isTradingDealRecord` uses `any` type (L371):** The parameter is typed as `any`, bypassing TypeScript's structural checks. If the `Deal` type from `../../api/deals` has a compatible shape, using it here would catch typos in field access.

  3. **`calculateHistoryFinancialSummary` accepts `readonly any[]` (L427):** Same issue — `any` typing on deals and balance operations means TypeScript cannot enforce correctness of field accesses within the loop body.

  4. **Potential silent data loss in `resolveDealBalanceOperation` (L230–L234):** If a balance operation has no readable amount (e.g., server sends `null` for `amount`), the function returns `null`, silently dropping the row. The caller in `calculateDepositFromBalanceOperations` (L262–L263) then skips it entirely. A legitimate deposit could be lost if the server field name is not in `BALANCE_OPERATION_AMOUNT_KEYS`.

  5. **`normalizeRecordTimestampMs` heuristic (L510):** The threshold `1e11` to distinguish seconds from milliseconds is fragile. A timestamp of `100000000000` (year 5138 in ms, or year 1973 in seconds) would be misclassified. The boundary is too low — JavaScript `Date.now()` is currently ~1.7e12, so 1e11 is safe for modern dates, but historical dates before September 1973 (~1.1e11 seconds) would be incorrectly treated as milliseconds.

  6. **`filterHistoryByPeriodAndSymbol` symbol normalization (L542–L548):** Calling `input.symbol.trim().toUpperCase()` three times (L545, L546, L547) is redundant. Each call creates intermediate strings.

  7. **Missing `fee` field in `HistoryMoneySummary` type (L88–L94):** The `HistoryMoneySummary` type does not include a `fee` field, but `resolveClosedPositionMoney` reads `FEE_KEYS`. Fee is folded into `netProfit` but is not separately reported, which may lose information for consumers needing fee-only breakdowns.

  8. **`isTradingDealRecord` normalization inconsistency (L386–L397):** `rawType` falls back to `deal.action`, but `normalizedEntry` reads only `deal.entry`. If a backend uses `deal.entry_type` or `deal.direction`, this check would miss those fields, potentially classifying a non-trade as a trade.

---

- **Recommended Changes & Improvements:**

  1. **Document or enforce non-overlapping consumers of `HistoryMoneySummary`:** Add a JSDoc warning that `totalClosedPnl` already includes swap/commission/fee when `netPnl` is absent, to prevent double-counting by consumers.

  2. **Replace `any` with concrete types in `isTradingDealRecord` and `calculateHistoryFinancialSummary`:** Use the imported `Deal` type or at minimum `Record<string, unknown>` to leverage TypeScript checks.

  3. **Add telemetry/logging when a balance operation is skipped due to missing amount (L233–L234):** Currently silent; a warning log would help debug missing deposits.

  4. **Raise the seconds/milliseconds threshold in `normalizeRecordTimestampMs` (L510):** Consider using `1e12` instead of `1e11` as the boundary, since all realistic modern timestamps in seconds are well below 1e10 (year 2286), and all realistic millisecond timestamps are above 1e12 (post-2001).

  5. **Cache the symbol normalization result (L545–L547):** Store `input.symbol.trim().toUpperCase()` in a local variable once rather than computing it three times.

  6. **Consider adding `fee` as a separate field in `HistoryMoneySummary`:** Some brokers report fee separately from commission; surfacing it allows richer UI breakdowns.

  7. **Add unit tests covering the edge case where `profit + swap + commission + fee` could produce floating-point precision issues:** Summing multiple small floating-point values (especially with negative costs) can accumulate precision errors; consider rounding at the end.


---
<!-- chunk:m14-c007 in=3487 out=3790 verified=true -->

## `src/features/history/historyRecordKind.ts` (Lines 1–133 of 133)

- **Purpose:** This module provides two exported utilities for the History screen: (1) `classifyHistoryRecord` — inspects a raw server row and determines its `HistoryRecordKind` (`'order'`, `'closed-position'`, or `'deal'`), and (2) `selectHistoryRowsForTab` — filters pre-classified rows to only those matching the user-selected History tab. The file also exports the discriminated union types `HistoryRecordKind` and `HistoryRecordTab` for use across the history feature.

- **Why We Use It:** Broker backends (particularly MT5) return heterogeneous history lists that mix order instructions, closed positions, and deal execution records in a single response payload. Without classification, tabs like "Orders" would incorrectly display closed trades or deals. This module normalises the server's varied field naming conventions (camelCase vs. snake_case, string vs. numeric type codes) into a single, reliable classification. It is consumed by the History screen to populate tab-specific row lists.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** File header comment block. Explains that the file decides whether a history row is an order, closed position, or deal, and filters rows by the user-picked tab. Lines 8–9 provide engineering rationale: a closed trade (position) must not appear on the Orders list, and orders must not appear on Positions/Deals tabs.
  - **L12–13:** Exports the `HistoryRecordKind` type alias — a union of three string literals: `'order'`, `'closed-position'`, `'deal'`. Comment on L12 identifies these as the "three kinds of history row the History screen can draw."
  - **L15–16:** Exports `HistoryRecordTab` — a union of four tab names: `'Positions'`, `'Orders'`, `'Deals'`, `'Deals & Orders'`. Comment notes that "Deals & Orders" is the only tab showing two kinds of records.
  - **L18–19:** Defines `UnknownRecord` as `Record<string, unknown>`. This is a local helper type for casting raw server data into a loosely-typed dictionary so that arbitrary fields can be inspected without compile-time assumptions.
  - **L21–24:** `ORDER_TYPE_PATTERN` — a regex that matches known order type strings: `market`, `limit`, `stop`, `stop_limit`, `buy_limit`, `sell_limit`, `buy_stop`, `sell_stop`, `buy_stop_limit`, `sell_stop_limit`, and `pending`. Comment on L21–22 clarifies that bare `"buy"` or `"sell"` are position sides, not order types.
  - **L26–28:** `PENDING_ORDER_TYPE_NUMBERS` — a `Set<string>` containing `'2'` through `'7'`, representing MT5 numeric order-type codes for pending orders. Comment on L26–27 notes that `0` and `1` are buy/sell and insufficient to identify an order on their own.
  - **L30–35:** `recordText(value: unknown): string` — a utility that normalises an unknown field to lowercase trimmed text. Strings are returned trimmed and lowercased; finite numbers are stringified; everything else returns `''`. This handles server fields that may arrive as either string or numeric values.
  - **L37–41:** `isPositivePrice(value: unknown): boolean` — returns `true` when the value coerces to a finite number greater than zero. It accepts numbers directly or non-empty strings that can be parsed. This prevents zero or missing close prices from incorrectly classifying a row as a closed position.
  - **L43–60:** `isDealRecord(row)` — checks the `entry` field against six known deal-entry values (`entry_in`, `entry_out`, `entry_inout`, `in`, `out`, `inout`) and also checks whether `action` starts with `'deal_'`. Returns `true` for any match. This identifies MT5 deal records by their execution semantics.
  - **L62–66:** `isOrderType(type: string): boolean` — normalises spaces and hyphens to underscores, then tests against `ORDER_TYPE_PATTERN` or `PENDING_ORDER_TYPE_NUMBERS`. This handles server variations like `"stop-limit"` vs `"stop_limit"`.
  - **L68–71:** `closePrice(row)` — returns the first defined value among `price_close`, `priceClose`, `close_price`, `closePrice`. Handles all common naming conventions for close price across different broker backends.
  - **L73–80:** JSDoc for `classifyHistoryRecord`. Explains the classification priority: deal → pending order → non-closed order → closed position → fallback.
  - **L81–82:** Function signature and cast. `classifyHistoryRecord` accepts a `record: object` and a `fallback: HistoryRecordKind`. The `fallback` is the kind assigned by the source list when the row itself is ambiguous.
  - **L84:** First check: `isDealRecord(row)` — if true, returns `'deal'`. Deal detection takes highest priority.
  - **L86–91:** Extracts `type`, `status`, `hasClosePrice`, `hasCloseTime`, `normalizedType`, and `isPendingOrder`. The `hasCloseTime` check covers four field name variants (`time_close`, `timeClose`, `close_time`, `closeTime`). `isPendingOrder` is true when the type matches an order pattern AND is neither `'market'` nor `'pending'` — i.e., only limit/stop variants.
  - **L93–98:** If `isPendingOrder` is true, returns `'order'` (L95). Then checks: if the type is an order type but does NOT also have (close price + evidence of closure), it is still an unclosed order. The condition on L96 uses `!(hasClosePrice && (profit != null || status === 'closed' || hasCloseTime))` to distinguish a live limit order from a market order that has been filled.
  - **L100–104:** Extracts `side` and checks if `type` is a bare buy/sell indicator (`'buy'`, `'sell'`, `'0'`, `'1'`). If `hasClosePrice` or `hasCloseTime` is true, returns `'closed-position'` — the row represents a completed trade.
  - **L106–112:** Fallback heuristic: if `side` or `type` indicates a buy/sell AND `status` is `'closed'` or `'position'`, returns `'closed-position'`. This catches servers that use status instead of close price/time to mark completion.
  - **L114:** Final fallback: returns the `fallback` parameter passed by the caller, used when the row has no identifiable order, position, or deal signals.
  - **L117–120:** JSDoc for `selectHistoryRowsForTab`. Explains tab-to-kind mapping: Orders→order, Positions→closed-position, Deals→deal, Deals & Orders→order+deal.
  - **L121–132:** `selectHistoryRowsForTab<Row extends { recordKind?: HistoryRecordKind }>` — a generic filter function. Uses early-return `if` statements for each tab: `'Orders'` filters `kind === 'order'`, `'Positions'` filters `kind === 'closed-position'`, `'Deals'` filters `kind === 'deal'`, and the default (only `'Deals & Orders'` reaches here) accepts both `order` and `deal`. The generic constraint allows any row shape that has an optional `recordKind` field.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module is pure data classification logic with no network calls or endpoint references.

- **Strengths:**
  - **L70:** Comprehensive field-name coverage (`price_close`, `priceClose`, `close_price`, `closePrice`) ensures cross-broker compatibility.
  - **L64:** Normalising hyphens/spaces to underscores before pattern matching handles inconsistent server naming.
  - **L31–35:** `recordText` gracefully handles both string and numeric representations of the same semantic value.
  - **L81–114:** Classification priority (deal → pending order → order → closed-position → fallback) prevents misclassification of complex records.
  - **L121–132:** Generic type parameter `<Row extends { recordKind?: HistoryRecordKind }>` keeps the filter function composable with any row shape.

- **Issues, Bugs & Risks:**
  - **L89:** `hasCloseTime` checks `row.time_close != null` etc., but if the server sends `time_close: 0` (a valid epoch zero), `!= null` will be `true` (since `0 != null` in JavaScript is `true` with `!=` but `0 == null` is `false`). Actually, `0 != null` is `true` in JavaScript, so a zero timestamp would correctly pass. No bug here — this is fine.
  - **L96:** The condition `!(hasClosePrice && (row.profit != null || status === 'closed' || hasCloseTime))` uses raw `profit != null` without normalisation. If `profit` is `0` (a valid non-negative profit for a break-even trade), `0 != null` is `true` in JS, so this correctly identifies it. However, if the server sends `profit: null` or omits the field, it would be `null` or `undefined`, both of which fail `!= null`. This seems intentional. No bug.
  - **L101:** `typeIsSide` checks `type === '0' || type === '1'` but these are only used inside the L107–112 block. If `type` is `'0'` and `isOrderType('0')` is false (it won't match the pattern or the pending set), then L96 would not return `'order'`, so execution falls through to L100–112 — this is correct.
  - **L91:** `isPendingOrder` excludes `'pending'` (the bare string) from pending-order detection. This means a row with `type: 'pending'` and no close price would fall through to L100 and eventually hit the fallback. This could be intentional (a generic "pending" status isn't a specific order type) but might cause a misclassification if the server uses `'pending'` as a type for a pending order.

- **Recommended Changes & Improvements:**
  - Consider extracting the field-name arrays (e.g., close price variants, close time variants) into named constants for reuse and testability.
  - Add unit tests covering each classification branch, especially edge cases like `type: 'pending'`, `type: '0'`, and rows with `profit: 0`.
  - The `PENDING_ORDER_TYPE_NUMBERS` set is defined at module scope but `isOrderType` is not exported — ensure callers don't need it independently.

---

## `src/features/history/historyRowKeys.ts` (Lines 1–35 of 35)

- **Purpose:** This module exports a single utility function `keyHistoryRows` that assigns a unique `listKey` property to every row in the history list, using the row's `id` field combined with an occurrence counter to handle duplicate IDs from the broker.

- **Why We Use It:** React Native `FlatList` (and virtualized lists generally) require unique keys for efficient diffing and reconciliation. Brokers (especially MT5) can return multiple records with the same ticket number (e.g., a partial fill creates multiple deal records for the same position). Without disambiguation, duplicate keys cause React rendering warnings, incorrect list updates, or stale UI state. The key is computed **before** sorting so that changing the user's sort order only reorders existing native rows rather than recreating them.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment block. Explains that the file gives every history row a unique "list key" for React Native. Lines 9–11 provide the engineering rationale: brokers sometimes send duplicate ticket numbers, and the key uses the id plus an occurrence count, computed before sorting so sort changes only move rows.
  - **L16–17:** Comment and JSDoc: "Returns a copy of each row with an extra `listKey` field" and "Assign identities before sorting so a sort moves existing native rows." This documents the design constraint that keys must be stable under sort reordering.
  - **L18:** Function signature: `export const keyHistoryRows = <Row extends { id: string }>(rows: readonly Row[]): Array<Row & { listKey: string }>`. Generic over any row shape that has a required `id: string` field. Returns a new array where each element is the original row spread with an added `listKey: string` property.
  - **L22:** `const occurrences = new Map<string, number>()` — a local map that tracks how many times each `id` has been encountered. Using a `Map` rather than a plain object avoids prototype pollution risks.
  - **L24–25:** `return rows.map((row) => { ... })` — iterates over all rows in source order, assigning a unique key to each.
  - **L26:** `const occurrence = occurrences.get(row.id) ?? 0` — retrieves the current count for this `id`, defaulting to 0 if not yet seen. This is the "how many earlier rows had this same id" value.
  - **L27:** `occurrences.set(row.id, occurrence + 1)` — increments the counter. The first occurrence gets `0`, the second gets `1`, etc.
  - **L29–32:** Comment explains the rationale: "The key joins the id and that count, so two rows with the same id still get different keys. Brokers can return repeated ticket IDs. Keep every row and disambiguate against source order rather than the user-selected display order."
  - **L32:** `return { ...row, listKey: JSON.stringify([row.id, occurrence]) }` — constructs the `listKey` as a JSON-serialized array of `[id, occurrence]`. Using `JSON.stringify` ensures the key is a stable, deterministic string that incorporates both the id and its occurrence index, preventing collisions between, e.g., `id="1"` occurrence `0` and `id="1,0"` occurrence (hypothetical). The spread `{ ...row, listKey }` creates a shallow copy preserving all original fields.
  - **L33–35:** Closing braces and end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure data transformation utility with no network calls.

- **Strengths:**
  - **L22:** Uses `Map` instead of a plain object for the occurrence counter, avoiding prototype-chain pollution.
  - **L26–27:** Simple, O(n) single-pass algorithm with clear semantics.
  - **L32:** `JSON.stringify([row.id, occurrence])` produces a deterministic, collision-resistant key even when `id` contains special characters like commas or brackets.
  - **L18:** Generic type `<Row extends { id: string }>` preserves the caller's row type while adding `listKey`, enabling type-safe usage downstream.
  - **L17:** JSDoc explicitly documents the "assign before sort" constraint, preventing future developers from moving key assignment after sorting.

- **Issues, Bugs & Risks:**
  - **L32:** `JSON.stringify([row.id, occurrence])` — if `row.id` is not actually a string at runtime (e.g., a number sneaks in despite the type constraint), `JSON.stringify` will serialize it without quotes, but the type system should catch this. The `readonly Row[]` input and `Row extends { id: string }` constraint mitigate this. No practical bug.
  - **Performance consideration for large lists:** For very large history sets (thousands of rows), the `Map` allocation and `JSON.stringify` per row add minor overhead. However, this is negligible compared to rendering costs and is unlikely to be a bottleneck in practice.
  - **No deduplication:** The function does not remove duplicate rows — it merely disambiguates their keys. This is intentional per the comment ("Keep every row"), but consumers must be aware that duplicate tickets will render as separate list items.

- **Recommended Changes & Improvements:**
  - Consider adding a unit test that verifies duplicate IDs produce distinct keys and that `JSON.stringify` handles edge-case IDs (empty string, IDs containing brackets/commas).
  - If `row.id` could ever be a number at runtime (despite TypeScript), adding a `String(row.id)` coercion in the `JSON.stringify` array would provide runtime safety.
  - The function is straightforward and well-documented; no significant refactoring is needed.


---
<!-- chunk:m14-c008 in=11344 out=5071 verified=true -->

## `src/features/history/HistoryScreen.tsx` (Lines 1–650 of 2813)

- **Purpose:** This file is the History tab of the RTX5 mobile trading terminal. It displays the user's past trading activity — closed positions, executed orders, and balance operations — within a user-selected date range. It renders a summary card with account balance, controls for tab-based filtering (Orders, Positions, Deals, Deals & Orders), a sort sheet, metric pills (Win Rate, number of trades, Net P/L), and a scrollable list of history rows. It supports platform-specific rendering: Android uses card-per-record layout with "Trade Records" title, while iPhone uses a plain-list layout with fewer status tags, a different account-details layout, and a simplified header.

- **Why We Use It:** This is a core feature screen consumed by the app's tab navigation. It aggregates data from three server endpoints (positions, deals, orders) via TanStack Query hooks, merges/reconciles them (e.g., `deriveClosedPositionsFromDeals` handles late-arriving broker data), and presents a unified timeline. The memo-wrapped component, deferred rendering hooks, background-throttling, and pre-computed caches are all performance optimizations to keep navigation smooth on low-end mobile devices. It is consumed by the main tab navigator and depends on numerous shared state stores, theme modules, and utility helpers.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L36:** File-level documentation block. Describes the History tab's user-facing UI (account summary, controls card, four tabs, date filter, metric pills, row layout), defines trading vocabulary (position, order, deal, P/L, swap, commission), explains data sources (three server lists loaded via TanStack Query, plus locally-closed trades, rebuilt from deals via `derivedClosedPositions`), and documents performance strategies (staying alive in background, stopping data listening while hidden, preparing sort sheet and filter layer in advance).

  - **L37–L101:** Import block. Imports: `Ionicons` for icons, navigation contexts (`BottomTabBarHeightContext`, `useIsFocused`), React utilities (`memo`, `startTransition`, `useCallback`, `useContext`, `useEffect`, `useMemo`, `useRef`, `useState`), React Native primitives (`ActivityIndicator`, `Animated`, `FlatList`, `Platform`, `StyleSheet`, `Text`, `View`), shared UI components (`Screen`, `AppHeader`, `FastPressable`), platform-specific iOS sub-components (`HistoryIosDetails`, `HistoryIosHeaderActions`), state stores (`useUserPreferences`, `useActiveOrDeferredThemeMode`, `useIsDarkTheme`, `useUIState`, `useResolvedTradingLogin`), auth gate (`AccountPageGate`), TanStack Query hooks (`usePositionHistoryQuery`, `useAccountDealsQuery`, `useOrdersByLoginQuery`, `useAccountSummary`), live/position state hooks, type imports (`Deal`, `LoginOrder`, `ClosedPosition`), performance hooks (`useDeferredActiveFlag`, `useAppForeground`, `useNextFrameValue`), history helper modules (`historyDateRange`, `derivedClosedPositions`, `historyRowKeys`, `historyRecordKind`, `historyMoney`), theme/formatting utilities (`spacing`, `FONT_SIZE`, `TYPE`, `useTheme`, `GDark`, `GLight`, `ThemeColors`, `fmt`, `formatBackendPrice`, `formatBrokerTime`), i18n (`useTranslation`), `useShallow` for Zustand shallow comparison, `runImmediateAction` for latency-sensitive button presses, `calculateWinRatePercentFromPnl`, `formatLivePositionPnl`, `showHistoryFilterHost` controller, responsive layout hook, `shouldScrollTradingSummary`, and `useIosScrollPauseHandlers`.

  - **L104:** Defines the `Tab` union type: `'Positions' | 'Orders' | 'Deals' | 'Deals & Orders'`. These four tabs control which record kinds are shown in the list.

  - **L106:** Defines the `SortBy` union type with eight options: `'Default' | 'Symbol' | 'Ticket' | 'Type' | 'Volume' | 'Open Time' | 'Close Time' | 'Profit'`. Used by the sort sheet.

  - **L108–L138:** Defines the `HistoryRow` type. Fields: `id` (unique key), `ticketLabel` (e.g. `#123456`), `line1` (symbol/side/size), `line2` (price text), `time`, optional `openTime`, `closeTime`, `status`, `recordKind` (`'closed-position' | 'order' | 'deal'`), `profit` (nullable number), optional `note` (comment from EA or manual entry), and structured raw fields for closed-position cards: `symbolRaw`, `sideRaw`, `volumeNum`, `openPrice`, `closePrice`. Also includes pre-parsed tokens (`parsedSymbol`, `parsedSide`, `parsedVolume`) to avoid repeated regex splits during scroll rendering.

  - **L140–L141:** Defines `Tone` type: `'positive' | 'negative' | 'neutral'` — controls metric pill coloring (green/red/plain).

  - **L143–L144:** `TABS` constant array: `['Orders', 'Positions', 'Deals', 'Deals & Orders']`. Defines the screen tab order (Android shows all four).

  - **L146–L158:** Comment block explaining the iPhone-specific UI differences, then `HISTORY_IOS_PLAIN` constant: `Platform.OS === 'ios'`. This boolean gates all iOS-specific rendering decisions — no card surfaces, plain vertical account details, simplified status tags, hidden "Account Summary" title, no "FILLED"/"CLOSED" tags, hidden "Close #1234567" comments.

  - **L160–L162:** `HISTORY_IOS_TABS` constant: `['Orders', 'Positions', 'Deals']`. On iPhone, the "Deals & Orders" combined tab is omitted; only three individual tabs are offered.

  - **L164–L173:** `HISTORY_IOS_HIDDEN_STATUSES` set (`'filled'`, `'closed'`, `'close'`) and `shouldShowHistoryStatus` function. These statuses are hidden on iPhone because they are redundant (a closed position's status is always "closed"). Android always shows status. The function checks `HISTORY_IOS_PLAIN` and trims/lowercases the status before checking membership.

  - **L175–L191:** Regex patterns and `shouldShowHistoryNote` function. `HISTORY_CLOSE_TICKET_NOTE` matches auto-generated broker comments like "Close #1234567". `HISTORY_BULK_CLOSE_NOTE` matches batch-close markers ("bulk close", "bulk_close", etc.). The function hides bulk-close notes on both platforms and close-ticket notes on iOS, while preserving user/EA comments.

  - **L192:** `SORT_OPTIONS` constant array with all eight sort choices.

  - **L194–L198:** Shared empty-array constants (`EMPTY_CLOSED_POSITIONS`, `EMPTY_DEALS`, `EMPTY_ORDERS`). Using stable references prevents unnecessary re-computations in `useMemo` dependency arrays.

  - **L200–L201:** `historyRowKey` helper: extracts `item.listKey` for FlatList key generation.

  - **L203–L213:** `SUMMARY_DETAILS_OVERSCROLL_BLEED` constant (96px). Explained in the JSDoc: the details card is pulled up by 96px and padded back down to eliminate hairline seams caused by fractional scroll offsets during fast flings and iOS/Android overscroll.

  - **L215–L219:** `HISTORY_IOS_STICKY_HERO_DEFAULT_HEIGHT` (31px). Default frame-0 height estimate for the sticky Account Summary + Balance overlay on iPhone. Refined by `onLayout` at runtime.

  - **L221–L224:** `MAX_FORMATTED_TIME_CACHE_ENTRIES` (2500) and `formattedBrokerTimeCache` Map. A cache to avoid re-formatting the same broker timestamps repeatedly in long lists. Cleared entirely when it reaches 2500 entries to prevent unbounded growth.

  - **L226–L258:** `safeTimeStr` function. Safely formats a timestamp into broker-time text. Returns `'--'` for `undefined`, `null`, empty string, or non-finite numbers. Checks cache first for number/string inputs. Uses `formatBrokerTime` and caches results. Catches exceptions from bad data and returns `'--'` instead of crashing. The cache is cleared when full (L245–L247).

  - **L260–L274:** `toFiniteNumber` function. Returns the value directly if it's a finite number; parses and returns if it's a non-empty string that parses to a finite number; otherwise returns `undefined`. Handles servers sending numeric fields as strings.

  - **L276–L287:** `pickFiniteNumber` function. Tries multiple field names in order, returns the first value that is a finite number. Used because different MT5 server builds use different field names for the same data.

  - **L289–L303:** `pickTrimmedString` function. Tries multiple field names, returns the first non-empty trimmed string or `String(number)`. Handles both string and numeric field values.

  - **L305–L321:** `pickHistoryTime` function. Tries multiple field names for time values. Returns a numeric timestamp if parseable, otherwise returns the raw string if non-empty. Handles the variety of time field names across server versions.

  - **L323–L339:** `resolveClosedPositionSide` function. Determines "buy" or "sell" from multiple possible field names (`side`, `type`, `order_type`, `action`, `cmd`). Uses substring matching on lowercase text to handle values like `"deal_sell"`. Falls back to the original text if no buy/sell keyword is found.

  - **L341–L352:** `normalizeHistoryIdPart` function. Converts a value to a clean string for use in composite IDs. Numbers are truncated (no decimals); null/undefined become empty string; other values are stringified and trimmed.

  - **L354–L371:** `resolveHistoryTicketLabel` function. Finds a ticket number from `ticket`, `position_ticket`, `order_ticket`, or `id` fields. Returns a truncated number string or the raw string value. Returns `null` if no ticket-like field exists.

  - **L373–L400:** `buildHistoryFallbackId` function. Builds a fallback ID by joining normalized parts with `-`. If caller-provided parts are all empty, falls back to record fields (`symbol`, `side`, `time_close`, `time_done`, `time`, `time_update`, `time_create`, `volume`). Ultimate fallback is the literal string `'record'`.

  - **L402–L418:** `pickNumericFallbackTicket` function. Returns the first numeric part with magnitude ≥ 1 from fallback parts. This filters out lot sizes (e.g. 0.10) and picks timestamps instead, which are broker-issued and effectively unique.

  - **L420–L435:** `buildHistoryRowIdentity` function. Returns `{ id, ticketLabel }`. The `id` uses the full joined fallback (for React key uniqueness), while `ticketLabel` prefers the short numeric value or a numeric fallback. The prefix parameter distinguishes record types (`'ho'` = order, `'hd'` = deal, `'hp'` = closed position).

  - **L437–L478:** `mapOrderToRow` function. Maps a `LoginOrder` DTO (from `GET /api/v2/orders/{login}`) into a `HistoryRow`. Uses `time_done` as primary time for closed orders, `time_setup` otherwise. Builds `line1` as "symbol side volume(2dp)", `line2` as "type at price" using `formatBackendPrice`. Includes pre-parsed tokens via `parseLine1` (assumed to be defined elsewhere in the file). Sets `recordKind: 'order'`, `profit: null`, and forwards trimmed `comment` as `note`.

  - **L480–L566:** `mapDealToRow` function. Maps a `Deal` DTO (from `GET /api/v2/deals/{login}`) into a `HistoryRow`. First checks `resolveDealBalanceOperation` — if it's a balance operation (deposit/withdrawal/balance), creates a simple money-movement row with `profit: null` (L497–L527) to prevent deposits inflating trade P/L. For normal trades: computes `direction` from `d.action`, `entry` from `d.entry`, calculates `netCosts` as swap+commission+fee, and `netProfit` only for `entry_out` or `entry_inout` deals (L544). `line1` is "symbol direction,entry", `line2` is "volume at price". `profit` is null for pure opening deals.

  - **L568–L625:** `mapClosedPositionToRow` function. Maps a `ClosedPosition` to a `HistoryRow` for the Positions tab. Uses the multi-name fallback pattern extensively: symbol from `['symbol', 'Symbol', 'instrument', 'name']`, volume from `['volume', 'lots', 'lot', 'volume_closed', 'volumeClosed']`, openPrice from `['price_open', 'priceOpen', 'open_price', 'openPrice', 'open']`, closePrice cascades from `price_close` → `price_current` → `openPrice`. Times from multiple field name variants. Computes `netProfit` via `resolveClosedPositionNetProfit`. Includes raw structured fields (`symbolRaw`, `sideRaw`, `volumeNum`, `openPrice`, `closePrice`) for the closed-position card layout.

  - **L627–L635:** `mapServerRecordToHistoryRow` function. Classifies a raw server record using `classifyHistoryRecord`, then dispatches to the appropriate mapper (`mapClosedPositionToRow`, `mapDealToRow`, or `mapOrderToRow`). This handles cases where records of one type arrive in another type's list.

  - **L637–L642:** `HistoryScreenInner` component definition wrapped in `memo`. Accepts `isScreenFocused` prop. The JSDoc explains this is the main History tab screen.

  - **L644–L646:** Two state variables: `tab` (default `'Positions'`) for the selected tab, and `sortBy` (default `'Default'`) for the sort order.

  - **L648–L650:** `openHistoryFilter` callback definition begins (truncated at line 650). This opens the date filter overlay. The comment explains it uses `useCallback` for referential stability and is timed for performance checks.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/v2/orders/{login}` — returns `LoginOrder[]` with fields: `symbol`, `side`, `volume`, `price_open`, `type`, `time_setup`, `time_done`, `status`, `comment` (L438–L478)
  - `GET /api/v2/deals/{login}` — returns `Deal[]` with fields: `action`, `entry`, `symbol`, `volume`, `price`, `profit`, `swap`, `commission`, `fee`, `time`, `comment` (L482–L566)
  - Closed positions endpoint (unnamed in this slice) — returns `ClosedPosition[]` with fields: `symbol`/`Symbol`/`instrument`/`name`, `side`/`type`/`order_type`/`action`/`cmd`, `volume`/`lots`/`lot`/`volume_closed`/`volumeClosed`, `price_open`/`priceOpen`/`open_price`/`openPrice`/`open`, `price_close`/`priceClose`/`close_price`/`closePrice`/`close`, `price_current`/`priceCurrent`/`current_price`/`currentPrice`/`price`, various time fields, `comment`/`reason`/`description` (L568–L625)
  - Timeouts/retries: None explicitly in this slice (handled by TanStack Query configuration elsewhere)

- **Strengths:**
  1. **Defensive field resolution (L260–L339):** `pickFiniteNumber`, `pickTrimmedString`, `pickHistoryTime`, and `resolveClosedPositionSide` handle wildly inconsistent server field naming, making the screen resilient to MT5 server version differences.
  2. **Time formatting cache with bounded memory (L222–L258):** `safeTimeStr` with `formattedBrokerTimeCache` prevents redundant formatting and caps memory at 2500 entries.
  3. **Platform-specific rendering gates (L158–L191):** Clean separation of iOS vs Android behavior via `HISTORY_IOS_PLAIN`, `HISTORY_IOS_HIDDEN_STATUSES`, and `shouldShowHistoryNote`/`shouldShowHistoryStatus` — no duplicated component trees.
  4. **Stable empty-array references (L196–L198):** `EMPTY_CLOSED_POSITIONS`, `EMPTY_DEALS`, `EMPTY_ORDERS` prevent memo recomputation on empty data.
  5. **Composite ID strategy (L420–L435):** `buildHistoryRowIdentity` uses full joined fallback for uniqueness while preferring short numeric ticket labels for display, preventing React key collisions.
  6. **Balance operation isolation (L494–L527):** Deposits/withdrawals get `profit: null` to prevent them from inflating trade P/L and win-rate statistics.
  7. **Thorough JSDoc + inline comments:** The extensive inline documentation (L1–L36 and throughout) makes this complex 2813-line file navigable.

- **Issues, Bugs & Risks:**
  1. **`formattedBrokerTimeCache` is module-scoped (L224):** This is a module-level mutable Map that persists across component mounts/unmounts and screen navigations. If the user switches MT5 accounts, stale formatted times from the previous account's records may be served from cache. The cache is only cleared when it reaches 2500 entries, not on account change.
  2. **`mapOrderToRow` uses `parseLine1` but its definition is not in this slice (L462, L549, L602):** The `parseLine1` function is referenced in all three mapper functions but is presumably defined later in the file beyond line 650. If it has a bug or is missing, all three mappers will fail at runtime.
  3. **`d as unknown as Record<string, unknown>` casting pattern (L451, L491, L571):** This double-cast pattern in all three mapper functions bypasses TypeScript's type system entirely, defeating compile-time safety. If a field is renamed in the API DTOs, the compiler won't catch it.
  4. **Net profit calculation in `mapDealToRow` adds swap+commission+fee to profit (L541–L544):** The formula `d.profit + netCosts` where `netCosts = (d.swap || 0) + (d.commission || 0) + (d.fee || 0)` assumes `d.profit` is the gross profit. If the broker already includes costs in `d.profit`, this double-counts. The comment at L537–L540 acknowledges this is intentional but the broker contract assumption is fragile.
  5. **`HISTORY_CLOSE_TICKET_NOTE` regex (L176):** The pattern `/^\s*\[?\s*clos(?:e|ed|ing)\b[^#]*#\s*\d+/i` could false-positive on a user-written comment like "closing position #12345 for my strategy" — any comment starting with "close"/"closed"/"closing" followed by `#digits` would be hidden.
  6. **`pickNumericFallbackTicket` uses `Math.abs(numeric) >= 1` (L412):** A legitimate ticket number of `0` would be skipped. While ticket `0` is unlikely in MT5, this is an edge case.
  7. **Missing `parseLine1` visibility (L462):** Since `parseLine1` is not defined in lines 1–650 and is used at lines 462, 549, and 602, there's a risk of initialization order issues if it's defined as a non-hoisted function expression later in the file.

- **Recommended Changes & Improvements:**
  1. **Scope `formattedBrokerTimeCache` to component lifecycle or add invalidation on account change (L224):** Move the cache into a `useMemo`/`useRef` inside the component, or expose a `clearFormattedTimeCache()` function called when `useResolvedTradingLogin` detects a login change.
  2. **Type-safe field access (L451, L491, L571):** Replace `as unknown as Record<string, unknown>` with explicit type guards or a type-safe accessor helper that validates expected shapes at runtime, especially since the field-name variation is extensive.
  3. **Document the `parseLine1` contract explicitly near its first usage (L462):** Add a comment block describing its signature, expected input format, and return shape, or extract it into a named helper module.
  4. **Add a broker-contract validation test for net profit formula (L541–L544):** Create a unit test that verifies whether `d.profit` is gross or net for common broker configurations, and add an assertion or warning if the assumption is violated.
  5. **Tighten `HISTORY_CLOSE_TICKET_NOTE` regex (L176):** Consider requiring the comment to start with exactly `"Close #"` or `"[Close #"` (the standard MT5 auto-comment format) rather than the broader pattern, to reduce false positives on user comments.
  6. **Handle `ticket === 0` edge case in `pickNumericFallbackTicket` (L412):** Change `Math.abs(numeric) >= 1` to `Number.isFinite(numeric) && numeric !== 0.1 && Number.isInteger(numeric)` or a similar check that handles zero explicitly.


---
<!-- chunk:m14-c009 in=8824 out=4724 verified=true -->

## `src/features/history/HistoryScreen.tsx` (Lines 651–1137 of 2813)

- **Purpose:** This is the core data and rendering logic section of the History screen in the RTX5 mobile trading terminal. It wires together user preferences (date range, sort, summary visibility), theme/color logic, iOS-specific sticky-hero animation, three TanStack Query data sources (position history, deals, orders), locally retained recently-closed trades for demo-broker gaps, deduplication/merge logic across server and local sources, money summary calculations, and row mapping for display in the FlatList. It bridges Zustand stores (`useUserPreferences`, `useUIState`, `useLiveAccountState`, `usePositionsState`), i18n, and the responsive theme system to produce a final sorted, tab-filtered list of `HistoryRow` items.

- **Why We Use It:** The History screen is a primary user-facing feature in a trading app — traders need to review past fills, orders, and closed positions. This section exists because the data pipeline is complex: multiple backend endpoints must be queried, merged, deduplicated, date-filtered, and sorted, with special handling for iOS animation constraints, theme-aware styling, and the reality that demo brokers often lag in returning closed positions via the REST API. The "retain-on-blur" pattern (refs capturing state when the screen loses focus) prevents unnecessary re-renders when other tabs are active.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–L655:** Registers an immediate action handler `'history.filter.open'` that opens the history filter sheet. The comment explains this is a "first paint" action — no stack push, just a visual overlay. Uses `runImmediateAction` for timing instrumentation (likely performance tracing). The `useCallback` with `[]` deps means it's created once and never recreated.

  - **L657–L666:** Reads four values from the Zustand `useUserPreferences` store using `useShallow`: `historyRange`, `historyFromMs`, `historyToMs`, and `accountDetails`. The comment explains `useShallow` redraws only when one of these four values actually changes — a standard Zustand optimization to avoid re-renders on unrelated store mutations.

  - **L668–L671:** Reads `historySummaryDetailsVisible` and its setter from `useUserPreferences`. These are separate selectors (not batched) because the setter is stable (Zustand action references don't change), while the visibility flag toggles. The comment notes this is "saved" — persisted across sessions.

  - **L673–L674:** Gets `showHistoryActionSheet` from `useUIState` — a function that opens the "Sort By" bottom sheet. Stored as a single selector.

  - **L676–L679:** Gets the theme object `T` via `useTheme()` (provides colors, spacing, typography), computes `scrollSummary` from `shouldScrollTradingSummary(useResponsiveLayout())` — this determines whether the summary section scrolls with the list on small screens or large text.

  - **L680–L704:** iOS-specific sticky hero animation system. The comment block (L680–L684) explains the two scroll behaviors: pulling down past top translates the hero card 1:1 with the finger (rubber-banding), scrolling up clamps `translateY` at 0 so the hero pins to the top. `isIosStickyHero` is true only on iOS when `scrollSummary` is false. `iosScrollY` is an `Animated.Value` tracking scroll offset. `iosHeroTranslateY` uses `interpolate` with input range `[-1000, 0, 1]` → output `[1000, 0, 0]`, clamping right (no negative translate). `iosScrollEvent` wires `Animated.event` to `nativeEvent.contentOffset.y` with `useNativeDriver: true` for 60fps animation off the JS thread.

  - **L705–L717:** `iosStickyHeroHeight` state defaults to `HISTORY_IOS_STICKY_HERO_DEFAULT_HEIGHT`. `handleIosHeroLayout` measures the hero view's height and only updates state if the difference is ≥ 0.25 pixels (avoids sub-pixel thrashing). `handleIosHeroOverlayLayout` is a wrapper that extracts `event.nativeEvent.layout.height`, validates it's finite and positive, then delegates to `handleIosHeroLayout`.

  - **L718–L722:** Effect that resets `iosScrollY` to 0 when `isIosStickyHero` becomes false (e.g., layout changes disable sticky mode). Prevents stale animation values.

  - **L723:** Gets the i18n translation function `t`.

  - **L725–L729:** Theme mode logic. `isDark` comes from `useIsDarkTheme()`. `listThemeMode` uses `useActiveOrDeferredThemeMode(isScreenFocused, 560)` — when the screen is focused, theme updates immediately; when unfocused, updates are deferred by 560ms so theme switches on other screens don't cause janky re-renders here. `listIsDark` resolves to a boolean.

  - **L731–L738:** Picks `listT` color set (dark or light) and memoizes styles via `useMemo` with `withHistoryIosPlainSurfaces(makeStyles(listT, listIsDark))`. The comment notes iPhone card surfaces are handled separately from base styles.

  - **L739–L745:** Memoizes the animated style array for the sticky hero `Animated.View`. The comment (L739–L741) explains that Fabric's `useAnimatedProps` must never rebuild the native transform node mid-drag — this memoization prevents `translateY` from resetting to 0 during balance/focus/row updates on iPhone 15 / iOS 16–26.

  - **L747–L775:** Builds the "Sort By" action sheet config via `useMemo`. The config includes: title, `mt5Plain` presentation, adaptive detent, instant open, MT5 slide entry motion. On iOS (`HISTORY_IOS_PLAIN`), it prepends tab options (Orders, Positions, Deals) as selectable actions; then appends `SORT_OPTIONS`. Each action's `onPress` wraps the setter in `startTransition` so the tab/sort change is a low-priority update (keeps tap animation smooth). The `visualKey` uniquely identifies this sheet version for the preload system. Dependencies: `[sortBy, tab, t]`.

  - **L777–L782:** `openHistorySortSheet` callback — opens the sort sheet wrapped in `runImmediateAction` for performance timing. Dependencies include the memoized config and the sheet-opening function.

  - **L784–L798:** Preloads the sort action sheet in the background while History is focused. Uses `useUIState` to get `preloadScopedActionSheet`. The effect checks `isScreenFocused` first (skip if not visible), then calls `preloadHistoryActionSheet('history', historySortSheetConfig)` — warming the shared host so the actual tap has no first-measure cost. Dependencies: `[historySortSheetConfig, isScreenFocused, preloadScopedActionSheet]`.

  - **L800–L806:** Gets `accountLogin` from `useResolvedTradingLogin()` and `appForeground` from `useAppForeground()`. Comments document the three backend endpoints: `GET /api/v2/positions/{login}/history`, `GET /api/v2/account/deals`, `GET /api/v2/orders/{login}`.

  - **L808–L815:** Computes `historySubscribed` (true only when focused AND foreground) and `historyDataActive` (a deferred version of `historySubscribed` that activates slightly after, preventing slow tab switches). The comments explain that disabling polling alone still observes cache writes; unsubscribing prevents hidden history from remapping rows.

  - **L817–L823:** `historyDayKey` = `new Date().toDateString()` — used as a dependency so date-range presets like "Today" recalculate after midnight. The comment explains this enables "Today" to roll over naturally.

  - **L825–L829:** Resolves effective from/to timestamps via `resolveEffectiveHistoryDateRange(historyRange, historyFromMs, historyToMs)`. Memoized with `historyDayKey` in deps so it recomputes at midnight.

  - **L831–L837:** Converts millisecond timestamps to seconds (`Math.floor(ms / 1000)`) for the server contract. Null values stay `undefined` (open-ended ranges).

  - **L839–L847:** Calls `usePositionHistoryQuery` with `enabled: historyDataActive`, `subscribed: historySubscribed`, and the from/to range. Destructures `rawPositionHistory` (defaulting to `EMPTY_CLOSED_POSITIONS`), `refetch`, `isPending`, and `isError`.

  - **L849–L854:** Calls `useAccountDealsQuery` similarly. Also destructures `historyComplete` — false when the server couldn't send all deals (partial results).

  - **L856–L862:** Calls `useOrdersByLoginQuery` with the same enabled/subscribed/range pattern.

  - **L864–L881:** Refetch-on-focus logic. `wasFocusedRef` tracks the previous focus state. When `historyDataActive` transitions from false→true, all three refetch functions are called simultaneously. The comment explains this ensures trades closed on other screens appear immediately without waiting for the polling interval.

  - **L883–L885:** Computes `accountLoginStr` (for display in the details grid, falls back to `'—'`) and `accountLoginString` (for the summary query, `undefined` if no account).

  - **L887–L894:** Calls `useAccountSummary` with `enabled`/`subscribed` gating. Comments note the fallback: WebSocket live state is used for balance if the API hasn't responded yet.

  - **L896–L918:** Retained live account snapshot pattern. `retainedLiveAccountRef` stores `{ hasMetrics, balance }`. On first render (or when ref is null), it snapshots from `useLiveAccountState.getState()`. The `useShallow` selector returns live values when focused, or the retained snapshot when blurred — preventing stale balance flashes when switching to History right after closing a trade. When focused, the ref is updated to the current snapshot.

  - **L920–L924:** Computes `balance`: if `accountLogin` exists, prefer `liveBalance` when `hasLiveMetrics` is true, otherwise use `accountSummary?.balance` or fall back to `liveBalance`. No account → balance 0. `currency` defaults to `'USD'`.

  - **L926–L930:** `orderHistory` — filters raw orders by date range if account exists, otherwise empty.

  - **L932–L980:** Recently-closed positions/deals retention and merge logic. The comment (L932–L937) explains demo brokers don't always populate `/positions/{login}/history` immediately after close, so the app rebuilds closed positions from the deals stream and merges with server data. `RetainedRecentlyClosedState` type uses `Pick` to extract only needed fields. The ref pattern mirrors the live account pattern — snapshot on blur, live on focus. `derivedClosedPositions` is derived from `rawDeals` via `deriveClosedPositionsFromDeals`. `mergedClosedPositions` chains two `mergeClosedPositionSources` calls: first merges raw + derived, then merges in recently-closed (server wins on collisions).

  - **L982–L986:** `positionHistory` — filters merged closed positions by date range.

  - **L988–L1040:** Merges locally-synthesized `entry_out` deals with server deals. Uses a deduplication strategy: builds sets of seen tickets, seen out-position-tickets, and out-signatures (symbol + volume + time) from `rawDeals`, then filters `recentlyClosedDeals` against all three. The signature check (L1034–L1036) uses `Math.abs(sig.volume - vol) < 1e-4` and `Math.abs(sig.time - dealTime) <= 2` — a 2-second tolerance window and floating-point volume comparison. Fresh local deals are prepended to `rawDeals`.

  - **L1042–L1046:** `dealHistory` — filters merged deals by date range.

  - **L1048–L1058:** Computes money summary (commission, P/L, deposit) via `calculateHistoryMoneySummary`. The comment notes closed P/L includes swap, commission, and fee once; deposit prefers exact ledger rows.

  - **L1060:** Destructures `closedCommission`, `totalClosedPnl`, `deposit` from the summary.

  - **L1062–L1078:** `mappedCacheRef` — a mutable ref that caches mapped `HistoryRow[]` for orders, deals, and positions. Initialized with empty defaults. This avoids re-mapping when data hasn't changed between tab switches.

  - **L1080–L1109:** `mergedUniqueHistoryRows` — deduplicates across all three record types. Uses `seenIds` Set for deduplication. Priority order: positions → orders → deals (positions win). The cache-ref pattern means re-mapping only happens when source arrays change identity.

  - **L1111–L1115:** `baseData` — selects rows for the current tab via `selectHistoryRowsForTab(tab, mergedUniqueHistoryRows)`.

  - **L1117–L1119:** `keyedBaseData` assigns stable list keys. `data` sorts by the chosen sort option.

  - **L1121–L1125:** `renderHistoryRow` callback — renders a single `HistoryItemRow` with theme and currency props. Memoized on `[listT, currency, listIsDark]`.

  - **L1127:** `iosScrollPauseHandlers` — handlers for pausing/resuming scroll on iOS (likely for interaction-with-keyboard or modal scenarios).

  - **L1129–L1131:** `handleSelectTab` — wraps `setTab` in `startTransition` for smooth tab switching without blocking the UI.

  - **L1133–L1137:** `profitRows` — filters `data` to rows that have a numeric `profit` property (closed trades and closing deals), using a type assertion to `Array<HistoryRow & { profit: number }>`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/v2/positions/{login}/history` — closed position history, paged by from/to time windows (seconds), login-based
  - `GET /api/v2/account/deals` — deal history, JWT-resolved, date-range aware
  - `GET /api/v2/orders/{login}` — order history, login-based
  - `GET /api/account/summary` — account summary (balance, currency, leverage)
  - All queries gated by `enabled` (network loading) and `subscribed` (cache observation) flags
  - Time parameters in seconds (`Math.floor(ms / 1000)`)
  - No WebSocket opcodes in this slice; references to live state via Zustand stores

- **Strengths:**
  - **L659–L666:** Excellent use of `useShallow` to minimize re-renders from Zustand store subscriptions.
  - **L685–L704:** Well-documented iOS sticky hero with native-driver animation — smooth 60fps scroll physics.
  - **L706–L707:** Sub-pixel threshold (0.25px) prevents layout thrashing from floating-point measurement noise.
  - **L739–L745:** Critical Fabric compatibility — memoizing animated style array prevents native transform node rebuilds mid-drag.
  - **L870–L881:** Refetch-on-focus pattern ensures data freshness across tab navigation without blocking transitions.
  - **L896–L918:** Retained-on-blur pattern for live account state prevents stale balance flashes — a real production concern.
  - **L932–L980:** Three-source merge (server positions + derived-from-deals + locally-retained) handles demo broker delays gracefully.
  - **L988–L1040:** Sophisticated deduplication with signature-based matching (2-second tolerance) handles race conditions between local synthesis and server data.
  - **L1062–L1109:** Cache-ref pattern avoids redundant re-mapping on tab switches — performance-conscious for large datasets.

- **Issues, Bugs & Risks:**
  - **L823:** `new Date().toDateString()` is computed on every render without memoization. While the value rarely changes, this creates a new string object each render, potentially causing unnecessary `useMemo` invalidation at L828 (though string equality should prevent that in practice).
  - **L870–L881:** The refetch-on-focus effect has `isScreenFocused` in its dependency array (L881) but the guard at L874 only checks `historyDataActive && !wasFocusedRef.current`. If `isScreenFocused` changes without `historyDataActive` changing (unlikely but possible during rapid focus/blur), the ref update at L880 still fires, which is correct. However, the dependency on `isScreenFocused` in L881 is redundant with `historyDataActive` which already incorporates it — this could cause double-fires if both change in the same render.
  - **L900–L906:** The initialization pattern `if (retainedLiveAccountRef.current === null)` only runs once (on mount). If `useLiveAccountState` hasn't loaded yet at mount time, the initial snapshot could be stale/default values that never get refreshed until the screen is focused.
  - **L938–L941:** Using `ReturnType<typeof usePositionsState.getState>` and `Pick<>` is fragile — if the Zustand store's state shape changes, TypeScript will catch it, but the type is implicitly coupled to the store's internals.
  - **L1034–L1036:** The 2-second time tolerance and `1e-4` volume epsilon are magic numbers without named constants. If the broker's clock skew exceeds 2 seconds, deduplication will fail silently, potentially showing duplicate deals.
  - **L1098–L1107:** The deduplication uses `row.id` as the unique key. If `mapServerRecordToHistoryRow` generates IDs that collide across types (e.g., an order and a deal with the same ticket number), the positions-wins priority might not be the desired behavior in all cases.
  - **L1135:** Type assertion `as Array<HistoryRow & { profit: number }>` is unsafe — if `profit` is `0` or `NaN`, the `typeof item.profit === 'number'` check passes but the value may not be meaningful. No guard against `NaN`.

- **Recommended Changes & Improvements:**
  - Extract magic numbers at L1034–L1036 (tolerance window, volume epsilon) into named constants (e.g., `DEAL_DEDUP_TIME_TOLERANCE_MS = 2000`, `DEAL_DEDUP_VOLUME_EPSILON = 1e-4`) with documentation explaining the broker clock-skew assumption.
  - Add `NaN` guard to `profitRows` filter at L1135: `typeof item.profit === 'number' && Number.isFinite(item.profit)`.
  - Memoize `historyDayKey` at L823 with `useMemo(() => new Date().toDateString(), [])` or a time-based trigger to avoid creating a new string on every render.
  - Consider adding a comment or assertion at L1098 documenting what `row.id` is composed of (e.g., `${type}_${ticket}`) to make the collision-resistance guarantee explicit.
  - At L900–L906, add a safeguard: if `initialLiveAccount` has default/placeholder values (e.g., `hasMetrics: false, balance: 0`), consider deferring the ref initialization until actual metrics arrive, or document that the first blur/focus cycle will correct any staleness.
  - The `useCallback` at L1129–L1131 has an empty dependency array but references `startTransition` and `setTab` — if these are stable references (Zustand setter), it's fine, but adding them as deps would be more defensive and prevent potential stale closure bugs if the component is ever wrapped in a memo boundary.


---
<!-- chunk:m14-c010 in=11485 out=4314 verified=true -->

## `src/features/history/HistoryScreen.tsx` (Lines 1138–1787 of 2813)

- **Purpose:** This segment contains the rendering logic for the History screen body (`historyBodyContent`), including the balance/summary card, the scrollable history rows list, the `HistoryListHeader` component with tab controls and metric pills, and two small helper components (`HistoryNoteLine`, `HistoryTradeLikeBody`). It also exposes the public `HistoryScreen` wrapper that wires in focus-aware deferred rendering and account gating.

- **Why We Use It:** The History screen lets users browse past trades (Orders, Deals, Positions, combined). This segment is the "middle" rendering layer: `historyBodyContent` is a memoized body computed once and rebuilt only when relevant state changes, preventing unnecessary re-renders. The `HistoryListHeader` is extracted into a separate `memo`'d component to further reduce re-render surface. The `formatHistoryLots` utility ensures lot sizes are displayed consistently with the Trade screen.

- **Line-by-Line & Comment Walkthrough:**

  - **L1138–1140:** Blank line, then `netProfit` computed via `useMemo` by reducing `profitRows` to a sum of `.profit` values. The comment explains it is the "Net P/L of the shown rows, added up." Dependency array is `[profitRows]`.

  - **L1142–1146:** `winRate` is a `useMemo` that returns `'0%'` when `profitRows` is empty, otherwise calls `calculateWinRatePercentFromPnl` on the mapped profit array. The comment clarifies it represents the "Share of winning trades, as 'NN%'." Dependency is `[profitRows]`.

  - **L1148–1149:** `filledCount` is a `useMemo` filtering `data` for items with `status === 'filled'`. Comment says it's shown on the Orders tab. Depends on `[data]`.

  - **L1151–1152:** `netTone` is derived from `netProfit` — `'positive'` if >0, `'negative'` if <0, `'neutral'` if zero. Comment: "Green for profit, red for loss, plain for zero."

  - **L1154–1155:** `historyRangeLabel` is the translated name of the chosen period via `t(historyRange)`. Comment: "Translated name of the chosen period."

  - **L1157–1160:** `toggleHistorySummaryDetails` is a `useCallback` that toggles `historySummaryDetailsVisible`. It depends on both the state variable and its setter, which is redundant (the setter is stable) but not harmful. Comment: "Opens or closes the summary details grid when the balance is tapped."

  - **L1162–1164:** `historyError` is a boolean expression determining whether to show an error. The comment explains it only triggers when "all" required lists for a tab have failed. The ternary chain handles four tabs: `Orders` → `ordersError`, `Deals` → `dealsError`, `Deals & Orders` → `dealsError && ordersError` (both must fail), default → `positionsError && dealsError`. Guarded by `accountLogin !== undefined`.

  - **L1166–1179:** `historyLoading` is a compound boolean: only true when `accountLogin` is defined, data is empty, data is being listened to or active, there is no error, AND the specific pending flags for the current tab match. The nested ternary mirrors `historyError`'s logic. Comment explains this is "Loading" shown only under these conditions.

  - **L1181–1189:** `retryHistory` is a `useCallback` that re-fetches the relevant data sources for the active tab. It early-returns if `historyDataActive` is false or `accountLogin` is undefined. For `Deals & Orders` it fires both `refetchDeals()` and `refetchOrders()`. Uses `void` to discard promise return values. Dependency array is exhaustive.

  - **L1191–1193:** `historyNotice` is a conditional string: `null` when no account, error text when `historyError`, an "incomplete" warning when `historyComplete === false` and the tab is not Orders, otherwise `null`. Comment explains it shows error or partial-data warnings.

  - **L1195–1199:** `bottomTabBarHeight` is read from `BottomTabBarHeightContext`. `listBottomPadding` is computed per platform: iOS uses the context value + 20 (fallback 116), Android uses 32. Comment notes this matches the active bottom tab bar height.

  - **L1201–1204:** `listContentContainerStyle` is a `useMemo` combining `styles.listContent` with the computed `paddingBottom`. Depends on `[listBottomPadding, styles.listContent]`.

  - **L1206–1215:** `listEmptyComponent` is a memoized JSX block: renders an `ActivityIndicator` when loading, a text showing either "Loading history...", the error/incomplete notice, or "No history records", plus a `FastPressable` "Retry" button when a notice is shown but not loading. Uses `accessibilityLiveRegion="polite"`. Dependency array includes `historyLoading`, `historyNotice`, `listT.accent`, `listT.textMuted`, `retryHistory`, `styles.emptyText`, `t`.

  - **L1217–1218:** Comment introduces `historyBodyContent` as "Everything under the top bar, built once and only rebuilt when one of the listed values changes."

  - **L1219–1259:** `historyBodyContent` is a large `useMemo`. Inside it, `historySummaryHeader` is built as a fragment containing: a non-interactive heading "Account Summary" (L1223–1225, `pointerEvents="none"`), and a balance card (L1229–1257) wrapped in a `FastPressable` that toggles the summary details. The balance label is conditionally rendered with a trailing colon on iOS (L1240–1242). The balance value uses `adjustsFontSizeToFit` and shows `'--'` when not a finite number (L1247–1253). Currency is shown in a sub-colored `Text` (L1254).

  - **L1261–1288:** `listHeader` is a memoized `HistoryListHeader` component instance. It passes a large set of props: scroll/summary flags, styles, theme colors, translation function, account info, deposit/P&L/commission, range label, filter/sort callbacks, tab state, loading/error flags, counts, win rate, net profit, and net tone.

  - **L1290–1332:** Conditional branch for iOS sticky hero mode (`isIosStickyHero`). Renders an `Animated.FlatList` with many iOS-specific scroll tuning props (`canCancelContentTouches`, `nestedScrollEnabled`, `bounces`, `alwaysBounceVertical`, `automaticallyAdjustContentInsets: false`, `contentInsetAdjustmentBehavior: 'never'`, etc.). Uses `extraData={tab}` to force re-render on tab change. Sets `initialNumToRender` and `windowSize` based on `isScreenFocused` (8/7 when focused, 3/2 when unfocused). `onScroll` is wired to `iosHeroScrollEvent`. An `Animated.View` overlays the summary header with `pointerEvents="box-none"`.

  - **L1334–1379:** Non-sticky-hero path: returns a fragment with the summary header (when `!scrollSummary`), then a standard `FlatList`. The FlatList has platform-specific iOS props for bounce/inset behavior (L1345–1353), `extraData={tab}`, `initialNumToRender` responsive to focus, platform-aware `maxToRenderPerBatch`/`updateCellsBatchingPeriod`/`windowSize`, `removeClippedSubviews` on Android only, iOS scroll pause handlers, `ListHeaderComponent`, `renderItem`, and `ListEmptyComponent`.

  - **L1381–1418:** Dependency array for `historyBodyContent` — 35 items covering all referenced state, callbacks, styles, and theme values. This is exhaustive and correct.

  - **L1420–1445:** The render return of `HistoryScreenInner`: wraps in `<Screen>` with dark background, conditionally renders either an iOS-style `AppHeader` with `HistoryIosHeaderActions` (filter on right) or a plain `AppHeader`, then renders `historyBodyContent`.

  - **L1447–1456:** `HistoryScreen` is the public export: a wrapper component using `useIsFocused()` and `useNextFrameValue()` to defer focus state by one frame, then rendering inside `<AccountPageGate page="History">`. Comment explains it passes "is this tab visible" one frame late.

  - **L1458–1508:** `HistoryListHeader` is a `memo`-wrapped functional component with an extensive typed props interface (21 props). The type definition is inline and covers scroll/summary flags, styles, theme, data, counts, and callbacks.

  - **L1509–1512:** `useIosStickySpacer` is a boolean: true when not scrolling summary, and `iosStickyHeroSpacerHeight` is a positive number. Used later to conditionally render spacer views.

  - **L1514–1532:** Renders the conditional summary header (L1518), sticky spacer (L1519), and either `HistoryIosDetailsList` for iPhone look (L1524–1532) or the summary details grid for non-iPhone (L1536–1591). The details list passes account, deposit, and commission props.

  - **L1534–1591:** Non-iPhone summary details grid: three rows. Row 1 (L1544–1558): Account ID and Deposit with subtle borders. Row 2 (L1560–1574): Closed P/L (color-coded by sign) and Commission. Row 3 (L1576–1589): Range label as a `FastPressable` that opens the filter, colored with accent. Each row uses conditional dark/light border colors via `listIsDark`.

  - **L1593–1691:** Controls card. Non-iPhone: a top controls row (L1599–1646) with Sort button (`swap-vertical-outline` icon), tab segments from `TABS` array, and clock/filter button. All use `FastPressable` with `activateOnPressIn={Platform.OS !== 'ios'}` and `unstable_pressDelay={0}`. Metrics row (L1648–1690): four `MetricPill` instances — Range, Filled/Win Rate (conditional on tab), Trades count, and Net P/L. Loading/error states show `'--'` placeholders.

  - **L1693–1720:** Record band: iPhone uses a `recordBand` style with current tab name and ellipsis menu for sort; Android uses `sectionHeader` with "Trade Records" title and record count.

  - **L1723–1731:** `formatHistoryLots` utility: guards against non-finite or non-positive values (returns `'0.00'`), rounds to 8 decimal places, then conditionally returns 2-decimal format or a trailing-zero-stripped full-precision string. Handles micro-lots.

  - **L1733–1741:** `HistoryNoteLine` component: renders a chat bubble icon and a single-line note text in muted color. Takes `note` string and `T` theme colors.

  - **L1746–1787:** `HistoryTradeLikeBody` component: takes 14 typed props for rendering a trade row body. Computes `sideColor` from buy/sell flags, `showArrow` from optional open/close text, `profitText` from profit value (null-safe, strips leading `+` in iPhone mode, appends currency otherwise). Returns a header row with left/right columns.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All data fetching is abstracted into the parent component's `refetch*` callbacks and query hooks; this segment only consumes already-fetched data.

- **Strengths:**
  - **L1140, 1143–1146, 1149:** Extensive use of `useMemo` for derived values (`netProfit`, `winRate`, `filledCount`) prevents redundant recalculations.
  - **L1162–1179:** Sophisticated error/loading logic accounts for multi-list failure semantics per tab — e.g., "Deals & Orders" only shows error when both fail.
  - **L1182–1189:** `retryHistory` correctly handles all four tab types with proper early-exit guards.
  - **L1219, 1381–1418:** The exhaustive 35-item dependency array for `historyBodyContent` demonstrates careful memoization discipline.
  - **L1290–1332 vs 1334–1379:** Clean separation between iOS sticky hero and normal rendering paths.
  - **L1452–1456:** `useNextFrameValue` defers focus by one frame, avoiding layout thrashing on tab switch.
  - **L1458:** `HistoryListHeader` is `memo`-wrapped with a full inline type definition, enabling prop-based shallow comparison.
  - **L1723–1731:** `formatHistoryLots` handles edge cases (NaN, Infinity, negative) and preserves micro-lot precision while trimming trailing zeros.

- **Issues, Bugs & Risks:**
  - **L1158–1160:** `toggleHistorySummaryDetails` includes `historySummaryDetailsVisible` in its dependency array, causing the callback identity to change on every toggle. This defeats the purpose of `useCallback` — the callback should use the functional updater form `setHistorySummaryDetailsVisible(prev => !prev)` and omit the state from deps. As-is, every downstream consumer that depends on this callback (e.g., `historyBodyContent` at L1415) re-renders unnecessarily.
  - **L1193:** `historyNotice` uses a long inline ternary chain that is hard to read and maintain. The logic `tab !== 'Orders' && historyComplete === false` silently omits the "incomplete" warning for the Orders tab — this may be intentional per the comment but could surprise users on Orders tab if data is genuinely incomplete.
  - **L1206–1215:** `listEmptyComponent` is memoized but creates a new JSX tree inline. The `t()` calls inside are re-evaluated on every render of the memo factory, but the dependency array includes `t`, so this is correct — however, the inline arrow function for `onPress={retryHistory}` is fine since `retryHistory` is already stable.
  - **L1311, 1360:** `initialNumToRender={isScreenFocused ? 8 : 3}` — the "3" for unfocused state is quite low; on slow devices with long lists, the first paint after tab switch may flash an empty state briefly.
  - **L1345–1353:** The iOS-specific props are spread via `{...(Platform.OS === 'ios' ? {...} : undefined)}`. Spreading `undefined` is a no-op in React Native, but TypeScript may warn about incompatible spread types depending on strictness settings.
  - **L1382–1418:** The dependency array has 35 entries. While exhaustive, this large array increases the chance of a missing dependency being missed during future edits. Consider extracting sub-components further to reduce the dependency surface.
  - **L1483–1508:** The inline type annotation for `HistoryListHeader` props is 25 lines long. Extracting this to a named interface would improve readability and enable reuse.
  - **L1524–1532 vs 1536–1591:** Two separate conditional blocks render different detail list styles (iPhone vs Android). This is intentional but could be refactored into a single component with a `platform` prop to reduce duplication.
  - **L1666–1675:** On `tab === 'Orders'`, the metric pill label is "Filled" and value is `filledCount / dataLength`. The `dataLength` is the total row count including non-filled statuses. This is correct but the division-by-zero case is not explicitly guarded — if `dataLength` is 0 and the loading/error condition is false, the expression `filledCount / dataLength` evaluates to `"0 / 0"`.
  - **L1727:** `Math.round(safe * 1e8) / 1e8` — multiplying by 1e8 can introduce floating-point precision issues for very large lot sizes (>~90 million), though this is unlikely in practice for trading lot sizes.
  - **L1782:** `formatLivePositionPnl(profit).replace(/^\+/, '')` — this strips the leading `+` sign for iPhone mode. If `formatLivePositionPnl` changes its output format, this regex may silently fail. This is a fragile coupling.

- **Recommended Changes & Improvements:**
  1. **L1158–1160:** Refactor `toggleHistorySummaryDetails` to use the functional updater form: `setHistorySummaryDetailsVisible(prev => !prev)` and remove `historySummaryDetailsVisible` from the dependency array, leaving only `[setHistorySummaryDetailsVisible]`.
  2. **L1483–1508:** Extract the inline type annotation into a named `HistoryListHeaderProps` interface for reusability and clarity.
  3. **L1382–1418:** Consider decomposing `historyBodyContent` into smaller sub-components (e.g., `SummaryCard`, `ControlsCard`, `RecordBand`) to reduce the 35-item dependency array and improve incremental re-render performance.
  4. **L1345–1353:** Replace the conditional spread with a static platform check using a helper function that returns a typed props object, improving TypeScript strictness.
  5. **L1666–1675:** Add a guard for `dataLength === 0` when computing the "Filled" metric to avoid displaying `"0 / 0"`.
  6. **L1193:** Consider extracting the `historyNotice` ternary chain into a helper function for testability and readability.
  7. **L1782:** Add a comment or unit test documenting the expected output format of `formatLivePositionPnl` to catch regressions if the upstream function changes.


---
<!-- chunk:m14-c011 in=11543 out=4790 verified=true -->

# Audit: `src/features/history/HistoryScreen.tsx` (Lines 1788–2437)

## `src/features/history/HistoryScreen.tsx` (Lines 1788–2437 of 2813)

- **Purpose:** This slice contains the rendering logic for history list items in the RTX5 mobile trading terminal. It includes three primary UI components — `HistoryItemRow` (generic history items like deposits/withdrawals), `ClosedPositionRow` (closed trade cards), and `MetricPill` (summary metric tiles) — plus several pure utility functions (`shortTime`, `parseLine1`, `compareAscii`, `parseTicketSortKey`, `sortHistoryRows`) and two `StyleSheet.create` blocks (`rStyles` and `cpStyles`) that define the visual layout for Android card-based rows. The code implements a dual-mode rendering strategy: a "plain" iPhone look (`HISTORY_IOS_PLAIN`) and an Android "card" look.

- **Why We Use It:** These components are the visual building blocks of the Trade History screen. `HistoryItemRow` is a "router" that delegates closed positions to `ClosedPositionRow` and renders generic operations (deposits, withdrawals, balance adjustments) itself. `MetricPill` provides interactive summary statistics (win rate, net P/L, etc.) at the top of the history view. The utility functions (`parseLine1`, `sortHistoryRows`) decouple data parsing and sorting from rendering, enabling efficient sorting of 5,000+ deal histories without ICU overhead. The `memo()` wrappers on all row components prevent unnecessary re-renders in long lists.

- **Line-by-Line & Comment Walkthrough:**

  - **L1788–1790:** Conditional rendering of the ticket ID label. If `HISTORY_IOS_PLAIN` is true (iPhone "plain" mode), the ticket number is hidden. Otherwise, a `<Text>` displays `#{ticket}` in muted color with single-line truncation. This is the tail end of a `ClosedPositionRow`'s plain-mode body rendered via `HistoryTradeLikeBody`.

  - **L1792–1829:** A `<View>` container (`hRow.symbolLine`) holding the symbol, side badge, volume, and status slot. The symbol `<Text>` uses `hRow.symbol` style with optional `symbolPlain` override (L1793). The side badge (L1797–1813) conditionally renders only when `side` is truthy, with background colors set by `isBuy`/`isSell` booleans — blue `rgba(37,99,235,0.15)` for buy, red `rgba(220,38,38,0.12)` for sell, grey for unknown. The volume text (L1815–1826) is conditionally shown only when `volume` is truthy. L1820 has a precedence bug in the color expression: `HISTORY_IOS_PLAIN && (isBuy || isSell) ? sideColor : T.textMuted` — the `&&` binds tighter than `?:`, so this evaluates as `(HISTORY_IOS_PLAIN && (isBuy || isSell)) ? sideColor : T.textMuted`, which is likely not the author's intent if they meant `HISTORY_IOS_PLAIN && ((isBuy || isSell) ? sideColor : T.textMuted)`. L1828 renders `statusSlot`, a React fragment passed in from the parent.

  - **L1831–1845:** Price display section. When `showArrow` is true, it renders an open price, a forward arrow icon, and a close price in a horizontal row. Otherwise, a single `<Text>` shows `priceFallback`. The `HISTORY_IOS_PLAIN` flag conditionally selects plain vs. standard price styles.

  - **L1846–1868:** The right column of the closed-position row. L1849–1857: If `profitText` is not null, shows the P/L with color based on sign (`T.trading.profit` for ≥0, `T.trading.loss` for <0), with `adjustsFontSizeToFit` for long numbers. L1858–1860: If no profit text, shows only the time. L1862–1864: Conditionally shows the date below profit — only when `profitText !== null && !HISTORY_IOS_PLAIN`, so iPhone plain mode hides the redundant date.

  - **L1870–1875:** Comments explaining `HistoryItemRow` — a generic row for account operations (deposits, withdrawals, balance adjustments) that delegates closed positions to `ClosedPositionRow`.

  - **L1876–1886:** `HistoryItemRow` component signature, wrapped in `memo()`. Props: `item` (HistoryRow), optional `T` (ThemeColors), optional `isDark`, and `currency` (string). This is the generic row component for non-closed-position history items.

  - **L1887–1889:** Defaults for theme props. `T` falls back to `GDark` (dark theme) when `propT` is undefined. `isDark` defaults to `true` when `T === GDark`. This provides sensible defaults but always defaults to dark theme, which could be problematic if the light theme is needed but `T` is not passed.

  - **L1890–1895:** Checks if the item is a closed position (`item.recordKind === 'closed-position'`). If so, delegates entirely to `ClosedPositionRow`. This is a routing pattern that separates concerns between generic history items and closed trade cards.

  - **L1897–1903:** Parses the top text of the item. If `item.parsedSymbol` is defined, uses pre-parsed fields (`parsedSymbol`, `parsedSide`, `parsedVolume`). Otherwise falls back to `parseLine1(item.line1)`. L1901: Lowercases `side` and strips commas. L1902–1903: Determines `isBuy`/`isSell` via string inclusion checks on the lowercased side.

  - **L1905–1910:** Extracts `profit` as a number or null. L1909–1910: Status color logic — green `#16A34A` for filled, amber `#D97706` for expired, red `#DC2626` for rejected, muted for anything else. The nested ternary is valid but dense.

  - **L1912:** Parses `item.line2` for an arrow character `→` to split into open/close price parts. Returns `null` if no arrow is found.

  - **L1914–1969:** The `HISTORY_IOS_PLAIN` branch of `HistoryItemRow`. L1916–1927: Renders a row card with conditional background/border colors based on `isDark`, and applies `rowCardPlain` override for iPhone. L1928–1961: Delegates to `HistoryTradeLikeBody` with props from the parsed item fields. L1942–1959: Renders a `statusSlot` that conditionally shows a status badge (FILLED, CANCELED, etc.) using `shouldShowHistoryStatus()`. The status badge has hardcoded colors for dark/light backgrounds. L1963–1967: Optionally renders a note/comment line via `HistoryNoteLine`.

  - **L1972–2055:** The Android "card" branch of `HistoryItemRow`. L1974–1983: Card layout with shadow styles. L1984: Corner ticket label `#item.ticketLabel`. L1985–2052: A two-row body — `rowTop` contains symbol, side badge, volume, and status badge; `priceRow` contains arrow-separated prices or fallback text plus time. L2020–2031: Profit P/L display with sign prefix (`+` for positive), formatted to 2 decimal places. L2034–2045: Price row with arrow split or fallback, plus time text. L2046–2051: Optional note row with a chat bubble icon.

  - **L2057–2058:** Comment explaining `ClosedPositionRow` — renders a closed trade, using `HistoryTradeLikeBody` on iPhone and a card layout on Android.

  - **L2059–2069:** `ClosedPositionRow` component. L2059: Extracts `symbol` from `item.symbolRaw`, `item.parsedSymbol`, or fallback to `parseLine1()`. L2060–2063: Parses `sideRaw` to lowercase, determines buy/sell labels. L2064–2066: Extracts `volumeNum` with fallback chain. L2067–2069: Extracts `openPrice`, `closePrice`, and `profit` with NaN/0 defaults for non-numeric values.

  - **L2071–2111:** `HISTORY_IOS_PLAIN` branch. L2073–2086: Row with plain styling. L2088–2102: Delegates to `HistoryTradeLikeBody` with formatted symbol (`fmt.symbol()`), formatted volume (`formatHistoryLots()`), and formatted prices via `formatBackendPrice()`. L2098: `priceFallback` is empty string `""` — the closed-position card always has arrow-separated prices, so no fallback is needed. L2101: Time is formatted by replacing spaces with triple-spaces for alignment. L2104–2108: Optional note line.

  - **L2113–2188:** Android card branch. L2118: Redundant ternary — `isDark ? T.glass2 : T.glass2` is always `T.glass2`. This is a dead code path (no visual difference regardless of `isDark`). L2126: Corner ticket label. L2128–2164: Header row with symbol, side badge, volume, and P/L. L2161: P/L uses `fmt.pnlPrecise(profit)` with currency suffix. L2165–2177: Price row with arrow-separated open/close prices and date. L2176: Same triple-space time formatting. L2179–2184: Optional note row.

  - **L2190–2255:** `MetricPill` component — a reusable summary tile (e.g., "Win Rate: 65%"). L2195–2201: Props include `label`, `value`, `icon`, `tone`, `T`, `isDark`, and optional `onPress`. L2203–2208: `valueStyle` array selects plain vs. standard font size based on `HISTORY_IOS_PLAIN`, with color overrides for positive/negative tones. L2210–2224: iPhone plain mode renders a simple label-value line, wrapped in `FastPressable` if `onPress` is provided. L2227–2255: Android mode renders a pill card with an icon, label, and value, also wrapped in `FastPressable` conditionally.

  - **L2257–2261:** `shortTime(input)` — extracts the time portion from a "date time" string by splitting on space and returning `parts[1]`. Returns the full input if there's no space.

  - **L2263–2275:** `parseLine1(line1)` — splits a history row's top text (e.g., "EURUSD buy 0.10") into `symbol`, `side`, and `volume`. L2266: Uses regex `\s+` for whitespace splitting. L2267: First token is symbol, falls back to entire `line1` if empty. L2268–2269: Second token is side, third is volume. L2271: Volume is only included if it parses as a finite number. L2272: Volume is formatted to 2 decimal places.

  - **L2277–2280:** `compareAscii(a, b)` — a fast ASCII comparator for string sorting. Returns -1, 0, or 1 based on standard comparison operators, avoiding the overhead of `localeCompare` on large datasets.

  - **L2282–2288:** `parseTicketSortKey(label)` — extracts a numeric sort key from a ticket label. Strips leading `#`, converts to number, returns `NaN` if non-numeric.

  - **L2290–2348:** `sortHistoryRows<Row>(rows, sortBy)` — generic sorting function for history rows. L2293: "Default" returns a shallow copy preserving server order. L2297–2301: "Profit" sorts descending by profit (highest first), using `NEGATIVE_INFINITY` as null sentinel. L2303–2310: "Volume" uses Schwartzian transform — decorates each row with a parsed volume key, sorts descending, then maps back. L2312–2325: "Ticket" uses decorated sort with numeric keys when possible, falling back to ASCII comparison. L2327–2347: Other sort keys (Symbol, Type, Open Time, Close Time) use Schwartzian transform with ASCII comparison. Time sorts are descending (most recent first, L2342); other sorts are ascending (L2344).

  - **L2350–2403:** `rStyles` — StyleSheet for Android card layout of generic history items. Defines `rowCard`, `rowCardPlain`, shadow variants, `cornerId`, `rowBody`, `rowTop`, `symbolLine`, `symbolText`, `sideBadge`, `sideText`, `volumeText`, `statusBadge`, `statusText`, `rightCol`, `pnlText`, `priceRow`, `priceTrack`, `timeText`, `timeOnly`, `noteRow`, `noteText`. All use `FONT_SIZE`, `FONT_WEIGHT`, and `spacing` constants. `fontVariant: ['tabular-nums']` is used on numeric values for consistent digit width.

  - **L2405–2437:** `cpStyles` — StyleSheet for closed-position cards on Android. Defines `row`, `rowPlain`, `shadowLight`, `shadowDark`, `body`, `headerRow`. Structure mirrors `rStyles` but with closed-position-specific class names. The slice ends mid-definition at L2437.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a rendering/presentation layer with no direct network calls.

- **Strengths:**
  1. **L1876, L2058, L2195:** All row components are wrapped in `memo()` to prevent unnecessary re-renders in long history lists — critical for performance with 5,000+ items.
  2. **L1890–1895:** The `HistoryItemRow` cleanly routes closed positions to `ClosedPositionRow`, separating concerns and avoiding monolithic conditional rendering.
  3. **L2277–2280:** `compareAscii` avoids expensive `localeCompare` for large-scale sorting — a concrete performance optimization documented in the comment.
  4. **L2290–2348:** `sortHistoryRows` uses the Schwartzian transform pattern for Volume, Ticket, Symbol, Type, and Time sorts, extracting keys once in O(N) rather than repeated parsing during O(N log N) comparisons.
  5. **L2282–2288:** `parseTicketSortKey` handles both `#123` and `123` formats gracefully, with NaN fallback for non-numeric labels.
  6. **L1897–1900:** Dual-path parsing (pre-parsed fields vs. fallback to `parseLine1`) ensures robustness against data format variations.

- **Issues, Bugs & Risks:**
  1. **L1820 (Operator Precedence Bug):** The expression `HISTORY_IOS_PLAIN && (isBuy || isSell) ? sideColor : T.textMuted` evaluates as `(HISTORY_IOS_PLAIN && (isBuy || isSell)) ? sideColor : T.textMuted`. This means volume text color is `sideColor` only in iOS plain mode AND for buy/sell — but in non-plain mode, volume always gets `T.textMuted` even for buy/sell. If the intent was to apply `sideColor` regardless of mode for buy/sell, the parenthesization should be `HISTORY_IOS_PLAIN && ((isBuy || isSell) ? sideColor : T.textMuted)` or simply `(isBuy || isSell) ? sideColor : T.textMuted`.
  2. **L2118 (Dead Code):** `backgroundColor: isDark ? T.glass2 : T.glass2` — both branches are identical. This is a copy-paste error; either the light-mode value should be different (e.g., `T.glass1`) or the ternary is unnecessary.
  3. **L1902–1903 (Loose String Matching):** `sideLower.includes('buy')` and `sideLower.includes('sell')` could match unintended strings (e.g., "reseller" contains "sell"). For controlled broker data this is likely safe, but it's a fragile assumption.
  4. **L1888 (Dark Theme Default):** `propT ?? GDark` means that if a caller forgets to pass `T`, the component silently renders in dark mode. This could cause visual regressions in light-theme contexts.
  5. **L2064–2066 (Numeric Coercion):** `Number(item.parsedVolume ?? parseLine1(item.line1).volume) || 0` — if `parseLine1` returns an empty string `''`, `Number('')` is `0`, which is falsy, so `|| 0` is redundant but harmless. However, if `parsedVolume` is `'0.00'`, `Number('0.00')` is `0`, which is also falsy, causing `|| 0` to kick in — this is correct behavior but subtly fragile if a legitimate zero-volume row needs special handling.
  6. **L1909–1910 (Nested Ternary Readability):** The triple-nested ternary for `statusColor` is functional but hard to maintain. A lookup map would be more extensible.
  7. **L2299 (Negative Infinity as Null Sentinel):** Using `Number.NEGATIVE_INFINITY` as the default for missing profit means rows without profit data sort to the bottom in descending profit order. This is intentional but undocumented — a future maintainer might not realize this is the desired behavior.
  8. **L2341–2345 (Time Sort Direction Inconsistency):** "Open Time" and "Close Time" sort descending (newest first, L2342), while "Symbol" and "Type" sort ascending (L2344). This is correct for UX but the conditional branching makes it non-obvious.
  9. **L2437 (Truncated Slice):** The `cpStyles` StyleSheet is cut off mid-definition — additional style properties (`symbol`, `sideBadge`, `sideText`, `volume`, `pnl`, `rightCol`, `priceRow`, `priceLeft`, `price`, `arrow`, `dateRight`, `noteRow`, `noteText`) are presumably defined after L2437 but not visible in this slice.

- **Recommended Changes & Improvements:**
  1. **L1820:** Fix the operator precedence bug by adding explicit parentheses: `{ color: (isBuy || isSell) ? sideColor : T.textMuted }` or whatever the actual intended logic is. Add a comment explaining the intended behavior.
  2. **L2118:** Remove the redundant ternary and use `T.glass2` directly, or replace with the correct light-theme background color.
  3. **L1902–1903:** Replace `includes('buy')` / `includes('sell')` with exact matching or use a predefined enum/map for side detection.
  4. **L1909–1910:** Replace the nested ternary with a lookup object: `const STATUS_COLORS = { filled: '#16A34A', expired: '#D97706', rejected: '#DC2626' }` and use `STATUS_COLORS[item.status] ?? T.textMuted`.
  5. **L1888:** Add an explicit comment or assertion documenting that the default to dark theme is intentional, or require `T` as a mandatory prop.
  6. **General:** Consider extracting `HistoryTradeLikeBody`, `shouldShowHistoryStatus`, `shouldShowHistoryNote`, and `HistoryNoteLine` into separate files if they are not already defined within this slice, to improve file navigability and testability. The current file appears to be 2813 lines long, which is quite large for a single component file.


---
<!-- chunk:m14-c012 in=8790 out=5506 verified=true -->

## `src/features/history/HistoryScreen.tsx` (Lines 2438–2813 of 2813)

- **Purpose:** This is the final segment of the `HistoryScreen.tsx` file. It defines a comprehensive set of `StyleSheet.create` objects for the trade history UI, covering both a base (Android) card-based layout and an iOS-specific "plain" layout variant. It includes a factory function `createHistoryStyles` that produces platform- and theme-aware styles, and a `withHistoryIosPlainSurfaces` helper that optionally strips card surfaces on iOS to produce a flat, line-item aesthetic matching `TradeIosLayout`.

- **Why We Use It:** The history screen is a core user-facing tab in RTX5's mobile trading terminal. This styling layer enables dual-platform rendering (Android card-based, iOS flat/inline), dark/light theme switching, and memoized style resolution via `WeakMap` caching and pre-built constant styles for the two most common theme combinations. The `HISTORY_IOS_PLAIN` flag gates iOS-specific overrides so the same component tree renders correctly on both platforms.

- **Line-by-Line & Comment Walkthrough:**

  - **L2438–L2453:** Base (Android) `StyleSheet.create` for history card internals. `symbolLine` (L2438) uses `flexDirection: 'row'` with `flexWrap` and `flexBasis: 140` for responsive wrapping. `symbol` (L2439) uses `xl` font size, semibold weight, uppercase transform. `sideBadge` (L2440) is a small rounded badge. `sideText` (L2441) is lowercase medium weight. `volume` (L2442) is medium weight. `pnl` (L2443) uses tabular-nums for aligned currency display. `priceRow` (L2444) has `justifyContent: 'space-between'` for price-left/date-right layout. `priceLeft` (L2445), `price` (L2446), `arrow` (L2447), `dateRight` (L2448) form the price pair row. `rightCol` (L2449) aligns to flex-end. `cornerId` (L2450) is absolutely positioned for ticket IDs. `noteRow` (L2451–L2452) wraps optional note text. The stylesheet closes at L2453.

  - **L2455–L2533:** Comment at L2455 says "iPhone row interior, matching a Trade position." `hRow` (L2456) is a separate stylesheet for iOS row rendering. `headerRow` (L2457–L2462) uses `space-between` with gap 8. `headerRowPlain` (L2463) is a variant for center alignment. `leftCol` (L2464) with `flex: 1, minWidth: 0` for flexible label column. `leftColPlain` (L2465) reduces gap. `symbolLine`/`symbolLinePlain` (L2466–L2467) mirror Android but without flexWrap. `ticketId` (L2468) uses `xs` size and tabular-nums. `symbol` (L2469) is xl/semibold uppercase. `symbolPlain` (L2470–L2475) uses `lg` font size, semibold weight, and custom `LETTER_SPACING.title`. `sideBadge` (L2476) and `sideBadgePlain` (L2477) — the plain variant makes the badge invisible (transparent, no border, zero padding). `sideText`/`sideTextPlain` (L2478–L2484) pair for normal vs. plain mode. `volume`/`volumePlain` (L2485–L2492) pair for volume display. `statusBadge` (L2493) has border for status display. `statusText` (L2494–L2500) is uppercase micro font with caps letter-spacing. `priceLeft`/`price`/`pricePlain`/`arrow` (L2501–L2510) form the price pair section. `rightCol` (L2511) is flex-end aligned. `pnl`/`pnlPlain` (L2512–L2521) display P&L with min/max width constraints and tabular-nums. `dateRight` (L2522) and `timeOnly`/`timeOnlyPlain` (L2523–L2530) handle date/time display. `noteRow`/`noteText` (L2531–L2532) handle note rendering. Stylesheet closes at L2533.

  - **L2535–L2566:** Comment at L2535: "iPhone look: small layout changes of the list header." `historyIosStyles` (L2536) overrides `metricsRow` (L2538–L2544) to be a column layout with `flexDirection: 'column'` and `gap: 5` instead of the Android row-based layout. `recordBand` (L2547–L2555) is a section band matching the Trade screen's "Positions" band with `minHeight: 34`, asymmetric padding (`paddingLeft: spacing.md + 12`), and `space-between` justification. `recordBandTitle` (L2556–L2559) is semibold lg. `recordBandMenu` (L2560–L2565) is a 36×30 touch target for the "..." menu button. Stylesheet closes at L2566.

  - **L2568–L2583:** Comment at L2568: "Android pills, plus the iPhone name-and-value lines." `mpS` (L2569) contains `metricPill` (L2570) — a flex-based pill with `flexBasis: 130`, `borderRadius: 10`, `minHeight: 52`. `metricTop` (L2571) is a row container for icon + label. `metricLabel` (L2572) is micro uppercase medium. `metricValue` (L2573) is base medium with tabular-nums. `iosMetricLine` (L2574–L2580) is a row with `space-between` and `columnGap: 12` for iOS's inline label-value pairs. `iosMetricLabel` (L2581) is regular lg. `iosMetricValue` (L2582) is right-aligned, tabular-nums. Stylesheet closes at L2583.

  - **L2585–L2730:** `createHistoryStyles(T: ThemeColors, isDark: boolean)` is the main factory. L2587 computes `screenBg` (dark: `#121212`, light: `T.bg`). L2588 sets `cardBg` to `T.glass2`. L2591 sets `accountSummaryCardBg` to `#1E1E1E` in dark mode. The returned `StyleSheet.create` (L2593–L2729) includes:
    - `list` (L2595): flex container with `overflow: 'hidden'` to clip content bleed.
    - `iosStickyList` (L2598): iOS-only sticky container with `minHeight: 0`.
    - `iosStickySummaryHost` (L2601–L2607): position-relative wrapper for sticky scroll behavior.
    - `iosStickyHeroOverlay` (L2613–L2620): absolutely-positioned overlay at `zIndex: 2` that pins the balance hero during scroll.
    - `listContent` (L2623): conditional — iOS gets `flexGrow: 1, paddingBottom: 116` (clears floating tab bar), Android gets `paddingBottom: 32`.
    - `headerRow` (L2624), `menuBtn` (L2625): header row with glass background button.
    - `accountSummaryHeading` (L2628): "Account Summary" title.
    - `summaryBlock` (L2631–L2640): balance card with platform-conditional shadows, `zIndex: 1`.
    - `summaryTop` (L2643): label-value row inside balance card.
    - `summaryLabel` (L2644): overline type style.
    - `summaryBalanceInline` (L2645–L2652): right-aligned inline balance with baseline alignment.
    - `summaryBalanceValue` (L2654): KPI-styled balance value.
    - `balanceQuickCurrency` (L2655): currency symbol.
    - `summaryBlockFused` (L2661–L2664): squares off bottom corners when details grid is expanded, using a subtle divider color.
    - `summaryDetailsCard` (L2674–L2685): uses negative `marginTop` and positive `paddingTop` equal to `SUMMARY_DETAILS_OVERSCROLL_BLEED` to prevent hairline seams during fast fling scrolling. No top border, no top corner radius, so it visually continues the balance card.
    - `summaryDetailsCardScrolling` (L2688): resets the overscroll bleed when balance scrolls with the list.
    - `summaryDetailsCardIosSticky` (L2693): `marginTop: -1, paddingTop: 1` tucks 1px behind the hero overlay to prevent Retina hairline seams.
    - `gridRow`/`gridCol`/`gridLabel`/`gridValue` (L2696–L2699): details grid layout with flexWrap, tabular-nums values.
    - `topBlock` (L2702–L2710): controls card with shadows and glass background.
    - `topControlsRow`/`iconButton`/`segment`/`segmentButton`/`segmentButtonWide`/`segmentButtonActive`/`segmentText` (L2713–L2719): segmented tab controls.
    - `metricsRow` (L2722): wrapping row for metric pills.
    - `sectionHeader`/`sectionTitle`/`sectionMeta`/`emptyText` (L2725–L2728): section headers and empty state.
    Stylesheet closes at L2729–L2730.

  - **L2732–L2741:** Comment at L2732: pre-built styles for dark and light themes. `DARK_HISTORY_STYLES` (L2733) and `LIGHT_HISTORY_STYLES` (L2734) are built once at module load. `makeStyles` (L2737–L2741) uses reference equality (`T === GDark`) to return pre-built styles for the two known themes, falling back to `createHistoryStyles` for custom theme objects.

  - **L2743–L2744:** Comment: "iPhone versions already made, one per style set." `historyIosPlainStyles` (L2744) is a `WeakMap` cache keyed by style object references, preventing redundant recomputation of iOS plain surfaces.

  - **L2746–L2812:** JSDoc at L2746–L2752 explains: `withHistoryIosPlainSurfaces` transforms styles for iOS "plain" mode — balance card and controls card become transparent, borderless, square-cornered; controls card loses top margin; iOS details grid is not drawn at all (handled by `HistoryIosDetails.tsx`). L2754: early return if `!HISTORY_IOS_PLAIN`. L2756–L2757: WeakMap cache lookup. L2759: `noSurface` constant with transparent bg, zero border/radius. L2760–L2808: spread-and-override pattern — each overridden style is flattened then overlaid:
    - `summaryBlock` (L2763): `marginTop: 4`, strips surface.
    - `summaryTop` (L2764–L2770): `minHeight: 22`, zero top padding, 5px bottom padding.
    - `summaryLabel` (L2774–L2782): regular weight, lg font, no text transform (normal sentence case, not overline).
    - `summaryBalanceInline` (L2783–L2787): `alignItems: 'center'` instead of baseline.
    - `summaryBalanceValue` (L2788–L2795): regular weight, lg font, tabular-nums.
    - `balanceQuickCurrency` (L2796–L2799): `display: 'none'` — currency symbol hidden on iOS.
    - `accountSummaryHeading` (L2801–L2803): `display: 'none'` — "Account Summary" title hidden on iOS.
    - `topBlock` (L2807): strips surface, zero padding, zero margin.
    - L2808: type assertion via `as unknown as ReturnType<typeof createHistoryStyles>`.
    - L2810–L2811: stores result in WeakMap, returns cached/plain object.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a styling/presentation layer with no network calls, WebSocket subscriptions, or API endpoint references.

- **Strengths:**
  1. **L2733–L2741:** Pre-caching `DARK_HISTORY_STYLES` and `LIGHT_HISTORY_STYLES` avoids repeated `StyleSheet.create` calls for the two most common themes — a meaningful performance optimization for React Native.
  2. **L2744:** Using `WeakMap` for iOS plain style caching (L2756–L2757, L2810) ensures no memory leaks — cached entries are garbage-collected when the source style object is no longer referenced.
  3. **L2674–L2685:** The negative-margin/padding trick (`SUMMARY_DETAILS_OVERSCROLL_BLEED`) is a well-documented technique to prevent hairline seams between the balance card and details grid during fast scrolling.
  4. **L2693:** The 1px iOS-specific tuck (`marginTop: -1`) addresses Retina display sub-pixel rendering artifacts — a practical, experience-level refinement.
  5. **L2623:** Platform-conditional `listContent` styles (`Platform?.OS === 'ios'`) with defensive optional chaining avoid crashes if `Platform` is undefined in test environments.
  6. **L2759–L2808:** The `as const` + spread-and-override pattern composes iOS variants cleanly from the base styles without duplicating entire style definitions.

- **Issues, Bugs & Risks:**
  1. **L2738–L2739:** Reference equality (`T === GDark`) for pre-built style lookup assumes `GDark` and `GLight` are singleton module-level constants. If theme objects are ever cloned or recreated (e.g., during hot-reload, or if a theme provider spreads them), the cache miss will silently fall through to `createHistoryStyles` on every render — a performance regression.
  2. **L2623:** `Platform?.OS` uses optional chaining, but React Native's `Platform.OS` is always a string. The `?.` is unnecessary in production and may indicate uncertainty about the `Platform` import source. This is a minor style inconsistency rather than a bug.
  3. **L2759:** `noSurface` is typed `as const` but is later spread into styles that are cast via `as unknown as ReturnType<typeof createHistoryStyles>` (L2808). This double cast is a code smell — it suggests the return type of `withHistoryIosPlainSurfaces` diverges from the declared return type, which could mask type errors if downstream code relies on specific style keys.
  4. **L2808:** The `as unknown as` cast bypasses all type safety. If `createHistoryStyles` adds new style keys, the iOS plain variant will silently lack them, and TypeScript won't catch the omission.
  5. **L2634–L2637 & L2680–L2683:** Shadow properties are heavily duplicated between `summaryBlock` and `summaryDetailsCard`. If shadow parameters need adjustment, both must be updated in sync — a maintenance risk. No shared base is extracted.
  6. **L2798:** `display: 'none'` on `balanceQuickCurrency` is a React Native 0.74+ feature. If the app targets older RN versions, this property will be silently ignored, causing the currency symbol to remain visible on iOS — a visual bug.

- **Recommended Changes & Improvements:**
  1. Extract the duplicated shadow properties (L2634–L2637, L2680–L2683, L2706–L2709) into a helper function (e.g., `cardShadow(isDark)`) to ensure consistency and reduce maintenance burden.
  2. Replace the `as unknown as ReturnType<typeof createHistoryStyles>` cast at L2808 with a proper intersection type or a dedicated `IosPlainStyles` type that explicitly declares which keys are overridden, so TypeScript can catch missing style keys.
  3. Add a comment or runtime check documenting the minimum React Native version requirement for `display: 'none'` (L2798), or replace with conditional rendering (`null`) if broader compatibility is needed.
  4. Consider using a `Set` or `WeakSet` to track which style objects have already been transformed, as an alternative to `WeakMap.get`/`WeakMap.set` for a boolean flag, which is slightly more semantically clear.

---

## `src/features/history/index.ts` (Lines 1–24 of 24)

- **Purpose:** This is a lazy barrel export for the History tab screen. It defers the synchronous `require('./HistoryScreen')` call until the `HistoryScreen` component is actually rendered, preventing the full History module graph (including all its StyleSheet definitions, utility imports, and third-party dependencies) from being evaluated during Expo Router's cold startup phase before the initial tab paints.

- **Why We Use It:** In RTX5's mobile trading terminal, startup performance is critical — users expect the first tab (Quotes) to render immediately without waiting for unused feature modules to initialize. Expo Router's file-based routing would normally eagerly import all screen modules. This barrel pattern wraps the real `HistoryScreen` in a lazy-loading wrapper, deferring the `require` call to first render. This is a standard React Native / Expo performance optimization for large apps with many feature tabs.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L8:** Block comment explaining the file's purpose: "Lazy barrel export for the History tab screen so Expo Router cold startup does not synchronously evaluate the full History module graph before the initial Quotes tab paints and lifts the boot logo." This documents the performance rationale clearly.

  - **L10:** `import { createElement, type ComponentType } from 'react';` — Imports `createElement` (used for programmatic element creation in the lazy wrapper) and the `ComponentType` type annotation. `createElement` is used instead of JSX because this is a `.ts` file (not `.tsx`), so JSX syntax is not available.

  - **L12:** `let cachedHistoryScreen: ComponentType | null = null;` — Module-scoped mutable variable to store the lazily-loaded component after its first resolution. Initialized to `null` to indicate "not yet loaded."

  - **L14–L19:** `function loadHistoryScreen(): ComponentType` — The lazy loading function. L15: checks if `cachedHistoryScreen` is `null` (not yet loaded). L16: calls `require('./HistoryScreen')` synchronously, then destructures the `.HistoryScreen` named export via a type assertion `as typeof import('./HistoryScreen')`. This uses CommonJS `require` rather than dynamic `import()` because React Native's bundler (Metro) handles `require` synchronously, which is necessary for the `createElement` pattern. L18: returns the cached component. The side effect is that `./HistoryScreen` and its entire dependency graph are evaluated exactly once, on first call.

  - **L21–L23:** `export const HistoryScreen: ComponentType = function LazyHistoryScreen() { return createElement(loadHistoryScreen()); };` — The exported component is a named function expression `LazyHistoryScreen` (useful for React DevTools display names). It calls `loadHistoryScreen()` which returns the real component class/function, then wraps it with `createElement`. Note: this pattern does NOT memoize the `createElement` result — every render of `LazyHistoryScreen` will call `loadHistoryScreen()` and `createElement()`. However, since `loadHistoryScreen()` returns the cached value after first invocation, subsequent calls are cheap (just a variable lookup + `createElement` with a component reference).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file contains no network calls, API references, or protocol definitions. It is purely a module-loading optimization layer.

- **Strengths:**
  1. **L1–L8:** Excellent documentation comment explaining the exact performance scenario (cold startup, Quotes tab painting first) — future developers will understand why this indirection exists.
  2. **L12:** Using `null` (not `undefined`) as the sentinel for "not loaded" is explicit and unambiguous.
  3. **L16:** Using `require()` with a type assertion (`as typeof import('./HistoryScreen')`) provides TypeScript type safety despite using CommonJS require. The `typeof import(...)` pattern gives the correct type without duplicating type declarations.
  4. **L21:** The function expression `function LazyHistoryScreen()` gives a meaningful name in React DevTools, aiding debugging.

- **Issues, Bugs & Risks:**
  1. **L22:** `createElement(loadHistoryScreen())` creates a new element on every render of `LazyHistoryScreen`. While `loadHistoryScreen()` returns the cached component after first call, if the underlying `HistoryScreen` changes (e.g., HMR reloads the module), the `cachedHistoryScreen` variable is never invalidated — the stale component will be used. This is a hot-reload correctness issue specific to development mode.
  2. **L16:** The `require('./HistoryScreen')` uses a relative path without an explicit file extension. This works with Metro bundler but could fail in non-Metro environments (e.g., Node.js test runners) unless module resolution is configured. This is a minor portability concern.
  3. **No Suspense or loading state:** The pattern assumes `loadHistoryScreen()` never throws and always returns synchronously after the first call. If `./HistoryScreen` has a top-level throw (e.g., a missing dependency), the error will surface as an unhandled exception during `LazyHistoryScreen`'s first render, potentially crashing the app rather than showing a graceful error boundary.

- **Recommended Changes & Improvements:**
  1. Consider wrapping `loadHistoryScreen()` in a try-catch with a fallback or error component to handle import failures gracefully, especially in development where circular dependencies or missing modules are more common.
  2. In development mode, add a mechanism to reset `cachedHistoryScreen = null` on HMR (e.g., using `__DEV__` guard with `module.hot` or Metro's HMR API) to ensure hot-reloading works correctly with this lazy pattern.
  3. Consider using `React.lazy()` + `Suspense` if the target React Native version supports it (RN 0.72+), which would provide built-in loading states and error boundaries, though `require()` may still be needed for Metro compatibility.


---
<!-- chunk:m14-c013 in=9668 out=2966 verified=true -->

## `src/features/specification/SymbolSpecificationModal.tsx` (Lines 1–650 of 1965)

- **Purpose:** This file implements the institutional "Symbol Specification" (Contract Properties) UI for the RTX5 mobile trading terminal. It provides both an embeddable view (`SymbolSpecificationSurface`) used by dedicated Properties/Chart screens and a full-screen modal wrapper (`SymbolSpecificationModal`). It renders a 2×2 executive KPI grid, quick-jump section navigation pills, inset-grouped institutional cards for contract/pricing, execution/orders, volume/lot limits, overnight swaps/rollover, commissions, margin/collateral, and 7-day trading sessions. The design follows a monochrome institutional surface grammar shared across Quote Details and Market Statistics screens.

- **Why We Use It:** This component is the canonical reference for displaying broker-supplied instrument contract properties in a structured, scannable format. Institutional traders need at-a-glance KPIs (contract size, volume range, spread/precision, swaps/execution) plus deep-dive sections. The architecture separates data model construction (`symbolSpecificationModel`, `symbolSpecificationPresentation`) from rendering, enabling multiple host screens to embed the same specification without duplication. The `React.memo` wrappers on every sub-component prevent unnecessary re-renders during scroll and theme transitions.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–25:** Header comment block. Describes the file's purpose (renders institutional Symbol Specification UI in both embeddable and modal form). Documents the design architecture: shares monochrome institutional surface grammar (#121212/#1E1E1E dark, #F2F4F8/#FFFFFF light, 16px card radius, 1px hairline border, tabular numerals). Enumerates the 7 card sections: KPI Grid, Quick-Jump Pills, Contract & Pricing, Execution & Orders, Volume & Lot Limits, Overnight Swaps & Rollover, Commissions, Margin & Collateral, Trading Sessions.

  - **L27–64:** Import statements. React hooks (`useCallback`, `useMemo`, `useRef`, `useState`). React Native components (`Linking`, `Modal`, `Platform`, `ScrollView`, `StyleSheet`, `Text`, `View`). Third-party: `react-native-safe-area-context` for safe area insets, `@expo/vector-icons/Ionicons` for icons. Internal: `useTranslation` for i18n, `FastPressable` as performance-optimized pressable, `MODAL_SUPPORTED_ORIENTATIONS` for overlay configuration, `useIsDarkTheme` and `useTheme` for theming, typography constants (`FONT_SIZE`, `FONT_WEIGHT`, etc.), domain models (`buildSymbolSpecificationSnapshot`, `DisplayRow`), and presentation types (`ExecutiveKpiItem`, `FormattedMarginRateItem`, `FormattedSessionDay`, `SemanticTone`, `SpecificationSectionId`, `SwapDayCell`).

  - **L66–86:** `SymbolSpecificationSurfaceProps` interface. Defines the embeddable surface's contract: `symbol` (string, required), `instrument`/`fallbackInstrument` (unknown, optional for live vs catalog data), `requestStatus` (idle/loading/ready/unavailable/error state machine), `scrollable` (bool), `showIdentityBanner` (hides masthead when host renders one), `showQuickNav` (section pills), `onJumpToOffset` (callback for non-scrollable hosts), `activeSectionId` (externally controlled), `onSectionOffsetsChange` (reports section Y offsets for scroll sync), and `onRetry` (degraded state retry action).

  - **L88–92:** `SymbolSpecificationModalProps` interface. Extends `SymbolSpecificationSurfaceProps` with `isOpen` (boolean) and `onClose` (callback) for modal presentation.

  - **L94–95:** Type aliases: `SpecStyles` captures the return type of `makeStyles` (defined later in the file beyond line 650), `TranslateFn` is a function signature for translation.

  - **L97–131:** `resolveTonePalette` function. Maps `SemanticTone` values (`positive`, `negative`, `warning`, `muted`, default) to concrete text/bg/border colors, with separate dark/light variants. Uses emerald (#22C55E/#16A34A), crimson (#EF4444/#DC2626), amber (#F59E0B/#D97706), and muted slate tones. Falls through to neutral `T.text` for unknown tones. The `isDark` flag controls opacity levels for background/border translucency.

  - **L133–153:** `SectionOverline` component (React.memo). Renders an uppercase section header row with optional meta text. Uses `styles.sectionHeaderRow`, `styles.sectionHeaderTitle`, and `styles.sectionHeaderMeta`. Memoized to avoid re-renders during scroll.

  - **L155–243:** `ExecutiveKpiGrid` component (React.memo). Renders a 2×2 KPI card. L169–170: Slices `kpis` into `topRow` (0–1) and `bottomRow` (2–3). L172–231: `renderCell` helper handles dual-swap layout (L/S with `·` separator) vs single-value layout. L173–185: Resolves primary and secondary tone colors using `resolveTonePalette`, with muted fallback for `'—'` placeholder values. L188–231: Renders each cell with label, value (with `adjustsFontSizeToFit` and `minimumFontScale`), and optional sublabel. L233–242: Composes the two-row grid inside a card with `accessibilityLabel="Contract summary"`.

  - **L245–300:** `SpecificationLoadingSkeleton` component (React.memo). Renders a shimmer placeholder during loading. L253: `accessibilityRole="progressbar"` with translated label. L254–280: Skeleton bars mimicking the 2×2 KPI grid with varying widths (42%–78%) and heights (10px, 18px). L282–296: Contract rows skeleton with 6 rows, alternating width patterns, and dividers. L298: Trailing loading hint text.

  - **L302–347:** `SpecKeyValueList` component (React.memo). Renders key-value specification rows. L312–314: Filters out rows with null/empty values using a type guard. L319–344: Maps valid rows to `kvRow` views with dividers between non-last rows. Applies `textMuted` for missing values (`'—'`/`'-'`), `textPositive`/`textNegative` for semantic tone styling. Uses `numberOfLines={2}` for value wrapping.

  - **L349–394:** `SwapScheduleStrip` component (React.memo). Renders weekly swap rollover multipliers as equal columns. L361: Early return null if all days are missing. L366: Detects zero-multiplier days via `parseFloat`. L369: Inserts hairline dividers between cells. L372–373: Applies `swapDayLabelTriple` for triple-swap days. L378–381: Mutes zero/missing values, applies `swapDayValTriple` accent for triple days. L387: Renders accent underline mark for triple-swap days.

  - **L396–514:** `MarginRatesBlock` component (React.memo). Renders margin rate rows grouped by order type/notional tier. L412: Early return if no rates. L416–418: Optional top divider. L419–435: Sub-header with title, meta, and asOf timestamp. L437–511: Maps rates to rows with initial/maintenance columns. L439–446: Resolves primary and sub values from `initialPerLot`/`initialRate` and `maintenancePerLot`/`maintenanceRate` with fallback chains. L450–451: Uses `rate.key` for React key, dividers between non-last rows. L453–463: Rate label with optional range badge. L466–508: Two-column layout (Initial | Maintenance) with dividers, `adjustsFontSizeToFit`, and `minimumFontScale={0.82}` for responsive zero-truncation.

  - **L516–610:** `SessionsCard` component (React.memo). Renders 7-day trading sessions. L528: Card with `accessibilityLabel="Sessions"`. L529–539: Header row with Day/Quotes/Trade columns. L541–608: Maps days to rows with today highlighting (`sessionRowToday`, `sessionTodayAccent`), "Today" tag (L562–566), and conditional "Closed" tags for unavailable quotes/trade (L570–584, L589–604). Uses `numberOfLines={3}` for multi-line time ranges.

  - **L612–650:** `SymbolSpecificationSurface` main component (React.FC with React.memo). L613–625: Destructures props with defaults (`requestStatus='ready'`, `scrollable=true`, `showIdentityBanner=true`, `showQuickNav=true`). L626–629: Theme hooks (`useTranslation`, `useTheme`, `useIsDarkTheme`), memoized `makeStyles`. L631–635: Refs for scroll container and section offsets, internal state for active section ID with controlled/uncontrolled pattern. L638–641: `useMemo` builds `snapshot` from `instrument` and `fallbackInstrument`. L644–647: `useMemo` builds `model` from `symbol` and `snapshot`. L649–650: Computes `isRequestPending` and `isDegraded` boolean flags from `requestStatus` state machine.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation component that consumes data via props (`instrument`, `fallbackInstrument`) provided by parent components. The actual API calls are handled elsewhere.

- **Strengths:**
  - **L155–243:** Excellent use of `React.memo` on all sub-components prevents scroll jank.
  - **L97–131:** Tone palette resolution with dark/light variants ensures consistent semantic coloring.
  - **L169–170, L236–239:** Clean 2×2 grid layout with proper `slice` boundaries.
  - **L196–212:** Dual-swap KPI rendering handles L/S display with proper typography nesting.
  - **L312–314:** Type guard filtering prevents rendering empty/null values.
  - **L361:** Early return for all-missing swap days avoids unnecessary DOM.
  - **L439–446:** Fallback chains (`initialPerLot ?? initialRate ?? '—'`) handle varied broker data formats.
  - **L638–647:** Proper memoization of derived data (`snapshot`, `model`) prevents recomputation.
  - **L633–635:** Controlled/uncontrolled active section pattern enables flexible host integration.

- **Issues, Bugs & Risks:**
  - **L170:** `kpis.slice(2, 4)` assumes exactly 4 KPIs; if `kpis.length < 4`, `bottomRow` will have fewer items but the grid layout (L238) still renders the row container, potentially creating empty space. Should guard: `if (bottomRow.length === 0) return null`.
  - **L366:** `Number.parseFloat(day.displayValue)` may produce `NaN` if `displayValue` is non-numeric (e.g., `"N/A"`); should add `Number.isFinite()` check.
  - **L441:** Template literal `${t('Rate')} ${rate.initialRate}` assumes `t()` returns a string; if `t` returns undefined or a non-string, this will produce `"undefined ..."`.
  - **L649:** `isRequestPending` and `isDegraded` are computed but not used in the visible slice (lines 1–650); their usage is in the truncated portion (651+). No bug, but the logic is incomplete in this audit scope.

- **Recommended Changes & Improvements:**
  - Add defensive check at L170: `const bottomRow = kpis.length >= 4 ? kpis.slice(2, 4) : [];` and conditionally render the bottom row.
  - Enhance L366: `const parsed = Number.parseFloat(day.displayValue); const isZeroDay = !day.isMissing && Number.isFinite(parsed) && parsed === 0;`
  - Consider extracting `resolveTonePalette` into a shared utility module for reuse across other components (Quote Details, Market Statistics).
  - Add `@throws` or validation comments to `buildSymbolSpecificationSnapshot` and `buildSpecificationPresentation` calls at L639, L645 to document expected input shapes.


---
<!-- chunk:m14-c014 in=9675 out=4270 verified=true -->

## `src/features/specification/SymbolSpecificationModal.tsx` (Lines 651–1300 of 1965)

- **Purpose:** This file slice contains the render body of `SymbolSpecificationSurface` (a memoized React component displaying instrument/contract specification data), the `SymbolSpecificationModal` wrapper (a full-screen slide-up dialog), and the beginning of the `createSpecStyles` function that defines the visual design system for the specification UI. It covers section-offset registration for quick-jump navigation, swap color resolution, conditional rendering of 9 specification sections (Contract & Pricing, Execution & Orders, Volume & Lot Limits, Overnight Swaps, Commissions, Margin & Collateral, Trading Sessions), and a style caching mechanism using WeakMaps.

- **Why We Use It:** This component is the central specification detail view in the RTX5 mobile trading app. It is consumed as a standalone modal (`SymbolSpecificationModal`) accessible from trade history, market watch, and chart specification screens. The section-offset registration pattern enables quick-jump pill navigation (similar to a table-of-contents) within a scrollable specification sheet. The `makeStyles`/`createSpecStyles` pattern with WeakMap caching avoids re-creating `StyleSheet.create()` on every render while supporting theme changes (light/dark). The component uses a `scrollable` prop bifurcation pattern so the same surface can be embedded inside a host ScrollView (Properties/Chart Specification) or wrapped in its own ScrollView (standalone modal).

- **Line-by-Line & Comment Walkthrough:**

  - **L651:** Computes `canJumpToSections` — a boolean that gates whether the quick-jump pill bar is rendered. It requires both `showQuickNav` to be true AND either the component is scrollable OR an `onJumpToOffset` callback is provided. This ensures the jump bar only appears when there's a valid scroll/offset mechanism.

  - **L653–659:** `registerSectionOffset` is a `useCallback` returning a curried function. The inner function receives a layout event (from React Native's `onLayout`), stores the `y` position for the given `SpecificationSectionId` into `sectionOffsetsRef.current[id]`, then calls `onSectionOffsetsChange` with a shallow copy of the offsets map. This is used to populate the quick-jump section positions for scroll-to targeting. The dependency array `[onSectionOffsetsChange]` ensures the callback is stable.

  - **L661–675:** `handleJumpToSection` is a `useCallback` that implements section jumping. It first sets `internalActiveSectionId` to highlight the active pill. Then it looks up `offsetY` from `sectionOffsetsRef`. If `offsetY` is undefined (section hasn't been laid out yet), it returns early — a safety guard. If `onJumpToOffset` is provided (delegating scroll to host), it delegates; otherwise if `scrollable` is true, it scrolls `internalScrollRef` to `Math.max(0, offsetY - 8)` with animation. The `-8` provides a small visual offset above the section. Dependencies are `[onJumpToOffset, scrollable]`.

  - **L677–688:** Resolves `longSwapColor` and `shortSwapColor` for the swap rate display. If `swapLongTone` is not `'default'`, it uses `resolveTonePalette()` to get a theme-aware text color. Otherwise, if the swap value is `'—'` (em-dash placeholder), it uses `T.textMuted` to visually de-emphasize; otherwise standard `T.text`. Same logic is mirrored for `shortSwapColor` at L683–688. This conditional tone resolution enables brokers to communicate swap status through semantic color coding.

  - **L690–704:** Comment block explains the overnight swap row logic: swap mode "Disabled" means no charges. Lines 693–694: extracts `swapModeText` from `snapshot.swapMode` (trimmed, defaulting to empty string), then checks if it equals `'disabled'` (case-insensitive) to set `isSwapChargeDisabled`. Lines 695–699: determines `swapValueUnit` — if `swapModeText` matches `"in points"` pattern it uses `t('pts')`, if it matches a 3-letter uppercase currency code it uses that directly, otherwise `null`. Line 700: `hasSwapRates` checks if either long or short swap has a non-placeholder value. Lines 701–704: `showSwapTypeRow` and `showSwapRollover` are conditionally computed to control visibility of swap sub-sections. `showSwapRollover` requires swaps are not disabled AND either triple swap day is set or at least one day in the schedule is not missing.

  - **L706–707:** Starts the `body` JSX constant — a `<View>` with `styles.surfaceRoot` and `testID="symbol-specification-surface"` for testing.

  - **L708–733:** Optional identity banner section. Comment at L708 explains it's shown in standalone modal & Chart Specification but hidden on Properties (which owns the masthead). The `<Pressable>` is conditionally rendered when `showIdentityBanner` is true. It's disabled when `model.pageUrl` is falsy. On press, it opens the URL via `Linking.openURL` (using `void` to suppress promise). Inside, displays symbol name (`numberOfLines={1}`), optional description, and an `open-outline` icon when `model.pageUrl` exists. The icon color uses `isDark ? '#60A5FA'` for dark mode or `T.trading.buy.primary` for light mode.

  - **L735–754:** Degraded/fallback notice rendered when `isDegraded` is true. Shows an `information-circle-outline` icon, a text message about unavailable live broker rules, and optionally a "Retry" `<Pressable>` button (rendered only when `onRetry` callback is provided). Uses `hitSlop={8}` for touch target expansion, `accessibilityRole="button"`, and `accessibilityLabel` for screen readers.

  - **L756–758:** Conditional rendering: when `isRequestPending` is true, shows `<SpecificationLoadingSkeleton>` component instead of the full content. This handles loading states gracefully.

  - **L760–767:** Section 1: "Executive 2x2 At-a-Glance KPI Grid" — renders `<ExecutiveKpiGrid>` with model KPIs, theme, dark mode flag, styles, and translation function.

  - **L769–803:** Section 2: "Quick-Jump Section Anchor Pills" — conditionally rendered when `canJumpToSections` is true AND `model.navItems.length > 1`. Uses a horizontal `<ScrollView>` with `keyboardShouldPersistTaps="always"`, `canCancelContentTouches` set to `true` only on iOS (platform-specific touch handling), and hides the scroll indicator. Each nav item is rendered as a `<Pressable>` pill with active/pressed states and proper accessibility attributes (`accessibilityRole="button"`, `accessibilityState={{ selected: isActive }}`). Labels are translated via `t()`.

  - **L805–828:** Section 3: "Contract & Pricing" — wraps in a `<View>` with `onLayout={registerSectionOffset('contract')}` for section offset tracking. Contains a `<SectionOverline>` showing the title and a meta string (base/profit currency pair), followed by a card with `<SpecKeyValueList>` for contract rows. Optionally shows "Instrument Reference" sub-section with classification rows.

  - **L830–845:** Section 4: "Execution & Orders" — uses `registerSectionOffset('execution')`. Shows execution rows in a card, plus optionally "Contract Lifecycle" sub-section with instrument extra rows.

  - **L847–913:** Section 5: "Volume & Lot Limits" — uses `registerSectionOffset('volume')`. Renders a horizontal strip (`volumeStrip`) with three cells: Min Lot, Step, Max Lot — each with muted styling when value is `'—'`. Uses `adjustsFontSizeToFit` with `minimumFontScale={0.8}` for responsive text sizing. Optionally shows a "Volume limit" row below.

  - **L915–1006:** Section 6: "Overnight Swaps & Rollover" — uses `registerSectionOffset('swaps')` with `accessibilityLabel="Swap rates"`. Conditionally renders swap long/short rows with custom colors (`longSwapColor`/`shortSwapColor`) and optional unit suffixes. When swaps are disabled or unavailable, shows a combined "Long / Short" row with "Not charged" or "Not provided" text. Shows "Swap type" row conditionally. Shows "Triple swap" day and rollover schedule strip when `showSwapRollover` is true.

  - **L1008–1062:** Section 7: "Commissions" — conditionally rendered when `model.commissions.hasContent` is true. Uses `registerSectionOffset('commissions')` with `accessibilityLabel="Commission"`. Maps over `model.commissions.schedules`, each schedule has a title, optional description, and nested tiers. Tiers use a fallback chain: `tier.range ?? tier.label ?? t('Commission')`. Also conditionally renders a flat commission row.

  - **L1064–1127:** Section 8: "Margin & Collateral" — conditionally rendered when `model.margin.hasContent`. Uses `registerSectionOffset('margin')`. Shows summary rows via `<SpecKeyValueList>`, then a `<MarginRatesBlock>` component, then optionally margin spreads with leg names, bidirectional arrow (`↔`), and margin values (defaulting to `'—'` when null).

  - **L1129–1142:** Section 9: "Trading Sessions" — uses `registerSectionOffset('sessions')`. Shows a `<SessionsCard>` with 7-day schedule highlighting Today, with timezone metadata.

  - **L1144–1146:** Closes the conditional fragment and the root `<View>`.

  - **L1148–1165:** Bifurcation pattern: if `scrollable` is false, returns `body` directly (for embedding in host ScrollView). Otherwise wraps in a `<ScrollView>` with `ref={internalScrollRef}`, `keyboardShouldPersistTaps="always"`, platform-specific `canCancelContentTouches`, and hidden vertical scroll indicator.

  - **L1167–1239:** `SymbolSpecificationModal` component definition. Props include `isOpen`, `symbol`, `instrument`, `fallbackInstrument`, `requestStatus`, `onClose`. Uses `useTranslation()`, `useTheme()`, `useIsDarkTheme()`, and memoized styles via `useMemo`. Returns `null` when `!isOpen`. The `<Modal>` uses `animationType='none'` on iOS and `'slide'` elsewhere, `transparent` with `presentationStyle="overFullScreen"`, and `supportedOrientations` from a constant. Contains a header with title, help button (opens MetaTrader5 help URL), close button, body (embedding `SymbolSpecificationSurface` with `scrollable`), and footer close button.

  - **L1241–1251:** Style caching mechanism: two `WeakMap` instances (`cachedSpecDarkStyles`, `cachedSpecLightStyles`) cache `StyleSheet.create()` results keyed by `ThemeColors` reference. The `makeStyles` function checks the appropriate cache first, creates styles on miss, and stores them. WeakMap allows garbage collection when theme objects are no longer referenced.

  - **L1253–1300:** `createSpecStyles` function begins. Defines color constants for dark/light themes: `panelBg` (#1E1E1E / #FFFFFF), `recessedBg` (rgba / #F8FAFC), `cardBorder` (rgba / #E3E8F0), `hairline` (rgba / #EEF2F7), `labelColor` (rgba / #64748B), `accentBlue` (#5B9BFF / #2563EB), `tripleBg` (rgba values). Returns `StyleSheet.create()` with root/scroll surface styles (`surfaceRoot`, `scrollSurface`, `scrollSurfaceContent`), card shell styling (`card` with borderRadius 16, overflow hidden), and identity banner styles (`identityBanner`, `identityBannerCopy`, `identityBannerSymbol`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **L1201–1203:** Help URL: `https://www.metatrader5.com/en/terminal/help/trading/market_watch#specification` — opened via `Linking.openURL`, not a REST call. This is a static external documentation link.
  - No direct REST/WebSocket/TCP endpoint calls in this slice. Data is consumed from `model` and `snapshot` props passed into the component.

- **Strengths:**
  - **L653–659:** Excellent section offset registration pattern using refs and `onLayout` — enables efficient programmatic scrolling without recalculating positions on every render.
  - **L665:** Safety guard for undefined offset prevents crash when section hasn't been laid out yet.
  - **L690–692:** Inline comment clearly documents the swap mode interpretation logic, which is critical domain knowledge for broker data consumption.
  - **L694:** Case-insensitive check for `'disabled'` handles broker data inconsistencies gracefully.
  - **L774:** Platform-specific `canCancelContentTouches` (iOS only) demonstrates attention to cross-platform touch behavior differences.
  - **L791–792:** Proper accessibility attributes (`accessibilityRole`, `accessibilityState`) on jump pills.
  - **L860–861, L877–878, L894–895:** `adjustsFontSizeToFit` with `minimumFontScale={0.8}` prevents text overflow on small screens for volume values.
  - **L1031:** Nullish coalescing fallback chain (`tier.range ?? tier.label ?? t('Commission')`) provides graceful degradation for missing commission data.
  - **L1148–1151:** Clean bifurcation pattern for embedding flexibility — the same surface works standalone or embedded.
  - **L1241–1251:** WeakMap-based style caching is an efficient pattern that avoids repeated `StyleSheet.create()` calls while preventing memory leaks through weak references.

- **Issues, Bugs & Risks:**
  - **L671:** `Math.max(0, offsetY - 8)` — the magic number `8` is hardcoded and not documented. If section spacing changes, this could become misaligned. Consider extracting to a named constant.
  - **L656:** `onSectionOffsetsChange?.({ ...sectionOffsetsRef.current })` creates a new object spread on every section layout event. In a component with many sections, this could cause excessive re-renders of the parent component that consumes the offset map.
  - **L695–699:** The regex `/^(?:in )?points$/i` for `swapValueUnit` is brittle — it only handles "points" and "in points" but wouldn't match other common unit descriptions. The `/^[A-Z]{3}$/` for currency codes assumes strictly uppercase 3-letter ISO codes; lowercase currency codes from some brokers would fail.
  - **L700:** `hasSwapRates` only checks `!== '—'` but doesn't account for empty string `''` or other falsy representations that brokers might send.
  - **L712:** `model.pageUrl!` uses a non-null assertion after checking `model.pageUrl` — while the guard is present at L711 via `disabled`, the `!` assertion is still used inside the `onPress` handler. If `model.pageUrl` changes between render and press (unlikely in React but possible with async data), this could theoretically be undefined. The pattern is safe in practice due to React's render cycle.
  - **L729:** Hardcoded color `'#60A5FA'` for the identity banner icon in dark mode — this bypasses the theme system and could become inconsistent if the theme palette changes.
  - **L1013–1048:** The commissions section uses `key={`${schedule.title}-${sIdx}`}` — if schedule titles are not unique across schedules, this could cause React key collisions. Using index in key is generally discouraged but acceptable here since the list is static.
  - **L1081:** `hasTopDivider` computation at L1089 checks `model.margin.summaryRows.length > 0 || model.margin.rates.length > 0` — this could show a divider above the spreads section even when there's content above, which is correct, but the logic is slightly fragile if the order of sections changes.
  - **L1186:** `animationType` conditional (`'none'` for iOS, `'slide'` for Android) is a common pattern but can cause visual inconsistency between platforms. Consider whether this is intentional design or a workaround.
  - **L1192–1193:** Wrapping `<SafeAreaProvider>` inside a `<Modal>` that already uses `presentationStyle="overFullScreen"` — on Android, this nested SafeAreaProvider inside Modal may cause layout issues or conflicts with the Modal's own safe area handling.
  - **L1241–1242:** The WeakMap caching for styles is module-level and never invalidated. If `createSpecStyles` logic changes but the module isn't reloaded (e.g., hot reload), stale styles could persist. This is a development-time risk, not production.

- **Recommended Changes & Improvements:**
  - **L671:** Extract the `-8` offset to a named constant like `SECTION_SCROLL_OFFSET_PX = 8` at the top of the file for maintainability.
  - **L656:** Consider batching or debouncing `onSectionOffsetsChange` calls to reduce parent re-renders, especially on devices with many sections.
  - **L695–699:** Extend the regex to handle additional unit formats (e.g., "lots", currency codes in lowercase by normalizing to uppercase first).
  - **L729:** Replace hardcoded `'#60A5FA'` with a theme-derived color (e.g., `T.trading.buy.primary` or a dedicated semantic token) for consistency.
  - **L1192–1193:** Evaluate whether the nested `<SafeAreaProvider>` is necessary inside the Modal. On Android, `SafeAreaView` inside a Modal with `transparent` + `overFullScreen` may conflict with system-level insets. Consider using `SafeAreaView` from `react-native-safe-area-context` consistently or removing the nested provider.
  - **L1013:** Ensure schedule titles are unique or use a more robust key strategy (e.g., combining multiple fields or using a UUID if available).
  - **General:** Add `shouldComponentUpdate` / `React.memo` comparison logic or ensure the `model` prop is properly memoized upstream to prevent unnecessary re-renders of this large component tree with 9+ sections.


---
<!-- chunk:m14-c015 in=9164 out=6830 verified=true -->

## `src/features/specification/SymbolSpecificationModal.tsx` (Lines 1301–1950 of 1965)

- **Purpose:** This slice is a segment of the `StyleSheet.create()` call inside `SymbolSpecificationModal.tsx`, a React Native component that renders a detailed instrument/contract specification modal. It covers styles from the identity banner description through KPI cards, quick-jump pills, section headers, key-value rows, volume strips, swap/rollover rows, margin rate grids, 7-day trading session schedules, semantic text utilities, loading skeletons, and the standalone modal shell (backdrop, dialog container, header, body, footer).

- **Why We Use It:** Centralized `StyleSheet.create()` ensures consistent typography, spacing, and theme-aware (light/dark via `isDark`) rendering across every section of the specification modal. By co-locating all styles in one StyleSheet, React Native's style resolution is optimized (flattened styles are faster), and consumers (the modal's JSX) get named style references instead of inline objects, improving readability and maintainability.

- **Line-by-Line & Comment Walkthrough:**

  - **L1301–1305:** Sets `fontWeight` to bold, tight `letterSpacing` of −0.3 for identity banner name text. `flexShrink: 1` allows truncation on narrow screens. `...TEXT_METRICS` spreads shared text-rendering optimization properties.
  - **L1306–1313:** `identityBannerDesc` style for the description text below the identity banner. Uses `T.textSub` for secondary color, `sm` font size/line height, regular weight, 2px top margin, and `TEXT_METRICS`.
  - **L1315:** Comment `// --- Degraded / Unavailable Notice ---` marks the start of the degraded/unavailable state UI section.
  - **L1316–1327:** `degradedNotice` container style: horizontal flex row with centered alignment, 8px gap, 12px horizontal/10px vertical padding, 10px bottom margin, 12px border radius, `recessedBg` background, and 1px `cardBorder` border. Creates a visually recessed callout for service degradation notices.
  - **L1328–1335:** `degradedNoticeText`: fills available width (`flex: 1`), uses secondary text color (`T.textSub`), `sm` font size/line height, regular weight, and `TEXT_METRICS`.
  - **L1336–1341:** `retryPill`: pill-shaped button for retry action. 10px horizontal padding, 5px vertical padding, 999px border radius. Background adapts to dark/light theme via ternary on `isDark` — `rgba(255,255,255,0.10)` for dark, `rgba(15,23,42,0.08)` for light.
  - **L1342–1348:** `retryPillText`: primary text color (`T.text`), `xs` font size, semibold weight, `TEXT_METRICS` spread.
  - **L1350:** Comment `// --- Executive 2x2 KPI Summary Card ---` marks the KPI grid section.
  - **L1351–1354:** `kpiRow`: horizontal flex row with stretched alignment for laying out KPI cells side-by-side.
  - **L1355–1358:** `kpiRowBottom`: adds a hairline-width top border using the `hairline` color for visual separation between KPI rows.
  - **L1359–1364:** `kpiCell`: each cell takes equal space (`flex: 1`), `minWidth: 0` prevents overflow, with 12px horizontal and 8px vertical padding.
  - **L1365–1368:** `kpiCellRight`: adds a hairline left border to visually separate the right cell from the left cell.
  - **L1369–1377:** `kpiLabel`: muted text color, `xs` font size, semibold weight, 0.45 letter spacing, uppercase transform, `TEXT_METRICS`. These labels are styled as uppercase section indicators.
  - **L1378–1387:** `kpiValue`: primary text color, `xl` font size, semibold weight, tabular number font variant (`TABULAR_NUMS`) for aligned numeric display, −0.2 letter spacing, 2px top margin, `TEXT_METRICS`.
  - **L1388–1396:** `kpiSublabel`: muted color, `sm` font size, regular weight, tabular numbers, 1px top margin. Used for secondary information within KPI cells.
  - **L1397–1401:** `kpiDualLine`: 2px top margin, `xl` line height, `TEXT_METRICS` for dual-line KPI display layout.
  - **L1402–1406:** `kpiDualTag`: muted color, `xs` font size, semibold weight — used for the label part of a dual-line KPI.
  - **L1407–1411:** `kpiDualVal`: base font size, semibold weight, tabular numbers — used for the value part of a dual-line KPI.
  - **L1412–1415:** `kpiDualSep`: dimmed text color, `xs` font size — used as a separator between the tag and value in a dual-line KPI.
  - **L1416–1418:** `pressedSubtle`: 0.72 opacity for press feedback on interactive elements.
  - **L1420:** Comment `// --- Quick-Jump Section Pills ---` marks the horizontal scrollable pill navigation section.
  - **L1421–1424:** `jumpBarScroll`: container for the scrollable pill bar with 12px top and 2px bottom margin.
  - **L1425–1430:** `jumpBarContent`: horizontal flex row with center alignment, 7px gap, 8px right padding to prevent clipping at the edge.
  - **L1431–1440:** `jumpPill`: fixed height of 30px, 12px horizontal padding, 999px border radius (fully rounded pill), centered alignment/justification, theme-aware background (semi-transparent white in dark, solid white in light), 1px border using `cardBorder`.
  - **L1441–1444:** `jumpPillActive`: inverted colors — white background/border in dark mode, dark (`#0F172A`) background/border in light mode. Creates a high-contrast active state for the selected pill.
  - **L1445–1451:** `jumpPillText`: secondary text color (`T.textSub`), `sm` font size, medium weight, `TEXT_METRICS`.
  - **L1452–1455:** `jumpPillTextActive`: inverted text color (dark in dark mode, white in light mode), semibold weight for emphasis on the active pill.
  - **L1457:** Comment `// --- Section Overline Header ---` marks the section header styling block.
  - **L1458–1466:** `sectionHeaderRow`: horizontal flex row, space-between alignment, 4px horizontal padding, 16px top margin, 6px bottom margin, 10px gap. Used for section headers with a title on the left and metadata on the right.
  - **L1467–1475:** `sectionHeaderTitle`: muted color, `xs` font size, semibold weight, 0.55 letter spacing, uppercase transform, `TEXT_METRICS`. Creates the uppercase overline style for section headings.
  - **L1476–1485:** `sectionHeaderMeta`: shrinkable (`flexShrink: 1`), muted color, `xs` font size, medium weight, right-aligned, tabular numbers, `TEXT_METRICS`. Displays supplementary metadata next to the section title.
  - **L1487:** Comment `// --- Clean Two-Column Key-Value Rows ---` marks the key-value row section.
  - **L1488–1496:** `kvRow`: minimum height 42px, horizontal flex row, space-between alignment, 14px horizontal padding, 10px vertical padding, 14px gap. Creates a standard key-value row with label on the left and value on the right.
  - **L1497–1500:** `kvRowDivider`: hairline-width bottom border using `hairline` color for row separation.
  - **L1501–1509:** `kvLabel`: uses `labelColor` variable, `md` font size, regular weight, non-shrinkable (`flexShrink: 0`), max width 46% to prevent labels from dominating. `TEXT_METRICS` spread.
  - **L1510–1519:** `kvValue`: takes remaining space (`flex: 1`), primary text color, `base` font size, semibold weight, tabular numbers, right-aligned, `TEXT_METRICS`. Right alignment aligns values consistently in the right column.
  - **L1521:** Comment `// --- Volume 3-Column Strip ---` marks the volume statistics strip.
  - **L1522–1527:** `volumeStrip`: horizontal flex row, stretched alignment, 13px vertical padding, 6px horizontal padding. Container for three equal volume metric columns.
  - **L1528–1533:** `volumeCell`: equal-width cells (`flex: 1`), `minWidth: 0`, center-aligned, 6px horizontal padding.
  - **L1534–1539:** `volumeDivider`: vertical hairline separator between columns — `width: StyleSheet.hairlineWidth`, stretches vertically (`alignSelf: 'stretch'`), 2px vertical margin, `hairline` background color.
  - **L1540–1548:** `volumeLabel`: muted color, `xs` font size, semibold weight, 0.45 letter spacing, uppercase transform, `TEXT_METRICS`. Uppercase labels above volume values.
  - **L1549–1557:** `volumeVal`: primary text color, `titleSm` font size, semibold weight, tabular numbers, 5px top margin, `TEXT_METRICS`. Displays the actual volume number below its label.
  - **L1559–1560:** Comments about overnight swaps section — explains that Long/Short/Swap type reuse `kvRow` grammar, and additional styles follow.
  - **L1561–1565:** `swapUnit`: uses `labelColor`, `sm` font size, regular weight — for unit labels in swap specification rows.
  - **L1566–1570:** `swapRolloverBlock`: 14px horizontal padding, 11px vertical padding — container for the weekly rollover section.
  - **L1571–1576:** `swapRolloverHead`: horizontal flex row, space-between alignment, 14px gap — header row for rollover information.
  - **L1577–1581:** `swapWeekRow`: horizontal flex row, stretched alignment, 10px top margin — container for the weekly day columns.
  - **L1582–1587:** `swapWeekCell`: equal-width (`flex: 1`), `minWidth: 0`, center-aligned, 1px top padding — each day cell in the rollover row.
  - **L1588–1593:** `swapWeekDivider`: hairline-width vertical separator, stretches vertically, 2px vertical margin, `hairline` background.
  - **L1594–1602:** `swapDayLabel`: muted color, `xs` font size, semibold weight, 0.45 letter spacing, uppercase transform, `TEXT_METRICS`. Day-of-week labels above rollover values.
  - **L1603–1605:** `swapDayLabelTriple`: overrides color to `accentBlue` — highlights triple-swap days visually.
  - **L1606–1614:** `swapDayVal`: primary text color, `base` font size, semibold weight, tabular numbers, 3px top margin, `TEXT_METRICS`. Displays swap rate values per day.
  - **L1615–1617:** `swapDayValTriple`: overrides color to `accentBlue` — highlights triple-swap rate values.
  - **L1618–1623:** `swapDayMark`: small underline indicator — 16px wide, 2px tall, 3px top margin, 1px border radius. Visual marker beneath triple-swap days.
  - **L1624–1626:** `swapDayMarkTriple`: sets background to `accentBlue` — colors the marker for triple-swap days.
  - **L1628:** Comment `// --- Sub-Headers, Responsive Margin Rates & Spreads ---` marks the margin rate and spread section.
  - **L1629–1632:** `subBlockTopDivider`: hairline-width top border using `hairline` color to separate sub-sections.
  - **L1633–1643:** `subHeaderBar`: horizontal flex row, space-between alignment, recessed background, hairline bottom border, 14px horizontal padding, 9px vertical padding, 10px gap. Visual header for margin rate sub-sections.
  - **L1644–1647:** `subHeaderLeft`: takes remaining space (`flex: 1`), `minWidth: 0` — left portion of the sub-header bar.
  - **L1648–1654:** `subHeaderTitle`: primary text color, `sm` font size, semibold weight, `TEXT_METRICS`. Main title within the sub-header bar.
  - **L1655–1662:** `subHeaderSub`: muted color, `xs` font size, regular weight, 1px top margin, `TEXT_METRICS`. Subtitle/description within the sub-header bar.
  - **L1663–1670:** `subHeaderAsOf`: muted color, `xs` font size, regular weight, tabular numbers, `TEXT_METRICS`. Displays an "as of" timestamp in the sub-header.
  - **L1671–1674:** `marginRateRow`: 14px horizontal padding, 11px vertical padding — container for a margin rate entry.
  - **L1675–1681:** `marginRateTitleRow`: horizontal flex row, space-between alignment, 8px gap, 8px bottom margin — title row within a margin rate block.
  - **L1682–1689:** `marginRateLabel`: primary text color, `base` font size, semibold weight, shrinkable (`flexShrink: 1`), `TEXT_METRICS`. Label for the margin rate type.
  - **L1690–1697:** `rangeBadge`: pill-like badge — 8px horizontal padding, 2px vertical padding, 6px border radius, recessed background, 1px border with `hairline` color. Displays a range indicator badge.
  - **L1698–1705:** `rangeBadgeText`: secondary text color, `xs` font size, medium weight, tabular numbers, `TEXT_METRICS`. Text content inside the range badge.
  - **L1706–1709:** `marginColsRow`: horizontal flex row, stretched alignment — container for side-by-side margin value columns.
  - **L1710–1714:** `marginCol`: equal-width column (`flex: 1`), `minWidth: 0`, 10px right padding — left margin column.
  - **L1715–1718:** `marginColRight`: overrides padding — removes right padding, adds 12px left padding — right margin column spacing.
  - **L1719–1722:** `marginColDivider`: hairline-width vertical separator, `hairline` background color.
  - **L1723–1729:** `marginColLabel`: muted color, `xs` font size, medium weight, `TEXT_METRICS`. Label for each margin column.
  - **L1730–1738:** `marginColVal`: primary text color, `base` font size, semibold weight, tabular numbers, 3px top margin, `TEXT_METRICS`. Actual margin rate value.
  - **L1739–1747:** `marginColSub`: muted color, `xs` font size, regular weight, tabular numbers, 2px top margin, `TEXT_METRICS`. Supplementary information under margin column values.
  - **L1748–1751:** `spreadCopy`: takes remaining space (`flex: 1`), `minWidth: 0` — container for spread information text.
  - **L1753:** Comment `// --- 7-Day Trading Sessions Card ---` marks the trading sessions section.
  - **L1754–1762:** `sessionHeaderRow`: horizontal flex row, recessed background, hairline bottom border, 14px horizontal padding, 8px vertical padding. Header for the 7-day session schedule card.
  - **L1763–1771:** `sessionHeaderText`: muted color, `xs` font size, semibold weight, 0.4 letter spacing, uppercase transform, `TEXT_METRICS`. Uppercase section label within the session card header.
  - **L1772–1779:** `sessionRow`: relative position, 42px minimum height, horizontal flex row, center-aligned, 14px horizontal padding, 9px vertical padding. Individual day session row.
  - **L1780–1782:** `sessionRowToday`: theme-aware background highlight — `rgba(52,125,255,0.07)` in dark, `rgba(37,99,235,0.04)` in light. Subtle blue tint for today's row.
  - **L1783–1792:** `sessionTodayAccent`: absolutely positioned vertical accent bar on the left edge — 2.5px wide, 6px top/bottom offset, right-rounded corners, `accentBlue` background. Visual indicator for today's trading session.
  - **L1793–1796:** `sessionDayCol`: 32% width, 6px right padding — column for day name in the session row.
  - **L1797–1801:** `sessionTimeCol`: 34% width, right-aligned content, 6px left padding — column for session time range.
  - **L1802–1808:** `sessionDayText`: uses `labelColor`, `md` font size, medium weight, `TEXT_METRICS`. Day name text (e.g., "Monday").
  - **L1809–1812:** `sessionDayTextToday`: overrides to primary text color and semibold weight — emphasizes today's day name.
  - **L1813–1820:** `todayTag`: small badge aligned to flex-start, 2px top margin, 5px horizontal padding, 1px vertical padding, 4px border radius, `tripleBg` background. "TODAY" tag badge.
  - **L1821–1829:** `todayTagText`: `accentBlue` color, `nano` font size, 11px line height, semibold weight, uppercase transform, 0.3 letter spacing, `TEXT_METRICS`. Text inside the "TODAY" badge.
  - **L1830–1838:** `sessionTimeText`: primary text color, `sm` font size, 17px line height, medium weight, tabular numbers, right-aligned, `TEXT_METRICS`. Time range text (e.g., "08:00–17:00").
  - **L1839–1841:** `sessionTimeTextToday`: semibold weight override — emphasizes today's time text.
  - **L1842–1847:** `closedTag`: pill badge — 7px horizontal padding, 2px vertical padding, 6px border radius, theme-aware background (semi-transparent white in dark, `#F1F5F9` in light). "CLOSED" indicator for non-trading days.
  - **L1848–1854:** `closedTagText`: muted color, `xs` font size, medium weight, `TEXT_METRICS`. Text inside the closed tag.
  - **L1856:** Comment `// --- Semantic Text Utilities ---` marks reusable text modifier styles.
  - **L1857–1860:** `textMuted`: muted color, regular weight — utility for de-emphasized text.
  - **L1861–1863:** `textPositive`: green color with theme awareness — `#22C55E` in dark, `#16A34A` in light. Used for positive values (gains, profits).
  - **L1864–1866:** `textNegative`: red color with theme awareness — `#EF4444` in dark, `#DC2626` in light. Used for negative values (losses, errors).
  - **L1867–1869:** `rightAlign`: utility for right-aligned text.
  - **L1871:** Comment `// --- Loading Skeleton ---` marks the skeleton loading state styles.
  - **L1872–1875:** `skeletonBar`: 5px border radius, theme-aware background (semi-transparent white in dark, `#E5E7EB` in light). Placeholder rectangle for content loading animation.
  - **L1876–1883:** `loadingHint`: centered text, muted color, `sm` font size, 12px top margin, `TEXT_METRICS`. Hint text displayed during loading state.
  - **L1885:** Comment `// --- Standalone Modal Shell ---` marks the modal overlay and container styles.
  - **L1886–1891:** `backdrop`: fills available space (`flex: 1`), semi-transparent black overlay (`rgba(0,0,0,0.65)`), vertically centered content (`justifyContent: 'center'`), 12px padding. Modal backdrop behind the dialog.
  - **L1892–1900:** `dialogContainer`: fills available space (`flex: 1`), 92% max height, theme-aware background (dark: `#121212`, light: `T.bg`), 1px `cardBorder` border, 20px border radius, `overflow: 'hidden'` to clip children to rounded corners. The dialog shell itself.
  - **L1901–1910:** `modalHeader`: fixed 48px height, panel background, hairline bottom border, horizontal flex row, center-aligned, space-between layout, 14px horizontal padding. Header area of the modal with title and action buttons.
  - **L1911–1918:** `modalHeaderTitle`: primary text color, `titleSm` font size, semibold weight, `LETTER_SPACING.title` letter spacing, `TEXT_METRICS`. Title text within the modal header.
  - **L1919–1923:** `modalHeaderActions`: horizontal flex row, center-aligned, 6px gap — container for header action buttons (close, minimize, etc.).
  - **L1924–1930:** `modalHeaderBtn`: fixed 32×32px square, center-aligned, 10px border radius — individual action button in the header.
  - **L1931–1935:** `modalBodyOuter`: fills remaining space (`flex: 1`), 14px horizontal padding, 12px top padding — outer wrapper for scrollable modal body content.
  - **L1936–1944:** `modalFooter`: fixed 54px height, panel background, hairline top border, centered content, 14px horizontal padding. Footer area of the modal with action buttons.
  - **L1945–1950:** `closeFooterBtn`: 120px minimum width, 36px height, theme-aware background (semi-transparent white in dark, `#F1F5F9` in light), 1px `cardBorder` border. "Close" button in the modal footer. (Slice ends mid-property; remaining properties continue in the next slice.)

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure style definition module with no network calls or API contracts.

- **Strengths:**
  - **L1304, 1312, 1334, etc.:** Consistent use of `...TEXT_METRICS` spread across all text styles ensures uniform text rendering metrics (e.g., `includeFontPadding: false`, platform-specific font scaling) throughout the entire modal.
  - **L1340, 1437, 1442–1443, 1453, 1781, 1846, 1862, 1865, 1874, 1895:** Thorough dark/light theme awareness via `isDark` ternary expressions on backgrounds, colors, and borders throughout every section.
  - **L1384, 1394, 1410, 1516, 1555, 1612, 1668, 1703, 1736, 1746, 1835:** Consistent use of `TABULAR_NUMS` font variant for all numeric values ensures aligned decimal points and consistent column widths in financial data display.
  - **L1359–1364, 1528–1533, 1582–1587, 1710–1714:** `minWidth: 0` on flex children prevents content overflow in multi-column layouts — a critical React Native pattern for preventing text truncation issues.
  - **L1603–1605, 1615–1617, 1624–1626:** Triple-swap highlight pattern using `accentBlue` for both label and value provides clear visual differentiation of special swap rate days.
  - **L1783–1792:** Absolutely positioned accent bar (`sessionTodayAccent`) with rounded right corners is a clean pattern for today's row highlighting without disrupting row layout.

- **Issues, Bugs & Risks:**
  - **L1895:** `backgroundColor: isDark ? '#121212' : T.bg` — the dark-mode background is a hardcoded `'#121212'` rather than referencing a theme token. If the theme system's dark background changes, this will be inconsistent. Should use `T.bg` for both or a dark-specific theme token.
  - **L1950:** The slice ends at `borderColor: cardBorder,` — the `closeFooterBtn` style is incomplete (no closing brace, no remaining properties like `borderRadius`, `alignItems`, etc.). This is expected since the file continues in the next slice (1951–1965), but it means the StyleSheet.create() call is syntactically incomplete within this slice alone.
  - **L1888:** `backgroundColor: 'rgba(0,0,0,0.65)'` — the backdrop opacity is not theme-aware; in some dark themes a lighter overlay or a different opacity might be preferred for accessibility contrast. This is a minor concern but worth noting for WCAG compliance.
  - **L1824:** `lineHeight: 11` — uses a raw numeric value instead of a `LINE_HEIGHT` constant (e.g., `LINE_HEIGHT.nano`). This breaks the pattern established by every other style in this file and could cause inconsistency if the nano line height constant changes.
  - **L1833:** `lineHeight: 17` — same issue as L1824; uses a raw number instead of a `LINE_HEIGHT` constant.

- **Recommended Changes & Improvements:**
  - **L1895:** Replace hardcoded `'#121212'` with a theme token reference to ensure consistency with the design system's dark theme palette.
  - **L1824 and L1833:** Replace raw numeric `lineHeight` values (11, 17) with the corresponding `LINE_HEIGHT` constants (likely `LINE_HEIGHT.nano` and `LINE_HEIGHT.sm` or similar) to maintain consistency with the rest of the stylesheet and avoid drift if design tokens are updated.
  - Consider adding a comment or JSDoc block at the top of the `StyleSheet.create()` call documenting the visual hierarchy of sections (identity → KPI → jump pills → key-value rows → volume → swaps → margin → sessions → skeleton → modal shell) for easier navigation of this 650+ line style block.
  - The `spreadCopy` style (L1748–1751) is a generic container with no specific styling beyond `flex` and `minWidth`; verify it's actually referenced in the JSX or consider removing dead styles.


---
<!-- chunk:m14-c016 in=1227 out=1377 verified=true -->

## `src/features/specification/SymbolSpecificationModal.tsx` (Lines 1951–1965 of 1965)

- **Purpose:** This is the final segment of `SymbolSpecificationModal.tsx`, which is a React Native modal component responsible for displaying symbol/trade contract specification details (e.g., lot size limits, tick size, margin requirements) within the RTX5 mobile trading application. This particular slice (lines 1951–1965) represents the tail end of the `StyleSheet.create()` call, specifically defining the styles for a "Close" footer button and its text, followed by the closing of the stylesheet and the module.

- **Why We Use It:** This segment is part of the visual presentation layer. The `closeFooterBtnText` style defines the appearance of a dismiss/close button at the bottom of the specification modal, ensuring consistent typography and spacing. The closing `});` at line 1963 finalizes the `StyleSheet.create()` call, and line 1964 closes the enclosing function (likely a `getStyles()` factory or a themed style definition function), making these styles available to the modal component's render method.

- **Line-by-Line & Comment Walkthrough:**
  - **L1951 (`borderRadius: 10,`):** Sets the border radius of the close footer button container to 10 density-independent pixels, giving the button a rounded, pill-like or softly rounded appearance.
  - **L1952 (`alignItems: 'center',`):** Centers child elements (the button text) along the cross-axis (vertical in a row layout, or horizontally in a column layout) within the button container.
  - **L1953 (`justifyContent: 'center',`):** Centers child elements along the main axis within the button container, ensuring the text label is visually centered inside the button.
  - **L1954 (`paddingHorizontal: 20,`):** Applies 20dp of horizontal padding (left and right) to the button container, providing adequate touch target size and visual breathing room around the text.
  - **L1955 (`},`):** Closes the style object for the close footer button container (the parent style block that started before line 1951).
  - **L1956 (`closeFooterBtnText: {`):** Opens the `closeFooterBtnText` style key, which defines the text appearance for the close button label.
  - **L1957 (`color: T.text,`):** Sets the text color to the theme's primary text color variable `T.text`, ensuring theme consistency (dark/light mode compatibility).
  - **L1958 (`fontSize: FONT_SIZE.base,`):** Sets the font size to the design system's base font size constant, maintaining typographic consistency across the application.
  - **L1959 (`lineHeight: LINE_HEIGHT.base,`):** Sets the line height to the design system's base line height constant, ensuring proper vertical rhythm and text readability.
  - **L1960 (`fontWeight: FONT_WEIGHT.semibold,`):** Sets the font weight to semibold (typically 600), making the close button text visually prominent and easily tappable.
  - **L1961 (`...TEXT_METRICS,`):** Spreads in a shared `TEXT_METRICS` constant object, which likely includes platform-specific text rendering properties such as `includeFontPadding: false`, `textAlignVertical: 'center'`, or letter-spacing adjustments to ensure cross-platform (iOS/Android) text consistency.
  - **L1962 (`},`):** Closes the `closeFooterBtnText` style object.
  - **L1963 (`});`):** Closes the `StyleSheet.create()` call, finalizing the entire stylesheet definition for this component or module.
  - **L1964 (`}`):** Closes the enclosing function or object literal (likely a themed styles factory function such as `getStyles(T: Theme)` or an IIFE return).
  - **L1965 (empty line):** A trailing newline at the end of the file, which is standard practice for POSIX compliance and clean diff management.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This segment is purely presentational styling with no network calls, API endpoints, WebSocket subscriptions, or data contracts.

- **Strengthings:**
  - **L1957:** Uses theme variable `T.text` instead of hardcoded color strings, ensuring dark/light theme compatibility and centralized design token management.
  - **L1958–L1960:** Uses design system constants (`FONT_SIZE.base`, `LINE_HEIGHT.base`, `FONT_WEIGHT.semibold`) rather than magic numbers, promoting consistency and maintainability.
  - **L1961:** The `...TEXT_METRICS` spread pattern avoids duplication of cross-platform text rendering fixes across multiple style definitions — a DRY engineering pattern.

- **Issues, Bugs & Risks:**
  - **L1951–L1962:** No accessibility attributes (e.g., `accessibilityRole`, `accessibilityLabel`) are defined in the style itself — while these are typically set in the JSX, the styles alone don't guarantee the close button meets accessibility standards. This is a minor observation as accessibility is usually handled at the component render level, not in styles.
  - **L1961:** The `TEXT_METRICS` constant is referenced but not defined in this slice. If `TEXT_METRICS` is undefined or missing, the spread will silently produce no properties (in non-strict mode) or throw a runtime error. The dependency is assumed but not verified within this segment.

- **Recommended Changes & Improvements:**
  - Consider adding `minWidth` or `minHeight` to the close button container style (around L1951–L1955) to ensure the button meets minimum touch target size guidelines (44×44pt on iOS, 48×48dp on Android) regardless of text content length.
  - Verify that `TEXT_METRICS` is imported or defined elsewhere in the file to avoid a silent failure if the import is accidentally removed.
  - Consider using `accessibilityRole="button"` in the JSX render corresponding to this style to ensure VoiceOver/TalkBack users can identify and interact with the close button.


---
<!-- chunk:m14-c017 in=9808 out=1695 verified=true -->

## `src/features/specification/symbolSpecificationModel.ts` (Lines 1–650 of 1880)
- **Purpose:** This file serves as a pure data-normalization and formatting layer for the Symbol Specification screen in RTX5. It converts heterogeneous raw broker payloads into a unified `SymbolSpecificationSnapshot` object, handling field name variations across different broker backends. It also provides display formatters for UI rendering.

- **Why We Use It:** To abstract the complexity of diverse broker API responses, ensuring a consistent data model for the UI regardless of the underlying server's data format. This decouples the UI components from backend API quirks.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L18:** Header comments describing the file's role in normalizing broker payloads and the main parts (interfaces, `buildSymbolSpecificationSnapshot`, formatters).
  - **L20:** Imports `normalizeSymbolDescriptionText` utility.
  - **L24–L32:** Defines `WEEKDAYS` constant array. Maps Sunday (0) to Saturday (6) with labels and aliases (e.g., 'sun', 'mon') to support various broker weekday string formats.
  - **L34:** Defines `WeekdayKey` type derived from `WEEKDAYS`.
  - **L37–L42:** Defines `SymbolSpecificationSession` interface for daily market hours (quotes/trade times).
  - **L46–L56:** Defines `SymbolSpecificationMarginRate` interface for margin table rows (initial/maintenance rates, currency).
  - **L59–L63:** Defines `SymbolSpecificationCommissionTier` interface for fee tiers.
  - **L66–L70:** Defines `SymbolSpecificationCommissionSchedule` interface for grouped commission tiers.
  - **L73–L78:** Defines `SymbolSpecificationMarginSpread` interface for margin spread pairs (legs A and B).
  - **L81–L87:** Defines internal `SymbolSpecificationMarginRateSection` interface for intermediate parsing.
  - **L91–L162:** Defines the main `SymbolSpecificationSnapshot` interface. Contains over 50 nullable fields covering all possible instrument specifications (CFI, swap rates, commission, etc.).
  - **L165–L170:** Defines `DisplayRow` interface for UI table rendering.
  - **L173–L185:** Defines `NESTED_SPECIFICATION_KEYS` array. Lists common wrapper keys (e.g., 'brokerSpecification', 'contract') used by different brokers to nest specification data.
  - **L188–L191:** Defines `asRecord` helper. Safely narrows `unknown` to `Record<string, unknown>`, excluding arrays.
  - **L195–L200:** Defines `normalizeSpecificationKey`. Normalizes keys by trimming, lowercasing, and removing prefixes/punctuation (e.g., "SYMBOL_SWAP_LONG" -> "swaplong").
  - **L205–L227:** Defines `collectSpecificationRecords`. Recursively collects nested records up to depth 3, prioritizing deeper (more specific) records.
  - **L231–L249:** Defines `readRaw`. Helper to find the first non-null/empty value from records using exact keys or normalized key matching.
  - **L252–L261:** Defines `readString`. Reads string values using `readRaw`.
  - **L264–L273:** Defines `readNumber`. Reads numeric values (parsing strings to numbers if necessary).
  - **L277–L286:** Defines `parseBoolean`. Parses various boolean representations (true/false, 1/0, "enabled"/"disabled", "floating"/"fixed").
  - **L289–L292:** Defines `readBoolean`. Helper to read boolean flags from records.
  - **L296–L317:** Defines `titleCase`. Formats enum names (e.g., "SYMBOL_TRADE_CALC_MODE" -> "Trade Calc Mode") and fixes casing for acronyms (CFD, MOEX, GTC).
  - **L321–L339:** Defines `readMode`. Reads enum modes, mapping numeric codes to labels or formatting strings via `titleCase`.
  - **L343–L372:** Defines `decodeFlags`. Decodes bitmask or array-based flags (e.g., order modes) into readable strings.
  - **L375–L385:** Defines `findRecordValue`. Helper to find values in a record by aliases, ignoring case/punctuation.
  - **L389–L406:** Defines `normalizeWeekday`. Converts day indices (0-6) or strings (names/aliases) to canonical `WeekdayKey`.
  - **L409–L412:** Defines `readDayValue`. Helper to read values for a specific day using `findRecordValue`.
  - **L417–L501:** Defines `buildSwapRates`. Logic to extract swap multipliers from:
    1. Structured objects/arrays.
    2. Flat fields (e.g., `swap_rate_wednesday`).
    3. Default 1x/3x logic if only a rollover day is specified (L467-498).
  - **L505–L520:** Defines `formatClockValue`. Formats timestamps (HH:MM or seconds) to "HH:MM" strings.
  - **L524–L576:** Defines `formatSessionRanges`. Normalizes session times (arrays, start/end objects) into "HH:MM-HH:MM" strings.
  - **L580–L617:** `populateSessionsByDay` (Branch A). Handles weekday-keyed objects (e.g., `{ monday: ... }`), populating quotes and trade sessions.
  - **L620–L650:** `populateSessionsByDay` (Branch B). Handles array-based session entries, extracting day names from various fields (`day`, `weekday`, `name`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Input:** Raw broker payload (JSON object).
  - **Output:** `SymbolSpecificationSnapshot` object.
  - **Protocols:** N/A (Data processing logic).

- **Strengths:**
  - Robust key normalization (`normalizeSpecificationKey`, L195) handles inconsistent broker field naming.
  - Flexible session parsing (`populateSessionsByDay`, L580) supports multiple data structures (objects vs arrays).
  - Explicit handling of triple swap days (L467) addresses common financial domain requirements.
  - Comprehensive type definitions (`SymbolSpecificationSnapshot`, L91) ensure type safety.

- **Issues, Bugs & Risks:**
  - **L279:** `parseBoolean` only explicitly handles `1` and `0` for numbers. `2` (true in some contexts) returns `null`.
  - **L508:** `formatClockValue` recursive call might be slightly inefficient, though depth is likely small.
  - **L650:** File appears truncated mid-function (`entryRecord.trade ??`). This will cause a syntax error if compiled as is.

- **Recommended Changes & Improvements:**
  - Ensure the file is complete and not truncated at L650.
  - Verify if `parseBoolean` should handle other numeric truthy values (e.g., `2`).
  - Add unit tests for `buildSwapRates` and `decodeFlags` to cover edge cases in broker payloads.


---
<!-- chunk:m14-c018 in=9339 out=3481 verified=true -->

## `src/features/specification/symbolSpecificationModel.ts` (Lines 651–1300 of 1880)

- **Purpose:** This file slice covers the parsing, normalization, and display formatting of symbol specification data for a trading terminal application (RTX5). It builds trading sessions, margin rate tables, commission schedules, margin spread definitions, and swap mode descriptions from heterogeneous backend payloads, supporting multiple naming conventions (camelCase, snake_case, PascalCase) across the API boundary. The functions convert raw broker specification records into structured, UI-renderable data types.

- **Why We Use It:** This module serves as a defensive normalization layer between the backend broker API and the mobile UI. Different broker backends return specification fields with wildly inconsistent key naming conventions, nested vs. flat structures, and numeric vs. string encoding. This file provides exhaustive fallback chains for every field, ensuring robust rendering regardless of backend response shape. It is consumed by specification detail screens in the mobile app.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–653:** Continuation of a previous block. Accesses `entryRecord.trading`, `entryRecord.trade_sessions`, or `entryRecord.tradeSessions` using nullish coalescing to assign `tradeValue`, supporting multiple backend naming conventions for trade session data.

  - **L655–662:** Conditional block: if either `quotesValue` or `tradeValue` is defined, formats them separately via `formatSessionRanges`. Otherwise, formats `entryRecord` as a unified `ranges` object and assigns the same result to both `row.quotes` and `row.trade`, handling backends that don't distinguish between quote and trade sessions.

  - **L663–664:** Closing braces for the `if/else` block and the `forEach` loop iteration callback.

  - **L665–666:** End of an unnamed function (likely `populateSessionsByDay`'s parent or a session-population helper that uses the forEach pattern from earlier).

  - **L667–671:** Comment block explaining that `buildSessions` constructs a full 7-day Sunday–Saturday schedule by merging combined `sessions` first, then applying separate `quote_sessions` / `trade_sessions`. The function signature takes `records: readonly Record<string, unknown>[]` and returns `SymbolSpecificationSession[]`.

  - **L672–674:** Creates a `byDay` Map initialized with all `WEEKDAYS` entries, each having empty `quotes: []` and `trade: []` arrays. Uses the constant `WEEKDAYS` to ensure all 7 days are pre-seeded.

  - **L676–679:** First call to `populateSessionsByDay` using `readRaw(records, ['sessions', 'market_sessions', 'marketSessions'])` — handles the combined sessions field that contains both quote and trade data in one payload.

  - **L681–690:** Second `populateSessionsByDay` call for quote-specific sessions, checking four key variants: `quote_sessions`, `quoteSessions`, `sessions_quotes`, `sessionsQuotes`. The third argument `'quotes'` specifies which session type to populate.

  - **L692–701:** Third `populateSessionsByDay` call for trade-specific sessions, checking `trade_sessions`, `tradeSessions`, `sessions_trade`, `sessionsTrade`, with the third argument `'trade'`.

  - **L703:** Returns the final array by mapping over `WEEKDAYS`, spreading the `quotes`/`trade` arrays from the `byDay` map. Uses non-null assertion `!` after `byDay.get(day.key)` — safe because the map was initialized with all weekday keys.

  - **L706–711:** `readNullableNumber` — parses a value into a finite number or returns null. Accepts `number` or `string` types; uses `Number()` for coercion and `Number.isFinite()` to reject NaN, Infinity, and -Infinity.

  - **L713–728:** `formatMarginRangeBound` — formats a numeric boundary value with space-as-thousands-separator (e.g., `100000` → `"100 000"`). For numbers: converts to string, splits on `.`, groups the integer part using regex `\B(?=(\d{3})+(?!\d))`, and reassembles with optional fraction. For non-numeric strings: returns trimmed value or null if empty. Returns null for other types.

  - **L730–793:** `readMarginRange` — builds a human-readable tier range label. Checks eight explicit label variants (`range_label`, `rangeLabel`, `notional_range`, etc.). If the value is an array of length ≥ 2, formats both bounds. If the value is a record (via `asRecord`), extracts `from` and `to` using exhaustive nullish coalescing chains across 16+ property name variants (lines 750–786). Produces labels like `"0 - 100 000"`, `">= 500 000"`, `"<= 100"`, or null.

  - **L795–875:** `buildMarginRate` — parses a single margin-rate entry. Extracts `label` from up to 5 key variants (line 804–805). Reads four numeric fields (`initial`, `maintenance`, `initialPerLot`, `maintenancePerLot`) with extensive fallback chains (lines 811–844). Resolves `currency` with fallback to `inheritedCurrency` (lines 846–850). Returns null if all four numeric fields are null (line 852–854). Handles per-lot approximate flags with shared vs. specific boolean parsing (lines 856–872). Returns a fully populated `SymbolSpecificationMarginRate` object.

  - **L877–901:** `MARGIN_RATE_METADATA_KEYS` — a `Set` of normalized keys that represent container-level metadata rather than actual rate rows. Includes mode, basis, currency, and timestamp fields. These are skipped during recursive margin-rate collection to avoid treating metadata as data rows.

  - **L903–955:** `collectMarginRates` — recursively flattens margin rate data from arrays, grouped tiers, or keyed order-type maps. Handles three cases: (1) arrays → `flatMap` recursion; (2) records with direct numeric margin columns → leaf row via `buildMarginRate`; (3) records with nested tier arrays (`tiers`, `ranges`, `rates`, `values`, `groups`, `rows`, `entries`) → recursive descent. The final fallback (lines 950–954) iterates all object entries, skipping metadata keys, and recursively collects from each non-metadata entry. This handles the case where margins are keyed by order type (e.g., `{ market_buy: {...}, sell_limit: {...} }`).

  - **L957–965:** `readMarginRateDescriptor` — reads a metadata descriptor (mode, basis, currency) from a nested container first, falling back to top-level specification fields. Uses nullish coalescing to chain the two lookup strategies.

  - **L967–1061:** `buildMarginRateSection` — builds the complete margin rates table section. Reads raw data from margin rate keys (lines 972–977). Reads explicit mode, floating flag, basis, currency, and as-of timestamp from the container, falling back to root-level records. Uses `readMarginRateDescriptor` for mode/basis/currency. Collects all margin rows via `collectMarginRates`. Infers a shared currency if all rows agree (lines 1045–1049). The return object includes `rates` (with currency resolution), `mode`, `basis`, `currency`, and `asOf`.

  - **L1063–1068:** `displayScalar` — converts a string or finite number to a displayable non-empty string, or returns null. Simple type-guard utility.

  - **L1070–1078:** `displayList` — formats a single scalar or an array of scalars as a comma-separated list. Maps through `displayScalar`, filters nulls, and joins with `", "`.

  - **L1080–1104:** `buildCommissionTier` — parses a commission fee row. If the value isn't a record, tries to use it as a scalar display string. For records: extracts `explicitDisplay`, `amount`, `currency`, `unit`, and renders them. Falls back to joining amount/currency/unit with spaces. Returns a `SymbolSpecificationCommissionTier` with `label`, `range` (via `readMarginRange`), and `value`.

  - **L1106–1163:** `buildCommissionSchedules` — builds grouped commission schedules. Reads from multiple key variants (`commission_schedules`, `commissions`, etc.). Handles both flat values and nested structures with tier sub-arrays. For each schedule entry, extracts tiers from nested `tiers`/`ranges`/`rows`/`entries` fields. Builds a title from `record.title`/`name`/`label` with index-based fallback. Constructs a descriptor from `charge_mode`, `basis`, and `direction`. Falls back to flat `commission`/`commission_per_lot` fields if no grouped schedules exist.

  - **L1165–1229:** `buildMarginSpreads` — parses paired spread-margin definitions (Leg A vs. Leg B). Reads from `margin_spreads`/`spreads` and extracts `rows`/`entries` from containers. For each spread: extracts `legA`, `legB`, optional `margin` display, `marginType`, `initial`, `maintenance`, `currency`. Composes a display string combining type, initial, maintenance, and currency. Returns an array of `SymbolSpecificationMarginSpread` objects with `name`, `legA`, `legB`, and `margin`.

  - **L1231–1248:** `CALCULATION_MODES` — a `Readonly<Record<number, string>>` mapping MT5-compatible numeric codes (0–64) to human-readable calculation mode names (Forex, Futures, CFD, Exchange stocks, etc.).

  - **L1250–1262:** `SWAP_MODES` — a `Readonly<Record<number, string>>` mapping MT5-compatible swap calculation codes (0–9) to names (Disabled, In points, Base currency, etc.).

  - **L1264–1300:** `readSwapMode` — resolves the swap calculation unit. First checks for pre-formatted display strings (`swap_type_display`, `swap_display`). Then attempts to parse the raw value as a numeric code. If the raw value is a string matching point-related patterns (`POINTS`, `IN_POINTS`, `IN POINTS`, `*_POINTS`), returns `"In points"`. The function is incomplete at line 1300 — the remaining branch logic for numeric codes and currency-based swaps continues beyond this slice.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure data normalization/parsing layer with no direct API calls. It consumes pre-fetched record arrays.

- **Strengths:**
  - **Defensive normalization (L651–653, L683–701, L733–786, L811–844):** Every field access uses exhaustive nullish coalescing chains across camelCase, snake_case, and PascalCase variants, making the parser extremely resilient to inconsistent backend payloads.
  - **Recursive structure handling (L905–955):** `collectMarginRates` handles flat arrays, nested tier containers, and order-type-keyed maps in a single recursive function, covering the full spectrum of margin rate data shapes brokers might return.
  - **Metadata key exclusion (L877–901):** The `MARGIN_RATE_METADATA_KEYS` set prevents metadata fields (mode, basis, currency, timestamps) from being misinterpreted as rate rows during recursive descent.
  - **Thousands separator formatting (L713–728):** The `formatMarginRangeBound` function uses a well-tested regex pattern for locale-independent grouping, which is appropriate for financial display values.
  - **Null safety (L703):** Non-null assertion after Map initialization guarantees safe access to all weekday entries.

- **Issues, Bugs & Risks:**
  - **L719:** The thousands-separator regex `\B(?=(\d{3})+(?!\d))` does not handle negative numbers correctly. For a value like `-1000000`, the minus sign would be included in the grouping, producing `"-1 000 000"` which is actually acceptable, but edge cases with scientific notation strings (e.g., `"1e6"` as a string input) would bypass this formatting entirely since the regex wouldn't match.
  - **L1046:** Using `Set` deduplication with `.filter()` on currency values means if rates have inconsistent currencies (e.g., some null, some "USD"), the null entries are filtered out, and a single-element set would resolve to "USD" — but if some rates have "USD" and others have "EUR", `rowCurrencies.length` would be 2, correctly yielding null. However, the logic doesn't warn about or handle mixed-currency scenarios explicitly.
  - **L1059:** The `asOf` field accepts both numbers and strings but doesn't normalize between them — a timestamp in epoch seconds vs. a date string could produce inconsistent rendering downstream.
  - **L1152:** `titleCase(part).toLowerCase()` is redundant — applying `titleCase` and then immediately lowercasing the result defeats the purpose of title-casing. This likely should be just `part.toLowerCase()` or the `titleCase` call should be removed.
  - **L1284–1300:** The `readSwapMode` function is truncated at line 1300. The remaining logic for numeric swap mode codes and currency-based swap modes is not visible, making it impossible to verify completeness. The function will fail silently for unmapped swap modes if the continuation doesn't handle edge cases.
  - **L807–809:** `titleCase` is used for labels but its implementation is not shown in this slice. If `titleCase` doesn't handle edge cases (empty strings, special characters), it could produce unexpected label formatting.

- **Recommended Changes & Improvements:**
  - **L1152:** Remove the redundant `titleCase(part).toLowerCase()` chain. Use either `part.toLowerCase()` alone or just `titleCase(part)` depending on desired display, but not both in sequence.
  - **L1046:** Add a diagnostic log or telemetry event when `rowCurrencies.length > 1` to flag mixed-currency margin rate data, which typically indicates a data quality issue on the backend.
  - **L1059:** Normalize `asOf` to a canonical format (e.g., ISO 8601 string) regardless of whether the input is a number (epoch) or string, to ensure consistent downstream rendering.
  - **General:** Extract the repeated nullish coalescing fallback chains (e.g., `record.field1 ?? record.field2 ?? record.field3`) into a reusable utility like `readAnyField(record, 'field1', 'field2', 'field3')` to reduce code duplication and improve maintainability.
  - **L879–901:** Consider making `MARGIN_RATE_METADATA_KEYS` extensible or configurable, as future broker API versions may introduce new metadata fields that would be misinterpreted as rate rows.


---
<!-- chunk:m14-c019 in=8864 out=6568 verified=true -->

## `src/features/specification/symbolSpecificationModel.ts` (Lines 1301–1880 of 1880)

- **Purpose:** This file segment is the final portion of the `symbolSpecificationModel.ts` module within RTX5's specification feature. It contains (1) a swap-mode reader that resolves symbolic currency-slot enum values to actual currency labels, (2) a swap-rollover-day reader, (3) a description extractor that filters out placeholder descriptions, (4) the master normalizer `buildSymbolSpecificationSnapshot` that converts any broker's raw instrument specification payload into a predictable `SymbolSpecificationSnapshot` object, (5) several formatting utilities (`formatSpecNumber`, `formatSpecGroupedNumber`, `formatSpecDate`, `formatSpecSpread`, `formatSpecContractSize`), and (6) a `getPublicSpecificationSource` function that strips volatile live quote fields from cached catalog objects.

- **Why We Use It:** This code is the critical normalization and presentation layer for the mobile trading terminal's instrument specification UI. Brokers expose wildly different JSON shapes for their symbol/instrument metadata (MetaTrader5, cTrader, FIX API, custom REST APIs, etc.). This module absorbs that variability via exhaustive key-alias arrays and produces a single canonical `SymbolSpecificationSnapshot` type that downstream UI components (specification detail screens, trade ticket validation, lot-size calculators) can consume without per-broker branching. The formatting functions ensure locale-consistent display of numeric fields. The public-source stripper prevents volatile quote data from leaking into cached/fallback specification sources used for guest or unauthenticated users.

- **Line-by-Line & Comment Walkthrough:**

  - **L1301–1304:** Comment on L1301 explains that when the swap mode points to a currency slot, the actual currency symbol is shown if known. L1302 checks if `enumName` includes `'CURRENCY_SYMBOL'` and `currencies.base` exists — returns the base currency label. L1303 does the same for `'CURRENCY_MARGIN'` → `currencies.margin`. L1304 checks `'CURRENCY_DEPOSIT'` → `currencies.deposit`. These handle brokers that express swap mode as a symbolic enum referencing a named currency role rather than a raw integer.

  - **L1305–1309:** L1305 checks `'CURRENCY_PROFIT'` → `currencies.profit`. L1306 handles the numeric case where `numeric === 2` maps to `currencies.base`. L1307: `numeric === 3` → `currencies.margin`. L1308: `numeric === 4` → `currencies.deposit`. L1309: `numeric === 9` → `currencies.profit`. These numeric mappings correspond to MetaTrader5's `SYMBOL_SWAP_MODE` enum values where certain integer codes indicate "use specific currency" semantics.

  - **L1311–1312:** L1311 provides the fallback: delegates to `readMode` with keys `['swap_mode', 'swapMode', 'swap_type', 'swapType']` against the `SWAP_MODES` lookup table. This handles all standard swap-mode integer values (0 = No swap, 1 = 3-pip, etc.) not covered by the currency-slot branches above.

  - **L1314–1341:** Comment on L1314 describes this function as reading which weekday charges the 3-day rollover swap (often Wednesday). L1315 defines `readSwapRolloverDay` accepting `readonly Record<string, unknown>[]` and returning `string | null`. L1316–1332 calls `readRaw` with an extensive list of 15 aliases covering every casing convention brokers use: `swap_rollover3days`, `swapRollover3Days`, `swap_rollover_day`, `swapRolloverDay`, `swap_rollover_3days`, `swapRollover_3Days`, `swap_rollover3_days`, `swap_3day`, `swap3Day`, `swap_3days`, `swap3Days`, `triple_swap_day`, `tripleSwapDay`, `three_day_swap_day`, `threeDaySwapDay`. L1334 normalizes the raw value via `normalizeWeekday`. L1336–1340 returns the human-readable label from `WEEKDAYS` if the day is found, otherwise falls back to `titleCase(value)` for string values, or `null`. The non-null assertion on L1337 (`find(...)!`) is safe only because `WEEKDAYS` is a closed set and `day` was already validated by `normalizeWeekday`.

  - **L1343–1381:** Comment on L1343–1344 explains this function extracts a clean human-readable description while filtering out placeholders that repeat the raw ticker code. L1345–1347: `readSpecificationDescription` takes `records` and returns `string | null`. L1348: Extracts `symbolFromRecords` using `readString` with keys `['symbol', 'id']`, defaulting to `''`. L1349: Defines candidate keys as a `const` assertion array: `description`, `display_name`, `displayName`, `full_name`, `fullName`. L1350: Builds a `Set` of normalized keys for case-insensitive matching. L1352–1377: Iterates over records; for each record, determines `recordSymbol` (L1353–1356) from the record's own `symbol` field or falls back to `symbolFromRecords`. L1358–1363: First loop checks the direct key list (`description`, `display_name`, etc.) and normalizes via `normalizeSymbolDescriptionText`, returning early if non-null. L1365–1372: Second loop iterates all record entries and checks if the normalized key matches the pre-built `normalizedKeys` set — this catches camelCase/PascalCase variants the direct keys might miss. L1374–1377: As a last resort, checks `record.name` if it's a string and `recordSymbol` is non-empty. L1380: Returns `null` if no description found.

  - **L1383–1389:** Comment on L1383–1385 describes `buildSymbolSpecificationSnapshot` as the master normalizer converting any broker's raw instrument spec into a predictable snapshot, with fallback metadata used only for identity fields, never trading rules. L1386–1389: Function signature takes optional `instrument` and `fallbackInstrument` (both `unknown`), returning `SymbolSpecificationSnapshot`.

  - **L1391–1392:** L1391 calls `collectSpecificationRecords(instrument)` to get authoritative records. L1392 builds `identityRecords` by concatenating authoritative records with records from `fallbackInstrument` — used only for description and webpage URL, providing identity metadata when the primary instrument lacks it.

  - **L1393:** Reads `digits` via `readNumber` with keys `['digits', 'precision', 'pip_position', 'pipPosition']`. This controls decimal precision for price display.

  - **L1394–1400:** Reads `tradeMode` via `readMode` with keys `['trade_mode', 'tradeMode']` and a custom mode map: `0: 'Disabled'`, `1: 'Long only'`, `2: 'Short only'`, `3: 'Close only'`, `4: 'Full access'`. This is MetaTrader5's `SYMBOL_TRADE_MODE` enum.

  - **L1402–1410:** Comment explains reading capability flags. L1403–1410: Reads `tradingEnabled` via `readBoolean` with 6 aliases covering snake_case, camelCase, and shorthand forms (`enabled`, `is_enabled`, `isEnabled`, `status`).

  - **L1412–1417:** Reads `rawFillingMode` via `readRaw` with 4 aliases (`filling_mode`, `fillingMode`, `trade_fill_flags`, `tradeFillFlags`). This is a bitmask field.

  - **L1419–1424:** Reads `rawExpirationMode` via `readRaw` with 4 aliases (`expiration_mode`, `expirationMode`, `order_expiration_flags`, `orderExpirationFlags`). Also a bitmask.

  - **L1426:** Reads `rawOrderMode` via `readRaw` with 4 aliases. Bitmask field for order types.

  - **L1427:** Reads `rawStartTime` via `readRaw` with 2 aliases (`start_time`, `startTime`).

  - **L1428:** Reads `rawExpirationTime` via `readRaw` with 2 aliases (`expiration_time`, `expirationTime`).

  - **L1429:** Calls `buildMarginRateSection(records)` to extract margin rate metadata as a composite object.

  - **L1430–1435:** Reads `baseCurrency` via `readString` with 4 aliases.

  - **L1437–1442:** Reads `profitCurrency` via `readString` with 4 aliases.

  - **L1444–1449:** Reads `marginCurrency` via `readString` with 4 aliases.

  - **L1451–1458:** Reads `depositCurrency` via `readString` with 6 aliases including `account_currency`/`accountCurrency`.

  - **L1460:** Comment: "Assemble the full normalized snapshot with safe null defaults for absent fields."

  - **L1461–1462:** Returns the full `SymbolSpecificationSnapshot` object. L1462: `description` uses `identityRecords` (not just `records`) — allows fallback catalog metadata for the human-readable name.

  - **L1463–1469:** `pageUrl` also uses `identityRecords` with 5 aliases. Falls back to fallback instrument data for identity fields.

  - **L1470–1471:** `isin` and `category` read from `records` (authoritative only). `category` uses `['category', 'asset_class', 'assetClass', 'type']`.

  - **L1472–1478:** `exchange` with 5 aliases (`exchange`, `exchange_name`, `exchangeName`, `exchange_id`, `exchangeId`).

  - **L1479–1483:** `cfi` (Classification of Financial Instruments) with 3 aliases.

  - **L1484–1486:** `sector`, `industry`, `country` — each with 2–3 aliases.

  - **L1487:** `digits`: clamped to `[0, 12]` range via `Math.max(0, Math.min(12, Math.trunc(digits)))`. This defensive clamp prevents extreme precision values from breaking downstream formatting.

  - **L1488:** `spread` reads numeric value with aliases `['spread', 'spread_points', 'spreadPoints']`.

  - **L1489–1500:** `spreadFloating` reads boolean with 10 aliases — the most aliases for any single field here, reflecting the many ways brokers express this concept.

  - **L1501:** `spreadMode` reads string with 4 aliases.

  - **L1502–1507:** `contractSize` reads number with 4 aliases.

  - **L1508–1513:** `contractSizeUnit` reads string with 4 aliases.

  - **L1514:** `contractSizeDisplay` reads string with 2 aliases.

  - **L1515–1520:** `stopsLevel` reads number with 4 aliases.

  - **L1521–1526:** `freezeLevel` reads number with 4 aliases.

  - **L1527–1535:** `tickSize` reads number with 7 aliases — covers `tick_size`, `tickSize`, `trade_tick_size`, `tradeTickSize`, `point_size`, `pointSize`, `point`.

  - **L1536–1541:** `tickValue` with 4 aliases.

  - **L1542–1547:** `tickValueProfit` with 4 aliases.

  - **L1548–1553:** `tickValueLoss` with 4 aliases.

  - **L1554–1564:** `minVolume` with 9 aliases — covers `volume_min`, `min_volume`, `minVolume`, `min_lot`, `minLot`, `lot_min`, `lotMin`, `lots_min`, `lotsMin`.

  - **L1565–1575:** `maxVolume` with 10 aliases — same pattern as minVolume.

  - **L1576–1583:** `volumeStep` with 6 aliases.

  - **L1584:** `volumeLimit` with 4 aliases.

  - **L1585:** `marginRate` with 2 aliases.

  - **L1586–1591:** `marginInitial` with 4 aliases.

  - **L1592–1597:** `marginMaintenance` with 4 aliases.

  - **L1598–1603:** `marginHedged` with 4 aliases.

  - **L1604–1609:** `marginHedgedUseLeg` reads boolean with 4 aliases.

  - **L1610–1611:** `swapLong` and `swapShort` with 2 aliases each.

  - **L1612–1617:** `swapMode` calls `readSwapMode` passing the currency context object built from `baseCurrency`, `marginCurrency`, `profitCurrency`, `depositCurrency` — this is where the currency-slot resolution from L1301–1309 is used.

  - **L1618:** `swapRolloverDay` calls `readSwapRolloverDay(records)`.

  - **L1619:** `swapRates` calls `buildSwapRates(records)`.

  - **L1620:** `commission` with 3 aliases (`commission`, `commission_per_lot`, `commissionPerLot`).

  - **L1621:** `tradingEnabled` uses the already-read boolean from L1403.

  - **L1622–1625:** `chartMode` with custom mode map: `0: 'By bid price'`, `1: 'By last price'`.

  - **L1626:** `tradeMode` uses the already-read value from L1394.

  - **L1627–1638:** `calculationMode` with 6 aliases and `CALCULATION_MODES` lookup table.

  - **L1639–1655:** `executionMode` with 6 aliases and custom map: `0: 'Request'`, `1: 'Instant'`, `2: 'Market'`, `3: 'Exchange'`.

  - **L1656–1660:** `gtcMode` (Good Till Cancel) with 4 aliases and map: `0: 'Good till cancelled'`, `1: 'Good till today including SL/TP'`, `2: 'Good till today excluding SL/TP'`.

  - **L1661–1672:** `fillingMode` — if `rawFillingMode` is `undefined`, returns `null`. Otherwise calls `decodeFlags` with bitmask values: `[1, 'Fill or Kill'], [2, 'Immediate or Cancel'], [4, 'Book or Cancel']` and `{ zeroLabel: null }`.

  - **L1673–1685:** `expirationMode` — similar bitmask decoding with values: `[1, 'GTC'], [2, 'Intraday'], [4, 'Specified time'], [8, 'Date']` and `{ allMask: 15 }`.

  - **L1686–1701:** `orderMode` — bitmask decoding with 7 values: Market(1), Limit(2), Stop(4), Stop limit(8), Stop Loss(16), Take Profit(32), Close By(64), and `{ allMask: 127 }`.

  - **L1702–1705:** Simple property assignments for `baseCurrency`, `profitCurrency`, `marginCurrency`, `depositCurrency` — already read above.

  - **L1706–1710:** `subscription` with 3 aliases.

  - **L1711–1716:** `ticksHistory` with 4 aliases.

  - **L1717–1722:** `liquidityRate` with 4 aliases.

  - **L1723:** `sessions` calls `buildSessions(records)`.

  - **L1724–1729:** `sessionTimeZone` with 4 aliases.

  - **L1730–1734:** `marginRates`, `marginRatesMode`, `marginRatesBasis`, `marginRatesCurrency`, `marginRatesAsOf` — all sourced from the pre-built `marginRateSection`.

  - **L1735–1736:** `startTime` — preserves the raw value if it's a `number` or `string`, otherwise `null`. This permissive typing allows both epoch timestamps and ISO date strings.

  - **L1737–1740:** `expirationTime` — same permissive pattern as `startTime`.

  - **L1741:** `faceValue` with 4 aliases.

  - **L1742–1747:** `accruedInterest` with 4 aliases.

  - **L1748–1751:** `optionMode` with 2 aliases and map: `0: 'European'`, `1: 'American'`.

  - **L1752:** `optionRight` with 2 aliases and map: `0: 'Call'`, `1: 'Put'`.

  - **L1753–1758:** `underlying` with 4 aliases — for options/futures, identifies the underlying instrument.

  - **L1759:** `optionStrike` with 2 aliases.

  - **L1760:** `commissionSchedules` calls `buildCommissionSchedules(records)`.

  - **L1761:** `marginSpreads` calls `buildMarginSpreads(records)`. This closes the snapshot object and the `buildSymbolSpecificationSnapshot` function.

  - **L1763:** Closes the return statement and function body.

  - **L1765–1773:** Comment on L1765–1766 explains `formatSpecNumber` formats plain decimals without thousands commas. L1767–1773: Accepts `number | null` and optional `maximumFractionDigits` (default 12). Returns `null` for null input. Uses `Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits })` for consistent decimal formatting.

  - **L1775–1788:** Comment on L1775–1776 explains this formats numbers with thousands commas. L1777–1788: `formatSpecGroupedNumber` accepts `number | null`, `minimumFractionDigits` (default 0), `maximumFractionDigits` (default 12). Uses `useGrouping: true` for comma separation. Used for large contract sizes and margin rate columns.

  - **L1790–1814:** Comment on L1790–1791 explains date formatting. L1792: `formatSpecDate` accepts `number | string | null`. L1793: Returns `null` for null or empty string. L1794–1798: If the value is a non-numeric string, attempts `Date.parse()`; if parsing fails, returns the raw string as-is (graceful degradation). L1797: Reassigns `value` to the parsed number. L1800–1801: Converts to `Number()` and returns `null` for non-finite or non-positive values. L1804: Implements the seconds-vs-milliseconds heuristic: values > 1e12 are treated as milliseconds, smaller positive values are multiplied by 1000 to convert from seconds. L1806–1813: Formats using `Intl.DateTimeFormat` with `en-US` locale, short month, 2-digit day, 24-hour clock.

  - **L1816–1831:** Comment on L1816–1817 explains spread formatting. L1818: `formatSpecSpread` takes a `SymbolSpecificationSnapshot`. L1819: Normalizes `spreadMode` by trimming, lowercasing, and replacing `_`/`-` with spaces. L1820–1825: If `spreadFloating` is true or normalized mode is `floating`/`variable`/`dynamic`, returns `'floating'`. L1827: If `spread` is not null, returns the formatted number. L1828: If `spreadFloating` is false or mode is `'fixed'`, returns `'fixed'`. L1830: Otherwise falls through to return the raw `spreadMode` string.

  - **L1833–1846:** Comment on L1833–1834 explains contract size formatting. L1835: `formatSpecContractSize` takes a snapshot. L1836: Returns `contractSizeDisplay` directly if present (broker-provided override). L1837: Returns `null` if `contractSize` is null. L1838: Formats the number with grouping. L1839–1841: Determines `forexUnit` — if `calculationMode` starts with "forex" (case-insensitive), uses `baseCurrency` as the unit suffix. L1843: Prefers `contractSizeUnit` over `forexUnit`. L1845: Returns `"<formatted size> <unit>"` or just the formatted number if no unit.

  - **L1848–1879:** Comment on L1848–1850 explains this strips volatile live quote fields. L1851: `getPublicSpecificationSource` takes `unknown` instrument. L1852: Returns the input as-is if it's not a non-null, non-array object. L1853–1857: Extracts `brokerSpec` from the instrument if it exists as a non-array object, otherwise uses the instrument directly. L1859: Creates a shallow copy via spread. L1860–1876: Deletes 14 volatile fields: `bid`, `ask`, `last`, `spread`, `open`, `high`, `low`, `close`, `volume`, `dailyChange`, `daily_change`, `time`, `timestamp`, `has_quote`, `hasQuote`. L1878: Returns the stripped specification object.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file operates purely on already-fetched broker specification data. The field names (e.g., `trade_tick_size`, `volume_min`) strongly suggest MetaTrader5 `Symbol` struct fields mapped to JSON, but no HTTP/WS calls are made here.

- **Strengths:**
  - **Exhaustive alias coverage (L1316–1332, L1403–1410, L1489–1500, L1554–1583):** The sheer breadth of key aliases ensures compatibility with MetaTrader5, cTrader, custom REST APIs, and various casing conventions (snake_case, camelCase, PascalCase).
  - **Defensive clamping on digits (L1487):** `Math.max(0, Math.min(12, Math.trunc(digits)))` prevents out-of-range precision values from breaking downstream formatting — a well-considered safety boundary.
  - **Separation of identity vs. authoritative records (L1391–1392, L1462–1469):** Using `identityRecords` (which includes fallback data) only for `description` and `pageUrl` prevents fallback metadata from contaminating trading-critical fields like margin rates or tick sizes.
  - **Bitmask decoding with explicit masks (L1661–1701):** The `decodeFlags` calls with explicit `allMask` values (15, 127) ensure correct decoding even when extra high bits are set by the broker.
  - **Seconds-vs-milliseconds heuristic (L1804):** The `1_000_000_000_000` threshold correctly handles both epoch seconds and milliseconds without requiring the caller to specify the unit.
  - **Graceful degradation in date parsing (L1794–1797):** Non-numeric strings that fail `Date.parse()` are returned as-is rather than throwing, preventing UI crashes on malformed data.
  - **Volatile field stripping (L1860–1876):** The comprehensive list of 14 deleted fields covers all common live quote properties, ensuring the fallback specification source is truly static.

- **Issues, Bugs & Risks:**
  - **Non-null assertion risk (L1337):** `WEEKDAYS.find(entry => entry.key === day)!.label` — the `!` assertion is safe only if `normalizeWeekday` guarantees the returned `day` always exists in `WEEKDAYS`. If `normalizeWeekday` could return a value not in the set, this would throw at runtime. This is a fragile implicit contract.
  - **`rawStartTime`/`rawExpirationTime` type narrowing (L1735–1740):** The check `typeof rawStartTime === 'number' || typeof rawStartTime === 'string'` preserves whatever type comes through without normalizing to a consistent type. If a boolean or object arrives, it silently becomes `null`, but a `string` that's not a valid date could propagate to `formatSpecDate` which would attempt `Date.parse()` on it.
  - **Shallow copy in `getPublicSpecificationSource` (L1859):** `{ ...(source as Record<string, unknown>) }` is a shallow copy. If any of the deleted fields are nested inside sub-objects, they won't be stripped. However, given the flat field names being deleted, this is likely acceptable.
  - **`volume` deletion ambiguity (L1869):** The `volume` field is deleted in `getPublicSpecificationSource`, but `volume` could also refer to `volumeLimit` or other volume-related specification fields in some broker payloads. If a broker uses `volume` as both a live tick volume and a contract volume limit alias, this could accidentally strip a specification field.
  - **No validation of `contractSize` numeric value (L1502–1507):** Unlike `digits` which is clamped, `contractSize` is passed through without range validation. A negative or zero contract size could propagate to downstream lot-size calculations.
  - **`decodeFlags` with `zeroLabel: null` (L1671):** If the raw filling mode value is `0`, `decodeFlags` returns `null` rather than a meaningful label. This means "no filling mode restrictions" becomes indistinguishable from "field not present" — a semantic loss.

- **Recommended Changes & Improvements:**
  - **L1337:** Replace the non-null assertion with a safe fallback: `WEEKDAYS.find(entry => entry.key === day)?.label ?? titleCase(day)` to eliminate the runtime crash risk if `normalizeWeekday` returns an unexpected value.
  - **L1735–1740:** Add explicit date normalization for `startTime`/`expirationTime` — if a string is received, parse it to a number at read time rather than deferring to `formatSpecDate`. This would make the snapshot's type contract more precise.
  - **L1661–1672:** Consider providing a `zeroLabel` like `'None'` or `'No restriction'` instead of `null` for filling mode `0`, to differentiate between "no data" and "explicitly no restriction."
  - **L1869:** Consider using a more specific field name for the volume deletion (e.g., only delete `volume` if the object also contains `bid` or `ask`, indicating it's a live quote object rather than a specification field).
  - **General:** Add unit tests for `formatSpecDate` with edge cases like epoch 0, negative timestamps, strings like `"not-a-date"`, and the boundary value at exactly `1_000_000_000_000`.


---
<!-- chunk:m14-c020 in=10036 out=5242 verified=true -->

## `src/features/specification/symbolSpecificationPresentation.ts` (Lines 1–650 of 651)

- **Purpose:** This file is the pure presentation and view-model layer for the Symbol Properties / Contract Specification screen (`SymbolPropertiesScreen` and `SymbolSpecificationSurface`) in the RTX5 mobile trading terminal. It transforms a raw `SymbolSpecificationSnapshot` (broker-provided instrument contract data) into a structured, institutional-grade presentation model consisting of: executive KPI cards, grouped display rows (contract, classification, execution, instrument extras), volume limits, overnight swap strips with triple-swap detection, commission schedules, margin rate tables with per-lot amounts, trading session schedules with today-highlight, section navigation items, and a formatted plain-text summary for native Share export.

- **Why We Use It:** This module serves as a deterministic, zero-dependency (on React Native) transformation layer so that every business rule—trade-access badge resolution, swap tone semantics, spread formatting, margin grouping, session rendering—is fully unit-testable under pure Node.js (`node:test`). This pattern separation allows React Native UI components (`SymbolPropertiesScreen`) to remain dumb renderers, delegating all formatting/derivation logic here. The callers are likely screen-level components and snapshot consumers.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–14:** File header comment block. Describes the file's purpose: pure presentation/view-model layer for `SymbolPropertiesScreen` and `SymbolSpecificationSurface`. Lists the output features: institutional sections, KPI cards, trade-access badges, swap rollover strips, margin rate cards, trading sessions, and plain-text share export. Explicitly notes zero React Native UI imports for pure Node testability.

  - **L16–31:** Imports from internal modules. `resolveSymbolDescription` from `../../utils/symbolDescription` provides instrument description resolution. From `./symbolSpecificationModel`, the file imports formatting utilities (`formatSpecContractSize`, `formatSpecDate`, `formatSpecGroupedNumber`, `formatSpecNumber`, `formatSpecSpread`), types (`DisplayRow`, `SymbolSpecificationCommissionSchedule`, `SymbolSpecificationMarginRate`, `SymbolSpecificationMarginSpread`, `SymbolSpecificationSession`, `SymbolSpecificationSnapshot`), and constants (`WEEKDAYS`, `WeekdayKey`). This establishes the dependency graph—pure data formatting helpers are separated from presentation logic.

  - **L33:** Defines `SemanticTone` as a union of `'default' | 'positive' | 'negative' | 'warning' | 'muted'`. This semantic coloring vocabulary is used throughout badges, KPI values, and swap indicators to provide visual tone mapping for institutional UX.

  - **L35–38:** Defines `TradeAccessBadge` as a `Readonly` type with `label: string` and `tone: SemanticTone`. Represents the semantic badge for trade access status (e.g., "Disabled", "Full access").

  - **L40–49:** Defines `ExecutiveKpiItem` as a `Readonly` type for KPI cards. Fields include an `id` union (`'contract' | 'volume' | 'spread' | 'swap'`), `label`, `value`, optional `secondaryValue`, optional `valueTone`/`secondaryTone`, optional `sublabel`, and `isDualSwap` flag. This models the 4 at-a-glance metrics at the top of the specification screen.

  - **L51–58:** Defines `SwapDayCell` as a `Readonly` type for each weekday's swap schedule cell. Contains `key: WeekdayKey`, `shortLabel`, `fullLabel`, `displayValue`, `isTriple` boolean, and `isMissing` boolean. Used in the weekly swap rollover strip visualization.

  - **L60–68:** Defines `FormattedMarginRateItem` as a `Readonly` type for margin rate display. Includes `key`, `label`, `range`, `initialRate`, `initialPerLot`, `maintenanceRate`, `maintenancePerLot`—all nullable strings. This models tiered margin rate data for the margin section.

  - **L70–80:** Defines `FormattedSessionDay` as a `Readonly` type for a single trading session day. Fields: `day: WeekdayKey`, `label`, `shortLabel`, `quotesText`, `tradeText`, `hasQuotes`, `hasTrade`, `isClosedDay`, `isToday`. This models the trading sessions schedule display with today-highlighting.

  - **L82–94:** Defines `SpecificationSectionId` as a union of 7 section identifiers (`'contract' | 'execution' | 'volume' | 'swaps' | 'commissions' | 'margin' | 'sessions'`) and `SpecificationSectionNavItem` with `id` and `label`. Used for quick-jump navigation between specification sections.

  - **L96–140:** Defines the main `SpecificationPresentationModel` as a `Readonly` type containing the complete structured output. Fields: `isTradeDisabled`, `tradeAccessBadge`, `pageUrl`, `displayDescription`, `kpis`, `contractRows`, `classificationRows`, `executionRows`, `instrumentExtraRows`, `volume` (with min/max/step/limit), `swaps` (with mode, long/short swap strings, tones, triple swap day, days array), `commissions` (schedules, flat commission, hasContent flag), `margin` (summary rows, formatted rates, meta, asOf, spreads, hasContent flag), `sessions` (timeZone, hasAnySchedule, days), `navItems`. This is the aggregate return type of `buildSpecificationPresentation`.

  - **L142–150:** Defines `SHORT_DAY_LABELS` as a `Readonly<Record<WeekdayKey, string>>` constant mapping all 7 weekday keys to abbreviated labels (Sun, Mon, Tue, Wed, Thu, Fri, Sat). Used for compact session day display in the sessions section.

  - **L152–160:** Defines `JS_DAY_TO_WEEKDAY` as a `readonly WeekdayKey[]` array mapping JavaScript `Date.getDay()` indices (0–6) to corresponding `WeekdayKey` values (sunday through saturday). Used to determine "today" for session highlighting by converting `nowDate.getDay()` to the internal weekday key.

  - **L162–171:** `safeSpecificationWebUrl(value)` function. Validates a broker info URL to ensure it uses `http:` or `https:` protocol only (rejects `javascript:`, `data:`, etc.). Returns `null` for falsy input or invalid URLs via `new URL()` try/catch. This is a security guard preventing XSS-style URLs in the specification page link.

  - **L173–182:** `formatDisplaySpread(snapshot)` function. Capitalizes spread display labels: maps "floating" → "Floating", "fixed" → "Fixed", appends "pts" to numeric-only spread values (e.g., "1.5" → "1.5 pts"). Returns `null` if `formatSpecSpread` returns nothing. Uses regex `/^\d+(?:\.\d+)?$/` to detect plain numeric strings.

  - **L184–211:** `resolveTradeAccessBadge(tradeMode, tradingEnabled)` function. Resolves a semantic badge for trade access status based on broker contract rules. If `tradeMode` is provided and normalizes to: contains "disabled"/"no" → negative tone; contains "close"/"long only"/"short only" → warning tone; contains "full"/"enabled"/"open" → positive tone; otherwise → default tone. Falls back to `tradingEnabled` boolean: `false` → "Disabled" negative; `true` → "Full access" positive; `null` → `null` badge. The non-null assertion (`tradeMode!`) at L192/L194/L197/L200 is safe because the `normalized` check at L190 guarantees `tradeMode` is truthy.

  - **L213–216:** `resolveSwapTone(value)` const arrow function. Returns `'default'` if value is null, not finite, or zero; `'positive'` if value > 0; `'negative'` if value < 0. Used for semantic coloring of swap values.

  - **L218–223:** `formatSignedSwap(value)` const arrow function. Returns `'—'` for null/non-finite values or if `formatSpecNumber` returns empty. Otherwise prepends `'+'` for positive values that don't already start with `'+'`, ensuring explicit positive sign display for institutional swap formatting.

  - **L225–231:** `formatMarginHeadingToken(value)` const arrow function. Transforms camelCase/snake_case strings into Title Case: inserts space before uppercase letters following lowercase/digits (`([a-z0-9])([A-Z])` → `$1 $2`), replaces `_`/`-` with spaces, collapses whitespace, trims, and capitalizes the first character. Used for margin metadata labels.

  - **L233–237:** `formatCompactRate(value)` const arrow function. Returns `null` for null/non-finite values. Calls `formatSpecGroupedNumber(value, 2, 6)` to trim trailing zeros beyond 4 decimals, producing compact rate displays like "1.00" or "0.005". The inline comment explains the trailing-zero trimming rationale.

  - **L239–250:** `formatPerLotAmount(value, rowCurrency, headerCurrency, approximate)` const arrow function. Returns `null` for null/non-finite values. Formats value to 2 decimal places, resolves currency from `rowCurrency ?? headerCurrency ?? null`, and prepends `~` for approximate amounts and appends currency code. Used for margin per-lot amount display.

  - **L252–253:** `formatSessionRangeList(ranges)` const arrow function. Maps session time range strings, replacing hyphens (`-`) with en-dashes (`–`) with surrounding spaces, and joins multiple ranges with newlines. Used for session quotes/trade display formatting.

  - **L255–256:** `keepPopulatedRows(rows)` const arrow function. Filters `DisplayRow[]` to retain only rows where `value` is non-null and non-empty after trimming. Used to eliminate "dash spam" from display sections.

  - **L258–327:** `buildExecutiveKpiMetrics(snapshot, isTradeDisabled)` exported function. Constructs 4 executive KPI cards. L265: Formats contract size. L266: Resolves contract sublabel from `calculationMode` or `baseCurrency` fallback. L268–277: Calculates volume range string conditionally (disabled trades show null volumes), builds min–max range string or fallbacks. L278: Volume sublabel uses step volume. L280–285: Spread/precision display—prefers spread display, falls back to digits, then stops level, then "Precision". L287–304: Conditional swap vs execution KPI—shows swap L/S with dual swap layout if swap data exists, otherwise shows execution mode/gtcMode/chartMode. L306–327: Returns the 4 KPI items array: contract, volume range, spread/precision, swap/execution.

  - **L329–336:** `buildSpecificationPresentation(symbol, snapshot, nowDate)` exported function signature. Main entry point for building the complete presentation model. Takes `symbol`, `snapshot`, and optional `nowDate` (defaults to `new Date()`).

  - **L338–341:** Derives `isTradeDisabled` from tradeMode, resolves `tradeAccessBadge`, sanitizes `pageUrl`, and resolves `displayDescription`. L341 uses `resolveSymbolDescription` which presumably falls back through multiple description sources.

  - **L343:** Calls `buildExecutiveKpiMetrics` to build KPI array.

  - **L345–374:** Section 1: Core Contract & Pricing rows. L345 comment explains "always display core fields with '—' when omitted; omit specialized absent fields". L346–374: `contractRows` built via `keepPopulatedRows` with: contract size, digits, spread, stops level, freeze level (omitted if null), tick size, tick value, calculation mode, chart mode, margin currency, profit currency, and base currency (only shown if different from margin currency—deduplication logic at L369).

  - **L376–392:** Classification rows. L376 comment explains "shown only when broker supplies real values (zero dash spam)". Fields: ISIN, CFI, Exchange, Category, Sector, Industry, Country, Subscription, Ticks history, Liquidity rate (formatted with 3 decimal precision). All optional—filtered by `keepPopulatedRows`.

  - **L394–407:** Section 2: Execution & Order Routing rows. L394 comment explains "masked to '—' when trade-disabled". Fields: Trade mode (with negative tone when disabled), Execution mode, GTC mode, Filling mode, Expiration mode, Orders mode—all conditionally masked to null (→ `'—'`) when trade-disabled.

  - **L409–419:** Instrument extra rows. L409 comment explains "hidden unless supplied by broker". Fields: First trade, Last trade, Underlying, Option type, Option exercise, Strike price, Face value, Accrued interest—all filtered by `keepPopulatedRows`.

  - **L421–427:** Section 3: Volume & Lot Limits. Creates `volume` object with `minVolume`, `stepVolume`, `maxVolume`, `volumeLimit`—all conditionally masked to null when trade-disabled, falling back to `'—'`.

  - **L429–470:** Section 4: Overnight Swaps & Weekly Rollover Schedule. L430–434: Detects weekend swap rates; if weekend swaps exist, includes all 7 weekdays; otherwise filters out Sunday/Saturday. L436: Initializes `detectedTripleDay` from `swapRolloverDay`. L437–460: Maps `activeSwapWeekdays` to `SwapDayCell[]`—detects triple swaps (numeric ≥ 3), sets first detected triple day, formats numeric values with `×` suffix, string values as-is, missing values as `'—'`. L462–470: Assembles `swaps` object with swapMode, formatted long/short swap strings, resolved tones, tripleSwapDay, and days array.

  - **L472–481:** Section 5: Commissions. L473–476: Flat commission shown only when no schedules exist and commission is non-null. L477–481: `commissions` object with schedules, flatCommission, and `hasContent` flag.

  - **L483–535:** Section 6: Margin & Collateral. L484–487: Hedged margin display—uses "Larger leg" for hedged-use-leg boolean, otherwise formatted number. L489–494: Summary rows (initial, maintenance, hedged, margin rate) filtered by `keepPopulatedRows`. L496–516: `formattedMarginRates` maps each rate to `FormattedMarginRateItem` with compact rate formatting and per-lot amounts including currency. L518–523: Margin meta parts assembled from mode, basis, and uppercase currency. L525–535: `margin` object assembled with summary rows, rates, meta string, asOf date, spreads, and `hasContent` check.

  - **L537–565:** Section 7: Trading Sessions. L538: Resolves `todayKey` from `nowDate.getDay()` using `JS_DAY_TO_WEEKDAY` lookup. L539–541: `hasAnySchedule` checks if any session has quotes or trade times. L543–559: Maps sessions to `FormattedSessionDay[]`—computes hasQuotes, hasTrade, isClosedDay, and isToday flags. L552–553: Uses "Closed" text for closed days when any schedule exists, `'—'` otherwise. L561–565: Assembles `sessions` object.

  - **L567–576:** Quick-jump navigation bar items. L568 comment explains "only include sections that render content". Includes: contract, execution, volume, swaps, conditionally commissions (if `hasContent`), conditionally margin (if `hasContent`), and sessions. Uses spread operator with conditional arrays for optional sections.

  - **L578–595:** Returns the complete `SpecificationPresentationModel` with all assembled sections and navigation items.

  - **L597–606:** `formatSpecificationShareText` exported function signature. L597–600 JSDoc: formats institutional plain-text Contract Specification for native iOS/Android Share export. Parameters: `symbol`, `instrumentName`, `descriptor`, `snapshot`.

  - **L607–624:** Builds share text lines array. L607: Calls `buildSpecificationPresentation` internally. L608–624: Assembles header line (`symbol — instrumentName`), optional descriptor, "Contract Overview" section header, contract rows (filtered to exclude `'—'` values), "Volume & Execution" header, volume range line, and execution rows (filtered to exclude `'—'` values).

  - **L626–635:** Conditional swaps section. L626: Only includes swap section if long or short swap is not `'—'`. L627–634: Pushes swap long/short, optional swap type, and optional triple swap day.

  - **L637–647:** Conditional sessions section. L637: Only includes sessions if `hasAnySchedule`. L638–646: Pushes "Trading Sessions" header with optional timezone, then maps each day to bullet format—closed days show "Closed", active days show trade text with newlines replaced by commas.

  - **L649:** Returns joined and trimmed lines as the final share text string.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation/view-model transformation layer with no network calls, WebSocket connections, or backend protocol interactions. It consumes `SymbolSpecificationSnapshot` data structures presumably populated by upstream data layers.

- **Strengths:**
  - **L12–13:** Zero React Native imports—enables deterministic pure Node.js unit testing, a significant architectural strength for CI/CD reliability.
  - **L162–171:** `safeSpecificationWebUrl` implements URL scheme validation to prevent XSS via `javascript:` or `data:` protocol injection in broker-provided URLs.
  - **L184–211:** `resolveTradeAccessBadge` provides a clear, multi-strategy trade access resolution with prioritized branching logic (tradeMode first, then tradingEnabled fallback).
  - **L213–216:** `resolveSwapTone` correctly handles edge cases (null, non-finite, zero) before resolving semantic tone.
  - **L255–256:** `keepPopulatedRows` eliminates "dash spam" by filtering out null/empty values, keeping the UI clean.
  - **L338–341:** Clean separation of concerns—each presentation concern is extracted into focused helper functions.
  - **L429–434:** Weekend swap detection logic gracefully handles instruments that trade on weekends by conditionally including/excluding Sunday/Saturday.
  - **L436–460:** Triple swap detection is robust—handles both numeric and string representations of swap rates.
  - **L567–576:** Conditional nav items prevent rendering empty sections in the UI, improving user experience.
  - **L597–649:** Share text formatting is well-structured with proper section headers and conditional inclusion of optional sections.

- **Issues, Bugs & Risks:**
  - **L180:** The regex `/^\d+(?:\.\d+)?$/` does not handle negative spreads (e.g., negative values shouldn't occur but could in edge cases) or scientific notation, though this is likely safe given domain constraints.
  - **L192, 194, 197, 200:** Non-null assertions (`tradeMode!`) are used after the `normalized` check at L190. While logically safe (if `normalized` is truthy, `tradeMode` must be non-null), TypeScript's type narrowing may not always be perfect here—a more defensive approach could use `tradeMode?.trim()` explicitly.
  - **L302:** `(isTradeDisabled ? null : snapshot.executionMode) ?? '—'` — when `isTradeDisabled` is true, this evaluates to `null ?? '—'` = `'—'`. This is correct but relies on the `??` operator behavior with nullish coalescing, which is clear but worth noting.
  - **L438–439:** `Number(raw)` conversion for string swap rates could produce `NaN` for non-numeric strings, which is handled at L440 but may silently hide data quality issues in broker-provided swap rates.
  - **L538:** `JS_DAY_TO_WEEKDAY[nowDate.getDay()] ?? 'monday'` — the `?? 'monday'` fallback is unnecessary since `getDay()` always returns 0–6 and the array has 7 elements. This is a minor dead code path.
  - **L607:** `buildSpecificationPresentation` is called internally within `formatSpecificationShareText` without passing `nowDate`, so sessions will always use the current system time at call time, not a controlled test time. This could make unit testing of share text less deterministic if sessions are time-dependent.
  - **L614:** The filter `r.value !== '—'` may inadvertently exclude legitimate values that happen to be the em-dash character, though this is extremely unlikely in practice for institutional contract data.

- **Recommended Changes & Improvements:**
  - **L302, 303:** Consider using explicit conditional expressions instead of `??` chains with ternary for clarity: `(isTradeDisabled ? null : (snapshot.executionMode ?? '—'))` — this makes the precedence clearer (the current form `((isTradeDisabled ? null : snapshot.executionMode) ?? '—')` could be ambiguous).
  - **L438–439:** Add logging or a diagnostic mechanism for non-numeric string swap rates to catch broker data quality issues early.
  - **L538:** Remove the unnecessary `?? 'monday'` fallback since the array lookup is guaranteed to succeed for valid `getDay()` values (0–6).
  - **L607:** Accept an optional `nowDate` parameter in `formatSpecificationShareText` to enable deterministic unit testing of session-dependent share text output.
  - **General:** Consider adding JSDoc comments to the exported types (`SemanticTone`, `TradeAccessBadge`, `ExecutiveKpiItem`, etc.) to document their semantic meaning for consumers, especially the tone semantics (when to use `'warning'` vs `'negative'`).
  - **L213–216:** Consider whether `resolveSwapTone` should treat `NaN` and `Infinity` differently from `null`—currently both map to `'default'`, but these represent different data quality issues (missing data vs. invalid data).


---
<!-- chunk:m14-c021 in=5774 out=5189 verified=true -->

## `src/features/specification/symbolSpecificationPresentation.ts` (Lines 651–651 of 651)
- **Purpose:** This file segment is empty (contains only a blank line at line 651). It represents the trailing line of the file, likely after a closing brace or final export. No functional content is present in this slice.
- **Why We Use It:** This is a terminal/empty line at the end of the source file. It carries no semantic meaning and serves only as file-termination whitespace.
- **Line-by-Line & Comment Walkthrough:**
  - **L651:** Empty line. No code, no comment. This is the final line of the file and contributes no logic or data.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** None observed in this slice.
- **Issues, Bugs & Risks:** None observed in this slice — the line is empty and carries no logic.
- **Recommended Changes & Improvements:** No changes needed for an empty terminal line.

---

## `src/features/specification/useSymbolSpecification.ts` (Lines 1–388 of 388)
- **Purpose:** This file defines the `useSymbolSpecification` React hook and its companion `prefetchSymbolSpecification` utility function. Both work together to load, cache, deduplicate, and revalidate the full contract/instrument specification (contract size, spread, margin rates, swap rates, commission tiers, trading hours) for a given trading symbol. The hook is session-isolated per broker+account, supports synchronous cache-hit rendering (zero spinner on revisit), background revalidation of stale entries, and graceful fallback to public catalog metadata for guests.
- **Why We Use It:** This is the primary data-loading abstraction for the Specification/Properties screen in the mobile trading terminal. It is consumed by specification UI panels and detail popups. The prefetch function is called from the Quotes sheet settle handler and the Properties tap handler to warm the cache before the user navigates, making the spec screen feel instant. The caching strategy is critical for performance because specification data is fetched over TCP from the broker backend and is expensive to re-request.
- **Line-by-Line & Comment Walkthrough:**

  - **L1–20:** The file-level header comment block. Documents the file's purpose: provides `useSymbolSpecification` hook and `prefetchSymbolSpecification` background prefetcher. Lines 10–19 explain the three key design pillars: (1) session-isolated cache keyed by `brokerId:accountLogin:epoch:nonce` so data never leaks across accounts, (2) deduplication of concurrent requests via an in-flight map so rapid taps join the existing network request, and (3) silent background revalidation without loading spinners on stale cache hits. These comments serve as architectural documentation for the module.

  - **L22–31:** Import block. Imports `useCallback`, `useEffect`, `useMemo`, `useState` from React (L22). Imports `getInstrumentSpecification` from the API layer (L23) — the actual network call to fetch instrument spec. Imports `getCachedInstrumentMeta` (L24) for fallback metadata. Imports `useActiveBrokerQuerySession` (L25) for the authenticated query scope. Imports `getActiveBrokerSession` and `subscribeActiveBrokerSession` (L26–29) for broker session lifecycle management. Imports `useUserPreferences` (L30) for auth state. Imports `getPublicSpecificationSource` from `symbolSpecificationModel` (L31) for sanitizing fallback data.

  - **L34:** Exports the `SpecificationRequestStatus` union type: `'idle' | 'loading' | 'ready' | 'unavailable' | 'error'`. This type describes the full lifecycle of a specification lookup. `'idle'` means no symbol requested, `'loading'` means a fetch is in progress, `'ready'` means data is available, `'unavailable'` means the server returned null (symbol not found), and `'error'` means a network/exception failure.

  - **L37–44:** Defines `UseSymbolSpecificationResult` interface. Contains `symbol` (the normalized symbol string), `instrument` (the authoritative spec or undefined), `fallbackInstrument` (sanitized public catalog data for fallback rendering), `requestStatus` (the lifecycle status), `requestKey` (the composite cache key for debugging), and `retry` (a callback to force a re-fetch). This is the return type of the hook.

  - **L46–51:** Defines `CachedSpecificationEntry` as a `Readonly` type with fields: `scopeKey` (the broker+account namespace), `symbol` (normalized trading symbol), `instrument` (the raw spec data as `Record<string, unknown>`), and `fetchedAt` (timestamp for TTL calculations). This is the internal cache entry shape.

  - **L53–55:** Cache configuration constants. `MAX_SPEC_CACHE_ENTRIES = 64` (L53) caps memory usage. `SPEC_FRESH_TTL_MS = 60_000` (L54) is 60 seconds — entries younger than this are considered fresh and skip re-fetching. `SPEC_STALE_MAX_MS = 10 * 60_000` (L55) is 10 minutes — entries older than this are considered expired and evicted entirely.

  - **L57–58:** Module-level singleton caches. `specificationCache` is a `Map<string, CachedSpecificationEntry>` keyed by `scopeKey\0symbol`. `inFlightSpecifications` is a `Map<string, Promise<...>>` for deduplicating concurrent identical requests. Both are module-scoped, meaning they persist across component mounts/unmounts within a single app session.

  - **L60–74:** Subscribes to `activeBrokerSession` events (L61). When the active broker session changes (e.g., user switches broker or account), the callback checks if the new scope key exists (L62). If no active session (`!nextScope`), it clears both caches entirely (L64–65) — a safety measure for logout/account-switch. If a new scope exists (L68–73), it iterates over all cache entries and deletes any whose `scopeKey` doesn't match the new session's `cacheNamespace`, preventing cross-account data leakage. This is critical for multi-account trading security.

  - **L76–88:** `buildScopeKey` function. Accepts `cacheNamespace`, `brokerId`, `brokerServerUrl`, and `accountLogin`. If `cacheNamespace` is provided (L82), it is returned directly as the key — this is the preferred path using the broker session's composite namespace. Otherwise (L83–87), it falls back to a composite key built from `brokerId`, `brokerServerUrl`, and `accountLogin` joined by `|` delimiters, with `'default'`/`'guest'` fallbacks for null values. This ensures every (broker, server, account) combination gets a unique cache namespace.

  - **L90–99:** `getCachedSpecification` function. Takes a `requestKey`, returns the cache entry or null. If `requestKey` is falsy (L91), returns null immediately. Looks up the entry in `specificationCache` (L92). If the entry's age exceeds `SPEC_STALE_MAX_MS` (10 minutes) (L94), it evicts the entry (L95) and returns null (L96) — this is a hard expiration for entries that are too old to trust even for background revalidation. Otherwise returns the entry (L98).

  - **L101–124:** `writeCachedSpecification` function. Writes a new entry to `specificationCache`. Lines 107–112 implement a simple FIFO eviction: if the cache is at `MAX_SPEC_CACHE_ENTRIES` (64) and doesn't already contain the `requestKey`, it deletes the oldest key (first key in Map iteration order, which is insertion order in JS Maps). Lines 114–119 create the cache entry with all required fields. Lines 121–122 delete then re-set the key to ensure it moves to the end of the Map's iteration order (LRU-like behavior for eviction purposes). Returns the entry for caller convenience.

  - **L126–156:** `fetchAndCacheSpecification` function. Core deduplication and fetch logic. Lines 132–135 check if an identical request is already in-flight via `inFlightSpecifications` — if so, returns the existing promise, achieving request deduplication. Lines 137–146 call `getInstrumentSpecification(normalizedSymbol, accountLogin)` and on success, verify the broker session hasn't changed between request start and response (L141–144) — this is a race condition guard: if the user switched accounts during the fetch, the result is not cached under the old scope. Lines 148–151 use `.finally()` to clean up the in-flight map, but only if the stored promise is the same reference (L149) — this prevents a stale `.finally()` from deleting a newer in-flight entry. Line 154 stores the promise in `inFlightSpecifications` and returns it.

  - **L158–188:** `prefetchSymbolSpecification` exported function. Documented as a "quiet warm" of the specification cache, called when the Quotes sheet settles or Properties is tapped. Line 164 normalizes the symbol. Line 165 returns early if empty. Lines 167–171 check authentication state from Zustand stores (`useUserPreferences.getState()` and `getActiveBrokerSession()`); if not authenticated, returns immediately (no-op for guests). Lines 173–178 build the scope key. Line 179 constructs the request key using a null byte (`\u0000`) separator to prevent key collisions between scope and symbol. Lines 180–183 check if a fresh cache entry exists (within `SPEC_FRESH_TTL_MS`); if so, returns early — this is the "zero network on fresh hit" optimization. Lines 185–187 fire-and-forget the fetch with `.catch(() => undefined)` to suppress errors silently.

  - **L190–197:** `useSymbolSpecification` hook signature. Takes `symbol` (the trading symbol), `active` (boolean to enable/disable the effect), and `catalogFallback` (optional fallback data). Returns `UseSymbolSpecificationResult`.

  - **L198–206:** Hook state extraction. Line 198 normalizes the symbol. Lines 199–203 read user preferences via Zustand selectors: `isLoggedIn`, `brokerId`, `brokerServerUrl`, and `accountDetails?.id`. Line 203 uses `useActiveBrokerQuerySession()` for the authenticated query scope. Line 205 derives `accountLogin` with fallback to the active account. Line 206 computes `isAuthenticated` requiring all three: logged in, session exists, and accountLogin is truthy.

  - **L210–218:** Computes `brokerAccountScopeKey` via `useMemo` (L210–213) using `buildScopeKey` with the same inputs as the prefetch function. Lines 216–218 compute `targetRequestKey` by concatenating the scope key and normalized symbol with a null byte separator, or null if the symbol is empty.

  - **L220–221:** Synchronous cache lookup (L221). If authenticated, calls `getCachedSpecification(targetRequestKey)` to get any pre-warmed cache entry. This is the key to "Frame 1" rendering — the cache hit happens synchronously during the initial render, before any `useEffect` fires.

  - **L223–235:** `refreshedSpecification` state. Initialized lazily (L227–234): if a synchronous cache hit exists, the initial state is populated from the cache entry; otherwise null. This state holds the most recently fetched (or cache-served) specification data that may be revalidated in the background.

  - **L237–242:** `specificationRequestStatus` state initialized to `'ready'` if cache hit, `'idle'` otherwise (L237–238). `specificationRequestKey` initialized to the target key if cache hit, null otherwise (L239–241). `retryNonce` initialized to 0 (L242) — used to trigger re-fetches via the `retry` callback.

  - **L244–246:** `retry` callback. Increments `retryNonce`, which triggers the `useEffect` dependency array to re-run, effectively forcing a new fetch cycle.

  - **L249–322:** The main `useEffect` for fetching/revalidating the specification. Lines 250–252 return early if not active or symbol is empty. Line 254 builds the request key. Lines 257–263 handle the guest path: sets status to `'ready'` immediately with no network call, using fallback data only. Lines 265–288 handle the authenticated path: if a cache entry exists and `retryNonce === 0` (L266), it sets the state from cache and checks freshness — if fresh enough (within `SPEC_FRESH_TTL_MS`), returns early (L276–278) skipping network entirely. If the entry is stale, it falls through to the fetch. Lines 279–288 handle the case where no cache entry exists: clears previous state (with scope/symbol guard at L282–284 to avoid clearing data for the same symbol/scope) and sets status to `'loading'`. Lines 292–317 perform the actual fetch via `fetchAndCacheSpecification`: the `.then()` handler (L293–309) checks `cancelled` flag, sets state, and handles null instrument (L296–300) by setting `'unavailable'` only if there's no cached fallback. The `.catch()` handler (L311–317) sets `'error'` only if there's no cached fallback. Lines 319–321 return a cleanup function that sets `cancelled = true`.

  - **L324–333:** `fallbackSource` memo. Attempts to get cached instrument meta from the `instrumentMeta` API (L328) scoped by `session?.cacheNamespace`. Falls back to `catalogFallback` prop if no cached meta exists (L331). Sanitizes the result through `getPublicSpecificationSource` (L332) to strip volatile live bid/ask fields, leaving only contract identity metadata. This is used for guest users and as a fallback when the authenticated spec is unavailable.

  - **L335–347:** Computed `resolvedStatus`. Lines 336–337 determine `isCurrentScopeMatch`: true if the `targetRequestKey` exists AND either the synchronous cache hit exists OR the `specificationRequestKey` matches the target key. Lines 339–347 resolve the final status with a cascading ternary: no symbol → `'idle'`, not authenticated → `'ready'` (uses fallback), cache hit → `'ready'`, scope mismatch without cache → `'loading'`, otherwise uses the internal `specificationRequestStatus`. This logic prevents stale data from a previous scope leaking into the current scope's status.

  - **L349–377:** `authoritativeInstrument` memo. Lines 352–355 return `undefined` for empty symbol, or `fallbackSource` for unauthenticated users. Lines 357–363 return `refreshedSpecification.instrument` if the scope key and symbol match the current context — this is the primary data path for authenticated users. Lines 365–367 fall back to `syncCachedEntry.instrument` if the refreshed state doesn't match but the sync cache does. Lines 369–370 return undefined as a last resort. The dependency array (L370–377) includes all inputs to ensure correct memoization.

  - **L379–387:** Return object. Assembles the `UseSymbolSpecificationResult` with `symbol`, `instrument` (authoritative), `fallbackInstrument`, `requestStatus` (resolved), `requestKey`, and `retry` callback. This is consumed by specification UI components.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - The actual HTTP/TCP call is delegated to `getInstrumentSpecification(normalizedSymbol, accountLogin)` (L137) from `../../api/specification`. The endpoint URL, method, headers, and response schema are not visible in this file slice — they are encapsulated in the API module.
  - `getCachedInstrumentMeta(normalizedSymbol, session?.cacheNamespace)` (L328) is called from `../../api/instrumentMeta` for fallback metadata.
  - No WebSocket events, Binary TCP opcodes, timeouts, or retry counts are defined in this file — those are handled by the underlying API layer.
  - The request key format is `${scopeKey}\u0000${normalizedSymbol}` (L179, L217, L254) using a null byte as delimiter.

- **Strengths:**
  1. **Session isolation (L60–74):** The `subscribeActiveBrokerSession` handler ensures cache entries from previous broker/account sessions are purged immediately on session change, preventing cross-account data leakage — a critical security feature for a multi-account trading app.
  2. **Request deduplication (L132–135):** The in-flight map prevents redundant network calls when multiple components or rapid taps trigger the same specification fetch simultaneously.
  3. **Race condition guard (L141–144):** Verifies the broker session hasn't changed between request initiation and response, preventing stale data from a previous account being cached under the new account's scope.
  4. **LRU-like eviction (L107–112, L121–122):** The delete-then-set pattern in `writeCachedSpecification` ensures the most recently accessed entries survive eviction, bounding memory at 64 entries.
  5. **Synchronous cache hit (L221, L228–234):** The `syncCachedEntry` lookup during initial render enables Frame-1 painting without a loading spinner, providing an instant UX for revisited symbols.
  6. **Graceful degradation (L257–263, L339–347, L353–355):** Guests and unauthenticated users receive sanitized public fallback data instead of errors, with clear status semantics.
  7. **Cancellation pattern (L290, L294, L319–321):** The `cancelled` flag prevents state updates after unmount or dependency changes, avoiding memory leaks and stale state writes.
  8. **Null byte delimiter (L179, L217):** Using `\u0000` as the separator between scope and symbol prevents key collision attacks where a crafted symbol could match a different scope|symbol combination.

- **Issues, Bugs & Risks:**
  1. **Potential race in cache eviction (L108):** `specificationCache.keys().next().value` can return `undefined` in TypeScript strict mode if the Map is empty, though the guard on L107 (`size >= MAX_SPEC_CACHE_ENTRIES`) prevents the code path from executing on an empty Map. However, if `MAX_SPEC_CACHE_ENTRIES` were ever set to 0, `undefined` would be passed to `delete()`. Low risk in practice.
  2. **No exponential backoff on error (L311–317):** The error handler sets `'error'` status but the `retry` callback simply increments a nonce. If the network is flaky, users could trigger rapid successive retries with no backoff. The `retryNonce` mechanism provides manual retry but no automatic exponential backoff for transient failures.
  3. **Module-level side effect (L61–74):** The `subscribeActiveBrokerSession` call at module scope creates a subscription that is never unsubscribed. If this module is hot-reloaded in development, multiple subscriptions could accumulate, potentially causing memory leaks or redundant cache clearing. In production (single bundle load), this is not a concern.
  4. **`instrument` type is `unknown` (L39, L49):** The `instrument` field in both the result interface and cache entry is typed as `unknown` or `Record<string, unknown>`. This provides zero type safety for consumers — any property access requires runtime checks or type assertions, increasing the risk of runtime errors if the backend response schema changes.
  5. **Missing `instrumentMeta` dependency (L326–333):** The `fallbackSource` memo depends on `getCachedInstrumentMeta` which is called outside React's reactive system. If the instrument meta cache updates, this memo won't re-execute unless one of its explicit dependencies (`catalogFallback`, `normalizedSymbol`, `session?.cacheNamespace`) changes. This could serve stale fallback data.
  6. **`retryNonce` is never reset (L242):** When the symbol or scope changes, the effect re-runs with the old `retryNonce` value. If `retryNonce` was incremented to, say, 3, and then the symbol changes, the effect at L266 checks `retryNonce === 0` which would be false, potentially re-fetching even for a fresh cache hit on the new symbol. The `retryNonce` should be reset when the symbol or scope changes.

- **Recommended Changes & Improvements:**
  1. **Type the instrument data:** Replace `unknown` / `Record<string, unknown>` with a concrete `InstrumentSpecification` interface derived from the backend response contract. This would catch schema mismatches at compile time.
  2. **Reset `retryNonce` on symbol/scope change:** Add a `useEffect` or derive `retryNonce` from a combined dependency so that navigating to a new symbol resets the retry counter to 0, allowing fresh cache hits to render without an extra fetch.
  3. **Add exponential backoff for automatic retries:** Consider adding a retry mechanism with exponential backoff and a maximum retry count (e.g., 3 retries with 1s, 2s, 4s delays) for transient network errors, while keeping the manual `retry` callback for user-initiated retries.
  4. **Unsubscribe the broker session listener on module teardown:** If the module could be reloaded (e.g., in development with HMR), store the unsubscribe function returned by `subscribeActiveBrokerSession` and call it before re-subscribing. Alternatively, guard against double-subscription with a flag.
  5. **Consider using a proper LRU cache library:** The hand-rolled FIFO eviction (L107–112) is simple but doesn't truly implement LRU since it doesn't promote entries on read (only on write). A library like `lru-cache` would provide correct LRU semantics with less code.
  6. **Add logging/telemetry:** Insert debug-level logging for cache hits, misses, evictions, and deduplication joins to aid in diagnosing specification loading issues in production.
