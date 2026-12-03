// =============================================================================
// FILE: src/utils/xpremRollback.test.ts
// PURPOSE: Unit & contract tests for the 1-command XPrem OTA rollback system
//   (`scripts/xprem-rollback.js`, `scripts/xprem-update.js` auto-archiving,
//   and `package.json` `rollback:xprem` wiring).
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const repoRoot = process.cwd();

const rollback = require(resolve(repoRoot, 'scripts/xprem-rollback.js')) as {
  SNAPSHOT_DIR_NAME: string;
  MAX_SNAPSHOTS_TO_KEEP: number;
  saveReleaseSnapshot: (opts: {
    rootDir: string;
    distDir: string;
    version: string;
    commitHash?: string;
    platforms?: string[];
    publishGroupId?: string | null;
    maxToKeep?: number;
  }) => { version: string; filesCount: number; dir: string; platforms: string[] };
  listReleaseSnapshots: (rootDir: string) => Array<{ version: string; platforms: string[]; createdAt: string; dir: string }>;
  resolveRollbackTarget: (opts: {
    snapshots: Array<{ version: string; platforms: string[]; dir: string }>;
    requestedVersion?: string | null;
    currentLiveVersion?: string | null;
  }) => { version: string };
};

function createFakeExport(distDir: string, version: string) {
  mkdirSync(join(distDir, '_expo/static/js/android'), { recursive: true });
  mkdirSync(join(distDir, '_expo/static/js/ios'), { recursive: true });
  mkdirSync(join(distDir, 'assets'), { recursive: true });

  writeFileSync(join(distDir, '_expo/static/js/android/entry.hbc'), `android-bundle-${version}`);
  writeFileSync(join(distDir, '_expo/static/js/android/entry.hbc.map'), 'huge-sourcemap-must-not-be-copied');
  writeFileSync(join(distDir, '_expo/static/js/ios/entry.hbc'), `ios-bundle-${version}`);
  writeFileSync(join(distDir, '_expo/static/js/ios/entry.hbc.map'), 'huge-sourcemap-must-not-be-copied');
  writeFileSync(join(distDir, 'assets/logo.png'), 'png-bytes');

  writeFileSync(
    join(distDir, 'metadata.json'),
    JSON.stringify({
      version: 0,
      bundler: 'metro',
      fileMetadata: {
        android: {
          bundle: '_expo/static/js/android/entry.hbc',
          assets: [{ path: 'assets/logo.png', ext: 'png' }],
        },
        ios: {
          bundle: '_expo/static/js/ios/entry.hbc',
          assets: [{ path: 'assets/logo.png', ext: 'png' }],
        },
      },
    }),
  );
  writeFileSync(join(distDir, 'expoConfig.json'), JSON.stringify({ name: 'RTX5', version }));
}

test('saveReleaseSnapshot archives bundles without .map files, lists newest-first, and prunes beyond limit', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'rtx5-rollback-test-'));
  try {
    const distDir = join(tempRoot, 'dist');

    for (const ver of ['1.4.44', '1.4.45', '1.4.46', '1.4.47']) {
      createFakeExport(distDir, ver);
      rollback.saveReleaseSnapshot({
        rootDir: tempRoot,
        distDir,
        version: ver,
        commitHash: `sha-${ver}`,
        maxToKeep: 3,
      });
      await new Promise((r) => setTimeout(r, 15));
    }

    const listed = rollback.listReleaseSnapshots(tempRoot);
    assert.deepEqual(
      listed.map((s) => s.version),
      ['1.4.47', '1.4.46', '1.4.45'],
      'Oldest snapshot beyond maxToKeep=3 must be pruned and list must be newest-first',
    );

    // Ensure .hbc.map files are NEVER copied into rollback snapshots.
    const snap1446Dir = join(tempRoot, rollback.SNAPSHOT_DIR_NAME, '1.4.46');
    assert.equal(existsSync(join(snap1446Dir, '_expo/static/js/ios/entry.hbc')), true);
    assert.equal(existsSync(join(snap1446Dir, '_expo/static/js/ios/entry.hbc.map')), false);

    // Default rollback target automatically selects previous archived version (1.4.46 when 1.4.47 is live).
    const autoTarget = rollback.resolveRollbackTarget({
      snapshots: listed,
      requestedVersion: null,
      currentLiveVersion: '1.4.47',
    });
    assert.equal(autoTarget.version, '1.4.46');

    // Explicit --to chooses exact requested version.
    const explicitTarget = rollback.resolveRollbackTarget({
      snapshots: listed,
      requestedVersion: '1.4.45',
      currentLiveVersion: '1.4.47',
    });
    assert.equal(explicitTarget.version, '1.4.45');

    // Unknown --to throws descriptive error listing available versions.
    assert.throws(
      () =>
        rollback.resolveRollbackTarget({
          snapshots: listed,
          requestedVersion: '1.0.0',
          currentLiveVersion: '1.4.47',
        }),
      /Available snapshots: 1\.4\.47, 1\.4\.46, 1\.4\.45/,
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('package.json, .gitignore, and xprem-update.js wire rollback:xprem and automatic snapshotting', () => {
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['rollback:xprem'], 'node ./scripts/xprem-rollback.js');

  const gitignore = readFileSync(resolve(repoRoot, '.gitignore'), 'utf8');
  assert.match(gitignore, /^\.xprem-snapshots\/$/m);

  const updateScript = readFileSync(resolve(repoRoot, 'scripts/xprem-update.js'), 'utf8');
  assert.match(updateScript, /saveReleaseSnapshot\(/);
});
