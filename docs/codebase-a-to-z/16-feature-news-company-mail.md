# Features: News, Company Info & Internal Mailbox (src/features/news/, company/, mail/)

- **Module ID:** `m16` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `23` files · `9,287` lines · `273.2 KB` · `21` chunks
- **Qwen 4 Tokens Used:** `223,153` (Input: `135,522`, Output: `87,631`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m16-c001 in=4071 out=4633 verified=true -->

## `src/features/company/companyRuntime.ts` (Lines 1–250 of 250)

- **Purpose:** This file provides the core runtime logic for the RTX5 "Company" feature, which displays broker company information to the user. It exports URL sanitization/security validation, a browser-redirect helper, a pure state-machine calculator for WebView loading states, and a retained-mount lifecycle helper. It is intentionally designed to have zero React Native runtime dependencies at module evaluation time, enabling pure Node.js test runners (e.g., Jest without Expo mocks) to exercise every security rule directly.

- **Why We Use It:** In a mobile trading terminal, displaying broker-supplied company URLs inside a WebView or system browser introduces XSS, SSRF-like, and credential-leak risks. This module centralizes all URL trust decisions into a single, fully-testable, side-effect-free surface so that no individual screen component needs to re-implement (or forget) security checks. The pure-function design also supports snapshot testing and deterministic CI validation without an emulator.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–7:** Module-level JSDoc block. States that this file contains URL sanitization, security validation, browser-redirect helper, and a pure loading-state machine. Declares the design constraint: "Zero React Native runtime dependencies at module evaluation time" so pure Node test runners can test every security rule directly. This is a deliberate architectural constraint for testability.

  - **L9–11:** Three exported constants:
    - `DEFAULT_COMPANY_URL` (`'https://orrnn.com'`): the absolute last-resort fallback URL when no broker config, environment variable, or explicit prop provides a valid URL.
    - `MAX_COMPANY_URL_LENGTH` (`2048`): mirrors the common browser/HTTP limit for URL length, preventing excessively long URLs from being passed to WebViews.
    - `COMPANY_FALLBACK_MESSAGE` (`'Broker company information'`): a human-readable fallback message displayed when no valid URL can be resolved.

  - **L13–18:** JSDoc for `AUTHORITY_CREDENTIALS_REGEX`. Explains that this regex matches credential-bearing authority segments (`https://user@host` or `https://user:pass@host`) BEFORE the `?` or `#` delimiter. The rationale is that React Native/Hermes URL parsers may omit `parsed.username`/`parsed.password` fields in certain cases, so a regex-based pre-check provides a deterministic secondary defense.

  - **L19:** `AUTHORITY_CREDENTIALS_REGEX = /^https?:\/\/[^/?#]*@/i`. This regex anchors to the start, matches `http://` or `https://` (case-insensitive), then captures any characters that are NOT `/`, `?`, or `#` until an `@` sign is found. This catches embedded credentials like `https://user:pass@example.com` before the WHATWG `URL` parser is even invoked, addressing the Hermes inconsistency.

  - **L21–22:** `HTTP_SCHEME_PREFIX_REGEX = /^https?:\/\//i`. A strict scheme pre-check that rejects relative paths (`/about`), protocol-relative URLs (`//orrnn.com`), and non-HTTP schemes (`javascript:`, `data:`, `file:`, `vbscript:`). Only URLs starting with `http://` or `https://` pass this gate.

  - **L24–28:** `CompanyBrokerConfigLike` interface. Defines the shape of a broker configuration object that may contain `company_url`, `website_url`, or `website` fields (all optional, nullable strings). This is used by `resolveCompanyUrl` to find a candidate URL from broker metadata when no explicit `url` prop is provided.

  - **L30–37:** `ResolveCompanyUrlOptions` interface. Defines three resolution sources with clear precedence:
    - `url` (unknown type): explicit URL prop; when defined (even as `""`), it overrides defaults without fallback on invalid input.
    - `brokerConfig`: optional broker configuration object.
    - `envUrl`: optional environment URL override, defaulting to `process.env.EXPO_PUBLIC_COMPANY_URL`.

  - **L39–41:** `CompanyBrowserRedirectResult` discriminated union type. On success (`ok: true`), returns the resolved URL. On failure (`ok: false`), provides a `reason` (`'invalid-url'` or `'open-failed'`), optional `url`, and a `message` string. This type-safe result pattern avoids throwing exceptions for expected failure modes.

  - **L43–49:** `CompanyViewState` interface. Defines the pure state output for `CompanyScreen`: `resolvedUrl` (nullable string), `frameKey` (unique key for WebView remounting), `loading` (boolean), `hasError` (boolean), and `showFallback` (boolean).

  - **L51–62:** JSDoc for `sanitizeCompanyUrl`. Documents four security invariants: (1) non-empty string within 2048 chars, (2) strictly `http:`/`https:` protocol, (3) no embedded credentials checked via both `parsed.username`/`password` and authority regex, (4) valid non-empty hostname without whitespace or control characters. This is the single most security-critical function in the module.

  - **L63–119:** `sanitizeCompanyUrl` function implementation:
    - **L64:** Early return `null` if input is not a string — type safety gate.
    - **L66–69:** Trim the value, then check length bounds (0 < length ≤ 2048). Empty strings and overly long strings are rejected.
    - **L71–74:** Regex test for ASCII control characters (`\u0000-\u001F`, `\u007F`) and whitespace (`\s`) anywhere in the trimmed URL. This prevents null-byte injection and URL-splitting attacks.
    - **L76–79:** Apply `HTTP_SCHEME_PREFIX_REGEX` to reject relative paths, protocol-relative URLs, and dangerous schemes like `javascript:`, `data:`, `file:`, `vbscript:`, `ftp:`.
    - **L81–84:** Apply `AUTHORITY_CREDENTIALS_REGEX` to reject credential-bearing URLs (Hermes-safe pre-parse check).
    - **L86–91:** Parse the URL using the WHATWG `URL` constructor inside a try-catch; if parsing fails, return `null`. This catches malformed URLs that passed earlier checks.
    - **L93–96:** Verify the parsed protocol is `https:` or `http:` (lowercased). Redundant with L77 in most cases but provides defense-in-depth after parsing.
    - **L98–101:** Check `parsed.username` and `parsed.password` (WHATWG credential properties) as a secondary defense against embedded credentials, complementing the regex check at L82.
    - **L103–106:** Extract `parsed.hostname`, trim it, and verify it is non-empty. An empty hostname means the URL is structurally invalid.
    - **L108–111:** Get the normalized `parsed.href`, verify it is non-empty and within `MAX_COMPANY_URL_LENGTH`.
    - **L113–116:** Final defense-in-depth: re-apply `AUTHORITY_CREDENTIALS_REGEX` against the normalized output, catching edge cases where normalization might introduce or expose credentials.
    - **L118:** Return the fully sanitized, normalized URL string if all checks pass.

  - **L121–129:** JSDoc for `resolveCompanyUrl`. Documents the resolution priority chain: (1) explicit `url` prop (including empty string), (2) broker config fields, (3) environment variable, (4) `DEFAULT_COMPANY_URL`. Each candidate is sanitized through `sanitizeCompanyUrl`.

  - **L130–156:** `resolveCompanyUrl` implementation:
    - **L131–133:** If `options` exists, has own property `'url'`, and `options.url !== undefined`, sanitize and return only that explicit value. This allows callers to deterministically trigger the fallback by passing an invalid URL without falling through to broker config.
    - **L135–142:** Otherwise, try `brokerConfig.company_url`, then `website_url`, then `website` (nullish coalescing chain). Sanitize the result; if valid, return it.
    - **L144–153:** If no broker URL, try `envUrl` from options (if it has own property `'envUrl'`), or fall back to `process.env.EXPO_PUBLIC_COMPANY_URL` (Expo environment variable). Sanitize and return if valid.
    - **L155:** Final fallback: sanitize and return `DEFAULT_COMPANY_URL` (`'https://orrnn.com'`).

  - **L158–162:** JSDoc for `shouldAllowCompanyWebViewNavigation`. This function is used as a guard in `onShouldStartLoadWithRequest` to block navigation to dangerous schemes or credential-bearing URLs within the WebView.

  - **L163–165:** `shouldAllowCompanyWebViewNavigation` implementation. Delegates entirely to `sanitizeCompanyUrl(url) !== null`. Any URL that passes full sanitization is allowed; everything else is blocked.

  - **L167–172:** JSDoc for `openCompanyInBrowser`. Explains that this function opens the sanitized URL in the device's system browser (Safari on iOS, Chrome/default on Android). Explicitly states it never passes an unvalidated URL to `openUrl`/`Linking.openURL`.

  - **L173–217:** `openCompanyInBrowser` implementation:
    - **L173–178:** Accepts an options object with `url?`, `brokerConfig?`, `envUrl?`, and a required `openUrl` function (injected dependency for testability). Returns `Promise<CompanyBrowserRedirectResult>`.
    - **L179–187:** Call `resolveCompanyUrl` with spread options, carefully using `hasOwnProperty` checks to forward `url` and `envUrl` only when they exist on the options object (avoiding `undefined` vs. `""` semantic issues).
    - **L189–195:** If resolution fails (`!resolved`), return `{ ok: false, reason: 'invalid-url', message: COMPANY_FALLBACK_MESSAGE }`.
    - **L197–204:** If no `openUrl` function is provided, return `{ ok: false, reason: 'open-failed', url: resolved, message: COMPANY_FALLBACK_MESSAGE }`.
    - **L206–208:** Call `await options.openUrl(resolved)` inside try-catch. On success, return `{ ok: true, url: resolved }`.
    - **L209–216:** On exception (catch block), return `{ ok: false, reason: 'open-failed', url: resolved, message: COMPANY_FALLBACK_MESSAGE }`. The error is swallowed (no logging of the actual exception) but the result is a safe discriminated union.

  - **L219–222:** JSDoc for `resolveNextRetainedMount`. Documents the "lazy mount-once-and-retain" behavior: the result stays `false` until `active` becomes `true`, then latches `true` permanently (monotonic state transition).

  - **L223–225:** `resolveNextRetainedMount` implementation. Simply returns `hasMounted || active`. This is a pure logical OR that implements a latch: once `true`, it never reverts to `false`. Used for lazy-loading patterns where a component should mount once and then stay mounted.

  - **L227–229:** JSDoc for `computeCompanyViewState`. Describes this as the "pure loading & fallback state calculator" for `CompanyScreen`.

  - **L230–249:** `computeCompanyViewState` implementation:
    - **L236:** Destructure `params` into `resolvedUrl`, `reloadNonce`, `loadedKey`, `loadError`.
    - **L237:** Compute `frameKey` as `"<resolvedUrl>:<reloadNonce>"` or empty string if no URL. This composite key allows React to detect when a reload is needed via key changes.
    - **L238:** `hasError` is true only when BOTH `resolvedUrl` is truthy AND `loadError` is truthy.
    - **L239:** `loading` is true when `resolvedUrl` exists, `loadedKey` does NOT match the current `frameKey` (indicating a fresh load), and there is no error. This correctly distinguishes "loading new content" from "stale previous state".
    - **L240:** `showFallback` is true only when `resolvedUrl` is `null` — meaning no valid URL could be resolved at all.
    - **L242–248:** Return the `CompanyViewState` object with all computed fields.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Default URL:** `https://orrnn.com` (exported as `DEFAULT_COMPANY_URL` on line 9). This is the fallback company page URL used when no other source provides a valid URL.
  - **Environment Variable:** `process.env.EXPO_PUBLIC_COMPANY_URL` (line 148). Used as a third-priority URL source.
  - **Protocols:** Only `http:` and `https:` are accepted (lines 94–96). All other schemes (`javascript:`, `data:`, `file:`, `vbscript:`, `ftp:`) are rejected.
  - **No REST endpoints, HTTP methods, WebSocket events, or Binary TCP opcodes** are defined in this slice. This module is a pure utility layer that produces URL strings for consumption by other components (e.g., `Linking.openURL`, `WebView`).

- **Strengths:**
  - **Defense-in-depth URL sanitization (L63–119):** The function applies five independent checks (type, length, control chars, scheme regex, authority regex, WHATWG parse, credential properties, hostname validation, normalized re-check). This layered approach ensures a failure in any single check does not compromise security.
  - **Hermes-aware credential detection (L19, L82, L99):** The dual credential check — regex-based pre-parse AND WHATWG `parsed.username`/`password` — specifically addresses known inconsistencies in React Native's Hermes JavaScript engine URL parsing.
  - **Discriminated union result type (L39–41):** `CompanyBrowserRedirectResult` uses a tagged union pattern (`ok: true | ok: false`) making error handling exhaustive and type-safe.
  - **Dependency injection for `openUrl` (L177):** The `openUrl` parameter allows full unit testing without mocking `Linking` or `expo-linking`, improving test isolation.
  - **Pure state computation (L230–249):** `computeCompanyViewState` is entirely side-effect-free, making it trivially testable and predictable.
  - **Retained mount latch pattern (L223–225):** Simple, correct boolean OR latch for lazy mount-once behavior with zero edge cases.
  - **`hasOwnProperty` discrimination (L131, L145):** Using `Object.prototype.hasOwnProperty.call` avoids `in` operator pitfalls with prototype pollution and distinguishes `undefined` from "property not present."

- **Issues, Bugs & Risks:**
  - **L72 — Overly aggressive whitespace rejection:** The regex `/[\u0000-\u001F\u007F\s]/` rejects URLs containing whitespace after trimming. However, valid URLs can technically contain percent-encoded whitespace (`%20`) but raw spaces would already be invalid per RFC 3986. The check is correct but the comment "embedded whitespace inside URL" could be clearer that this is about raw (unencoded) whitespace only.
  - **L88 — `new URL()` may not exist in all environments:** While the comment at L5–6 says "pure Node test runners can test," certain React Native bundling configurations (older Metro versions) might not have a global `URL` constructor available. The try-catch at L89 mitigates this, but there's no explicit feature detection.
  - **L131 — Potential prototype chain issue:** `Object.prototype.hasOwnProperty.call(options, 'url')` is safe, but if `options` is created with `Object.create(null)` or other exotic objects, this still works. However, if `options` has been tampered with (e.g., `__proto__` property), this is safe because `hasOwnProperty` only checks own properties. This is actually fine — no issue here.
  - **L136–138 — Nullish coalescing on `company_url ?? website_url ?? website`:** If `brokerConfig.company_url` is `null`, it falls through to `website_url`. But if `brokerConfig.company_url` is `""` (empty string), `??` will NOT fall through (empty string is not null/undefined), and `sanitizeCompanyUrl("")` will return `null` at L67. This means a broker with `company_url: ""` will silently skip to `website_url` via the `??` operator... wait, actually `""` is NOT `null`/`undefined`, so `??` will NOT skip — `brokerCandidate` will be `""`, then `sanitizeCompanyUrl("")` returns `null` at line 67, and `sanitizedBroker` is `null`, so the code falls through to envUrl. This is actually correct behavior.
  - **L139–142 — Subtle semantic concern:** If `brokerConfig.company_url` is a valid URL like `"javascript:alert(1)"`, it would be caught by `HTTP_SCHEME_PREFIX_REGEX` at L77 and sanitized to `null`. This is correct. However, `brokerConfig` itself is typed as `CompanyBrokerConfigLike | null` — if a malicious broker API returns unexpected types for `company_url` (e.g., a number), `sanitizeCompanyUrl` would catch it at L64 (`typeof value !== 'string'`). This is safe.
  - **L209 — Swallowed exception without logging:** The catch block at L209–216 swallows the exception entirely without logging the original error. This could make debugging difficult when `openUrl` fails in production. Consider logging the error or including it in the returned message.
  - **L144–149 — Complex conditional for `envUrl`:** The ternary chain `options && Object.prototype.hasOwnProperty.call(options, 'envUrl') ? options.envUrl : typeof process !== 'undefined' && process?.env ? process.env.EXPO_PUBLIC_COMPANY_URL : undefined` is nested and potentially hard to follow. The `process?.env` optional chaining is good for environments where `process` exists but `process.env` might be undefined.
  - **L155 — `sanitizeCompanyUrl(DEFAULT_COMPANY_URL)` always succeeds:** Since `DEFAULT_COMPANY_URL` is a hardcoded `'https://orrnn.com'`, this call will always return the normalized href. This is technically redundant but maintains the pattern consistency of always sanitizing before returning. It's a minor stylistic choice, not a bug.

- **Recommended Changes & Improvements:**
  - **L209:** Log the caught exception for debugging purposes, e.g., `catch (err) { console.warn('[companyRuntime] openUrl failed:', err); ... }`. This would significantly aid production debugging when browser opening fails.
  - **L67:** Consider adding an explicit check for `trimmed.length < 1` before the `> MAX_COMPANY_URL_LENGTH` check to make the intent clearer (both bounds checked in sequence).
  - **L130–156:** Extract the priority-resolution logic into a small strategy pattern or a simple array of candidate sources for better extensibility. Currently, adding a new source (e.g., a "cached URL" tier) requires modifying the function body.
  - **L173–217:** Consider accepting a `timeoutMs` parameter for the `openUrl` call to prevent hanging if the browser fails to open. A race between `openUrl` and a timeout could provide better UX.
  - **L237:** Consider using a delimiter less likely to appear in URLs for `frameKey` (e.g., `::` instead of `:`) to avoid ambiguity if `resolvedUrl` contains colons (which `http://` URLs always do). While the composite key is only used for React key equality, the ambiguity could confuse future developers.
  - **General:** Add a `// Security: DO NOT remove credential checks without security review` comment above the credential checks (L82, L99) to deter accidental removal by future contributors who might view them as redundant.


---
<!-- chunk:m16-c002 in=7572 out=6420 verified=true -->

## `src/features/company/CompanyScreen.tsx` (Lines 1–496 of 496)

- **Purpose:** This file implements the Company tab/screen for the RTX5 mobile trading terminal. It renders an embedded WebView pane that displays a company/broker webpage (e.g., `https://orrnn.com`) inside the app, with a minimal toolbar containing a loading indicator and refresh button, error/fallback states, and proper lifecycle management via `RetainedLazyMount` for lazy instantiation and tab-switch preservation.

- **Why We Use It:** The Company section provides traders with in-app access to broker/company information without leaving the trading terminal. The architecture separates a low-level `CompanyWebViewPane` (the actual WebView body) from the exported `CompanyTab` (wraps in `RetainedLazyMount` for lazy-first-mount) and `CompanyScreen` (auto-detects navigation focus context). This three-layer composition enables reuse inside custom tab hosts, standard React Navigation stacks, and test harnesses without coupling to a specific navigation library.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `React`, `useCallback`, `useEffect`, `useMemo`, `useRef`, `useState` from the React core library. These hooks drive state management, memoization, and lifecycle side-effects for the WebView pane.

  - **L2–L11:** Destructures `Animated`, `BackHandler`, `Easing`, `Platform`, `StyleSheet`, `Text`, `View`, `useWindowDimensions` from `react-native`. `Animated` powers the spinner; `BackHandler` intercepts Android hardware back; `Easing.linear` provides constant-rate rotation; `Platform` guards Android-specific logic; `useWindowDimensions` enables tablet detection.

  - **L12:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` for the refresh and cloud-offline icons used in the toolbar and error card.

  - **L13:** Imports `useIsFocused` from `@react-navigation/native` to detect screen focus for the navigation-connected variant (`FocusedCompanyScreen`).

  - **L14:** Imports `useSafeAreaInsets` from `react-native-safe-area-context` to compute safe-area padding at the top of the component.

  - **L15–L19:** Imports `WebView`, `WebViewNavigation`, and `WebViewProps` types from `react-native-webview`. The component embeds a full WebView to render the remote company page inside the app.

  - **L21:** Defines `CompanyWebViewErrorEvent` as the parameter type of `WebViewProps['onError']`, using `Parameters<NonNullable<...>>[0]` to safely extract the event type even if the prop is optional. This avoids duplicating the native event type definition.

  - **L22:** Similarly defines `CompanyWebViewHttpErrorEvent` for the `onHttpError` callback parameter type, used in the HTTP error handler.

  - **L23:** Imports `useIsDarkTheme` from the app's theme state module to determine whether to apply dark or light company theme tokens.

  - **L24:** Imports `FastPressable` aliased as `Pressable` from the shared UI components. This is a performance-optimized pressable component with `latencyLabel` and `unstable_pressDelay` support for reducing perceived touch latency.

  - **L25:** Imports `FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TEXT_METRICS` from the typography theme system for consistent text styling across the app.

  - **L26–L32:** Imports company-specific runtime utilities: `COMPANY_FALLBACK_MESSAGE` (user-facing fallback text), `computeCompanyViewState` (derives UI state from resolved URL, reload nonce, loaded key, and error), `resolveCompanyUrl` (determines the effective URL from raw url or brokerConfig), `shouldAllowCompanyWebViewNavigation` (navigation guard to block disallowed URLs), and the `CompanyBrokerConfigLike` type. These are centralized in `companyRuntime` to separate business logic from rendering.

  - **L33:** Imports `getCompanyTheme` from `companyTheme.ts` to retrieve dark/light theme tokens.

  - **L34:** Imports `RetainedLazyMount` — a component that defers mounting its children until `active` is first true, then keeps them mounted across subsequent deactivations. This prevents WebView instantiation cost on app startup.

  - **L36–L45:** Defines `CompanyScreenProps` interface. `url` is the optional explicit URL; `brokerConfig` is an alternative broker configuration object; `active` controls lazy-first-mount behavior; `embedded` indicates whether the component is inside a dock/tab pane (affects top inset and toolbar height). The JSDoc comments document defaults and usage semantics.

  - **L47:** Defines `REFRESH_HIT_SLOP` as a constant object with 6px top/bottom and 8px left/right padding around the refresh button to improve touch target usability.

  - **L48:** Defines `TABLET_MIN_WIDTH` as 768 pixels — the threshold for tablet detection.

  - **L50–L53:** JSDoc comment block explaining that `CompanyWebViewPane` is rendered inside `RetainedLazyMount` for lazy-first-open instantiation and preservation across tab switches.

  - **L54–L59:** Defines `CompanyWebViewPane` as a `React.FC` with typed props (`url`, `brokerConfig`, `active`, `embedded`), wrapped in `React.memo` to prevent unnecessary re-renders when props haven't changed.

  - **L60:** Calls `useIsDarkTheme()` to get the current dark/light theme boolean from global state.

  - **L61:** Calls `getCompanyTheme(isDark)` to select the appropriate frozen theme token set.

  - **L62:** Calls `useSafeAreaInsets()` to get device safe-area insets for notch/status-bar handling.

  - **L63:** Calls `useWindowDimensions()` to get the window `width` for tablet detection.

  - **L64:** Computes `isTablet` as `width >= TABLET_MIN_WIDTH` (768px threshold).

  - **L66–L74:** Computes `resolvedUrl` via `useMemo` using `resolveCompanyUrl`. The logic branches: if `url` is provided (not `undefined`), it's wrapped as `{ url }`; otherwise `brokerConfig` is passed directly. This allows both explicit URL and broker-config-derived URL resolution. The memo dependencies are `[url, brokerConfig]`.

  - **L76:** `reloadNonce` state initialized to 0 — incremented on manual reload to force a new `frameKey` and thus a fresh WebView key.

  - **L77:** `loadedKey` state initialized to `null` — tracks the last successfully loaded frame key to detect stale state.

  - **L78:** `loadError` state initialized to `null` — holds error message string when WebView loading fails.

  - **L79:** `canGoBack` state initialized to `false` — tracks whether WebView has history for Android back-button handling.

  - **L81:** `webViewRef` — a ref to the `WebView` instance for imperative `goBack()` calls.

  - **L82:** `spinValue` — an `Animated.Value(0)` for the refresh icon rotation animation, accessed via `.current`.

  - **L83:** `spinLoopRef` — a ref to store the `Animated.CompositeAnimation` loop for cleanup when loading stops.

  - **L85–L94:** Computes `viewState` via `useMemo` using `computeCompanyViewState` with `{ resolvedUrl, reloadNonce, loadedKey, loadError }`. This is the core state machine that determines whether to show loading, error, fallback, or the WebView. Dependencies ensure recalculation on any relevant state change.

  - **L96:** Destructures `frameKey`, `loading`, `hasError`, `showFallback` from `viewState`. `frameKey` is used as the WebView's React `key` prop — changing it destroys and recreates the WebView. `showFallback` indicates the URL couldn't be resolved at all.

  - **L98–L102:** Effect to reset `loadError` and `canGoBack` when `resolvedUrl` changes. Comment: "Reset error and navigation history if the target URL changes." This ensures a clean state when navigating between different company URLs.

  - **L104–L128:** Effect for smooth continuous icon rotation while loading. Comment: "Smooth continuous icon rotation while loading." When `loading && active`: resets `spinValue` to 0, creates an `Animated.loop` with `timing` to value 1 over 850ms with linear easing and native driver, stores in `spinLoopRef`, and starts. Cleanup stops the loop and nulls the ref. When not loading/inactive: stops the loop, nulls the ref, resets `spinValue` to 0. Returns `undefined` explicitly in the else branch (L127) for ESLint compliance.

  - **L130–L142:** Computes `spinTransform` via `useMemo` — an interpolation from `[0, 1]` input to `['0deg', '360deg']` output, creating a continuous rotation transform applied to the refresh icon's `Animated.View`.

  - **L144–L149:** `handleReload` callback: early-returns if no `resolvedUrl`; clears `loadError` and `canGoBack`; increments `reloadNonce` via functional updater `(n) => n + 1` to avoid stale closure issues. The `resolvedUrl` dependency ensures the callback is stable.

  - **L151–L158:** `handleLoadEnd` callback: uses functional state updater on `loadError` to conditionally set `loadedKey` to `frameKey` only if there's no current error. The nested `setLoadedKey` inside the `setLoadError` updater is a pattern to batch state updates and avoid race conditions. Depends on `frameKey`.

  - **L160–L163:** `handleError` callback for `onError`: extracts `event.nativeEvent?.description?.trim()`, sets error to the description or a default "Unable to load company page" string. Empty dependency array — this callback is stable across renders.

  - **L165–L175:** `handleHttpError` callback for `onHttpError`: extracts `statusCode` and `url` from the event. Comment: "Only treat main-document HTTP >= 400 failures as page load errors." The condition checks `statusCode >= 400` AND either no error URL, or the error URL starts with the resolved URL (to avoid treating sub-resource failures like missing favicons as page errors). Sets error to `HTTP ${statusCode}`. Depends on `resolvedUrl`.

  - **L177–L179:** `handleProcessTerminated` callback: sets a user-friendly error "Page renderer interrupted" when the WebView renderer process crashes (Android) or content process terminates.

  - **L181–L183:** `handleNavigationStateChange` callback: updates `canGoBack` from `navState.canGoBack` to track WebView history availability.

  - **L185–L188:** `handleShouldStartLoadWithRequest` callback: delegates to `shouldAllowCompanyWebViewNavigation(request.url)` to block navigation to disallowed URLs (e.g., external links that should open in a browser instead).

  - **L190–L201:** Effect for Android hardware back button. Comment: "Android hardware Back button navigates WebView history when possible." Guards on `Platform.OS === 'android'`, `active`, and `canGoBack`. Adds a `hardwareBackPress` listener that calls `webViewRef.current.goBack()` and returns `true` (consuming the event) when possible, otherwise returns `false`. Cleanup removes the subscription. Dependencies: `[active, canGoBack]`.

  - **L203:** Computes `toolbarHeight` — uses `theme.toolbarHeightTablet` on embedded tablets, otherwise `theme.toolbarHeightMobile`. This provides a more compact toolbar on large embedded screens.

  - **L204:** Computes `topInset` — 0 when embedded (insets handled by parent), otherwise `insets.top` from safe area.

  - **L206–L215:** Root `View` with `testID="company-tab"`, applying `styles.root` and inline theme-driven `backgroundColor` and `paddingTop`. The `testID` enables integration testing.

  - **L217–L278:** Toolbar section. Comment on L217: "Minimal MT5-Parity Top Toolbar (strictly right-aligned Loading status + Refresh button only)." The toolbar `View` uses `styles.toolbar` with theme-driven `height`, `backgroundColor`, and `borderBottomColor`. When `!showFallback`: renders a `toolbarMetaGroup` containing an optional "Loading…" `Text` with `accessibilityLiveRegion="polite"` (L230–L238), and a `Pressable` refresh button (L240–L275) with `accessibilityRole="button"`, `accessibilityLabel="Refresh"`, `hitSlop`, `latencyLabel`, `unstable_pressDelay={0}`, pressed-state background color, an `Animated.View` with `spinTransform` for rotation, and a "Refresh" `Text` label. The `latencyLabel` prop is an RTX5-specific extension for measuring interaction latency.

  - **L280–L345:** Body section. Comment: "Full-Height Embedded Body." Three mutually exclusive branches:
    1. `showFallback` (L282–L291): centered `Text` with `COMPANY_FALLBACK_MESSAGE` for when no URL can be resolved.
    2. `hasError` (L292–L322): centered error card with `errorCard` styling, cloud-offline icon, fallback message, error subtitle showing the actual error string, and a "Retry" `Pressable` button.
    3. `resolvedUrl` exists (L323–L343): renders the `WebView` with `ref={webViewRef}`, `key={frameKey}` (forces re-creation on reload), `source={{ uri: resolvedUrl }}`, `originWhitelist={['https://*', 'http://*']}`, `javaScriptEnabled`, `domStorageEnabled`, `setSupportMultipleWindows={false}`, `allowsBackForwardNavigationGestures`, `pullToRefreshEnabled`, and event handlers for navigation, load end, error, HTTP error, process termination, and content process termination.
    4. `null` fallback (L344) when no URL is available and no error/fallback state applies (edge case guard).

  - **L350–L368:** `CompanyTab` export — an `React.memo`-wrapped component that wraps `CompanyWebViewPane` inside `RetainedLazyMount` with the `active` prop. Comment: "Active-prop controlled CompanyTab (usable inside retained tab hosts or tests without requiring React Navigation focus context)." This is the primary export for controlled environments.

  - **L370–L386:** `FocusedCompanyScreen` — a `React.memo`-wrapped component that uses `useIsFocused()` from React Navigation to derive the `active` prop. Comment explains it uses React Navigation's focus when no explicit `active` prop is provided. It omits `active` from its props type (`Omit<CompanyScreenProps, 'active'>`).

  - **L388–L399:** `CompanyScreen` export — a discriminating wrapper that checks `typeof props.active === 'boolean'`. If `active` is explicitly provided, delegates to `CompanyTab`; otherwise uses `FocusedCompanyScreen` (which relies on React Navigation focus). This allows the same component to work in both navigation-connected and custom tab host contexts.

  - **L401–L495:** `StyleSheet.create` block defining all component styles: `root` (flex:1), `toolbar` (row layout, padding, border), `toolbarMetaGroup` (right-aligned via `marginLeft: 'auto'`), `statusText`, `refreshBtn` (row, gap, border-radius), `refreshBtnText`, `body` (flex:1), `webView` (flex:1), `centeredState` (centered alignment), `fallbackText` (centered, medium size), `errorCard` (max-width 320, border-radius 10, padding 16), `errorTitle` (semibold), `errorSubtitle` (regular, smaller), `retryBtn` (row, centered, 36px height, rounded), `retryBtnText` (white, semibold). All text styles use the shared typography tokens (`FONT_SIZE`, `FONT_WEIGHT`, `TEXT_METRICS`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Default URL: `https://orrnn.com` (L37, documented in JSDoc)
  - The WebView's `originWhitelist` permits `https://*` and `http://*` (L330) — all HTTP/HTTPS origins are allowed within the WebView.
  - `handleShouldStartLoadWithRequest` (L186) delegates to `shouldAllowCompanyWebViewNavigation()` for navigation URL filtering.
  - No direct REST API calls in this file — all content is rendered via embedded WebView.

- **Strengthes:**
  - **L85–L94:** Clean separation of state machine logic into `computeCompanyViewState` makes the component's rendering decisions testable and predictable.
  - **L151–L158:** The `handleLoadEnd` pattern using functional state updaters (`setLoadError((currentError) => ...)`) correctly avoids stale closure issues and batches state transitions.
  - **L165–L175:** The HTTP error handler correctly filters sub-resource errors (e.g., missing favicons) vs. main-document errors using `startsWith(resolvedUrl)`.
  - **L190–L201:** Android back-button handling is properly guarded on platform, active state, and canGoBack, with correct subscription cleanup.
  - **L354–L399:** The three-layer composition (`CompanyWebViewPane` → `CompanyTab` → `CompanyScreen`) provides maximum flexibility for different hosting contexts.
  - **L66–L74:** The `resolvedUrl` memoization with fallback to `brokerConfig` provides a clean URL resolution strategy.
  - **L233:** `accessibilityLiveRegion="polite"` on the loading text enables screen reader announcements.

- **Issues, Bugs & Risks:**
  - **L76:** `reloadNonce` is never decremented — over many reloads it grows unbounded. While not a practical memory leak in JavaScript (integers are cheap), it's a minor code smell.
  - **L153–L155:** Calling `setLoadedKey(frameKey)` inside the `setLoadError` functional updater is a React anti-pattern. Nested state setters inside another state setter's updater function can cause unexpected behavior in React 18's concurrent mode. The `setLoadedKey` call should be extracted outside.
  - **L330:** `originWhitelist={['https://*', 'http://*']}` allows all origins, which somewhat undermines the `shouldAllowCompanyWebViewNavigation` guard if that function has gaps. The broad whitelist means any URL that passes the `shouldAllow` check can load from any origin.
  - **L124:** In the `else` branch of the spin animation effect (L124–L127), `spinLoopRef.current?.stop()` is called but the ref is only set to `null` on L125. If the effect re-runs rapidly (e.g., loading toggles quickly), there's a theoretical window where `spinLoopRef.current` could be a stale animation. The native driver mitigates visible artifacts but this is fragile.
  - **L194:** The closure captures `canGoBack` from the render scope. If `canGoBack` changes between the effect setup and the hardware back press, the captured value could be stale. However, the dependency array `[active, canGoBack]` on L201 causes the effect to re-register the listener, so this is correctly handled.
  - **L323–L343:** The three-way branch (`showFallback` / `hasError` / `resolvedUrl` / null) has an implicit state where `!showFallback && !hasError && !resolvedUrl` renders `null`. This could happen if `computeCompanyViewState` returns an unexpected combination, leaving the body empty with no user feedback.

- **Recommended Changes & Improvements:**
  - **L153–L155:** Extract `setLoadedKey` out of the `setLoadError` updater. Use `useEffect` or a `useCallback` that reads both states separately, or restructure to use a single reducer.
  - **L330:** Consider tightening `originWhitelist` to only allow the specific resolved domain rather than all HTTP/HTTPS origins.
  - **L323–L344:** Add a final fallback state (e.g., a loading spinner or empty state) for the edge case where none of the three primary conditions is met.
  - **General:** Consider adding a `testID` to the refresh button for integration testing.

---

## `src/features/company/companyTheme.ts` (Lines 1–71 of 71)

- **Purpose:** This file defines the design token system for the Company section's dark and light themes. It exports a `CompanyTheme` interface, two frozen theme constant objects (`COMPANY_DARK_THEME` and `COMPANY_LIGHT_THEME`), and a selector function `getCompanyTheme(isDark)` that returns the appropriate theme. These tokens achieve MT5-parity visual design across the embedded Company WebView pane.

- **Why We Use It:** Centralizing color and dimension tokens in a dedicated theme file ensures consistency with the MT5 trading terminal aesthetic, allows the rest of the codebase to reference theme tokens by semantic name rather than hardcoded values, and makes dark/light theme switching a simple ternary. The `Readonly` + `Object.freeze` pattern prevents accidental mutation of theme tokens at runtime. Consumers are `CompanyScreen.tsx` (L61) and potentially other Company-related components.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L3:** JSDoc comment: "Exact Dark & Light MT5-parity design tokens for the RTX5 Company section." Establishes the design intent — visual parity with MetaTrader 5's company/info pane.

  - **L5–L24:** Defines the `CompanyTheme` interface with 17 properties: `isDark` (boolean discriminator), `bgContainer`/`bgBody`/`bgWebView` (background colors at three nesting levels), `bgToolbar`/`borderToolbar` (toolbar appearance), `btnBg`/`btnBgPressed`/`btnBorder`/`btnText`/`btnTextPressed` (refresh button states), `statusText` (loading indicator color), `fallbackStateText` (no-URL fallback text color), `errorCardBg`/`errorCardBorder` (error card styling), `accent` (primary action color), `toolbarHeightMobile`/`toolbarHeightTablet` (responsive toolbar dimensions). This interface ensures type safety and documents all available theme tokens.

  - **L26–L45:** `COMPANY_DARK_THEME` — a frozen constant object implementing `CompanyTheme`. Uses dark palette: `#1f1f1f` backgrounds (L28–L30), `#2f2f2f` toolbar (L31), `#444444` borders (L32), `#2a2a2a` button backgrounds (L33), `#3d3d3d` pressed state (L34), `rgba(68,68,68,0.85)` semi-transparent button border (L35), `#e2e2e8` button text (L36), `#ffffff` pressed text (L37), `#a1a1aa` status text (L38), `#808088` fallback text (L39), `#2a2a2a` error card background (L40), `#444444` error card border (L41), `#347DFF` accent (L42), 38px mobile/27px tablet toolbar heights (L43–L44). `Object.freeze` prevents mutation. `Readonly<CompanyTheme>` provides compile-time protection.

  - **L47–L66:** `COMPANY_LIGHT_THEME` — a frozen constant object implementing `CompanyTheme`. Uses light palette: `#ffffff` backgrounds (L49–L51), `#f0f0f0` toolbar (L52), `#a0a0a0` borders (L53, L56), `#ffffff` button background (L54), `#e4e4e4` pressed background (L55), `#000000` button text (L57–L58), `#6d6d6d` status text (L59), `#6d6d6d` fallback text (L60), `#f0f0f0` error card background (L61), `#a0a0a0` error card border (L62), `#2563EB` accent (L63), same toolbar heights as dark theme (L64–L65). The accent color differs between themes (`#347DFF` dark vs `#2563EB` light) for better contrast on white backgrounds.

  - **L68–L70:** `getCompanyTheme(isDark: boolean)` function — a simple ternary selector returning `COMPANY_DARK_THEME` when `isDark` is true, `COMPANY_LIGHT_THEME` otherwise. The return type is `Readonly<CompanyTheme>`. This is a pure function with no side effects, making it trivially testable and suitable for use in `useMemo` contexts.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This is a pure design token definition file with no network or API interaction.

- **Strengths:**
  - **L26, L47:** `Object.freeze` + `Readonly<CompanyTheme>` provides both runtime and compile-time immutability guarantees, preventing accidental theme mutation.
  - **L5–L24:** The `CompanyTheme` interface provides excellent type safety and serves as self-documenting API for available theme tokens.
  - **L42 vs L63:** Different accent colors (`#347DFF` dark vs `#2563EB` light) demonstrate careful attention to contrast ratios and visual accessibility.
  - **L68–L70:** The selector function is a pure function, enabling easy unit testing and predictable behavior.

- **Issues, Bugs & Risks:**
  - **L35:** The `btnBorder` in dark theme uses `rgba(68, 68, 68, 0.85)` — a semi-transparent color that may render differently across platforms (iOS vs Android) or against varying background opacities. This could cause subtle visual inconsistencies.
  - **L43–L44, L64–L65:** The `toolbarHeightMobile` (38px) and `toolbarHeightTablet` (27px) values are duplicated across both themes. If one is updated without the other, the themes will have inconsistent toolbar heights. These could be extracted to shared constants.
  - **L39:** `fallbackStateText: '#808088'` in dark theme has a contrast ratio of approximately 3.7:1 against `#1f1f1f` background, which may not meet WCAG AA (4.5:1) for small text. This could be an accessibility concern.

- **Recommended Changes & Improvements:**
  - **L43–L44, L64–L65:** Extract `toolbarHeightMobile` and `toolbarHeightTablet` into shared constants (e.g., `TOOLBAR_HEIGHT_MOBILE = 38`, `TOOLBAR_HEIGHT_TABLET = 27`) to prevent drift between themes.
  - **L39:** Consider increasing the contrast of `fallbackStateText` in dark theme (e.g., from `#808088` to `#9a9aa2` or lighter) to meet WCAG AA compliance for small text on dark backgrounds.
  - **L35:** Consider using a fully opaque color for `btnBorder` in dark theme (e.g., `#444444` without alpha) to avoid platform-specific rendering differences.


---
<!-- chunk:m16-c003 in=1991 out=4171 verified=true -->

## `src/features/company/index.ts` (Lines 1–31 of 31)
- **Purpose:** This is the barrel/index module for the `company` feature. It re-exports all public symbols from the internal modules (`companyRuntime`, `companyTheme`, `RetainedLazyMount`, and `CompanyScreen`) so that external consumers (e.g., navigation stacks, parent feature modules) can import from a single canonical path (`src/features/company`) without needing to know the internal file structure.

- **Why We Use It:** Barrel/index files are a standard pattern in modular React Native architectures. They enforce a clear public API boundary for the `company` feature, allowing internal refactoring of sub-modules (e.g., `companyRuntime`, `companyTheme`) without breaking external imports. It also signals which symbols are intentionally public vs. internal implementation details.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `export {` — Opens the first export block, re-exporting runtime utilities from `./companyRuntime`.
  - **L2:** `COMPANY_FALLBACK_MESSAGE,` — A constant string used as a fallback when company data is unavailable (e.g., network error or missing configuration).
  - **L3:** `DEFAULT_COMPANY_URL,` — A constant URL string representing the default company information page path/endpoint, used when no custom URL is provided.
  - **L4:** `MAX_COMPANY_URL_LENGTH,` — A numeric constant defining the maximum allowed character length for a company URL, likely used in input validation to prevent excessively long or malicious URLs.
  - **L5:** `computeCompanyViewState,` — A function that computes the current view state (e.g., loading, loaded, error) for the company feature, likely based on data fetch status.
  - **L6:** `openCompanyInBrowser,` — An async function that opens a company URL in the device's external browser (e.g., via `Linking.openURL`), used for "view full details" or external link scenarios.
  - **L7:** `resolveCompanyUrl,` — A function that constructs or resolves the full company URL from a base URL and optional path parameters, respecting configuration like `CompanyBrokerConfigLike`.
  - **L8:** `sanitizeCompanyUrl,` — A security-sensitive function that validates and sanitizes URLs to prevent injection attacks or navigation to unauthorized domains.
  - **L9:** `shouldAllowCompanyWebViewNavigation,` — A guard function used in WebView `onNavigationStateChange` or `shouldStartLoading` to restrict navigation to only allowed domains/URLs, preventing WebView hijacking.
  - **L10:** `type CompanyBrokerConfigLike,` — A TypeScript interface/type describing the shape of broker configuration used by company URL resolution.
  - **L11:** `type CompanyBrowserRedirectResult,` — A type representing the result of attempting to open a URL in the external browser (success/failure with error info).
  - **L12:** `type CompanyViewState,` — A type (likely a union or enum) representing possible states of the company view (e.g., `'idle'`, `'loading'`, `'loaded'`, `'error'`).
  - **L13:** `type ResolveCompanyUrlOptions,` — A type describing the options/parameters accepted by `resolveCompanyUrl`.
  - **L14:** `} from './companyRuntime';` — Closes the export block; all symbols above are re-exported from the `companyRuntime` internal module.
  - **L15:** `export {` — Opens the second export block for theme-related symbols from `./companyTheme`.
  - **L16:** `COMPANY_DARK_THEME,` — A theme token/object for the dark mode variant of the company feature UI.
  - **L17:** `COMPANY_LIGHT_THEME,` — A theme token/object for the light mode variant of the company feature UI.
  - **L18:** `getCompanyTheme,` — A utility function that returns the appropriate theme object based on a parameter (e.g., user preference, system setting).
  - **L19:** `type CompanyTheme,` — A TypeScript type defining the shape of a company theme object (colors, fonts, etc.).
  - **L20:** `} from './companyTheme';` — Closes the theme export block.
  - **L21:** `export {` — Opens the third export block for the `RetainedLazyMount` component and its helper.
  - **L22:** `RetainedLazyMount,` — A React component that lazily mounts heavy content (like WebView) on first activation and retains it across subsequent tab switches, preserving state.
  - **L23:** `resolveNextRetainedMount,` — A pure helper function that determines whether the retained mount should render or return null, encapsulating the mounting decision logic.
  - **L24:** `type RetainedLazyMountProps,` — The props interface for `RetainedLazyMount`, defining `active`, `style`, and `children`.
  - **L25:** `} from './RetainedLazyMount';` — Closes the RetainedLazyMount export block.
  - **L26–L30:** `export { CompanyScreen, CompanyTab, type CompanyScreenProps, } from './CompanyScreen';` — Opens and closes the final export block, re-exporting the main `CompanyScreen` component, a `CompanyTab` sub-component or type, and `CompanyScreenProps` type from the `CompanyScreen` module. These are the primary UI entry points for the company feature.
  - **L31:** Empty trailing line — standard file termination.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a barrel/index file that only re-exports symbols; no network calls or endpoint definitions are present.

- **Strengths:**
  - **L1–L14:** Clear separation of concerns — runtime logic (`companyRuntime`), theming (`companyTheme`), mount optimization (`RetainedLazyMount`), and screen components (`CompanyScreen`) are each in separate modules but unified behind a single import path.
  - **L8–L9:** Exporting `sanitizeCompanyUrl` and `shouldAllowCompanyWebViewNavigation` as public API signals that URL sanitization is a first-class concern, promoting consistent security enforcement across consumers.
  - **L22–L24:** Exporting `resolveNextRetainedMount` alongside `RetainedLazyMount` enables unit testing of the mount logic in isolation.

- **Issues, Bugs & Risks:**
  - **L10:** `CompanyBrokerConfigLike` uses a "Like" suffix pattern which may indicate a structural/duck-typing interface rather than a strict contract. This can lead to runtime mismatches if the actual broker config shape diverges without TypeScript catching it.
  - **L22:** `RetainedLazyMount` is re-exported here, but the implementation lives in `RetainedLazyMount.tsx`. If consumers only see this barrel file, they may not realize it's a React component (vs. a utility), which could confuse the API surface.
  - No `export type` keyword is used for type-only exports (L10–L13, L19, L24, L30). In strict TypeScript configurations with `isolatedModules` or `verbatimModuleSyntax`, this could cause issues. Using `export type { ... }` would be safer for type-only symbols.

- **Recommended Changes & Improvements:**
  - Consider using `export type { ... }` for pure type exports (L10–L13, L19, L24, L30) to avoid potential issues with `isolatedModules` and to make the intent clear.
  - Add a JSDoc comment at the top of the file describing the public API contract and the feature's role within RTX5.
  - Consider adding an `export type { ... }` block specifically for types to separate runtime exports from type exports for better tree-shaking support in bundlers.

---

## `src/features/company/RetainedLazyMount.tsx` (Lines 1–59 of 59)
- **Purpose:** This file defines a `RetainedLazyMount` React component that implements a "lazy mount once, retain forever" pattern. Heavy child components (notably `WebView` instances for company information pages) are only instantiated on the first time the tab/pane becomes active, and once mounted, they are kept in the component tree (hidden via opacity/pointer-events) across subsequent tab switches. This preserves scroll position, form state, and avoids expensive re-mounting.

- **Why We Use It:** WebView components in React Native are extremely heavy — they instantiate a native browser context, load network resources, and consume significant memory. When users switch between tabs (e.g., Market → Company → News), naively unmounting/remounting WebViews causes flickering, state loss, and performance degradation. This component solves that by mounting heavy content exactly once and hiding it (not unmounting) when the tab is inactive. The `resolveNextRetainedMount` helper extracted to `companyRuntime` allows the decision logic to be tested independently.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `import React, { useEffect, useState } from 'react';` — Imports React and the two hooks used for state management. `useState` tracks whether the component has ever been activated; `useEffect` reacts to prop changes.
  - **L2:** `import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';` — Imports `StyleSheet` for defining styles, `View` as the container wrapper, and the types `StyleProp` and `ViewStyle` for the `style` prop type annotation.
  - **L3:** `import { resolveNextRetainedMount } from './companyRuntime';` — Imports the pure decision function that encapsulates the "should we render or not" logic, extracted to `companyRuntime` for testability and separation of concerns.
  - **L5:** `export { resolveNextRetainedMount };` — Re-exports the helper function from this file as well. This is a convenience re-export so consumers can import it from `RetainedLazyMount` directly if needed, though it is also exported from `index.ts`.
  - **L7:** `export interface RetainedLazyMountProps {` — Declares the exported props interface, making it available for consumers to type-check their usage.
  - **L8–L9:** `/** True while the pane/tab is visible and active. */ active: boolean;` — JSDoc comment and prop definition. `active` is the primary control prop: `true` means the tab is visible, `false` means it's hidden/backgrounded. This is the signal that triggers lazy mounting on first activation.
  - **L10–L11:** `/** Optional style for the retained container wrapper. */ style?: StyleProp<ViewStyle>;` — Optional style prop allowing consumers to customize the wrapper `View`'s styling (e.g., padding, margins, positioning within a tab layout).
  - **L12–L13:** `/** Content mounted lazily on the first 'active === true' and retained thereafter. */ children: React.ReactNode;` — The children to be lazily mounted. The JSDoc explicitly documents the lazy-then-retained lifecycle behavior.
  - **L16–L21:** JSDoc block explaining the design rationale — mirrors a web terminal's `RetainedLazyFeature` pattern, does NOT instantiate heavy children while `active` is `false`, mounts once on first `active === true`, and preserves scroll/page state across tab switches.
  - **L22:** `export const RetainedLazyMount: React.FC<RetainedLazyMountProps> = React.memo(({` — Defines the component as a named export, typed with `React.FC<RetainedLazyMountProps>`, and wrapped in `React.memo` to prevent unnecessary re-renders when parent re-renders but props haven't changed.
  - **L23–L25:** `active, style, children,` — Destructures the three props from the props object.
  - **L26:** `}) => {` — Opens the function body.
  - **L27:** `const [hasMounted, setHasMounted] = useState<boolean>(() => active);` — Initializes `hasMounted` state using a lazy initializer function. If the component initially renders with `active === true` (e.g., it's the default tab), `hasMounted` starts as `true`, meaning children render immediately. If `active` starts as `false`, `hasMounted` is `false`, and children are deferred.
  - **L29–L33:** `useEffect(() => { if (active && !hasMounted) { setHasMounted(true); } }, [active, hasMounted]);` — Effect that monitors `active` and `hasMounted` changes. When `active` becomes `true` and the component hasn't mounted yet, it sets `hasMounted` to `true`, triggering a re-render that renders children. The `!hasMounted` guard prevents redundant state updates. The dependency array includes both `active` and `hasMounted` to ensure the effect re-runs when either changes.
  - **L35–L37:** `if (!resolveNextRetainedMount(hasMounted, active)) { return null; }` — Delegates the render decision to the external `resolveNextRetainedMount` function. If the function returns `false`, the component renders nothing (`null`). This encapsulates the mount/unmount decision logic externally for testability.
  - **L39–L48:** The JSX return block:
    - **L40:** `<View` — Renders a `View` as the container wrapper.
    - **L41:** `style={[styles.container, !active && styles.hidden, style]}` — Applies three style layers: base container styles (`flex: 1`), conditional `hidden` style (opacity: 0 when inactive), and any consumer-provided `style` prop for customization. The array syntax allows style composition and override.
    - **L42:** `pointerEvents={active ? 'auto' : 'none'}` — Disables pointer/touch events when inactive, preventing accidental interactions with hidden content.
    - **L43:** `accessibilityElementsHidden={!active}` — Hides accessibility elements from screen readers when inactive, preventing confusion for visually impaired users.
    - **L44:** `importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}` — Sets the entire subtree as hidden from accessibility APIs when inactive, ensuring assistive technologies skip hidden tabs entirely.
    - **L46:** `{children}` — Renders the children content (e.g., WebView) only when `resolveNextRetainedMount` returns `true`.
    - **L47–L48:** Closing `</View>` tag and closing parenthesis.
  - **L49:** `});` — Closes the `React.memo` wrapper.
  - **L51–L58:** `StyleSheet.create({ container: { flex: 1 }, hidden: { opacity: 0 } })` — Defines two styles: `container` gives the wrapper full flex sizing, and `hidden` sets opacity to 0 to visually hide content without unmounting. Note: using `opacity: 0` rather than `display: none` is intentional — it keeps the component mounted in the native view hierarchy.
  - **L59:** Empty trailing line.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI component with no network calls or backend interaction.

- **Strengths:**
  - **L22:** `React.memo` prevents unnecessary re-renders, which is critical for a component wrapping heavy children like WebView.
  - **L27:** Lazy initializer `useState<boolean>(() => active)` correctly handles the edge case where the component first mounts with `active === true` (default tab scenario).
  - **L35:** Extracting mount logic to `resolveNextRetainedMount` enables unit testing of the decision logic without rendering the component.
  - **L42–L44:** Comprehensive accessibility handling — `pointerEvents`, `accessibilityElementsHidden`, and `importantForAccessibility` ensure screen readers and assistive technologies correctly handle hidden tabs.
  - **L41:** Style composition using array syntax `[styles.container, !active && styles.hidden, style]` allows flexible consumer customization while providing sensible defaults.

- **Issues, Bugs & Risks:**
  - **L5 (Duplicate Re-export):** `resolveNextRetainedMount` is re-exported here AND also exported from `index.ts` via L23 of `index.ts`. This creates a dual export path. If consumers import from both paths, there's no runtime conflict (same reference), but it could cause confusion about the canonical source. This is a minor maintainability concern.
  - **L29–L33 (Effect Dependency on `hasMounted`):** Including `hasMounted` in the dependency array means the effect re-runs after `setHasMounted(true)` triggers a re-render. On the second run, `hasMounted` is `true` and `!hasMounted` is `false`, so the guard prevents redundant state updates. This works correctly but is slightly inefficient — the effect fires unnecessarily on the second render cycle. A ref-based approach (`useRef`) would avoid this extra render cycle entirely.
  - **L55–L57 (Opacity-based Hiding):** Using `opacity: 0` to hide inactive content means the content is still fully rendered in the native view hierarchy. For WebViews, this means the WebView continues to consume memory and potentially network resources (e.g., background JavaScript execution, polling) even when hidden. There's no mechanism to suspend/deactivate the WebView's background activity.
  - **L41 (Style Prop Override Risk):** The consumer-supplied `style` prop is applied last in the array, which means it can override `styles.hidden` (`opacity: 0`). If a consumer passes `{ opacity: 1 }` in their style prop, the hidden state would be visually broken. This is an implicit contract risk.

- **Recommended Changes & Improvements:**
  - Consider using `useRef` instead of `useState` for the `hasMounted` tracking to avoid unnecessary re-render cycles. A `useRef` would eliminate the state update on line 31 and the associated re-render.
  - Add a comment or JSDoc noting that the `style` prop should not override the `hidden` style (opacity), or move the `hidden` style after the consumer `style` to ensure it takes precedence: `style={[styles.container, style, !active && styles.hidden]}`.
  - For WebView children specifically, consider adding an `onActiveChange` callback or context that allows child components to suspend/resume background activity (e.g., pausing network requests) when the tab is inactive, reducing resource consumption.
  - Remove the re-export of `resolveNextRetainedMount` on L5 if it's already exported from `index.ts` to maintain a single canonical export path.


---
<!-- chunk:m16-c004 in=9051 out=5216 verified=true -->

## `src/features/mail/MailboxScreen.tsx` (Lines 1–650 of 981)

- **Purpose:** Implements the live Broker Mailbox screen within the RTX5 mobile trading terminal. It handles fetching (`GET /api/v2/mail`), displaying, marking as read, replying to, and deleting broker mailbox messages. The component manages five distinct visual states: unauthenticated, loading, error, unavailable, and ready. It also renders an inline reply form, a message detail reader, and a pull-to-refresh virtual list of messages.

- **Why We Use It:** This screen is the dedicated UI for the broker communication channel (mailbox) within the mobile app. It is needed because brokers push account-specific notifications (e.g., margin calls, trade confirmations, account updates) through this mailbox. The component is designed with comprehensive state management, optimistic UI updates for mark-read, abort controller cancellation for race-condition prevention, and theme-aware styling. It follows the RTX5 pattern of separating the outer focus-gate wrapper (`MailboxScreen`) from the inner memoized implementation (`MailboxScreenInner`) to avoid unnecessary re-renders when the screen is unfocused.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–9:** File-level documentation block. Identifies the file as `src/features/mail/MailboxScreen.tsx` and describes its purpose: implementing the live Broker Mailbox screen with `GET /api/v2/mail` support, mark-read, reply, delete functionality, and five UI states (unauthenticated, empty, loading, error, unavailable). Explicitly states "zero mock data" — all data comes from live backend endpoints.

  - **L11–48:** Import block. Imports `Ionicons` for icon rendering, `useIsFocused` for screen-focus lifecycle awareness, `router` from expo-router for navigation, React primitives (`memo`, `useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`), various React Native components (`ActivityIndicator`, `Alert`, `FlatList`, `KeyboardAvoidingView`, `Platform`, `RefreshControl`, `ScrollView`, `StyleSheet`, `Text`, `TextInput`, `View`), `useSafeAreaInsets` for device notch handling, API functions (`deleteMail`, `listMail`, `MailServiceUnavailableError`, `MailUnauthenticatedError`, `markMailRead`, `replyMail`, `type MailMessage`), i18n `useTranslation`, theme utilities (`useIsDarkTheme`, `useTheme`), user preferences store (`useUserPreferences`), custom UI components (`FastPressable`, `Screen`, `hideSidebarDestination`), glass theme tokens (`GDark`, `GLight`, `ThemeColors`), typography constants, `safeRouterBack` navigation helper, and `hasAuthenticatedAccountSession` for auth state checking.

  - **L50–55:** `MailboxViewState` discriminated union type definition. Five variants: `unauthenticated`, `loading`, `unavailable` (with message), `error` (with message), and `ready` (with `messages: MailMessage[]`). This is a clean state machine that prevents invalid states like showing messages in an error state.

  - **L57–73:** `formatMailTimestamp` helper function. Takes a `timestampSeconds` (Unix epoch seconds). Returns empty string for non-finite or non-positive values. Converts to `Date` using milliseconds (`* 1000`), validates the date is finite, then formats as `YYYY-MM-DD HH:mm` using `padStart(2, '0')` for month, day, hours, and minutes. Uses local timezone via `getHours()`/`getMinutes()` rather than UTC.

  - **L75–79:** `formatReplySubject` helper. Trims the input subject; returns bare `'Re:'` if empty, otherwise prepends `Re: ` only if the trimmed subject doesn't already start with `re:` (case-insensitive regex). Prevents double-prefixing like "Re: Re: something."

  - **L81–84:** `MailboxScreen` outer wrapper component. Uses `useIsFocused()` to get focus state and passes it as a prop to `MailboxScreenInner`. This separation exists so the inner component is `memo`-wrapped and avoids re-rendering when the screen is backgrounded.

  - **L86–90:** `MailboxScreenInner` memo component declaration. Receives `isScreenFocused` as a boolean prop. The `memo()` wrapper prevents unnecessary re-renders when the parent's focus state hasn't changed.

  - **L91–94:** Hooks for theming: `useTheme({ active: isScreenFocused })` returns theme colors `T`, `useIsDarkTheme` returns boolean `isDark`, `useSafeAreaInsets` returns device safe area `insets`, and `useTranslation` provides i18n function `t`. All pass `isScreenFocused` as the `active` parameter for lazy theme computation.

  - **L96–98:** User preference selectors. `isLoggedIn` is selected from the global preferences store. `accountDetails` is also selected. `isAccountConnected` is derived via `hasAuthenticatedAccountSession(isLoggedIn, accountDetails)` — a guard function that checks both login state and valid account details.

  - **L100–108:** State declarations. `viewState` uses lazy initializer to set initial state based on `isAccountConnected` (either `'loading'` or `'unauthenticated'`). `selectedMailId` tracks which message is open in detail view. `replyOpen` toggles the inline reply form. `replySubject` and `replyBody` hold the reply form text. `actionBusy` indicates an in-flight action (delete, reply). `actionFeedback` is a nullable object with `kind: 'error' | 'success'` and `text` for inline feedback banners.

  - **L110:** `abortControllerRef` — a `useRef` to store the current `AbortController` instance. This is critical for cancelling in-flight network requests when the screen loses focus or a new request supersedes an old one.

  - **L112–115:** `styles` memoized via `useMemo` with dependencies `[T, isDark, insets.top, insets.bottom]`. Calls `makeMailboxStyles(T, isDark, insets.top, insets.bottom)` — a function defined later in the file (beyond line 650) that produces all component styles as a `StyleSheet`.

  - **L117–151:** `loadInbox` callback. Guard at L118: if `!isAccountConnected`, sets unauthenticated state and returns early. L123: Aborts any existing `AbortController` before starting a new request. L124–125: Creates a fresh `AbortController` and stores it in the ref. L127–129: If `showSpinner` is true, transitions to `'loading'` unless already in `'ready'` state (pull-to-refresh optimization). L132: Calls `listMail({ signal: controller.signal })` to fetch messages. L133–134: After success, checks `controller.signal.aborted` to prevent stale state updates. Sets view to `'ready'` with messages. L135–150: Error handling distinguishes three cases: `MailUnauthenticatedError` (session expired), `MailServiceUnavailableError` (service down), and generic errors (network issues). Each maps to a specific `viewState` kind. Dependencies: `[isAccountConnected, t]`.

  - **L153–173:** `useEffect` for screen lifecycle. L154–158: If screen is not focused, aborts any in-flight request and returns early — prevents background network activity. L160–164: If account is not connected, resets selection state to null, closes reply, and sets unauthenticated state. L167: If focused and connected, calls `void loadInbox(true)` with spinner. L169–172: Cleanup function aborts the controller on unmount or dependency change. Dependencies: `[isAccountConnected, isScreenFocused, loadInbox]`.

  - **L175–178:** `selectedMessage` memo. Derived from `viewState` — only computed when `viewState.kind === 'ready'` and `selectedMailId` is set. Uses `Array.find()` to locate the message by ID, falls back to `null`.

  - **L180–183:** `unreadCount` memo. Computed when `viewState.kind === 'ready'`. Counts messages where `!item.read`. Used in the header title badge.

  - **L185–198:** `handleBack` callback. Implements a two-level back navigation: first, if a message is selected (detail view), it goes back to the list by clearing `selectedMailId`, `replyOpen`, and `actionFeedback`. If no message is selected, it tries `hideSidebarDestination()` first (for sidebar hosts), then falls back to `safeRouterBack(router, '/(tabs)/settings')`. Dependency: `[selectedMessage]`.

  - **L200–230:** `handleMarkRead` callback. L201: Early return if already read. L203–211: Optimistically updates the view state to mark the message as read immediately (UI responsiveness). L213–229: Calls `markMailRead(message.id)` to the backend. On failure, rolls back the optimistic update (reverts to `read: false`) and sets error feedback. This optimistic-then-confirm pattern ensures snappy UX. Dependency: `[t]`.

  - **L232–241:** `handleOpenMessage` callback. Sets `selectedMailId` to the message ID, closes reply form, formats the reply subject using `formatReplySubject`, clears reply body, clears feedback. If the message is unread, triggers `handleMarkRead` via `void` (fire-and-forget, since the mark-read is optimistic). Dependency: `[handleMarkRead]`.

  - **L243–278:** `handleDeleteMessage` callback. Defines an inner `executeDelete` async function. L245–246: Sets `actionBusy=true`, clears feedback. L248: Calls `deleteMail(message.id)`. L249–255: On success, filters the deleted message out of the state. L256–259: If the deleted message was selected, clears the detail view. L260–264: On failure, sets error feedback. L266: Finally block resets `actionBusy`. L270–277: Uses `Alert.alert` with Cancel and destructive Delete buttons for user confirmation. Dependencies: `[selectedMailId, t]`.

  - **L280–315:** `handleSendReply` callback. L281: Guards against null `selectedMessage` or active `actionBusy`. L282–290: Validates both subject and body are non-empty after trimming; shows error feedback if not. L292–293: Sets busy state, clears feedback. L295–300: Calls `replyMail` with `mailId`, `to` (from original message sender), `subject`, and `body`. L301–306: On success, clears reply form, closes reply panel, shows success feedback with the server's message or fallback. L307–311: On failure, shows error feedback. L313: Finally resets busy state. Dependencies: `[actionBusy, replyBody, replySubject, selectedMessage, t]`.

  - **L317–357:** JSX render — header section. L318: Root `Screen` component with dynamic styles. L319–331: Back button using `FastPressable` with `activateOnPressIn`, zero press delay, and accessibility label. L333–341: Title shows "Message" when viewing detail, or "Mailbox (N)" with unread count badge when messages exist. L343–356: Conditional right-side button — shows refresh button when no message is selected and account is connected; otherwise renders an invisible spacer for layout symmetry.

  - **L359–362:** `KeyboardAvoidingView` wrapper. Uses `Platform.OS === 'ios'` for `padding` behavior; Android handles keyboard avoidance natively. This is essential for the reply form's text inputs.

  - **L363–370:** Unauthenticated state rendering. Shows a lock icon, "Sign in required" title, and explanatory subtitle about connecting a trading account.

  - **L371–375:** Loading state rendering. Shows a large `ActivityIndicator` with accent color (fallback `#3B82F6`) and "Loading mailbox..." subtitle.

  - **L376–389:** Unavailable state rendering. Shows mail-unread icon, "Mailbox unavailable" title, the error message, and a retry button that calls `loadInbox(true)`.

  - **L390–403:** Error state rendering. Shows alert-circle icon in red (`#EF4444`), "Unable to load mailbox" title, error message, and retry button.

  - **L404–411:** Message detail view (when `selectedMessage` is truthy). Uses `ScrollView` with `contentContainerStyle` for reader content, `keyboardShouldPersistTaps="always"` for reply form interaction, and conditional `canCancelContentTouches` for iOS.

  - **L412–426:** Message card content. Shows subject, sender (`from`), timestamp (only if `> 0`), a divider, and body text (fallback: "(Empty message)" for empty bodies).

  - **L428–444:** Action feedback banner. Conditionally rendered when `actionFeedback` is non-null. Uses dynamic styling based on `kind` — error gets red (`#EF4444`), success gets green (`#16A34A`).

  - **L446–479:** Action buttons row. Three buttons: Reply (toggle), Mark Read (conditional on unread), and Delete. Reply toggles `replyOpen`. Mark Read calls `handleMarkRead`. Delete calls `handleDeleteMessage` and is disabled when `actionBusy`.

  - **L481–512:** Inline reply form. Conditionally rendered when `replyOpen` is true. Contains a subject `TextInput`, a multiline body `TextInput` with `textAlignVertical="top"`, and a send button that shows "Sending..." when busy. The send button is disabled when `actionBusy` to prevent double submissions.

  - **L514–529:** Empty state rendering. When `viewState.messages.length === 0`, shows mail-open icon, "No messages" title, subtitle, and a refresh button.

  - **L530–543:** Fallback to `MailboxVirtualList` component for the message list view. Passes messages, handlers, styles, theme, and dark mode flag as props.

  - **L546–620:** `MailboxListRow` memo component. Renders a single message row in the list. Props: `item` (MailMessage), `isFirst`/`isLast` (for border styling), `onOpenMessage`/`onDeleteMessage` callbacks, `styles`, `mutedColor`, `deleteLabel`. L566–571: Root view with conditional first/last border styling. L573–616: `FastPressable` wrapping the entire row for open action, with pressed state styling. Contains unread indicator dot, sender name, timestamp, subject, and optional body preview (2 lines). L606–615: Nested delete button with hitSlop and accessibility label. L617: Divider between rows (hidden for last item).

  - **L622–650:** `MailboxVirtualList` memo component declaration. Props: `messages`, `onOpenMessage`, `onDeleteMessage`, `onRefreshInbox`, `styles`, `T`, `isDark`. L639: Gets i18n translation function. L640: `refreshing` state for pull-to-refresh indicator. L642–645: `handleRefresh` callback sets refreshing true, calls `onRefreshInbox()`, and sets refreshing false in `.finally()`. L647: `keyExtractor` for FlatList using `String(item.id)`. L648: `deleteLabel` for accessibility. L650: `renderItem` callback begins (continues beyond this slice).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/v2/mail` — via `listMail()` (imported from `../../api/mail`). Fetches all mailbox messages. Accepts `signal` for AbortController cancellation.
  - Mark-read action — via `markMailRead(message.id)`. Endpoint path not visible in this slice but implied to be a PATCH/PUT on the mail resource.
  - Reply action — via `replyMail({ mailId, to, subject, body })`. Sends a reply to a specific message.
  - Delete action — via `deleteMail(message.id)`. Deletes a specific message.
  - Error types: `MailUnauthenticatedError` (session expired → unauthenticated state), `MailServiceUnavailableError` (service down → unavailable state).
  - No WebSocket events, Binary TCP opcodes, or explicit timeouts/retries defined in this slice.

- **Strengths:**
  - **L50–55:** Discriminated union state machine (`MailboxViewState`) prevents impossible states like showing messages during loading.
  - **L110, L123–126, L133, L136:** AbortController pattern with `.signal.aborted` checks prevents race conditions between rapid refreshes and stale state updates.
  - **L154–158:** Focus-aware lifecycle management aborts in-flight requests when the screen loses focus, saving bandwidth and battery.
  - **L200–229:** Optimistic UI update for mark-read with rollback on failure provides excellent perceived performance.
  - **L57–73:** `formatMailTimestamp` has defensive validation against non-finite timestamps and invalid dates.
  - **L75–79:** `formatReplySubject` prevents double "Re:" prefixing with case-insensitive regex.
  - **L81–84 + L86–90:** `memo` + `useIsFocused` separation is a well-established React Native performance pattern.
  - **L243–278:** Destructive delete action requires `Alert.alert` confirmation, preventing accidental message deletion.
  - **L284–290:** Input validation with clear error feedback for empty subject/body before sending reply.
  - **L323–325:** `FastPressable` with `activateOnPressIn` and `unstable_pressDelay={0}` reduces perceived tap latency for the back button.
  - **L546–620:** `MailboxListRow` is properly memoized with all necessary props, preventing unnecessary re-renders in the FlatList.

- **Issues, Bugs & Risks:**
  - **L62–72:** `formatMailTimestamp` uses local timezone (`getHours()`/`getMinutes()`) which may produce different results depending on device timezone. If the broker's timestamps are in a specific timezone (likely UTC+0), this could confuse users about when messages were sent. Consider using UTC or showing timezone offset.
  - **L132:** `listMail({ signal: controller.signal })` — no timeout is configured. If the server hangs indefinitely, the request will remain pending until the screen is unfocused. A request-level timeout would be more robust.
  - **L200–230:** `handleMarkRead` performs optimistic update but has no mechanism to prevent double-taps. A user could tap "Mark read" multiple times rapidly, firing multiple `markMailRead` calls. The early return at L201 only checks if already read in the state, but the state update at L203 is asynchronous (React batched update), so two synchronous calls before the re-render could both pass the guard.
  - **L243–278:** `handleDeleteMessage` captures `selectedMailId` from the closure at L256, but between the time the alert is shown and the user presses "Delete", the `selectedMailId` could have changed (e.g., user navigated away and back). The check at L256 uses a stale closure value.
  - **L256–259:** The condition `if (selectedMailId === message.id)` uses the closure-captured `selectedMailId` which may be stale if the state has changed between alert creation and button press. This could result in clearing the wrong selection or not clearing the selection at all.
  - **L295–300:** `replyMail` sends `to: selectedMessage.from` — this assumes the `from` field is a valid email/address that the backend can route replies to. If the backend expects a different recipient identifier, this contract may break.
  - **L640–645:** `handleRefresh` in `MailboxVirtualList` uses `void onRefreshInbox().finally(...)` but `onRefreshInbox` calls `loadInbox(false)` which may not set state if the abort controller was already triggered. The `.finally()` will still fire, but the `refreshing` state may briefly flash.
  - **L58–59:** `formatMailTimestamp` returns empty string for `timestampSeconds <= 0`, but the L416 check only conditionally renders the timestamp `> 0`. If `formatMailTimestamp` returns `''` for a valid-but-zero timestamp, the check is redundant but not harmful.
  - **L100–102:** The lazy initializer for `viewState` uses `isAccountConnected` which is derived from `useUserPreferences` selectors. If the preferences store hasn't hydrated yet (e.g., on app cold start), `isAccountConnected` may be `false`, causing a flash of the "unauthenticated" state before the store hydrates and triggers a re-render.

- **Recommended Changes & Improvements:**
  - Add a request timeout (e.g., 15 seconds) to the `listMail`, `markMailRead`, `replyMail`, and `deleteMail` calls to prevent indefinite hanging.
  - Add debounce or disable logic to `handleMarkRead` to prevent rapid double-tap race conditions on the optimistic update.
  - In `handleDeleteMessage`, capture `selectedMailId` at the time the alert is confirmed rather than relying on the closure value, or use a functional state update pattern like `setSelectedMailId(prev => prev === message.id ? null : prev)`.
  - Consider using `Intl.DateTimeFormat` or a timezone-aware date library instead of raw `Date` methods for `formatMailTimestamp` to handle timezone consistency.
  - Add a guard in `MailboxVirtualList`'s `handleRefresh` to prevent concurrent refresh operations (check if `refreshing` is already true before proceeding).
  - Consider extracting `handleMarkRead` logic to a shared hook if other screens (e.g., news) also need mark-as-read functionality, promoting DRY principles.
  - Add `accessibilityLabel` to the message rows' text content for screen reader users — currently only the delete button has an accessibility label, but the message content rows don't describe their full content.


---
<!-- chunk:m16-c005 in=4884 out=4530 verified=true -->

## `src/features/mail/MailboxScreen.tsx` (Lines 651–981 of 981)

- **Purpose:** This is the final segment of the `MailboxScreen.tsx` file (lines 651–981). It contains: (1) the memoized `renderItem` function and `FlatList` configuration for the mailbox message list view, (2) a comprehensive `makeMailboxStyles` factory function that produces the full `StyleSheet` object for both the mailbox list mode and the message reader/reply mode, supporting dark/light theme switching and safe-area insets.

- **Why We Use It:** The list rendering section is separated into `useMemo`/`useCallback` to prevent unnecessary re-renders of each row in long mail lists—a critical optimization for mobile devices. The `makeMailboxStyles` factory is used instead of a static `StyleSheet.create` call because the component supports dynamic theme switching (dark/light) and dynamic safe-area values, requiring styles to be recomputed when theme or layout changes. This pattern aligns with the project's `ThemeColors`-driven design system.

- **Line-by-Line & Comment Walkthrough:**

  - **L651:** The `renderItem` callback for `FlatList`—receives `{ item, index }` typed as `{ item: MailMessage; index: number }`. Each item is a `MailMessage`.
  - **L652–658:** Renders a `<MailboxListRow>` component, passing `item`, `isFirst` (L654: true only for index 0), `isLast` (L655: true only for the last message), `onOpenMessage` handler, `onDeleteMessage` handler, `styles` (the theme-aware StyleSheet), `mutedColor` (from theme token `T.textMuted`), and `deleteLabel` (localized string).
  - **L659:** Sets `mutedColor` to `T.textMuted`—a theme-dependent color for secondary text.
  - **L660:** Passes `deleteLabel` for the swipe-to-delete or delete button label text.
  - **L661:** Closes the JSX for the rendered row.
  - **L662:** Closes the arrow function body.
  - **L663:** Dependency array for `useCallback` (or `useMemo`): `[T.textMuted, deleteLabel, messages.length, onDeleteMessage, onOpenMessage, styles]`—ensures the render function is recreated only when these values change.
  - **L664:** Closes the memoization block.

  - **L666:** `return (` — the component's return JSX.
  - **L667–689:** Renders a `<FlatList>` for the message list:
    - **L668:** `data={messages}` — the array of mail messages.
    - **L669:** `keyExtractor={keyExtractor}` — unique key for each list item.
    - **L670:** `renderItem={renderItem}` — the memoized render function from above.
    - **L671:** `style={styles.flex}` — flex:1 to fill available space.
    - **L672:** `contentContainerStyle={styles.listContent}` — padding + safe-area bottom inset.
    - **L673:** `keyboardShouldPersistTaps="always"` — allows tapping rows while keyboard is visible.
    - **L674:** `canCancelContentTouches={Platform.OS === 'ios'}` — iOS-specific touch cancellation behavior.
    - **L675:** `showsVerticalScrollIndicator={false}` — hides scroll indicator for cleaner UI.
    - **L676:** `initialNumToRender={12}` — renders 12 items initially to balance memory vs. load time.
    - **L677:** `maxToRenderPerBatch={10}` — renders at most 10 additional items per batch during scroll.
    - **L678:** `updateCellsBatchingPeriod={16}` — batches cell updates at ~16ms intervals (one frame at 60fps).
    - **L679:** `windowSize={7}` — keeps 7 screens' worth of items in memory for smooth scrolling.
    - **L680:** `removeClippedSubviews={Platform.OS === 'android'}` — Android-only optimization to unmount off-screen views.
    - **L681–688:** `refreshControl` — a `<RefreshControl>` with `refreshing` state, `onRefresh` handler, theme-aware `tintColor` (light gray for dark mode, `#131722` for light mode), and spinner color using `T.accent`.
    - **L690:** Closing `/>` for FlatList.
  - **L691:** `});` — closes the `React.memo` or component definition.

  - **L693–698:** `makeMailboxStyles` function signature: takes `T: ThemeColors`, `isDark: boolean`, `safeTop: number`, `safeBottom: number`.
  - **L699:** `cardBg` — dark mode uses `#1E1E1E`, light mode uses `#FFFFFF`.
  - **L700:** `borderColor` — semi-transparent white for dark mode, semi-transparent slate for light mode.
  - **L701:** `accent` — uses `T.accent` if available, otherwise falls back to `#347DFF` (dark) or `#2563EB` (light). Defensive fallback pattern.

  - **L703–704:** `flex` style: `{ flex: 1 }` for full-height container.
  - **L705–708:** `screen` style: flex:1, background is `#121212` (dark) or `GLight.bg` (light theme background).
  - **L709–718:** `header` style: horizontal row, center-aligned, space-between justified, 16px horizontal padding, dynamic top padding from safe area (`Math.max(safeTop, 0) + 8`), 12px bottom padding, hairline border bottom.
  - **L719–726:** `headerIconBtn` style: 38×38 circular button (`borderRadius: 19`), centered content, semi-transparent background (theme-dependent).
  - **L727–730:** `headerRightSpacer` style: 38×38 empty spacer to balance the header layout.
  - **L731–735:** `headerTitleWrap` style: `flex: 1`, center-aligned, 12px horizontal padding.
  - **L736–740:** `headerTitle` style: `T.text` color, `FONT_SIZE.xl`, semibold weight.
  - **L741–747:** `stateContainer` style: flex:1, center-aligned both axes, 32px horizontal padding, 10px gap between children. Used for empty/error/loading states.
  - **L748–754:** `stateTitle` style: theme text color, `FONT_SIZE.lg`, semibold, centered, 6px top margin.
  - **L755–760:** `stateSub` style: `T.textMuted` color, `FONT_SIZE.md`, centered, 20px line height.
  - **L761–767:** `retryBtn` style: 10px top margin, 18px/10px padding, 10px border radius, accent background color.
  - **L768–772:** `retryBtnText` style: white text, `FONT_SIZE.md`, semibold.
  - **L773–776:** `listContent` style: 16px padding all sides, bottom padding includes safe area (`Math.max(safeBottom, 16) + 16`).
  - **L777–783:** `listCard` style: card background, 14px border radius, 1px border, `overflow: 'hidden'` to clip children to border radius.
  - **L784–789:** `rowCardItem` style: card background, left+right borders—forms the left/right edges of the list card container.
  - **L790–795:** `rowCardItemFirst` style: top border, top border radii (14px), `overflow: 'hidden'`—rounds the top of the first list item.
  - **L796–801:** `rowCardItemLast` style: bottom border, bottom border radii (14px), `overflow: 'hidden'`—rounds the bottom of the last list item.
  - **L802–808:** `mailRow` style: horizontal row, vertically centered, 13px/14px padding, 10px gap.
  - **L809–811:** `mailRowPressed` style: subtle background highlight for pressed state, theme-dependent semi-transparent colors.
  - **L812–816:** `unreadSlot` style: 10px width, center-aligned both axes—container for the unread indicator dot.
  - **L817–822:** `unreadDot` style: 8×8 circle (`borderRadius: 4`), accent background color—the unread message indicator.
  - **L823–826:** `mailRowMain` style: `flex: 1`, 3px gap between sub-elements (sender, subject, preview).
  - **L827–832:** `mailRowHeader` style: horizontal row, center-aligned, space-between justified, 8px gap—contains sender name and timestamp.
  - **L833–838:** `mailFrom` style: `flex: 1`, `T.textMuted` color, `FONT_SIZE.sm`, medium weight—sender display name.
  - **L839–842:** `mailUnreadText` style: `T.text` color, semibold—makes unread message text bolder.
  - **L843–846:** `mailTime` style: `T.textMuted` color, `FONT_SIZE.xs`—small timestamp text.
  - **L847–851:** `mailSubject` style: `T.text` color, `FONT_SIZE.md`, medium weight—the subject line.
  - **L852–856:** `mailPreview` style: `T.textMuted` color, `FONT_SIZE.sm`, 18px line height—message preview snippet.
  - **L857–859:** `rowDeleteBtn` style: 6px padding—delete button within a row.
  - **L860–863:** `divider` style: hairline height, border color background—separates list items.
  - **L864–868:** `readerContent` style: 16px padding, bottom padding includes safe area + 20px extra, 14px gap—container for the message reader/detail view.
  - **L869–876:** `card` style: card background, 14px border radius, 1px border, 16px padding, 10px gap—generic card container used in reader view.
  - **L877–881:** `readerSubject` style: `T.text` color, `FONT_SIZE.xl`, semibold—message subject in reader view.
  - **L882–886:** `readerMetaRow` style: horizontal row, space-between justified, 8px gap—metadata row (from, date).
  - **L887–890:** `readerMetaText` style: `T.textMuted` color, `FONT_SIZE.sm`—metadata text in reader.
  - **L891–895:** `readerBody` style: `T.text` color, `FONT_SIZE.md`, 22px line height—message body content.
  - **L896–900:** `readerActionsRow` style: horizontal row, flexWrap, 10px gap—action buttons row (reply, delete, etc.).
  - **L901–911:** `actionBtn` style: horizontal row, center-aligned, 6px gap, 14px/10px padding, 10px border radius, card background, 1px border—generic action button.
  - **L912–915:** `actionPrimary` style: accent background and border color—primary action button variant.
  - **L916–918:** `actionDanger` style: semi-transparent red border (`rgba(239,68,68,0.3)`)—dangerous action (e.g., delete) button.
  - **L919–923:** `actionPrimaryText` style: white, `FONT_SIZE.md`, semibold—text for primary buttons.
  - **L924–928:** `actionSecondaryText` style: `T.text` color, `FONT_SIZE.md`, medium weight—text for secondary buttons.
  - **L929–933:** `actionDangerText` style: `#EF4444` red, `FONT_SIZE.md`, medium weight—text for dangerous action buttons.
  - **L934–938:** `feedbackBanner` style: 12px padding, 10px border radius, 1px border—base style for feedback banners (error/success).
  - **L939–942:** `feedbackError` style: semi-transparent red background (`rgba(239,68,68,0.08)`) and border (`rgba(239,68,68,0.28)`)—error feedback variant.
  - **L943–946:** `feedbackSuccess` style: semi-transparent green background and border—success feedback variant.
  - **L947–950:** `feedbackText` style: `FONT_SIZE.sm`, medium weight—text inside feedback banners.
  - **L951–955:** `replyHeading` style: `T.text` color, `FONT_SIZE.lg`, semibold—heading for the reply section.
  - **L956–965:** `input` style: theme-dependent background (`#121212` dark, `#F8FAFC` light), 1px border, 10px border radius, 12px/10px padding, `FONT_SIZE.md`—text input field styling.
  - **L966–968:** `replyBodyInput` style: `minHeight: 110`—multiline text input for reply body.
  - **L969–975:** `sendBtn` style: center-aligned content, 12px vertical padding, 10px border radius, accent background—the send/submit button.
  - **L976–978:** `sendBtnDisabled` style: `opacity: 0.6`—disabled state for the send button.
  - **L979:** `});` — closes `StyleSheet.create(...)`.
  - **L980:** Empty line.
  - **L981:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This segment is purely presentational—UI rendering and styling with no direct network calls.

- **Strengths:**
  - **L654–655:** `isFirst`/`isLast` props enable precise border-radius rendering on first/last list items, creating a seamless grouped card appearance (lines 790–801).
  - **L663:** Complete dependency array for `useCallback` prevents stale closures and unnecessary re-renders.
  - **L676–680:** Tuned `FlatList` performance props (`initialNumToRender`, `maxToRenderPerBatch`, `updateCellsBatchingPeriod`, `windowSize`, `removeClippedSubviews`) show production-grade scroll performance optimization.
  - **L673:** `keyboardShouldPersistTaps="always"` improves UX when keyboard is open.
  - **L701:** Defensive fallback for accent color (`T.accent ?? fallback`) prevents undefined color rendering.
  - **L714, L775, L866:** `Math.max(safeTop/safeBottom, fallback)` ensures safe-area insets are never negative, preventing layout crashes on devices without notch/dynamic island.
  - **L809–811:** Pressed-state styling with platform-appropriate semi-transparent overlays provides tactile feedback.
  - **L916–918, L929–933:** Semantic color separation for danger actions (red border, red text) improves accessibility and user safety for destructive operations.
  - **L939–946:** Distinct error/success feedback banner styles with semi-transparent backgrounds provide clear visual feedback without being overly aggressive.

- **Issues, Bugs & Risks:**
  - **L685:** The `RefreshControl` `tintColor` uses `isDark ? T.textSub : '#131722'`—`T.textSub` may not be a suitable tint color for the spinner on dark backgrounds. This could result in a nearly invisible spinner in certain theme configurations.
  - **L707:** Hard-coded `'#121212'` for dark mode screen background (line 707) and `'#1E1E1E'` for card background (line 699) are magic string literals rather than tokens from `ThemeColors` or a shared dark palette constant. This creates a maintenance risk if the dark theme palette changes.
  - **L725:** The semi-transparent backgrounds (`rgba(255,255,255,0.06)` and `rgba(15,23,42,0.05)`) for `headerIconBtn` are very subtle and may not provide sufficient visual contrast for the button to be recognizable as interactive on some device screens.
  - **L956–965:** The `input` style does not specify a `minHeight` or `height` for the base input; only `replyBodyInput` (L966–968) has `minHeight: 110`. If a single-line input uses `styles.input` without additional height constraints, rendering may be inconsistent across platforms.
  - **L976–978:** `sendBtnDisabled` uses `opacity: 0.6` which is a visual-only disabled indicator. There's no `pointerEvents` or `disabled` prop handling visible in this style definition—the actual disabled behavior must be handled in the component logic (not in this slice), which could lead to a user tapping a visually disabled button if not properly handled.

- **Recommended Changes & Improvements:**
  1. Replace hard-coded dark mode colors (`#121212`, `#1E1E1E`) with constants from a shared dark theme palette (e.g., `GLight` has a light counterpart; consider a `GDark` object).
  2. Add `minHeight` to the base `input` style or document that single-line inputs must be paired with a height constraint style.
  3. Consider increasing the `headerIconBtn` background opacity from 0.06 to ~0.10 for better touch target visibility on low-brightness screens.
  4. Add `accessibilityRole="button"` and `accessibilityState` props (in the component, not styles) to the disabled send button for accessibility compliance.
  5. Verify that `T.textSub` provides sufficient contrast as the `RefreshControl` tint color in dark mode; consider using `T.accent` or a lighter color for consistency.


---
<!-- chunk:m16-c006 in=6409 out=4786 verified=true -->

## `src/features/news/components/NewsArticleReader.tsx` (Lines 1–484 of 484)

- **Purpose:** This file implements the `NewsArticleReader` component — a distraction-free, in-app article reader for the News feature of RTX5's mobile trading terminal. It renders a news article in either a docked (side panel) or modal (bottom sheet) layout, with a font-size cycling control, category/currency/important badges, a scrollable plain-text body, source attribution, and a close button. It enforces a strict security invariant: no embedded browsers, no HTML parsing, and no clickable external URLs — only inert selectable `<Text>` elements.

- **Why We Use It:** In a financial trading terminal, rendering raw HTML from news feeds is a major XSS and content-injection risk. This component abstracts that risk by rendering only plain text. It supports two layout modes (docked for iPad/large screens, modal for phones), delegates font-size cycling to the consumer, and composes with `NewsEditorialArtwork` for chart overlays. It is consumed by a parent news reader screen that manages feed selection and navigation.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — provides the `close` and `star` and `shield-checkmark-outline` vector icons used in the chrome bar, badges, and footer.

  - **L2:** Imports `React`, `memo`, `useCallback`, and `useState` from `react`. `memo` wraps the component to avoid unnecessary re-renders; `useCallback` memoizes `cycleFontSize`; `useState` manages the font-size step index.

  - **L3–10:** Imports `Modal`, `Platform`, `ScrollView`, `StyleSheet`, `Text`, `View` from `react-native`. `Platform` is used later for iOS-specific `canCancelContentTouches`; `Modal` for the modal mode rendering.

  - **L11:** Imports `FastPressable as Pressable` from the internal UI component library. This is a custom pressable that likely adds haptic/latency instrumentation via `latencyLabel` props, avoiding a standard `TouchableOpacity`.

  - **L12:** Imports `OVERLAY_MODAL_PROPS` — a shared constant object spread into `<Modal>` to ensure consistent overlay modal behavior (e.g., `hardwareAccelerated`, platform-specific flags) across all modals in the app.

  - **L13–20:** Imports typography constants (`FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS`) from the theme system. These are used pervasively in the styles block to maintain consistent typography sizing across the app.

  - **L21–24:** Imports `getNewsCategoryTone` and `NewsPalette` type from `../newsTheme`. `getNewsCategoryTone` maps a news category string to a `{ bg, fg }` color pair, adapting for dark/light mode. `NewsPalette` is the full palette type used for all color theming.

  - **L25:** Imports `NewsChartSeries` type from `../newsMarketChart` — represents pre-computed chart series data passed to the editorial artwork sub-component.

  - **L26:** Imports `NewsItem` type from `../types` — the data model for a news article item, containing fields like `id`, `category`, `source`, `url`, `publishedAt`, `currency`, `priority`.

  - **L27–33:** Imports five utility functions from `../useNewsFeed`: `capitalizeNewsLabel` (capitalizes category text), `estimateNewsReadMinutes` (calculates reading time from text length), `formatNewsTime` (formats absolute timestamp), `formatRelativeNewsTime` (relative time like "2h ago"), and `resolveNewsSourceLabel` (derives human-readable source name from URL/source field).

  - **L34:** Imports `NewsEditorialArtwork` — a sub-component that renders a market chart overlay or editorial artwork image within the article body.

  - **L36–45:** Defines the `NewsArticleReaderProps` interface. Key fields: `item` (nullable `NewsItem` — null means nothing to display), `title`/`body` (pre-processed display strings), `palette` (theme colors), `mode` (`'docked'` or `'modal'`), `bottomInset` (safe area inset for modal mode), `chartSeries` (optional chart data), `onClose` (dismiss callback).

  - **L47:** Defines `FONT_SIZE_STEPS` as a readonly tuple of three font sizes: `lg`, `titleSm`, `heading`. These represent the cycling font-size options for the reader accessibility feature. Using `as const` ensures the array length and contents are type-safe.

  - **L49–56:** JSDoc block documenting the component as a "Google News–inspired distraction-free plain-text in-app article reader." The **SECURITY INVARIANT** comment is critical: it explicitly prohibits embedded browsers, HTML parsers, clickable external URLs, and mandates only inert selectable plain text. This is a deliberate XSS/injection prevention measure in a financial app.

  - **L57:** Wraps the component in `memo()` for render optimization — prevents re-renders when props haven't changed, which is valuable since the news reader may be mounted inside a list or split-view layout.

  - **L58–67:** Function signature destructuring all props: `item`, `title`, `body`, `palette`, `mode`, `bottomInset` (default `0`), `chartSeries` (default `null`), `onClose`. The component is a `React.FC<NewsArticleReaderProps>`.

  - **L68:** `useState(1)` — initializes `fontStepIdx` to `1`, meaning the default font size is `FONT_SIZE.titleSm` (the middle step in `FONT_SIZE_STEPS`). Starting at index 1 rather than 0 provides a reasonable default reading size.

  - **L70–72:** `cycleFontSize` wrapped in `useCallback` with empty deps array. Increments `fontStepIdx` modulo `FONT_SIZE_STEPS.length` (3), creating a 3-state cycle. The empty dependency array is safe because `FONT_SIZE_STEPS` is a module-level constant.

  - **L74:** Early return `null` if `item` is falsy — guards against rendering with missing data. This is a standard null-guard pattern for optional content.

  - **L76–83:** Derived values computed from props:
    - `bodyFontSize` — current font size from `FONT_SIZE_STEPS[fontStepIdx]`.
    - `bodyLineHeight` — computed as `Math.round(bodyFontSize * 1.68)` for proportional line spacing.
    - `categoryLabel` — capitalized category string.
    - `categoryTone` — `{ bg, fg }` colors for the category badge, resolved via `getNewsCategoryTone`.
    - `sourceLabel` — resolved from `item.source` and `item.url`.
    - `exactTime` — formatted absolute timestamp.
    - `relativeTime` — relative time string like "2h ago".
    - `readMinutes` — estimated reading time from body (falls back to title if body is empty).

  - **L85–95:** `readerInner` JSX variable — the shared inner content used in both docked and modal modes. The root `<View>` conditionally applies either `styles.dockedRoot` or `styles.modalSheetCard` based on `mode`. It also applies `palette.surfaceReader` background, `palette.borderDivider` border, and computes `paddingBottom` as `Math.max(bottomInset, 16)` for modal mode (respecting safe areas) or `14` for docked mode.

  - **L96–105:** Conditional drag handle — only rendered in `modal` mode. The drag handle (a small rounded rectangle centered at the top) is a standard bottom-sheet affordance for iOS/Android sheet dismissal. Uses `palette.borderCard` for the handle color.

  - **L107–159:** The "Clean Top Reader Bar" — a horizontal layout containing the publisher info on the left and action buttons on the right.
    - **L109–126:** Publisher row: left column with `sourceLabel` (if available, `numberOfLines={1}` to truncate) and a sub-line showing `relativeTime · readMinutes min read` (or just read minutes if no relative time).
    - **L128–158:** Action buttons area (`topChromeActions`):
      - **L129–143:** Font-size button (`Pressable`) with `accessibilityLabel="Adjust reading text size"`, `latencyLabel="news.reader.fontSize"`, `hitSlop={8}`, and `onPress={cycleFontSize}`. Renders "Aa" text inside a chip-style button with `palette.surfaceChipIdle` background.
      - **L145–157:** Close button (`Pressable`) with `accessibilityLabel="Close"`, `latencyLabel="news.reader.close"`, `hitSlop={10}`, and `onPress={onClose}`. Renders an `Ionicons` `close` icon at size 18 with `palette.textSecondary` color.

  - **L161–168:** `ScrollView` for the article body. Configured with `keyboardShouldPersistTaps="always"` (important for tap-through in embedded contexts), `canCancelContentTouches={Platform.OS === 'ios'}` (iOS-specific scroll responsiveness), and `showsVerticalScrollIndicator`.

  - **L169–176:** `NewsEditorialArtwork` sub-component rendered at the top of the scroll content. Props: `itemId` from `item.id`, `series` from `chartSeries`, `categoryLabel`, `isImportant` (true when `item.priority >= 1`), `isDark` from palette, and `variant="reader"`.

  - **L178–215:** Tag strip (`tagStrip`) — a flex-wrap row of badge pills:
    - **L180–188:** Category badge (conditional on `categoryLabel` existence) — uses `categoryTone.bg` background and `categoryTone.fg` text color.
    - **L190–198:** Currency badge (conditional on `item.currency` being truthy) — uses `palette.surfaceChipIdle` background with `palette.textHeadline` text color and the `currencyPillText` style.
    - **L200–214:** Important badge (conditional on `item.priority >= 1`) — uses `palette.importantBg` background, an `Ionicons` star icon at size 11 with `palette.importantAccent` color, and "Important" text.

  - **L217–223:** Headline (`titleText`) — selectable `Text` with heading font size, semibold weight, and heading letter spacing. Uses `palette.textHeadline` color.

  - **L225–234:** Timestamp byline — conditional on `exactTime` being truthy. If available, renders "Published {exactTime}" in a `timestampBar` container with bottom border. If not, renders a `dividerOnly` view with just the bottom border (graceful degradation when timestamp is missing).

  - **L236–260:** Article body — conditional rendering:
    - **L237–251:** If `body` is truthy, renders a selectable `Text` with `testID="news-article-body"`, dynamic `fontSize` and `lineHeight` from the cycling font-size state, and `palette.textHeadline` color. This is the security-critical rendering: plain text only, no `dangerouslySetInnerHTML` equivalent.
    - **L252–260:** If `body` is falsy, renders an empty state with italic muted text: "No additional article details provided."

  - **L262–274:** Wire footer — a row with a `shield-checkmark-outline` icon and attribution text. If `sourceLabel` exists, shows "In-app plain-text briefing · {sourceLabel}"; otherwise "In-app plain-text briefing". This reinforces to the user that the content is safe, in-app text.

  - **L279–281:** Mode-based return: if `mode === 'docked'`, returns `readerInner` directly (no modal wrapper).

  - **L283–301:** Modal mode: wraps `readerInner` in a `<Modal>` with `OVERLAY_MODAL_PROPS` spread, `visible`, `transparent`, `animationType="fade"`, and `onRequestClose={onClose}`. Inside the modal, a full-absolute backdrop (`modalBackdrop`) with 56% opacity black overlay acts as a tap-to-dismiss area. The `readerInner` is positioned at the bottom via `modalBackdropWrap`'s `justifyContent: 'flex-end'`.

  - **L305–483:** `StyleSheet.create` block defining all visual styles:
    - **L306–312:** `dockedRoot` — 44% width with min 280 / max 480 for responsive side panel sizing, hairline left border, `flexShrink: 0`.
    - **L313–327:** `modalBackdropWrap` (flex-1, justify-end), `modalBackdrop` (absolute fill, 56% black), `modalSheetCard` (90% height, 24px top border radius, overflow hidden for corner clipping).
    - **L328–337:** `dragHandleWrap` (centered, padded) and `dragHandle` (36×4 rounded rectangle).
    - **L338–346:** `topChromeBar` — horizontal flex layout with space-between justification, hairline bottom border, 12px gap.
    - **L347–370:** Publisher text styles — `publisherRow`/`publisherTextCol` for truncation support, `publisherName` at base size/semibold, `publisherSub` at sm size/regular with tabular nums.
    - **L371–396:** Action buttons — `topChromeActions` (horizontal flex, 8px gap), `textSizeBtn` (34px height, pill-shaped with 17px radius), `textSizeBtnLabel` (md size, semibold), `closeBtn` (34×34 circle).
    - **L397–411:** `bodyScroll` (flex-1) and `bodyContent` (20px horizontal padding, 16/32px vertical padding).
    - **L412–432:** Badge pill styles — `badgePill` (horizontal flex, 10/4px padding, 8px radius, 4px gap), `badgePillText` (xs size, uiSemibold weight), `currencyPillText` (xs size, semibold, caps letter spacing).
    - **L433–440:** `titleText` — heading size, semibold weight, heading letter spacing, 10px bottom margin.
    - **L441–456:** `timestampBar` (bottom padding/border/margin), `dividerOnly` (border only, no content), `metaText` (sm size, regular, tabular nums).
    - **L457–467:** `bodyText` (regular weight, 0.05 letter spacing), `emptyBodyText` (base size, italic).
    - **L468–483:** `wireFooterRow` (horizontal flex, 7px gap, top border/padding/margin) and `wireFooterText` (sm size, regular, flex-1).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentational component; all data is passed via props. The `NewsItem.url` field is referenced but only used to derive a `sourceLabel` string — never as a navigable link.

- **Strengths:**
  - **Security by design (L49–56, L236–260):** The security invariant is explicitly documented and enforced. Only `<Text selectable>` is used — no `WebView`, no HTML rendering, no external link navigation. This is exemplary XSS prevention for a financial trading terminal.
  - **Dual layout mode (L88, L96–105, L279–301):** Clean separation of docked vs. modal rendering via a single `readerInner` variable avoids code duplication and ensures visual consistency.
  - **Accessibility (L130–131, L146–148, L208):** All interactive elements have `accessibilityRole` and `accessibilityLabel`. The font-size cycling feature improves accessibility for visually impaired users.
  - **Memo optimization (L57):** `memo()` wrapping prevents unnecessary re-renders in list/split-view contexts where props may not change between parent renders.
  - **Graceful degradation (L111–118, L226–234, L237–260):** Conditional rendering handles missing source labels, timestamps, and body text without crashes or broken layouts.
  - **Consistent typography (L305–483):** All styles derive from the centralized theme system (`FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `LETTER_SPACING`, `TEXT_METRICS`), ensuring visual consistency across the app.
  - **Instrumentation hooks (L132, L148):** `latencyLabel` props on `Pressable` components suggest built-in performance/latency monitoring integration.

- **Issues, Bugs & Risks:**
  - **L68–72 — Stale closure risk in `cycleFontSize`:** The `useCallback` has an empty dependency array `[]`. While `FONT_SIZE_STEPS` is a module constant (safe), if `FONT_SIZE_STEPS` were ever made dynamic, this would break. This is a minor maintainability concern rather than a current bug.
  - **L74 — Hooks after conditional return:** Actually, `useState` and `useCallback` are called before the `if (!item) return null` guard at L74, so the Rules of Hooks are satisfied. No issue here.
  - **L77 — Magic number 1.68:** The line-height multiplier `1.68` is a hardcoded magic number. This should ideally come from the theme system or at least be a named constant for consistency and adjustability.
  - **L83 — `body || title` fallback:** When `body` is an empty string, `estimateNewsReadMinutes` receives `title` instead. This could produce misleading reading-time estimates if the title is short but the body is empty (it would undercount). However, this is a minor UX concern.
  - **L293–297 — Backdrop Pressable for dismissal:** The backdrop `<Pressable>` uses `accessibilityRole="button"` but the tap-to-dismiss behavior could conflict with scroll gestures on iOS if the backdrop overlaps scrollable content. The `modalBackdrop` uses `StyleSheet.absoluteFillObject`, which covers the entire modal area — the `readerInner` is rendered after (L298) so it should layer on top, but z-ordering in React Native depends on declaration order.
  - **L322 — `height: '90%'` for modal sheet:** Using a percentage height for the modal sheet card means it doesn't account for dynamic content size. For very short articles, 90% of screen height creates a mostly-empty sheet. For very long articles, the ScrollView handles overflow, but the fixed percentage might not be ideal for all device sizes.
  - **No `useEffect` cleanup:** There are no effects, so no cleanup concerns — this is a purely stateless derived-render component (aside from font size state).

- **Recommended Changes & Improvements:**
  1. **Extract magic number 1.68 (L77):** Define a constant like `BODY_LINE_HEIGHT_RATIO = 1.68` or source it from the typography theme to make the line-height relationship explicit and configurable.
  2. **Add `testID` to close and font-size buttons:** Only the body text has a `testID` (L240, L255). Adding `testID` props to the close button and font-size button would improve E2E test coverage.
  3. **Consider `modalSheetCard` height flexibility (L322):** Using `maxHeight: '90%'` instead of `height: '90%'` would allow the sheet to be shorter for short articles, improving UX.
  4. **Add `onLayout` or `onPress` haptic feedback to the backdrop:** The backdrop dismiss (`onClose` at L296) could benefit from haptic feedback integration for better UX on iOS.
  5. **Guard against `undefined` body/title (L83):** Using `body || title` could pass `undefined` to `estimateNewsReadMinutes` if both are falsy. Adding an explicit fallback like `body || title || ''` would be safer.
  6. **Document the `mode` prop contract:** Consider adding JSDoc to the `mode` field in `NewsArticleReaderProps` explaining when `'docked'` vs `'modal'` should be used (e.g., based on screen size or platform).


---
<!-- chunk:m16-c007 in=9387 out=4035 verified=true -->

## `src/features/news/components/NewsEditorialArtwork.tsx` (Lines 1–650 of 1183)
- **Purpose:** This file implements a `NewsEditorialArtwork` component and its helper `WideMarketChartCard` sub-component. It renders inline, miniature market charts (candlesticks, area wash, volume bars, axis rail) inside news/article editorial cards. It supports three visual variants — `hero` (full-width lead story), `thumb` (compact thumbnail), and `reader` (in-article banner) — with full dark/light theme support and dynamic layout measurement via `onLayout`.

- **Why We Use It:** Trading terminals benefit from embedding live market context directly into news headlines so users can correlate price action with editorial content at a glance. This component encapsulates the chart geometry, SVG rendering, and label positioning into a single reusable piece. The `memo` wrapper and `useCallback` prevent unnecessary re-renders in feed lists. The component is designed to be data-driven: callers provide a `NewsChartSeries`, and the component derives all visual properties (decimals, ticks, geometry) from that data plus theme.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — used for caret-up/caret-down direction indicators and the star icon in the "KEY ALERT" pill.
  - **L2:** Imports `LinearGradient` from `expo-linear-gradient` — used for the card's background gradient fill (`StyleSheet.absoluteFill`).
  - **L3:** Imports `memo`, `useCallback`, `useState` from React — `memo` for render optimization, `useState`/`useCallback` for `plotWidth` measurement driven by `onLayout`.
  - **L4:** Imports `Platform`, `StyleSheet`, `Text`, `View`, and `type LayoutChangeEvent` from `react-native` — standard RN building blocks for the card layout and layout measurement.
  - **L5–13:** Imports SVG primitives (`Circle`, `Defs`, `Line`, `LinearGradient as SvgLinearGradient`, `Path`, `Rect`, `Stop`) from `react-native-svg` — these compose the entire chart rendering: area gradient, gridlines, candlestick wicks/bodies, volume bars, terminal marker circles, and the close-line path.
  - **L14–21:** Imports typography constants (`FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS`) from the app's theme system — ensures consistent typographic styling across the chart card's text elements (ticker symbols, prices, axis labels).
  - **L22–29:** Imports chart geometry utilities from `../newsChartGeometry`: `buildNewsChartGeometry` (computes SVG path data, candle positions, grid Y positions), `buildNewsChartTimeTicks` (generates time labels along x-axis), `formatNewsChartChangePct` / `formatNewsChartPrice` (formats numbers for display), `inferNewsChartDecimals` (determines decimal precision from candle data), `inferNewsChartWindowLabel` (derives a human-readable time window label like "1D" or "5H").
  - **L30:** Imports `NewsChartSeries` type — the data contract for the chart series, containing `candles`, `symbol`, `changePct`, etc.
  - **L32–39:** `NewsEditorialArtworkProps` interface — defines the component's public API: `itemId` (unique news item ID), `series` (chart data or null), `categoryLabel` (e.g., "Earnings"), `isImportant` (whether to show the "KEY ALERT" pill), `isDark` (dark mode flag), and `variant` (`'hero'` | `'thumb'` | `'reader'`).
  - **L41–52:** Layout dimension constants: `THUMB_WIDTH` (108), `THUMB_HEIGHT` (80), `THUMB_HEADER_HEIGHT` (36), `THUMB_PLOT_HEIGHT` (44), `HERO_PLOT_HEIGHT` (104), `READER_PLOT_HEIGHT` (78), `AXIS_RAIL_WIDTH` (58), `DEFAULT_WIDE_PLOT_WIDTH` (284), `LAST_TAG_HEIGHT` (16), `AXIS_LABEL_HEIGHT` (12), `AXIS_COLLISION_PX` (14). These define fixed pixel dimensions for different chart variants and collision avoidance thresholds between axis labels and the floating price pill.
  - **L54–80:** `ChartTheme` interface — a comprehensive color/theme schema for the chart card with properties for surfaces, strokes, candle colors, volume colors, text colors, grid/divider/border colors, chip colors, dot core color, and area gradient opacities. This is the full set of theme tokens needed to render a chart in any mode.
  - **L82–140:** `getChartTheme(isDark, isPositive)` function — returns a `ChartTheme` object. Dark mode (L83–110) uses darker backgrounds (`#1A1E26`/`#14171E`), lighter text, and translucent fills. Light mode (L113–139) uses white backgrounds, darker text. Both branches use `isPositive` to select green (`#34D399`/`#059669`) vs. red (`#F87171`/`#DC2626`) stroke and pill colors based on whether the stock is up or down. The opacity values differ slightly between dark and light (e.g., `areaTopOpacity` 0.24 vs 0.18) for visual balance.
  - **L142–150:** `WideMarketChartCardProps` interface — props for the inner chart card: `areaGradId` (unique SVG gradient ID to avoid collisions), `series` data, `categoryLabel`, `isImportant`, `isDark`, `isHero` (whether it's a hero variant), and `theme` (the computed `ChartTheme`).
  - **L152–156:** JSDoc comment explaining this is a "full-width institutional market card" used for hero lead stories and reader banners. Notes the `onLayout` measurement ensures `viewBox` stays 1:1 for crisp SVG rendering.
  - **L157–166:** Component declaration `WideMarketChartCard` wrapped in `memo` for render optimization. Destructures all props.
  - **L167:** `useState(DEFAULT_WIDE_PLOT_WIDTH)` — initializes `plotWidth` to 284 as a fallback before `onLayout` fires.
  - **L169–174:** `handlePlotLayout` callback — reads `event.nativeEvent.layout.width`, rounds it, and only updates state if `measured >= 40` (guard against degenerate layouts) and only if different from previous value (prevents unnecessary re-renders).
  - **L176:** `plotHeight` selection: `HERO_PLOT_HEIGHT` (104) for hero variant, `READER_PLOT_HEIGHT` (78) otherwise.
  - **L177–187:** Calls `buildNewsChartGeometry` with the series' candles, configured plot dimensions, padding (10px left/right, conditional top/bottom), volume band height, volume gap, and spline tension (0.78). This produces the complete chart geometry: `areaPath`, `linePath`, `candles` array with positions, `highY`/`midY`/`lowY`, `endX`/`endY`, `baselineY`, `slotWidth`, `isFlat`, `hasVolume`, `lastClose`, `maxPrice`, `midPrice`, `minPrice`.
  - **L189–196:** Derives display labels: `decimals` from `inferNewsChartDecimals`, then formats `lastPriceLabel`, `highPriceLabel`, `midPriceLabel`, `lowPriceLabel`, `changeLabel` (from `formatNewsChartChangePct`), `windowLabel`, and `timeTicks` (only built for hero variant, count=4).
  - **L198–203:** Computes `candleBodyW` and `volBarW` — clamped widths for candlestick bodies and volume bars, scaling between 2.2px minimum and 5.2/5.8px maximum based on `chart.slotWidth * 0.42`/`0.48`. This ensures candles are visible but not too wide.
  - **L205–216:** Computes `roundedPct` — if `changePct` is null or not finite, it's null. If absolute value < 0.005, forced to 0 (avoids showing tiny misleading percentages). Then `caretName` is selected: null if pct is 0/null, else `'caret-up'` or `'caret-down'` based on sign.
  - **L218–223:** Comment: "Clamp floating last-price pill cleanly inside the right price rail." `pillTop` is clamped between 2 and `plotHeight - LAST_TAG_HEIGHT - 2`, positioned at `chart.endY - LAST_TAG_HEIGHT / 2`. `pillCenterY` is the midpoint of the pill.
  - **L225–236:** `rawTicks` array — if chart is flat, empty. Hero variant gets 3 ticks (high, mid, low). Non-hero gets 2 ticks (high, low only).
  - **L238–240:** `visibleAxisTicks` — filters out ticks that would collide with the last-price pill (within `AXIS_COLLISION_PX` = 14px). This prevents overlapping labels.
  - **L242–246:** `gridYs` — gridline Y positions: flat charts get a single center line; hero gets 3 lines (high/mid/low); non-hero gets 2 (high/low).
  - **L248–256:** Returns the outer `<View>` wrapper. `accessible={false}` and `pointerEvents="none"` ensure the chart is purely decorative and doesn't intercept touch events. Uses hero/reader shadow wrapper styles and conditional light card shadow.
  - **L258–269:** Inner `<View>` with hero/reader inner styles and conditional border color. Contains a `LinearGradient` background using the theme's `surfaceColors`, filling the entire card with `StyleSheet.absoluteFill`.
  - **L271–336:** Hero header strip (conditional on `isHero`). Comment: "Structured Header Strip (zero overlap over chart plot)". Contains: symbol text (L282–286), optional window chip (L287–297), optional category label with dot separator (L298–305), optional "KEY ALERT" pill with star icon (L308–336) using amber/yellow colors that differ between dark/light modes.
  - **L339–384:** Hero header bottom row: `lastPriceLabel` (L341–346), optional change pill with caret icon (L347–364), optional high/low range summary text (L367–383) with `adjustsFontSizeToFit` and `minimumFontScale={0.82}`.
  - **L386–433:** Reader header (non-hero variant): simpler layout with symbol, optional window chip, last price, and optional change pill.
  - **L436–643:** Plot canvas + right-side price axis rail. Comment: "Plot Canvas + Right-Side Price Scale Rail". Contains an SVG with:
    - **L447–464:** `Defs` with `SvgLinearGradient` for the area fill gradient (stroke color → transparent, 3 stops at 0%/64%/100%).
    - **L467–478:** Horizontal gridlines mapped from `gridYs` with 0.75 stroke width.
    - **L480–489:** Dashed baseline at `chart.baselineY` with stroke-dasharray "3 3".
    - **L491–506:** Volume histogram bars — conditional on `chart.hasVolume`, renders `Rect` elements per candle where `c.volH > 0`, colored by `isUp`.
    - **L508–509:** Area path using gradient fill `url(#${areaGradId})`.
    - **L511–531:** OHLC candlesticks — `Line` for wicks + `Rect` for bodies per candle, colored by direction.
    - **L533–543:** Dashed live-price horizontal guide line from `chart.endX` to `plotWidth` at `chart.endY`.
    - **L545–566:** Dark mode glow path (L546–556) at lower opacity + wider stroke, then the primary close curve path.
    - **L568–587:** Triple-circle terminal price marker: outer glow, solid middle circle, and inner core dot with `dotCoreColor`.
  - **L591–642:** Right Price Axis Rail — maps `visibleAxisTicks` to positioned text labels with collision clamping (`Math.max(1, Math.min(...))`). The last-price tag is a positioned View with dynamic `top` from `pillTop`.
  - **L645–650:** Time axis row conditional — only rendered for hero variant when `timeTicks.length >= 2`. The slice ends mid-render of this section.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation component that receives data via props.

- **Strengths:**
  - **L157:** `memo` wrapping prevents unnecessary re-renders in feed scrolling contexts — critical for performance in long news feeds.
  - **L169–174:** Guard clause (`measured >= 40`) and equality check before `setState` prevent degenerate layouts and unnecessary re-render cycles.
  - **L238–240:** Collision detection between axis ticks and the last-price pill prevents visual overlap — a sophisticated layout quality detail.
  - **L82–140:** Complete theme system with dark/light variants and positive/negative (up/down) stock direction support, ensuring visual consistency.
  - **L250–251:** `accessible={false}` and `pointerEvents="none"` correctly mark the chart as non-interactive decoration, preventing accessibility noise and accidental touch interception.
  - **L198–203:** Clamped candle and volume bar widths ensure readability at any plot width.

- **Issues, Bugs & Risks:**
  - **L172:** The `setPlotWidth` callback uses a functional updater `(prev) => (prev === measured ? prev : measured)` which is correct for avoiding unnecessary state updates, but the `useCallback` dependency array on L174 is empty `[]` — this is fine since `setPlotWidth` is a stable React setter, but it's worth noting.
  - **L206–210:** The nested ternary for `roundedPct` has complex logic: `changePct !== null && Number.isFinite(changePct)` guards against null/NaN, then `Math.abs(series.changePct) < 0.005` clamps tiny values to 0. This is correct but could be more readable with early returns.
  - **L313–318:** The "KEY ALERT" pill colors are hardcoded inline (`rgba(251, 191, 36, 0.14)`, etc.) rather than being part of the `ChartTheme` interface. If the theme needs to change, these would need to be found and updated separately — a maintainability risk.
  - **L330:** The `alertPillText` color `'#FDE68A'` vs `'#92400E'` is also hardcoded inline, same maintainability concern as above.
  - **L444–445:** `viewBox` uses `plotWidth` from state which starts at `DEFAULT_WIDE_PLOT_WIDTH` (284) — on first render before `onLayout` fires, the SVG may render at a different width than the actual container, causing a visible layout shift/reflow.
  - **L492–506:** Volume bars are conditionally rendered based on `chart.hasVolume`, but there's no explicit handling of the case where some candles have volume data and others don't — this is handled by the `c.volH > 0` check which is correct.
  - **L646:** The slice cuts off mid-expression (`{ borderTopColor: theme.dividerColor },`) — the time axis rendering is incomplete in this segment, so we cannot audit the full time tick rendering logic.

- **Recommended Changes & Improvements:**
  - Move the "KEY ALERT" pill colors (L313–318, L325, L330) into the `ChartTheme` interface as dedicated fields (e.g., `alertPillBg`, `alertPillBorder`, `alertPillIconColor`, `alertPillTextColor`) for consistency and maintainability.
  - Consider adding a `useRef` + `shouldComponentUpdate` or `React.memo` comparator with explicit `arePropsEqual` to avoid re-renders when the series data hasn't changed but object identity has (common in list rendering).
  - The initial `plotWidth` fallback of 284 could cause a visible reflow. Consider using `onLayout` with `measureInWindow` or setting the initial width from a parent-provided dimension to avoid the first-render mismatch.
  - Extract the magic numbers for candle widths (`0.42`, `0.48`, `2.2`, `5.2`, `5.8`, `4.2`, `4.6`) into named constants at the top of the file for clarity and configurability.


---
<!-- chunk:m16-c008 in=7216 out=3711 verified=true -->

## `src/features/news/components/NewsEditorialArtwork.tsx` (Lines 651–1183 of 1183)

- **Purpose:** This file segment renders the `NewsEditorialArtwork` React component — a live OHLCV market chart embedded within editorial/news article cards. It supports two visual variants: `thumb` (compact right-side story thumbnail with sparkline chart) and `hero`/`reader` (full-width market chart card via `WideMarketChartCard`). The component also defines the complete `StyleSheet` for all card variants (hero, reader, thumbnail), including platform-specific shadow definitions for iOS/Android.

- **Why We Use It:** This is the primary visual rendering layer for market-related news items in the RTX5 mobile trading terminal. It bridges real broker candle data (`GET /api/v2/candles/{symbol}`) into visual chart representations without fabricating data. The `memo()` wrapper prevents unnecessary re-renders. The component supports dark/light theme switching, SVG-based sparklines for thumbnails, and delegates wide layouts to `WideMarketChartCard`. It's consumed by news list/feed screens throughout the application.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–668:** Closing of a preceding `WideMarketChartCard` or helper component's render — closes `timeTicks.map()` iteration for time-axis labels, closing `View` wrappers for the time axis row, and closing the component function wrapped in `memo()`. The `timeTicks` labels are rendered as `<Text>` elements with `numberOfLines={1}`, using `styles.timeAxisText` and dynamic theme color.

  - **L670–674:** JSDoc comment explaining that `NewsEditorialArtwork` is a pure vector live OHLCV market chart for Market News items, backed strictly by real broker candles from `GET /api/v2/candles/{symbol}` or live store candles. Returns `null` when no live data exists — enforcing zero fabricated data policy.

  - **L675–683:** Component signature: `NewsEditorialArtwork` is exported as `React.FC<NewsEditorialArtworkProps>` wrapped in `memo()`. Destructured props include `itemId`, `series`, `categoryLabel`, `isImportant`, `isDark`, and `variant` — covering all data needed for chart rendering across variants.

  - **L684–686:** Guard clause: if `series` is falsy or has fewer than 2 candles, returns `null`. This prevents rendering empty or malformed chart data, enforcing the "zero fabricated data" contract.

  - **L688–691:** Computes chart theme via `getChartTheme(isDark, series.isPositive)`. Creates `safeId` from `Math.abs(itemId || 0)` for safe string interpolation. Creates `safeSymKey` by stripping non-alphanumeric characters from `series.symbol` to prevent SVG ID injection. Constructs a unique `areaGradId` combining variant, symbol key, ID, and dark mode state — ensuring unique SVG gradient IDs per card instance.

  - **L693–705:** Branch for `variant === 'thumb'`: builds chart geometry via `buildNewsChartGeometry()` with specific dimensions (`THUMB_WIDTH`, `THUMB_PLOT_HEIGHT`), padding (left:3, right:8, top:5, bottom:7), spline tension 0.78, and `scaleByCloseOnly: true`. The comment explains this plots the full candle series at exact 1:1 logical pixels so sparkline slope matches `series.changePct`.

  - **L706–708:** Derives `decimals` via `inferNewsChartDecimals(series.candles)` for price formatting. Computes `lastPriceLabel` from `chart.lastClose` with inferred decimal places. Computes `changeLabel` via `formatNewsChartChangePct(series.changePct)`.

  - **L710–731:** Thumbnail card outer structure: `View` with `accessible={false}` and `pointerEvents="none"` (non-interactive decoration). Applies `thumbShadowWrap` style, conditional light-mode shadow, and dynamic `theme.cardShadowBg` background. Inner `View` with `thumbCardInner` and dynamic border color. `LinearGradient` fills background with two-stop vertical gradient from `theme.surfaceColors[0]` to `[1]`.

  - **L733–773:** Thumbnail header section: `thumbHeader` container with `thumbTopRow` for symbol/change pill row. Ticker `<Text>` displays `series.symbol` with `adjustsFontSizeToFit` and `minimumFontScale={0.75}`. Conditionally renders change pill (`thumbChangePill` background) with `changeLabel` only when truthy. Price `<Text>` shows `lastPriceLabel` below the top row.

  - **L776–799:** SVG sparkline area: `Svg` element with `THUMB_WIDTH × THUMB_PLOT_HEIGHT` viewBox. `Defs` block defines `SvgLinearGradient` with the unique `areaGradId`. Three gradient stops: 0% at `theme.strokeColor` with opacity 0.28/0.22 (dark/light), 68% at 0.07/0.05, and 100% at 0 opacity — creating smooth fade-out gradient fill.

  - **L802–811:** Comment: "Open-level reference baseline". Renders a dashed `Line` at `chart.baselineY` spanning from x=2 to `THUMB_WIDTH-2`, with `theme.baselineColor` stroke, width 0.7, and dash pattern "2 2.5". This provides visual reference to the opening price level.

  - **L813–814:** Comment: "Smooth directional gradient fill". `Path` element filled with the gradient URL (`url(#${areaGradId})`) using the pre-computed `chart.areaPath` for area fill beneath the sparkline.

  - **L816–827:** Comment: "Subtle dark-mode glow". Conditionally renders when `isDark` is true: a `Path` following `chart.linePath` with reduced opacity stroke (0.18), wide stroke (3.8), round caps/joins — creating a glow effect behind the main sparkline in dark mode only.

  - **L829–837:** Comment: "Clean monotone sparkline curve". Primary sparkline `Path` using `chart.linePath`, stroke at `theme.strokeColor`, strokeWidth 1.55, round caps/joins — the main visible curve.

  - **L839–858:** Comment: "Exact circular endpoint dot". Three concentric `Circle` elements at `(chart.endX, chart.endY)`: outer ring (r=4.2, 20% opacity stroke color), middle ring (r=2.0, solid stroke color), and inner core (r=0.8, `theme.dotCoreColor`) — creating a visually prominent endpoint indicator.

  - **L860–878:** Closing of thumb variant's SVG wrapper, inner/outer card Views. Falls through to `WideMarketChartCard` rendering (L866–877) for `hero`/`reader` variants, passing all necessary props: `areaGradId`, `series`, `categoryLabel`, `isImportant`, `isDark`, `isHero` (true when `variant === 'hero'`), and `theme`.

  - **L880–904:** `StyleSheet.create` begins. `lightCardShadow`: `Platform.select` for iOS (shadow: #0F172A, offset 0/2, opacity 0.05, radius 6) and Android (elevation: 1). `lightThumbShadow`: similar but lighter (offset 0/1, opacity 0.04, radius 4) — platform-specific shadow abstractions.

  - **L906–923:** Comment: "Hero & Reader Wide Cards". `heroShadowWrap`: borderRadius 16. `heroCardInner`: borderRadius 16, hairlineWidth border, overflow hidden. `readerShadowWrap`: borderRadius 14, marginBottom 16. `readerCardInner`: borderRadius 14, hairlineWidth border, overflow hidden.

  - **L924–952:** `heroHeader`: paddingHorizontal 14, paddingTop 10, paddingBottom 8, hairlineWidth bottom border. `heroHeaderTopRow`: row flex, space-between, gap 8. `heroHeaderBottomRow`: row flex, space-between, marginTop 4, gap 8. `readerHeader`: row flex, space-between, paddingHorizontal 12, paddingTop 8, paddingBottom 7, hairlineWidth bottom border, gap 8.

  - **L953–1000:** `symbolGroup`: row flex, gap 6, flex:1, minWidth:0 (prevents overflow). `heroSymbol`: FONT_SIZE.md, semibold, letterSpacing caps, TABULAR_NUMS. `readerSymbol`: FONT_SIZE.sm variant. `windowChip`: small padding, borderRadius 4, flexShrink:0. `windowChipText`: FONT_SIZE.nano, uiSemibold, letterSpacing badge, TABULAR_NUMS. `categoryText`: FONT_SIZE.xs, medium weight, flexShrink:1. `priceGroup`: row flex, gap 7, flexShrink:0.

  - **L1001–1044:** `heroLastPrice`: FONT_SIZE.xl, semibold, TABULAR_NUMS. `readerLastPrice`: FONT_SIZE.md, semibold, flexShrink:1. `changePill`: row flex, gap 2, small padding, borderRadius 5, flexShrink:0. `changePillText`: FONT_SIZE.xs, semibold, TABULAR_NUMS. `rangeSummary`: FONT_SIZE.micro, regular weight, textAlign right, flexShrink:1. `rangeValue`: medium weight override.

  - **L1045–1061:** `alertPill`: row flex, gap 3, pill-shaped (borderRadius 999), hairlineWidth border, flexShrink:0. `alertPillText`: FONT_SIZE.nano, uiSemibold, overline letterSpacing.

  - **L1063–1089:** Comment: "Plot Canvas + Right Price Axis Rail". `plotRow`: row flex, stretch alignment. `svgCanvasWrap`: flex:1, minWidth:0. `axisRail`: fixed width (`AXIS_RAIL_WIDTH`), hairlineWidth left border, position relative, flexShrink:0. `axisTickText`: absolute positioned, textAlign right, TABULAR_NUMS, with height `AXIS_LABEL_HEIGHT`.

  - **L1090–1123:** `lastPriceTag`: absolute positioned, height `LAST_TAG_HEIGHT`, borderRadius 4, flex-end aligned. `lastPriceTagText`: FONT_SIZE.nano, semibold, TABULAR_NUMS, textAlign right. `timeAxisRow`: fixed height 20, row flex, space-between, borderTop hairlineWidth, paddingRight accounts for axis rail width. `timeAxisText`: FONT_SIZE.nano, regular weight, TABULAR_NUMS.

  - **L1125–1182:** Comment: "Right-Side Story Thumbnail Card". `thumbShadowWrap`: fixed `THUMB_WIDTH × THUMB_HEIGHT`, borderRadius 12, flexShrink:0. `thumbCardInner`: flex:1, borderRadius 12, hairlineWidth border, overflow hidden. `thumbHeader`: fixed `THUMB_HEADER_HEIGHT` height, paddingHorizontal 7. `thumbTopRow`: row flex, space-between, gap 3. `thumbTicker`: FONT_SIZE.micro, semibold, letterSpacing badge, flexShrink:1. `thumbChangePill`: small padding, borderRadius 4, flexShrink:0. `thumbChangeText`: FONT_SIZE.nano, semibold, TABULAR_NUMS. `thumbPrice`: FONT_SIZE.nano, medium weight, TABULAR_NUMS, marginTop 2. `thumbSparkWrap`: flex:1 (fills remaining thumbnail space).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `GET /api/v2/candles/{symbol}` — referenced in JSDoc (L672) as the data source for real broker candle series. No direct HTTP calls in this slice; data is passed via `series` prop.
  - No WebSocket events, Binary TCP opcodes, or timeout/retry logic present in this slice.

- **Strengths:**
  - L684–686: Defensive guard clause prevents rendering with insufficient data (< 2 candles), enforcing data integrity.
  - L690: `safeSymKey` sanitization strips non-alphanumeric characters, preventing SVG ID injection from malicious symbol strings.
  - L675 + `memo()`: Memoization prevents unnecessary re-renders for identical props.
  - L712–713: `accessible={false}` and `pointerEvents="none"` correctly mark thumbnail as non-interactive decoration.
  - L737–739, L767–769: `adjustsFontSizeToFit` with `minimumFontScale` ensures text readability on small screens without overflow.
  - L817–827: Conditional dark-mode glow adds visual polish without affecting light mode rendering.
  - L840–858: Multi-ring endpoint dot creates clear visual endpoint identification with depth.
  - L881–904: `Platform.select` for shadows ensures native-quality appearance on both iOS and Android.
  - L1073: `AXIS_RAIL_WIDTH` constant usage makes axis dimensions configurable.
  - TABULAR_NUMS usage throughout (L985, L1006, L1030, L1037, L1086, L1104, L1121, L1168, L1175): ensures price alignment consistency across numeric displays.

- **Issues, Bugs & Risks:**
  - L689: `Math.abs(itemId || 0)` — if `itemId` is `0`, the `||` operator treats it as falsy and defaults to `0`, which is functionally correct but semantically misleading. If `itemId` could be a negative number by design, `Math.abs()` would mask the true ID in the gradient key.
  - L691: `areaGradId` uses template literal with `isDark ? 'd' : 'l'` — if the same chart is rendered in both dark and light modes simultaneously (e.g., split-pane debugging), the unique ID prevents collision, but the component architecture should be verified for single-theme-per-instance guarantees.
  - L696–705: `buildNewsChartGeometry` is called without null-checking its return value. If `chart` is null/undefined (e.g., from an edge case in candle data), accessing `chart.baselineY`, `chart.areaPath`, `chart.linePath`, `chart.endX`, `chart.endY` would throw.
  - L744: `changeLabel` conditional rendering (`changeLabel ? ...`) — if `formatNewsChartChangePct` returns an empty string `""`, the pill won't render, which may be intentional but should be documented.
  - L726–731: `LinearGradient` with `StyleSheet.absoluteFill` requires the parent `View` to have `overflow: 'hidden'` to clip properly — `thumbCardInner` at L1132–1136 does include this, which is correct.
  - L1075: `position: 'relative'` on `axisRail` — this is a valid style but the `StyleSheet.create` type may warn in strict TypeScript configurations depending on the React Native version.
  - No `displayName` is set on the `memo()`-wrapped component — debugging in React DevTools will show the function name `NewsEditorialArtwork` which is adequate but could be made explicit.

- **Recommended Changes & Improvements:**
  - Add explicit null/undefined check on `buildNewsChartGeometry()` return value before accessing its properties (L696).
  - Add a `displayName` static property for React DevTools clarity: `NewsEditorialArtwork.displayName = 'NewsEditorialArtwork'`.
  - Consider adding `testID` props to key interactive elements for automated testing integration.
  - Document the contract between `inferNewsChartDecimals` and edge cases (e.g., zero-volume candles, candles with missing fields).
  - Consider extracting the thumb variant JSX into a dedicated `NewsEditorialThumb` sub-component for better separation of concerns and testability, given the component handles two distinct rendering paths (thumb vs. hero/reader).
  - Add PropTypes or TypeScript strict validation for the `series` prop shape to catch contract mismatches at compile time.


---
<!-- chunk:m16-c009 in=7973 out=2930 verified=true -->

## `src/features/news/components/NewsListItem.tsx` (Lines 1–622 of 622)

- **Purpose:** This file is a React Native list-item component (`NewsListItem`) that renders a single news article row inside a news feed. It adapts its layout between three distinct visual modes: (1) a dense institutional grid for tablet viewports, (2) a large "hero lead story" card for the first item (`index === 0`) in mobile feeds, and (3) an asymmetric 2-column editorial feed row for items `#2..N` on mobile. It is used within the RTX5 mobile trading terminal's news feature to present market news items with metadata such as title, source, category, timestamp, priority/importance, and an optional micro-chart thumbnail.

- **Why We Use It:** This component is memoized (`React.memo`) for performance in long scrollable news lists. It encapsulates all rendering logic for a single news item so the parent list container remains simple. It consumes utility functions from `../useNewsFeed`, theme tokens from `../newsTheme`, text formatting from `../newsTextFormatter`, and the `NewsEditorialArtwork` sub-component, forming a cohesive layer in the news feature module. Its existence enables the parent `NewsScreen` (or similar) to render a `FlatList`/`VirtualizedList` with complex, multi-layout item rendering without duplicating layout logic.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — used for the star icon indicating important/high-priority news items.
  - **L2:** Imports `React` and `memo` — `memo` wraps the component to prevent unnecessary re-renders when props are shallow-equal.
  - **L3:** Imports `StyleSheet`, `Text`, `View` from `react-native` — core RN primitives used throughout the component for layout and text rendering.
  - **L4:** Imports `FastPressable` aliased as `Pressable` — a custom pressable component (likely with touch-optimization/haptic feedback) replacing the standard RN `Pressable`.
  - **L5–L13:** Imports typography constants (`FONT_FAMILY`, `FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS`) from the shared UI theme — these ensure consistent typographic treatment across the app.
  - **L14–L17:** Imports `getNewsCategoryTone` and `NewsPalette` type from `../newsTheme` — the theme module provides category-specific background/foreground colors and the full color palette used for light/dark mode rendering.
  - **L18:** Imports `NewsChartSeries` type — defines the shape of candlestick/line chart data that can be rendered as a thumbnail in feed rows.
  - **L19:** Imports `formatNewsText` — a utility to sanitize and format raw news text (title/body) for display, likely stripping HTML tags or encoding artifacts.
  - **L20:** Imports `NewsItem` type — the domain model representing a single news article.
  - **L21–L27:** Imports `capitalizeNewsLabel`, `estimateNewsReadMinutes`, `formatNewsTime`, `formatRelativeNewsTime`, `resolveNewsSourceLabel` from `../useNewsFeed` — helper functions for formatting metadata fields on news items (time display, relative time, source label, category label capitalization, read-time estimation).
  - **L28:** Imports `NewsEditorialArtwork` — a sub-component that renders the chart thumbnail or category artwork for a news item.
  - **L30–L39:** Defines the `NewsListItemProps` interface. `item` is the `NewsItem` data object; `index` is the position in the feed; `isTablet` toggles tablet vs phone layout; `isUnread` shows unread indicators; `isSelected` highlights the currently active item; `palette` provides the color scheme; `chartSeries` is optional chart data; `onPress` is the tap callback.
  - **L41–L49:** The component is declared as `memo(function NewsListItem({...}))`. The destructured default for `chartSeries` is `null`.
  - **L51:** `isImportant` is `true` when `item.priority >= 1` — drives star/key badge display.
  - **L52:** `isEvenRow` is `true` when `index` is odd — used for alternating row backgrounds in tablet grid.
  - **L53:** `cleanTitle` applies `formatNewsText` with `singleLine: true` to the item's title, ensuring no HTML/multiline artifacts.
  - **L54:** `cleanExcerpt` applies `formatNewsText` to `item.body` if it exists, otherwise empty string.
  - **L55–L57:** `showExcerpt` is `true` only if the excerpt is non-empty AND differs from the title (case-insensitive) — avoids redundant duplicate text.
  - **L58:** `formattedTime` — absolute formatted timestamp string.
  - **L59:** `relativeTime` — relative time string like "2h ago".
  - **L60:** `readMinutes` — estimated read time in minutes based on body or title text length.
  - **L61:** `categoryLabel` — capitalized category string (e.g., "Earnings").
  - **L62:** `categoryTone` — `{ bg, fg }` color pair for the category pill badge, resolved based on category name and dark/light mode.
  - **L63:** `sourceLabel` — resolved publisher/source name, derived from item source field and URL.
  - **L64:** `hasRealChart` — `true` if chart series exists and has at least 2 candle data points — controls whether a real chart thumbnail is rendered vs a placeholder.
  - **L66–L77:** Tablet branch setup: computes `restingBg` (based on selection/even-odd alternation), `titleColor`, `metaColor`, `starColor`, `dividerColor` — all conditional on `isSelected` state and `isEvenRow`.
  - **L78–L176:** Tablet layout rendering: a `Pressable` row with 4 cells — subject (title + unread dot + star icon), source, category pill, and time. Uses `numberOfLines={1}` with `ellipsizeMode="tail"` for truncation. Category pill gets a different background when selected (`rgba(255,255,255,0.18)`).
  - **L179–L183:** Shared meta line construction: joins `relativeTime`, `categoryLabel`, and `currency` with ` · ` separator. Used in phone layouts below.
  - **L185–L306:** Hero lead story (`index === 0`): A card with `NewsEditorialArtwork` (hero variant), publisher row, 3-line headline, optional 2-line excerpt, and a bottom meta row with importance tag and read minutes. Wrapped in outer `View` with `insetDivider` at bottom.
  - **L308–L415:** Standard feed row (`index >= 1`): Asymmetric 2-column layout with left column (publisher + headline) and right column (thumbnail chart via `NewsEditorialArtwork` in "thumb" variant). Bottom meta row spans full width.
  - **L418–L621:** `StyleSheet.create` block defining all styles for tablet grid cells, hero card, and feed row layouts, using imported typography constants and `TABULAR_NUMS`/`TEXT_METRICS` for consistent rendering.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure presentation component that receives data via props.

- **Strengths:**
  - **L41:** `memo()` wrapping prevents re-renders for items whose props haven't changed — critical for long scrolling news lists.
  - **L53–L54:** `formatNewsText` sanitizes raw news content, preventing XSS-like content injection in rendered text fields.
  - **L55–L57:** The `showExcerpt` deduplication logic avoids rendering identical title and excerpt text — good UX polish.
  - **L64:** `hasRealChart` guard (`candles.length >= 2`) prevents rendering broken/empty charts.
  - **L80–L83, L192, L314:** Consistent `accessibilityRole`, `accessibilityState`, and `accessibilityLabel` across all three layout variants ensures screen reader compatibility.
  - **L107–L108:** `numberOfLines={1}` with `ellipsizeMode="tail"` on tablet cells prevents text overflow in fixed-width columns.
  - **L233, L343, L411:** `accessible={false}` on decorative elements (unread dots, dividers) correctly hides them from screen readers.
  - **L83, L193, L315:** `latencyLabel="news.row.open"` enables touch-latency instrumentation for performance monitoring.
  - **L487–L492:** Tablet time uses `FONT_FAMILY.mono` and `TABULAR_NUMS` for fixed-width numeric alignment in the dense grid — appropriate for a financial terminal.

- **Issues, Bugs & Risks:**
  - **L143:** The selected-state category pill background is hardcoded as `'rgba(255,255,255,0.18)'` — this assumes a dark overlay context. In a light theme, a white-ish overlay on a light background would be nearly invisible. This should derive from the `palette` instead of being a magic string.
  - **L152:** Similarly, selected-state category text color is hardcoded `'#ffffff'` — this is only correct on a dark background. If the tablet row has a light background when selected, white text would be invisible.
  - **L186:** The hero layout is gated on `index === 0` — if the feed is empty and later populated, or if the list re-orders (e.g., pinning important items), the hero may not render at position 0 consistently. This is fragile if the parent list changes ordering strategy.
  - **L295:** `readMinutes` is rendered as `{readMinutes} min` — if `estimateNewsReadMinutes` returns `0`, this displays "0 min" which is visually odd. A minimum of 1 minute would be more user-friendly.
  - **L60:** `estimateNewsReadMinutes(item.body || item.title)` — if `item.body` is an empty string `''` (falsy but not null), this falls through to `item.title`, which may produce an inaccurate estimate since body is typically much longer than title.
  - **L179–L183:** `metaParts` joins `relativeTime`, `categoryLabel`, and `currency` — but `item.currency` is used without null-guard beyond the `if (item.currency)` check. If `currency` is a non-string type (e.g., number), `metaParts.push` would still work but `join` would produce unexpected output. Minor risk depending on data contract.
  - **L388–L400:** The "Key" inline tag in feed rows uses a star icon with `size={10.5}` — non-integer icon sizes may render inconsistently across platforms (especially Android with certain density renderers). Prefer integer sizes like `10` or `11`.
  - **General:** The component has three distinct rendering paths (tablet, hero, feed row) within a single component. While functional, this increases cognitive load and makes testing more complex. The three layout branches could benefit from sub-component extraction if the component grows further.

- **Recommended Changes & Improvements:**
  - Replace hardcoded `'rgba(255,255,255,0.18)'` (L143) and `'#ffffff'` (L152) with palette-derived colors (e.g., `palette.selectedRowBadgeBg` and `palette.selectedRowBadgeFg`) to ensure correct contrast in both light and dark themes.
  - Consider extracting the three layout branches into dedicated sub-components (`TabletNewsRow`, `HeroNewsCard`, `FeedNewsRow`) for improved maintainability, testability, and future extensibility.
  - Guard `readMinutes` display with `Math.max(1, readMinutes)` or have `estimateNewsReadMinutes` enforce a minimum of 1 to avoid "0 min" display.
  - Use integer values for `Ionicons` `size` prop (change `10.5` on L391 to `10` or `11`) for cross-platform rendering consistency.
  - Add `shouldComponentUpdate`-equivalent custom comparison function to the `memo()` call if the parent passes unstable function references for `onPress`, to ensure the memoization is effective in practice.
  - Consider whether `formatNewsText` handles all edge cases (e.g., null/undefined input gracefully) since `item.title` is accessed without optional chaining at L53.


---
<!-- chunk:m16-c010 in=2638 out=2692 verified=true -->

## `src/features/news/components/NewsSummaryBar.tsx` (Lines 1–158 of 158)

- **Purpose:** This file implements a minimal editorial bottom status strip (`NewsSummaryBar`) for the News feature within the RTX5 mobile trading terminal. It displays the active news scope and category on the left, and two inline counter groups — an "unread" count and a "key" (important) count — on the right, providing users a compact at-a-glance summary of news article statuses. It is a memoized, stateless presentational component driven entirely by props, supporting adaptive theming for tablet vs. phone layouts via a `NewsPalette` abstraction.

- **Why We Use It:** The component provides a persistent, lightweight summary footer that communicates article status without requiring the user to open a detailed list. The `memo` wrapper prevents unnecessary re-renders when parent state changes but the summary data remains the same. Its placement at the bottom of the news view follows an editorial strip pattern common in professional reading interfaces, keeping navigation chrome minimal while still surfacing actionable badge counts (unread, important/key).

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` — the standard Expo icon library. Used later at L89 for the star icon representing "important" articles.
  - **L2:** Imports `React` and `memo` from `react`. The `memo` higher-order component is used to prevent unnecessary re-renders of this purely presentational component.
  - **L3:** Imports `StyleSheet`, `Text`, and `View` from `react-native` — the fundamental UI primitives for building native mobile layouts.
  - **L4–10:** Imports typography constants (`FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`, `TABULAR_NUMS`, `TEXT_METRICS`) from the shared design system at `../../../ui/theme/typography`. These ensure consistent font rendering, tabular number alignment for counters, and standardized text metrics (e.g., anti-aliasing or font smoothing) across the application.
  - **L11:** Imports the `NewsPalette` type from `../newsTheme`. This type provides semantic color tokens that the component uses to switch between tablet and phone color schemes, demonstrating a theme-injection pattern.
  - **L13–21:** Defines the `NewsSummaryBarProps` interface. It accepts a `palette` (semantic color theme), `scopeLabel` and `categoryLabel` strings (e.g., "All Markets" · "Tech"), `unreadCount` and `importantCount` numbers (article counters), an optional `bottomInset` for safe area handling (defaults applied at L33), and an optional `isTablet` boolean (defaults applied at L34) to toggle responsive styling.
  - **L23–26:** JSDoc comment describing the component as a "minimal, razor-clean editorial bottom status strip" that surfaces scope, category, unread count, and important count "without visual bulk." This documents the design intent.
  - **L27:** Declares the `NewsSummaryBar` component as a `React.FC<NewsSummaryBarProps>` wrapped in `memo()`. The function is named `NewsSummaryBar` via the function expression form, which aids React DevTools identification.
  - **L28–35:** Destructures all props with default values: `bottomInset = 0` and `isTablet = false`. The defaults ensure the component renders correctly even if the caller omits optional props.
  - **L36–48:** The outer `<View>` container. It sets `accessibilityRole="summary"` (L38) and `accessibilityLabel="News summary"` (L39) for screen reader support. The style array merges `styles.barRoot` with dynamic overrides: `backgroundColor` switches between `palette.bgSummaryBar` (tablet) and `palette.surfaceFooter` (phone) at L43; `borderTopColor` switches between `palette.borderPrimary` and `palette.borderDivider` at L44; `paddingBottom` uses `Math.max(bottomInset, 8)` at L45 to enforce a minimum 8px bottom padding while respecting the caller's safe area inset.
  - **L49–60:** A `<Text>` element rendering the scope and category labels separated by a middle dot (`·`) at L59 (`{scopeLabel} · {categoryLabel}`). `numberOfLines={1}` (L50) prevents wrapping. Styling uses `styles.scopeSummaryText` with dynamic color (`isTablet ? palette.textSummary : palette.textSecondary`) and font weight (`isTablet ? palette.summaryFontWeight : FONT_WEIGHT.medium`), adapting visual prominence based on device form factor.
  - **L62–84:** The `countersGroup` container. It holds two inline counter items. The first (L63–84) represents the "unread" count: a small circular dot (`<View>` at L64–73) colored with `palette.accentBrand` when `unreadCount > 0`, otherwise `palette.textMuted` (L70), with `accessible={false}` (L65) to hide the decorative dot from screen readers. Adjacent `<Text>` at L74–83 displays `{unreadCount} unread` with conditional color styling based on whether there are unread items.
  - **L86:** A separator `<Text>` element rendering a middle dot (`·`) between the two counter groups, styled with `styles.sepDot` and `palette.textMuted` color.
  - **L88–104:** The second counter item for "important" articles. It contains an `<Ionicons>` star (L89–93) colored with `palette.importantAccent` when `importantCount > 0` and a `<Text>` (L94–103) displaying `{importantCount} key` with the same conditional color logic.
  - **L105–107:** Closing tags for `countersGroup`, the outer `<View>`, and the component function body respectively.
  - **L110–121:** `StyleSheet.create` defines the `barRoot` style: horizontal layout (`flexDirection: 'row'`), centered alignment (`alignItems: 'center'`), space-between distribution (`justifyContent: 'space-between'`), hairline top border (`borderTopWidth: StyleSheet.hairlineWidth`), 16px horizontal padding, 8px top padding, 34px minimum height, 12px gap between children, and `flexShrink: 0` to prevent the bar from being compressed.
  - **L122–128:** `scopeSummaryText` style: uses shared `FONT_SIZE.sm` and `LINE_HEIGHT.sm`, `flex: 1` with `minWidth: 0` to allow text truncation within the available space, and spreads `TEXT_METRICS` for consistent cross-platform text rendering.
  - **L129–134:** `countersGroup` style: horizontal row layout, center alignment, 7px gap between items, and `flexShrink: 0` to prevent compression of the counters area.
  - **L135–139:** `counterItem` style: horizontal row layout, center alignment, 4px gap between the dot/icon and the label text.
  - **L140–144:** `unreadDot` style: 6×6px square with `borderRadius: 3` to create a perfect circle.
  - **L145–151:** `counterText` style: uses `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.uiSemibold` for emphasis, `TABULAR_NUMS` variant for digit alignment (preventing layout shifts when counts change from single to double digits), and spreads `TEXT_METRICS`.
  - **L152–156:** `sepDot` style: same font size and line height as other text, with `TEXT_METRICS` spread for consistency.
  - **L157–158:** Closing brace of the `StyleSheet.create` call and end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely presentational component with no network calls, WebSocket connections, or binary protocol interactions. All data is passed via props.

- **Strengths:**
  - **L27:** `memo()` wrapping prevents unnecessary re-renders, which is important for a summary bar that may re-render frequently alongside parent state changes.
  - **L38–39:** Proper accessibility role and label (`accessibilityRole="summary"`, `accessibilityLabel="News summary"`) ensure screen readers can announce the component's purpose.
  - **L50:** `numberOfLines={1}` prevents text overflow/wrapping in the scope label, maintaining the single-line strip layout.
  - **L65:** `accessible={false}` on the decorative dot correctly hides it from accessibility tree, reducing noise for screen reader users.
  - **L45:** `Math.max(bottomInset, 8)` provides a safe minimum padding while respecting caller-provided insets, a robust defensive pattern.
  - **L149:** `TABULAR_NUMS` font variant ensures numeric counters maintain consistent width, preventing layout jitter when counts change.
  - **L115:** `StyleSheet.hairlineWidth` for the border is the React Native best practice for platform-consistent thin borders.
  - **L43–44, L54–55:** Tablet/phone adaptive styling via ternary expressions provides clean responsive behavior without external layout libraries.

- **Issues, Bugs & Risks:**
  - **L59:** The middle dot separator (`·`) between `scopeLabel` and `categoryLabel` is hardcoded as a text node. If either label is empty, the separator still renders, producing a leading/trailing or double-dot appearance (e.g., `" · Tech"` or `"All · "`). No guard exists for empty string props.
  - **L82:** The string `"{unreadCount} unread"` is hardcoded in English. This component will not work correctly in non-English locales without i18n support.
  - **L102:** Similarly, `"{importantCount} key"` is hardcoded in English and lacks localization.
  - **L90–92:** The `Ionicons` `name="star"` icon does not have a filled/unfilled distinction. For "important" articles, a filled star might be more semantically appropriate and visually distinguishable from a hollow star used elsewhere.
  - **L118:** `minHeight: 34` is a fixed pixel value. On devices with larger accessibility font scaling, the text content may overflow this minimum height since no maximum height or flexible sizing is provided. The `minHeight` only sets a floor, so this is minor but could cause visual clipping with very large font sizes on accessibility settings.
  - **L70:** The ternary for `backgroundColor` on the unread dot works correctly, but there is no animation or visual differentiation beyond color (e.g., pulsing animation for unread state) which could improve discoverability.

- **Recommended Changes & Improvements:**
  - Add conditional rendering guards for empty `scopeLabel` and `categoryLabel` strings to avoid rendering orphaned separators (L59). Consider using a helper that joins non-empty labels with the separator.
  - Introduce i18n support by replacing hardcoded `" unread"` (L82) and `" key"` (L102) with translated strings from an i18n library (e.g., `react-i18next` or `expo-localization`).
  - Consider using `"star-outline"` vs `"star"` Ionicons variants to visually distinguish important items from regular items if other star usage exists in the app.
  - Add a subtle animation (e.g., pulse or fade) on the unread dot when `unreadCount > 0` to draw user attention, leveraging `Animated` from React Native.
  - Add `testID` props to key elements (e.g., the root `<View>`, counter texts) to facilitate E2E testing and snapshot testing.
  - Consider adding `accessibilityHint` to the root view to provide additional context for screen reader users about what actions are available or what the counts mean.


---
<!-- chunk:m16-c011 in=8162 out=3408 verified=true -->

## `src/features/news/components/NewsToolbar.tsx` (Lines 1–650 of 891)

- **Purpose:** This file is the `NewsToolbar` React Native component for the RTX5 mobile trading terminal's news feature. It renders a multi-layered filter toolbar including underline-style view tabs (All/Unread/Important), horizontal topic/scope chips for phone layouts, tablet-specific control rows, a non-blocking warning banner for stale data, and a Material 3–style bottom-sheet picker modal for scope/category selection. It acts as the primary user-facing filter UI for news article browsing.

- **Why We Use It:** The toolbar is extracted into a memoized, self-contained component so that filter state changes (view tab, scope, category) trigger targeted re-renders without re-rendering the entire news list. It follows a controlled-component pattern—state is owned by the parent, and the toolbar emits callbacks (`onSelectViewTab`, `onSelectScope`, `onSelectCategory`, `onRefresh`). This separation enables independent unit testing, tablet/phone responsive branching, and accessibility compliance (tab roles, live regions, latency labels).

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Imports `Ionicons` from `@expo/vector-icons/Ionicons` for all icon rendering throughout the toolbar (tabs, chips, pickers, warning banner).
  
  - **L2:** Imports `React`, `memo`, `useEffect`, `useRef`, and `useState` from React. `memo` wraps the component to prevent unnecessary re-renders; `useEffect` manages the loading spinner animation lifecycle; `useRef` holds the spin animation value; `useState` manages the active picker modal state.
  
  - **L3–L12:** Imports native React Native components: `Animated` (for the refresh spinner), `Easing` (for linear spin easing), `Modal` (for the bottom-sheet picker), `Platform` (for OS-specific touch behavior), `ScrollView` (for horizontal topic chips and picker lists), `StyleSheet` (for styling), `Text`, and `View`.
  
  - **L13:** Imports `FastPressable` aliased as `Pressable` from a custom UI module. This is a performance-optimized touch target component that likely debounces or accelerates press feedback for better perceived performance.
  
  - **L14:** Imports `OVERLAY_MODAL_PROPS`—a shared constant of props applied to overlay `Modal` components (likely setting `animationType`, `transparent`, `hardwareAccelerated`, etc.) to ensure consistent modal behavior across the app.
  
  - **L15–L22:** Imports design system tokens from the typography module: `FONT_SIZE`, `FONT_WEIGHT`, `LETTER_SPACING`, `LINE_HEIGHT`, `TABULAR_NUMS`, and `TEXT_METRICS`. These are used in the `StyleSheet.create` block (below line 648) for consistent typography across the toolbar and picker.
  
  - **L23:** Imports `NewsPalette` type from the news theme module—defines color tokens for both light and dark themes used throughout the toolbar.
  
  - **L24–L30:** Imports `NEWS_VIEW_TABS` (the constant array of tab definitions like "All", "Unread", "Important"), `CategoryFilter`, `NewsCategoryOption`, `NewsViewFilter`, and `ScopeFilter` types from the news feature types module. These define the domain model for filtering news articles.
  
  - **L32–L51:** The `NewsToolbarProps` interface defines the complete contract for the toolbar component. Key props include: `palette` (theme colors), `isTablet`/`isNarrowPhone` (responsive layout flags), `viewFilter`/`scope`/`category` (current filter state), `categoryOptions` (dynamic category chips), `selectedSymbol` (active chart symbol for scope filtering), count badges (`totalCount`, `visibleCount`, `unreadCount`, `importantCount`), `loading` (spinner state), `bannerMessage` (stale data warning), and four callback handlers.
  
  - **L53:** Defines `ActivePicker` type as `'scope' | 'category' | null`—tracks which bottom-sheet modal is currently open.
  
  - **L55–L57:** Utility function `resolveCategoryIcon` returns `'layers-outline'` for the "all" category and `'pricetag-outline'` for any other category. This provides visual differentiation between the catch-all and specific category filters.
  
  - **L59–L78:** The component is wrapped in `memo()` with destructured props. `memo` prevents re-renders when the parent re-renders but props haven't changed—critical for performance since the news list may update frequently.
  
  - **L79:** `useState<ActivePicker>(null)` manages whether the scope or category picker modal is open.
  
  - **L80:** `useRef(new Animated.Value(0)).current` creates a stable reference to the spin animation value, used for the refresh button rotation indicator.
  
  - **L82–L98:** `useEffect` manages the loading spinner animation. When `loading` is `false` (L83), it stops any running animation and resets the value to 0 (L84–L86), then returns early. When `loading` is `true`, it creates an infinite loop animation rotating from 0° to 360° over 850ms with linear easing (L88–L96), using native driver for smooth 60fps performance. The cleanup function (L97) stops the loop when the component unmounts or `loading` changes, preventing memory leaks and stale animations.
  
  - **L100–L103:** `spinInterpolation` maps the `spinAnim` value from `[0, 1]` to `['0deg', '360deg']` for use in the `Animated.View` transform on the refresh button (L374).
  
  - **L105–L106:** `activeCategoryLabel` finds the matching label from `categoryOptions` for the currently selected category, falling back to `'All'` if not found. This is used in the tablet controls section.
  
  - **L107–L108:** `scopePillLabel` shows the selected symbol name when scope is `'symbol'`, or `'All Markets'` otherwise. This is the display text for the scope filter chip.
  
  - **L109–L116:** `liveCategorySummary` builds a comma-separated string of the first 4 non-"all" category labels, used as a subtitle for the "All Markets" option in the scope picker. `allMarketsSubtitle` combines total count and category summary for a rich subtitle display.
  
  - **L118–L194:** `renderUnderlineTabs()`—a Material 3–style tab bar rendering "All", "Unread", and "Important" tabs. L118 comment notes this follows Google News' underline tab pattern. L121 sets `accessibilityRole="tablist"`. Each tab (L129–L192) shows: a star icon only for "important" (L149–L155), the tab label with conditional bold/semibold weight (L156–L167), a badge count for unread/important tabs (L168–L179), and an active underline indicator bar (L181–L189). Each `Pressable` (L139) has proper accessibility roles, `accessibilityState`, and a `latencyLabel` for performance monitoring.
  
  - **L196–L286:** `renderPhoneTopicStrip()`—a horizontal `ScrollView` (L198) containing topic filter chips. L196 comment references Google News Material 3 tonal topic chips. It includes: a scope picker chip (L206–L241) that opens the scope modal on press, with a globe/locate icon and chevron-down indicator; a visual divider (L243–L246); and mapped category chips (L248–L284) each showing a checkmark when selected, with proper accessibility labels and latency tracking.
  
  - **L288–L382:** `renderTabletControls()`—renders the tablet-specific layout with: a scope picker pill (L290–L318), a category picker pill using `resolveCategoryIcon` (L320–L348), a conditional record count text hidden on narrow phones (L350–L357), and a refresh button with animated spin (L359–L380). The refresh button (L359) is disabled when loading, shows opacity 0.55, displays "Syncing…" text while loading, and uses the interpolated rotation transform (L374).
  
  - **L384–L435:** The main return JSX. The root `View` (L386) applies theme background and border. L395–L404 conditionally renders either tablet layout (tabs + tablet controls) or phone layout (tabs + phone topic strip). L407–L434 renders a warning banner (`bannerMessage`) as a pressable alert with `accessibilityLiveRegion="polite"`, showing a warning icon, the banner text, and a "Retry" label that triggers `onRefresh`.
  
  - **L437–L643:** The picker modal. L437 comment notes this is a Material 3 Scope/Category Bottom Sheet Picker. The `Modal` (L439) uses `OVERLAY_MODAL_PROPS`, `transparent`, fade animation, and dismisses on `onRequestClose`. Inside: a backdrop `Pressable` for tap-to-dismiss (L447–L452), a picker card with handle bar (L462–L468), a header with title ("Edition & Scope" or "Market Topic") and close button (L471–L484), and a `ScrollView` (L486) containing either scope options (L492–L576) or category options (L577–L638). Scope options include "All Markets" with a subtitle summary and "Current Symbol" with the selected symbol name. Each option shows an icon box with conditional background color, label/subtitle text, and a checkmark when selected. Category options follow the same pattern using `resolveCategoryIcon`.
  
  - **L644–L646:** Closing fragment and `memo()` wrapper.
  
  - **L648–L650:** Beginning of the `StyleSheet.create` block. L649–L650 start defining `toolbarRoot` with a hairline bottom border width.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure UI component with no direct API calls. It delegates data fetching to parent callbacks (`onRefresh`, `onSelectViewTab`, `onSelectScope`, `onSelectCategory`).

- **Strengths:**
  - **L59, L78:** `memo()` wrapping prevents unnecessary re-renders—essential for a filter toolbar that re-renders when parent news list updates.
  - **L82–L98:** Proper cleanup in `useEffect` return prevents animation memory leaks when `loading` toggles rapidly or component unmounts.
  - **L121, L141–L144, L207–L209, L254–L256:** Comprehensive accessibility support: `tablist`/`tab` roles, `accessibilityState`, `accessibilityLabel`, and `latencyLabel` for performance monitoring throughout.
  - **L55–L57:** The `resolveCategoryIcon` helper avoids inline ternary duplication and is reused in both phone chips (L219–L223) and the picker modal (L609).
  - **L350–L357:** Conditional rendering of record count text based on `isNarrowPhone` prevents UI crowding on small screens.
  - **L407–L434:** Non-blocking banner pattern with `accessibilityLiveRegion="polite"` ensures screen readers announce errors without interrupting the user.

- **Issues, Bugs & Risks:**
  - **L100–L103:** `spinInterpolation` is recreated on every render (not memoized). While `Animated.Value.interpolate` is lightweight, this creates a new interpolation object each render cycle. In high-frequency re-render scenarios, this could cause unnecessary native driver updates.
  - **L109–L113:** `liveCategorySummary` is hardcoded to show only 4 categories via `.slice(0, 4)`. If `categoryOptions` grows, the summary becomes misleading. The magic number `4` has no documented rationale.
  - **L546, L611:** Hard-coded color values `'#131314'` and `'#ffffff'` for icon colors in dark/light mode (`palette.isDark ? '#131314' : '#ffffff'`). These should ideally come from the `palette` object to maintain theme consistency and avoid breakage if theme tokens change.
  - **L131–L136:** The badge value logic uses nested ternary operators (`tab.id === 'unread' ? unreadCount : tab.id === 'important' ? importantCount : null`). This is fragile—adding a new tab with a badge requires modifying nested ternaries rather than a lookup map.
  - **L80:** `useRef(new Animated.Value(0)).current` creates a new `Animated.Value` on every render if the component is not properly isolated. The `.current` access is safe after mount but the `new Animated.Value(0)` allocation happens each render (though React ref semantics prevent re-creation). This is a known React pattern but can confuse developers.
  - **L437–L643:** The modal is rendered inline within the same fragment as the toolbar. If the news list is in a `FlatList`/`VirtualizedList`, this modal could be clipped by scroll view boundaries on some Android versions. Consider portal rendering or ensuring the parent doesn't apply `overflow: 'hidden'`.

- **Recommended Changes & Improvements:**
  - Replace the nested ternary on L131–L136 with a lookup map: `const badgeMap: Record<string, number | null> = { unread: unreadCount, important: importantCount };` then `const badgeValue = badgeMap[tab.id] ?? null;`.
  - Extract the hard-coded `'#131314'` and `'#ffffff'` colors (L546, L611) into `palette` as `iconOnAccent` or similar semantic token.
  - Consider memoizing `spinInterpolation` with `useMemo` if profiling shows excessive re-renders on the refresh button.
  - Add a comment documenting the rationale for the `.slice(0, 4)` limit on L111.
  - Verify that the `Modal` (L439) is not rendered inside a virtualized scroll container that could clip it; if so, use `Modal`'s `onShow`/portal pattern or lift the modal to a higher tree level.


---
<!-- chunk:m16-c012 in=4641 out=6601 verified=true -->

## `src/features/news/components/NewsToolbar.tsx` (Lines 651–891 of 891)

- **Purpose:** This is the tail end of a React Native `StyleSheet.create(…)` block inside the `NewsToolbar` component file. It defines every visual style constant used by the news toolbar's underline-style tabs, topic chip scroller, tablet-specific controls row, warning/error banners, and the bottom-sheet modal picker for category/scope selection. It is the final segment of the 891-line file; the preceding lines (not shown) contain the component's TSX logic, hooks, and event handlers.

- **Why We Use It:** Centralizing all styles in a single `StyleSheet.create` call is the standard React Native performance pattern — it pre-processes style objects once at module load, avoids inline object re-creation on every render, and makes the visual language auditable at a glance. The tablet-specific style variants (`tabletBar`, `tabletControlsRow`, `tabletSelectPill`, etc.) exist because the news feature adapts its layout for iPad/tablet form factors, using a compact pill-and-dropdown paradigm instead of the phone-style underline tabs. The modal/picker styles at the end implement an iOS-style bottom sheet with a drag handle, a header with close button, and a scrollable list of selectable rows (likely news categories or scopes).

- **Line-by-Line & Comment Walkthrough:**
  - **L651:** Closing brace and comma of the preceding style entry (likely `phoneBar` or similar). This is the last line of the previous style property block.
  - **L652–658: `tabletBar`** — A horizontal row container for the tablet variant of the toolbar. Uses `flexDirection: 'row'`, `alignItems: 'center'`, `justifyContent: 'space-between'` to push controls apart, `paddingHorizontal: 16` for edge insets, and `gap: 12` for spacing between child elements. This is the top-level wrapper for tablet-mode toolbar items.
  - **L659–665: `underlineTabRow`** — Phone-mode tab row styled as a horizontal strip with `alignItems: 'stretch'` so tabs fill height uniformly. Has `borderBottomWidth: StyleSheet.hairlineWidth` for the separator line below the tab row, `height: 40` for a fixed compact height, and `paddingHorizontal: 16`. The fixed height ensures consistent layout regardless of content.
  - **L666–671: `underlineTabRowTablet`** — Overrides the phone underline tab row for tablet: removes the border (`borderBottomWidth: 0`), removes horizontal padding (`paddingHorizontal: 0`), increases height to `44`, and adds `gap: 6` between tab buttons. The tablet variant visually separates tabs without a bottom border.
  - **L672–677: `underlineTabBtn`** — Individual tab button in phone mode. `flex: 1` makes all tabs equally wide, `alignItems: 'center'` / `justifyContent: 'center'` center the content, and `position: 'relative'` establishes a positioning context for the `activeUnderlineIndicator` absolutely-positioned child.
  - **L678–681: `underlineTabBtnTablet`** — Tablet variant: `flex: 0` so buttons size to content rather than stretching equally, `paddingHorizontal: 14` for horizontal breathing room. This allows tabs to be different widths on tablet.
  - **L682–686: `underlineTabInner`** — Inner container within a tab button. Horizontal row with centered items and `gap: 5` for spacing between an icon/label and a count badge.
  - **L687–692: `underlineTabText`** — Typography for the tab label. Uses `FONT_SIZE.base`, `LINE_HEIGHT.base`, normal `LETTER_SPACING`, and `TEXT_METRICS` spread (likely includes `includeFontPadding: false` for Android consistency). Standard base-size text for tab labels.
  - **L693–699: `underlineTabCount`** — Count badge text (e.g., number of unread items per tab). Uses `FONT_SIZE.xs` (smaller), `LINE_HEIGHT.xs`, `FONT_WEIGHT.medium`, and `TABULAR_NUMS` for tabular number rendering (fixed-width digits so counts don't cause layout shifts when values change). Also spreads `TEXT_METRICS`.
  - **L700–708: `activeUnderlineIndicator`** — The active-state underline bar beneath the selected tab. `position: 'absolute'` + `bottom: 0` pins it to the bottom of the tab button. `height: 2.5` is a sub-pixel-thin indicator. `minWidth: 44` ensures a minimum touch/visual target. `width: '54%'` makes it slightly narrower than the tab width for a centered underline effect. `borderTopLeftRadius: 3` / `borderTopRightRadius: 3` give rounded top corners.
  - **L709–711: `topicScroll`** — Outer wrapper for the topic chip horizontal scroll view. `flexGrow: 0` prevents it from expanding beyond its content. This is likely a `ScrollView` or `FlatList` horizontal container.
  - **L712–718: `topicScrollContent`** — Content container inside the topic scroll view. Horizontal row layout with `alignItems: 'center'`, `paddingHorizontal: 16`, `paddingVertical: 10`, and `gap: 8` between topic chips.
  - **L719–726: `topicChip`** — Individual topic/filter chip. Horizontal row with `alignItems: 'center'`, fixed `height: 32`, `paddingHorizontal: 12`, `borderRadius: 8` for rounded pill shape, and `gap: 5` between the icon and label inside the chip.
  - **L727–732: `topicChipText`** — Typography for topic chip labels. `FONT_SIZE.md`, `LINE_HEIGHT.md`, normal letter spacing, `TEXT_METRICS`.
  - **L733–737: `topicDivider`** — A thin vertical separator between topic chips. `width: 1`, `height: 18`, `marginHorizontal: 2`. Provides visual separation without being visually heavy.
  - **L738–743: `tabletControlsRow`** — Container for tablet-mode right-side controls (select pills, refresh button, record count). Horizontal row with `alignItems: 'center'`, `gap: 8`, and `flexShrink: 0` to prevent compression — this ensures controls remain visible even when screen space is tight.
  - **L744–752: `tabletSelectPill`** — A selectable pill/dropdown trigger for tablet. Horizontal row, `alignItems: 'center'`, `height: 32`, `paddingHorizontal: 11`, `borderRadius: 8`, `gap: 5`, and `maxWidth: 164` to cap width so long category names don't overflow.
  - **L753–759: `tabletSelectPillText`** — Text inside the tablet select pill. `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.uiSemibold` for emphasis, `flexShrink: 1` to allow text truncation within the pill, `TEXT_METRICS`.
  - **L760–767: `recordCount`** — Displays the number of news records/articles shown. `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.medium`, `TABULAR_NUMS` for stable digit widths, `paddingHorizontal: 4`, `TEXT_METRICS`.
  - **L768–775: `tabletRefreshBtn`** — A refresh button styled as a pill on tablet. Horizontal row, `alignItems: 'center'`, `height: 32`, `paddingHorizontal: 11`, `borderRadius: 8`, `gap: 5`. Matches the select pill dimensions for visual consistency.
  - **L776–781: `tabletRefreshText`** — Label text inside the refresh button. `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.uiSemibold`, `TEXT_METRICS`.
  - **L782–789: `warningBanner`** — Container for error/warning messages (e.g., "Failed to load news"). Horizontal row with `alignItems: 'center'`, `paddingHorizontal: 16`, `paddingVertical: 9`, `borderTopWidth: StyleSheet.hairlineWidth` as a top separator, `gap: 8` between icon and text.
  - **L790–796: `warningBannerText`** — Text content of the warning banner. `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.medium`, `flex: 1` to fill available width (enabling text wrapping), `TEXT_METRICS`.
  - **L797–802: `warningRetryText`** — A "Retry" action link inside the warning banner. `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.semibold` (heavier than the banner text itself, to stand out as interactive), `TEXT_METRICS`.
  - **L803–806: `modalRoot`** — Root container for the bottom-sheet modal. `flex: 1` fills the screen, `justifyContent: 'flex-end'` pushes content to the bottom (standard bottom-sheet positioning).
  - **L807–810: `modalBackdrop`** — Semi-transparent overlay behind the bottom sheet. `...StyleSheet.absoluteFillObject` covers the entire screen, `backgroundColor: 'rgba(0, 0, 0, 0.54)'` provides a standard material-design dimming effect.
  - **L811–817: `pickerCard`** — The bottom-sheet card itself. `borderTopLeftRadius: 24` / `borderTopRightRadius: 24` for rounded top corners (iOS-style sheet), `borderTopWidth: StyleSheet.hairlineWidth` for a subtle top border, `maxHeight: '62%'` caps the sheet height so it doesn't cover the entire screen, `paddingBottom: 24` for bottom padding (safe area consideration).
  - **L818–822: `pickerHandleWrap`** — Container for the drag indicator handle. Centered items, `paddingTop: 10`, `paddingBottom: 4`.
  - **L823–827: `pickerHandle`** — The drag handle bar (a small rounded rectangle). `width: 36`, `height: 4`, `borderRadius: 2`. Standard iOS-style drag handle dimensions.
  - **L828–835: `pickerHeader`** — Header row of the picker sheet. Horizontal layout with `justifyContent: 'space-between'` to push title left and close button right, `paddingHorizontal: 20`, `paddingVertical: 12`, `borderBottomWidth: StyleSheet.hairlineWidth` as a separator below the header.
  - **L836–842: `pickerTitle`** — Title text in the picker header. `FONT_SIZE.titleSm`, `LINE_HEIGHT.titleSm`, `FONT_WEIGHT.semibold`, `LETTER_SPACING.title`, `TEXT_METRICS`. Uses title-level typography to establish hierarchy.
  - **L843–849: `pickerCloseBtn`** — Close button in the picker header. Fixed `width: 34`, `height: 34`, `borderRadius: 17` (exactly half of width/height for a perfect circle), centered content. Square dimensions ensure consistent hit area.
  - **L850–852: `pickerList`** — Container for the scrollable list of picker options. `flexGrow: 0` prevents unnecessary expansion.
  - **L853–857: `pickerListContent`** — Content wrapper inside the picker list. `paddingHorizontal: 12`, `paddingTop: 10`, `gap: 4` between rows.
  - **L858–865: `pickerRow`** — An individual selectable row in the picker. Horizontal layout, `alignItems: 'center'`, `paddingHorizontal: 12`, `paddingVertical: 12` for comfortable tap target, `borderRadius: 12` for rounded row appearance, `gap: 12` between icon box and text column.
  - **L866–873: `pickerRowIconBox`** — Icon container on the left side of each picker row. Fixed `width: 34`, `height: 34`, `borderRadius: 10`, centered content, `flexShrink: 0` to maintain square dimensions regardless of available space.
  - **L874–878: `pickerRowTextCol`** — Text column next to the icon in a picker row. `flex: 1` to fill remaining width, `minWidth: 0` to allow text truncation (critical in React Native for preventing overflow), `gap: 2` between title and subtitle lines.
  - **L879–883: `pickerRowTitle`** — Primary text of a picker row (e.g., category name). `FONT_SIZE.base`, `LINE_HEIGHT.base`, `TEXT_METRICS`.
  - **L884–889: `pickerRowSub`** — Secondary/description text of a picker row. `FONT_SIZE.sm`, `LINE_HEIGHT.sm`, `FONT_WEIGHT.regular` (lighter than title for visual hierarchy), `TEXT_METRICS`.
  - **L890–891:** Closing `});` of the `StyleSheet.create()` call and a trailing blank line. Marks the end of the file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This segment is purely a style definition; all backend interaction logic resides in the earlier portions of the file (lines 1–650) and in the `newsService` module exported from `index.ts`.

- **Strengths:**
  - **Consistent design token usage (L688–891):** Every text style references shared constants (`FONT_SIZE`, `LINE_HEIGHT`, `LETTER_SPACING`, `FONT_WEIGHT`, `TEXT_METRICS`) rather than hardcoding values. This ensures visual consistency and makes global theme changes easy.
  - **Tabular nums for counts (L697, L764):** `fontVariant: TABULAR_NUMS` on count displays prevents layout jitter when numbers change — a subtle but important detail for dynamic content.
  - **Tablet-specific style variants (L652–681, L738–781):** The component explicitly handles tablet form factors with dedicated styles rather than conditional inline styles, keeping the rendering logic clean.
  - **minWidth: 0 on text columns (L876):** Prevents text truncation overflow in nested flex containers, a well-known React Native pitfall.
  - **HairlineWidth borders (L663, L787, L814, L834):** Using `StyleSheet.hairlineWidth` ensures borders are consistent across device pixel densities.
  - **Modal bottom-sheet pattern (L803–889):** Full implementation of a bottom sheet with backdrop, drag handle, header, and scrollable list — a polished UX pattern.

- **Issues, Bugs & Risks:**
  - **L705: `width: '54%'` on `activeUnderlineIndicator`:** Percentage widths in React Native `StyleSheet` can behave inconsistently on some Android versions, especially with `position: 'absolute'`. The indicator's width depends on the parent's resolved width at layout time, which may not always be available for absolutely-positioned elements. This could result in a misaligned or zero-width underline on some devices.
  - **L815: `maxHeight: '62%'`:** Percentage-based max height in a modal can behave unexpectedly if the parent container doesn't have a well-defined height. If the `modalRoot` (L803) relies on `flex: 1` but is nested inside a non-flex parent, this could cause layout issues on certain device orientations.
  - **L809: `backgroundColor: 'rgba(0, 0, 0, 0.54)':** The opacity value `0.54` is a material design convention but may be too light on OLED screens or too dark in bright ambient light. There's no dynamic theme-aware adjustment visible in this slice — though this may be handled at the color token level elsewhere.
  - **No `elevation` or `shadow` properties on `pickerCard` (L811–817):** A bottom-sheet card typically benefits from a shadow/elevation for depth perception. Without it, the card may appear flat against the backdrop, reducing visual affordance.
  - **`gap` property usage (L657, L670, L685, L717, L725, L741, L750, L774, L788, L856, L864):** The `gap` style property requires React Native ≥ 0.71. If the project supports older RN versions, these will be silently ignored, causing spacing issues. This is likely fine for a modern Expo project but should be verified.

- **Recommended Changes & Improvements:**
  - Consider replacing `width: '54%'` on `activeUnderlineIndicator` (L705) with a fixed pixel width or use `alignSelf: 'center'` with a known width, which is more predictable across platforms.
  - Add `elevation` (Android) and `shadowColor`/`shadowOffset`/`shadowOpacity`/`shadowRadius` (iOS) to `pickerCard` (L811–817) for proper depth layering.
  - Verify that `gap` is supported by the minimum target React Native version; if broader compatibility is needed, replace with `marginRight`/`marginBottom` on child elements.
  - Consider making `pickerCard`'s `maxHeight` a fixed pixel value (e.g., `480`) rather than a percentage to avoid layout ambiguity.

---

## `src/features/news/index.ts` (Lines 1–89 of 89)

- **Purpose:** This is the barrel/public API index file for the entire `news` feature module. It re-exports every public symbol (components, hooks, types, constants, utility functions, and service functions) that other parts of the application are allowed to consume. It acts as the feature's encapsulation boundary — anything not listed here is considered internal/private to the feature.

- **Why We Use It:** Barrel files are a standard module-pattern practice in large React Native/TypeScript codebases. They: (1) enforce a clean public API surface, (2) prevent deep imports like `import { … } from '../features/news/components/NewsListItem'` which couples consumers to internal file structure, (3) allow refactoring of internal file organization without breaking external consumers, and (4) make the feature's capabilities immediately discoverable by reading one file. In the RTX5 architecture, this file is likely the single import point used by the app's navigation stack, parent containers, and any feature-composition layer.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `export { NewsScreen, NewsScreenInner, NewsTab, type NewsScreenInnerProps } from './NewsScreen';` — Exports the top-level news screen component, an inner variant (likely a reusable non-routed version that can be embedded), a `NewsTab` enum/type (for tab-based navigation or filtering), and the inner screen's props type. `NewsScreenInner` suggests a pattern where the screen is split into a route wrapper and a reusable inner component.
  - **L2:** `export { NewsArticleReader, type NewsArticleReaderProps } from './components/NewsArticleReader';` — Exports an article reader component (likely a full-screen or modal view for reading individual news articles) and its props type.
  - **L3:** `export { NewsListItem, type NewsListItemProps } from './components/NewsListItem';` — Exports a news list item component (used in the news feed list) and its props type.
  - **L4:** `export { NewsSummaryBar, type NewsSummaryBarProps } from './components/NewsSummaryBar';` — Exports a summary bar component (likely showing aggregate counts or status information at the top of the news section).
  - **L5:** `export { NewsToolbar, type NewsToolbarProps } from './components/NewsToolbar';` — Exports the toolbar component (the one whose styles we analyzed above) and its props type.
  - **L6–12:** Export block from `./newsReadStorage` — Exports `appendReadId`, `loadReadIds`, `MAX_READ_IDS`, `sanitizeReadIdsList`, `saveReadIds`. This is a persistent storage layer for tracking which news articles the user has read. The functions follow a CRUD pattern: `appendReadId` (add), `loadReadIds` (retrieve), `saveReadIds` (persist). `MAX_READ_IDS` caps the storage size. `sanitizeReadIdsList` likely filters/cleans malformed data before storage operations.
  - **L13–31:** Export block from `./newsService` — Exports the core networking and data normalization layer: `buildNewsRequestUrl` (URL construction), `deriveSymbolCurrencies` (currency extraction from symbols), `fetchNews` (the main API call), `isNewsAbortError` (error classification), `MAX_BODY_LENGTH`/`MAX_SHORT_FIELD_LENGTH`/`MAX_TITLE_LENGTH`/`MAX_URL_LENGTH` (sanitization limits for preventing oversized payloads), `NEWS_DEFAULT_LIMIT` (default page size), `NEWS_MAX_ITEMS` (maximum items cap), `NEWS_READ_STORAGE_KEY` (storage key constant), `NEWS_REFRESH_INTERVAL_MS` (auto-refresh interval), `NEWS_REQUEST_TIMEOUT_MS` (request timeout), `NewsServiceError` (custom error class), `normalizeNewsResponse` (response data transformation), `resolveNewsApiRootBaseUrl` (base URL resolution), `sanitizeNewsUrl` (URL sanitization).
  - **L32:** `export { decodeHtmlEntities, formatNewsText } from './newsTextFormatter';` — Exports text formatting utilities: `decodeHtmlEntities` (converts HTML entities like `&amp;` to their character equivalents) and `formatNewsText` (formats raw news text for display, likely combining HTML decoding with other text processing).
  - **L33–38:** Export block from `./newsTheme` — Exports `getNewsPalette` (dynamic palette getter), `NEWS_DARK_PALETTE` and `NEWS_LIGHT_PALETTE` (theme-specific color constants), and `NewsPalette` (type for the palette shape). This enables the news feature to have its own theming system, separate from global app theming.
  - **L39–49:** Export block from `./newsMarketChart` — Exports chart-related functionality: `buildNewsChartSeries` (constructs chart data series), `fetchNewsBrokerInstruments` (fetches broker instruments for chart context), `fetchNewsSymbolCandles` (fetches candlestick/OHLC data for a symbol), `normalizeNewsBrokerInstruments` (response normalization), `normalizeNewsChartCandles` (candle data normalization), `resolveNewsArticleSymbol` (maps a news article to its related financial symbol), plus types `NewsBrokerInstrument`, `NewsChartCandle`, `NewsChartSeries`. This integrates market chart visualization into the news feature.
  - **L50–54:** Export block from `./useNewsMarketCharts` — Exports `useNewsMarketCharts` (a React hook for managing market chart state/data fetching within the news context), plus its options and result types. This hook likely coordinates between the news article's associated symbol and the chart data fetching.
  - **L55–66:** Export block from `./types` — Exports core type definitions: `CATEGORY_FILTERS` (available category filter options), `NEWS_VIEW_TABS` (tab configuration for news views), `CategoryFilter` type, `FormatNewsTextOptions` type, `NewsCategoryOption` type, `NewsErrorKind` type (error classification for error handling), `NewsItem` type (the main article data shape), `NewsQuery` type (search/filter parameters), `NewsViewFilter` type (view state filter), `ScopeFilter` type (scope-based filtering, likely "all" vs "broker" vs "market").
  - **L67–88:** Export block from `./useNewsFeed` — Exports the main news feed hook and numerous utilities: `capitalizeNewsLabel` (label formatting), `computeNewsSummaryCounts` (aggregate statistics), `deriveNewsCategoryFilters` (dynamic filter generation), `filterNewsByScopeAndCategory` (filtering logic), `filterNewsByView` (view-based filtering), `formatNewsTime` (time formatting), `NEWS_DATE_TIME_FORMATTER` (shared date formatter instance), `NEWS_DISABLED_MESSAGE`/`NEWS_EMPTY_MESSAGE`/`NEWS_FAILED_MESSAGE`/`NEWS_LOADING_MESSAGE`/`NEWS_UNAVAILABLE_MESSAGE` (status message constants for different feed states), `resolveNewsBannerMessage` (banner message resolution), `resolveNewsSourceLabel` (source label resolution), `resolveNewsStateMessage` (state message resolution), `sortNewsNewestFirst` (sorting logic), `toggleNewsViewFilter` (filter toggle logic), `useNewsFeed` (the main news feed React hook), plus types `UseNewsFeedOptions` and `UseNewsFeedResult`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - The re-exports from `./newsService` (L13–31) confirm the existence of `buildNewsRequestUrl`, `fetchNews`, `NEWS_REQUEST_TIMEOUT_MS`, and `NEWS_REFRESH_INTERVAL_MS`, which define the HTTP contract. However, the actual URL patterns, endpoints, HTTP methods, headers, and response schemas are defined inside those source files, not in this barrel file. This barrel file only exposes the interface contract surface.
  - `NewsItem`, `NewsQuery`, and `NewsErrorKind` types (L62–63) define the response/request shapes consumed by callers.
  - `NewsServiceError` (L27) is a custom error class, implying the service layer has structured error handling beyond standard HTTP errors.

- **Strengths:**
  - **Comprehensive encapsulation (L1–89):** Every public symbol is explicitly listed, making the API surface immediately auditable. This is a clean, well-organized barrel file.
  - **Logical grouping by submodule (L1–88):** Exports are grouped by source file (NewsScreen, components, newsReadStorage, newsService, newsTextFormatter, newsTheme, newsMarketChart, useNewsMarketCharts, types, useNewsFeed), making it easy to understand the feature's architecture.
  - **Type exports alongside runtime exports (throughout):** Every component export includes its props type, and data shapes are exported as types, enabling strong TypeScript integration for consumers.
  - **Separation of concerns:** The barrel reveals a clean separation between UI components (L1–5), persistent storage (L6–12), networking/services (L13–31), text formatting (L32), theming (L33–38), market chart integration (L39–54), core types (L55–66), and feed logic/hooks (L67–88).

- **Issues, Bugs & Risks:**
  - **Excessive surface area (L1–89):** The barrel exports a very large number of symbols (roughly 50+ named exports). This suggests the news feature is quite complex and may benefit from further decomposition into sub-features. For consumers, this many exports can make it unclear which symbols are primary entry points vs. internal utilities.
  - **`NEWS_DATE_TIME_FORMATTER` (L74):** Exporting a shared formatter instance is risky if it has mutable state (e.g., locale settings). If consumers import and mutate it, it could affect other consumers. This is a potential shared-mutable-state risk.
  - **`NEWS_READ_STORAGE_KEY` (L24):** Exporting a storage key constant from the barrel allows external code to read/write the read-status storage directly, bypassing the sanitization and validation in `sanitizeReadIdsList` and `appendReadId`. This could lead to data inconsistency.
  - **Potential over-exposure of internal utilities:** Functions like `deriveNewsCategoryFilters`, `filterNewsByScopeAndCategory`, `filterNewsByView`, `sortNewsNewestFirst`, and `toggleNewsViewFilter` (L70–84) are likely internal to `useNewsFeed` and shouldn't necessarily be part of the public API. Exporting them increases the surface area that must be maintained for backward compatibility.

- **Recommended Changes & Improvements:**
  - Consider hiding internal utility functions (`filterNewsByScopeAndCategory`, `sortNewsNewestFirst`, `toggleNewsViewFilter`, etc.) and only exporting the main `useNewsFeed` hook and core types. These utilities should be internal to `useNewsFeed.ts`.
  - Consider making `NEWS_READ_STORAGE_KEY` a private constant rather than exporting it, to prevent consumers from bypassing the storage abstraction layer.
  - Group exports more aggressively: perhaps the `newsMarketChart` and `useNewsMarketCharts` exports (L39–54) could be further encapsulated behind a single entry point if they're only used within the news feature itself.
  - Add JSDoc comments to the barrel file exports to document which exports are intended for external consumption vs. internal use within the feature module.


---
<!-- chunk:m16-c013 in=7080 out=5064 verified=true -->

## `src/features/news/newsChartGeometry.ts` (Lines 1–427 of 427)

- **Purpose:** This file provides pure geometry computation, Fritsch–Carlson monotone cubic spline interpolation, and financial axis formatting helpers for the `NewsEditorialArtwork` component in the Market News feature. It converts raw broker OHLCV candle data into SVG-ready path strings, candlestick plot data, price labels, time-axis ticks, and change-percentage formatting — all without synthetic or interpolated data fabrication.

- **Why We Use It:** This module abstracts all chart geometry math into pure, testable functions that are consumed by the `NewsEditorialArtwork` React Native component. The monotone spline interpolation guarantees visually faithful financial charts where curves never overshoot real highs or lows, which is a critical requirement for trading UIs where misleading curves could cause financial harm. Separating geometry from rendering allows independent unit testing and potential reuse across chart types.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–8:** Module-level JSDoc block comment. Describes the file's purpose: pure geometry, monotone spline interpolation, and financial axis formatting for live Market News charts. Explicitly states the "zero synthetic data" policy and references Fritsch–Carlson monotone cubic interpolation guarantee.

  - **L10:** Type-only import of `NewsChartCandle` from the sibling module `newsMarketChart`. This is the raw broker candle interface used as input to all geometry functions.

  - **L12–15:** `ChartPoint` interface: a simple `{x, y}` pair used as input to `buildSmoothMonotonePath`. These represent screen-space coordinates for SVG path construction.

  - **L17–26:** `PlottedNewsCandle` interface: a fully resolved candlestick rendering descriptor. Contains `x` (horizontal position), `bodyY`/`bodyH` (candle body rectangle), `wickTop`/`wickBottom` (high/low pixel positions), `isUp` (direction flag), `volY`/`volH` (volume bar geometry). All values are pre-computed pixel coordinates ready for SVG rendering.

  - **L28–31:** `NewsChartTimeTick` interface: `{label: string, ratio: number}` for time-axis labels. The `ratio` is a 0–1 position ratio used to place ticks proportionally along the x-axis.

  - **L33–53:** `PlottedNewsChartGeometry` interface: the main output aggregate. Contains `linePath` (SVG path for the price line), `areaPath` (filled area path), `baselineY` (dashed open-price reference line), `highY`/`midY`/`lowY` (price rail markers), `endX`/`endY` (latest data point for dot animation), `plotTop`/`plotBottom` (vertical extent), `minPrice`/`maxPrice`/`midPrice` (price range), `lastClose`/`firstOpen` (reference values), `isFlat` (degenerate detection), `hasVolume` (volume band presence), `slotWidth` (candle spacing), and `candles` (array of `PlottedNewsCandle`).

  - **L55–69:** `BuildNewsChartGeometryOptions` interface: configuration for `buildNewsChartGeometry`. Includes `width`, `height`, `padLeft/Right/Top/Bottom` for plot area insets, optional `volumeBandHeight` and `volumeGap` for volume bars, optional `maxVisibleCandles` for subsampling, `splineTension` (default 0.78) with JSDoc explaining it scales Fritsch–Carlson tangents in (0,1], and `scaleByCloseOnly` (default false) with JSDoc explaining it restricts Y-scaling to close prices for micro sparklines.

  - **L71–73:** `round2` helper: rounds a number to 2 decimal places using `toFixed(2)` and converts back to `number` via `Number()`. Used throughout to avoid excessive floating-point precision in SVG coordinate strings.

  - **L75–78:** JSDoc for `buildSmoothMonotonePath`: explains it builds an SVG path using Fritsch–Carlson monotone cubic Hermite interpolation to prevent curve overshoot past local highs/lows.

  - **L79–82:** `buildSmoothMonotonePath` function signature: accepts a `readonly ChartPoint[]` array and an optional `tension` parameter defaulting to 0.78. Returns an SVG path `d` attribute string.

  - **L83–88:** Early-return guards: empty array returns empty string (L84), single point returns just an `M` move command (L85), two points returns a simple `M...L...` line (L86–88). All coordinate values pass through `round2`.

  - **L90:** Clamps tension to [0, 1] range. Prevents negative or extreme tension values from producing invalid curves.

  - **L91–98:** Computes `dx[i]` (horizontal distance between consecutive points) and `slopes[i]` (secant slopes). Uses `1e-9` epsilon threshold for division safety on duplicate x-coordinates. The loop runs from 0 to n-2.

  - **L100–113:** Tangent computation. Initializes arrays, sets boundary tangents from slopes (L100–102). For interior points (L104–113): if adjacent slopes have opposite signs (`prev * next <= 0`), sets tangent to 0 (flat point / inflection). Otherwise uses the Fritsch–Carlson weighted harmonic mean formula: `w1 = 2*dx[i] + dx[i-1]`, `w2 = dx[i] + 2*dx[i-1]`, then `tangent = (w1 + w2) / (w1/prev + w2/next)`.

  - **L116–132:** Fritsch–Carlson monotonicity radius-3 clamp. For each segment, if `|slope| < 1e-12` (essentially zero), both tangents are zeroed out (L119–122). Otherwise computes `alpha = tangent[i]/slope` and `beta = tangent[i+1]/slope`, then checks `alpha² + beta² > 9`. If exceeded, scales both tangents by `3/sqrt(magSq)` to enforce the monotonicity constraint — this is the standard Fritsch–Carlson limiter that prevents cubic overshoot.

  - **L134–138:** Applies user-specified tension multiplier to all tangents if `clampedTension < 1`. This allows the caller to reduce curve smoothness below the maximum Fritsch–Carlson smoothness.

  - **L140–158:** SVG path construction. Starts with `M` at first point (L140). For each subsequent point (L141–156): if `step <= 1e-9` (duplicate x), uses simple `L` (L145–148). Otherwise clamps control points to `[minY, maxY]` range to enforce monotonicity, computes cubic Bézier control points `cp1` and `cp2` at 1/3 and 2/3 of the segment, and emits a `C` (cubic Bézier) command (L155). Final join with space separator (L158).

  - **L161–164:** JSDoc for `buildNewsChartGeometry`: describes it computes pixel-accurate OHLCV candlestick, volume band, baseline, price rail, and monotone spline geometry from real broker candles only.

  - **L165–168:** Function signature: `buildNewsChartGeometry(rawCandles, options) → PlottedNewsChartGeometry`. Takes raw broker candle array and geometry configuration options.

  - **L169–181:** Destructures all options with defaults: `volumeBandHeight = 0`, `volumeGap = 5`, `maxVisibleCandles` (no default), `splineTension = 0.78`, `scaleByCloseOnly = false`.

  - **L183–186:** Candle subsampling: if `maxVisibleCandles` is set and exceeds array length, takes the last `maxVisibleCandles` entries. This supports viewport-limited rendering.

  - **L188–199:** Single-pass scan to find `minPrice`, `maxPrice`, and `maxVol`. Respects `scaleByCloseOnly` flag: when true, uses `close` for both low and high (L194–195), collapsing the range to close-only data for sparklines.

  - **L201–202:** Extracts `firstOpen` and `lastClose` reference values from first and last candles.

  - **L204–208:** When `scaleByCloseOnly` is true, ensures `firstOpen` is included in the min/max range so the baseline dashed line stays within the visible plot area. The comment explains this is needed for the open-price reference line.

  - **L210–217:** Price scaling setup. `rawSpan` is `maxPrice - minPrice`. `isFlat` is true when span is essentially zero (L211). `pricePad` adds 10% breathing room for non-flat charts, or a tiny absolute pad for flat charts (L212–214). `scaleMin`/`scaleMax`/`scaleSpan` define the full Y-axis mapping range with minimum span guard of 1e-9 (L215–217).

  - **L219–226:** Volume band and plot area geometry. `hasVolume` is true when volume band is requested and data exists (L219). `effectivePadBottom` reserves space for volume bars below the price plot (L220–222). `plotTop`, `plotBottom`, `plotW`, `plotH` define the usable plot rectangle with minimum size guards (L223–226).

  - **L228–229:** `n` is candle count, `stepX` is horizontal spacing between candles. Uses `Math.max(1, n-1)` to avoid division by zero for single-candle charts.

  - **L231–232:** `toY` lambda: converts a price value to a pixel y-coordinate using linear inverse mapping with `plotTop + (1 - (price-scaleMin)/scaleSpan) * plotH`. Note the inverted Y (SVG coordinate system has Y increasing downward).

  - **L234–237:** Maps candles to `ChartPoint[]` for the smooth line path. Each point's x is `padLeft + idx * stepX`, y is `toY(close)`.

  - **L239–241:** Builds the smooth monotone line path via `buildSmoothMonotonePath`. Then constructs the area fill path by appending lines down to the bottom, across, and back up — a closed polygon for gradient fill.

  - **L243–261:** Maps each raw candle to a `PlottedNewsCandle`. Computes `bodyY` as the min of open/close Y (top of body rectangle), `bodyH` with minimum 1.4px for visibility (L246–247), volume bar height proportional to max volume (L248–249), and `volY` positioned from bottom of chart (L258).

  - **L263–285:** Constructs and returns the full `PlottedNewsChartGeometry` object. Includes all computed geometry fields: line/area paths, price rail Y positions, endpoint coordinates, min/max/mid prices, first open/last close references, flat/volume flags, slot width, and plotted candle array.

  - **L288–291:** `addThousandsCommas` helper: inserts comma thousands separators into integer string parts. Uses regex `/\B(?=(\d{3})+(?!\d))/g`. Returns unchanged if 3 digits or fewer.

  - **L293–296:** `hasNonZeroDigitAt` helper: checks if a number has a non-zero digit at a specific decimal place. Used by `inferNewsChartDecimals` to detect whether 3-decimal precision is needed for JPY pairs.

  - **L298–300:** JSDoc: describes `inferNewsChartDecimals` as inferring compact financial decimal precision from real OHLC prices.

  - **L301–326:** `inferNewsChartDecimals` function: determines decimal places for price formatting. Empty candles returns 2 (L304). Scans for min/max prices (L305–311). Uses the last candle's close as reference `ref` and computes `span`. Tiered logic:
    - `ref >= 10,000`: 2 decimals for span < 5, else 1 (L315)
    - `ref >= 500`: 2 decimals (L316)
    - `ref >= 20`: checks for non-zero 3rd decimal place via `hasNonZeroDigitAt`, returns 3 decimals for JPY pairs or tight spans, else 2 (L317–321)
    - `ref >= 0.01`: 5 decimals for very tight spans, else 4 (L322–324)
    - Below 0.01: 6 decimals (L325)

  - **L328–330:** JSDoc: describes `formatNewsChartPrice` as a fast, locale-independent tabular price formatter for compact chart axes and badges.

  - **L331–343:** `formatNewsChartPrice`: takes price and decimal count. Guards against non-finite values (L332). Clamps decimals to [0, 6] (L333). Handles sign, applies `toFixed`, splits on decimal point, adds thousands commas to integer part, reassembles (L334–342).

  - **L345–350:** `formatNewsChartChangePct`: formats percentage change. Returns null for null/non-finite input (L346). Rounds values with `|changePct| < 0.005` to zero (L347). Prepends `+` sign for positive values (L348). Always shows 2 decimal places (L349).

  - **L352–354:** JSDoc: derives a concise window tag (e.g., `24H`, `4H`, `7D`, `1H`) from real candle timestamps.

  - **L355–381:** `inferNewsChartWindowLabel`: computes a human-readable time window label from candle time spans. Returns empty string for fewer than 2 candles (L358). Handles non-finite or non-monotonic timestamps (L361–363). Computes `totalSec` and `avgStepSec`. Logic tiers:
    - `totalSec >= 48h`: returns `{days}D` with minimum 2 (L367–369)
    - `avgStepSec` in [3000, 4200] (roughly 50–70 min candles): returns hours, with special case `24H` for 20–26 hours (L371–374)
    - `totalSec >= 3600`: returns `{hours}H` (L375–377)
    - Otherwise: returns `{mins}M` (L379–380)

  - **L383–386:** `SHORT_MONTHS` constant: array of abbreviated month names used for date-based time axis labels.

  - **L388–390:** `pad2` helper: zero-pads single-digit numbers to 2 characters.

  - **L392–394:** JSDoc: describes `buildNewsChartTimeTicks` as formatting evenly spaced bottom time-axis labels from real candle epochs.

  - **L395–426:** `buildNewsChartTimeTicks`: generates time-axis tick marks. Returns empty for fewer than 2 candles or `count < 2` (L400). Computes span and decides between date format (`Mon DD`) and time format (`HH:MM`) based on 36-hour threshold (L402–403). Uses a `seenLabels` Set to prevent duplicate labels at overlapping indices (L406, L420–421). Iterates `slotCount` positions evenly distributed from 0 to 1 ratio, maps to candle indices, formats timestamps via `new Date(epochSec * 1000)`, and collects unique labels with their ratios (L408–422).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure computation module with no network calls, WebSocket subscriptions, or backend interaction.

- **Strengths:**
  1. **Pure functions throughout** (L79, L165, L301, L331, L345, L355, L395): All exported functions are stateless and deterministic, making them trivially unit-testable without mocking React or DOM.
  2. **Correct Fritsch–Carlson implementation** (L100–132): The weighted harmonic mean and radius-3 monotonicity clamp follow the standard algorithm, preventing curve overshoot — critical for financial charts where misleading visuals could cause trading errors.
  3. **Robust edge-case handling** (L84–88, L145–148, L184–186, L211, L224–226, L332, L346, L358, L400): Every function has explicit guards for empty arrays, single points, flat data, zero-span ranges, null/NaN inputs, and minimum dimension constraints.
  4. **Locale-independent formatting** (L331–343): Uses manual thousands-separator insertion rather than `toLocaleString`, avoiding locale-dependent behavior that varies across device settings — essential for consistent trading UIs.
  5. **Volume-aware layout** (L219–222): The `effectivePadBottom` calculation dynamically reserves space for volume bars only when volume data is present, preventing wasted space for instruments without volume.
  6. **Configurable options pattern** (L55–69): The options interface with sensible defaults allows callers to customize chart rendering without needing multiple function variants.
  7. **Duplicate label deduplication** (L406, L420–421): The `seenLabels` Set prevents overlapping time labels when candle timestamps cluster, ensuring clean axis rendering.

- **Issues, Bugs & Risks:**
  1. **No empty-array guard in `buildNewsChartGeometry`** (L165–168): If `rawCandles` is empty, line 184–186 will produce an empty `candles` array, and line 201 (`candles[0].open`) will access index 0 of an empty array, returning `undefined`. This would propagate through the entire function. The function has no `if (candles.length === 0) return ...` guard.
  2. **Potential crash on `closePts[n-1]`** (L241): If `candles` is empty after subsampling, `n = 0` and `closePts[n-1]` would be `closePts[-1]` which is `undefined`. The area path construction would produce malformed SVG.
  3. **`scaleByCloseOnly` still uses `c.high`/`c.low` for wick rendering** (L255–256): The `wickTop` and `wickBottom` always use `c.high` and `c.low`, but the Y-axis scale is computed from close-only range. If `c.high` or `c.low` differ significantly from `c.close`, the wicks could extend beyond the plot area boundaries.
  4. **`inferNewsChartWindowLabel` uses `last <= first` check** (L361): The condition `last <= first` conflates equal timestamps with reversed timestamps. If candles have identical timestamps (e.g., from a data feed glitch), this returns `'1H'` which may be misleading.
  5. **`buildNewsChartTimeTicks` assumes Unix seconds** (L413): `epochSec * 1000` conversion assumes candle times are Unix epoch seconds, not milliseconds. If the upstream `NewsChartCandle.time` is in milliseconds, this will produce dates in 1970. No documentation within this file specifies the unit.
  6. **No `candles.length === 0` guard in `inferNewsChartDecimals` for span calculation** (L313): While L304 returns early for empty arrays, the `span` calculation at L313 could still be 0 from `maxP - minP` with a single candle, though the tiered logic handles this.

- **Recommended Changes & Improvements:**
  1. **Add empty-candle guard in `buildNewsChartGeometry`** at the top of the function: `if (candles.length === 0) return { /* default empty geometry */ }`. This is a production crash risk.
  2. **Document time unit convention**: Add a comment or type constraint specifying that `NewsChartCandle.time` is in Unix seconds (not milliseconds), especially since `buildNewsChartTimeTicks` multiplies by 1000.
  3. **Consider clamping wick positions within plot bounds** (L255–256): When `scaleByCloseOnly` is true, clamp `wickTop` and `wickBottom` to `[plotTop, plotBottom]` to prevent visual overflow.
  4. **Add `readonly` to all array properties** in the interfaces (`PlottedNewsChartGeometry.candles`, `PlottedNewsCandle` fields): This enforces immutability at the type level and aligns with the pure-function philosophy.
  5. **Add unit test coverage** for edge cases: single candle, all-identical prices, null `changePct`, empty candle arrays, and very large candle counts (1000+).


---
<!-- chunk:m16-c014 in=4448 out=4723 verified=true -->

## `src/features/news/newsFeedHelpers.ts` (Lines 1–259 of 259)

- **Purpose:** This file provides a comprehensive suite of pure, React-Native-free helper functions for the Market News feature within the RTX5 Mobile Trading Terminal. It encapsulates news item sorting, two-stage filtering (scope/category filters and view subtab filters), summary count computation, timestamp formatting (absolute and relative), publisher monogram generation, label capitalization, publisher label resolution, dynamic category filter derivation from live backend data, and banner/state message resolution. These helpers serve as the utility layer consumed by news-related React components and hooks.

- **Why We Use It:** This module follows the pure-function, no-side-effect pattern to maximize testability, maintainability, and separation of concerns. By isolating news transformation logic from React components, the codebase can unit-test every filter/formatting branch independently, reduce component complexity, and enable reuse across multiple screens (e.g., news list, news detail, notification banners). The two-stage filter architecture (Stage 1: scope+category, Stage 2: view subtab) enables summary counts to reflect pre-filter totals—a common UX requirement in trading terminals where traders need contextual awareness of unread/important items regardless of active subtab.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L4:** JSDoc module header comment. Describes the file's responsibility: "Pure, React-Native-free helper functions for Market News sorting, two-stage filtering, summary counts, timestamp formatting, and state/banner resolution." This establishes the contract that no React imports or side effects exist in this module.
  - **L5:** Blank separator line after module doc comment.
  - **L6:** Imports `deriveSymbolCurrencies` from `./newsService`. This function extracts currency pairs from a symbol string (e.g., "EURUSD" → ["EUR", "USD"]) and is used by `filterNewsByScopeAndCategory` to match news items to the currently selected financial instrument.
  - **L7–L14:** Type imports from `./types`. Imports `CategoryFilter`, `NewsCategoryOption`, `NewsErrorKind`, `NewsItem`, `NewsViewFilter`, and `ScopeFilter`—these are the domain types that define the shape of news items, filter states, error kinds, and category options used throughout the file.
  - **L16–L24:** `NEWS_DATE_TIME_FORMATTER` constant: Creates a reusable `Intl.DateTimeFormat` instance configured for `en-US` locale with 2-digit year, month, day, hour, minute, second, and 24-hour clock (`hour12: false`). Pre-instantiating this formatter avoids repeated allocation during list rendering, which is a performance optimization for React Native's JavaScript thread.
  - **L26–L30:** Five exported string constants for UI messages: `NEWS_DISABLED_MESSAGE` ("News is disabled in Options"), `NEWS_LOADING_MESSAGE` ("Loading news…"), `NEWS_UNAVAILABLE_MESSAGE` ("News is not available on this server yet"), `NEWS_FAILED_MESSAGE` ("Could not load news"), `NEWS_EMPTY_MESSAGE` ("No news"). These are consumed by `resolveNewsStateMessage` and `resolveNewsBannerMessage` to produce consistent user-facing error/empty states.
  - **L32–L39:** `formatNewsTime(timestampMs: number): string` function. Formats an absolute timestamp into a human-readable datetime string using `NEWS_DATE_TIME_FORMATTER`. L33 guards against non-finite or non-positive timestamps (returning `''`). L34–L38 wraps `new Date(timestampMs)` in a try-catch to handle extreme values that would produce an `Invalid Date`, falling back to `''` on failure. The function is defensive but the guard at L33 makes the catch block at L36–L37 largely unreachable for practical inputs—this is belt-and-suspenders defensive coding.
  - **L41–L42:** Two module-private `const` arrays: `SHORT_DATE_MONTHS` (12 abbreviated month names) and `SHORT_WEEKDAYS` (7 abbreviated weekday names). Both use `as const` to create narrow literal tuple types, enabling type-safe indexing without runtime overhead.
  - **L44–L55:** `formatNewsEditionDate(nowMs: number = Date.now()): string` function. Formats a date as "Fri, Dec 4" style editorial masthead subtitle. L49 creates a `Date` from `nowMs`. L50 returns `''` if the date is `NaN` (invalid). L51 constructs the string using `SHORT_WEEKDAYS[d.getDay()]` and `SHORT_DATE_MONTHS[d.getMonth()]` with `d.getDate()` for the day number. L52–L54 catches any unexpected error (unlikely after L50) and returns `''`.
  - **L57–L59:** JSDoc comment describing `formatRelativeNewsTime` as producing a "Compact trading-wire relative timestamp" with examples: "Just now", "4m ago", "2h ago", "Yesterday", "Dec 4".
  - **L60–L78:** `formatRelativeNewsTime(timestampMs: number, nowMs: number = Date.now()): string` function. L61 guards against invalid/non-positive timestamps. L62 computes `diffMs` as `Math.max(0, nowMs - timestampMs)` to handle clock skew. L63 converts to seconds. L64: returns "Just now" if under 60 seconds. L65–L66: returns "Xm ago" for under 60 minutes. L67–L68: returns "Xh ago" for under 24 hours. L69–L70: returns "Yesterday" for exactly 1 day. L71: returns "Xd ago" for 2–6 days. L72–L77: for 7+ days, falls back to "Mon D" format (e.g., "Dec 4") using `SHORT_DATE_MONTHS`, with a try-catch fallback to `formatNewsTime` if something unexpected occurs. The cascading `if` structure ensures exactly one return path executes.
  - **L80–L82:** JSDoc comment for `estimateNewsReadMinutes`: "Estimates article read time in minutes from plain-text body word count."
  - **L83–L88:** `estimateNewsReadMinutes(body: string): number` function. L84 trims the body with nullish coalescing (`(body || '').trim()`). L85 returns `1` for empty content (minimum viable read time). L86 splits on whitespace to count words. L87 computes `Math.round(words / 210)` (assuming ~210 WPM reading speed), clamped between 1 and 20 via `Math.max(1, Math.min(20, ...))`. The constant `210` is a reasonable WPM for financial news reading speed.
  - **L90–L92:** JSDoc for `getNewsSourceMonogram`: "Builds a clean 1-2 character uppercase monogram for publisher avatar badges."
  - **L93–L101:** `getNewsSourceMonogram(source: string): string`. L94 sanitizes the source string by trimming and replacing non-alphanumeric/non-space characters with spaces (regex `/[^a-zA-Z0-9\s]/g`). L95 returns fallback "MW" (likely "Market Wire") when input is empty after cleaning. L96 splits into parts on whitespace, filtering empty strings. L97–L98: if 2+ words exist, takes the first character of the first two words (e.g., "Reuters News" → "RN"). L100: for single-word sources, takes the first 2 characters of the cleaned string. The `.toUpperCase()` ensures consistent casing.
  - **L103–L111:** `capitalizeNewsLabel(value: string): string`. Converts snake_case, kebab-case, or space-separated strings to Title Case (e.g., "earnings_report" → "Earnings Report"). L104 trims with nullish guard. L105 returns `''` for empty input. L106–L110 splits on `_`, `-`, or whitespace, filters empty segments, maps each word to capitalize-first-char + rest-lowercase (note: only first char is uppercased, rest is kept as-is via `slice(1)`, not lowercased), then joins with spaces.
  - **L113–L117:** JSDoc for `resolveNewsSourceLabel`: Documents that it resolves publisher display name from `source` field, falls back to hostname of `url`, and returns `''` (never invents a hardcoded label). This is a data integrity constraint—no fabrication of publisher identity.
  - **L118–L128:** `resolveNewsSourceLabel(source: string, url?: string): string`. L119 trims `source` with nullish guard. L120 returns `cleanSource` if non-empty. L121 returns `''` if no URL provided. L122–L127: wraps URL parsing in try-catch; L123 parses the URL, L124 extracts hostname and strips leading "www." prefix (case-insensitive regex). L126 returns `''` on parse failure. This function enforces the contract that publisher labels come only from live backend data.
  - **L130–L134:** JSDoc for `deriveNewsCategoryFilters`: "Dynamically derives category filter options from the live backend news items. Starts with `All` and includes every non-empty backend category sorted by live frequency descending (with alphabetical tie-breaker)." This enables a data-driven filter UI that adapts to whatever categories the backend provides.
  - **L135–L154:** `deriveNewsCategoryFilters(items: readonly NewsItem[]): NewsCategoryOption[]`. L138 creates a `Map<string, number>` for category frequency counts. L139–L143 iterates items, lowercases and trims each category slug, skips empty or "all" categories, and increments the frequency map. L145–L151 converts the map to an array, sorts by frequency descending then alphabetically (tie-breaker via `localeCompare`), and maps entries to `NewsCategoryOption` objects with `value`, `label` (via `capitalizeNewsLabel`), and `count`. L153 prepends the "All" option with `items.length` as its count. The `readonly NewsItem[]` parameter signals no mutation of the input.
  - **L156–L158:** `sortNewsNewestFirst(items: readonly NewsItem[]): NewsItem[]`. Creates a shallow copy via `.slice()` then sorts by `publishedAt` descending (newest first). The `.slice()` is critical to avoid mutating the `readonly` input array.
  - **L160–L163:** JSDoc for `filterNewsByScopeAndCategory`: Documents Stage 1 filtering with scope and category, and the fallback behavior when scope is 'symbol' on a non-pair symbol (e.g., `US30` → `[]` falls back to all items because `symbolCurrencies.length === 0`).
  - **L164–L184:** `filterNewsByScopeAndCategory(items: readonly NewsItem[], scope: ScopeFilter, category: CategoryFilter, selectedSymbol: string | null | undefined): NewsItem[]`. L170 derives currency pairs from the selected symbol via `deriveSymbolCurrencies`. L171–L183 filters items: L172–L174 returns `false` if category is not "all" and doesn't match the item's category. L175–L181 returns `false` if scope is "symbol", `symbolCurrencies` is non-empty, and the item's currency is not in the derived currencies. L182 returns `true` otherwise (item passes all filters). The condition at L177 (`symbolCurrencies.length > 0`) means non-pair symbols like `US30` (which produce an empty currency array) bypass currency filtering entirely, showing all items—this is the documented fallback behavior.
  - **L186–L188:** JSDoc for `computeNewsSummaryCounts`: "Computes summary bar counts from Stage 1 (`scopedCategoryItems`), BEFORE the View subtab filter." This clarifies that summary counts reflect the scoped+category-filtered set, not the view-filtered set, enabling traders to see "5 unread" even when viewing the "Important" subtab.
  - **L189–L201:** `computeNewsSummaryCounts(scopedCategoryItems: readonly NewsItem[], readIds: ReadonlySet<string>): { unreadCount: number; importantCount: number }`. L193–L194 initializes counters. L195–L199 iterates items using index-based loop (performance-conscious for large lists). L197 checks `!readIds.has(String(item.id))` for unread count—note the `String()` coercion ensures type safety if `id` is numeric. L198 checks `item.priority >= 1` for important count. L200 returns the result object.
  - **L203–L205:** JSDoc for `filterNewsByView`: "Stage 2 filter: applies View subtab (`all` | `unread` | `important`) on top of Stage 1 items."
  - **L206–L216:** `filterNewsByView(scopedCategoryItems: readonly NewsItem[], viewFilter: NewsViewFilter, readIds: ReadonlySet<string>): NewsItem[]`. L211 returns a shallow copy for "all" view. L212–L213 filters to unread items only. L215 filters to important items only (`priority >= 1`). The three-way branch covers all possible `NewsViewFilter` values.
  - **L218–L220:** JSDoc for `toggleNewsViewFilter`: "Tapping an already-active `Unread` or `Important` subtab toggles back to `All`." This is a UX toggle pattern common in mobile tab interfaces.
  - **L221–L229:** `toggleNewsViewFilter(current: NewsViewFilter, tapped: NewsViewFilter): NewsViewFilter`. L225–L227: if tapped is not "all" and equals the current filter, returns "all" (toggle off). L228: otherwise returns the tapped value (toggle on or switch between subtabs). This prevents accidental double-tap from leaving a filter stuck.
  - **L231–L250:** `resolveNewsStateMessage(params: {...}): string | null`. Takes a destructured params object with `loaded`, `loading`, `errorKind`, `totalItemsCount`, `visibleItemsCount`. L239: returns loading message if not loaded but loading. L240–L242: returns "unavailable" message if loaded with unavailable error and zero items. L243–L245: returns "failed" message if loaded with failed error and zero items. L246–L248: returns "empty" message if loaded with zero visible items (no error, just no results). L249: returns `null` if no state message applies (normal state with items visible). The priority ordering ensures loading takes precedence over error states.
  - **L252–L258:** `resolveNewsBannerMessage(errorKind: NewsErrorKind | null, totalItemsCount: number): string | null`. Returns `null` if no error or no items (no banner needed). L257: maps "unavailable" error to `NEWS_UNAVAILABLE_MESSAGE`, otherwise maps to `NEWS_FAILED_MESSAGE`. This is a simpler variant for persistent banner display (as opposed to the full-screen state message).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file contains no HTTP calls, WebSocket connections, or backend URL references. It operates purely on already-fetched data structures (`NewsItem[]`, `ReadonlySet<string>`). The implicit contract is that `NewsItem` objects have fields: `id` (stringifiable), `category` (string), `currency` (string), `publishedAt` (number/timestamp), and `priority` (number ≥ 0).

- **Strengths:**
  - **L16–L24:** Pre-instantiated `Intl.DateTimeFormat` avoids per-render allocation, a meaningful optimization for React Native list rendering where formatter creation can be expensive.
  - **L41–L42:** `as const` assertions on month/weekday arrays provide compile-time type narrowing and prevent accidental mutation.
  - **L60–L78:** Well-structured cascading time thresholds ("Just now" → "Xm ago" → "Xh ago" → "Yesterday" → "Xd ago" → "Mon D") follow industry-standard relative time formatting patterns.
  - **L83–L88:** Read time estimation with clamped range (1–20 minutes) prevents absurd values for very short or very long articles.
  - **L118–L128:** Publisher label resolution enforces data integrity by never fabricating labels—falls back to URL hostname or empty string, maintaining transparency.
  - **L156–L158:** `.slice()` before `.sort()` preserves immutability of the input array, respecting the `readonly` type annotation.
  - **L189–L201:** Separation of summary count computation from view filtering enables correct UX where "unread" badges reflect total unread regardless of active subtab.
  - **L231–L250:** The params object pattern for `resolveNewsStateMessage` makes the function's contract self-documenting and testable with named parameters.

- **Issues, Bugs & Risks:**
  - **L109:** `capitalizeNewsLabel` only uppercases the first character of each word but does NOT lowercase the remaining characters. If the input is `"eCP_earnings"`, the result would be `"ECP Earnings"` — the second "C" in "eCP" would not be uppercased because only `charAt(0)` is uppercased and `slice(1)` preserves the original case. This may be intentional for mixed-case inputs but could produce inconsistent results for mixed-case category slugs.
  - **L140:** The category slug is lowercased via `.toLowerCase()` at L140, but L149 applies `capitalizeNewsLabel` to the lowercased value. This means the display label will be Title Case of the lowercased slug (e.g., "earnings" → "Earnings"), losing the original casing from the backend. If backend categories have meaningful casing (e.g., "eCLIP"), this would be lost.
  - **L197:** `String(item.id)` coercion suggests `id` might be a number in some backend payloads but a string in others. This type inconsistency could mask bugs if `readIds` contains string representations while `id` is already a string, or vice versa—the `String()` wrapper normalizes this but hides the type mismatch.
  - **L231–L250:** The `resolveNewsStateMessage` function has no handling for the case where `loaded === true`, `loading === true`, and `errorKind === 'unavailable'` simultaneously—this shouldn't happen in well-managed state but could occur during race conditions in async state updates.
  - **L47:** `formatNewsEditionDate` defaults to `Date.now()` which is non-deterministic in tests. While the parameter allows injection, the default makes unit testing require explicit mock time passing if the caller forgets to pass `nowMs`.
  - **L95:** The fallback monogram `'MW'` (presumably "Market Wire") is a hardcoded string that could be confusing if the app branding changes or if this is used in a white-label context.

- **Recommended Changes & Improvements:**
  - **L109:** Consider using `.toLowerCase()` on the rest of each word to ensure consistent output, or document that the function preserves internal casing intentionally. If mixed-case backend slugs are expected, add a test case for inputs like `"eCP_fallback"`.
  - **L140–L149:** If backend categories can have meaningful casing (e.g., "API v2"), consider preserving the original category string as the label and only using the lowercased version for deduplication/matching. Add a comment explaining the casing strategy.
  - **L197:** Add a type assertion or comment documenting that `NewsItem.id` is expected to be a number that must be stringified for `Set` lookup, or ensure the type system enforces consistency upstream.
  - **L95:** Consider making the fallback monogram configurable via a constant or parameter, especially if the app supports white-labeling or rebranding.
  - **General:** Add comprehensive unit tests for edge cases: empty arrays, single-item arrays, items with missing/null categories, extreme timestamps (year 0, year 9999), and `null`/`undefined` inputs to all exported functions.
  - **L231–L250:** Consider adding an explicit guard for contradictory state (e.g., `loaded && loading`) and logging a warning if this impossible state is encountered, aiding debugging of state management bugs.


---
<!-- chunk:m16-c015 in=9206 out=5114 verified=true -->

## `src/features/news/newsMarketChart.ts` (Lines 1–637 of 637)

- **Purpose:** This file implements a live broker instrument and OHLC candle resolver for market news charts in the RTX5 mobile trading terminal. It dynamically matches news article headlines to real broker instruments (zero hardcoded symbols), fetches historical OHLCV candle data from the backend REST API, computes percentage change for chart rendering, and maintains in-memory caches with TTL-based expiration and deduplication of in-flight requests. It serves as the data layer between the news feed and the chart rendering components.

- **Why We Use It:** This module is the bridge between market news articles and live market charts displayed in the mobile app UI. It exists to ensure charts are rendered exclusively from real broker data (no synthetic/fabricated data), uses aggressive caching (TTL + in-flight dedup) to minimize network requests for frequently-viewed news items, and implements a multi-strategy symbol matching algorithm (exact match → currency-based heuristic scoring → fallback) to map loosely-structured news headlines to specific broker instruments. Consumers are the news article detail screen and news list chart thumbnails.

---

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L11:** Module-level JSDoc comment. Documents the design philosophy: zero hardcoded symbols, zero hardcoded price series, zero synthetic curves. Describes the two key API endpoints used (`GET /api/v2/instruments`, `GET /api/v2/candles/{symbol}`), the v1 fallback path, and the `null` return contract when no match is found. This sets the contract for downstream consumers.

  - **L13–L22:** Import block. Imports `captureActiveBrokerSession` for runtime context resolution (L13), several utilities from `newsService` including `deriveSymbolCurrencies` for splitting currency pair symbols, `isNewsAbortError` for graceful abort handling, `resolveActiveNewsEndpointContext` and `resolveNewsApiRootBaseUrl` for endpoint URL resolution, and the `FetchNewsEndpointContext` type (L14–L20). Imports `NewsItem` type for article data shape (L21). Imports `registerMemoryPressureListener` for memory management integration (L22) — though notably this import is unused in the file.

  - **L24–L31:** `NewsChartCandle` interface. Defines the OHLCV candle shape: `time` (unix seconds), `open`, `high`, `low`, `close`, `volume` — all numeric. This is the canonical candle representation used throughout the chart system.

  - **L33–L38:** `NewsChartSeries` interface. A composite type bundling a `symbol`, an array of `candles` (readonly), a nullable `changePct` percentage change, and an `isPositive` boolean for directional coloring. This is the top-level return type consumed by chart components.

  - **L40–L44:** `NewsBrokerInstrument` interface. Represents a broker's tradeable instrument with `symbol`, optional `marginCurrency`, and optional `profitCurrency`. Used for instrument catalog normalization and matching logic.

  - **L46–L52:** `NewsMarketChartFetchRuntime` interface. A dependency-injection container allowing callers to override `apiRootBaseUrl`, `brokerId`, `accessToken`, `fetchImpl`, and `timeoutMs`. This enables unit testing and multi-environment configuration without modifying module-level state.

  - **L54–L58:** Module-level constants. `NEWS_CHART_CANDLE_LIMIT = 24` (max bars per chart), `NEWS_CHART_REQUEST_TIMEOUT_MS = 10_000` (10s timeout), `INSTRUMENT_CATALOG_TTL_MS = 600s` (10 min cache for instrument lists), `CANDLE_SERIES_TTL_MS = 300s` (5 min cache for candle data), `MAX_CACHED_CANDLE_SERIES = 64` (LRU-style eviction threshold for memory management).

  - **L60–L63:** `TimedCacheEntry<T>` generic interface. Wraps a cached value with a `fetchedAt` timestamp for TTL expiration checking. Used by both the instrument catalog cache and candle series cache.

  - **L65–L68:** Module-level cache maps. `instrumentCatalogCache` stores resolved instrument arrays keyed by `apiRootBaseUrl|brokerId`. `instrumentCatalogInFlight` deduplicates concurrent fetches for the same cache key. `candleSeriesCache` stores chart series keyed by `apiRootBaseUrl|brokerId|SYMBOL`. `candleSeriesInFlight` deduplicates concurrent candle fetches. These are module-level (not component-level), making them shared across all news chart consumers.

  - **L70–L79:** `toPositiveFiniteNumber` utility. Accepts `unknown` input, returns a finite positive number or `null`. Handles both native `number` types and string parsing (e.g., API may return numeric strings). Used for OHLCV field validation where zero/negative values are invalid.

  - **L81–L90:** `toNonNegativeFiniteNumber` utility. Same as above but allows zero (for `volume` field). Returns `0` as default instead of `null` when input is invalid — appropriate for volume where zero is a valid state.

  - **L92–L99:** `normalizeTimestampSec` utility. Converts timestamps in various unit scales (nanoseconds ≥1e17, microseconds ≥1e14, milliseconds ≥1e12, or raw seconds) to seconds. Uses threshold-based detection to handle inconsistent API timestamp formats across v1/v2 endpoints.

  - **L101–L106:** `stripSymbolSuffix` utility. Trims and uppercases a symbol, then extracts only the leading alphanumeric characters (e.g., `"XAU/USD.spot"` → `"XAU"`). Used for base-currency extraction in symbol matching logic.

  - **L108–L157:** `normalizeNewsBrokerInstruments` function. Exported. Normalizes the `/api/v2/instruments` response payload into `NewsBrokerInstrument[]`. Handles multiple possible payload shapes: raw array, or object with `instruments`/`data`/`items` keys (L112–L118). Iterates rows, skips disabled instruments (`enabled === false`, L128), deduplicates by uppercase symbol using a `Set` (L132–L134), and extracts `marginCurrency` from either `margin_currency` or `currency_base` fields, and `profitCurrency` from `currency_profit` or `profit_currency` fields (L136–L147). This multi-field fallback accommodates different backend API versions.

  - **L159–L230:** `normalizeNewsChartCandles` function. Exported. Extracts valid OHLCV candles from payloads. Supports both array-of-arrays format (row[0]–row[5], L189–L196) and object format with flexible field name aliases (`time`/`t`/`timestamp`/`openTime`/`open_time`/`ts`, etc., L199–L208). Uses a `Map<number, NewsChartCandle>` keyed by time to deduplicate candles at the same timestamp (L217). Applies `safeHigh`/`safeLow` correction (L215–L216) to handle malformed data where high < open or low > close. Returns sorted ascending by time, capped at `maxBars` (L227–L229).

  - **L232–L254:** `buildNewsChartSeries` function. Exported. Computes `changePct` from the first candle's open to the last candle's close (L243–L246). Returns `null` if fewer than 2 bars exist (L240). Sets `isPositive` based on `lastClose >= firstOpen` (L252) — note this means a zero-change scenario is considered "positive" (flat = green).

  - **L256–L304:** `extractTitleSymbolCandidates` function. Private. Extracts symbol candidates from news headlines. Three strategies: (1) slash/hyphen pairs like `USD/CAD` → `"USDCAD"` (L278–L282), (2) exchange-prefixed tokens like `OANDA:EURUSD` → `"EURUSD"` (L284–L291), (3) standalone uppercase tokens ≥6 chars like `"EURUSD"` added as pairs, all tokens added to `words` set (L294–L301). Returns both `pairs` (ordered array for priority matching) and `words` (unordered set for counter-currency detection).

  - **L306–L308:** `hasTrailingSuffix` utility. Returns `true` if symbol contains non-alphanumeric characters (e.g., `XAU/USD.spot`). Used in scoring logic to prefer clean canonical symbols over suffixed variants.

  - **L310–L402:** `resolveNewsArticleSymbol` function. Exported. The core matching algorithm. Builds lookup maps `exactByUpper` (uppercase→symbol) and `baseByUpper` (base currency→symbol) from instrument catalog (L331–L344). Priority 1: direct headline mention match against exact or base lookup (L349–L353). Priority 2: `item.currency` matched via a scoring system (L365–L399) — pair match scores 20, meta match scores 8, clean symbol +6, counter-currency in headline +30, USD counter +12, preferred symbol match +18. Returns highest-scoring instrument or `null`.

  - **L404–L425:** `resolveRuntimeContext` function. Private. Resolves the API endpoint context either from explicit runtime parameters (L407–L416) or from the active broker session state (L418–L424). Returns `null` when context is unavailable, which propagates as empty results upstream.

  - **L427–L440:** `buildRequestHeaders` function. Private. Constructs HTTP headers including `Accept: application/json`, optional `X-Broker-ID` header for broker routing, and optional `Authorization: Bearer` header for authentication. These headers are used by all API calls in this module.

  - **L442–L476:** `fetchJsonWithTimeout` function. Private. Generic fetch wrapper with: early return on pre-aborted signal (L449), dual abort mechanism (external signal + timeout, L451–L456), `credentials: 'omit'` for security (L462), `response.ok` check (L465), JSON parsing (L466), graceful error handling that suppresses abort errors (L467–L469), and cleanup in `finally` block (L470–L475). Returns `null` on any failure rather than throwing.

  - **L478–L487:** `trimCandleCacheIfNeeded` function. Private. Implements FIFO eviction when cache exceeds `MAX_CACHED_CANDLE_SERIES` (64 entries). Iterates Map keys in insertion order, deleting oldest entries first until size is within bounds. This is a simple eviction strategy (not LRU) — oldest-inserted entries are removed regardless of access recency.

  - **L489–L538:** `fetchNewsBrokerInstruments` function. Exported. Fetches the instrument catalog with: cache check with TTL (L500–L503), in-flight deduplication (L505–L506), configurable fetch/timeout (L508–L509), URL construction `${apiRootBaseUrl}/api/v2/instruments` (L514), normalization via `normalizeNewsBrokerInstruments` (L520), conditional caching only on non-empty results (L521–L526), and in-flight map cleanup in `.finally()` (L531–L535). The `void` keyword on L531 indicates the `.finally()` side-effect promise is intentionally not awaited.

  - **L540–L557:** `getCachedNewsChartSeries` function. Exported. Synchronous cache read for candle series. Returns `undefined` (not `null`) when cache is unavailable or expired — this three-state return (`undefined` = not cached, `null` = cached but empty, `NewsChartSeries` = valid data) allows callers to distinguish "need to fetch" from "cached as unavailable." Expired entries are eagerly deleted (L553).

  - **L559–L629:** `fetchNewsSymbolCandles` function. Exported. Full candle fetch pipeline: cache check (L573–L576), in-flight dedup (L578–L579), URL-encoded symbol in path (L584), v2 endpoint `${apiRootBaseUrl}/api/v2/candles/${encoded}?timeframe=H1&limit=24` (L588), v1 fallback when v2 returns <2 candles and not aborted (L596–L608) using `${apiRootBaseUrl}/api/v1/candles?symbol=${encoded}&tf=1h&limit=24`, builds series via `buildNewsChartSeries` (L610), conditionally caches result only if not aborted (L611–L617), and trims cache if needed (L616).

  - **L631–L637:** `clearNewsMarketChartCaches` function. Exported. Clears all four module-level Maps (instrument catalog cache, instrument in-flight, candle series cache, candle series in-flight). Documented as used in unit tests to reset state between test cases.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**

  | Endpoint | Method | Parameters | Headers | Notes |
  |----------|--------|------------|---------|-------|
  | `${apiRootBaseUrl}/api/v2/instruments` | GET | None | `Accept: application/json`, optional `X-Broker-ID`, optional `Authorization: Bearer <token>` | Returns instrument array; response can be raw array or `{instruments|data|items: [...]}` |
  | `${apiRootBaseUrl}/api/v2/candles/{symbol}?timeframe=H1&limit=24` | GET | `symbol` (path, URL-encoded), `timeframe=H1`, `limit=24` | Same as above | Returns candle array; response can be raw array or `{candles|data|bars|items: [...]}` |
  | `${apiRootBaseUrl}/api/v1/candles?symbol={symbol}&tf=1h&limit=24` | GET | `symbol` (query, URL-encoded), `tf=1h`, `limit=24` | Same as above | Fallback endpoint when v2 returns empty/few candles |

  - **Timeout:** 10,000ms default (configurable via `runtime.timeoutMs`)
  - **Retry:** None built-in; relies on caller re-invocation
  - **Abort:** Supports `AbortSignal` for cancellation
  - **Response validation:** All responses treated as potentially `null`/malformed; no status code differentiation beyond `response.ok` check
  - **Cache TTLs:** Instruments: 10 minutes, Candles: 5 minutes

---

- **Strengths:**

  1. **Defensive input handling (L70–L99, L162–L230):** All numeric parsing handles both native numbers and string representations, with multiple alias field names for candles, making the normalizer resilient to backend API inconsistencies.
  
  2. **In-flight deduplication (L505–L506, L578–L579):** Prevents duplicate network requests when multiple UI components request the same symbol's data simultaneously — critical for list views with visible chart thumbnails.
  
  3. **Multi-strategy symbol matching (L321–L402):** The scoring system in `resolveNewsArticleSymbol` provides graceful degradation: exact match → heuristic scoring → null, avoiding false positives while maximizing legitimate matches.
  
  4. **V2→V1 fallback chain (L596–L608):** Gracefully handles API version migration by falling back to v1 when v2 returns insufficient data, without breaking existing integrations.
  
  5. **`credentials: 'omit'` (L462):** Correctly avoids sending browser cookies, preventing CSRF and cookie-based session leakage in a mobile context where tokens are used exclusively.
  
  6. **Three-state cache return (L543–L557):** `getCachedNewsChartSeries` returns `undefined` vs `null` vs valid data, allowing callers to distinguish cache misses from cached-negative results.
  
  7. **Memory pressure management (L478–L487):** FIFO eviction prevents unbounded memory growth in long-running mobile sessions.

  8. **Comprehensive abort handling (L442–L476):** Both pre-abort check and post-abort error suppression prevent unnecessary processing and state mutations after component unmount.

---

- **Issues, Bugs & Risks:**

  1. **Unused import (L22):** `registerMemoryPressureListener` is imported but never called in this file. This is dead code that adds bundle size and may indicate a missing integration (the listener should be registered to trigger cache trimming under memory pressure).

  2. **`isPositive` semantics (L252):** `lastClose >= firstOpen` treats zero change as positive (green). This may confuse users — a flat chart would render in the "positive" color. Should likely be `>` for strict positive, or the contract should be explicitly documented.

  3. **FIFO vs LRU eviction (L478–L487):** `trimCandleCacheIfNeeded` uses insertion-order eviction (FIFO), not least-recently-used. Frequently-accessed cached entries may be evicted while stale entries that were recently refreshed survive. The `getCachedNewsChartSeries` on L550 doesn't update recency on access.

  4. **Race condition in cache trimming (L478–L487):** If `trimCandleCacheIfNeeded` is called while an async fetch is in-flight and about to write to the cache, the new entry could be immediately evicted if the cache is at capacity. The interaction between in-flight completion (L612) and trimming (L616) is sequential within the same async task, but multiple concurrent tasks could interleave.

  5. **Negative `changePct` when `firstOpen` is very small (L244):** While the guard checks `firstOpen > 0`, a very small firstOpen (e.g., 0.00001) could produce an astronomically large percentage change, potentially breaking UI rendering. No upper bound cap is applied.

  6. **Regex greediness in `extractTitleSymbolCandidates` (L278):** The regex `/\b([A-Za-z]{3})[\/\-]([A-Za-z]{3})\b/g` requires exactly 3 letters per side. Instruments with 4-letter currency codes (e.g., some crypto like `BTCUSD` which is 6 chars) won't match the slash/hyphen pattern if any component is not exactly 3 characters. However, the standalone token regex at L294 handles 3–10 char tokens, partially mitigating this.

  7. **No error differentiation (L465–L469):** `fetchJsonWithTimeout` returns `null` for all failure modes (404, 500, network error, timeout, JSON parse error). Callers cannot distinguish "no data available" from "authentication expired" or "server error," limiting retry/error-display logic.

  8. **Potential memory leak in in-flight maps (L530–L535, L621–L626):** If the `.finally()` callback encounters an exception before reaching the `delete` call, the in-flight map entry would persist indefinitely. The `void` keyword suppresses unhandled promise rejection warnings but doesn't prevent the leak.

  9. **Symbol encoding in v1 fallback URL (L598):** The symbol is `encodeURIComponent`'d for the v1 query parameter, but if the symbol contains special characters like `/` (e.g., `"XAU/USD"`), the encoding is correct but the resulting URL might behave differently across backends expecting unencoded pairs vs encoded.

  10. **`clearNewsMarketChartCaches` is not atomic (L632–L637):** If called while async operations are in-flight, the in-flight map entries will be cleared but the promises will still resolve and attempt to write to already-cleared caches. This could cause unexpected behavior in test scenarios.

---

- **Recommended Changes & Improvements:**

  1. **Remove unused import (L22):** Either integrate `registerMemoryPressureListener` to automatically trim caches on memory warnings, or remove the import to reduce bundle size.

  2. **Change `isPositive` to strict greater-than (L252):** Use `lastClose > firstOpen` to avoid showing flat/unchanged charts as "positive" (green), which is misleading in financial contexts.

  3. **Implement LRU eviction:** Track access recency by re-inserting entries on cache hits in `getCachedNewsChartSeries`, or use a proper LRU cache implementation.

  4. **Add change percentage bounds (after L245):** Cap `changePct` at a reasonable maximum (e.g., ±999%) to prevent UI overflow from anomalous data points.

  5. **Differentiate error responses (L465–L469):** Return a structured result type (e.g., `{ data: T | null, error?: { code: number, message: string } }`) to allow callers to implement targeted retry logic for 429/5xx vs. permanent failures.

  6. **Add explicit memory pressure integration:** Call `registerMemoryPressureListener` at module initialization to hook into the app's memory management system and trigger `trimCandleCacheIfNeeded()` proactively.

  7. **Add `clearNewsMarketChartCaches` safety:** Before clearing, await or cancel any in-flight requests, or add a generation counter to invalidate stale async completions.

  8. **Document the 4-letter currency code edge case:** Add a comment at L278 explaining that 4-letter codes (e.g., `"AUD"`, `"CAD"` → pairs work, but non-standard 4-char codes in slash format would be missed) and whether this is intentional.

  9. **Consider adding retry with exponential backoff for transient failures:** The current implementation returns `null` on timeout/network errors with no retry. A single retry for 5xx/network errors could improve resilience on mobile networks.


---
<!-- chunk:m16-c016 in=2253 out=2701 verified=true -->

## `src/features/news/newsReadStorage.ts` (Lines 1–99 of 99)

- **Purpose:** This module provides a persistent read-state manager for the Market News feature (`rtx.news.read.v1`). It manages a bounded, capped collection of "read" news item IDs, persisted via a storage adapter (defaulting to `@react-native-async-storage/async-storage`). It exposes functions to load, save, sanitize, and append read IDs, with a maximum cap of 500 entries using FIFO eviction.

- **Why We Use It:** This module abstracts the persistence of which news items a user has already read, enabling the UI to visually distinguish read vs. unread articles. The storage adapter pattern decouples the persistence layer from React Native's AsyncStorage, allowing unit tests to inject mock adapters without evaluating native modules. The `__setNewsReadStorageForTests` escape hatch is a pragmatic pattern for enabling testability in a mobile environment where dependency injection via constructor/parameter is not always feasible for module-level singletons.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L10:** Module-level JSDoc block documenting the contract: read IDs are stored as a JSON array of strings (`String(item.id)`), ordered chronologically (oldest first), and capped at `MAX_READ_IDS = 500` with FIFO eviction via `.slice(-500)`. It explicitly states resilience to storage exceptions and corrupt/non-array JSON, falling back gracefully to in-memory state. This documentation serves as the formal contract for downstream consumers.

  - **L12:** Imports `NEWS_READ_STORAGE_KEY` from `./newsService`. This is the single storage key used for persisting the read-ID array. The dependency on `newsService` creates a tight coupling; if `newsService` refactors, this import must be updated.

  - **L14:** Exports `MAX_READ_IDS = 500` as a constant. This is the upper bound on stored read IDs. Exporting it allows consumers and tests to reference the cap without hardcoding.

  - **L16–L19:** Defines the `NewsStorageAdapter` interface. It requires `getItem(key) => Promise<string | null> | string | null` and `setItem(key, value) => Promise<void> | void`. The union return types allow both sync (mock) and async (real AsyncStorage) adapters. This is a clean abstraction but the union return type means callers must always `await` the result, which works for both cases.

  - **L21:** Declares a module-level `cachedDefaultStorage` variable initialized to `null`. This is the lazy-initialization cache for the default adapter, avoiding eager evaluation of the React Native AsyncStorage module.

  - **L23–L38:** `getDefaultStorageAdapter()` function. Uses lazy initialization pattern (L24: `if (!cachedDefaultStorage)`). L25–L26 contain inline comments explaining the lazy `require` pattern: it allows Node unit tests with an injected adapter to never evaluate React Native modules. The `eslint-disable` comment on L26 suppresses the `@typescript-eslint/no-require-imports` rule. L27 uses `require()` (not `import`) for the dynamic loading of `@react-native-async-storage/async-storage`. L28 casts the module result as `{ default?: NewsStorageAdapter }`. L30 extracts `mod.default`. L31–L35 construct the adapter object wrapping `asyncStorage` with null-safety checks — if `asyncStorage` is `undefined` (e.g., module failed to load), `getItem` returns `Promise.resolve(null)` and `setItem` returns `Promise.resolve()`, preventing crashes. L37 returns the cached instance.

  - **L40:** Declares `testStorageOverride`, a module-level mutable variable for test injection. This is a global mutable state pattern.

  - **L42–L44:** `__setNewsReadStorageForTests(storage)` — a test-only setter using the double-underscore naming convention to signal it's internal/test-only. It directly assigns `testStorageOverride`. The naming convention (`__` prefix) is a soft signal, not a TypeScript enforcement mechanism.

  - **L46–L48:** `resolveStorage(explicit?)` — resolves the active storage adapter using a priority chain: explicit parameter > test override > default lazy-loaded adapter. The `??` operator is used correctly for nullish coalescing, meaning a test can set `testStorageOverride = null` to explicitly fall through to the default.

  - **L50–L62:** `sanitizeReadIdsList(raw: unknown): string[]` — takes an unknown-typed input and returns a sanitized string array. L51: early return `[]` if input is not an array (defensive against corrupt JSON). L52: uses a `Set<string>` for O(1) deduplication checks. L53: accumulates results in an `ordered` array. L54–L59: iterates the raw array, skips non-string values and empty strings (L56), skips duplicates via the `seen` set (L57), adds unique strings to both `seen` and `ordered` (L58–L59). L61: applies `.slice(-MAX_READ_IDS)` for FIFO capping — this takes the *last* 500 elements, preserving the most recent entries.

  - **L64–L75:** `appendReadId(currentOrder: readonly string[], id: number | string): string[]` — a pure function that appends a new read ID. L68: JSDoc states it returns the original array reference if `idKey` is already present. L69: coerces `id` to string via `String(id)`. L70: early return of `currentOrder as string[]` if `key` is falsy (empty string) or already present. The cast `as string[]` is safe because `readonly string[]` is assignable to `string[]` at runtime, though TypeScript strict mode might flag it — this is a type assertion that suppresses the readonly-to-mutable check. L73: creates a new array by spreading `currentOrder` and appending `key`. L74: if the result exceeds `MAX_READ_IDS`, trims from the front using `.slice(-MAX_READ_IDS)`, implementing FIFO eviction.

  - **L77–L86:** `loadReadIds(storage?)` — async function. L79: resolves the storage adapter and calls `getItem(NEWS_READ_STORAGE_KEY)`. L80: returns `[]` if `raw` is falsy (no data stored). L81: parses JSON, typed as `unknown` for safety. L82: delegates to `sanitizeReadIdsList` for validation. L83–L85: catch block silently returns `[]` — this handles corrupt JSON, storage unavailability, and any other error without crashing the app.

  - **L88–L98:** `saveReadIds(ids, storage?)` — async function. L93: sanitizes the input via `sanitizeReadIdsList` before persisting (defensive: ensures the stored data is always valid). L94: serializes the capped array as JSON and writes it via `setItem`. L95–L97: catch block with an inline comment explaining that storage may be unavailable or full, and read state gracefully stays in memory for the session. The error is silently swallowed — no logging, no telemetry.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module is purely a local persistence layer. The storage key `NEWS_READ_STORAGE_KEY` is imported from `newsService` but the actual key value is not visible here.

- **Strengths:**
  - **L50–L62:** `sanitizeReadIdsList` is robust against malformed data — it handles non-array input, non-string elements, empty strings, and duplicates with proper deduplication.
  - **L77–L86, L88–L98:** Both `loadReadIds` and `saveReadIds` wrap all storage operations in try/catch blocks, preventing app crashes from storage failures (L83–L85, L95–L97).
  - **L23–L38:** Lazy-loading pattern with null-safety fallbacks (L32, L34) prevents crashes if AsyncStorage fails to load in non-RN environments.
  - **L14, L61, L74:** The `MAX_READ_IDS` cap is consistently enforced in both the sanitization path and the append path, providing defense-in-depth against unbounded growth.
  - **L64–L75:** `appendReadId` is a pure function with no side effects, making it trivially testable.

- **Issues, Bugs & Risks:**
  - **L40, L42–L44:** `testStorageOverride` is global mutable module-level state. If tests run in parallel or don't properly reset this value (no `__resetNewsReadStorageForTests` is provided), state leaks between tests. There is no lifecycle hook or `beforeEach` enforcement.
  - **L70:** The check `if (!key || currentOrder.includes(key))` — `currentOrder.includes(key)` is O(n) for a linear scan. With up to 500 elements, this is acceptable but not optimal. A `Set`-based approach would be O(1) but would break the readonly array contract.
  - **L71:** The cast `return currentOrder as string[]` bypasses TypeScript's readonly enforcement. While functionally correct, it could mask bugs if callers mutate the returned array expecting it to be a fresh copy.
  - **L83–L85, L95–L97:** Silent error swallowing with no logging or telemetry. In production, a storage failure (e.g., disk full, AsyncStorage corruption) would be invisible to monitoring/debugging. At minimum, a `console.warn` or telemetry event would aid diagnostics.
  - **L27–L29:** The `require()` call with the type assertion `as { default?: NewsStorageAdapter }` assumes the AsyncStorage module's export shape. If the library changes its export structure (e.g., named export instead of default), this will silently produce `undefined` for `asyncStorage` and degrade to no-op storage without any warning.
  - **L93–L94:** `saveReadIds` calls `sanitizeReadIdsList` which re-deduplicates and re-caps the array on every save. If the caller already maintains a sanitized array (e.g., after `appendReadId`), this is redundant work, though harmless.
  - **General:** The module uses module-level mutable state (`cachedDefaultStorage`, `testStorageOverride`) which is a singleton pattern. This works in a single-instance mobile app but would be problematic in server-side rendering (SSR) or multi-tenant scenarios where module state persists across requests.

- **Recommended Changes & Improvements:**
  1. **Add a test reset function:** Provide `__resetNewsReadStorageForTests()` that sets `testStorageOverride = null` and `cachedDefaultStorage = null` to ensure clean state between tests (addresses L40 leak risk).
  2. **Add telemetry/logging on storage failures:** In the catch blocks at L83–L85 and L95–L97, add at minimum a `console.warn` or integration with the app's telemetry system to surface storage failures in production monitoring.
  3. **Consider using a `Set` for deduplication in `appendReadId`:** While `includes()` on 500 items is acceptable, if the cap increases or the function is called frequently, converting `currentOrder` to a `Set` internally for the membership check would improve performance.
  4. **Add a versioning/migration strategy for the storage key:** If `NEWS_READ_STORAGE_KEY` changes in future versions, there's no migration path for existing users' read state. Consider a versioned key or a migration helper.
  5. **Document the threading/concurrency model:** If `loadReadIds` and `saveReadIds` can be called concurrently (e.g., from different React components), there's a potential race condition where a save overwrites a concurrent load's result. Consider documenting whether callers must serialize access or if the module should use a mutex/queue internally.


---
<!-- chunk:m16-c017 in=8876 out=3791 verified=true -->

## `src/features/news/NewsScreen.tsx` (Lines 1–650 of 988)
- **Purpose:** This file implements the `NewsScreen` and its inner component `NewsScreenInner` for the RTX5 mobile trading terminal. It presents a market news feed with Google News-inspired editorial design, featuring responsive layouts for phone (< 768px) and tablet (≥ 768px) form factors. It supports view tabs (All/Unread/Important), topic chips, article reading via a distraction-free reader sheet, and tablet master-detail layout with a sticky grid header and docked article panel.
- **Why We Use It:** This screen provides traders with real-time market news alongside trading data. It uses memoization, stable refs, and animation patterns to deliver a responsive, performant list experience. The component integrates with sidebar hosting, hardware back handling, theme switching, and a deferred route mount lifecycle for smooth navigation transitions.

---

- **L1–18:** File-level JSDoc comment block describing the component's responsive design philosophy (Google News Material 3 editorial craft), layout breakdown for phone vs. tablet, and a critical **SECURITY INVARIANT**: the component must never render embedded browsers, HTML engines, or clickable external URLs from RSS feeds. This is a deliberate security measure to prevent XSS or phishing via injected news content.

- **L20–77:** Import block. Expo vector icons (`Ionicons`), React Navigation focus detection (`useIsFocused`), Expo Router params, React hooks (`memo`, `useCallback`, `useContext`, `useEffect`, `useMemo`, `useRef`), React Native core components (`ActivityIndicator`, `Animated`, `BackHandler`, `Easing`, `FlatList`, `Platform`, `RefreshControl`, `StyleSheet`, `Text`, `useWindowDimensions`, `View`, `ListRenderItemInfo`), safe area insets, custom hooks (`useNextFrameValue`, `useTranslation`), theme state (`useActiveOrDeferredThemeMode`, `useIsDarkTheme`), UI state (`useUIState`), sidebar infrastructure (`SidebarHostedDestinationContext`, `hideSidebarDestination`, `sidebarDestinationController`, `openSidebarDrawerImmediately`, `scheduleAfterSidebarOpenVisual`), typography tokens, utility (`safeRouterBack`), and news-specific sub-components (`NewsArticleReader`, `NewsListItem`, `NewsSummaryBar`, `NewsToolbar`), news theme palette, types, feed hook (`useNewsFeed`, `formatNewsEditionDate`, `NEWS_DISABLED_MESSAGE`), and chart integration (`useNewsMarketCharts`).

- **L79–82:** Constants. `NEWS_BODY_PREWARM_DELAY_MS = 0` — no delay before rendering body content (immediate). `TABLET_BREAKPOINT_PX = 768` — standard tablet threshold. `NARROW_PHONE_BREAKPOINT_PX = 380` — very small phone detection for layout adjustments. `SKELETON_ROW_KEYS` — stable keys for 3 skeleton placeholder rows during loading.

- **L84–86:** `NewsScreenInnerProps` interface. Single prop `isScreenFocused: boolean` used to control deferred theme computation and route body readiness.

- **L88–90:** `NewsScreenInner` is exported as a `memo`-wrapped functional component. The `memo` boundary prevents re-renders when parent re-renders but props haven't changed.

- **L91–95:** `hostedInSidebar` — reads whether this screen is hosted inside a sidebar drawer via React context. `routeBodyReady` — uses `useRetainedRouteContentReady` with the focus flag and zero prewarm delay to determine if the route content should be rendered (deferred mount pattern).

- **L96–98:** `useWindowDimensions()` for responsive breakpoint detection. `useSafeAreaInsets()` for notch/status bar handling. `useTranslation()` for i18n string lookup.

- **L100–103:** Theme handling. `isDark` from `useIsDarkTheme()`. `deferredThemeMode` uses `useActiveOrDeferredThemeMode` with threshold 640 — when the screen is not focused, theme changes are deferred to avoid expensive re-renders in background screens. `effectiveIsDark` combines the focused/deferred logic. `palette` is memoized from `getNewsPalette(effectiveIsDark)`.

- **L105:** `hideActionSheet` extracted from global `useUIState` store — used to dismiss any active action sheet when opening menu or navigating.

- **L107–108:** Responsive breakpoint booleans: `isTablet` (width ≥ 768) and `isNarrowPhone` (width < 380) for conditional layout rendering.

- **L110–116:** `feed` — the core news feed hook activated by screen focus. Provides items, read state, selection state, error states, refresh, filters, and more. `marketCharts` — optional market chart data linked to selected news items, conditionally enabled when `feed.enabled` is true, uses `feed.items` and `feed.selectedSymbol`.

- **L118–122:** Refs for `selectedIdRef` and `closeReaderRef`. These are updated on every render (`selectedIdRef.current = feed.selectedId`) to provide stable ref access inside `useEffect` and `useCallback` closures that capture initial values. This is a standard React pattern to avoid stale closures in back-handler registration.

- **L124–142:** Animated spin effect for the refresh icon. `headerSpinAnim` is an `Animated.Value` that loops from 0→1 over 850ms with linear easing and native driver when `feed.loading` is true. When loading stops, animation is stopped and value reset to 0. The cleanup function stops the loop to prevent memory leaks.

- **L144–147:** `headerSpinRotate` — interpolated rotation from 0deg to 360deg, used to rotate the refresh icon during loading.

- **L149–170:** Hardware back button handling. When `isScreenFocused`, registers two back handlers: one via `sidebarDestinationController.registerBackHandler('news', ...)` for sidebar-hosted back behavior, and one via `BackHandler.addEventListener('hardwareBackPress', ...)`. Both check `selectedIdRef.current !== null` to close the article reader before allowing screen exit. Returns `true` if handled (consumed), `false` otherwise (propagate). Cleanup unregisters both handlers.

- **L172–177:** Route parameters from `useLocalSearchParams<{ source?: string }>()`. `hostSnapshot` from the sidebar destination controller. `openedFromSidebar` — computed boolean checking three conditions: context `hostedInSidebar`, route param `source === 'sidebar'`, or active destination is 'news' with sidebar source.

- **L179–182:** `handleOpenMenu` callback — opens sidebar drawer immediately and schedules action sheet hiding after the sidebar open visual animation completes.

- **L184–193:** `handleBack` callback — prioritized back logic: (1) if article reader is open, close it; (2) if sidebar destination is visible, hide it; (3) otherwise navigate back to settings screen. The empty dependency array `[]` is intentional since all mutable values are accessed via refs (`selectedIdRef`, `closeReaderRef`).

- **L195–197:** `handlePullRefresh` — triggers `feed.refresh(true)` (pull-to-refresh mode) for pull-down gesture refresh.

- **L199–201:** `handleToolbarRefresh` — triggers `feed.refresh(false)` (toolbar button refresh) for explicit refresh button taps.

- **L203–209:** `handleResetFilters` — resets scope to 'all', category to 'all', and conditionally resets view tab to 'all' if not already 'all'. Used when user wants to clear all active filters.

- **L211–212:** `hasActiveFilters` — boolean indicating whether any non-default filters are active (scope, category, or viewFilter differ from 'all').

- **L214:** `keyExtractor` — stable callback extracting item `id` as string for `FlatList` key management.

- **L216–230:** `renderNewsRow` — memoized render function for each news item. Passes item data, index, tablet mode, unread status (checked via `feed.readIds` Set), selection state, palette, optional chart series from `marketCharts.seriesByItemId`, and press handler. The dependency array includes all feed/chart/palette values that affect rendering.

- **L232:** `editionDate` — memoized formatted date string for the masthead.

- **L234–242:** `mastheadSubtitle` — conditional subtitle text based on feed state: "Paused in Options" when disabled, "Reconnecting to wire" on error, "Syncing" when initially loading, edition date + "Live wire" when loaded, or "Live market wire" as default.

- **L244–262:** `sectionHeading` — memoized section header text that dynamically reflects the current filter state. Logic: "Unread briefing" for unread filter, "Key market alerts" for important filter, "{symbol} · {category}" for symbol+category, "{category} headlines" for category-only, "{symbol} coverage" for symbol-only, "Top stories" as default.

- **L264–279:** `renderPhoneSectionHeader` — renders the "Top stories" / "Unread briefing" section header row above the news list on phone layouts only. Shows heading title and story count (singular/plural). Returns `null` on tablet or when no visible items.

- **L282–359:** `renderHeader` — the editorial masthead header. Contains: (1) conditional back/menu button based on `openedFromSidebar` (menu icon when in sidebar, back arrow otherwise), both with accessibility labels; (2) title column with "Market News" title and dynamic subtitle; (3) refresh button (phone only, not when feed disabled) with animated spin during loading, disabled state during loading, and pressed background feedback. Uses `hitSlop={12}` for touch target expansion and `activateOnTouchStart` for Android, `activateOnPressIn` for iOS.

- **L361–419:** `renderTabletTableHeader` — sticky table header for tablet layout with four columns: SUBJECT, SOURCE, CATEGORY, TIME. Each column is a `View` with border-right dividers (except last column). Styled with `tabletHeaderText` and muted color.

- **L422–467:** `renderLoadingSkeleton` — skeleton loading state mirroring the Google News layout. Contains: (1) syncing header row with `ActivityIndicator` and message text (testID: `news-state-message`); (2) hero lead story skeleton block with cover, publisher, title-wide, title-mid placeholders; (3) divider; (4) 3 asymmetric row skeletons from `SKELETON_ROW_KEYS`, each with left column (publisher-sm, line-wide, line-short) and right thumbnail. All skeleton blocks are marked `accessible={false}` for screen reader exclusion.

- **L469–565:** `renderStateView` — renders different state views based on feed condition: (1) initial loading → skeleton loader; (2) error states (`unavailable`/`failed`) → offline icon, "Unable to load stories", retry button; (3) filtered empty → funnel icon, "No matching stories", reset filters button; (4) default empty → newspaper icon, "No stories yet". Error state shows primary action button ("Try again"), filtered empty shows secondary button ("Show all stories"). Uses testIDs for E2E testing.

- **L567–574:** Early return when `!routeBodyReady` — renders a minimal screen with header and empty flex container, preventing premature content rendering before the deferred mount lifecycle completes.

- **L576–607:** Early return when `!feed.enabled` — renders a "Market News is paused" state with notifications-off icon, disabled message from `NEWS_DISABLED_MESSAGE`, and testID `news-disabled-message` for testing.

- **L609–650:** Main return path (feed enabled, route ready). Renders: (1) `Screen` with `noBottomInset`; (2) `renderHeader()`; (3) `NewsToolbar` with extensive props (palette, responsive flags, filters, counts, handlers); (4) body region with conditional tablet class; (5) master pane with conditional tablet table header; (6) conditional state message or `FlatList` with `feed.visibleItems`, `keyExtractor`, and `renderNewsRow`. The file ends at line 650 mid-expression (the `FlatList` is not closed), indicating this is a partial slice.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. All network calls are abstracted behind `useNewsFeed` hook.

- **Strengths:**
  - **L79–82:** Well-organized constants with clear naming and semantic values.
  - **L118–122:** Proper use of refs to avoid stale closure bugs in back handlers — a common React Native pitfall correctly addressed.
  - **L149–170:** Robust hardware back handling with both sidebar controller registration and native BackHandler, with proper cleanup in the effect return.
  - **L214:** Stable `keyExtractor` with empty deps array prevents unnecessary FlatList re-renders.
  - **L216–230:** Comprehensive memoization of `renderNewsRow` with all necessary dependencies listed.
  - **L438–465:** Accessibility-conscious skeleton loader with `accessible={false}` on placeholder blocks to prevent screen reader noise.
  - **L469–565:** Clear state machine for empty/error states with appropriate icons and actionable buttons.
  - **L15–18:** Security invariant documented inline, preventing XSS from news content.

- **Issues, Bugs & Risks:**
  - **L193:** `handleBack` has an empty dependency array `[]` but references `hideSidebarDestination()` and `safeRouterBack` — these are module-level imports so this is intentional, but if the function is ever refactored to use state values directly, it could break silently.
  - **L196–201:** `handlePullRefresh` and `handleToolbarRefresh` depend on `feed` object — since `feed` is likely a new object reference on every render (if `useNewsFeed` returns a new object), these callbacks will be recreated on every render, potentially defeating memoization. This depends on whether `useNewsFeed` returns stable references.
  - **L204–208:** `handleResetFilters` calls `feed.setScope('all')`, `feed.setCategory('all')`, and conditionally `feed.selectViewTab('all')` — but the condition `feed.viewFilter !== 'all'` is checked against the current render's value, which may be stale if multiple state updates batch.
  - **L225:** `marketCharts.seriesByItemId.get(item.id)` — if `seriesByItemId` is a Map and `item.id` is a number, the `.get()` call may silently return `undefined` if keys are stored as strings elsewhere. Type safety depends on the contract.
  - **L234–242:** `mastheadSubtitle` is computed outside `useMemo` — it's recalculated every render. While cheap, it could benefit from memoization if the expression grows.
  - **L282–359:** `renderHeader` is defined as a plain function (not `useCallback`-wrapped), so it's recreated every render. This is acceptable for `renderHeader()` being called in the render body, but could cause issues if passed as a prop.

- **Recommended Changes & Improvements:**
  1. **L234–242:** Wrap `mastheadSubtitle` in `useMemo` with dependencies `[feed.enabled, feed.errorKind, feed.loading, feed.loaded, editionDate]` for consistency with other memoized computed values.
  2. **L196–201:** Ensure `useNewsFeed` returns stable function references (e.g., `refresh` wrapped in `useCallback` inside the hook) to prevent `handlePullRefresh`/`handleToolbarRefresh` from being recreated on every parent render.
  3. **L282:** Consider wrapping `renderHeader` in `useCallback` or extracting to a separate component if it's ever shared or passed as a prop, to avoid unnecessary re-creation.
  4. **L150–170:** The dual registration of back handlers (sidebar controller + native BackHandler) could potentially conflict on Android. Consider documenting the expected interaction or using only one registration path depending on platform.
  5. **General:** The file is 988 lines total; this slice covers lines 1–650. The remaining ~338 lines likely contain the rest of the FlatList configuration, RefreshControl, article reader panel, tablet detail pane, and StyleSheet definitions.


---
<!-- chunk:m16-c018 in=4753 out=1592 verified=true -->

## `src/features/news/NewsScreen.tsx` (Lines 651–988 of 988)
- **Purpose:** This file slice represents the final segment (lines 651–988) of the `NewsScreen.tsx` component for the RTX5 Mobile App. It contains the layout structure for the news feed list and article reader, conditional rendering for phone vs. tablet layouts, the outer `NewsScreen` wrapper component, and the complete `StyleSheet.create` definitions for the entire screen and its sub-components.
- **Why We Use It:** This code implements the primary News and Market Updates feature for the mobile trading terminal. It uses a memoized inner component (`NewsScreenInner`) to prevent unnecessary re-renders of the heavy list and skeleton loaders, wrapping it in a state-focused outer component (`NewsScreen`) to defer state updates until the next animation frame. The styles use responsive design patterns, adapting the layout between a mobile "phone" stack view and a "tablet" split-pane master-detail view.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–652:** The `FlatList` component defines its `ListHeaderComponent` as `renderPhoneSectionHeader` and applies the base `styles.flex` layout.
  - **L653–660:** `contentContainerStyle` uses a conditional spread for tablet vs. phone layouts, adding dynamic bottom padding `Math.max(insets.bottom, 12) + 12` to account for safe area insets.
  - **L661–668:** `FlatList` performance and interaction configurations: `keyboardShouldPersistTaps="always"` ensures list scrolling while keyboards are active, `initialNumToRender={14}` preloads enough rows to cover most screens, `removeClippedSubviews` is enabled specifically for Android to reclaim memory.
  - **L669–677:** `refreshControl` renders a `RefreshControl` with `tintColor` and `colors` set to `palette.accentBrand` for visual consistency with the app's theme.
  - **L678–679:** The closing tag for the `FlatList` component and the parent `<View>` container.
  - **L681–691:** Tablet layout: When `isTablet && feed.selectedItem`, a `NewsArticleReader` is rendered with `mode="docked"`. It maps chart data from `marketCharts.seriesByItemId` and provides an `onClose` handler via `feed.closeReader`.
  - **L694–705:** Phone layout: When `!isTablet && feed.selectedItem`, a `NewsArticleReader` renders with `mode="modal"` and includes `bottomInset={insets.bottom}` for safe area handling.
  - **L707–717:** A tablet-only `NewsSummaryBar` is rendered conditionally, displaying metrics like `unreadCount` and `importantCount`.
  - **L718–720:** Closing tag for the main `<Screen>` component and the `React.memo` wrapper for `NewsScreenInner`.
  - **L722–726:** The exported `NewsScreen` component uses `useIsFocused()` and `useNextFrameValue()` to create `deferredScreenFocused`, preventing expensive layout recalculations during navigation transitions.
  - **L728:** `export const NewsTab = NewsScreen;` provides an alias for use in tab navigation configurations.
  - **L730–740:** `styles.header` and `styles.headerIconBtn` define a 40x40 circular button (`borderRadius: 20`) for navigation actions.
  - **L741–767:** `styles.headerTitleCol` and related styles use `TYPE.screenTitle` and `TEXT_METRICS` for consistent typography.
  - **L768–789:** `styles.sectionHeaderRow` and associated text styles define layout for news categories, using `TABULAR_NUMS` for count displays to prevent layout shifting.
  - **L790–807:** `styles.bodyRegion` and `styles.masterPane` use `flex: 1` and `minHeight: 0` to enable flexible scrolling within nested containers.
  - **L808–839:** Tablet-specific header cells (`tabletSubjectHeaderCell`, `tabletSourceHeaderCell`, etc.) use fixed widths (124, 96, 148) and `StyleSheet.hairlineWidth` borders for a clean data grid appearance.
  - **L841:** Inline comment: `// Skeleton Loader mirroring Hero Lead + Asymmetric Feed Rows` explains the purpose of the following skeleton styles.
  - **L842–919:** Skeleton loader styles (`skeletonHeroBlock`, `skeletonThumb`, `skeletonDivider`) define placeholder dimensions for loading states, using specific border radiuses (16, 12) and fixed heights.
  - **L921:** Inline comment: `// Clean Material 3 Empty / Error / Disabled States` explains the purpose of the final style section.
  - **L922–940:** `styles.stateContainer` and `styles.stateIconBadge` center content and provide a 56x56 circular badge for error/empty state icons.
  - **L941–956:** `styles.stateHeading` and `styles.stateText` use centered text alignment and `semibold` font weights for clear messaging.
  - **L957–972:** `styles.primaryActionBtn` uses `borderRadius: 999` to create a pill-shaped button (`backgroundColor` set inline in JSX).
  - **L973–987:** `styles.secondaryActionBtn` uses the same pill shape (`borderRadius: 999`) for secondary actions.
  - **L988:** Closing brace for the `StyleSheet.create` call.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **Performance Optimization (L651-988):** The `FlatList` configuration (L661-668) is highly optimized for mobile performance, using `removeClippedSubviews` for Android and a high `initialNumToRender` to ensure immediate content visibility.
  - **Focus Management (L722-726):** Using `useNextFrameValue` on `isScreenFocused` is a sophisticated optimization that prevents layout thrashing during navigation transitions.
  - **Responsive Design (L681-717):** The clear separation of tablet (docked reader) and phone (modal reader) logic ensures an optimal user experience on different device form factors.
  - **Consistent Theming (L673-674, L957-972):** Styles consistently use `palette.accentBrand` and custom font metrics (`FONT_SIZE`, `TEXT_METRICS`) for a cohesive visual identity.

- **Issues, Bugs & Risks:**
  - **None observed in this slice.** The code follows standard React Native patterns for lists and responsive layouts.

- **Recommended Changes & Improvements:**
  - **None.** The code in this slice is well-structured and optimized.


---
<!-- chunk:m16-c019 in=9594 out=4313 verified=true -->

## `src/features/news/newsService.ts` (Lines 1–359 of 359)

- **Purpose:** This file implements the Market News API client layer for RTX5. It provides a robust fetch mechanism for retrieving market news from a backend endpoint (`GET /api/v1/news`), normalizes and sanitizes the response into a safe `NewsItem[]` structure, defines a typed `NewsServiceError` for error classification, validates URLs to prevent XSS/vector injection, and derives currency codes from trading symbols for filtered news queries.

- **Why We Use It:** Centralizes all news-related HTTP communication, data normalization, and error handling in a single module. The defensive normalization pattern (`normalizeNewsResponse`) guards against malformed or malicious payloads from external news providers. The URL sanitization (`sanitizeNewsUrl`) prevents injection attacks in React Native's WebView/linking contexts. The symbol-to-currency derivation enables filtered news feeds per trading instrument. This separation allows unit testing and future caching layers.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File-level JSDoc documenting the module's responsibilities: API client, response normalizer, URL validator, error classifier, and currency extractor. Lists parity guarantees (unauthenticated endpoint, 15s timeout, Hermes-safe abort handling) and security measures (HTTP/HTTPS only, drop invalid items, 200-item cap).
  - **L15–18:** Imports for state management (`captureActiveBrokerSession`, `getPublicBrokerContext`), text formatting utility (`formatNewsText`), and type definitions (`NewsErrorKind`, `NewsItem`, `NewsQuery`).
  - **L20–24:** Exported constants: `NEWS_REFRESH_INTERVAL_MS` (5 minutes), `NEWS_READ_STORAGE_KEY` for persistent read-state tracking, `NEWS_MAX_ITEMS` (200), `NEWS_DEFAULT_LIMIT` (200), and `NEWS_REQUEST_TIMEOUT_MS` (15 seconds).
  - **L26–29:** Maximum length constraints for field truncation: `MAX_TITLE_LENGTH` (500 chars), `MAX_BODY_LENGTH` (20,000 chars), `MAX_SHORT_FIELD_LENGTH` (80 chars), `MAX_URL_LENGTH` (2048 chars). These prevent memory exhaustion from oversized payloads.
  - **L31:** `UNAVAILABLE_STATUSES` Set containing HTTP status codes 404, 502, 503 — these trigger a user-friendly "News is not available" message rather than a generic failure.
  - **L33–41:** `NewsServiceError` class extending `Error` with a discriminated `kind` field (`'unavailable'` vs `'failed'`) and optional `status` code. Constructor sets human-readable messages based on error kind.
  - **L43–50:** `isNewsAbortError` predicate checks if an error object is an abort signal error by examining `name === 'AbortError'` or a regex match on the message for "abort(ed)" patterns. Handles non-object errors gracefully.
  - **L52–56:** `createAbortError` factory creates a properly-named `AbortError` with the standard message "The operation was aborted." Used when caller-initiated cancellation is detected.
  - **L58–70:** `mapNewsError` converts arbitrary errors to `NewsServiceError`. If already a `NewsServiceError`, returns it unchanged. Otherwise checks for a numeric `status` property and maps to `'unavailable'` or `'failed'` based on `UNAVAILABLE_STATUSES`. Defaults to `'failed'` for unknown errors.
  - **L72–79:** `toFiniteNumber` safely converts unknown values to finite numbers. Handles both native numbers and numeric strings, returning `null` for `NaN`, `Infinity`, or invalid inputs.
  - **L81–83:** `toText` safely extracts trimmed string values up to `maxLength`, returning empty string for non-string inputs.
  - **L85–107:** `sanitizeNewsUrl` strictly validates URLs. Returns `null` for non-strings, empty strings, URLs exceeding `MAX_URL_LENGTH`, protocol-relative URLs (`//`), relative paths (`/`), non-HTTP(S) protocols, or unparseable URLs. Uses `new URL()` for canonical parsing after regex pre-check.
  - **L109–116:** `fallbackNewsId` generates deterministic negative IDs via DJB2 hash for items without server-provided IDs. The `-(Math.abs(hash) + 1)` formula guarantees negative values to avoid collision with positive server IDs.
  - **L118–168:** `normalizeNewsResponse` processes the API response payload. Accepts either `{ items: unknown[] }` wrapper or bare array. For each raw item: validates structure, sanitizes title via `formatNewsText`, validates URL via `sanitizeNewsUrl`, generates fallback ID if needed, deduplicates via `seen` Set, truncates fields to max lengths, normalizes priority/publishedAt/fetchedAt to finite non-negative integers. Caps output at `NEWS_MAX_ITEMS` (200).
  - **L170–197:** `deriveSymbolCurrencies` extracts base/quote currency pairs from trading symbols. Handles multiple formats: `EURUSD`, `EUR/USD`, `XAUUSD.m`, `GBPJPY-F`, `BTCUSD`, `eurusd#`. Returns empty array for non-forex symbols like `US30` or empty strings.
  - **L199–204:** `clampNewsLimit` normalizes limit parameter to valid range [1, 200], defaulting to `NEWS_DEFAULT_LIMIT` for undefined/invalid values.
  - **L206–215:** `resolveNewsApiRootBaseUrl` strips trailing `/api/v2` or `/api/v1` suffixes from broker API base URLs to construct the news endpoint root. Handles trailing slashes gracefully.
  - **L217–226:** `buildNewsRequestUrl` constructs the full news API URL with query parameters (`limit`, `currency`, `category`, `source`). Uses `URLSearchParams` for proper URL encoding.
  - **L228–231:** `FetchNewsEndpointContext` interface encapsulates resolved endpoint configuration: `apiRootBaseUrl` and optional `brokerId`.
  - **L233–257:** `resolveActiveNewsEndpointContext` resolves the news endpoint by priority: first checks active broker session's `apiBase`, then falls back to public broker context. Returns `null` if neither provides a valid base URL.
  - **L259–264:** `FetchNewsRuntimeOptions` interface for fetch configuration: custom `apiRootBaseUrl`, `brokerId`, injectable `fetchImpl` (for testing), and custom `timeoutMs`.
  - **L266–358:** `fetchNews` async function — the main entry point. Lines 274–276: early exit if caller's signal is already aborted. Lines 278–283: resolve endpoint context from runtime options or active session. Lines 285–287: throw `NewsServiceError('unavailable')` if no valid context. Lines 289–291: set up fetch implementation, timeout, and URL. Lines 293–298: construct headers with `Accept: application/json` and optional `X-Broker-ID`. Lines 300–313: set up `AbortController` with both caller signal propagation and timeout. Lines 315–321: fetch with `credentials: 'omit'` for unauthenticated endpoint. Lines 323–328: check response status, map to `NewsServiceError` for non-ok responses. Lines 330–335: parse JSON payload with error handling. Line 337: return normalized items. Lines 338–351: error classification logic — caller abort, timeout, known `NewsServiceError`, generic abort, or mapped error. Lines 352–357: cleanup in `finally` block — clear timeout and remove abort listener.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `GET {API_ROOT_BASE_URL}/api/v1/news`
  - **Query Parameters:** `limit` (number, 1–200), `currency` (optional string), `category` (optional string), `source` (optional string)
  - **Request Headers:** `Accept: application/json`, optional `X-Broker-ID: {brokerId}`
  - **Response:** JSON `{ count?: number, items: NewsItem[] }` or bare `NewsItem[]`
  - **NewsItem fields:** `id`, `title`, `body`, `source`, `category`, `currency`, `priority`, `publishedAt`, `fetchedAt`, `url`
  - **Timeout:** 15 seconds (`NEWS_REQUEST_TIMEOUT_MS`)
  - **Retry:** None — caller must re-invoke
  - **Status Codes:** 404/502/503 → `'unavailable'`, all others → `'failed'`

- **Strengths:**
  - Excellent defensive normalization (L124–168) with deduplication and max-length enforcement.
  - Comprehensive URL sanitization (L90–107) blocking multiple injection vectors.
  - Proper abort handling (L300–357) with both caller signal and timeout, plus cleanup in `finally`.
  - Discriminated error types (L33–41) enabling user-friendly error messages.
  - Deterministic fallback IDs (L110–116) preventing ID collisions.

- **Issues, Bugs & Risks:**
  - **L94:** The check for `trimmed.startsWith('/api/...')` relative paths is correct but doesn't catch all relative path variants like `./path` or `../path`. Minor risk if upstream data contains such patterns.
  - **L159:** `currency.toUpperCase()` assumes currency codes are ASCII; may behave unexpectedly with unusual Unicode currency symbols from malicious sources.
  - **L161–162:** The condition `rawPublishedAt > 0` excludes timestamps of exactly 0 (epoch), which is a valid Unix timestamp for 1970-01-01. Edge case, unlikely in practice.
  - **L296–298:** The `X-Broker-ID` header is sent but its purpose and server-side validation are undocumented. Could leak broker identity in multi-tenant scenarios.

- **Recommended Changes & Improvements:**
  - Add explicit relative path check for `./` and `../` patterns in `sanitizeNewsUrl`.
  - Document the `X-Broker-ID` header's security implications and server-side validation expectations.
  - Consider adding rate-limit detection (HTTP 429) to `UNAVAILABLE_STATUSES` or a dedicated retry-after handler.
  - Add input validation logging for debugging malformed upstream responses in development builds.

---

## `src/features/news/newsTextFormatter.ts` (Lines 1–263 of 263)

- **Purpose:** This file implements a pure-JavaScript HTML-to-plain-text converter designed for React Native/Hermes environments without DOM APIs. It converts RSS/broker news HTML content into readable plain text, handling HTML entity decoding, structural preservation of lists and tables, and double-encoded HTML scenarios common in RSS feeds.

- **Why We Use It:** React Native's Hermes engine lacks `DOMParser` and other browser DOM APIs, necessitating a pure-JS HTML parser. News items from RSS feeds often contain complex HTML with embedded scripts, tables, and entities that must be safely converted to display-friendly text. This module prevents XSS attacks while preserving readable document structure for users.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File-level JSDoc explaining the converter is Hermes-safe (no DOM dependency), strips ignored elements (`script`, `style`, `noscript`, etc.), preserves structure (`<br>`, lists, tables), decodes named/hex/decimal entities, handles double-encoded RSS HTML, and preserves math operators like `<` and `>` in plain text.
  - **L15:** Import of `FormatNewsTextOptions` type from `./types` for configuration options.
  - **L17–18:** Core regex patterns: `HTML_TAG_RE` matches any HTML opening/closing tag or comment; `HTML_ENTITY_RE` matches HTML entities (`&#...;`, `&#x...;`, or named).
  - **L20–21:** `IGNORED_PAIRED_TAG_RE` matches entire ignored element blocks (`<script>...</script>`, `<style>...</style>`, etc.) including all nested content.
  - **L22–23:** `IGNORED_SINGLE_TAG_RE` matches self-closing or orphaned ignored element tags without requiring paired closing tags.
  - **L25–26:** `BLOCK_TAG_RE` matches block-level HTML elements (`div`, `p`, `ul`, `ol`, `table`, `h1`-`h6`, etc.) for paragraph boundary detection.
  - **L28–50:** `NAMED_HTML_ENTITIES` lookup table mapping common HTML entities to Unicode characters: `nbsp`→space, `amp`→`&`, `lt`→`<`, `gt`→`>`, `quot`→`"`, currency symbols (`euro`, `pound`, `yen`), and typographic characters (`ndash`, `mdash`, `lsquo`, `rsquo`, etc.).
  - **L52–83:** `decodeHtmlEntities` function decodes HTML entities. Uses regex replacement callback to handle: named entities (L56–58) via lookup table, hex entities `&#xNN;` (L59–69) via `parseInt(base16)`, decimal entities `&#NN;` (L70–80) via `parseInt(base10)`. Validates code points are in valid Unicode range (0x0–0x10ffff) and falls back to original entity string on parse failure.
  - **L85:** `TABLE_CELL_SEP_TOKEN` is a private-use Unicode character `\uE000` used as an internal delimiter for table cell separation before final cleanup.
  - **L87–106:** `cleanRenderedText` function normalizes whitespace. For `singleLine=true` (L89–93): collapses all whitespace including the cell separator token into single spaces. For `singleLine=false` (L95–105): preserves line breaks, normalizes tabs to spaces, converts cell tokens to double-space, and collapses triple+ newlines to double.
  - **L108–113:** `stripInlineAndDecode` processes inline HTML fragments: converts `<br>` to `\n`, strips all remaining tags, decodes entities, and applies `cleanRenderedText` with `singleLine=true`.
  - **L115–167:** `formatHtmlLists` function converts list markup to plain text. L123–140: handles `<ol>` ordered lists with sequential numbering (`1.`, `2.`, etc.). L143–158: handles `<ul>` unordered lists with bullet prefix (`• `). L161–164: handles orphaned `<li>` elements outside proper list containers by replacing `<li>` with `\n• ` and `</li>` with `\n`.
  - **L169–181:** `formatTableRowInner` processes table row inner content by extracting `<td>` or `<th>` cells and joining them with `TABLE_CELL_SEP_TOKEN`.
  - **L183–209:** `formatHtmlTables` function converts `<table>` blocks to plain text rows. L184–202: processes complete `<table>` elements with nested `<tr>` rows. L205–208: handles orphaned `<tr>` elements outside table context.
  - **L211–228:** `stripHtmlPass` main processing pipeline: removes HTML comments (L213), strips ignored elements (L214–215), formats lists (L217), formats tables (L218), replaces `<br>` with newlines (L221), handles table cell/row boundaries (L222–223), processes block tags (L224), strips remaining inline tags (L225), and finally decodes HTML entities (L227).
  - **L230–233:** JSDoc for `formatNewsText` emphasizing safety — never evaluates scripts or injects HTML.
  - **L234–262:** `formatNewsText` exported function with options. L236: early return for empty/falsy input. L238–242: detect if input has HTML tags or entities; if neither, apply basic whitespace cleanup. L245–254: entity-only path — decode entities and check for double-encoded RSS HTML (requires second `stripHtmlPass` pass). L256–261: standard HTML path — strip tags and apply second pass if tags remain after first strip (handles nested/malformed HTML).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice — this is a pure text transformation utility with no network calls.

- **Strengths:**
  - Pure JavaScript implementation (L1–263) with zero DOM dependencies, fully Hermes-compatible.
  - Comprehensive entity decoding (L52–83) supporting named, hex, and decimal formats with validation.
  - Robust handling of double-encoded RSS HTML (L247–252) via iterative `stripHtmlPass`.
  - Safe ignored-element stripping (L20–23) removing entire `script`/`style` blocks including content.
  - Structural preservation (L119–209) converting lists and tables to readable plain text.
  - Private Unicode separator token (L85) avoids collision with normal text content.

- **Issues, Bugs & Risks:**
  - **L17:** `HTML_TAG_RE` may not catch all edge cases (e.g., malformed tags with unusual whitespace). However, the fallback logic in `formatNewsText` (L257–259) with iterative stripping mitigates this.
  - **L60–66, L72–78:** `String.fromCodePoint()` can throw for invalid code points, but the try-catch blocks (L62–66, L74–78) correctly fall back to the original entity string.
  - **L126, L145:** The `<li>` regex uses a lookahead for next `<li>` or end-of-string, which may not handle all nested list scenarios correctly. Edge case with deeply nested lists.
  - **L250:** Double-encoding detection adds complexity but is necessary for real-world RSS feeds that double-encode HTML entities.

- **Recommended Changes & Improvements:**
  - Add unit tests for edge cases: nested lists, empty `<li>` elements, malformed HTML, and double-encoded entities.
  - Consider adding a maximum recursion depth for `stripHtmlPass` to prevent stack overflow on pathological input (though the current two-pass approach in `formatNewsText` limits this).
  - Document the `TABLE_CELL_SEP_TOKEN` usage and ensure downstream consumers don't leak this internal token to end users.
  - Add metrics/logging for entity decode failures in production to monitor upstream data quality.


---
<!-- chunk:m16-c020 in=7362 out=1885 verified=true -->

## `src/features/news/newsTheme.ts` (Lines 1–303 of 303)

- **Purpose:** Defines design tokens for the RTX5 Market News section, establishing a consistent visual language across dark and light modes. It provides palettes for both legacy terminal-style layouts and modern Material 3 editorial surfaces.
- **Why We Use It:** Centralizes theme logic to ensure brand consistency (Google News style) across the mobile app. It decouples visual styling from UI components, allowing dynamic theme switching (light/dark) and maintaining parity with desktop/tablet terminal contracts.
- **Line-by-Line & Comment Walkthrough:**
  - **L8–12:** Defines `NewsCategoryTone` interface for semantic colors used in category badges.
  - **L14–17:** Defines `NewsSourceTone` interface for semantic colors used in source/publisher badges.
  - **L19–88:** Defines `NewsPalette` interface, encompassing both "Core terminal contract tokens" (legacy/tablet parity) and "Google News Material 3" tokens. Includes properties for backgrounds, borders, text colors, and specific semantic states (unread, important, selected).
  - **L90–158:** Defines `NEWS_DARK_PALETTE`, a frozen object implementing `NewsPalette`. Uses OLED-friendly dark colors (`#131314`) and specific Google-esque accents (`#8AB4F8`).
  - **L160–228:** Defines `NEWS_LIGHT_PALETTE`, a frozen object implementing `NewsPalette`. Uses clean white/grey backgrounds (`#ffffff`, `#F8F9FA`) and standard Google Blue (`#1A73E8`).
  - **L230–232:** Implements `getNewsPalette` helper to select the correct static palette based on the `isDark` boolean.
  - **L234–242:** Defines `CATEGORY_TONES_DARK` array. These are fixed color tuples used for categorizing news items in dark mode.
  - **L244–252:** Defines `CATEGORY_TONES_LIGHT` array. Corresponding color tuples for light mode categorization.
  - **L254–270:** Implements `getNewsCategoryTone`. Uses FNV-1a hash algorithm (lines 264-267) to deterministically map a dynamic `category` string to a specific `NewsCategoryTone`. This ensures the same category always receives the same color badge, regardless of backend ordering.
  - **L272–279:** Defines `SOURCE_TONES_DARK` array for publisher/source badges in dark mode.
  - **L281–288:** Defines `SOURCE_TONES_LIGHT` array for publisher/source badges in light mode.
  - **L290–303:** Implements `getNewsSourceTone`. Uses a standard string hash algorithm (lines 296-299) to map a `source` string (e.g., "Reuters") to a consistent `NewsSourceTone`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **Deterministic Hashing:** Uses hashing (Lines 264-267 and 296-299) to assign colors to dynamic strings, preventing "color flicker" where categories might change colors on list refresh.
  - **Immutability:** `Object.freeze` (Lines 90, 160) and `readonly` modifiers ensure theme tokens cannot be accidentally mutated at runtime.
  - **Comprehensive Token Coverage:** distinct sections for "Legacy" vs "Material 3" tokens allow gradual migration or dual-mode support.
- **Issues, Bugs & Risks:** None observed in this slice.
- **Recommended Changes & Improvements:**
  - **L295:** In `getNewsSourceTone`, the fallback string `'market wire'` is hardcoded. Consider defining this as a constant `UNKNOWN_SOURCE` to ensure consistency if referenced elsewhere.
  - **L264-267 vs 296-299:** The code uses two different hashing algorithms (FNV-1a vs SDBM/Jenkins). While likely intentional for visual variety between categories and sources, adding a comment explaining this distinction would be beneficial for maintainability.

---

## `src/features/news/types.ts` (Lines 1–63 of 63)

- **Purpose:** Defines core TypeScript interfaces and constants for the Market News feature. It establishes the data contract for news items, filters, and query parameters.
- **Why We Use It:** Provides strict typing for API interactions and state management. Specifically designed to be environment-agnostic ("Hermes & Node safe") to allow usage in both the mobile app and potential server-side logic or tests.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–7:** Documentation block explaining the file's purpose and the dynamic nature of categories.
  - **L9–13:** Defines `NewsCategoryOption` interface for dropdown/segmented control options, including an optional `count` for badge displays.
  - **L15–18:** Defines `CATEGORY_FILTERS` constant. Currently contains only the 'All' option, with a comment noting that other categories are derived dynamically from API data.
  - **L20–24:** Defines `NEWS_VIEW_TABS` constant (`all`, `unread`, `important`). Uses `as const` to create a strict union type for `id`.
  - **L26–28:** Defines TypeScript types: `CategoryFilter` (string), `ScopeFilter` (union of 'all' | 'symbol'), and `NewsViewFilter` (derived strictly from `NEWS_VIEW_TABS`).
  - **L30–31:** Defines `NewsErrorKind`. Distinguishes between `'unavailable'` (server down/404) and `'failed'` (other errors), enabling specific error handling strategies.
  - **L33–50:** Defines `NewsItem` interface.
    - **L38–41:** Comments specify expected formats from backend: `category` (lowercased slug) and `currency` (uppercase code).
    - **L42–47:** Defines `priority` (integer >= 0) and timestamps `publishedAt`/`fetchedAt` (Unix milliseconds, 0 for invalid/missing).
    - **L48–49:** Defines `url` with a strict contract for absolute `http:` or `https:` schemes.
  - **L52–58:** Defines `NewsQuery` interface for filtering news requests (`limit`, `currency`, `category`, `source`, `signal`).
  - **L60–62:** Defines `FormatNewsTextOptions` interface, currently supporting `singleLine` formatting.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `/api/v1/news` (referenced in comment L5).
  - **Protocol:** REST/JSON (implied by structure and `AbortSignal`).
  - **Query Params:** `limit`, `currency`, `category`, `source`.
  - **Response Contract:** `NewsItem` structure matches backend requirements (lowercase categories, uppercase currencies).
- **Strengths:**
  - **Strict Type Safety:** Use of `as const` (Line 24) and derived types (Line 28) prevents invalid view tab IDs.
  - **Data Validation Hints:** Comments (Lines 38-49) explicitly document backend data format expectations (e.g., lowercase slugs), which serves as documentation for API consumers and integrators.
  - **Signal Support:** Includes `AbortSignal` in `NewsQuery` (Line 57), supporting proper cancellation of network requests.
- **Issues, Bugs & Risks:**
  - **L43:** `priority` is typed as `number`. Given the comment "Non-negative integer", using a specific union type or validation in the data fetching layer is recommended to enforce this contract, as `number` allows floats and negatives in TS.
- **Recommended Changes & Improvements:**
  - **L16:** The `CATEGORY_FILTERS` array is essentially empty (only 'All'). If categories are strictly dynamic, consider renaming this to `DEFAULT_CATEGORY_FILTERS` or removing it if it serves no purpose other than a placeholder.
  - **L43:** Consider adding a runtime validation step (e.g., `z.number().int().min(0)`) in the data fetching layer to strictly enforce the "Non-negative integer" contract mentioned in the comments.


---
<!-- chunk:m16-c021 in=7955 out=5315 verified=true -->

## `src/features/news/useNewsFeed.ts` (Lines 1–359 of 359)

- **Purpose:** This file implements a comprehensive custom React hook (`useNewsFeed`) that manages the full lifecycle of a market news feed within the RTX5 mobile trading terminal. It handles data fetching with polling, `AppState`-aware foreground staleness checks, abort-safe request cancellation, two-stage filtering (scope/category and view filters), article reader open/close, read-persistence, and derived label/message computation for UI rendering.

- **Why We Use It:** This hook encapsulates all news-feed state management so that the UI layer (screens, cards, banners) remains purely declarative. It centralizes polling intervals, AbortController lifecycle, read-ID persistence, and category/scope filtering into a single composable unit, making it testable and reusable across different screen contexts (e.g., a tab focus/unfocus lifecycle).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–4:** File-level JSDoc comment describing the hook's responsibilities: state, polling, AppState foreground staleness checks, AbortController race safety, two-stage filtering, sorting, and read persistence.
  - **L6–7:** Imports React primitives (`useCallback`, `useEffect`, `useMemo`, `useRef`, `useState`) and `AppState`/`AppStateStatus` from React Native for foreground detection.
  - **L8:** Imports the `useUserPreferences` Zustand store selector for reading `enableNews` and `chartSymbol` from global preferences.
  - **L9–31:** Imports helper functions and constants from `./newsFeedHelpers` — utilities for label capitalization, summary counts, category derivation, read-time estimation, filtering, date/time formatting, monogram generation, message resolution, sorting, and view toggle. Also imports message constants (`NEWS_DISABLED_MESSAGE`, etc.).
  - **L32:** Imports `appendReadId`, `loadReadIds`, `saveReadIds` from `./newsReadStorage` — a persistence layer for read-article IDs.
  - **L33–40:** Imports `deriveSymbolCurrencies`, `fetchNews`, `isNewsAbortError`, `NEWS_DEFAULT_LIMIT`, `NEWS_REFRESH_INTERVAL_MS`, `NewsServiceError` from `./newsService` — the network/service layer for news fetching.
  - **L41:** Imports `formatNewsText` from `./newsTextFormatter` for rendering article title/body text.
  - **L42–50:** Type-only imports from `./types` — `CategoryFilter`, `NewsCategoryOption`, `NewsErrorKind`, `NewsItem`, `NewsQuery`, `NewsViewFilter`, `ScopeFilter`.
  - **L52–74:** Re-exports all helper functions and constants from `newsFeedHelpers` for downstream consumers, creating a barrel-style re-export so consumers need only import from this module.
  - **L76–85:** Defines the `UseNewsFeedOptions` interface. Fields: `active` (tab focus boolean), `enabledOverride` (override user preference), `selectedSymbolOverride` (override chart symbol), `fetcher` (injectable fetcher for testing, defaults to `fetchNews`).
  - **L87–119:** Defines the `UseNewsFeedResult` interface exposing all derived state and callbacks: `enabled`, `selectedSymbol`, `symbolCurrencies`, `items`, `scopedCategoryItems`, `visibleItems`, `loading`, `refreshing`, `loaded`, `errorKind`, scope/category/view filter states, selected item state, read/unread/important counts, labels, messages, and setter/action callbacks (`setScope`, `setCategory`, `selectViewTab`, `openItem`, `closeReader`, `refresh`).
  - **L121–129:** The `useNewsFeed` function begins. Destructures `options` with default `fetcher = fetchNews`. Reads `enableNews` and `chartSymbol` from the Zustand store. Computes `enabled` and `selectedSymbol` using override-or-store fallback logic.
  - **L131–145:** State declarations: `items`, `loading`, `refreshing`, `loaded`, `errorKind`, `scope`, `category`, `viewFilter`, `selectedId`, `readIds` (all `useState`). Refs: `readOrderRef` (ordered array of read IDs), `controllerRef` (current AbortController), `lastSuccessRef` (timestamp of last successful fetch), `readHydratedRef` (whether persisted read IDs have been loaded).
  - **L147–168:** `useEffect` for hydrating persisted read IDs on mount. Calls `loadReadIds()`, then merges stored IDs with any IDs already accumulated in `readOrderRef` (deduplication via `includes` check). Caps the merged list at 500 entries via `slice(-500)`. Uses a `cancelled` flag for cleanup safety — prevents state updates if the component unmounts before the async load completes.
  - **L170–207:** `load` callback (wrapped in `useCallback` with `[fetcher]` dependency). Aborts any in-flight request via `controllerRef.current?.abort()`, creates a new `AbortController`, sets loading/refreshing flags, calls `fetcher` with `NEWS_DEFAULT_LIMIT` and the signal. On success: records `lastSuccessRef`, sorts items newest-first, clears errors, marks loaded. On error: checks abort, sets `errorKind` from `NewsServiceError.kind` or fallback `'failed'`. In `finally`: only clears loading if the controller hasn't been superseded (prevents stale finally from clearing a newer request's loading state).
  - **L209–241:** Main polling lifecycle `useEffect`. Guards on `active && enabled`. Calls `load(false)` immediately. Sets up `setInterval` with `NEWS_REFRESH_INTERVAL_MS` — but only fires when `AppState.currentState === 'active'` (foreground check). Adds an `AppState` change listener that triggers a refresh only when transitioning to `'active'` and only if data is stale (no in-flight request AND `lastSuccessRef` is older than the refresh interval). Cleanup clears interval, removes listener, aborts in-flight request, and resets loading flags.
  - **L243–251:** Memoized `symbolCurrencies` derived from `selectedSymbol` via `deriveSymbolCurrencies`. Memoized `categoryOptions` derived from items via `deriveNewsCategoryFilters`.
  - **L253–260:** `useEffect` that auto-resets `category` to `'all'` if the currently selected category disappears from the updated `categoryOptions` (e.g., backend stops returning a category). Guards on `loaded` and `category !== 'all'`.
  - **L262–275:** Memoized derived data: `scopedCategoryItems` (filtered by scope/category/symbol), `unreadCount`/`importantCount` (computed from scoped items and readIds), `visibleItems` (filtered by view filter).
  - **L277–290:** Memoized selected item derived from `selectedId` and `items`. `selectedTitle` and `selectedBody` computed via `formatNewsText` — title with `singleLine: true`, body without.
  - **L292–300:** `openItem` callback: sets `selectedId`, appends the item's ID to `readOrderRef` via `appendReadId`, updates `readIds` state, and persists via `saveReadIds`. The `if (nextOrder !== readOrderRef.current)` check avoids redundant state updates when the ID is already marked as read.
  - **L302–308:** `closeReader` resets `selectedId` to null. `selectViewTab` toggles the view filter via `toggleNewsViewFilter`.
  - **L310–323:** Derived labels: `activeCategoryLabel` falls back to `capitalizeNewsLabel` if the option isn't found. `activeScopeLabel` shows the symbol or `'Current symbol'`. `stateMessage` and `bannerMessage` are resolved via helper functions using current loading/error/item counts.
  - **L325–358:** The return object exposes all state, derived values, and action callbacks, making them available to consuming UI components.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - No direct URLs in this file; URL construction is delegated to `fetchNews` in `./newsService`. The fetcher interface accepts `NewsQuery` with `limit: NEWS_DEFAULT_LIMIT` and `signal: AbortSignal`. The response contract is `Promise<NewsItem[]>`.
  - Polling interval: `NEWS_REFRESH_INTERVAL_MS` (imported constant, value defined in `newsService`).
  - Default item limit: `NEWS_DEFAULT_LIMIT` (imported constant).

- **Strengths:**
  - **L143, L172–174, L197–203:** Robust AbortController race-safety pattern — each `load` call aborts any prior in-flight request, and the `finally` block checks `controllerRef.current === controller` to prevent stale cleanup from clearing newer requests.
  - **L221–231:** `AppState` integration ensures polling only runs in foreground and triggers immediate refresh on foreground return if data is stale, conserving battery/network.
  - **L147–168:** Read-ID hydration with merge-and-cap-at-500 prevents unbounded memory growth while preserving IDs collected during hydration.
  - **L253–260:** Auto-reset of stale category selection prevents UI showing an empty state with no user recourse.
  - **L84, L122:** Dependency injection via `fetcher` parameter enables clean unit testing without mocking network layers.

- **Issues, Bugs & Risks:**
  - **L157:** `merged.includes(key)` is O(n) per iteration inside a loop of `readOrderRef.current.length` — for 500 items this is O(n²). For large read histories this could cause minor performance degradation on mobile.
  - **L161:** The cap `slice(-500)` keeps only the last 500 entries. If `storedIds` has 500 entries and `readOrderRef` has 500, the merged array could be up to 1000 before capping, but the cap is applied correctly. However, the merge order (stored first, then ref) may cause previously-read IDs to be dropped if the cap is hit, which could re-mark items as unread.
  - **L186:** `if (controller.signal.aborted) return;` — this early return skips the `finally` block's loading state reset for the current controller, but since `finally` checks `controllerRef.current === controller`, this is actually handled correctly. No bug here.
  - **L295:** `if (nextOrder !== readOrderRef.current)` relies on reference equality from `appendReadId`. If `appendReadId` returns a new array reference even when the ID already exists, this check always passes, causing unnecessary `saveReadIds` calls. This depends on the implementation of `appendReadId` which is not visible here.
  - **L226:** The `AppState` listener callback creates a closure over `load` but doesn't include it in any dependency array — this is fine because `load` is stable via `useCallback` with only `[fetcher]` as dependency, but if `fetcher` changes frequently, the listener may become stale.

- **Recommended Changes & Improvements:**
  - **L157:** Replace `merged.includes(key)` with a `Set` for O(1) lookups during merge, then convert back to array.
  - **L161:** Consider logging or warning when the 500-cap is hit, so developers are aware of potential data loss in read tracking.
  - **L295:** Document the contract of `appendReadId` explicitly — whether it returns the same reference for no-op cases — to prevent subtle bugs if the implementation changes.
  - Consider adding a maximum retry or backoff mechanism for the polling interval in case of persistent failures, rather than retrying at the same interval indefinitely.

---

## `src/features/news/useNewsMarketCharts.ts` (Lines 1–215 of 215)

- **Purpose:** This file implements a custom React hook (`useNewsMarketCharts`) that supplies real live broker OHLCV chart series data to Market News cards. It resolves each news article to a broker symbol, checks in-memory candle stores and a TTL cache for existing chart data, fetches missing H1 OHLCV candles with bounded concurrency, and produces a stable `itemId → NewsChartSeries` map for UI consumption.

- **Why We Use It:** This hook bridges the news feed and the trading/charting subsystem, enabling news articles to display real market charts rather than placeholder data. It leverages the existing `useTradingState` store for cached data and fetches additional data from broker endpoints, with careful deduplication and concurrency control to avoid overwhelming the network on mobile.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–9:** File-level JSDoc explaining the hook's purpose: supplies live broker OHLCV chart series to news cards, reads from `useTradingState`, fetches broker instruments catalog, resolves article symbols, fetches H1 candles with bounded concurrency and AbortController teardown.
  - **L11:** Imports `useEffect`, `useMemo`, `useState` from React.
  - **L12:** Imports `useTradingState` from the global trading state store — provides `quotes` and `candles` already in memory.
  - **L13–22:** Imports from `./newsMarketChart`: `buildNewsChartSeries`, `fetchNewsBrokerInstruments`, `fetchNewsSymbolCandles`, `getCachedNewsChartSeries`, `normalizeNewsChartCandles`, `resolveNewsArticleSymbol`, and types `NewsBrokerInstrument`, `NewsChartSeries`.
  - **L23:** Type import of `NewsItem` from `./types`.
  - **L25–26:** Constants: `MAX_SYMBOLS_TO_HYDRATE = 16` (upper bound on symbols to fetch charts for), `CONCURRENT_CANDLE_REQUESTS = 4` (worker pool size for concurrent fetches).
  - **L28–33:** `UseNewsMarketChartsOptions` interface: `active` (tab focus), `enabled` (feature toggle), `items` (readonly news items), `selectedSymbol` (current chart symbol).
  - **L35–37:** `UseNewsMarketChartsResult` interface: exposes `seriesByItemId` as a `ReadonlyMap<number, NewsChartSeries>`.
  - **L39–44:** Hook function signature destructuring all options.
  - **L45–46:** Reads `quotes` and `candles` from `useTradingState` via selectors — these are the live in-memory broker data.
  - **L48–51:** Local state: `remoteInstruments` (broker instrument catalog fetched from API), `fetchedSeriesBySymbol` (map of symbol→chart series from network or cache).
  - **L53–65:** `useEffect` for fetching broker instruments catalog. Guarded on `active && enabled`. Creates an AbortController, calls `fetchNewsBrokerInstruments(signal)`, and on success (non-aborted, non-empty list) sets `remoteInstruments`. Cleanup aborts the controller. The `.then()` without `.catch()` means unhandled promise rejections if `fetchNewsBrokerInstruments` throws.
  - **L67–94:** Memoized `instruments` array — merges `remoteInstruments` with symbols extracted from `quotes` keys and `storeCandles` keys (parsing `symbol.timeframe` format via `lastIndexOf('.')`). Uses a `Set` for deduplication via `seen`. Each entry is normalized to `{ symbol: string }` shape.
  - **L96–115:** Memoized `symbolByItemId` and `uniqueSymbols`: iterates over news items, resolves each to a broker symbol via `resolveNewsArticleSymbol`, builds a `Map<itemId, symbol>` and deduplicates unique symbols up to `MAX_SYMBOLS_TO_HYDRATE = 16`.
  - **L117:** `symbolListKey = uniqueSymbols.join('|')` — a stable string key for use in dependency arrays, avoiding array reference equality issues.
  - **L119–199:** Main hydration `useEffect` — the core logic. Guarded on `active && enabled && uniqueSymbols.length > 0`. Creates an AbortController.
    - **L124–156:** For each symbol, checks: (1) in-memory `storeCandles` with priority order H1→M15→H4→D1, normalizes to 24 candles, builds series; (2) TTL cache via `getCachedNewsChartSeries`. If neither has data, adds to `toFetch` queue.
    - **L158–160:** If any immediate hits were found (from store or cache), merges them into `fetchedSeriesBySymbol` via functional state update.
    - **L162–164:** If no symbols need fetching, returns cleanup function that aborts the controller (ensures teardown even on early exit).
    - **L166–188:** Worker pool pattern: a `worker` async function iterates over `toFetch` using a shared `cursor` index. Each worker awaits `fetchNewsSymbolCandles(sym, signal)`, checks abort, and merges results. The functional state update at L174–187 includes a deduplication check: if the existing series has the same candle count, last candle time, and last candle close price, it skips the update (avoids unnecessary re-renders).
    - **L191–194:** Spawns `Math.min(CONCURRENT_CANDLE_REQUESTS, toFetch.length)` concurrent workers.
    - **L196–198:** Cleanup function aborts the controller, which will cause all workers to exit their loops on the next iteration.
  - **L201–211:** Memoized `seriesByItemId`: produces the final `ReadonlyMap<number, NewsChartSeries>` by cross-referencing `symbolByItemId` with `fetchedSeriesBySymbol`. Only includes entries where the series has at least 2 candles.
  - **L213:** Returns the result object.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Broker Instruments Catalog:** Fetched via `fetchNewsBrokerInstruments(signal)` — URL/endpoint delegated to `./newsMarketChart`. Returns `NewsBrokerInstrument[]`.
  - **Candle Data:** Fetched via `fetchNewsSymbolCandles(sym, signal)` — returns `NewsChartSeries` with `candles` array.
  - **TTL Cache:** `getCachedNewsChartSeries(sym)` — returns `NewsChartSeries | undefined` (null-like for "not in cache" vs `undefined` for "not found"). The distinction at L150 (`cached !== undefined`) vs L151 (`if (cached)`) suggests the cache can return `null` to indicate a negative cache entry (symbol has no data).
  - No explicit HTTP methods, headers, or status codes in this file — all network details are encapsulated in the imported functions.

- **Strengths:**
  - **L25–26:** Bounded constants (`MAX_SYMBOLS_TO_HYDRATE = 16`, `CONCURRENT_CANDLE_REQUESTS = 4`) prevent resource exhaustion on mobile devices with limited memory and bandwidth.
  - **L131–146:** Multi-tier data resolution (store → cache → network) with priority ordering (H1 preferred over M15/H4/D1) ensures the best available data is used without unnecessary network requests.
  - **L166–188:** Worker pool pattern with shared cursor enables bounded concurrency without spawning unbounded promises, critical for mobile network stability.
  - **L174–187:** Smart deduplication in state updates compares last candle time and close price, preventing unnecessary React re-renders when data hasn't actually changed.
  - **L117:** String-based `symbolListKey` for dependency arrays avoids the common React pitfall of array reference instability in `useEffect`/`useMemo` dependencies.
  - **L62–64, L196–198:** Proper AbortController cleanup in both effects ensures no memory leaks or stale data on component unmount/blur.

- **Issues, Bugs & Risks:**
  - **L57–61:** `fetchNewsBrokerInstruments` uses `.then()` without a `.catch()` handler. If the promise rejects (e.g., network error), this will produce an unhandled promise rejection warning in React Native. The `abort` check at L58 won't catch rejections — it only handles the resolved case.
  - **L108:** `unique.length < MAX_SYMBOLS_TO_HYDRATE` is checked inside the loop, meaning once 16 unique symbols are found, subsequent items are silently skipped without any warning. If `items` contains many articles referencing different symbols, some articles will never get chart data.
  - **L171:** `await fetchNewsSymbolCandles(sym, controller.signal)` — if this throws an exception (not just returns null), the worker's `while` loop will exit without processing remaining symbols. There's no try/catch around individual fetch calls within the worker.
  - **L199:** The dependency array includes `storeCandles`, which changes on every quote update in the trading system. This could cause the hydration effect to re-run very frequently, spawning redundant workers and aborting in-progress fetches. This is potentially a significant performance issue if the trading state updates rapidly.
  - **L150–151:** The pattern `if (cached !== undefined) { if (cached) immediateHits[upper] = cached; }` implies `getCachedNewsChartSeries` can return `null` (falsy) to indicate a negative cache entry. This is a non-obvious contract that could confuse developers.
  - **L73:** `inst.symbol.toUpperCase()` assumes `inst.symbol` is always defined. If a `NewsBrokerInstrument` has a missing or undefined `symbol`, this will throw at runtime.
  - **L168–170:** The worker's `cursor` increment is not atomic in a multithreaded sense, but since JavaScript is single-threaded, this is safe. However, if multiple workers are spawned and one throws, the `void worker()` call at L193 won't catch the error, potentially causing an unhandled rejection.

- **Recommended Changes & Improvements:**
  - **L57–61:** Add a `.catch()` handler to `fetchNewsBrokerInstruments` to handle network errors gracefully, e.g., `void fetchNewsBrokerInstruments(controller.signal).then(...).catch(() => {})`.
  - **L167–188:** Wrap the `fetchNewsSymbolCandles` call in a try/catch within the worker loop to prevent one failed fetch from blocking remaining symbols:
    ```ts
    let series;
    try { series = await fetchNewsSymbolCandles(sym, controller.signal); }
    catch { continue; }
    ```
  - **L199:** Consider removing `storeCandles` from the dependency array and instead using a ref to read store candles at effect execution time, or debounce the effect to reduce redundant re-fetches during rapid quote updates.
  - **L73:** Add a null guard: `if (!inst.symbol) return;` before calling `.toUpperCase()`.
  - **L108:** Consider logging a warning when the `MAX_SYMBOLS_TO_HYDRATE` cap is reached, so developers can diagnose missing chart data in testing.
  - Document the `getCachedNewsChartSeries` return contract explicitly (what `null` vs `undefined` means) in its type signature or JSDoc.
