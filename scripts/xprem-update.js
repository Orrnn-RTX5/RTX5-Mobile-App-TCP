#!/usr/bin/env node

/**
 * FILE: scripts/xprem-update.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Publishes Over-The-Air (OTA) JavaScript bundles and assets to our
 *   self-hosted XPrem OTA server (`otadeploy.yopips.com`) instead of Expo's
 *   hosted EAS Update service.
 *   End-to-end flow:
 *     1. Loads credentials and channel settings from `.env` + `process.env`.
 *     2. Resolves the current Android/iOS runtime fingerprints plus known live
 *        production binary fingerprints so existing installed apps get the update.
 *     3. Runs `expo export`, generates `expoConfig.json`, and converts Windows
 *        backslashes in `metadata.json` into Unix forward slashes.
 *     4. Requests presigned upload URLs from XPrem, uploads every bundle/asset
 *        via multipart PUT with retries and bounded concurrency, marks the
 *        update live, and pre-warms the server/CDN cache for instant phone downloads.
 *
 * HOW TO RUN IT:
 *   npm run update:xprem -- -m "Fix chart zoom"
 *   node ./scripts/xprem-update.js --platform android --branch rtx5-production -m "Hotfix"
 *
 * KEY CLI FLAGS:
 *   -m / --message <text>          : release note (defaults to last git commit message).
 *   --platform <all|android|ios>   : platforms to export and publish (default: `all`).
 *   --branch <name>                : XPrem release branch (default: `rtx5-production`).
 *   --output-dir / --outputDir     : local export folder (default: `dist`).
 *   --runtime-version <hash>       : publish only to a single explicit runtime fingerprint.
 *   --skip-bundler                 : reuse existing files in `dist/` without re-running `expo export`.
 *   --upload-rate <number>         : max simultaneous file uploads (default: 6).
 *
 * KEY ENVIRONMENT VARIABLES READ:
 *   - `EOO_TOKEN` (or `RX5_TOKEN`): required bearer token for the XPrem OTA API.
 *   - `XPREM_APP_ID`, `XPREM_MANIFEST_URL`, `RELEASE_CHANNEL` / `XPREM_CHANNEL`, `XPREM_BRANCH`.
 *   - `RTX5_FORCE_RUNTIME_VERSION`: optional override targeting a single runtime version.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const envFilePath = path.join(projectRoot, '.env');

// Minimal `.env` file parser so this script has zero external dependencies when run standalone.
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

// Step 1: Merge `.env` values with shell environment variables (shell env wins) and apply XPrem defaults.
const dotenvValues = parseEnvFile(envFilePath);
const env = {
  ...dotenvValues,
  ...process.env,
};

env.EXPO_PUBLIC_APP_ENV = env.EXPO_PUBLIC_APP_ENV || 'production';
env.EOO_TOKEN = env.EOO_TOKEN || env.RX5_TOKEN || '';
env.RELEASE_CHANNEL = env.RELEASE_CHANNEL || env.XPREM_CHANNEL || 'yoforex-rtx5';
env.XPREM_APP_ID = env.XPREM_APP_ID || 'b83d7191-d5ac-4b58-b850-8979759fe290';
env.XPREM_MANIFEST_URL = env.XPREM_MANIFEST_URL || 'https://otadeploy.yopips.com/manifest';

if (!env.EOO_TOKEN) {
  console.error('[XPrem OTA] Missing EOO_TOKEN / RX5_TOKEN in .env or environment.');
  process.exit(1);
}

// Step 2: Parse optional CLI flags (supporting both `--flag value` and `--flag=value`).
const args = process.argv.slice(2);

// Looks up the first matching flag from a list of aliases and returns its string value (or null).
const getFlagValue = (flags) => {
  for (let i = 0; i < args.length; i += 1) {
    for (const flag of flags) {
      if (args[i] === flag && i + 1 < args.length) return args[i + 1];
      if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
    }
  }
  return null;
};

// Checks whether a boolean switch flag was passed on the command line.
const hasFlag = (flag) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));

const branch = getFlagValue(['--branch']) || env.XPREM_BRANCH || 'rtx5-production';
const platformArg = (getFlagValue(['--platform']) || 'all').toLowerCase();
const outputDir = getFlagValue(['--outputDir', '--output-dir']) || 'dist';
const customRuntimeVersion = getFlagValue(['--runtime-version', '--runtimeVersion']);
const skipBundler = hasFlag('--skip-bundler');
const uploadConcurrency = Math.max(1, Number(getFlagValue(['--upload-rate']) || 6));

// Derive the XPrem API base URL by stripping trailing `/manifest` from the manifest URL.
const manifestUrl = env.XPREM_MANIFEST_URL;
const serverUrl = manifestUrl.replace(/\/+$/, '').replace(/\/manifest$/, '');
const appId = env.XPREM_APP_ID;
const token = env.EOO_TOKEN;

// Runs a git command safely without failing the publish if git metadata is unavailable.
const safeGit = (gitArgs) => {
  try {
    return execFileSync('git', gitArgs, {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
};

const commitHash = safeGit(['rev-parse', 'HEAD']) || 'unknown';
const message =
  getFlagValue(['-m', '--message']) ||
  safeGit(['log', '-1', '--pretty=%B']) ||
  'OTA update via XPrem';

const requestedPlatforms =
  platformArg === 'all' ? ['android', 'ios'] : [platformArg];

// Active production native binary fingerprints still installed on user phones that remain JS-compatible with this bundle.
const KNOWN_ACTIVE_RUNTIME_VERSIONS = {
  android: [
    'f26fb777d10fde6c32ee156452385d183cf1f880',
    '384381de875a1a4be7680794719599614959c7fd',
    'bea1de6dff255b3cd4be4717b2c8547c67336455',
    '96733e20cee025b8c23f760897f6c1f25a524d5b',
    '115307da06df1f56892043541d8821bd8f79cd47',
    '0ede5f3627b4e737014547aee294921bd11c3740',
  ],
  ios: [
    '85e4fb75e0d9955e669e05f7c78b4143c14359b9',
    'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c',
    'ea96b82810a5c27ab01276ef5e4a010074e9b841',
    '17f754818b7be4c367353b5054a7d983f041533d',
    '0cb195f5a84d58d03b3fd42335f619bc0c04aac5',
  ],
};

// Computes the primary native runtime fingerprint for a platform using `expo-updates` (unless overridden).
const resolveRuntimeVersion = (platform) => {
  if (customRuntimeVersion) return customRuntimeVersion;
  if (env.RTX5_FORCE_RUNTIME_VERSION) return env.RTX5_FORCE_RUNTIME_VERSION;
  const expoUpdatesCliPath = require.resolve('expo-updates/bin/cli.js', {
    paths: [projectRoot],
  });
  const output = execFileSync(
    process.execPath,
    [expoUpdatesCliPath, 'runtimeversion:resolve', '--platform', platform],
    {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).trim();
  const parsed = JSON.parse(output);
  if (!parsed.runtimeVersion) {
    throw new Error(`Could not resolve runtimeVersion for ${platform}`);
  }
  return parsed.runtimeVersion;
};

// Returns all runtime fingerprints to publish to for a platform (current fingerprint + known live binaries, deduplicated).
const resolveTargetRuntimeVersions = (platform) => {
  const primary = resolveRuntimeVersion(platform);
  if (customRuntimeVersion || env.RTX5_FORCE_RUNTIME_VERSION) {
    return [primary];
  }
  const known = KNOWN_ACTIVE_RUNTIME_VERSIONS[platform] || [];
  return [...new Set([primary, ...known])];
};

// Fetches the newly published manifest and launch JS bundle right after deploy so XPrem's CDN/compression cache is warm.
const prewarmManifestAndBundle = async (platform, runtimeVersion) => {
  try {
    const t0 = Date.now();
    const res = await fetch(manifestUrl, {
      headers: {
        Accept: 'multipart/mixed,application/expo+json,application/json',
        'Expo-Platform': platform,
        'Expo-Runtime-Version': runtimeVersion,
        'Expo-Protocol-Version': '1',
        'Expo-API-Version': '1',
        'Expo-Updates-Environment': 'BARE',
        'expo-channel-name': env.RELEASE_CHANNEL,
        'expo-app-id': appId,
        'xprem-branch': '',
      },
    });
    const text = await res.text();
    // Extract the JSON manifest part from Expo's multipart/mixed response body.
    const match = text.match(/\{"id":"[^"]+"[^\r\n]*/);
    if (!match) return;
    const manifest = JSON.parse(match[0]);
    const bundleUrl = manifest.launchAsset?.url;
    if (!bundleUrl) return;
    const assetRes = await fetch(bundleUrl, {
      headers: {
        'Accept-Encoding': 'zstd, br, gzip',
        'Expo-Platform': platform,
        'Expo-Runtime-Version': runtimeVersion,
        'Expo-Protocol-Version': '1',
        'expo-channel-name': env.RELEASE_CHANNEL,
        'expo-app-id': appId,
      },
    });
    const buf = await assetRes.arrayBuffer();
    console.log(
      `[XPrem OTA] 🔥 Pre-warmed ${platform} (${runtimeVersion.slice(0, 8)}…) launchAsset (${buf.byteLength} bytes, encoding=${assetRes.headers.get('content-encoding') || 'identity'}) in ${Date.now() - t0}ms`,
    );
  } catch (err) {
    console.warn(`[XPrem OTA] Pre-warm warning for ${platform} (${runtimeVersion}): ${err.message}`);
  }
};

