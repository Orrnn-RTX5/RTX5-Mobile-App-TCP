// =============================================================================
// FILE: src/services/sentrySource.test.ts
//
// WHAT THIS FILE DOES:
//   Source-contract tests verifying the Sentry setup for `yoforex` /
//   `rtx5-mobile`:
//     1. `src/services/sentry.ts` initializes `@sentry/react-native` with
//        `sendDefaultPii: false`, `enableNativeNagger: false`, and strict
//        secret redaction (`beforeSend`, `beforeBreadcrumb`, and error/stack
//        scrubbing in `captureErrorBoundaryException`).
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

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const sentrySource = readSource('src/services/sentry.ts');
const appJsonSource = readSource('app.json');
const appConfigSource = readSource('app.config.js');
const metroConfigSource = readSource('metro.config.js');

test('src/services/sentry.ts initializes Sentry with secret redaction, dev isolation, and safe fallbacks', () => {
  assert.match(sentrySource, /import \* as Sentry from '@sentry\/react-native';/);
  assert.match(sentrySource, /process\.env\.EXPO_PUBLIC_SENTRY_DSN \?\? expoExtra\?\.sentryDsn/);
  assert.match(sentrySource, /export const resolveSentryEnvironment =/);
  assert.match(sentrySource, /export const resolveSentryEnabled =/);
  assert.match(sentrySource, /export const isSentryEnabled = resolveSentryEnabled\(\{ dsn: sentryDsn \}\);/);
  assert.match(sentrySource, /EXPO_PUBLIC_SENTRY_ENABLE_IN_DEV/);
  assert.match(sentrySource, /if \(isDev\)\s*\{\s*return 'development';/);
  assert.match(sentrySource, /Sentry\.init\(\{/);
  assert.match(sentrySource, /enableNativeNagger:\s*false/);
  assert.match(sentrySource, /sendDefaultPii:\s*false/);
  assert.match(sentrySource, /beforeSend:\s*\(event\)\s*=>\s*redactDiagnosticValue\(event\)/);
  assert.match(
    sentrySource,
    /beforeBreadcrumb:\s*\(breadcrumb\)\s*=>\s*redactDiagnosticValue\(breadcrumb\)/,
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
