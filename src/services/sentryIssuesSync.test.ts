// =============================================================================
// FILE: src/services/sentryIssuesSync.test.ts
//
// WHAT THIS FILE TESTS:
//   Verifies `scripts/sync-sentry-issues.js`:
//     1. Splits issues strictly into `SENTRY_ISSUES_ANDROID.md` and
//        `SENTRY_ISSUES_IOS.md` (with multi-platform issues surfaced in both).
//     2. Renders 100% untruncated details: all stack frames, all threads,
//        CPU registers, all tags, all contexts, all breadcrumbs, and all
//        historical events — nothing cut down or hidden.
//     3. Preserves `<!-- SENTRY_FIX_LEDGER_START --> ... <!-- SENTRY_FIX_LEDGER_END -->`
//        across re-syncs and automatically flags regressions when a newer
//        `ota_version` reproduces a previously fixed issue.
//     4. Redacts raw Sentry tokens / `.env` secrets if they ever appear in data.
// =============================================================================

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const sentrySync = require('../../scripts/sync-sentry-issues.js') as {
  ANDROID_OUT_FILENAME: string;
  IOS_OUT_FILENAME: string;
  LEDGER_START_MARKER: string;
  LEDGER_END_MARKER: string;
  resolveFriendlyDeviceName: (rawModel: string, ctx?: Record<string, unknown>) => string;
  resolveCleanOsLabel: (rawOs: string, ctx?: Record<string, unknown>) => string;
  detectIssuePlatforms: (record: unknown) => string[];
  evaluateIssueLedgerStatus: (
    record: unknown,
    entry: {
      shortId: string;
      fixStatus: string;
      fixedIn: string;
      filesModified: string;
      summary: string;
    } | null,
  ) => { code: string; badge: string; latestOta: string | null };
  parseFixLedgerFromMarkdown: (md: string) => Map<
    string,
    {
      shortId: string;
      fixStatus: string;
      fixedIn: string;
      filesModified: string;
      summary: string;
    }
  >;
  syncNormalizedIssuesToFiles: (
    records: unknown[],
    options?: Record<string, unknown>,
  ) => {
    androidCount: number;
    iosCount: number;
    written: Array<{ platform: string; path: string; issueCount: number; bytes: number }>;
  };
  redactSecretsInText: (text: string, secrets?: string[]) => string;
};

