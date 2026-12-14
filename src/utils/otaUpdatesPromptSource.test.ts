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
