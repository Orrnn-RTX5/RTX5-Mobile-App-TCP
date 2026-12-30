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

const EXPECTED_PRODUCTION_BRANCH = 'rtx5-production';
const LIVE_APP_STORE_IOS_RUNTIME_VERSION = 'd2f49cde3b49221dae8d65aa4c2b29b64e3c336c';
const MIN_VALID_BUNDLE_BYTES = 10 * 1024;

const branch = getFlagValue(['--branch']) || env.XPREM_BRANCH || EXPECTED_PRODUCTION_BRANCH;
const channelArg = getFlagValue(['--channel']);
if (channelArg) {
  env.RELEASE_CHANNEL = channelArg;
}
const dryRun = hasFlag('--dry-run');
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

// Active production Store binary fingerprints still installed on user phones that remain JS-compatible with this bundle.
// Live Store binaries MUST come first so an unbuilt local fingerprint can never block production delivery.
const KNOWN_ACTIVE_RUNTIME_VERSIONS = {
  android: [
    '384381de875a1a4be7680794719599614959c7fd', // Play Store v1.1.64 (Build #102 — LIVE)
    '96733e20cee025b8c23f760897f6c1f25a524d5b', // Play Store v1.1.64 (Builds #101 & #46)
  ],
  ios: [
    LIVE_APP_STORE_IOS_RUNTIME_VERSION,         // App Store v1.1.70 (Build #43 — LIVE)
    '85e4fb75e0d9955e669e05f7c78b4143c14359b9', // App Store v1.1.64 (Build #42)
  ],
};

// Store binaries that MUST succeed publish and manifest verification for the run to exit 0.
const REQUIRED_LIVE_STORE_RUNTIMES = {
  ios: new Set([
    LIVE_APP_STORE_IOS_RUNTIME_VERSION,         // App Store v1.1.70 (Build #43 — LIVE)
    '85e4fb75e0d9955e669e05f7c78b4143c14359b9', // App Store v1.1.64 (Build #42)
  ]),
  android: new Set([
    '384381de875a1a4be7680794719599614959c7fd', // Play Store v1.1.64 (Build #102 — LIVE)
    '96733e20cee025b8c23f760897f6c1f25a524d5b', // Play Store v1.1.64 (Builds #101 & #46)
  ]),
};

const isRequiredStoreRuntime = (platform, runtimeVersion, forceOverride = Boolean(customRuntimeVersion || env.RTX5_FORCE_RUNTIME_VERSION)) =>
  forceOverride || Boolean(REQUIRED_LIVE_STORE_RUNTIMES[platform]?.has(runtimeVersion));

// Reads and cross-checks `VERSION`, `app.json` (`expo.version`), and `src/config/appDisplayVersion.ts` to prevent version skew.
const verifyReleaseVersionsMatch = (rootDir = projectRoot) => {
  const versionFilePath = path.join(rootDir, 'VERSION');
  const appJsonPath = path.join(rootDir, 'app.json');
  const displayVersionPath = path.join(rootDir, 'src', 'config', 'appDisplayVersion.ts');

  const versionFile = fs.readFileSync(versionFilePath, 'utf8').trim();
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const appJsonVersion = String(appJson?.expo?.version || '').trim();
  const displaySource = fs.readFileSync(displayVersionPath, 'utf8');
  const displayMatch = displaySource.match(/export\s+const\s+APP_DISPLAY_VERSION\s*=\s*[^;\n]*?['"]([^'"]+)['"]/);
  const displayVersion = displayMatch ? displayMatch[1].trim() : '';

  if (!versionFile || !appJsonVersion || !displayVersion) {
    throw new Error(
      `Release version preflight failed (missing version): VERSION="${versionFile}", app.json="${appJsonVersion}", src/config/appDisplayVersion.ts="${displayVersion}"`,
    );
  }

  if (versionFile !== appJsonVersion || versionFile !== displayVersion) {
    throw new Error(
      `Release version mismatch detected! Align all three before publishing OTA:\n` +
        `  - VERSION: ${versionFile}\n` +
        `  - app.json (expo.version): ${appJsonVersion}\n` +
        `  - src/config/appDisplayVersion.ts (APP_DISPLAY_VERSION): ${displayVersion}`,
    );
  }

  return versionFile;
};