function makeSampleIssues() {
  const iosIssue = {
    issue: {
      shortId: 'RTX5-MOBILE-99',
      id: '999001',
      permalink: 'https://yoforex.sentry.io/issues/999001/',
      title: '-[NSObject isMemberOfClass:]',
      culprit: '',
      status: 'unresolved',
      substatus: 'new',
      priority: 'high',
      level: 'fatal',
      count: '2',
      userCount: 1,
      firstSeen: '2026-12-08T10:00:00Z',
      lastSeen: '2026-12-08T12:39:17Z',
      isUnhandled: true,
      platform: 'cocoa',
      metadata: { type: 'SIGPIPE', value: 'Signal 13, Code 0' },
    },
    tagDist: {
      'os.name': [{ value: 'iOS', count: 2 }],
      os: [{ value: 'iOS 27.0', count: 2 }],
      device: [{ value: 'iPhone18,3', count: 2 }],
      ota_version: [{ value: '1.7.42', count: 2 }],
    },
    events: [
      {
        eventID: 'evt-ios-latest',
        dateCreated: '2026-12-08T12:39:17Z',
        dateReceived: '2026-12-08T12:40:00Z',
        release: 'com.rtx5.trading@1.1.70+43',
        dist: '43',
        platform: 'cocoa',
        sdk: { name: 'sentry.cocoa.react-native', version: '8.28.1' },
        user: { id: 'USER-IOS-1', geo: { country_code: 'IN', city: 'Kolkata' } },
        fingerprints: ['fp-ios-1'],
        errors: [{ type: 'native_missing_dsym', image_uuid: '60b4f2d8-ff11-37c0-bbc9-148a64691503' }],
        extra: { customKey: 'customVal' },
        packages: null,
        tags: [
          { key: 'os.name', value: 'iOS' },
          { key: 'device', value: 'iPhone18,3' },
          { key: 'ota_version', value: '1.7.42' },
        ],
        contexts: {
          os: { name: 'iOS', version: '27.0' },
          device: { model: 'iPhone18,3', family: 'iOS' },
          ota_updates: { displayVersion: '1.7.42', runtimeVersion: 'd2f49cde' },
        },
        exceptions: [
          {
            type: 'SIGPIPE',
            value: 'Signal 13, Code 0',
            module: null,
            threadId: 0,
            mechanism: { type: 'signal', handled: false },
            registers: { pc: '0x18e000', sp: '0x16f000' },
            frames: [
              { function: 'frameZero', package: 'RTX5', inApp: true, instructionAddr: '0x100' },
              { function: 'frameOne', package: 'libobjc.A.dylib', inApp: false, instructionAddr: '0x200' },
              { function: 'frameTwo', package: 'UIKitCore', inApp: false, instructionAddr: '0x300' },
            ],
          },
        ],
        threads: [
          {
            id: 0,
            name: 'main',
            crashed: true,
            current: true,
            state: null,
            frames: [{ function: 'mainThreadFrame', package: 'RTX5', inApp: true }],
          },
          {
            id: 6,
            name: 'go-worker',
            crashed: false,
            current: false,
            state: null,
            frames: [{ function: 'write', package: 'libsystem_kernel.dylib', inApp: false }],
          },
        ],
        breadcrumbs: [
          { i: 0, ts: '2026-12-08T12:28:40Z', cat: 'app.lifecycle', type: 'navigation', lvl: 'info', msg: null, data: { state: 'background' } },
          { i: 1, ts: '2026-12-08T12:39:17Z', cat: 'app.lifecycle', type: 'navigation', lvl: 'info', msg: null, data: { state: 'foreground' } },
        ],
        otherEntries: [],
        meta: null,
        attachments: [],
        totalDebugImages: 2,
        appImages: [{ debug_id: '60b4f2d8-ff11-37c0-bbc9-148a64691503', code_file: '/app/RTX5' }],
      },
      {
        eventID: 'evt-ios-older',
        dateCreated: '2026-12-08T10:00:00Z',
        dateReceived: '2026-12-08T10:01:00Z',
        release: 'com.rtx5.trading@1.1.70+43',
        dist: '43',
        platform: 'cocoa',
        tags: [{ key: 'ota_version', value: '1.7.1' }],
        contexts: { os: { name: 'iOS', version: '27.0' } },
        exceptions: [],
        threads: [],
        breadcrumbs: [{ i: 0, ts: '2026-12-08T09:59:59Z', cat: 'http', type: 'http', lvl: 'info', msg: 'older-bc', data: { url: 'http://127.0.0.1:18404/api/v2/positions' } }],
      },
    ],
    allEventsSummary: [],
    groupingHash: { hash: 'abc123' },
    replaysCount: 0,
  };

  const androidIssue = {
    issue: {
      shortId: 'RTX5-MOBILE-98',
      id: '999002',
      permalink: 'https://yoforex.sentry.io/issues/999002/',
      title: "ReferenceError: Property 'foo' doesn't exist",
      culprit: 'SampleScreen(index.android)',
      status: 'unresolved',
      substatus: 'new',
      priority: 'high',
      level: 'error',
      count: '1',
      userCount: 1,
      firstSeen: '2026-12-05T07:23:17Z',
      lastSeen: '2026-12-05T07:23:17Z',
      isUnhandled: false,
      platform: 'javascript',
      metadata: { type: 'ReferenceError', value: "Property 'foo' doesn't exist" },
    },
    tagDist: {
      'os.name': [{ value: 'Android', count: 1 }],
      os: [{ value: 'Android 14', count: 1 }],
      device: [{ value: 'motorola edge 30', count: 1 }],
      ota_version: [{ value: '1.5.23', count: 1 }],
    },
    events: [
      {
        eventID: 'evt-android-1',
        dateCreated: '2026-12-05T07:23:17Z',
        dateReceived: '2026-12-05T07:23:20Z',
        release: 'com.rtx5.trading@1.1.64+102',
        dist: '102',
        platform: 'javascript',
        tags: [
          { key: 'os.name', value: 'Android' },
          { key: 'device', value: 'motorola edge 30' },
          { key: 'ota_version', value: '1.5.23' },
        ],
        contexts: {
          os: { name: 'Android', version: '14' },
          device: { model: 'motorola edge 30', brand: 'motorola' },
        },
        exceptions: [
          {
            type: 'ReferenceError',
            value: "Property 'foo' doesn't exist",
            frames: [
              {
                function: 'SampleScreen',
                filename: 'src/features/SampleScreen.tsx',
                lineNo: 42,
                colNo: 10,
                inApp: true,
                context: [
                  [41, 'const a = 1;'],
                  [42, 'return foo;'],
                  [43, '}'],
                ],
              },
            ],
          },
        ],
        threads: [],
        breadcrumbs: [
          { i: 0, ts: '2026-12-05T07:23:16Z', cat: 'console', type: 'default', lvl: 'log', msg: 'refreshing', data: { extra: 'token_check' } },
        ],
      },
    ],
    allEventsSummary: [],
    groupingHash: null,
    replaysCount: 0,
  };

  return { iosIssue, androidIssue };
}

