// =============================================================================
// FILE: src/services/sentrySource.test.ts
//
// WHAT THIS FILE DOES:
//   Source-contract and behavioral tests verifying the Sentry setup for
//   `yoforex` / `rtx5-mobile`:
//     1. `src/services/sentry.ts` initializes `@sentry/react-native` with
//        `sendDefaultPii: false`, `enableNativeNagger: false`, strict secret
//        redaction (`beforeSend`, `beforeBreadcrumb`, and error/stack scrubbing
//        in `captureErrorBoundaryException`), disabled `TurboModuleContext`
//        integration (`getsentry/sentry-react-native#6886`), disabled unused
//        performance/frame/stall trackers, and early drop of internal local
//        TCP bridge HTTP breadcrumbs (`127.0.0.1:18404` / `localhost:18404`).
//     2. `app.json` wires `@sentry/react-native/expo` for `yoforex` /
//        `rtx5-mobile` without embedding an auth token, and `app.config.js`
//        reads `EXPO_PUBLIC_SENTRY_DSN` with `app.json` fallback.
//     3. `metro.config.js` uses `getSentryExpoConfig` for Debug IDs & source
//        maps.
//     4. Committed config templates (`.env.example`, `eas.json`, `app.json`)
//        never contain a raw Sentry auth token (`sntrys_`).
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/sentrySource.test.ts
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const sentrySource = readSource('src/services/sentry.ts');
const appJsonSource = readSource('app.json');
const appConfigSource = readSource('app.config.js');
const metroConfigSource = readSource('metro.config.js');

