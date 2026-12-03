#!/usr/bin/env node

/**
 * FILE: scripts/xprem-rollback.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Provides a fast 1-command OTA rollback for our self-hosted XPrem server
 *   (`otadeploy.yopips.com`) without re-running Metro (`expo export`).
 *   Every successful `npm run update:xprem` automatically saves a compact
 *   snapshot of the published bundle & assets (excluding `.map` files) into
 *   `.xprem-snapshots/<version>/` (keeping the latest 5 releases).
 *   If a newly shipped OTA ever causes crashes, running:
 *     npm run rollback:xprem -- --to <previous-version>
 *   (or simply `npm run rollback:xprem` to auto-select the previous archived
 *   version) uploads that verified snapshot directly back onto `rtx5-production`
 *   across all live Play Store & App Store runtimes in ~20-30 seconds so every
 *   device — including phones on `<OtaSafeRecoveryScreen />` — heals immediately.
 *
 * USAGE:
 *   npm run rollback:xprem -- --list
 *   npm run rollback:xprem -- --dry-run
 *   npm run rollback:xprem -- --to 1.4.46 --dry-run
 *   npm run rollback:xprem -- --to 1.4.46
 *   npm run rollback:xprem -- --to 1.4.46 --platform ios
 *   npm run rollback:xprem -- --capture-current
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const projectRoot = path.resolve(__dirname, '..');
const envFilePath = path.join(projectRoot, '.env');

const SNAPSHOT_DIR_NAME = '.xprem-snapshots';
const MAX_SNAPSHOTS_TO_KEEP = 5;

const parseEnvFile = (filePath) => {
  if (!fs.existsSync(filePath)) return {};
  const parsed = {};
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith("'") && value.endsWith("'")) ||
      (value.startsWith('"') && value.endsWith('"'))
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
};

const collectSnapshotRelativeFiles = (metadata, platforms) => {
  const seen = new Set(['metadata.json', 'expoConfig.json']);
  for (const platform of platforms) {
    const platMeta = metadata?.fileMetadata?.[platform];
    if (!platMeta) continue;
    if (typeof platMeta.bundle === 'string' && platMeta.bundle.trim()) {
      seen.add(platMeta.bundle.replace(/\\/g, '/'));
    }
    for (const asset of platMeta.assets || []) {
      if (asset?.path) {
        seen.add(String(asset.path).replace(/\\/g, '/'));
      }
    }
  }
  // Never archive `.map` sourcemap files into rollback snapshots (keeps snapshots compact).
  return [...seen].filter((relPath) => !relPath.endsWith('.map'));
};

const sanitizeVersionDirName = (version) =>
  String(version || '')
    .trim()
    .replace(/[^0-9A-Za-z._-]/g, '_');

/**
 * Archives a verified `dist/` OTA export into `.xprem-snapshots/<version>/`
 * (excluding `.map` files) and prunes older snapshots beyond `maxToKeep`.
 */
