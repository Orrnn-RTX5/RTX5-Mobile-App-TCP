// =============================================================================
// FILE: src/features/settings/bugReportDeviceIdentity.test.ts
//
// WHAT THIS FILE DOES (in simple words):
// Unit + isolated VM runtime tests verifying OTA-safe mobile device model
// detection (`os` field) and live OTA display version (`app_version` field)
// across Android, iOS (warm & cold-start async probe), iPad, Simulator, and Web,
// plus end-to-end payload compatibility with `buildBugReportPayload`.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  BUG_REPORT_TEXT_BOUNDS,
  buildBugReportPayload,
  sanitizeBugReportContext,
  utf8Bytes,
  type BugReportContext,
  type BugReportOptions,
} from '../../api/bugReports';
import { APP_DISPLAY_VERSION } from '../../config/appDisplayVersion';
import {
  __resetMemoryDiagnosticsProbeForTests,
  getCachedNativeDeviceIdentity,
  probeNativeDeviceIdentityOnce,
} from '../../services/memoryDiagnostics';
import {
  formatAndroidDeviceLabel,
  formatBugReportAppVersion,
  formatBugReportOsValue,
  formatIosDeviceLabel,
  resolveAppleMarketingModelName,
} from './bugReportDeviceIdentity';

const formOptions: BugReportOptions = {
  categories: [{ value: 'other', label: 'Other' }],
  severities: [{ value: 'medium', label: 'Medium' }],
  enabled: true,
  maxAttachments: 5,
  maxFileBytes: 10_485_760,
};

function loadRealBugReportRuntime(options: {
  platformOs: 'android' | 'ios' | 'web';
  platformVersion?: string | number;
  platformConstants?: Record<string, unknown>;
  constantsDeviceName?: string;
  nativeApplicationVersion?: string | null;
  nativeBuildVersion?: string | null;
  cachedIdentity?: { deviceModel: string | null; deviceBrand: string | null };
  probedIdentity?: { deviceModel: string | null; deviceBrand: string | null };
}) {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/settings/bugReportRuntime.ts'),
    'utf8',
  );
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  let cached = options.cachedIdentity ?? { deviceModel: null, deviceBrand: null };
  let probeCalls = 0;
  let sentryInitCalls = 0;

  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };

  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case 'expo-application':
        return {
          nativeApplicationVersion: options.nativeApplicationVersion ?? '1.1.64',
          nativeBuildVersion: options.nativeBuildVersion ?? '102',
        };
      case 'expo-constants':
        return {
          default: {
            expoConfig: { version: '1.1.64' },
            deviceName: options.constantsDeviceName,
          },
        };
      case 'react-native':
        return {
          Dimensions: {
            get: () => ({ width: 390, height: 844, scale: 3 }),
          },
          Platform: {
            OS: options.platformOs,
            Version: options.platformVersion ?? (options.platformOs === 'android' ? 34 : '18.2'),
            constants: options.platformConstants ?? {},
          },
        };
      case '../../api/bugReports':
        return { sanitizeBugReportContext };
      case '../../config/appDisplayVersion':
        return { APP_DISPLAY_VERSION };
      case '../../market/feedHealthRuntime':
        return { getFeedHealthSnapshot: () => ({ status: 'healthy' }) };
      case '../../services/memoryDiagnostics':
        return {
          getCachedNativeDeviceIdentity: () => cached,
          probeNativeDeviceIdentityOnce: async () => {
            probeCalls += 1;
            if (options.probedIdentity) {
              cached = options.probedIdentity;
            }
            return cached;
          },
        };
      case '../../services/sentry':
        return {
          ensureSentryInitialized: () => {
            sentryInitCalls += 1;
          },
        };
      case '../../state/activeBrokerSession':
        return { captureActiveBrokerSession: () => null };
      case '../../state/tradingState':
        return {
          useTradingState: {
            getState: () => ({ quotes: { EURUSD: { lastReceivedAt: Date.now() - 250 } } }),
          },
        };
      case '../../state/userPreferences':
        return {
          useUserPreferences: {
            getState: () => ({ chartSymbol: 'EURUSD', chartTimeframe: 'M15' }),
          },
        };
      case '../../ui/components/sidebarDestinationHostController':
        return {
          sidebarDestinationController: {
            getSnapshot: () => ({ activePath: null }),
          },
        };
      case './bugReportDeviceIdentity':
        return { formatBugReportAppVersion, formatBugReportOsValue };
      case './bugReportDraftState':
        return {
          readBugReportDraft: () => undefined,
          saveBugReportDraft: () => undefined,
          clearBugReportDraft: () => undefined,
        };
      default:
        throw new Error(`Unexpected require in bugReportRuntime test: ${specifier}`);
    }
  };

  runInNewContext(transpiled, {
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
    console,
    Date,
    Intl,
    Math,
    Promise,
  });

  const exportsTyped = moduleObj.exports as {
    captureBugReportContext: (pathname: string) => BugReportContext;
    enrichBugReportContextWithDeviceModel: (
      context?: BugReportContext,
      opts?: { timeoutMs?: number },
    ) => Promise<BugReportContext | undefined>;
    primeBugReportContext: (pathname: string) => void;
    takeBugReportContext: (pathname: string) => BugReportContext;
  };

  return {
    ...exportsTyped,
    getProbeCalls: () => probeCalls,
    getSentryInitCalls: () => sentryInitCalls,
  };
}

