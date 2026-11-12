# `src/services` — what this folder does

This folder holds the app's **"behind the scenes" work**: logging in and out,
loading the first data after login, keeping that data tied to the right
account, and the safety checks that run before any order is sent.

None of these files draws anything on screen. Screens call them.

Every code file starts with a header that explains it in plain English, and
the code inside has comments for each section and step. This page is the map
that shows how the files fit together.

---

## The big picture: what happens from app start to placing an order

```
App opens
  │
  ├─ startupWarmup.ts ............ starts downloading the broker list and icon fonts early
  │
  ├─ brokerSessionCoordinator.ts . RESTORE: brings back the login saved on the phone
  │     ├─ brokerSessionRestorePlan.ts ....... re-save old-format login data?
  │     └─ persistBrokerSessionAuthority.ts .. saves tokens + addresses together
  │
User logs in (or switches account)
  │
  ├─ brokerSessionCommitAuthorization.ts .. "ticket": only the newest login attempt may finish
  ├─ validatedLoginBrokerContext.ts ....... is the picked broker still the same?
  ├─ brokerSessionCoordinator.ts .......... LOG IN: clear old session, save new one, switch on
  │
First data load
  │
  ├─ bootstrapApp.ts .................. asks the server for 6 things at once
  │     ├─ bootstrapRequestCoordinator.ts .. two callers share one load
  │     ├─ bootstrapSnapshotRetry.ts ....... one retry for short network problems
  │     ├─ accountEnvironmentSession.ts .... is this a Demo or a Real account?
  │     ├─ tradeHistoryPrewarm.ts .......... shows saved history, refreshes it later
  │     └─ tradingAccess.ts ................ unlocks trading when the data is valid
  │
User places an order
  │
  ├─ tradingAccess.ts ..... is this session allowed to trade? fresh price?
  └─ tradingPolicy.ts ..... symbol, direction and volume rules
```

---

## The files, grouped by job

### 1. Login sessions (log in, restore, log out)

| File | What it does |
|---|---|
| `brokerSessionCoordinator.ts` | The control centre. The **only** place that logs in, restores, logs out or forces a logout. All of these wait in one queue, so they never run at the same time. |
| `brokerSessionCommitAuthorization.ts` | "Permission tickets" for login attempts. Only the newest ticket is valid, and each ticket works once. A slow answer for an old attempt can never replace a newer choice. |
| `persistBrokerSessionAuthority.ts` | Saves the login tokens and the server addresses to secure storage **at the same time**, and waits for both, even if one fails. |
| `brokerSessionRestorePlan.ts` | At app start, decides whether saved login data must be written again in today's format. |
| `validatedLoginBrokerContext.ts` | Checks that the broker the user picked is still the current pick and that every server address matches. |
| `guestSessionReadiness.ts` | Decides when a logged-out user may pick another broker the quick way. |
| `selectGuestBroker.ts` | Runs when the user picks a broker from the list. It never logs anyone out. |
| `foregroundSessionRecovery.ts` | When the app comes back on screen, or the network returns, it checks the login, restarts live connections and reloads data. It retries with growing waits. |

### 2. First data load after login

| File | What it does |
|---|---|
| `bootstrapApp.ts` | Asks the server for six things at once (who, account, open trades, orders, symbols, market status) and stores each answer as soon as it arrives. |
| `bootstrapRequestCoordinator.ts` | If a load for the same session is already running, a second caller joins it instead of starting new requests. |
| `bootstrapSnapshotRetry.ts` | Gives the four startup requests **one** retry for short-term problems (server error, timeout, no network). |
| `accountEnvironmentSession.ts` | Works out whether the account is Demo or Real and saves it, but only if the session is still the same. |
| `accountEnvironmentRefreshCore.ts` | Small helpers: a "latest request wins" tracker and a safe reader for the login number. |
| `tradeHistoryPrewarm.ts` | Shows the trade history saved on the phone at once, then downloads fresh history in the background. |
| `startupWarmup.ts` | Starts downloading the broker list and loading icon fonts before the rest of the app has loaded. |

### 3. Trading safety

| File | What it does |
|---|---|
| `tradingAccess.ts` | The safety gate. It unlocks trading after login and checks every order before it is sent: right session, not read-only, not expired, fresh price. |
| `tradingPolicy.ts` | The rules for one order on one symbol: is the symbol available, is this direction allowed, does the volume fit the min / max / step, is the account enabled. |

### 4. Other

| File | What it does |
|---|---|
| `orderLatencyTelemetry.ts` | Measures order speed for the Journal screen, kept separate per session. Mostly passes on tools from `state/orderLatencyTelemetry.ts`. |
| `sentry.ts` | Crash reporting, switched **off** in this build. Its functions exist but do nothing. |

---

## Words used everywhere in this folder

| Word | Meaning |
|---|---|
| **session** | One login to one account at one broker. |
| **broker** | The trading company and its servers. |
| **broker directory** | The official list of brokers and their server addresses. |
| **credentials / tokens** | The login keys (access token, refresh token, expiry time). |
| **manifest** | The saved record of which broker, account and server addresses a session uses. |
| **epoch** | A session counter that goes up on every login, logout or switch. Work from an older number is ignored. |
| **provenance / cache namespace** | Labels that say which session some data belongs to. |
| **stale** | Old: it belongs to an earlier session or an older request, so it is ignored. |
| **commit** | Actually save something, after all checks have passed. |
| **cache** | The app's memory of server answers. Screens read from it. |
| **bootstrap / hydration** | The first data load after login. |
| **fail closed** | When in doubt, log out instead of guessing. |
| **investor login** | A read-only login: it can look, but it cannot trade. |

---

## Tests

Each `something.test.ts` file tests the file with the same name. Files ending
in `Source.test.ts` are **text checks**: they don't run the code. They read
the file as plain text and check that certain exact lines exist (or don't
exist) and come in the right order. Because of this:

- When you edit a code file, keep its code lines the same unless you mean to
  change them, and run its tests afterwards.
- A comment can break a text check if it repeats a code line that the test
  searches for, or uses a word the test forbids. One example: the word
  "balance" must not appear anywhere in `accountEnvironmentSession.ts`.

Run one test file:

```
node ./scripts/run-tsx-cli.js --test src/services/tradingPolicy.test.ts
```

Run all tests in this folder:

```
node ./scripts/run-tsx-cli.js --test --test-force-exit src/services/*.test.ts
```
