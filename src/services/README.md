# `src/services` — Architecture & Developer Guide

This folder contains the application's **session orchestration, startup hydration, and pre-trade safety gates**:
logging in and out, restoring persisted sessions on launch, hydrating initial account/market snapshots into state and UI caches, recovering sessions when the app returns to the foreground, and verifying trading permissions and symbol/volume policy before any order is transmitted.

None of the modules in `src/services` render React components directly; UI screens and root layouts call into these services, which in turn update the Zustand stores and TanStack Query caches that drive the UI.

---

## End-to-End Lifecycle: App Launch -> Login -> Hydration -> Order Execution

```text
App Launch
  │
  ├─ startupWarmup.ts .................. Pre-fetches the broker directory and loads icon fonts before route evaluation
  │
  ├─ brokerSessionCoordinator.ts ....... RESTORE: Reads & validates persisted manifest + credentials against the directory
  │     ├─ brokerSessionRestorePlan.ts ...... Checks whether stored records need a canonical migration write
  │     └─ persistBrokerSessionAuthority.ts . Writes credentials + manifest in parallel and waits for both to settle
  │
User Signs In (or Switches Saved Account)
  │
  ├─ brokerSessionCommitAuthorization.ts .... Issues a one-shot ticket so only the newest login attempt can commit
  ├─ validatedLoginBrokerContext.ts ......... Verifies the selected public broker context is still current and matches all URLs
  ├─ brokerSessionCoordinator.ts ............ COMMIT: Tears down prior session, persists authority, activates session, updates UI prefs
  │
Initial Data Hydration (Bootstrap)
  │
  ├─ bootstrapApp.ts ........................ Fires 6 session-scoped snapshot requests in parallel & connects live sockets
  │     ├─ bootstrapRequestCoordinator.ts ... Deduplicates concurrent bootstrap calls for the same session/credential generation
  │     ├─ bootstrapSnapshotRetry.ts ........ Gives core startup endpoints 1 bounded retry on transient network/5xx errors
  │     ├─ accountEnvironmentSession.ts ..... Resolves & commits Demo vs Real classification for UI badges and saved accounts
  │     ├─ tradeHistoryPrewarm.ts ........... Hydrates cached trade history for instant UI paint, then prewarms fresh history in idle time
  │     └─ tradingAccess.ts ................. Unlocks trading once `/auth/me`, `/account/{login}`, and `/instruments` validate
  │
User Submits an Order
  │
  ├─ tradingAccess.ts ....................... Verifies active session, non-investor status, non-expired token, fresh live WS quote
  └─ tradingPolicy.ts ....................... Enforces symbol availability, trade mode/side restrictions, volume limits/step, account status
```

---

## Files by Responsibility

### 1. Broker Session Lifecycle (Login, Restore, Logout, Recovery)

| File | Responsibility | UI Impact |
|---|---|---|
| `brokerSessionCoordinator.ts` | Serialized control center for login/switch (`commitBrokerSession`), startup restore (`restoreBrokerSession`), user logout (`logoutBrokerSession`), and forced invalidation (`invalidateBrokerSession`). | Flips `useUserPreferences` between signed-in and logged-out UI states, populates account name/server/logo/Demo-Real badge, binds `feedHealthRuntime`, and yields to the first visual frame on logout/restore. |
| `brokerSessionCommitAuthorization.ts` | One-shot permission tickets (`issueBrokerSessionCommitAuthorization`, `consumeBrokerSessionCommitAuthorization`) ensuring only the newest login attempt can commit. | Pure logical concurrency guard (no direct UI work). |
| `persistBrokerSessionAuthority.ts` | Runs `writeCredentials` and `writeManifest` in parallel via `Promise.allSettled` and waits for both before resolving or rolling back. | Pure secure-storage coordination (no direct UI work). |
| `brokerSessionRestorePlan.ts` | Determines whether restored credentials or manifest require a canonical migration write to SecureStore. | Avoids redundant SecureStore writes during startup so the initial screen reveals faster. |
| `validatedLoginBrokerContext.ts` | Verifies object identity, `brokerId`, `configVersion`, and all endpoint URLs against the live `PublicBrokerContext`. | Pure validation guard (throws user-visible error message if broker selection changed mid-login). |
| `guestSessionReadiness.ts` | Tracks whether SecureStore is proven empty and zero session mutations are pending so guest broker switches can take the fast path. | Pure state-machine guard (no direct UI work). |
| `selectGuestBroker.ts` | Validates and activates a selected broker in `PublicBrokerContext` and switches the binary TCP target without logging out an active session. | Updates guest broker connection and resets guest quote symbols in `useUserPreferences` when logged out. |
| `foregroundSessionRecovery.ts` | Validates the token, resumes WebSockets, and refreshes bootstrap data when the app returns to the foreground or reconnects, with exponential backoff up to 30 s. | Triggers socket resumption and data refresh that keep foreground screens up to date. |

