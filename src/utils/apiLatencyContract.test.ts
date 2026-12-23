// ============================================================================
// FILE: src/utils/apiLatencyContract.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Static source-code contract test that verifies:
//   1. Every `.ts` and `.tsx` file in `src/api` and `src/domain/candles/api` uses
//      `timedFetch` or `apiClient` rather than calling raw `fetch(...)` or
//      `globalThis.fetch(...)`.
//   2. Key trade, auth, demo, broker, health, and candle endpoints attach
//      explicit latency telemetry labels and timeouts.
//   3. Expired broker sessions fail fast and invalidate stale tokens cleanly.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a repository source file as UTF-8 text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

const REGEX_PRECEDING_CHARS = new Set([
  '', '(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '^', '~', '+', '-', '*', '%', '<', '>', '\n',
]);
const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'await', 'yield', 'else', 'do', 'new',
]);

// Single-pass lexical stripper for JS/TS/TSX source text.
// Properly tokenizes string literals ('...', "...", `...` with `${...}` expressions),
// regex literals (/.../), line comments (//...), and block comments (/*...*/) so
// `//` inside URLs or regexes (e.g. `/^data:image\//i`) never truncates code, and
// string contents are stripped BEFORE comment/code scanning when `stripStrings: true`.
const stripSourceTrivia = (source: string, { stripStrings }: { stripStrings: boolean }): string => {
  let out = '';
  let i = 0;
  const len = source.length;
  let lastSigChar = '';
  let lastWord = '';
  const templateBraceStack: number[] = [];

  const updateSig = (ch: string) => {
    if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
      if (/[A-Za-z0-9_$]/.test(ch)) {
        lastWord = /[A-Za-z0-9_$]/.test(lastSigChar) ? lastWord + ch : ch;
      } else if (ch !== '\n') {
        lastWord = '';
      }
      if (ch !== '\n') {
        lastSigChar = ch;
      }
    }
  };

  const canStartRegex = (): boolean =>
    REGEX_PRECEDING_CHARS.has(lastSigChar) || REGEX_PRECEDING_KEYWORDS.has(lastWord);

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    // 1. Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }

    // 2. Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }

    // 3. Single- or double-quoted string literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        i += 1;
      }
      if (i < len) i += 1;
      out += stripStrings ? `${quote}${quote}` : source.slice(start, i);
      lastSigChar = quote;
      lastWord = '';
      continue;
    }

    // 4. Template literal (`...${expr}...`)
    if (ch === '`') {
      if (!stripStrings) out += '`';
      else out += '`';
      i += 1;
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          if (!stripStrings) out += source[i] + source[i + 1];
          i += 2;
          continue;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          out += '${';
          i += 2;
          templateBraceStack.push(0);
          lastSigChar = '{';
          lastWord = '';
          break;
        }
        if (source[i] === '`') {
          out += '`';
          i += 1;
          lastSigChar = '`';
          lastWord = '';
          break;
        }
        if (!stripStrings || source[i] === '\n') {
          out += source[i];
        }
        i += 1;
      }
      continue;
    }

    // 5. Closing `}` of a template expression `${ ... }` -> resume template literal tail
    if (templateBraceStack.length > 0) {
      if (ch === '{') {
        templateBraceStack[templateBraceStack.length - 1] += 1;
      } else if (ch === '}') {
        const depth = templateBraceStack[templateBraceStack.length - 1];
        if (depth === 0) {
          templateBraceStack.pop();
          out += '}';
          i += 1;
          while (i < len) {
            if (source[i] === '\\' && i + 1 < len) {
              if (!stripStrings) out += source[i] + source[i + 1];
              i += 2;
              continue;
            }
            if (source[i] === '$' && source[i + 1] === '{') {
              out += '${';
              i += 2;
              templateBraceStack.push(0);
              lastSigChar = '{';
              lastWord = '';
              break;
            }
            if (source[i] === '`') {
              out += '`';
              i += 1;
              lastSigChar = '`';
              lastWord = '';
              break;
            }
            if (!stripStrings || source[i] === '\n') {
              out += source[i];
            }
            i += 1;
          }
          continue;
        }
        templateBraceStack[templateBraceStack.length - 1] = depth - 1;
      }
    }

    // 6. Regex literal (/.../flags) — preserve so `\/` or `//` inside regex is never misparsed as comment
    if (ch === '/' && canStartRegex()) {
      const start = i;
      i += 1;
      let inClass = false;
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (source[i] === '[') {
          inClass = true;
        } else if (source[i] === ']') {
          inClass = false;
        } else if (source[i] === '/' && !inClass) {
          i += 1;
          while (i < len && /[a-z]/i.test(source[i])) i += 1;
          break;
        } else if (source[i] === '\n') {
          break;
        }
        i += 1;
      }
      out += stripStrings ? '/(?:)/' : source.slice(start, i);
      lastSigChar = '/';
      lastWord = '';
      continue;
    }

    out += ch;
    updateSig(ch);
    i += 1;
  }

  return out;
};