// Runs `expo export`, saves public `expoConfig.json`, and normalizes Windows paths inside `metadata.json`.
const exportBundle = () => {
  const distAbs = path.join(projectRoot, outputDir);
  if (!skipBundler) {
    fs.rmSync(distAbs, { recursive: true, force: true });
    const expoCliPath = require.resolve('expo/bin/cli', { paths: [projectRoot] });
    const exportArgs = [
      expoCliPath,
      'export',
      '--output-dir',
      outputDir,
      ...requestedPlatforms.flatMap((p) => ['--platform', p]),
    ];
    console.log(`[XPrem OTA] Exporting bundles (${requestedPlatforms.join(', ')})...`);
    const expResult = spawnSync(process.execPath, exportArgs, {
      cwd: projectRoot,
      env,
      stdio: 'inherit',
    });
    if ((expResult.status ?? 1) !== 0) {
      process.exit(expResult.status ?? 1);
    }
  }

  // Export the public resolved Expo config (`expoConfig.json`) that XPrem serves inside the OTA manifest.
  const expoCliPath = require.resolve('expo/bin/cli', { paths: [projectRoot] });
  const publicConfigJson = execFileSync(
    process.execPath,
    [expoCliPath, 'config', '--json', '--type', 'public'],
    {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const publicConfig = JSON.parse(publicConfigJson);
  fs.writeFileSync(
    path.join(distAbs, 'expoConfig.json'),
    JSON.stringify(publicConfig, null, 2),
    'utf8',
  );

  // Normalize Windows backslashes in metadata.json so Linux XPrem server & manifest
  // routes resolve asset paths cleanly.
  const metadataPath = path.join(distAbs, 'metadata.json');
  const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  for (const plat of Object.keys(metadata.fileMetadata || {})) {
    const platMeta = metadata.fileMetadata[plat];
    if (!platMeta) continue;
    if (typeof platMeta.bundle === 'string') {
      platMeta.bundle = platMeta.bundle.replace(/\\/g, '/');
    }
    if (Array.isArray(platMeta.assets)) {
      platMeta.assets = platMeta.assets.map((asset) => ({
        ...asset,
        path: String(asset.path).replace(/\\/g, '/'),
      }));
    }
  }
  fs.writeFileSync(metadataPath, JSON.stringify(metadata), 'utf8');
  return metadata;
};

// Builds the deduplicated list of relative file paths (metadata, config, JS bundle, and assets) to upload for one platform.
const collectPlatformFileNames = (metadata, platform) => {
  const seen = new Set(['metadata.json', 'expoConfig.json']);
  const platMeta = metadata.fileMetadata?.[platform];
  if (!platMeta) {
    throw new Error(`No fileMetadata found for platform "${platform}" in metadata.json`);
  }
  if (platMeta.bundle) {
    seen.add(platMeta.bundle.replace(/\\/g, '/'));
  }
  for (const asset of platMeta.assets || []) {
    seen.add(String(asset.path).replace(/\\/g, '/'));
  }
  return [...seen];
};

// Uploads a single exported file to XPrem as a raw `multipart/form-data` PUT request with up to 4 attempts and backoff.
const uploadFileMultipart = async (uploadReq, distAbs) => {
  const localPath = path.join(distAbs, uploadReq.filePath);
  const fileBuffer = await fs.promises.readFile(localPath);
  const boundary = `----XPremFormBoundary${crypto.randomBytes(12).toString('hex')}`;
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
      const causeMsg = err?.cause ? ` (cause: ${err.cause.code || err.cause.message || err.cause})` : '';
      if (attempt === maxAttempts) {
        throw new Error(
          `Upload failed for ${uploadReq.filePath} (${fileBuffer.length} bytes) after ${maxAttempts} attempts: ${err.message}${causeMsg}`,
        );
      }
      console.warn(
        `[XPrem OTA] Retry ${attempt}/${maxAttempts} for ${uploadReq.filePath} (${fileBuffer.length} bytes): ${err.message}${causeMsg}`,
      );
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
};

// Runs an async `worker` over `items` with at most `limit` simultaneous in-flight tasks (a simple worker pool).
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

// Main publish pipeline: resolve runtimes -> export bundles -> request upload URLs -> upload files -> mark live -> pre-warm.
const main = async () => {
  console.log('[XPrem OTA] Starting publish:', {
    serverUrl,
    manifestUrl,
    appId,
    channel: env.RELEASE_CHANNEL,
    branch,
    platforms: requestedPlatforms,
  });

  // Step 3: Resolve all target runtime version hashes per requested platform.
  const runtimeListByPlatform = {};
  for (const platform of requestedPlatforms) {
    console.log(`[XPrem OTA] Resolving runtime fingerprints for ${platform}...`);
    runtimeListByPlatform[platform] = resolveTargetRuntimeVersions(platform);
  }
  console.log('[XPrem OTA] Target runtime versions:', runtimeListByPlatform);

  // Step 4: Export JS bundles and assets once into `dist/` and generate a shared UUID grouping all platform deploys.
  const metadata = exportBundle();
  const distAbs = path.join(projectRoot, outputDir);
  const publishGroupId = crypto.randomUUID();
  const deployedSummary = [];

  // Step 5: For every platform + runtimeVersion pair, upload changed files, activate the release, and pre-warm cache.
  for (const platform of requestedPlatforms) {
    const fileNames = collectPlatformFileNames(metadata, platform);
    for (const runtimeVersion of runtimeListByPlatform[platform]) {
      // Ask XPrem which files need uploading and get presigned upload endpoints for this updateId.
      const reqUrl = new URL(`${serverUrl}/${appId}/requestUploadUrl/${branch}`);
      reqUrl.searchParams.set('runtimeVersion', runtimeVersion);
      reqUrl.searchParams.set('platform', platform);
      reqUrl.searchParams.set('commitHash', commitHash);
      reqUrl.searchParams.set('publishGroup', publishGroupId);

      console.log(
        `[XPrem OTA] Requesting upload URLs for ${platform} (runtime=${runtimeVersion}, files=${fileNames.length})...`,
      );

      const reqRes = await fetch(reqUrl.toString(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fileNames,
          message,
        }),
      });

      if (!reqRes.ok) {
        const errText = await reqRes.text();
        throw new Error(
          `requestUploadUrl failed for ${platform} (HTTP ${reqRes.status}): ${errText}`,
        );
      }

      const { updateId, uploadRequests } = await reqRes.json();
      console.log(
        `[XPrem OTA] Uploading ${uploadRequests.length} files for ${platform} (updateId=${updateId})...`,
      );

      // Upload all required files concurrently using the bounded worker pool.
      await runWithConcurrency(uploadRequests, uploadConcurrency, async (item) => {
        await uploadFileMultipart(item, distAbs);
      });

      // Tell XPrem all files finished uploading so it promotes this updateId to live on `branch`.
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

      // HTTP 406 means the uploaded bundle is byte-for-byte identical to what is already live on this branch.
      if (markRes.status === 406) {
        console.log(`[XPrem OTA] ${platform} (${runtimeVersion}): identical to active update on branch ${branch} (HTTP 406).`);
        await prewarmManifestAndBundle(platform, runtimeVersion);
        deployedSummary.push({ platform, runtimeVersion, updateId: String(updateId), status: 'identical' });
        continue;
      }

      if (!markRes.ok) {
        const errText = await markRes.text();
        throw new Error(
          `markUpdateAsUploaded failed for ${platform} (HTTP ${markRes.status}): ${errText}`,
        );
      }

      console.log(`[XPrem OTA] ✅ ${platform} (${runtimeVersion}) update ${updateId} is LIVE on branch "${branch}"!`);
      await prewarmManifestAndBundle(platform, runtimeVersion);
      deployedSummary.push({
        platform,
        runtimeVersion,
        updateId: String(updateId),
        publishGroupId,
        status: 'deployed',
      });
    }
  }

  // Step 6: Print the final machine-readable summary of every deployed or identical platform/runtime entry.
  console.log('\n[XPrem OTA] Publish Summary:');
  console.log(JSON.stringify(deployedSummary, null, 2));
};

// Execute the publish pipeline and exit with code 1 on any unhandled error.
main().catch((err) => {
  console.error('[XPrem OTA] ❌ Error:', err.message || err);
  process.exit(1);
});
