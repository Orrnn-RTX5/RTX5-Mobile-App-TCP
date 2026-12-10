# Feature: Auth, Guest, Demo & Broker Onboarding (src/features/auth/)

- **Module ID:** `m11` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `23` files · `5,911` lines · `255.2 KB` · `13` chunks
- **Qwen 4 Tokens Used:** `171,447` (Input: `101,244`, Output: `70,203`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m11-c001 in=7001 out=8399 verified=true -->

## `src/features/auth/AccountPageGate.tsx` (Lines 1–39 of 39)

- **Purpose:** This component acts as a key-based remount gate for account-dependent tab screens (`Trade` and `History`). It monitors both user preferences and the active broker session via external stores, and when authentication state transitions between "signed in" and "guest," it changes the React `key` prop on a `Fragment` wrapper — forcing React to unmount and rebuild the entire child tree rather than carrying stale session state across transitions. This eliminates the need to navigate the user to a separate Login screen after logout; instead, the page simply re-mounts fresh.

- **Why We Use It:** Retained tab screens in React Navigation keep their state in memory across tab switches. Without this gate, logging out while on the Trade or History tab would leave stale authenticated UI (orders, balances, etc.) visible until the user manually navigates away and back. By swapping a `key`, the pattern is idiomatic React: React's reconciler treats a key change as an identity change, destroying the old subtree and mounting a fresh one. Consumers are tab screens that need to react to auth state without imperative navigation redirects.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** Block comment header explaining the file's purpose in plain language — it wraps account-dependent tabs and uses `key` swapping to reset state. Also documents the `useSyncExternalStore` hook and the concept of "retained screen tree."
  - **L19:** Imports `React`, `useSyncExternalStore`, and `PropsWithChildren` type. `useSyncExternalStore` is the React 18 hook for subscribing to external (non-React) state stores; `PropsWithChildren` allows TypeScript to infer the `children` prop type from the generic.
  - **L20:** Imports `subscribeActiveBrokerSession` — a function that subscribes a listener to the active broker session store. This is one of two external stores the component monitors.
  - **L21:** Imports `useUserPreferences` — the user preferences store, providing a `.subscribe()` method for subscribing to preference changes (e.g., guest mode toggles).
  - **L22:** Imports `hasTradingSession` from `../trade/tradeAuthPrompt` — this function acts as the `getSnapshot()` callback for `useSyncExternalStore`. It returns a boolean indicating whether a valid trading session exists (i.e., the user is signed into a broker).
  - **L24–25:** Comment explaining that `subscribeAccountSession` subscribes to BOTH user preferences AND broker session state, so login/logout transitions always trigger immediate re-evaluation.
  - **L26–30:** The `subscribeAccountSession` function subscribes the given `listener` to two external stores (`useUserPreferences.subscribe` and `subscribeActiveBrokerSession`). It returns a composite unsubscribe function that tears down both subscriptions. This ensures React only needs one subscription teardown to fully detach.
  - **L32:** JSDoc comment: "Reset retained account screen trees when authentication state changes without redirecting to Login." This clarifies the design intent — no imperative navigation, just declarative remounting.
  - **L33:** The component signature destructures `children` from `PropsWithChildren<{ page: 'Trade' | 'History' }>`. The `page` prop identifies which tab this gate wraps, though it is not used in the logic (likely consumed by parent layout or for future extension).
  - **L34–35:** Inline comment explains the key-swap mechanism: toggling between `'authenticated'` and `'guest'` forces React to unmount and re-create children.
  - **L36:** Calls `useSyncExternalStore` with `subscribeAccountSession` as the subscribe function and `hasTradingSession` as both the `getSnapshot` and `getServerSnapshot` (third argument). This means SSR would also work if the server-side store is available.
  - **L37:** Returns a `React.Fragment` with a dynamic `key` — either `'authenticated'` or `'guest'`. When `authenticated` flips, the key changes, React destroys the old fragment subtree, and mounts fresh children. The `children` are rendered inside.
  - **L39:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side state management.

- **Strengths:**
  - L29: Composite unsubscribe pattern is clean — one teardown function cleans both subscriptions, avoiding memory leaks.
  - L36: Using `useSyncExternalStore` ensures concurrent-mode safety and avoids tearing in React 18+.
  - L33–37: The key-swap pattern is idiomatic and minimal — no imperative navigation, no complex state machines.
  - The component is generic enough to wrap any account-dependent screen tree.

- **Issues, Bugs & Risks:**
  - L33: The `page` prop is declared in the type signature (`{ page: 'Trade' | 'History' }`) but never referenced in the component body. This is dead code that adds cognitive load and may indicate a missing feature (e.g., per-page key differentiation) or an incomplete refactor.
  - L36: If `hasTradingSession` returns an object reference instead of a primitive boolean, `useSyncExternalStore` could trigger infinite re-renders due to snapshot comparison failures. The contract should guarantee a primitive return value.
  - L37: If `children` is expensive to mount (heavy tree), every key-swap will destroy and re-create the entire subtree. This could cause a visible flash or performance hitch on slow devices, especially if `useSyncExternalStore` fires multiple times during rapid state changes.

- **Recommended Changes & Improvements:**
  - Remove the unused `page` prop or use it in the key string (e.g., `key={authenticated ? `auth-${page}` : `guest-${page}`}`) to differentiate gates per page if needed.
  - Add a comment or TypeScript assertion clarifying that `hasTradingSession` must return a primitive for `useSyncExternalStore` snapshot stability.
  - Consider adding a `transitionName` prop or `startTransition` wrapper if the remount causes visible flashing.

---

## `src/features/auth/AuthEntryScreen.tsx` (Lines 1–55 of 55)

- **Purpose:** This is a lightweight "bridge" route component that handles navigation to `/login`, `/register`, `/register-entry`, and `/settings/broker-detail` routes. Instead of rendering a full login form on its own screen, it delegates to the app's shared authentication modal (managed by `GuestFlowHost`) and immediately dismisses itself back to the Quotes tab. This prevents duplicate tab bars and stack screen accumulation in the navigation hierarchy.

- **Why We Use It:** Deep links and programmatic navigation often need to target `/login` or `/register` paths. Without this bridge, the app would need to stack a login screen on top of the tab navigator, creating confusing double navigation bars. This component acts as an invisible intermediary: it exists in the stack to satisfy the navigation route match, opens the modal, then immediately pops itself. The iOS deferral logic (`deferAuthEntryUntilQuotes`) prevents a known UIKit race condition where presenting a modal during a native stack transition can result in an invisible modal that intercepts touches.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** Block comment header. Explains this is a "tiny, invisible bridge screen" for `/login` and `/register` routes. Documents the iOS-specific deferral logic to avoid UIKit transition races where an invisible modal could block taps. States that Android opens immediately.
  - **L20:** Imports `useIsFocused` from `@react-navigation/native` — tracks whether this screen is the currently focused screen in the navigation stack.
  - **L21:** Imports `useEffect` and `useSyncExternalStore` from React.
  - **L22:** Imports `router` and `usePathname` from `expo-router` — `router` for imperative navigation (`dismissTo`), `usePathname` for the current route path.
  - **L23:** Imports `Platform` from `react-native` — used to branch iOS vs. Android behavior.
  - **L24:** Imports `getPublicBrokerContext` and `subscribePublicBrokerContext` — external store for public broker context state. This store likely tracks whether a broker is configured/available for guest browsing.
  - **L25:** Imports `deferAuthEntryUntilQuotes` and `openAuthFlow` from `../trade/authFlowState` — these manage the actual authentication modal lifecycle.
  - **L26:** Imports `hideRegisterLaunch` — hides the "register launch" state, likely a settings flag controlling whether a registration prompt is shown.
  - **L27:** Imports `hideBrokerDetailLaunch` — hides the "broker detail launch" state similarly.
  - **L29:** Component signature: `AuthEntryScreen` accepts a `form` prop of type `'login' | 'demo'`, indicating which auth form variant to open.
  - **L30:** `usePathname()` gets the current navigation pathname — used to validate that this screen is at an expected route.
  - **L31:** `useIsFocused()` returns whether this screen is currently focused (top of stack).
  - **L32:** `useSyncExternalStore` subscribes to `subscribePublicBrokerContext` with `getPublicBrokerContext` as both snapshot functions — ensures re-render when broker context changes.
  - **L33–51:** `useEffect` with dependencies `[context, form, pathname, focused]`:
    - **L36:** Guard clause: returns early if `context` is null/undefined, `focused` is false, OR the pathname doesn't match the expected regex (`/login`, `/register`, `/register-entry`, `/settings/broker-detail`). This prevents stale background screens from triggering auth modals.
    - **L37:** Calls `hideRegisterLaunch()` and `hideBrokerDetailLaunch()` — hides transient UI prompts before opening the auth flow.
    - **L38–46:** iOS branch: calls `deferAuthEntryUntilQuotes(form, pathname)` to defer the modal presentation until the Quotes tab is visible (avoids UIKit race). Then calls `router.dismissTo('/(tabs)/quotes')` to pop this screen off the stack. Returns early after dismissing.
    - **L49–50:** Android branch: calls `openAuthFlow(undefined, form, pathname)` immediately, then dismisses to Quotes. No deferral needed on Android.
  - **L53:** Returns `null` — this screen renders nothing visible. It's purely a navigation bridge.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. The component delegates to external auth flow state management.

- **Strengths:**
  - L36: The regex guard (`/^\/(?:login|register|register-entry|settings\/broker-detail)$/`) prevents stale background screens from accidentally triggering modals — a critical defensive check for navigation stacks.
  - L38–46: Platform-specific branching with clear rationale in comments (L39–40, L43–44) for the iOS deferral pattern.
  - L53: Returning `null` is correct for an invisible bridge — no visual artifact.
  - L32: Using `useSyncExternalStore` for broker context ensures React concurrent-mode safety.

- **Issues, Bugs & Risks:**
  - L36: The regex only matches exact paths `/login`, `/register`, `/register-entry`, `/settings/broker-detail`. If the expo-router pathname includes a prefix or query parameters, this regex could fail to match. The regex does not account for trailing slashes or encoded characters.
  - L45/L50: `router.dismissTo('/(tabs)/quotes')` is called after opening the auth flow. If `openAuthFlow` or `deferAuthEntryUntilQuotes` throws or returns a promise, the dismiss could race with the modal presentation. Error handling is absent.
  - L32: `getPublicBrokerContext` is used as both `getSnapshot` and `getServerSnapshot`. If the server snapshot differs from the client snapshot (e.g., during hydration), this could cause a hydration mismatch warning.
  - L37: `hideRegisterLaunch()` and `hideBrokerDetailLaunch()` are called unconditionally after the guard passes. If these functions have side effects beyond hiding (e.g., analytics, state mutations), they could interfere with other flows if called multiple times due to effect re-runs.
  - L33–51: The effect runs on every change to `[context, form, pathname, focused]`. If `context` changes frequently (e.g., broker context polling), the effect could fire multiple times, potentially opening multiple auth modals or triggering redundant dismissals.

- **Recommended Changes & Improvements:**
  - Add error handling around `openAuthFlow` / `deferAuthEntryUntilQuotes` calls to prevent unhandled promise rejections or silent failures.
  - Consider adding a ref-based guard (e.g., `const triggeredRef = useRef(false)`) to prevent multiple modal openings from rapid context changes.
  - The regex could be made more defensive by also checking for trailing slashes: `/^\/(?:login|register|register-entry|settings\/broker-detail)\/?$/`.
  - Document the contract that `getPublicBrokerContext` returns a stable primitive or referentially transparent value for `useSyncExternalStore` compatibility.

---

## `src/features/auth/authRetryCountdown.ts` (Lines 1–42 of 42)

- **Purpose:** This module provides a lightweight, self-rescheduling countdown timer for displaying "Try again in X seconds" messages after a broker rate-limits a login or demo-signup request. It emits periodic updates until the server's retry deadline passes, then stops cleanly. The caller receives a cleanup function to cancel the timer on unmount.

- **Why We Use It:** When the backend enforces rate limiting on authentication endpoints (e.g., too many login attempts), the app needs to show a countdown to the user indicating when they can try again. This is more user-friendly than a static message. The self-rescheduling design with `Math.min(remaining, 1000)` ensures the timer never overshoots the deadline and stops precisely when the deadline passes — avoiding unnecessary battery drain from polling after expiry. The cleanup pattern is essential for React component lifecycle safety.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Block comment header explaining the countdown's purpose: runs once per second after rate-limiting, stops when the deadline passes or screen closes. Documents the self-rescheduling delay timer design capped at 1 second per step.
  - **L15:** JSDoc: "Update a visible Retry-After label only until its authoritative deadline."
  - **L16–19:** Function signature: `scheduleAuthRetryCountdown(retryAt: number, publishNow: (now: number) => void): () => void`. `retryAt` is the absolute timestamp (ms) when the retry becomes allowed. `publishNow` is a callback invoked with the current time on each tick — presumably to update UI state.
  - **L20:** `let active = true` — mutable flag used to signal cancellation. Set to `false` by the cleanup function.
  - **L21:** `let timer: ReturnType<typeof setTimeout> | undefined` — stores the current timer handle for cleanup.
  - **L23–24:** Comment explains: publishes current timestamp and schedules next step only while time remains before the deadline.
  - **L25–31:** The `tick` function:
    - **L26:** Guard: `if (!active) return` — stops execution if cleanup was called.
    - **L27:** `const now = Date.now()` — captures current timestamp.
    - **L28:** `publishNow(now)` — emits the current time to the caller (updates countdown display).
    - **L29:** `const remaining = retryAt - now` — calculates remaining time until the deadline.
    - **L30:** `if (remaining > 0) timer = setTimeout(tick, Math.min(remaining, 1000))` — schedules the next tick. `Math.min(remaining, 1000)` ensures the timer never fires more than 1 second in the future, but if the remaining time is less than 1 second, it fires at exactly that time (e.g., 500ms if 500ms remains). This is the "self-rescheduling" pattern.
  - **L33–34:** Comment + `tick()` — emits the first reading immediately so the countdown text updates without a 1-second delay.
  - **L36–40:** Cleanup function returned to the caller:
    - **L38:** `active = false` — sets the cancellation flag so `tick` won't schedule further timers.
    - **L39:** `if (timer !== undefined) clearTimeout(timer)` — cancels any pending timeout. The `!== undefined` check avoids calling `clearTimeout(undefined)`, which is safe in most environments but is explicitly guarded for correctness.
  - **L42:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. This is a utility for handling backend rate-limit responses (`Retry-After` header equivalent), but the actual HTTP call is elsewhere.

- **Strengths:**
  - L30: The `Math.min(remaining, 1000)` pattern is elegant — it ensures the timer fires at exactly the right moment without polling faster than once per second or overshooting the deadline.
  - L26: The `active` flag provides a clean cancellation mechanism that works with closures.
  - L33–34: Emitting the first reading immediately avoids a blank countdown state.
  - L39: Explicit `undefined` check on the timer is defensive and correct.

- **Issues, Bugs & Risks:**
  - L27: Uses `Date.now()` which is susceptible to system clock changes (NTP adjustments, user manual time changes). If the system clock jumps backward, the countdown could run longer than expected. If it jumps forward, the countdown could skip ahead or stop prematurely. For a production trading app, clock skew could cause confusing UX.
  - L30: If `retryAt` is in the past when `tick()` is first called (e.g., network latency causes the response to arrive after the deadline), `remaining` will be negative, `publishNow` is called once, and no further timers are scheduled. This is correct behavior but could confuse users if the countdown immediately shows "expired."
  - No protection against calling `scheduleAuthRetryCountdown` multiple times without cleaning up the previous instance. If a caller forgets to invoke the returned cleanup function, multiple concurrent timers could leak and cause memory leaks or redundant UI updates.

- **Recommended Changes & Improvements:**
  - Consider using `performance.now()` or a monotonic clock source instead of `Date.now()` to avoid system clock manipulation issues, though this may not be feasible in React Native without a polyfill.
  - Add a guard or warning if `retryAt <= Date.now()` at invocation time, indicating the retry window has already passed.
  - Document the contract that callers MUST invoke the returned cleanup function in a `useEffect` cleanup to prevent timer leaks.

---

## `src/features/auth/autofillHighlightReset.ts` (Lines 1–325 of 325)

- **Purpose:** This module solves a well-known mobile UX problem: persistent OS-level autofill highlight tints (yellow/grey shadows) that Android and iOS paint over credential `TextInput` fields after a user fills a saved password. The module provides a pure stateful controller (`createAutofillHighlightResetController`) and a React hook (`useAutofillHighlightReset`) that detect autofill events and force-remount the affected `TextInput` components by incrementing React `key` values, which destroys the native `EditText`/`UITextField` and creates a fresh one without the autofill highlight. It also provides an "empty shield" mechanism for Android to prevent yellow tint during the `AutofillTransparentActivity` transition.

- **Why We Use It:** Neither Android's `AutofillManager` nor iOS's `UITextField` AutoFill provides an API to programmatically remove the highlight tint. The only reliable workaround is to destroy and recreate the native view. This module encapsulates that workaround in a reusable, testable abstraction. The pure controller (`createAutofillHighlightResetController`) is separated from the React hook for unit-testability. The hook integrates with React's lifecycle via `useRef` and `useState`, making it safe for concurrent mode.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–23:** Block comment header. Explains the problem (OS autofill highlight persistence), the solution (detect bulk insertions, remount `TextInput` via key increment), and the implementation strategy (synchronous 0ms reset, optional positive delay, batch sibling clearing, 100% OTA-safe).
  - **L25:** Imports `useCallback`, `useEffect`, `useRef`, `useState` from React — standard hooks for the `useAutofillHighlightReset` hook implementation.
  - **L26:** Imports `useAppForeground` — a custom hook that tracks whether the app is in the foreground. Used for the fallback caret visibility logic.
  - **L28–31:** `AUTOFILL_HIGHLIGHT_RESET_DELAY_MS = 0` — exported constant. Comment explains: immediate synchronous reset (0ms) batches the fresh native `TextInput` mount into the same commit as the autofilled `onChangeText` state update, avoiding any artificial delay.
  - **L33–38:** `ANDROID_EMPTY_AUTOFILL_SHIELD_OPACITY = 0.005` — exported constant. Comment explains: near-zero opacity applied to empty Android credential `TextInput`s so Android's `AutofillManager` still treats the native `EditText` as visible and autofillable (alpha > 0), while scaling down the translucent yellow `autofilledHighlight` (#4DFFEE00) to ~0.15% (< 0.4/255 RGB delta) during the ~280ms `AutofillTransparentActivity` transition. This is a clever visual hack to hide the yellow tint without making the field truly invisible.
  - **L40:** `FALLBACK_CARET_BLINK_MS = 530` — constant for the fallback caret blink interval when the shield is active.
  - **L42–81:** `shouldClearAutofillHighlight(previousValue, nextValue)` — pure function that detects OS autofill events:
    - **L51–53:** Returns `false` if `nextValue` is empty or length < 2 — ignores deletions and single-character inputs.
    - **L55–59:** Returns `true` if `nextValue === previousValue` — handles OS re-applying the same saved value (e.g., password manager re-fill) which re-enables the highlight even without a string change.
    - **L61–68:** Computes common prefix length between `previousValue` and `nextValue` using character-by-character comparison.
    - **L70–77:** Computes common suffix length, bounded by `minLen - prefix` to avoid overlap.
    - **L79:** `insertedCount = nextValue.length - prefix - suffix` — calculates how many characters were inserted.
    - **L80:** Returns `true` if `insertedCount >= 2` — multi-character bulk insertion indicates autofill rather than manual typing.
  - **L83–86:** `AutofillResetTimerApi` type — readonly interface for timer operations (`setTimeout`, `clearTimeout`). Allows dependency injection for unit testing.
  - **L88–93:** `AutofillHighlightResetController<K>` type — readonly interface with `syncValues`, `handleChange`, `flush`, and `cancel` methods. This is the public API of the controller.
  - **L95–99:** JSDoc for `createAutofillHighlightResetController` — explains it's a pure stateful coordinator kept framework-free for deterministic unit testing.
  - **L100–105:** Function signature: accepts `options` with `fields` (readonly array of field keys), optional `delayMs`, required `onResetFields` callback, and optional `timers` API injection.
  - **L106:** `const delayMs = options.delayMs ?? AUTOFILL_HIGHLIGHT_RESET_DELAY_MS` — defaults to 0ms (synchronous reset).
  - **L107–110:** `const timers` — uses injected timer API or defaults to global `setTimeout`/`clearTimeout`. Enables test injection.
  - **L112–115:** `latestValues` — a `Map<K, string>` initialized with empty strings for all fields. Tracks the current value of each credential field.
  - **L117:** `pendingFields` — a `Set<K>` tracking which fields need remounting.
  - **L118:** `timer` — stores the current debounce timer handle.
  - **L120–125:** `clearTimer` helper — clears the pending timer if it exists, sets `timer` to `null`.
  - **L127–147:** `commitPending` function:
    - **L128:** Calls `clearTimer()` first.
    - **L129–131:** Returns `false` if `pendingFields` is empty — nothing to commit.
    - **L133–142:** Comment + logic: when OS autofill fills a credential pair, also clears any populated sibling credential field whose text matched what was already typed. Creates `toReset` set from `pendingFields`, then adds all fields with non-empty values (iOS can tint without firing `onChangeText`).
    - **L144:** Clears `pendingFields`.
    - **L145:** Calls `options.onResetFields(Array.from(toReset))` — notifies the hook to remount the affected fields.
    - **L146:** Returns `true` to indicate a commit occurred.
  - **L149–199:** The returned controller object:
    - **L150–156:** `syncValues(values)` — updates `latestValues` for fields that have string values in the `values` object. Used to synchronize external state changes into the controller.
    - **L159–186:** `handleChange(field, nextValue)` — the core change detection logic:
      - **L160–161:** Gets `previousValue` from `latestValues`, updates `latestValues` with `nextValue`.
      - **L163–170:** If `shouldClearAutofillHighlight` returns `false` (manual single-char edit), deletes the field from `pendingFields` and clears the timer if no fields are pending. Comment explains: manual edits clear OS highlights natively; drop queued remount so active typing is never interrupted.
      - **L173–178:** If autofill detected, adds field to `pendingFields`. If `delayMs <= 0`, commits immediately (synchronous) and returns `true`.
      - **L180–185:** If `delayMs > 0`, sets a debounced timer that calls `commitPending` after `delayMs`.
    - **L188–193:** `flush(field)` — forces immediate commit. If a specific `field` is provided but not in `pendingFields`, returns `false`. Otherwise calls `commitPending`.
    - **L195–198:** `cancel()` — clears `pendingFields` and cancels the timer. Used for cleanup.
  - **L202–208:** `UseAutofillHighlightResetOptions<K>` type — defines the hook's options: `fields`, `values`, optional `disabled`, optional `enableEmptyShield`, optional `blurField` callback.
  - **L210–215:** JSDoc for `useAutofillHighlightReset` — explains it remounts credential `TextInput` instances after OS autofill, with optional empty shield for Android.
  - **L216–222:** Hook signature: destructures `fields`, `values`, `disabled = false`, `enableEmptyShield = false`, `blurField`.
  - **L223:** `generations` state — `Partial<Record<K, number>>` tracking remount generation counts per field. Incremented on each reset to force key changes.
  - **L224:** `focusedField` state — tracks which field currently has focus.
  - **L225:** `caretVisible` state — toggles for the fallback caret blink animation.
  - **L226–227:** `blurFieldRef` — ref to the latest `blurField` callback. Updated on every render to avoid stale closures.
  - **L228–229:** `disabledRef` — ref to the latest `disabled` value. Updated on every render.
  - **L231–251:** Controller initialization:
    - **L231:** `controllerRef` — a ref holding the controller instance.
    - **L232–250:** Creates the controller once (if `controllerRef.current` is null). The `onResetFields` callback:
      - **L236–238:** Guards against `disabledRef.current` being true — skips reset if disabled.
      - **L239–241:** Calls `blurFieldRef.current?.(field)` for each target field — blurs native inputs.
      - **L242–248:** Increments generation counts via `setGenerations` — forces React to remount `TextInput`s with new keys.
  - **L253:** `controllerRef.current.syncValues(values)` — synchronizes external `values` into the controller on every render. This is called unconditionally during render (not in an effect), which could cause issues in concurrent mode.
  - **L255:** `useAppForeground()` — tracks foreground state.
  - **L256–258:** `needsFallbackCaret` — computed boolean: true when shield is enabled, not disabled, app is foreground, a field is focused, and that field's value is empty.
  - **L260–270:** Effect for fallback caret blink:
    - **L261–263:** If `needsFallbackCaret` is false, sets `caretVisible` to true and returns early.
    - **L265–268:** Sets `caretVisible` to true, starts an interval that toggles `caretVisible` every 530ms.
    - **L269:** Cleanup clears the interval.
  - **L272–277:** Effect for disabled state: if `disabled` becomes true, cancels the controller and clears `focusedField`.
  - **L279–281:** Cleanup effect on unmount: cancels the controller when the component unmounts.
  - **L283–288:** `handleFieldChange` callback — guards against `disabledRef.current`, then calls `controllerRef.current?.handleChange(field, nextValue)`.
  - **L290–295:** `flushField` callback — guards against `disabledRef.current`, then calls `controllerRef.current?.flush(field)`.
  - **L297–299:** `handleFieldFocus` callback — sets `focusedField` to the given field.
  - **L301–307:** `handleFieldBlur` callback — clears `focusedField` if it matches the blurred field, then flushes the controller if not disabled.
  - **L309–310:** `isFieldShielded` — returns true if shield is enabled, not disabled, and the field's value is empty.
  - **L312–323:** Return object:
    - **L313:** `getFieldKey(field)` — returns `${field}-${generations[field] ?? 0}` — the key string for the `TextInput`.
    - **L314–318:** Returns `handleFieldChange`, `flushField`, `handleFieldFocus`, `handleFieldBlur`, `isFieldShielded`.
    - **L319–320:** `getFieldShieldStyle(field)` — returns opacity style for shielded fields, undefined otherwise.
    - **L321–322:** `showFieldFallbackCaret(field)` — returns true if shield is active, field is focused, and caret is visible.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side UI state management for autofill highlight removal.

- **Strengths:**
  - L42–81: The `shouldClearAutofillHighlight` function is a well-designed pure function with clear prefix/suffix diffing logic. It correctly handles re-fill of identical values (L57–59) and ignores single-character typing (L51–53, L80).
  - L83–93: The `AutofillResetTimerApi` and `AutofillHighlightResetController` types enable dependency injection and unit testing without mocking React hooks.
  - L95–99: The separation of concerns between the pure controller and the React hook is excellent engineering — the controller is framework-free and testable in isolation.
  - L33–38: The `ANDROID_EMPTY_AUTOFILL_SHIELD_OPACITY = 0.005` constant is a clever workaround with thorough documentation of the math (alpha > 0 keeps `AutofillManager` happy, while 0.005 * 0xEE ≈ 0.74/255 ≈ 0.29% RGB delta is imperceptible).
  - L232–251: Lazy controller initialization via `useRef` prevents unnecessary re-creation on every render.
  - L253: `syncValues` called on every render ensures the controller stays synchronized with external state, even if the hook doesn't use effects for synchronization.

- **Issues, Bugs & Risks:**
  - L253: `controllerRef.current.syncValues(values)` is called during render (not in an effect). In React 18 concurrent mode, renders can be interrupted and discarded. If `syncValues` has side effects (it does — it mutates `latestValues`), this could cause inconsistencies when a render is thrown away and re-executed. This is a subtle but real bug in concurrent mode.
  - L266–268: The interval for `caretVisible` toggles every 530ms. This is a continuous state update that could cause performance issues on low-end devices or when multiple shielded fields are rendered simultaneously. Each toggle triggers a React re-render of the entire component.
  - L133–142: The sibling clearing logic adds ALL fields with non-empty values to `toReset`, not just fields that were actually autofilled. This could cause unnecessary remounts of fields that were manually typed into, leading to unexpected behavior (e.g., a user types into a username field, then autofill triggers, and the username field is also remounted unnecessarily).
  - L180–183: When `delayMs > 0`, the timer is set but there's no guard against multiple rapid calls to `handleChange` creating multiple overlapping timers. The `clearTimer()` on L174 only clears the previous timer, but if `handleChange` is called synchronously multiple times before the first timer fires, the behavior could be unexpected.
  - L223: `generations` state uses `Partial<Record<K, number>>` which allows undefined values. The `getFieldKey` function on L313 uses `generations[field] ?? 0` to handle this, but it's unclear if undefined generations could cause issues in edge cases.
  - L283–288: `handleFieldChange` uses `useCallback` with an empty dependency array `[]`, but it references `disabledRef.current` and `controllerRef.current`. While refs are stable across renders, if the controller is recreated (which it shouldn't be, but the initialization logic on L232–250 could theoretically be affected by Strict Mode double-invocation), the callback could hold a stale reference.
  - L309–310: `isFieldShielded` is not memoized and is called in the return object on L319–320 and L321–322. This could cause unnecessary re-evaluations if the component re-renders frequently.

- **Recommended Changes & Improvements:**
  - Move `controllerRef.current.syncValues(values)` into a `useEffect` with `[values]` dependency to avoid concurrent mode issues, or use `useMemo` to ensure idempotency.
  - Consider throttling or debouncing the `caretVisible` toggle interval, or using CSS animations instead of React state toggles to reduce re-renders.
  - Refine the sibling clearing logic in `commitPending` (L133–142) to only clear fields that were explicitly part of the autofill event, rather than all non-empty fields. This could be achieved by tracking which fields were autofilled vs. manually typed.
  - Add a guard in `handleChange` to prevent multiple rapid calls from creating overlapping timers, especially when `delayMs > 0`.
  - Memoize `isFieldShielded` with `useCallback` or compute it inline in the return object to avoid unnecessary re-evaluations.
  - Add unit tests for the `createAutofillHighlightResetController` to verify the edge cases: rapid consecutive `handleChange` calls, sibling clearing behavior, and timer cancellation.


---
<!-- chunk:m11-c002 in=7709 out=2975 verified=true -->

## `src/features/auth/brokerAccountStyles.ts` (Lines 1–603 of 603)

- **Purpose:** This file provides a factory function `makeBrokerAccountStyles` that generates a complete React Native `StyleSheet` for the broker-branded login/account screen (`variant="broker"` of `LoginAccountScreen.tsx`). It defines visual styling—including card surfaces, typography, shadow effects, input shells, pill badges, modals, and action panels—while dynamically adapting to light/dark mode and safe-area insets (notch/status bar padding).

- **Why We Use It:** This pattern encapsulates theme-aware styling into a reusable factory, allowing the screen to receive a `ThemeColors` object (`T`) and render consistently across light/dark modes. It decouples visual design from component logic, ensures accessibility (safe-area padding via `safeTop`), and maintains visual consistency with MT5 branding while supporting white-label broker customization.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–9:** Header comment block explaining the file's purpose: builds styles for broker login view, adapts to light/dark mode, and handles safe-area padding.
  
  - **L11–14:** Imports: `StyleSheet` from React Native, `EdgeInsets` type from safe-area-context, `ThemeColors` type from the glass theme system, and `FONT_SIZE`/`FONT_WEIGHT` constants from the typography module. These establish the type-safe, theme-aware foundation.
  
  - **L16–17:** Defines brand colors: `primaryBlue = '#2563EB'` (primary action color) and `MT5_BLUE = '#0a84ff'` (MT5 reference blue for comparison).
  
  - **L19–20:** Comment explaining the function creates themed styles for broker summary cards, demo account CTAs, form cards, and modals.
  
  - **L21:** Function signature: `makeBrokerAccountStyles(T: ThemeColors, isDark: boolean, safeTop: number)` — takes theme colors, dark-mode flag, and safe top inset.
  
  - **L22–23:** Comment explaining surface color strategy: white in light mode, elevated slate in dark mode for visual distinction from device chrome.
  
  - **L24–29:** Derived color constants: `pageBg` (page background), `surface` (card surface), `softSurface` (secondary surface), `dividerColor`, `cardBorder`, `cardShadowColor` — all conditionally set based on `isDark` for theme adaptation.
  
  - **L31–45:** **Page Shell & Header Bar section:** `page` and `container` (flex containers with background), `scrollViewport` (scrollable area), `header` (row layout with safe-area top padding via `safeTop + 8`, responsive padding, and background color).
  
  - **L47–52:** `iconBtn` — 40×40 centered button for header icons (back button, etc.).
  
  - **L54–72:** **Lines 54–72 appear to be corrupted/incomplete:** Contains `headerTitle`, `scrollContent`, `divider` styles but the syntax is broken (missing closing braces, line numbers interspersed with content). These lines suggest a formatting error in the source file.
  
  - **L74–88:** **Selected Broker Summary Card section:** `brokerSummaryCard` — card container with margin, padding, rounded corners (`borderRadius: 18`), theme-aware background (`surface`), border, and conditional shadow (`shadowOpacity: isDark ? 0.24 : 0.06`, `elevation: isDark ? 2 : 1`).
  
  - **L90–94:** `brokerSummaryTop` — flex row for broker logo and name area.
  
  - **L96–110:** `brokerLogoMark` and `brokerLogoText` — broker logo container (48×48, rounded), and logo text styling (white, semibold).
  
  - **L112–116:** `brokerLogoImage` — 36×36 broker logo image with rounded corners.
  
  - **L118–121:** `brokerSummaryBody` — flex container for broker details with `minWidth: 0` to prevent overflow.
  
  - **L123–129:** `brokerKickerRow` — row for broker metadata (eyebrow, name).
  
  - **L131–138:** `brokerEyebrow` — uppercase muted text for broker category label.
  
  - **L140–145:** `brokerName` — primary broker name text styling.
  
  - **L147–160:** `brokerServerPill` — pill badge showing server address, with soft background, border, and flexible sizing (`maxWidth: '100%'`).
  
  - **L162–167:** `brokerServerLine` — server address text within pill.
  
  - **L169–177:** `readyPill` — status indicator pill with green glow background (`T.upGlow`) for "ready" state.
  
  - **L179–190:** `readyDot`, `readyText` — green status dot and text using `T.trading.profit` color.
  
  - **L192–205:** **Open Demo/Real Account Action Panel section:** `optionPanel` — card container for account options (demo/real) with shadow, border, and `overflow: 'hidden'` for clean edges.
  
  - **L207–214:** `optionCommand` — interactive row for account option (min height 78, padding).
  
  - **L216–218:** `optionCommandPressed` — pressed state (soft surface background).
  
  - **L220–224:** `optionDivider` — horizontal divider between options (indent left to align with text).
  
  - **L226–232:** `optionRow` — standard option row layout (icon + text + pill).
  
  - **L234–236:** `optionRowDisabled` — disabled state (0.55 opacity).
  
  - **L238–254:** `optionIcon`, `optionIconDemo`, `optionIconReal` — icon containers for demo (blue) and real account options. Comment explains MT5-style behavior: disabled state only drops row opacity, not brand color.
  
  - **L256–259:** `optionTextWrap` — text container with `minWidth: 0` for overflow protection.
  
  - **L261–281:** `optionTitle`, `optionTitleDisabled`, `optionSub`, `optionSubDisabled` — option text styles (enabled/disabled states).
  
  - **L283–297:** `optionModePill`, `optionModePillDisabled` — mode badges (demo/real) with theme-aware backgrounds (blue tint or gray for disabled).
  
  - **L299–311:** **Existing-Account Login Card section:** `loginPanel` — main login form card with shadow, border, and elevation.
  
  - **L313–331:** `panelHeader`, `panelTitleTopRow`, `panelTitleRow` — section header layout for login card.
  
  - **L333–340:** `panelIconMark` — icon container with theme-aware blue tint background.
  
  - **L342–348:** `panelEyebrow` — uppercase section label.
  
  - **L350–364:** `securePill`, `secureText` — security indicator pill (green glow, profit color).
  
  - **L366–377:** `sectionHeader`, `sectionTitle` — generic section headers within the form.
  
  - **L379–402:** **Credential Inputs section:** `fieldGroup`, `fieldBlock`, `inputRow`, `inputLabel` — form field containers and labels (uppercase, muted).
  
  - **L404–414:** `inputShell` — input container with soft background, border, and rounded corners.
  
  - **L416–427:** `input` — actual text input styling (transparent background, no border, zero shadow for seamless look inside shell).
  
  - **L429–435:** `fieldIconButton` — circular button inside input (password visibility toggle).
  
  - **L437–448:** `serverValue`, `serverLogoIcon` — server selector display and icon.
  
  - **L450–457:** `formMetaRow` — row for checkbox + forgot password link.
  
  - **L459–471:** `checkboxRow`, `checkboxText` — remember-me checkbox styling.
  
  - **L473–482:** `forgotBtn`, `forgotText` — forgot password link (primary blue).
  
  - **L484–505:** **Login Button section:** `loginBtn` — primary login button (blue background, shadow, elevation), `loginBtnPressed` (0.85 opacity), `loginBtnText` (white, semibold).
  
  - **L507–527:** **Confirmation Overlay & Forgot-Password Dialog section:** `modalOverlay` — absolute fill overlay (dark backdrop, centered), `modalCard` — modal container (85% width, max 340px, rounded corners, border).
  
  - **L529–537:** `modalIcon` — success icon container (green circle).
  
  - **L539–551:** `modalTitle`, `modalMessage` — modal text content styling.
  
  - **L553–570:** **MT5-style Forgot-Password Card:** `forgotCard` — square-cornered card (borderRadius: 6), theme-aware border, shadow. Comment explains MT5 design: square corners, no icon, left-aligned body, bottom-right skip link.
  
  - **L572–599:** `forgotTitle`, `forgotBody`, `forgotActions`, `forgotSkip` — forgot-password dialog content (title, body text, action row with skip link).
  
  - **L600–603:** Closing brace of `StyleSheet.create({})` and function, plus trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure styling file with no network calls, API endpoints, or data contracts.

- **Strengths:**
  - **L21–29:** Excellent theme-aware design with conditional colors for dark/light modes.
  - **L41:** Proper safe-area handling (`safeTop + 8`) for iOS notch/status bar.
  - **L75–88:** Consistent card design language (rounded corners, shadows, borders).
  - **L234–236, L268–270:** Clear disabled state patterns with opacity and muted colors.
  - **L507–516:** Well-structured modal overlay with high z-index for proper stacking.
  - **L553–570:** MT5-authentic forgot-password card design (square corners, left-aligned copy).

- **Issues, Bugs & Risks:**
  - **L54–72:** **CRITICAL SYNTAX ERROR:** Lines 54–72 are corrupted with broken syntax (missing closing braces, embedded line numbers like `55:`, `57:`, `63:`). This will cause compilation failure. The section appears to contain `headerTitle`, `scrollContent`, and `divider` styles but is malformed.
  - **L176:** `backgroundColor: isDark ? T.upGlow : T.upGlow` — the ternary is redundant (same value both branches). Likely a copy-paste error; should probably differ for light vs. dark mode.
  - **L357:** Same redundancy: `backgroundColor: isDark ? T.upGlow : T.upGlow`.
  - **L250–254:** Comment mentions "pale-blue circle in MT5" but `optionIconReal` uses same `#2563EB` as demo — no visual distinction between demo and real account icons.

- **Recommended Changes & Improvements:**
  1. **Fix L54–72 syntax corruption** — restore proper StyleSheet object structure for `headerTitle`, `scrollContent`, `divider`.
  2. **L176 & L357:** Differentiate light/dark mode backgrounds (e.g., `isDark ? T.upGlow : 'rgba(52,199,89,0.12)'`).
  3. **L252–254:** Consider distinct colors for `optionIconReal` (e.g., green `#34C759` for real vs. blue for demo) to improve visual clarity.
  4. Add TypeScript strict null checks and ensure `ThemeColors` interface includes all referenced properties (`upGlow`, `trading.profit`, etc.).
  5. Consider extracting repeated shadow patterns into reusable style mixins.


---
<!-- chunk:m11-c003 in=11415 out=3691 verified=true -->

## `src/features/auth/data/phoneCountryData.LICENSE.txt` (Lines 1–193 of 193)
- **Purpose:** This is a legal/license attribution file that documents the provenance and licensing terms of the country data used in `phoneCountryData.ts`. It covers two upstream sources: (1) `react-native-country-picker-modal` (MIT license) and (2) Google `libphonenumber` (Apache License 2.0). Its role in the RTX5 project is to ensure legal compliance when redistributing third-party country calling code data within the application bundle.
- **Why We Use It:** Software distribution legally requires inclusion of upstream copyright notices and license texts. Without this file, the RTX5 mobile app could be in violation of open-source license terms. It explicitly documents the adaptation scope—only English names, ISO codes, and calling codes were extracted, not full phone validation behavior—which narrows the license obligations.
- **Line-by-Line & Comment Walkthrough:**
  - **L1:** States the source URL for the country emoji/calling code data from `react-native-country-picker-modal`, pinned to a specific commit hash (`3fb3d10750a05184714541f16ef7334b83512bfe`).
  - **L2:** Documents the nature of the adaptation: only English names, ISO country codes, and international calling codes were extracted from the upstream source.
  - **L3:** Blank line separating the source attribution header from the license body.
  - **L4:** Declares the copyright holder: Xavier CARPENTIER SAS, with coverage years 2016–2020.
  - **L5:** Blank line.
  - **L6–8:** MIT license permission grant language — permits use, copy, modify, merge, publish, distribute, sublicense, and/or sell, subject to the conditions stated.
  - **L9:** Blank line.
  - **L10:** MIT license required notice clause and warranty disclaimer — "AS IS" with no warranty of merchantability, fitness, or non-infringement, and limitation of author/copyright-holder liability.
  - **L11–12:** Blank lines.
  - **L13:** States the second data source: Google `libphonenumber` PhoneNumberMetadata.xml, pinned to commit `d347e5d04397c99fe018636eac2f363a27af71c2`.
  - **L14:** Declares the copyright holder for libphonenumber: "Copyright 2009 The Libphonenumber Authors."
  - **L15:** Documents the adaptation scope for libphonenumber: only country calling code attributes were extracted; no phone validation behavior was imported from the upstream library.
  - **L16–19:** Standard Apache License 2.0 header with title, version, and canonical URL.
  - **L20–21:** Blank line, then "TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION" heading.
  - **L22–23:** Blank line, then Section 1 "Definitions."
  - **L24–80:** Defines key terms: "License," "Licensor," "Legal Entity" (with control test including 50% ownership), "You/Your," "Source" form, "Object" form, "Work," "Derivative Works" (with separability exclusion), "Contribution" (with submission mechanism definition), and "Contributor."
  - **L82–87:** Section 2 — Grant of Copyright License: perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works, publicly display/perform, sublicense, and distribute.
  - **L89–103:** Section 3 — Grant of Patent License: same terms as copyright, with a termination clause if the licensee institutes patent litigation against the Work.
  - **L105–144:** Section 4 — Redistribution conditions: (a) include license copy; (b) carry modification notices; (c) retain copyright/patent/trademark/attribution notices; (d) include NOTICE file contents if present, with rules for additional attribution notices.
  - **L146–152:** Section 5 — Submission of Contributions: contributions are licensed under the same terms unless a separate agreement exists.
  - **L154–157:** Section 6 — Trademarks: no trademark grant except reasonable/customary use describing origin.
  - **L159–167:** Section 7 — Disclaimer of Warranty: "AS IS" basis, no warranties of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A PARTICULAR PURPOSE.
  - **L169–179:** Section 8 — Limitation of Liability: no contributor liable for direct, indirect, special, incidental, or consequential damages, including loss of goodwill, work stoppage, or computer failure.
  - **L181–190:** Section 9 — Accepting Warranty or Additional Liability: may offer support/warranty at own responsibility, not on behalf of other contributors.
  - **L192–193:** "END OF TERMS AND CONDITIONS" marker and trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely legal/license document. URLs present are references to upstream source repositories (`github.com/xcarpentier/...` and `github.com/google/libphonenumber/...`) for attribution purposes only.
- **Strengths:**
  - L1, L13: Pinned commit hashes ensure provenance is reproducible and verifiable.
  - L2, L15: Explicitly narrows the adaptation scope, reducing license ambiguity (only codes, not full validation logic).
  - L4, L14: Properly attributes both upstream copyright holders.
  - Full MIT and Apache 2.0 text inclusion ensures compliance with both license obligations.
- **Issues, Bugs & Risks:** None observed in this slice. The license file is standard and complete.
- **Recommended Changes & Improvements:**
  - Consider adding an SPDX identifier (e.g., `SPDX-License-Identifier: MIT AND Apache-2.0`) at the top for automated license scanning tooling compatibility.
  - Consider noting the date of adaptation/derivation to distinguish from upstream release dates.

---

## `src/features/auth/data/phoneCountryData.ts` (Lines 1–283 of 283)

- **Purpose:** This file defines a static, immutable, alphabetically-sorted lookup array (`PHONE_COUNTRY_DATA`) of countries/territories with their ISO 3166-1 alpha-2 codes, English names, and international dialing prefix codes. It powers the searchable country-code picker on the Demo Account registration form, allowing users to select their country and automatically populate the correct phone dialing code prefix.

- **Why We Use It:** The phone number input field in the registration flow requires users to select their country first so the correct international dialing prefix (+1, +91, +44, etc.) is displayed and applied. This static data array is the foundational lookup consumed by `phoneCountries.ts` (a derived module likely that provides search/filter logic). The `readonly Readonly<>` type annotation at L18 enforces compile-time immutability, preventing accidental mutation of this shared reference data. It exists as a separate data file (rather than inline) to maintain clean separation of concerns and license attribution traceability.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–12:** Header comment block. Documents the file's purpose as a "Static alphabetical lookup table" for countries with ISO codes, English names, and dial prefixes. Identifies the consumer (`phoneCountries.ts`) and the use case (searchable country-code picker on Demo Account registration form). L10–11 notes that territories with empty `dialCodes` (like Antarctica) appear in the directory but are "automatically disabled in the phone picker."
  - **L13–17:** Source attribution comments. References `react-native-country-picker-modal` (L13–14) for country names/codes, and Google `libphonenumber` (L16–17) for country calling code verification. Both pinned to specific commit hashes for reproducibility. L15 references the companion license file.
  - **L18:** Type declaration: `export const PHONE_COUNTRY_DATA: readonly Readonly<{ code: string; name: string; dialCodes: readonly string[] }>[]`. This exports a constant typed as a readonly array of objects, where each object has a `code` (string), `name` (string), and `dialCodes` (readonly string array). The double `readonly Readonly<>` ensures both the array itself and the `dialCodes` inner arrays cannot be mutated at runtime, enforcing data integrity.
  - **L19:** Section comment: `// --- Countries A - C ---`
  - **L20–78:** Data entries from Afghanistan (AF, +93) through Czechia (CZ, +420). Each line is a JSON-style object literal with `code`, `name`, and `dialCodes` fields. Notable entries include multi-dial-code countries like American Samoa (L24: `["+1","+1684"]`), Dominican Republic (L84: `["+1","+1809","+1829","+1849"]`), and Curaçao (L76: `["+599","+5999"]`). Empty `dialCodes` arrays appear for Antarctica (L28), Bouvet Island (L50), and French Southern Territories (L101) — these are disabled in the UI picker per the header comment.
  - **L79:** Blank line separator between alphabetical section groups.
  - **L80:** Section comment: `// --- Countries D - G ---`
  - **L81–117:** Data entries from Denmark (DK, +45) through Guyana (GY, +592). Includes Heard Island (L121: empty dialCodes, disabled) and standard single-prefix countries. Note Kosovo (L142, code "XK") uses a user-assigned code rather than official ISO.
  - **L118:** Blank line separator.
  - **L119:** Section comment: `// --- Countries H - L ---`
  - **L120–153:** Data entries from Haiti (HT, +509) through Luxembourg (LU, +352). Includes Kosovo (L142), Kazakhstan (L139, shared +7 with Russia), and Isle of Man/Jersey (L131, L137, shared +44 with UK — these are Crown dependencies).
  - **L154:** Blank line separator.
  - **L155:** Section comment: `// --- Countries M - P ---`
  - **L156–205:** Data entries from Macau (MO, +853) through Puerto Rico (PR, +1787/+1939). Includes Palestine (L196, code "PS", +970) — a politically sensitive entry. Niue (L188, +683) and Tokelau absent from this section but present later.
  - **L206:** Blank line separator.
  - **L207:** Section comment: `// --- Countries Q - S ---`
  - **L208–246:** Data entries from Qatar (QA, +974) through Syria (SY, +963). Note both "Republic of the Congo" (CG, L209) and "DR Congo" (CD, L85) are included as separate entries with distinct dial codes (+242 and +243). Svalbard and Jan Mayen (L243) has `["+47","+4779"]` reflecting Norwegian sharing.
  - **L247:** Blank line separator.
  - **L248:** Section comment: `// --- Countries T - Z ---`
  - **L249–281:** Data entries from Taiwan (TW, +886) through Zimbabwe (ZW, +263). Includes Vatican City (L274: `["+39","+3906698"]`), Western Sahara (L278, code "EH", +212 — politically sensitive, shared with Morocco), and United States Minor Outlying Islands (L269, empty dialCodes, disabled).
  - **L282:** Closing bracket `];` terminating the array export.
  - **L283:** Trailing newline (empty line).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely static client-side data. No network requests, API calls, or backend contract references exist.

- **Strengths:**
  - L18: Strong typing with `readonly Readonly<>` prevents runtime mutation of shared static data — a good defensive pattern for data that may be shared across multiple consumer modules.
  - L1–17: Excellent documentation header with clear provenance, pinned source commits, and explicit adaptation scope — aids legal compliance and future maintenance.
  - Alphabetical ordering (with section comments at L19, L80, L119, L155, L207, L248) makes the data easily scannable and searchable.
  - Multi-dial-code countries (e.g., L24, L84, L205, L243, L274) correctly enumerate all NAN/regional variants, improving UX for NAN-region users.
  - Empty `dialCodes` for disabled territories (L28, L50, L101, L121, L269) is documented in the header comment, establishing clear behavioral contract for the consumer module.

- **Issues, Bugs & Risks:**
  - **L157:** "Macedonia" uses the pre-2019 name. The official name changed to "North Macedonia" in 2019. This may confuse users from that region or appear outdated.
  - **L282:** The file has 282 data lines but the stated total is 283 lines — this implies L283 is the trailing newline, which is standard but should be confirmed.
  - **L278:** "Western Sahara" (EH) is politically disputed territory. Including it in a selectable list may cause diplomatic/political sensitivity issues depending on the user base. No comment acknowledges this.
  - **L196:** "Palestine" (PS) is similarly politically sensitive. No comment acknowledges the political status considerations.
  - **General:** No validation or runtime check exists to detect duplicate `code` values within the array. If a future edit introduces duplicates, TypeScript won't catch it.
  - **L76:** Curaçao has `["+599","+5999"]` but BQ (L62) also has `["+599"]` — these represent different political entities (Curaçao vs. Caribbean Netherlands) sharing the same +599 prefix, which is correct per ITU but could cause user confusion if both appear in search results without clear differentiation.
  - **Missing from the data:** Some ISO 3166-1 alpha-2 codes that exist in standard references (e.g., "FX" for Metropolitan France, historical) are absent, but this appears intentional and aligned with modern ISO standards.

- **Recommended Changes & Improvements:**
  - Consider updating "Macedonia" (L157) to "North Macedonia" to match the current official country name adopted in 2019.
  - Add a comment or note acknowledging the politically sensitive entries (Western Sahara, Palestine, Kosovo, TW) and the policy decision to include them for completeness/accessibility.
  - Consider adding a runtime uniqueness assertion (e.g., a `Map`-based duplicate check in development mode) to catch accidental data entry errors.
  - Consider adding a unit test that validates every entry has a non-empty `code`, non-empty `name`, and at least one entry in `dialCodes` for enabled countries, and that all `dialCodes` strings start with `"+"` followed by digits only.
  - Consider adding a comment clarifying that the `+1` entries for NAN-region countries (American Samoa, Guam, Puerto Rico, etc.) share the same country code prefix but represent distinct selectable regions — to help future maintainers understand why multiple entries map to `+1`.


---
<!-- chunk:m11-c004 in=6945 out=6166 verified=true -->

# Audit: `src/features/auth/` — Demo Account Launch Cover, Controller & Policy

---

## `src/features/auth/DemoAccountLaunchCover.tsx` (Lines 1–262 of 262)

- **Purpose:** This component pre-builds a hidden, display-only replica of the Demo Account signup screen during idle time. When the user taps "New Account", the cover is revealed instantly via native opacity manipulation (`setNativeProps`) instead of waiting for a full React render cycle, eliminating the ~300ms perceived delay. It acts as a visual bridge between the tap gesture and the real interactive modal mounting on top.

- **Why We Use It:** On-device measurements show the real demo form dialog takes 230–340ms to build and present. By pre-rendering an invisible copy during idle slots and toggling it with native property updates (bypassing React reconciliation), the perceived latency is eliminated. This is consumed by the app shell/navigation layer that orchestrates the auth flow transitions.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–25:** File header comment block. Explains the purpose (invisible pre-built copy for instant reveal), the mechanism (idle scheduling, `useDeferredValue` for low-priority re-renders, `setNativeProps` for opacity toggles), and defines domain vocabulary (`scheduleIdleWork`, `setNativeProps`).

  - **L27–38:** Import declarations. `memo`, `useDeferredValue`, `useEffect`, `useLayoutEffect`, `useMemo`, `useRef`, `useState` from React. `StyleSheet`, `View` from React Native. Theme state from `../../state/themeMode`. User preferences (login state) from `../../state/userPreferences`. Types from `../../state/userPreferences/types`. `registerMemoryPressureListener` from `../../utils/memoryPressure`. `scheduleIdleWork` from `../../utils/startupScheduler`. `isStartupBackgroundWorkAllowed` from `../../utils/startupWorkGate`. Auth flow state getter/subscriber from `../trade/authFlowState`. `DemoAccountScreen` component. `DemoBrokerOption` type. The controller singleton from `./demoAccountLaunchCoverController`.

  - **L40–45:** Three timing constants. `DEMO_ACCOUNT_COVER_BUILD_DELAY_MS = 3000` — initial build delay after startup. `DEMO_ACCOUNT_COVER_REBUILD_DELAY_MS = 1200` — delay before rebuilding after invalidation. `DEMO_ACCOUNT_COVER_IDLE_TIMEOUT_MS = 2000` — max time to wait for idle slot. Comments explain these are "well after startup" and rebuild happens after theme/broker changes.

  - **L47–50:** Two constant style objects: `DEMO_ACCOUNT_COVER_HIDDEN_STYLE` (`opacity: 0`) and `DEMO_ACCOUNT_COVER_VISIBLE_STYLE` (`opacity: 1`). Cast `as const` for immutability. Comment explains the stacking order is fixed on the host (`styles.hostRoot`) so the reveal frame has nothing to re-sort.

  - **L52:** `const ignore = () => {};` — A no-op function reused as a prop callback for all interactive handlers on the preview, preventing accidental state mutations.

  - **L54–55:** `DemoAccountPreview = memo(DemoAccountScreen)` — Wraps the real screen component in `memo` so the hidden copy re-renders only when its displayed values change, not on every parent render.

  - **L57–73:** Type definition `DemoAccountLaunchCoverProps`. Mirrors props from the real Demo Account dialog to ensure the pre-built cover looks pixel-identical. Fields: `available`, `brokerId`, `brokerName`, `brokerOptions`, `leverage`, `initialBalance`, `currency`, `error`, `retryMessage`, `termsUrl`, `privacyUrl`, `recoveryUrl`. Note `termsUrl`, `privacyUrl`, `recoveryUrl` are typed as `unknown` (likely because their format varies by context).

  - **L75–96:** Component declaration. `memo()` wrapper. Destructures all props. Purpose comment explains this is "display-only" and reveals natively so the dialog appears on top of an identical frame.

  - **L97–100:** Refs and state hooks. `layerRef` for native opacity control. `hasBuiltOnceRef` tracks whether the cover has ever been built (affects delay constants). `retainedThemeMode` from theme state (triggers rebuild on theme change). `isLoggedIn` from user preferences (trigger to drop the cover after login).

  - **L102–104:** `builtThemeMode` state tracks what theme the current copy was built for. `built` is a derived boolean: `available && builtThemeMode !== null && builtThemeMode === retainedThemeMode`. The cover is only rendered when the build is valid and the theme matches.

  - **L106–114:** `liveValues` memoizes all dynamic display props into one object. Comment explains: "Picking another broker changes these values in the same turn that builds the Login dialog. The hidden copy follows afterwards at low priority." `shown = useDeferredValue(liveValues)` — React 18's deferred value ensures background broker updates re-render the hidden copy at low priority without blocking user interactions.

  - **L116–124:** Effect: drops stale copy. If `builtThemeMode !== null` but `!built` (theme mismatch or `available` went false), resets `builtThemeMode` to `null`. This prevents mounting a whole form inside a stale interaction turn.

  - **L126–168:** Main idle-build effect. Guard: exits early if `!available` or `builtThemeMode !== null` (copy already exists). Local `cancelled` flag for cleanup. The `build()` closure: checks `cancelled`, then checks `isStartupBackgroundWorkAllowed()` — if not allowed, re-schedules via `scheduleIdleWork` with rebuild delay. Checks `useUserPreferences.getState().isLoggedIn` — authenticated users never need a pre-built guest demo form pinned in RAM (line 149). Sets `hasBuiltOnceRef.current = true` and updates `builtThemeMode` to current retained theme. The initial `scheduleIdleWork` call uses `DEMO_ACCOUNT_COVER_BUILD_DELAY_MS` (3000ms) for first build, `DEMO_ACCOUNT_COVER_REBUILD_DELAY_MS` (1200ms) for subsequent builds. Cleanup function cancels on unmount/dependency change.

  - **L170–183:** `useLayoutEffect` registers the visual applier with the controller. Only registers when `built` is true. The returned cleanup unregisters. The applier callback uses `layerRef.current?.setNativeProps()` to toggle `pointerEvents` and `style` (opacity) directly on the native view — bypassing React reconciliation for instant frame toggles. Comment: "Registered only while a finished copy exists, so a tap can never reveal an empty layer."

  - **L185–189:** Effect: drops cover on login. If `isLoggedIn` becomes true and a build exists, resets `builtThemeMode` to null (unmounting the preview). This prevents keeping a guest demo form in RAM after the user authenticates.

  - **L191–193:** Effect: memory pressure listener. When memory pressure is detected, drops the built cover (`setBuiltThemeMode(null)`) to free the pre-rendered component tree from memory.

  - **L195–201:** Effect: auth flow subscription. Subscribes to auth flow state changes. If the screen is not `'demo'` (user navigated away, dismissed, or cancelled), hides the cover via `demoAccountLaunchCoverController.hide()`. Comment: "The cover only bridges the gap until the demo dialog is on screen."

  - **L203–252:** JSX return. Outer `<View>` with `pointerEvents="box-none"` and `testID="demo-account-launch-cover-host"`. Inner `<View>` with `ref={layerRef}`, `collapsable={false}`, `pointerEvents="none"`, `accessibilityElementsHidden`, `importantForAccessibility="no-hide-descendants"`, hidden style, and `testID="demo-account-launch-cover"`. Conditionally renders `<DemoAccountPreview>` only when `built` is true. Passes empty strings for user input fields (name, email, phone, password, etc.) and `ignore` for all callbacks. Uses `shown.*` for display data (brokerName, leverage, brokerId, brokerOptions, initialBalance, currency, error, retryMessage, termsUrl, privacyUrl, recoveryUrl). Sets `busy={false}`, `hydrating={false}`, `disabled={false}` — the preview is purely visual.

  - **L255–261:** Styles. `hostRoot`: absolute fill, `elevation: 60`, `zIndex: 60`. Comment explains this is above every retained root host (highest is 50), and the dialog that replaces the cover is a separate native window that always draws over it. `hostLayer`: absolute fill.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This component does not make network calls; it renders pre-existing state.

- **Strengths:**
  - **L52:** The `ignore` no-op eliminates unnecessary re-renders and prevents accidental state mutations on the preview.
  - **L55:** `memo(DemoAccountScreen)` ensures the preview re-renders only on prop changes, not parent re-renders.
  - **L104:** Derived `built` boolean elegantly combines multiple conditions into a single render gate.
  - **L114:** `useDeferredValue` is the correct React 18 primitive for low-priority background updates.
  - **L121–123:** Stale copy detection prevents rendering mismatched content after theme changes.
  - **L138–145:** `isStartupBackgroundWorkAllowed()` check prevents the cover build from competing with critical startup work.
  - **L149:** Reading `useUserPreferences.getState().isLoggedIn` directly (bypassing subscription) avoids unnecessary re-renders for a one-time check inside the idle callback.
  - **L177–182:** `setNativeProps` bypasses React reconciliation entirely for the opacity toggle, achieving sub-frame visual updates.
  - **L195–201:** Auth flow subscription ensures the cover is hidden when the user navigates away from the demo screen.
  - **L191–193:** Memory pressure listener prevents resource leaks on memory-constrained devices.
  - **L209–210:** `accessibilityElementsHidden` and `importantForAccessibility="no-hide-descendants"` ensure screen readers skip the hidden preview entirely.

- **Issues, Bugs & Risks:**
  - **L70–72:** `termsUrl`, `privacyUrl`, `recoveryUrl` typed as `unknown` is unusual for URL fields. If these are actually strings, a stricter type would prevent runtime errors in the preview component. If they're complex objects, the preview might not render them correctly.
  - **L149:** `useUserPreferences.getState().isLoggedIn` is read inside an `useEffect` callback that runs asynchronously (after idle scheduling). There's a potential race: if the user logs in between the idle check and the `build()` execution, the cover could be built for a logged-in user. However, the `builtThemeMode` state update would trigger a re-render that the L185–189 effect would catch.
  - **L216–227:** Passing empty strings (`name=""`, `email=""`, etc.) is safe for a display-only preview, but if `DemoAccountScreen` performs validation or formatting that expects non-empty inputs, it could produce unexpected rendering (e.g., validation error messages visible in the preview).
  - **L238:** `busy={false}` is hardcoded. If the real dialog shows a loading state, the preview might not match the dialog's first frame exactly, defeating the "pixel-identical" goal stated in L80–81.

- **Recommended Changes & Improvements:**
  - Clarify the type of `termsUrl`, `privacyUrl`, `recoveryUrl` — if they're always strings, use `string`; if they're objects, use the actual type.
  - Add a comment documenting the race condition between login state changes and idle build execution, and why it's acceptable (or add an additional guard inside `build()`).
  - Consider whether the preview should show placeholder text instead of empty strings to better match the dialog's initial appearance.

---

## `src/features/auth/demoAccountLaunchCoverController.ts` (Lines 1–166 of 166)

- **Purpose:** Manages the visibility state of the `DemoAccountLaunchCover` component outside of React's state system. It provides an imperative API (`show()`, `hide()`, `releaseAfterPresented()`) that allows native opacity toggles to happen synchronously during a touch event without triggering React re-renders. It also persists the controller singleton on `globalThis` to survive Expo Fast Refresh module re-evaluations during development.

- **Why We Use It:** React state changes are asynchronous and require a full reconciliation cycle. By using an imperative controller with direct `setNativeProps` calls, the cover can be revealed in the exact same frame as the user's tap, eliminating the ~230-340ms delay that would otherwise occur when building the dialog. This controller is the coordination layer between the tap handler and the pre-built visual.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–18:** File header comment. Explains the purpose (instant visibility toggling outside React state), the mechanism (`registerVisualApplier` callback pattern), the failsafe timer (2-second timeout if modal fails), the frame-based release (`scheduleAfterVisualFrames`), and the `globalThis` singleton pattern for Fast Refresh compatibility.

  - **L20:** Import of `scheduleAfterVisualFrames` from `../../utils/afterVisualFrame` — a utility that schedules a callback after a specified number of visual frames (vs. React render frames).

  - **L22–31:** Type definition `DemoAccountLaunchCoverApplier` — a callback function signature `(visible: boolean) => void`. Comment explains the performance measurements (230-340ms per open) and the solution (cover shows identical first frame immediately, dialog appears on top, cover is released).

  - **L34–44:** Type definition `DemoAccountLaunchCoverController` — a frozen readonly object with methods: `isVisible()`, `show()` (returns `false` if no pre-built page exists), `hide()`, `releaseAfterPresented()` (drops cover after modal paints), `registerVisualApplier()` (returns unregister function).

  - **L46–49:** Constants. `DEMO_ACCOUNT_LAUNCH_COVER_FAILSAFE_MS = 2000` — maximum time before auto-hiding if dialog fails to appear. `DEMO_ACCOUNT_LAUNCH_COVER_RELEASE_FRAMES = 2` — number of visual frames to wait before hiding after modal presents. `DEMO_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION = 1` — version for detecting stale global instances.

  - **L51–53:** Factory function `createDemoAccountLaunchCoverController(failsafeMs)`. Creates an isolated instance for testing or reuse. Default failsafe is the exported constant.

  - **L56–59:** Internal mutable state: `applier` (the registered callback or null), `visible` (boolean visibility flag), `failsafeTimer` (timeout handle), `cancelRelease` (cancellation function for frame-based release).

  - **L61–69:** `clearPendingWork()` helper. Clears the failsafe timer if it exists. Calls and nullifies `cancelRelease`. This prevents stale timers/cancellations from firing after state transitions.

  - **L71–81:** `hide()` method. Calls `clearPendingWork()` first. Returns `false` if already hidden (no-op). Sets `visible = false` and calls `applier?.(false)` to toggle native opacity. Returns `true` if it actually hid something.

  - **L83–132:** The returned frozen object (`Object.freeze`) with all controller methods:
    - **L84:** `isVisible()` — returns current visibility state.
    - **L86–99:** `show()` — returns `false` if no applier registered (line 87–89). Clears pending work (line 91). Sets `visible = true` and calls `applier(true)` (lines 92–93). Starts a failsafe timer (lines 94–97) that calls `hide()` after `failsafeMs` if the modal never reports it's shown. Returns `true`.
    - **L102:** `hide` — references the outer `hide` function.
    - **L104–116:** `releaseAfterPresented()` — returns early if not visible or if `cancelRelease` already exists (prevents duplicate frame scheduling). Calls `scheduleAfterVisualFrames` with `DEMO_ACCOUNT_LAUNCH_COVER_RELEASE_FRAMES = 2`. The callback nullifies `cancelRelease` and calls `hide()`. Comment: "The dialog is opaque and already laid out when it reports 'shown'. Two frames later it has certainly painted."
    - **L118–131:** `registerVisualApplier(nextApplier)` — stores the applier and immediately calls it with current visibility state (line 120). Returns an unregister function that checks if `applier` still equals `nextApplier` (line 123 — prevents stale unregister from hiding a newer registration). If valid, calls `hide()` and nullifies `applier`.

  - **L135–138:** Type assertion for `globalThis` to support `__rtx5DemoAccountLaunchCoverController` and `__rtx5DemoAccountLaunchCoverControllerVersion` properties.

  - **L140–149:** Singleton retrieval logic. Checks if an existing controller exists on `globalThis` AND the version matches `DEMO_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION` AND the existing object has a `releaseAfterPresented` function (sanity check for corrupted/stale globals). If all pass, reuses the existing instance. Otherwise, creates a new one via `createDemoAccountLaunchCoverController()`.

  - **L151–152:** Stores the controller (or newly created instance) and version on `globalThis` for Fast Refresh persistence.

  - **L154–165:** Convenience wrapper functions: `showDemoAccountLaunchCover()`, `hideDemoAccountLaunchCover()`, `releaseDemoAccountLaunchCoverAfterPresented()`. These delegate to the shared singleton, providing a simpler API for callers.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure client-side state machine.

- **Strengths:**
  - **L47:** Exported failsafe constant makes the timeout configurable and testable.
  - **L53:** Factory function pattern enables unit testing with isolated instances.
  - **L61–69:** `clearPendingWork()` centralizes cleanup logic, preventing timer leaks.
  - **L87–89:** `show()` returns `false` when no applier exists, allowing callers to fall back gracefully.
  - **L94–97:** Failsafe timer prevents the cover from becoming a permanent touch-blocking overlay if the modal fails to appear.
  - **L105:** Guard against duplicate `releaseAfterPresented` calls prevents frame-scheduling races.
  - **L123:** Identity check (`applier !== nextApplier`) prevents stale unregister functions from hiding a newer registration.
  - **L140–149:** Versioned `globalThis` singleton pattern is robust against Fast Refresh corruption and stale instances from previous module versions.
  - **L120:** Immediately calling `nextApplier(visible)` on registration ensures the applier's native state matches the controller's logical state from the first moment.

- **Issues, Bugs & Risks:**
  - **L94–97:** The failsafe timer calls `hide()` which sets `visible = false`, but if `show()` is called again before the failsafe fires, the new `clearPendingWork()` at line 91 will clear the old timer. This is correct behavior but could be subtle — a race where `show()` → `releaseAfterPresented()` → `show()` again (e.g., rapid tap-tap) could leave the failsafe timer from the second `show()` running indefinitely if `releaseAfterPresented()` is never called for the second instance.
  - **L141:** `existingController` is read once at module evaluation time. If the module is re-evaluated (Fast Refresh), a new `existingController` is captured. The version check at L146 mitigates this, but if two different versions of this module are loaded simultaneously (unlikely but possible in complex dev setups), the last one to evaluate wins.
  - **L135–138:** Using `globalThis` for singleton storage is a development-time convenience but introduces a global mutable state that could conflict with other libraries or future features. The versioning helps but doesn't eliminate the risk of namespace collisions.
  - **L144–149:** The `typeof existingController.releaseAfterPresented === 'function'` check is a runtime safety net, but if the existing controller is corrupted (e.g., partially overwritten), other methods like `show()` or `hide()` might also be missing. The check only validates one method.

- **Recommended Changes & Improvements:**
  - Add a more comprehensive runtime validation check (e.g., verify `show`, `hide`, `registerVisualApplier` are all functions) before reusing an existing global controller.
  - Consider adding a `reset()` method for testing scenarios where multiple controller instances need to be created and destroyed.
  - Document the expected call sequence (`show()` → `releaseAfterPresented()`) explicitly in comments to guide future maintainers.

---

## `src/features/auth/demoAccountPolicy.ts` (Lines 1–34 of 34)

- **Purpose:** Computes broker display properties (name, leverage, account group) for the Demo Account signup form. It resolves values from multiple sources with fallback chains: directory broker name → registered account name → config name, and uses registered account leverage/group when available, falling back to config defaults.

- **Why We Use It:** The Demo Account form needs to display broker information from different sources depending on the user's state. Before signup, it shows public defaults from the broker config. After registration, it uses the actual leverage and account group assigned by the server. This policy function centralizes the fallback logic.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–9:** File header comment. Explains the purpose: computes broker name, leverage (e.g., 1:100), and account group for the Demo Account form. Clarifies the dual-source behavior: "Before signup, it previews the broker's public defaults; after registration succeeds, it uses the actual leverage and account group assigned by the server."

  - **L11:** `const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';` — A safe string extraction helper. Returns trimmed string if input is a string, empty string otherwise. This prevents runtime errors from `null`, `undefined`, or non-string values.

  - **L13–19:** `const positiveLeverage = (value: unknown): number | undefined` — Parses a leverage value. Returns `undefined` if input is not a number or string (line 14). Returns `undefined` for empty/whitespace strings (line 15). Attempts `Number(value)` conversion (line 16). Returns the parsed value only if it's finite and positive (line 18); otherwise `undefined`. This handles both numeric and string-encoded leverage values from different API sources.

  - **L21–33:** Exported function `resolveDemoAccountPolicy(config, directoryBrokerName, registeredAccount?)`. Takes a config object, directory broker name, and optional registered account data. Returns an object with:
    - **L29:** `brokerName` — falls back chain: `directoryBrokerName` → `registeredAccount.broker_name` → `config.broker_name`. Comment explains: "The supported superadmin directory owns the selected broker's display name."
    - **L30:** `leverage` — uses `registeredAccount.leverage` if `registeredAccount` exists, otherwise falls back to `config.default_leverage`. Wrapped in `positiveLeverage()` for validation.
    - **L31:** `group` — uses `registeredAccount.group` if available. Comment on L21 explains: "Public defaults are a preview; only registration supplies the assigned account group."

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - **Implicit contract:** The function expects `config` to potentially contain `broker_name` and `default_leverage` fields. The `registeredAccount` object is expected to have `broker_name`, `leverage`, and `group` fields. These likely come from backend API responses (broker directory API and account registration API).
  - **No explicit URLs** — this is a pure computation function.

- **Strengths:**
  - **L11:** Defensive string handling with `typeof` check and `.trim()` prevents crashes from malformed API data.
  - **L13–19:** Robust leverage parsing handles both numeric and string representations, validates finiteness and positivity, and returns `undefined` for invalid values rather than `NaN` or negative numbers.
  - **L29:** Clear fallback chain for broker name prioritizes the directory (authoritative source) over registered account data over config defaults.
  - **L30:** Ternary logic explicitly chooses between registered account leverage and config leverage based on whether registration has occurred.
  - **L21 comment:** Clearly documents the semantic difference between preview data and registered data.

- **Issues, Bugs & Risks:**
  - **L14:** `typeof value !== 'number' && typeof value !== 'string'` — this allows boolean inputs to fail silently (booleans are not number or string). However, `Number(true)` is `1`, so if a boolean `true` were passed, it would be rejected at L14 but `Number('true')` would return `NaN` at L16. This is actually correct behavior, but the type checking could be more explicit.
  - **L29:** If `directoryBrokerName` is an empty string (after trim), the fallback to `registeredAccount?.broker_name` will be used. This is correct, but it's worth noting that an empty string is falsy in JavaScript, so the `||` operator will skip it.
  - **L30:** If `registeredAccount` exists but `registeredAccount.leverage` is `0` or negative, `positiveLeverage()` will return `undefined`, and the config's `default_leverage` will NOT be used as a fallback. This is intentional (registered data is authoritative), but could be surprising if the server sends invalid leverage data.
  - **L31:** If `registeredAccount` is `undefined`, `group` will be `text(undefined?.group)` which evaluates to `text(undefined)` which returns `''` (empty string). This is correct but implicit.

- **Recommended Changes & Improvements:**
  - Add explicit null checks for `registeredAccount?.leverage` to document the intentional behavior (no fallback to config when registered data is invalid).
  - Consider adding JSDoc comments explaining the expected shape of `config` and `registeredAccount` objects, including field names and types.
  - Add unit tests covering edge cases: empty strings, `null` values, negative leverage, zero leverage, and string-encoded numbers.


---
<!-- chunk:m11-c005 in=9388 out=3837 verified=true -->

## `src/features/auth/DemoAccountScreen.tsx` (Lines 1–431 of 431)

- **Purpose:** This file renders the **Demo Account registration screen** — a comprehensive form for creating a free practice trading account. It collects first/last name, email, phone number with a country dial code picker, master password, password confirmation, and optional investor password. It also displays broker-assigned demo rules (currency, leverage, initial balance), a selectable origin broker, a terms acceptance checkbox, inline legal links, and a registration CTA button. In `preview` mode, it renders a static lightweight duplicate without keyboard listeners, autofill, or picker sheets.

- **Why We Use It:** This is the primary user-facing form for guest/demo account creation in the RTX5 mobile trading terminal. It encapsulates all local form validation, visual password strength feedback, keyboard-aware scroll positioning, and broker/country picker interactions. The parent `GuestFlowHost.tsx` consumes this component and owns the actual network submission and session lifecycle. The `preview` prop enables `DemoAccountLaunchCover` to render a background "instant launch" frame without heavy initialization.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–29:** A comprehensive block comment header. Describes the file's purpose (demo account registration form), how it works (display/validation focus, delegates network to `GuestFlowHost`), and defines domain-specific vocabulary: "demo account," "master password vs. investor password," "leverage," and "ActionSheet." This serves as developer onboarding documentation embedded in the source.

  - **L31–47:** Import statements. `React` core, `useEffect`/`useMemo`/`useRef`/`useState` hooks. From `react-native`: `ActivityIndicator`, `Keyboard`, `KeyboardAvoidingView`, `Linking`, `Platform`, `ScrollView`, `Text`, `TextInput`, `View`, `useWindowDimensions`. Third-party: `Ionicons` (vector icons), `Svg`/`Path` (back arrow icon), `LinearGradient` (gradient button background). App-internal: `FastPressable` (performance-optimized press handling), `useTheme`, `useThemeMode`, `useTranslation`, `makeDemoAccountStyles`, `validateDemoForm` (imported from the API/guest authentication module for client-side form validation rules), `ActionSheet`, `DemoBrokerOption` type, `DEFAULT_PHONE_COUNTRY`/`PHONE_COUNTRIES`/`phoneCountrySearchDetails` (country code data for phone picker), `useAutofillHighlightReset` (hook for managing credential autofill race conditions), `FONT_SIZE`/`FONT_WEIGHT`.

  - **L49–54:** `DEMO_AUTOFILL_FIELDS` is a const tuple `['email', 'password', 'confirmation', 'investorPassword']` — defines which fields are credential fields subject to autofill detection. `DemoAutofillField` is extracted as the union type from the tuple. `Field` is a union type of all form field identifiers used for tracking scroll positions when the keyboard opens.

  - **L58–75:** `Props` type definition. Contains: form values (`name`, `email`, `phone`, `investorPassword`, `password`, `confirmation`), change handlers for each field, broker metadata (`brokerName`, `leverage`, `initialBalance`, `currency`, `explanation`, `error`, `retryMessage`), broker selection (`brokerId`, `brokerOptions`, `onSelectBroker`), state flags (`busy`, `hydrating`, `disabled`), legal URLs (`termsUrl`, `privacyUrl`, `recoveryUrl` — typed as `unknown` for runtime validation), callbacks (`onSubmit`, `onBack`, `onLogin`, `onChangeBroker`), and `preview?: boolean` for display-only mode.

  - **L77–87:** Component export as `DemoAccountScreen(props: Props)`. Sets up theme (`T`), dark mode detection (`isDark`), safe area insets, window dimensions (width, fontScale), translation function (`t`), and `keyboardVisible` state. `styles` is built via `useMemo` depending on `[T, isDark, insets, width, fontScale, keyboardVisible]` — this recomputes responsive styles when theme, viewport, font scale, or keyboard visibility changes.

  - **L89–99:** Password visibility toggles (`showPassword`, `showConfirmation`, `showInvestorPassword`) and refs (`investorPasswordValue`, `passwordValue`, `confirmationValue`) that mirror prop values. The refs are updated directly (`passwordValue.current = props.password`) to capture the latest values immediately, ensuring that rapid autofill followed by a Register tap validates the newest characters rather than stale state snapshots.

  - **L101–112:** State initialization: `firstName` and `lastName` are split from `props.name` using whitespace splitting (`/\s+/`). Refs `firstNameValue` and `lastNameValue` mirror these states and are updated on every render. `termsAccepted` (checkbox state), `formError` (validation error display), `brokerPickerOpen`/`countryPickerOpen` (picker sheet visibility), and `phoneCountry` (selected country for dial code) are all initialized.

  - **L114–125:** `formatSubmittedPhone` helper: trims the number text, returns empty string if empty, returns the text as-is if it starts with `+` (already has a dial code), otherwise prepends the `dialCode`. `phoneNumber` state is initialized from `props.phone`. `phoneValue` ref mirrors `props.phone`. A conditional sync (`if (!phoneNumber && props.phone)`) updates `phoneValue.current` when `phoneNumber` is empty but `props.phone` is set — handles the case where props arrive after initial render.

  - **L126–142:** Refs for scroll management: `scroll` (ScrollView reference), `fieldPositions` (y-positions of each field for scroll-to calculations), `focusedField` (which field currently has focus), `focusTimer` (for debounced scroll animations). `credentialInputRefs` holds refs to credential `TextInput` nodes. `useAutofillHighlightReset` hook is configured with the autofill field list, current values, disabled condition (`props.busy || props.preview || Platform.OS === 'web'`), `enableEmptyShield` for Android non-preview, and a `blurField` callback to programmatically blur fields during autofill races.

  - **L144–152:** `revealFocusedField` scrolls the ScrollView to position the focused field above the keyboard. Uses `Math.max(0, position - offset)` where offset is 232px on Android, 176px on other platforms. A `useEffect` cleanup clears `focusTimer` on unmount to prevent stale timers.

  - **L154–169:** `useEffect` for keyboard listeners: skips if `props.preview` is true (hidden preview should not react to keyboard events). Adds `keyboardDidShow`/`keyboardDidHide` listeners and returns cleanup to remove them. A second `useEffect` responds to `keyboardVisible` changes by scheduling `revealFocusedField` via `requestAnimationFrame` and cancels the animation frame on cleanup.

  - **L171–187:** `requestRegistration` handler: early-returns if `busy`, `disabled`, or `!termsAccepted`. Calls `validateDemoForm` with all form values (using refs for immediate values rather than potentially stale state). If validation fails, sets `formError`; otherwise clears error and calls `props.onSubmit()`.

  - **L189–195:** `focusField` helper: clears any pending focus timer, sets the current focused field, calls `revealFocusedField` immediately, then schedules another reveal after a platform-specific delay (260ms on Android, 80ms otherwise) to account for keyboard slide animation.

  - **L197–201:** `legalUrl` helper: validates that URLs are strings starting with `https://` — this is a security measure to only allow secure HTTPS links for legal documents. Applied to `termsUrl`, `privacyUrl`, `recoveryUrl`. `disabled` flag combines `busy`, `disabled`, and `!termsAccepted`.

  - **L203–210:** `brokerActions` memo: maps `props.brokerOptions` into action sheet items with label, selected state, disabled state (if no `server`), subtitle for missing server, and an `onPress` handler that closes the picker and calls `onSelectBroker`. Falls back to a single disabled "Broker list unavailable" item if options are empty.

  - **L212–236:** `phoneNumberRef` mirrors `phoneNumber` state to avoid rebuilding 250+ country action items on every keystroke. `countryActions` memo: builds country picker items from `PHONE_COUNTRIES`, skipping entirely in preview mode. Each item has key, localized label with flag emoji, search details, selected state, disabled state, and an `onPress` that sets the phone country, formats the submitted phone number, and propagates the change.

  - **L238–239:** `iconColor` and `accentColor` derived from theme: uses `T.textSub`/`T.textMuted` for icons and `T.accent`/`T.trading.buy.primary` for accents depending on dark mode.

  - **L241–326:** `field` helper function: renders a labeled form input row. Determines visibility toggle state based on field key (`investorPassword`/`confirmation`/default `showPassword`). Computes password strength on a 4-point scale (length≥8, letters, digits, special symbols). Determines strength color: `#64748B` (none), `#22C55E` (valid/green), `#F59E0B` (≥2 weak/orange), `#EF4444` (red). Renders the input with autofill reset logic (field shielding, fallback caret), `onChangeText` that updates refs immediately for credential fields, `onFocus`/`onBlur` for autofill field tracking, platform-specific keyboard settings (`email-address` for email), `textContentType`, `autoComplete`, `selectionColor`, `cursorColor`, `underlineColorAndroid`. Renders an eye toggle button for secure fields. Renders a 4-bar strength meter with color coding for password fields.

  - **L328–338:** `legalLink` helper: renders a tappable text link with `accessibilityRole="link"`, opens URL via `Linking.openURL` on press. `policyField` helper: renders read-only broker policy fields (Currency, Leverage, Initial Balance) with labels, icons, and values. Uses `halfColumn` style when paired.

  - **L340–429:** Main render return: `View` with `pointerEvents="none"` in preview mode. Header row with back button (using inline SVG arrow), "Demo Account" title, right spacer. `KeyboardAvoidingView` with iOS `padding`/other `height` behavior. `ScrollView` with `keyboardShouldPersistTaps="always"`, platform-specific `canCancelContentTouches` and `keyboardDismissMode`. Form container with: optional explanation text, firstName/lastName/email fields via `field()` helper, phone row with country code picker button (opens country ActionSheet), master/confirmation/investor password fields, policy fields (currency, leverage, initial balance in two-column or full-width layout), origin broker picker (opens broker ActionSheet), terms checkbox row with legal links, inline error/alert display, retry message, Register CTA button with gradient background and loading state, login prompt (shown when not busy and has error), and recovery link. Conditional rendering of ActionSheets for broker picker and country picker (skipped in preview mode).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice — the component delegates submission to `props.onSubmit()` which is handled by `GuestFlowHost.tsx`. Legal URLs (`termsUrl`, `privacyUrl`, `recoveryUrl`) are passed as props and validated at runtime to be HTTPS strings, but their values are not hardcoded here.

- **Strengths:**
  - **L87:** Comprehensive `useMemo` dependency array for styles ensures correct recomputation on all relevant changes without over-rendering.
  - **L94–99, 104–107:** Ref mirroring pattern for password/name fields solves a real React race condition where rapid autofill + tap could validate stale state.
  - **L139:** Correctly disables autofill reset logic on web platform (`Platform.OS === 'web'`).
  - **L198:** HTTPS-only validation for legal URLs prevents injection of non-secure or `javascript:` protocol URLs.
  - **L204–210:** Graceful fallback when `brokerOptions` is empty.
  - **L214–215:** `phoneNumberRef` prevents 500+ country action rebuilds per keystroke — significant performance optimization.
  - **L300:** `editable={!props.busy && !props.preview}` prevents edits during submission or in preview mode.
  - **L309:** `spellCheck={false}`, `disableFullscreenUI` prevent unwanted text manipulation on credential fields.
  - **L344:** `pointerEvents="none"` in preview mode prevents any interaction with the background copy.
  - **L408:** `accessibilityRole="alert"` with `accessibilityLiveRegion="polite"` ensures screen readers announce error messages.

- **Issues, Bugs & Risks:**
  - **L102–103:** Name splitting with `/\s+/` on a single-word name results in `firstName` having the full name and `lastName` as `''`. The `slice(1).join(' ')` on a single-element array returns `''` — this is correct behavior but may produce unexpected results if `props.name` is intentionally a single token (e.g., company names). No explicit handling for edge cases like names with more than 2 words beyond the first/last split.
  - **L123–125:** The conditional `if (!phoneNumber && props.phone)` only syncs `phoneValue.current` when `phoneNumber` is falsy. If `phoneNumber` is a non-empty string but differs from `props.phone`, the ref won't be updated — this could cause inconsistency if props change externally.
  - **L131–142:** `useAutofillHighlightReset` is called unconditionally but its behavior depends on `disabled` prop. If `disabled` changes from `true` to `false` dynamically, the hook may need to re-initialize — verify the hook handles this correctly.
  - **L148:** Hardcoded scroll offsets (232, 176) may not account for all device sizes, font scales, or accessibility settings (e.g., Dynamic Type on iOS). This could cause the focused field to be partially hidden on larger fonts.
  - **L220–236:** `countryActions` depends on `phoneCountry.code` in its dependency array, meaning it rebuilds whenever the selected country changes. With potentially 250+ countries, this rebuild is expensive. The comment at L212–213 acknowledges this but the mitigation (ref) only covers `phoneNumber`, not the country list rebuild itself.
  - **L263:** Password strength scoring doesn't account for Unicode characters that might be valid in passwords but don't match `[A-Za-z]` or `[0-9]` — international characters would reduce the strength score unfairly.
  - **L300:** `importantForAutofill={props.preview ? 'no' : undefined}` — on iOS, `undefined` may not be the most permissive value; consider explicitly setting `'yes'` for non-preview mode if iOS autofill is desired.
  - **L408:** Error display uses `props.error || formError` — if both exist, only `props.error` is shown. The `formError` from local validation would be hidden by a server error, which could confuse users about what went wrong.

- **Recommended Changes & Improvements:**
  1. **L102–103:** Add explicit handling for single-word names: if `props.name` has no space, treat the whole string as `firstName` with empty `lastName`, or document this behavior explicitly.
  2. **L123–125:** Change to unconditional sync `phoneValue.current = props.phone` when `phoneNumber !== props.phone` to handle external prop changes consistently.
  3. **L148:** Consider using measured layout offsets or dynamic offsets based on actual keyboard height rather than hardcoded pixel values.
  4. **L263:** Extend password strength regex to include Unicode letter ranges for internationalized password support, or document the limitation.
  5. **L220–236:** Consider memoizing `countryActions` more aggressively by separating the selected-state computation from the base action list, so only the selection changes trigger a re-render rather than rebuilding all 250+ items.
  6. **L408:** Consider showing both errors with priority ordering, or display `formError` first and `props.error` second to give users the most actionable information.
  7. **General:** Add `React.memo` wrapper or `PureComponent` pattern if the parent re-renders frequently without prop changes, to avoid unnecessary re-renders of this complex form.


---
<!-- chunk:m11-c006 in=5708 out=5051 verified=true -->

## `src/features/auth/demoAccountStyles.ts` (Lines 1–384 of 384)

- **Purpose:** This file exports a factory function `makeDemoAccountStyles()` that produces a complete React Native `StyleSheet` for the `DemoAccountScreen`. It handles light/dark theme adaptation, safe-area insets, responsive layout (narrow screens and large font scales), keyboard-aware bottom padding, and visual styling for form inputs, password strength indicators, legal checkbox, and the registration CTA button.

- **Why We Use It:** Extracting styles into a dedicated factory function allows the `DemoAccountScreen` component to remain declarative and focused on logic, while centralizing all visual decisions in one place. The factory pattern accepts theme tokens, safe-area insets, screen dimensions, and keyboard visibility as parameters, making the styles fully responsive and theme-aware without hard-coded values. This is consumed directly by `DemoAccountScreen.tsx` and any other component that renders the demo account registration form.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** File header comment block. Explains the file's purpose: building the React Native style sheet for `DemoAccountScreen.tsx`, adapting to light/dark themes, safe-area insets, narrow screens, large font scales, and keyboard-open bottom scroll padding.
  - **L12–15:** Imports. `Platform` and `StyleSheet` from `react-native` for platform detection and style creation. `EdgeInsets` type from `react-native-safe-area-context` for inset calculations. `ThemeColors` type from `../../ui/theme/useTheme` for theme token access. `FONT_SIZE` and `FONT_WEIGHT` from `../../ui/theme/typography` for consistent typography tokens.
  - **L17–18:** Function signature: `makeDemoAccountStyles(T: ThemeColors, isDark: boolean, insets: EdgeInsets, width: number, fontScale: number, keyboardVisible = false)`. Parameters provide all necessary context for dynamic style computation. The comment preserves the previous screen's chrome, fields, and blue action button.
  - **L19–20:** Comment explains the derivation logic for surface tokens, keyboard clearance, and column stacking behavior.
  - **L21:** `pageBg` — dark theme uses `T.bg`, light theme uses `#F2F4F8` (light blue-gray background).
  - **L22:** `surface` — dark theme uses `T.glass2`, light theme uses `#FFFFFF` (white card surface).
  - **L23:** `raisedSurface` — dark theme uses `T.glass1`, light theme uses `rgba(15,23,42,0.04)` (subtle raised appearance).
  - **L24:** `border` — dark theme uses `T.border`, light theme uses `#DFE7F1` (light gray border).
  - **L25:** `divider` — dark theme uses `T.borderSubtle`, light theme uses `rgba(15,23,42,0.07)` (subtle divider line).
  - **L26:** `heroTitleColor` — dark theme uses `#FFFFFF`, light theme uses `T.text` for hero title.
  - **L27:** `fieldText` — uses `T.text` for input field text color (consistent across themes).
  - **L28:** `mutedText` — uses `T.textMuted` for secondary/muted text.
  - **L29:** `primaryBlue` — dark theme uses `T.accent`, light theme uses `T.trading.buy.primary` (trading buy green/blue).
  - **L30:** `secondaryText` — uses `T.textSub` for secondary text.
  - **L31:** `actionTintBg` — dark theme uses `T.glass1`, light theme uses `rgba(37,99,235,0.08)` (subtle blue tint for checkbox background).
  - **L32:** `REGISTER_KEYBOARD_BOTTOM_PADDING` — Android uses 220px, iOS uses 120px. Platform-specific bottom padding when keyboard is visible to prevent input fields from being obscured.
  - **L33:** `singleColumn` — boolean flag: true when effective width (after subtracting insets) is less than 360px OR font scale exceeds 1.3. Controls whether paired fields stack vertically.
  - **L35:** `StyleSheet.create({...})` begins the style sheet definition.
  - **L37–43:** `bg` style — full-screen container with dynamic `pageBg` color, `paddingTop`, `paddingLeft`, and `paddingRight` from safe-area insets. Ensures content doesn't overlap notches or status bars.
  - **L45–47:** `container` style — flex container for internal layout.
  - **L49–51:** `scrollViewport` style — flex container for the scrollable area within the screen.
  - **L53–63:** `headerRow` style — horizontal header with `pageBg` background, bottom border using `divider`, fixed height padding, and `zIndex: 10` for proper layering.
  - **L65–73:** `headerBackButton` style — 44×44 touch target with centered alignment, no padding, and `flexShrink: 0` to maintain fixed size.
  - **L75–84:** `headerTitle` style — uses `T.text` color, `FONT_SIZE.titleSm`, medium font weight, centered text alignment, and horizontal padding.
  - **L86–90:** `headerRightSpacer` style — 44×44 fixed-size spacer with `flexShrink: 0` to balance the header layout (opposite side of back button).
  - **L92:** Comment separates scroll body and form wrapper styles.
  - **L93–96:** `scrollContent` style — dynamic `paddingBottom` that increases when keyboard is visible (220px on Android, 120px on iOS) plus `insets.bottom`, otherwise just 12px. Prevents content from being hidden behind keyboard.
  - **L98–104:** `formContainer` style — relative positioning, dynamic horizontal padding (16px for narrow screens, 24px otherwise), full width with 760px max-width, centered.
  - **L106–108:** `inputRow` style — bottom margin of 11px for spacing between input rows.
  - **L110–113:** `inputRowIcon` style — 22px width, centered text alignment for icons within input rows.
  - **L115–122:** `inputLabel` style — uses `heroTitleColor`, `FONT_SIZE.base`, medium weight, bottom margin of 6px.
  - **L124–129:** `inputOptionalLabel` style — uses `secondaryText`, `FONT_SIZE.md`, regular weight for optional field labels.
  - **L131–141:** `inputShell` style — minimum height 48px, horizontal flex with 8px gap, border with `border` color, `surface` background, rounded corners (8px radius). This is the container wrapper for input fields.
  - **L143:** Comment separates phone country-code trigger styles.
  - **L144–155:** `phoneCodeButton` style — minimum 54×36px, horizontal flex with center alignment, subtle raised surface background (`raisedSurface`), rounded corners (7px radius). Used for country code picker button.
  - **L157–162:** `phoneCodeText` style — uses `fieldText`, `FONT_SIZE.base`, medium weight, no font padding (Android optimization).
  - **L164–168:** `phoneCodeDivider` style — 1px wide, 28px tall vertical divider line using `border` color.
  - **L170–175:** `twoColumnRow` style — dynamic flex direction based on `singleColumn` flag (row or column), 8px gap, flex-start alignment, 11px bottom margin.
  - **L177–181:** `halfColumn` style — flex value is conditional (`undefined` in single column, `1` in multi-column), stretch alignment, zero minimum width to prevent overflow.
  - **L183–193:** `selectShell` style — minimum height 48px, horizontal flex with 8px gap, border, surface background, rounded corners. Same visual treatment as `inputShell` but for select/dropdown fields.
  - **L195–201:** `selectValue` style — flex: 1, `fieldText` color, `FONT_SIZE.base`, medium weight, no font padding.
  - **L203:** Comment separates input field typography, password eye toggle, and strength meter styles.
  - **L204–223:** `input` style — flex: 1, minimum width 0, `fieldText` color, `FONT_SIZE.xl`, regular weight, zero padding/margin, dynamic height based on font scale (`Math.max(44, Math.ceil(22 * fontScale + 16))`), transparent background, no border/shadow, center-aligned text, no font padding.
  - **L225–232:** `eyeIconBtn` style — 30×30px circular button (15px border radius), centered alignment, transparent background. Used for password visibility toggle.
  - **L234–240:** `passwordStrengthRow` style — horizontal flex with 4px gap, 168px fixed width, top/bottom margins for spacing.
  - **L242–247:** `passwordStrengthBar` style — flex: 1, 4px height, 2px border radius, background color adapts to theme (`isDark ? divider : 'rgba(100,116,139,0.42)'`).
  - **L249–254:** `passwordStrengthText` style — `mutedText` color, `FONT_SIZE.sm`, 16px line height, regular weight.
  - **L256:** Comment separates legal terms checkbox, gradient register CTA, and status banner styles.
  - **L257–263:** `termsRow` style — horizontal flex, flex-start alignment, 10px gap, top/bottom margins for spacing.
  - **L265–274:** `checkbox` style — 22×22px with 5px border radius, centered alignment, border using `primaryBlue`, background using `actionTintBg` (subtle blue tint).
  - **L276–278:** `checkboxChecked` style — background color set to `primaryBlue` for checked state.
  - **L280–286:** `termsText` style — flex: 1, `secondaryText` color, `FONT_SIZE.base`, 20px line height, regular weight.
  - **L288–291:** `linkText` style — `primaryBlue` color, `FONT_WEIGHT.uiSemibold` for clickable links within terms.
  - **L293–307:** `registerBtn` style — horizontal flex, centered alignment, `primaryBlue` background, 54px minimum height, 8px border radius, shadow with `primaryBlue` color at 0.28 opacity, 14px blur radius, 8px vertical offset, elevation 6 for Android shadow.
  - **L309–319:** `registerGradient` style — flex: 1, 54px minimum height, stretch alignment, horizontal flex with 12px gap, centered content, 18px horizontal and 14px vertical padding.
  - **L321–324:** `registerBtnPressed` style — 0.85 opacity, 0.98 scale transform for press feedback.
  - **L326–330:** `registerBtnDisabled` style — 0.55 opacity, zero shadow opacity and elevation for disabled state.
  - **L332–339:** `registerBtnText` style — flexShrink: 1, centered text, white color, `FONT_SIZE.xl`, semibold weight, zero letter spacing.
  - **L341–345:** `loginPromptContainer` style — horizontal flex, centered justification, 24px top margin for login prompt below register button.
  - **L347–350:** `loginPromptText` style — `T.textSub` color, `FONT_SIZE.base` for "Already have an account? Login" text.
  - **L352–356:** `loginLinkText` style — `T.accent` color, `FONT_SIZE.base`, `FONT_WEIGHT.uiSemibold` for clickable login link.
  - **L358–369:** `inlineStatus` style — horizontal flex, centered alignment, 10px gap, 12px bottom margin, 14px horizontal padding, 12px vertical padding, 16px border radius, border and background colors adapt to theme (`isDark` variants use dark colors, light variants use blue-tinted colors).
  - **L371–374:** `inlineStatusError` style — error variant with red border (`rgba(239,68,68,0.32)` dark, `rgba(239,68,68,0.22)` light) and red background tint (`rgba(239,68,68,0.10)` dark, `rgba(239,68,68,0.06)` light).
  - **L376–381:** `inlineStatusText` style — `T.textSub` color, `FONT_SIZE.xs`, 15px line height, 2px top margin for status message text.
  - **L382–384:** Closing of `StyleSheet.create()` and function.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure styling module with no API calls or network logic.

- **Strengths:**
  - L18: Comprehensive parameter signature allows full contextual control over style generation.
  - L32: Platform-specific keyboard padding (Android 220px vs iOS 120px) demonstrates thoughtful cross-platform handling.
  - L33: Dual-condition responsive layout (width < 360px OR fontScale > 1.3) handles both narrow screens and accessibility font scaling.
  - L94: Dynamic bottom padding based on keyboard visibility prevents content occlusion.
  - L100: Conditional padding based on screen width ensures optimal use of space.
  - L171, L178: Consistent use of `singleColumn` flag for responsive column layout.
  - L213: Font-scale-aware height calculation (`Math.max(44, Math.ceil(22 * fontScale + 16))`) ensures inputs remain accessible with large system fonts.
  - L246: Theme-aware password strength bar background color.
  - L367-368, L372-373: Proper theme adaptation for status banners with distinct error states.

- **Issues, Bugs & Risks:**
  - L32: Hard-coded magic numbers (220, 120) for keyboard padding may not account for all device variations or future OS changes. Consider extracting to constants or theme tokens.
  - L33: The 360px threshold for single-column layout is a magic number without documentation on why this specific value was chosen.
  - L237: Fixed 168px width for `passwordStrengthRow` may not scale well with very large font sizes or narrow screens. Consider using percentage or flex-based width.
  - L246: Uses `isDark` directly in style definition rather than accepting it as a pre-computed variable, creating inconsistency with other styles that use derived variables like `divider`.
  - L367-368: Uses inline conditional expressions for `borderColor` and `backgroundColor` rather than derived variables, reducing consistency with the pattern established at L21-31.

- **Recommended Changes & Improvements:**
  - Extract magic numbers (220, 120, 360, 168) into named constants at the top of the function or in a separate constants file.
  - Add JSDoc comments explaining the rationale behind specific thresholds and values.
  - Refactor L246 to use the pre-computed `divider` variable for consistency: `backgroundColor: isDark ? divider : 'rgba(100,116,139,0.42)'` already uses `divider` for dark mode but then uses a raw color for light mode—consider deriving a `strengthBarBg` variable.
  - Refactor L367-368 to use derived variables for consistency: create `statusBorderColor` and `statusBackgroundColor` variables in the L21-31 block.
  - Add TypeScript strict null checks for all parameter values to prevent runtime errors.

---

## `src/features/auth/demoBrokerOptions.ts` (Lines 1–23 of 23)

- **Purpose:** This file defines a type and factory function for converting broker directory API responses into selectable broker options for the Demo Account form's "Origin broker" dropdown. It maps the raw `BrokerDirectoryResult` into a readonly array of `DemoBrokerOption` objects, each containing a broker ID, display name, and optionally the validated server connection record.

- **Why We Use It:** The broker dropdown needs a clean, typed list of selectable options derived from the backend's broker directory response. This abstraction separates the data transformation logic from the UI component, making it testable and reusable. The `Readonly` type ensures immutability, preventing accidental mutation of broker options. The function handles missing directory data gracefully with optional chaining and fallback to empty arrays.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** File header comment block. Explains the file's purpose: converting broker directory response into selectable broker choices for the Demo Account form's "Origin broker" dropdown. Each entry carries broker ID, display name, and validated server connection record when reachable.
  - **L11:** Import type `BrokerDirectoryResult` and `ValidatedBrokerServer` from `../../api/broker`. These types define the shape of the broker directory API response.
  - **L13:** Export type `DemoBrokerOption` defined as `Readonly<{ brokerId: string; name: string; server?: ValidatedBrokerServer }>`. The `Readonly` wrapper prevents mutation. The optional `server` field indicates whether a validated server connection exists for this broker.
  - **L15:** Comment explains the mapping logic: "Primary response names determine membership; validated endpoints determine availability."
  - **L16:** Function signature: `getDemoBrokerOptions(directory?: BrokerDirectoryResult): readonly DemoBrokerOption[]`. Accepts optional directory result, returns readonly array of broker options.
  - **L17:** Uses optional chaining `directory?.reportedBrokers ?? []` to safely handle missing directory data. Maps over `reportedBrokers` array to create option objects.
  - **L18:** Maps `identity.brokerId` to `brokerId` field.
  - **L19:** Maps `identity.brokerName` to `name` field.
  - **L20:** Uses `directory?.primarySelectableServers?.find()` to locate the validated server for each broker. The `find` callback compares `server.broker_id` with `identity.brokerId`. This establishes the relationship between brokers and their validated server endpoints.
  - **L21:** Closing of the map function.
  - **L22:** Closing brace of the function.
  - **L23:** Empty line (end of file).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. However, this file consumes `BrokerDirectoryResult` from `../../api/broker`, which implies a backend endpoint exists that returns broker directory data with `reportedBrokers` and `primarySelectableServers` fields. The `ValidatedBrokerServer` type suggests additional validation logic exists elsewhere in the API layer.

- **Strengths:**
  - L13: `Readonly` type ensures immutability of broker options, preventing accidental mutations.
  - L16: Optional parameter `directory?:` allows the function to be called safely even when directory data is unavailable.
  - L17: Optional chaining with nullish coalescing (`directory?.reportedBrokers ?? []`) provides graceful fallback to empty array.
  - L20: Uses `find()` to locate validated servers, which is more efficient than nested loops.
  - L13, L16: Clear return type annotations (`readonly DemoBrokerOption[]`) improve TypeScript type safety.

- **Issues, Bugs & Risks:**
  - L20: The `find()` operation may return `undefined` if no matching server is found, which is correctly handled by the optional `server?` field. However, there's no logging or warning when a broker has no validated server, which could make debugging difficult.
  - L20: The `find()` callback compares `server.broker_id` (snake_case) with `identity.brokerId` (camelCase), suggesting inconsistent naming conventions between the API response and the internal types. This could cause bugs if the naming convention changes.
  - L17: No validation that `reportedBrokers` is actually an array before mapping. If the API returns malformed data, this could cause runtime errors.
  - L20: No validation that `primarySelectableServers` is an array before calling `find()`. Same risk as above.

- **Recommended Changes & Improvements:**
  - Add logging or warning when a broker has no validated server: `if (!server) console.warn('No validated server for broker:', identity.brokerId)`.
  - Add runtime validation for `reportedBrokers` and `primarySelectableServers` being arrays before mapping/finding.
  - Consider adding a comment explaining the naming convention mismatch (`broker_id` vs `brokerId`) and whether this is intentional or needs normalization.
  - Add unit tests covering edge cases: empty directory, missing `reportedBrokers`, missing `primarySelectableServers`, brokers without matching servers.
  - Consider making the function more defensive by checking array existence: `if (!Array.isArray(directory?.reportedBrokers)) return []`.


---
<!-- chunk:m11-c007 in=9637 out=4797 verified=true -->

## `src/features/auth/GuestFlowHost.tsx` (Lines 1–487 of 827)

- **Purpose:** Central modal host and orchestration brain for guest browsing, broker selection, login, and demo account registration in the RTX5 mobile trading terminal. It owns one shared full-screen `Modal` that switches between the broker picker, trading-account-required choice sheet, login form, and demo signup form. It also handles guest broker auto-selection at startup, credential pre-fill, rate-limit retry countdowns, and trade-intent handoff after authentication.

- **Why We Use It:** This component sits near the root of the app and serves as the single source of truth for the authentication dialog lifecycle. By centralizing all auth-related state and side effects in one host, the codebase avoids duplicated modal logic, prevents race conditions between broker switching and form submission, and ensures sensitive credentials are wiped when the flow resets. Consumers include the main navigation stack (which opens the auth flow), the broker directory, the session coordinator, and the bootstrap/hydration pipeline.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–34:** Header comment block. Describes the file's role as the central "brain" for guest/broker/login/demo flows. Documents key responsibilities: startup guest broker auto-connection, broker configuration fetching, authentication & session commit, and trade intent handoff. Defines domain terminology: "Public broker context" (unauthenticated market quote endpoints), "Hydration" (`bootstrapApp` fetching user profile/balances/rules), "Cache namespace" (unique broker+session key preventing cross-account data leaks), and "Launch cover" (pre-rendered snapshot shown while native Modal mounts).

  - **L36–37:** React core imports (`useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`, `useSyncExternalStore`) and React Native imports (`Keyboard`, `Modal`). `useSyncExternalStore` is used for external state subscriptions (auth flow, broker context), while standard `useState` handles local component state.

  - **L38:** `GUEST_MODAL_ORIENTATIONS` constant array defining all supported orientation modes for the guest modal: `'portrait'`, `'portrait-upside-down'`, `'landscape'`, `'landscape-left'`, `'landscape-right'`. This ensures the modal renders correctly across device rotations on iOS.

  - **L39–77:** Import block for internal modules: `SafeAreaProvider` from safe-area-context, `router`/`usePathname` from expo-router, broker directory query hook, user preferences store, theme hook, public broker context state management (create/subscribe/publicBrokerFetch), active broker session capture, auth flow state machine (get/subscribe/dismiss/show/begin/cancel/beginAuthSubmission/isAuthAttemptCurrent/setAuthProgress/completeAuthenticatedLogin/completeAuthenticatedFlow/retainAuthEntryHandoff/openAuthFlow/completeDeferredAuthEntry), guest authentication API (authenticateGuest/demoRegistrationBody/GuestAuthError/loginRequestBody/isDemoRegistrationEnabled), broker session coordinator (authorizeBrokerSessionCommit/cancelBrokerSessionCommitAuthorization/commitBrokerSession/logoutBrokerSession), legacy credential cleanup, guest broker selection service, bootstrapApp hydration, trading access acceptance, public market catalog API, market symbol extraction/normalization, and UI components (DemoAccountScreen, DemoAccountLaunchCover, LoginAccountLaunchCover, GuestBrokerPicker, ActionSheet). Also imports utility functions: `toBrokerServiceRoot`, `scheduleAuthRetryCountdown`, `scheduleAfterVisualFrame`, `resolveDemoAccountPolicy`, `getDemoBrokerOptions`, `resolveStartupGuestBroker`, `hideBrokersLaunch`.

  - **L79–88:** `scheduleGuestAuthKeyboardDismiss` function. Comment explains it dismisses the keyboard on the next visual frame so the POST /auth/login network request starts on Frame 0 instead of stalling behind UIKit's keyboard animation. Implementation: wraps `Keyboard.dismiss()` in `globalThis.requestAnimationFrame` if available, otherwise falls back to `setTimeout(dismissKeyboard, 0)`. This optimizes iOS login latency by coordinating keyboard dismissal with the render pipeline.

  - **L90–98:** `useImmediateField<T>` custom hook. Comment explains native text/autofill events update this ref before React commits a render, so an immediate Login tap submits the latest value on its first attempt. Returns a tuple `[value, setValue, current]`. `setValue` updates both the ref (`current.current`) and React state simultaneously, bypassing the typical React render delay for critical form inputs like identity/password that may be autofilled by the OS.

  - **L100–105:** `releaseLaunchCoversAfterPresented` function. Comment explains whichever pre-built launch copy stood in for the dialog is released once the dialog itself is on screen. Calls `releaseDemoAccountLaunchCoverAfterPresented()` and `releaseLoginAccountLaunchCoverAfterPresented()` to clean up placeholder UI.

  - **L107–109:** `GuestFlowHost` component declaration. Comment identifies it as the main root host component coordinating guest broker selection, login, demo signup, and the shared full-screen authentication dialog.

  - **L110–113:** Theme hook (`useTheme()`), pathname (`usePathname()`), and `previousPath` ref initialized to current pathname. Tracks navigation changes to detect when the user navigates away from auth-related screens.

  - **L114–126:** Comment describes subscribing to shared auth flow state, active public broker endpoints, and broker directory. `flow` uses `useSyncExternalStore` to subscribe to `subscribeAuthFlow`/`getAuthFlowState`. `context` subscribes to `subscribePublicBrokerContext`/`getPublicBrokerContext`. `brokerId` and `isLoggedIn` read from user preferences store. `brokerPickerVisible` is local state for the broker picker sheet. `busy` is true when flow.screen is 'submitting' or 'hydrating'. `visible` is true when flow.screen is not 'guest' or 'ready'. `directoryNeeded` determines if broker directory fetch is required. `directory` calls `useBrokerDirectory(directoryNeeded)`. `demoBrokerOptions` memoizes demo broker options from directory data. `selectedDemoBroker` finds the broker matching `flow.context?.brokerId`.

  - **L127–150:** Comment describes form inputs backed by immediate refs for instant autofill, broker config, error messages, rate-limit retry timer, and broker-picker sheet visibility. Multiple `useImmediateField` calls for: `name`, `identity`, `phone`, `password`, `confirmation`, `investorPassword`, `remember`. `brokerConfig` state holds fetched broker configuration. `config` is derived from `brokerConfig` only if its context matches current context (prevents stale config). `registeredAccount` tracks demo registration attempt. `localError` stores error messages. `brokerPickerRequest` ref tracks request count for deduplication. `pickerRequest` reads current request count. `startupBrokerSelectionAttempted` prevents repeated startup broker selection. `failedGuestBrokersRef` tracks failed broker IDs for fallback logic. `retryAt`/`now` track rate-limit countdown timestamps. `rateForm` tracks which form (login/demo) hit the rate limit. `ambiguous` flags ambiguous demo states. `userEditedIdentityRef`/`userEditedPasswordRef` track if user manually edited fields. `autoFilledLoginRef` tracks auto-filled login values. `loginVariant` ref tracks whether variant is 'login' or 'broker', updated based on flow.screen transitions at L149–150.

  - **L152–155:** Comment describes tracking the in-flight login attempt and any session commit started by this dialog. `authorization` ref holds the `BrokerSessionCommitAuthorization` token. `committedNamespace` ref tracks the committed session's cache namespace. `submitting` ref holds the current submission attempt number.

  - **L157–175:** `useEffect` subscribes to auth flow changes. Comment explains whenever the auth flow resets back to guest, wipe all sensitive form inputs and cancel any unfinished session commit authorization. On every auth flow change, if screen is not 'guest', return early. Otherwise: increment `brokerPickerRequest`, hide broker picker, cancel authorization, clear authorization/committedNamespace/submitting refs, reset `userEditedIdentityRef`/`userEditedPasswordRef`, clear `autoFilledLoginRef`, call setters to clear all form fields (`setName`, `setIdentity`, `setPhone`, `setPassword`, `setConfirmation`, `setInvestorPassword`, `setRemember`, `setLocalError`, `setAmbiguous`, `setRegisteredAccount`). Dependency array includes all setter functions to ensure proper cleanup.

  - **L177–178:** Cleanup effect on unmount. Comment explains clean up any pending authorization or open auth flow if the root host unmounts. Increments `brokerPickerRequest`, cancels authorization, dismisses auth flow.

  - **L180–194:** `useEffect` for pathname changes. Comment explains close the broker picker on navigation and cancel abandoned login flows if the user navigates away to an unrelated screen. Tracks previous pathname, increments `brokerPickerRequest` and hides picker on path change. Checks `completeDeferredAuthEntry(pathname)` for owned handoff. Returns early if previous===pathname or flow.screen is 'guest'/'ready'. Comment at L188–189 explains child entry effects can open the dialog before this route effect runs, so owned handoff is preserved via `retainAuthEntryHandoff(pathname)`. Otherwise dismisses auth flow, cancels authorization, and if committed namespace matches active session, calls `logoutBrokerSession()`.

  - **L196–245:** `useEffect` reconciling active public broker context against latest broker directory. Comment explains auto-selecting a working startup guest feed on initial launch if none is set. Returns early if no directory data. Captures active broker session. Computes `targetBrokerId` from context or brokerId preference. Detects auto-selected dead guest broker (not logged in, not visible, brokerId is 'achiever' or in failedGuestBrokersRef). Filters candidates based on targetBrokerId. Selects matching candidate by apiBase or falls back to first candidate or startup guest broker. If no selected broker: clears context, attempts startup broker selection if conditions met (not logged in, picker not visible, not on select-broker screen, not already attempted). Calls `selectGuestBroker` with error handling. If selected: creates verified `PublicBrokerContext`, marks startup as attempted, checks if context matches current context (all fields: brokerId, configVersion, apiBase, extendedApiBase, feedWsBase, feedBrokerId, feedStatusUrl, endpoints.tradeWsBase, endpoints.servicesDomain), returns early if identical. Otherwise sets new public broker context. Error handling sets context to null and sets local error message.

  - **L247–258:** `useEffect` clearing stale broker config and sensitive form inputs when switching to another broker. Comment explains keeping typed login credentials if the user stayed on the same login broker. Computes `shouldFetchBrokerConfig` based on context existence. Checks if current flow is login screen with login form and matching context. Clears brokerConfig, registeredAccount, confirmation, retryAt, ambiguous, investorPassword. Conditionally clears password/name/identity/phone if retainLoginFields is false. Clears localError if context exists.

  - **L260–314:** `useEffect` fetching selected broker's public configuration. Comment explains fetching legal URLs, demo signup toggle, and default demo currency/leverage/balance, merging demo-groups on local TCP setups. Returns early if no context or shouldFetchBrokerConfig is false. Creates AbortController. Detects local TCP (`127.0.0.1:18404`). For non-local: fetches `/broker/config?broker_id=...` via `publicBrokerFetch`, validates response.ok, parses JSON, sets brokerConfig if context is current. Returns abort cleanup. For local TCP: uses `Promise.allSettled` to fetch both `/broker/config` and `/api/v1/public/demo-groups` endpoints. Merges results: extracts base config, groups array, finds preferred demo group (matching patterns: `demo/*/std`, `demo/*/`, `demo`, or non-live). Computes groupLeverage, groupBalance (checking initial_balance, default_balance, balance fields), groupCurrency. Builds mergedCfg spreading baseCfg and conditionally adding default_leverage, initial_balance, default_currency. Sets brokerConfig if mergedCfg has keys. Returns abort cleanup.

  - **L316–322:** `useEffect` pre-scrubbing retired legacy SecureStore keys. Comment explains doing this when login/demo auth sheet opens so iOS Keychain does not serialize 7 redundant SecItemDelete XPC calls on submit. Calls `clearLegacyAuthSessionCredentials()` when flow.screen is 'login' or 'demo'.

  - **L324–374:** `useEffect` fetching public market catalog for signed-out guests. Comment explains seeding the Quotes watchlist and Chart symbol with active pairs, falling back to another broker on failure. Returns early if no context, isLoggedIn, or visible. Creates AbortController. Calls `getOrrnnDemoPublicMarketCatalog(signal)`. Validates context is current and user not logged in. Builds `quotedSet` from catalog.quotes filtering rows with has_quote!==false and numeric bid/ask. Builds candidatePool from quoted symbols or all symbols. Defines preferredOrder array: ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'BTCUSD', 'ETHUSD', 'AUDUSD', 'EURJPY', 'GBPJPY', 'XAGUSD', 'US30']. Builds prioritizedPool with preferred symbols first. Sets chartSymbol to first prioritized symbol if current chartSymbol not in candidatePool. Builds defaultWatchlistPool from catalog.symbols with preferred order. Sets quoteSymbols to saved symbols (filtered by catalog) or first 5 of defaultWatchlistPool. Sets hasSetInitialSymbols flag. Error handler: marks broker as failed, adds to failedGuestBrokersRef, resolves fallback broker, selects fallback if different from current context. Returns abort cleanup.

  - **L376–380:** `useEffect` running once-per-second retry countdown while auth dialog shows rate limit. Comment explains implementing countdown. Returns early if no retryAt or not visible. Calls `scheduleAuthRetryCountdown(retryAt, setNow)`.

  - **L382:** `demoAllowed` computed from `isDemoRegistrationEnabled(config)`.

  - **L384–412:** `useEffect` pre-filling saved credentials for active broker. Comment explains doing this whenever Login dialog opens (including broker-variant login from Accounts → + → Brokers) or switches brokers, without overwriting user-typed values. Computes `isLoginFormOpen` based on flow.form/screen/variant. Computes `activeLoginBrokerId` from flow.context or context. Returns early if form not open or no brokerId. Resets userEdited refs and autoFilledLoginRef. Calls `resolveSavedCredentialsForBroker(activeLoginBrokerId)`. Validates latest flow is still login, user hasn't edited fields, fields are empty. Sets identity to saved.login, password to saved.password, remember to true. Returns cleanup setting cancelled flag.

  - **L414–437:** `useEffect` auto-populating password when user types previously saved account Login ID. Comment explains doing this unless user has already edited the password field. Returns early if form not open or no brokerId. Trims identity. Returns early if empty or user edited password. Calls `getSavedAccountPassword(activeLoginBrokerId, trimmedLogin)`. Validates not cancelled, user hasn't edited password, identity matches. If no savedPass: clears autoFilledLoginRef if it differs from trimmedLogin, clears password. Otherwise: sets autoFilledLoginRef to trimmedLogin, sets password to savedPass if different from current passwordValue, sets remember to true. Returns cleanup setting cancelled flag.

  - **L439–452:** `close` function dismissing auth dialog, clearing form inputs, rolling back incomplete session. Checks committed namespace. Dismisses auth flow, clears identity/password/confirmation/investorPassword. Resets userEdited refs and autoFilledLoginRef. Cancels authorization, clears committedNamespace. Comment at L449–450 explains cancel only incomplete session owned by this form, leaving previous account signed in. Calls `logoutBrokerSession()` if committed and active session namespace matches.

  - **L454–487:** `submit` async function submitting Login or Demo Registration. Comment explains preventing duplicate submits, respecting rate-limit cooldowns, ensuring demo signup is allowed. Gets current flow state. Returns early if submitting, flow.screen is 'submitting'/'hydrating', retryAt > Date.now() and rateForm matches, ambiguous and form is 'demo', no context, or demo form with demo not allowed. Validates demo broker exists in demoBrokerOptions for demo form. Builds request body using immediate refs: `demoRegistrationBody` for demo (name, email, phone, investorPassword, password, confirmation, brokerId) or `loginRequestBody` for login (identity, password, brokerId). Error handling sets localError. Calls `beginAuthSubmission()` to lock unique attempt token. Sets submitting.current to attempt, clears localError. Sets authorization.current to `authorizeBrokerSessionCommit()`. Captures submittedPassword and submittedRemember. Records authStartedAt. Starts auth request promise with `authenticateGuest(selected, 'register'/'login', body, signal)`. Calls `scheduleGuestAuthKeyboardDismiss()` to dismiss keyboard. Awaits session result. Logs timing in DEV mode. Validates attempt is current via `isAuthAttemptCurrent(attempt)`. Sets registeredAccount for demo form. Sets auth progress to 'hydrating'. Declares hydration and didNavigate variables.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /broker/config?broker_id=<id>` — Fetches broker configuration (legal URLs, demo toggle, leverage, currency, balance). Response: `{ data: { default_leverage, initial_balance, default_currency, ... } }`.
  - `GET /api/v1/public/demo-groups` — Fetches demo group options (name, leverage, currency, initial_balance/default_balance/balance). Response: `{ groups: [{ name, leverage, currency, initial_balance, default_balance, balance }] }`.
  - `POST /auth/login` (implicit via `authenticateGuest`) — Login endpoint for existing accounts. Request body built by `loginRequestBody(identity, password, brokerId)`.
  - `POST /auth/register` (implicit via `authenticateGuest`) — Demo registration endpoint. Request body built by `demoRegistrationBody({name, email, phone, investorPassword, password, confirmation}, brokerId)`.
  - All requests use `publicBrokerFetch` wrapper with abort signal support.
  - Rate limit handling: retry countdown with `retryAt` timestamp and `rateForm` tracking which form hit the limit.

- **Strengths:**
  - L92–98: `useImmediateField` pattern bypasses React render delay for critical form inputs, ensuring autofill values are submitted immediately on first tap.
  - L159–175: Comprehensive cleanup on auth flow reset to guest, wiping all sensitive form inputs and canceling pending authorizations prevents credential leaks.
  - L196–245: Sophisticated broker reconciliation logic handles dead guest brokers, auto-selects working feeds, and prevents repeated selection attempts.
  - L260–314: Local TCP detection and demo-groups merging enables flexible broker configuration for development/test environments.
  - L324–374: Market catalog fallback logic with preferred symbol ordering ensures optimal guest experience across different market conditions.
  - L439–452: `close` function properly rolls back incomplete sessions without affecting previously authenticated accounts.

- **Issues, Bugs & Risks:**
  - L141: `retryAt` and `now` state updates may cause unnecessary re-renders if countdown logic is not properly memoized.
  - L242: Context comparison checks 9 fields (brokerId, configVersion, apiBase, extendedApiBase, feedWsBase, feedBrokerId, feedStatusUrl, endpoints.tradeWsBase, endpoints.servicesDomain) — this is brittle and may miss new fields or break if field names change.
  - L267–268: Non-local TCP path does not validate response structure before accessing `payload?.data ?? payload`, potentially causing runtime errors if response is malformed.
  - L459: Complex condition chain `submitting.current || ['submitting', 'hydrating'].includes(currentFlow.screen) || retryAt > Date.now() && rateForm === currentFlow.form || ambiguous && currentFlow.form === 'demo' || !currentFlow.context || currentFlow.form === 'demo' && !demoAllowed` is hard to read and maintain, with operator precedence risks (`&&` before `||` without parentheses).
  - L466: Tertiary operator for body construction (`currentFlow.form === 'demo' ? demoRegistrationBody(...) : loginRequestBody(...)`) is dense and may be difficult to debug.
  - L482: `console.info` in DEV mode may expose sensitive timing data in production if `__DEV__` flag is not properly stripped.

- **Recommended Changes & Improvements:**
  - Extract the complex condition at L459 into a named helper function (e.g., `shouldSubmitBlocked()`) with explicit parentheses for clarity.
  - Replace the 9-field context comparison at L242 with a `contextEquals(a, b)` utility function that compares all relevant fields in a maintainable way.
  - Add response structure validation at L267–268 and L277–278 before accessing nested properties.
  - Consider extracting the demo group merging logic (L285–308) into a separate utility function for reusability and testability.
  - Add explicit error type checking (e.g., `GuestAuthError` vs generic `Error`) in catch blocks at L268, L311, L363 to provide more specific error messages.
  - Document the rate limit retry logic more explicitly, including how `retryAt` is set and how the countdown interacts with user interaction.


---
<!-- chunk:m11-c008 in=9275 out=6166 verified=true -->

## `src/features/auth/GuestFlowHost.tsx` (Lines 488–827 of 827)

- **Purpose:** This is the second half of a React Native component that orchestrates the full authentication flow for guest users, demo account signups, broker login, and broker switching. It handles committing broker sessions after credential verification, managing saved credentials/passwords, navigating post-auth, switching brokers via a searchable bottom sheet, resolving demo account policy metadata (currency, leverage, initial balance), and rendering the complete modal UI tree that hosts the broker picker, demo signup form, and login form.

- **Why We Use It:** This is the core interactive surface of the RTX5 mobile app's authentication gateway. Users arriving as guests, attempting broker login, or creating demo accounts all flow through this component. It coordinates the complex interplay between auth attempt lifecycle, broker selection, credential persistence, and navigation—ensuring stale or cancelled attempts cannot corrupt active session state.

- **Line-by-Line & Comment Walkthrough:**

  - **L488–499:** Step 2 of the auth commit: calls `commitBrokerSession` with the verified broker context (`selected`), merged endpoints, session account login/investor flag, credentials (access/refresh tokens + expiry), and account metadata (name, server, account type derived from whether the form is 'demo' or not, and environment source). The `accountLogin` comes from the broker-returned session, the name falls back through `session.metadata.name` → `name.trim()` → `'Trader'`, and account type/environment are conditionally set based on `operation.state.form`.

  - **L500:** The `isCurrent` callback delegates to `isAuthAttemptCurrent(attempt)`, which guards against committing a stale or superseded auth attempt.

  - **L501–503:** The `onActivated` callback fires when the broker session becomes the active one. It first checks if the attempt is still current (L502), then stores the active session's `cacheNamespace` in a mutable ref for reconciliation.

  - **L505–508:** Comment explains that credentials are persisted once per committed login, scheduled independently of `isAuthAttemptCurrent` to prevent post-navigation reconciliation from dropping saved credentials. A `didPersistCredentials` boolean flag prevents double-persistence.

  - **L509–511:** `persistAuthenticatedCredentials` is defined as a closure. The `didPersistCredentials` guard prevents re-entry.

  - **L512:** Computes `savedServerUrl` by trying `toBrokerServiceRoot(selected.endpoints.apiBase)` first, falling back to the raw `apiBase`. This normalizes the URL for storage.

  - **L513:** Resolves broker presentation (logo, name) from the directory data for the selected broker.

  - **L514:** Determines whether to save the password: always for demo forms, or only if `submittedRemember` is true for regular login.

  - **L515–526:** Calls `useSavedAccounts.getState().upsertAccount()` to persist the account entry with login, name, brokerId, server, serverUrl, logoUrl, accountType, accountEnvironmentSource, lastUsedAt timestamp, and a `hasCredentials` boolean. The name falls back through the same chain as L495 but uses `Account ${session.accountLogin}` as the final fallback instead of `'Trader'`.

  - **L527–548:** For `'login'` form: branches on `submittedRemember`. If true, runs `Promise.all` of `setSavedAccountPassword` and `saveSavedLoginCredentials` with the full credential set (broker, server_url, logo_url, login, pass). If false, runs `removeSavedAccountPassword` and `clearSavedLoginPassword` to clean up previously saved credentials. Both use secure item storage (`getSecureItemAsync`/`setSecureItemAsync`).

  - **L550:** Fire-and-forget pattern: `void passwordWrite.catch(() => undefined)` — errors in credential persistence are silently swallowed to avoid blocking the main auth flow.

  - **L551–564:** For `'demo'` form: always persists password via `setSavedAccountPassword` + `saveSavedLoginCredentials`, also fire-and-forget with swallowed errors.

  - **L566:** End of `persistAuthenticatedCredentials` closure.

  - **L568–570:** Comment explains that the ordinary login completes in the same activation turn, and waiting for the coordinator Promise first allows a full intermediate authenticated render underneath the still-visible login dialog.

  - **L571–584:** If `completeAuthenticatedLogin(attempt)` returns true, the flow: sets `didNavigate = true` (L572), clears all form fields and refs (L573–577), hides the broker launch cover (L578), navigates to `/(tabs)/quotes` (L579), logs timing in dev (L580), and immediately calls `persistAuthenticatedCredentials()` (L583) to register password writes in the credential queue for OTA reload safety.

  - **L586–596:** `startSessionWork` is a deferred function: it checks if the attempt is still current and the cache namespace matches (L588), then kicks off `bootstrapApp` with account login, expected provenance, and `waitFor: 'trading'` (L589). Comments at L591–593 explain that Buy/Sell waits for verified data while plain login lets the destination paint first. L594 swallows hydration errors, and L595 calls `persistAuthenticatedCredentials()` again for the deferred path.

  - **L598–599:** If the login navigated, session work is scheduled after a visual frame; otherwise it runs immediately.

  - **L601:** The `commitBrokerSession` call is passed `authorization.current` as the final argument (likely an abort signal or context).

  - **L603–607:** After commit: if `didNavigate` already happened (ordinary login path), returns early. If the attempt is no longer current but the cache namespace matches, it logs out the broker session (L606)—a cancelled response must not sign out a newer account. If neither, returns silently.

  - **L610–615:** For demo/Buy-Sell flows (step 3): sets the committed namespace, awaits hydration (either existing promise or new `bootstrapApp`), checks attempt currency, then validates trading policy/authorized symbols via `acceptTradingHydration`—throwing if the policy fails.

  - **L616–618:** Checks if the account is investor-only, completes the authenticated flow with an intent flag, and logs timing.

  - **L619–631:** Clears form fields/refs, hides broker launch, then either navigates to a pre-filled order ticket (if intent has symbol+side and account is not investor) or to quotes. Symbol resolution extracts market symbols, normalizes them, and handles exact match, single equivalent, or fallback to quotes.

  - **L632–637:** Error handling: checks attempt currency, sets retry/rate-form/ambiguous state for `GuestAuthError`, sets progress to 'recoverable-error' with a fallback message, and cleans up the submitting ref in `finally`.

  - **L640–647:** `changeBroker` function: opens the broker switcher sheet while pausing the auth form. Dismisses keyboard, increments picker request counter, shows picker, clears local error.

  - **L649–656:** `closeBrokerPicker`: checks picker request matches expected, increments counter to invalidate, hides picker, cancels broker selection, clears error.

  - **L658–668:** `selectDemoBroker` (memoized with `useCallback`): switches the origin broker from within the Demo Account form. Guards against wrong form state, finds broker option, checks valid server and different broker, then calls `selectGuestBroker` and re-opens the demo form if path and screen haven't changed.

  - **L670–673:** Comment explains these are pre-computed values. `loginBroker` is memoized from directory data and flow context, used by both the login dialog and the pre-built launch cover.

  - **L675–703:** `brokerPickerActions` is memoized: builds action rows for the searchable broker bottom sheet. Handles empty states (loading/retry), maps server entries to rows with label, subtitle, selected state, and an `onPress` that validates picker visibility/request, clears failed broker state, closes picker, begins auth broker selection, gets attempt, and calls `selectGuestBroker` with error handling.

  - **L705–709:** Prepares explanation text for pending order-draft summary, resolves active registered metadata, and resolves demo account policy from config.

  - **L711–718:** `resolvePositiveBalance`: utility that extracts a strictly positive finite number from unknown input, handling both number and string types.

  - **L720–733:** `resolveCurrency`: resolves currency from server metadata first, then broker config defaults (`default_currency` → `currency` → first `supported_currencies`), with a cascade of type checks.

  - **L735–738:** Computes cover/dialog initial balances and currencies from config and registered metadata using the utility functions.

  - **L739:** `isTradeChoicePopup`: boolean derived from flow screen/variant.

  - **L741–746:** Computes demo broker lookup, cover demo error message (with fallbacks for missing broker server and disabled demo), and `guestModalOpen` boolean.

  - **L748–752:** Comment explains the rendering strategy: pre-built launch covers alongside a shared full-screen dialog, with native `<Modal>` only mounted while open to avoid iOS UIKit presentation chain issues.

  - **L753–762:** Renders `DemoAccountLaunchCover` with broker info, leverage, balance, currency, error, retry message (showing countdown if rate-limited), and terms/privacy/recovery URLs.

  - **L764–766:** Renders `LoginAccountLaunchCover` with directory data and remember state.

  - **L767–823:** Conditional modal rendering: `guestModalOpen` controls whether the `<Modal>` mounts. The modal uses `animationType="none"` for instant appearance, supports orientation configuration, and seeds `initialMetrics` to prevent bottom inset collapse. Inside: `GuestBrokerPicker` for broker selection, `DemoAccountScreen` for demo signup, `LoginAccountScreen` for login, and an `ActionSheet` for the searchable broker picker. Each screen receives comprehensive props including error messages, retry countdowns, disabled states, and callbacks.

  - **L772–779:** `GuestBrokerPicker` renders when screen is 'select-broker' with no context. On broker selection, validates attempt currency, clears failed broker state, and calls `selectGuestBroker`.

  - **L780–793:** `DemoAccountScreen` renders for demo form (not choice screen). Receives all form fields, broker info, demo policy values, and callbacks for submission, navigation, and broker switching. Disabled state accounts for busy, rate limiting, demo availability, ambiguity, and missing broker server.

  - **L794–817:** `LoginAccountScreen` renders for login form. Receives broker presentation, identity/password/remember state, and callbacks. The `onIdentityChange` and `onPasswordChange` callbacks track user edits via refs to detect when credentials change vs. are auto-filled.

  - **L819–821:** `ActionSheet` for broker picker with search, large detent, and instant open behavior.

  - **L824–827:** Closing of conditional, fragment, and component.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** No direct HTTP calls in this slice. Uses `commitBrokerSession`, `bootstrapApp`, `selectGuestBroker`, `setSavedAccountPassword`, `removeSavedAccountPassword`, `saveSavedLoginCredentials`, `clearSavedLoginPassword`, `logoutBrokerSession` — all abstracted behind state management and API utility functions. References `config?.terms_url`, `config?.legal?.terms_url`, `config?.privacy_url`, `config?.legal?.privacy_url`, `config?.recovery_url` for legal URLs. Navigation routes: `/(tabs)/quotes`, `/trade/order-ticket`.

- **Strengths:**
  - **L500, L502, L588, L604, L614, L634:** Exhaustive `isAuthAttemptCurrent` guards prevent stale attempts from corrupting state throughout the entire async flow.
  - **L508–511:** Double-persist guard (`didPersistCredentials`) prevents race conditions in credential saving.
  - **L550, L564, L594:** Fire-and-forget patterns with swallowed errors prevent credential persistence failures from blocking critical auth flow.
  - **L604–607:** Explicit handling of cancelled responses with namespace matching prevents a stale logout from signing out a newer session.
  - **L626–627:** Symbol normalization with exact match, single-equivalent, and null fallback handles market data inconsistencies gracefully.
  - **L768:** Modal is conditionally mounted (`guestModalOpen ? ...`) to avoid iOS UIKit presentation chain issues during normal usage.
  - **L801–811:** User edit tracking via refs distinguishes manual input from auto-fill, enabling smarter credential change detection.

- **Issues, Bugs & Risks:**
  - **L495 vs L517:** The name fallback differs between `commitBrokerSession` (falls back to `'Trader'`) and `upsertAccount` (falls back to `Account ${session.accountLogin}`). This inconsistency could cause display mismatches between the committed session name and the saved account name.
  - **L550, L564:** Silent error swallowing (`catch(() => undefined)`) means credential persistence failures are invisible to users and monitoring. If secure storage is corrupted or inaccessible, users will silently lose their saved credentials without any indication.
  - **L588:** The `captureActiveBrokerSession()?.session.cacheNamespace` check inside `startSessionWork` may return `undefined` if the session is consumed between the `onActivated` callback and the deferred execution, causing a silent no-op without logging.
  - **L615:** `acceptTradingHydration` throws a plain `Error` rather than a `GuestAuthError`, which means it won't populate `retryAt` or `ambiguous` state—this error type may not be properly handled by the catch block at L632–636 if it expects `GuestAuthError` structure.
  - **L636:** The error message fallback `'Authentication could not be completed.'` may mask the actual error type for non-Error throwables.
  - **L665–667:** `selectDemoBroker` uses `void` for the promise but the `.then()` chain re-opens the demo form—race condition if user navigates away between the promise resolution and the form re-open.
  - **L688:** Complex expression for subtitle resolution: `rows.find(row => row.brokerId === server.broker_id && row.serverUrl === server.server_url)?.server || server.broker_id` — if `rows` is empty or no match found, falls back to `broker_id` which may not be a human-readable server name.
  - **L728:** `Array.isArray(cfg?.supported_currencies) && typeof cfg.supported_currencies[0] === 'string'` — accesses index `[0]` after `Array.isArray` but without checking length, so an empty array would pass `Array.isArray` but `cfg.supported_currencies[0]` would be `undefined`, and `typeof undefined === 'string'` is false, so this is actually safe.
  - **L768:** Complex boolean expression `brokerPickerVisible || visible && (Boolean(context) || flow.screen === 'select-broker')` relies on operator precedence (`&&` before `||`), which is correct but hard to read—parentheses would improve clarity.

- **Recommended Changes & Improvements:**
  - Standardize the name fallback chain between L495 and L517 to use the same fallback value.
  - Add logging/telemetry for credential persistence failures instead of silently swallowing them (L550, L564).
  - Wrap L615's `Error` in a `GuestAuthError` subclass or add explicit handling in the catch block for non-`GuestAuthError` types.
  - Add parentheses to L768 for readability: `brokerPickerVisible || (visible && (Boolean(context) || flow.screen === 'select-broker'))`.
  - Consider adding a timeout/cancellation mechanism to `selectDemoBroker`'s promise chain (L665–667) to handle the race condition.

---

## `src/features/auth/LoginAccountLaunchCover.tsx` (Lines 1–187 of 187)

- **Purpose:** A pre-built, invisible, display-only copy of the broker Login page that exists behind the broker list screen. It pre-renders a `LoginAccountScreen` for the first broker in the directory (or a selected broker via the controller) so that when the user taps a broker row, the login page appears instantly with zero loading delay—the controller toggles opacity via `setNativeProps` without any React re-render.

- **Why We Use It:** This is a performance optimization pattern for the mobile app's perceived responsiveness. Instead of building the login form from scratch when the user selects a broker (which would cause a visible flash/loading state), this component maintains a "ready" copy underneath the broker list. The `loginAccountLaunchCoverController` manages arming/disarming and visibility toggling. This is especially important for the tap-to-login interaction where even a 100ms delay feels sluggish.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–19:** File header comment block. Explains the component's purpose (pre-builds invisible copy of Login page), the mechanism (hidden view tree built in idle slot, updated on broker selection, revealed via `setNativeProps` for zero-rerender opacity), and the lifecycle (built while armed, dropped when list closes, reports readiness to controller).

  - **L21–30:** Imports: React hooks (`memo`, `useEffect`, `useLayoutEffect`, `useMemo`, `useRef`, `useState`, `useSyncExternalStore`), React Native (`StyleSheet`, `View`), types (`BrokerDirectoryResult`), utilities (`isDemoRegistrationEnabled`, `createPublicBrokerContext`, `scheduleIdleWork`), auth flow state (`getAuthFlowState`, `subscribeAuthFlow`), and the actual components (`LoginAccountScreen`, `loginAccountLaunchCoverController`, `resolveLoginBrokerPresentation`).

  - **L32–34:** Constants: `LOGIN_ACCOUNT_COVER_BUILD_DELAY_MS = 120` — delay before building the cover in an idle slot, ensuring the broker list's first frames aren't competing with cover construction. `LOGIN_ACCOUNT_COVER_IDLE_TIMEOUT_MS = 800` — maximum wait for an idle slot.

  - **L36–40:** Style constants: `LOGIN_ACCOUNT_COVER_HIDDEN_STYLE` (`opacity: 0`) and `LOGIN_ACCOUNT_COVER_VISIBLE_STYLE` (`opacity: 1`). Comment explains only opacity changes on reveal, with fixed stacking order on the host root, so the reveal frame has nothing to re-sort.

  - **L42–44:** `DEMO_ALLOWED_BEFORE_CONFIGURATION = isDemoRegistrationEnabled(null)` — a constant evaluating whether demo registration is enabled when no broker configuration is loaded. This determines the default demo availability shown on the cover's first frame.

  - **L46:** `ignore` — no-op function used as a placeholder handler for all interactive callbacks on the pre-built cover, preventing any user interaction from triggering real state changes.

  - **L48–54:** Props type: `Readonly<{ directory: BrokerDirectoryResult | undefined; remember: boolean }>`. `directory` provides broker labels/logos; `remember` reflects the user's "Save password" choice.

  - **L56–63:** JSDoc comment explaining the component's lifecycle: exists while broker list is visible, finger-down fills hidden page, tap reveals natively, dialog appears on top, copy releases underneath.

  - **L64–67:** Component declaration with `memo` wrapper. Takes `directory` and `remember` props destructured from `LoginAccountLaunchCoverProps`.

  - **L68:** `layerRef` — ref to the inner view layer for direct `setNativeProps` manipulation without React re-renders.

  - **L69–73:** `armed` — uses `useSyncExternalStore` subscribing to `loginAccountLaunchCoverController.subscribe` with `isArmed` as both getSnapshot and getServerSnapshot. This tracks whether the cover should be built (broker list is on screen).

  - **L75–79:** `prepared` — another `useSyncExternalStore` subscription, this time for `getPrepared` — the controller-tracked "ready" broker that the cover should display.

  - **L81:** `built` — local state tracking whether the cover view tree has been constructed.

  - **L83–94:** `useEffect` for build lifecycle: if not armed, sets `built` to false and returns undefined (no cleanup). If armed, uses `scheduleIdleWork` to set `built` to true after `LOGIN_ACCOUNT_COVER_BUILD_DELAY_MS` delay with `LOGIN_ACCOUNT_COVER_IDLE_TIMEOUT_MS` maximum wait.

  - **L96–98:** Computes the `broker` to display: uses `prepared` if available (controller-tracked), falls back to the first selectable server in the directory, or null. Only computed when `built` is true.

  - **L99–111:** `presentation` memo: if no broker, returns null. Otherwise, calls `resolveLoginBrokerPresentation` with directory and a new public broker context from the broker. Wrapped in try-catch to handle records that can't be selected (L108).

  - **L113–125:** `useLayoutEffect` for visual applier registration: if built, registers a visual applier callback with the controller that toggles `pointerEvents` and `opacity` via `setNativeProps` on the layer ref. The returned cleanup function unregisters when the component unmounts or `built` changes.

  - **L127–130:** `useLayoutEffect` for readiness reporting: calls `loginAccountLaunchCoverController.markReady(presentation ? broker : null)` — reports which broker the finished page represents, or null if nothing is ready. Dependencies are `broker` and `presentation`.

  - **L132–135:** `useEffect` for auth flow coordination: subscribes to auth flow state changes and calls `noteDialogState` with whether the current screen is not 'guest' and not 'ready' (indicating the dialog is active). Empty dependency array means this subscription is set up once.

  - **L137–177:** JSX return: outer `View` with `pointerEvents="box-none"`, absolute fill, elevation/zIndex 60 (L183 comment: above every retained root host, highest is 50). Inner `View` with ref, `collapsable={false}`, `pointerEvents="none"`, accessibility hidden, hidden opacity style, and test ID. Conditionally renders `LoginAccountScreen` with `preview` mode, `variant="broker"`, broker presentation data, empty identity/password, `remember` prop, all interactive callbacks set to `ignore`, `busy/hydrating/disabled` all false, and `demoAllowed` set to the constant.

  - **L180–186:** Styles: `hostRoot` uses absolute fill with elevation 60 and zIndex 60 (comment: above every retained root host, dialog replaces cover as separate native window). `hostLayer` uses absolute fill. `page` uses flex 1.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely display/preview component with no network calls.

- **Strengths:**
  - **L69–79:** Uses `useSyncExternalStore` for controller state, ensuring React 18 concurrent mode compatibility and avoiding stale closure captures.
  - **L90–93:** `scheduleIdleWork` with configurable delay/timeout prevents the cover from competing with the broker list's initial render.
  - **L119–124:** `setNativeProps` for opacity toggling avoids React re-renders entirely during the reveal transition—critical for perceived performance.
  - **L148–173:** All interactive callbacks use the `ignore` no-op function, making the cover truly inert and preventing accidental state mutations.
  - **L143–144:** `accessibilityElementsHidden` and `importantForAccessibility="no-hide-descendants"` ensure the hidden cover doesn't pollute the accessibility tree.
  - **L183:** Elevation/zIndex of 60 is explicitly documented as being above the highest retained root host (50).

- **Issues, Bugs & Risks:**
  - **L98:** `prepared ?? directory?.selectableServers[0] ?? null` — if `directory` exists but `selectableServers` is empty, `selectableServers[0]` would be `undefined`, which `??` correctly handles. However, if `selectableServers` itself is undefined (e.g., partial directory data), accessing `[0]` would throw. The optional chaining on `directory?.` only protects the `directory` access, not the `selectableServers` access. Should be `directory?.selectableServers?.[0] ?? null`.
  - **L132–135:** The `useEffect` subscribes to auth flow state but the returned cleanup function from `subscribeAuthFlow` is used as the effect's return value directly. If `subscribeAuthFlow` returns an unsubscribe function, this works correctly. However, the subscription is never re-established if the component re-renders (empty dependency array), which is intentional but could be fragile if the subscription implementation changes.
  - **L44:** `DEMO_ALLOWED_BEFORE_CONFIGURATION` is evaluated at module load time. If `isDemoRegistrationEnabled` depends on any runtime state that changes after module evaluation, this constant would be stale. The comment acknowledges this is intentional for the cover's first frame, but it means the cover may show incorrect demo availability if the configuration loads later.
  - **L107:** `createPublicBrokerContext(broker)` is called inside a try-catch, but the catch returns `null` silently. If this fails for a specific broker, the cover would show nothing without any diagnostic information.
  - **L129:** `markReady(presentation ? broker : null)` — the dependency array includes `broker` and `presentation`, but `presentation` is derived from `broker`, so they always change together. This is redundant but harmless.

- **Recommended Changes & Improvements:**
  - Fix L98: Use optional chaining on `selectableServers`: `directory?.selectableServers?.[0] ?? null` to prevent potential runtime errors with malformed directory data.
  - Add a debug log or telemetry event in the catch block at L108 to diagnose presentation resolution failures.
  - Consider making `DEMO_ALLOWED_BEFORE_CONFIGURATION` reactive to configuration changes, or at minimum document the exact timing assumption.
  - The `useEffect` at L132–135 could benefit from a comment explaining why the subscription is intentionally permanent (empty deps) and what would happen if it were re-subscribed on every render.


---
<!-- chunk:m11-c009 in=3524 out=4431 verified=true -->

## `src/features/auth/loginAccountLaunchCoverController.ts` (Lines 1–231 of 231)

- **Purpose:** This file defines and exports a singleton controller (`loginAccountLaunchCoverController`) that coordinates a "pre-built" overlay copy of the broker Login screen. Its role in RTX5 is to provide instant visual feedback when a user taps on a broker in the Brokers list — instead of waiting for the full interactive Login modal to mount (which involves async state changes, re-renders of underlying screens, and dialog construction), a hidden static copy of the Login page is flashed immediately via native opacity toggling. It uses a reference-counted `arm`/`unarm` lifecycle, a two-phase `prepare`/`show` protocol (finger-down pre-renders, finger-up reveals), and delegates visibility toggling to the existing `DemoAccountLaunchCoverController` to reuse its failsafe, 2-frame release, and paint-completion logic.

- **Why We Use It:** In React Native, mounting a modal dialog on top of a list causes a visible frame gap because the list re-renders (underlying charts/quotes) before the modal's native view is committed. This controller eliminates that gap by pre-rendering a "cover" (static copy) of the Login page off-screen, then toggling its native opacity instantly on finger-up. The controller is generic over `Broker extends object` so unit tests can supply lightweight mock broker objects. The singleton pattern (lines 196–208) with a version guard ensures the controller survives Expo Fast Refresh module re-evaluations, preserving armed/visible state across hot reloads during development.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–21:** Header comment block. Lines 1–3 identify the file path. Lines 4–7 describe the high-level purpose: coordinating the `LoginAccountLaunchCover` outside of React so tapping a broker can flash a pre-built Login screen immediately. Lines 9–21 describe the five-step lifecycle: `arm()` reference-counts the cover's existence, `prepare(broker)` sets the hidden page content on finger-down, `markReady(broker)` is called by the cover after React commits, `show(broker)` reveals only if the hidden page matches, and the controller reuses `createDemoAccountLaunchCoverController` for native opacity toggling and failsafe timing.

  - **L23–27:** Imports. `ValidatedBrokerServer` is a type from the broker API layer, used as the default `Broker` type parameter for the singleton instance. `DEMO_ACCOUNT_LAUNCH_COVER_FAILSAFE_MS` and `createDemoAccountLaunchCoverController` are imported from the demo cover module, which provides the underlying visibility/opacity/failsafe mechanism.

  - **L29–45:** JSDoc block for `LoginAccountLaunchCoverController`. Explains the rationale: selecting a broker triggers both a public broker republish (re-rendering Quotes/Charts) and building the auth dialog in one turn, so nothing reaches the screen until work finishes. The cover shows the dialog's first frame immediately, then the real dialog layers on top and the cover is released. Lines 40–44 explain the two-step `prepare`/`show` protocol: the broker isn't known before the touch, so `prepare` on finger-down pre-renders, and `show` on finger-up does a pure native reveal only if the page is finished for exactly that broker.

  - **L46:** `LoginAccountLaunchCoverApplier` type: `(visible: boolean) => void`. This is the callback type for visual appliers (e.g., native opacity toggles) that the controller registers with the underlying demo cover.

  - **L48–72:** `LoginAccountLaunchCoverController<Broker>` type definition — a `Readonly` object with the following members:
    - **L50:** `arm: () => () => void` — increments the arm count; returns a release function.
    - **L51:** `isArmed: () => boolean` — whether any broker list is currently armed.
    - **L52:** `subscribe: (listener: () => void) => () => void` — observer pattern for state change notifications.
    - **L55:** `prepare: (broker: Broker) => void` — finger-down phase: sets which broker the hidden page should render.
    - **L56:** `getPrepared: () => Broker | null` — accessor for the currently prepared broker.
    - **L59:** `markReady: (broker: Broker | null) => void` — the cover page reports back which broker its finished copy shows.
    - **L62:** `show: (broker: Broker) => boolean` — finger-up phase: reveals only if the ready broker matches; returns false otherwise.
    - **L63:** `hide: () => boolean` — hides the cover.
    - **L64:** `isVisible: () => boolean` — current visibility state.
    - **L67:** `releaseAfterPresented: () => void` — drops the cover after the real dialog has painted.
    - **L70:** `noteDialogState: (open: boolean) => void` — tracks whether the auth dialog is open/closed to prevent stale covers.
    - **L71:** `registerVisualApplier: (applier) => () => void` — registers a visual applier with the underlying demo cover.

  - **L74:** `LOGIN_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION = 1`. A version constant used to detect incompatible controller shapes across Fast Refresh boundary re-evaluations. Incrementing this value forces a fresh controller to be created even if one exists on the global.

  - **L76–78:** Factory function signature comment and declaration. The comment explains this is a factory for isolated controller instances, generic over `Broker extends object` so unit tests can use lightweight mocks. The function `createLoginAccountLaunchCoverController` takes an optional `failsafeMs` defaulting to `DEMO_ACCOUNT_LAUNCH_COVER_FAILSAFE_MS`.

  - **L82:** Delegates to `createDemoAccountLaunchCoverController(failsafeMs)` to get the underlying visibility, release-after-presented, and failsafe behavior. This is the core reuse point — the Login cover inherits the same timing rules as the demo account cover.

  - **L83–87:** Internal mutable state: `listeners` (a `Set` for subscriber notifications), `armCount` (reference count for active broker lists), `prepared` (the broker the hidden page is currently rendering), `ready` (the broker the hidden page has finished rendering), and `dialogOpened` (tracks whether the auth dialog has been opened after the cover was shown).

  - **L89–91:** `notify` helper: iterates all listeners and calls them. Used whenever internal state changes (arm count changes, prepare changes).

  - **L93:** `Object.freeze(...)` — the returned controller object is frozen, preventing accidental mutation of its methods. This is a defensive practice ensuring the API surface can't be tampered with at runtime.

  - **L94–115:** `arm()` method: Increments `armCount` (L96). If this is the first arm (`armCount === 1`), notifies listeners (L98) so any subscriber knows a broker list is now active. Returns a release closure (L101–114): the `released` flag (L95, L102–104) guards against double-release (idempotent release). Decrements `armCount` (L107). If `armCount` drops to 0 (L108–110, returns early if still positive), resets `prepared` to `null` (L112) and notifies listeners (L113). This ensures that when no broker lists are on screen, the hidden page has no broker to render.

  - **L117:** `isArmed`: Simply returns `armCount > 0`. Used by consumers to check whether any broker list is active.

  - **L119–125:** `subscribe`: Adds a listener to the `listeners` set, returns an unsubscribe function. Standard observer pattern for state change notification.

  - **L127–135:** `prepare(broker)`: Guards on three conditions (L129): if `armCount === 0` (no broker list active), if the cover is currently visible (`visibility.isVisible()` — a visible copy keeps showing its current broker), or if `prepared === broker` (already prepared for this broker). If any guard passes, it returns early (no-op). Otherwise sets `prepared = broker` (L133) and notifies (L134). This is the finger-down phase that tells the hidden page which broker to render.

  - **L137:** `getPrepared`: Returns the current `prepared` broker. Read-only accessor for consumers.

  - **L139–141:** `markReady(broker)`: Sets `ready = broker`. Called by the cover page after it finishes committing/painting for a specific broker. If `broker` is `null`, it clears the ready state.

  - **L143–150:** `show(broker)`: The critical guard is L144: `if (ready !== broker) return false`. This prevents showing a cover for the wrong broker — if the hidden page hasn't finished rendering for exactly this broker, the reveal is refused. If the broker matches, resets `dialogOpened = false` (L148) and delegates to `visibility.show()` (L149), which toggles the native opacity.

  - **L152–155:** `hide()`: Resets `dialogOpened = false` and delegates to `visibility.hide()`. Used when the cover should be dismissed without showing a dialog.

  - **L157:** `isVisible`: Directly references the demo cover's `isVisible` method. This is a function property, not a bound method — it works because `visibility` methods are standalone closures returned by the factory.

  - **L159:** `releaseAfterPresented`: Delegates to the demo cover's `releaseAfterPresented`. Called after the real dialog has painted, to drop the pre-built cover from the view hierarchy.

  - **L161–177:** `noteDialogState(open)`: Tracks the auth dialog's open/close state. If the cover is not visible (L162–164), it's a no-op — no point tracking dialogs when no cover exists. If `open` is true (L166–168), sets `dialogOpened = true` so we know the dialog is live. If `open` is false and `dialogOpened` is true (L173–176), the dialog was dismissed — resets `dialogOpened` and hides the cover. The comment on L171–172 explains that a "closed" report before the dialog opened is not a dismissal — it guards against the case where selecting a new broker cancels a previous authentication attempt, which would trigger a spurious `open=false` event.

  - **L179–187:** `registerVisualApplier(applier)`: Delegates registration to the demo cover's `registerVisualApplier`. The returned unregister function (L182–186) also sets `ready = null` — the comment on L183 explains that when the page is going away, nothing is finished anymore, so the ready state must be cleared to prevent stale reveals.

  - **L191–194:** Type augmentation for `globalThis`. Defines `LoginAccountLaunchCoverGlobal` as `typeof globalThis` intersected with two optional properties: `__rtx5LoginAccountLaunchCoverController` (the singleton controller instance) and `__rtx5LoginAccountLaunchCoverControllerVersion` (the version for cache invalidation).

  - **L196–208:** Singleton initialization logic. `controllerGlobal` is cast to the augmented global type (L196). The existing controller is read from the global (L197). The ternary (L200–205) reuses the existing controller only if: it exists AND its version matches the current `LOGIN_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION` AND it has a `noteDialogState` method (duck-typing check for shape compatibility). Otherwise, creates a fresh controller. This survives Expo Fast Refresh module re-evaluations — without this, every hot reload would create a new controller, losing armed/visible state. Lines 207–208 store the controller and version back on the global.

  - **L210–231:** Convenience wrapper functions that delegate to the singleton `loginAccountLaunchCoverController`:
    - **L212–214:** `armLoginAccountLaunchCover()` — arms the cover for a broker list.
    - **L216–218:** `prepareLoginAccountLaunchCover(broker)` — prepares the hidden page for a specific broker.
    - **L220–222:** `showLoginAccountLaunchCover(broker)` — reveals the cover if ready.
    - **L224–226:** `hideLoginAccountLaunchCover()` — hides the cover.
    - **L228–230:** `releaseLoginAccountLaunchCoverAfterPresented()` — releases after the real dialog paints.
    These wrappers use `ValidatedBrokerServer` as the concrete broker type, fixing the generic parameter for the app-wide singleton.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file is purely a client-side controller with no network calls or API endpoint definitions.

- **Strengths:**
  1. **Reference counting via `armCount` (L84, L96, L107):** Prevents premature cleanup when multiple broker lists exist simultaneously (e.g., nested navigation). The `released` flag on L95/L102–104 makes the release idempotent, preventing double-decrement bugs.
  2. **Two-phase `prepare`/`show` protocol (L127–135, L143–150):** The `ready !== broker` guard on L144 is a precise correctness invariant — it prevents revealing a cover that shows the wrong broker's data, which would confuse users.
  3. **`Object.freeze` on L93:** Defensive immutability prevents runtime tampering with the controller's method surface.
  4. **Fast Refresh singleton pattern (L196–208):** The version-guarded reuse of the existing controller across Hot Module Replacement is essential for developer experience — without it, every code change would lose the armed/visible state, causing visual glitches during development.
  5. **`noteDialogState` with `dialogOpened` tracking (L161–177):** Correctly distinguishes between "a previous auth was cancelled" and "the current dialog was dismissed," preventing spurious cover hiding.
  6. **`registerVisualApplier` clears `ready` (L184):** When a visual applier unregisters, the ready state is also cleared, preventing stale covers from being shown after a page teardown.
  7. **Comprehensive JSDoc (L29–45):** The documentation explains the "why" behind the two-phase protocol, making the controller understandable to new contributors.

- **Issues, Bugs & Risks:**
  1. **`subscribe` listener mutation during iteration (L90, L119–125):** The `notify` function iterates `listeners` with `forEach` (L90). If a listener calls `subscribe` or unsubscribes during notification (e.g., a React effect cleanup), the `Set` may be mutated during iteration. JavaScript `Set.forEach` handles deletions during iteration gracefully in modern engines, but additions during iteration may or may not be visited depending on the engine — this is a subtle race condition. A safer approach would be to snapshot the set before iterating.
  2. **`prepare` guard on `visibility.isVisible()` (L129):** If the cover is visible, `prepare` becomes a no-op. This means if the user lifts their finger (cover becomes visible), then quickly presses on a *different* broker before the cover is released, the `prepare` call will be silently ignored. The new broker won't be pre-rendered, potentially causing a slower transition. The design intent is to prevent flashing the wrong broker, but the guard also prevents legitimate broker switching during the visible window.
  3. **`show` resets `dialogOpened` unconditionally (L148):** When `show` succeeds (`ready === broker`), it sets `dialogOpened = false` before calling `visibility.show()`. If a previous dialog was still open from a prior broker selection, the `dialogOpened` state from that prior session is lost. The `noteDialogState(open=true)` from the new dialog would re-set it, but there's a window where the state is inconsistent.
  4. **No `markReady(null)` path documented (L139–141):** While `markReady` accepts `null` to clear the ready state, there's no documentation or guarantee about when the cover page should call `markReady(null)` vs. just letting the `registerVisualApplier` unregister handle it (L184). If a consumer forgets to call `markReady(null)` on teardown AND doesn't unregister the visual applier, a stale `ready` value could cause a wrong-broker reveal.
  5. **Version check uses strict equality (L202):** `controllerGlobal.__rtx5LoginAccountLaunchCoverControllerVersion === LOGIN_ACCOUNT_LAUNCH_COVER_CONTROLLER_VERSION` — if the version constant is ever changed from `1` to `2`, an existing controller from a previous Fast Refresh cycle would be rejected even if the interface is backward-compatible. This is intentionally conservative but could cause unnecessary re-creation during development.
  6. **Convenience wrappers lack error handling (L212–230):** The wrapper functions (`armLoginAccountLaunchCover`, `prepareLoginAccountLaunchCover`, etc.) have no try-catch or null checks. If the singleton controller is somehow undefined (e.g., circular import issues during module initialization), these wrappers will throw. This is unlikely but worth noting for robustness.
  7. **`prepare` identity comparison uses `===` (L129):** `prepared === broker` relies on reference identity. If the same broker is passed as a new object (e.g., from a re-fetched list), the identity check fails and `prepare` re-triggers unnecessarily. This could cause redundant re-renders of the hidden cover page. Using a stable identifier (e.g., broker ID) instead of object identity would be more robust.

- **Recommended Changes & Improvements:**
  1. **Snapshot listeners before iteration (L90):** Change `notify` to `const snapshot = [...listeners]; snapshot.forEach(listener => listener());` to avoid potential mutation-during-iteration issues.
  2. **Use a stable broker identifier for `prepared`/`ready` comparisons:** Instead of `===` on the full broker object, consider comparing a stable ID field (e.g., `broker.serverUrl` or `broker.id`) to avoid false negatives from object identity when the same broker is re-fetched.
  3. **Add a defensive check in convenience wrappers:** Wrap the singleton method calls with optional chaining or a null guard (e.g., `loginAccountLaunchCoverController?.prepare?.(broker)`) to handle edge cases during module initialization.
  4. **Document the `markReady(null)` contract more explicitly in the JSDoc (L58–59):** Add a note that consumers must call `markReady(null)` when the cover page unmounts, in addition to unregistering the visual applier, to ensure the ready state is fully cleared.
  5. **Consider adding a `dispose` method:** A single method that resets all internal state (`armCount`, `prepared`, `ready`, `dialogOpened`, `listeners`) would simplify teardown and reduce the risk of stale state from individual unregistration paths.


---
<!-- chunk:m11-c010 in=10696 out=5942 verified=true -->

## `src/features/auth/LoginAccountScreen.tsx` (Lines 1–650 of 918)

---

- **Purpose:** This file renders the visual UI for the trading-account sign-in flow within the RTX5 mobile app. It supports three distinct layouts: (1) a bottom-sheet "Trading Account Required" choice popup for guests who tap Buy/Sell without authentication, (2) a broker-focused login screen with broker branding, and (3) a classic "Login Account" screen. It is purely presentational—no network requests, no business logic—delegating all state management and authentication to `GuestFlowHost.tsx`.

- **Why We Use It:** This is the gateway authentication UI for users who need to log in, create a demo account, or dismiss the auth wall. It is consumed by `GuestFlowHost.tsx` which owns all form state and network orchestration. The component is split into two exported/internal components: `TradeAccountChoiceSheet` (animated bottom sheet for guest flow) and `LoginAccountScreen` (the actual credential entry screen). It abstracts keyboard avoidance, iOS/Android platform differences, Reanimated-driven animations, and safe-area inset management into reusable helper modules (`loginKeyboardAvoidance`, `tradeChoiceSheetAnimation`, `autofillHighlightReset`).

---

### Line-by-Line & Comment Walkthrough

- **L1–22:** File-level header comment block. Describes the three visual variants (choicePopup, broker, login), explains that the component is "purely presentational," holds only local UI state (password toggle, broken-logo fallback, keyboard scroll offsets), and strips raw IP:port suffixes from server names for cleaner display. This documentation is critical for onboarding new developers to understand the separation of concerns between this file and `GuestFlowHost.tsx`.

- **L24–26:** Core React and React Native imports. Pulls in `React`, hooks (`useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`), and numerous React Native primitives: `AccessibilityInfo`, `ActivityIndicator`, `Alert`, `Dimensions`, `Image`, `Keyboard`, `KeyboardAvoidingView`, `LayoutAnimation`, `Linking`, `Platform`, `ScrollView`, `StyleSheet`, `Text`, `TextInput`, `View`, and various event types. Also imports `Ionicons` from `@expo/vector-icons/Ionicons` for icon rendering throughout choice sheet rows.

- **L27:** Safe area context imports: `initialWindowMetrics` and `useSafeAreaInsets` from `react-native-safe-area-context`. These are essential for correct notch/status-bar/navigation-bar handling across iOS and Android.

- **L28–36:** Reanimated imports: `cancelAnimation`, `Easing as ReanimatedEasing`, `executeOnUIRuntimeSync`, `useAnimatedStyle`, `useSharedValue`, `withTiming`, and `SharedValue` type. These enable GPU-accelerated animations for the choice sheet slide-in/slide-out behavior on the UI thread, avoiding JS-thread jank.

- **L37–47:** Animation constants and helper imports from `./tradeChoiceSheetAnimation`: timing durations (`CHOICE_SHEET_OPEN_BACKDROP_MS`, `CHOICE_SHEET_CLOSE_BACKDROP_MS`, etc.), the `isChoiceSheetModalRootSettled` predicate (for detecting when Android's translucent modal has finished expanding), `resolveChoiceSheetEntryTranslateY` (computing entry Y offset), and `resolveStableChoiceSheetInsets` (preventing inset collapse on Frame 0).

- **L48–49:** Custom UI component imports: `FastPressable` (aliased as `Pressable`) for faster touch response, and `Screen` for consistent screen layout structure.

- **L50–51:** Theme imports: `useTheme` for dynamic theme tokens (colors, typography) and `useIsDarkTheme` for dark/light mode detection. These enable the component to adapt colors programmatically.

- **L52:** `useTranslation` import from `../../i18n/useTranslation` for internationalization support—every user-facing string goes through `t()` translation function.

- **L53–54:** Style factory imports: `makeLoginAccountStyles` and `makeBrokerAccountStyles` from separate style modules. This separation allows independent evolution of login vs. broker screen styles.

- **L55–60:** Keyboard avoidance helper imports from `./loginKeyboardAvoidance`: `LOGIN_KEYBOARD_SCROLL_EPSILON_PX` (threshold to avoid unnecessary scroll), `resolveLoginIosKeyboardContainerPadding`, `resolveLoginIosVisibleKeyboardHeight`, and `resolveLoginKeyboardScrollOffset`. These encapsulate complex cross-platform keyboard handling logic.

- **L61:** `useAutofillHighlightReset` import from `./autofillHighlightReset`—a custom hook that detects and resets autofill highlight artifacts, particularly important on Android where password managers auto-populate fields.

- **L62:** Typography constants import: `FONT_SIZE` and `FONT_WEIGHT` from the design system's typography module, ensuring consistent text sizing and weight across the app.

- **L64–80:** Props type definitions. `Props` (L66–80) defines the full interface for `LoginAccountScreen`: `variant` ('login' | 'broker'), optional `choicePopup` boolean, credential fields (`identity`, `password`, `remember`), change handlers (`onIdentityChange`, `onPasswordChange`, `onRememberChange`), state flags (`busy`, `hydrating`, `disabled`, `demoAllowed`), action callbacks (`onSubmit`, `onDemo`, `onBack`, `onChangeBroker`), error/retry/recovery fields, and `preview` mode for display-only rendering. The `preview` prop (L79) is documented via JSDoc as "display-only copy for the pre-built launch cover" where fields don't accept input or autofill and the page doesn't follow the keyboard.

- **L82–93:** `TradeAccountChoiceSheetProps` type: the narrower prop set for the `TradeAccountChoiceSheet` component, including theme tokens (`T`, `isDark`), translation function `t`, `height`, `insets`, `visibleServerName`, `busy`, and three action callbacks (`onDemo`, `onChooseLogin`, `onBack`).

- **L95–167:** `runChoiceSheetOpenOnUI` function: Animates the choice sheet opening. L96–101: Takes `SharedValue` references for backdrop opacity, sheet visibility, and sheet translateY, plus `entryY` (starting Y offset) and `reduceMotion` flag. L102–123: Web/fallback path (no `executeOnUIRuntimeSync`): cancels any running animations, sets visibility to 1, and if `reduceMotion` is true, immediately sets opacity=1 and translateY=0 (instant appearance). Otherwise, starts backdrop fade-in (`withTiming` with `CHOICE_SHEET_OPEN_BACKDROP_MS` duration, cubic ease-out) and sheet slide-up (`withTiming` with `CHOICE_SHEET_OPEN_SLIDE_MS` duration, cubic ease-out). L125–167: Native path using `executeOnUIRuntimeSync` with a `'worklet'` function: same logic as the fallback but runs on the UI thread for smoother animation, canceling existing animations first, then applying the same timing patterns.

- **L169–215:** `runChoiceSheetCloseOnUI` function: Animates the choice sheet closing/dismissing. L170–173: Takes backdrop opacity, sheet translateY, and `exitY` (target Y for slide-out). L174–186: Web/fallback path: fades out backdrop (`CHOICE_SHEET_CLOSE_BACKDROP_MS`, quad ease-in) and slides sheet down (`CHOICE_SHEET_CLOSE_SLIDE_MS`, cubic ease-in). L188–215: Native `executeOnUIRuntimeSync` worklet path: same timing, running on UI thread.

- **L217–222:** JSDoc comment for `TradeAccountChoiceSheet`: explains this is an animated bottom choice sheet shown to logged-out guests who tap Buy/Sell, and that it waits for Android's translucent `<Modal>` to settle before sliding up cleanly at constant 1:1 height to avoid floating-above-tab-bar visual artifacts.

- **L223–234:** Component signature: destructures all props from `TradeAccountChoiceSheetProps` including `T`, `isDark`, `t`, `height`, `insets`, `visibleServerName`, `busy`, `onDemo`, `onChooseLogin`, `onBack`.

- **L235–238:** Color computation: `sheetSurface` (glass2 for dark, `#FFFFFF` for light), `rowTileBg` (subtle background for interactive rows), `rowPressedBg` (darker for pressed state feedback), `backdropTint` (dark overlay opacity varies by theme).

- **L240–243:** Stable inset computation using `resolveStableChoiceSheetInsets` to merge component insets with `initialWindowMetrics?.insets`—prevents Frame 0 transient collapse where SafeAreaProvider hasn't resolved yet. L243: Computes default entry translateY from measured height.

- **L245–255:** Shared values and refs initialization: `backdropOpacity` (shared value, starts at 0), `sheetVisibility` (shared value, starts at 0), `sheetTranslateY` (shared value, starts at default entry Y). Refs for animation state tracking: `hasOpenedRef` (prevents duplicate open animations), `isDismissingRef` (prevents duplicate dismiss), `reduceMotionRef`, `modalRootSettledRef` (initialized to `true` on non-Android), `measuredSheetHeightRef` (card height measurement), `settleTimerRef` (timeout for Android modal settle fallback), `dismissTimerRef` (timeout for dismiss completion callback).

- **L257–276:** `startOpenAnimation` callback: Guards against duplicate opens (`hasOpenedRef` check, L258) and dismisses-in-progress (`isDismissingRef` check, L258). Clears any existing settle timer (L263–266). Computes `entryY` using `resolveChoiceSheetEntryTranslateY` with measured height and component height (L268). Calls `runChoiceSheetOpenOnUI` with all shared values and current reduce-motion state (L269–275). Dependency array: `[backdropOpacity, height, sheetTranslateY, sheetVisibility]`.

- **L278–314:** Initialization `useEffect`: L280–286: Queries `AccessibilityInfo.isReduceMotionEnabled()` asynchronously, stores result in `reduceMotionRef` if component is still active. L288–298: Sets a bounded safety fallback timer using platform-specific constants—`CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS` for Android (handles split-screen/multi-window where modal height doesn't match full screen) or `CHOICE_SHEET_FALLBACK_OPEN_MS` for other platforms. When timer fires, calls `startOpenAnimation`. L300–313: Cleanup function: sets `active = false`, clears settle and dismiss timers, and cancels all three shared value animations to prevent memory leaks and stale animations after unmount.

- **L316–338:** `handleRootLayout` callback: L317: Early returns if already opened or not Android—this is Android-specific layout handling. L320–337: Uses `isChoiceSheetModalRootSettled` to check if the modal root's layout height matches screen height, accounting for the Android translucent modal expansion (~30-55ms delay). When settled, sets `modalRootSettledRef.current = true` and calls `startOpenAnimation` if sheet height is already measured.

- **L340–349:** `handleCardLayout` callback: L341: Stores measured height in `measuredSheetHeightRef`. L346–348: If the sheet hasn't opened yet, the modal root is settled, and the card has positive height, triggers the open animation. This dual-condition approach (root settled AND card measured) ensures both layout prerequisites are met.

- **L351–374:** `handleDismiss` callback: L352: Guards against dismiss if busy or already dismissing. L356: Sets `isDismissingRef` to prevent double-dismiss. L357–360: Clears settle timer. L362–365: If reduce motion is enabled or animation hasn't started yet, calls `onBack()` immediately. L367–368: Otherwise, computes exit Y and runs `runChoiceSheetCloseOnUI` for animated close. L370–373: Sets a dismiss timer using `CHOICE_SHEET_CLOSE_SLIDE_MS` duration to call `onBack()` after the close animation completes. Dependencies include `busy`, `onBack`, `height`, and the shared values.

- **L376–383:** Animated style definitions: `backdropAnimatedStyle` maps `backdropOpacity.value` to opacity. `sheetAnimatedStyle` maps `sheetVisibility.value` to opacity and `sheetTranslateY.value` to translateY transform.

- **L385–452:** JSX render tree. L386–389: Root `View` with `onLayout={handleRootLayout}`, flex layout, `overflow: 'hidden'`. L390–397: Backdrop `Reanimated.View` with `pointerEvents="none"`, absolute fill, backdrop tint color, and `backdropAnimatedStyle`. L398–403: Invisible `Pressable` covering the entire area as dismiss backdrop trigger, with accessibility label "Keep without login". L404–449: Sheet card `Reanimated.View` with comprehensive styling: full width, max height constrained by screen minus top insets, rounded top corners (18px), themed border, shadow configuration (dark mode: higher shadow opacity), and `sheetAnimatedStyle`. L428: Grab handle bar (38×4px, rounded, themed border color). L429: `ScrollView` with `bounces={false}`, no scroll indicator, keyboard tap persistence, and iOS-specific `canCancelContentTouches`. L430–433: Title section with "Trading Account Required" heading and body text showing `visibleServerName`. L434–447: Three choice rows: L435–439: "Create Demo Account" row with school-outline icon, buy-color accent background, description "Instant virtual funds for risk-free trading", and chevron-forward. L440–444: "Login" row with log-in-outline icon, login description, and chevron-forward. L445–447: "Keep without login" row with centered text and border, using `handleDismiss` as onPress handler.

- **L455–456:** `LoginAccountScreen` function signature: `export function LoginAccountScreen(props: Props)`. Comment on L455: "Previous login and broker-account layouts; transport belongs to GuestFlowHost."

- **L457–459:** Theme/context setup: `useTheme()` for theme tokens, `useIsDarkTheme()` for dark mode detection, `useSafeAreaInsets()` for device safe areas, `useWindowDimensions()` for width/height/fontScale, `useTranslation()` for i18n.

- **L461–464:** Style memoization: L463: `loginStyles` via `useMemo` with `makeLoginAccountStyles(T, isDark, stableInsets, width, fontScale)`—dependencies ensure styles regenerate when theme, dark mode, insets, dimensions, or font scale change. L464: `brokerStyles` via `useMemo` with `makeBrokerAccountStyles(T, isDark, stableInsets.top)`—broker styles only depend on top inset (not full insets), suggesting broker layout has a simpler vertical structure.

- **L466–468:** Local UI state: `showPassword` (password visibility toggle), `logoFailed` (broken image fallback), `iosKeyboardHeight` (tracked iOS keyboard height for scroll adjustment).

- **L469–486:** Refs for complex keyboard handling: `scroll` (ScrollView ref), `identityInput` and `passwordInput` (TextInput refs for focus management), `timer` (setTimeout ref for scroll scheduling), `revealFrameRef` (requestAnimationFrame ID), `positions` and `heights` (Record refs tracking layout positions/heights of form elements), `focusedFieldRef` (tracks which field is currently focused: 'identity', 'password', or null), `pendingRevealRef` (flag for pending reveal operations), `iosKeyboardActiveRef` and `iosKeyboardHeightRef` (iOS keyboard state tracking), `androidKeyboardOpenRef` (Android keyboard state), `viewportHeightRef` and `unshrunkViewportHeightRef` (viewport size tracking), `contentHeightRef` and `scrollOffsetRef` (scroll position tracking), `variantRef` (mirrors `props.variant` for use in callbacks that can't close over changing values), `windowDimsRef` (mirrors width/height for dimension tracking).

- **L487–499:** Computed layout values: L487: `brokerScreenBottomInset` = max of stable bottom inset and 8px minimum. L488–489: `brokerScreenBottomInsetRef` mirrors this value for use in callbacks. L490–492: `iosBrokerKeyboardBottomPadding`: only on iOS, non-preview mode, uses `resolveLoginIosKeyboardContainerPadding` with broker screen bottom inset. L493–495: `iosLoginKeyboardBottomPadding`: same but with 0 bottom inset (login variant has no broker card). L496–499: `activeIosKeyboardBottomPaddingRef`: mirrors the appropriate padding based on variant.

- **L501–507:** Autofill highlight reset hook: `useAutofillHighlightReset` configured with fields `['identity', 'password']`, values from props, disabled when busy/preview/web, `enableEmptyShield` on Android non-preview (prevents password manager highlight artifacts), and `blurField` callback to programmatically blur password or identity inputs.

- **L509–554:** `revealFocusedField` callback: L511–512: Gets the currently focused field key, returns early if none. L513–516: Computes `baseOffset` differently for broker vs. login variants—broker uses panel+group positions, login uses form position. L517: Adds field-specific offset to get absolute `fieldTop`. L518: Gets field height with 72px default. L519–527: Computes `actionBottom` (the bottom of the action area) using different fallback chains for broker vs. login variants. L529–539: Computes `effectiveViewportHeight`—for iOS with active keyboard, adjusts viewport to account for keyboard padding. L542–549: Calls `resolveLoginKeyboardScrollOffset` to compute the target scroll Y. L550–551: Early return if target is within epsilon threshold (avoids unnecessary scroll). L553: Scrolls to computed position with animation.

- **L556–579:** `scheduleRevealFocusedField` callback: L557–560: Clears existing timer. L561–563: Cancels any pending animation frame. L565–569: Defines `run` function that requests an animation frame to call `revealFocusedField`. L571–578: If `delayMs > 0`, wraps in setTimeout; otherwise runs immediately. Dependency: `[revealFocusedField]`.

- **L581–586:** Cleanup effects: L582–585: On unmount, clears timer and cancels animation frame. L586: Resets `logoFailed` when `props.logoUrl` changes (retries loading new broker logos).

- **L588–596:** iOS keyboard tracking setup: L591: Early return for preview/choicePopup/web modes—resets keyboard state. L598–600: Guards against missing `Keyboard.addListener` (web compatibility).

- **L602–608:** iOS-specific keyboard measurement: L603: Defines `measureKeyboardHeight` helper that uses `Dimensions.get('window')` with fallback to `windowDimsRef`, measuring keyboard height via `resolveLoginIosVisibleKeyboardHeight`.

- **L610–642:** `applyIosKeyboardHeight` helper: L615: Rounds the next height to nearest integer, clamped to ≥0. L616–618: Early return if change is less than 1px (debounce). L619: Updates `iosKeyboardHeightRef`. L620–623: Updates `activeIosKeyboardBottomPaddingRef` with variant-specific padding. L624–638: Configures `LayoutAnimation` for smooth transitions—uses event duration/easing if available (>10ms threshold), maps easing key to `LayoutAnimation.Types`, falls back to `keyboard` type or `easeInEaseOut`. L640: Calls `setIosKeyboardHeight(rounded)` to trigger re-render. L641: Returns true indicating height changed.

- **L644–650:** iOS keyboard show listener setup: L644: Registers `keyboardWillShow` listener. L645: Detects if keyboard was already open (for differentiation between first open and resize). L646: Sets `iosKeyboardActiveRef` to true. L647: Measures keyboard height from event. L648–649: Comment explains applying container padding directly on open avoids competing LayoutAnimation fighting scrollTo. L650: Begins the conditional logic for applying keyboard height (file continues beyond this slice).

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a presentational component; all network calls are managed by `GuestFlowHost.tsx`.

- **Strengths:**
  - **L24–62:** Excellent modular import organization—separates concerns into dedicated modules (`loginKeyboardAvoidance`, `tradeChoiceSheetAnimation`, `autofillHighlightReset`, style factories), making the codebase maintainable and testable.
  - **L95–167, L169–215:** Dual-path animation implementation (web fallback + native `executeOnUIRuntimeSync` worklet) ensures smooth 60fps animations on all platforms.
  - **L240–243:** Stable inset resolution prevents Frame 0 visual artifacts during modal mounting—a subtle but important UX detail.
  - **L278–314:** Comprehensive cleanup in useEffect (L300–313) prevents memory leaks from dangling timers and cancelled animations.
  - **L316–348:** Android-specific modal root settling logic handles split-screen and multi-window edge cases gracefully.
  - **L351–374:** Proper dismiss guard using both `busy` flag and `isDismissingRef` prevents race conditions during rapid tap sequences.
  - **L435–447:** Accessibility labels on interactive elements (`accessibilityRole="button"`, `accessibilityLabel`) ensure screen reader compatibility.
  - **L501–507:** Autofill highlight reset hook addresses a real-world Android password manager artifact that many apps overlook.
  - **L616–618:** 1px debounce threshold on keyboard height changes prevents excessive re-renders during keyboard animation.

- **Issues, Bugs & Risks:**
  - **L106, L140:** Setting `sheetVisibility.value = 1` without first checking if it was already 1 could cause redundant animation state updates, though this is likely harmless.
  - **L252:** `modalRootSettledRef` initialized to `Platform.OS !== 'android'`—this means on iOS it starts as `true`, but the `handleRootLayout` callback (L316) only runs on Android. This is correct but relies on implicit platform-specific behavior that could confuse developers.
  - **L291–298:** The safety fallback timer uses platform-specific constants but doesn't account for the case where both `settleTimerRef` fires AND `handleRootLayout`/`handleCardLayout` trigger—this is handled by `hasOpenedRef` guard at L258, but the timing interaction is complex.
  - **L484:** `variantRef.current = props.variant` is set outside any effect—it runs on every render. While refs don't cause re-renders, this pattern means the ref always has the latest value even during render, which could be surprising if `revealFocusedField` captures a stale value in a closure created before the render completes.
  - **L504:** `disabled: props.busy || props.preview || Platform.OS === 'web'`—the `Platform.OS === 'web'` check disables autofill detection on web, which is correct since web autofill behavior differs from native, but this could mask web-specific autofill issues.
  - **L631–633:** `(LayoutAnimation.Types as Record<string, any>)?.[easingKey]` uses `any` type assertion, which bypasses TypeScript safety. If `easingKey` is an unexpected string, this could resolve to `undefined` silently.
  - **L650:** The file is truncated at line 650 (of 918 total), so the iOS keyboard listener registration is incomplete—we cannot verify whether all necessary keyboard events (`keyboardWillChangeFrame`, `keyboardDidShow`, `keyboardDidHide`) are properly registered.

- **Recommended Changes & Improvements:**
  - **L484:** Consider moving `variantRef.current = props.variant` into a `useEffect` with `[props.variant]` dependency, or add a comment explaining why the render-phase assignment is intentional and safe.
  - **L631–633:** Replace `Record<string, any>` with a more specific type for `LayoutAnimation.Types` lookup, or add runtime validation for the easing key.
  - **L435–447:** The inline style objects in choice sheet rows are recreated on every render. Consider extracting these into memoized styles or the `brokerStyles`/`loginStyles` factories to reduce allocation pressure during rapid interactions.
  - **L429:** `canCancelContentTouches={Platform.OS === 'ios'}`—the platform-specific behavior should be documented with an inline comment explaining why iOS allows content touch cancellation while Android does not.
  - **General:** The file is 918 lines long and contains two distinct components (`TradeAccountChoiceSheet` and `LoginAccountScreen`). Consider splitting `TradeAccountChoiceSheet` into its own file for better code organization and reusability.


---
<!-- chunk:m11-c011 in=7112 out=3373 verified=true -->

## `src/features/auth/LoginAccountScreen.tsx` (Lines 651–918 of 918)

- **Purpose:** This is the final segment of `LoginAccountScreen.tsx`, a complex React Native login screen component for the RTX5 mobile trading terminal. It handles three distinct layout variants: a "choice popup" sheet for guest users, a "broker-branded" login layout, and a "classic" login layout. The segment covers iOS/Android keyboard-aware scroll management, reusable form sub-components (password eye toggle, remember-me checkbox, credential inputs), server name sanitization, password recovery linking, and the full JSX for all three layout modes.

- **Why We Use It:** This segment completes the login experience for RTX5 users. The keyboard-aware scroll management is critical for mobile trading apps where the keyboard can obscure critical form fields. The three layout variants support different user flows: guests choosing demo vs. login, broker-specific branded login, and the standard login flow. The reusable `input`, `eye`, `remember`, and `feedback` patterns avoid duplication between the broker and classic layouts.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–658:** Inside the iOS `keyboardWillChangeFrame` handler (which starts above this segment), `pendingRevealRef.current` is set to `true` to flag that a reveal animation should happen. If the ScrollView was already shrunk (`wasOpen`) or the height did not change (`!heightChanged`), the focused field is immediately revealed via `scheduleRevealFocusedField(0)` rather than waiting for the `onLayout` event, avoiding a visual jump.

  - **L660–669:** Registers a `keyboardWillChangeFrame` listener (iOS-specific). It guards on `iosKeyboardActiveRef.current` — if the iOS keyboard is not considered active, the handler exits early. It measures the previous and next keyboard heights, applies the new height via `applyIosKeyboardHeight`, and if the keyboard is growing (`nextHeight > prevHeight`) and a field is focused, it schedules a reveal with delay 0.

  - **L671–679:** Registers `keyboardDidShow` for iOS. Sets `iosKeyboardActiveRef.current = true`, measures the settled keyboard height, applies it, and if a focused field exists and either a pending reveal exists or the height changed, it clears the pending flag and schedules the reveal.

  - **L681–685:** Registers `keyboardWillHide` for iOS. Clears `pendingRevealRef.current` and calls `applyIosKeyboardHeight(0, event, true)` — the `true` parameter enables smooth animation so the ScrollView glides back rather than snapping in one frame (per the inline comment).

  - **L687–691:** Registers `keyboardDidHide` for iOS. Resets all keyboard-related refs (`iosKeyboardActiveRef`, `pendingRevealRef`) to false/zero and applies zero keyboard height with no animation.

  - **L693–700:** Cleanup function returned by the `useEffect` for iOS keyboard listeners. Removes all five subscription references (`showSub`, `changeFrameSub`, `didShowSub`, `hideSub`, `didHideSub`) to prevent memory leaks.

  - **L702–708:** Registers `keyboardDidShow` for Android. Sets `androidKeyboardOpenRef.current = true` and, if a field is focused and a reveal is pending, clears the pending flag and schedules the reveal.

  - **L710–713:** Registers `keyboardDidHide` for Android. Resets `androidKeyboardOpenRef` and `pendingRevealRef` to false.

  - **L715–718:** Cleanup function for the Android keyboard listeners path, removing `showSub` and `hideSub`.

  - **L719:** Dependency array for the `useEffect`: `[props.preview, props.choicePopup, scheduleRevealFocusedField]`. The effect re-runs when any of these change.

  - **L721–726:** `handleScroll` callback: extracts `offset.y` from the native scroll event, guards against non-finite values with `Number.isFinite`, and clamps to `Math.max(0, nextY)` into `scrollOffsetRef.current`.

  - **L728–741:** `handleScrollViewportLayout` callback: captures the viewport layout height, stores `unshrunkViewportHeightRef` when the keyboard is not shown (height ≤ 0), and detects shrinking (`viewportShrunk`). If the viewport shrinks by ≥2px and a field is focused with a pending reveal or shrinking, it schedules a reveal to keep the focused field visible above the keyboard.

  - **L743–747:** `handleScrollContentSizeChange` callback: stores the content height in `contentHeightRef` if finite and positive. Used for scroll-to-top logic elsewhere.

  - **L749–764:** `focus(key)` function: sets `focusedFieldRef` and `pendingRevealRef`. On iOS, if the keyboard is already up, immediately schedules the reveal. On Android, only schedules if the keyboard is already open (per the comment on L759–760), waiting for the `onLayout` event on first open to avoid scrolling against an unshrunk viewport.

  - **L766–770:** `blur(key)` function: clears `focusedFieldRef` if the key matches the currently focused field.

  - **L772–786:** Computed values block. `initials` (L773): splits `brokerName` on whitespace, takes the first character of each part, limits to 2 characters, uppercases — a monogram fallback when no logo is available. `hasLogo` (L774): boolean check for a logo URL that hasn't failed. `visibleServerName` (L775–786): a `useMemo` that strips raw IP:port addresses (e.g., `(192.168.1.1:8080)`) and `host:port` parenthesized patterns from `serverName`, falling back to `brokerName` or `brokerId` if the cleaned result is empty or looks like a raw address.

  - **L788–792:** `recovery()` function: opens the broker's HTTPS password recovery URL via `Linking.openURL` if `props.recoveryUrl` is a valid HTTPS string; otherwise shows an `Alert` with a fallback message. Uses `void` to discard the Promise.

  - **L794–799:** `feedback` JSX fragment: renders optional `explanation`, `error`, and `retryMessage` text elements with appropriate accessibility attributes (`accessibilityRole="alert"`, `accessibilityLiveRegion="polite"`).

  - **L801–807:** Reusable UI pieces. `submitContent` (L803): renders an `ActivityIndicator` when `props.busy` is true, with a dynamic `accessibilityLabel`. `eye` (L804): a `Pressable` that toggles `showPassword` state, using `Ionicons` eye/eye-off icons. `remember` (L805–807): a `Pressable` checkbox for remember-password with dynamic check/square-outline icons, disabled when `props.busy` is true.

  - **L809–824:** `input(key, style)` function: renders a `View` containing a fallback caret indicator and a `TextInput`. Uses `autofillReset` helper methods for field shield styling and autofill detection. The `TextInput` has `importantForAutofill="no"`, `autoCapitalize="none"`, `autoCorrect={false}`, `spellCheck={false}`, and `textContentType="none"` to prevent browser/native autofill interference. Uses `key={autofillReset.getFieldKey(key)}` to force re-mount when autofill is detected. The `onFocus`/`onBlur` handlers coordinate with both `autofillReset` and the local `focus`/`blur` functions. `returnKeyType` is `"next"` for identity, `"done"` for password. Identity submission focuses the password field; password submission calls `props.onSubmit`.

  - **L826–839:** Web autofill CSS override. `webAutofillBg` (L826): selects background color based on variant and dark mode. `webAutofillStyle` (L827–839): on Web platform only, injects a `<style>` tag overriding `-webkit-autofill` box-shadow and text-fill-color to remove the yellow/blue browser autofill background, using a 5000s transition to effectively suppress the animation.

  - **L841–858:** Layout 1 — `choicePopup` path (L843–858): renders a `TradeAccountChoiceSheet` component with theme tokens, visibility, demo/login actions, and back navigation. This is shown when a guest taps Buy/Sell and needs to choose between demo, login, or browsing without an account.

  - **L860–892:** Layout 2 — Broker-branded login (L862–892): uses `brokerStyles`, renders a header with back button and broker name, a `KeyboardAvoidingView` wrapping a `ScrollView` with `onLayout`/`onContentSizeChange`/`onScroll` handlers, a broker summary card with logo/initials, feedback section, optional demo account panel, a login panel with identity/password fields, server picker, remember-me checkbox, forgot-password link, and submit button. Uses `latencyLabel="auth.login.submit"` and `latencyBudgetMs={100}` for performance tracking.

  - **L894–917:** Layout 3 — Classic login (L896–917): uses `loginStyles`, renders header with back button and "Login Account" title, a `KeyboardAvoidingView` + `ScrollView` with the same keyboard-aware handlers, a section title, a form container with broker server picker (avatar + broker ID + server name + chevron), identity/password fields with dividers, remember-me checkbox, submit button, and conditional demo registration prompt or disabled-demo message.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `props.recoveryUrl` (L790): HTTPS URL opened via `Linking.openURL` for broker password recovery. No direct REST call in this segment — the URL is provided as a prop and opened in the browser.
  - No other backend URLs, WebSocket events, or binary TCP protocols in this segment.

- **Strengths:**
  - **L651–700:** Thorough iOS keyboard event handling with five separate listeners (`keyboardWillShow`, `keyboardWillChangeFrame`, `keyboardDidShow`, `keyboardWillHide`, `keyboardDidHide`) covering all iOS edge cases, with proper cleanup in the return function (L693–699).
  - **L775–786:** Robust server name sanitization that handles multiple IP/port patterns and falls back gracefully.
  - **L789–792:** HTTPS-only validation for the recovery URL prevents `javascript:` URI injection via a malformed `recoveryUrl` prop.
  - **L797:** Proper accessibility with `accessibilityRole="alert"` and `accessibilityLiveRegion="polite"` on error messages.
  - **L809–824:** The `autofillReset` pattern with dynamic key remounting is a clever workaround for React Native's autofill handling.
  - **L887, L912:** Performance instrumentation with `latencyLabel` and `latencyBudgetMs` for tracking submit button responsiveness.
  - **L723:** `Number.isFinite` guard prevents NaN/Infinity values from corrupting scroll offset tracking.

- **Issues, Bugs & Risks:**
  - **L730:** `if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;` — the early return skips setting `viewportHeightRef.current`, which means if a valid layout arrives after an invalid one, `prevHeight` will be stale. This is likely intentional but should be documented.
  - **L736:** `viewportShrunk` detection uses `prevHeight > 0 && nextHeight < prevHeight - 1` — the `-1` threshold accounts for sub-pixel rounding but could miss small shrinks on high-DPI screens. This is a minor concern.
  - **L773:** `props.brokerName.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase()` — if `props.brokerName` is empty string, `split(/\s+/)` produces `['']`, so `part[0]` is `undefined`, and `join('')` will include the string `"undefined"`. This is a latent bug for empty broker names.
  - **L790:** `Linking.openURL` can throw/reject if the URL is unreachable or the device can't handle it; the `void` discards the promise but doesn't handle rejections, potentially causing unhandled promise rejection warnings.
  - **L820:** `importantForAutofill="no"` is an iOS 17+ attribute; older iOS versions may ignore it, and Android uses `autocomplete` attributes differently. The `textContentType="none"` on L821 similarly may not suppress autofill on all platforms.
  - **L829–838:** The `5000s` transition on the web autofill style is a hack that works but could theoretically cause rendering issues on very slow devices. The `@ts-ignore` suppresses type checking, which is acceptable for a web-only CSS override but reduces type safety.
  - **L854:** `onChooseLogin={() => (props.onChooseLogin ?? props.onSubmit)()}` — if both `onChooseLogin` and `onSubmit` are undefined, this will throw a runtime error. No null guard.
  - **L803:** `props.hydrating` is used in the `ActivityIndicator` label but is not in any dependency array visible in this segment (presumably defined earlier in the file).

- **Recommended Changes & Improvements:**
  - **L773:** Guard against empty `brokerName`: `const initials = props.brokerName ? props.brokerName.split(/\s+/).filter(Boolean).map(part => part[0]).join('').slice(0, 2).toUpperCase() : '??';` — the `filter(Boolean)` removes empty strings from consecutive whitespace.
  - **L790:** Wrap `Linking.openURL` in a try/catch or `.catch()` handler: `Linking.openURL(props.recoveryUrl).catch(() => Alert.alert(t('Error'), t('Unable to open recovery page.')))`.
  - **L854:** Add null safety: `onChooseLogin={() => (props.onChooseLogin ?? props.onSubmit ?? (() => {}))()}`.
  - **L820:** Consider adding `autocomplete="off"` as an additional Android-specific attribute alongside the existing controls.
  - **General:** Extract the duplicated ScrollView configuration (L869 vs L901) into a shared helper to reduce the risk of divergence between the two layouts as features are added.


---
<!-- chunk:m11-c012 in=6210 out=7728 verified=true -->

## `src/features/auth/loginAccountStyles.ts` (Lines 1–425 of 425)

- **Purpose:** This file provides a factory function `makeLoginAccountStyles` that constructs the complete React Native `StyleSheet` for the standard `variant="login"` layout of `LoginAccountScreen.tsx`. It covers the header bar, section title/subtitle, broker selector, login/password input fields, "Remember me" checkbox, login button, register-account prompt footer, and a success/error modal. The styles are parameterized by theme colors (`ThemeColors`), a dark-mode flag, safe-area insets, device width, and accessibility font scale, enabling responsive and accessible rendering across diverse phone form factors and user preferences.

- **Why We Use It:** Extracting the login screen's styles into a dedicated factory function decouples presentation concerns from the screen component logic. Callers include `LoginAccountScreen.tsx` (and potentially other login variant screens). The factory pattern allows different layout variants (e.g., `variant="guest"`) to have their own style modules without bloating a single monolithic style file. This is a standard RN pattern for theme-driven, device-adaptive layouts.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–10:** File header comment block. Describes the file's purpose in simple terms: building the React Native StyleSheet for `LoginAccountScreen.tsx`. Mentions key visual elements (header bar, title/subtitle, broker selector, inputs, checkbox, button, modal) and the responsive dimensions (dark/light themes, safe-area insets, font scaling). The `====` delimiters provide visual separation in the source tree.

  - **L12–15:** Import block. L12 imports `StyleSheet` from `react-native` — the core RN API for creating optimized native style sheets. L13 imports the `EdgeInsets` type from `react-native-safe-area-context` for safe-area-aware padding. L14 imports `ThemeColors` from a glass-themed module — the design system's color token interface. L15 imports `FONT_SIZE` and `FONT_WEIGHT` from a shared typography module, ensuring consistent type sizing and weight across the app.

  - **L17–18:** Function signature. `makeLoginAccountStyles` is exported and accepts five parameters: `T: ThemeColors` (the active color palette), `isDark: boolean` (dark mode flag), `insets: EdgeInsets` (safe-area insets), `width: number` (device screen width), and `fontScale: number` (accessibility font scaling factor). The function returns a `StyleSheet.NamedStyles` object. The comment on L17 explains this creates the themed stylesheet for the standard login layout.

  - **L19–25:** Derived local variables for theme-adaptive and device-adaptive styling. L20: `pageBg` is set directly to `T.bg` — the theme's background color for the page. L21: `fieldBg` uses `T.glass1` in dark mode or hardcoded `'#FFFFFF'` in light mode — input field backgrounds with a glassmorphic feel in dark mode. L22: `fieldBorder` uses `T.border` in dark mode or `'#DFE7F1'` (a light blue-gray) in light mode for input borders. L23: `shadowColor` is `'#000000'` in dark mode (effectively invisible) or `T.textDark` in light mode for visible shadows. L24: `secondaryText` is `'#93C5FD'` (light blue) in dark mode or `T.trading.buy.primary` (green) in light mode — used for the "Register Account" link color. L25: `pageGutter` is `20` if effective width (minus safe-area insets) is below 360px, otherwise `34` — tighter horizontal padding on narrow phones.

  - **L27–35:** `bg` style. L29: `flex: 1` fills available space. L30: `backgroundColor: T.bg` sets the page background. L31–33: `paddingTop`, `paddingLeft`, `paddingRight` use safe-area insets to avoid notches, status bars, and gesture indicators. Note: `paddingBottom` is not set here — it's handled by `scrollContent` instead.

  - **L37–40:** `container` style. A simple flex container with `flex: 1` and `backgroundColor: pageBg`. This wraps the scrollable content area inside the safe-area-padded background.

  - **L42–48:** `headerRow` style (comment on L42 labels it "Header"). L43: `flexDirection: 'row'` for horizontal layout. L44: `alignItems: 'center'` vertically centers children. L45: `paddingHorizontal: 20` — fixed horizontal padding. L46: `paddingVertical: 8` — small vertical padding for compactness.

  - **L50–58:** `backBtn` style. L51: `width: 40`, L52: `height: 40` — square 40×40 touch target. L53: `borderRadius: 20` — circular shape (half of width). L54–55: `alignItems: 'center'`, `justifyContent: 'center'` — centers the back arrow icon. L56: `marginRight: 8` — spacing before the header title. L57: `backgroundColor: T.glass1` — themed glass background.

  - **L60–67:** `headerTitle` style. L61: `flex: 1` — takes remaining width. L62: `minWidth: 0` — prevents overflow on long titles (flex shrink override). L63: `color: T.text` — themed text color. L64: `fontSize: FONT_SIZE.heading` — heading-level size. L65: `fontWeight: FONT_WEIGHT.medium` — medium weight. L66: `letterSpacing: 0` — explicitly resets to zero for consistency.

  - **L69–72:** `scrollContent` style. L70: `paddingTop: 20` — spacing above the first content element. L71: `paddingBottom: Math.max(36, insets.bottom + 16)` — dynamic bottom padding ensuring at least 36px or safe-area bottom inset + 16px, whichever is larger. This handles the bottom gesture bar area on iPhone X+ devices.

  - **L74–91:** Section title styles. L75–82: `sectionTitleContainer` — full width, max 760px, centered (`alignSelf: 'center'`), horizontal padding uses `pageGutter`, bottom padding 30px for spacing below the title/subtitle block. L84–91: `sectionTitle` — themed color, heading size, `lineHeight: 28`, semibold weight (`FONT_WEIGHT.uiSemibold`), left-aligned text, zero letter spacing.

  - **L93–99:** `sectionSubtitle` style. L94: `color: T.textSub` — secondary text color. L95: `fontSize: FONT_SIZE.lg`. L96: `lineHeight: 21`. L97: `fontWeight: FONT_WEIGHT.regular`. L98: `marginTop: 12` — spacing between title and subtitle.

  - **L101–108:** `formContainer` style. L102–103: `width: '100%'`, `maxWidth: 760` — same centering constraints as section title container. L104: `alignSelf: 'center'`. L105: `paddingHorizontal: pageGutter`. L106: `marginTop: 0` — explicitly zero (no gap above form, relies on `sectionTitleContainer.paddingBottom` for spacing).

  - **L110–113:** `fieldBlock` style. L112: `marginBottom: 14` — vertical spacing between form field groups. This wraps each label+input pair.

  - **L115–133:** `inputRow` style — the container for each input field row. L116–117: full width, row layout. L118: `alignItems: 'center'` — vertical centering. L119: `minHeight: 58` — minimum height for touch target compliance (Apple HIG recommends 44pt minimum). L120: `paddingVertical: 0`. L121: `paddingLeft: 14`. L122: `paddingRight: 12` — slightly asymmetric for visual balance. L123: `marginBottom: 0` — spacing handled by parent `fieldBlock`. L124–126: `borderWidth: 1`, `borderColor: fieldBorder`, `borderRadius: 8` — rounded bordered container. L127: `backgroundColor: fieldBg`. L128–132: Shadow properties — `shadowColor` uses the computed value, `shadowOpacity` is 0 in dark mode (invisible) and 0.035 in light mode (subtle), `shadowRadius: 8`, `shadowOffset: { width: 0, height: 3 }`. L132: `elevation: isDark ? 0 : 1` — Android elevation shadow, only in light mode.

  - **L135–139:** `brokerInputRow` style. L136: `minHeight: Math.max(80, Math.ceil(80 * fontScale))` — dynamically scales with accessibility font settings, minimum 80px. L137: `paddingVertical: 12`. L138: `alignItems: 'center'`. This is a taller row for the broker selector which contains both a label and the broker name/logo.

  - **L141–148:** `inputLabel` style. L142: `color: T.text`. L143: `fontSize: FONT_SIZE.base`. L144: `lineHeight: 18`. L145: `fontWeight: FONT_WEIGHT.medium`. L146: `marginBottom: 8` — gap between label and input. L147: `backgroundColor: 'transparent'` — ensures no background behind the label text.

  - **L150–167:** `input` style — the actual `TextInput` component inside the row. L151: `flex: 1` — fills remaining horizontal space. L152: `minWidth: 0` — allows shrinking below content width. L153: `color: T.text`. L154: `fontSize: FONT_SIZE.xl`. L155: `lineHeight: 22`. L156: `fontWeight: FONT_WEIGHT.regular`. L157–159: `padding: 0`, `paddingHorizontal: 0`, `margin: 0` — strips all default input padding/margins. L160: `textAlignVertical: 'center'` — vertically centers text (Android-specific). L161–164: `backgroundColor: 'transparent'`, `borderWidth: 0`, `borderColor: 'transparent'`, `borderRadius: 0` — makes the input itself invisible; the visual container is the parent `inputRow`. L165–166: `shadowOpacity: 0`, `elevation: 0` — removes any inherited shadow.

  - **L169–173:** `fieldValueColumn` style. L170: `flex: 1`. L171: `minWidth: 0`. L172: `justifyContent: 'center'` — vertically centers stacked content (label above input). This is a column wrapper inside the input row for fields that have both a label and an input stacked vertically.

  - **L175–179:** `stackedInput` style. L176: `height: Math.max(40, Math.ceil(22 * fontScale + 16))` — scales with font accessibility, with a minimum height of 40. The formula `22 * fontScale + 16` scales the 22px base content height proportionally. L177: `minHeight: 40` — redundant with the Math.max floor but provides an extra safety net. L178: `marginTop: 0`.

  - **L181–186:** `brokerInput` style. L182: `flex: 0` — does not grow to fill space. L183: `height: Math.max(25, Math.ceil(22 * fontScale + 3))` — scales with font, minimum 25px. L184: `minHeight: 25`. L185: `marginTop: 0`. This is specifically for the broker name text displayed alongside the broker logo.

  - **L188–198:** Broker picker button. L189–198: `brokerPickerBtn` — 36×36 circular button (`borderRadius: 18`), centered content, `marginLeft: 8`, transparent background. This is the dropdown chevron/arrow for the broker selector.

  - **L200–202:** `brokerPickerBtnPressed` style. L201: `opacity: 0.78` — visual feedback when the broker picker button is pressed.

  - **L204–220:** Broker inline hint styles. L204–210: `brokerInlineHint` — secondary text color, small font size, regular weight, lineHeight 16, marginTop 1. This displays helper text below the broker selector. L212–214: `brokerInlineHintError` — overrides color to `T.trading.sell.primary` (red/sell color) for error states. L216–220: `brokerHealthStatusSlot` — `minHeight: 0` with the comment on L217–218 explaining: "An empty status must not shift the broker name away from the logo's center. The row can grow when a checking/error message is present." This prevents layout shift when no broker health status is available.

  - **L222–227:** `fieldDivider` style. L224: `height: 0`, L225: `backgroundColor: 'transparent'`, L226: `marginLeft: 0`. This is effectively a zero-height invisible divider between fields — likely a placeholder for structural consistency.

  - **L229–238:** `eyeIconBtn` style. L230–237: 36×36 circular button with centered content, `marginLeft: 8`, transparent background. This is the password visibility toggle (eye icon).

  - **L240–272:** Broker logo badge and leading icons. L241–245: `inputLeadingIcon` — 32px width, centered text, marginRight 10. L247–256: `brokerAvatar` — 32×32, borderRadius 9 (slightly rounded square, not full circle), centered content, marginRight 10, `overflow: 'hidden'` to clip logo images, adaptive background color (`rgba(255,255,255,0.06)` in dark, `'#F8FAFC'` in light). L258–260: `brokerAvatarFallback` — green background (`T.trading.buy.primary`) for when no logo image is available. L262–265: `brokerAvatarImage` — 24×24 image within the 32×32 container. L267–272: `brokerAvatarInitials` — white text, extra-small font, medium weight, for fallback text initials when no logo exists.

  - **L274–290:** Checkbox styles. L275–282: `checkboxRow` — row layout, centered vertically, aligned to flex-start, marginTop 2, marginBottom 14, paddingVertical 2. L284–290: `checkboxText` — `flexShrink: 1` allows text to wrap, secondary color, base font size, regular weight, marginLeft 12 for spacing from the checkbox.

  - **L292–320:** Login button styles. L293–307: `loginBtn` — green background (`T.trading.buy.primary`), minHeight 56, padded, borderRadius 10, centered content, green shadow for a "glow" effect (shadowOpacity 0.3, radius 16, offset {0,8}), Android elevation 6. L309–311: `loginBtnPressed` — opacity 0.85 for press feedback. L313–320: `loginBtnText` — white color, xl font size, semibold weight, centered, flexShrink 1.

  - **L322–358:** Register account prompt footer styles. L323–329: `registerPromptRow` — row layout, wrapping enabled, centered, marginTop 16. L331–337: `registerPromptText` — secondary color, medium font size, regular weight, centered. L339–347: `registerAccountBtn` — row layout, centered, minHeight 32, paddingHorizontal 6, marginLeft 4, transparent background. L349–351: `registerAccountBtnPressed` — opacity 0.82. L353–358: `registerAccountText` — uses `secondaryText` (the theme-adaptive blue/green color computed on L24), medium font size, semibold weight.

  - **L360–367:** Modal overlay. L362: `StyleSheet.absoluteFillObject` — fills the entire screen. L363: dark semi-transparent background (`rgba(0, 0, 0, 0.6)`). L364: `justifyContent: 'center'` — centers the modal vertically. L365–366: `zIndex: 999`, `elevation: 999` — high stacking order to appear above all other content.

  - **L369–377:** `successModal` — the success/error dialog card. L370: `width: '100%'`. L371: `maxWidth: 340` — constrained width. L372: `backgroundColor: T.glass2` — glassmorphic background. L373–375: `borderRadius: 24`, `borderWidth: 1`, `borderColor: T.borderMedium`. L376: Shadow properties (all on one line): `shadowColor: '#000'`, `shadowOffset: { width: 0, height: 8 }`, `shadowOpacity: 0.2`, `shadowRadius: 24`, `elevation: 12`.

  - **L379–407:** Success modal content styles. L379–382: `successModalContent` — padding 24, centered items. L384–392: `successIconBox` — 64×64 circle (borderRadius 32), green background (`'#34C759'` — iOS system green), centered content, marginBottom 16. L394–399: `successTitle` — themed text color, heading font size, semibold weight, marginBottom 8. L401–407: `successDesc` — secondary text color, base font size, centered, marginBottom 24, lineHeight 20.

  - **L409–421:** Success button styles. L409–415: `successBtn` — accent background color (`T.accent`), full width, vertical padding 14, borderRadius 12, centered. L417–421: `successBtnText` — white color, xl font size, semibold weight.

  - **L423–425:** Closing brace of the function and trailing blank lines.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation/style file with no network calls.

- **Strengths:**
  1. **L25:** Dynamic gutter calculation based on device width (`width - insets.left - insets.right < 360`) ensures proper layout on narrow phones while using comfortable spacing on wider screens.
  2. **L136, L176, L183:** Font-scale-aware dimensions (`Math.max(floor, Math.ceil(base * fontScale + padding))`) demonstrate strong accessibility compliance — the layout scales with the user's system font size setting.
  3. **L217–219:** The `brokerHealthStatusSlot` with `minHeight: 0` explicitly prevents layout shift when broker health status is empty — a thoughtful UX detail that avoids jarring reflows.
  4. **L128–132:** Platform-aware shadow handling with conditional opacity/elevation based on dark/light mode ensures visual polish on both iOS and Android.
  5. **L161–166:** Stripping all inherited visual properties from the `input` style (`transparent` bg, `0` border, `0` shadow) ensures the input is visually seamless within its container — a common but often overlooked RN pattern.

- **Issues, Bugs & Risks:**
  1. **L23:** `shadowColor` uses `T.textDark` in light mode. If `T.textDark` is a very dark color with full alpha, the shadow may be heavier than intended. This is a design concern rather than a bug, but it could produce inconsistent shadow appearance if `T.textDark` changes.
  2. **L24:** `secondaryText` is `'#93C5FD'` in dark mode — a hardcoded light blue. If the theme's brand colors change, this hardcoded value could become inconsistent. Consider using a theme token instead.
  3. **L376:** All shadow properties are compressed onto a single line (`shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.2, shadowRadius: 24, elevation: 12`). This is a readability concern — the line is very long and harder to scan compared to multi-line shadow definitions elsewhere in the file.
  4. **L388:** `successIconBox` uses a hardcoded `'#34C759'` green. This is the iOS system green and may not match the app's theme in all scenarios. If the design system changes, this could become stale.
  5. **L384–392:** The success modal uses `successIconBox` with a green background, but there's no corresponding error-state variant defined here (e.g., red background for errors). If the modal is reused for error states, a different color would be needed, which isn't provided by this file.
  6. **L71:** `Math.max(36, insets.bottom + 16)` — if `insets.bottom` is unexpectedly large (e.g., on a device with a very large bottom safe area), the padding could become excessive. This is an edge case but worth monitoring.
  7. **L132:** `elevation: isDark ? 0 : 1` — on Android, elevation affects touch ripple rendering. Setting elevation to 0 in dark mode might flatten the touch feedback. This is a minor visual inconsistency between dark and light mode touch interactions.

- **Recommended Changes & Improvements:**
  1. Replace hardcoded `'#93C5FD'` (L24) and `'#34C759'` (L388) with theme tokens from the design system to maintain consistency across theme changes.
  2. Split L376's compressed shadow properties onto separate lines for readability, matching the pattern used in `inputRow` (L128–132).
  3. Consider adding an `errorIconBox` variant style with a red background for error states, since the modal appears to be used for both success and error feedback.
  4. Add JSDoc comments to the exported function documenting the expected parameter ranges (e.g., `fontScale` typically ranges from 0.85 to 2.0).

---

## `src/features/auth/loginBrokerPresentation.ts` (Lines 1–63 of 63)

- **Purpose:** This file provides a shared helper that resolves broker identity information (broker ID, display name, server name, and logo URL) for the login screen's broker selector. It ensures that both the real login modal (`GuestFlowHost`) and the pre-built `LoginAccountLaunchCover` display identical broker visuals, preventing any mismatch between what the user sees in the launch cover versus the actual login dialog.

- **Why We Use It:** The broker selection on the login screen requires mapping raw `BrokerDirectoryResult` data and `PublicBrokerContext` into a clean, presentation-ready shape (`LoginBrokerPresentation`). This abstraction exists because two separate UI components need the same broker display information, and centralizing the resolution logic prevents drift between their renderings. The `WeakMap` cache on L28 avoids redundant re-computation of broker directory rows when the user switches between brokers without the directory changing.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–13:** File header comment block. Describes the file's purpose: resolving broker ID, display name, server name, and logo URL for the Login screen. Explains that both `GuestFlowHost` and `LoginAccountLaunchCover` use this helper. The "HOW IT WORKS" section (L10–12) explains the caching strategy: `WeakMap` keyed by `directory.entries` prevents re-sorting/re-parsing on repeated broker taps.

  - **L15–17:** Import block. L15: imports `BrokerDirectoryResult` type from `../../api/broker` — the type representing the broker directory API response. L16: imports `PublicBrokerContext` type from `../../state/publicBrokerContext` — the state shape for the currently selected public broker. L17: imports `buildBrokerDirectoryRows` from `../settings/BrokersScreen/brokerDirectoryRows` — a helper that transforms raw broker entries into displayable rows.

  - **L19–24:** `LoginBrokerPresentation` type definition. Exported as a `Readonly<>` type with four fields: `brokerId: string`, `brokerName: string`, `serverName: string`, `logoUrl: string | undefined`. The `Readonly` wrapper ensures consumers cannot mutate the resolved presentation data. The `logoUrl` is `string | undefined` because not all brokers may have a logo image available.

  - **L26–28:** `rowsByDirectoryEntries` — a module-scoped `WeakMap<object, ReturnType<typeof buildBrokerDirectoryRows>>`. The comment on L26–27 explains the caching rationale: "The rows change only with the directory itself, while the dialog asks for them on every broker selection and the copy on every touched broker." Using a `WeakMap` ensures the cache is garbage-collected when the `entries` array is no longer referenced, preventing memory leaks. The key is the `entries` object reference (identity-based), so if the directory is re-fetched and a new array is created, the cache naturally misses.

  - **L30–40:** `directoryRows` — a private helper function that returns cached or freshly-computed broker directory rows. L31: `const entries = directory?.entries` — extracts the entries array with optional chaining. L32: `if (!entries) return buildBrokerDirectoryRows(entries)` — **⚠️ Potential bug**: when `entries` is undefined/null, it still calls `buildBrokerDirectoryRows(entries)` with the undefined value, rather than returning early. This could throw or produce unexpected results depending on `buildBrokerDirectoryRows`'s handling of undefined input. L33: `let rows = rowsByDirectoryEntries.get(entries)` — looks up the cached result. L34–37: If not cached, computes `buildBrokerDirectoryRows(entries)`, stores it in the `WeakMap` with `entries` as key. L39: Returns the rows.

  - **L42–47:** JSDoc comment for `resolveLoginBrokerPresentation`. Explains the function's purpose: provides broker identity for the login page, used by both the authentication dialog and the launch cover, ensuring the launch cover's first frame matches the dialog's content.

  - **L48–51:** Function signature. `resolveLoginBrokerPresentation` is exported and takes two parameters: `directory: BrokerDirectoryResult | undefined` (the broker directory data) and `context: Pick<PublicBrokerContext, 'brokerId' | 'name' | 'apiBase'> | null | undefined` (the selected broker's context). The `Pick` utility type extracts only the fields needed for presentation. The `| null | undefined` on context allows the function to be called even when no broker is selected yet.

  - **L52–53:** Broker record resolution. L52: First attempts to find a `selectableServers` entry matching both `broker_id` AND `market_api_url` (the full match). L53: Falls back to matching only `broker_id` using `??` (nullish coalescing). This two-tier matching handles cases where the API base URL might differ (e.g., different servers for the same broker) or where only the broker ID is available. The `??` operator is used instead of `||` to only fallback on `null`/`undefined`, not on other falsy values.

  - **L54:** Row resolution. `selectedRow` is found by searching the cached/processed directory rows for a match on both `brokerId` and `serverUrl`. This uses the processed rows (via `directoryRows(directory)`) rather than raw entries, ensuring the display names and logos come from the same transformation pipeline used elsewhere in the app.

  - **L56–61:** Return object construction. L57: `brokerId` defaults to `''` if context is null/undefined. L58: `brokerName` defaults to `''`. L59: `serverName` uses `selectedRow?.server` if available, falls back to `context?.name`, then to `''` — a three-tier fallback ensuring something is always displayed. L60: `logoUrl` is passed through directly from `selectedRow` (may be undefined if no logo is configured).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure data transformation function with no network calls. However, it depends on the `BrokerDirectoryResult` type which represents the response from a broker directory API endpoint, and `PublicBrokerContext` which carries `apiBase` (a backend URL). The actual API calls are in `../../api/broker`.

- **Strengths:**
  1. **L28:** `WeakMap` usage is an excellent memory-safe caching pattern. When the `entries` array is garbage-collected (e.g., after navigating away from the broker selection screen), the cached rows are automatically cleaned up without manual invalidation.
  2. **L52–53:** The two-tier broker matching (first by `broker_id` + `market_api_url`, then by `broker_id` alone) handles multi-server broker scenarios gracefully, with `??` (nullish coalescing) correctly distinguishing `null`/`undefined` from other falsy values.
  3. **L59:** Three-tier fallback for `serverName` (`selectedRow?.server` → `context?.name` → `''`) ensures the UI always has a meaningful label to display, even when the directory data is incomplete.
  4. **L19–24:** The `Readonly<>` type wrapper prevents accidental mutation of the presentation data, enforcing immutability at the type level.
  5. **L30–40:** The `directoryRows` caching helper encapsulates the cache logic, keeping `resolveLoginBrokerPresentation` clean and focused on the resolution logic.

- **Issues, Bugs & Risks:**
  1. **L32 (Critical Bug):** `if (!entries) return buildBrokerDirectoryRows(entries)` — when `entries` is `undefined` (because `directory` is undefined or `directory.entries` is missing), the function calls `buildBrokerDirectoryRows(undefined)`. This will likely throw a runtime error or return unexpected results depending on `buildBrokerDirectoryRows`'s implementation. The intent was probably to return early with an empty result or return `buildBrokerDirectoryRows([])`. This is a **null-safety bug** that could crash the login screen when no broker directory is loaded.
  2. **L52–53:** If `context?.brokerId` is `undefined`, the `find` callbacks will search for `row.broker_id === undefined`, which will never match any valid row, so `selectedRecord` will be `undefined`. This is handled gracefully by the fallback on L59, but the `find` operations on L52–53 still execute unnecessarily. A guard clause for `context == null` would be more efficient.
  3. **L54:** The `find` on `selectedRow` depends on `selectedRecord` being non-null. If `selectedRecord` is `undefined`, then `selectedRecord?.broker_id` is `undefined`, and the find searches for `row.brokerId === undefined` — again, unlikely to match. This is technically correct but wasteful.

- **Recommended Changes & Improvements:**
  1. **Fix L32:** Change `if (!entries) return buildBrokerDirectoryRows(entries)` to either `if (!entries) return []` (return empty array) or `if (!entries) return buildBrokerDirectoryRows([])` depending on whether `buildBrokerDirectoryRows` handles empty arrays gracefully.
  2. Add an early return guard for `context == null` before L52, returning a default `LoginBrokerPresentation` with empty strings and undefined logo, to avoid unnecessary `find` operations.
  3. Add a unit test that calls `resolveLoginBrokerPresentation(undefined, null)` to verify the null-safety fix and ensure the function doesn't crash with missing data.
  4. Consider adding `Readonly<>` to the return type annotation of the function signature (L48–51) to make the immutability contract explicit at the function boundary, not just at the type alias level.


---
<!-- chunk:m11-c013 in=6624 out=7647 verified=true -->

## `src/features/auth/loginKeyboardAvoidance.ts` (Lines 1–238 of 238)

- **Purpose:** This module provides pure (zero React Native dependency) layout math functions for keeping the login screen's focused input fields and submit button visible above the on-screen keyboard on both iOS and Android. It handles iPad floating/split keyboards, QuickType toggle micro-jumps, and edge cases on compact or landscape screens. It is a utility module consumed by a React Native login screen component to compute `ScrollView` offsets and `paddingBottom` values dynamically.

- **Why We Use It:** Extracting keyboard-avoidance geometry into a pure, stateless module (no RN imports) enables deterministic unit testing in Node.js without a simulator or device. The login screen is a critical entry point for all broker connections; keyboard occlusion bugs directly block user onboarding. Platform-specific keyboard behavior (especially iOS translucent keyboards and iPad split-screen) is notoriously inconsistent, so centralizing the logic with thorough edge-case handling is essential.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–13:** File-level documentation block. Explains the module's purpose: pure layout math for login keyboard avoidance on iOS and Android. Notes the rationale for zero RN imports — enabling unit testing in Node and covering iPhone/iPad/Android portrait, landscape, QuickType-resize, and small-screen edge cases.

  - **L15–19:** `KeyboardEndCoordinates` type definition. An optional-fields object modeling the iOS keyboard `endCoordinates` structure: `height` (keyboard height), `width` (keyboard width, relevant for iPad floating keyboards), and `screenY` (top Y position of the keyboard on screen). All fields are optional to handle incomplete or missing data from the native bridge.

  - **L21–40:** `LoginKeyboardScrollInput` type. A comprehensive input contract for the scroll offset computation: `fieldTop` (Y position of the focused field block), `fieldHeight` (measured height of label + input shell), optional `actionBottom` (bottom of the submit button/card), `viewportHeight` (visible ScrollView height above keyboard), optional `contentHeight` (total scrollable content), optional `currentScrollOffset` (prevents unnecessary jumps), `topGap`/`bottomGap` (breathing room constants), and `actionTolerance` (QuickType toggle tolerance). Each field has JSDoc comments explaining its role.

  - **L42–45:** Exported constant defaults: `LOGIN_KEYBOARD_TOP_GAP_PX = 12`, `LOGIN_KEYBOARD_BOTTOM_GAP_PX = 16`, `LOGIN_KEYBOARD_ACTION_TOLERANCE_PX = 12`, `LOGIN_KEYBOARD_SCROLL_EPSILON_PX = 3`. These provide configurable breathing room and tolerance values used as defaults throughout the computation functions.

  - **L47–53:** JSDoc for `resolveLoginIosVisibleKeyboardHeight`. Documents the function's purpose: computing the visible bottom-docked iOS keyboard height from UIKit `endCoordinates`. Notes three rules: (1) `screenY >= windowHeight` means keyboard is closing/hidden → return 0, (2) iPad floating keyboards (`width < 72%` of window) return 0, (3) undocked/split keyboards return 0.

  - **L54–58:** Function signature for `resolveLoginIosVisibleKeyboardHeight`. Takes optional `endCoordinates`, optional `windowHeight`, and optional `windowWidth`, returning a `number`. All parameters are optional for defensive handling of missing native data.

  - **L59–66:** Computes `rawHeight` and `rawWidth` from `endCoordinates`. Both use `typeof` + `Number.isFinite()` guards with `Math.max(0, ...)` to clamp negative values to 0 and fall back to 0 for invalid inputs. This defensive pattern handles native bridge edge cases where coordinates might be `undefined`, `NaN`, or negative.

  - **L67–70:** Computes `screenY` from `endCoordinates?.screenY` (no clamping needed — used only for comparison). Computes `hasWindowWidth` (validates `windowWidth` is a positive finite number) and `isTabletWindow` (window width ≥ 600 pixels, matching the standard iPad breakpoint).

  - **L72–75:** iPad floating keyboard check. If the device is a tablet window AND the keyboard width is less than 72% of the window width AND > 0, returns 0 immediately. The comment explains that floating iPad keyboards hover mid-screen rather than docking to the bottom edge, so reserving space would create a visual gap.

  - **L77–91:** Handles `screenY`-based overlap computation. First checks all three values are valid finite numbers and `windowHeight > 0` (L78–83). Then checks for undocked/split iPad keyboards: if `isTabletWindow` AND `rawHeight > 0` AND `screenY + rawHeight < windowHeight - 32`, returns 0 (L85–87, the 32px threshold accounts for the gap between a split keyboard bottom and the window bottom). Otherwise computes `overlap = Math.max(0, windowHeight - screenY)` (L89) and returns `Math.min(rawHeight, overlap)` if `rawHeight > 0`, else `overlap` (L90).

  - **L93:** Fallback return of `rawHeight` when `screenY` is not available. This handles cases where `endCoordinates` only has height/width without screen position.

  - **L96–101:** JSDoc for `resolveLoginIosKeyboardContainerPadding`. Explains this computes `paddingBottom` for the container wrapping the login `ScrollView` on iOS, ensuring the viewport terminates flush with the keyboard top without double-counting bottom insets from ancestor `<Screen>` wrappers.

  - **L102–105:** Function signature for `resolveLoginIosKeyboardContainerPadding`. Takes `keyboardHeight: number` and optional `existingBottomInset` defaulting to 0.

  - **L106–112:** Validates `keyboardHeight` with `typeof` + `Number.isFinite()` + `> 0` guard, defaulting to 0. If `safeKeyboardHeight <= 0`, returns 0 immediately (no keyboard visible = no padding needed).

  - **L114–119:** Validates `existingBottomInset` with `typeof` + `Number.isFinite()` + `> 0` guard, defaulting to 0. This handles cases where the caller passes invalid inset values.

  - **L121:** Returns `Math.max(0, Math.round(safeKeyboardHeight - safeExistingInset))`. Subtracts the existing bottom inset to avoid double-counting, clamps to non-negative, and rounds to integer pixel boundaries.

  - **L124–133:** JSDoc for `resolveLoginKeyboardScrollOffset`. Documents three guarantees: (1) focused input is always visible between header and keyboard, (2) submit button is revealed above keyboard when space allows, (3) scroll never exceeds `contentHeight - viewportHeight` to prevent iOS rubber-band bounce.

  - **L134–145:** Function signature and destructuring for `resolveLoginKeyboardScrollOffset`. Takes a single `LoginKeyboardScrollInput` parameter. Destructures all fields with defaults for `topGap` (12), `bottomGap` (16), and `actionTolerance` (12) from the exported constants.

  - **L147–149:** Early return 0 if `fieldTop` is not finite. This guards against the caller passing uninitialized layout measurements.

  - **L151–155:** Early return for invalid viewport. If `viewportHeight` is not finite or ≤ 0, returns a fallback: `currentScrollOffset` if valid, otherwise `Math.max(0, Math.round(fieldTop - 176))`. The 176px fallback is a reasonable default scroll position when measurements aren't available yet.

  - **L157–165:** Safe value computation block. Clamps `safeFieldHeight` (default 72), `safeTopGap` (default 12), `safeBottomGap` (default 16), and `safeActionTolerance` (default 12) using the same `Number.isFinite()` + boundary check pattern. Each falls back to its named constant if the input is invalid.

  - **L167–171:** Computes layout boundaries. `fieldBottom = fieldTop + safeFieldHeight`. `maxScrollForFieldTop = Math.max(0, fieldTop - safeTopGap)` — maximum scroll that keeps the field top visible. `minScrollForFieldBottom = Math.max(0, fieldBottom + safeBottomGap - viewportHeight)` — minimum scroll needed to show the field bottom. `hasActionBottom` is true when `actionBottom` is finite and > `fieldBottom`.

  - **L173–206:** "Stay put" optimization block. If the current scroll offset already keeps the focused input in the safe band AND either reveals the submit button (within tolerance) or is scrolled as far as the field top allows, returns `currentScrollOffset` unchanged. This prevents micro-jumps when toggling between Login ↔ Password fields or tapping the password visibility icon. The `fieldAlreadyInSafeBand` check (L185–187) uses epsilon tolerance (`LOGIN_KEYBOARD_SCROLL_EPSILON_PX = 3`) to account for sub-pixel rounding. The `actionAlreadySatisfied` check (L190–192) considers three conditions: no action bottom exists, action is within tolerance, or already at max scroll. Content height clamping (L197–201) prevents exceeding scrollable range.

  - **L208–225:** Target scroll computation. Three branches: (1) `minScrollForFieldBottom > maxScrollForFieldTop` means ultra-cramped viewport (e.g., landscape) — centers the field using `fieldBottom + Math.floor(slack / 2) - viewportHeight` (L213–214). (2) `hasActionBottom` is true — reveals the full login card by computing `revealActionY` and clamping between min/max bounds (L218–219). (3) Fallback when `actionBottom` not measured — places field in the upper quarter of the visible band using `fieldTop - Math.round(viewportHeight * 0.25)` (L223–224).

  - **L227–234:** Content height clamping for `targetY`. If `contentHeight` is valid, clamps `targetY` to `Math.min(targetY, contentHeight - viewportHeight)`, preventing iOS rubber-band bounce beyond the scrollable range.

  - **L236:** Final return: `Math.max(0, Math.round(targetY))` — ensures non-negative, integer pixel value.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure computation module with no network calls or API contracts.

- **Strengths:**
  - **L59–66, L106–109, L114–119, L147–155, L157–165:** Thorough defensive validation using `typeof` + `Number.isFinite()` + boundary checks for every numeric input, making the functions robust against undefined/NaN/negative values from the native bridge.
  - **L173–206:** The "stay put" optimization is a sophisticated UX improvement that prevents visual micro-jumps during QuickType toggles and field switching, which is a common pain point in mobile keyboard handling.
  - **L42–45:** Named constants for gap/tolerance values make the layout behavior configurable and self-documenting.
  - **L72–94:** iPad-specific handling (floating, split, undocked keyboards) addresses a real-world edge case that many implementations miss.
  - **Pure function design (zero imports):** Enables straightforward unit testing without mocking React Native environment.

- **Issues, Bugs & Risks:**
  - **L154:** The fallback `Math.max(0, Math.round(fieldTop - 176))` uses a magic number 176 without explanation or derivation. This could drift from actual layout measurements if field heights change.
  - **L191:** The non-null assertion `actionBottom!` on line 191 is safe given the `hasActionBottom` guard on L170–171, but the TypeScript strict null check relies on flow analysis across a complex boolean expression. A local variable could make this more explicit.
  - **L218:** Same non-null assertion pattern with `actionBottom!` inside the `hasActionBottom` branch — safe but fragile if the condition logic is refactored.
  - **L223:** The `0.25` multiplier for the fallback position is an arbitrary heuristic. If `viewportHeight` is very small (e.g., 100px), `Math.round(100 * 0.25) = 25` might not provide adequate positioning.

- **Recommended Changes & Improvements:**
  - Replace the magic number `176` on L154 with a named constant (e.g., `LOGIN_KEYBOARD_FALLBACK_FIELD_OFFSET_PX`) with documentation explaining its derivation.
  - Extract `actionBottom` into a local non-nullable variable after the `hasActionBottom` check to eliminate non-null assertions on L191 and L218.
  - Consider adding unit test coverage references in comments for the landscape/cramped viewport branch (L211–214) as this is the most error-prone edge case.

---

## `src/features/auth/phoneCountries.ts` (Lines 1–32 of 32)

- **Purpose:** This module transforms a raw country dialing dataset (`PHONE_COUNTRY_DATA`) into frozen, immutable `PhoneCountry` objects with programmatically generated flag emojis (derived from ISO 3166-1 alpha-2 country codes using Unicode Regional Indicator Symbols). It exports the precomputed country list, a default country (`US`), and a search formatting helper for the Demo Account phone prefix picker UI.

- **Why We Use It:** The Demo Account creation flow requires users to select their country's phone dialing prefix. Precomputing flag emojis at module load time (rather than per-render) avoids repeated expensive `String.fromCodePoint` calls during scrolling/rendering. Freezing the data structure prevents accidental mutation of the shared country list, which could corrupt the picker UI state.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–10:** File-level documentation. Explains the module transforms `PHONE_COUNTRY_DATA` into frozen `PhoneCountry` objects with generated flag emojis from ISO codes. Notes the default country is `US` and a helper formats searchable subtitle text for the picker.

  - **L12:** Imports `PHONE_COUNTRY_DATA` from `./data/phoneCountryData`. This is the raw dataset of countries with their codes, names, and dial codes — separated into a data file for maintainability.

  - **L14–15:** Type definition for `PhoneCountry`. A `Readonly<>` wrapper around an object with `code` (ISO alpha-2 string), `name` (country name), `flag` (emoji string), and `dialCodes` (readonly array of dial prefix strings like `+1`, `+44`). The `Readonly<>` type ensures compile-time immutability.

  - **L17–23:** Precomputation of `PHONE_COUNTRIES`. Uses `Object.freeze()` on the mapped array and each individual country object (including the `dialCodes` array via `Object.freeze([...country.dialCodes])`). The flag emoji is computed using the Unicode Regional Indicator Symbol algorithm: `0x1F1E6 + letter.charCodeAt(0) - 65` converts uppercase ASCII letters (A=65) to their Regional Indicator code points (🇦 starts at U+1F1E6). Two consecutive regional indicators form a flag emoji (e.g., "US" → 🇺🇸). The spread `[...country.code]` correctly handles multi-byte characters.

  - **L25–26:** `DEFAULT_PHONE_COUNTRY` is found by searching for `country.code === 'US'` with a non-null assertion (`!`). This assumes `PHONE_COUNTRY_DATA` always contains a "US" entry — a reasonable but unvalidated assumption.

  - **L28–31:** `phoneCountrySearchDetails` function. Returns a formatted string combining the country code and dial codes joined by ` · ` and `, ` respectively. Uses `|| '—'` as a fallback for countries with no dial codes (though this shouldn't occur in well-formed data). This string is used as the searchable subtitle in the picker UI.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a static data transformation module.

- **Strengths:**
  - **L15:** The `Readonly<>` type wrapper enforces immutability at the TypeScript type level, preventing accidental mutation bugs.
  - **L19:** `Object.freeze()` applied to both the outer array and inner objects/arrays ensures runtime immutability, which is important for a module-level constant used across multiple renders.
  - **L22:** The flag emoji computation using `String.fromCodePoint(...[...country.code].map(...))` correctly handles the Unicode Regional Indicator Symbol algorithm, including proper spread syntax for multi-byte characters.
  - **L30:** The fallback `|| '—'` for empty dial codes provides a graceful degradation path.

- **Issues, Bugs & Risks:**
  - **L26:** The non-null assertion `!` on `PHONE_COUNTRIES.find(country => country.code === 'US')!` will throw at runtime if `PHONE_COUNTRY_DATA` doesn't contain a "US" entry. This is an unvalidated assumption about the data file's contents.
  - **L19:** If `PHONE_COUNTRY_DATA` is large (hundreds of entries), the eager `Object.freeze` + `map` at module load time adds to bundle initialization time. For a small fixed dataset (~250 countries), this is acceptable but worth monitoring.
  - **L22:** The emoji computation assumes `country.code` is exactly 2 uppercase ASCII characters. If any entry has a lowercase code or non-standard length, the generated emoji will be incorrect or malformed.

- **Recommended Changes & Improvements:**
  - Replace the non-null assertion on L26 with a fallback: `PHONE_COUNTRIES.find(c => c.code === 'US') ?? PHONE_COUNTRIES[0]` to handle missing US entry gracefully.
  - Add a runtime assertion or type guard in `PHONE_COUNTRY_DATA`'s type definition to ensure all codes are exactly 2 uppercase ASCII characters, catching data errors at development time.
  - Consider adding a comment documenting the expected data format of `PHONE_COUNTRY_DATA` entries (e.g., `{ code: string; name: string; dialCodes: string[] }`).

---

## `src/features/auth/startupGuestBroker.ts` (Lines 1–58 of 58)

- **Purpose:** This module resolves which broker server a guest (not-yet-logged-in) user should auto-connect to on app startup. It implements a priority-based selection algorithm that checks preferred default brokers first, then brokers with pinned service endpoints, then any remaining directory servers. It skips excluded broker IDs (e.g., brokers whose guest feed previously failed) and validates that each candidate supports anonymous public market data via `createPublicBrokerContext`.

- **Why We Use It:** Guest users need immediate access to live quotes and charts without forced login. This module enables seamless onboarding by intelligently selecting the best available broker server for anonymous market data. The three-tier priority system ensures reliable default brokers are preferred over arbitrary directory entries, while the exclusion mechanism allows retry logic to skip failed servers.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File-level documentation. Explains the module picks a broker server for guest users on startup. Documents the priority order: (1) preferred defaults (`orrnn`, `yo4x`, `trivanta-markets`), (2) pinned service endpoints, (3) remaining directory servers. Notes the exclusion mechanism for failed guest feeds and the validation via `createPublicBrokerContext`.

  - **L18–20:** Imports: `ValidatedBrokerServer` type from `../../api/broker` (the broker server contract), `getPinnedBrokerServiceRoot` from `../../config/pinnedBrokerEndpoints` (config lookup for hardcoded service URLs), and `createPublicBrokerContext` from `../../state/publicBrokerContext` (validation that a server supports anonymous market data).

  - **L22–23:** `PREFERRED_STARTUP_GUEST_BROKER_IDS` is a `const` assertion tuple `['orrnn', 'yo4x', 'trivanta-markets'] as const`. These are the three preferred broker IDs checked first. The `as const` ensures the array type is a readonly tuple of literal strings, preventing accidental mutation and enabling exhaustive type checking.

  - **L25–29:** Function signature for `resolveStartupGuestBroker`. Takes `servers: readonly ValidatedBrokerServer[]` and optional `excludedBrokerIds?: ReadonlySet<string>`, returning `ValidatedBrokerServer | null`. The JSDoc explains the three-tier ranking and exclusion logic.

  - **L30–31:** Helper `isExcluded` function. Trims and lowercases the `brokerId`, then checks membership in `excludedBrokerIds` using `?? false` for the case where `excludedBrokerIds` is undefined. This normalization handles inconsistent casing in broker IDs.

  - **L33–40:** Three-tier candidate ranking. Tier 1 (L35–37): `PREFERRED_STARTUP_GUEST_BROKER_IDS.flatMap(...)` filters servers matching each preferred ID using trimmed lowercased comparison. Tier 2 (L38): servers with pinned service endpoints via `getPinnedBrokerServiceRoot`. Tier 3 (L39): all remaining servers. The three tiers are concatenated into a single `candidates` array with preferred brokers appearing first.

  - **L42–53:** Deduplication and selection loop. Uses a `Set<string>` to track seen servers by composite key `broker_id:server_url`. For each candidate: skips if already seen or excluded (L46), adds to seen set (L47), then validates via `createPublicBrokerContext(server)` in a try-catch (L48–53). If validation succeeds, returns the server immediately. If it throws, the catch block is empty with a comment explaining that a selectable login server may not support anonymous market data.

  - **L56:** Returns `null` if no valid server is found. This is the expected outcome when all servers are excluded or none support public market data.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None directly in this slice. However, this module indirectly depends on:
  - `ValidatedBrokerServer` type which models broker server entries with `broker_id` and `server_url` fields.
  - `getPinnedBrokerServiceRoot(broker_id)` which returns pinned service endpoint URLs for specific brokers.
  - `createPublicBrokerContext(server)` which validates anonymous market data support and likely makes network calls or checks configuration.

- **Strengths:**
  - **L23:** The `as const` assertion on `PREFERRED_STARTUP_GUEST_BROKER_IDS` provides type safety and prevents runtime mutation of the priority list.
  - **L30–31:** The `isExcluded` helper normalizes broker IDs with `.trim().toLowerCase()`, making exclusion logic robust against casing/whitespace inconsistencies.
  - **L34–40:** The three-tier ranking system provides deterministic, predictable broker selection that prioritizes known-good servers over arbitrary directory entries.
  - **L45:** The composite deduplication key `broker_id:server_url` correctly handles cases where the same broker appears with multiple server URLs.
  - **L48–53:** The try-catch validation pattern gracefully handles brokers that don't support anonymous market data without crashing the app.

- **Issues, Bugs & Risks:**
  - **L23:** The hardcoded preferred broker IDs `['orrnn', 'yo4x', 'trivanta-markets']` are brittle — if these broker IDs change or are deprecated, the code must be updated. Consider loading this from configuration.
  - **L38:** `getPinnedBrokerServiceRoot(server.broker_id)` is called for every server in the array, potentially causing redundant lookups if the same broker appears multiple times. This is a minor performance concern for small arrays but could matter for large server directories.
  - **L46:** The `continue` statement skips excluded servers but doesn't add them to the `seen` set, which is correct behavior (excluded servers shouldn't be marked as seen since they might be re-evaluated with different exclusion sets).
  - **L51:** The empty catch block `catch { }` silently swallows all errors from `createPublicBrokerContext`. While the comment explains the rationale, this could hide configuration errors or network failures that should be logged.
  - **L49:** The `createPublicBrokerContext(server)` call appears to be a validation check, but the function name suggests it creates state. If it has side effects (e.g., setting global state), calling it for every candidate could cause issues.

- **Recommended Changes & Improvements:**
  - Move `PREFERRED_STARTUP_GUEST_BROKER_IDS` to a configuration file or environment variable to allow updates without code changes.
  - Add debug logging in the catch block on L51 to help diagnose why certain brokers are rejected: `catch (e) { if (__DEV__) console.debug('Broker rejected:', server.broker_id, e); }`
  - Consider memoizing `getPinnedBrokerServiceRoot` results if called frequently, or restructuring the loop to avoid repeated lookups for the same broker ID.
  - Verify that `createPublicBrokerContext` is a pure validation function without side effects; if it modifies global state, refactor to separate validation from state creation.

---

## `src/features/auth/tradeChoiceSheetAnimation.ts` (Lines 1–92 of 92)

- **Purpose:** This module provides pure geometry and timing constants/functions for animating the "Trading Account Required" bottom choice sheet (`TradeAccountChoiceSheet`) that appears when a logged-out user tries to access trading features. It handles Android-specific modal layout issues where the modal initially renders at incorrect height before native `WindowInsets` arrive, using stable safe-area padding and a slide-up reveal animation gated on modal root settlement.

- **Why We Use It:** On Android, newly mounted `<Modal>` components with `statusBarTranslucent` and `navigationBarTranslucent` briefly render at pre-edge-to-edge height (floating ~165px above the bottom navigation bar). The inner `<SafeAreaProvider>` can emit transient `insets.bottom = 0` values (~40px shrink) before native `WindowInsets` arrive, causing visual glitches. This module stabilizes the animation by keeping safe-area padding constant from Frame 0 and gating the slide-up reveal until the modal root reaches full height.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File-level documentation. Explains the module provides geometry/timing for the `TradeAccountChoiceSheet` bottom sheet. Documents the Android-specific issue: translucent modal initially lays out at pre-edge-to-edge height, and `SafeAreaProvider` emits transient zero insets. The helpers keep padding constant and gate the reveal until the modal root settles.

  - **L18–23:** Animation timing constants. `CHOICE_SHEET_OPEN_BACKDROP_MS = 180` (backdrop fade-in), `CHOICE_SHEET_OPEN_SLIDE_MS = 220` (sheet slide-up), `CHOICE_SHEET_CLOSE_BACKDROP_MS = 140` (backdrop fade-out), `CHOICE_SHEET_CLOSE_SLIDE_MS = 155` (sheet slide-down), `CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS = 85` (bounded fallback for split-screen/3-button nav), `CHOICE_SHEET_FALLBACK_OPEN_MS = 24` (fallback delay). These values control the animation choreography.

  - **L25–30:** `EdgeInsetsLike` type. A `Readonly<>` object with `top`, `right`, `bottom`, `left` numeric fields, modeling React Native's `EdgeInsets` structure for safe-area insets.

  - **L32–44:** `resolveStableChoiceSheetInsets` function. Resolves stable safe-area insets for a freshly mounted Modal. For each edge (`top`, `right`, `bottom`, `left`), uses the current value if `> 0`, otherwise falls back to the initial value (if provided), otherwise 0. The JSDoc explains this prevents transient `0` inset emissions on Frame 0–2 from shrinking the bottom sheet padding. This is the core stabilization mechanism for the Android modal glitch.

  - **L46–50:** JSDoc for `resolveChoiceSheetEntryTranslateY`. Explains this computes the offscreen starting `translateY` distance so the sheet emerges cleanly from the bottom edge with no dead frames and no scale distortion.

  - **L51–62:** `resolveChoiceSheetEntryTranslateY` function. Takes `measuredSheetHeight`, `windowHeight`, and optional `extraOffset` (default 12). If `measuredSheetHeight` is finite and > 0, returns `Math.ceil(measuredSheetHeight) + extraOffset` (L56–58). Otherwise uses a fallback: clamps `windowHeight * 0.42` between 300 and 440 pixels (L60–61). The fallback handles cases where the sheet hasn't been measured yet.

  - **L64–67:** JSDoc for `isChoiceSheetModalRootSettled`. Explains this returns true when the translucent Modal root container has finished expanding to full edge-to-edge height on Android (always true immediately on iOS/Web).

  - **L68–73:** Function signature for `isChoiceSheetModalRootSettled`. Takes `platformOs: string`, `layoutHeight: number`, `windowHeight: number`, and `screenHeight: number`, returning a boolean.

  - **L74–76:** Early return `true` if `platformOs !== 'android'`. The Android-specific modal glitch doesn't affect iOS or Web, so this check skips the settlement logic on other platforms.

  - **L78–80:** Returns `false` if `layoutHeight` is not finite or ≤ 0. This handles the case where the modal root hasn't been measured yet.

  - **L82–85:** Computes `expectedFullHeight` as `Math.max(windowHeight, screenHeight)` using finite checks with 0 fallbacks. This handles edge cases where one dimension might be invalid.

  - **L86–88:** Returns `true` if `expectedFullHeight <= 0`. This is a defensive fallback for invalid dimension data, treating it as "settled" to avoid blocking the UI indefinitely.

  - **L90:** Returns `layoutHeight >= expectedFullHeight - 2`. The 2-pixel tolerance accounts for sub-pixel rounding differences between native layout measurements and JavaScript floating-point values. This is the actual settlement check: the modal is settled when its layout height is within 2px of the expected full height.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure animation/geometry utility module.

- **Strengths:**
  - **L36–44:** The `resolveStableChoiceSheetInsets` function elegantly solves the Android transient inset problem by preferring current values over initial values, with explicit fallback chains.
  - **L68–91:** The `isChoiceSheetModalRootSettled` function provides a clean platform-specific gate for Android, avoiding unnecessary checks on iOS/Web.
  - **L18–23:** Well-documented timing constants with descriptive names make the animation choreography easy to tune and understand.
  - **L60–61:** The fallback logic for `resolveChoiceSheetEntryTranslateY` provides reasonable bounds (300–440px) when sheet dimensions aren't available yet.
  - **L90:** The 2-pixel tolerance on L90 is a practical solution to sub-pixel rounding issues in cross-platform layout measurements.

- **Issues, Bugs & Risks:**
  - **L22:** `CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS = 85` and `L23: CHOICE_SHEET_FALLBACK_OPEN_MS = 24` are defined but never used in this file. These constants are likely consumed by the calling component's animation logic, but their purpose isn't documented here.
  - **L40–43:** The inset resolution logic `current.top > 0 ? current.top : (initial?.top ?? 0)` assumes that any positive value is "better" than zero. However, if `current` has a valid but smaller value (e.g., 30) and `initial` has a larger value (e.g., 40), this would prefer the smaller value. This might be intentional (prefer latest valid measurement) but could cause subtle layout shifts.
  - **L60:** The fallback `windowHeight` default of 800 is a magic number. If the actual window height is significantly different (e.g., 600 on small phones or 1200 on tablets), the fallback calculation might produce inappropriate values.
  - **L82–85:** Using `Math.max(windowHeight, screenHeight)` assumes these represent the same coordinate space. On some Android devices with cutouts or gesture navigation, `screenHeight` might include system UI while `windowHeight` doesn't, causing incorrect settlement detection.

- **Recommended Changes & Improvements:**
  - Add comments explaining where `CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS` and `CHOICE_SHEET_FALLBACK_OPEN_MS` are consumed (likely in the `TradeAccountChoiceSheet` component's animation effect).
  - Consider adding a maximum iteration count or timeout to prevent infinite polling if `isChoiceSheetModalRootSettled` never returns true on problematic devices.
  - Document the expected relationship between `windowHeight` and `screenHeight` on Android, and consider using only one of them if they're redundant.
  - Add unit test coverage for edge cases: zero-height modals, negative insets, and platform string variations (e.g., "Android" vs "android").