// Recursively collects all non-test `.ts` and `.tsx` files under `root`.
const walkSourceFiles = (root: string): string[] => {
  const absoluteRoot = resolve(process.cwd(), root);
  const entries = readdirSync(absoluteRoot);
  const files: string[] = [];

  for (const entry of entries) {
    const absolutePath = resolve(absoluteRoot, entry);
    const relativePath = `${root}/${entry}`;
    const stat = statSync(absolutePath);
    if (stat.isDirectory()) {
      files.push(...walkSourceFiles(relativePath));
    } else if ((entry.endsWith('.ts') || entry.endsWith('.tsx')) && !/\.(?:test|spec)\.tsx?$/.test(entry)) {
      files.push(relativePath);
    }
  }

  return files;
};

// Matches direct `fetch(` as well as `globalThis.fetch(`, `window.fetch(`, `self.fetch(`
// (including optional chaining) without false-positiving on `NetInfo.fetch()` or `timedFetch(`.
const RAW_FETCH_PATTERN = /(?:(^|[^\w.])|\b(?:globalThis|window|self)\s*\??\.\s*)fetch\s*\(/;

// Verify that no production API module bypasses `timedFetch` / `apiClient` with a direct `fetch(...)` or `globalThis.fetch(...)` call.
test('REST API calls are routed through the backend latency recorder', () => {
  // Self-check the hardened scanner: catches bare & globalThis/window fetch (incl. inside template `${}`),
  // ignores string literals, comments, regexes containing `//`, and `NetInfo.fetch()`.
  assert.match(stripSourceTrivia('globalThis.fetch("https://x/y")', { stripStrings: true }), RAW_FETCH_PATTERN);
  assert.match(stripSourceTrivia('globalThis?.fetch(url)', { stripStrings: true }), RAW_FETCH_PATTERN);
  assert.match(stripSourceTrivia('const x = `${globalThis.fetch(url)}`;', { stripStrings: true }), RAW_FETCH_PATTERN);
  assert.doesNotMatch(
    stripSourceTrivia("const s = 'globalThis.fetch(url)'; // fetch(x)\nconst r = /^data:image\\//i;\nNetInfo.fetch();", { stripStrings: true }),
    RAW_FETCH_PATTERN,
  );

  const files = [
    ...walkSourceFiles('src/api'),
    ...walkSourceFiles('src/domain/candles/api'),
  ];

  for (const file of files) {
    const rawSource = readSource(file);
    let commentFree = stripSourceTrivia(rawSource, { stripStrings: false });

    // Exempt only explicitly bounded non-REST transports (local Go bridge binary
    // streams/IPC and Super Admin image asset downloads with explicit AbortController
    // timeouts) while still failing on any other raw `fetch(...)` in these files.
    if (file === 'src/api/depth.ts') {
      assert.match(commentFree, /await apiClient\(/);
      assert.match(commentFree, /await publicBrokerFetch\(/);
      commentFree = commentFree.replace(
        /fetch\(`\$\{bridgeOrigin\}\/__rtx5_binary_stream`,\s*\{/g,
        'localBridgeBinaryStream(',
      );
    } else if (file === 'src/api/ws/binaryTradeEvents.ts') {
      assert.match(commentFree, /`\$\{origin\}\/__rtx5_binary_account_sub`/);
      assert.match(commentFree, /`\$\{origin\}\/__rtx5_binary_stream\?only=trade`/);
      commentFree = commentFree
        .replace(
          /fetch\(\s*subUrl,\s*applyIosLoopbackConnectionCloseHeader\(subUrl,\s*\{/g,
          'localBridgeAccountSub(',
        )
        .replace(
          /fetch\(\s*streamUrl,\s*applyIosLoopbackConnectionCloseHeader\(streamUrl,\s*\{/g,
          'localBridgeTradeStream(',
        );
    } else if (file === 'src/api/superAdminBrokerLogos.ts') {
      assert.match(commentFree, /SUPER_ADMIN_LOGO_FETCH_TIMEOUT_MS/);
      assert.match(commentFree, /controller\.abort\(\)/);
      assert.match(commentFree, /applyIosLoopbackConnectionCloseHeader\(fetchUrl,/);
      commentFree = commentFree.replace(
        /fetch\(fetchUrl,\s*(?:fetchInit|\{)/g,
        'imageAssetFetch(fetchUrl, fetchInit',
      );
    }

    const codeOnly = stripSourceTrivia(commentFree, { stripStrings: true });
    assert.doesNotMatch(
      codeOnly,
      RAW_FETCH_PATTERN,
      `${file} must use timedFetch/apiClient so backend response times are recorded`,
    );
  }
});

// Verify that order placement, auth, public demo, broker directory/health, and candle APIs record labeled latency samples.
test('trade and registration paths record backend response latency', () => {
  const orderSource = readSource('src/api/orders/placeMarketOrder.ts');
  const authSource = readSource('src/api/auth.ts');
  const publicDemoSource = readSource('src/api/publicDemo.ts');
  const apiClientSource = readSource('src/api/apiClient.ts');
  const brokerApiSource = readSource('src/api/brokerApi.ts');
  const apiLatencySource = readSource('src/utils/apiLatency.ts');
  const candlesSource = readSource('src/domain/candles/api/candles.ts');
  const brokerSource = readSource('src/api/broker.ts');
  const healthSource = readSource('src/api/health.ts');

  // Verify `apiClient` and `apiLatency` timeout & abort contracts.
  assert.match(apiClientSource, /import \{ timedFetch \} from '..\/utils\/apiLatency'/);
  assert.match(apiClientSource, /label: `apiClient\.\$\{method\}`/);
  assert.match(apiClientSource, /label: 'apiClient\.refresh'/);
  assert.match(apiLatencySource, /export const API_FETCH_TIMEOUT_MS = Math\.max/);
  assert.match(apiLatencySource, /Number\(process\.env\.EXPO_PUBLIC_API_FETCH_TIMEOUT_MS\) \|\| 15_000/);
  assert.match(apiLatencySource, /const controller = new AbortController\(\)/);
  assert.match(apiLatencySource, /signal: controller\.signal/);
  assert.match(apiLatencySource, /Promise\.race\(\[fetchPromise, timedRequest\.timeoutPromise\]\)/);
  assert.match(apiLatencySource, /Request timed out after \$\{timeoutMs\}ms/);

  // Verify auth, demo, brokerApi, and candle history telemetry labels.
  assert.match(authSource, /label: 'auth\.login'/);
  assert.match(authSource, /label: 'auth\.register'/);
  assert.match(publicDemoSource, /label: 'publicDemo\.status'/);
  assert.match(publicDemoSource, /label: 'publicDemo\.groups'/);
  assert.match(publicDemoSource, /label: 'publicDemo\.createAccount'/);
  assert.match(brokerApiSource, /(?:const |let )?response = await timedFetch/);
  assert.match(brokerApiSource, /label: `apiClient\.\$\{method\}`/);
  assert.match(candlesSource, /const pathSymbol = encodeURIComponent\(requestedSymbol\)/);
  assert.match(candlesSource, /apiJsonClient<unknown>\(`\/\$\{route\.pathPrefix\}\/\$\{pathSymbol\}\?\$\{params\.toString\(\)\}`/);
  assert.match(candlesSource, /commitApiJson\(result, cacheNamespace,/);
  assert.doesNotMatch(candlesSource, /label: 'candles\.publicHistory'/);
  assert.match(brokerSource, /const BROKER_SERVERS_TIMEOUT_MS = 10000/);

  // Matches the Settings/Accounts gate (SELECTED_BROKER_HEALTH_TIMEOUT_MS).
  // The first probe after logout pays a cold DNS + TCP + TLS handshake before
  // the backend responds; a tighter budget false-fired "broker unavailable"
  // on healthy brokers. Retry once on timeout only — genuine failures stay
  // fail-closed so a down broker never stalls login.
  assert.match(brokerSource, /const BROKER_HEALTH_TIMEOUT_MS = 8000/);
  assert.match(
    brokerSource,
    /const isHealthProbeTimeout = \(error: unknown\): boolean =>[\s\S]*error\.name === 'AbortError'/,
  );

  assert.match(
    brokerSource,
    /if \(!isHealthProbeTimeout\(firstError\)\) \{[\s\S]*?throw new BrokerConfigError\(0, 'Selected broker is unavailable'\);[\s\S]*?\}[\s\S]*?response = await requestBrokerHealthUrl\(healthUrl\);/,
  );

  assert.match(brokerSource, /const controller = new AbortController\(\)/);
  assert.match(brokerSource, /timedFetch\(`\$\{baseUrl\}\/broker\/servers`/);
  assert.match(brokerSource, /fetchBrokerDirectoryFromBase\(PUBLIC_BROKER_DIRECTORY_BASE_URL\)/);
  assert.match(brokerSource, /label: 'broker\.servers'/);
  assert.match(
    brokerSource,
    /label: 'broker\.servers'[\s\S]*timeoutMs: BROKER_SERVERS_TIMEOUT_MS/,
  );

  assert.match(brokerSource, /label: 'broker\.health'/);
  assert.match(brokerSource, /Broker list request timed out\. Please check your connection and try again\./);
  assert.match(brokerSource, /clearTimeout\(timeout\)/);

  // Verify health endpoint and market order placement latency recording.
  assert.match(healthSource, /const capture = captureActiveBrokerSession\(\)/);
  assert.match(healthSource, /const statusUrl = capture\.session\.feedStatusUrl/);
  assert.match(healthSource, /timedFetch\(statusUrl/);
  assert.match(healthSource, /isActiveBrokerSessionCurrent\(identity\)/);
  assert.match(healthSource, /label: 'health\.broker'/);
  assert.match(orderSource, /recordApiLatency\(\{/);
  assert.match(orderSource, /label: `trade\.placeMarketOrder\.\$\{requestedSide\}`/);
  assert.match(orderSource, /endpoint: '\/orders'/);
  assert.match(orderSource, /source: 'trade'/);
});

// Verify that expired broker sessions abort in-flight work, invalidate auth tokens, and pause realtime sockets until re-login.
test('expired broker sessions fail fast and do not keep stale secure tokens alive', () => {
  const brokerApiSource = readSource('src/api/brokerApi.ts');
  const brokerRealtimeSource = readSource('src/api/ws/BrokerRealtimeService.ts');

  // Refresh timeout raised to 18 s for 2G/3G cellular headroom without single-use refresh token desync.
  assert.match(brokerApiSource, /export const AUTH_REFRESH_TIMEOUT_MS = 18000/);
  assert.match(brokerApiSource, /createUnauthenticatedResponse/);
  assert.match(brokerApiSource, /return createUnauthenticatedResponse\(AUTH_SESSION_EXPIRED_MESSAGE\)/);
  assert.match(brokerApiSource, /const capture = captureActiveBrokerSession\(\)/);
  assert.match(brokerApiSource, /const identity = getActiveBrokerSessionIdentity\(capture\.session\)/);
  assert.match(brokerApiSource, /subscribeActiveBrokerSession\(\(event\) => \{[\s\S]*this\.abortInFlightRequests\(\)[\s\S]*this\.refreshPromises\.clear\(\)/);
  assert.match(brokerApiSource, /const namespace = capture\.session\.cacheNamespace/);
  assert.match(brokerApiSource, /const existing = this\.refreshPromises\.get\(namespace\)/);
  assert.match(brokerApiSource, /if \(isAuthFailureStatus\(response\.status\)\) \{[\s\S]*await this\.invalidateAuthSession\(identity\)/);

  // Contract v3: broker_id is compared ignoring case, account_login as number or string.
  assert.match(brokerApiSource, /const identityMismatch = resolveRefreshIdentityMismatch\(normalized, session\);[\s\S]*await this\.invalidateAuthSession\(identity\)/);
  assert.match(brokerApiSource, /private async invalidateAuthSession\(identity: ActiveBrokerSessionIdentity\)/);
  assert.match(brokerApiSource, /beginActiveBrokerSessionTransition\(\)/);
  assert.match(brokerApiSource, /const \{ clearAuthSessionTokens \} = await import\('\.\.\/state\/brokerSessionStorage'\)/);
  assert.match(brokerApiSource, /private assertCurrent\(identity: ActiveBrokerSessionIdentity\)/);
  assert.match(brokerApiSource, /throw new StaleBrokerSessionError\(\)/);
  assert.doesNotMatch(brokerApiSource, /useUserPreferences|getSecureItemAsync\(ACCESS_TOKEN_KEY\)/);
  assert.match(brokerRealtimeSource, /AUTH_SESSION_UNAVAILABLE_PATTERN/);
  assert.match(brokerRealtimeSource, /const capture = captureActiveBrokerSession\(\)/);
  assert.match(brokerRealtimeSource, /getActiveBrokerSessionIdentity\(capture\.session\)/);
  assert.match(brokerRealtimeSource, /isActiveBrokerSessionCurrent\(identity\)/);
  assert.match(brokerRealtimeSource, /private resolveIdentity\(\): ActiveBrokerSessionIdentity \| null/);
  assert.match(brokerRealtimeSource, /private pauseUntilNextLogin\(\): void/);
  assert.match(brokerRealtimeSource, /this\.pauseUntilNextLogin\(\)/);
  assert.doesNotMatch(brokerRealtimeSource, /useUserPreferences/);
});

// Verify latency probes and the startup prewarm raw fetch stay lifecycle-gated:
// connectionLatency consults one shared suspension guard (timed-fetch flags,
// interaction foreground, and raw AppState) at its entry gate, inside
// tryFetchStatus, and before the fallback leg; loopbackBridgeReady honors the
// timed-fetch lifecycle; startupIoPrewarm checks the flags plus AppState.
test('latency probes and startup prewarm are lifecycle-gated (connectionLatency, loopbackBridgeReady, startupIoPrewarm)', () => {
  const latencySource = readSource('src/state/connectionLatency.ts');
  const readySource = readSource('src/utils/loopbackBridgeReady.ts');
  const prewarmSource = readSource('src/utils/startupIoPrewarm.ts');

  assert.match(latencySource, /export function isLatencyProbeLifecycleSuspended\(\)/);
  assert.match(latencySource, /export function isAppStateSuspendedForLatencyProbe\(\)/);
  assert.match(latencySource, /isTimedFetchBackgroundSuspended\(\)/);
  assert.match(latencySource, /isTimedFetchOtaReloadQuiesced\(\)/);
  assert.match(latencySource, /!interactionLifecycle\.isForeground\(\)/);
  assert.match(latencySource, /AppState\?\.currentState === 'background'/);
  assert.match(latencySource, /Platform\.OS === 'ios' && AppState\?\.currentState === 'inactive'/);
  assert.match(latencySource, /subscribeTimedFetchLifecycle\(/);
  assert.match(latencySource, /probeAbortController\?\.abort\(\)/);

  assert.match(readySource, /isTimedFetchBackgroundSuspended\(\)/);
  assert.match(readySource, /isTimedFetchOtaReloadQuiesced\(\)/);
  assert.match(readySource, /subscribeTimedFetchLifecycle\(/);
  assert.match(readySource, /abortInFlightLoopbackBridgeReadyProbe/);

  assert.match(prewarmSource, /isStartupPrewarmLifecycleSuspended\(\)/);
  assert.match(prewarmSource, /isTimedFetchBackgroundSuspended\(\)/);
  assert.match(prewarmSource, /isTimedFetchOtaReloadQuiesced\(\)/);
  assert.match(prewarmSource, /AppState\?\.currentState === 'background'/);
  assert.match(prewarmSource, /Platform\.OS === 'ios' && AppState\?\.currentState === 'inactive'/);
});