const saveReleaseSnapshot = ({
  rootDir = projectRoot,
  distDir = path.join(rootDir, 'dist'),
  version,
  commitHash = 'unknown',
  platforms = ['android', 'ios'],
  publishGroupId = null,
  maxToKeep = MAX_SNAPSHOTS_TO_KEEP,
}) => {
  const safeVersion = sanitizeVersionDirName(version);
  if (!safeVersion) {
    throw new Error('Cannot save release snapshot without a valid version string.');
  }

  const metadataPath = path.join(distDir, 'metadata.json');
  const expoConfigPath = path.join(distDir, 'expoConfig.json');
  if (!fs.existsSync(metadataPath) || !fs.existsSync(expoConfigPath)) {
    throw new Error(`Snapshot source directory is missing metadata.json or expoConfig.json: ${distDir}`);
  }

  const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  const availablePlatforms = platforms.filter((p) => Boolean(metadata?.fileMetadata?.[p]?.bundle));
  if (availablePlatforms.length === 0) {
    throw new Error(`No exported platform bundles found in ${metadataPath}`);
  }

  const filesToCopy = collectSnapshotRelativeFiles(metadata, availablePlatforms);
  const snapshotsRoot = path.join(rootDir, SNAPSHOT_DIR_NAME);
  const targetDir = path.join(snapshotsRoot, safeVersion);

  fs.mkdirSync(snapshotsRoot, { recursive: true });
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  let totalBytes = 0;
  const bundleBytesByPlatform = {};
  for (const relPath of filesToCopy) {
    const srcPath = path.join(distDir, relPath);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Missing exported asset required for snapshot: ${relPath}`);
    }
    const destPath = path.join(targetDir, relPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
    const stat = fs.statSync(destPath);
    totalBytes += stat.size;
  }

  for (const plat of availablePlatforms) {
    const bundleRel = String(metadata.fileMetadata[plat].bundle).replace(/\\/g, '/');
    const bundleDest = path.join(targetDir, bundleRel);
    bundleBytesByPlatform[plat] = fs.existsSync(bundleDest) ? fs.statSync(bundleDest).size : 0;
  }

  const manifest = {
    version: String(version).trim(),
    createdAt: new Date().toISOString(),
    commitHash,
    platforms: availablePlatforms,
    publishGroupId,
    filesCount: filesToCopy.length,
    totalBytes,
    bundleBytesByPlatform,
  };
  fs.writeFileSync(path.join(targetDir, 'snapshot.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Prune oldest snapshots beyond `maxToKeep`.
  const all = listReleaseSnapshots(rootDir);
  if (all.length > maxToKeep) {
    for (const stale of all.slice(maxToKeep)) {
      fs.rmSync(stale.dir, { recursive: true, force: true });
    }
  }

  return { ...manifest, dir: targetDir };
};

/**
 * Lists all valid local rollback snapshots sorted newest-first.
 */
const listReleaseSnapshots = (rootDir = projectRoot) => {
  const snapshotsRoot = path.join(rootDir, SNAPSHOT_DIR_NAME);
  if (!fs.existsSync(snapshotsRoot)) return [];

  const entries = fs.readdirSync(snapshotsRoot, { withFileTypes: true });
  const snapshots = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(snapshotsRoot, entry.name);
    const infoPath = path.join(dir, 'snapshot.json');
    const metaPath = path.join(dir, 'metadata.json');
    const configPath = path.join(dir, 'expoConfig.json');
    if (!fs.existsSync(infoPath) || !fs.existsSync(metaPath) || !fs.existsSync(configPath)) {
      continue;
    }
    try {
      const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      const metadata = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const platforms = (Array.isArray(info.platforms) ? info.platforms : []).filter((p) => {
        const bundleRel = metadata?.fileMetadata?.[p]?.bundle;
        return typeof bundleRel === 'string' && fs.existsSync(path.join(dir, bundleRel));
      });
      if (!info.version || platforms.length === 0) continue;
      snapshots.push({
        ...info,
        platforms,
        dir,
      });
    } catch {
      // Ignore corrupted snapshot directories.
    }
  }

  snapshots.sort((a, b) => {
    const tA = Date.parse(a.createdAt || '') || 0;
    const tB = Date.parse(b.createdAt || '') || 0;
    return tB - tA;
  });
  return snapshots;
};

/**
 * Selects the rollback snapshot target: explicit `--to <version>` if provided,
 * otherwise the newest snapshot whose version differs from `currentLiveVersion`.
 */
const resolveRollbackTarget = ({ snapshots, requestedVersion, currentLiveVersion = null }) => {
  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    throw new Error(
      'No local rollback snapshots found in .xprem-snapshots/. Publish with `npm run update:xprem` (which snapshots automatically) or run `npm run rollback:xprem -- --capture-current` to snapshot an existing `dist/` export.',
    );
  }

  if (requestedVersion) {
    const trimmed = String(requestedVersion).trim();
    const match = snapshots.find((s) => s.version === trimmed);
    if (!match) {
      throw new Error(
        `Snapshot version "${trimmed}" was not found. Available snapshots: ${snapshots.map((s) => s.version).join(', ')}`,
      );
    }
    return match;
  }

  if (currentLiveVersion) {
    const previous = snapshots.find((s) => s.version !== currentLiveVersion);
    if (previous) {
      return previous;
    }
    throw new Error(
      `Only the currently live version (${currentLiveVersion}) is archived in .xprem-snapshots/. Pass --to ${currentLiveVersion} to force re-publishing it, or publish a newer release first so the prior version is archived.`,
    );
  }

  return snapshots[0];
};

const runWithConcurrency = async (items, limit, worker) => {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
};

const uploadSnapshotFileMultipart = async (uploadReq, snapshotDir, token) => {
  const localPath = path.join(snapshotDir, uploadReq.filePath);
  const fileBuffer = await fs.promises.readFile(localPath);
  const boundary = `----XPremRollbackBoundary${crypto.randomBytes(12).toString('hex')}`;
  const header = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${uploadReq.fileName}"; filename="${path.basename(localPath)}"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
    'utf8',
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const bodyBuffer = Buffer.concat([header, fileBuffer, footer]);

  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(uploadReq.requestUploadUrl, {
        method: 'PUT',
        headers: {
          ...(uploadReq.headers || {}),
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(bodyBuffer.length),
        },
        body: bodyBuffer,
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(
          `Upload failed for ${uploadReq.filePath} (${fileBuffer.length} bytes, HTTP ${response.status}): ${errText}`,
        );
      }
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
};

const fetchLiveStoreVersions = async ({
  manifestUrl,
  channel,
  appId,
  extractManifestFromResponseText,
  liveIosRuntime,
  liveAndroidRuntime,
}) => {
  const query = async (platform, runtimeVersion) => {
    try {
      const res = await fetch(manifestUrl, {
        headers: {
          'expo-platform': platform,
          'expo-runtime-version': runtimeVersion,
          'expo-protocol-version': '1',
          'expo-channel-name': channel,
          'expo-app-id': appId,
          'xprem-branch': '',
          accept: 'multipart/mixed, application/expo+json, application/json',
        },
      });
      if (!res.ok) return { platform, status: res.status, version: null, manifestId: null };
      const text = await res.text();
      const manifest = extractManifestFromResponseText(text);
      return {
        platform,
        status: res.status,
        version: manifest?.extra?.expoClient?.version ?? null,
        manifestId: manifest?.id ?? null,
      };
    } catch (err) {
      return { platform, status: 'error', version: null, manifestId: null, error: err?.message || String(err) };
    }
  };

  const [android, ios] = await Promise.all([
    query('android', liveAndroidRuntime),
    query('ios', liveIosRuntime),
  ]);
  return { android, ios };
};

const main = async () => {
  const xprem = require('./xprem-update.js');
  const dotenvValues = parseEnvFile(envFilePath);
  const env = { ...dotenvValues, ...process.env };
  const token = env.EOO_TOKEN || env.RX5_TOKEN || '';
  const channel = env.RELEASE_CHANNEL || env.XPREM_CHANNEL || 'yoforex-rtx5';
  const appId = env.XPREM_APP_ID || 'b83d7191-d5ac-4b58-b850-8979759fe290';
  const manifestUrl = env.XPREM_MANIFEST_URL || 'https://otadeploy.yopips.com/manifest';
  const serverUrl = manifestUrl.replace(/\/+$/, '').replace(/\/manifest$/, '');

  const args = process.argv.slice(2);
  const getFlagValue = (flags) => {
    for (let i = 0; i < args.length; i += 1) {
      for (const flag of flags) {
        if (args[i] === flag && i + 1 < args.length) return args[i + 1];
        if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
      }
    }
    return null;
  };
  const hasFlag = (flag) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));

  const branch = getFlagValue(['--branch']) || env.XPREM_BRANCH || xprem.EXPECTED_PRODUCTION_BRANCH;
  const platformArg = (getFlagValue(['--platform']) || 'all').toLowerCase();
  const requestedPlatforms = platformArg === 'all' ? ['android', 'ios'] : [platformArg];
  const requestedVersion = getFlagValue(['--to', '--version']);
  const isList = hasFlag('--list');
  const isDryRun = hasFlag('--dry-run');
  const isCaptureCurrent = hasFlag('--capture-current');
  const uploadConcurrency = Math.max(1, Number(getFlagValue(['--upload-rate']) || 6));

  if (isCaptureCurrent) {
    const version = xprem.verifyReleaseVersionsMatch(projectRoot);
    const saved = saveReleaseSnapshot({
      rootDir: projectRoot,
      distDir: path.join(projectRoot, 'dist'),
      version,
      platforms: ['android', 'ios'],
    });
    console.log(`[XPrem Rollback] ✅ Archived current dist/ as snapshot v${saved.version} (${saved.filesCount} files, ${(saved.totalBytes / 1024 / 1024).toFixed(2)} MB)`);
    return;
  }

  const liveAndroidRuntime = xprem.KNOWN_ACTIVE_RUNTIME_VERSIONS.android[0];
  const liveIosRuntime = xprem.LIVE_APP_STORE_IOS_RUNTIME_VERSION;
  const live = await fetchLiveStoreVersions({
    manifestUrl,
    channel,
    appId,
    extractManifestFromResponseText: xprem.extractManifestFromResponseText,
    liveIosRuntime,
    liveAndroidRuntime,
  });

  const snapshots = listReleaseSnapshots(projectRoot);

  if (isList) {
    console.log('[XPrem Rollback] Current Live Store Manifests:');
    console.log(`  - Android Play Store #102 (${liveAndroidRuntime.slice(0, 10)}…): v${live.android.version ?? 'unknown'} (HTTP ${live.android.status}, manifest=${live.android.manifestId ?? 'n/a'})`);
    console.log(`  - iOS App Store #43      (${liveIosRuntime.slice(0, 10)}…): v${live.ios.version ?? 'unknown'} (HTTP ${live.ios.status}, manifest=${live.ios.manifestId ?? 'n/a'})`);
    console.log(`\n[XPrem Rollback] Local Archived Snapshots (${snapshots.length}/${MAX_SNAPSHOTS_TO_KEEP}):`);
    if (snapshots.length === 0) {
      console.log('  (none yet — snapshots are saved automatically by `npm run update:xprem` or via `--capture-current`)');
    } else {
      for (const snap of snapshots) {
        console.log(
          `  - v${snap.version} | platforms=${snap.platforms.join(',')} | files=${snap.filesCount} | size=${(snap.totalBytes / 1024 / 1024).toFixed(2)} MB | createdAt=${snap.createdAt} | commit=${snap.commitHash || 'unknown'}`,
        );
      }
    }
    return;
  }

  const currentLiveVersion =
    (requestedPlatforms.includes('ios') ? live.ios.version : null) ||
    (requestedPlatforms.includes('android') ? live.android.version : null) ||
    null;

  const target = resolveRollbackTarget({
    snapshots,
    requestedVersion,
    currentLiveVersion,
  });

  for (const plat of requestedPlatforms) {
    if (!target.platforms.includes(plat)) {
      throw new Error(
        `Snapshot v${target.version} does not contain platform "${plat}" (available: ${target.platforms.join(', ')}).`,
      );
    }
  }

  const runtimeListByPlatform = {};
  for (const platform of requestedPlatforms) {
    runtimeListByPlatform[platform] = xprem.resolveTargetRuntimeVersions(platform);
  }

  console.log('[XPrem Rollback] Plan:', {
    branch,
    channel,
    currentLive: { android: live.android.version, ios: live.ios.version },
    rollbackTargetVersion: target.version,
    snapshotDir: target.dir,
    platforms: requestedPlatforms,
    runtimesCount: Object.fromEntries(
      Object.entries(runtimeListByPlatform).map(([p, list]) => [p, list.length]),
    ),
    dryRun: isDryRun,
  });

  if (isDryRun) {
    console.log('[XPrem Rollback] Dry run complete — no changes uploaded.');
    return;
  }

  if (!token) {
    throw new Error('Missing EOO_TOKEN / RX5_TOKEN in .env or environment.');
  }

  const metadata = JSON.parse(fs.readFileSync(path.join(target.dir, 'metadata.json'), 'utf8'));
  const publishGroupId = crypto.randomUUID();
  const rollbackMessage =
    getFlagValue(['-m', '--message']) ||
    `Rollback OTA to v${target.version} (from v${currentLiveVersion ?? 'unknown'})`;

  const deployedSummary = [];

  for (const platform of requestedPlatforms) {
    const fileNames = collectSnapshotRelativeFiles(metadata, [platform]);
    for (const runtimeVersion of runtimeListByPlatform[platform]) {
      try {
        const reqUrl = new URL(`${serverUrl}/${appId}/requestUploadUrl/${branch}`);
        reqUrl.searchParams.set('runtimeVersion', runtimeVersion);
        reqUrl.searchParams.set('platform', platform);
        reqUrl.searchParams.set('commitHash', target.commitHash || 'rollback');
        reqUrl.searchParams.set('publishGroup', publishGroupId);

        const reqRes = await fetch(reqUrl.toString(), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fileNames,
            message: rollbackMessage,
          }),
        });
        if (!reqRes.ok) {
          const errText = await reqRes.text();
          throw new Error(`requestUploadUrl failed (${platform} ${runtimeVersion}, HTTP ${reqRes.status}): ${errText}`);
        }

        const { updateId, uploadRequests } = await reqRes.json();
        await runWithConcurrency(uploadRequests, uploadConcurrency, async (item) => {
          await uploadSnapshotFileMultipart(item, target.dir, token);
        });

        const markUrl = new URL(`${serverUrl}/${appId}/markUpdateAsUploaded/${branch}`);
        markUrl.searchParams.set('platform', platform);
        markUrl.searchParams.set('updateId', String(updateId));
        markUrl.searchParams.set('runtimeVersion', runtimeVersion);

        const markRes = await fetch(markUrl.toString(), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });

        let uploadStatus = 'rolled_back';
        if (markRes.status === 406) {
          uploadStatus = 'identical';
        } else if (!markRes.ok) {
          const errText = await markRes.text();
          throw new Error(`markUpdateAsUploaded failed (${platform} ${runtimeVersion}, HTTP ${markRes.status}): ${errText}`);
        }

        const verification = await xprem.prewarmManifestAndBundle(platform, runtimeVersion, target.version);
        if (!verification.ok) {
          deployedSummary.push({
            platform,
            runtimeVersion,
            updateId: String(updateId),
            publishGroupId,
            status: 'failed',
            error: verification.reason,
          });
          continue;
        }

        console.log(
          `[XPrem Rollback] ✅ ${platform} (${runtimeVersion.slice(0, 8)}…) rolled back to v${target.version} (updateId=${updateId}, status=${uploadStatus})`,
        );
        deployedSummary.push({
          platform,
          runtimeVersion,
          updateId: String(updateId),
          publishGroupId,
          status: uploadStatus,
          verification,
        });
      } catch (err) {
        const errorMessage = err?.message || String(err);
        console.error(`[XPrem Rollback] ❌ Failed for ${platform} (${runtimeVersion}): ${errorMessage}`);
        deployedSummary.push({
          platform,
          runtimeVersion,
          status: 'failed',
          error: errorMessage,
        });
      }
    }
  }

  console.log('\n[XPrem Rollback] Summary:');
  console.log(JSON.stringify(deployedSummary, null, 2));

  const failedRequired = deployedSummary.filter(
    (entry) => entry.status === 'failed' && xprem.isRequiredStoreRuntime(entry.platform, entry.runtimeVersion),
  );
  if (failedRequired.length > 0) {
    console.error(`[XPrem Rollback] ❌ ${failedRequired.length} required Store runtime(s) failed rollback!`);
    process.exit(1);
  }
  console.log(`\n[XPrem Rollback] ✅ Rollback to v${target.version} verified across all required Store runtimes!`);
};

module.exports = {
  MAX_SNAPSHOTS_TO_KEEP,
  SNAPSHOT_DIR_NAME,
  collectSnapshotRelativeFiles,
  listReleaseSnapshots,
  resolveRollbackTarget,
  saveReleaseSnapshot,
};

if (require.main === module) {
  main().catch((err) => {
    console.error('[XPrem Rollback] ❌ Error:', err?.message || err);
    process.exit(1);
  });
}
