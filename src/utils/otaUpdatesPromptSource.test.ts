/**
 * ============================================================================
 * FILE: src/utils/otaUpdatesPromptSource.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a static source-code contract test that verifies `otaUpdates.ts` and
 * `OtaUpdateModal.tsx` use the custom in-app modal prompt (never a blocking
 * native `Alert.alert`), run on both Android and iOS (`Platform.OS !== 'web'`),
 * expose download progress, and use React Native's built-in `Pressable` inside
 * `OtaUpdateModal` so the install button remains tappable even in recovery states.
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync and readdirSync to inspect source files on disk.
import { readdirSync, readFileSync } from 'node:fs';

// Import createRequire to load CommonJS publish script helpers cleanly.
import { createRequire } from 'node:module';

// Import dirname and resolve to compute paths relative to this test file.
import { dirname, resolve } from 'node:path';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import fileURLToPath to convert `import.meta.url` to a filesystem path.
import { fileURLToPath } from 'node:url';

// Import vm to execute transpiled TypeScript helpers with stubbed RN/Expo dependencies.
import { runInNewContext } from 'node:vm';

// Import TypeScript compiler API for lightweight module transpilation in Node tests.
import ts from 'typescript';

// Resolve the directory containing this test file (`src/utils`) and repo root.
const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, '../..');
const require = createRequire(import.meta.url);

// Read `otaUpdates.ts`, `OtaUpdateModal.tsx`, and `scripts/xprem-update.js` source texts.
const otaSource = readFileSync(resolve(currentDir, 'otaUpdates.ts'), 'utf8');

const modalSource = readFileSync(
  resolve(currentDir, '../ui/components/OtaUpdateModal.tsx'),
  'utf8',
);

const xpremScriptSource = readFileSync(
  resolve(repoRoot, 'scripts/xprem-update.js'),
  'utf8',
);

// Compiles `otaUpdates.ts` inside an isolated VM with stubbed RN/Expo modules so exported helpers can be tested at runtime.
function loadOtaUpdatesModule(overrides?: {
  updatesChannel?: unknown;
  envChannel?: string;
  configHeaderChannel?: unknown;
}) {
  const transpiled = ts.transpileModule(otaSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };

  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case 'react':
        return {
          useCallback: (fn: unknown) => fn,
          useEffect: () => undefined,
          useRef: (initial: unknown) => ({ current: initial }),
          useState: (initial: unknown) => [initial, () => undefined],
        };
      case 'react-native':
        return {
          AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
          Platform: { OS: 'ios' },
        };
      case '@react-native-community/netinfo':
        return {
          __esModule: true,
          default: { addEventListener: () => () => undefined },
        };
      case 'expo-constants':
        return {
          __esModule: true,
          default: {
            expoConfig: {
              updates: {
                requestHeaders: {
                  'expo-channel-name': overrides?.configHeaderChannel ?? 'yoforex-rtx5',
                },
              },
            },
          },
        };
      case 'expo-updates':
        return {
          channel: overrides && 'updatesChannel' in overrides ? overrides.updatesChannel : '',
          isEnabled: true,
          runtimeVersion: 'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
          latestContext: { isUpdatePending: false },
          useUpdates: () => ({ isUpdateAvailable: false, isUpdatePending: false, downloadProgress: 0 }),
          checkForUpdateAsync: async () => ({ isAvailable: false, isRollBackToEmbedded: false }),
          fetchUpdateAsync: async () => ({ isNew: false, isRollBackToEmbedded: false }),
          reloadAsync: async () => undefined,
        };
      case './otaReload':
        return {
          createOtaReloadCoordinator: (fn: unknown) => fn,
          runSharedOtaCheck: (fn: () => Promise<unknown>) => fn(),
          runSharedOtaFetch: (fn: () => Promise<unknown>) => fn(),
          runSharedOtaReload: (fn: () => Promise<unknown>) => fn(),
          waitForForegroundBeforeOtaReload: async () => undefined,
        };
      case './otaSessionQuiesce':
        return {
          prepareForOtaReload: async () => undefined,
          releaseOtaReloadQuiesce: () => undefined,
        };
      case '../config/appDisplayVersion':
        return { APP_DISPLAY_VERSION: '1.1.79' };
      case './startupDiagnostics':
        return {
          logStartupDiagnostic: () => undefined,
          serializeStartupError: (e: unknown) => String(e),
        };
      default:
        throw new Error(`Unexpected require in otaUpdates test: ${specifier}`);
    }
  };

  runInNewContext(transpiled, {
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
    process: {
      env: {
        EXPO_PUBLIC_APP_ENV: overrides?.envChannel ?? '',
        EXPO_PUBLIC_DISABLE_OTA_UPDATES: 'false',
      },
    },
    setTimeout,
    clearTimeout,
  });

  return moduleObj.exports as {
    resolveActiveUpdateChannel: (options?: {
      updatesChannel?: unknown;
      envChannel?: unknown;
      configHeaderChannel?: unknown;
    }) => string | null;
  };
}

// Verify the OTA update controller and modal source contracts.
test('ota update prompt waits for user install and exposes download progress', () => {
  assert.match(otaSource, /Updates\.useUpdates\(\)/);
  assert.match(otaSource, /Platform\.OS !== 'web'/);
  assert.doesNotMatch(otaSource, /Platform\.OS === 'ios'/);
  assert.match(otaSource, /downloadProgress/);
  assert.match(otaSource, /OTA_ACTIVE_RETRY_LIMIT/);
  assert.match(otaSource, /updateState\.isUpdatePending/);
  assert.match(otaSource, /checkForUpdateAsync/);
  assert.match(otaSource, /fetchUpdateAsync/);
  assert.doesNotMatch(otaSource, /Alert\.alert/);
  assert.match(modalSource, /Install latest version/);
  assert.match(modalSource, /Update available/);
  assert.doesNotMatch(modalSource, /Update \$\{targetVersion\} available/);
  assert.match(modalSource, /progressPercent/);

  // RN Pressable so install stays tappable after crashes (no FastPressable import).
  assert.match(modalSource, /from 'react-native'/);
  assert.match(modalSource, /<Pressable[\s\S]*onPress=\{handlePress\}/);
  assert.doesNotMatch(modalSource, /from '\.\/FastPressable'|from "\.\/FastPressable"/);
  assert.match(modalSource, /presentationStyle="overFullScreen"/);
  assert.match(modalSource, /minHeight: 52/);
});

// Verify empty-string Updates.channel (common on iOS bare/XPrem binaries) never disables OTA checks.
test('ota update channel resolution ignores empty strings and falls back to env and app config headers', () => {
  assert.match(otaSource, /export const resolveActiveUpdateChannel/);
  assert.match(otaSource, /normalizeChannelValue/);
  assert.match(otaSource, /expo-channel-name/);
  assert.doesNotMatch(otaSource, /Updates\.channel \?\? process\.env\.EXPO_PUBLIC_APP_ENV/);

  const { resolveActiveUpdateChannel } = loadOtaUpdatesModule({
    updatesChannel: '',
    envChannel: '',
    configHeaderChannel: 'yoforex-rtx5',
  });

  // Explicit non-empty channel wins and trims surrounding whitespace.
  assert.equal(
    resolveActiveUpdateChannel({
      updatesChannel: '  yoforex-rtx5  ',
      envChannel: 'production',
      configHeaderChannel: 'staging',
    }),
    'yoforex-rtx5',
  );

  // Empty string and whitespace-only Updates.channel fall through to envChannel.
  assert.equal(
    resolveActiveUpdateChannel({
      updatesChannel: '',
      envChannel: 'production',
      configHeaderChannel: 'yoforex-rtx5',
    }),
    'production',
  );
  assert.equal(
    resolveActiveUpdateChannel({
      updatesChannel: '   ',
      envChannel: 'staging',
      configHeaderChannel: 'yoforex-rtx5',
    }),
    'staging',
  );

  // null and undefined (plus blank envChannel) fall through to configHeaderChannel.
  assert.equal(
    resolveActiveUpdateChannel({
      updatesChannel: null,
      envChannel: '   ',
      configHeaderChannel: 'yoforex-rtx5',
    }),
    'yoforex-rtx5',
  );
  assert.equal(
    resolveActiveUpdateChannel({
      updatesChannel: undefined,
      envChannel: undefined,
      configHeaderChannel: 'yoforex-rtx5',
    }),
    'yoforex-rtx5',
  );

  // All blank / null / undefined yields null.
  assert.equal(
    resolveActiveUpdateChannel({
      updatesChannel: '',
      envChannel: '   ',
      configHeaderChannel: null,
    }),
    null,
  );

  // Zero-arg runtime path reads empty Updates.channel & env and resolves app.json header fallback.
  assert.equal(resolveActiveUpdateChannel(), 'yoforex-rtx5');
});

// Verify iOS OTA reliability hardening across otaUpdates.ts and OtaUpdateModal.tsx.
test('ota update hook and modal harden iOS presentation, NetInfo retry, latestContext, and reload timeout', () => {
  // OtaUpdateModal: synchronous initialWindowMetrics + bounded onShow competing-modal watchdog.
  assert.match(modalSource, /initialWindowMetrics/);
  assert.match(modalSource, /<SafeAreaProvider\s+initialMetrics=\{initialWindowMetrics\}/);
  assert.match(modalSource, /hasShownRef/);
  assert.match(modalSource, /modalRetryAttempt/);
  assert.match(modalSource, /onShow=\{handleModalShow\}/);
  assert.match(modalSource, /OTA_MODAL_MAX_RETRIES/);
  assert.match(modalSource, /presentationRetryKey/);

  // otaUpdates.ts: stale closure fix via latestContext, NetInfo offline recovery, reload stall timeout,
  // AppState genuine background tracking, launchCheckPendingRef, remote manifest version, and modal watchdog wiring.
  assert.match(otaSource, /hasPendingNativeUpdate/);
  assert.match(otaSource, /latestContext\?\.isUpdatePending/);
  assert.match(otaSource, /NetInfo\.addEventListener/);
  assert.match(otaSource, /lastCheckFailedOfflineRef/);
  assert.match(otaSource, /checkForAvailableUpdate\('retry'\)/);
  assert.match(otaSource, /OTA_RELOAD_TIMEOUT_MS\s*=\s*9000/);
  assert.match(otaSource, /Restart did not complete automatically\. Please try again or reopen the app\./);
  assert.match(otaSource, /launchCheckPendingRef/);
  assert.match(otaSource, /wasBackgroundedRef/);
  assert.match(otaSource, /extractManifestDisplayVersion/);
  assert.match(otaSource, /expoClient/);
  assert.match(otaSource, /onModalShown/);
  assert.match(otaSource, /presentationRetryKey/);
});

// Verify scripts/xprem-update.js prioritizes live App Store v1.1.70, enforces preflight guards, and verifies manifests.
test('xprem-update script puts live App Store v1.1.70 first and validates live manifests', async () => {
  const xprem = require(resolve(repoRoot, 'scripts/xprem-update.js')) as {
    KNOWN_ACTIVE_RUNTIME_VERSIONS: { ios: string[]; android: string[] };
    LIVE_APP_STORE_IOS_RUNTIME_VERSION: string;
    resolveTargetRuntimeVersions: (platform: string, resolveLocalFn?: (p: string) => string) => string[];
    verifyReleaseVersionsMatch: () => string;
    prewarmManifestAndBundle: (
      platform: string,
      runtimeVersion: string,
      expectedVersion?: string,
      fetchImpl?: typeof fetch,
    ) => Promise<{ ok: boolean; reason: string; version?: string | null; byteLength?: number }>;
  };

  // Live App Store v1.1.70 (Build #43) MUST be index 0, followed by v1.1.64 (Build #42); dead build removed.
  assert.equal(
    xprem.LIVE_APP_STORE_IOS_RUNTIME_VERSION,
    'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
  );
  assert.equal(
    xprem.KNOWN_ACTIVE_RUNTIME_VERSIONS.ios[0],
    'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
  );
  assert.equal(
    xprem.KNOWN_ACTIVE_RUNTIME_VERSIONS.ios[1],
    '85e4fb75e0d9955e669e05f7c78b4143c14359b9',
  );
  assert.ok(
    !xprem.KNOWN_ACTIVE_RUNTIME_VERSIONS.ios.includes('17f754818b7be4c367353b5054a7d983f041533d'),
    'Dead errored iOS build fingerprint should be removed',
  );

  // Known live Store runtimes come BEFORE an unbuilt local fingerprint.
  const ordered = xprem.resolveTargetRuntimeVersions('ios', () => 'local-unbuilt-fingerprint');
  assert.equal(ordered[0], 'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c');
  assert.equal(ordered[ordered.length - 1], 'local-unbuilt-fingerprint');

  // If local fingerprint resolution throws, live Store runtimes are still returned cleanly.
  const fallbackOrdered = xprem.resolveTargetRuntimeVersions('ios', () => {
    throw new Error('local fingerprint unavailable');
  });
  assert.equal(fallbackOrdered[0], 'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c');

  // Release version preflight succeeds on current repo versions.
  const currentVersion = xprem.verifyReleaseVersionsMatch();
  assert.match(currentVersion, /^\d+\.\d+\.\d+/);

  // Static contract checks for preflight guards & per-runtime failure isolation.
  assert.match(xpremScriptSource, /EXPO_PUBLIC_DISABLE_OTA_UPDATES/);
  assert.match(xpremScriptSource, /rtx5-production/);
  assert.match(xpremScriptSource, /status:\s*'failed'/);
  assert.match(xpremScriptSource, /isRequiredStoreRuntime/);

  // Runtime checks for prewarmManifestAndBundle verification.
  const validBundle = new Uint8Array(12 * 1024);
  const okResult = await xprem.prewarmManifestAndBundle(
    'ios',
    'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
    currentVersion,
    (async (url: string | URL) => {
      if (String(url).includes('/manifest')) {
        return {
          status: 200,
          ok: true,
          text: async () =>
            `--boundary\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({
              id: 'update-123',
              launchAsset: { url: 'https://otadeploy.yopips.com/assets/bundle.hbc' },
              extra: { expoClient: { version: currentVersion } },
            })}\r\n--boundary--`,
        };
      }
      return {
        status: 200,
        ok: true,
        headers: new Headers({ 'content-encoding': 'br' }),
        arrayBuffer: async () => validBundle.buffer,
      };
    }) as unknown as typeof fetch,
  );
  assert.equal(okResult.ok, true);
  assert.equal(okResult.version, currentVersion);
  assert.equal(okResult.byteLength, 12 * 1024);

  // Rejects noUpdateAvailable directive.
  const noUpdateResult = await xprem.prewarmManifestAndBundle(
    'ios',
    'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
    currentVersion,
    (async () => ({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ type: 'noUpdateAvailable' }),
    })) as unknown as typeof fetch,
  );
  assert.equal(noUpdateResult.ok, false);
  assert.match(noUpdateResult.reason, /noUpdateAvailable/i);

  // Rejects version mismatch.
  const skewResult = await xprem.prewarmManifestAndBundle(
    'ios',
    'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
    currentVersion,
    (async () => ({
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify({
          id: 'update-old',
          launchAsset: { url: 'https://otadeploy.yopips.com/assets/old.hbc' },
          extra: { expoClient: { version: '1.1.0' } },
        }),
    })) as unknown as typeof fetch,
  );
  assert.equal(skewResult.ok, false);
  assert.match(skewResult.reason, /version mismatch/i);

  // Rejects 19-byte error payload from launchAsset URL.
  const tinyAssetResult = await xprem.prewarmManifestAndBundle(
    'ios',
    'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
    currentVersion,
    (async (url: string | URL) => {
      if (String(url).includes('/manifest')) {
        return {
          status: 200,
          ok: true,
          text: async () =>
            JSON.stringify({
              id: 'update-456',
              launchAsset: { url: 'https://otadeploy.yopips.com/assets/broken.hbc' },
              extra: { expoClient: { version: currentVersion } },
            }),
        };
      }
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        arrayBuffer: async () => new TextEncoder().encode('Internal error 500!').buffer,
      };
    }) as unknown as typeof fetch,
  );
  assert.equal(tinyAssetResult.ok, false);
  assert.match(tinyAssetResult.reason, /too small/i);
});

// Verify superfast OTA download optimizations: silent background prefetch, single-flight join,
// zero barrel @expo/vector-icons imports (~3.6 MB dead font trim), and no web lightweight-charts in native preview.
test('ota update downloads stay superfast via background prefetch and trimmed native asset/bundle graph', () => {
  // Fast launch check + silent single-flight background prefetch + join on install.
  assert.match(otaSource, /const OTA_CHECK_DELAY_MS = 1500;/);
  assert.match(otaSource, /const OTA_SILENT_PREFETCH_REVEAL_MS = 4500;/);
  assert.match(otaSource, /const startBackgroundPrefetch = useCallback/);
  assert.match(otaSource, /inFlightPrefetchRef/);
  assert.match(otaSource, /prefetchedReadyRef/);
  assert.match(otaSource, /const joinedResult = await inFlightPrefetchRef\.current;/);

  // Android OkHttp (`gzip`) and iOS NSURLSession (`br`) encodings are both pre-warmed cleanly.
  assert.match(xpremScriptSource, /platform === 'android' \? 'gzip' : 'zstd, br, gzip'/);

  // Native preview helper must never pull web-only `lightweight-charts` via `customCandlestickSeries`.
  const chartPreviewSharedSource = readFileSync(
    resolve(repoRoot, 'src/features/chart/preview/chartPreviewShared.ts'),
    'utf8',
  );
  assert.doesNotMatch(chartPreviewSharedSource, /customCandlestickSeries['"]/);
  assert.match(chartPreviewSharedSource, /customCandlestickData/);

  // Zero barrel `from '@expo/vector-icons'` imports across runtime `src/` and `app/` so 18 dead `.ttf`
  // fonts (~3.6 MB) and redundant HTTP asset fetches never sneak back into OTA updates.
  const walkRuntimeFiles = (dir: string, out: string[] = []): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walkRuntimeFiles(fullPath, out);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        out.push(fullPath);
      }
    }
    return out;
  };
  const barrelOffenders: string[] = [];
  for (const file of [
    ...walkRuntimeFiles(resolve(repoRoot, 'src')),
    ...walkRuntimeFiles(resolve(repoRoot, 'app')),
  ]) {
    const content = readFileSync(file, 'utf8');
    if (/from\s+['"]@expo\/vector-icons['"]/.test(content)) {
      barrelOffenders.push(file);
    }
  }
  assert.deepEqual(
    barrelOffenders,
    [],
    `Barrel @expo/vector-icons imports pull 3.6MB of dead .ttf fonts into OTA: ${barrelOffenders.join(', ')}`,
  );
});

// Verify silent background OTA mode: never shows a popup UI or reloads mid-session;
// silently downloads & stages the bundle via `Updates.fetchUpdateAsync()` so closing
// and reopening the app automatically boots into the new update on Android and iOS.
// Verify silent background next-launch OTA policy:
// - `OTA_SILENT_BACKGROUND_AUTO_APPLY` is `true` so NO "Install latest version" popup ever
//   interrupts an active session and NO mid-session reload ever disrupts trading.
// - Updates download silently via `Updates.fetchUpdateAsync()` (immediately when healthy on
//   high-RAM devices, or after a calm idle settle past startup on <=4.25 GiB devices) and
//   apply automatically the next time the user closes and reopens the app (Android & iOS).
// - All modal & reload safety machinery stays intact for crash recovery / anti-brick safety.
test('ota update enforces silent next-launch policy with zero in-session popup and full safety guards', () => {
  assert.match(otaSource, /export const OTA_SILENT_BACKGROUND_AUTO_APPLY = true;/);
  assert.match(otaSource, /export const OTA_CONSERVED_SILENT_STAGE_DELAY_MS = 4_000;/);
  assert.match(otaSource, /runSharedOtaFetch/);
  assert.match(otaSource, /export const OTA_FETCH_TIMEOUT_MS = 60_000;/);
  assert.match(otaSource, /shouldDeferOtaPrompt/);
  assert.match(otaSource, /hasInFlightTradingOrAuthWork/);
  assert.match(otaSource, /subscribeOtaSafetyGate/);
  assert.match(otaSource, /installAttemptIdRef/);
  assert.match(otaSource, /isStagedForNextLaunch/);
  assert.match(otaSource, /isRollback/);
  assert.match(otaSource, /waitingForTrade/);

  assert.match(modalSource, /targetVersion/);
  assert.match(modalSource, /styles\.versionBadge/);
  assert.match(modalSource, /isStagedForNextLaunch/);
  assert.match(modalSource, /waitingForTrade/);
  assert.match(modalSource, /isRollback/);
});

// Verify the silent-prefetch hardening (`RTX5-MOBILE-2C`/`25`/`2A` ANR burst and
// Android 15 `RTX5-MOBILE-E` window): every silent download path is gated by
// device tier + bandwidth + session memory-warning + free disk, the manifest
// check carries a 15s JS watchdog, Android automatic checks retry only once,
// and the launch check stamps the 30-minute foreground cooldown clock.
test('ota silent prefetch is gated, watchdog-bounded, and launch-stamped', () => {
  // Gate constants + evaluator + PII-free breadcrumb.
  assert.match(otaSource, /export const OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES = 150 \* 1024 \* 1024;/);
  assert.match(otaSource, /export const OTA_SILENT_PREFETCH_DISK_CHECK_TIMEOUT_MS = 500;/);
  assert.match(otaSource, /export const evaluateSilentOtaPrefetchGate = async/);
  assert.match(otaSource, /shouldDeferSilentOtaPrefetch\(\)/);
  assert.match(otaSource, /isLowBandwidthNetwork/);
  assert.match(otaSource, /hasSeenOtaSessionMemoryWarning\(\)/);
  assert.match(otaSource, /getFreeDiskStorageAsync/);
  assert.match(otaSource, /ota\.prefetch_decision/);
  assert.match(otaSource, /addBreadcrumb/);

  // All silent entry points funnel through the gated starter; manual install
  // (`installLatestUpdate`) uses `runSharedOtaFetch(() => Updates.fetchUpdateAsync())`.
  assert.match(otaSource, /const tryStartSilentBackgroundPrefetch = useCallback/);
  assert.match(otaSource, /tryStartSilentBackgroundPrefetch\(\)/);
  assert.match(otaSource, /const installLatestUpdate = useCallback/);

  // 15s watchdog around the shared manifest check with timer cleanup.
  assert.match(otaSource, /export const OTA_CHECK_TIMEOUT_MS = 15_000;/);
  assert.match(otaSource, /export const withOtaCheckWatchdog = async/);
  assert.match(otaSource, /await withOtaCheckWatchdog\(\s*runSharedOtaCheck\(\(\) => Updates\.checkForUpdateAsync\(\)\),\s*\);/);

  // Android automatic checks retry once; manual/iOS keep the full budget.
  assert.match(otaSource, /export const OTA_ANDROID_AUTOMATIC_CHECK_RETRY_LIMIT = 1;/);
  assert.match(otaSource, /export const resolveOtaCheckRetryLimit = /);
  assert.match(otaSource, /const retryLimit = resolveOtaCheckRetryLimit\(\{ reason, isLowBandwidth \}\);/);

  // Launch/foreground checks stamp the cooldown clock when they start.
  assert.match(
    otaSource,
    /if \(reason === 'launch' \|\| reason === 'foreground'\) \{\s*lastForegroundCheckAtRef\.current = Date\.now\(\);\s*\}/,
  );
});

// Deterministic runtime behavioral proof across BOTH Android and iOS for silent next-launch OTA:
// 1. High-RAM device: compatible update downloads silently in background (`fetchCalls === 1`,
//    `isStagedForNextLaunch === true`) with ZERO popup (`visible === false`) and ZERO mid-session
//    reload (`reloadCalls === 0`), so closing & reopening the app automatically boots into it.
// 2. Low-RAM / conserved device: skips the startup foreground burst (`0` fetches on launch check),
//    shows ZERO popup, and once settled past startup & idle (no active trade/gesture), silently
//    stages the bundle (`fetchCalls === 1`, `isStagedForNextLaunch === true`, `reloadCalls === 0`).
// 3. Low-RAM + active trade/gesture: defers idle staging until trade/gesture clears, never reloads.
// 4. Low disk / low bandwidth / memory warning: safely skips background download with zero popup.
// 5. Background -> Foreground transitions: never shows a popup and never calls `reloadAsync()`.
// 6. Rollback directive (`isRollBackToEmbedded: true`): stages silently (`visible === false`,
//    `isRollback === true`, `reloadCalls === 0`) for next cold launch.
test('ota update silent next-launch runtime behavior across Android and iOS (no popup, no mid-session reload, high-RAM & idle-settled low-RAM staging, rollback)', async () => {
  const flushMicrotasks = async () => {
    for (let i = 0; i < 32; i += 1) {
      await Promise.resolve();
    }
  };

  type HarnessOpts = {
    platformOs: 'android' | 'ios';
    lowRamDevice?: boolean;
    lowBandwidth?: boolean;
    freeDiskBytes?: number;
    deferPrompt?: boolean;
    inFlightTrade?: boolean;
    isRollback?: boolean;
  };

  const createOtaHarness = (opts: HarnessOpts) => {
    const states: unknown[] = [];
    const refs: Array<{ current: unknown }> = [];
    const callbacks: Array<{ fn: unknown; deps?: unknown[] }> = [];
    const effectDeps: Array<unknown[] | undefined> = [];
    const effectCleanups: Array<(() => void) | undefined> = [];
    let stateIdx = 0;
    let refIdx = 0;
    let cbIdx = 0;
    let effectIdx = 0;
    let pendingEffects: Array<{ idx: number; fn: () => void | (() => void) }> = [];

    let nextTimerId = 1;
    const timers = new Map<number, { fn: () => void; ms: number }>();
    const fakeSetTimeout = (fn: () => void, ms = 0) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    };
    const fakeClearTimeout = (id: number) => {
      timers.delete(id);
    };
    const flushAllTimers = async (rounds = 3) => {
      await flushMicrotasks();
      for (let r = 0; r < rounds; r += 1) {
        const queued = Array.from(timers.entries());
        timers.clear();
        for (const [, entry] of queued) {
          entry.fn();
        }
        await flushMicrotasks();
      }
    };

    const appStateListeners = new Set<(state: string) => void>();
    const appState = {
      currentState: 'active',
      addEventListener: (_event: string, listener: (state: string) => void) => {
        appStateListeners.add(listener);
        return { remove: () => appStateListeners.delete(listener) };
      },
    };

    let lowRamDevice = Boolean(opts.lowRamDevice);
    const memoryTierListeners = new Set<() => void>();
    let deferPrompt = Boolean(opts.deferPrompt);
    let inFlightTrade = Boolean(opts.inFlightTrade);
    const safetyListeners = new Set<() => void>();
    const safetyGateStub = {
      shouldDeferOtaPrompt: () => deferPrompt || inFlightTrade,
      hasInFlightTradingOrAuthWork: () => inFlightTrade,
      subscribeOtaSafetyGate: (listener: () => void) => {
        safetyListeners.add(listener);
        return () => safetyListeners.delete(listener);
      },
    };

    let fetchCalls = 0;
    let reloadCalls = 0;
    const updatesStub = {
      channel: 'yoforex-rtx5',
      isEnabled: true,
      runtimeVersion: 'test-rv',
      latestContext: { isUpdatePending: false },
      useUpdates: () => ({
        isUpdateAvailable: false,
        isUpdatePending: updatesStub.latestContext.isUpdatePending,
        downloadProgress: 0.45,
      }),
      checkForUpdateAsync: async () => ({
        isAvailable: !opts.isRollback,
        isRollBackToEmbedded: Boolean(opts.isRollback),
        manifest: opts.isRollback
          ? undefined
          : { id: 'm-1572', extra: { expoClient: { version: '1.57.2' } } },
      }),
      fetchUpdateAsync: async () => {
        fetchCalls += 1;
        updatesStub.latestContext.isUpdatePending = true;
        return {
          isNew: !opts.isRollback,
          isRollBackToEmbedded: Boolean(opts.isRollback),
          manifest: opts.isRollback
            ? undefined
            : { id: 'm-1572', extra: { expoClient: { version: '1.57.2' } } },
        };
      },
      reloadAsync: async () => {
        reloadCalls += 1;
      },
    };

    const transpiled = ts.transpileModule(otaSource, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;

    const moduleExports: Record<string, unknown> = {};
    const moduleObj = { exports: moduleExports };
    const stubRequire = (specifier: string) => {
      switch (specifier) {
        case 'react':
          return {
            useCallback: (fn: unknown, deps?: unknown[]) => {
              const i = cbIdx++;
              const prev = callbacks[i];
              const changed =
                !prev ||
                !prev.deps ||
                !deps ||
                prev.deps.length !== deps.length ||
                deps.some((d, k) => !Object.is(d, prev.deps![k]));
              if (changed) callbacks[i] = { fn, deps };
              return callbacks[i].fn;
            },
            useRef: (initial: unknown) => {
              const i = refIdx++;
              if (!(i in refs)) refs[i] = { current: initial };
              return refs[i];
            },
            useState: (initial: unknown) => {
              const i = stateIdx++;
              if (!(i in states)) states[i] = initial;
              const setter = (next: unknown) => {
                states[i] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(states[i]) : next;
              };
              return [states[i], setter];
            },
            useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
              const i = effectIdx++;
              const prev = effectDeps[i];
              const changed =
                !prev || !deps || prev.length !== deps.length || deps.some((d, k) => !Object.is(d, prev[k]));
              if (changed) {
                effectDeps[i] = deps;
                pendingEffects.push({ idx: i, fn });
              }
            },
          };
        case 'react-native':
          return { AppState: appState, Platform: { OS: opts.platformOs } };
        case '@react-native-community/netinfo':
          return { __esModule: true, default: { addEventListener: () => () => undefined } };
        case 'expo-constants':
          return {
            __esModule: true,
            default: { expoConfig: { updates: { requestHeaders: { 'expo-channel-name': 'yoforex-rtx5' } } } },
          };
        case 'expo-updates':
          return updatesStub;
        case './otaReload':
          return {
            createOtaReloadCoordinator: (fn: unknown) => fn,
            runSharedOtaCheck: (fn: () => Promise<unknown>) => fn(),
            runSharedOtaFetch: (fn: () => Promise<unknown>) => fn(),
            runSharedOtaReload: (fn: () => Promise<unknown>) => fn(),
            waitForForegroundBeforeOtaReload: async () => undefined,
          };
        case './otaSessionQuiesce':
          return { prepareForOtaReload: async () => undefined, releaseOtaReloadQuiesce: () => undefined };
        case './otaSafetyGate':
          return safetyGateStub;
        case '../config/appDisplayVersion':
          return { APP_DISPLAY_VERSION: '1.57.1' };
        case './startupDiagnostics':
          return { logStartupDiagnostic: () => undefined, serializeStartupError: (e: unknown) => String(e) };
        case './networkQuality':
          return {
            isOfflineNetwork: () => false,
            isLowBandwidthNetwork: () => Boolean(opts.lowBandwidth),
            is2gCellularNetwork: () => false,
          };
        case './devicePerformanceTier':
          return {
            shouldConserveDeviceMemory: () => lowRamDevice,
            hasConfirmedHighRamDevice: () => !lowRamDevice,
            getObservedTotalDeviceRamBytes: () => (lowRamDevice ? 3 : 8) * 1024 * 1024 * 1024,
            subscribeDeviceMemoryConservation: (listener: () => void) => {
              memoryTierListeners.add(listener);
              return () => memoryTierListeners.delete(listener);
            },
          };
        case 'expo-file-system/legacy':
          return {
            getFreeDiskStorageAsync: async () =>
              opts.freeDiskBytes ?? 1024 * 1024 * 1024,
          };
        case 'expo-file-system':
          return { Paths: { availableDiskSpace: opts.freeDiskBytes ?? 1024 * 1024 * 1024 } };
        default:
          throw new Error(`Unexpected require in silent OTA test: ${specifier}`);
      }
    };

    runInNewContext(transpiled, {
      exports: moduleExports,
      module: moduleObj,
      require: stubRequire,
      process: { env: { EXPO_PUBLIC_APP_ENV: 'production', EXPO_PUBLIC_DISABLE_OTA_UPDATES: 'false' } },
      setTimeout: fakeSetTimeout,
      clearTimeout: fakeClearTimeout,
    });

    const useOtaUpdateOnLaunch = moduleObj.exports.useOtaUpdateOnLaunch as () => {
      visible: boolean;
      targetVersion: string;
      status: string;
      isStagedForNextLaunch?: boolean;
      isRollback?: boolean;
    };

    const render = () => {
      stateIdx = 0;
      refIdx = 0;
      cbIdx = 0;
      effectIdx = 0;
      pendingEffects = [];
      const ctrl = useOtaUpdateOnLaunch();
      for (const eff of pendingEffects) {
        effectCleanups[eff.idx]?.();
        const cleanup = eff.fn();
        effectCleanups[eff.idx] = typeof cleanup === 'function' ? cleanup : undefined;
      }
      return ctrl;
    };

    return {
      render,
      flushAllTimers,
      appState,
      appStateListeners,
      getFetchCalls: () => fetchCalls,
      getReloadCalls: () => reloadCalls,
      setDeferPrompt: (val: boolean) => {
        deferPrompt = val;
        safetyListeners.forEach((fn) => fn());
      },
      setHighRamConfirmed: () => {
        lowRamDevice = false;
        memoryTierListeners.forEach((fn) => fn());
      },
      cleanup: () => effectCleanups.forEach((fn) => fn?.()),
    };
  };

  for (const platformOs of ['android', 'ios'] as const) {
    // 1. High-RAM device: stages silently on launch with ZERO popup and ZERO mid-session reload.
    {
      const h = createOtaHarness({ platformOs, lowRamDevice: false });
      h.render();
      await h.flushAllTimers(1);
      let ctrl = h.render();
      assert.equal(ctrl.visible, false, `${platformOs}/high-RAM: popup must NEVER appear`);
      assert.equal(ctrl.targetVersion, '1.57.2');
      assert.equal(h.getFetchCalls(), 1, `${platformOs}/high-RAM: must silently download once`);
      assert.equal(ctrl.isStagedForNextLaunch, true);
      assert.equal(h.getReloadCalls(), 0, `${platformOs}/high-RAM: must NEVER reload mid-session`);

      // Background -> Active return still never shows a popup or reloads mid-session.
      h.appState.currentState = 'background';
      h.appStateListeners.forEach((fn) => fn('background'));
      h.appState.currentState = 'active';
      h.appStateListeners.forEach((fn) => fn('active'));
      await h.flushAllTimers(2);
      ctrl = h.render();
      assert.equal(ctrl.visible, false);
      assert.equal(h.getReloadCalls(), 0);
      h.cleanup();
    }

    // 2. Low-RAM / conserved device: skips immediate startup download (0 fetches on launch check),
    //    then stages silently once settled & idle — ZERO popup, ZERO mid-session reload.
    {
      const h = createOtaHarness({ platformOs, lowRamDevice: true });
      h.render();
      await h.flushAllTimers(1);
      let ctrl = h.render();
      assert.equal(ctrl.visible, false, `${platformOs}/low-RAM: popup must NEVER appear`);
      assert.equal(h.getFetchCalls(), 0, `${platformOs}/low-RAM: must skip foreground startup download burst`);
      assert.equal(h.getReloadCalls(), 0);

      // Once the calm 20s idle settle timer fires, it silently stages for next launch.
      await h.flushAllTimers(2);
      ctrl = h.render();
      assert.equal(ctrl.visible, false);
      assert.equal(h.getFetchCalls(), 1, `${platformOs}/low-RAM: stages silently once settled & idle`);
      assert.equal(ctrl.isStagedForNextLaunch, true);
      assert.equal(h.getReloadCalls(), 0);
      h.cleanup();
    }

    // 3. Low-RAM with active trade/gesture defers idle staging until trade/gesture ends.
    {
      const h = createOtaHarness({ platformOs, lowRamDevice: true, deferPrompt: true });
      h.render();
      await h.flushAllTimers(2);
      assert.equal(h.getFetchCalls(), 0, `${platformOs}/low-RAM busy: defers idle stage during active gesture/trade`);
      h.setDeferPrompt(false);
      await h.flushAllTimers(3);
      const ctrl = h.render();
      assert.equal(ctrl.visible, false);
      assert.equal(h.getFetchCalls(), 1, `${platformOs}/low-RAM busy: stages silently once idle`);
      assert.equal(h.getReloadCalls(), 0);
      h.cleanup();
    }

    // 4. Low disk (<150 MiB) or low bandwidth blocks silent staging safely even after settle.
    {
      const lowDisk = createOtaHarness({ platformOs, lowRamDevice: true, freeDiskBytes: 50 * 1024 * 1024 });
      lowDisk.render();
      await lowDisk.flushAllTimers(3);
      assert.equal(lowDisk.render().visible, false);
      assert.equal(lowDisk.getFetchCalls(), 0, `${platformOs}: low disk must block silent staging`);
      assert.equal(lowDisk.getReloadCalls(), 0);
      lowDisk.cleanup();

      const slowNet = createOtaHarness({ platformOs, lowRamDevice: true, lowBandwidth: true });
      slowNet.render();
      await slowNet.flushAllTimers(3);
      assert.equal(slowNet.render().visible, false);
      assert.equal(slowNet.getFetchCalls(), 0, `${platformOs}: low bandwidth must block silent staging`);
      assert.equal(slowNet.getReloadCalls(), 0);
      slowNet.cleanup();
    }

    // 5. Rollback directive stages silently without any popup or mid-session reload.
    {
      const h = createOtaHarness({ platformOs, lowRamDevice: false, isRollback: true });
      h.render();
      await h.flushAllTimers(2);
      const ctrl = h.render();
      assert.equal(ctrl.visible, false);
      assert.equal(ctrl.isRollback, true);
      assert.equal(h.getFetchCalls(), 1);
      assert.equal(h.getReloadCalls(), 0);
      h.cleanup();
    }

    // 6. High-RAM confirmation resolving AFTER launch check already saw unprobed/conserving
    //    immediately promotes from the 20s conserved timer to silent background staging on
    //    Launch #1 with ZERO popup and ZERO mid-session reload (Android #102 & iOS #43).
    {
      const h = createOtaHarness({ platformOs, lowRamDevice: true });
      h.render();
      await h.flushAllTimers(1); // Launch check discovers update while RAM is unprobed -> arms 20s timer
      assert.equal(h.getFetchCalls(), 0, `${platformOs}: waits while conserving before RAM confirms`);
      h.setHighRamConfirmed();
      await flushMicrotasks();
      const ctrl = h.render();
      assert.equal(ctrl.visible, false, `${platformOs}: popup never appears on RAM-confirmed promotion`);
      assert.equal(h.getFetchCalls(), 1, `${platformOs}: stages immediately once high RAM confirms without waiting 20s`);
      assert.equal(ctrl.isStagedForNextLaunch, true);
      assert.equal(h.getReloadCalls(), 0, `${platformOs}: NEVER reloads mid-session`);
      h.cleanup();
    }

    // 7. Single-cycle Close -> Reopen on conserved/low-RAM devices: when the user leaves the app
    //    after an update was discovered (before the 20s foreground timer fires), background entry
    //    stages `fetchUpdateAsync()` silently (NEVER `reloadAsync()`) so the very next open boots
    //    straight into the new version instead of needing 2-3 open/close cycles.
    {
      const h = createOtaHarness({ platformOs, lowRamDevice: true });
      h.render();
      await h.flushAllTimers(1); // Manifest discovered on Launch #1; foreground download deferred
      assert.equal(h.getFetchCalls(), 0);
      h.appState.currentState = 'background';
      h.appStateListeners.forEach((fn) => fn('background'));
      await flushMicrotasks();
      const ctrl = h.render();
      assert.equal(ctrl.visible, false, `${platformOs}/background stage: popup never appears`);
      assert.equal(h.getFetchCalls(), 1, `${platformOs}/background stage: stages discovered update on 1st exit`);
      assert.equal(ctrl.isStagedForNextLaunch, true);
      assert.equal(h.getReloadCalls(), 0, `${platformOs}/background stage: NEVER reloads running/backgrounded app`);
      h.cleanup();
    }

    // 8. Background exit staging still respects active-trade, low-disk, and low-bandwidth guards.
    {
      const busy = createOtaHarness({ platformOs, lowRamDevice: true, inFlightTrade: true });
      busy.render();
      await busy.flushAllTimers(1);
      busy.appState.currentState = 'background';
      busy.appStateListeners.forEach((fn) => fn('background'));
      await flushMicrotasks();
      assert.equal(busy.getFetchCalls(), 0, `${platformOs}: in-flight trade blocks background staging`);
      assert.equal(busy.getReloadCalls(), 0);
      busy.cleanup();

      const lowDiskBg = createOtaHarness({
        platformOs,
        lowRamDevice: true,
        freeDiskBytes: 50 * 1024 * 1024,
      });
      lowDiskBg.render();
      await lowDiskBg.flushAllTimers(1);
      lowDiskBg.appState.currentState = 'background';
      lowDiskBg.appStateListeners.forEach((fn) => fn('background'));
      await flushMicrotasks();
      assert.equal(lowDiskBg.getFetchCalls(), 0, `${platformOs}: low disk blocks background staging`);
      assert.equal(lowDiskBg.getReloadCalls(), 0);
      lowDiskBg.cleanup();
    }
  }
});

// Verify direct-jump OTA staging from older releases (e.g. v1.35.1 -> v1.60.2) even when a stale
// older pending update was already staged on disk, plus cellular lowBandwidth recovery and exit staging.
test('ota update jumps directly to newest manifest over stale staged updates and recovers from cellular low-bandwidth', async () => {
  const flushMicrotasks = async () => {
    for (let i = 0; i < 32; i += 1) {
      await Promise.resolve();
    }
  };

  // Pure unit checks for `isTargetOtaManifestAlreadyStaged`.
  const mod = loadOtaUpdatesModule() as unknown as {
    isTargetOtaManifestAlreadyStaged: (opts: {
      targetManifestId: string | null;
      stagedManifestId: string | null;
      prefetchedReady: boolean;
      nativePending: boolean;
    }) => boolean;
  };
  assert.equal(
    mod.isTargetOtaManifestAlreadyStaged({
      targetManifestId: 'm-1602',
      stagedManifestId: 'm-1500',
      prefetchedReady: true,
      nativePending: true,
    }),
    false,
    'Newer advertised manifest must supersede stale staged manifest',
  );
  assert.equal(
    mod.isTargetOtaManifestAlreadyStaged({
      targetManifestId: 'm-1602',
      stagedManifestId: null,
      prefetchedReady: false,
      nativePending: true,
    }),
    false,
    'Unknown native pending manifest must not block downloading a newer advertised manifest',
  );
  assert.equal(
    mod.isTargetOtaManifestAlreadyStaged({
      targetManifestId: 'm-1602',
      stagedManifestId: 'm-1602',
      prefetchedReady: true,
      nativePending: true,
    }),
    true,
    'Matching staged manifest skips redundant download',
  );

  for (const platformOs of ['android', 'ios'] as const) {
    const runDirectJumpScenario = async (scenario: 'stale-pending' | 'cellular-rtt-recovery' | 'cellular-background-exit') => {
      const states: unknown[] = [];
      const refs: Array<{ current: unknown }> = [];
      const callbacks: Array<{ fn: unknown; deps?: unknown[] }> = [];
      const effectDeps: Array<unknown[] | undefined> = [];
      const effectCleanups: Array<(() => void) | undefined> = [];
      let stateIdx = 0;
      let refIdx = 0;
      let cbIdx = 0;
      let effectIdx = 0;
      let pendingEffects: Array<{ idx: number; fn: () => void | (() => void) }> = [];

      let nextTimerId = 1;
      const timers = new Map<number, { fn: () => void; ms: number }>();
      const fakeSetTimeout = (fn: () => void, ms = 0) => {
        const id = nextTimerId++;
        timers.set(id, { fn, ms });
        return id;
      };
      const fakeClearTimeout = (id: number) => {
        timers.delete(id);
      };
      const flushAllTimers = async (rounds = 3) => {
        await flushMicrotasks();
        for (let r = 0; r < rounds; r += 1) {
          const queued = Array.from(timers.entries());
          timers.clear();
          for (const [, entry] of queued) entry.fn();
          await flushMicrotasks();
        }
      };

      const appStateListeners = new Set<(state: string) => void>();
      const appState = {
        currentState: 'active',
        addEventListener: (_event: string, listener: (state: string) => void) => {
          appStateListeners.add(listener);
          return { remove: () => appStateListeners.delete(listener) };
        },
      };

      let lowBandwidth = scenario !== 'stale-pending';
      const networkListeners = new Set<(snapshot: { isOnline: boolean; lowBandwidth: boolean; cellularGeneration: string | null }) => void>();

      let fetchCalls = 0;
      let reloadCalls = 0;
      let downloadedManifest =
        scenario === 'stale-pending'
          ? { id: 'm-1500', extra: { expoClient: { version: '1.50.0' } } }
          : undefined;
      const updatesStub = {
        channel: 'yoforex-rtx5',
        isEnabled: true,
        runtimeVersion: 'test-rv',
        latestContext: { isUpdatePending: scenario === 'stale-pending' },
        useUpdates: () => ({
          isUpdateAvailable: false,
          isUpdatePending: updatesStub.latestContext.isUpdatePending,
          downloadedUpdate: downloadedManifest ? { manifest: downloadedManifest } : undefined,
          downloadProgress: 0,
        }),
        checkForUpdateAsync: async () => ({
          isAvailable: true,
          isRollBackToEmbedded: false,
          manifest: { id: 'm-1602', extra: { expoClient: { version: '1.60.2' } } },
        }),
        fetchUpdateAsync: async () => {
          fetchCalls += 1;
          downloadedManifest = { id: 'm-1602', extra: { expoClient: { version: '1.60.2' } } };
          updatesStub.latestContext.isUpdatePending = true;
          return {
            isNew: true,
            isRollBackToEmbedded: false,
            manifest: downloadedManifest,
          };
        },
        reloadAsync: async () => {
          reloadCalls += 1;
        },
      };

      const transpiled = ts.transpileModule(otaSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      }).outputText;

      const moduleExports: Record<string, unknown> = {};
      const moduleObj = { exports: moduleExports };
      const stubRequire = (specifier: string) => {
        switch (specifier) {
          case 'react':
            return {
              useCallback: (fn: unknown, deps?: unknown[]) => {
                const i = cbIdx++;
                const prev = callbacks[i];
                const changed =
                  !prev || !prev.deps || !deps || prev.deps.length !== deps.length || deps.some((d, k) => !Object.is(d, prev.deps![k]));
                if (changed) callbacks[i] = { fn, deps };
                return callbacks[i].fn;
              },
              useRef: (initial: unknown) => {
                const i = refIdx++;
                if (!(i in refs)) refs[i] = { current: initial };
                return refs[i];
              },
              useState: (initial: unknown) => {
                const i = stateIdx++;
                if (!(i in states)) states[i] = initial;
                const setter = (next: unknown) => {
                  states[i] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(states[i]) : next;
                };
                return [states[i], setter];
              },
              useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
                const i = effectIdx++;
                const prev = effectDeps[i];
                const changed =
                  !prev || !deps || prev.length !== deps.length || deps.some((d, k) => !Object.is(d, prev[k]));
                if (changed) {
                  effectDeps[i] = deps;
                  pendingEffects.push({ idx: i, fn });
                }
              },
            };
          case 'react-native':
            return { AppState: appState, Platform: { OS: platformOs } };
          case '@react-native-community/netinfo':
            return { __esModule: true, default: { addEventListener: () => () => undefined } };
          case 'expo-constants':
            return {
              __esModule: true,
              default: { expoConfig: { updates: { requestHeaders: { 'expo-channel-name': 'yoforex-rtx5' } } } },
            };
          case 'expo-updates':
            return updatesStub;
          case './otaReload':
            return {
              createOtaReloadCoordinator: (fn: unknown) => fn,
              runSharedOtaCheck: (fn: () => Promise<unknown>) => fn(),
              runSharedOtaFetch: (fn: () => Promise<unknown>) => fn(),
              runSharedOtaReload: (fn: () => Promise<unknown>) => fn(),
              waitForForegroundBeforeOtaReload: async () => undefined,
            };
          case './otaSessionQuiesce':
            return { prepareForOtaReload: async () => undefined, releaseOtaReloadQuiesce: () => undefined };
          case './otaSafetyGate':
            return {
              shouldDeferOtaPrompt: () => false,
              hasInFlightTradingOrAuthWork: () => false,
              subscribeOtaSafetyGate: () => () => undefined,
            };
          case '../config/appDisplayVersion':
            return { APP_DISPLAY_VERSION: '1.35.1' };
          case './startupDiagnostics':
            return { logStartupDiagnostic: () => undefined, serializeStartupError: (e: unknown) => String(e) };
          case './networkQuality':
            return {
              isOfflineNetwork: () => false,
              isLowBandwidthNetwork: () => lowBandwidth,
              is2gCellularNetwork: () => false,
              subscribeNetworkQuality: (listener: (snapshot: { isOnline: boolean; lowBandwidth: boolean; cellularGeneration: string | null }) => void) => {
                networkListeners.add(listener);
                return () => networkListeners.delete(listener);
              },
            };
          case './devicePerformanceTier':
            return {
              shouldConserveDeviceMemory: () => false,
              hasConfirmedHighRamDevice: () => true,
              getObservedTotalDeviceRamBytes: () => 8 * 1024 * 1024 * 1024,
              subscribeDeviceMemoryConservation: () => () => undefined,
            };
          case 'expo-file-system/legacy':
            return { getFreeDiskStorageAsync: async () => 1024 * 1024 * 1024 };
          case 'expo-file-system':
            return { Paths: { availableDiskSpace: 1024 * 1024 * 1024 } };
          default:
            throw new Error(`Unexpected require in direct-jump OTA test: ${specifier}`);
        }
      };

      runInNewContext(transpiled, {
        exports: moduleExports,
        module: moduleObj,
        require: stubRequire,
        process: { env: { EXPO_PUBLIC_APP_ENV: 'production', EXPO_PUBLIC_DISABLE_OTA_UPDATES: 'false' } },
        setTimeout: fakeSetTimeout,
        clearTimeout: fakeClearTimeout,
      });

      const useOtaUpdateOnLaunch = moduleObj.exports.useOtaUpdateOnLaunch as () => {
        visible: boolean;
        targetVersion: string;
        isStagedForNextLaunch?: boolean;
      };

      const render = () => {
        stateIdx = 0;
        refIdx = 0;
        cbIdx = 0;
        effectIdx = 0;
        pendingEffects = [];
        const ctrl = useOtaUpdateOnLaunch();
        for (const eff of pendingEffects) {
          effectCleanups[eff.idx]?.();
          const cleanup = eff.fn();
          effectCleanups[eff.idx] = typeof cleanup === 'function' ? cleanup : undefined;
        }
        return ctrl;
      };

      render();
      await flushAllTimers(1);

      if (scenario === 'stale-pending') {
        const ctrl = render();
        assert.equal(ctrl.visible, false);
        assert.equal(ctrl.targetVersion, '1.60.2');
        assert.equal(fetchCalls, 1, `${platformOs}: stale pending v1.50.0 must be superseded directly by v1.60.2`);
        assert.equal(ctrl.isStagedForNextLaunch, true);
        assert.equal(reloadCalls, 0);
      } else if (scenario === 'cellular-rtt-recovery') {
        assert.equal(fetchCalls, 0, `${platformOs}: foreground high-RTT cellular defers initial download`);
        lowBandwidth = false;
        networkListeners.forEach((fn) => fn({ isOnline: true, lowBandwidth: false, cellularGeneration: '4g' }));
        await flushMicrotasks();
        const ctrl = render();
        assert.equal(ctrl.visible, false);
        assert.equal(fetchCalls, 1, `${platformOs}: clearing transient RTT lowBandwidth resumes staging automatically`);
        assert.equal(ctrl.isStagedForNextLaunch, true);
        assert.equal(reloadCalls, 0);
      } else {
        assert.equal(fetchCalls, 0, `${platformOs}: foreground elevated-RTT cellular defers download`);
        appState.currentState = 'background';
        appStateListeners.forEach((fn) => fn('background'));
        await flushMicrotasks();
        const ctrl = render();
        assert.equal(ctrl.visible, false);
        assert.equal(fetchCalls, 1, `${platformOs}: background exit stages v1.60.2 on online 4G/5G cellular`);
        assert.equal(ctrl.isStagedForNextLaunch, true);
        assert.equal(reloadCalls, 0);
      }

      effectCleanups.forEach((fn) => fn?.());
    };

    await runDirectJumpScenario('stale-pending');
    await runDirectJumpScenario('cellular-rtt-recovery');
    await runDirectJumpScenario('cellular-background-exit');
  }

  // Confirmed 5G/4G cellular with transient startup RTT/timeouts stages automatically in foreground
  // after the calm 4s idle settle (instead of waiting forever for a background download iOS kills),
  // AND a transient cold-start launch check failure auto-retries once while online.
  for (const platformOs of ['android', 'ios'] as const) {
    const states: unknown[] = [];
    const refs: Array<{ current: unknown }> = [];
    const callbacks: Array<{ fn: unknown; deps?: unknown[] }> = [];
    const effectDeps: Array<unknown[] | undefined> = [];
    const effectCleanups: Array<(() => void) | undefined> = [];
    let stateIdx = 0;
    let refIdx = 0;
    let cbIdx = 0;
    let effectIdx = 0;
    let pendingEffects: Array<{ idx: number; fn: () => void | (() => void) }> = [];

    let nextTimerId = 1;
    const timers = new Map<number, { fn: () => void; ms: number }>();
    const fakeSetTimeout = (fn: () => void, ms = 0) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    };
    const fakeClearTimeout = (id: number) => {
      timers.delete(id);
    };
    const flushAllTimers = async (rounds = 4) => {
      await flushMicrotasks();
      for (let r = 0; r < rounds; r += 1) {
        const queued = Array.from(timers.entries());
        timers.clear();
        for (const [, entry] of queued) entry.fn();
        await flushMicrotasks();
      }
    };

    let checkCalls = 0;
    let fetchCalls = 0;
    let reloadCalls = 0;
    const updatesStub = {
      channel: 'yoforex-rtx5',
      isEnabled: true,
      runtimeVersion: 'test-rv',
      latestContext: { isUpdatePending: false },
      useUpdates: () => ({
        isUpdateAvailable: false,
        isUpdatePending: updatesStub.latestContext.isUpdatePending,
        downloadProgress: 0,
      }),
      checkForUpdateAsync: async () => {
        checkCalls += 1;
        // Simulate 1st cold-start 5G check failing transiently, then succeeding on bounded auto-retry.
        if (checkCalls === 1) {
          throw new Error('Transient cold-start 5G TLS error');
        }
        return {
          isAvailable: true,
          isRollBackToEmbedded: false,
          manifest: { id: 'm-1652', extra: { expoClient: { version: '1.65.2' } } },
        };
      },
      fetchUpdateAsync: async () => {
        fetchCalls += 1;
        updatesStub.latestContext.isUpdatePending = true;
        return {
          isNew: true,
          isRollBackToEmbedded: false,
          manifest: { id: 'm-1652', extra: { expoClient: { version: '1.65.2' } } },
        };
      },
      reloadAsync: async () => {
        reloadCalls += 1;
      },
    };

    const transpiled = ts.transpileModule(otaSource, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;

    const moduleExports: Record<string, unknown> = {};
    const moduleObj = { exports: moduleExports };
    const stubRequire = (specifier: string) => {
      switch (specifier) {
        case 'react':
          return {
            useCallback: (fn: unknown, deps?: unknown[]) => {
              const i = cbIdx++;
              const prev = callbacks[i];
              const changed =
                !prev || !prev.deps || !deps || prev.deps.length !== deps.length || deps.some((d, k) => !Object.is(d, prev.deps![k]));
              if (changed) callbacks[i] = { fn, deps };
              return callbacks[i].fn;
            },
            useRef: (initial: unknown) => {
              const i = refIdx++;
              if (!(i in refs)) refs[i] = { current: initial };
              return refs[i];
            },
            useState: (initial: unknown) => {
              const i = stateIdx++;
              if (!(i in states)) states[i] = initial;
              const setter = (next: unknown) => {
                states[i] = typeof next === 'function' ? (next as (prev: unknown) => unknown)(states[i]) : next;
              };
              return [states[i], setter];
            },
            useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
              const i = effectIdx++;
              const prev = effectDeps[i];
              const changed =
                !prev || !deps || prev.length !== deps.length || deps.some((d, k) => !Object.is(d, prev[k]));
              if (changed) {
                effectDeps[i] = deps;
                pendingEffects.push({ idx: i, fn });
              }
            },
          };
        case 'react-native':
          return {
            AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
            Platform: { OS: platformOs },
          };
        case '@react-native-community/netinfo':
          return { __esModule: true, default: { addEventListener: () => () => undefined } };
        case 'expo-constants':
          return {
            __esModule: true,
            default: { expoConfig: { updates: { requestHeaders: { 'expo-channel-name': 'yoforex-rtx5' } } } },
          };
        case 'expo-updates':
          return updatesStub;
        case './otaReload':
          return {
            createOtaReloadCoordinator: (fn: unknown) => fn,
            runSharedOtaCheck: (fn: () => Promise<unknown>) => fn(),
            runSharedOtaFetch: (fn: () => Promise<unknown>) => fn(),
            runSharedOtaReload: (fn: () => Promise<unknown>) => fn(),
            waitForForegroundBeforeOtaReload: async () => undefined,
          };
        case './otaSessionQuiesce':
          return { prepareForOtaReload: async () => undefined, releaseOtaReloadQuiesce: () => undefined };
        case './otaSafetyGate':
          return {
            shouldDeferOtaPrompt: () => false,
            hasInFlightTradingOrAuthWork: () => false,
            subscribeOtaSafetyGate: () => () => undefined,
          };
        case '../config/appDisplayVersion':
          return { APP_DISPLAY_VERSION: '1.65.1' };
        case './startupDiagnostics':
          return { logStartupDiagnostic: () => undefined, serializeStartupError: (e: unknown) => String(e) };
        case './networkQuality':
          return {
            isOfflineNetwork: () => false,
            isLowBandwidthNetwork: () => true,
            is2gCellularNetwork: () => false,
            getNetworkQualitySnapshot: () => ({
              isOnline: true,
              connectionType: 'cellular',
              cellularGeneration: '5g',
              lowBandwidth: true,
            }),
            subscribeNetworkQuality: () => () => undefined,
          };
        case './devicePerformanceTier':
          return {
            shouldConserveDeviceMemory: () => false,
            hasConfirmedHighRamDevice: () => false, // Simulate unprobed iOS Build #43 / 4 GB iPhone
            getObservedTotalDeviceRamBytes: () => null,
            subscribeDeviceMemoryConservation: () => () => undefined,
          };
        case 'expo-file-system/legacy':
          return { getFreeDiskStorageAsync: async () => 1024 * 1024 * 1024 };
        case 'expo-file-system':
          return { Paths: { availableDiskSpace: 1024 * 1024 * 1024 } };
        default:
          throw new Error(`Unexpected require in 5G silent OTA test: ${specifier}`);
      }
    };

    runInNewContext(transpiled, {
      exports: moduleExports,
      module: moduleObj,
      require: stubRequire,
      process: { env: { EXPO_PUBLIC_APP_ENV: 'production', EXPO_PUBLIC_DISABLE_OTA_UPDATES: 'false' } },
      setTimeout: fakeSetTimeout,
      clearTimeout: fakeClearTimeout,
    });

    const useOtaUpdateOnLaunch = moduleObj.exports.useOtaUpdateOnLaunch as () => {
      visible: boolean;
      targetVersion: string;
      isStagedForNextLaunch?: boolean;
    };

    const render = () => {
      stateIdx = 0;
      refIdx = 0;
      cbIdx = 0;
      effectIdx = 0;
      pendingEffects = [];
      const ctrl = useOtaUpdateOnLaunch();
      for (const eff of pendingEffects) {
        effectCleanups[eff.idx]?.();
        const cleanup = eff.fn();
        effectCleanups[eff.idx] = typeof cleanup === 'function' ? cleanup : undefined;
      }
      return ctrl;
    };

    render();
    await flushAllTimers(4);
    const ctrl = render();
    assert.equal(ctrl.visible, false, `${platformOs}/5G transient: popup must never appear`);
    assert.equal(checkCalls >= 2, true, `${platformOs}/5G transient: failed launch check must auto-retry once while online`);
    assert.equal(fetchCalls, 1, `${platformOs}/5G transient: confirmed 5G link must stage silently in foreground on Launch #1`);
    assert.equal(ctrl.isStagedForNextLaunch, true);
    assert.equal(reloadCalls, 0, `${platformOs}/5G transient: never reload mid-session`);
    effectCleanups.forEach((fn) => fn?.());
  }
});
