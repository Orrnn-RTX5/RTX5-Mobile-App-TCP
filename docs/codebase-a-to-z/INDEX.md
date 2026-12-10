# RTX5-Mobile-App-TCP — A-to-Z Line-by-Line Codebase & Backend Research Reference

> Updated: `2026-12-08T12:46:05.397Z` | Model: `Qwen/Qwen4-35B-A3B-FP8` (100x parallel async Qwen 4 pool) | Zero code edits

## Live Progress & Token Ledger

- **Cumulative Tokens Used:** `8,563,015` / `25,000,000` (34.25%) — Input: `5,273,974`, Output: `3,289,041`
- **Completed Chunks:** `663` / `2311` (Failed: `0`)
- **Throughput:** `2,620` tokens/min (target concurrency: `8`)
- **Line-Coverage Proof:** Manifest verified `0` line gaps across all `4,603` registered files (`1,544,496` lines).

## Phase 1 — Mobile App Production Codebase (`100%` line-by-line)

| ID | Document | Module | Files | Lines | Chunks | Tokens | Status |
|---|---|---|---:|---:|---:|---:|---|
| `m01` | [01-root-and-config.md](./01-root-and-config.md) | Root Configuration, Expo Plugins, Config & Project Docs | 21 | 2,838 | 9/9 | 179,189 | DONE |
| `m02` | [02-scripts.md](./02-scripts.md) | Build, Dev, Verification & XPrem OTA Scripts (scripts/) | 35 | 7,661 | 16/16 | 212,522 | DONE |
| `m03` | [03-app-router.md](./03-app-router.md) | Expo Router Root Layout & Screen Routes (app/) | 59 | 11,180 | 20/20 | 297,009 | DONE |
| `m04` | [04-native-and-android.md](./04-native-and-android.md) | Embedded Go Binary TCP Bridge & Android Wiring (native/, android/app/src/) | 45 | 10,571 | 21/21 | 306,987 | DONE |
| `m05` | [05-src-api.md](./05-src-api.md) | API Transport, Broker Routing, Binary TCP Fast-Lane, Orders & WebSockets (src/api/) | 97 | 47,040 | 93/93 | 1,214,404 | DONE |
| `m06` | [06-src-market-and-services.md](./06-src-market-and-services.md) | Market Telemetry, Quote Health & Core Services (src/market/, src/services/) | 42 | 8,423 | 18/18 | 229,635 | DONE |
| `m07` | [07-src-state-store-query.md](./07-src-state-store-query.md) | State Providers, Persistence Stores & TanStack Query (src/state/, src/store/, src/query/) | 71 | 21,511 | 41/41 | 554,444 | DONE |
| `m08` | [08-src-domain-and-types.md](./08-src-domain-and-types.md) | Trading Math, Candles/Renko Engine & Ambient Types (src/domain/, src/types/) | 59 | 17,610 | 37/37 | 452,982 | DONE |
| `m09` | [09-src-config-hooks-utils-i18n-dev.md](./09-src-config-hooks-utils-i18n-dev.md) | Runtime Config, Hooks, OTA Recovery/Utils, i18n & Dev Tools | 78 | 18,707 | 49/49 | 654,160 | DONE |
| `m10` | [10-src-ui-and-components.md](./10-src-ui-and-components.md) | Shared UI Design System, Liquid Glass Navigation & Startup Splash (src/ui/, src/components/) | 73 | 23,634 | 45/45 | 596,997 | DONE |
| `m11` | [11-feature-auth.md](./11-feature-auth.md) | Feature: Auth, Guest, Demo & Broker Onboarding (src/features/auth/) | 23 | 5,911 | 13/13 | 171,447 | DONE |
| `m12` | [12-feature-quotes.md](./12-feature-quotes.md) | Feature: Quotes, Watchlist, Symbol Details & Market Statistics (src/features/quotes/) | 35 | 19,049 | 36/36 | 487,225 | DONE |
| `m13` | [13-feature-trade.md](./13-feature-trade.md) | Feature: Trade Positions, Order Ticket & Bulk Operations (src/features/trade/) | 68 | 28,938 | 58/58 | 765,919 | DONE |
| `m14` | [14-feature-history-and-specification.md](./14-feature-history-and-specification.md) | Features: Trade History & Contract Specification (src/features/history/, specification/) | 19 | 11,266 | 21/21 | 281,874 | DONE |
| `m15` | [15-feature-settings.md](./15-feature-settings.md) | Feature: Settings, Accounts, Brokers, Journal & Economic Calendar (src/features/settings/) | 105 | 37,548 | 73/73 | 963,247 | DONE |
| `m16` | [16-feature-news-company-mail.md](./16-feature-news-company-mail.md) | Features: News, Company Info & Internal Mailbox (src/features/news/, company/, mail/) | 23 | 9,287 | 21/21 | 223,153 | DONE |
| `m17` | [17-feature-bar-replay.md](./17-feature-bar-replay.md) | Feature: Bar Replay Engine & Simulated Broker (src/features/bar-replay/) | 33 | 12,876 | 26/26 | 320,432 | DONE |
| `m18` | [18-feature-chart-modules.md](./18-feature-chart-modules.md) | Feature: Chart Submodules, Indicators, Overlays, Trade Controls & Radial Menus | 257 | 83,562 | 63/169 | 612,295 | 63/169 |
| `m19` | `19-feature-chart-screen-native.md` | Feature: ChartScreen.native.tsx Complete Line-by-Line Walkthrough | 1 | 20,923 | 0/34 | 0 | PENDING |
| `m20` | `20-feature-chart-webview-and-drawings.md` | Feature: ChartWebViewHtml.ts & enhancedDrawingToolsString.ts Line-by-Line | 2 | 24,499 | 0/41 | 0 | PENDING |