// Runs all startup preflight safety guards before bundling or uploading.
const runPreflightGuards = () => {
  if (!env.EOO_TOKEN) {
    throw new Error('Missing EOO_TOKEN / RX5_TOKEN in .env or environment.');
  }

  if (String(env.EXPO_PUBLIC_DISABLE_OTA_UPDATES || '').trim().toLowerCase() === 'true') {
    throw new Error(
      'Refusing to publish OTA bundle while EXPO_PUBLIC_DISABLE_OTA_UPDATES=true — that would permanently disable OTA updates in shipped clients!',
    );
  }

  const expectedVersion = verifyReleaseVersionsMatch(projectRoot);

  if (branch !== EXPECTED_PRODUCTION_BRANCH) {
    console.warn(
      `[XPrem OTA] ⚠️ WARNING: --branch is "${branch}" (expected "${EXPECTED_PRODUCTION_BRANCH}" for live channel "${env.RELEASE_CHANNEL}"). Live App Store users will NOT see updates from non-production branches!`,
    );
  }

  const forcedRuntime = customRuntimeVersion || env.RTX5_FORCE_RUNTIME_VERSION;
  if (
    requestedPlatforms.includes('ios') &&
    forcedRuntime &&
    forcedRuntime !== LIVE_APP_STORE_IOS_RUNTIME_VERSION
  ) {
    console.warn(
      `[XPrem OTA] ⚠️ WARNING: Explicit --runtime-version "${forcedRuntime}" EXCLUDES live App Store v1.1.70 binary (${LIVE_APP_STORE_IOS_RUNTIME_VERSION})! Live App Store iOS users will NOT receive this OTA update!`,
    );
  }

  return expectedVersion;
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

// Returns all runtime fingerprints to publish to for a platform (live known Store binaries FIRST, then local primary, deduplicated).
const resolveTargetRuntimeVersions = (platform, resolveLocalFn = resolveRuntimeVersion) => {
  if (customRuntimeVersion || env.RTX5_FORCE_RUNTIME_VERSION) {
    return [resolveLocalFn(platform)];
  }
  const known = KNOWN_ACTIVE_RUNTIME_VERSIONS[platform] || [];
  let primary = null;
  try {
    primary = resolveLocalFn(platform);
  } catch (err) {
    if (known.length === 0) throw err;
    console.warn(
      `[XPrem OTA] ⚠️ Could not resolve local ${platform} runtime fingerprint (${err.message}); continuing with live known runtimes.`,
    );
  }
  return [...new Set([...known, ...(primary ? [primary] : [])])];
};

// Extracts a JSON update manifest object from either raw JSON or Expo's multipart/mixed response body.
const extractManifestFromResponseText = (text) => {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  const match = trimmed.match(/\{"id":"[^"]+"[^\r\n]*/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
};

// Fetches and verifies the newly published manifest and launch JS bundle right after deploy so XPrem's CDN cache is warm and live delivery is proven.
const prewarmManifestAndBundle = async (
  platform,
  runtimeVersion,
  expectedVersion,
  fetchImpl = fetch,
) => {
  const maxAttempts = 3;
  let lastReason = 'unknown';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const t0 = Date.now();
      const res = await fetchImpl(manifestUrl, {
        ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? { signal: AbortSignal.timeout(30000) }
          : {}),
        headers: {
          Accept: 'multipart/mixed,application/expo+json,application/json',
          'Expo-Platform': platform,
          'Expo-Runtime-Version': runtimeVersion,
          'Expo-Protocol-Version': '1',
          'Expo-API-Version': '1',
          'Expo-Updates-Environment': 'BARE',
          'expo-channel-name': env.RELEASE_CHANNEL,
          'expo-app-id': appId,
          'xprem-branch': branch === EXPECTED_PRODUCTION_BRANCH ? '' : branch,
        },
      });
      if (res.status !== 200) {
        const reason = `Manifest endpoint returned HTTP ${res.status} (expected 200)`;
        console.warn(`[XPrem OTA] ❌ Verification failed for ${platform} (${runtimeVersion}): ${reason}`);
        return { ok: false, reason };
      }

      const text = await res.text();
      const manifest = extractManifestFromResponseText(text);
      if (!manifest) {
        const isNoUpdate = /noUpdateAvailable/i.test(text);
        const reason = isNoUpdate
          ? 'Server returned noUpdateAvailable directive instead of an update manifest'
          : 'Manifest response did not contain a valid JSON update manifest';
        console.warn(`[XPrem OTA] ❌ Verification failed for ${platform} (${runtimeVersion}): ${reason}`);
        return { ok: false, reason };
      }

      if (manifest.type === 'noUpdateAvailable' || !manifest.id) {
        const reason = 'Manifest payload is a noUpdateAvailable directive or missing manifest.id';
        console.warn(`[XPrem OTA] ❌ Verification failed for ${platform} (${runtimeVersion}): ${reason}`);
        return { ok: false, reason };
      }

      const manifestVersion = manifest.extra?.expoClient?.version ?? null;
      if (expectedVersion && manifestVersion !== expectedVersion) {
        const reason = `Manifest version mismatch: expected extra.expoClient.version="${expectedVersion}", got "${manifestVersion}"`;
        console.warn(`[XPrem OTA] ❌ Verification failed for ${platform} (${runtimeVersion}): ${reason}`);
        return { ok: false, reason };
      }

      const bundleUrl = manifest.launchAsset?.url;
      if (!bundleUrl) {
        const reason = 'Manifest is missing launchAsset.url';
        console.warn(`[XPrem OTA] ❌ Verification failed for ${platform} (${runtimeVersion}): ${reason}`);
        return { ok: false, reason };
      }

      // Match each platform's native HTTP stack encoding: Android OkHttp requests `gzip`
      // while iOS NSURLSession negotiates `br, gzip`, warming the exact nginx compressed path phones hit.
      const preferredAcceptEncoding = platform === 'android' ? 'gzip' : 'zstd, br, gzip';
      const assetRes = await fetchImpl(bundleUrl, {
        ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? { signal: AbortSignal.timeout(45000) }
          : {}),
        headers: {
          'Accept-Encoding': preferredAcceptEncoding,
          'Expo-Platform': platform,
          'Expo-Runtime-Version': runtimeVersion,
          'Expo-Protocol-Version': '1',
          'expo-channel-name': env.RELEASE_CHANNEL,
          'expo-app-id': appId,
        },
      });
      if (!assetRes.ok) {
        const reason = `launchAsset fetch failed with HTTP ${assetRes.status}`;
        console.warn(`[XPrem OTA] ❌ Verification failed for ${platform} (${runtimeVersion}): ${reason}`);
        return { ok: false, reason };
      }

      const buf = await assetRes.arrayBuffer();
      if (buf.byteLength <= MIN_VALID_BUNDLE_BYTES) {
        const preview = Buffer.from(buf).toString('utf8').slice(0, 120);
        const reason = `launchAsset payload too small (${buf.byteLength} bytes <= ${MIN_VALID_BUNDLE_BYTES} bytes): "${preview}"`;
        console.warn(`[XPrem OTA] ❌ Verification failed for ${platform} (${runtimeVersion}): ${reason}`);
        return { ok: false, reason };
      }

      console.log(
        `[XPrem OTA] 🔥 Verified & pre-warmed ${platform} (${runtimeVersion.slice(0, 8)}…) v${manifestVersion || '?'} launchAsset (${buf.byteLength} bytes, encoding=${assetRes.headers?.get?.('content-encoding') || 'identity'}) in ${Date.now() - t0}ms`,
      );
      return {
        ok: true,
        reason: 'verified',
        manifestId: manifest.id,
        version: manifestVersion,
        byteLength: buf.byteLength,
      };
    } catch (err) {
      lastReason = err?.message || String(err);
      if (attempt < maxAttempts) {
        console.warn(
          `[XPrem OTA] ⚠️ Verification attempt ${attempt}/${maxAttempts} timed out/errored for ${platform} (${runtimeVersion.slice(0, 8)}…): ${lastReason}; retrying...`,
        );
        await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
        continue;
      }
      console.warn(`[XPrem OTA] ❌ Verification error for ${platform} (${runtimeVersion}): ${lastReason}`);
      return { ok: false, reason: lastReason };
    }
  }

  return { ok: false, reason: lastReason };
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
      '--source-maps',
      'external',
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
        ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? { signal: AbortSignal.timeout(90000) }
          : {}),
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

