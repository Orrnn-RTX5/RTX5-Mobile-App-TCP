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
        return { createOtaReloadCoordinator: (fn: unknown) => fn };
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
test('ota update silent background mode stages update with zero popup UI and auto-applies on next launch', () => {
  assert.match(otaSource, /const OTA_SILENT_BACKGROUND_AUTO_APPLY = true;/);
  assert.match(
    otaSource,
    /if \(OTA_SILENT_BACKGROUND_AUTO_APPLY\) \{\s*needsNextLaunchStageRef\.current = true;\s*return;\s*\}/,
  );
  assert.match(
    otaSource,
    /else if \(OTA_SILENT_BACKGROUND_AUTO_APPLY\) \{\s*needsNextLaunchStageRef\.current = true;\s*if \(!isOffline && !is2g\) \{[\s\S]*?void tryStartSilentBackgroundPrefetch\(\);\s*\}\s*\}/,
  );
  assert.match(
    otaSource,
    /if \(OTA_SILENT_BACKGROUND_AUTO_APPLY\) \{\s*if \(!pending && updateState\.isUpdateAvailable\) \{\s*scheduleSilentStageForNextLaunch\(\);\s*\}\s*return;\s*\}/,
  );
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
  // (`installLatestUpdate`) keeps calling `fetchUpdateAsync()` directly.
  assert.match(otaSource, /const tryStartSilentBackgroundPrefetch = useCallback/);
  assert.match(otaSource, /void tryStartSilentBackgroundPrefetch\(\);/);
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

// Deterministic runtime behavioral proof across BOTH Android and iOS:
// 1. Update becomes available ->
//    - high-RAM devices: NO modal popup (`visible: false`, `status: 'idle'`),
//      `Updates.fetchUpdateAsync()` downloads & persists silently in the
//      background (`isUpdatePending = true`), `Updates.reloadAsync()` NEVER
//      called mid-session.
//    - conserved/low-RAM devices: the gated silent prefetch defers the
//      foreground download entirely (0 fetch calls, nothing staged) while the
//      popup/reload guarantees hold identically.
// 2. Switching apps (`background` -> `active`) NEVER shows any popup or forces a reload.
// 3. If the initial silent download fails (transient network drop), NO error popup appears;
//    when connectivity/foreground recovers, `Updates.fetchUpdateAsync()` retries silently
//    and stages the update for automatic activation on the next cold app launch.
test('ota update silent background runtime flow never shows popup or reloads mid-session on Android and iOS', async () => {
  const flushMicrotasks = async () => {
    for (let i = 0; i < 24; i += 1) {
      await Promise.resolve();
    }
  };

  for (const platformOs of ['android', 'ios'] as const) {
    for (const lowRamDevice of [false, true] as const) {
      // -----------------------------------------------------------------------
      // Scenario A: Update available -> silent background fetchUpdateAsync() ->
      //             zero popup UI, zero mid-session reload, stays silent across
      //             background/foreground transitions, READY for next cold launch.
      // -----------------------------------------------------------------------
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
      const flushAllTimers = async () => {
        const queued = Array.from(timers.entries());
        timers.clear();
        for (const [, entry] of queued) {
          entry.fn();
        }
        await flushMicrotasks();
      };

      const appStateListeners = new Set<(state: string) => void>();
      const appState = {
        currentState: 'active',
        addEventListener: (_event: string, listener: (state: string) => void) => {
          appStateListeners.add(listener);
          return { remove: () => appStateListeners.delete(listener) };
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
          isUpdateAvailable: true,
          isUpdatePending: updatesStub.latestContext.isUpdatePending,
          downloadProgress: 0,
        }),
        checkForUpdateAsync: async () => ({
          isAvailable: true,
          isRollBackToEmbedded: false,
          manifest: { id: 'm-1404', extra: { expoClient: { version: '1.40.4' } } },
        }),
        fetchUpdateAsync: async () => {
          fetchCalls += 1;
          updatesStub.latestContext.isUpdatePending = true;
          return {
            isNew: true,
            isRollBackToEmbedded: false,
            manifest: { id: 'm-1404', extra: { expoClient: { version: '1.40.4' } } },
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
                if (changed) {
                  callbacks[i] = { fn, deps };
                }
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
              runSharedOtaReload: (fn: () => Promise<unknown>) => fn(),
              waitForForegroundBeforeOtaReload: async () => undefined,
            };
          case './otaSessionQuiesce':
            return { prepareForOtaReload: async () => undefined, releaseOtaReloadQuiesce: () => undefined };
          case '../config/appDisplayVersion':
            return { APP_DISPLAY_VERSION: '1.40.3' };
          case './startupDiagnostics':
            return { logStartupDiagnostic: () => undefined, serializeStartupError: (e: unknown) => String(e) };
          case './networkQuality':
            return { isOfflineNetwork: () => false, isLowBandwidthNetwork: () => false, is2gCellularNetwork: () => false };
          case './devicePerformanceTier':
            return {
              shouldConserveDeviceMemory: () => lowRamDevice,
              hasConfirmedHighRamDevice: () => !lowRamDevice,
              getObservedTotalDeviceRamBytes: () => (lowRamDevice ? 3 : 8) * 1024 * 1024 * 1024,
              subscribeDeviceMemoryConservation: () => () => undefined,
            };
          default:
            throw new Error(`Unexpected require in runtime test: ${specifier}`);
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
        status: string;
        onInstall: () => void;
        onDismiss: () => void;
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

      const label = `${platformOs}/${lowRamDevice ? 'low-ram' : 'high-ram'}`;

      // Launch check runs -> silently stages update via fetchUpdateAsync(), NEVER shows popup!
      render();
      await flushAllTimers();
      let ctrl = render();
      assert.equal(ctrl.visible, false, `${label}: OTA popup must NEVER show while user is running the app`);
      assert.equal(ctrl.status, 'idle');
      if (lowRamDevice) {
        // Gated silent prefetch (`RTX5-MOBILE-2C`): conserved/low-RAM devices defer
        // the foreground download entirely; the update stays flagged for staging
        // on a later foreground/NetInfo recovery instead of bursting 15 MB now.
        assert.equal(fetchCalls, 0, `${label}: conserved device must NOT download silently in foreground`);
        assert.equal(updatesStub.latestContext.isUpdatePending, false, `${label}: conserved device stages nothing yet`);
      } else {
        assert.equal(fetchCalls, 1, `${label}: update must download silently once in background`);
        assert.equal(updatesStub.latestContext.isUpdatePending, true, `${label}: update must persist READY for next cold launch`);
      }
      assert.equal(reloadCalls, 0, `${label}: must NEVER reload mid-session`);

      // Background -> foreground transitions keep popup hidden and never trigger mid-session reload.
      appState.currentState = 'background';
      appStateListeners.forEach((fn) => fn('background'));
      appState.currentState = 'active';
      appStateListeners.forEach((fn) => fn('active'));
      await flushAllTimers();
      ctrl = render();
      assert.equal(ctrl.visible, false, `${label}: foreground resume must never show OTA popup`);
      assert.equal(reloadCalls, 0, `${label}: foreground resume must never reload mid-session`);

      effectCleanups.forEach((fn) => fn?.());
    }

    // -------------------------------------------------------------------------
    // Scenario B: First silent fetchUpdateAsync() fails (transient network drop)
    //             -> NO error popup is shown -> NetInfo online recovery silently
    //             retries fetchUpdateAsync() and persists update for next launch.
    // -------------------------------------------------------------------------
    {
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
      const timers = new Map<number, () => void>();
      const fakeSetTimeout = (fn: () => void) => {
        const id = nextTimerId++;
        timers.set(id, fn);
        return id;
      };
      const fakeClearTimeout = (id: number) => {
        timers.delete(id);
      };
      const flushAllTimers = async () => {
        const queued = Array.from(timers.values());
        timers.clear();
        for (const fn of queued) fn();
        await flushMicrotasks();
      };

      const netInfoListeners = new Set<(state: Record<string, unknown>) => void>();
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
        checkForUpdateAsync: async () => ({
          isAvailable: true,
          isRollBackToEmbedded: false,
          manifest: { id: 'm-1404', extra: { expoClient: { version: '1.40.4' } } },
        }),
        fetchUpdateAsync: async () => {
          fetchCalls += 1;
          if (fetchCalls === 1) {
            throw new Error('transient network drop');
          }
          updatesStub.latestContext.isUpdatePending = true;
          return {
            isNew: true,
            isRollBackToEmbedded: false,
            manifest: { id: 'm-1404', extra: { expoClient: { version: '1.40.4' } } },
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
                if (changed) {
                  callbacks[i] = { fn, deps };
                }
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
            return {
              __esModule: true,
              default: {
                addEventListener: (listener: (state: Record<string, unknown>) => void) => {
                  netInfoListeners.add(listener);
                  return () => netInfoListeners.delete(listener);
                },
              },
            };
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
              runSharedOtaReload: (fn: () => Promise<unknown>) => fn(),
              waitForForegroundBeforeOtaReload: async () => undefined,
            };
          case './otaSessionQuiesce':
            return { prepareForOtaReload: async () => undefined, releaseOtaReloadQuiesce: () => undefined };
          case '../config/appDisplayVersion':
            return { APP_DISPLAY_VERSION: '1.40.3' };
          case './startupDiagnostics':
            return { logStartupDiagnostic: () => undefined, serializeStartupError: (e: unknown) => String(e) };
          case './networkQuality':
            return { isOfflineNetwork: () => false, isLowBandwidthNetwork: () => false, is2gCellularNetwork: () => false };
          case './devicePerformanceTier':
            return {
              shouldConserveDeviceMemory: () => false,
              hasConfirmedHighRamDevice: () => true,
              getObservedTotalDeviceRamBytes: () => 8 * 1024 * 1024 * 1024,
              subscribeDeviceMemoryConservation: () => () => undefined,
            };
          default:
            throw new Error(`Unexpected require in runtime test B: ${specifier}`);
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
        status: string;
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
      await flushAllTimers();
      let ctrl = render();
      assert.equal(fetchCalls, 1, `${platformOs}: initial silent fetch ran`);
      assert.equal(updatesStub.latestContext.isUpdatePending, false);
      assert.equal(ctrl.visible, false, `${platformOs}: transient fetch failure must never show error popup`);

      // Network recovers -> silent retry downloads and stages update for next cold launch.
      netInfoListeners.forEach((fn) => fn({ isConnected: true, isInternetReachable: true, type: 'wifi' }));
      await flushAllTimers();
      ctrl = render();
      assert.equal(fetchCalls, 2, `${platformOs}: NetInfo recovery silently retries failed background stage`);
      assert.equal(updatesStub.latestContext.isUpdatePending, true, `${platformOs}: update staged READY after recovery`);
      assert.equal(ctrl.visible, false, `${platformOs}: popup remains hidden after silent recovery`);
      assert.equal(reloadCalls, 0, `${platformOs}: silent recovery never forces mid-session reload`);

      effectCleanups.forEach((fn) => fn?.());
    }
  }
});