test('src/services/sentry.ts initializes Sentry with secret redaction, dev isolation, overhead guards, and safe fallbacks', () => {
  assert.match(sentrySource, /import \* as Sentry from '@sentry\/react-native';/);
  assert.match(sentrySource, /process\.env\.EXPO_PUBLIC_SENTRY_DSN \?\? expoExtra\?\.sentryDsn/);
  assert.match(sentrySource, /export const resolveSentryEnvironment =/);
  assert.match(sentrySource, /export const resolveSentryEnabled =/);
  assert.match(sentrySource, /export const isSentryEnabled = resolveSentryEnabled\(\{ dsn: sentryDsn \}\);/);
  assert.match(sentrySource, /EXPO_PUBLIC_SENTRY_ENABLE_IN_DEV/);
  assert.match(sentrySource, /if \(isDev\)\s*\{\s*return 'development';/);
  assert.match(sentrySource, /Sentry\.init\(\{/);
  assert.match(sentrySource, /enableNativeNagger:\s*false/);
  assert.match(sentrySource, /enableAutoPerformanceTracing:\s*false/);
  assert.match(sentrySource, /enableNativeFramesTracking:\s*false/);
  assert.match(sentrySource, /enableAppStartTracking:\s*false/);
  assert.match(sentrySource, /enableStallTracking:\s*false/);
  assert.match(sentrySource, /enableNetworkBreadcrumbs:\s*false/);
  assert.match(sentrySource, /sendDefaultPii:\s*false/);
  assert.match(
    sentrySource,
    /integrations:\s*\(defaults\)\s*=>\s*defaults\.filter\(\(integration\)\s*=>\s*integration\.name !== 'TurboModuleContext'\)/,
  );
  assert.match(sentrySource, /beforeSend:\s*\(event\)\s*=>\s*redactDiagnosticValue\(event\)/);
  assert.match(sentrySource, /http:\/\/127\.0\.0\.1:18404/);
  assert.match(sentrySource, /http:\/\/localhost:18404/);
  assert.match(
    sentrySource,
    /beforeBreadcrumb:\s*\(breadcrumb\)\s*=>\s*\{[\s\S]*if\s*\(isLocalTcpBridgeBreadcrumb\(breadcrumb\)\)\s*\{\s*return null;\s*\}[\s\S]*return redactDiagnosticValue\(breadcrumb\)/,
  );
  assert.match(sentrySource, /Sentry\.setTag\('ota_version',\s*APP_DISPLAY_VERSION\)/);
  assert.match(sentrySource, /Sentry\.setTag\('device_tier',/);
  assert.match(sentrySource, /Sentry\.setContext\('rtx5_device',/);
  assert.match(
    sentrySource,
    /export const wrapWithSentry = <P extends Record<string, unknown>>\(\s*Component: ComponentType<P>,\s*\): ComponentType<P> => \(isSentryEnabled \? Sentry\.wrap\(Component\) : Component\);/,
  );
  assert.match(
    sentrySource,
    /export const captureErrorBoundaryException = \(error: Error, errorInfo: ErrorInfo\) => \{/,
  );
  assert.match(sentrySource, /Sentry\.captureException\(createRedactedError\(error\)\)/);
});

test('src/services/sentry.ts filters TurboModuleContext and drops local TCP bridge breadcrumbs before redaction', () => {
  const transpiled = ts.transpileModule(sentrySource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  let capturedInitOptions: Record<string, unknown> | null = null;
  let redactCalls = 0;

  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };

  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case 'expo-constants':
        return {
          __esModule: true,
          default: {
            expoConfig: {
              extra: {
                sentryDsn: 'https://example@o1.ingest.sentry.io/1',
                appEnv: 'production',
              },
            },
          },
        };
      case 'react-native':
        return {
          Dimensions: { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) },
          Platform: { OS: 'ios', Version: '18.3', constants: {} },
        };
      case '@sentry/react-native':
        return {
          init: (opts: Record<string, unknown>) => {
            capturedInitOptions = opts;
          },
          setTag: () => undefined,
          setContext: () => undefined,
          wrap: <T,>(c: T) => c,
          withScope: (fn: (s: { setContext: () => void }) => void) =>
            fn({ setContext: () => undefined }),
          captureException: () => undefined,
        };
      case '../config/appDisplayVersion':
        return { APP_DISPLAY_VERSION: '1.6.1' };
      case '../utils/devicePerformanceTier':
        return { isLowEndDeviceTier: () => false };
      case '../utils/securityRedaction':
        return {
          redactDiagnosticValue: <T,>(v: T) => {
            redactCalls += 1;
            return { ...(v as Record<string, unknown>), redacted: true } as T;
          },
          redactSensitiveString: (v: string) => v,
        };
      default:
        throw new Error(`Unexpected require in sentrySource test: ${specifier}`);
    }
  };

  runInNewContext(transpiled, {
    __DEV__: false,
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
    process: {
      env: {
        EXPO_PUBLIC_SENTRY_DSN: 'https://example@o1.ingest.sentry.io/1',
        EXPO_PUBLIC_APP_ENV: 'production',
      },
    },
  });

  const exportsTyped = moduleObj.exports as {
    ensureSentryInitialized: () => void;
  };
  exportsTyped.ensureSentryInitialized();

  assert.ok(capturedInitOptions, 'Sentry.init must be called');
  const opts = capturedInitOptions as {
    enableAutoPerformanceTracing?: boolean;
    enableNativeFramesTracking?: boolean;
    enableAppStartTracking?: boolean;
    enableStallTracking?: boolean;
    integrations?: (defaults: Array<{ name: string }>) => Array<{ name: string }>;
    beforeBreadcrumb?: (breadcrumb: Record<string, unknown>) => Record<string, unknown> | null;
  };

  assert.equal(opts.enableAutoPerformanceTracing, false);
  assert.equal(opts.enableNativeFramesTracking, false);
  assert.equal(opts.enableAppStartTracking, false);
  assert.equal(opts.enableStallTracking, false);
  assert.equal((opts as { enableNetworkBreadcrumbs?: boolean }).enableNetworkBreadcrumbs, false);

  assert.equal(typeof opts.integrations, 'function');
  const filtered = opts.integrations!([
    { name: 'ReactNativeErrorHandlers' },
    { name: 'TurboModuleContext' },
    { name: 'DeviceContext' },
  ]);
  assert.deepEqual(
    filtered.map((item) => item.name),
    ['ReactNativeErrorHandlers', 'DeviceContext'],
  );

  assert.equal(typeof opts.beforeBreadcrumb, 'function');
  redactCalls = 0;

  assert.equal(
    opts.beforeBreadcrumb!({
      category: 'fetch',
      data: { url: 'http://127.0.0.1:18404/api/v2/quotes?symbols=EURUSD' },
    }),
    null,
  );
  assert.equal(
    opts.beforeBreadcrumb!({
      category: 'xhr',
      data: { url: 'http://localhost:18404/api/tcp-client/status' },
    }),
    null,
  );
  assert.equal(
    opts.beforeBreadcrumb!({
      category: 'fetch',
      data: { url: 'http://127.0.0.1:18414/__rtx5_binary_order' },
    }),
    null,
  );
  assert.equal(
    redactCalls,
    0,
    'Local TCP bridge breadcrumbs must return null BEFORE calling redactDiagnosticValue',
  );

  const externalBreadcrumb = opts.beforeBreadcrumb!({
    category: 'fetch',
    data: { url: 'https://api.example.com/v1/health' },
  });
  assert.equal(redactCalls, 1, 'Non-bridge breadcrumbs must still pass through redactDiagnosticValue');
  assert.equal(externalBreadcrumb?.redacted, true);
});

test('app.json, app.config.js, and metro.config.js target yoforex / rtx5-mobile without leaking auth tokens', () => {
  const appJson = JSON.parse(appJsonSource);
  const sentryPlugin = (appJson.expo?.plugins ?? []).find(
    (entry: unknown) => Array.isArray(entry) && entry[0] === '@sentry/react-native/expo',
  );
  assert.ok(sentryPlugin, '@sentry/react-native/expo plugin must be configured in app.json');
  assert.equal(sentryPlugin[1]?.organization, 'yoforex');
  assert.equal(sentryPlugin[1]?.project, 'rtx5-mobile');
  assert.equal(sentryPlugin[1]?.url, 'https://sentry.io/');
  assert.equal(sentryPlugin[1]?.authToken, undefined, 'authToken must come from SENTRY_AUTH_TOKEN env');
  assert.equal(
    appJson.expo?.extra?.sentryDsn,
    'https://4cd53b863427ea42ee42517b16918c71@o4511392466993152.ingest.us.sentry.io/4511568777052160',
  );

  assert.match(appConfigSource, /process\.env\.EXPO_PUBLIC_SENTRY_DSN/);
  assert.doesNotMatch(appConfigSource, /SENTRY_AUTH_TOKEN/);

  assert.match(
    metroConfigSource,
    /const \{ getSentryExpoConfig \} = require\('@sentry\/react-native\/metro'\);/,
  );
  assert.match(metroConfigSource, /const config = getSentryExpoConfig\(__dirname\);/);

  for (const committedFile of ['app.json', 'app.config.js', '.env.example', 'eas.json', 'config/production.env']) {
    const content = readSource(committedFile);
    assert.doesNotMatch(
      content,
      /sntrys_/,
      `${committedFile} must never contain a raw Sentry auth token`,
    );
  }
  const xpremSource = readSource('scripts/xprem-update.js');
  assert.match(xpremSource, /'--source-maps',\s*'external'/);
  assert.match(xpremSource, /uploadSentrySourceMaps/);
  assert.match(xpremSource, /@sentry\/expo-upload-sourcemaps\/cli\.js/);
});