// Best-effort upload of Metro/Hermes bundles + external source maps (with embedded Debug IDs)
// using Sentry's official `@sentry/expo-upload-sourcemaps` CLI, which writes `debug_id` and
// uploads BOTH `.hbc` and `.hbc.map` with `--debug-id-reference` so Sentry fully symbolicates
// OTA JS stack traces in `yoforex / rtx5-mobile` without `js_no_source` warnings.
// `.map` files are never listed in `metadata.json` and are never uploaded to XPrem or user phones.
const uploadSentrySourceMaps = (distAbs, _platforms) => {
  const authToken = String(env.SENTRY_AUTH_TOKEN || '').trim();
  if (!authToken) {
    console.log('[XPrem OTA] Skipping Sentry source map upload (SENTRY_AUTH_TOKEN not set).');
    return;
  }

  let uploaderCliPath;
  try {
    uploaderCliPath = require.resolve('@sentry/expo-upload-sourcemaps/cli.js', {
      paths: [projectRoot],
    });
  } catch {
    console.warn('[XPrem OTA] Skipping Sentry source map upload (@sentry/expo-upload-sourcemaps not found).');
    return;
  }

  const sentryOrg = String(env.SENTRY_ORG || 'yoforex').trim();
  const sentryProject = String(env.SENTRY_PROJECT || 'rtx5-mobile').trim();
  const sentryUrl = String(env.SENTRY_URL || 'https://sentry.io/').trim();
  let sentryCliExecutable = String(env.SENTRY_CLI_EXECUTABLE || '').trim();
  if (!sentryCliExecutable) {
    try {
      const sentryCliHelper = require('@sentry/cli/js/helper');
      if (typeof sentryCliHelper?.getPath === 'function') {
        sentryCliExecutable = sentryCliHelper.getPath();
      }
    } catch {
      // Fall back to @sentry/expo-upload-sourcemaps default resolution on POSIX.
    }
  }

  console.log(`[XPrem OTA] Uploading Hermes bundles + Debug ID source maps to Sentry (${sentryOrg}/${sentryProject})...`);
  const result = spawnSync(process.execPath, [uploaderCliPath, distAbs], {
    cwd: projectRoot,
    env: {
      ...env,
      SENTRY_ORG: sentryOrg,
      SENTRY_PROJECT: sentryProject,
      SENTRY_URL: sentryUrl,
      ...(sentryCliExecutable ? { SENTRY_CLI_EXECUTABLE: sentryCliExecutable } : {}),
    },
    stdio: 'inherit',
  });
  if ((result.status ?? 1) !== 0) {
    console.warn(
      `[XPrem OTA] ⚠️ Sentry source map upload exited with code ${result.status ?? 1} (continuing OTA publish).`,
    );
  } else {
    console.log(`[XPrem OTA] ✅ Uploaded Hermes bundles & source maps to Sentry (${sentryOrg}/${sentryProject}).`);
  }
};