## Phase 2 — Backend Deep Research (URLs, Endpoints, TCP Protocol, Handlers, Services & Web Parity)

| ID | Document | Module | Files | Lines | Chunks | Tokens | Status |
|---|---|---|---:|---:|---:|---:|---|
| `m21` | [21-backend-tcp-access-and-protocol.md](./21-backend-tcp-access-and-protocol.md) | Backend Deep Research: Broker TCP Access Server (:4443), Contracts & Binary TCP Protocol | 52 | 26,213 | 3/36 | 39,094 | 3/36 |
| `m22` | `22-backend-gateway-core-ws-and-middleware.md` | Backend Deep Research: Broker Gateway Router, Middleware, Auth, WS Hub, PnL & Internal Core | 277 | 85,550 | 0/121 | 0 | PENDING |
| `m23` | `23-backend-gateway-rest-handlers.md` | Backend Deep Research: Broker Gateway REST Endpoint Handlers & Response Schemas | 501 | 223,865 | 0/299 | 0 | PENDING |
| `m24` | `24-backend-history-news-and-market-services.md` | Backend Deep Research: History Backend, News Backend, FIX Receiver & Risk/Bridge Services | 158 | 70,776 | 0/92 | 0 | PENDING |
| `m25` | `25-backend-superadmin-control-plane-and-hub.md` | Backend Deep Research: SuperAdmin Control Plane (superadmin.orrnn.com), TCP Hub (:9100), Candle Mirror & Market Bridge | 216 | 83,712 | 0/118 | 0 | PENDING |
| `m29` | `29-backend-bridge-risk-reports-and-shared-pkg.md` | Backend Deep Research (Extended): Bridge, Risk, Reports, Logging, License Agent & Shared Broker pkg/ | 1230 | 336,872 | 0/425 | 0 | PENDING |
| `m30` | `30-backend-superadmin-extended-and-db-schemas.md` | Backend Deep Research (Extended): SuperAdmin FIX Relay, License Server, Architecture Docs & Core SQL Migrations | 182 | 61,980 | 0/89 | 0 | PENDING |
| `m31` | `31-web-terminal-api-ws-tcp-parity-research.md` | Ecosystem Deep Research: Web/Desktop Terminal API, WS, Binary TCP & Store Parity vs Mobile App | 181 | 81,722 | 0/106 | 0 | PENDING |

## Phase 3 — Mobile App Test Suite (`100%` line-by-line)

| ID | Document | Module | Files | Lines | Chunks | Tokens | Status |
|---|---|---|---:|---:|---:|---:|---|
| `m26` | `26-tests-cross-module.md` | Test Suite A-to-Z: tests/, native/*_test.go & src/testFixtures/ | 73 | 20,605 | 0/27 | 0 | PENDING |
| `m27` | `27-tests-src-core.md` | Test Suite A-to-Z: src/ Core Tests (api, market, services, state, query, domain, config, hooks, utils, ui) | 290 | 63,342 | 0/77 | 0 | PENDING |
| `m28` | `28-tests-src-features.md` | Test Suite A-to-Z: src/features/ Tests | 297 | 66,825 | 0/80 | 0 | PENDING |

## Phase 4 — Cross-Cutting Deep Research & Master Synthesis Reports

- `00-MASTER-EXECUTIVE-AUDIT.md` — Executive Architecture & End-to-End System Map (PENDING — runs after Phases 1–3)
- `32-BACKEND-URLS-ENDPOINTS-RESPONSES-CATALOG.md` — Exhaustive Backend URLs, REST/WS Endpoints, Binary TCP Opcodes & Response Schemas (PENDING — runs after Phases 1–3)
- `33-STRENGTHS-ISSUES-AND-IMPROVEMENT-ROADMAP.md` — Strengths, Critical/High/Medium Issues, Required Changes & Prioritized Improvement Roadmap (PENDING — runs after Phases 1–3)
- `34-SECURITY-LATENCY-RELIABILITY-AND-PARITY-DEEP-DIVE.md` — Deep Dive: Security, Session Isolation, Execution Latency, Chart/Memory Stability & Web Parity (PENDING — runs after Phases 1–3)
