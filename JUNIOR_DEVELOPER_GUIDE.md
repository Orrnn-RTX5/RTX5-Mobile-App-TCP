# Junior Developer Onboarding Guide — RTX5 Mobile App

Welcome to the **RTX5 Mobile App** (`rtx5-mobile-app-tcp`).
This guide is written for an engineer with **0 years of experience** — no prior trading, React Native, or networking background is assumed.

---

## 1. What This App Does (In Plain English)

RTX5 is a mobile trading terminal (similar to MetaTrader 5 / MT5) built with **React Native + Expo + TypeScript**.
Users can:
1. **Quotes tab** — Watch live Bid (sell) and Ask (buy) prices for symbols like `EURUSD`, `XAUUSD` (Gold), and `BTCUSD`.
2. **Chart tab** — View live candlestick charts, draw trend lines, add indicators, and tap **SELL / BUY** directly on the chart.
3. **Trade tab** — View their live balance, equity, margin, open trades (positions), and waiting orders (pending orders), and modify or close them.
4. **History tab** — Review past closed trades, deals, orders, and net profit/loss over any date range.
5. **Settings tab & Side Menu** — Manage multiple trading accounts, pick a broker server, toggle Dark/Light theme, change language, view the Economic Calendar and Journal, or report bugs.

---

## 2. How the Whole App Connects (Big Picture)

```text
┌──────────────────────────────────────────────────────────────────────────┐
│                     PHONE UI (React Native + Expo)                       │
│  app/ (routes)  ──▶  src/features/ (screens)  ──▶  src/ui/ (components)  │
└───────────────┬──────────────────────────────────────────┬───────────────┘
                │ reads & writes                           │ fetches & subscribes
                ▼                                          ▼
┌───────────────────────────────┐        ┌─────────────────────────────────┐
│  LOCAL APP STATE (src/state/) │        │  NETWORK & CACHE                │
│  • Zustand stores (fast in-   │        │  • src/query/ (TanStack Query)  │
│    memory state for live P/L, │        │  • src/api/ (REST HTTP calls)   │
│    open positions, UI flags)  │        │  • src/api/ws/ (WebSockets for  │
│  • AsyncStorage (preferences) │        │    live prices & trade events)  │
│  • SecureStore (encrypted     │        └─────────────────┬───────────────┘
│    tokens & saved passwords)  │                          │
└───────────────────────────────┘                          │ HTTP / WS to
                                                           │ 127.0.0.1:18404
                                                           ▼
                                         ┌─────────────────────────────────┐
                                         │  EMBEDDED GO BRIDGE (native/)   │
                                         │  Runs inside the app on the     │
                                         │  phone. Translates local HTTP & │
                                         │  WebSocket calls into encrypted │
                                         │  Binary TCP ("RTX\x05") to the  │
                                         │  broker server (:4443).         │
                                         └─────────────────────────────────┘
```

### Why Is There a Local Server at `127.0.0.1:18404`?
- `127.0.0.1` means **"this phone itself"** (loopback address — traffic never leaves the device on that hop).
- Inside the Android (`librtx5tcp.so`) and iOS (`librtx5tcp.a`) app binary, a small **Go program** (`native/rtx5-mobile-bridge/`) starts automatically when the app launches.
- The JavaScript code talks to `http://127.0.0.1:18404` and `ws://127.0.0.1:18404` using normal REST and WebSocket APIs.
- The Go bridge encrypts those requests (X25519 + AES-256-GCM) and sends them over a fast Binary TCP tunnel to the broker server. For ultra-fast trade execution, `src/api/binaryTcpOrderClient.ts` packs orders into compact 128-byte binary frames (`0x38` -> `0x39`) on a dedicated fast lane so orders never wait behind price ticks.

---

## 3. Folder-by-Folder Map