// Main publish pipeline: preflight -> resolve runtimes -> export bundles -> upload -> mark live -> verify/pre-warm.
const main = async () => {
  // Step 2b: Abort early on disabled OTA flag or version skew; warn loudly on non-prod branch or missing Store binary.
  const expectedVersion = runPreflightGuards();

  console.log('[XPrem OTA] Starting publish:', {
    serverUrl,
    manifestUrl,
    appId,
    channel: env.RELEASE_CHANNEL,
    branch,
    expectedVersion,
    platforms: requestedPlatforms,
  });

  // Step 3: Resolve all target runtime version hashes per requested platform (live App Store binaries FIRST).
  const runtimeListByPlatform = {};
  for (const platform of requestedPlatforms) {
    console.log(`[XPrem OTA] Resolving runtime fingerprints for ${platform}...`);
    runtimeListByPlatform[platform] = resolveTargetRuntimeVersions(platform);
  }
  console.log('[XPrem OTA] Target runtime versions:', runtimeListByPlatform);

  if (dryRun) {
    console.log('[XPrem OTA] --dry-run enabled: preflight & runtime resolution succeeded; skipping export, upload, and live publish.');
    return;
  }

  if (
    requestedPlatforms.includes('ios') &&
    !runtimeListByPlatform.ios.includes(LIVE_APP_STORE_IOS_RUNTIME_VERSION)
  ) {
    console.warn(
      `[XPrem OTA] ⚠️ WARNING: Resolved iOS target runtimes do NOT include live App Store v1.1.70 (${LIVE_APP_STORE_IOS_RUNTIME_VERSION})!`,
    );
  }

  // Step 4: Export JS bundles and assets once into `dist/` and generate a shared UUID grouping all platform deploys.
  const metadata = exportBundle();
  const distAbs = path.join(projectRoot, outputDir);
  if (branch === EXPECTED_PRODUCTION_BRANCH) {
    uploadSentrySourceMaps(distAbs, requestedPlatforms);
  } else {
    console.log(`[XPrem OTA] Skipping production Sentry source map upload for non-production branch "${branch}".`);
  }
  const publishGroupId = crypto.randomUUID();
  const deployedSummary = [];

  // Step 5: For every platform + runtimeVersion pair, upload changed files, activate the release, and verify live manifest + bundle.
  // Errors are isolated per (platform, runtimeVersion) so one bad runtime never blocks publishing remaining live App Store binaries.
  for (const platform of requestedPlatforms) {
    const fileNames = collectPlatformFileNames(metadata, platform);
    for (const runtimeVersion of runtimeListByPlatform[platform]) {
      try {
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
            `requestUploadUrl failed for ${platform} (${runtimeVersion}, HTTP ${reqRes.status}): ${errText}`,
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

        let uploadStatus = 'deployed';
        // HTTP 406 means the uploaded bundle is byte-for-byte identical to what is already live on this branch.
        if (markRes.status === 406) {
          uploadStatus = 'identical';
          console.log(
            `[XPrem OTA] ${platform} (${runtimeVersion}): identical to active update on branch ${branch} (HTTP 406).`,
          );
        } else if (!markRes.ok) {
          const errText = await markRes.text();
          throw new Error(
            `markUpdateAsUploaded failed for ${platform} (${runtimeVersion}, HTTP ${markRes.status}): ${errText}`,
          );
        } else {
          console.log(
            `[XPrem OTA] ✅ ${platform} (${runtimeVersion}) update ${updateId} is LIVE on branch "${branch}"!`,
          );
        }

        // Verify the live manifest endpoint returns HTTP 200, valid JSON, matching expectedVersion, and a valid >10KB launchAsset.
        const verification = await prewarmManifestAndBundle(platform, runtimeVersion, expectedVersion);
        if (!verification.ok) {
          deployedSummary.push({
            platform,
            runtimeVersion,
            updateId: String(updateId),
            publishGroupId,
            uploadStatus,
            status: 'failed',
            phase: 'verification',
            error: verification.reason,
            verification,
          });
          continue;
        }

        deployedSummary.push({
          platform,
          runtimeVersion,
          updateId: String(updateId),
          ...(uploadStatus === 'deployed' ? { publishGroupId } : {}),
          status: uploadStatus,
          verification,
        });
      } catch (err) {
        const errorMessage = err?.message || String(err);
        console.error(
          `[XPrem OTA] ❌ Failed for ${platform} (${runtimeVersion}): ${errorMessage}`,
        );
        deployedSummary.push({
          platform,
          runtimeVersion,
          status: 'failed',
          phase: 'publish',
          error: errorMessage,
        });
      }
    }
  }

  // Step 6: Print the final machine-readable summary of every deployed, identical, or failed platform/runtime entry.
  console.log('\n[XPrem OTA] Publish Summary:');
  console.log(JSON.stringify(deployedSummary, null, 2));

  const failedEntries = deployedSummary.filter((entry) => entry.status === 'failed');
  const failedRequired = failedEntries.filter((entry) =>
    isRequiredStoreRuntime(entry.platform, entry.runtimeVersion),
  );

  if (failedRequired.length > 0) {
    console.error(
      `[XPrem OTA] ❌ ${failedRequired.length} required live Store runtime(s) failed publish or verification:`,
      failedRequired.map((entry) => `${entry.platform}:${entry.runtimeVersion} -> ${entry.error}`),
    );
    process.exit(1);
  }

  if (failedEntries.length > 0) {
    console.warn(
      `[XPrem OTA] ⚠️ ${failedEntries.length} non-required runtime(s) failed, but all required live Store runtimes succeeded.`,
    );
  }

  // Archive this verified release snapshot locally so `npm run rollback:xprem` can restore it in seconds without re-bundling.
  // Non-production test branches are namespaced cleanly so QA/test runs never overwrite production rollback snapshots.
  try {
    const { saveReleaseSnapshot } = require('./xprem-rollback.js');
    const snapshotVersionKey =
      branch === EXPECTED_PRODUCTION_BRANCH ? expectedVersion : `${branch}__${expectedVersion}`;
    const saved = saveReleaseSnapshot({
      rootDir: projectRoot,
      distDir: distAbs,
      version: snapshotVersionKey,
      commitHash,
      platforms: requestedPlatforms,
      publishGroupId,
    });
    console.log(
      `[XPrem OTA] 💾 Saved instant rollback snapshot v${saved.version} (${saved.filesCount} files, ${(saved.totalBytes / 1024 / 1024).toFixed(2)} MB) in .xprem-snapshots/${saved.version}`,
    );
  } catch (snapshotErr) {
    console.warn(
      `[XPrem OTA] ⚠️ Could not save local rollback snapshot (${snapshotErr?.message || snapshotErr}); live publish succeeded.`,
    );
  }
};

module.exports = {
  EXPECTED_PRODUCTION_BRANCH,
  KNOWN_ACTIVE_RUNTIME_VERSIONS,
  LIVE_APP_STORE_IOS_RUNTIME_VERSION,
  MIN_VALID_BUNDLE_BYTES,
  REQUIRED_LIVE_STORE_RUNTIMES,
  extractManifestFromResponseText,
  isRequiredStoreRuntime,
  prewarmManifestAndBundle,
  resolveTargetRuntimeVersions,
  verifyReleaseVersionsMatch,
};

// Execute the publish pipeline only when invoked directly via CLI.
if (require.main === module) {
  main().catch((err) => {
    console.error('[XPrem OTA] ❌ Error:', err.message || err);
    process.exit(1);
  });
}