test('formatAndroidDeviceLabel normalizes brand casing, deduplicates prefixes, and handles fallbacks', () => {
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'samsung', manufacturer: 'samsung', model: 'SM-S928B' }),
    'Samsung SM-S928B',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'google', manufacturer: 'Google', model: 'Pixel 8' }),
    'Google Pixel 8',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'OnePlus', manufacturer: 'OnePlus', model: 'CPH2449' }),
    'OnePlus CPH2449',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'OPPO', manufacturer: 'OPPO', model: 'CPH2527' }),
    'OPPO CPH2527',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'iQOO', manufacturer: 'vivo', model: 'I2301' }),
    'iQOO I2301',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'Redmi', manufacturer: 'Xiaomi', model: 'Redmi Note 13' }),
    'Redmi Note 13',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'TECNO', manufacturer: 'TECNO', model: 'TECNO BG7' }),
    'TECNO BG7',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'unknown', manufacturer: 'samsung', model: 'SM-A546E' }),
    'Samsung SM-A546E',
  );
  assert.equal(
    formatAndroidDeviceLabel({ brand: 'generic', manufacturer: 'unknown', model: '  ' }),
    null,
  );
});

test('formatIosDeviceLabel maps Apple identifiers, preserves future IDs, and ignores simulator placeholders', () => {
  assert.equal(resolveAppleMarketingModelName('iPhone16,1'), 'iPhone 15 Pro');
  assert.equal(resolveAppleMarketingModelName('iPhone17,2'), 'iPhone 16 Pro Max');
  assert.equal(resolveAppleMarketingModelName('iPhone18,1'), 'iPhone 17 Pro');
  assert.equal(resolveAppleMarketingModelName('iPad16,6'), 'iPad Pro 13-inch (M4)');
  assert.equal(resolveAppleMarketingModelName('iPhone99,1'), null);

  assert.deepEqual(formatIosDeviceLabel({ deviceModel: 'iPhone16,1', interfaceIdiom: 'phone' }), {
    label: 'iPhone 15 Pro (iPhone16,1)',
    isHardwareResolved: true,
  });
  assert.deepEqual(formatIosDeviceLabel({ deviceModel: 'iPhone19,2', interfaceIdiom: 'phone' }), {
    label: 'iPhone19,2',
    isHardwareResolved: true,
  });
  assert.deepEqual(formatIosDeviceLabel({ deviceModel: null, interfaceIdiom: 'phone' }), {
    label: 'iPhone',
    isHardwareResolved: false,
  });
  assert.deepEqual(formatIosDeviceLabel({ deviceModel: 'arm64', interfaceIdiom: 'pad' }), {
    label: 'iPad',
    isHardwareResolved: false,
  });
  assert.deepEqual(formatIosDeviceLabel({ deviceModel: 'iPhone', interfaceIdiom: 'phone' }), {
    label: 'iPhone',
    isHardwareResolved: false,
  });
});