### 2. Startup Warmup & Post-Login Data Hydration

| File | Responsibility | UI Impact |
|---|---|---|
| `bootstrapApp.ts` | Requests `/auth/me`, `/account/{login}`, `/positions/{login}`, `/orders/{login}`, `/instruments`, and `/market/status` concurrently and commits each response as it arrives. | Connects realtime/quote sockets and populates `appQueryClient`, `useLiveAccountState`, `useTradingState`, `usePositionsState`, and `useUserPreferences` for all main tabs. |
| `bootstrapRequestCoordinator.ts` | Shares an in-flight bootstrap run across callers awaiting `'trading'` (`ready`) or `'complete'` (`complete`). | Pure promise deduplication helper (no direct UI work). |
| `bootstrapSnapshotRetry.ts` | Retries `/auth/me`, `/instruments`, `/account/{login}`, and `/positions/{login}` at most once on transient 408/5xx/429/timeout/network errors. | Pure retry helper (no direct UI work). |
| `accountEnvironmentSession.ts` | Resolves `'demo'` or `'real'` from `/account/{login}` with provenance and ordering guards. | Updates `useUserPreferences` and `useSavedAccounts` so Demo/Real badges and ribbons update in the UI. |
| `accountEnvironmentRefreshCore.ts` | Pure last-started-wins token tracker (`createAccountEnvironmentRefreshOrder`) and exact login string reader (`readRawAccountLogin`). | Pure logical utility (no direct UI work). |
| `tradeHistoryPrewarm.ts` | Hydrates persisted closed positions, deals, and orders from `AsyncStorage`, then fetches fresh history in idle time after bootstrap. | Gives the History tab and Chart deal markers instant cached data on first open, followed by silent background updates. |
| `startupWarmup.ts` | Starts `prefetchBrokerServers()` and `loadAsync(STARTUP_ICON_FONTS)` before the route tree evaluates. | Eliminates icon-font pop-in and broker-list network wait on the initial startup screen. |

### 3. Pre-Trade Safety Gates & Policy

| File | Responsibility | UI Impact |
|---|---|---|
| `tradingAccess.ts` | Unlocks trading after valid core hydration (`acceptTradingHydration`) and guards every order request (`assertTradingSession`, `assertOrderReadiness`). | Throws clear, user-facing error messages displayed by Order Ticket / Quick Trade UI when trading is locked, read-only, expired, or lacking a fresh live quote. |
| `tradingPolicy.ts` | Validates instrument visibility/enabled flags, trade mode & side compatibility, volume min/max/step limits, and account status (`checkOrderPolicy`). | Returns user-facing validation error strings when an order violates symbol or account rules. |

### 4. Telemetry & Crash Reporting

| File | Responsibility | UI Impact |
|---|---|---|
| `orderLatencyTelemetry.ts` | Re-exports order latency buffer/Journal helpers and computes session-scoped latency keys (`getOrderLatencySessionScope`). | Supplies formatted millisecond strings and session-isolated rows to the Settings -> Journal screen. |
| `sentry.ts` | Sentry crash reporting wrapper (`isSentryEnabled`, `wrapWithSentry`, `captureErrorBoundaryException`, `captureSentryException`) wired to `yoforex` / `rtx5-mobile` with secret redaction and Expo Go / OTA fallback. | Wraps the root component (`wrapWithSentry`) and reports ErrorBoundary crashes without exposing credentials. |

---

## Running Tests

Files ending in `.test.ts` are unit tests, while files ending in `Source.test.ts` are **source-contract tests** that inspect source files as UTF-8 text to verify security invariants, endpoint contracts, and execution order.

Run a single test file:

```bash
node ./scripts/run-tsx-cli.js --test src/services/tradingPolicy.test.ts
```

Run all tests in `src/services`:

```bash
node ./scripts/run-tsx-cli.js --test --test-force-exit src/services/*.test.ts
```
