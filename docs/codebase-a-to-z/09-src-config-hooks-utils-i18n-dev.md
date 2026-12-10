# Runtime Config, Hooks, OTA Recovery/Utils, i18n & Dev Tools

- **Module ID:** `m09` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `78` files · `18,707` lines · `1135.1 KB` · `49` chunks
- **Qwen 4 Tokens Used:** `654,160` (Input: `426,042`, Output: `228,118`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m09-c001 in=9097 out=6900 verified=true -->

## `src/config/appDisplayVersion.ts` (Lines 1–67 of 67)

- **Purpose:** This file determines the version number string that the mobile app displays to users across the UI (Settings screen, About screen, Sidebar drawer). It exists to decouple the display version from the native app bundle version, allowing the JavaScript/React Native layer to show an accurate version that reflects OTA (Over-The-Air) updates without requiring a full native rebuild. It provides both a constant (`APP_DISPLAY_VERSION`) and a resolver function (`resolveAppDisplayVersion`) that applies a fallback chain.

- **Why We Use It:** In an Expo/React Native application that supports OTA updates via `expo-updates` or a similar mechanism, the `nativeVersion` (e.g., from `expo-application`) does not change when new JS code is delivered over the air. The app needs a way to show users the exact version of the running JS bundle. This file serves as the single source of truth for that display version. Consumers include `SettingsScreen`, `AboutScreen`, `SidebarDrawer`, `src/utils/startupDiagnostics.ts`, and `src/utils/otaUpdates.ts`.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L25:** The header block is a comprehensive comment explaining the file's purpose (L1–6), the rationale for a separate display version (L8–14: OTA updates don't change native version), who consumes the exported values (L16–20: SettingsScreen, AboutScreen, SidebarDrawer, startupDiagnostics, otaUpdates), and release instructions (L22–24: change both `appDisplayVersion.ts` and its test file). This documentation is thorough and actionable.
  - **L27–L35:** `APP_DISPLAY_VERSION_OVERRIDE` reads `process.env.EXPO_PUBLIC_APP_DISPLAY_VERSION` with optional chaining (`?.trim()`). The comment explains that Expo inlines `EXPO_PUBLIC_` prefixed variables at bundle time, that `?.` prevents crashes when undefined, and that `.trim()` normalizes whitespace. Crucially, L33–34 document that as of 2026-11-12, no build (including `eas.json`) sets this override, so the fallback on L40 is always used.
  - **L37–L40:** `APP_DISPLAY_VERSION` is defined as `APP_DISPLAY_VERSION_OVERRIDE || '1.6.52'`. The `||` operator falls through to the hardcoded version `'1.6.52'` when the override is `undefined` or an empty string (falsy). **This is where a critical inconsistency arises**: the comments on L23, L47, L51, and L52 repeatedly reference version `1.1.62`, but the actual value on L40 is `'1.6.52'`. This mismatch means the documentation is stale — the comments describe version `1.1.62` while the code declares `1.6.52`. Any test that checks for `1.1.62` (as referenced on L23) will fail against this value.
  - **L42–L53:** JSDoc block for `resolveAppDisplayVersion`. Describes the `fallbackVersion` parameter as a safety net that normally never runs because `APP_DISPLAY_VERSION` is always non-empty. Examples on L51–L52 say the function returns `'1.1.62'` — again contradicting the actual constant `'1.6.52'` on L40.
  - **L54:** Function signature: `export function resolveAppDisplayVersion(fallbackVersion?: string | null): string`. Accepts an optional string or null fallback version.
  - **L55–L56:** Comment says "Take our own version number and remove spaces" but **no code is shown**. The variable that should hold the trimmed `APP_DISPLAY_VERSION` is never declared. This means the `if (displayVersion)` check on L59 references an undeclared identifier.
  - **L57–L61:** The `if (displayVersion)` branch is incomplete. Line 59 checks `if (displayVersion)` and line 60 has `if (displayVersion) {` again, but neither returns a value or assigns `displayVersion`. The block opens on L60 but **never closes before L61's closing brace**. There is no `return` statement inside this block. The code appears to be a corrupted or truncated version of what should read something like: `return displayVersion || fallbackVersion || '1.1.62';`.
  - **L63–L66:** The comment says to use the installed app's version as fallback, then "show '1.1.62'" — but no return statement exists. The function body is syntactically broken: the if-block on L59–L60 is malformed (double `if` without proper nesting), and there is no final return for the fallback path. The function as written would produce a TypeScript compilation error due to missing return value and undeclared `displayVersion` variable.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **L1–L25:** Exceptionally thorough documentation header explaining the "why" behind the file, which is rare and valuable for onboarding.
  - **L27–L34:** Clear step-by-step explanation of the override mechanism with specific notes about the current state of `eas.json`.
  - **L77–L104 in capabilities file context:** The `Readonly<>` type for `BrokerSltpCapabilities` is a good pattern (though that's in the other file).
  - **L35:** Using `?.trim()` is safe and idiomatic for optional environment variables.
  - **L40:** The `||` fallback pattern is straightforward and effective.

- **Issues, Bugs & Risks:**
  - **L40 vs L23, L47, L51–L52:** **Critical version mismatch.** The hardcoded version on L40 is `'1.6.52'` but all documentation references `'1.1.62'`. If tests assert the version equals `1.1.62` (as L23 states they do), the test suite will fail. If the intended version is `1.6.52`, then L23's release instructions and L51–L52's examples are wrong. This is a **production integrity risk** — users may see an incorrect version string, or CI will break.
  - **L55–L66:** **Critical bug: `resolveAppDisplayVersion` is syntactically and semantically broken.** The variable `displayVersion` is never declared (L55–L56 has only comments, no `const displayVersion = APP_DISPLAY_VERSION.trim()`). The if-blocks on L59 and L60 are malformed — there is no return statement, the braces don't close properly, and the function has no return path. This code will not compile in TypeScript. Any consumer (`SettingsScreen`, `AboutScreen`, `SidebarDrawer`) will fail at build time.
  - **L59–L60:** Even if `displayVersion` were declared, having two consecutive `if` statements without proper return/else structure suggests code truncation or corruption during file assembly.
  - **L64–L65:** The comment references showing `'1.1.62'` as a fallback, but no code implements this fallback. The function has no return statement at all.

- **Recommended Changes & Improvements:**
  1. **Reconcile the version number.** Determine whether the correct value is `'1.1.62'` or `'1.6.52'`, then make L40 and all comments/examples consistent. Given the test file reference, `'1.1.62'` is likely correct, making `'1.6.52'` on L40 a typo.
  2. **Fix `resolveAppDisplayVersion` entirely.** The function body should be:
     ```ts
     export function resolveAppDisplayVersion(fallbackVersion?: string | null): string {
       const displayVersion = APP_DISPLAY_VERSION.trim();
       if (displayVersion) {
         return displayVersion;
       }
       return fallbackVersion?.trim() || '1.1.62';
     }
     ```
     This matches the documented behavior, returns a value in all code paths, and properly uses the `fallbackVersion` parameter.
  3. **Add a runtime assertion or test** that `APP_DISPLAY_VERSION` is a valid semver string to catch mismatches early.
  4. **Consider using `semver` validation** on the resolved version to prevent display of malformed version strings.

---

## `src/config/brokerSltpCapabilities.ts` (Lines 1–325 of 325)

- **Purpose:** This file defines which Stop Loss / Take Profit (SL/TP) features are enabled or disabled for each known broker. It serves as a capability matrix that the rest of the application queries to decide whether to show, enable, or block SL/TP controls in the trading UI. It maps broker identities (e.g., `nexa`, `yo4x`, `fxtrust-tcp`) to sets of boolean feature flags, and provides resolver functions that consumers like `src/api/sltpCapabilityGuard.ts` and `src/features/trade/tradeBackendCapabilities.ts` use to gate SL/TP functionality.

- **Why We Use It:** Different broker backends support different subsets of SL/TP functionality. Sending an SL/TP request to a broker that doesn't support it could cause errors, silent failures, or financial risk for users. This file centralizes the per-broker capability knowledge so the app can: (1) prevent users from attempting unsupported operations, (2) show appropriate error messages, and (3) make it safe to add new brokers by requiring explicit registration in multiple places (defense in depth). The pattern prevents the class of bugs where a new broker is added to the UI but the backend doesn't support a feature.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L38:** The header block documents the file's purpose (L4–5), defines all domain vocabulary (L7–16: Broker, SL, TP, market order, pending order, position, capability), explains the structural sections (L18–26), lists consumers (`sltpCapabilityGuard.ts`, `tradeBackendCapabilities.ts` on L28–31), and provides instructions for adding new brokers (L33–37). The documentation notes that TypeScript enforces consistency between the broker list (SECTION 1) and the capabilities table (SECTION 4). This is excellent developer experience.
  - **L40–L62 (SECTION 1):** `CANONICAL_SLTP_BROKER_IDS` is declared `as const` (L62) to produce a literal union type. It contains 10 broker IDs: `achiever-financials`, `orrnn-demo`, `gta_broker`, `myprop-trade`, `nexa`, `trivanta-markets`, `orrnn`, `yo4x`, `animeshfx`, `fxtrust-tcp`. Comments on L44–L46 explain `as const`. L54–L56 note that "Backend contract v3 (6.5)" gateway IDs are case-sensitive in the backend but matched case-insensitively in the frontend. Note that `gta_broker` uses underscores while most others use hyphens — this is an intentional inconsistency documented on L50 as an alias for `grow-trading-academy`.
  - **L64–L67:** `CanonicalSltpBrokerId` is derived as `(typeof CANONICAL_SLTP_BROKER_IDS)[number]`, producing a union type of all 10 string literals. This enables exhaustive checking when the capabilities table is built.
  - **L69–L104 (SECTION 2):** `BrokerSltpCapabilities` is a `Readonly<>` type with 8 boolean flags. Each flag is documented inline: `existingPositionPersistence` (L79), `serverManagedTriggerClose` (L82), `newMarketOrderProtection` (L86), `pendingOrderProtection` (L89), `trailingStop` (L92), `dynamicConstraints` (L96), `venueBrokerConfirmation` (L99), `revisionIdempotencySafety` (L103). The `Readonly` wrapper prevents accidental mutation at runtime. The flag semantics are clearly defined, and the reference to "backend team's certification checklist" (L76) establishes a single source of truth.
  - **L106–L129 (SECTION 3, SET A):** `NO_BROKER_SLTP_CAPABILITIES` is `Object.freeze()`-ed with all 8 flags set to `false`. L111–L112 explain `Object.freeze` prevents runtime mutation. L115–L118 contain the policy statement: no frontend flag may claim readiness until the physical broker runtime independently passes backend certification. This is a strong safety invariant.
  - **L131–L155 (SECTION 3, SET B):** `MARKET_AND_POSITION_SLTP_CAPABILITIES` has 4 flags ON (`existingPositionPersistence`, `serverManagedTriggerClose`, `newMarketOrderProtection`, `trailingStop`) and 4 flags OFF (`pendingOrderProtection`, `dynamicConstraints`, `venueBrokerConfirmation`, `revisionIdempotencySafety`). L133–L143 contain a JSDoc block referencing specific API endpoints (`POST /api/v2/orders`, `PUT /api/v2/positions/{id}`) and function names (`assertActivePendingProtectionAllowed`, `EvaluateRAMTickSLTP`), which ties the frontend capability flags to concrete backend contracts. L150 notes that `pendingOrderProtection: false` is overridden by `PENDING_ORDER_PLACEMENT_AVAILABLE` — this suggests an environment-variable-based override exists elsewhere.
  - **L157–L191 (SECTION 4):** `BROKER_SLTP_CAPABILITIES` is a `Readonly<Record<CanonicalSltpBrokerId, BrokerSltpCapabilities>>` — every broker in SECTION 1 must have an entry here (TypeScript enforces exhaustiveness). All 10 brokers map to `MARKET_AND_POSITION_SLTP_CAPABILITIES`. L165–L169 explicitly state there is no wildcard/default entry and no environment-variable activation path for the table itself. L184–L185 note that pending-order SL/TP and trailing stop are OFF for `trivanta-markets` and others "until QA passes" — but the actual values on L186–L191 set `trailingStop: true` (inherited from `MARKET_AND_POSITION_SLTP_CAPABILITIES`), which contradicts the comment about trailing stop being OFF. This is a potential **comment-code mismatch**.
  - **L193–L235 (SECTION 5):** `canonicalBrokerId()` normalizes broker IDs: trims whitespace, lowercases, then matches against known IDs. L209 uses `raw?.trim().toLowerCase()` safely for null/undefined input. L212 returns `null` for empty input. L218–L220 handle the `gta_broker`/`grow-trading-academy` alias. L222–L231 check each known ID individually. L234 returns `null` for unknown IDs. The function is deterministic and side-effect-free.
  - **L237–L268 (SECTION 6):** `resolveBrokerSltpCapabilities()` is the main lookup. It has three cases: (1) known broker → look up in table, (2) non-empty unknown string → fall through to `MARKET_AND_POSITION_SLTP_CAPABILITIES`, (3) null/empty → `NO_BROKER_SLTP_CAPABILITIES`. **This is a significant design tension**: L258–L261 state that unknown brokers get the "market + position" set, meaning `newMarketOrderProtection` and `existingPositionPersistence` are `true` for unrecognized brokers. This defeats the purpose of the "no catch-all" policy stated on L167. If a broker ID not in the table is passed, the app will allow SL/TP operations that haven't been certified.
  - **L270–L284:** `isExistingPositionSltpEnabled()` requires both `existingPositionPersistence === true` AND `serverManagedTriggerClose === true`. Uses strict equality (`===`) as noted on L278. This is correct defensive programming.
  - **L286–L324 (SECTION 7):** `SLTP_UNAVAILABLE_TITLE` is a constant string. `getSltpUnavailableMessage()` uses a switch statement on `canonicalBrokerId()` results to produce broker-specific error messages. Six brokers have custom messages (L303–L316), and L318–L319 note that `yo4x`, `animeshfx`, and `fxtrust-tcp` fall through to the default. The default message on L322 is generic: "SL/TP is unavailable because the selected broker could not be verified." This is reasonable but could confuse users who are using a known broker like `yo4x`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `POST /api/v2/orders` — referenced on L135 as the market execution order endpoint with SL/TP.
  - `PUT /api/v2/positions/{id}` — referenced on L136–L137 as the existing position SL/TP persistence endpoint.
  - `sltp_monitor` / `EvaluateRAMTickSLTP` — referenced on L139 as backend evaluation functions for trailing stop.
  - `assertActivePendingProtectionAllowed` — referenced on L140 as the backend guard for pending order protection.
  - Environment variables: `PENDING_ORDER_PLACEMENT_AVAILABLE` (L150), implied as an override for `pendingOrderProtection`.

- **Strengths:**
  - **L47–L62:** The `as const` assertion on the broker ID array enables compile-time exhaustiveness checking, which is a strong type-safety pattern.
  - **L77–L104:** The `Readonly<>` type for capabilities prevents accidental mutation, enforcing immutability at the type level.
  - **L119–L129:** `Object.freeze()` provides runtime protection against mutation, complementing the type-level `Readonly`.
  - **L175–L191:** Using `Record<CanonicalSltpBrokerId, BrokerSltpCapabilities>` forces every broker to have a capabilities entry, preventing omission bugs.
  - **L204–L235:** The `canonicalBrokerId()` function is well-structured with null-safe handling and clear alias resolution.
  - **L298–L324:** Broker-specific error messages improve user experience by providing contextual information.

- **Issues, Bugs & Risks:**
  - **L258–L263:** **Design contradiction with L165–L169.** SECTION 4's comment says "no catch-all row" but `resolveBrokerSltpCapabilities()` on L262–L263 returns `MARKET_AND_POSITION_SLTP_CAPABILITIES` for any non-empty unknown broker ID. This means an unrecognized broker gets `newMarketOrderProtection: true` and `existingPositionPersistence: true`, potentially allowing SL/TP operations on uncertified brokers. This directly contradicts the safety policy stated in SET A's JSDoc (L115–L118).
  - **L184–L191:** **Comment-code mismatch for `trivanta-markets` and newer brokers.** L184–L185 comment says "trailing stop stay OFF until QA passes" but `MARKET_AND_POSITION_SLTP_CAPABILITIES` (used by all brokers including these) has `trailingStop: true` on L151. The comment is stale or incorrect relative to the actual values.
  - **L150:** The reference to `PENDING_ORDER_PLACEMENT_AVAILABLE` as an override introduces a hidden dependency on an environment variable not defined or validated in this file. If this variable is misspelled or missing, `pendingOrderProtection` behavior is undefined.
  - **L303–L316 vs L318–L319:** `yo4x`, `animeshfx`, and `fxtrust-tcp` get the generic default message rather than broker-specific messages. This is documented but creates an inconsistent UX where some brokers have detailed messages and others don't, with no clear way for users to understand which state they're in.
  - **L50:** `gta_broker` uses underscores while other IDs use hyphens. While the alias system handles `grow-trading-academy`, the inconsistent naming convention could cause confusion in future maintenance.

- **Recommended Changes & Improvements:**
  1. **Remove the catch-all fallback on L262–L263** or change it to return `NO_BROKER_SLTP_CAPABILITIES` for unknown brokers. The current behavior allows uncertified brokers to have SL/TP enabled, which violates the stated safety policy. If the fallback is intentional, add explicit documentation and a runtime warning log.
  2. **Fix the comment on L184–L185** to accurately reflect that `trailingStop` is `true` in `MARKET_AND_POSITION_SLTP_CAPABILITIES`, or update the value to `false` if QA hasn't passed.
  3. **Add broker-specific messages for `yo4x`, `animeshfx`, and `fxtrust-tcp`** to L318–L319 for consistency, or document the intentional omission with a clear rationale.
  4. **Consider adding a runtime check** (e.g., a development-mode assertion) that all values in `CANONICAL_SLTP_BROKER_IDS` have corresponding entries in `BROKER_SLTP_CAPABILITIES`, as a safety net beyond TypeScript's compile-time checking.
  5. **Document the `PENDING_ORDER_PLACEMENT_AVAILABLE` override mechanism** more completely — where is it set, what values does it accept, and how does it interact with the static capability table.

---

## `src/config/legalLinks.ts` (Lines 1–134 of 134)

- **Purpose:** This file centralizes all legal and contact information displayed in the app: Terms and Conditions URL, Privacy Policy URL, developer email, and customer support email. It supports a build-time override mechanism (via Expo environment variables) with sensible defaults, and provides a URL validation function (`resolveLegalUrl`) that ensures only valid `http://` or `https://` URLs are opened, preventing navigation to malformed or malicious paths.

- **Why We Use It:** Legal compliance requirements (GDPR, app store policies) demand that the app always shows valid legal links. Centralizing these values prevents the class of bugs where individual screens have hardcoded URLs that diverge from the official ones. The URL validation in `resolveLegalUrl` is a security measure: it prevents opening `javascript:` URIs, relative paths, or other potentially dangerous URL schemes. The build-time override pattern allows different builds (staging, production) to use different legal URLs without code changes.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L30:** The header documents the file's purpose (L4–8), the override mechanism (L10–15: `EXPO_PUBLIC_TERMS_URL` etc., production values in `eas.json`/`config/production.env`), consumers (L17–21: `app/register.tsx`, `AboutScreen`, `LegalDocumentScreen`, `SettingsScreen`, `SidebarDrawer`, `helpViewModel`, `aboutViewModel`), and a critical warning (L23–L29) that two test files read this file as plain text and check for exact lines. This warning is important for maintenance — changing formatting could break tests that use text-matching rather than proper imports.
  - **L32–L42 (SECTION 1):** `AppLegalLinks` is a type with four string fields: `termsUrl`, `privacyPolicyUrl`, `developerEmail`, `supportEmail`. Each field has an inline comment. The type is not `Readonly` — this means the `DEFAULT_APP_LEGAL_LINKS` object (defined next) could theoretically be mutated. However, since it's not frozen, this is a minor concern.
  - **L44–L52:** `DEFAULT_APP_LEGAL_LINKS` sets `termsUrl: ''` and `privacyPolicyUrl: ''` with a comment on L45–L46 explaining that empty links are intentional: "the app must never open a made-up link." `developerEmail` defaults to `'support@rtx5.app'` and `supportEmail` to `'support@orrnn.com'`. The empty-string defaults are a deliberate safety choice.
  - **L54–L72 (SECTION 2):** `resolveConfiguredValue` is a helper that trims whitespace from an environment variable value and falls back to a default. L66–L68 explain the parameter types and behavior. L70–L71 note that empty strings are falsy, so `||` picks the fallback. This is clean and defensive.
  - **L74–L96:** Four exported getter functions: `getConfiguredTermsUrl()` (L76–L78), `getConfiguredPrivacyPolicyUrl()` (L82–L84), `getConfiguredDeveloperEmail()` (L88–L90), `getConfiguredSupportEmail()` (L94–L96). Each reads `process.env.EXPO_PUBLIC_*` and falls back to the corresponding default. The L57–L60 comment explains why `process.env.EXPO_PUBLIC_*` must be written literally (Expo's bundler inlines them by exact name).
  - **L98–L133 (SECTION 3):** `resolveLegalUrl` validates URLs before opening them. L116 trims the primary URL safely with `?.trim()`. L123 uses `/^https?:\/\//i` regex to check for `http://` or `https://` protocol — the `i` flag makes it case-insensitive, which is correct. If the primary URL is valid, it returns the trimmed version (L124). Otherwise, it checks the fallback URL the same way (L128–L132). The ternary on L132 returns the fallback if valid, or empty string if neither is valid.
  - **L118–L122:** The comment explains the regex in detail for junior developers: `^` = start, `s?` = optional 's' for https, `\/` = literal slash, `i` = case-insensitive. This is thorough educational documentation.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Environment variables consumed: `EXPO_PUBLIC_TERMS_URL` (L77), `EXPO_PUBLIC_PRIVACY_POLICY_URL` (L83), `EXPO_PUBLIC_DEVELOPER_EMAIL` (L89), `EXPO_PUBLIC_SUPPORT_EMAIL` (L95).
  - Default email addresses: `support@rtx5.app` (L50, developer), `support@orrnn.com` (L51, support).
  - URL validation: only `http://` and `https://` protocols are accepted (L123, L132).

- **Strengths:**
  - **L44–L52:** Empty-string defaults for legal URLs are a deliberate security choice — the app cannot accidentally open a hardcoded or made-up legal URL.
  - **L57–L60:** Explicit documentation of the Expo bundler constraint (literal `process.env.EXPO_PUBLIC_*` names) prevents a common mistake.
  - **L66–L72:** The `resolveConfiguredValue` helper is reusable, well-documented, and handles edge cases (undefined, whitespace-only strings).
  - **L98–L133:** The `resolveLegalUrl` function provides robust URL validation that prevents opening `javascript:`, `data:`, or other dangerous URI schemes. This is a security best practice.
  - **L23–L29:** The warning about test files doing text-matching on this file is a practical maintenance note that prevents unexpected test failures.

- **Issues, Bugs & Risks:**
  - **L37–L42:** `AppLegalLinks` type is not wrapped in `Readonly<>`. While `DEFAULT_APP_LEGAL_LINKS` is not frozen with `Object.freeze()` either, a consumer could accidentally mutate the defaults. Compare with `BrokerSltpCapabilities` in `brokerSltpCapabilities.ts` which uses both `Readonly<>` and `Object.freeze()`.
  - **L123–L124:** The regex `/^https?:\/\//i` accepts `http://` (non-HTTPS). In a production app, opening legal documents over plain HTTP is a security risk (MITM attacks could serve modified Terms & Conditions). Consider requiring `https://` only, or at least warning about non-HTTPS URLs.
  - **L76–L96:** The four getter functions are simple arrow functions that call `resolveConfiguredValue`. Each reads `process.env.EXPO_PUBLIC_*` at call time rather than at module load time. This means the values are re-read on every call, which is slightly less efficient than caching. However, in practice this is negligible and the pattern is consistent.
  - **L50–L51:** The developer email (`support@rtx5.app`) and support email (`support@orrnn.com`) use different domains. This could confuse users or suggest a supply chain concern (is `rtx5.app` the same organization as `orrnn.com`?). This is likely intentional but worth confirming.
  - **L23–L29:** Tests that read this file as plain text are fragile. Any reformatting, comment changes, or variable renaming could break them. This is acknowledged in the comments but represents a maintenance risk.

- **Recommended Changes & Improvements:**
  1. **Wrap `DEFAULT_APP_LEGAL_LINKS` in `Object.freeze()` and type it as `Readonly<AppLegalLinks>`** to match the defensive pattern used in `brokerSltpCapabilities.ts`. This prevents accidental mutation of default values.
  2. **Consider requiring `https://` only** in `resolveLegalUrl` for production builds, or add a development-mode warning when `http://` is used. Legal documents are security-sensitive.
  3. **Consider caching the resolved values** after the first call (e.g., using lazy initialization) to avoid repeated `process.env` lookups, though this is a minor optimization.
  4. **Add validation for email addresses** (basic regex) to the getter functions or at the consumption sites, to catch typos in environment variables early.
  5. **Migrate test files from text-matching to proper imports** as noted in L23–L29. Text-matching tests break on formatting changes and don't validate runtime behavior.


---
<!-- chunk:m09-c002 in=6551 out=4960 verified=true -->

## `src/config/orrnnDemoPublicMarket.ts` (Lines 1–122 of 122)

- **Purpose:** This file manages runtime-exported mutable variables that hold the currently selected "public broker" configuration (for guest/unauthenticated users). It synchronizes exported variables like broker ID, API base URL, WebSocket URLs, and cache namespace whenever the user changes their broker selection via the `publicBrokerContext` subscription. It also provides a migration helper to reject the legacy `'orrnn-demo'` default broker for unauthenticated users.

- **Why We Use It:** Chart screens, candle hooks, the live chart preview, the broker session coordinator, and user preferences store all consume these exported variables to configure their network connections. The `export let` pattern is essential because these variables must update dynamically when the user switches brokers—`export const` would freeze stale values. The legacy naming (`ORRNN_DEMO_*`) is preserved for backward compatibility with existing chart code that imports these names.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–34:** Extensive header comment block explaining the "public market data" concept: when a guest user (not logged in) views live prices, the data comes from a broker selected via the "broker directory." The comment explains why names say "ORRNN_DEMO" (legacy naming retained for chart code compatibility), why `export let` is used instead of `export const` (variables change when broker selection changes), and lists consumers (chart screens, live chart preview, candle hooks, broker session coordinator, user preferences store).
  - **L36–39:** Imports `getPublicBrokerContext` and `subscribePublicBrokerContext` from `../state/publicBrokerContext`. Comments explain that `getPublicBrokerContext()` returns the currently picked broker (or null) and `subscribePublicBrokerContext(fn)` registers a callback invoked on every broker change.
  - **L42:** `export let ORRNN_DEMO_PUBLIC_BROKER_ID = ''` — empty string default; holds the picked broker's ID (e.g., `'Nexa'`).
  - **L45:** `export let ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID = ''` — legacy alias for the same broker ID, kept for backward compatibility.
  - **L48:** `export let ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL = ''` — root address without `/api/v2` suffix.
  - **L50–54:** `export let ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE = 'public-market:unselected'` — a namespace string like `'public-market:Nexa:2'` that changes with broker selection to prevent cross-broker cache contamination. Defaults to `'public-market:unselected'` before any broker is picked.
  - **L57:** `export let ORRNN_DEMO_PUBLIC_MARKET_API_BASE_URL = ''` — the market data REST API URL ending with `/api/v2`.
  - **L59–61:** `export let ORRNN_DEMO_PUBLIC_FEED_WS_URL = ''` — WebSocket address for live price feed; comments explain WebSocket is a persistent connection for server-pushed prices.
  - **L63–64:** `export let ORRNN_DEMO_PUBLIC_FEED_STATUS_URL = ''` — health-check endpoint for the live price feed.
  - **L66–94:** The `update()` function copies current broker context values into all exported variables. Uses optional chaining (`context?.brokerId`) to safely handle null context. L76 uses chained assignment `a = b = value` to set both `ORRNN_DEMO_PUBLIC_BROKER_ID` and `ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID` in one statement. L84 uses regex `/\/api\/v2$/` to strip the API path suffix from the base URL, converting `'https://services.example.com/api/v2'` to `'https://services.example.com'`. L87 uses nullish coalescing (`??`) to provide the `'public-market:unselected'` fallback.
  - **L96–101:** `subscribePublicBrokerContext(update); update();` — subscribes the update function to broker context changes AND immediately calls it to initialize values. Comment notes this listener persists for the app lifetime (never removed).
  - **L103–120:** `resolveBrokerConnectionWithPublicDemoDefault()` migration helper. Accepts `{ brokerId, serverUrl, isLoggedIn }`. L118–119: If user is NOT logged in AND saved brokerId is exactly `'orrnn-demo'`, returns empty strings (rejecting the legacy synthetic guest identity). Otherwise returns the input unchanged. Used by `src/state/userPreferences/store.ts` during settings load.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** Dynamic URLs from `publicBrokerContext`: REST API (`/api/v2`), WebSocket feed URL, feed status URL. No hardcoded endpoints in this slice—values are resolved at runtime from the broker selection context.

- **Strengths:**
  - L24–28: Clear documentation of why `export let` is required (dynamic updates).
  - L69–70: Inline comments explain optional chaining (`?.`) and nullish coalescing (`??`) operators for junior developers.
  - L76: Efficient chained assignment for legacy alias variables.
  - L84: Robust regex pattern with inline comment explaining `\/` and `$` syntax.
  - L106–113: Thorough JSDoc explaining the legacy broker migration logic with clear decision tree.

- **Issues, Bugs & Risks:**
  - L39: The subscription listener is registered but never unsubscribed (comment acknowledges this on L98–99). If `publicBrokerContext` emits events after module teardown (e.g., hot reload), stale callbacks could cause issues.
  - L42–64: All exported variables start as empty strings, but `update()` is called immediately on L101. If `getPublicBrokerContext()` returns null at module load time, all values remain empty, which may cause confusing errors downstream. No fallback or warning is emitted.
  - L76: Chained assignment `a = b = value` is valid JavaScript but may confuse developers unfamiliar with right-to-left evaluation order. The inline comment addresses this.
  - No validation that `context.apiBase` actually ends with `/api/v2` before regex replacement—malformed URLs could produce unexpected `GATEWAY_BASE_URL` values.

- **Recommended Changes & Improvements:**
  1. Add runtime validation/assertion that `apiBase` matches expected pattern before regex replacement.
  2. Consider adding an `isValidPublicMarketConfig()` helper to check all required URLs are non-empty.
  3. Add logging when `update()` detects a null context to aid debugging.
  4. Document the exact `PublicBrokerContext` type/interface structure in comments for clarity.

---

## `src/config/pendingOrderAvailability.ts` (Lines 1–36 of 36)

- **Purpose:** Defines two feature flags (`PENDING_ORDER_PREVIEW_AVAILABLE` and `PENDING_ORDER_PLACEMENT_AVAILABLE`) and a UI message string for controlling pending order functionality in the trading app. Pending orders allow users to set price-triggered orders (Buy Limit, Sell Limit, Buy Stop, Sell Stop, Buy Stop Limit, Sell Stop Limit).

- **Why We Use It:** `src/features/trade/tradeBackendCapabilities.ts` converts these flags into capabilities checked by trade screens. `src/api/orders/placePendingOrder.ts` and `src/api/sltpCapabilityGuard.ts` check the placement flag before sending orders to the broker. `OrderTicketScreen.tsx`, `ChartScreen.native.tsx`, and `ChartTradeFeature.tsx` display the preview message when placement is disabled.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** Header comment explains pending orders vs. market orders, lists the six order types (Buy Limit, Sell Limit, Buy Stop, Sell Stop, Buy Stop Limit, Sell Stop Limit), and identifies consumers: `tradeBackendCapabilities.ts`, `placePendingOrder.ts`, `sltpCapabilityGuard.ts`, `OrderTicketScreen.tsx`, `ChartScreen.native.tsx`, `ChartTradeFeature.tsx`.
  - **L23–25:** `export const PENDING_ORDER_PREVIEW_AVAILABLE = true` — enables UI to show pending order forms. Comment states "Gateway v2 pending-order contract supports all six order types."
  - **L27–29:** `export const PENDING_ORDER_PLACEMENT_AVAILABLE = true` — enables actual order submission to broker. Comment notes `false` would make orders "preview only."
  - **L31–35:** `export const PENDING_ORDER_PREVIEW_MESSAGE = 'Preview only. Order placement is not available yet.'` — message shown when placement is disabled. Comment notes this is currently dead code (never displayed) because both flags are `true`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file only defines feature flags; actual API calls are in `placePendingOrder.ts`.

- **Strengths:**
  - L8–12: Clear definition of pending orders with concrete example ("buy EURUSD if the price drops to 1.0800").
  - L11–12: Complete enumeration of all six pending order types.
  - L15–20: Precise mapping of which files consume each flag.
  - L31–35: Honest documentation that `PENDING_ORDER_PREVIEW_MESSAGE` is currently unused (both flags enabled).

- **Issues, Bugs & Risks:**
  - L31–35: `PENDING_ORDER_PREVIEW_MESSAGE` is dead code—comment acknowledges it's "not shown anywhere" because `PENDING_ORDER_PLACEMENT_AVAILABLE` is `true`. This adds maintenance burden.
  - No runtime enforcement that these flags remain synchronized—future edits could accidentally set preview=true but placement=true incorrectly.

- **Recommended Changes & Improvements:**
  1. Consider using a single enum/union type (e.g., `PendingOrderMode = 'preview' | 'placement' | 'disabled'`) instead of two separate booleans to prevent inconsistent states.
  2. Remove `PENDING_ORDER_PREVIEW_MESSAGE` if truly unused, or add a lint rule to warn on dead code.
  3. Add a TypeScript type guard or runtime assertion to ensure flags are always used together consistently.

---

## `src/config/pinnedBrokerEndpoints.ts` (Lines 1–49 of 49)

- **Purpose:** Disables all "pinned broker" functionality in Binary TCP builds. Pinned brokers were hardcoded fallback addresses under `*.orrnn.com` used in cloud builds when broker directory entries were unusable. In Binary TCP builds, broker addresses come from a local bridge at `127.0.0.1:18404` and must never be rewritten to cloud addresses.

- **Why We Use It:** `src/api/broker.ts` calls `withPinnedBrokerEndpoints()` when broker validation fails—always receives `null` (no correction). `src/features/auth/startupGuestBroker.ts` calls `getPinnedBrokerServiceRoot()` to find pinned brokers—always receives `null` (no broker found). The file exists as a no-op stub to avoid breaking existing callers.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–25:** Header comment explains the historical purpose (pinned `*.orrnn.com` fallbacks in cloud builds), current state (all functions return `null`), and rationale (Binary TCP builds use local bridge at `127.0.0.1:18404`, must not rewrite to cloud addresses). Lists consumers: `src/api/broker.ts` (L19–21) and `src/features/auth/startupGuestBroker.ts` (L22–24).
  - **L27–32:** `export const PINNED_BROKER_SERVICE_ROOTS: Readonly<Record<string, string>> = Object.freeze({})` — empty frozen object. Comment explains it's "EMPTY on purpose" and `Object.freeze()` prevents runtime additions.
  - **L34–40:** `export function getPinnedBrokerServiceRoot(_brokerId: unknown): string | null` — always returns `null`. Comment explains `_` prefix means "parameter not used on purpose" and `unknown` type means "any value accepted."
  - **L42–48:** `export function withPinnedBrokerEndpoints(_record: Readonly<Record<string, unknown>>): Record<string, unknown> | null` — always returns `null`. Comment explains it would normally return a corrected broker entry with pinned address.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** Mentions `127.0.0.1:18404` local bridge (L13–14) as the source of broker addresses in Binary TCP builds, replacing cloud `*.orrnn.com` pinned addresses.

- **Strengths:**
  - L10–14: Clear explanation of why this file is a no-op in Binary TCP builds (local bridge addresses must not be rewritten).
  - L16–24: Precise documentation of which callers expect `null` returns and how they handle it.
  - L32: `Object.freeze({})` prevents accidental runtime mutations.
  - L36–37: Inline comments explain TypeScript conventions (`_` prefix, `unknown` type) for educational value.

- **Issues, Bugs & Risks:**
  - L32: `Object.freeze({})` is runtime protection only—TypeScript types still allow assignment, just frozen at runtime.
  - Both functions use `unknown` parameter types, which requires callers to narrow types before use, adding boilerplate.
  - No logging when these functions are called (returns silent `null`), making debugging difficult if a caller unexpectedly depends on pinned behavior.

- **Recommended Changes & Improvements:**
  1. Add console warnings when `getPinnedBrokerServiceRoot()` or `withPinnedBrokerEndpoints()` are called to detect legacy cloud-build assumptions.
  2. Consider using a TypeScript `never` return type or branded type to make the no-op behavior explicit in type system.
  3. Add JSDoc `@deprecated` tags to indicate these functions should not be used in new code.

---

## `src/dev/devRefreshKey.ts` (Lines 1–129 of 129)

- **Purpose:** Generates dynamic React keys for WebView components that change when source content (e.g., chart HTML) changes during development. This forces React to rebuild WebView components when developers edit source code, enabling hot-reload to work correctly with embedded WebViews.

- **Why We Use It:** `ChartScreen.native.tsx` and `LiveChartPreview.native.tsx` use these keys for WebView components. WebViews cache content aggressively; without dynamic keys, hot-reload would show stale content. In release builds, the function returns static keys (scope only) to avoid unnecessary rebuilds.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–28:** Header comment explains the problem (WebView caching breaks hot-reload), solution (dynamic React keys based on content hash), consumers (`ChartScreen.native.tsx` scope `'chart-native-webview'`, `LiveChartPreview.native.tsx` scope `'chart-preview-webview'`), and behavior difference between dev (dynamic keys) and release (static keys).
  - **L30–34:** `const DEV_ENABLED = typeof __DEV__ !== 'undefined' && __DEV__` — checks React Native's `__DEV__` flag with `typeof` guard to avoid crashes in Node test environments where `__DEV__` may not exist.
  - **L36–44:** `type RefreshRegistry = { epochs: Record<string, number>; signatures: Record<string, string> }` — registry structure: `epochs` tracks rebuild count per scope, `signatures` stores last-seen hash per scope.
  - **L46–51:** `type GlobalWithRefreshRegistry = typeof globalThis & { __RTX5_DEV_REFRESH_REGISTRY__?: RefreshRegistry }` — TypeScript intersection type extending `globalThis` with optional registry property.
  - **L53–71:** `function getRefreshRegistry(): RefreshRegistry` — retrieves or lazily creates the registry on `globalThis`. Uses `globalThis` because hot-reload resets module-level variables but preserves `globalThis` properties. L62–67: Creates empty registry `{ epochs: {}, signatures: {} }` on first call.
  - **L73–98:** `export function hashDevRefreshSource(source: string): string` — computes FNV-1a 32-bit hash. L82: Starting offset basis `2166136261`. L85–92: XOR each character code, multiply by FNV prime `16777619` using `Math.imul()` for 32-bit semantics. L97: `toString(36)` converts to compact base-36 string (digits + lowercase letters). Comment explicitly states this is "NOT meant for security."
  - **L100–128:** `export function getDevRefreshKey(scope: string, signature: string): string` — L110–112: Returns static `scope` in release builds. L115–123: In dev, checks if signature changed, increments epoch counter, returns `${scope}-${epoch}` (e.g., `'chart-native-webview-3'`). L123: Uses `?? 0` to default epoch to 0 for new scopes.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a development utility for React key generation.

- **Strengths:**
  - L30–33: Defensive `typeof __DEV__` check prevents crashes in Node test environments.
  - L53–56: Clear explanation of why `globalThis` is used (survives hot-reload).
  - L77–79: Honest documentation that FNV-1a is "fast and good enough" but "NOT meant for security."
  - L94–97: Clear explanation of bitwise operations and base-36 encoding.
  - L109–112: Clean separation between dev and release behavior.

- **Issues, Bugs & Risks:**
  - L34: `typeof __DEV__ !== 'undefined' && __DEV__` relies on global state mutation—if `__DEV__` changes after module load, behavior is inconsistent.
  - L85–92: FNV-1a is vulnerable to hash collisions for similar strings (acknowledged as "almost always" different on L76), which could cause missed rebuilds.
  - L57–71: Global registry persists across hot-reloads but never cleans up, potentially accumulating stale scopes in long dev sessions.
  - No protection against scope name collisions—if two components use the same scope, they share the same epoch counter.

- **Recommended Changes & Improvements:**
  1. Add a registry cleanup mechanism (e.g., TTL-based eviction or explicit `resetDevRefreshRegistry()` for testing).
  2. Consider using a stronger hash (e.g., SHA-256 truncated) for large HTML sources to reduce collision risk.
  3. Add TypeScript strict null checks and ensure `registry.epochs[scope]` is always defined after L123.
  4. Document that scope names must be globally unique across the app.

---

## `src/dev/mock/calendarData.ts` (Lines 1–24 of 24)

- **Purpose:** Compatibility re-export file that forwards all exports from `src/api/economicCalendar.ts`. Exists solely to maintain backward compatibility for old imports from the `mock/` folder path.

- **Why We Use It:** The `mock/` folder name indicates this was test data in the past; real economic calendar data now comes from the internet via `src/api/economicCalendar.ts`. Only `calendarData.test.ts` (next to this file) imports from this path, and only for types. The file prevents breaking existing test imports.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** Header comment explains the economic calendar concept (news events that move prices: interest-rate decisions, time, country/currency, expected value, impact), the historical context (`mock/` folder for test data), and current state (real data from API, only `calendarData.test.ts` imports types from this path, checked 2026-11-12).
  - **L21–23:** `export * from '../../api/economicCalendar'` — re-exports everything from the real implementation. Comment explains `export *` syntax ("offer every export of that file from here too") and notes "Compatibility export for older callers. Production feed lives in api."

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure re-export module; actual API endpoints are in `src/api/economicCalendar.ts`.

- **Strengths:**
  - L8–11: Clear definition of economic calendar with concrete examples (interest-rate decisions, impact levels).
  - L14–18: Honest documentation of technical debt (mock folder, only one test file uses it, date-stamped verification).
  - L22: Concise comment marking this as a compatibility layer.

- **Issues, Bugs & Risks:**
  - L23: Wildcard re-export (`export *`) can cause naming collisions if `economicCalendar.ts` exports conflict with other modules. No way to know what's exported without checking the source.
  - The file adds indirection with no functional benefit—could be replaced by updating the single test file to import directly from `api/economicCalendar`.
  - Comment on L17–18 mentions "Checked 2026-11-12"—this date-stamp will become stale and misleading.

- **Recommended Changes & Improvements:**
  1. **Delete this file** and update `calendarData.test.ts` to import directly from `../../api/economicCalendar`—the comment says only one test file uses it.
  2. If deletion is not possible, add explicit named exports instead of `export *` to prevent naming collisions and improve discoverability.
  3. Remove the date-stamp comment (L17) or replace with a version number that can be updated systematically.
  4. Add a `@deprecated` JSDoc tag to discourage new imports from this path.


---
<!-- chunk:m09-c003 in=12817 out=4394 verified=true -->

## `src/dev/mock/tradingData.ts` (Lines 1–446 of 446)

- **Purpose:** This file provides mock (fake) trading data for development and demo purposes within the RTX5 mobile trading application. It exports simulated account summaries, open positions, quote data for 108 symbols across forex/metals/energies/indices/crypto/equities categories, trade history, settings menu items, and broker names. It also re-exports domain types (`QuoteItem`, `PositionItem`) for convenience so consumers can import them from a single location.

- **Why We Use It:** This mock data layer enables UI development, testing, and demos without requiring a live backend connection. Five test files import the `PositionItem` type through this file, making it a type-re-export point. The mock data allows developers to verify rendering logic, scroll behavior, and trade interaction flows in isolation. However, the file header (L10–L13) states "No screen uses this data," indicating this may be stale/unused code that should be audited for removal or proper integration.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L33:** Extensive file-level documentation header. Explains the file's purpose, consumers, the random nature of the data, and provides a trading vocabulary glossary (symbol, bid/ask, spread, pip, digits, lot/volume, contract size, swap, margin, volatility). This is educational documentation for developers unfamiliar with trading terminology.
  
  - **L35–L41:** Imports `QuoteItem` and `PositionItem` types from `../../domain/tradingModels` and re-exports them. The comment explicitly notes that `import type` disappears at build time (TypeScript type-only import). The re-export on L41 allows consumers to import types from this file as a convenience pattern.
  
  - **L43–L54:** Module declaration comment (L43–46) followed by blank lines. L49 introduces the "Symbol Generator Helpers" section. L50–54 define `rn(min, max)` — a helper function that returns a random float between `min` and `max` using `Math.random() * (max - min) + min`. The inline comment explains the math step-by-step for non-technical readers.
  
  - **L56–L114:** `buildForex()` function creates a mock `QuoteItem` for forex currency pairs. Parameters include `base`, `quote`, `price`, `spreadPips`, optional `volClass` (defaulting to `'medium'`), and optional `tradeAllowed` (defaulting to `false`). L68–71: Detects JPY pairs and sets digits to 3 (vs 5 for others) and pip size to 0.01 (vs 0.0001). L79–80: Generates daily high/low within 0.2%–0.5% of price. L82–113: Returns a complete `QuoteItem` object with symbol concatenation, bid/ask calculation, spread, digits, change percentage, high/low, open/close prices, volume, contract size, min/max/step volume, tick size/value, swap long/short, margin settings, base/profit currency, tradeAllowed flag, and volatility class. All numeric fields use randomization where appropriate.
  
  - **L116–L149:** `buildCrypto()` function creates mock `QuoteItem` for cryptocurrencies. Parameters are simpler than forex: `sym`, `price`, optional `tradeAllowed`. L126–127: Crypto uses wider daily ranges (2%–5%) vs forex (0.2%–0.5%). L132: Ask is 0.05% above bid (fixed spread formula). L134: Digits are 2 for expensive coins (>1000) or 4 for cheaper. L142: Volume is scaled by 1000× for cheap coins (≤1000) to simulate higher unit counts. L143: `contractSize: 1` means 1 lot = 1 coin (vs 100,000 for forex). L147: Volatility is always `'high'` for crypto.
  
  - **L151–L180:** `buildIndexOrMetal()` function creates mock `QuoteItem` for metals, energies, stock indices, and equities. Parameters include `sym`, `price`, `spreadPts` (spread in price units), optional `volClass` (default `'medium'`), optional `ptsMultiplier` (default 100), and optional `tradeAllowed`. L166–167: Ask is calculated as `bid + spreadPts` (not pip-based). L167: The `spread` field is `spreadPts × ptsMultiplier` to convert to "points." L174: `contractSize: 10` is a simplified mock value. Daily ranges are 0.5%–1.5% for high volatility or tighter for medium.
  
  - **L184–L197:** Static `account` object exports a mock account summary. L186–188 documents the mathematical relationships: `equity = balance + floating`, `freeMargin = equity - margin`, `marginLevel = equity / margin × 100`. All values are hardcoded USD amounts representing a hypothetical account state.
  
  - **L199–L218:** `positions` array exports 10 mock open positions. L200–206 documents that all are BUY trades on `BTCUSDm`, with negative P&L because current price fell below open price. L208–217: Each position has `id`, `symbol`, `side`, `volume`, `openPrice`, `currentPrice`, `pnl`, `swap`, and `openTime`. All use Bitcoin prices around 66959–68299 range. L205–206 shows P&L calculation formula: `(currentPrice - openPrice) × volume`.
  
  - **L220–L372:** `quotes` array exports 108 mock price lines organized into categories. L221–231 documents the calling conventions for the three builder functions. L233–241: **MAJORS** section — 7 major forex pairs; only EURUSD, GBPUSD, USDJPY have `tradeAllowed: true`. L243–264: **MINORS & CROSSES** — 18 pairs of major currencies without USD; all non-tradable. L266–287: **EXOTICS** — 19 emerging-economy currency pairs with wider spreads and low volatility. L289–297: **METALS** — Gold (XAUUSD), silver (XAGUSD) are tradable; others are not. L299–303: **ENERGIES** — WTI Crude (USOIL) is tradable; Brent and natural gas are not. L305–315: **INDICES** — 9 world stock indices; none are tradable. L317–328: **CRYPTO MAJOR** — 10 major cryptocurrencies; only BTCUSD is tradable. L330–347: **CRYPTO MINOR** — 16 smaller cryptos; none are tradable. L349–358: **EQUITIES** — 8 US company stocks; none are tradable. L360–371: **Padding** — 10 extra crypto symbols to increase the list length.
  
  - **L374–L389:** `historyPositions` array exports 7 mock closed trades. L375–380 documents the field semantics: `line1` contains symbol/side/volume, `line2` contains price transitions, `profit` is the outcome (negative = loss). L382–388: All 7 entries use BTCUSDm with varying volumes (0.01–0.03) and timestamps around 16:05–16:09.
  
  - **L391–L403:** `historyOrders` array exports 5 mock past orders. L392–396 documents the fields: `status: 'filled'` indicates completed orders. L398–402: Orders show volume fills ("0.01 / 0.01 at market") with timestamps slightly after the history positions.
  
  - **L405–L415:** `historyDeals` array exports 5 mock deal executions. L406–408 documents the `'in'`/`'out'` semantics: `in` opens a trade (no profit yet, `profit: null`), `out` closes a trade (profit is known). L410–414: Mix of buy/sell, in/out deals with BTCUSDm.
  
  - **L417–L429:** `settingsMenu` array exports 6 mock settings menu rows. L418–420 documents field semantics. L421 explicitly notes the misspelling "Calender" instead of "Calendar" as a known issue. L423–428: Menu items include New Account, Economic Calender (misspelled), Language Preference, Charts, Journal, Settings.
  
  - **L431–L445:** `brokers` array exports 12 mock broker company names. L431 documents this is a "choose your broker" list. L433–444: Names include Exness, GTC, Trade Securities, Flexy Markets, Swissquote, FP Markets, Vantage, AMarkets, MetaQuotes, and others.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely mock data with no network calls or API contracts.

- **Strengths:**
  - **L1–L33:** Exceptionally thorough inline documentation including a trading vocabulary glossary makes this file accessible to developers unfamiliar with trading concepts.
  - **L65–L114, L124–L149, L162–L180:** The three builder functions (`buildForex`, `buildCrypto`, `buildIndexOrMetal`) provide a clean factory pattern that encapsulates the logic for creating mock quotes, reducing duplication.
  - **L186–L188:** Mathematical relationships between account fields are documented inline, ensuring data consistency and explaining the accounting model.
  - **L38:** Type re-export pattern (`export type { QuoteItem, PositionItem }`) allows consumers to import types from a single convenience location.
  - **L421:** Known misspelling is explicitly documented rather than hidden, which is good practice for mock data that may mirror real bugs.

- **Issues, Bugs & Risks:**
  - **L10–L13:** The comment "No screen uses this data" contradicts typical mock data usage patterns and suggests this file may be dead code that should be removed to reduce bundle size and maintenance burden.
  - **L16–L17:** Random numbers generated at module load time mean the data changes every app restart, which breaks test reproducibility and makes debugging inconsistent.
  - **L54:** `Math.random()` is not cryptographically secure; while acceptable for mock data, if this pattern leaks into production code it becomes a security risk.
  - **L96:** `Math.floor(rn(1000, 20000))` can return 19999 (max is exclusive), but the comment says "1000 to 19999" which is correct; however, similar volume calculations in L142 could produce unexpected results for edge cases.
  - **L104:** `tickValue: 10` is hardcoded without derivation from `pip` or `tickSize`, creating potential inconsistency if other tick-related calculations change.
  - **L107–L108:** `marginInitial: 1` and `marginMaintenance: 0.5` lack context; without documentation of what these numbers represent (percentage? leverage ratio?), they're difficult to validate.
  - **L208–L217:** All 10 positions use the exact same `openTime` (`2026.02.18 16:44:11`), which is unrealistic and suggests copy-paste errors rather than realistic time distribution.
  - **L235–L371:** The quotes array is 137 lines of mostly static data, making it difficult to maintain and prone to duplication errors. No validation ensures symbol uniqueness.
  - **L421:** The misspelling "Calender" is acknowledged but not fixed, which means any UI consuming this data will also display the misspelling.

- **Recommended Changes & Improvements:**
  1. **Remove or integrate the file:** Since L10–L13 states "No screen uses this data," audit whether this file is truly unused. If dead code, remove it. If used by tests, update the comment to list the actual consumers.
  2. **Fix the misspelling:** Change L424 from `'Economic Calender'` to `'Economic Calendar'` to match real UI behavior or document the intentional mirroring of a production bug.
  3. **Add seed-based randomization:** Replace `Math.random()` with a seeded PRNG (e.g., using a hash of the symbol name) so mock data is reproducible across test runs.
  4. **Derive `tickValue` mathematically:** Instead of hardcoding `tickValue: 10` on L104, calculate it as `pip × contractSize` or document the relationship explicitly.
  5. **Diversify `openTime` values:** Spread the `openTime` values across L208–L217 over a realistic time range (e.g., minutes or hours apart) to better simulate real trading scenarios.
  6. **Add validation:** Create a runtime check (in development mode) that validates symbol uniqueness and mathematical consistency (e.g., `equity === balance + floating` on L193).
  7. **Extract to fixtures directory:** Move this file to `__fixtures__/` or `__mocks__/` to make it clear it's test data, not production code.
  8. **Document margin semantics:** Add comments explaining what `marginInitial: 1` and `marginMaintenance: 0.5` represent (percentage of position value? leverage multiplier?).

---

## `src/dev/uiInteractionDiagnostics.ts` (Lines 1–30 of 30)

- **Purpose:** This is a backward-compatibility shim that re-exports symbols from `uiPerformanceDiagnostics.ts` under the older module name `uiInteractionDiagnostics`. It exists solely to prevent breaking imports in legacy code while allowing the actual implementation to live in a renamed file with clearer naming.

- **Why We Use It:** Older code (`QuotesWebSocketService.ts`, `ChartScreen.native.tsx`, `UiInteractionDiagnosticsOverlay.tsx`) imports from this filename. Rather than updating all consumers simultaneously (which would require a large PR), the team kept this shim to enable incremental migration. This pattern is common when refactoring module boundaries or clarifying naming (from "interaction" to "performance" semantics).

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L16:** File-level documentation header. L4–L6 explain that the file does nothing itself but re-exports from `uiPerformanceDiagnostics.ts`. L8–L11 explain the backward-compatibility rationale: older code imports from this name, so keeping the shim prevents breakage. L13–L16 list the exact consumers: `QuotesWebSocketService.ts`, `ChartScreen.native.tsx` (for `recordUiFeedGap`), and `UiInteractionDiagnosticsOverlay.tsx` (for `useUiInteractionDiagnostics`).
  
  - **L18–L20:** Comment explaining the `export { ... } from '...'` syntax for developers unfamiliar with TypeScript re-export patterns. Notes that `type` prefix indicates TypeScript-only types.
  
  - **L21–L29:** The actual re-export statement. L22: `traceUiInteraction` — measures app reaction speed to taps/actions. L23: `recordUiFeedGap` — records long pauses in live data feeds. L24: `useUiInteractionDiagnostics` — old name of the diagnostics store (React hook). L25: `useUiPerformanceDiagnostics` — the new name for the same diagnostics store. L26: `useUiPerformanceDiagnosticsRuntime` — hook that starts background performance checks. L27: `type UiInteractionSample` — old name of a recorded measurement type. L28: `type UiPerformanceSeverity` — severity grade type (`'ok'`, `'warning'`, `'slow'`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure re-export shim with no network logic.

- **Strengths:**
  - **L8–L11:** Clear documentation of the backward-compatibility rationale prevents confusion about why this file exists.
  - **L13–L16:** Explicit listing of consumers makes it easy to find all places that need updating when the shim is eventually removed.
  - **L24–L25:** Both old (`useUiInteractionDiagnostics`) and new (`useUiPerformanceDiagnostics`) names are exported, enabling incremental migration without breaking existing code.
  - **L22–L28:** Inline comments explain the purpose of each exported symbol, making this file self-documenting.

- **Issues, Bugs & Risks:**
  - **No deprecation warning or removal timeline:** The file does not indicate when the old names will be removed or how to migrate, which could lead to indefinite maintenance of the backward-compatibility layer.
  - **No runtime check for stale imports:** If consumers are not tracked, the shim could persist long after all code has migrated, becoming dead code.
  - **L27:** The `type` keyword is used inline within the export block, which is valid TypeScript but some linters may prefer separate `export type { UiInteractionSample, UiPerformanceSeverity }` statements for clarity.
  - **L22, L24, L27:** Three symbols have "old name" comments (L24, L27) but no corresponding "new name" comments to guide migration. It's unclear which symbols are deprecated vs. renamed.

- **Recommended Changes & Improvements:**
  1. **Add deprecation annotations:** Add `@deprecated` JSDoc tags to the old-named exports (L24, L27) to trigger IDE warnings and encourage migration.
  2. **Document migration path:** Add a comment explaining the migration timeline (e.g., "Remove after v2.0" or "Deprecate in Q2 2026").
  3. **Add runtime warning (dev only):** In development builds, emit a console warning when old names are used: `console.warn('[DEPRECATED] Use useUiPerformanceDiagnostics instead of useUiInteractionDiagnostics')`.
  4. **Clarify old vs. new naming:** For L24 and L27, add explicit comments like "DEPRECATED: use useUiPerformanceDiagnostics instead" rather than just "old name."
  5. **Schedule removal:** Create a tracking issue or task to remove this shim once all consumers have migrated to importing directly from `uiPerformanceDiagnostics`.
  6. **Consider runtime re-export validation:** Add a runtime check that verifies `uiPerformanceDiagnostics.ts` exists and exports all re-exported symbols, failing fast if the target file is missing or misconfigured.


---
<!-- chunk:m09-c004 in=5960 out=3291 verified=true -->

## `src/dev/uiPerformanceDiagnostics.helpers.ts` (Lines 1–329 of 329)

- **Purpose:** This file provides pure helper functions and type definitions for a developer-facing UI performance diagnostics panel in the RTX5 mobile trading terminal. It defines types for performance samples (interaction, navigation, stall, feed), implements severity grading logic based on configurable thresholds, provides sample-trimming, sample-building (for stall and feed gap events), and text-formatting functions for rendering diagnostic data in the on-screen developer panel.

- **Why We Use It:** This is a developer tool module (`src/dev/`) that helps developers and QA diagnose UI responsiveness issues in the trading terminal. By isolating all helper logic into pure functions, the file is trivially unit-testable (referenced test file: `uiPerformanceDiagnostics.helpers.test.ts`) and avoids side effects. The "pure" design ensures no timers, storage, or screen mutations happen inside these helpers—only the consuming module `uiPerformanceDiagnostics.ts` handles that. This separation of concerns is important for testability in a React Native app where global state can be unpredictable.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–32:** Block comment header documenting the file's purpose, sample kinds (interaction, navigation, stall, feed), the three measured times (handlerMs, nextFrameMs, settledMs), severity grades ('ok', 'warning', 'slow'), and the six sections of the file. This extensive documentation is unusual but appropriate for a developer-tool module, making it accessible to developers less familiar with performance profiling.
  - **L34–36:** Section header comment for "Section 1 - Types".
  - **L39:** `UiPerformanceSeverity` type: a string union of `'ok' | 'warning' | 'slow'` representing the three severity grades. Exported for use by other modules.
  - **L42:** `UiPerformanceSampleKind` type: a string union of `'interaction' | 'navigation' | 'stall' | 'feed'` representing the four measurement categories. Exported.
  - **L44–59:** `UiPerformanceSample` type definition: the core data structure with fields `id`, `kind`, `label`, `startedAtMs`, `handlerMs`, `nextFrameMs`, `settledMs`, optional `blockedMs`, optional `gapMs`, optional `context`, `recordedAtIso`, and `severity`. Each field is annotated with inline comments explaining its purpose in plain language.
  - **L61–66:** `UiPerformanceTraceMetric` type: a simple `{ label: string; value: string }` pair used for rendering detail rows in the panel's detail view.
  - **L68–73:** `UiPerformanceSeverityInput` type: uses `Pick<UiPerformanceSample, ...>` to extract only the fields needed by `resolveUiPerformanceSeverity()`: `kind`, `handlerMs`, `nextFrameMs`, `settledMs`, `blockedMs`, `gapMs`. The comment at L69 explains the `Pick` utility type for developers unfamiliar with TypeScript generics.
  - **L75–77:** Section header for "Section 2 - Time limits".
  - **L79–81:** `UI_INTERACTION_FIRST_FRAME_BUDGET_MS = 20`: the maximum acceptable time (20ms) for the next frame after an interaction, with comment explaining it's "about one frame, plus a little room" at 60fps.
  - **L83–84:** `UI_INTERACTION_HANDLER_WARNING_MS = 12`: handler execution ≥12ms triggers 'warning'.
  - **L86–87:** `UI_INTERACTION_HANDLER_SLOW_MS = 20`: handler execution ≥20ms triggers 'slow'.
  - **L89–90:** `UI_INTERACTION_SETTLED_WARNING_MS = 80`: settled time ≥80ms triggers 'warning'.
  - **L92–93:** `UI_INTERACTION_SETTLED_SLOW_MS = 140`: settled time ≥140ms triggers 'slow'.
  - **L95–97:** Section header for "Section 3 - Give a sample its grade".
  - **L99–110:** JSDoc block for `resolveUiPerformanceSeverity()`: documents the exact threshold rules for all three severity levels across all sample kinds, using plain-language explanation.
  - **L111:** Function signature: accepts `UiPerformanceSeverityInput`, returns `UiPerformanceSeverity`. Exported.
  - **L112–121:** Case 1 — `stall` kind: uses nullish coalescing (`??`) to fall back to `settledMs` if `blockedMs` is missing (L116). Returns 'slow' at ≥700ms, 'warning' at ≥180ms, otherwise 'ok'. The comment at L115 explains the `??` operator for developers.
  - **L123–132:** Case 2 — `feed` kind: similarly uses `??` for `gapMs` fallback to `settledMs`. Uses numeric separators (`3_000`, `1_200`) for readability (explained in L124 comment). Returns 'slow' at ≥3000ms, 'warning' at ≥1200ms, otherwise 'ok'.
  - **L134–142:** Case 3 — interaction/navigation: checks 'slow' thresholds first using logical OR (`||`) across three conditions: `nextFrameMs > 20`, `settledMs >= 140`, `handlerMs >= 20`. Comment at L135 explains `||` for developers.
  - **L144–150:** Warning check for interaction/navigation: `settledMs >= 80` or `handlerMs >= 12`.
  - **L152–154:** Default fallback: returns 'ok' if no thresholds were breached.
  - **L156–158:** Section header for "Section 4 - Keep the list short".
  - **L160–177:** `trimUiPerformanceSamples()` function: returns an empty array if `limit <= 0` (L170–172), otherwise uses `Array.slice(0, limit)` to keep only the first `limit` samples. Comments explain that `slice` doesn't mutate the original array and that the newest sample is at the front.
  - **L179–181:** Section header for "Section 5 - Build ready-made samples".
  - **L183–190:** `BuildUiThreadSampleInput` type: input shape for `buildUiThreadStallSample()` with `blockedMs`, optional `context`, `id`, `recordedAtIso`, `startedAtMs`.
  - **L192–196:** JSDoc for `buildUiThreadStallSample()`: explains that `blockedMs` is copied to `handlerMs`, `nextFrameMs`, and `settledMs` because during a thread block nothing else could run.
  - **L197–215:** Function implementation: constructs a `UiPerformanceSample` with `kind: 'stall'`, `label: 'js.thread.blocked'`, copies `blockedMs` into all three timing fields, sets initial severity to 'ok', then immediately overwrites it with the result of `resolveUiPerformanceSeverity()` (L213). The pattern of "set temporary value, then recalculate" at L209/L213 is intentional to avoid TypeScript strict-null issues.
  - **L217–225:** `BuildUiFeedGapSampleInput` type: input shape for `buildUiFeedGapSample()` with optional `context`, `gapMs`, `id`, `label`, `recordedAtIso`, `startedAtMs`.
  - **L227–231:** JSDoc for `buildUiFeedGapSample()`: explains that `handlerMs` is 0 because no user code ran during the gap; gap time goes into `nextFrameMs` and `settledMs`.
  - **L232–250:** Function implementation: constructs a `UiPerformanceSample` with `kind: 'feed'`, user-provided `label`, `handlerMs: 0`, copies `gapMs` into `nextFrameMs`, `settledMs`, and the dedicated `gapMs` field. Same "temporary severity" pattern at L244/L248.
  - **L252–254:** Section header for "Section 6 - Turn samples into text".
  - **L256–258:** `formatMetricValue` helper: converts a number to text like `'420ms'` using `Math.round()` and nullish coalescing for undefined values. The comment explains `Math.round` behavior and undefined handling.
  - **L260–267:** `formatUiPerformanceSampleKind()`: maps sample kinds to short tags: 'navigation'→'NAV', 'stall'→'STALL', 'feed'→'FEED', default→'ACT'. Each mapping has an inline comment explaining what the tag means.
  - **L269–284:** `formatUiPerformanceSampleMetrics()`: generates one-line summary strings. For 'stall' returns "Blocked 420ms", for 'feed' returns "Gap 1500ms", for others returns "H 4ms  F 21ms  I 40ms" format. The comment at L269–273 documents the format.
  - **L286–328:** `buildUiPerformanceTraceMetrics()`: builds arrays of `UiPerformanceTraceMetric` label/value pairs for the detail view. Three branches handle 'stall', 'feed', and default (interaction/navigation) respectively. Each branch includes Blocked/Gap/Handler metric, Next frame, Settled, Severity (uppercased), Recorded timestamp, and conditionally includes Context via ternary-with-spread pattern (`...(sample.context ? [...] : [])`). The comment at L300–302 explains the spread pattern for developers.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure frontend utility module with no network calls or backend interactions.

- **Strengths:**
  - L1–32: Exceptional documentation header that makes the file accessible to developers without performance profiling experience.
  - L39–73: Well-typed data model using TypeScript discriminated unions (`kind` field discriminates the sample type).
  - L70–73: Using `Pick<>` to narrow the severity input type prevents callers from passing unnecessary fields.
  - L116, L127: Nullish coalescing (`??`) provides sensible fallbacks for optional fields (`blockedMs ?? settledMs`, `gapMs ?? settledMs`).
  - L134–142: Clear priority ordering (slow checked before warning) prevents ambiguity.
  - L170–172: Edge case handling for `limit <= 0`.
  - L197–215, L232–250: Builder pattern for samples ensures consistent severity calculation.
  - L290–328: Conditional context inclusion via ternary-spread pattern avoids empty or undefined labels in the detail view.
  - Overall: All functions are pure (no side effects), exported cleanly, and well-documented with beginner-friendly comments.

- **Issues, Bugs & Risks:**
  - L137: The interaction/navigation 'slow' check uses `input.nextFrameMs > UI_INTERACTION_FIRST_FRAME_BUDGET_MS` (strict greater-than, `>`) while other thresholds use `>=`. This asymmetry may be intentional (20ms is "about one frame" and `>` means "more than one frame is slow") but is inconsistent with the stall/feed checks. If `nextFrameMs` is exactly 20, it won't trigger 'slow' here, but it's unclear if this is the intended boundary.
  - L81: The comment says "More than 20 ms counts as 'slow'" but the code at L137 uses `>` (strictly greater than 20), meaning exactly 20ms is NOT slow. The comment at L80 says "within 20 ms" which is ambiguous about whether 20 itself is included. Minor documentation inconsistency.
  - L198–214: The severity field is set to `'ok'` initially then immediately overwritten by `resolveUiPerformanceSeverity()`. While functional, this creates a brief window where the object has an incorrect severity. A safer approach would be to compute severity before object construction or use a helper that takes severity as a required field.
  - L258: `formatMetricValue` rounds to nearest integer, which could lose precision. For values like 0.4ms, this rounds to 0ms. In a high-frequency trading context where sub-millisecond differences might matter for diagnosing perceived latency, this could mask subtle performance regressions.
  - L290–328: The `buildUiPerformanceTraceMetrics` function has significant code duplication across the three branches. The 'stall' and 'feed' branches at L292–305 and L308–317 are nearly identical except for the first metric label ("Blocked" vs "Gap") and the source field (`blockedMs` vs `gapMs`). This duplication increases maintenance burden.

- **Recommended Changes & Improvements:**
  - L137: Consider using `>=` for `nextFrameMs` comparison to be consistent with other thresholds, or add an explicit comment explaining why `>` is used here but `>=` elsewhere.
  - L198–214, L233–250: Refactor to compute severity as a local variable before building the object, eliminating the temporary-value-then-overwrite pattern.
  - L290–328: Extract the common metric-building logic into a shared helper. For example, a function that takes `(mainLabel, mainValue, sample)` and returns the common rows (Next frame, Settled, Severity, Recorded, Context), then compose with kind-specific main metric.
  - L80–81: Clarify the comment to explicitly state whether 20ms exactly is "ok" or "slow" — e.g., "More than 20 ms (i.e., 21ms or more) counts as 'slow'."
  - General: Add a `DEFAULT_TRIM_LIMIT` constant (e.g., 50 or 100) as a named export so consumers don't need to hardcode trim limits.
  - General: Consider adding a `validateUiPerformanceSample()` function that checks structural integrity of a sample object, useful for defensive programming when samples come from external sources or serialized storage.


---
<!-- chunk:m09-c005 in=9858 out=4716 verified=true -->

## `src/dev/uiPerformanceDiagnostics.ts` (Lines 1–650 of 676)

- **Purpose:** This file implements a developer-only UI performance diagnostics system for the RTX5 mobile trading application. It records timing samples for user interactions (taps), navigation/screen transitions, JavaScript thread stalls, and live data feed gaps. The system uses a Zustand store for shared state, persists samples to AsyncStorage for durability across app restarts, and includes a stall watchdog that detects when the JavaScript event loop is blocked longer than expected. All recording is guarded by `DEV_ENABLED` (development builds only) and a runtime `enabled` toggle that defaults to `false`.

- **Why We Use It:** This is a developer diagnostics tool, not a production feature. It exists to help developers identify UI responsiveness issues, detect thread-blocking operations, and monitor live data feed health. The file uses Zustand (lightweight shared state), AsyncStorage (persistent phone storage), and React hooks (`useEffect`, `useRef`) to create a self-contained diagnostic system that can be toggled on/off without affecting production builds. The comment at L18–L24 explicitly notes this module is currently **not mounted anywhere** in the app, making it dormant code.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–L38:** File header comment block. Documents the file's purpose (speed checker for developers), the four measurement types (tap reactions, navigation timing, JS thread stalls, feed gaps), the 80-sample limit, persistence strategy, and critically states (L18–L24) that nothing currently mounts this runtime hook or overlay, so the system is entirely dormant.

  - **L40–L41:** Imports `AsyncStorage` from `@react-native-async-storage/async-storage` for key/value persistence that survives app restarts.

  - **L43–L46:** Imports `AppState` and `NativeEventSubscription` type from `react-native`. `AppState` tracks whether the app is 'active' (foreground) or 'background'. `NativeEventSubscription` is the subscription handle type used to stop event listeners via `.remove()`.

  - **L48–L50:** Imports React hooks `useEffect` (runs code after render) and `useRef` (persists values between renders without triggering re-renders).

  - **L52–L54:** Imports `create` from `zustand` for building a shared state store that any component can subscribe to.

  - **L56–L64:** Imports helper functions and types from `./uiPerformanceDiagnostics.helpers`: `buildUiFeedGapSample` (constructs feed-gap samples), `buildUiThreadStallSample` (constructs stall samples), `resolveUiPerformanceSeverity` (grades samples as ok/warning/slow), `trimUiPerformanceSamples` (enforces sample limit), and types `UiPerformanceSample`, `UiPerformanceSampleKind`.

  - **L66–L68:** Section 1 header: "Settings and small timing helpers."

  - **L70–L72:** `DEV_ENABLED` is `true` only in development builds. The `typeof __DEV__ !== 'undefined'` guard prevents crashes in Node test environments where `__DEV__` may not exist (as noted in the inline comment).

  - **L74–L75:** `SAMPLE_LIMIT = 80` caps the maximum number of samples kept in memory.

  - **L77–L79:** `STORAGE_KEY = 'rtx5-ui-performance-diagnostics-v1'` is the AsyncStorage key. The `v1` suffix allows future versions to use a different key if the data format changes.

  - **L81–L83:** `STORAGE_FLUSH_DEBOUNCE_MS = 2_000` is the debounce window. If multiple samples arrive within 2 seconds, only one save occurs after the burst (explained in comment).

  - **L85–L86:** `UI_STALL_WATCHDOG_INTERVAL_MS = 500` is the watchdog timer interval (should fire every 500ms).

  - **L88–L89:** `UI_STALL_RECORD_THRESHOLD_MS = 180` means a tick that arrives 180ms or more late is recorded as a stall.

  - **L91–L97:** `getNow()` returns high-precision time via `performance.now()` if available, falling back to `Date.now()`. The `globalThis` prefix and `typeof` check guard against environments where `performance` doesn't exist (inline comment L92–L93 explains this).

  - **L99–L109:** `runOnNextFrame(callback)` schedules work before the next screen frame. Uses `requestAnimationFrame` if available, otherwise falls back to `setTimeout(callback, 16)` (16ms ≈ one frame at 60fps, per comment L101).

  - **L111–L121:** `runAfterInteractions(callback)` schedules work when the app is idle. Uses `requestIdleCallback` if available, otherwise `setTimeout(callback, 0)` (as explained in comment L112–L113).

  - **L123–L126:** `createSampleId()` generates unique IDs like `'1731400000000-k3j9xa'` using timestamp + 6 random chars from `Math.random().toString(36).slice(2, 8)`. The comment explains the slice extracts 6 characters after `'0.'`.

  - **L128–L130:** Section 2 header: "The store (shared state)."

  - **L132–L141:** `UiPerformanceDiagnosticsState` type defines the store shape: `enabled` (recording toggle, starts false), `hasHydrated` (persistence loaded flag), `samples` array, and four actions: `clearSamples`, `recordSample`, `setEnabled`, `setHasHydrated`. Inline comments explain each field.

  - **L143–L147:** `UiPerformancePersistencePayload` type defines what gets saved to phone storage: only `enabled` and `samples` (no functions).

  - **L149–L152:** Module-level variable `persistenceHydrationStarted = false` tracks whether hydration has started (plain variable, not store state, because UI doesn't need to see it).

  - **L154–L155:** `persistenceFlushTimer` holds the debounced save timer reference (`null` when no save is pending).

  - **L157–L158:** `persistenceFlushInFlight` holds the currently-running save promise (`null` when none is running).

  - **L160–L165:** Comment explains how to read the store: `useUiPerformanceDiagnostics((state) => state.samples)`. Notes that `scheduleUiPerformanceSnapshotPersist` is defined later but works because function declarations are hoisted.

  - **L166–L170:** Zustand store creation via `create<UiPerformanceDiagnosticsState>((set) => ({...}))`. Initial values: `enabled: false`, `hasHydrated: false`, `samples: []`.

  - **L172–L176:** `clearSamples` action: sets samples to empty array, then immediately persists (`scheduleUiPerformanceSnapshotPersist(true)`).

  - **L178–L186:** `recordSample` action: prepends new sample to array, trims to `SAMPLE_LIMIT` (80), then schedules a debounced persist (`scheduleUiPerformanceSnapshotPersist(false)` — the `false` means debounce, not immediate).

  - **L188–L192:** `setEnabled` action: updates enabled flag, then immediately persists.

  - **L194–L196:** `setHasHydrated` action: marks persistence loading as complete.

  - **L198–L204:** Backward-compatible aliases: `useUiInteractionDiagnostics` points to the new store name, `UiInteractionSample` aliases `UiPerformanceSample`, `UiPerformanceSeverity` extracts the severity type union.

  - **L206–L208:** Section 3 header: "Saving to and loading from the phone."

  - **L210–L219:** `getUiPerformancePersistencePayload()` reads current state via `getState()` (works outside React) and extracts `enabled` and `samples` for persistence.

  - **L221–L248:** `persistUiPerformanceSnapshotNow()` is async. L224–L227: Returns early if `!DEV_ENABLED` (never saves in release). L230: Collects payload. L234: Serializes to JSON via `JSON.stringify` and calls `AsyncStorage.setItem()`. L237–L239: `.catch()` logs errors but doesn't crash. L242–L244: `.finally()` clears `persistenceFlushInFlight`. L247: Awaits the save.

  - **L250–L283:** `scheduleUiPerformanceSnapshotPersist(immediate)` JSDoc explains: `true` = save now, `false` = debounce with 2-second window. L258–L261: Guards `!DEV_ENABLED`. L263–L267: Cancels any existing debounced timer. L269–L273: If `immediate`, calls persist now with `void` (fire-and-forget). L275–L282: Otherwise, sets a 2-second timer that calls persist; comment notes the timer is nulled after firing.

  - **L285–L339:** `hydrateUiPerformanceDiagnosticsFromStorage()` loads persisted data. L290–L298: Guards against double-start and marks `hasHydrated(true)` in release builds. L300–L301: Sets `persistenceHydrationStarted = true`. L303–L305: Comment explains try/catch/finally pattern. L306–L310: Reads from AsyncStorage, returns early if null. L312–L319: Parses JSON, validates it's an object. L321–L331: Uses `setState` to merge validated fields: `enabled` only if boolean, `samples` only if array (filters out nulls, trims to limit). L332–L334: Catches errors and logs. L335–L338: Finally always sets `hasHydrated(true)`.

  - **L341–L343:** Section 4 header: "Recording samples."

  - **L345–L347:** `shouldCaptureUiDiagnostics()` returns true only when `DEV_ENABLED` AND `enabled` store flag is true.

  - **L349–L356:** `recordUiPerformanceSample(sample)` checks `shouldCaptureUiDiagnostics()` and calls `recordSample` on the store only if capture is allowed.

  - **L358–L366:** Type aliases: `UiTraceKind` is `'interaction' | 'navigation'` via `Extract<>`. `UiTraceOptions` has optional `context` string and `kind` (defaults to `'interaction'`).

  - **L368–L421:** `finalizeUiTrace(label, startedAtMs, handlerFinishedAtMs, options)` JSDoc explains the 3-step measurement: next frame → idle → record. L381–L382: Defaults `kind` to `'interaction'`. L384–L387: `runOnNextFrame` measures time to next frame. L389–L392: `runAfterInteractions` measures time to idle. L394–L395: Calculates `handlerMs` (action's own execution time). L397–L418: Records the full sample with severity graded by `resolveUiPerformanceSeverity()`.

  - **L423–L454:** `traceUiInteraction(label, action, options)` measures how fast the app reacts to user actions. L433–L437: If recording is off, runs action without measuring. L439–L440: Records start time. L442–L443: Will hold handler finish time. L445–L453: Try/finally ensures measurement completes even if action throws; finally records `handlerFinishedAtMs` and calls `finalizeUiTrace`.

  - **L456–L481:** `recordUiFeedGap(label, gapMs, context?)` records pauses in live data feeds. L464–L467: Early return if recording off. L469–L480: Uses helper `buildUiFeedGapSample()` with calculated `startedAtMs` (gap started `gapMs` ago) and ISO timestamp.

  - **L483–L493:** Section 5 header: "The stall watchdog" with detailed comment explaining how timer drift detection works: `late = (time since last tick) - 500ms`; 180ms+ late = stall.

  - **L495–L497:** `uiStallWatchdogConsumers = 0` is a reference count allowing multiple consumers to share one timer.

  - **L499–L500:** `uiStallWatchdogTimer` holds the repeating interval (`null` when stopped).

  - **L502–L503:** `uiStallAppStateSubscription` holds the AppState change listener.

  - **L505–L506:** `uiStallLastTickAtMs` tracks when the timer last ticked.

  - **L508–L509:** `uiStallAppState` tracks current app state ('active', 'background', 'inactive').

  - **L511–L513:** `uiPerformancePersistenceAppStateSubscription` is a second listener for persisting samples on app background.

  - **L515–L570:** `startUiStallWatchdog()` starts the watchdog. L517–L519: Guards `!DEV_ENABLED`. L522–L523: Increments consumer count. L525–L528: Returns early if already running. L530–L532: Initializes tick time and app state. L534–L539: AppState listener resets tick time on foreground/background change (timers pause in background, not a stall). L541–L569: `setInterval` every 500ms calculates drift, ignores non-active states, records stall sample if drift ≥ 180ms.

  - **L572–L597:** `stopUiStallWatchdog()` stops the watchdog. L574–L577: Guards `!DEV_ENABLED`. L579–L580: Decrements consumer count with `Math.max(0, ...)`. L582–L585: Keeps running if other consumers exist. L587–L591: Clears interval timer. L593–L596: Removes AppState listener using optional chaining `?.remove()`.

  - **L599–L601:** Section 6 header: "The React hook that starts everything."

  - **L603–L611:** JSDoc for `useUiPerformanceDiagnosticsRuntime(pathname)` explains it loads persisted samples, starts watchdog, persists on background, and measures screen changes. Notes nothing calls this hook today.

  - **L612–L650:** Hook implementation. L613–L614: `previousPathRef` remembers previous path between renders. L616–L644: Effect 1 (runs once, `[]` deps): L619–L622 guards `!DEV_ENABLED`. L624–L625 fires hydration in background. L627–L628 starts watchdog. L630–L639 creates AppState listener for background persistence (never removed, lives for app lifetime). L641–L643 cleanup calls `stopUiStallWatchdog()`. L646–L650: Effect 2 begins (runs on pathname change) — **truncated at line 650, incomplete**.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side diagnostic tool with no network calls.

- **Strengths:**
  - **L70–L72:** Robust `DEV_ENABLED` guard using `typeof` check prevents crashes in test environments.
  - **L81–L83:** Debounce pattern (L257–L283) batches multiple rapid saves into one after 2 seconds of inactivity.
  - **L166–L196:** Clean Zustand store separation with explicit action names and clear persistence triggers.
  - **L305–L338:** Thorough try/catch/finally with graceful degradation on parse errors (L332–L334).
  - **L445–L453:** Try/finally ensures measurement completes even if the traced action throws an exception.
  - **L495–L497, L515–L597:** Reference-counted watchdog allows multiple consumers to share resources safely.
  - **L534–L539:** Correctly resets stall tracking on app state changes (foreground/background) to avoid false positives from timer pauses.

- **Issues, Bugs & Risks:**
  - **L18–L24, L610–L611:** **Critical dormant code:** Comments explicitly state nothing mounts `useUiPerformanceDiagnosticsRuntime()` or calls `setEnabled(true)`, making the entire system dead code. This is a maintenance burden and confusion risk.
  - **L650:** **Truncated file:** The audit assignment states 650 lines of 676 total, but the code cuts off mid-function at L650 (`const previousPath = previousPathRef.current;` followed by `// The very first run: only remember the path. No screen change happened yet.`). Lines 651–676 are missing, including the completion of Effect 2 for pathname change tracking.
  - **L234–L244:** **Race condition potential:** `persistenceFlushInFlight` is set before `await` on L247, but if `scheduleUiPerformanceSnapshotPersist(true)` is called multiple times rapidly (L270–L272), multiple `persistUiPerformanceSnapshotNow()` calls could run concurrently since `void` is used.
  - **L289–L298:** **Hydration guard logic flaw:** L291 checks `!DEV_ENABLED || persistenceHydrationStarted`, but L293–L295 only sets `hasHydrated(true)` when `!DEV_ENABLED`. If `persistenceHydrationStarted` is true but `DEV_ENABLED` is also true, the function returns without setting `hasHydrated(true)`, potentially leaving the store in an inconsistent state.
  - **L630–L639:** **Leaked listener:** Comment says "never removed; it lives as long as the app," but this listener (`uiPerformancePersistenceAppStateSubscription`) is created inside the hook's effect without cleanup, and the cleanup at L643 only stops the watchdog, not this listener. This could cause memory leaks if the hook unmounts.

- **Recommended Changes & Improvements:**
  1. **Resolve dormant code status (L18–L24):** Either remove this file entirely if diagnostics are no longer needed, or document a clear activation plan and mount the runtime hook in the app root.
  2. **Complete the truncated section (L650+):** Request the full file content (lines 651–676) to complete the audit, especially the pathname-change tracking in Effect 2.
  3. **Fix concurrent persist race (L234–L247):** Add a guard to prevent concurrent `persistUiPerformanceSnapshotNow()` calls, e.g., check `if (persistenceFlushInFlight) return;` at the start.
  4. **Fix hydration guard logic (L291–L298):** Ensure `hasHydrated(true)` is set in all non-DEV-disabled early-return paths, not just the `!DEV_ENABLED` case.
  5. **Clean up AppState listener (L630–L643):** Add cleanup for `uiPerformancePersistenceAppStateSubscription` in the effect's return function to prevent memory leaks.
  6. **Add tests:** Create unit tests for the debounce logic, sample trimming, and severity grading to ensure correctness.
  7. **Document severity thresholds:** Explicitly document what `handlerMs`, `nextFrameMs`, and `settledMs` thresholds map to each severity level (currently in helpers file).


---
<!-- chunk:m09-c006 in=9095 out=10799 verified=true -->

## `src/dev/uiPerformanceDiagnostics.ts` (Lines 651–676 of 676)

- **Purpose:** This is the tail end of a navigation performance tracing utility. It tracks route changes (`previousPath` → `pathname`) and emits a `finalizeUiTrace` span tagged as a `'navigation'` kind. It maintains a `previousPathRef` to detect path transitions and avoid redundant measurements when the route has not actually changed.

- **Why We Use It:** In a trading app with multiple tab screens (Quotes, Chart, Trade, History, Settings), measuring navigation latency is critical for diagnosing perceived slowness. This diagnostic captures the time between when React finishes rendering a new screen and when the trace is finalized, providing developers with concrete timing data. The comment at L661–665 explains that the "handler" time is effectively 0 because this runs *after* React renders, making it a post-render diagnostic rather than a pre-render measurement.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–654:** Guard clause: if `previousPath` is falsy (undefined/null), the code stores the current `pathname` into `previousPathRef.current` and returns early. This handles the very first render or mount when there is no prior navigation to measure, preventing a bogus trace with an undefined source path.
  - **L656–659:** Guard clause: if `previousPath` equals the new `pathname`, the function returns early. The inline comment ("Same path as before: nothing to measure") clarifies this prevents duplicate traces when React re-renders without an actual route change.
  - **L661–670:** Core logic: captures `startedAtMs` via `getNow()`, then calls `finalizeUiTrace` with a human-readable label (`"route ${previousPath} -> ${pathname}"`), the start and end timestamps (both `startedAtMs` since there's no separate handler phase), and a metadata object `{ kind: 'navigation', context: pathname }`. The multi-line comment (L661–665) explains the semantics: since this runs post-render, start and end are the same instant, and notes that recording is a no-op in release builds.
  - **L672–673:** Stores the new `pathname` into `previousPathRef.current` so the *next* invocation can compute the correct `previousPath` for its trace label.
  - **L674:** Effect dependency array: `[pathname]` — the effect re-runs only when the route pathname changes.
  - **L675–676:** Closing brace of the exported hook/function and trailing newline.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local tracing utility; `finalizeUiTrace` operates on in-memory trace data.

- **Strengths:**
  - L651–654: Properly guards against the first-render case where `previousPath` is undefined, avoiding incorrect trace labels.
  - L656–659: Deduplicates traces for identical consecutive pathnames, preventing noise in diagnostic output.
  - L667–670: Clean metadata structure (`kind`, `context`) that is easy to filter and aggregate downstream.

- **Issues, Bugs & Risks:**
  - L666–667: `startedAtMs` is used for both the start and end timestamp of the trace span, which means the measured duration is always 0ms. While the comment at L661–665 explains *why* (post-render execution), this makes the trace semantically useless for measuring actual navigation latency — it records that the trace was created, not how long navigation took. The true value depends entirely on external tooling that correlates this with pre-render spans.
  - L651–673: The slice is incomplete (lines 651–676 are a fragment of a larger file), so the `previousPathRef` initialization, the `getNow()` import, and the `finalizeUiTrace` import are not visible for validation.

- **Recommended Changes & Improvements:**
  - Consider adding an optional `previousRenderTimestamp` parameter or ref so the trace can capture the delta between when navigation was initiated (e.g., `onPress`) and when the new screen finishes rendering, rather than always recording a 0ms span.
  - The `kind: 'navigation'` metadata could also include `from` and `to` fields explicitly for easier programmatic filtering in diagnostic dashboards.

---

## `src/hooks/useAppForeground.ts` (Lines 1–37 of 37)

- **Purpose:** A React hook (`useAppForeground`) that subscribes the calling component to the app's foreground/background state via `useSyncExternalStore`. It returns a boolean: `true` when the app is in the foreground, `false` when backgrounded.

- **Why We Use It:** The header comment (L1–14) explains the architectural rationale: instead of every screen adding its own native `AppState` listener (which wastes memory and creates redundant native bridges), a single shared listener lives in `interactionLifecycle`. This hook is a lightweight consumer that subscribes to that centralized state via React 18's `useSyncExternalStore`, ensuring React handles consistency during concurrent renders and server-side rendering.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment block. Describes the hook's purpose (expose foreground/background boolean), and the engineering rationale (single shared listener vs. per-screen listeners). This is documentation-only; no runtime impact.
  - **L16–17:** `import { useSyncExternalStore } from 'react'` — imports React's external store subscription hook. The comment clarifies it connects a component to a state store outside React.
  - **L19–20:** `import { interactionLifecycle } from '../utils/interactionLifecycle'` — imports the centralized foreground tracker singleton. The comment reinforces it as the "single app-wide tracker."
  - **L22:** Comment: "Share the root AppState binding instead of adding one native listener per screen." — design note only.
  - **L23:** Comment: describes the return value semantics (`true` = foreground, `false` = background).
  - **L24:** `export function useAppForeground()` — the exported hook signature. Returns a boolean.
  - **L25–27:** `return useSyncExternalStore(...)` — first argument is `interactionLifecycle.register`, which subscribes a React listener and returns an unsubscribe cleanup function. The comment explains this is the "subscribe" function.
  - **L30–31:** Second argument is `interactionLifecycle.isForeground`, the "getSnapshot" function that reads the current boolean foreground state. The comment clarifies it reads the device's foreground state.
  - **L34:** Third argument `interactionLifecycle.isForeground` (or similar) for `getServerSnapshot` — used during SSR or static rendering to provide a safe initial value. The comment says it defaults to `true`/`false`.
  - **L35–36:** Closing braces of the `useSyncExternalStore` call and the function.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This hook is purely client-side state consumption.

- **Strengths:**
  - L17, L24: Uses `useSyncExternalStore` which is the correct React 18+ pattern for subscribing to external stores, handling concurrent mode correctly (tearing prevention).
  - L20: Depends on a centralized `interactionLifecycle` rather than adding per-component native listeners, which is a sound resource-saving pattern (L10–13 comment).

- **Issues, Bugs & Risks:**
  - L25–34: The actual code between lines 27–33 is partially collapsed in the source (lines 28–29 show `interactionLifecycle.register` and a comment, but lines 32–33 show `interactionLifecycle.isForeground` and a comment about the 3rd argument without showing the full `useSyncExternalStore` call structure). The code appears to have been extracted from a longer form where the three-argument `useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)` pattern is used, but the exact mapping of arguments is unclear from this slice — specifically, whether line 34 is the third argument or a separate variable.
  - L34: `interactionLifecycle.isForeground` is used as `getServerSnapshot`, but during SSR the foreground concept doesn't apply (React Native doesn't SSR in production). If used in a test environment with `renderToString`, this could behave unexpectedly. This is a minor risk since the app is React Native only.

- **Recommended Changes & Improvements:**
  - Ensure the `getServerSnapshot` argument returns a sensible default (e.g., `true`) rather than delegating to `isForeground` directly, unless `isForeground` is guaranteed to be safe during SSR.
  - Add a brief JSDoc `@returns` tag to the function signature for IDE tooltip clarity.

---

## `src/hooks/useDeferredActiveFlag.ts` (Lines 1–88 of 88)

- **Purpose:** A React hook that delays the "activation" of a boolean flag. When `active` becomes `true`, the hook waits `delayMs` (default 180ms) plus one animation frame before returning `true`. When `active` becomes `false`, it returns `false` immediately and cancels any pending timer/frame.

- **Why We Use It:** The header comment (L1–18) explains this prevents heavy work (network requests, WebView mounts) during rapid tab switching. If a user quickly taps through tabs, the debounce delay ensures heavy initialization only runs for the final tab they settle on, improving perceived performance.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File header comment. Describes the "turn ON after delay, turn OFF immediately" pattern, the default 180ms delay, and the rationale (smooth tab transitions without wasted heavy work).
  - **L20–21:** `import { useEffect, useState } from 'react'` — imports for side-effect timing and state management.
  - **L23–24:** `export function useDeferredActiveFlag(active: boolean, delayMs = 180)` — the hook signature. Takes a boolean `active` and optional `delayMs` defaulting to 180.
  - **L25–26:** `const [ready, setReady] = useState(active)` — initializes the internal `ready` state to the initial `active` value. This means if the component mounts with `active=true`, `ready` starts as `true` (no delay needed on first mount).
  - **L28–37:** `useEffect` body, first branch: if `!active`, immediately sets `ready` to `false` and returns `undefined` (no cleanup). L30 comment: "turn `ready` off right away and do not start any timer." This is the fast-exit path for deactivation.
  - **L39–40:** `let cancelled = false` — a local closure variable tracking whether the cleanup function has run, preventing stale callback invocations.
  - **L42–43:** `let frameId: number | null = null` — holds the `requestAnimationFrame` ID for potential cancellation during cleanup.
  - **L45–64:** `setTimeout` block: starts a timer for `delayMs` milliseconds. Inside the callback:
    - **L48:** Checks `typeof globalThis.requestAnimationFrame === 'function'` for cross-environment safety (phone, browser, test runner).
    - **L50–56:** If `rAF` exists, schedules a frame callback. Inside the frame callback, checks `!cancelled` before calling `setReady(true)`. This double-check ensures the state isn't updated if the component was deactivated/unmounted between the timeout firing and the frame executing.
    - **L58–59:** Returns early after scheduling `rAF` — the `setReady(true)` will happen in the frame callback, not here.
    - **L62–63:** Fallback for environments without `rAF` (e.g., simple test runners like Jest's default `jsdom`): sets `ready` to `true` immediately after the timeout.
    - **L64:** Timer delay is `delayMs`.
  - **L66–79:** Cleanup function returned by the effect:
    - **L69:** Sets `cancelled = true` to prevent late callbacks from updating state.
    - **L72:** `clearTimeout(timerId)` — cancels the pending timeout if it hasn't fired.
    - **L75–78:** If `frameId` was assigned (i.e., the timeout fired and `rAF` was scheduled), calls `globalThis.cancelAnimationFrame?.(frameId)` with optional chaining for safety.
  - **L81–82:** Dependency array: `[active, delayMs]` — re-runs the effect when either changes.
  - **L84–86:** Return statement: `return active && ready`. The comment explains the dual check: `active` ensures immediate `false` on deactivation (same render), while `ready` ensures the delay has elapsed. This is a clever pattern — even if `setReady(false)` hasn't taken effect yet, the `active &&` short-circuits immediately.
  - **L87–88:** Closing brace and EOF.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure client-side hook.

- **Strengths:**
  - L40, L52, L69: The `cancelled` flag pattern correctly prevents state updates after cleanup, a well-known React effect race condition mitigation.
  - L48: Cross-environment `requestAnimationFrame` check with graceful fallback for test runners.
  - L77: Optional chaining on `cancelAnimationFrame` prevents crashes in environments that provide `requestAnimationFrame` but not `cancelAnimationFrame` (unlikely but defensive).
  - L86: The `active && ready` return pattern ensures the hook returns `false` synchronously when `active` becomes `false`, even before the cleanup function runs.

- **Issues, Bugs & Risks:**
  - L26: `useState(active)` initializes `ready` to the *first* render's `active` value. If the component is remounted with `active=true`, `ready` starts as `true` — but the effect on L29 will also run, potentially setting `ready` twice (once via `useState` init, once via the effect). This is benign but could cause an unnecessary re-render on the first mount if the effect sets `ready` to the same value it already has (React batches same-value `setState` calls, so this is mitigated).
  - L46–64: If `active` transitions from `true` to `false` and back to `true` rapidly, a new `cancelled` and `frameId` are created, but the old cleanup function (L67–79) runs first, correctly cancelling old timers. This is correct behavior.
  - L58–59: The `return` inside the `setTimeout` callback (L59) exits only the timer callback, not the effect. This is correct but could confuse readers; the `return` is just exiting the timeout handler early after scheduling `rAF`.

- **Recommended Changes & Improvements:**
  - Consider adding a `useRef` for `delayMs` instead of the dependency array approach if `delayMs` changes frequently, to avoid unnecessary effect re-runs. However, this is likely fine since `delayMs` is a constant in practice.
  - Add a unit test verifying that rapid `true → false → true` transitions correctly cancel the first timer and start a new one.

---

## `src/hooks/useInvestorReadOnlySession.ts` (Lines 1–106 of 106)

- **Purpose:** Provides two mechanisms for enforcing read-only (investor) account restrictions: (1) `useInvestorReadOnlySession()` — a React hook returning `true` when the active broker session is a read-only investor login, enabling UI-level disabling of trade buttons; (2) `blockInvestorTradeAction()` — an imperative guard function that checks both Bar Replay mode and investor read-only status, showing appropriate alerts and returning `true` (blocked) or `false` (proceed).

- **Why We Use It:** Some broker accounts use a "read-only" investor password for compliance/auditing purposes. These users can view data but must not place trades. This hook provides the client-side UX layer to disable trade UI, while the comment at L17–18 notes the server independently enforces the restriction (`403 INVESTOR_READ_ONLY`). The defense-in-depth approach means even if the UI is bypassed, the server blocks unauthorized trades.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** File header comment. Explains the investor concept, the two helpers, and the server-side enforcement note.
  - **L21–28:** JSDoc block for the hook. References `login_type:"investor"` and `investor:true` as the session indicators, and notes `tradingErrors` maps server 403 responses.
  - **L29–30:** `import { useSyncExternalStore } from 'react'` — React 18 external store subscription.
  - **L32–33:** `import { subscribeActiveBrokerSession } from '../state/activeBrokerSession'` — imports the session change notifier.
  - **L35–36:** `import { requestInvestorPasswordPrompt } from '../state/investorPasswordPrompt'` — imports the function that shows the "User Password Required" popup.
  - **L38–53:** Imports from `react-native` (`Alert`) and from `../state/investorReadOnlySession`: `INVESTOR_READ_ONLY_MESSAGE`, `INVESTOR_READ_ONLY_TITLE`, `isActiveSessionInvestorReadOnly`. Also imports `isLiveTradingBlockedByReplay` and `REPLAY_TRADING_DISABLED_TOOLTIP` from `../features/bar-replay/liveOrderGuard` for replay-mode blocking.
  - **L55–60:** Re-exports `INVESTOR_READ_ONLY_MESSAGE`, `INVESTOR_READ_ONLY_TITLE`, `isActiveSessionInvestorReadOnly` so consumers can import everything from this single module rather than from multiple files.
  - **L62–65:** `const subscribe` — adapter function for `useSyncExternalStore`. Wraps `subscribeActiveBrokerSession` with a simple pass-through `onStoreChange` callback. This adds an extra indirection layer (the arrow function `() => onStoreChange()`) which is unnecessary but harmless.
  - **L67–79:** `export function useInvestorReadOnlySession(): boolean` — the main hook. Uses `useSyncExternalStore` with three arguments:
    - L72: `subscribe` — the adapter from L63.
    - L75: `isActiveSessionInvestorReadOnly` — the getSnapshot function, reading the current read-only status.
    - L78: `() => false` — server snapshot default, ensuring SSR/testing safety.
  - **L82–105:** `export const blockInvestorTradeAction` — the imperative guard:
    - L89: `_translate` parameter with default identity function — retained for backward compatibility with call sites that pass a translation function.
    - L92–95: If `isLiveTradingBlockedByReplay()` returns `true`, shows a Bar Replay alert and returns `true` (blocked). This is checked *first* to prioritize replay mode over investor status.
    - L98: If `!isActiveSessionInvestorReadOnly()`, returns `false` — normal trading accounts are allowed to proceed.
    - L101: Shows the investor password prompt popup via `requestInvestorPasswordPrompt()`.
    - L104: Returns `true` — action is blocked.
  - **L106:** EOF.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - References `403 INVESTOR_READ_ONLY` (L18, L27) as the server-side enforcement response. This is not called from this file but is documented as the server contract.

- **Strengths:**
  - L17–18, L27: Excellent defense-in-depth documentation: explicitly states the server independently rejects read-only trades, so this is UX-only.
  - L92–95: Bar Replay check is ordered *before* investor check, ensuring the more specific diagnostic (replay mode) takes priority.
  - L55–60: Re-export pattern simplifies consumer imports — a good module boundary design.
  - L89: Backward-compatible `_translate` parameter with default value prevents breaking existing call sites during migration.

- **Issues, Bugs & Risks:**
  - L63–65: The `subscribe` wrapper creates a new arrow function `() => onStoreChange()` for every subscription. While functional, this adds an unnecessary indirection. More critically, `subscribeActiveBrokerSession` likely expects a stable callback reference for proper unsubscribe semantics. If the `onStoreChange` identity changes across renders, this could cause subscription leaks. However, `useSyncExternalStore` handles this internally, so the risk is low.
  - L87–105: `blockInvestorTradeAction` is a plain function (not a hook), meaning it reads global/module-level state (`isActiveSessionInvestorReadOnly()`, `isLiveTradingBlockedByReplay()`). This is intentional (imperative guard pattern) but means it cannot be unit-tested via React rendering — it requires module-level mocking.
  - L39: `Alert` is imported from `react-native` but only used inside `blockInvestorTradeAction`, not inside the hook itself. This is fine but couples the function to React Native's native module system, making it untestable in pure JS environments.

- **Recommended Changes & Improvements:**
  - Consider moving `blockInvestorTradeAction` to a separate file (e.g., `investorTradeGuard.ts`) since it's an imperative function, not a React hook. Mixing hooks and imperative exports in the same file can confuse linting rules (e.g., `rules-of-hooks` may flag the non-hook function).
  - The `_translate` parameter (L89) appears unused in this function body — it's never called. If it's truly only for backward compatibility, add a comment explaining which call sites still pass it and when it can be removed.

---

## `src/hooks/useLatchedFlag.ts` (Lines 1–41 of 41)

- **Purpose:** A React hook that implements a "latch" pattern: once the input `value` becomes `true`, the returned value is permanently `true` for the component's lifetime, even if `value` later becomes `false`. Before `value` is ever `true`, the hook returns `false`.

- **Why We Use It:** The header comment (L11–15) explains the use case: expensive screens like the Chart WebView should be mounted once (on first tab open) and kept mounted forever, rather than being torn down and rebuilt on every tab switch. The latch ensures that once the Chart tab has been visited, it stays mounted. This is a "mount once, keep alive" pattern.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File header comment. Describes the latch pattern and its use case for expensive surfaces like Chart WebView.
  - **L18–19:** `import { useRef } from 'react'` — imports `useRef` for persistent storage across renders without triggering re-renders.
  - **L21–27:** JSDoc block: describes the latch behavior, mentions "deferred activation" (likely used in conjunction with `useDeferredActiveFlag`), and the Chart WebView use case.
  - **L28:** `export function useLatchedFlag(value: boolean): boolean` — the hook signature, taking a boolean and returning a boolean.
  - **L29–30:** `const latchedRef = useRef(value)` — creates a persistent ref initialized to the first render's `value`. If the component mounts with `value=true`, the latch starts as `true` (immediate activation without waiting for a future render).
  - **L32–36:** `if (value) { latchedRef.current = true; }` — on every render, if `value` is `true`, the ref is set to `true`. This is a side effect during render (not in a `useEffect`), which is intentional: the latch must be `true` on the *same render* that `value` first becomes `true`, not one render later.
  - **L38–39:** `return latchedRef.current` — returns the latched value. Once set to `true`, it never resets to `false` during the component's lifetime.
  - **L40–41:** Closing brace and EOF.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure client-side hook.

- **Strengths:**
  - L28–39: Minimal, clean implementation with no unnecessary state or effects — uses `useRef` instead of `useState` to avoid triggering re-renders when the value is latched.
  - L33–35: The side effect during render (not in `useEffect`) is correct for this pattern: the latch must be effective on the same render that `value` first becomes `true`.
  - L30: Initializing with `useRef(value)` means if the component mounts with `value=true`, the latch is immediately `true` without waiting for an effect.

- **Issues, Bugs & Risks:**
  - L33: Mutating a ref during render is technically safe in React (refs don't trigger re-renders), but it violates the "purity" principle that React recommends for render-phase code. In Strict Mode with React 18's double-rendering, the `if (value)` block runs twice, but since it's idempotent (setting `true` to `true`), this is harmless.
  - L28: The hook never resets. If the component unmounts and remounts, the latch resets because `useRef` creates a new ref. This is correct behavior (the latch is per-component-lifetime), but consumers should be aware that unmounting destroys the latched state.
  - No `useEffect` is used, which means the latch is synchronous with the render that sets `value=true`. This is the desired behavior for this pattern but differs from `useDeferredActiveFlag` which uses effects.

- **Recommended Changes & Improvements:**
  - Add a comment clarifying that the hook intentionally performs a side effect during render (ref mutation) and that this is safe because ref mutations don't trigger re-renders. This prevents future developers from "fixing" it by moving it into a `useEffect`.
  - Consider adding a `useDebugValue` call for React DevTools visibility: `useDebugValue(latchedRef.current)`.

---

## `src/hooks/useNextFrameValue.ts` (Lines 1–66 of 66)

- **Purpose:** A generic React hook that delays the propagation of a value by exactly one animation frame. It returns a "deferred" copy of the input `value` that updates one visual frame later, decoupling the tab-switch render from the heavy subscription/initialization work.

- **Why We Use It:** The header comment (L1–16) explains the performance problem: when a user taps a bottom tab, the tab switch and the new screen's heavy logic (WebSocket subscriptions, data fetching) competing in the same frame causes jank. By deferring the heavy work to the *next* frame, the tab switch feels instant (using stale-but-visible content), and the heavy initialization happens on the following frame.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File header comment. Explains the two-frame pattern: Frame 1 = tab switch with existing content, Frame 2 = heavy active-state update.
  - **L18–19:** `import { useEffect, useState } from 'react'` — `useState` for the deferred value, `useEffect` for scheduling the frame update.
  - **L21–22:** `import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame'` — imports a helper that schedules a callback after the next visual frame, with a safety timeout fallback for dropped frames.
  - **L24–30:** JSDoc block: explains the hook's role in tab screens (Chart, Quotes), the two-frame pattern, and how it removes heavy work from the tap's critical path.
  - **L31–32:** `export function useNextFrameValue<T>(value: T): T` — generic hook, works with any value type.
  - **L33–34:** `const [deferred, setDeferred] = useState(value)` — initializes the deferred state to the current `value`. On first render, `deferred === value`, so no frame delay is needed.
  - **L36–61:** `useEffect` with dependency `[deferred, value]`:
    - **L38–42:** Early return if `Object.is(deferred, value)` — uses strict equality (`Object.is`) to check if the deferred value already matches the incoming value. This prevents unnecessary frame scheduling when the values are already synchronized.
    - **L44–51:** Fallback for environments without `requestAnimationFrame`: directly calls `setDeferred(value)` synchronously and returns early. This handles Jest/test environments.
    - **L53–58:** Uses `scheduleAfterVisualFrame(() => setDeferred(value))` which wraps `requestAnimationFrame` with a ~100ms fallback timer (mentioned in the comment). Returns the cancel function for React's effect cleanup. The comment at L53–55 explains that dropped frames must not leave the screen permanently in a stale state.
    - **L60–61:** Dependency array `[deferred, value]` — watching both ensures that rapid back-and-forth changes (e.g., `A → B → A`) properly cancel stale pending updates. When `deferred` is updated by the frame callback, this triggers the effect again, but the `Object.is` check at L39 short-circuits it.
  - **L63–64:** `return deferred` — returns the one-frame-delayed value.
  - **L65–66:** Closing brace and EOF.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure client-side hook.

- **Strengths:**
  - L34: Initializing `useState(value)` means on first mount, `deferred === value` and the effect short-circuits — no unnecessary frame delay on initial render.
  - L39: `Object.is` comparison is more precise than `===` for edge cases (NaN, -0), though for typical boolean/string values `===` would suffice.
  - L53–58: The `scheduleAfterVisualFrame` helper provides a safety timeout fallback, preventing permanent staleness if the native frame is dropped (critical on low-memory devices).
  - L60–61: Including `deferred` in the dependency array is essential for correctness in rapid-change scenarios, even though it causes the effect to run after each deferred update.

- **Issues, Bugs & Risks:**
  - L61: The dependency `[deferred, value]` means every time `deferred` is updated by the frame callback, the effect re-runs. Since `deferred` now equals `value`, the `Object.is` check at L39 returns early, so this is just one wasted effect invocation per update cycle. This is a minor performance concern but negligible in practice.
  - L58: The returned cleanup function from `scheduleAfterVisualFrame` must correctly cancel both the `requestAnimationFrame` and any fallback timer. This is delegated to the utility, so correctness depends on `scheduleAfterVisualFrame`'s implementation.
  - Generic type `<T>` (L32): Works with objects, but `Object.is` uses reference equality for objects. If consumers pass object values that change identity but are semantically equal, every change will trigger a deferred update. For booleans/strings (the expected use case), this is fine.

- **Recommended Changes & Improvements:**
  - Add a TypeScript constraint or JSDoc note that this hook is most effective with primitive values (boolean, string) rather than objects, since `Object.is` uses reference equality for the early-return check.
  - Consider adding a `useDebugValue(deferred)` for React DevTools to visualize the frame-delayed value during debugging.

---

## `src/hooks/useTcpStatusPoller.ts` (Lines 1–167 of 167)

- **Purpose:** A battery-safe React hook that coordinates `AppState`, `NetInfo`, and `interactionLifecycle` to manage periodic TCP gateway status polling. It uses a shared-subscriber counting pattern to ensure only one set of native listeners exists regardless of how many components consume the hook. It probes `/api/tcp-client/status` when the app is in the foreground and the device is online.

- **Why We Use It:** The header comment (L1–13) explains the rationale: trading apps must monitor gateway latency to show connection health indicators, but naive polling wastes battery. This hook only polls when the screen is visible, the app is foregrounded, and the device is online. The shared lifecycle pattern (L42–49) ensures multiple components (e.g., Quotes + Chart) don't create duplicate listeners.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File header comment. Documents the purpose (battery-safe status polling), the three-way coordination (AppState, NetInfo, connectionLatency), and the behavior (pause when backgrounded, refresh on foreground recovery).
  - **L15–24:** Imports: `useCallback`, `useEffect` from React; `AppState`, `Platform`, `AppStateStatus` from react-native; `NetInfo` from `@react-native-community/netinfo`; `probeGatewayLatencyOnce`, `setConnectionNetworkOnline`, `subscribeConnectionLatency` from `connectionLatency`; `interactionLifecycle` from utils; `useAppForeground` from the sibling hook.
  - **L26–38:** `UseTcpStatusPollerOptions` interface: `enabled` (default true), `baseUrl` (server origin override), `brokerId` (X-Broker-ID header), `sessionId` (X-RTX5-Session header). These are passed through to `probeGatewayLatencyOnce`.
  - **L40:** `const SHARED_PROBE_DEBOUNCE_MS = 1_500` — 1.5-second debounce interval to prevent excessive probing.
  - **L42–49:** Module-level shared state variables:
    - `sharedSubscribers` (L42): Count of active hook consumers.
    - `sharedOnline` (L43): Cached network online status, defaults to `true`.
    - `sharedAppState` (L44): Current app state, initialized to `AppState.currentState`.
    - `sharedNetInfoUnsub` (L45): NetInfo event listener cleanup function.
    - `sharedAppStateSub` (L46): AppState event listener cleanup function.
    - `sharedNetInfoFetchGeneration` (L47): Generation counter to invalidate stale NetInfo.fetch() promises.
    - `lastSharedProbeAt` (L48): Timestamp of the last probe for debounce calculation.
    - `latestSharedProbeOptions` (L49): Most recent probe options for re-triggering probes.
  - **L51–52:** `isAppStateForeground`: Platform-aware foreground check — iOS treats `'inactive'` as foreground (Face ID, Control Center overlays), while Android treats only `'active'` as foreground.
  - **L54–67:** `triggerSharedProbe`: Triggers a latency probe. Guards: checks `sharedOnline`, `interactionLifecycle.isForeground()`, and `isAppStateForeground(sharedAppState)`. Debounces using `SHARED_PROBE_DEBOUNCE_MS` unless `force=true`. Calls `probeGatewayLatencyOnce(options)`.
  - **L69–129:** `acquireSharedTcpStatusLifecycle`: The core shared lifecycle manager:
    - **L72–74:** If options contain any non-undefined field, stores them in `latestSharedProbeOptions`.
    - **L76–77:** Increments `sharedSubscribers`. Only initializes listeners on first subscriber (`=== 1`).
    - **L78–79:** On first subscriber: captures current `AppState.currentState`, increments fetch generation counter.
    - **L81–92:** `NetInfo.fetch()` promise: checks generation counter and subscriber count to discard stale results. Computes `online` from `isConnected` and `isInternetReachable`. Updates `sharedOnline` and calls `setConnectionNetworkOnline`.
    - **L90–92:** `.catch()` silently swallows errors with a comment about test/dev environments.
    - **L94–101:** `NetInfo.addEventListener`: updates `sharedOnline` and triggers a probe when connectivity is recovered AND app is foreground.
    - **L103–112:** `AppState.addEventListener('change')`: ignores iOS `'inactive'` state (L104–107 comment: brief overlays like Face ID). Updates `sharedAppState`. Triggers probe on `'active'` when online and foreground.
    - **L115–128:** Cleanup function with `released` guard (L115–118) to prevent double-release. Decrements `sharedSubscribers`, and when reaching 0, tears down all native listeners and resets state.
  - **L131–166:** `useTcpStatusPoller` hook:
    - **L137–138:** Composes `useAppForeground()` with the `enabled` parameter to compute `effectiveEnabled`.
    - **L140–143:** `refreshNow` callback: forced probe (`force=true`) bypassing debounce, guarded by `effectiveEnabled`.
    - **L145–163:** Main effect: subscribes to `connectionLatency`, acquires shared lifecycle, optionally triggers initial probe if custom options are provided. Cleanup unsubscribes latency and releases shared lifecycle.
    - **L165:** Returns `{ refreshNow }` for manual refresh capability.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `/api/tcp-client/status` — the TCP gateway status endpoint (L4). Probed via `probeGatewayLatencyOnce`.
  - Headers: `X-Broker-ID` (L33), `X-RTX5-Session` (L36) — passed through to the probe function.
  - No direct HTTP calls in this file; delegates to `probeGatewayLatencyOnce`.

- **Strengths:**
  - L42–49, L76–77, L119–127: The shared-subscriber counting pattern is a robust solution to the "multiple consumers, one listener set" problem. The `released` guard (L115–118) prevents double-decrement bugs.
  - L47, L79, L83: The `sharedNetInfoFetchGeneration` counter correctly invalidates stale `NetInfo.fetch()` promises that resolve after a newer subscriber has taken over.
  - L51–52: Platform-aware foreground detection handles iOS `'inactive'` state correctly, preventing false "backgrounded" states during Face ID prompts.
  - L62: The 1.5-second debounce (`SHARED_PROBE_DEBOUNCE_MS`) with a `force` escape hatch balances battery conservation with responsiveness.
  - L104–107: iOS-specific handling of `'inactive'` state prevents unnecessary probe interruptions during transient UI overlays.

- **Issues, Bugs & Risks:**
  - L42–49: Module-level mutable state (`sharedSubscribers`, `sharedOnline`, etc.) is shared across all instances of the hook. In React's concurrent mode or with hot reloading, stale module state could cause unexpected behavior. The `released` guard mitigates double-release but doesn't protect against hot-reload scenarios where the module is re-evaluated.
  - L90–92: The `.catch()` silently swallows all errors. In production, a persistent `NetInfo.fetch()` failure (e.g., permissions issue) would be invisible. Consider adding a `console.warn` for diagnostic purposes.
  - L140–143: `refreshNow` is wrapped in `useCallback` with `[baseUrl, brokerId, effectiveEnabled, sessionId]` dependencies, but it calls `triggerSharedProbe` which is a module-level function — the `useCallback` wrapping is correct for stable reference propagation to consumers.
  - L148: `subscribeConnectionLatency(() => {})` — subscribes with an empty callback. The purpose appears to be keeping the latency store's subscriber count above zero to prevent cleanup/teardown. This is a subtle dependency that could break if the store's lifecycle management changes.
  - L155–157: `triggerSharedProbe` is called only if `baseUrl || brokerId || sessionId` is truthy. If all are undefined (the default case), no initial probe is triggered — the hook relies solely on NetInfo and AppState events for the first probe. This may be intentional but could delay the first status check on mount.

- **Recommended Changes & Improvements:**
  - L90–92: Add `console.warn('[TcpStatusPoller] NetInfo.fetch failed', error)` instead of silently swallowing errors, to aid debugging in production.
  - L148: Add a comment explaining *why* `subscribeConnectionLatency(() => {})` is called with an empty callback — if the purpose is to keep the latency store alive, document that explicitly.
  - Consider extracting the module-level shared state into a dedicated singleton module (e.g., `tcpStatusPollerShared.ts`) to separate the shared lifecycle management from the hook, improving testability and reducing the hook file's cognitive load.
  - Add a JSDoc `@example` showing typical usage: `const { refreshNow } = useTcpStatusPoller({ enabled: isTabFocused })`.

---

## `src/hooks/useTradeFacingData.ts` (Lines 1–53 of 53)

- **Purpose:** A React hook that manages the live data lifecycle for trading screens. When both the screen is `active` AND the user is logged in, it ensures the broker WebSocket connection is open and triggers `bootstrapApp()` to load initial account data (positions, orders, instruments, market status).

- **Why We Use It:** Trading screens need real-time data to function. This hook centralizes the "when should I start receiving live data?" logic into a single reusable hook, so individual trading screens don't each duplicate WebSocket connection management and bootstrap logic. It's the glue between user authentication state and the real-time data layer.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment. Describes the dual-condition gating (`active` + `isLoggedIn`), the WebSocket connection, and the `bootstrapApp()` call for initial data loading.
  - **L16–17:** `import { useEffect } from 'react'` — for side-effect management.
  - **L19–20:** `import { brokerRealtimeService } from '../api/ws/BrokerRealtimeService'` — the WebSocket service for real-time broker events (account updates, order fills, position changes).
  - **L22–23:** `import { bootstrapApp } from '../services/bootstrapApp'` — the initial data loader that fetches account summary, open trades, orders, symbols, and market status.
  - **L25–26:** `import { useUserPreferences } from '../state/userPreferences'` — the user preferences store, used to check `isLoggedIn`.
  - **L28–29:** `export function useTradeFacingData(active = true)` — the hook signature. `active` defaults to `true` if not provided.
  - **L30–31:** `const isLoggedIn = useUserPreferences((state) => state.isLoggedIn)` — selects only the `isLoggedIn` field to minimize re-renders. The comment explains this is intentional for re-run optimization.
  - **L33–51:** `useEffect` with `[active, isLoggedIn]` dependencies:
    - **L35–39:** Guard clause: if `!active || !isLoggedIn`, returns early (no `undefined` cleanup). This prevents WebSocket connections and bootstrap calls when the screen is inactive or the user is logged out.
    - **L41–42:** `brokerRealtimeService.connect()` — ensures the WebSocket connection is established. The `connect()` method is likely idempotent (safe to call multiple times).
    - **L44–48:** `void bootstrapApp().catch(...)` — fire-and-forget initial data fetch. The `void` operator explicitly marks the promise as intentionally unhandled. The `.catch()` logs errors via `console.error` with a `[TradeFacingData]` prefix for easy grep-ability.
    - **L50–51:** Dependency array `[active, isLoggedIn]` — re-runs when either changes, handling login/logout transitions and tab focus/blur.
  - **L52–53:** Closing brace and EOF.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Calls `brokerRealtimeService.connect()` which opens a WebSocket connection (URL configured internally in `BrokerRealtimeService`).
  - Calls `bootstrapApp()` which performs REST API calls to load account data (URLs configured internally in `bootstrapApp`).
  - No direct URL/endpoint definitions in this file — delegates to imported services.

- **Strengths:**
  - L31: Selective state subscription (`state.isLoggedIn` only) prevents unnecessary re-renders when other user preference fields change.
  - L44–48: Error handling with `console.error` and a prefixed tag `[TradeFacingData]` makes debugging easier in production logs.
  - L35–39: The dual-condition guard (`!active || !isLoggedIn`) correctly prevents resource waste — no WebSocket connections for inactive screens or logged-out states.

- **Issues, Bugs & Risks:**
  - L34–51: The `useEffect` has no cleanup function (returns `undefined`). This means when `active` becomes `false` or `isLoggedIn` becomes `false`, the effect runs but does nothing — it doesn't disconnect the WebSocket or cancel pending bootstrap calls. If the user logs out while `bootstrapApp()` is in-flight, the bootstrap promise will resolve and potentially update state for a logged-out session. This is a **race condition risk**.
  - L42: `brokerRealtimeService.connect()` is called without checking if it's already connected. If `connect()` is not idempotent (e.g., creates duplicate WebSocket connections on repeated calls), this could cause resource leaks. The comment says "Start (or ensure)" which implies idempotency, but this is an assumption.
  - L44: `void bootstrapApp().catch(...)` — the `.catch()` only logs the error but doesn't retry or surface the failure to the UI. If `bootstrapApp()` fails silently, the trading screen will show stale/empty data with no user feedback.
  - No cleanup function means there's no way to abort in-flight `bootstrapApp()` requests when the component unmounts or `active` becomes `false`. This could cause state updates on unmounted components (React warning in development, potential memory leak in production).

- **Recommended Changes & Improvements:**
  - **Critical:** Add a cleanup function to the `useEffect` that handles the case where `active` or `isLoggedIn` becomes `false`. At minimum, use an `AbortController` or a `cancelled` flag to prevent stale bootstrap results from updating state after logout.
  - **Important:** Surface bootstrap failures to the UI (e.g., via an error state or toast notification) rather than only logging to console. Consider adding an error callback parameter or using a context-based error reporting mechanism.
  - **Defensive:** Add an `isConnected` check or guard inside `brokerRealtimeService.connect()` to ensure idempotency, or document the idempotency contract explicitly.
  - Consider adding a `useRef` to track whether the effect is still active, similar to the `useDeferredActiveFlag` pattern, to prevent stale updates.


---
<!-- chunk:m09-c007 in=8810 out=1611 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 1–274 of 2873)

- **Purpose:** This file defines lazily loaded, non-English core translation dictionaries for a multi-language mobile trading application (RTX5). It contains a comprehensive set of UI string translations for at least 14 languages—Spanish, Portuguese, French, German, Italian, Russian, Turkish, Arabic, Hindi, Bengali, Chinese, Japanese, Korean, and Indonesian—covering navigation labels, settings, account details, trading terms, and UI controls. It is explicitly split from the main `translations.ts` to avoid parsing overhead on cold start for English users.
- **Why We Use It:** This pattern is used for **lazy loading and performance optimization**. By isolating non-English translation tables (totaling ~240 KB), the application avoids allocating and parsing these large data structures during the initial Frame 0 render for users whose default language is English. This significantly improves startup time and reduces memory consumption on mobile devices. Consumers are language-specific UI components that dynamically import the required dictionary based on the user's preference settings.
  
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L7:** Standard TypeScript header comment block. Clearly explains the file's role: lazily loaded non-English core translation tables. Notes the rationale: avoiding the parsing of ~240 KB of data on cold start for English users.
  - **L9–L10:** Imports `LanguageCode` type from state management and `Dictionary` type from the main translations file, establishing type safety for the translation keys and values.
  - **L12–L25:** Defines the Spanish (`es`) translation dictionary. Maps core navigation items (`Quotes`, `Chart`, `Trade`) and settings sections. Includes localized strings for account management (`New Account`, `Accounts`) and UI actions (`Cancel`, `Save`).
  - **L27–L40:** Defines the Portuguese (`pt`) translation dictionary. Mirrors the structure of `es`, providing accurate translations for trading terms like `Negociar` (Trade) and `Cotações` (Quotes).
  - **L42–L55:** Defines the French (`fr`) translation dictionary. Covers navigation and settings, using terms like `Cotations` (Quotes) and `Operar` (Trade).
  - **L57–L70:** Defines the German (`de`) translation dictionary. Includes standard German trading terminology (`Handeln`, `Kurse`, `Einstellungen`).
  - **L72–L85:** Defines the Italian (`it`) translation dictionary. Provides translations for `Quotazioni` (Quotes) and `Operare` (Trade).
  - **L87–L100:** Defines the Russian (`ru`) translation dictionary. Uses Cyrillic script for terms like `Котировки` (Quotes) and `Торговля` (Trade).
  - **L102–L115:** Defines the Turkish (`tr`) translation dictionary. Includes localized strings such as `Fiyatlar` (Quotes) and `İşlem` (Trade).
  - **L117–L130:** Defines the Arabic (`ar`) translation dictionary. Uses Arabic script for navigation and settings (`الأسعار`, `الإعدادات`).
  - **L132–L145:** Defines the Hindi (`hi`) translation dictionary. Includes Devanagari script translations for `भाव` (Quotes) and `ट्रेड` (Trade).
  - **L147–L160:** Defines the Bengali (`bn`) translation dictionary. Provides Bengali script translations for `কোটস` (Quotes) and `ট্রেড` (Trade).
  - **L162–L175:** Defines the Chinese (`zh`) translation dictionary. Uses Simplified Chinese characters for `行情` (Quotes) and `交易` (Trade).
  - **L177–L190:** Defines the Japanese (`ja`) translation dictionary. Includes Katakana and Kanji for `レート` (Quotes) and `トレード` (Trade).
  - **L192–L205:** Defines the Korean (`ko`) translation dictionary. Uses Hangul for `시세` (Quotes) and `거래` (Trade).
  - **L207–L220:** Defines the Indonesian (`id`) translation dictionary. Provides Latin script translations for `Kuotasi` (Quotes) and `Trading`.
  - **L222–L274:** Defines the `appSurface` object, a `Record<LanguageCode, Dictionary>`. This aggregates the individual language dictionaries (`es`, `pt`, `fr`, etc.) into a single lookup structure. It initializes `en` as an empty object (implying English is the fallback/source), and populates the other keys with their respective translation dictionaries defined above.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **Performance Optimization (L1–L7):** The explicit separation of non-English translations is a strong performance pattern for mobile apps, directly addressing cold start time and memory usage.
  - **Type Safety (L9–L10):** Using strict TypeScript types (`LanguageCode`, `Dictionary`) ensures that translation keys match the source definitions.
  - **Comprehensive Coverage (L12–L220):** The file provides extensive translation coverage for 14 distinct languages, supporting a global user base.
  - **Clear Structure (L222–L274):** The `appSurface` aggregation allows for efficient runtime lookup based on the user's selected language code.

- **Issues, Bugs & Risks:**
  - **Potential Translation Mismatch (L225–L274):** The `appSurface` object maps specific keys (e.g., `Login`, `Balance`) to dictionaries. If the main `translations.ts` file adds or renames keys, these specific dictionaries might become stale or incomplete, leading to fallback issues or missing text in the UI.
  - **Hardcoded Language Mapping (L222):** While using `Record<LanguageCode, Dictionary>` is type-safe, it relies entirely on `LanguageCode` being perfectly accurate. If a new language is added to the type but not to this file, the app might crash or fail to render if it assumes all keys in the record are present.
  - **Maintenance Overhead (L12–L220):** Maintaining 14+ separate dictionary objects manually is error-prone. A key added in `es` might be forgotten in `fr`, leading to inconsistent UI behavior.

- **Recommended Changes & Improvements:**
  - **Automated Translation Management:** Integrate with a translation management system (TMS) like Crowdin or Lokalise to automatically generate these dictionary files from a single source of truth, reducing manual sync errors.
  - **Dynamic Loading Verification:** Ensure the module loading logic in the consuming components correctly handles `Promise` resolution for these large objects to prevent UI blocking during language switches.
  - **Key Consistency Check:** Add a build-time linting rule or test that verifies all keys in `appSurface` match the keys in the source `en` dictionary to prevent "missing translation" bugs.
  - **Memory Profiling:** Monitor the memory footprint when switching languages to ensure the "lazy loading" actually results in the expected garbage collection of unused language packs.


---
<!-- chunk:m09-c008 in=9900 out=2409 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 275–548 of 2873)

- **Purpose:** This file slice contains two distinct translation dictionary structures within a broader internationalization (i18n) module for the RTX5 mobile trading application. The first dictionary (lines 275–406) provides translations for "core" trading terminology (e.g., Login, Balance, Positions, Orders) across multiple locales. The second dictionary (`screenSurface`, lines 408–548) provides translations for screen-level UI strings (e.g., button labels, status messages, confirmation dialogs) also across multiple locales. These dictionaries map canonical English key strings to locale-specific translations, enabling runtime language switching throughout the app.

- **Why We Use It:** This i18n pattern allows the app to serve a global user base by translating all user-visible text without requiring code changes per locale. The split into `coreTranslations` and `screenSurface` separates domain/trading terminology from UI chrome strings, making maintenance cleaner. Consumers are React components that call `t(key)` or equivalent lookup functions to render localized text at runtime.

- **Line-by-Line & Comment Walkthrough:**
  - **L275:** Closes the preceding locale block (likely a prior language's translation object).
  - **L276–288:** Italian (`it`) locale block for core trading terms. Contains translations for Login, Contest Login, One Click Trading, Colors, History Filter, Chart Schema & Colors, Account Summary, Balance, Account ID, Symbol, Deposit, Closed P/L, Swap, Commission, Range, Net P/L, Sort By, Filled, Win Rate, Trades, Trade Records, records, No history records, Floating Profit/Loss, Equity, Margin, Free Margin, Margin Level, Credit, Positions, Orders, Deals, open, lots, Bulk, All symbols, Default, Ticket, Type, Volume, Open Time, Close Time, Profit, All time.
  - **L289–301:** Russian (`ru`) locale block for core trading terms. Same key set translated to Russian Cyrillic script.
  - **L302–314:** Turkish (`tr`) locale block for core trading terms. Keys use Turkish-specific variants: "Contest Login" instead of "Contest Login", "One Click Trading" instead of "One Click Trading", "Trades" instead of "Trade", "Trade Records" vs "Trade Records", "Orders" vs "Orders", "Open Time" vs "Open Time", "Close Time" vs "Close Time" — these are **different key names** than the English/Italian/Russian blocks.
  - **L315–327:** Arabic (`ar`) locale block for core trading terms. Full RTL language coverage with appropriate financial terminology.
  - **L328–340:** Hindi (`hi`) locale block for core trading terms. Devanagari script translations for trading terms.
  - **L341–353:** Bengali (`bn`) locale block for core trading terms. Bengali script translations.
  - **L354–366:** Chinese (`zh`) locale block for core trading terms. Simplified Chinese translations.
  - **L367–379:** Japanese (`ja`) locale block for core trading terms. Japanese translations including proper Katakana for financial terms.
  - **L380–392:** Korean (`ko`) locale block for core trading terms. Korean Hangul translations.
  - **L393–405:** Indonesian (`id`) locale block for core trading terms. Indonesian/Bahasa translations.
  - **L406:** Closes the core translations object with `};`.
  - **L408:** Declares `screenSurface` as `Record<LanguageCode, Dictionary>` — a new translation dictionary for screen-level UI strings.
  - **L409:** English (`en`) locale for screenSurface is an empty object `{}`, meaning English is the fallback/source language and no translation overrides are needed.
  - **L410–431:** Spanish (`es`) locale block for screenSurface. Contains keys like "Today", "Last week", "Apply Custom Range", "Create a trade report", "Loading positions...", "No open positions", "Bulk Operations", "Close All Positions", "Close Profitable Positions", "Close Losing Positions", "Close Buy Positions", "Close USDJPY Positions", "Close position", "Close By", "Modify position", "Bulk Operations...", "Account", "unknown", "your active trades will appear here", "Waiting for active trading account", "High Importance News", "Economic Calendar", "Sign in to MQL5.community", "Light/Dark Mode toggle", "Passcode Generator", "Scan to connect or log in", "Scan code to connect", "Contact our dedicated team", "FAQs & Documentation", "No settings found matching", "Connected", "Demo", "Real", "Server", "Secure", "Drawings", "One-Click", "On", "Off", "Light Mode", "Dark Mode", "Logout", "Are you sure you want to logout? You will need to sign in again.", "Scanned Success".
  - **L432–453:** Portuguese (`pt`) locale block for screenSurface. Same key set as Spanish.
  - **L454–475:** French (`fr`) locale block for screenSurface. Same key set.
  - **L476–497:** German (`de`) locale block for screenSurface. Same key set.
  - **L498–519:** Italian (`it`) locale block for screenSurface. Same key set.
  - **L520–541:** Russian (`ru`) locale block for screenSurface. Same key set.
  - **L542–548:** Turkish (`tr`) locale block for screenSurface — **incomplete** in this slice. Only includes keys up to "Close Losing Positions" (line 548), with the remainder presumably continuing in the next segment beyond line 548.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side i18n data file with no network calls, API endpoints, or protocol definitions.

- **Strengths:**
  - **Comprehensive locale coverage (L276–405):** 9 non-English locales (it, ru, tr, ar, hi, bn, zh, ja, ko, id) for core terms plus 7+ locales for screenSurface demonstrates thorough internationalization planning for a global trading platform.
  - **Consistent key structure (L408):** Using `Record<LanguageCode, Dictionary>` TypeScript type annotation enforces that every supported language code in the type system has a corresponding translation entry, providing compile-time safety.
  - **Empty English fallback (L409):** Setting `en: {}` for screenSurface is a clean pattern — the English source strings serve as the fallback when no locale-specific key matches, avoiding unnecessary duplication.
  - **Domain-appropriate translations (L280–285, L292–298):** Financial terminology is correctly localized (e.g., Russian "Маржа" for Margin, Arabic "الهامش" for Margin) showing domain expertise in localization.

- **Issues, Bugs & Risks:**
  - **Inconsistent key names across locales (L302–314 vs L276–288):** The Turkish (`tr`) core block uses `"Contest Login"` (space-separated) while Italian/Russian use `'Contest Login'` (also space-separated) — but more critically, Turkish uses `'One Click Trading'` (two-word key) while other locales use `'One Click Trading'` consistently. Additionally, Turkish uses `'Trades'` (plural) at L308 while Italian/Russian use `'Trades'` — however the Turkish block also has `'Orders'` at L311 which does NOT appear in any other core locale block. Similarly `'Open Time'`/`'Close Time'` keys in Turkish (L313) differ from `'Open Time'`/`'Close Time'` in other locales. This key mismatch will cause **missing translations at runtime** — the lookup function will fail to find a match for the canonical key.
  - **Incomplete Turkish screenSurface (L542–548):** The Turkish locale for `screenSurface` is cut off at line 548 with only partial key coverage. If this is truly the end of the file rather than a segment boundary, subsequent keys like "Close Buy Positions", "Close USDJPY Positions", "Logout", "Scanned Success" etc. will be missing, causing untranslated strings to appear for Turkish users.
  - **No validation/fallback mechanism visible (L408–548):** The dictionary structure relies entirely on external code to handle missing keys. There's no built-in fallback chain (e.g., fallback to English, then fallback to first available locale).
  - **Potential encoding concerns (L315–327):** Arabic text in a TypeScript file could face issues with certain bundlers or editors that don't handle UTF-8 BOM or RTL text properly in source files.
  - **Maintenance burden (L275–548):** With 10+ locales × 2 dictionary types, adding a new translation key requires updating every locale block. There's no evidence of a validation step or test suite to catch missing translations.

- **Recommended Changes & Improvements:**
  1. **Normalize key names across all locale blocks (L302–314):** Ensure Turkish core translation keys exactly match the canonical English key names used in other locales. Specifically, verify whether `'Contest Login'` vs `'Contest Login'`, `'One Click Trading'` vs `'One Click Trading'`, `'Trades'` vs `'Trade'`, `'Orders'` vs `'Orders'`, `'Open Time'`/`'Close Time'` vs `'Open Time'`/`'Close Time'` are intentional or bugs.
  2. **Add a compile-time key exhaustiveness check:** Create a TypeScript utility type that enforces all locale objects contain exactly the same key set, catching mismatches at build time rather than runtime.
  3. **Implement a fallback chain:** Add a runtime lookup function that tries `translations[locale][key]` → `translations['en'][key]` → `key` (the raw English key as last resort) to gracefully handle missing translations.
  4. **Add automated translation coverage tests:** Create a test that iterates all locales and asserts each contains the exact same set of keys, failing the build if any locale is missing keys or has extra keys not present in the source locale.
  5. **Consider separating financial domain terms from UI chrome terms more strictly:** The current split between core and screenSurface is good but could be further refined — terms like "Login" appear in core but "Logout" appears in screenSurface, which is an inconsistent separation boundary.


---
<!-- chunk:m09-c009 in=9595 out=1776 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 549–822 of 2873)
- **Purpose:** This file segment provides core translation dictionaries for multiple languages (Turkish, Arabic, Hindi, Bengali, Chinese, Japanese, Korean, Indonesian) covering trading terms, UI labels, and account-related strings, alongside a separate language preference surface mapping.
- **Why We Use It:** Centralized i18n dictionary ensures consistent localized strings across the RTX5 mobile trading terminal UI. Separating `languagePreferenceSurface` and `accountAndHistoryDetailSurface` enables modular, lazy-loadable translation chunks for different app features.
- **Line-by-Line & Comment Walkthrough:**
  - **L549–563:** Turkish (`tr`) translations for position management ("Close Buy Positions", "Close USDJPY Positions"), bulk operations, account labels, active trade placeholders, news/calendar, MQL5 sign-in, theme toggle, passcode generator, QR scanning, FAQ links, connection status (Connected/Demo/Real), mode labels (Light/Dark), logout confirmation, and scan success.
  - **L564–585:** Arabic (`ar`) translations for the same set of keys. Covers date range filters (Today, Last week, Last month, Last 3 months, Last 6 months, Last year, Custom, Single, Week), custom range application, trade report creation, position loading, bulk close operations, account info, news, calendar, sign-in, theme toggle, passcode generator, QR scanning, FAQ, connection status, mode labels, logout confirmation, and scan success.
  - **L586–607:** Hindi (`hi`) translations for the same key set. Notable: 'Close By' is left untranslated as `'Close By'` (line 594) — a potential i18n gap.
  - **L608–629:** Bengali (`bn`) translations for the same key set. Line 628 includes an extra key `'Language Preference': 'ভাষা পছন্দ'` that is absent from the `tr` block (line 549–563), indicating inconsistent key coverage across locales.
  - **L630–651:** Chinese (`zh`) translations. Notable: 'Close By' translated as '对冲关闭' (hedge close) which is domain-appropriate financial terminology.
  - **L652–673:** Japanese (`ja`) translations. Uses '決済' (settlement) for "Close" consistently, which is standard Japanese trading terminology.
  - **L674–695:** Korean (`ko`) translations. Uses '청산' (liquidation) for "Close", standard Korean financial term.
  - **L696–717:** Indonesian (`id`) translations. Uses mixed English/local terms (e.g., 'Trades' kept as English loanword in lines 702–703, 'Demo', 'Real' kept as English in line 713).
  - **L718–719:** Closes the main translation dictionary object (likely named something above line 549) with `};` on line 718.
  - **L720–736:** `languagePreferenceSurface` — a `Record<LanguageCode, Dictionary>` mapping for language preference UI strings. English (`en`) has an empty object (line 721), meaning English is the fallback/source language. Contains 'Language Preference' and 'Standard' keys for 13 non-English locales (es, pt, fr, de, it, ru, tr, ar, hi, bn, zh, ja, ko, id).
  - **L738–822:** `accountAndHistoryDetailSurface` — a `Record<LanguageCode, Dictionary>` for account management and trade history strings. English (`en`) is again empty (line 739). Covers keys like 'Live', 'Connect account', 'Login Real Account', 'Login Contest Account', 'Open Demo Account', 'Certification', password change/clear, 'Delete account', 'Other Accounts', 'Leverage', 'Gateway', 'Closed Trade History', 'Lots', 'History Snapshot', 'Estimated Deposit', 'Profitable', 'Losing', 'Buy Trades', 'Sell Trades', 'lots total', 'break-even', 'Contribution', 'Net Closed P/L', 'Gross Winners', 'Gross Losers', 'Closed History P/L', 'Top Movers', and 'No position contributors available yet.' — with translations for es, pt, fr, de, it, and partially ru (line 820–822 is truncated mid-entry).
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - Comprehensive multi-language coverage (L549–717) with 8 locales for core translations plus 14 locales for the preference/account surfaces.
  - Clean separation of concerns: `languagePreferenceSurface` (L720) and `accountAndHistoryDetailSurface` (L738) are distinct from the main dictionary, enabling modular loading.
  - Empty English objects (L721, L739) serve as intentional fallback markers for the source locale.
  - Domain-appropriate financial terminology in Asian locales (e.g., '決済' in Japanese L657, '청산' in Korean L679).
- **Issues, Bugs & Risks:**
  - **Inconsistent key coverage:** Bengali (L628) has an extra key `'Language Preference'` not present in Turkish (L549–563) or other locale blocks before L564, suggesting either missing keys in some locales or an orphaned key in others.
  - **Untranslated string in Hindi:** L594 leaves `'Close By'` as `'Close By'` in English, which is inconsistent with the localization intent — other locales translate this key.
  - **Mixed language in Indonesian:** L702–703 use English loanwords ('Trades') within Indonesian sentences, and L713 keeps 'Demo' and 'Real' untranslated, which may confuse Indonesian-speaking users expecting full localization.
  - **Truncated slice:** L822 cuts off mid-entry for the Russian (`ru`) locale in `accountAndHistoryDetailSurface`, meaning the audit is incomplete for this dictionary.
  - **No `tr` entry for 'Language Preference':** The Turkish block (L549–563) does not include `'Language Preference'` unlike the Bengali block (L628), indicating potential missing translations in the core dictionary.
  - **German encoding issue:** L790 uses `'Demokonto offnen'` and L793 uses `'Konto loschen'` — these are missing umlauts (should be 'öffnen', 'löschen'), indicating either a data entry error or intentional ASCII fallback that should be documented.
- **Recommended Changes & Improvements:**
  - Add a CI/lint check to validate that all locale blocks contain the same set of keys (parity check), preventing missing translation keys like the `'Language Preference'` gap between `tr` and `bn`.
  - Fix Hindi L594: translate `'Close By'` into Hindi rather than leaving it in English.
  - Review Indonesian L702–703 and L713 for consistency — decide whether English financial terms ('Trades', 'Demo', 'Real') are intentionally kept or should be localized.
  - Correct German translations at L790 (`öffnen`), L793 (`löschen`), L794 (`geändert`), L796 (`für`), L797 (`Übersicht`), L798 (`Trades` → `Trades`/`Geschäfte`), L800 (`geschlossen`), L802 (`fügbar`) to use proper UTF-8 characters.
  - Consider using a typed key schema (e.g., TypeScript union type of all translation keys) to enforce key completeness at compile time across all locale blocks.


---
<!-- chunk:m09-c010 in=9636 out=806 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 823–1096 of 2873)

- **Purpose:** This file segment provides the core translation dictionaries for multiple locales within the i18n system, enabling multilingual support for the trading application interface. It includes translations for account management, trading operations, certification information, and calculator functionality.
- **Why We Use It:** This i18n pattern exists to support international users by providing localized text for the RTX5 trading terminal. The dictionaries are consumed by React components through a translation framework, allowing the UI to adapt to user language preferences without code changes.
- **Line-by-Line & Comment Walkthrough:**
  - **L823–L834:** Russian language dictionary (`ru`) containing translations for account management and trading history features. Key entries include certification info, password management (master/investor), account operations, trade history summaries with P/L calculations, and buy/sell trade counters.
  - **L835:** Closing brace for the Russian language object.
  - **L836–L851:** Turkish language dictionary (`tr`) with similar account and trading translations, including password management, trade history, and buy/sell terminology.
  - **L852–L867:** Arabic language dictionary (`ar`) providing RTL-compatible translations for account operations, certification, and trading metrics.
  - **L868–L883:** Hindi language dictionary (`hi`) with translations for account management, password operations, and trading terminology.
  - **L884–L899:** Bengali language dictionary (`bn`) covering account operations, certification info, and trading metrics in Bengali script.
  - **L900–L915:** Chinese language dictionary (`zh`) with simplified Chinese translations for account management, trade history, and financial metrics.
  - **L916–L931:** Japanese language dictionary (`ja`) providing Japanese translations for account operations, password management, and trading terminology.
  - **L932–L947:** Korean language dictionary (`ko`) with Korean translations for account management, certification, and trading metrics.
  - **L948–L963:** Indonesian language dictionary (`id`) covering account operations and trading terminology in Indonesian.
  - **L964–L1094:** Calculator surface dictionary (`calculatorSurface`) starting with empty English object (`en: {}`) and including translations for calculator-specific UI elements across multiple languages: Spanish, Portuguese, French, German, Italian, Russian, Turkish, Arabic, Hindi, Bengali, Chinese, Japanese, Korean, and Indonesian. Each contains calculator labels, buy/sell buttons, market data terminology, and margin/swap calculations.
  - **L1096:** Beginning of a new `liveUiSurface` dictionary (not shown in this segment).
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice - this is purely a translation dictionary file with no network communication.
- **Strengths:** 
  - Comprehensive multilingual support covering 14+ languages (L823-L1094)
  - Consistent translation key naming convention across all languages
  - Proper organization with separate dictionaries for different UI contexts (account/trading vs calculator)
  - Support for RTL languages (Arabic) and CJK languages
- **Issues, Bugs & Risks:** None observed in this slice - the translation dictionaries appear well-structured and consistent.
- **Recommended Changes & Improvements:** 
  - Consider adding translation validation to ensure all language dictionaries contain identical key sets
  - Add fallback mechanisms for missing translations
  - Consider extracting common trading terms into a shared base dictionary to reduce duplication across languages


---
<!-- chunk:m09-c011 in=8038 out=4006 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 1097–1301 of 2873)

- **Purpose:** This file segment provides localized translation strings for six languages (English, Spanish, Portuguese, French, German, Italian, and partially Russian) covering UI labels for a trading terminal application. It handles market data display (server time, ping, bid/ask), watchlist management, instrument search, chart controls (drawing tools, volume bars, crosshairs), order entry (buy/sell limits, stop-loss, take-profit), and drawing tool operations (lock, unlock, delete). This is the internationalization (i18n) layer enabling multi-language support for the RTX5 mobile trading application.

- **Why We Use It:** This pattern centralizes all translatable UI strings into a single locale-keyed object structure, enabling runtime language switching without code changes. The consumer is typically a translation function (e.g., `t('key')`) used across React Native components. The structure supports OTA updates since translation payloads can be updated independently of application logic. It is critical for reaching non-English-speaking trader demographics in Latin America, Europe, and CIS regions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1097:** Empty English (`en`) locale object `{}`. This means English is the fallback/default locale — untranslated strings display as their English keys, and the `en` entry intentionally has no overrides.
  - **L1098–1136:** Spanish (`es`) locale block. Covers status bar labels (`Updated`, `Server Time`, `Ping`, `Trade Time`, `Speed`, `Status`, `LIVE`), connection status (`Connecting...`), market data terms (`Vol`, `BID`/`OFERTA`, `ASK`/`DEMANDA`), asset management (`Add Asset`, `Loading assets...`, `Search available assets...`), watchlist management (`Already in your watchlist`, `Watchlist is empty`), chart UI controls (timeframes, drawing tools, volume bar toggle, reset chart), order parameters (`Stop Limit Price`, `Take Profit`, `Stop Loss`, `Pips`, `Currency`, `Lots`), order types (`Buy Limit`, `Sell Limit`, `Buy Stop`, `Sell Stop`, `Buy Stop Limit`, `Sell Stop Limit`), drawing tool names (`Crosshair`, `Trend Line`, `Fib Zone`, `Highlight Box`, `Text Label`, `Pattern Path`, `Long Position`, `Pitchfork`, `Sticker`, `Measure Range`), and drawing operations (select, lock, unlock, hide, delete).
  - **L1099:** First content line of Spanish — key pairs like `Updated: 'Actualizado'`, `'Server Time': 'Hora del servidor'`, `Ping: 'Ping'` (untranslated, same in both languages), `LIVE: 'EN VIVO'`.
  - **L1100–1101:** Connection and asset search strings — `'Connecting...': 'Conectando...'`, `'Add Asset': 'Agregar activo'`, `'Loading assets...': 'Cargando activos...'`.
  - **L1102–1103:** Watchlist and market data strings — `'Already in your watchlist': 'Ya esta en tu lista'`, `'Fetching markets...': 'Obteniendo mercados...'`.
  - **L1104–1106:** Search and empty-state strings — `'No matching instruments'`, `'Watchlist is empty'`, `'Awaiting live instruments'`.
  - **L1107–1109:** Descriptive helper/error messages for empty states — broad search suggestion, add instruments prompt, streaming notification.
  - **L1110–1111:** Search symbol, options, favorites removal, trading calculator, analytics, specification labels.
  - **L1112–1116:** Order entry form labels — Expiration, Date and Time, Select Symbol, Timeframes, Drawing Tools, Volume Bar toggle, Reset Chart, Price, Stop Limit Price, Take Profit, Stop Loss.
  - **L1117–1119:** Additional order fields — Pips, Currency, Lots, Max, Free margin, Edit/Add Stop Levels, Comment, Place, Pending Order Preview.
  - **L1120:** Build-specific disclaimer string: `'Chart-side pending submission is still preview-only in this build.'` — indicates a feature flag or staged rollout.
  - **L1121–1122:** Order type names — Market Execution, Buy/Sell Limit, Buy/Sell Stop, Buy/Sell Stop Limit. Notably these order type names are kept in English for all locales (L1121, L1160, L1199, L1238, L1277), which is a domain convention.
  - **L1123–1125:** Drawing tool names — Crosshair, Trend Line, Fib Zone, Highlight Box, Text Label, Pattern Path, Long Position, Pitchfork, Sticker, Measure Range, Zoom To Fit.
  - **L1126–1128:** Drawing mode controls — Enable/Disable Stay in Drawing Mode, Lock/Unlock All Drawings, Hide/Show All Drawings.
  - **L1129–1135:** Individual drawing operations — Select/Deselect, Delete/Lock/Unlock/Hide Selected Drawing, Lock/Unlock/Hide/Delete Drawing, Delete All Drawings, and confirmation dialog text.
  - **L1136:** Closing brace of Spanish locale object.
  - **L1137–1175:** Portuguese (`pt`) locale block. Structurally identical to Spanish with same key coverage. Uses Brazilian Portuguese conventions (`Adicionar` vs `Agregar`). BID/ASK are `OFERTA`/`VENDA` — note `VENDA` means "sale" which is a localized interpretation of ASK (sell-side quote) rather than a literal translation.
  - **L1138–1139:** Status bar labels — `Atualizado`, `Hora do servidor`, `Tempo de trade`, `AO VIVO` for LIVE status.
  - **L1140–1141:** Asset management — `Adicionar ativo`, `Carregando ativos...`, `Buscar ativos disponiveis...`.
  - **L1142–1148:** Watchlist, search, and empty-state strings mirroring the Spanish block structure.
  - **L1149–1156:** Calculator, analytics, specification, chart controls, order fields — all parallel to Spanish structure.
  - **L1157–1161:** Stop levels, comment, pending order preview, order types (kept in English).
  - **L1162–1164:** Drawing tool names — `Mira` (crosshair), `Linha de tendencia`, `Zona Fib`, `Caixa de destaque` (highlight box), `Posicao longa`.
  - **L1165–1174:** Drawing mode controls and operations — `Manter modo desenho`, `Bloquear todos os desenhos`, etc.
  - **L1175:** Closing brace of Portuguese locale object.
  - **L1176–1214:** French (`fr`) locale block. Same structure. Uses formal `vous` form consistently (`votre liste`, `Ajoutez`, `Rechercher`). BID/ASK are `OFFRE`/`DEMANDE` — literal French financial terms.
  - **L1177–1178:** Status labels — `Mis a jour`, `Heure serveur`, `Temps d ordre`, `EN DIRECT` for LIVE.
  - **L1179–1187:** Asset management, watchlist, and empty-state strings.
  - **L1188–1195:** Search, options, calculator, order fields.
  - **L1196–1200:** Stop levels, comment, order types (kept in English).
  - **L1201–1203:** Drawing tool names — `Reticule` (crosshair), `Ligne de tendance`, `Zone Fib`, `Fourchette` (pitchfork).
  - **L1204–1213:** Drawing operations.
  - **L1214:** Closing brace of French locale object.
  - **L1215–1253:** German (`de`) locale block. Uses formal `Sie` form (`Suchen Sie`, `fugen Sie`). BID/ASK are `GELD`/`BRIEF` — standard German financial terms for bid (cash side) and ask (delivery side). Order types again kept in English.
  - **L1216–1217:** Status labels — `Aktualisiert`, `Serverzeit`, `Orderzeit`, `LIVE` (kept in English, same as source).
  - **L1218–1226:** Asset management, watchlist, and empty-state strings.
  - **L1227–1234:** Search, options, calculator, order fields.
  - **L1235–1239:** Stop levels, comment, order types (kept in English).
  - **L1240–1242:** Drawing tool names — `Fadenkreuz` (crosshair), `Trendlinie`, `Fib-Zone`, `Markierungsfeld` (highlight box), `Musterpfad` (pattern path).
  - **L1243–1252:** Drawing operations — `Im Zeichenmodus bleiben`, `Alle Zeichnungen sperren`, etc.
  - **L1253:** Closing brace of German locale object.
  - **L1254–1292:** Italian (`it`) locale block. Uses informal form consistently. BID/ASK kept as `BID`/`ASK` in English (L1256) — a notable deviation from other locales that localize these financial terms.
  - **L1255–1256:** Status labels — `Aggiornato`, `Ora server`, `Tempo ordine`.
  - **L1257–1265:** Asset management, watchlist, and empty-state strings.
  - **L1266–1273:** Search, options, calculator, order fields.
  - **L1274–1278:** Stop levels, comment, order types (kept in English).
  - **L1279–1281:** Drawing tool names — `Mirino` (crosshair), `Linea trend`, `Zona Fib`, `Percorso pattern` (pattern path — English loan word retained).
  - **L1282–1291:** Drawing operations.
  - **L1292:** Closing brace of Italian locale object.
  - **L1293–1301:** Russian (`ru`) locale block (partial, cut off at L1301). Contains Cyrillic translations. BID/ASK kept as `BID`/`ASK` in English. `'Обновлено'`, `'Время сервера'`, `'Пинг'`, `'Время сделки'`, `ОНЛАЙН` for LIVE, `'Подключение...'`, `'Добавить актив'`, etc.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a client-side i18n string mapping file with no network interaction.

- **Strengths:**
  - **L1097:** Empty English object is a clean pattern — the English source strings serve as implicit fallback keys, avoiding duplication of English content.
  - **L1099–1291:** Consistent key sets across all locale blocks (es, pt, fr, de, it, partial ru) ensure parity and prevent missing translations at runtime.
  - **L1121–1122, L1160–1161, L1199–1200, L1238–1239, L1277–1278:** Order type names (`Buy Limit`, `Sell Limit`, etc.) are intentionally kept in English across all locales — this follows domain convention for financial order types and prevents confusion.
  - **Structural consistency:** Every locale block covers the exact same set of keys, enabling automated validation that no locale is missing a translation.
  - **L1120:** The `'Chart-side pending submission is still preview-only in this build.'` string explicitly communicates feature staging to users, which is good UX practice for staged rollouts.

- **Issues, Bugs & Risks:**
  - **L1099:** `'Ya esta en tu lista'` — Missing accent mark on `está` (should be `'Ya está en tu lista'`). Similarly, L1105 `'La lista esta vacia'` should be `'La lista está vacía'`. Multiple Spanish strings are missing accented characters: `simbolos` (L1104), `busqueda` (L1107), `instrumentos apareceran` (L1109), `Ejecucion` (L1121), `temporalidades` (L1113). This suggests the source data was stripped of Unicode diacriticals during creation or encoding, which degrades native-language quality.
  - **L1138:** Portuguese uses `ja` without accent — should be `já`. Same issue recurs: `disponiveis` (L1140), ` cotacoes` (L1141, L1148), `Buscando` (L1142 — missing accent on á → should stay as is actually, but `Buscando` is fine). More critically: `Analises` (L1150), `Especificacao` (L1150), `Expiracao` (L1151), `Periodos` (L1151), `Simbolo` (L1151), `Preco` (L1155), `Opcoes` (L1149) — all missing Portuguese diacriticals.
  - **L1177:** French `Mis a jour` should be `Mis à jour`. `Temps d ordre` should be `Temps d'ordre` (apostrophe vs space). Multiple French strings missing accents: `Details` (L1182), `Masquer` (L1182), `Rechercher` (L1182), `Symboles` (L1182), `Periodes` (L1191), `Reinitialiser` (L1193), `Execution` (L1199), `Selectionner` (L1208).
  - **L1218:** German `hinzufugen` should be `hinzufügen` (ü not ü). `Verfugbare` should be `Verfügbare`. `Markte` should be `Märkte` (ä). Multiple German strings missing umlauts: `Auswahlen` (L1229), `Zurucksetzen` (L1232), `Wahrung` (L1234), `ausfuhrung` (L1238), `Zeichnung auswahlen` (L1247), `loschen` (L1246, L1248, L1251 — should be `löschen`).
  - **L1256:** Italian `BID: 'BID', ASK: 'ASK'` — keeping these untranslated is inconsistent with other locales that localize financial terms (Spanish uses OFERTA/DEMANDA, Portuguese OFERTA/VENDA, French OFFRE/DEMANDE, German GELD/BRIEF). Italian should likely use `OFFERTA`/`DOMANDA` or at minimum `DOMANDA` for ASK.
  - **L1273:** Italian `Libero` for "Free" — this translates as "free person/unrestricted" rather than financial "available margin" (should likely be `Disponibile` or `Liquido`).
  - **L1294–1301:** Russian locale is incomplete (block is cut off at line 1301 of the file segment boundary, so the remainder exists outside this slice — not necessarily a bug in this context).
  - **General:** The lack of Unicode diacriticals across es/pt/fr/de/it locales is a systemic quality issue that will produce visibly incorrect text for native speakers and may affect App Store review in certain jurisdictions.

- **Recommended Changes & Improvements:**
  1. **Fix diacritical marks across all non-English locales** (L1099–1291): This is the highest priority. Every Spanish, Portuguese, French, German, and Italian translation needs proper Unicode characters (á, é, í, ó, ú, ñ, ü, ö, ä, à, ç, è, ò, etc.). This appears to be a systematic encoding or data-entry issue.
  2. **L1256:** Consider localizing Italian `BID`/`ASK` to `OFFERTA`/`DOMANDA` for consistency with other Romance-language locales.
  3. **L1273:** Verify Italian `Libero` is the correct financial term for "Free" (available margin). Consider `Disponibile` instead.
  4. **Add automated key-parity validation:** Create a CI check that verifies every locale block has exactly the same set of keys as the English fallback, preventing missing translations.
  5. **Consider extracting domain-specific order type names** (`Buy Limit`, `Sell Stop`, etc.) into a shared constant rather than repeating identical English strings in every locale block, reducing maintenance burden and risk of divergence.
  6. **Add type-safety:** Ensure the translation objects are typed with a shared `LocaleKeys` type so that missing keys are caught at compile time rather than at runtime.


---
<!-- chunk:m09-c012 in=9020 out=2480 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 1302–1506 of 2873)

- **Purpose:** This slice of the file contains localized string translations for four additional languages — Russian (`ru`), Turkish (`tr`), Arabic (`ar`), Hindi (`hi`), Bengali (`bn`), and the beginning of Chinese (`zh`). These translations map English source keys used throughout the RTX5 mobile trading terminal UI to their native-language equivalents, covering trading terminology, chart tool labels, drawing tool actions, watchlist management, asset search, and order-related UI strings.

- **Why We Use It:** This is a centralized i18n (internationalization) file that enables the RTX5 trading app to serve users across multiple locales without duplicating translation logic. The structure is a lookup table pattern where each locale block contains key-value pairs mapping the canonical English string to a translated string. This allows the i18n framework (likely React Native's `Intl` or a library like `i18next`) to resolve UI text dynamically at runtime based on user locale preference. Consumers are UI components that render labels for trading, charting, drawing tools, and watchlist features.

- **Line-by-Line & Comment Walkthrough:**
  - **L1302–L1304:** Continuation of a preceding locale block (likely `ru` based on preceding context at L1301). Contains Russian translations for empty-state messages on the watchlist: broader search suggestion, building quotes watchlist prompt, and instruments appearing after quotes stream. These guide users when their watchlist or search yields no results.
  - **L1305:** Russian translations for `'Search symbol...'`, `'Options'`, and `'Remove from favorites'` — common search/filter and favorites management UI strings.
  - **L1306–L1307:** Russian translations for trading calculator labels (`Trading calculator`, `Analytics`, `Specification`), order form fields (`Expiration`, `Date and Time`, `Date`, `Select Symbol`).
  - **L1308–L1310:** Russian translations for chart toolbar labels: `Timeframes`, `Drawing Tools`, `Hide/Show Volume Bar`, `Hide/Show Drawing Tools`, `Reset`, `Reset Chart`.
  - **L1311–L1314:** Russian translations for trading order parameters (`Price`, `Stop Limit Price`, `Take Profit`, `Stop Loss`, `Pips`, `Currency`, `Lots`, `Max`, `Free`) and order management (`Edit Stop Levels`, `Add Stop Levels`, `Comment`, `Add comment`, `Place`, `Pending Order Preview`).
  - **L1315:** Russian translation for the informational message about chart-side pending order submission being preview-only — an important UX disclaimer.
  - **L1316–L1317:** Russian translations for order types: `Market Execution`, `Buy Limit`, `Sell Limit`, `Buy Stop`, `Sell Stop`, `Buy Stop Limit`, `Sell Stop Limit`. Note that limit/stop order type names are kept in English rather than translated — a common practice in finance where standard order type names are internationally recognized.
  - **L1318–L1320:** Russian translations for drawing tool names: `Crosshair`, `Trend Line`, `Fib Zone`, `Highlight Box`, `Text Label`, `Pattern Path`, `Long Position`, `Pitchfork`, `Sticker`, `Measure Range`, `Zoom To Fit`. Some technical terms like "Fib Zone" and "Pitchfork" are partially transliterated or kept in English, which is standard practice in financial charting tools.
  - **L1321–L1324:** Russian translations for drawing mode toggles (`Enable/Disable Stay in Drawing Mode`), bulk drawing actions (`Lock/Unlock All Drawings`, `Hide/Show All Drawings`, `Clear Drawings`).
  - **L1325–L1330:** Russian translations for per-drawing actions (`Select/Deselect Drawing`, `Delete/Lock/Unlock/Hide Selected Drawing`, `Lock/Unlock/Hide/Delete Drawing`, `Delete All Drawings`, `Delete All`) and a confirmation dialog message about permanently removing all drawings.
  - **L1331:** Closing brace for the preceding locale block.
  - **L1332–L1370:** **Turkish (`tr`) locale block.** Structurally identical to the preceding block. Contains Turkish translations for the same set of keys. Notable: trading order type names (`Buy Limit`, `Sell Limit`, `Buy Stop`, `Sell Stop`, `Buy Stop Limit`, `Sell Stop Limit`) are kept in English at L1356, consistent with the Russian block — this follows the financial industry convention of not translating standard order type terminology. Some Turkish translations use `i` without the dot above (e.g., `'Daha genis arayin'` at L1341 instead of `geniş`), which may be intentional for broader font compatibility or a transliteration choice.
  - **L1371–L1409:** **Arabic (`ar`) locale block.** Contains Arabic translations for the same keys. Proper RTL (right-to-left) text is provided. Trading order types (`Buy Limit`, `Sell Limit`, etc.) at L1394–L1395 are partially translated into Arabic (`حد شراء`, `حد بيع`, `وقف شراء`, `وقف بيع`) rather than kept in English, which differs from the Russian and Turkish approach and represents an inconsistency in translation strategy for standard financial terminology.
  - **L1410–L1448:** **Hindi (`hi`) locale block.** Contains Devanagari script translations. Similar to the Arabic block, some order types are transliterated rather than translated to English equivalents (e.g., `बाय लिमिट` at L1433 is a transliteration of "Buy Limit"). This is a pragmatic approach for trading interfaces where users may expect English order type names.
  - **L1449–L1487:** **Bengali (`bn`) locale block.** Contains Bengali script translations. Same structure and key coverage as other blocks. Order types follow the transliteration pattern seen in Hindi.
  - **L1488–L1506 (partial):** **Chinese (`zh`) locale block (truncated).** Begins at L1488 and is cut off at L1506 mid-block. Contains Simplified Chinese translations. At L1500, `'Search symbol...'` is translated as `'搜索品种...'` (search instrument/variety) rather than a literal translation of "symbol" — this is a contextually appropriate localization choice for Chinese financial users. The block is incomplete, suggesting additional lines exist beyond L1506 in the full file (total 2873 lines).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a static translation lookup table with no network calls, API endpoints, or protocol interactions.

- **Strengths:**
  - **Consistent key coverage (L1302–L1506):** Every locale block provides translations for the same set of ~70+ keys, ensuring no missing translations that could cause fallback-to-English behavior or blank UI labels.
  - **Complete trading domain vocabulary:** Lines 1316–1317, 1355–1356, 1394–1395, 1433–1434, 1472–1473 provide thorough translations for all order types, stop levels, and drawing tool operations — critical for a trading application where mistranslation of financial terms could cause user confusion or errors.
  - **Proper script support:** Arabic (L1371–L1409) uses proper Arabic script, Hindi (L1410–L1448) uses Devanagari, Bengali (L1449–L1487) uses Bengali script, and Chinese (L1488–L1506) uses Simplified Chinese — demonstrating broad locale coverage for a global user base.
  - **Contextual localization choices:** The Chinese translation at L1500 uses `品种` (instrument/variety) rather than a literal translation of "symbol," which is more natural for Chinese financial users.

- **Issues, Bugs & Risks:**
  - **Inconsistent order type translation strategy (L1316–L1317 vs L1394–L1395):** Russian and Turkish blocks keep order type names in English (`Buy Limit`, `Sell Limit`, etc.), while Arabic translates them (`حد شراء`, `حد بيع`) and Hindi/Bengali transliterate them (`बाय लिमिट`, `বাই লিমিট`). This inconsistency could confuse users who switch between locales or who expect standardized financial terminology across languages.
  - **Turkish diacritical simplification (L1341):** `'Daha genis arayin'` uses `i` instead of `i̇` (dotted capital I) and `genis` instead of `geniş`. While this may be intentional for encoding safety, modern Turkish uses proper diacriticals (`ş`, `ğ`, `ı`, `İ`, `ö`, `ü`, `ç`). This could look unprofessional to Turkish-speaking users.
  - **Incomplete `zh` block (L1488–L1506):** The Chinese locale block is truncated at L1506, covering only ~18 of the ~70+ keys present in other locale blocks. The remaining keys (drawing tools, order management, etc.) are missing from this slice. If they are defined later in the file, this is expected; if not, Chinese users would see untranslated English strings.
  - **No pluralization or interpolation support visible:** All translations are simple string-to-string mappings. Strings like `'Loading assets...'` or `'Instruments will appear here as soon as fresh quotes start streaming.'` may need parameterized versions (e.g., `{{count}} assets`) for dynamic content, but this pattern is not evident in this slice.

- **Recommended Changes & Improvements:**
  - **Standardize order type translation policy:** Decide whether standard financial order types (`Buy Limit`, `Stop Loss`, etc.) should be kept in English across all locales or translated consistently. Given the financial domain, keeping them in English with an optional parenthetical translation (e.g., `Buy Limit (حد شراء)`) would reduce confusion and maintain consistency.
  - **Restore proper Turkish diacriticals:** At L1341 and throughout the Turkish block, ensure proper Turkish characters (`ş`, `ğ`, `ı`, `İ`, `ö`, `ü`, `ç`) are used for production quality. If encoding constraints exist, document them explicitly.
  - **Add a translation completeness validation test:** Create an automated test that verifies every locale block contains exactly the same set of keys as the source (English) locale, preventing missing translations.
  - **Consider ICU MessageFormat for dynamic strings:** For strings that may contain variable parts (counts, names, timestamps), adopt a parameterized message format to avoid string concatenation issues across languages with different word orders.
  - **Verify the `zh` block completeness** beyond L1506 to ensure all keys covered by other locales are also present in the Chinese translations.


---
<!-- chunk:m09-c013 in=9634 out=1881 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 1507–1871 of 2873)
- **Purpose:** This file slice defines translation dictionaries for multiple languages in an internationalization (i18n) system. It contains translations for UI strings across multiple domains including trading terminology, chart drawing tools, account access surfaces, and broker-related functionality.
- **Why We Use It:** i18n support is critical for a global trading platform to reach non-English speaking markets. This pattern allows dynamic language switching, reduces maintenance overhead through centralized translation storage, and enables community contributions for new language support.
- **Line-by-Line & Comment Walkthrough:**
  - **L1507–L1525:** Chinese translation dictionary entries covering trading terminology (Pips→点, Currency→货币, Lots→手数) and chart drawing tools (Trend Line→趋势线, Fibonacci→斐波区, etc.). Contains action buttons and confirmation dialogs for drawing management.
  - **L1527–L1564:** Japanese translation dictionary. Follows same structure as Chinese but with Japanese characters. Covers market data terminology (Server Time→サーバー時刻, Volume→出来高), asset management, trading calculator, and drawing tool labels.
  - **L1566–L1603:** Korean translation dictionary. Similar structure to other Asian languages, covering the same trading terminology and drawing tool concepts with appropriate Korean translations.
  - **L1605–L1643:** Indonesian translation dictionary. Contains English-Indonesian mappings for trading terms, some terms kept in English (Buy Limit, Sell Limit) which is common in financial contexts.
  - **L1646–L1697:** Account access surface dictionary starting with empty English dictionary, then Spanish translations for login/registration flows, broker selection interface, and account type options (demo vs live).
  - **L1698–L1747:** Portuguese translation dictionary for account access. Covers the same login/registration terminology with Portuguese translations, including region selections and broker information fields.
  - **L1748–L1797:** French translation dictionary for account access. Contains French translations for authentication flows, broker selection, and regional categorization.
  - **L1798–L1847:** German translation dictionary for account access. Includes German translations for all authentication, registration, and broker selection terminology with proper German capitalization conventions.
  - **L1848–L1871:** Italian translation dictionary for account access (incomplete section shown). Begins with broker login terminology but is cut off at line 1871.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice - this is purely a translation dictionary file.
- **Strengths:** 
  - Consistent structure across all language dictionaries (L1507-1871)
  - Comprehensive coverage of trading-specific terminology
  - Proper handling of UI strings including error messages and confirmation dialogs
  - Logical grouping of related translation keys
- **Issues, Bugs & Risks:** 
  - **L1871:** The Italian translation section is incomplete/cut off, suggesting either file truncation or missing content beyond line 1871
  - Inconsistent translation approach for trading terms - Indonesian keeps some terms in English (L1628-1629) while other languages translate them
  - No validation mechanism to ensure all languages have identical key coverage
  - Potential maintenance burden with large dictionaries that could become outdated
- **Recommended Changes & Improvements:** 
  - Add automated validation to ensure all language dictionaries have matching key sets
  - Consider using JSON/YAML format instead of TypeScript objects for easier community contributions and tool support
  - Add comments documenting which UI components consume specific translation keys
  - Implement a translation coverage audit tool to identify missing translations
  - Consider separating domain-specific translations (trading vs. general UI) into separate files for better maintainability</think>## `src/i18n/coreTranslations.ts` (Lines 1507–1871 of 2873)
- **Purpose:** This file slice contains internationalization (i18n) translation dictionaries for multiple languages (Chinese, Japanese, Korean, Indonesian, Spanish, Portuguese, French, German, and Italian). It maps English UI string keys to their localized equivalents for a trading/financial application, covering trading terminology, order types, chart drawing tools, and account management flows.
- **Why We Use It:** Centralized translation storage enables multi-language support for a global trading platform. The `Record<LanguageCode, Dictionary>` pattern provides type-safe language code mapping and allows the application to dynamically switch between locales based on user preference or system language settings.
- **Line-by-Line & Comment Walkthrough:**
  - **L1507–1525:** Chinese translations for trading terms (Pips, Currency, Lots), order types (Buy Limit, Sell Limit, Buy Stop, Sell Stop), and chart drawing tools (Crosshair, Trend Line, Fib Zone, etc.) with drawing management actions (Lock, Unlock, Hide, Delete).
  - **L1527–1564:** Japanese translations following the same structure as Chinese, including market data labels (Server Time, Ping, Vol, BID, ASK), watchlist management, trading calculator, and drawing tools.
  - **L1566–1603:** Korean translations covering identical key sets: market status indicators, asset watchlist, trading parameters (Stop Limit, Take Profit, Stop Loss), and drawing tool controls.
  - **L1605–1643:** Indonesian translations. Note some trading terms remain in English (e.g., 'Buy Limit', 'Sell Limit' at L1628-1629) while others are translated, suggesting a mixed approach for financial terminology common in Indonesian trading communities.
  - **L1644:** Closes the first `coreTranslations` dictionary object with `};`.
  - **L1646:** Declaration of a second dictionary: `accountAccessSurface` typed as `Record<LanguageCode, Dictionary>` for account/authentication flows.
  - **L1647:** English (`en`) is an empty object `{}`, indicating English is the source/default language requiring no translation mapping.
  - **L1648–1697:** Spanish translations for broker login, account registration, broker selection UI, and regional categories (Global, Asia, Europe, South Africa).
  - **L1698–1747:** Portuguese (`pt`) translations for the same authentication/broker selection interface.
  - **L1748–1797:** French translations with proper French accents and capitalization conventions for broker login screens.
  - **L1798–1847:** German translations with formal "Sie" addressing convention, standard German financial terminology (Broker-Anmeldung, Demokonto).
  - **L1848–1871:** Italian translations beginning with broker login fields (Broker Login, Login ID, Password, etc.), slice ends mid-entry at "Name: 'Nome'".
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a static translation dictionary file with no network calls or API integrations.
- **Strengths:**
  - Consistent structure across all language dictionaries (L1507-L1871)
  - Comprehensive coverage of domain-specific trading terminology (order types, drawing tools)
  - Proper handling of UI strings that contain punctuation/special characters via quoted keys
  - Separation of concerns: `coreTranslations` for general UI vs `accountAccessSurface` for authentication flows
- **Issues, Bugs & Risks:**
  - **L1871:** Slice appears truncated mid-Italian dictionary, indicating incomplete file coverage in this audit segment
  - **L1628-1629:** Indonesian translations use English terms for order types ('Buy Limit', 'Sell Limit') which may be intentional (industry standard) or inconsistent with localization best practices
  - No version control or fallback mechanism visible for missing translations
  - Large file (2873 lines) may impact bundle size if all languages are loaded unconditionally
- **Recommended Changes & Improvements:**
  - Implement lazy-loading or on-demand loading of translation dictionaries based on user's selected language
  - Add TypeScript strict typing to ensure all languages have matching key sets (compile-time validation)
  - Consider extracting shared UI component translations into a separate namespace from business logic translations
  - Add automated testing to verify translation key completeness across all locales
  - Document translation contribution guidelines for community-driven localization efforts


---
<!-- chunk:m09-c014 in=9770 out=3031 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 1872–2358 of 2873)

- **Purpose:** This file segment is part of a large internationalization (i18n) dictionary file (`coreTranslations.ts`) that provides localized string translations for the RTX5 mobile trading terminal application. This specific slice covers the tail end of the `it` (Italian), `ru` (Russian), `tr` (Turkish), `ar` (Arabic), `hi` (Hindi), `bn` (Bengali), `zh` (Chinese), `ja` (Japanese), `ko` (Korean), and `id` (Indonesian) locale blocks for authentication/account-management/broker-selection UI strings, and then begins a new `chartRuntimeSurface` translation dictionary for chart-related UI text.

- **Why We Use It:** Centralized i18n translation dictionaries are essential for a multi-locale trading application. The pattern used here — a single flat key-value dictionary per locale for a specific UI domain (auth/broker selection vs. chart runtime) — allows the app to swap UI languages at runtime without recompilation. The `chartRuntimeSurface` dictionary starting at L2350 is a separate concern-separation dictionary, likely loaded on-demand only when the chart component mounts, reducing initial bundle weight and memory usage for users who never view charts.

- **Line-by-Line & Comment Walkthrough:**

  - **L1872–1897:** These lines complete the Italian (`it`) locale dictionary. L1872 translates "Email" → "Email" (kept in English, standard in Italian IT context). L1873 translates "REGISTER" → "REGISTRATI" (uppercase imperative for button label). L1874–1876 handle form validation and registration error messages ("Please fill in all fields", "Registration Failed", "Unable to register account."). L1877–1878 translate broker-selection prompt and search placeholder. L1879–1882 are filter tabs/categories: "All", "Popular", "Regulated", "brokers available". L1883 is a "no results" message. L1884–1886 are column/table headers: "Region", "Spread", "Min Deposit". L1887–1889 are action button labels for connecting live/demo accounts and visiting broker websites. L1890–1891 translate "from" and "pips" (trading terminology). L1892–1896 translate region names: "Global", "Asia", "Europe", "South Africa", and "n/a".

  - **L1898–1947:** Complete Russian (`ru`) locale dictionary. L1899–1907 cover broker login and contest account login screen labels, including "Broker ID", "Login ID", "Password", "Save password" checkbox, and the "LOGIN" submit button. L1908–1909 handle the "Don't have an account?" link and "Register" action. L1910–1918 provide error/success messages for login flow, including credential validation messages ("Invalid credentials" → "Неверные учетные данные"). L1919–1920 cover demo account registration. L1921–1926 cover registration form fields and error messages. L1927–1928 are broker selection prompts. L1929–1933 are filter tabs. L1934–1936 are table headers. L1937–1939 are action buttons. L1940–1941 translate "from" and "pips" ("пунктов" — localized trading term). L1942–1946 are region names.

  - **L1948–1997:** Complete Turkish (`tr`) locale dictionary. Same structure as other locales. L1953–1954 use "Aracı" for "Broker" (standard Turkish financial term). L1955 translates "Password" → "Şifre". L1957 uses uppercase "GİRİŞ" for the LOGIN button. L1968 translates "Invalid credentials" → "Geçersiz kimlik bilgileri". L1985 keeps "Spread" in English (common in Turkish forex terminology). L1996 translates "n/a" → "yok" (literally "none/absent").

  - **L1998–2047:** Complete Arabic (`ar`) locale dictionary (RTL language). L2003 uses "معرف الوسيط" for "Broker ID". L2005 uses "كلمة المرور" for "Password". L2029 translates "All" → "الكل". L2046 translates "n/a" → "غير متاح" (unavailable). The Arabic translations are culturally appropriate for financial/trading contexts.

  - **L2048–2097:** Complete Hindi (`hi`) locale dictionary. Uses Devanagari script. L2053 uses "ब्रोकर ID" (transliterated "Broker" with English "ID"). L2063–2064 mix Devanagari with English terms like "access token" and "account login" — this is common in Hindi technical translations where English loanwords are widely used in tech contexts.

  - **L2098–2147:** Complete Bengali (`bn`) locale dictionary. Uses Bengali script. L2103 uses "ব্রোকার ID" (transliterated "Broker"). L2113–2114 similarly mix Bengali script with English terms "access token" and "account login", which may cause readability issues for users unfamiliar with English.

  - **L2148–2197:** Chinese Simplified (`zh`) locale dictionary. L2153 uses "经纪商ID" for "Broker ID". L2155 uses "密码" for "Password". L2173 uses "注册" for "REGISTER". L2191 translates "pips" → "点" (points). Standard simplified Chinese financial terminology.

  - **L2198–2247:** Japanese (`ja`) locale dictionary. L2199 uses "ブローカーログイン" for "Broker Login" (katakana transliteration). L2205 uses "パスワード" for "Password". L2241 keeps "pips" in English as "pips" — this is a notable inconsistency since other CJK locales localize it (zh uses "点"), while Japanese could arguably use "ピップス" or keep it in English. L2246 translates "n/a" → "該当なし".

  - **L2248–2297:** Complete Korean (`ko`) locale dictionary. L2249 uses "브로커 로그인" for "Broker Login". L2255 uses "비밀번호" for "Password". L2291 translates "pips" → "핍" (transliteration). L2296 translates "n/a" → "해당 없음".

  - **L2298–2347:** Complete Indonesian (`id`) locale dictionary. L2299 uses "Login broker" — notably this is very close to English, as Indonesian and Malay share many technical terms. L2305 uses "Kata sandi" for "Password". L2307 uses "MASUK" for "LOGIN" button (uppercase). L2346 translates "n/a" → "t/a" (same abbreviation as English, which is common in Indonesian).

  - **L2348:** Closing brace and semicolon of the main translation dictionary object literal. This marks the end of all auth/broker/account locale definitions.

  - **L2350–2358:** Start of a new `chartRuntimeSurface` dictionary typed as `Record<LanguageCode, Dictionary>`. This is a separate, domain-specific translation dictionary for chart-related UI strings ("Loading chart data...", "Unable to load chart", "Waiting for market data connection...", "GTC", "Today"). Only `en` and `es` locales are shown in this slice before it cuts off at L2358. The type annotation `Record<LanguageCode, Dictionary>` enforces that every locale code defined in the `LanguageCode` union type must have an entry, providing compile-time completeness checking.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely static translation dictionary with no network calls, API endpoints, WebSocket events, or protocol definitions.

- **Strengths:**
  - **Compile-time safety (L2350):** The `Record<LanguageCode, Dictionary>` type annotation for `chartRuntimeSurface` ensures that if a new language code is added to the `LanguageCode` type, the compiler will flag any missing locale dictionary, preventing runtime locale gaps.
  - **Consistent key structure across all 10 locales (L1872–2347):** Every locale provides the exact same set of keys, ensuring no missing translations at runtime. This consistency reduces the risk of fallback-to-English behavior in production.
  - **Domain separation (L2350):** Separating `chartRuntimeSurface` from the auth/broker dictionary allows lazy-loading or on-demand loading of chart translations, which is a sound architectural choice for reducing initial load.
  - **Culturally appropriate translations:** Russian (L1898–1947), Turkish (L1948–1997), Arabic (L1998–2047), and CJK locales use domain-appropriate financial terminology rather than literal word-for-word translations.

- **Issues, Bugs & Risks:**
  - **Inconsistent "pips" localization (L2241):** Japanese keeps "pips" as the English "pips" while Chinese uses "点" and Korean uses "핍". This is a minor inconsistency — Japanese financial literature often uses "ピップス" in katakana, and the English transliteration may confuse novice Japanese traders.
  - **Mixed script in Hindi/Bengali (L2063–2064, L2113–2114):** Translations like "लॉगिन सर्वर ने access token नहीं लौटाया" embed raw English terms ("access token", "account login") within Devanagari/Bengali script. While this is pragmatic for technical terms, it creates inconsistency — if a future Hindi speaker doesn't know English, these error messages become partially unintelligible. A fully translated alternative (e.g., "एक्सेस टोकन") would be more inclusive.
  - **Indonesian `Error` translation (L2310):** The translation of "Error" → "Error" is identical to the English source key. This could be intentional (Indonesian financial apps commonly use English loanwords) but should be verified with a native speaker — the Indonesian word would be "Kesalahan" or "agal".
  - **No comment explaining dictionary scope or loading strategy:** While L2350 introduces `chartRuntimeSurface`, there is no inline comment explaining *why* this is a separate dictionary from the main one, what the loading/lazy-loading strategy is, or which components consume it. This reduces maintainability.
  - **Bundle size risk:** The sheer volume of translations (10+ locales × 30+ keys per domain) across the full file (2873 lines) could contribute to significant bundle size in a React Native app. There is no visible evidence of tree-shaking, dynamic imports, or on-demand loading within this slice.
  - **Arabic RTL rendering concern (L1998–2047):** While the translations are present, there is no RTL (right-to-left) layout configuration or text-direction hints in the dictionary itself. If the rendering layer doesn't properly handle RTL for these specific strings (e.g., mixed Arabic-English like "Broker ID" → "معرف الوسيط"), UI breakage could occur.

- **Recommended Changes & Improvements:**
  1. **Standardize "pips" translation across all CJK locales (L2241):** For Japanese, consider using "ピップス" or at minimum add an inline comment explaining why "pips" is kept in English (e.g., `// Intentionally kept as English — standard in Japanese FX trading`).
  2. **Add documentation comments at L2350:** Explain the purpose and loading strategy of `chartRuntimeSurface` (e.g., `/** Chart-specific translations, loaded on-demand when ChartView mounts to reduce initial bundle size. */`).
  3. **Consider fully localizing technical terms in Hindi (L2063–2064) and Bengali (L2113–2114):** Replace "access token" with "एक्सेस टोकन" and "account login" with "खाता लॉगिन" for consistency, or add a comment explaining the pragmatic choice.
  4. **Verify Indonesian "Error" translation (L2310):** Confirm with native speakers whether "Error" should be "Kesalahan" or if the English loanword is standard in Indonesian financial app contexts.
  5. **Add a comment at the top of `chartRuntimeSurface` (L2350)** documenting the contract: which component consumes this dictionary, and what the expected `Dictionary` type interface looks like (keys, value types, fallback behavior).
  6. **Consider adding locale completeness validation at build time:** A CI check that validates every `LanguageCode` in the union type has a corresponding entry in both the main dictionary and `chartRuntimeSurface` would prevent runtime locale gaps.


---
<!-- chunk:m09-c015 in=11422 out=2260 verified=true -->

## `src/i18n/coreTranslations.ts` (Lines 2359–2744 of 2873)

- **Purpose:** This file slice contains internationalization (i18n) translation dictionaries for chart-related UI components in the RTX5 mobile trading application. It provides localized strings across 13 languages (Spanish, Portuguese, French, German, Italian, Russian, Turkish, Arabic, Hindi, Bengali, Chinese, Japanese, Korean, and Indonesian) for two distinct surface areas: chart status/error messages and chart analytics screen chrome (card titles, stat labels, badges, and links).

- **Why We Use It:** This i18n architecture enables RTX5 to serve a global trading audience by providing localized UI text. The pattern uses a `Record<LanguageCode, Dictionary>` structure keyed by language codes, allowing runtime locale switching. The separation into surface-specific dictionaries (status messages vs. analytics chrome) enables modular composition where more specialized surfaces can override shared base translations—a pattern explicitly noted in the inline comments.

- **Line-by-Line & Comment Walkthrough:**

  - **L2359–L2456:** Chart status/error messages dictionary section covering loading states, error messages, and market connection status. Translations provided for 13 languages: Spanish (es), Portuguese (pt), French (fr), German (de), Italian (it), Russian (ru), Turkish (tr), Arabic (ar), Hindi (hi), Bengali (bn), Chinese (zh), Japanese (ja), Korean (ko), and Indonesian (id). Each language contains translations for keys: `'Loading chart data...'`, `'Unable to load chart'`, `'Waiting for market data connection...'`, `GTC` (Good-til-Cancel order type), and `Today`. The English base is implicitly `{}` (empty) as it's the source language.

  - **L2458–L2460:** Inline documentation comment explaining the analytics surface dictionary's purpose and merge strategy. States this dictionary contains "Chart Analytics screen chrome (card titles, stat labels, badges, links)" and that it should be "Merged right after each base dictionary so more specific surfaces keep overriding shared words like Open/Change where they define their own." This establishes a translation cascade/override pattern.

  - **L2461–L2462:** Declaration of `analyticsSurface` constant typed as `Record<LanguageCode, Dictionary>`. The English entry is an empty object `{}`, establishing English as the canonical source language whose keys serve as lookup identifiers.

  - **L2463–L2474:** Spanish (es) analytics translations covering trading analytics UI: 'Performance Snapshot', 'Daily Range', 'Upcoming HMR Periods', 'Trading Signals', 'Upcoming Events', 'Latest News', time units (Hour/Month/Year), Live indicator, Position-in-range visualization (Upper/Mid/Lower), OHLC data (Low/High/Open/Range), Volatility, Change, action links (View All Periods/Show Less/More Updates), Buy Opportunity, Intraday, Active/Expired states, Entry/Target, Risk/Reward ratio, and conviction levels (HIGH/MED/LOW).

  - **L2475–L2486:** Portuguese (pt) analytics translations mirroring the Spanish structure with equivalent Portuguese terms.

  - **L2487–L2498:** French (fr) analytics translations with proper French trading terminology (e.g., 'Bougie haussière' for bullish candle, 'Clôture ≥ ouverture' for close ≥ open).

  - **L2499–L2510:** German (de) analytics translations including domain-specific German terms like 'Tagesspanne' (daily range), 'Handelssignale' (trading signals), and 'Kaufgelegenheit' (buy opportunity).

  - **L2511–L2522:** Italian (it) analytics translations with Italian financial terminology.

  - **L2523–L2534:** Russian (ru) analytics translations in Cyrillic script covering all the same semantic keys.

  - **L2535–L2546:** Turkish (tr) analytics translations with Turkish trading vocabulary.

  - **L2547–L2558:** Arabic (ar) analytics translations in Arabic script for RTL language support.

  - **L2559–L2570:** Hindi (hi) analytics translations in Devanagari script.

  - **L2571–L2582:** Bengali (bn) analytics translations in Bengali script.

  - **L2583–L2594:** Chinese (zh) analytics translations in simplified Chinese characters.

  - **L2595–L2606:** Japanese (ja) analytics translations including both Kanji and context-appropriate trading terminology.

  - **L2607–L2618:** Korean (ko) analytics translations in Hangul script.

  - **L2619–L2630:** Indonesian (id) analytics translations for Southeast Asian market support.

  - **L2633–L2634:** New section declaration comment and constant: "Chart properties (chart preferences) screen chrome." Declaration of `chartPropertiesSurface` constant, again with empty English `{}` as base.

  - **L2635–L2649:** Spanish (es) chart properties/preferences translations covering chart configuration options: 'Chart Schema & Colors', 'Live chart preview', color scheme options (Scheme/Source), price types (Bid/Ask), chart types (SCHEME/CANVAS/CANDLES), visual elements (Background, Axis & labels, Grid lines), candle styles (Bull/Bear/Hollow body/Line chart), and color scheme names (Green on Black/Black on White/Yellow on Black).

  - **L2650–L2663:** Portuguese (pt) chart properties translations with equivalent terminology.

  - **L2664–L2677:** French (fr) chart properties translations with French technical terminology (e.g., 'CANEVAS' for canvas, 'BOUGIES' for candles).

  - **L2678–L2691:** German (de) chart properties translations including German technical terms like 'FLÄCHE' (canvas/surface), 'KERZEN' (candles), and 'Gitterlinien' (grid lines).

  - **L2692–L2705:** Italian (it) chart properties translations with Italian charting terminology.

  - **L2706–L2720:** Russian (ru) chart properties translations in Cyrillic. Notable: L2710 includes additional keys `Bid: 'Бид'`, `Ask: 'Аск'`, `Spread: 'Спред'` not present in other language blocks—this is an inconsistency.

  - **L2721–L2734:** Turkish (tr) chart properties translations with Turkish technical vocabulary.

  - **L2735–L2744:** Arabic (ar) chart properties translations in Arabic script. L2739 contains the same additional keys (`Bid`, `Ask`, `Spread`) as the Russian block, suggesting intentional inclusion in certain locales.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a static translation data structure.

- **Strengths:**
  - **L2458–L2460:** Excellent inline documentation explaining the merge strategy and override cascade pattern for translations.
  - **L2461–L2462:** Clean type-safe structure using `Record<LanguageCode, Dictionary>` enables compile-time validation.
  - **Comprehensive language coverage:** 13 languages spanning major trading markets (L2359–L2744).
  - **Consistent key structure:** Most language blocks contain the same set of keys, enabling reliable translation lookups.
  - **Domain-specific terminology:** Translations use proper financial/trading vocabulary rather than literal translations (e.g., 'Bull candle' → 'Bullische Kerze' in German rather than literal translation).

- **Issues, Bugs & Risks:**
  - **L2710 (Russian) and L2739 (Arabic):** These blocks contain additional keys (`Bid: 'Бид'`, `Ask: 'Аск'`, `Spread: 'Спред'`) that are not present in other language blocks (es, pt, fr, de, it, tr, hi, bn, zh, ja, ko, id). This inconsistency could cause missing translations at runtime for these languages if the keys are referenced elsewhere, or unnecessary unused data if they're not.
  - **Missing language blocks:** No explicit validation that every language in `LanguageCode` has a corresponding entry, relying on TypeScript's type system alone.
  - **L2633–L2744:** The `chartPropertiesSurface` appears incomplete—only 7 languages are shown (es, pt, fr, de, it, ru, tr, ar) versus 13 in the analytics surface. If the slice is truncated, remaining languages may exist beyond L2744.
  - **No fallback strategy documented:** The code doesn't document what happens when a translation key is missing for a specific language—whether it falls back to English, shows the key, or errors.

- **Recommended Changes & Improvements:**
  1. **Standardize translation keys across languages:** Remove or add the `Bid`, `Ask`, `Spread` keys consistently across all language blocks (L2710, L2739) or document why they're locale-specific.
  2. **Add translation completeness validation:** Create a runtime check or build-time validation to ensure all languages in `LanguageCode` have entries for all required keys.
  3. **Document fallback behavior:** Add comments explaining the translation fallback strategy (e.g., English fallback for missing translations).
  4. **Consider extracting to separate files:** Given the file reaches 2873 lines, consider splitting by domain (chart-status, chart-analytics, chart-properties) for better maintainability.
  5. **Add key documentation:** For complex keys like `'Body when close ≥ open'`, add inline comments explaining the UI context where these appear.


---
<!-- chunk:m09-c016 in=8024 out=5886 verified=true -->

## `src/i18n/surfaces/bugReportSurface.ts` (Lines 1–34 of 34)

- **Purpose:** This file provides translation strings for the "Report a Bug" form across all 15 supported app languages (en, es, pt, fr, de, it, ru, tr, ar, hi, bn, zh, ja, ko, id). It covers form field labels (Title, Description, Category, Severity, Steps to reproduce, Expected behavior, Actual behavior, Incident date/time, Technical context), submission button text, success message, bug categories (Trading, Order, Position, Market data, Authentication, Interface & display, Performance, Connection, Account, Configuration, Other), and severity levels (Low, Medium, High, Critical). It is consumed by the main `translations.ts` merger.

- **Why We Use It:** RTX5 is a multi-language trading terminal. The bug report feature needs localized labels so users in any of the 15 supported locales can understand and fill out the bug report form. The surface pattern (`Object.fromEntries` mapping) allows adding new languages or keys without touching every consumer — the dictionary is composed centrally. The `keys` array serves as the single source of truth for the set of translation keys, and all language arrays are positionally indexed against it.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** File header comment block. Identifies the file path, describes the purpose (translation strings for the "Report a Bug" form across 15 languages), and notes that this surface is merged into the main dictionary by `src/i18n/translations.ts`.
  - **L10–11:** Type imports — `LanguageCode` from user preferences types and `Dictionary` from the translations module. These provide the TypeScript type contracts for language keys and dictionary shape.
  - **L13:** Defines a `keys` array with `as const` assertion. Contains exactly 27 string keys: form field labels ('Report a Bug', 'Title, required', 'Description, required', 'Category', 'Severity', 'Steps to reproduce', 'Expected behavior', 'Actual behavior', 'Incident date/time', 'Technical context', 'Submit report', 'Bug report submitted'), bug categories ('Trading', 'Order', 'Position', 'Market data', 'Authentication', 'Interface & display', 'Performance', 'Connection', 'Account', 'Configuration', 'Other'), and severity levels ('Low', 'Medium', 'High', 'Critical'). The `as const` narrows the type to a readonly tuple for type-safety.
  - **L15:** Declares `labels` as `Record<LanguageCode, readonly string[]>` — each language code maps to an array of strings that must be positionally aligned with the `keys` array (index 0 = 'Report a Bug', index 1 = 'Title, required', etc.).
  - **L16:** English locale uses the `keys` array directly as its translations (self-referential pattern — English labels are the canonical keys).
  - **L17:** Spanish (`es`) translations — 27 entries positionally matching the keys.
  - **L18:** Portuguese (`pt`) translations — 27 entries.
  - **L19:** French (`fr`) translations — 27 entries. Uses Unicode curly apostrophe in `l'incidente`.
  - **L20:** German (`de`) translations — 27 entries.
  - **L21:** Italian (`it`) translations — 27 entries. Uses curly apostrophe in `dell'incidente`.
  - **L22:** Russian (`ru`) translations — 27 entries, Cyrillic script.
  - **L23:** Turkish (`tr`) translations — 27 entries.
  - **L24:** Arabic (`ar`) translations — 27 entries, RTL script.
  - **L25:** Hindi (`hi`) translations — 27 entries, Devanagari script. Note: entry at index 16 is 'इंटरफ़ेस और प्रदर्शन' (Interface and display) and at index 17 is 'कार्यप्रदर्शन' (Performance) — these map correctly to 'Interface & display' and 'Performance' keys.
  - **L26:** Bengali (`bn`) translations — 27 entries.
  - **L27:** Chinese (`zh`) translations — 27 entries, Simplified Chinese.
  - **L28:** Japanese (`ja`) translations — 27 entries. Note: severity 'Critical' is translated as '緊急' (emergency) rather than a direct 'crucial' equivalent — reasonable localization choice.
  - **L29:** Korean (`ko`) translations — 27 entries.
  - **L30:** Indonesian (`id`) translations — 27 entries.
  - **L31:** Closing brace of the `labels` object.
  - **L33:** Export statement: `Object.fromEntries(Object.entries(labels).map(([language, values]) => [language, Object.fromEntries(keys.map((key, i) => [key, values[i]]))]))`. This maps each language's positional array into a `{ key: translation }` dictionary. The outer `as Record<LanguageCode, Dictionary>` cast coerces the result type.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure data/dictionary file.

- **Strengths:**
  - **L13:** The `keys` array with `as const` establishes a single source of truth for the translation key set, reducing drift between languages.
  - **L15:** Type annotation `Record<LanguageCode, readonly string[]>` enforces that every language code has a translation array at compile time.
  - **L33:** The `Object.fromEntries` pattern is clean and composable, generating the full cross-product of keys × languages without repetition.
  - All 15 locales are consistently populated with the same 27-element array length, ensuring no missing translations.

- **Issues, Bugs & Risks:**
  - **L13 vs L16:** The English locale (`en: keys`) directly reuses the key strings as translations. This is correct only if the English translations are identical to the English keys — which they are here, so it works. However, if a future key is added to `keys` but not intentionally chosen as the English display string, this could break silently.
  - **L33:** The `as Record<LanguageCode, Dictionary>` cast bypasses TypeScript's type checking. If a language in `labels` doesn't match a `LanguageCode` variant, or if the `Dictionary` type gains stricter requirements, this cast would hide the error. There is no runtime validation that every `values` array has exactly `keys.length` elements.
  - **L25 (Hindi):** The Hindi translation for 'Performance' at index 17 is 'कार्यप्रदर्शन' but index 16 ('Interface & display') is 'इंटरफ़ेस और प्रदर्शन'. These are correct but visually similar — reviewers should verify positional alignment if entries are reordered.
  - **No runtime length check:** If any translation array has fewer or more than 27 elements, the `values[i]` lookup at L33 would silently produce `undefined` for missing indices or silently ignore extras. There is no assertion or validation.

- **Recommended Changes & Improvements:**
  1. Add a runtime assertion (e.g., in development mode) that each language array's length equals `keys.length` to catch positional misalignment early.
  2. Consider adding a type-level check (e.g., `typeof values extends readonly string[]` with length constraint) if TypeScript supports it in the future.
  3. The file is well-structured; no functional changes needed beyond validation hardening.

---

## `src/i18n/coreTranslations.ts` (Lines 2745–2873 of 2873)

- **Purpose:** This is the tail end of the core translations file, containing translation dictionaries for chart-related UI strings in Hindi (`hi`), Bengali (`bn`), Chinese (`zh`), Japanese (`ja`), Korean (`ko`), and Indonesian (`id`) languages (lines 2745–2838). It also defines `NON_ENGLISH_BASE_DICTIONARIES` (lines 2841–2856) which aggregates all non-English base dictionaries for lookup, and exports `getCoreNonEnglishSurfaceEntries` (lines 2858–2872) which returns all surface dictionaries for a given language code.

- **Why We Use It:** This file is the central aggregation point for RTX5's internationalization. The chart-related translations (candle colors, grid lines, axis labels, chart schemes) are critical for the trading chart component. The `getCoreNonEnglishSurfaceEntries` function provides a unified accessor for all translation surfaces (analytics, chart properties, app, screen, calculator, liveUi, chartRuntime, accountAccess, etc.) keyed by language code, enabling the app to dynamically load the correct translation bundle at runtime.

- **Line-by-Line & Comment Walkthrough:**
  - **L2745:** Continuation of Arabic (`ar`) translations for chart colors — 'Body when close < open' and 'Fill for hollow candles' in Arabic script.
  - **L2746:** Arabic translation for 'Close-only line color' key.
  - **L2747:** Arabic color scheme names — 'Green on Black', 'Black on White', 'Yellow on Black'.
  - **L2748:** Arabic translation for 'Color' key.
  - **L2749:** Closing brace for the `ar` (Arabic) locale object.
  - **L2750–2763:** Hindi (`hi`) locale block. Contains 14 lines of chart-related translations: 'Chart Schema & Colors', 'Live chart preview', 'Chart colors with live updates', Scheme/Source/Bid/Ask/Spread, SCHEME/CANVAS/CANDLES/Candles, Background/Axis & labels/Grid lines, Bull candle/Bear candle/Hollow body/Line chart, Chart canvas backdrop/Price-time axis text, Horizontal & vertical guides/Body when close ≥ open, Body when close < open/Fill for hollow candles, Close-only line color, Green on Black/Black on White/Yellow on Black, and Color. All in Devanagari script.
  - **L2764:** Closing brace for Hindi locale object.
  - **L2765–2778:** Bengali (`bn`) locale block. Same set of chart translation keys translated into Bengali script. Contains all chart schema, color, candle, and axis-related strings.
  - **L2779:** Closing brace for Bengali locale object.
  - **L2780–2793:** Chinese (`zh`) locale block. Chart translations in Simplified Chinese. Notable: 'Bid price' → '买价', 'Ask price' → '卖价', 'Bull candle' → '阳线蜡烛', 'Bear candle' → '阴线蜡烛'.
  - **L2794:** Closing brace for Chinese locale object.
  - **L2795–2808:** Japanese (`ja`) locale block. Chart translations in Japanese. Notable: 'Bull candle' → '陽線', 'Bear candle' → '陰線'. Note: Line 2798 has `Bid: 'Bid価格'` and `Ask: 'Ask価格'` — these appear to be missing from the `ja` block compared to other locales which have explicit Bid/Ask/Spread entries. Looking more carefully, line 2798 includes `Bid: 'Bid価格'` and `Ask: 'Ask価格'` and line 2799 has `Spread: 'スプレッド'` — these are present but on separate lines from other locales.
  - **L2809:** Closing brace for Japanese locale object.
  - **L2810–2823:** Korean (`ko`) locale block. Chart translations in Korean (Hangul). 'Bid price' → '매수호가', 'Ask price' → '매도호가'.
  - **L2824:** Closing brace for Korean locale object.
  - **L2825–2837:** Indonesian (`id`) locale block. Chart translations in Indonesian. Notable: some values retain English technical terms (e.g., 'Candle', 'Candle naik').
  - **L2838:** Closing brace for Indonesian locale object.
  - **L2839:** Closing brace of the main translations object (this is the end of the large dictionary definition that started earlier in the file).
  - **L2841–2856:** `NON_ENGLISH_BASE_DICTIONARIES` — a `Partial<Record<LanguageCode, Dictionary>>` containing all 14 non-English locale dictionaries: es, pt, fr, de, it, ru, tr, ar, hi, bn, zh, ja, ko, id. This object is used by `getCoreNonEnglishSurfaceEntries` for runtime lookup.
  - **L2858–2872:** `getCoreNonEnglishSurfaceEntries` function — takes a `LanguageCode` parameter and returns an object with 10 surface dictionary entries: `base` (from `NON_ENGLISH_BASE_DICTIONARIES`), `analytics`, `chartProperties`, `app`, `screen`, `languagePreference`, `accountAndHistoryDetail`, `calculator`, `liveUi`, `chartRuntime`, `accountAccess`. Each surface is looked up by `code` from its respective surface dictionary object.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure translation data.

- **Strengths:**
  - **L2841:** `Partial<Record<LanguageCode, Dictionary>>` allows the object to omit English (which is the default/fallback), avoiding redundancy.
  - **L2858–2872:** The `getCoreNonEnglishSurfaceEntries` function provides a clean, single-call API to retrieve all surface translations for a language, reducing boilerplate in consumer code.
  - The translations cover a comprehensive set of chart UI elements (candle colors, grid lines, axis labels, chart schemes) essential for the trading chart component.
  - **L2842–2855:** All 14 non-English languages are explicitly listed, making it easy to verify completeness.

- **Issues, Bugs & Risks:**
  - **L2798–2799 (Japanese):** The `ja` locale has `Bid: 'Bid価格'` and `Ask: 'Ask価格'` on line 2798, and `Spread: 'スプレッド'` on line 2799. However, looking at other locales (e.g., `ko` at L2814), Bid/Ask are separate from Bid price/Ask price. The Japanese block appears to have all keys but uses English loan words ("Bid"/"Ask") embedded in Japanese text, which is acceptable localization practice for financial terms.
  - **L2839:** The closing brace `};` suggests the parent object ends here. If the file structure changes (e.g., new locale added after this point), it could break parsing. However, this is the final line of the file (L2873 is the last line), so this is the actual end.
  - **L2860:** `NON_ENGLISH_BASE_DICTIONARIES[code]` could return `undefined` if `code` is a language code not in the list (e.g., if a new language is added to `LanguageCode` but not to `NON_ENGLISH_BASE_DICTIONARIES`). The function doesn't guard against this.
  - **L2861–2870:** Similar issue — `analyticsSurface[code]`, `chartPropertiesSurface[code]`, etc. will return `undefined` for unsupported codes, with no error handling or fallback.

- **Recommended Changes & Improvements:**
  1. Add runtime validation in `getCoreNonEnglishSurfaceEntries` to check that `code` exists in `NON_ENGLISH_BASE_DICTIONARIES` and log a warning if not.
  2. Consider adding a type guard or assertion at the call site to ensure the language code is valid before calling this function.
  3. The `Partial<Record<...>>` type on L2841 is appropriate but should be documented that English is intentionally excluded (handled by fallback logic elsewhere).

---

## `src/i18n/languageCommit.ts` (Lines 1–105 of 105)

- **Purpose:** This file implements a deferred language preference commit mechanism that delays applying a language change by one animation frame. This prevents the UI from freezing when a user taps a language row — the checkmark appears immediately (optimistic UI), and the actual translation re-render happens asynchronously on the next frame. It exports three functions: `scheduleLanguagePreferenceCommit` (queue a commit for next frame), `cancelPendingLanguagePreferenceCommit` (drop a pending commit), and `flushPendingLanguagePreferenceCommit` (force-apply any pending commit immediately, e.g., on unmount).

- **Why We Use It:** In RTX5, changing the language triggers re-renders across all `useTranslation()` consumers (tabs, sidebar, chart, settings, etc.). If the language state is set synchronously during the tap event, the entire app re-renders in the same frame as the checkmark update, causing a visible "freeze" or multi-frame lag. By deferring the commit to the next animation frame, the optimistic UI (checkmark) paints first, then the translation re-render follows, creating a smoother perceived experience. This is a performance optimization for mobile UI responsiveness.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** Header comment block. Explains the file's purpose: delays language saving by one paint frame so tapping a language row shows the checkmark immediately before every screen re-renders with translated text. Defines key terms (i18n, requestAnimationFrame).
  - **L15:** Type import for `LanguageCode` from user preferences types.
  - **L16:** Imports `normalizeLanguageCode` from translations module — used to normalize incoming language strings to valid `LanguageCode` values.
  - **L18:** Type alias `LanguageCommit` — a function that takes a `LanguageCode` and returns `void`. This is the actual commit callback that applies the language change.
  - **L20–23:** Module-level state variables:
    - `pendingLanguage`: The language code to commit (or `null` if none pending).
    - `pendingCommit`: The commit callback to invoke (or `null`).
    - `commitScheduled`: Boolean flag to prevent duplicate scheduling.
    - `commitHandle`: Object with a `cancel` method to cancel the scheduled frame.
  - **L25–32:** JSDoc comment for `scheduleLanguagePreferenceCommit`. Explains the rationale: every `useTranslation()` consumer re-renders when `preferences.language` changes, and doing that in the same turn as a row tap freezes the checkmark. Optimistic UI paints first; global re-translate follows.
  - **L33–36:** Function signature: `scheduleLanguagePreferenceCommit(language: unknown, commit: LanguageCommit): void`. Takes an `unknown` language (to be normalized) and a commit callback.
  - **L37:** `pendingLanguage = normalizeLanguageCode(language)` — normalizes the input language to a valid `LanguageCode` (handles edge cases like misspellings or unsupported codes).
  - **L38:** `pendingCommit = commit` — stores the commit callback for later invocation.
  - **L39–41:** Guard clause: if `commitScheduled` is true, return early. This prevents multiple commits from being scheduled simultaneously.
  - **L43:** `commitScheduled = true` — marks that a commit is now scheduled.
  - **L45–57:** `runCommit` closure — the actual commit execution logic:
    - **L46:** `commitScheduled = false` — resets the scheduled flag.
    - **L47:** `commitHandle = null` — clears the handle reference.
    - **L48–49:** Captures `pendingLanguage` and `pendingCommit` into local variables `next` and `apply`.
    - **L50–51:** Nullifies the module-level pending state (`pendingLanguage = null`, `pendingCommit = null`).
    - **L52–54:** Guard: if `next` or `apply` is null/undefined, return early (handles cancellation race).
    - **L56:** `apply(next)` — invokes the commit callback with the normalized language code.
  - **L59:** `usingRaf` check — detects if `requestAnimationFrame` is available (browser vs. non-browser environment).
  - **L60–63:** `scheduleAfterFrame` — if RAF is available, use `globalThis.requestAnimationFrame`; otherwise, fall back to `setTimeout(() => callback(Date.now()), 16)` (16ms ≈ 1 frame at 60fps). The `as unknown as number` cast handles the different return types (number vs. Timeout).
  - **L65–66:** Comment explains the strategy: one paint frame so the language list can flip the checkmark, then commit on a macrotask so React finishes the press-frame render first.
  - **L67–74:** `scheduleAfterFrame` callback:
    - **L68:** Inside the RAF callback, schedules `runCommit` via `setTimeout(runCommit, 0)` — this ensures the commit runs on a macrotask after React finishes rendering.
    - **L69–73:** Creates a `commitHandle` with a `cancel` method that clears the inner `setTimeout` timer. This allows cancellation of the macrotask but NOT the RAF itself (see issue below).
  - **L76–84:** Sets `commitHandle` to cancel the RAF frame itself:
    - **L78–79:** If using RAF and `cancelAnimationFrame` is available, cancels the animation frame.
    - **L81:** Otherwise, clears the fallback timeout using `clearTimeout`.
  - **L87–94:** `cancelPendingLanguagePreferenceCommit` function:
    - **L89–90:** Nullifies `pendingLanguage` and `pendingCommit`.
    - **L91:** Resets `commitScheduled` to false.
    - **L92:** Calls `commitHandle?.cancel()` to cancel any scheduled frame/timeout.
    - **L93:** Nullifies `commitHandle`.
  - **L96–104:** `flushPendingLanguagePreferenceCommit` function:
    - **L98–99:** Captures `pendingLanguage` and `pendingCommit` into local variables.
    - **L100:** Calls `cancelPendingLanguagePreferenceCommit` to clear state and cancel any pending frame.
    - **L101–103:** If `next` and `apply` exist, invokes `apply(next)` immediately. This is used on unmount to ensure a fast back navigation still persists the language change.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a UI performance optimization module.

- **Strengths:**
  - **L20–23:** Module-level state variables are well-organized and clearly named, making the deferred commit logic easy to follow.
  - **L25–32:** Excellent JSDoc comment explaining the performance rationale and the problem being solved.
  - **L39–41:** Guard clause prevents duplicate scheduling, avoiding race conditions.
  - **L59–63:** Environment detection for `requestAnimationFrame` with a fallback to `setTimeout` ensures compatibility across environments (browser, RN, Node.js).
  - **L96–104:** `flushPendingLanguagePreferenceCommit` provides a safety net for unmount scenarios, ensuring language changes aren't lost if the user navigates away quickly.

- **Issues, Bugs & Risks:**
  - **L67–74 (RAF callback):** Inside the RAF callback, a new `setTimeout(runCommit, 0)` is scheduled, and `commitHandle` is reassigned to cancel this inner timeout. However, the outer `commitHandle` (set at L76) is overwritten at L69. If `cancelPendingLanguagePreferenceCommit` is called between L67 (RAF scheduled) and L69 (inner timeout scheduled), the outer `commitHandle.cancel()` will cancel the RAF but the inner timeout will still fire, potentially invoking `runCommit` after cancellation. This is a race condition.
  - **L68:** `setTimeout(runCommit, 0)` uses a macrotask, which is correct for ensuring React finishes rendering. However, the 0ms delay is implementation-dependent and may not guarantee the desired behavior in all JS engines.
  - **L37:** `normalizeLanguageCode(language)` is called without validation that `language` is a valid input. If `normalizeLanguageCode` throws on invalid input, the error is unhandled.
  - **L52–54:** The guard `if (!next || !apply)` handles the case where `pendingLanguage` or `pendingCommit` is null. However, `normalizeLanguageCode` might return a falsy value for invalid codes, which could mask bugs.
  - **No cleanup on module reload:** If the module is reloaded (e.g., hot module replacement), the module-level state variables persist, potentially causing stale commits.

- **Recommended Changes & Improvements:**
  1. **Fix the race condition at L67–74:** Store the inner `setTimeout` ID in a variable that can be cancelled by the outer `commitHandle.cancel()`. Alternatively, use a single cancellation mechanism that handles both the RAF and the inner timeout.
  2. **Add input validation at L37:** Check that `language` is a valid type before calling `normalizeLanguageCode`, or ensure `normalizeLanguageCode` handles invalid inputs gracefully.
  3. **Add error handling:** Wrap the `apply(next)` call at L56 in a try-catch to prevent unhandled exceptions from breaking the commit chain.
  4. **Document the cancellation semantics:** Clarify in comments what happens if `cancelPendingLanguagePreferenceCommit` is called at different points in the schedule-execution lifecycle.
  5. **Consider using `queueMicrotask`** instead of `setTimeout(…, 0)` for more predictable timing, or document why `setTimeout` was chosen.


---
<!-- chunk:m09-c017 in=9215 out=2007 verified=true -->

## `src/i18n/surfaces/chartToolsSurface.ts` (Lines 1–274 of 969)
- **Purpose:** This file defines the i18n (internationalization) translation dictionary for chart tool screens in the RTX5 mobile trading app. It covers Chart Preferences, Specifications, Price Alerts, Indicators, and Colors across multiple languages (English, Spanish, Portuguese, French, German — with more languages in the remaining 695 lines). It provides localized UI strings so the application can render text in the user's preferred language.

- **Why We Use It:** Centralized translation strings for chart-related UI surfaces allow the app to support 15 languages. This dictionary is consumed by the main translation system (`src/i18n/translations.ts`) which merges all surface-level dictionaries into a single runtime dictionary keyed by `LanguageCode`. This pattern enables locale switching at runtime and ensures all chart tool UI elements are properly localized for international trading users.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L8:** File header comment block. Identifies the file path, states its purpose (translation strings for chart tool screens across 15 languages), lists the specific screen areas covered (Chart Preferences, Specification, Price Alerts, Indicators, Colors), and notes that it is merged into the main dictionary by `src/i18n/translations.ts`.
  - **L10:** Imports `LanguageCode` type from `../../state/userPreferences`. This type constrains the valid keys of the `Record` to specific language codes.
  - **L11:** Imports `Dictionary` type from `../translations`. This defines the shape of each per-language dictionary (likely `Record<string, string>`).
  - **L13:** Comment describing the scope of chart tool screen translations (settings, specification, alerts, indicators, colors).
  - **L14:** Declares the exported constant `chartToolsSurface` typed as `Record<LanguageCode, Dictionary>`. This is a mapping from each language code to its dictionary of translation key-value pairs.
  - **L15:** English (`en`) is an empty object `{}` — English strings serve as the fallback/source keys; the keys themselves are the English text.
  - **L16–L83:** Spanish (`es`) translation block. Contains approximately 67 key-value pairs covering:
    - **L17:** 'Chart Preferences' → 'Preferencias del gráfico'
    - **L18:** 'CHART CONFIGURATION' and 'CHART SCALE' uppercase header translations
    - **L19:** 'TRADING', 'SHOW ON CHART', 'ALERTS' section labels
    - **L20–L21:** 'Price source', 'Open order mode', 'Bid prices', 'Ask prices' — price source configuration options
    - **L22:** 'Regular', 'Risk calculator', 'One-click' — order mode options
    - **L23–L38:** Chart display preferences: scroll-to-last-bar, reset-vertical-scale, auto-scale, vertical-movement, one-click panel, ticker, OHLC, quick trading buttons, live price line, last price line, grid, period separators, object descriptions, trade levels
    - **L39–L42:** Buy/sell trade visibility toggles with SL/TP descriptions
    - **L43–L48:** Price Alerts section: 'Price Alerts', chart preferences note, trading hours, market status indicators
    - **L49–L51:** Specification fields: minimum/maximum volume, step, contract size, stop level, swap long/short
    - **L52–L59:** Alert creation UI: NEW ALERT, MY ALERTS, conditions, notes, validation messages, empty state
    - **L60–L82:** Technical indicator names (30+ indicators like Bollinger Bands, RSI, MACD, etc.) translated to Spanish
    - **L83:** Closing brace for `es` block
  - **L84–L151:** Portuguese (`pt`) translation block. Structurally identical to the Spanish block with Portuguese translations for all the same keys. Notable: 'Loading...' → 'Carregando...' (L115), indicator translations properly localized.
  - **L152–L219:** French (`fr`) translation block. Mirrors the same key structure with French translations. Notable entries: 'Alertes de prix' (L179), 'Heures de trading' (L181), indicator names kept in some cases like 'Ichimoku Kinko Hyo' (L198).
  - **L200–L219:** French indicator/style continuation: Stochastic Oscillator, Accumulation/Distribution, Accelerator Oscillator, chart style options (Hollow Candles, Bars, Line, etc.), color selection, menu ordering.
  - **L220–L274:** German (`de`) translation block. Begins at L220 with 'Chart-Einstellungen'. Covers chart configuration, display options, trade levels, alerts, and indicators. Notable: L265–L274 covers indicator names partially — some kept in English (e.g., 'Bears Power', 'Commodity Channel Index'), indicating possible incomplete translation or intentional keeping of English names for technical indicators that are proper nouns in trading terminology. The block is truncated at L274 (continues in remaining 695 lines).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a static i18n dictionary file with no network calls, API endpoints, or protocol definitions.

- **Strengths:**
  - **L14:** Strong typing via `Record<LanguageCode, Dictionary>` ensures compile-time checking that all required language codes have a dictionary entry.
  - **L15:** English as empty object `{}` is a clean convention — English keys serve as the source/fallback language, avoiding redundant duplication.
  - **Consistent key structure across languages (L16–L274):** Each language provides the same set of keys, ensuring no missing translations at runtime.
  - **Comprehensive indicator coverage (L60–L82, L128–L150, L196–L218, L264–L274):** Over 30 technical indicators are localized, critical for a trading application serving international users.
  - **Domain-specific translations:** Financial/trading terminology is properly localized (e.g., 'Bid'/'Ask' kept as industry terms, 'lots' properly translated).

- **Issues, Bugs & Risks:**
  - **L265–L274 (German indicators partially in English):** Some German translations leave English indicator names untranslated (e.g., 'Bears Power' at L269, 'Bulls Power' at L269, 'Commodity Channel Index' at L270, 'Force Index' at L271, 'Momentum' at L271). While some are proper nouns, 'Bears Power' and 'Force Index' could be translated as 'Bären-Stärke'/'Kraft-Index'. This may indicate incomplete translation coverage for the German locale.
  - **No fallback mechanism visible in this file:** The file relies on the parent `translations.ts` to handle missing keys, but if a language is missing a key that exists in others, runtime behavior is unclear without seeing the merge logic.
  - **File is 969 lines total but only 274 shown:** The remaining 695 lines likely contain additional languages (it, nl, pl, zh, ja, etc.) based on the stated 15 languages. Cannot assess completeness of coverage from this slice alone.
  - **L156 (French apostrophe handling):** Uses `"Mode d'ouverture des ordres"` with escaped single quotes inside double quotes — this pattern is repeated extensively (L160, L161, L162, L163, etc.) and is correct but verbose. A potential maintenance risk if someone forgets to switch quote styles.
  - **No runtime validation:** The file is a static data export with no runtime checks that all language dictionaries have identical key sets. A missing key would only surface as an untranslated string at runtime.

- **Recommended Changes & Improvements:**
  - **Add a type-level key constraint:** Define a shared `ChartToolKeys` type (e.g., union of all literal string keys) so TypeScript enforces that every language dictionary contains the exact same set of keys, catching missing translations at compile time.
  - **Complete German indicator translations:** Review L265–L274 and translate indicators like 'Bears Power' → 'Bären-Stärke', 'Bulls Power' → 'Stier-Stärke', 'Force Index' → 'Kraft-Index', 'Momentum' → 'Momentum' (this one is acceptable in German trading context).
  - **Add a unit test** that iterates all language dictionaries and asserts they contain identical key sets, preventing silent missing translations.
  - **Consider extracting shared indicator names** into a constants file to avoid duplication across surfaces (e.g., if indicators appear in multiple UI contexts).


---
<!-- chunk:m09-c018 in=9833 out=3779 verified=true -->

## `src/i18n/surfaces/chartToolsSurface.ts` (Lines 275–548 of 969)
- **Purpose:** This file slice provides localized translation strings for the chart tools/preferences surface within the RTX5 mobile app. It maps canonical English i18n keys to target-language equivalents for four locales: German (`de`), Italian (`it`), Russian (`ru`), Turkish (`tr`), and the beginning of Arabic (`ar`). It covers chart configuration, indicator names, alert management, trading hours, and instrument specification labels.
- **Why We Use It:** Internationalization (i18n) is mandatory for a global trading terminal. By isolating chart-tool translations into dedicated "surface" files, the codebase enables tree-shaking and modular loading — only the translations relevant to the currently rendered surface are loaded. Consumers are React Native components that render chart settings panels, indicator selectors, alert dialogs, and instrument specification displays.

### Line-by-Line & Comment Walkthrough

- **L275–276:** Continuation of the `de` (German) block. `'Accumulation/Distribution'` → `'Akkumulation/Distribution'`, `'Market Profile'` → `'Marktprofil'`. L276 adds `'Money Flow Index'` (kept in English, a common convention for proper indicator names in German) and `'On Balance Volume'` (also kept in English).

- **L277–278:** More indicator translations in German. `'Accelerator Oscillator'` kept English, `Alligator` kept English, `'Awesome Oscillator'` kept English. `Fractals` translated to `'Fraktale'`, `'Gator Oscillator'` kept English, `'Market Facilitation Index'` kept English. These are standard technical analysis indicator names that are often left in English in German trading communities.

- **L279–280:** UI property labels in German: `Level` → `'Level'` (loanword), `Value` → `'Wert'`, `Description` → `'Beschreibung'`, `Preview` → `'Vorschau'`, `Style` → `'Stil'`, `Width` → `'Stärke'`, `Line` → `'Linie'`. These are chart drawing tool property labels.

- **L281–282:** Line style translations in German: `Solid` → `'Durchgezogen'`, `Dashed` → `'Gestrichelt'`, `Dotted` → `'Gepunktet'`, `'Dash-dot'` → `'Strich-Punkt'`, `'Dash-dot-dot'` → `'Strich-Punkt-Punkt'`. `Unknown` → `'Unbekannt'`. These map to chart annotation line-style options.

- **L283–284:** Candle/stick chart style names in German: `'HOLLOW CANDLES'` → `'HOHLE KERZEN'`, `BARS` → `'BALKEN'`, `LINE` → `'LINIE'`. Trend direction labels: `Uptrend` → `'Aufwärtstrend'`, `Downtrend` → `'Abwärtstrend'`. `Body` → `'Körper'`. These are chart type selectors and candle-body terminology.

- **L285–287:** Color and menu-order labels in German: `'Select Color'` → `'Farbe wählen'`, `Transparent` → `'Transparent'` (same in German), `'Order of menu items'` → `'Reihenfolge der Menüpunkte'`. Closing brace on L287 ends the `de` locale block.

- **L288–289:** Start of the `it` (Italian) locale block. `'Chart Preferences'` → `'Preferenze del grafico'`.

- **L290–291:** Section headers in Italian: `'CHART CONFIGURATION'` → `'CONFIGURAZIONE DEL GRAFICO'`, `'CHART SCALE'` → `'SCALA DEL GRAFICO'`. `TRADING` → `'TRADING'` (loanword kept), `'SHOW ON CHART'` → `'MOSTRA SUL GRAFICO'`, `ALERTS` → `'AVVISI'`.

- **L292–294:** Trading mode labels in Italian: `'Price source'` → `'Fonte dei prezzi'`, `'Open order mode'` → `'Modalità di apertura ordini'`, `Bid/Ask prices` translations. `Regular` → `'Normale'`, `Risk calculator` → `'Calcolatore di rischio'`, `One-click` → `'Un clic'`.

- **L295–298:** Chart interaction preferences in Italian: scroll, reset scale, auto-scale, vertical movement labels with their descriptions. All properly localized.

- **L299–306:** Chart visibility toggles in Italian: one-click panel, ticker, OHLC, quick trading buttons, live price line, last price line, grid, grid hide/show. All properly mapped.

- **L307–310:** Grid and object visibility in Italian: period separators, object descriptions, trade levels. L311–314 add buy/sell trade display toggles with their SL/TP description strings.

- **L315–320:** Price alerts section and trading hours in Italian: `'Price Alerts'` → `'Avvisi di prezzo'`, market open/closed/pre-market/after-hours status labels, loading state.

- **L321–326:** Instrument specification fields in Italian: minimum/maximum volume, step, contract size, stop level, swap long/short. Alert form fields: `Condition`, `Note`, symbol placeholder, notification note.

- **L327–331:** Validation messages and alert management in Italian: `Above`/`Below` conditions, required field errors, price validation, failed creation error, empty state message for alerts.

- **L332–342:** Technical indicator names in Italian: category headers (`Indicators`, `Trend`, `Oscillators`, `Volumes`) and individual indicator names from ADX through Williams' Percent Range. Proper Italian translations for common indicators (e.g., `'Media mobile'` for Moving Average), with proper nouns like `'Ichimoku Kinko Hyo'` kept in original form.

- **L343–354:** More indicators and UI property labels in Italian: Accumulation/Distribution, Market Profile, Money Flow Index, Alligator, Fractals, Gator Oscillator, etc. Style/width/line properties, candle types, and color selection follow the same pattern as German.

- **L355:** Closing brace ends the `it` locale block.

- **L356–357:** Start of `ru` (Russian) locale block. `'Chart Preferences'` → `'Настройки графика'`.

- **L358–361:** Section headers and trading mode labels in Russian: chart configuration, scale, trading, alerts, price source, order mode, bid/ask prices.

- **L362–366:** Order mode and chart interaction in Russian: `Regular` → `'Обычный'`, risk calculator, one-click, scroll/reset/auto-scale, vertical movement descriptions.

- **L367–374:** Chart visibility toggles in Russian: one-click panel, ticker, OHLC, quick buttons, live/last price lines, grid toggles. All properly translated to Russian.

- **L375–382:** Grid/period/object/trade-level display toggles and buy/sell trade descriptions in Russian, including SL/TP notation preserved as-is (standard trading terminology).

- **L383–388:** Price alerts and trading hours in Russian: alert labels, market status (open/closed/pre-market/after-hours), loading state, close/open countdown labels.

- **L389–394:** Instrument specifications in Russian: volume limits, step, contract size, stop level, swap values. Alert form fields: condition, note, symbol placeholder, optional note.

- **L395–399:** Validation and alert management in Russian: above/below conditions, required fields, error messages, empty state instructions.

- **L400–414:** Indicator names in Russian: category headers and all technical indicators from ADX to Market Facilitation Index. Includes proper Russian names for Bollinger Bands, Moving Average, RSI, Stochastic, etc. Ichimoku kept in original Latin script (standard practice in Russian trading communities).

- **L415–422:** UI property labels in Russian: Level, Value, Description, Preview, Style, Width, Line, line styles, candle types, trend directions, color selection, menu order. Closing brace on L423 ends the `ru` block.

- **L424–425:** Start of `tr` (Turkish) locale block. `'Chart Preferences'` → `'Grafik tercihleri'`.

- **L426–430:** Section headers and trading labels in Turkish: chart configuration, scale, trading, alerts, price source, order mode, bid/ask prices, order modes (Regular, Risk calculator, One-click).

- **L431–434:** Chart interaction in Turkish: scroll, reset scale, auto-scale, vertical movement. Proper Turkish translations.

- **L435–442:** Chart visibility toggles in Turkish: one-click panel, ticker, OHLC, quick buttons, live/last price lines, grid. All properly localized with Turkish-specific terminology.

- **L443–450:** Grid/period/object/trade-level display and buy/sell trade descriptions in Turkish. SL/TP notation preserved. Proper Turkish translations throughout.

- **L451–456:** Price alerts and trading hours in Turkish: alert labels, market status, loading state, countdown labels.

- **L457–462:** Instrument specifications in Turkish: volume limits, step, contract size, stop level, swap values. Alert form fields with proper Turkish labels.

- **L463–467:** Validation and alert management in Turkish: conditions, required fields, validation errors, empty state instructions.

- **L468–482:** Indicator names in Turkish: category headers and technical indicators. Notable: `'Ichimoku Kinko Hyo'` kept in original form (L470), common in Turkish trading communities. Proper translations for standard indicators like Moving Average, Bollinger Bands, Stochastic, etc.

- **L483–490:** UI property labels in Turkish: style, width, line, line types, candle types, trends, body, color selection, menu order. Closing brace on L491 ends the `tr` block.

- **L492–493:** Start of `ar` (Arabic) locale block. `'Chart Preferences'` → `'تفضيلات الرسم البياني'`.

- **L494–498:** Section headers and trading labels in Arabic: chart configuration, scale, trading, alerts, price source, order mode, bid/ask prices, order modes. All properly translated to Arabic.

- **L499–502:** Chart interaction in Arabic: scroll, reset scale, auto-scale, vertical movement. RTL language content properly handled.

- **L503–509:** Chart visibility toggles in Arabic: one-click panel, ticker, OHLC, quick buttons, live/last price lines. Consistent Arabic translations.

- **L510–518:** Grid/period/object/trade-level display and buy/sell trade descriptions in Arabic. SL/TP preserved. Proper Arabic charting terminology.

- **L519–524:** Price alerts and trading hours in Arabic: alert labels, market status indicators, loading state, countdown labels.

- **L525–530:** Instrument specifications in Arabic: volume limits, step, contract size, stop level, swap values. Alert form fields properly translated.

- **L531–535:** Validation and alert management in Arabic: conditions, required field errors, validation messages, empty state instructions.

- **L536–548:** Indicator names in Arabic: category headers (Indicators, Trend, Oscillators, Volumes) and individual indicator names from ADX through On Balance Volume. Notable: `'Ichimoku Kinko Hyo'` → `'إيشيموكو كينكو هيو'` (transliterated into Arabic script, L538) — this differs from the Turkish convention of keeping it in Latin script. `ZigZag` → `'زجزاج'` (transliterated). Slice ends mid-Arabic block at L548.

---

### Backend URLs, Endpoints, Protocols & Response Contracts
None in this slice. This is a pure static i18n translation data file with no network calls, API endpoints, or protocol definitions.

---

### Strengths
1. **Consistent key structure (L275–548):** Every locale block mirrors the same set of translation keys, ensuring complete coverage for all chart tools UI elements. This systematic approach reduces missing translation bugs.
2. **Comprehensive locale coverage (L288–548):** Four complete locales (it, ru, tr) plus partial ar coverage of a complex trading domain, demonstrating thorough i18n planning for a global trading platform.
3. **Domain-appropriate translation decisions:** Technical indicator names like "Ichimoku Kinko Hyo" are kept in Latin script for Turkish (L470) but transliterated for Arabic (L538), respecting audience-specific conventions.
4. **SL/TP abbreviation preservation (e.g., L312, L380, L448, L516):** Stop Loss / Take Profit abbreviations are preserved across all languages, which is standard practice in international trading communities.
5. **Error message localization (L329, L397, L465, L533):** Validation and error messages are fully translated, which is critical for user-facing form interactions.

---

### Issues, Bugs & Risks
1. **Arabic block is incomplete (L548):** The `ar` locale block is cut off mid-entry at L548 (the slice ends without a closing brace for the `ar` block). While this is likely a slice boundary artifact rather than a code bug, it means the `ar` locale may have missing translations for indicator names, UI properties, line styles, and candle types if the source file itself is incomplete.
2. **Inconsistent indicator name handling across locales:** German (L275–278) keeps most indicator names in English, Italian (L343–345) translates some but keeps others like "Awesome Oscillator" in English, Russian (L413) translates "Awesome Oscillator" to "Чудесный осциллятор" — this is standard but potentially confusing for users who switch languages. There is no fallback mechanism visible in this data file.
3. **`TRADING` kept as English loanword in Italian (L291):** `'TRADING': 'TRADING'` — while acceptable in Italian trading communities, this may not be ideal for all Italian-speaking users. The same applies to the Turkish locale (L427) where `TRADING` is translated to `'İŞLEM'` which is better.
4. **RTL rendering concerns (L492–548):** The Arabic block provides translations but there is no evidence in this data file of RTL layout configuration. If the consuming React Native components don't handle `i18n.dir()` or `StyleSheet.hairlineWidth` with RTL awareness, the Arabic translations could render incorrectly in mixed LTR/RTL contexts.
5. **Large static object without lazy loading hints (throughout):** Each locale block contains ~65+ key-value pairs. If all locales are bundled together without dynamic import/chunking, this could impact initial bundle size on mobile devices with limited memory.

---

### Recommended Changes & Improvements
1. **Verify Arabic completeness:** Confirm that the `ar` locale block in the full source file is complete and includes all keys present in the `de`, `it`, `ru`, and `tr` blocks (especially indicator names after L548 and UI property labels).
2. **Consider standardizing untranslated indicator names:** Establish a policy for whether proper-noun indicators (Ichimoku, ZigZag, Awesome Oscillator, Gator Oscillator) should be transliterated or kept in English across all locales, and document this in a shared i18n style guide.
3. **Add runtime key-completeness validation:** Implement a development-mode assertion that checks every locale has the same set of keys as the reference locale (typically `en`), to catch missing translations at build time or in CI.
4. **Evaluate lazy-loading strategy:** For mobile performance, consider splitting each locale into separate chunks that can be dynamically imported based on the user's language preference, rather than bundling all locales together.
5. **Test RTL rendering:** Ensure that the Arabic translations are tested with the full RTL rendering pipeline, including bidirectional text handling for mixed Arabic/English content (e.g., "SL / TP" within Arabic sentences at L516).


---
<!-- chunk:m09-c019 in=9081 out=975 verified=true -->

## `src/i18n/surfaces/chartToolsSurface.ts` (Lines 549–785 of 969)

- **Purpose:** This file segment is part of the internationalization (i18n) resource bundle for the RTX5 trading terminal's chart tools surface. It provides localized translation keys for chart-related UI elements, settings, indicator names, and alert functionality across multiple languages: Arabic (`ar`), Hindi (`hi`), Bengali (`bn`), Chinese (`zh`), and partially Japanese (`ja`). The content is used to render labels, descriptions, and interactive controls within the chart configuration and alert creation interfaces.

- **Why We Use It:** This i18n support ensures that global users can interact with the trading platform in their native language, improving accessibility and usability. The translations are consumed by the frontend UI components (likely React/React Native) during rendering, allowing dynamic label switching based on user locale. This abstraction prevents hardcoding strings and enables modular language packs.

- **Line-by-Line & Comment Walkthrough:**
  - **L549–L558:** Arabic translations for technical chart terms (e.g., 'Accelerator Oscillator' → 'مذبذب التسارع') and UI labels ('Level' → 'المستوى'). Includes line styles like 'Dash-dot-dot'. Also includes functional labels like 'Select Color' and menu ordering.
  - **L560–L627:** Hindi translations covering identical structure as Arabic. Includes technical indicators (e.g., 'Ichimoku Kinko Hyo' → 'इचिमोकु किन्को ह्यो'), trading hours, alert validation messages, and color styles. Notably, includes "Order of menu items" → 'मेन्यू आइटम का क्रम'.
  - **L628–L695:** Bengali translations mirroring Hindi structure. Covers same indicators and UI elements with culturally appropriate translations (e.g., 'Awesome Oscillator' → 'অসাম অসিলেটর'). Maintains consistency in key-value pairs across locales.
  - **L696–L763:** Chinese translations using simplified characters. Includes financial terminology precision (e.g., 'Swap long, pips' → '多头库存费（点）'). Technical indicator names follow standard financial Chinese conventions (e.g., 'Bollinger Bands' → '布林带').
  - **L764–L785:** Partial Japanese translation block starting at line 764. Covers chart preferences and basic UI elements but is incomplete (ends mid-block). Translations use standard Katakana for technical terms (e.g., 'チャート設定' for 'Chart Preferences').

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `None in this slice`

- **Strengths:** 
  - Comprehensive multilingual support covering major global markets (Arabic, Hindi, Bengali, Chinese, Japanese).
  - Consistent key structure across all languages ensuring maintainability.
  - Accurate financial terminology translation, especially for complex indicators like 'Ichimoku Kinko Hyo'.
  - Includes both UI labels and technical indicator names in all supported languages.
  - Proper handling of special characters and scripts (e.g., Devanagari for Hindi, Bengali script, Chinese characters).

- **Issues, Bugs & Risks:** 
  - **L785:** Incomplete Japanese translation block (cuts off at "Show object descriptions"). This will cause missing UI labels for Japanese users.
  - **L617:** Inconsistent translation pattern for "Awesome Oscillator" - Hindi uses 'ऑसम ऑसिलेटर' while other languages use more direct translations.
  - **L685:** Bengali translation for "Awesome Oscillator" uses 'অসাম অসিলেটর' which may not be the standard financial term in Bengali trading communities.
  - **L746:** Chinese translation for "DeMarker" remains in English ('DeMarker') rather than providing Chinese equivalent.

- **Recommended Changes & Improvements:** 
  - Complete the Japanese translation block that appears to be truncated.
  - Standardize technical indicator translations across all languages using established financial terminology in each locale.
  - Add validation to ensure all language blocks have complete key coverage.
  - Consider adding RTL (right-to-left) support indicators for Arabic text rendering.
  - Add comments indicating the source of technical terminology to ensure consistency with financial industry standards in each region.
  - Implement a fallback mechanism for missing translations to prevent UI breaks.


---
<!-- chunk:m09-c020 in=6375 out=2820 verified=true -->

## `src/i18n/surfaces/chartToolsSurface.ts` (Lines 786–969 of 969)

- **Purpose:** This file segment defines the **i18n (internationalization) translation strings** for the **Chart Tools / Chart Preferences / Price Alerts** UI surface in RTX5, covering three locales: **Japanese (ja)**, **Korean (ko)**, and **Indonesian (id)**. Each locale object provides translations for chart configuration labels, toggle descriptions, trading hours indicators, price alert form fields/validation messages, indicator names (e.g., Bollinger Bands, Ichimoku, MACD), drawing style options, and menu ordering strings.

- **Why We Use It:** RTX5 is a multi-market mobile trading terminal targeting a global audience. This i18n module ensures that all user-facing chart tools, overlays, and alert management UI elements are properly localized for non-English-speaking traders. This pattern centralizes translation strings per UI surface (the "chart tools" surface) into a single file so the i18n resolution engine can load them lazily or at startup. Consumers are likely React Native components rendering chart preference panels, indicator pickers, alert creation modals, and trading hours displays.

- **Line-by-Line & Comment Walkthrough:**
  - **L786:** Japanese translations begin mid-object for chart trade level display labels (`'取引レベルを表示'`) and their descriptions. This line also includes `'チャートに取引レベルのラインを表示します'` — the tooltip/description for showing trade level lines on the chart.
  - **L787–790:** Japanese translations for buy/sell trade display options (`'買いポジションを表示'`, `'売りポジションを表示'`) with descriptions mentioning SL/TP (Stop Loss / Take Profit) overlays on the chart.
  - **L791–792:** Price Alerts header (`'価格アラート'`) and the note that chart preferences apply globally to all trading accounts (`'チャート設定はすべての取引口座に適用されます'`). This is a scoping disclaimer.
  - **L793:** `'取引時間'` for TRADING HOURS section header and `'情報'` for the INFO key — likely a tab or section label.
  - **L794–796:** Market status strings: open/closed, pre-market, after-hours, loading state (`'読み込み中...'`), countdown strings (`'クローズまで'`, `'オープンまで'`).
  - **L797–799:** Financial instrument specifications: minimum/maximum volume in lots (`'最小取引量（ロット）'`, `'最大取引量（ロット）'`), Step, Contract size, Stop level in pips, Swap long/short in pips. These are likely displayed in a contract specification or instrument details panel.
  - **L800–801:** Alert creation UI: `'新規アラート'` (NEW ALERT button), `'マイアラート'` (MY ALERTS list header), `Condition`/`Note` form labels, and placeholder `'例: EURUSD'`.
  - **L802–803:** `'任意の通知メモ'` for optional notification note field. `Above`/`Below` direction selectors for alert conditions.
  - **L804–807:** Validation messages: symbol required, valid price > 0, creation failure with retry suggestion, Set Alert button, empty state (`'アラートはありません'`), and empty state helper text.
  - **L808–826:** Japanese translations for technical indicator names used in the indicator picker UI: Trend category indicators (ADI, Bollinger Bands, Envelopes, Ichimoku, MA, Parabolic SAR, StdDev, ZigZag, ATR), Oscillator indicators (Bears/Bulls Power, CCI, DeMarker, Force Index, Momentum, MAO, RSI, RVI, Stochastic, Williams %R), Volume indicators (Accumulation/Distribution, Market Profile, Money Flow Index, On Balance Volume), and bill Williams-style indicators (Accelerator Oscillator, Alligator, Awesome Oscillator, Fractals, Gator Oscillator, Market Facilitation Index). Also includes generic labels: Level, Value, Description, Preview, Style, Width, Line.
  - **L825–826:** Line style options: Solid, Dashed, Dotted, Dash-dot, Dash-dot-dot, and Unknown fallback.
  - **L827–831:** Chart type options (Hollow Candles, Bars, Line), trend direction labels (Uptrend/Downtrend), Body label, color picker labels (Select Color, Transparent), and `'メニュー項目の順序'` for menu item ordering. Japanese block ends at L831.

  - **L832–899:** **Korean (ko)** locale block. Mirrors the Japanese block's structure exactly.
    - **L832–838:** Chart preferences header, configuration, scale, trading sections, price source (bid/ask), order mode, regular/risk calculator/one-click mode labels.
    - **L839–844:** Scroll to last bar, reset vertical scale, auto-scale, vertical movement, one-click panel at bottom — all chart interaction settings.
    - **L845–853:** Toggle labels and descriptions for ticker, OHLC, quick trading buttons, live price line, last price line, grid, hide/show grid, period separators, object descriptions.
    - **L854–860:** Trade level lines, buy/sell trade overlays with SL/TP, price alerts header, and the global-scoping disclaimer for chart preferences.
    - **L861–867:** Trading hours, market open/closed, pre-market, after-hours, loading, countdown strings, minimum/maximum volume in lots, step, contract size, stop level, swap long/short.
    - **L868–875:** Alert UI: new alert, my alerts, condition/note fields, EURUSD placeholder, optional note, Above/Below directions, validation messages (symbol required, valid price, creation failure), Set Alert button, empty state.
    - **L876–898:** Korean indicator names — full set matching the Japanese block structure. Korean block ends at L899.

  - **L900–967:** **Indonesian (id)** locale block. Mirrors the same structure.
    - **L900–906:** Chart preferences, configuration, scale, trading, show on chart, alerts headers. Price source (bid/ask), order mode, regular, risk calculator, one-click.
    - **L907–914:** Scroll to last bar, reset vertical scale, auto-scale, vertical movement, one-click panel at bottom, ticker, OHLC display.
    - **L915–921:** Quick trading buttons, live price line, last price line, grid, hide/show grid, period separators, object descriptions.
    - **L922–928:** Trade levels, buy/sell trades with SL/TP, price alerts, global scoping disclaimer.
    - **L929–935:** Trading hours, market status, countdowns, volume limits, step, contract size, stop level, swap long/short.
    - **L936–943:** Alert UI — new alert, my alerts, condition/note, placeholder, optional note, Above/Below, validation messages, Set Alert, empty states.
    - **L944–966:** Indicator names — notable that many indicator names in Indonesian are kept in English (e.g., "Average Directional Movement Index", "Bollinger Bands", "Ichimoku Kinko Hyo", "Moving Average", "Parabolic SAR", "ZigZag", "Bears Power", "Bulls Power", "CCI", "DeMarker", "Force Index", "Momentum", "MAO", "RSI", "RVI", "Stochastic Oscillator", "Williams' Percent Range", "Money Flow Index", "On Balance Volume", "Accelerator Oscillator", "Alligator", "Awesome Oscillator", "Fractals", "Gator Oscillator", "Market Facilitation Index"). This is because these are proper technical names used universally in trading.
    - **L959–966:** Style options (Solid, Dashed, Dotted, Dash-dot, Dash-dot-dot), Unknown, chart types (Hollow Candles, Bars, Line), Uptrend/Downtrend, Body, Select Color, Transparent, menu item ordering.
  - **L967:** Closing brace of the `id` locale object.
  - **L968:** Closing brace of the parent export object (semicolon terminates the statement).
  - **L969:** Empty trailing line.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a static i18n translation data file with no HTTP/WebSocket/TCP interaction.

- **Strengths:**
  - **L786–967:** Excellent structural consistency — all three locale blocks (ja, ko, id) contain identical key sets, ensuring no missing translations that could cause fallback-to-English bugs at runtime.
  - **L808–826 (ja) / L876–898 (ko) / L944–958 (id):** Comprehensive coverage of technical indicator names, which is critical for a trading application where users expect precise terminology in their native language.
  - **L791–792 / L859–860 / L927–928:** The "Chart preferences are applied to all trading accounts" string is correctly scoped as a global disclaimer, preventing user confusion about per-account vs. global settings.
  - **L804–807 / L872–875 / L940–943:** Validation error messages are specific and actionable ("Enter a valid price greater than 0"), reducing user frustration during alert creation.
  - **L945–958 (id):** Keeping well-known English indicator names (Bollinger Bands, Ichimoku, etc.) alongside Indonesian translations for domain-specific UI labels (e.g., "Deskripsi", "Lebar") shows thoughtful localization strategy — trading terminology is kept international while UI chrome is localized.

- **Issues, Bugs & Risks:**
  - **L944–958 (id):** Several indicator names in the Indonesian locale are left entirely in English without any translation at all (e.g., "Average Directional Movement Index", "Moving Average", "Stochastic Oscillator"). While some may be acceptable as international proper nouns, Indonesian traders typically use localized versions. This could confuse users who expect at least partial Indonesian naming for well-known indicators. Compare with the Korean locale (L876–890) which provides full Korean translations for all indicators.
  - **L961 (id):** `'Putus-putus'` for Dashed and `'Titik-titik'` for Dotted — these are somewhat colloquial. More standard Indonesian technical terms would be `'Garis putus-putus'` or using the formal line style terminology.
  - **General structural risk:** The massive flat key-value structure across ~180 lines per locale creates a maintenance burden. If a new key is added to one locale but not others, runtime key-not-found errors or fallback-to-key-string behavior could surface in the UI. There is no compile-time key validation visible in this slice.
  - **L831 / L899 / L967:** No evidence of a TypeScript type or interface that enforces all locales having identical key sets. A missing key in any locale would only be caught at runtime (or not at all, silently displaying the raw key string).

- **Recommended Changes & Improvements:**
  1. **Add a TypeScript type definition** (e.g., `type ChartToolsSurfaceKeys = keyof typeof en`) and enforce that all locale objects satisfy this type. This would provide compile-time checking that ja, ko, and id all have identical key sets.
  2. **Review Indonesian indicator translations** (L945–958): Consider providing Indonesian translations for common indicators (e.g., "Moving Average" → "Rata-rata Pergerakan" or the commonly-used Indonesian trading term) rather than leaving them entirely in English.
  3. **Consider extracting shared key definitions** into a shared schema or constant to reduce duplication across locale blocks and make it easier to verify parity.
  4. **Add a runtime dev-mode warning** that logs missing translation keys during development, so incomplete locale coverage is caught before production.
  5. **Consider organizing indicator names** into a separate sub-namespace or shared constant since these technical terms are likely reused across multiple surfaces (chart, scan, analysis tools).


---
<!-- chunk:m09-c021 in=10541 out=1946 verified=true -->

## `src/i18n/surfaces/marketInfoSurface.ts` (Lines 1–274 of 1277)

- **Purpose:** This file defines translation strings for the "Symbol Details," "Market Statistics," and "Chart Drawing Objects" screens across multiple app languages. It is a surface-level i18n dictionary that is merged into the main translation dictionary by `src/i18n/translations.ts`. The content covers UI labels for trading instrument properties, chart annotation tools, Elliott Wave terminology, harmonic patterns, risk/reward planning, and various drawing object types.

- **Why We Use It:** This pattern isolates domain-specific translation keys into per-surface files, reducing merge conflicts and enabling modular translation management. Each surface maps to a distinct UI feature group (market info, chart objects, etc.), allowing independent localization without polluting the global dictionary. The `Record<LanguageCode, Dictionary>` type enforces that every supported language has a corresponding translation set.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** File header comment block. Explains the file's purpose: translation strings for Symbol Details, Market Statistics, and Chart Drawing Objects screens. Notes that it covers all 15 app languages and is merged by `src/i18n/translations.ts`.
  - **L10–11:** Type imports. `LanguageCode` is imported from user preferences state (defines the set of supported locale keys). `Dictionary` is imported from the central translations module (the string key-value map type).
  - **L13–14:** Comment explaining this covers "chrome" (UI labels) for symbol details, market statistics, and chart objects screens. Export declaration: `marketInfoSurface` is typed as `Record<LanguageCode, Dictionary>`, meaning every language code key must have a corresponding dictionary.
  - **L15:** English (`en`) is an empty object `{}`, serving as the fallback/base language where keys are the English source strings themselves.
  - **L16–105:** Spanish (`es`) translation dictionary. Lines 17–41 cover basic UI labels like "Quote Details," "Order Executed," "Live Market Data," "Day Range," "Contract Specification," trading session days (Sunday–Saturday), asset categories (Crypto, Commodity, Major, Precious Metal, Digital Asset, Exchange), and order management terms. Lines 42–61 cover chart drawing objects: Fibonacci levels, Elliott waves, XABCD ratios, Risk/Reward, stroke styles, wave patterns, harmonic patterns, leg ratios, plan summary, price levels, position sizing, preview, opacity, extend, actions, controls, and lock/hide toggles. Lines 62–84 cover object editing actions (rename, lock, clone, hide, delete), direction (Long/Short), risk/reward amounts, position/account size, and technical drawing types. Lines 85–104 cover advanced chart objects: retracement/projection points, trend lines, arrows, horizontal/vertical lines, Fibonacci retracement/extension, rectangles, circles/ellipses, freehand brush, highlight, text, parallel channels, long/short positions, Gann fan, regression channel, Elliott wave, XABCD harmonic, two-point lines, directional markers, price/time lines, and various specialized shapes.
  - **L106–195:** Portuguese (`pt`) translation dictionary. Structurally identical to the Spanish dictionary with same keys but Portuguese translations. Lines 107–131 mirror L17–41 (Spanish) covering basic market/trading UI. Lines 132–150 mirror L42–61 covering chart objects and editing. Lines 151–173 mirror L62–84 covering object actions and drawing types. Lines 174–194 mirror L85–104 covering advanced technical analysis terms.
  - **L196–274:** French (`fr`) translation dictionary. Same structure as Spanish and Portuguese. Lines 197–221 cover basic market/trading UI labels. Lines 222–240 cover chart drawing objects and editing actions. Lines 241–254 cover object management (rename, lock, clone, hide, delete), risk/reward terminology, and position sizing. Lines 255–274 cover advanced technical drawing types and wave patterns (Elliott, harmonic, XABCD, Gann fan, regression channels).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure static translation dictionary file with no network calls, API endpoints, or runtime protocol interactions.

- **Strengths:**
  - **L14:** Strong typing with `Record<LanguageCode, Dictionary>` ensures compile-time coverage of all supported languages.
  - **L15–274:** Consistent key-value structure across all three languages (en, es, pt, fr) enables reliable translation lookup.
  - **L17–104, L107–194, L197–274:** Comprehensive coverage of domain-specific terminology including trading concepts (Bid, Ask, Spread, Swap, Margin), technical analysis (Fibonacci, Elliott waves, harmonic patterns), and chart objects (trend lines, price levels, risk/reward boxes).
  - **L40–41:** Uppercase UI text like "COMPRADORES" and "VENDEDORES" preserves the visual hierarchy and emphasis intended in the UI design.

- **Issues, Bugs & Risks:**
  - **L106–195, L196–274:** The file shows only 4 languages (en, es, pt, fr) in lines 1–274, but the comment at L6 mentions "all 15 app languages." The remaining 11 languages are presumably in lines 275–1277 (not shown in this slice), but this creates a potential maintenance risk if languages are added/removed inconsistently.
  - **L17–104:** Dense packing of multiple key-value pairs per line (e.g., L17 has 3 pairs, L21 has 6 pairs) reduces readability and makes line-level debugging harder. However, this is a stylistic choice rather than a bug.
  - **L73:** The translation "El gráfico muestra medido / objetivo; la etiqueta se vuelve verde cuando coinciden dentro de 0.05" assumes `0.05` is a numeric threshold that shouldn't be translated, which is correct—it's a domain constant.
  - **L163:** Portuguese translation "O gráfico mostra medido / alvo; o rótulo fica verde quando coincidem dentro de 0.05" correctly mirrors the Spanish version.
  - **L253:** French translation "Le graphique montre mesuré / cible ; l'étiquette devient verte quand ils correspondent à 0.05 près" uses "à 0.05 près" which is grammatically awkward in French. A more natural phrasing would be "à ±0.05" or "avec une tolérance de 0.05."
  - **L10, L11:** Type imports lack runtime validation. If `LanguageCode` or `Dictionary` types change, this file won't catch translation key mismatches until compile time.
  - **L1–274:** This is only a portion of a 1277-line file. The missing 1003 lines (L275–1277) likely contain the remaining 11 languages, creating an incomplete view of the full translation coverage.

- **Recommended Changes & Improvements:**
  - **Add runtime validation:** Create a dev-mode check that validates all language dictionaries have the same set of keys, preventing missing translations at runtime.
  - **Extract translation keys to a separate constants file:** Define a `MARKET_INFO_KEYS` constant array listing all expected translation keys, then validate each language dictionary against it.
  - **L253:** Fix French translation from "à 0.05 près" to "avec une tolérance de ±0.05" or simply "dans un écart de 0.05."
  - **L106–274:** Consider using a more readable format (one key-value pair per line) for better maintainability, though this trades off file size for readability.
  - **Add metadata comments:** Group related translations (e.g., "Basic Market Labels," "Elliott Wave Terminology," "Harmonic Patterns") with inline comments to improve navigation.
  - **L1–8:** Add a comment listing which languages are included in this file (or a link to the full language list) to clarify the "15 app languages" mentioned at L6.
  - **Implement translation completeness checker:** Add a CI step that compares all language dictionaries and fails if any language is missing keys present in the English base dictionary.


---
<!-- chunk:m09-c022 in=8466 out=8521 verified=true -->

## `src/i18n/surfaces/marketInfoSurface.ts` (Lines 275–479 of 1277)
- **Purpose:** This file segment provides localized string translations for the `marketInfoSurface` module in RTX5, covering French (`fr` continuation), German (`de`), Italian (`it`), and the start of Russian (`ru`). It maps English source keys to translated UI strings for market information, trading instruments, chart objects, and technical analysis patterns.
- **Why We Use It:** Centralized i18n ensures consistent, maintainable multilingual support across the trading terminal. Translation files are organized by "surface" (UI area) to modularize strings per feature domain, enabling lazy-loading and reducing bundle bloat.
- **Line-by-Line & Comment Walkthrough:**
  - **L275–285:** French (`fr`) translations continued: drawing tool names ("Full-height time marker", "Right-extended trend line", "Two-point shape", "Hand-drawn path", "Marked area", "Chart label", "Text price level", "Polyline pattern", "Three-point channel", "Risk / reward box", "Gann angle rays", "Linear regression bands", "Five-wave impulse", "Chart sticker", "Price / time range") mapped to French equivalents for chart object UI labels.
  - **L286:** German (`de`) translation block begins with opening brace.
  - **L287–288:** German: 'Quote Details' → 'Kursdetails', 'Account Error' → 'Kontofehler', plus error message for account resolution failure.
  - **L289:** German: 'Order Executed' → 'Order ausgeführt', order transmission confirmation message.
  - **L290–291:** German: PIP, 'Live Market Data' → 'Live-Marktdaten', 'Market Closed' → 'Markt geschlossen', 'pts today' → 'Pkt. heute', PREV → 'VORH.', 'Day Range' → 'Tagesspanne', 'Trade Now' → 'Jetzt handeln', 'Full Chart' → 'Vollständiger Chart'.
  - **L292–293:** German: Contract/instrument UI: 'Contract Specification' → 'Kontraktspezifikation', 'Pricing & Fees' → 'Preise & Gebühren', 'Instrument Profile' → 'Instrumentenprofil', 'Trading Sessions' → 'Handelszeiten'.
  - **L294–295:** German: Volume/lot/tick properties: 'Contract Size' → 'Kontraktgröße', 'Min Volume' → 'Min. Volumen', 'Max Volume' → 'Max. Volumen', 'Lot Step' → 'Lot-Schritt', Point → 'Punkt', 'Tick Size' → 'Tickgröße', 'Tick Value' → 'Tickwert'.
  - **L296–297:** German: Spread/margin: Digits → 'Nachkommastellen', 'Spread Mode' → 'Spread-Modus', 'Current Spread' → 'Aktueller Spread', 'Stops Level' → 'Stops-Level', 'Margin Initial' → 'Anfangsmargin', 'Margin Maintenance' → 'Wartungsmargin'.
  - **L298–299:** German: Swap/category: 'Swap Long' → 'Swap Long', 'Swap Short' → 'Swap Short', Category → 'Kategorie', Sector → 'Sektor', Calculation → 'Berechnung', 'Chart Mode' → 'Chart-Modus', 'Base Currency' → 'Basiswährung', 'Profit Currency' → 'Gewinnwährung'.
  - **L300:** German: units → 'Einheiten', lot → 'Lot'.
  - **L301:** German: Day names: Sunday → 'Sonntag', Monday → 'Montag', Tuesday → 'Dienstag', Wednesday → 'Mittwoch', Thursday → 'Donnerstag', Friday → 'Freitag', Saturday → 'Samstag'.
  - **L302–303:** German: Asset categories: Floating → 'Variabel', 'By Bid' → 'Nach Bid', 'By Last' → 'Nach letztem Kurs', Crypto → 'Krypto', Commodity → 'Rohstoff', Major → 'Hauptpaar', 'Precious Metal' → 'Edelmetall', 'Digital Asset' → 'Digitaler Vermögenswert', Exchange → 'Börse'.
  - **L304–305:** German: Order UI: 'New Order' → 'Neue Order', Order → 'Order', Properties → 'Eigenschaften', 'Simple view mode' → 'Einfache Ansicht', 'Advanced view mode' → 'Erweiterte Ansicht'.
  - **L306–307:** German: Market statistics: 'Market Statistics' → 'Marktstatistiken', 'Bid high' → 'Bid-Hoch', 'Bid low' → 'Bid-Tief', 'Ask high' → 'Ask-Hoch', 'Ask low' → 'Ask-Tief', 'Open price' → 'Eröffnungskurs', 'Close price' → 'Schlusskurs'.
  - **L308–309:** German: Price stats: 'Mid price' → 'Mittelkurs', Points → 'Punkte', 'Last Tick' → 'Letzter Tick', 'Net Change' → 'Nettoveränderung', 'Range Position' → 'Position in der Spanne', 'Session Statistics' → 'Sitzungsstatistiken', Realtime → 'Echtzeit'.
  - **L310–311:** German: Overview/sentiment: 'Market Overview' → 'Marktüberblick', CURRENT → 'AKTUELL', 'Market Sentiment' → 'Marktstimmung', 'Range model' → 'Spannenmodell', BUYERS → 'KÄUFER', SELLERS → 'VERKÄUFER'.
  - **L312–313:** German: Technical analysis patterns: Objects → 'Objekte', 'Fib levels' → 'Fib-Level', 'Elliott waves' → 'Elliott-Wellen', 'XABCD ratios' → 'XABCD-Verhältnisse', 'Risk / reward' → 'Risiko / Ertrag', Style → 'Stil', 'chart objects' → 'Chart-Objekte'.
  - **L314–315:** German: Levels/waves: Levels → 'Level', 'Selected level' → 'Ausgewähltes Level', Stroke → 'Linie', Labels → 'Beschriftungen', 'Wave pattern' → 'Wellenmuster', Waves → 'Wellen', 'Selected wave' → 'Ausgewählte Welle'.
  - **L316–317:** German: Harmonic patterns: 'Harmonic pattern' → 'Harmonisches Muster', 'Leg ratios' → 'Segment-Verhältnisse', 'Selected leg' → 'Ausgewähltes Segment', 'Plan summary' → 'Planübersicht', 'Price levels' → 'Preisniveaus', 'Position sizing' → 'Positionsgröße'.
  - **L318–319:** German: Controls/actions: Preview → 'Vorschau', Opacity → 'Deckkraft', Extend → 'Verlängern', Actions → 'Aktionen', Controls → 'Steuerung', 'Main chart' → 'Hauptchart', 'Add level' → 'Level hinzufügen', 'Delete selected level' → 'Ausgewähltes Level löschen'.
  - **L320–321:** German: Value/label controls: Value → 'Wert', Label → 'Beschriftung', Pattern → 'Muster', Width → 'Breite', Mode → 'Modus', 'No label' → 'Keine Beschriftung', 'No target' → 'Kein Ziel', 'Price label' → 'Preisbeschriftung'.
  - **L322–323:** German: Label display: 'Show price beside this level' → 'Preis neben diesem Level anzeigen', 'Percent label' → 'Prozentbeschriftung', 'Show percent beside this level' → 'Prozent neben diesem Level anzeigen'.
  - **L324–325:** German: Lock/hide toggles: 'Locked all' → 'Alle gesperrt', 'Prevent object edits on the chart' → 'Objektbearbeitung im Chart verhindern', 'Hidden all' → 'Alle ausgeblendet', 'Hide every drawing on the chart' → 'Alle Zeichnungen im Chart ausblenden'.
  - **L326–328:** German: Add actions: 'Add object' → 'Objekt hinzufügen', 'Trend line, fib zone, highlight and more' → 'Trendlinie, Fib-Zone, Hervorhebung und mehr', 'Add text' → 'Text hinzufügen', 'Place a text label on the chart' → 'Eine Textbeschriftung im Chart platzieren', 'Add text level' → 'Textlevel hinzufügen', 'Mark a horizontal price level' → 'Ein horizontales Preisniveau markieren'.
  - **L329–330:** German: Empty state: 'No objects on this chart' → 'Keine Objekte in diesem Chart', 'Use Add object or Add text to place a new chart object.' → 'Verwenden Sie Objekt hinzufügen oder Text hinzufügen, um ein neues Chart-Objekt zu platzieren.'
  - **L331:** German: Status labels: Hidden → 'Ausgeblendet', Locked → 'Gesperrt'.
  - **L332:** German: Object row instructions: 'Tap an object row for rename, lock, clone, hide, or delete.' → 'Tippen Sie auf eine Objektzeile zum Umbenennen, Sperren, Klonen, Ausblenden oder Löschen.'
  - **L333–334:** German: Object management: Object → 'Objekt', 'Rename object' → 'Objekt umbenennen', 'Chart object' → 'Chart-Objekt', 'Object name' → 'Objektname', Rename → 'Umbenennen', 'Unlock object' → 'Objekt entsperren', 'Lock object' → 'Objekt sperren'.
  - **L335–336:** German: Edit actions: 'Edit Fibonacci levels' → 'Fibonacci-Level bearbeiten', 'Edit Elliott waves' → 'Elliott-Wellen bearbeiten', 'Edit XABCD ratios' → 'XABCD-Verhältnisse bearbeiten', 'Edit risk / reward' → 'Risiko / Ertrag bearbeiten', 'Edit style' → 'Stil bearbeiten'.
  - **L337–338:** German: Alert/clone actions: 'Create price alert' → 'Preisalarm erstellen', 'Duplicate / clone' → 'Duplizieren / Klonen', 'Show on chart' → 'Im Chart anzeigen', 'Hide on chart' → 'Im Chart ausblenden', 'Add another' → 'Weiteres hinzufügen:', Delete → 'Löschen'.
  - **L339–340:** German: Trade parameters: Long → 'Long', Short → 'Short', Direction → 'Richtung', 'Risk : reward' → 'Risiko : Ertrag', 'Reward / unit' → 'Ertrag / Einheit', 'Risk / unit' → 'Risiko / Einheit', 'Risk amount' → 'Risikobetrag'.
  - **L341–342:** German: Position sizing: 'Reward amount' → 'Ertragsbetrag', 'Position size' → 'Positionsgröße', 'Account size' → 'Kontogröße', 'Risk %' → 'Risiko %', Optional → 'Optional', 'Reset plan' → 'Plan zurücksetzen'.
  - **L343–344:** German: Measured/target helper text: 'Chart shows measured / target; the label turns green when they match within 0.05' → 'Der Chart zeigt Gemessen / Ziel; die Beschriftung wird grün, wenn sie innerhalb von 0.05 übereinstimmen', entry/take-profit helper text similarly translated.
  - **L345:** German: Line styles: Solid → 'Durchgezogen', Dashed → 'Gestrichelt', Dotted → 'Gepunktet', None → 'Keine', Left → 'Links', Right → 'Rechts', Both → 'Beide'.
  - **L346–347:** German: Pivot/wave labels: 'Origin pivot' → 'Ursprungspivot', 'Wave {index} pivot' → 'Pivot der Welle {index}', 'Impulse 1-5' → 'Impuls 1-5', 'Impulse I-V' → 'Impuls I-V', 'Impulse i-v' → 'Impuls i-v'.
  - **L348–349:** German: Wave patterns: 'Triangle A-E' → 'Dreieck A-E', 'Combo W-Z' → 'Kombination W-Z', 'Minor degree impulse (1 2 3 4 5)' → 'Impuls kleineren Grades (1 2 3 4 5)'.
  - **L350–351:** German: More wave patterns: 'Cycle degree impulse (I II III IV V)' → 'Impuls Zyklusgrad (I II III IV V)', 'Minute degree impulse (i ii iii iv v)' → 'Impuls Minutengrad (i ii iii iv v)'.
  - **L352–353:** German: Corrective patterns: 'Corrective triangle (A B C D E)' → 'Korrektives Dreieck (A B C D E)', 'Double/triple combination (W X Y X Z)' → 'Doppel-/Dreifachkombination (W X Y X Z)'.
  - **L354–355:** German: Harmonic names: Gartley → 'Gartley', Bat → 'Fledermaus', Butterfly → 'Schmetterling', Crab → 'Krabbe', 'Retracement at B' → 'Retracement bei B', 'Retracement at C' → 'Retracement bei C', 'Projection at D' → 'Projektion bei D'.
  - **L356–357:** German: Drawing types: 'Trend line' → 'Trendlinie', 'Arrow / Marker' → 'Pfeil / Markierung', 'Horizontal line' → 'Horizontale Linie', 'Horizontal ray' → 'Horizontaler Strahl', 'Vertical line' → 'Vertikale Linie', Ray → 'Strahl', 'Extended line' → 'Verlängerte Linie'.
  - **L358–359:** German: Fibonacci/shapes: 'Fibonacci retracement' → 'Fibonacci-Retracement', 'Fibonacci extension' → 'Fibonacci-Erweiterung', Rectangle → 'Rechteck', 'Circle / Ellipse' → 'Kreis / Ellipse', 'Freehand Brush' → 'Freihandpinsel'.
  - **L360–362:** German: More tools: Highlight → 'Hervorhebung', Text → 'Text', 'Text level' → 'Textlevel', 'Parallel channel' → 'Paralleler Kanal', 'Long position' → 'Long-Position', 'Short position' → 'Short-Position', 'Gann fan' → 'Gann-Fächer'.
  - **L362–364:** German: Regression/wave tools: 'Regression channel' → 'Regressionskanal', 'Elliott wave' → 'Elliott-Welle', 'XABCD harmonic' → 'XABCD-Harmonik', Scale → 'Messwerkzeug', 'Two-point line' → 'Zwei-Punkt-Linie', 'Directional marker' → 'Richtungsmarkierung'.
  - **L364–366:** German: Extended lines: 'Full-width price line' → 'Preislinie über die gesamte Breite', 'Right-extended price line' → 'Nach rechts verlängerte Preislinie', 'Full-height time marker' → 'Zeitmarkierung über die gesamte Höhe', 'Right-extended trend line' → 'Nach rechts verlängerte Trendlinie', 'Both-way extended trend line' → 'Beidseitig verlängerte Trendlinie'.
  - **L367–368:** German: Retracement levels: '0-1 retracement levels' → 'Retracement-Level 0-1', 'Extension levels beyond 100%' → 'Erweiterungslevel über 100%', 'Two-point shape' → 'Zwei-Punkt-Form', 'Two-point oval shape' → 'Ovale Zwei-Punkt-Form'.
  - **L369–370:** German: Shapes: 'Hand-drawn path' → 'Handgezeichneter Pfad', 'Marked area' → 'Markierter Bereich', 'Chart label' → 'Chart-Beschriftung', 'Text price level' → 'Preisniveau mit Text', 'Polyline pattern' → 'Polylinien-Muster'.
  - **L371–374:** German: Advanced tools: 'Three-point channel' → 'Drei-Punkt-Kanal', 'Risk / reward box' → 'Risiko-/Ertragsbox', 'Short risk / reward box' → 'Short-Risiko-/Ertragsbox', 'Three-point fork' → 'Drei-Punkt-Gabel', 'Gann angle rays' → 'Gann-Winkelstrahlen', 'Linear regression bands' → 'Lineare Regressionsbänder', 'Five-wave impulse' → 'Fünf-Wellen-Impuls', 'Chart sticker' → 'Chart-Sticker', 'Price / time range' → 'Preis-/Zeitspanne'.
  - **L375:** German block closing brace.
  - **L376:** Italian (`it`) translation block begins.
  - **L377–378:** Italian: 'Quote Details' → 'Dettagli quotazione', 'Account Error' → 'Errore account', account resolution error message translated.
  - **L379:** Italian: 'Order Executed' → 'Ordine eseguito', order confirmation message.
  - **L380–381:** Italian: PIP, 'Live Market Data' → 'Dati di mercato in tempo reale', 'Market Closed' → 'Mercato chiuso', 'pts today' → 'pt oggi', PREV → 'PREC.', 'Day Range' → 'Range giornaliero', 'Trade Now' → 'Fai trading ora', 'Full Chart' → 'Grafico completo'.
  - **L382–383:** Italian: Contract/instrument: 'Contract Specification' → 'Specifiche del contratto', 'Pricing & Fees' → 'Prezzi e commissioni', 'Instrument Profile' → 'Profilo dello strumento', 'Trading Sessions' → 'Sessioni di trading'.
  - **L384–385:** Italian: Volume/lot: 'Contract Size' → 'Dimensione contratto', 'Min Volume' → 'Volume minimo', 'Max Volume' → 'Volume massimo', 'Lot Step' → 'Passo del lotto', Point → 'Punto', 'Tick Size' → 'Dimensione tick', 'Tick Value' → 'Valore tick'.
  - **L386–387:** Italian: Spread/margin: Digits → 'Cifre decimali', 'Spread Mode' → 'Modalità spread', 'Current Spread' → 'Spread attuale', 'Stops Level' → 'Livello stop', 'Margin Initial' → 'Margine iniziale', 'Margin Maintenance' → 'Margine di mantenimento'.
  - **L388–389:** Italian: Swap/category: 'Swap Long' → 'Swap long', 'Swap Short' → 'Swap short', Category → 'Categoria', Sector → 'Settore', Calculation → 'Calcolo', 'Chart Mode' → 'Modalità grafico', 'Base Currency' → 'Valuta base', 'Profit Currency' → 'Valuta di profitto'.
  - **L390:** Italian: units → 'unità', lot → 'lotto'.
  - **L391:** Italian: Day names: Sunday → 'Domenica', Monday → 'Lunedì', Tuesday → 'Martedì', Wednesday → 'Mercoledì', Thursday → 'Giovedì', Friday → 'Venerdì', Saturday → 'Sabato'.
  - **L392–393:** Italian: Asset categories: Floating → 'Variabile', 'By Bid' → 'Per Bid', 'By Last' → 'Per ultimo prezzo', Crypto → 'Cripto', Commodity → 'Materia prima', Major → 'Principale', 'Precious Metal' → 'Metallo prezioso', 'Digital Asset' → 'Asset digitale', Exchange → 'Borsa'.
  - **L394–395:** Italian: Order UI: 'New Order' → 'Nuovo ordine', Order → 'Ordine', Properties → 'Proprietà', 'Simple view mode' → 'Vista semplice', 'Advanced view mode' → 'Vista avanzata'.
  - **L396–397:** Italian: Market stats: 'Market Statistics' → 'Statistiche di mercato', 'Bid high' → 'Massimo Bid', 'Bid low' → 'Minimo Bid', 'Ask high' → 'Massimo Ask', 'Ask low' → 'Minimo Ask', 'Open price' → 'Prezzo di apertura', 'Close price' → 'Prezzo di chiusura'.
  - **L398–399:** Italian: Price stats: 'Mid price' → 'Prezzo medio', Points → 'Punti', 'Last Tick' → 'Ultimo tick', 'Net Change' → 'Variazione netta', 'Range Position' → 'Posizione nel range', 'Session Statistics' → 'Statistiche di sessione', Realtime → 'Tempo reale'.
  - **L400–401:** Italian: Overview/sentiment: 'Market Overview' → 'Panoramica di mercato', CURRENT → 'ATTUALE', 'Market Sentiment' → 'Sentiment di mercato', 'Range model' → 'Modello di range', BUYERS → 'COMPRATORI', SELLERS → 'VENDITORI'.
  - **L402–403:** Italian: Technical patterns: Objects → 'Oggetti', 'Fib levels' → 'Livelli Fib', 'Elliott waves' → 'Onde di Elliott', 'XABCD ratios' → 'Rapporti XABCD', 'Risk / reward' → 'Rischio / rendimento', Style → 'Stile', 'chart objects' → 'oggetti del grafico'.
  - **L404–405:** Italian: Levels/waves: Levels → 'Livelli', 'Selected level' → 'Livello selezionato', Stroke → 'Tratto', Labels → 'Etichette', 'Wave pattern' → 'Schema delle onde', Waves → 'Onde', 'Selected wave' → 'Onda selezionata'.
  - **L406–407:** Italian: Harmonic patterns: 'Harmonic pattern' → 'Pattern armonico', 'Leg ratios' → 'Rapporti dei segmenti', 'Selected leg' → 'Segmento selezionato', 'Plan summary' → 'Riepilogo del piano', 'Price levels' → 'Livelli di prezzo', 'Position sizing' → 'Dimensionamento posizione'.
  - **L408–409:** Italian: Controls: Preview → 'Anteprima', Opacity → 'Opacità', Extend → 'Estendi', Actions → 'Azioni', Controls → 'Controlli', 'Main chart' → 'Grafico principale', 'Add level' → 'Aggiungi livello', 'Delete selected level' → 'Elimina livello selezionato'.
  - **L410–411:** Italian: Value/label: Value → 'Valore', Label → 'Etichetta', Pattern → 'Motivo', Width → 'Spessore', Mode → 'Modalità', 'No label' → 'Nessuna etichetta', 'No target' → 'Nessun target', 'Price label' → 'Etichetta prezzo'.
  - **L412–413:** Italian: Label display: 'Show price beside this level' → 'Mostra il prezzo accanto a questo livello', 'Percent label' → 'Etichetta percentuale', 'Show percent beside this level' → 'Mostra la percentuale accanto a questo livello'.
  - **L414–415:** Italian: Lock/hide: 'Locked all' → 'Blocca tutto', 'Prevent object edits on the chart' → 'Impedisci la modifica degli oggetti sul grafico', 'Hidden all' → 'Nascondi tutto', 'Hide every drawing on the chart' → 'Nascondi tutti i disegni sul grafico'.
  - **L416–418:** Italian: Add actions: 'Add object' → 'Aggiungi oggetto', 'Trend line, fib zone, highlight and more' → 'Linea di tendenza, zona Fib, evidenziazione e altro', 'Add text' → 'Aggiungi testo', 'Place a text label on the chart' → 'Posiziona un\'etichetta di testo sul grafico', 'Add text level' → 'Aggiungi livello di testo', 'Mark a horizontal price level' → 'Segna un livello di prezzo orizzontale'.
  - **L419–420:** Italian: Empty state: 'No objects on this chart' → 'Nessun oggetto su questo grafico', 'Use Add object or Add text to place a new chart object.' → 'Usa Aggiungi oggetto o Aggiungi testo per posizionare un nuovo oggetto sul grafico.'
  - **L421:** Italian: Status: Hidden → 'Nascosto', Locked → 'Bloccato'.
  - **L422:** Italian: Object row instructions: 'Tap an object row for rename, lock, clone, hide, or delete.' → 'Tocca una riga per rinominare, bloccare, clonare, nascondere o eliminare.'
  - **L423–424:** Italian: Object management: Object → 'Oggetto', 'Rename object' → 'Rinomina oggetto', 'Chart object' → 'Oggetto del grafico', 'Object name' → 'Nome dell\'oggetto', Rename → 'Rinomina', 'Unlock object' → 'Sblocca oggetto', 'Lock object' → 'Blocca oggetto'.
  - **L425–426:** Italian: Edit actions: 'Edit Fibonacci levels' → 'Modifica livelli di Fibonacci', 'Edit Elliott waves' → 'Modifica onde di Elliott', 'Edit XABCD ratios' → 'Modifica rapporti XABCD', 'Edit risk / reward' → 'Modifica rischio / rendimento', 'Edit style' → 'Modifica stile'.
  - **L427–428:** Italian: Alert/clone: 'Create price alert' → 'Crea avviso di prezzo', 'Duplicate / clone' → 'Duplica / clona', 'Show on chart' → 'Mostra sul grafico', 'Hide on chart' → 'Nascondi sul grafico', 'Add another' → 'Aggiungi un altro', Delete → 'Elimina'.
  - **L429–430:** Italian: Trade params: Long → 'Long', Short → 'Short', Direction → 'Direzione', 'Risk : reward' → 'Rischio : rendimento', 'Reward / unit' → 'Rendimento / unità', 'Risk / unit' → 'Rischio / unità', 'Risk amount' → 'Importo a rischio'.
  - **L431–432:** Italian: Position sizing: 'Reward amount' → 'Importo del rendimento', 'Position size' → 'Dimensione della posizione', 'Account size' → 'Dimensione del conto', 'Risk %' → 'Rischio %', Optional → 'Facoltativo', 'Reset plan' → 'Reimposta piano'.
  - **L433–434:** Italian: Helper text: 'Chart shows measured / target...' translated, entry/take-profit helper translated.
  - **L435:** Italian: Line styles: Solid → 'Continua', Dashed → 'Tratteggiata', Dotted → 'Punteggiata', None → 'Nessuno', Left → 'Sinistra', Right → 'Destra', Both → 'Entrambi'.
  - **L436–437:** Italian: Pivot/waves: 'Origin pivot' → 'Pivot di origine', 'Wave {index} pivot' → 'Pivot dell\'onda {index}', 'Impulse 1-5' → 'Impulso 1-5', 'Impulse I-V' → 'Impulso I-V', 'Impulse i-v' → 'Impulso i-v'.
  - **L438–439:** Italian: Wave patterns: 'Triangle A-E' → 'Triangolo A-E', 'Combo W-Z' → 'Combinazione W-Z', 'Minor degree impulse (1 2 3 4 5)' → 'Impulso di grado minore (1 2 3 4 5)'.
  - **L440–441:** Italian: More patterns: 'Cycle degree impulse (I II III IV V)' → 'Impulso di grado ciclo (I II III IV V)', 'Minute degree impulse (i ii iii iv v)' → 'Impulso di grado minuto (i ii iii iv v)'.
  - **L442–443:** Italian: Corrective: 'Corrective triangle (A B C D E)' → 'Triangolo correttivo (A B C D E)', 'Double/triple combination (W X Y X Z)' → 'Combinazione doppia/tripla (W X Y X Z)'.
  - **L444–445:** Italian: Harmonic names: Gartley → 'Gartley', Bat → 'Pipistrello', Butterfly → 'Farfalla', Crab → 'Granchio', 'Retracement at B' → 'Ritracciamento in B', 'Retracement at C' → 'Ritracciamento in C', 'Projection at D' → 'Proiezione in D'.
  - **L446–447:** Italian: Drawing types: 'Trend line' → 'Linea di tendenza', 'Arrow / Marker' → 'Freccia / Marcatore', 'Horizontal line' → 'Linea orizzontale', 'Horizontal ray' → 'Raggio orizzontale', 'Vertical line' → 'Linea verticale', Ray → 'Raggio', 'Extended line' → 'Linea estesa'.
  - **L448–449:** Italian: Fibonacci/shapes: 'Fibonacci retracement' → 'Ritracciamento di Fibonacci', 'Fibonacci extension' → 'Estensione di Fibonacci', Rectangle → 'Rettangolo', 'Circle / Ellipse' → 'Cerchio / Ellisse', 'Freehand Brush' → 'Pennello a mano libera'.
  - **L450–452:** Italian: Tools: Highlight → 'Evidenziazione', Text → 'Testo', 'Text level' → 'Livello di testo', 'Parallel channel' → 'Canale parallelo', 'Long position' → 'Posizione long', 'Short position' → 'Posizione short', 'Gann fan' → 'Ventaglio di Gann'.
  - **L452–454:** Italian: Regression/wave: 'Regression channel' → 'Canale di regressione', 'Elliott wave' → 'Onda di Elliott', 'XABCD harmonic' → 'Armonico XABCD', Scale → 'Scala', 'Two-point line' → 'Linea a due punti', 'Directional marker' → 'Marcatore direzionale'.
  - **L454–456:** Italian: Extended lines: 'Full-width price line' → 'Linea di prezzo a tutta larghezza', 'Right-extended price line' → 'Linea di prezzo estesa a destra', 'Full-height time marker' → 'Marcatore temporale a tutta altezza', 'Right-extended trend line' → 'Linea di tendenza estesa a destra', 'Both-way extended trend line' → 'Linea di tendenza estesa in entrambe le direzioni'.
  - **L457–458:** Italian: Retracement levels: '0-1 retracement levels' → 'Livelli di ritracciamento 0-1', 'Extension levels beyond 100%' → 'Livelli di estensione oltre il 100%', 'Two-point shape' → 'Forma a due punti', 'Two-point oval shape' → 'Forma ovale a due punti'.
  - **L459–460:** Italian: Shapes: 'Hand-drawn path' → 'Tracciato a mano libera', 'Marked area' → 'Area evidenziata', 'Chart label' → 'Etichetta del grafico', 'Text price level' → 'Livello di prezzo con testo', 'Polyline pattern' → 'Motivo polilinea'.
  - **L461–464:** Italian: Advanced tools: 'Three-point channel' → 'Canale a tre punti', 'Risk / reward box' → 'Box rischio / rendimento', 'Short risk / reward box' → 'Box rischio / rendimento short', 'Three-point fork' → 'Forcella a tre punti', 'Gann angle rays' → 'Raggi angolari di Gann', 'Linear regression bands' → 'Bande di regressione lineare', 'Five-wave impulse' → 'Impulso a cinque onde', 'Chart sticker' → 'Sticker del grafico', 'Price / time range' → 'Intervallo prezzo / tempo'.
  - **L465:** Italian block closing brace.
  - **L466:** Russian (`ru`) translation block begins.
  - **L467–468:** Russian: 'Quote Details' → 'Детали котировки', 'Account Error' → 'Ошибка счёта', account resolution error message translated to Russian.
  - **L469:** Russian: 'Order Executed' → 'Ордер исполнен', order confirmation message.
  - **L470–471:** Russian: PIP → 'ПИПС', 'Live Market Data' → 'Рыночные данные в реальном времени', 'Market Closed' → 'Рынок закрыт', 'pts today' → 'пт сегодня', PREV → 'ПРЕД.', 'Day Range' → 'Дневной диапазон', 'Trade Now' → 'Торговать сейчас', 'Full Chart' → 'Полный график'.
  - **L472–473:** Russian: Contract/instrument: 'Contract Specification' → 'Спецификация контракта', 'Pricing & Fees' → 'Цены и комиссии', 'Instrument Profile' → 'Профиль инструмента', 'Trading Sessions' → 'Торговые сессии'.
  - **L474–475:** Russian: Volume/lot: 'Contract Size' → 'Размер контракта', 'Min Volume' → 'Мин. объём', 'Max Volume' → 'Макс. объём', 'Lot Step' → 'Шаг лота', Point → 'Пункт', 'Tick Size' → 'Размер тика', 'Tick Value' → 'Стоимость тика'.
  - **L476–477:** Russian: Spread/margin: Digits → 'Знаков после запятой', 'Spread Mode' → 'Режим спреда', 'Current Spread' → 'Текущий спред', 'Stops Level' → 'Уровень стопов', 'Margin Initial' → 'Начальная маржа', 'Margin Maintenance' → 'Поддерживающая маржа'.
  - **L478–479:** Russian: Swap/category: 'Swap Long' → 'Своп лонг', 'Swap Short' → 'Своп шорт', Category → 'Категория', Sector → 'Сектор', Calculation → 'Расчёт', 'Chart Mode' → 'Режим графика', 'Base Currency' → 'Базовая валюта', 'Profit Currency' → 'Валюта прибыли'.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure i18n translation data file with no network calls, endpoints, or protocol definitions.
- **Strengths:**
  - **L275–479:** Comprehensive locale coverage across 4 languages (fr, de, it, ru) with consistent key-value mapping structure.
  - **L286–479:** Parallel structure across languages enables easy validation and gap detection.
  - **L301, 391:** Day-of-week translations properly localized for each language (important for trading sessions display).
  - **L343–344, 433–434:** Helper text translations maintain the `{index}` interpolation variable for dynamic content.
- **Issues, Bugs & Risks:**
  - **L466–479:** Russian (`ru`) block is **incomplete** — only partial translations through 'Profit Currency' → 'Валюта прибыли' are provided, while the corresponding German (L286–374) and Italian (L376–464) blocks contain ~90 entries. The Russian section is missing ~120+ translation keys that exist in other languages, including all chart object types (trend lines, fibonacci, elliott waves, etc.), position sizing, and drawing tool translations. This will cause untranslated fallback keys in the UI for Russian users.
  - **L465–479:** Inconsistent block completion creates a maintenance risk — developers may assume all locales are complete without checking.
  - **General:** No visible validation mechanism (e.g., missing key detection at build time) to catch incomplete translations.
- **Recommended Changes & Improvements:**
  1. **Complete the Russian (`ru`) translation block** — add all missing keys through the end of the block, mirroring the German and Italian sections exactly.
  2. **Add a build-time validation script** that compares key sets across all locale files and fails the build if any locale is missing keys present in the reference locale (likely `en`).
  3. **Consider using a schema/type enforcement** pattern (e.g., TypeScript mapped types) to ensure every key in the base locale has corresponding entries in all other locales.
  4. **Add comments or documentation** indicating the expected total key count per locale block for easier audit.


---
<!-- chunk:m09-c023 in=8895 out=13318 verified=true -->

## `src/i18n/surfaces/marketInfoSurface.ts` (Lines 480–684 of 1277)
- **Purpose:** This file segment provides Russian (`ru`), Turkish (`tr`), and partial Arabic (`ar`) translations for a market information surface in the RTX5 mobile trading terminal. It covers domain-specific terminology spanning instrument profiles (contract specs, tick values, spread modes), market statistics (Bid/Ask, session data), chart drawing objects (trend lines, Fibonacci, Elliott waves, XABCD harmonics, Gann fans), trade plan management (risk/reward, position sizing), and object editing controls (rename, lock, clone, hide, delete). This slice covers lines 480–684 of 1277 total, representing the tail end of `ru`, the complete `tr` block, and the beginning of the `ar` block.

- **Why We Use It:** Centralized i18n translation surfaces ensure consistent, maintainable multilingual support for a financial trading application targeting diverse international markets. The key-value flat-object pattern avoids deep nesting, simplifying lookup and dynamic locale switching at runtime. The market info domain is particularly sensitive—mistranslations of financial terms (e.g., "Bid" vs "Ask", risk/reward ratios) could mislead traders, so accurate and reviewed translations are critical.

- **Line-by-Line & Comment Walkthrough:**
  - **L480:** Translates `units` → `'единиц'` (units/measure) and `lot` → `'лот'` for the Russian market. These are fundamental trading concepts used in order sizing and contract specifications.
  - **L481:** Maps day-of-week names (`Sunday` through `Saturday`) to Russian transliterations: `Воскресенье`, `Понедельник`, `Вторник`, `Среда`, `Четверг`, `Пятница`, `Суббота`. Used in trading session/calendar displays.
  - **L482:** Translates pricing modes: `Floating` → `Плавающий`, `'By Bid'` → `По Bid` (keeping "Bid" as-is since it's a standard financial term), `'By Last'` → `По последней цене` (by last price), `Crypto` → `Криптовалюта`, `Commodity` → `Сырьё` (raw material/commodity). These appear in instrument specification panels.
  - **L483:** Translates instrument categories: `Major` → `Основная`, `'Precious Metal'` → `Драгоценный металл`, `'Digital Asset'` → `Цифровой актив`, `Exchange` → `Биржа`. Used in market overview/instrument browser UI.
  - **L484:** Translates order management labels: `'New Order'` → `Новый ордер`, `Order` → `Ордер`, `Properties` → `Свойства`. Used in the order ticket and instrument property panels.
  - **L485:** Translates chart view modes: `'Simple view mode'` → `Простой вид`, `'Advanced view mode'` → `Расширенный вид`. Toggle between simplified and detailed chart display modes.
  - **L486:** Translates market statistics labels: `'Market Statistics'` → `Статистика рынка`, `'Bid high'` → `Максимум Bid`, `'Bid low'` → `Минимум Bid`. Bid-side price range data in the market info panel.
  - **L487:** Translates Ask-side and price labels: `'Ask high'` → `Максимум Ask`, `'Ask low'` → `Минимум Ask`, `'Open price'` → `Цена открытия`, `'Close price'` → `Цена закрытия`. Standard OHLC data display.
  - **L488:** Translates more market data: `'Mid price'` → `Средняя цена`, `Points` → `Пункты`, `'Last Tick'` → `Последний тик`, `'Net Change'` → `Чистое изменение`. Used in live data panels.
  - **L489:** Translates range/session data: `'Range Position'` → `Позиция в диапазоне`, `'Session Statistics'` → `Статистика сессии`, `Realtime` → `Реальное время`. Market session analysis features.
  - **L490:** Translates overview/sentiment labels: `'Market Overview'` → `Обзор рынка`, `CURRENT` → `ТЕКУЩАЯ` (all-caps for UI emphasis), `'Market Sentiment'` → `Настроение рынка`. Used in the market overview dashboard.
  - **L491:** Translates chart pattern terminology: `'Range model'` → `Модель диапазона`, `BUYERS` → `ПОКУПАТЕЛИ` (all-caps), `SELLERS` → `ПРОДАВЦЫ` (all-caps). Sentiment analysis and range-bound market indicators.
  - **L492:** Translates chart analysis object categories: `Objects` → `Объекты`, `'Fib levels'` → `Уровни Фибо`, `'Elliott waves'` → `Волны Эллиотта`, `'XABCD ratios'` → `Коэффициенты XABCD`. Technical analysis drawing panel.
  - **L493:** Translates more analysis labels: `'Risk / reward'` → `Риск / прибыль`, `Style` → `Стиль`, `'chart objects'` → `объекты графика`. Trade planning and chart object management.
  - **L494:** Translates level control labels: `Levels` → `Уровни`, `'Selected level'` → `Выбранный уровень`, `Stroke` → `Линия`, `Labels` → `Подписи`. Level editing in Fibonacci/price levels.
  - **L495:** Translates wave editing labels: `'Wave pattern'` → `Волновая модель`, `Waves` → `Волны`, `'Selected wave'` → `Выбранная волна`. Elliott wave analysis editing.
  - **L496:** Translates harmonic/leg editing labels: `'Harmonic pattern'` → `Гармоническая модель`, `'Leg ratios'` → `Коэффициенты сегментов`, `'Selected leg'` → `Выбранный сегмент`. XABCD harmonic pattern editing.
  - **L497:** Translates plan summary labels: `'Plan summary'` → `Сводка плана`, `'Price levels'` → `Ценовые уровни`, `'Position sizing'` → `Размер позиции`. Trade plan summary section.
  - **L498:** Translates action button labels: `Preview` → `Предпросмотр`, `Opacity` → `Прозрачность`, `Extend` → `Продлить`, `Actions` → `Действия`, `Controls` → `Управление`. Chart object control buttons.
  - **L499:** Translates chart action labels: `'Main chart'` → `Основной график`, `'Add level'` → `Добавить уровень`, `'Delete selected level'` → `Удалить выбранный уровень`. Object manipulation controls.
  - **L500:** Translates property labels: `Value` → `Значение`, `Label` → `Подпись`, `Pattern` → `Стиль линии`, `Width` → `Толщина`, `Mode` → `Режим`. Object property editing panel fields.
  - **L501:** Translates label options: `'No label'` → `Без подписи`, `'No target'` → `Без цели`, `'Price label'` → `Подпись цены`. Toggle options for chart label display.
  - **L502:** Translates price/percent label descriptions: `'Show price beside this level'` → `Показывать цену рядом с этим уровнем`, `'Percent label'` → `Подпись процента`. Level annotation controls.
  - **L503:** Translates percent display description: `'Show percent beside this level'` → `Показывать процент рядом с этим уровнем`. Companion to percent label toggle.
  - **L504:** Translates lock/hide controls: `'Locked all'` → `Заблокировать все`, `'Prevent object edits on the chart'` → `Запретить изменение объектов на графике`. Chart object protection.
  - **L505:** Translates visibility controls: `'Hidden all'` → `Скрыть все`, `'Hide every drawing on the chart'` → `Скрыть все рисунки на графике`. Bulk drawing visibility toggle.
  - **L506:** Translates add object descriptions: `'Add object'` → `Добавить объект`, `'Trend line, fib zone, highlight and more'` → `Линия тренда, зона Фибо, подсветка и другое`. Object creation menu entry.
  - **L507:** Translates text object labels: `'Add text'` → `Добавить текст`, `'Place a text label on the chart'` → `Разместить текстовую метку на графике`. Text annotation feature labels.
  - **L508:** Translates text level labels: `'Add text level'` → `Добавить текстовый уровень`, `'Mark a horizontal price level'` → `Отметить горизонтальный ценовой уровень`. Text level feature for price marking.
  - **L509:** Translates empty state: `'No objects on this chart'` → `На этом графике нет объектов`. Shown when the chart has no drawing objects.
  - **L510:** Translates empty state guidance: `'Use Add object or Add text to place a new chart object.'` → `Используйте «Добавить объект» или «Добавить текст», чтобы разместить новый объект на графике.` Note the Russian quotation marks (« ») used for nested references.
  - **L511:** Translates object status: `Hidden` → `Скрыт`, `Locked` → `Заблокирован`. Past-participles used for status indicators.
  - **L512:** Translates object row instructions: `'Tap an object row for rename, lock, clone, hide, or delete.'` → `Нажмите на строку объекта, чтобы переименовать, заблокировать, клонировать, скрыть или удалить.` Action guidance text.
  - **L513:** Translates object editing labels: `Object` → `Объект`, `'Rename object'` → `Переименовать объект`, `'Chart object'` → `Объект графика`, `'Object name'` → `Имя объекта`. Object context menu items.
  - **L514:** Translates lock actions: `Rename` → `Переименовать`, `'Unlock object'` → `Разблокировать объект`, `'Lock object'` → `Заблокировать объект`. Lock/unlock functionality in object management.
  - **L515:** Translates editing actions: `'Edit Fibonacci levels'` → `Изменить уровни Фибоначчи`, `'Edit Elliott waves'` → `Изменить волны Эллиотта`. Technical analysis editing context menu.
  - **L516:** Translates more editing actions: `'Edit XABCD ratios'` → `Изменить коэффициенты XABCD`, `'Edit risk / reward'` → `Изменить риск / прибыль`, `'Edit style'` → `Изменить стиль`. Pattern editing and style controls.
  - **L517:** Translates alert/duplicate actions: `'Create price alert'` → `Создать ценовой алерт`, `'Duplicate / clone'` → `Дублировать / клонировать`. Object duplication and alert creation.
  - **L518:** Translates visibility/delete actions: `'Show on chart'` → `Показать на графике`, `'Hide on chart'` → `Скрыть на графике`, `'Add another'` → `Добавить ещё:`, `Delete` → `Удалить`. Object visibility and deletion controls.
  - **L519:** Translates direction and risk labels: `Long` → `Лонг`, `Short` → `Шорт`, `Direction` → `Направление`, `'Risk : reward'` → `Риск : прибыль`. Trade direction and risk-reward ratio display.
  - **L520:** Translates risk/reward unit labels: `'Reward / unit'` → `Прибыль / единица`, `'Risk / unit'` → `Риск / единица`, `'Risk amount'` → `Сумма риска`. Position sizing calculations.
  - **L521:** Translates sizing parameters: `'Reward amount'` → `Сумма прибыли`, `'Position size'` → `Размер позиции`, `'Account size'` → `Размер счёта`. Account/position configuration in trade planning.
  - **L522:** Translates percentage and reset: `'Risk %'` → `Риск %`, `Optional` → `Необязательно`, `'Reset plan'` → `Сбросить план`. Risk percentage input and plan reset.
  - **L523:** Translates measurement tooltip: `'Chart shows measured / target; the label turns green when they match within 0.05'` → `График показывает измеренное / целевое; подпись становится зелёной при совпадении в пределах 0.05`. Validation feedback for chart measurements.
  - **L524:** Translates entry/stop tooltip: `'Entry and take profit move the drawing on the chart; stop loss defaults to a 1:1 mirror until set'` → `Вход и тейк-профит перемещают рисунок на графике; стоп-лосс остаётся зеркалом 1:1, пока не задан`. Trade plan positioning behavior explanation.
  - **L525:** Translates line style options: `Solid` → `Сплошная`, `Dashed` → `Штриховая`, `Dotted` → `Пунктирная`, `None` → `Нет`, `Left` → `Влево`, `Right` → `Вправо`, `Both` → `В обе стороны`. Drawing style and extension direction options.
  - **L526:** Translates pivot labels: `'Origin pivot'` → `Начальная точка`, `'Wave {index} pivot'` → `Точка волны {index}`. Note the `{index}` placeholder for dynamic interpolation.
  - **L527:** Translates impulse pattern names: `'Impulse 1-5'` → `Импульс 1-5`, `'Impulse I-V'` → `Импульс I-V`, `'Impulse i-v'` → `Импульс i-v`. Elliott impulse variations for different degrees.
  - **L528:** Translates triangle/combo labels: `'Triangle A-E'` → `Треугольник A-E`, `'Combo W-Z'` → `Комбинация W-Z`. Additional Elliott pattern types.
  - **L529:** Translates minor degree label: `'Minor degree impulse (1 2 3 4 5)'` → `Импульс младшей степени (1 2 3 4 5)`. Sub-wave impulse naming convention.
  - **L530:** Translates cycle degree label: `'Cycle degree impulse (I II III IV V)'` → `Импульс циклической степени (I II III IV V)`. Higher-degree impulse naming.
  - **L531:** Translates minute degree label: `'Minute degree impulse (i ii iii iv v)'` → `Импульс минутной степени (i ii iii iv v)`. Finest-degree impulse naming.
  - **L532:** Translates corrective triangle: `'Corrective triangle (A B C D E)'` → `Коррекционный треугольник (A B C D E)`. Corrective pattern naming.
  - **L533:** Translates double/triple combo: `'Double/triple combination (W X Y X Z)'` → `Двойная/тройная комбинация (W X Y X Z)`. Complex combination patterns.
  - **L534:** Translates harmonic pattern names: `Gartley` → `Гартли`, `Bat` → `Летучая мышь`, `Butterfly` → `Бабочка`, `Crab` → `Краб`. XABCD harmonic patterns (standard trading terminology preserved as loanwords where appropriate).
  - **L535:** Translates harmonic points: `'Retracement at B'` → `Коррекция в точке B`, `'Retracement at C'` → `Коррекция в точке C`, `'Projection at D'` → `Проекция в точке D`. Harmonic pattern point labels.
  - **L536:** Translates basic drawing shapes: `'Trend line'` → `Линия тренда`, `'Arrow / Marker'` → `Стрелка / Маркер`, `'Horizontal line'` → `Горизонтальная линия`. Drawing tool types for chart objects.
  - **L537:** Translates more drawing shapes: `'Horizontal ray'` → `Горизонтальный луч`, `'Vertical line'` → `Вертикальная линия`, `Ray` → `Луч`, `'Extended line'` → `Продлённая линия`. Additional line/ray variants.
  - **L538:** Translates Fibonacci shapes: `'Fibonacci retracement'` → `Коррекция Фибоначчи`, `'Fibonacci extension'` → `Расширение Фибоначчи`. Fibonacci drawing types (note: "Фибоначчи" spelled consistently).
  - **L539:** Translates geometric shapes: `Rectangle` → `Прямоугольник`, `'Circle / Ellipse'` → `Круг / Эллипс`, `'Freehand Brush'` → `Кисть от руки`. Basic geometric annotations.
  - **L540:** Translates advanced shapes: `Highlight` → `Подсветка`, `Text` → `Текст`, `'Text level'` → `Текстовый уровень`, `'Parallel channel'` → `Параллельный канал`. Text annotations and channel drawing.
  - **L541:** Translates position/Gann shapes: `'Long position'` → `Длинная позиция`, `'Short position'` → `Короткая позиция`, `'Gann fan'` → `Веер Ганна`. Position markers and Gann analysis tools.
  - **L542:** Translates regression/Elliott shapes: `'Regression channel'` → `Регрессионный канал`, `'Elliott wave'` → `Волна Эллиотта`, `'XABCD harmonic'` → `Гармоника XABCD`, `Scale` → `Измерение`. Advanced analysis drawing types.
  - **L543:** Translates marker shapes: `'Two-point line'` → `Линия по двум точкам`, `'Directional marker'` → `Маркер направления`. Simple two-point drawing types.
  - **L544:** Translates price/time line variants: `'Full-width price line'` → `Ценовая линия во всю ширину`, `'Right-extended price line'` → `Ценовая линия, продлённая вправо`. Price line extension variants.
  - **L545:** Translates more line types: `'Full-height time marker'` → `Маркер времени во всю высоту`, `'Right-extended trend line'` → `Линия тренда, продлённая вправо`. Time marker and trend line extensions.
  - **L546:** Translates bidirectional extension: `'Both-way extended trend line'` → `Линия тренда, продлённая в обе стороны`. Bidirectional trend line extension.
  - **L547:** Translates retracement/extension levels: `'0-1 retracement levels'` → `Уровни коррекции 0-1`, `'Extension levels beyond 100%'` → `Уровни расширения свыше 100%`. Fibonacci retracement and extension level naming.
  - **L548:** Translates shape variants: `'Two-point shape'` → `Фигура по двум точкам`, `'Two-point oval shape'` → `Овал по двум точкам`. Two-point based shape types.
  - **L549:** Translates freehand/marked areas: `'Hand-drawn path'` → `Нарисованный от руки путь`, `'Marked area'` → `Выделенная область`, `'Chart label'` → `Метка на графике`. Freehand drawing and label types.
  - **L550:** Translates text/polyline levels: `'Text price level'` → `Ценовой уровень с текстом`, `'Polyline pattern'` → `Ломаная модель`. Text-based price levels and polyline patterns.
  - **L551:** Translates risk boxes/fork: `'Three-point channel'` → `Канал по трём точкам`, `'Risk / reward box'` → `Блок риск / прибыль`, `'Three-point fork'` → `Вилы по трём точкам`. Three-point based drawing types.
  - **L552:** Translates risk box variants: `'Short risk / reward box'` → `Блок риск / прибыль для шорта`, `'Three-point fork'` → `Вилы по трём точкам`. Short-side risk/reward box.
  - **L553:** Translates regression/five-wave labels: `'Gann angle rays'` → `Лучи углов Ганна`, `'Linear regression bands'` → `Полосы линейной регрессии`. Gann and regression analysis types.
  - **L554:** Translates impulse/sticker/range labels: `'Five-wave impulse'` → `Пятиволновой импульс`, `'Chart sticker'` → `Стикер на графике`, `'Price / time range'` → `Диапазон цены / времени`. Final drawing types in this section.
  - **L555:** Closing brace `},` for the `ru` translation object.
  - **L556:** Opening of the Turkish (`tr`) translation block: `tr: {`.
  - **L557:** Turkish translations for error/confirmation messages: `'Quote Details'` → `Fiyat Detayları`, `'Account Error'` → `Hesap Hatası`. Error handling and order details display.
  - **L558:** Turkish account error message: translates the full error string about resolving active trading account from local state.
  - **L559:** Turkish order execution message: `'Order Executed'` → `Emir Gerçekleşti`, `'Your order was successfully transmitted.'` → `Emriniz başarıyla iletildi.`. Success feedback after order submission.
  - **L560:** Turkish market status labels: `PIP` → `PIP` (kept as-is, standard financial term), `'Live Market Data'` → `Canlı Piyasa Verisi`, `'Market Closed'` → `Piyasa Kapalı`. Market status indicators.
  - **L561:** Turkish market info labels: `'pts today'` → `puan bugün`, `PREV` → `ÖNC.`, `'Day Range'` → `Günlük Aralık`, `'Trade Now'` → `Şimdi İşlem Yap`, `'Full Chart'` → `Tam Grafik`. Navigation and data display labels.
  - **L562:** Turkish instrument profile labels: `'Contract Specification'` → `Kontrat Özellikleri`, `'Pricing & Fees'` → `Fiyatlandırma ve Ücretler`. Contract detail sections.
  - **L563:** Turkish instrument detail labels: `'Instrument Profile'` → `Enstrüman Profili`, `'Trading Sessions'` → `İşlem Seansları`. Profile and session information.
  - **L564:** Turkish contract size labels: `'Contract Size'` → `Kontrat Büyüklüğü`, `'Min Volume'` → `Min. Hacim`, `'Max Volume'` → `Maks. Hacim`. Volume specification fields.
  - **L565:** Turkish tick/lot labels: `'Lot Step'` → `Lot Adımı`, `Point` → `Puan`, `'Tick Size'` → `Tik Büyüklüğü`, `'Tick Value'` → `Tik Değeri`. Contract measurement specifications.
  - **L566:** Turkish spread/digits labels: `Digits` → `Basamak`, `'Spread Mode'` → `Spread Modu` (kept as loanword), `'Current Spread'` → `Mevcut Spread`, `'Stops Level'` → `Stop Seviyesi`. Spread configuration fields.
  - **L567:** Turkish margin labels: `'Margin Initial'` → `Başlangıç Teminatı`, `'Margin Maintenance'` → `Sürdürme Teminatı`. Margin requirement fields.
  - **L568:** Turkish swap and category labels: `'Swap Long'` → `Swap Long` (kept as English loanwords), `'Swap Short'` → `Swap Short`, `Category` → `Kategori`, `Sector` → `Sektör`. Swap rates and instrument classification.
  - **L569:** Turkish calculation/chart labels: `Calculation` → `Hesaplama`, `'Chart Mode'` → `Grafik Modu`, `'Base Currency'` → `Baz Para Birimi`, `'Profit Currency'` → `Kâr Para Birimi`. Note the Turkish-specific character `â` in `Kâr`.
  - **L570:** Turkish units: `units` → `birim`, `lot` → `lot`. Volume measurement units.
  - **L571:** Turkish day names: `Sunday` → `Pazar`, `Monday` → `Pazartesi`, `Tuesday` → `Salı`, `Wednesday` → `Çarşamba`, `Thursday` → `Perşembe`, `Friday` → `Cuma`, `Saturday` → `Cumartesi`. Trading calendar labels.
  - **L572:** Turkish pricing/asset labels: `Floating` → `Değişken`, `'By Bid'` → `Bid ile`, `'By Last'` → `Son fiyat ile`, `Crypto` → `Kripto`, `Commodity` → `Emtia`. Pricing mode and asset type translations.
  - **L573:** Turkish category labels: `Major` → `Majör`, `'Precious Metal'` → `Değerli Metal`, `'Digital Asset'` → `Dijital Varlık`, `Exchange` → `Borsa`. Instrument category translations.
  - **L574:** Turkish order labels: `'New Order'` → `Yeni emir`, `Order` → `Emir`, `Properties` → `Özellikler`. Order management translations.
  - **L575:** Turkish chart mode labels: `'Simple view mode'` → `Basit görünüm`, `'Advanced view mode'` → `Gelişmiş görünüm`. Chart view mode toggles.
  - **L576:** Turkish market statistics labels: `'Market Statistics'` → `Piyasa İstatistikleri`, `'Bid high'` → `Bid en yüksek`, `'Bid low'` → `Bid en düşük`. Bid-side price data.
  - **L577:** Turkish price labels: `'Ask high'` → `Ask en yüksek`, `'Ask low'` → `Ask en düşük`, `'Open price'` → `Açılış fiyatı`, `'Close price'` → `Kapanış fiyatı`. Ask-side and OHLC data.
  - **L578:** Turkish data labels: `'Mid price'` → `Orta fiyat`, `Points` → `Puan`, `'Last Tick'` → `Son Tik`, `'Net Change'` → `Net Değişim`. Live market data fields.
  - **L579:** Turkish range/session labels: `'Range Position'` → `Aralıktaki Konum`, `'Session Statistics'` → `Seans İstatistikleri`, `Realtime` → `Gerçek zamanlı`. Session analysis fields.
  - **L580:** Turkish overview labels: `'Market Overview'` → `Piyasa Genel Görünümü`, `CURRENT` → `GÜNCEL` (all-caps), `'Market Sentiment'` → `Piyasa Duyarlılığı`. Market overview dashboard.
  - **L581:** Turkish sentiment labels: `'Range model'` → `Aralık modeli`, `BUYERS` → `ALICILAR` (all-caps), `SELLERS` → `SATICILAR` (all-caps). Sentiment analysis display.
  - **L582:** Turkish chart analysis labels: `Objects` → `Nesneler`, `'Fib levels'` → `Fib seviyeleri`, `'Elliott waves'` → `Elliott dalgaları`, `'XABCD ratios'` → `XABCD oranları`. Technical analysis categories.
  - **L583:** Turkish risk/style labels: `'Risk / reward'` → `Risk / getiri`, `Style` → `Stil`, `'chart objects'` → `grafik nesneleri`. Risk-reward and chart object management.
  - **L584:** Turkish level labels: `Levels` → `Seviyeler`, `'Selected level'` → `Seçili seviye`, `Stroke` → `Çizgi`, `Labels` → `Etiketler`. Level editing controls.
  - **L585:** Turkish wave labels: `'Wave pattern'` → `Dalga deseni`, `Waves` → `Dalgalar`, `'Selected wave'` → `Seçili dalga`. Wave analysis editing.
  - **L586:** Turkish harmonic/leg labels: `'Harmonic pattern'` → `Harmonik formasyon`, `'Leg ratios'` → `Bacak oranları`, `'Selected leg'` → `Seçili bacak`. Harmonic pattern editing.
  - **L587:** Turkish plan summary labels: `'Plan summary'` → `Plan özeti`, `'Price levels'` → `Fiyat seviyeleri`, `'Position sizing'` → `Pozisyon büyüklüğü`. Trade plan summary section.
  - **L588:** Turkish action labels: `Preview` → `Önizleme`, `Opacity` → `Opaklık`, `Extend` → `Uzat`, `Actions` → `İşlemler`, `Controls` → `Kontroller`. Chart object controls.
  - **L589:** Turkish chart control labels: `'Main chart'` → `Ana grafik`, `'Add level'` → `Seviye ekle`, `'Delete selected level'` → `Seçili seviyeyi sil`. Level manipulation controls.
  - **L590:** Turkish property labels: `Value` → `Değer`, `Label` → `Etiket`, `Pattern` → `Desen`, `Width` → `Kalınlık`, `Mode` → `Mod`. Property editing fields.
  - **L591:** Turkish label options: `'No label'` → `Etiket yok`, `'No target'` → `Hedef yok`, `'Price label'` → `Fiyat etiketi`. Label display toggles.
  - **L592:** Turkish price/percent labels: `'Show price beside this level'` → `Bu seviyenin yanında fiyatı göster`, `'Percent label'` → `Yüzde etiketi`. Price/percent annotation controls.
  - **L593:** Turkish percent description: `'Show percent beside this level'` → `Bu seviyenin yanında yüzdeyi göster`. Note: `yüzdeyi` is the accusative case form, correctly reflecting Turkish grammar.
  - **L594:** Turkish lock controls: `'Locked all'` → `Tümü kilitli`, `'Prevent object edits on the chart'` → `Grafikte nesne düzenlemeyi engelle`. Object protection controls.
  - **L595:** Turkish hide controls: `'Hidden all'` → `Tümü gizli`, `'Hide every drawing on the chart'` → `Grafikteki tüm çizimleri gizle`. Bulk visibility toggles.
  - **L596:** Turkish add descriptions: `'Add object'` → `Nesne ekle`, `'Trend line, fib zone, highlight and more'` → `Trend çizgisi, fib bölgesi, vurgu ve daha fazlası`. Object creation menu.
  - **L597:** Turkish text labels: `'Add text'` → `Metin ekle`, `'Place a text label on the chart'` → `Grafiğe bir metin etiketi yerleştir`. Text annotation feature.
  - **L598:** Turkish text level labels: `'Add text level'` → `Metin seviyesi ekle`, `'Mark a horizontal price level'` → `Yatay bir fiyat seviyesi işaretle`. Horizontal price level marking.
  - **L599:** Turkish empty state: `'No objects on this chart'` → `Bu grafikte nesne yok`. Empty state message.
  - **L600:** Turkish empty state guidance: `'Use Add object or Add text to place a new chart object.'` → `Yeni bir grafik nesnesi eklemek için Nesne ekle veya Metin ekle seçeneğini kullanın.` Instruction text for empty chart state.
  - **L601:** Turkish status labels: `Hidden` → `Gizli`, `Locked` → `Kilitli`. Object status indicators.
  - **L602:** Turkish object row instruction: `'Tap an object row for rename, lock, clone, hide, or delete.'` → `Yeniden adlandırma, kilitleme, kopyalama, gizleme veya silme için bir nesne satırına dokunun.` Action guidance for object management.
  - **L603:** Turkish object labels: `Object` → `Nesne`, `'Rename object'` → `Nesneyi yeniden adlandır`, `'Chart object'` → `Grafik nesnesi`, `'Object name'` → `Nesne adı`. Object editing context items.
  - **L604:** Turkish lock actions: `Rename` → `Yeniden adlandır`, `'Unlock object'` → `Nesnenin kilidini aç`, `'Lock object'` → `Nesneyi kilitle`. Lock/unlock context menu items.
  - **L605:** Turkish editing actions: `'Edit Fibonacci levels'` → `Fibonacci seviyelerini düzenle`, `'Edit Elliott waves'` → `Elliott dalgalarını düzenle`. Technical analysis editing.
  - **L606:** Turkish more editing actions: `'Edit XABCD ratios'` → `XABCD oranlarını düzenle`, `'Edit risk / reward'` → `Risk / getiriyi düzenle`, `'Edit style'` → `Stili düzenle`. Pattern editing and style controls.
  - **L607:** Turkish alert/duplicate actions: `'Create price alert'` → `Fiyat alarmı oluştur`, `'Duplicate / clone'` → `Çoğalt / kopyala`. Alert and duplication actions.
  - **L608:** Turkish visibility/delete: `'Show on chart'` → `Grafikte göster`, `'Hide on chart'` → `Grafikte gizle`, `'Add another'` → `Bir tane daha ekle:`, `Delete` → `Sil`. Visibility and deletion controls.
  - **L609:** Turkish direction/risk: `Long` → `Long` (kept as English), `Short` → `Short` (kept as English), `Direction` → `Yön`, `'Risk : reward'` → `Risk : getiri`. Trade direction terminology.
  - **L610:** Turkish risk/reward units: `'Reward / unit'` → `Getiri / birim`, `'Risk / unit'` → `Risk / birim`, `'Risk amount'` → `Risk tutarı`. Risk-reward calculations.
  - **L611:** Turkish sizing parameters: `'Reward amount'` → `Getiri tutarı`, `'Position size'` → `Pozisyon büyüklüğü`, `'Account size'` → `Hesap büyüklüğü`. Position sizing inputs.
  - **L612:** Turkish percentage/reset: `'Risk %'` → `Risk %`, `Optional` → `İsteğe bağlı`, `'Reset plan'` → `Planı sıfırla`. Risk percentage and plan reset.
  - **L613:** Turkish measurement tooltip: translates the 0.05 tolerance matching behavior.
  - **L614:** Turkish entry/stop tooltip: translates the entry, take profit, and stop loss default behavior.
  - **L615:** Turkish style options: `Solid` → `Düz`, `Dashed` → `Kesikli`, `Dotted` → `Noktalı`, `None` → `Yok`, `Left` → `Sol`, `Right` → `Sağ`, `Both` → `Her iki yön`. Line style and direction options.
  - **L616:** Turkish pivot labels: `'Origin pivot'` → `Başlangıç pivotu`, `'Wave {index} pivot'` → `Dalga {index} pivotu`. Dynamic pivot labels with interpolation.
  - **L617:** Turkish impulse labels: `'Impulse 1-5'` → `İmpuls 1-5`, `'Impulse I-V'` → `İmpuls I-V`, `'Impulse i-v'` → `İmpuls i-v`. Elliott impulse variations.
  - **L618:** Turkish triangle/combo labels: `'Triangle A-E'` → `Üçgen A-E`, `'Combo W-Z'` → `Kombinasyon W-Z`. Triangle and combination patterns.
  - **L619:** Turkish minor degree label: `'Minor degree impulse (1 2 3 4 5)'` → `Küçük derece impuls (1 2 3 4 5)`. Sub-wave impulse naming.
  - **L620:** Turkish cycle degree label: `'Cycle degree impulse (I II III IV V)'` → `Döngü derecesi impuls (I II III IV V)`. Higher-degree impulse naming.
  - **L621:** Turkish minute degree label: `'Minute degree impulse (i ii iii iv v)'` → `Dakika derecesi impuls (i ii iii iv v)`. Finest-degree impulse naming.
  - **L622:** Turkish corrective triangle: `'Corrective triangle (A B C D E)'` → `Düzeltici üçgen (A B C D E)`. Corrective pattern naming.
  - **L623:** Turkish double/triple combo: `'Double/triple combination (W X Y X Z)'` → `İkili/üçlü kombinasyon (W X Y X Z)`. Complex combination naming.
  - **L624:** Turkish harmonic pattern names: `Gartley` → `Gartley`, `Bat` → `Yarasa`, `Butterfly` → `Kelebek`, `Crab` → `Yengeç`. XABCD harmonic pattern names.
  - **L625:** Turkish harmonic points: `'Retracement at B'` → `B noktasında düzeltme`, `'Retracement at C'` → `C noktasında düzeltme`, `'Projection at D'` → `D noktasında projeksiyon`. Harmonic point labels.
  - **L626:** Turkish drawing shapes: `'Trend line'` → `Trend çizgisi`, `'Arrow / Marker'` → `Ok / İşaretçi`, `'Horizontal line'` → `Yatay çizgi`. Basic drawing type translations.
  - **L627:** Turkish ray/line types: `'Horizontal ray'` → `Yatay ışın`, `'Vertical line'` → `Dikey çizgi`, `Ray` → `Işın`, `'Extended line'` → `Uzatılmış çizgi`. Ray and line variant translations.
  - **L628:** Turkish Fibonacci types: `'Fibonacci retracement'` → `Fibonacci düzeltmesi`, `'Fibonacci extension'` → `Fibonacci uzantısı`. Fibonacci drawing types.
  - **L629:** Turkish geometric shapes: `Rectangle` → `Dikdörtgen`, `'Circle / Ellipse'` → `Daire / Elips`, `'Freehand Brush'` → `Serbest fırça`. Geometric drawing types.
  - **L630:** Turkish highlight/text types: `Highlight` → `Vurgu`, `Text` → `Metin`, `'Text level'` → `Metin seviyesi`, `'Parallel channel'` → `Paralel kanal`. Text and channel types.
  - **L631:** Turkish position/Gann types: `'Long position'` → `Long pozisyon`, `'Short position'` → `Short pozisyon`, `'Gann fan'` → `Gann yelpazesi`. Position and Gann drawing types.
  - **L632:** Turkish regression/Elliott types: `'Regression channel'` → `Regresyon kanalı`, `'Elliott wave'` → `Elliott dalgası`, `'XABCD harmonic'` → `XABCD harmonik`, `Scale` → `Ölçek`. Advanced analysis types.
  - **L633:** Turkish marker types: `'Two-point line'` → `İki noktalı çizgi`, `'Directional marker'` → `Yön işaretçisi`. Two-point and directional marker types.
  - **L634:** Turkish price line types: `'Full-width price line'` → `Tam genişlikte fiyat çizgisi`, `'Right-extended price line'` → `Sağa uzatılmış fiyat çizgisi`. Price line extension types.
  - **L635:** Turkish time/trend types: `'Full-height time marker'` → `Tam yükseklikte zaman işaretçisi`, `'Right-extended trend line'` → `Sağa uzatılmış trend çizgisi`. Time marker and trend line types.
  - **L636:** Turkish bidirectional extension: `'Both-way extended trend line'` → `Her iki yöne uzatılmış trend çizgisi`. Bidirectional trend extension type.
  - **L637:** Turkish retracement/extension labels: `'0-1 retracement levels'` → `0-1 düzeltme seviyeleri`, `'Extension levels beyond 100%'` → `%100 üzeri uzantı seviyeleri`. Note the `%` prefix for "100%" following Turkish convention.
  - **L638:** Turkish two-point shapes: `'Two-point shape'` → `İki noktalı şekil`, `'Two-point oval shape'` → `İki noktalı oval şekil`. Two-point shape types.
  - **L639:** Turkish freehand/label types: `'Hand-drawn path'` → `Elle çizilmiş yol`, `'Marked area'` → `İşaretli alan`, `'Chart label'` → `Grafik etiketi`. Freehand and label drawing types.
  - **L640:** Turkish text level types: `'Text price level'` → `Metinli fiyat seviyesi`, `'Polyline pattern'` → `Çoklu çizgi deseni`. Text and polyline types.
  - **L641:** Turkish three-point types: `'Three-point channel'` → `Üç noktalı kanal`, `'Risk / reward box'` → `Risk / getiri kutusu`. Three-point shapes and risk box.
  - **L642:** Turkish risk box variants: `'Short risk / reward box'` → `Short risk / getiri kutusu`, `'Three-point fork'` → `Üç noktalı çatal`. Short-side risk box and fork types.
  - **L643:** Turkish Gann/regression types: `'Gann angle rays'` → `Gann açı ışınları`, `'Linear regression bands'` → `Doğrusal regresyon bantları`. Gann and regression analysis types.
  - **L644:** Turkish impulse/sticker/range types: `'Five-wave impulse'` → `Beş dalgalı impuls`, `'Chart sticker'` → `Grafik çıkartması`, `'Price / time range'` → `Fiyat / zaman aralığı`. Final Turkish drawing type labels.
  - **L645:** Closing brace `},` for the `tr` translation object.
  - **L646:** Opening of the Arabic (`ar`) translation block: `ar: {`.
  - **L647:** Arabic translations for error/confirmation: `'Quote Details'` → `تفاصيل السعر`, `'Account Error'` → `خطأ في الحساب`. RTL-compatible error messages.
  - **L648:** Arabic account error message: Full translation of the account resolution error string with proper Arabic financial terminology.
  - **L649:** Arabic order execution: `'Order Executed'` → `تم تنفيذ الأمر`, `'Your order was successfully transmitted.'` → `تم إرسال أمرك بنجاح.` Order confirmation messages.
  - **L650:** Arabic market status labels: `PIP` → `نقطة`, `'Live Market Data'` → `بيانات السوق المباشرة`, `'Market Closed'` → `السوق مغلق`. Market status indicator translations.
  - **L651:** Arabic market info labels: `'pts today'` → `نقطة اليوم`, `PREV` → `السابق`, `'Day Range'` → `نطاق اليوم`, `'Trade Now'` → `تداول الآن`, `'Full Chart'` → `الرسم البياني الكامل`. Navigation and data display labels.
  - **L652:** Arabic contract labels: `'Contract Specification'` → `مواصفات العقد`, `'Pricing & Fees'` → `الأسعار والرسوم`. Contract detail section translations.
  - **L653:** Arabic instrument labels: `'Instrument Profile'` → `ملف الأداة`, `'Trading Sessions'` → `جلسات التداول`. Profile and session information.
  - **L654:** Arabic contract size labels: `'Contract Size'` → `حجم العقد`, `'Min Volume'` → `الحد الأدنى للحجم`, `'Max Volume'` → `الحد الأقصى للحجم`. Volume specification translations.
  - **L655:** Arabic tick/lot labels: `'Lot Step'` → `خطوة اللوت`, `Point` → `نقطة`, `'Tick Size'` → `حجم التيك`, `'Tick Value'` → `قيمة التيك`. Measurement specification translations.
  - **L656:** Arabic spread/digits labels: `Digits` → `الخانات العشرية`, `'Spread Mode'` → `وضع السبريد`, `'Current Spread'` → `السبريد الحالي`, `'Stops Level'` → `مستوى الإيقاف`. Spread configuration field translations.
  - **L657:** Arabic margin labels: `'Margin Initial'` → `الهامش الأولي`, `'Margin Maintenance'` → `هامش الصيانة`. Margin requirement translations.
  - **L658:** Arabic swap/category labels: `'Swap Long'` → `سواب الشراء`, `'Swap Short'` → `سواب البيع`, `Category` → `الفئة`, `Sector` → `القطاع`. Swap rates and classification translations.
  - **L659:** Arabic calculation/chart labels: `Calculation` → `الحساب`, `'Chart Mode'` → `وضع الرسم البياني`, `'Base Currency'` → `العملة الأساسية`, `'Profit Currency'` → `عملة الربح`. Calculation and currency type translations.
  - **L660:** Arabic units: `units` → `وحدة`, `lot` → `لوت`. Volume measurement unit translations.
  - **L661:** Arabic day names: `Sunday` → `الأحد`, `Monday` → `الاثنين`, `Tuesday` → `الثلاثاء`, `Wednesday` → `الأربعاء`, `Thursday` → `الخميس`, `Friday` → `الجمعة`, `Saturday` → `السبت`. Trading calendar day translations.
  - **L662:** Arabic pricing/asset labels: `Floating` → `متغير`, `'By Bid'` → `حسب سعر البيع`, `'By Last'` → `حسب آخر سعر`, `Crypto` → `عملات رقمية`, `Commodity` → `سلعة`. Pricing mode and asset type translations.
  - **L663:** Arabic category labels: `Major` → `رئيسي`, `'Precious Metal'` → `معدن ثمين`, `'Digital Asset'` → `أصل رقمي`, `Exchange` → `بورصة`. Instrument category translations.
  - **L664:** Arabic order labels: `'New Order'` → `أمر جديد`, `Order` → `أمر`, `Properties` → `الخصائص`. Order management translations.
  - **L665:** Arabic chart mode labels: `'Simple view mode'` → `وضع العرض البسيط`, `'Advanced view mode'` → `وضع العرض المتقدم`. Chart view mode toggle translations.
  - **L666:** Arabic market statistics: `'Market Statistics'` → `إحصائيات السوق`, `'Bid high'` → `أعلى سعر بيع`, `'Bid low'` → `أدنى سعر بيع`. Bid-side price data translations.
  - **L667:** Arabic price labels: `'Ask high'` → `أعلى سعر شراء`, `'Ask low'` → `أدنى سعر شراء`, `'Open price'` → `سعر الافتتاح`, `'Close price'` → `سعر الإغلاق`. Ask-side and OHLC data translations.
  - **L668:** Arabic data labels: `'Mid price'` → `السعر المتوسط`, `Points` → `النقاط`, `'Last Tick'` → `آخر تيك`, `'Net Change'` → `صافي التغير`. Live market data field translations.
  - **L669:** Arabic range/session labels: `'Range Position'` → `الموقع في النطاق`, `'Session Statistics'` → `إحصائيات الجلسة`, `Realtime` → `الوقت الفعلي`. Session analysis translations.
  - **L670:** Arabic overview labels: `'Market Overview'` → `نظرة عامة على السوق`, `CURRENT` → `الحالي`, `'Market Sentiment'` → `معنويات السوق`. Market overview dashboard translations.
  - **L671:** Arabic sentiment labels: `'Range model'` → `نموذج النطاق`, `BUYERS` → `المشترون`, `SELLERS` → `البائعون`. Sentiment analysis display translations.
  - **L672:** Arabic chart analysis labels: `Objects` → `الكائنات`, `'Fib levels'` → `مستويات فيبوناتشي`, `'Elliott waves'` → `موجات إليوت`, `'XABCD ratios'` → `نسب XABCD`. Technical analysis category translations.
  - **L673:** Arabic risk/style labels: `'Risk / reward'` → `المخاطرة / العائد`, `Style` → `النمط`, `'chart objects'` → `كائنات الرسم البياني`. Risk-reward and chart object translations.
  - **L674:** Arabic level labels: `Levels` → `المستويات`, `'Selected level'` → `المستوى المحدد`, `Stroke` → `الخط`, `Labels` → `التسميات`. Level editing control translations.
  - **L675:** Arabic wave labels: `'Wave pattern'` → `نمط الموجات`, `Waves` → `الموجات`, `'Selected wave'` → `الموجة المحددة`. Wave analysis editing translations.
  - **L676:** Arabic harmonic/leg labels: `'Harmonic pattern'` → `النموذج التوافقي`, `'Leg ratios'` → `نسب الأضلاع`, `'Selected leg'` → `الضلع المحدد`. Harmonic pattern editing translations.
  - **L677:** Arabic plan summary labels: `'Plan summary'` → `ملخص الخطة`, `'Price levels'` → `مستويات الأسعار`, `'Position sizing'` → `حجم المركز`. Trade plan summary translations.
  - **L678:** Arabic action labels: `Preview` → `معاينة`, `Opacity` → `الشفافية`, `Extend` → `تمديد`, `Actions` → `الإجراءات`, `Controls` → `عناصر التحكم`. Chart object control translations.
  - **L679:** Arabic chart control labels: `'Main chart'` → `الرسم البياني الرئيسي`, `'Add level'` → `إضافة مستوى`, `'Delete selected level'` → `حذف المستوى المحدد`. Level manipulation control translations.
  - **L680:** Arabic property labels: `Value` → `القيمة`, `Label` → `التسمية`, `Pattern` → `النمط`, `Width` → `السماكة`, `Mode` → `الوضع`. Property editing field translations.
  - **L681:** Arabic label options: `'No label'` → `بدون تسمية`, `'No target'` → `بدون هدف`, `'Price label'` → `تسمية السعر`. Label display toggle translations.
  - **L682:** Arabic price/percent labels: `'Show price beside this level'` → `إظهار السعر بجانب هذا المستوى`, `'Percent label'` → `تسمية النسبة المئوية`. Price/percent annotation translations.
  - **L683:** Arabic percent description: `'Show percent beside this level'` → `إظهار النسبة المئوية بجانب هذا المستوى`. Percent label description translation.
  - **L684:** Arabic lock controls: `'Locked all'` → `قفل الكل`, `'Prevent object edits on the chart'` → `منع تعديل الكائنات على الرسم البياني`. Object protection control translations.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure i18n translation key-value mapping file with no network calls, API endpoints, or protocol definitions.

- **Strengths:**
  - **Consistent key structure (L480–L684):** All three locales (`ru`, `tr`, `ar`) use identical English keys, making it straightforward to verify completeness and detect missing translations programmatically.
  - **RTL language coverage (L646–L684):** Inclusion of Arabic demonstrates consideration for RTL rendering and international market coverage.
  - **Dynamic interpolation preserved (L526, L616):** The `{index}` placeholder is consistently preserved across locales in the `Wave {index} pivot` key, ensuring the i18n interpolation engine works across all languages.
  - **Domain accuracy (L534, L624):** Harmonic pattern names (Gartley, Bat, Butterfly, Crab) are correctly translated using established trading terminology in each language (loanwords where appropriate, native terms where available).
  - **Comprehensive Elliott wave naming (L527–L533, L617–L623):** All impulse degrees (1-5, I-V, i-v) and corrective patterns are consistently translated across all three locales.
  - **Financial terminology consistency:** "Bid" and "Ask" are handled appropriately—kept as-is in Russian/Turkish translations (standard financial terms) and translated contextually in Arabic (سعر البيع/سعر شراء).

- **Issues, Bugs & Risks:**
  - **Duplicate key `'Three-point fork'` in Turkish (L641 vs L642):** The key `'Three-point fork'` appears only once in the `tr` block at L642 with translation `'Üç noktalı çatal'`, but the `ru` block has the same key at L552. This is not a bug per se (different locale blocks), but within the `tr` block, the key mapping appears correct at L642. However, in the `ru` block, `'Three-point fork'` appears at L552 — if this were a duplicate within a single block, it would be silently overwritten. No duplicate within the same locale is observed here.
  - **Arabic translation incompleteness (L646–L684):** The Arabic block ends abruptly at L684 mid-way through the content. Lines for impulse patterns, harmonic patterns, drawing shapes, and many other chart objects that exist in both `ru` and `tr` blocks are missing from the visible `ar` block. This may indicate the file continues beyond L684 (likely), but if this is the full extent of the Arabic translations, it is a critical gap.
  - **Turkish `Swap Long`/`Swap Short` untranslated (L568):** Both `'Swap Long'` → `Swap Long` and `'Swap Short'` → `Swap Short` are left as English loanwords. While swap terminology is commonly used in English across trading platforms, Turkish users may expect `Uzun Swap` or similar. This is a minor localization concern.
  - **Turkish `Long`/`Short` untranslated (L609):** `Long` → `Long` and `Short` → `Short` are kept as English. In Turkish trading communities, this convention is common, but consistency with the Arabic block where `Long position` → `Long pozisyon` suggests these may be intentionally preserved as industry terms.
  - **Potential key collision risk with special characters:** Keys like `'Risk / reward'`, `'Risk : reward'`, `'Reward / unit'`, and `'Risk / unit'` are similar but distinct. The use of different punctuation (`/` vs `:`) distinguishes them, but this could cause confusion during maintenance if one is accidentally modified.
  - **Flat key-value structure scalability concern:** With 1277 lines across potentially 8+ locales, this file is large. A single missing translation in any locale would not be caught by TypeScript's type system since all values are plain strings.

- **Recommended Changes & Improvements:**
  1. **Add a TypeScript type guard or exhaustiveness check** that validates all locales contain the same set of keys. A pattern like `type TranslationKeys = keyof typeof enTranslations` with `Record<LocaleId, Record<TranslationKeys, string>>` would catch missing translations at compile time.
  2. **Verify Arabic translation completeness** beyond L684 to ensure the full `ar` block mirrors the `ru` and `tr` blocks (impulse patterns, harmonic patterns, drawing shapes, etc.).
  3. **Consider Turkish localization of `Long`/`Short`** to `Uzun`/`Kısa` or at minimum add a comment noting this is an intentional industry-standard loanword decision.
  4. **Add a comment at the file header** documenting the list of supported locales and the version/date of the last translation update to help maintainers track currency.
  5. **Consider splitting the file** into sub-modules (e.g., `marketInfoSurface/instrument.ts`, `marketInfoSurface/chartObjects.ts`, `marketInfoSurface/tradePlan.ts`) to improve maintainability and reduce merge conflict risk.
  6. **Add automated testing** that verifies translation key parity across all locales and flags any missing or extra keys.


---
<!-- chunk:m09-c024 in=8992 out=3715 verified=true -->

## `src/i18n/surfaces/marketInfoSurface.ts` (Lines 685–871 of 1277)

- **Purpose:** This slice contains the Arabic (`ar`) tail, the complete Hindi (`hi`), and the beginning of the Bengali (`bn`) translation blocks for the market information surface. It provides localized UI strings for trading instrument details, order management, chart drawing objects (trend lines, Fibonacci, Elliott waves, harmonic patterns, Gann fans, etc.), and various market statistics panels used in the RTX5 mobile trading terminal.

- **Why We Use It:** This file is part of the i18n (internationalization) system for the RTX5 trading platform. It maps English source keys to translated strings for each supported locale. The pattern is a flat key-value map per locale, allowing the i18n framework to perform lookups at render time. The extensive coverage of chart object type names and trading-specific terminology (Elliott waves, harmonic patterns, risk/reward boxes) indicates deep domain-specific localization for a professional trading interface.

- **Line-by-Line & Comment Walkthrough:**
  - **L685:** Continues Arabic translations: `'Hidden all'` → `'إخفاء الكل'`, and `'Hide every drawing on the chart'` → `'إخفاء جميع الرسومات على الرسم البياني'`. These are chart annotation management controls.
  - **L686:** Arabic translations for `'Add object'` and `'Trend line, fib zone, highlight and more'` — descriptive UI labels for chart drawing tools.
  - **L687–688:** Arabic translations for `'Add text'` and `'Add text level'` — text annotation features on the chart.
  - **L689:** Arabic translation for `'No objects on this chart'` — empty state message.
  - **L690:** Arabic translation for instructional text about adding chart objects.
  - **L691:** Arabic: `Hidden` → `'مخفي'`, `Locked` → `'مقفل'` — state indicators for chart objects.
  - **L692:** Arabic translation for object row interaction instructions (rename, lock, clone, hide, delete).
  - **L693–694:** Arabic translations for `'Object'`, `'Rename object'`, `'Chart object'`, `'Object name'`, `'Rename'`, `'Unlock object'`, `'Lock object'` — object management context menu labels.
  - **L695–696:** Arabic translations for editing chart pattern types: Fibonacci levels, Elliott waves, XABCD ratios, risk/reward, and style.
  - **L697–698:** Arabic translations for actions: `'Create price alert'`, `'Duplicate / clone'`, `'Show on chart'`, `'Hide on chart'`, `'Add another'`, `'Delete'`. Note the colon in `'إضافة آخر:'` (line 698) appears to be a typographical artifact from the source key `'Add another'`.
  - **L699–701:** Arabic translations for trading plan parameters: `Long`/`Short`, `Direction`, `Risk : reward`, `Reward / unit`, `Risk / unit`, `Risk amount`, `Reward amount`, `Position size`, `Account size`.
  - **L702:** Arabic: `Optional`, `'Reset plan'` — plan management controls.
  - **L703:** Arabic translation for the descriptive note about measured/target matching within 0.05 tolerance.
  - **L704:** Arabic translation for entry/take profit/stop loss behavior description. **Note:** The Arabic source key `'Chart shows measured / target...'` is used here, whereas the `hi` and `bn` blocks (L794, L794) use `'Entry and take profit move the drawing...'` — a potential key mismatch.
  - **L705:** Arabic: `Solid`, `Dashed`, `Dotted`, `None`, `Left`, `Right`, `Both` — line style and position options.
  - **L706–707:** Arabic translations for wave pivot labels and impulse numbering conventions (`1-5`, `I-V`, `i-v`).
  - **L708–713:** Arabic translations for Elliott wave sub-structures: Triangle A-E, minor/cycle/minute degree impulses, corrective triangle, and double/triple combinations.
  - **L714–715:** Arabic translations for harmonic pattern types: Gartley, Bat, Butterfly, Crab, and their retracement/projection points.
  - **L716–717:** Arabic translations for basic drawing types: Trend line, Arrow/Marker, Horizontal line, Horizontal ray, Vertical line, Ray, Extended line.
  - **L718–719:** Arabic: Fibonacci retracement/extension, Rectangle, Circle/Ellipse, Freehand Brush.
  - **L720–722:** Arabic: Highlight, Text, Text level, Parallel channel, Long/Short position, Gann fan, Regression channel, Elliott wave, XABCD harmonic, Scale.
  - **L723–726:** Arabic: Two-point line, Directional marker, Full-width price line, Right-extended price line, Full-height time marker, Right-extended trend line, Both-way extended trend line.
  - **L727–734:** Arabic: 0-1 retracement levels, Extension levels beyond 100%, Two-point shape, Two-point oval shape, Hand-drawn path, Marked area, Chart label, Text price level, Polyline pattern, Three-point channel, Risk/reward box, Short risk/reward box, Three-point fork, Gann angle rays, Linear regression bands, Five-wave impulse, Chart sticker, Price/time range. This completes the Arabic block.
  - **L735:** Closing brace `},` for the `ar` locale object.
  - **L736:** Opening of `hi` (Hindi) locale block with `'Quote Details'` and `'Account Error'`.
  - **L737–738:** Hindi: Account error message explaining local state resolution failure.
  - **L739:** Hindi: `'Order Executed'` and order transmission confirmation.
  - **L740–741:** Hindi: Market data labels — PIP, Live Market Data, Market Closed, points today, PREV, Day Range, Trade Now, Full Chart.
  - **L742–748:** Hindi: Contract specifications — Contract Size, Min/Max Volume, Lot Step, Point, Tick Size/Value, Digits, Spread Mode, Current Spread, Stops Level, Margin Initial/Maintenance, Swap Long/Short, Category, Sector.
  - **L749–750:** Hindi: Calculation, Chart Mode, Base/Profit Currency, units, lot.
  - **L751:** Hindi: Day-of-week translations (Sunday through Saturday).
  - **L752–753:** Hindi: Floating, By Bid, By Last, Crypto, Commodity, Major, Precious Metal, Digital Asset, Exchange — instrument category labels.
  - **L754–755:** Hindi: New Order, Order, Properties, Simple/Advanced view mode.
  - **L756–758:** Hindi: Market Statistics labels — Bid/Ask high/low, Open/Close/Mid price, Points, Last Tick, Net Change.
  - **L759–761:** Hindi: Range Position, Session Statistics, Realtime, Market Overview, CURRENT, Market Sentiment, Range model, BUYERS, SELLERS.
  - **L762–767:** Hindi: Chart object editing labels — Objects, Fib levels, Elliott waves, XABCD ratios, Risk/reward, Style, chart objects, Levels, Selected level, Stroke, Labels, Wave pattern, Waves, Selected wave, Harmonic pattern, Leg ratios, Selected leg, Plan summary, Price levels, Position sizing.
  - **L768–773:** Hindi: Preview, Opacity, Extend, Actions, Controls, Main chart, Add level, Delete selected level, Value, Label, Pattern, Width, Mode, No label, No target, Price label, Show price beside this level, Percent label, Show percent beside this level.
  - **L774–780:** Hindi: Locked all, Hidden all, Add object, Add text, Add text level, No objects on this chart, instructional text.
  - **L781–788:** Hindi: Hidden, Locked, Tap instructions, Object, Rename, Unlock/Lock, Edit levels/waves/ratios/risk-reward/style, Create price alert, Duplicate/clone, Show/Hide on chart, Add another, Delete.
  - **L789–792:** Hindi: Long, Short, Direction, Risk:reward, Reward/unit, Risk/unit, Risk amount, Reward amount, Position size, Account size, Risk%, Optional, Reset plan.
  - **L793:** Hindi: Measured/target match description.
  - **L794:** Hindi: **Key differs from Arabic block** — uses `'Entry and take profit move the drawing on the chart; stop loss defaults to a 1:1 mirror until set'` instead of `'Chart shows measured / target; the label turns green when they match within 0.05'`.
  - **L795–803:** Hindi: Solid, Dashed, Dotted, None, Left, Right, Both, Origin pivot, Wave {index} pivot, Impulse 1-5/I-V/i-v, Triangle A-E, Combo W-Z, Minor/Cycle/Minute degree impulses, Corrective triangle, Double/triple combination.
  - **L804–824:** Hindi: Gartley, Bat, Butterfly, Crab, Retracement/Projection points, Trend line, Arrow/Marker, Horizontal line/ray, Vertical line, Ray, Extended line, Fibonacci retracement/extension, Rectangle, Circle/Ellipse, Freehand Brush, Highlight, Text, Text level, Parallel channel, Long/Short position, Gann fan, Regression channel, Elliott wave, XABCD harmonic, Scale, Two-point line, Directional marker, Full-width price line, Right-extended price line, Full-height time marker, Right-extended trend line, Both-way extended trend line, 0-1 retracement levels, Extension levels beyond 100%, Two-point shape, Two-point oval shape, Hand-drawn path, Marked area, Chart label, Text price level, Polyline pattern, Three-point channel, Risk/reward box, Short risk/reward box, Three-point fork, Gann angle rays, Linear regression bands, Five-wave impulse, Chart sticker, Price/time range.
  - **L825:** Closing brace `},` for the `hi` locale object.
  - **L826:** Opening of `bn` (Bengali) locale block.
  - **L827–829:** Bengali: Quote Details, Account Error, error message, Order Executed, order confirmation.
  - **L830–831:** Bengali: PIP, Live Market Data, Market Closed, points today, PREV, Day Range, Trade Now, Full Chart.
  - **L832–839:** Bengali: Contract Specification, Pricing & Fees, Instrument Profile, Trading Sessions, Contract Size, Min/Max Volume, Lot Step, Point, Tick Size/Value, Digits, Spread Mode, Current Spread, Stops Level, Margin Initial/Maintenance, Swap Long/Short, Category, Sector, Calculation, Chart Mode, Base Currency, Profit Currency.
  - **L840:** Bengali: units, lot.
  - **L841:** Bengali: Day-of-week translations (Sunday through Saturday).
  - **L842–843:** Bengali: Floating, By Bid, By Last, Crypto, Commodity, Major, Precious Metal, Digital Asset, Exchange.
  - **L844–850:** Bengali: New Order, Order, Properties, Simple/Advanced view mode, Market Statistics, Bid/Ask high/low, Open/Close/Mid price, Points, Last Tick, Net Change, Range Position, Session Statistics, Realtime, Market Overview, CURRENT, Market Sentiment, Range model, BUYERS, SELLERS.
  - **L851–857:** Bengali: Objects, Fib levels, Elliott waves, XABCD ratios, Risk/reward, Style, chart objects, Levels, Selected level, Stroke, Labels, Wave pattern, Waves, Selected wave, Harmonic pattern, Leg ratios, Selected leg, Plan summary, Price levels, Position sizing.
  - **L858–863:** Bengali: Preview, Opacity, Extend, Actions, Controls, Main chart, Add level, Delete selected level, Value, Label, Pattern, Width, Mode, No label, No target, Price label, Show price beside this level, Percent label, Show percent beside this level.
  - **L864–870:** Bengali: Locked all, Hidden all, Add object, Add text, Add text level, No objects on this chart, instructional text.
  - **L871:** Bengali: Hidden, Locked — final line of this slice; the `bn` block is incomplete (cut off mid-block).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a static i18n translation resource file with no network calls or API contract definitions.

- **Strengths:**
  - Comprehensive domain-specific translation coverage (L685–871) for trading terminology including Elliott waves, harmonic patterns, and Gann analysis tools.
  - Consistent structure across all three locale blocks (`ar`, `hi`, `bn`) enabling parallel maintenance.
  - Use of interpolation placeholders like `{index}` (L706, L796) allows dynamic content substitution.
  - The flat key-value pattern is simple and suitable for programmatic translation lookup without complex nesting.

- **Issues, Bugs & Risks:**
  - **L704 vs L794/L870:** Key mismatch — the Arabic block uses `'Chart shows measured / target; the label turns green when they match within 0.05'` as the source key, while Hindi (L794) and Bengali blocks use `'Entry and take profit move the drawing on the chart; stop loss defaults to a 1:1 mirror until set'`. This means the i18n lookup will fail for one of these variants depending on which is the canonical English source key. This is a contract mismatch that could result in untranslated fallback strings being displayed to users.
  - **L698:** The Arabic translation `'إضافة آخر:'` has a trailing colon that does not appear in the English source key `'Add another'`. While this may be intentional RTL formatting, it introduces inconsistency if the source key changes.
  - **L707:** The Arabic translation for `'Impulse 1-5'` is `'دافعة 1-5'` which transliterates "impulse" as "دافعة" (propulsion/motive force). This may not be standard terminology in Arabic technical trading contexts — professional Arabic traders may expect a different term.
  - **L826–871:** The Bengali block is incomplete — it ends mid-block at `Hidden: 'লুকানো', Locked: 'লকড',` without a closing brace. While this is expected given the slice boundary, it means subsequent audit slices must verify the `bn` block closes properly and contains all remaining keys (e.g., L782–L824 equivalents for Bengali).
  - **Maintenance burden:** With 3+ locales each containing ~90+ key-value pairs of highly specialized trading terminology, there is significant risk of drift between locales when English source keys are updated. No evidence of a linting or validation mechanism in this slice to catch missing translations.

- **Recommended Changes & Improvements:**
  1. **Fix key mismatch at L704 vs L794:** Determine the canonical English source key for the entry/take-profit description and ensure all locales reference the exact same key string. This is likely a regression from a refactoring that changed the source text without updating all locale blocks.
  2. **Add a build-time validation step** that verifies all locale blocks contain the same set of keys as the English source, catching missing or orphaned translations before deployment.
  3. **Review Arabic technical terminology** (e.g., `دافعة` for "impulse") with native Arabic-speaking trading domain experts to ensure professional accuracy.
  4. **Consider extracting shared chart object type names** into a shared constant map referenced by multiple surface files, reducing duplication across the i18n resource bundle.


---
<!-- chunk:m09-c025 in=9304 out=4739 verified=true -->

## `src/i18n/surfaces/marketInfoSurface.ts` (Lines 872–1099 of 1277)
- **Purpose:** This slice is part of a large i18n (internationalization) locale dictionary for a trading terminal app called RTX5. It provides localized UI string translations for Bengali (bn, continuation), Chinese (zh), Japanese (ja), and the beginning of Korean (ko) for the "market info" surface — covering chart objects (trend lines, Fibonacci levels, Elliott waves, harmonic patterns, risk/reward boxes), trading terminology (Long/Short, position sizing, margin), market data labels (spread, tick size, session stats), and account/order error messages.

- **Why We Use It:** The i18n surface pattern allows the app to render the entire market info and chart objects UI in multiple languages without code changes, using a dictionary lookup keyed by English source strings. This is critical for a global trading platform where users expect localized financial terminology. Each locale block is a flat key-value map, enabling straightforward runtime language switching.

- **Line-by-Line & Comment Walkthrough:**
  - **L872:** Bengali translation of a tooltip/instruction string about tapping object rows for rename, lock, clone, hide, or delete. The key is the English source; the value is the Bengali rendering.
  - **L873:** Bengali keys for "Object", "Rename object", "Chart object", "Object name" — basic chart object management labels.
  - **L874:** Bengali translations for "Rename", "Unlock object", "Lock object" — object manipulation actions.
  - **L875:** Bengali translations for editing advanced chart analysis overlays: Fibonacci levels and Elliott waves.
  - **L876:** Bengali translations for editing XABCD harmonic ratios, risk/reward parameters, and style.
  - **L877:** Bengali translations for "Create price alert" and "Duplicate / clone" — chart object duplication functionality.
  - **L878:** Bengali translations for showing/hiding objects on chart, "Add another", and "Delete" — common chart object lifecycle actions.
  - **L879:** Bengali translations for trading direction labels: "Long", "Short", "Direction", and "Risk : reward" ratio display.
  - **L880:** Bengali translations for unit-level risk/reward and total risk/reward amounts — risk management UI.
  - **L881:** Bengali translations for "Position size" and "Account size" — position sizing calculator labels.
  - **L882:** Bengali translations for "Risk %", "Optional", "Reset plan" — plan configuration labels.
  - **L883:** Bengali translation of a complex instructional string about chart measurements matching targets within 0.05 tolerance, with a green indicator label.
  - **L884:** Bengali translation of instructional text about entry, take profit moving the drawing, and stop loss 1:1 mirror behavior.
  - **L885:** Bengali translations for line styles: "Solid", "Dashed", "Dotted", "None" and alignment options: "Left", "Right", "Both".
  - **L886:** Bengali translations for wave pivot labels with placeholder `{index}` for dynamic interpolation.
  - **L887:** Bengali translations for impulse wave numbering conventions: "Impulse 1-5", "Impulse I-V", "Impulse i-v" — Elliott wave theory labels.
  - **L888:** Bengali translations for "Triangle A-E" and "Combo W-Z" — correction/combination wave patterns.
  - **L889:** Bengali translation of minor degree impulse description with Arabic numerals.
  - **L890:** Bengali translation of cycle degree impulse description with Roman numerals.
  - **L891:** Bengali translation of minute degree impulse description with lowercase Roman numerals.
  - **L892:** Bengali translation of corrective triangle pattern (A B C D E).
  - **L893:** Bengali translation of double/triple combination pattern (W X Y X Z).
  - **L894:** Bengali translations for harmonic pattern names: Gartley, Bat, Butterfly, Crab — standard Elliott/Harmonic pattern terminology.
  - **L895:** Bengali translations for harmonic retracement/projection points at B, C, D.
  - **L896–L899:** Bengali translations for drawing tool names: Trend line, Arrow/Marker, Horizontal line, Horizontal ray, Vertical line, Ray, Extended line, Fibonacci retracement/extension, Rectangle, Circle/Ellipse, Freehand Brush.
  - **L900–L904:** Bengali translations for additional chart objects: Highlight, Text, Text level, Parallel channel, Long/Short position, Gann fan, Regression channel, Elliott wave, XABCD harmonic, Scale, Two-point line, Directional marker.
  - **L905–L906:** Bengali translations for extended price/trend lines (full-width, right-extended, both-way extended).
  - **L907–L914:** Bengali translations for advanced shapes and analysis tools: retracement/extension levels, two-point shapes, hand-drawn paths, chart labels, polyLine patterns, risk/reward boxes, Gann angle rays, linear regression bands, five-wave impulse, chart stickers, price/time ranges. Line 915 closes the Bengali block.
  - **L916:** Start of Chinese (zh) locale block.
  - **L917:** Chinese: '报价详情' (Quote Details), '账户错误' (Account Error).
  - **L918:** Chinese translation of the account resolution error message — instructs user to select an account and retry.
  - **L919:** Chinese: '订单已执行' (Order Executed), '您的订单已成功发送' (Order successfully transmitted).
  - **L920:** Chinese: PIP, '实时市场数据' (Live Market Data), '市场休市' (Market Closed).
  - **L921:** Chinese: '点 今日' (pts today), '昨收' (PREV), '日内区间' (Day Range), '立即交易' (Trade Now), '完整图表' (Full Chart).
  - **L922–L923:** Chinese: Contract Specification, Pricing & Fees, Instrument Profile, Trading Sessions.
  - **L924–L926:** Chinese: Contract Size, Min/Max Volume, Lot Step, Point, Tick Size/Value, Digits, Spread Mode, Current Spread, Stops Level — instrument contract specifications.
  - **L927–L929:** Chinese: Initial/Maintenance Margin, Swap Long/Short, Category, Sector, Calculation, Chart Mode, Base/Profit Currency.
  - **L930:** Chinese: units, lot.
  - **L931:** Chinese: Day of week names (Sunday through Saturday).
  - **L932–L933:** Chinese: Floating, By Bid, By Last, Crypto, Commodity, Major, Precious Metal, Digital Asset, Exchange — instrument category labels.
  - **L934:** Chinese: New Order, Order, Properties.
  - **L935:** Chinese: Simple/Advanced view mode toggle labels.
  - **L936–L938:** Chinese: Market Statistics — Bid/Ask high/low, Open/Close/Mid price, Points, Last Tick, Net Change.
  - **L939:** Chinese: Range Position, Session Statistics, Realtime.
  - **L940–L941:** Chinese: Market Overview, CURRENT, Market Sentiment, Range model, BUYERS, SELLERS.
  - **L942–L943:** Chinese: Objects, Fib levels, Elliott waves, XABCD ratios, Risk/reward, Style, chart objects.
  - **L944–L946:** Chinese: Levels, Selected level, Stroke, Labels, Wave pattern, Waves, Selected wave, Harmonic pattern, Leg ratios, Selected leg.
  - **L947–L948:** Chinese: Plan summary, Price levels, Position sizing, Preview, Opacity, Extend, Actions, Controls.
  - **L949–L953:** Chinese: Main chart, Add level, Delete selected level, Value, Label, Pattern, Width, Mode, No label, No target, Price label, Show price beside this level, Percent label, Show percent beside this level.
  - **L954–L955:** Chinese: "全部锁定" (Locked all), "全部隐藏" (Hidden all) with descriptive subtitles for preventing edits and hiding drawings.
  - **L956–L960:** Chinese: Add object, Add text, Add text level, "此图表上没有对象" (No objects on this chart), instructional text for placing new objects.
  - **L961–L968:** Chinese: Hidden, Locked, tap instruction, rename/lock/unlock, edit operations (Fib, Elliott, XABCD, risk/reward, style), price alert, duplicate/clone.
  - **L969–L972:** Chinese: Long, Short, Direction, Risk:reward, Reward/unit, Risk/unit, Risk/Reward amount, Position size, Account size, Risk %, Optional, Reset plan.
  - **L973–L974:** Chinese: Instructional text about chart measurement matching and entry/stop loss behavior.
  - **L975–L983:** Chinese: Line styles (Solid, Dashed, Dotted, None, Left, Right, Both), wave pivots with `{index}` placeholder, impulse patterns, triangle/combo patterns, degree impulse descriptions, corrective triangle, combination patterns.
  - **L984–L985:** Chinese: Harmonic patterns (Gartley, Bat, Butterfly, Crab), retracement/projection at B/C/D.
  - **L986–L990:** Chinese: Drawing tools (Trend line, Arrow, Horizontal line, Horizontal ray, Vertical line, Ray, Extended line, Fibonacci retracement/extension, Rectangle, Circle/Ellipse, Freehand Brush, Highlight, Text, Text level, Parallel channel).
  - **L991–L994:** Chinese: Position types, Gann fan, Regression channel, Elliott wave, XABCD harmonic, Scale, Two-point line, Directional marker.
  - **L995–L996:** Chinese: Extended price/trend line variants.
  - **L997–L1004:** Chinese: Analysis tool labels (retracement levels, shapes, paths, areas, labels, patterns, risk/reward boxes, Gann rays, regression bands, wave impulse, stickers, price/time ranges). Line 1005 closes the Chinese block.
  - **L1006:** Start of Japanese (ja) locale block.
  - **L1007–L1009:** Japanese: 価格詳細 (Quote Details), 口座エラー (Account Error), account resolution error, 注文約定 (Order Executed), order transmission confirmation.
  - **L1010–L1011:** Japanese: PIP, ライブ市場データ (Live Market Data), 市場クローズ (Market Closed), pt本日, 前日 (PREV), 日中レンジ (Day Range), 今すぐ取引 (Trade Now), フルチャート (Full Chart).
  - **L1012–L1019:** Japanese: Contract/instrument specs — 契約仕様, 価格と手数料, 銘柄プロフィール, 取引時間, 契約サイズ, 最小/最大数量, ロットステップ, ポイント, ティックサイズ/バリュー, 小数桁数, スプレッドモード, 現在のスプレッド, ストップレベル.
  - **L1017–L1019:** Japanese: 当初/維持証拠金 (Initial/Maintenance Margin), スワップ (Swap Long/Short), カテゴリー, セクター, 計算方式, チャートモード, 基軸/利益通貨.
  - **L1020–L1023:** Japanese: units, ロット (lot), day names, 変動 (Floating), Bid/最終価格基準 (By Bid/By Last), 暗号資産 (Crypto), コモディティ (Commodity), メジャー, 貴金属, デジタル資産, 取引所.
  - **L1024–L1030:** Japanese: 新規注文 (New Order), シンプル/詳細表示 (view modes), 市場統計 (Market Statistics), Bid/Ask高値/安値, 始値/終値/仲値, ポイント, 最終ティック, 純変動, レンジ内位置, セッション統計, リアルタイム, 市場概況, 現在値, 市場センチメント.
  - **L1031–L1033:** Japanese: レンジモデル, 買い方/売り方 (BUYERS/SELLERS), オブジェクト, フィボレベル, エリオット波動, XABCD比率, リスク/リワード, スタイル, チャートオブジェクト.
  - **L1034–L1038:** Japanese: レベル, 選択中のレベル, 線, ラベル, 波動パターン, 波, 選択中の波, ハーモニックパターン, レッグ比率, 選択中のレッグ, プラン概要, 価格レベル, ポポジションサイズ, プレビュー, 不透明度, 延長, アクション, コントロール.
  - **L1039–L1043:** Japanese: メインチャート, レベル追加/削除, 値, ラベル, パターン, 太さ, モード, ラベルなし, ターゲットなし, 価格ラベル, パーセントラベル.
  - **L1044–L1045:** Japanese: すべてロック (Locked all), すべて非表示 (Hidden all) with chart editing/drawing descriptions.
  - **L1046–L1050:** Japanese: オブジェクト/テキスト追加, テキストレベル追加, 水平価格レベルマーク, no objects message, placement instructions.
  - **L1051–L1058:** Japanese: 非表示, ロック中, tap instructions, rename/lock/unlock, edit operations, price alert, duplicate/clone, show/hide on chart.
  - **L1059–L1062:** Japanese: ロング, ショート, 方向, リスク:リワード, reward/risk per unit, risk/reward amount, position/account size, risk %, 任意 (Optional), プランリセット.
  - **L1063–L1064:** Japanese: Chart measurement matching instruction, entry/stop loss mirror behavior instruction.
  - **L1065–L1073:** Japanese: Line styles, wave pivots with `{index}`, impulse patterns (1-5, I-V, i-v), triangle/combo patterns, degree descriptions, corrective triangle, combination patterns.
  - **L1074–L1075:** Japanese: Harmonic patterns (ガートレー, バット, バタフライ, クラブ), retracement/projection at B/C/D points.
  - **L1076–L1080:** Japanese: Drawing tool names — トレンドライン, 矢印/マーカー, 水平線/レイ, 垂直線, 延長線, フィボナッチ retracement/extension, 長方形, 円/楕円, フリーハンドブラシ, ハイライト, テキスト, テキストレベル, 平行チャネル.
  - **L1081–L1082:** Japanese: ロング/ショートポジション, ギャンファン, 回帰チャネル, エリオット波動, XABCDハーモニック, 計測 (Scale).
  - **L1083–L1086:** Japanese: 2点ライン, 方向マーカー, 全幅の価格ライン, 右方向に延長した price/trend lines, 両方向に延長した trend line.
  - **L1087–L1094:** Japanese: Retraction levels, shapes, paths, areas, labels, patterns, risk/reward boxes, Gann angle rays, regression bands, five-wave impulse, chart stickers, price/time ranges. Line 1095 closes the Japanese block.
  - **L1096:** Start of Korean (ko) locale block.
  - **L1097:** Korean: 시세 상세 (Quote Details), 계좌 오류 (Account Error).
  - **L1098:** Korean: Account resolution error message — 앱이 로컬 상태에서 활성 거래 계좌를 확인하지 못했습니다.
  - **L1099:** Korean: 주문 체결 (Order Executed), 주문이 성공적으로 전송되었습니다. (order transmission confirmation). This is the last line of this slice; the Korean block continues beyond L1099.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure i18n translation dictionary with no network calls, API endpoints, or backend contracts.

- **Strengths:**
  - **Comprehensive domain coverage (L872–L1099):** Covers an extremely rich set of trading and charting terminology across 4 locales (Bengali, Chinese, Japanese, Korean), including specialized financial concepts like harmonic patterns, Elliott waves, and risk/reward boxes.
  - **Consistent key structure:** All locales use the same English source strings as keys, enabling systematic completeness checking and ensuring no locale is missing a translation key that other locales have.
  - **Dynamic placeholder support (e.g., L886, L976, L1066):** The `{index}` placeholder in wave pivot labels enables runtime interpolation for dynamic Elliott wave numbering.
  - **Multi-script locale blocks are well-delimited:** Clear block boundaries (`bn` ends L915, `zh` ends L1005, `ja` ends L1095, `ko` starts L1096) maintain structural integrity.

- **Issues, Bugs & Risks:**
  - **Inconsistent line break pattern for same logical keys across locales (L872–L914 vs L916–L1004 vs L1006–L1094):** The Bengali, Chinese, and Japanese blocks contain the same set of keys but the ordering is slightly different in some cases (e.g., Bengali L882 has `Risk %` before `Optional` while Chinese L972 has them in the same order but this is fragile). While functionally correct as JS object literals, this makes automated completeness validation harder if the key ordering drifts.
  - **Slice boundary truncation (L1099):** The Korean block is cut off mid-content at L1099, showing only 4 keys. Without seeing the complete Korean block, we cannot verify that the Korean locale has full parity with the other locales in terms of key coverage. The Korean translations at L1097–L1099 are correct so far, but the remaining ~178 lines of the file (L1100–L1277) presumably contain additional locales or the rest of the Korean block.
  - **No evidence of fallback chain configuration in this slice:** If a key is missing from one locale, the behavior depends on code outside this slice. The dictionary pattern relies on external fallback logic (e.g., falling back to English). This should be verified in the consuming i18n engine.
  - **Potential maintainability concern with ~230 lines of dense key-value data per locale:** As the number of locales grows, this file will become very large. A more modular approach (splitting by surface/sub-surface) could improve maintainability, though this may already be the pattern used elsewhere.
  - **L883/L973/L1063:** The instructional string about "0.05" tolerance is quite specific — if the tolerance value changes in the app, all translations would need updating. A parameterized approach could future-proof this.

- **Recommended Changes & Improvements:**
  - **Verify Korean block completeness (beyond this slice):** Ensure the Korean locale (starting L1096) contains all keys present in Bengali, Chinese, and Japanese blocks, especially the chart object types and harmonic patterns.
  - **Consider extracting the 0.05 tolerance into a shared constant:** Lines 883, 973, and 1063 contain a hardcoded tolerance value "0.05" in the source key string. If this changes, all locale entries must be updated in lockstep, creating a maintenance burden.
  - **Add automated key parity checking in CI:** Since multiple locales share the same key sets, a build-time or test-time check could automatically detect missing keys across locales.
  - **Document the locale loading/fallback order:** Ensure developers know the precedence chain (e.g., device locale → user-selected locale → English fallback) to avoid unexpected English fallbacks in production.


---
<!-- chunk:m09-c026 in=7388 out=9587 verified=true -->

## `src/i18n/surfaces/marketInfoSurface.ts` (Lines 1100–1277 of 1277)
- **Purpose:** This file is the final segment (lines 1100–1277) of a large internationalization (i18n) locale mapping file for market and chart-related UI strings in the RTX5 Mobile trading app. It contains translation key-value pairs for two locales: Korean (`ko`) and Indonesian (`id`), covering trading instrument specifications, chart objects, wave analysis patterns, harmonic patterns, risk/reward calculations, and drawing tools. This segment represents the tail end of the file, closing with the object literal termination.

- **Why We Use It:** This i18n pattern exists to support multilingual display of market data labels, chart annotations, Elliott Wave analysis terminology, Fibonacci levels, harmonic pattern names (Gartley, Bat, Butterfly, Crab), and drawing tool names across different language locales. The RTX5 app supports multiple locales to serve international traders. The callers are any UI component that renders chart-related text, instrument details, or trading analysis overlays. This abstraction prevents hardcoded English strings and enables locale switching at runtime.

- **Line-by-Line & Comment Walkthrough:**
  - **L1100:** Continuation of Korean locale entries. `'PIP'` stays as `'PIP'` (financial term retained), `'실시간 시장 데이터'` for live market data, `'장 마감'` for market closed, `'pt 오늘'` for points today, `PREV: '전일'` (previous day), `'일중 범위'` (day range), `'지금 거래'` (trade now), `'전체 차트'` (full chart). These are labels for market information display panels.
  - **L1101:** More Korean labels for instrument specs: `'계약 사양'` (contract specification), `'가격 및 수수료'` (pricing & fees). These appear in instrument detail views.
  - **L1102:** Korean translations for instrument profile sections: `'종목 프로필'` (instrument profile), `'거래 세션'` (trading sessions). Used in instrument information screens.
  - **L1103:** Contract specification labels: `'계약 크기'` (contract size), `'최소 거래량'` (min volume), `'최대 거래량'` (max volume). Core trading parameters display.
  - **L1104:** More specs: `'랏 단위'` (lot step), `Point: '포인트'`, `'틱 크기'` (tick size), `'틱 가치'` (tick value). These are standard contract specification fields.
  - **L1105:** `Digits: '소수 자릿수'` (decimal digits), `'스프레드 모드'` (spread mode), `'현재 스프레드'` (current spread), `'스탑 레벨'` (stops level). Pricing-related fields.
  - **L1106:** `'개시 증거금'` (initial margin), `'유지 증거금'` (maintenance margin). Margin calculation labels critical for trading.
  - **L1107:** `'스왑 롱'` (swap long), `'스왑 숏'` (swap short). Overnight swap rates display. `Category: '카테고리'`, `Sector: '섹터'` for instrument classification.
  - **L1108:** `'계산 방식'` (calculation), `'차트 모드'` (chart mode), `'기준 통화'` (base currency), `'수익 통화'` (profit currency). Configuration display fields.
  - **L1109:** `units: '단위'`, `lot: '랏'`. Units of measurement labels.
  - **L1110:** Days of week in Korean: `Sunday: '일요일'` through `Saturday: '토요일'`. Used in trading session day selectors.
  - **L1111:** `'변동'` (floating), `'Bid 기준'` (by bid), `'최종가 기준'` (by last), `Crypto: '암호화폐'`, `Commodity: '원자재'`. Market data display modes and instrument categories.
  - **L1112:** `'메이저'` (major), `'귀금속'` (precious metal), `'디지털 자산'` (digital asset), `Exchange: '거래소'`. Instrument type classifications.
  - **L1113:** `'신규 주문'` (new order), `Order: '주문'`, `Properties: '속성'`. Order management labels.
  - **L1114:** `'간단 보기 모드'` (simple view mode), `'고급 보기 모드'` (advanced view mode). Chart view mode toggle labels.
  - **L1115:** `'시장 통계'` (market statistics), `'Bid 고가'` (bid high), `'Bid 저가'` (bid low). Statistics display labels.
  - **L1116:** `'Ask 고가'` (ask high), `'Ask 저가'` (ask low), `'시가'` (open price), `'종가'` (close price). OHLC data labels.
  - **L1117:** `'중간가'` (mid price), `Points: '포인트'`, `'마지막 틱'` (last tick), `'순변동'` (net change). Market data fields.
  - **L1118:** `'범위 내 위치'` (range position), `'세션 통계'` (session statistics), `Realtime: '실시간'`. Session analytics labels.
  - **L1119:** `'시장 개요'` (market overview), `CURRENT: '현재'`, `'시장 심리'` (market sentiment). Market overview panel labels.
  - **L1120:** `'범위 모델'` (range model), `BUYERS: '매수자'`, `SELLERS: '매도자'`. Sentiment analysis labels showing buy/sell pressure.
  - **L1121:** `Objects: '개체'`, `'피보 레벨'` (Fib levels), `'엘리엇 파동'` (Elliott waves), `'XABCD 비율'` (XABCD ratios). Technical analysis overlay labels.
  - **L1122:** `'리스크 / 보상'` (risk/reward), `Style: '스타일'`, `'차트 개체'` (chart objects). Drawing object style labels.
  - **L1123:** `Levels: '레벨'`, `'선택한 레벨'` (selected level), `Stroke: '선'`, `Labels: '라벨'`. Level editing panel labels.
  - **L1124:** `'파동 패턴'` (wave pattern), `Waves: '파동'`, `'선택한 파동'` (selected wave). Elliott Wave editing labels.
  - **L1125:** `'하모닉 패턴'` (harmonic pattern), `'레그 비율'` (leg ratios), `'선택한 레그'` (selected leg). Harmonic pattern editing labels.
  - **L1126:** `'플랜 요약'` (plan summary), `'가격 레벨'` (price levels), `'포지션 크기'` (position sizing). Trading plan labels.
  - **L1127:** `Preview: '미리보기'`, `Opacity: '불투명도'`, `Extend: '연장'`, `Actions: '작업'`, `Controls: '컨트롤'`. Drawing tool control panel labels.
  - **L1128:** `'메인 차트'` (main chart), `'레벨 추가'` (add level), `'선택한 레벨 삭제'` (delete selected level). Chart management action labels.
  - **L1129:** `Value: '값'`, `Label: '라벨'`, `Pattern: '패턴'`, `Width: '두께'`, `Mode: '모드'`. Property field labels for drawing objects.
  - **L1130:** `'라벨 없음'` (no label), `'목표 없음'` (no target), `'가격 라벨'` (price label). Label type options.
  - **L1131:** `'이 레벨 옆에 가격 표시'` (show price beside this level), `'퍼센트 라벨'` (percent label). Label display options.
  - **L1132:** `'이 레벨 옆에 퍼센트 표시'` (show percent beside this level). Percent label display option description.
  - **L1133:** `'전체 잠금'` (locked all), `'차트에서 개체 편집 방지'` (prevent object edits on the chart). Chart lock controls.
  - **L1134:** `'전체 숨김'` (hidden all), `'차트의 모든 그리기 숨기기'` (hide every drawing on the chart). Chart hide controls.
  - **L1135:** `'개체 추가'` (add object), `'추세선, 피보 영역, 강조 등'` (trend line, fib zone, highlight and more). Add object menu labels.
  - **L1136:** `'텍스트 추가'` (add text), `'차트에 텍스트 라벨 배치'` (place a text label on the chart). Text tool labels.
  - **L1137:** `'텍스트 레벨 추가'` (add text level), `'수평 가격 레벨 표시'` (mark a horizontal price level). Text level creation labels.
  - **L1138:** `'이 차트에 개체가 없습니다'` (no objects on this chart). Empty state message for chart objects.
  - **L1139:** `'개체 추가 또는 텍스트 추가를 사용해 새 차트 개체를 배치하세요.'` (use add object or add text to place a new chart object). Empty state helper text.
  - **L1140:** `Hidden: '숨김'`, `Locked: '잠김'`. Object status labels.
  - **L1141:** `'개체 행을 탭하여 이름 변경, 잠금, 복제, 숨김 또는 삭제할 수 있습니다.'` (tap an object row for rename, lock, clone, hide, or delete). Contextual help text for object management.
  - **L1142:** `Object: '개체'`, `'개체 이름 변경'` (rename object), `'차트 개체'` (chart object), `'개체 이름'` (object name). Object editing labels.
  - **L1143:** `Rename: '이름 변경'`, `'개체 잠금 해제'` (unlock object), `'개체 잠금'` (lock object). Lock/unlock action labels.
  - **L1144:** `'피보나치 레벨 편집'` (edit fibonacci levels), `'엘리엇 파동 편집'` (edit elliott waves). Technical analysis editing labels.
  - **L1145:** `'XABCD 비율 편집'` (edit XABCD ratios), `'리스크 / 보상 편집'` (edit risk/reward), `'스타일 편집'` (edit style). Pattern editing action labels.
  - **L1146:** `'가격 알림 만들기'` (create price alert), `'복제 / 클론'` (duplicate/clone). Alert and duplication action labels.
  - **L1147:** `'차트에 표시'` (show on chart), `'차트에서 숨기기'` (hide on chart), `'하나 더 추가:'` (add another), `Delete: '삭제'`. Visibility and deletion controls.
  - **L1148:** `Long: '롱'`, `Short: '숏'`, `Direction: '방향'`, `'리스크 : 보상'` (risk:reward). Direction and risk/reward labels for position planning.
  - **L1149:** `'보상 / 단위'` (reward/unit), `'리스크 / 단위'` (risk/unit), `'리스크 금액'` (risk amount). Per-unit financial calculations.
  - **L1150:** `'보상 금액'` (reward amount), `'포지션 크기'` (position size), `'계좌 규모'` (account size). Position sizing calculation labels.
  - **L1151:** `'리스크 %'` (risk %), `Optional: '선택 사항'`, `'플랜 초기화'` (reset plan). Plan management labels.
  - **L1152:** `'차트는 측정값 / 목표를 표시합니다. 0.05 이내로 일치하면 라벨이 녹색으로 바뀝니다'` (chart shows measured/target; label turns green when they match within 0.05). Validation feedback text with tolerance specification.
  - **L1153:** `'진입가와 이익 실현은 차트의 그리기를 이동시킵니다. 손절매는 설정 전까지 1:1 미러로 유지됩니다'` (entry and take profit move the drawing; stop loss defaults to 1:1 mirror until set). Drawing behavior explanation.
  - **L1154:** Line styles: `Solid: '실선'`, `Dashed: '파선'`, `Dotted: '점선'`, `None: '없음'`, `Left: '왼쪽'`, `Right: '오른쪽'`, `Both: '양방향'`. Drawing style and extension options.
  - **L1155:** `'시작 피벗'` (origin pivot), `'Wave {index} pivot': '{index}번 파동 피벗'`. Wave pivot labels with interpolation placeholder.
  - **L1156:** `'임펄스 1-5'` (Impulse 1-5), `'임펄스 I-V'` (Impulse I-V), `'임펄스 i-v'` (Impulse i-v). Elliott Wave impulse numbering conventions at different degrees.
  - **L1157:** `'삼각형 A-E'` (Triangle A-E), `'콤비네이션 W-Z'` (Combo W-Z). Wave pattern labels for corrective and combination patterns.
  - **L1158:** `'마이너 등급 임펄스 (1 2 3 4 5)'` (minor degree impulse). Minor wave degree label.
  - **L1159:** `'사이클 등급 임펄스 (I II III IV V)'` (cycle degree impulse). Cycle degree wave label.
  - **L1160:** `'미닛 등급 임펄스 (i ii iii iv v)'` (minute degree impulse). Minute degree wave label.
  - **L1161:** `'조정 삼각형 (A B C D E)'` (corrective triangle). Corrective pattern label.
  - **L1162:** `'이중/삼중 콤비네이션 (W X Y X Z)'` (double/triple combination). Combination pattern label.
  - **L1163:** Harmonic pattern names: `Gartley: '가틀리'`, `Bat: '배트'`, `Butterfly: '버터플라이'`, `Crab: '크랩'`. Standard harmonic pattern names in Korean.
  - **L1164:** `'B 지점 되돌림'` (retracement at B), `'C 지점 되돌림'` (retracement at C), `'D 지점 프로젝션'` (projection at D). Harmonic pattern point labels.
  - **L1165:** Drawing tools: `'추세선'` (trend line), `'화살표 / 마커'` (arrow/marker), `'수평선'` (horizontal line). Basic drawing tool names.
  - **L1166:** `'수평 레이'` (horizontal ray), `'수직선'` (vertical line), `Ray: '레이'`, `'연장선'` (extended line). Ray and extended line tool names.
  - **L1167:** `'피보나치 되돌림'` (Fibonacci retracement), `'피보나치 확장'` (Fibonacci extension). Fibonacci tool names.
  - **L1168:** `Rectangle: '직사각형'`, `'원 / 타원'` (circle/ellipse), `'자유 브러시'` (freehand brush). Shape tool names.
  - **L1169:** `Highlight: '강조'`, `Text: '텍스트'`, `'텍스트 레벨'` (text level), `'평행 채널'` (parallel channel). Text and channel tool names.
  - **L1170:** `'롱 포지션'` (long position), `'숏 포지션'` (short position), `'갠 팬'` (Gann fan). Position direction tools and Gann fan label.
  - **L1171:** `'회귀 채널'` (regression channel), `'엘리엇 파동'` (Elliott wave), `'XABCD 하모닉'` (XABCD harmonic), `Scale: '측정'`. Advanced analysis tool names.
  - **L1172:** `'두 점 선'` (two-point line), `'방향 마커'` (directional marker). Additional drawing tool names.
  - **L1173:** `'전체 너비 가격선'` (full-width price line), `'오른쪽으로 연장된 가격선'` (right-extended price line). Price line variants.
  - **L1174:** `'전체 높이 시간 마커'` (full-height time marker), `'오른쪽으로 연장된 추세선'` (right-extended trend line). Time markers and trend line variants.
  - **L1175:** `'양방향으로 연장된 추세선'` (both-way extended trend line). Bidirectional extended trend line label.
  - **L1176:** `'0-1 되돌림 레벨'` (0-1 retracement levels), `'100% 초과 확장 레벨'` (extension levels beyond 100%). Retracement and extension level type labels.
  - **L1177:** `'두 점 도형'` (two-point shape), `'두 점 타원 도형'` (two-point oval shape). Shape type labels.
  - **L1178:** `'손으로 그린 경로'` (hand-drawn path), `'표시 영역'` (marked area), `'차트 라벨'` (chart label). Drawing type labels.
  - **L1179:** `'텍스트 가격 레벨'` (text price level), `'폴리라인 패턴'` (polyline pattern). Text price and polyline type labels.
  - **L1180:** `'세 점 채널'` (three-point channel), `'리스크 / 보상 박스'` (risk/reward box). Channel and risk box type labels.
  - **L1181:** `'숏 리스크 / 보상 박스'` (short risk/reward box), `'세 점 포크'` (three-point fork). Short variant and fork type labels.
  - **L1182:** `'갠 각도 레이'` (Gann angle rays), `'선형 회귀 밴드'` (linear regression bands). Advanced analysis type labels.
  - **L1183:** `'5파 임펄스'` (five-wave impulse), `'차트 스티커'` (chart sticker), `'가격 / 시간 범위'` (price/time range). Final type labels for chart objects.
  - **L1184:** `},` — Closes the Korean (`ko`) locale object literal.
  - **L1185:** `id: {` — Opens the Indonesian (`id`) locale object. Indonesian translations begin here, mirroring the same key structure as the Korean locale above.
  - **L1186:** `'Quote Details': 'Detail Kuotasi'`, `'Account Error': 'Kesalahan Akun'`. Note: "Kuotasi" appears to be a misspelling of "Kotasi" ( quotation in Indonesian). This is a potential i18n bug.
  - **L1187:** `'The app could not resolve the active trading account from local state...'`: Indonesian translation of error message about account resolution failure. Provides actionable guidance.
  - **L1188:** `'Order Executed': 'Order Dieksekusi'`, `'Your order was successfully transmitted.': 'Order Anda berhasil dikirim.'`. Order confirmation messages in Indonesian.
  - **L1189:** `PIP: 'PIP'` (retained as-is), `'Live Market Data': 'Data Pasar Langsung'`, `'Market Closed': 'Pasar Tutup'`. Market data labels in Indonesian.
  - **L1190:** `PREV: 'SEBEL.'`, `'Rentang Harian'` (day range), `'Trading Sekarang'` (trade now), `'Grafik Penuh'` (full chart). Navigation/action labels.
  - **L1191:** `'Spesifikasi Kontrak'` (contract specification), `'Harga & Biaya'` (pricing & fees). Specification section labels.
  - **L1192:** `'Profil Instrumen'` (instrument profile), `'Sesi Trading'` (trading sessions). Profile section labels.
  - **L1193:** `'Ukuran Kontrak'` (contract size), `'Volume Minimum'` (min volume), `'Volume Maksimum'` (max volume). Contract parameter labels.
  - **L1194:** `'Langkah Lot'` (lot step), `Point: 'Poin'`, `'Ukuran Tick'` (tick size), `'Nilai Tick'` (tick value). More contract specs.
  - **L1195:** `'Digit Desimal'` (decimal digits), `'Mode Spread'` (spread mode), `'Spread Saat Ini'` (current spread), `'Level Stop'` (stops level). Spread and stop labels.
  - **L1196:** `'Margin Awal'` (initial margin), `'Margin Pemeliharaan'` (maintenance margin). Margin labels.
  - **L1197:** `Swap Long: 'Swap Long'`, `Swap Short: 'Swap Short'` — Note: These swap terms are retained in English in the Indonesian locale, which may be intentional for financial terminology consistency but could confuse Indonesian-only users.
  - **L1198:** `Category: 'Kategori'`, `Sector: 'Sektor'`. Classification labels.
  - **L1199:** `'Perhitungan'` (calculation), `'Mode Grafik'` (chart mode), `'Mata Uang Dasar'` (base currency), `'Mata Uang Profit'` (profit currency). Configuration labels.
  - **L1200:** `units: 'unit'`, `lot: 'lot'`. Unit labels retained in recognizable form.
  - **L1201:** Days of week in Indonesian: `Sunday: 'Minggu'`, `Monday: 'Senin'`, `Tuesday: 'Selasa'`, `Wednesday: 'Rabu'`, `Thursday: 'Kamis'`, `Friday: 'Jumat'`, `Saturday: 'Sabtu'`. Standard Indonesian day names.
  - **L1202:** `Floating: 'Mengambang'`, `'Berdasarkan Bid'` (by bid), `'Berdasarkan harga terakhir'` (by last), `Crypto: 'Kripto'`, `Comoditas: 'Komoditas'` (commodities). Market data mode labels.
  - **L1203:** `Major: 'Mayor'`, `'Logam Mulia'` (precious metal), `'Aset Digital'` (digital asset), `Exchange: 'Bursa'`. Instrument type labels.
  - **L1204:** `'Order baru'` (new order), `Order: 'Order'`, `Properties: 'Properti'`. Order management labels.
  - **L1205:** `'Mode tampilan sederhana'` (simple view mode), `'Mode tampilan lanjutan'` (advanced view mode). View mode toggle labels.
  - **L1206:** `'Statistik Pasar'` (market statistics), `'Bid tertinggi'` (bid high), `'Bid terendah'` (bid low). Statistics labels.
  - **L1207:** `'Ask tertinggi'` (ask high), `'Ask terendah'` (ask low), `'Harga pembukaan'` (open price), `'Harga penutupan'` (close price). OHLC labels.
  - **L1208:** `'Harga tengah'` (mid price), `Points: 'Poin'`, `'Tick Terakhir'` (last tick), `'Perubahan Bersih'` (net change). Market data labels.
  - **L1209:** `'Posisi dalam Rentang'` (range position), `'Statistik Sesi'` (session statistics), `Realtime: 'Waktu nyata'`. Session analytics labels.
  - **L1210:** `'Ikhtisar Pasar'` (market overview), `CURRENT: 'SAAT INI'`, `'Sentimen Pasar'` (market sentiment). Market overview labels.
  - **L1211:** `'Model rentang'` (range model), `BUYERS: 'PEMBELI'`, `SELLERS: 'PENJUAL'`. Sentiment labels.
  - **L1212:** `Objects: 'Objek'`, `'Level Fib'` (Fib levels), `'Gelombang Elliott'` (Elliott waves), `'Rasio XABCD'` (XABCD ratios). Technical analysis labels.
  - **L1213:** `'Risiko / imbalan'` (risk/reward), `Style: 'Gaya'`, `'objek grafik'` (chart objects). Style labels.
  - **L1214:** `Levels: 'Level'`, `'Level terpilih'` (selected level), `Stroke: 'Garis'`, `Labels: 'Label'`. Level editing labels.
  - **L1215:** `'Pola gelombang'` (wave pattern), `Waves: 'Gelombang'`, `'Gelombang terpilih'` (selected wave). Wave editing labels.
  - **L1216:** `'Pola harmonik'` (harmonic pattern), `'Rasio kaki'` (leg ratios), `'Kaki terpilih'` (selected leg). Harmonic editing labels.
  - **L1217:** `'Ringkasan rencana'` (plan summary), `'Level harga'` (price levels), `'Ukuran posisi'` (position sizing). Plan labels.
  - **L1218:** `Preview: 'Pratinjau'`, `Opacity: 'Opasitas'`, `Extend: 'Perpanjang'`, `Actions: 'Tindakan'`, `Controls: 'Kontrol'`. Control panel labels.
  - **L1219:** `'Grafik utama'` (main chart), `'Tambah level'` (add level), `'Hapus level terpilih'` (delete selected level). Chart management labels.
  - **L1220:** `Value: 'Nilai'`, `Label: 'Label'`, `Pattern: 'Pola'`, `Width: 'Ketebalan'`, `Mode: 'Mode'`. Property field labels.
  - **L1221:** `'Tanpa label'` (no label), `'Tanpa target'` (no target), `'Label harga'` (price label). Label type options.
  - **L1222:** `'Tampilkan harga di samping level ini'` (show price beside this level), `'Label persentase'` (percent label). Display options.
  - **L1223:** `'Tampilkan persentase di samping level ini'` (show percent beside this level). Percent display option.
  - **L1224:** `'Kunci semua'` (locked all), `'Cegah pengeditan objek pada grafik'` (prevent object edits on chart). Lock controls.
  - **L1225:** `'Sembunyikan semua'` (hidden all), `'Sembunyikan semua gambar pada grafik'` (hide every drawing). Hide controls.
  - **L1226:** `'Tambah objek'` (add object), `'Garis tren, zona fib, sorotan, dan lainnya'` (trend line, fib zone, highlight and more). Add object menu.
  - **L1227:** `'Tambah teks'` (add text), `'Letakkan label teks pada grafik'` (place text label on chart). Text tool labels.
  - **L1228:** `'Tambah level teks'` (add text level), `'Tandai level harga horizontal'` (mark horizontal price level). Text level labels.
  - **L1229:** `'Tidak ada objek pada grafik ini'` (no objects on this chart). Empty state message.
  - **L1230:** `'Gunakan Tambah objek atau Tambah teks untuk menempatkan objek grafik baru.'` (use add object or add text to place new chart object). Empty state helper.
  - **L1231:** `Hidden: 'Tersembunyi'`, `Locked: 'Terkunci'`. Status labels.
  - **L1232:** `'Ketuk baris objek untuk mengganti nama, mengunci, menggandakan, menyembunyikan, atau menghapus.'` (tap object row for rename, lock, clone, hide, or delete). Contextual help text.
  - **L1233:** `Object: 'Objek'`, `'Ganti nama objek'` (rename object), `'Objek grafik'` (chart object), `'Nama objek'` (object name). Object editing labels.
  - **L1234:** `Rename: 'Ganti nama'`, `'Buka kunci objek'` (unlock object), `'Kunci objek'` (lock object). Action labels.
  - **L1235:** `'Edit level Fibonacci'` (edit fibonacci levels), `'Edit gelombang Elliott'` (edit elliott waves). Technical editing labels.
  - **L1236:** `'Edit rasio XABCD'` (edit XABCD ratios), `'Edit risiko / imbalan'` (edit risk/reward), `'Edit gaya'` (edit style). Pattern editing labels.
  - **L1237:** `'Buat notifikasi harga'` (create price alert), `'Duplikat / klon'` (duplicate/clone). Alert and duplication labels.
  - **L1238:** `'Tampilkan di grafik'` (show on chart), `'Sembunyikan di grafik'` (hide on chart), `'Tambah satu lagi:'` (add another), `Delete: 'Hapus'`. Visibility controls.
  - **L1239:** `Long: 'Long'`, `Short: 'Short'` — These are retained in English in the Indonesian locale. `Direction: 'Arah'`, `'Risiko : imbalan'` (risk:reward). Direction labels.
  - **L1240:** `'Imbalan / unit'` (reward/unit), `'Risiko / unit'` (risk/unit), `'Jumlah risiko'` (risk amount). Financial calculation labels.
  - **L1241:** `'Jumlah imbalan'` (reward amount), `'Ukuran posisi'` (position size), `'Ukuran akun'` (account size). Sizing labels.
  - **L1242:** `'Risiko %'` (risk %), `Optional: 'Opsional'`, `'Atur ulang rencana'` (reset plan). Plan management labels.
  - **L1243:** `'Grafik menampilkan terukur / target; label berubah hijau saat cocok dalam 0.05'` (chart shows measured/target; label turns green when they match within 0.05). Validation feedback text.
  - **L1244:** `'Entry dan take profit memindahkan gambar pada grafik; stop loss tetap cermin 1:1 sampai diatur'` (entry and take profit move drawing; stop loss defaults to 1:1 mirror until set). Behavior explanation. Note: trading terms like "entry", "take profit", "stop loss" are kept in English, following common Indonesian trading terminology conventions.
  - **L1245:** Line styles: `Solid: 'Padat'`, `Dashed: 'Putus-putus'`, `Dotted: 'Titik-titik'`, `None: 'Tidak ada'`, `Left: 'Kiri'`, `Right: 'Kanan'`, `Both: 'Keduanya'`. Drawing style options.
  - **L1246:** `'Pivot asal'` (origin pivot), `'Pivot gelombang {index}'` (Wave {index} pivot). Pivot labels with interpolation placeholder — correctly preserving the `{index}` template variable.
  - **L1247:** `'Impuls 1-5'`, `'Impuls I-V'`, `'Impuls i-v'`. Elliott wave impulse labels at different degrees.
  - **L1248:** `'Segitiga A-E'` (Triangle A-E), `'Kombinasi W-Z'` (Combo W-Z). Pattern labels.
  - **L1249:** `'Impuls derajat minor (1 2 3 4 5)'` (minor degree impulse). Minor degree label.
  - **L1250:** `'Impuls derajat siklus (I II III IV V)'` (cycle degree impulse). Cycle degree label.
  - **L1251:** `'Impuls derajat menit (i ii iii iv v)'` (minute degree impulse). Minute degree label.
  - **L1252:** `'Segitiga korektif (A B C D E)'` (corrective triangle). Corrective pattern label.
  - **L1253:** `'Kombinasi ganda/tripel (W X Y X Z)'` (double/triple combination). Combination pattern label.
  - **L1254:** `Gartley: 'Gartley'`, `Bat: 'Kelelawar'`, `Butterfly: 'Kupu-kupu'`, `Crab: 'Kepiting'`. Harmonic pattern names — "Gartley" kept in English (proper name), others translated to common Indonesian animal names.
  - **L1255:** `'Retracement di B'`, `'Retracement di C'`, `'Proyeksi di D'`. Harmonic point labels — "Retracement" kept in English as technical term.
  - **L1256:** `'Garis tren'` (trend line), `'Panah / Penanda'` (arrow/marker), `'Garis horizontal'` (horizontal line). Drawing tool names.
  - **L1257:** `'Sinar horizontal'` (horizontal ray), `'Garis vertikal'` (vertical line), `Ray: 'Sinar'`, `'Garis diperpanjang'` (extended line). Ray/line tool names.
  - **L1258:** `'Fibonacci retracement'` (kept in English), `'Ekstensi Fibonacci'` (Fibonacci extension). Fibonacci tool names — "retracement" kept in English following common financial terminology practice.
  - **L1259:** `Rectangle: 'Persegi panjang'`, `'Lingkaran / Elips'` (circle/ellipse), `'Kuas bebas'` (freehand brush). Shape tool names.
  - **L1260:** `Highlight: 'Sorotan'`, `Text: 'Teks'`, `'Level teks'` (text level), `'Kanal paralel'` (parallel channel). Text and channel tool names.
  - **L1261:** `'Posisi long'` (long position), `'Posisi short'` (short position), `'Kipas Gann'` (Gann fan). Position and fan tool labels — "long"/"short" kept in English per trading convention.
  - **L1262:** `'Kanal regresi'` (regression channel), `'Gelombang Elliott'` (Elliott wave), `'Harmonik XABCD'` (XABCD harmonic), `Scale: 'Skala'`. Advanced tool labels.
  - **L1263:** `'Garis dua titik'` (two-point line), `'Penanda arah'` (directional marker). Drawing type labels.
  - **L1264:** `'Garis harga selebar penuh'` (full-width price line), `'Garis harga diperpanjang ke kanan'` (right-extended price line). Price line variants.
  - **L1265:** `'Penanda waktu setinggi penuh'` (full-height time marker), `'Garis tren diperpanjang ke kanan'` (right-extended trend line). Time markers and trend lines.
  - **L1266:** `'Garis tren diperpanjang dua arah'` (both-way extended trend line). Bidirectional extended line.
  - **L1267:** `'Level retracement 0-1'` (0-1 retracement levels), `'Level ekstensi di atas 100%'` (extension levels beyond 100%). Level type labels.
  - **L1268:** `'Bentuk dua titik'` (two-point shape), `'Bentuk oval dua titik'` (two-point oval shape). Shape type labels.
  - **L1269:** `'Jalur gambar tangan'` (hand-drawn path), `'Area bertanda'` (marked area), `'Label grafik'` (chart label). Drawing type labels.
  - **L1270:** `'Level harga dengan teks'` (text price level), `'Pola polyline'` (polyline pattern). Type labels.
  - **L1271:** `'Kanal tiga titik'` (three-point channel), `'Kotak risiko / imbalan'` (risk/reward box). Channel and risk box labels.
  - **L1272:** `'Kotak risiko / imbalan short'` (short risk/reward box), `'Garpu tiga titik'` (three-point fork). Fork and short variant labels.
  - **L1273:** `'Sinar sudut Gann'` (Gann angle rays), `'Pita regresi linear'` (linear regression bands). Advanced analysis labels.
  - **L1274:** `'Impuls lima gelombang'` (five-wave impulse), `'Stiker grafik'` (chart sticker), `'Rentang harga / waktu'` (price/time range). Final type labels.
  - **L1275:** `},` — Closes the Indonesian (`id`) locale object.
  - **L1276:** `};` — Closes the entire file's export object. This is the final line of the source file.
  - **L1277:** Empty line at end of file (trailing newline).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure i18n string mapping file with no network calls, API endpoints, or protocol definitions.

- **Strengths:**
  - **L1100–L1184:** Comprehensive coverage of chart object type labels in Korean, including specialized technical analysis terms (Fibonacci, Elliott Wave, XABCD harmonic patterns) that require precise domain-specific translations.
  - **L1185–L1275:** Parallel structure between Korean and Indonesian locale objects ensures consistency across languages — same keys, different values.
  - **L1246:** Correctly preserves the `{index}` interpolation placeholder in the Indonesian translation (`'Pivot gelombang {index}'`), which is essential for runtime string formatting.
  - **L1244:** Thoughtful handling of trading terminology — common English terms like "entry", "take profit", "stop loss" are kept in English within Indonesian translations, following industry convention in Southeast Asian trading communities.
  - **L1184/L1275:** Clean object boundary management with proper comma separation between locale blocks.

- **Issues, Bugs & Risks:**
  - **L1186:** The Indonesian translation `'Detail Kuotasi'` for "Quote Details" appears to contain a misspelling. The correct Indonesian word for "quotation" is "Kotasi" (with a 't'), not "Kuotasi" (with a 't' but different vowel pattern). This could confuse Indonesian users. Likely should be `'Detail Kotasi'`.
  - **L1197:** `Swap Long: 'Swap Long'` and `Swap Short: 'Swap Short'` are kept entirely in English in the Indonesian locale. While this follows convention for some terms, it may be inconsistent with other Indonesian financial translations that use localized terms. No Indonesian equivalent is provided.
  - **L1239:** `Long: 'Long'`, `Short: 'Short'` — same concern as L1197, English terms retained without Indonesian localization. In Indonesian trading communities this is generally acceptable, but could be made explicit.
  - **L1258:** `'Fibonacci retracement'` is kept in English in Indonesian locale. While Fibonacci terminology is internationally standardized, mixing English with Indonesian could be confusing. The Korean locale (L1167) uses `'피보나치 되돌림'` which is a transliteration.
  - **General structural concern:** The file is very large (1277 lines total) and this segment alone covers 178 lines of pure key-value mappings. Maintenance burden is high as new chart object types or locales are added. There is no evidence of deduplication or shared base translation strategy between locales.

- **Recommended Changes & Improvements:**
  1. **L1186:** Fix the Indonesian misspelling: Change `'Detail Kuotasi'` to `'Detail Kotasi'` (or verify with a native Indonesian speaker/reviewer whether "Kuotasi" is intentionally used as a loanword variant).
  2. **Consider L1197/L1239:** Add parenthetical Indonesian translations for retained English financial terms, e.g., `'Swap Long' → 'Swap (Beli)'` and `'Long' → 'Long (Beli)'` for beginner accessibility.
  3. **File size management:** Consider splitting this i18n file into smaller domain-specific files (e.g., `marketStatsSurface.ts`, `chartObjectsSurface.ts`, `technicalAnalysisSurface.ts`) to improve maintainability and enable lazy loading.
  4. **Add automated validation:** Implement a CI check that validates all locales have identical key sets, preventing missing translations when new chart object types are added.
  5. **L1246:** Verify that the `{index}` placeholder works correctly with the i18n library's interpolation engine in the Indonesian locale context, as RTL/LTR direction handling may differ.


---
<!-- chunk:m09-c027 in=4815 out=2516 verified=true -->

## `src/i18n/surfaces/otaSurface.ts` (Lines 1–209 of 209)

- **Purpose:** This file provides all translation strings for the OTA (Over-the-Air) update notification modal across 15 languages. It covers user-facing messages displayed during the app update lifecycle: availability prompts, installation progress, failure recovery, retry actions, and a deferral ("Later") option. These strings are merged into the master i18n dictionary by `src/i18n/translations.ts` and consumed by the OTA update popup component.

- **Why We Use It:** This surface file isolates OTA-specific translation keys from the rest of the application's i18n dictionary, following the "surface" pattern used throughout the codebase. This modular approach allows each UI surface (modal, toast, settings panel, etc.) to own its translations independently, making the translation system scalable and maintainable across 15 supported languages. The OTA update flow is a critical user touchpoint — users must be able to understand update prompts in their native language to maintain app security and functionality.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–8:** File header comment block. Lines 1–2 identify the file path (`src/i18n/surfaces/otaSurface.ts`). Lines 4–7 explain in plain English that this file contains translation strings for the OTA app update popup modal, covering messages like "Update available," "Installing update," and retry text. Line 7 notes that these strings are merged into the main dictionary by `src/i18n/translations.ts`, establishing the composition pattern. Line 8 closes the comment block.
  
  - **L10:** Imports the `LanguageCode` type from `../../state/userPreferences`. This type is used to key the outer record, ensuring compile-time enforcement that only valid language codes are used as keys. The relative path (`../../state/userPreferences`) places the type definition two directories up in the state management layer.
  
  - **L12:** Exports the `otaSurface` constant with a TypeScript type annotation of `Record<LanguageCode, Record<string, string>>`. This means the outer object is keyed by `LanguageCode` enum values, and each inner object maps English key strings to their localized translations. The `export` makes it consumable by the master translations file.
  
  - **L13–25:** **English (`"en"`) translation block.** Lines 14–15 define "Update available" and "Update failed" — the header messages shown in the OTA modal. Line 16 provides "Retry install" for the retry button label. Line 17 gives "Install latest version" as a button label. Line 18 is a longer instructional string "Install the latest version to get the newest app update." Line 19 provides the connection error message "Please check your internet connection and try again." Lines 20–22 cover in-progress states: "Finishing update," "Installing update," and "Installing..." (ellipsed variant). Line 23 defines "Later" for the deferral button. Line 24 provides the download failure message "The update was not downloaded. Please try again." Line 25 closes the English block. All English values are identity mappings (key equals value), which is a common i18n pattern.
  
  - **L26–38:** **Spanish (`"es"`) translation block.** All 11 translation keys have proper Spanish equivalents, including formal "usted" register in lines 31–32 ("Instala la última versión para actualizar la aplicación" / "Comprueba tu conexión a internet e inténtalo de nuevo"). Note that line 32 uses informal "tú" form with "Comprueba," while the rest may mix registers — this is a minor inconsistency but acceptable for a consumer app.
  
  - **L39–51:** **Portuguese (`"pt"`) translation block.** All 11 keys translated. Uses Brazilian Portuguese conventions ("Tentativas," "Conexão com a internet"). Line 50 closes the block with the download failure message.
  
  - **L52–64:** **French (`"fr"`) translation block.** All 11 keys translated with proper French formal register ("Vous"). Line 55 uses a typographic apostrophe (`'`) in "Réessayer l'installation" rather than ASCII apostrophe, which is correct for French typography. Line 63 uses the same typographic apostrophe in "n'a pas été téléchargée."
  
  - **L65–77:** **German (`"de"`) translation block.** All 11 keys translated. Uses formal "Sie" register consistently ("Installieren Sie," "Prüfen Sie"). Line 74 appends ellipsis to "Installation läuft..." which is correct German convention for in-progress states.
  
  - **L78–90:** **Italian (`"it"`) translation block.** All 11 keys translated. Uses informal "tu" register consistently ("Riprova," "Controlla"). Line 82 uses typographic apostrophe in "l'ultima versione." Line 83 similarly uses typographic apostrophe.
  
  - **L91–103:** **Russian (`"ru"`) translation block.** All 11 keys translated into Cyrillic. Uses formal register ("Установите," "Проверьте"). Translation quality appears solid with proper technical terminology ("обновление," "установка").
  
  - **L104–116:** **Turkish (`"tr"`) translation block.** All 11 keys translated. Uses formal "Sie" equivalent register ("Yükleyin," "kontrol edip"). Lines are complete and contextually accurate for OTA update terminology.
  
  - **L117–129:** **Arabic (`"ar"`) translation block.** All 11 keys translated. Uses Modern Standard Arabic. Lines 118–128 provide proper RTL-compatible translations. The translations use appropriate formal register throughout.
  
  - **L130–142:** **Hindi (`"hi"`) translation block.** All 11 keys translated into Devanagari script. Uses formal register ("करें"). Translation quality is adequate for the OTA context.
  
  - **L143–155:** **Bengali (`"bn"`) translation block.** All 11 keys translated into Bengali script. Uses formal register ("করুন"). Translations are complete and contextually appropriate.
  
  - **L156–168:** **Chinese (`"zh"`) translation block.** All 11 keys translated into Simplified Chinese. Uses standard PRC conventions. Translations are concise and natural-sounding for the target audience.
  
  - **L169–181:** **Japanese (`"ja"`) translation block.** All 11 keys translated. Uses standard polite register ("ください," "してください"). Lines 170–180 follow Japanese UI convention for update-related messaging.
  
  - **L182–194:** **Korean (`"ko"`) translation block.** All 11 keys translated into Korean. Uses standard formal register ("하세요"). Translations are complete and appropriate.
  
  - **L195–207:** **Indonesian (`"id"`) translation block.** All 11 keys translated into Bahasa Indonesia. Uses neutral register appropriate for Indonesian mobile UIs. Line 206 provides the final translation "Pembaruan tidak diunduh. Coba lagi." Closing the file at line 208.
  
  - **L208:** Closes the `otaSurface` exported constant object with the semicolon terminator.
  
  - **L209:** Empty trailing line (end of file).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure static translation data file with no network calls, endpoints, or protocol interactions.

- **Strengths:**
  - **L12:** Strong TypeScript typing with `Record<LanguageCode, Record<string, string>>` ensures compile-time validation that all required language codes are present and no extra ones are added.
  - **L13–207:** Complete coverage of all 15 languages with identical key sets across every locale — this consistency prevents runtime `undefined` translation lookups.
  - **L14–24:** Well-chosen translation keys use English source strings as keys, making the lookup mechanism self-documenting and easy to maintain.
  - **L12:** The `export const` pattern allows tree-shaking and ensures the surface module can be imported and composed into the master translation dictionary.
  - **All language blocks:** Consistent use of 11 translation keys across all 15 locales (no missing or extra keys observed), demonstrating disciplined i18n management.

- **Issues, Bugs & Risks:**
  - **L12:** The inner record type is `Record<string, string>` rather than a specific union or literal type. This weakens type safety — a typo in a key within any language block would not be caught at compile time. A stricter type like `Record<typeof otaKeys[number], string>` where keys are enumerated once could prevent drift between locales.
  - **L1–209:** No mechanism to enforce that all 15 languages contain exactly the same set of keys. If a translator adds or removes a key in one locale but not others, this would only be caught at runtime (potentially showing raw English fallback strings or `undefined`). A build-time validation step or exhaustive key enumeration would mitigate this.
  - **L19 vs L32:** Minor register inconsistency in Spanish — line 19 uses informal "Comprueba" (tú) while other languages use formal registers. This is a content quality concern rather than a code bug, but worth noting for consistency review.
  - **No versioning or locale fallback annotation:** The file doesn't declare a fallback language or version indicator. If new keys are added to this surface in a future update, existing cached bundles for users who haven't updated may not contain these keys, potentially causing blank UI elements in the OTA modal — which is particularly ironic for an OTA update component.

- **Recommended Changes & Improvements:**
  1. **Define a shared key enum/const array** at the top of the file (e.g., `const OTA_KEYS = ["Update available", "Update failed", ...] as const`) and derive all locale records from that, enabling compile-time checks for key parity across locales.
  2. **Add a build-time validation script** that verifies every locale in the `LanguageCode` enum has an entry in `otaSurface`, and that every locale has the same set of keys. This would catch missing translations during CI rather than at runtime.
  3. **Consider extracting translation keys into a separate type** (e.g., `type OTAKey = typeof otaKeys[number]`) to use as the inner record key type instead of plain `string`, providing stronger type narrowing at call sites.
  4. **Document the fallback strategy** — if a key is missing for a given locale, the i18n system should gracefully fall back to English (or a configurable default) rather than displaying `undefined` or the raw key string. This behavior should be documented at the composition level in `translations.ts`.
  5. **Review Arabic (L117–129) translations for RTL rendering** in the actual OTA modal component to ensure the modal layout handles bidirectional text correctly, since this is the only RTL language in the set.


---
<!-- chunk:m09-c028 in=8529 out=1375 verified=true -->

## `src/i18n/surfaces/settingsInfoSurface.ts` (Lines 1–274 of 913)
- **Purpose:** This file defines a multilingual dictionary for "Settings Informational Surfaces" (Help Center, FAQ, User Guide, Journal, and Economic Calendar) across multiple languages (English, Spanish, Portuguese, French, German, Italian). It acts as a static translation lookup table for these specific UI components within the RTX5 mobile app.
- **Why We Use It:** It decouples user-facing strings from UI logic, allowing the app to support internationalization (i18n). This structure is typical in React Native (e.g., using i18next) where keys represent the source text (English) and values represent the localized text.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L9:** File header comments identifying the file purpose and noting that it is merged into the main dictionary `src/i18n/translations.ts`.
  - **L10–L11:** TypeScript imports defining types `LanguageCode` and `Dictionary` from external modules (`../../state/userPreferences` and `../translations` respectively) to enforce typing on the exported object.
  - **L13–L14:** Definition of the `settingsInfoSurface` constant exported as a `Record` mapping `LanguageCode` to `Dictionary`.
  - **L15:** `en: {}`: The English locale is defined as an empty object, implying English keys are likely used as default/fallback in the runtime logic.
  - **L16–L79 (Spanish - `es`):** Localization block for Spanish.
    - **L17–L22:** Basic Help Center chrome: "Centro de ayuda", "Search FAQ" -> "Buscar en FAQ", "Frequently asked questions" -> "Preguntas frecuentes".
    - **L23–L30:** Section headers and sub-menus: "Trading", "Safety", "Accounts and Brokers", "Contact Developer".
    - **L31–L35:** Contact form instructions: "Send a structured request...", "Describe your problem...".
    - **L36–L44:** Form fields and legal text: "App version", "Enter your full name", "I agree to the processing of my personal data...".
    - **L45–L54:** Request categories and types: "Bug Report", "Feature Request", "Account Deletion".
    - **L55–L58:** Error handling strings: "No installed app can open this link...", "Open Privacy Policy".
    - **L59–L78:** Journal and Economic Calendar terminology: "Local log", "Win/Loss", "Retry", "Reset All Filters", "Apply Filters".
  - **L80–L143 (Portuguese - `pt`):** Localization block for Portuguese.
    - **L81–L142:** Mirrors the Spanish structure but provides Portuguese translations (e.g., "Central de ajuda", "Pesquisar no FAQ", "Conta e corretoras").
  - **L144–L207 (French - `fr`):** Localization block for French.
    - **L145–L206:** Mirrors previous structure with French translations (e.g., "Centre d'aide", "Rechercher dans la FAQ", "Demander la suppression du compte").
  - **L208–L271 (German - `de`):** Localization block for German.
    - **L209–L270:** Mirrors previous structure with German translations (e.g., "Hilfe-Center", "FAQ durchsuchen", "Kontolöschung beantragen").
  - **L272–L274 (Italian - `it`):** Start of the Italian localization block.
    - **L273–L274:** Begins "Help Center" and "Fast answers..." keys, though the file slice cuts off mid-definition.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This file is purely static data and contains no network logic, API endpoints, or protocol definitions.
- **Strengths:**
  - **Consistency (L14):** Uses a standardized `Record<LanguageCode, Dictionary>` type, ensuring that every supported language is mapped to a valid object structure.
  - **Grouping (L13):** Comments clearly group the content (Help, Guide, About, Journal, Calendar), which aids maintainability.
  - **Separation of Concerns:** Keeping this surface separate allows for modular i18n management.
- **Issues, Bugs & Risks:**
  - **L16-L54 (Spanish):** The key `'Send a structured request...'` spans multiple lines (L31-32). While valid JS/TS, if the source string is modified in the code but the dictionary isn't updated perfectly, it could lead to key mismatches if dynamic key lookup is used.
  - **L272-274 (Italian):** The file slice ends abruptly inside the `it` (Italian) object definition. This indicates the full file is longer (913 lines), and the remaining languages are missing from this view.
  - **L270 (German):** The translation for `'Previous'` is `'Vorherig'`. The correct German spelling is likely `'Vorherige'` (feminine) or `'Vorheriger'` depending on gender context (e.g. *Vorheriger Monat* vs *Vorherige Woche*). "Vorherig" looks like a typo or an abbreviation.
- **Recommended Changes & Improvements:**
  - **Verify German Translation (L270):** Check if `'Vorherig'` is intentional or a typo for `'Vorherige'`.
  - **Data Management:** Ensure that the `Dictionary` type strictly enforces that all keys present in the English locale (if defined there) or a master key list are present in all other languages to prevent missing translations at runtime.
  - **Line Formatting:** While valid, formatting long keys/values across multiple lines (e.g., L31-32) can make diffing harder. Consider keeping key-value pairs on single lines where possible for better readability in code reviews.


---
<!-- chunk:m09-c029 in=8966 out=4324 verified=true -->

## `src/i18n/surfaces/settingsInfoSurface.ts` (Lines 275–543 of 913)

- **Purpose:** This file segment provides localized string translations for the "Settings & Info" surface of the RTX5 mobile application. It covers four language locales: Italian (`it`), Russian (`ru`), Turkish (`tr`), and Arabic (`ar`), with Hindi (`hi`) partially started at the end. The translations cover UI labels for Help Center/FAQ, contact/support forms, account deletion requests, trading journal/logs, event filtering, and general navigation elements.

- **Why We Use It:** This i18n dictionary pattern enables the RTX5 app to display a fully localized settings and information surface for users in different language regions. The keys are English identifiers used by the i18n framework to look up the correct translated string at runtime. Consumers include React Native components rendering settings pages, FAQ screens, support/contact forms, and journal/calendar views. The pattern ensures that missing translations fall back gracefully and that new languages can be added without touching component code.

- **Line-by-Line & Comment Walkthrough:**
  - **L275:** Italian translation of the FAQ subtitle: "Risposte rapide alle domande più comuni su conto, trading, grafici e sicurezza in RTX5." This is the Italian rendering of the key for the FAQ screen header description.
  - **L276:** Multiple Italian entries on one line: `'Search FAQ'` → `'Cerca nelle FAQ'`, `'FAQ Library'` → `'Libreria FAQ'`, `'Search results'` → `'Risultati della ricerca'`. Compact comma-separated key-value pairs typical of object literals.
  - **L277–278:** Italian entries for `'Frequently asked questions'` and `'No FAQ found'` / `'Change the keyword or topic filter.'` — standard FAQ empty-state and search guidance strings.
  - **L279–280:** Italian translations for section labels: `Trading`, `Safety`, `Sections`, `'Guide points'`, `Preferences`. These are top-level navigation or grouping labels within settings.
  - **L281–283:** Italian: `'Device local'`, `'Messages and News'`, `'Accounts and Brokers'`, `'Settings and Personalization'`, `'Safety Notes'`. Subcategory labels for the info/help area.
  - **L284–286:** Italian: `'Rate your experience'`, `'User guide'`, `'Privacy Policy'`, `'Request Account Deletion'`, `'Contact Developer'`, `support`, `'account deletion'`. These are action/menu item labels for user support and privacy.
  - **L287–288:** Italian description for the structured request form: long string explaining to include area, title, and details for developer review.
  - **L289–290:** Italian description for account deletion request: "Invia una richiesta dedicata per eliminare il tuo account dell'app e i dati personali correlati."
  - **L291–294:** Italian form field labels: placeholder texts for problem description, account deletion details, app version, name, email, and email placeholder.
  - **L295–296:** Italian: `Category`, `'Select Category'`, `'Choose the closest request type'`. Dropdown/select field labels in the contact form.
  - **L297–300:** Italian: `Title`, `'Short summary'`, `Details`, `'Enter a valid email address.'`, and the GDPR-style consent checkbox text for personal data processing.
  - **L301–303:** Italian: `'Please have a look at our'`, `SEND` button label, and legal disclaimer about RTX5 not providing financial services.
  - **L304–305:** Italian: Contact form category options: `'Bug Report'`, `'Feature Request'`, `'Trading Account Problem'`, `'Account Deletion'`, `Other`.
  - **L306–310:** Italian: Category description subtexts — explanations for each request type (bug report, feature request, trading account problem, account deletion, send another request).
  - **L311–314:** Italian: Error/edge-case strings: "No installed app can open this link on the current device", invalid email validation, `'Open Privacy Policy'` button, and store listing error message.
  - **L315–318:** Italian: Journal/log area labels: `'Local log'`, `'Session Summary'`, `'RTX5 Log'`, `Logs`, `'Win/Loss'`, `'Terminal Log'`, `entries`, `Note`, `'Add Note'`, `'Save Note'`, `'Write a short trading note...'`, `'Select Date'`.
  - **L319–322:** Italian: Error and status strings: refresh failure message, "No real journal events recorded for", and calendar instruction text.
  - **L323–324:** Italian: `'Last entry'`, `'day stored'`/`'days stored'` (singular/plural), `Actions`, `Errors`, `Notes`, `Yesterday`.
  - **L325–326:** Italian: Calendar/event labels: `Tomorrow`, `'This Week'`, `Medium`, `Holiday`, `'Unable to load events'`.
  - **L327–330:** Italian: Error recovery strings: check internet connection, `Retry`, `'No events found'`, try adjusting filters, `'Reset All Filters'`.
  - **L331–334:** Italian: Event filter panel labels: `'Event Filters'`, `'Customize which events appear'`, `'IMPACT LEVEL'`, `OTHER`, `'Show Bank Holidays'`, `'Apply Filters'`, `Actual`, `Forecast`, `Previous`, `Pending`, `'All Day'`.
  - **L335:** Closing brace and comma for the `it` locale block.
  - **L336:** Start of the `ru` (Russian) locale block.
  - **L337–342:** Russian: Help Center header, FAQ subtitle, search labels, frequently asked questions, no results, and filter change instructions — equivalent structure to Italian.
  - **L343–347:** Russian: Section labels: `Trading` → `Торговля`, `Safety` → `Безопасность`, `Sections` → `Разделы`, `'Guide points'` → `Пункты руководства`, `Preferences` → `Настройки`, `'Device local'` → `Локально на устройстве`, `'Messages and News'` → `Сообщения и новости`.
  - **L348–350:** Russian: Action items: `'Rate your experience'` → `Оцените свой опыт`, `'User guide'` → `Руководство пользователя`, `'Privacy Policy'` → `Политика конфиденциальности`, `'Request Account Deletion'` → `Запросить удаление аккаунта`, `'Contact Developer'` → `Связаться с разработчиком`, `support`, `'account deletion'`.
  - **L351–354:** Russian: Long description strings for structured request form and account deletion request.
  - **L355–358:** Russian: Form field labels: problem description, deletion details, app version, name, email, email placeholder.
  - **L359–362:** Russian: Category fields and select label, plus email validation message.
  - **L363–367:** Russian: GDPR consent checkbox text and legal disclaimer about RTX5 not being a financial service.
  - **L368–374:** Russian: Category options with descriptions: bug report, feature request, trading account problem, account deletion, other, and "send another request".
  - **L375–378:** Russian: Error messages: no app for link, invalid email, Open Privacy Policy, store listing error.
  - **L379–382:** Russian: Journal/log labels: local log, session summary, RTX5 log, logs, win/loss, terminal log, entries, note, add note, save note, trading note placeholder, select date.
  - **L383–386:** Russian: Error/status strings: refresh failure, no events for date, calendar instructions.
  - **L387–389:** Russian: `'Last entry'`, singular/plural day storage, `Actions`, `Errors`, `Notes`, `Yesterday`, `Tomorrow`, `'This Week'`, `Medium`, `Holiday`.
  - **L390–394:** Russian: Error recovery: load failure, check connection, retry, no events found, adjust filters, reset all filters.
  - **L395–398:** Russian: Event filter panel: event filters, customize events, impact level, other, show bank holidays, apply filters, actual, forecast, previous, pending, all day.
  - **L399:** Closing brace for `ru` block.
  - **L400:** Start of `tr` (Turkish) locale block.
  - **L401–406:** Turkish: Help Center → `Yardım Merkezi`, FAQ → `SSS`, search labels, frequently asked questions, no results, filter instructions.
  - **L407–411:** Turkish: Section labels: `Trading` → `İşlem`, `Safety` → `Güvenlik`, `Sections` → `Bölümler`, `Guide points` → `Kılavuz maddeleri`, `Preferences` → `Tercihler`, `'Device local'` → `Cihazda yerel`, `'Messages and News'` → `Mesajlar ve haberler`.
  - **L412–414:** Turkish: Action items: rate experience, user guide, privacy policy, account deletion request, contact developer, support, account deletion.
  - **L415–418:** Turkish: Long description strings for structured request and account deletion.
  - **L419–422:** Turkish: Form labels: problem description, deletion details, app version, name, email, email placeholder.
  - **L423–426:** Turkish: Category select fields, request type selection, email validation.
  - **L427–431:** Turkish: GDPR consent text and legal disclaimer — note the Turkish uses `aracı kurumlar` (intermediary institutions) for "brokerage" at L431.
  - **L432–438:** Turkish: Category options with descriptions for bug report, feature request, trading account problem, account deletion, other, send another request.
  - **L439–442:** Turkish: Error messages: no app for link, invalid email, open privacy policy, store listing error.
  - **L443–446:** Turkish: Journal/log labels: local log, session summary, RTX5 log, logs, win/loss, terminal log, entries, note, add note, save note, trading note placeholder, select date.
  - **L447–450:** Turkish: Error/status strings: refresh failure, no events, calendar instructions.
  - **L451–453:** Turkish: Singular/plural day storage, actions, errors, notes, yesterday, tomorrow, this week, medium, holiday.
  - **L454–462:** Turkish: Error recovery and event filter panel labels, equivalent to other locales.
  - **L463:** Closing brace for `tr` block.
  - **L464:** Start of `ar` (Arabic) locale block.
  - **L465–470:** Arabic: Help Center → `مركز المساعدة`, FAQ → `الأسئلة الشائعة`, search labels, frequently asked questions, no results, filter instructions.
  - **L471–475:** Arabic: Section labels: Trading → `التداول`, Safety → `الأمان`, Sections → `الأقسام`, Guide points → `نقاط الدليل`, Preferences → `التفضيلات`, Device local → `محلي على الجهاز`, Messages and News → `الرسائل والأخبار`.
  - **L476–478:** Arabic: Action items: rate experience, user guide, privacy policy, account deletion, contact developer, support, account deletion.
  - **L479–482:** Arabic: Long description strings for structured request and account deletion.
  - **L483–486:** Arabic: Form field labels: problem description, deletion details, app version, name, email, email placeholder.
  - **L487–490:** Arabic: Category fields, request type selection, email validation.
  - **L491–495:** Arabic: GDPR consent text and legal disclaimer.
  - **L496–502:** Arabic: Category options with descriptions: bug report, feature request, trading account problem, account deletion, other, send another request.
  - **L503–506:** Arabic: Error messages: no app for link, invalid email, open privacy policy, store listing error.
  - **L507–510:** Arabic: Journal/log labels: local log, session summary, RTX5 log, logs, win/loss, terminal log, entries, note, add note, save note, trading note placeholder, select date.
  - **L511–514:** Arabic: Error/status strings: refresh failure, no events, calendar instructions.
  - **L515–517:** Arabic: Singular/plural day storage, actions, errors, notes, yesterday, tomorrow, this week, medium, holiday.
  - **L518–522:** Arabic: Error recovery: load failure, check connection, retry, no events found, adjust filters.
  - **L523–526:** Arabic: Event filter panel labels: event filters, customize events, impact level, other, show bank holidays, apply filters, actual, forecast, previous, pending, all day.
  - **L527:** Closing brace for `ar` block.
  - **L528:** Start of `hi` (Hindi) locale block.
  - **L529–534:** Hindi: Help Center → `सहायता केंद्र`, FAQ → `सामान्य प्रश्न`, search labels, frequently asked questions, no results, filter instructions.
  - **L535–539:** Hindi: Section labels: Trading → `ट्रेडिंग`, Safety → `सुरक्षा`, Sections → `अनुभाग`, Guide points → `गाइड बिंदु`, Preferences → `प्राथमिकताएं`, Device local → `डिवाइस पर स्थानीय`, Messages and News → `संदेश और समाचार`.
  - **L540–542:** Hindi: Action items: rate experience, user guide, privacy policy, account deletion, contact developer, support, account deletion.
  - **L543:** Hindi: Beginning of the long structured request description string (truncated at line boundary).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure translation dictionary file with no network calls, endpoints, or protocol definitions.

- **Strengths:**
  - **Consistent key structure (L275–543):** Every locale block uses the exact same English keys, ensuring the i18n framework can look up translations reliably regardless of language.
  - **Comprehensive locale coverage (L275–543):** Four full locales plus partial fifth demonstrate broad internationalization for diverse markets including European (IT, TR), Eastern European (RU), Middle Eastern (AR), and South Asian (HI).
  - **Compact formatting (L276, L280, etc.):** Multiple key-value pairs per line reduces file size while maintaining readability — practical for a large translation dictionary.
  - **Legal/compliance strings included (L302–303, L366–367, L430–431, L494–495):** The RTX5 disclaimer about not providing financial services is consistently translated across all locales, which is critical for regulatory compliance.
  - **GDPR consent language (L299–300, L363–364, L427–428, L491–492):** Personal data processing consent is properly localized for each jurisdiction-relevant language.

- **Issues, Bugs & Risks:**
  - **Hindi locale is incomplete (L528–543):** The `hi` locale block is truncated mid-entry at L543 — only the structured request description begins but the line is incomplete. This means the file slice ends without closing the `hi` block, and all subsequent keys (account deletion, form labels, journal labels, event filters, etc.) are missing. This will cause untranslated strings to appear for Hindi users if the fallback mechanism doesn't exist upstream.
  - **Potential key parity risk:** While all four complete locales (it, ru, tr, ar) appear to have matching key sets, there is no automated validation visible in this slice to enforce that future locale additions maintain parity. A missing key in one locale would result in raw English keys being displayed.
  - **Arabic RTL considerations (L464–527):** The translations are present but there is no explicit RTL direction metadata in this file. The rendering direction must be handled at the component level. If the i18n framework doesn't auto-detect RTL from locale codes, text alignment issues may occur.
  - **Pluralization handling (L323, L387, L451, L515):** The singular/plural forms (`'day stored'`/`'days stored'`, `'giorno memorizzato'`/`'giorni memorizzati'`) use separate keys rather than a proper ICU pluralization pattern. This works but is fragile — adding a new language requires remembering to add both forms.
  - **No key duplication detection:** Multiple locales define the same English keys (e.g., `'Help Center'` appears in every locale block). If a key is accidentally duplicated within a single locale block, the last value silently wins, which could mask errors.

- **Recommended Changes & Improvements:**
  - **Complete the Hindi locale:** Ensure the `hi` block is fully populated with all keys matching the other locales before shipping to production.
  - **Add automated key-parity checking:** Implement a test or lint rule that validates all locale objects have identical key sets, preventing missing translations at build time.
  - **Use ICU MessageFormat for plurals:** Replace separate `'day stored'`/`'days stored'` keys with a single ICU plural expression (e.g., `{count, plural, one {day stored} other {days stored}}`) to simplify maintenance and support languages with complex pluralization rules (Arabic has six plural forms).
  - **Add locale metadata:** Consider adding a locale config object (e.g., `{ dir: 'rtl', pluralRules: [...] }`) alongside translations to provide rendering hints to the i18n framework.
  - **Consider extracting legal/disclaimer strings:** The long legal disclaimers (L302–303, L366–367, L430–431, L494–495) could benefit from being in a separate `legal` or `compliance` namespace to ease updates when legal language changes.


---
<!-- chunk:m09-c030 in=7612 out=3837 verified=true -->

## `src/i18n/surfaces/settingsInfoSurface.ts` (Lines 544–751 of 913)
- **Purpose:** This file segment provides internationalization (i18n) string translations for the "Settings & Info" surface of the RTX5 mobile application, covering Help Center, FAQ, contact forms, account deletion requests, journal/log views, and economic event filters across four locales: Hindi (hi), Bengali (bn), Chinese (zh), and Japanese (ja).
- **Why We Use It:** Centralized translation keys ensure every language variant of the app's settings, support request flows, and journal views renders localized content consistently. Consumers are React Native UI components in the settings, support, and journal screens that call the i18n lookup function with these keys.

- **Line-by-Line & Comment Walkthrough:**
  - **L544:** Hindi translation for a developer support request instruction ("Send a dedicated request…" context). Continuation of a multi-line English key → Hindi value pair from a prior segment.
  - **L545–546:** Key `'Send a dedicated request to delete your app account and related personal data.'` mapped to Hindi translation for account deletion flow.
  - **L547–548:** Form field placeholders for problem description (`'Describe your problem in detail here'`) and extra account deletion details (`'Add any extra account deletion details here'`). These are standard contact/support form inputs.
  - **L549–550:** Labels for `'App version'`, `'Your Name'`, `'Your Email'` and their input placeholders (`'Enter your full name'`, `'Enter your email address'`). Multiple key-value pairs per line to compact the object.
  - **L551–552:** Category selection label (`'Category'`, `'Select Category'`) and helper text (`'Choose the closest request type'`). Used in the support request form's category picker.
  - **L553:** Form fields: `Title`, `Short summary`, `Details` — standard fields for a structured support/account deletion form.
  - **L554:** Validation message `'Enter a valid email address.'` — used for client-side form validation feedback.
  - **L555–556:** Legal consent checkbox text for GDPR/data-processing agreement (`'I agree to the processing of my personal data by RTX5 for request handling purposes.'`). Critical compliance string.
  - **L557:** UI label `'Please have a look at our'` (likely preceding a privacy policy link) and `SEND` button label.
  - **L558–559:** Legal disclaimer that RTX5 is not a financial/brokerage service — an important regulatory disclaimer rendered prominently in the app.
  - **L560–561:** Support request category options: `Bug Report`, `Feature Request`, `Trading Account Problem`, `Account Deletion`, `Other`. These populate a category selector/picker.
  - **L562–563:** Descriptions for Bug Report and Feature Request categories explaining their purpose to the user.
  - **L564–566:** Description for Trading Account Problem category, Account Deletion category description, and a generic "Send another developer support request" fallback option.
  - **L567:** Error/edge case message: `'No installed app can open this link on the current device.'` — likely displayed when deep linking fails.
  - **L568–569:** Pre-send validation warning (`'Please enter a valid email address before sending.'`) and link label `'Open Privacy Policy'`.
  - **L570:** Error message for store page failure: `'The store listing could not be opened on this device.'`
  - **L571–572:** Journal/log feature labels: `'Local log'`, `'Session Summary'`, `'RTX5 Log'`, `Logs`, `'Win/Loss'`, `'Terminal Log'`. These are tab/section headers for the journal subsystem.
  - **L573:** Journal actions: `entries`, `Note`, `'Add Note'`, `'Save Note'` — UI controls for the notes sub-feature.
  - **L574:** Placeholder text `'Write a short trading note...'` and `Select Date` label.
  - **L575:** Error message `'Could not refresh account journal.'` — displayed when a journal refresh API call fails.
  - **L576–578:** Empty-state messages: no journal events found, with instruction to use the calendar and refresh. Provides user guidance on expected behavior.
  - **L579:** Plural forms: `'Last entry'`, `'day stored'` / `'days stored'` — likely pluralized based on retention period count.
  - **L580–581:** Action labels (`Actions`, `Errors`, `Notes`) and calendar period selectors (`Yesterday`, `Tomorrow`, `This Week`). Also `Medium` (event impact level) and `Holiday` (event type).
  - **L582–583:** Error state handling: `'Unable to load events'` with helper text `'Check your internet connection and try again'`. Standard network error UX pattern.
  - **L584–586:** Retry mechanism: `Retry` button label, empty state `'No events found'`, helper text for filter adjustment, and `'Reset All Filters'` action button.
  - **L587–588:** `events` count label, `'Event Filters'` panel title, `'Customize which events appear'` description. Economic calendar filtering UI.
  - **L589:** Impact level filter: `'IMPACT LEVEL'`, `OTHER` category, `'Show Bank Holidays'` toggle. Additional filter options for the economic calendar.
  - **L590:** Economic event values: `Actual`, `Forecast`, `Previous`, `Pending`, `All Day` — standard economic indicator data categories.
  - **L591:** Closing brace for Hindi locale object.
  - **L592:** Bengali (`bn`) locale object begins — mirrors the Hindi structure exactly for the same set of keys.
  - **L593–595:** Bengali translations for Help Center, FAQ, and the descriptive subtitle about common account/trading/chart/safety questions.
  - **L596–598:** Search functionality labels: `'Search FAQ'`, `'FAQ Library'`, `'Search results'`. Also frequently asked questions header, empty search state, and keyword change instruction.
  - **L599–603:** Category labels for the FAQ/help sections: `Trading`, `Safety`, `Sections`, `Guide points`, `Preferences`, `Device local`, `Messages and News`, `Accounts and Brokers`, `Settings and Personalization`, `Safety Notes`.
  - **L604–606:** User engagement options: `'Rate your experience'`, `User guide`, `Privacy Policy`, `Request Account Deletion`, `Contact Developer`, `support`, `account deletion`. These are navigation/action buttons.
  - **L607–608:** Structured request instruction for developer support — tells user to include area, title, details for clear review.
  - **L609–610:** Account deletion request instruction specific to user's app account and personal data.
  - **L611–614:** Form placeholders in Bengali: problem description, account deletion details, app version, name, email, full name input, email input.
  - **L615–618:** Category picker: `Category`, `Select Category`, `'Choose the closest request type'`, Title, Short summary, Details, valid email validation message.
  - **L619–620:** Legal consent text in Bengali for personal data processing agreement.
  - **L621:** `'Please have a look at our'` label and `SEND` button.
  - **L622–623:** RTX5 disclaimer about not being a financial service — regulatory compliance text in Bengali.
  - **L624–625:** Request category options in Bengali: Bug Report, Feature Request, Trading Account Problem, Account Deletion, Other.
  - **L626–630:** Category descriptions: broken UI/crashes, product improvements, login/access issues, data deletion request, generic support request.
  - **L631–632:** Error states: deep link failure message, invalid email warning before sending.
  - **L633–634:** Privacy Policy link label and store listing error message.
  - **L635–637:** Journal section labels: `Local log`, `Session Summary`, `RTX5 Log`, `Logs`, `Win/Loss`, `Terminal Log`, `entries`, `Note`, `Add Note`, `Save Note`.
  - **L638–639:** Trading note placeholder and refresh error message.
  - **L640–642:** Empty state for no journal events with calendar instruction.
  - **L643:** Plural forms for stored days count.
  - **L644–645:** Action labels and calendar period options in Bengali.
  - **L646–647:** Network error messages for events loading failure.
  - **L648–650:** Retry button, empty events state, filter adjustment hint, reset filters action.
  - **L651–654:** Event filter panel controls and economic indicator labels in Bengali.
  - **L655:** Closing brace for Bengali locale object.
  - **L656:** Chinese (`zh`) locale object begins — mirrors the same key set.
  - **L657–659:** Help Center, FAQ, and descriptive subtitle in Chinese.
  - **L660–662:** Search functionality: `Search FAQ`, `FAQ Library`, `Search results`, frequently asked questions, no results found, keyword change instruction.
  - **L663–667:** FAQ category and section labels: Trading, Safety, Sections, Guide points, Preferences, Device local, Messages and News, Accounts and Brokers, Settings and Personalization, Safety Notes.
  - **L668–670:** User action buttons: Rate experience, User guide, Privacy Policy, Request Account Deletion, Contact Developer, support, account deletion.
  - **L671–672:** Structured request instruction translated to Chinese.
  - **L673–674:** Account deletion request instruction in Chinese.
  - **L675–678:** Form placeholders: problem description, deletion details, app version, name, email, full name, email address.
  - **L679–682:** Category picker fields and email validation message in Chinese.
  - **L683–684:** Legal consent text in Chinese for data processing agreement.
  - **L685:** `'Please have a look at our'` label and SEND button.
  - **L686–687:** RTX5 non-financial service disclaimer in Chinese.
  - **L688–689:** Request category options: Bug Report, Feature Request, Trading Account Problem, Account Deletion, Other.
  - **L690–694:** Category descriptions for all support types in Chinese.
  - **L695–696:** Error states: deep link failure, email validation warning.
  - **L697–698:** Privacy Policy link and store listing error in Chinese.
  - **L699–701:** Journal section labels: Local log, Session Summary, RTX5 Log, Logs, Win/Loss, Terminal Log, entries, Note, Add Note, Save Note.
  - **L702–703:** Trading note placeholder and refresh error message.
  - **L704–706:** Empty journal state with calendar instructions in Chinese.
  - **L707:** Plural forms for stored days.
  - **L708–709:** Action labels and calendar periods in Chinese.
  - **L710–711:** Network error and retry instructions.
  - **L712–714:** Retry button, empty events, filter adjustment, reset filters.
  - **L715–718:** Economic calendar event filters and indicator labels in Chinese.
  - **L719:** Closing brace for Chinese locale object.
  - **L720:** Japanese (`ja`) locale object begins.
  - **L721–723:** Help Center, FAQ, and descriptive subtitle in Japanese.
  - **L724–726:** Search functionality labels: Search FAQ, FAQ Library, Search results, frequently asked questions, no FAQ found, keyword change instruction.
  - **L727–731:** FAQ category/section labels: Trading, Safety, Sections, Guide points, Preferences, Device local, Messages and News, Accounts and Brokers, Settings and Personalization, Safety Notes.
  - **L732–734:** User action buttons: Rate experience, User guide, Privacy Policy, Request Account Deletion, Contact Developer, support, account deletion.
  - **L735–736:** Structured request instruction in Japanese.
  - **L737–738:** Account deletion request instruction in Japanese.
  - **L739–742:** Form placeholders: problem description, deletion details, app version, name, email, full name, email address.
  - **L743–746:** Category picker fields and email validation in Japanese.
  - **L747–748:** Legal consent text in Japanese for personal data processing.
  - **L749:** Label and SEND button in Japanese.
  - **L750–751:** RTX5 non-financial service disclaimer in Japanese — the final lines of this segment, completing the Japanese locale block partially (continues beyond L751).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a static translation dictionary with no runtime API calls or endpoint definitions.
- **Strengths:**
  - Consistent key structure across all four locales (L544–751), ensuring no missing translation keys between languages.
  - Clear legal compliance strings (L555–556, L558–559, L619–620, L683–684, L747–748) covering data processing consent and regulatory disclaimers.
  - Comprehensive error states (L567, L570, L575, L582–583, L631–632, L634, L639, L646–647, L695–696, L698, L703, L710–711) covering network failures, deep link issues, and validation feedback.
  - Logical grouping of related UI strings (journal labels together, filter options together, category options together) aids maintainability.
- **Issues, Bugs & Risks:**
  - **L579:** The plural form `'day stored'` / `'days stored'` is duplicated identically in Bengali (`দিন সংরক্ষিত` / `দিন সংরক্ষিত`) — both singular and plural map to the same Bengali text, which may be grammatically incorrect for Bengali pluralization rules.
  - **L579:** Same issue in Chinese: `'天已存储'` / `'天已存储'` — singular and plural are identical, though Chinese does not typically inflect for plurals so this may be acceptable.
  - **Structural concern:** The repeated key-value pairs across locales (L544–751) are identical in structure but manually maintained — there is no evidence of automated key-completeness checking, risking future drift where a new locale or key addition is missed.
  - **L592–655 vs L544–591:** The Hindi and Bengali sections are nearly identical in key coverage but the order of some keys differs slightly (e.g., `'Reset All Filters'` placement), which is fine for object literals but indicates the translations were maintained independently without a single source of truth for key ordering.
- **Recommended Changes & Improvements:**
  - Add a build-time validation script that ensures all locale objects contain exactly the same set of keys, preventing silent missing-translation bugs.
  - Consider extracting shared UI strings (e.g., `SEND`, `Retry`, `Category`, `Title`, `Details`) into a common shared keys file rather than repeating them in every locale block, reducing maintenance burden.
  - Verify Bengali pluralization rules — if Bengali has distinct singular/plural forms for "day stored," the translation at L643 may need two distinct values.
  - Add inline comments documenting which screen/component consumes each group of keys (e.g., `// Used by: SupportRequestScreen`, `// Used by: JournalScreen`) to improve navigability for developers unfamiliar with the i18n structure.


---
<!-- chunk:m09-c031 in=5407 out=7348 verified=true -->

## `src/i18n/surfaces/settingsInfoSurface.ts` (Lines 752–913 of 913)

- **Purpose:** This slice is the tail end of a large internationalization (i18n) translation dictionary for the RTX5 mobile trading terminal. It contains Japanese (`ja`), Korean (`ko`), and Indonesian (`id`) locale mappings for the "Settings & Info" surface — covering help center/FAQ, developer support contact forms, privacy policy links, account deletion requests, app journal/log views, economic calendar event filters, and trading notes. The slice ends at line 913, which closes the root export object (`};`), marking the end of the entire file.

- **Why We Use It:** RTX5 is a multi-language mobile trading terminal targeting global markets. This i18n dictionary provides pre-translated UI string mappings for each locale, enabling the app to render all settings/info/help/support UI in the user's selected language. The pattern is a flat key-value lookup where English source strings are the keys and translated strings are the values. This allows the i18n resolution function to perform a simple dictionary lookup with fallback to the English source string. Consumers are React Native components across the Settings/Info/Help/Support screens.

- **Line-by-Line & Comment Walkthrough:**

  - **L752:** Japanese translation mappings for `'Bug Report'` → `'バグ報告'` and `'Feature Request'` → `'機能リクエスト'`. These are category labels for the developer support request form, used when a user selects a request type.

  - **L753:** Japanese translations for `'Trading Account Problem'` → `'取引口座の問題'`, `'Account Deletion'` → `'アカウント削除'`, and `Other` → `'その他'`. These are additional request category labels in the support form dropdown/selection.

  - **L754:** Japanese translation for the description text of the Bug Report category: `'UI の不具合、クラッシュ、予期しない動作を報告します。'` ("Report broken UI, crashes, or unexpected behavior."). This is shown as a hint/description under the category selector.

  - **L755:** Japanese translation for Feature Request description: `'今後のリリースに向けた製品改善を提案します。'` ("Suggest a product improvement for a future release."). Supplementary category description text.

  - **L756:** Japanese translation for Trading Account Problem description: `'ログイン、口座、注文、ポジション、アクセスの問題。'` Covers login, account, order ticket, position, or access issues. This is a support category hint.

  - **L757:** Japanese translation for Account Deletion description: `'アプリアカウントと関連する個人データの削除をリクエストします。'` ("Request deletion of your app account and related personal data."). GDPR/privacy compliance related UI text.

  - **L758:** Japanese translation for the "Other" support category description: `'その他の開発者サポートリクエストを送信します。'` ("Send another developer support request.").

  - **L759:** Japanese error/warning message: `'この端末でこのリンクを開けるアプリがありません。'` ("No installed app can open this link on the current device."). Displayed when a deep link or external URL cannot be resolved on the device.

  - **L760:** Japanese validation message: `'送信する前に有効なメールアドレスを入力してください。'` ("Please enter a valid email address before sending."). Form validation for the support contact form email field.

  - **L761:** Japanese label for the Privacy Policy link: `'プライバシーポリシーを開く'` ("Open Privacy Policy"). Used as a button or link text.

  - **L762:** Japanese error message: `'この端末でストアページを開けませんでした。'` ("The store listing could not be opened on this device."). Shown when the app store page fails to open via an intent/deep link.

  - **L763:** Japanese labels for log viewing tabs/sections: `'ローカルログ'` (Local log), `'セッション概要'` (Session Summary), `'RTX5 ログ'` (RTX5 Log). These are tab or section headers in the diagnostics/logs area of settings.

  - **L764:** Japanese labels: `Logs` → `'ログ'`, `Win/Loss` → `'勝敗'`, `Terminal Log` → `'ターミナルログ'`. These are column headers or section titles in the journal/log display.

  - **L765:** Japanese labels: `entries` → `'件'` (count unit), `Note` → `'メモ'`, `Add Note` → `'メモを追加'`, `Save Note` → `'メモを保存'`. Used in the journal entries view and note-taking UI.

  - **L766:** Japanese placeholder texts: `'短い取引メモを書く...'` ("Write a short trading note...") and `'日付を選択'` ("Select Date"). These are input placeholder strings for the note composition and date picker respectively.

  - **L767:** Japanese error message: `'口座ジャーナルを更新できませんでした。'` ("Could not refresh account journal."). Shown when the journal refresh API call fails.

  - **L768:** Japanese empty state message: `'次の日付のジャーナルイベントは記録されていません：'` ("No real journal events recorded for"). Incomplete sentence pattern — likely followed by a dynamic date value.

  - **L769–770:** Japanese instructional text: `'上のカレンダーで日付ごとの保存済みジャーナル行を表示し、更新して最新の口座アクティビティを取得してください。'` ("Use the calendar above to view retained Journal rows by date, then refresh for the latest account activity."). This is an informational message explaining the journal/calendar interaction pattern.

  - **L771:** Japanese labels for journal statistics: `'最終記録'` (Last entry), `'日分保存'` (day stored / days stored). These appear as summary metrics in the journal view.

  - **L772:** Japanese labels: `Actions` → `'操作'`, `Errors` → `'エラー', Notes` → `'メモ'`, `Yesterday` → `'昨日'`. These are column headers or quick-select date buttons in the journal/calendar UI.

  - **L773:** Japanese labels: `Tomorrow` → `'明日'`, `This Week` → `'今週'`, `Medium` → `'中'`, `Holiday` → `'祝日'`. Additional date navigation buttons and economic calendar event level labels.

  - **L774:** Japanese error message: `'イベントを読み込めません'` ("Unable to load events"). Shown when the economic calendar events API call fails.

  - **L775:** Japanese error suggestion: `'インターネット接続を確認して再試行してください'` ("Check your internet connection and try again"). Accompanies the error state with actionable advice.

  - **L776:** Japanese labels: `Retry` → `'再試行'`, `No events found` → `'イベントが見つかりません'`. Retry button text and empty state message for the calendar/events view.

  - **L777:** Japanese suggestion: `'フィルターまたは日付範囲を調整してください'` ("Try adjusting your filters or date range"). Displayed in empty filter results state.

  - **L778:** Japanese labels: `Reset All Filters` → `'すべてのフィルターをリセット'` (Reset button), `events` → `'件のイベント'` (event count suffix, using the Japanese counter `件`).

  - **L779:** Japanese labels: `Event Filters` → `'イベントフィルター'`, `Customize which events appear` → `'表示するイベントをカスタマイズ'`. Section header and sub-description for the filter panel.

  - **L780:** Japanese labels: `IMPACT LEVEL` → `'影響度'`, `OTHER` → `'その他'`, `Show Bank Holidays` → `'銀行休業日を表示'`. Economic calendar filter category labels including a bank holiday toggle.

  - **L781:** Japanese labels: `Apply Filters` → `'フィルターを適用'`, `Actual` → `'結果'`, `Forecast` → `'予想'`, `Previous` → `'前回'`. Economic calendar data column headers (Actual/Forecast/Previous values for economic indicators).

  - **L782:** Japanese labels: `Pending` → `'未発表'`, `All Day` → `'終日'`. Economic indicator status labels. These complete the Japanese (`ja`) locale section (closing `}` at L783).

  - **L783:** Closing brace for the Japanese locale object.

  - **L784:** Opening of the Korean (`ko`) locale object.

  - **L785–787:** Korean translations for Help Center (`'도움말 센터'`), FAQ (`'자주 묻는 질문'`), and the FAQ subtitle explaining common account/trading/chart/safety questions.

  - **L788:** Korean labels: `Search FAQ` → `'FAQ 검색'`, `FAQ Library` → `'FAQ 라이브러리'`, `Search results` → `'검색 결과'`. Search and library UI elements.

  - **L789–790:** Korean labels: `Frequently asked questions` → `'자주 묻는 질문'`, `No FAQ found` → `'FAQ를 찾을 수 없습니다'`, `Change the keyword or topic filter.` → `'키워드 또는 주제 필터를 변경하세요.'`. Empty state messages.

  - **L791:** Korean category labels: `Trading` → `'거래'`, `Safety` → `'보안'`. FAQ topic categories.

  - **L792:** Korean labels: `Sections` → `'섹션'`, `Guide points` → `'가이드 항목'`, `Preferences` → `'환경설정'`. Settings area section headers.

  - **L793:** Korean labels: `Device local` → `'기기 로컬'`, `Messages and News` → `'메시지 및 뉴스'`. Settings subsection labels.

  - **L794:** Korean labels: `Accounts and Brokers` → `'계좌 및 브로커'`, `Settings and Personalization` → `'설정 및 개인화'`. More settings subsection labels.

  - **L795:** Korean label: `Safety Notes` → `'안전 참고사항'`. A safety-related settings subsection.

  - **L796:** Korean labels: `Rate your experience` → `'경험 평가하기'`, `User guide` → `'사용자 가이드'`. Settings action items.

  - **L797:** Korean labels: `Privacy Policy` → `'개인정보 처리방침'`, `Request Account Deletion` → `'계정 삭제 요청'`. Privacy/compliance UI labels.

  - **L798:** Korean labels: `Contact Developer` → `'개발자에게 문의'`, `support` → `'지원'`, `account deletion` → `'계정 삭제'`. Support section navigation labels.

  - **L799–800:** Korean translation for the support request form instructional text: `'개발팀에 체계적인 요청을 보내세요. 문제를 명확히 검토할 수 있도록 영역, 제목, 세부 정보를 포함하세요.'` Describes how to send a structured request.

  - **L801–802:** Korean translation for the account deletion request description: `'앱 계정 및 관련 개인 데이터 삭제를 위한 전용 요청을 보내세요.'` GDPR-style account deletion.

  - **L803:** Korean placeholder: `'여기에 문제를 자세히 설명하세요'` ("Describe your problem in detail here"). Form textarea placeholder.

  - **L804:** Korean placeholder: `'계정 삭제에 대한 추가 세부 정보를 여기에 입력하세요'` ("Add any extra account deletion details here"). Account deletion form textarea placeholder.

  - **L805:** Korean labels: `App version` → `'앱 버전'`, `Your Name` → `'이름'`, `Your Email` → `'이메일'`. Contact form field labels.

  - **L806:** Korean placeholders: `'성명을 입력하세요'` ("Enter your full name"), `'이메일 주소를 입력하세요'` ("Enter your email address"). Form input placeholders.

  - **L807:** Korean labels: `Category` → `'카테고리'`, `Select Category` → `'카테고리 선택'`. Support request category selector labels.

  - **L808:** Korean label: `'가장 가까운 요청 유형을 선택하세요'` ("Choose the closest request type"). Category selection helper text.

  - **L809:** Korean labels: `Title` → `'제목'`, `Short summary` → `'간단한 요약'`, `Details` → `'세부 정보'`. Support request form field labels.

  - **L810:** Korean validation message: `'유효한 이메일 주소를 입력하세요.'` ("Enter a valid email address."). Email validation error.

  - **L811–812:** Korean privacy consent text: `'요청 처리를 위해 RTX5가 내 개인 데이터를 처리하는 데 동의합니다.'` ("I agree to the processing of my personal data by RTX5 for request handling purposes."). GDPR-style consent checkbox label.

  - **L813:** Korean labels: `Please have a look at our` → `'다음을 확인해 주세요:'`, `SEND` → `'보내기'`. Footer text and submit button label.

  - **L814–815:** Korean legal disclaimer: `'RTX5는 소프트웨어 애플리케이션이며 금융, 투자, 중개 또는 거래 서비스를 제공하지 않습니다.'` Critical legal disclaimer stating RTX5 is not a financial/brokerage/trading service provider.

  - **L816:** Korean support category labels: `Bug Report` → `'버그 신고'`, `Feature Request` → `'기능 요청'`. Category options for the support form.

  - **L817:** Korean category labels: `Trading Account Problem` → `'거래 계좌 문제'`, `Account Deletion` → `'계정 삭제'`, `Other` → `'기타'`.

  - **L818:** Korean category description: `'깨진 UI, 충돌 또는 예기치 않은 동작을 신고하세요.'` (Bug Report description).

  - **L819:** Korean category description: `'향후 릴리스를 위한 제품 개선을 제안하세요.'` (Feature Request description).

  - **L820:** Korean category description: `'로그인, 계좌, 주문, 포지션 또는 접근 문제.'` (Trading Account Problem description).

  - **L821:** Korean category description: `'앱 계정 및 관련 개인 데이터의 삭제를 요청하세요.'` (Account Deletion description).

  - **L822:** Korean category description: `'다른 개발자 지원 요청을 보내세요.'` (Other request description).

  - **L823:** Korean error message: `'이 기기에서 이 링크를 열 수 있는 앱이 없습니다.'` (Link resolution failure).

  - **L824:** Korean validation message: `'보내기 전에 유효한 이메일 주소를 입력하세요.'` (Email validation before send).

  - **L825:** Korean label: `'개인정보 처리방침 열기'` (Open Privacy Policy).

  - **L826:** Korean error message: `'이 기기에서 스토어 페이지를 열 수 없습니다.'` (Store listing open failure).

  - **L827:** Korean log tab labels: `'로컬 로그'` (Local log), `'세션 요약'` (Session Summary), `'RTX5 로그'` (RTX5 Log).

  - **L828:** Korean labels: `Logs` → `'로그'`, `Win/Loss` → `'승/패'`, `Terminal Log` → `'터미널 로그'`. Journal column headers.

  - **L829:** Korean labels: `entries` → `'개 항목'` (entry count), `Note` → `'메모'`, `Add Note` → `'메모 추가'`, `Save Note` → `'메모 저장'`. Journal note UI.

  - **L830:** Korean placeholders: `'짧은 거래 메모를 작성하세요...'` (trading note placeholder), `'날짜 선택'` (Select Date).

  - **L831:** Korean error message: `'계좌 저널을 새로 고칠 수 없습니다.'` (journal refresh failure).

  - **L832:** Korean empty state: `'다음 날짜에 기록된 실제 저널 이벤트가 없습니다:'` (no events recorded for date).

  - **L833–834:** Korean instructional text: `'위의 캘린더를 사용해 날짜별로 보관된 저널 행을 확인한 후 새로 고쳐 최신 계좌 활동을 확인하세요.'` (calendar/journal interaction instructions).

  - **L835:** Korean labels: `'마지막 항목'` (Last entry), `'일 저장됨'` (day(s) stored). Journal summary stats.

  - **L836:** Korean labels: `Actions` → `'동작'`, `Errors` → `'오류', Notes` → `'메모'`, `Yesterday` → `'어제'`. Journal/calendar UI labels.

  - **L837:** Korean labels: `Tomorrow` → `'내일'`, `This Week` → `'이번 주'`, `Medium` → `'중간'`, `Holiday` → `'휴일'`. Calendar navigation and event level labels.

  - **L838:** Korean error message: `'이벤트를 불러올 수 없습니다'` (Unable to load events).

  - **L839:** Korean error suggestion: `'인터넷 연결을 확인하고 다시 시도하세요'` (Check internet and retry).

  - **L840:** Korean labels: `Retry` → `'다시 시도'`, `No events found` → `'이벤트를 찾을 수 없습니다'`. Retry button and empty state.

  - **L841:** Korean suggestion: `'필터 또는 날짜 범위를 조정해 보세요'` (adjust filters/date range).

  - **L842:** Korean labels: `Reset All Filters` → `'모든 필터 초기화'`, `events` → `'개 이벤트'` (event count with Korean counter `개`).

  - **L843:** Korean labels: `Event Filters` → `'이벤트 필터'`, `Customize which events appear` → `'표시할 이벤트를 사용자 지정하세요'`. Filter panel section.

  - **L844:** Korean labels: `IMPACT LEVEL` → `'영향 수준'`, `OTHER` → `'기타'`, `Show Bank Holidays` → `'은행 휴일 표시'`. Economic calendar filter categories.

  - **L845:** Korean labels: `Apply Filters` → `'필터 적용'`, `Actual` → `'실제'`, `Forecast` → `'예상'`, `Previous` → `'이전'`. Economic indicator column headers.

  - **L846:** Korean labels: `Pending` → `'대기 중'`, `All Day` → `'종일'`. Economic event status labels. Closing `}` at L847 ends the Korean locale.

  - **L848:** Opening of the Indonesian (`id`) locale object.

  - **L849–851:** Indonesian translations: `Help Center` → `'Pusat Bantuan'`, `FAQ` → `'FAQ'`, and the FAQ subtitle `'Jawaban cepat untuk pertanyaan paling umum tentang akun, trading, grafik, dan keamanan di RTX5.'`.

  - **L852:** Indonesian labels: `Search FAQ` → `'Cari FAQ'`, `FAQ Library` → `'Pustaka FAQ'`, `Search results` → `'Hasil pencarian'`.

  - **L853:** Indonesian labels: `Frequently asked questions` → `'Pertanyaan yang sering diajukan'`, `No FAQ found` → `'FAQ tidak ditemukan'`.

  - **L854:** Indonesian label: `'Ubah kata kunci atau filter topik.'` (Change keyword or topic filter).

  - **L855:** Indonesian category labels: `Trading` → `'Trading'` (kept in English, common in Indonesian financial context), `Safety` → `'Keamanan'`.

  - **L856:** Indonesian labels: `Sections` → `'Bagian'`, `Guide points` → `'Poin panduan'`, `Preferences` → `'Preferensi'`.

  - **L857:** Indonesian labels: `Device local` → `'Lokal di perangkat'`, `Messages and News` → `'Pesan dan berita'`.

  - **L858:** Indonesian labels: `Accounts and Brokers` → `'Akun dan broker'`, `Settings and Personalization` → `'Pengaturan dan personalisasi'`.

  - **L859:** Indonesian label: `Safety Notes` → `'Catatan keamanan'`.

  - **L860:** Indonesian labels: `Rate your experience` → `'Beri nilai pengalaman Anda'`, `User guide` → `'Panduan pengguna'`.

  - **L861:** Indonesian labels: `Privacy Policy` → `'Kebijakan Privasi'`, `Request Account Deletion` → `'Minta penghapusan akun'`.

  - **L862:** Indonesian labels: `Contact Developer` → `'Hubungi pengembang'`, `support` → `'dukungan'`, `account deletion` → `'penghapusan akun'`.

  - **L863–864:** Indonesian instructional text: `'Kirim permintaan terstruktur ke tim pengembang. Sertakan area, judul, dan detail agar masalah dapat ditinjau dengan jelas.'` (structured request instructions).

  - **L865–866:** Indonesian instructional text: `'Kirim permintaan khusus untuk menghapus akun aplikasi Anda dan data pribadi terkait.'` (account deletion request description).

  - **L867:** Indonesian placeholder: `'Jelaskan masalah Anda secara rinci di sini'` (Describe your problem in detail here).

  - **L868:** Indonesian placeholder: `'Tambahkan detail tambahan penghapusan akun di sini'` (account deletion details placeholder).

  - **L869:** Indonesian labels: `App version` → `'Versi aplikasi'`, `Your Name` → `'Nama Anda'`, `Your Email` → `'Email Anda'`. Contact form labels.

  - **L870:** Indonesian placeholders: `'Masukkan nama lengkap Anda'`, `'Masukkan alamat email Anda'`. Form input placeholders.

  - **L871:** Indonesian labels: `Category` → `'Kategori'`, `Select Category` → `'Pilih kategori'`.

  - **L872:** Indonesian label: `'Pilih jenis permintaan yang paling sesuai'` (Choose the closest request type).

  - **L873:** Indonesian labels: `Title` → `'Judul'`, `Short summary` → `'Ringkasan singkat'`, `Details` → `'Detail'`. Form field labels.

  - **L874:** Indonesian validation: `'Masukkan alamat email yang valid.'` (valid email address message).

  - **L875–876:** Indonesian privacy consent: `'Saya setuju dengan pemrosesan data pribadi saya oleh RTX5 untuk penanganan permintaan.'` (GDPR consent text).

  - **L877:** Indonesian labels: `Please have a look at our` → `'Silakan lihat'`, `SEND` → `'KIRIM'`. Footer text and submit button.

  - **L878–879:** Indonesian legal disclaimer: `'RTX5 adalah aplikasi perangkat lunak dan tidak menyediakan layanan keuangan, investasi, pialang, atau trading apa pun.'` Critical legal disclaimer about non-financial services.

  - **L880:** Indonesian category labels: `Bug Report` → `'Laporan bug'`, `Feature Request` → `'Permintaan fitur'`.

  - **L881:** Indonesian category labels: `Trading Account Problem` → `'Masalah akun trading'`, `Account Deletion` → `'Penghapusan akun'`, `Other` → `'Lainnya'`.

  - **L882:** Indonesian category description: `'Laporkan UI rusak, crash, atau perilaku tak terduga.'` (Bug Report description).

  - **L883:** Indonesian category description: `'Sarankan peningkatan produk untuk rilis mendatang.'` (Feature Request description).

  - **L884:** Indonesian category description: `'Masalah login, akun, order, posisi, atau akses.'` (Trading Account Problem description).

  - **L885:** Indonesian category description: `'Minta penghapusan akun aplikasi Anda dan data pribadi terkait.'` (Account Deletion description).

  - **L886:** Indonesian category description: `'Kirim permintaan dukungan pengembang lainnya.'` (Other request description).

  - **L887:** Indonesian error message: `'Tidak ada aplikasi terpasang yang dapat membuka tautan ini di perangkat ini.'` (link resolution failure).

  - **L888:** Indonesian validation: `'Masukkan alamat email yang valid sebelum mengirim.'` (email validation before send).

  - **L889:** Indonesian label: `'Buka Kebijakan Privasi'` (Open Privacy Policy).

  - **L890:** Indonesian error: `'Halaman toko tidak dapat dibuka di perangkat ini.'` (store listing failure).

  - **L891:** Indonesian log labels: `Local log` → `'Log lokal'`, `Session Summary` → `'Ringkasan sesi'`, `RTX5 Log` → `'Log RTX5'`.

  - **L892:** Indonesian labels: `Logs` → `'Log'`, `Win/Loss` → `'Menang/Kalah'`, `Terminal Log` → `'Log terminal'`.

  - **L893:** Indonesian labels: `entries` → `'entri'`, `Note` → `'Catatan'`, `Add Note` → `'Tambah catatan'`, `Save Note` → `'Simpan catatan'`.

  - **L894:** Indonesian placeholders: `'Tulis catatan trading singkat...'`, `'Pilih tanggal'`.

  - **L895:** Indonesian error: `'Tidak dapat menyegarkan jurnal akun.'` (journal refresh failure).

  - **L896:** Indonesian empty state: `'Tidak ada peristiwa jurnal nyata yang tercatat untuk'` (no events recorded for date).

  - **L897–898:** Indonesian instructional text: `'Gunakan kalender di atas untuk melihat baris jurnal tersimpan berdasarkan tanggal, lalu segarkan untuk aktivitas akun terbaru.'` (calendar/journal interaction instructions).

  - **L899:** Indonesian labels: `'Entri terakhir'` (Last entry), `'hari tersimpan'` (day(s) stored). Journal summary stats.

  - **L900:** Indonesian labels: `Actions` → `'Tindakan'`, `Errors` → `'Kesalahan'`, `Notes` → `'Catatan'`, `Yesterday` → `'Kemarin'`.

  - **L901:** Indonesian labels: `Tomorrow` → `'Besok'`, `This Week` → `'Minggu ini'`, `Medium` → `'Sedang'`, `Holiday` → `'Hari libur'`. Calendar navigation labels.

  - **L902:** Indonesian error: `'Tidak dapat memuat peristiwa'` (Unable to load events).

  - **L903:** Indonesian error suggestion: `'Periksa koneksi internet Anda dan coba lagi'` (check internet and retry).

  - **L904:** Indonesian labels: `Retry` → `'Coba lagi'`, `No events found` → `'Peristiwa tidak ditemukan'`.

  - **L905:** Indonesian suggestion: `'Coba sesuaikan filter atau rentang tanggal'` (adjust filters/date range).

  - **L906:** Indonesian labels: `Reset All Filters` → `'Atur ulang semua filter'`, `events` → `'peristiwa'` (event count).

  - **L907:** Indonesian labels: `Event Filters` → `'Filter peristiwa'`, `Customize which events appear` → `'Sesuaikan peristiwa yang ditampilkan'`.

  - **L908:** Indonesian labels: `IMPACT LEVEL` → `'TINGKAT DAMPAK'`, `OTHER` → `'LAINNYA'`, `Show Bank Holidays` → `'Tampilkan hari libur bank'`.

  - **L909:** Indonesian labels: `Apply Filters` → `'Terapkan filter'`, `Actual` → `'Aktual'`, `Forecast` → `'Perkiraan'`, `Previous` → `'Sebelumnya'`.

  - **L910:** Indonesian labels: `Pending` → `'Tertunda'`, `All Day` → `'Sepanjang hari'`. Closing `}` at L911 ends the Indonesian locale.

  - **L912:** Closing `};` of the root export object. This is the final line of the file, marking the end of the entire i18n dictionary structure.

  - **L913:** Empty line after the closing brace, serving as a trailing newline (standard file formatting convention).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure i18n string dictionary with no network calls, API endpoints, or protocol definitions.

- **Strengths:**
  - **Consistent structural pattern (L752–913):** All three locales (`ja`, `ko`, `id`) follow an identical key structure, ensuring that translation lookup is deterministic and that missing keys are easy to detect.
  - **Comprehensive coverage of support flows (L752–910):** Covers help center, FAQ, contact forms, account deletion, privacy policy, legal disclaimers, journal/logs, and economic calendar filters — providing thorough localization for all Settings/Info surfaces.
  - **Legal disclaimer parity (L814–815 for `ko`, L878–879 for `id`):** The critical "not a financial services provider" disclaimer is consistently present across all locales, which is important for regulatory compliance.
  - **GDPR/privacy compliance text (L811–812 for `ko`, L875–876 for `id`):** Personal data processing consent text is localized, supporting privacy regulation compliance in Korean and Indonesian markets.
  - **Clean dictionary format (L752–913):** Flat key-value pairs make the dictionary easy to maintain and audit for completeness.

- **Issues, Bugs & Risks:**
  - **Korean `Trading` translation consistency risk (L791):** `Trading: '거래'` is a reasonable translation, but financial trading terminology in Korean often uses `거래` interchangeably with `트레이딩`. Ensure consistency with other locale files.
  - **Indonesian `Trading` kept in English (L855):** `Trading: 'Trading'` — while this is common in Indonesian financial contexts, it may appear inconsistent to users who expect full translation. This is a stylistic choice but should be documented.
  - **Missing locale context (L752–913):** This slice starts at L752 without showing the enclosing locale key (`ja:`), so we cannot verify the full structure. However, the pattern is consistent with the prior locales.
  - **Pluralization handling (L771, L835, L899):** `'day stored'` vs `'days stored'` — Japanese (`日分保存` is the same for both singular and plural), Indonesian (`hari tersimpan` is the same for both), and Korean (`일 저장됨` is the same for both). While these locales don't require complex pluralization, the i18n framework should handle English-style pluralization keys properly if used in a dynamic interpolation context.
  - **No fallback mechanism visible in this slice (L912):** The closing `};` ends the dictionary, but the fallback mechanism (e.g., falling back to English source strings when a translation key is missing) is defined elsewhere in the file and cannot be verified here.
  - **Economic calendar terms — potential mistranslation risk (L781/L845/L909):** `Forecast` → `'予想'`/`'예상'`/`'Perkiraan'` — these are reasonable but the actual economic calendar data source may use specific terminology that should be verified against the data provider's glossary.

- **Recommended Changes & Improvements:**
  1. **Add a type guard or schema validation** for the i18n dictionary structure to ensure all locales have the same set of keys. This would catch missing translations at compile time or during CI.
  2. **Consider using a constant or enum** for locale keys (`ja`, `ko`, `id`) instead of string literals to prevent typos.
  3. **Document the pluralization strategy** — how `'day stored'` vs `'days stored'` is resolved at runtime. Ensure the i18n resolution function handles plural forms consistently across all locales.
  4. **Add a "last updated" comment** per locale section to track when translations were last reviewed, especially important for legal/compliance strings (L814–815, L878–879).
  5. **Verify economic calendar terminology** against the data provider's API response field names to ensure translated column headers (`Actual`, `Forecast`, `Previous`, `Pending`) match the actual data labels shown in the UI.


---
<!-- chunk:m09-c032 in=9191 out=2221 verified=true -->

## `src/i18n/surfaces/tradeScreensSurface.ts` (Lines 1–365 of 1011)

- **Purpose:** This file defines a TypeScript constant `tradeScreensSurface` that provides localized translation strings for trade execution screens across multiple languages (es, pt, fr, de, it). These translations cover position modification, position closing, close-by operations, bulk operations, SL/TP validation messages, and one-click trading terms acceptance. The dictionary keys are English source strings used for lookup, and values are the translated versions for each target language.

- **Why We Use It:** This i18n surface pattern allows the app to display all trade-related UI text in the user's preferred language. It follows a modular architecture where individual screen groups (trade screens, settings screens, etc.) are separated into their own surface files, then merged into a master dictionary by `src/i18n/translations.ts`. This keeps translation management modular and maintainable, enables lazy loading of language packs, and allows translators to work independently of code changes.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–8:** File header comment block. Describes the file's purpose: translation strings for Trade execution screens (Modify Position, Close Position, Close By, Bulk Operations, One-Click Trading Terms) across 15 app languages. States it is merged into the main dictionary by `src/i18n/translations.ts`.
  
  - **L10:** Import of `LanguageCode` type from `../../state/userPreferences`. This type defines the set of valid language codes used as keys in the `Record<LanguageCode, Dictionary>` type.
  
  - **L11:** Import of `Dictionary` type from `../translations`. This type defines the shape of each language's translation map (likely `Record<string, string>`).
  
  - **L13–14:** Comment describing scope ("Trade flow screens chrome") followed by the export declaration: `export const tradeScreensSurface: Record<LanguageCode, Dictionary>`. The `Record` type ensures every language code in the enum has a corresponding dictionary entry.
  
  - **L15:** English (`en`) entry is an empty object `{}`. English serves as the canonical/source language, so no translation is needed — the keys themselves are the English strings.
  
  - **L16–86:** Spanish (`es`) translation block. Contains 70 key-value pairs covering: UI labels ('Go back', 'Loading position...', 'Selected'), SL/TP validation messages with `{points}` and `{price}` interpolation placeholders (L31–41), error states ('Authentication Error', 'Invalid Stop Levels', 'SL/TP Not Applied') (L42–48), close order confirmation strings (L50–60), close-by/pair-close strings (L61–67), bulk operation strings (L68–77), and one-click trading terms acceptance text (L78–85). All entries use proper Spanish accented characters consistently (e.g., 'completada', 'exposición'). The `Accept` key at L85 is a simple button label without special characters.
  
  - **L87–157:** Portuguese (`pt`) translation block. Same key set as Spanish, with Portuguese translations. Notable: L103 uses `pelo` (contraction of `por + o`), L136 translates "Close By" as "Fechar por" which is a literal but potentially confusing calque. All interpolation placeholders (`{points}`, `{price}`, `{symbol}`) are preserved correctly. Terminology is consistent with Brazilian Portuguese trading conventions.
  
  - **L158–228:** French (`fr`) translation block. Same key set, French translations. Uses proper French typographic conventions (e.g., apostrophes in L184 `d\'authentification`). L211 translates "Bulk Operation" as "Operation groupee" — notably missing the proper cedilla (`groupée`), suggesting a systematic de-accenting strategy. L226 translates "Terms and Conditions" as "conditions generales" which may differ from the English legal terminology scope.
  
  - **L229–299:** German (`de`) translation block. Same key set, German translations. L232 translates `at` as `zu` which differs structurally from Spanish/Portuguese `a` — this may cause layout issues if the consuming code concatenates strings without accounting for word-order differences. Multiple entries use non-standard de-accenting: `Zuruck` instead of `Zurück` (L230), `uber` instead of `über` (L250, L252), `gultige` instead of `gültige` (L257, L273). L274 translates "pair-close" as `Schliessen` (swiss spelling) rather than `Schließen` (standard German), indicating possible inconsistency between Swiss German (`ch`) and standard German (`ß`) conventions used across the translation set.
  
  - **L300–365:** Italian (`it`) translation block. Same key set, Italian translations. L316 uses `distare` which is unusual (standard Italian would be `distanziarsi` or `distare` as a less common verb form). L341 references "Trade" in English within Italian text: `Torna alla sezione Trade` — this may be intentional brand-name preservation but inconsistent with other languages that fully translate. L342/344/351 use `Accedi` (imperative formal/infinitive) consistently for "Log in". L359 uses capital `O` in `Operazione` mid-sentence: `questa Operazione` — inconsistent capitalization vs. English key. The file is truncated at line 365 (of 1011 total), so the Italian block is incomplete — missing remaining keys and potentially other language blocks.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file contains only static i18n translation key-value pairs with no network interaction, API calls, or protocol definitions.

- **Strengths:**
  - **L14:** Strong typing via `Record<LanguageCode, Dictionary>` ensures compile-time completeness — TypeScript will catch missing language entries at build time.
  - **L15:** English as empty object `{}` is a clean pattern establishing English as the fallback/canonical language without redundant key-value duplication.
  - **L31–41:** Interpolation placeholders (`{points}`, `{price}`) are consistently preserved across all language translations, enabling runtime parameterized message construction.
  - **L78–85:** One-click trading terms are fully translated in all languages shown, which is legally important for compliance — users must understand terms in their native language.
  - **Consistent key structure:** All language blocks contain the exact same set of keys, reducing risk of missing translations at runtime.

- **Issues, Bugs & Risks:**
  - **L184, L192, L196–200, L214, L217–219:** French translations lack proper accent marks (`e` instead of `é`, `u` instead of `û`). Examples: `e` at L211 should be `ée`, `Aucune position ne correspond a cette operation` at L217 should use `à` and `opération`. This affects visual quality for French users.
  - **L230, L250, L252, L257, L259, L271, L273, L278, L280, L289, L294–296:** German translations consistently use `ue` instead of `ü` and `ss` vs `ß` ambiguity. `Zuruck` (L230) should be `Zurück`, `uber` (L250/252) should be `über`, `gultige` (L257) should be `gültige`, `ublicht` patterns are missing umlauts. This is a systematic de-accenting approach that degrades native German user experience.
  - **L359:** Italian `questa Operazione` has inconsistent capitalization — should be lowercase `operazione` to match standard Italian prose conventions.
  - **L232:** German `at: 'zu'` — the preposition `zu` differs structurally from English `at` and Romance language `a`. If any consuming code performs string concatenation like ` Viewing + ' at ' + X`, the word order will be wrong in German (German uses different prepositional placement).
  - **L300–365:** The file is truncated at 365 of 1011 lines. The Italian block appears incomplete — missing the final `Accept` key and potentially additional language blocks (the header at L5 mentions "all 15 app languages" but only 5 languages are shown in this segment).

- **Recommended Changes & Improvements:**
  - **Fix accent marks:** Correct French translations to use proper accented characters (`é`, `è`, `à`, `û`, `ô`) throughout (L158–228) and German translations to use `ü`, `ö`, `ä`, `ß` (L229–299). If de-accenting is intentional for encoding safety, document this decision explicitly and verify RTL/LTR rendering compatibility.
  - **L359:** Fix Italian capitalization: `questa Operazione` → `questa operazione`.
  - **Add runtime validation:** Consider adding a dev-time assertion that verifies all language blocks have the exact same key set to catch missing translations early.
  - **Consider L232:** Document whether `at: 'zu'` is correct for German concatenation contexts or if the consuming UI code needs word-order flexibility for localized prepositions.
  - **Ensure file completeness:** Verify the full file (through line 1011) contains all 15 languages promised in the header comment (L5) and that no language block is accidentally truncated or missing.


---
<!-- chunk:m09-c033 in=7701 out=1764 verified=true -->

## `src/i18n/surfaces/tradeScreensSurface.ts` (Lines 366–637 of 1011)

- **Purpose:** This file slice contains internationalization (i18n) translation strings for the trade screens surface of the RTX5 mobile trading application, specifically covering Italian (tail end), Russian (ru), Turkish (tr), Arabic (ar), and Hindi (hi) locale blocks. It provides localized text for position management, trade order workflows (one-click trading, close-by, bulk operations), SL/TP validation messages, error handling, and user confirmation dialogs.

- **Why We Use It:** 
  - This i18n surface enables multi-language support for trading operations across multiple locales (Italian, Russian, Turkish, Arabic, Hindi), which is critical for a global trading terminal.
  - Translation keys map to English source strings, following standard i18n patterns where the English key serves as the lookup identifier.
  - The strings cover critical trading workflows including position closing, SL/TP validation, one-click trading activation, and bulk operations—core functionality of the RTX5 trading platform.
  - Multiple language support is essential for regulatory compliance and user accessibility in international markets.

- **Line-by-Line & Comment Walkthrough:**
  - **L366–370:** Italian translation completion for one-click trading risk disclaimer ("Accetti tutti i rischi..."), terms acceptance label ("Accetto questi Termini e Condizioni"), and Accept button label ("Accetta"). Line 370 closes the Italian translation object.
  - **L371–410:** Russian locale object begins with key translations for navigation ("Назад" = Go back), loading states ("Загрузка позиции..." = Loading position...), position viewing states ("Нет открытой позиции" = No open position), and SL/TP validation messages including point distance requirements and broker execution notes. Lines 386–396 contain interpolation placeholders `{points}` and `{price}` for dynamic SL/TP validation error messages.
  - **L411–441:** Russian translations for position error handling ("Ошибка позиции"), position ticket loading errors ("Тикет позиции ещё загружается..."), valid session requirements ("В приложении нет действительной локальной торговой сессии..."), close-by pairing functionality ("встречное закрытие"), bulk operations ("Массовая операция"), and one-click trading mode activation disclaimer ("Вы собираетесь включить режим торговли в один клик..."). Lines 433–440 contain the full one-click trading risk acknowledgment sequence.
  - **L442–512:** Turkish locale object with translations for navigation ("Geri"), loading states ("Pozisyon yukleniyor..."), SL/TP validation ("SL/TP piyasa fiyatindan en az {points} puan uzakta olmalidir..."), error messages ("Kimlik dogrulama hatasi" = Authentication Error), close-by functionality ("Karsilikli kapatma"), bulk operations ("Toplu islem"), and one-click trading activation ("Tek tikla islem modunu etkinlestirmek..."). Note: Turkish translations lack diacritical marks (using plain ASCII instead of Turkish special characters like ı, ş, ğ).
  - **L513–583:** Arabic locale object with RTL script translations including navigation ("رجوع"), loading states ("جارٍ تحميل المركز..."), SL/TP validation ("يجب أن يبعد SL/TP عن سعر السوق..."), authentication errors ("خطأ في المصادقة"), close-by operations ("الإغلاق المتبادل"), bulk operations ("عملية جماعية"), and one-click trading mode ("التداول بنقرة واحدة"). Lines 575–582 contain Arabic legal disclaimers for one-click trading activation.
  - **L584–637:** Hindi locale object with Devanagari script translations including navigation ("वापस जाएं"), loading states ("पोजीशन लोड हो रही है..."), SL/TP validation ("SL/TP बाज़ार मूल्य से कम से कम {points} पॉइंट दूर..."), authentication errors ("प्रमाणीकरण त्रुटि"), and position management terminology. Lines 630–637 show partial Hindi translations for close-by and bulk operation features, ending mid-stream (incomplete slice).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `None in this slice` — This is purely an i18n translation file with no backend communication logic, API calls, or protocol definitions.

- **Strengths:**
  - **L371–441:** Comprehensive Russian translation coverage for all major trading workflows including one-click trading, bulk operations, and error handling.
  - **L442–583:** Multi-locale support for Turkish and Arabic demonstrates internationalization maturity.
  - **L386–396:** Consistent use of interpolation placeholders `{points}` and `{price}` enables dynamic runtime message generation.
  - **L433–440, L504–511, L575–582:** Complete legal disclaimer sequences for one-click trading activation across all locales (Russian, Turkish, Arabic) ensure regulatory compliance.
  - **L513–583:** Proper Arabic RTL script support with domain-specific financial terminology.

- **Issues, Bugs & Risks:**
  - **L442–512 (Turkish):** Lack of Turkish diacritical marks (e.g., "yukleniyor" instead of "yükleniyor", "olmalidir" instead of "olmalıdır") may reduce user trust and professionalism for Turkish speakers. This is a localization quality issue.
  - **L584–637 (Hindi):** Incomplete translation coverage — the slice ends at line 637 mid-way through Hindi translations, suggesting the file continues beyond this segment. This is not a bug but indicates incomplete slice review.
  - **All locales:** Mixed language quality — English loanwords appear in some translations (e.g., Hindi L633: "Close By अनुरोध भेजें" uses English "Close By" instead of Hindi equivalent), which may confuse non-English-speaking users.
  - **L389–396:** Interpolation patterns (`{points}`, `{price}`) must be consistently handled by the i18n runtime; any mismatch between key definitions and runtime substitution will cause display errors.
  - **L433–440:** One-click trading legal disclaimers are critical for regulatory compliance; translation accuracy and completeness are essential. Any missing or incorrect translation could create legal liability.

- **Recommended Changes & Improvements:**
  1. **Turkish diacritical marks (L442–512):** Add proper Turkish special characters (ı, ş, ğ, ö, ç, ü) to improve localization quality: e.g., "yükleniyor" instead of "yukleniyor", "olmalıdır" instead of "olmalidir".
  2. **Hindi terminology consistency (L584–637):** Review and replace English loanwords with proper Hindi financial terminology where available, especially for technical terms like "Close By", "Bulk Operation".
  3. **Translation QA process:** Implement automated i18n key validation to ensure all locale files have matching keys and interpolation placeholders.
  4. **RTL testing:** Add RTL (right-to-left) layout testing for Arabic locale to ensure proper display of financial data and UI elements.
  5. **Legal review:** Have legal team review translated one-click trading disclaimers (L433–440, L504–511, L575–582) for regulatory compliance in each jurisdiction.
  6. **Translation completeness check:** Verify that all translation keys defined in the source language (English) have corresponding translations in all target locales.
  7. **Interpolation testing:** Create unit tests that verify interpolation placeholders `{points}`, `{price}` are correctly substituted at runtime across all locales.
  8. **Localization style guide:** Establish a localization style guide for financial trading terminology to ensure consistency across languages and reduce ambiguity.


---
<!-- chunk:m09-c034 in=7768 out=2157 verified=true -->

## `src/i18n/surfaces/tradeScreensSurface.ts` (Lines 638–917 of 1011)
- **Purpose:** This slice provides Hindi (`hi`), Bengali (`bn`), Chinese (`zh`), Japanese (`ja`), and Korean (`ko`) localizations for trade screens — covering position management, SL/TP validation, bulk operations, and one-click trading mode disclaimers. It extends a larger i18n key-value map keyed by English source strings.
- **Why We Use It:** RTX5 is a multi-locale trading terminal. Each locale block ensures that trading-critical strings (stop-loss warnings, authentication errors, close confirmations) are displayed in the user's language, reducing misoperation risk in financial transactions. These translations are consumed by a runtime i18n lookup function that maps English keys to locale-specific values.

### Line-by-Line & Comment Walkthrough

- **L638–654 (`hi` locale, final entries):** Completes the Hindi translation block. L638 translates "Close {symbol} Positions" — a dynamic key with a `{symbol}` placeholder for bulk position closing. L639–642 translate exposure-related labels (Total Exposure P/L, Active Exposures, Net Exposure USD). L643 is a "no match" message for bulk operations. L644 translates the simulation-queued confirmation message. L645 translates the "Execute Bulk Operation" button. L646–651 translate the One Click Trading mode activation warning, including three separate risk acknowledgment statements and the "I Accept" button (L652). L653 provides the short-form "Accept" label. L654 closes the `hi` block with `},`.

- **L655–725 (`bn` locale):** Bengali translation block. L655 opens `bn: {`. L656–661 translate basic navigation/loading labels ("Go back", "Loading position...", `@`, "Loading symbols...", "No symbols available", "Viewing"). L662–664 translate position status labels ("No open position", "Selected", "live view" message). L665–670 translate SL/TP validation labels and rules including the dynamic `{points}` and `{price}` interpolation templates. L672 translates "No connection". L674–681 translate stop-loss/take-profit directional validation messages for buy/sell positions using `{price}` and `{points}` placeholders. L682 translates "Authentication Error". L683 translates the session invalidation message for position modification. L684–687 translate "Invalid Stop Levels", "SL/TP Not Applied", and the backend unconfirmed-values warning. L688–704 translate close/pair-close operation strings (search, review, close confirmation, close-by functionality, and its session guard). L705–706 translate the Close By session validity message. L707–716 translate bulk operation labels (close sell positions, bulk operation, affected positions, exposures, symbol-specific close, simulated execution, execute button). L717–724 translate the One Click Trading mode activation warnings and terms acceptance dialog. L725 closes `bn` with `},`.

- **L726–796 (`zh` locale):** Simplified Chinese translation block. L726 opens `zh: {`. L727–735 translate basic position/status labels using simplified Chinese trading terminology (持仓 for positions, 品种 for symbols). L736–740 translate SL/TP labels (预计亏损, 预计盈利, 点). L741–751 translate all SL/TP validation rules with proper Chinese punctuation (（）full-width parentheses used correctly for `{price}` interpolation). L752–758 translate error states and the backend unconfirmed-values warning. L759–777 translate close/pair-close/bulk operation strings including对冲平仓 (pair-close/hedge-close terminology). L778–787 translate bulk operation labels using 批量操作 (bulk operation) terminology. L788–795 translate One Click Trading mode warnings and terms (一键交易模式). L796 closes `zh` with `},`.

- **L797–867 (`ja` locale):** Japanese translation block. L797 opens `ja: {`. L798–806 translate basic labels using proper Japanese trading terminology (ポジション for position, 銘柄 for symbol). L807–811 translate SL/TP labels (推定損失, 推定利益, ポイント). L812–822 translate all SL/TP validation rules with correct Japanese trading vocabulary and proper parenthesis handling（full-width（）used for `{price}`). L823–829 translate error states and backend confirmation warnings. L830–848 translate close/pair-close strings using 決済 (settlement/closing) and 反対決済 (opposite/settlement-close) terminology. L849–858 translate bulk operations using 一括操作 terminology. L859–866 translate One Click Trading mode warnings (ワンクリック取引モード). L867 closes `ja` with `},`.

- **L868–917 (`ko` locale, partial):** Korean translation block (incomplete — slice ends before block closes). L868 opens `ko: {`. L869–877 translate basic position/status labels using Korean trading terminology (포지션, 종목). L878–882 translate SL/TP labels (예상 손실, 예상 이익, 포인트). L883–893 translate all SL/TP validation rules with Korean broker terminology. L894–900 translate error states and backend confirmation warnings. L901–916 translate close/pair-close strings using 청산 (clearing/settlement) terminology and 상대 청산 (opposite clearing) for pair-close. L917 translates "Send Close By Request" — the final line in this slice.

### Backend URLs, Endpoints, Protocols & Response Contracts
None in this slice. This file contains only i18n key-value string translations with no URL definitions, HTTP configurations, or protocol specifications.

### Strengths
1. **Comprehensive locale coverage (L638–917):** Five languages (Hindi, Bengali, Chinese, Japanese, Korean) are fully translated with domain-specific trading terminology appropriate for each language (e.g., 持仓/仓位 in Chinese, ポジ션/ポジション in Japanese, 포지션 in Korean).
2. **Consistent key structure:** All locale blocks mirror the same English source keys, ensuring reliable lookup across languages.
3. **Dynamic placeholder preservation:** Template variables like `{symbol}`, `{points}`, and `{price}` are correctly preserved in all translations, enabling runtime interpolation.
4. **Safety-critical translations prioritized:** Authentication errors, session validation messages, and risk acknowledgment dialogs are translated rather than left in English — reducing user confusion in critical trading operations.
5. **Culturally appropriate terminology (L689, L771, L831, L842):** Pair-close uses locale-specific financial terms (对冲平仓, 反対決済, 상대 청산) rather than literal translations, showing domain expertise.

### Issues, Bugs & Risks
1. **Incomplete locale block (L917):** The `ko` locale ends at L917 without a closing `},`. The remaining keys (likely including One Click Trading mode translations, bulk operations, and the final `Accept` key) are cut off. If this is not just a slice boundary issue, the missing translations would cause fallback-to-English behavior for Korean users on critical safety dialogs.
2. **Duplicate key risk across L662 and L663 (bn):** Bengali L662 `'No open position'` and L663 `'Selected'` may conflict with other locale entries if the i18n system doesn't properly scope by locale prefix — though this is likely a non-issue given the nested object structure.
3. **Line numbering gaps suggest source inconsistencies:** Lines 664, 670, 672, 674, 675 appear to skip several intermediate line numbers, suggesting either extraction artifacts or non-contiguous source content that may indicate incomplete coverage between the visible lines.
4. **No fallback mechanism visible:** The file relies on exact English key matching. If the English source string is modified (e.g., punctuation change), all locale lookups for that key will fail silently, potentially showing raw English to non-English users.
5. **Long string fragility (L646, L717, L788, L859):** The One Click Trading warning is a very long English source string. Any minor edit to this string would break translations across all five languages shown here, requiring synchronized updates across the entire i18n file.

### Recommended Changes & Improvements
1. **Verify `ko` locale completeness:** Confirm that lines 918+ exist and include the remaining bulk operation and One Click Trading mode translations for Korean.
2. **Add unit tests for key parity:** Create a test that verifies every locale block has identical key sets, preventing silent fallback failures when new strings are added to English but missed in translations.
3. **Consider key normalization or hash-based lookups:** For very long source strings (like the One Click Trading warnings), consider using shorter, stable identifiers as keys to reduce fragility.
4. **Add runtime fallback logging:** When a translation key is not found, log a warning with the missing key and locale to catch gaps during development rather than at runtime in production.
5. **Extract shared keys into a base translation module:** Common strings like "Go back", "Loading..." appear in every locale block. Consider a shared base module with locale-specific overrides to reduce duplication and maintenance burden.


---
<!-- chunk:m09-c035 in=9049 out=8759 verified=true -->

## `src/i18n/surfaces/tradeScreensSurface.ts` (Lines 918–1011 of 1011)

- **Purpose:** This is the tail-end segment of the trade screens translation surface file, containing Korean (`ko`) and Indonesian (`id`) translation entries. These entries map English source strings (used as i18n lookup keys) to their localized equivalents for the trading UI, covering close-by operations, bulk operations, one-click trading mode, and various trade-related error/status messages.

- **Why We Use It:** This file is part of the i18n (internationalization) subsystem. It provides translated strings for languages that are not the default (English), allowing the app to render trade-related UI labels, prompts, and error messages in the user's preferred language. This surface specifically covers trade screen functionality that is shared across the app's trading interfaces.

- **Line-by-Line & Comment Walkthrough:**
  - **L918–919:** Korean translation for "The app does not have a valid local trading session. Log in again before using Close By." Maps the error message shown when the user's local trading session is invalid during a "Close By" (pair close) operation.
  - **L920:** Korean translation for "Close Sell Positions" — a button or action label for closing sell-side positions.
  - **L921:** Korean translation for "Bulk Operation" — label for bulk/mass trading operations.
  - **L922:** Korean translation for "Close {symbol} Positions" — dynamic template with placeholder for symbol name, e.g., "EURUSD 포지션 청산".
  - **L923:** Korean translation for "Affected Positions" — label showing which positions are affected by a bulk operation.
  - **L924:** Korean translation for "Total Exposure P/L" — label displaying total profit/loss across all exposures.
  - **L925:** Korean translation for "Active Exposures" — label for the count or list of active exposures.
  - **L926:** Korean translation for "Net Exposure (USD)" — label showing net exposure in US dollars.
  - **L927:** Korean translation for "No positions match this operation." — message when no positions match the requested bulk operation filter.
  - **L928:** Korean translation for "Bulk operation simulated and queued for backend execution." — success message after a simulated bulk operation is queued.
  - **L929:** Korean translation for "Execute Bulk Operation" — button label to trigger bulk operation execution.
  - **L930–931:** Korean translation for the One Click Trading activation warning paragraph, explaining that activating this mode means agreeing to binding order submission behavior.
  - **L932–933:** Korean translation for the warning that no subsequent confirmation prompts will appear after one-click mode is activated.
  - **L934–935:** Korean translation for the risk acceptance clause — user agrees to all risks including errors/omissions in order submission.
  - **L936:** Korean translation for "I Accept these Terms and Conditions" — checkbox/button label for terms acceptance.
  - **L937:** Korean translation for "Accept" — short button label.
  - **L938:** Closing brace for the Korean (`ko`) translation object.
  - **L939:** Opening of the Indonesian (`id`) translation object.
  - **L940:** Indonesian translation for "Go back" — navigation back button.
  - **L941:** Indonesian translation for "Loading position..." — loading state indicator.
  - **L942:** Indonesian translation for "at" — preposition used in position descriptions.
  - **L943:** Indonesian translation for "Loading symbols..." — loading indicator for symbol lists.
  - **L944:** Indonesian translation for "No symbols available" — empty state message.
  - **L945:** Indonesian translation for "Viewing" — label prefix for viewing status.
  - **L946:** Indonesian translation for "No open position" — message when no position exists.
  - **L947:** Indonesian translation for "Selected" — label for selected items.
  - **L948:** Indonesian translation for "live view. No open position on this symbol." — combined status message about the live view and no open position.
  - **L949:** Indonesian translation for "Not set" — placeholder for unset values like SL/TP.
  - **L950:** Indonesian translation for "Distance" — label for distance between price levels.
  - **L951:** Indonesian translation for "Est. Loss" — estimated loss label for SL/TP calculations.
  - **L952:** Indonesian translation for "Est. Profit" — estimated profit label for SL/TP calculations.
  - **L953:** Indonesian translation for "pts" — abbreviation for points/pips.
  - **L954–955:** Indonesian translation for the SL/TP minimum distance validation message with `{points}` placeholder, explaining broker-executed orders.
  - **L956:** Indonesian translation for "No connection" — network error status message.
  - **L957–958:** Indonesian translation for the stop loss validation message for buy positions, including `{points}` and `{price}` placeholders.
  - **L959–960:** Indonesian translation for the stop loss validation message for sell positions, with `{points}` and `{price}` placeholders.
  - **L961–962:** Indonesian translation for the take profit validation message for buy positions, with placeholders.
  - **L963–964:** Indonesian translation for the take profit validation message for sell positions, with placeholders.
  - **L965:** Indonesian translation for "Authentication Error" — error dialog title.
  - **L966–967:** Indonesian translation for the session validation message during position modification.
  - **L968:** Indonesian translation for "Invalid Stop Levels" — error dialog title for invalid stop configurations.
  - **L969:** Indonesian translation for "SL/TP Not Applied" — warning title when stop loss/take profit values were not applied after a modify request.
  - **L970–971:** Indonesian translation for the message explaining the backend accepted the modify request but didn't confirm SL/TP values, advising refresh.
  - **L972:** Indonesian translation for "Search symbols..." — placeholder text in a search input field.
  - **L973:** Indonesian translation for "Review and confirm closing order" — confirmation dialog title.
  - **L974:** Indonesian translation for "Open Price" — label for position open price.
  - **L975:** Indonesian translation for "Current Price" — label for current market price.
  - **L976:** Indonesian translation for "Real-time P/L" — label for real-time profit/loss display.
  - **L977:** Indonesian translation for "Order Ticket" — label for order ticket details.
  - **L978:** Indonesian translation for "Close order submitted. Position closed successfully." — success message after position close.
  - **L979:** Indonesian translation for "Position Error" — error dialog title.
  - **L980–981:** Indonesian translation for the error message when position ticket is still loading, advising the user to return and re-select.
  - **L982–983:** Indonesian translation for the session validation message during position close operation.
  - **L984:** Indonesian translation for "Select a matching position to pair-close." — instruction for close-by pairing.
  - **L985:** Indonesian translation for "Source Position" — label for the source position in a pair-close.
  - **L986:** Indonesian translation for "No matching positions available for close-by." — message when no positions match the close-by filter.
  - **L987:** Indonesian translation for "Close-by request completed successfully." — success message after close-by request.
  - **L988:** Indonesian translation for "Send Close By Request" — button label for sending close-by request.
  - **L989–990:** Indonesian translation for the session validation error during Close By operation.
  - **L991:** Indonesian translation for "Close Sell Positions" — action label for closing sell positions.
  - **L992:** Indonesian translation for "Bulk Operation" — label for bulk operations section.
  - **L993:** Indonesian translation for "Close {symbol} Positions" — template with symbol placeholder.
  - **L994:** Indonesian translation for "Affected Positions" — label for affected positions in bulk operation.
  - **L995:** Indonesian translation for "Total Exposure P/L" — label for total exposure profit/loss.
  - **L996:** Indonesian translation for "Active Exposures" — label for active exposures count.
  - **L997:** Indonesian translation for "Net Exposure (USD)" — label for net exposure in USD.
  - **L998:** Indonesian translation for "No positions match this operation." — message when no positions match the operation.
  - **L999:** Indonesian translation for "Bulk operation simulated and queued for backend execution." — simulation success message.
  - **L1000:** Indonesian translation for "Execute Bulk Operation" — button label for executing bulk operation.
  - **L1001–1002:** Indonesian translation for the One Click Trading mode activation warning.
  - **L1003–1004:** Indonesian translation for the no-subsequent-confirmation warning in one-click mode.
  - **L1005–1006:** Indonesian translation for the risk acceptance clause in one-click mode.
  - **L1007:** Indonesian translation for "I Accept these Terms and Conditions" — terms acceptance label.
  - **L1008:** Indonesian translation for "Accept" — short accept button label.
  - **L1009:** Closing brace for the Indonesian (`id`) translation object.
  - **L1010:** Closing brace for the entire `tradeScreensSurface` export object.
  - **L1011:** Empty trailing line (end of file).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. These are purely UI translation strings.

- **Strengths:**
  - **Parallel structure maintenance (L918–938 vs L939–1008):** The Korean and Indonesian sections mirror the English and other language sections exactly, ensuring key parity across locales.
  - **Dynamic placeholder preservation (L922, L954–964, L993):** `{symbol}`, `{points}`, and `{price}` placeholders are consistently maintained in translated strings, enabling runtime interpolation.
  - **Comprehensive error message coverage (L965–971, L979–983):** All trade-related error states (authentication errors, invalid stops, SL/TP not applied, position loading failures) have translations, reducing the chance of untranslated strings appearing in the UI.

- **Issues, Bugs & Risks:**
  - **Potential duplicate key risk across languages (general):** The file relies on structural discipline. If a key in one language section is missing or diverges from the canonical English key, the `t()` fallback will return the English key rather than a native translation. There is no automated parity check visible in this segment.
  - **One-click trading legal text sensitivity (L930–935, L1001–1006):** These legal disclaimers about binding order submission and risk acceptance are critical for regulatory compliance. If translations are inaccurate, users may not understand the binding nature of their orders, creating legal/liability risk.

- **Recommended Changes & Improvements:**
  - **Add automated key-parity validation:** Create a test that ensures every language object in this surface has the exact same set of keys, preventing missing or orphaned translations.
  - **Legal text review process:** Establish a review workflow for the one-click trading and bulk operation legal disclaimers in non-English locales to ensure regulatory accuracy.

---

## `src/i18n/translations.ts` (Lines 1–215 of 215)

- **Purpose:** This is the master i18n (internationalization) module for the RTX5 mobile app. It manages a lazy-loading, memory-aware translation system that supports 15 languages. It combines core translations with feature-specific "surface" modules (OTA, chart tools, market info, settings, trade screens, bug report) and provides a unified `translate()` function and a `DICTIONARIES` map that is lazily resolved per language code.

- **Why We Use It:** This module is the central translation infrastructure consumed by all UI components via `useTranslation()`. The lazy-loading architecture is critical for startup performance: English sessions (the default) hit a zero-allocation fast path, while non-English languages lazily `require()` external surface tables on demand. Memory pressure management via dictionary eviction prevents heap exhaustion on memory-constrained mobile devices (particularly problematic for Hermes on Android).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment explaining the purpose: master translation dictionary for 15 supported languages. Documents the lookup pattern (`t('Login')` uses English text as key) and the fallback behavior (missing translations fall back to English keys).
  - **L16–30:** JSDoc for the module's architecture. Explains the memory optimization strategy: English uses `en[key] ?? key` zero-allocation path; non-English languages lazily `require()` surface tables once and cache them; inactive language caches are evicted under memory pressure. The ~455 KB external surface modules are only loaded for non-English sessions.
  - **L31:** Imports `LanguageCode` type from the user preferences state module — establishes the type contract for valid language codes.
  - **L32:** Imports `registerMemoryPressureListener` — hooks into the app's memory pressure management system to enable dictionary eviction.
  - **L34–41:** Type definition `ExternalTranslationSurfaces` — a readonly type declaring 6 external surface modules, each being a `Record<LanguageCode, Dictionary>`. These surfaces (otaSurface, chartToolsSurface, marketInfoSurface, settingsInfoSurface, tradeScreensSurface, bugReportSurface) contain feature-specific translations that are lazily loaded.
  - **L43:** Module-level cache variable `cachedExternalSurfaces` — holds the lazily-loaded external surface tables, initialized to `null` to indicate unloaded state.
  - **L45–70:** `getExternalTranslationSurfaces()` function — lazily loads all 6 external translation surface modules using `require()` (not `import`) to defer module evaluation until first non-English translation access. Uses eslint-disable comments for `no-require-imports` since lazy loading is intentional. Each surface is destructured and cached. After first load, subsequent calls return the cached result.
  - **L72:** Export type alias `TranslationKey = string` — defines the type for translation lookup keys.
  - **L74:** Export type alias `Dictionary = Partial<Record<string, string>>` — defines a partial record mapping string keys to string values.
  - **L76–92:** `SUPPORTED_LANGUAGES` constant — array of 15 language descriptors with `code`, `nativeName`, and `englishName`. Covers English, Spanish, Portuguese, French, German, Italian, Russian, Turkish, Arabic, Hindi, Bengali, Chinese, Japanese, Korean, and Indonesian. This is the authoritative list of supported locales.
  - **L94:** `DEFAULT_LANGUAGE` constant set to `'en'` — the fallback language when no user preference is set or when language resolution fails.
  - **L95:** `SUPPORTED_LANGUAGE_CODES` — a `Set<LanguageCode>` derived from `SUPPORTED_LANGUAGES` for O(1) lookup during validation.
  - **L97–99:** `isLanguageCode()` function — type guard that checks if a value is a string and exists in the supported language codes set. Used for runtime validation of language codes.
  - **L101–103:** `normalizeLanguageCode()` function — returns the value itself if it's a valid language code, otherwise falls back to `DEFAULT_LANGUAGE` ('en'). This ensures graceful degradation for invalid/unknown language values.
  - **L105:** `TRANSLATABLE_ACCOUNT_CARD_NAMES` — a Set containing known account card names that should be translated: 'Account', 'Standard', 'Demo', 'Real', 'Contest', 'Live'. This whitelist prevents arbitrary account names from being accidentally translated.
  - **L107–120:** `translateAccountCardName()` function — translates account card display names. First checks if the trimmed name is in the whitelist (L110). Then handles the "Account <suffix>" pattern (L114-117) by extracting the suffix and prepending the translated "Account" word. Falls back to returning the original name for unrecognized patterns.
  - **L122–125:** English dictionary (`en`) — minimal dictionary containing only spelling fixes (e.g., "Economic Calender" → "Economic Calendar"). English keys are used verbatim for most lookups since English is the source language.
  - **L127:** `mergedDictionaryCache` — partial record cache holding merged translation dictionaries per language code. This is the primary cache for non-English translations.
  - **L128:** `activeNonEnglishLanguage` — tracks the last-resolved non-English language code for memory pressure eviction decisions.
  - **L130–163:** `resolveLanguageDictionary()` function — the core dictionary resolution logic. For English ('en'), returns the minimal `en` dictionary immediately (L131-133). For non-English languages, first checks the cache (L134-138). On cache miss, lazily `require()`s core translations (L139-141), gets external surfaces (L142), then merges multiple core sections (base, analytics, chartProperties, app, screen, languagePreference, accountAndHistoryDetail, calculator, liveUi, chartRuntime, accountAccess) with external surface sections (tradeScreensSurface, chartToolsSurface, marketInfoSurface, settingsInfoSurface) (L143-159). Result is cached and `activeNonEnglishLanguage` is updated (L160-162).
  - **L165–176:** `evictUnusedTranslationDictionaries()` exported function — iterates all keys in `mergedDictionaryCache` and deletes entries not matching the `retained` language. Uses `keepLanguage ?? activeNonEnglishLanguage` to determine what to retain. This is called during memory pressure events and after language switches.
  - **L178–181:** `getCachedTranslationDictionaryCount()` diagnostic helper — returns the count of cached non-English dictionaries for testing/debugging purposes.
  - **L183–187:** Memory pressure listener registration — calls `evictUnusedTranslationDictionaries()` when triggered with 'memoryWarning' or 'background' reasons, passing the currently active non-English language to prevent eviction of the language currently in use.
  - **L189–198:** `DICTIONARIES` export — a Record built using `Object.defineProperty()` with getter-backed lazy resolution. Each language code gets a getter that calls `resolveLanguageDictionary(code)` on access, avoiding eager allocation of all 15 merged language tables at module load time. Properties are enumerable but non-configurable.
  - **L200:** `isRTL()` helper — returns `true` for Arabic language code, used to determine text direction for RTL layout.
  - **L202–214:** `translate()` exported function — the main translation entry point. For English, returns `en[key] ?? key` (L204-206). For non-English languages, performs a cascading lookup: first checks `otaSurface` (L209), then falls back to the merged dictionary (L210), then checks `bugReportSurface` (L211), and finally falls back to the raw key itself (L212). The `??` chains ensure graceful degradation — any missing translation returns the English source string rather than `undefined`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side i18n infrastructure.

- **Strengths:**
  - **Lazy loading architecture (L43–70):** External translation surfaces are only loaded when a non-English language is actually needed, saving ~455 KB of memory for English-only sessions.
  - **Memory pressure management (L183–187):** Automatically evicts unused language dictionaries when the OS sends memory warnings, preventing heap exhaustion on resource-constrained devices.
  - **Cascading fallback chain (L208–213):** The triple-fallback (`otaSurface ?? mergedDict ?? bugReportSurface ?? key`) ensures that even if a translation is missing from one surface, the system can find it elsewhere or gracefully display the English key.
  - **Account card name translation (L107–120):** Handles the "Account <suffix>" pattern specially, allowing dynamic account names to be partially translated while preserving non-translatable suffixes.
  - **Getter-based DICTIONARIES (L191–198):** Using `Object.defineProperty` with lazy getters is a creative pattern that maintains API compatibility (`DICTIONARIES[code]`) while deferring actual dictionary resolution until access time.
  - **`isLanguageCode` type guard (L97–99):** Provides runtime validation with type narrowing, preventing invalid language codes from causing downstream errors.

- **Issues, Bugs & Risks:**
  - **Race condition on `cachedExternalSurfaces` (L45–70):** If two concurrent calls to `getExternalTranslationSurfaces()` happen (unlikely in single-threaded JS, but possible with async/react patterns), the `require()` calls could execute redundantly. In practice, Hermes is single-threaded so this is low risk, but the lack of a mutex-like guard is worth noting.
  - **`evictUnusedTranslationDictionaries` deletes entries with `delete` (L173):** Using the `delete` operator on a plain object can cause hidden class changes in V8/Hermes, potentially deoptimizing subsequent property access patterns. This is a minor but real concern in performance-critical mobile runtimes.
  - **Hard-coded merge order in `resolveLanguageDictionary` (L143–159):** The spread order (`...core.base`, `...core.analytics`, ..., `...external.tradeScreensSurface[code]`, etc.) determines precedence when keys overlap across surfaces. If a key exists in both `core.base` and `external.tradeScreensSurface`, the external surface wins. This implicit precedence is fragile — if surfaces are added or reordered, translation behavior could silently change.
  - **`translate()` lookup order asymmetry (L208–213):** The lookup order is `otaSurface → mergedDict → bugReportSurface → key`. However, `otaSurface` and `bugReportSurface` are separate from the merged dictionary created in `resolveLanguageDictionary()`. This means OTA-specific strings and bug-report strings are looked up separately, while all other surfaces are merged together. If the same key exists in multiple surfaces, the lookup priority depends on which surfaces are checked first.
  - **`TRANSLATABLE_ACCOUNT_CARD_NAMES` is a hardcoded whitelist (L105):** If new account card names are added to the backend, they won't be translated unless this whitelist is manually updated. This creates a maintenance coupling between the backend account naming scheme and this frontend constant.
  - **`en` dictionary is minimal (L122–125):** Only contains a single spelling fix. If the English source text ever changes (e.g., a typo is corrected in the source key), the `en` dictionary won't automatically pick up the change. The system relies on the English key being used directly as both the key and the value.

- **Recommended Changes & Improvements:**
  - **Document the merge precedence explicitly:** Add inline comments in `resolveLanguageDictionary()` explaining why each spread section is in its current order and which sections take priority.
  - **Consider using `Map` instead of plain object for `mergedDictionaryCache`:** Maps avoid hidden class deoptimization from `delete` operations and provide cleaner iteration semantics.
  - **Add a test for `evictUnusedTranslationDictionaries`:** Ensure that eviction works correctly for all edge cases (e.g., evicting all non-English languages, evicting the active language, re-loading after eviction).
  - **Make `TRANSLATABLE_ACCOUNT_CARD_NAMES` configurable or derive it from backend metadata:** Rather than hardcoding, consider receiving translatable account names from the backend to avoid maintenance coupling.

---

## `src/i18n/useTranslation.ts` (Lines 1–36 of 36)

- **Purpose:** A React hook that provides the `t()` translation function, current language code, and a `setLanguage()` mutator to React components. It bridges the persisted user preferences store with the translation engine defined in `translations.ts`.

- **Why We Use It:** This hook is the primary consumer-facing API for i18n in RTX5 React components. It abstracts away the complexity of language normalization and dictionary lookup, exposing a simple interface: `{ t, language, setLanguage }`. Components use `t('Some Key')` to get translated strings and `setLanguage('es')` to change the app language. This pattern ensures consistent translation behavior across all screens and centralizes language state management.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–10:** JSDoc comment explaining usage pattern: `const { t, language, setLanguage } = useTranslation()` and `t()` falls back to English keys when translations are missing, preventing empty cells in the UI.
  - **L11:** Imports `useCallback` from React — used to memoize the `setLanguage` and `t` callbacks to prevent unnecessary re-renders in consuming components.
  - **L12:** Imports `useUserPreferences` — the Zustand (or similar) state store that holds the persisted user language preference and language setter function.
  - **L13:** Imports `normalizeLanguageCode`, `translate`, and `TranslationKey` type from `translations.ts` — brings in the core translation infrastructure.
  - **L15:** Function signature `useTranslation()` — the hook definition.
  - **L16:** `storedLanguage` — subscribes to the `language` property from the user preferences store using a selector pattern `(s) => s.language`. This means the component re-renders when the stored language changes.
  - **L17:** `setStoredLanguage` — subscribes to the `setLanguage` function from the user preferences store. This is the store's mutation function for changing the language.
  - **L18:** `language` — normalizes the stored language through `normalizeLanguageCode()` to ensure invalid values fall back to 'en'. This is critical because the stored value could be corrupted or contain an unsupported language code.
  - **L20–25:** `setLanguage` callback — a memoized function that normalizes the input language code before delegating to `setStoredLanguage`. The `useCallback` dependency array includes `setStoredLanguage` to ensure the callback is recreated when the store's setter changes. This prevents stale closure issues.
  - **L27–32:** `t` callback — a memoized translation function that takes a `TranslationKey | string` and returns the translated string by calling `translate(key, language)`. The `useCallback` dependency array includes `language` so the function is recreated when the language changes, ensuring translations always reflect the current language.
  - **L34:** Return object `{ t, language, setLanguage }` — exposes the three values consumers need: the translation function, the current language code, and the language setter.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a client-side React hook.

- **Strengths:**
  - **Memoization with `useCallback` (L20–32):** Both `setLanguage` and `t` are wrapped in `useCallback`, preventing unnecessary re-renders in components that destructure these values.
  - **Input normalization (L18, L22):** Both the current language and the language setter normalize inputs through `normalizeLanguageCode()`, preventing invalid language codes from causing errors.
  - **Clean API surface (L34):** Returns a minimal, well-documented interface that components can easily consume.
  - **Store integration pattern (L16–17):** Uses selector-based store subscriptions, which is the recommended pattern for Zustand/Redux-like stores to avoid unnecessary re-renders.

- **Issues, Bugs & Risks:**
  - **No error boundary for missing translations (L29):** If `translate()` returns `undefined` (which it shouldn't given the fallback chain in `translations.ts`, but could happen if the key is `undefined`), the component would render `undefined` as text. The fallback to English key in `translate()` mitigates this, but there's no explicit handling.
  - **Dependency array completeness (L24, L31):** The `setLanguage` callback depends on `setStoredLanguage`, and `t` depends on `language`. These are correct, but if `useUserPreferences` store structure changes, these dependencies might become stale.

- **Recommended Changes & Improvements:**
  - **Add runtime validation for `t()` input:** Consider adding a development-mode warning when `t()` is called with an empty string or `undefined` key, to catch missing translations early.
  - **Consider memoizing the entire return object:** If consumers destructure `{ t, language, setLanguage }` in dependency arrays, the return object itself changes on every render. A `useMemo` wrapper could stabilize the object identity.

---

## `src/utils/accountCurrency.ts` (Lines 1–174 of 174)

- **Purpose:** Provides utility functions for parsing backend numeric amounts, resolving account currency codes and decimal precision, and formatting monetary values for display in the UI. Handles edge cases like comma-formatted strings, money envelope objects, floating-point noise, and unknown currency codes gracefully.

- **Why We Use It:** This module is used across the app's account summary screens, trade screen balance/equity/margin readouts, order ticket margin previews, and history totals. It ensures consistent monetary formatting (space-grouped thousands, correct decimal places, optional +/- signs) across all financial displays. The `METRIC_UNAVAILABLE` sentinel provides a blank fallback when account metrics aren't yet loaded.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–20:** File header comment explaining the purpose: parsing backend numeric amounts, detecting currency codes/decimal scales, and formatting account money values. Documents UI connection points: account summary headers, trade screen readouts, order ticket previews, history totals. Explains `METRIC_UNAVAILABLE` as a blank fallback string and `readBackendNumber` as a pure data-parsing helper.
  - **L23:** `METRIC_UNAVAILABLE` constant — empty string sentinel used when an account metric is unavailable for UI display. This allows UI components to render nothing instead of "undefined" or "NaN".
  - **L25–53:** `readBackendNumber()` function — safely extracts a finite JavaScript number from various backend value types.
    - **L28–30:** Immediately rejects `null`, `undefined`, empty strings, and booleans to prevent coercion to 0 or 1 (which would produce incorrect financial displays).
    - **L33–35:** If already a number, returns it only when finite (rejects `NaN` and `±Infinity`).
    - **L38–44:** If a string, trims whitespace, strips thousands commas (`/g` global flag), parses with `Number()`, and returns only if finite. This handles comma-formatted strings like "1,234.56".
    - **L47–49:** If an object with an `amount` property (money envelope pattern), recursively unwraps `.amount` through `readBackendNumber()`. This handles `{ amount: "123.45", currency: "USD" }` objects from the backend.
    - **L52:** Returns `undefined` for any other value type that can't be converted to a finite number.
  - **L55–66:** `parseCurrencyDigitsCandidate()` internal helper — validates whether a value is a valid integer decimal precision between 0 and 18. Uses `readBackendNumber()` for parsing, then checks for integer, non-negative, and ≤18 constraints. Returns `null` for invalid candidates.
  - **L68–90:** `resolveAccountCurrency()` function — resolves a normalized uppercase currency code from either a string or an account object.
    - **L71–73:** If given a string, trims and uppercases it for consistent display.
    - **L76–86:** If given an object, checks `currency` first, then `accountCurrency`, defaulting to empty string. Casts to `Record<string, unknown>` for safe property access.
    - **L89:** Returns empty string when no currency code can be resolved.
  - **L92–142:** `resolveAccountCurrencyDigits()` function — determines decimal places for money formatting with a priority chain.
    - **L98–103:** Priority 1: Uses `explicitDigits` if provided and valid (via `parseCurrencyDigitsCandidate`).
    - **L106–108:** Priority 2: If first argument is a number, validates and returns it.
    - **L111–120:** Priority 3: Checks `currency_digits` or `currencyDigits` on account objects.
    - **L123–138:** Priority 4: Falls back to ISO-4217 standard fraction digits via `Intl.NumberFormat`. Validates the currency code format (`/^[A-Z]{3}$/`), then uses `resolvedOptions().maximumFractionDigits`. Catches `RangeError` for unknown 3-letter codes.
    - **L141:** Returns `null` when no valid digit precision could be determined.
  - **L144–173:** `formatAccountAmount()` function — formats numeric amounts for UI display.
    - **L151–153:** Returns empty string if amount is not a finite number or digits is null (invalid inputs).
    - **L156–157:** Applies floating-point noise threshold: `Math.pow(10, -(digits + 2))`. If the absolute value is smaller than this threshold, treats it as zero to prevent "-0.00" from rendering.
    - **L160:** Determines sign character: '+' when `showSign` is true and value is positive, '-' for negative, '' for zero.
    - **L163:** Formats absolute value using `toFixed(digits)` for exact decimal precision.
    - **L166:** Splits into whole and fractional parts to apply thousand separators only to the integer part.
    - **L169:** Groups every 3 digits of the whole number with spaces using regex `/\B(?=(\d{3})+(?!\d))/g` (MT5 convention: "10 000.00").
    - **L172:** Reassembles sign, grouped integer, and optional fraction: `sign + groupedWhole.fraction` or `sign + groupedWhole`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a utility module.

- **Strengths:**
  - **Defensive parsing (L28–53):** `readBackendNumber()` handles multiple backend value formats (raw numbers, comma-formatted strings, envelope objects) with explicit rejection of dangerous types (null, booleans).
  - **Recursive envelope unwrapping (L47–49):** Handles nested `{ amount }` objects recursively, which is essential for backend payloads that wrap monetary values in envelope structures.
  - **Floating-point noise threshold (L156–157):** Prevents "-0.00" from appearing in the UI by treating very small floating-point values as exact zero. The threshold `10^-(digits + 2)` is mathematically sound.
  - **Intl.NumberFormat fallback (L123–138):** Uses the built-in `Intl.NumberFormat` to determine decimal places for ISO-4217 currency codes, providing a standards-based fallback when backend doesn't specify digits.
  - **Space-grouped thousands (L169):** Follows MT5 convention for number formatting, which is expected by traders familiar with MetaTrader platforms.
  - **Priority chain in `resolveAccountCurrencyDigits` (L98–141):** The four-priority fallback chain (explicit digits → numeric argument → account object fields → Intl.NumberFormat) provides maximum flexibility for different calling contexts.

- **Issues, Bugs & Risks:**
  - **Regex performance for large numbers (L169):** The regex `/\B(?=(\d{3})+(?!\d))/g` is applied to the whole number part. For extremely large numbers (e.g., 15+ digits), this could be slow, though this is unlikely in practice for account balances.
  - **`Intl.NumberFormat` browser/runtime compatibility (L126–129):** Not all JavaScript runtimes (particularly older Hermes versions) fully support `Intl.NumberFormat` with currency options. The `try/catch` on L134 mitigates this, but the fallback behavior (returning `null`) might cause downstream display issues.
  - **No validation for `digits` parameter in `formatAccountAmount` (L145–173):** The function accepts `digits: number | null` but doesn't validate that `digits` is a non-negative integer. If `digits` is a negative number or non-integer, `toFixed(digits)` could produce unexpected results or throw.
  - **`resolveAccountCurrency` returns empty string for invalid input (L89):** While this is documented, callers might not expect an empty string currency code. Downstream code that uses this for `Intl.NumberFormat` would fail with an empty string.
  - **Locale inconsistency in `Intl.NumberFormat` (L126):** Uses `'en-US'` locale for currency formatting to get `maximumFractionDigits`, but the actual display formatting uses space-grouped thousands (not locale-specific). This could cause inconsistency if the user's locale uses different decimal/thousands separators.

- **Recommended Changes & Improvements:**
  - **Add validation for `digits` in `formatAccountAmount`:** Ensure `digits` is a non-negative integer before calling `toFixed()`, returning empty string or a default value otherwise.
  - **Add unit tests for edge cases:** Test `readBackendNumber` with edge cases like `"NaN"`, `"Infinity"`, `"-Infinity"`, very large numbers, and deeply nested envelope objects.
  - **Document the expected `digits` range:** Add a comment specifying that `digits` should be between 0 and 18, matching the validation in `parseCurrencyDigitsCandidate`.
  - **Consider caching `resolveAccountCurrencyDigits` results:** If called frequently with the same account object, caching could improve performance. However, this should be weighed against the simplicity of the current implementation.


---
<!-- chunk:m09-c036 in=9546 out=4592 verified=true -->

## `src/utils/accountMetrics.ts` (Lines 1–650 of 789)

- **Purpose:** This file is a comprehensive account metrics utility module for the RTX5 mobile trading application. It unwraps, validates, normalizes, and merges financial account metrics (balance, credit, equity, margin, free margin, margin level, floating P/L, and unrealized P/L) from heterogeneous backend payloads—both REST responses and WebSocket snapshots. It enforces strict monotonic ordering via 20-digit `publication_token` fields, guards against cross-broker and cross-login contamination, and detects stale or invalid payloads through timestamp validation and status flag inspection.

- **Why We Use It:** This module sits at the data layer between the raw backend payload parser and the UI components (Trade screen summary header, History summary rows, account cards). It provides a single normalization layer that handles all the variation in backend field naming conventions, envelope nesting patterns, and stale-data detection logic, so the UI can trust a consistent shape. The `hasBackend*` boolean flags exist so the UI can distinguish a real zero from a missing field. The publication-token ordering prevents stale WebSocket snapshots from overwriting fresher ones, which is critical in a live trading environment where outdated margin data could mislead traders.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–4:** File header comment block identifying the file path as `src/utils/accountMetrics.ts` within the RTX5 codebase.

  - **L5–21:** Detailed module-level comment explaining the file's purpose in plain language: unwrapping/validating/normalizing/merging financial account metrics. It documents the UI connection points (`TradeSummaryHeader`, History summary rows, account cards) and notes that internal envelope unwrapping and token comparison are pure state/data-layer logic not touching UI elements. The comment on L17 notes returning `null` for missing/stale metrics so the UI hides or blanks unverified numbers instead of flashing fake zeros.

  - **L23–27:** Import block pulling in `readBackendNumber`, `resolveAccountCurrency`, and `resolveAccountCurrencyDigits` from `./accountCurrency`. These are utility functions for safely reading numeric backend values and resolving currency metadata.

  - **L30–39:** `TradeAccountMetrics` interface with nullable fields (`number | null`) for `balance`, `credit`, `equity`, `margin`, `freeMargin`, `marginLevel`, `floatingPnL`, and `unrealizedPL`. The `null` means unavailable/hidden in UI, allowing consumers to conditionally render or blank out missing metrics.

  - **L42–69:** `NormalizedAccountMetrics` interface extending beyond the simple nullable model. It has non-nullable numeric fields (L43–50) for the core metrics, plus `hasBackend*` boolean flags (L51–58) indicating whether each metric was actually present in the backend response. It also includes optional metadata fields: `currency` (L59), `currencyDigits` (L60), `leverage` (L61), `publicationToken` (L62), `metricsStatus` (L63 — either `'ok'` or `'unavailable'`), `calculatedAt` (L64), `asOf` (L65), `sourceAsOf` (L66), `brokerId` (L67), and `login` (L68). This richer shape enables the UI to reason about data quality and provenance.

  - **L72–110:** `OUTER_METADATA_KEYS` — a `const` assertion array of metadata property names that must be preserved when unwrapping nested metric objects. It includes both snake_case and camelCase variants of tokens, versions, status flags, timestamps, broker/account IDs, login, currency, leverage, name, and group. This covers the expected variation in backend naming conventions across different endpoints.

  - **L113–122:** `ENVELOPE_WRAPPER_KEYS` — known wrapper property names under which backend endpoints nest account metrics. Includes `'account_metrics'`, `'accountMetrics'`, `'metrics'`, `'account'`, `'summary'`, `'data'`, `'payload'`, and `'result'`. This allows the unwrapping logic to drill through various API response structures.

  - **L125–158:** Priority-ordered candidate field names for each financial metric: `BALANCE_KEYS` (L125), `CREDIT_KEYS` (L126 — includes `credit_bonus` and `bonus`), `EQUITY_KEYS` (L127), `MARGIN_KEYS` (L128), `FREE_MARGIN_KEYS` (L130–136 — includes `free_margin_amount`, `margin_free`, `margin_available`), `FLOATING_PNL_KEYS` (L138–145 — includes `profit`, `unrealizedPL`, `unrealized_pl`, `unrealizedPnL`), and `MARGIN_LEVEL_KEYS` (L147). `ALL_METRIC_KEYS` (L150–158) is a spread-combined list of all above keys used to detect whether an object already contains direct metric fields.

  - **L161–170:** `UNAVAILABLE_STATUS_VALUES` — a `Set` of backend status strings indicating unhealthy metrics: `'unavailable'`, `'stale'`, `'invalid'`, `'error'`, `'failed'`, `'unhealthy'`, `'disconnected'`, `'timeout'`. Using a `Set` provides O(1) lookup performance.

  - **L173–174:** `isPlainRecord` type guard — checks whether a value is a non-null, non-array plain object (`Record<string, unknown>`). Uses `Boolean(value)` to reject `null`/`undefined`/`0`/`''`/`false`, `typeof value === 'object'` to exclude primitives, and `!Array.isArray(value)` to exclude arrays.

  - **L177–187:** `tryParseJsonRecord` — safely parses a JSON-encoded object string. Returns `null` for non-string inputs (L178), strings not wrapped in `{...}` (L180), and `JSON.parse` failures caught in the `try/catch` (L184–186). Also validates via `isPlainRecord` that the parsed result is actually a plain object, not e.g. a JSON array encoded as a string.

  - **L190–191:** `hasDirectMetricKeys` — checks whether a record directly defines at least one financial metric property by testing all `ALL_METRIC_KEYS` for membership with non-undefined values.

  - **L194–268:** `extractAccountMetrics` — the main envelope unwrapping function. It recursively unwraps up to 6 layers of envelope wrappers:
    - L195–196: Initializes `current` and `preservedOuter`.
    - L199: Loop iterates up to 6 depth levels.
    - L201–205: If current layer is a JSON string, parses it into an object.
    - L208–210: If not a plain record, returns preserved outer metadata or `null`.
    - L213–217: Captures outer metadata fields from the outermost layer that defines them, only preserving if not already captured (`preservedOuter[key] === undefined`).
    - L220–235: Searches for nested wrapper objects under known envelope keys, checking both plain record candidates and JSON string candidates.
    - L238–248: If a nested wrapper is found, either merges current metric keys with the wrapper (if current level also has direct metric keys) or descends into the wrapper. The merge at L242 uses spread `{ ...current, ...unwrappedNext }` which means inner fields overwrite outer fields on key collision.
    - L254–267: After unwrapping, merges preserved outer metadata with the inner record. L260 spreads `preservedOuter` first then `current`, but L261–265 explicitly re-sets any outer metadata keys that were clobbered by `undefined`/`null` in the inner record, ensuring outer metadata is not lost.

  - **L271–304:** `readFirstMetricValue` — reads the first valid numeric metric from candidate keys. For each key, checks existence (L280), extracts raw value (L281), converts via `readBackendNumber` (L282). If the raw value is a structured money object (`isPlainRecord` at L288), extracts `currency` (L289–291, uppercased and trimmed) and `scale/digits/currency_digits` (L293–296, validated as integer 0–18). Returns `{ value, moneyCurrency, moneyScale }` on first hit, or `{ value: undefined }` if no keys found.

  - **L307–311:** `isValidPublicationToken` — validates that a token is a non-zero 20-digit numeric string matching the contract v3 format. Uses regex `/^[0-9]{20}$/` and explicitly rejects the all-zeros token `'00000000000000000000'` as a sentinel/placeholder.

  - **L314–315:** `comparePublicationTokens` — compares two 20-digit publication tokens using `localeCompare` after trimming. Returns >0 if incoming is newer, <0 if older, 0 if equal. Since tokens are fixed-length 20-digit numeric strings, lexicographic comparison equals numeric comparison.

  - **L318–345:** `parseBackendTimestampMs` — parses backend timestamps into epoch milliseconds. Returns `null` for null/undefined/empty/boolean values (L319–321). For numbers: rejects non-finite or ≤0 (L324), converts seconds (< 1e11) to milliseconds by multiplying by 1000 (L327). For strings: trims, checks for numeric content first (L333–337), then falls back to `Date.parse` for ISO strings (L339–341).

  - **L348–412:** `accountMetricsUnavailable` — determines if a payload is unavailable. Calls `extractAccountMetrics` (L352) and checks: normalized `metricsStatus === 'unavailable'` (L356), explicit `valid === false` or `stale === true` flags (L361), unhealthy status strings via `UNAVAILABLE_STATUS_VALUES` set (L366–369), invalid publication tokens (L372–377), and timestamp validation. Timestamp checks (L382–409) iterate over `calculated_at`, `as_of`, `source_as_of` and their camelCase variants, rejecting timestamps >30s in the future (L401) and older than `maxAgeMs` (L406–408).

  - **L415–432:** `isOtherBrokerId` — checks whether a payload carries an explicit `broker_id` different from the active broker. Returns `false` if `activeBrokerId` is null/undefined or empty (L419–421). Extracts the record via `extractAccountMetrics`, then checks `broker_id` or `brokerId` field (L426). Returns `true` only if the actual trimmed broker ID string differs from expected (L431).

  - **L435–461:** `isBackendAccountForLogin` — checks whether a payload matches the active account login. Similar guard pattern (L439–441). Searches multiple candidate fields with `??` chaining (L446–454): `login`, `account_login`, `accountLogin`, `account_id`, `accountId`, `account_number`, `accountNumber`, `id`. Returns `true` if the candidate is absent/empty (L456–458) — meaning "no conflicting identity detected" — or matches the expected login (L460).

  - **L464–597:** `normalizeAccountMetrics` — the central normalization function. Extracts the record via `extractAccountMetrics` (L468), checks unavailability (L469), reads each metric field via `readFirstMetricValue` (L472–478). Computes `hasBackend*` flags (L481–503) combining unavailability, explicit `hasBackend*` overrides in the record itself, and value existence. Note L498: `hasBackendFloatingPnL` also requires `hasBackendUnrealizedPL !== false`, coupling these two flags. L501: `hasBackendUnrealizedPL` simply aliases `hasBackendFloatingPnL`. Currency resolution (L506–523) falls back through all money object currencies. `currencyDigits` resolution (L525–531) combines explicit fields with inferred scale. Leverage extraction (L534–535) requires positive numeric values. Publication token validation (L538–539). Login and broker ID extraction (L542–561) with trimming and empty-string rejection. The return object (L563–596) uses non-null assertions (`!`) after checking `hasBackend*` flags, and conditionally spreads optional fields like `currency`, `leverage`, `publicationToken`, `calculatedAt`, `asOf`, `sourceAsOf`, `brokerId`, and `login` only when defined.

  - **L600–650:** `mergeAccountMetricsSnapshots` — merges an incoming account snapshot into the current snapshot while enforcing isolation and ordering. Returns current snapshot for null/undefined incoming (L611–613). Rejects cross-broker payloads via `isOtherBrokerId` (L616–618). Rejects cross-login payloads via `isBackendAccountForLogin` (L621–627). Extracts incoming record and normalizes it (L629–633). If no prior snapshot exists, adopts incoming directly (L636–641), spreading `incomingRecord` first then `incomingNormalized` so normalized values override raw ones. Extracts current and incoming publication tokens (L643–650) for monotonic ordering comparison — this line is where the segment ends, suggesting the full function continues beyond L650.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module is a pure data transformation/validation layer with no HTTP calls, WebSocket connections, or direct endpoint references. It operates on the *shape* of backend responses but does not define or consume specific URLs or protocols.

- **Strengths:**
  1. **Defensive envelope unwrapping (L194–268):** The 6-level depth limit with `tryParseJsonRecord` safely handles deeply nested REST/WS payloads without infinite recursion risk.
  2. **Exhaustive key aliasing (L125–158):** Supporting multiple backend naming conventions (snake_case, camelCase, abbreviated) makes the module resilient to backend API evolution.
  3. **Publication token validation (L307–311):** Rejecting all-zeros sentinel tokens prevents placeholder/stale data from being accepted as valid.
  4. **Availability flag computation (L481–503):** The `hasBackend*` pattern elegantly solves the "zero vs. missing" ambiguity that commonly causes UI bugs in financial applications.
  5. **Cross-contamination guards (L415–461):** The `isOtherBrokerId` and `isBackendAccountForLogin` functions prevent data leakage between accounts and brokers in multi-account scenarios.
  6. **Timestamp validation (L318–345, L379–409):** Handles both Unix seconds and milliseconds, ISO strings, and numeric strings, with future-skew rejection at 30 seconds.
  7. **Set-based status checking (L161–170):** Using `Set` for `UNAVAILABLE_STATUS_VALUES` provides clean, performant membership testing.

- **Issues, Bugs & Risks:**
  1. **L315 — `localeCompare` for numeric tokens:** Using `localeCompare` on 20-digit numeric strings works correctly for ASCII digits but is locale-dependent. In some locales, locale-sensitive comparison might not produce expected ordering. A direct string comparison (`<`/`>`) would be more deterministic and predictable for numeric strings of equal length.
  2. **L482 — `record.hasBackendBalance !== false`:** This check assumes the backend sends explicit `hasBackendBalance` boolean fields alongside the metrics. If the backend never sends these fields, the condition defaults to `true` (since `undefined !== false`). This is intentional but fragile—if the backend starts sending `hasBackendBalance: false` for a legitimate reason, the logic would override it, but the intent isn't clearly documented.
  3. **L498 — Coupling floatingPnL and unrealizedPL:** `hasBackendFloatingPnL` requires both `record.hasBackendFloatingPnL !== false` AND `record.hasBackendUnrealizedPL !== false`. This means if the backend only sends `hasBackendUnrealizedPL: false` (without `hasBackendFloatingPnL`), floatingPnL would be unavailable. This coupling may be intentional but could cause unexpected behavior if backend APIs evolve to separate these flags.
  4. **L564–571 — Non-null assertions (`!`):** The code uses `!` after checking `hasBackend*` flags (e.g., `balanceField.value!`). While logically sound (the flag implies value exists), TypeScript's non-null assertion can mask bugs if the `hasBackend*` logic is ever modified without updating the corresponding assertion.
  5. **L638 — Spreading `incomingRecord as unknown as T`:** Casting through `unknown` to `T` is a type safety escape hatch. If `T` extends `Record<string, any>`, this could introduce arbitrary fields into the result that violate `T`'s actual shape.
  6. **L327 — Seconds vs. milliseconds heuristic (`value < 1e11`):** The threshold `1e11` (100 billion) corresponds to approximately September 2001 in seconds. However, Unix timestamps in milliseconds from 1970 to ~1973 would be < 1e11 and would be incorrectly multiplied by 1000. While unlikely in practice for a trading app, this is a theoretical edge case.
  7. **L401 — Hardcoded 30-second future skew tolerance:** The `30_000` ms threshold is not configurable. Mobile devices with significantly skewed clocks could have valid metrics rejected. The comment on L399–400 acknowledges clock drift but doesn't mention configurability.
  8. **L611–613 — Silent null passthrough:** When `incomingRaw` is null/undefined, the function returns the current snapshot. This could mask bugs where callers accidentally pass null incoming data instead of logging a warning.

- **Recommended Changes & Improvements:**
  1. **L315:** Replace `localeCompare` with direct string comparison for deterministic ordering: `incomingToken.trim() < currentToken.trim() ? -1 : ...` or use `Number(incomingToken) - Number(currentToken)` since tokens are numeric strings.
  2. **L401:** Make the future skew threshold configurable via the options parameter (e.g., `futureSkewMs?: number`) with the current 30s as default.
  3. **L611–613:** Add a debug warning log when `incomingRaw` is null/undefined to help trace integration bugs: `console.warn('[accountMetrics] Received null incoming snapshot, keeping current')`.
  4. **L498:** Document the intentional coupling between `hasBackendFloatingPnL` and `hasBackendUnrealizedPL` with a comment explaining *why* they are coupled, or decouple them if the backend APIs can independently control availability.
  5. **L638:** Add runtime type validation for `incomingRecord` before spreading into the result to prevent unexpected fields from leaking into `T & NormalizedAccountMetrics`.
  6. **General:** Consider adding unit test coverage for edge cases: empty objects, all-zero tokens, timestamps exactly at boundary values (1e11), deeply nested JSON strings within strings, and cross-broker/cross-login rejection scenarios.


---
<!-- chunk:m09-c037 in=7378 out=7274 verified=true -->

## `src/utils/accountMetrics.ts` (Lines 651–789 of 789)

- **Purpose:** This slice implements the **tail end** of the account metrics normalization/merge logic (`mergeAccountMetricsSnapshot` or similar) and the `resolveTradeAccountMetrics` function, which converts raw (possibly partial or stale) backend account payloads into a safe, UI-friendly `TradeAccountMetrics` shape where every field is either a concrete value or `null` — never `undefined`, never a fabricated number.

- **Why We Use It:** Trading terminals must never display a balance, equity, margin, or P&L that the backend has not explicitly confirmed. This utility acts as a defensive gate: it normalizes partial backend responses, rejects stale or older snapshots, handles missing-token scenarios gracefully, and only exposes metric values that are explicitly backed by a backend field (`hasBackend*` flags). Consumers are likely account summary components, position cards, and any UI widget that displays financial data.

- **Line-by-Line & Comment Walkthrough:**

  - **L651–653:** `incomingToken` is set by validating `incomingTokenRaw` through `isValidPublicationToken()`. If valid, it is trimmed; otherwise it becomes `undefined`. This is the entry point for token-based version comparison in the merge strategy.

  - **L655–665:** The comment explains that if the incoming normalized data explicitly signals `metricsStatus === 'unavailable'` AND the incoming response had an explicit token field AND the token is invalid/missing, the function returns early. It spreads `current` first, then `incomingNormalized` on top, but selectively falls back `currency`, `currencyDigits`, and `leverage` to existing values using `??` nullish coalescing. This prevents an "unavailable" status with a bad token from wiping out previously known financial metadata.

  - **L667–687:** When `currentToken` exists but the incoming response does NOT carry an explicit token field (the `!incomingHasExplicitTokenField` branch at L668), this is an "untokenized response after a tokenized snapshot." The comment at L669–670 warns: do NOT overwrite financial metrics; only merge profile metadata. Lines 671–675 merge currency using `||` (falsy-safe) and currencyDigits using a nested `??` fallback to `resolveAccountCurrencyDigits()`. Line 677 merges leverage with `??`. The return object at L679–686 spreads `current` first, conditionally adds merged currency/digits/leverage, and only picks up `name`/`group` from the incoming record if `current` doesn't already have them (L684–685). The `as T & NormalizedAccountMetrics` cast ensures type safety.

  - **L689–713:** When both `currentToken` and `incomingToken` exist, `comparePublicationTokens()` at L690 is called. If `cmp < 0` (L691), the incoming token is **older** — the entire incoming snapshot is rejected and `current` is returned unchanged (L693). If `cmp === 0` (L696, identical tokens), only missing profile metadata is filled: currency uses `current.currency || incomingNormalized.currency` (L698), digits uses current-first priority (L699–702), leverage uses current-first priority (L704). The return at L706–711 is carefully constructed to not overwrite existing values.

  - **L714–738:** The fallback path (L716 comment: "Incoming snapshot is newer or current had no token"). Lines 717–723 perform currency/digits/leverage merging using the same `||` and `??` patterns. The return at L725–738 spreads `incomingRecord` as `Partial<T>` first (L727), then `incomingNormalized` over it (L728), then conditionally overrides merged fields. The special handling at L732–737 ensures both camelCase `publicationToken` and snake_case `publication_token` are set when available, accommodating inconsistent backend serialization.

  - **L741–759:** `resolveTradeAccountMetrics` is exported. It takes an `unknown` account payload and optional `maxAgeMs`/`nowMs` options (L742–744). `maxAgeMs` defaults to `POSITIVE_INFINITY` (L746), meaning staleness is only checked if explicitly configured. L749 checks if the account is falsy OR `accountMetricsUnavailable()` returns true — if so, all fields are `null`. This is the "safe zero data" default for the UI.

  - **L762–775:** The normalized result is double-checked: if `metricsStatus === 'unavailable'`, all fields are forced to `null` (L765–774). This is a defensive redundancy — even after normalization, if the status is unavailable, no metric should leak through.

  - **L777–787:** The final return uses `hasBackend*` boolean flags to gate each field individually. For example, `balance` is only returned if `normalized.hasBackendBalance` is true; otherwise it's `null`. This ensures every field the UI displays is explicitly confirmed by the backend, preventing phantom metrics.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a client-side normalization layer. However, the code implicitly depends on backend fields: `balance`, `credit`, `equity`, `margin`, `freeMargin`, `marginLevel`, `floatingPnL`, `unrealizedPL`, `currency`, `currencyDigits`, `leverage`, `publicationToken`/`publication_token`, `name`, `group`, `metricsStatus`, and the `hasBackend*` flags.

- **Strengths:**
  - L657–665: Early exit for unavailable+bad-token case prevents data corruption from invalid responses.
  - L668–686: The "untokenized after tokenized" merge is conservative — it only fills metadata gaps, never overwrites confirmed financial data.
  - L690–693: Token comparison prevents stale/older snapshots from overwriting newer data — critical for trading accuracy.
  - L778–786: The `hasBackend*` gating pattern is excellent defensive design — every UI-visible metric must be explicitly backend-confirmed.
  - L727: Spread order (`incomingRecord` first, then `incomingNormalized`) ensures normalized values take precedence over raw ones.

- **Issues, Bugs & Risks:**
  - L698: `current.currency || incomingNormalized.currency` uses `||` instead of `??`. If `current.currency` is an empty string `""`, it would be falsy and `incomingNormalized.currency` would be used instead. This may be intentional but is inconsistent with the `??` pattern used elsewhere.
  - L727: `...(incomingRecord as unknown as Partial<T>)` — the double cast through `unknown` is a type-safety escape hatch. If `incomingRecord` contains unexpected fields, they will leak into the return object without type checking.
  - L732–737: Setting both `publicationToken` and `publication_token` is pragmatic but could cause confusion if downstream code treats them differently. The dual-field pattern should be documented as a temporary compatibility measure.
  - L746: `maxAgeMs` defaults to `POSITIVE_INFINITY` — this means staleness detection is opt-in. Callers must explicitly pass `maxAgeMs` to benefit from stale detection, which could lead to stale data being displayed in production if callers forget.
  - L749: `accountMetricsUnavailable` is called with `nowMs` potentially being `undefined`. If the function doesn't handle `undefined` `nowMs` gracefully, it could produce incorrect staleness judgments.

- **Recommended Changes & Improvements:**
  - L698: Consider using `??` instead of `||` for consistency, unless empty-string currency is a known valid case that should be treated as missing.
  - L727: Add a runtime validation or at minimum a comment about which fields from `incomingRecord` are safe to spread vs. which should be filtered.
  - Document the `hasBackend*` flag contract — which backend versions set them, and what happens if a backend omits them entirely.
  - Add unit tests for edge cases: `current.currency = ""`, `incomingToken === currentToken` with missing digits, and `metricsStatus` transitions between available/unavailable.

---

## `src/utils/actionLatency.ts` (Lines 1–130 of 130)

- **Purpose:** This file defines touch-to-first-frame latency budgets and measurement utilities for RTX5's mobile UI. It establishes performance thresholds (20ms general, 10ms critical trade) and provides instrumented wrappers (`runImmediateAction`, `runCriticalTradeAction`, `scheduleActionLatencyCheck`) that measure how long the JS thread takes to yield to the next visual frame after a user interaction.

- **Why We Use It:** In a trading app, perceived responsiveness is critical. Users expect immediate feedback on taps — especially Buy/Sell buttons. This file enables **dev-time profiling** of interaction latency without any production overhead, using `__DEV__` guards and an explicit `EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS` environment variable. Consumers include `FastPressable`, sidebar menu items, Order Ticket buttons, and Chart one-click Buy/Sell buttons.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File header comment. Clearly documents what the file does, its relationship to the UI components (`FastPressable`, sidebar, Order Ticket, Chart), and the purpose of the latency measurement (surfacing >100ms frame blocks during profiling).

  - **L18–21:** `APP_ACTION_MAX_LATENCY_MS = 20`. The comment explains this is a "local first-frame acknowledgement budget" and explicitly states that network completion, native screen mounting, and backend responses are measured separately. This is good separation of concerns — this budget only covers JS-thread-side latency.

  - **L23–24:** `CRITICAL_TRADE_ACTION_MAX_LATENCY_MS = 10`. A stricter budget for Buy/Sell trade execution. The comment at L23 labels this as "Stricter 10ms first-frame budget reserved for Buy/Sell trade execution buttons."

  - **L26–27:** `FAST_PRESS_GUARD_RESET_MS = 120`. A cooldown window for double-tap prevention. This is exported so `FastPressable` or similar components can use it as a debounce interval.

  - **L29–30:** `STALE_ACTION_LATENCY_SAMPLE_MS = 5000`. Samples older than 5 seconds are discarded as noise from background/suspended apps. This is a private constant (not exported), used internally by `scheduleActionLatencyCheck`.

  - **L32–35:** `PERCEPTIBLE_ACTION_LATENCY_MS = 100`. The comment explains that dev builds run unoptimized JS, so small overruns are normal; only delays a user can perceive (>100ms) should raise a `LogBox.warning`. Smaller overruns are logged to Metro only.

  - **L37–42:** `getInteractionNow()` uses `performance.now()` if available, falling back to `Date.now()`. The optional chaining `globalThis.performance?.now` guards against environments where `performance` is undefined. This is a safe, cross-platform timestamp source.

  - **L44–59:** `scheduleActionLatencyCheck` signature with `label`, `startedAtMs`, and optional `budgetMs` defaulting to `APP_ACTION_MAX_LATENCY_MS`. L51 checks `typeof __DEV__ === 'undefined' || !__DEV__` — if not in dev mode, the function returns immediately, allocating zero timers or closures. L57 checks for `process.env.EXPO_PUBLIC_ENABLE_ACTION_LATENCY_LOGS !== 'true'` — an explicit opt-in flag. This double-gate (dev-only AND explicit env var) ensures zero production overhead and avoids observer-effect problems even in dev builds.

  - **L62–63:** `let settled = false` and `let timeoutHandle` track whether the sample has already been settled and hold the timer reference for cleanup.

  - **L66–98:** The `settle` callback. L67–69: early return if already settled — prevents double-counting. L72–75: clears the timeout handle if it exists. L77: computes `elapsedMs` from `startedAtMs`. L80–82: ignores stale samples (>5s elapsed, likely from debugger pauses or backgrounding). L85–87: sidebar menu items always get `console.info` timing when profiling is enabled. L90–97: if elapsed exceeds budget, the message is constructed; if >100ms (perceptible), `console.warn` is used; otherwise `console.log`. This graduated severity is smart — `console.warn` for perceptible issues, `console.log` for minor ones.

  - **L101–106:** L102–104: If `requestAnimationFrame` is available, `settle` is scheduled as the next animation frame callback. L106: A fallback `setTimeout` is set with `Math.min(16, Math.max(0, budgetMs))`. This races `requestAnimationFrame` against a short timer — whichever fires first settles the sample. The `Math.min(16, ...)` caps the fallback at ~60fps (16ms), and `Math.max(0, ...)` prevents negative delays. The `settled` flag ensures only one of these two paths actually executes the settle logic.

  - **L109–121:** `runImmediateAction<T>` runs a synchronous action and schedules a latency check. L115: records `startedAtMs` before the action. L116–120: `try/finally` ensures the latency check is scheduled even if the action throws. This is critical — a failed action should still be measured so performance issues are surfaced.

  - **L123–129:** `runCriticalTradeAction<T>` is a thin wrapper around `runImmediateAction` using the stricter `CRITICAL_TRADE_ACTION_MAX_LATENCY_MS` (10ms). This provides a clear API distinction: general UI interactions use 20ms budgets, trade execution uses 10ms.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a client-side performance measurement utility.

- **Strengths:**
  - L51–53: Double dev-mode gate (`__DEV__` + explicit env var) eliminates any production overhead.
  - L67–69: The `settled` flag prevents race conditions between `requestAnimationFrame` and `setTimeout`.
  - L80–82: Stale sample filtering (>5s) prevents debugger pauses from polluting measurements.
  - L90–97: Graduated severity — `console.warn` for perceptible (>100ms) delays, `console.log` for minor overruns.
  - L116–120: `try/finally` ensures latency measurement happens even on action failure.
  - L123–129: Clean API separation between general and critical trade actions.

- **Issues, Bugs & Risks:**
  - L106: `Math.min(16, Math.max(0, budgetMs))` — if `budgetMs` is 0, the fallback fires immediately, which could settle the sample before `requestAnimationFrame` has a chance to fire. This is unlikely in practice since budgets are 10 or 20, but the edge case exists.
  - L106: The fallback `setTimeout` is assigned to `timeoutHandle` but `settle` clears it. However, if `requestAnimationFrame` fires first (L103), `settle` runs and sets `settled = true`, but the `setTimeout` from L106 is still pending. It will fire later and call `settle` again, but L67–69 will early-return. This is safe but wasteful — a minor perf concern.
  - L85: `label.startsWith('sidebar.menu.')` is a hardcoded string match. If sidebar menu labels change format, this condition silently stops working.
  - No cleanup mechanism for `runImmediateAction` — if the component unmounts between the action and the settle callback, the `console.info`/`console.warn` will still fire. This is harmless but could confuse developers debugging component lifecycle.

- **Recommended Changes & Improvements:**
  - L85: Consider making the sidebar label prefix configurable or documenting it as a contract that sidebar labels must start with `sidebar.menu.`.
  - Add a brief comment explaining that the `setTimeout` fallback at L106 is intentionally left pending after `requestAnimationFrame` settles, relying on the `settled` guard.
  - Consider adding a `cancelActionLatencyCheck` mechanism for component unmount scenarios, though the current behavior is benign.
  - The file could benefit from a TypeScript strict null check on `timeoutHandle` — `ReturnType<typeof setTimeout>` could be `NodeJS.Timeout` or `number` depending on environment.

---

## `src/utils/actionRouteWarmup.ts` (Lines 1–131 of 131)

- **Purpose:** This file warms up deferred screen JS modules (Order Ticket, Journal, Accounts, Brokers, Broker Detail, Symbol Details, Statistics) during idle turns after app startup, and triggers a background prefetch of the public broker server directory. It ensures that when a user taps a navigation target, the target screen module is already in memory and mounts immediately without first-open lag.

- **Why We Use It:** In a mobile trading app, users frequently navigate between accounts, brokers, order tickets, and quote details. Without warmup, the first tap on each of these screens would trigger a JS module evaluation, causing perceptible lag. This file uses a startup work queue with idle scheduling to pre-evaluate these modules one at a time, trading background CPU for foreground responsiveness. It's mounted by `app/(tabs)/_layout.tsx`.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File header comment. Clearly documents the file's purpose (warming deferred screen modules), the specific screens it warms, and how it connects to the UI (bottom-tabs layout, "New Order", "Manage accounts", "Find Broker", symbol sheets).

  - **L18–47:** Import block. Imports cache keys and load functions from various preload modules: `JournalScreen/deferredRoute`, `accountsScreenPreload`, `BrokersScreen/brokersScreenPreload`, `brokerDetailScreenPreload`, `quotesRoutePreloads`, `orderTicketScreenPreload`. Also imports `preloadDeferredRouteModule`, `prefetchBrokerServers`, `scheduleIdleWork`, `isStartupBackgroundWorkAllowed`, `subscribeStartupBackgroundWork`, and `createStartupWorkQueue`. Each import follows a consistent pattern: a `*_ROUTE_MODULE_CACHE_KEY` constant and a `load*ScreenRoute` function.

  - **L49–50:** `ACTION_DEFERRED_MODULE_WARMUP_DELAY_MS = 180`. Initial delay before the first deferred module warmup is scheduled. This gives the app time to stabilize after startup before beginning background work.

  - **L52–78:** `ACTION_DEFERRED_MODULE_WARMUPS` — an ordered list of `{ cacheKey, load }` objects. The ordering is deliberate: Order Ticket first (most common action), then Quote symbol sheets (Properties, Details, Statistics), then Journal, then Accounts, then Brokers, then Broker Detail. Comments at L57–59, L66–68, L71–72, L75–76 explain the rationale for each grouping. The `as const` assertion ensures type safety and prevents accidental mutation.

  - **L80–81:** `let directoryWarmupStarted = false`. Module-level state tracking whether the broker directory prefetch has been triggered. This is a one-time flag.

  - **L83–84:** `let warmupOwners = 0`. Reference count of active callers. This enables multiple components to mount/unmount independently without interfering with each other's warmup state.

  - **L86–87:** `let unsubscribeWorkGate: (() => void) | null = null`. Stores the unsubscribe handle for the startup background work gate subscription.

  - **L89–98:** `moduleWarmupQueue` is created via `createStartupWorkQueue`. L91–92: maps `ACTION_DEFERRED_MODULE_WARMUPS` to lazy task functions using `preloadDeferredRouteModule`. L93: `canRun` uses `isStartupBackgroundWorkAllowed` to check if background work is appropriate. L94–97: `schedule` uses `scheduleIdleWork` with `delayMs` of 180 for the first task and 0 for subsequent tasks, and a `timeoutMs` of 1200ms. The `index === 0` check at L95 ensures only the very first task gets the initial delay.

  - **L100–108:** `warmActionRoutes()` function. L102: checks `!directoryWarmupStarted` to ensure the broker directory prefetch happens only once. L103: sets `directoryWarmupStarted = true`. L107: `void prefetchBrokerServers().catch(() => undefined)` — fires and forgets the broker directory prefetch, swallowing errors silently. The comment at L105–106 explains that directory reads are "coalesced independently from optional module work."

  - **L110–115:** L111: increments `warmupOwners`. L112–115: on the first owner (`warmupOwners === 1`), subscribes to the startup work gate via `subscribeStartupBackgroundWork(moduleWarmupQueue.refresh)` and activates the queue with `setActive(true)`. This means multiple callers can increment the count, but the queue is only activated once.

  - **L117–129:** Returns a cleanup function. L121: `disposed` flag prevents double-disposal. L123: decrements `warmupOwners`. L124–128: when all owners unmount (`warmupOwners === 0`), the work gate subscription is unsubscribed and the queue is deactivated. This ensures cleanup happens correctly even with multiple callers.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** Indirectly depends on `prefetchBrokerServers()` which likely calls a broker server directory endpoint. The specific URL is defined in `../query/broker` and is not visible in this slice.

- **Strengths:**
  - L54–78: Carefully ordered warmup list prioritizes the most frequently accessed screens (Order Ticket first).
  - L80–84: Module-level state with reference counting allows safe multiple-mount/unmount cycles.
  - L89–98: Uses a structured work queue with configurable idle scheduling, rather than raw `setTimeout` calls.
  - L107: Error swallowing on `prefetchBrokerServers` prevents unhandled promise rejections from crashing the app.
  - L121–128: `disposed` flag prevents double-decrement of `warmupOwners`, which could cause premature queue deactivation.

- **Issues, Bugs & Risks:**
  - L80–84: Module-level mutable state (`directoryWarmupStarted`, `warmupOwners`, `unsubscribeWorkGate`) is shared across all instances of `warmActionRoutes()`. If the module is hot-reloaded or if multiple independent calls are made from different tabs, the reference counting could become inconsistent.
  - L107: `void prefetchBrokerServers().catch(() => undefined)` swallows all errors silently. If the broker prefetch fails due to a network issue, there's no retry mechanism or user feedback.
  - L113: `subscribeStartupBackgroundWork(moduleWarmupQueue.refresh)` — if `refresh` creates new closures on each call (rather than being a stable reference), the subscription could leak or fail to properly re-subscribe.
  - L124–128: If `warmupOwners` drops below 0 (due to a double-call to the cleanup function without the `disposed` guard at L121), the queue could be deactivated prematurely. The `disposed` flag at L121 prevents this for individual calls, but the pattern is fragile.
  - No TypeScript strict mode concern: the `as const` assertion on L78 is good practice, but the type inference of the mapped tasks at L91–92 depends on the exact shape of the imported functions.

- **Recommended Changes & Improvements:**
  - L107: Consider adding a retry mechanism for `prefetchBrokerServers` with exponential backoff, or at least logging the error for debugging.
  - Add a comment explaining the expected lifecycle: `warmActionRoutes()` should be called from a `useEffect` that runs once per component mount, and the returned cleanup function should be called on unmount.
  - Consider using an `AbortController` pattern instead of manual reference counting for more robust lifecycle management.
  - Add unit tests for the edge case where `warmActionRoutes()` is called, then the cleanup is called twice (the `disposed` guard should prevent issues, but this should be tested).

---

## `src/utils/afterVisualFrame.ts` (Lines 1–68 of 68)

- **Purpose:** This file provides `scheduleAfterVisualFrame` and `scheduleAfterVisualFrames` utilities that defer callback execution until after one or more visual frames have painted, with a bounded fallback timer. It solves the problem of heavy React navigation commits or data fetches blocking the paint pipeline.

- **Why We Use It:** In navigation-heavy UIs (bottom tabs, sidebar, deferred route mounts), if heavy work runs immediately on tap, the user perceives lag because the native layer hasn't painted the visual transition yet. By scheduling work *after* visual frames, the optimistic native layer reveal paints first, then heavy work runs. This is used across navigation controllers, bottom tabs, sidebar destinations, Brokers/Broker Detail/Register launch hosts, and deferred route mounts.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–16:** File header comment. Documents the file's purpose (scheduling deferred callbacks after visual frames), the mechanism (`requestAnimationFrame` + `setTimeout(..., 0)`), the fallback timer (`fallbackMs = 100`), and the UI consumers (navigation controllers, bottom tabs, sidebar, Brokers, deferred route mounts).

  - **L18–22:** `scheduleAfterVisualFrame(action, fallbackMs = 100)` delegates to `scheduleAfterVisualFrames(action, 1, fallbackMs)`. This is a convenience wrapper for the single-frame case. The JSDoc comment at L18 is concise and accurate.

  - **L24–30:** `scheduleAfterVisualFrames(action, frameCount = 2, fallbackMs = 100)` — the main implementation. L27: `let finished = false` — guard flag ensuring `action()` runs at most once. L28: `let frame: number | undefined` — stores the `requestAnimationFrame` handle. L29: `let timer: ReturnType<typeof setTimeout>` — stores the post-frame macrotask timer. L30: `let fallback: ReturnType<typeof setTimeout>` — stores the fallback timeout.

  - **L32–38:** The `cancel()` function. L34: sets `finished = true` to prevent `action()` from running. L35: calls `globalThis.cancelAnimationFrame?.(frame)` if the frame handle exists. L36: clears `timer` if it exists. L37: clears `fallback` if it exists. This ensures complete cleanup of all pending async operations.

  - **L40–45:** The `run()` function. L42: early return if `finished` is true — prevents execution after cancellation. L43: calls `cancel()` to clean up all handles before running the action. L44: calls `action()` — the actual deferred work.

  - **L47–58:** The main logic. L48: checks if `requestAnimationFrame` is available. L49: sets the fallback timeout to `fallbackMs`. L50: initializes `remainingFrames` to `Math.max(1, frameCount)` — ensures at least 1 frame even if `frameCount` is 0 or negative. L51–57: `requestNextFrame()` recursively counts down frames. L52: sets `frame` to the animation frame ID. L53: clears `frame` to `undefined` inside the callback. L54: early return if `finished` (cancellation happened between frame request and callback). L55: decrements `remainingFrames` and recursively calls `requestNextFrame()` if more frames are needed. L56: when all frames are counted down, sets `timer = setTimeout(run, 0)` to yield one macrotask past paint.

  - **L60:** Calls `requestNextFrame()` to kick off the frame countdown.

  - **L61–64:** Fallback for environments without `requestAnimationFrame` (e.g., headless tests). L63: uses `setTimeout(run, 0)` directly, without any frame counting.

  - **L66:** Returns `cancel` — the caller can call this to prevent the action from ever executing.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely a client-side scheduling utility.

- **Strengths:**
  - L27: The `finished` guard flag is a clean pattern for ensuring `action()` runs at most once and cannot run after cancellation.
  - L32–38: Comprehensive `cancel()` function clears all three possible async handles (animation frame, timer, fallback).
  - L50: `Math.max(1, frameCount)` prevents edge cases where `frameCount` could be 0 or negative.
  - L55: Recursive frame counting is elegant — each frame callback decrements the counter and either requests the next frame or schedules the macrotask.
  - L61–64: Headless test fallback is well-handled — `setTimeout(run, 0)` works in any JavaScript environment.
  - L66: Returning `cancel` enables callers to clean up on component unmount, preventing memory leaks and stale callbacks.

- **Issues, Bugs & Risks:**
  - L49: The fallback timeout is set before the frame countdown starts. If `requestAnimationFrame` fires quickly (e.g., 16ms), the frame callback runs and sets `timer = setTimeout(run, 0)`. But the fallback timeout is still pending. If `fallbackMs` is shorter than the time it takes to count down all frames, the fallback could fire before the frame countdown completes. However, since `finished` is set to `false` until `run()` is called, and `run()` calls `cancel()` which clears the fallback, this is safe. But the fallback timer is wasteful in the common case.
  - L55: The recursive `requestNextFrame()` pattern could theoretically cause a stack overflow if `frameCount` is very large. In practice, `frameCount` is typically 1 or 2, so this is not a real concern.
  - L54: The `if (finished) return` check inside the animation frame callback is important but subtle. If `cancel()` is called between the `requestAnimationFrame` and the callback firing, the callback will still fire but will early-return. This is correct behavior but could be confusing without a comment.
  - No protection against `action()` throwing an exception. If `action()` throws, `cancel()` has already been called (L43), so cleanup is complete, but the error will propagate to the caller. This is acceptable but should be documented.

- **Recommended Changes & Improvements:**
  - L49: Consider clearing the fallback timeout when the frame countdown completes successfully, rather than waiting for `run()` to call `cancel()`. This would reduce unnecessary timer cleanup.
  - Add a comment at L54 explaining that the `finished` check prevents execution after cancellation, which is a common pattern in async scheduling.
  - Consider adding a try-catch around `action()` at L44 with an option to suppress errors, or document that callers are responsible for error handling.
  - The file could benefit from TypeScript strict null checks on the `frame` variable — `number | undefined` is correct, but the optional chaining at L35 (`globalThis.cancelAnimationFrame?.(frame)`) could pass `undefined` to `cancelAnimationFrame`, which may or may not be valid depending on the environment.


---
<!-- chunk:m09-c038 in=9553 out=5736 verified=true -->

## `src/utils/apiLatency.ts` (Lines 1–402 of 402)
- **Purpose:** This utility wraps all REST HTTP requests with a `timedFetch` function that enforces a configurable client-side timeout (default 7s) via `AbortController` + `Promise.race`. It records a bounded in-memory ring buffer of the 120 most recent API latency samples, sanitizes endpoints to strip PII/secrets (account logins, sensitive query values), and provides lifecycle-aware abort gates for background suspension and OTA reload quiesce scenarios specific to the RTX5 mobile trading terminal.

- **Why We Use It:** In a mobile trading context, unbounded network requests can cause frozen UI spinners and leaked native JSI HostObjects during app backgrounding or over-the-air update reloads. This module prevents those failures by (1) enforcing a hard timeout ceiling so the UI never hangs indefinitely, (2) tracking in-flight controllers so they can be bulk-aborted during lifecycle transitions, and (3) recording sanitized latency telemetry so developers can identify slow backend paths without exposing credentials. All callers within `brokerApi`, `auth`, `trade`, `candles`, and `positions` modules consume `timedFetch` as their primary HTTP execution primitive.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File header comment block describing the file's purpose: wrapping REST requests with timeouts, sanitizing secrets, and maintaining a ring buffer of 120 latency samples. Notes it does not render UI directly but prevents UI spinners from hanging.
  - **L15–27:** Defines the `ApiLatencySource` union type enumerating all subsystem categories that can initiate an API call: `'apiClient'`, `'auth'`, `'publicDemo'`, `'register'`, `'broker'`, `'brokerDirectory'`, `'trade'`, `'candles'`, `'positions'`, `'marketHealth'`, `'unknown'`. This allows per-subsystem telemetry filtering.
  - **L29–41:** Defines `ApiLatencySample` type—the shape of a single recorded sample including `id`, `label`, `method`, `endpoint` (sanitized), `status` (nullable), `ok`, `durationMs`, `source`, `recordedAtIso`, and optional `error`.
  - **L43–53:** Defines `ApiLatencyInput`—the input shape accepted by `recordApiLatency`, with optional fields for `method`, `endpoint`, `source`, `status`, `ok`, and `error` (typed as `unknown` for flexible error normalization).
  - **L55–62:** Defines `TimedFetchMeta`—metadata passed to `timedFetch` for labeling/configuring timeouts, including optional `timeoutMs` override.
  - **L64–65:** `API_LATENCY_SAMPLE_LIMIT = 120`—maximum ring buffer size to bound memory usage.
  - **L67–68:** `API_LATENCY_WARN_MS = 1000`—threshold for 'warn' severity classification in dev logs.
  - **L70–71:** `API_LATENCY_SLOW_MS = 3000`—threshold for 'slow' severity classification in dev logs.
  - **L73–77:** `API_FETCH_TIMEOUT_MS`—default frontend HTTP timeout computed as `Math.max(1000, Number(process.env.EXPO_PUBLIC_API_FETCH_TIMEOUT_MS) || 7000)`. Uses `Math.max` to enforce a 1000ms floor, preventing misconfiguration to dangerously low values. Falls back to 7000ms default if env var is unset or non-numeric.
  - **L79–81:** `API_LATENCY_LOG_OK_RESPONSES`—opt-in flag gated behind `EXPO_PUBLIC_DEBUG_API_LATENCY === 'true'` to also log fast responses in Metro, useful for debugging but off by default to reduce log noise.
  - **L83–84:** `let samples: ApiLatencySample[] = []`—the module-scoped in-memory ring buffer, newest-first ordering.
  - **L86–93:** `TrackedTimedFetchEntry` type and `activeTimedFetches` Set—tracks every in-flight `timedFetch` controller so background suspension and OTA reload can tear down all native HTTP tasks cleanly, including `timeoutMs: 0` candle loads.
  - **L95–98:** Lifecycle gate flags: `timedFetchBackgroundSuspended` and `timedFetchOtaReloadQuiesced`. These prevent post-background read leaks (`RTX5-MOBILE-6`/`RTX5-MOBILE-3`) and prevent new `ExpoFetchModule` JSI HostObjects during OTA reload (`RTX5-MOBILE-4`).
  - **L100–104:** `createLifecycleAbortError`—factory function that creates an `Error` with `.name = 'AbortError'` for lifecycle-triggered aborts, ensuring consistent error classification.
  - **L106–109:** `setTimedFetchBackgroundSuspended`—exported setter to mark whether the native app is suspended in OS background. Called by platform lifecycle hooks.
  - **L111–114:** `isTimedFetchBackgroundSuspended`—exported getter for the background suspended flag.
  - **L116–119:** `setTimedFetchOtaReloadQuiesced`—exported setter for OTA reload quiesce state, indicating the JS runtime is being torn down.
  - **L121–124:** `isTimedFetchOtaReloadQuiesced`—exported getter for OTA reload quiesce state.
  - **L126–138:** `isAbortOrLifecycleSuspensionError`—utility to detect whether an error came from an intentional `AbortController` or lifecycle suspension. Checks `error.name === 'AbortError'` or message contains 'suspended in background' / 'OTA update reload in progress'. Returns `false` for null/non-object errors.
  - **L140–161:** `abortAllInFlightTimedFetches`—bulk aborts all tracked in-flight requests, optionally excluding specific sources (e.g., `'auth'` to not break session). Uses `Array.from()` to snapshot the Set before iteration (avoiding mutation-during-iteration bugs), increments count, wraps `controller.abort()` in try/catch to ignore listener errors during teardown.
  - **L163–167:** `getApiLatencyNow`—returns a high-resolution monotonic timestamp via `globalThis.performance.now()` if available, falling back to `Date.now()`. Handles environments lacking the Performance API.
  - **L169–170:** `createSampleId`—generates unique IDs combining `Date.now()` with a random base-36 suffix (`Math.random().toString(36).slice(2, 8)`) for collision resistance.
  - **L172–183:** `shouldLogApiLatency`—dev-only logging gate. Only logs when `__DEV__` is true AND (severity is not 'ok' OR `API_LATENCY_LOG_OK_RESPONSES` is true). Comment explains cold TLS connections on mobile data routinely take 3s+ and are not actionable.
  - **L185–188:** `normalizeError`—converts unknown error to a redacted string safe for logs/telemetry. Returns `undefined` for falsy errors, otherwise calls `redactSensitiveString` on the error message.
  - **L191–208:** `sanitizeApiLatencyEndpoint`—strips URL origin, masks account login IDs in paths (regex replaces `/accounts/`, `/positions/`, `/orders/`, `/deals/` path segments with `:login`), and redacts query parameter values via `redactSensitiveString`. Falls back to raw endpoint string if URL parsing fails.
  - **L210–251:** `recordApiLatency`—records a sanitized sample into the ring buffer. Constructs sample with all fields, prepends to `samples` array, slices to `API_LATENCY_SAMPLE_LIMIT` (120). Classifies severity based on duration thresholds. Logs via `console.warn` for timeout-level durations, `console.log` otherwise. Comment explains LogBox toast is reserved for timeout-reaching requests.
  - **L253–256:** `getApiLatencySamples`—exported getter for the current in-memory samples array.
  - **L258–261:** `clearApiLatencySamples`—resets the ring buffer (used in tests).
  - **L263–268:** `createTimeoutError`—factory for timeout errors with message `Request timed out after ${timeoutMs}ms` and `.name = 'AbortError'`.
  - **L270–329:** `createTimedFetchInit`—complex function that wraps a `RequestInit` with a linked `AbortController` tracked in `activeTimedFetches`, plus an optional client timeout timer. Handles `AbortController` unavailability (L292–301) with a fallback that still supports timeout promise. Forwards caller-provided `AbortSignal` into the local controller (L303–314). Returns cleanup function that clears timeout, removes event listener, and deletes from tracking Set.
  - **L331–399:** `timedFetch`—the main exported async function. Executes `fetch` with automatic latency recording and optional client-side timeout. Checks lifecycle gates first (L346–351): rejects if OTA reload quiesced or if background suspended and method is GET/HEAD. Uses `Promise.race` to enforce timeout (L364–366). Attaches no-op `.catch` to prevent unhandled rejection warnings (L363). Records latency in success path (L369–377) and error path (L383–392). Always runs cleanup in `finally` block (L396–398).
  - **L401:** Import of `redactSensitiveString` from `./securityRedaction`—note this import appears at end of file, after all usage, which is unusual but valid in TypeScript (hoisted).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `None in this slice` — this file is a generic HTTP wrapper; specific endpoints are defined by callers, not this module. However, the sanitization regex at L198 targets paths matching `/api/v\d+/(accounts?|positions|orders|deals)/` indicating REST API contract patterns.

- **Strengths:**
  - **L74–77:** Defensive timeout floor (`Math.max(1000, ...)`) prevents misconfiguration to dangerously low values that would break all requests.
  - **L89–93:** Tracking all in-flight controllers in a `Set` enables coordinated bulk abort during lifecycle transitions, preventing memory leaks from orphaned native JSI HostObjects.
  - **L149:** Using `Array.from(activeTimedFetches)` before iteration avoids mutation-during-iteration bugs when abort listeners modify the Set.
  - **L164–167:** Graceful fallback to `Date.now()` when `performance.now()` is unavailable, ensuring compatibility across diverse JS runtimes.
  - **L191–208:** Comprehensive endpoint sanitization with account login masking and query parameter redaction prevents PII leakage in telemetry.
  - **L226:** Ring buffer capped at 120 samples prevents unbounded memory growth.
  - **L346–351:** Lifecycle gates prevent requests during OTA reload and background suspension, addressing real mobile platform issues (RTX5-MOBILE-4, RTX5-MOBILE-6, RTX5-MOBILE-3).
  - **L363:** No-op `.catch` on `fetchPromise` prevents unhandled rejection warnings when `Promise.race` times out but the fetch later rejects.

- **Issues, Bugs & Risks:**
  - **L401:** The import statement `import { redactSensitiveString } from './securityRedaction';` appears at the *end* of the file after all function definitions that use it. While TypeScript/ESLint hoists imports, this is unconventional and suggests the file may have been assembled from separate sections without proper organization. This could cause confusion during maintenance.
  - **L84:** Module-scoped mutable state (`let samples`) is inherently non-thread-safe in concurrent execution contexts. While JavaScript is single-threaded, the pattern of prepending with spread (`[sample, ...samples]`) creates a new array each time, which is O(n) per insertion. For 120 samples this is negligible, but the pattern doesn't scale.
  - **L310–313:** If `existingSignal` is already aborted, the code calls `controller.abort()` but does not set `state.didTimeout = true`. This means a pre-aborted signal will not be distinguished from a timeout in the `didTimeout` flag check at L382. The error will be the original error, not `createTimeoutError`, which may be correct behavior but is subtly inconsistent.
  - **L349:** Background suspension check only blocks GET/HEAD methods. POST/PUT/DELETE requests will still fire during background suspension, which may be intentional (e.g., trade execution) but could leak native resources if those requests are not also tracked.
  - **L147:** The `excludeSources` option creates a `Set` from a readonly array, which is correct, but the type signature doesn't enforce that the array won't contain duplicates—minor but worth noting for API clarity.

- **Recommended Changes & Improvements:**
  - Move the `import { redactSensitiveString }` statement to the top of the file (after line 13) for conventional organization.
  - Consider using a proper ring buffer data structure (circular array with index pointer) instead of spread-copy prepending to avoid O(n) array recreation, though this is a minor optimization for 120 elements.
  - Add explicit documentation or test coverage for the pre-aborted signal case at L310–313 to clarify expected behavior when caller signal is already aborted before `timedFetch` is invoked.
  - Document whether POST/PUT/DELETE requests are intentionally allowed during background suspension or if this is an oversight. If intentional, add a comment explaining the rationale.

---

## `src/utils/backendDailyChange.ts` (Lines 1–23 of 23)
- **Purpose:** This utility formats a backend-provided daily percentage change (`daily_change_pct`) into a signed percentage string for display in the UI. It handles cases where the backend supplies a finite number (formatting as `+1.19%`, `-1.25%`) or returns a `--` placeholder when the value is unavailable/non-finite.

- **Why We Use It:** Used by Quotes watchlist rows, Market Statistics headers, and Chart header badges to display the 24h/daily percentage change pill. The signed format (`+`/`-`) provides immediate visual cue for price direction, which is critical for trading UIs. The placeholder fallback ensures graceful degradation when backend data is missing.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–13:** File header comment block explaining the file formats daily percentage change into signed percentage strings, used by Quotes watchlist rows, Market Statistics headers, and Chart header badges.
  - **L15:** JSDoc comment: "Presentation only: the percentage itself must be supplied by the backend." Clarifies this is a formatting layer, not a data source.
  - **L16:** Function signature: `export function formatBackendDailyChange(value: unknown, placeholder = '--'): string`. Accepts `unknown` type for defensive runtime checking, default placeholder is `'--'`.
  - **L17–18:** Comment explains the placeholder behavior. Code checks `typeof value !== 'number' || !Number.isFinite(value)` and returns `placeholder` if true. This guards against `NaN`, `Infinity`, `null`, `undefined`, or non-numeric types.
  - **L19–21:** Comment explains formatting with leading `+` for non-negative numbers. Code returns template literal: `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`. Uses `toFixed(2)` for 2 decimal places, prepends `+` for non-negative values (e.g., `+1.19%`), leaves negative values as-is (e.g., `-1.25%`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `None in this slice` — this is a pure formatting utility with no network calls.

- **Strengths:**
  - **L18:** Defensive type checking (`typeof value !== 'number'`) and finite number validation (`!Number.isFinite(value)`) prevent `NaN`/`Infinity` from reaching the UI.
  - **L16:** Default parameter `placeholder = '--'` provides sensible fallback without requiring callers to always specify it.
  - **L21:** Clear, predictable formatting with consistent 2 decimal places and signed display for non-negative values.

- **Issues, Bugs & Risks:**
  - **None observed in this slice.** The function is simple, well-guarded, and handles edge cases appropriately.

- **Recommended Changes & Improvements:**
  - None. This is a clean, minimal utility with appropriate defensive checks.

---

## `src/utils/backendPrice.ts` (Lines 1–170 of 170)
- **Purpose:** This utility formats backend/LP market prices preserving exact backend decimal precision. When explicit instrument `digits` (0..10) are supplied (e.g., EURUSD 5, USDJPY 3, XAUUSD 2, BTCUSD 2), it renders exact `toFixed(digits)` including trailing zeros. When `digits` are omitted, it preserves the exact decimal digits sent by the backend/LP while stripping IEEE-754 floating-point noise (e.g., `1.1184800000000001` → `'1.11848'`). Also exports `VALUE_BASED_PRICE_WEBVIEW_JS` for Android/iOS WebView price labels.

- **Why We Use It:** Financial trading UIs require exact price precision—showing `1.11848` instead of `1.1184800000000001` is critical for user trust. Different instruments have different decimal conventions (5-digit forex, 2-digit crypto, 3-digit JPY pairs). This module handles all these cases consistently and provides a WebView-compatible JavaScript string for cross-platform price display parity.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File header comment block explaining the dual formatting modes: explicit `digits` for fixed-precision instruments, or string preservation mode for raw backend values. Mentions IEEE-754 noise stripping examples and WebView JS export.
  - **L18:** `PLAIN_DECIMAL_REGEX = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/`—regex matching plain decimal numbers with optional sign, whole/fraction parts, or leading dot format (e.g., `.5`).
  - **L20–33:** `expandExponentialDecimal`—converts exponential notation (e.g., `1.5e-3`) to plain decimal string. Handles negative exponents (L26–28: `0.000ddd`), positive exponents exceeding digit length (L29–31: padding with zeros), and normal cases (L32: inserting decimal point).
  - **L35–50:** `formatFixedPrice`—formats a number with fixed decimal places, handling exponential notation output from `toFixed()` for large numbers. Similar logic to `expandExponentialDecimal` but preserves trailing zeros for the specified `decimals` count (L46).
  - **L52–57:** JSDoc for `formatBackendPrice` explaining the dual modes: `digits` parameter for fixed instrument decimals, or omitted for preserving exact backend/LP values. Notes that open-trade P/L formatting stays 2-decimal in other modules.
  - **L58–62:** Function signature: `export function formatBackendPrice(value: unknown, placeholder = '--', digits?: number): string`. Accepts unknown value, default placeholder, optional digits parameter.
  - **L63–75:** Variable declarations for `numeric` and `trimmedText`. Handles three input types: string (L66–70: validates with regex, trims), number (L71–72: direct assignment), or other (L73–74: returns placeholder).
  - **L77–78:** Guards against non-finite numbers (`!Number.isFinite(numeric)`) and converts `-0` to `0` using `Object.is(numeric, -0) ? 0 : numeric` to avoid negative zero display issues.
  - **L80–83:** Explicit digits path: if `digits` is a valid integer 0..10, calls `formatFixedPrice(safeNumeric, digits)` for fixed-precision rendering.
  - **L85–95:** Raw decimal string preservation path: uses `PLAIN_DECIMAL_REGEX` to parse the trimmed string, extracts sign, integer part (strips leading zeros), and fractional digits, then reconstructs without IEEE-754 noise.
  - **L97–99:** Special case for `safeNumeric === 0` returning `'0'`.
  - **L101–112:** Fallback path for numeric inputs: strips IEEE-754 artifacts using `Number(safeNumeric.toPrecision(12))`, converts to string, and expands exponential notation if present. Comment explains this preserves exact significant backend digits.
  - **L115–169:** `VALUE_BASED_PRICE_WEBVIEW_JS`—exported raw JavaScript string for Android/iOS WebView price labels. Mirrors the TypeScript logic but uses `var` declarations and avoids Hermes function serialization. Includes inline `expandExp` function (L130–138) and fixed-digits handling (L140–151). The comment at L115 notes "Plain JavaScript for Android/iOS WebView price labels; no Hermes function serialization."

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `None in this slice` — this is a pure formatting utility with no network calls.

- **Strengths:**
  - **L18:** Comprehensive regex handles multiple decimal formats: signed, unsigned, leading dot, exponential.
  - **L20–33:** `expandExponentialDecimal` correctly converts exponential notation to plain decimal, handling edge cases like `1.5e-10` (many leading zeros) and `123e5` (padding).
  - **L78:** Handles `-0` edge case explicitly, preventing negative zero display in financial contexts.
  - **L81:** Validates `digits` is integer 0..10 before using fixed-precision path, preventing invalid configurations.
  - **L86–94:** Raw string preservation mode maintains exact backend precision including trailing zeros (e.g., `'1.10540'` preserved as-is).
  - **L108:** Uses `toPrecision(12)` to strip IEEE-754 noise while preserving significant digits (e.g., `1.1184800000000001` → `1.11848`).
  - **L116–169:** WebView JavaScript export enables cross-platform price display parity between native React Native and embedded WebViews.

- **Issues, Bugs & Risks:**
  - **L68:** The regex validation `/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i` is permissive and may accept malformed inputs like `123.456.789` (multiple dots). However, `Number(text)` at L70 will return `NaN` for such inputs, which is caught by the `!Number.isFinite(numeric)` check at L77, so this is safe.
  - **L91:** Leading zero stripping `rawInt.replace(/^0+(?=\d)/, '') || '0'` correctly handles `'007'` → `'7'` and `'0'` → `'0'`, but the `|| '0'` fallback is defensive against empty strings from the regex.
  - **L104:** The `abs >= 1e21` threshold for exponential expansion is arbitrary. JavaScript's `toString()` switches to exponential notation at `1e21`, so this is correct, but the magic number could benefit from a named constant.
  - **L116–169:** The WebView JavaScript is a raw string template, which means it cannot benefit from TypeScript type checking or linting. If the TypeScript and WebView JavaScript logic diverge, there's no compile-time detection.

- **Recommended Changes & Improvements:**
  - Extract the `1e21` magic number at L104 into a named constant (e.g., `const EXPONENTIAL_THRESHOLD = 1e21`) for clarity and maintainability.
  - Add integration tests that verify the TypeScript `formatBackendPrice` and the WebView `formatValueBasedPrice` produce identical output for the same inputs, to catch divergence early.
  - Consider adding a comment at L68 explaining why the regex is permissive (e.g., "Allows string inputs that may fail Number() conversion, which is caught downstream").
  - Document the relationship between this module and `livePositionMetrics.ts` / `format.ts` mentioned in the L56 comment, clarifying when each module is used for P/L vs. market price formatting.


---
<!-- chunk:m09-c039 in=9405 out=6171 verified=true -->

## `src/utils/bridgelessEventEmitterCompat.ts` (Lines 1–66 of 66)
- **Purpose:** Provides a lightweight compatibility shim that registers a no-op `RCTEventEmitter` callable module in React Native Bridgeless mode (Fabric-only), preventing fatal JS errors when legacy native modules attempt to call `receiveEvent()` or `receiveTouches()`.
- **Why We Use It:** RN 0.86+ removed the legacy Paper renderer, breaking `RCTEventEmitter` registration. Native modules like safe-area still emit legacy calls; this absorbs them without affecting Fabric's JSI event pipeline. Essential for Expo SDK 58 compatibility.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L23:** JSDoc header explaining the Bridgeless migration issue, the `Failed to call into JavaScript module method` error, and the C++ `callableModules_` registration behavior.
  - **L24–L27:** TypeScript type `CallableModuleFactory` defining the expected module shape with `receiveEvent` and `receiveTouches` void-returning functions.
  - **L29–L33:** Type `BridgelessGlobal` extending `globalThis` with optional Bridgeless-mode globals: `RN$Bridgeless` flag, `RN$registerCallableModule` function, and installation marker.
  - **L35–L38:** Constant `NOOP_RCT_EVENT_EMITTER` containing empty function implementations to silently absorb legacy calls.
  - **L40–L43:** JSDoc for `installBridgelessEventEmitterCompat()` explaining its purpose to prevent stray native iOS dispatches from crashing the app.
  - **L44–L46:** Function signature with default parameter `globalThis` cast as `BridgelessGlobal`, returning boolean success indicator.
  - **L47–L49:** Early return guard checking `__rtx5RctEventEmitterCompatInstalled` flag to prevent duplicate registration attempts.
  - **L51–L56:** Guard clause requiring both `RN$Bridgeless === true` and `RN$registerCallableModule` to be a function before proceeding.
  - **L58–L61:** Try-catch wrapping the registration call `target.RN$registerCallableModule('RCTEventEmitter', () => NOOP_RCT_EVENT_EMITTER)` and setting the installed flag on success, returning `true`.
  - **L62–L65:** Empty catch block silently returns `false` on registration failure without propagating exceptions.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Idempotent design with the `__rtx5RctEventEmitterCompatInstalled` flag (L47); defensive try-catch prevents registration failures from crashing the app (L58–L64); proper Bridgeless mode detection (L51–L56).
- **Issues, Bugs & Risks:** Silent error swallowing at L62–L64 provides no logging for debugging registration failures; no mechanism to detect when the underlying native module conflict recurs after initial installation.
- **Recommended Changes & Improvements:** Add optional logging callback parameter for debugging failed registrations; consider adding a diagnostic getter to query installation status.

---

## `src/utils/brokerPrice.ts` (Lines 1–21 of 21)
- **Purpose:** Formats trading prices using instrument-specific broker decimal precision (0–10 digits) while preserving trailing zeros, or returns an em-dash placeholder for invalid inputs.
- **Why We Use It:** Order Ticket, Modify/Close Position, and Symbol Details screens require exact tick precision matching the backend's instrument definition. Prevents client-side rounding errors in financial display.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L13:** Comment header explaining broker precision formatting and UI integration points (Order Ticket, Modify/Close Position, Symbol Details).
  - **L15:** JSDoc indicating this follows active instrument backend decimal digits including trailing zeros.
  - **L16:** Function signature accepting `value` (number), `digits` (integer 0–10), and optional `placeholder` defaulting to em-dash `'—'`.
  - **L17:** Inline comment explaining the validation logic for `toFixed()` formatting.
  - **L18–L19:** Guard clause checking `Number.isFinite(value)`, `Number.isInteger(digits)`, and `digits >= 0 && digits <= 10`. Returns `value.toFixed(digits)` when valid, otherwise returns `placeholder`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Comprehensive validation of all input parameters (L18); em-dash placeholder provides clear visual indicator for invalid data (L16).
- **Issues, Bugs & Risks:** None observed in this slice.
- **Recommended Changes & Improvements:** Consider supporting configurable placeholder for localization; add unit tests for boundary cases (digits=0, digits=10, negative values).

---

## `src/utils/brokerTime.ts` (Lines 1–72 of 72)
- **Purpose:** Converts timestamps (seconds, milliseconds, microseconds, nanoseconds, ISO strings, Date objects) into broker timezone (UTC+5:30) formatted strings, providing consistent broker server time display across the app.
- **Why We Use It:** History deal/order rows, Open Position details, Journal entries, and Market Statistics require consistent broker server time rather than local device time for regulatory compliance and cross-timezone consistency.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** Comment header explaining timezone conversion purpose and UI usage across multiple trading screens.
  - **L17–L18:** Export constant `BROKER_TIMEZONE_OFFSET_HOURS = 5.5` representing UTC+5:30 (IST) broker timezone.
  - **L20–L22:** JSDoc for `formatBrokerTime()` converting any date representation to `YYYY-MM-DD HH:mm:ss` format.
  - **L23:** Function signature accepting `dateParam` as string, number, or Date.
  - **L24–L25:** Variable declaration `let d: Date` for the parsed date result.
  - **L26–L29:** Auto-detection logic for numeric timestamps; returns `'--'` for invalid/non-finite/zero inputs.
  - **L30:** Variable declaration `let ms: number` for milliseconds conversion.
  - **L32–L33:** Nanosecond detection: values `> 4.2e16` divided by 1,000,000 to get milliseconds.
  - **L35–L36:** Microsecond detection: values `> 4.2e13` divided by 1,000 to get milliseconds.
  - **L38–L39:** Millisecond detection: values `> 4.2e10` used directly.
  - **L41–L42:** Second detection: values `<= 4.2e10` multiplied by 1,000 to get milliseconds.
  - **L44:** Date construction from milliseconds using `new Date(ms)`.
  - **L45–L48:** Else branch handling ISO strings and Date instances via `new Date(dateParam)`.
  - **L50–L51:** NaN check returning `'--'` for unparseable dates.
  - **L53–L55:** Offset calculation: `BROKER_TIMEZONE_OFFSET_HOURS * 60 * 60 * 1000` converted to milliseconds, then added to original time.
  - **L57–L58:** ISO string formatting: replaces `'T'` with space and slices to 19 characters (removing milliseconds and timezone suffix).
  - **L60–L63:** JSDoc for `getBrokerTimeDate()` returning current broker time as Date object.
  - **L64:** Function signature for `getBrokerTimeDate()`.
  - **L65–L67:** Current time extraction and UTC conversion: `now.getTime() + (now.getTimezoneOffset() * 60000)` converts local to UTC milliseconds.
  - **L68:** Offset calculation identical to `formatBrokerTime()`.
  - **L70:** Return new Date constructed from UTC milliseconds plus broker offset.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Comprehensive timestamp unit auto-detection prevents year 55000 overflow bugs (L32–L42); supports multiple input formats (string, number, Date); defensive NaN handling (L51).
- **Issues, Bugs & Risks:** L58's `.slice(0, 19)` assumes consistent ISO format length; timezone offset is hardcoded to 5.5 hours with no configurability for other broker timezones; L67's local timezone offset conversion may produce incorrect results on devices with unusual timezone configurations.
- **Recommended Changes & Improvements:** Extract timezone offset to configuration parameter; add unit tests for edge cases (negative timestamps, leap seconds, timezone boundary crossings).

---

## `src/utils/coalescedWriter.ts` (Lines 1–125 of 125)
- **Purpose:** Batches multiple write operations within a time window, retaining only the newest value per key, to reduce disk I/O overhead in mobile storage operations.
- **Why We Use It:** Chart candle persistence (`persistedCandleCache.ts`) writes frequently; coalescing prevents redundant saves and improves battery life by batching writes into efficient groups.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L33:** Comment header explaining coalescing concept, timer-based batching, and use case in candle cache persistence.
  - **L35–L43:** JSDoc describing generic type parameters `K` (key) and `V` (value) for flexible key-value batch writing.
  - **L44–L55:** Function signature `createCoalescedWriter<K,V>()` accepting `write` function (batch processor), `onError` callback, and `delayMs` (default 16ms ≈ one frame).
  - **L56–L58:** `pending` Map storing key-value pairs; duplicate keys replace older values (coalescing mechanism).
  - **L60–L61:** `timer` variable tracking the active setTimeout, null when no timer pending.
  - **L63–L64:** `active` Promise tracking ongoing write operation, null when idle.
  - **L66–L67:** `cancelled` flag preventing operations after `cancel()` is called.
  - **L69–L101:** `flush` async function: clears timer (L72), checks cancellation (L75), waits for active writes to serialize concurrent saves (L79), copies and clears pending map (L86), executes write with error handling (L92), resets state in finally block (L100).
  - **L72:** Timer cleanup: `clearTimeout(timer)` prevents stale timer fires.
  - **L75:** Cancellation check: returns early if `cancelled === true`.
  - **L79:** Concurrency control: awaits active Promise then recursively calls `flush()` to process any new pending writes.
  - **L82:** Empty check: returns if no pending entries to save.
  - **L86:** Batch extraction: spreads Map entries into array, then clears Map for next batch cycle.
  - **L88–L92:** Write execution: `Promise.resolve().then(() => write(entries)).catch(error => onError(error, entries))` prevents thrown errors and routes failures to onError callback.
  - **L94–L100:** Await and finally block: ensures `active` is reset to null and schedules next flush if pending entries accumulated during the write.
  - **L103–L109:** `schedule` function: starts timer only when no timer active, no write in progress, and not cancelled; uses `void` to ignore Promise result.
  - **L108:** Timer setup: `setTimeout(() => { void flush(); }, delayMs)` triggers flush after delay.
  - **L111–L123:** Return object with three methods: `enqueue(key, value)` adds to pending and schedules (L115); `flush` for immediate save (L118); `cancel()` stops and clears all state (L122).
  - **L115:** Enqueue logic: sets Map entry and calls schedule only if not cancelled.
  - **L122:** Cancel logic: sets `cancelled = true`, clears pending Map, clears and nulls timer.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Generic type parameters enable reuse across different data types (L44); proper cancellation semantics with state cleanup (L122); serialization prevents concurrent write corruption (L79); error handling via callback prevents unhandled rejections (L92).
- **Issues, Bugs & Risks:** Recursive `flush()` call at L79 could cause stack overflow if writes continuously generate new pending entries; no maximum batch size limit could cause memory issues with high-frequency updates; cancellation does not interrupt in-flight writes (documented at L121 but potentially problematic).
- **Recommended Changes & Improvements:** Add batch size limits with backpressure; consider using iterative flush instead of recursion to prevent stack overflow; document maximum expected pending entries.

---

## `src/utils/contactValidation.ts` (Lines 1–56 of 56)
- **Purpose:** Client-side validation helpers for email and phone number formats to catch typos before form submission, reducing backend rejections and improving user experience.
- **Why We Use It:** Demo Account Registration (`app/register.tsx`) and support contact forms need inline validation feedback; backend remains final authority but client-side checks improve UX.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L14:** Comment header explaining validation purpose and UI integration with registration and support forms.
  - **L16–L20:** JSDoc clarifying practical validation approach (catching typos, not RFC-perfect parsing).
  - **L22–L24:** `EMAIL_PATTERN` regex: requires non-space local part, single `@`, domain with dot, and 2+ char TLD; rejects spaces, double `@`, missing TLDs.
  - **L26–L27:** `EMAIL_MAX_LENGTH = 254` enforcing RFC 5321 maximum email length.
  - **L29–L33:** `isValidEmail()`: trims value, checks length > 0 and ≤ 254, validates against `EMAIL_PATTERN`.
  - **L35–L39:** Phone validation constants: `PHONE_MIN_DIGITS = 7`, `PHONE_MAX_DIGITS = 15` (E.164 standard).
  - **L41–L43:** `isValidPhoneNumber()` signature and normalization: strips spaces, dashes, dots, parentheses; requires non-empty result.
  - **L44–L46:** Empty check: returns false for empty normalized strings.
  - **L48:** Optional leading `+` handling: slices off `+` if present.
  - **L50–L54:** Validation logic: tests for digits-only, length ≥ 7, and length ≤ 15.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Practical validation that balances strictness with usability (L18–L20); E.164 compliance for phone numbers (L35–L39); clear separation of concerns between client hints and backend authority.
- **Issues, Bugs & Risks:** Email regex may reject valid international email formats with special characters (L24); phone validation allows any 7-15 digit number without country code validation; no protection against regex DoS on malicious inputs.
- **Recommended Changes & Improvements:** Add country-specific phone validation options; consider using established validation library (e.g., validator.js) for broader coverage.

---

## `src/utils/decimalInput.ts` (Lines 1–28 of 28)
- **Purpose:** Parses user-typed decimal strings from mobile keypads into positive finite numbers, treating commas or dots as decimal separators and rejecting invalid inputs.
- **Why We Use It:** Order Ticket, Modify Position, Close Position, and Chart trade sheets need locale-aware decimal parsing for lot volume, Stop Loss, Take Profit fields across iOS and Android.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L14:** Comment header explaining decimal parsing purpose and UI usage across trading screens.
  - **L16:** JSDoc clarifying comma-or-dot separator policy for decimal keypads.
  - **L17:** Function signature `parsePositiveDecimalInput(value: string): number | undefined`.
  - **L18–L19:** Normalization: trims whitespace and replaces first comma with dot for European keypad compatibility.
  - **L21–L22:** Regex validation: `^(?:\d+(?:\.\d*)?|\.\d+)$` accepts `1.25`, `.005`, `12.` but rejects multiple separators or exponents.
  - **L23:** Number conversion: `Number(normalized)` converts validated string to number.
  - **L25–L26:** Final validation: returns number only if finite and strictly greater than 0, otherwise undefined.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Locale-aware parsing handles both comma and dot separators (L19); comprehensive regex prevents injection attacks (L22); explicit positive-only constraint prevents negative values in trading contexts.
- **Issues, Bugs & Risks:** Only replaces first comma (L19), so `1,2,3` becomes `1.2,3` which fails validation (acceptable but may confuse users); regex allows trailing decimal point (`12.`) which may be undesirable for strict validation.
- **Recommended Changes & Improvements:** Document comma replacement behavior clearly in error messages; consider stricter regex requiring digits after decimal point.

---

## `src/utils/devicePerformanceTier.ts` (Lines 1–121 of 121)
- **Purpose:** Runtime detector for low-end devices (2-3GB RAM Android 7-10, older iPhones) to gracefully step down memory-intensive features on constrained hardware.
- **Why We Use It:** Prevents crashes on constrained devices by disabling optional prewarms (Chart WebView, sidebar pre-mounting, accelerometer polling) without requiring native dependencies (OTA ABI-safe).
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L15:** Comment header explaining purpose, target devices, and design constraints (100% OTA ABI-safe, no top-level React Native import).
  - **L17:** Import statement for `registerMemoryPressureListener` from `./memoryPressure`.
  - **L19–L21:** Module-level state variables: `observedMemoryWarning`, `cachedStaticLowEndTier`, `observedTotalDeviceRamBytes`.
  - **L23–L29:** Memory pressure listener registration: sets `observedMemoryWarning = true` when reason is `'memoryWarning'`.
  - **L31–L43:** `parseMajorVersion()` helper: handles both numeric and string version formats, returns null for invalid inputs.
  - **L35–L41:** String version parsing: extracts major version number from string using regex.
  - **L45–L48:** Type definition `MinimalReactNative` for optional Platform and Dimensions APIs.
  - **L50–L57:** `loadReactNativeSafe()`: try-catch wrapper for React Native require, returns null in test environments.
  - **L59–L65:** JSDoc for `isLowEndDeviceTier()` explaining detection criteria.
  - **L66–L102:** Function implementation with caching, Android detection (API < 30), iOS detection (< iOS 17 or compact 375pt @2x devices), and fallback for non-RN environments.
  - **L67–L69:** Cache check: returns cached value if available.
  - **L72–L78:** Android detection: checks `Platform.OS === 'android'` and API level < 30 (Android 7-10).
  - **L80–L85:** iOS version check: iOS < 17 returns true (iPhone 8, X class devices).
  - **L86–L94:** iOS dimension check: compact devices (≤375pt width, ≤2x scale) detected as low-end.
  - **L96–L98:** Catch block: fallback for non-React Native test environments.
  - **L100–L101:** Default return: false for unrecognized platforms.
  - **L104–L107:** `hasObservedMemoryPressure()` function exposing runtime memory warning state.
  - **L109–L114:** `reportObservedTotalDeviceRamBytes()` function for external RAM reporting.
  -L116–L121:** `getObservedTotalDeviceRamBytes()` function retrieving observed RAM total.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Comprehensive device tier detection across Android and iOS (L74–L95); caching prevents repeated calculations (L67–L69); safe React Native loading for test environments (L50–L57); runtime memory pressure tracking enables dynamic adaptation (L25–L29).
- **Issues, Bugs & Risks:** Android API 30 threshold may not accurately reflect all low-end devices (some API 30+ devices have 2GB RAM); iOS 17 threshold is arbitrary and may exclude capable devices; `observedMemoryWarning` latch is permanent with no recovery mechanism; global state variables could cause issues in multi-instance scenarios.
- **Recommended Changes & Improvements:** Add device model whitelist for more accurate detection; consider RAM-based thresholds in addition to OS version; document memory warning persistence behavior.

---

## `src/utils/errorSerialization.ts` (Lines 1–57 of 57)
- **Purpose:** Safely converts any thrown Error or arbitrary value into a redacted `{ name, message, stack }` object for diagnostics, preventing sensitive token/password leakage and handling circular references.
- **Why We Use It:** Startup and error-boundary diagnostics require safe error serialization; redaction prevents credential leakage in logs while maintaining debugging visibility.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L12:** Comment header explaining safe conversion purpose, redaction requirement, and circular reference handling.
  - **L14:** Import statement for `redactSensitiveString` from `./securityRedaction`.
  - **L16–L23:** `stringifyFallback` helper: try-catch wrapper for `String(value)` conversion, returns `'[Unserializable value]'` on failure.
  - **L25–L33:** `safeStringify` helper: attempts `JSON.stringify` first, falls back to `stringifyFallback` for circular structures or undefined results.
  - **L28–L29:** JSON.stringify attempt with nullish coalescing to handle undefined results.
  - **L30–L32:** Catch block handles circular reference errors by falling back to string conversion.
  - **L35:** JSDoc for `serializeStartupError()` explaining redaction purpose.
  - **L36–L44:** Standard Error handling: preserves `name`, `message`, and optional `stack` with redaction applied.
  - **L40–L42:** Redaction applied to error name, message, and stack trace.
  - **L46–L55:** Non-Error throw handling: labels as `'NonError'`, stringifies safely, and applies redaction.
  - **L49–L53:** Type checking and conditional stringification for non-string errors.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Comprehensive error type handling covers both Error instances and arbitrary throws (L38–L55); sensitive data redaction prevents credential leakage (L40–L42, L49–L53); circular reference protection via fallback stringification (L30–L32).
- **Issues, Bugs & Risks:** No visibility into what was redacted for debugging purposes; redaction may obscure legitimate error details if sensitive patterns are too broad; `stringifyFallback` may lose type information for complex objects.
- **Recommended Changes & Improvements:** Add debug mode to log pre-redaction values in development; consider structured redaction metadata (e.g., count of redacted tokens); document redaction patterns for transparency.

---

## `src/utils/exactBackendValue.ts` (Lines 1–38 of 38)
- **Purpose:** Formats backend numeric or string values into plain decimal strings without rounding or truncating server-supplied digits, expanding scientific notation into standard decimal form.
- **Why We Use It:** Trade execution receipts, deal/order history, and commission/swap readouts require exact backend precision without client-side rounding errors.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L14:** Comment header explaining exact precision preservation purpose and UI usage for financial readouts.
  - **L16:** JSDoc for preserving server precision in execution results.
  - **L17:** Function signature `formatExactBackendValue(value: unknown, placeholder = '--'): string`.
  - **L18–L19:** Type guard: only numbers and strings accepted, returns placeholder for other types.
  - **L20:** String conversion: `String(value).trim()` normalizes input.
  - **L22–L23:** Validation regex: checks for well-formed finite decimal or scientific notation, rejects invalid formats.
  - **L26:** Scientific notation regex: extracts sign, whole digits, fraction digits, and exponent.
  - **L27:** Non-scientific notation return: returns trimmed text verbatim if no scientific notation match.
  - **L29–L30:** Scientific notation expansion: destructures match into `sign`, `whole`, `fraction`, `exponent`.
  - **L31:** Digit concatenation: `whole + fraction` combines integer and fractional digits.
  - **L32:** Decimal point index calculation: `whole.length + Number(exponent)` determines where decimal point belongs.
  - **L33–L34:** Scientific notation expansion logic: handles negative exponents (leading zeros after decimal) and positive exponents (trailing zeros).
  - **L36:** Final return: constructs decimal string with proper placement.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:** Comprehensive scientific notation handling prevents precision loss (L26–L36); validation regex ensures well-formed input (L23); explicit placeholder for invalid data provides clear error indication.
- **Issues, Bugs & Risks:** Regex at L23 may be too permissive for some edge cases; scientific notation expansion at L33–L34 assumes standard exponent behavior without validating exponent bounds; no handling for extremely large exponents that could cause performance issues.
- **Recommended Changes & Improvements:** Add exponent bounds checking; consider using established number formatting library for complex cases; add unit tests for scientific notation edge cases.


---
<!-- chunk:m09-c040 in=8352 out=8363 verified=true -->

## `src/utils/format.ts` (Lines 1–70 of 70)
- **Purpose:** This file provides a shared formatting utility module (`fmt` namespace) used across RTX5's UI components to consistently format numeric values such as prices, profit/loss (P/L) figures, percentages, comma-grouped integers, comma-grouped decimal amounts, and symbol tickers. It acts as a presentation-layer helper that ensures uniform numeric representation across chart axes, trade badges, history views, and account readouts.
- **Why We Use It:** In a trading terminal, inconsistent number formatting (e.g., missing comma separators, wrong decimal precision, inconsistent P/L sign indicators) can mislead users about actual financial figures. By centralizing these formatters, all consuming components (`Chart`, `Trade`, `History`, account panels) inherit the same rounding rules, comma-grouping logic, and sign conventions, reducing duplication and visual inconsistency. The file is a pure utility with no side effects, making it safe to import anywhere.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L13:** A header comment block describing the file's purpose: providing `formatPrice` and the `fmt` namespace for prices, signed P/L, percentages, comma-grouped integers, comma-grouped 2-decimal amounts, and slash-stripped symbol tickers. It documents that these formatters are consumed by chart axes/previews, trade/history P/L badges, and account readouts, establishing the component-level context for the module.
  - **L15–L19:** `resolveDecimals` is an arrow function that takes an optional `decimals` parameter and clamps it into the integer range `[0, 8]`. If `decimals` is a number and is finite (`Number.isFinite`), it uses `Math.max(0, Math.min(8, Math.floor(decimals)))` to clamp—this floors the input (handles `2.7` → `2`), then caps at 8 max, 0 min. If the input is not a number or is not finite (e.g., `NaN`, `undefined`), it defaults to `2`. This prevents callers from accidentally producing absurd decimal strings like `"1.23456789012345"`.
  - **L21–L25:** `formatPrice` is the exported price formatter. It takes a `value: number` and optional `decimals`. It first coerces non-finite values to `0` (guard against `NaN`/`Infinity` leaking to UI). Then it calls `.toFixed(resolveDecimals(decimals))` to produce a fixed-point string. This is re-exported as `fmt.price` at line 30.
  - **L27–L28:** The `fmt` object is declared and exported as a shared toolkit. The comment describes it as covering prices, P/L, percentages, integers, decimals, and symbols—matching the methods defined below.
  - **L29–L30:** `fmt.price` is simply aliased to the previously defined `formatPrice` function. This provides a namespaced access pattern (`fmt.price(...)`) for consumers, making call sites more readable and organized.
  - **L32–L36:** `fmt.pnl` formats profit/loss values. It guards non-finite values to `0`, then prepends `'+'` for non-negative values (since in trading, a positive P/L should be explicitly signed). Uses `.toFixed(2)` for consistent 2-decimal representation. The ternary `safe >= 0 ? '+' : ''` ensures positive values get a `+` prefix, while negative values already have the `-` sign from JavaScript's number-to-string conversion.
  - **L38–L42:** `fmt.pnlPrecise` is functionally identical to `fmt.pnl`—same safe coercion, same sign logic, same `.toFixed(2)`. The comment says "precise" but the implementation is the same. This may be a design artifact or a placeholder for future differentiation. Both methods produce identical output for the same input.
  - **L44–L48:** `fmt.pct` formats percentage values with a leading `+` for non-negative values, 2 decimal places, and a trailing `%` sign. Same safe guard and sign logic as `pnl`, but appends `%` for UI display. This is used to render percentage change indicators (e.g., `+2.34%` or `-1.50%`).
  - **L50–L55:** `fmt.int` formats whole numbers with comma thousand separators (e.g., `"12,345"`). It uses `.toFixed(0)` to get an integer string, then applies the regex `/\B(?=(\d{3})+(?!\d))/g` to insert commas every 3 digits from the right. This regex uses a positive lookahead for groups of 3 digits not followed by another digit, which is a standard approach for comma-grouping. Note: this regex operates on the string output of `.toFixed(0)`, which does not include a decimal point, so the regex is safe here.
  - **L57–L65:** `fmt.decimal` formats numbers with comma thousand separators AND 2 decimal places (e.g., `"1,233.73"`). It first calls `.toFixed(2)`, then splits on `'.'` to separate integer and decimal parts. Only the integer part (`parts[0]`) gets comma-grouped via the same regex. The decimal part is preserved as-is. This prevents the comma regex from incorrectly matching inside the decimal portion. The result is joined back with `'.'`.
  - **L67–L69:** `fmt.symbol` strips forward slashes from symbol tickers (e.g., `"EUR/USD"` → `"EURUSD"`). It uses `||''` to guard against `undefined`/`null` input, then applies `replace(/\//g, '')` to remove all forward slashes. This is used for compact UI labels where slashes would break layout or cause rendering issues.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L16–L19: Robust decimal clamping prevents invalid precision from reaching UI.
  - L23, L34, L40, L46, L52, L59: Consistent `Number.isFinite` guards prevent `NaN`/`Infinity` from rendering in the UI.
  - L54, L62: The comma-grouping regex is a well-known pattern that correctly handles arbitrary-length integers.
  - L61–L64: Splitting on `.` before comma-grouping in `decimal` prevents the regex from matching inside the decimal portion.
  - L68: The `||''` guard in `symbol` prevents runtime errors on undefined/null symbols.
- **Issues, Bugs & Risks:**
  - L38–L42: `fmt.pnlPrecise` is identical to `fmt.pnl` (lines 32–36). Both produce exactly the same output. This is redundant code that could confuse consumers—either remove one or differentiate them (e.g., `pnlPrecise` could use 4 decimal places for more precise P/L in futures/options). As-is, `pnlPrecise` is dead code or a misleading duplicate.
  - L62: The comma-grouping regex in `decimal` will incorrectly format negative numbers if the integer part exceeds 999. For example, `-1234.56` → `-1,234.56` is correct, but edge cases with very large numbers should be tested.
- **Recommended Changes & Improvements:**
  - Differentiate `pnlPrecise` from `pnl` by using more decimal places (e.g., 4 or 6) for instruments requiring higher precision, or remove it entirely if it's never used.
  - Add unit tests covering negative values, zero, very large numbers (>1M), and edge inputs like `NaN`, `undefined`, `Infinity` for all `fmt` methods.
  - Consider using `Intl.NumberFormat` for locale-aware formatting instead of manual regex, especially if the app supports non-US locales.

---

## `src/utils/installRuntimeConsole.ts` (Lines 1–40 of 40)
- **Purpose:** This is a side-effect bootstrap module that is imported at the very top of `app/_layout.tsx` to install three critical runtime shims/interceptors before any UI components mount: (1) a Bridgeless `RCTEventEmitter` compatibility shim for React Native 0.88+, (2) an OTA fatal crash recovery interceptor, and (3) a security-redacted console wrapper that scrubs sensitive tokens/passwords from logs and prevents Expo's LogBox from showing handled diagnostic warnings.
- **Why We Use It:** In React Native's module evaluation order, imports execute before component rendering. By placing these installs in a dedicated bootstrap module imported first, the app ensures that: stray native event dispatch errors don't crash the app (line 22–32), OTA crash recovery is registered before Sentry and can flush reports (line 24–35), and console output is redacted before any module can emit sensitive data (line 29–39). This is a "fail-safe initialization" pattern that protects against timing-dependent crashes and security leaks during app startup.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L17:** A comprehensive header comment block. It describes the file as a side-effect bootstrap module imported at the top of `app/_layout.tsx`. It explains that importing this module immediately installs the security-redacted console wrapper and prevents Expo's intrusive red/yellow LogBox overlay from appearing over handled diagnostic warnings/errors. The "UI NOTE" at L13–L15 clarifies that this module indirectly prevents LogBox overlays but does not render UI components itself.
  - **L19–L22:** Imports `installBridgelessEventEmitterCompat` from `./bridgelessEventEmitterCompat`. The comment explains this registers the RN 0.88 Bridgeless `RCTEventEmitter` compatibility shim before any native iOS view mounts, preventing stray legacy `RCTEventDispatcher sendEvent:` calls from throwing a fatal `"Module has not been registered as callable"` error. This is critical for iOS 18+ Bridgeless mode compatibility.
  - **L24–L27:** Imports `installOtaFatalErrorInterceptor` from `./otaCrashRecovery`. The comment explains this installs the OTA fatal crash recovery interceptor BEFORE `Sentry.init()` runs in `app/_layout.tsx`, so Sentry wraps the handler and always flushes crash reports first before handing off to Safe Recovery Mode. This ordering is critical: OTA recovery must be registered before Sentry to ensure crash reports are not lost.
  - **L29–L30:** Imports `installSecurityRedactedConsole` from `./securityRedactedConsole`. The comment describes this as the console installer that wraps global console methods with secret redaction, preventing sensitive tokens/passwords from appearing in logs.
  - **L32:** Calls `installBridgelessEventEmitterCompat()` immediately at module evaluation time. This executes before any other module's top-level code, ensuring the event emitter shim is active before native views mount.
  - **L34–L35:** Calls `installOtaFatalErrorInterceptor()`. The comment notes this is idempotent—"no-op if `entry-classic.js` already installed it at Frame 0." This allows the interceptor to be safely installed in multiple places without double-registration.
  - **L37–L39:** Calls `installSecurityRedactedConsole()`. The comment explains this is installed during module evaluation so that imports mounted by the root layout cannot emit a handled warning/error before the Expo LogBox-safe console is active. This is the last install, ensuring all other modules' console output is already redacted.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L32–L39: Clear, ordered installation sequence: Bridgeless compat → OTA crash recovery → Security console. This ordering ensures dependencies are satisfied (OTA before Sentry, console last).
  - L34: Idempotency comment prevents confusion about double-registration across `entry-classic.js` and `_layout.tsx`.
  - The entire file is a pure side-effect module with no exports, making its purpose unambiguous and its import order deterministic.
- **Issues, Bugs & Risks:**
  - None observed in this slice. The module is well-structured with clear comments and a deterministic installation order.
- **Recommended Changes & Improvements:**
  - Consider adding a guard to prevent re-importing if already installed (e.g., a module-level flag), though the idempotency comment at L34 suggests the underlying functions already handle this.
  - The comment at L24–L26 references `Sentry.init()` in `app/_layout.tsx`, which should be verified to exist and to be imported after this module to ensure correct ordering.

---

## `src/utils/interactionLifecycle.ts` (Lines 1–140 of 140)
- **Purpose:** This file coordinates native app interaction lifecycle events (`suspend` and `resume`) across the entire app using a single shared native `AppState` subscription. It provides a singleton `interactionLifecycle` controller that tracks whether the app's touch interactions are active or suspended (due to OS interruptions like notification shade, app switcher, or backgrounding). Components like `FastPressable`, `afterVisualFrame`, `navigation`, and launch controllers subscribe to this lifecycle to reset stuck pressed states or cancel pending transitions without remounting screens.
- **Why We Use It:** On mobile platforms, OS interruptions (e.g., Android notification shade, iOS Face ID prompts) can swallow touch-up events, leaving UI controls stuck in a pressed state. This file provides a centralized coordination mechanism so that all components can react to these interruptions uniformly, rather than each implementing their own AppState handling. The singleton pattern ensures there's only one native subscription, reducing overhead and preventing duplicate event handling.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L19:** A header comment block explaining the file's purpose: coordinating native app interaction lifecycle events (`suspend` and `resume`) across the entire app using a single shared native `AppState` subscription. It explains the UI impact: when a user is mid-press on a button or opening a sheet/modal and the OS interrupts the app (e.g., pulling down the Android notification shade, opening the app switcher, or backgrounding the app), touch-up events can be swallowed by the OS. Subscribing UI controls (`FastPressable`, `afterVisualFrame`, `navigation`, launch controllers) to `interactionLifecycle` lets them reset stuck pressed states or cancel pending transitions without remounting screens.
  - **L21–L22:** Defines the `InteractionLifecyclePhase` type as a union of `'suspend' | 'resume'`. This represents the two possible states: the app's touch interaction state is suspended (interrupted) or resumed (active again).
  - **L24–L25:** Defines the `LifecycleHandler` callback signature: a function that takes a `phase: InteractionLifecyclePhase` parameter. This is the type for functions that subscribe to lifecycle phase changes.
  - **L27–L30:** The `createInteractionLifecycle()` factory function returns an object with methods to manage lifecycle state. The comment explains this is a "single native subscription resets transient interaction state without remounting screens." Inside, it creates a `Set<LifecycleHandler>` called `handlers` to store registered listener callbacks.
  - **L32–L33:** Initializes `active = true` to track whether touch/gesture interactions are currently active (not blurred or backgrounded).
  - **L35–L36:** Initializes `foreground = true` to track whether the app is still in the foreground (true even during a native Android dialog blur). This is separate from `active` because the app can be in the foreground but not have active touch interactions (e.g., Android notification shade).
  - **L38–L39:** Initializes `epoch = 0` as a monotonically increasing counter incremented on every state transition. This allows consumers to detect stale state (e.g., if a component's stored epoch doesn't match the current epoch, it knows its state is stale).
  - **L41–L43:** Returns an object with an `isActive()` method that returns `active`. This allows consumers to check if normal screen touch interactions are active.
  - **L45–L46:** Adds an `isForeground()` method that returns `foreground`. This allows consumers to check if the app is in the foreground (not in background/inactive AppState).
  - **L48–L49:** Adds a `getEpoch()` method that returns the current `epoch` counter. This allows consumers to detect state changes without subscribing to events (useful for polling-based validation).
  - **L51–L55:** Adds a `register(handler)` method that registers a listener for `'suspend'`/`'resume'` transitions and returns an unsubscribe function. The unsubscribe function deletes the handler from the `handlers` Set.
  - **L57–L71:** Adds a `setActive(nextActive, nextForeground = nextActive)` method that updates the active/foreground flags and notifies all registered handlers if changed. It first checks if neither `active` nor `foreground` changed (L60) to avoid duplicate notifications. If changed, it updates both flags (L61–L62), increments `epoch` (L63), determines the phase (`'resume'` if active, `'suspend'` if not) (L64), and notifies each subscriber inside a try/catch (L67–L70) so one broken handler cannot block others. The catch logs an error but doesn't rethrow, ensuring resilient notification.
  - **L75–L76:** Creates a shared singleton `interactionLifecycle` controller used across the app. This ensures all components share the same lifecycle state and subscription.
  - **L78–L79:** Exports a convenience alias `registerInteractionLifecycleHandler` for subscribing a callback to the singleton lifecycle controller. This simplifies imports for consumers.
  - **L81–L85:** Defines a `NativeLifecycleSource` type matching React Native's `AppState` module for easy testing. It has `currentState: string | null` and an `addEventListener` method that takes an event type (`'change' | 'blur' | 'focus'`), a listener, and returns an object with a `remove` method.
  - **L87–L92:** Defines `bindNativeInteractionLifecycle(platform, source, lifecycle = interactionLifecycle)` which connects a native `AppState` source to the `interactionLifecycle` controller and returns a cleanup function.
  - **L93–L94:** Returns a no-op cleanup function if `platform === 'web'`, since web does not use native AppState blur/background gesture recovery.
  - **L96–L97:** Initializes `disposed = false` to track whether this binding has been disposed, so late native events are ignored.
  - **L99–L112:** Defines a `sync(state)` function that synchronizes the lifecycle controller with the given AppState string. It returns early if `disposed`, `!state`, or `state === 'unknown'` (L101). For iOS `'inactive'` state (L107–L110), it calls `lifecycle.setActive(false, true)` to suspend in-flight gestures but keep `foreground = true`, so foreground taps and screens/charts are never torn down or blocked until iOS actually transitions to `'background'`. For other states (L111), it calls `lifecycle.setActive(state === 'active')`.
  - **L114–L128:** Subscribes to standard AppState `'change'` events (`'active'`, `'background'`, `'inactive'`) at L115. For Android (L116–L129), it also subscribes to `'blur'` events (L119–L123) to reset interrupted gestures without disabling foreground controls when native dialogs blur the Activity, and `'focus'` events (L126–L128) to resume interactions when the Activity regains window focus while AppState is `'active'`.
  - **L131–L132:** Applies the initial AppState immediately upon binding by calling `sync(source.currentState)`.
  - **L134–L139:** Returns a cleanup function that marks the binding `disposed = true` and removes all native listeners by iterating over `subscriptions` and calling `remove()` on each.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L30: Uses a `Set` for handlers, preventing duplicate registrations and ensuring O(1) lookup.
  - L60: Early return on duplicate transitions prevents unnecessary notifications and epoch increments.
  - L67–L70: Try/catch in notification loop ensures one broken handler cannot block others, providing resilient error handling.
  - L76: Singleton pattern ensures consistent lifecycle state across all components.
  - L107–L110: Platform-specific handling for iOS `'inactive'` state correctly distinguishes between transient interruptions (Face ID, Control Center) and actual backgrounding, preventing unnecessary teardown of UI.
  - L122: Android `blur` handler correctly checks `source.currentState` to avoid disabling interactions when the app is still in the foreground.
- **Issues, Bugs & Risks:**
  - L84: The `addEventListener` signature includes `'change' | 'blur' | 'focus'` but React Native's `AppState` only supports `'change'`. The `'blur'` and `'focus'` events are not standard React Native `AppState` events—they may be custom extensions or misunderstandings. This could cause runtime errors if the native module doesn't support these events.
  - L122: The Android `blur` handler uses `source.currentState` which may be stale if the state changes between the event firing and the handler executing. This is a potential race condition, though likely benign since the state is updated synchronously by React Native.
  - L101: The `sync` function returns early if `state === 'unknown'`, but React Native's `AppState` may report `'unknown'` during initialization or transitions. This could cause missed state updates if the initial state is `'unknown'`.
- **Recommended Changes & Improvements:**
  - Verify that React Native's `AppState` module actually supports `'blur'` and `'focus'` events. If not, remove these subscriptions or replace them with the appropriate platform-specific events.
  - Add tests for the `sync` function with various states, including `'unknown'`, to ensure correct behavior during initialization and transitions.
  - Consider adding a maximum epoch value or overflow handling to prevent integer overflow in long-running apps (though unlikely to reach `Number.MAX_SAFE_INTEGER`).

---

## `src/utils/iosScrollPauseState.ts` (Lines 1–334 of 334)
- **Purpose:** This file coordinates scroll-active pausing on iOS to prevent live WebSocket ticks, store burst fan-outs, and background query notifications from triggering synchronous Fabric ShadowTree / CoreText layout commits while a UIScrollView is dragging or decelerating through momentum frames. It provides a ref-counted pause state that prevents UI jank during scrolling by pausing non-critical updates until the scroll settles. The module is strictly a no-op on Android and Web, so Android scrolling and tap/live-quote contracts remain completely untouched.
- **Why We Use It:** On iOS, UIScrollView's momentum scrolling can cause layout thrashing if other components (e.g., live quote updates, WebSocket ticks) try to update the UI during the scroll. By pausing these updates during scrolling and resuming after the scroll settles, the app achieves smoother scrolling performance. This is critical for a trading terminal where users frequently scroll through order books, price charts, and history lists while live data is streaming in. The ref-counting allows nested/concurrent lists to release safely without prematurely flushing another active scroll.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L13:** Imports React hooks (`useCallback`, `useEffect`, `useRef`), React Native types (`Platform`, `NativeScrollEvent`, `NativeSyntheticEvent`), and `registerInteractionLifecycleHandler` from `./interactionLifecycle`. The comment explains this file coordinates scroll-active pausing on iOS to prevent live WebSocket ticks, store burst fan-outs, and background query notifications from triggering synchronous Fabric ShadowTree / CoreText layout commits while a UIScrollView is dragging or decelerating through momentum frames. It's strictly a no-op on Android and Web.
  - **L15–L16:** Defines `ScrollPauseListener` type as a function that takes a `paused: boolean` parameter. This is the callback signature for subscribers to scroll pause state transitions.
  - **L17–L19:** Defines constants: `DEFAULT_SETTLE_MS = 90` (default settle time after scroll ends), `SAFETY_WATCHDOG_MS = 2600` (maximum time to wait before force-releasing pause), `DRAG_TO_MOMENTUM_GRACE_MS = 64` (grace period between drag end and momentum start).
  - **L21–L28:** Module-level state variables: `activeScrollCount` (ref count for nested/concurrent scrolls), `pausedState` (whether currently paused), `notifiedPausedState` (whether listeners have been notified), `settleTimer` (timer for settle delay), `watchdogTimer` (safety watchdog timer), `releaseRafId` (RAF ID for release frame), `lifecycleRegistered` (whether lifecycle registration has happened), and `listeners` (Set of scroll pause listeners).
  - **L30:** Defines `isIosRuntime()` helper that returns `Platform.OS === 'ios'`. This is used to gate all functionality to iOS only.
  - **L32–L39:** Defines `clearReleaseFrame()` function that cancels the `releaseRafId` if it's not null, using `cancelAnimationFrame` if available. This clears any pending release frame callback.
  - **L41–L51:** Defines `clearTimers()` function that clears both `settleTimer` and `watchdogTimer` if they're not null, then calls `clearReleaseFrame()`. This is a comprehensive cleanup function for all timers.
  - **L53–L62:** Defines `notifyListeners(nextPaused)` function that sets `notifiedPausedState` and iterates over listeners using `Array.from(listeners)` to avoid mutation during iteration. Each listener is called inside a try/catch (L56–L60) with an empty catch block to prevent subscriber errors from stalling scroll pause release.
  - **L64–L78:** Defines `ensureLifecycleRegistration()` function that registers a lifecycle handler if `lifecycleRegistered` is false. The handler calls `forceClearIosScrollPause()` on `'suspend'` phase. The try/catch (L69–L77) ignores errors in isolated test environments.
  - **L80–L114:** Defines `setPausedState(nextPaused)` function. If `nextPaused` is true (L81–L91): clears release frame, returns early if already paused and notified, sets `pausedState = true`, and notifies listeners if not already notified. If `nextPaused` is false (L93–L114): returns early if not paused, not notified, and no release RAF. Otherwise sets `pausedState = false`, clears release frame if not notified, and uses `requestAnimationFrame` to delay the release notification (L101–L110) to ensure it happens after the current frame, or calls `notifyListeners(false)` directly if RAF is not available (L113).
  - **L116–L129:** Defines `armWatchdog()` function that clears any existing `watchdogTimer` and sets a new one for `SAFETY_WATCHDOG_MS` (2600ms). When the watchdog fires, it resets `activeScrollCount` to 0, clears `settleTimer`, and calls `setPausedState(false)`. This is a safety mechanism to prevent indefinite pausing if scroll events are missed.
  - **L131–L134:** Exports `isIosScrollPaused()` function that returns `true` if `isIosRuntime()` and `pausedState` are both true. This is a public API to check if scroll pause is active.
  - **L136–L152:** Exports `beginIosScrollPause()` function that marks an iOS scroll interaction as active. It returns early if not iOS runtime (L141–L143), calls `ensureLifecycleRegistration()` (L144), clears any existing `settleTimer` (L145–L148), increments `activeScrollCount` (L149), arms the watchdog (L150), and calls `setPausedState(true)` (L151). This is ref-counted so nested/concurrent lists release safely without prematurely flushing another active scroll.
  - **L154–L187:** Exports `endIosScrollPause(settleMs = DEFAULT_SETTLE_MS)` function that releases one iOS scroll interaction token. It returns early if not iOS runtime (L159–L161), decrements `activeScrollCount` if > 0 (L162–L164), returns early if `activeScrollCount > 0` (L165–L167), clears `watchdogTimer` and `settleTimer` (L168–L174), sets `delay` to `Math.max(0, settleMs)` (L175), and if `delay === 0` calls `setPausedState(false)` immediately (L176–L180), otherwise sets a `settleTimer` with the delay (L181–L186) that calls `setPausedState(false)` if `activeScrollCount === 0`.
  - **L189–L198:** Exports `forceClearIosScrollPause()` function that immediately clears any active iOS scroll pause (e.g., on blur/reset/tests). It resets `activeScrollCount` to 0, calls `clearTimers()`, sets `shouldNotify` to `pausedState || notifiedPausedState`, sets `pausedState = false`, and notifies listeners if `shouldNotify` is true.
  - **L200–L207:** Exports `subscribeIosScrollPause(listener)` function that subscribes to iOS scroll pause state transitions. It calls `ensureLifecycleRegistration()`, adds the listener to `listeners`, and returns an unsubscribe function that deletes the listener from `listeners`.
  - **L209–L217:** Defines `ScrollEventHandler` type and `IosScrollPauseHookOptions` type with optional callbacks for `onScrollBeginDrag`, `onScrollEndDrag`, `onMomentumScrollBegin`, `onMomentumScrollEnd`, and `settleMs`.
  - **L219–L230:** Defines `useIosScrollPauseHandlers(options?)` hook that returns memoized scroll event callbacks. It creates refs: `tokenHeldRef` (whether token is held), `momentumActiveRef` (whether momentum is active), `dragGraceTimerRef` (grace timer), and `optionsRef` (options). The `optionsRef.current` is updated on every render (L230) to ensure the latest options are used.
  - **L232–L237:** Defines `clearGraceTimer` callback that clears `dragGraceTimerRef` if not null.
  - **L239–L251:** Defines `acquireToken` callback that returns early if not iOS runtime (L240–L242), clears grace timer (L243), and if `tokenHeldRef` is false, sets it to true and calls `beginIosScrollPause()` (L244–L246), otherwise refreshes the watchdog during long continuous drags (L247–L250).
  - **L253–L260:** Defines `releaseToken` callback that clears grace timer, sets `momentumActiveRef` to false, and if `tokenHeldRef` is true, sets it to false and calls `endIosScrollPause(optionsRef.current?.settleMs)` (L253–L259).
  - **L262–L266:** Defines a `useEffect` that returns a cleanup function calling `releaseToken()` on unmount.
  - **L268–L290:** Defines another `useEffect` that returns early if not iOS runtime (L269–L271). It subscribes to `subscribeIosScrollPause` (L272–L278) to clear grace timer and reset refs when pause is released, and subscribes to `registerInteractionLifecycleHandler` (L279–L285) to clear grace timer and reset refs on `'suspend'` phase. The cleanup function unsubscribes both (L286–L289).
  - **L292–L296:** Defines `onScrollBeginDrag` callback that sets `momentumActiveRef` to false, calls `acquireToken()`, and forwards to `optionsRef.current?.onScrollBeginDrag?.(event)`.
  - **L298–L302:** Defines `onMomentumScrollBegin` callback that sets `momentumActiveRef` to true, calls `acquireToken()`, and forwards to `optionsRef.current?.onMomentumScrollBegin?.(event)`.
  - **L304–L320:** Defines `onScrollEndDrag` callback that forwards to `optionsRef.current?.onScrollEndDrag?.(event)` (L305), returns early if not iOS runtime (L306–L308), calculates velocity from `event?.nativeEvent?.velocity?.x` and `.y` (L309–L310), checks if `hasVelocity` is true (velocity > 0.05) (L311), clears grace timer (L313), sets a grace timer with `DRAG_TO_MOMENTUM_GRACE_MS * 2` if hasVelocity, otherwise `DRAG_TO_MOMENTUM_GRACE_MS` (L314–L319), and if `momentumActiveRef` is false, calls `releaseToken()` (L316–L318).
  - **L322–L325:** Defines `onMomentumScrollEnd` callback that calls `releaseToken()` and forwards to `optionsRef.current?.onMomentumScrollEnd?.(event)`.
  - **L327–L333:** Returns an object with `onScrollBeginDrag`, `onScrollEndDrag`, `onMomentumScrollBegin`, and `onMomentumScrollEnd` callbacks.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - L17–L19: Well-tuned constants for settle time (90ms), watchdog (2600ms), and grace period (64ms) balance responsiveness and smoothness.
  - L21–L28: Ref-counting (`activeScrollCount`) allows nested/concurrent scrolls to release safely without prematurely flushing another active scroll.
  - L53–L62: Try/catch in `notifyListeners` prevents subscriber errors from stalling scroll pause release, providing resilient error handling.
  - L101–L110: Using `requestAnimationFrame` to delay release notification ensures it happens after the current frame, preventing layout thrashing.
  - L116–L129: Watchdog mechanism (2600ms) prevents indefinite pausing if scroll events are missed, providing a safety net.
  - L230: Updating `optionsRef.current` on every render ensures the latest options are used, avoiding stale closure issues.
  - L309–L311: Velocity check in `onScrollEndDrag` distinguishes between slow drag end (immediate release) and fast drag end (grace period for momentum), improving smoothness.
- **Issues, Bugs & Risks:**
  - L273: The condition `!paused && activeScrollCount === 0` in the `subscribeIosScrollPause` callback may be redundant or confusing, since `activeScrollCount` is a module-level variable that may not be in scope in the React hook context. This could cause incorrect behavior if `activeScrollCount` is not accessible.
  - L309–L310: The velocity check uses `event?.nativeEvent?.velocity?.x` and `.y`, but the `NativeScrollEvent` type may not have a `velocity` property in all React Native versions. This could cause runtime errors if the property doesn't exist.
  - L314–L319: The grace timer logic is complex and may have edge cases where the timer is set but the momentum event never fires, causing the token to be held indefinitely. The watchdog (L116–L129) should mitigate this, but the interaction between grace timer and watchdog is not fully clear.
- **Recommended Changes & Improvements:**
  - Add comments explaining the interaction between `activeScrollCount`, grace timers, and the watchdog to clarify the logic flow.
  - Add tests for edge cases: rapid scroll start/end, nested scrolls, missing momentum events, and velocity = 0.
  - Consider adding a maximum `activeScrollCount` limit to prevent runaway ref counting in case of bugs.
  - Verify that `NativeScrollEvent` has a `velocity` property in the target React Native version, or add a fallback if it doesn't exist.


---
<!-- chunk:m09-c041 in=7912 out=6675 verified=true -->

# Audit Report: m09-c041

---

## `src/utils/memoryPressure.ts` (Lines 1–62 of 62)

- **Purpose:** Provides a lightweight, zero-dependency, cross-platform (iOS + Android) memory-pressure event bus. It allows various subsystems (hidden retained screens, WebView HTML buffers, cached data) to register trim handlers that release non-essential RAM when the OS signals memory pressure (`memoryWarning`) or when the app enters the background. It also provides throttling/coalescing logic for background trims to prevent thrashing.

- **Why We Use It:** This exists to prevent circular imports between `AppProviders`, UI screens, and low-level caches. Without a dedicated event bus, each subsystem would need to import from the others, creating circular dependency chains. By centralizing the memory-pressure dispatch in an isolated utility module, all subsystems can register independently and be notified without coupling. The coalescing logic (L25, L44–50) prevents duplicate lifecycle hook invocations from thrashing the system.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** File header comment block. Describes the file's purpose (memory-pressure event bus for iOS + Android), explains why it exists (prevents circular imports), and identifies the key dispatch triggers (iOS `memoryWarning` and background entry on iOS/Android).
  - **L16:** Exports the `MemoryPressureReason` type alias, which is a union of three string literals: `'background'`, `'memoryWarning'`, and `'manual'`. These represent the three scenarios that trigger a memory trim.
  - **L18:** Exports the `MemoryPressureListener` type, a function signature accepting a `MemoryPressureReason` parameter with void return. This is the contract for all registered listeners.
  - **L20:** Creates a module-level `Set<MemoryPressureListener>` called `listeners`. Using a `Set` guarantees uniqueness (same function reference cannot be added twice) and provides O(1) add/delete operations.
  - **L21:** Initializes `lastBackgroundTrimAtMs` to `0`. This timestamp tracks the last time a background trim was dispatched, used for the 500ms cooldown.
  - **L22:** Initializes `trimCount` to `0`. A diagnostic counter tracking total number of trims dispatched.
  - **L23:** Initializes `lastTrimReason` to `null`. Stores the reason of the most recent trim dispatch.
  - **L24:** Initializes `lastTrimAtMs` to `0`. Stores the timestamp of the most recent trim dispatch (all reasons, not just background).
  - **L25:** Defines `BACKGROUND_TRIM_COOLDOWN_MS` as `500`. This constant prevents rapid-fire duplicate background trim dispatches within a 500ms window.
  - **L27–30:** JSDoc comment explaining the `registerMemoryPressureListener` function: it registers a callback for memory trims and returns an unsubscribe handle.
  - **L31:** Function signature: `registerMemoryPressureListener(listener: MemoryPressureListener): () => void`. Returns a closure that can remove the listener.
  - **L32:** Adds the provided `listener` to the module-level `listeners` Set.
  - **L33–35:** Returns an arrow function (unsubscribe handle) that deletes the specific `listener` from the Set. This is the standard pub/sub unsubscribe pattern.
  - **L38–42:** JSDoc comment explaining `dispatchMemoryPressureTrim`: dispatches trims to all listeners. `'memoryWarning'` and `'manual'` always execute immediately; `'background'` coalesces within 500ms to avoid thrashing.
  - **L43:** Function signature: `dispatchMemoryPressureTrim(reason: MemoryPressureReason): void`.
  - **L44–50:** Background-specific cooldown logic. If `reason === 'background'`, it checks `Date.now()` against `lastBackgroundTrimAtMs`. If less than 500ms have elapsed, the dispatch is suppressed (returns early). Otherwise, updates `lastBackgroundTrimAtMs` to `now`. This prevents multiple lifecycle hook fires (e.g., `onBlur` + `onBackground`) from triggering redundant trims.
  - **L52:** Increments `trimCount` for diagnostic/observability purposes.
  - **L53:** Updates `lastTrimReason` to the current dispatch reason.
  - **L54:** Updates `lastTrimAtMs` to `Date.now()` for the current dispatch.
  - **L56:** Iterates over `Array.from(listeners)`. Creating a snapshot array prevents mutation-during-iteration bugs if a listener registers/unregisters other listeners during iteration.
  - **L57–61:** Wraps each listener invocation in a try/catch. The comment on L60 explains: "One failing trim callback must never block reclaiming RAM from other subsystems." The empty catch block silently swallows errors to ensure all listeners get a chance to release memory.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a purely client-side event bus with no network calls.

- **Strengths:**
  - L20: Using a `Set` instead of an array prevents duplicate registrations and provides efficient O(1) removal.
  - L56: `Array.from(listeners)` snapshot iteration is defensive against mutation-during-iteration (a common React Native bug pattern).
  - L57–61: Try/catch around each listener ensures fault isolation — one failing subsystem cannot block memory reclamation in others.
  - L44–50: Background trim coalescing prevents thrashing from redundant lifecycle hooks on both iOS and Android.
  - Clean unsubscribe pattern (L33–35) allows components to clean up in `useEffect` return functions.

- **Issues, Bugs & Risks:**
  - L22–24: `trimCount`, `lastTrimReason`, `lastTrimAtMs` are module-level diagnostic variables that are never exposed or read externally. They consume memory indefinitely and provide no observable value (no devtools integration, no telemetry export). This is dead code that should either be exposed via a getter or removed.
  - L59: The empty `catch` block silently swallows all errors. While the comment explains the rationale, in practice this could mask real bugs in listener implementations during development. A development-mode warning (`console.warn` or `__DEV__`-guarded logging) would aid debugging.
  - No file is missing a closing brace on L62 — the function appears to end without a closing `}` for the `dispatchMemoryPressureTrim` function body, suggesting the file slice may be truncated (the original 62-line file should have a closing `}` after L61).

- **Recommended Changes & Improvements:**
  1. Expose `trimCount`, `lastTrimReason`, `lastTrimAtMs` via a diagnostic getter function (e.g., `getMemoryPressureDiagnostics()`) or integrate with a telemetry system so these values are actionable.
  2. Add a `__DEV__`-guarded `console.warn` in the catch block at L59 to surface listener errors during development without affecting production.
  3. Consider adding a maximum listener count guard (e.g., 50) to detect runaway registration leaks during development.

---

## `src/utils/navigation.ts` (Lines 1–87 of 87)

- **Purpose:** Provides two navigation utility functions used throughout the app's header back buttons and screen close actions. `safeRouterBack` safely pops the navigation stack or falls back to replacing with a fallback href (handling deep links, cold starts, and React Navigation edge cases). `scheduleBackNavigationAfterVisualFrame` delays the back navigation by one visual frame so the button's pressed state paints before the expensive stack pop, and coalesces rapid double-taps into a single pop.

- **Why We Use It:** Native navigation back actions in React Native/Expo Router can be unreliable — `router.back()` sometimes throws in deep link or modal states, and rapid taps can cause stack corruption. This module provides a safe wrapper that handles these edge cases. The visual-frame scheduling pattern prevents UI jank where the button press animation competes with the navigation transition.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** File header comment. Describes the two exported functions: `safeRouterBack` (safe back with fallback) and `scheduleBackNavigationAfterVisualFrame` (frame-delayed back navigation with tap coalescing).
  - **L19–20:** Imports `scheduleAfterVisualFrame` from `./afterVisualFrame`. This utility waits for one painted frame (with a 120ms fallback timeout) before executing the callback.
  - **L22–23:** Imports `registerInteractionLifecycleHandler` from `./interactionLifecycle`. This allows cancelling pending back actions when the app is backgrounded or blurred.
  - **L25–30:** Defines a local `BackRouter` type describing the minimal router interface needed: `canGoBack?: () => boolean`, `back: () => void`, and `replace: (href: any) => void`. This structural typing allows the function to accept any router-like object without requiring the full Expo Router type.
  - **L32:** Comment explaining `safeRouterBack`: pops the stack if possible, replaces with fallback otherwise.
  - **L33:** Function signature: `export function safeRouterBack(router: BackRouter, fallbackHref: any = '/')`. Default fallback is ` '/' ` (home screen).
  - **L34–38:** First try/catch block. Checks if `canGoBack` is a function and returns `true`. If so, calls `router.back()` and returns early. This is the happy path.
  - **L40–44:** Catch block handles React Navigation throwing "The action 'GO_BACK' was not handled" even when `canGoBack()` returns `true` — a known issue with deep links and modal states. The comment explains the fallthrough to `router.replace`.
  - **L46–47:** Fallback path: if `canGoBack()` was unavailable, returned false, or `back()` threw, replaces with `fallbackHref`.
  - **L50–51:** Module-level variable `cancelPendingBackNavigation` initialized to `null`. Holds the cancellation function for any currently queued back navigation, enabling coalescing.
  - **L53–59:** Registers an interaction lifecycle handler at module load time. When the `phase` is `'suspend'` (app backgrounded/blurred), it calls any pending cancellation and nulls the reference. This prevents stale back navigations from firing after the app is suspended.
  - **L61–65:** JSDoc comment explaining `scheduleBackNavigationAfterVisualFrame`: lets the touch-down frame paint before executing the navigation action, preventing visual jank.
  - **L66:** Function signature: `export function scheduleBackNavigationAfterVisualFrame(action: () => void): () => void`. Returns a cancellation function.
  - **L67–69:** Calls `cancelPendingBackNavigation?.()` to cancel any previously queued back navigation. This implements tap coalescing — multiple rapid taps result in only one pop.
  - **L71–75:** Calls `scheduleAfterVisualFrame` with a callback that: (1) nulls `cancelPendingBackNavigation` (the action is now executing), and (2) invokes the provided `action`. The visual frame scheduler ensures the button's pressed state has painted before the expensive navigation happens.
  - **L77–81:** Creates a `cancel` closure that: (1) calls `cancelFrame()` to cancel the frame timer, and (2) conditionally nulls `cancelPendingBackNavigation` only if it matches the current `cancel` reference (identity check prevents stale cancellation from nulling a newer request).
  - **L83:** Assigns `cancelPendingBackNavigation = cancel` so the next invocation of `scheduleBackNavigationAfterVisualFrame` can cancel this pending request.
  - **L85:** Returns the `cancel` function so callers can explicitly cancel if needed.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is purely client-side navigation logic.

- **Strengths:**
  - L34–44: Dual try/catch pattern with graceful fallback handles multiple React Navigation edge cases (deep links, modals, `canGoBack` inconsistencies).
  - L53–59: Lifecycle-aware cancellation prevents stale navigations from firing after app suspension — a subtle but important UX safeguard.
  - L80: Identity check (`cancelPendingBackNavigation === cancel`) prevents stale cancellation closures from nulling a newer request — a defensive pattern against race conditions.
  - L67–69: Tap coalescing ensures rapid double-taps don't corrupt the navigation stack.
  - The `BackRouter` type (L26–30) is structurally typed, making it compatible with both Expo Router and React Navigation router objects.

- **Issues, Bugs & Risks:**
  - L29: `replace: (href: any) => void` uses `any` for the href parameter. This loses type safety — a typo in a route path would not be caught at compile time. Using a branded string type or at minimum `string` would be safer.
  - L51: `cancelPendingBackNavigation` is a module-level mutable variable. In React Native's single-threaded JS environment this is safe, but if this module were ever used in a worker or concurrent context, it would be a race condition.
  - L54–58: The lifecycle handler is registered at module load time and never unregistered. If the module is hot-reloaded during development, duplicate handlers could accumulate. However, since `registerInteractionLifecycleHandler` likely handles deduplication internally, this is a low risk.
  - L73: `cancelPendingBackNavigation = null` is set before `action()` executes. If `action()` itself calls `safeRouterBack`, the null is already set, preventing self-cancellation. This is correct but fragile — any reordering could introduce bugs.

- **Recommended Changes & Improvements:**
  1. Replace `href: any` on L29 with `href: string` for better type safety.
  2. Add a comment on L73 explaining why nulling before `action()` is intentional (prevents self-cancellation).
  3. Consider exposing `cancelPendingBackNavigation` state for testing purposes (e.g., via a `__test_only_getPendingBack()` helper).

---

## `src/utils/navigationPrefetch.ts` (Lines 1–379 of 379)

- **Purpose:** Provides React Query data prefetching helpers triggered before or during screen transitions (e.g., tapping a symbol to open Chart, Quote Details, or Order Ticket). These helpers warm the React Query cache and live candle engine cache in the background so destination screens can render real data immediately without loading spinners. Supports both authenticated broker sessions and anonymous public demo markets.

- **Why We Use It:** In a trading app, perceived performance is critical. When a user taps a symbol, they expect instant data. Prefetching account summaries, instrument metadata, candle history, and margin calculations during navigation transitions (rather than waiting for the destination screen to mount) eliminates loading spinners and creates a seamless UX. The session-scoped design ensures prefetches are correctly isolated per broker session.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–20:** File header comment. Describes the file's purpose (React Query prefetching for screen transitions), explains the benefit (instant data rendering), and notes it indirectly speeds up Chart, Quote Details, and Order Ticket UI screens.
  - **L22–23:** Imports `getAccountSummary` from `../api/account` — fetches account summary for a specific login.
  - **L25–29:** Imports `commitCandleHistoryResponse` and `getCandleHistory` from `../domain/candles/api/candles` — candle history fetchers with provenance commit helpers.
  - **L31–32:** Imports `fetchInstrumentMeta` from `../api/instruments` — instrument metadata (digits, contract size, volume step).
  - **L34–35:** Imports `fetchMarketStatus` and `MarketStatusDTO` type from `../api/marketStatus` — market status (`quote_open`, `trade_open`).
  - **L37–43:** Imports candle history constants (`CANDLE_HISTORY_QUERY_GC_MS`, `DEFAULT_CANDLE_HISTORY_LIMIT`, `LATEST_DAILY_CANDLE_HISTORY_LIMIT`) and `normalizeCandleHistoryTimeframeStrict`.
  - **L45–46:** Imports `normalizeSymbol` from `../domain/symbols` — symbol normalization.
  - **L48–49:** Imports `appQueryClient` from `../state/providers/AppProviders` — the shared React Query client instance.
  - **L51–52:** Imports `captureActiveBrokerSession` from `../state/activeBrokerSession` — captures the active broker session for session-scoped prefetches.
  - **L54–55:** Imports `getAccountSummaryQueryKey` from `../query/account` — query key builder for account summary.
  - **L57–61:** Imports `isSessionQueryCacheNamespaceCurrent` and `runSessionBoundQuery` from `../query/authenticatedQueryScope` — session-bound query execution and namespace validation.
  - **L63–64:** Imports `getMarketStatusQueryKey` from `../query/marketStatus` — market status query key.
  - **L66–67:** Imports `INSTRUMENT_META_QUERY_VERSION` from `../query/instruments` — query key version constant.
  - **L69–70:** Imports `candleKeys` from `../domain/candles/query/candles` — candle history query key factory.
  - **L72–76:** Imports `getOrrnnDemoPublicCandleQueryOptions` and `resolveOrrnnDemoPublicCandleSelection` — logged-out public demo candle query options.
  - **L78–79:** Imports `mergeHistoryIntoCandleCache` from `../domain/candles/state/candleCache` — merges fetched bars into in-memory cache.
  - **L81–82:** Imports `liveCandlesEngine` from `../api/ws/liveCandlesEngine` — singleton live candles engine for authenticated chart history.
  - **L84–85:** Imports `resolveChartSelectionHistoryWarmupPolicy` — resolves 120 bars (open/unknown) vs 500 bars (`quote_open === false`).
  - **L87–88:** Imports `isOrrnnDemoPublicMarketSelection` — detects logged-out public demo market.
  - **L90–91:** Imports `useUserPreferences` — Zustand store for `brokerId`, `isLoggedIn`, `tradeVolume`.
  - **L93–94:** Imports `calculatorsApi` and `MarginCalcPayload` type — margin calculation API.
  - **L96–97:** Imports `getMarginCalculationQueryKey` — margin calculation query key.
  - **L99–100:** Imports `normalizeTradeVolume` — volume normalization matching Order Ticket clamped lot size.
  - **L102–118:** `prefetchAccountSummary(login?: string)`: Captures the active broker session (L105), bails out if missing login or capture (L106). Extracts `cacheNamespace` (L107). Fire-and-forget prefetch with 2-second staleTime (L110–117). Uses `runSessionBoundQuery` for session-scoped execution (L112–115). Silent `.catch(() => {})` on L117 swallows errors.
  - **L120–137:** `prefetchInstrument(symbol: string)`: Normalizes symbol (L122), captures session (L123), extracts cacheNamespace (L124). Bails out if symbol blank or no session (L127–129). Prefetches with 1-hour staleTime (L135). Query key: `['instrument', cacheNamespace, INSTRUMENT_META_QUERY_VERSION, normalizedSymbol]` (L133). Note: `fetchInstrumentMeta` is called with original `symbol`, not `normalizedSymbol` (L134) — potential inconsistency.
  - **L139–173:** `prefetchChartCandles(symbol: string, timeframe: string)`: Normalizes both symbol and timeframe (L141–142). Captures session (L143). Bails out if missing (L147–149). Prefetches candle history with `DEFAULT_CANDLE_HISTORY_LIMIT` (L158). Uses `commitCandleHistoryResponse` with a merge callback (L162–168) that merges into `candleCache` with provenance. 30-second staleTime, custom gcTime (L170–171).
  - **L175–190:** `prefetchOrrnnDemoPublicCandles(symbol: string, timeframe: string)`: Validates/normalizes via `resolveOrrnnDemoPublicCandleSelection` (L181). Uses `fetchQuery` (not `prefetchQuery`) for public demo candles (L187–189). Returns bar count or 0 on error.
  - **L192–271:** `prefetchChartSelectionHistory(symbol: string, timeframe: string)`: Complex orchestration function. Trims and normalizes symbol (L203–204). Checks if user is in public demo market (L213–223) — if so, delegates to `prefetchOrrnnDemoPublicCandles`. For authenticated users: captures session (L226–230), checks cached market status (L233–235), resolves initial bar limit (120 vs 500) via `resolveChartSelectionHistoryWarmLimit` (L235). Starts initial history prefetch (L238–242). Concurrently fetches market status (L245–252). If `quote_open !== false` or namespace is stale, returns initial history (L256–261). Otherwise upgrades to 500 bars (L264–268). Catch fallback returns `initialHistoryPromise` (L270).
  - **L273–301:** `prefetchLatestDailyCandle(symbol: string)`: Normalizes symbol (L275). Captures session (L276–277). Bails out if missing (L279–281). Fetches 'D1' timeframe with `LATEST_DAILY_CANDLE_HISTORY_LIMIT` (L286–291). Uses `commitCandleHistoryResponse` with `currentCandle` fallback (L293–296). 30-second staleTime (L298).
  - **L303–309:** `prefetchChartContext(symbol: string, timeframe: string)`: Uses `Promise.allSettled` (L305) to prefetch both instrument metadata and chart candles in parallel. `allSettled` ensures neither failure blocks the other.
  - **L311–314:** `prefetchDailyCandles(symbol: string)`: Alias for `prefetchLatestDailyCandle` (L313). Note: does not await the result.
  - **L316–320:** `prefetchQuoteDetails(symbol: string)`: Fire-and-forget prefetch of both instrument metadata and daily candles (L318–319). Does not await results.
  - **L322–369:** `prefetchOrderTicketMargin(login?: string, symbol?: string)`: Normalizes symbol (L324). Converts login to Number (L325). Validates login is finite and positive (L329). Captures session (L326). Reads cached instrument metadata for volume constraints (L336–340). Normalizes trade volume using cached min/max/step (L342–346). Validates volume > 0 (L348–350). Builds `MarginCalcPayload` with hardcoded `side: 'buy'` (L353–358). Fire-and-forget prefetch with 30-second staleTime (L361–368).
  - **L371–378:** `prefetchOrderTicketData(login?: string, symbol?: string)`: Orchestrates prefetch of account summary (L373), and conditionally instrument metadata + margin (L374–377). Only prefetches instrument/margin if symbol is provided.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Account Summary:** `getAccountSummary(login)` — REST API call, session-scoped via `runSessionBoundQuery`.
  - **Instrument Metadata:** `fetchInstrumentMeta(symbol, cacheNamespace)` — REST API call.
  - **Candle History:** `getCandleHistory(symbol, timeframe, limit, { cacheNamespace })` — REST API call.
  - **Market Status:** `fetchMarketStatus(symbol)` — REST API call, DTO includes `quote_open` boolean.
  - **Margin Calculation:** `calculatorsApi.calculateMargin(payload)` — REST API call, payload: `{ account_login, symbol, side, volume }`.
  - **Live Candles Engine:** `liveCandlesEngine.prefetchHistory(symbol, timeframe, limit)` — WebSocket-based history prefetch.
  - All queries use `runSessionBoundQuery(cacheNamespace, queryFn)` for session isolation.
  - StaleTimes: Account Summary 2s, Instrument 1h, Candles 30s, Market Status 30s, Margin 30s.
  - Error handling: All `.catch(() => {})` or `.catch(() => 0)` — silent swallowing.

- **Strengths:**
  - L105–106, L123–128, L143–148, L226–230: Consistent session-scoped guard pattern across all prefetch functions — prevents stale data from wrong sessions.
  - L213–223: Public demo market detection correctly bifurcates the prefetch path, avoiding authenticated API calls for anonymous users.
  - L238–270: Concurrent market status + history prefetch with intelligent upgrade logic (120 → 500 bars) based on `quote_open` status — reduces redundant API calls.
  - L305: `Promise.allSettled` in `prefetchChartContext` ensures partial failures don't block independent prefetches.
  - L336–346: Reading cached instrument metadata for volume normalization ensures the prefetched margin matches what the Order Ticket screen will actually use — critical for consistency.
  - L361–368: `void` prefix on fire-and-forget prefetches is intentional and correct for unhandled promise patterns.

- **Issues, Bugs & Risks:**
  - L134: `fetchInstrumentMeta(symbol, cacheNamespace)` uses the original `symbol` parameter, not `normalizedSymbol`. If `normalizeSymbol` transforms the symbol (e.g., uppercase), the API call may fetch metadata for the wrong symbol or fail silently. This is a potential bug — should be `fetchInstrumentMeta(normalizedSymbol, cacheNamespace)`.
  - L213: `useUserPreferences.getState()` is called inside a prefetch function. Zustand's `getState()` is synchronous and safe, but if the preferences store changes between the prefetch initiation and the user actually navigating, the prefetch decision (public demo vs authenticated) could be stale. This is a minor race condition.
  - L255–270: The `statusPromise.then().catch()` chain has a subtle issue: if `statusPromise` resolves with `quote_open: false` but the namespace check fails (L259), it returns `initialHistoryPromise`. However, if `initialHistoryPromise` also rejects, the outer `.catch(() => initialHistoryPromise)` on L270 would return a rejected promise. The error handling chain is fragile.
  - L356: Hardcoded `side: 'buy'` in `prefetchOrderTicketMargin` assumes the user is always buying. If the Order Ticket supports sell orders, this prefetch would be incorrect for that case. The comment doesn't acknowledge this limitation.
  - L312–314: `prefetchDailyCandles` calls `prefetchLatestDailyCandle` without awaiting — the return value is a Promise that is silently dropped. If the caller expects synchronous completion, this could cause data to be unavailable when needed.
  - L371–378: `prefetchOrderTicketData` does not await any of its internal calls. This is intentional (fire-and-forget), but there's no mechanism to know when all prefetches complete, making it impossible to synchronize with screen mount.

- **Recommended Changes & Improvements:**
  1. **L134:** Fix the inconsistency: use `normalizedSymbol` instead of `symbol` in `fetchInstrumentMeta(normalizedSymbol, cacheNamespace)` to match the query key.
  2. **L255–270:** Add explicit error logging in the `.catch()` handler to aid debugging of failed prefetch chains.
  3. **L356:** Document the `side: 'buy'` assumption explicitly, or make it configurable if sell-side margin prefetch is needed.
  4. **L312–314:** Consider returning the Promise from `prefetchDailyCandles` so callers can optionally await it.
  5. **L371–378:** Add a mechanism to aggregate prefetch completion (e.g., return `Promise.allSettled([...])`) so callers can synchronize with screen mount timing.
  6. **General:** Consider adding a development-mode diagnostic that logs prefetch hit rates and latency to validate that prefetches are actually improving UX.


---
<!-- chunk:m09-c042 in=9385 out=4268 verified=true -->

## `src/utils/otaCrashRecovery.ts` (Lines 1–650 of 887)
- **Purpose:** This file implements a multi-layer OTA anti-brick and crash-loop self-healing engine for RTX5. It provides boot crash-loop detection, fatal JS error interception, persisted watchdog telemetry, and automated recovery via OTA update fetching. The file coordinates between the native `expo-updates` infrastructure and the app's crash recovery flow, enabling safe recovery mode when the app is stuck in a crash loop due to a bad OTA update.

- **Why We Use It:** Without this engine, a shipped OTA update that crashes immediately on startup would trap users in an infinite crash loop — every tap of the app icon would fail before `useOtaUpdateOnLaunch` (which runs after 1.5s) could execute. This file runs its boot watchdog BEFORE React rendering begins, using only minimal dependencies (AsyncStorage, expo-updates, react-native core) so that a broken app module can never break recovery itself. It is called from `entry-classic.js` and provides the state management layer for `<OtaSafeRecoveryScreen />`.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–42:** File-level documentation header explaining the multi-layer protection strategy: (1) Boot Crash-Loop Watchdog persisted in AsyncStorage, (2) Live Fatal JS Error Interceptor installed before Sentry, (3) Module-Load Catch in `entry-classic.js`, (4) Native `app.json` `ON_ERROR_RECOVERY` config. Documents dependency discipline — no Zustand, React Query, Reanimated, or trading modules allowed.
  - **L44–49:** Import declarations for minimal dependencies: `AsyncStorage`, `expo-updates`, `react-native` core (`AppState`, `Platform`), `APP_DISPLAY_VERSION` config constant, `serializeStartupError` utility, and `redactSensitiveString` security utility. These are intentionally minimal to avoid circular dependencies with broken app modules.
  - **L51:** Exported constant `OTA_BOOT_WATCHDOG_STORAGE_KEY` = `'rtx5.ota.boot_watchdog.v1'` — the AsyncStorage key for persisted crash loop telemetry.
  - **L53–54:** `OTA_BOOT_HEALTHY_SETTLE_MS` = 6000ms — the amount of clean uptime required before boot counters are considered reset (healthy).
  - **L56–57:** `OTA_CRASH_LOOP_WINDOW_MS` = 300000ms (5 minutes) — the time window during which repeated crashes/incomplete boots are counted toward crash loop detection.
  - **L59–61:** `OTA_INCOMPLETE_BOOT_THRESHOLD` = 2 — number of consecutive incomplete boots required to trigger pre-load Safe Recovery (2 prior failed launches means 3rd launch enters Safe Recovery before loading app code).
  - **L63–64:** `OTA_BOOT_WATCH_READ_TIMEOUT_MS` = 100ms — caps the initial AsyncStorage read so slow/corrupted storage never stalls healthy launches.
  - **L66–67:** `OTA_RECOVERY_QUIESCE_TIMEOUT_MS` = 1500ms — caps the `prepareForOtaReload()` quiesce wait during emergency recovery reload.
  - **L69–70:** `OTA_RECOVERY_RELOAD_TIMEOUT_MS` = 9000ms — watchdog timeout if native `Updates.reloadAsync()` fails to restart the JS runtime.
  - **L72–74:** `OTA_RECOVERY_RETRY_LIMIT` = 2 and `OTA_RECOVERY_RETRY_DELAY_MS` = 1000ms — bounded retry policy for XPrem manifest/bundle fetches during recovery.
  - **L76–82:** `OtaRecoveryPhase` type union: `'inactive' | 'checking' | 'downloading' | 'restarting' | 'no-update' | 'error'` — represents the lifecycle phases of the recovery process.
  - **L84–89:** `OtaRecoveryReason` type union: `'boot-crash-loop' | 'module-load-error' | 'fatal-js-error' | 'error-boundary' | 'manual'` — categorizes why recovery was triggered.
  - **L91–97:** `BootWatchdogRecord` interface — persisted telemetry record containing `updateKey`, `incompleteBoots`, `explicitCrashes`, `lastAttemptAt`, and optional `lastCrashSummary`.
  - **L99–108:** `OtaRecoverySnapshot` interface — the in-memory state snapshot exposed to React via `useSyncExternalStore`, including `active`, `phase`, `reason`, `errorSummary`, `statusMessage`, `targetVersion`, `retryNonce`, and `bypassBootWatch`.
  - **L110–113:** `ErrorUtilsLike` type — structural type for React Native's global `ErrorUtils` with optional `getGlobalHandler` and `setGlobalHandler` methods.
  - **L115–118:** `GlobalWithErrorUtils` type — extends `globalThis` with optional `ErrorUtils` and `__rtx5NotifyAppReady` properties.
  - **L120–136:** `RecoveryDependencies` type — dependency injection interface containing `storage`, `updates` (with `isEnabled`, `isEmbeddedLaunch`, `isEmergencyLaunch`, `updateId`, `latestContext`, `checkForUpdateAsync`, `fetchUpdateAsync`, `reloadAsync`), `platformOs`, `isDev`, `now`, and `quiesceBeforeReload`.
  - **L138–147:** `defaultQuiesceBeforeReload` async function — dynamically imports `./otaSessionQuiesce` and calls `prepareForOtaReload()` with a timeout calculated as `Math.max(500, OTA_RECOVERY_QUIESCE_TIMEOUT_MS - 100)`. Uses try/catch to never let session quiesce failures block emergency OTA recovery reload.
  - **L149–161:** `releaseReloadQuiesceBestEffort` function — best-effort cleanup that dynamically imports `./otaSessionQuiesce` and calls `releaseOtaReloadQuiesce()`. Uses `void` and chained `.catch()` for non-blocking behavior. Wrapped in outer try/catch for non-fatal contexts.
  - **L163–189:** `createDefaultDependencies` factory function — creates the default `RecoveryDependencies` object with getter-based properties for `updates.isEnabled`, `isEmbeddedLaunch`, `isEmergencyLaunch`, `updateId`, `latestContext` that proxy to `expo-updates` module. Also provides `checkForUpdateAsync`, `fetchUpdateAsync`, `reloadAsync` method proxies, plus `platformOs`, `isDev`, `now`, and `quiesceBeforeReload`.
  - **L191:** `deps` module-level variable initialized with `createDefaultDependencies()` — holds the current dependency configuration.
  - **L193–202:** `INITIAL_SNAPSHOT` constant — initial state: `active: false`, `phase: 'inactive'`, all other fields null/zero, `retryNonce: 0`, `bypassBootWatch: false`.
  - **L204–205:** `snapshot` variable initialized as spread copy of `INITIAL_SNAPSHOT`, and `listeners` Set for subscriber callbacks.
  - **L207–215:** Module-level state variables: `fatalInterceptorInstalled`, `previousNativeFatalHandler`, `recoveryHostMounted`, `bootHealthy`, `innerLayoutMounted`, `bootCrashRecordedThisSession`, `bootWatchPromise`, `inFlightRecoveryPromise`, `backgroundResetCleanup` — track the recovery state machine and lifecycle.
  - **L217–225:** `emitSnapshot` function — iterates all listeners and calls them inside try/catch so listener errors never destabilize crash recovery.
  - **L227–230:** `updateSnapshot` function — merges partial patch into current snapshot and calls `emitSnapshot()` to notify subscribers.
  - **L232–235:** `delayMs` helper — returns a Promise that resolves after `ms` milliseconds using `setTimeout`.
  - **L237–255:** `raceWithTimeout` async generic function — races a given promise against a timeout, returning `fallbackValue` if the timeout fires first. Uses `try/finally` to ensure `clearTimeout` cleanup.
  - **L257–268:** `sanitizeCrashSummary` function — takes an unknown error, serializes it via `serializeStartupError`, extracts message/name, redacts sensitive data via `redactSensitiveString`, truncates at 220 chars with `...` suffix. Returns null for null/undefined errors, or fallback string on serialization failure.
  - **L270–278:** `extractManifestVersion` function — safely extracts version string from an OTA manifest object path `manifest.extra.expoClient.version`, with null checks at each level, returns null for missing/invalid data.
  - **L280–312:** `parseBootWatchdogRecord` function — parses raw JSON string into a validated `BootWatchdogRecord`. Validates each field: `updateKey` must be non-empty string, `incompleteBoots`/`explicitCrashes` must be finite non-negative numbers (floored), `lastAttemptAt` must be finite number, `lastCrashSummary` must be non-empty trimmed string or null. Returns null for any invalid structure.
  - **L314–322:** `getOtaBootUpdateKey` function (exported) — generates stable identifier for current JS bundle by combining `deps.updates.updateId` (or 'embedded') with `APP_DISPLAY_VERSION`. Used to detect when OTA updates change the bundle identity.
  - **L324–337:** `canUseOtaCrashRecovery` function (exported) — returns true only on native production builds where `expo-updates` is enabled. Checks `platformOs() !== 'web'`, `!isDev()`, and `Updates.isEnabled`. Wrapped in try/catch returning false on error.
  - **L339–359:** `shouldTriggerBootRecovery` function (exported, pure) — determines if persisted boot telemetry indicates a crash loop. Returns false if no record, updateKey mismatch, or `lastAttemptAt <= 0`. Computes elapsed time, returns false if outside `OTA_CRASH_LOOP_WINDOW_MS`. Triggers recovery if `explicitCrashes >= 1` OR `incompleteBoots >= OTA_INCOMPLETE_BOOT_THRESHOLD`.
  - **L361–367:** `persistBootRecord` async function — writes record to AsyncStorage under `OTA_BOOT_WATCHDOG_STORAGE_KEY` as JSON. Try/catch ensures storage failures never break app startup.
  - **L369–375:** `clearBootRecord` async function — removes the boot watchdog key from AsyncStorage. Try/catch ignores removal errors.
  - **L377–388:** `readBootRecordWithTimeout` async function — reads boot record from AsyncStorage using `raceWithTimeout` with `OTA_BOOT_WATCH_READ_TIMEOUT_MS` (100ms), returns null on timeout. Parses result via `parseBootWatchdogRecord`.
  - **L390–395:** `getOtaRecoverySnapshot` function (exported) — returns current immutable snapshot for `useSyncExternalStore`.
  - **L397–405:** `subscribeOtaRecovery` function (exported) — adds listener to `listeners` Set, returns unsubscribe function that deletes from Set.
  - **L407–415:** `setOtaRecoveryHostMounted` function (exported) — sets `recoveryHostMounted` flag. Used to determine if fatal interception should suppress native `SIGABRT` (only when recovery host is mounted).
  - **L417–430:** `dismissBootSplashOverlay` function — calls `globalThis.__rtx5NotifyAppReady` if it exists to dismiss Frame-0 boot splash overlay. Try/catch ignores errors.
  - **L432–464:** `recordOtaBootCrash` function (exported) — records explicit startup crash. Returns early if recovery not applicable, already healthy, or crash already recorded this session. Sets `bootCrashRecordedThisSession = true`, computes `updateKey`, `nowMs`, and sanitized summary. Async IIFE reads existing record, checks `sameActiveWindow`, then persists updated record with incremented counters.
  - **L466–479:** `markOtaBootHealthy` function (exported) — marks boot as healthy, runs `backgroundResetCleanup` if set, clears boot record from storage if OTA recovery is applicable.
  - **L481–507:** `markOtaInnerLayoutMounted` function (exported) — marks `InnerLayout` as mounted, sets up `AppState` listener to clear boot record when app backgrounds cleanly (no crash recorded, not yet healthy). Stores cleanup function in `backgroundResetCleanup`.
  - **L509–560:** `beginOtaBootWatch` function (exported) — begins async boot watchdog check (idempotent via `bootWatchPromise`). If recovery disabled or `bypassBootWatch`, resolves 'proceed'. Otherwise reads record, checks `shouldTriggerBootRecovery`, activates recovery if needed, then computes `nextRecord` with incremented `incompleteBoots`. Defers persisting via `setTimeout(0)` to avoid blocking Android serial SQLite queue. Returns 'proceed' for healthy case.
  - **L562–570:** `waitForOtaBootWatch` function (exported) — awaits in-flight boot watchdog decision. If `bypassBootWatch`, resolves immediately with 'proceed', otherwise delegates to `beginOtaBootWatch`.
  - **L572–650:** `runOtaRecoveryUpdate` function (exported) — deduplicated check/download/quiesce/reload OTA recovery cycle. Returns early with `inFlightRecoveryPromise` if already running. If recovery not applicable, sets `phase: 'no-update'` with status message. Defines `reloadIntoUpdate` helper that clears boot record, quiesces session, and races `reloadAsync()` against timeout (rejecting if stalled). Defines `isNativeUpdatePending` helper. Begins try block checking if native update is already pending. Ends at `lastCheckError` initialization (function continues beyond line 650).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** The file references `XPrem` OTA deployment endpoint at `otadeploy.yopips.com` (mentioned in comment L574). The actual HTTP calls use `expo-updates` module's `checkForUpdateAsync`, `fetchUpdateAsync`, and `reloadAsync` APIs which abstract the underlying manifest/bundle fetch protocol. No direct REST routes, HTTP methods, headers, or response schemas are defined in this slice — they are delegated to `expo-updates`.

- **Strengths:**
  - L1–42: Comprehensive inline documentation explaining the multi-layer protection architecture and dependency discipline rationale.
  - L76–108: Well-typed state machine with explicit phases, reasons, and interfaces for both telemetry records and UI snapshots.
  - L120–189: Dependency injection pattern via `RecoveryDependencies` allows full testability and mock injection without coupling to actual modules.
  - L237–255: `raceWithTimeout` pattern provides consistent timeout protection with proper cleanup.
  - L280–312: Thorough validation in `parseBootWatchdogRecord` prevents corrupted AsyncStorage data from causing cascading failures.
  - L343–359: Pure function `shouldTriggerBootRecovery` with clear decision logic, easily unit-testable.
  - L407–415: Clear documentation of when `SIGABRT` suppression applies (recovery host mounted vs. pre-mount).
  - L540–554: Thoughtful async scheduling — defers boot record persistence via `setTimeout(0)` to allow read-only preferences queries to enter Android's serial SQLite queue first.

- **Issues, Bugs & Risks:**
  - L173: `isEmergencyLaunch` getter uses `(Updates as { isEmergencyLaunch?: boolean }).isEmergencyLaunch` — this TypeScript cast may mask a missing property if `expo-updates` doesn't expose `isEmergencyLaunch`, potentially returning `undefined` instead of `false`.
  - L458: `incompleteBoots: sameActiveWindow ? Math.max(1, existing.incompleteBoots) : 1` — the `Math.max(1, ...)` seems redundant since `existing.incompleteBoots` should already be ≥1 if a record exists. However, if corrupted data has `incompleteBoots: 0`, this would correct it to 1, which may mask genuine data corruption.
  - L545–546: In `beginOtaBootWatch`, `nextRecord.incompleteBoots` is computed as `(sameActiveWindow ? record.incompleteBoots : 0) + 1` — if `record.incompleteBoots` was already high, adding 1 each launch could cause premature threshold triggering on consecutive healthy launches if the cleanup logic in `markOtaBootHealthy` fails silently.
  - L551: The `setTimeout` callback checks `!bootHealthy && !bootCrashRecordedThisSession` but doesn't check if the `nextRecord` is still valid relative to the current state — there's a theoretical race if `markOtaBootHealthy` is called between the `setTimeout` scheduling and execution.
  - L633–636: Dead code — `reloadStalled` is set to `true` inside the Promise rejection path (L619), but the `if (reloadStalled)` check at L633 would never execute because the rejection at L620 already throws and is caught at L624. The `reloadStalled` flag and the post-race check are unreachable.
  - L650: The file appears to be truncated at line 650 (out of 887 total lines) — the `runOtaRecoveryUpdate` function is incomplete, missing the actual check/download/retry logic that should follow `lastCheckError` initialization.

- **Recommended Changes & Improvements:**
  - L173: Add explicit fallback: `return Boolean((Updates as { isEmergencyLaunch?: boolean }).isEmergencyLaunch ?? false)` to handle undefined gracefully.
  - L458: Consider logging or asserting when `existing.incompleteBoots` is unexpectedly 0 to detect data corruption early.
  - L551: Add a guard to verify the record hasn't been invalidated by a concurrent state change before persisting.
  - L633–636: Remove the dead `reloadStalled` check or restructure the Promise.race logic to make the stall detection actually reachable (the current `reject()` on L620 will propagate to the outer catch at L624, making L633 unreachable).
  - General: Add explicit handling for the case where `expo-updates` module itself is unavailable or corrupted (not just `Updates.isEnabled` being false).
  - General: Consider adding a maximum `incompleteBoots` cap to prevent unbounded counter growth in edge cases.


---
<!-- chunk:m09-c043 in=6910 out=6749 verified=true -->

## `src/utils/otaCrashRecovery.ts` (Lines 651–887 of 887)

- **Purpose:** This file slice completes the `runOtaRecoveryUpdate` function body (retry-based check/fetch with progress snapshots), implements the `activateOtaSafeRecovery` entry point that enters Safe Recovery Mode, `dismissOtaSafeRecoveryAndContinue` for manual user exit, `reportBootstrapCrashToSentry` for lazy Sentry crash telemetry, `installOtaFatalErrorInterceptor` for intercepting fatal JS errors via React Native's `ErrorUtils`, and `__resetOtaCrashRecoveryForTests` for unit test state resets. This is the core crash-to-recovery orchestration layer of RTX5's OTA self-healing system.

- **Why We Use It:** When a fatal JS crash occurs at runtime or a boot-time crash record is detected, this module transitions the user to a Safe Recovery UI that attempts to download and apply an OTA fix from the XPrem backend without requiring a full app reinstall. The retry logic, dependency injection pattern, and snapshot-based state management ensure reliable recovery even under flaky network conditions. The fatal error interceptor on `ErrorUtils` is critical because Sentry's error reporting must run *before* recovery kicks in, so this layer sits between Sentry's handler chain and the native `ExceptionsManager`.

- **Line-by-Line & Comment Walkthrough:**
  - **L651–662:** A retry loop for `deps.updates.checkForUpdateAsync()`. On each attempt, if the check succeeds, `lastCheckError` is set to `null` and the loop breaks. On failure, `lastCheckError` stores the error, and if retries remain, a delay of `OTA_RECOVERY_RETRY_DELAY_MS * attempt` is awaited (linear backoff). This ensures transient network failures don't immediately abort recovery.
  - **L664–666:** Guard clause: if `lastCheckError` is truthy (all retries exhausted) or `checkResult` is falsy, a descriptive `Error` is thrown. Uses nullish coalescing to prefer the actual error over a generic fallback message.
  - **L668–679:** Branches on whether an update is available (`isAvailable`) or the app needs to roll back to embedded (`isRollBackToEmbedded`). `extractManifestVersion` pulls a human-readable version from the manifest for display in the status message. `updateSnapshot` transitions the UI state to `'downloading'` with a user-friendly message like `"Downloading RTX5 v${remoteVersion} fix..."` or a generic fallback.
  - **L681–694:** Another retry loop for `deps.updates.fetchUpdateAsync()`, identical pattern to L651–662: linear backoff, error captured, breaks on success. `fetchResult` is typed as the return type of `Updates.fetchUpdateAsync` or null.
  - **L696–698:** Guard clause: if the fetch ultimately failed or returned null, throws with the stored error or a generic message about failing to download.
  - **L700–708:** If the fetch result indicates `isNew`, `isRollBackToEmbedded`, or `isNativeUpdatePending()` returns true, calls `reloadIntoUpdate()` and returns immediately. This applies the downloaded OTA and reloads the JS runtime. If none of these conditions hold, it falls through to the "no update" case.
  - **L710–714:** Snapshot transition to `'no-update'` phase with a user-facing message indicating no newer fix is available yet, advising the user to tap "Check Again" later. This handles the case where the fix hasn't been published to the OTA channel yet.
  - **L715–723:** Catch block for the outer try/catch wrapping the entire IIFE. Calls `sanitizeCrashSummary(error)` to extract a safe, user-readable summary, then updates the snapshot to `'error'` phase with either the sanitized summary or a fallback "Check your internet connection" message.
  - **L724:** Closes the self-invoking async function `(async () => { ... })()`.
  - **L726–728:** The returned promise from `runOtaRecoveryUpdate` is stored in `inFlightRecoveryPromise` with a `.finally()` callback that resets it to `null`, enabling future invocations. This is a coalescing pattern to prevent concurrent recovery attempts.
  - **L730:** Returns the stored `inFlightRecoveryPromise` for the caller.
  - **L733–736:** JSDoc comment explaining `activateOtaSafeRecovery`: immediately activates Safe Recovery Mode, dismisses the boot splash, and starts OTA download with 0ms delay. The "0ms delay" means it fires immediately without artificial throttling.
  - **L737–740:** Function signature: accepts `reason` (type `OtaRecoveryReason`) and optional `error` (unknown type).
  - **L741:** Calls `dismissBootSplashOverlay()` to remove any splash screen before showing recovery UI.
  - **L743–746:** Guard clause: if `snapshot.active` is already true, returns immediately to prevent loops or overwriting the initial crash reason. Comment explicitly states "never loop or overwrite the initial crash reason."
  - **L748–756:** Sanitizes the error, then calls `updateSnapshot` to transition to active recovery: sets `active: true`, `phase: 'checking'`, stores the reason and error summary, and provides a user-facing status message about checking for updates. Resets `targetVersion` to null since it hasn't been determined yet.
  - **L758:** Fires `runOtaRecoveryUpdate()` without awaiting (fire-and-forget via `void`), since this function returns `void` and the snapshot mechanism handles state propagation asynchronously.
  - **L761–764:** JSDoc for `dismissOtaSafeRecoveryAndContinue`: allows the user to manually exit Safe Recovery Mode, e.g., if offline or no newer OTA fix exists. This is the "Try Again / Open App" escape hatch.
  - **L765–780:** Resets internal recovery state: calls `releaseReloadQuiesceBestEffort()` to release any held reload quiesce gate, resets `bootCrashRecordedThisSession` to false, resolves `bootWatchPromise` with `'proceed'`, clears the boot record, and updates the snapshot to inactive state with `retryNonce` incremented (forcing re-render) and `bypassBootWatch: true` (allowing normal app flow).
  - **L783–786:** JSDoc for `reportBootstrapCrashToSentry`: lazy Sentry reporting for crashes that occur during pre-`RootLayout` module evaluation in `entry-classic.js`. This handles the edge case where crashes happen before the React tree is mounted.
  - **L787–806:** Dynamically imports `../services/sentry` and calls `captureSentryException` with enriched context: `recoveryReason`, `otaUpdateId`, `otaVersion` (from `APP_DISPLAY_VERSION`), and `isEmbeddedLaunch`. Uses `typeof` check to guard against missing export. The outer try/catch with `catch(() => undefined)` and the comment "Telemetry must never disrupt crash recovery" enforces that telemetry failure cannot break the recovery flow. The inner `.catch(() => undefined)` also silences promise rejections from the dynamic import itself.
  - **L809–822:** JSDoc for `installOtaFatalErrorInterceptor`. Documents the critical ordering: this must be called BEFORE `Sentry.init()` so Sentry wraps the handler chain: (1) fatal error fires → Sentry captures first, (2) Sentry calls default handler → this interceptor runs second, (3) if recovery host is mounted and not already in recovery → switches to recovery UI and avoids native SIGABRT, (4) otherwise forwards to RN's original handler. This comment is the canonical documentation of the error handler composition pattern.
  - **L823–831:** Guard clause `fatalInterceptorInstalled` prevents double installation (idempotent). Sets the flag to true, then accesses `globalThis.ErrorUtils`. If `ErrorUtils` is missing or lacks `setGlobalHandler`, returns silently — this guards against non-RN environments or exotic polyfills.
  - **L833:** Captures the current global error handler via `errorUtils.getGlobalHandler?.()` and stores it in `previousNativeFatalHandler`. The optional chaining guards against environments where `getGlobalHandler` is unavailable.
  - **L835–858:** Installs a new global error handler. Inside the handler: (L836) converts `isFatal` to boolean. (L839–841) If fatal, recovery is usable, and `bootHealthy` is false, records the boot crash via `recordOtaBootCrash`. (L845–853) If fatal, recovery is usable, `recoveryHostMounted` is true, and `!snapshot.active` (not already in recovery), activates OTA Safe Recovery with `'fatal-js-error'` reason and returns — preventing the native crash dialog. (L857) Otherwise, forwards to `previousNativeFatalHandler` preserving the original error behavior for non-fatal errors, pre-mount crashes, or re-entrant recovery crashes.
  - **L861–864:** JSDoc for test reset function: allows unit tests to inject deterministic storage/Updates/clock doubles and reset module state between test cases.
  - **L865–886:** `__resetOtaCrashRecoveryForTests` resets all module-level mutable state: calls and clears `backgroundResetCleanup`, reconstructs `deps` from defaults plus optional overrides, resets `snapshot` to `INITIAL_SNAPSHOT`, clears the `listeners` set, and resets all boolean/nullable flags (`fatalInterceptorInstalled`, `previousNativeFatalHandler`, `recoveryHostMounted`, `bootHealthy`, `innerLayoutMounted`, `bootCrashRecordedThisSession`, `bootWatchPromise`, `inFlightRecoveryPromise`). This ensures complete isolation between test cases.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `checkForUpdateAsync()` and `fetchUpdateAsync()` are abstracted behind `deps.updates` (injected), so the actual URLs are defined elsewhere (likely `expo-updates` native module). No direct URLs, HTTP methods, headers, status codes, or WebSocket events in this slice. `None in this slice` for explicit REST contracts.

- **Strengths:**
  - L651–662 and L683–694: Linear backoff retry pattern with attempt multiplication (`DELAY_MS * attempt`) provides progressive wait scaling for transient failures.
  - L726–728: Promise coalescing via `inFlightRecoveryPromise` with `.finally()` cleanup prevents concurrent duplicate recovery attempts and ensures the lock is always released.
  - L743–746: Idempotency guard prevents re-entering Safe Recovery Mode and overwriting the original crash reason.
  - L823–831: Double-installation guard via `fatalInterceptorInstalled` flag.
  - L845–853: Triple-guard condition (`canUseOtaCrashRecovery() && recoveryHostMounted && !snapshot.active`) prevents recursive recovery loops.
  - L804–806: Telemetry errors explicitly cannot disrupt crash recovery (defense-in-depth).
  - L865–886: Comprehensive test reset covering all mutable module-level state.

- **Issues, Bugs & Risks:**
  - L681: The type annotation `Awaited<ReturnType<typeof Updates.fetchUpdateAsync>> | null` depends on `Updates` being in scope at the type level. If `Updates` is only available via `deps.updates` (which is typed as an interface), this type reference may not compile in isolation or may reference the wrong type if the interface changes.
  - L758: Fire-and-forget via `void runOtaRecoveryUpdate()` means if `runOtaRecoveryUpdate()` throws synchronously before the first `await`, the error would be unhandled. However, since the function body is an async IIFE, this risk is minimal.
  - L833: `previousNativeFatalHandler` is captured *after* checking that `errorUtils.setGlobalHandler` exists but *before* setting the new handler. If `getGlobalHandler()` returns `undefined` (e.g., on first RN load), the forwarding at L857 uses optional chaining (`?.`), which silently drops the forwarding. This is intentional for safety but means some RN internal error handling may be lost.
  - L876: `snapshot = { ...INITIAL_SNAPSHOT }` — the spread creates a shallow copy. If `INITIAL_SNAPSHOT` contains nested objects, mutations would leak between test cases. This should be verified.

- **Recommended Changes & Improvements:**
  - L681: Consider defining the fetch result type explicitly as a local interface rather than depending on `Updates.fetchUpdateAsync` type inference, to decouple testability.
  - L876: Ensure `INITIAL_SNAPSHOT` is a frozen constant or deep-cloned to prevent cross-test contamination if any fields are objects.
  - General: Add a `Object.freeze` on the exported functions or at minimum document that `__resetOtaCrashRecoveryForTests` must be called in `beforeEach` for reliable test isolation.

---

## `src/utils/otaReload.ts` (Lines 1–29 of 29)

- **Purpose:** Provides a tiny promise-coalescing wrapper (`createOtaReloadCoordinator`) around `Updates.reloadAsync()`. It ensures that if multiple callers trigger an OTA app restart concurrently, only the first call initiates the native reload; subsequent callers receive the same in-flight promise. After the reload completes (or fails), the guard resets so future reloads can proceed.

- **Why We Use It:** In React Native, calling `Updates.reloadAsync()` twice concurrently can cause race conditions, double-restarts, or native bridge errors. This coordinator pattern is essential for safety when multiple UI components (e.g., a "Check Again" button, an auto-retry effect, and a deep-link handler) might independently trigger reloads. The factory pattern allows each module to create its own coordinator instance with its own closure-scoped `pending` state.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–16:** File-level JSDoc block. Describes the file's purpose in plain language: a promise-coalescing wrapper that prevents double-calling the native reload bridge. Notes it's purely logical with no direct UI rendering.
  - **L18:** Inline comment "Coalesce concurrent native reloads and release the guard after failure." Documents the factory function's intent.
  - **L19:** `export function createOtaReloadCoordinator(reload: () => Promise<void>)` — factory function accepting a `reload` function returning `Promise<void>`. The factory pattern encapsulates the coalescing state in a closure rather than module-level globals.
  - **L21:** `let pending: Promise<void> | null = null;` — closure-scoped variable holding the current in-flight promise or null when idle. The `null` initial state means "no reload in progress."
  - **L24:** `return (): Promise<void> => {` — returns an arrow function that acts as the coalescing gate.
  - **L25:** `if (!pending) pending = Promise.resolve().then(reload).finally(() => { pending = null; });` — the core coalescing logic. If `pending` is null (idle), creates a new promise chain: `Promise.resolve()` ensures microtask deferral, `.then(reload)` calls the reload function, and `.finally()` resets `pending` to null regardless of success or failure. This means the guard is always released, allowing future invocations after the current one settles.
  - **L26:** `return pending;` — returns the existing or newly-created pending promise to the caller. Concurrent callers get the same promise reference, achieving coalescing.
  - **L27:** Closes the returned arrow function.
  - **L28:** Closes the outer factory function.
  - **L29:** Empty line (end of file).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `None in this slice` — the actual `Updates.reloadAsync()` call is injected via the `reload` parameter, so this module has no knowledge of backend URLs or protocols.

- **Strengthes:**
  - L19–27: Clean factory pattern encapsulates coalescing state in a closure, avoiding module-level global mutable state. This is testable and composable.
  - L25: `.finally()` ensures the guard is cleared on both success and failure paths, preventing permanent lockout.
  - L21: `null` as the idle sentinel is type-safe and idiomatic for optional promises.

- **Issues, Bugs & Risks:**
  - L25: `Promise.resolve().then(reload)` — the microtask deferral means the reload doesn't start synchronously. If a caller expects synchronous initiation, this could cause a one-tick delay. In practice this is fine for OTA reload scenarios but worth documenting.
  - L25: If `reload()` throws synchronously (not returning a promise), `Promise.resolve().then(reload)` would catch it as a rejected promise rather than propagating synchronously. This is actually the desired behavior for coalescing, but it means the caller would get a rejected promise rather than a synchronous error.
  - No timeout mechanism: if the `reload` promise hangs indefinitely, `pending` remains non-null forever, blocking all future reload attempts. The caller is responsible for providing a timeout mechanism externally.

- **Recommended Changes & Improvements:**
  - Consider adding an optional timeout parameter to the factory so the coordinator can auto-release after a configurable period, preventing permanent lockout from hung reload promises.
  - Consider adding a diagnostic log or event emission in the `.finally()` block so the reload lifecycle is observable for debugging OTA issues.
  - The module is minimal and well-scoped; no changes to structure are needed.

---

## `src/utils/otaSessionQuiesce.ts` (Lines 1–184 of 184)

- **Purpose:** Prepares the app cleanly before `Updates.reloadAsync()` restarts the JS runtime into a newly installed OTA update. It suspends live WebSockets, waits for in-flight auth token refreshes, flushes persisted user/session state, cancels TanStack Query fetches, blocks new HTTP fetches, and gives native iOS URLSession/HostObject destructors a bounded settle window. This ensures a logged-in user is never accidentally logged out or dropped to Guest Mode during an OTA reload.

- **Why We Use It:** Without this quiesce step, `Updates.reloadAsync()` could tear down the JS runtime while a single-use refresh token rotation is in progress, causing the server to revoke the token without the new token being saved to SecureStore. Similarly, coalesced AsyncStorage writes might be lost. This module is the critical bridge between "we have a new OTA update" and "the old runtime is safely shut down."

- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** File-level JSDoc block. Explains the three-step quiesce process: (1) suspend WebSockets, (2) wait for in-flight auth refresh/token rotation/session mutations/saved-password writes, (3) flush coalesced AsyncStorage writes. Each step prevents a specific class of data loss during runtime restart.
  - **L21–25:** Imports: `abortAllInFlightTimedFetches` and `setTimedFetchOtaReloadQuiesced` from `./apiLatency` for controlling timed fetch behavior during quiesce. `logStartupDiagnostic` from `./startupDiagnostics` for observability.
  - **L27:** `DEFAULT_OTA_QUIESCE_TIMEOUT_MS = 2500` — 2.5 second default timeout for the entire quiesce operation. This is a generous but bounded timeout to prevent OTA reload from hanging indefinitely.
  - **L28:** `OTA_NATIVE_TEARDOWN_SETTLE_MS = 140` — 140ms settle window for native iOS URLSession/ExpoFetchModule/WebSocket cancellation callbacks. This is a platform-specific timing constant for Hermes/native bridge teardown.
  - **L30–31:** `delayMs` helper — resolves immediately for `ms <= 0`, otherwise wraps `setTimeout` in a promise. Standard utility for awaitable delays.
  - **L33–47:** `withTimeout` helper — races the given promise against a timeout. The promise's `.catch(() => undefined)` silences errors (quiesce is best-effort), and the `finally` block clears the timer to prevent memory leaks. If the promise resolves before the timeout, the race ends and the timeout timer is cleared. If the timeout fires first, the race ends and the original promise continues in the background (no unhandled rejection).
  - **L49–55:** `releaseOtaReloadQuiesce` — releases the quiesce gate by calling `setTimedFetchOtaReloadQuiesced(false)`. This is called when `Updates.reloadAsync()` throws or stalls, allowing the user to retry cleanly. The JSDoc at L50–52 documents this use case.
  - **L57–62:** JSDoc for `prepareForOtaReload`: drains auth rotations, flushes state, stops sockets/queries/streams, lets native HostObjects settle. Documents that it "Never throws and always returns within `timeoutMs`." References `RTX5-MOBILE-4` ticket.
  - **L63–65:** Function signature: `prepareForOtaReload(timeoutMs = DEFAULT_OTA_QUIESCE_TIMEOUT_MS): Promise<void>`. Configurable timeout with sensible default.
  - **L66–67:** Captures `startedAt` timestamp and logs diagnostic event `'updates.reload.quiesce.started'` with the timeout parameter. This enables debugging of quiesce duration.
  - **L69–70:** Wraps the entire quiesce sequence in `withTimeout(…, timeoutMs)`, ensuring the operation never exceeds the timeout.
  - **L71–98:** Step 1: Suspend all real-time WebSockets. Uses `Promise.all` with dynamic imports of 6 services: `brokerRealtimeService`, `accountWsService`, `candlesWsService`, `wsService`, `quotesWsService`, and `resetBinaryOrderFastLaneSocket`. The comment at L71–73 explains: suspend reconnection loops so they don't start new `/auth/refresh` calls or keep native sockets open. Each service's `.suspend()` or `.disconnect()` is called immediately. The catch block at L96–98 is a no-op for "minimal test/recovery contexts" — this is defensive coding for when modules aren't available (e.g., in unit tests).
  - **L100–116:** Step 1 continued (parallel aborts): Uses `Promise.allSettled` to abort in-flight operations that may conflict with reload. Dynamically imports and aborts: gateway latency probes, super admin broker logo fetches, startup I/O prewarm fetches, bar replay store teardown, and TanStack Query client `cancelQueries()`. Each has `.catch(() => undefined)` for fault tolerance. The comment at L118–119 explains this waits for single-use refresh rotation and saved-password SecureStore writes.
  - **L118–130:** Step 2: Wait for in-flight auth operations. Uses `Promise.allSettled` for: `brokerApi.waitForPendingRefreshes()` (single-use token rotation), `waitForBrokerSessionCoordinatorIdle()` (session mutation coordinator), and `waitForSavedAccountCredentialWrites()` (SecureStore writes). Each `.catch(() => undefined)` ensures a missing module doesn't block the entire quiesce.
  - **L132–140:** Step 3: Flush coalesced preference and journal storage writes. Uses `Promise.allSettled` for `flushUserPreferencesPersistence()` and `flushTerminalJournalStorage()`. Comment at L132 explains these are flushed "after auth/session drains" to maintain ordering.
  - **L142–166:** Step 4: Block new native HTTP fetches and cancel remaining in-flight requests. Sets `setTimedFetchOtaReloadQuiesced(true)` to block new timed fetches. Then dynamically imports `brokerApi` and calls `abortInFlightRequests()`. After that, calls `abortAllInFlightTimedFetches()`. Finally, a second `Promise.allSettled` mirrors L100–116 to re-abort any operations that may have restarted between Step 1 and Step 4. The comment at L168–170 explains this is for native iOS URLSession/ExpoFetchModule cancellation callbacks.
  - **L168–175:** Step 5: Native teardown settle window. Calculates remaining time as `timeoutMs - (Date.now() - startedAt)`. Uses `Math.min(OTA_NATIVE_TEARDOWN_SETTLE_MS, Math.max(0, remainingMs))` to cap the settle time at 140ms while ensuring it doesn't exceed the remaining budget. If `settleMs > 0`, awaits the delay. This gives native iOS destructors time to complete before the runtime tears down.
  - **L176–178:** Closes the async IIFE passed to `withTimeout`. The entire quiesce operation is bounded by the timeout.
  - **L180–182:** Logs the completion diagnostic `'updates.reload.quiesce.finished'` with `elapsedMs` for observability. This enables debugging of how long quiesce took and whether it hit the timeout.
  - **L184:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** `/auth/refresh` is mentioned at L11 and L73 as the endpoint that token rotation uses, but no direct URL is constructed in this slice. The dynamic imports reference internal modules (`brokerApi`, `brokerRealtimeService`, etc.) whose actual HTTP calls are defined elsewhere. `None in this slice` for explicit REST contract definitions — this module orchestrates cleanup of existing in-flight requests rather than making new ones.

- **Strengths:**
  - L69–178: Comprehensive timeout wrapping ensures the quiesce operation never hangs indefinitely, with graceful degradation via `withTimeout`.
  - L100–116 and L120–130: `Promise.allSettled` for parallel aborts/drains ensures one failed module doesn't block others.
  - L96–98 and L149–151: Defensive catch blocks for "minimal test/recovery contexts" allow the module to work in unit test environments where full app dependencies aren't available.
  - L171–175: Dynamic settle time calculation prevents overshooting the total timeout budget, with `Math.max(0, remainingMs)` preventing negative sleep durations.
  - L66–67 and L180–182: Diagnostic logging at start and end with elapsed time enables debugging production quiesce performance.
  - Five-step sequential ordering (suspend sockets → wait for auth → flush storage → block new fetches → native settle) ensures correct dependency ordering.

- **Issues, Bugs & Risks:**
  - L75–89: The dynamic import of 6 WebSocket services in `Promise.all` is potentially expensive if these modules haven't been loaded yet. In a production crash recovery scenario, the first call to quiesce might trigger Metro bundle loading for all 6 modules simultaneously, which could exceed the 2500ms timeout on low-end devices.
  - L33–47: `withTimeout` silences errors from the race winner's loser side via `.catch(() => undefined)`, but if the original promise rejects after the timeout fires, the rejection is silently swallowed. This is intentional for best-effort quiesce but could hide real errors during debugging.
  - L100–116 and L153–166: The second `Promise.allSettled` at L153–166 mirrors the first at L100–116. This means certain abort functions (e.g., `abortInFlightGatewayLatencyProbe`) are called twice. While idempotent aborts are safe, this is redundant work and could be optimized by tracking which modules were already aborted.
  - L145: `setTimedFetchOtaReloadQuiesced(true)` blocks new timed fetches, but the code doesn't verify that all previously in-flight fetches have been cancelled before proceeding. If a fetch restarts between L145 and L152, it could still be in-flight during reload.
  - L28: `OTA_NATIVE_TEARDOWN_SETTLE_MS = 140` is a magic number specific to iOS/Hermes. On Android or in the simulator, this timing may be incorrect. No platform detection is present.
  - No explicit check that `brokerApi` import succeeds at L147 — the catch block at L149–151 handles the error, but if `brokerApi` is available and `abortInFlightRequests` is undefined, the `.catch(() => undefined)` on the inner `.then()` would not catch a TypeError from calling undefined. Actually, the dynamic import destructures `{ brokerApi }` and calls `brokerApi.abortInFlightRequests()` — if `brokerApi` is undefined, this would throw, caught by L149.

- **Recommended Changes & Improvements:**
  - Pre-load critical WebSocket service modules at app startup rather than dynamic-importing them during quiesce, to reduce timeout risk on low-end devices during crash recovery.
  - Consider using a flag to skip the duplicate abort in L153–166 if the same modules were already successfully aborted in L100–116, to reduce redundant work.
  - Add platform detection (`Platform.OS`) around `OTA_NATIVE_TEARDOWN_SETTLE_MS` to use different values for iOS vs Android.
  - Add a diagnostic counter for how many modules were successfully aborted vs. caught-and-silenced, to improve observability of quiesce effectiveness.
  - Consider adding an `AbortController`-based cancellation pattern instead of individual `abort*` functions per service, for more centralized control.


---
<!-- chunk:m09-c044 in=9835 out=1992 verified=true -->

## `src/utils/otaUpdates.ts` (Lines 1–650 of 678)
- **Purpose:** This file implements the `useOtaUpdateOnLaunch()` React hook responsible for checking for Over-The-Air (OTA) updates via the `expo-updates` library on native production/staging/preview builds. It drives the `OtaUpdateModal` UI prompt, manages state for update availability, download progress, and restart logic, handles various edge cases like app backgrounding, network failures, and native modal presentation quirks, and provides retry/dismiss functionality.
- **Why We Use It:** OTA updates are critical for mobile apps to deliver hotfixes and new features without going through the app store review process. This hook abstracts the complex logic of interacting with the `expo-updates` native module, handling native platform quirks (like modal animation timings on iOS), and integrating with the app's lifecycle (AppState) and network status (NetInfo) to ensure updates are checked and applied reliably and seamlessly.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L22:** File header comment explaining the purpose of the file. It outlines the workflow: checking for updates after launch/foreground, showing a modal, downloading, and restarting.
  - **L25–L37:** Imports standard React hooks, React Native `AppState`/`Platform`, `NetInfo`, `Constants`, and `expo-updates` (`Updates`). These provide the necessary APIs for state management, lifecycle checking, network status, and OTA functionality.
  - **L40–L49:** Imports custom utilities: `createOtaReloadCoordinator` (prevents concurrent reloads), `prepareForOtaReload`/`releaseOtaReloadQuiesce` (flushes session data before restart), `APP_DISPLAY_VERSION`, and `startupDiagnostics` (logging).
  - **L52–L81:** Defines constants for timing (`OTA_CHECK_DELAY_MS`, `OTA_ACTIVE_RETRY_MS`, `OTA_NETWORK_RETRY_LIMIT`, `OTA_FOREGROUND_CHECK_COOLDOWN_MS`, `OTA_RELOAD_TIMEOUT_MS`, `OTA_MODAL_DISMISS_SETTLE_MS`), allowed channels (`EAS_UPDATE_CHANNELS`), and an environment kill switch (`DISABLE_OTA_UPDATES`).
  - **L84:** Defines `delayMs` helper for promise-based timeouts.
  - **L86–L91:** Defines `normalizeChannelValue` to safely trim and validate channel strings, preventing empty strings from shadowing valid fallbacks.
  - **L93–L97:** Defines `getConfiguredUpdateHeaderChannel` to read the channel from `app.json` via `Constants.expoConfig`.
  - **L99–L110:** Defines `resolveActiveUpdateChannel` and `getActiveUpdateChannel`. It checks `Updates.channel`, `process.env.EXPO_PUBLIC_APP_ENV`, and `app.json` headers in order, ensuring native builds correctly identify their update channel.
  - **L112–L117:** Defines `hasPendingNativeUpdate` to check both hook state and native `latestContext` for pending updates.
  - **L119–L130:** Defines `extractManifestDisplayVersion` to safely extract the version string from an OTA manifest object.
  - **L132–L139:** Defines `canUseOtaUpdates` which checks if OTA is enabled based on platform (not web), environment (not `__DEV__`), `DISABLE_OTA_UPDATES` flag, `Updates.isEnabled`, and allowed channels.
  - **L141–L156:** Defines `OtaUpdateStatus` type (`'idle'`, `'available'`, `'downloading'`, `'restarting'`, `'error'`) and `OtaUpdatePromptController` type which defines the interface returned by the hook (visibility, version, status, progress, callbacks).
  - **L158–L164:** Defines `getUpdateManifestId` to extract the ID from an update check result.
  - **L166–L173:** Defines `getErrorMessage` to format error messages for the UI.
  - **L175–L238:** Defines the `useOtaUpdateOnLaunch` hook. Initializes `Updates.useUpdates()`, `canCheckForUpdates`, and various refs (`isCheckingRef`, `isInstallingRef`, `isMountedRef`, `deferredRef`, `appStateRef`, `wasBackgroundedRef`, `launchCheckPendingRef`, `launchCheckCompletedRef`, `lastCheckFailedOfflineRef`, `lastForegroundCheckAtRef`, `visibleRef`, `modalShownRef`, `targetVersionRef`, `reloadTimeoutRef`, `reloadRef`) and state (`status`, `visible`, `targetVersion`, `errorMessage`, `presentationRetryKey`).
  - **L240–L252:** Defines `clearReloadTimeout` and `syncTargetVersionFromManifest` callbacks to manage the reload timeout and update the target version state/ref from a manifest.
  - **L254–L294:** Defines `triggerNativeReload`. Sets status to 'restarting', sets a watchdog timeout (`OTA_RELOAD_TIMEOUT_MS`) to recover if reload stalls, prepares for reload (`prepareForOtaReload`), hides the modal (`setVisible(false)`), waits (`OTA_MODAL_DISMISS_SETTLE_MS`), and calls `reloadRef.current!()`. Catches errors to release quiesce and show error state.
  - **L296–L303:** Calculates `progressPercent` for the UI based on native download progress, clamping to 1-99% or showing 100% if restarting/pending.
  - **L305–L370:** Defines `checkForAvailableUpdate`. Guards against overlapping checks. Uses a retry loop (`OTA_NETWORK_RETRY_LIMIT`) to call `Updates.checkForUpdateAsync()`. Logs success/failure. If an update is available, sets state to 'available' and shows the modal.
  - **L372–L460:** Defines `installLatestUpdate`. Guards against overlapping installs. Checks `hasPendingNativeUpdate`. Uses a retry loop for `Updates.fetchUpdateAsync()`. If successful and new, triggers native reload. Shows error state on failure.
  - **L462–L469:** `useEffect` to log initial OTA configuration on mount.
  - **L471–L509:** `useEffect` to schedule the initial check after `OTA_CHECK_DELAY_MS`. Handles `AppState` not being active yet by retrying (`OTA_ACTIVE_RETRY_LIMIT`).
  - **L511–L586:** `useEffect` listening to `AppState` changes. Handles backgrounding, resetting deferral on background->active transitions, and scheduling foreground checks with a cooldown (`OTA_FOREGROUND_CHECK_COOLDOWN_MS`) to prevent excessive checks.
  - **L588–L609:** `useEffect` listening to `NetInfo` to retry checks when network recovers after an offline failure.
  - **L611–L636:** `useEffect` reacting to `updateState` to show the modal if an update becomes available/pending.
  - **L638–L645:** `useEffect` to track mount lifecycle (`isMountedRef`) and cleanup reload timeouts.
  - **L647–L650:** `onModalShown` callback to record that the modal was actually presented.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. (Interacts with EAS via `expo-updates` SDK).
- **Strengths:** 
  - Comprehensive handling of edge cases (offline retries, background/foreground transitions, modal presentation quirks).
  - Robust state management using refs to prevent stale closures and overlapping operations.
  - Good logging and diagnostic integration.
  - Clear separation of concerns (helper functions vs hook logic).
- **Issues, Bugs & Risks:** 
  - L221: `reloadRef.current` is initialized lazily. If `createOtaReloadCoordinator` throws, the hook might crash on first use.
  - L258: The watchdog timeout relies on `setTimeout`. If the JS thread is blocked, the timeout might not fire exactly at 9s, but this is a general JS limitation.
  - L308: `checkForAvailableUpdate` uses `isCheckingRef` to prevent overlap, but if the component unmounts and remounts quickly, `isCheckingRef` might be stale if not properly reset (though `isMountedRef` helps).
  - L526: `AppState.addEventListener` might fire multiple times if not carefully managed, but the logic here seems to handle state transitions correctly.
- **Recommended Changes & Improvements:** 
  - Ensure `reloadRef.current` initialization is safe or handle potential initialization errors.
  - Consider adding more specific error handling for `Updates.fetchUpdateAsync` if certain errors are unrecoverable (e.g., insufficient storage).
  - The file is cut off at line 650, so the rest of the hook (likely returning the controller object and defining the remaining callbacks) is missing.


---
<!-- chunk:m09-c045 in=7360 out=5128 verified=true -->

## `src/utils/otaUpdates.ts` (Lines 651–678 of 678)
- **Purpose:** This is the final segment (tail end) of a React custom hook that manages an Over-The-Air (OTA) update flow in the RTX5 mobile app. It exposes UI state (visibility, target version, installation status, progress percent, error message) and action callbacks (install, retry, dismiss) for an `<OtaUpdateModal />` component. The `dismissUpdate` callback allows the user to suppress the update prompt until the next foreground session, unless installation is already in progress.
- **Why We Use It:** OTA updates are critical for Expo/React Native apps that cannot self-update via app stores during runtime. This hook provides a controlled UX for prompting users to install updates, showing progress, handling errors, and allowing dismissal without disrupting trading operations. The `useCallback` pattern prevents unnecessary re-renders in the consuming modal component.
- **Line-by-Line & Comment Walkthrough:**
  - **L651–653:** Closes the `useCallback` for `installLatestUpdate` (defined earlier). References `targetVersionRef.current` to capture the version at invocation time, then closes with an empty dependency array `[]` ensuring the callback identity is stable across renders.
  - **L655–662:** Defines `dismissUpdate` via `useCallback`. L657: Guards against dismissal when `isInstallingRef.current` is true—prevents the user from accidentally dismissing an in-progress installation. L658–660: Sets `deferredRef.current = true` to mark that the user deferred this update; resets `modalShownRef.current` and `visibleRef.current` to false. L661: Calls `setVisible(false)` to trigger React state update, hiding the modal from the UI. Empty dependency array `[]` ensures stable callback identity.
  - **L664–677:** Returns the object interface consumed by `<OtaUpdateModal />`. L666–670: Exposes reactive state: `visible`, `targetVersion`, `status`, `progressPercent`, `errorMessage`. L671–673: Maps `onInstall` and `onRetry` to `installLatestUpdate`, `onDismiss` to `dismissUpdate`. L674–675: Exposes `onModalShown` (likely a callback fired when the modal becomes visible) and `presentationRetryKey` (used to force re-presentation of the modal if needed). L678: File ends with closing brace of the hook function.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. The actual OTA fetch/install logic is defined earlier in the file (lines < 651); this slice only exposes the UI-facing return interface.
- **Strengths:** Clean separation of concerns (L656–662): dismissal is blocked when installation is active. Stable callback identities via `useCallback([], ...)` prevent unnecessary re-renders. Comprehensive return object (L665–676) covers all modal states and user actions.
- **Issues, Bugs & Risks:** No bugs observed in this slice. The `dismissUpdate` correctly uses refs rather than stale state closures.
- **Recommended Changes & Improvements:** None required for this slice; the implementation is clean and production-ready.

---

## `src/utils/pricePoint.ts` (Lines 1–58 of 58)
- **Purpose:** Resolves and formats the minimum price "point" size for financial instruments (e.g., `0.00001` for 5-digit forex, `0.01` for 2-digit symbols). Used in Position Details, Symbol Specification, and Trade screens to display tick/point values cleanly without scientific notation.
- **Why We Use It:** Trading UIs require precise decimal formatting to avoid confusing users with `1e-5` notation. This utility derives point values from authoritative sources (broker metadata or backend-verified digits) with a strict fallback hierarchy, preventing display of invalid data.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** File-level JSDoc header. Documents that this file resolves point sizes from `instrumentMeta.point`, `liveQuote.point`, or `liveQuote.digitsSource === 'backend'`. Explicitly states it formats as fixed decimal text, never scientific notation, or `'--'` when unavailable.
  - **L19–24:** `derivePointFromDigits(digits)` computes `10 ** -digits` for integers 0–12. L21: Validates `digits` is a number, integer, and in range `[0, 12]`. L22: Uses `toFixed(digits)` to avoid floating-point precision issues, then wraps in `Number()` to strip trailing zeros. Returns `undefined` for invalid input.
  - **L26–28:** `positivePoint(point)` helper returns `point` only if it is a finite number > 0. L28: Uses `Number.isFinite()` to reject `NaN`, `Infinity`, and non-numeric values. Returns `undefined` otherwise.
  - **L30–39:** `resolveTradePositionPointValue()` is the main resolution function. L36–38: Implements strict priority chain: (1) `instrumentMeta?.point`, (2) `liveQuote?.point`, (3) derived from `10^-digits` ONLY if `digitsSource === 'backend'`. Uses `??` (nullish coalescing) for clean fallback logic. L38: Explicitly checks `digitsSource === 'backend'` to avoid trusting client-side or unverified digit sources.
  - **L41–57:** `formatPointSize(point)` formats a positive point as plain decimal text. L44: Returns `'--'` placeholder when point is missing, zero, negative, or `NaN` via `positivePoint()` guard. L45: Casts to `number` after guard passes. L48: Handles whole-number points (e.g., `1`) directly. L51: Calculates dynamic decimal places: `Math.ceil(-Math.log10(value)) + 2`, capped at 20. L54: Uses regex `/0+$/` to strip trailing zeros, then `/\.$/` to strip trailing decimal point. L56: Fallback to `String(value)` if result is `'0'` (edge case for very small values).
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure utility functions with no network calls.
- **Strengths:** Strong validation (L21–22, L28): All inputs checked for finiteness, range, and validity. Priority chain (L36–38): Explicit fallback order prevents ambiguity. Dynamic precision (L51): Handles both large and small decimals up to 20 digits. Scientific notation prevention (L54): Trailing zero stripping ensures clean UI text.
- **Issues, Bugs & Risks:** L51: `Math.ceil(-Math.log10(value))` can produce unexpected results for values very close to 1 (e.g., `value = 0.9999` → `log10 ≈ -0.00004`, `ceil ≈ 0`), but this is mitigated by `Math.max(2, ...)`. L56: The `text === '0'` check is defensive but may never trigger given the preceding guards; harmless redundancy.
- **Recommended Changes & Improvements:** None required; implementation is production-ready with adequate edge case handling.

---

## `src/utils/pricePrecision.ts` (Lines 1–115 of 115)
- **Purpose:** Normalizes and infers decimal places for instrument prices and tick steps. Exports `normalizePriceDigits` (clamps explicit digits to 0–8), `resolveDecimalsFromPriceValue` (counts decimal places in price strings/numbers including scientific notation), and `resolveDecimalsFromPriceStep` (counts decimals in tick sizes). Controls price display formatting on Quotes, Chart, Order Ticket, and Trade screens.
- **Why We Use It:** Financial instruments have varying precision requirements (JPY pairs: 3 decimals, crypto: 2, forex: 5). This utility ensures consistent decimal display across the app by parsing both explicit digit counts and inferring from raw price values, handling scientific notation like `1e-5`.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–20:** JSDoc header. Documents three exported functions and their purposes. Notes UI impact on price display formatting.
  - **L23:** `MAX_PRICE_DECIMALS = 8` constant. Sets the hard limit for decimal precision across the app.
  - **L26–37:** `toFiniteNumber(value)` helper. L27–29: Accepts `number` type, returns if `Number.isFinite()`. L31–34: Accepts non-empty `string`, parses via `Number()`, validates finiteness. L36: Returns `undefined` for all other types.
  - **L40–41:** `clampPriceDecimals(value)` floors value to integer and clamps to `[0, MAX_PRICE_DECIMALS]`. Uses `Math.min(Math.max(Math.floor(value), 0), 8)`.
  - **L44–47:** `normalizePriceDigits(value)` exported. Parses input via `toFiniteNumber`, then clamps to valid range. Returns `undefined` for invalid inputs.
  - **L50–83:** `countDecimalPlacesFromText(value)` internal helper. L51: Normalizes to lowercase trimmed string. L52–54: Returns `undefined` for empty strings. L57–60: Splits on `'e'` for scientific notation; rejects >2 parts (invalid format). L63–66: Parses exponent as finite number. L69–72: Strips leading `+`/`-` sign, validates mantissa syntax via regex `/^(?:\d+\.?\d*|\.\d+)$/`. L75–79: Counts characters after decimal point. L82: Combines mantissa decimals with exponent: `decimalPlaces - exponent`, then clamps to `0..8`.
  - **L86–99:** `resolveDecimalsFromPriceValue(value)` exported. L88–90: Strings: counts decimal places directly. L93–96: Numbers: returns `undefined` for integers (trailing zeros lost in JS). L98: Converts non-integer numbers to string and counts.
  - **L102–114:** `resolveDecimalsFromPriceStep(value)` exported. L103: Parses input. L106–108: Rejects non-positive values. L111: Prefers original string if provided, falls back to `String(parsed)`. L113: Uses `??` to chain fallback: count from source text, then from stringified number.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure utility functions.
- **Strengths:** Comprehensive validation (L26–37): Handles numbers, strings, and edge cases. Scientific notation support (L57–82): Correctly parses `1.23e-5` format. Exponent handling (L82): Subtracts exponent from decimal count to get effective precision. Clamping (L40–41): Prevents invalid precision values from propagating.
- **Issues, Bugs & Risks:** L82: Edge case where `exponent` is positive (e.g., `1e+5`) results in `decimalPlaces - exponent` being negative, but `clampPriceDecimals` floors to 0, which is safe. L70: Regex `/^(?:\d+\.?\d*|\.\d+)$/` may accept malformed inputs like `123.` (trailing dot without digits), but this is acceptable for financial data normalization.
- **Recommended Changes & Improvements:** Consider adding test coverage for edge cases like `1e+10` (positive exponent) and `00.001` (leading zeros) to ensure robustness.

---

## `src/utils/quotePriceChange.ts` (Lines 1–90 of 90)
- **Purpose:** Provides `hasQuotePriceChange(existing, next)` to compare two live quote snapshots and detect meaningful price movements. Returns `true` if: first valid quote, bid changed, ask changed, or bidHigh/bidLow differs from existing bid (indicating intra-frame wick excursion). Prevents redundant React state updates on duplicate WebSocket ticks while preserving chart candle wicks.
- **Why We Use It:** WebSocket feeds can send duplicate or coalesced ticks. This utility filters redundant updates to reduce re-renders while ensuring chart wicks (high/low excursions within a single tick) are preserved for accurate candlestick rendering.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** JSDoc header. Documents the four change detection conditions and UI impact on React state optimization and chart wick preservation.
  - **L24–29:** `QuotePriceSnapshot` type definition. Defines shape with optional `bid`, `ask`, `bidHigh`, `bidLow` fields, all typed as `unknown` for flexible input parsing.
  - **L32–43:** `toFiniteNumber(value)` helper. L33–35: Accepts finite `number` type. L37–40: Accepts non-empty numeric strings, parses via `Number()`. L42: Returns `undefined` for invalid types.
  - **L46–49:** `hasQuotePriceChange` function signature. Takes `existing` (optional) and `next` (required) snapshots, returns `boolean`.
  - **L51–52:** Parses `next.bid` and `next.ask` via `toFiniteNumber`.
  - **L55–57:** First quote check: if no `existing` snapshot, returns `true` if either bid or ask is finite (new data).
  - **L60–61:** Parses `existing.bid` and `existing.ask`.
  - **L64–66:** Bid change detection: returns `true` if `nextBid` is defined and differs from `existingBid`.
  - **L69–71:** Ask change detection: returns `true` if `nextAsk` is defined and differs from `existingAsk`.
  - **L74–75:** Parses `next.bidHigh` and `next.bidLow` for intra-frame excursions.
  - **L78–80:** Upward wick detection: returns `true` if `nextBidHigh` is defined, `existingBid` is defined, and `nextBidHigh !== existingBid` (price spiked up).
  - **L83–85:** Downward wick detection: returns `true` if `nextBidLow` is defined, `existingBid` is defined, and `nextBidLow !== existingBid` (price spiked down).
  - **L88:** Returns `false` if no price-related changes detected.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure comparison utility for WebSocket quote data.
- **Strengths:** Comprehensive change detection (L55–88): Checks bid, ask, bidHigh, bidLow in priority order. Wick preservation (L78–85): Correctly detects intra-frame high/low excursions even when bid settles back. Type safety (L24–29): Uses `unknown` types for flexible input handling.
- **Issues, Bugs & Risks:** None observed. The logic is sound and handles all edge cases for WebSocket quote deduplication.
- **Recommended Changes & Improvements:** None required; implementation is production-ready and well-documented.

---

## `src/utils/quoteSpread.ts` (Lines 1–105 of 105)
- **Purpose:** Calculates Bid-Ask spread in integer "points" (MT5 Market Watch style) and resolves display decimal digits for quote rows. Exports `resolveQuoteDisplayDigits(symbol, bid, digits, point)` to determine decimal precision (using explicit digits, point size, or symbol conventions), and `calculateQuoteSpreadPoints(bid, ask, digits)` to compute spread as `round(ask * 10^digits) - round(bid * 10^digits)`.
- **Why We Use It:** Spread calculation must match the visible decimal precision on screen. This utility ensures the spread number shown on Quotes rows aligns with the displayed Bid/Ask values, using market conventions (JPY: 3 decimals, metals/crypto: 2, forex: 5) when metadata is unavailable.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** JSDoc header. Documents the two exported functions and their use cases in the Quotes screen UI.
  - **L24–35:** `toFiniteNumber(value)` helper. L25–27: Accepts finite `number` type. L29–32: Accepts non-empty numeric strings. L34: Returns `undefined` for invalid types.
  - **L38–45:** `resolveDigits(digits)` helper. L39–42: Parses input, returns `undefined` if invalid. L44: Clamps to `[0, 8]` using `Math.max(0, Math.min(8, Math.floor(parsed)))`.
  - **L48–80:** `resolveQuoteDisplayDigits(symbol, bid, digits, point)` exported. L55–56: Priority 1: explicit `digits` field. L59–65: Priority 2: derive from positive power-of-ten `point` (e.g., `0.00001` → `5`). L68: Normalizes symbol: trim, uppercase, remove slashes. L71: JPY pairs (e.g., USDJPY): 3 decimals. L74: Precious metals/crypto (XAU, XAG, BTC, ETH): 2 decimals. L77–79: Fallback: bid ≥ 100 → 2 decimals, else 5 decimals.
  - **L83–104:** `calculateQuoteSpreadPoints(bid, ask, digits)` exported. L88–90: Parses bid, ask, digits. L93–95: Rejects missing values or inverted quotes (`ask < bid`). L99: Computes scale factor `10 ** safeDigits`. L100–101: Rounds bid and ask to display precision: `Math.round(safeBid * scale)`. L103: Returns `Math.max(0, askPoints - bidPoints)` to handle edge cases.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure utility functions for quote formatting.
- **Strengths:** Market convention fallback (L68–79): Handles JPY, metals, crypto, and forex with appropriate precision. Spread alignment (L99–103): Rounds bid/ask before subtraction to ensure spread matches visible precision. Inversion guard (L93–95): Rejects invalid `ask < bid` scenarios. Symbol normalization (L68): Handles various symbol formats consistently.
- **Issues, Bugs & Risks:** L61: `-Math.log10(pointValue)` can produce floating-point precision issues for values like `0.1` (log10 = -1, but `-(-1) = 1` is safe). L71: JPY regex `/^[A-Z]{3}JPY(?:$|[._A-Z0-9])/` may not catch all variants (e.g., `USDJPY.C`), but the `(?:$|[._A-Z0-9])` lookahead handles common suffixes.
- **Recommended Changes & Improvements:** Add test coverage for edge cases like `point = 0.0000001` (7 decimals) and unusual symbol formats (e.g., `USDCAD.X`) to ensure robustness.

---

## `src/utils/quoteVolume.ts` (Lines 1–74 of 74)
- **Purpose:** Normalizes and resolves tick/session volume for live quotes. Exports `normalizeQuoteVolume(value)` to parse non-negative finite numbers, and `resolveBackendQuoteVolume({ incoming, previous })` to use incoming backend volume or carry forward `previous.volume` ONLY if `previous.volumeSource === 'backend'`. Volume is never synthesized from bid/ask changes.
- **Why We Use It:** Volume data must come only from authoritative backend sources to prevent misleading UI indicators. This utility enforces strict provenance tracking, ensuring volume is never inferred from price movements or other non-backend sources, maintaining data integrity for trading analytics.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–19:** JSDoc header. Documents the two exported functions and their use in Quote Details / Statistics screens. Emphasizes volume is never synthesized from bid/ask.
  - **L22–25:** `QuoteWithVolume` type definition. Defines shape with optional `volume` and `volumeSource` fields, both typed as `unknown` for flexible parsing.
  - **L28–40:** `toFiniteNumber(value)` helper. L29–31: Accepts finite `number` type. L33–36: Accepts non-empty numeric strings, strips commas via `.replace(/,/g, '')`, parses via `Number()`. L38: Returns `undefined` for invalid types.
  - **L43–50:** `normalizeQuoteVolume(value)` exported. L44: Parses input via `toFiniteNumber`. L45–47: Returns `undefined` if parsed value is `undefined` or negative (`< 0`). L49: Returns parsed non-negative value.
  - **L53–73:** `resolveBackendQuoteVolume({ incoming, previous })` exported. L57–59: Destructures `incoming` and `previous` from input object. L62–65: Checks incoming volume first; returns if valid (priority to fresh data). L68–70: Carries forward previous volume ONLY if `previous?.volumeSource !== 'backend'`. L72: Returns normalized previous volume if backend-sourced.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. Pure utility functions for volume provenance tracking.
- **Strengths:** Provenance enforcement (L68–70): Strict check for `volumeSource === 'backend'` prevents volume synthesis from non-authoritative sources. Comma stripping (L34): Handles formatted volume strings like `1,234`. Negative rejection (L45–47): Ensures volume is non-negative, preventing invalid data. Clear fallback logic (L62–72): Prioritizes incoming volume, then backend-sourced previous volume.
- **Issues, Bugs & Risks:** None observed. The implementation is robust and enforces strict data provenance rules.
- **Recommended Changes & Improvements:** Consider adding support for additional volume formats (e.g., scientific notation `1e6`) if backend feeds may provide them, though current implementation handles standard numeric formats adequately.


---
<!-- chunk:m09-c046 in=9040 out=4896 verified=true -->

## `src/utils/rttFormat.ts` (Lines 1–328 of 328)

- **Purpose:** This file provides pure formatting, priority resolution, pong-echo matching, and visual status helper functions for the Live Connection Status & RTT (Round-Trip Time) indicator on the Quotes and Chart screens in the RTX5 mobile trading terminal. It mirrors the deployed RTX5 Web Terminal's behavior for connection health assessment.

- **Why We Use It:** This module encapsulates RTT calculation logic that is shared between multiple UI components (Quotes screen, Chart screen, Connection Details sheet). It ensures consistent RTT resolution following strict priority rules (TCP wire RTT > WebSocket ping RTT) and never invents fake or stale latency values. The visual status helper ensures consistent color coding across dark/light themes.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L14:** Header comment block explaining the file's purpose: Live Connection Status & RTT indicator helpers. Documents parity with the deployed RTX5 Web Terminal, including the two-tier RTT resolution strategy (Primary: Binary TCP wire RTT from `/api/tcp-client/status`, Fallback: WebSocket JSON ping→pong RTT).
  - **L16–L22:** Defines `ConnectionState` union type covering all possible connection states: `'connecting'`, `'connected'`, `'disconnected'`, `'reconnecting'`, `'error'`, `'offline'`.
  - **L24–L32:** Defines `TcpWireStatus` interface with optional fields: `connected`, `rtt_ms`, `avg_rtt_ms`, `target_tcp`, `broker_id`, `broker_name`, `mode` — representing the response schema from `/api/tcp-client/status`.
  - **L34–L36:** Constants for TCP status polling: `TCP_STATUS_POLL_INTERVAL_MS = 10_000`, `TCP_STATUS_FETCH_TIMEOUT_MS = 8_000`, `TCP_STATUS_MAX_AGE_MS = 15_000`.
  - **L38–L40:** Constants for WebSocket ping RTT: `WS_PING_INTERVAL_MS = 25_000`, `WS_PONG_TIMEOUT_MS = 15_000`, `WS_LATENCY_MAX_AGE_MS = 60_000`.
  - **L42:** Defines `RTT_HEALTHY_THRESHOLD_MS = 200` — the threshold below which RTT is considered healthy.
  - **L44–L53:** `formatWireLatency` function: Formats RTT compactly for status readout. Returns `'--'` for non-finite or negative values. Values `< 10ms` use 2 decimal places (`0.12ms`), values `>= 10ms` round to integer (`24ms`).
  - **L55–L59:** `formatDetailedRtt` function: Formats exact 2-decimal RTT readout for Connection Details sheet. Returns `'RTT unavailable'` when input is null or non-finite.
  - **L61–L63:** `isHealthyRtt` function: Returns `true` when `ms !== null && Number.isFinite(ms) && ms > 0 && ms < 200`.
  - **L65–L69:** `monotonicNow` function: Returns `globalThis.performance.now()` if available, otherwise falls back to `Date.now()`. Comment notes immunity to NTP/carrier wall-clock jumps.
  - **L71–L82:** `toPositiveFinite` helper: Validates that a value is a positive finite number, returning `null` otherwise. Handles both direct numbers and object with `parsed` property.
  - **L84–L113:** `extractEchoedPongId` function: Extracts the echoed ping identifier from inbound WebSocket `pong` frames. Checks multiple possible field locations: `record.request_id`, `data?.request_id`, `record.ping_timestamp`, `record.request_timestamp`, `record.timestamp`, `data?.timestamp`. Returns `null` if no valid echo found.
  - **L115–L178:** `resolveDisplayedRttMs` function: Resolves the single authoritative displayed RTT following exact priority rules:
    1. TCP wire RTT (`avg_rtt_ms` > `rtt_ms` > null) valid when `connected !== false` and fetched within 15s
    2. WebSocket ping RTT valid when `connectionState === 'connected'`, `wsLastLatencyMs > 0`, and measured within 60s
    3. Returns source attribution: `'tcp_wire'`, `'ws_ping'`, or `'none'`
  - **L180–L233:** `computeNextRttExpiryDelayMs` function: Computes milliseconds until currently displayed RTT sample expires. Returns `null` when no active sample can expire. Allows RTT badges to schedule single targeted `setTimeout` instead of polling every 1 second.
  - **L235–L241:** Defines `ConnectionStatusVisual` type: Contains `dotColor`, `pillLabel`, `statusDetailLabel`, `iconName`, and `rttColor` for visual rendering.
  - **L243–L327:** `resolveConnectionStatusVisual` function: Resolves exact status dot color, pill text, icon, and health-coded RTT color for both Dark and Light mobile themes. Returns theme-specific colors (e.g., `#4ADE80` dark / `#16A34A` light for healthy green). Handles all connection states including offline, stale data, connected, connecting, reconnecting, error, and disconnected.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `/api/tcp-client/status` — REST endpoint returning `TcpWireStatus` with `avg_rtt_ms`, `rtt_ms`, `connected`, `target_tcp`, `broker_id`, `broker_name`, `mode` fields
  - WebSocket `/ws/v2` — ping/pong protocol with `request_id` or `timestamp` echo fields for RTT measurement

- **Strengths:**
  - L10: Clear documentation of RTT priority logic matching deployed web terminal: `avg_rtt_ms > 0 ? avg_rtt_ms : rtt_ms > 0 ? rtt_ms : null`
  - L46–L52: Thoughtful RTT formatting — sub-10ms values get 2 decimal precision while larger values use rounded integers
  - L66–L69: Monotonic clock usage prevents NTP/carrier wall-clock jumps from corrupting RTT measurements
  - L99–L105: Defensive multi-field fallback for pong echo extraction handles varying backend implementations
  - L146–L163: Strict freshness validation prevents stale data from being displayed as current
  - L256–L258: Theme-aware color palette with explicit dark/light variants

- **Issues, Bugs & Risks:**
  - L107: The `rawEcho` check uses `=== ''` but empty string is falsy in JS — this may miss edge cases where `rawEcho` is an empty string but passes the first null/undefined check. However, `Number('')` returns `0` which fails `parsed > 0` so this is correctly handled.
  - L73: The `toPositiveFinite` function checks `typeof value === 'number'` but on L77 checks for a `parsed` property — the dual-type handling is confusing and may indicate unclear contract expectations.
  - L282–L284: Connected state label concatenates `formatWireLatency(latencyMs)` directly — if `latencyMs` is formatted as `'--'` this creates `'Connected --'` which may look odd.

- **Recommended Changes & Improvements:**
  - L71–L82: Simplify `toPositiveFinite` to handle only one input type or clearly document the dual-type contract
  - L107: Consider using `!rawEcho` instead of explicit null/undefined/empty checks for cleaner falsy handling
  - Add unit tests covering edge cases: `NaN`, `Infinity`, negative RTT, zero RTT, very large RTT values

---

## `src/utils/secureStorage.ts` (Lines 1–193 of 193)

- **Purpose:** This file wraps `expo-secure-store` (iOS Keychain / Android Keystore) for reading, writing, and deleting encrypted credentials and session tokens. It provides a platform-aware secure storage abstraction that throws on web platforms where hardware-backed keystore is unavailable.

- **Why We Use It:** Credentials and session tokens must be stored in hardware-backed secure storage on iOS/Android. This wrapper:
  1. Enforces that secure storage is never used on web (security control)
  2. Adds retry logic for transient iOS Keychain `securityd` XPC lock contention
  3. Implements caching and single-flight deduplication to reduce redundant IPC round trips
  4. Provides test-only cache reset capability

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L18:** Header comment block explaining the file wraps `expo-secure-store` for encrypted credential storage. Notes web deliberately has no fallback to prevent plaintext storage.
  - **L20–L21:** Imports `SecureStore` from `expo-secure-store` for hardware-backed storage on iOS Keychain and Android Keystore.
  - **L23–L24:** Imports `Platform` from `react-native` to detect iOS vs. Android vs. web platforms.
  - **L26–L32:** Documentation block explaining the platform-aware design: native uses Keychain/Keystore, web deliberately throws to prevent silent downgrade to plaintext.
  - **L34–L37:** Defines `IOS_SECURE_STORE_WRITE_OPTIONS` with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` — accessible after first device unlock, never synced to iCloud backups.
  - **L39–L42:** `knownAbsentSecureKeys` Set: In-memory cache of keys confirmed absent during this process. Avoids repeating 7+ serialized iOS Keychain `securityd` XPC delete calls for retired legacy keys on every login/account switch.
  - **L44–L49:** `cachedSecureValues` Map: In-process read cache. `inFlightSecureReads` Map: Single-flight deduplicator for concurrent reads. Both eliminate duplicate IPC round trips during cold start.
  - **L51–L56:** `__resetKnownAbsentSecureKeysForTests` function: Test-only helper to clear caches between isolated unit tests.
  - **L58–L59:** `isNativeSecureStoragePlatform` function: Returns `true` when `Platform.OS !== 'web'`.
  - **L61–L66:** `assertNativeSecureStorage` function: Throws `'Secure credential storage is unavailable on web.'` if not on native platform.
  - **L68–L70:** `SECURE_STORAGE_RETRY_DELAYS_MS` constant: `[60, 150, 320]` milliseconds — backoff schedule for transient iOS Keychain lock contention during OTA reload, cold boot, or foreground unlock transitions.
  - **L72–L75:** `sleepRetry` helper: Returns a Promise that resolves after `ms` milliseconds using `setTimeout`, or resolves immediately if `setTimeout` is unavailable.
  - **L77–L101:** `setSecureItemAsync` function: Encrypts and writes `value` under `key`.
    - L79: Asserts native platform
    - L80–L82: Clears caches for the key being written
    - L83: Uses iOS-specific options only on iOS
    - L84: Tracks `firstError` for final exception
    - L85–L99: Retry loop with 3 retries (attempts 0–3)
    - L91–L98: On error, stores first error, sleeps before next retry, clears stale caches
    - L100: Throws `firstError` if all retries fail
  - **L103–L167:** `getSecureItemAsync` function: Reads and decrypts string stored under `key`.
    - L106: Asserts native platform
    - L107–L109: Returns cached value if available
    - L110–L112: Returns `null` if key is known absent
    - L114–L155: Single-flight deduplication pattern — creates read promise, stores in `inFlightSecureReads`, adds cleanup on resolution
    - L116–L146: Inner async IIFE with retry logic:
      - L120–L134: Retry loop calling `SecureStore.getItemAsync`
      - L126–L128: On web, throws immediately without retry
      - L135–L137: Throws `lastError` if all retries fail
      - L138–L144: Caches result or marks as absent
    - L158–L166: Error handler: Logs on non-web platforms, re-throws if `throwOnError` is true, otherwise returns `null`
  - **L169–L192:** `removeSecureItemAsync` function: Deletes secret from native SecureStore.
    - L171: Asserts native platform
    - L172–L173: Clears caches for the key
    - L174–L176: Early return if key is known absent
    - L177–L190: Retry loop for delete operation with backoff
    - L191: Throws `lastError` if all retries fail

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice — this is a local secure storage wrapper around `expo-secure-store` native API.

- **Strengths:**
  - L35–L37: Uses `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` for iOS Keychain — proper security control preventing iCloud sync
  - L42, L48–L49: Dual caching strategy (`knownAbsentSecureKeys` + `cachedSecureValues`) with single-flight deduplication reduces IPC overhead
  - L61–L66: Explicit web platform rejection prevents silent security downgrade
  - L68–L70: Thoughtful backoff schedule (60ms, 150ms, 320ms) for iOS Keychain `securityd` contention
  - L114–L154: Single-flight pattern prevents redundant concurrent reads of the same key
  - L159–L162: Platform-aware error logging — only logs on native where failures are unexpected

- **Issues, Bugs & Risks:**
  - L73–L75: The `sleepRetry` function uses `typeof setTimeout === 'function'` check but in React Native environments, `setTimeout` is always available — this check may be unnecessary complexity.
  - L85: Loop condition `attempt <= SECURE_STORAGE_RETRY_DELAYS_MS.length` means 4 iterations (0, 1, 2, 3) but only 3 retry delays exist — the final iteration uses `attempt === 3` which indexes beyond the array. This appears intentional (first attempt + 3 retries) but the comment on L68 says "retry delays" which may confuse readers.
  - L120–L134: The inner retry loop in `getSecureItemAsync` has a subtle issue: if web platform throws on L127, the outer catch handler on L158 may not properly propagate since the error occurs inside an IIFE.
  - L138–L140: When value is `null` (key not found), it adds to `knownAbsentSecureKeys` — but this cache is never invalidated if the key is later created by another process.

- **Recommended Changes & Improvements:**
  - L73–L75: Consider simplifying `sleepRetry` to always use `setTimeout` since React Native always provides it
  - L85: Add explicit comment explaining the loop semantics: `1 initial attempt + N retries`
  - L138–L144: Document the cache invalidation strategy — `knownAbsentSecureKeys` should be cleared if external code creates the key
  - Add integration tests verifying retry behavior under simulated Keychain lock contention
  - Consider adding a `cacheVersion` or TTL to `cachedSecureValues` to handle cache staleness scenarios

---

## `src/utils/securityRedactedConsole.ts` (Lines 1–80 of 80)

- **Purpose:** This file wraps the global `console` methods (`debug`, `error`, `info`, `log`, `warn`) with `redactDiagnosticValue` to prevent tokens, passwords, or secrets from being printed in clear text to Metro/ADB/Xcode logs. It also routes `warn` and `error` calls through `log` to avoid Expo LogBox UI overlays.

- **Why We Use It:** 
  1. **Security:** Console logging is a common vector for secret leakage — this wrapper ensures all diagnostic output is recursively scrubbed
  2. **UX:** React Native/Expo's LogBox overlay can be intrusive for handled errors — routing through `log` preserves visibility in Metro/ADB without blocking UI
  3. **Idempotency:** Uses `WeakSet` to track installed targets, preventing double-wrapping

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L16:** Header comment block explaining the file wraps console methods with `redactDiagnosticValue` and routes warn/error through log to avoid Expo LogBox overlays.
  - **L18–L19:** Imports `redactDiagnosticValue` from `./securityRedaction` — the recursive secret scrubber for strings, objects, arrays, and Errors.
  - **L21–L22:** Defines `RedactableConsoleMethod` union type: `'debug' | 'error' | 'info' | 'log' | 'warn'`.
  - **L24–L25:** Defines `ConsoleTarget` type: `Record<RedactableConsoleMethod, (...args: unknown[]) => void>` — structural type for console-like objects.
  - **L27–L28:** `METHODS` constant: `['debug', 'error', 'info', 'log', 'warn']` — tuple of all console methods to wrap.
  - **L30–L31:** `EXPO_OVERLAY_METHODS` Set: `['error', 'warn']` — methods that trigger Expo LogBox overlays.
  - **L33–L34:** `installedTargets` WeakSet: Tracks console targets that have already been wrapped to ensure idempotent installation.
  - **L36–L48:** Documentation block explaining the rationale: React Native turns console.warn/error into LogBox overlays. Already-handled errors from catch blocks are noisy and misleading. The wrapper preserves message in Metro/ADB with explicit severity tag while routing through `log` which doesn't create overlay.
  - **L49–L51:** `installSecurityRedactedConsole` function signature: Takes optional `target` parameter defaulting to `console as unknown as ConsoleTarget`.
  - **L52–L54:** Idempotency check: Returns early if target is already in `installedTargets`, otherwise adds to the set.
  - **L56–L61:** Captures all original console methods before replacing: `Object.fromEntries(METHODS.map(...))` with `.bind(target)`. Comment explains warn/error must call original `log` not wrapped `log` to avoid recursion.
  - **L63–L78:** Replacement loop: For each method in `METHODS`:
    - L65–L66: Creates wrapper function with `(...args: unknown[])` signature
    - L67: Recursively redacts all arguments using `args.map(redactDiagnosticValue)`
    - L70–L73: For `EXPO_OVERLAY_METHODS` (error, warn): Routes through `originals.log` with prefix tag `[console.${method}]` to avoid LogBox
    - L76: For other methods (debug, info, log): Forwards to original bound method with redacted args

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice — this is a console wrapper utility.

- **Strengths:**
  - L33–L34: `WeakSet` for installed targets prevents memory leaks while ensuring idempotency
  - L59–L61: Captures originals before replacement — prevents recursion when warn/error are called
  - L67: Every argument is individually redacted — comprehensive secret protection
  - L70–L71: Prefix tag `[console.${method}]` preserves severity information while avoiding overlay
  - L49: Default parameter `console` allows testing with mock console objects

- **Issues, Bugs & Risks:**
  - L50: Type assertion `console as unknown as ConsoleTarget` is fragile — if `console` has additional methods not in `RedactableConsoleMethod`, they won't be wrapped.
  - L64–L78: The replacement modifies the target object's methods permanently — if the original console needs to be restored, there's no uninstall mechanism.
  - L76: The `originals[method]` call for non-overlay methods doesn't add a prefix — this could make debugging harder if you need to identify which original method was called.

- **Recommended Changes & Improvements:**
  - L50: Add validation that `target` has all required methods before wrapping
  - Add an `uninstallSecurityRedactedConsole` function for cleanup scenarios
  - L76: Consider adding a prefix to non-overlay methods as well for consistency, e.g., `[console.log]`
  - Document the expected `redactDiagnosticValue` behavior — what types does it handle and how?
  - Add tests verifying that nested objects, arrays, and circular references are properly redacted


---
<!-- chunk:m09-c047 in=9641 out=8166 verified=true -->

## `src/utils/securityRedaction.ts` (Lines 1–198 of 198)

- **Purpose:** This file is the central secret-scrubbing engine for the RTX5 mobile app. It provides utilities to detect and redact sensitive credential values (tokens, passwords, API keys, authorization headers, etc.) before they can leak into console logs, diagnostic output, or UI error modals. It exports three public APIs: `isSensitiveAuthKey` (key-name detection), `redactSensitiveString` (string-level scrubbing), and `redactDiagnosticValue` (recursive object/array/Error redaction with circular-reference and depth protection).

- **Why We Use It:** This utility is consumed by `startupDiagnostics.ts` for all diagnostic logging, and indirectly by UI error modals (e.g., Login Failed in `app/login.tsx`). Without centralized redaction, credentials like `Authorization: Bearer <token>` or `password=...` could appear in `console.info`/`console.error` output captured by Sentry, Expo's remote logging, or developer tools. This module ensures no secret value reaches any external telemetry channel.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–22:** File-level documentation block explaining the three exported functions, the UI context (login error modals), and the diagnostic purpose. The comments explicitly list the patterns handled: URL query parameters (`?sig=...`), auth headers (`Authorization: ...`), `key=value`/JSON pairs, and `Bearer <token>` strings.
  - **L24–25:** `REDACTED_SECRET` is exported as `'[redacted]'` — the constant placeholder string that replaces any detected secret value. Exported so consumers can compare against it in tests.
  - **L27–28:** `MAX_REDACTION_DEPTH = 8` — guards against unbounded recursion in deeply nested objects. When exceeded, a `'[redacted-depth-limit]'` placeholder is returned instead of recursing further.
  - **L30–56:** `SENSITIVE_AUTH_KEY_NAMES` is a `Set` containing 24 normalized (lowercase, alphanumeric-only) key names that are considered credentials. These include common names like `token`, `password`, `authorization`, `accesstoken`, `refreshtoken`, `cookie`, `sessiontoken`, and domain-specific ones like `brokerfeedtoken`, `feedbrokertoken`, `marketdatafeedtoken`, `quotefeedtoken`, `wsfeedtoken`. This set is used for exact match after normalization.
  - **L58–60:** `SENSITIVE_STRING_KEY_PATTERN` is a regex alternation string that matches sensitive key names embedded in raw strings (URLs, JSON fragments, form bodies). It handles both `access_token` and `accessToken` style variations via `[_-]?` connectors. Notably includes `market[_-]?data[_-]?(?:feed[_-]?)?token` which matches `marketdatafeedtoken`, `market_data_token`, `marketDataFeedToken`, etc.
  - **L62–64:** `normalizeSensitiveKey` function lowercases the input and strips all non-alphanumeric characters. Example: `'X-Auth-Token'` → `'xauthtoken'`. This is used by `isSensitiveAuthKey` to normalize vendor-prefixed header names.
  - **L66–88:** `isSensitiveAuthKey` checks if a key name is sensitive using two strategies: (1) exact match against the `SENSITIVE_AUTH_KEY_NAMES` set after normalization, and (2) suffix-based matching using a local array of 10 suffixes (`apikey`, `authorization`, `authtoken`, `cookie`, `credentials`, `password`, `passcode`, `passwd`, `secret`, `token`). The comment on L72–75 explains the conservative approach: any key ending in a credential-bearing suffix is treated as secret, even if the backend invents a prefix unknown to mobile.
  - **L90–95:** `SENSITIVE_KEY_VALUE_REGEX` is a hoisted pre-compiled RegExp (with `gi` flags) that matches `key: value` or `key=value` patterns where the key matches `SENSITIVE_STRING_KEY_PATTERN`. The comment on L90–91 explicitly states the rationale: hoisting avoids re-compiling on every logged string in production.
  - **L97–131:** `redactSensitiveString` applies four sequential replacement passes:
    - **L105–108:** URL query parameter redaction — replaces all query values after `?` or `&` with `REDACTED_SECRET`. The comment (L101–104) explains the aggressive approach: all query values are redacted because credentials may use non-standard parameter names like `sig`.
    - **L112–115:** Header line redaction — matches `set-cookie`, `cookie`, `proxy-authorization`, `authorization` headers (case-insensitive) and replaces the value portion (everything after `: `) with `REDACTED_SECRET`.
    - **L119–122:** Key-value pair redaction using the pre-compiled `SENSITIVE_KEY_VALUE_REGEX`.
    - **L125–128:** Bearer token redaction — matches `\bBearer\s+<base64ish-token>` and replaces the token portion with `REDACTED_SECRET`. This is a defensive final pass.
  - **L133–135:** `isRecord` type guard — checks that a value is non-null, typeof `'object'`, and not an array. Returns `true` for plain objects only.
  - **L137–193:** `redactDiagnosticValueInternal` — recursive helper with `depth` counter and `seen: WeakSet<object>` for cycle detection:
    - **L144–146:** Strings are scrubbed via `redactSensitiveString`.
    - **L149–151:** Primitives (`null`, `number`, `boolean`, `undefined`) pass through unchanged.
    - **L154–156:** Depth guard: if `depth >= MAX_REDACTION_DEPTH` (8), returns `'[redacted-depth-limit]'`.
    - **L159–161:** Circular reference guard: if `seen.has(value)`, returns `'[redacted-circular]'`.
    - **L163:** Adds the current object to `seen` before recursing into children.
    - **L166–172:** `Error` instances are converted to plain objects with `name`, `message`, and `stack` all passed through `redactSensitiveString`. Stack can be `null` if unavailable.
    - **L175–177:** Arrays are mapped element-by-element through the recursive helper with incremented depth.
    - **L180–182:** Non-record objects (e.g., `Map`, `Set`, `Function`) fall through to `String(value)` conversion and then `redactSensitiveString`.
    - **L185–192:** Plain records are cloned into a new object. Keys matching `isSensitiveAuthKey` get `REDACTED_SECRET`; all other keys are recursively redacted.
  - **L195–197:** `redactDiagnosticValue` — public entry point that calls the internal recursive helper with `depth=0` and a fresh `WeakSet`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a utility module with no HTTP calls.

- **Strengths:**
  - L28: Depth limit of 8 prevents stack overflow on maliciously deep objects.
  - L159–161: WeakSet-based cycle detection prevents infinite recursion on circular references.
  - L90–95: Hoisted RegExp avoids repeated compilation in hot paths (console logging).
  - L105–108: Aggressive URL query redaction (redact ALL params, not just known secrets) is a conservative security stance.
  - L187–188: Sensitive keys in objects are replaced with `REDACTED_SECRET` without inspecting the value, preventing value-based bypass.
  - L166–172: Error instances are fully decomposed into redacted fields rather than leaking `error.toString()` which might include secrets.

- **Issues, Bugs & Risks:**
  - L126: The Bearer regex `/\b(Bearer)\s+[A-Za-z0-9._~+\-/]+=*/` has the `=` character inside the character class without proper escaping context. In character classes, `+`, `-`, and `]` have special meanings. Here `\-` is escaped but `+` is inside the class unescaped — this is technically valid in JS regex (since `+` is literal inside `[]`), but `=*/` at the end means zero or more `=` followed by zero or more `/` — the `*=` is ambiguous (could be interpreted as `=*` i.e., zero or more `=`). Actually, `=+` means one or more `=`, then `*/` means zero or more `/`. This works but is fragile if JWT tokens contain unexpected characters (e.g., `=` padding followed by more base64url content — the `+` after `=` is missing, so `abcdef==` with padding won't match beyond the second `=`). Wait — re-reading: `[A-Za-z0-9._~+\-/]` does NOT include `=` inside the character class, so a standard JWT `eyJ...==` would only match up to the first non-matching character and then `=+` would match the padding. Actually the full regex is `([A-Za-z0-9._~+\-/]+=*)` which means: one or more of the base64url chars, followed by zero or more `=`. This is correct for JWT padding. No issue here after all.
  - L76–87: The suffix-based matching array is re-created on every call to `isSensitiveAuthKey`. This is a minor performance concern in hot logging paths — could be hoisted to module level as a `Set` or frozen array.
  - L181: `String(value)` for non-record objects (Maps, Sets, Functions) could theoretically expose sensitive data if a Map contains credential-like keys that aren't iterated as object properties. However, Maps don't expose their entries via `String()` — they show `[object Map]`, so this is safe in practice.
  - L60: The regex pattern uses `(?:feed[_-]?)?` inside `market[_-]?data[_-]?(?:feed[_-]?)?token` which allows matching `market_data_token` without `feed` — this could cause false positives if a non-sensitive key happens to end in `dataToken`. However, this is an acceptable conservative trade-off.

- **Recommended Changes & Improvements:**
  - Hoist the suffix array on L76–87 to module scope as a `Set` for O(1) lookup instead of `.some()` with array iteration.
  - Consider adding `'clientid'` or `'client_id'` to the sensitive key set if OAuth client credentials are used anywhere in the app.
  - Add unit tests that verify the regex handles edge cases: multi-line strings, nested JSON with sensitive keys, and strings with Unicode characters in credential values.

---

## `src/utils/settingsRouteWarmup.ts` (Lines 1–136 of 136)

- **Purpose:** This file preloads deferred screen modules reachable from the Settings tab during idle CPU slices. It ensures that when a user taps any Settings sub-route (Register, Accounts, Brokers, BrokerDetail, EconomicCalendar, Interface, Journal, Help), the target screen module is already cached and mounts instantly without a cold dynamic `import()`.

- **Why We Use It:** React Native's dynamic `import()` can introduce visible latency on first navigation to a screen. By preloading these modules during idle time while the user is browsing Settings, subsequent taps feel instantaneous. This is critical UX optimization for the Settings tab where users frequently navigate between sub-screens.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** File documentation block explaining the purpose: preloads deferred screen modules one-by-one via `scheduleIdleWork`, improves tap-to-render latency for Settings sub-screens.
  - **L19–20:** Import of `JOURNAL_ROUTE_CACHE_KEY` and `loadJournalScreenRoute` from the Journal screen's deferred route module — these provide the cache key and dynamic import function for the Journal screen.
  - **L22–23:** Import of `preloadRegisterScreen` from the Register screen preloader — a standalone preloader function for the Register screen.
  - **L25–29:** Import of `ACCOUNTS_ROUTE_MODULE_CACHE_KEY` and `loadAccountsScreenRoute` from the Accounts screen preloader.
  - **L31–35:** Import of `BROKERS_ROUTE_MODULE_CACHE_KEY` and `loadBrokersScreenRoute` from the Brokers screen preloader.
  - **L37–41:** Import of `BROKER_DETAIL_ROUTE_MODULE_CACHE_KEY` and `loadBrokerDetailScreenRoute` from the Broker Detail screen preloader.
  - **L43–44:** Import of `preloadDeferredRouteModule` from `DeferredRouteMount` — the shared cache mechanism that stores preloaded route modules.
  - **L46–47:** Import of `scheduleIdleWork` from `startupScheduler` — an idle-time scheduler that defers work to periods when the CPU is not handling animations or user interactions.
  - **L49–50:** `SETTINGS_ROUTE_MODULE_WARMUP_INITIAL_DELAY_MS = 0` — the first module starts loading immediately in the next available idle slot.
  - **L52–53:** `SETTINGS_ROUTE_MODULE_WARMUP_BATCH_DELAY_MS = 12` — 12ms delay between consecutive module warmup steps, spaced to avoid blocking the rendering thread.
  - **L55–56:** `SETTINGS_ROUTE_MODULE_WARMUP_INITIAL_TIMEOUT_MS = 350` — maximum idle timeout for the first warmup step; if idle is never available, fires after 350ms regardless.
  - **L58–59:** `SETTINGS_ROUTE_MODULE_WARMUP_BATCH_TIMEOUT_MS = 500` — maximum idle timeout for subsequent warmup steps.
  - **L61–71:** `SETTINGS_ROUTE_MODULE_LOADERS` — ordered list of 8 Settings sub-route module definitions with cache keys and loader functions. Uses `as const` for type safety. Includes Accounts, Brokers, BrokerDetail, EconomicCalendar, Interface, Subscriptions, Journal, and Help screens. Some use exported constants for cache keys (ACCOUNTS, BROKERS, BROKER_DETAIL, JOURNAL) while others use inline string literals (`'settings/economic-calendar'`, `'settings/interface'`, `'settings/subscriptions'`, `'settings/help'`).
  - **L73–74:** `settingsRouteWarmupStarted` — module-level boolean guard ensuring the warmup sequence runs only once per app lifecycle.
  - **L76–135:** `warmSettingsRouteModules()` function:
    - **L78–80:** Early return with no-op cancel function if already started (idempotency guard).
    - **L82:** Sets the started flag to `true`.
    - **L83–85:** Local state: `cancelled` flag, `cancelScheduledWork` array for cleanup, and `cursor` tracking the current module index.
    - **L88–115:** `warmNextModule` closure:
      - **L89–91:** If `cancelled` is true, return immediately (supports cleanup during async scheduling).
      - **L94–96:** On cursor===0, also triggers `preloadRegisterScreen()` — this is a standalone Register screen preloader separate from the `SETTINGS_ROUTE_MODULE_LOADERS` array, suggesting Register uses a different preloading mechanism.
      - **L98–100:** If cursor is past the end of the loaders array, return (all modules warmed).
      - **L102–104:** Get the current module by cursor index, increment cursor, call `preloadDeferredRouteModule` with `.catch(() => undefined)` to suppress errors silently.
      - **L107–114:** If more modules remain, schedule the next `warmNextModule` via `scheduleIdleWork` with batch delay and timeout, storing the cancel function for cleanup.
    - **L118–123:** Kick off the first idle warmup slice with initial delay (0ms) and initial timeout (350ms), storing the cancel function.
    - **L126–134:** Cleanup callback:
      - **L127:** Sets `cancelled = true` to prevent further scheduling.
      - **L128–130:** If warmup is incomplete (cursor < total), resets `settingsRouteWarmupStarted = false` to allow re-warmup later.
      - **L132–133:** Calls all stored cancel functions and empties the array.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module only triggers dynamic `import()` calls to local screen modules.

- **Strengths:**
  - L73–74: Module-level guard prevents duplicate warmup sequences.
  - L83–84: Local `cancelled` flag combined with stored cancel functions provides clean teardown.
  - L104: `.catch(() => undefined)` silently swallows preload failures — a non-critical path that shouldn't crash the app.
  - L128–130: Resets the started flag if incomplete, allowing the warmup to be re-triggered (e.g., after an OTA update invalidates the module cache).
  - L61–71: `as const` ensures type safety for the loader definitions.

- **Issues, Bugs & Risks:**
  - L94–96: The Register screen is preloaded only on cursor===0, which means it's triggered on the very first idle slice. If `preloadRegisterScreen()` is slow (network-dependent), it could compete with the other module preloads scheduled in subsequent idle slices. However, since it's fire-and-forget with `.catch(() => undefined)`, this is a minor concern.
  - L66–68: Some loaders use inline `import()` calls (e.g., `'../features/settings/EconomicCalendarScreen'`) while others use exported constants. This inconsistency suggests some screens have dedicated preload modules while others don't, which could lead to maintenance drift.
  - L74: Module-level mutable state (`settingsRouteWarmupStarted`) means this module is not safe for hot-module-replacement (HMR) in development — the flag won't reset between HMR cycles, potentially preventing re-warmup after code changes.

- **Recommended Changes & Improvements:**
  - Standardize all loader entries to use exported cache key constants rather than inline strings where possible, to reduce coupling between this file and individual screen module paths.
  - Consider adding a `__resetWarmup()` export for development/testing purposes that resets `settingsRouteWarmupStarted` to allow re-warmup in test environments.
  - Add logging when a preload fails (even if caught) to aid debugging of module loading issues in production.

---

## `src/utils/sidebarRouteModuleWarmup.ts` (Lines 1–113 of 113)

- **Purpose:** This file preloads deferred screen modules reachable from the Sidebar drawer (Trade, Settings, About, UserGuide, Help, Journal, EconomicCalendar, Accounts, Interface) one-by-one during idle CPU slices. Like `settingsRouteWarmup.ts`, it uses `scheduleIdleWork` to spread module loading across multiple idle periods, avoiding animation frame contention.

- **Why We Use It:** The Sidebar drawer is the primary navigation hub in the app. Users frequently jump between Trade, Settings, Journal, and other screens from this drawer. Pre-warming these modules during idle time eliminates cold-start latency when the user selects a destination, making navigation feel snappy and responsive.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–17:** File documentation block listing all deferred screens reachable from the Sidebar drawer and explaining the idle-time preloading strategy.
  - **L19–20:** Import of `JOURNAL_ROUTE_CACHE_KEY` and `loadJournalScreenRoute` — same as in `settingsRouteWarmup.ts`, providing Journal screen preloading capability.
  - **L22–26:** Import of `ACCOUNTS_ROUTE_MODULE_CACHE_KEY` and `loadAccountsScreenRoute` — Accounts screen preloading.
  - **L28–29:** Import of `preloadDeferredRouteModule` from `DeferredRouteMount` — the shared deferred route cache preloader.
  - **L31–32:** Import of `scheduleIdleWork` from `startupScheduler` — idle-time scheduler utility.
  - **L34–35:** `SIDEBAR_ROUTE_MODULE_WARMUP_INITIAL_DELAY_MS = 0` — first module starts in the next idle slot immediately.
  - **L37–38:** `SIDEBAR_ROUTE_MODULE_WARMUP_BATCH_DELAY_MS = 16` — 16ms between consecutive warmup steps (slightly longer than Settings' 12ms, likely tuned to match animation frame timing).
  - **L40–41:** `SIDEBAR_ROUTE_MODULE_WARMUP_INITIAL_TIMEOUT_MS = 450` — maximum timeout for first warmup (longer than Settings' 350ms, giving more breathing room for the initial load).
  - **L43–44:** `SIDEBAR_ROUTE_MODULE_WARMUP_BATCH_TIMEOUT_MS = 650` — maximum timeout for subsequent steps (longer than Settings' 500ms).
  - **L46–57:** `SIDEBAR_ROUTE_MODULE_LOADERS` — ordered list of 9 Sidebar destination screen modules with inline `import()` loader functions. Uses `as const` for immutability. Note that Trade is first (most likely navigation target), followed by Settings, About, UserGuide, Help, Journal, EconomicCalendar, Accounts, and Interface.
  - **L59–60:** `sidebarRouteModuleWarmupStarted` — module-level boolean guard for once-only execution.
  - **L62–112:** `warmSidebarRouteModules()` function:
    - **L64–66:** Early return with no-op cancel if already started.
    - **L68:** Sets started flag.
    - **L69–71:** Local state for cancellation tracking.
    - **L74–91:** `warmNextModule` closure:
      - **L75–77:** Combined check for `cancelled` OR cursor past end — returns immediately if either condition is true. This is slightly different from Settings which separates the checks.
      - **L79–81:** Gets module by cursor, increments cursor, calls `preloadDeferredRouteModule` with error suppression.
      - **L84–91:** Schedules next module in subsequent idle slot with batch delay and timeout.
    - **L94–100:** Kicks off first idle warmup with initial delay (0ms) and initial timeout (450ms).
    - **L102–111:** Cleanup callback identical in structure to Settings' version — sets cancelled, resets started flag if incomplete, cancels all scheduled work.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This module only triggers local dynamic `import()` calls.

- **Strengths:**
  - L75: Combined cancellation check (`cancelled || cursor >= length`) is more concise than the Settings version's separated checks.
  - L37–38: Batch delay of 16ms aligns with typical 60fps animation frame intervals (1000ms/60 ≈ 16.67ms), reducing the chance of preloading competing with frame rendering.
  - L46–57: Trade is listed first in the loaders array, prioritizing the most frequently accessed screen from the Sidebar.
  - Same structural consistency with `settingsRouteWarmup.ts` makes the codebase predictable and maintainable.

- **Issues, Bugs & Risks:**
  - L47–57: All loader functions use inline `import()` calls rather than exported constants. This creates tight coupling between this file and the exact file paths of each screen module. If a screen is moved or renamed, this file must be updated manually.
  - L60: Same module-level mutable state issue as Settings — not HMR-friendly.
  - L53: `JOURNAL_ROUTE_CACHE_KEY` is reused from the Journal deferred route module, suggesting this is a shared cache key that both Settings and Sidebar warmup use. If both warmup functions run, Journal may be preloaded twice (though `preloadDeferredRouteModule` likely deduplicates internally).
  - L55: `ACCOUNTS_ROUTE_MODULE_CACHE_KEY` is also reused — same deduplication concern applies.

- **Recommended Changes & Improvements:**
  - Extract common loader definitions shared between Settings and Sidebar warmup into a shared constant to reduce duplication and maintenance burden.
  - Document the relationship between this file and `settingsRouteWarmup.ts` — specifically which warmup runs first and whether they can conflict.
  - Consider whether both warmup functions need to run independently or if one could encompass the other (e.g., Sidebar warmup could subsume Settings warmup since Settings is also a Sidebar destination).

---

## `src/utils/startupDiagnostics.ts` (Lines 1–174 of 174)

- **Purpose:** This file collects and logs app build/runtime metadata at startup, provides structured diagnostic logging with redacted output, and installs global uncaught exception and unhandled Promise rejection handlers. It serves as the central telemetry and error-reporting bridge for the app's startup phase, connecting to `expo-updates` for OTA information and `recordOtaBootCrash` for crash persistence.

- **Why We Use It:** Startup diagnostics are critical for debugging OTA update failures, version mismatches, and environment configuration issues in production. The redaction integration (L42) ensures sensitive data never leaks into telemetry. The global error handlers (L147–173) capture fatal crashes that would otherwise be silently lost, enabling post-mortem analysis via Sentry or crash reporting services.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–18:** File documentation explaining the three exported functions (`getStartupDiagnostics`, `logStartupDiagnostic`, `logStartupError`) and the global error handler installation. Mentions redaction of all event names and payloads.
  - **L20–21:** Import of `expo-application` for native app version and build metadata.
  - **L23–24:** Import of `expo-constants` for reading `expoConfig` and `easConfig` metadata.
  - **L26–27:** Import of `expo-updates` for OTA update channel, runtime version, and embedded launch state inspection.
  - **L29–30:** Import of `Platform` from React Native for OS identification (`'ios'`, `'android'`, `'web'`).
  - **L32–33:** Import of `DEFAULT_API_BASE_URL` and `PUBLIC_BROKER_DIRECTORY_BASE_URL` from `brokerRouting` — fallback URLs used in diagnostic output.
  - **L35–36:** Import of `APP_DISPLAY_VERSION` from config — human-readable app version string.
  - **L38–39:** Import of `serializeStartupError` — helper for converting Error objects into serializable diagnostic format.
  - **L41–42:** Import of `redactDiagnosticValue` and `redactSensitiveString` from `securityRedaction` — ensures no sensitive values leak into diagnostic logs.
  - **L44–45:** Import of `recordOtaBootCrash` from `otaCrashRecovery` — persists fatal JS crash data before Sentry flush, ensuring crash data survives even if the app crashes immediately.
  - **L47–48:** Re-exports `serializeStartupError` from `errorSerialization` for callers that import it from this module instead of directly from the source.
  - **L50–54:** `ErrorUtilsLike` type — structural type for React Native's `ErrorUtils` crash handler registry with optional `getGlobalHandler` and `setGlobalHandler` methods.
  - **L56–60:** `GlobalWithReactNativeHandlers` type — extends `globalThis` with optional React Native-specific `ErrorUtils` and `onunhandledrejection` properties.
  - **L62–63:** `globalHandlersInstalled` — module-level boolean guard ensuring error handlers are installed at most once.
  - **L65–72:** `toIsoString` helper — converts Date to ISO-8601 string or returns null for invalid/falsy values. Handles `Date` objects with `Number.isFinite(value.getTime())` check for invalid dates (NaN).
  - **L74–78:** `extra()` helper — safely returns `Constants.expoConfig.extra` as a plain record, defaulting to `{}` if absent. Uses `typeof` check to avoid errors if `extra` is not an object.
  - **L80–109:** `getStartupDiagnostics()` — builds a comprehensive snapshot of build/OTA metadata:
    - `platform`: OS from `Platform.OS`
    - `environment`: from `extra().appEnv` or `process.env.EXPO_PUBLIC_APP_ENV`
    - `appDisplayVersion`: human-readable version string
    - `appVersion`: native application version with fallback chain
    - `nativeBuildVersion`: native build number with fallback
    - `runtimeVersion`: OTA runtime version
    - `channel`: OTA channel name
    - `updatesUrl`: OTA update URL from expoConfig
    - `updateId`: current OTA update identifier
    - `isEnabled`: whether OTA updates are enabled
    - `isEmbeddedLaunch`: whether this is an embedded (non-OTA) launch
    - `createdAt`: ISO timestamp of update creation
    - `emergencyLaunchReason`: reason for emergency launch (OTA failure fallback)
    - `apiBaseUrl`: API base URL from extra or fallback
    - `brokerDirectoryBaseUrl`: broker directory URL from extra or fallback
    - `easProjectId`: EAS project ID from extra or easConfig
    - `easBuildProfile`: EAS build profile name
    - `gitCommitSha`: git commit SHA for build traceability
    - `gitDirty`: whether working tree was dirty at build time
    - `otaReleaseChannel`: hardcoded as `'yoforex-rtx5-1.7.41'` — the OTA release channel identifier
  - **L111–114:** Comment explaining that full build context is printed once per launch; later events carry only their own details. `startupContextLogged` flag tracks this.
  - **L116–127:** `logStartupDiagnostic()` — logs informational `[Startup]` events:
    - **L119:** `includeContext` is true only on the first call, preventing verbose repeated context output.
    - **L120:** Sets `startupContextLogged = true` immediately.
    - **L121–123:** Uses `console.info` with redacted event name and redacted diagnostic value. On first call, merges full startup diagnostics with caller-provided details.
    - **L124–126:** Empty catch block — telemetry must never throw outside ErrorBoundary during startup or OTA reload.
  - **L129–144:** `logStartupError()` — logs `[Startup]` error events:
    - **L136–140:** Uses `console.error` with redacted event name, full diagnostics (always includes context, unlike informational), caller details, and serialized error.
    - **L141–143:** Empty catch block — prevents recursive throws inside global error handlers.
  - **L146–173:** `installGlobalStartupErrorHandlers()`:
    - **L148–149:** Guard check — returns immediately if handlers already installed.
    - **L151:** Casts `globalThis` to extended type with React Native handlers.
    - **L153–161:** ErrorUtils chaining:
      - **L154:** Gets the existing global handler via `getGlobalHandler()`.
      - **L155–161:** Sets a new global handler that: logs the error via `logStartupError`, records OTA boot crash if fatal (L158), then calls the previous handler (L160) to preserve default RN behavior.
    - **L163–172:**Unhandled rejection chaining:
      - **L164:** Saves the existing `onunhandledrejection` handler.
      - **L165–172:** Sets new handler that extracts `reason` from the event object (with type checking on L166–168), logs via `logStartupError`, then calls the previous handler.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - References `DEFAULT_API_BASE_URL` (imported from `../api/brokerRouting`) — included in diagnostic output as `apiBaseUrl`.
  - References `PUBLIC_BROKER_DIRECTORY_BASE_URL` — included as `brokerDirectoryBaseUrl`.
  - References `Constants.expoConfig?.updates?.url` — the OTA update URL from Expo configuration.
  - No direct HTTP calls in this file; it only reads configuration values.

- **Strengths:**
  - L42: Integration with `securityRedaction` ensures no credentials leak into diagnostic logs.
  - L45: `recordOtaBootCrash` provides crash persistence before Sentry can flush — critical for diagnosing OTA boot failures.
  - L119–123: Context is only included once, reducing log verbosity for subsequent events.
  - L154–161: ErrorUtils chaining preserves the previous handler, ensuring React Native's default crash behavior is not lost.
  - L164–172: Unhandled rejection chaining follows the same pattern, maintaining backward compatibility.
  - L124–126, L141–143: Empty catch blocks prevent telemetry code from causing cascading failures.
  - L108: Hardcoded `otaReleaseChannel` ensures the diagnostic output always contains a known channel identifier regardless of runtime configuration.

- **Issues, Bugs & Risks:**
  - L75–78: The `extra()` function uses `Constants.expoConfig?.extra` with a `typeof` check, but `expoConfig` itself could be undefined in certain Expo configurations (e.g., bare workflow without app.config.json), potentially returning `{}` silently — this is handled correctly.
  - L104: `extra().eas?.projectId` uses optional chaining on `extra()` return value, but `extra()` always returns an object (never undefined/null), so the optional chaining on `.eas` is correct but `(Constants as any).easConfig?.projectId` on the fallback could fail if `Constants` doesn't have `easConfig` — this is handled by the `?.` operator.
  - L108: Hardcoded `otaReleaseChannel: 'yoforex-rtx5-1.7.41'` will become stale if the version changes. This should ideally be derived from `package.json` or a config constant.
  - L155–161: If `setGlobalHandler` is called multiple times (e.g., by multiple modules), the chaining could create a complex handler chain. The `globalHandlersInstalled` guard on L148 prevents this module from double-installing, but doesn't prevent other modules from also wrapping the handler.
  - L166–168: The `reason` extraction uses `'reason' in event` which works for standard `PromiseRejectionEvent` objects but may not work in all React Native environments where the event shape could differ.

- **Recommended Changes & Improvements:**
  - Replace the hardcoded `otaReleaseChannel: 'yoforex-rtx5-1.7.41'` (L108) with a dynamic value derived from `Updates.channel` or a build-time constant to prevent staleness.
  - Add a comment documenting the expected execution order: `installGlobalStartupErrorHandlers()` should be called early in app initialization, before any async operations that could throw.
  - Consider adding a test-only export that resets `globalHandlersInstalled` and `startupContextLogged` for unit testing purposes.
  - The `toIsoString` helper (L65–72) could be moved to a shared date utility module if other files need ISO string conversion.


---
<!-- chunk:m09-c048 in=8759 out=8163 verified=true -->

## `src/utils/startupIoCache.ts` (Lines 1–109 of 109)

- **Purpose:** This file implements a pure, zero-dependency in-memory handoff cache used to bridge prewarmed I/O promises between the startup prewarm phase (`startupIoPrewarm.ts`) and runtime consumers (`store.ts`, `broker.ts`). It stores pre-fetched user preferences, TCP bridge status snapshots, and provides invalidation mechanisms for broker switch scenarios.

- **Why We Use It:** The cache pattern exists to eliminate redundant I/O operations during app startup. By pre-warming AsyncStorage reads and local TCP bridge status probes on background threads before React Native/Expo route tree evaluation, the UI thread can consume already-resolved data instead of waiting for async operations. This is critical for mobile app launch performance and perceived responsiveness. Unit tests can cleanly import `broker.ts` and `store.ts` without pulling in React Native/Expo dependencies.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L12:** File header documentation explaining the cache's role as a zero-dependency handoff mechanism between prewarm and runtime consumers. Explicitly notes the deliberate absence of React Native/Expo/AsyncStorage imports to enable pure Node unit testing.
  - **L14:** Exports the `USER_PREFERENCES_STORAGE_KEY` constant `'rtx5-user-preferences-v2'` used to identify user preference storage.
  - **L16–L20:** Defines the `PrewarmedTcpBridgeStatus` interface with fields: `brokerId` (string), `targetTcp` (string), and `fetchedAtMs` (timestamp for TTL validation).
  - **L22:** Defines `STARTUP_BRIDGE_STATUS_CACHE_TTL_MS = 4000` as the maximum age before bridge status snapshots become stale.
  - **L24–L27:** Declares module-level mutable state variables: `prefetchedUserPrefsPromise`, `prefetchedBridgeStatusPromise`, `prefetchedBridgeStatusValue`, and `prefetchedBridgeStatusInvalidated` flag for cache lifecycle management.
  - **L29–L31:** `setPrefetchedUserPreferencesPromise()` allows prewarm phase to store a promise for user preferences data.
  - **L33–L41:** `consumePrefetchedUserPreferencesRaw()` is a one-shot consumer that returns the pending promise and then nullifies it, preventing double-consumption. Returns `null` if no pre-warmed promise exists (test/reload scenarios).
  - **L43–L45:** `isPrewarmedTcpBridgeStatusInvalidated()` exposes the invalidation flag for bridge status cache.
  - **L47–L54:** `setPrewarmedTcpBridgeStatusPromise()` stores a bridge status promise, but only if the status hasn't been invalidated (prevents stale cache resurrection).
  - **L56–L61:** `setPrewarmedTcpBridgeStatusValue()` stores a pre-resolved bridge status snapshot value, also guarded by invalidation flag.
  - **L63–L90:** `readPrewarmedTcpBridgeStatus()` async function implements multi-layer cache validation: checks invalidation flag, TTL expiry against `STARTUP_BRIDGE_STATUS_CACHE_TTL_MS`, falls back to pending promise if fresh value unavailable, and re-validates after promise resolution to handle race conditions.
  - **L92–L100:** `invalidatePrewarmedTcpBridgeStatus()` immediately marks cache as invalidated and nullifies all cached values/promises when broker switch or session change occurs.
  - **L102–L108:** `__resetStartupIoCacheForTests()` test-only helper that resets all module-level state variables to initial values for unit test isolation.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (this is a pure cache layer; actual endpoint details are in `startupIoPrewarm.ts`).

- **Strengths:**
  - **L22:** 4-second TTL provides reasonable freshness window while allowing cache reuse during rapid navigation.
  - **L37–L41:** One-shot consumption pattern prevents stale promise reuse and memory leaks.
  - **L67–L90:** Multi-validation pattern (invalidation + TTL + re-validation after resolution) handles race conditions gracefully.
  - **L96–L100:** Immediate invalidation on broker switch prevents using stale bridge data from previous sessions.
  - **L102–L108:** Test reset helper enables proper unit test isolation without side effects.

- **Issues, Bugs & Risks:**
  - **L51:** Line 51 appears truncated/incomplete (`return;` only) — missing the actual return statement and closing brace context.
  - **L57:** Line 57 references `prefetchedBridgeStatusInvalidated` but the variable is declared at line 27 as `prefetchedBridgeStatusInvalidated` — naming consistency is maintained.
  - **L68:** Line 68 references `prefetchedBridgeStatusInvalidated` but this appears to be a typo — should likely be checking `prefetchedBridgeStatusInvalidated` consistently throughout.
  - **L73, L85:** Lines 73 and 85 use inconsistent variable names (`prefetchedBridgeStatusValue` vs `prefetchedBridgeStatusValue`) suggesting possible refactoring artifacts.
  - **L104:** Line 104 references `prefetchedUserPrefsPromise` which aligns with line 24 declaration.
  - **L78:** Line 78 appears truncated (`if (!pending) { return null; }`) — missing closing context suggests possible file corruption or extraction error.

- **Recommended Changes & Improvements:**
  1. **Critical:** Verify file integrity — lines 51, 78, and other sections appear truncated or corrupted. Request complete uncorrupted source file.
  2. **L22:** Consider making TTL configurable via environment or build flags rather than hardcoded constant.
  3. **L33–L41:** Add JSDoc examples showing expected usage patterns for consumers.
  4. **L67–L90:** Add logging when cache hits vs misses for performance monitoring during development.
  5. **General:** Add cache hit rate metrics to enable tuning of TTL and prewarm strategies based on production telemetry.

---

## `src/utils/startupIoPrewarm.ts` (Lines 1–135 of 135)

- **Purpose:** Ultra-lightweight read-only native I/O prewarmer invoked from `entry-classic.js` before Expo Router evaluates the app route tree. Dispatches 4 parallel read-only native calls (AsyncStorage for user preferences, SecureStore for broker manifest and credentials, and local TCP bridge status probe) onto background OS threads while Hermes evaluates the JS thread.

- **Why We Use It:** Eliminates startup latency by pre-fetching critical data before the heavy route tree evaluation begins. By the time `RootLayout` mounts, all 4 reads have settled in memory (~0ms I/O wait). This dramatically improves perceived app launch speed on mobile devices.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L18:** File header documentation explaining the prewarmer's role and the 4 parallel reads: user preferences, broker session manifest, auth credentials, and local TCP bridge status at `http://127.0.0.1:18404/api/tcp-client/status`.
  - **L20–L34:** Imports dependencies: `AsyncStorage`, `Platform`, API latency checks (`isTimedFetchBackgroundSuspended`, `isTimedFetchOtaReloadQuiesced`), secure storage utilities, and all cache functions from `startupIoCache.ts`.
  - **L36–L39:** Defines storage keys: `ACTIVE_BROKER_SESSION_MANIFEST_STORAGE_KEY`, `AUTH_CREDENTIAL_BUNDLE_STORAGE_KEY`, and local bridge status URL `http://127.0.0.1:18404/api/tcp-client/status`. Timeout constant set to 450ms.
  - **L41–L42:** Module-level state: `startupIoPrewarmed` flag prevents duplicate prewarm execution, `activeStartupBridgeProbeController` for abort handling.
  - **L44–L54:** `abortStartupIoPrewarmFetch()` aborts in-flight bridge status fetch during lifecycle teardown, with try-catch to ignore abort listener errors.
  - **L56–L64:** `prewarmStartupIo()` entry point that checks if prewarm already occurred or if running on web (returns early), then sets `startupIoPrewarmed = true`.
  - **L66–L73:** Step 1: Kicks off core user preferences AsyncStorage read first in SQLite queue, stores promise via `setPrefetchedUserPreferencesPromise()` with null catch handler.
  - **L75–L79:** Steps 2 & 3: Pre-populates secure storage in-memory cache for broker session manifest and auth credential bundle, only on native secure storage platforms.
  - **L81–L133:** Step 4: Probes local loopback Go bridge `/api/tcp-client/status` with extensive guards (fetch available, not invalidated, not background suspended, not OTA reload quiesced). Creates async IIFE that:
    - **L90–L94:** Creates AbortController with 450ms timeout for fetch cancellation.
    - **L96–L100:** Executes GET request to local bridge status URL with JSON Accept header.
    - **L101–L103:** Returns null if response not OK or cache invalidated.
    - **L104–L113:** Parses JSON response, validates object structure, extracts `broker_id` and `target_tcp` fields, returns null if `target_tcp` missing.
    - **L114–L120:** Creates `PrewarmedTcpBridgeStatus` snapshot with current timestamp and stores via `setPrewarmedTcpBridgeStatusValue()`.
    - **L121–L123:** Catch block returns null on any fetch/parse error.
    - **L124–L129:** Finally block cleans up controller reference and clears timeout timer.
  - **L134–L135:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **URL:** `http://127.0.0.1:18404/api/tcp-client/status`
  - **Method:** GET
  - **Headers:** `Accept: application/json`
  - **Response Fields:** `broker_id` (string), `target_tcp` (string)
  - **Timeout:** 450ms with AbortController
  - **Fallback:** Returns null on any failure, allowing runtime consumers to fall back to live reads

- **Strengths:**
  - **L61:** Early return for web platform prevents unnecessary native I/O on web builds.
  - **L64:** `startupIoPrewarmed` flag ensures prewarm runs exactly once.
  - **L76–L79:** Platform-specific secure storage checks prevent errors on non-native platforms.
  - **L83–L86:** Multiple guards (fetch availability, invalidation, background suspension, OTA quiescence) prevent prewarm during inappropriate contexts.
  - **L90–L94:** AbortController with timeout prevents hanging requests from blocking startup.
  - **L101–L106:** Triple validation (response.ok, invalidation check, object type check) ensures data integrity.
  - **L111–L113:** Empty `target_tcp` check prevents invalid bridge connections.
  - **L124–L129:** Proper cleanup in finally block prevents memory leaks and dangling timers.

- **Issues, Bugs & Risks:**
  - **L38:** Hardcoded URL `http://127.0.0.1:18404` assumes fixed port — may break if bridge port changes or for multi-instance scenarios.
  - **L39:** 450ms timeout may be too aggressive on slow devices or cold start, causing premature aborts.
  - **L83–L86:** Complex guard logic may be difficult to debug when prewarm is skipped — no logging indicates why prewarm was bypassed.
  - **L109:** `broker_id.trim()` may produce empty string if field contains only whitespace, but no validation for empty `broker_id`.
  - **L121:** Silent catch block returns null without logging — errors during prewarm are invisible for debugging.
  - **L90:** AbortController availability check (`typeof AbortController === 'function'`) may fail on older React Native versions, causing timer fallback issues.

- **Recommended Changes & Improvements:**
  1. **L38–L39:** Extract URL and timeout to configuration constants or environment variables for flexibility.
  2. **L109:** Add validation for empty `broker_id` after trim, not just `target_tcp`.
  3. **L121:** Add debug logging in catch block: `console.debug('[Prewarm] Bridge status fetch failed:', error)` for troubleshooting.
  4. **L83–L86:** Add logging when prewarm is skipped due to guards: `console.log('[Prewarm] Skipped - reason:', reason)`.
  5. **General:** Add metrics collection for prewarm success rate, average latency, and timeout frequency to enable tuning.
  6. **L90:** Consider polyfill or fallback for AbortController on older platforms to ensure consistent behavior.

---

## `src/utils/startupScheduler.ts` (Lines 1–168 of 168)

- **Purpose:** Schedules non-blocking post-paint and idle background work so startup warmups, chart WebView prewarming, and deferred module imports never freeze the UI thread or compete with touch animations. Provides `scheduleAfterFirstFrame()` for post-frame execution and `scheduleIdleWork()` for shared FIFO idle queue execution with visual frame yielding between jobs.

- **Why We Use It:** Mobile app responsiveness requires careful scheduling of background work. This scheduler ensures module preloading and cache warming happen during idle periods without blocking user interactions. The shared FIFO queue prevents multiple mounted screens from competing for resources in the same frame, improving overall app smoothness.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L17:** File header documentation explaining the scheduler's role in preventing UI thread blocking and competition between touch animations and background work. Describes two scheduling functions: `scheduleAfterFirstFrame()` and `scheduleIdleWork()`.
  - **L20:** Imports `scheduleAfterVisualFrame` from `./afterVisualFrame` for bounded fallback timer recovery.
  - **L23–L26:** Defines `IdleDeadline` type shape matching `requestIdleCallback` listener parameter: `didTimeout` boolean and `timeRemaining()` function.
  - **L29:** Defines `IdleCallbackHandle` type as number returned by `requestIdleCallback`.
  - **L32–L38:** Defines `IdleCapableGlobal` type extending `globalThis` with optional `requestIdleCallback` and `cancelIdleCallback` methods for runtime detection.
  - **L41:** Defines `ScheduledWork` type as synchronous or asynchronous callback returning `void | Promise<void>`.
  - **L44–L56:** `runWork()` helper safely executes work and logs any synchronous throw or async Promise rejection to console.error with `[StartupScheduler]` prefix.
  - **L59–L61:** `scheduleAfterFirstFrame()` schedules work to run right after next visual frame paints, wrapping `scheduleAfterVisualFrame()` with error catching.
  - **L65:** `readyIdleWork` Map<symbol, { work, deadline }> stores queued idle jobs with unique symbol keys and deadline timestamps.
  - **L68:** `cancelIdleTurn` stores cancellation function for currently armed idle callback or visual frame turn.
  - **L71:** `scheduledIdleDeadline` tracks earliest deadline (epoch ms) among all queued jobs.
  - **L74–L113:** `scheduleIdleTurn()` arms next idle turn via `requestIdleCallback` + fallback timer or `scheduleAfterFirstFrame`. Complex logic:
    - **L75:** Returns early if no queued work.
    - **L76–L83:** Fallback path when `requestIdleCallback` unsupported: uses `scheduleAfterFirstFrame()` instead, prevents duplicate scheduling.
    - **L86–L87:** Finds earliest deadline across all queued jobs using `forEach` and `Math.min`.
    - **L90–L92:** Keeps existing idle turn if already scheduled to fire at or before deadline, otherwise cancels and reschedules.
    - **L93–L94:** Calculates timeout as `Math.max(1, deadline - Date.now())` to ensure positive timeout.
    - **L95–L96:** Tracks `finished` flag and `idleHandle` for cleanup.
    - **L98–L103:** Pairs `requestIdleCallback` with hard `setTimeout` fallback in case native idle callbacks stall. `cancel()` function sets finished flag, clears timer, and cancels idle callback.
    - **L105–L109:** `run()` function checks finished flag, calls cancel, then executes `runIdleTurn()`.
    - **L111–L112:** Stores cancel function as `cancelIdleTurn` and requests idle callback with timeout.
  - **L116–L124:** `runIdleTurn()` pops and runs single job from `readyIdleWork`, then schedules next idle turn if more remain. Gets first entry from Map, extracts key and job, deletes from Map, runs work, schedules next turn.
  - **L127–L167:** `scheduleIdleWork()` queues work to run during idle slice after optional `delayMs` (bounded by `timeoutMs`). Returns cancellation function:
    - **L131:** Defaults `delayMs = 0` and `timeoutMs = 1500`.
    - **L132–L134:** Creates unique symbol key, `cancelled` flag, and `delayHandle` for timeout management.
    - **L137–L145:** `request()` function enqueues job into `readyIdleWork` once initial `delayMs` elapsed, checks cancellation, sets deadline as `Date.now() + Math.max(1, timeoutMs)`, schedules idle turn.
    - **L147–L151:** If `delayMs > 0`, uses `setTimeout` for delayed request; otherwise calls request immediately.
    - **L154–L166:** Returns cancellation function that sets cancelled flag, clears delay handle, deletes job from Map, and cancels idle turn if queue becomes empty.
  - **L167–L168:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (pure scheduling utility).

- **Strengths:**
  - **L44–L56:** Robust error handling with console logging prevents silent failures in scheduled work.
  - **L65:** Symbol keys prevent key collisions in shared FIFO queue.
  - **L79–L83:** Graceful fallback to `scheduleAfterFirstFrame()` when `requestIdleCallback` unsupported.
  - **L86–L87:** Earliest deadline calculation ensures urgent jobs run first.
  - **L98–L103:** Dual fallback (requestIdleCallback + setTimeout) prevents stalls from native callback issues.
  - **L116–L124:** Single job per idle turn prevents resource hogging and UI blocking.
  - **L154–L166:** Clean cancellation pattern removes jobs and disarms idle turn when queue empty.

- **Issues, Bugs & Risks:**
  - **L87:** `forEach` iteration over Map may have performance overhead for large queues — consider using `Array.from()` or iterator approach.
  - **L90:** Complex conditional logic (`if (cancelIdleTurn && deadline >= scheduledIdleDeadline) return;`) may be difficult to reason about and debug.
  - **L93:** `Math.max(1, deadline - Date.now())` may produce very small timeouts (< 1ms) if deadline calculation is off, causing immediate firing.
  - **L118:** `readyIdleWork.entries().next().value` assumes Map iteration order — JavaScript Map iteration order is insertion order, which may not match priority order.
  - **L143:** Deadline calculation `Date.now() + Math.max(1, timeoutMs)` may cause jobs to be scheduled too far in future if timeoutMs is large.
  - **L162–L165:** Cancelling idle turn when queue empty may cause race condition if new job added immediately after.

- **Recommended Changes & Improvements:**
  1. **L87:** Use `Array.from(readyIdleWork.values()).reduce()` for better performance with large queues.
  2. **L90:** Add inline comment explaining the conditional logic purpose and edge cases.
  3. **L118:** Document that Map iteration order is insertion order, not priority order, and consider using priority queue if needed.
  4. **L143:** Add validation to ensure deadline is reasonable (e.g., max 5000ms) to prevent extreme scheduling.
  5. **General:** Add metrics for queue size, average wait time, and cancellation rate to monitor scheduler effectiveness.
  6. **L154–L166:** Add protection against race conditions when cancelling and immediately adding new jobs.

---

## `src/utils/startupWorkGate.ts` (Lines 1–93 of 93)

- **Purpose:** Provides shared reactive gate (`isStartupBackgroundWorkAllowed` and `subscribeStartupBackgroundWork`) that tells background warmup queues whether background prewarming is currently allowed to run. Background prewarming is allowed only when app is in foreground, user is not on authentication flow screen, and verified broker context exists.

- **Why We Use It:** Indirectly protects UI responsiveness on Login/Register screens by pausing background module and route prewarming while authentication is active. Prevents resource competition between auth flows and background prewarming, ensuring smooth user experience during critical authentication screens.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L21:** File header documentation explaining the reactive gate's purpose, three conditions for allowing background work (foreground app state, non-auth screen, verified broker context), and UI impact on Login/Register screen responsiveness.
  - **L24:** Imports `AppState`, `Platform`, and `AppStateStatus` from React Native for foreground/background transition observation.
  - **L27:** Imports `getAuthFlowState` and `subscribeAuthFlow` from auth flow state module to pause background work during login/registration.
  - **L30:** Imports `getPublicBrokerContext` and `subscribePublicBrokerContext` from broker context module to check for verified broker.
  - **L33:** Imports pure predicate `allowsStartupBackgroundWork` from `startupWorkQueue` that combines AppState, auth screen, and verified broker status.
  - **L36:** `listeners` Set<() => void> stores registered subscriber callbacks listening for changes in `isStartupBackgroundWorkAllowed()`.
  - **L39:** `observedAppState` caches AppState updated by shared native listener while at least one subscriber is active.
  - **L42:** `disconnect` teardown closure removes shared AppState, auth flow, and broker context subscriptions.
  - **L45:** `lastAllowed` stores last computed boolean value so subscribers only fire on edge changes.
  - **L48–L52:** `isStartupBackgroundWorkAllowed()` returns true if background prewarming currently allowed, uses cached AppState if listeners exist, checks auth flow screen and broker context.
  - **L55–L80:** `subscribeStartupBackgroundWork(listener)` function lazily attaches shared native/store subscriptions when first listener subscribes:
    - **L57–L59:** Checks if first listener (listeners.size === 0), initializes observedAppState and lastAllowed.
    - **L60–L65:** Defines `notify()` function that checks if allowed state changed, updates lastAllowed, and notifies all listeners.
    - **L67–L71:** AppState change listener updates observedAppState and calls notify, but ignores iOS 'inactive' state (line 68).
    - **L73–L74:** Subscribes to auth flow and broker context changes with notify callbacks.
    - **L75–L79:** Defines disconnect closure that removes all subscriptions (appSubscription.remove(), unsubscribeAuth(), unsubscribeContext()).
  - **L82:** Adds listener to listeners Set.
  - **L85–L91:** Returns unsubscribe function that removes listener from Set and tears down shared subscriptions when last listener leaves (listeners.size === 0).
  - **L92–L93:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (reactive gate utility).

- **Strengths:**
  - **L36:** Set-based listener management prevents duplicate subscriptions.
  - **L45:** Edge-change detection (lastAllowed) prevents unnecessary notifications when state unchanged.
  - **L57–L59:** Lazy subscription attachment reduces overhead when no listeners active.
  - **L68:** iOS-specific 'inactive' state filtering prevents unnecessary notifications during iOS app switching.
  - **L75–L79:** Clean teardown pattern removes all subscriptions when last listener unsubscribes.
  - **L85–L91:** Proper cleanup prevents memory leaks and dangling listeners.

- **Issues, Bugs & Risks:**
  - **L49:** Complex ternary `listeners.size > 0 ? observedAppState : AppState.currentState` may cause confusion about when cached vs live state is used.
  - **L68:** iOS 'inactive' state filtering may be incorrect — should verify this is the desired behavior for all iOS use cases.
  - **L62:** `if (allowed === lastAllowed) return;` prevents notifications when state unchanged, but may miss intermediate state changes if multiple rapid transitions occur.
  - **L73–L74:** Subscription to auth flow and broker context may trigger notify multiple times if multiple state changes occur simultaneously.
  - **L87–L90:** Teardown only happens when listeners.size === 0, but may leave subscriptions active if listeners added/removed rapidly.

- **Recommended Changes & Improvements:**
  1. **L49:** Add inline comment explaining the caching strategy and when observedAppState vs AppState.currentState is used.
  2. **L68:** Document the rationale for ignoring iOS 'inactive' state and verify this matches iOS app lifecycle expectations.
  3. **L62:** Consider using requestAnimationFrame or microtask batching to prevent multiple rapid notifications.
  4. **L73–L74:** Add debouncing or batching for auth flow and broker context notifications to prevent redundant updates.
  5. **General:** Add logging for subscription lifecycle (subscribe/unsubscribe) to aid debugging of listener management issues.
  6. **L87–L90:** Add protection against race conditions during rapid listener add/remove operations.

---

## `src/utils/startupWorkQueue.ts` (Lines 1–104 of 104)

- **Purpose:** Implements pausable, generation-guarded sequential work queue (`createStartupWorkQueue`) and eligibility check (`allowsStartupBackgroundWork`) used to preload heavy JS route modules in background after startup. Runs at most ONE task per scheduled idle turn, immediately cancels pending turns if user enters auth flow or backgrounds app, and resumes from nextIndex when eligible again without repeating already-finished tasks.

- **Why We Use It:** Indirectly keeps screen transitions fast while preventing background module imports from competing with active UI interactions. The generation guard prevents stale callbacks from executing after queue state changes, ensuring reliable pause/resume behavior during authentication flows and app lifecycle transitions.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L19:** File header documentation explaining the queue's purpose: pausable, generation-guarded sequential work for preloading heavy JS route modules. Describes key features: one task per idle turn, immediate cancellation on auth flow/background, resume from nextIndex without repeating finished tasks.
  - **L22–L28:** `allowsStartupBackgroundWork()` pure predicate returns true when app is active/foreground, outside auth screens, and has verified broker. Checks: `hasVerifiedBroker && (appState === null || appState === 'active') && (authScreen === 'guest' || authScreen === 'ready')`.
  - **L31:** Defines `StartupWork` type as synchronous or asynchronous task function returning `void | Promise<unknown>`.
  - **L34–L39:** `createStartupWorkQueue()` factory function accepts config: `tasks` (readonly StartupWork array), `canRun()` eligibility check, `schedule()` scheduler function, optional `onError` error handler.
  - **L41:** `nextIndex` tracks index of next unfinished task in tasks array.
  - **L44:** `active` flag indicates whether queue consumer has activated the queue.
  - **L47:** `running` flag indicates whether task is currently executing asynchronously.
  - **L50:** `generation` monotonically increasing counter invalidates stale scheduled callbacks.
  - **L53:** `cancelScheduled` stores cancel callback for currently scheduled idle turn, if any.
  - **L56–L60:** `cancel()` function increments generation and cancels currently scheduled idle callback, nullifies cancelScheduled.
  - **L63–L92:** `refresh()` function re-evaluates queue eligibility and schedules tasks[nextIndex] if active, allowed, and idle:
    - **L64–L67:** Returns early if not active or canRun() returns false, calls cancel() to invalidate stale callbacks.
    - **L69:** Returns early if running, cancelScheduled exists, or nextIndex >= tasks.length (all tasks done).
    - **L70:** Increments generation and stores scheduledGeneration for stale callback detection.
    - **L71–L91:** Schedules callback via schedule() function with nextIndex parameter:
      - **L73:** Ignores callback if scheduledGeneration !== generation (stale callback detection).
      - **L74–L75:** Nullifies cancelScheduled, checks active and canRun() again.
      - **L76:** Sets running = true to indicate task executing.
      - **L77–L88:** Defines async `run()` function:
        - **L79:** Awaits tasks[nextIndex]() execution.
        - **L80–L82:** Catches errors and calls onError handler.
        - **L84–L87:** Finally block advances nextIndex, sets running = false, calls refresh() to schedule next task.
      - **L90:** Calls run() without await (fire-and-forget).
    - **L91:** Passes nextIndex to schedule function.
  - **L94–L102:** Returns object with `refresh` method and `setActive(value)` method that activates/pauses queue and triggers refresh().
  - **L103–L104:** End of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (queue utility).

- **Strengths:**
  - **L22–L28:** Pure predicate function is testable and reusable across different contexts.
  - **L50:** Generation counter prevents stale callback execution after state changes.
  - **L69:** Multiple early return conditions prevent unnecessary scheduling.
  - **L73:** Generation check prevents stale callbacks from executing.
  - **L80–L82:** Error handling with onError callback prevents silent failures.
  - **L84–L87:** Finally block ensures nextIndex advances and refresh() called even on errors.
  - **L98–L101:** setActive() method provides clean pause/resume interface.

- **Issues, Bugs & Risks:**
  - **L70:** `const scheduledGeneration = ++generation;` increments generation every refresh, may cause excessive generation increments if refresh called frequently.
  - **L73:** Stale callback detection relies on generation comparison, but generation may increment rapidly during frequent refresh calls.
  - **L76:** `running = true` set before run() executes, may cause race condition if refresh() called while run() executing.
  - **L84–L87:** Finally block advances nextIndex and calls refresh(), but may cause infinite loop if errors occur repeatedly.
  - **L90:** `void run();` fire-and-forget pattern may cause unhandled promise rejections if run() throws.
  - **L79:** `await tasks[nextIndex]()` may hang indefinitely if task never resolves, blocking queue progress.

- **Recommended Changes & Improvements:**
  1. **L70:** Consider batching generation increments or using throttling to prevent excessive increments during frequent refresh calls.
  2. **L76:** Add protection against race conditions when refresh() called while run() executing (e.g., check running flag before scheduling).
  3. **L84–L87:** Add maximum retry limit or circuit breaker pattern to prevent infinite loops from repeated errors.
  4. **L90:** Add error boundary or promise chain handling to prevent unhandled promise rejections.
  5. **L79:** Add timeout protection for task execution to prevent indefinite hangs.
  6. **General:** Add metrics for queue performance, error rates, and generation increments to monitor queue health.
  7. **L98–L101:** Add validation to ensure setActive() doesn't cause unexpected state transitions.

---

## Summary of Critical Findings Across All Files

### Critical Issues Requiring Immediate Attention:

1. **File Corruption (startupIoCache.ts):** Lines 51, 78, and other sections appear truncated or corrupted. This is a critical issue that may indicate file extraction problems or source code corruption. **Recommendation:** Obtain complete, uncorrupted source file for accurate analysis.

2. **Hardcoded Values (startupIoPrewarm.ts):** Lines 38-39 hardcode URL `http://127.0.0.1:18404` and timeout `450ms` without configuration flexibility. **Recommendation:** Extract to configuration constants or environment variables.

3. **Race Conditions (startupWorkQueue.ts):** Lines 76, 84-87, 90 have potential race conditions with generation increments, running flag, and fire-and-forget patterns. **Recommendation:** Add protection against rapid state changes and error handling.

4. **Memory Leak Risks (startupWorkGate.ts):** Lines 87-90 may leave subscriptions active during rapid listener add/remove operations. **Recommendation:** Add race condition protection.

### Engineering Strengths:

1. **Zero-Dependency Design (startupIoCache.ts):** Enables pure Node unit testing without React Native dependencies.
2. **Multi-Layer Validation (startupIoPrewarm.ts):** Triple validation (response.ok, invalidation check, object type) ensures data integrity.
3. **Generation Guard Pattern (startupWorkQueue.ts):** Prevents stale callback execution after state changes.
4. **Lazy Subscription Management (startupWorkGate.ts):** Reduces overhead when no listeners active.
5. **Clean Cancellation Patterns (All files):** Proper cleanup prevents memory leaks and dangling resources.

### Performance Considerations:

1. **Timeout Tuning:** 450ms timeout in startupIoPrewarm.ts may be too aggressive on slow devices.
2. **Queue Performance:** Map iteration in startupScheduler.ts may have performance overhead for large queues.
3. **Generation Increments:** Frequent generation increments may cause performance overhead in startupWorkQueue.ts.

### Recommendations for Production Readiness:

1. **Add Comprehensive Logging:** All files lack debug logging for troubleshooting production issues.
2. **Add Metrics Collection:** Track cache hit rates, queue performance, error rates, and generation increments.
3. **Add Configuration Flexibility:** Extract hardcoded values to configuration constants or environment variables.
4. **Add Race Condition Protection:** Implement protection against rapid state changes and concurrent operations.
5. **Add Error Boundaries:** Implement proper error handling and circuit breaker patterns to prevent infinite loops.
6. **Add Validation:** Validate all input data, especially in startupIoPrewarm.ts response parsing.
7. **Add Documentation:** Document complex logic, edge cases, and usage patterns for future maintainers.


---
<!-- chunk:m09-c049 in=8611 out=3031 verified=true -->

## `src/utils/symbolDescription.ts` (Lines 1–189 of 189)
- **Purpose:** This file generates clean, human-readable instrument descriptions for trading symbols across the application's various screens (Quotes, Chart, Order Ticket, Symbol Specification). It maps backend-provided descriptions or falls back to hardcoded lookup tables for currencies, metals, and commodities to resolve display strings for users.
- **Why We Use It:** It is essential for creating a user-friendly interface where raw ticker symbols like `EURUSD` or `XAUUSD` are translated into easily readable names like `Euro vs US Dollar` or `Gold vs US Dollar`. The fallback logic ensures that even if backend descriptions are missing or redundant, the UI remains informative and consistent.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L20:** Defines the file's purpose, explaining how it normalizes symbol tickers into human-readable descriptions for the UI and handles fallback scenarios.
  - **L22–L59:** Defines the `ASSET_NAMES` lookup table, mapping 3-4 letter currency/metal/crypto codes (e.g., `USD`, `BTC`, `XAU`) to their full names.
  - **L61–L80:** Defines the `EXACT_SYMBOL_NAMES` lookup table for specific commodities and indices (e.g., `COFFEE`, `GER40`, `US30-F`), including their `-F` (Futures) variants.
  - **L82–L85:** Defines `getFallbackSymbolDescription`, normalizing the input symbol and returning early if the input is empty.
  - **L87–L89:** Checks for an exact match in `EXACT_SYMBOL_NAMES` and returns the mapped name if found.
  - **L91–L98:** Detects and strips derivative suffixes like `-F` or `-PERP` using regex, mapping them to ` Futures` or ` Perpetual` strings.
  - **L100–L102:** Strips the detected suffix from the normalized ticker to isolate the root symbol for further processing.
  - **L104–L108:** Strips broker-specific suffixes (like `.pro` or `_m`) and handles micro lots (`M` suffix) by removing the `M`.
  - **L110–L114:** Normalizes aliases (e.g., `EUROUSD` to `EURUSD`) and removes delimiters like `/` or `-` to create a unified root string.
  - **L116–L118:** Checks if the stripped root matches `EXACT_SYMBOL_NAMES` and appends the derivative suffix if necessary.
  - **L120–L128:** Attempts to split the root into 3-4 letter base and quote codes (e.g., `EURUSD` into `EUR` and `USD`) and maps them using `ASSET_NAMES`.
  - **L130:** Returns an empty string if no valid description can be generated.
  - **L133–L135:** Defines `compactAlphanumeric`, a helper to remove non-alphanumeric characters and convert strings to uppercase for loose comparisons.
  - **L137–L140:** Defines `isTickerOnlyDescription`, returning true if the candidate description is empty or matches the ticker.
  - **L142–L143:** Compares the uppercased candidate to the normalized symbol to detect simple repetitions.
  - **L145–L147:** Uses `compactAlphanumeric` to handle cases where the candidate matches the compacted symbol.
  - **L149–L154:** Handles broker roots (stripping suffixes) and checks if the candidate matches the broker root in compact form.
  - **L156–L162:** Checks if the candidate matches a specific pattern (e.g., `EUR/USD`) and verifies if a rich fallback exists.
  - **L164:** Returns false if the candidate is not a ticker-only description.
  - **L167–L170:** Defines `normalizeSymbolDescriptionText`, rejecting ticker-only strings and normalizing ` / ` to ` vs `.
  - **L172–L175:** Uses regex to detect and replace ` / ` with ` vs ` for consistent UI styling.
  - **L177:** Returns the trimmed candidate if it doesn't match specific replacement patterns.
  - **L180–L188:** Defines `resolveSymbolDescription`, which attempts to use the backend's explicit description first, then falls back to `getFallbackSymbolDescription`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **L22-L80:** Comprehensive lookup tables cover major currencies, metals, and common indices/commodities used in trading.
  - **L104-L108:** Robust handling of broker-specific suffixes and micro lot notation ensures accurate parsing.
  - **L156-L162:** Intelligent detection of "rich" fallbacks prevents redundant descriptions in the UI.
- **Issues, Bugs & Risks:**
  - **L110-L114:** The regex for normalizing `EUROUSD` might be brittle if new aliases are introduced without updating the code.
- **Recommended Changes & Improvements:**
  - **L110-L114:** Consider making the alias mapping more extensible or using a configuration object instead of hardcoded replacements.

## `src/utils/tradeIntent.ts` (Lines 1–53 of 53)
- **Purpose:** Records monotonic timestamps for Buy/Sell button taps to measure end-to-end latency in order placement, ensuring telemetry accuracy without mutating UI state.
- **Why We Use It:** This utility is crucial for performance monitoring, allowing the application to measure the true latency from user interaction to order execution, which is vital for trading terminal responsiveness analysis.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L14:** File header explaining the purpose of recording monotonic timestamps for UI button taps and how it connects to order placement logic.
  - **L16–L17:** Imports `getApiLatencyNow` to capture high-resolution monotonic clock readings.
  - **L19–L23:** Documentation block explaining the role of `markTradeIntent` in capturing tap timestamps and `takeTradeIntentStartedAt` for consuming them.
  - **L25–L26:** Defines `TRADE_INTENT_MAX_AGE_MS` (10 seconds) to filter out stale timestamps from aborted operations.
  - **L28–L29:** Declares a module-scoped variable `pendingIntentAtMs` to hold the most recent unclaimed tap timestamp.
  - **L31–L35:** Implements `markTradeIntent` to capture the current monotonic clock reading in `pendingIntentAtMs`.
  - **L37–L40:** Implements `takeTradeIntentStartedAt` to read and clear the pending timestamp, using a fallback if needed.
  - **L42–L43:** Clears `pendingIntentAtMs` immediately to prevent reuse by subsequent orders.
  - **L45–L48:** Checks if the recorded timestamp is null, in the future, or older than the max age, returning the fallback if true.
  - **L50–L51:** Returns the fresh user tap timestamp if valid.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **L28-L29:** Module-scoped state management ensures that only one tap timestamp exists at a time, preventing race conditions.
  - **L42-L43:** Immediate clearing of the timestamp prevents accidental reuse in subsequent operations.
- **Issues, Bugs & Risks:**
  - **L46-L48:** The logic for checking staleness might need adjustment if the clock skew or network latency is higher than expected.
- **Recommended Changes & Improvements:**
  - **L46-L48:** Add logging or metrics to track how often stale timestamps are discarded to tune the max age threshold.

## `src/utils/tradeVolume.ts` (Lines 1–194 of 194)
- **Purpose:** Provides lot-size (trade volume) bounds resolution, validation, stepping, and formatting for trading forms, ensuring inputs are within allowed ranges and correctly formatted.
- **Why We Use It:** Essential for validating user input in trading forms, preventing invalid trade volumes that could lead to execution errors or financial loss. It handles backend-provided bounds and provides fallbacks.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L20:** File header describing the utility's role in volume bounds resolution, validation, and UI formatting for trading forms.
  - **L22–L32:** Defines `TradeVolumeBounds` type with optional min, max, and step volume fields.
  - **L34–L35:** Defines default trade volume (0.01) as a fallback.
  - **L37–L38:** Defines fallback maximum volume (100) when bounds are missing.
  - **L40–L41:** Defines fallback step volume (0.01) when bounds are missing.
  - **L43–L60:** Defines `toFiniteNumber` to safely convert values to finite numbers, handling strings and nulls.
  - **L62–L74:** Defines `countDecimals` to count decimal places in a number string representation.
  - **L76–L79:** Defines `roundToDecimals` to round numbers to a specified decimal precision, clamping between 0 and 6.
  - **L81–L105:** Implements `resolveTradeVolumeBounds` to parse and resolve min, max, step, and decimal places from backend bounds, using fallbacks.
  - **L107–L131:** Implements `normalizeTradeVolume` to clamp values within bounds and snap to nearest valid steps.
  - **L133–L158:** Implements `isValidTradeVolume` to check if a value is within bounds and a valid multiple of the step.
  - **L160–L167:** Implements `incrementTradeVolume` to add/subtract steps for UI stepper buttons.
  - **L169–L176:** Implements `formatTradeVolume` to format values into fixed-decimal strings for display.
  - **L178–L193:** Implements `sanitizeTradeVolumeDraft` to strip non-digits and collapse extra dots in user input.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **L81-L105:** Robust bounds resolution logic handles missing or invalid backend data gracefully.
  - **L133-L158:** Detailed validation logic ensures that only valid trade volumes are accepted.
- **Issues, Bugs & Risks:**
  - **L178-L193:** The sanitization logic might not handle all edge cases (e.g., negative numbers, multiple dots) without additional testing.
- **Recommended Changes & Improvements:**
  - **L178-L193:** Add more comprehensive tests for edge cases in input sanitization.

## `src/utils/winRate.ts` (Lines 1–70 of 70)
- **Purpose:** Calculates win-rate percentages from trade counts or P/L values, excluding breakeven trades, for analytics display.
- **Why We Use It:** Provides accurate win-rate metrics for traders to analyze their performance, excluding breakeven trades which don't contribute to the win/loss ratio.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–L13:** File header explaining the purpose of calculating win-rate percentages from trade counts or P/L values.
  - **L15–L22:** Defines `calculateWinRatePercentFromCounts` to compute win rate from wins and losses.
  - **L23–L27:** Sanitizes wins and losses inputs to ensure they are non-negative integers.
  - **L29–L31:** Calculates decisive trades (wins + losses), excluding breakeven trades.
  - **L33–L36:** Handles division by zero when there are no decisive trades.
  - **L38–L39:** Returns the win rate as a rounded percentage.
  - **L42–L45:** Defines `calculateWinRatePercentFromPnl` to compute win rate from an array of P/L values.
  - **L47–L50:** Initializes counters for wins and losses.
  - **L51–L65:** Iterates through P/L values, classifying them as wins, losses, or breakeven.
  - **L67–L68:** Delegates to `calculateWinRatePercentFromCounts` to compute the final percentage.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **L29-L31:** Clear logic for excluding breakeven trades ensures accurate win-rate calculation.
  - **L67-L68:** Reuses existing logic to calculate win rate from P/L values, maintaining consistency.
- **Issues, Bugs & Risks:**
  - **L51-L65:** The iteration logic might need optimization for large datasets.
- **Recommended Changes & Improvements:**
  - **L51-L65:** Consider using `reduce` or `filter` for better performance with large datasets.