| Folder | What Lives Here | Good Starting Files |
| :--- | :--- | :--- |
| **`app/`** | Expo Router URL routes. Each file maps to a screen URL (e.g., `app/(tabs)/quotes.tsx` is `/quotes`). Most files are thin wrappers that render a screen from `src/features/`. | `app/_layout.tsx`, `app/(tabs)/_layout.tsx` |
| **`src/features/`** | The real screens & feature logic, grouped by area: `auth/`, `quotes/`, `chart/`, `trade/`, `history/`, `settings/`, `specification/`. | `QuotesScreen.tsx`, `TradeScreen.tsx`, `HistoryScreen.tsx`, `SettingsScreen.tsx` |
| **`src/ui/`** | Shared visual building blocks: theme color palettes (`theme/glass.ts`), reusable components (`ActionSheet`, `FastPressable`, `SidebarDrawer`, `TradePositionRow`), and fast tab navigation (`navigation/`). | `src/ui/theme/glass.ts`, `src/ui/components/FastPressable.tsx` |
| **`src/state/`** | Global in-memory & saved state built with **Zustand** (preferences, open positions, live balance/equity, active login session, saved accounts, UI modals). | `src/state/userPreferences/index.ts`, `src/state/positionsState.ts` |
| **`src/api/`** | Raw network calls to the backend: REST endpoints (`account.ts`, `orders/`, `positions/`, `broker.ts`) and WebSocket clients (`ws/BrokerRealtimeService.ts`, `ws/quotesSocket/`). | `src/api/apiClient.ts`, `src/api/ws/BrokerRealtimeService.ts` |
| **`src/query/`** | **TanStack React Query** hooks that wrap `src/api/` with caching, automatic retries, deduplication, and session isolation. Screens usually call hooks from `src/query/` instead of `src/api/` directly. | `src/query/account.ts`, `src/query/positions.ts`, `src/query/websocket.ts` |
| **`src/services/`** | Multi-step coordinators that tie state + API + sockets together: login/logout/account switching (`brokerSessionCoordinator.ts`), startup data loading (`bootstrapApp.ts`), foreground recovery. | `src/services/bootstrapApp.ts`, `src/services/brokerSessionCoordinator.ts` |
| **`src/domain/`** | Pure business logic & data shapes with no React UI: trading models, account classification (Demo vs Real), pending order math, and the full **Candle Engine** (`src/domain/candles/`). | `src/domain/tradingModels.ts`, `src/domain/candles/index.ts` |
| **`src/market/`** | Rules for checking whether live prices are fresh, valid, and safe to trade on (`quotePolicy.ts`, `quoteIntegrity.ts`, feed health banners). | `src/market/quotePolicy.ts` |
| **`src/i18n/`** | Multi-language translations (`t('Login')` -> user's selected language). | `src/i18n/useTranslation.ts` |
| **`src/utils/`** | Small shared helpers: money/price formatting, navigation guards, secret redaction (hiding passwords/tokens in logs), OTA update checks, startup scheduling. | `src/utils/format.ts`, `src/utils/navigation.ts` |
| **`native/`** | The Go Binary TCP bridge source (`rtx5-mobile-bridge/`) and compiled Android `.so` libraries (`jniLibs/`). You rarely need to touch this for UI work. | `native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/main.go` |
| **`tests/`** | Integration tests for the candle engine, chart WebView bridge, and startup scripts. Unit tests sit next to source files as `*.test.ts`. | `scripts/run-all-tests.js` |

---

## 4. Plain-English Glossary (Words You Will See Everywhere)

### A. Trading & Finance Terms

| Term | Plain-English Meaning |
| :--- | :--- |
| **Symbol / Instrument** | Something you can trade, like `EURUSD` (Euro vs US Dollar), `XAUUSD` (Gold), or `BTCUSD` (Bitcoin). |
| **Bid / Ask** | **Bid** = the price you get if you **SELL** right now. **Ask** = the price you pay if you **BUY** right now. Ask is normally slightly higher than Bid. |
| **Spread** | The gap between Ask and Bid (`Ask - Bid`). It is the built-in cost of entering a trade. |
| **Tick** | One single live price update pushed by the broker server (often many times per second). |
| **Quote** | The latest price snapshot for a symbol (Bid, Ask, timestamp, daily high/low, spread). |
| **Lot / Volume** | The size of a trade (for example `0.01` lots = micro lot, `1.00` lot = standard lot). |
| **Point / Pip** | The smallest price step a symbol can move (e.g., `0.00001` for 5-digit forex pairs). |
| **Candle / OHLC / OHLCV** | One bar on a price chart covering a time slice (e.g., 1 minute `M1`, 1 hour `H1`). **O**pen, **H**igh, **L**ow, **C**lose prices (plus **V**olume). |
| **Position** | An **open (active) trade** currently making or losing money as prices move. Identified by a **ticket** number (e.g., `#123456`). |
| **Market Order** | An instruction to **buy or sell immediately** at the current live price. |
| **Pending Order** | An instruction that **waits** until the price reaches a target level (`Buy Limit`, `Sell Limit`, `Buy Stop`, `Sell Stop`, `Stop Limit`). |
| **Deal** | A single completed execution record (when a trade opened, partially closed, or fully closed). |
| **SL / TP (Protection)** | **Stop Loss** (auto-close a losing trade to limit risk) and **Take Profit** (auto-close a winning trade to lock in profit). |
| **P/L or PnL** | **Profit / Loss**. *Floating P/L* = live unrealized profit/loss on open trades. *Realized P/L* = final locked-in profit/loss after closing. |
| **Balance / Equity** | **Balance** = settled cash in the account (ignores open trades). **Equity** = `Balance + Floating P/L + Credit`. |
| **Margin / Free Margin / Margin Level** | **Used Margin** = collateral locked up to keep open trades alive. **Free Margin** = `Equity - Used Margin` (available for new trades). **Margin Level** = `(Equity / Used Margin) × 100%`. |
| **Swap / Commission** | **Swap** = overnight interest fee/credit for holding a trade past market rollover. **Commission** = broker fee per trade. |
| **Close By** | Closing two opposite open positions on the same symbol (a BUY and a SELL) against each other to save spread. |
| **Demo vs Real Account** | **Demo** = practice account with virtual money. **Real** = live money account. |
| **Investor (Read-Only) Login** | A special view-only password that lets someone watch an account without being allowed to place, edit, or close trades. |

### B. Software Engineering & Architecture Terms Used in This App

| Term | Plain-English Meaning |
| :--- | :--- |
| **Zustand Store** | A lightweight global state box (e.g., `usePositionsState`, `useUserPreferences`). Any screen can subscribe to one small slice so only that screen re-renders when it changes. |
| **TanStack Query (React Query)** | A library (`src/query/`) that fetches data from the server, caches it in memory, avoids duplicate requests, and refreshes it cleanly. `staleTime` = how long cached data is treated as fresh; `gcTime` = how long unused cache stays in memory before cleanup. |
| **WebSocket (WS / WSS)** | A stay-open two-way connection to the server so the server can push live prices (`quotesWsService`) or trade updates (`BrokerRealtimeService`) immediately without the phone polling over and over. |
| **REST API** | Normal one-time HTTP requests (`GET`, `POST`, `PUT`, `DELETE`) used for snapshots, login, and actions. |
| **DTO (Data Transfer Object)** | The exact shape of JSON data sent to or received from the server (often `snake_case`, which mappers convert to `camelCase` for the UI). |
| **Session Epoch** | A counter (`1, 2, 3, ...`) that increments every time the user logs in, switches accounts, or logs out. If a slow network response returns from epoch `2` after the user already switched to epoch `3`, the app throws it away so old account data never leaks onto the new account's screen. |
| **Provenance / Owner Stamp** | A small identity tag (`brokerId + accountLogin + epoch + tokenVersion`) attached to async requests so we can check "does this response still belong to the currently logged-in account?" before saving it. |
| **Cache Namespace** | A unique string key per `(broker, account)` used to keep React Query and disk caches strictly separated between accounts. |
| **Reconcile / Reconciliation** | Asking the server's authoritative REST endpoint for the latest truth and fixing any local state that drifted (for example after a missed WebSocket event or an ambiguous edit). |
| **Optimistic Update** | Updating the UI immediately on tap (e.g., hiding a closed trade right away so the app feels instant), and rolling back if the server later rejects the request. |
| **Mutation Barrier** | A temporary shield while an edit (like changing SL/TP) is still traveling to the server, so a background refresh poll cannot overwrite the user's edit with stale data. |
| **Hydration** | Loading saved data from phone storage (`AsyncStorage` / `SecureStore`) or initial server snapshots into memory when the app boots. |
| **Fail-Closed** | Choosing the safest blocked behavior whenever something is uncertain or invalid (e.g., disable trading or log out rather than guessing). |
| **Idempotency / Client Order ID** | Attaching a unique ID (`order-<uuid>`) to every trade request so if a flaky network retries it, the broker will never accidentally open two identical trades. |
| **In-Flight** | A network request that has been sent and has not finished yet. |
| **Deduplicate / Coalesce** | Combining multiple identical or back-to-back triggers (like 50 ticks in one frame, or two simultaneous refreshes) into a single update/request. |
| **Debounce / Throttle** | **Debounce** = wait until activity pauses for `X ms` before running (e.g., saving to disk). **Throttle** = run at most once every `X ms`. |
| **Backoff & Jitter** | When reconnecting a dropped socket, wait longer after each failure (`1s -> 2s -> 4s -> ...`, called **backoff**) plus a small random offset (**jitter**) so thousands of phones don't hammer the server at the exact same millisecond. |
| **Canonical** | The single standard, normalized format used internally (e.g., uppercase trimmed symbol `'EURUSD'`). |
| **Monotonic** | A number or timestamp that only ever moves forward (never goes backward). |
| **Memoization (`React.memo`, `useMemo`, `useCallback`)** | Remembering a computed value, function, or rendered component so React skips unnecessary re-renders when inputs haven't changed. |
| **Retained Host / Launch Cover** | A screen or sheet kept pre-mounted (hidden at `opacity: 0`) at the root of the app (`app/_layout.tsx`) so tapping a button reveals it in ~1 frame instead of waiting for navigation to mount it from scratch. |
| **WebView Bridge** | The TradingView `lightweight-charts` chart runs inside an embedded browser view (`react-native-webview`). React Native sends ticks/commands in via `injectJavaScript(...)` and receives taps/drags back via `postMessage(...)`. |
| **Singleton** | A single shared instance of a service (e.g., `brokerApi`, `quotesWsService`) reused by the entire app. |
| **OTA Update** | Over-the-Air JavaScript update (`expo-updates` / Xprem) that ships JS/TS bug fixes to phones without rebuilding the Android `.apk`/`.aab` or iOS `.ipa`. |

---

## 5. Common Commands & Safety Rules for New Contributors

### Running the App
```powershell
# Run on a USB-connected Android phone with Expo Go
npm run start:android:usb

# Run on Wi-Fi (same network) or Tunnel (different networks)
npm run start:lan
npm start
```

### Checking Your Work Before Committing
```powershell
# Run TypeScript type check
npm run typecheck

# Run the full test suite (570 test files)
npm run test

# Run fast UI/interaction contract tests only
npm run test:interaction

# Verify your changes do not touch native files (required for OTA releases)
node ./scripts/ota/check-ota-safety.js --base HEAD
```

### Two Golden Rules in This Repo
1. **Watch out for Source-Contract Tests:** About 250 test files inspect `.ts`/`.tsx` files as plain text with regexes to guard critical latency, security, and lifecycle guarantees. Always run the matching `*.test.ts` file whenever you edit a screen or core service.
2. **Never commit secrets or edit native files casually:** Do not put tokens/passwords in code or public `EXPO_PUBLIC_*` variables. Editing `android/`, `ios/`, `app.json`, or `with*.js` changes the native Expo fingerprint and requires a full store binary build instead of an OTA update.