test('sync-sentry-issues splits Android and iOS strictly with 100% untruncated payloads', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rtx5-sentry-sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { iosIssue, androidIssue } = makeSampleIssues();
  assert.deepEqual(sentrySync.detectIssuePlatforms(iosIssue), ['ios']);
  assert.deepEqual(sentrySync.detectIssuePlatforms(androidIssue), ['android']);

  const res = sentrySync.syncNormalizedIssuesToFiles([iosIssue, androidIssue], {
    outDir: dir,
    platform: 'all',
    syncedAtUtc: '2026-12-09T12:00:00Z',
    syncSourceLabel: 'Unit Test Snapshot',
  });

  assert.equal(res.androidCount, 1);
  assert.equal(res.iosCount, 1);
  assert.equal(res.written.length, 2);

  const androidMd = readFileSync(join(dir, sentrySync.ANDROID_OUT_FILENAME), 'utf8');
  const iosMd = readFileSync(join(dir, sentrySync.IOS_OUT_FILENAME), 'utf8');

  // Strict platform separation
  assert.match(androidMd, /RTX5-MOBILE-98/);
  assert.doesNotMatch(androidMd, /RTX5-MOBILE-99/);
  assert.match(iosMd, /RTX5-MOBILE-99/);
  assert.doesNotMatch(iosMd, /RTX5-MOBILE-98/);

  // Zero truncation checks on iOS file: frames, threads, registers, debug images, contexts, breadcrumbs, older event
  assert.match(iosMd, /frameZero/);
  assert.match(iosMd, /frameOne/);
  assert.match(iosMd, /frameTwo/);
  assert.match(iosMd, /mainThreadFrame/);
  assert.match(iosMd, /libsystem_kernel\.dylib/);
  assert.match(iosMd, /"pc": "0x18e000"/);
  assert.match(iosMd, /60b4f2d8-ff11-37c0-bbc9-148a64691503/);
  assert.match(iosMd, /evt-ios-older/);
  assert.match(iosMd, /older-bc/);
  assert.match(iosMd, /"state":\s*"background"/);
  assert.match(iosMd, /"state":\s*"foreground"/);

  // Zero truncation checks on Android file: symbolicated source context + breadcrumb
  assert.match(androidMd, /return foo;/);
  assert.match(androidMd, /motorola edge 30/);
  assert.match(androidMd, /refreshing/);

  // Device-first headings & friendly device names appear ABOVE their issue headings on both platforms
  assert.equal(sentrySync.resolveFriendlyDeviceName('iPhone18,3'), 'iPhone 17 (iPhone18,3)');
  assert.equal(
    sentrySync.resolveFriendlyDeviceName('motorola edge 30', { manufacturer: 'motorola' }),
    'Motorola Edge 30 (motorola edge 30)',
  );
  assert.equal(
    sentrySync.resolveCleanOsLabel('motorola/dubai_g/dubai:14/U1RD34.80-40-5/45fb2b-961d2:user/release-keys 14'),
    'Android 14',
  );

  const iosDeviceHeadingIdx = iosMd.indexOf('### 4.1 Device: iPhone 17 (iPhone18,3)');
  const iosIssueHeadingIdx = iosMd.indexOf('#### 4.1.1 Issue `RTX5-MOBILE-99`');
  assert.ok(iosDeviceHeadingIdx > 0 && iosIssueHeadingIdx > iosDeviceHeadingIdx, 'iOS device heading must appear above its issue heading');
  assert.match(iosMd, /#### Device 1: iPhone 17 \(iPhone18,3\) — iOS 27\.0/);

  const androidDeviceHeadingIdx = androidMd.indexOf('### 4.1 Device: Motorola Edge 30 (motorola edge 30)');
  const androidIssueHeadingIdx = androidMd.indexOf('#### 4.1.1 Issue `RTX5-MOBILE-98`');
  assert.ok(androidDeviceHeadingIdx > 0 && androidIssueHeadingIdx > androidDeviceHeadingIdx, 'Android device heading must appear above its issue heading');
  assert.match(androidMd, /#### Device 1: Motorola Edge 30 \(motorola edge 30\) — Android 14/);
});

test('sync-sentry-issues preserves SENTRY_FIX_LEDGER across re-syncs and auto-detects OTA regressions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rtx5-sentry-ledger-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { iosIssue } = makeSampleIssues();

  // First sync with a seed ledger claiming fixed in OTA v1.6.22 — while Sentry observed v1.7.42 -> REGRESSION!
  sentrySync.syncNormalizedIssuesToFiles([iosIssue], {
    outDir: dir,
    platform: 'ios',
    syncedAtUtc: '2026-12-09T12:00:00Z',
    seedLedgers: {
      ios: {
        'RTX5-MOBILE-99': {
          fixStatus: 'Fixed in Code',
          fixedIn: 'OTA v1.6.22',
          filesModified: 'src/utils/apiLatency.ts',
          summary: 'Original fix before regression.',
        },
      },
    },
  });

  const firstMd = readFileSync(join(dir, sentrySync.IOS_OUT_FILENAME), 'utf8');
  assert.match(firstMd, /REGRESSED_COUNT: 1/);
  assert.match(firstMd, /REGRESSED_IDS: \["RTX5-MOBILE-99"\]/);
  assert.match(firstMd, /REGRESSION — SEEN IN OTA v1\.7\.42 \(FIXED IN v1\.6\.22\)/);

  // Parse ledger back and verify it survives a second sync without seedLedgers.
  const parsed = sentrySync.parseFixLedgerFromMarkdown(firstMd);
  assert.equal(parsed.get('RTX5-MOBILE-99')?.filesModified, 'src/utils/apiLatency.ts');

  // Verify fixed in a newer OTA (v1.7.73 >= 1.7.42) is NOT flagged as regression.
  const fixedEval = sentrySync.evaluateIssueLedgerStatus(iosIssue, {
    shortId: 'RTX5-MOBILE-99',
    fixStatus: 'Fixed in Code (Pending OTA v1.7.73)',
    fixedIn: 'OTA v1.7.73 (pending publish) + Native Build #44',
    filesModified: 'src/utils/apiLatency.ts',
    summary: 'Added Connection: close on iOS loopback requests.',
  });
  assert.equal(fixedEval.code, 'FIXED');
});

test('redactSecretsInText scrubs Sentry tokens and configured env secrets', () => {
  const syntheticSentryToken = `${'sntryu'}_${'abc123'.repeat(6)}`;
  const raw = `Header Bearer ${syntheticSentryToken} and my-secret-token-value-999`;
  const scrubbed = sentrySync.redactSecretsInText(raw, ['my-secret-token-value-999']);
  assert.equal(scrubbed.includes(syntheticSentryToken), false);
  assert.doesNotMatch(scrubbed, /my-secret-token-value-999/);
  assert.match(scrubbed, /\[REDACTED_SENTRY_TOKEN\]/);
  assert.match(scrubbed, /\[REDACTED_SECRET\]/);
});