test('formatBugReportOsValue formats Android, iOS, iPad, and Web cleanly within 64 UTF-8 bytes', () => {
  assert.deepEqual(
    formatBugReportOsValue({
      platformOs: 'android',
      osVersion: '14',
      androidBrand: 'samsung',
      androidModel: 'SM-S928B',
    }),
    { os: 'Android 14 · Samsung SM-S928B', needsAsyncHardwareProbe: false },
  );

  assert.deepEqual(
    formatBugReportOsValue({
      platformOs: 'ios',
      osVersion: '18.2',
      nativeDeviceModel: 'iPhone16,1',
      iosInterfaceIdiom: 'phone',
    }),
    { os: 'iOS 18.2 · iPhone 15 Pro (iPhone16,1)', needsAsyncHardwareProbe: false },
  );

  const ipadResult = formatBugReportOsValue({
    platformOs: 'ios',
    osVersion: '18.2.1',
    nativeDeviceModel: 'iPad14,6',
    iosInterfaceIdiom: 'pad',
  });
  assert.equal(ipadResult.os, 'iOS 18.2.1 · iPad Pro 12.9-inch (6th gen) (iPad14,6)');
  assert.equal(ipadResult.needsAsyncHardwareProbe, false);
  assert.ok(utf8Bytes(ipadResult.os!) <= BUG_REPORT_TEXT_BOUNDS.os);

  const longAndroid = formatBugReportOsValue({
    platformOs: 'android',
    osVersion: '15',
    androidBrand: 'UltraLongBrandName',
    androidModel: 'SuperLongModelIdentifier-5G-Global-Edition-2026-Extra-Long',
  });
  assert.ok(longAndroid.os);
  assert.ok(utf8Bytes(longAndroid.os!) <= BUG_REPORT_TEXT_BOUNDS.os);

  assert.deepEqual(formatBugReportOsValue({ platformOs: 'web', osVersion: '1.0' }), {
    os: undefined,
    needsAsyncHardwareProbe: false,
  });
});

test('formatBugReportAppVersion prefers live OTA display version with native build number', () => {
  assert.equal(
    formatBugReportAppVersion({
      displayVersion: '1.58.1',
      nativeVersion: '1.1.64',
      nativeBuild: '102',
    }),
    'RTX Mobile 1.58.1 (build 102)',
  );
  assert.equal(
    formatBugReportAppVersion({
      displayVersion: '1.58.1',
      nativeVersion: '1.1.70',
      nativeBuild: '43',
    }),
    'RTX Mobile 1.58.1 (build 43)',
  );
  assert.equal(
    formatBugReportAppVersion({
      displayVersion: '',
      nativeVersion: '1.1.64',
      nativeBuild: '102',
    }),
    'RTX Mobile 1.1.64 (build 102)',
  );
  assert.equal(
    formatBugReportAppVersion({
      displayVersion: '1.58.1',
      nativeVersion: '1.1.64',
      nativeBuild: null,
    }),
    'RTX Mobile 1.58.1',
  );
  assert.equal(
    formatBugReportAppVersion({ displayVersion: null, nativeVersion: null, nativeBuild: '102' }),
    undefined,
  );
});

test('Android bugReportRuntime captures OS + device model and live OTA app_version synchronously with zero async probe', async () => {
  const runtime = loadRealBugReportRuntime({
    platformOs: 'android',
    platformVersion: 34,
    platformConstants: { Release: '14', Brand: 'samsung', Manufacturer: 'samsung', Model: 'SM-S928B' },
    nativeApplicationVersion: '1.1.64',
    nativeBuildVersion: '102',
  });

  const context = runtime.captureBugReportContext('/chart');
  assert.equal(context.os, 'Android 14 · Samsung SM-S928B');
  assert.equal(context.app_version, `RTX Mobile ${APP_DISPLAY_VERSION} (build 102)`);
  assert.equal(context.browser, '');
  assert.equal(context.symbol, 'EURUSD');
  assert.equal(context.timeframe, 'M15');

  const enriched = await runtime.enrichBugReportContextWithDeviceModel(context);
  assert.equal(enriched, context, 'Android with resolved Platform.constants.Model must return immediately');
  assert.equal(runtime.getProbeCalls(), 0);

  const payload = buildBugReportPayload(
    {
      title: 'Chart freeze',
      description: 'Candles stopped updating after reconnect.',
      category: 'other',
      severity: 'medium',
      context: enriched,
    },
    formOptions,
  );
  assert.equal(payload.os, 'Android 14 · Samsung SM-S928B');
  assert.equal(payload.app_version, `RTX Mobile ${APP_DISPLAY_VERSION} (build 102)`);
});

