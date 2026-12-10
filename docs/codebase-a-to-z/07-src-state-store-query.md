# State Providers, Persistence Stores & TanStack Query (src/state/, src/store/, src/query/)

- **Module ID:** `m07` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `71` files · `21,511` lines · `837.8 KB` · `41` chunks
- **Qwen 4 Tokens Used:** `554,444` (Input: `336,066`, Output: `218,378`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m07-c001 in=8969 out=7203 verified=true -->

## `src/query/account.ts` (Lines 1–127 of 127)

- **Purpose:** This file provides the `useAccountSummary` TanStack Query hook, which fetches and polls the active trading account's summary and financial metrics (balance, equity, margin, free margin, margin level, profit/loss) scoped to the current broker session. It powers the Account Summary header, metric readouts on the Trade screen, History tab summary footer, and account overview cards in the RTX5 mobile app.

- **Why We Use It:** This hook is central to the trading dashboard's real-time financial data display. Traders need continuously updated balance, equity, and margin data to make informed decisions. It uses TanStack Query's polling mechanism to keep data fresh without manual refresh. Session-scoped cache namespacing prevents data leakage between broker sessions. The `hasPendingMarketOrders()` and `hasProtectedPositionsMutation()` guards prevent polling contention during active trade bursts, which is critical for a trading application where network congestion during order execution could cause slippage or missed fills.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L13:** File header comment block documenting the file's purpose (TanStack Query hook for account summary), its UI consumers (Trade screen, History tab, account overview cards), and key behaviors (2-second polling, stale metric preservation).
  - **L16–L17:** Imports `useQuery` and `useQueryClient` from `@tanstack/react-query` — the core TanStack Query primitives for query execution and cache access.
  - **L19–L20:** Imports `getAccountSummaryWithMetrics` (the underlying API fetcher) and `AccountSummary` (the TypeScript type for account data) from `../api/account`.
  - **L22–L24:** Imports `hasPendingMarketOrders` from `../api/orders/marketOrderInFlight` and `hasProtectedPositionsMutation` from `../state/positionsMutationBarrier` — these are burst-detection guards to prevent polling contention during active trade execution.
  - **L26–L31:** Imports session-scoping helpers: `getSessionQueryCacheNamespace`, `runSessionBoundQuery`, and `useActiveBrokerQuerySession` from `./authenticatedQueryScope` — these ensure account data never leaks across broker sessions.
  - **L33–L34:** Exports `ACCOUNT_SUMMARY_KEY = 'accountSummary'` as the root cache key identifier for account summary entries.
  - **L36–L40:** Exports `getAccountSummaryQueryKey()` — a factory function that builds a session-scoped query key tuple `[ACCOUNT_SUMMARY_KEY, cacheNamespace, login]` with `as const` for type safety. The `login` parameter is optional to support anonymous/no-login scenarios.
  - **L42–L52:** Defines the `PollingQueryOptions` type with three optional fields: `enabled` (boolean to toggle network fetches), `refetchInterval` (polling interval in ms or `false` to disable), and `subscribed` (observer subscription control for hidden tabs).
  - **L54–L60:** Declares the exported `useAccountSummary` function signature accepting optional `login` string and optional `PollingQueryOptions` with default empty object.
  - **L61–L62:** Calls `useQueryClient()` to access the shared TanStack Query client — needed for reading previous cached summaries for metric fallback.
  - **L64–L65:** Calls `useActiveBrokerQuerySession()` to reactively read the current authenticated broker session snapshot.
  - **L67–L68:** Calls `getSessionQueryCacheNamespace(session)` to resolve the immutable cache namespace string for the current broker/account/epoch combination.
  - **L70–L71:** Computes the `enabled` flag: `Boolean(session) && !!login && (options.enabled ?? true)` — the query only executes when a valid session exists, login is provided, and the caller hasn't disabled it.
  - **L73–L75:** Constructs the session-scoped `queryKey` using the factory function. The `configuredRefetchInterval` defaults to `5_000` (5 seconds) when enabled, or `false` when disabled.
  - **L77–L78:** Returns the `useQuery<AccountSummary, Error>()` hook call with explicit generic type parameters for response and error types.
  - **L79–L80:** Sets the `queryKey` to the session-scoped key tuple constructed above.
  - **L82–L87:** Defines the `queryFn` async function. First guards against missing `login` string by throwing an explicit error — defensive programming for type narrowing.
  - **L89–L91:** Reads `previous` cached data via `queryClient.getQueryData<AccountSummary>(queryKey)` — this enables metric fallback when server responses omit fields.
  - **L93–L98:** Critical burst guard: if `previous` exists AND either `hasPendingMarketOrders()` or `hasProtectedPositionsMutation()` is true, returns the previous cached data instead of making a new request. This prevents polling contention during active trade bursts.
  - **L100–L104:** Executes the actual API call via `runSessionBoundQuery()` wrapper, passing `cacheNamespace`, `login`, and `previous` for metric continuity. The session-bound guard discards results if the broker session changed mid-flight.
  - **L107–L108:** Sets `enabled` to gate network execution based on session + login availability computed earlier.
  - **L110–L111:** Passes through `options.subscribed` for observer subscription control — allows hidden tabs to detach cleanly from cache updates.
  - **L113–L120:** Configures `refetchInterval` with dynamic polling: uses `false` when disabled, otherwise a function that returns `500` (0.5s) when market orders or position mutations are pending, else the `configuredRefetchInterval` (5s default). This adaptive polling reduces backend load during bursts.
  - **L121:** Sets `refetchIntervalInBackground: false` — polling stops when the app is backgrounded to save battery and bandwidth.
  - **L123–L124:** Sets `staleTime: 2_500` (2.5 seconds) — treats summary data as fresh for 2.5s to reduce redundant REST polls on slow 2G/3G networks.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - Endpoint: `GET /account/summary` (via `getAccountSummaryWithMetrics`)
  - Response type: `AccountSummary` containing balance, equity, margin, free_margin, margin_level, profit fields
  - No explicit URL/protocol defined in this slice — delegated to `../api/account`

- **Strengths:**
  - L93–L98: Excellent burst-guard pattern prevents polling contention during active trade execution, critical for trading UX.
  - L89–L91: Metric fallback via `previous` cache read enables graceful degradation when server omits fields.
  - L113–L120: Adaptive polling (500ms during bursts, 5s otherwise) is a sophisticated performance optimization.
  - L121: `refetchIntervalInBackground: false` is essential for mobile battery/bandwidth conservation.
  - L124: `staleTime: 2_500` is well-tuned for mobile network conditions.

- **Issues, Bugs & Risks:**
  - L10: Comment says "polls every 2 seconds" but L75 sets default to `5_000` (5 seconds) — documentation/code mismatch.
  - L96–L98: Returning `previous` without a network request means the UI may display stale data indefinitely if the burst condition persists — no timeout or retry-after mechanism exists.
  - L114–L120: The dynamic `refetchInterval` function recalculates on every render cycle; if `hasPendingMarketOrders()` or `hasProtectedPositionsMutation()` are expensive checks, this could cause performance issues.

- **Recommended Changes & Improvements:**
  - Fix L10 comment to say "5 seconds" to match L75's `5_000` default, or update code if 2s was intended.
  - Add a maximum staleness threshold (e.g., 30s) to the burst-guard fallback to prevent indefinite stale data display.
  - Consider memoizing the `hasPendingMarketOrders()` / `hasProtectedPositionsMutation()` checks if they involve complex state reads.

---

## `src/query/accounts.ts` (Lines 1–135 of 135)

- **Purpose:** This file provides the `useAccountDetails` TanStack Query hook for fetching detailed information about a single trading account via `GET /account/{login}`. It powers the account profile card on the Accounts screen, Settings screen, and Sidebar drawer header, displaying account holder name, leverage, server, currency, balance, and account type badge.

- **Why We Use It:** Account details are relatively static compared to summary metrics, so this uses a longer 30-second polling interval. The file implements intelligent retry logic that distinguishes between transient errors (500/503/network) that should be retried and client errors (401/403/404/422) that won't resolve on retry. This prevents infinite retry loops on permanent failures while recovering from transient network issues.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L13:** File header comment block documenting purpose, UI consumers (Accounts screen, Settings, Sidebar), polling behavior (30s), and caching strategy (staleTime 15s, smart retry).
  - **L16–L17:** Imports `useQuery` and `useQueryClient` from TanStack Query.
  - **L19–L20:** Imports `getAccountById`, `TradingAccount` type, and `AccountsApiError` class from `../api/accounts` — the typed error class is needed for retry logic.
  - **L22–L27:** Imports session-scoping helpers from `./authenticatedQueryScope` — same pattern as `account.ts`.
  - **L29–L43:** ASCII-art header comment block documenting the hooks available, noting there is no list hook (`GET /accounts` returns 403 for traders per contract v3), and summarizing the caching strategy.
  - **L45–L46:** Exports `ACCOUNT_DETAIL_KEY = 'accountDetail'` root cache key identifier.
  - **L48–L52:** Exports `getAccountDetailQueryKey()` factory — builds session-scoped key tuple `[ACCOUNT_DETAIL_KEY, cacheNamespace, login]`. Note: `login` is `number` here (vs `string` in `account.ts`).
  - **L54–L64:** Comment block documenting the `shouldRetryAccounts` function's retry/non-retry logic with specific HTTP status codes.
  - **L65–L84:** Defines `shouldRetryAccounts(failureCount, error)` function. L67: Caps retries at 2 attempts to prevent infinite loops. L70–L76: If error is `AccountsApiError` with status 401/403/404/422, returns `false` (don't retry client errors). L79: Returns `true` for 5xx server errors, 429 rate limits, or status 0 network failures. L83: Falls through to `true` for generic network/runtime errors.
  - **L86–L95:** JSDoc comment for `useAccountDetails` hook documenting `GET /account/{login}`, parameters, and Bearer token requirement.
  - **L96:** Declares exported `useAccountDetails(login?: number, enabled?: boolean)` function signature.
  - **L97–L98:** Calls `useQueryClient()` for cache access.
  - **L100–L101:** Calls `useActiveBrokerQuerySession()` for session snapshot.
  - **L103–L104:** Resolves cache namespace via `getSessionQueryCacheNamespace(session)`.
  - **L106–L107:** Computes `isEnabled`: requires session, caller flag, and non-zero login number (`!!login` filters out `0`).
  - **L109–L110:** Builds session-scoped query key.
  - **L112–L113:** Returns `useQuery<TradingAccount, Error>()` with explicit generics.
  - **L114–L115:** Sets query key to session-scoped tuple.
  - **L117–L121:** Defines `queryFn` using `runSessionBoundQuery()` wrapper, passing previous cached data via `queryClient.getQueryData<TradingAccount>(queryKey)` for metric continuity.
  - **L123–L124:** Sets `enabled` to `isEnabled` computed above.
  - **L125:** Sets `staleTime: 15 * 1000` (15 seconds) — tighter than typical for active account view.
  - **L126:** Sets `refetchInterval: isEnabled ? 30 * 1000 : false` — polls every 30 seconds for near-real-time data.
  - **L128–L129:** Sets `retry: shouldRetryAccounts` — uses the smart retry logic defined earlier.
  - **L131–L132:** Sets `retryDelay` with exponential backoff: `Math.min(1000 * 2 ** attemptIndex, 10000)` — delays are 1s, 2s, 4s, 8s, capped at 10s.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Endpoint: `GET /account/{login}` (via `getAccountById`)
  - Method: GET
  - Path parameter: `login` (numeric account ID)
  - Auth: Bearer token required
  - Response type: `TradingAccount` containing holder name, leverage, server, currency, balance, account type
  - Error type: `AccountsApiError` with `statusCode` property
  - Contract note (L34): `GET /accounts` returns 403 for traders (contract v3) — only single account fetch available

- **Strengths:**
  - L65–L84: Excellent intelligent retry logic that prevents infinite loops on permanent errors while recovering from transient issues.
  - L132: Exponential backoff with 10s cap is well-implemented for mobile network resilience.
  - L107: `!!login` correctly filters out `0` as invalid (JavaScript falsy trap avoidance).
  - L120: Passing previous cache data enables stale-metric fallback continuity.

- **Issues, Bugs & Risks:**
  - L51 vs L96: Type mismatch — `getAccountDetailQueryKey` expects `login?: number` but the JSDoc at L93 says "login is undefined or 0" disables the query. The `!!login` check at L107 would also filter out `login === 0`, but this could be confusing if `0` is a valid login in some contexts.
  - L120: Non-null assertion `login!` is used — if `isEnabled` is `false` but `queryFn` somehow executes, this could throw. However, TanStack Query should respect `enabled` and not call `queryFn`.
  - No explicit timeout configuration — long-running requests could hang indefinitely.

- **Recommended Changes & Improvements:**
  - Add explicit timeout handling to prevent indefinite hangs on slow networks.
  - Consider adding a `staleMetrics` field documentation to clarify how missing server metrics are handled.
  - Add integration tests for the retry logic with various HTTP status codes.

---

## `src/query/alerts.ts` (Lines 1–174 of 174)

- **Purpose:** This file provides TanStack Query hooks for reading, creating, and deleting server-side price alerts via the `/api/v2/alerts` REST API. It powers the Price Alerts screen (accessed from Chart Settings) and displays alert levels on the Chart. Three hooks are provided: `useAlertsQuery` for polling the alerts list, `useCreateAlertMutation` for creating alerts, and `useDeleteAlertMutation` for deleting alerts.

- **Why We Use It:** Price alerts are a key trading feature allowing users to set price thresholds and receive notifications. The hooks implement session-scoped caching to isolate alerts per broker session, 30-second polling to pick up newly triggered alerts, and mutation hooks with cache invalidation to keep the UI in sync after create/delete operations. The foreground detection (`useAppForeground`) prevents background polling to conserve battery.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** File header comment block documenting purpose, UI consumers (Price Alerts screen, Chart alert levels), and hook overview (useAlertsQuery polls every 30s, mutations invalidate cache).
  - **L17–L24:** JSDoc comment block listing the three hooks with their HTTP methods and endpoints.
  - **L26–L27:** Imports `useMutation`, `useQuery`, `useQueryClient` from TanStack Query.
  - **L29–L30:** Imports `alertsApi` and `CreateAlertPayload` type from `../api/alerts`.
  - **L32–L33:** Imports `useUserPreferences` from `../state/userPreferences` — used to verify user is logged in.
  - **L34:** Imports `useAppForeground` from `../hooks/useAppForeground` — detects app foreground state.
  - **L36–L42:** Imports session-scoping utilities: `getSessionQueryCacheNamespace`, `invalidateSessionQueryRoots`, `runSessionBoundQuery`, `useActiveBrokerQuerySession` from `./authenticatedQueryScope`.
  - **L44–L45:** Exports `ALERTS_KEY = 'alerts'` root cache key identifier.
  - **L47–L49:** Exports `getAlertsQueryKey()` factory — builds session-scoped key tuple `[ALERTS_KEY, cacheNamespace]`.
  - **L51–L58:** Defines `PollingQueryOptions` type with `enabled` and `refetchInterval` optional fields.
  - **L60–L65:** Defines helper `resolvePollingRefetchInterval(enabled, fallbackMs, override?)` — returns `false` when disabled, otherwise the caller override or fallback interval.
  - **L67–L69:** ASCII separator comment for GET section.
  - **L71–L74:** JSDoc for `useAlertsQuery` — fetches all price alerts, polls every 30 seconds.
  - **L75:** Declares exported `useAlertsQuery(options: PollingQueryOptions = {})` function.
  - **L76–L77:** Calls `useActiveBrokerQuerySession()` for session snapshot.
  - **L79–L80:** Resolves cache namespace via `getSessionQueryCacheNamespace(session)`.
  - **L82–L84:** Reads `isLoggedIn` from `useUserPreferences` state selector and `appForeground` from `useAppForeground()` hook.
  - **L86–L87:** Computes `enabled`: requires session, caller flag, user logged in, AND app foreground — prevents background polling.
  - **L89–L90:** Returns `useQuery()` call for alerts list.
  - **L91–L92:** Sets query key to session-scoped alerts key.
  - **L94–L98:** Defines `queryFn` using `runSessionBoundQuery()` wrapper calling `alertsApi.getAlerts()`.
  - **L100–L101:** Sets `enabled` to computed flag.
  - **L103–L104:** Sets `refetchInterval` using `resolvePollingRefetchInterval(enabled, 30_000, options.refetchInterval)` — 30 second default polling.
  - **L108–L110:** ASCII separator comment for POST section.
  - **L112–L115:** JSDoc for `useCreateAlertMutation` — creates new alert, invalidates cache on success.
  - **L116:** Declares exported `useCreateAlertMutation()` function.
  - **L117–L118:** Calls `useQueryClient()` for cache invalidation.
  - **L120–L121:** Calls `useActiveBrokerQuerySession()` for session snapshot.
  - **L123–L124:** Resolves cache namespace at hook render time.
  - **L126–L127:** Returns `useMutation()` for creating alerts.
  - **L128–L132:** Defines `mutationFn` using `runSessionBoundQuery()` wrapper calling `alertsApi.createAlert(payload)` — session-bound guard rejects stale writes.
  - **L134–L137:** Defines `onSuccess` callback — calls `invalidateSessionQueryRoots(queryClient, cacheNamespace, [ALERTS_KEY])` with `void` to ignore the returned promise.
  - **L141–L143:** ASCII separator comment for DELETE section.
  - **L145–L149:** JSDoc for `useDeleteAlertMutation` — deletes alert by ID, optimistic removal then re-fetch.
  - **L150:** Declares exported `useDeleteAlertMutation()` function.
  - **L151–L152:** Calls `useQueryClient()` for cache invalidation.
  - **L154–L155:** Calls `useActiveBrokerQuerySession()` for session snapshot.
  - **L157–L158:** Resolves cache namespace at hook render time.
  - **L160–L161:** Returns `useMutation()` for deleting alerts.
  - **L162–L166:** Defines `mutationFn` using `runSessionBoundQuery()` wrapper calling `alertsApi.deleteAlert(id)`.
  - **L168–L171:** Defines `onSuccess` callback — invalidates alerts cache root using `invalidateSessionQueryRoots()`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/v2/alerts` — list all price alerts (via `alertsApi.getAlerts()`)
  - `POST /api/v2/alerts` — create new alert with `CreateAlertPayload` body (via `alertsApi.createAlert(payload)`)
  - `DELETE /api/v2/alerts/{id}` — delete alert by numeric ID (via `alertsApi.deleteAlert(id)`)
  - Polling: 30-second interval for list query
  - Auth: Session-scoped (Bearer token implied by session utilities)

- **Strengths:**
  - L82–L87: Excellent multi-condition `enabled` check including `isLoggedIn` and `appForeground` — prevents unnecessary background polling.
  - L128–L132, L162–L166: Session-bound guards on mutations prevent stale writes across account switches.
  - L134–L137, L168–L171: Proper cache invalidation pattern using `invalidateSessionQueryRoots()` ensures UI consistency after mutations.
  - L60–L65: Reusable `resolvePollingRefetchInterval` helper reduces code duplication.

- **Issues, Bugs & Risks:**
  - L145–L149: JSDoc mentions "Optimistically removes the alert from cache before the server responds" but the implementation at L160–L171 does NOT implement optimistic updates — it only invalidates after server response. This is a documentation/implementation mismatch.
  - No error handling or user feedback mechanism for mutation failures — users won't know if create/delete failed.
  - No `staleTime` configured for the query — TanStack Query defaults may be too aggressive or too lenient.

- **Recommended Changes & Improvements:**
  - Implement actual optimistic updates for delete (remove from cache immediately, revert on failure) as documented in JSDoc.
  - Add error handling with user-visible feedback for mutation failures.
  - Add explicit `staleTime` configuration (e.g., 5-10 seconds) to balance freshness vs. network efficiency.
  - Consider adding mutation state tracking (`isLoading`, `isError`, `error`) for UI loading states.

---

## `src/query/authenticatedQueryScope.ts` (Lines 1–168 of 168)

- **Purpose:** This is the foundational session-isolation module for all authenticated TanStack Query hooks and live market-data subscriptions in RTX5. It binds every query key, in-flight network request, and cache invalidation to the immutable active broker session namespace (`brokerId:accountLogin:epoch:nonce`), preventing data from Account A bleeding into Account B during account switches or logout.

- **Why We Use It:** In a multi-account trading application, session isolation is critical for security and correctness. Without this module, cached data from one broker session could incorrectly display in another session's UI, potentially causing users to make decisions based on wrong account data. This module provides the infrastructure used by all other query modules (`account.ts`, `accounts.ts`, `alerts.ts`, etc.).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L9:** File header comment block documenting purpose (session-isolation foundation), the namespace format (`brokerId:accountLogin:epoch:nonce`), and the security guarantee (no data bleeding across sessions).
  - **L11–L12:** Imports `useSyncExternalStore` from React — used to reactively track session changes in components.
  - **L14–L15:** Imports `QueryClient` type from TanStack Query for scoped cache invalidation helpers.
  - **L17–L18:** Imports `StaleBrokerSessionError` from `../api/brokerApi` — typed error thrown when in-flight request's originating session is no longer current.
  - **L20–L27:** Imports low-level active broker session primitives from `../state/activeBrokerSession`: `captureActiveBrokerSessionProvenance`, `getActiveBrokerSession`, `isActiveBrokerSessionProvenanceCurrent`, `subscribeActiveBrokerSession`, and `ActiveBrokerSession` type.
  - **L29–L33:** Exports `NO_ACTIVE_BROKER_CACHE_NAMESPACE = '__no_active_broker_session__'` — a stable sentinel for disabled authenticated queries when no session exists.
  - **L35–L37:** Defines `subscribeSessionSnapshot` — adapts `subscribeActiveBrokerSession` to the `() => void` listener signature required by `useSyncExternalStore`.
  - **L39–L47:** Exports `useActiveBrokerQuerySession()` hook — uses `useSyncExternalStore` to reactively subscribe components to active broker session transitions. Passes `getActiveBrokerSession` as both snapshot getter and server snapshot getter.
  - **L49–L63:** Exports `getActiveBrokerCredentialScopeKey()` — builds a composite key including `cacheNamespace`, `credentialGeneration`, and `credentialIdentity`. L52: Captures session provenance. L55: Falls back to sentinel namespace when logged out. L58–L62: Combines three parts with `:` separator so token refreshes rotate the key.
  - **L65–L76:** Exports `useActiveBrokerCredentialScopeKey()` hook — reactively subscribes components to credential-scope changes using `useSyncExternalStore`. L74: Uses sentinel as server snapshot for SSR/hydration safety.
  - **L78–L81:** Exports `getSessionQueryCacheNamespace(session)` — extracts `cacheNamespace` from session object, or returns sentinel when `session` is null.
  - **L83–L85:** Exports `getCurrentSessionQueryCacheNamespace()` — synchronously reads active session's cache namespace, returns `null` when logged out.
  - **L87–L100:** Exports `isSessionQueryCacheNamespaceCurrent(cacheNamespace)` — checks if a namespace still matches the currently active broker session. L92: Captures live provenance. L95–L99: Verifies session exists, namespace matches, and provenance hasn't been superseded.
  - **L102–L132:** Exports `runSessionBoundQuery<T>(expectedCacheNamespace, request)` — runs an authenticated query against a captured broker/account/epoch and rejects if session changes while response is parsed. L111: Captures provenance before async request. L114–L120: Pre-check throws `StaleBrokerSessionError` if session changed or namespace doesn't match. L123: Awaits the caller's request. L126–L128: Post-await check verifies provenance is still current before returning data. L131: Returns validated payload.
  - **L134–L152:** Exports `invalidateSessionQueryRoots(queryClient, cacheNamespace, roots)` — invalidates only query prefixes owned by the still-current session. L144: Early return if session is no longer active. L147–L151: Deduplicates root names with `Set` and invalidates `[root, cacheNamespace]` pairs in parallel.
  - **L154–L168:** Exports `invalidateCurrentSessionQueryRoots(queryClient, roots)` — invalidates roots for the active session without using a global prefix. L160: Looks up current session's namespace. L163: Skips if no session active. L166: Delegates to `invalidateSessionQueryRoots` with active namespace.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice — this is an infrastructure module providing session-scoping utilities, not direct API calls.

- **Strengths:**
  - L29–L33: Sentinel namespace pattern is elegant — prevents accidental global cache pollution.
  - L102–L132: Double-check pattern (pre-request and post-request provenance verification) is robust against race conditions during account switches.
  - L147–L151: Deduplication with `Set` prevents redundant invalidation calls.
  - L138–L152, L154–L168: Two-tier invalidation API (explicit namespace vs. current session) provides flexibility for different use cases.
  - The namespace format `brokerId:accountLogin:epoch:nonce` (documented L6) provides strong isolation guarantees.

- **Issues, Bugs & Risks:**
  - L42–L46: `useSyncExternalStore` with `getActiveBrokerSession` as both getter and server snapshot — if `getActiveBrokerSession` has side effects, this could cause issues during SSR/hydration.
  - L50–L63: `getActiveBrokerCredentialScopeKey()` uses `.join(':')` but doesn't handle cases where `cacheNamespace`, `credentialGeneration`, or `credentialIdentity` contain the `:` character — could cause key collision if any component contains `:`.
  - L114–L120: Pre-check throws synchronously before `await request()` — if `request()` is a complex function, the error handling may be confusing to debug.
  - No timeout mechanism on `runSessionBoundQuery` — long-running requests could hang indefinitely.

- **Recommended Changes & Improvements:**
  - Add input validation to `getActiveBrokerCredentialScopeKey()` to ensure no component contains `:` or use a different separator unlikely to appear in IDs.
  - Add optional timeout parameter to `runSessionBoundQuery` for network resilience.
  - Add comprehensive unit tests for race condition scenarios (session change during request).
  - Consider adding debug logging to trace session-bound query failures for troubleshooting.


---
<!-- chunk:m07-c002 in=6866 out=8157 verified=true -->

## `src/query/broker.ts` (Lines 1–220 of 220)

- **Purpose:** This file provides TanStack Query hooks for fetching broker-specific configuration (`GET /broker/config`) and the public broker server directory. It powers broker branding, feature flags, leverage options, currency support on Accounts/Settings/Sidebar screens, and the "Select Broker" list used during login, registration, and broker search workflows.

- **Why We Use It:** TanStack Query provides declarative caching, background refetching, retry logic, and cache invalidation for broker metadata that rarely changes. The session-scoping pattern ensures cache entries are namespaced per authenticated broker session, preventing cross-session data leakage. The prefetch mechanism warms the broker directory cache during idle startup so navigation feels instant. Callers include `useBrokerConfig`, `useBrokerDirectory`, `useBrokerServers` hooks and the `prefetchBrokerServers` imperative prefetcher.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–15:** File header block comment explaining purpose, UI usage, and the role of each hook/prefetcher in the app. Documents that `useBrokerConfig` powers branding/feature flags, `useBrokerDirectory`/`useBrokerServers` power broker search, and `prefetchBrokerServers` warms cache for Accounts screen.

  - **L18–19:** Imports `useQuery` from `@tanstack/react-query` — the core hook for declarative data fetching with caching.

  - **L21–22:** Imports `useAppForeground` hook to pause directory/server polling when the app moves to background, preventing unnecessary network traffic.

  - **L24–33:** Imports broker API layer: `getBrokerConfig`, `getBrokerDirectory` fetcher functions; `BrokerConfigResponse`, `BrokerConfigError` typed response/error classes; `BrokerDirectoryContractError` for schema validation failures; `BrokerDirectoryResult`, `ValidatedBrokerServer` types for the directory response shape.

  - **L35–36:** Imports singleton `appQueryClient` for background prefetching before route navigation — enables cache warming outside React component lifecycle.

  - **L38–43:** Imports session-scoping helpers: `getSessionQueryCacheNamespace` resolves a unique cache namespace per session; `runSessionBoundQuery` wraps fetches to discard stale responses from prior sessions; `useActiveBrokerQuerySession` provides the current session snapshot.

  - **L45–56:** Block comment explaining the `useBrokerConfig` hook: fetches broker configuration, enabled when brokerId provided OR user authenticated. Documents caching strategy: 5-minute staleTime (config rarely changes), smart retry (transient errors only, not client errors).

  - **L58–59:** Exports `BROKER_CONFIG_KEY = 'brokerConfig'` — root query key for authenticated per-session broker configuration cache entries.

  - **L61–62:** Exports `BROKER_SERVERS_KEY = 'brokerServers'` — root query key for public broker server directory cache entries.

  - **L64–65:** Exports `BROKER_DIRECTORY_QUERY_VERSION = 5` — schema/contract version baked into cache keys to invalidate all directory caches when the schema changes.

  - **L67–71:** `getBrokerDirectoryQueryKey()` builds the versioned query key tuple `[BROKER_SERVERS_KEY, BROKER_DIRECTORY_QUERY_VERSION]` as const. Shared by `useBrokerDirectory`, `useBrokerServers`, and `prefetchBrokerServers` to ensure cache consistency.

  - **L73–77:** Exports `getBrokerConfigQueryKey(cacheNamespace, brokerId?)` — builds session-scoped query key `[BROKER_CONFIG_KEY, cacheNamespace, brokerId]` for broker configuration cache entries.

  - **L79–89:** JSDoc for `shouldRetryBrokerConfig` function documenting retry logic: retries network errors (statusCode 0), server errors (500/502/503/504), rate limiting (429); does NOT retry client errors (401/403/404/422).

  - **L90–92:** Function signature and first guard: `if (failureCount >= 2) return false` — stops retrying after 2 failed attempts to prevent infinite retry loops.

  - **L94–97:** Guards against `BrokerDirectoryContractError` instances — schema contract violations should never be retried since the data is fundamentally malformed.

  - **L99–110:** Inspects `BrokerConfigError` instances: extracts `statusCode`, returns `false` for client errors (401/403/404/422) that won't resolve on retry, returns `true` for transient server/network errors.

  - **L112–114:** Default case returns `true` for unknown errors — assumes they could be transient and worth retrying.

  - **L116–124:** JSDoc for `useBrokerConfig` hook documenting parameters: `brokerId` (optional, fetches config for specific broker or relies on Bearer token), `enabled` (optional override, defaults to `Boolean(brokerId)`).

  - **L125:** Function signature: `export function useBrokerConfig(brokerId?: string, enabled?: boolean)`.

  - **L127:** `const session = useActiveBrokerQuerySession()` — reads the active broker session snapshot for cache scoping.

  - **L130:** `const cacheNamespace = getSessionQueryCacheNamespace(session)` — resolves the unique cache namespace from the session.

  - **L132–135:** Returns `useQuery` with typed generic `<BrokerConfigResponse, Error>`, sets `queryKey` to session-scoped broker config key tuple.

  - **L137–141:** `queryFn` wraps the actual fetch in `runSessionBoundQuery(cacheNamespace, () => getBrokerConfig(brokerId))` — the session-bound provenance guard discards responses from stale sessions.

  - **L143–146:** `enabled: Boolean(session) && (enabled ?? !!brokerId)` — enables query only when session exists AND (caller-provided `enabled` OR brokerId is truthy). `staleTime: 5 * 60 * 1000` sets 5-minute freshness window. `refetchIntervalInBackground: false` prevents background polling.

  - **L148–150:** `retry: shouldRetryBrokerConfig` uses the smart retry logic. `retryDelay` implements exponential backoff: `1000 * 2^attemptIndex` capped at 10 seconds (1s, 2s, 4s, 8s, 10s, 10s…).

  - **L154–160:** JSDoc for `useBrokerDirectory` hook — powers Brokers screen search field, client-side filtering, 5-minute cache, reuses across mounts.

  - **L161:** Function signature: `export function useBrokerDirectory(enabled: boolean = true)`.

  - **L162–163:** Reads `useAppForeground()` and computes `isEnabled = enabled && appForeground` — pauses queries when app is backgrounded.

  - **L165–167:** Inline comment explains caching rationale: broker lists rarely change; 5-minute staleTime with no aggressive 5s polling eliminates 216-864 MB/hr of data churn on 2G/3G networks.

  - **L168–171:** Returns `useQuery<BrokerDirectoryResult, Error>` with `queryKey: getBrokerDirectoryQueryKey()`, `queryFn: () => getBrokerDirectory()`, `enabled: isEnabled`.

  - **L172–175:** Sets `staleTime: 5 * 60 * 1000`, `refetchOnMount: true`, `refetchInterval: false`, `refetchIntervalInBackground: false` — fresh data on mount, no background polling.

  - **L177–180:** `retry: shouldRetryBrokerConfig` retries transient network blips. `retryDelay` uses same exponential backoff as broker config.

  - **L184–187:** Defines stable selector `selectBrokerServers` outside the component — extracts `selectableServers` from `BrokerDirectoryResult` using spread operator. Comment explains: inline selectors rebuilt on every render, but stable selectors are reused by QueryObserver.

  - **L189:** JSDoc comment: backwards-compatible view containing every validated selectable server.

  - **L190:** Function signature: `export function useBrokerServers(enabled: boolean = true)`.

  - **L191–192:** Reads foreground state and computes `isEnabled` — same pattern as `useBrokerDirectory`.

  - **L194–198:** Returns `useQuery` with three generic parameters `<BrokerDirectoryResult, Error, ValidatedBrokerServer[]>` — uses `select: selectBrokerServers` to project `selectableServers` via the stable selector.

  - **L199–206:** Same caching configuration as `useBrokerDirectory`: 5-minute staleTime, refetchOnMount true, no polling, smart retry with exponential backoff.

  - **L209–219:** Exports `prefetchBrokerServers()` — imperatively warms the shared `appQueryClient` cache with broker directory during idle startup warmup. Uses shorter `staleTime: 30 * 1000` (30 seconds vs 5 minutes) because prefetch is time-sensitive. Same retry logic as other directory queries.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /broker/config` — Fetches broker configuration (branding, feature flags, leverage limits, currencies). Returns `BrokerConfigResponse` type.
  - `GET /broker-directory` (implied by `getBrokerDirectory()` fetcher) — Fetches public broker server directory. Returns `BrokerDirectoryResult` type with `selectableServers` array.
  - Error types: `BrokerConfigError` (HTTP status codes), `BrokerDirectoryContractError` (schema validation failures).
  - No WebSocket events, Binary TCP opcodes, or custom headers in this slice.
  - Timeouts: Not explicitly set; relies on TanStack Query defaults. Retry delay capped at 10 seconds.

- **Strengths:**
  - **L58–65:** Excellent query key versioning strategy (`BROKER_DIRECTORY_QUERY_VERSION = 5`) enables safe schema evolution without cache invalidation bugs.
  - **L79–114:** Sophisticated retry logic prevents retry loops on client errors while allowing transient error recovery.
  - **L132–151:** Proper session scoping with `runSessionBoundQuery` prevents cross-session data leakage — critical security pattern.
  - **L165–167:** Data usage comments quantify savings (216-864 MB/hr on 2G/3G) — excellent for stakeholder buy-in and future optimization decisions.
  - **L184–187:** Stable selector pattern avoids unnecessary re-renders — shows TanStack Query expertise.
  - **L209–219:** Prefetch mechanism with shorter staleTime (30s vs 5min) balances freshness with cache warming — well-designed UX optimization.

- **Issues, Bugs & Risks:**
  - **L144:** `enabled: Boolean(session) && (enabled ?? !!brokerId)` — the `enabled ?? !!brokerId` fallback means when `enabled` parameter is `undefined`, query runs if `brokerId` is truthy. This could cause unexpected behavior if callers pass `undefined` unintentionally instead of omitting the parameter.
  - **L186–187:** `selectBrokerServers` uses spread operator `[...directory.selectableServers]` to create a new array each time. If `selectableServers` is large (hundreds of servers), this could be expensive on frequent re-renders. Consider memoization or returning the reference directly if TanStack Query's equality check is sufficient.
  - **L212–218:** `prefetchBrokerServers()` has no cancellation mechanism — if the component unmounts before prefetch completes, the query continues running in the background. This is acceptable for prefetch but should be documented.
  - **L90–114:** The `shouldRetryBrokerConfig` function is reused across broker config, directory, and servers queries, but the function name suggests it's config-specific. Consider renaming to `shouldRetryBrokerQuery` for clarity.
  - **L101:** `const { statusCode } = error` assumes `BrokerConfigError` has a `statusCode` property. No TypeScript error is shown, but this relies on the type definition being correct — potential runtime error if the type is wrong.

- **Recommended Changes & Improvements:**
  - **L144:** Add explicit documentation: "When `enabled` is `undefined`, defaults to `Boolean(brokerId)`. Pass `false` explicitly to disable regardless of brokerId."
  - **L186–187:** Benchmark array spread performance with large server lists (>100 servers). If expensive, consider: `selectBrokerServers: (directory) => directory.selectableServers` without spread, relying on TanStack Query's structural equality check.
  - **L209–219:** Add comment explaining prefetch lifecycle: "This prefetch runs outside component lifecycle and cannot be cancelled. Use for idle-time cache warming only."
  - **L90:** Rename function to `shouldRetryBrokerQuery` to reflect its generic usage across multiple query types.
  - **L215:** Add comment explaining the 30s staleTime choice: "Shorter than 5-minute hook staleTime because prefetch is time-sensitive and needs fresher data for immediate UI display."
  - **General:** Add unit tests for `shouldRetryBrokerConfig` covering all status code branches (401, 403, 404, 422, 500, 502, 503, 504, 429, 0) and edge cases (unknown error types).
  - **General:** Add integration test for session scoping: verify that switching from broker A to broker B invalidates broker A's cache and fetches broker B's config.

---

## `src/query/calculators.ts` (Lines 1–157 of 157)

- **Purpose:** This file provides TanStack Query hooks for backend trading calculators API (`POST /api/v2/calculate/margin` and `POST /api/v2/calculate/profit`). Treats idempotent calculation POST endpoints as cached queries keyed by active broker session namespace and full input payload. Powers pre-trade margin requirement and estimated profit/loss readouts in trading calculator views and order ticket previews.

- **Why We Use It:** Calculations are pure functions of inputs (symbol, volume, prices, leverage) — using `useQuery` instead of `useMutation` enables automatic deduplication and caching of identical calculations. The session-scoped cache namespace prevents cross-broker data leakage. Callers are trading calculator components and order ticket previews that adjust symbol, volume, side, leverage, or open/close prices.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–12:** File header block comment explaining purpose, UI usage, and the pattern: idempotent POST endpoints treated as cached queries keyed by session namespace and full input payload. Documents that hooks power pre-trade margin/profit readouts.

  - **L14–24:** JSDoc explaining the design pattern: both endpoints are POST requests that act as pure reads (idempotent given same inputs). Uses `useQuery` with full payload as cache key for automatic deduplication and caching. Lists the two hooks: `useMarginCalculation` and `useProfitCalculation`.

  - **L26–27:** Imports `useQuery` from `@tanstack/react-query` — core hook for declarative data fetching with caching.

  - **L29–34:** Imports calculator API methods (`calculatorsApi`) and request payload types (`MarginCalcPayload`, `ProfitCalcPayload`) from the API layer.

  - **L36–41:** Imports session-scoping helpers: `getSessionQueryCacheNamespace`, `runSessionBoundQuery`, `useActiveBrokerQuerySession` — same pattern as `broker.ts` for session isolation.

  - **L43–44:** Exports `CALCULATOR_KEY = 'calc'` — root query key identifier for all calculator queries.

  - **L46–50:** Exports `getMarginCalculationQueryKey(cacheNamespace, payload)` — builds session-scoped query key tuple `[CALCULATOR_KEY, cacheNamespace, 'margin', payload]` as const. Full payload in key enables automatic deduplication.

  - **L52–56:** Exports `getProfitCalculationQueryKey(cacheNamespace, payload)` — builds session-scoped query key tuple `[CALCULATOR_KEY, cacheNamespace, 'profit', payload]` as const.

  - **L58–60:** Section divider comment for margin calculation block.

  - **L62–70:** JSDoc for `useMarginCalculation` hook: fetches margin metrics for proposed trade, enabled only when all required fields are valid (account_login, symbol, volume > 0). Query keyed on full payload triggers new fetch when any input changes. Parameter: `payload` (pass `null` to disable).

  - **L71:** Function signature: `export function useMarginCalculation(payload: MarginCalcPayload | null)`.

  - **L73:** `const session = useActiveBrokerQuerySession()` — reads active authenticated broker session snapshot.

  - **L76:** `const cacheNamespace = getSessionQueryCacheNamespace(session)` — resolves immutable cache namespace from session.

  - **L78–84:** Computes `enabled` boolean: requires `Boolean(session)`, `payload !== null`, `!!payload.account_login`, `!!payload.symbol`, and `payload.volume > 0`. All conditions must be true for query to execute.

  - **L86–89:** Returns `useQuery` with `queryKey: getMarginCalculationQueryKey(cacheNamespace, payload)` — keys cache by session namespace and full calculation payload.

  - **L91–95:** `queryFn` wraps POST call in `runSessionBoundQuery(cacheNamespace, () => calculatorsApi.calculateMargin(payload!))` — non-null assertion `payload!` is safe because `enabled` guard ensures `payload !== null`.

  - **L97–98:** `enabled` property gates execution on valid session and input fields — computed in L78–84.

  - **L100–101:** `staleTime: 30_000` sets 30-second freshness window — comment explains: "live prices shift margin slightly but not dramatically".

  - **L103–104:** `retry: 1` retries once on transient failure — simpler than broker config's custom retry logic.

  - **L108–110:** Section divider comment for profit calculation block.

  - **L112–119:** JSDoc for `useProfitCalculation` hook: fetches profit/loss estimate for price scenario, enabled when all fields present and both prices non-zero. Query re-runs when `open_price` or `close_price` changes. Parameter: `payload` (pass `null` to disable).

  - **L120:** Function signature: `export function useProfitCalculation(payload: ProfitCalcPayload | null)`.

  - **L122–125:** Reads active session and resolves cache namespace — identical pattern to margin calculation.

  - **L127–134:** Computes `enabled` boolean: requires `Boolean(session)`, `payload !== null`, `!!payload.symbol`, `payload.volume > 0`, `payload.open_price > 0`, and `payload.close_price > 0`. More fields than margin calculation.

  - **L136–139:** Returns `useQuery` with `queryKey: getProfitCalculationQueryKey(cacheNamespace, payload)` — same keying strategy.

  - **L141–145:** `queryFn` wraps POST call in `runSessionBoundQuery(cacheNamespace, () => calculatorsApi.calculateProfit(payload!))` — non-null assertion safe due to `enabled` guard.

  - **L147–148:** `enabled` property gates execution — computed in L127–134.

  - **L150–151:** `staleTime: 30_000` — comment explains: "identical profit scenario results fresh for 30 seconds".

  - **L153–154:** `retry: 1` retries once on transient failure — same as margin calculation.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `POST /api/v2/calculate/margin` — Fetches margin metrics for proposed trade. Request body: `MarginCalcPayload` type (account_login, symbol, volume, leverage, etc.). Returns margin calculation result.
  - `POST /api/v2/calculate/profit` — Fetches profit/loss estimate for price scenario. Request body: `ProfitCalcPayload` type (symbol, volume, open_price, close_price, etc.). Returns profit calculation result.
  - No WebSocket events, Binary TCP opcodes, or custom headers in this slice.
  - Timeouts: Not explicitly set; relies on TanStack Query defaults. Retry delay: 1 retry with default backoff.

- **Strengths:**
  - **L14–24:** Excellent JSDoc explaining the design pattern: idempotent POSTs treated as queries for automatic deduplication — shows deep understanding of TanStack Query's caching model.
  - **L46–56:** Full payload in query key enables automatic deduplication — if user adjusts volume then reverts, the cached result is reused.
  - **L78–84:** Thorough validation logic prevents unnecessary requests — checks session, payload null, required fields, and positive volume.
  - **L91–95, L141–145:** Consistent use of `runSessionBoundQuery` pattern ensures session isolation — critical security pattern prevents cross-broker data leakage.
  - **L100–101:** Appropriate 30-second staleTime for calculations that change slowly but not statically — good balance between freshness and efficiency.
  - **L127–134:** More comprehensive validation than margin calculation (checks both prices > 0) — reflects different validation requirements for profit vs. margin.

- **Issues, Bugs & Risks:**
  - **L94:** Non-null assertion `payload!` is technically safe due to `enabled` guard, but TypeScript cannot verify this statically. If `enabled` logic changes and `payload` becomes null, this could cause runtime errors. Consider: `() => calculatorsApi.calculateMargin(payload as NonNullable<typeof payload>)` with explicit type cast.
  - **L104:** `retry: 1` is simpler than broker config's custom retry logic but less sophisticated — doesn't distinguish between transient errors (network, 5xx) and permanent errors (401, 404). Could retry errors that won't resolve.
  - **L84:** `payload.volume > 0` assumes volume is always a number. If volume can be `undefined` or `null`, this comparison could fail. No type guard shown.
  - **L134:** Same issue with `payload.open_price > 0` and `payload.close_price > 0` — assumes these are numbers, no explicit type guards.
  - **L87, L137:** No generic type parameters on `useQuery` — relies on TypeScript inference. If `calculatorsApi.calculateMargin` return type changes, TypeScript may not catch type mismatches at compile time.
  - **General:** No cache invalidation strategy shown — if broker configuration changes (e.g., leverage limits), cached calculations may become stale. No `invalidateQueries` call pattern visible.

- **Recommended Changes & Improvements:**
  - **L94:** Replace `payload!` with explicit type cast: `() => calculatorsApi.calculateMargin(payload as NonNullable<MarginCalcPayload>)` for TypeScript safety.
  - **L104, L154:** Consider using a custom retry function like `shouldRetryCalculator(failureCount, error)` that distinguishes transient errors (network, 5xx) from permanent errors (401, 404, 422). Reuse broker config's retry logic if appropriate.
  - **L84, L132–134:** Add type guards: `typeof payload.volume === 'number' && payload.volume > 0` instead of just `payload.volume > 0` for runtime safety.
  - **L87, L137:** Add explicit generic types: `useQuery<{ margin: number }, Error>` instead of relying on inference.
  - **General:** Add cache invalidation strategy: document when to call `queryClient.invalidateQueries({ queryKey: [CALCULATOR_KEY] })` — e.g., after broker config changes.
  - **General:** Add unit tests for `enabled` logic: verify that query is disabled when session is null, payload is null, required fields are missing, or volume/prices are zero/negative.
  - **General:** Add integration test for payload-based deduplication: verify that identical payloads reuse cached results, different payloads trigger new fetches.

---

## `src/query/chartDealRefresh.ts` (Lines 1–43 of 43)

- **Purpose:** This file provides incremental refresh helpers for the Chart screen's deal history query (`useChartDealsQuery`). Avoids re-fetching entire multi-page deal history when a recent complete snapshot is already cached by computing a 60-second overlap `from` timestamp and deduplicating incoming deal tickets into the existing snapshot. Caps merged results at 50,000 deals to bound memory usage.

- **Why We Use It:** Deal history can be very large (thousands of trades). Re-fetching the entire history on every refresh wastes bandwidth and memory. This incremental approach fetches only new/updated deals since the last refresh, merges them with existing data, and deduplicates by ticket number. The 60-second overlap accounts for clock skew and out-of-order fills. Callers are the Chart screen's deal history component and any view that displays historical trades.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–8:** File header block comment explaining purpose: incremental refresh helpers for Chart screen deal history query. Documents the strategy: avoids re-fetching entire multi-page history when recent complete snapshot exists, computes 60-second overlap `from` timestamp, deduplicates incoming deals into existing snapshot, caps at 50,000 deals.

  - **L10–11:** Imports `DealHistoryResult` type from `../api/deals` — the deal history response container type.

  - **L13–14:** Comment explains `getChartDealsRefreshFrom` function: computes incremental `from` timestamp (Unix seconds) when complete deal history was fetched within last 5 minutes (300,000 ms), or returns `undefined` to trigger full fetch.

  - **L15:** Function signature: `export function getChartDealsRefreshFrom(previous: DealHistoryResult | undefined, now = Date.now()): number | undefined` — takes previous deal history and optional current timestamp (defaults to `Date.now()`).

  - **L17:** Guard condition: `if (!previous?.complete || !previous.deals.length || now - previous.fullFetchedAt >= 300_000) return undefined` — returns `undefined` (trigger full fetch) if: previous is null/undefined, previous is incomplete, previous has no deals, or previous fetch is older than 5 minutes (300,000 ms).

  - **L19–20:** Computes `latest` timestamp: uses `reduce` to find newest deal timestamp in seconds. Handles millisecond timestamps > 1e11 by dividing by 1000 to normalize to seconds. Comment explains: "normalizing millisecond timestamps > 1e11 to seconds".

  - **L22–23:** Returns `Math.max(0, Math.floor(latest) - 60)` — steps back 60 seconds from latest deal timestamp to safely overlap clock skew or out-of-order fills. Ensures result is non-negative with `Math.max(0, ...)`.

  - **L26:** Comment explains `mergeChartDealHistory` function: merges newly fetched incremental deals into previous deal history snapshot by `deal.ticket`.

  - **L27:** Function signature: `export function mergeChartDealHistory(previous: DealHistoryResult, incoming: DealHistoryResult): DealHistoryResult` — takes previous and incoming deal history results, returns merged result.

  - **L28–29:** Seeds a ticket-keyed `Map` with previously cached deals: `new Map(previous.deals.map(deal => [deal.ticket, deal]))` — creates key-value pairs of ticket number to deal object.

  - **L31–32:** Overwrites or appends each incoming deal by unique ticket number: `incoming.deals.forEach(deal => merged.set(deal.ticket, deal))` — Map naturally deduplicates by ticket.

  - **L34–35:** Materializes deduplicated deals array: `const deals = [...merged.values()]` — converts Map values back to array.

  - **L37–38:** Caps merged array at 50,000 newest deals: `if (deals.length > 50_000) return { ...previous, deals: deals.sort((a,b) => b.time-a.time).slice(0,50_000), complete: false, reason: 'page-limit' }` — sorts by time descending, takes first 50,000, marks as incomplete with reason 'page-limit'. Comment explains: "bounds memory if an account has massive history".

  - **L40–41:** Returns merged result: `{ ...previous, deals, complete: previous.complete && incoming.complete, reason: incoming.reason ?? previous.reason }` — preserves `fullFetchedAt` from previous, combines completeness flags (both must be complete), uses incoming reason if available, falls back to previous reason.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - No direct backend URLs in this slice — this file provides helper functions for constructing query parameters and merging results.
  - Implied endpoint: deal history query with incremental `from` timestamp parameter (Unix seconds).
  - Response contract: `DealHistoryResult` type with fields: `deals` (array of deal objects with `ticket` and `time` properties), `complete` (boolean), `fullFetchedAt` (timestamp), `reason` (optional string for incomplete results).
  - No WebSocket events, Binary TCP opcodes, or custom headers in this slice.
  - Timeouts: Not applicable — this is helper logic, not network code.

- **Strengths:**
  - **L13–23:** Excellent incremental refresh logic with 60-second overlap — accounts for clock skew and out-of-order fills, prevents missing deals.
  - **L19–20:** Handles both second and millisecond timestamps with `deal.time > 1e11 ? deal.time / 1000 : deal.time` — robust timestamp normalization for different API versions.
  - **L28–32:** Map-based deduplication by ticket number is efficient and correct — prevents duplicate deals in merged results.
  - **L37–38:** 50,000 deal cap prevents memory exhaustion on accounts with massive history — important for mobile apps with limited RAM.
  - **L17:** 5-minute threshold (300,000 ms) for incremental refresh is reasonable — balances freshness with efficiency.
  - **L40–41:** Combines completeness flags correctly: both previous and incoming must be complete for result to be complete — prevents false completeness claims.
  - **L22–23:** Non-negative timestamp with `Math.max(0, ...)` prevents invalid negative timestamps — defensive programming.

- **Issues, Bugs & Risks:**
  - **L17:** `now - previous.fullFetchedAt >= 300_000` assumes `fullFetchedAt` is in milliseconds. If API returns seconds, this calculation is wrong. No type validation shown.
  - **L20:** `deal.time > 1e11` threshold for millisecond detection is arbitrary. What if timestamp is exactly 1e11? What about timestamps between 1e9 and 1e11? Edge case not handled.
  - **L20:** `reduce` with initial value `0` means if all deals have timestamp 0, `latest` will be 0. Then `Math.max(0, Math.floor(0) - 60)` returns 0, which may not be the intended behavior.
  - **L38:** Sorting 50,000+ deals on every merge could be expensive: `deals.sort((a,b) => b.time-a.time)` is O(n log n). For very large datasets, consider maintaining sorted order during merge or using a different data structure.
  - **L38:** When deals exceed 50,000, the function returns `complete: false` with `reason: 'page-limit'`. This means the next refresh will trigger a full fetch instead of incremental, potentially causing performance regression. No documentation on how callers should handle this.
  - **L41:** `reason: incoming.reason ?? previous.reason` uses nullish coalescing. If `incoming.reason` is an empty string `''`, this will use the empty string instead of falling back to `previous.reason`. Consider: `incoming.reason || previous.reason` for empty string handling.
  - **General:** No unit tests shown for edge cases: empty previous deals, all deals with timestamp 0, exactly 50,000 deals, timestamp boundary cases (1e9, 1e11).
  - **General:** No documentation on thread safety — if multiple Chart components call this function concurrently, race conditions could occur.

- **Recommended Changes & Improvements:**
  - **L17:** Add type validation: `if (typeof previous.fullFetchedAt !== 'number') return undefined` to ensure timestamp is numeric before comparison.
  - **L20:** Document timestamp threshold: "Timestamps > 1e11 are treated as milliseconds (post-1973 in milliseconds). Threshold chosen to distinguish from Unix seconds (post-1970)." Consider using a more robust detection: `deal.time > 999999999999` (1 trillion, year 33658 in seconds) or API versioning.
  - **L20:** Handle edge case: `const latest = previous.deals.reduce((time, deal) => Math.max(time, deal.time > 1e11 ? deal.time / 1000 : deal.time), 0) || previous.deals[0].time` to ensure at least one deal exists.
  - **L38:** Consider maintaining sorted order during merge: instead of sorting after merge, insert each deal in sorted position during Map population. Or document performance implications: "Sorting 50,000 deals takes ~50ms on low-end devices."
  - **L38:** Document caller behavior: "When `complete: false` with `reason: 'page-limit'`, callers should display a warning to users and offer to load full history manually."
  - **L41:** Change to `reason: incoming.reason || previous.reason` to handle empty strings: empty string is falsy, so `||` will fall back to previous reason.
  - **General:** Add unit tests for edge cases: empty previous deals array, all deals with timestamp 0, exactly 50,000 deals, 50,001 deals (triggers cap), timestamp boundary cases (999999999, 1000000000000).
  - **General:** Add integration test for incremental refresh: verify that 60-second overlap prevents missing deals when server clock is skewed, and that deduplication works correctly when same ticket appears in both previous and incoming.
  - **General:** Add performance test: measure merge time for 10,000, 50,000, and 100,000 deals to establish performance baseline and identify optimization opportunities.


---
<!-- chunk:m07-c003 in=9916 out=5082 verified=true -->

## `src/query/coalescedSessionRefresh.ts` (Lines 1–231 of 231)

- **Purpose:** This file implements a coalesced, debounce-based refresh scheduler (`createCoalescedSessionRefreshScheduler`) that collapses bursts of cache invalidation events into a single refresh execution. It is scoped per `(owner, namespace)` pair using a `WeakMap`, so garbage-collected owners never leak. The scheduler supports: (1) debouncing rapid post-mutation invalidations, (2) deferring background refreshes while mutations are in-flight via `shouldDefer`, (3) optional wakeup subscriptions to immediately resume deferred work, and (4) cancel semantics for screen unmounting or session teardown.

- **Why We Use It:** In a mobile trading terminal, rapid one-click orders can produce bursts of invalidation events. Without coalescing, each event triggers a redundant network call, wasting bandwidth and battery. This scheduler ensures that only one refresh fires after a quiet period (`delayMs = 75ms`), plus at most one trailing refresh if new mutations arrive during execution. The `WeakMap` keyed by owner (e.g., a `QueryClient`) prevents memory leaks when screens unmount. This is a critical performance and correctness primitive for the RTX5 mobile app's data synchronization layer.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** File-level header comment block. Identifies the file path, purpose (debounced in-flight-aware refresh scheduler), and key behavior: collapsing bursts of post-trade cache invalidations into one refresh wave plus at most one trailing refresh.
  - **L11–12:** Defines `RefreshTask` type alias — a callback that may be synchronous or return a `Promise<unknown>`. This is the unit of work the scheduler will invoke.
  - **L14–36:** Defines `RefreshState` type — a per-namespace state machine entry. Fields: `timer` (active debounce timeout), `unsubscribeWakeup` (cleanup for external busy signal subscription), `inFlight` (whether `refresh` is executing), `dirty` (whether a new schedule arrived during in-flight), `cancelled` (whether `cancel` was called), `refresh` (the latest refresh callback), and `onError` (optional error handler).
  - **L38–47:** Exports `CoalescedSessionRefreshOptions` — a readonly type with three optional fields: `shouldDefer()` (holds refreshes until mutations drain), `subscribeWakeup` (registers a listener for immediate wakeup on drain), and `deferRetryMs` (fallback poll interval, default 120ms).
  - **L49–61:** Exports `CoalescedSessionRefreshScheduler` — the public interface with `schedule(owner, namespace, refresh, onError)` and `cancel(owner, namespace?)` methods.
  - **L63–70:** Factory function `createCoalescedSessionRefreshScheduler` accepts `delayMs` (default 75) and `options`. Returns a scheduler instance.
  - **L72:** Creates `statesByOwner` as a `WeakMap<object, Map<string, RefreshState>>`. This is the core state store, keyed by owner object, then by namespace string.
  - **L75:** Clamps `normalizedDelayMs` to `Math.max(0, delayMs)` to prevent negative timer values.
  - **L76:** Clamps `deferRetryMs` to `Math.max(16, options.deferRetryMs ?? 120)` — minimum 16ms to prevent tight loops, default 120ms.
  - **L79–86:** Helper `getOwnerStates` — retrieves or lazily creates the namespace-to-state map for an owner. Uses `WeakMap.get`/`set`.
  - **L88–93:** Helper `clearWakeup` — safely calls `state.unsubscribeWakeup()` if it exists and nulls the reference.
  - **L96–102:** Helper `removeState` — cleans up a finished state entry. Calls `clearWakeup`, deletes from the owner's map, and deletes the owner from the `WeakMap` if the map becomes empty. The guard on L99 (`ownerStates.get(namespace) !== state`) prevents stale removals.
  - **L104–166:** Core `arm` function — arms or resets the debounce timer. Takes `owner`, `namespace`, `state`, optional `customDelayMs`, and `preserveWakeup` flag.
    - **L113:** Guards against arming if `cancelled` or `inFlight`.
    - **L116:** Clears any existing debounce timer for the quiet-period reset.
    - **L117–119:** Conditionally clears wakeup subscription unless `preserveWakeup` is true.
    - **L121–165:** Sets the timeout callback. On fire:
      - **L122–123:** Nulls timer reference; early return if cancelled or in-flight.
      - **L124–135:** If `shouldDefer()` is true, subscribes to wakeup (if provided and not already subscribed), then re-arms with `deferRetryMs` and `preserveWakeup=true`. The wakeup listener checks cancellation, in-flight, and deferral status before re-arming with 0 delay.
      - **L138:** Clears wakeup before starting the refresh.
      - **L141–142:** Marks `inFlight = true`, clears `dirty`.
      - **L143:** Captures `state.refresh` in a local variable to avoid stale closure issues.
      - **L146–164:** Executes refresh in a `Promise.resolve().then(refresh)` chain. On error, forwards to `state.onError`. In `.finally()`: resets `inFlight`, checks `cancelled` for early return, then either re-arms a trailing refresh (if `dirty`) or calls `removeState` for cleanup.
  - **L168–230:** Returns the public scheduler object:
    - **L170–200:** `schedule` method — retrieves/creates state for the namespace, updates `refresh` and `onError` callbacks. If `inFlight`, sets `dirty = true` and returns (no timer arm). Otherwise calls `arm`.
    - **L203–228:** `cancel` method — iterates over all keys (or just the specified namespace), sets `cancelled = true`, clears `dirty`, unsubscribes wakeup, clears timer, deletes from the map, and cleans up the owner entry if the map is empty.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side scheduler utility.

- **Strengths:**
  - L72: `WeakMap` prevents memory leaks when owner objects (e.g., screen-scoped `QueryClient`) are garbage-collected.
  - L99: Stale guard (`ownerStates.get(namespace) !== state`) prevents accidental removal of a newer state entry.
  - L113, L123: Multiple guard checks for `cancelled` and `inFlight` prevent execution after cancellation or during concurrent refresh.
  - L146: `Promise.resolve().then(refresh)` catches both synchronous throws and Promise rejections uniformly.
  - L157–159: The `dirty` flag enables at-most-one trailing refresh, preventing infinite refresh loops.

- **Issues, Bugs & Risks:**
  - L121–165: If `cancel` is called between the timeout firing and the `.finally()` block, the state is already partially executed. The `cancelled` check in `.finally()` (L154) prevents re-arming but does not prevent the original `refresh` from completing. This is likely intentional (can't abort an in-flight network call) but should be documented.
  - L126–131: The wakeup listener closure captures `state` by reference. If `state` is later removed from the map (e.g., via `removeState`), the listener still holds a reference. However, the `cancelled` check (L127) mitigates this since `cancel` sets `cancelled = true`.
  - L168–230: No explicit cleanup mechanism exists for when an owner is garbage-collected. The `WeakMap` handles this automatically, but any timers or subscriptions associated with the state are not explicitly cancelled. This is a potential memory/resource leak if the owner is GC'd while timers are still active.

- **Recommended Changes & Improvements:**
  - Add a `destroy()` method to explicitly cancel all pending states for an owner, to be called before the owner goes out of scope.
  - Document that `cancel` does not abort in-flight `refresh` calls, only prevents future ones.
  - Consider adding a maximum coalescing window or warning if `dirty` accumulates for too long.

---

## `src/query/deals.ts` (Lines 1–417 of 417)

- **Purpose:** This file provides TanStack Query hooks for fetching executed deal history from the primary paged endpoint (`GET /api/v2/account/deals`) with automatic fallback to the legacy login endpoint (`GET /api/v2/deals/{login}`). It exports three hooks: `useAccountDealsQuery` (History tab with date filtering), `useChartDealsQuery` (chart deal markers, unfiltered), and `useDealsQuery` (bounded journal lookups). The file handles incremental delta refreshes, progressive page streaming, session scoping, and date-range filtering.

- **Why We Use It:** Deal history is critical for trading terminals — users need to see executed orders, their positions, and P&L. The file abstracts away the complexity of: (1) walking paged endpoints, (2) falling back to legacy APIs when the primary fails, (3) incremental delta refreshes to avoid full re-fetches, (4) session-scoped cache namespaces to prevent cross-session data bleed, and (5) date-range filtering with client-side fallback when the server ignores range parameters.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File header comment. Identifies purpose (TanStack Query hooks for deal history), the primary endpoint (`GET /api/v2/account/deals`), legacy fallback (`GET /api/v2/deals/{login}`), and UI consumers (History tab, Chart markers, Server Journal).
  - **L18:** Imports `getChartDealsRefreshFrom` and `mergeChartDealHistory` from `./chartDealRefresh` — helpers for incremental delta refresh logic.
  - **L20–30:** Documentation comment explaining the contract: `/account/deals` is the primary source with `limit=1000 + offset` paging; `/deals/{login}` is a fallback capped at 500 rows without `position_ticket`.
  - **L33:** Imports `useCallback` and `useRef` from React for stable callback identities and mutable ref caching.
  - **L36:** Imports `useQuery` and `useQueryClient` from TanStack Query.
  - **L39:** Imports `dealsApi`, `fetchAccountDealHistory`, `InvalidDealsResponseError`, `Deal`, and `DealHistoryResult` types from the deals API module.
  - **L42:** Imports `resolveEffectiveHistoryDateRange` for History tab date filtering.
  - **L45:** Imports `useResolvedTradingLogin` to resolve the active MT5 account login.
  - **L48:** Imports `useUserPreferences` for reading user-selected date range preferences.
  - **L51–55:** Imports `buildAccountDealsQueryKey`, `filterDealsByTimeRange`, and `shouldRetryDealsWithoutRange` from `./dealsHistory`.
  - **L58–62:** Imports session-scoping helpers: `getSessionQueryCacheNamespace`, `runSessionBoundQuery`, and `useActiveBrokerQuerySession`.
  - **L65:** Exports `DEALS_KEY = 'deals'` — root query key for login-parameterized deal queries.
  - **L68:** Exports `ACCOUNT_DEALS_KEY = 'accountDeals'` — root query key for account deal queries.
  - **L70–77:** Exports `getChartDealsQueryKey` — builds a query key for chart deals using `[ACCOUNT_DEALS_KEY, cacheNamespace, login ?? 'session', 'chart-unfiltered']`. The comment explains that chart history must not inherit the History screen's date filter.
  - **L79–87:** Exports `getDealsQueryKey` — builds a session-scoped query key for `useDealsQuery` with optional `from`/`to` bounds.
  - **L90–99:** Defines `PollingQueryOptions` type with fields: `enabled`, `refetchInterval`, `refetchOnMount`, `staleTime`, `subscribed`, `from`, `to`, `login`.
  - **L102:** Defines `ChartDealsQueryOptions` as `Omit<PollingQueryOptions, 'from' | 'to' | 'login'>` — chart deals have no date filtering.
  - **L105–109:** Helper `resolvePollingRefetchInterval` — returns the effective polling interval based on `enabled` and optional `override`.
  - **L112–132:** Helper `getLoginDealsWithRangeFallback` — calls the fallback `/deals/{login}` endpoint with optional `from`/`to`. On error, retries without range parameters and filters client-side using `filterDealsByTimeRange`.
  - **L135–160:** Helper `fetchAccountDealsWithLoginFallback` — primary fetcher that walks `/account/deals` pages, falling back to `/deals/{login}` when the primary fails. L148 enforces client-side range filtering. L151 checks for `InvalidDealsResponseError` to avoid disguising corrupt responses. L154–157 returns a result marked as `complete: false, reason: 'legacy-fallback'`.
  - **L163–167:** Section header comment for `useAccountDealsQuery`.
  - **L169–175:** Documentation comment for `useAccountDealsQuery` — fetches deal history for the authenticated user's account with date filtering, polls every 10 seconds.
  - **L176:** Function signature: `useAccountDealsQuery(options: PollingQueryOptions = {})`.
  - **L178:** Gets the shared `queryClient` via `useQueryClient()`.
  - **L181:** Gets the active broker session via `useActiveBrokerQuerySession()`.
  - **L184:** Resolves the cache namespace via `getSessionQueryCacheNamespace(session)`.
  - **L187–188:** Resolves the MT5 login number from `useResolvedTradingLogin()`, with optional override from `options.login`.
  - **L191–193:** Reads user preferences: `historyRange`, `historyFromMs`, `historyToMs`.
  - **L196:** Computes effective date range via `resolveEffectiveHistoryDateRange(historyRange, historyFromMs, historyToMs)`.
  - **L199–203:** Converts millisecond timestamps to Unix seconds. L203 computes `toExclusive = to + 1` for client-side filtering (exclusive upper bound vs. server's inclusive `time <= to`).
  - **L206:** Computes `enabled` — requires active session and caller not disabled.
  - **L209:** Builds the query key via `buildAccountDealsQueryKey(cacheNamespace, login, from, to)`.
  - **L211–222:** Comment block explaining the `placeholderCacheRef` pattern to prevent infinite render loops when `subscribed` flips `true -> false` on app backgrounding (RTX5-MOBILE-2 bug). Defines `placeholderCacheRef` as a `useRef` holding cached placeholder data.
  - **L224–260:** Defines `resolvePlaceholderData` callback via `useCallback`. Returns `previousData` if available, otherwise filters cached chart deals by date range. L233–240 checks if the cached result is still valid (same source, from, toExclusive). L243–256 filters and caches the result. Dependencies: `[cacheNamespace, from, login, queryClient, toExclusive]`.
  - **L263–314:** Registers the TanStack Query observer via `useQuery`. Key fields:
    - **L264:** `queryKey` from `buildAccountDealsQueryKey`.
    - **L265–303:** `queryFn` wrapped in `runSessionBoundQuery`. Inside: L269–284 tries incremental delta refresh first (if `from` and `to` are undefined), merging with previous data. L287–294 does a full paged walk with progressive `onProgress` cache writes. L297–299 seeds the chart's unfiltered cache for all-time fetches.
    - **L306:** `placeholderData` uses `resolvePlaceholderData`.
    - **L308:** `structuralSharing: false` — required to avoid React 19 infinite loops.
    - **L309:** `refetchInterval` via `resolvePollingRefetchInterval(enabled, 10_000, options.refetchInterval)`.
    - **L310:** `refetchIntervalInBackground: false`.
    - **L312:** `staleTime` defaults to 15 seconds.
    - **L313:** `subscribed` from options.
  - **L317:** Returns unwrapped result: `{ ...query, data: query.data?.deals, historyComplete: query.data?.complete, historyIncompleteReason: query.data?.reason }`.
  - **L320–324:** Section header comment for `useChartDealsQuery`.
  - **L326–330:** Documentation comment for `useChartDealsQuery` — loads executions for chart markers, no from/to options.
  - **L331–377:** Function `useChartDealsQuery(login, options)`. Similar pattern to `useAccountDealsQuery` but: L348 uses `getChartDealsQueryKey` (no date filtering), L354–364 does incremental delta refresh or full fetch without range parameters, L369 polls every 30 seconds.
  - **L379–383:** Documentation comment for `useDealsQuery` — fetches deal history for a specific MT5 login.
  - **L384–416:** Function `useDealsQuery(login, options)`. Uses `getDealsQueryKey` with optional `from`/`to`, L408 polls every 5 seconds, L404 calls `fetchAccountDealsWithLoginFallback` with range parameters.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Primary:** `GET /api/v2/account/deals` — JWT-resolved account, supports `limit=1000` and `offset` paging, `from`/`to` Unix second timestamps, returns `DealHistoryResult` with `deals: Deal[]`, `complete: boolean`, `reason?: string`.
  - **Fallback:** `GET /api/v2/deals/{login}` — legacy endpoint, caps at 500 rows, no `position_ticket`, used when `/account/deals` fails with non-schema errors.
  - **Query Keys:** `[DEALS_KEY, cacheNamespace, login]` or `[DEALS_KEY, cacheNamespace, login, from, to]` for `useDealsQuery`; `[ACCOUNT_DEALS_KEY, cacheNamespace, login, 'chart-unfiltered']` for `useChartDealsQuery`.
  - **Polling Intervals:** 10s (account deals), 30s (chart deals), 5s (journal deals).

- **Strengths:**
  - L18, L274–283: Incremental delta refresh via `getChartDealsRefreshFrom` and `mergeChartDealHistory` reduces network load by only fetching new deals since the last refresh.
  - L148, L243: Client-side date filtering via `filterDealsByTimeRange` provides a fallback when the server ignores range parameters.
  - L151: `InvalidDealsResponseError` check prevents fallback from masking corrupt successful responses.
  - L211–260: The `placeholderCacheRef` pattern with identity stability prevents React 19 infinite render loops (documented bug RTX5-MOBILE-2).
  - L265, L302: `runSessionBoundQuery` ensures cache isolation across broker sessions.
  - L287–294: Progressive `onProgress` cache writes enable the UI to render page 1 immediately without waiting for all pages.
  - L308: `structuralSharing: false` is explicitly set to avoid object identity issues with React 19's `useSyncExternalStore`.

- **Issues, Bugs & Risks:**
  - L227–229: `queryClient.getQueryData?.` uses optional chaining, suggesting the method might not exist in all TanStack Query versions. This could silently return `undefined` and cause unexpected behavior.
  - L289–292: Inside the `onProgress` callback, `queryClient.setQueryData?.` is called with a freshly constructed object. This could cause unnecessary re-renders if the partial data hasn't changed.
  - L317, L376, L415: The return statement `{ ...query, data: query.data?.deals, ... }` spreads the entire query result and overrides `data`. This could cause confusion if consumers expect `query.data` to be the raw `DealHistoryResult` rather than the unwrapped `deals` array.
  - L354: `queryClient.getQueryData<DealHistoryResult>(queryKey)` does not use optional chaining, unlike L227 and L271. This inconsistency could cause runtime errors if the query cache is empty.

- **Recommended Changes & Improvements:**
  - Standardize optional chaining usage for `queryClient.getQueryData` calls (use `?.` consistently).
  - Add TypeScript strict null checks for `query.data` before accessing `.deals` in the return statements.
  - Document the return type contract explicitly (e.g., `data: Deal[]` not `DealHistoryResult`) to avoid consumer confusion.
  - Consider adding a test case for the incremental delta refresh path to ensure `mergeChartDealHistory` correctly handles edge cases (empty previous, missing `from`).


---
<!-- chunk:m07-c004 in=9036 out=10096 verified=true -->

## `src/query/dealsHistory.ts` (Lines 1–149 of 149)

- **Purpose:** Pure helper utilities for deal history queries. This file provides: (1) deterministic deal deduplication keys, (2) session-scoped query key construction, (3) merging primary and fallback deal sources with deduplication, (4) detection of backend errors caused by unsupported `from`/`to` range parameters (enabling a retry-without-range fallback strategy), and (5) filtering deals by Unix-second time windows across mixed timestamp units (seconds, ms, microseconds, nanoseconds). It serves as a pure-logic module with no side effects, consumed by TanStack Query hooks higher up the call chain.
- **Why We Use It:** Deal history can arrive from two backend sources: a primary `/account/deals` endpoint and a fallback `/deals/{login}` endpoint. The merge/dedup logic prevents duplicate deal records when both sources return overlapping data. The `shouldRetryDealsWithoutRange` function enables a graceful degradation pattern — if the backend rejects optional `from`/`to` query parameters, the query can retry without them rather than surfacing an error to the user. The time-range filter normalizes heterogeneous timestamps from different broker backends that may use varying precision units.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L8:** File-level header comment block. Documents the file's purpose as pure helper utilities for deal history queries, enumerating the four responsibilities: query key building, deduplication, error detection for range parameters, and time-range filtering.
  - **L10–L11:** Imports the `Deal` DTO type from `../api/deals`. This is a type-only import (`import type`), ensuring no runtime dependency on the deals API module for type-checking purposes.
  - **L13–L14:** Imports `coerceTimestampToMs` from the history date range feature module. This normalizer converts timestamps in seconds, milliseconds, microseconds, or nanoseconds into milliseconds, enabling cross-unit timestamp comparison.
  - **L16–L35:** `dealIdentity` — a private helper that computes a deterministic deduplication key for a `Deal` record. First tries `Number(deal.ticket)`; if the result is a finite number greater than zero, returns `ticket:{ticket}` (L19–L20). Otherwise falls back to a composite key of nine deal attributes joined by colons (L23–L34): `account_login`, `order_ticket`, `position_ticket`, `symbol`, `entry`, `action`, `time`, `volume`, `price`. Uses nullish coalescing (`??`) to provide empty-string defaults for potentially undefined fields.
  - **L37–L43:** `buildAccountDealsQueryKey` — an exported function that builds a TanStack Query cache key tuple. Takes `cacheNamespace`, `login`, optional `from`, and optional `to`. The key array is `['accountDeals', cacheNamespace, login ?? 'session', from ?? null, to ?? null]`. The `as const` assertion ensures the tuple type is immutable and suitable for TanStack Query's cache key type inference.
  - **L45–L69:** `mergeDealHistorySources` — an exported function that merges primary `accountDeals` with fallback `loginDeals`, prioritizing the primary source. Creates a `Set<string>` to track seen identities and a `merged: Deal[]` array. First loop (L54–L57) adds all primary deals unconditionally. Second loop (L60–L66) only appends fallback deals whose identity key has not been seen. This ensures primary deals are authoritative on duplicates.
  - **L71–L93:** `getRangeErrorText` — a private helper that extracts and lowercases error message text from an unknown error object. Defensively checks for object type (L73), casts to `Record<string, unknown>`. Safely navigates `record.response` (L75–L77), then `record.data` or `response?.data` (L79–L82). Collects four potential message fields (`message`, `message`, `error`, `detail`) from the root record and data sub-record, filters to string types, joins with spaces, and lowercases the result.
  - **L95–L117:** `shouldRetryDealsWithoutRange` — an exported function that returns `true` only when the error explicitly indicates the backend rejects optional `from`/`to` range parameters. Checks error is an object (L97), extracts status from `record.status` or `response?.status` (L103–L105). Only proceeds for HTTP 400 or 422 (L108). Uses two regex tests: `namesRangeField` checks for `from`, `to`, `date range`, or `time range` in the error text (L113); `rejectsField` checks for rejection keywords like `unsupported`, `not supported`, `unknown`, `unexpected`, etc. (L114). Both must be true for retry (L116).
  - **L119–L123:** `normalizeDealTimeSeconds` — a private helper that converts a deal timestamp of any unit (seconds, ms, us, ns, or ISO string) into Unix seconds by first normalizing to milliseconds via `coerceTimestampToMs`, then dividing by 1000.
  - **L125–L148:** `filterDealsByTimeRange` — an exported function that filters deals to a half-open interval `[from, to)`. Returns the original array unfiltered when both bounds are null/undefined (L132, fast path). For each deal, normalizes `deal.time` to seconds (L135). Keeps deals with unparseable timestamps (L138, prevents silent data loss). Enforces inclusive lower bound `from` (L141) and exclusive upper bound `to` (L144).
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Primary endpoint: `GET /account/deals` (referenced in L53 comment)
  - Fallback endpoint: `GET /deals/{login}` (referenced in L59 comment)
  - Both accept optional `from`/`to` query parameters (Unix seconds) for time-range filtering.
  - Status codes 400/422 with range-related error text trigger retry-without-range.
  - No WebSocket events, Binary TCP opcodes, or timeout/retry configurations in this pure-logic module.
- **Strengths:**
  - L19–L20: Preferring `ticket` as dedup key is robust — numeric ticket IDs are the most stable unique identifiers.
  - L54–L66: The merge strategy correctly prioritizes the primary source, ensuring authoritative data wins.
  - L73, L80–L82, L97: Defensive type checking on `unknown` error objects prevents runtime crashes from malformed error shapes.
  - L108: Restricting retry detection to 400/422 status codes avoids false-positive retries on 5xx server errors.
  - L132: Fast-path return when no bounds are specified avoids unnecessary array allocation.
  - L138: Keeping unparseable timestamps is a deliberate, documented choice to prevent silent data loss.
- **Issues, Bugs & Risks:**
  - L23–L34: The composite fallback key joins nine fields with `:`, but if any field value contains a colon (e.g., an ISO timestamp like `2024-01-01T00:00:00`), the key becomes ambiguous. Two different deals could produce the same concatenated string if colons shift field boundaries. This is a theoretical edge case but could cause incorrect deduplication.
  - L84–L92: `getRangeErrorText` joins four fields with spaces. If `record.message` is `"from"` and `dataRecord?.error` is `"to"`, the combined text could match both regex patterns even though neither field independently names a range parameter in context. This is a minor false-positive risk.
  - L113: The regex `\b(from|to|date range|time range)\b` could match unrelated words in error messages (e.g., "from" as a preposition). However, the conjunction with `rejectsField` at L116 mitigates this.
  - No memory leak or race condition risks — this is a pure-logic module with no state or async operations.
- **Recommended Changes & Improvements:**
  - L23–L34: Consider using a non-printable delimiter (e.g., `\x00` or `\u001F`) instead of `:` for the composite key to eliminate ambiguity when field values contain colons.
  - L90: Consider using `.filter(Boolean)` or explicitly handling the case where all four fields are undefined — the current implementation returns an empty string, which is correct but could be made more explicit.

---

## `src/query/equityHistory.ts` (Lines 1–77 of 77)

- **Purpose:** TanStack Query hook (`useEquityHistory`) for fetching historical account equity curve data points from `GET /account/{login}/equity?from&to`. Scoped to the active broker session and account login. Powers equity performance charts across selectable lookback periods (`1d`, `7d`, `30d`, `90d`, `1y`).
- **Why We Use It:** Equity history visualization is a core analytics feature for a trading terminal. The hook encapsulates session isolation (preventing equity data leakage across accounts), proper cache key construction (namespace + period), and automatic polling every 60 seconds to keep the equity curve fresh. The `runSessionBoundQuery` wrapper ensures responses are only committed if the originating session is still active.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L10:** File-level header comment. Documents the hook's purpose, the endpoint (`GET /account/{login}/equity?from&to`), contract version (v3), and UI usage (equity charts with lookback period selectors).
  - **L12–L14:** JSDoc comment reiterating the endpoint contract for `GET /account/{login}/equity?from&to` (contract v3).
  - **L16–L17:** Imports `useQuery` from `@tanstack/react-query`. Standard TanStack Query hook for declarative data fetching with caching.
  - **L19–L24:** Imports `DEFAULT_EQUITY_HISTORY_PERIOD`, `getEquityHistory`, and `EquityDataPoint` type from `../api/equityHistory`. The fetcher function and default period constant are the API-layer responsibilities; the type defines the response shape.
  - **L26–L31:** Imports session-scoping helpers: `getSessionQueryCacheNamespace`, `runSessionBoundQuery`, and `useActiveBrokerQuerySession`. These ensure equity history is isolated per broker session and responses are gated by session validity.
  - **L33–L34:** Exports `EQUITY_HISTORY_KEY = 'equityHistory'` — the root cache key identifier used for cache invalidation and debugging.
  - **L36–L40:** `getEquityHistoryQueryKey` — exported function building a session-scoped query key tuple `[EQUITY_HISTORY_KEY, cacheNamespace, period]`. The `as const` assertion produces a readonly tuple for TanStack Query's type system.
  - **L42–L46:** JSDoc for `useEquityHistory` hook. Documents the `period` parameter with valid values (`'1d'`, `'7d'`, `'30d'`, `'90d'`, `'1y'`).
  - **L47:** Hook signature: `useEquityHistory(period: string = DEFAULT_EQUITY_HISTORY_PERIOD)`. Default period comes from the API module constant.
  - **L49:** `useActiveBrokerQuerySession()` — reads the active authenticated broker session snapshot from React context.
  - **L52:** `getSessionQueryCacheNamespace(session)` — resolves the session's immutable cache namespace string.
  - **L55:** `session?.accountLogin` — extracts the authenticated account login number from the session.
  - **L58:** `const enabled = Boolean(session) && Boolean(login)` — the query is only enabled when both a session exists and a login is present. This prevents unnecessary network calls during logout or session transitions.
  - **L61–L75:** `useQuery<EquityDataPoint[], Error>({...})` call:
    - L63: `queryKey` combines `EQUITY_HISTORY_KEY`, `cacheNamespace`, and `period`.
    - L66–L69: `queryFn` wraps `getEquityHistory(login!, period)` inside `runSessionBoundQuery(cacheNamespace, ...)`. The non-null assertion `login!` is safe because `enabled` guarantees `login` is truthy. The session-bound wrapper discards responses if the session changed between request initiation and completion.
    - L72: `enabled` gates network execution.
    - L73: `staleTime: 60000` — 1 minute before data is considered stale.
    - L74: `refetchInterval: enabled ? 60000 : false` — re-polls every 60 seconds while enabled, stops polling when disabled.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /account/{login}/equity?from&to` (contract v3)
  - Query parameters: `from` and `to` define the lookback period.
  - Response type: `EquityDataPoint[]` — array of equity data points.
  - No explicit timeout or retry configuration (uses TanStack Query defaults).
- **Strengths:**
  - L58: The `enabled` guard requires both session and login, preventing stale cache hits during session transitions.
  - L66–L69: `runSessionBoundQuery` prevents stale responses from being committed if the user switches accounts mid-request.
  - L73–L74: Consistent 60-second staleTime and refetchInterval keep equity data reasonably fresh without excessive polling.
  - L37–L40: Exported query key builder enables external cache invalidation (e.g., after trade execution).
- **Issues, Bugs & Risks:**
  - L74: `refetchInterval: enabled ? 60000 : false` — the `enabled` variable is captured at render time. If `enabled` toggles rapidly (session changes), the polling interval may flicker. TanStack Query handles this internally, so the practical risk is low.
  - No `retry` configuration — uses TanStack Query's default retry behavior (typically 3 retries with exponential backoff). For equity history, this is reasonable but could be made explicit.
  - L68: Non-null assertion `login!` — while safe given the `enabled` guard, this pattern is fragile if future refactoring moves the guard or changes the condition.
- **Recommended Changes & Improvements:**
  - Consider adding explicit `retry: 2` or `retry: 3` to match the intended resilience level rather than relying on defaults.
  - Consider adding `refetchOnWindowFocus: true` if equity charts should refresh when the user returns to the app, which is common for analytics dashboards.

---

## `src/query/health.ts` (Lines 1–66 of 66)

- **Purpose:** TanStack Query hook (`useHealth`) for polling the broker gateway's health endpoint (`GET /health`). Scoped to the active broker session. Powers the gateway connection/server status badge on the Accounts screen, polling every 30 seconds while the app is in the foreground.
- **Why We Use It:** Real-time health monitoring is essential for a trading terminal — users need immediate visibility into gateway connectivity. The `useAppForeground` hook ensures the app doesn't waste battery/data polling while backgrounded. The session-scoped cache namespace prevents health status from leaking across broker sessions.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L9:** File-level header comment. Documents the hook's purpose, the endpoint (`GET /health`), and UI usage (gateway connection badge on Accounts screen, active only while screen is focused).
  - **L11–L13:** Imports `useQuery` from `@tanstack/react-query`.
  - **L15–L16:** Imports `getHealth` fetcher and `HealthResponse` DTO type from `../api/health`.
  - **L18–L23:** Imports session-scoping helpers (`getSessionQueryCacheNamespace`, `runSessionBoundQuery`, `useActiveBrokerQuerySession`) from `./authenticatedQueryScope`.
  - **L25–L26:** Imports `useAppForeground` from `../hooks/useAppForeground`. This React hook tracks whether the app is in the foreground, enabling battery-efficient polling.
  - **L28–L29:** Exports `HEALTH_KEY = 'health'` — root cache key identifier for health status entries.
  - **L31–L33:** `getHealthQueryKey` — exported function building a session-scoped query key `[HEALTH_KEY, cacheNamespace]`. Uses `as const` for type safety.
  - **L35–L38:** JSDoc for `useHealth` hook. Documents 30-second polling while in foreground for connectivity monitoring.
  - **L39:** Hook signature: `useHealth(enabled = true)`. Accepts an external `enabled` flag for consumer-level control.
  - **L41:** `useActiveBrokerQuerySession()` — reads the active broker session.
  - **L42:** `useAppForeground()` — reads the foreground state of the app.
  - **L45:** `getSessionQueryCacheNamespace(session)` — resolves the session's cache namespace.
  - **L47–L49:** `const isEnabled = enabled && Boolean(session) && appForeground` — triple-gated: caller allows it, session exists, and app is in foreground. The comment at L48 explicitly documents that health should never be polled while backgrounded.
  - **L52–L65:** `useQuery<HealthResponse, Error>({...})` call:
    - L54: `queryKey` uses `getHealthQueryKey(cacheNamespace)`.
    - L57: `queryFn` wraps `getHealth` inside `runSessionBoundQuery(cacheNamespace, getHealth)`.
    - L60: `enabled: isEnabled`.
    - L61: `staleTime: 15000` — 15 seconds before stale (half the poll interval).
    - L62: `refetchInterval: isEnabled ? 30000 : false` — 30-second polling only when enabled.
    - L63: `retry: 1` — only 1 retry for health checks, avoiding cascading failures during gateway outages.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /health` — broker gateway health endpoint.
  - Response type: `HealthResponse` — contains gateway status information.
  - No request parameters, headers, or query parameters.
  - Retry: 1 retry (explicit, at L63).
  - Polling: 30-second interval, foreground-only.
- **Strengths:**
  - L49: Triple-gated `isEnabled` (caller + session + foreground) is the most robust enable pattern among the hooks in this audit.
  - L63: Explicit `retry: 1` prevents health check retry storms during gateway outages.
  - L61: `staleTime: 15000` is well-chosen — half the poll interval ensures data is fresh but not aggressively invalidated.
  - L26: The `useAppForeground` hook is a best-practice pattern for mobile apps to avoid background polling.
- **Issues, Bugs & Risks:**
  - None observed in this slice. The hook is well-structured with clear enable/disable logic and appropriate retry/staleTime configuration.
- **Recommended Changes & Improvements:**
  - Consider adding `refetchOnWindowFocus: true` to immediately refresh health status when the app returns to the foreground, rather than waiting for the next 30-second poll interval.
  - Consider exporting `HEALTH_KEY` as a more descriptive constant like `HEALTH_QUERY_KEY_ROOT` to avoid collision with other potential `HEALTH_KEY` exports in the codebase.

---

## `src/query/instruments.ts` (Lines 1–77 of 77)

- **Purpose:** TanStack Query hook (`useInstrumentMeta`) for fetching detailed contract specifications for a trading symbol (digits, contract size, min/max/step volume, stops level, margin rate, swap rates, trading sessions). Scoped to the active broker session namespace. Powers the Symbol Specification / Properties screen, lot step/min/max validation on the Order Ticket, and SL/TP stops-level distance checks.
- **Why We Use It:** Instrument metadata is critical for order validation — lot sizes, stops levels, and margin rates must be accurate to prevent invalid order submissions. The `placeholderData` pattern seeds data from the in-memory instrument metadata cache (pre-primed by `useMarketSymbols` catalog loading) so the UI renders contract specs with zero lag when opening Symbol Properties or Order Ticket.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** File-level header comment. Documents the hook's purpose, the data it provides (contract specifications), UI usage (Symbol Details Screen, Order Ticket validation), and the `placeholderData` optimization from the catalog-primed metadata cache.
  - **L17–L18:** Imports `useCallback` from React. Used to keep `placeholderData` callback identity stable across renders, preventing unnecessary refetches.
  - **L20–L21:** Imports `useQuery` from `@tanstack/react-query`.
  - **L23–L24:** Imports `fetchInstrumentMeta`, `getCachedInstrumentMeta`, and `InstrumentMetaDTO` from `../api/instruments`. The fetcher retrieves from the network; the cache reader provides synchronous in-memory access.
  - **L26–L27:** Imports `normalizeSymbol` from `../domain/symbols`. Ensures query keys use canonical uppercase symbol identifiers for consistent cache indexing.
  - **L29–L33:** Imports session-scoping helpers (`getSessionQueryCacheNamespace`, `useActiveBrokerQuerySession`) from `./authenticatedQueryScope`.
  - **L35–L36:** Exports `INSTRUMENT_META_QUERY_VERSION = 'instrument-meta-v4'`. A version tag embedded in the query key schema enables cache invalidation when the backend contract changes.
  - **L38–L40:** JSDoc for `useInstrumentMeta` hook.
  - **L41:** Hook signature: `useInstrumentMeta(symbol: string, enabled = true)`.
  - **L43:** `useActiveBrokerQuerySession()` — reads the active broker session.
  - **L46:** `normalizeSymbol(symbol)` — normalizes the symbol to canonical uppercase for cache key consistency.
  - **L49:** `getSessionQueryCacheNamespace(session)` — resolves the session's cache namespace.
  - **L52:** `const isEnabled = enabled && Boolean(session) && !!normalizedSymbol` — triple gate: caller enabled, session exists, and symbol is non-empty after normalization.
  - **L54–L58:** `resolvePlaceholderData` — a `useCallback`-wrapped function that reads from the in-memory metadata cache via `getCachedInstrumentMeta(normalizedSymbol || symbol, cacheNamespace)`. Dependencies are `[cacheNamespace, normalizedSymbol, symbol]`. The fallback to raw `symbol` handles the edge case where `normalizedSymbol` is empty.
  - **L61–L75:** `useQuery({...})` call:
    - L63: `queryKey: ['instrument', cacheNamespace, INSTRUMENT_META_QUERY_VERSION, normalizedSymbol]` — 4-element key with schema versioning.
    - L66: `queryFn: () => fetchInstrumentMeta(symbol, cacheNamespace)` — fetches from network. Note: uses raw `symbol` (not normalized), which may differ from the cache key's `normalizedSymbol`.
    - L69: `enabled: isEnabled`.
    - L72: `placeholderData: resolvePlaceholderData` — seeds from catalog-primed cache.
    - L73: `staleTime: 1000 * 60 * 60` — 1 hour, since specs rarely change.
    - L74: `retry: 1` — limited retry for backend compatibility.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /instruments/{symbol}` or catalog fallback (L65 comment).
  - Response type: `InstrumentMetaDTO` — contains contract specifications (digits, contract size, volume limits, stops level, margin rate, swap rates, sessions).
  - Query key includes schema version `instrument-meta-v4` for cache busting.
  - Retry: 1 (explicit at L74).
- **Strengths:**
  - L36: Version-tagged query keys (`instrument-meta-v4`) enable clean cache invalidation when the backend schema evolves.
  - L55–L58: `useCallback` for `placeholderData` prevents unnecessary refetches from callback identity changes.
  - L73: 1-hour `staleTime` is appropriate for contract specifications that rarely change.
  - L46: Symbol normalization ensures consistent cache keys regardless of input casing.
- **Issues, Bugs & Risks:**
  - L66: `fetchInstrumentMeta(symbol, cacheNamespace)` uses the raw `symbol` parameter, but the `queryKey` at L63 uses `normalizedSymbol`. If the API endpoint is case-sensitive, this mismatch could cause issues. However, the API layer likely handles normalization internally.
  - L56: `getCachedInstrumentMeta(normalizedSymbol || symbol, cacheNamespace)` — if `normalizedSymbol` is empty string (which would make `isEnabled` false at L52), this code path is never reached. However, the `|| symbol` fallback is defensive but could mask a normalization bug.
  - No `refetchOnWindowFocus` configuration — instrument metadata may become stale if the user navigates away and back after a long period.
- **Recommended Changes & Improvements:**
  - Consider adding `refetchOnWindowFocus: true` to ensure instrument metadata is fresh when the user returns to the screen.
  - Consider using `normalizedSymbol` consistently in both the query key and the `queryFn` call for symmetry, unless the API layer explicitly requires the raw symbol.

---

## `src/query/liveSymbolQuoteContext.ts` (Lines 1–32 of 32)

- **Purpose:** A context-binding guard for single-symbol live quote hooks. Prevents stale quote data from "leaking" across symbol changes by verifying that `quote.symbol` matches the `requestedSymbol` before returning the quote. This addresses a specific React pattern where `useState` preserves the previous render's state during the first render after a prop change.
- **Why We Use It:** In a trading terminal, live quotes are symbol-specific. If the user switches from EURUSD to GBPUSD, the previous EURUSD quote must not be displayed under the GBPUSD symbol. This guard ensures data integrity by returning `undefined` when the quote's embedded symbol doesn't match the requested symbol.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L7:** File-level header comment. Explains the purpose: preventing previous symbol's quote data from escaping under a newly requested symbol. References the React `useState` behavior where state is preserved for one render after a prop change.
  - **L9–L10:** Imports `normalizeSymbol` from `../domain/symbols`. Used to normalize both the requested symbol and the quote's symbol for comparison.
  - **L12–L15:** Defines `SymbolScopedQuote` type — a minimal shape with an optional `symbol?: string | null` field. This is the minimum contract required to verify a quote snapshot's symbol ownership.
  - **L17–L20:** JSDoc explaining the React state preservation issue: "React state is preserved for one render when a hook argument changes. Never let that previous symbol snapshot escape under the newly requested symbol."
  - **L21–L31:** `resolveContextBoundLiveSymbolQuote` — an exported generic function `<T extends SymbolScopedQuote>`. Takes `requestedSymbol: string` and `quote: T | undefined`. Returns `T | undefined`.
    - L26: `normalizeSymbol(requestedSymbol)` — normalizes the caller's requested symbol to canonical uppercase.
    - L27: `normalizeSymbol(quote?.symbol ?? '')` — safely accesses the quote's symbol with nullish coalescing.
    - L30: Returns the quote only when both keys are non-empty (`requestedSymbolKey`) and identical (`quoteSymbolKey === requestedSymbolKey`). Otherwise returns `undefined`. This is a strict equality check that prevents stale data from appearing under a different symbol.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure utility function with no network calls.
- **Strengths:**
  - L21: Generic type parameter `<T extends SymbolScopedQuote>` preserves the full quote type while requiring the `symbol` field — excellent type safety.
  - L30: The strict equality check with non-empty validation prevents both stale data and empty/undefined symbol edge cases.
  - L26–L27: Normalizing both sides of the comparison ensures case-insensitive matching.
  - The file is small, focused, and well-documented — a single-responsibility utility.
- **Issues, Bugs & Risks:**
  - None observed in this slice. The implementation is correct and addresses a real React rendering issue.
- **Recommended Changes & Improvements:**
  - Consider adding a unit test that explicitly verifies the scenario where `requestedSymbol` changes but the quote still holds the old symbol — this is the exact bug this function prevents.
  - Consider exporting the `SymbolScopedQuote` type to allow consumers to type their own quote objects without duplicating the shape.

---

## `src/query/market.ts` (Lines 1–117 of 117)

- **Purpose:** TanStack Query hook (`useMarketSymbols`) for loading the complete list of tradable symbols from the broker's instrument catalog. Supports two modes: authenticated broker sessions (using `fetchInstrumentCatalogResponse`) and logged-out public demo market mode (using `getOrrnnDemoPublicMarketCatalog`). Powers the "Add Asset" / symbol search picker on the Quotes screen and the "Select Symbol" dropdown on the Chart screen. Also primes the in-memory instrument metadata cache for downstream consumers like `useInstrumentMeta`.
- **Why We Use It:** The market symbols catalog is the entry point for all symbol-specific functionality. Without it, users cannot select symbols to trade, view quotes, or access instrument specifications. The dual-mode support (authenticated + public demo) enables a guest browsing experience without requiring authentication. The `commitApiJson` pattern ensures responses are only committed if the session is still valid.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L14:** File-level header comment. Documents the hook's purpose, the dual-mode support (broker catalog vs. public demo), UI usage (Add Asset picker, Chart dropdown), and the cache priming side effect for `useInstrumentMeta`.
  - **L17–L18:** Imports `useSyncExternalStore` from React. Used to observe public guest broker selection changes without React's state management overhead.
  - **L20–L21:** Imports `useQuery` from `@tanstack/react-query`.
  - **L23–L24:** Imports `commitApiJson` from `../api/apiClient`. This is a session-guarded JSON commit helper that verifies the session is still active before committing response data.
  - **L26–L27:** Imports `fetchInstrumentCatalogResponse` and `primeInstrumentMetaCacheFromCatalogPayload` from `../api/instruments`. The first fetches the full catalog; the second primes the per-symbol metadata cache.
  - **L29–L30:** Imports `extractMarketSymbols` from `../domain/marketSymbols`. Extracts symbol strings from any catalog payload shape.
  - **L32–L36:** Imports session-scoping helpers (`getSessionQueryCacheNamespace`, `useActiveBrokerQuerySession`) from `./authenticatedQueryScope`.
  - **L38–L39:** Imports `useUserPreferences` from `../state/userPreferences`. Reads `isLoggedIn` and `brokerId` to determine the current mode.
  - **L41–L42:** Imports `getPublicBrokerContext` and `subscribePublicBrokerContext` from `../state/publicBrokerContext`. Provides subscription to guest public broker context updates.
  - **L44–L49:** Imports `getOrrnnDemoPublicMarketCatalog`, `isOrrnnDemoPublicMarketSelection`, and `ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE` from `../api/orrnnDemoPublicMarket`. These support the public demo market mode.
  - **L51–L53:** JSDoc for `useMarketSymbols` hook.
  - **L54:** Hook signature: `useMarketSymbols(enabled = true)`.
  - **L56:** `useActiveBrokerQuerySession()` — reads the active broker session.
  - **L59:** `useUserPreferences((state) => state.isLoggedIn)` — selector for login state.
  - **L62:** `useUserPreferences((state) => state.brokerId)` — selector for selected broker ID.
  - **L64–L69:** `useSyncExternalStore(subscribePublicBrokerContext, getPublicBrokerContext, getPublicBrokerContext)` — subscribes to external store changes. The third argument is the server-side snapshot (same getter), which is appropriate for React Native (no SSR).
  - **L72–L75:** `isOrrnnDemoPublicMarketSelection({ brokerId: selectedBrokerId, isLoggedIn })` — determines if the app is in tokenless ORRNN public demo market mode.
  - **L78:** `getSessionQueryCacheNamespace(session)` — resolves the authenticated session's cache namespace.
  - **L81–L83:** Cache namespace selection: uses `ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE` for public demo mode, otherwise uses the authenticated session namespace.
  - **L86:** `const isEnabled = enabled && (isPublicDemoMarket || Boolean(session))` — enables when caller allows and either public demo mode is active or an authenticated session exists.
  - **L89–L116:** `useQuery({...})` call:
    - L91: `queryKey: ['market', cacheNamespace, 'symbols', 'instrument-catalog-v3']` — includes schema version for cache busting.
    - L92–L110: `queryFn` is an async function with two branches:
      - L94–L97: If `isPublicDemoMarket`, loads the public demo catalog via `getOrrnnDemoPublicMarketCatalog()` and returns `catalog.symbols`.
      - L99–L109: Otherwise, uses `fetchInstrumentCatalogResponse(authenticatedCacheNamespace)` for the broker's full instrument catalog. The comment at L99–L102 explains why the feed-status endpoint was replaced (it only showed already-added symbols). Uses `commitApiJson` to verify the session is still active, primes per-symbol metadata via `primeInstrumentMetaCacheFromCatalogPayload`, and returns the extracted symbol list via `extractMarketSymbols`.
    - L111: `enabled: isEnabled`.
    - L114: `staleTime: 1000 * 60 * 5` — 5-minute cache duration.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Authenticated mode: Full instrument catalog endpoint (via `fetchInstrumentCatalogResponse`).
  - Public demo mode: ORRNN demo market catalog (via `getOrrnnDemoPublicMarketCatalog`).
  - Query key schema version: `instrument-catalog-v3`.
  - No explicit retry or timeout configuration.
- **Strengths:**
  - L64–L69: `useSyncExternalStore` is the correct React pattern for subscribing to external store changes without unnecessary re-renders.
  - L72–L75: Dual-mode support enables a seamless guest browsing experience.
  - L99–L102: The comment explicitly documents why the feed-status endpoint was replaced — this is excellent engineering documentation.
  - L106–L108: `commitApiJson` with session verification prevents stale responses from being committed after account switches.
  - L107: Priming the metadata cache from the catalog response is a clever optimization that reduces downstream network calls.
- **Issues, Bugs & Risks:**
  - L64–L69: `useSyncExternalStore` is called inside a custom hook, which is valid but means the subscription is re-established on every render of `useMarketSymbols`. If the component using this hook re-renders frequently, this could be inefficient. However, `useSyncExternalStore` is designed to handle this correctly.
  - L86: The `isEnabled` condition `isPublicDemoMarket || Boolean(session)` could be true for a brief moment during session transitions when `session` is undefined but `isPublicDemoMarket` is true. This is likely intentional (public demo mode should work without authentication).
  - No `refetchOnWindowFocus` configuration — the catalog may become stale if the user returns to the app after a long period. Given the 5-minute `staleTime`, this is likely acceptable.
- **Recommended Changes & Improvements:**
  - Consider adding `refetchOnWindowFocus: true` to ensure the symbol catalog is fresh when the user returns to the app, especially if new symbols were added to the broker's catalog.
  - Consider extracting the `isPublicDemoMarket` logic into a separate hook or selector to improve testability and reduce coupling.

---

## `src/query/marketStatus.ts` (Lines 1–103 of 103)

- **Purpose:** TanStack Query hook (`useMarketStatus`) for querying whether a specific trading symbol's market session is currently open or closed. Uses `GET /api/v2/market/status/{symbol}`. Scoped to the active broker session namespace. Powers Market Open/Closed status badges and trade-availability checks on the Chart screen, Order Ticket screen, and Symbol Specification screen.
- **Why We Use It:** Market status is critical for trading terminals — users need to know if they can place orders. The hook supports a separate `pollingEnabled` flag so a pre-warmed Chart surface can read or fetch market status once without polling every 30 seconds while the Chart tab is hidden. This separation of "initial fetch" and "continuous polling" is a key design decision for performance.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** File-level header comment. Documents the hook's purpose, the endpoint (`GET /api/v2/market/status/{symbol}`), UI usage (status badges, trade-availability checks), and the `pollingEnabled` flag for controlling background polling.
  - **L17–L23:** JSDoc for the hook. Documents the hook name, endpoint, and 30-second polling behavior.
  - **L25–L26:** Imports `useQuery` from `@tanstack/react-query`.
  - **L28–L29:** Imports `fetchMarketStatus` from `../api/marketStatus`. The API fetcher for the market status endpoint.
  - **L31–L32:** Imports `useUserPreferences` from `../state/userPreferences`. Used to check the persisted login flag.
  - **L34–L39:** Imports session-scoping helpers (`getSessionQueryCacheNamespace`, `runSessionBoundQuery`, `useActiveBrokerQuerySession`) from `./authenticatedQueryScope`.
  - **L41–L42:** Exports `MARKET_STATUS_KEY = 'market-status'` — root cache key identifier.
  - **L44–L48:** `getMarketStatusQueryKey` — exported function building a session-scoped query key `[MARKET_STATUS_KEY, cacheNamespace, symbol]`. Uses `as const` for type safety.
  - **L50–L52:** JSDoc for `useMarketStatus` hook.
  - **L53–L57:** Hook signature: `useMarketStatus(symbol: string, enabled = true, pollingEnabled = enabled)`. The third parameter `pollingEnabled` defaults to `enabled`, allowing callers to control polling independently.
  - **L59:** `useActiveBrokerQuerySession()` — reads the active broker session.
  - **L62:** `getSessionQueryCacheNamespace(session)` — resolves the session's cache namespace.
  - **L65:** `useUserPreferences((state) => state.isLoggedIn)` — checks the persisted login flag.
  - **L68:** `const isEnabled = enabled && isLoggedIn && Boolean(session) && !!symbol` — quadruple gate: caller enabled, user logged in, session exists, and symbol is non-empty.
  - **L71:** `const isPollingEnabled = isEnabled && pollingEnabled` — polling is only enabled if both `isEnabled` and `pollingEnabled` are true.
  - **L74–L101:** `useQuery({...})` call:
    - L76: `queryKey` uses `getMarketStatusQueryKey(cacheNamespace, symbol)`.
    - L79–L82: `queryFn` wraps `fetchMarketStatus(symbol)` inside `runSessionBoundQuery(cacheNamespace, ...)`.
    - L85: `enabled: isEnabled`.
    - L88: `staleTime: 25_000` — 25 seconds, just under the 30-second poll interval. This ensures data is considered fresh between polls but is invalidated before the next poll.
    - L91: `refetchInterval: isPollingEnabled ? 30_000 : false` — 30-second polling only when polling is enabled.
    - L94: `refetchOnWindowFocus: isPollingEnabled` — refetches on window focus only when polling is enabled.
    - L97: `refetchOnReconnect: isPollingEnabled` — refetches on network reconnect only when polling is enabled.
    - L100: `retry: 1` — single retry for transient failures.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/v2/market/status/{symbol}` — market status endpoint.
  - Path parameter: `symbol` — the trading symbol to query.
  - Response: Market status information (open/closed state).
  - Retry: 1 (explicit at L100).
  - Polling: 30-second interval, configurable via `pollingEnabled`.
- **Strengths:**
  - L53–L57: The `pollingEnabled` parameter design is excellent — it allows pre-warmed chart surfaces to fetch market status once without unnecessary polling.
  - L68: Quadruple gate (`enabled && isLoggedIn && Boolean(session) && !!symbol`) is the most comprehensive enable condition in this audit.
  - L88: `staleTime: 25_000` is well-chosen — just under the 30-second poll interval ensures data freshness without aggressive invalidation.
  - L91, L94, L97: All three polling-related options (`refetchInterval`, `refetchOnWindowFocus`, `refetchOnReconnect`) are gated by `isPollingEnabled`, providing consistent behavior.
  - L100: Explicit `retry: 1` prevents retry storms for status checks.
- **Issues, Bugs & Risks:**
  - L68: The condition includes `isLoggedIn` but doesn't include `isPublicDemoMarket` support. If market status should be available in public demo mode, this is a gap. However, the market status endpoint may require authentication, making this intentional.
  - L91: `refetchInterval: isPollingEnabled ? 30_000 : false` — the `isPollingEnabled` variable is captured at render time. If `pollingEnabled` changes rapidly, the polling behavior may flicker. TanStack Query handles this internally, so the practical risk is low.
  - No explicit error handling or fallback behavior documented — if the market status endpoint fails, the UI behavior depends on the calling component's error handling.
- **Recommended Changes & Improvements:**
  - Consider documenting the expected behavior when `pollingEnabled` is `false` but `enabled` is `true` — should the hook fetch once and never poll, or should it not fetch at all? The current implementation fetches once (due to `enabled`) but doesn't poll.
  - Consider adding a `refetchOnMount` option to ensure market status is fresh when the component mounts, especially if the user navigates back to a chart after a long period.


---
<!-- chunk:m07-c005 in=9042 out=5937 verified=true -->

## `src/query/orders.ts` (Lines 1–462 of 462)

- **Purpose:** This file provides TanStack Query hooks and utilities for reading historical orders, tracking in-flight market order sides, submitting market orders, and scheduling coalesced background refreshes of account summary and transaction caches. It serves as the bridge between the UI layer and the order API endpoints (`/api/v2/orders`), implementing session-scoped caching with stale-session detection.

- **Why We Use It:** The file abstracts complex order lifecycle concerns (burst detection, coalesced refreshes, session ownership verification) into reusable hooks that prevent race conditions during rapid buy/sell operations. It ensures UI components don't trigger competing read/write cycles while orders are in-flight, which is critical for a trading application where data freshness directly impacts trading decisions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** File header block documenting the module's purpose and UI integration points. Explains that `useOrdersByLoginQuery` powers the History screen's "Orders" tab, `usePendingMarketOrderSides` drives busy indicators on Chart one-click buttons, and `usePlaceOrderExecutor` executes trades from multiple screens while scheduling coalesced refreshes.
  - **L21–29:** JSDoc listing the main exported hooks: `useOrdersByLoginQuery` (paged GET with fallback to `/orders/{login}`), `useAccountOrdersQuery` (JWT-resolved), and `usePlaceOrderMutation` (POST endpoint).
  - **L31–32:** Imports React hooks `useCallback` and `useSyncExternalStore` for stable callbacks and subscribing to external in-flight order stores.
  - **L34–40:** Imports from `marketOrderInFlight` module: `hasPendingMarketOrders`, `isMarketOrderBurstActive`, `isMarketOrderPending`, and `marketOrderRequests` — these track which buy/sell sides are currently pending for a symbol.
  - **L41:** Imports `hasProtectedPositionsMutation` from positions mutation barrier state to defer polling during protected mutations.
  - **L43–44:** Imports TanStack Query hooks and types: `useMutation`, `useQuery`, `useQueryClient`, and `QueryClient`.
  - **L46–47:** Imports `ordersApi` and DTO types `PlaceOrderPayload`, `PlaceOrderResponse` from the orders API layer.
  - **L49–50:** Imports `StaleBrokerSessionError` thrown when broker session changes mid-order.
  - **L52–53:** Imports `redactDiagnosticValue` utility to prevent sensitive tokens/credentials in diagnostic logs.
  - **L55–60:** Imports active broker session owner stamp utilities: `captureActiveBrokerSessionOwnerStamp`, `isActiveBrokerSessionOwnerStampCurrent`, and type `ActiveBrokerSessionOwnerStamp`.
  - **L62–68:** Imports session-scoping helpers: `getSessionQueryCacheNamespace`, `invalidateSessionQueryRoots`, `runSessionBoundQuery`, `useActiveBrokerQuerySession` for per-session query isolation.
  - **L70–71:** Imports `createCoalescedSessionRefreshScheduler` for batching burst-triggered invalidations into a single pass.
  - **L73–74:** Defines and exports `ORDERS_BY_LOGIN_KEY = 'ordersByLogin'` as the root query key for login-parameterized order history.
  - **L76–77:** Defines and exports `ACCOUNT_ORDERS_KEY = 'accountOrders'` as the root query key for JWT-resolved account order history.
  - **L79–87:** Implements `usePendingMarketOrderSides(symbol)` returning a bitmask (1=buy, 2=sell, 3=both) of in-flight market orders. Uses `useSyncExternalStore` with `marketOrderRequests.subscribe` for external store subscription, checks both buy and sell sides per symbol within the session scope, returns 0 as server snapshot (no SSR).
  - **L89–94:** Creates module-level coalesced scheduler `placeOrderCacheRefreshScheduler` with 75ms debounce window. `shouldDefer` predicate returns true during market order bursts or protected positions mutations. Subscribes to `marketOrderRequests.subscribe` for wakeup events when pending orders drain.
  - **L96–107:** Exports `scheduleMarketOrderSummaryRefresh` function that coalesces `accountSummary` and `transactions` cache invalidations for a given namespace. Comment clarifies this never holds up the order request itself — fire-and-forget background refresh.
  - **L109–113:** Defines `getOrdersByLoginQueryKey` helper returning `[ORDERS_BY_LOGIN_KEY, cacheNamespace, login]` tuple for query key construction.
  - **L115–117:** Defines `getAccountOrdersQueryKey` helper returning `[ACCOUNT_ORDERS_KEY, cacheNamespace]` tuple.
  - **L119–127:** Defines `PollingQueryOptions` type with fields: `from`, `to` (date bounds), `enabled`, `refetchInterval`, `refetchOnMount`, `subscribed`.
  - **L129–134:** Implements `resolvePollingRefetchInterval` helper: returns `override ?? fallbackMs` when enabled, otherwise `false` (disabled).
  - **L136–141:** Section header comment block explaining `useOrdersByLoginQuery` uses `GET /api/v2/orders/{login}`, handles real field names (`price_open`/`time_setup`/`time_done`), and powers the History screen's "Orders" tab.
  - **L143–148:** JSDoc for `useOrdersByLoginQuery` explaining it returns 404 if account not owned by session user, and `login` should be undefined to disable the query.
  - **L149–152:** Function signature accepting `login: number | undefined` and optional `PollingQueryOptions`.
  - **L153–154:** Calls `useQueryClient()` to access shared cache for placeholder data fallbacks.
  - **L156–157:** Reads active broker session via `useActiveBrokerQuerySession()`.
  - **L159–160:** Resolves immutable cache namespace via `getSessionQueryCacheNamespace(session)`.
  - **L162–163:** Computes `enabled` flag: requires session existence, non-zero login, and caller's `options.enabled ?? true`.
  - **L165–185:** Implements `resolvePlaceholderData` callback for stable identity across renders. Comment references RTX5-MOBILE-2 bug: prevents React 19 `updateStoreInstance` loops with `structuralSharing: false` and `subscribed` background flips. Falls back to unfiltered orders cache when `previousData` is undefined, trying both with and without `from`/`to` bounds.
  - **L187–206:** Returns `useQuery` observer. Line 190 keys cache by namespace, login, and optional `from`/`to`. Line 191–196 wraps fetch in `runSessionBoundQuery` with comment citing "Contract 6.4: paged /account/orders first, /orders/{login} fallback". Line 199 uses `resolvePlaceholderData`. Line 201 sets `structuralSharing: false`. Line 203 polls every 10 seconds (10,000ms). Line 204 disables background polling. Line 205 respects `refetchOnMount` option.
  - **L209–212:** Section header for `useAccountOrdersQuery` using `GET /api/v2/account/orders` without login param.
  - **L214–219:** JSDoc explaining server resolves account from Bearer token, polls every 10 seconds.
  - **L220–228:** Function signature accepting optional `PollingQueryOptions`. Reads session, resolves namespace, computes `enabled` flag.
  - **L230–243:** Returns `useQuery` observer with session-bound query function calling `ordersApi.getAccountOrders()`. Uses 10-second polling interval, disables background polling, respects `subscribed` and `refetchOnMount` options.
  - **L245–247:** Defines `ORDER_DIAGNOSTICS_ENABLED` flag checking `process.env.EXPO_PUBLIC_DEBUG_CHART_TRADE === 'true'`.
  - **L249–254:** Implements `logOrderDiagnostic` helper that redacts sensitive values when diagnostics enabled.
  - **L256–269:** Implements `logPlaceOrderPayload` logging symbol, side, action, orderType, command, tradeType, volume, priceSource (ask/bid based on side), and raw payload.
  - **L271–294:** Implements `handlePlaceOrderSuccess` validating owner stamp currency, throwing `StaleBrokerSessionError` if stale. Logs response with request side, result status, backend side, raw response. Comment explains API layer owns captured-owner reconciliation; this only refreshes query-backed summaries and must not start competing positions reads.
  - **L296–303:** Defines `PlaceOrderExecutorOptions` type with `onSuccess`, `onError`, `onSettled` callbacks. Comment notes `onSettled` always fires after transport settles, even on broker epoch changes.
  - **L305–343:** Implements `submitPlaceOrderWithCacheUpdate` async function. Lines 312–318 pre-flight check owner stamp namespace and currency. Line 320 logs payload. Lines 322–324 comment: "Market transport can causally refresh credentials before sending." Line 325 calls `ordersApi.placeMarketOrder(payload)`. Line 326 captures settled owner. Lines 327–333 throw `StaleBrokerSessionError` if settled owner is null, namespace mismatch, or not current. Lines 335–340 call `handlePlaceOrderSuccess`. Line 342 returns frozen object with data and settled owner.
  - **L345–349:** Section header for `usePlaceOrderMutation` explaining it refreshes summary caches while API-owned reconciliation publishes positions ledger.
  - **L351–355:** JSDoc describing mutation behavior and that positions are committed by API-owned reconciliation worker.
  - **L356–398:** Implements `usePlaceOrderMutation` hook. Lines 357–359 capture queryClient, session, namespace. Lines 361–367 define `mutationFn` calling `ordersApi.placeMarketOrder` with comment about strong response fence and causal preflight credential refresh. Lines 369–377 define `onMutate` capturing and verifying owner stamp before dispatch. Lines 378–396 define `onSuccess` re-capturing settled owner, checking namespace match, calling `handlePlaceOrderSuccess` inside try-catch to ignore stale sessions (comment: "mutation already completed on the broker").
  - **L400–404:** JSDoc for `usePlaceOrderExecutor` explaining it provides direct synchronous-dispatch for one-click Chart buttons and Order Ticket screen without waiting for mutation observer render turns.
  - **L405–461:** Implements `usePlaceOrderExecutor` returning memoized callback. Lines 410–425 define `callOnError` and `callOnSettled` wrappers that suppress presentation callback exceptions. Lines 427–432 check owner stamp currency, call error/settled and return early if stale. Lines 434–459 fire-and-forget `submitPlaceOrderWithCacheUpdate` with `.then()` checking current owner namespace match before calling `onSuccess`, `.catch()` checking namespace before calling `onError`, and `.finally()` always calling `callOnSettled()`. Line 460 memoizes on `[cacheNamespace, queryClient]`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **GET /api/v2/orders/{login}** — Fetches order history for specific MT5 account login. Returns 404 if account not owned by session user.
  - **GET /api/v2/account/orders** — JWT-resolved order history without login param.
  - **POST /api/v2/orders** — Submits new market orders via `ordersApi.placeMarketOrder(payload)`.
  - **Response fields:** `price_open`, `time_setup`, `time_done` (real field names, not swagger names).
  - **Error type:** `StaleBrokerSessionError` thrown on session mismatch.

- **Strengths:**
  - **L79–87:** Elegant bitmask pattern for tracking buy/sell pending states — single integer encodes multiple boolean states, reducing subscription overhead.
  - **L91–94:** Coalesced scheduler with 75ms window prevents cache thrashing during order bursts while maintaining responsiveness.
  - **L165–185:** Placeholder data fallback chain prevents render loops in React 19 with `structuralSharing: false`, citing specific bug reference RTX5-MOBILE-2.
  - **L271–294:** Owner stamp validation in success handler prevents stale cache updates after broker session changes.
  - **L305–343:** Pre-flight owner validation and post-return settled owner capture handle causal credential refreshes during market transport.
  - **L410–425:** Defensive callback wrappers suppress presentation exceptions, preventing them from being misclassified as broker errors.

- **Issues, Bugs & Risks:**
  - **L84–86:** `useSyncExternalStore` third argument returns `0` as server snapshot — if SSR is used, this could cause hydration mismatches (though likely N/A for mobile).
  - **L195:** `ordersApi.getOrderHistory(login!, ...)` uses non-null assertion; if `login` is undefined, this will throw at runtime despite L163's `enabled` check.
  - **L386–395:** Silent exception swallowing in `onSuccess` catch block could mask real errors — only `StaleBrokerSessionError` should be silently ignored, but catch-all `catch {}` suppresses all errors.
  - **L434:** Fire-and-forget pattern with `void` means promise rejections are unhandled if the caller doesn't provide error callbacks, potentially causing unhandled rejection warnings in production.
  - **L266:** Price source logic (`payload.side === 'buy' ? 'ask' : 'bid'`) assumes binary choice; may need extension for other order types.

- **Recommended Changes & Improvements:**
  - Add explicit type narrowing before L195 to eliminate non-null assertion, or document why it's safe.
  - Replace L393 catch-all with `catch (e) { if (e instanceof StaleBrokerSessionError) { /* ignore */ } else { throw e; } }` to allow non-stale errors to propagate.
  - Add error handling to the fire-and-forget promise at L434 to surface unexpected failures, even if just logging.
  - Consider adding unit tests for the coalesced scheduler deferral logic with concurrent burst scenarios.
  - Add JSDoc explaining the 75ms coalescing window rationale and tradeoffs.

---

## `src/query/pendingOrders.ts` (Lines 1–78 of 78)

- **Purpose:** This file provides a TanStack Query hook (`usePendingOrdersQuery`) for polling active pending limit/stop orders and projecting session-scoped pending orders from the Zustand `usePendingOrdersState` store. It powers the Pending Orders section on the Trade screen and pending order price-level lines on the Chart.

- **Why We Use It:** Pending orders (limit/stop orders waiting to be filled) need a separate query path from market order execution. This hook intelligently defers polling during active market order bursts to avoid conflicts, and uses a Zustand store overlay pattern where the API layer syncs pending orders state independently while the query provides the subscription interface.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File header explaining purpose: `usePendingOrdersQuery` polls active pending limit/stop orders via `listPendingOrders`, projects session-scoped pending orders array from `usePendingOrdersState`. UI integration: powers Trade screen's Pending Orders section and Chart price-level lines. Polls every 10 seconds, returns `EMPTY_PENDING_ORDERS` when namespace mismatch.
  - **L15–16:** Imports `useQuery` and `useQueryClient` from TanStack Query.
  - **L18–19:** Imports `listPendingOrders` API fetcher that retrieves active pending orders and syncs `usePendingOrdersState`.
  - **L21–23:** Imports `hasPendingMarketOrders` from market order in-flight tracker and `hasProtectedPositionsMutation` from positions mutation barrier — both used to defer background polling during bursts.
  - **L25–26:** Imports `EMPTY_PENDING_ORDERS` frozen empty fallback array and `usePendingOrdersState` Zustand store.
  - **L28–29:** Imports session-scoping helpers: `getSessionQueryCacheNamespace`, `runSessionBoundQuery`, `useActiveBrokerQuerySession`.
  - **L31–32:** Defines and exports `PENDING_ORDERS_QUERY_KEY = 'pendingOrders'` as root query key identifier.
  - **L34–36:** JSDoc explaining the hook polls active pending orders and returns session-matched store slice.
  - **L37–38:** Function signature `usePendingOrdersQuery(enabled = true)` with default enabled flag.
  - **L39:** Calls `useQueryClient()` for cache access.
  - **L40–41:** Reads active broker session via `useActiveBrokerQuerySession()`.
  - **L43–45:** Resolves immutable cache namespace, constructs query key `[PENDING_ORDERS_QUERY_KEY, namespace]` with `as const` for type safety.
  - **L47:** Comment explaining background TanStack Query fetches pending orders and updates `usePendingOrdersState`.
  - **L48–70:** Returns `useQuery` observer. Lines 50–59 define `queryFn`: retrieves previous cached data, defers polling when `hasPendingMarketOrders()` or `hasProtectedPositionsMutation()` is true (L53–57 comment: "Defer background pending-order polls while market orders are actively executing; post-trade invalidation and WS lifecycle events refresh immediately after drain."), otherwise calls `runSessionBoundQuery(namespace, listPendingOrders)`. Line 61 sets `enabled: Boolean(session) && enabled`. Lines 62–68 define `refetchInterval` as dynamic callback returning 500ms during active bursts/mutations or 10,000ms otherwise, or `false` when disabled. Line 69 sets `retry: 1`.
  - **L72–73:** Reads authoritative pending orders list from Zustand store `usePendingOrdersState`, selecting `state.orders` when `state.cacheNamespace === namespace`, otherwise returns `EMPTY_PENDING_ORDERS`.
  - **L75–76:** Returns object spreading `query` results and overriding `data` with the session-isolated `orders` array.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **GET endpoint via `listPendingOrders`** — Fetches active pending limit/stop orders.
  - **Response structure:** Returns pending orders array with fields synced to `usePendingOrdersState` store.
  - **Polling intervals:** 500ms during active market order bursts/protected mutations, 10,000ms normal operation.
  - **Retry policy:** 1 retry on failure (L69).

- **Strengths:**
  - **L53–57:** Smart deferral pattern prevents query thrashing during active order execution, using cached data as fallback.
  - **L62–68:** Dynamic polling interval adapts to system load — faster polling (500ms) during bursts for responsiveness, slower (10s) during idle periods to reduce server load.
  - **L73:** Session namespace validation prevents stale data leakage across broker session changes, returning frozen empty array as safe fallback.
  - **L76:** Clean separation of TanStack Query subscription lifecycle from Zustand state overlay pattern.

- **Issues, Bugs & Risks:**
  - **L55:** Potential race condition: if `previous !== undefined` but data is stale (>5 minutes old), the deferral logic could return outdated pending orders without staleness check.
  - **L62–68:** Dynamic `refetchInterval` as callback may cause TanStack Query to re-subscribe on every render if not memoized upstream, potentially creating polling instability.
  - **No error boundary:** If `listPendingOrders` fails, the previous data is returned (L51–57) but there's no indication to the UI that data may be stale.

- **Recommended Changes & Improvements:**
  - Add staleness timestamp tracking to prevent returning very old cached data during deferral periods.
  - Add error state exposure to allow UI to show "data may be stale" indicators when API calls fail.
  - Document the 500ms vs 10s polling tradeoffs and why 500ms is safe during bursts.
  - Add unit tests for the deferral logic under concurrent market order and pending order polling scenarios.
  - Consider adding a comment explaining why `retry: 1` is sufficient for pending orders vs higher retry counts for other queries.

---

## `src/query/positionHistoryRefresh.ts` (Lines 1–63 of 63)

- **Purpose:** This file provides stale-aware closed-position history refresh helper functions (`refetchStalePositionHistory` and `useRefetchStalePositionHistory`) that conditionally refetch position history only when queries are marked stale, preventing redundant multi-request history walks that create journal entries on the backend.

- **Why We Use It:** Position history queries are expensive (multi-request walks through historical data) and each request generates a "Position history loaded" row in the account journal. This module solves the problem of screens unnecessarily refetching data that's already fresh, which was causing journal bloat and redundant network traffic. It's used for "make sure it is current" moments like screen focus or finished orders, but only triggers actual refetches when data is genuinely stale.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** File header explaining purpose: stale-aware closed-position history refresh helper. Refetches active `positionHistory` queries only when marked stale (invalidated by close, failed last attempt, or older than 5-minute safety window). Joins already-running history walks instead of restarting them.
  - **L12–13:** Imports `useCallback` from React for memoizing the session-bound refresh function.
  - **L15–16:** Imports `useQueryClient` and `QueryClient` type from TanStack Query.
  - **L18–22:** Imports session-scoping helpers: `getSessionQueryCacheNamespace`, `useActiveBrokerQuerySession` from authenticated query scope.
  - **L24–25:** Imports `POSITION_HISTORY_KEY` from positions module as the closed-position history query root key.
  - **L27–37:** JSDoc for `refetchStalePositionHistory` explaining it reloads session's on-screen closed-position history only when out of date: close invalidated it, last load failed, or older than stale window. Comment notes screens use this for "make sure it is current" moments like focus or finished order. Explains forced refetch would repeat multi-request history walk after every entry and create gateway journal rows.
  - **L38–47:** Implements `refetchStalePositionHistory(queryClient, cacheNamespace)` returning `Promise<void>`. Lines 42–46 call `queryClient.refetchQueries()` with filter `{ queryKey: [POSITION_HISTORY_KEY, cacheNamespace], type: 'active', stale: true }` and options `{ cancelRefetch: false }`. Comment clarifies: refetch only active, stale queries without cancelling in-flight walks.
  - **L49:** JSDoc explaining `useRefetchStalePositionHistory` returns stable bound function for active broker session.
  - **L50–62:** Implements `useRefetchStalePositionHistory()` hook returning `() => Promise<void>`. Lines 51–52 access shared `QueryClient` via `useQueryClient()`. Lines 54–55 resolve cache namespace from `useActiveBrokerQuerySession()`. Lines 57–61 return memoized zero-arg callback calling `refetchStalePositionHistory(queryClient, cacheNamespace)`, memoized on `[cacheNamespace, queryClient]`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **No direct HTTP calls** — This module uses TanStack Query's `refetchQueries` to conditionally refetch existing queries rather than making new API calls.
  - **Query key pattern:** `[POSITION_HISTORY_KEY, cacheNamespace]` — filters by root key and session namespace.
  - **Staleness semantics:** `stale: true` filter refetches only queries marked stale by TanStack Query's internal staleness tracking (likely 5-minute window per L31 comment).
  - **In-flight handling:** `cancelRefetch: false` option joins existing fetches rather than cancelling and restarting them.

- **Strengths:**
  - **L42–46:** Stale-aware refetch pattern prevents redundant network requests — only refetches genuinely stale data, not all position history queries.
  - **L27–37:** Excellent JSDoc explaining the engineering rationale: prevents journal bloat from repeated multi-request history walks.
  - **L45:** `cancelRefetch: false` option joins existing walks instead of restarting, avoiding duplicate work.
  - **L58–61:** Memoized callback prevents unnecessary re-renders and refetches from unstable function references.

- **Issues, Bugs & Risks:**
  - **No issues observed in this slice** — The implementation is straightforward delegation to TanStack Query's built-in staleness tracking.

- **Recommended Changes & Improvements:**
  - Add JSDoc explaining what "stale" means in TanStack Query context (time-based? invalidation-based? both?).
  - Consider adding logging to debug when refetches are skipped vs executed for troubleshooting.
  - Add unit tests verifying that non-stale queries are not refetched and that `cancelRefetch: false` behavior is correctly delegated.
  - Document the relationship between this module and the position close invalidation flow that marks queries as stale.


---
<!-- chunk:m07-c006 in=8554 out=8279 verified=true -->

## `src/query/positions.ts` (Lines 1–335 of 335)

- **Purpose:** This module provides TanStack Query hooks for fetching open positions (`usePositionsQuery`), closed position history (`usePositionHistoryQuery`), and closing an open position (`useClosePositionMutation`). All hooks are scoped to the active broker session namespace via a session-bound query infrastructure. It also exports query key constants, polling interval constants, and helper functions for managing multi-window position history loading with supersession detection.

- **Why We Use It:** These hooks abstract the API-to-cache pipeline for position data across the trading UI. `usePositionsQuery` powers the main positions table; `usePositionHistoryQuery` feeds the History screen sub-tab, chart closed-trade markers, and journal entries; `useClosePositionMutation` enables the close-position action button and cascading cache invalidation. Session-scoped query keys and `runSessionBoundQuery` ensure data from a stale broker session cannot bleed into a new session's state after credential rotation.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–20:** File-level header comment block. Documents the three exported hooks, explains the DTO→`PositionItem` mapping (net P/L = profit + swap + commission), describes the `onProgress`/`onSuperseded` streaming pattern for multi-window history loads, and notes that `useClosePositionMutation` invalidates multiple cache roots (positions, history, deals, account summary, transactions).

  - **L23–24:** Imports `useCallback` from React. The comment explicitly states this is needed to keep `placeholderData` callback identity stable across renders—critical for preventing React 19 `updateStoreInstance` loops when `structuralSharing: false` is set.

  - **L26–27:** Imports `useQuery`, `useMutation`, and `useQueryClient` from `@tanstack/react-query`. These are the core TanStack Query primitives used for cache management, mutation handling, and cross-component cache invalidation.

  - **L29–30:** Imports `positionsApi` (the REST client for positions endpoints) and the raw DTO types `Position` (open position) and `ClosedPosition` (closed/trade history record).

  - **L32–33:** Imports `PositionItem`, the UI-facing domain model that wraps the raw `Position` DTO with computed fields like net P/L and formatted `openTime`.

  - **L35–41:** Imports five session-scoping helpers from `./authenticatedQueryScope`: `getSessionQueryCacheNamespace` (resolves an immutable namespace string), `invalidateSessionQueryRoots` (bulk-invalidates multiple root query keys for a session), `runSessionBoundQuery` (wraps a fetch to verify session is still active), `useActiveBrokerQuerySession` (React hook returning the current session snapshot). These ensure all cache entries are namespaced by broker session and stale-session fetches are rejected.

  - **L43–44:** Exports `POSITIONS_KEY = 'positions'` — the root cache key for open position entries. Used in query key construction and bulk invalidation.

  - **L46–47:** Exports `POSITION_HISTORY_KEY = 'positionHistory'` — the root cache key for closed position history entries.

  - **L49–60:** JSDoc block and constant `POSITION_HISTORY_FALLBACK_POLL_MS = 5 * 60_000` (5 minutes). The comment explains this is a safety-net poll: trade-socket close events, volume-leave signals, and reconciliation misses all invalidate this root independently. The slow 5-minute interval is intentional to avoid flooding the account journal's 1000-row capacity with "Position history loaded" rows that the gateway writes on every `GetPositionHistory` request.

  - **L62–67:** JSDoc block and constant `POSITION_HISTORY_RETRY_POLL_MS = 30_000` (30 seconds). Used when the last load failed—a partial cache from incomplete windows is retried quickly rather than waiting for the slow 5-minute poll.

  - **L69–71:** `resolvePositionHistoryPollMs(lastLoadFailed: boolean)` — selects between the 30s retry cadence and 5-minute safety-net poll based on whether the last load errored.

  - **L73–78:** JSDoc explaining the multi-window load tracking system. When a refetch replaces a running load (every invalidation after a close triggers this), the old load cannot stop its requests but can check whether it is still the latest via `isSuperseded()`.

  - **L79:** `runningPositionHistoryLoads` — a `Map<string, number>` keyed by serialized query key, mapping to the latest load sequence number. This enables supersession detection across overlapping history fetches.

  - **L80:** `positionHistoryLoadSequence` — a monotonically increasing counter used to assign unique sequence numbers to each new history load.

  - **L82–98:** `beginPositionHistoryLoad(queryKey)` — registers a new multi-window history load. Serializes the query key to a string, increments the global sequence, stores the new sequence in the map. Returns an object with: `isSuperseded()` (L91) which checks if a newer load has been registered for the same key (signals the window walker to stop early); `end()` (L94–96) which cleans up the map entry only if this load is still the latest (prevents a stale load's cleanup from removing a newer load's entry).

  - **L100–104:** `getPositionsQueryKey(cacheNamespace, login)` — builds `[POSITIONS_KEY, cacheNamespace, login]` as a const tuple. The `login` is optional (undefined disables the query via `enabled`).

  - **L106–124:** `getPositionHistoryQueryKey(cacheNamespace, login, pageLimit, maxPages, from, to)` — builds a query key tuple. When all pagination params are `undefined`, returns a compact 3-element key `[POSITION_HISTORY_KEY, cacheNamespace, login]`. Otherwise returns a 7-element key with `pageLimit`, `maxPages`, `from`, `to` coalesced to `null` for key stability. This creates separate cache entries for unbounded vs. time-bounded history queries.

  - **L126–146:** `PollingQueryOptions` type — shared options for both query hooks. Includes `enabled`, `refetchInterval`, `refetchOnMount`, `staleTime`, `subscribed`, a deprecated `pageLimit` (kept for isolated cache entry creation by existing callers, not sent to v3 endpoint), `maxPages` for multi-window walking, and optional `from`/`to` unix-second time bounds.

  - **L148–153:** `resolvePollingRefetchInterval(enabled, fallbackMs, override)` — when `enabled` is true, uses the caller's `override` if provided, otherwise the `fallbackMs`; when disabled, returns `false` to stop polling.

  - **L155–161:** Section divider comment block. Documents that these hooks provide automatic caching, background refetch, optimistic cache invalidation on mutations, and consistent query key namespacing.

  - **L163–190:** `mapPositionToItem(dto: Position): PositionItem` — maps a raw API DTO to the UI domain model. L168: converts `time_create` to milliseconds. L169–170: validates the date with `Number.isFinite` checks on both the millisecond value and `getTime()` result, falling back to empty string. L173–178: direct field copies (`id`, `symbol`, `side`, `volume`, `openPrice`, `currentPrice`). L183: computes `pnl` as `dto.profit + (dto.swap || 0) + (dto.commission || 0)` — the comment explains that backend `profit` is price-only profit, so swap and commission must be added exactly once, and the v3 gateway may omit `commission` (defaults to 0). L184–185: preserves raw `swap` and `commission` with `|| 0` fallbacks. L186: sets `openTime` as ISO string. L187–188: maps `price_sl`/`price_tp` to `sl`/`tp` with `|| 0` defaults.

  - **L192–194:** `selectPositionItems` — a module-level stable selector function. The comment explains that a render-local callback would defeat QueryObserver's reuse of selected results when data and selector are unchanged, causing unnecessary re-renders.

  - **L196–227:** `usePositionsQuery(login, options)` — the open-positions hook. L207: reads the active broker session. L210: resolves the immutable cache namespace. L213: computes `enabled` as `Boolean(session) && !!login && (options.enabled ?? true)`. L216–226: `useQuery` with: `queryKey` built from `POSITIONS_KEY`, `cacheNamespace`, `login`; `queryFn` wrapped in `runSessionBoundQuery` to validate session identity at execution time; `refetchInterval` computed via `resolvePollingRefetchInterval` with 5000ms default; `refetchIntervalInBackground: false` to stop polling when app is backgrounded; `select: selectPositionItems` for stable DTO→model mapping.

  - **L229–300:** `usePositionHistoryQuery(login, options)` — the closed-position history hook. L238: gets `queryClient` for cache access. L239–240: reads session and cache namespace. L241: computes `enabled`. L242–249: builds the query key including optional pagination params. L253–263: `resolvePlaceholderData` wrapped in `useCallback` — returns previous data if it exists (avoids flicker), returns `undefined` for paginated queries, otherwise falls back to the unbounded cache entry. The comment (L251–252) explicitly links this to `structuralSharing: false` and the `subscribed` background flip preventing React 19 `updateStoreInstance` loops (`RTX5-MOBILE-2`). L265–299: `useQuery` with: `queryFn` that calls `beginPositionHistoryLoad(queryKey)` to register the load, wraps the API call in `runSessionBoundQuery`, passes `onProgress` for streaming partial results into cache via `queryClient.setQueryData`, and calls `load.end()` in `.finally()` for cleanup; `placeholderData: resolvePlaceholderData`; `structuralSharing: false` (prevents deep structural sharing on complex nested history arrays); `refetchInterval` uses a callback form that checks `query.state.status === 'error'` to dynamically select 30s vs 5min cadence; `staleTime` defaults to `POSITION_HISTORY_FALLBACK_POLL_MS`; `subscribed` flag passed through.

  - **L302–334:** `useClosePositionMutation()` — mutation to close a position by ticket ID. L308: gets `queryClient`. L311–314: reads session and cache namespace. L317–333: `useMutation` with: `mutationFn` wraps `positionsApi.closePosition(ticketId)` in `runSessionBoundQuery`; `onSuccess` calls `invalidateSessionQueryRoots` with 6 cache roots: `POSITIONS_KEY`, `POSITION_HISTORY_KEY`, `'deals'`, `'accountDeals'`, `'accountSummary'`, `'transactions'`. The `void` prefix on L324 discards the invalidation promise to avoid unhandled rejection in the success callback.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `positionsApi.getPositions(login)` — fetches open positions for a login.
  - `positionsApi.getPositionHistory(login, { maxWindows, from, to, isSuperseded, onProgress })` — fetches closed position history with multi-window walking support.
  - `positionsApi.closePosition(ticketId)` — closes an open position by ticket ID.
  - All calls are wrapped in `runSessionBoundQuery` which validates session identity before execution.
  - No explicit HTTP methods, URLs, headers, or response schemas in this slice — those are in the `positionsApi` module.

- **Strengths:**
  - L183: Correct net P/L computation including swap and commission with null-safe fallbacks.
  - L79–98: Sophisticated supersession tracking prevents stale multi-window walks from corrupting cache with partial results.
  - L194: Module-level `selectPositionItems` avoids QueryObserver cache-reuse misses from unstable function identity.
  - L253–263: `useCallback`-wrapped `placeholderData` prevents React 19 rendering loops with `structuralSharing: false`.
  - L288–290: Dynamic polling interval selection based on error state optimizes API calls after failures.
  - L324–331: Comprehensive cache invalidation across 6 roots after position close ensures UI consistency.

- **Issues, Bugs & Risks:**
  - L80: `positionHistoryLoadSequence` is a module-level mutable counter that never resets. In long-running sessions with many invalidations, this could theoretically reach very large numbers but is practically safe due to JS number range.
  - L114–124: The conditional key structure (3-element vs 7-element tuple) means cache invalidation of the compact key will NOT invalidate paginated variants unless `invalidateSessionQueryRoots` does prefix matching on `POSITION_HISTORY_KEY`. This should be verified in the `authenticatedQueryScope` implementation.
  - L138: The deprecated `pageLimit` is "not sent" but still participates in cache key construction—callers may be confused about whether this creates phantom cache entries that are never populated.
  - L169–170: Double-validation of `Number.isFinite(openTimeMs)` followed by `Number.isFinite(openDate.getTime())` is somewhat redundant—if `openTimeMs` is finite, `new Date(openTimeMs)` will always produce a valid Date unless the value is outside the Date range (±8.64e15 ms), which is an extreme edge case.
  - L258: Uses optional chaining `queryClient.getQueryData?.<ClosedPosition[]>` — the `?.` suggests the queryClient might be undefined, which would only happen outside a React Query context. This is defensive but could mask a real setup bug.

- **Recommended Changes & Improvements:**
  - Consider adding a maximum bound or reset mechanism for `positionHistoryLoadSequence` to prevent theoretical overflow in extremely long-lived modules (unlikely but easy to add).
  - Document the interaction between compact and extended history query keys and the prefix-matching behavior in `invalidateSessionQueryRoots` to clarify that invalidating `POSITION_HISTORY_KEY` invalidates all variants.
  - Consider extracting the `PollingQueryOptions` type to a shared types file if other query modules use similar patterns.

---

## `src/query/publicDemo.ts` (Lines 1–92 of 92)

- **Purpose:** Provides TanStack Query hooks for the public demo account registration flow: `useOrrnnDemoStatus` (polls demo service availability), `useOrrnnDemoGroups` (loads selectable demo groups), and `useCreateOrrnnDemoAccount` (submits registration form). Used by the app's Register screen (`app/register.tsx`).

- **Why We Use It:** These hooks decouple the demo registration UI from raw API calls, providing caching, retry logic, and reactive UI state. The status polling lets the UI show "Service Online/Offline" status; groups loading populates a selector; the mutation creates the demo account and transitions to the logged-in state.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File-level header comment block. Documents the three exported hooks and their roles in the Registration screen: `useOrrnnDemoStatus` polls every 30 seconds while the Register screen is focused; `useOrrnnDemoGroups` loads selectable groups/currencies/leverage tiers once demo service is ready; `useCreateOrrnnDemoAccount` submits the registration form.

  - **L18–19:** Imports `useMutation` and `useQuery` from `@tanstack/react-query`.

  - **L21–31:** Imports from `../api/publicDemo`: `CreateOrrnnDemoAccountRequest` (request DTO), `OrrnnDemoAccountResponse` (response DTO), `getOrrnnDemoStatus` (fetcher for service status), `getOrrnnDemoGroups` (fetcher for selectable groups), `createOrrnnDemoAccount` (POST creator), `OrrnnDemoApiError` (typed error class for retry classification), `OrrnnDemoGroupsResponse` and `OrrnnDemoStatusResponse` (response types).

  - **L33–34:** `ORRNN_DEMO_STATUS_KEY = 'orrnnDemoStatus'` — exported constant for the demo status query cache key.

  - **L36–37:** `ORRNN_DEMO_GROUPS_KEY = 'orrnnDemoGroups'` — exported constant for the demo groups query cache key.

  - **L39–48:** `shouldRetryDemoStatus(failureCount, error)` — custom retry predicate. L41: caps retries at 2 (`failureCount >= 2`). L43–44: if the error is an `OrrnnDemoApiError`, only retries on network errors (statusCode 0), server errors (≥500), or rate-limit (429). L47: non-`OrrnnDemoApiError` errors are always retried. This prevents infinite retries on client errors (4xx) like 401 or 403 while allowing transient failures to recover.

  - **L50–63:** `useOrrnnDemoStatus(enabled = true)` — polls demo service availability. Uses `useQuery` with: `queryKey: [ORRNN_DEMO_STATUS_KEY]`; `queryFn: getOrrnnDemoStatus`; `staleTime: 15 * 1000` (15 seconds, shorter than the 30s poll to ensure data doesn't go stale between refetches); `refetchInterval: enabled ? 30 * 1000 : false` (30-second poll only when enabled); `retry: shouldRetryDemoStatus`; `retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000)` — exponential backoff capped at 10 seconds.

  - **L65–79:** `useOrrnnDemoGroups(enabled?)` — fetches available demo groups. Uses `useQuery` with: `queryKey: [ORRNN_DEMO_GROUPS_KEY]`; `queryFn: getOrrnnDemoGroups`; `staleTime: 5 * 60 * 1000` (5 minutes — groups change infrequently); `retry: shouldRetryDemoStatus` (reuses the status retry logic); `retryDelay` same exponential backoff. The `enabled` parameter is defaulted to `true` via `isEnabled = enabled ?? true`.

  - **L81–91:** `useCreateOrrnnDemoAccount()` — mutation to provision a demo account. Uses `useMutation` with: `mutationFn: createOrrnnDemoAccount`; `retry: false` — explicitly disables auto-retry to prevent duplicate account creation on network timeouts or retries. The comment on L88 explains this rationale.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `getOrrnnDemoStatus` — GET request to check demo service availability. Response type: `OrrnnDemoStatusResponse`.
  - `getOrrnnDemoGroups` — GET request to fetch selectable demo groups. Response type: `OrrnnDemoGroupsResponse`.
  - `createOrrnnDemoAccount` — POST request to create a demo account. Request type: `CreateOrrnnDemoAccountRequest`. Response type: `OrrnnDemoAccountResponse`.
  - `OrrnnDemoApiError` carries a `statusCode` field used for retry classification.
  - No explicit URL paths or HTTP method strings in this slice — those are in the `../api/publicDemo` module.

- **Strengths:**
  - L39–48: Well-structured retry predicate that distinguishes transient errors (network, 5xx, 429) from client errors, preventing wasteful retries on permanent failures.
  - L88–89: Explicitly disabling retry on mutation is a critical safeguard against duplicate account creation — a common bug in naive mutation implementations.
  - L58: The 15-second `staleTime` is well-chosen to be shorter than the 30-second refetch interval, ensuring the UI always shows reasonably fresh data.
  - L61: Exponential backoff with a 10-second cap provides good recovery behavior without overwhelming a recovering service.

- **Issues, Bugs & Risks:**
  - L53: `useOrrnnDemoStatus` accepts `enabled = true` as a simple parameter, unlike `usePositionsQuery` which takes an options object. This is inconsistent but functional.
  - L76: `useOrrnnDemoGroups` reuses `shouldRetryDemoStatus` — the function name is specific to "demo status" but is used for groups too. This is a naming inconsistency (minor cosmetic issue).
  - L68: `useOrrnnDemoGroups` uses `enabled?: boolean` (optional parameter) while `useOrrnnDemoStatus` uses `enabled = true` (default parameter). The optional vs default behavior is subtly different: `undefined` with `?? true` works the same as `= true` for the first call, but the API inconsistency could confuse consumers.
  - No session-scoped namespace is used here unlike `positions.ts`. If multiple broker sessions can exist, demo status/groups might leak across sessions. However, demo registration is likely pre-authentication, so this may be by design.

- **Recommended Changes & Improvements:**
  - Consider renaming `shouldRetryDemoStatus` to something more generic like `shouldRetryOrrnnDemoRequest` since it's used by both status and groups queries.
  - Standardize the `enabled` parameter signature across all three hooks for consistency.
  - If this module could ever be accessed post-authentication with a broker session, consider adding session scoping similar to `positions.ts`.

---

## `src/query/quoteCommitProvenance.ts` (Lines 1–29 of 29)

- **Purpose:** Provides a session-provenance gate (`commitQuoteSnapshotIfSessionCurrent`) that prevents deferred/frame-batched React quote state updates from committing stale data after an account switch or credential rotation. Ensures a tick received before a session change never lands in React state on a subsequent frame.

- **Why We Use It:** In high-frequency trading UIs, quote ticks arrive asynchronously and may be batched or deferred across animation frames. If the user switches broker accounts (triggering credential rotation), ticks from the old session's WebSocket must not commit into the new session's React state. This gate checks the provenance (epoch + credentials) before allowing a commit, returning `false` if the provenance is stale.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–7:** File-level header comment block. Explains the provenance gate's purpose: ensures ticks received before an account switch or credential rotation cannot commit into React state on a later frame.

  - **L9–13:** Imports `isActiveBrokerSessionProvenanceCurrent` (validation function) and `ActiveBrokerSessionProvenance` (type) from `../state/activeBrokerSession`. These represent the session identity and validation logic.

  - **L15–28:** `commitQuoteSnapshotIfSessionCurrent(provenance, commit)` — the gate function. L17: accepts `provenance` (nullable, the session provenance token captured at tick receipt time) and `commit` (callback to execute the state update). L21: returns `false` early if `provenance` is falsy or if `isActiveBrokerSessionProvenanceCurrent(provenance)` returns false — meaning the session has changed since the tick was received. L26: executes the `commit()` callback only when provenance is valid. L27: returns `true` on successful commit. The boolean return value allows callers to know whether the commit was applied or silently dropped.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure utility function with no network calls.

- **Strengths:**
  - L17–18: The `provenance | null | undefined` type signature correctly handles all states: pre-capture (null/undefined) and stale (mismatched).
  - L21: The dual check (`!provenance || !isActiveBrokerSessionProvenanceCurrent`) is defensive — handles both missing provenance and provenance mismatch in a single guard.
  - Clean separation of concerns: this module only validates and gates; it doesn't own the provenance state or the quote data.
  - The boolean return value enables callers to track whether commits succeeded, useful for telemetry or debugging.

- **Issues, Bugs & Risks:**
  - L21: No logging or telemetry when a commit is rejected. In production, silent drops of quote updates could be difficult to diagnose without metrics on how often provenance checks fail.
  - The function is synchronous and assumes `isActiveBrokerSessionProvenanceCurrent` is also synchronous. If the provenance check were ever to become async (e.g., checking a remote session store), this would need refactoring.

- **Recommended Changes & Improvements:**
  - Consider adding optional telemetry/metrics on rejected commits (e.g., a counter or debug log) to help diagnose stale-tick scenarios during account switching.
  - Consider adding a JSDoc `@returns` tag documenting the boolean return semantics explicitly.

---

## `src/query/restQuoteTick.ts` (Lines 1–76 of 76)

- **Purpose:** Converts a raw REST `/quotes` snapshot response into a normalized `QuoteTickEvent` with `transport: 'rest_snapshot'`, `tradable: false`, and `degraded: true`. Used as a fallback repair path when WebSocket quotes are unavailable (closed markets, silent symbols), enabling the UI to display last-known Bid/Ask prices without authorizing market-order execution.

- **Why We Use It:** The primary quote path is WebSocket. However, when the WebSocket connection is unavailable or a symbol isn't subscribed, the UI needs a fallback. This module bridges the REST `/quotes` endpoint into the same `QuoteTickEvent` type used by the WebSocket path, with explicit degradation markers so the UI can distinguish real-time tradable quotes from fallback display-only data.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–10:** File-level header comment block. Explains the module converts REST snapshots to `QuoteTickEvent` with degradation markers, references the WebSocket module as consumer, and states the key constraint: `tradable: false` prevents market-order execution on non-WebSocket quotes.

  - **L12–16:** Imports `normalizeQuoteTickPayload` and `QuoteTickEvent` type from `../api/ws/quoteTickNormalizer`. The normalizer is shared between the WebSocket and REST paths for consistency.

  - **L18–19:** Imports `normalizeQuoteTickTimestampToMs` from `../api/ws/quoteTimestamp` — converts mixed server timestamp formats into epoch milliseconds.

  - **L21–23:** `buildRestQuoteTickEvent(requestedSymbol, snapshot, receivedAt = Date.now())` — main export function. Parameters: `requestedSymbol` (the symbol being queried), `snapshot` (raw response, typed as `unknown`), `receivedAt` (defaults to current time for timestamp fallback).

  - **L29–32:** Coerces `snapshot` to a plain record if it's a non-array object, otherwise uses `{}`. This defensive coercion handles malformed API responses gracefully without throwing.

  - **L34–35:** Runs the shared normalizer with `{ symbol: requestedSymbol, ...record }` — the spread ensures `requestedSymbol` is used as default if the payload omits `symbol`, but a payload-provided `symbol` overrides it. `receivedAt` is passed as the fallback timestamp.

  - **L37–40:** If the normalizer returns `!normalized.ok`, the function returns `null`. This rejects snapshots lacking a valid positive bid/ask pair.

  - **L42–43:** Destructures `update` from the successful normalized result.

  - **L45–48:** Resolves timestamp: `rawTimestamp` comes from `update.timestamp` with fallback to `receivedAt`; `feedTickAt` is normalized to milliseconds with another fallback to `receivedAt`; `timestamp` is assigned as `feedTickAt`. The double-fallback pattern handles both missing timestamps and malformed timestamp formats.

  - **L50–74:** Constructs and returns the `QuoteTickEvent` object. L51–66: copies all market data fields from the normalized update (`symbol`, `rawSymbol`, `bid`, `ask`, `last`, `high`, `low`, `open`, `dailyOpen`, `previousClose`, `changePct`, `spread`, `volume`, `digits`, `point`, `tickSize`). L68: `transport: 'rest_snapshot'` marks this as a REST fallback. L69: `tradable: false` prevents order execution. L70: `degraded: true` signals reduced data quality. L71–73: includes timing metadata (`feedTickAt`, `receivedAt`, `timestamp`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - REST endpoint: `/quotes` (referenced in header comment).
  - The raw response shape is loosely typed (`unknown`) and relies on `normalizeQuoteTickPayload` for validation.
  - Response fields consumed (after normalization): `symbol`, `rawSymbol`, `bid`, `ask`, `last`, `high`, `low`, `open`, `dailyOpen`, `previousClose`, `changePct`, `spread`, `volume`, `digits`, `point`, `tickSize`, `timestamp`.
  - Output type: `QuoteTickEvent` with `transport: 'rest_snapshot'`, `tradable: false`, `degraded: true`.

- **Strengths:**
  - L30–32: Defensive type coercion of the raw snapshot prevents crashes on malformed API responses.
  - L68–70: Explicit `tradable: false` and `degraded: true` markers create a clear contract: REST fallback data is display-only and cannot accidentally enable order execution.
  - L45–48: Triple-layer timestamp fallback (`update.timestamp` → `normalizeQuoteTickTimestampToMs` → `receivedAt`) handles various server timestamp formats gracefully.
  - L35: The spread pattern `{ symbol: requestedSymbol, ...record }` elegantly handles both cases where the payload includes its own symbol and where it doesn't.

- **Issues, Bugs & Risks:**
  - L30: The `typeof snapshot === 'object'` check passes for `null` in some JS engines (though `null && ...` short-circuits). The `&&` chain actually handles this correctly since `null && ...` is falsy, but the intent could be clearer with an explicit `!== null` check.
  - L35: If `record` contains a `symbol` field, it overrides `requestedSymbol`. This is intentional but could mask a mismatch between the requested symbol and the response symbol in edge cases.
  - The function returns `null` for invalid snapshots but doesn't log why the normalization failed, which could make debugging REST fallback issues harder.

- **Recommended Changes & Improvements:**
  - Consider adding debug logging when `normalized.ok` is false, including the invalid snapshot, to aid troubleshooting of REST fallback scenarios.
  - Consider adding a brief comment explaining the spread override behavior on L35 for future maintainers.

---

## `src/query/symbolQuoteBatch.ts` (Lines 1–40 of 40)

- **Purpose:** A frame-level staging buffer class (`SymbolQuoteBatch<T>`) used by `useLiveSymbolQuotes` to coalesce high-frequency multi-symbol price ticks. Provides O(1) read/write on individual symbols via a `Map` while deferring the cost of cloning the full React state dictionary to a single `commit()` call per animation frame.

- **Why We Use It:** In a live trading UI, tick updates can arrive at 10+ per second across dozens of symbols. Naively cloning the entire symbol dictionary on every tick is expensive. This batch pattern stages individual symbol updates in a lightweight `Map` and only creates a new immutable React state object once per frame via `commit()`, reducing GC pressure and re-render cascades.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–8:** File-level header comment block. Explains the batch buffer's role in `useLiveSymbolQuotes`: coalesces high-frequency ticks, uses `Map` for O(1) access, and shallow-copies the React state dictionary once per frame.

  - **L10–11:** `export class SymbolQuoteBatch<T>` — generic class parameterized over the value type `T` (likely `QuoteTickEvent` or a similar quote data type).

  - **L12–13:** `private readonly pending = new Map<string, T>()` — the staging map. Only symbols that have received at least one tick since the last `commit()` are stored here. Using a `Map` instead of a plain object provides better iteration performance and avoids prototype pollution concerns.

  - **L15–17:** `get(symbol, committed)` — retrieval method. Returns the staged value from `pending` if available, otherwise falls back to `committed[symbol]`. This two-tier lookup allows rendering a full dictionary view without knowing which symbols have pending updates vs. previously committed ones.

  - **L20–22:** `set(symbol, value)` — stages an updated value in the pending map. Called for each incoming tick. Multiple sets for the same symbol within a frame simply overwrite the previous staged value (last-write-wins coalescing).

  - **L25–33:** `commit(committed)` — flushes all staged updates into a new shallow-copied dictionary. L27: early return of `committed` unchanged if `pending` is empty — avoids unnecessary object creation. L28: spreads `committed` into `next`. L29: iterates `pending` and overwrites corresponding keys in `next`. L30: clears `pending` after commit. L32: returns the new dictionary. This produces a new object reference each commit, which is required for React state change detection.

  - **L35–38:** `clear()` — discards all staged updates without modifying the committed snapshot. Used on unmount or session switch to prevent stale ticks from leaking into the next session's state.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure data structure with no network calls.

- **Strengths:**
  - L13: Using `Map` instead of plain objects provides predictable iteration order and better performance for frequent get/set operations.
  - L17: The two-tier `pending ?? committed` fallback pattern elegantly separates "dirty" staged updates from "clean" committed state without requiring callers to track which symbols changed.
  - L27: The empty-pending early return avoids unnecessary object spread and GC pressure when no ticks arrived between frames.
  - L30: Clearing pending after commit prevents memory leaks from accumulating stale tick references.
  - L36–38: The `clear()` method enables clean session teardown without side effects on the committed snapshot.
  - Generic type parameter `<T>` allows reuse beyond quote ticks.

- **Issues, Bugs & Risks:**
  - L28: The shallow copy `{ ...committed }` creates a new object each commit. If the value type `T` is itself a mutable object, the shallow copy only copies the reference, not the value. This is likely fine for immutable `QuoteTickEvent` objects but could be a subtle bug if `T` is mutable.
  - No mechanism to prevent `set()` calls after `clear()` within the same frame cycle. If `clear()` is called during unmount but an in-flight tick handler calls `set()` afterward, the tick would be silently staged in a discarded buffer. This is likely handled by the caller's lifecycle management but could be documented.
  - The class has no size bound on `pending`. If symbols are never committed (e.g., `commit()` is never called due to a bug), `pending` could grow unboundedly.

- **Recommended Changes & Improvements:**
  - Add a comment clarifying that `T` should be an immutable value type (or at least treated as such) since `commit()` only does shallow copying.
  - Consider adding a size assertion or warning in `set()` if `pending.size` exceeds a reasonable threshold (e.g., number of subscribed symbols), to catch runaway staging bugs.
  - Consider adding a `size` getter for debugging/telemetry purposes.


---
<!-- chunk:m07-c007 in=4354 out=5664 verified=true -->

## `src/query/transactions.ts` (Lines 1–93 of 93)

- **Purpose:** This file provides a TanStack Query hook (`useTransactions`) that fetches the session account's balance transaction history via `GET /accounts/{login}/history`. It supports pagination and filtering by transaction type and date range. It is scoped to the active broker session to prevent cross-session data leakage.

- **Why We Use It:** The transactions history screen and account ledger views in the RTX5 mobile app rely on this hook to display deposits, withdrawals, credit operations, and adjustments. By encapsulating the query key construction and session-binding logic within a dedicated hook, the codebase ensures consistent cache management, proper session isolation, and reusable query parameterization across the application.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–11:** File header comment block. Identifies this as `src/query/transactions.ts`, states its purpose is a TanStack Query hook for fetching session account balance transactions via `GET /accounts/{login}/history`, and documents its UI role in powering the History screen and account ledger views.
  - **L13–15:** JSDoc comment restating the API endpoint contract (`GET /accounts/{login}/history` contract v3) for the session account.
  - **L17–18:** Import of `useQuery` from `@tanstack/react-query`. This is the foundational TanStack Query hook used to register declarative data-fetching observers that cache results and handle re-fetching.
  - **L20–25:** Import block from `../api/transactions`. Brings in `DEFAULT_TRANSACTIONS_LIMIT` (default page size constant), `getTransactions` (the underlying fetcher function), and `TransactionsPage` (TypeScript type for the paginated response). These represent the API layer abstraction that the query hook delegates to.
  - **L27–32:** Import block from `./authenticatedQueryScope`. Brings in `getSessionQueryCacheNamespace` (resolves a unique namespace string from a session), `runSessionBoundQuery` (wraps a query function with session-boundary safety checks), and `useActiveBrokerQuerySession` (a React hook that returns the current broker session snapshot). These ensure cache keys are session-scoped and queries cannot bleed across broker sessions.
  - **L34–35:** `export const TRANSACTIONS_KEY = 'transactions'`. A constant root key identifier used as the first element of all transaction-related query key tuples, enabling targeted cache invalidation.
  - **L37–48:** `export type TransactionsFilter = Readonly<{...}>`. A type definition for the filter parameters accepted by `useTransactions`. Fields: `type` (optional string for filtering by transaction type), `page` (optional number for pagination), `limit` (optional number for page size), `from` (optional Unix seconds timestamp for date range start), `to` (optional Unix seconds timestamp for date range end). The `Readonly` wrapper prevents accidental mutation of filter objects by callers.
  - **L50–58:** `export const getTransactionsQueryKey = (cacheNamespace, type, limit, page = 1, from?, to?) => [...] as const`. A function that constructs a session-scoped query key tuple. The tuple includes `[TRANSACTIONS_KEY, cacheNamespace, type, limit, page, from, to]`, ensuring each unique combination of filter parameters produces a distinct cache entry. The `as const` assertion provides compile-time tuple type safety for use with TanStack Query's `queryKey`.
  - **L60–62:** JSDoc comment describing `useTransactions` as a TanStack Query hook for the session account's balance transactions.
  - **L63:** Function signature: `export function useTransactions(filter: TransactionsFilter = {})`. An exported hook accepting an optional filter parameter defaulting to an empty object, enabling all-filter combinations to be supported.
  - **L64–65:** `const session = useActiveBrokerQuerySession()`. Reads the active authenticated broker session snapshot from the session context hook, which provides the current user's broker credentials and session metadata.
  - **L67–68:** `const cacheNamespace = getSessionQueryCacheNamespace(session)`. Resolves the session's immutable cache namespace string. This namespace is typically derived from the broker login and session identifier, ensuring different broker sessions maintain separate cache entries.
  - **L70–71:** `const login = session?.accountLogin`. Extracts the authenticated account login from the session. Uses optional chaining (`?.`) to handle the case where no session exists, which is critical for preventing runtime errors when the user is not logged in.
  - **L73–74:** `const enabled = Boolean(session) && Boolean(login)`. Computes the query's `enabled` flag. The query will only execute when both an active session exists AND a valid account login is present. This prevents unnecessary network requests and cache entries when the user is unauthenticated.
  - **L76–79:** Filter extraction with defaults: `type` is passed through directly, `limit` defaults to `DEFAULT_TRANSACTIONS_LIMIT` via nullish coalescing (`??`), `page` defaults to `1` via nullish coalescing. These defaults ensure the API call always has valid pagination parameters.
  - **L81–91:** `return useQuery<TransactionsPage, Error>({...})`. Registers the TanStack Query observer with full type parameterization (`TransactionsPage` for success data, `Error` for error type).
    - **L83:** `queryKey` is built by calling `getTransactionsQueryKey` with the cache namespace, type, limit, page, and date range fields. This ensures cache identity is unique per session and per filter combination.
    - **L84–87:** `queryFn` wraps the actual fetcher in `runSessionBoundQuery`, passing the cache namespace and a closure that calls `getTransactions({ login: login!, type, limit, page, from: filter.from, to: filter.to })`. The non-null assertion (`login!`) is safe because `enabled` already guarantees `login` is defined.
    - **L88:** `enabled` flag ties query execution to authentication state.
    - **L89:** `staleTime: 10000` — 10 seconds before data is considered stale. This means within a 10-second window, navigating away and back to the history screen will not trigger a redundant refetch.
    - **L90:** `refetchInterval: enabled ? 30000 : false` — re-polls every 30 seconds when enabled, disabled otherwise. This provides live-updating transaction data for users actively viewing the history screen.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `GET /accounts/{login}/history` (contract v3)
  - **Parameters:** `login` (path parameter), `type` (query, optional), `limit` (query, default `DEFAULT_TRANSACTIONS_LIMIT`), `page` (query, default 1), `from` (query, Unix seconds, optional), `to` (query, Unix seconds, optional)
  - **Response Type:** `TransactionsPage` (paginated transaction list)
  - **No explicit timeout or retry configuration** in this slice — relies on global TanStack Query defaults.

- **Strengths:**
  - Session-scoped cache namespace (L68) prevents cross-broker data leakage (L27 comment).
  - Defensive `enabled` logic (L74) uses `Boolean()` coercion to handle `undefined` and falsy values safely.
  - `Readonly` type on `TransactionsFilter` (L38) prevents accidental mutation of filter objects by callers.
  - Query key tuple includes all differentiating parameters (L58), ensuring cache precision.
  - Non-null assertion on `login!` (L86) is logically safe because `enabled` guarantees it.
  - Clear separation of concerns: API fetcher (`getTransactions`) is decoupled from cache strategy (`staleTime`, `refetchInterval`).

- **Issues, Bugs & Risks:**
  - **L90 — `refetchInterval` polling:** A 30-second polling interval for transaction history may be excessive if transactions do not change frequently. This could lead to unnecessary network traffic on mobile devices with limited connectivity. Consider using `refetchOnWindowFocus` or manual refetch triggers instead.
  - **L82 — Missing error boundary:** If the API returns a 4xx/5xx error, the hook does not specify custom error handling or retry behavior. Transient failures will use global defaults which may not be appropriate for financial data.
  - **L78–79 — `page` and `limit` not in filter type as required fields:** While defaults exist, consumers could accidentally pass `page: 0` or `limit: 0`, which may cause unexpected API behavior depending on server validation.
  - **L86 — `login!` non-null assertion:** While logically safe due to `enabled`, TypeScript's type system cannot verify this invariant at compile time. A future refactor that changes the `enabled` logic could introduce a runtime error.

- **Recommended Changes & Improvements:**
  - Add a comment documenting that `login!` safety depends on `enabled` being `Boolean(session) && Boolean(login)` (L86).
  - Consider making `limit` and `page` required fields in `TransactionsFilter` with explicit defaults at the call site, or add runtime validation (e.g., `Math.max(1, page)`).
  - Evaluate whether the 30-second `refetchInterval` is necessary for all users or only for users actively viewing the history screen.
  - Consider adding `retry: 2` or similar to handle transient network failures gracefully, similar to the watchlist hooks.

---

## `src/query/watchlist.ts` (Lines 1–176 of 176)

- **Purpose:** This file provides TanStack Query hooks for reading and mutating the user's server-side symbol watchlist via the `/api/v2/watchlist` REST API. It includes one query hook (`useWatchlistQuery`) and three mutation hooks (`useAddToWatchlistMutation`, `useRemoveWatchlistMutation`, `useReplaceWatchlistMutation`), all scoped to the active broker session namespace. The hooks enable the Quotes screen to hydrate saved symbols from the server, add/remove individual symbols, and replace the entire watchlist for drag-and-drop reordering.

- **Why We Use It:** The watchlist feature allows users to save and quickly access their preferred trading symbols. By using TanStack Query's query and mutation primitives with session-scoped cache namespaces, the code ensures that watchlist data is isolated per broker session, mutations properly invalidate stale caches, and the local Zustand state (`quoteSymbols`) remains the UI source of truth for instant reactivity while server calls run in the background.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header comment block. Identifies this as `src/query/watchlist.ts`, states its purpose is TanStack Query hooks for reading and mutating the user's server-side symbol watchlist (`/api/v2/watchlist`), scoped to the active broker session namespace. Documents the UI usage: `useWatchlistQuery` for hydration on the Quotes screen, and three mutation hooks for add/remove/replace operations. Notes the design pattern where local Zustand state updates instantly while server calls run in the background.
  - **L17–30:** JSDoc comment block describing the overall design philosophy. States that local Zustand state (`quoteSymbols`) is the UI source of truth for instant reactivity. Server calls are fire-and-forget mutations that run alongside local state updates. On app start, the server watchlist is fetched and used to hydrate local state if the server has data. Lists all four hooks with their corresponding HTTP methods and REST routes: `useWatchlistQuery` (GET), `useAddToWatchlistMutation` (POST), `useRemoveWatchlistMutation` (DELETE), `useReplaceWatchlistMutation` (PUT).
  - **L32–33:** Import of `useMutation`, `useQuery`, and `useQueryClient` from `@tanstack/react-query`. These provide the query observation, mutation lifecycle management, and shared cache access primitives respectively.
  - **L35–36:** Import of `watchlistApi` from `../api/watchlist`. This is the underlying REST API client that encapsulates the actual HTTP calls to the watchlist endpoints.
  - **L38–44:** Import block from `./authenticatedQueryScope`. Brings in `getSessionQueryCacheNamespace` (resolves unique namespace from session), `invalidateSessionQueryRoots` (invalidates cache entries matching specific root keys within a namespace), `runSessionBoundQuery` (wraps query functions with session safety), and `useActiveBrokerQuerySession` (returns current broker session snapshot). These ensure cache isolation and session-boundary enforcement.
  - **L46–47:** `export const WATCHLIST_KEY = 'watchlist'`. A constant root key identifier used as the first element of all watchlist query key tuples, enabling targeted cache invalidation after mutations.
  - **L49–51:** `export const getWatchlistQueryKey = (cacheNamespace: string) => [WATCHLIST_KEY, cacheNamespace] as const`. Constructs a session-scoped query key tuple with only two elements: the root key and the cache namespace. Unlike the transactions query, the watchlist query does not vary by filter parameters, so the key is simpler.
  - **L53–55:** Section divider comment for the GET endpoint — fetch server watchlist.
  - **L57–61:** JSDoc comment for `useWatchlistQuery`. States it fetches the user's server-side watchlist, is used on app start to hydrate local `quoteSymbols` state, becomes stale after 60 seconds, and re-fetches on window focus.
  - **L62:** `export function useWatchlistQuery(enabled = true)`. Hook signature with an optional `enabled` parameter defaulting to `true`, allowing callers to conditionally disable the query while still allowing the session check to run.
  - **L63–64:** `const session = useActiveBrokerQuerySession()`. Reads the active authenticated broker session snapshot.
  - **L66–67:** `const cacheNamespace = getSessionQueryCacheNamespace(session)`. Resolves the session's immutable cache namespace for cache isolation.
  - **L69–70:** `const isEnabled = Boolean(session) && enabled`. Computes the query's enabled flag by combining the session existence check with the caller-provided `enabled` parameter. This allows callers to disable the query independently of authentication state.
  - **L72–83:** `return useQuery({...})`. Registers the TanStack Query observer for the watchlist GET endpoint.
    - **L74:** `queryKey` uses `getWatchlistQueryKey(cacheNamespace)` for session-scoped cache identity.
    - **L75–78:** `queryFn` wraps `watchlistApi.getWatchlist()` in `runSessionBoundQuery` with the cache namespace, ensuring session boundary safety.
    - **L79:** `enabled: isEnabled` ties execution to both authentication and caller intent.
    - **L80:** `staleTime: 60_000` — 60 seconds before data is considered stale. This is a longer stale time than the transactions query (10s), reflecting that watchlists change less frequently.
    - **L81:** `retry: 2` — retries failed requests up to 2 times. This provides resilience against transient network failures on mobile devices.
  - **L85–87:** Section divider comment for the POST endpoint — add a symbol.
  - **L89–93:** JSDoc comment for `useAddToWatchlistMutation`. States it adds a single symbol to the server-side watchlist, invalidates the watchlist cache on success for consistency, and notes that 400 responses (symbol already added) are silently ignored.
  - **L94:** `export function useAddToWatchlistMutation()`. Hook signature with no parameters, returning a mutation object for adding symbols.
  - **L95–96:** `const queryClient = useQueryClient()`. Accesses the shared TanStack Query client to invalidate the session's watchlist cache after a successful mutation.
  - **L98–99:** `const session = useActiveBrokerQuerySession()`. Reads the active broker session for namespace resolution.
  - **L101–102:** `const cacheNamespace = getSessionQueryCacheNamespace(session)`. Resolves the immutable cache namespace for session isolation.
  - **L104–113:** `return useMutation({...})`. Registers a mutation for adding a symbol to the watchlist.
    - **L106–109:** `mutationFn` accepts a `symbol: string` parameter, wraps `watchlistApi.addSymbol(symbol)` in `runSessionBoundQuery` with the cache namespace.
    - **L110–112:** `onSuccess` callback invalidates the watchlist cache root key `[WATCHLIST_KEY]` within the session's cache namespace using `invalidateSessionQueryRoots`. The `void` operator discards the returned promise, making this a fire-and-forget invalidation.
  - **L116–118:** Section divider comment for the DELETE endpoint — remove a symbol.
  - **L120–123:** JSDoc comment for `useRemoveWatchlistMutation`. States it removes a single symbol from the server-side watchlist and invalidates the watchlist cache on success.
  - **L124:** `export function useRemoveWatchlistMutation()`. Hook signature with no parameters.
  - **L125–126:** `const queryClient = useQueryClient()`. Accesses the shared query client for cache invalidation.
  - **L128–129:** `const session = useActiveBrokerQuerySession()`. Reads the active broker session.
  - **L131–132:** `const cacheNamespace = getSessionQueryCacheNamespace(session)`. Resolves the cache namespace.
  - **L134–143:** `return useMutation({...})`. Registers a mutation for removing a symbol.
    - **L136–138:** `mutationFn` accepts a `symbol: string` parameter, wraps `watchlistApi.removeSymbol(symbol)` in `runSessionBoundQuery` with the cache namespace.
    - **L140–142:** `onSuccess` callback invalidates the watchlist cache using the same pattern as the add mutation.
  - **L146–148:** Section divider comment for the PUT endpoint — replace entire watchlist (reorder or bulk sync).
  - **L150–154:** JSDoc comment for `useReplaceWatchlistMutation`. States it replaces the entire server watchlist, is called after reordering symbols (drag-and-drop) or bulk operations, and notes that `sort_order` is derived from array index (0 = first).
  - **L155:** `export function useReplaceWatchlistMutation()`. Hook signature with no parameters.
  - **L156–157:** `const queryClient = useQueryClient()`. Accesses the shared query client for cache invalidation.
  - **L159–160:** `const session = useActiveBrokerQuerySession()`. Reads the active broker session.
  - **L162–163:** `const cacheNamespace = getSessionQueryCacheNamespace(session)`. Resolves the cache namespace.
  - **L165–174:** `return useMutation({...})`. Registers a mutation for replacing the full watchlist order.
    - **L167–169:** `mutationFn` accepts a `symbols: string[]` parameter (array of symbol strings in desired order), wraps `watchlistApi.replaceWatchlist(symbols)` in `runSessionBoundQuery` with the cache namespace.
    - **L171–173:** `onSuccess` callback invalidates the watchlist cache using the same pattern as the other mutations.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **GET `/api/v2/watchlist`:** Fetches the user's server-side watchlist. No query parameters. Returns watchlist data (type inferred from `watchlistApi.getWatchlist()`).
  - **POST `/api/v2/watchlist/{symbol}`:** Adds a single symbol. Path parameter: `symbol`. Returns success/failure. 400 responses indicate symbol already added (silently ignored per L92 comment).
  - **DELETE `/api/v2/watchlist/{symbol}`:** Removes a single symbol. Path parameter: `symbol`.
  - **PUT `/api/v2/watchlist`:** Replaces the entire watchlist. Request body: array of symbol strings (`string[]`). Sort order derived from array index.
  - **Retry configuration:** GET query has `retry: 2` (L81). Mutations rely on global defaults (no explicit retry).
  - **Stale time:** GET query has `staleTime: 60_000` (60 seconds, L80).

- **Strengths:**
  - Clear separation between query (GET) and mutation (POST/DELETE/PUT) concerns with dedicated hooks for each operation (L62, L94, L124, L155).
  - Consistent session-scoped cache namespace pattern across all hooks (L67, L102, L132, L163), preventing cross-broker data leakage.
  - Mutation `onSuccess` callbacks properly invalidate the watchlist cache root key (L111, L141, L172), ensuring stale data is refetched after modifications.
  - The `useWatchlistQuery` hook accepts an external `enabled` parameter (L62), giving callers fine-grained control over when the query executes.
  - Explicit `retry: 2` on the GET query (L81) provides resilience against transient network failures, which is critical for mobile connectivity.
  - The `void` operator on cache invalidation (L111, L141, L172) explicitly acknowledges the fire-and-forget pattern, making the asynchronous behavior intentional rather than accidental.
  - Well-structured section dividers (L53–55, L85–87, L116–118, L146–148) improve code readability and navigation.
  - JSDoc comments document the design philosophy (L17–30), explaining the Zustand + TanStack Query dual-state pattern for instant UI reactivity with background server synchronization.

- **Issues, Bugs & Risks:**
  - **L110–112, L140–142, L171–173 — `void` on `invalidateSessionQueryRoots`:** While the `void` operator acknowledges fire-and-forget, if cache invalidation fails (e.g., due to a race condition where the namespace is stale), the error is silently swallowed. Consider adding error handling or at minimum a `.catch()` to log failures.
  - **L80 — `staleTime: 60_000` vs. mutation timing:** If a mutation succeeds but the cache invalidation is delayed, the UI may show stale watchlist data for up to 60 seconds. The invalidation should be synchronous or optimistic updates should be used to immediately reflect changes.
  - **L92 — "400 responses (symbol already added) are silently ignored":** This behavior is documented in the comment but there is no corresponding error handling logic visible in this file. The silent ignore must be implemented in `watchlistApi.addSymbol()` or the global error handler, which is not shown here. This creates an implicit contract that could break if the API layer changes.
  - **L155–175 — No optimistic update for drag-and-drop:** The `useReplaceWatchlistMutation` relies solely on cache invalidation after success. During drag-and-drop reordering, this could cause a visible flash where the old order appears briefly before the new order is fetched. Consider using `onMutate` for optimistic updates.
  - **All mutations — No `onError` handling:** None of the three mutation hooks define `onError` callbacks. If a mutation fails (e.g., network error, server error), the user receives no feedback. Consider adding error toasts or retry logic.
  - **L70 — `enabled` parameter shadowing:** The parameter name `enabled` in `useWatchlistQuery(enabled = true)` could be confused with the `enabled` property inside the `useQuery` configuration. While functional, this is a minor readability concern.

- **Recommended Changes & Improvements:**
  - Add `onError` callbacks to all three mutation hooks to provide user feedback on failure (e.g., toast notifications for network errors).
  - Implement optimistic updates in `useReplaceWatchlistMutation` using the `onMutate` pattern to prevent UI flash during drag-and-drop reordering: immediately update the cache with the new order, then roll back on error.
  - Document or implement the "400 responses are silently ignored" behavior explicitly in the mutation's `onError` callback rather than relying on an undocumented upstream behavior.
  - Consider adding `retry` configuration to mutations (e.g., `retry: 1`) to handle transient failures, especially for mobile network conditions.
  - Add a comment at L111/L141/L172 explaining why `void` is acceptable (i.e., invalidation is best-effort and the next query will resolve any inconsistency).


---
<!-- chunk:m07-c008 in=10456 out=8306 verified=true -->

## `src/query/websocket.ts` (Lines 1–650 of 1744)

- **Purpose:** This module provides the complete runtime coordination layer between UI screens and real-time market data sources (WebSocket ticks and bounded REST fallback snapshots). It manages the full lifecycle of live quote subscriptions — including pause buffering during drawer animations, bounded REST retry sequences for cold-start/quiet-market scenarios, multi-symbol batching, session provenance guards, and account-switch isolation. It exports React hooks (`useLiveSymbolQuote`, `useLiveSymbolQuotes`, `useLiveAccount`, `useWebSocketConnection`, `useMarketData`) and utility functions (`pauseLiveSymbolQuoteNotifications`, `resetLiveSymbolQuoteRuntimeState`, `hasLiveQuoteFeedData`, `LiveSymbolQuoteCommitIntervalProvider`) that power real-time Bid/Ask prices, spread badges, flash colors, and floating P&L across the trading terminal's Watchlist, Quote Details, Chart Headers, Order Tickets, and Open Position rows.

- **Why We Use It:** This file is the central real-time data bridge for the entire trading UI. Without it, screens would either show stale data or require naive polling that drains battery/network. The pause-buffering mechanism prevents janky 60fps drawer/sidebar animations from being interrupted by rapid tick storms. The bounded REST fallback ensures cold-start and quiet-market scenarios don't leave Bid/Ask lines blank, while the strict session provenance guards prevent cross-account price leaks — a critical security concern in a multi-broker trading terminal. The generation counter pattern enables clean invalidation on account switch/logout without race conditions. Consumers include `TradeScreen`, `WatchlistScreen`, `QuoteDetailsScreen`, `ChartHeader`, `OrderTicket`, and `OpenPositionRow` components.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–60:** Module-level documentation header. Lines 1–3 provide the file path marker. Lines 5–52 describe the eight core exports: `pauseLiveSymbolQuoteNotifications` (buffers ticks during animations, L9–12), bounded REST fallback with retry delays `[0, 750, 2000, 4000]` ms against `GET /quotes?symbols=...` (L13–19), `resetLiveSymbolQuoteRuntimeState` (clears all state on account switch, L20–22), `useWebSocketConnection` (global WS mount hook, L23–24), `useMarketData` (multi-symbol Zustand selector, L25–27), `useLiveSymbolQuote` (single-symbol high-frequency hook with visual-frame coalescing, L28–33), `useLiveSymbolQuotes` (multi-symbol batch via `SymbolQuoteBatch`, L34–38), `useLiveAccount` (account channel subscription, L39–41). Lines 43–52 describe the UI integration: watchlist rows, quote details, chart headers, order tickets, open position rows, drawer animation smoothness, and cross-account leak prevention via `ActiveBrokerSessionProvenance` and `liveQuoteContextKey`. Lines 54–60 provide a glossary for junior engineers: Tick, Coalesce/batch, Bounded REST fallback, Provenance.

  - **L62–64:** JSDoc module marker identifying this as `websocket.ts`.

  - **L66–67:** Imports React core hooks: `useEffect` for lifecycle management, `useCallback` for memoized callbacks, and `useSyncExternalStore` for external store subscription (Zustand integration).

  - **L69–70:** Imports `useShallow` from `zustand/shallow` — critical for multi-symbol selectors that only re-render when their specific symbol slice changes, preventing unnecessary re-renders across the entire quote map.

  - **L72–73:** Imports `apiClient` from `../api/apiClient` — the authenticated HTTP client used by the bounded REST quote snapshot repair mechanism. This is the client that issues `GET /quotes?symbols=...` requests.

  - **L75–76:** Imports `wsService` from `../api/ws/socket` — the global account/event WebSocket service for authenticated connections.

  - **L78–79:** Imports `quotesWsService` from `../api/ws/quotesSocket` — a dedicated market quotes WebSocket service, separate from the account/event socket. This separation likely exists because quote data is high-frequency and should not interfere with account event streams.

  - **L80:** Imports `interactionLifecycle` from `../utils/interactionLifecycle` — provides `isForeground()` checks to prevent network calls when the app is backgrounded.

  - **L81–84:** Imports `isTimedFetchBackgroundSuspended` and `isTimedFetchOtaReloadQuiesced` from `../utils/apiLatency` — these guard against firing REST calls during background suspension or OTA reload quiescence periods. This prevents wasted network requests during app lifecycle transitions.

  - **L86–87:** Imports `orrnnDemoPublicMarketSocket` — the public demo market WebSocket service used before login for ORRNN Demo mode. This enables browsing demo quotes without authentication.

  - **L89–90:** Imports `QuoteTickEvent` type from `../api/ws/quoteTickNormalizer` — the normalized quote tick event type used throughout this module. This is the canonical shape for a single price update.

  - **L92–93:** Imports `normalizeQuoteTickTimestampToMs` from `../api/ws/quoteTimestamp` — converts seconds/milliseconds/ISO strings into epoch milliseconds. This handles backend timestamp format inconsistencies.

  - **L95–96:** Imports `useTradingState` from `../state/tradingState` — the global Zustand trading state store holding shared quotes and account state. This is the central data store that the WebSocket module writes to and UI components read from.

  - **L98–99:** Imports `useUserPreferences` from `../state/userPreferences` — tracks login state and selected broker ID. Used for provenance and session validation.

  - **L101–102:** Imports `getPublicBrokerContext` and `subscribePublicBrokerContext` from `../state/publicBrokerContext` — provides accessors for unauthenticated public demo market mode. This enables the demo browsing flow.

  - **L104–112:** Imports provenance utilities from `../state/activeBrokerSession`: `captureActiveBrokerSession`, `captureActiveBrokerSessionOwnerStamp`, `getActiveBrokerSessionProvenance`, `isActiveBrokerSessionOwnerStampCurrent`, `isActiveBrokerSessionProvenanceCurrent`, and the `ActiveBrokerSessionProvenance` type. These are critical security primitives — they prevent cross-account quote leaks by tagging every state commit with the active broker session and verifying the session is still current before committing. The `ActiveBrokerSessionProvenance` type carries the session identity that all quote commits must match.

  - **L114–115:** Imports `redactDiagnosticValue` from `../utils/securityRedaction` — scrubs sensitive tokens/URLs from development console logs. This is a security measure to prevent credential exposure in dev tools.

  - **L117–118:** Imports `QuoteItem` type from `../domain/tradingModels` — the domain model shape consumed by UI components. This is the target shape that all quote data is normalized into.

  - **L120–121:** Imports `normalizeSymbol` from `../domain/symbols` — trims and uppercases symbol names for consistent keying. Used to prevent symbol casing mismatches between WS and REST sources.

  - **L123–124:** Imports `hasQuotePriceChange` from `../utils/quotePriceChange` — detects whether Bid or Ask changed between two snapshots. Used to optimize re-renders by skipping commits when only metadata (e.g., volume) changed without a price change.

  - **L126–127:** Imports `calculateQuoteSpreadPoints` and `resolveQuoteDisplayDigits` from `../utils/quoteSpread` — spread calculation and display digits resolver. Spread badges are shown in the UI alongside Bid/Ask.

  - **L129–130:** Imports `resolveBackendQuoteVolume` from `../utils/quoteVolume` — preserves valid backend volume when a tick omits volume. This handles the case where WebSocket ticks don't include volume but REST snapshots do.

  - **L132–133:** Imports `buildRestQuoteTickEvent` from `./restQuoteTick` — converts a raw REST `/quotes` item into a normalized `QuoteTickEvent`. This is the bridge between the REST response format and the canonical tick event shape.

  - **L135–139:** Imports `useActiveBrokerCredentialScopeKey` and `useActiveBrokerQuerySession` from `./authenticatedQueryScope` — provides the active authenticated broker session and its credential scope key. Used to scope query hooks to the correct broker.

  - **L141–142:** Imports `commitQuoteSnapshotIfSessionCurrent` from `./quoteCommitProvenance` — the provenance guard that executes a quote state commit only if the broker session is still current. This is the runtime enforcement of the cross-account leak prevention.

  - **L144–145:** Imports `MARKET_QUOTE_STALE_AFTER_MS` from `../market/quotePolicy` — the maximum age (ms) before a quote is considered stale. This constant defines the freshness window for quotes.

  - **L147–148:** Imports `isOrrnnDemoPublicMarketSelection` from `../api/orrnnDemoPublicMarket` — predicate that checks whether the app is browsing the unauthenticated ORRNN public demo market. Used to decide between authenticated and public data sources.

  - **L150–151:** Imports `resolveContextBoundLiveSymbolQuote` from `./liveSymbolQuoteContext` — context-bound symbol guard that blocks mismatched symbol snapshots from leaking across renders. This prevents symbol A's data from appearing under symbol B's row.

  - **L153–154:** Imports `SymbolQuoteBatch` from `./symbolQuoteBatch` — the per-frame multi-symbol batch accumulator used by `useLiveSymbolQuotes`. This enables batching multiple symbol ticks into a single React state commit.

  - **L156–157:** Imports `scheduleAfterVisualFrame` from `../utils/afterVisualFrame` — `requestAnimationFrame` + post-paint scheduling for smooth 60fps UI updates. This ensures React state commits align with the browser's paint cycle rather than firing asynchronously.

  - **L158:** Imports `getMarketOrderBurstRemainingMs` and `isMarketOrderBurstActive` from `../api/orders/marketOrderInFlight` — used to detect whether a market order burst is active, likely to coordinate quote updates with order placement flow.

  - **L159:** Imports `deferUntilAndroidKeyboardGlideSettled` from `../ui/components/androidKeyboardGlideState` — defers execution until the Android keyboard glide animation settles, preventing layout thrashing during keyboard interactions.

  - **L161–182:** Defines `IosScrollPauseModule` type (L161–164) — an interface for the iOS scroll pause module with `isIosScrollPaused()` and `subscribeIosScrollPause(listener)` methods. The lazy-loading pattern at L166–182 uses a `cachedIosScrollPauseModule` variable (L166) with a tri-state (`undefined`/`null`/`IosScrollPauseModule`) to cache the result. L168–170 returns early if the module has already been resolved. L171–177 attempts to `require('../utils/iosScrollPauseState')` and validates that both methods exist as functions, casting to `IosScrollPauseModule` or `null`. The `try/catch` at L171/L178–180 gracefully handles the module not existing (e.g., on non-iOS platforms or test environments), setting the cache to `null`. The `eslint-disable-next-line` at L172 suppresses the `no-require-imports` rule because this is an intentional lazy conditional load.

  - **L184–209:** Defines `LiveSymbolQuoteCommitIntervalContext` (L184–187) — a React context for the quote commit interval, created conditionally (`typeof React?.createContext === 'function'`) to handle SSR/test environments where `createContext` might not exist. The `LiveSymbolQuoteCommitIntervalProvider` component (L194–209) allows scrollable screens (like TradeScreen on iOS) to apply a minimum quote commit interval to descendant hooks. L201–203 returns children directly if the context is null (SSR fallback). L204–208 uses `React.createElement` with the Provider and the `intervalMs` value.

  - **L211–212:** Defines `LIVE_QUOTE_STALE_MS` — set to `MARKET_QUOTE_STALE_AFTER_MS`, the maximum age for a quote to be considered fresh.

  - **L214–215:** Defines `LIVE_SYMBOL_QUOTE_COMMIT_INTERVAL_MS = 16` — the default minimum interval (~1 frame at 60fps) between React state commits for live symbol quotes. This is the frame budget for a 60fps display.

  - **L217–218:** Defines `LIVE_SYMBOL_REST_DIRECT_TICK_SUPPRESS_MS = 2_000` — suppresses REST fallback snapshot commits if a real WebSocket tick arrived within the last 2,000ms. This prevents REST fallback from overwriting fresher WebSocket data.

  - **L220–223:** Defines `LIVE_SYMBOL_REST_RETRY_DELAYS_MS = [0, 750, 2_000, 4_000]` as a const tuple. The comment explains: closed markets can be silent on WebSocket by design, so retry only a few times to handle transient 409/503 errors without creating a permanent background polling loop. The delays follow a near-exponential backoff pattern starting at 0ms (immediate first attempt), then 750ms, 2000ms, and 4000ms.

  - **L225–226:** Defines `EMPTY_LIVE_QUOTES` — a frozen empty object `Object.freeze({})` used as the default value when a multi-symbol quote hook is inactive or has no symbols. Freezing prevents accidental mutation.

  - **L228–229:** Defines `LiveSymbolQuoteListener` type — the callback signature `(tick: QuoteTickEvent) => void` for per-symbol tick listeners, used by both WS and REST fallback paths.

  - **L231–232:** Defines `LiveSymbolDirectTickAnchor` type — a callback `() => number` returning the timestamp (ms) of the latest direct WebSocket tick observed by a listener. This is used to check whether a REST fallback is still needed.

  - **L234–235:** Module-level mutable variable `liveSymbolNotificationPauseDepth = 0` — tracks how many nested callers have currently paused live symbol quote notifications (e.g., during sidebar animation). This is a depth counter, not a boolean, to support nested pause/release calls.

  - **L237–238:** Module-level `pendingLiveSymbolTicks` — a `Map<LiveSymbolQuoteListener, QuoteTickEvent>` that buffers only the most recent tick per listener while notifications are paused. This ensures that when the pause is released, only the latest tick is delivered, not every tick accumulated during the pause.

  - **L240–241:** Module-level `liveSymbolPauseTimers` — a `Set<ReturnType<typeof setTimeout>>` tracking active auto-release timeout handles. These are safety timers that auto-release the pause if a gesture callback is missed.

  - **L243–244:** Module-level `liveQuoteRuntimeGeneration = 0` — a monotonic generation counter incremented on session reset to invalidate in-flight REST fallback requests. This is the core mechanism for preventing stale data from being committed after an account switch.

  - **L246–261:** Defines `deliverLiveSymbolTick(listener, tick)` — delivers a quote tick to a listener immediately or buffers the latest tick if notifications are paused. L249: If `liveSymbolNotificationPauseDepth > 0`, stores the tick in `pendingLiveSymbolTicks` and returns early (L250–251). L254–260: Otherwise, invokes the listener synchronously inside a try/catch, logging errors at L259 with `console.error('[Quotes] Symbol listener error', error)`. The try/catch is critical — it isolates listener exceptions so one faulty component cannot break other quote subscribers.

  - **L263–276:** Defines `flushPausedLiveSymbolTicks()` — flushes all buffered latest ticks once the pause depth returns to zero. L266: Guards against flushing while still paused or when no ticks are pending. L271–272: Snapshots the map entries into an array and clears the map before delivering — this prevents re-entrant pauses from causing issues during the flush. L275: Delivers each buffered tick to its listener via `deliverLiveSymbolTick`.

  - **L278–316:** Exports `pauseLiveSymbolQuoteNotifications(durationMs = 2_500)` — returns a release function. L285: Increments `liveSymbolNotificationPauseDepth`. L288–289: Sets up `released` flag for idempotency and `timeoutId` variable. L292–309: Defines the `release` callback — L293–295 checks if already released (idempotent guard), L297 sets `released = true`, L300–304 clears the safety auto-release timer and removes it from `liveSymbolPauseTimers`, L307 decrements depth clamped at 0 via `Math.max(0, ...)`, L308 calls `flushPausedLiveSymbolTicks()`. L312–313: Schedules an automatic safety release after `durationMs` (default 2500ms) using `setTimeout(release, Math.max(0, durationMs))` and adds the timer to `liveSymbolPauseTimers`. L315: Returns the `release` function. This safety auto-release ensures a missed gesture callback never permanently freezes quotes.

  - **L318–340:** Defines `RestQuoteFallbackEntry` type — the per-symbol state entry for bounded REST quote snapshot repair. Fields: `symbol` (normalized name, L321), `listeners` (Set of active component listeners, L324), `directTickAnchors` (Map of listener-to-timestamp-getter pairs, L327), `attemptCount` (number of REST attempts made, L330), `completed` (whether the bounded retry cycle is done, L333), `inFlight` (whether an HTTP request is currently in flight, L336), `retryTimer` (active timeout handle or null, L339).

  - **L342–343:** Defines `RestQuoteFallbackOutcome` type — a union of `'resolved' | 'retry' | 'stop'` classifying the result of a single REST quote fallback attempt.

  - **L345–346:** Module-level `restQuoteFallbackEntries` — a `Map<string, RestQuoteFallbackEntry>` mapping normalized symbols to their active REST fallback state. This is the registry of all active fallback subscriptions.

  - **L348–362:** Defines `hasRecentDirectSymbolTick(entry, now = Date.now())` — checks whether any listener for this symbol received a direct WebSocket tick within the last `LIVE_SYMBOL_REST_DIRECT_TICK_SUPPRESS_MS` (2000ms). L350–358: Iterates over all `directTickAnchors`, calling each getter, and returns true if any anchor is finite, positive, and within the suppression window. Returns false at L361 if no anchor qualifies.

  - **L364–374:** Defines `hasObservedDirectSymbolTick(entry)` — checks whether any listener has ever received at least one direct WebSocket tick. L366–371: Same iteration pattern, but only checks `Number.isFinite(directTickAt) && directTickAt > 0` without the time window. This is used to permanently stop REST fallback once WS data is available.

  - **L376–381:** Defines `hasExactQuotePair(quote?)` — validates that a quote snapshot contains positive finite Bid and Ask prices with Ask >= Bid. L378–379: Coerces bid/ask to `Number()`. L380: Returns true only if both are finite, bid > 0, and ask >= bid. This guard prevents publishing malformed quotes.

  - **L383–389:** Defines `getQuoteFreshnessAnchorMs(liveQuote?)` — extracts the best available reception/tick timestamp in milliseconds. L386–388: Tries `lastReceivedAt` first, then falls back to `lastTickAt`, using `normalizeQuoteTickTimestampToMs` which handles seconds/milliseconds/ISO strings. Returns `null` if neither field is available.

  - **L391–395:** Defines `isFreshLiveQuote(liveQuote?)` — returns true if the quote exists, has a valid freshness timestamp, and the age is within `LIVE_QUOTE_STALE_MS`. L393–394: Gets the anchor, checks `!!liveQuote && liveQuoteTickAt !== null`, then compares `Date.now() - liveQuoteTickAt <= LIVE_QUOTE_STALE_MS`.

  - **L397–401:** Exports `hasLiveQuoteFeedData(liveQuote?)` — a public helper used by screens/selectors to check whether a quote snapshot has fresh live feed data. The implementation is identical to `isFreshLiveQuote` (L399–400), suggesting this is intentionally exposed as the public API while `isFreshLiveQuote` is internal.

  - **L403–454:** Defines `asQuoteSnapshotArray(payload)` — unwraps various backend `/quotes` response envelopes. L407–409: If payload is already an array, returns it directly. L411–453: If payload is an object, iterates through candidate keys `['data', 'items', 'quotes', 'symbols', 'ticks', 'results']` (L413). For array values, returns directly (L415–417). For nested object values, recursively calls `asQuoteSnapshotArray` (L420), then checks for symbol-keyed object maps (L426–433) — entries that have a `symbol` or `Symbol` string property. L437–448: Checks if the top-level record lacks a `symbol`/`Symbol`/`s` string property, and if so, tries to interpret it as a symbol-keyed map where each value contains `bid`/`ask`/`volume`/etc. fields. The `mapEntries` at L427–429/L444 injects `symbol: entryKey` into each mapped entry. L450: Falls back to wrapping a single record in an array `[record]`. L453: Returns empty array for non-object payloads. This function handles the inconsistent response formats from different backend endpoints.

  - **L456–490:** Defines `publishQuoteTickToSharedStores(tick)` — writes a normalized `QuoteTickEvent` into the shared `useTradingState` quote store. L458: Uses `tick.rawSymbol || tick.symbol` as the key. L459–488: Sets a comprehensive set of fields: `bid`, `ask`, `lastTickAt` (from tick.timestamp), `lastReceivedAt` (from tick.receivedAt), `feedTickAt` (defaults to timestamp), conditional spread fields (`close`, `high`, `low`, `open`, `spread`) using spread syntax to only include defined values, `volume` with `volumeSource: 'backend'`, `tickVolume`, `realVolume`, `digits` with `digitsSource: 'backend'`, `point`, `tickSize`, `transport`, `stale`, `tradable`, `degraded`, `degradationReason`, `marketState`, `ageMs`, `ageSec`, `sequence`, `tickId`, `source`, `authority`. The conditional spread pattern (`...(tick.field !== undefined ? { field: tick.field } : {})`) ensures optional fields are only set when present, preventing overwriting existing values with `undefined`.

  - **L492–614:** Defines `fetchRestQuoteSnapshotForEntry(entry)` — performs a single bounded REST quote snapshot fetch. L497–503: Guards against background/OTA-reload states using `interactionLifecycle.isForeground()`, `isTimedFetchBackgroundSuspended()`, `isTimedFetchOtaReloadQuiesced()` — returns `'stop'` if any is true. L506: Returns `'stop'` if `entry.inFlight` or `entry.listeners.size === 0`. L512–514: Returns `'resolved'` if a direct WS tick has been observed (REST fallback is no longer needed). L517–520: Returns `'resolved'` if the shared store already holds a fresh quote with valid Bid/Ask — avoids unnecessary network calls. L523–524: Marks entry as in-flight and increments attempt counter. L527: Captures `liveQuoteRuntimeGeneration` for session invalidation. L530–533: Captures the active broker session via `captureActiveBrokerSession()` — returns `'stop'` if no authenticated session exists. L536–539: Captures the session owner stamp via `captureActiveBrokerSessionOwnerStamp()` — returns `'stop'` if no owner stamp. L542: Issues `GET /quotes?symbols=${encodeURIComponent(entry.symbol)}` via `apiClient`. L543–546: Returns `'retry'` on non-ok responses (e.g., 409/503 during warmup). L549–563: Parses JSON, normalizes the response via `asQuoteSnapshotArray`, then iterates to find the matching symbol's tick via `buildRestQuoteTickEvent`. L566–568: Returns `'retry'` if no valid tick was found. L571–577: Checks three conditions for discarding the response: runtime generation changed, session owner stamp is no longer current, or all listeners unmounted — returns `'stop'` if any is true. L581–593: If a recent/direct WS tick exists, only backfills backend volume if the existing quote lacks it, then returns `'resolved'`. L596–597: Otherwise publishes the repaired REST quote snapshot to shared stores and notifies all listeners. L600–609: Catch block logs a redacted diagnostic in dev mode and returns `'retry'`. L610–613: Finally block always clears `entry.inFlight`.

  - **L616–650:** Defines `scheduleRestQuoteSnapshotFallback(entry)` — schedules the next bounded REST snapshot attempt. L619–630: Bails out if `entry.completed`, `entry.inFlight`, `entry.retryTimer !== null`, `entry.listeners.size === 0`, app is backgrounded, timed fetch is suspended, OTA reload is quiesced, or a direct WS tick has been observed — comprehensive guard conditions. L633: Looks up the delay for the current attempt index from `LIVE_SYMBOL_REST_RETRY_DELAYS_MS[entry.attemptCount]`. L634–638: If `delayMs === undefined` (all 4 attempts exhausted), marks `entry.completed = true`. L641–642: Captures the current runtime generation and schedules a `setTimeout`. L643: Sets `entry.retryTimer = null` inside the callback. L646–650: Checks if the runtime generation changed, the entry is still the same object in the registry, listeners still exist, and no direct WS tick has been observed — these checks prevent stale fallback execution after session resets.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **REST Endpoint:** `GET /quotes?symbols={symbol}` (L542) — the bounded REST quote snapshot endpoint. Request: query parameter `symbols` (URL-encoded normalized symbol name). Response: JSON payload that can be an array, `{data: [...]}`, `{items: [...]}`, `{quotes: [...]}`, `{symbols: [...]}`, `{ticks: [...]}`, `{results: [...]}`, nested `{data: {quotes: [...]}}`, symbol-keyed object maps, or a single quote object. The `asQuoteSnapshotArray` function (L406–454) handles all these envelope variants.
  - **Retry Delays:** `[0, 750, 2000, 4000]` ms (L223) — bounded retry sequence for transient failures.
  - **Suppression Window:** `2000` ms (L218) — REST fallback is suppressed if a direct WS tick was observed within this window.
  - **Stale Threshold:** `MARKET_QUOTE_STALE_AFTER_MS` (L212) — maximum age for a quote to be considered fresh.
  - **WebSocket Services:** `wsService` (account/event channel), `quotesWsService` (market quotes channel), `orrnnDemoPublicMarketSocket` (public demo channel).
  - **Account Channel:** `account.<accountId>` (L40–41) — the live account summary WebSocket channel.
  - **Timeouts:** Default pause duration `2500` ms (L283), auto-release safety timer via `setTimeout`.

- **Strengths:**
  1. **Exception isolation (L257–260):** The try/catch around listener invocation prevents one faulty component from breaking other quote subscribers — a critical resilience pattern for a multi-component UI.
  2. **Idempotent release (L293–295):** The `released` flag in `pauseLiveSymbolQuoteNotifications` ensures the release function can be safely called multiple times without decrementing the depth counter below 0.
  3. **Auto-release safety (L312–313):** The safety timeout prevents permanent quote freezing if a gesture callback is missed — a robust defensive pattern.
  4. **Comprehensive envelope unwrapping (L406–454):** The `asQuoteSnapshotArray` function handles 7+ different backend response envelope formats, making the system resilient to backend API inconsistencies.
  5. **Multi-layer session provenance (L530–539, L571–577):** The combination of `captureActiveBrokerSession`, `captureActiveBrokerSessionOwnerStamp`, and runtime generation checks creates defense-in-depth against cross-account data leaks.
  6. **Volume-only backfill (L581–593):** When a WS tick exists but the REST response contains additional volume data, the code only backfills the volume without overwriting the fresher WS bid/ask — a nuanced data merge strategy.
  7. **Conditional spread fields (L464–475):** The spread syntax pattern `...(tick.field !== undefined ? { field: tick.field } : {})` prevents overwriting existing store values with `undefined` for optional fields.
  8. **Bounded retry (L223, L633–638):** The `[0, 750, 2000, 4000]` retry sequence with a maximum of 4 attempts prevents infinite polling loops while still handling transient failures.
  9. **Generation counter (L243–244, L527, L641–648):** The monotonic `liveQuoteRuntimeGeneration` enables O(1) invalidation of all in-flight requests on session reset without tracking individual request IDs.
  10. **Lazy iOS module loading (L166–182):** The tri-state caching pattern (`undefined`/`null`/module) handles platform-specific module availability gracefully.

- **Issues, Bugs & Risks:**
  1. **L244 — Generation counter without mutex:** The `liveQuoteRuntimeGeneration` is a plain module-level variable. In concurrent async scenarios (e.g., multiple REST fallback attempts firing simultaneously), there's a theoretical race between the generation check at L527 and the generation comparison at L572. If `resetLiveSymbolQuoteRuntimeState()` increments the generation between the capture and the comparison, the request is correctly discarded. However, if the increment happens during the `await` at L542, the response at L571–577 will correctly detect the mismatch. This is actually safe due to the synchronous nature of JS, but the pattern is fragile if future refactoring introduces multiple generation increments within the same microtask.
  2. **L226 — `EMPTY_LIVE_QUOTES` typed as `Record<string, any>`:** Using `any` weakens type safety. If a consumer accidentally mutates a value in this object (despite `Object.freeze`), TypeScript won't catch it. A more precise type like `Record<never, never>` or `Readonly<Record<string, QuoteItem>>` would be safer.
  3. **L442 — Very long condition chain:** The line checking for `'bid' in candidate || 'ask' in candidate || ...` spans 13 `in` checks. This is brittle — adding new fields to the `QuoteTickEvent` would require updating this line. Consider extracting this into a named predicate function.
  4. **L542 — URL construction without validation:** The `entry.symbol` is URL-encoded but there's no validation that the symbol is non-empty before constructing the URL. If `entry.symbol` is an empty string, the request would be `GET /quotes?symbols=` which might return unexpected results.
  5. **L600–609 — Error handling returns `'retry'` for all errors:** Network errors, JSON parse errors, and unexpected exceptions all return `'retry'`. A JSON parse error would be retried 3 more times with the same malformed response, which is wasteful. Consider distinguishing between transient network errors and permanent parse errors.
  6. **L271–275 — Flush during re-entrant pause:** While the code snapshots and clears `pendingLiveSymbolTicks` before iterating, if a listener's callback triggers `pauseLiveSymbolQuoteNotifications` again (re-entrant pause), the new pause depth increment happens after the snapshot, potentially delivering ticks that arrive between snapshot and the new pause. The `deliverLiveSymbolTick` at L256 would then buffer these into the newly-created pause, which is correct behavior — but the ordering of operations is subtle and could confuse future maintainers.
  7. **L172 — `require()` usage:** The `require('../utils/iosScrollPauseState')` is used for lazy loading, which is a non-standard pattern in modern React Native/Expo. This could cause issues with bundlers that don't support dynamic `require()` at runtime, or with tree-shaking.
  8. **L283 — Default duration of 2500ms:** The default pause duration of 2500ms is quite long. If a drawer animation takes only 300ms but the caller forgets to call `release()`, quotes will be frozen for 2500ms. The auto-release safety net handles this, but the default could be more conservative.
  9. **L238 — Map keyed by listener reference:** Using listener function references as Map keys works, but if a component re-renders and creates a new function reference (without `useCallback`), the old listener's buffered tick would be orphaned. This depends on consumers correctly memoizing their listeners.

- **Recommended Changes & Improvements:**
  1. **Extract L442 condition chain into a named predicate** like `hasQuoteLikeFields(candidate)` to improve maintainability and reduce the risk of missing new fields.
  2. **Add empty-string guard for `entry.symbol`** before URL construction at L542, returning `'stop'` if the symbol is empty.
  3. **Distinguish error types in the catch block at L600–609:** Return `'retry'` only for network errors; return `'stop'` for JSON parse errors or other permanent failures to avoid wasted retries.
  4. **Tighten `EMPTY_LIVE_QUOTES` type** from `Record<string, any>` to `Readonly<Record<string, never>>` or equivalent to prevent type erosion.
  5. **Add a comment explaining the re-entrant flush safety** at L271–275 to help future maintainers understand the intentional ordering.
  6. **Consider reducing the default pause duration** from 2500ms to something closer to typical animation durations (e.g., 500–1000ms), with the auto-release serving as a safety net rather than the primary mechanism.
  7. **Document the listener stability requirement** for `pendingLiveSymbolTicks` — consumers must use stable function references (via `useCallback`) to avoid orphaned buffered ticks.


---
<!-- chunk:m07-c009 in=9669 out=3811 verified=true -->

## `src/query/websocket.ts` (Lines 651–1300 of 1744)

- **Purpose:** This segment covers the latter half of the WebSocket/TanStack Query integration layer for RTX5's live market data system. It includes: (1) bounded REST snapshot fallback scheduling and lifecycle management for symbols, (2) session-scoped live quote cache management with epoch-based invalidation, (3) a `useWebSocketConnection` hook for global connection lifecycle, (4) a `useMarketData` hook for multi-symbol WebSocket subscription management, (5) synchronous quote resolution helpers (`getLatestLiveSymbolQuote`, `getLatestLiveSymbolQuotes`) used by imperative trade execution, (6) tick-merge logic for combining incoming ticks into snapshot objects, (7) an internal `useOrrnnDemoPublicLiveSymbolQuote` hook for the unauthenticated public demo feed, and (8) the main `useLiveSymbolQuote` hook for authenticated real-time pricing with provenance-guarded commits.

- **Why We Use It:** This is the critical data-flow backbone connecting WebSocket transport to React component rendering. The bounded REST fallback pattern exists because WebSocket connections are unreliable on mobile (especially iOS background/foreground transitions). The session-scoped cache enables synchronous reads for trade execution without awaiting React re-renders. The provenance-guarded commit pattern prevents cross-account data bleed in a multi-broker trading terminal. The shallow comparison and coalescing mechanisms minimize unnecessary React re-renders on high-frequency tick data.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–654:** Closes the guard clause from the previous segment. If conditions are met (from prior context), sets `entry.completed = true` and returns early, preventing redundant REST snapshot fetches when a prior cycle has already finished.

  - **L656–666:** Executes the REST snapshot fetch via `fetchRestQuoteSnapshotForEntry(entry)` using a void promise chain. If the outcome is not `'retry'`, the entry is marked completed and we return. If the outcome IS `'retry'`, `scheduleRestQuoteSnapshotFallback(entry)` is called to set up the next bounded retry with delay. The `.then()` callback is attached to a timer callback at `delayMs`.

  - **L668–677:** Defines `subscribeLiveSymbolRestQuoteFallback` — a function that registers a symbol listener for bounded REST snapshot repair. It normalizes the symbol first, returning a no-op unsubscribe function if the normalized symbol is empty. This prevents invalid symbols from entering the fallback system.

  - **L679–693:** Reuses or creates the shared REST fallback entry. If no entry exists for the normalized symbol, a new entry object is created with empty `Set` for listeners, empty `Map` for directTickAnchors, zero `attemptCount`, `completed: false`, `inFlight: false`, and `retryTimer: null`. The entry is stored in `restQuoteFallbackEntries`.

  - **L695–705:** Attaches the component's listener and its direct WebSocket tick timestamp anchor. Lines 698–705 handle the edge case where a previous bounded cycle ended on transient 409/503 responses: if the entry was marked `completed` but no direct symbol tick has been observed, the attempt count is reset to 0 and completed flag is set to false, giving a new bounded cycle. This allows a later screen consumer to trigger a fresh fallback cycle.

  - **L707–708:** Kicks off the bounded fallback schedule if not already running by calling `scheduleRestQuoteSnapshotFallback(entry)`.

  - **L710–729:** Returns the cleanup callback that detaches this listener when the component unmounts. It removes the listener from both `listeners` Set and `directTickAnchors` Map. If no listeners remain (size === 0), it clears the retry timer, sets it to null, and deletes the entry from the map entirely — preventing memory leaks.

  - **L732–735:** Defines the module-level `latestMergedLiveQuotesBySymbol` Map — a session-scoped cache of the freshest merged per-symbol live quote snapshots. This is used by trade close actions to always observe the latest tick synchronously without React re-render dependency.

  - **L737–765:** `resetLiveSymbolQuoteRuntimeState` — clears all module-level state on epoch/session changes. Increments `liveQuoteRuntimeGeneration` (generation counter to invalidate in-flight REST responses), clears the merged quotes cache, clears all pause timers and resets pause depth, discards buffered ticks, cancels all pending REST retry timers, clears listener sets and direct tick anchors, and finally clears the `restQuoteFallbackEntries` map entirely. This is the nuclear reset for a new broker session.

  - **L767–787:** `useWebSocketConnection` — a React hook that initializes the global WebSocket connection on mount via `wsService.connect()` and disconnects on unmount via `wsService.disconnect()`. Returns the current connection status boolean. Meant to be mounted in a top-level layout provider so the WS connection persists across all screens.

  - **L789–799:** Comment block explaining the architecture: `useEffect` tells WebSocketService to subscribe, the service dispatches ticks to `useTradingState`, and the component reads via Zustand selector so re-renders only occur when specific symbols change.

  - **L800–831:** `useMarketData` hook — subscribes to live price ticks for multiple symbols. Reads `isLoggedIn` and `selectedBrokerId` from `useUserPreferences`. Uses `useSyncExternalStore` for `publicBrokerContext` (unauthenticated demo market awareness). Computes `isPublicDemoMarket` via `isOrrnnDemoPublicMarketSelection`. Creates `transportSymbols` (deduplicated trimmed symbols for WebSocket subscription) and `normalizedSymbols` (deduplicated normalized keys for store reads), both memoized on `symbolsKey`.

  - **L834–856:** Defines a Zustand selector that picks only the quotes the component cares about using shallow equality. The selector checks `isActive`, iterates `normalizedSymbols`, and returns a result object containing only relevant quotes. Subscribes via `useTradingState(useShallow(selector))` to avoid re-renders when unrelated symbols tick.

  - **L858–880:** WebSocket transport subscription management via `useEffect`. For public demo mode (L863–871), subscribes via `orrnnDemoPublicMarketSocket.subscribeToSymbol`. For authenticated mode (L873–879), connects `quotesWsService` and subscribes/unsubscribes the transport symbols. The cleanup function properly unsubscribes all symbols.

  - **L882–897:** Filters stale quotes and keys the returned dictionary by the caller's requested symbol names. Uses `isFreshLiveQuote` to reject stale data, and spreads the live quote with the normalized symbol to ensure consistent keying.

  - **L900–924:** `resolveMergedQuoteSnapshot` — normalizes a quote snapshot for a requested symbol, returns `undefined` if missing or stale. Uses `isFreshLiveQuote` as the freshness gate. If the live quote exists but is not fresh, returns undefined. If no fresh live quote exists at all, also returns undefined. Otherwise returns the fresh quote with the normalized symbol.

  - **L926–953:** `getLatestLiveSymbolQuote` — synchronously reads the freshest cached live quote from both `latestMergedLiveQuotesBySymbol` cache and `useTradingState.getState().quotes`. Compares freshness anchors between the direct cache and store, returning whichever has the higher (fresher) timestamp. Used by imperative trade execution code paths.

  - **L955–972:** `getLatestLiveSymbolQuotes` — batch version of the above, iterates symbols, skips duplicates via `hasOwnProperty` check, and delegates to `getLatestLiveSymbolQuote` for each unique symbol. Used for bulk close actions on the Trade tab.

  - **L974–1011:** `areQuoteSnapshotsEqual` — field-by-field equality check comparing ~18 properties (symbol, bid, ask, digits, digitsSource, point, tickSize, feedTickAt, lastTickAt, lastReceivedAt, lastPriceChangedAt, spread, volume, volumeSource, changePct, transport, stale, tradable, degraded, degradationReason, sequence, tickId). Avoids redundant React state commits when a tick produces no visible change.

  - **L1013–1086:** `mergeQuoteTickIntoSnapshot` — merges an incoming `QuoteTickEvent` into the previous snapshot. Validates tick reception timestamp against `LIVE_QUOTE_STALE_MS`, normalizes feed timestamps, detects price changes for flash animations, resolves volume from previous snapshot if omitted, resolves display digits via `resolveQuoteDisplayDigits`, and constructs the full merged snapshot with all fields including spread calculation via `calculateQuoteSpreadPoints`.

  - **L1088–1201:** `useOrrnnDemoPublicLiveSymbolQuote` — internal hook for unauthenticated public demo WebSocket feed. Uses `useSyncExternalStore` for broker context awareness. Manages a context key combining active state and normalized symbol to prevent stale symbol leaks. Seeds initial quote from `useTradingState`. Implements coalesced commits with iOS scroll pause awareness (`getIosScrollPauseModule`). Subscribes via `orrnnDemoPublicMarketSocket.subscribeToSymbol` and merges ticks into `quoteRef.current`. Cleanup properly unsubscribes, clears timers, and nullifies the ref.

  - **L1203–1263:** `useLiveSymbolQuote` — the main authenticated hook. Reads login state, broker ID, determines public demo vs authenticated mode. Delegates to `useOrrnnDemoPublicLiveSymbolQuote` for public demo. Reads active broker session and credential scope key. Uses `LiveSymbolQuoteCommitIntervalContext` for context-driven commit interval. Creates a composite `liveQuoteContextKey` binding active status + credential scope + symbol to prevent cross-account/cross-symbol bleed. Seeds initial state from trading state, initializes refs for commit management.

  - **L1264–1300:** `cancelScheduledCommit` callback — cancels any pending visual-frame or timer commit by nullifying `quoteCommitCancelRef`, clearing `quoteCommitTimerRef`, and unsubscribing `iosScrollUnsubscribeRef`. Also nullifies `scheduledCommitProvenanceRef`. The `scheduleQuoteCommit` function stores provenance and checks if a commit is already scheduled before creating a new one. The inner `commit` function checks `isMarketOrderBurstActive()` for burst-mode awareness (line 1300 cuts off).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - REST snapshot fetch endpoint: Referenced via `fetchRestQuoteSnapshotForEntry` (not defined in this slice, but called at L657)
  - WebSocket subscriptions: `orrnnDemoPublicMarketSocket.subscribeToSymbol(normalizedSymbol, callback)` for public demo (L864, L1166)
  - `quotesWsService.connect()` / `.subscribe()` / `.unsubscribe()` for authenticated quotes (L874-878)
  - `wsService.connect()` / `.disconnect()` for global connection (L777, L781)
  - No explicit URLs, status codes, or headers defined in this slice — they reside in the service implementations imported from other modules.
  - Retry semantics: Bounded retry with `delayMs` parameter, attempt counting, and completion tracking.
  - Stale threshold: `LIVE_QUOTE_STALE_MS` used to reject ticks older than the threshold (L1026).

- **Strengths:**
  - **L698–705:** Thoughtful handling of transient failure recovery — resets attempt count when a new consumer arrives after a completed cycle, allowing retry without infinite loops.
  - **L735:** Session-scoped cache (`latestMergedLiveQuotesBySymbol`) enables synchronous access for trade execution without React render cycle dependency — critical for latency-sensitive trading operations.
  - **L738–765:** Comprehensive epoch-based reset function ensures no stale data leaks between broker sessions.
  - **L806–810:** Proper use of `useSyncExternalStore` for external store subscription with SSR-safe third argument.
  - **L820–832:** Deduplication of symbols via `Set` prevents redundant WebSocket subscriptions.
  - **L839–853:** Selective Zustand selector prevents unnecessary re-renders when unrelated symbols tick — key performance optimization.
  - **L974–1011:** Field-by-field equality check (`areQuoteSnapshotsEqual`) is more precise than shallow object comparison, preventing false-positive re-renders from metadata changes.
  - **L1128–1151:** iOS scroll pause awareness prevents state commits during user scroll gestures, reducing jank in list-based layouts.
  - **L1239:** Composite context key (`credentialScopeKey:symbol`) prevents cross-account data bleed — essential security property for multi-broker trading.

- **Issues, Bugs & Risks:**
  - **L841:** `useCallback` dependency array uses `[isActive, stableKey]` but references `normalizedSymbols` inside the selector closure. Since `normalizedSymbols` is derived from `symbols` (which changes on every render), the `stableKey` (JSON.stringify) is used as a stable proxy — however, if `normalizedSymbols` array identity changes without `stableKey` changing (e.g., same symbols in different order), the selector may capture stale references. The eslint-disable comment on L851 acknowledges this is intentional but fragile.
  - **L883–897:** The `reduce` creates a new object on every render even when the live quotes haven't changed. For components using `useMemo` or `React.memo` downstream, this could cause unnecessary downstream re-renders. Consider wrapping in `useMemo` if the parent doesn't already do so.
  - **L912–918:** Redundant check — `liveQuote && !freshLiveQuote` returns undefined, then `!freshLiveQuote` also returns undefined. The first check is subsumed by the second. Not a bug but dead code that adds confusion.
  - **L931–953:** `getLatestLiveSymbolQuote` reads from both cache and store synchronously. If the store has been updated between the cache read and store read within the same function call, the freshness comparison could be inconsistent. In practice this is likely safe since JS is single-threaded, but the dual-source lookup pattern is fragile.
  - **L1026:** `Date.now() - lastReceivedAt > LIVE_QUOTE_STALE_MS` — if the device clock is adjusted (e.g., NTP sync), ticks could be incorrectly rejected or accepted. This is a known mobile platform issue but worth documenting.
  - **L1104:** Context key uses template string `${active ? 'active' : 'inactive'}:${normalizedSymbol}` — if `normalizedSymbol` contains a colon character, this could create ambiguous key collisions. Unlikely for standard forex/crypto symbols but worth noting.
  - **L1131:** `deferUntilAndroidKeyboardGlideSettled(commit)` — if this returns true (deferred), the commit is silently dropped. There's no guarantee the deferred commit will eventually fire if the condition persists indefinitely.
  - **L1283–1288:** The `scheduleQuoteCommit` function stores provenance but returns early without scheduling if any commit mechanism is already active. This means the provenance is stored but no future commit is triggered — the stored provenance will only be used when the next `commit()` fires, which may never happen if no new tick arrives.

- **Recommended Changes & Improvements:**
  1. **L841 selector fragility:** Replace the eslint-disable pattern with explicit dependency tracking. Consider using a hash of `normalizedSymbols` array as the stable key, or restructure to avoid the closure dependency issue entirely.
  2. **L912–918 dead code:** Remove the redundant `liveQuote && !freshLiveQuote` check at L912–914 since it's logically subsumed by the `!freshLiveQuote` check at L916–918. This improves code clarity.
  3. **L1026 clock adjustment:** Add a comment documenting the NTP sensitivity, or consider using a monotonic clock source if available in the React Native environment.
  4. **L1104 colon ambiguity:** Use a delimiter unlikely to appear in symbol names (e.g., `|` or `\x00`) for context keys, or JSON.stringify the key components.
  5. **L1283–1288 provenance orphaning:** Ensure that when `scheduledCommitProvenanceRef` is stored but no commit is scheduled, there's a mechanism to trigger it on the next tick arrival. Consider adding a fallback timer or explicit re-check after the early return.
  6. **General:** The code mixes module-level mutable state (`restQuoteFallbackEntries`, `latestMergedLiveQuotesBySymbol`) with React hooks. While necessary for synchronous trade execution, consider documenting the thread-safety assumptions and the epoch-based invalidation contract more explicitly in the module header.


---
<!-- chunk:m07-c010 in=7178 out=3345 verified=true -->

## `src/query/websocket.ts` (Lines 1301–1744 of 1744)

- **Purpose:** This file segment contains two major React hooks and a simple utility hook for the RTX5 mobile trading terminal's live data layer. The first hook (`useLiveSymbolQuote` continuation) implements per-symbol real-time quote subscription with sophisticated commit scheduling that coalesces WebSocket ticks into React state updates, accounting for platform-specific scroll pauses (iOS), keyboard animations (Android), and market order bursts. The second hook (`useLiveSymbolQuotes`) is a multi-symbol variant that batches updates across multiple symbols using `SymbolQuoteBatch` for efficient aggregate P&L computation. The third hook (`useLiveAccount`) is a simple subscription to account-level WebSocket channels. These hooks serve as the bridge between real-time WebSocket data feeds and React component rendering.

- **Why We Use It:** These hooks exist to solve the critical performance challenge of rendering live financial data (quotes, P&L) in a React Native trading application. Financial trading requires sub-16ms update responsiveness while avoiding overwhelming the JavaScript thread with per-tick re-renders. The commit scheduling system (timer-based, visual-frame-based, transition-based) is an engineering solution to the classic React state-batching problem in high-frequency data streams. The multi-symbol variant (`useLiveSymbolQuotes`) specifically exists because the Trade screen's aggregate floating P&L calculation needs synchronized updates across all open positions, which the global `useTradingState` pipeline cannot guarantee under load.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1301–1304:** Timer-based commit deferral during market order bursts. `quoteCommitTimerRef.current` stores a `setTimeout` handle that defers the commit by the remaining burst duration plus 16ms buffer. The `unref?.()` call (line 1302) prevents the timer from keeping the Node.js event loop alive in server-side rendering or test environments. The function returns early to prevent immediate commit execution.

  - **L1306–1312:** Android keyboard glide animation detection. `deferUntilAndroidKeyboardGlideSettled()` takes a callback that checks if a scheduled commit provenance still exists before calling `commit()`. This prevents UI jank when the Android soft keyboard is animating. If the function returns `true`, the method exits early.

  - **L1314–1328:** iOS scroll pause handling. `getIosScrollPauseModule()` returns an optional module that detects when the user is actively scrolling. If scrolling is paused (`isIosScrollPaused()` returns true), the code subscribes to scroll state changes via `subscribeIosScrollPause()`. When scrolling stops (`paused === false`), the subscription is cleaned up and the deferred commit executes if provenance is still valid.

  - **L1330–1331:** Captures the scheduled provenance into a local variable and nullifies the ref, preventing stale provenance from triggering subsequent commits.

  - **L1333–1346:** The `updateLiveQuote` closure wraps the actual state update in `commitQuoteSnapshotIfSessionCurrent()` for session validation. Inside, `setLiveQuote()` uses a functional updater that captures `nextSnapshot` from `liveQuoteRef.current` and applies a double-guard pattern: first checking session validity, then comparing snapshots for equality using `areQuoteSnapshotsEqual()` to avoid unnecessary React re-renders.

  - **L1348–1353:** Comment explains the rationale for different commit strategies. High-frequency commits (≤16ms interval) execute immediately after visual frame via `scheduleAfterVisualFrame()`, while slower intervals use `React.startTransition()` to allow React to deprioritize the update and keep the UI responsive.

  - **L1356–1359:** If `safeCommitIntervalMs === 0`, commits execute synchronously without scheduling—useful for immediate updates.

  - **L1361–1364:** For intervals ≤16ms, uses `scheduleAfterVisualFrame()` which returns a cancellation function stored in `quoteCommitCancelRef.current`.

  - **L1366–1367:** For longer intervals, uses a simple `setTimeout` with the specified interval. The dependency array `[safeCommitIntervalMs]` ensures this memoized callback is recreated when the interval changes.

  - **L1369–1392:** Comment explains this synchronizes seed state and context ownership key. The effect handles session lifecycle: if `activeSession` is falsy, resets both `liveQuoteRef.current` and the `setLiveQuote` state to `undefined` (lines 1372–1376). Otherwise, extracts the session provenance and validates it before seeding the quote with `seedQuote` (lines 1378–1391). Uses the same double-guard pattern with `commitQuoteSnapshotIfSessionCurrent` and snapshot equality checks.

  - **L1394–1461:** Comment indicates this subscribes to per-symbol WebSocket ticks and bounded REST fallback snapshots. The effect guards against missing session/symbol (lines 1396–1403), validates provenance (lines 1405–1408), then defines `applyQuoteTick` which merges incoming ticks into the existing snapshot using `mergeQuoteTickIntoSnapshot()` and stores the result in `latestMergedLiveQuotesBySymbol` (lines 1411–1424). WebSocket listeners record arrival time for REST fallback suppression (lines 1427–1430). REST listeners are identical but don't record timestamps (line 1432). Both listeners are wrapped with `deliverLiveSymbolTick()` for gesture-pause buffering (lines 1434–1436). Subscriptions are established for both WebSocket and REST fallback (lines 1438–1443). The cleanup function unsubscribes both and clears refs (lines 1445–1452).

  - **L1463–1471:** Early return if `!active`. If public demo is active, resolves from `publicDemoQuote`. Otherwise, checks if the live quote context key matches the expected key, resolving to `undefined` on mismatch.

  - **L1473–1482:** JSDoc comment for `useLiveSymbolQuotes` explains this is a multi-symbol sibling to `useLiveSymbolQuote` that uses the same synchronous per-symbol tick path but commits one coalesced snapshot map per frame. The comment explicitly states this bypasses the global `useTradingState` flush pipeline to prevent aggregate floating P&L from freezing under Trade screen load.

  - **L1483–1493:** Hook signature accepts `symbols` array, `active` boolean, and optional `commitIntervalMs`. Reads user login state, active broker session, and credential scope key. Computes `isActive` as conjunction of all three. Converts `commitIntervalMs` to safe integer. Creates a stringified `symbolsKey` for stable memoization.

  - **L1495–1502:** Comment explains the key strategy: map results by original position symbol for consumer lookup via `quotesBySymbol[position.symbol]`. Uses `useMemo` to create `requestedSymbols` from a Set (deduplication) with trimming and filtering. The eslint-disable comment suppresses the exhaustive-deps warning, using `symbolsKey` instead of `symbols` for referential stability.

  - **L1504:** Creates a stable string key from `requestedSymbols` for use in dependency arrays.

  - **L1506–1525:** Comment indicates `buildSeed` constructs initial quote map from `useTradingState` for fresh data. Returns `EMPTY_LIVE_QUOTES` if inactive or no symbols. Iterates through `requestedSymbols`, normalizes each symbol, resolves the merged quote snapshot using either the original symbol or normalized symbol as fallback key (line 1516), and builds the seed map.

  - **L1527–1538:** Initializes refs: `liveQuotesRef` for current snapshot map, `quoteBatchRef` for the `SymbolQuoteBatch` instance (lazily instantiated on lines 1530–1532), and `directQuoteTickAtBySymbolRef` for REST fallback suppression tracking. Initializes `liveQuotes` state with `buildSeed()` result.

  - **L1540–1543:** Additional refs: `commitCancelRef` for frame-based commit cancellation, `commitTimerRef` for timeout-based commits, `iosScrollUnsubscribeRef` for iOS scroll pause subscription cleanup, and `scheduledCommitProvenanceRef` for provenance tracking.

  - **L1545–1560:** `cancelScheduledCommit` callback cancels pending frame/timer commits by calling `commitCancelRef.current?.()` and clearing `commitTimerRef.current`. Cleans up iOS scroll subscription if present. Nullifies provenance and clears the `quoteBatch` staged dirty symbols.

  - **L1562–1629:** Comment indicates `scheduleCommit` coalesces all symbol ticks arriving during the current frame into a single `setLiveQuotes` commit. If a commit is already scheduled (lines 1564–1571), stores provenance and returns. Otherwise, defines the `commit` closure (lines 1574–1621) which mirrors the single-symbol version but uses `quoteBatch.commit()` to produce `nextSnapshots` (line 1610). The double-guard pattern with `commitQuoteSnapshotIfSessionCurrent` is applied (lines 1609, 1614). Uses either frame-based scheduling (lines 1623–1625) or timeout-based scheduling (line 1628) depending on `safeCommitIntervalMs`.

  - **L1631–1718:** Comment indicates this subscribes to per-symbol WebSocket and REST fallback streams for every requested symbol. Guards against inactive state or empty symbols (lines 1633–1640). Validates provenance (lines 1642–1645). Resets batch and re-seeds with fresh store snapshots (lines 1647–1658). Maps over `requestedSymbols` to create individual subscriptions (lines 1660–1703). Each symbol gets an `applyQuoteTick` closure that merges ticks into the batch using `quoteBatch.get()` and `quoteBatch.set()` (lines 1662–1678). WebSocket and REST listeners are created with guarded versions for gesture-pause buffering (lines 1680–1687). Subscriptions are established via `quotesWsService.subscribeToSymbol()` and `subscribeLiveSymbolRestQuoteFallback()` (lines 1689–1694). Cleanup function unsubscribes both and deletes ref entries (lines 1696–1702). Final cleanup calls all unsubscribers and cancels scheduled commits (lines 1705–1708).

  - **L1720:** Returns the `liveQuotes` state map.

  - **L1723–1725:** JSDoc for `useLiveAccount`—a hook to subscribe to live account metrics (equity, balance, etc).

  - **L1726–1743:** Simple hook that reads `useTradingState(state => state.account)` and subscribes to the account-specific WebSocket channel (`account.${accountId}`) on mount, unsubscribing on cleanup. Returns the account state.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - WebSocket subscriptions: `quotesWsService.subscribeToSymbol(symbol, listener)` for real-time quote ticks
  - WebSocket subscriptions: `wsService.subscribe(channel)` where `channel = account.${accountId}` for account metrics
  - REST fallback: `subscribeLiveSymbolRestQuoteFallback(symbol, listener, lastTickGetter)` for bounded fallback snapshots
  - No direct HTTP URLs in this slice—delegated to `quotesWsService` and `wsService` abstractions

- **Strengths:**
  - **L1301–1302:** Uses `unref?.()` pattern for safe timer handling in Node.js SSR/testing environments
  - **L1333–1346:** Double-guard pattern (session validation + snapshot equality) prevents stale updates and unnecessary re-renders
  - **L1348–1353:** Intelligent commit strategy selection based on frequency—visual frame for high-frequency, transition for low-frequency
  - **L1410–1424:** Clean separation of tick application logic with explicit provenance validation
  - **L1495–1502:** Uses `Set` for deduplication and memoization keyed on stringified symbols for stable references
  - **L1529–1532:** Lazy instantiation pattern for `SymbolQuoteBatch` avoids unnecessary object creation
  - **L1660–1703:** Per-symbol subscription pattern with proper cleanup for multi-symbol scenarios

- **Issues, Bugs & Risks:**
  - **L1493:** `JSON.stringify(symbols)` creates a new string every render, which defeats referential equality checks—this should use a custom hash or pre-computed stable key
  - **L1504:** `JSON.stringify(requestedSymbols)` has the same referential stability issue as line 1493
  - **L1531:** Lazy instantiation without a guard against React Strict Mode double-rendering could create multiple `SymbolQuoteBatch` instances
  - **L1577:** Runtime type check `typeof isMarketOrderBurstActive === 'function'` suggests the function may be conditionally imported—this could mask import errors silently
  - **L1660–1703:** Creating subscriptions inside `.map()` without a proper subscription registry pattern makes cleanup fragile—if one symbol fails to subscribe, the entire array creation fails
  - **L1728:** `useTradingState(state => state.account)` creates a new selector function on every render without `useCallback`—this could cause unnecessary re-renders if `useTradingState` uses shallow comparison

- **Recommended Changes & Improvements:**
  - **L1493, L1504:** Replace `JSON.stringify()` with a stable array hash function (e.g., sorted array join or custom hash) to ensure true referential stability
  - **L1531:** Add a guard: `if (quoteBatchRef.current === null) quoteBatchRef.current = new SymbolQuoteBatch();` is correct, but add a comment explaining the Strict Mode interaction
  - **L1577, L1578:** Replace runtime type checking with a proper conditional import or a flag passed as a parameter
  - **L1660–1703:** Refactor subscription creation to use a subscription registry pattern with proper error boundaries and partial cleanup
  - **L1728:** Wrap selector in `useCallback`: `const accountSelector = useCallback((state) => state.account, []); const account = useTradingState(accountSelector);`
  - **General:** Add comprehensive test coverage for race conditions between WebSocket ticks, REST fallbacks, and session changes—the double-guard pattern is complex and error-prone


---
<!-- chunk:m07-c011 in=9242 out=4031 verified=true -->

## `src/state/activeBrokerSession.ts` (Lines 1–642 of 642)

- **Purpose:** This file implements a single-process authority module for managing the currently authenticated broker session state in the RTX5 mobile trading terminal. It provides lifecycle management for broker sessions including transitions (begin/activate), credential rotation, identity validation for async callbacks, and a pub/sub mechanism for notifying dependent subsystems (caches, WebSocket connections, etc.) when sessions change. It acts as the canonical source of truth for which broker/account the app is currently authenticated as, and guards against stale responses from previous sessions.

- **Why We Use It:** In a multi-account trading terminal, sessions can change rapidly (account switching, token refresh, logout). Without a centralized session authority, async REST responses and WebSocket callbacks could silently operate on stale state from a prior account. This module provides: (1) monotonic epoch counters to discard stale data, (2) provenance/owner stamps to validate that responses still belong to the current session, (3) credential generation tracking for token rotation awareness, and (4) event broadcasting so dependent subsystems (trade sockets, position caches, candle caches) can react to session changes. Consumers include the login flow, token refresh handler, trade WebSocket manager, and TanStack Query cache invalidation layers.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–36:** File header comment block. Describes the module's responsibilities: (1) `beginActiveBrokerSessionTransition()` increments epoch, clears capture, broadcasts `'transition'`; (2) `activateBrokerSession()` validates endpoints, generates cache namespace, freezes session, broadcasts `'activated'`; (3) `updateActiveBrokerSessionCredentials()` rotates tokens, bumps credential generation, broadcasts `'credentials_updated'`; (4) provides identity/provenance/owner-stamp validators. Defines key terminology: session epoch, provenance/owner stamp, cache namespace, monotonic.

  - **L38–47:** Import statements. `revalidateBrokerSessionEndpointSet` from `../api/brokerRouting` validates that REST/WS URLs belong to the approved broker services domain. `fingerprintMarketDataHost` and `recordMarketDataEvent` from `../market/marketDataTelemetry` provide telemetry for host fingerprinting and session lifecycle diagnostics.

  - **L49–86:** `ActiveBrokerSession` type definition (frozen/readonly). Fields: `brokerId` (connected broker identifier), `accountLogin` (MT5 account login as string), `apiBase` (validated REST base URL), `feedWsBase` (validated WSS quote feed base), `tradeWsBase?` (optional trade/account realtime stream), `feedStatusUrl` (health status URL), `servicesDomain` (canonical lowercased domain), `investor` (read-only login flag), `cacheNamespace` (unique `<brokerId>:<accountLogin>:<nonce>:<epoch>` key), `sessionEpoch` (monotonic process-local counter), `configVersion` (directory config version tag).

  - **L88–98:** `ActiveBrokerCredentials` type (frozen/readonly). Fields: `accessToken` (Bearer JWT for REST/trade WS), `refreshToken` (long-lived rotation token), `expiresAt` (access token expiration timestamp string).

  - **L100–110:** `ActiveBrokerSessionIdentity` type. Lightweight tuple of `brokerId`, `accountLogin`, `sessionEpoch` used to guard async callbacks across account/broker switches.

  - **L112–128:** `ActiveBrokerSessionProvenance` type. Binds a request/cache operation to both session identity and token generation. Fields: `identity` (core triple), `apiBase`, `cacheNamespace`, `credentialGeneration` (monotonic counter), `credentialIdentity` (random nonce).

  - **L130–155:** `ActiveBrokerSessionOwnerStamp` type. Strong owner stamp for mutations and sockets whose callbacks must be invalidated by in-place credential rotation. Contains flattened fields: `brokerId`, `accountLogin`, `apiBase`, `cacheNamespace`, `sessionEpoch`, `credentialGeneration`, `credentialIdentity`.

  - **L157–164:** `ActiveBrokerSessionCapture` type. Combined immutable snapshot of both session metadata and credentials. Fields: `session` (ActiveBrokerSession), `credentials` (ActiveBrokerCredentials).

  - **L166–170:** `ActiveBrokerSessionTransition` type. Token returned by `beginActiveBrokerSessionTransition` that authorizes a single `activateBrokerSession` call. Contains `sessionEpoch` (target epoch reserved by this transition).

  - **L172–200:** `ActivateBrokerSessionInput` type. Raw input accepted by `activateBrokerSession` before normalization. Fields include `brokerId`, `accountLogin` (string|number), `apiBase`, `feedWsBase`, `tradeWsBase?` (string|null), `feedStatusUrl`, `servicesDomain`, `investor?` (boolean|null), `configVersion` (string|number).

  - **L202–215:** `ActiveBrokerSessionEvent` type. Payload emitted to subscribers on lifecycle events. Fields: `type` ('transition'|'activated'|'credentials_updated'), `sessionEpoch`, `previousSession` (or null), `activeSession` (or null during transition).

  - **L217–218:** `ActiveBrokerSessionListener` type alias. Callback signature `(event: ActiveBrokerSessionEvent) => void`.

  - **L220–236:** Module-level mutable state variables. `currentEpoch` (process-local monotonic counter, initialized to 0), `activeCapture` (current committed capture or null, initialized to null), `listeners` (Set of registered subscribers), `cacheNamespaceNonceSequence` (fallback sequence counter for nonces), `credentialGeneration` (monotonic counter for activations/rotations, initialized to 0), `credentialIdentity` (rotated nonce string, initialized to '').

  - **L238–264:** `createCacheNamespaceNonce()` function. Generates a unique nonce for cache namespace isolation. Uses `crypto.randomUUID()` when available (L249–256), with try/catch fallback. Falls back to combining base-36 timestamp + monotonic sequence + random suffix (L258–263) for React Native environments where Web Crypto may be unavailable. This prevents cold-start epoch collisions on disk-backed caches.

  - **L266–270:** `cleanString()` utility. Coerces string or number to trimmed string; returns `''` for nullish or non-primitive values.

  - **L272–273:** `normalizeBrokerId()` utility. Trims and normalizes a raw broker identifier using `cleanString`.

  - **L275–291:** `normalizeCredentials()` function. Validates and freezes credentials object. Requires non-empty `accessToken` (throws if missing, L281–283). Uses `Object.freeze` to prevent mutation and strips unknown legacy fields by only keeping `accessToken`, `refreshToken`, `expiresAt` (L286–290).

  - **L293–300:** `identityMatches()` function. Returns true if session has exact same `sessionEpoch`, `brokerId`, and `accountLogin` as identity. Normalizes the identity fields via `normalizeBrokerId` and `cleanString` for safe comparison.

  - **L302–307:** `emit()` function. Broadcasts event to a spread copy of all registered listeners (`[...listeners]`) to prevent mutation during iteration (safe iteration pattern).

  - **L309–337:** `beginActiveBrokerSessionTransition()` function. Captures previous session (L312), increments `currentEpoch` (L315), clears `activeCapture` to null (L316), creates frozen transition token (L319), records telemetry (L322–326), emits `'transition'` event with null activeSession (L329–334), returns transition token (L336).

  - **L339–342:** `getActiveBrokerSessionEpoch()` function. Returns the current epoch counter including logged-out state.

  - **L344–444:** `activateBrokerSession()` function. Validates that `transition.sessionEpoch === currentEpoch` and `activeCapture` is null (L351–353, prevents stale/double commits). Normalizes input fields (L356–359). Validates brokerId non-empty, accountLogin positive safe integer, configVersion and servicesDomain non-empty (L361–369). Calls `revalidateBrokerSessionEndpointSet` (L372–380), fails closed on validation error (L383–385). Generates cache namespace nonce (L393), constructs frozen session with all endpoint fields (L396–408), commits activeCapture (L411–414), bumps credentialGeneration (L417), rotates credentialIdentity (L418), records activation telemetry with host fingerprints (L421–433), emits `'activated'` event (L436–441), returns frozen capture (L443).

  - **L446–447:** `activateActiveBrokerSession` alias. Points to `activateBrokerSession` for API convenience.

  - **L449–452:** `captureActiveBrokerSession()` function. Returns current committed capture or null if logged out.

  - **L454–457:** `getActiveBrokerSession()` function. Returns `activeCapture?.session` or null.

  - **L459–468:** `getActiveBrokerSessionIdentity()` function. Extracts and freezes `{brokerId, accountLogin, sessionEpoch}` from a session.

  - **L470–497:** `getActiveBrokerSessionProvenance()` function. Builds frozen provenance stamp. Captures current owner stamp (L475), checks if session still matches active owner on all fields (L476–483). If not current owner, stamps with sentinel values `-1` for credentialGeneration and `''` for credentialIdentity (L490–495).

  - **L499–504:** `captureActiveBrokerSessionProvenance()` function. Returns provenance of active capture or null if logged out.

  - **L506–522:** `captureActiveBrokerSessionOwnerStamp()` function. Returns null if no activeCapture, or if credentialIdentity is empty/credentialGeneration is <=0 (fail-closed guard, L509–511). Otherwise returns frozen owner stamp with all credential fields.

  - **L524–538:** `isActiveBrokerSessionOwnerStampCurrent()` function. Validates owner stamp against active capture on all 7 fields: brokerId, accountLogin, apiBase, cacheNamespace, sessionEpoch, credentialGeneration, credentialIdentity.

  - **L540–552:** `isActiveBrokerSessionProvenanceCurrent()` function. Validates provenance against active session on apiBase, cacheNamespace, identity match, credentialGeneration, and credentialIdentity.

  - **L554–559:** `isActiveBrokerSessionCurrent()` function. Returns true only if identity matches the currently active session via `identityMatches`.

  - **L561–619:** `updateActiveBrokerSessionCredentials()` function. Atomically rotates credentials. Rejects if session transitioned or identity mismatch (L581–583). Clones session with updated `investor` flag if changed (L589–592). Commits frozen capture with new credentials (L595–598). Bumps credentialGeneration and rotates credentialIdentity (L601–602). Records telemetry (L605–608). Emits `'credentials_updated'` event (L611–616). Returns true on success.

  - **L621–627:** `subscribeActiveBrokerSession()` function. Adds listener to the Set, returns cleanup function that deletes the listener.

  - **L629–632:** `clearActiveBrokerSession()` function. Convenience wrapper calling `beginActiveBrokerSessionTransition()` to clear session.

  - **L634–641:** `__resetActiveBrokerSessionForTests()` function. Resets all module state to cold-start values for unit testing: nullifies capture, zeros epoch/generation, clears identity string, clears listeners Set.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module stores endpoint URLs (`apiBase`, `feedWsBase`, `tradeWsBase`, `feedStatusUrl`) but does not make network calls. It references `/ws/v2?token=` in comments (L567) as the trade WebSocket path that requires reconnection on credential rotation. The module delegates actual URL validation to `revalidateBrokerSessionEndpointSet` from `../api/brokerRouting`.

- **Strengths:**
  - Excellent defensive validation at L351–353: prevents stale transitions and double-commit races.
  - Robust nonce generation with graceful fallback (L244–264): handles environments without `crypto.randomUUID`.
  - Thorough fail-closed pattern throughout: L383–385 (endpoint validation), L509–511 (owner stamp guard), L362–364 (input validation).
  - Safe iteration pattern at L304: `[...listeners]` prevents bugs when listeners unsubscribe during event dispatch.
  - Immutable design via `Object.freeze` on all state objects (L319, L396, L411, L463, L486, L513, L595), preventing accidental mutation.
  - Credential generation tracking enables sophisticated staleness detection for WebSocket reconnection logic.
  - Comprehensive telemetry integration (L322–326, L421–433, L605–608) for diagnosing session lifecycle issues.
  - Clean separation of concerns: identity vs. provenance vs. owner stamp provides graduated levels of staleness checking.

- **Issues, Bugs & Risks:**
  - **L362:** The accountLogin validation regex `/^\d+$/.test(accountLogin)` combined with `/[1-9]/.test(accountLogin)` allows `'0123'` to pass (digits only, contains 1-9). If the intent is "positive safe integer", `accountLogin` of `'00000000123'` would pass but may not be intended. The numeric path (`typeof input.accountLogin === 'number'`) uses `Number.isSafeInteger` but the string path does not validate against `Number.isSafeInteger(Number(accountLogin))`, meaning very long digit strings could pass without safe integer guarantee.
  - **L262:** `Math.random()` fallback nonce (L262) is not cryptographically secure. In a security-sensitive trading context, this could theoretically allow nonce prediction attacks if the fallback path is used. The comment at L258 acknowledges this is a "dependency-free React Native-safe nonce" but the security trade-off is not documented.
  - **L491–492:** Non-null assertions (`owner!.credentialGeneration`) at L491 and L494 are used after the `Boolean(...)` check at L476–483, but `owner` could theoretically be reassigned to null between L475 and L491 in a concurrent execution scenario. In practice, JavaScript's single-threaded event loop prevents this, but the pattern is fragile if the module is ever used in a worker context with shared mutable state.
  - **L227:** The `listeners` Set has no upper bound. If a subscription leak occurs (caller forgets to call the unsubscribe function), memory will grow unboundedly. No diagnostic mechanism exists to detect listener accumulation.
  - **L315–316:** There is a potential race condition window between `beginActiveBrokerSessionTransition()` (which sets `activeCapture = null`) and `activateBrokerSession()` (which checks `!activeCapture`). If any async code runs between these calls that reads `activeCapture`, it will see null. This is intentional (invalidation-before-rebuild pattern), but there's no guard against interleaved transitions from different callers.
  - **L601–602:** In `updateActiveBrokerSessionCredentials`, the credential generation is bumped but there is no mechanism to prevent rapid successive credential updates from creating generation gaps that confuse downstream consumers comparing generation numbers.
  - **L634–641:** The `__resetActiveBrokerSessionForTests()` function resets `cacheNamespaceNonceSequence` is NOT reset (missing from the reset), which means test isolation is incomplete. If a test calls `createCacheNamespaceNonce()`, the sequence counter will carry over to the next test.

- **Recommended Changes & Improvements:**
  - **L362:** Add `Number.isSafeInteger(Number(accountLogin))` check for the string path, or document explicitly that leading zeros are acceptable and what the maximum length constraint should be.
  - **L262:** Add a comment documenting the security implications of `Math.random()` as a fallback, and consider using a React Native-compatible crypto library (e.g., `react-native-quick-crypto`) if available in the build.
  - **L227:** Add an optional development-mode listener count assertion or warning (e.g., warn if listeners > 10) to detect subscription leaks early.
  - **L634–641:** Add `cacheNamespaceNonceSequence = 0` to `__resetActiveBrokerSessionForTests()` for complete test isolation.
  - **General:** Consider adding a maximum retry/transition guard (e.g., max 100 transitions per process lifetime) to detect runaway transition loops.
  - **L491–494:** Replace non-null assertions with explicit narrowing (`if (owner) { ... }`) for clarity and safety, even though the logic guarantees `owner` is non-null at that point.
  - **General:** Consider exposing a `getSessionDiagnosticInfo()` method for debugging that returns listener count, current state, and recent transition history to aid in production debugging.


---
<!-- chunk:m07-c012 in=6560 out=5138 verified=true -->

## `src/state/activeBrokerSessionStorage.ts` (Lines 1–251 of 251)

- **Purpose:** This file creates, validates, reads, writes, and clears a versioned `ActiveBrokerSessionManifest` (v2) stored in hardware-backed `SecureStore`. It enforces strict schema validation of broker session routing metadata (broker ID, account login, REST/WS endpoints, services domain, config version), rejects any manifest containing authentication tokens, and provides canonical-vs-legacy shape tracking via a `WeakSet`. It also handles scrubbing obsolete v1 keys from storage.

- **Why We Use It:** This module is the canonical gatekeeper for broker session state persistence. It exists to ensure that only fully validated, endpoint-revalidated manifests are ever persisted or restored, preventing tampered or stale data from being used for session routing. It is consumed by the broker activation flow, cold-start session restoration, and logout flows. The strict fail-closed pattern is critical for security — a corrupted or tampered manifest must never silently restore a session.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L21:** Header comment block. Documents the three exported operations: `createActiveBrokerSessionManifest` (validate + freeze v2 manifest), `parseActiveBrokerSessionManifest` (parse stored JSON, verify version, revalidate endpoints), and the write/read/clear helpers for persisting and scrubbing v1+v2 manifests in `SecureStore`.

  - **L23–L24:** Imports `ActivateBrokerSessionInput` type from the sibling `activeBrokerSession` module. This is the input contract that callers supply when activating a broker session.

  - **L26–L27:** Imports `revalidateBrokerSessionEndpointSet` from `../api/brokerRouting`. This function checks URL protocol schemes and pins hosts to the approved `servicesDomain`, forming the second layer of validation after basic field-presence checks.

  - **L29–L31:** Exports the `SecureStore` key constant `ACTIVE_BROKER_SESSION_MANIFEST_KEY` with value `'rtx5_active_broker_session_manifest_v2'`. The `_v2` suffix ensures version isolation from the legacy v1 key.

  - **L33–L35:** Defines the private legacy v1 key constant `'rtx5_active_broker_session_manifest_v1'`. This key is deleted on read and clear operations but is never trusted for session restoration, as it lacked `servicesDomain` provenance.

  - **L37–L38:** Exports the schema version literal `2` as `ACTIVE_BROKER_SESSION_MANIFEST_VERSION`, typed as `2 as const` for discriminated-union narrowing.

  - **L40–L71:** Defines the `ActiveBrokerSessionManifest` type as a `Readonly<>` object. Fields: `version` (v2), `brokerId` (string), `accountLogin` (string, numeric MT5 login ID), `apiBase` (REST v2 base URL), `feedWsBase` (WS quote feed URL), optional `tradeWsBase` (`/ws/v2` trade stream), `feedStatusUrl` (HTTPS health check), `servicesDomain` (approved host), `configVersion` (directory config tag), and optional `investor` (read-only boolean, absent in older manifests, defaults to false on restore). The `Readonly<>` wrapper enforces immutability at the type level.

  - **L73–L74:** Creates a `WeakSet<ActiveBrokerSessionManifest>` named `canonicalStoredManifests`. This tracks which parsed manifests were stored in canonical v2 shape (no legacy extra fields to drop). `WeakSet` is used so that manifests not referenced elsewhere are garbage-collected, preventing memory leaks.

  - **L76–L78:** Exports `isCanonicalStoredBrokerSessionManifest`, a predicate that checks whether a given manifest was parsed from storage without dropping any legacy extra fields. This allows callers to distinguish an untouched record from one that was migrated/cleaned.

  - **L80–L84:** Defines `cleanString`, a coercion helper that converts `string` or `number` values to a trimmed `String()`, returning `''` for any other type. This normalizes inputs that might arrive as numbers from JSON (e.g., `accountLogin: 123456` instead of `"123456"`).

  - **L86–L144:** `createActiveBrokerSessionManifest` function. Lines 90–98 normalize all candidate routing fields through `cleanString`. Lines 100–111 perform validation: reject if any required field is empty, if `accountLogin` is not purely digits (`/^\d+$/`), if `accountLogin` contains no non-zero digit (`/[1-9]/` — rejects `"0"` and `"00"`), and if `accountLogin` was originally a number that isn't a safe integer. This prevents account-login spoofing via unsafe integer coercion. Lines 113–127 call `revalidateBrokerSessionEndpointSet` with the normalized fields and throw if endpoint validation fails (fail-closed). Lines 129–143 build the final frozen manifest using spread operators to conditionally include `tradeWsBase` and `investor` only when present, keeping the object shape minimal. `Object.freeze` prevents runtime mutation.

  - **L146–L189:** `parseActiveBrokerSessionManifest` function. Returns `null` if `rawValue` is falsy (L151). Parses JSON and checks `version === 2` (L155–L158). Rebuilds the manifest through `createActiveBrokerSessionManifest` (L161–L176), which re-runs all validation including endpoint revalidation. Note L170–L172: manifests from contract v3 carry a feed-auth field that is intentionally ignored so old sessions restore without re-login. L174–L175: `investor` is only set when explicitly `=== true`. Lines 178–182: checks whether the parsed JSON had exactly the same keys and values as the rebuilt manifest; if so, records the manifest in `canonicalStoredManifests` (meaning no legacy fields were dropped). The `catch` block (L185–L188) returns `null` on any error (fail-closed).

  - **L191–L203:** `writeActiveBrokerSessionManifest` function. Creates a manifest via `createActiveBrokerSessionManifest`, then dynamically imports `secureStorage` and serializes to JSON with `JSON.stringify`. Returns the frozen manifest. The dynamic import pattern allows lazy loading of the secure storage module.

  - **L205–L209:** `clearLegacyActiveBrokerSessionManifest` removes the v1 key from SecureStore. The JSDoc notes that v1 is "never read or trusted" and its removal is "housekeeping after login."

  - **L211–L241:** `readActiveBrokerSessionManifest` function. Lines 213–222 contain a critical comment explaining why `react-native` is never dynamically imported here: in Metro/Hermes production bundles, a dynamic ES import of `react-native` compiles to `metroImportAll`, which evaluates ALL 96 lazy getters including `PushNotificationIOS` → `new NativeEventEmitter(null)`, throwing a fatal iOS Invariant Violation. Instead, it dynamically imports `../utils/secureStorage` which wraps the secure storage operations. Lines 225–228 call `getSecureItemAsync` with the v2 key and `isNativeSecureStoragePlatform()` flag — transient native errors are thrown (not caught) so callers don't mistake a Keychain lock error for "logged out" and delete valid credentials. Line 233: background cleanup of the legacy v1 key via `void` fire-and-forget with `.catch(() => undefined)`. Lines 235–238: if a v2 blob existed but failed validation (`rawValue && !manifest`), the corrupt/tampered key is deleted — this is a security measure against tampered manifests.

  - **L243–L250:** `clearActiveBrokerSessionManifest` deletes both v2 and legacy v1 keys from SecureStore using `Promise.all` for parallel deletion. This is called during logout.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly defined in this slice — endpoint URLs are provided as parameters and validated by `revalidateBrokerSessionEndpointSet` from `../api/brokerRouting`. The manifest stores `apiBase`, `feedWsBase`, `tradeWsBase`, `feedStatusUrl` as validated routing metadata.

- **Strengths:**
  - **L100–L111:** Robust input validation with regex checks on `accountLogin` preventing non-numeric and zero-only account IDs.
  - **L113–L127:** Endpoint revalidation against `servicesDomain` prevents SSRF-style attacks using malicious endpoint URLs.
  - **L132–L143:** `Object.freeze` prevents runtime mutation of the manifest after creation.
  - **L185–L188:** Fail-closed `catch` block ensures corrupt data never silently propagates.
  - **L213–L222:** Thorough documentation of the Metro/Hermes dynamic-import pitfall, preventing a class of iOS crashes.
  - **L235–L238:** Scrubbing corrupt/tampered manifests protects against persistence of invalid state.
  - **L74:** `WeakSet` prevents memory leaks from tracking parsed manifests.

- **Issues, Bugs & Risks:**
  - **L103:** The regex `/^\d+$/` combined with `/[1-9]/` rejects `"0"` and `"00"` but would also reject a legitimate account login like `"012345"` because `/[1-9]/` passes — actually this is fine, `"012345"` passes `/[1-9]/` because it contains `1`. However, `"000000"` is correctly rejected. No bug here on closer inspection.
  - **L103:** The check `(typeof input.accountLogin === 'number' && !Number.isSafeInteger(input.accountLogin))` only applies when `input.accountLogin` is a `number`. But at L92, `accountLogin` is already `cleanString(input.accountLogin)` which returns a string. So by L103, `accountLogin` is always a string, and the `typeof input.accountLogin` check references the *original* input, not the cleaned string. This is correct — it checks whether the raw input was a number that lost precision during string conversion.
  - **L233:** The fire-and-forget legacy v1 cleanup (`void removeSecureItemAsync(...)`) could theoretically race with `clearActiveBrokerSessionManifest` if both are called concurrently during logout. However, `removeSecureItemAsync` on an already-deleted key is idempotent, so this is not a practical risk.
  - **L179–L182:** The canonical-check comparison `Object.entries(manifest).every(([key, value]) => parsed[key] === value)` uses strict equality. If `parsed` has extra keys beyond the manifest's keys, the `Object.keys(parsed).length === Object.keys(manifest).length` check on L179 would catch this. This is correct.

- **Recommended Changes & Improvements:**
  - Consider adding a `JSON.stringify` key-ordering test or documenting that key order in stored JSON is not guaranteed — if `parsed` has the same keys but in different order, the `Object.keys` comparison still works, but the `===` value comparison could fail for edge cases with numeric-vs-string coercion from JSON parsing.
  - The `investor` field at L175 is set to `parsed.investor === true`, but `createActiveBrokerSessionManifest` at L142 uses `input.investor === true` for the conditional spread. If `input.investor` is `undefined` (as when the field is absent from parsed JSON), the spread evaluates to `false` and omits the field. This is correct but could be clearer with an explicit comment.
  - Consider adding telemetry/logging on L185–L188 catch block to distinguish between JSON parse errors and endpoint validation errors for debugging purposes.

---

## `src/state/brokerSessionStorage.ts` (Lines 1–158 of 158)

- **Purpose:** High-level persistence facade over `SecureCredentialBundleStore` and `secureStorage` utilities for reading, replacing, migrating, and clearing authenticated broker session credentials. It enforces native-only credential storage (scrubbing legacy web `AsyncStorage` keys and throwing on web), delegates credential CRUD to a bound `SecureCredentialBundleStore` singleton, and provides cleanup of obsolete pre-epoch route aliases (`broker_id`, `server_url`, `logo_url`) and legacy unbound token keys.

- **Why We Use It:** This file is the single point of contact for persisting and retrieving broker authentication credentials (access tokens, refresh tokens, expiration). It exists to abstract away the hardware-backed SecureStore plumbing, enforce platform restrictions (credentials must never be stored in browser `AsyncStorage`), and maintain backward compatibility with legacy credential key formats through migration paths. It is consumed by the login flow (credential replacement), cold-start session restoration (credential retrieval), and logout flows (credential clearing).

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L20:** Header comment block. Documents three main capabilities: (1) native-only enforcement with `assertNativeAuthCredentialStorage` scrubbing legacy web keys, (2) credential CRUD delegation to `SecureCredentialBundleStore` bound to `(brokerId, accountLogin)`, and (3) cleanup of obsolete route aliases and legacy token keys.

  - **L22–L23:** Imports `AsyncStorage` from `@react-native-async-storage/async-storage` with comment noting it's "used on web only to scrub legacy auth keys." This is the fallback storage that must be cleaned up on web platforms.

  - **L25–L26:** Imports `Platform` from `react-native` for runtime platform detection (`'ios'`, `'android'`, `'web'`). Used throughout for conditional logic based on platform.

  - **L28–L33:** Imports `getSecureItemAsync`, `removeSecureItemAsync`, `setSecureItemAsync` from `../utils/secureStorage`. These are hardware-backed SecureStore wrappers for Keychain (iOS) and Keystore (Android).

  - **L35–L46:** Imports from `./secureCredentialBundle`: `AUTH_CREDENTIAL_BUNDLE_KEY` (canonical v1 bundle key), `LEGACY_AUTH_CREDENTIAL_KEYS` (array of legacy individual token keys), `LEGACY_ACCESS_TOKEN_KEY`, `LEGACY_EXPIRES_AT_KEY`, `LEGACY_REFRESH_TOKEN_KEY` (individual legacy token key constants), `SecureCredentialBundleStore` (the versioned credential bundle store class), and types `LegacyAuthCredentialInput`, `SecureAuthCredentialBundle`, `SecureAuthCredentialInput`.

  - **L48–L55:** Defines exported legacy SecureStore key constants: `ACTIVE_BROKER_ID_KEY` = `'broker_id'`, `ACTIVE_BROKER_SERVER_URL_KEY` = `'server_url'`, `ACTIVE_BROKER_LOGO_URL_KEY` = `'logo_url'`. These are pre-epoch route aliases that must be scrubbed during migration.

  - **L57–L64:** Re-exports legacy token key constants from `secureCredentialBundle`: `ACCESS_TOKEN_KEY`, `REFRESH_TOKEN_KEY`, `EXPIRES_AT_KEY`. These re-exports maintain backward compatibility for any callers that import these from this module.

  - **L66–L67:** Re-exports `AUTH_CREDENTIAL_BUNDLE_KEY` from `secureCredentialBundle`. This is the canonical versioned credential bundle key (`'rtx5_auth_credential_bundle_v1'`).

  - **L69–L76:** Creates a module-level singleton `secureCredentialBundleStore` instance. The comment at L70–L71 explains that transient native read errors are allowed to propagate ("throw on transient native read errors") so callers never mistake a busy Keychain/Keystore during rapid OTA reload for missing credentials and wipe the session manifest. The constructor receives adapters for `getItem`, `setItem`, `removeItem` — `getItem` passes `Platform.OS !== 'web'` as the native flag, while `setItem` and `removeItem` are passed directly.

  - **L78–L82:** Defines `WEB_AUTH_STORAGE_KEYS` as a const tuple combining `AUTH_CREDENTIAL_BUNDLE_KEY` with all `LEGACY_AUTH_CREDENTIAL_KEYS`. This is the complete list of keys to scrub from `AsyncStorage` on web.

  - **L84–L89:** `clearLegacyWebAuthStorage` function: if running on web, removes all `WEB_AUTH_STORAGE_KEYS` from `AsyncStorage` using `multiRemove`. This scrubs any credentials that were previously stored in browser `AsyncStorage`.

  - **L91–L97:** `assertNativeAuthCredentialStorage` function: if running on web, first clears legacy web auth storage (L94), then throws an error with message `'Secure broker credential storage is unavailable on web.'` (L95). This ensures credentials are never persisted in browser storage — a security requirement. The function fails closed by throwing after cleanup.

  - **L99–L110:** `clearLegacySelectedBrokerSession` function. JSDoc at L99–L103 explains these are "pre-epoch route aliases" that must not be paired with credential bundles. Uses `Promise.all` to remove `ACTIVE_BROKER_ID_KEY`, `ACTIVE_BROKER_SERVER_URL_KEY`, and `ACTIVE_BROKER_LOGO_URL_KEY` in parallel. Note: this function does NOT call `assertNativeAuthCredentialStorage` — it only removes keys, which is safe on all platforms.

  - **L112–L120:** `clearAuthSessionTokens` function. On web (L114–L117): clears legacy web auth storage and returns early — does not throw, unlike `assertNativeAuthCredentialStorage`, because clearing on web is always safe. On native (L119): delegates to `secureCredentialBundleStore.clear()` which removes the canonical credential bundle.

  - **L122–L130:** `clearLegacyAuthSessionCredentials` function. On web (L124–L127): removes only `LEGACY_AUTH_CREDENTIAL_KEYS` from `AsyncStorage` (not the canonical bundle key). On native (L129): delegates to `secureCredentialBundleStore.clearLegacy()` which removes only legacy unbound aliases without affecting the active credential bundle.

  - **L132–L138:** `replaceAuthSessionCredentials` function. Calls `assertNativeAuthCredentialStorage()` first (L136) to enforce native-only storage, then delegates to `secureCredentialBundleStore.replace(input)` (L137). This atomically replaces the credential bundle for a given `(brokerId, accountLogin)` pair.

  - **L140–L147:** `getStoredAuthSessionCredentials` function. Calls `assertNativeAuthCredentialStorage()` (L145) for the same native-only enforcement, then delegates to `secureCredentialBundleStore.get(expected)` (L146). The optional `expected` parameter allows callers to verify the stored bundle matches an expected `(brokerId, accountLogin)` — if the stored bundle doesn't match, it returns `null`.

  - **L149–L157:** `migrateLegacyAuthSessionCredentials` function. Calls `assertNativeAuthCredentialStorage()` (L155), then delegates to `secureCredentialBundleStore.migrateLegacy(input)` (L156). Takes `brokerId`, `accountLogin`, and optional `credentials` (of type `LegacyAuthCredentialInput`) to migrate legacy preference-bound tokens into the canonical v1 SecureStore bundle and scrub legacy keys.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice — this module deals exclusively with local credential persistence, not network communication.

- **Strengths:**
  - **L91–L97:** `assertNativeAuthCredentialStorage` provides a centralized guard that prevents credential persistence on web, enforcing the hardware-backed storage requirement consistently across all credential operations.
  - **L72–L76:** Singleton pattern for `secureCredentialBundleStore` ensures consistent state and avoids multiple store instances.
  - **L114–L117:** `clearAuthSessionTokens` gracefully handles web by clearing `AsyncStorage` instead of throwing, recognizing that clearing is always safe.
  - **L105–L109:** `clearLegacySelectedBrokerSession` uses `Promise.all` for efficient parallel removal of three legacy keys.
  - **L141–L147:** `getStoredAuthSessionCredentials` accepts optional `expected` parameter for defensive verification, preventing mismatched broker/account credential bundles from being returned.

- **Issues, Bugs & Risks:**
  - **L70–L71:** The comment mentions throwing on transient native read errors, but the actual `getSecureItemAsync` call at L73 does not have special error handling for transient errors vs. "not found" errors. If the underlying `secureStorage` implementation doesn't distinguish between these, callers could still mistake transient errors for missing credentials.
  - **L104–L110:** `clearLegacySelectedBrokerSession` does not call `assertNativeAuthCredentialStorage`. While the comment explains these are pre-epoch aliases, on web these keys might not exist in SecureStore but could exist in `AsyncStorage`. The function uses `removeSecureItemAsync` which may or may not cover `AsyncStorage` depending on the `secureStorage` implementation.
  - **L125:** `clearLegacyAuthSessionCredentials` on web uses `AsyncStorage.multiRemove([...LEGACY_AUTH_CREDENTIAL_KEYS])` but does not include `AUTH_CREDENTIAL_BUNDLE_KEY` in the removal list, while the native path calls `secureCredentialBundleStore.clearLegacy()`. The asymmetry in key sets between web and native paths could lead to inconsistent behavior.
  - **L136, L145, L155:** All three credential CRUD functions call `assertNativeAuthCredentialStorage()` which throws on web. This means these functions are completely unusable on web, which is correct but means any code path that reaches these functions on web will crash with an unhandled error rather than a graceful degradation.

- **Recommended Changes & Improvements:**
  - Add explicit error handling in `getSecureItemAsync` calls to distinguish "key not found" from transient native errors, or document the contract of the underlying `secureStorage` module regarding error differentiation.
  - Consider adding platform-specific logging when `assertNativeAuthCredentialStorage` throws, to aid debugging in development builds.
  - The re-exports at L57–L64 (`ACCESS_TOKEN_KEY`, `REFRESH_TOKEN_KEY`, `EXPIRES_AT_KEY`) should include deprecation annotations (`@deprecated`) to guide consumers toward using the canonical `AUTH_CREDENTIAL_BUNDLE_KEY` pattern instead.
  - Consider whether `clearLegacySelectedBrokerSession` should also handle `AsyncStorage` cleanup on web, for consistency with `clearAuthSessionTokens`.


---
<!-- chunk:m07-c013 in=9339 out=4901 verified=true -->

## `src/state/connectionLatency.ts` (Lines 1–650 of 901)

- **Purpose:** This file implements a single shared, lifecycle-aware runtime coordinator for two latency metrics in the RTX5 mobile trading terminal: (1) **Gateway RTT** (`gatewayLatencyMs`) — the round-trip time between the device and the gateway/broker server, sourced either from the Binary TCP wire (Hop A, via `GET /api/tcp-client/status`) or from WebSocket ping/pong (Hop B, via `/ws/v2` or `/ws/feed`); and (2) **Trade Execution Latency** (`tradeLatencyMs`) — the most recent order/close/modify execution latency derived from order latency telemetry samples and local trade journal updates. It provides a pure-TypeScript singleton store with subscriber notification, foreground-only polling, session-scoped lifecycle awareness, and broker-switching invalidation.

- **Why We Use It:** This is the central latency observability module that the Chart screen, Quotes screen, and trade execution feedback UIs consume via `useSyncExternalStore`. It abstracts away the complexity of dual-source gateway RTT resolution (TCP bridge vs. WebSocket fallback), trade journal latency aggregation, lifecycle-aware polling control, and session identity tracking — all of which would otherwise be scattered across multiple components. The singleton pattern ensures only one poller runs at any time, preventing duplicate network traffic. The `Object.freeze` + equality-check pattern prevents unnecessary re-renders.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–23:** Header comment block describing the file's dual responsibility: gateway RTT (Hop A: TCP status polling with 3s interval, 4s timeout, 15s max age, `X-Broker-ID` header; Hop B: WebSocket ping/pong with 60s max age) and trade execution latency from order latency telemetry and journal updates. Documents lifecycle constraints: polls only while foreground + online + subscribed; clears state on broker/account switch.

  - **L25–58:** Import block. Imports React hooks (`useCallback`, `useSyncExternalStore`), broker session utilities (`captureActiveBrokerSession`, `subscribeActiveBrokerSession`), journal session scope key builder, order latency telemetry functions (`getOrderLatencySamples`, `resolveOrderSampleLatencyMs`, `subscribeOrderLatencySamples`, `OrderLatencySample` type), public broker context, connection telemetry store (including test reset), feed health runtime, interaction lifecycle, timed-fetch suspend/OTA-reload guards, Android keyboard glide state helper, and RTT formatting utilities (`TCP_STATUS_FETCH_TIMEOUT_MS`, `TCP_STATUS_POLL_INTERVAL_MS`, `formatWireLatency`, `resolveDisplayedRttMs`, `TcpWireStatus` type).

  - **L60–61:** `GATEWAY_PING_POLL_INTERVAL_MS` is exported as an alias for `TCP_STATUS_POLL_INTERVAL_MS`, matching the web terminal server's 3-second wire ping cadence.

  - **L63–64:** `DEFAULT_LOCAL_BRIDGE_ORIGIN` constant set to `'http://127.0.0.1:18404'` — the default local Binary TCP bridge origin for Android/iOS standalone builds.

  - **L66–68:** `DEFAULT_WEB_TERMINAL_STATUS_ORIGIN` constant set to `'https://webterminal.orrnn.com'` — the deployed web terminal fallback origin for the TCP status endpoint.

  - **L70–75:** `TradeJournalLatencyEntry` type: a record of a trade journal latency measurement with fields `source`, optional `accountLogin`, optional `latencyMs`, and required `createdAt`.

  - **L77–82:** `ConnectionLatencySnapshot` type: the frozen snapshot shape containing `gatewayLatencyMs`, `gatewayConnected`, `tradeLatencyMs`, and `sessionScope`.

  - **L84–88:** `GatewayProbeOptions` type: optional parameters for customizing gateway probes — `baseUrl`, `brokerId`, `sessionId`.

  - **L90:** `Listener` type alias: `() => void`, used by the subscriber set.

  - **L92–94:** Section divider comment: "Pure formatting & parsing helpers (tested directly in Node)."

  - **L96–114:** `formatCompactLatencyNumber` function: Formats latency in ms as a compact string. Returns `"--"` for non-finite/negative/undefined values, `"0"` for zero, and delegates to `formatWireLatency` for positive values, stripping a trailing `"ms"` suffix if present. Handles `<10` (one decimal) and `>=10` (integer) per the web terminal parity spec.

  - **L116–120:** `formatGatewayPingBadge` function: Formats a `Ping : <time>` readout for the Chart header. If the formatted value is `"--"`, returns `"Ping : --"`, otherwise `"Ping : <value>ms"`.

  - **L122–126:** `formatLatencyWithUnit` function: Appends `" ms"` unit suffix unless the formatted value is `"--"`.

  - **L128–139:** `toPositiveFinite` helper: Safely converts unknown values to positive finite numbers. Accepts numbers directly or strings that can be parsed. Returns `undefined` for anything non-finite, negative, zero, or non-parseable.

  - **L141–168:** `extractBridgeGatewayLatencyMs` function: Extracts RTT from a `/api/tcp-client/status` payload. Priority: `avg_rtt_ms` (or `avgRttMs`) > 0, then `rtt_ms` (or `rttMs`) > 0, else `undefined`. Returns `undefined` immediately if `connected === false` or payload is not a non-array object. Uses `toPositiveFinite` for safe numeric parsing of both snake_case and camelCase field names.

  - **L170–192:** `resolveBridgeOriginFromApiBase` function: Resolves HTTP origin when `apiBase` targets the embedded local Binary TCP bridge. Recognizes `127.0.0.1`, `localhost`, `10.0.2.2` as loopback hosts and ports `18404`/`18414` as bridge ports. Returns the origin string or `null` on invalid input or parse failure.

  - **L194–210:** `resolveHttpOrigin` function: Generic HTTP origin extractor from any valid HTTP(S) URL. Returns `protocol//host` or `null` on failure.

  - **L212–226:** `rewriteBridgeHttpUrl` function: Uses a global `__rtx5RewriteBridgeHttpUrl` function (if injected) to rewrite bridge URLs. Catches exceptions and falls back to the original URL. This allows test environments or custom configurations to remap bridge addresses.

  - **L228–304:** `resolveLatestTradeLatencyMs` function: Resolves the newest trade execution latency from two sources: (1) order latency telemetry samples matching the active session scope, checking for `placement_terminal`, `order_filled`/`order_rejected` (WebSocket), and `rest_completed`/`rest_failed` (REST) phases, with fallback to `terminalRttMs` or `restRttMs`; (2) trade journal entries matching `source === 'Trades'` and the active account login. Selection logic at L297–301: if both sources exist, prefers the journal entry if `createdAtMs > recordedAtMs + 250` (250ms tolerance window), otherwise uses the sample's latency. Final fallback at L303: returns whichever source is available.

  - **L306–308:** Section divider: "Runtime singleton store & shared foreground-only poller."

  - **L310:** `listeners` Set: Stores subscriber callbacks for state changes.

  - **L312–317:** Singleton mutable state: `pollTimer` for the interval handle, `probeAbortController` for cancelling in-flight probes, `inFlightProbePromise` for deduplication, `probeGeneration` counter for staleness detection, `runtimeSubscriptionsBound` flag, and `runtimeUnsubscribers` array for cleanup.

  - **L319–322:** Session-scoped state: `activeSessionScope` string, `activeAccountLogin` optional string, `sessionActivatedAtMs` timestamp, and `latestJournalTradeEntry` optional entry.

  - **L324–329:** `currentSnapshot` initialization: A frozen default snapshot with all undefined/false/empty values, preventing stale state from leaking between sessions.

  - **L331–342:** `notifyListeners` function: Calls `deferUntilAndroidKeyboardGlideSettled` first (L332) — if deferred, returns early to avoid re-renders during keyboard animation. Otherwise iterates all listeners with try-catch isolation (L338–340) so one subscriber error cannot break others.

  - **L344–356:** `commitSnapshot` function: Deep equality check across all four snapshot fields (L345–350) to prevent unnecessary re-render notifications. If changed, freezes the new snapshot and notifies listeners.

  - **L358–375:** `syncGatewaySnapshotFromTelemetry` function: Reads `useConnectionTelemetryStore` state, resolves the displayed RTT via `resolveDisplayedRttMs` (handling connection state, TCP status, WS latency with timestamps), and commits the updated snapshot. Sets `gatewayConnected` to true only when both `connectionState === 'connected'` and `isOnline` (L372).

  - **L377–415:** `syncFeedHealthIntoTelemetry` function: Maps feed health status to telemetry connection state. Skips when offline (L380) or when `feed.identity` is absent (L383 — guest public demo mode). Switch cases: `healthy` → sets connected + clears stale; `stale_or_degraded` → sets stale; `connecting` → sets connecting if not already connected; `reconnecting` → sets reconnecting; `provider_down`/`auth_failed` → sets error state; `market_unavailable` → clears stale only (L409 — weekend/holiday is not a transport failure).

  - **L417–434:** `syncSessionIdentity` function: Captures the active broker session, builds the journal session scope key, and compares against current state. If session/login changed: updates scope, login, resets `sessionActivatedAtMs` to `Date.now()`, clears `latestJournalTradeEntry`, increments `probeGeneration`, and aborts any in-flight probe. Returns `true` if state changed.

  - **L436–451:** `refreshTradeLatency` function: Calls `syncSessionIdentity`, resolves the latest trade latency from samples and journal entries, and commits the updated snapshot.

  - **L453–482:** `recordTradeJournalLatencyMs` exported function: Records a trade execution latency from the terminal journal. Validates latency (finite, non-negative), ensures runtime subscriptions are bound, syncs session identity, validates account login match (L470: strict trim + equality check), sets `latestJournalTradeEntry`, and calls `refreshTradeLatency`.

  - **L484–511:** `fetchWithTimeout` async function: Creates a child `AbortController` linked to the `parentSignal` (L490–495). Sets a timeout using `TCP_STATUS_FETCH_TIMEOUT_MS` (L497). Calls `unref()` on the timer (L498) to prevent the timer from keeping the process alive. Fetches with `cache: 'no-store'` and the provided signal. Cleanup in `finally` block (L508–509): clears timeout and removes parent abort listener.

  - **L513–519:** `resolveConfiguredWebTerminalStatusOrigin` function: Resolves the web terminal status origin from environment variables (`EXPO_PUBLIC_WEB_TERMINAL_STATUS_ORIGIN`, `EXPO_PUBLIC_WEB_TERMINAL_URL`, `EXPO_PUBLIC_TERMS_URL`) with fallback to `DEFAULT_WEB_TERMINAL_STATUS_ORIGIN`.

  - **L521–595:** `resolveActiveTcpStatusRequest` function: Resolves the TCP status URL and headers based on configuration priority. Uses explicit `baseUrl` → `session.apiBase` → `publicContext.apiBase` (L530). Constructs headers with `Accept: application/json`, `Cache-Control: no-store`, optional `X-Broker-ID` (L538), and optional `X-RTX5-Session` (L541). Three resolution paths: (1) explicit `baseUrl` override — checks bridge origin first, then remote origin (L545–562); (2) effective base resolving to loopback bridge — returns local bridge URL + remote web terminal as fallback (L570–577); (3) remote origin only (L580–586); (4) no base at all — falls back to configured web terminal origin + local bridge as secondary fallback (L589–594).

  - **L597–615:** `normalizeTcpWireStatusPayload` function: Normalizes raw payload to a `TcpWireStatus` object, extracting `connected`, `rtt_ms`/`rttMs`, `avg_rtt_ms`/`avgRttMs`, `target_tcp`, `broker_id`, `broker_name`, `mode` with type-safe parsing.

  - **L617–626:** `setConnectionNetworkOnline` exported function: Sets network connectivity state, syncs polling lifecycle, and updates gateway snapshot. Calls `ensureRuntimeSubscriptions()` first (L622) — this function is referenced but defined after line 650.

  - **L628–650:** `probeGatewayLatencyOnce` exported function: Guards execution with foreground check, timed-fetch suspension check, OTA-reload quiesced check, and online check (L629–636). Ensures subscriptions, syncs session identity, deduplicates via `inFlightProbePromise` (L640–642). Captures generation counter (L644), resolves status URL/headers, and creates an `AbortController` (L650) — implementation continues beyond this slice.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **`GET /api/tcp-client/status`** — Primary endpoint for TCP wire RTT. Requested from: local bridge origin (`http://127.0.0.1:18404`), remote origins from `apiBase`, or web terminal origin (`https://webterminal.orrnn.com`). Headers: `Accept: application/json`, `Cache-Control: no-store`, optional `X-Broker-ID`, optional `X-RTX5-Session`. Response contract: `{ connected: boolean, rtt_ms: number, avg_rtt_ms: number, target_tcp: string, broker_id: string, broker_name: string, mode: string }` — all fields optional, both snake_case and camelCase accepted. Timeout: `TCP_STATUS_FETCH_TIMEOUT_MS`. Poll interval: `TCP_STATUS_POLL_INTERVAL_MS` (3s).
  - **Fallback URL** — When primary bridge URL is unavailable, falls back to configured web terminal origin's `/api/tcp-client/status`.
  - **WebSocket `/ws/v2` or `/ws/feed`** — Referenced in header comments as Hop B for WS ping/pong RTT (not implemented in this slice).
  - **Environment Variables:** `EXPO_PUBLIC_WEB_TERMINAL_STATUS_ORIGIN`, `EXPO_PUBLIC_WEB_TERMINAL_URL`, `EXPO_PUBLIC_TERMS_URL`.
  - **Bridge Ports:** `18404`, `18414`.
  - **Loopback Hosts:** `127.0.0.1`, `localhost`, `10.0.2.2` (Android emulator).

- **Strengths:**
  1. **L324–329:** `Object.freeze` on initial snapshot prevents accidental mutation of the default state.
  2. **L344–356:** Deep equality check in `commitSnapshot` prevents unnecessary re-render cascades — a critical performance optimization for mobile.
  3. **L331–342:** Android keyboard glide settlement deferral (L332) avoids expensive re-renders during keyboard animations, which is a real-world mobile UX concern.
  4. **L336–340:** Try-catch isolation in listener notification ensures one faulty subscriber cannot break the entire notification chain.
  5. **L429–432:** Generation counter + abort controller pattern in `syncSessionIdentity` correctly invalidates in-flight probes when session identity changes, preventing stale data from polluting new sessions.
  6. **L497–498:** `unref()` on timeout prevents the timer from blocking process exit in Node.js environments.
  7. **L530–531:** Clear priority cascade for API base resolution: explicit override → session → public context, making the resolution predictable and testable.
  8. **L545–594:** Three-path URL resolution (explicit bridge → effective bridge → remote → fallback) handles the complex mobile bridge/remote deployment topology correctly.
  9. **L297–301:** The 250ms tolerance window for choosing between sample and journal latency accounts for clock skew between telemetry sources.

- **Issues, Bugs & Risks:**
  1. **L319–322:** Module-level mutable state (`activeSessionScope`, `activeAccountLogin`, etc.) is shared across all consumers. If `probeGatewayLatencyOnce` is called concurrently from multiple components with different options, the shared `inFlightProbePromise` (L314, L640–642) will return the first caller's promise, potentially serving stale data to subsequent callers with different `GatewayProbeOptions`. This is a **race condition** — the deduplication assumes all callers want the same probe, but the `options` parameter allows customization.
  2. **L467:** `ensureRuntimeSubscriptions()` is called but not defined in this slice (presumably after L650). If this function throws or has side effects that conflict with the singleton pattern, it could cause initialization ordering bugs.
  3. **L470:** The login validation logic `!resolvedLogin || !activeAccountLogin || resolvedLogin !== activeAccountLogin.trim()` is redundant: L469 already trims `resolvedLogin`, and L470 trims `activeAccountLogin` again. If `activeAccountLogin` is `undefined`, the `!activeAccountLogin` check catches it, but if it's an empty string `''`, the `.trim()` comparison would pass `resolvedLogin !== ''` which is truthy — this edge case depends on whether empty-string logins are valid.
  4. **L498:** `(timeoutId as { unref?: () => void }).unref?.()` — this is a Node.js-only API. In React Native/Hermes, `setTimeout` returns a number, not a Timeout object with `unref`. The cast is harmless (the `?.` will be `undefined`), but it's misleading and suggests the code was partially adapted from a Node.js context.
  5. **L640–642:** The deduplication via `inFlightProbePromise` returns the same promise regardless of whether the options differ. Two concurrent calls with different `baseUrl` values would silently share the first call's result, which could be incorrect.
  6. **L332:** `deferUntilAndroidKeyboardGlideSettled` is called on every notification. If the keyboard is not visible, this should be a no-op, but the function name suggests it may introduce latency even in non-keyboard scenarios, depending on its implementation.
  7. **L628–650:** `probeGatewayLatencyOnce` creates an `AbortController` at L650 but the slice ends before showing how it's stored in `probeAbortController` and how stale generation detection works. This is incomplete but the pattern is correct in principle.
  8. **L513–519:** `resolveConfiguredWebTerminalStatusOrigin` reads three environment variables in priority order, but `EXPO_PUBLIC_TERMS_URL` is semantically unrelated to terminal status — this could lead to incorrect fallback if `TERMS_URL` points to a non-terminal domain.

- **Recommended Changes & Improvements:**
  1. **L640–642:** Consider keying the deduplication by a hash of the options (e.g., `baseUrl + brokerId`) rather than using a single global `inFlightProbePromise`, to avoid cross-contamination when different callers request probes with different configurations.
  2. **L517:** Remove or document `EXPO_PUBLIC_TERMS_URL` as a fallback for terminal status origin — the semantic mismatch could cause subtle configuration bugs.
  3. **L498:** Add a platform guard comment explaining that `unref` is Node.js-only and the optional chaining is intentional for React Native compatibility, or conditionally apply it only in non-RN environments.
  4. **L470:** Simplify the login validation: since `resolvedLogin` is already trimmed at L469, the comparison should be `resolvedLogin !== activeAccountLogin` without the redundant `.trim()` on `activeAccountLogin` (which should already be trimmed when set at L426).
  5. **General:** Consider extracting the formatting functions (`formatCompactLatencyNumber`, `formatGatewayPingBadge`, `formatLatencyWithUnit`) into a separate `latencyFormat.ts` module to reduce the coupling between formatting concerns and runtime state management.
  6. **L321:** Initialize `sessionActivatedAtMs` to `Date.now()` at module load time — this means the value is set when the module is first imported, which may not correspond to the actual session activation time. Consider initializing to `0` and setting it only in `syncSessionIdentity`.


---
<!-- chunk:m07-c014 in=8197 out=7097 verified=true -->

# Audit Report: m07-c014 — State Providers, Persistence Stores & TanStack Query (Phase 1)

---

## `src/state/connectionLatency.ts` (Lines 651–901 of 901)

- **Purpose:** This file implements a connection-latency monitoring subsystem that probes a gateway's TCP wire status via HTTP polling, stores telemetry, and exposes a React-compatible `useSyncExternalStore` hook. It manages polling lifecycle tied to app foreground/background state, broker session identity changes, and feed health, providing `gatewayLatencyMs`, `gatewayConnected`, `tradeLatencyMs`, and `sessionScope` to the UI.

- **Why We Use It:** The trading terminal needs to surface real-time connection quality to traders so they can make informed decisions. This module abstracts raw HTTP probe polling into a clean subscription model consumable by React components, with proper lifecycle management for mobile (foreground/background transitions, OTA quiesce, abort on generation mismatch).

- **Line-by-Line & Comment Walkthrough:**

  - **L651:** Assigns the locally created `controller` to the module-level `probeAbortController` variable so future `stopPolling()` or `abortInFlightGatewayLatencyProbe()` calls can abort this probe cycle.
  
  - **L653–669:** Defines `tryFetchStatus`, an inner async helper that fetches the status endpoint URL with timeout and abort signal. L655 calls `fetchWithTimeout` with the URL, headers, and controller signal. L656–658 guards against generation mismatch (stale probe), abort signal, or non-ok HTTP status—returning `null` to skip stale data. L660 parses JSON with `.catch(() => null)` to handle malformed payloads gracefully. L661–663 re-checks generation/abort after the async JSON parse (which could yield to the event loop). L665 normalizes the raw payload into `TcpWireStatus` via `normalizeTcpWireStatusPayload`. L666–668 catches any thrown error (network failure, timeout) and returns `null`.

  - **L671:** Extracts `expectedBrokerId` from the `X-Broker-ID` header for broker-identity cross-validation.
  
  - **L672–694:** Defines `hasPositiveWireRtt` predicate that checks whether a status object represents a usable positive-RTT connection. L673–680 returns `false` if status is null, not connected, or lacks a positive RTT (checks both `avg_rtt_ms` and `rtt_ms` fields for flexibility). L682–691 implements broker-identity validation: if the remote status reports a different `broker_id` than the expected session's, it rejects the status to prevent cross-broker telemetry bleed-through. This is critical in multi-broker architectures. L693 returns `true` if all checks pass.

  - **L696–735:** Defines `runProbe`, the main probe execution function. L698 attempts the primary status fetch. L699–701 early-returns on generation mismatch or abort (stale probe). L703–711 implements fallback: if the primary status lacks positive RTT and a different fallback URL exists, it tries `tryFetchStatus` on the fallback URL, again checking generation/abort. L713–715 stores the result in the telemetry store with a timestamp. L716–718 is an empty catch block with a comment explaining that abort/transient errors are intentionally swallowed—the freshness guard (15s) handles stale data naturally. L720–722 cleans up `probeAbortController` if it still matches (CAS pattern to avoid clobbering a newer controller). L724–726 cleans up `inFlightProbePromise` if it matches. L728 calls `syncGatewaySnapshotFromTelemetry()` to update the exported snapshot.

  - **L732–735:** Creates and stores the probe promise. L732 invokes `runProbe()`. L733 assigns to `inFlightProbePromise` for deduplication/tracking. L734 returns the promise.

  - **L737–747:** `stopPolling` function that stops all polling. L738–741 clears the interval timer if present. L743 increments `probeGeneration` to invalidate any in-flight probes. L744–745 aborts and nulls the controller. L746 nulls the in-flight promise. This is the teardown path for the entire polling subsystem.

  - **L749–755:** `abortInFlightGatewayLatencyProbe` exported function. L753 is the JSDoc explaining it stops `/api/tcp-client/status` polling and aborts in-flight probes on OS background suspension or OTA reload. L755 calls `stopPolling()` to execute the teardown.

  - **L758–776:** `syncPollingLifecycle` manages whether polling should be active. L759–764 checks multiple conditions: zero listeners, app not in foreground, timed-fetch background suspended, OTA reload quiesced, or device offline. If any is true, it stops polling. L769–775 starts polling if not already running: L770 fires an immediate probe, L771–773 sets up an interval at `GATEWAY_PING_POLL_INTERVAL_MS`. L774 calls `.unref?.()` on the timer (Node.js pattern to prevent timer from keeping the process alive).

  - **L778–830:** `ensureRuntimeSubscriptions` lazily initializes all subscriptions. L779–781 guards against double-binding. L783 sets the bound flag. L784–787 performs initial sync of session identity, feed health, trade latency, and gateway snapshot. L789–829 defines `runtimeUnsubscribers` array:
    - L790–792: Subscribes to `useConnectionTelemetryStore` to sync gateway snapshot on telemetry changes.
    - L793–795: Subscribes to feed health changes.
    - L796–798: Subscribes to order latency samples.
    - L799–814: Subscribes to active broker session changes—resets broker telemetry on change, refreshes trade latency, syncs snapshot, and conditionally probes if in foreground and online.
    - L815–825: Subscribes to public broker context changes—increments probe generation, syncs snapshot, and conditionally probes.
    - L826–828: Registers with interaction lifecycle for foreground/background transitions.

  - **L832–836:** `getConnectionLatencySnapshot` exported getter. L833 ensures subscriptions are bound. L834 syncs the snapshot from telemetry store. L835 returns the frozen `currentSnapshot`.

  - **L838–847:** `subscribeConnectionLatency` exported subscription factory. L839 ensures subscriptions. L840 adds the listener. L841 calls `syncPollingLifecycle()` to start polling if conditions are met. L843–846 returns cleanup function that removes listener and re-syncs lifecycle.

  - **L849–873:** `useConnectionLatency` React hook. L855 accepts `active` parameter (default `true`). L856–865 defines `subscribe` callback via `useCallback`—returns a no-op if `!active` to prevent background re-renders. L867–870 defines `getSnapshot` via `useCallback` returning `getConnectionLatencySnapshot()`. L872 uses `useSyncExternalStore` with `subscribe`, `getSnapshot`, and same `getSnapshot` as server snapshot (for SSR safety).

  - **L875–900:** `__resetConnectionLatencyForTests` test utility. L876–877 stops polling. L878 clears listeners. L879–886 iterates and calls all `runtimeUnsubscribers` with try/catch to ignore teardown errors. L886 resets the array. L887 sets `runtimeSubscriptionsBound = false`. L888 increments probe generation. L889–892 resets module state (`activeSessionScope`, `activeAccountLogin`, `sessionActivatedAtMs`, `latestJournalTradeEntry`). L893 calls the telemetry store reset. L894–899 resets `currentSnapshot` to a frozen default with undefined/empty values.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `/api/tcp-client/status` (referenced in L750 JSDoc comment)
  - **Fallback endpoint:** `fallbackStatusUrl` (configurable, used at L704)
  - **HTTP Method:** Implicitly GET (via `fetchWithTimeout`)
  - **Headers:** `X-Broker-ID` (L671)
  - **Response fields:** `connected`, `avg_rtt_ms`, `rtt_ms`, `broker_id` (L673–691)
  - **Timeout:** Uses `fetchWithTimeout` with abort signal

- **Strengths:**
  - **L656, L661, L699, L705:** Multiple generation-check guards prevent stale probes from corrupting state—a critical race condition defense in mobile environments where lifecycle transitions can interleave.
  - **L716–718:** Intentional error swallowing with clear comment—correctly delegates stale-data handling to the freshness guard rather than crashing.
  - **L682–691:** Broker-identity cross-validation prevents cross-broker telemetry contamination in multi-broker deployments.
  - **L855–873:** The `active` parameter on `useConnectionLatency` is a sophisticated optimization preventing unnecessary background re-renders while preserving last-known values for smooth tab switches.
  - **L720–726:** CAS-style cleanup (check-then-null) prevents clobbering state when a new probe replaces an old one.

- **Issues, Bugs & Risks:**
  - **L759–764 (line numbering appears corrupted):** The line numbers in the source jump from 757 to 761 to 762-764, suggesting possible file corruption or copy-paste errors in the source. This could indicate a real file with malformed content.
  - **L732–734:** `runProbe()` is called and assigned, but there's no deduplication guard visible in this slice—the `inFlightProbePromise` check likely happens upstream. If two `probeGatewayLatencyOnce()` calls race, the second could overwrite `inFlightProbePromise` without awaiting the first.
  - **L774:** The `.unref?.()` pattern is Node.js-specific and would be a no-op in React Native's Hermes runtime (which doesn't have `setTimeout.unref`). This is likely dead code but suggests Node.js testing assumptions baked into production code.
  - **L666:** The bare `catch` without binding discards the error entirely—no logging, no metric emission for debugging production connectivity issues.

- **Recommended Changes & Improvements:**
  - Add structured error logging in the `catch` blocks (L666, L716) with context about which probe failed and why, to aid production debugging.
  - Remove or conditionally compile the `.unref?.()` call at L774—it's misleading in a React Native context.
  - Consider adding a maximum retry/attempt counter with exponential backoff for the fallback URL path to prevent rapid re-probing on persistent failures.

---

## `src/state/deferredJsonStorage.ts` (Lines 1–165 of 165)

- **Purpose:** A Zustand `PersistStorage` adapter that wraps a raw `StateStorage` backend (like `AsyncStorage`) with deferred, coalescing writes. It ensures `JSON.stringify` never blocks the UI thread's critical tap/animation turns by scheduling flushes after visual frame commits. It also implements a revision-based hydration guard preventing slow disk reads from overwriting newer in-memory state.

- **Why We Use It:** In a trading app, rapid state mutations (price ticks, order updates) can trigger many persistence calls. Naive persistence would serialize all intermediate states, wasting CPU and battery. This adapter coalesces writes so only the latest snapshot per key is persisted, and defers serialization outside the tap turn—critical for 60fps animation smoothness on mobile.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–23:** File header comment block. Describes the four key behaviors: (1) `setItem` records in-memory immediately and schedules post-frame `flush()`, (2) `flush()` drains pending updates onto a serialized Promise queue with in-place replacement of queued writes, (3) `getItem` returns newest in-memory value immediately and guards async hydration with revision counters, (4) `removeItem` acts as an ordering barrier.

  - **L25–26:** Imports `PersistStorage`, `StateStorage`, `StorageValue` types from `zustand/middleware`—the Zustand persistence middleware contract.

  - **L28–29:** Imports `scheduleAfterVisualFrame` utility—defers work until after the current visual frame commits (likely using `requestAnimationFrame` or similar).

  - **L31–41:** Function signature `createDeferredJsonStorage<State>` with three parameters: `backing` (underlying storage engine), `onError` (error callback), `schedule` (frame scheduler, defaults to `scheduleAfterVisualFrame`).

  - **L43:** `pending` Map—stores snapshots modified in the current frame waiting for `flush()` to enqueue them. Key insight: multiple `setItem` calls within one frame only result in one serialization.

  - **L46:** `revisions` Map—monotonic per-key revision counter. Incremented on every `setItem` and `removeItem`. Used as a staleness guard for async hydration.

  - **L49:** `latest` Map—stores the newest in-memory `StorageValue<State>` (or `null` for removed) per key. This is the source of truth that prevents stale hydration from overwriting newer writes.

  - **L52:** `queuedWrites` Map—holds the next not-yet-started write per key on the async queue. This enables in-place replacement of intermediate states.

  - **L55:** `cancelScheduled`—cleanup function for the currently scheduled post-frame callback.

  - **L58:** `queue`—serialized Promise chain ordering all backing `setItem` and `removeItem` operations. Ensures strict ordering of persistence operations.

  - **L61–64:** `enqueue` helper. Appends an async action to the queue, chains `.catch(onError)` to forward rejections. Returns the queue promise.

  - **L67–98:** `flush` function. L69–70 cancels the pending frame callback. L73–74 snapshots and clears `pending`. L75 returns early if batch is empty. L76–95 iterates batch entries: L77–83 if a queued write already exists for the key, replaces its snapshot in-place (coalescing intermediate states). L86–94 otherwise creates a new mutable cell, stores it in `queuedWrites`, and enqueues an async task that deletes the cell and persists via `backing.setItem`.

  - **L101–134:** Zustand `PersistStorage` implementation:
    - **L103–133 `getItem`:** L105 returns the in-memory `latest` value immediately if it exists (hydration guard). L108–109 captures revision and defines `superseded()` check. L110 awaits the queue to ensure no concurrent writes. L111 returns latest if superseded. L113–120 reads raw from backing, handles read errors with `onError`, and returns `null` on failure (with revision guard). L122–133 parses JSON, handles corrupt JSON by reporting error and scheduling `removeItem` to scrub the unreadable key.

    - **L137–142 `setItem`:** L138 increments revision counter. L139 sets `latest` map. L140 sets `pending` map. L141 schedules a post-frame `flush()` if not already scheduled. This is the critical hot path that must not block the UI thread.

    - **L145–160 `removeItem`:** L146 increments revision. L147 sets `latest` to `null`. L148 deletes from `pending`. L152 deletes from `queuedWrites` (ordering barrier—subsequent set must queue after removal). L153–156 cancels scheduled frame if pending is now empty. L159 enqueues `backing.removeItem`.

  - **L163:** Returns `{ storage, flush }`—the `storage` object is the Zustand-compatible `PersistStorage`, and `flush` is exposed for explicit drain (e.g., on app backgrounding).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure in-memory/AsyncStorage adapter with no network calls.

- **Strengths:**
  - **L43, L52, L77–83:** The three-map design (`pending`, `queuedWrites`, `latest`) with in-place replacement is an excellent coalescing strategy—intermediate states within a frame are never serialized, and even queued-but-not-started writes can be replaced.
  - **L46, L108–109, L111:** The revision-based staleness guard is a robust pattern preventing slow async hydration from overwriting newer runtime state—a real bug in many persistence implementations.
  - **L58, L62:** The serialized Promise queue ensures strict ordering of persistence operations, preventing race conditions between `setItem` and `removeItem`.
  - **L126–130:** Corrupt JSON handling that scrubs unreadable keys is defensive and prevents persistent corruption from blocking future operations.

- **Issues, Bugs & Risks:**
  - **L109:** The `superseded()` function captures `revision` by value but reads `revisions.get(name)` by reference at call time. If the revision is incremented between the `await queue` on L110 and the `superseded()` call on L111, this works correctly. However, if `getItem` is called concurrently (which Zustand's persist middleware could do during hydration), multiple concurrent `getItem` calls for the same key could race on `queue`.
  - **L141:** The `!cancelScheduled` guard means only one `flush()` is scheduled at a time. If `flush()` is in progress (awaiting the queue) and a new `setItem` arrives, the new item stays in `pending` until the next frame. This is correct behavior but could delay persistence by one frame in rapid succession.
  - **L119:** On storage service unavailable error, the code returns `null` without distinguishing between "key doesn't exist" and "storage is broken." The caller can't retry intelligently.

- **Recommended Changes & Improvements:**
  - Add a `destroy()` or `dispose()` method to clean up the scheduled frame callback and prevent memory leaks if the storage adapter is discarded.
  - Consider adding a `flushSync()` method for synchronous drain during critical moments (e.g., before app backgrounding) rather than relying on the async `flush()`.
  - Add telemetry/metrics emission on error paths (L116, L127) to track persistence failure rates in production.

---

## `src/state/investorPasswordPrompt.ts` (Lines 1–46 of 46)

- **Purpose:** A lightweight pub/sub controller for the "Login with User Password" popup dialog. When a user signed in with an investor (read-only) password attempts a trade action, this module controls the visibility state of an alert instructing them to use a user password instead.

- **Why We Use It:** Regulatory compliance requires that read-only investor accounts cannot place trades. This module decouples the detection logic (trade handler checks `isActiveSessionInvestorReadOnly()`) from the UI presentation (popup component subscribes to visibility changes). Being pure TypeScript without React Native imports enables Node unit testing without native mocks.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–9:** File header comment. Describes the purpose in simple words and notes the pure TypeScript design for testability.

  - **L11:** Type alias `InvestorPasswordPromptListener`—a function taking a `visible: boolean` parameter.

  - **L13:** Module-level `promptVisible` boolean, initialized to `false` (popup hidden by default).

  - **L14:** `promptListeners` Set—stores all subscribed listener functions.

  - **L16–19:** `emitPromptVisibility` function. L17 updates the module-level `promptVisible` state. L18 iterates all listeners and calls each with `nextVisible`. No error handling—if a listener throws, other listeners won't be notified.

  - **L22–24:** `requestInvestorPasswordPrompt` exported function. Calls `emitPromptVisibility(true)` to show the popup. This is called from trade action handlers when an investor session is detected.

  - **L27–29:** `dismissInvestorPasswordPrompt` exported function. Calls `emitPromptVisibility(false)` to hide the popup. Called when the user dismisses the alert.

  - **L32–34:** `getInvestorPasswordPromptVisible` exported function. Returns current visibility state—useful for conditional rendering or testing assertions.

  - **L37–45:** `subscribeInvestorPasswordPrompt` exported function. L40 adds the listener to the Set. L42–44 returns an unsubscribe function that deletes the listener. Standard subscription pattern.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure client-side state management module.

- **Strengths:**
  - **L13–14:** Simple module-level state with Set-based listener management—no external dependencies, no complexity.
  - **L1–9:** Clear documentation of purpose and design rationale (pure TypeScript for testability).
  - **L37–45:** Returns cleanup function—enables proper unsubscription in React `useEffect` patterns.

- **Issues, Bugs & Risks:**
  - **L18:** `forEach` with no error handling—if any listener throws, subsequent listeners won't be called. In production, a broken React component's state update could prevent other listeners from seeing the visibility change. Should use try/catch per listener or an array with indexed iteration.
  - **No state deduplication:** If `requestInvestorPasswordPrompt()` is called multiple times while already visible, `emitPromptVisibility(true)` fires redundantly to all listeners. This could cause unnecessary re-renders in React components.
  - **No maximum listener count:** In theory, a memory leak from missed unsubscribes could grow `promptListeners` unboundedly. No guard exists.

- **Recommended Changes & Improvements:**
  - Add deduplication check: `if (promptVisible === nextVisible) return;` at the start of `emitPromptVisibility` to prevent redundant emissions.
  - Wrap each listener call in try/catch to ensure one broken listener doesn't prevent others from being notified.
  - Consider adding a `clear()` method for comprehensive cleanup in test teardown.

---

## `src/state/investorReadOnlySession.ts` (Lines 1–47 of 47)

- **Purpose:** Provides pure selector functions over the `ActiveBrokerSession` to determine if the current session is an investor (read-only) login. Also exports UI constants for the read-only account alert dialog displayed when investors attempt trading actions.

- **Why We Use It:** Separates the domain logic (is this session read-only?) from the UI presentation (alert dialog text). The selectors are pure functions that can be composed in conditional rendering logic across multiple screens (TradeScreen, OrderTicketScreen, ClosePositionScreen, BulkOperationScreen, ModifyPositionScreen, ChartTradeButtonsFeature).

- **Line-by-Line & Comment Walkthrough:**

  - **L1–17:** File header comment. Describes purpose (investor read-only selector) and lists all UI screens that consume the constants.

  - **L19–24:** JSDoc comment explaining this is a pure selector. L24 imports `isInvestorReadOnlySession` from `../api/investorSession`—the domain predicate function.

  - **L27–30:** Imports `getActiveBrokerSession` and `ActiveBrokerSession` type from `./activeBrokerSession`—the active session reader.

  - **L33:** Exports `INVESTOR_READ_ONLY_TITLE` constant = `'Read-Only Account'`. Used in native alert dialog title.

  - **L36–37:** Exports `INVESTOR_READ_ONLY_MESSAGE` constant with user-facing text explaining why trading is disabled for investor logins.

  - **L40–42:** `selectInvestorReadOnly` pure selector. Takes `session` (nullable), returns `true` if session has `investor === true`. Uses defensive null check: `session ? { investor: session.investor } : null`.

  - **L45–46:** `isActiveSessionInvestorReadOnly` convenience function. Combines `selectInvestorReadOnly` with `getActiveBrokerSession()`—no arguments needed, reads current session directly.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure domain logic module.

- **Strengths:**
  - **L40–42:** The selector is pure and takes an explicit session parameter—enables testing without global state mutation.
  - **L45–46:** Convenience wrapper for the common case (checking current session) reduces boilerplate in consumers.
  - **L33, L36–37:** Exported constants enable consistent messaging across all screens without duplication.

- **Issues, Bugs & Risks:**
  - **L42:** The defensive `{ investor: session.investor }` object creation allocates a new object on every call. If this selector is called in a hot path (e.g., every render), this could cause unnecessary GC pressure. Consider checking if `isInvestorReadOnlySession` can accept the session directly.
  - **No TypeScript strict null safety on `session.investor`:** If `session` is non-null but `session.investor` is `undefined`, the behavior depends on `isInvestorReadOnlySession`'s implementation (not shown). The type says `investor?: boolean` could be undefined.

- **Recommended Changes & Improvements:**
  - Document the expected values of `session.investor` (is `undefined` treated as `false`? Is `null` valid?).
  - Consider memoizing `isActiveSessionInvestorReadOnly()` if it's called frequently in render paths.

---

## `src/state/journalSessionScope.ts` (Lines 1–58 of 58)

- **Purpose:** Builds a normalized, token-free session scope key for the Journal subsystem. The scope key determines which journal entries, cache data, and latency rows belong together. It changes only on committed login/logout, account switch, or broker/server switch—not on token rotation alone.

- **Why We Use It:** Journal data must be scoped to the correct user session to prevent data bleed between accounts. By excluding tokens from the scope key, in-place credential refreshes preserve the scope, avoiding unnecessary cache invalidations. The pipe-delimited format enables easy debugging and logging.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–17:** File header comment. Describes purpose (normalized scope key for Journal), the two main functions (`journalServerUrlFromApiBase` and `buildJournalSessionScopeKey`), and the scope composition (auth status | account login | broker ID | server origin).

  - **L19–24:** JSDoc comment explaining scope semantics: changes only on committed login/logout/account switch/broker switch, never contains tokens, token rotation preserves scope.

  - **L27–36:** Type `JournalScopeSession` with three optional fields: `accountLogin` (string|number|null), `brokerId` (string|null), `apiBase` (string|null). This is the minimal descriptor needed to compute a scope key.

  - **L39–40:** `normalizePart` helper function. Coerces `value` to string (using `String(value ?? '')`), trims whitespace, removes trailing slashes (`replace(/\/+$/, '')`), and lowercases. This normalization ensures consistent key generation regardless of input formatting.

  - **L43–45:** `journalServerUrlFromApiBase` exported function. L44 normalizes the input, then strips the `/api/v2` suffix to get the canonical backend origin. This handles broker REST base URLs like `https://host/api/v2`.

  - **L48–57:** `buildJournalSessionScopeKey` exported function. L49 determines `authenticated` status from session existence. L51–56 builds the pipe-delimited key:
    - Part 1: `'authenticated'` or `'anonymous'` based on session existence.
    - Part 2: `accountLogin` converted to string, trimmed, or empty string if null/undefined.
    - Part 3: `brokerId` normalized via `normalizePart`.
    - Part 4: Server origin from `journalServerUrlFromApiBase`.
    - L56 joins all parts with `'|'`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **API Base URL pattern:** `https://host/api/v2` (L34 comment, L44 strips suffix)
  - **Scope key format:** `<auth>|<accountLogin>|<brokerId>|<serverOrigin>` (L47 comment)

- **Strengths:**
  - **L39–40:** The `normalizePart` function provides robust input normalization—handles undefined, null, numeric accountLogin, trailing slashes, and case variations.
  - **L44:** Stripping `/api/v2` from the URL means the scope is stable across API version changes (v2 → v3) if the host remains the same.
  - **L49–56:** The deterministic key composition enables easy debugging (keys are human-readable) and stable cache lookups.
  - **L19–24:** Clear documentation of scope semantics prevents misuse.

- **Issues, Bugs & Risks:**
  - **L53:** The ternary for `accountLogin` is verbose: `session?.accountLogin === undefined || session?.accountLogin === null ? '' : String(session.accountLogin).trim()`. Could be simplified to `String(session?.accountLogin ?? '').trim()` but the explicit check is more readable.
  - **No validation of parts:** If `accountLogin`, `brokerId`, or `apiBase` contain the pipe character `|`, the key format breaks. No escaping or validation exists.
  - **Trailing slash removal on `accountLogin`:** L40's `normalizePart` is used for `brokerId` and `apiBase` but not for `accountLogin` (L53 uses inline `.trim()`). If `accountLogin` ever has trailing slashes, they won't be normalized.

- **Recommended Changes & Improvements:**
  - Add validation/escaping for pipe characters in input values to prevent key corruption.
  - Use `normalizePart` consistently for all parts including `accountLogin` for uniform normalization.
  - Consider adding a unit test that verifies key stability across token rotations (same inputs → same key).


---
<!-- chunk:m07-c015 in=2602 out=2337 verified=true -->

## `src/state/journalState.ts` (Lines 1–121 of 121)

- **Purpose:** This file defines a persisted Zustand store called `useJournalState` that manages manually logged trading journal entries (`manualEntries`). It provides CRUD-like operations (add, remove, prune) for user-created journal notes and persists them to disk via React Native's `AsyncStorage` under the key `'tradeJournalEntries'`. The store is designed to tolerate corrupt persisted data gracefully rather than crashing during app hydration. It serves the Journal feature (`JournalScreen`) where users can manually log trade notes alongside auto-derived closed-trade records.

- **Why We Use It:** Manual journal entries are user-created content that must survive app restarts, unlike derived closed-trade records which are rebuilt from live backend data on every visit. Using Zustand with the `persist` middleware provides a declarative, reactive state management pattern that integrates cleanly with React components. The custom `AsyncStorage` wrapper with corrupt-data tolerance is a critical defensive pattern — mobile devices can experience storage corruption, app crashes mid-write, or OS-level storage eviction that produces malformed JSON blobs. Without this guard, a single corrupt entry could prevent the entire journal feature from loading.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–21:** File header documentation block. Describes the four main capabilities of the store: `addEntry`, `removeEntry`, `pruneExpiredEntries`, and the corrupt-data-tolerant `AsyncStorage` wrapper. Also documents the UI context: this powers the Journal feature in `src/features/settings/JournalScreen` where user-logged entries are managed alongside derived closed-trade records.

  - **L23–29:** JSDoc comment explaining the store's role in the architecture. Clarifies that only manual entries need persisting because derived entries are rebuilt from live backend data on every visit — an important architectural distinction that prevents confusion about why some journal data is persisted and some isn't.

  - **L31–32:** Import of `AsyncStorage` from `@react-native-async-storage/async-storage`. This is the React Native key-value persistence backend. The comment correctly identifies it as the "disk backend" for manual journal entries.

  - **L34–35:** Import of `create` from `zustand`. This is the standard Zustand store factory function.

  - **L37–38:** Import of `createJSONStorage` and `persist` from `zustand/middleware`. These enable the persistence layer — `persist` wraps the store to auto-rehydrate from storage, and `createJSONStorage` creates a storage adapter that serializes/deserializes JSON.

  - **L40–41:** Import of `filterJournalEntriesByRetention` from `../features/settings/JournalScreen/journalRetention`. This is a domain-specific retention policy function that filters entries older than a configurable retention window. The co-location of this logic in the feature folder (rather than the state folder) is good separation of concerns.

  - **L43–44:** Import of the `TradeJournalEntry` type from `../features/settings/JournalScreen/types`. This is the domain model type for a single journal entry.

  - **L46–59:** Type definition for `JournalState`. Defines the store's shape: `manualEntries` (array of `TradeJournalEntry`, newest first), `addEntry` (prepend a new entry), `removeEntry` (delete by ID), and `pruneExpiredEntries` (remove entries past retention cutoff, with optional `nowMs` parameter defaulting to `Date.now()`). The inline comments on L48, L51, L54, L57 clearly document the UI purpose of each field/method.

  - **L61–62:** Constant `MAX_MANUAL_JOURNAL_ENTRIES = 300`. This is a critical safeguard — it caps the persisted array size to prevent unbounded growth over months of trading. The comment explicitly states the rationale: "AsyncStorage never grows unbounded."

  - **L64–65:** Store creation begins. `export const useJournalState = create<JournalState>()` creates the Zustand store with proper TypeScript generic typing.

  - **L66–88:** The `persist` middleware wrapper containing the store implementation. L67: `(set) => ({` — standard Zustand setter pattern. L68–69: `manualEntries: []` — initializes with an empty array before AsyncStorage rehydration, which is correct because rehydration will overwrite this asynchronously. L71–75: `addEntry` prepends the new entry and caps at 300 via `.slice(0, MAX_MANUAL_JOURNAL_ENTRIES)`. L77–81: `removeEntry` filters out the entry matching the given `id`. L83–87: `pruneExpiredEntries` delegates to `filterJournalEntriesByRetention`, passing `nowMs` (defaulting to `Date.now()`) to handle retention-based pruning.

  - **L89–118:** Persist configuration options. L91: `name: 'tradeJournalEntries'` — the AsyncStorage key. L93–94: Comment explains the corrupt-data tolerance mirrors the `savedAccounts` pattern. L95–114: Custom `createJSONStorage` wrapper. L96–110: `getItem` method — attempts to read from AsyncStorage, validates JSON parsing before returning the value. On error, logs a message and removes the corrupt blob. L112: `setItem` delegates directly to `AsyncStorage.setItem`. L113: `removeItem` delegates directly to `AsyncStorage.removeItem`. L116–117: `partialize` ensures only `manualEntries` is persisted, excluding action functions (which Zustand would otherwise serialize incorrectly).

  - **L119–121:** Closing parentheses and end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local-only persistence store with no network calls.

- **Strengths:**
  - **L61–62:** The `MAX_MANUAL_JOURNAL_ENTRIES = 300` cap is an excellent safeguard against unbounded storage growth. This prevents memory issues and AsyncStorage quota problems over time.
  - **L93–110:** The corrupt-data tolerance pattern is production-critical. By validating JSON before returning it to Zustand, the store prevents crashes from malformed persisted data. The error logging and automatic removal of corrupt blobs enables self-healing without user intervention.
  - **L40–41, L83–87:** Separation of retention logic into `journalRetention.ts` is good architectural practice — the filtering policy is testable in isolation and can evolve independently of the store.
  - **L46–59:** Clear TypeScript typing with well-documented inline comments explaining the UI purpose of each field.
  - **L116–117:** The `partialize` function correctly excludes non-serializable action functions from persistence, preventing serialization errors.
  - **L71–75:** Prepending new entries (rather than appending) matches typical journal UI patterns where newest entries appear first.

- **Issues, Bugs & Risks:**
  - **L102:** The `JSON.parse(value)` call on L102 is a validation check, but the result is discarded. While this catches parse errors, it doesn't validate the *shape* of the parsed data. A malformed structure (e.g., `{ manualEntries: "not an array" }`) would pass this check but fail later when the store is used. However, this is a minor risk since Zustand's rehydration would still produce a usable (if semantically incorrect) state.
  - **L108:** The `void AsyncStorage.removeItem(name).catch(() => {})` pattern suppresses all errors from the removal operation. If removal fails (e.g., permission error), the corrupt blob remains, and subsequent hydration attempts will fail again. This is acceptable but should be documented.
  - **L74:** The `.slice(0, MAX_MANUAL_JOURNAL_ENTRIES)` cap is applied after prepending, which means if a user has exactly 300 entries and adds one more, the oldest entry is silently dropped. This is correct behavior but could surprise users if they expect a warning or confirmation.
  - **L84:** The `pruneExpiredEntries` method accepts an optional `nowMs` parameter, but there's no documentation of when this should be called (e.g., on app launch, periodically, or on-demand). The callers are not visible in this slice.
  - **L99:** The `value == null` check uses loose equality (`==`), which will also match `undefined`. This is technically correct for this use case but some style guides prefer strict equality (`===`) with an explicit `undefined` check.
  - **No error handling on `setItem`:** L112 delegates directly to `AsyncStorage.setItem` without error handling. If the write fails (e.g., quota exceeded), the error propagates to the caller, but there's no retry logic or user notification.

- **Recommended Changes & Improvements:**
  - **L102:** Add shape validation after `JSON.parse` to ensure the parsed data matches the expected `TradeJournalEntry[]` structure. For example: `const parsed = JSON.parse(value); if (!Array.isArray(parsed)) throw new Error('Invalid journal data shape');`.
  - **L108:** Add a warning log if `removeItem` fails, so developers know the corrupt blob persists: `.catch((err) => console.warn('[Journal] Failed to remove corrupt blob:', err))`.
  - **L74:** Consider adding a comment explaining the silent drop behavior: "Note: oldest entries are silently dropped when the cap is exceeded to prevent unbounded growth."
  - **L84:** Add JSDoc to `pruneExpiredEntries` explaining when callers should invoke it (e.g., "Call this on app launch or when entering the Journal screen to clean up aged entries").
  - **L112:** Consider wrapping `setItem` in a try-catch to handle write failures gracefully, especially on mobile devices where storage quota issues are common. At minimum, log the error: `try { await AsyncStorage.setItem(name, value); } catch (err) { console.error('[Journal] Failed to persist journal entry:', err); }`.
  - **General:** Add a comment explaining the relationship between `manualEntries` and derived entries, clarifying that this store only manages manual entries and derived entries come from backend data. This would help future developers understand the data flow.
  - **General:** Consider adding a test file (`journalState.test.ts`) to verify the add/remove/prune operations and the corrupt-data tolerance logic. The retention filtering logic in `journalRetention.ts` should also have unit tests.


---
<!-- chunk:m07-c016 in=9713 out=2672 verified=true -->

## `src/state/liveAccountState.ts` (Lines 1–650 of 703)

- **Purpose:** This file implements the global Zustand store `useLiveAccountState` that holds real-time financial metrics for the active trading account. It manages balance, credit, equity, margin, free margin, margin level, floating PnL, and account profile metadata (currency, leverage). It enforces publication-token monotonicity to prevent stale data from overwriting fresh data, tracks per-field readiness/staleness flags, and implements optimistic close shields to prevent metrics from snapping backwards during position closures.

- **Why We Use It:** This store is the central source of truth for all financial metrics displayed across the Trade screen, History summary, Settings/Accounts cards, and Order Ticket margin checks. It prevents race conditions between WebSocket metrics updates and REST polling, handles edge cases like server-omitted metrics (marking them stale rather than zero), and supports burst coalescing to reduce React re-renders during rapid market-order bursts. Callers include `TradeScreen`, `OrderTicket`, account summary components, and WebSocket/REST data ingestion layers.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–29:** File header documentation explaining the store's role: enforcing publication-token monotonicity, tracking per-field readiness via `metricFlags`, handling staleness for omitted server-calculated metrics, and preserving reference identity to prevent unnecessary re-renders. Documents UI consumers: TradeScreen balance/equity/margin rows, floating PnL, and stale/unavailable indicators.

  - **L33:** Imports `create` from Zustand to create the store factory.

  - **L36–39:** Imports `installBurstCoalescedSubscribe` and `BurstCoalescedSubscribeController` from `./storeBurstCoalescer` to coalesce React subscriber notifications during rapid market-order bursts, preventing excessive re-renders.

  - **L42–46:** Imports `accountMetricsUnavailable`, `comparePublicationTokens`, and `isValidPublicationToken` from `../utils/accountMetrics` for publication-token ordering and metrics-unavailable detection.

  - **L48–120:** Defines `LiveAccountData` type with all financial metrics: `login`, `balance`, `credit`, `equity`, `margin`, `margin_free`, `margin_level`, `floating`, and profile metadata (`currency`, `currency_digits`, `leverage`, `publication_token`, `metricsStatus`, `valid`, `stale`, `status`, `calculated_at`, `as_of`, `source_as_of`, `broker_id`). Each field has inline comments explaining its UI rendering location.

  - **L122–132:** Defines `LiveAccountMetricKey` union type for the 6 core financial metrics and `LiveAccountMetricFlags` type as a `Record` mapping each metric key to a boolean flag.

  - **L134–149:** Defines `SERVER_CALCULATED_LIVE_METRICS` constant array listing 5 server-calculated metrics (`equity`, `margin`, `margin_free`, `margin_level`, `floating`) that may be omitted when calculation fails, and `ServerCalculatedLiveMetric` type derived from the array.

  - **L151–219:** Defines `LiveAccountState` interface extending `LiveAccountData` with store-specific fields: `hasMetrics` (true once metrics arrive), `metricFlags` (per-field readiness), `staleMetricFlags` (per-field staleness), and action methods: `updateMetrics`, `applyMetricsSnapshot`, `applyOptimisticCloseBalanceDelta`, `flushNow`, and `resetMetrics`.

  - **L221–228:** Defines `OPTIMISTIC_CLOSE_SHIELD_TTL_MS = 10_000` for shielding optimistic close metrics from stale payloads, and `TOKENIZED_STREAM_FALLBACK_STALE_MS = 15_000` for REST fallback timeout when WebSocket is silent. Initializes `lastTokenizedMetricUpdateAtMs = 0` to track last tokenized WS update time.

  - **L230–276:** Implements optimistic-close shield management: `pendingOptimisticCloses` Map stores ticket IDs to expiration timestamps. `hasActiveOptimisticCloseShield()` checks and lazily prunes expired shields. `registerOptimisticCloseShield()` registers ticket IDs with TTL. `clearOptimisticCloseShield()` removes specific ticket IDs. `clearAllOptimisticCloseShields()` clears all shields on login switch or reset.

  - **L278–309:** Implements burst-coalesced subscription tracking: `liveAccountSubscribers` Set tracks all subscribers, `lastNotifiedLiveAccountState` tracks last notified state, `liveAccountBurstCoalescer` holds the coalescing controller, `getLiveAccountStateRef` holds state getter. `installFlushableLiveAccountSubscribe()` wraps the Zustand API to track subscribers and enable immediate flush for critical actions.

  - **L311–321:** `flushLiveAccountStateNow()` immediately flushes pending burst-coalesced notifications by resetting the coalescer and manually invoking all listeners with the current state, ensuring critical user actions paint on frame 0.

  - **L323–360:** Defines `roundAccountMetric2()` helper to round to 2 decimal places. Defines `initialState` with zeroed numeric defaults and undefined optional fields. Defines `financialMetricKeys` array with all 6 metric keys and `initialMetricFlags` with all-false flag map.

  - **L362–390:** `buildMetricFlags()` updates readiness flags, marking metrics as `true` when present in data. Handles negative margin sentinel values by marking `margin` as not ready (false). Uses copy-on-write pattern to preserve reference identity when flags are unchanged.

  - **L392–406:** `clearStaleFlags()` clears staleness flags for metrics present in data, using copy-on-write to preserve reference identity.

  - **L408–411:** `hasAnyMetric()` returns true if at least one financial metric flag is true, used to determine `hasMetrics`.

  - **L413–424:** `mergeMetrics()` pure reducer merges data into state. Clears optimistic-close shields on login change or forced authoritative update.

  - **L426–446:** Rejects stale pre-close WS metrics and non-authoritative REST snapshots while an optimistic-close shield is active. Allows profile metadata (`currency`, `currency_digits`, `leverage`) updates but rejects financial metric changes to prevent balance/margin snapping backwards.

  - **L448–477:** Handles explicit validity fields (`valid`, `stale`, `status`, `publication_token`, `calculated_at`, `as_of`, `source_as_of`). When `accountMetricsUnavailable(data)` returns true, marks all financial fields stale and sets `metricsStatus = 'unavailable'`.

  - **L479–548:** Publication-token monotonicity guard: resets token timestamp on login change, compares incoming vs. current tokens, rejects older tokens, backfills missing profile metadata for identical tokens, allows REST fallback when tokenized stream is stale beyond 15 seconds.

  - **L550–584:** Clamps negative margin sentinels to 0, sets `metricsStatus = 'ok'` when validity fields present, computes readiness/staleness flags, marks omitted server-calculated metrics as stale on full snapshots, uses fast-path no-op to return exact state reference when nothing changed.

  - **L586–604:** Creates Zustand store `useLiveAccountState` with initial state and defines `updateMetrics` action for partial updates and `applyMetricsSnapshot` action for full snapshots with staleness marking.

  - **L606–650:** Implements `applyOptimisticCloseBalanceDelta` action: registers optimistic-close shields, validates delta is finite, determines base balance from state or fallback, prevents fabrication when balance hasn't hydrated, calculates next balance/credit/margin/floating based on options (`remainingOpenPositions`, `freedMargin`, `remainingFloating`), uses `roundAccountMetric2` for precision.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **REST Endpoints:** `GET /account/{login}` (L183, L225) — full account snapshot endpoint.
  - **WS Frames:** `metrics_update` frame (L183) — real-time financial metric updates.
  - **Response Fields:** `login`, `balance`, `credit`, `equity`, `margin`, `margin_free`, `margin_level`, `floating`, `currency`, `currency_digits`, `leverage`, `publication_token`, `valid`, `stale`, `status`, `calculated_at`, `as_of`, `source_as_of`, `broker_id`.
  - **Status Codes:** Not explicitly defined in this slice.
  - **Timeouts/Retries:** `OPTIMISTIC_CLOSE_SHIELD_TTL_MS = 10_000` (L222), `TOKENIZED_STREAM_FALLBACK_STALE_MS = 15_000` (L227).

- **Strengths:**
  - **L10–12:** Publication-token monotonicity enforcement prevents older payloads from overwriting newer financial metrics, critical for WebSocket/REST race conditions.
  - **L16–19:** Per-field staleness tracking preserves last known values and marks omitted server-calculated metrics as stale instead of replacing with 0, improving UX during server calculation failures.
  - **L20–21:** Reference identity preservation via copy-on-write pattern in `buildMetricFlags` and `clearStaleFlags` prevents unnecessary React re-renders.
  - **L426–446:** Optimistic-close shield prevents balance/margin snapping backwards during position closures, critical for accurate margin checks in Order Ticket.
  - **L490–548:** Publication-token ordering with REST fallback timeout (15s) gracefully handles WebSocket disconnection without permanently locking out REST fallback.
  - **L577–582:** Fast-path no-op returns exact state reference when nothing changed, preventing subscriber re-renders.

- **Issues, Bugs & Risks:**
  - **L611–619:** Complex conditional logic for `hasStateBalance` and `hasFallbackBalance` may be difficult to reason about and maintain. Edge case: if `state.balance` is 0 but `state.metricFlags.balance` is false, the logic may incorrectly prefer fallback balance.
  - **L627:** `Number.isFinite(state.credit) && state.credit !== undefined` is redundant since `Number.isFinite` already returns false for undefined.
  - **L234–246:** `hasActiveOptimisticCloseShield` iterates all entries on every call, which may be expensive if many optimistic closes are pending. Consider tracking active count separately.
  - **L421:** Login change detection assumes `data.login !== state.login` is sufficient, but if login is a large number, floating-point precision issues could cause false positives.
  - **L614–616:** Fallback balance logic `state.balance !== 0 || !hasFallbackBalance ? state.balance : options!.fallbackBalance!` is confusing and may have edge cases where 0 balance is legitimate.

- **Recommended Changes & Improvements:**
  - **L611–619:** Simplify fallback balance logic with clearer precedence rules and add unit tests for edge cases (0 balance, undefined balance, fallback balance).
  - **L627:** Remove redundant `state.credit !== undefined` check since `Number.isFinite` handles undefined.
  - **L234–246:** Consider optimizing `hasActiveOptimisticCloseShield` with an active count counter instead of iterating all entries.
  - **L421:** Add comment explaining why login comparison is safe for large numbers or use string comparison if needed.
  - **General:** Add JSDoc examples for `applyOptimisticCloseBalanceDelta` showing common usage patterns with different option combinations.
  - **General:** Add unit tests for publication-token ordering edge cases (identical tokens, older tokens, missing tokens during active WS stream).


---
<!-- chunk:m07-c017 in=7708 out=9749 verified=true -->

## `src/state/liveAccountState.ts` (Lines 651–703 of 703)

- **Purpose:** This is the final segment of the `liveAccountState` Zustand store. It contains the logic for computing derived account metrics (balance, equity, margin, free margin, floating P&L, margin level) from incoming account updates, and exposes `flushNow`, and `resetMetrics` methods on the store for flushing burst-coalesced notifications and resetting financial metrics to zero/false defaults respectively.

- **Why We Use It:** This store maintains the live financial metrics (balance, equity, margin) for the trading account displayed throughout the RTX5 mobile app (e.g., the account summary panel). The burst-coalescer pattern prevents subscriber notification storms during rapid metric updates. The `resetMetrics` function is critical for account-switch or logout flows, ensuring stale financial data is never displayed from a previous session.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–652:** `: currentFloating;` — This is the tail of a ternary expression (the `:` branch and `;` terminator). It resolves the `currentFloating` value, presumably used when no incoming floating P&L is provided in the update payload.
  - **L653:** `const nextEquity = roundAccountMetric2(nextBalance + credit + nextFloating);` — Computes the next equity value as `nextBalance + credit + nextFloating`, rounded to 2 decimal places via `roundAccountMetric2`. This follows standard trading account equity formulas.
  - **L654:** `const nextFreeMargin = roundAccountMetric2(nextEquity - nextMargin);` — Computes free margin as `equity - margin`, again rounded to 2 decimal places. This is a standard trading margin calculation.
  - **L655:** `const hasMarginLevel = state.margin_level > 0 || state.metricFlags.margin_level;` — Determines whether the margin level metric should be updated. It checks either the raw numeric value `state.margin_level` or the `metricFlags.margin_level` flag. The dual check suggests that metric flags are used to track which fields have been explicitly provided by the backend vs. derived locally.
  - **L656–659:** `const nextMarginLevel = nextMargin > 0 && hasMarginLevel ? roundAccountMetric2((nextEquity / nextMargin) * 100) : 0;` — Computes margin level as `(equity / margin) * 100` when margin is positive AND the backend has signalled margin level is relevant. Otherwise defaults to `0`. The `hasMarginLevel` guard prevents division-by-zero and respects backend-driven metric flags.
  - **L661–668:** `const metricPatch: Partial<LiveAccountData> = { balance: nextBalance, equity: nextEquity, margin: nextMargin, margin_free: nextFreeMargin, floating: nextFloating, ...(isFlat || hasMarginLevel ? { margin_level: nextMarginLevel } : {}), };` — Constructs a partial metric patch object. The spread on L667 conditionally includes `margin_level` only when `isFlat` is true (meaning a flat/no-position state) OR `hasMarginLevel` is true. This avoids setting `margin_level` when the backend hasn't provided it and positions aren't flat.
  - **L670:** `const nextMetricFlags = buildMetricFlags(metricPatch, state.metricFlags);` — Recomputes metric flags by merging the new patch with existing flags. `buildMetricFlags` likely tracks which metric fields have been explicitly set vs. defaulted.
  - **L671:** `const nextStaleFlags = clearStaleFlags(metricPatch, state.staleMetricFlags);` — Clears flags for metrics that were previously stale but are now updated in this patch. This prevents stale indicator UI from persisting after fresh data arrives.
  - **L673–679:** `return { ...state, ...metricPatch, hasMetrics: true, metricFlags: nextMetricFlags, staleMetricFlags: nextStaleFlags, };` — The final reducer return value. Spreads existing state, overlays the metric patch, sets `hasMetrics: true` (indicating metrics are available), and updates both `metricFlags` and `staleMetricFlags`. This is the return of a `set(...)` callback inside a Zustand store updater.
  - **L680–682:** `}); flushLiveAccountStateNow(); },` — Closes the `set(...)` updater callback and immediately calls `flushLiveAccountStateNow()` to flush any pending burst-coalesced notifications to subscribers. This ensures that after a metric update, subscribers are notified promptly without waiting for the next coalescing cycle.
  - **L684–687:** `// Immediately flushes any pending burst-coalesced notifications to subscribers. flushNow: () => { flushLiveAccountStateNow(); },` — Exposes a `flushNow` method on the store for manual flushing of coalesced notifications. The comment explains this is for forcing immediate subscriber notification delivery.
  - **L689–700:** `// Resets all financial numbers and flags back to initial zero/false defaults. resetMetrics: () => { lastTokenizedMetricUpdateAtMs = 0; clearAllOptimisticCloseShields(); liveAccountBurstCoalescer?.reset(); set({ ...initialState, hasMetrics: false, metricFlags: initialMetricFlags, staleMetricFlags: initialMetricFlags, }); },` — The `resetMetrics` method resets all financial state to initial defaults. It: (1) resets the `lastTokenizedMetricUpdateAtMs` timestamp, (2) clears optimistic close shields (which prevent flash-backs of closed positions), (3) resets the burst coalescer to stop pending notifications, and (4) sets state to `initialState` with `hasMetrics: false` and both metric flags and stale metric flags set to `initialMetricFlags`. This is used during logout or account switch to clear all financial data.
  - **L701–703:** `} ));` — Closes the store definition object and the `create(...)` call. The `));` represents the closing of the store factory function and the `create()` invocation.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a state management module that processes data from upstream sources.

- **Strengths:**
  - **L655–659:** The `hasMarginLevel` dual-check pattern (`state.margin_level > 0 || state.metricFlags.margin_level`) provides robust guard against computing margin level when the backend hasn't provided the necessary data, preventing incorrect margin level calculations.
  - **L667:** Conditional spread `...(isFlat || hasMarginLevel ? { margin_level: nextMarginLevel } : {})` elegantly avoids setting margin_level when not applicable, using spread syntax to conditionally add properties.
  - **L689–700:** `resetMetrics` is comprehensive—it resets not just the data but also the tokenization timestamp, optimistic shields, and burst coalescer, ensuring a clean slate for account switches.
  - **L681:** Immediately flushing after state update (`flushLiveAccountStateNow()`) ensures subscribers are notified without unnecessary delay.

- **Issues, Bugs & Risks:**
  - **L693:** `liveAccountBurstCoalescer?.reset()` uses optional chaining, suggesting the coalescer may not always be initialized. If the coalescer is undefined at reset time, any pending notifications could remain unflushed. This is a minor risk but worth documenting.
  - **L670–671:** The order of `buildMetricFlags` and `clearStaleFlags` matters—`clearStaleFlags` receives `metricPatch` which doesn't yet include `nextMetricFlags`. If `clearStaleFlags` depends on flag state that `buildMetricFlags` computes, this could cause ordering bugs. However, this is likely intentional based on the full file context.
  - **L661–668:** `Partial<LiveAccountData>` is used for `metricPatch`, which is then spread into the state. If `LiveAccountData` has required fields not covered by `metricPatch`, the spread on L675 relies on `...state` to provide them, which is correct but fragile if state shape changes.

- **Recommended Changes & Improvements:**
  - Consider adding a guard at L693 to log a warning if `liveAccountBurstCoalescer` is undefined during reset, to aid debugging of initialization order issues.
  - The `resetMetrics` method could benefit from a comment explaining when it's called (e.g., "called on logout, account switch, or credential rotation") for maintainability.

---

## `src/state/orderLatencyTelemetry.ts` (Lines 1–195 of 195)

- **Purpose:** This file implements a process-wide, in-memory ring buffer for order execution latency telemetry samples. It provides recording, snapshot reading, subscription, clearing, and test-reset functionality. The buffer stores up to 200 samples with monotonically increasing sequence numbers, wall-clock timestamps, and detailed order execution metadata (transport, symbol, side, volume, terminal status, error codes, latency measurements).

- **Why We Use It:** The Journal model and "Last trade latency" readout in the RTX5 mobile app rely on this telemetry buffer. It is intentionally NOT persisted—server journal rows are the durable record, and this in-memory buffer is lost on restart. This pattern exists because telemetry is transient diagnostic data, not authoritative trade records. The pub-sub pattern allows the Journal UI to react to new samples without polling.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header comment block. Describes the file's purpose: a ring buffer with `ORDER_LATENCY_BUFFER_LIMIT` = 200 for `OrderLatencySample` records. Documents the two main API functions: `recordOrderLatencySample(input)` which assigns sequence, recordedAtEpochMs, and traceId, and the read/subscribe APIs. Explains the `setTimeout(..., 0)` notification pattern to avoid slowing down order execution.
  - **L17–24:** Module-level JSDoc comment. Explains this is a port of the web terminal's `orderLatencyTelemetry.ts`. States the Journal builds "Terminal" trade rows and "Last trade latency" readout from this data. Explicitly notes it is "Deliberately NOT persisted" and server journal rows are the durable record.
  - **L26–27:** `export type OrderTerminalStatus = 'filled' | 'rejected' | 'expired' | 'failed';` — Defines the terminal outcome classification of an order placement attempt. Four possible outcomes: filled, rejected, expired, or failed.
  - **L29–36:** `export type OrderLatencyPhase = 'placement_terminal' | 'order_filled' | 'order_rejected' | 'rest_completed' | 'rest_failed' | (string & {});` — Defines lifecycle phase names. The `(string & {})` pattern allows arbitrary string extensions while maintaining IntelliSense for the known values. This is a TypeScript pattern for extensible string unions.
  - **L38–90:** `export type OrderLatencySample = { ... };` — Complete sample record type with the following fields:
    - **L40–41:** `sequence: number;` — Monotonically increasing, assigned by the buffer.
    - **L43–44:** `recordedAtEpochMs: number;` — Wall clock timestamp, becomes journal row datetime.
    - **L46–47:** `phase: OrderLatencyPhase;` — Lifecycle phase name.
    - **L49–50:** `transport: 'websocket' | 'rest';` — Transport over which the order completed.
    - **L52–53:** `traceId: string;` — Last 8 chars of clientOrderId, or "unknown".
    - **L55–56:** `clientOrderId?: string;` — The same id sent to the server.
    - **L58–59:** `sessionScope?: string;` — Journal session scope.
    - **L61–62:** `symbol?: string;` — Instrument symbol (e.g., 'EURUSD').
    - **L64–65:** `side?: 'buy' | 'sell';` — Order direction.
    - **L67–68:** `volume?: number;` — Order volume in lots.
    - **L70–71:** `terminalStatus?: OrderTerminalStatus;` — Final terminal status.
    - **L73–74:** `errorCode?: string;` — Backend error code for rejections/failures.
    - **L76–77:** `errorMessage?: string;` — Human-readable error message.
    - **L79–80:** `backendLatencyMs?: number;` — Backend-measured execution duration in ms.
    - **L82–83:** `totalMs?: number;` — Tap-to-result duration from monotonic clock.
    - **L85–86:** `terminalRttMs?: number;` — Realtime terminal WebSocket round-trip duration.
    - **L88–89:** `restRttMs?: number;` — HTTP REST round-trip duration.
    - **L90:** `};` — Closes the type definition.
  - **L92–107:** `export function resolveOrderSampleLatencyMs(...)` — Utility function that resolves the best available latency measurement. First checks `backendLatencyMs` (lines 96–101) for a valid, finite, non-negative number. Falls back to `totalMs` (lines 104–106) if `backendLatencyMs` is unavailable. Returns `undefined` if neither is available. The `Pick<OrderLatencySample, 'backendLatencyMs' | 'totalMs'>` parameter type is well-designed for reuse.
  - **L109–112:** `export type OrderLatencySampleInput = Omit<OrderLatencySample, 'sequence' | 'recordedAtEpochMs' | 'traceId'> & { recordedAtEpochMs?: number };` — Input type for `recordOrderLatencySample`. Omits `sequence`, `recordedAtEpochMs`, and `traceId` (which are auto-computed), but allows `recordedAtEpochMs` to be optionally provided by the caller. This is a clean separation of auto-computed vs. caller-provided fields.
  - **L114–115:** `export const ORDER_LATENCY_BUFFER_LIMIT = 200;` — Maximum number of samples retained. Exported constant allows consumers to reference the limit.
  - **L117–118:** `let samples: OrderLatencySample[] = [];` — In-memory ring buffer array, oldest first, newest last. Module-level mutable state.
  - **L120–121:** `let sequence = 0;` — Monotonically increasing counter for sample sequence numbers.
  - **L123–124:** `const listeners = new Set<(sample: OrderLatencySample) => void>();` — Set of listener callbacks for pub-sub notification. Using `Set` ensures no duplicate listeners.
  - **L126–130:** `export function traceIdFor(clientOrderId: string | undefined): string { const id = clientOrderId?.trim(); return id ? id.slice(-8) : 'unknown'; }` — Extracts last 8 characters of `clientOrderId` as compact trace ID. Handles undefined/blank IDs by returning `'unknown'`. Uses optional chaining and `trim()` for robustness.
  - **L132–168:** `export function recordOrderLatencySample(input: OrderLatencySampleInput): OrderLatencySample { ... }` — Main recording function:
    - **L137–138:** `sequence += 1;` — Increments the monotonic sequence counter.
    - **L140–146:** Builds the normalized sample record by spreading `input`, adding computed `sequence`, `recordedAtEpochMs` (defaults to `Date.now()` if not provided), and `traceId` (computed from `clientOrderId`).
    - **L148–152:** Appends sample to the buffer and trims oldest entries when exceeding `ORDER_LATENCY_BUFFER_LIMIT`. Uses `slice(samples.length - ORDER_LATENCY_BUFFER_LIMIT)` to keep only the newest 200.
    - **L154–165:** Asynchronously notifies subscribers on the next macrotask via `setTimeout(..., 0)`. Creates a snapshot of listeners with `[...listeners]` to avoid mutation during iteration. Each listener is called inside a try-catch (L158–162) so one failing subscriber doesn't break others. The comment on L161 explicitly states: "A diagnostics subscriber must never break other subscribers."
    - **L167:** `return sample;` — Returns the constructed sample for caller convenience.
  - **L170–173:** `export function getOrderLatencySamples(): OrderLatencySample[] { return samples.slice(); }` — Returns a snapshot copy (oldest first) using `.slice()` to prevent external mutation of the internal buffer.
  - **L175–182:** `export function subscribeOrderLatencySamples(listener: ...): () => void { ... }` — Adds listener to the `listeners` Set and returns an unsubscribe function that deletes the listener. Standard pub-sub pattern.
  - **L184–187:** `export function clearOrderLatencyTelemetry(): void { samples = []; }` — Clears all samples on account switch/logout. Preserves subscribers (the `listeners` set is untouched), which is intentional per the comment: "while preserving active subscribers."
  - **L189–195:** `export function resetOrderLatencyTelemetryForTests(): void { samples = []; sequence = 0; listeners.clear(); }` — Test-only reset function that clears samples, resets the sequence counter, AND clears all listeners. This is more thorough than `clearOrderLatencyTelemetry()` because tests need full isolation.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **L79–80:** References `0x39.execMicros / 1000` — This is a Binary TCP protocol field reference, specifically opcode `0x39` (likely an execution report or trade confirmation frame), where `execMicros` is divided by 1000 to convert microseconds to milliseconds for `backendLatencyMs`.
  - **L85–86:** References WebSocket transport (`'websocket'`) for terminal RTT measurements.
  - **L88–89:** References REST transport (`'rest'`) for HTTP round-trip measurements.
  - No explicit REST endpoint URLs or HTTP methods in this slice.

- **Strengths:**
  - **L148–152:** Ring buffer eviction using `.slice()` is efficient and preserves insertion order (oldest first, newest last).
  - **L154–165:** The `setTimeout(..., 0)` notification pattern with `[...listeners]` snapshot is a well-thought-out design: it avoids blocking the order execution path, prevents mutation-during-iteration bugs, and uses try-catch per listener for fault isolation.
  - **L170–173:** Returning `samples.slice()` instead of `samples` prevents callers from accidentally mutating the internal buffer.
  - **L189–194:** The test-only reset function is properly separated from the production `clearOrderLatencyTelemetry()`, acknowledging that tests need complete isolation including subscriber cleanup.
  - **L109–112:** The `OrderLatencySampleInput` type using `Omit` with an intersection to allow optional `recordedAtEpochMs` is clean TypeScript design.

- **Issues, Bugs & Risks:**
  - **L118:** `let samples` is module-level mutable state. If multiple parts of the app call `recordOrderLatencySample` concurrently (e.g., from different async callbacks), the `sequence += 1` on L138 is safe in JavaScript's single-threaded model, but the `samples.push` + conditional reassignment on L149–152 could theoretically race if the buffer limit is reached exactly during a concurrent read. In practice, JavaScript's event loop makes this safe, but it's worth noting.
  - **L156:** `setTimeout(() => { ... }, 0)` — If many samples are recorded in rapid succession (e.g., batch order placement), multiple `setTimeout` callbacks will be queued, potentially causing a burst of notifications. The macrotask deferral helps, but doesn't coalesce like the `liveAccountState` burst coalescer does.
  - **L184–187:** `clearOrderLatencyTelemetry()` does NOT clear listeners. The comment says this is intentional ("preserving active subscribers"), but if a subscriber holds a stale closure referencing old samples, it could cause confusion. This is a design choice rather than a bug.

- **Recommended Changes & Improvements:**
  - Consider adding burst coalescing similar to `liveAccountState` to batch rapid notifications if multiple samples are recorded in quick succession.
  - The `resolveOrderSampleLatencyMs` function at L93 could benefit from a unit test to verify the fallback chain (backendLatencyMs → totalMs → undefined) works correctly with edge cases like `backendLatencyMs = 0`.
  - Consider adding a `getSampleCount()` helper for monitoring buffer utilization, especially useful for diagnostics.

---

## `src/state/pendingOrderNotifications.ts` (Lines 1–63 of 63)

- **Purpose:** This file implements a session-guarded Zustand store (`usePendingOrderNotifications`) for short-lived pending-order lifecycle notifications (e.g., "Limit order filled", "Stop order expired"). It provides deduplication, session validation, namespace filtering, age-based filtering, auto-dismissal after 8 seconds, and a maximum of 3 concurrent notifications.

- **Why We Use It:** This store drives transient in-app notification banners/toasts shown when pending limit/stop orders are triggered, filled, cancelled, or expired. The deduplication and session-guarding prevent stale notifications from previous sessions or duplicate lifecycle events from flooding the UI. It's a lightweight notification system separate from the main live account state.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** File header comment block. Describes the store's purpose: session-guarded notifications for pending-order lifecycle events. Documents the `notifyPendingOrder` function's behavior: owner validation, deduplication by `${owner.cacheNamespace}|${id}`, max 3 notifications, 8-second auto-dismissal. Also documents `dismissPendingOrderNotification` for timer expiry and user dismissal. Explains the UI use case: transient notification banners/toasts for pending order events.
  - **L21–22:** `import { create } from 'zustand';` — Imports Zustand's `create` factory for store creation.
  - **L24–25:** `import { isActiveBrokerSessionOwnerStampCurrent, type ActiveBrokerSessionOwnerStamp } from './activeBrokerSession';` — Imports the session owner-stamp validator and type from the active broker session module. This is the session-guarding dependency.
  - **L27–28:** `type Notification = { id: string; message: string; namespace: string; createdAt: number };` — Defines the notification item type. Fields: `id` (composite dedup key), `message` (display text), `namespace` (session scope), `createdAt` (timestamp for age filtering).
  - **L30–31:** `export const usePendingOrderNotifications = create<{ notifications: Notification[] }>(() => ({ notifications: [] }));` — Creates the Zustand store with a single `notifications` array initialized to empty. The store shape is simple: just an array of notifications.
  - **L33–34:** `const seen = new Set<string>();` — Bounded LRU-like set of already-shown notification keys. The comment explains it prevents duplicate toasts using `${cacheNamespace}|<id>` keys.
  - **L36–57:** `export function notifyPendingOrder(owner: ActiveBrokerSessionOwnerStamp, id: string, message: string): void { ... }` — Main notification function:
    - **L38–39:** `if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;` — Drops notifications from stale sessions or prior credential generations. This is the session-guarding check.
    - **L40:** `const key = \`${owner.cacheNamespace}|${id}\`;` — Constructs the deduplication key as a composite of namespace and ID.
    - **L42–44:** `if (seen.has(key)) return; seen.add(key);` — Ignores duplicate events for the same order lifecycle transition. Uses the `seen` Set for O(1) deduplication.
    - **L46–47:** `if (seen.size > 1000) seen.delete(seen.values().next().value!);` — Evicts the oldest seen key when the dedup set exceeds 1,000 entries. Uses `Set` iteration order (insertion order in JavaScript) to evict the oldest. The `!` non-null assertion is safe because `seen.size > 1000` guarantees the Set is non-empty.
    - **L49–53:** `usePendingOrderNotifications.setState(state => ({ notifications: [...state.notifications.filter(row => row.namespace === owner.cacheNamespace && Date.now() - row.createdAt < 8000), { id: key, message, namespace: owner.cacheNamespace, createdAt: Date.now() }].slice(-3), }));` — Updates the store by: (1) filtering existing notifications to keep only same-namespace ones younger than 8 seconds, (2) appending the new notification, and (3) slicing to keep only the 3 newest. The `Date.now() - row.createdAt < 8000` filter implements age-based cleanup without explicit timers for removal.
    - **L55–56:** `setTimeout(() => dismissPendingOrderNotification(key), 8000);` — Schedules auto-dismissal after 8,000 ms. This ensures notifications don't persist indefinitely even if the age-based filter misses them.
  - **L59–62:** `export function dismissPendingOrderNotification(id: string): void { usePendingOrderNotifications.setState(state => ({ notifications: state.notifications.filter(row => row.id !== id) })); }` — Removes a notification by filtering out the one with matching `id`. Simple and clean.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a UI notification store that processes events from upstream order lifecycle handlers.

- **Strengths:**
  - **L38–39:** Session-guarding via `isActiveBrokerSessionOwnerStampCurrent(owner)` prevents stale session notifications from polluting the UI during account switches.
  - **L42–44:** Deduplication using a `Set` with composite keys (`namespace|id`) is efficient and prevents duplicate toast displays.
  - **L46–47:** The bounded `seen` set (max 1000 entries) with LRU-like eviction prevents unbounded memory growth while maintaining deduplication effectiveness.
  - **L49–53:** The age-based filtering (`Date.now() - row.createdAt < 8000`) combined with the `setTimeout` auto-dismissal provides two layers of cleanup: proactive filtering on new notifications and explicit timer-based dismissal.

- **Issues, Bugs & Risks:**
  - **L47:** `seen.delete(seen.values().next().value!)` — While this works in JavaScript (Set iteration is insertion order), the non-null assertion `!` is technically safe but could confuse TypeScript strict mode checks. More importantly, this is a FIFO eviction, not true LRU (least recently used)—it evicts the oldest added key, not the least recently accessed. The comment says "LRU-like" which is slightly misleading.
  - **L56:** `setTimeout(() => dismissPendingOrderNotification(key), 8000)` — If `notifyPendingOrder` is called multiple times with the same `key` within 8 seconds (though L42–44 should prevent this), multiple dismissal timers could be scheduled. However, since `dismissPendingOrderNotification` filters by ID, duplicate dismissals are idempotent and harmless.
  - **L49–53:** The age-based filter (`Date.now() - row.createdAt < 8000`) could inadvertently remove notifications that were just added if there's clock skew or if the filter runs at exactly the 8-second boundary. This is a minor edge case.
  - **L31:** The store shape is `{ notifications: Notification[] }` with no additional metadata. If the notification count exceeds 3, old notifications are silently dropped without any indication. This is intentional per the comment but could mask notification loss in high-frequency scenarios.

- **Recommended Changes & Improvements:**
  - Consider adding a maximum age check or cleanup interval to prevent notifications from lingering if the `setTimeout` is cleared (e.g., by app backgrounding on mobile).
  - The `seen` set eviction strategy (L47) could be documented more clearly as "FIFO eviction" rather than "LRU-like" to avoid confusion about the eviction semantics.
  - Consider exposing the notification count or a `hasNotifications()` helper for UI components that need to show/hide notification containers.

---

## `src/state/pendingOrdersState.ts` (Lines 1–182 of 182)

- **Purpose:** This file implements a session-isolated Zustand store (`usePendingOrdersState`) managing the active pending orders ledger. It provides functions to publish full REST snapshots, upsert individual pending orders, remove orders (with tombstoning), rollback optimistic removals, and reset session state. The store uses session owner-stamp validation and tombstone sets to prevent stale data from overwriting newer WebSocket events.

- **Why We Use It:** This store powers the "Orders" list on the Trade screen and pending order price levels on the Chart screen. The session isolation ensures cancelled or triggered pending orders disappear immediately and never flash back from late polls. The tombstone mechanism prevents cancelled orders from reappearing in subsequent REST snapshots, which is critical for UI consistency.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–25:** File header comment block. Describes the store's purpose: session-isolated pending orders ledger with `orders`, `cacheNamespace`, and `revision`. Documents three main functions: `publishPendingOrdersSnapshot` (full REST snapshot with revision checking), `upsertPendingOrder` (single order insert/update with stateVersion guarding), and `removePendingOrder` (tombstone recording and removal). Explains the UI use case: Trade screen "Orders" list and Chart screen pending order price levels, ensuring cancelled orders never flash back from late polls.
  - **L27–28:** `import { create } from 'zustand';` — Imports Zustand's `create` factory.
  - **L29:** `import { installAndroidKeyboardGlideCoalescedSubscribe } from './storeBurstCoalescer';` — Imports a burst coalescer installer for Android keyboard glide optimization. This suggests the store uses a custom subscription strategy to batch notifications during keyboard interactions.
  - **L31–32:** `import type { PendingOrderReadModel } from '../api/orders/pendingOrders';` — Imports the normalized read model type for pending orders from the API layer.
  - **L34–35:** `import { isActiveBrokerSessionOwnerStampCurrent, type ActiveBrokerSessionOwnerStamp } from './activeBrokerSession';` — Imports session owner-stamp validator and type for session guarding.
  - **L37–38:** `export const EMPTY_PENDING_ORDERS: PendingOrderReadModel[] = [];` — Shared empty array constant for stable selector references when no pending orders exist. This prevents unnecessary re-renders in React components using selectors.
  - **L40–50:** `type PendingOrdersState = { cacheNamespace: string; orders: PendingOrderReadModel[]; revision: number; };` — Defines the store shape: `cacheNamespace` (session scope), `orders` (pending orders sorted newest-first), and `revision` (monotonic counter incremented on every mutation).
  - **L52–58:** `export const usePendingOrdersState = create<PendingOrdersState>((_set, _get, api) => (installAndroidKeyboardGlideCoalescedSubscribe(api), { cacheNamespace: '', orders: EMPTY_PENDING_ORDERS, revision: 0, }));` — Creates the Zustand store with the Android keyboard glide coalesced subscription installed. The initial state has an empty `cacheNamespace`, empty `orders` array (using the shared constant), and `revision: 0`.
  - **L60–61:** `const terminalTickets = new Map<string, Set<number>>();` — Per-namespace tombstone map tracking tickets that have been cancelled, filled, or expired. This prevents cancelled orders from reappearing in subsequent REST snapshots.
  - **L63–73:** `const removedFor = (namespace: string): Set<number> => { ... }` — Lazily creates and returns the bounded tombstone set for a namespace. Keeps at most 16 namespaces to prevent unbounded memory growth. Uses `terminalTickets.keys().next().value!` to evict the oldest namespace when the limit is exceeded.
  - **L75–77:** `const comparePendingOrdersNewestFirst = (a: PendingOrderReadModel, b: PendingOrderReadModel): number => (b.timeSetup - a.timeSetup) || (a.ticket - b.ticket);` — Deterministic comparator for pending orders, sorted newest-first by `timeSetup` with `ticket` as tie-breaker. The comment explains this prevents rows from jumping on polls/ticks.
  - **L79–98:** `export function publishPendingOrdersSnapshot(owner: ActiveBrokerSessionOwnerStamp, orders: PendingOrderReadModel[], startedRevision?: number): void { ... }` — Commits a full pending-orders snapshot if `owner` is current and `startedRevision` has not been superseded:
    - **L83:** `if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;` — Session guard check.
    - **L84:** `const state = usePendingOrdersState.getState();` — Reads current state synchronously.
    - **L86–87:** `if (startedRevision !== undefined && state.revision !== startedRevision) return;` — Prevents a delayed REST response from overwriting a newer order event or mutation. This is the stale-revision guard.
    - **L88:** `const removed = removedFor(owner.cacheNamespace);` — Gets the tombstone set for this namespace.
    - **L89–97:** `usePendingOrdersState.setState({ cacheNamespace: owner.cacheNamespace, orders: orders.filter(order => !removed.has(order.ticket) && order.status.toLowerCase() === 'pending').sort(comparePendingOrdersNewestFirst), revision: state.revision + 1, });` — Sets the state with: (1) the owner's cacheNamespace, (2) filtered orders (only 'pending' status, not tombstoned), sorted newest-first, and (3) incremented revision.
  - **L100–115:** `export function upsertPendingOrder(owner: ActiveBrokerSessionOwnerStamp, order: PendingOrderReadModel): void { ... }` — Inserts or updates a single pending order:
    - **L102–103:** `if (!isActiveBrokerSessionOwnerStampCurrent(owner) || removedFor(owner.cacheNamespace).has(order.ticket)) return;` — Ignores stale sessions or tickets already tombstoned as terminal.
    - **L104–105:** `const state = usePendingOrdersState.getState(); const orders = state.cacheNamespace === owner.cacheNamespace ? state.orders : [];` — Uses existing orders if namespace matches, otherwise starts with an empty array.
    - **L106:** `const old = orders.find(row => row.ticket === order.ticket);` — Finds the existing order with the same ticket.
    - **L108–109:** `if (old?.stateVersion && order.stateVersion && Number(order.stateVersion) < Number(old.stateVersion)) return;` — Rejects out-of-order updates carrying an older `stateVersion`. This prevents stale WebSocket events from overwriting newer order states.
    - **L110–114:** `usePendingOrdersState.setState({ cacheNamespace: owner.cacheNamespace, orders: [...orders.filter(row => row.ticket !== order.ticket), order].sort(comparePendingOrdersNewestFirst), revision: state.revision + 1, });` — Updates the state by replacing or inserting the order, sorted newest-first, and incrementing revision.
  - **L117–120:** `export function removePendingOrder(owner: ActiveBrokerSessionOwnerStamp, ticket: number): void { removePendingOrdersBatch(owner, [ticket]); }` — Delegates to `removePendingOrdersBatch` with a single ticket.
  - **L122–143:** `export function removePendingOrdersBatch(owner: ActiveBrokerSessionOwnerStamp, tickets: readonly number[]): void { ... }` — Atomically tombstones and removes a batch of pending order tickets:
    - **L124:** `if (!isActiveBrokerSessionOwnerStampCurrent(owner) || tickets.length === 0) return;` — Session guard and empty-batch check.
    - **L125–132:** `const removed = removedFor(owner.cacheNamespace); const ticketSet = new Set<number>(); for (const ticket of tickets) { if (!Number.isSafeInteger(ticket) || ticket <= 0) continue; ticketSet.add(ticket); removed.add(ticket); if (removed.size > 2000) removed.delete(removed.values().next().value!); }` — Builds a set of valid tickets and adds them to the tombstone set. Validates tickets are safe positive integers. Evicts oldest tombstones when the set exceeds 2000 entries.
    - **L134–142:** `if (ticketSet.size === 0) return; const state = usePendingOrdersState.getState(); usePendingOrdersState.setState({ cacheNamespace: owner.cacheNamespace, orders: state.cacheNamespace === owner.cacheNamespace ? state.orders.filter(row => !ticketSet.has(row.ticket)) : [], revision: state.revision + 1, });` — If any valid tickets were processed, updates the state by filtering out the removed tickets and incrementing revision.
  - **L145–171:** `export function rollbackPendingOrderRemoval(owner: ActiveBrokerSessionOwnerStamp, ordersToRestore: readonly PendingOrderReadModel[]): void { ... }` — Restores failed or unattempted pending orders after an optimistic bulk removal:
    - **L150:** `if (!isActiveBrokerSessionOwnerStampCurrent(owner) || ordersToRestore.length === 0) return;` — Session guard and empty-list check.
    - **L151–157:** `const removed = removedFor(owner.cacheNamespace); const restoreByTicket = new Map<number, PendingOrderReadModel>(); for (const order of ordersToRestore) { if (!Number.isSafeInteger(order.ticket) || order.ticket <= 0) continue; removed.delete(order.ticket); restoreByTicket.set(order.ticket, order); }` — Removes tickets from the tombstone set (un-tombstones them) and builds a map for restoration. Validates ticket safety.
    - **L159–170:** `if (restoreByTicket.size === 0) return; const state = usePendingOrdersState.getState(); const current = state.cacheNamespace === owner.cacheNamespace ? state.orders : []; const merged = [...current.filter(row => !restoreByTicket.has(row.ticket)), ...restoreByTicket.values()].sort(comparePendingOrdersNewestFirst); usePendingOrdersState.setState({ cacheNamespace: owner.cacheNamespace, orders: merged, revision: state.revision + 1, });` — Merges restored orders back into the state, sorted newest-first, and increments revision.
  - **L173–181:** `export function resetPendingOrdersSessionState(): void { terminalTickets.clear(); usePendingOrdersState.setState((state) => ({ cacheNamespace: '', orders: EMPTY_PENDING_ORDERS, revision: state.revision + 1, })); }` — Clears session-scoped pending order ledger and tombstones on logout or account switch. Resets `terminalTickets` and sets the store state to empty with an incremented revision.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a state management module that processes data from upstream REST polls and WebSocket events.

- **Strengths:**
  - **L86–87:** The `startedRevision` check prevents stale REST responses from overwriting newer WebSocket events, which is critical for data consistency in a real-time trading app.
  - **L108–109:** The `stateVersion` guard rejects out-of-order updates, preventing race conditions between WebSocket events and REST polls.
  - **L122–143:** The batch removal function (`removePendingOrdersBatch`) allows atomic tombstoning of multiple tickets in a single state update, reducing re-renders and ensuring consistency.
  - **L145–171:** The rollback function allows optimistic UI updates to be reverted if a bulk removal fails, providing a better user experience with optimistic cancellation.
  - **L63–73:** The bounded namespace limit (16 namespaces) prevents unbounded memory growth from stale session data.
  - **L75–77:** The deterministic comparator with ticket tie-breaker ensures stable sorting even when `timeSetup` values are identical.

- **Issues, Bugs & Risks:**
  - **L69:** `terminalTickets.delete(terminalTickets.keys().next().value!)` — The non-null assertion is safe because the `if` condition guarantees the map is non-empty, but this pattern is fragile if the code is refactored. Consider using a more explicit check.
  - **L94:** `order.status.toLowerCase() === 'pending'` — The case-insensitive comparison suggests the backend may send inconsistent casing. This is defensive but could mask backend contract issues.
  - **L109:** `Number(order.stateVersion) < Number(old.stateVersion)` — The `Number()` conversion suggests `stateVersion` might be a string from the backend. This is defensive but could hide type inconsistencies in the API contract.
  - **L131:** `if (removed.size > 2000) removed.delete(removed.values().next().value!)` — The 2000-ticket limit is arbitrary. If a user has more than 2000 pending orders (unlikely but possible in high-frequency trading), old tombstones could be evicted before the corresponding orders are removed from the UI, potentially causing flash-backs.
  - **L176:** `usePendingOrdersState.setState((state) => ({ ... }))` — Uses the functional form of `setState`, which is correct for Zustand, but the `state` parameter is unused except for `state.revision + 1`. This is fine but slightly inconsistent with the other functions that use the object form.

- **Recommended Changes & Improvements:**
  - Consider adding a comment explaining the rationale for the 2000-ticket tombstone limit (L131) and the 16-namespace limit (L69) to aid future maintainers.
  - The `status.toLowerCase()` check on L94 could be replaced with a strict equality check if the backend contract guarantees consistent casing, improving performance and clarity.
  - Consider adding a diagnostic log or metric when a stale revision is detected (L87) to help debug race conditions between REST polls and WebSocket events.
  - The rollback function (L145–171) could benefit from a unit test to verify that tombstones are correctly removed and orders are properly restored in edge cases (e.g., restoring an order that was never tombstoned).


---
<!-- chunk:m07-c018 in=7838 out=5452 verified=true -->

## `src/state/positionsMapper.ts` (Lines 1–438 of 438)

- **Purpose:** This file normalizes raw open-position DTOs from REST and WebSocket sources into canonical `PositionItem` domain objects. It handles state version comparison (including 64-bit integer precision), symbol validation/rejection of placeholder strings, protection level resolution (SL/TP), deterministic fallback IDs, PnL fast-path updates, and merging incoming updates with existing position state. It serves as the single translation layer between heterogeneous backend payload shapes and the app's domain model.

- **Why We Use It:** Multiple backend sources (REST snapshots and WebSocket updates) deliver positions with different field names, casing conventions, and numeric formats. Without this mapper, each consumer would need to independently handle field alias resolution, version monotonicity, and placeholder filtering. The mapper centralizes all normalization logic, ensuring consistency, preventing stale-data overwrite bugs, and making the position data contract testable in isolation. Callers include position list reducers, TanStack Query fetchers, and WebSocket message handlers.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–23:** File-level header comment block describing the three major exported functions (`normalizeStateVersion`, `compareStateVersions`, `isRenderablePositionSymbol`, `mapPositionToItem`) and their roles in normalizing DTOs. Documents the specific placeholder strings rejected and the `pnl` fast-path behavior.
  - **L25–32:** Import statements. `PositionItem` domain type (L26), `normalizeSymbol` for canonical uppercase/trim of instrument symbols (L29), and `readBackendNumber` safe numeric parser for backend numbers/numeric strings (L32).
  - **L34–35:** `UNKNOWN_POSITION_SYMBOL` constant — a sentinel `'UNKNOWN'` symbol used when neither the DTO nor `existing` has a valid instrument symbol.
  - **L37–40:** `toFiniteNumber` helper — delegates entirely to `readBackendNumber(value)`, returning a finite number or `undefined`. This wraps the external utility to provide a local alias with a clear name.
  - **L42–62:** `normalizeStateVersion` — normalizes `bigint`, `number`, or digit-only `string` inputs into a canonical decimal string. For `bigint`: rejects negative values, converts via `.toString(10)` (L44–45). For `number`: rejects non-finite, non-integer, or negative values (L48–50). For `string`: requires pure digit-only regex `/^\d+$/` (L55), strips leading zeros via `/^0+(?=\d)/` (L58) but preserves a single `'0'`. Returns `undefined` for all other types (L61).
  - **L64–77:** `compareStateVersions` — compares two state versions using normalized decimal strings. Returns `0` if either is `undefined` (incomparable, L68), `0` if equal (L69). Uses string length as a proxy for numeric magnitude for equal-length strings (L72–73), then falls back to lexicographic comparison (L76). This avoids `BigInt` arithmetic for cross-platform safety.
  - **L79–108:** `toCleanString` — trims and validates string inputs. Rejects empty strings (L86–88), and a comprehensive set of lowercase placeholder sentinels: `'undefined'`, `'null'`, `'nan'`, `'unknown'`, `'unknow'`, `'n/a'`, `'na'`, `'--'`, `'---'` (L93–105). Returns trimmed original (not lowercased) on success (L107).
  - **L110–139:** `resolveProtectionLevel` — iterates over candidate `keys` in a source object, using `hasOwnProperty` to detect presence (L118). Explicit `null`/`''` values are treated as cleared levels (returns `0`, L127–129). Non-null/blank values are parsed via `toFiniteNumber` (L131–134). When no key is found, `preserveMissing` controls whether to retain `existingValue` (sparse WS updates) or reset to `0` (authoritative snapshots) (L138).
  - **L141–144:** `MapPositionOptions` type — a readonly object with optional `preserveMissingProtection` boolean, controlling SL/TP behavior for sparse vs. authoritative payloads.
  - **L146–149:** `isRenderablePositionSymbol` — exports a simple predicate checking if a symbol passes `toCleanString` validation. Used by UI components to decide whether to render a position row.
  - **L151–165:** `resolvePositionSymbol` — resolves symbol from multiple field aliases (`symbol`, `Symbol`, `instrument`, `symbol_name`) in the DTO, falling back to `existing?.symbol` (L153–158). Returns `UNKNOWN_POSITION_SYMBOL` if all sources are invalid (L161). Applies `normalizeSymbol` (uppercase/trim) with raw string fallback (L164).
  - **L167–189:** `resolveOpenTime` — resolves `time_create` or `openTime` from the DTO. Handles numeric Unix seconds (`<= 4.2e10`) vs. milliseconds (`> 4.2e10`) (L172–173). Falls back to ISO string parsing (L181–185). Final fallback uses `existing?.openTime` or `new Date().toISOString()` (L188).
  - **L191–199:** `buildStableFallbackId` — constructs a deterministic fallback ID string when `ticket`/`id` is absent. Composes `pos_{symbol}_{side}_{time}_{volume}_{price_open}` (L198). First checks `existing?.id` to maintain ID stability across updates (L193–195).
  - **L201–210:** `mapPositionToItem` function signature — accepts `dto: unknown`, optional `existing?: PositionItem`, and `options` with default `{ preserveMissingProtection: true }`. Casts `dto` to `Record<string, unknown>` if valid object, otherwise uses empty object (L207–210).
  - **L212–224:** State version extraction from `state_version_text`, `state_version`, or `stateVersion` aliases (L213–215). Out-of-order guard: if incoming version is less than existing version per `compareStateVersions`, returns `existing` unchanged (L218–224). This prevents stale data from overwriting newer state.
  - **L226–228:** Extracts `price_time_msc` (or `priceTimeMsc`) and `update_kind` (or `updateKind`) using safe parsers.
  - **L230–285:** PnL fast-path block — triggered when `updateKind === 'pnl'` and `existing` is available (L231). Rejects backward-moving quote timestamps (L233–239). Resolves `currentPrice` from multiple aliases (L242–245). Computes `nextPnl` as `explicitPatchProfit + swap + commission` to avoid double-counting (L248–260). Uses spread operators for conditional property inclusion: `margin` (L274–276), `priceTimeMsc` (L277), `stateVersion` (L278–282). Returns spread of `existing` with targeted overrides (L267).
  - **L287–294:** Resolves `swap` and `commission` from source with fallbacks to `existing` then `0` (L288–289). Computes `existingBaseProfit` by subtracting swap and commission from existing PnL (L292–294), recovering the raw base profit for re-addition.
  - **L296–314:** Resolves profit from multiple aliases (`profit`, `unrealizedPnL`, `unrealized_pl` for explicit; `pnl`, `pl`, `floating` for net). Detects if source is already a mapped `PositionItem` (L303–308) to avoid double-counting swap+commission. The `baseProfit` resolution chain (L310–314) prefers explicit profit, then net alias (subtracting swap+commission if already mapped), then `existingBaseProfit`.
  - **L316–325:** Resolves `openPrice` and `currentPrice` from multiple field aliases with fallbacks to `existing` values then `0`/`openPrice` (L317–325).
  - **L327–334:** Resolves `id` from `ticket`, `position_ticket`, `order_ticket`, `id`, then `buildStableFallbackId` (L328–334).
  - **L336–339:** Normalizes `side` to `'sell'`, `'buy'`, or falls back to existing/default (L337–338). Resolves symbol (L339).
  - **L341–345:** Resolves `margin`, `contractSize`, `stateVersion`, `priceTimeMsc` with source-first, existing-fallback patterns.
  - **L347–384:** Volume resolution — iterates over 9 candidate field names (`volume`, `volume_lots`, `opened_volume`, etc.) (L351–361). Prioritizes positive values (L367–370), tracks explicit zeros (L372–374). Final resolution: prefers positive resolved volume, then existing positive volume, then explicit zero, then existing/0 fallback (L378–384).
  - **L386–436:** Constructs and returns the complete `PositionItem` object. `pnl` is `baseProfit + swap + commission` (L394). `pnlReported` uses complex logic checking boolean flags and explicit profit presence (L395–407). Conditional spread inclusion for `margin`, `contractSize`, `stateVersion`, `priceTimeMsc`, `updateKind`, `pnl_available`, `hasBackendProfit`, `hasBackendMargin`, `hasBackendCurrentPrice` (L410–433). Always includes `clientCreatedAt` and `clientModifiedAt` from existing (L434–435).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** References `GET /positions/{login}` in comments (L6). Field aliases consumed from backend payloads include: `state_version_text`, `state_version`, `stateVersion`, `price_time_msc`/`priceTimeMsc`, `update_kind`/`updateKind`, `symbol`/`Symbol`/`instrument`/`symbol_name`, `time_create`/`openTime`, `ticket`/`position_ticket`/`order_ticket`/`id`, `side`/`type`, `price_open`/`openPrice`/`open_price`, `price_current`/`currentPrice`/`current_price`/`price`, `profit`/`unrealizedPnL`/`unrealized_pl`/`pnl`/`pl`/`floating`, `swap`/`storage`, `commission`, `used_margin`/`margin_used`/`margin`, `contractSize`/`contract_size`, `volume`/`volume_lots`/`opened_volume`/`volume_current`/`volume_remaining`/`lots`/`quantity`/`qty`/`size`, `price_sl`/`sl`, `price_tp`/`tp`, `pnl_available`, `hasBackendProfit`, `hasBackendMargin`, `hasBackendCurrentPrice`, `pnlReported`. No direct HTTP calls in this slice.

- **Strengths:**
  - Excellent use of multiple field aliases (L153–158, L242–245, L248–255, L351–361) making the mapper resilient to heterogeneous backend payload shapes.
  - State version monotonicity enforcement (L218–224) prevents stale data from overwriting newer WebSocket state — a critical race condition guard.
  - PnL fast-path (L230–285) efficiently handles incremental tick updates without full re-normalization.
  - Comprehensive placeholder rejection list (L93–105) prevents garbage data from appearing in the UI.
  - Deterministic fallback ID generation (L192–199) ensures position identity stability even without backend ticket numbers.
  - The `preserveMissingProtection` pattern (L137–138, L417, L423) correctly distinguishes sparse WS updates from authoritative REST snapshots.
  - Volume resolution logic (L347–384) is robust against zero-value alias fields that could zero out active positions.

- **Issues, Bugs & Risks:**
  - **L45 (bigint negative rejection):** The `>= 0n` check rejects negative bigints silently by returning `undefined`. If a backend ever sends a negative state version (e.g., sentinel for "deleted"), this would be silently dropped rather than handled explicitly.
  - **L58 (leading zero strip regex):** `trimmed.replace(/^0+(?=\d)/, '')` only strips leading zeros if followed by another digit. For the value `'000'`, the regex `/^0+(?=\d)/` would match `'00'` (leaving `'0'`), then `'0'` (no digit follow), so `'000'` → `'0'`. This is correct but subtle and could confuse future maintainers.
  - **L72–76 (string comparison for state versions):** When two state version strings have different lengths, a longer string is assumed to be larger. This works for pure digit strings but assumes both are canonicalized (no leading zeros). If `normalizeStateVersion` fails upstream, the comparison could yield incorrect results. However, the function itself normalizes, so this is safe.
  - **L173 (Unix timestamp boundary):** The `4.2e10` heuristic distinguishes seconds from milliseconds. A Unix timestamp of exactly `42000000000` (4.2e10) would be treated as milliseconds. This is a very distant date (~year 33658) and practically safe, but the boundary is slightly arbitrary.
  - **L259 (swap/commission default in PnL):** `existing.swap ?? 0` and `existing.commission ?? 0` — if `existing` has `undefined` for these fields, they default to `0`. This is correct but means the PnL calculation in the fast path assumes the existing item's swap/commission were properly set during full mapping.
  - **L303–308 (already-mapped detection heuristic):** The detection that a source is "already a mapped `PositionItem`" checks for `openPrice !== undefined && currentPrice !== undefined` but absence of `profit`/`unrealizedPnL`/`unrealized_pl`. This is fragile — a backend could send a DTO with `openPrice` and `currentPrice` but no `profit` field, which would be misidentified as already-mapped.
  - **L328–334 (String conversion of ID):** `String(source.ticket ?? ...)` converts the result to string unconditionally. If `ticket` is `0` (a falsy value), it would be coerced to `'0'` which is valid, but `buildStableFallbackId` would never be reached because `0` is returned by `??`.
  - **L396 (pnlReported logic complexity):** The conditional logic for `pnlReported` is complex with nested ternaries (L395–407), making it hard to verify correctness and test edge cases.

- **Recommended Changes & Improvements:**
  - Add a comment explaining the `4.2e10` boundary choice for Unix timestamps (L173) — document that this corresponds to the heuristic that values below ~year 33658 are in seconds.
  - Consider adding a unit test matrix for `isAlreadyMappedItem` detection (L303–308) with edge cases like DTOs that happen to have `openPrice`/`currentPrice` but are not pre-mapped items.
  - Extract the `pnlReported` resolution (L395–407) into a named helper function for testability and clarity.
  - Consider using a `Set` or lookup map for placeholder rejection in `toCleanString` (L93–105) for better performance if this is called frequently in hot paths.
  - Add explicit handling/documentation for the case where `ticket` is numeric `0` (L328) — is this a valid ticket or should `buildStableFallbackId` be used?

---

## `src/state/positionsMutationBarrier.ts` (Lines 1–76 of 76)

- **Purpose:** This file implements a concurrency barrier that prevents uncoordinated background REST position polling from overwriting newer structural WebSocket updates or in-flight protected position mutations (such as SL/TP modification reconciliation). It uses a generation counter pattern to detect stale read results and an active mutation counter to block commits during sensitive operations.

- **Why We Use It:** In a mobile trading app, positions can be updated from multiple sources simultaneously: periodic REST polling (`GET /positions/{login}`), WebSocket snapshots, and user-initiated mutations (modify SL/TP, close position). Without coordination, a slow REST response could arrive after a WS update and overwrite fresher data with stale state. This barrier provides a lightweight, synchronous coordination mechanism without requiring locks or async primitives, suitable for JavaScript's single-threaded event loop. Consumers include TanStack Query fetchers (to capture and check snapshots) and mutation coordinators (to begin/end protected scopes).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–20:** File header comment block. Describes the three core functions: `invalidatePendingPositionsReads()` (bumped on structural WS events), `beginProtectedPositionsMutation()` (increments generation and active counter, returns idempotent release callback), and `canCommitUncoordinatedPositionsRead(snapshot)` (checks generation match and zero active mutations).
  - **L22–25:** `PositionsMutationBarrierSnapshot` type — a readonly object with a single `generation: number` field. Represents a frozen snapshot of the barrier state captured before starting an uncoordinated REST read.
  - **L27–28:** `generation` module-scoped mutable variable — monotonically increasing counter, initialized to `0`. Bumped on structural socket events and mutation start/end.
  - **L30–31:** `activeProtectedMutations` module-scoped mutable variable — count of currently active protected position mutations, initialized to `0`.
  - **L33–34:** `invalidatePendingPositionsReads` — exported function that increments `generation` by 1. Called when a confirmed structural WebSocket position event arrives, superseding any already-in-flight REST reads.
  - **L36–53:** `beginProtectedPositionsMutation` — exported function that increments `generation` (L42) and `activeProtectedMutations` (L43). Returns an idempotent release closure (L47–52). The closure captures a `released` boolean flag (L44) to ensure it can only execute once (L48). On release: decrements `activeProtectedMutations` with `Math.max(0, ...)` guard (L50), then bumps `generation` again (L51). This double-increment (once at begin, once at end) ensures any read captured before the mutation started will have a stale generation.
  - **L55–57:** `capturePositionsMutationBarrier` — exports a function that captures and freezes the current `generation` into a `PositionsMutationBarrierSnapshot`. Called before starting a background REST positions fetch.
  - **L59–65:** `canCommitUncoordinatedPositionsRead` — exported function that returns `true` only when `activeProtectedMutations === 0` AND `snapshot.generation === generation`. This is the commit gate: a REST read response can only be applied if neither condition is violated.
  - **L67–69:** `hasProtectedPositionsMutation` — exported predicate returning `true` while at least one protected mutation is in flight. Useful for UI state (e.g., showing a "mutating" indicator).
  - **L71–75:** `resetPositionsMutationBarrierForTests` — exported function resetting `generation` and `activeProtectedMutations` to `0`. Explicitly documented as for unit tests only.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** No direct backend URLs in this slice. References `GET /positions/{login}` in comments (L12) as the type of REST call that would be gated by this barrier.

- **Strengths:**
  - Clean, minimal API surface (L22–75) — only 5 exported functions with clear responsibilities.
  - Idempotent release callback (L44, L48–49) prevents accidental double-decrement of `activeProtectedMutations`, which would corrupt the barrier state.
  - `Math.max(0, ...)` guard on decrement (L50) prevents negative counter values from any bug in release sequencing.
  - `Object.freeze` on the snapshot (L57) prevents accidental mutation of captured generation values.
  - Module-scoped mutable state (L28, L31) is appropriate for JavaScript's single-threaded model — no concurrency issues in practice.
  - Test reset function (L72–75) enables reliable unit testing without cross-test pollution.

- **Issues, Bugs & Risks:**
  - **L28, L31 (module-scoped mutable state):** The `generation` and `activeProtectedMutations` variables are module-scoped singletons. In a React Native environment with hot reloading (Fast Refresh), module state may persist across reloads or be inconsistently reset. This could lead to stale barrier state after code changes during development.
  - **L50 (decrement guard):** `Math.max(0, activeProtectedMutations - 1)` silently clamps to 0. If a bug causes the release to be called without a matching `beginProtectedPositionsMutation`, the error is silently absorbed rather than surfaced. This makes debugging mutation coordination bugs harder.
  - **L63–64 (generation comparison):** The `canCommitUncoordinatedPositionsRead` check requires BOTH `activeProtectedMutations === 0` AND `snapshot.generation === generation`. This means that even if no protected mutation is active, a single structural WS event (`invalidatePendingPositionsReads`) will reject ALL in-flight REST reads, even if those reads started after the WS event. This could cause unnecessary re-fetches in high-frequency WS update scenarios.
  - **No encapsulation:** The barrier state is shared globally per module instance. If multiple independent position streams need isolation (e.g., multi-account), this singleton pattern would not support that use case without refactoring.
  - **L42–43 (increment ordering):** `generation` is incremented before `activeProtectedMutations`. If a concurrent read checks the barrier between L42 and L43 (impossible in single-threaded JS, but conceptually), it would see a new generation but 0 active mutations. This is safe in practice due to JS's single-threaded event loop.

- **Recommended Changes & Improvements:**
  - Consider adding a `getGeneration()` accessor function for debugging and diagnostic logging without exposing the raw mutable variable.
  - Add JSDoc type annotations for the return type of `beginProtectedPositionsMutation` to make it `() => void` explicitly (it already is via inference, but explicit is clearer).
  - Consider adding a debug mode or assertion in development builds that warns if `release()` is called without a matching `beginProtectedPositionsMutation()` (i.e., when `activeProtectedMutations` would go below 0 before clamping).
  - Document the expected calling sequence (capture → fetch → check) in the file header to help new developers understand the protocol.
  - If multi-account isolation is ever needed, consider refactoring into a factory function that creates independent barrier instances rather than module-scoped singletons.


---
<!-- chunk:m07-c019 in=8084 out=4194 verified=true -->

## `src/state/positionsState.helpers.ts` (Lines 1–545 of 545)

- **Purpose:** This file provides a comprehensive set of pure helper functions for position ledger reconciliation, deduplication, equivalence checking, cache-signature computation, and optimistic/confirmed position merging within the RTX5 mobile trading terminal. It serves as the core logic layer that bridges raw broker DTOs (from WebSocket pushes and REST polls) into stable, renderable `PositionItem[]` arrays consumed by React components via TanStack Query or a state provider. The helpers handle complex edge cases like Contract v3 close reasons, netting closes, zero-volume detection, and optimistic position convergence.

- **Why We Use It:** In a real-time trading terminal, positions arrive from multiple sources (REST full snapshots, WebSocket incremental batches) at high frequency (every 3 seconds for polls, plus live ticks). Without careful reconciliation, positions would flicker, reorder, or duplicate. This file ensures: (1) terminal positions are reliably detected and evicted, (2) unchanged rows preserve reference identity for React render-skip optimizations, (3) optimistic positions survive until server confirmation, and (4) cache signatures prevent unnecessary AsyncStorage writes. The modular helper design allows `positionsState.ts` to compose these building blocks without re-implementing detection logic.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–25:** File header comment block. Describes the four major responsibilities: terminal detection (`isTerminalPositionUpdate`), deduplication/equivalence (`dedupePositionsById`, `arePositionListsEquivalent`, `buildOpenPositionsCacheSignature`), convergence checking (`hasPositionPresenceConverged`), and full merge logic (`buildMergedPositions`). Documents the Contract v3 close_reason values, the `$O(N)` merge complexity claim, and the preservation of `clientCreatedAt`/`clientModifiedAt` markers.

  - **L27–28:** Imports `PositionItem` type from the domain layer. This is the canonical domain model for an open trading position.

  - **L30–35:** Imports `UNKNOWN_POSITION_SYMBOL`, `isRenderablePositionSymbol`, and `mapPositionToItem` from the positions mapper module. These provide symbol validation and DTO-to-domain-object mapping.

  - **L37–60:** Defines `TERMINAL_POSITION_STATES` as a `Set` of 21 normalized uppercase lifecycle state/event strings that indicate a position is closed or removed. Includes variants like `'CLOSED'`, `'POSITION CLOSE BY'`, `'SL HIT'`, `'TP TRIGGERED'`, `'STOP OUT'`, `'REMOVED'`, `'DELETED'`. The extensive list accommodates inconsistent broker terminology across different data feeds.

  - **L62–69:** Defines `TERMINAL_CLOSE_REASONS` as a `Set` of 5 values (`'SL'`, `'TP'`, `'STOP OUT'`, `'NETTING CLOSE'`, `'NETTING REVERSE'`). These represent Contract v3 `close_reason` values sent with `position_closed` frames where the event name may be stripped but the reason persists.

  - **L71–79:** `findExistingPosition` function. Searches `positions` array for a match against `dto`'s ticket/ID field. Uses a fallback chain (`ticket ?? position_ticket ?? order_ticket ?? id`) to handle heterogeneous DTO shapes from different broker APIs. Returns the first match via `Array.find` with `String()` comparison for type-agnostic matching, or `undefined`.

  - **L81–88:** `normalizeLifecycleState` function. Converts unknown values to a canonical uppercase, space-separated format. Trims whitespace, uppercases, replaces `._-` delimiters with spaces, and collapses multiple spaces. This normalization ensures consistent Set lookups regardless of broker naming conventions.

  - **L90–192:** `isTerminalPositionUpdate` function — the most complex helper. **L92–94:** Null/type guard returns `false` for non-object inputs. **L96:** Casts `dto` to `Record<string, unknown>` for safe property access. **L98–103:** Contract v3 check: if `close_reason` normalizes to a value in `TERMINAL_CLOSE_REASONS`, returns `true` immediately. **L105–107:** Boolean `closed === true` is terminal. **L109–130:** Inline `isPositiveTimestamp` helper validates timestamps in numeric, string-numeric, or ISO-parseable formats, returning `false` for empty strings, `'0'`, or unparseable values. **L132–139:** Four timestamp field aliases (`time_close`, `closed_at`, `close_time`, `closeTime`) all checked. **L141–153:** Volume-zero detection: `volume_remaining` present, finite, and `<= 0` triggers terminal status. Comment explains this handles gateway close frames (NATS `position_closed` / binary `0x3A`). **L155–170:** `hasPositiveAlternateVolume` checks 8 volume alias fields for a positive lot size to avoid false-positive terminal classification when `volume: 0` coexists with active lots. **L172–181:** `hasExplicitZeroVolume` applies only when no alternate positive volume exists, preventing misclassification of partial data. **L183–192:** Final fallback: checks 7 status/state/event/action/type fields against `TERMINAL_POSITION_STATES` with normalization.

  - **L194–215:** `resolveIncomingPositionId` function. Extracts a normalized ticket/ID string from a DTO using a 6-level fallback chain (`ticket → position_ticket → position_id → closed_ticket → order_ticket → id`). Returns `null` for absent IDs. Used by `buildMergedPositions` to collect terminal ticket IDs.

  - **L217–223:** `shouldClearPositionsForLoginSwitch` function. Returns `true` when `currentLogin` is truthy AND different from `nextLogin`, signaling that positions should be cleared on user/session change.

  - **L225–235:** `BuildMergedPositionsOptions` type definition. Three optional fields: `preserveOptimisticMs` (default 60000), `preserveModifiedMs` (default 10000), and `preserveMissingExisting` (boolean flag for incremental WS batch mode). Inline comments explain each option's purpose.

  - **L237–258:** `dedupePositionsById` generic function. Iterates positions, trims `id` to a string key, skips entries with empty keys, uses a `Set` to track seen keys, and keeps the first occurrence. Returns deduplicated array preserving insertion order.

  - **L260–267:** `isRenderablePosition` function. Returns `true` only when position has a non-empty trimmed `id`, a valid symbol per `isRenderablePositionSymbol`, AND is not the `UNKNOWN_POSITION_SYMBOL` placeholder. Filters out malformed or placeholder data.

  - **L269–288:** `arePositionItemsShallowEqual` function. Performs strict `Object.is` comparison on every key of two `PositionItem` objects. Uses `Object.is` (not `===`) for NaN/infinity safety. Checks key count first as a fast-path rejection.

  - **L290–310:** `arePositionListsEquivalent` function. Fast identity check (`===`), then length comparison, then element-by-element shallow equality using `arePositionItemsShallowEqual`. Returns `true` only if all positions match in order.

  - **L312–344:** `buildOpenPositionsCacheSignature` function. Generates a deterministic JSON string for AsyncStorage write-debounce decisions. Includes 13 fields per position (id, symbol, side, volume, openPrice, swap, commission, pnlReported, openTime, sl, tp, clientCreatedAt, clientModifiedAt). Intentionally excludes `currentPrice`/`pnl` (live ticks) to prevent unnecessary persistence on every tick. Uses `Number(x) || 0` coercion for numeric fields and conditional inclusion of client timestamps.

  - **L346–362:** `hasPositionPresenceConverged` function. Checks whether an optimistic position (with `clientCreatedAt`) has been authoritatively confirmed. For `expectedPresence: true`: returns `true` only when position exists AND `clientCreatedAt === undefined` (meaning REST confirmed it). For `expectedPresence: false`: returns `true` when position is absent. Comment explains that local insertion markers prove paint success, not server confirmation.

  - **L364–388:** `comparePositionIdsAscending` function. Deterministic ticket comparison: equal strings return 0; numeric strings compared by normalized length then lexicographic order; non-numeric strings use simple `<` comparison. Strips leading zeros via regex. Prevents position shuffling on WS ticks.

  - **L390–407:** `comparePositionsNewestFirst` function. Sorts by `openTime` descending (newest first), with pre-parsed timestamps passed as optional arguments for performance. Falls back to `comparePositionIdsAscending` for stable tie-breaking when timestamps are equal.

  - **L409–544:** `buildMergedPositions` — the main merge orchestrator. **L415–416:** Extracts options with defaults (`preserveOptimisticMs: 60000`, `preserveModifiedMs: 10000`). **L418–427:** Builds two Maps (`currentById` and `currentByIncomingId`) from existing positions for O(1) lookups instead of O(N) scans. Comment explains this avoids scanning the full ledger twice per incoming DTO. **L429–435:** Collects terminal IDs from DTOs into a Set using `isTerminalPositionUpdate` filter, `resolveIncomingPositionId`, and null filtering. **L437–459:** Maps non-terminal DTOs to `PositionItem` rows. Filters out orphan PnL ticks (lines 440–449: `update_kind === 'pnl'` without a known ticket ID). Maps remaining DTOs via `mapPositionToItem` with the previous position for SL/TP preservation context. Filters to renderable positions only. **L461–462:** Captures `now` timestamp and builds `mappedIds` Set for O(1) membership checks. **L464–470:** Identifies "missing" current positions not in `mapped` and not terminal. **L472–481:** Filters missing positions to only those with recent `clientCreatedAt` within `preserveOptimisticMs` window. **L483–485:** Selects preserved positions: all missing (incremental mode) or only optimistic (full snapshot mode). **L487–527:** Reconciles each mapped position against its prior version. Lines 490: Destructures `clientCreatedAt` from mapped position. Lines 496–498: In incremental mode, retains existing `clientCreatedAt` to avoid clearing convergence markers before REST catches up. Lines 500–514: If existing has recent `clientModifiedAt` within `preserveModifiedMs`, preserves existing SL/TP values. Lines 517–523: Otherwise, uses confirmed position data but carries forward `clientModifiedAt`. Lines 513/526: Returns existing reference if shallow-equal (render optimization). **L529–530:** Combines preserved + mapped positions, deduplicating by ID. **L532–538:** Pre-parses `openTime` into a Map for sort performance, then sorts newest-first with deterministic tie-breaking. **L540–543:** Final equivalence check: if merged result equals current positions, returns `currentPositions` reference (skips React re-renders for unchanged ledgers).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - References Contract v3 `close_reason` field values: `'SL'`, `'TP'`, `'STOP OUT'`, `'NETTING CLOSE'`, `'NETTING REVERSE'` (L63–69).
  - References NATS `position_closed` events and binary TCP opcode `0x3A` gateway close frames (L141–142).
  - References `position_closed` rows with `close_reason` as terminal even when event name is stripped (L99–100).
  - No direct HTTP endpoint URLs in this file — it processes already-fetched DTOs.

- **Strengths:**
  - **L38–60:** Exhaustive terminal state enumeration accommodates inconsistent broker API terminology, reducing false-negative terminal detections.
  - **L98–103:** Contract v3 `close_reason` priority check handles cases where event name is absent but reason persists — a common gateway behavior.
  - **L109–130:** Robust `isPositiveTimestamp` helper handles 3 input formats (number, numeric string, ISO date string) with edge cases for `'0'` and empty strings.
  - **L155–181:** Dual volume-field analysis prevents false-positive terminal classification when `volume: 0` appears alongside active lot sizes in partial data.
  - **L238–258:** Generic type parameter `<T extends Pick<PositionItem, 'id'>>` allows reuse on partial position objects.
  - **L270–288:** `Object.is` comparison handles NaN/Infinity edge cases in financial data safely.
  - **L312–344:** Cache signature intentionally excludes volatile tick data (`currentPrice`, `pnl`), reducing AsyncStorage write frequency significantly.
  - **L418–427:** Map-based indexing reduces merge complexity from O(N²) to O(N) for large position ledgers.
  - **L487–527:** Reference-preserving merge (L513, L526) avoids invalidating React memoization for unchanged positions across polls.
  - **L540–543:** Final identity-preservation check means unchanged ledgers return the exact same array reference, enabling React's referential equality short-circuit for re-render skips.

- **Issues, Bugs & Risks:**
  - **L73:** `findExistingPosition` uses `any` type for `dto` parameter, losing type safety. Should use a more specific DTO interface.
  - **L109–130:** `isPositiveTimestamp` is re-created as a new closure on every call to `isTerminalPositionUpdate`. In high-frequency scenarios this creates unnecessary GC pressure. Could be extracted as a module-level function.
  - **L145–153:** `volume_remaining <= 0` treats negative volumes as terminal. While logically sound, the comment doesn't explain whether negative volumes are a valid broker state or data corruption indicator.
  - **L243–246:** Entries with empty `id` are pushed without deduplication check, potentially allowing duplicate empty-ID entries in the output.
  - **L320–344:** `buildOpenPositionsCacheSignature` uses `JSON.stringify` which is sensitive to key ordering. If `PositionItem` objects have non-deterministic key insertion order, the signature could differ for equivalent data. The explicit field ordering in the map callback mitigates this.
  - **L367–388:** `comparePositionIdsAscending` uses lexicographic comparison (`left < right`) for non-numeric strings, which may produce unexpected ordering for mixed alphanumeric ticket IDs (e.g., `"ABC123" < "ABC9"` is `true` lexicographically but not numerically).
  - **L398–399:** `Date.parse` on `openTime` can return `NaN` for invalid date strings. The fallback to `0` on L400–401 handles this, but positions with invalid dates will all cluster at the bottom of the sort.
  - **L412:** `dtos: any[]` parameter loses type safety for the merge function's input contract.
  - **L446–448:** The PnL orphan filter relies on `currentByIncomingId` map state that was built before terminal filtering — this is correct but the dependency is subtle and could break if refactored carelessly.
  - **L465–469:** `missingCurrentPositions` is computed but only used conditionally (L483–485). In the default full-snapshot path (where `preserveMissingExisting` is falsy), the `missingCurrentPositions` array is allocated but only `optimisticPositions` is used, wasting memory for large ledgers.
  - **L490:** Destructuring `clientCreatedAt` with rest pattern (`...confirmedPosition`) creates a new object on every iteration, which could be expensive for large position lists.
  - **L496–498:** The `retainedClientCreatedAt` logic uses `existing?.clientCreatedAt ?? mappedClientCreatedAt`, but `mappedClientCreatedAt` was already destructured away from `mappedPosition` at L490, so this is referencing the local variable correctly. However, the `??` operator means if `existing?.clientCreatedAt` is `0` (a falsy but valid number), it would be replaced by `mappedClientCreatedAt`. This is likely a bug — should use `existing?.clientCreatedAt !== undefined ? existing.clientCreatedAt : mappedClientCreatedAt`.

- **Recommended Changes & Improvements:**
  1. **Extract `isPositiveTimestamp` to module scope** (L109–130) to avoid re-creating the closure on every `isTerminalPositionUpdate` invocation.
  2. **Fix `retainedClientCreatedAt` nullish coalescing** (L497): Change `existing?.clientCreatedAt ?? mappedClientCreatedAt` to `existing?.clientCreatedAt !== undefined ? existing.clientCreatedAt : mappedClientCreatedAt` to handle `clientCreatedAt === 0` correctly.
  3. **Add type guards for DTO parameters** (L72, L412): Replace `any` with a `PositionDTO` union type covering the known shapes from REST and WebSocket sources.
  4. **Guard against empty-ID duplicates in `dedupePositionsById`** (L244–246): Consider whether empty IDs should be filtered out entirely or deduplicated with a sentinel key.
  5. **Add unit test coverage for edge cases**: negative volume_remaining, `clientCreatedAt === 0`, non-numeric ticket IDs in `comparePositionIdsAscending`, and empty-string openTime strings.
  6. **Document the `preserveMissingExisting` behavior difference** between incremental WS mode and full REST snapshot mode more prominently — the behavioral divergence is critical for correctness but easy to miss.
  7. **Consider using `structuredClone` or immutable update patterns** instead of spread operators in the hot merge path (L490, L503, L517) for potential performance gains on large position lists.


---
<!-- chunk:m07-c020 in=10030 out=5315 verified=true -->

## `src/state/positionsState.ts` (Lines 1–650 of 2165)

- **Purpose:** This file defines the central Zustand store (`usePositionsState`) and its session-scoped AsyncStorage persistence layer for open trading positions. It manages optimistic position closing (with a 60-second suppression window against stale REST polls), per-ticket modify position reconciliation, incremental WebSocket position updates, full snapshot merges, debounced session-isolated AsyncStorage caching, and automatic teardown on broker session transitions. It drives the Trade screen's open positions list, floating P/L summary, Chart price lines, and pre-populated Modify/Close Position screens. It also synthesizes `recentlyClosedPositions` and `recentlyClosedDeals` for immediate History screen display before backend indexing catches up.

- **Why We Use It:** This store is the single source of truth for all open positions displayed across the mobile trading terminal UI. It exists to bridge the gap between WebSocket-driven real-time updates, REST-driven authoritative snapshots, optimistic user actions (close, modify SL/TP), and local persistence for instant screen rendering on app reopen without an empty flash. The pattern abstracts away the complexity of concurrent data sources, optimistic rollback, rate-limit backoff, and session-scoped cache isolation into a unified Zustand store with carefully ordered mutation semantics.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–39:** File-level documentation header block. Describes the file's purpose: central Zustand store for open trading positions, session-scoped AsyncStorage persistence, optimistic close coordination with 60-second suppression, per-ticket reconciliation, WebSocket/incremental updates, debounced caching, and session teardown. Defines plain-English vocabulary for new engineers (Position, Optimistic close, Reconciliation, Mutation barrier, Debounce) with references to `JUNIOR_DEVELOPER_GUIDE.md`.

  - **L41–42:** Imports `create` from Zustand library. This is the factory function used to construct the reactive store.

  - **L44–45:** Imports `AsyncStorage` from `@react-native-async-storage/async-storage` for persisting and hydrating session-scoped open position caches on device.

  - **L47–48:** Imports `OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX` from `./sessionCacheStorage`. This shared prefix is used by the session cache janitor to identify and clean up position cache keys.

  - **L50–51:** Imports `PositionItem` type from `../domain/tradingModels`. This is the normalized frontend domain model representing a position after DTO mapping.

  - **L53–54:** Imports `getAccountSummary` and `hasRecentAccountSummarySync` from `../api/account`. These helpers are used to opportunistically refresh account metrics (balance, equity, etc.) when positions refresh, avoiding redundant API calls.

  - **L56–57:** Imports `positionsApi`, `ClosedPosition` type, and `Position` type from `../api/positions`. The REST client provides methods to fetch open and closed positions from the backend.

  - **L59–60:** Imports `Deal` type from `../api/deals`. Used for synthesizing immediate 0ms closing deals on History → Deals screen before backend deal indexing catches up.

  - **L62–63:** Imports `appQueryClient` from `./providers/AppProviders`. This is the shared React Query client instance, used here to invalidate history/deal queries when position events occur.

  - **L65–66:** Imports `resolveTradingLoginString` from `./tradingLogin`. Resolves the currently active trading login string for session scoping.

  - **L68–69:** Imports `invalidateCurrentSessionQueryRoots` from `../query/authenticatedQueryScope`. Invalidates React Query roots scoped to the current authenticated session.

  - **L71–78:** Imports trading error classification and retry-after utilities: `classifyTradingError`, `createFrontendTradingError`, `parseRetryAfterSeconds`, `TradingApiError` type, and `TradingErrorFeedback` type. These parse backend error responses into user-friendly feedback and extract `Retry-After` headers for rate-limit backoff.

  - **L80–81:** Imports `UNKNOWN_POSITION_SYMBOL` constant and `mapPositionToItem` mapper from `./positionsMapper`. The mapper converts raw backend DTOs into normalized `PositionItem` instances; the sentinel constant represents positions with unrecognized symbols.

  - **L83–93:** Imports pure helper functions from `./positionsState.helpers`: `arePositionItemsShallowEqual`, `buildOpenPositionsCacheSignature`, `buildMergedPositions`, `comparePositionsNewestFirst`, `dedupePositionsById`, `findExistingPosition`, `isTerminalPositionUpdate`, `shouldClearPositionsForLoginSwitch`. These handle merging, deduplication, lookup, terminal-detection, and sorting logic used by the store's mutation methods.

  - **L95–102:** Imports active broker session management: `captureActiveBrokerSession`, `getActiveBrokerSessionIdentity`, `isActiveBrokerSessionCurrent`, `subscribeActiveBrokerSession`, and `ActiveBrokerSessionIdentity` type. These provide session capture, identity comparison, and transition subscription for cache scoping and session invalidation.

  - **L104–110:** Imports mutation barrier helpers from `./positionsMutationBarrier`: `canCommitUncoordinatedPositionsRead`, `capturePositionsMutationBarrier`, `hasProtectedPositionsMutation`, `invalidatePendingPositionsReads`. These prevent background position polls from clobbering SL/TP edits that are in flight by gating concurrent read/write operations.

  - **L112–116:** Imports burst-coalescing store subscriber helper: `installBurstCoalescedSubscribe` and `BurstCoalescedSubscribeController` type from `./storeBurstCoalescer`. This prevents mid-burst redraws when multiple rapid updates arrive in quick succession.

  - **L117:** Imports `registerMemoryPressureListener` from `../utils/memoryPressure`. Used to respond to iOS memory pressure warnings by clearing caches.

  - **L119–147:** Defines `ClosedPositionRecordDetails` type — a `Readonly` type with optional fields: `closePrice`, `profit`, `swap`, `commission`, `fee`, `dealTicket`, `orderTicket`, `closeTimeSeconds`, `accountLogin`. These are execution details supplied when recording a newly closed position locally. Each field corresponds to data that may or may not be reported by the close response from the backend. This type enables partial detail recording so the History screen can display as much information as is available.

  - **L149–239:** Defines the `PositionsState` type — the full shape of the Zustand store. Contains state fields: `positions: PositionItem[]` (open positions for Trade screen/Chart), `positionSnapshots: Record<string, PositionItem>` (per-ticket snapshots for Modify/Close screens), `knownOpenPositions: PositionItem[]` (session-retained history for synthesizing closed records), `recentlyClosedPositions: ClosedPosition[]` (locally synthesized closed positions for History), `recentlyClosedDeals: Deal[]` (locally synthesized deals), `isLoading: boolean`, `lastFetchLogin: string | null`, `hydratedLogin: string | null`, `lastError: TradingErrorFeedback | null`. Contains action methods: `setPositions`, `clearPositions`, `primePositionSnapshot`, `clearPositionSnapshot`, `recordClosedPosition`, `removePosition`, `beginOptimisticClose`, `beginOptimisticCloseBatch`, `finishOptimisticClose`, `finishOptimisticCloseBatch`, `rollbackOptimisticClose`, `applyPositionsSnapshot`, `applyPositionReconciliation`, `upsertPosition`, `hydrateCachedPositions`, `refreshPositions`. Each method has inline comments describing its UI impact and behavioral semantics.

  - **L241–243:** Defines `DEBUG_POSITIONS_STATE` — opt-in diagnostic logging flag controlled via `EXPO_PUBLIC_DEBUG_POSITIONS_STATE` environment variable. Uses `typeof process !== 'undefined'` guard for safe environment variable access in React Native.

  - **L245–246:** Defines `DEFAULT_RATE_LIMIT_BACKOFF_SECONDS = 30`. This is the fallback cooldown duration when the positions endpoint returns HTTP 429 without a `Retry-After` header.

  - **L248–249:** Declares `positionsRateLimitUntilByNamespace` — a `Map<string, number>` storing epoch millisecond timestamps until which REST refreshes are rate-limited, keyed per session namespace. This prevents hammering the backend when it's returning 429 responses.

  - **L251–252:** Defines `OPEN_POSITIONS_CACHE_PREFIX` — an alias for `OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX` used as the AsyncStorage key prefix for persisted open-position snapshots.

  - **L254–255:** Defines `OPTIMISTIC_CLOSE_SUPPRESS_MS = 60_000`. The 60-second duration during which an optimistically closed ticket is suppressed from appearing in stale poll results.

  - **L257–259:** Declares `optimisticCloseUntilByPositionId` — a `Map<string, number>` mapping position IDs to their suppression deadlines. After a close tap, this guard prevents a stale positions poll from briefly re-adding the position before backend synchronization completes.

  - **L261–283:** Defines `CachedOpenPositionsPayload` type — the JSON envelope written to AsyncStorage. Contains: `version: 2` (schema version for broker/account/sessionEpoch binding), `cacheNamespace: string`, `brokerId: string`, `accountLogin: string`, `sessionEpoch: number`, `savedAt: number` (epoch milliseconds), `positions: PositionItem[]`. Version 2 requires full binding to prevent cross-session cache poisoning.

  - **L285–304:** Defines `PositionsCacheScope` type — an immutable scope descriptor captured before reading/writing the open-positions cache. Contains: `cacheNamespace`, `brokerId`, `accountLogin`, `sessionEpoch`, `identity: ActiveBrokerSessionIdentity`, `resetGeneration: number`. The `resetGeneration` counter invalidates in-flight operations across session resets.

  - **L306–316:** Defines `PendingOpenPositionsCacheWrite` type — a `Readonly` type for queued debounced AsyncStorage write entries. Contains: `scope: PositionsCacheScope`, `positions: PositionItem[]`, `signature: string` (compact content signature to skip redundant writes).

  - **L318–319:** Declares `pendingOpenPositionsCacheWrites` — a `Map<string, PendingOpenPositionsCacheWrite>` keyed by `cacheNamespace` for pending debounced cache writes.

  - **L321–322:** Declares `latestOpenPositionsCacheSignatureByNamespace` — a `Map<string, string>` storing the last written or scheduled cache signature per `cacheNamespace` to avoid duplicate disk I/O.

  - **L324–325:** Declares `openPositionsCacheWriteTimer` — a nullable `ReturnType<typeof setTimeout>` for the active 250ms debounce timer handle for flushing queued open-position cache writes.

  - **L327–328:** Declares `positionsCacheResetGeneration` — a monotonically increasing counter bumped whenever `resetPositionsSessionState` runs. Used to invalidate stale in-flight operations.

  - **L330–333:** Declares `pendingPositionsRefreshLogins` — a `Set<string>` of account logins pending follow-up refreshes. When a refresh is already in flight, later callers (post-trade sync, Trade tab focus) queue a follow-up instead of no-opping, ensuring place-order success always lands after the in-flight fetch.

  - **L335–336:** Declares `positionsRefreshInFlightByLogin` — a `Map<string, Promise<void>>` of currently running `refreshPositions` promises keyed by normalized account login. This deduplicates concurrent refresh requests for the same account.

  - **L338–343:** Defines `logPositionsStateDiagnostic` — helper that logs informational messages only when `DEBUG_POSITIONS_STATE` is enabled. Uses variadic `console.log` arguments.

  - **L345–350:** Defines `warnPositionsStateDiagnostic` — helper that logs warning diagnostics only when `DEBUG_POSITIONS_STATE` is enabled. Uses `console.log` (not `console.warn`).

  - **L352–354:** Defines `getOpenPositionsCacheKey` — builds the AsyncStorage key for a given session `cacheNamespace` by concatenating the prefix with the URI-encoded namespace string.

  - **L356–385:** Defines `capturePositionsCacheScope` — captures the current active broker session scope if it matches the target `accountLogin`. Calls `captureActiveBrokerSession()`, returns null if no authenticated session is active. Normalizes the login, validates it matches the active session's account login, and returns a frozen `PositionsCacheScope` object binding namespace, broker, login, epoch, identity, and reset generation.

  - **L387–398:** Defines `isPositionsCacheScopeCurrent` — verifies that a previously captured `PositionsCacheScope` still matches the live broker session. Checks three conditions: `resetGeneration` matches, `cacheNamespace` matches, and `isActiveBrokerSessionCurrent(identity)` returns true. All three must pass for the scope to be considered valid.

  - **L400–418:** Defines `resolvePositionId` — extracts a trimmed string position ID from a raw DTO or PositionItem object. Returns null for primitives/nullish values. Checks common backend and frontend ticket ID property names in priority order: `ticket`, `position_ticket`, `order_ticket`, `id`. Returns the trimmed non-empty string or null.

  - **L420–423:** Defines `markPositionOptimisticallyClosing` — records a 60-second optimistic-close suppression deadline for a `positionId` by setting `optimisticCloseUntilByPositionId` to `Date.now() + OPTIMISTIC_CLOSE_SUPPRESS_MS`.

  - **L425–428:** Defines `clearPositionOptimisticallyClosing` — removes the optimistic-close suppression entry for a `positionId` (used on rollback). Calls `delete()` on the map.

  - **L430–451:** Defines `isPositionOptimisticallyClosing` — returns true if `positionId` is currently within its 60-second optimistic-close suppression window. Handles nullish IDs (returns false), looks up the deadline, and lazily evicts expired entries when `suppressUntil <= Date.now()`. This lazy eviction pattern avoids requiring explicit timer-based cleanup.

  - **L453–465:** Defines `openTimeMsCache` (a `WeakMap<object, { raw: unknown; ms: number }>`) and `parseOpenTimeMs` function. Caches parsed `openTime` millisecond timestamps per item so O(N log N) sorting during multi-order bursts allocates zero `Date` objects. Checks cache validity by comparing `cached.raw === item.openTime`, falls back to `Date.parse()` with a fallback of 0 for non-finite values. Uses `WeakMap` to avoid memory leaks by allowing garbage collection of position objects.

  - **L467–469:** Defines `sortPositionsNewestFirst` — sorts positions from newest `openTime` to oldest with deterministic ticket-ID tie-breaking via `comparePositionsNewestFirst`. Creates a new array via spread operator and uses the cached `parseOpenTimeMs` for comparison.

  - **L471–478:** Defines `withoutOptimisticallyClosingPositions` — filters out positions currently marked as optimistically closing. Preserves input identity (returns the original array reference) when nothing was removed, preventing unnecessary store updates and fan-out to subscribed screens.

  - **L480–497:** Defines `clonePositionForCache` — creates a clean, serializable copy of a `PositionItem` for caching. Converts all numeric fields through `Number()` with fallback to 0, normalizes `side` to 'sell' or 'buy', preserves string fields (`id`, `symbol`, `openTime`, `clientCreatedAt`, `clientModifiedAt`, `pnlReported`). This ensures only valid, clean data enters the cache.

  - **L499–507:** Defines `normalizeCachedPositions` — validates and normalizes an unknown array of positions before writing to or reading from AsyncStorage. Returns empty array for non-array inputs. Uses `buildMergedPositions` with `preserveMissingExisting: true` to filter terminal/malformed entries, then maps each through `clonePositionForCache`.

  - **L509–562:** Defines `flushOpenPositionsCacheWrites` — flushes all queued open-position cache writes to AsyncStorage after the 250ms debounce timer fires. Clears the timer handle, snapshots pending writes, then processes each namespace write. For empty positions: removes the AsyncStorage key entirely (with error handling that rolls back the signature cache). For non-empty positions: normalizes, builds a versioned `CachedOpenPositionsPayload` envelope (version 2, namespace, broker, login, epoch, savedAt, positions), and persists as JSON to AsyncStorage with error handling that rolls back signatures on failure.

  - **L564–594:** Defines `scheduleOpenPositionsCacheWrite` — schedules a debounced AsyncStorage write. Captures session scope, aborts if no matching session. Computes a deterministic signature and skips if identical to the last write. Records the new signature, enqueues the normalized positions payload, and coalesces into the existing 250ms timer if one is already armed (creates one if not).

  - **L596–624:** Defines `readCachedOpenPositions` — async function that reads and validates cached open positions from AsyncStorage. Parses the stored JSON envelope and verifies every identity field matches the captured scope (version 2, cacheNamespace, brokerId, accountLogin, sessionEpoch). Returns normalized positions only when scope matches, otherwise empty array. Catches errors and returns empty array with diagnostic logging.

  - **L626–635:** Defines `getRetryAfterSeconds` — extracts a numeric `Retry-After` duration in seconds from an HTTP error's headers using `parseRetryAfterSeconds`. Returns null if no `retry-after` header is present. This is used for rate-limit backoff when the backend returns HTTP 429.

  - **L637–638:** Defines `MAX_RETAINED_SESSION_POSITIONS = 500` — upper bound on retained known-open and synthesized recently-closed positions per session. Prevents unbounded memory growth.

  - **L640–650:** Defines `parsePositionOpenTimeSeconds` — parses position open/close timestamps (number or string in seconds, ms, or ISO format) into Unix seconds. For numeric timestamps: values > 4.2e10 are treated as milliseconds and divided by 1000; otherwise used as seconds directly. Handles numeric strings and ISO-8601 strings starting at line 648–650 (this function continues beyond line 650).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /positions/{login}` — referenced at L238 comment for `refreshPositions`, fetches authoritative open positions for Trade screen and Chart.
  - HTTP 429 response handling — referenced at L245–246 for rate-limit backoff, with `Retry-After` header parsing at L626–635.
  - No WebSocket event definitions in this slice (L1–650), though the store type references incremental WebSocket updates at L231.
  - No explicit timeout values defined in this slice, though debounce timing (250ms at L593) and suppression window (60s at L255) are specified.

- **Strengths:**
  - L255: The 60-second optimistic-close suppression window is a well-designed mechanism to prevent stale polls from resurrecting closed positions, with lazy eviction at L444–448 avoiding timer-based cleanup complexity.
  - L453–465: `WeakMap`-based `openTimeMsCache` is an excellent memory optimization for sorting performance — it avoids memory leaks while caching parsed timestamps.
  - L471–478: Returning the original array reference when nothing was filtered (`withoutOptimisticallyClosingPositions`) is a critical Zustand performance optimization to prevent unnecessary re-render fan-out.
  - L509–562: The debounce pattern for AsyncStorage writes (250ms) with signature-based deduplication prevents excessive disk I/O during rapid position updates.
  - L596–624: Thorough scope validation in `readCachedOpenPositions` (version, namespace, broker, login, epoch) prevents cross-session cache poisoning.
  - L330–336: The `pendingPositionsRefreshLogins` set and `positionsRefreshInFlightByLogin` map elegantly handle the race condition where multiple callers request refreshes while one is already in flight.
  - L387–398: Triple-check validation in `isPositionsCacheScopeCurrent` (reset generation, namespace, identity) provides robust session boundary enforcement.

- **Issues, Bugs & Risks:**
  - L484: `side: position.side === 'sell' ? 'sell' : 'buy'` — This forces any non-'sell' value to 'buy', which silently corrupts data if the backend ever introduces other side values (e.g., 'hold'). The fallback should be more defensive or at minimum log a warning.
  - L487: `currentPrice: Number(position.currentPrice) || Number(position.openPrice) || 0` — If `currentPrice` is legitimately 0, the `||` operator will fall through to `openPrice`. This is a subtle bug with numeric zero values.
  - L485–493: All numeric coercions use `|| 0` pattern — if a numeric field is legitimately 0 (e.g., `pnl: 0`), `Number(0) || 0` works, but `Number(undefined) || 0` vs `Number(null) || 0` may mask data quality issues silently.
  - L346–350: `warnPositionsStateDiagnostic` uses `console.log` instead of `console.warn` — this may make warnings harder to filter in development tools.
  - L528–537: When `positions.length === 0`, the code removes the AsyncStorage key but does not clear the corresponding entry in `latestOpenPositionsCacheSignatureByNamespace` before the async `.catch()` — if the `removeItem` succeeds, the signature is only cleaned up in the error path, not the success path. The signature cleanup on success is missing.
  - L640–650: The `parsePositionOpenTimeSeconds` function is truncated at line 650. The function appears incomplete in this slice, making it impossible to verify its full error handling and edge case coverage.

- **Recommended Changes & Improvements:**
  - L484: Consider adding a diagnostic warning when `position.side` is neither 'sell' nor 'buy' instead of silently defaulting to 'buy'.
  - L487: Use nullish coalescing (`??`) instead of `||` for numeric fallbacks to handle legitimate zero values: `Number(position.currentPrice) ?? Number(position.openPrice) ?? 0`.
  - L528–537: Add signature cleanup on the success path of `removeItem` to maintain consistency: `.then(() => latestOpenPositionsCacheSignatureByNamespace.delete(scope.cacheNamespace))`.
  - L346–350: Change `warnPositionsStateDiagnostic` to use `console.warn` instead of `console.log` for proper severity classification.
  - L249: Consider adding a periodic cleanup or size cap for `positionsRateLimitUntilByNamespace` to prevent unbounded growth if many session namespaces accumulate.
  - General: The file is 2165 lines total and this slice (1–650) covers only the setup, type definitions, and helper functions. The actual store creation and method implementations are not visible in this slice, so full audit requires analysis of the remaining lines.


---
<!-- chunk:m07-c021 in=10062 out=3457 verified=true -->

## `src/state/positionsState.ts` (Lines 651–1300 of 2165)

- **Purpose:** This slice of `positionsState.ts` implements the Zustand store for managing open and recently closed positions in a trading application (RTX5). It contains utility functions for position data normalization, merging, and deduplication, alongside Zustand store actions for handling optimistic UI updates when positions are closed, removed, or restored. The slice bridges backend position data (via DTOs) with the React UI's needs for immediate visual feedback and eventual consistency with server-side trade history.

- **Why We Use It:** This file provides a reactive state management layer that synchronizes live trading position data with the UI. It exists to provide instant visual feedback when trades are closed (before backend history indexing completes), handle optimistic UI updates for a smoother user experience, manage session-scoped position memory with eviction policies, and coordinate between multiple data sources (live WebSocket updates, REST polling, backend history). The Zustand pattern was chosen for its synchronous `getState()` capability (critical for React's `useSyncExternalStore`) and its lightweight bundle size compared to alternatives like Redux.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–661:** The `parsePositionOpenTimeSeconds` helper function ends here. Line 651 handles the case where `asNumber > 4.2e10` (indicating the timestamp is in milliseconds rather than seconds) by dividing by 1000. Lines 654-657 attempt to parse the `openTime` string as a Date and convert to Unix seconds. Line 660 provides a `fallbackSeconds` parameter for cases where parsing fails.

  - **L663–670:** The `mergeKnownOpenPositions` function merges new positions into the session's `knownOpenPositions` ring buffer. The early return on L668-670 handles the empty `incoming` array case efficiently without unnecessary computation.

  - **L672–690:** Fast-path optimization for single-item live updates when below the 500-entry eviction threshold. Lines 674-679 check for valid position IDs and symbols, returning `existing` early if validation fails. Lines 681-690 iterate backward through existing positions to find matches by ID, using `arePositionItemsShallowEqual` to avoid unnecessary state updates when data hasn't changed.

  - **L693–707:** The main merge logic creates a `byId` Map for deduplication. Line 694 tracks `existingAllValidAndUnique` to detect duplicate entries. Lines 697-707 seed the map with existing positions, setting `existingAllValidAndUnique = false` when duplicates or invalid entries are found.

  - **L710–741:** Lines 710-729 process incoming positions, overwriting older snapshots with newer ones and reordering by recency. Lines 718-721 skip unchanged positions when no other changes exist. Lines 731-740 enforce the 500-position retention cap, using `slice` to keep only the most recent entries.

  - **L743–756:** `findKnownPositionById` searches across `positions`, `positionSnapshots`, and `knownOpenPositions` using a chain of nullish coalescing operators. The function trims and validates the target ID, returning `undefined` for invalid inputs.

  - **L758–768:** Two number coercion utilities: `toPositiveNumberOption` (L759-762) returns only positive finite numbers, while `toFiniteNumberOption` (L765-768) accepts any finite number including zero and negatives. Both handle type coercion from strings and return `undefined` for invalid inputs.

  - **L770–857:** `buildSynthesizedClosedPosition` creates `ClosedPosition` records from known positions for immediate History screen display. Lines 779-787 validate the position and ticket. Lines 790-798 resolve prices from multiple sources (details, DTO, current price, open price). Lines 805-823 handle timestamp resolution with complex fallback logic, ensuring `closeTimeSeconds >= openTimeSeconds`. Lines 826-840 resolve financial metrics (profit, swap, commission) with fallback chains. Lines 842-857 construct the final record.

  - **L859–882:** `upsertRecentlyClosedPositions` deduplicates closed positions by ticket number. Lines 868-873 process additions first, then L875-879 merge existing entries without overwriting newer data. Line 881 enforces the 500-entry cap.

  - **L884–930:** `buildSynthesizedClosedDeal` creates synthetic deal records for the History → Deals view. Lines 891-893 validate the closed position. Lines 895-905 resolve deal and order tickets. Lines 907-910 resolve fees. Lines 912-930 construct the deal record with action mapping (L918: `buy` becomes `deal_sell` and vice versa).

  - **L932–968:** `upsertRecentlyClosedDeals` deduplicates deals by `position_ticket + entry_out` key (L946-948) or falls back to ticket number (L950). Lines 953-967 process additions and existing entries, enforcing the 500-entry cap.

  - **L970–975:** Module-level singleton state for the coalesced subscription pattern: `deferPositionsUiNotificationsDepth` (L970) for deferring updates, `positionsBurstCoalescer` (L971) for batch processing, `positionsSubscribers` (L973) Set for tracking listeners, `lastNotifiedPositionsState` (L974) for change detection, and `getPositionsStateRef` (L975) for synchronous state access.

  - **L977–988:** `flushPositionsSubscribersNow` immediately flushes pending coalesced notifications. L979 resets the coalescer, L980-981 guard against missing state, L983 checks for actual state changes using `Object.is`, and L985-987 iterate through subscribers with a copy of the Set to prevent mutation during iteration.

  - **L990–1021:** `installCoalescedPositionsSubscribe` wraps Zustand's subscribe mechanism. Lines 996-1000 set up the burst coalescer with a 750ms fallback and defer-depth checking. Lines 1002-1020 override the subscribe method to track listeners in `positionsSubscribers` and manage unsubscription cleanup.

  - **L1023–1036:** Zustand store creation with initial state: empty `positions` array, empty `positionSnapshots` object, empty `knownOpenPositions` and closed arrays, and null loading/error states.

  - **L1037–1046:** `setPositions` action replaces the open positions list, deduplicates by ID, filters optimistic-close positions, and schedules cache writes. L1040 resolves account login from multiple sources. L1044 merges into `knownOpenPositions`.

  - **L1048–1060:** `clearPositions` resets all position state to initial values, useful for logout or session reset.

  - **L1062–1070:** `primePositionSnapshot` caches a position copy for immediate rendering in Modify/Close screens, also updating `knownOpenPositions`.

  - **L1072–1083:** `clearPositionSnapshot` removes individual or all primed snapshots. L1075-1077 handle the case where `positionId` is undefined (clear all).

  - **L1085–1102:** `recordClosedPosition` synthesizes closed position and deal records for immediate History display. L1089 resolves account login, L1090-1091 build synthesized records, L1094 merges into known positions, L1095-1100 upsert closed records with fallback to existing state.

  - **L1104–1144:** `removePosition` removes a position from the list, synthesizes closed records if needed, and flushes subscribers immediately (L1143). L1110-1112 checks for optimistic-close status, L1114-1118 detect already-recorded tickets.

  - **L1146–1150:** `beginOptimisticClose` marks a position as optimistically closing (60s suppression) and removes it immediately from the UI.

  - **L1152–1211:** `beginOptimisticCloseBatch` atomically closes multiple positions in a single Zustand update for Close All/Close in Profit/Close in Loss operations. Lines 1157-1162 collect and mark closed IDs, L1164-1209 process the batch with synthesized records and deals, L1210 flushes subscribers.

  - **L1213–1217:** `finishOptimisticClose` refreshes the suppression window and removes the position after close confirmation.

  - **L1219–1255:** `finishOptimisticCloseBatch` processes batch close confirmations, skipping `set()` entirely when all tickets were already removed (L1233-1235).

  - **L1257–1288:** `rollbackOptimisticClose` restores a position when the close request fails. Lines 1259 clears suppression, L1261-1264 restore sorted positions, L1266-1267 schedule cache writes, L1277-1284 filter out synthesized closed records and deals.

  - **L1290–1300:** `applyPositionsSnapshot` begins merging incoming DTOs into the store. Lines 1293-1295 filter out optimistically-closing positions, L1297-1299 build merged positions using `buildMergedPositions`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - None in this slice (this is a client-side state management file; backend API calls occur in other files)

- **Strengths:**
  - L668-670, L674-691: Excellent fast-path optimizations for single-item updates avoid unnecessary Map allocations and array clones
  - L684, L718: Shallow equality checks prevent redundant state updates
  - L738-740, L881, L967: Consistent 500-entry eviction policy prevents memory bloat
  - L790-798, L826-840: Robust fallback chains for data resolution handle multiple data source formats
  - L985: Copying the subscriber Set before iteration prevents mutation bugs during notification delivery
  - L1024-1025: Zustand store with custom subscription install pattern enables synchronous state access
  - L1143, L1210, L1254, L1287: Immediate flush calls ensure critical UI updates (position removals) render instantly
  - L1114-1118: Duplicate detection prevents redundant closed position entries
  - L1233-1235: Early return optimization in batch finish prevents unnecessary state updates

- **Issues, Bugs & Risks:**
  - L651: Magic number `4.2e10` for millisecond timestamp detection could be fragile; a comment explaining the rationale would improve maintainability
  - L674: The single-item fast-path checks `existing.length < MAX_RETAINED_SESSION_POSITIONS` but doesn't account for concurrent modifications during async operations
  - L694: `existingAllValidAndUnique` logic is complex and the variable name suggests it tracks validity AND uniqueness, but it only becomes false on duplicates—this could confuse future maintainers
  - L800: `!priceOpen || !priceClose` uses falsy check which would reject valid price of 0; should use explicit `=== undefined` check
  - L811-813: `parsePositionOpenTimeSeconds` is called with `0` as fallback for close time, but the function expects seconds—this could create timestamp confusion
  - L918: Action mapping assumes `buy` → `deal_sell` and `sell` → `deal_buy`, but this semantic relationship isn't documented and could be wrong depending on MT4/MT5 conventions
  - L946-948: Deal deduplication key uses `pos:${posTicket}:out` format but this convention isn't enforced elsewhere in the codebase
  - L970: Module-level mutable singleton state (`deferPositionsUiNotificationsDepth`) could cause issues if multiple store instances exist or during hot module replacement
  - L1005: Setting `lastNotifiedPositionsState` when `positionsSubscribers.size === 0` before adding the new listener could cause missed change detection
  - L1110-1112: Only synthesizes closed records for positions that were marked as optimistically closing—positions removed via other paths may not get synthesized closed records
  - L1268: `rolledBackTicket` computed but only used in L1277, L1280—could be computed later to avoid unnecessary work when rollback fails validation

- **Recommended Changes & Improvements:**
  1. **L651:** Add a constant with documentation: `const MILLISECOND_TIMESTAMP_THRESHOLD = 4.2e10; // Timestamps > 4.2e10 are in milliseconds, not seconds`
  2. **L800:** Change to explicit undefined check: `if (priceOpen === undefined || priceClose === undefined)` instead of falsy check
  3. **L811-813:** Add validation to ensure fallback timestamp is sensible: use `nowSeconds` instead of `0` for better default behavior
  4. **L918:** Add documentation explaining the MT4/MT5 deal action semantics: `// In MT4/5: closing a buy position creates a deal_sell, and vice versa`
  5. **L970-975:** Consider encapsulating these module-level variables in a class or using WeakMap to avoid hot-reload issues and enable multiple store instances
  6. **L1005:** Move the `lastNotifiedPositionsState` assignment after `positionsSubscribers.add(trackedListener)` to ensure proper initialization order
  7. **General:** Add unit tests covering the edge cases: zero prices, duplicate tickets, empty arrays, and timestamp boundary conditions (especially around the 4.2e10 threshold)
  8. **L1110-1112:** Add logging when positions are removed without being synthesized to debug cases where closed positions don't appear in History
  9. **General:** Add TypeScript strict null checks and consider using branded types for Position IDs, tickets, and timestamps to prevent type confusion bugs
  10. **Performance:** Consider memoizing the `arePositionItemsShallowEqual` comparison if it's called frequently in hot paths, or add performance monitoring to identify bottlenecks


---
<!-- chunk:m07-c022 in=9872 out=4649 verified=true -->

## `src/state/positionsState.ts` (Lines 1301–1950 of 2165)

- **Purpose:** This file is a Zustand store (or custom store) that manages open positions, recently closed positions, and synthesized deal records for a trading terminal mobile application (RTX5). It handles position reconciliation from both authoritative batch snapshots and incremental WebSocket events, synthesizes closed-position records from terminal DTOs, manages optimistic closing markers, hydrates from AsyncStorage cache, and coordinates concurrent refresh operations with rate-limiting and account-switch protection.

- **Why We Use It:** This state layer is the single source of truth for the Trade screen's position list and the History screen's deal records. It exists to decouple live WebSocket position updates, optimistic trade placements (client-side position IDs), broker REST polling, and AsyncStorage persistence into a unified state machine. Callers include the Trade tab UI (rendering position rows), the History/Deals tab (rendering closed deals), and the order execution coordinator (which calls `upsertPosition` for optimistic adds and `applyPositionReconciliation` for post-trade state corrections).

- **Line-by-Line & Comment Walkthrough:**

  - **L1301–1306:** Constructs `terminalPositionIds` as a `Set` of position IDs derived from DTOs that are terminal (closed). It filters `incomingDtos` through `isTerminalPositionUpdate`, maps each to a resolved position ID, then filters out null/empty IDs using a type guard `(id): id is string => Boolean(id)`. This ensures only valid, non-null terminal position IDs are collected for removal processing.

  - **L1308:** Determines `isAuthoritative` — if `options?.preserveMissingExisting` is NOT `true`, the incoming DTO set is treated as an authoritative (complete) snapshot, meaning positions absent from the new set should be considered removed.

  - **L1309:** Builds `nextPositionIds` as a set of stringified IDs from `nextPositions` (the new batch of positions being set).

  - **L1310–1318:** Initializes `removedPositionIds` from `terminalPositionIds`. If `isAuthoritative`, iterates all current `state.positions` and adds any whose ID is NOT in `nextPositionIds` — these are positions that existed before but are gone from the authoritative snapshot (removed without a terminal DTO, e.g., server-side deletion).

  - **L1320–1324:** Iterates `removedPositionIds` and deletes any ID that is marked as "optimistically closing" (`isPositionOptimisticallyClosing`). This prevents the store from removing a position that the user is in the middle of closing via the UI (the optimistic close marker defers actual removal until confirmation).

  - **L1326–1333:** If any positions were removed, invalidates multiple TanStack Query cache roots: `positionHistory`, `accountDeals`, `deals`, and `accountSummary`. This forces downstream query consumers to re-fetch fresh data after position state changes.

  - **L1335:** Computes `nextLogin` using a fallback chain: `accountLogin` parameter → `state.lastFetchLogin` → `state.hydratedLogin` → `resolveTradingLoginString()`. This ensures a login is always available for synthesized records even if the caller doesn't explicitly pass one.

  - **L1336–1341:** Computes `loginChanged` by calling `shouldClearPositionsForLoginSwitch` comparing the previous login (`state.lastFetchLogin ?? state.hydratedLogin`) against the new `nextLogin`. If no `nextLogin` resolves, `loginChanged` is `false`.

  - **L1343–1346:** Initializes arrays for `synthesizedClosed` and `synthesizedDeals`. If `loginChanged` is false AND positions were removed, iterates `removedPositionIds` to synthesize closed-position records for each removed position.

  - **L1347–1348:** For each removed position ID, finds the existing known position via `findKnownPositionById` and finds a matching incoming DTO by checking if the DTO's resolved position ID matches the removed ID.

  - **L1393–1408:** `applyPositionReconciliation` action — reconciles a single ticket's state. Validates `targetId` is non-empty (L1397–1399), checks if the target is optimistically closing and returns early if so (L1401–1403), and ensures the DTO's resolved position ID matches the target ID to prevent cross-ticket writes (L1405–1408). The comment at L1406 states: "The coordinator must never let one ticket write another ticket."

  - **L1410–1412:** Finds the index of the existing position matching `targetId` by comparing stringified IDs.

  - **L1414–1418:** Computes `nextLogin` using the same fallback chain as the batch reconciliation.

  - **L1420–1472:** If the DTO is missing or is a terminal position update: checks for a primed snapshot for `targetId` (L1421–1424). If neither existing position nor primed snapshot exists, returns login-only state updates (L1426–1432). Otherwise, filters out the target position, schedules cache write if the position existed (L1438–1446), invalidates query roots for history/deals/summary, synthesizes a closed record and deal from the known position, and returns updated state with the position removed, snapshot cleared, and closed records upserted (L1448–1471).

  - **L1474–1497:** For non-terminal DTOs: maps the DTO to an item via `mapPositionToItem` with `preserveMissingProtection: false`, validates the reconciled item's ID matches target and isn't an UNKNOWN_POSITION_SYMBOL (L1481–1486), replaces or appends the item in `nextPositions` (L1488–1493), deduplicates and sorts by newest first (L1495–1497).

  - **L1499–1508:** Schedules cache write with `normalizedPositions`, merges into `knownOpenPositions`, and returns updated state with login fields and null error.

  - **L1510–1515:** `upsertPosition` action — handles incremental inserts/updates from WebSocket events or optimistic trades. Sets `shouldDeferUiNotify` if the DTO is NOT terminal, incrementing `deferPositionsUiNotificationsDepth` to batch UI notifications.

  - **L1517–1518:** Wrapped in `try/finally` to ensure depth counter is decremented.

  - **L1519–1521:** If the DTO's position ID is optimistically closing, returns empty state (no-op) — prevents WebSocket updates from overwriting an in-flight optimistic close.

  - **L1523–1524:** Computes `accountLogin` from fallback chain. Then checks if the DTO is a terminal update.

  - **L1524–1568:** Terminal update branch: marks the terminal ID as optimistically closing (L1526), invalidates pending reads (L1527), invalidates query roots for history/deals/summary with comment at L1529–1532 explaining this lets terminal tickets clear awaiting chart SL/TP drafts (L1533–1538). Finds the existing position; if none, returns empty (L1540–1543). Filters out the position, schedules cache write, synthesizes closed record and deal, returns state with position removed, snapshot cleared, and closed records upserted (L1545–1567).

  - **L1570–1608:** Non-terminal branch: finds existing position, maps DTO to item. Checks if volume/side/openPrice/sl/tp changed to decide whether to invalidate pending reads (L1572–1575). Rejects unknown symbols for new positions (L1577–1579). Extracts `clientCreatedAt` from source DTO with type checking (L1581–1585). Lines 1587–1609 handle convergence marker logic: preserves broker-confirmed `openTime` when `clientCreatedAt` exists and position already exists, carries forward existing `clientCreatedAt` when not provided in incoming DTO (to prevent stale empty REST reads from blinking the row — comment at L1603–1605), or deletes it if no source exists.

  - **L1611–1612:** Copies `clientModifiedAt` from existing item to new item.

  - **L1613–1643:** Computes next positions array, merges `knownOpenPositions`. Performs shallow-equality check: if position exists at index, is the same reference, and `arePositionItemsShallowEqual` returns true, AND no other fields changed (knownOpenPositions, lastFetchLogin, hydratedLogin), returns empty state (no re-render) (L1618–1642). Otherwise returns only changed fields using conditional spread (L1632–1642).

  - **L1645–1663:** If position doesn't exist, unshifts (prepends) the new item; if exists at index, replaces in-place. Computes `canSkipResort` optimization: if the item already exists, is the same reference, and has the same `openTime`, the sort can be skipped (L1653–1657). Otherwise deduplicates and sorts by `comparePositionsNewestFirst` using parsed open-time milliseconds (L1659–1663).

  - **L1665–1682:** Computes `cacheSignificantChanged` by checking all cache-relevant fields (symbol, side, volume, openPrice, swap, commission, openTime, sl, tp, pnlReported, clientCreatedAt, clientModifiedAt). Only schedules cache write if a cache-significant field changed (L1680–1682).

  - **L1684–1695:** Returns final state with `positions: sortedPositions` and conditionally spread `knownOpenPositions`, `lastFetchLogin`, and `hydratedLogin` only if they changed.

  - **L1697–1701:** `finally` block decrements `deferPositionsUiNotificationsDepth` if `shouldDeferUiNotify` was set.

  - **L1704–1726:** `hydrateCachedPositions` action — hydrates open positions from AsyncStorage for a given `accountLogin`. Validates non-empty normalized login (L1706–1709), captures cache scope (L1711–1714), checks active login against requested login to prevent hydrating wrong account's rows (L1718–1721), and short-circuits if state already shows both `hydratedLogin` and `lastFetchLogin` matching the requested login (L1723–1726).

  - **L1728–1731:** Reads cached positions from AsyncStorage via `readCachedOpenPositions(cacheScope)`, then checks if the cache scope is still current (account hasn't switched during the async read).

  - **L1733–1776:** `set()` callback: re-checks scope currency and active login after async return (L1736–1742), checks if already hydrated (L1744–1746). Computes `loginChanged` to decide whether to replace or merge positions (L1748–1751). Sanitizes positions by removing optimistically-closing ones (L1757). Comment at L1759–1762 explains the merge strategy: same account merges cache + memory, account switch replaces to avoid showing stale trades. Returns full state reset for login changes or merge for same-account hydration (L1763–1775).

  - **L1779–1802:** `refreshPositions` action — fetches authoritative positions from broker REST API with concurrent call coalescing. Checks `positionsRefreshInFlightByLogin` map; if another refresh is in-flight for the same login, adds to `pendingPositionsRefreshLogins` set, awaits the existing promise, then re-invokes itself if the pending flag wasn't consumed by the in-flight's finally block (L1786–1802). Comment explains: post-trade callers need a follow-up pass after the in-flight response because the broker commit may have raced.

  - **L1804–1812:** Captures cache scope for the normalized login; if no matching active broker session, emits a diagnostic warning and returns early (L1806–1811).

  - **L1814–1819:** `runRefresh` inner function: skips background REST polling while market orders are actively in flight (`hasProtectedPositionsMutation()`), deferring to the coalesced order reconciliation coordinator (L1815–1818).

  - **L1821–1855:** Rate-limit check: if `positionsRateLimitUntilByNamespace` for the cache namespace is in the future, checks if the current login differs from the active login. If so, reads cached positions as a fallback (for account-switch display), applies deduplication or replacement based on login change, and returns early (L1822–1855). This prevents hammering the API while still showing cached data for the Trade screen.

  - **L1857–1886:** Sets `isLoading: true` and clears positions/snapshots/closed records for login switches. Comment at L1864–1865 explains: "Drop old-account positions immediately so the chart never keeps drawing stale trades while a new account fetch is in flight."

  - **L1888–1908:** If hydrated login doesn't match the requested login, reads cached positions as a pre-fill before the API call returns. This ensures the Trade screen shows something while waiting for the network response.

  - **L1910–1937:** Tries to parse `normalizedLogin` as integer; if NaN, sets error state and returns (L1916–1929). If protected mutation is in progress, sets `isLoading: false` and returns (L1931–1937).

  - **L1939–1950:** Captures mutation barrier snapshot, ensures account summary is synced, then calls `positionsApi.getPositions(login)` with contract v3 comment at L1944–1945: "GET /positions/{login} returns ALL open positions; no limit/offset paging (the old limit=50 default hid positions)." After the API call, checks scope currency before processing results.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `positionsApi.getPositions(login)` — REST API call to fetch all open positions for a given numeric login. Contract v3: returns ALL open positions without limit/offset paging.
  - `getAccountSummary(normalizedLogin)` — Referenced as a dependency sync call (fire-and-forget with `.catch(() => undefined)`).
  - No explicit URL strings, HTTP methods, or WebSocket event names are visible in this slice; they are abstracted behind `positionsApi` and `appQueryClient`.
  - Query root invalidations target: `positionHistory`, `accountDeals`, `deals`, `accountSummary`.

- **Strengths:**
  - **L1308, L1311–1318:** Authoritative vs. non-authoritative reconciliation pattern prevents accidental position removal in partial-update scenarios.
  - **L1320–1324:** Optimistic closing marker prevents race conditions where a user-initiated close conflicts with server-side position removal.
  - **L1405–1408:** Cross-ticket write protection (`resolvePositionId(dto) !== targetId` check) is a strong invariant preventing one ticket's data from corrupting another.
  - **L1512–1515, L1697–1701:** Depth-counted deferral of UI notifications (`deferPositionsUiNotificationsDepth`) batches multiple rapid WebSocket updates without spamming re-renders.
  - **L1618–1643:** Shallow-equality short-circuit avoids unnecessary re-renders when incoming data matches existing state.
  - **L1653–1663:** `canSkipResort` optimization avoids expensive sort operations for in-place updates that don't change sort order.
  - **L1716–1721, L1734–1742:** Double-guard pattern (before and after async) prevents stale hydration from wrong accounts.
  - **L1786–1802:** Coalescing pattern with pending queue prevents duplicate concurrent API calls for the same login.

- **Issues, Bugs & Risks:**
  - **L1301–1391 (garbled segment):** The source text between lines 1301 and 1391 appears to contain corrupted or interleaved content from a different file (references to `synthesizedClosed`, `closedDeal`, `synthesizedDeals`, `positionSnapshots`, `recentlyClosedPositions`, line numbers like 1357, 1360, 1362, 1364, 1371, 1376, 1382, 1384). This looks like a file concatenation error or extraction artifact rather than actual source code. If this is real production code, it represents a critical merge conflict or file corruption issue.
  - **L1514:** `deferPositionsUiNotificationsDepth` is a module-level mutable variable. If `upsertPosition` is called concurrently (e.g., from multiple async paths), the increment/decrement could race, though Zustand's synchronous `set()` mitigates this within a single JS thread.
  - **L1540–1543:** If `findExistingPosition` returns null for a terminal DTO, the method returns `{}` silently — no logging or diagnostic is emitted, making debugging missing positions difficult.
  - **L1572–1575:** The condition `!existing || existing.volume !== newItem.volume || ...` triggers `invalidatePendingPositionsReads()` for many field changes but doesn't log which field changed, reducing debuggability.
  - **L1786–1802:** The re-entrant `get().refreshPositions(normalizedLogin)` call at L1801 could theoretically create an infinite loop if the pending flag logic has a bug — the guard at L1793 (`pendingPositionsRefreshLogins.has(normalizedLogin)`) must be perfectly maintained.
  - **L1832:** `shouldClearPositionsForLoginSwitch` is called 4 times in the rate-limit fallback path (L1832, 1836, 1841, 1844) with the same arguments — this is redundant computation that could be cached in a local variable.
  - **L1866–1883:** Similarly, `shouldClearPositionsForLoginSwitch` is called 6 times with the same arguments in the main loading state setup — excessive redundancy.
  - **L1915–1916:** `parseInt(normalizedLogin, 10)` could fail silently for edge cases like leading zeros or whitespace that survive the initial `trim()` but aren't valid integers — the `Number.isNaN` check handles this but the error message could be more specific about what constitutes an "invalid" login format.

- **Recommended Changes & Improvements:**
  - **L1301–1391 region:** Investigate the garbled/interleaved content — this appears to be a file extraction error that needs to be resolved before it can be properly audited.
  - **L1540–1543:** Add a diagnostic log (e.g., `warnPositionsStateDiagnostic`) when a terminal DTO arrives for a position that doesn't exist in state, to aid debugging of missing position scenarios.
  - **L1832, L1866–1883:** Cache the result of `shouldClearPositionsForLoginSwitch(latestState.lastFetchLogin, normalizedLogin)` in a local variable to avoid redundant computation across multiple property assignments.
  - **L1786–1802:** Add a maximum re-entrancy counter or depth guard to the coalescing logic to prevent theoretical infinite loops under pathological conditions.
  - **General:** Consider extracting the `synthesizedClosed`/`synthesizedDeals` logic into a dedicated helper function or module to reduce the cognitive complexity of this already large store file.


---
<!-- chunk:m07-c023 in=4046 out=2756 verified=true -->

## `src/state/positionsState.ts` (Lines 1951–2165 of 2165)

- **Purpose:** This is the final segment of the `positionsState.ts` module, which implements a Zustand-based state management layer for open trading positions. It handles: (1) defensive response shape normalization for positions data from the backend, (2) state merging with optimistic-close awareness, (3) error classification and rate-limit backoff, (4) refresh flight deduplication, (5) full session reset cleanup, (6) automatic broker-session-transition handling, and (7) memory-pressure-triggered cache trimming. This is production-grade mobile app code designed for a trading terminal (RTX5) where reliability of position data is critical.

- **Why We Use It:** Trading applications must never display stale or incorrect position data. This module acts as the canonical Zustand store for open positions, mediating between backend REST responses, local optimistic UI updates, persistence caching, and session lifecycle events. The defensive normalization and coalescing patterns exist because the mobile app must gracefully handle varying API response shapes, rate-limiting, and mid-flight session changes on an unreliable mobile network.

- **Line-by-Line & Comment Walkthrough:**

  - **L1951–1958:** A guard check `canCommitUncoordinatedPositionsRead(mutationBarrierSnapshot)` prevents a positions poll from committing stale data if a "Modify Position" coordinator is actively performing a PUT/reconciliation. The inline comment (L1952–1955) explains that overlapping polls must never roll back the eligible snapshot. If the guard fails, it sets `isLoading: false` and returns early, silently dropping the stale response.

  - **L1960–1991:** Defensive response shape normalization. The code handles multiple possible backend response formats: a bare array (L1961–1962), a wrapped object with `.data` (L1965–1966), `.positions` (L1967–1968), `.items` (L1969–1970), `.result` (L1971–1972), a fallback `Object.values().find(Array.isArray)` (L1974–1976), a single-position object with `.ticket` or `.id` (L1977–1978), and finally objects whose first value has a `.ticket` property (L1981–1982). If none match, it defaults to an empty array and logs a diagnostic warning (L1990). This multi-path normalization is necessary because different backend endpoints or versions may return different response envelopes.

  - **L1993–1998:** A diagnostic log recording the number of fetched open positions for the given login. This aids debugging production position sync issues.

  - **L2000–2038:** The Zustand `set()` call using a functional updater pattern `(latestState) => {...}`. First, it checks `isPositionsCacheScopeCurrent(cacheScope)` (L2001) to bail out if the cache scope has become stale (e.g., login changed mid-request). Then it merges new positions with existing state using `buildMergedPositions` and filters out optimistically-closed positions via `withoutOptimisticallyClosingPositions` (L2005–2007). It computes `disappearedOpenPositions` (L2010–2012) — positions that existed before but are no longer in the fresh data — and synthesizes "closed" positions and deals from them (L2014–2019). It schedules a cache write (L2021) and returns updated state with merged positions, known open positions, recently closed positions/deals, and cleared errors (L2023–2037).

  - **L2039–2059:** The `catch` block handles errors. It first checks cache scope currency (L2040–2042). It classifies the trading error with `classifyTradingError` (L2044). If the error is a rate-limit, it computes the retry-after duration using the feedback's `retryAfterSeconds`, falling back to `getRetryAfterSeconds(e)` and then a default (L2046–2047), and stores the rate-limit deadline in `positionsRateLimitUntilByNamespace` (L2048–2051). Non-rate-limit errors are logged as warnings (L2053). The error feedback is set in state (L2056–2059).

  - **L2060–2066:** A `finally` block that ensures `isLoading` is cleared even after early returns or exceptions. The inline comment (L2061–2062) explains that the scope can flip mid-request (session handoff), so this cleanup prevents a stuck loading indicator. It only clears if the current login matches `normalizedLogin` (L2063).

  - **L2069–2083:** The refresh "flight" deduplication logic. The `runRefresh()` promise is stored in `positionsRefreshInFlightByLogin` keyed by login. In the `.finally()`, it removes the flight from the in-flight map (L2070–2072) and checks if a pending refresh was queued for the same login (L2074–2077), re-triggering it. The flight is registered (L2080) and awaited (L2081). The closing `}));` at L2083 closes the Zustand store definition.

  - **L2085–2089:** JSDoc comment explaining `resetPositionsSessionState`: it cancels deferred cache work and removes all position data from the prior broker session. It notes that already-started storage operations are harmless because they are namespaced and cannot re-hydrate.

  - **L2090–2094:** The reset function body. It increments `positionsCacheResetGeneration` (L2092) to invalidate in-flight operations, resets the burst coalescer (L2093), and resets the UI notification depth counter (L2094).

  - **L2096–2100:** Cancels any pending debounced AsyncStorage flush timer (`openPositionsCacheWriteTimer`) by clearing the timeout and nullifying the reference.

  - **L2102–2108:** Clears all module-level tracking maps/sets: `pendingOpenPositionsCacheWrites`, `latestOpenPositionsCacheSignatureByNamespace`, `pendingPositionsRefreshLogins`, `positionsRefreshInFlightByLogin`, `positionsRateLimitUntilByNamespace`, and `optimisticCloseUntilByPositionId`. This ensures no stale state persists across session boundaries.

  - **L2110–2121:** Resets the Zustand store to its initial empty state via `usePositionsState.setState()`, clearing positions, snapshots, known open positions, recently closed positions/deals, loading flag, fetch login, hydrated login, and error.

  - **L2124–2129:** A subscription to `subscribeActiveBrokerSession` that automatically calls `resetPositionsSessionState()` whenever a `transition` event fires. This ensures position state is always clean when the broker session changes (e.g., login/logout, broker switch).

  - **L2131–2132:** Comment explaining the memory pressure handler: it trims historical snapshots and cached closed-trade data under memory pressure or backgrounding, while preserving all currently open positions.

  - **L2133–2164:** The memory pressure listener. It computes a `maxRecentClosed` limit based on the pressure reason (30 for `memoryWarning`, 80 otherwise) (L2134). Inside `setState`, it builds an `openIds` set from current positions (L2136), checks for stale snapshots not in open positions (L2138), excess known-open positions (L2139), excess recently-closed positions (L2140), and excess recent deals (L2141). If no trimming is needed, it returns state unchanged (L2143–2144). Otherwise, it filters snapshots to only open positions (L2147–2151), trims known-open positions to match current positions if excess (L2155), and slices recently-closed positions and deals to `maxRecentClosed` (L2156–2161).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None explicitly in this slice — the actual fetch call happens earlier in the file. However, this slice handles the response contract defensively, accepting: bare `Position[]`, `{ data: Position[] }`, `{ positions: Position[] }`, `{ items: Position[] }`, `{ result: Position[] }`, single `Position` with `.ticket`/`.id`, or objects whose values have `.ticket`. The response shape is not fixed, indicating the backend may vary response envelopes.

- **Strengths:**
  - **Defensive response normalization (L1960–1991):** Handles 7+ response shapes gracefully, making the app resilient to backend API versioning inconsistencies.
  - **Race condition protection (L1951–1958, L2001–2003, L2060–2066):** Multiple layers of stale-scope guards prevent data corruption from overlapping requests or mid-flight session changes.
  - **Rate-limit backoff (L2044–2051):** Properly extracts and stores rate-limit metadata, preventing aggressive re-fetching after 429 responses.
  - **Flight deduplication (L2069–2083):** Prevents redundant concurrent refreshes and queues a follow-up refresh if one was requested while another was in-flight.
  - **Comprehensive session reset (L2090–2121):** Clears all module-level state, preventing memory leaks and stale data across session boundaries.
  - **Memory pressure awareness (L2133–2164):** Proactively trims cache data under memory pressure, which is critical for mobile devices with limited RAM.

- **Issues, Bugs & Risks:**
  - **L1964, L1974:** Use of `as any` casts bypasses TypeScript type safety. While pragmatic for handling unknown response shapes, this could mask actual type mismatches if the backend contract changes further.
  - **L2009:** `String(position.id)` assumes `id` exists and is coercible to string. If a position has an undefined `id`, this produces the string `"undefined"`, which could cause incorrect merge behavior.
  - **L2070:** The identity check `positionsRefreshInFlightByLogin.get(normalizedLogin) === flight` is important for correctness but fragile if `flight` is recreated — though the pattern looks correct here.
  - **L2076:** `void get().refreshPositions(normalizedLogin)` re-triggers a refresh recursively without any guard against infinite recursion if `pendingPositionsRefreshLogins` keeps getting re-populated. However, the deletion on L2075 before the recursive call mitigates this.
  - **L2139:** The threshold `state.positions.length + 20` is a magic number. If `knownOpenPositions` grows beyond this, it's replaced entirely with `state.positions` (L2155), which could lose useful historical data that should be preserved differently.
  - **L2048–2051:** Rate-limit backoff uses `Date.now()` which is susceptible to clock skew on mobile devices. If the device clock jumps, the backoff window could be incorrect.

- **Recommended Changes & Improvements:**
  - Add a unit test for each response shape branch in L1960–1991 to ensure future API changes are caught.
  - Consider replacing `as any` casts with a proper discriminated union type or a Zod/yup schema for response validation.
  - Document the magic number `20` on L2139 with a named constant and explain the rationale.
  - Add a guard or comment explaining why the recursive re-refresh on L2076 cannot create an infinite loop (e.g., document that `pendingPositionsRefreshLogins` is a Set so re-insertion requires explicit re-population).
  - Consider using `performance.now()` or a monotonic clock for rate-limit backoff to avoid clock-skew issues on mobile.


---
<!-- chunk:m07-c024 in=8364 out=3008 verified=true -->

## `src/state/priceAlertMetadataStore.ts` (Lines 1–570 of 570)

---

- **Purpose:** This file implements a session-scoped persistence and runtime state management store for Price Alert metadata parity in the RTX5 mobile trading application. It manages extended alert metadata, client-only time alerts (using negative IDs to distinguish from server-side alerts), per-alert enable/disable states, expiry tracking, multi-iteration trigger overrides, and automatic pruning of stale server alert metadata. The store uses Zustand for state management with AsyncStorage persistence and in-memory fallback for test environments.

- **Why We Use It:** This store exists to achieve desktop parity for price alerts by persisting extended metadata that the server doesn't store. It enables client-side time-based alerts, custom enable/disable toggles, expiry management, and re-arm functionality that enhance the user experience beyond what basic server-side alerts provide. The namespace-based bucketing allows per-scope isolation, and the fallback storage mechanism ensures the app works in both native React Native and Node.js testing environments.

---

- **Line-by-Line & Comment Walkthrough:**

- **L1–10:** Header comment block describing the file's purpose: session-scoped persistence for price alert metadata, supporting extended metadata (source, action, sound, expiresAt, timeoutSec, maxIterations), client-only time alerts with negative IDs, per-alert enable/disable, expiry tracking, multi-iteration triggers, automatic stale metadata pruning, and safe AsyncStorage loading with memory fallback for tests.

- **L12–19:** Imports: Zustand's `create` for state management, and various types/utilities from the PriceAlertsScreen feature module: `ALERT_METADATA_STORAGE_KEY_PREFIX`, `normalizeAlertExtendedMetadata`, `AlertExtendedMetadata`, `AlertTriggeredOverride`, and `ClientTimeAlert`.

- **L21–27:** Interface `ScopedAlertParityBucket` defining the structure: `metadataById` (Record mapping alert IDs to extended metadata), `timeAlerts` (array of client time alerts), `disabledIds` (disabled alert IDs), `expiredIds` (expired alert IDs), and `triggeredOverrides` (Record mapping IDs to trigger override objects).

- **L29–35:** `EMPTY_ALERT_PARITY_BUCKET` constant: a default empty bucket with empty objects/arrays for all fields, used as a fallback when buckets don't exist.

- **L37–41:** `AlertParityStorageAdapter` interface: defines the storage abstraction with three async methods: `getItem`, `setItem`, and `removeItem`, all using Promise-based APIs.

- **L43–52:** Memory fallback storage implementation: `memoryFallbackMap` is a Map<string, string> for in-memory key-value storage. `fallbackMemoryStorage` implements the adapter interface using this map, providing null for missing keys, setting values directly, and deleting keys.

- **L54–55:** Module-level variables: `customStorageOverride` for test injection, `cachedNativeStorage` for memoizing the resolved storage adapter (undefined = not resolved, null = native unavailable, object = cached adapter).

- **L57–82:** `resolveStorageAdapter()` function: resolves the storage adapter with priority: custom override > cached native > memory fallback. Uses `require()` for dynamic module loading of AsyncStorage with try-catch fallback for Node/headless environments. Validates the candidate has all three required methods before caching it.

- **L84–86:** `getAlertMetadataStorageKey()` function: generates a namespaced storage key by concatenating the constant prefix with an encoded cache namespace.

- **L88–92:** `asPlainRecord()` utility: safely converts unknown values to plain records, returning empty object for non-objects or arrays.

- **L94–104:** `normalizeIdArray()` function: normalizes an unknown value to an array of valid IDs: must be an array, each item must be a safe integer (non-zero), and uses a Set to deduplicate.

- **L106–138:** `normalizeTimeAlerts()` function: validates and normalizes client time alerts: checks for valid non-negative IDs, deduplicates via Set, requires finite positive targetTimeMs, trims and uppercases symbol, normalizes message/triggered/triggeredAt/created_at fields, and truncates timestamps to integers.

- **L140–164:** `normalizeTriggeredOverrides()` function: validates triggered override entries: requires safe integer IDs (non-zero) and finite positive triggeredAt, defaults lastTriggeredAt to triggeredAt if invalid, defaults triggerPrice to 0, defaults iterationCount to 1, and defaults completed to true.

- **L166–191:** `normalizeScopedAlertParityBucket()` function: normalizes a complete bucket: parses metadataById with safe integer IDs, normalizes timeAlerts, ensures time alerts have corresponding metadata entries (with source: 'time'), and normalizes disabledIds, expiredIds, and triggeredOverrides.

- **L193–197:** `PriceAlertMetadataStoreState` interface: defines the Zustand store state: `buckets` (Record of namespaced buckets), `hydratedNamespaces` (boolean flags for loaded namespaces), and `rearmRevisions` (counter for re-arm events).

- **L199–203:** `usePriceAlertMetadataStore` Zustand store creation: initializes with empty objects for buckets, hydratedNamespaces, and rearmRevisions.

- **L205–206:** Module-level tracking variables: `hydrationInFlight` (Map of namespace to Promise for deduplication), `dirtyNamespaces` (Set of namespaces with pending changes).

- **L208–213:** `persistBucket()` function: saves a bucket to storage using the resolved adapter, catching and ignoring errors (void return).

- **L215–217:** `getBucket()` function: retrieves a bucket from the store, returning EMPTY_ALERT_PARITY_BUCKET if not found.

- **L219–245:** `updateBucket()` function: updates a bucket using a updater function, returns the new bucket. Uses `setState` to merge the updated bucket into the state. Marks the namespace as dirty and persists to storage if changes occurred.

- **L247–296:** `hydrateAlertMetadataScope()` function: async function to load a namespace's bucket from storage. Deduplicates concurrent hydration requests via `hydrationInFlight` map. Parses JSON, normalizes the bucket, and merges with existing data if namespace was previously marked dirty. Handles parse errors by removing corrupted storage and marking namespace as hydrated. Cleans up the in-flight map in the finally block.

- **L298–314:** `setAlertExtendedMetadata()` function: sets extended metadata for an alert, normalizes the metadata, and filters out the alert from disabledIds and expiredIds (effectively re-enabling it).

- **L316–321:** `getAlertExtendedMetadata()` function: retrieves extended metadata for an alert ID from the bucket.

- **L323–329:** `CreateClientTimeAlertInput` interface: defines input for creating time alerts: optional symbol, optional message, required targetTimeMs, required metadata, optional nowMs (defaults to Date.now()).

- **L331–368:** `createClientTimeAlert()` function: creates a new client time alert with a negative ID (min existing negative ID minus 1, or -1 if none exist). Sets condition to 'above', price to 0, created_at to floor(nowMs/1000), and triggers to false. Also adds corresponding metadata to metadataById.

- **L370–385:** `deleteAlertMetadata()` function: deletes metadata for an alert ID, removing from metadataById, triggeredOverrides, and filtering from disabledIds/expiredIds. Also removes timeAlert if the ID is negative (client-local).

- **L387–417:** `toggleAlertEnabledState()` function: toggles an alert's enabled state. If the alert has a completed trigger override, it re-enables by deleting the override and clearing time alert trigger state. Otherwise, toggles the disabled state.

- **L419–440:** `rearmAlertState()` function: re-arms an alert by deleting its trigger override, clearing disabled/expired states, and resetting time alert triggered state if applicable. Also increments a rearm revision counter for the namespace.

- **L442–498:** `recordAlertEvaluationUpdates()` function: records evaluation updates including triggered alerts, expired IDs, and unexpired IDs. Updates triggeredOverrides, filters/updates timeAlerts for client alerts, and uses a Set to track expired state changes.

- **L500–558:** `pruneServerAlertMetadata()` function: prunes metadata/runtime entries for server alerts (positive IDs) that are no longer in the active list. Only runs after namespace hydration completes. Preserves negative client-local IDs. Updates metadataById, triggeredOverrides, disabledIds, and expiredIds.

- **L560–562:** `setPriceAlertMetadataStorageForTests()` function: allows tests to inject a custom storage adapter by setting `customStorageOverride`.

- **L564–569:** `resetPriceAlertMetadataStoreForTests()` function: resets the store and all tracking variables for test isolation by clearing the memory map, in-flight map, dirty namespaces, and resetting Zustand state.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **GET /api/v2/alerts** (mentioned in L502 comment): Server endpoint that returns active alerts; this store prunes metadata for IDs not present in this response.
  - **POST /api/v2/alerts** (mentioned in L6 comment): Server endpoint for creating alerts; client-only time alerts with negative IDs are never sent to this endpoint.

---

- **Strengths:**
  - **L57–82:** Robust storage resolution with three-tier fallback (custom override > native > memory) enables testing without mocking.
  - **L94–104:** Strict validation with deduplication prevents duplicate alert IDs and invalid entries.
  - **L106–138:** Comprehensive time alert validation ensures data integrity (negative IDs, finite targetTimeMs, trimmed symbols).
  - **L205–206, L250–251:** Hydration deduplication via `hydrationInFlight` prevents race conditions during concurrent hydration requests.
  - **L509–511:** Prune-after-hydrate guard prevents data loss from premature pruning.
  - **L184–190:** Normalization ensures time alerts always have corresponding metadata entries.
  - **L343–344:** Negative ID generation strategy (`minId - 1`) ensures unique client-local IDs without collisions with server IDs.

---

- **Issues, Bugs & Risks:**
  - **L199–203:** Global singleton pattern may cause issues in multi-instance scenarios or testing isolation if not properly reset.
  - **L212:** Fire-and-forget persistence (`void storage.setItem(...)`) silently ignores errors, which could mask persistent failures.
  - **L257–283:** JSON parse errors are caught but only logged to console; corrupted data is silently discarded without user notification.
  - **L267–277:** Complex merge logic during hydration could lead to unexpected behavior if dirty namespaces have conflicting data.
  - **L284–288:** On parse failure, the store removes corrupted data but doesn't notify the caller or provide recovery options.
  - **L387–417:** `toggleAlertEnabledState` has complex branching logic that could be error-prone; the return value semantics (enabled vs. the inverse) may confuse callers.
  - **L442–498:** `recordAlertEvaluationUpdates` mutates multiple state fields simultaneously without atomicity guarantees in concurrent scenarios.
  - **L504–558:** Pruning logic is complex and could inadvertently remove valid data if the activeServerIds list is incomplete or stale.
  - **Missing:** No versioning or migration strategy for schema changes to the persisted bucket structure.
  - **Missing:** No maximum size limits on buckets, which could grow unbounded over time.
  - **L63–66:** Dynamic `require()` may not work correctly with all bundlers (e.g., Metro, Rollup) without explicit configuration.

---

- **Recommended Changes & Improvements:**
  1. **Add schema versioning:** Include a version field in the bucket structure and implement migration logic for backward compatibility.
  2. **Implement persistence error handling:** Add error callbacks or event emitters for persistence failures instead of silently ignoring them.
  3. **Add bucket size limits:** Implement maximum entry counts per bucket with LRU eviction to prevent unbounded growth.
  4. **Simplify toggle logic:** Refactor `toggleAlertEnabledState` into clearer, more testable branching logic with explicit state machine transitions.
  5. **Add persistence retry logic:** Implement exponential backoff for failed persistence operations with a maximum retry limit.
  6. **Improve test isolation:** Document and enforce the requirement to call `resetPriceAlertMetadataStoreForTests()` in test setup/teardown.
  7. **Add type guards:** Use TypeScript type guards instead of runtime checks where possible for better compile-time safety.
  8. **Document namespace lifecycle:** Clarify when namespaces should be created, hydrated, and pruned to prevent data leaks.
  9. **Add observability:** Implement logging/tracing for hydration, persistence, and pruning operations to aid debugging.
  10. **Consider Zustand middleware:** Evaluate using Zustand's persist middleware or devtools for better state management patterns.


---
<!-- chunk:m07-c025 in=9217 out=6717 verified=true -->

## `src/state/providers/AppProviders.tsx` (Lines 1–494 of 494)

- **Purpose:** Configures the global TanStack React Query client (`appQueryClient`) with memory-aware retry logic, stale time, garbage collection, and a custom scheduler for iOS scroll/Android keyboard deferral. Wraps the entire application in root providers: `GestureHandlerRootView`, `SafeAreaProvider`, `AndroidKeyboardInsetHost`, and `QueryClientProvider`. Manages native lifecycle bindings (AppState ↔ focusManager), network reachability (NetInfo ↔ onlineManager), memory pressure trimming, background cache cleanup, and foreground idle sweeps.

- **Why We Use It:** This is the application bootstrap layer. It centralizes query retry policy (preventing duplicate trade orders via mutation retry=0), binds native lifecycle signals to React Query's focus/online managers to avoid thundering-herd refetches, and implements a deferred notification scheduler that batches query observer callbacks during iOS scroll deceleration and Android keyboard glides to prevent Fabric ShadowTree mid-commit stutters. All screens and session utilities consume the singleton `appQueryClient`.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L34:** File header comment block. Documents the three core responsibilities: smart query retry logic (`getQueryErrorStatus`, `shouldRetryQuery`), global query cache configuration (`appQueryClient`), and native lifecycle binding (`useEffect` in `AppProviders`). Explains the UI layout stack: `GestureHandlerRootView` → `SafeAreaProvider` → `QueryClientProvider` with `PendingOrderEventBanner` overlay.

  - **L36–L37:** Imports `focusManager`, `notifyManager`, `onlineManager`, `QueryClient`, and `QueryClientProvider` from `@tanstack/react-query`. These provide the focus/online coordination, notification scheduling, cache client class, and React context provider for server state management.

  - **L39–L40:** Imports `PropsWithChildren` type for the wrapper component signature and `useEffect` for lifecycle setup.

  - **L42–L43:** Imports `AppState` for foreground/background detection and `Platform` for runtime OS identification (`'ios'`, `'android'`, `'web'`).

  - **L45–L46:** Imports `NetInfo` from `@react-native-community/netinfo` to listen for network reachability changes so offline devices pause query retry storms.

  - **L48–L49:** Imports `GestureHandlerRootView` from `react-native-gesture-handler`. This is the root native view required for gesture coordination (swipeable rows, bottom sheets, drawers, `FastPressable` buttons).

  - **L51–L52:** Imports `SafeAreaProvider` and `initialWindowMetrics` from `react-native-safe-area-context`. Supplies device notch, status-bar, and home-indicator insets synchronously before the first frame paints, preventing header/bottom-tab layout jumps at startup.

  - **L54–L55:** Imports `bindNativeQueryFocus` from `./nativeQueryFocus`. This helper syncs React Native `AppState` transitions with React Query's `focusManager` to pause polling in background and resume in foreground.

  - **L57–L58:** Imports `bindNativeInteractionLifecycle` from `../../utils/interactionLifecycle`. Resets stuck UI touch/press states when the app blurs, backgrounds, or resumes (e.g., interrupted touch gestures recover on foreground return).

  - **L59–L65:** Imports timed fetch utilities: `abortAllInFlightTimedFetches`, `isAbortOrLifecycleSuspensionError`, `isTimedFetchBackgroundSuspended`, `isTimedFetchOtaReloadQuiesced`, `setTimedFetchBackgroundSuspended`. These manage timed fetch abort/suspend/quiesce logic for background suspension and OTA reload scenarios.

  - **L66:** Imports `abortInFlightGatewayLatencyProbe` from `../connectionLatency`. Cancels in-flight gateway latency probes during background transitions.

  - **L67:** Imports `abortInFlightSuperAdminLogoFetches` from `../../api/superAdminBrokerLogos`. Cancels superadmin logo fetches during background transitions.

  - **L68:** Imports `abortStartupIoPrewarmFetch` from `../../utils/startupIoPrewarm`. Cancels startup I/O prewarm fetches during background transitions.

  - **L69:** Imports `clearEconomicCalendarCache` from `../../api/economicCalendar`. Clears economic calendar cache on memory warning events.

  - **L70:** Imports `candleMemoryCache` from `../../domain/candles/stream/candleMemoryCache`. Provides candle memory cache trimming during foreground idle sweeps.

  - **L71:** Imports `dispatchMemoryPressureTrim` and `MemoryPressureReason` type from `../../utils/memoryPressure`. Dispatches memory pressure trim events to other subsystems.

  - **L73–L74:** Imports `PendingOrderEventBanner` from `../../ui/components/PendingOrderEventBanner`. This floating banner shows triggered/cancelled pending order notifications as a tap-to-dismiss overlay.

  - **L76–L77:** Imports `AndroidKeyboardInsetHost` from `../../ui/components/AndroidKeyboardInsetHost`. Provides smooth frame-by-frame Android IME inset synchronization (replaces legacy 1-frame adjustResize snap).

  - **L78:** Imports `deferUntilAndroidKeyboardGlideSettled` from `../../ui/components/androidKeyboardGlideState`. Defers query observer notifications during active Android keyboard open/close glides.

  - **L79:** Imports `isIosScrollPaused` and `subscribeIosScrollPause` from `../../utils/iosScrollPauseState`. Detects active iOS scroll deceleration to defer query notifications.

  - **L81–L84:** Comment block explaining the deferred notification scheduler design. On Android and iOS, query observer notifications are deferred during active keyboard glides and iOS scroll deceleration so background REST polls (positions, orders, account, candles) never trigger mid-scroll or mid-glide Fabric ShadowTree commits.

  - **L85:** `MAX_PENDING_IOS_SCROLL_QUERY_CALLBACKS = 128`. Hard upper bound on deferred callback queue size to prevent unbounded memory growth during prolonged scroll.

  - **L86:** `IOS_SCROLL_QUERY_FLUSH_BATCH_SIZE = 12`. Number of callbacks drained per flush batch to spread work across frames.

  - **L87:** `let resetPendingIosScrollQueryCallbacks = () => {}`. Module-level placeholder for the reset function, conditionally reassigned inside the platform guard block (L89–L213).

  - **L89:** `if (Platform.OS === 'android' || Platform.OS === 'ios')`. Platform guard: only mobile platforms need deferred query notification scheduling. Web uses TanStack's built-in browser visibility handling.

  - **L90:** `const pendingIosScrollQueryCallbacks = new Set<() => void>()`. Set-based queue of deferred callback functions. Set semantics ensure O(1) duplicate detection and deletion.

  - **L91:** `let iosScrollQueryUnsubscribe: (() => void) | null = null`. Unsubscribe handle for the iOS scroll pause subscription, initialized lazily on first deferral.

  - **L92:** `let flushBatchTimer: ReturnType<typeof setTimeout> | null = null`. Timeout handle for the flush batch scheduler (used when `requestAnimationFrame` is unavailable).

  - **L93:** `let flushBatchRaf: number | null = null`. Animation frame handle for the flush batch scheduler (used when `requestAnimationFrame` is available).

  - **L95–L106:** `clearFlushBatchTimer` function. Clears both the timeout (`flushBatchTimer`) and animation frame (`flushBatchRaf`) handles. The `typeof cancelAnimationFrame === 'function'` guard (L101) handles environments where rAF is not available (e.g., certain test runners or non-browser React Native contexts).

  - **L108–L118:** `scheduleNextQueryBatchFrame` function. Guards against double-scheduling with `if (flushBatchRaf !== null || flushBatchTimer !== null) return` (L109). Uses `requestAnimationFrame` when available (L110–L114) to drain the next batch on the next display frame; falls back to `setTimeout(fn, 16)` (L116) for 60Hz-equivalent scheduling in non-rAF environments.

  - **L120–L146:** `drainNextIosScrollQueryBatch` function. Resets both timer handles (L121–L122). Early return if queue is empty or scroll is still paused (L123–L125). Drains up to `IOS_SCROLL_QUERY_FLUSH_BATCH_SIZE` callbacks into a local `batch` array (L126–L133), breaking early at the batch size limit. Executes each callback with try/catch isolation (L134–L140) so one observer error doesn't prevent remaining callbacks from flushing. Schedules another frame if more callbacks remain and scroll is not paused (L141–L145) to yield display frames between chunks.

  - **L148–L160:** `flushIosScrollQueryCallbacks` function. Early return if queue is empty or scroll is still paused (L149–L151). Schedules a staggered flush 24ms behind live-quote row commits (L152–L159) to keep scroll-end settle smooth across 60/120Hz frames.

  - **L162–L169:** `resetPendingIosScrollQueryCallbacks` assignment. Clears the flush batch timer, clears the pending callback set, and unsubscribes from the iOS scroll pause listener (L165–L168) to fully reset the deferral system.

  - **L171–L212:** `notifyManager.setScheduler` callback. This is the custom TanStack notification scheduler. L172–L174: Defers callback if Android keyboard glide is active. L175–L209: If iOS scroll is paused, enqueues callback into `pendingIosScrollQueryCallbacks` with overflow handling (L177–L198): if queue is saturated (≥128), drains oldest batch via `setTimeout(fn, 0)` to prevent unbounded growth. L199: Adds callback to pending set. L200–L208: Lazily subscribes to iOS scroll pause state; when scroll unpauses, unsubscribes and triggers flush. L211: Non-scroll, non-keyboard path uses `setTimeout(callback, 0)` for standard deferred execution.

  - **L213:** Closing brace of the platform guard block.

  - **L215–L244:** `getQueryErrorStatus` function. Pure logic helper extracting HTTP status codes from unknown error objects. L218–L220: Returns `undefined` for null/undefined/primitive errors. L223: Casts error as `Record<string, unknown>`. L226–L228: Checks direct `.status` number (used by `ApiError`). L231–L233: Checks alternative `.statusCode` number (used by some transports). L236–L240: Checks nested `.response.status` (used by wrapped HTTP clients). L243: Returns `undefined` if no recognizable status found.

  - **L246–L267:** `shouldRetryQuery` function. Pure retry logic helper. L249–L255: Returns `false` for aborted/lifecycle-suspended/background-suspended/OTA-quiesced errors (prevents retry storms during suspension). L258: Extracts HTTP status via `getQueryErrorStatus`. L261–L263: Returns `false` for permanent 4xx errors (400, 401, 403, 404, etc.) except 408 (Timeout) and 429 (Rate Limit) which are retryable. L266: Returns `true` only on first failure (`failureCount < 1`), allowing at most one retry for transient/5xx errors.

  - **L269–L295:** `appQueryClient` singleton export. Configures default query options: `staleTime: 5_000` (L274) keeps data fresh for 5s for quick tab switches; `gcTime: 3 * 60_000` (L278) retains unused cache entries for 3 minutes before garbage collection; `retry: shouldRetryQuery` (L281) uses the status-aware retry logic; `refetchOnWindowFocus: false` (L286), `refetchOnReconnect: false` (L287), `refetchIntervalInBackground: false` (L288) disable automatic refetches to prevent thundering-herd storms and rely on `foregroundSessionRecovery` as the single coordinated resume path. Mutations config (L290–L293): `retry: 0` prevents auto-retry of mutations (orders, closes) to prevent duplicate executions.

  - **L297–L298:** `AppProviders` component signature accepting `PropsWithChildren`. This is the root provider component wrapping the entire app tree.

  - **L300–L478:** `useEffect` with empty dependency array `[]`. Runs once on mount to bind all native lifecycle listeners.

  - **L303:** `bindNativeInteractionLifecycle(Platform.OS, AppState)`. Restores UI touch ownership first (on AppState change or Android blur/focus) before query polling resumes. Returns unbind function stored as `unbindInteractions`.

  - **L306:** `bindNativeQueryFocus(Platform.OS, AppState, focusManager)`. Connects native foreground/background transitions to React Query's `focusManager`. Returns unbind function stored as `unbindQueryFocus`.

  - **L308–L337:** Network reachability binding block. L311: Only binds on non-web platforms. L312–L316: Uses closure flag `disposedOnline` to guard against late events. L313–L332: Sets event listener that subscribes to `NetInfo.addEventListener` and also calls `NetInfo.fetch()` immediately (L319) to sync initial state. L316, L322: Checks `state.isConnected && state.isInternetReachable !== false` to determine online status. L325–L327: Catches initial fetch failures to keep default online state. L328–L331: Cleanup function sets `disposedOnline = true` and unsubscribes. L333–L336: `unbindOnlineManager` function for web platforms (no-op) or cleanup reference.

  - **L339–L352:** `isHeavyMemoryQueryHead` helper function. Returns `true` for query keys with heavy memory footprint: `candles`, `deals`, `accountDeals`, `positionHistory`, `ordersByLogin`, `accountOrders`, `equityHistory`, `transactions`, `history`, `orders`, `market`, `instrument`, `alerts`. Used for memory pressure trimming.

  - **L354–L384:** `trimInactiveQueryCaches` function. Removes inactive queries matching heavy memory predicates (L356–L376) with try/catch to prevent throws (L377–L379). Clears economic calendar cache on `memoryWarning` reason (L380–L382). Dispatches memory pressure trim event (L383).

  - **L386–L392:** iOS memory warning subscription. Listens for `AppState` `memoryWarning` event and calls `trimInactiveQueryCaches('memoryWarning')` to shed inactive caches when OS raises memory warning, reducing Jetsam termination risk.

  - **L394–L397:** Initial background network gate sync. Sets `setTimedFetchBackgroundSuspended(true)` immediately on mount if app is already in background state.

  - **L399–L417:** Background trim subscription. On `'background'` state (L405): suspends timed fetches, aborts gateway latency probe, superadmin logo fetches, startup I/O prewarm, all in-flight timed fetches, cancels all queries, and trims inactive caches (L406–L412). On `'active'` state (L413–L414): unsuspends timed fetches.

  - **L419–L451:** Foreground idle sweep logic. L423–L429: `stopForegroundIdleSweep` clears the interval. L430–L451: `startForegroundIdleSweep` sets an interval (90s) that removes inactive stale heavy queries (>90s old, zero active observers) and trims candle memory cache to recent 6 symbols (L446). Guards against non-active state (L433–L436) and uses try/catch (L438, L447–L449) for best-effort housekeeping.

  - **L453–L455:** Initial foreground idle sweep start. Starts the idle sweep only if on non-web platform and app is currently active.

  - **L457–L465:** Idle sweep state subscription. Starts idle sweep on `'active'` state, stops it on any other state transition.

  - **L467–L477:** Cleanup function. Unbinds interactions, query focus, online manager; removes memory warning subscription, background trim subscription, idle sweep state subscription; stops foreground idle sweep; resets pending iOS scroll query callbacks.

  - **L480–L492:** JSX return. Renders `GestureHandlerRootView` with `flex: 1` for full-screen gesture recognition (L482). Inside, `SafeAreaProvider` with `initialWindowMetrics` for immediate notch/status-bar insets (L484). Inside, `AndroidKeyboardInsetHost` for smooth Android IME inset sync (L486). Inside, `QueryClientProvider` with `appQueryClient` and renders `children` plus `PendingOrderEventBanner` overlay (L488).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file configures query client behavior and lifecycle bindings but does not define or consume specific backend endpoints directly.

- **Strengths:**
  - **L85–L213:** Sophisticated deferred notification scheduler with bounded queue (128 max), batch draining (12 per frame), and overflow handling prevents memory growth and thundering-herd refetches during iOS scroll and Android keyboard glides.
  - **L246–L267:** Status-aware retry logic correctly distinguishes permanent 4xx errors (no retry) from transient 408/429 and 5xx errors (one retry), preventing wasteful retries on auth failures.
  - **L274–L288:** Conservative cache settings (5s stale, 3min gc, no auto-refetch) reduce unnecessary network traffic and rely on explicit `foregroundSessionRecovery` for coordinated resume.
  - **L292:** Mutation retry=0 prevents duplicate trade order execution, critical for financial applications.
  - **L339–L384:** Memory pressure trimming targets specific heavy query types (candles, deals, orders) rather than blanket clearing, preserving critical data while shedding non-essential caches.
  - **L419–L465:** Foreground idle sweep with 90s staleness cutoff and candle cache trimming keeps long sessions flat in RAM without impacting latency.
  - **L467–L477:** Comprehensive cleanup function prevents memory leaks from unbound listeners and lingering timers.

- **Issues, Bugs & Risks:**
  - **L87:** `resetPendingIosScrollQueryCallbacks` is assigned conditionally inside the platform guard block (L89–L213). If the platform is neither `android` nor `ios`, this remains the initial no-op function. This is correct but fragile — if a new platform is added without updating this guard, the reset function will silently be a no-op.
  - **L90–L91:** `pendingIosScrollQueryCallbacks` and `iosScrollQueryUnsubscribe` are module-level variables. In test environments or HMR scenarios, these may not reset properly between test runs, causing cross-test contamination.
  - **L171–L212:** The custom scheduler overrides TanStack's default notification scheduling globally. If other parts of the app expect standard scheduler behavior (e.g., synchronous callbacks in tests), this may cause unexpected timing issues.
  - **L303–L306:** `bindNativeInteractionLifecycle` and `bindNativeQueryFocus` are called synchronously in `useEffect`. If these functions perform expensive synchronous work, they could block the initial render. (However, based on naming, they likely only register listeners.)
  - **L310–L337:** The `unbindOnlineManager` function is defined inside the `useEffect` closure but assigned conditionally (L311). If `Platform.OS === 'web'`, it remains the initial no-op function (L310). This is correct but the pattern is fragile for future platform additions.
  - **L388–L392:** Memory warning subscription only runs on iOS (`Platform.OS === 'ios'`). Android memory pressure is not handled here, though Android typically has more aggressive background process killing rather than memory warnings.
  - **L423–L451:** The foreground idle sweep uses `setInterval` with 90s period. If the component unmounts and remounts frequently (e.g., during navigation), multiple intervals could be created. However, the cleanup function (L468–L477) should prevent this.

- **Recommended Changes & Improvements:**
  - Add explicit comments explaining why `resetPendingIosScrollQueryCallbacks` is conditionally assigned and document the expected behavior for unknown platforms.
  - Consider extracting the deferred notification scheduler into a separate module (e.g., `src/state/providers/queryScheduler.ts`) to improve testability and allow mocking in unit tests.
  - Add type guards or assertions to validate that `Platform.OS` values are within expected set (`'ios'`, `'android'`, `'web'`) to catch configuration errors early.
  - Document the relationship between `foregroundSessionRecovery` and the disabled auto-refetch settings (L286–L288) to clarify the coordinated resume strategy.
  - Consider adding telemetry/logging to the memory pressure trimming logic (L354–L384) to track how often heavy queries are trimmed and whether the thresholds are appropriate.

---

## `src/state/providers/nativeQueryFocus.ts` (Lines 1–90 of 90)

- **Purpose:** Pure logical bridge connecting React Native's `AppState` lifecycle (`'active'`, `'background'`, `'inactive'`, `'unknown'`) to TanStack React Query's `focusManager`. Controls when queries are considered "focused" (active) or "unfocused" (backgrounded) to pause/resume polling and retry timers.

- **Why We Use It:** This module is critical for preventing backgrounded apps from continuing to poll server endpoints, which drains battery and wastes network resources. It's consumed by `AppProviders.tsx` (L306) during app initialization to bind native lifecycle events to TanStack's focus state. The platform-specific logic (iOS vs Android vs web) is necessary because each platform has different lifecycle semantics.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L20:** File header comment block. Documents three core behaviors: (1) Web bypass — returns no-op cleanup on web to let TanStack's built-in browser `visibilitychange` listener work; (2) Native focus sync — marks focused only when `AppState` is `'active'`, unfocused when `'background'` or `'inactive'`; (3) Safe startup & disposal — ignores transient `null`/`'unknown'` states to prevent false pauses during boot.

  - **L22–L29:** Type definitions for `NativeAppState`. L24: `currentState: string | null` represents the current lifecycle state, which can be `'active'`, `'background'`, `'inactive'`, `'unknown'`, or `null` during boot. L28: `addEventListener` method signature subscribes to `'change'` events and returns a handle with `.remove()` method. These types are framework-agnostic for unit testability.

  - **L31–L35:** Type definition for `QueryFocusManager`. L34: `setFocused` method accepts optional boolean parameter to set or clear the manual focus state. This is the TanStack Query API contract.

  - **L37–L47:** Function signature for `bindNativeQueryFocus`. Parameters: `platform: string` (runtime OS identifier), `appState: NativeAppState` (native state source), `manager: QueryFocusManager` (TanStack focus manager). Returns `() => void` cleanup function.

  - **L48–L49:** Web bypass logic. `if (platform === 'web') return () => {};` immediately returns a no-op cleanup function on web platforms, allowing TanStack's built-in browser visibility listener to remain authoritative.

  - **L51–L52:** Disposal guard flag. `let disposed = false;` prevents late/queued native events from mutating focus state after cleanup.

  - **L54–L67:** `updateFocus` function. L55: Accepts `state: string | null` parameter. L58: Early return if `disposed` is true, `state` is falsy (null/empty), or `state === 'unknown'` to avoid false focus changes during boot. L63: iOS-specific logic — ignores `'inactive'` state (transitions for alerts, Face ID, Control Center, notification banners) to prevent focus storms when these transient overlays dismiss. L66: Platform-specific focus logic — iOS focuses unless `state !== 'background'` (ignores `'inactive'`); Android focuses only when `state === 'active'` (treats `'inactive'` as unfocused).

  - **L69–L70:** Native subscription. `const subscription = appState.addEventListener('change', updateFocus);` subscribes to subsequent native `AppState` transitions.

  - **L72–L73:** Initial state sync. `updateFocus(appState.currentState);` synchronizes with the current state immediately on mount (e.g., if app launched in background).

  - **L75–L88:** Cleanup function return. L76–L78: Idempotent guard — returns early if already disposed. L80–L81: Sets `disposed = true` before removing subscription to make in-flight callbacks no-ops. L83–L84: Removes native `AppState` listener. L86–L87: Calls `manager.setFocused(undefined)` to release the native override when provider is replaced/disposed.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module only manages focus state, not network requests.

- **Strengths:**
  - **L22–L35:** Framework-agnostic type definitions (`NativeAppState`, `QueryFocusManager`) enable unit testing without mocking React Native internals.
  - **L48–L49:** Clean web bypass allows TanStack's built-in browser visibility handling to work without interference.
  - **L58:** Proper handling of transient `null`/`'unknown'` states prevents false focus changes during app boot.
  - **L60–L63:** iOS-specific `'inactive'` handling is well-documented and correctly prevents focus storms from transient overlays (Face ID, alerts, Control Center).
  - **L66:** Platform-specific logic correctly accounts for different lifecycle semantics (iOS vs Android).
  - **L76–L87:** Idempotent cleanup with disposal guard prevents memory leaks and ensures in-flight callbacks become no-ops.

- **Issues, Bugs & Risks:**
  - **L23–L29:** The `NativeAppState` type uses `string | null` for `currentState` and `string` for the listener callback parameter. This is intentionally loose for framework-agnostic testing, but it means TypeScript won't catch invalid state values at compile time.
  - **L58:** The condition `!state` will also return early for empty string `''`, which is unlikely but theoretically possible. This is probably correct behavior (empty string is not a valid state), but the intent could be clearer.
  - **L63:** The iOS `'inactive'` filtering is specific to iOS lifecycle semantics. If Apple changes lifecycle behavior in future iOS versions, this logic may become outdated.
  - **L66:** The ternary operator `platform === 'ios' ? state !== 'background' : state === 'active'` is correct but complex. The difference between iOS and Android focus logic could be clearer with explicit branching.
  - **L87:** Calling `manager.setFocused(undefined)` on cleanup assumes TanStack's API contract allows `undefined` to clear the focus state. This is correct per TanStack docs, but the dependency is implicit.

- **Recommended Changes & Improvements:**
  - Add JSDoc comments explaining the expected `state` values (`'active'`, `'background'`, `'inactive'`, `'unknown'`, `null`) and their platform-specific meanings.
  - Consider adding a comment explaining why iOS and Android have different focus logic (iOS treats `'inactive'` as focused, Android treats `'inactive'` as unfocused).
  - Add unit tests covering all state transitions (`null` → `'active'`, `'active'` → `'inactive'` on iOS, `'inactive'` → `'background'` on Android, etc.) to validate the logic.
  - Document the relationship between this module and `AppProviders.tsx` to clarify the initialization order and cleanup sequence.
  - Consider extracting the platform-specific focus logic into separate functions (e.g., `updateIosFocus`, `updateAndroidFocus`) for clarity and testability.


---
<!-- chunk:m07-c026 in=4625 out=4261 verified=true -->

## `src/state/publicBrokerContext.ts` (Lines 1–130 of 130)

- **Purpose:**  
  This file manages the **unauthenticated (guest) public broker routing context** (`PublicBrokerContext`) and provides an abortable `publicBrokerFetch` helper for anonymous market data requests—such as instrument catalog browsing, snapshot queries, candlestick data, and public configuration. It is a core component of RTX5’s public/guest market access layer, enabling safe, generation-aware, and abortable HTTP requests against broker endpoints selected from a directory.

- **Why We Use It:**  
  - **Guest isolation:** Ensures that unauthenticated users only access publicly permitted broker endpoints, avoiding credential leaks or unauthorized data access.
  - **Abortability & generation tracking:** Prevents stale in-flight requests from corrupting UI state when broker context changes rapidly (e.g., switching between broker options in guest mode).
  - **Extensible endpoint abstraction:** Supports both standard and "extended" API origins, enabling modular backend routing logic per broker.
  - **Consumers:** Likely used by UI components and data hooks (`usePublicBrokerData`, `useCandles`, etc.) that dynamically fetch guest-accessible market data.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** Header documentation. Explains the file’s purpose: managing guest broker context and providing the `publicBrokerFetch` helper. Notes that it handles anonymous requests for catalogs, snapshots, candles, and public config. Key functions: `createPublicBrokerContext`, `setPublicBrokerContext`, and `publicBrokerFetch`. Mentions that `'bridge'` protocol is rejected for guest access.
  - **L23–24:** Import `resolveBrokerEndpointSet`, `normalizeBrokerHttpsUrl`, `ensureBrokerRestApiBase` from `../api/brokerRouting`. These utilities resolve and validate broker endpoint sets and normalize HTTPS URLs.
  - **L26–27:** Import type `BrokerServiceDiscovery` from `../api/brokerRouting`. This type represents a broker directory record used for service discovery.
  - **L29–30:** Import `timedFetch` from `../utils/apiLatency`. This is a wrapper around `fetch` that records API latency telemetry and enforces timeouts.
  - **L32–39:** Define `PublicBrokerContext` as a frozen, readonly type with fields: `brokerId`, `name`, `apiBase`, `extendedApiBase`, `feedWsBase`, `candleWsBase`, `feedStatusUrl`, `feedBrokerId`, `protocolMode`, `configVersion`, `generation`, `cacheNamespace`, and `endpoints`. The `endpoints` field is extracted from `resolveBrokerEndpointSet`'s return type, ensuring type safety.
  - **L41–45:** Define `PublicBrokerRecord` as a type combining `BrokerServiceDiscovery` with optional fields: `broker_name`, `extended_api_url`, `extended_api_origin`, `feed_broker_id`, `protocol_mode`. This is the input shape for context creation.
  - **L47–51:** Module-level mutable state: `generation` (counter incremented on broker switch), `current` (active `PublicBrokerContext` or `null`).
  - **L53–54:** `listeners`: `Set<() => void>` for subscribers notified when `current` changes.
  - **L56–57:** `requests`: `Set<AbortController>` tracking in-flight `publicBrokerFetch` requests for abortability.
  - **L59–62:** `createPublicBrokerContext(record)`: Validates broker directory record via `resolveBrokerEndpointSet`. Throws if validation fails.
  - **L63:** `if (!result.ok) throw new Error(result.message);` — Propagates validation errors from endpoint resolution.
  - **L64:** `const endpoints = result.endpoints;` — Extracts validated endpoints from the result.
  - **L66–68:** Normalize `extended_api_url` or `extended_api_origin` (falling back to `endpoints.apiBase`). `extendedApiBase` is set to the normalized URL or fallback. Throws if invalid.
  - **L70–73:** Validate `protocol_mode`: Only `'gateway-v2'` and `'bridge'` are allowed, but `'bridge'` is explicitly rejected for guest access (throws error).
  - **L75–77:** Derive WebSocket protocol: `ws:` for `http:`, `wss:` otherwise. Used to construct `candleWsBase`.
  - **L79–85:** Return frozen `PublicBrokerContext` with `generation + 1`, `cacheNamespace` using `brokerId` and `generation`, and `protocolMode: 'gateway-v2'`.
  - **L88–93:** `setPublicBrokerContext(record)`: Creates new context (or `null`), aborts all in-flight requests, increments `generation`, updates `current`, notifies subscribers.
  - **L95–96:** `getPublicBrokerContext()`: Returns current context or `null`.
  - **L98–100:** `requirePublicBrokerContext()`: Throws if no context selected; returns current context.
  - **L103–104:** `isPublicBrokerContextCurrent(context)`: Returns `true` if context matches current.
  - **L106–108:** `subscribePublicBrokerContext(listener)`: Adds listener to `listeners`, returns unsubscribe function.
  - **L111–129:** `publicBrokerFetch(path, signal, extended)`: Async function for unauthenticated `GET` requests. Wires `AbortController` to external `signal` and internal `requests` set. Selects base URL based on path and `extended` flag. Uses `timedFetch` with `X-Broker-ID` header. Rejects if context changes mid-flight. Cleans up controller on exit.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**  
  - **Endpoints:** Derived from `endpoints.apiBase`, `endpoints.feedWsBase`, `endpoints.feedStatusUrl`, `endpoints.servicesDomain`, and optional `extended_api_url`.
  - **Paths:** `path` parameter in `publicBrokerFetch` (e.g., `/api/...`, `/candles/...`).
  - **Methods:** `GET` only.
  - **Headers:** `Accept: application/json`, `X-Broker-ID: context.brokerId`.
  - **Timeouts:** `0` for `/candles/` or `/api/v1/candles`, else `10000`ms.
  - **Response:** Returns `Response` object.
  - **Protocols:** Rejects `'bridge'` protocol for guest access.

- **Strengths:**  
  - **Abortability:** L57, L114–116, L128: Uses `AbortController` to cancel in-flight requests on context change or external signal.
  - **Generation tracking:** L84, L91: Ensures stale requests are rejected via `isPublicBrokerContextCurrent` check (L127).
  - **Type safety:** L38: Uses `Extract<...>` to ensure `endpoints` type matches `resolveBrokerEndpointSet` output.
  - **Validation:** L62–63, L69, L72–73: Validates broker record before context creation.
  - **Telemetry:** L124: Uses `timedFetch` with labels and timeouts for performance monitoring.

- **Issues, Bugs & Risks:**  
  - **L72–73:** Logic flaw: `if (record.protocol_mode && !['gateway-v2', 'bridge'].includes(record.protocol_mode))` throws for unsupported protocols, but then `if (record.protocol_mode === 'bridge')` throws again. The second check is unreachable if the first passes (since `'bridge'` is in the allowed list). This suggests a logic error: `'bridge'` should be rejected, but the first condition allows it. **Risk:** Unintended acceptance of `'bridge'` protocol.
  - **L80:** `record.broker_name || endpoints.brokerId`: Potential issue if `broker_name` is empty string (falsy), falls back to `endpoints.brokerId`. May not be intended.
  - **L119:** `path.startsWith('/api/') ? new URL(context.apiBase).origin : ...`: Assumes `context.apiBase` is a valid URL. If malformed, `new URL()` throws. No error handling.
  - **L124:** Timeout logic: `0` for `/candles/` or `/api/v1/candles` may cause immediate timeout if `timedFetch` interprets `0` as invalid. Needs verification.

- **Recommended Changes & Improvements:**  
  - **Fix protocol validation:** Change L72–73 to reject `'bridge'` explicitly: `if (record.protocol_mode === 'bridge') throw ...; if (record.protocol_mode && record.protocol_mode !== 'gateway-v2') throw ...;`.
  - **Add URL validation:** Wrap `new URL(context.apiBase)` in try-catch or validate before use.
  - **Clarify timeout:** Document or test `timeoutMs: 0` behavior in `timedFetch`.
  - **Add logging:** Log rejected `'bridge'` attempts for security monitoring.

---

## `src/state/publicMarketStatus.ts` (Lines 1–32 of 32)

- **Purpose:**  
  This file provides a **lightweight observable store** for the **public market stream status** in guest mode. It tracks states like `'loading'`, `'live'`, `'offline'`, `'reconnecting'`, `'empty'`, and `'configuration-error'` to drive UI indicators (e.g., loading spinners, error messages) on Quotes and Chart screens for unauthenticated users.

- **Why We Use It:**  
  - **UI feedback:** Enables real-time status updates for public market data without requiring full authentication.
  - **Decoupling:** Separates status tracking from data fetching logic, allowing components to subscribe to status changes independently.
  - **Guest mode support:** Critical for anonymous users who need visibility into data availability without broker login.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Header documentation. Explains the file manages guest public market stream status for UI display (loading, live, offline, etc.).
  - **L15–16:** Define `PublicMarketStatus` type: union of string literals (`'loading'`, `'live'`, `'offline'`, `'reconnecting'`, `'empty'`, `'configuration-error'`). Represents possible connection/data states.
  - **L18–19:** `let status: PublicMarketStatus = 'loading';` — Initial status is `'loading'`.
  - **L21–22:** `const listeners = new Set<() => void>();` — Set of callbacks notified when status changes.
  - **L24–25:** `export const getPublicMarketStatus = () => status;` — Returns current status.
  - **L27–28:** `export const subscribePublicMarketStatus = (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };` — Adds listener, returns unsubscribe function.
  - **L30–31:** `export function setPublicMarketStatus(next) { if (next !== status) { status = next; listeners.forEach(listener => listener()); } }` — Updates status if changed, notifies all listeners.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**  
  - `None in this slice`. This is a pure state management module with no direct backend interaction.

- **Strengths:**  
  - **Simple and focused:** L16, L19, L22: Minimal state with clear type definition and initialization.
  - **Efficient notifications:** L31: Only notifies listeners if status actually changes (`next !== status`).
  - **Clean API:** L25, L28, L31: Simple getter, subscriber, and setter functions.

- **Issues, Bugs & Risks:**  
  - **None observed in this slice.** The module is straightforward and well-implemented.

- **Recommended Changes & Improvements:**  
  - **Add state transition logging:** Consider adding debug logs for status changes during development.
  - **Document state meanings:** Add comments explaining what each status (`'loading'`, `'live'`, etc.) means in context.

---

## `src/state/publicQuoteAvailability.ts` (Lines 1–24 of 24)

- **Purpose:**  
  This file implements a **pub-sub channel** (`invalidatePublicQuote` and `subscribePublicQuoteInvalidation`) to notify subscribers when a symbol’s public quote becomes **unavailable or stale** in guest mode. It prevents the injection of synthetic prices by signaling invalidation events.

- **Why We Use It:**  
  - **Data integrity:** Ensures that stale or unavailable quotes are explicitly marked rather than silently dropped or replaced with fake data.
  - **Guest mode reliability:** Critical for anonymous users who rely on accurate public market data without broker authentication.
  - **Decoupling:** Allows UI components (e.g., quote displays) to react to invalidation events without coupling to data fetching logic.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** Header documentation. Explains the file provides a pub-sub channel for quote invalidation in guest mode, used by the public market socket to notify when quotes become unavailable/stale.
  - **L12–14:** `const listeners = new Set<(symbol: string) => void>();` — Set of listener callbacks that accept an invalidated symbol string. Comment notes that invalidation carries no synthetic price and is scoped to guest context.
  - **L16–17:** `export const invalidatePublicQuote = (symbol) => listeners.forEach(listener => listener(symbol));` — Broadcasts invalidation event to all listeners for the given symbol.
  - **L19–23:** `export const subscribePublicQuoteInvalidation = (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };` — Adds listener to set, returns unsubscribe function.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**  
  - `None in this slice`. This is a pure pub-sub module with no direct backend interaction.

- **Strengths:**  
  - **Simple and focused:** L14, L17, L20–23: Minimal pub-sub implementation with clear API.
  - **Symbol-scoped:** L17: Invalidations are scoped to specific symbols, allowing fine-grained updates.
  - **Clean unsubscribe:** L22: Returns function to remove listener, preventing memory leaks.

- **Issues, Bugs & Risks:**  
  - **None observed in this slice.** The module is straightforward and well-implemented.

- **Recommended Changes & Improvements:**  
  - **Add symbol validation:** Consider validating symbol format before broadcasting (e.g., ensure it’s a valid instrument symbol).
  - **Document usage:** Add examples of how to use `invalidatePublicQuote` and `subscribePublicQuoteInvalidation` in components.

---

## `src/state/savedAccountCredentialQueue.ts` (Lines 1–38 of 38)

- **Purpose:**  
  This file provides a **lightweight per-key FIFO promise queue** (`createSavedAccountCredentialQueue`) to serialize asynchronous SecureStore operations (password reads, writes, removals) for saved trading accounts. It ensures operations on the same account are serialized without blocking operations on other accounts.

- **Why We Use It:**  
  - **Race condition prevention:** Serializes secure credential operations to prevent data corruption or inconsistent state from concurrent reads/writes.
  - **Per-account isolation:** Uses a `Map` to track pending operations per account key, allowing parallel operations on different accounts.
  - **Security:** Critical for saved trading account credential management where concurrent operations could lead to data leaks or corruption.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** Header documentation. Explains the file provides a per-key FIFO promise queue to serialize SecureStore operations for saved trading accounts without blocking other accounts.
  - **L10–11:** `export function createSavedAccountCredentialQueue() {` — Creates and returns a queue instance.
  - **L12–13:** `const pending = new Map<string, Promise<void>>();` — Map tracking tail settlement promise for each account credential key currently in flight.
  - **L15–16:** `return function enqueue<T>(key: string, operation: () => Promise<T>): Promise<T> {` — Returns enqueue function that takes a key and async operation, returns typed promise.
  - **L17–18:** `const previous = pending.get(key) ?? Promise.resolve();` — Look up current tail promise for key, or use resolved promise if idle.
  - **L20–21:** `const result = previous.then(operation);` — Chain operation to run after previous settles.
  - **L23–24:** `const settled = result.then(() => undefined, () => undefined);` — Ensure failed writes still allow following operations to run (error handling).
  - **L26–27:** `pending.set(key, settled);` — Store settled promise as new tail for key.
  - **L29–32:** `void settled.then(() => { if (pending.get(key) === settled) pending.delete(key); });` — Clean up map entry if no newer operation queued behind it.
  - **L34–35:** `return result;` — Return typed result promise to caller so errors/values propagate normally.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**  
  - `None in this slice`. This is a pure promise queue implementation with no direct backend interaction.

- **Strengths:**  
  - **Error resilience:** L24: `result.then(() => undefined, () => undefined);` ensures failed operations don’t block subsequent operations.
  - **Per-key isolation:** L13, L18: Uses `Map` to track pending operations per key, allowing parallel operations on different keys.
  - **Memory management:** L31: Cleans up map entries when operations complete, preventing memory leaks.
  - **Type safety:** L16: Uses generic `<T>` to preserve operation return type.
  - **Clean API:** L16: Simple enqueue function with clear signature.

- **Issues, Bugs & Risks:**  
  - **L31:** Potential race condition: `if (pending.get(key) === settled) pending.delete(key);` — If a new operation is queued between `settled` resolution and the cleanup check, the map entry might be deleted incorrectly. However, the check ensures only the latest settled promise is deleted.
  - **L30:** `void settled.then(...)` — The `void` keyword discards the promise, which is intentional but could be confusing. Consider using `.catch(() => {})` for clarity.

- **Recommended Changes & Improvements:**  
  - **Clarify cleanup logic:** Add comment explaining why the `pending.get(key) === settled` check is necessary.
  - **Add error logging:** Consider logging errors in the cleanup chain for debugging.
  - **Document usage:** Add examples of how to use `createSavedAccountCredentialQueue` in credential management code.


---
<!-- chunk:m07-c027 in=9876 out=4597 verified=true -->

## `src/state/savedAccounts.ts` (Lines 1–650 of 652)

- **Purpose:** This file defines the persistent Zustand registry (`useSavedAccounts`) that tracks all trading accounts a user has logged into on the device. It powers the "Other Connected Accounts" list on the Accounts screen, enabling one-tap account switching. Sensitive master passwords are stored separately in `expo-secure-store` via helper functions (`setSavedAccountPassword`, `getSavedAccountPassword`, `removeSavedAccountPassword`), while non-sensitive metadata (login, name, brokerId, server URL, account type, etc.) is persisted via AsyncStorage using Zustand's `persist` middleware. The file also exposes a credential resolution function (`resolveSavedCredentialsForBroker`) that provides autofill/credential retrieval for the login flow, with multi-layer fallback logic and self-healing of stale metadata.

- **Why We Use It:** Zustand + `persist` middleware provides a lightweight, serializable, device-local state store for trading account metadata—crucial for offline display and fast rehydration without network calls. SecureStore is used for passwords because AsyncStorage is not encrypted. The credential queue (`createSavedAccountCredentialQueue`) serializes password read/write/delete operations to prevent race conditions during concurrent login flows or OTA reloads. The `resolveSavedCredentialsForBroker` function abstracts the complex fallback chain (remembered login → per-account credentials → most-recently-used account) into a single callable, simplifying the login screen's autofill logic.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–19:** File-level JSDoc header. Explains the file's dual responsibility: (1) persistent Zustand registry of saved trading accounts, and (2) SecureStore credential helpers. Documents UI consumers (`AccountsScreen.tsx`) and the one-tap switching feature. Notes that passwords are stored separately from metadata to avoid sensitive material in plain AsyncStorage.

  - **L21–30:** Type-level JSDoc for the entire module. Reinforces the separation of concerns: public metadata → AsyncStorage, master passwords → expo-secure-store.

  - **L32–33:** Imports `AsyncStorage` from `@react-native-async-storage/async-storage`. Used as the persistence backend for non-sensitive saved-account metadata.

  - **L35–36:** Imports `create` from Zustand. Used to construct the `useSavedAccounts` store singleton.

  - **L38–39:** Imports `createJSONStorage` and `persist` from Zustand middleware. `persist` enables automatic hydration/persistence of store state to AsyncStorage; `createJSONStorage` wraps a custom storage adapter.

  - **L41–46:** Imports `getSecureItemAsync`, `removeSecureItemAsync`, `setSecureItemAsync` from `../utils/secureStorage`. These are platform-safe wrappers around `expo-secure-store` for reading, writing, and deleting account passwords.

  - **L48–55:** Imports account environment classification utilities from `../domain/accountType`: `buildAccountEnvironmentKey`, `mergeAccountEnvironment`, and types `AccountEnvironment`, `AccountEnvironmentSource`, `AccountEnvironmentState`. These are used to determine and merge the `'demo' | 'real' | 'contest' | 'unknown'` badge shown on account cards.

  - **L57–58:** Imports `recordAccountJournalEvent` from `./terminalJournalState`. Used to log account registry mutations (add/update/remove/clear) to the local diagnostic journal.

  - **L60–61:** Imports `createSavedAccountCredentialQueue` from `./savedAccountCredentialQueue`. Creates a per-account FIFO queue to serialize password operations and prevent race conditions.

  - **L63–64:** Imports `readSavedLoginCredentials` from `./savedLoginCredentials`. Used for cross-store password fallback when the primary per-account SecureStore key is missing but a remembered-login entry exists.

  - **L67:** `export type SavedAccountType = AccountEnvironment`. Type alias exporting the account environment classification (`'demo' | 'real' | 'contest' | 'unknown'`).

  - **L70–94:** `SavedAccountSnapshot` type definition. A cached financial summary (balance, equity, freeMargin, leverage, floatingPnl, openPositions, currency, updatedAt) displayed on the expanded saved-account card for offline/inactive display. Each field has inline comments explaining its UI role.

  - **L97–139:** `SavedAccount` type definition. Public metadata record for a single saved trading account: login, name, brokerId, server, optional serverUrl/logoUrl, accountType with environmentSource provenance, rawGroup for MT5 classification, lastUsedAt timestamp, optional snapshot, and hasCredentials flag. Inline comments annotate UI usage of each field.

  - **L142–160:** `SavedAccountsState` type definition. Defines the Zustand store shape: `accounts` array, `hasHydrated` flag, and four mutation methods (`upsertAccount`, `removeAccount`, `touchLastUsed`, `clearAll`). Each method has inline comments explaining its UI effect.

  - **L163:** `STORAGE_KEY = 'savedAccounts'`. The AsyncStorage key for persisting the accounts array.

  - **L166–167:** `asRecord` utility. Safely narrows unknown values to `Record<string, unknown>`, returning `{}` for non-objects or arrays. Defensive against corrupt persisted data.

  - **L170–174:** `asString` utility. Safely extracts a trimmed non-empty string or returns a fallback. Guards against null/undefined/empty strings in persisted data.

  - **L177–178:** `asFiniteNumber` utility. Safely extracts a finite number or returns a fallback. Rejects NaN, Infinity, and non-numeric types.

  - **L181–182:** `asBoolean` utility. Safely extracts a boolean or returns a fallback. Rejects non-boolean values.

  - **L185–186:** `isSavedAccountType` type guard. Validates that a value is one of `'demo' | 'real' | 'contest' | 'unknown'`.

  - **L189–195:** `isAccountEnvironmentSource` type guard. Validates that a value is a recognized environment source (`'backend-explicit' | 'backend-group' | 'demo-registration' | 'initial-fallback' | 'legacy-persisted' | 'unknown'`).

  - **L198–212:** `normalizeSavedAccountSnapshot` function. Validates and normalizes a persisted financial snapshot object. Returns `undefined` if empty or invalid. Extracts all snapshot fields with safe fallbacks (`'USD'` for currency).

  - **L215–250:** `normalizeSavedAccount` function. Validates and normalizes a single persisted `SavedAccount` record. Requires both `login` and `brokerId` (returns `null` if missing). Normalizes accountType with fallback to `'unknown'`, accountEnvironmentSource with nested fallback logic (L228–232), and conditionally includes rawGroup (L245). Returns a fully normalized account or `null`.

  - **L253–263:** `normalizeSavedAccountsPersistedState` function. Normalizes the entire persisted Zustand state payload during hydration. Maps and filters the accounts array, dropping invalid entries via `normalizeSavedAccount`.

  - **L266–433:** Zustand store creation via `create<SavedAccountsState>()(persist(...))`.

    - **L268–270:** Initial state: empty `accounts` array and `hasHydrated: false`.

    - **L272–335:** `upsertAccount` method. Inserts or updates a saved account. Uses `buildAccountEnvironmentKey` to find existing accounts by `(brokerId, login)`. L279–286: Filters out the old account before inserting the new one at position 0 (top of list). L288–300: Merges environment classification using `mergeAccountEnvironment` to preserve authority hierarchy. L310–320: Merges URLs, logos, rawGroup, and `hasCredentials` flag—the flag never regresses from `true → false` on backfill upserts (L288–291 comment explains this prevents credential loss during AccountsScreen session capture). L322: Returns updated accounts array with the new account first.

    - **L326–334:** Records journal event after upsert. Uses `existingBeforeUpdate` to determine log level (`'info'` for updates, `'success'` for adds).

    - **L337–356:** `removeAccount` method. Removes account by `(login, brokerId)`. Checks existence before removal (L340–342) to conditionally log journal event (L350–355).

    - **L358–378:** `touchLastUsed` method. Updates `lastUsedAt` to `Date.now()` for the specified `(login, brokerId)`. Maps over accounts and updates the matching entry. Logs journal event if account existed (L373–377).

    - **L380–389:** `clearAll` method. Empties the accounts array. Logs journal event with pluralized count (L385: `'s'` suffix for count > 1).

    - **L391–413:** `persist` configuration object. L397–413: Custom `createJSONStorage` wrapper around AsyncStorage. L398–410: `getItem` validates JSON parseability and removes corrupt data (L406–408). L411: `setItem` delegates to AsyncStorage. L412: `removeItem` delegates to AsyncStorage.

    - **L416:** `partialize` function. Persists only the `accounts` array, excluding transient flags like `hasHydrated`.

    - **L419–423:** `merge` function. Merges persisted state with current state using `normalizeSavedAccountsPersistedState` to handle corrupt data. Sets `hasHydrated: true` after merge.

    - **L426–430:** `onRehydrateStorage` callback. Ensures `hasHydrated` is set to `true` even when storage was empty (handles edge case where no persisted state exists).

  - **L435–439:** `encodeCredentialKeyPart` function. Encodes arbitrary strings into hex code-points joined by underscores. Converts each character to its Unicode code point, hex-encodes it (4-digit zero-padded), and joins with `_`. Returns `'empty'` for empty input. Ensures SecureStore keys contain only `[A-Za-z0-9._-]`.

  - **L442–443:** `makeSavedAccountCredentialKey` function. Builds the native-safe SecureStore key for a saved account's master password. Format: `rtx5_saved_account_pass.{encodedBrokerId}.{encodedLogin}`.

  - **L447–448:** `makeNormalizedSavedAccountCredentialKey` function. Builds a case-insensitive, trimmed SecureStore key to prevent broker-ID case differences (e.g., "YoForex" vs "yoforex") from orphaning saved passwords. Lowercases brokerId and trims both inputs.

  - **L451:** `enqueueCredentialOperation` variable. Creates a shared per-account FIFO queue via `createSavedAccountCredentialQueue()`. Serializes password saves, reads, and removals to prevent race conditions.

  - **L454:** `pendingCredentialWrites` variable. In-memory `Set<Promise<unknown>>` tracking active credential write promises for quiesce-before-reload logic.

  - **L456–461:** `trackCredentialWrite` function. Adds a promise to `pendingCredentialWrites` and removes it on settlement (via `.finally()`). Returns the original promise.

  - **L464–467:** `waitForSavedAccountCredentialWrites` function. Awaits all in-flight credential writes before an OTA runtime reload. Uses `Promise.allSettled` to wait for all pending writes regardless of success/failure.

  - **L470:** `savedCredentialKeys` variable. In-memory `Set<string>` tracking which `accountKey`s have passwords saved during the current runtime session. Used as a fallback when `existing.hasCredentials` is undefined during upsert.

  - **L473–495:** `setSavedAccountPassword` function. Persists `password` in SecureStore for `(brokerId, login)` and marks `hasCredentials: true` on the saved account. L478–479: Enqueues operation in the per-account FIFO queue. L480–487: Writes to exact key and normalized key (if different) to handle case-insensitive broker matching. L488: Adds accountKey to `savedCredentialKeys`. L489–493: Updates Zustand store to set `hasCredentials: true` on the matching account.

  - **L500–547:** `getSavedAccountPassword` function. Reads the saved master password for `(brokerId, login)` from SecureStore. L504–505: Enqueues operation in the per-account FIFO queue. L506–510: Tries exact key first. L512–521: Falls back to normalized key (case-insensitive broker) and self-heals the exact key on hit. L523–543: Cross-store fallback to `rtx5_saved_login` entry. If matching `(broker, login)` exists in remembered credentials, self-heals both exact and normalized keys. L545: Returns `null` if all fallbacks fail.

  - **L550–574:** `removeSavedAccountPassword` function. Deletes the saved master password for `(brokerId, login)` from SecureStore and marks `hasCredentials: false`. L554–555: Enqueues operation in the per-account FIFO queue. L556–563: Removes both exact and normalized keys. L564–566: Deletes accountKey from `savedCredentialKeys` (checks existence with `typeof` guard). L568–572: Updates Zustand store to set `hasCredentials: false` on the matching account.

  - **L576–582:** `ResolvedSavedBrokerCredentials` type export. Defines the shape of a resolved credential: brokerId, login, password, optional serverUrl, optional logoUrl.

  - **L584–650:** `resolveSavedCredentialsForBroker` function. Resolves the most relevant saved `(login, password)` pair for a given broker (or across all brokers when `brokerId` is omitted). L593: Converts `brokerId` to lowercase for case-insensitive matching. L596–612: **Primary fallback**: Checks `rtx5_saved_login` remembered-login SecureStore entry first. Returns immediately if login, password, and broker match (or broker is omitted). L616–623: **Secondary fallback**: Falls back to per-account SecureStore credentials in `useSavedAccounts`. Filters by targetBroker (if provided), then sorts by `hasCredentials` (descending) and `lastUsedAt` (descending) to prefer accounts with credentials and most recently used. L625–648: Iterates candidates, calls `getSavedAccountPassword` for each, and returns the first successful match. L630–638: Self-heals stale `hasCredentials: false` metadata when SecureStore holds a valid password (adds to `savedCredentialKeys` and updates Zustand). L641–647: Returns the resolved credential with optional serverUrl/logoUrl. L650: Returns `null` if no credentials found.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file manages client-side state and SecureStore operations; it does not make network calls or define API contracts.

- **Strengths:**
  - **L166–182:** Defensive type-guard utilities (`asRecord`, `asString`, `asFiniteNumber`, `asBoolean`) protect against corrupt persisted data, preventing runtime crashes from malformed AsyncStorage entries.
  - **L215–250:** Thorough validation in `normalizeSavedAccount` requires both `login` and `brokerId` (L221), preventing orphaned records.
  - **L288–300:** Environment merge logic (`mergeAccountEnvironment`) preserves authority hierarchy, preventing environment downgrades during backfill upserts.
  - **L451:** Per-account FIFO credential queue (`createSavedAccountCredentialQueue`) eliminates race conditions in concurrent password operations.
  - **L464–467:** `waitForSavedAccountCredentialWrites` enables clean quiesce before OTA reloads, preventing data loss.
  - **L500–547:** Multi-layer fallback chain in `getSavedAccountPassword` (exact key → normalized key → remembered login) with self-healing ensures credential recovery from various storage corruption scenarios.
  - **L590–650:** `resolveSavedCredentialsForBroker` abstracts complex fallback logic into a single callable, simplifying login screen autofill.

- **Issues, Bugs & Risks:**
  - **L438:** `encodeCredentialKeyPart` uses `char.codePointAt(0)?.toString(16).padStart(4, '0') ?? '0000'`—if a character's code point is `0`, it becomes `'0000'`, but `codePointAt(0)` can return `0` for null characters. The fallback `?? '0000'` only triggers on `undefined`, not `0`. This is unlikely to cause issues in practice (null characters in broker IDs/logins are rare), but the logic is fragile.
  - **L564:** `if (typeof savedCredentialKeys !== 'undefined')` is redundant—`savedCredentialKeys` is a module-level `const` and will always be defined. This check adds unnecessary complexity without benefit.
  - **L630–638:** Self-healing logic in `resolveSavedCredentialsForBroker` updates Zustand state inside a loop. If multiple candidates have valid passwords, this could trigger multiple state updates. However, the function returns after the first match (L641), so only one update occurs per call.
  - **L470:** `savedCredentialKeys` is an in-memory `Set` that is not persisted across app restarts. After a restart, `hasCredentials` metadata in AsyncStorage may be `true` while `savedCredentialKeys` is empty, creating a mismatch. However, the upsert logic at L317–320 uses `existing.hasCredentials` as the primary source, so this is mitigated.
  - **L482, L512, L526, L535, L558, L564:** Repeated `typeof` checks for function/variable existence (`typeof makeNormalizedSavedAccountCredentialKey === 'function'`, `typeof readSavedLoginCredentials === 'function'`, `typeof savedCredentialKeys !== 'undefined'`) are defensive but add verbosity. These are module-level imports/constants and should always be defined unless there's a circular dependency or dynamic import issue not documented here.

- **Recommended Changes & Improvements:**
  - **L438:** Change fallback logic to explicitly handle `codePointAt(0) === 0`: `.map((char) => { const cp = char.codePointAt(0); return (cp !== undefined && cp !== null ? cp : 0).toString(16).padStart(4, '0'); })` to avoid potential null-character edge cases.
  - **L564:** Remove redundant `typeof savedCredentialKeys !== 'undefined'` check—directly call `savedCredentialKeys.delete(accountKey)` since it's a module-level constant.
  - **L482, L512, L526, L535, L558:** Document why `typeof` checks are necessary (e.g., circular dependencies, dynamic imports, test mocking) or remove them if the imports are guaranteed to be defined at runtime.
  - **L470:** Add comment explaining that `savedCredentialKeys` is session-scoped and not persisted, and how it interacts with `hasCredentials` metadata after app restarts.
  - **L630–638:** Consider batching self-healing updates if multiple candidates are processed, or document that early return (L641) prevents multiple updates.
  - **General:** Add unit tests for edge cases: empty broker IDs, Unicode characters in broker IDs/logins, corrupt persisted data, and concurrent credential operations.


---
<!-- chunk:m07-c028 in=7856 out=6694 verified=true -->

## `src/state/savedAccounts.ts` (Lines 651–652 of 652)
- **Purpose:** Closing brace and empty trailing line at the end of the `savedAccounts` module. This is the tail slice of a large file; the brace on line 651 closes the last function, block, or class in the file.
- **Why We Use It:** Every TypeScript/JavaScript source file must have balanced braces. This closing brace is the structural terminus of the module. Without it, the file would fail to compile.
- **Line-by-Line & Comment Walkthrough:**
  - **L651:** `}` — Closes the final code block (function, class, or conditional block) defined earlier in the `savedAccounts.ts` file. Since we only have the final lines, we can infer this is the closing brace of the last exported or private function in the module.
  - **L652:** Empty line — Standard trailing newline at EOF, which is a common convention (POSIX text file standard and ESLint/Prettier requirement).
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Proper file termination with balanced braces. Trailing newline present (L652) ensures POSIX compliance.
- **Issues, Bugs & Risks:** None observed in this slice.
- **Recommended Changes & Improvements:** None — this is a structural tail slice with no actionable content.

---

## `src/state/savedLoginCredentials.ts` (Lines 1–180 of 180)
- **Purpose:** Provides utilities for reading, parsing, saving, updating, and clearing saved autofill login credentials stored in native SecureStore (`expo-secure-store`). This module manages a single `rtx5_saved_login` key that holds a JSON blob containing `broker`, `login`, `pass`, `server_url`, and `logo_url` fields for the login screen's autofill feature. It is the state-layer contract between the UI login form and the platform's secure keychain/keystore.
- **Why We Use It:** Users expect their broker login to be remembered across sessions for convenience. However, passwords are sensitive and must be scoped to a specific `(brokerId, login)` pair. This file ensures that "Forget Password" only strips the password for the matching credential, never for a different broker/account, and that a corrupted SecureStore entry does not crash the app. It is consumed by the Login screen (`app/login.tsx`) and likely a broker-selection or account-switching flow.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** Block comment header documenting the file's purpose: providing `clearSavedLoginPassword` and related functions. Explains the UI context — the Login screen uses these to manage autofill behavior when users tap "Forget Password." This is excellent inline documentation for developer onboarding.
  - **L17–18:** `export const SAVED_LOGIN_KEY = 'rtx5_saved_login';` — Defines the canonical SecureStore key string. Exporting it allows other modules (tests, migration scripts) to reference the same key without magic strings.
  - **L20–27:** `export type SavedLoginCredentials = { ... }` — Defines the normalized shape of the stored credential object. Fields: `broker` (required string), `server_url` (optional), `logo_url` (optional), `login` (required string), `pass` (optional). The optionality of `pass` is intentional — the "Forget Password" flow removes it while preserving other fields.
  - **L29–36:** `type SecureLoginStorage = { ... }` — Defines a minimal interface abstracting the async key-value storage. Uses only `getItem` and `setItem` — notably, no `removeItem`, meaning credentials are never fully deleted, only modified. This is a dependency-inversion pattern that allows testing with in-memory mocks.
  - **L38–39:** `normalizeBroker` and `normalizeLogin` — Utility functions for case-insensitive/trimmed normalization. `normalizeBroker` lowercases and trims; `normalizeLogin` trims only (logins are case-sensitive in some broker systems, so lowercasing would be incorrect).
  - **L41–68:** `parseSavedLoginCredentials` — Parses raw JSON string into `SavedLoginCredentials | null`. L42: Returns null for falsy raw input. L44: Wraps in try/catch for JSON parse errors. L45: Rejects non-objects and arrays. L46–49: Extracts `broker` and `login` with type-checking (accepts both string and number for login, converts to string). L50: Extracts `pass` only if non-empty string. L51–56: Extracts `server_url` and `logo_url` with trim validation. L57: Returns null if all three core fields (`broker`, `login`, `pass`) are empty — prevents returning meaningless empty objects. L58–64: Constructs return object using spread with conditional property inclusion (only includes `server_url`, `logo_url`, `pass` if truthy). L65–67: Catch block returns null for malformed JSON.
  - **L70–75:** `readSavedLoginCredentials` — Convenience wrapper that reads `SAVED_LOGIN_KEY` and delegates to `parseSavedLoginCredentials`. Uses `Pick<SecureLoginStorage, 'getItem'>` to accept a narrower interface — good separation of concerns.
  - **L77–116:** `saveSavedLoginCredentials` — Persists credentials with merge semantics. L91–93: Guards against empty broker, login, or pass — silently returns if any is missing. L95–100: Reads existing stored credentials for merge logic, catches errors gracefully. L102: Case-insensitive broker comparison using `normalizeBroker` to determine if the new input matches the existing entry. L103–104: Preserves `server_url` and `logo_url` from the existing entry when `sameBroker` is true and the new input doesn't supply them. This is critical — switching brokers should discard old server/logo URLs, but updating the same broker should preserve them. L106–115: Writes the merged object via `storage.setItem`, using conditional spread for optional fields.
  - **L118–147:** `updateSavedLoginPasswordIfMatching` — Updates only the `pass` field when broker+login match. L128: Guards against empty inputs. L132–136: Parses JSON with error handling (returns false on parse failure). L137–138: Rejects non-objects. L139–144: Case-insensitive broker match and exact login match (trimmed). L145: Spreads the existing record and overrides `pass` — preserves other fields like `server_url`, `logo_url`. Returns `true` on success. This function is called after a Master password change.
  - **L149–179:** `clearSavedLoginPassword` — Strips only the `pass` field while preserving broker/login. L156: Uses hardcoded key `'rtx5_saved_login'` instead of the exported `SAVED_LOGIN_KEY` constant — this is a redundancy but not a bug since the values match. L159–162: Returns early if no raw data exists. L165–168: Parses JSON without try/catch — potential crash vector (see Issues). L171–172: Case-insensitive broker match and trimmed login match, inline (duplicates logic from `updateSavedLoginPasswordIfMatching` without using `normalizeBroker`/`normalizeLogin`). L175: Destructures out `pass` using `_password` prefix convention (TypeScript unused-variable pattern). L178: Writes the sanitized object back.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file only interacts with native SecureStore (keychain/keystore), not HTTP/WebSocket endpoints.

- **Strengths:**
  - **L38–39:** Normalization functions are reusable and correctly differentiate between broker (case-insensitive) and login (case-sensitive) semantics.
  - **L41–68:** `parseSavedLoginCredentials` is robust — handles null, malformed JSON, arrays, and empty strings gracefully with try/catch.
  - **L93:** Early-return guard in `saveSavedLoginCredentials` prevents writing incomplete data.
  - **L102–104:** Merge-preserving logic prevents data loss when updating credentials for the same broker.
  - **L118–147:** `updateSavedLoginPasswordIfMatching` provides a precise, targeted update path for Master password changes.
  - **L154, L162, L168, L172:** Defensive guards against malformed stored data in `clearSavedLoginPassword`.
  - **L175:** Uses `_password` naming convention to signal intentional discarding.

- **Issues, Bugs & Risks:**
  - **L165:** `JSON.parse(raw)` is called **without try/catch**. If `raw` contains malformed JSON (e.g., SecureStore corruption), this will throw an unhandled exception and crash the calling code path. Compare with `parseSavedLoginCredentials` (L43) which wraps its parse in try/catch. This is a **bug** — `clearSavedLoginPassword` should use `parseSavedLoginCredentials(raw)` instead of raw `JSON.parse`.
  - **L156:** Hardcoded string `'rtx5_saved_login'` duplicates the exported constant `SAVED_LOGIN_KEY` (L18). If one is changed without the other, a subtle mismatch will occur. Should reference `SAVED_LOGIN_KEY` instead.
  - **L171–172:** Inline normalization logic (`String(saved.broker ?? '').trim().toLowerCase()`) duplicates `normalizeBroker` from L38. Should call `normalizeBroker(saved.broker)` and `normalizeLogin(saved.login)` for DRY consistency.
  - **L82–88, L114:** The `pass` field is stored in plaintext JSON inside SecureStore. While SecureStore encrypts at rest on iOS/Android, the in-memory representation and the JSON serialization format expose the password in plaintext. This is an inherent tradeoff of the SecureStore approach and is acceptable for the React Native/Expo platform, but worth noting.
  - **L175:** `const { pass: _password, ...withoutPassword } = saved;` — If `saved` is `null` (e.g., raw was `"null"` which parses to null but passes the L168 check because `null` is falsy — wait, L168 checks `!saved` which would catch null). Actually this is safe. No issue here.
  - **L139–144:** If `saved.broker` or `saved.login` are missing (undefined), `normalizeBroker(undefined)` returns `''` and `normalizeLogin(undefined)` returns `''`, which would not match any non-empty `brokerId`/`login` input, correctly returning `false`. This is safe.

- **Recommended Changes & Improvements:**
  1. **L165:** Wrap `JSON.parse(raw)` in a try/catch block, or better, replace the manual parse with a call to `parseSavedLoginCredentials(raw)`. This would eliminate the crash vector and centralize parsing logic.
  2. **L156:** Replace the hardcoded `'rtx5_saved_login'` with the exported constant `SAVED_LOGIN_KEY` to eliminate the duplicate magic string.
  3. **L171–172:** Replace inline normalization with calls to `normalizeBroker()` and `normalizeLogin()` to maintain DRY principles and ensure consistent comparison behavior across all functions in this module.
  4. **L26:** Consider making `pass` required in `SavedLoginCredentials` rather than optional, since every stored credential should have a password. The optionality creates a subtle invariant violation risk — a "credential" without a password is semantically meaningless but structurally valid.
  5. **L87:** In `saveSavedLoginCredentials`, the `input` type has `pass: string` as required, but L93 silently returns if `!input.pass`. Consider throwing an explicit error instead of silently swallowing invalid input, so callers know their credential was not saved.

---

## `src/state/secureCredentialBundle.ts` (Lines 1–348 of 348)
- **Purpose:** Implements `SecureCredentialBundleStore`, an atomic, serialized persistence layer for broker session authentication tokens (`accessToken`, `refreshToken`, `expiresAt`) bound to an explicit `(brokerId, accountLogin)` pair. Stored under `rtx5_auth_credential_bundle_v1` in SecureStore. Also handles scrubbing of legacy unbound credential keys (pre-v1 tokens and feed-token keys) to prevent cross-broker token leakage.
- **Why We Use It:** This is the core security boundary for the mobile app's session management. In a multi-broker trading app, tokens from one broker must never leak into another broker's session. By binding credentials to `(brokerId, accountLogin)` in a versioned bundle, the store prevents the "sticky token" defect where a previous broker's token persists after switching accounts. The mutation queue ensures serial execution of writes, preventing race conditions in concurrent credential updates (e.g., token refresh racing with broker switch).
- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** Block comment header. Documents the file's purpose: atomic serialized persistence, binding to `(brokerId, accountLogin)`, and automatic legacy key scrubbing. Explains the design rationale — tokens can never leak across brokers.
  - **L18–19:** `export const AUTH_CREDENTIAL_BUNDLE_VERSION = 1 as const;` — Schema version constant cast as literal type `1`. Using `as const` ensures the type system enforces the exact value, not just `number`.
  - **L21–22:** `export const AUTH_CREDENTIAL_BUNDLE_KEY = 'rtx5_auth_credential_bundle_v1';` — The canonical SecureStore key. Including the version in the key name allows future migration to v2 without collision.
  - **L24–31:** Legacy key constants: `LEGACY_ACCESS_TOKEN_KEY` (`'access_token'`), `LEGACY_REFRESH_TOKEN_KEY` (`'refresh_token'`), `LEGACY_EXPIRES_AT_KEY` (`'expires_at'`). These represent pre-bundle unbound tokens that must be scrubbed.
  - **L33–43:** `LEGACY_FEED_TOKEN_KEYS` — Array of feed-token-era keys (`feed_broker_token`, `broker_feed_token`, `feed_token`, `ws_feed_token`). Comment explains these are never read, only deleted. Using `as const` for immutability.
  - **L45–51:** `LEGACY_AUTH_CREDENTIAL_KEYS` — Combined list of all legacy keys (spread of `LEGACY_FEED_TOKEN_KEYS` into the base keys). Used by `removeLegacyCredentials()` and `clear()`.
  - **L53–72:** `type SecureAuthCredentialBundle` — The validated, normalized bundle type. L56: `version` is typed as `typeof AUTH_CREDENTIAL_BUNDLE_VERSION` (literal `1`). L59: `brokerId` — canonical broker identifier. L62: `accountLogin` — numeric account login as string. L65: `accessToken` — bearer token for REST/WS. L68: `refreshToken` — optional refresh token. L71: `expiresAt` — ISO expiration timestamp. All fields are required in the type but may be empty strings.
  - **L74–90:** `type SecureAuthCredentialInput` — Input type for write operations. L80: `accountLogin` accepts `string | number` for flexibility. L86–89: `refreshToken` and `expiresAt` are optional and nullable.
  - **L92–93:** `const canonicalStoredBundles = new WeakSet<SecureAuthCredentialBundle>();` — WeakSet for read provenance tracking. The comment clarifies it's "never persisted" — it's an in-memory marker. Using `WeakSet` allows garbage collection of bundle objects when no longer referenced.
  - **L95–97:** `isCanonicalStoredAuthCredentialBundle` — Checks if a bundle was parsed from a clean canonical stored object (no extra legacy fields). Used by callers to detect migration-needed states.
  - **L99–104:** `type LegacyAuthCredentialInput` — Represents legacy preference blob fields eligible for one-time migration. All fields optional and nullable.
  - **L106–111:** `type SecureCredentialStorage` — Storage interface with `getItem`, `setItem`, and `removeItem`. Unlike the simpler `SecureLoginStorage` in `savedLoginCredentials.ts`, this includes `removeItem` because the credential store must delete legacy keys.
  - **L113–117:** `cleanString` — Converts string/number to trimmed string, returns `''` for other types. Defensive type coercion.
  - **L119–120:** `normalizeBrokerId` — Wraps `cleanString` for broker ID normalization.
  - **L122–143:** `createBundle` — Validates and constructs a clean `SecureAuthCredentialBundle`. L124–126: Normalizes `brokerId`, `accountLogin`, `accessToken` via `cleanString`. L129: **Critical validation logic** — requires non-empty `brokerId`, numeric-only `accountLogin` matching `/^\d+$/`, rejects accountLogin `"0"` (must contain `[1-9]`), rejects unsafe integers when input is a number type, and requires non-empty `accessToken`. L130: Throws on validation failure. L133–142: Returns a clean bundle with only the six v1 fields. Extra input fields (e.g., pre-v3 feed-auth fields) are never copied — the object literal constructs a fresh object, preventing field injection attacks.
  - **L145–175:** `parseBundle` — Parses raw JSON from SecureStore. L147: Returns null for empty/null value. L149–151: Try/catch wrapping for parse safety. L152: Parses and casts to `Partial<SecureAuthCredentialBundle> | null`. L153–155: Rejects bundles with wrong version number — version mismatch means the stored data is incompatible. L157–163: Delegates to `createBundle` with defaults for missing fields. L165–169: Canonical tracking — adds to `WeakSet` if the parsed object has exactly the same keys and values as the constructed bundle (no extra legacy fields). L171: Returns the bundle. L172–174: Catch returns null for parse failures.
  - **L177–191:** `matchesIdentity` — Checks if a bundle matches expected brokerId (case-insensitive) and accountLogin. L184: Uses `normalizeBrokerId` and `.toLowerCase()` for case-insensitive comparison. L188: `!expectedBrokerId ||` — allows partial matching (broker-only without login, or vice versa). This is important for flexible identity verification.
  - **L193–199:** `class SecureCredentialBundleStore` — The main store class. L196: `private mutationQueue: Promise<void> = Promise.resolve();` — Tail promise for serializing mutations. L199: Constructor accepts a `SecureCredentialStorage` dependency (dependency injection pattern).
  - **L201–210:** `enqueueMutation<T>` — Serializes async operations by chaining onto `mutationQueue`. L203: Uses `this.mutationQueue.then(operation, operation)` — the second `operation` argument is the rejection handler, meaning operations execute even if a previous mutation failed. This is intentional — a failed clear shouldn't prevent a subsequent replace. L204–207: Updates `mutationQueue` to resolve to `undefined` regardless of success/failure, preventing unhandled rejection propagation.
  - **L212–222:** `removeLegacyCredentials` — Removes all legacy keys in parallel via `Promise.allSettled`. L218–221: Finds the first rejected result and re-throws its reason. Using `allSettled` instead of `all` ensures all removals are attempted even if some fail (important for partial cleanup).
  - **L224–227:** `readBundle` — Reads and parses the bundle from storage using `parseBundle`.
  - **L229–240:** `get(expected?)` — Reads the current bundle after waiting for the mutation queue to drain (L233: `await this.mutationQueue`). L235: Returns null if no bundle exists or if identity doesn't match. This is the read path — it's non-mutating but still serializes behind pending writes to ensure consistency.
  - **L242–269:** `replace(input)` — Atomically writes a new bundle and scrubs legacy keys. L244: Wrapped in `enqueueMutation`. L245: Creates validated bundle via `createBundle`. L251–254: Uses `Promise.allSettled` to concurrently write the new bundle and remove legacy keys — comment explains legacy keys are independent of the bundle write. L256–257: Throws on the first rejected result. L259–265: **Rollback on failure** — if either the bundle write or legacy cleanup fails, removes the bundle key AND all legacy keys. L264: Re-throws the original error after rollback. This is a critical safety measure — a partial write leaves the system in an inconsistent state, so rollback prevents token leakage.
  - **L271–279:** `clear()` — Removes both the canonical bundle and all legacy keys. L274: Uses `Promise.all` (not `allSettled`) — if any removal fails, the entire clear fails. This is correct behavior for clear: if we can't remove a legacy key, we should surface the error rather than silently continuing.
  - **L281–284:** `clearLegacy()` — Housekeeping-only method that removes legacy keys without touching the canonical bundle. Serialized via `enqueueMutation` to prevent interleaving with `replace`/`clear`.
  - **L286–346:** `migrateLegacy(input)` — Migrates broker/account-bound legacy preference credentials into the v1 bundle. L293–298: Normalizes brokerId and accountLogin; if either is empty, removes legacy credentials and returns null — this is a cleanup path for invalid input. L300–316: Checks if a canonical bundle already exists. L305–307: If a bundle exists and legacy access token was supplied, removes legacy keys. L308–309: If identity matches, returns existing bundle without overwriting. L315: If identity doesn't match, returns null — comment explains that a stale preference blob must never delete/overwrite a valid secure bundle for a different broker/account. This is the cross-broker token leak prevention. L318–331: If no bundle exists, creates one from legacy input credentials. L324–326: Cleans legacy fields. L328–331: If no access token, removes legacy keys and returns null — prevents creating a bundle without an access token. L333–344: Creates a new bundle via `createBundle`, writes it to storage, removes legacy credentials, and returns the bundle.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file only interacts with SecureStore (platform keychain/keystore). The `accessToken` field is used by other modules for REST/WS authentication, but this file doesn't make any HTTP calls.

- **Strengths:**
  - **L129:** Thorough validation in `createBundle` — regex check for numeric-only accountLogin, rejection of `"0"`, safe integer check for number-type inputs. This prevents malformed credentials from entering the store.
  - **L133–142:** Object literal construction prevents field injection — extra properties from legacy blobs are never copied into the stored bundle.
  - **L196, L202–210:** Mutation queue serialization prevents race conditions between concurrent `replace`, `clear`, and `get` calls. The pattern of using `.then(op, op)` ensures subsequent operations execute even after a previous failure.
  - **L242–269:** Rollback mechanism on `replace` failure — prevents partial writes from leaving the system in an inconsistent state.
  - **L300–316:** Migration safety check prevents stale preference blobs from overwriting valid secure bundles belonging to a different broker/account. This is the exact defense against the cross-broker token leak defect.
  - **L93:** `WeakSet` for provenance tracking allows garbage collection without memory leaks.
  - **L251–254:** `Promise.allSettled` for concurrent write+cleanup ensures both operations are attempted, maximizing the chance of a clean state even if one fails.

- **Issues, Bugs & Risks:**
  - **L129:** The validation condition is extremely long and complex: `!brokerId || /^\d+$/.test(accountLogin) || !/[1-9]/.test(accountLogin) || typeof input.accountLogin === 'number' && !Number.isSafeInteger(input.accountLogin) || !accessToken`. Due to operator precedence, the `&&` binds tighter than `||`, so this evaluates as `(!brokerId) || (/^\d+$/.test(accountLogin)) || (!/[1-9]/.test(accountLogin)) || (typeof input.accountLogin === 'number' && !Number.isSafeInteger(input.accountLogin)) || (!accessToken)`. This means the safe-integer check only applies when `input.accountLogin` is a number AND the preceding conditions are all false. If `input.accountLogin` is a number but `cleanString` converts it to a valid string first, the check still works. However, this logic is fragile and hard to reason about. **Recommendation:** Decompose into separate guards.
  - **L153:** Version check `parsed.version !== AUTH_CREDENTIAL_BUNDLE_VERSION` rejects v0 bundles entirely. If there were v0 bundles in the wild, they would be silently discarded (return null) with no migration path. This is by design (comment on L150-151 says pre-v3 feed fields are ignored), but if `version` was absent in v0, the `!==` check would reject it. The `migrateLegacy` method handles this by checking `existingBundle` first.
  - **L203:** `this.mutationQueue.then(operation, operation)` — If the previous mutation rejected, the second `operation` argument runs. However, the rejection reason is silently swallowed. If the first mutation failed due to a storage error (e.g., keychain locked), subsequent mutations may also fail but the caller only sees the last error. This is a minor risk — callers should be aware that earlier failures may be masked.
  - **L274:** `Promise.all` in `clear()` — If one `removeItem` fails, `Promise.all` rejects with the first error but other `removeItem` calls continue in the background. This means some legacy keys may or may not be removed after `clear()` rejects. For a `clear` operation, this is acceptable since the caller would likely retry, but it's worth noting.
  - **L93:** `canonicalStoredBundles` is a module-level `WeakSet` — if the module is reloaded (hot reload, app restart), the `WeakSet` is empty. Bundles parsed before a hot reload would not be marked as canonical. This is likely acceptable since hot reload is a development-only concern, but could cause confusing behavior in development.
  - **L129:** The `accountLogin` regex `/^\d+$/` requires all-digit account logins. If any broker uses alphanumeric account logins, this would reject valid credentials. This is a potential contract mismatch with the backend.

- **Recommended Changes & Improvements:**
  1. **L129:** Decompose the compound validation into separate, readable guard clauses:
     ```ts
     if (!brokerId) throw new Error('brokerId is required');
     if (!/^\d+$/.test(accountLogin) || !/[1-9]/.test(accountLogin)) 
       throw new Error('accountLogin must be a positive integer');
     if (typeof input.accountLogin === 'number' && !Number.isSafeInteger(input.accountLogin))
       throw new Error('accountLogin number must be safe integer');
     if (!accessToken) throw new Error('accessToken is required');
     ```
  2. **L203:** Consider logging or capturing the rejection reason when chaining mutations, so debugging concurrent mutation failures is easier.
  3. **L153:** Add explicit handling for missing `version` field — if `version` is undefined, the current check `parsed.version !== 1` evaluates to `true` (since `undefined !== 1`), which correctly rejects. This is fine but could be more explicit with `parsed.version !== AUTH_CREDENTIAL_BUNDLE_VERSION` and a comment noting that undefined version is rejected.
  4. **L274:** Consider using `Promise.allSettled` in `clear()` instead of `Promise.all` to ensure all legacy keys are attempted for removal, with error aggregation afterward. This is more robust for a cleanup operation.
  5. **General:** Add unit test coverage for edge cases: `accountLogin` as `0`, negative numbers, float values, alphanumeric strings, and empty broker IDs. The `createBundle` validation is the most critical security boundary in this file.
  6. **L184:** The `matchesIdentity` method uses `.toLowerCase()` on `expectedBrokerId` but `normalizeBrokerId` already calls `cleanString` which only trims — it doesn't lowercase. So `.toLowerCase()` on L184 is correct for the expected value, but L188 compares against `bundle.brokerId.toLowerCase()` which is also lowercased. This is consistent. No issue here.


---
<!-- chunk:m07-c029 in=8406 out=5373 verified=true -->

## `src/state/sessionCacheStorage.ts` (Lines 1–122 of 122)

- **Purpose:** This file defines AsyncStorage key prefixes and janitor utilities (`selectObsoleteSessionCacheKeys`, `pruneObsoleteSessionCaches`, `isAsyncStorageCapacityError`) for managing disposable, session-scoped caches used to store chart candle data and open positions. It enables garbage collection of old session namespace keys that become orphans when broker sessions change.

- **Why We Use It:** Each broker session activation creates a new immutable `cacheNamespace` (`brokerId:accountLogin:sessionEpoch`). Without this cleanup module, stale session-scoped cache keys would accumulate indefinitely in AsyncStorage, wasting device storage. This module provides a safe deletion boundary that explicitly excludes user preferences, saved accounts, and journal entries from accidental garbage collection.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment block explaining the file's purpose: defining AsyncStorage key prefixes and janitor utilities for session-scoped caches, and clarifying that old session keys become orphaned when cache namespaces change.
  - **L16–17:** Import statement for `AsyncStorage` from `@react-native-async-storage/async-storage`, used as the default storage backend for enumerating and deleting obsolete cache keys.
  - **L19–23:** JSDoc block describing these caches as disposable, session-scoped accelerators with immutable session namespaces that prevent older namespaces from being read by later logins or cold starts.
  - **L24–25:** Export constant `CANDLE_SESSION_CACHE_STORAGE_PREFIX = 'rtx5:chart-candle-cache:v2'` defining the AsyncStorage key prefix for session-scoped persisted chart candle caches.
  - **L27–28:** Export constant `OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX = 'rtx5-open-positions-v2'` defining the AsyncStorage key prefix for session-scoped persisted open-position caches.
  - **L30–34:** Private tuple `SESSION_CACHE_STORAGE_PREFIXES` containing both cache prefixes cast as `const` for exhaustiveness, representing all disposable session-scoped AsyncStorage key prefixes managed by the janitor.
  - **L36–38:** Private helper `getSessionCacheStorageKey` that builds the exact AsyncStorage key by concatenating `prefix` with `encodeURIComponent(cacheNamespace)` using a colon separator.
  - **L40–44:** JSDoc block explaining this pure selector is kept separate from AsyncStorage for auditability and testability, and that it never selects preferences, saved accounts, journals, credentials, or any key outside the two disposable cache families.
  - **L45–48:** Export function `selectObsoleteSessionCacheKeys` signature accepting a readonly string array of storage keys and an optional nullable `preserveCacheNamespace`.
  - **L49–56:** Conditional block that builds a `preservedKeys` Set containing exact key matches for the current active `preserveCacheNamespace` using both prefixes, or `null` if no namespace is provided.
  - **L58–66:** Filter logic that returns only keys starting with a disposable prefix followed by `:` AND not present in `preservedKeys`, using `SESSION_CACHE_STORAGE_PREFIXES.some()` for prefix matching.
  - **L68:** JSDoc block for `pruneObsoleteSessionCaches` explaining it removes only cache namespaces that the active session can no longer use.
  - **L69–72:** Export async function `pruneObsoleteSessionCaches` signature accepting either a `preserveCacheNamespace` value or a getter function, an optional storage parameter defaulting to `AsyncStorage`, and returning a `Promise<number>`.
  - **L73–74:** Comment explaining enumeration of all keys currently stored in AsyncStorage via `storage.getAllKeys()`.
  - **L76–82:** Comment block explaining background cleanup can outlive a login or account switch, with namespace resolution deferred after enumeration. Code resolves `currentNamespace` by checking if `preserveCacheNamespace` is a function (invoking it) or using the value directly.
  - **L84–88:** Comment explaining filtering to obsolete disposable session cache keys, calling `selectObsoleteSessionCacheKeys` with `storageKeys` and `currentNamespace`.
  - **L90–93:** Comment about batch-deleting obsolete keys, with conditional check `if (obsoleteKeys.length > 0)` followed by `await storage.multiRemove(obsoleteKeys)`.
  - **L95–96:** Comment explaining return of the count of deleted keys via `return obsoleteKeys.length`.
  - **L99:** JSDoc block explaining React Native surfaces SQLite capacity errors with different wrapper shapes.
  - **L100–102:** Export function `isAsyncStorageCapacityError` signature with early return `false` for nullish values per comment on L101.
  - **L104–107:** Comment explaining extraction of `name`, `message`, and `code` fields when `error` is an object, with ternary assigning `record` or `null`.
  - **L109–117:** Construction of a `diagnostic` string by joining array of error properties: string error itself, `record?.name`, `record?.message`, `record?.code`, filtered to only string or number types, joined with spaces.
  - **L119–120:** Comment explaining regex matching for Android/iOS SQLite full error signatures (`SQLITE_FULL`, `database or disk is full`, `code 13`), with case-insensitive regex test on the diagnostic string.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file operates purely on local AsyncStorage key enumeration and deletion, with no network calls or backend interactions.

- **Strengths:**
  - L31–34: Using `as const` on the prefix tuple provides compile-time exhaustiveness checking and prevents accidental mutation.
  - L38: Using `encodeURIComponent` on cache namespace prevents key injection attacks with special characters.
  - L40–44: Explicit documentation that this module never touches non-cache data types (preferences, credentials, journals) provides auditability and safety guarantees.
  - L80–82: Flexible parameter design allowing `preserveCacheNamespace` to be either a direct value or a lazy getter function handles race conditions with async session resolution.
  - L99–120: Comprehensive error detection for SQLite capacity errors handles multiple wrapper shapes across platforms.

- **Issues, Bugs & Risks:**
  - L105–107: Casting `error as Record<string, unknown>` without type narrowing could mask unexpected error shapes; if `error` is an array or other object, the subsequent field access may behave unexpectedly.
  - L119–120: The regex `/SQLITE_FULL|database (?:or disk )?is full|code\s*13\b/i` may have false positives if error messages coincidentally contain these patterns without being actual capacity errors.
  - L74: Calling `storage.getAllKeys()` retrieves ALL AsyncStorage keys, which could be a performance concern on devices with thousands of stored keys.
  - No error handling for `getAllKeys()` or `multiRemove()` failures — if AsyncStorage operations throw, the error propagates unhandled.

- **Recommended Changes & Improvements:**
  - Add try-catch wrappers around `getAllKeys()` and `multiRemove()` calls in `pruneObsoleteSessionCaches` with appropriate error logging and fallback behavior.
  - Consider adding a maximum key count threshold check before invoking `getAllKeys()` to prevent performance degradation on storage-heavy devices.
  - Add more specific error type checking at L105 to validate the object shape before accessing properties (e.g., check for expected SQLite error properties).
  - Consider adding unit tests specifically for edge cases where error objects have unexpected shapes.

---

## `src/state/storeBurstCoalescer.ts` (Lines 1–430 of 430)

- **Purpose:** This file smooths out rapid bursts of store updates (live quotes, trade events, market orders) by coalescing multiple Zustand store notifications into single batched updates, preventing React UI freezes during critical operations like firing back-to-back market orders.

- **Why We Use It:** During high-frequency events (market order bursts, live price updates), React screens would re-render dozens of times, causing severe UI stutter. This module defers subscriber notifications during active bursts while keeping direct `getState()` reads synchronous, so order-execution code never works on stale data but UI updates are batched intelligently.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** File header explaining the coalescing pattern: synchronous reads see newest state immediately, while UI subscribers are paused and merged into single notifications when market-order bursts finish or safety maximum delay expires.
  - **L23–27:** Imports from `../api/orders/marketOrderInFlight`: `getMarketOrderBurstRemainingMs`, `isMarketOrderBurstActive`, and `subscribeMarketOrderBurst` for detecting active market-order burst state.
  - **L28–31:** Imports from `../ui/components/androidKeyboardGlideState`: `deferUntilAndroidKeyboardGlideSettled` and `isAndroidKeyboardGlidePaused` for detecting Android keyboard animation state.
  - **L33–36:** Type definition `IosScrollPauseModule` requiring `isIosScrollPaused()` and `subscribeIosScrollPause(listener)` methods for iOS scroll deceleration detection.
  - **L38:** Module-level cache variable `cachedIosScrollPause` initialized to `null | undefined` for lazy-loading iOS scroll pause module.
  - **L39–54:** Function `getIosScrollPause()` implementing lazy module loading with try-catch, checking for required function properties before casting to full type or falling back to `null`.
  - **L56–58:** Function `isIosScrollBusy()` checking if iOS scroll pause state module exists and returns `isIosScrollPaused() === true`.
  - **L60–64:** Type definition `StoreApi<S>` defining minimal Zustand store interface with `getState()` and `subscribe(listener)` methods.
  - **L66–72:** Export type `BurstCoalescedSubscribeOptions<S>` with optional fields: `fallbackMs` (wait time), `maxDeferMs` (hard deferral cap), `isDeferred` (custom per-transition deferral check).
  - **L74–77:** Export type `BurstCoalescedSubscribeController` with a `reset()` method for store teardowns like logout to discard pending flushes.
  - **L79–80:** JSDoc explaining `installBurstCoalescedSubscribe` wraps store's `subscribe` method, coalescing UI listeners during market-order bursts while keeping `getState()` immediate.
  - **L81–84:** Export function `installBurstCoalescedSubscribe<S>` signature with `api` parameter and optional `options` parameter with default empty object.
  - **L85:** Configuration variable `fallbackMs` defaulting to 750ms if not provided.
  - **L86:** Configuration variable `maxDeferMs` using `Math.max(fallbackMs, options.maxDeferMs ?? 2500)` ensuring max is at least fallback duration.
  - **L87–92:** State variables: `listeners` Set for registered subscribers, `deferredPrevState` for pending state, `notifyTimer` for scheduled flush, `burstUnsubscribe` and `iosScrollUnsubscribe` for cleanup functions, `deferStartedAtMs` for tracking defer start time.
  - **L94–104:** Function `clearWakeup()` unsubscribing from burst and iOS scroll-pause watchers, setting both unsubscribe refs to `null`.
  - **L106–112:** Function `clearTimer()` clearing the scheduled fallback flush delay timer and setting `notifyTimer` to `null`.
  - **L114–115:** JSDoc explaining `flush` delivers latest merged state to listeners once burst clears or safety cap is reached.
  - **L116–123:** Function `flush()` calling `clearTimer()`, checking if `deferredPrevState` exists, clearing wakeup and resetting timer if no deferred state.
  - **L125–130:** Comment explaining snooze behavior when burst, Android keyboard glide, or iOS scroll is active under safety cap; code checking multiple conditions with `Date.now() - deferStartedAtMs < maxDeferMs`.
  - **L131–133:** Conditional checking `isAndroidKeyboardGlidePaused()` and calling `deferUntilAndroidKeyboardGlideSettled(flush)`.
  - **L134–148:** Conditional iOS scroll handling: checking `isIosScrollBusy() && !iosScrollUnsubscribe`, subscribing to pause events, calling `clearTimer()` and scheduling 16ms delay on unpause, with comment about staggering flush 1 frame behind QuoteRow live commits.
  - **L149–153:** Calculating `nextDelayMs` based on market burst state: 80-250ms range with 50ms buffer if burst active, otherwise 120ms; creating timer with `unref()` to prevent Node.js process hold.
  - **L155:** Early return preventing duplicate flush execution.
  - **L158–169:** Comment explaining notification delivery with newest state and pre-burst state; clearing wakeup, resetting state, getting `latestState`, iterating listeners with try-catch isolation for failures.
  - **L172–173:** JSDoc explaining `schedule` arms immediate burst-end wakeup listener and backup delay timer.
  - **L174–177:** Function `schedule()` setting `deferStartedAtMs` to `Date.now()` if currently zero.
  - **L179–182:** Checking busy states: `marketBusy`, `keyboardBusy`, `iosScrollBusy`, and combined `busy` flag.
  - **L183–195:** Market burst subscription logic: subscribing when market is busy and not already subscribed, unsubscribing when market becomes inactive.
  - **L197–213:** iOS scroll subscription logic mirroring market burst pattern: subscribing/unsubscribing based on scroll busy state, scheduling 16ms flush on unpause.
  - **L215–217:** Calling `deferUntilAndroidKeyboardGlideSettled(flush)` when keyboard is busy.
  - **L219–221:** Early return if timer exists and system is busy to prevent duplicate scheduling.
  - **L223–230:** Calculating delay based on busy state: market uses fallback+50ms, keyboard/scroll uses min(fallback, 480), otherwise 0; creating timer with `unref()`.
  - **L233–236:** Comment explaining raw subscription intercepts Zustand updates, deferring during market bursts, keyboard glides, iOS scrolls, or custom predicates.
  - **L236–260:** Raw Zustand subscription callback: checking defer conditions, storing `deferredPrevState`, calling `schedule()`, or clearing timers and notifying listeners immediately if no defer needed.
  - **L262–269:** Replacing store's public `subscribe` method with coalesced listener registry using `Set` for listener management.
  - **L271–279:** Exposing `reset` method for store teardowns/logouts: clearing timer, wakeup, resetting state and deferred state.
  - **L282–288:** JSDoc explaining `installAndroidKeyboardGlideCoalescedSubscribe` is a lightweight wrapper coalescing only across Android/iOS keyboard glides.
  - **L289–292:** Export function signature `installAndroidKeyboardGlideCoalescedSubscribe<S>` with api parameter and optional maxDeferMs option.
  - **L293–296:** Setting `maxDeferMs` to min 500ms or option, and `iosScrollMaxDeferMs` to max 2600ms to match iOS scroll watchdog preventing mid-scroll stalls.
  - **L297–301:** State variables: `listeners` Set, `deferredPrevState`, `notifyTimer`, `iosScrollUnsubscribe`, `deferStartedAtMs`.
  - **L303–308:** Function `clearTimer()` clearing notification timer.
  - **L310–315:** Function `clearIosScrollWakeup()` unsubscribing from iOS scroll pause events.
  - **L317–324:** Function `flush()` clearing timer, checking deferred state, clearing wakeup, resetting defer timer if no deferred state exists.
  - **L325–331:** Checking scroll busy state, calculating effective max defer, checking defer conditions with elapsed time.
  - **L332–352:** Conditional handling for keyboard and iOS scroll: deferring via Android method, subscribing to iOS scroll pause, scheduling 16ms flush on unpause, calculating remaining time, early return.
  - **L353–364:** Clearing wakeup, resetting state, notifying listeners with latest state and try-catch isolation.
  - **L366–412:** Raw Zustand subscription callback: checking keyboard/scroll busy state, storing deferred state, calling defer methods, scheduling timers with `unref()`, or notifying immediately if no defer.
  - **L414–419:** Replacing store's public `subscribe` with coalesced listener registry.
  - **L421–428:** Returning reset method clearing timer, iOS scroll wakeup, deferred state, and start time.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module operates purely on local store subscription management and does not make any network calls or interact with backend APIs directly.

- **Strengths:**
  - L86: Using `Math.max(fallbackMs, options.maxDeferMs ?? 2500)` prevents misconfiguration where max could be less than fallback.
  - L144, 206, 230, 343, 350, 398: Calling `unref()` on timers prevents Node.js process from being held open unnecessarily.
  - L164–168: Try-catch isolation around listener invocations prevents one screen's failure from breaking other screens.
  - L126–129: Multiple defer condition checks (market burst, Android keyboard, iOS scroll) provide comprehensive deferral detection.
  - L296: Setting iOS scroll max defer to 2600ms prevents mid-scroll stalls during long momentum flings.
  - L237–260: Separating raw subscription from public subscription interface allows flexible coalescing strategy changes.

- **Issues, Bugs & Risks:**
  - L44–45: Using `require()` with eslint-disable comment is a runtime dynamic import that may cause issues with bundlers or tree-shaking.
  - L237–260: No protection against recursive `flush()` calls if a listener triggers a state change that re-enters the subscription callback.
  - L184–191: Race condition between `subscribeMarketOrderBurst` callback firing and checking `isMarketOrderBurstActive()` — callback may fire after burst state changes.
  - L367–412: Similar to L237–260, no recursion protection if listener causes state change during notification.
  - L87, 297: Using `Set` for listeners could cause iteration order issues if listeners modify the Set during iteration.
  - L92, 301: Tracking `deferStartedAtMs` as absolute timestamp may drift if system clock changes.

- **Recommended Changes & Improvements:**
  - Replace dynamic `require()` with conditional static imports or module-level feature detection to avoid bundler issues.
  - Add recursion guards in `flush()` using a flag to prevent re-entrant execution during listener iteration.
  - Clone the `listeners` Set before iteration using `[...listeners]` to prevent mutation issues during notification.
  - Add tests for edge cases where listeners unsubscribe during notification delivery.
  - Consider using monotonic time source (e.g., `performance.now()`) instead of `Date.now()` to avoid clock drift issues.
  - Add comprehensive unit tests for race conditions between burst state changes and subscription callbacks.
  - Document the expected behavior when multiple coalescing strategies (market burst + keyboard + iOS scroll) overlap to clarify interaction semantics.

---

## `src/state/terminalJournalSecurity.ts` (Lines 1–17 of 17)

- **Purpose:** This file wraps the `redactSensitiveString` utility into `sanitizeTerminalJournalMessage` to ensure every message written to the AsyncStorage-persisted terminal journal has tokens, passwords, and URL query values stripped before reaching disk.

- **Why We Use It:** Security-critical requirement: terminal journal messages may contain sensitive user data (credentials, API tokens, session identifiers) that must never be persisted to AsyncStorage in plaintext. This module enforces sanitization at the write boundary, preventing credential leakage to persistent storage.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** File header comment explaining this file wraps `redactSensitiveString` into `sanitizeTerminalJournalMessage` for stripping tokens, passwords, and URL query values from journal messages before they reach disk.
  - **L10–11:** Import statement importing `redactSensitiveString` from `../utils/securityRedaction` — the shared security redaction utility that performs the actual sensitive data scrubbing.
  - **L13–16:** Export const `sanitizeTerminalJournalMessage` accepting `message: unknown` parameter, with JSDoc comment on L13 stating AsyncStorage-backed journal messages must never persist credentials.
  - **L15:** Inline comment explaining the function coerces `message` to a string (defaulting nullish values to empty string) and scrubs any sensitive tokens/queries.
  - **L16:** Implementation calling `redactSensitiveString(String(message ?? ''))` — converts message to string with nullish coalescing fallback to empty string, then applies redaction.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file operates purely on string transformation with no network calls or backend interactions.

- **Strengths:**
  - L14: Using `unknown` type parameter enforces type safety at compile time while allowing flexible runtime input validation.
  - L16: Using `?? ''` nullish coalescing operator handles both `null` and `undefined` gracefully, preventing runtime errors.
  - L13: Clear JSDoc comment explicitly states the security requirement (never persist credentials).
  - Single Responsibility: This module has exactly one purpose — sanitizing journal messages — making it easy to audit and verify.

- **Issues, Bugs & Risks:**
  - L16: If `message` is a complex object (not coercible to meaningful string), `String(message)` produces `"[object Object]"` which is unhelpful for debugging but also loses context.
  - No validation that `redactSensitiveString` exists or is properly imported — if the import fails, the export will throw at runtime.
  - No logging or telemetry on redaction events — difficult to audit what sensitive data was removed.
  - No tests mentioned in this slice — security-critical code should have comprehensive test coverage.

- **Recommended Changes & Improvements:**
  - Add type narrowing for non-string inputs (e.g., check `typeof message === 'string'` before calling `String()`).
  - Consider adding optional logging parameter to track redaction events for security auditing (with sensitive data redacted in logs).
  - Add unit tests covering: normal messages, messages with tokens, messages with passwords, messages with URLs containing query parameters, null/undefined inputs, and complex object inputs.
  - Document the specific patterns `redactSensitiveString` removes (e.g., "Bearer tokens", "password=xyz", "api_key=abc123") to clarify expected behavior.
  - Consider adding a test helper that verifies no known sensitive patterns exist in sanitized output.


---
<!-- chunk:m07-c030 in=9703 out=5124 verified=true -->

## `src/state/terminalJournalState.ts` (Lines 1–650 of 1066)

- **Purpose:** This file defines the persisted Zustand store `useTerminalJournalState` for the local MT5-style Terminal Journal feature. It manages journal entries across six source categories (`Trades`, `Accounts`, `Actions`, `Terminal`, `Network`, `Notes`), caps entries at 500 within a 90-day rolling window, persists to AsyncStorage via a deferred JSON storage adapter, and back-fills round-trip latency measurements onto request rows once their responses arrive. It also provides exported imperative helpers (`addTerminalJournalEntry`, `recordAppActionJournalEvent`) for non-component callers, and a pending-request correlation system (`pendingRequests` map) that pairs request/response pairs for latency attribution across order, close, and modify flows.

- **Why We Use It:** The Terminal Journal is a local audit log that gives traders visibility into every action in the app—trade placements, account switches, errors, and gateway round-trip latencies. The Zustand + persist pattern is chosen because: (1) journal data must survive app restarts, (2) writes are high-frequency during trade bursts, and (3) the `persist` middleware integrates cleanly with a custom deferred storage adapter to avoid blocking UI frames during AsyncStorage I/O. The burst coalescing (`installBurstCoalescedSubscribe`) and deferred flush mechanisms are critical for preventing UI jank when 50–100 journal entries are added in rapid succession during market order bursts.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L24:** File header comment block. Describes the file's responsibilities: persisted Zustand store for local MT5-style journal, 500-entry / 90-day retention, deferred JSON storage, pending request latency tracking, and WebSocket execution event matching by `client_order_id`. Also describes the UI integration—feeds the Journal screen's log rows, filter tabs, severity badges, origin tags, and LATENCY column at 0.1ms precision.

  - **L26–L54:** Import block. Imports `AsyncStorage` (L27) for on-device persistence, `create` and `persist` from Zustand (L30–L33), `createDeferredJsonStorage` adapter (L36), burst state utilities `isMarketOrderBurstActive` and `subscribeMarketOrderBurst` (L39–L42), `installBurstCoalescedSubscribe` (L43), `scheduleAfterVisualFrame` (L44), `resolveTradingLogin` (L47), `sanitizeTerminalJournalMessage` (L50), `getApiLatencyNow` (L53, though notably never used in this slice), and `recordTradeJournalLatencyMs` (L54). Each import has an inline comment explaining its purpose.

  - **L57:** `TerminalJournalSource` type—union of `'Trades' | 'Accounts' | 'Actions' | 'Terminal' | 'Network' | 'Notes'`. This is the category taxonomy used by Journal screen filter tabs.

  - **L60:** `TerminalJournalLevel` type—union of `'info' | 'success' | 'error'`. Controls row icon and badge color in the UI.

  - **L62–L68:** `TerminalJournalOrigin` type—`'Gateway' | 'Terminal'`. The doc comment explains that `Gateway` rows come from the phone's own request/response cycle, while `Terminal` rows come from backend realtime execution events matched by `client_order_id`.

  - **L70–L96:** `TerminalJournalEntry` type definition. Fields: `id` (FlatList keying + latency back-patching), `createdAt` (ISO-8601 timestamp), `source` (category), `level` (severity), `message` (redacted human-readable text), optional `accountLogin` (active account scoping), optional `latencyMs` (0.1ms precision round-trip latency), optional `origin` badge. Each field has inline comments explaining its UI role.

  - **L98–L102:** `TerminalJournalEntryInput` type—`Omit<TerminalJournalEntry, 'id' | 'createdAt'>` with optional `id` and `createdAt` overrides. Used by `addEntry` to allow auto-generation of IDs and timestamps when callers omit them.

  - **L104–L115:** `MarketOrderJournalPayload` type. Describes the input shape for market order journal formatting and latency pairing. Fields: `account_login`, `symbol`, `side`, `volume`, `price_sl`, `price_tp`, and `started_at_ms` (drives entry latency calculation). The `started_at_ms` field is documented as `Date.now()` when the order request started.

  - **L117–L131:** `MarketOrderJournalResponse` type. Subset of market order HTTP response fields used for journal formatting: `account_login`, `symbol`, `side`, `volume`, `price`, `price_open`, `price_current`, `ticket`, `order_ticket`, `position_ticket`, `message`, `status`.

  - **L133–L139:** `PositionModifyJournalPayload` type. Describes SL/TP/trailing-stop modification request payloads: `price_sl`, `price_tp`, `trailing_stop`, `trailing_step`.

  - **L141–L160:** `PositionJournalResponse` type. Subset of position close/modify HTTP response fields including `volume_closed`, `volume_total`, `price_close` in addition to the common fields (`account_login`, `symbol`, `side`, `volume`, `price`, `price_open`, `price_current`, tickets, `message`, `status`).

  - **L162–L173:** `ProtectionTriggeredJournalPayload` type. Realtime event payload when server-side SL or TP closes a position. Fields: `ticket`, `position_ticket`, `account_login`, `symbol`, `price_close`, `price`, `reason`, `type`, `event`.

  - **L175–L191:** `TerminalJournalState` type. Zustand store shape with: `entries` array (newest-first list), `addEntry` (prepend + prune), `clearEntries` (wipe all), `setEntryLatency` (back-fill `latencyMs` onto existing row), `pruneExpiredEntries` (remove 90-day-old or excess 500-cap entries). Each method has inline comments describing its UI purpose.

  - **L194:** `TERMINAL_JOURNAL_MAX_ENTRIES = 500` constant. Maximum entries retained in memory and AsyncStorage.

  - **L197:** `TERMINAL_JOURNAL_RETENTION_DAYS = 90` constant. Rolling retention window in days.

  - **L200:** `journalEntrySequence` module-level counter. Monotonically cycling modulo 100000, appended to generated entry IDs to prevent same-millisecond collisions.

  - **L204–L210:** `pendingRequests` module-level `Map<string, { startedAtMs, entryId, gatewayLatencyMs? }>`. Tracks in-flight request rows waiting for their results. The comment notes this mirrors the web terminal's latency tracking pattern.

  - **L213:** `PENDING_REQUEST_MAX = 50` constant. Maximum simultaneous in-flight requests tracked.

  - **L216–L218:** `roundLatencyMs` function. Rounds latency to 0.1ms precision using `Math.round(latencyMs * 10) / 10`, clamped to minimum 0.

  - **L221–L227:** `measureLatencyMs` function. Computes elapsed milliseconds from `startedAtMs` to `Date.now()`. Returns `undefined` if `startedAtMs` is not a finite number, otherwise returns `Math.max(0, Math.round(Date.now() - startedAtMs))`.

  - **L230–L237:** `markRequestStarted` function. Registers a new pending request in the map, deletes any existing entry with the same key first, then evicts the oldest entry if the map exceeds `PENDING_REQUEST_MAX` (50).

  - **L240–L256:** `takeRequestLatencyMs` function. Consumes a pending request by key, deletes it from the map, prefers `gatewayLatencyMs` over `measureLatencyMs(startedAtMs)`, and back-fills the result onto the journal entry via `useTerminalJournalState.getState().setEntryLatency()`.

  - **L259–L265:** `noteGatewayLatencyMs` function. Records a gateway round-trip duration onto a pending request entry. Validates `durationMs` is finite and ≥ 0. The comment notes "last response wins" for symbol retry scenarios.

  - **L267–L283:** Three exported convenience functions: `recordMarketOrderGatewayLatency` (key: `order:${started_at_ms}`), `recordClosePositionGatewayLatency` (key: `close:${ticketId}`), `recordModifyPositionGatewayLatency` (key: `modify:${ticketId}`). All delegate to `noteGatewayLatencyMs`. These are the public API for reporting POST /orders, close-position, and modify-position round trips.

  - **L285–L294:** `ACCOUNT_FLOW_PREFIXES` array and `getAccountFlowKey` function. Maps account journal messages to flow correlation keys. Prefixes are ordered longest-first: `'broker detail login'`, `'demo account'`, `'account switch'`, `'login'`—ensuring "broker detail login" is not matched as just "login". Returns keys like `'account:login'`.

  - **L296–L300:** `createEntryId` function. Generates unique IDs using the pattern `terminal-${source.toLowerCase()}-${Date.now()}-${sequence}` where `sequence` is the cycling `journalEntrySequence` counter modulo 100000.

  - **L302–L317:** `parsedEntryTimeCache` WeakMap and `parseEntryTimeMs` function. Caches parsed epoch milliseconds per entry object to avoid repeated `Date.parse` calls during retention filtering. Falls back to 0 for unparseable timestamps.

  - **L319–L324:** `getLocalDayStartMs` function. Returns local midnight (00:00:00.000) for a given `nowMs` by creating a Date and calling `setHours(0, 0, 0, 0)`.

  - **L326–L331:** `getRetentionStartMs` function. Computes the 90-day rolling window start: local day start minus `(TERMINAL_JOURNAL_RETENTION_DAYS - 1)` days, i.e., 89 days back from today's midnight.

  - **L333–L340:** `retainRecentEntries` function. Filters entries within the retention window using `parseEntryTimeMs`, then slices to `TERMINAL_JOURNAL_MAX_ENTRIES` (500). This is the core pruning logic.

  - **L342–L352:** `normalizeAccountLogin` function. Resolves a trimmed account login from explicit value or falls back to `resolveTradingLogin()` for the active trading session.

  - **L354–L358:** `normalizeSymbol` function. Trims a symbol string, returns `undefined` for blank/empty strings.

  - **L360–L363:** `normalizeSide` function. Normalizes order side to `'buy'` or `'sell'`, defaulting to `'buy'` for unrecognized values.

  - **L365–L368:** `formatLoginPrefix` function. Formats MT5-style `'12345': ` prefix prepended to journal messages. Returns empty string if login is undefined.

  - **L370–L378:** `formatVolume` function. Formats positive numeric trade volume to 2 decimal places. Returns `null` for non-finite or ≤ 0 values. Coerces non-number values via `Number(value)`.

  - **L380–L383:** `formatRequiredVolume` function. Wraps `formatVolume` with `'unknown volume'` fallback for null results.

  - **L385–L396:** `formatPrice` function. Formats trade prices with symbol-aware decimal precision: 3 decimals for JPY pairs, 2 decimals for XAU or prices ≥ 100, 5 decimals otherwise. Returns `null` for non-finite or ≤ 0 values.

  - **L398–L408:** `formatStops` function. Formats optional SL/TP stop prices for market order journal messages. Builds comma-separated parts like `, sl: 1.08000, tp: 1.09000`.

  - **L410–L417:** `buildMarketOrderText` function. Builds human-readable market order description like `market BUY 0.01 EURUSD, sl: 1.08000`. Combines side, symbol, volume, and stops.

  - **L419–L423:** `getOrderTicket` function. Extracts string ticket number from response payloads, checking `order_ticket` first, then `ticket`, then `position_ticket`.

  - **L425–L441:** `getErrorMessage` function. Extracts readable error messages from unknown error or Axios-like response objects. Cascading fallback chain: `response.data.message` → `response.data.error` → `data.message` → `data.error` → `message`. Falls back to `'request failed'` for non-string or empty results.

  - **L443–L446:** `TERMINAL_JOURNAL_IDLE_FLUSH_DEBOUNCE_MS = 2_000` constant. 2-second debounce window for coalescing foreground terminal journal writes. Comment explains this prevents 150KB AsyncStorage rewrites on every tap.

  - **L449–L507:** `scheduleTerminalJournalFlush` function. Complex deferred flush scheduling:
    - **L450–L461:** Non-burst path: schedules a debounced flush after `TERMINAL_JOURNAL_IDLE_FLUSH_DEBOUNCE_MS`, then after a visual frame via `scheduleAfterVisualFrame`. Returns a cancel function that clears both timer and frame.
    - **L463–L506:** Burst path: when `isMarketOrderBurstActive()` is true, subscribes to `subscribeMarketOrderBurst` and waits for the burst to end. Has a 2500ms safety timeout. The `finish` closure clears the subscription, timer, and schedules the action after a visual frame. Uses `done` flag for idempotency.

  - **L509–L514:** `terminalJournalPersistence` creation. Instantiates the deferred JSON storage adapter for `'terminalJournalEntries'` in AsyncStorage, with error logging, the burst-aware flush scheduler, and the storage key name.

  - **L517:** `flushTerminalJournalStorage` export. Exposes the manual flush helper for tests and shutdown hooks.

  - **L520–L595:** Zustand store creation via `create<TerminalJournalState>()(persist(...))`:
    - **L523:** Initial state: `entries: []`.
    - **L526–L557:** `addEntry` implementation. Sanitizes message via `sanitizeTerminalJournalMessage`, auto-generates `id` and `createdAt` if omitted, conditionally includes `latencyMs` (rounded) and `origin` via spread. For `Trades` source entries with latency, also calls `recordTradeJournalLatencyMs` for connection latency tracking. Prunes via `retainRecentEntries([next, ...state.entries])`—newest-first ordering.
    - **L560:** `clearEntries`: wipes all entries to `[]`.
    - **L563–L583:** `setEntryLatency` implementation. Finds entry by `id`, returns unchanged state if not found or latency is not finite. Creates a new array via `slice()`, immutably updates the entry's `latencyMs`. For `Trades` source, also records via `recordTradeJournalLatencyMs`.
    - **L586–L587:** `pruneExpiredEntries`: delegates to `retainRecentEntries`.
    - **L589–L594:** Persist config: name `'terminalJournalEntries'`, custom `terminalJournalPersistence.storage`, partialize to only `{ entries: state.entries }`.

  - **L597–L600:** `installBurstCoalescedSubscribe` call. Installs burst-coalesced subscribe on the store with 1000ms fallback and 2500ms max defer, batching multiple rapid state updates during trade bursts.

  - **L602–L605:** `addTerminalJournalEntry` export. Convenience imperative wrapper around `useTerminalJournalState.getState().addEntry()`.

  - **L607–L642:** `recordAppActionJournalEvent` export. Records general app action/account flow events. Trims message, normalizes account login, creates entry ID, and for `Accounts` source with flow keys: if message contains "requested" it marks the request as started; otherwise it tries to consume the pending request's latency. Formats the final message with login prefix.

  - **L644–L650:** `recordAccountJournalEvent` export signature (incomplete—slice ends at line 650). Records an `'Accounts'` source entry with optional `level` and `accountLogin` parameters.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - POST `/orders` — referenced by `recordMarketOrderGatewayLatency` (L272) for market order round-trip latency tracking.
  - Response contract fields referenced: `order_ticket`, `ticket`, `position_ticket`, `message`, `status` (L118–L131).
  - Close-position and modify-position flows reference `ticket` / `order_ticket` / `position_ticket` in response payloads (L155–L159).
  - No direct HTTP calls are made in this file—only latency recording and journal entry creation.

- **Strengths:**
  - **L200, L298–L299:** Cycling sequence counter modulo 100000 prevents same-millisecond ID collisions while keeping IDs bounded.
  - **L204–L210, L230–L237:** `pendingRequests` map with `PENDING_REQUEST_MAX = 50` eviction prevents unbounded memory growth from orphaned requests.
  - **L302–L317:** WeakMap caching of parsed timestamps avoids redundant `Date.parse` calls during pruning—elegant performance optimization.
  - **L443–L507:** Sophisticated burst-aware deferred flush scheduling prevents UI jank during trade bursts by deferring AsyncStorage writes until the burst ends or a 2500ms safety timeout fires.
  - **L535–L538:** Security sanitization of every message via `sanitizeTerminalJournalMessage` before persistence protects against credential leakage in AsyncStorage.
  - **L526–L557:** Immutably constructs entries with spread syntax, conditionally including optional fields—clean and predictable.
  - **L393:** Symbol-aware price formatting (JPY=3, XAU≥100=2, else=5 decimals) is domain-appropriate for a trading terminal.

- **Issues, Bugs & Risks:**
  - **L53:** `getApiLatencyNow` is imported but never used anywhere in this slice (L1–L650). This is a dead import that increases bundle size.
  - **L250–L252:** In `takeRequestLatencyMs`, the function calls `useTerminalJournalState.getState().setEntryLatency(pending.entryId, latencyMs)`. If the entry with `pending.entryId` has already been pruned (e.g., by `clearEntries` or retention), `setEntryLatency` silently returns unchanged state (L566–L568 guard), which is correct but could mask timing bugs where latency is lost.
  - **L234:** `pendingRequests.keys().next().value` relies on Map insertion order for eviction. This is correct per spec but the `undefined` check on L235 is defensive coding against an empty map, which can't happen if `pendingRequests.size > PENDING_REQUEST_MAX` (50 > 50 is false for a map of size 51 with keys iteration). This is fine.
  - **L578:** In `setEntryLatency`, the `createdAt` passed to `recordTradeJournalLatencyMs` uses `new Date().toISOString()` rather than the entry's actual `createdAt`. This means the connection latency tracker gets the wall-clock time of the latency update, not the entry creation time. This may cause incorrect deduplication in the connection latency tracker.
  - **L555:** `retainRecentEntries` is called with `[next, ...state.entries]` which creates a new array each time `addEntry` is called. During bursts of 50–100 entries, this is O(n) per add due to the spread + filter + slice. The `installBurstCoalescedSubscribe` (L597–L600) mitigates notification overhead but not the computational cost of the array operations.
  - **L628:** The regex `/\brequested\b/i` in `recordAppActionJournalEvent` could match unintended messages containing the word "requested" in non-flow contexts (e.g., "The user requested help"). This could incorrectly start a pending request tracking entry.

- **Recommended Changes & Improvements:**
  - **Remove unused import at L53:** `getApiLatencyNow` is imported but never referenced—remove it to reduce bundle size.
  - **L578:** Consider using `entries[index].createdAt` instead of `new Date().toISOString()` for the `createdAt` parameter in `recordTradeJournalLatencyMs` to maintain consistency with the entry's original creation time.
  - **L628:** Consider using a more specific pattern match (e.g., matching against known flow key prefixes) rather than a generic `\brequested\b` regex to avoid false positives in non-account-flow messages.
  - **Performance:** For high-volume journal entry bursts, consider batching multiple `addEntry` calls into a single `set()` call to reduce intermediate state updates and array copying.
  - **Memory safety:** The `parsedEntryTimeCache` WeakMap (L303) is well-designed for cleanup, but if entries are frequently re-created (e.g., via `slice()` in `setEntryLatency` at L570), the WeakMap entries for old objects become unreferenced and will be GC'd—this is correct behavior but worth documenting.


---
<!-- chunk:m07-c031 in=6911 out=4304 verified=true -->

## `src/state/terminalJournalState.ts` (Lines 651–1066 of 1066)

- **Purpose:** This file segment is the latter portion of the terminal journal state module, providing structured journal entry recording for trading operations. It covers market order lifecycle (request → success/failure), realtime WebSocket execution event correlation via a watch-map pattern, close-position logging, stop-loss/take-profit protection trigger logging, and position modification logging. It forms the audit trail layer of the RTX5 mobile trading terminal, translating raw API and WebSocket events into human-readable journal rows with latency tracking.

- **Why We Use It:** Traders need a real-time, scannable log of every trade action taken within the app — request submissions, gateway responses, backend execution confirmations, errors, and SL/TP triggers. This module decouples journal entry creation from UI rendering, allowing multiple call sites (order submission, WebSocket event handlers, error callbacks) to inject journal rows consistently. The `ExecutionWatch` pattern specifically bridges the gap between optimistic HTTP request timing and the asynchronous backend confirmation that arrives over WebSocket, ensuring latency is measured correctly and duplicate/stale entries are pruned.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–658:** Closes a function that delegates to `recordAppActionJournalEvent` with `source: 'Accounts'`, `level: options?.level ?? 'info'`, optional `accountLogin`, and the `message` parameter. This is an account-related action journal entry (e.g., login/logout events), distinct from the trade entries that follow.

  - **L660–663:** Helper function `takeOrderLatencyMs` resolves latency for market order entries. It first attempts `takeRequestLatencyMs` using the key `order:${payload.started_at_ms}` (paired with `markRequestStarted`), then falls back to `measureLatencyMs(payload.started_at_ms)` if no tracked request exists. The `??` operator provides the fallback cleanly.

  - **L665–680:** `recordMarketOrderJournalRequest` logs a `'Trade started: market BUY/SELL ...'` info-level journal row. It normalizes `account_login` (L667), generates a unique entry `id` via `createEntryId('Trades')` (L668), conditionally registers latency start tracking if `payload.started_at_ms` is defined (L669–671), then adds the journal entry with the formatted login prefix and trade text (L673–679).

  - **L682–720:** `recordMarketOrderJournalSuccess` logs the Gateway pair on successful market order HTTP responses. It normalizes login, symbol, side, and volume from the response falling back to the payload (L687–690). The comment at L692–696 explains the "Timing / filled" pair pattern and notes that the "Order executed" row comes separately from the realtime execution event. It resolves latency via `takeOrderLatencyMs` (L697), builds trade text (L698), then adds two separate entries: a "Timing" entry (L699–706) and a "filled" entry with optional price and ticket (L708–719). The `getOrderTicket` helper extracts the ticket, and `formatPrice` handles optional price fields (`price ?? price_open ?? price_current`).

  - **L722–725:** Private helper `formatTradeText` concatenates `side`, `symbol`, and `volume` into a single string, then collapses any multiple whitespace into single spaces via `.replace(/\s+/g, ' ')` to handle cases where symbol is undefined.

  - **L727–736:** Block comment explaining the terminal execution rows concept: each trade command carries a `client_order_id` that the backend echoes on realtime position events (v3 contract). Matching this ID produces the "Order executed" row with latency measured as send-to-event time.

  - **L738–748:** Type definition `ExecutionWatch` stores metadata for pending execution confirmations: `kind` ('order' or 'close'), `sentAtMs`, `expiresAtMs`, and optional fields for `accountLogin`, `side`, `symbol`, `volume`, and `ticket`. This is the core data structure for correlating async confirmations.

  - **L750–751:** Module-level `Map<string, ExecutionWatch>` called `executionWatches` holds all active watches, keyed by `clientOrderId`. Using a `Map` ensures O(1) lookup and insertion.

  - **L753–754:** `EXECUTION_WATCH_TTL_MS = 60_000` — watches expire after 60 seconds (the comment mentions ~30s for backend confirmation but uses 60s as a generous TTL to avoid false eviction).

  - **L756–757:** `EXECUTION_WATCH_MAX = 50` — caps the number of concurrent watches to prevent unbounded memory growth in case confirms are lost or delayed.

  - **L759–770:** `pruneExecutionWatches(nowMs)` performs two cleanup passes: first removes all watches where `expiresAtMs <= nowMs` via iteration and `delete` (L761–763), then trims the map to `EXECUTION_WATCH_MAX` by evicting the oldest entries (insertion-ordered `Map` semantics) until size is within bounds (L765–769). The `undefined` check at L767 guards against premature termination.

  - **L772–778:** `addExecutionWatch(clientOrderId, watch)` creates a new watch entry. It trims the ID (L774), validates that `id` is non-empty and `sentAtMs` is finite (L775), prunes expired watches using `sentAtMs` as the reference time (L776), then stores the watch with `expiresAtMs` computed as `sentAtMs + EXECUTION_WATCH_TTL_MS` (L777).

  - **L780–794:** Exported `watchMarketOrderExecution` registers a watch for market orders. It takes `clientOrderId`, `payload`, and an optional `sentAtMs` defaulting to `getApiLatencyNow()`. The watch is configured with `kind: 'order'` and populated with normalized account login, side, symbol, and raw volume from the payload (L786–793). The JSDoc comment clarifies this is called right before `POST /orders`.

  - **L796–808:** Exported `watchClosePositionExecution` registers a watch for position closes. Similar structure but `kind: 'close'`, uses `normalizeAccountLogin()` with no argument (likely defaults to the current user), and stores the ticket as a string (L802–807).

  - **L810–814:** Two regex constants: `ORDER_EXECUTION_EVENT = /(opened|increased|decreased|reversed)$/` matches realtime event names for order execution confirmations, and `CLOSE_EXECUTION_EVENT = /(closed|partial\.close)$/` for close confirmations. The `$` anchor ensures exact suffix matching.

  - **L816–877:** `recordTerminalExecutionEvent` is the core function that writes the "executed" journal row when a realtime WebSocket event echoes a watched `clientOrderId`. It trims the ID (L826), returns false if absent (L827), prunes watches using current time (L828–829), looks up the watch in the map (L830), returns false if not found (L831). It determines whether the event name matches the expected pattern based on `watch.kind` (L832–835). If the event doesn't match, it returns false (L837). On match, it deletes the watch from the map to prevent duplicate entries (L838). It safely extracts event data as a plain object (L840–842), then resolves `symbol`, `ticket`, and `login` from the event data with fallback to watch metadata (L844–852). Latency is computed as `nowMs - watch.sentAtMs` (L854). The message is formatted differently for 'order' vs 'close' kinds (L856–865): orders show `side`, `symbol`, `volume`, `price`, and `ticket`; closes show `ticket`, `symbol`, and `price`. Finally, it adds a journal entry with `origin: 'Terminal'` (L867–874) and returns true (L876).

  - **L879–892:** `recordMarketOrderJournalFailure` logs error-level journal entries when market order requests fail. It normalizes login (L884), adds the entry with `takeOrderLatencyMs(payload)` for latency (L889), and formats the message as `"<buildMarketOrderText> failed: <error>"` (L890).

  - **L894–915:** `recordClosePositionJournalRequest` logs a close-position request info row. It normalizes login (L899), builds optional context like `by #<ticketBy>` or `volume <vol>` (L900–904), creates an entry ID (L906), marks latency start with key `close:${ticketId}` (L907), and adds the info-level entry (L908–914).

  - **L917–938:** `recordClosePositionJournalSuccess` logs a success row for closed positions. It resolves login, symbol, ticket, close price, and volume from the response with multiple fallback fields (e.g., `price_close ?? price ?? price_current`, `volume_closed ?? volume ?? volume_total`) (L922–927). It formats optional volume/symbol/price text (L928–930), then adds a success entry with latency from `takeRequestLatencyMs('close:${ticketId}')` (L931–937).

  - **L940–953:** `recordClosePositionJournalFailure` logs error-level entries for failed position closes. It mirrors the market order failure pattern: normalize login (L945), take latency (L950), format error message (L951).

  - **L955–997:** `recordProtectionTriggeredJournalEvent` logs SL/TP trigger events from broker-side protection orders. The JSDoc at L955–958 emphasizes this is fed only by owner-checked realtime events, never predicted. It extracts `ticket` from `payload.ticket ?? payload.position_ticket` (L965–968), returns early if ticket is empty (L970–972). It normalizes login (L974), symbol (L975), and the event type string (L976–979) — the event string is lowercased and punctuation/whitespace is replaced with underscores. The trigger label is determined as 'TP' if the normalized event contains 'tp', otherwise 'SL' (L981). An optional backend reason is trimmed to 160 characters (L982–984). The message includes ticket, symbol, trigger label, reason, and price (L986–996).

  - **L999–1024:** `recordModifyPositionJournalRequest` logs position modification requests. It normalizes login (L1004), builds detail parts from `price_sl`, `price_tp`, and `trailing_stop` (L1005–1012). If no SL/TP/trailing stop is specified, the detail defaults to `'remove sl/tp from'` (L1014). It creates an entry ID, marks latency start with key `modify:${ticketId}`, and adds the info-level entry (L1015–1023).

  - **L1026–1048:** `recordModifyPositionJournalSuccess` logs successful position modifications. It resolves login, symbol, and ticket from the response with fallbacks (L1032–1034). It formats SL and TP from response or payload (L1035–1036), builds optional symbol and detail parts (L1037–1040), then adds a success entry with latency from `takeRequestLatencyMs('modify:${ticketId}')` (L1041–1047).

  - **L1050–1065:** `recordModifyPositionJournalFailure` logs error-level entries for failed position modifications. It determines the action verb (`'modify'` vs `'remove sl/tp from'`) based on whether `payload.price_sl` or `payload.price_tp` is truthy (L1057), then adds the error entry with latency and formatted message (L1058–1064).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `POST /orders` is referenced at L780 in a JSDoc comment as the endpoint that `watchMarketOrderExecution` is called before.
  - Close-position and modify-position endpoints are not explicitly named but are implied by `close:${ticketId}` and `modify:${ticketId}` latency keys.
  - Realtime WebSocket events are consumed: event names matching `opened|increased|decreased|reversed` for orders and `closed|partial.close` for closes (L811–814).
  - `ProtectionTriggeredJournalPayload` and `PositionModifyJournalPayload` types define expected response shapes with fields: `ticket`, `position_ticket`, `account_login`, `symbol`, `event`, `type`, `reason`, `price_close`, `price`, `price_sl`, `price_tp`, `trailing_stop`, `volume`, `volume_closed`, `volume_total`, `price_open`, `price_current`.
  - TTL for execution watches: 60,000 ms (L754).
  - No explicit HTTP method, status codes, headers, or retry policies are defined in this slice.

- **Strengths:**
  - **L754, L757:** Reasonable TTL (60s) and max watch count (50) prevent memory leaks from orphaned watches, critical for a mobile app with intermittent connectivity.
  - **L759–770:** Pruning logic is defensive: first removes expired entries, then trims to max, using `Map` insertion-order semantics for predictable eviction.
  - **L838:** Deleting the watch on match prevents duplicate journal entries from repeated WebSocket events — important for reliability.
  - **L840–842:** Safe type-guarded extraction of event data as a plain object prevents crashes from malformed payloads.
  - **L982–983:** Backend reason is sliced to 160 characters, providing a practical bound on journal entry size.
  - **L955–958:** The JSDoc correctly documents that protection-triggered events are only from owner-checked backend events, not client-side predictions — a sound security/contract boundary.
  - **L687–690:** Response fields fall back to payload fields (`response?.field ?? payload.field`), providing resilience against partial responses.
  - Consistent use of `normalizeAccountLogin`, `normalizeSymbol`, `normalizeSide` across all functions ensures uniform data handling.

- **Issues, Bugs & Risks:**
  - **L766:** `executionWatches.keys().next().value` relies on `Map` iteration order being insertion-order. While this is guaranteed by the ECMAScript spec, it is an implementation detail that could be fragile if the `Map` is ever replaced with a different data structure. No comment documents this assumption.
  - **L814:** The `CLOSE_EXECUTION_EVENT` regex uses `partial\.close` with an escaped dot. However, L811's `ORDER_EXECUTION_EVENT` uses `reversed` which could match unintended event names like `unreversed` — though the `$` anchor mitigates most false matches, the naming convention should be documented.
  - **L805:** `normalizeAccountLogin()` is called with no argument in `watchClosePositionExecution` and `recordClosePositionJournalRequest` (L899) and `recordModifyPositionJournalRequest` (L1004). This likely relies on a global/default state, which could produce incorrect login attribution if the default changes between the request and the response/callback.
  - **L1010–1011:** The `trailing_stop` check uses `typeof payload.trailing_stop === 'number' && payload.trailing_stop > 0`, but there's no equivalent check in the success handler (L1026–1048) — the success entry for modify doesn't include trailing stop info, creating an asymmetry between request and success messages.
  - **L957–958:** The comment says "never predicts a close or derives a price from the requested SL/TP" but L986 uses `payload.price_close ?? payload.price` — if the payload only has `price` (not `price_close`), this could be the requested price rather than the executed price, potentially violating the documented contract.
  - **L869:** Latency for execution events is computed as `nowMs - watch.sentAtMs`, but `nowMs` uses `getApiLatencyNow()` (L828) which may or may not be perfectly synchronized with the backend's event emission time. If `getApiLatencyNow()` has drift, the latency value could be misleading.
  - **L1057:** The `request` variable uses `||` for checking `payload.price_sl || payload.price_tp`, which means a `price_sl` of `0` would be falsy and incorrectly classified as `'remove sl/tp from'`. This could produce misleading journal entries if SL=0 is a valid removal operation.

- **Recommended Changes & Improvements:**
  - **L766:** Add a comment documenting the reliance on `Map` insertion-order iteration for eviction, or consider using a sorted array if order guarantees need to be explicit.
  - **L1057:** Use `!= null` instead of `||` for `price_sl`/`price_tp` checks to avoid falsy-zero issues: `payload.price_sl != null || payload.price_tp != null`.
  - **L805/L899/L1004:** Consider passing `accountLogin` explicitly as a parameter rather than relying on a no-argument default, to ensure correct attribution in multi-account scenarios.
  - **L986:** Add explicit documentation or validation about the difference between `price_close` (executed) and `price` (requested) to prevent contract violations.
  - **L1026–1048:** Consider including `trailing_stop` in the success message for modify operations, to maintain symmetry with the request message at L1010–1012.
  - **General:** The module lacks unit test hooks or injectable dependencies for `executionWatches`, making it difficult to test in isolation. Consider exporting the map or providing a reset function for testing.
  - **L846–848:** The null/undefined/empty check for `ticketValue` could be simplified with a utility function if used in multiple places.


---
<!-- chunk:m07-c032 in=8870 out=6306 verified=true -->

## `src/state/themeMode.ts` (Lines 1–432 of 432)

- **Purpose:** This file implements a two-phase theme mode system for a React Native trading terminal app. It maintains an immediate theme clock (`themeMode`) for first-frame chrome updates (drawer, status bar, navigation) and a deferred retained theme clock (`retainedThemeMode`) for heavy retained tab scenes and the Chart WebView. The architecture ensures theme toggles never stutter the primary UI while keeping pre-mounted hidden trees current for native route handoffs. It exposes Zustand-backed state, imperative visual appliers, post-paint task coalescing, and several React hooks for subscribing to theme changes at different priority levels.

- **Why We Use It:** In a mobile trading app with multiple heavy tabs (charts, order books, trade lists), a naive synchronous theme toggle causes frame drops because every retained tab re-renders on the same tick. The two-phase clock separates "urgent chrome" from "deferrable content" so the drawer and status bar update on frame 0 while heavy subtrees settle after the first themed paint. The imperative applier registry (`ImmediateThemeVisualApplier`) exists because native surface styling (status bar tint, native container backgrounds) cannot be expressed through React's declarative rendering and must be invoked synchronously outside React's reconciler. The post-paint coalescing pattern handles rapid toggle sequences (user flicks dark↔light) by deduplicating and settling only the final desired state.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L17:** File-level header comment. Describes the two-phase clock (`themeMode` vs `retainedThemeMode`), the imperative visual appliers, post-paint task coalescing, and the four exported hooks (`useThemeMode`, `useIsDarkTheme`, `useDeferredThemeMode`, `useActiveOrDeferredThemeMode`). Explains the user-facing behavior: drawer toggle updates chrome immediately, retained tabs update after first paint to avoid stutter.

  - **L19–L27:** Imports from `react`: `createContext`, `startTransition`, `useCallback`, `useContext`, `useEffect`, `useRef`, `useState`. Note that `startTransition` is imported but never used in this file — a potential dead import.

  - **L29–L30:** Imports `create` from `zustand` — the factory for creating the global theme mode store.

  - **L32–L33:** Imports `ThemeMode` type (`'dark' | 'light'`) from `./userPreferences/types` — the canonical union type for theme values.

  - **L35–L36:** Imports `scheduleAfterVisualFrame` from `../utils/afterVisualFrame` — a utility that defers callback execution until after the next painted frame in React Native.

  - **L38–L51:** Defines `ThemeModeState` type: the shape of the Zustand store. Contains four properties: `themeMode` (immediate clock), `retainedThemeMode` (post-paint clock), `setImmediateThemeMode` (synchronous updater), and `setRetainedThemeMode` (deferred updater). Comments explain the role of each field.

  - **L53–L54:** Type alias `ImmediateThemeVisualApplier` — a function signature `(mode: ThemeMode) => void` for imperative native/surface styling callbacks (e.g., status bar color changes).

  - **L56–L57:** Type alias `ThemeModePostPaintTask` — a function signature `() => void` for non-visual work (e.g., persistence mirroring) deferred until after the first themed frame.

  - **L59–L60:** Exported type `ThemeModeRenderPriority = 'immediate' | 'retained'`. Determines whether a subtree reads the immediate clock or the deferred retained clock.

  - **L62–L69:** JSDoc explaining retained screen trees use the settled theme clock. Then creates `ThemeModeRenderPriorityContext` — a React context with default value `'immediate'`. Retained screen hosts wrap their subtree in a `<ThemeModeRenderPriorityContext.Provider value="retained">` to switch to the deferred clock.

  - **L71–L72:** Creates `immediateThemeVisualAppliers` — a `Set<ImmediateThemeVisualApplier>` acting as the registry of imperative visual applier callbacks invoked synchronously on theme change.

  - **L74–L75:** Creates `themeModePostPaintTasks` — a `Set<ThemeModePostPaintTask>` queue of post-paint tasks coalesced behind the first themed frame.

  - **L77–L78:** Module-scoped mutable `lastAppliedImmediateVisualMode: ThemeMode | null = null`. Tracks the last mode applied to visual appliers to avoid redundant imperative calls.

  - **L80–L81:** Module-scoped `pendingRetainedThemeMode: ThemeMode | null = null`. Holds the target mode waiting to be committed to `retainedThemeMode` after first paint.

  - **L83–L84:** Module-scoped `themeModePostPaintScheduled = false`. Flag indicating whether a post-paint flush is currently scheduled with `scheduleAfterVisualFrame`.

  - **L86–L87:** Module-scoped `themeModePostPaintFlushing = false`. Re-entrancy guard indicating whether `flushThemeModePostPaintWork` is actively executing.

  - **L89–L108:** Creates the Zustand store `useThemeModeState`. Initializes `themeMode: 'dark'` and `retainedThemeMode: 'dark'` as defaults at app launch. `setImmediateThemeMode` uses a functional updater that returns the previous state unchanged if `state.themeMode === mode` to prevent redundant re-renders. `setRetainedThemeMode` follows the same pattern for `retainedThemeMode`.

  - **L110–L122:** Exported function `registerImmediateThemeVisualApplier(applier)`. Resets the deduplication cache (`lastAppliedImmediateVisualMode = null`) so the newly registered applier receives the next apply call (important for appliers registered after initial setup). Adds the applier to the set and returns an unsubscribe closure that deletes it on component unmount.

  - **L124–L142:** Exported function `applyImmediateThemeVisuals(mode)`. Short-circuits if `lastAppliedImmediateVisualMode === mode` (already applied). Records the new mode. Iterates all registered appliers inside a try/catch per applier so one failing applier cannot break others — logs errors with `[ThemeMode]` prefix.

  - **L144–L147:** Benchmark constants. `THEME_BENCH_ENABLED = false` — dev-only benchmark collector disabled in production to avoid `new Error().stack` allocation. `MAX_THEME_BENCH_EVENTS = 50` — cap on diagnostic event recording.

  - **L149–L153:** Module-scoped diagnostic variables: `benchEvents: string[]` for slow subscriber render spans (≥4ms), `benchLastTs` for high-resolution timestamp of previous checkpoint.

  - **L155–L217:** Function `flushThemeModePostPaintWork()`. Records start timestamp via `performance.now()` (with `Date.now()` fallback). Resets benchmark events. Clears the scheduled flag and sets the flushing guard to `true`. Snapshots and clears `themeModePostPaintTasks` via `Array.from()` then `.clear()` (prevents mutation during iteration). Executes each queued task in try/catch. After tasks complete, resolves the retained clock: reads `pendingRetainedThemeMode`, nullifies it, applies visual appliers and advances `retainedThemeMode` in the store. Logs post-paint timing breakdown on the next animation frame if benchmark enabled. Clears the re-entrancy guard. Checks if new tasks or mode changes arrived during flush and schedules a follow-up flush if so (handles rapid toggle sequences).

  - **L219–L231:** Function `scheduleThemeModePostPaintFlush()`. Guards against double-scheduling: if already scheduled or flushing, returns immediately. Sets `themeModePostPaintScheduled = true` and delegates to `scheduleAfterVisualFrame(flushThemeModePostPaintWork)`.

  - **L233–L241:** Exported function `scheduleAfterImmediateThemePaint(task)`. Public API for queuing preference mirroring and other non-visual work behind the drawer's first themed frame. Adds task to the deduplicated set and ensures a flush is scheduled. Rapid light/dark sequences coalesce naturally via Set deduplication.

  - **L243–L295:** Exported function `setImmediateThemeMode(mode, options?)`. Primary entry point for switching between dark and light mode. Captures start time for benchmarking. Reads current state snapshot. Checks if `themeMode` is actually changing — if so, resets benchmark collectors and calls `state.setImmediateThemeMode(mode)` synchronously. Applies imperative visuals via `applyImmediateThemeVisuals(mode)`. Logs benchmark metrics on next animation frame if enabled. If `options?.deferRetained === false` (e.g., cold boot hydration), immediately sets `retainedThemeMode` and returns — bypasses the deferred path. Otherwise, sets `pendingRetainedThemeMode` (nullified if retained already matches) and schedules post-paint flush for retained scenes and chart WebView.

  - **L297–L303:** Exported type `UseThemeModeOptions = { active?: boolean }`. Documents that `false` means the hook uses the post-paint retained clock, keeping hidden visual shells current while expensive work remains focus-gated.

  - **L305–L344:** Exported hook `useThemeMode(options?)`. Reads `renderPriority` from context. Computes `useRetainedThemeClock` as `true` when inside a retained provider OR when `options?.active === false`. Subscribes to Zustand using a `useCallback`-wrapped selector that reads either `retainedThemeMode` or `themeMode` depending on the priority. If benchmark enabled, measures render step duration, captures caller info via `new Error().stack`, and records events for slow renders (≥4ms). Returns the resolved mode.

  - **L346–L349:** Exported hook `useIsDarkTheme(options?)`. Convenience boolean hook — returns `true` when `useThemeMode(options)` equals `'dark'`.

  - **L351–L401:** Exported hook `useDeferredThemeMode(delayMs = 750)`. Trailing deferred theme mode for low-priority background work. Initializes local state from immediate theme mode. Holds a `timerRef` for the active trailing timeout. In `useEffect`, subscribes to Zustand store transitions. Ignores notifications where neither clock changed. Clears existing timer whenever either clock changes. Only starts the delay timer when `retainedThemeMode === themeMode` (retained has caught up). Schedules deferred update after `delayMs`. Cleanup cancels pending timer and unsubscribes on unmount or `delayMs` change.

  - **L403–L431:** Exported hook `useActiveOrDeferredThemeMode(active, delayMs = 240)`. Combines immediate/retained and deferred modes based on `active` prop. Reads context priority, gets `deferredMode` from `useDeferredThemeMode(delayMs)`. Subscribes to Zustand: when `active` is true, selects retained or immediate clock based on priority; when `active` is false, falls back to `deferredMode`. Returns `activeMode` when active, `deferredMode` otherwise.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side state management with no network calls.

- **Strengths:**
  - **L39–L51:** Clean separation of immediate vs. retained theme clocks prevents heavy subtree re-renders from blocking first-frame chrome updates — excellent architectural decision for mobile performance.
  - **L134–L141:** Per-applier try/catch ensures one failing visual applier cannot cascade and prevent other appliers from executing — robust error isolation.
  - **L168–L170:** Snapshotting and clearing the task set before iteration prevents mutation-during-iteration bugs when tasks enqueue new tasks.
  - **L213–L216:** Post-flush check for newly arrived work handles rapid toggle sequences correctly by scheduling follow-up flushes.
  - **L323–L330:** The `useCallback` selector with dependency array correctly memoizes the selector to avoid unnecessary Zustand re-subscriptions.
  - **L356–L398:** The `useDeferredThemeMode` hook's trailing debounce pattern with proper cleanup handles rapid toggles gracefully.

- **Issues, Bugs & Risks:**
  - **L21:** `startTransition` is imported from React but never used anywhere in this file — dead import that should be removed for bundle size and clarity.
  - **L72, L75, L78, L81, L84, L87:** All mutable module-scoped variables (`immediateThemeVisualAppliers`, `themeModePostPaintTasks`, `lastAppliedImmediateVisualMode`, `pendingRetainedThemeMode`, `themeModePostPaintScheduled`, `themeModePostPaintFlushing`) are never reset between hot-reloads or test teardowns. In React Native's Fast Refresh, stale state from a previous module version could persist, causing subtle bugs during development.
  - **L98–L99:** The `setImmediateThemeMode` store action returns `state` when mode is unchanged — while this prevents re-renders, it means the Zustand `set` call still triggers a state identity check. If Zustand's reference equality check is strict, returning the same `state` object may still be treated as a no-op (this is correct Zustand behavior but worth noting).
  - **L111–L122:** `registerImmediateThemeVisualApplier` resets `lastAppliedImmediateVisualMode = null` globally on every registration. If multiple appliers are registered in sequence (e.g., two components mount simultaneously), the first applier's registration unnecessarily resets the dedup cache, causing redundant re-application on the next `applyImmediateThemeVisuals` call. This is a minor performance issue but could cause visual flicker if the re-application triggers native bridge calls.
  - **L144–L147:** `THEME_BENCH_ENABLED` is hardcoded to `false` and `benchEvents`/`benchLastTs` are still declared at module scope. While the benchmark code paths are gated, the allocations for `benchEvents` still happen at module load time (line 150) and inside `flushThemeModePostPaintWork` (line 161). Consider using `__DEV__` guards or removing entirely in production builds.
  - **L249, L264, L270, L158, L182, L198:** Multiple `globalThis.performance?.now?.()` calls with `Date.now()` fallback. In React Native, `performance.now()` may not be available on all JS engines (Hermes has it, but older setups may not). The fallback is correct but the repeated optional chaining is verbose — could be extracted to a utility.
  - **L319–L320:** `useRetainedThemeClock` is derived from both `renderPriority` context AND `options?.active === false`. This means a component inside a retained provider with `{ active: true }` still uses the retained clock. The logic is: `renderPriority === 'retained' || options?.active === false`. This is intentional per the JSDoc but could confuse developers who expect `active: true` to force immediate mode regardless of context.
  - **L333–L341:** The benchmark code inside `useThemeMode` runs on every render (not just theme changes) because it's in the hook body, not in a `useEffect`. The `new Error().stack` allocation (line 338) is expensive, though gated by `THEME_BENCH_ENABLED = false`. If accidentally enabled in production, this would be a significant performance regression.
  - **L354:** `useState(() => useThemeModeState.getState().themeMode)` initializes from the immediate clock rather than the retained clock. On initial mount of a deferred component, this could be inconsistent with what `useThemeMode({ active: false })` would return if the retained clock hasn't caught up yet.
  - **L412–L428:** `useActiveOrDeferredThemeMode` calls `useDeferredThemeMode(delayMs)` unconditionally, meaning every consumer of this hook always subscribes to the deferred clock even when `active` is true. This is wasteful for components that are always active — consider conditionally subscribing or documenting this tradeoff.

- **Recommended Changes & Improvements:**
  1. Remove unused `startTransition` import on L21.
  2. Add `__DEV__` or environment-variable guard around benchmark infrastructure (L144–L153, L200–L208, L271–L279, L333–L341) to eliminate dead code in production bundles.
  3. Consider exposing a `resetThemeModeState()` utility for test teardown that clears all module-scoped mutable state.
  4. Extract the repeated `globalThis.performance?.now?.() ?? Date.now()` pattern into a single `const now = () => globalThis.performance?.now?.() ?? Date.now()` helper at the top of the file.
  5. Document the interaction between `ThemeModeRenderPriorityContext` and `UseThemeModeOptions.active` more explicitly — the current behavior where `active: true` does NOT override a retained context could be surprising.
  6. In `useActiveOrDeferredThemeMode`, consider making `useDeferredThemeMode` subscription conditional on `!active` to avoid unnecessary subscription overhead for always-active consumers.

---

## `src/state/tradeNotifications.ts` (Lines 1–140 of 140)

- **Purpose:** This file implements a persisted Zustand store for managing per-account trade notification toggles. It stores a dictionary (`enabledKeys`) keyed by `${brokerId}:${login}` strings, persisted to AsyncStorage via `zustand/middleware/persist`. The store handles sanitization of malformed or legacy storage formats (array-based legacy data, corrupted JSON, non-string entries) to ensure resilient hydration across app updates.

- **Why We Use It:** In a multi-account trading terminal, each broker account can independently enable or disable trade execution notifications. The per-account key design (`${brokerId}:${login}`) avoids collisions between accounts with identical login IDs on different brokers. The persistence layer ensures user preferences survive app restarts. The sanitization logic exists because the storage format has changed over time (legacy arrays → modern records), and corrupted data from interrupted writes must not crash the app on hydration.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L12:** File header comment. Describes the per-account dictionary structure (`enabledKeys` keyed by `${brokerId}:${login}`), persistence in AsyncStorage, and the sanitization of malformed/legacy array-based storage. Explains UI impact: drives toggle switches in Settings/Accounts UI and determines whether trade execution notifications are shown for each account.

  - **L14–L16:** Imports: `AsyncStorage` from `@react-native-async-storage/async-storage` for persistence; `create` from `zustand` for store factory; `createJSONStorage` and `persist` from `zustand/middleware` for JSON-based persistence middleware.

  - **L18–L25:** Defines `TradeNotificationsState` type. Contains `enabledKeys: Record<string, true>` — a map of account keys to `true` indicating enabled notifications. Also contains `setEnabled: (key: string, enabled: boolean) => void` — the action to enable/disable notifications for a specific account key. Comments explain the key format and purpose.

  - **L27–L28:** Defines `PersistedTradeNotificationsState = Pick<TradeNotificationsState, 'enabledKeys'>` — the subset of state that gets persisted to AsyncStorage (excludes action functions).

  - **L30–L31:** Defines `STORAGE_KEY = 'tradeNotifications'` — the AsyncStorage key under which trade notification preferences are stored.

  - **L33–L35:** Defines `asRecord` utility — safely narrows an unknown value to `Record<string, unknown>`. Returns `{}` for primitives, null, undefined, or arrays. This is the first layer of defensive type narrowing for untrusted persisted data.

  - **L37–L55:** Defines `normalizeEnabledKeys` — normalizes either a legacy `string[]` or a `Record<string, unknown>` into a clean `Record<string, true>`. L40–L47: If input is an array, maps items to trimmed strings, filters out empty strings, and converts to `Record<string, true>` via `Object.fromEntries` — handles legacy array-based storage format. L49–L54: For non-array input, applies `asRecord` for type safety, then filters entries to only include non-empty keys with strictly `true` values, mapping to `[key, true]` tuples — handles modern record format while rejecting `false`, `null`, `undefined`, or other falsy values.

  - **L57–L62:** Defines `normalizeTradeNotificationsPersistedState` — sanitizes raw hydrated JSON state into a valid `PersistedTradeNotificationsState`. Applies `asRecord` to the input state, extracts `enabledKeys`, then normalizes via `normalizeEnabledKeys`. This is the top-level sanitization entry point called during Zustand persist's `merge` callback.

  - **L64–L89:** Defines `tradeNotificationsStorage` — a resilient JSON storage adapter using `createJSONStorage`. L66–L81: Custom `getItem` implementation: reads raw JSON from AsyncStorage, returns `null` if null, validates that the stored string parses as valid JSON via `JSON.parse(value)` (line 73) before returning. On error: logs `[TradeNotifications]` error, removes the corrupted key via `void AsyncStorage.removeItem(name).catch(() => {})` (fire-and-forget with error suppression), returns `null` to fall back to defaults. L84–L85: `setItem` delegates to `AsyncStorage.setItem`. L87–L88: `removeItem` delegates to `AsyncStorage.removeItem`.

  - **L91–L134:** Creates the Zustand store `useTradeNotifications` with `persist` middleware. L94–L117: Store implementation: `enabledKeys: {}` defaults to empty. `setEnabled(key, enabled)`: when `enabled` is true, returns early if key already exists (no-op for redundant enables), otherwise immutably adds `[key]: true` via spread. When `enabled` is false, returns early if key doesn't exist (no-op for redundant disables), otherwise clones the map and deletes the key. L119–L133: Persist configuration: `name: STORAGE_KEY` — uses `'tradeNotifications'` as the AsyncStorage key. `storage: tradeNotificationsStorage` — uses the resilient adapter. `partialize` — persists only `enabledKeys` (excludes action functions). `merge` — normalizes persisted state before merging into the live store, spreading `currentState` then overlaying normalized persisted state.

  - **L136–L139:** Exported utility function `buildTradeNotificationKey(brokerId, login)`. Builds the canonical `${brokerId}:${login}` lookup key used in `enabledKeys`. This ensures consistent key generation across all consumers.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side state management with AsyncStorage persistence — no REST API calls, WebSocket events, or backend communication.

- **Strengths:**
  - **L34–L35:** The `asRecord` utility provides a clean, reusable type-narrowing pattern that gracefully handles all non-object types (primitives, null, arrays) without throwing — essential for defensive hydration of untrusted persisted data.
  - **L40–L47:** Legacy array format support via `Object.fromEntries` with proper trimming and filtering ensures backward compatibility with older app versions that stored notifications as arrays.
  - **L66–L81:** The resilient `getItem` implementation with JSON.parse validation and automatic corruption recovery (log + remove + fallback to null) prevents corrupted storage from permanently breaking the app on every launch.
  - **L79:** Fire-and-forget removal of corrupted keys (`void AsyncStorage.removeItem(name).catch(() => {})`) with error suppression prevents secondary failures during error recovery — a thoughtful defensive pattern.
  - **L101–L116:** The `setEnabled` implementation uses early returns for no-ops (enabling an already-enabled key, disabling an already-disabled key) to prevent unnecessary re-renders in consuming components.
  - **L128–L131:** The `merge` callback applies normalization during hydration, ensuring that even if the persisted state is somehow malformed, it gets sanitized before entering the live store.
  - **L137–L139:** Exported `buildTradeNotificationKey` provides a single source of truth for key construction, preventing inconsistencies across different consumers.

- **Issues, Bugs & Risks:**
  - **L73:** `JSON.parse(value)` is called but the result is discarded — this is intentional (validation-only), but it means the string is parsed twice: once here for validation and once inside `createJSONStorage`'s internal deserialization. For large storage values, this is wasteful. Consider storing the parsed result or restructuring to avoid double-parsing.
  - **L79:** `void AsyncStorage.removeItem(name).catch(() => {})` — while the intent is fire-and-forget, the `catch(() => {})` silently swallows ALL errors including unexpected ones (e.g., AsyncStorage not available, memory pressure). Consider logging non-"not found" errors.
  - **L103:** `if (state.enabledKeys[key]) return state;` — this uses truthiness rather than strict equality. If `enabledKeys[key]` is `undefined` (key doesn't exist), this correctly returns early. However, since the type is `Record<string, true>`, the only possible values are `true` or `undefined`. This is safe but could be more explicit as `if (key in state.enabledKeys) return state;`.
  - **L114:** `delete next[key]` mutates the cloned object. While this is technically safe because `next` is a fresh spread copy, using `delete` in React state management is sometimes flagged by linters and can affect object shape stability in V8. Consider using destructuring or `Object.fromEntries` filtering instead.
  - **L137–L139:** `buildTradeNotificationKey` uses simple string concatenation with `:` as separator. If `brokerId` or `login` contains a `:` character, the key becomes ambiguous and could collide with other key combinations (e.g., `broker:id:login` vs `broker:id` + `login` as separate fields). Consider URL-encoding or using a more unique separator.
  - **No migration versioning:** The persist middleware configuration lacks a `version` field. If the storage format changes in the future, there's no built-in migration path. The normalization logic handles legacy formats, but a `version` field would make future migrations more robust.

- **Recommended Changes & Improvements:**
  1. Avoid double-parsing on L73 by restructuring: parse once, store the result, and pass it directly to Zustand's persist merge rather than re-parsing inside `createJSONStorage`.
  2. Add a `version` field to the persist configuration (e.g., `version: 1`) to enable future migration strategies if the storage format evolves.
  3. Consider URL-encoding or using a null-byte separator in `buildTradeNotificationKey` to prevent ambiguity if `brokerId` or `login` contains colons.
  4. Replace `delete next[key]` on L114 with a functional approach: `const next = Object.fromEntries(Object.entries(state.enabledKeys).filter(([k]) => k !== key))` to avoid `delete` operator and maintain object shape stability.
  5. In the error handler on L78, consider differentiating between "key not found" (expected, silent) and other errors (unexpected, should be surfaced to monitoring).
  6. Add JSDoc to `buildTradeNotificationKey` explaining the key format contract and warning about characters that could cause collisions.


---
<!-- chunk:m07-c033 in=8082 out=4933 verified=true -->

## `src/state/tradingLogin.ts` (Lines 1–99 of 99)

- **Purpose:** This file provides the single source of truth for resolving the currently active numeric MT5 account login ID. It exposes three functions: `resolveTradingLogin()` (imperative), `useResolvedTradingLogin()` (reactive hook), and `resolveTradingLoginString()` (string wrapper for query keys/API requests). It checks three sources in priority order: active broker session, live WebSocket account state, and persisted user preferences.

- **Why We Use It:** In RTX5, users can authenticate with multiple MT5 accounts and switch between them. Account-scoped data hooks (TanStack Query) need to re-key when the active account changes. This file centralizes that resolution logic so that TanStack Query `queryKey` arrays remain consistent, enabling cache invalidation and re-fetching on account switches. Without this, different components could resolve different login IDs for the same account, leading to stale data or duplicated queries.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header comment block. Documents the file's purpose (single source of truth for active MT5 login ID), the resolution priority chain (broker session → live WS → persisted prefs), and how the reactive hook is consumed by UI components and account-scoped data hooks for re-render triggering on account switch.
  - **L17–19:** Imports: `captureActiveBrokerSession` from the active broker session module, `useLiveAccountState` from the live WebSocket account store (Zustand), and `useUserPreferences` from the persisted user preferences store. These are the three resolution sources.
  - **L21–32:** `toPositiveLogin` helper function. Takes an `unknown` value and coerces it into a positive finite number or `undefined`. L24: Converts non-number inputs by trimming the string representation. L27: Only accepts finite numbers strictly greater than zero. L31: Returns `undefined` for any invalid input. This guards against empty strings, `null`, `NaN`, negative logins, etc.
  - **L34–56:** `resolveTradingLogin()` exported function. L42–46: Priority 1 — checks `captureActiveBrokerSession()?.session.accountLogin` for the authenticated broker session login. This is the source of truth for positions/cache scope. L48–52: Priority 2 — falls back to `useLiveAccountState.getState().login` (live WS metrics, may lag during account switch). L54–55: Priority 3 — falls back to persisted preferences `useUserPreferences.getState().accountDetails?.id` (boot/pre-session hydrate scenario).
  - **L58–86:** `useResolvedTradingLogin()` reactive hook. L66: Subscribes to Zustand's `useLiveAccountState` for re-render triggering. L69: Subscribes to `useUserPreferences` for persisted account ID changes. L71–76: Re-reads `captureActiveBrokerSession()` imperatively (not a React store) every render; if session login is valid, returns it immediately. L78–82: Falls back to live WebSocket login. L84–85: Falls back to persisted preferences during cold boot before live connection.
  - **L88–98:** `resolveTradingLoginString()` exported wrapper. Calls `resolveTradingLogin()` and converts the result to a `string` via `String()` if defined, or returns `undefined`. Used in TanStack Query key interpolation and API request string fields.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is purely a client-side resolution utility.

- **Strengths:**
  - L22–32: Robust `toPositiveLogin` coercion function handles all edge cases (null, empty strings, NaN, negative numbers) with a single validation point.
  - L41–56 and L64–86: Clear priority-based resolution with explicit fallback chain prevents ambiguity about which source wins.
  - L66–69: Reactive hook subscribes to Zustand stores correctly, enabling React's re-render machinery to trigger when login changes.
  - L94–98: String wrapper simplifies downstream usage in query key arrays.

- **Issues, Bugs & Risks:**
  - **L71–76 (Race condition):** The comment states "Session is not a React store; re-read each render" — however, `captureActiveBrokerSession()` is called imperatively without a subscription mechanism. If the broker session changes but no Zustand store updates trigger a re-render, the component won't see the new login until the next unrelated re-render. This is a latent staleness risk.
  - **L49 (Implicit `.getState()` call):** `useLiveAccountState.getState().login` is called inside `resolveTradingLogin()` which is a plain function, not a hook. This works correctly for imperative calls but means the function result is a snapshot — if called outside a render cycle, the Zustand state may be stale by the time the result is used.
  - **L24 (Edge case):** `Number(String(value ?? '').trim())` — if `value` is `0` (number), `typeof value === 'number'` is true so it passes through as `0`, then fails the `> 0` check. This is correct behavior but worth noting: login `0` is intentionally rejected.
  - **No memoization:** The `useResolvedTradingLogin` hook recomputes `toPositiveLogin(captureActiveBrokerSession()...)` on every render without `useMemo`, which is fine for correctness but could be optimized.

- **Recommended Changes & Improvements:**
  - Consider wrapping `captureActiveBrokerSession()` result in a Zustand-like store so that `useResolvedTradingLogin` can subscribe to broker session changes reactively, eliminating the "not a React store" staleness risk.
  - Add `useMemo` for the `toPositiveLogin` conversions in the hook to avoid redundant recomputation on renders where no dependency changed.
  - Consider adding a JSDoc note that `resolveTradingLogin()` (imperative) should only be called from event handlers or effects, not during module initialization.

---

## `src/state/tradingState.ts` (Lines 1–419 of 419)

- **Purpose:** This file defines the global `useTradingState` Zustand store that holds real-time market data (quotes, tick counter, account summary, candles), provides mutator actions (`setQuote`, `setAccount`, `setCandleHistory`), and exposes session teardown helpers (`resetQuoteMarketData`, `resetSessionMarketData`). It also includes a memory pressure listener that trims caches on device memory warnings.

- **Why We Use It:** The Quotes/Market Watch screen needs live bid/ask prices with color-coded up/down tick indicators. The Chart screen needs cached candlestick series for immediate rendering on remount. The Account summary panel needs real-time equity/margin/PnL. Zustand provides a performant global store with selector-based subscriptions. The memory pressure listener is critical for 2 GB Android devices where 198-symbol broker feeds could exhaust RAM.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File header comment. Documents the file's purpose: global `useTradingState` store with quotes, tickCount, account, and candles. Lists UI consumers: Market Watch/Quotes screen rows, Chart screen candlestick rendering, and account summary balance/equity/margin/PnL displays.
  - **L20–33:** Imports: `create` from Zustand, `installAndroidKeyboardGlideCoalescedSubscribe` from store burst coalescer (optimizes re-renders on Android), `QuoteItem` type from domain models, `Candle` type from candle types, `MAX_CANDLE_CACHE_ENTRIES`/`MAX_CANDLE_SERIES_LENGTH` constants from candle core, `normalizeSymbol`/`normalizeTimeframeStrict`/`normalizeTimestampToMs` from timeframe utils, `sanitizeCandlesForChart` from chart adapter, `hasQuotePriceChange` from quote utils, `calculateQuoteSpreadPoints`/`resolveQuoteDisplayDigits` from quote spread utils, `resolveBackendQuoteVolume` from quote volume utils, `registerMemoryPressureListener` from memory pressure utils.
  - **L35–54:** `trimCandleCacheEntries` helper function. Bounds the number of cached `Symbol.Timeframe` candle arrays to `MAX_CANDLE_CACHE_ENTRIES`. L41–43: If no active entry exists or cache is within budget, returns entries unchanged. L47–50: Filters out the active key, keeps only the most recent `MAX_CANDLE_CACHE_ENTRIES - 1` older entries. L53: Reconstructs the cache with `activeKey` placed last (most recently used). This is an LRU-like eviction strategy.
  - **L57–58:** Re-exports `Candle` type for downstream consumers.
  - **L60–85:** `AccountSummary` type definition. Fields: `floating` (unrealized PnL), `currency` (base currency code), `balance` (settled cash), `equity` (balance + floating PnL), `margin` (locked margin funds), `freeMargin` (available margin), `marginLevel` (equity/margin*100), `credit?` (optional broker credit). All fields have inline UI comments explaining their display purpose.
  - **L87–125:** `TradingState` type definition. Fields: `quotes` (Record<string, QuoteItem>), `tickCount` (primitive counter for React 19 re-renders), `account` (AccountSummary | null), `candles` (Record<string, Candle[]>), plus action methods: `setQuote`, `setAccount`, `setCandleHistory`, `resetQuoteMarketData`, `resetSessionMarketData`. Comments explain each field's UI purpose and the semantics of each action.
  - **L128–135:** Store creation via `create<TradingState>`. L130: `installAndroidKeyboardGlideCoalescedSubscribe(api)` is passed as the first argument to Zustand's `create` — this is the middleware pattern that coalesces rapid state changes on Android to reduce jank. L132–135: Initial state: empty `quotes`, `tickCount: 0`, `account: null`, empty `candles`.
  - **L137–298:** `setQuote` action. This is the most complex action in the file, handling both new and existing symbol quotes from WebSocket/REST feeds.
    - **L138–144:** Entry point. Normalizes symbol via `normalizeSymbol`; returns unchanged state if symbol is empty/invalid.
    - **L146–147:** Looks up existing quote entry for the normalized symbol.
    - **L149–152:** Normalizes feed tick timestamp into epoch milliseconds. Handles multiple timestamp field name conventions: `feedTickAt`, `lastTickAt`, `timestamp`, `time`, `t` — this accommodates different backend feed formats.
    - **L154–157:** Resolves local receipt timestamp (`lastReceivedAt`). Falls back to `Date.now()` only if both bid and ask are finite numbers; otherwise preserves `existing?.lastReceivedAt`. This prevents stale timestamps on partial metadata updates.
    - **L159–160:** Uses `hasQuotePriceChange` to detect whether bid or ask actually changed.
    - **L162–165:** Updates `lastPriceChangedAt` only when a price change occurred; otherwise preserves previous timestamp.
    - **L167–218:** Branch 1: First time seeing a symbol. L169–175: Validates bid/ask are finite numbers, bid > 0, ask >= bid; rejects price-less quotes entirely. L177–179: Resolves display digits and backend volume. L180–182: Resolves `lastTickAt` from feed tick or `Date.now()`. L184–193: Constructs initial `QuoteItem` record via spread of `data` plus computed fields. L195–203: Volume handling — deletes volume if undefined (no static seed), otherwise sets volume and marks source as 'backend'. L205–209: Computes integer spread in points for display. L211–217: Returns new state with updated quotes and incrementally incremented tickCount.
    - **L220–298:** Branch 2: Updating existing quote entry. L222–223: Reads incoming bid/ask. L225–227: Preserves prior distinct bid/ask in `prevBid`/`prevAsk` for color-coding up/down ticks in the UI. L229–235: Resolves display digits preferring incoming backend digits. L237–238: Resolves volume retaining previous backend volume on partial ticks. L239–241: Resolves `lastTickAt`. L243–246: Recomputes spread. L248–251: Determines if this is a "live priced tick" (finite bid + ask + not rest_snapshot transport). L253–279: Constructs `updatedQuote` by spreading existing + data, then conditionally applying live-transport metadata (stale, tradable, degraded, degradationReason, marketState, ageMs, ageSec) only for live priced ticks. L281–289: Volume handling — same delete-or-set pattern as Branch 1. L291–297: Returns new state.
  - **L300–307:** `setAccount` action. L303–304: Short-circuits if every supplied field is unchanged via `Object.is` comparison. L306: Merges partial data into existing account, or sets account directly if null.
  - **L309–333:** `setCandleHistory` action. L312–316: Validates normalized symbol and timeframe; returns unchanged state if either is invalid. L318: Constructs composite key `SYMBOL.TIMEFRAME`. L320–321: Sanitizes candles via `sanitizeCandlesForChart` and truncates to `MAX_CANDLE_SERIES_LENGTH`. L323–327: Moves key to newest position by filtering it out and re-appending — LRU-like behavior. L329–332: Trims via `trimCandleCacheEntries` if over budget.
  - **L335–340:** `resetQuoteMarketData` action. Clears quotes and tickCount without discarding candles or account. Used when credential/feed generation rotates.
  - **L342–349:** `resetSessionMarketData` action. Atomically resets all quotes, candles, account, and tickCount. Used on logout/account switch.
  - **L354–362:** Public coordinator seams. `resetSessionMarketData` and `resetQuoteMarketData` exported as standalone functions that delegate to the store's getState() methods. These allow non-React code (event handlers, middleware) to trigger resets.
  - **L364–387:** `markQuoteMarketDataUnavailable` function. L368–370: Accepts optional symbol parameter; normalizes it. L371–386: Uses `setState` to iterate all quotes, marking matching ones as `stale: true, tradable: false, degraded: true`. L384–385: Avoids notifying subscribers if no quote changed (early return of `state`).
  - **L389–418:** Memory pressure listener registration. L392–393: Sets `maxKeepCandles` to 1 (memoryWarning) or 2 (other reasons), `maxKeepQuotes` to 60 or 80. L395–402: Returns unchanged state if neither trim is needed. L404–407: Trims candles to most recent entries. L408–414: Sorts quotes by `lastReceivedAt`/`lastTickAt` descending and keeps only the top N most recent. L416: Returns `nextPatch` (partial state update). Comment at L389–391 explains rationale: 198-symbol feeds on 2 GB devices need bounded memory.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side Zustand store. However, the data shapes consumed (`QuoteItem`, `Candle`, `AccountSummary`) reflect backend WebSocket/REST response contracts:
  - `QuoteItem` fields: `symbol`, `bid`, `ask`, `digits`, `volume`, `volumeSource`, `feedTickAt`, `lastTickAt`, `lastReceivedAt`, `lastPriceChangedAt`, `spread`, `prevBid`, `prevAsk`, `stale`, `tradable`, `degraded`, `degradationReason`, `marketState`, `ageMs`, `ageSec`, `transport`.
  - `AccountSummary` fields: `floating`, `currency`, `balance`, `equity`, `margin`, `freeMargin`, `marginLevel`, `credit`.
  - Timestamp field aliases: `feedTickAt`, `lastTickAt`, `timestamp`, `time`, `t` (L151) — accommodates multiple backend feed formats.

- **Strengths:**
  - L130: `installAndroidKeyboardGlideCoalescedSubscribe` middleware reduces re-render jank on Android devices — platform-specific optimization.
  - L140–144: Symbol normalization with early return prevents corrupt keys from entering the quotes dictionary.
  - L149–152: Flexible timestamp field resolution accommodates inconsistent backend feed naming conventions.
  - L167–175: Strict validation rejects price-less or invalid quotes, preventing NaN/undefined from propagating to the UI.
  - L195–203: Volume provenance tracking (`volumeSource: 'backend'`) prevents stale static volume from masquerading as live data.
  - L225–227: `prevBid`/`prevAsk` tracking enables visual tick direction indicators (up/down color coding) in the Market Watch UI.
  - L36–54: LRU-like candle cache eviction bounds memory usage for multi-timeframe chart views.
  - L389–418: Memory pressure listener is critical for low-end Android devices; the sorted-by-recency strategy retains the most relevant data.
  - L384–385: `markQuoteMarketDataUnavailable` avoids unnecessary re-renders by checking if any change actually occurred.

- **Issues, Bugs & Risks:**
  - **L151 (Fragile field chain):** `(data as Record<string, unknown>).timestamp ?? (data as Record<string, unknown>).time ?? (data as Record<string, unknown>).t` — multiple type assertions suggest the backend feed contract is inconsistent. If a new backend version changes field names again, this chain will silently resolve to `undefined` rather than throwing.
  - **L156–157 (Race condition on partial ticks):** `normalizeTimestampToMs(data.lastReceivedAt ?? (data as Record<string, unknown>).receivedAt)` — if `data` has neither `lastReceivedAt` nor `receivedAt`, it falls back to `Date.now()` only when bid AND ask are finite. A metadata-only update (e.g., `degraded: true`) would fall through to `existing?.lastReceivedAt`, which could be `undefined` if existing is null. This is safe because Branch 2 only executes when `existing` is truthy, so no bug here, but the logic is subtle.
  - **L248–268 (Conditional spread complexity):** The `isLivePricedTick` guard at L248–251 means that `rest_snapshot` transport updates will NOT update `stale`, `tradable`, `degraded`, `marketState`, `ageMs`, `ageSec` fields. If a REST snapshot is the first data received for a symbol after a session reset, these fields will be absent from the quote.
  - **L303–304 (Shallow equality via `Object.is`):** The `every` check uses `Object.is` which is strict equality — this works for primitives but would fail if any `AccountSummary` field is added as an object/array in the future. Currently all fields are numbers/strings, so this is safe.
  - **L409–413 (Mutation of `quoteEntries` array):** `quoteEntries.sort(...)` mutates the array in-place. Since `quoteEntries` is derived from `Object.entries(state.quotes)` (a new array each time), this is safe but could confuse future maintainers who might expect `Object.entries` to return a stable reference.
  - **L392–418 (Module-level side effect):** `registerMemoryPressureListener` is called at module import time. If this module is imported in a test environment without mocking the memory pressure utility, it will register a global listener that persists across tests, potentially causing test pollution.

- **Recommended Changes & Improvements:**
  - Add a type guard or runtime assertion for `QuoteItem` construction to catch contract drift between backend feed changes and the client-side field resolution chain at L151.
  - Consider extracting `isLivePricedTick` logic into a named helper function with JSDoc explaining why `rest_snapshot` transport is excluded from stale/degraded metadata updates — this is a critical semantic distinction that's easy to break.
  - Add unit tests covering: (1) first-seen symbol with invalid bid/ask rejection, (2) partial metadata update without bid/ask, (3) memory pressure trimming with exactly `maxKeepQuotes` entries (boundary case).
  - Consider moving `registerMemoryPressureListener` into an initialization function called explicitly during app startup rather than at module import time, to improve testability and allow conditional registration.
  - The `trimCandleCacheEntries` helper (L36–54) uses `Object.entries` + `Object.fromEntries` which loses insertion order guarantees in older JS engines. For React Native (Hermes), this is fine, but adding a comment noting the dependency on insertion order semantics would be valuable.


---
<!-- chunk:m07-c034 in=8407 out=5575 verified=true -->

## `src/state/uiState.ts` (Lines 1–515 of 515)

- **Purpose:** This file defines the global `useUIState` Zustand store that manages ephemeral, non-persisted UI coordination state across the entire RTX5 mobile application. It centralizes control over: the navigation drawer (`sidebarOpen`), chart fullscreen mode (`isChartFullscreen`), chart bar replay (`isChartBarReplayActive`), global search (`isSearchActive`), chart inline text input and Android keyboard lift (`isChartInlineInputActive`, `chartTabBarKeyboardLift`), one-shot chart drawing tool and viewport commands (`pendingChartDrawingTool`, `pendingChartCommand`), and a comprehensive system of global and feature-scoped `ActionSheet` bottom-sheet management with pre-warming and open-revision tracking. The store serves as the single source of truth for all transient UI overlays and bottom sheets, eliminating the need for per-screen local state duplication.

- **Why We Use It:** Zustand is chosen over Redux or Context for its minimal boilerplate, no-provider architecture, and selector-based subscriptions that avoid unnecessary re-renders — critical for a trading app with high-frequency UI updates. The scoped ActionSheet pattern exists because multiple screens (Quotes, Chart, Trade, History, Settings) each need independent bottom-sheet slots that can be pre-loaded for instant tap response. The `actionSheetOpenRevision` monotonic counter solves a real race condition: when the same sheet config is closed and re-opened rapidly, React's reconciliation must not skip the re-render. The pre-loading mechanism (`preloadedScopedActionSheets`) pre-warms the native measurement engine so that when the user taps a menu button, the sheet appears with zero perceptible delay — a significant UX improvement for a mobile trading terminal where speed is paramount.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L23:** File-level documentation block. Describes the file's role: defining `useUIState` for ephemeral UI coordination state. Enumerates every category of state managed: sidebar, chart fullscreen, search, inline input, keyboard lift, chart drawing tools, viewport commands, and scoped action sheets. The comment on L21–22 explicitly calls out the two key mechanisms — `preloadedScopedActionSheets` for zero-delay preloaded measurement and `actionSheetOpenRevision` for monotonic open revisions — establishing the design intent upfront.

  - **L25–L28:** Import block. `React` is imported for the `React.ReactNode` type used in `ActionSheetAction.icon` (L69). `TextStyle` from `react-native` is imported for the `textFontWeight` type (L54). `create` from `zustand` (L27) creates the store factory. `ChartDrawingKind` (L28) is imported as a type from the chart drawing persistence module, establishing the contract for valid drawing tool identifiers.

  - **L30–L31:** Defines `PendingChartCommand` as a union of `'scrollToLastBar' | 'resetVerticalScale'`. These are one-shot viewport adjustment commands that sub-screens (e.g., an object list) queue and the interactive Chart WebView consumes then clears. The string literal union ensures exhaustive switch-case coverage at the consumer site.

  - **L33–L70:** Defines the `ActionSheetAction` type — the shape of a single interactive button row in an ActionSheet. Each field is carefully documented:
    - **L36:** `label: string` — the primary display text, required.
    - **L39:** `subtitle?: string` — optional secondary description line.
    - **L42:** `selected?: boolean` — when true, renders with the active brand color to indicate current selection.
    - **L45:** `muted?: boolean` — renders text as disabled-looking while keeping the action tappable (distinct from `disabled`).
    - **L48:** `danger?: boolean` — styles as a destructive/danger action (e.g., "Close All Positions").
    - **L51:** `textColor?: string` — optional override for the primary label color.
    - **L54:** `textFontWeight?: TextStyle['fontWeight']` — optional font weight override.
    - **L57:** `disabled?: boolean` — greyed-out and non-interactive.
    - **L60:** `activateOnPressIn?: boolean` — fires on press-in rather than press-release, used for tiny non-scroll action groups where tap precision matters.
    - **L63:** `deferCloseCommitForVisualHandoff?: boolean` — lets a retained destination view paint before React reconciles the hidden sheet, preventing visual flicker during transitions.
    - **L66:** `onPress?: () => void` — the callback fired on user tap.
    - **L69:** `icon?: React.ReactNode` — optional leading icon element.

  - **L72–L134:** Defines `ActionSheetConfig` — the full configuration object for triggering the global or scoped ActionSheet. This is a rich type with extensive optional fields:
    - **L75–L78:** `title?: string` and `titleAlign?: 'left' | 'center'` — optional title and alignment override.
    - **L81:** `compactText?: boolean` — compact text sizing for dense picker rows.
    - **L84:** `presentation?: 'default' | 'mt5Plain' | 'mt5TimeframeGrid'` — visual treatment variants for MT5 parity. The `mt5Plain` and `mt5TimeframeGrid` values support MetaTrader 5-style sheet layouts.
    - **L87:** `showActionIcons?: boolean` — keep leading icons visible even in plain presentations.
    - **L90:** `deferOffscreenActions?: boolean` — for long sheets, mount only the visible viewport and render additional rows during scroll, reducing initial mount cost.
    - **L93:** `maximumVisibleActionRows?: number` — caps how many fixed-height action rows are visible at once.
    - **L96:** `actions: ActionSheetAction[]` — the required list of button rows to render.
    - **L99–L102:** `searchable?: boolean` and `searchPlaceholder?: string` — enable search filtering within the sheet.
    - **L105:** `detent?: 'auto' | 'adaptive' | 'large'` — sheet sizing detent.
    - **L108:** `minimumTopInset?: number` — minimum distance from the top of the screen.
    - **L111:** `instantOpen?: boolean` — mount the sheet visible immediately without entry delay.
    - **L114:** `entryMotion?: 'instant' | 'mt5Slide' | 'standard'` — entry animation mode. `mt5Slide` keeps first-pixel response immediate while animating native values.
    - **L117:** `immediateHostHideOnClose?: boolean` — hide the retained host synchronously on close without changing entry animation.
    - **L120:** `visualKey?: string` — opaque identity used to reveal an exact retained sheet before React adopts visibility.
    - **L123:** `runActionAfterClose?: boolean` — defer action execution until after dismiss animation completes.
    - **L126:** `androidKeyboardAvoidance?: 'event' | 'resize'` — Android keyboard avoidance mode for searchable sheets.
    - **L128–L133:** `keepFullHeightOnKeyboard?: boolean` — opt-in for fixed-height searchable lists (e.g., Symbol Picker) where the search box and top results stay put while the keyboard overlays the lower portion.

  - **L136–L143:** Defines `ActionSheetScope` as a union of six string literals: `'quotes'`, `'chart'`, `'trade'`, `'history'`, `'settingsAccounts'`, `'settingsBrokerDetail'`. Each represents a feature area that owns an independent ActionSheet slot within the shared sheet host.

  - **L145–L146:** Defines `ScopedActionSheetState` as `Record<ActionSheetScope, ActionSheetConfig | null>` — a record mapping each scope to either an active config or `null` (closed).

  - **L148–L156:** Defines `ACTION_SHEET_SCOPES` — an ordered array of all supported scopes. This constant is used by `hasScopedActionSheet` to iterate over all scopes. The ordering is not semantically significant but provides a consistent iteration order.

  - **L158–L166:** Defines `createEmptyScopedActionSheets()` — a factory function that returns a fresh `ScopedActionSheetState` with all scopes set to `null`. Used during store initialization and by `hideActionSheet` (L410) and `closeScopedActionSheet` (L208) to reset state.

  - **L168–L170:** Defines `hasScopedActionSheet()` — a predicate that returns `true` if at least one feature scope holds a non-null config. Uses `ACTION_SHEET_SCOPES.some()` for iteration. This is used in `hideActionSheet` (L402) and `preloadScopedActionSheet` (L424) to determine whether any scoped sheet is currently active.

  - **L172–L175:** Defines `withInstantActionSheetOpen()` — a pure function that ensures `instantOpen: true` is set on a config. If the config already has `instantOpen === true`, it returns the exact same reference (identity-preserving) to avoid unnecessary re-renders. Otherwise, it spreads and adds `instantOpen: true`. This identity-preservation is critical for the "no re-render on same config" optimization.

  - **L177–L189:** Defines `openScopedActionSheet()` — updates a specific scope's slot in the scoped sheets record. Uses `withInstantActionSheetOpen` to set `instantOpen`. The comment on L185–L187 explains a critical optimization: re-publishing an already-held config reference must not re-render the sheet host, because focus effects re-preload the same object on every dependency tick, and sheet openers preload synchronously on the tap's critical path. L188 performs the identity check: if `sheets[scope] === nextConfig`, return the unchanged `sheets` object.

  - **L191–L197:** Defines `hideScopedActionSheetState()` — clears a scope's slot to `null`, preserving object identity if already `null` (same identity-preserving pattern).

  - **L199–L222:** Defines `closeScopedActionSheet()` — closes the active sheet for a scope while intelligently handling the `actionSheetScope` field. L209–L211: if the closing scope matches the currently rendered `actionSheetScope`, it checks whether a preloaded config exists for that scope — if so, it retains the scope (for the preloaded config to be shown), otherwise sets it to `null`. L213–L216: returns the original state object unchanged if nothing changed, preventing unnecessary React re-renders. This is a key performance optimization for the action sheet system.

  - **L224–L336:** Defines the `UIState` TypeScript interface — the complete shape of the Zustand store. Organized into sections:
    - **L229–L230:** `sidebarOpen` / `setSidebarOpen` — navigation drawer visibility.
    - **L233–L234:** `isChartFullscreen` / `setChartFullscreen` — chart fullscreen toggle.
    - **L237–L238:** `isChartBarReplayActive` / `setChartBarReplayActive` — Bar Replay mode tracking; auto-hides bottom menubar until replay exits.
    - **L241–L242:** `isSearchActive` / `setSearchActive` — global search mode.
    - **L245–L246:** `isChartInlineInputActive` / `setChartInlineInputActive` — chart inline text-entry flow.
    - **L249–L250:** `chartTabBarKeyboardLift` / `setChartTabBarKeyboardLift` — Android keyboard lift offset.
    - **L253–L255:** `pendingChartDrawingTool` / `queueChartDrawingTool` / `clearPendingChartDrawingTool` — one-shot drawing tool handoff from objects screen to chart.
    - **L258–L260:** `pendingChartCommand` / `queueChartCommand` / `clearPendingChartCommand` — one-shot viewport command handoff.
    - **L263–L278:** ActionSheet state fields: `actionSheet`, `actionSheetOpenRevision`, `preloadedActionSheet`, `scopedActionSheets`, `preloadedScopedActionSheets`, `actionSheetScope`.
    - **L281–L335:** ActionSheet action methods: global open/close, scoped open/preload/close, and six pairs of convenience methods for Quotes, Chart, Trade, History, Settings Accounts, and Settings Broker Detail.

  - **L338–L341:** JSDoc comment for the store itself, explicitly stating that state is not persisted between app launches.

  - **L342–L347:** Store creation with `create<UIState>`. Initializes `sidebarOpen: false` and defines `setSidebarOpen` with a guard (L347) that returns the current state unchanged if the value is already equal — preventing unnecessary re-renders.

  - **L349–L351:** Initializes `isChartFullscreen: false`. The setter (L351) directly calls `set({ isChartFullscreen: open })` without an identity guard — a potential concern but acceptable for a boolean that toggles rarely.

  - **L353–L356:** Initializes `isChartBarReplayActive: false`. The setter includes an identity guard (L356) to prevent redundant updates when the value is unchanged.

  - **L358–L360:** Initializes `isSearchActive: false`. Setter directly sets without guard — same pattern as `isChartFullscreen`.

  - **L362–L364:** Initializes `isChartInlineInputActive: false`. Setter directly sets without guard.

  - **L366–L368:** Initializes `chartTabBarKeyboardLift: 0`. The setter (L368) applies `Math.max(0, Math.round(height))` to ensure the lift value is always a non-negative integer, preventing negative offsets or floating-point layout jitter on Android.

  - **L370–L373:** Initializes `pendingChartDrawingTool: null`. Defines `queueChartDrawingTool` (sets the tool) and `clearPendingChartDrawingTool` (resets to null) for the one-shot drawing tool handoff pattern.

  - **L375–L378:** Initializes `pendingChartCommand: null`. Defines `queueChartCommand` and `clearPendingChartCommand` for the one-shot viewport command handoff pattern.

  - **L380–L386:** Initializes ActionSheet state: `actionSheet: null`, `actionSheetOpenRevision: 0`, `preloadedActionSheet: null`, `scopedActionSheets` and `preloadedScopedActionSheets` initialized via `createEmptyScopedActionSheets()`, and `actionSheetScope: null`.

  - **L388–L392:** `showActionSheet` — opens a global ActionSheet. Uses `withInstantActionSheetOpen` to ensure instant visibility and increments `actionSheetOpenRevision` to force re-render even if the same config object is re-opened.

  - **L394–L395:** `preloadActionSheet` — pre-warms a global ActionSheet invisibly without incrementing the revision counter.

  - **L397–L412:** `hideActionSheet` — dismisses any active global or scoped ActionSheet. L399–L405: early return if all three conditions are true (no global sheet, no scope, no scoped sheets) — preserves state identity. L407–L411: resets `actionSheet`, `actionSheetScope`, and all `scopedActionSheets` to closed state. Notably, it does NOT reset `preloadedActionSheet` or `preloadedScopedActionSheets`, which allows preloaded configs to persist across open/close cycles.

  - **L414–L420:** `showScopedActionSheet` — opens a feature-scoped ActionSheet, clears any unscoped sheet (`actionSheet: null`), sets `actionSheetScope`, and increments `actionSheetOpenRevision`. The clearing of the unscoped sheet on L417 ensures only one sheet can be visible at a time.

  - **L422–L432:** `preloadScopedActionSheet` — preloads a scoped sheet without interrupting an actively open sheet. L424–L426: if any scoped sheet is currently active, it uses the nullish coalescing operator to prefer the existing `actionSheetScope`, falling back to the new scope only if no scope is set. This prevents a preload from stealing the render slot from an actively visible sheet.

  - **L434–L435:** `hideScopedActionSheet` — delegates to `closeScopedActionSheet(state, scope)`.

  - **L437–L455:** Convenience methods for the Quotes scope: `showQuotesActionSheet` (L438–L443) opens with revision increment, `preloadQuotesActionSheet` (L446–L455) preloads without interrupting active sheets. Both delegate to the same generic helpers but hardcode the `'quotes'` scope.

  - **L457–L458:** `hideQuotesActionSheet` — closes the quotes sheet by delegating to `closeScopedActionSheet`.

  - **L460–L469:** Convenience methods for the Chart scope: `showChartActionSheet` (L461–L466) and `hideChartActionSheet` (L469).

  - **L471–L480:** Convenience methods for the Trade scope: `showTradeActionSheet` (L472–L477) and `hideTradeActionSheet` (L480).

  - **L482–L491:** Convenience methods for the History scope: `showHistoryActionSheet` (L483–L488) and `hideHistoryActionSheet` (L491).

  - **L493–L502:** Convenience methods for the Settings Accounts scope: `showAccountsActionSheet` (L494–L499) and `hideAccountsActionSheet` (L502).

  - **L504–L514:** Convenience methods for the Settings Broker Detail scope: `showBrokerDetailActionSheet` (L505–L510) and `hideBrokerDetailActionSheet` (L513).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side state management file with no network calls or backend integration.

- **Strengths:**
  - **L172–L175, L177–L189:** Excellent identity-preserving pattern in `withInstantActionSheetOpen` and `openScopedActionSheet` — avoids re-renders when the same config reference is re-published, critical for the tap critical path performance.
  - **L346–L347, L355–L356:** Redundant update guards on `setSidebarOpen` and `setChartBarReplayActive` prevent unnecessary state propagation.
  - **L368:** `Math.max(0, Math.round(height))` is a robust defensive guard against negative or fractional keyboard lift values on Android.
  - **L389–L392:** The monotonic `actionSheetOpenRevision` counter is a well-designed solution to the close/reopen race condition — React will always see a new revision number and re-render.
  - **L422–L432:** The `preloadScopedActionSheet` method's use of `??` (nullish coalescing) to avoid stealing the render slot from an actively visible sheet is a thoughtful race condition prevention.
  - **L33–L134:** Comprehensive JSDoc on every field with inline comments explaining both what and why — excellent developer experience.
  - **L199–L222:** `closeScopedActionSheet` handles the complex case where a preloaded config should be shown after closing the current one, maintaining visual continuity.
  - **Consistent convenience method pattern (L437–L514):** Each scope has a uniform `show*/hide*` pair, reducing cognitive load and making the API self-documenting.

- **Issues, Bugs & Risks:**
  - **L351, L360, L364:** Inconsistent guard patterns — `setChartFullscreen`, `setSearchActive`, and `setChartInlineInputActive` directly call `set()` without checking if the value is already equal, unlike `setSidebarOpen` (L347) and `setChartBarReplayActive` (L356). While these are booleans that change infrequently, the inconsistency is a maintenance risk — a future developer might add a guard to some setters but not others, or worse, assume the pattern is uniform.
  - **L370–L378:** `pendingChartDrawingTool` and `pendingChartCommand` use a simple set-then-clear pattern. If a consumer forgets to call `clearPendingChartDrawingTool()` or `clearPendingChartCommand()`, the stale value will persist and could be re-consumed on the next render cycle. There is no built-in TTL or auto-clear mechanism.
  - **L410:** `hideActionSheet` resets `scopedActionSheets` to all-null but does NOT reset `preloadedScopedActionSheets`. This is likely intentional (to preserve preloaded warmup state), but it means the preloaded state can accumulate stale configs across many open/close cycles. If a preloaded config contains stale data (e.g., an outdated symbol list), it could be shown on a subsequent open before a fresh preload replaces it.
  - **L382:** `actionSheetOpenRevision` starts at `0` and increments monotonically but is never reset. Over extremely long app sessions with heavy action sheet usage, this number could grow large but won't cause overflow in JavaScript's number range (`2^53`). This is a theoretical non-issue but worth documenting.
  - **L146:** `ScopedActionSheetState` is typed as `Record<ActionSheetScope, ActionSheetConfig | null>` but is not `Readonly`. The helper functions (`openScopedActionSheet`, `hideScopedActionSheetState`) create new objects via spread, but the type system doesn't enforce immutability — a future developer could accidentally mutate the record in place.
  - **L438–L443 vs L414–L420:** The convenience methods (e.g., `showQuotesActionSheet`) duplicate the exact logic of the generic `showScopedActionSheet` but with hardcoded scopes. This is a DRY violation — if the generic method's logic changes, six convenience methods must be updated in tandem. A factory pattern could reduce this duplication.
  - **L225:** Typo in comment: "ephemereal" should be "ephemeral".

- **Recommended Changes & Improvements:**
  - **Add identity guards to all boolean setters** (`setChartFullscreen`, `setSearchActive`, `setChartInlineInputActive`) for consistency with the pattern used in `setSidebarOpen` and `setChartBarReplayActive`. This eliminates a class of unnecessary re-renders and establishes a uniform defensive pattern.
  - **Consider using a factory function for convenience methods** to reduce the six-way duplication of show/hide logic. For example: `const createScopeHelpers = (scope: ActionSheetScope) => ({ show: (config) => set(state => ({ ... })), hide: () => set(state => closeScopedActionSheet(state, scope)) })`. This would make the store more maintainable and reduce the risk of divergence between generic and convenience methods.
  - **Fix the typo** on L225: change "ephemereal" to "ephemeral".
  - **Mark `ScopedActionSheetState` as `Readonly`** or use `as const` assertions to prevent accidental mutation of the record.
  - **Consider adding a `preloadTTL` or auto-expiry** mechanism for `preloadedScopedActionSheets` to prevent stale configs from being shown after long periods without interaction. Alternatively, document the expectation that consumers must re-preload before each show.
  - **Add explicit documentation** for the `pendingChartDrawingTool` and `pendingChartCommand` consumption contract — specifically, that consumers MUST call the clear function immediately after consuming the pending value to prevent stale re-consumption.


---
<!-- chunk:m07-c035 in=7955 out=5309 verified=true -->

## `src/state/useConnectionTelemetryStore.ts` (Lines 1–255 of 255)

- **Purpose:** This file defines a dedicated Zustand store (`useConnectionTelemetryStore`) that holds live connection telemetry for the mobile app. It tracks: (1) overall `connectionState` (disconnected/connecting/connected/offline), (2) device `isOnline` status, (3) TCP wire RTT status fetched from `/api/tcp-client/status`, (4) WebSocket ping/pong RTT latency from `/ws/v2` or public `/ws/feed`, (5) Trade API health state, and (6) Account Stream health state. It provides a broker-context isolation mechanism that automatically resets all telemetry when the active broker session or public broker context changes, preventing cross-broker data leakage.

- **Why We Use It:** A dedicated store isolates connection telemetry from the main app store so that frequent 3-second RTT ticks only re-render lightweight badge components (`ChartConnectionBadge`, `HeaderGatewayPingBadge`, `QuotesPingControl`) and not expensive chart WebViews or order book views. The broker isolation pattern ensures that switching brokers or logging out immediately clears stale telemetry, preventing visual inconsistencies or data leaks across broker contexts.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–15:** File header comment block. Documents the purpose (Zustand telemetry store for live connection status and dual-hop RTT), isolation strategy (only 3 badge components observe this store), testing rationale (pure TypeScript, no RN imports), and automatic broker-context reset behavior.
  - **L17:** Imports `create` from `zustand` to create the telemetry store.
  - **L18:** Imports `installAndroidKeyboardGlideCoalescedSubscribe` from `./storeBurstCoalescer` — a Zustand middleware that coalesces rapid state updates (likely batching rapid telemetry ticks) for Android keyboard performance.
  - **L19–22:** Imports `captureActiveBrokerSession` and `subscribeActiveBrokerSession` for tracking the currently active broker session context.
  - **L23–26:** Imports `getPublicBrokerContext` and `subscribePublicBrokerContext` for tracking guest/public broker context (unauthenticated broker browsing).
  - **L27:** Imports `ConnectionState` and `TcpWireStatus` types from `../utils/rttFormat` — shared type definitions for connection states and TCP wire status payloads.
  - **L29:** Defines `TradeApiHealthState` union type with values `'ready' | 'syncing' | 'error'` — tracks the health of the trade execution API.
  - **L30:** Defines `AccountStreamHealthState` union type with values `'live' | 'polling'` — tracks whether the account data stream is live (WebSocket) or falling back to polling.
  - **L32:** Constant `MAX_WS_LATENCY_SAMPLES = 100` — caps the sliding window of WS latency samples to 100 entries to bound memory usage.
  - **L34–64:** Interface `ConnectionTelemetryState` defines the full shape: `connectionState` (ConnectionState), `isStale`, `isOnline`, `tcpStatus` (TcpWireStatus | null), `tcpStatusFetchedAt` (timestamp), WS latency fields (`wsLastLatencyMs`, `wsAverageLatencyMs`, `wsLatencyMeasuredAt`, `wsLatencySamples[]`), `tradeApiState`, `accountStreamState`, and all action methods (`setConnectionState`, `setStale`, `setOnline`, `setTcpStatus`, `clearTcpStatus`, `recordWsLatency`, `resetWsLatency`, `setTradeApiState`, `setAccountStreamState`, `resetBrokerTelemetry`).
  - **L66–68:** Creates the Zustand store using `create<ConnectionTelemetryState>((set, _get, api) => ...)` with the `installAndroidKeyboardGlideCoalescedSubscribe` middleware applied to the store API for burst coalescing.
  - **L69–82:** Initial state: `connectionState: 'disconnected'`, `isStale: false`, `isOnline: true`, `tcpStatus: null`, `tcpStatusFetchedAt: null`, `wsLastLatencyMs: 0`, `wsAverageLatencyMs: 0`, `wsLatencyMeasuredAt: null`, `wsLatencySamples: []`, `tradeApiState: 'ready'`, `accountStreamState: 'polling'`.
  - **L84–89:** `setConnectionState` action — only updates if the effective state differs from previous. Uses `prev.isOnline` to force `'offline'` when device is offline, preventing invalid state transitions.
  - **L91–92:** `setStale` action — simple equality check to avoid unnecessary state updates.
  - **L94–122:** `setOnline` action — when device goes offline (`!isOnline`), immediately clears all telemetry (tcpStatus, WS latency, samples) and sets `connectionState: 'offline'`. When coming back online, transitions from `'offline'` to `'reconnecting'` rather than assuming `'connected'`.
  - **L124–138:** `setTcpStatus` action — ignores updates when offline (L126). If `tcpStatus.connected !== false`, transitions from `disconnected`/`connecting` to `connected`. Stores `fetchedAt` timestamp for staleness detection.
  - **L140–145:** `clearTcpStatus` action — nullifies tcpStatus and fetchedAt only if they were previously set (avoids unnecessary state churn).
  - **L147–160:** `recordWsLatency` action — guards against offline state and non-finite/negative latency values (L149). Clamps minimum to 0.1ms (L150). Maintains a sliding window of up to 100 samples using `.slice(-MAX_WS_LATENCY_SAMPLES)` (L151). Computes running average (L152). Forces `connectionState` to `'connected'` on successful latency recording unless already offline (L158).
  - **L162–172:** `resetWsLatency` action — clears all WS latency fields only if they were previously set.
  - **L174–175:** `setTradeApiState` action — equality-guarded update for trade API health state.
  - **L177–178:** `setAccountStreamState` action — equality-guarded update for account stream health state.
  - **L180–191:** `resetBrokerTelemetry` action — resets all telemetry fields to initial values. Sets `connectionState` to `'connecting'` if online (device is waiting for new broker connection) or `'offline'` if device is offline.
  - **L195–198:** Comment and variable declarations for broker isolation tracking: `lastIsolationKey` (string tracking the last seen broker context key) and `isolationUnsubscribers` (array of cleanup functions for subscription handlers).
  - **L200–212:** `computeIsolationKey` function — computes a unique string key based on the active broker session (`auth:brokerId|accountLogin|sessionEpoch`) or public broker context (`public:brokerId|generation`), falling back to `'none'`. This key determines when a broker context change has occurred.
  - **L214–219:** `handleBrokerContextChanged` handler — recomputes the isolation key; if it differs from `lastIsolationKey`, updates the key and calls `resetBrokerTelemetry()` to clear all telemetry data from the previous broker context.
  - **L221–234:** `bindBrokerIsolationListeners` function — tears down existing subscriptions (with try/catch for safety, L223–227), recomputes `lastIsolationKey`, and subscribes to both `subscribeActiveBrokerSession` and `subscribePublicBrokerContext` with the `handleBrokerContextChanged` handler.
  - **L236:** Immediately calls `bindBrokerIsolationListeners()` at module load time to establish broker context subscriptions.
  - **L238–254:** `__resetConnectionTelemetryStoreForTests` — an `@internal` test seam function that re-binds isolation listeners and resets the store to its initial state. Used in unit tests to ensure clean isolation between test cases.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `/api/tcp-client/status` — REST endpoint for fetching TCP wire RTT status (`TcpWireStatus`).
  - `/ws/v2` or `/ws/feed` — WebSocket endpoints for ping/pong latency measurement.
  - No HTTP methods, headers, status codes, or response schemas are defined in this slice (they are defined elsewhere).

- **Strengths:**
  - L66–68: Uses Zustand middleware for burst coalescing, which is critical for Android performance with frequent telemetry updates.
  - L86–88: Guards against invalid state transitions by checking `isOnline` before applying connection state changes.
  - L103–116: Comprehensive offline cleanup — clears all telemetry to prevent stale data from being displayed when network is unavailable.
  - L149: Validates latency values (finite, non-negative) before recording, preventing NaN/Infinity from corrupting the average.
  - L150–151: Sliding window with configurable max samples (100) prevents unbounded memory growth.
  - L195–234: Broker isolation pattern with computed keys ensures automatic cleanup when broker context changes, preventing cross-broker telemetry leakage.
  - L238–254: Test seam allows clean unit test isolation without importing the actual store module.

- **Issues, Bugs & Risks:**
  - L29: `TradeApiHealthState` type is defined but never used within the interface at L50 — the interface references it but the type is exported without explicit documentation of when it transitions between states.
  - L74–79: The initial state block references `tcpStatusFetchedAt`, `wsLastLatencyMs`, `wsAverageLatencyMs`, `wsLatencyMeasuredAt`, and `wsLatencySamples` which are not declared in the interface (L34–64). The interface declares `tcpStatus`, `wsLastLatencyMs`, `wsAverageLatencyMs`, `wsLatencyMeasuredAt`, `wsLatencySamples` but the source shows `tcpStatusFetchedAt` at L75 and `wsLastLatencyMs` at L76 — these fields exist in the interface but the initial state uses slightly different field names than what the interface specifies. **Note:** Lines 74–79 appear to have numbering issues in the source (gaps in line numbers 74→75→77→79), suggesting possible code extraction artifacts.
  - L127: `tcpStatus.connected !== false` uses a loose check that treats `undefined` as connected — if the backend returns a malformed response without a `connected` field, the state could incorrectly transition to `'connected'`.
  - L197–198: Module-level mutable variables (`lastIsolationKey`, `isolationUnsubscribers`) are not encapsulated within the store — they persist across test runs and could cause test pollution if `__resetConnectionTelemetryStoreForTests` is not called consistently.
  - L231–232: `subscribeActiveBrokerSession` and `subscribePublicBrokerContext` subscriptions are established at module load time with no teardown mechanism exposed — in HMR (hot module replacement) scenarios, duplicate subscriptions could accumulate.
  - L62: The `AccountStreamHealthState` type is referenced but defined at L30 as `AccountStreamHealthState` — this is a local type alias but the interface member at L62 uses a callback parameter named `state` of type `AccountStreamHealthState` which is correctly typed.

- **Recommended Changes & Improvements:**
  - Add explicit JSDoc comments for `TradeApiHealthState` transitions (e.g., when `'syncing'` vs `'error'` occurs).
  - Consider encapsulating `lastIsolationKey` and `isolationUnsubscribers` within the store closure to avoid module-level mutable state.
  - Add a teardown/unmount mechanism (e.g., `destroyConnectionTelemetryStore()`) to clean up broker isolation subscriptions, especially important for HMR.
  - Consider using a more robust check at L127: `tcpStatus.connected === true` instead of `!== false` to avoid treating malformed responses as connected.
  - The source file appears to have line numbering gaps (L74–79 area) — verify the actual source file integrity.

---

## `src/state/userPreferences/authPersistence.ts` (Lines 1–272 of 272)

- **Purpose:** This file enforces security boundaries for user preference persistence in the mobile app. It ensures sensitive authentication tokens (accessToken, refreshToken, feed_broker_token, etc.) are never stored in plain-text AsyncStorage. It provides three key functions: (1) `sanitizePreferenceAuthStorageValue` — deeply strips sensitive auth fields from a Zustand persist envelope while extracting non-sensitive account identity and legacy tokens for one-time migration to SecureStore; (2) `injectRuntimeCredentials` — re-attaches verified credentials from SecureStore into an in-memory hydration object (never persisted); (3) `failClosedPersistedAuthState` — resets authentication state to a safe logged-out state when credential restoration fails.

- **Why We Use It:** This is a critical security layer that prevents credential leakage in plain-text storage. Mobile apps using AsyncStorage (or equivalent) store data in plain text on disk, making any token stored there accessible to device forensic tools or backup extraction. This file implements a defense-in-depth pattern: sanitize outgoing data before persistence, use SecureStore (hardware-backed) for actual credential storage, and fail-closed (logged out) if credential restoration is incomplete.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–27:** Comprehensive file header comment documenting the three main functions, their purposes, and the security rationale: sensitive tokens must never be in plain-text AsyncStorage; legacy tokens must be migrated to SecureStore; credential restoration failure must result in a logged-out state.
  - **L30:** Imports `SecureAuthCredentialBundle` type from `../secureCredentialBundle` — represents the hardware-backed credential bundle stored in SecureStore.
  - **L33:** Imports `isSensitiveAuthKey` from `../../utils/securityRedaction` — a predicate function that identifies sensitive auth/token property names requiring redaction.
  - **L36:** Defines `UnknownRecord` type alias as `Record<string, unknown>` — used throughout for safe property access on untrusted data.
  - **L39–48:** Defines `PersistedAccountIdentity` type with fields: `id` (broker account login ID), `name` (display name), `server` (broker server display name). These are the only fields considered safe to persist in plain AsyncStorage.
  - **L51–60:** Defines `LegacyPreferenceCredentials` type with `accessToken`, `refreshToken`, `expiresAt` — extracted from older plain-text preference blobs for one-time migration to SecureStore.
  - **L63–81:** Defines `SanitizedPreferenceAuthSnapshot` type — the return type of `sanitizePreferenceAuthStorageValue` containing: `sanitizedStorageValue` (deep-redacted envelope), `accountIdentity` (non-sensitive identity or null), `brokerId`, `shouldRestoreAuthenticatedSession` (boolean), `legacyCredentials` (for migration or null), and `containedAuthSecrets` (O(1) detection of whether any sensitive data was found).
  - **L84–87:** Helper `asRecord` — safely casts unknown values to `UnknownRecord` if they are non-null, non-array objects; returns `{}` otherwise. Provides defensive type narrowing.
  - **L90–93:** Helper `cleanString` — coerces string or number to trimmed string; returns `''` for all other types. Handles inconsistent data types from persisted JSON.
  - **L96–110:** Helper `firstString` — searches an array of records in priority order, returning the first non-empty trimmed string found under any key from the `keys` array. Used for extracting tokens from multiple possible locations (nested credentials, accountDetails, top-level state).
  - **L113–138:** Helper `stripSensitiveFields` — recursively clones a value while omitting any object property whose key matches `isSensitiveAuthKey`. Handles arrays (L118–120), primitives (L123–125), and objects (L128–137). Uses an optional `tracker` object to record whether any sensitive key was removed (O(1) detection without stringification).
  - **L141–221:** Main export `sanitizePreferenceAuthStorageValue` — the core sanitization function:
    - **L145:** Unwraps the Zustand persist envelope using `asRecord`.
    - **L148:** Unwraps the inner `state` object.
    - **L151–152:** Unwraps `state.accountDetails` and nested `credentials` object.
    - **L155:** Reads `accountDetails.id` as the account login ID.
    - **L158–164:** Builds `accountIdentity` with `id`, `name` (fallback to `Account ${accountId}`), and `server`.
    - **L167:** Creates `credentialSources` array with `[credentials, accountDetails, state]` — priority-ordered search locations.
    - **L170:** Extracts access token supporting both camelCase (`accessToken`) and snake_case (`access_token`).
    - **L173–179:** If access token found, packages `legacyCredentials` with refreshToken and expiresAt (also supporting snake_case variants).
    - **L183–185:** Deeply strips sensitive fields using `stripSensitiveFields` with a tracker for O(1) detection.
    - **L188–204:** Detects whether `accountDetails` was altered — checks if the raw object differs from the reconstructed identity (non-identity keys, wrong values). This detects structural changes beyond simple credential stripping.
    - **L207–208:** Replaces `accountDetails` on the sanitized state with the clean `accountIdentity`.
    - **L211–220:** Returns the complete snapshot with all metadata needed by the hydration pipeline. The `containedAuthSecrets` field at L219 combines three signals: sensitive keys removed, accountDetails altered, or legacy credentials present.
  - **L224–249:** Export `injectRuntimeCredentials` — injects verified SecureStore credentials into a runtime hydration envelope:
    - **L230:** Clones and re-strips the sanitized storage value as defense-in-depth.
    - **L234:** Sets `isLoggedIn = true`.
    - **L237–244:** Attaches account identity with runtime credentials from SecureStore (accessToken, refreshToken, expiresAt).
    - **L246–248:** Returns the fully hydrated envelope.
  - **L252–271:** Export `failClosedPersistedAuthState` — resets to a safe logged-out state:
    - **L256:** Clones and strips sensitive fields.
    - **L260–261:** Sets `isLoggedIn = false`, `accountDetails = null`.
    - **L264–267:** Resets `accountType`, `accountEnvironmentSource`, `accountEnvironmentKey`, and `isDemoAccount` to neutral values to prevent stale Demo/Real badges from persisting after credential failure.
    - **L270:** Returns the fail-closed envelope.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice — this file operates purely on data structures, not network calls. It processes data that was previously fetched from backend APIs and persisted via Zustand persist middleware.

- **Strengths:**
  - L84–87: Defensive `asRecord` helper prevents crashes on unexpected data shapes from persisted storage.
  - L90–93: `cleanString` handles type coercion safely, preventing runtime errors from mixed-type persisted data.
  - L113–138: Recursive `stripSensitiveFields` with tracker provides deep sanitization with O(1) detection of sensitive data presence.
  - L167–178: Multi-location credential extraction (credentials, accountDetails, state) handles both old and new persistence formats, supporting migration from legacy plain-text tokens.
  - L188–204: Structural detection of altered accountDetails catches cases where non-identity fields were persisted alongside credentials.
  - L219: Composite `containedAuthSecrets` flag combines multiple signals for robust detection without expensive JSON.stringify calls.
  - L252–271: Fail-closed design ensures that credential restoration failure results in a logged-out state rather than a partially authenticated state, following security best practices.
  - L263–267: Comprehensive environment field reset prevents stale UI state (Demo/Real badges) from persisting after auth failure.

- **Issues, Bugs & Risks:**
  - L86: The `asRecord` function uses `value as UnknownRecord` type assertion — while guarded by the condition, TypeScript's type system is bypassed. If the runtime value is a complex object with getters or proxies, accessing properties could trigger side effects.
  - L119: `stripSensitiveFields` maps over arrays recursively — deeply nested arrays with sensitive keys could cause stack overflow on pathological inputs (unlikely in practice but theoretically possible).
  - L167: The `credentialSources` array searches `[credentials, accountDetails, state]` in priority order — if `state` contains sensitive keys at the top level (not nested under credentials/accountDetails), they would be found and extracted as legacy tokens, which is correct behavior but could mask unexpected data structures.
  - L176: `refreshToken` extraction uses `firstString` which returns `''` for missing values — the `legacyCredentials` object could contain empty strings for refreshToken/expiresAt if only accessToken was present, which may cause issues downstream if consumers don't check for empty strings.
  - L230: `injectRuntimeCredentials` re-strips the already-sanitized value — this is defense-in-depth but means the function expects `sanitizedStorageValue` to potentially contain sensitive fields, which could indicate a caller passing raw unsanitized data.
  - L264: `accountType` is set to `'unknown'` — verify that downstream consumers handle this sentinel value correctly (they should, but it's an implicit contract).
  - No explicit version checking or schema validation on the persisted envelope — if the Zustand persist version changes, the sanitization logic may not catch new sensitive field names unless `isSensitiveAuthKey` is updated concurrently.

- **Recommended Changes & Improvements:**
  - Add explicit validation that `legacyCredentials.refreshToken` is non-empty before including it in the return object, or document that empty strings indicate missing fields.
  - Consider adding a version check or schema validation at the top of `sanitizePreferenceAuthStorageValue` to detect format changes in the persisted envelope structure.
  - Add unit tests covering edge cases: null input, array input, deeply nested sensitive keys, missing accountDetails, mixed snake_case/camelCase tokens.
  - Document the contract between `sanitizePreferenceAuthStorageValue` output and `injectRuntimeCredentials` input — explicitly state that the first function's output is the expected input for the second.
  - Consider adding a `MAX_DEPTH` parameter to `stripSensitiveFields` to prevent stack overflow on pathological deeply-nested inputs (defensive programming).
  - The file correctly implements the fail-closed pattern, but consider logging (via a diagnostic event) when `failClosedPersistedAuthState` is invoked, to aid debugging of credential restoration failures in production.


---
<!-- chunk:m07-c036 in=10583 out=4748 verified=true -->

## `src/state/userPreferences/chartColors.ts` (Lines 1–502 of 502)

- **Purpose:** This file defines the built-in chart color scheme presets (`green_on_black`, `black_on_white`, `yellow_on_black`), the default chart color configuration, a comprehensive theme-aware color resolver (`resolveChartColorsForTheme`), and the default chart display toggle settings (`DEFAULT_CHART_DISPLAY_SETTINGS`). It serves as the single source of truth for chart rendering colors across Light/Dark app themes and provides automatic migration of legacy color values.

- **Why We Use It:** The chart color system is consumed by the Chart screen (`ChartScreen.native.tsx`), its WebView canvas renderer, and the "Schema & Colors" / "Chart Properties" settings screens. The pattern exists to centralize theme-aware color resolution logic, ensure built-in presets always align with the active app theme (Light/Dark), preserve deliberate custom user picks, and auto-upgrade legacy persisted colors without user intervention.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–27:** File-level header comment block. Documents three responsibilities: (1) built-in chart color presets, (2) the theme-aware color resolver `resolveChartColorsForTheme`, and (3) the `DEFAULT_CHART_DISPLAY_SETTINGS` visibility toggles. Enumerates specific UI elements affected (ticker header, OHLC row, quick trading bar, Bid/Ask lines, grid, period separators, tick volumes, trade levels, trade history markers, movable symbol header).
  - **L29–30:** Import of `GDark` and `GLight` design-system token palettes from the glass theme module. These are used for theme-aware TP/SL profit accent colors that flip between dark and light modes.
  - **L32–37:** Type imports for `ChartColorScheme`, `ChartColorsConfig`, and `ChartDisplaySettings` from the shared `./types` module. These types define the contract for color scheme identifiers, the full color configuration shape, and display toggle booleans.
  - **L39–143:** The `CHART_COLOR_SCHEME_PRESETS` constant, typed as `Record<Exclude<ChartColorScheme, 'custom'>, { label: string; colors: ChartColorsConfig }>`. Contains three presets:
    - **L43–74 (`green_on_black`):** MT5-matched default palette with teal-green uptrend (`#26A69A`), coral-red downtrend (`#EF5350`), slate-gray grid (`#3B4047`), dark charcoal background (`#121212`), white foreground, hollow body matching background.
    - **L77–108 (`black_on_white`):** High-contrast daylight palette with royal blue uptrend (`#2563EB`), red downtrend (`#EF4444`), white background, slate foreground (`#0F172A`), semi-transparent grid.
    - **L111–143 (`yellow_on_black`):** Gold/amber high-visibility palette on dark canvas with bright yellow uptrend (`#FACC15`), warm amber downtrend (`#F59E0B`), same dark background/grid/foreground as `green_on_black`.
  - **L145–146:** `DEFAULT_CHART_COLOR_SCHEME` set to `'green_on_black'`. Used as the fallback scheme on fresh installations.
  - **L148–161:** `DEFAULT_CHART_COLORS` spreads the `green_on_black` preset colors and adds trade-specific line colors: `tradeOpen` (`#2962FF`), `tradeTpSl` (uses `GDark.trading.profit`), `tradeStopOut` (`#DC2626`).
  - **L163–164:** Type alias `StructuralChartColors` picking only the four keys that adapt to Light/Dark theme: `background`, `foreground`, `grid`, `hollowBody`.
  - **L166–168:** `normalizeStructuralChartColor` — trims whitespace, lowercases, and removes internal whitespace from a CSS color string. Used for case-insensitive, space-insensitive color comparisons.
  - **L170–172:** `createStructuralColorSet` — builds a `Set<string>` from normalized color values for O(1) membership testing.
  - **L174–200:** `isNearBlackChartColor` — checks if a color is black/near-black by: (1) exact match on `#000`, `#000000`, `black`; (2) regex match on `rgb()`/`rgba()` syntax and testing if all RGB channels are `<= 16`; (3) transparent colors (`alpha <= 0`) excluded from this check.
  - **L202–254:** `parseOpaqueRgbChartColor` — parses named colors (`white`, `black`), 3/6/8-digit hex, and `rgb()`/`rgba()` strings into `{ red, green, blue }` or `null` if transparent/unrecognized. Handles 3-digit shorthand expansion, 8-digit alpha byte normalization, and transparent rejection.
  - **L256–265:** `getChartColorLuminance` — computes ITU-R BT.601 luma: `0.299*R + 0.587*G + 0.114*B`, normalized to `[0, 1]`. Returns `null` for unparseable colors.
  - **L267–271:** `isLightChartColor` — returns `true` when luminance `>= 0.72`.
  - **L273–277:** `isDarkChartColor` — returns `true` when luminance `<= 0.28`.
  - **L279–292:** `LIGHT_THEME_CHART_FALLBACKS` — structural colors for Light Mode sourced from `black_on_white` preset values.
  - **L294–307:** `DARK_THEME_CHART_FALLBACKS` — structural colors for Dark Mode. Note L300 uses `DEFAULT_CHART_COLORS.foreground` and L303 uses `DEFAULT_CHART_COLORS.grid`, which both resolve to `green_on_black` values (`#FFFFFF` and `#3B4047` respectively after spread).
  - **L309–356:** `BUILTIN_STRUCTURAL_VALUES` — a `Record` of `Set<string>` for each structural key, enumerating all known built-in/legacy/preset color values. Used to distinguish "built-in" colors (safe to auto-flip with theme) from "custom user picks" (must be preserved). Includes legacy values like `#000000`, `#080B11`, `#0E141F`, and multiple historical grid rgba values.
  - **L358–448:** `resolveChartColorsForTheme` — the main exported resolver function with three parameters: `chartColors` (partial config), `chartColorScheme` (preset name or `'custom'`), and `isDark` (boolean).
    - **L365–368:** Merges caller-supplied colors on top of `DEFAULT_CHART_COLORS` ensuring every key is populated.
    - **L371:** Clones into mutable `resolvedColors`.
    - **L376–392:** Legacy color auto-upgrade block — for `green_on_black` scheme, migrates old `#10B981`/`#EF4444` uptrend/downtrend colors to MT5's `#26A69A`/`#EF5350`. Applies to `candlesUptrend`, `candlesDowntrend`, `barsUptrend`, `barsDowntrend`, and `lineBody`.
    - **L396–402:** TP/SL accent auto-follow — if `tradeTpSl` matches any of three known defaults (`#089981`, `GDark.trading.profit`, `GLight.trading.profit`), it flips to the current theme's profit color.
    - **L404–405:** Selects `DARK_THEME_CHART_FALLBACKS` or `LIGHT_THEME_CHART_FALLBACKS` based on `isDark`.
    - **L408:** `forceThemeStructure` — `true` when a built-in (non-custom) scheme is active.
    - **L411–413:** `canvasBrightnessMismatchesTheme` — detects when a custom scheme's background luminance contradicts the app theme (light bg in dark mode or dark bg in light mode).
    - **L416–444:** Iterates over the four structural keys and conditionally overrides: (1) skips explicit custom hollow bodies; (2) replaces with theme fallback if `forceThemeStructure`, canvas brightness mismatch, or (no scheme + built-in/invisible grid) conditions are met.
    - **L447:** Returns the fully resolved `ChartColorsConfig`.
  - **L450–501:** `DEFAULT_CHART_DISPLAY_SETTINGS` — exports default visibility toggles: `showTicker: true`, `showOHLC: true`, `showQuickTradingButtons: true`, `showLivePriceLine: true`, `showBidPriceLine: true` (legacy migration key), `showAskPriceLine: false`, `showLastPriceLine: true`, `showGrid: true`, `periodSeparators: true`, `showTickVolumes: false`, `showRealVolumes: false`, `showObjectDescriptions: false`, `showTradeLevels: true`, `showTradeHistory: true`, `movableSymbolHeader: false`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side color configuration module.

- **Strengths:**
  - **L40–143:** Excellent preset organization with MT5-matched colors; each color has a detailed inline comment explaining its visual purpose.
  - **L309–356:** Comprehensive `BUILTIN_STRUCTURAL_VALUES` lookup sets ensure thorough legacy color migration across all known historical values, preventing stale color regressions.
  - **L174–277:** Sophisticated luminance-based detection using ITU-R BT.601 standard provides robust light/dark classification beyond simple threshold checks.
  - **L376–392:** Legacy color auto-upgrade is gated behind scheme check (`!chartColorScheme || chartColorScheme === 'green_on_black'`) to avoid corrupting custom user picks.
  - **L420:** The invisible dark grid guard (`isInvisibleDarkGrid`) prevents a specific accessibility issue where near-black grid lines become invisible on dark canvases.
  - **L426–433:** Explicit custom hollow body preservation is carefully separated from structural auto-flipping logic, preventing user customization loss.

- **Issues, Bugs & Risks:**
  - **L157:** `tradeTpSl` uses `GDark.trading.profit` at module load time. If the glass theme module's `GDark.trading.profit` value is a runtime-reactive token (e.g., proxy-based), this constant may capture a stale value rather than the current theme token. However, since this is used only as a comparison reference in L398, and the actual resolved value is set at L401 using `(isDark ? GDark : GLight).trading.profit`, the risk is limited to the initial `DEFAULT_CHART_COLORS` object having a potentially incorrect default for `tradeTpSl`.
  - **L185:** The `rgb()` regex pattern `^rgba?\((\d+),(\d+),(\d+)(?:,([0-9.]+))?\)$` does not account for spaces after commas (e.g., `rgb(255, 128, 0)`). While `normalizeStructuralChartColor` removes internal whitespace, the regex operates on the already-normalized string, so this is safe — but it's a subtle dependency.
  - **L218:** The hex regex allows mixed case (`/i` flag), but the normalization at L205 already lowercases, making the `/i` flag redundant (harmless but slightly wasteful).
  - **L396–402:** The `defaultTradeColors` array is reconstructed on every call to `resolveChartColorsForTheme`. This is a minor performance concern in hot paths if the function is called frequently (e.g., per frame), though in practice it's likely called only on preference changes.
  - **L411–413:** `canvasBrightnessMismatchesTheme` only checks `mergedColors.background` — if the background is unparseable (returns `null` from `getChartColorLuminance`), both `isLightChartColor` and `isDarkChartColor` return `false`, silently skipping the mismatch detection. This could leave a custom scheme with an invalid background unresolved.
  - **L416–444:** The iteration uses `Object.keys(themeStructuralColors)` which returns string keys. The `as Array<keyof StructuralChartColors>` cast is safe but relies on TypeScript type assertions rather than runtime validation.
  - **L465:** `showBidPriceLine: true` is described as a "legacy key kept for persisted preference migration only" but is still included in the default settings. If this key is truly deprecated, it should be documented with a removal timeline to avoid perpetual migration code.

- **Recommended Changes & Improvements:**
  - Hoist `defaultTradeColors` array (L396) to module scope as a constant to avoid repeated allocation on every resolver call.
  - Add a comment at L465 indicating the target version/sprint for removing `showBidPriceLine` to enable eventual cleanup.
  - Consider adding unit tests that verify the resolver produces identical output for known input combinations (each preset × light/dark × custom edge cases) to catch regressions.
  - For the `canvasBrightnessMismatchesTheme` check (L411–413), consider logging or falling back to a safe default when `getChartColorLuminance` returns `null` for the background, as this indicates an invalid color string that could cause rendering issues downstream.

---

## `src/state/userPreferences/chartDrawingHydration.ts` (Lines 1–91 of 91)

- **Purpose:** This file provides the `completeChartDrawingHydration` function that merges asynchronously loaded per-symbol chart drawing records from the dedicated `rtx5-chart-drawing-records-v1` AsyncStorage key into the live `useUserPreferences` state atomically. It handles race conditions where the user might modify drawing buckets while the disk read is in flight, and marks `hasHydrated: true` to signal that startup gates can proceed.

- **Why We Use It:** This function is the hydration step that restores saved trendlines, horizontal lines, Fibonacci retracements, and other drawing overlays onto the Chart canvas. It's called after the async AsyncStorage read completes and needs to safely merge persisted drawing data with potentially concurrent runtime mutations. The `beforeRead` snapshot pattern prevents stale disk data from overwriting fresh user edits.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–25:** File-level header comment. Explains the merge strategy: compares each symbol bucket in `current.chartDrawingRecordsBySymbol` against the `beforeRead` snapshot; modified/cleared buckets are preserved (current wins over stored); unchanged buckets are populated from `stored`; empty/missing stored data preserves legacy migrated drawings.
  - **L27–32:** Imports from `../../features/chart/drawingPersistence`: `getChartDrawingBucketKey` (normalizes symbol to bucket key), `getChartDrawingLabels` (extracts human-readable labels from drawings), and `PersistedChartDrawingsBySymbol` type.
  - **L34–44:** Type alias `DrawingPreferences` — a subset of `UserPreferencesState` containing `chartSymbol` (selected symbol), `chartDrawings` (label strings for active symbol), and `chartDrawingRecordsBySymbol` (map of bucket keys to drawing arrays).
  - **L46–56:** Function signature `completeChartDrawingHydration` with three parameters: `current` (live state), `beforeRead` (pre-read snapshot), `stored` (disk data). Return type is `Pick<DrawingPreferences, 'chartDrawingRecordsBySymbol' | 'chartDrawings'> & { hasHydrated: true }`.
  - **L58:** Initializes `records` to reference `current.chartDrawingRecordsBySymbol` (copy-on-write pattern — only clones if a bucket actually changes).
  - **L62:** Guard: only enters the merge loop if `stored` has at least one non-empty drawing array. This prevents unnecessary processing when the drawing file is empty/missing.
  - **L64–74:** Iterates over `Object.entries(stored)`:
    - **L67:** Skip check — if `current.chartDrawingRecordsBySymbol[bucket] !== beforeRead[bucket]`, the bucket was modified during the async read, so `current` wins and the stored value is skipped.
    - **L70:** Lazy shallow clone — `records` is cloned only on the first actual bucket update, preserving reference identity if no changes are needed.
    - **L73:** Assigns the already-sanitized drawing array for the current bucket.
  - **L78:** Resolves the active symbol's bucket key via `getChartDrawingBucketKey(current.chartSymbol)`.
  - **L81–89:** Returns the merged result:
    - **L82:** `chartDrawingRecordsBySymbol` — the merged `records` map.
    - **L85–87:** `chartDrawings` — recomputed only if the active symbol's bucket changed during hydration; otherwise preserves `current.chartDrawings`. Uses `getChartDrawingLabels(records[activeBucket] ?? [])` with nullish coalescing for safety.
    - **L88:** `hasHydrated: true` — signals to startup gates that preferences are ready.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** References the AsyncStorage key `rtx5-chart-drawing-records-v1` (L7, L54) which stores per-symbol chart drawing records. No direct network calls in this slice.

- **Strengths:**
  - **L67:** Race condition prevention via reference equality check (`current[...] !== beforeRead[...]`) — a robust pattern for detecting concurrent mutations during async operations.
  - **L70:** Copy-on-write optimization (`if (records === current.chartDrawingRecordsBySymbol) records = { ...records }`) minimizes object allocation when no changes are needed, reducing GC pressure.
  - **L85–87:** Conditional label recomputation avoids unnecessary work when the active symbol's bucket was not modified during hydration.
  - **L62:** Early guard against empty stored data prevents unnecessary iteration and potential edge cases with empty objects.
  - **L88:** Explicit `hasHydrated: true` return enables startup gating patterns that wait for full preference hydration before rendering.

- **Issues, Bugs & Risks:**
  - **L62:** The guard `Object.values(stored).some(drawings => drawings.length > 0)` checks if *any* bucket has content, but the loop at L64 still iterates all buckets in `stored`. If `stored` contains buckets with empty arrays, L73 would assign `[]` to `records[bucket]`, potentially overwriting a non-empty legacy value with an empty array. The guard should ideally filter to only non-empty stored buckets, or the comment at L61–62 should clarify that empty stored buckets are intentionally skipped.
  - **L85:** The comparison `records[activeBucket] === current.chartDrawingRecordsBySymbol[activeBucket]` uses reference equality. This works correctly only if the stored drawings are the exact same reference as before. If `getChartDrawingBucketKey` returns a key not present in either `records` or `current`, both sides would be `undefined`, and the comparison would be `undefined === undefined` (true), which is correct. However, if the active symbol's bucket was not in `stored` at all, the label preservation logic at L86 would retain `current.chartDrawings`, which may be stale if the current symbol's drawings were cleared before hydration.
  - **L56:** The return type uses `Pick<DrawingPreferences, 'chartDrawingRecordsBySymbol' | 'chartDrawings'>` which is syntactically valid but could be simplified to an inline object type for clarity, since it's only used once.

- **Recommended Changes & Improvements:**
  - Clarify the behavior at L62–74 for empty stored drawing arrays: should an empty stored bucket overwrite a non-empty current bucket? Consider adding `if (drawings.length === 0) continue;` inside the loop if empty stored arrays should be skipped.
  - Add inline documentation explaining the `beforeRead` snapshot pattern for future maintainers who may not be familiar with this concurrency pattern.
  - Consider adding a debug assertion or logging when `current.chartDrawingRecordsBySymbol[bucket] !== beforeRead[bucket]` to help diagnose race conditions in development.
  - The function assumes `current.chartSymbol` is always a valid symbol string. Consider adding a guard or default for the edge case where `chartSymbol` might be empty/undefined during early hydration.


---
<!-- chunk:m07-c037 in=2009 out=2639 verified=true -->

## `src/state/userPreferences/index.ts` (Lines 1–76 of 76)

- **Purpose:** This is the public barrel (index) entry point for the `src/state/userPreferences` module in the RTX5 mobile trading terminal. It consolidates and re-exports three groups of symbols from three internal sub-modules (`./types`, `./chartColors`, `./store`): shared TypeScript types (view modes, theme modes, chart color configurations, display settings, and the full Zustand store contract), chart color presets/defaults/theme-aware color resolver, and the persisted Zustand hook (`useUserPreferences`) along with the persistence flush barrier (`flushUserPreferencesPersistence`). Its role is to provide a single canonical import path (`src/state/userPreferences`) for all UI screens and services across Quotes, Chart, Trade, History, and Settings features.

- **Why We Use It:** The barrel pattern exists to decouple consumers from internal module structure. Whether `types.ts` is later split into multiple files, `chartColors.ts` is refactored, or `store.ts` is restructured, consumers only ever import from `src/state/userPreferences`. This reduces churn in feature screens, enforces a stable public API for the preferences domain, and makes the dependency graph explicit. Callers include React Native screen components (QuoteListScreen, ChartScreen, SettingsScreen, etc.), any service layer that reads/writes user preferences, and potentially lifecycle handlers that call `flushUserPreferencesPersistence` before app backgrounding or logout.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–3:** Standard file header banner using a repeating `=` delimiter. Identifies the file path as `src/state/userPreferences/index.ts`. This is a documentation-only comment block with no runtime effect.
  - **L4–5:** Blank separator line and the beginning of a block comment. `WHAT THIS FILE DOES:` heading.
  - **L6–7:** Describes the file as the "Public barrel entry point" for the module and lists that it re-exports shared TypeScript types from `./types`.
  - **L8–11:** Enumerates the specific types re-exported: `QuoteViewMode`, `ThemeMode`, `ChartTradeVolumeDisplayMode`, `LanguageCode`, `ChartColorScheme`, `ChartVisualType`, `ChartColorsConfig`, `ChartDisplaySettings`, `UserPreferencesState`. This comment serves as inline API documentation for developers navigating the codebase.
  - **L12–13:** Documents that chart color presets, default colors/display settings, and the theme-aware color resolver are re-exported from `./chartColors`.
  - **L14–15:** Documents that the persisted Zustand hook `useUserPreferences` and the write-barrier helper `flushUserPreferencesPersistence` are re-exported from `./store`. The term "write-barrier" implies this function awaits pending AsyncStorage writes.
  - **L16:** Blank line within the comment block.
  - **L17:** Section header `WHAT THIS DOES IN THE UI:` — shifts from internal module documentation to external consumer context.
  - **L18–20:** Explains that UI screens across Quotes, Chart, Trade, History, and Settings can import `useUserPreferences` and chart helpers from this single canonical path. This documents the barrel's role as an import facade.
  - **L21:** Closing `=` delimiter and end of the header comment block.
  - **L22:** Blank line separating the header comment from executable code.
  - **L23:** Single-line comment: "Re-export all shared user-preference TypeScript types for UI and service consumers." This describes the block that follows.
  - **L24–51:** A `export type { ... } from './types'` block. Using `export type` (TypeScript 3.8+ type-only re-export) ensures these symbols are erased at compile time and do not produce runtime imports. The individual exports are:
    - **L26:** `QuoteViewMode` — inline comment on L25 documents it as `'list' | 'table' | 'edit'` for the Quotes tab layout.
    - **L29:** `ThemeMode` — inline comment on L28 documents it as `'light' | 'dark'` for app-wide visual theme.
    - **L32:** `ChartTradeVolumeDisplayMode` — inline comment on L31 documents it as `'lots' | 'margin'` for chart quick-trade volume input display.
    - **L35:** `LanguageCode` — inline comment on L34 documents it as a 2-letter UI localization language code (`'en'`, `'es'`, etc.).
    - **L38:** `ChartColorScheme` — inline comment on L37 documents it as a selected chart color preset name or `'custom'`.
    - **L41:** `ChartVisualType` — inline comment on L40 documents it as chart series rendering style (`'candles'`, `'line'`, `'area'`, `'hollow'`, `'renko'`, or legacy `'bars'`).
    - **L44:** `ChartColorsConfig` — inline comment on L43 documents it as a map of CSS colors for chart canvas, candles, bars, line, and trade level overlays.
    - **L47:** `ChartDisplaySettings` — inline comment on L46 documents it as boolean visibility flags for Chart screen overlays, price lines, volumes, and headers.
    - **L50:** `UserPreferencesState` — inline comment on L49 documents it as the full Zustand store state + action contract for `useUserPreferences`.
    - **L51:** Closing `} from './types'` with semicolon.
  - **L52:** Blank line.
  - **L53:** Single-line comment: "Re-export chart color presets, defaults, and theme-aware color resolution helpers."
  - **L54–66:** An `export { ... } from './chartColors'` block (value re-exports, not type-only, since these are runtime constants and a function). The individual exports are:
    - **L56:** `CHART_COLOR_SCHEME_PRESETS` — inline comment on L55 documents built-in presets (`green_on_black`, `black_on_white`, `yellow_on_black`). This is a constant array or record.
    - **L59:** `DEFAULT_CHART_COLORS` — inline comment on L58 documents it as the default `ChartColorsConfig` object used on first launch.
    - **L62:** `DEFAULT_CHART_DISPLAY_SETTINGS` — inline comment on L61 documents it as default boolean visibility flags used on first launch.
    - **L65:** `resolveChartColorsForTheme` — inline comment on L64 documents it as a resolver that adapts structural canvas colors to the active Light/Dark app theme. This is a function, not just data, implying runtime logic.
    - **L66:** Closing `} from './chartColors'` with semicolon.
  - **L67:** Blank line.
  - **L68:** Single-line comment: "Re-export the Zustand store hook and AsyncStorage write-flush barrier."
  - **L69–75:** An `export { ... } from './store'` block (value re-exports). The individual exports are:
    - **L71:** `flushUserPreferencesPersistence` — inline comment on L70 documents it as a "Promise barrier that resolves once all queued preference writes have been committed to AsyncStorage." This is critical for lifecycle management (e.g., before app backgrounding, logout, or process termination) to ensure no data loss.
    - **L74:** `useUserPreferences` — inline comment on L73 documents it as a "React/Zustand hook providing reactive access to persisted user preferences and mutator actions." This is the primary consumer-facing API for all preference-driven UI.
    - **L75:** Closing `} from './store'` with semicolon.
  - **L76:** Trailing newline (file end).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure barrel/re-export file with no direct network calls, WebSocket connections, or endpoint references.

- **Strengths:**
  - **L24–51:** Using `export type` instead of `export` for type-only symbols is excellent practice — it ensures zero runtime overhead, enables `isolatedModules` compatibility, and prevents accidental circular runtime imports.
  - **L25–50:** Each re-exported type has an inline comment documenting its exact union members or semantic meaning, making the barrel self-documenting without requiring consumers to read `./types`.
  - **L69–75:** Exposing `flushUserPreferencesPersistence` at the barrel level is a strong design choice — it signals that consumers may need to await persistence before critical lifecycle events, preventing data loss on app backgrounding.
  - **Consistent structure:** The three re-export blocks (types → chart helpers → store) follow a logical ordering from foundational (types) to operational (store hook), making the file easy to scan.
  - **L1–21:** The extensive header comment block explicitly lists all re-exported symbols and their source modules, serving as both documentation and a checklist during refactoring.

- **Issues, Bugs & Risks:**
  - **No runtime issue in this file itself**, but there is an implicit coupling risk: if `./types`, `./chartColors`, or `./store` are missing or fail to export any of the listed symbols, this barrel will produce a compile-time error (good), but the error message may not clearly indicate which sub-module is at fault in large codebases.
  - **L54–66:** The `export { ... } from './chartColors'` block uses value re-exports. If `CHART_COLOR_SCHEME_PRESETS` or `DEFAULT_CHART_COLORS` are mutable objects/arrays exported by reference, consumers could accidentally mutate shared state. This is a risk if the source module doesn't freeze them (e.g., with `Object.freeze()` or `as const`).
  - **L71:** `flushUserPreferencesPersistence` is exported as a bare function. There is no indication in this barrel file of whether it's idempotent, whether concurrent calls are safe, or whether it clears internal state after resolving. If callers (e.g., logout handler + app background handler) call it concurrently, behavior depends entirely on the `./store` implementation.
  - **L74:** `useUserPreferences` is a React hook — its re-export is correct, but consumers must be aware that Zustand hooks require a React component context. There is no guard or documentation here about SSR/testing compatibility (though likely not relevant for a mobile app).

- **Recommended Changes & Improvements:**
  1. **Add `as const` or `Object.freeze()` documentation:** In `./chartColors`, ensure `CHART_COLOR_SCHEME_PRESETS` and `DEFAULT_CHART_COLORS` are frozen to prevent accidental mutation through the barrel's re-exported references.
  2. **Document `flushUserPreferencesPersistence` contract:** Add a comment at L70 about idempotency, thread safety, and whether it resets internal state after flushing. This is critical for developers calling it from multiple lifecycle hooks.
  3. **Consider adding a `VERSION` or `SCHEMA_VERSION` constant export:** For a persisted preferences module, exporting a schema version constant would allow migration logic to be centralized and versioned, especially important during app upgrades.
  4. **Add `export type` for `ChartColorsConfig` and `ChartDisplaySettings` explicitly at this level if they could also be used as runtime values:** Currently they are types only (L44, L47), which is correct, but if any consumer ever needs runtime validation (e.g., `z.infer<>`), the barrel should make it clear they are purely type-level.
  5. **Consider re-exporting the Zustand store's raw `create` instance** (not the hook) for advanced use cases like testing with `createStore` wrappers, but only if needed — this is a minor suggestion for testability.


---
<!-- chunk:m07-c038 in=10592 out=6476 verified=true -->

## `src/state/userPreferences/store.ts` (Lines 1–650 of 1654)

- **Purpose:** This file implements the global `useUserPreferences` Zustand store, which serves as the central reactive state container for user-configurable settings in the RTX5 mobile trading application. It manages persisted preferences such as theme mode, chart configuration, watchlist symbols, broker connection details, account environment classification, language, chart colors, display toggles, and per-symbol chart drawings. The file is the first 650 lines of a 1654-line module, covering imports, type definitions, helper functions, normalization/sanitization utilities, chart drawing persistence with debounced writes, and the beginning of the `normalizePersistedUserPreferencesState` function that handles cross-version schema migration.

- **Why We Use It:** This Zustand store is the single source of truth consumed by virtually every UI screen in the app — Quotes watchlist, Chart, Trade panel, History drawer, Account details, and Settings. Using Zustand with `persist` middleware backed by AsyncStorage provides declarative reactive state management with automatic disk persistence. The extensive normalization logic ensures that corrupted, legacy, or partially-written preference blobs from 24 historical schema versions never crash the app or leak stale defaults into the UI. The coalesced write mechanism prevents excessive disk I/O from rapid user interactions like theme toggles or volume stepping.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–37:** File header comment block. Documents three key responsibilities: (1) `normalizePersistedUserPreferencesState` for cross-version schema upgrades across 23 historical versions, (2) coalesced persistence via `requestAnimationFrame` + 100ms fallback timer with auth secret stripping and quota error recovery, and (3) cold-start auth & drawing hydration including legacy token migration to `SecureStore`. Also provides plain-English glossary for junior engineers (Zustand store, Hydration, Coalesce, Fail-closed).

  - **L39–45:** Imports `AsyncStorage` from `@react-native-async-storage/async-storage` — the React Native key-value disk storage for non-sensitive preferences and chart drawings. Comments explain this stores non-sensitive data only (auth secrets go to `SecureStore`).

  - **L42–46:** Imports `create` from `zustand` — the core Zustand state-store factory for building the app-wide shared state box that screens subscribe to.

  - **L45–46:** Imports `persist` from `zustand/middleware` — the persistence middleware that hydrates from and writes to `userPreferencesStorage`.

  - **L48–53:** Imports TypeScript contracts `PersistStorage` and `StorageValue` from `zustand/middleware` for custom `PersistStorage` adapters and `{ state, version }` envelopes. Also imports `captureActiveBrokerSession` and `subscribeActiveBrokerSession` from `../activeBrokerSession` for broker session lifecycle tracking.

  - **L54–57:** Imports `consumePrefetchedUserPreferencesRaw` and `USER_PREFERENCES_STORAGE_KEY` from `../../utils/startupIoCache` — a startup I/O cache that pre-fetches preferences before the full store initialization, reducing cold-start latency.

  - **L59–66:** Imports chart "Show on chart" overlay settings: `DEFAULT_CHART_SHOW_ON_CHART`, `buildChartShowOnChartSettingsFromLegacy`, `hasLegacyChartShowOnChartDefaults`, `normalizeChartShowOnChartSettings`, and type `ChartShowOnChartSettings` from `../../features/chart/chartShowOnChart`. These handle the migration of legacy flat boolean flags into the structured settings object.

  - **L68–74:** Imports drawing persistence helpers: `PersistedChartDrawingsBySymbol` type, `getChartDrawingBucketKey`, `getChartDrawingLabels`, and `sanitizePersistedChartDrawings` from `../../features/chart/drawingPersistence`. These provide canonical bucket-key derivation and sanitization for per-symbol chart drawing geometry.

  - **L76–83:** Imports account environment domain logic: `buildAccountEnvironmentKey`, `mergeAccountEnvironment`, and types `AccountEnvironment`, `AccountEnvironmentSource`, `AccountEnvironmentState` from `../../domain/accountType`. This is the domain reducer for Demo/Real/Contest environment classification with provenance tracking.

  - **L85–86:** Imports `normalizeCandleHistoryTimeframe` from `../../domain/candles/core/candles` — normalizes raw timeframe strings like `'1m'` or `'M1'` into canonical chart timeframe codes.

  - **L88–89:** Imports `DEFAULT_TRADE_VOLUME` and `normalizeTradeVolume` from `../../utils/tradeVolume` — default lot size `0.01` and volume clamp/step normalizer.

  - **L91–92:** Imports `normalizeLanguageCode` from `../../i18n/translations` — normalizes arbitrary locale strings into supported 2-letter `LanguageCode` values.

  - **L94–99:** Imports public demo broker constants: `ORRNN_DEMO_PUBLIC_BROKER_ID`, `ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL`, and `resolveBrokerConnectionWithPublicDemoDefault` from `../../config/orrnnDemoPublicMarket`. This provides the fallback resolver for clean/logged-out installations to use a public demo broker.

  - **L101–104:** Imports `migrateLegacyAuthSessionCredentials` from `../brokerSessionStorage` — a one-time migration helper that moves legacy plain-text tokens into hardware-backed `SecureStore`.

  - **L106–110:** Imports `isAsyncStorageCapacityError` and `pruneObsoleteSessionCaches` from `../sessionCacheStorage` — helpers to detect SQLite/AsyncStorage disk-full errors and evict old session caches to free space.

  - **L112–118:** Imports chart color constants: `CHART_COLOR_SCHEME_PRESETS`, `DEFAULT_CHART_COLOR_SCHEME`, `DEFAULT_CHART_COLORS`, and `DEFAULT_CHART_DISPLAY_SETTINGS` from `./chartColors`. These are built-in chart color presets, the default color scheme, default colors, and default display toggles.

  - **L120–125:** Imports auth persistence helpers: `failClosedPersistedAuthState`, `injectRuntimeCredentials`, and `sanitizePreferenceAuthStorageValue` from `./authPersistence`. These strip secrets, inject runtime credentials, or fail closed on restore errors.

  - **L127–128:** Imports `setImmediateThemeMode` from `../themeMode` — a priority-aware theme clock setter that paints navigation/drawer chrome before background persistence.

  - **L130–131:** Imports `completeChartDrawingHydration` from `./chartDrawingHydration` — an atomic merger that publishes restored chart drawings from disk into `useUserPreferences`.

  - **L133–142:** Imports shared TypeScript types: `ChartColorsConfig`, `ChartDisplaySettings`, `ChartTradeVolumeDisplayMode`, `ChartVisualType`, `LanguageCode`, `ThemeMode`, and `UserPreferencesState` from `./types`. These define the shape of the user preferences state.

  - **L144–145:** Declares `defaultSymbols` as an empty string array — the default empty watchlist before the initial symbol set is seeded from the broker catalog.

  - **L147–149:** Defines `normalizeBrokerConnectionId` — a helper that trims a nullable broker ID into a clean string for case-preserving equality checks using `String(brokerId ?? '').trim()`.

  - **L151–201:** Defines `PersistedUserPreferencesState` as `Omit<UserPreferencesState, ...>` — this is the subset of `UserPreferencesState` that gets serialized to AsyncStorage. It excludes `hasHydrated` and all action methods (setter functions like `setLanguage`, `login`, `logout`, `setThemeMode`, `addQuoteSymbol`, `removeQuoteSymbol`, `setQuoteSymbols`, `setChartSymbol`, `setChartTimeframe`, `setTradeVolume`, etc.), totaling 47 omitted members. This is a TypeScript compile-time type only.

  - **L203–204:** Declares `pendingPreferenceWrites` — a `Map<string, StorageValue<PersistedUserPreferencesState>>` that buffers the latest un-flushed preference snapshots keyed by storage name. This is the coalescing buffer for rapid updates.

  - **L206–210:** Declares `queuedPreferenceWrites` — a `Map<string, { value, operation }>` for in-flight queue entries per storage key. This allows rapid updates to overwrite `value` in place while an earlier write is still running, ensuring only the latest value reaches disk.

  - **L212–213:** Declares `preferenceWriteFlushScheduled` — a boolean flag indicating whether a post-frame or timer flush is already scheduled. Prevents double-scheduling.

  - **L215–216:** Declares `preferenceWriteFlushFallbackTimer` — handle to the 100ms fallback timer. This flushes pending writes even if `requestAnimationFrame` pauses in background (e.g., when the app is minimized).

  - **L218–219:** Declares `preferenceWriteQueue` — a serialized promise chain (`Promise<void>`) ensuring AsyncStorage writes and removals execute strictly in order. This prevents race conditions between concurrent writes.

  - **L221–223:** Declares `preferenceWriteOperation` — a separate promise for queue chaining recovery. The comment explains this captures the unswallowed result even when the scheduled write has already started, allowing explicit durability checks.

  - **L225–226:** Defines `PREFERENCES_STORAGE_VERSION = 24` — the current schema version for `rtx5-user-preferences-v2` persisted state.

  - **L228–229:** Defines `CHART_DRAWING_RECORDS_STORAGE_KEY = 'rtx5-chart-drawing-records-v1'` — a dedicated AsyncStorage key for per-symbol chart drawing geometry records, stored separately from the main user preferences.

  - **L231–245:** Defines `LEGACY_BLUE_DEFAULT_CHART_COLORS` — the former blue-candle default chart palette used in older app versions. Contains `background: '#121212'`, `foreground: '#94A3B8'`, `grid: 'rgba(255,255,255,0.26)'`, `candlesUptrend: '#2962FF'`, `candlesDowntrend: '#EF5350'`, `hollowBody: '#121212'`, `barsUptrend: '#2962FF'`, `barsDowntrend: '#EF5350'`, `lineBody: '#2962FF'`, `tradeOpen: '#2962FF'`, `tradeTpSl: '#089981'`, `tradeStopOut: '#DC2626'`. Used during migration to detect and upgrade to `green_on_black` scheme.

  - **L247–258:** Defines `LEGACY_BLUE_DEFAULT_REQUIRED_COLOR_KEYS` — the array of keys compared when checking whether a persisted `chartColors` object is still untouched legacy blue defaults. Contains 9 keys: `background`, `foreground`, `grid`, `candlesUptrend`, `candlesDowntrend`, `hollowBody`, `barsUptrend`, `barsDowntrend`, `lineBody`.

  - **L260–262:** Defines `asRecord` — a narrowing helper that returns `value` as a plain `Record<string, unknown>` if it's a non-null, non-array object, or `{}` otherwise. This is used extensively to safely coerce untrusted persisted data.

  - **L264–269:** Defines `asString` — returns a trimmed non-empty string if `value` is a string with content, or `fallback` otherwise. Checks `typeof`, trims, then tests length > 0.

  - **L271–273:** Defines `asBoolean` — returns `value` if it's a boolean, or `fallback` (default `false`) otherwise. Simple type guard.

  - **L275–277:** Defines `asFiniteNumber` — returns `value` if it's a finite number, or `fallback` otherwise. Uses `Number.isFinite()` to reject `NaN`, `Infinity`, and `-Infinity`.

  - **L279–281:** Defines `normalizeChartColorForComparison` — canonicalizes a color value to lowercase without spaces for case/whitespace-insensitive equality checks. Trims, lowercases, and removes all whitespace via regex.

  - **L283–289:** Defines `asStringArray` — extracts an array of non-empty trimmed strings from `value`, returning `[]` if `value` is not an array. Maps each item to a trimmed string, then filters out empty strings.

  - **L291–292:** Defines `isThemeMode` — type guard checking whether `value` is a valid `ThemeMode` (`'light'` or `'dark'`).

  - **L294–296:** Defines `isQuoteViewMode` — type guard for valid Quotes tab view modes: `'list'`, `'table'`, or `'edit'`.

  - **L298–300:** Defines `isChartTradeVolumeDisplayMode` — type guard for valid chart volume display modes: `'lots'` or `'margin'`.

  - **L302–312:** Defines `normalizeChartVisualType` — normalizes persisted or incoming chart visual types. Migrates retired `'bars'` to `'candles'` (L305). Accepts `'candles'`, `'line'`, `'area'`, `'hollow'`, `'renko'` as valid values (L309–311), falling back to `'candles'` for unknown or obsolete stored values. This migration reflects product decisions to retire OHLC bars from the chart type picker.

  - **L314–316:** Defines `isPriceSource` — type guard for valid chart `priceSource` values: `'bid'` or `'ask'`.

  - **L318–320:** Defines `isOpenOrderMode` — type guard for valid order entry modes: `'Regular'`, `'Risk calculator'`, or `'One-click'`.

  - **L322–324:** Defines `isChartColorScheme` — type guard for valid `ChartColorScheme` values: `'green_on_black'`, `'black_on_white'`, `'yellow_on_black'`, or `'custom'`.

  - **L326–328:** Defines `isAccountEnvironment` — type guard for any valid `AccountEnvironment` including `'unknown'`: `'demo'`, `'real'`, `'contest'`, or `'unknown'`.

  - **L330–334:** Defines `isKnownAccountEnvironment` — type guard for resolved non-unknown `AccountEnvironment` values: `'demo'`, `'real'`, or `'contest'`. Excludes `'unknown'` from the narrowed type.

  - **L336–343:** Defines `isAccountEnvironmentSource` — type guard for recognized `AccountEnvironmentSource` provenance tags: `'backend-explicit'`, `'backend-group'`, `'demo-registration'`, `'initial-fallback'`, `'legacy-persisted'`, or `'unknown'`.

  - **L345–363:** Defines `toAccountEnvironmentPatch` — converts a domain `AccountEnvironmentState | null` into four synchronized store fields: `accountType`, `accountEnvironmentSource`, `accountEnvironmentKey`, `isDemoAccount`. When environment is null, returns safe defaults (`'unknown'` for type, `false` for isDemoAccount).

  - **L365–381:** Defines `readCurrentAccountEnvironment` — reconstructs a domain `AccountEnvironmentState` from current store state if a known classification is present. Requires both `accountEnvironmentKey` to be truthy AND `accountType` to be a known environment (`demo`/`real`/`contest`). Sets `isDemoAccount` based on whether `accountType === 'demo'`.

  - **L383–397:** Defines `normalizeChartColors` — merges valid string color entries on top of `DEFAULT_CHART_COLORS`. Iterates over default keys and copies only non-empty string values, preserving defaults for missing/invalid entries.

  - **L399–406:** Defines `isLegacyBlueDefaultChartColors` — returns `true` if `value` matches every core color of the retired `LEGACY_BLUE_DEFAULT_CHART_COLORS` palette. Uses `normalizeChartColorForComparison` for case/whitespace-insensitive comparison across all 9 required color keys.

  - **L408–412:** Defines `buildChartColorsForScheme` — builds a complete `ChartColorsConfig` for a named built-in preset by spreading `DEFAULT_CHART_COLORS` then overlaying the scheme-specific colors from `CHART_COLOR_SCHEME_PRESETS[scheme].colors`.

  - **L414–444:** Defines `normalizeChartDisplay` — normalizes persisted `chartDisplay` object with legacy migration support. Handles `showBidPriceLine` → `showLivePriceLine` migration (L428–431). When `showOHLC` was never persisted, forces `true` (L435–437) since the historical default was `false` which hid OHLC under the symbol picker. Mirrors `showBidPriceLine` to `showLivePriceLine` for backward compatibility and normalizes `showAskPriceLine` (L440–441).

  - **L446–474:** Defines `normalizeAccountDetails` — normalizes persisted `accountDetails`, returning `null` if no valid `id` exists. Extracts optional runtime credentials (`accessToken`, `refreshToken`, `expiresAt`) from a nested `credentials` object. Only attaches credentials when `accessToken` is present, preventing empty credential objects from leaking into state.

  - **L476–486:** Defines `normalizeDrawingRecordsBySymbol` — normalizes a raw symbol-to-drawings map by canonicalizing each symbol bucket key via `getChartDrawingBucketKey` and sanitizing each drawing array via `sanitizePersistedChartDrawings`. Uses `Object.fromEntries` with `Object.entries` mapping.

  - **L488–491:** Declares chart drawing persistence debounce infrastructure: `CHART_DRAWING_PERSIST_DEBOUNCE_MS = 500` (500ms debounce), `pendingChartDrawingRecords` (nullable pending records buffer), and `chartDrawingPersistTimer` (setTimeout handle).

  - **L493–506:** Defines `flushPendingChartDrawingPersist` — clears the timer, checks for pending records, writes `JSON.stringify(recordsToWrite)` to AsyncStorage at `CHART_DRAWING_RECORDS_STORAGE_KEY`. Catches errors and logs them without throwing, allowing the app to continue with stale data rather than crashing.

  - **L508–518:** Defines `persistChartDrawingRecordsBySymbol` — debounced persistence of per-symbol chart drawings. Sets `pendingChartDrawingRecords`, clears any existing timer, then schedules a new `setTimeout` with the 500ms debounce. The `unref()` call on L517 prevents the timer from keeping the Node.js event loop alive (useful in test environments).

  - **L520–534:** Defines `readChartDrawingRecordsBySymbol` — async function that reads and sanitizes per-symbol chart drawings from AsyncStorage. On parse failure, logs the error, attempts to remove the corrupted key, and returns an empty object `{}` as a safe fallback.

  - **L536–540:** Exports `normalizePersistedUserPreferencesState` — the main migration function that upgrades raw persisted preference objects from any historical schema version into valid `PersistedUserPreferencesState`. Takes `persistedState: unknown` and optional `version` defaulting to `PREFERENCES_STORAGE_VERSION`.

  - **L541:** Coerces `persistedState` to a safe record via `asRecord()`.

  - **L543–552:** Extracts legacy top-level "Show on chart" booleans from early schema versions: `showOpenPositions`, `showTpSlStopLimit`, `showClosedPositions`, `showTradingSignals`, `showHmrPeriods`, `showPriceAlerts`, `showPotentialStopOut`. Each is conditionally extracted only if it's a boolean type, otherwise `undefined`.

  - **L554–561:** Determines whether to reset legacy show-on-chart flags. If version < 4 and the state has legacy defaults (`hasLegacyChartShowOnChartDefaults`), uses `DEFAULT_CHART_SHOW_ON_CHART`. Otherwise normalizes via `normalizeChartShowOnChartSettings`, building from legacy if `chartShowOnChart` is missing.

  - **L563–568:** Normalizes embedded drawing records and derives active labels for `chartSymbol` (defaulting to `'GBPUSD'`). Gets drawing labels from the bucket matching the current chart symbol.

  - **L570–574:** Normalizes `accountDetails` and computes `isLoggedIn`. Login requires both `state.isLoggedIn === true` AND a valid `accessToken` in credentials — this is the "fail-closed" pattern: without a runtime token, the app defaults to logged-out state.

  - **L576–589:** Resolves broker connection using `resolveBrokerConnectionWithPublicDemoDefault`. A clean install starts on the public demo broker, but an explicit saved broker selection is preserved. The resolver takes `brokerId`, `serverUrl`, and `isLoggedIn` as inputs.

  - **L591–599:** Computes `expectedAccountEnvironmentKey` as `brokerId:accountId` for signed-in accounts. Also reads `persistedEnvironmentKey` and `persistedEnvironmentSource` with validation.

  - **L601–636:** Reconciles the account's Demo/Real environment classification. Three branches: (1) If persisted key matches expected key AND accountType is valid, preserve the persisted classification with `mergeAccountEnvironment`. (2) If version < 23 and `isDemoAccount` is a boolean, upgrade the pre-v23 boolean into a `'legacy-persisted'` environment classification. (3) Otherwise (key mismatch or missing), initialize as `'unknown'` until the account snapshot arrives.

  - **L638–641:** Converts the resolved domain environment into the store patch using `toAccountEnvironmentPatch`.

  - **L643–650:** Migrates pre-v11 default `'Last 6 months'` history range (without custom date bounds) to `'All time'`. Uses conditional: if version < 11 AND `historyRange === 'Last 6 months'` AND both `historyFromMs` and `historyToMs` are null, then `'All time'`; otherwise falls back to `asString(state.historyRange, 'All time')`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - No direct HTTP/WebSocket calls in this slice. The file references `ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL` (L97) as an imported constant for broker connection resolution, but no URL is constructed or called directly in lines 1–650.
  - AsyncStorage key: `rtx5-user-preferences-v2` (via `USER_PREFERENCES_STORAGE_KEY` import at L56)
  - AsyncStorage key: `rtx5-chart-drawing-records-v1` (L229)
  - Storage version: 24 (L226)

- **Strengths:**
  - **Defensive normalization (L260–334):** Comprehensive type-guard functions (`asRecord`, `asString`, `asBoolean`, `asFiniteNumber`, `asStringArray`, `isThemeMode`, `isQuoteViewMode`, etc.) ensure that corrupted or unexpected persisted data never propagates into the UI state. Every field is independently validated with sensible fallbacks.
  - **Fail-closed auth pattern (L572–574):** `isLoggedIn` requires both a persisted boolean AND a valid `accessToken`, preventing stale session data from keeping the app in a logged-in state after credentials expire or become corrupted.
  - **Coalesced write infrastructure (L203–223):** The `pendingPreferenceWrites` map, `queuedPreferenceWrites` map, `preferenceWriteFlushScheduled` flag, and serialized promise chain provide a robust mechanism for deduplicating rapid preference updates into single disk writes.
  - **Debounced chart drawing persistence (L488–518):** The 500ms debounce with `clearTimeout` + `unref()` pattern prevents excessive writes during drag/move bursts while ensuring timers don't block process exit in test environments.
  - **Schema versioning (L537–540, L554–561, L617–626, L643–650):** Explicit version-gated migration logic handles backward compatibility across 24 schema versions, with specific handling for v4 (show-on-chart), v11 (history range), and v23 (account environment) migrations.
  - **Color comparison normalization (L279–281, L399–406):** Case-insensitive, whitespace-insensitive color comparison for legacy palette detection prevents false-negative migration failures caused by cosmetic color string variations.

- **Issues, Bugs & Risks:**
  - **L219 vs L223 — Potential promise leak:** `preferenceWriteQueue` and `preferenceWriteOperation` are both module-level promise chains. If `preferenceWriteQueue` rejects and the rejection is not caught before `preferenceWriteOperation` is reassigned, there's a risk of unhandled promise rejections. The comment on L221–223 acknowledges this but the actual chaining logic is beyond line 650.
  - **L503 — Error swallowing in `flushPendingChartDrawingPersist`:** The `.catch()` handler logs the error but resolves the promise successfully (returns `undefined`). Callers cannot distinguish between a successful write and a failed write, potentially causing data loss without retry.
  - **L517 — `unref()` availability:** The `unref?.()` pattern assumes the timer object might support `unref()` (Node.js). In React Native's Hermes runtime, `setTimeout` returns a numeric ID, not an object with `unref()`. The optional chaining (`?.`) prevents a crash, but the `as` cast on the same line is fragile.
  - **L556 — Nullish coalescing on `version` parameter:** `(version ?? 0) < 4` — if `version` is explicitly `0`, the `??` operator won't trigger (since `0` is not null/undefined), which is correct. However, the default parameter `version = PREFERENCES_STORAGE_VERSION` at L539 means `version` is always defined unless `undefined` is explicitly passed, making the `?? 0` fallback potentially unreachable in normal usage.
  - **L489–491 — Module-level mutable state:** `pendingChartDrawingRecords`, `chartDrawingPersistTimer` are module-level singletons. In development with hot reloading, these could retain stale state from previous module evaluations, potentially causing duplicate writes or stale data overwrites.
  - **L565 — Hardcoded default chart symbol `'GBPUSD'`:** The default fallback `'GBPUSD'` is a business-specific assumption that may not be appropriate for all market locales or broker configurations.
  - **L601–636 — Complex conditional logic with overlapping branches:** The three-way branch for account environment reconciliation (L604–635) is logically sound but tightly coupled. A mismatch in `expectedAccountEnvironmentKey` construction (L592–594) could cause silent falls-through to the `'unknown'` branch, degrading user experience without clear diagnostic logging.

- **Recommended Changes & Improvements:**
  - **L503:** Consider re-throwing or returning a discriminated result type from `flushPendingChartDrawingPersist` so callers can implement retry logic for transient failures rather than silently swallowing errors.
  - **L517:** Replace the `as` cast + optional chaining with a runtime check: `if (typeof (chartDrawingPersistTimer as any)?.unref === 'function') (chartDrawingPersistTimer as any).unref()` or use a platform-aware helper to avoid TypeScript cast fragility.
  - **L565:** Make the default chart symbol configurable via a parameter or environment variable rather than hardcoding `'GBPUSD'`, to support different market configurations.
  - **L601–636:** Add structured logging (e.g., `console.warn`) when the environment classification falls through to the `'unknown'` branch (L628–635), as this indicates a potential mismatch between persisted and expected account keys that may warrant investigation.
  - **General:** Consider extracting the type-guard functions (L260–343) into a shared `validationGuards.ts` module, as many of these patterns (`asString`, `asBoolean`, `isThemeMode`) are likely reusable across other stores.


---
<!-- chunk:m07-c039 in=10666 out=2378 verified=true -->

## `src/state/userPreferences/store.ts` (Lines 651–1300 of 1654)
- **Purpose:** Migration logic for chart colors, display flags, and volume pane synchronization. Contains `flushPendingPreferenceWrites` and `schedulePreferenceWriteFlush` for debounced coalesced AsyncStorage persistence. Defines the custom Zustand `PersistStorage` adapter (`userPreferencesStorage`) with auth secret sanitization, SecureStore credential migration, and fail-closed handling. Includes `partializeUserPreferences` to project serializable state. Initializes the `useUserPreferences` Zustand store with defaults and action creators for login, logout, token updates, and UI preference toggles.
- **Why We Use It:** Zustand `persist` middleware requires a custom `PersistStorage` to enforce security (auth redaction, SecureStore migration) and performance (debounced coalesced writes via `pendingPreferenceWrites` + `requestAnimationFrame` scheduling) beyond default JSON serialization. The `partializeUserPreferences` function explicitly strips runtime secrets before disk persistence, preventing credential leakage. The flush mechanism avoids per-frame SQLite writes on React Native, critical for trading app responsiveness.

- **Line-by-Line & Comment Walkthrough:**
  - **L652–656:** Legacy chart color migration logic. Checks if `chartColors` has persisted entries and validates `chartColorScheme` against known schemes.
  - **L658–660:** Determines if the default chart color scheme should be enforced. Logic handles cases where the user has custom colors but the scheme is unset or explicitly set to 'custom' with legacy blue defaults.
  - **L662–668:** Calculates `nextChartColorScheme` and `nextChartColors`. Uses `buildChartColorsForScheme` if a standard scheme is selected, otherwise normalizes custom colors.
  - **L670–686:** Normalizes `chartDisplay` flags. Migrates legacy `showClosedPositions` to `showTradeHistory`. Crucially, L673–678 forces `showTicker: true` for versions `< 24` to fix a specific regression where users accidentally hid the ticker.
  - **L688–701:** Synchronizes legacy `chartViewportShowVolumePane` with newer `showTickVolumes` and `showRealVolumes` flags. Ensures volume pane visibility is derived correctly from the underlying toggle states.
  - **L703–762:** Returns the fully normalized persisted state object. Includes extensive type guards (`isThemeMode`, `isQuoteViewMode`, etc.) and defaults (e.g., `themeMode: 'dark'`, `tradeVolume: 0.01`). L742–745 enforce that `oneClickAccepted` requires BOTH explicit acceptance AND disclaimer acceptance to be true.
  - **L765–839:** `flushPendingPreferenceWrites` function. Clears scheduled flags (L767–772). Drains `pendingPreferenceWrites` map (L775). Coalesces rapid updates by key (L784–792). Sanitizes values using `sanitizePreferenceAuthStorageValue` (L806) before writing to `AsyncStorage`. Handles capacity errors by pruning caches and retrying once (L813–819).
  - **L841–843:** `flushUserPreferencesPersistence` exported function. Awaits both standard preference writes and specific chart drawing persistence (`flushPendingChartDrawingPersist`).
  - **L845–867:** `schedulePreferenceWriteFlush` function. Uses `requestAnimationFrame` (L852–855) to defer writes until after the UI frame paints. Falls back to `setTimeout(16)` for headless tests. Includes a 100ms fallback timer (L866) to ensure writes occur even if the app backgrounds or `rAF` pauses.
  - **L869–960:** `userPreferencesStorage` custom `PersistStorage` adapter. `getItem` (L872) consumes pre-fetched preferences from `entry-classic.js` (L878–880) to speed up cold starts. Parses JSON and sanitizes auth secrets (L885–886). Calls `migrateLegacyAuthSessionCredentials` (L898) to restore/verify SecureStore credentials. If secure read fails transiently (L903), it fails closed. If credentials are missing or invalid (L920–924), it resets auth state. Handles corrupted JSON by clearing the storage key (L952–956).
  - **L962–966:** `setItem` implementation. Enqueues writes into `pendingPreferenceWrites` and triggers `schedulePreferenceWriteFlush` instead of writing immediately.
  - **L967–979:** `removeItem` implementation. Discards pending in-memory snapshots (L969) and queues a removal operation after started/queued writes (L974–976).
  - **L982–1043:** `partializeUserPreferences` function. Projects `UserPreferencesState` to `PersistedUserPreferencesState`. Explicitly includes `accountDetails` (ID, name, server) but excludes `credentials` (L1028–1035). Note `chartDrawings` is hardcoded to `[]` (L1004) because drawings are stored separately in `CHART_DRAWING_RECORDS_STORAGE_KEY`.
  - **L1045–1178:** `useUserPreferences` store initialization. Defines default state values (e.g., `themeMode: 'dark'`, `chartSymbol: 'GBPUSD'`, `tradeVolume: 0.01`, `brokerServerUrl: ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL`).
  - **L1180–1187:** Basic setters for `biometricLockEnabled`, `enableNews`, `language`.
  - **L1189–1232:** `login` action. Sets `isLoggedIn: true`, resets `oneClickAccepted` if switching accounts (L1208–1213), merges account environment, and persists `accountDetails` with `credentials` (L1221–1230).
  - **L1234–1250:** `logout` action. Clears session state, account environment, and watchlist, but preserves broker selection (L1236–1237).
  - **L1252–1267:** `updateTokens` action. Updates `accountDetails.credentials` without triggering a full re-render of unrelated state.
  - **L1269–1300:** UI actions for `quoteViewMode`, `themeMode` (with immediate visual update L1276), and `quoteSymbols` management. `setChartSymbol` (L1298) updates the active symbol and drawing bucket.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **URL:** `ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL` (L1154) — Default broker gateway URL.
  - **Storage Key:** `USER_PREFERENCES_STORAGE_KEY` (L878) — Key for user preferences in AsyncStorage.
  - **Storage Key:** `CHART_DRAWING_RECORDS_STORAGE_KEY` (L1002) — Separate key for chart drawings.
  - **Protocol:** `AsyncStorage` (React Native) for persistence; `SecureStore` for credentials (implied by `migrateLegacyAuthSessionCredentials`).
  - **Error Handling:** `isAsyncStorageCapacityError` check with retry logic (L813–819).

- **Strengths:**
  - **Security Hardening (L806, L886, L920–924, L1028–1035):** rigorous sanitization of `accountDetails` and `credentials` before persistence; `partializeUserPreferences` explicitly strips tokens/secrets. Fail-closed logic on transient secure read errors prevents partial auth hydration.
  - **Performance Optimization (L765–867):** `pendingPreferenceWrites` coalescing + `requestAnimationFrame` scheduling prevents SQLite write storms during rapid UI interactions. Fallback timer (L866) handles backgrounding.
  - **Legacy Migration (L652–701):** Robust handling of legacy `chartColors`, `showClosedPositions`, and `chartViewportShowVolumePane` ensures backward compatibility while enforcing new defaults.
  - **Cold Start Optimization (L874–880):** `consumePrefetchedUserPreferencesRaw` leverages pre-warmed reads from `entry-classic.js`, reducing cold launch time.

- **Issues, Bugs & Risks:**
  - **Race Condition (L1298–1300):** `setChartSymbol` calls `getChartDrawingBucketKey(symbol)` but the implementation is cut off. If `getChartDrawingBucketKey` relies on state that hasn't updated yet, drawing buckets might mismatch.
  - **Stale Data Risk (L1004):** `chartDrawings: []` in `partializeUserPreferences` assumes `CHART_DRAWING_RECORDS_STORAGE_KEY` is always authoritative. If that separate store is corrupted/missing, chart drawings are lost with no fallback to the main preference blob.
  - **Capacity Error Retry Logic (L813–819):** Retries `persistWrite` once after pruning. If the disk is truly full (not just cache bloat), the second `persistWrite` will also fail, potentially leaving state inconsistent if the error isn't caught upstream.
  - **SecureStore Transient Failure (L903–906):** Catches `migrateLegacyAuthSessionCredentials` errors and sets `secureReadFailedTransiently = true`. L915–918 fails closed, which is secure, but might force unnecessary re-logins if Keychain/Keystore is temporarily locked (e.g., biometric prompt pending).

- **Recommended Changes & Improvements:**
  - **L1298:** Ensure `setChartSymbol` fully updates `chartDrawingRecordsBySymbol` or relies on a derived selector if the bucket key changes.
  - **L813–819:** Add explicit handling for the second `persistWrite` failure to prevent silent data loss if pruning doesn't free enough space.
  - **L915–918:** Consider queuing the fail-closed reset if the error is strictly `ERR_SEC_ITEM_NOT_FOUND` vs. a generic transient error, to distinguish between "never logged in" and "Keychain locked".
  - **L1004:** Document clearly in `partializeUserPreferences` that `chartDrawings` is deprecated in the main blob and MUST NOT be read from there, to prevent future developers from re-enabling it.


---
<!-- chunk:m07-c040 in=6401 out=4195 verified=true -->

## `src/state/userPreferences/store.ts` (Lines 1301–1654 of 1654)

- **Purpose:** This is the tail section of the `userPreferences` Zustand store — a persistent, user-scoped state container in the RTX5 mobile app. It defines UI-state actions for chart configuration (timeframe, visual type, volume pane, drawings, color schemes, scroll locking), trading controls (lot volume, trade volume display mode, order entry mode, one-click trading acceptance), history date filters, account environment reconciliation, broker connection management, chart drawing persistence to AsyncStorage, hydration lifecycle (onRehydrateStorage), and a subscription that synchronizes credentials from the broker session layer. The store uses Zustand's `persist` middleware to survive app restarts and includes custom schema migration and merge logic.

- **Why We Use It:** This file centralizes every user-facing preference and chart-related UI toggle into a single Zustand store, making them accessible to any React component via `useUserPreferences`. The persistence layer (AsyncStorage via `persist`) ensures that chart layouts, color schemes, drawing annotations, and trading preferences survive cold starts. The `onRehydrateStorage` hook orchestrates a two-phase hydration: core preferences load first (enabling immediate UI paint), then chart drawings are restored asynchronously to avoid blocking Android's serial SQLite executor. The broker session subscription at the bottom ensures that credential rotations from `brokerApi` are immediately reflected in the UI store without requiring components to manually poll or re-subscribe.

- **Line-by-Line & Comment Walkthrough:**

  - **L1301–1307:** Completes a previous action block (context from before L1301). Retrieves `nextDrawings` from `state.chartDrawingRecordsBySymbol[nextKey]` with an empty-array fallback, then returns an object with `chartSymbol` and `chartDrawings` (computed via `getChartDrawingLabels`). This is the tail of a per-symbol chart drawing state derivation action.

  - **L1309–1310:** `setChartTimeframe` normalizes the incoming `timeframe` through `normalizeCandleHistoryTimeframe` before setting it, ensuring retired/legacy timeframe strings are mapped to current valid values.

  - **L1312–1327:** `setTradeVolume` has extensive inline comments (L1314–L1321) explaining why it does NOT re-normalize with default bounds. The caller (ChartScreen) already normalizes against instrument-specific step volumes. The action checks if `volume` is a finite positive number; if so, it uses it directly. Otherwise, it falls back to `normalizeTradeVolume(volume)` as a safety net. The result is set as `tradeVolume`.

  - **L1329–1330:** `setChartTradeVolumeDisplayMode` sets the volume display mode (e.g., `'lots'` vs `'margin'`) for the chart quick-trade bar.

  - **L1332–1333:** `setChartVisualType` normalizes the chart visual type through `normalizeChartVisualType`, which handles retiring legacy values like `'bars'` to `'candles'`.

  - **L1335–1345:** `setChartViewportShowVolumePane` atomically sets `chartViewportShowVolumePane` to the `visible` value AND sets `showTickVolumes` to `visible` and `showRealVolumes` to `false` within `chartDisplay`. The comment explains this is a "Quick Volumes toggle" that turns volume on/off atomically.

  - **L1347–1348:** `setChartViewportShowDrawingToolbar` shows/hides the floating drawing toolbar on the chart screen.

  - **L1350–1351:** `setChartOneClickPanelAtBottom` controls whether the One-Click trading panel docks at the bottom (`true`) or top (`false`).

  - **L1353–1354:** `setChartVerticalScrollingLocked` locks/unlocks vertical chart scrolling and scaling.

  - **L1356–1357:** `setChartAutoScaleEnabled` enables/disables automatic vertical price-axis scaling on the chart.

  - **L1359–1363:** `addChartDrawing` appends a drawing label to the current `chartDrawings` array using spread syntax (`[...list, drawing]`).

  - **L1365–1368:** `removeChartDrawing` filters a drawing label out of the current `chartDrawings` array by reference equality (`item !== drawing`).

  - **L1370–1371:** `setChartDrawings` replaces the entire `chartDrawings` label array.

  - **L1373–1391:** `setChartDrawingRecordsForSymbol` sanitizes input drawings via `sanitizePersistedChartDrawings`, computes a `bucketKey` via `getChartDrawingBucketKey(symbol)`, creates a new `nextRecordsBySymbol` map, persists to AsyncStorage via `persistChartDrawingRecordsBySymbol`, and conditionally updates `chartDrawings` if the updated bucket matches the currently active chart symbol.

  - **L1393–1412:** `removeChartDrawingRecordForSymbol` removes a single drawing by `drawingId` from a symbol's bucket. Uses the same bucket key computation, filtering, persistence, and conditional active-label update pattern as L1373–L1391.

  - **L1414–1415:** `setChartLockAll` locks/unlocks all chart drawings against drag edits on the canvas.

  - **L1417–1418:** `setChartHideAll` hides/shows all chart drawings on the canvas.

  - **L1420–1427:** `setChartShowOnChartItem` updates a single key-value toggle inside `chartShowOnChart` using spread syntax, allowing individual overlay toggles (e.g., bid/ask lines) to be toggled independently.

  - **L1429–1430:** `setHistorySummaryDetailsVisible` shows/hides collapsible summary details on the History tab.

  - **L1432–1433:** `setTradeSummaryDetailsVisible` shows/hides collapsible account metrics on the Trade tab.

  - **L1435–1436:** `setPriceSource` updates the chart price source (`'bid'` or `'ask'`).

  - **L1438–1439:** `setOpenOrderMode` sets the preferred order entry mode (`'Regular'`, `'Risk calculator'`, or `'One-click'`).

  - **L1441–1446:** `setOneClickAccepted` sets both `oneClickAccepted` and `oneClickDisclaimerAccepted` to the same value, ensuring acceptance of the trading mode auto-accepts the disclaimer.

  - **L1448–1449:** `setOneClickDisclaimerAccepted` records acceptance of the One-Click trading disclaimer modal independently.

  - **L1451–1452:** `setHistoryRange` sets a preset history date filter range and explicitly clears custom `historyFromMs`/`historyToMs` bounds to `null`, preventing stale custom ranges from persisting when a preset is selected.

  - **L1454–1459:** `setHistoryDateRange` saves custom history start/end millisecond bounds. The `range` parameter is optional — if defined, it also updates `historyRange`; if undefined, `historyRange` is left untouched via conditional spread.

  - **L1461–1489:** `mergeAccountEnvironmentForAccount` reconciles a resolved account environment (`'demo'` | `'real'`). L1464–L1466: Builds the current account environment key from `brokerId` and `accountDetails.id`, but only if logged in and both IDs exist. L1468–L1474: Guards against stale updates — if the incoming `accountKey` doesn't match the current key, or `state.accountEnvironmentKey` doesn't match either, the state is returned unchanged. L1476–L1488: Calls `mergeAccountEnvironment` with `allowInitialFallback: false`, then converts the result to a patch via `toAccountEnvironmentPatch`. If the merge produces no change (`null`/falsy), state is returned unchanged.

  - **L1491–1493:** `setBrokerId` only sets `brokerId` if the user is NOT logged in (`state.isLoggedIn ? state : { brokerId: id }`). This prevents rebinding the broker on an already-authenticated session.

  - **L1495–1510:** `setBrokerConnection` updates `brokerId`, `brokerServerUrl`, and `brokerLogoUrl` only when logged out. L1502–L1503: Checks if the new broker is the "same broker" as the current one via `normalizeBrokerConnectionId` comparison. L1505–L1509: If the new server/logo URL is empty and it's the same broker, preserves the existing URL/logo; otherwise clears them. This avoids losing the server URL when only updating the broker ID.

  - **L1512–1513:** `setHasSetInitialSymbols` marks whether default watchlist symbols have been seeded, preventing duplicate seeding.

  - **L1515–1526:** `setChartColorScheme` handles two cases: if `scheme === 'custom'`, only sets `chartColorScheme` (preserving existing `chartColors`); otherwise, sets both `chartColorScheme` and rebuilds `chartColors` via `buildChartColorsForScheme`.

  - **L1528–1533:** `setChartColor` updates a single chart color property by `key` and forces `chartColorScheme` to `'custom'`, indicating the user has manually customized colors.

  - **L1535–1550:** `setChartDisplaySetting` updates a single boolean property inside `chartDisplay`. L1542–L1548: If the key is `'showTickVolumes'` or `'showRealVolumes'`, it synchronizes `chartViewportShowVolumePane` to `true` if either volume toggle is `true`, preventing the volume pane from being hidden when volume data is still being displayed.

  - **L1552–1553:** `setHasHydrated` updates the `hasHydrated` readiness flag, signaling that persisted state has been loaded.

  - **L1555–1567:** `updateAccountDetails` partially updates `accountDetails`. L1558: Returns current state unchanged if `accountDetails` is null/undefined. L1561–L1565: Spreads existing details, applies updates, but preserves existing `credentials` if `updates.credentials` is omitted (`updates.credentials ?? state.accountDetails.credentials`), preventing accidental credential loss during partial updates.

  - **L1569–1571:** The `persist` middleware configuration begins. `name: 'rtx5-user-preferences-v2'` is the AsyncStorage key for the persisted envelope.

  - **L1573–1574:** `version: PREFERENCES_STORAGE_VERSION` — the current schema version used by the migration system.

  - **L1576–1577:** `storage: userPreferencesStorage` — a custom storage adapter with auth redaction and post-frame write coalescing for performance optimization.

  - **L1579–1580:** `partialize: partializeUserPreferences` — strips action functions and runtime credentials before persisting, ensuring only serializable state is saved.

  - **L1582–1583:** `migrate` uses `normalizePersistedUserPreferencesState` to upgrade persisted state from older schema versions.

  - **L1585–1589:** `merge` also applies `normalizePersistedUserPreferencesState` to handle same-version malformed payloads. The spread pattern (`...currentState, ...normalized`) ensures the normalized persisted state takes precedence.

  - **L1591–1625:** `onRehydrateStorage` is a two-phase hydration lifecycle hook. L1593–L1595: Logs an error if rehydration failed. L1598–L1600: Applies the restored `themeMode` immediately via `setImmediateThemeMode` with `{ deferRetained: false }` to prevent theme flash. L1602–L1605: Sets `hasHydrated` to `true` immediately after core preferences load, allowing Quotes to paint without waiting for chart drawing JSON parsing. L1607–L1624: Captures the pre-read drawing map reference (`drawingsBeforeRead`) to preserve in-flight user edits during startup. Calls `readChartDrawingRecordsBySymbol()` asynchronously. On success, calls `completeChartDrawingHydration` with the pre-read reference and the disk-read records. On error, logs the error and still sets `hasHydrated` to `true` to avoid blocking the UI indefinitely.

  - **L1627–1628:** Closes the `persist` middleware options and the `persist()` wrapper function.

  - **L1630–1653:** A top-level subscription to `brokerApi` credential rotation events. L1632–L1634: Filters to only `credentials_updated` events. L1635–L1638: Captures the active broker session and returns early if no capture exists or no access token is present. L1639–L1646: Compares the captured credentials against the current store's credentials, checking `accessToken`, `refreshToken`, and `expiresAt` for mismatches. L1647–L1651: If any credential field differs, calls `updateTokens` to synchronize the store with the broker session, preventing stale tokens from persisting in the UI state.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is purely client-side state management. However, it references `brokerApi` events (`credentials_updated`) and `captureActiveBrokerSession()` which are likely connected to backend authentication endpoints elsewhere.

- **Strengths:**
  - **L1314–1321:** Extensive inline documentation explains the rationale behind trade volume normalization, preventing subtle bugs from double-normalization.
  - **L1387–L1389:** Conditional active-label update (only when the modified bucket matches the current chart symbol) avoids unnecessary re-renders.
  - **L1462–L1489:** Stale-guard pattern in `mergeAccountEnvironmentForAccount` prevents race conditions where an account environment update arrives after the user has switched accounts.
  - **L1492–L1493, L1498–L1499:** Consistent guard pattern (`state.isLoggedIn ? state : ...`) prevents broker rebind on active sessions.
  - **L1564:** The `updates.credentials ?? state.accountDetails.credentials` nullish coalescing pattern elegantly preserves credentials during partial updates.
  - **L1602–L1605:** Two-phase hydration (core prefs first, drawings async) prevents Android SQLite executor blocking during cold boot.
  - **L1607–L1619:** The `drawingsBeforeRead` pattern preserves in-flight user edits during startup, preventing data loss.
  - **L1630–1653:** The credential sync subscription ensures the store never operates with stale tokens after a rotation.

- **Issues, Bugs & Risks:**
  - **L1362:** `addChartDrawing` uses reference equality (`item !== drawing`) for filtering in `removeChartDrawing` (L1367). If `drawing` is an object, reference equality will fail for objects that are structurally equal but different references. This could lead to inability to remove drawings.
  - **L1367:** Same issue as above — `removeChartDrawing` filters by reference equality. If `drawing` objects are recreated (e.g., via JSON parse), the filter will not match.
  - **L1383, L1404:** `persistChartDrawingRecordsBySymbol` is called synchronously inside the `set` callback. If this function is expensive (AsyncStorage write), it could block the React thread. The comment at L1608 acknowledges this concern but the write path here is not deferred.
  - **L1464–L1466:** `buildAccountEnvironmentKey` is called on every invocation. If `state.accountDetails?.id` is undefined but `state.brokerId` exists, `currentAccountKey` becomes `''`, which could cause false-positive matches if `accountKey` is also empty.
  - **L1586–1589:** The `merge` function uses `normalizePersistedUserPreferencesState(persistedState)` without a `version` parameter. If this function expects a version argument for normalization, this could silently fail or produce incorrect normalization for edge cases.
  - **L1617–L1619:** `useUserPreferences.setState` is called inside an async `.then()` callback. If the store has been torn down (component unmounted), this could update stale state. However, since Zustand stores are module-level singletons, this is unlikely but worth noting.
  - **L1623:** On drawing restore error, `setHasHydrated(true)` is called, but the drawing state remains un-restored. There's no retry mechanism, meaning users could permanently lose their chart drawings if the initial read fails.

- **Recommended Changes & Improvements:**
  - **L1362/L1367:** Consider using a stable identifier (e.g., `drawing.id`) for equality checks instead of reference equality, consistent with `removeChartDrawingRecordForSymbol` (L1398) which already uses `drawing.id !== drawingId`.
  - **L1383/L1404:** Consider debouncing or batching `persistChartDrawingRecordsBySymbol` calls to avoid redundant AsyncStorage writes when multiple drawing changes occur in rapid succession.
  - **L1623:** Add a retry mechanism with exponential backoff for `readChartDrawingRecordsBySymbol()` failures, or at minimum expose the error state so the UI can prompt the user to retry.
  - **L1586–1589:** Pass the `version` parameter to `normalizePersistedUserPreferencesState` in the `merge` function for consistency with the `migrate` function (L1583), or document why it's intentionally omitted.
  - **L1630–1653:** Consider adding a guard against infinite update loops if `updateTokens` triggers a state change that re-triggers the subscription.


---
<!-- chunk:m07-c041 in=10210 out=8113 verified=true -->

## `src/state/userPreferences/types.ts` (Lines 1–476 of 476)

- **Purpose:** Defines the complete TypeScript type contracts for the persisted `useUserPreferences` Zustand store. This file acts as the single source of truth for all user-configurable preferences in the RTX5 mobile trading terminal, including quote view modes, chart visual settings (colors, display toggles, drawing persistence), trade/order configuration, account identity/environment classification, language, and biometric lock. It also declares all action signatures (setters, login/logout, chart manipulation, history filters) that the store implementation must provide.

- **Why We Use It:** This type contract is central to the entire app's personalization layer. Every consumer — the Quotes tab, Chart tab, Order Ticket, History/Trade summary drawers, Account badges, and Settings screens — reads from or writes to this interface. By centralizing the contract, it ensures: (1) a single hydration/persistence path via AsyncStorage, (2) type-safe action dispatching across all screens, (3) clean separation between domain types (`AccountEnvironment`, `ChartShowOnChartSettings`) and presentation-layer types, and (4) a stable interface for serializing/deserializing preferences to persistent storage.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–23:** File header comment block. Documents the file's role: defining TypeScript type contracts for the `useUserPreferences` Zustand store. Lists the key exported types (`QuoteViewMode`, `ThemeMode`, `ChartTradeVolumeDisplayMode`, `LanguageCode`, `ChartColorScheme`, `ChartVisualType`, `ChartColorsConfig`, `ChartDisplaySettings`, `UserPreferencesState`). Maps every field to its corresponding UI surface (Quotes layout, Chart rendering, One-Click trading, Trade/History drawers, Account badges, theme/language).

  - **L25–29:** Imports `ChartShowOnChartKey` and `ChartShowOnChartSettings` from `../../features/chart/chartShowOnChart`. These types govern the overlay toggle map (e.g., `openPositions`, `tpSlStopLimit`) shown as the "Show on chart" layer visibility system on the Chart tab.

  - **L31–35:** Imports `PersistedChartDrawing` and `PersistedChartDrawingsBySymbol` from `../../features/chart/drawingPersistence`. These types define user-drawn chart annotations (trendlines, fib levels, etc.) that are persisted per-symbol on disk.

  - **L37–41:** Imports `AccountEnvironment` and `AccountEnvironmentSource` from `../../domain/accountType`. These are canonical domain types for classifying accounts as `'demo'`, `'real'`, `'contest'`, or `'unknown'`, along with provenance tracking of how the classification was determined (e.g., `'backend-explicit'` vs `'backend-group'`).

  - **L43–44:** Defines `QuoteViewMode` as `'list' | 'table' | 'edit'`. Controls how the Quotes tab renders the watchlist: card-based list, compact table grid, or reorder/delete editing mode.

  - **L46–47:** Defines `ThemeMode` as `'light' | 'dark'`. Controls the global color palette for the entire application.

  - **L49–50:** Defines `ChartTradeVolumeDisplayMode` as `'lots' | 'margin'`. Controls whether the One-Click trading bar volume stepper shows lot size or estimated margin.

  - **L52–68:** Defines `LanguageCode` as a union of 15 two-letter ISO language codes (`en`, `es`, `pt`, `fr`, `de`, `it`, `ru`, `tr`, `ar`, `hi`, `bn`, `zh`, `ja`, `ko`, `id`). Each has an inline comment naming the language. This supports the i18n system for all screens.

  - **L70–71:** Defines `ChartColorScheme` as `'green_on_black' | 'black_on_white' | 'yellow_on_black' | 'custom'`. Represents chart color presets, with `'custom'` for individually edited colors.

  - **L73–75:** Defines `ChartVisualType` as `'candles' | 'bars' | 'line' | 'area' | 'hollow' | 'renko'`. Enumerates all supported chart rendering styles.

  - **L77–114:** Defines `ChartColorsConfig` as a type with 11 string fields for chart canvas color tokens: `background`, `foreground`, `grid`, `candlesUptrend`, `candlesDowntrend`, `hollowBody`, `barsUptrend`, `barsDowntrend`, `lineBody` (all required), plus optional `tradeOpen`, `tradeTpSl`, `tradeStopOut`. Each field has an inline comment describing the exact chart UI element it colors. The optional trade-level fields (`tradeOpen?`, `tradeTpSl?`, `tradeStopOut?`) allow the chart to gracefully handle missing trade-level color configurations.

  - **L116–166:** Defines `ChartDisplaySettings` as a type with 14 boolean fields controlling chart overlay visibility toggled from the 3-dot "Chart settings" sheet. Fields include: `showTicker` (symbol badge), `showOHLC` (OHLC values), `showQuickTradingButtons` (One-Click bar), `showLivePriceLine` (bid line), `showBidPriceLine` (deprecated, L130–131), `showAskPriceLine` (ask guide, L133–134), `showLastPriceLine` (close badge), `showGrid` (grid lines), `periodSeparators` (session separators), `showTickVolumes`, `showRealVolumes` (volume histogram bars), `showObjectDescriptions` (drawing labels), `showTradeLevels` (entry/SL/TP lines), `showTradeHistory` (historical deal arrows), `movableSymbolHeader` (L160–165, repositionable header overlay).

  - **L168–169:** Starts the `UserPreferencesState` type definition. Comment marks it as the "Complete state and action interface."

  - **L170–171:** `hasHydrated: boolean` — indicates whether AsyncStorage preferences and chart drawings have finished hydrating on app launch. This is a critical gate flag that prevents rendering before persisted state is available.

  - **L173–174:** `themeMode: ThemeMode` — active global theme mode (`'light'` or `'dark'`).

  - **L176–177:** `quoteSymbols: string[]` — ordered list of pinned watchlist symbol names.

  - **L179–180:** `quoteViewMode: QuoteViewMode` — active Quotes tab presentation mode.

  - **L182–183:** `chartSymbol: string` — currently selected trading symbol on the Chart tab (e.g., `'GBPUSD'`).

  - **L185–186:** `chartTimeframe: string` — selected candle timeframe (e.g., `'M1'`, `'M5'`, `'H1'`, `'D1'`).

  - **L188–189:** `tradeVolume: number` — last-used order volume in lots, pre-filled in Chart One-Click bar and Order Ticket.

  - **L191–192:** `chartTradeVolumeDisplayMode: ChartTradeVolumeDisplayMode` — volume control display mode (`'lots'` vs `'margin'`).

  - **L194–195:** `chartVisualType: ChartVisualType` — active chart series visualization type.

  - **L197–198:** `chartViewportShowVolumePane: boolean` — visibility of the lower Volume histogram sub-pane.

  - **L200–201:** `chartViewportShowDrawingToolbar: boolean` — visibility of the floating Drawing Toolbar.

  - **L203–204:** `chartOneClickPanelAtBottom: boolean` — whether the One-Click panel is docked bottom (`true`) or top (`false`).

  - **L206–207:** `chartVerticalScrollingLocked: boolean` — locks vertical pan/scroll on the chart canvas.

  - **L209–210:** `chartAutoScaleEnabled: boolean` — auto-fit price axis to visible candles.

  - **L212–213:** `chartDrawings: string[]` — human-readable drawing labels for the selected symbol.

  - **L215–216:** `chartDrawingRecordsBySymbol: PersistedChartDrawingsBySymbol` — full map of symbol keys to their persisted drawing geometry records.

  - **L218–219:** `chartLockAll: boolean` — locks all drawings against tap-drag movement.

  - **L221–222:** `chartHideAll: boolean` — temporarily hides all drawings without deleting them.

  - **L224–225:** `chartShowOnChart: ChartShowOnChartSettings` — per-layer visibility toggles for chart overlays.

  - **L227–228:** `historySummaryDetailsVisible: boolean` — collapsible account summary rows on the History tab.

  - **L230–231:** `tradeSummaryDetailsVisible: boolean` — collapsible metric rows on the Trade tab.

  - **L233–234:** `oneClickAccepted: boolean` — whether One-Click immediate execution is enabled.

  - **L236–237:** `oneClickDisclaimerAccepted: boolean` — whether the legal disclaimer modal has been accepted.

  - **L239–240:** `historyRange: string` — active History filter preset label (e.g., `'All time'`, `'Today'`).

  - **L242–248:** `historyFromMs: number | null` — Unix millisecond lower bound for custom history date filter. JSDoc explains preset bounds are computed from `historyRange`; `'All time'` uses no bounds.

  - **L249–250:** `historyToMs: number | null` — upper timestamp bound for custom History date range.

  - **L252–253:** `priceSource: 'bid' | 'ask'` — price feed side used by chart price-source settings.

  - **L255–256:** `openOrderMode: 'Regular' | 'Risk calculator' | 'One-click'` — order ticket entry mode.

  - **L258–259:** `accountType: AccountEnvironment` — canonical environment classification of the active account.

  - **L261–262:** `accountEnvironmentSource: AccountEnvironmentSource` — provenance source explaining how `accountType` was determined.

  - **L264–265:** `accountEnvironmentKey: string` — scoped `brokerId:accountLogin` key preventing cross-account badge bleed.

  - **L267–268:** `isDemoAccount: boolean` — derived boolean driving the green "DEMO" ribbon/badge.

  - **L270–271:** `isLoggedIn: boolean` — whether an authenticated session is active.

  - **L273–274:** `hasSetInitialSymbols: boolean` — tracks whether default watchlist symbols have been seeded.

  - **L276–277:** `brokerId: string` — broker ID for `GET /broker/config` broker-specific settings.

  - **L279–280:** `brokerServerUrl: string` — broker-specific REST/WS origin from `GET /api/v1/broker/servers`.

  - **L282–283:** `brokerLogoUrl: string` — broker logo URL from the public broker directory.

  - **L285–302:** `accountDetails` — nested object or `null` containing `id` (account login), `name` (holder display name), `server` (broker server name), and optional `credentials` (runtime-only JWT `accessToken`, `refreshToken`, `expiresAt`; injected in memory from SecureStore, stripped before AsyncStorage writes).

  - **L304–305:** `chartColorScheme: ChartColorScheme` — active chart color preset key.

  - **L307–308:** `chartColors: ChartColorsConfig` — saved chart color configuration.

  - **L310–311:** `chartDisplay: ChartDisplaySettings` — saved chart overlay visibility toggles.

  - **L313–314:** `language: LanguageCode` — active interface translation language.

  - **L316–317:** `biometricLockEnabled: boolean` — biometric app lock preference.

  - **L319–320:** `enableNews: boolean` — Market News feed toggle (default true).

  - **L322–323:** `setBiometricLockEnabled` — action setter for biometric lock.

  - **L325–326:** `setEnableNews` — action setter for Market News toggle.

  - **L328–329:** `setLanguage` — action setter for language.

  - **L331–344:** `login` — complex action with 6 parameters: `id`, `name`, `server`, `tokens` (snake_case JWT payload matching backend REST response), optional `brokerId`, optional `brokerConnection` (with `serverUrl`, `logoUrl`, `accountType`, `accountEnvironmentSource`). This is the most complex action signature in the type.

  - **L346–347:** `logout` — clears account identity, environment badges, and resets watchlist.

  - **L349–350:** `updateTokens` — updates in-memory JWT tokens after refresh.

  - **L352–353:** `setQuoteViewMode` — switches between `'list'`, `'table'`, `'edit'` modes.

  - **L355–356:** `setThemeMode` — switches `'light'`/`'dark'` mode.

  - **L358–359:** `addQuoteSymbol` — appends symbol to watchlist if not present.

  - **L361–362:** `removeQuoteSymbol` — removes symbol from watchlist.

  - **L364–365:** `setQuoteSymbols` — replaces entire watchlist array.

  - **L367–368:** `setChartSymbol` — switches active chart symbol and synchronizes drawing labels.

  - **L370–371:** `setChartTimeframe` — switches candle timeframe.

  - **L373–374:** `setTradeVolume` — updates default trade volume in lots.

  - **L376–377:** `setChartTradeVolumeDisplayMode` — toggles `'lots'`/`'margin'` display.

  - **L379–380:** `setChartVisualType` — switches chart rendering style.

  - **L382–383:** `setChartViewportShowVolumePane` — toggles volume histogram pane.

  - **L385–386:** `setChartViewportShowDrawingToolbar` — toggles drawing toolbar visibility.

  - **L388–389:** `setChartOneClickPanelAtBottom` — docks One-Click panel.

  - **L391–392:** `setChartVerticalScrollingLocked` — locks/unlocks vertical scrolling.

  - **L394–395:** `setChartAutoScaleEnabled` — enables/disables auto price-axis scaling.

  - **L397–398:** `addChartDrawing` — appends drawing label to active chart.

  - **L400–401:** `removeChartDrawing` — removes drawing label from active chart.

  - **L403–404:** `setChartDrawings` — replaces drawing label list.

  - **L406–407:** `setChartDrawingRecordsForSymbol` — sanitizes, stores, and persists full drawing array for a symbol. Uses `PersistedChartDrawing[]` type.

  - **L409–410:** `removeChartDrawingRecordForSymbol` — deletes a single drawing by ID from a symbol's bucket.

  - **L412–413:** `setChartLockAll` — locks/unlocks all chart drawings.

  - **L415–416:** `setChartHideAll` — hides/reveals all chart drawings.

  - **L418–419:** `setChartShowOnChartItem` — generic action toggling individual overlay layers. Uses generic `<K extends ChartShowOnChartKey>` for type safety.

  - **L421–422:** `setHistorySummaryDetailsVisible` — toggles History summary drawer.

  - **L424–425:** `setTradeSummaryDetailsVisible` — toggles Trade metrics drawer.

  - **L427–428:** `setPriceSource` — sets bid/ask price source.

  - **L430–431:** `setOpenOrderMode` — sets order ticket mode.

  - **L433–434:** `setOneClickAccepted` — enables/disables One-Click execution.

  - **L436–437:** `setOneClickDisclaimerAccepted` — records disclaimer acceptance.

  - **L439–440:** `setHistoryRange` — selects preset date range, clears custom bounds.

  - **L442–443:** `setHistoryDateRange` — persists custom Unix-ms bounds and label in one update.

  - **L445–450:** `mergeAccountEnvironmentForAccount` — reconciles resolved account environment for a given `accountKey`. Takes `AccountEnvironment` and `AccountEnvironmentSource` parameters.

  - **L452–453:** `setBrokerId` — persists broker_id from login screen.

  - **L455–456:** `setBrokerConnection` — persists broker REST/WS origin and logo metadata.

  - **L458–459:** `setHasSetInitialSymbols` — marks initial watchlist population status.

  - **L461–462:** `setChartColorScheme` — applies chart color preset or switches to `'custom'`.

  - **L464–465:** `setChartColor` — updates single chart color key, auto-marks scheme as `'custom'`.

  - **L467–468:** `setChartDisplaySetting` — generic setter for any boolean in `ChartDisplaySettings`. Uses generic `<K extends keyof ChartDisplaySettings>` for full type safety.

  - **L470–471:** `setHasHydrated` — sets `hasHydrated` flag after AsyncStorage hydration.

  - **L473–474:** `updateAccountDetails` — partial update of `accountDetails` using `Partial<NonNullable<...>>` to allow updating individual fields while preserving credentials.

  - **L475–476:** Closing brace and newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **L276–277:** `GET /broker/config` — broker-specific settings endpoint, requires `brokerId`.
  - **L279–280:** `GET /api/v1/broker/servers` — broker server directory endpoint.
  - **L331–344:** `login` action signature uses snake_case token fields (`access_token`, `refresh_token`, `expires_at`) matching the backend JWT response payload format.
  - No WebSocket events, Binary TCP opcodes, timeouts, or retries are defined in this type-only file.

- **Strengths:**
  - **L25–41:** Clean separation of concerns: domain types (`AccountEnvironment`, `ChartShowOnChartSettings`) are imported from their canonical locations rather than duplicated here, preventing type drift.
  - **L44–75:** Exhaustive union types with inline comments for every member, making the contract self-documenting and maintainable.
  - **L78–114:** `ChartColorsConfig` uses optional fields (`tradeOpen?`, `tradeTpSl?`, `tradeStopOut?`) appropriately for trade-level colors that may not always be configured.
  - **L116–166:** `ChartDisplaySettings` is comprehensive with 14 boolean toggles, and includes a `@deprecated` annotation on `showBidPriceLine` (L130) for migration tracking.
  - **L418–419, L467–468:** Generic type parameters (`<K extends ...>`) on `setChartShowOnChartItem` and `setChartDisplaySetting` enforce compile-time safety when setting individual keys.
  - **L285–302:** `accountDetails` is typed as nullable (`| null`) with a well-structured nested object, and credentials are explicitly documented as "runtime-only" and "stripped before AsyncStorage writes" — a critical security boundary.
  - **L473–474:** `updateAccountDetails` uses `Partial<NonNullable<...>>` to allow partial updates while preserving existing data — a sound design pattern.

- **Issues, Bugs & Risks:**
  - **L130–131:** The deprecated `showBidPriceLine` field is still present in `ChartDisplaySettings`. While annotated with `@deprecated`, there is no migration logic visible in this type file to guarantee old persisted values are correctly mapped to `showLivePriceLine` on hydration. If the migration is only in the store implementation, a stale persisted payload could cause confusion.
  - **L188–189:** `tradeVolume` is typed as `number` with no constraints. There is no validation type (e.g., branded type or minimum/maximum range) to prevent invalid volumes (negative, zero, or exceeding broker limits) from being set.
  - **L213:** `chartDrawings: string[]` is a flat string array for drawing labels. Meanwhile L216 has `chartDrawingRecordsBySymbol: PersistedChartDrawingsBySymbol` for full geometry. The relationship between these two fields is unclear — if `chartDrawings` is derived from `chartDrawingRecordsBySymbol`, having both could lead to synchronization bugs.
  - **L240:** `historyRange: string` is untyped beyond `string`. Using a union type or branded string type (e.g., `'All time' | 'Today' | 'Last week' | 'Custom'`) would prevent invalid preset values.
  - **L256:** `openOrderMode: 'Regular' | 'Risk calculator' | 'One-click'` uses mixed casing (PascalCase + kebab-case). While functional, this inconsistency (`'Regular'` vs `'One-click'`) could cause comparison bugs.
  - **L296–301:** Credentials (`accessToken`, `refreshToken`, `expiresAt`) are stored in the same state object as non-sensitive preferences. The comment says "stripped before AsyncStorage writes" but the type itself doesn't enforce this — a runtime bug in the persistence middleware could accidentally serialize credentials to AsyncStorage.
  - **L331–344:** The `login` action signature is complex with 6 parameters, including optional nested objects. This is error-prone; a single parameter object would be more maintainable and less susceptible to argument ordering mistakes.
  - **L273–274:** `hasSetInitialSymbols: boolean` is persisted, which means on app restart after the first launch, the initial symbols will never be re-seeded. If a user intentionally clears their watchlist, the app won't re-seed defaults on next launch — this may or may not be intentional behavior.

- **Recommended Changes & Improvements:**
  - **L240:** Replace `historyRange: string` with a discriminated union type: `type HistoryRange = 'All time' | 'Today' | 'Yesterday' | 'Last week' | 'Last month' | 'Custom' | ...` to prevent typos and enable exhaustive switch coverage.
  - **L188–189:** Add a minimum bound or branded type for `tradeVolume` to prevent invalid values at the type level.
  - **L296–301:** Consider moving credentials to a separate, non-persisted Zustand store (e.g., `useAuthStore`) to enforce the "stripped before AsyncStorage writes" invariant at the type/store boundary rather than relying on runtime middleware.
  - **L331–344:** Refactor `login` to accept a single parameter object (e.g., `login(params: LoginParams): void`) to reduce argument ordering errors and improve testability.
  - **L213 vs L216:** Clarify the relationship between `chartDrawings` and `chartDrawingRecordsBySymbol` — consider making `chartDrawings` a derived selector rather than a separate persisted field to eliminate synchronization risk.
  - **L130–131:** Ensure the store implementation includes a hydration migration step that maps `showBidPriceLine` → `showLivePriceLine` and removes the deprecated field from persisted storage.

---

## `src/store/useSystemJournalStore.ts` (Lines 1–150 of 150)

- **Purpose:** Defines an in-memory Zustand store (`useSystemJournalStore`) that maintains a bounded, newest-first list of client-side system journal entries (`SystemJournalEntry`). Each entry has an `id`, `time`, `type` (severity), `message`, and optional `details`. The store provides `addEntry` (with deduplication) and `clearEntries` actions. This store is used by the system diagnostics/debug panel to show connection status, error logs, and system events.

- **Why We Use It:** This store provides a centralized, observable log of client-side system events that users and developers can inspect. It serves as the data source for a system journal/diagnostics UI panel. The bounded list (200 entries max) prevents unbounded memory growth during long sessions. The deduplication mechanism prevents log spam from rapidly repeating events (e.g., repeated connection retry attempts). It's an in-memory-only store (not persisted) since journal entries are transient session diagnostics, not user preferences.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–20:** File header comment block. Documents the three key behaviors: (1) initial state seeds with a single `'init-1'` info record, (2) `addEntry` has a deduplication gate (1-second window, exact message match) and bounded prepend (max 200 entries), (3) `clearEntries` resets to empty array.

  - **L22–23:** Imports `create` from `zustand`. This is the standard Zustand factory for creating a reactive store.

  - **L25–26:** Exports `SystemJournalEntryType` as a union type: `'info' | 'success' | 'warning' | 'error'`. Defines the four severity levels for journal entries.

  - **L28–44:** Exports `SystemJournalEntry` interface with five fields: `id: string` (unique identifier, L30–31), `time: number` (Unix epoch ms, L33–34), `type: SystemJournalEntryType` (severity, L36–37), `message: string` (primary log message, also the dedup key, L39–40), `details?: string` (optional diagnostic text, L42–43). Each field has an inline comment explaining its purpose.

  - **L46–68:** Defines `SystemJournalState` interface. `entries: SystemJournalEntry[]` (L48–49) is the newest-first bounded array. `addEntry` (L51–64) accepts `type`, `message`, `details?`, and `playAlert?` parameters. `clearEntries` (L66–67) resets to `[]`. The `playAlert` parameter (L62–63) is noted as kept "for web-terminal store API compatibility" — this is a vestigial parameter from a web terminal version.

  - **L70–71:** Defines `MAX_SYSTEM_JOURNAL_ENTRIES = 200`. This is the hard cap on in-memory entries to prevent unbounded memory consumption.

  - **L73–74:** Defines `DEDUPLICATION_WINDOW_MS = 1_000`. This 1-second coalescing window suppresses consecutive identical messages using the numeric separator syntax (`1_000`) for readability.

  - **L76–77:** Creates and exports `useSystemJournalStore` using `create<SystemJournalState>((set) => ({...}))`. The generic type parameter explicitly types the store state.

  - **L78–96:** Initializes `entries` with a single bootstrap record: `id: 'init-1'`, `time: Date.now()`, `type: 'info'`, `message: 'Welcome to the terminal'`, `details: 'System initialized and ready for connection.'`. This provides a baseline entry so the journal is never empty on first render.

  - **L98–144:** Defines `addEntry` action. L99–101: Captures `now = Date.now()` before entering the Zustand updater. L103–104: Uses `set((state) => {...})` for atomic state updates. L105–106: Reads `latest = state.entries[0]` (the newest entry). L108–119: **Deduplication gate** — checks three conditions: `latest` exists (non-empty store), `latest.message === message` (exact string match), and `now - latest.time < DEDUPLICATION_WINDOW_MS` (within 1-second window). If all true, returns `state` unchanged (L118) — this is the Zustand "return same reference" pattern that skips subscriber notifications. L121–137: Constructs `nextEntry` with a unique ID (`sys-${now}-${Math.random().toString(36).slice(2, 8)}` — 6-character base-36 random suffix), timestamp, type, message, and conditionally spreads `details` only when defined (L136) to avoid storing `details: undefined` as an own property. L139–143: Returns updated state with `nextEntry` prepended at index 0 and array sliced to `MAX_SYSTEM_JOURNAL_ENTRIES` (200) — this is an O(n) operation on every add.

  - **L147–148:** Defines `clearEntries` action. Resets `entries` to `[]` using `set({ entries: [] })`.

  - **L149–150:** Closing of the `create()` call and file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side in-memory store with no network interaction.

- **Strengths:**
  - **L70–74:** Constants (`MAX_SYSTEM_JOURNAL_ENTRIES = 200`, `DEDUPLICATION_WINDOW_MS = 1_000`) are clearly named and documented, making the behavior easy to tune.
  - **L108–119:** The deduplication gate is well-implemented with three guard conditions checked in order (null check → message equality → time window), preventing log spam effectively.
  - **L118:** Returning the same `state` reference for duplicates is the correct Zustand optimization — it prevents unnecessary React re-renders from duplicate suppression.
  - **L136:** Conditional spread of `details` (`...(details !== undefined ? { details } : {})`) avoids storing `details: undefined` as an own property, which is important for serialization consistency and `Object.keys()` correctness.
  - **L124:** The ID generation scheme (`sys-${now}-${Math.random().toString(36).slice(2, 8)}`) provides reasonable uniqueness for an in-memory journal, though it's not cryptographically unique.
  - **L78–96:** The bootstrap entry ensures the journal is never empty, providing immediate visual feedback in the diagnostics UI.
  - **L77:** Explicit generic type parameter `<SystemJournalState>` on `create()` ensures type safety for all state access.

- **Issues, Bugs & Risks:**
  - **L85:** `Date.now()` is called at module load time for the initial entry's `time` field. In React Native with hot reloading or module caching, this value will be stale relative to the actual app start time. This is a minor issue since the entry is informational, but it could confuse users debugging timing-sensitive issues.
  - **L99:** The `playAlert` parameter is declared in the `SystemJournalState` interface (L62–63) but is **not used** in the `addEntry` implementation (L99: `addEntry: (type, message, details) => {` — only 3 parameters destructured, `playAlert` is silently ignored). This is documented as a compatibility vestige but represents dead code.
  - **L124:** `Math.random()` is not cryptographically secure and can theoretically produce duplicate IDs under high-frequency entry generation (within the same millisecond). However, for a diagnostic journal with a 200-entry cap, the practical collision risk is negligible.
  - **L142:** `[nextEntry, ...state.entries].slice(0, MAX_SYSTEM_JOURNAL_ENTRIES)` creates a new array on every `addEntry` call. For 200 entries, this spreads and slices 201 elements each time. While acceptable for a bounded 200-element array, this could be optimized with a deque data structure if the cap were increased.
  - **L108–119:** The deduplication only checks the **newest** entry (`state.entries[0]`). If entries are interleaved (A, B, A within 1 second), the second A is not deduplicated because B is at index 0. This is by design for the "consecutive identical messages" use case but could lead to unexpected behavior if callers expect global deduplication.
  - **L78–96:** The initial entry uses a static `id: 'init-1'`. If `clearEntries()` is called followed by re-adding entries, the store won't have the bootstrap entry anymore — subsequent `entries[0]` will be the first user-added entry. This is likely intentional but should be documented.
  - **No persistence:** The store is purely in-memory. If the app crashes or is backgrounded and killed, all journal entries are lost. This may be intentional for a diagnostic tool but could hinder post-mortem debugging of crashes.

- **Recommended Changes & Improvements:**
  - **L99:** Either remove the unused `playAlert` parameter from the interface (L62–63) entirely, or implement a minimal no-op handler with a comment explaining why it's retained, to avoid confusion for future developers.
  - **L142:** Consider using a more efficient data structure (e.g., a fixed-size ring buffer or a reverse-indexed array with a write pointer) if the journal is expected to receive high-frequency updates, to avoid the O(n) spread+slice on every add.
  - **General:** Consider adding an optional `source: string` field to `SystemJournalEntry` to track which subsystem (e.g., `'tcp-bridge'`, `'auth'`, `'chart'`) generated each entry. This would improve debuggability in a complex multi-module system.
  - **General:** Consider adding a `getEntriesByType(type: SystemJournalEntryType): SystemJournalEntry[]` selector or derived state to the store, enabling efficient filtering without requiring consumers to iterate the full array.
  - **L124:** Consider using a monotonically increasing counter instead of `Math.random()` for the ID suffix to guarantee uniqueness: `let counter = 0; ... id: \`sys-${now}-${++counter}\`` — this is simpler, faster, and collision-free.