test('iOS bugReportRuntime uses cached hardware model synchronously, upgrades cold-start sessions asynchronously, and never leaks personal deviceName PII', async () => {
  // 1. Warmed iOS session (startup probe already cached hardware ID).
  const warmed = loadRealBugReportRuntime({
    platformOs: 'ios',
    platformVersion: '18.2',
    platformConstants: { osVersion: '18.2', interfaceIdiom: 'phone' },
    constantsDeviceName: "Alice's Private iPhone",
    nativeApplicationVersion: '1.1.70',
    nativeBuildVersion: '43',
    cachedIdentity: { deviceModel: 'iPhone16,1', deviceBrand: 'Apple' },
  });

  const warmedContext = warmed.captureBugReportContext('/trade');
  assert.equal(warmedContext.os, 'iOS 18.2 · iPhone 15 Pro (iPhone16,1)');
  assert.equal(warmedContext.app_version, `RTX Mobile ${APP_DISPLAY_VERSION} (build 43)`);
  assert.equal(warmedContext.os?.includes('Alice'), false);

  const warmedEnriched = await warmed.enrichBugReportContextWithDeviceModel(warmedContext);
  assert.equal(warmedEnriched, warmedContext);
  assert.equal(warmed.getProbeCalls(), 0);

  // 2. Cold-start iOS session before startup RAM probe completes.
  const cold = loadRealBugReportRuntime({
    platformOs: 'ios',
    platformVersion: '18.2',
    platformConstants: { osVersion: '18.2', interfaceIdiom: 'phone' },
    constantsDeviceName: "Bob's iPhone",
    nativeApplicationVersion: '1.1.70',
    nativeBuildVersion: '43',
    cachedIdentity: { deviceModel: null, deviceBrand: null },
    probedIdentity: { deviceModel: 'iPhone17,1', deviceBrand: 'Apple' },
  });

  const coldInitial = cold.captureBugReportContext('/trade');
  assert.equal(coldInitial.os, 'iOS 18.2 · iPhone');
  assert.equal(coldInitial.os?.includes('Bob'), false);

  const coldEnriched = await cold.enrichBugReportContextWithDeviceModel(coldInitial);
  assert.equal(cold.getSentryInitCalls(), 1);
  assert.equal(cold.getProbeCalls(), 1);
  assert.equal(coldEnriched?.os, 'iOS 18.2 · iPhone 16 Pro (iPhone17,1)');
  assert.equal(coldEnriched?.app_version, `RTX Mobile ${APP_DISPLAY_VERSION} (build 43)`);
  assert.equal(coldEnriched?.route, '/trade');
  assert.equal(coldEnriched?.browser, '');

  // 3. primeBugReportContext upgrades pendingContext in background before takeBugReportContext.
  const primed = loadRealBugReportRuntime({
    platformOs: 'ios',
    platformVersion: '18.2',
    platformConstants: { osVersion: '18.2', interfaceIdiom: 'pad' },
    nativeApplicationVersion: '1.1.70',
    nativeBuildVersion: '43',
    cachedIdentity: { deviceModel: null, deviceBrand: null },
    probedIdentity: { deviceModel: 'iPad16,6', deviceBrand: 'Apple' },
  });
  primed.primeBugReportContext('/settings');
  await new Promise((r) => setImmediate(r));
  const taken = primed.takeBugReportContext('/settings');
  assert.equal(taken.os, 'iOS 18.2 · iPad Pro 13-inch (M4) (iPad16,6)');
});

test('memoryDiagnostics native device identity helpers stay safe in pure Node and BugReportScreen wires async enrichment', async () => {
  __resetMemoryDiagnosticsProbeForTests();
  assert.deepEqual(getCachedNativeDeviceIdentity(), { deviceModel: null, deviceBrand: null });
  assert.deepEqual(await probeNativeDeviceIdentityOnce({ timeoutMs: 50 }), {
    deviceModel: null,
    deviceBrand: null,
  });

  const screenSource = readFileSync(
    resolve(process.cwd(), 'src/features/settings/BugReportScreen.tsx'),
    'utf8',
  );
  assert.match(screenSource, /enrichBugReportContextWithDeviceModel/);
  assert.match(
    screenSource,
    /const enrichedContext = await enrichBugReportContextWithDeviceModel\(snapshot\.context,\s*\{\s*timeoutMs:\s*600,?\s*\}\)/,
  );
});
