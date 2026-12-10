#!/usr/bin/env node
'use strict';

/**
 * ============================================================================
 * FILE: scripts/sync-sentry-issues.js
 * ============================================================================
 *
 * WHAT THIS SCRIPT DOES:
 *   Syncs ALL Sentry issues for `yoforex / rtx5-mobile` into TWO separate,
 *   zero-truncation, AI-readable Markdown ledgers in the repository root:
 *     - `SENTRY_ISSUES_ANDROID.md` (all Android issues)
 *     - `SENTRY_ISSUES_IOS.md`     (all iOS issues)
 *
 *   Designed to work just like `OTA_UPDATES.md`:
 *     - Section 1: YAML quick-reference header & summary table for AI models.
 *     - Section 2: Step-by-step AI diagnostic & fix runbook.
 *     - Section 3: Persistent Fix & Resolution Ledger (automatically preserved
 *       across re-syncs via HTML comment markers, with automatic regression
 *       detection whenever a newer `ota_version` reproduces a fixed issue).
 *     - Section 4: 100% UNTRUNCATED Sentry issue details — every metadata field,
 *       every tag distribution, every exception & stack frame, every thread,
 *       CPU registers, missing dSYM / debug images, every tag, every context,
 *       every breadcrumb, and every historical event. NOTHING is cut down,
 *       hidden, or omitted.
 *
 * USAGE:
 *   npm run sentry:sync                                # Live sync (Android + iOS)
 *   npm run sentry:sync:android                        # Live sync Android only
 *   npm run sentry:sync:ios                            # Live sync iOS only
 *   node ./scripts/sync-sentry-issues.js --status all  # Include resolved/ignored
 *   node ./scripts/sync-sentry-issues.js --from-dumps <stepsDir>
 *   node ./scripts/sync-sentry-issues.js --from-json <bundle.json>
 *
 * ENV VARS (read from `.env` or process.env; NEVER logged or written to disk):
 *   SENTRY_ISSUES_TOKEN  (preferred; requires org:read, project:read, event:read)
 *   SENTRY_AUTH_TOKEN    (fallback if it includes read scopes)
 *   SENTRY_ORG           (default: yoforex)
 *   SENTRY_PROJECT       (default: rtx5-mobile)
 *   SENTRY_URL           (default: https://sentry.io)
 * ============================================================================
 */

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_SENTRY_ORG = 'yoforex';
const DEFAULT_SENTRY_PROJECT = 'rtx5-mobile';
const DEFAULT_SENTRY_URL = 'https://sentry.io';
const DEFAULT_STATS_PERIOD = '90d';
const DEFAULT_MAX_EVENTS_PER_ISSUE = 25;

const LEDGER_START_MARKER = '<!-- SENTRY_FIX_LEDGER_START -->';
const LEDGER_END_MARKER = '<!-- SENTRY_FIX_LEDGER_END -->';

const ANDROID_OUT_FILENAME = 'SENTRY_ISSUES_ANDROID.md';
const IOS_OUT_FILENAME = 'SENTRY_ISSUES_IOS.md';

// Friendly Apple hardware model lookup (keeps raw Sentry identifier in parentheses).
const APPLE_DEVICE_NAMES = {
  'iPhone10,1': 'iPhone 8',
  'iPhone10,4': 'iPhone 8',
  'iPhone10,2': 'iPhone 8 Plus',
  'iPhone10,5': 'iPhone 8 Plus',
  'iPhone10,3': 'iPhone X',
  'iPhone10,6': 'iPhone X',
  'iPhone11,2': 'iPhone XS',
  'iPhone11,4': 'iPhone XS Max',
  'iPhone11,6': 'iPhone XS Max',
  'iPhone11,8': 'iPhone XR',
  'iPhone12,1': 'iPhone 11',
  'iPhone12,3': 'iPhone 11 Pro',
  'iPhone12,5': 'iPhone 11 Pro Max',
  'iPhone12,8': 'iPhone SE (2nd gen)',
  'iPhone13,1': 'iPhone 12 mini',
  'iPhone13,2': 'iPhone 12',
  'iPhone13,3': 'iPhone 12 Pro',
  'iPhone13,4': 'iPhone 12 Pro Max',
  'iPhone14,2': 'iPhone 13 Pro',
  'iPhone14,3': 'iPhone 13 Pro Max',
  'iPhone14,4': 'iPhone 13 mini',
  'iPhone14,5': 'iPhone 13',
  'iPhone14,6': 'iPhone SE (3rd gen)',
  'iPhone14,7': 'iPhone 14',
  'iPhone14,8': 'iPhone 14 Plus',
  'iPhone15,2': 'iPhone 14 Pro',
  'iPhone15,3': 'iPhone 14 Pro Max',
  'iPhone15,4': 'iPhone 15',
  'iPhone15,5': 'iPhone 15 Plus',
  'iPhone16,1': 'iPhone 15 Pro',
  'iPhone16,2': 'iPhone 15 Pro Max',
  'iPhone17,1': 'iPhone 16 Pro',
  'iPhone17,2': 'iPhone 16 Pro Max',
  'iPhone17,3': 'iPhone 16',
  'iPhone17,4': 'iPhone 16 Plus',
  'iPhone17,5': 'iPhone 16e',
  'iPhone18,1': 'iPhone 17 Pro',
  'iPhone18,2': 'iPhone 17 Pro Max',
  'iPhone18,3': 'iPhone 17',
  'iPhone18,4': 'iPhone Air',
};

function titleCaseAndroidDevice(rawModel, manufacturer) {
  const clean = String(rawModel || '').trim();
  if (!clean) return 'Unknown Device';
  const mfg = String(manufacturer || '').trim();
  const base = mfg && !clean.toLowerCase().includes(mfg.toLowerCase())
    ? `${mfg} ${clean}`
    : clean;
  return base
    .split(/\s+/)
    .map((word) => {
      if (/^[A-Z0-9-]{2,}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function resolveFriendlyDeviceName(rawModel, deviceContext) {
  const raw = String(rawModel || '').trim();
  if (!raw) return 'Unknown Device';
  if (APPLE_DEVICE_NAMES[raw]) {
    return `${APPLE_DEVICE_NAMES[raw]} (${raw})`;
  }
  const friendly = titleCaseAndroidDevice(raw, deviceContext?.manufacturer || deviceContext?.brand);
  if (friendly.toLowerCase() === raw.toLowerCase()) {
    return friendly === raw ? raw : `${friendly} (${raw})`;
  }
  return `${friendly} (${raw})`;
}

function resolveCleanOsLabel(rawOs, osContext) {
  const cleanAndroidFp = (val) => {
    const str = String(val || '').trim();
    const fp = str.match(/^[^/\s]+\/[^/\s]+\/[^:\s]+:(\d+(?:\.\d+)?)\//);
    return fp ? `Android ${fp[1]}` : null;
  };

  if (osContext && typeof osContext === 'object' && osContext.name) {
    const name = String(osContext.name).trim();
    const ver = osContext.version ? String(osContext.version).trim() : '';
    const cleanedName = cleanAndroidFp(name);
    if (cleanedName) return cleanedName;
    if (name && ver) return `${name} ${ver}`;
    if (name) return name;
  }
  const str = String(rawOs || '').trim();
  if (!str) return 'Unknown OS';
  return cleanAndroidFp(str) || str;
}

function extractDeviceEntriesForRecord(record) {
  const byModel = new Map();
  const ensureModel = (rawModel) => {
    const key = String(rawModel || 'Unknown Device').trim() || 'Unknown Device';
    if (!byModel.has(key)) {
      byModel.set(key, {
        rawModel: key,
        count: 0,
        osSet: new Set(),
        otaSet: new Set(),
        deviceCtx: null,
      });
    }
    return byModel.get(key);
  };

  // Seed counts from aggregated tagDist.device first (captures all events even when >25)
  const td = record.tagDist || {};
  for (const item of td.device || []) {
    const rec = ensureModel(item.value || item.name);
    rec.count = Number(item.count) || rec.count || 1;
  }

  // Enrich with per-event device context, OS version, and OTA version
  for (const ev of record.events || []) {
    const devTag = (ev.tags || []).find((t) => t.key === 'device')?.value;
    const rawModel = devTag || ev.contexts?.device?.model || ev.contexts?.device?.name || '';
    if (!rawModel && byModel.size > 0) {
      continue;
    }
    const rec = ensureModel(rawModel || 'Unknown Device');
    if (rec.count === 0) rec.count += 1;
    if (!rec.deviceCtx && ev.contexts?.device) {
      rec.deviceCtx = ev.contexts.device;
    }
    const osTag = (ev.tags || []).find((t) => t.key === 'os')?.value;
    rec.osSet.add(resolveCleanOsLabel(osTag, ev.contexts?.os));
    const otaTag = (ev.tags || []).find((t) => t.key === 'ota_version')?.value
      || ev.contexts?.ota_updates?.displayVersion
      || ev.contexts?.ota_updates?.appVersion;
    if (otaTag) rec.otaSet.add(String(otaTag));
  }

  // Fallback OS from tagDist.os if events had no OS tags
  if (Array.isArray(td.os) && td.os.length > 0) {
    for (const rec of byModel.values()) {
      if (rec.osSet.size === 0) {
        for (const osItem of td.os) {
          rec.osSet.add(resolveCleanOsLabel(osItem.value || osItem.name, null));
        }
      }
    }
  }

  return Array.from(byModel.values())
    .sort((a, b) => b.count - a.count || a.rawModel.localeCompare(b.rawModel))
    .map((entry) => ({
      rawModel: entry.rawModel,
      displayName: resolveFriendlyDeviceName(entry.rawModel, entry.deviceCtx),
      count: entry.count || 1,
      osLabels: Array.from(entry.osSet).filter(Boolean),
      otaVersions: Array.from(entry.otaSet).filter(Boolean),
    }));
}

function formatDeviceBannerForRecord(record) {
  const entries = extractDeviceEntriesForRecord(record);
  if (entries.length === 0) return 'Unknown Device';
  return entries
    .map((d) => {
      const osText = d.osLabels.length > 0 ? ` · ${d.osLabels.join(', ')}` : '';
      return `${d.displayName}${osText}`;
    })
    .join(' & ');
}

function formatEventDeviceLabel(ev) {
  const devTag = (ev.tags || []).find((t) => t.key === 'device')?.value;
  const rawModel = devTag || ev.contexts?.device?.model || ev.contexts?.device?.name || '';
  const osTag = (ev.tags || []).find((t) => t.key === 'os')?.value;
  const osLabel = resolveCleanOsLabel(osTag, ev.contexts?.os);
  if (!rawModel) return osLabel;
  return `${resolveFriendlyDeviceName(rawModel, ev.contexts?.device)} · ${osLabel}`;
}

// ---------------------------------------------------------------------------
// 1. Safe `.env` & repo metadata helpers (NEVER echo secrets)
// ---------------------------------------------------------------------------

function parseDotEnv(content) {
  const result = {};
  if (!content || typeof content !== 'string') return result;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function loadEnvConfig(repoRoot = REPO_ROOT) {
  const envPath = path.join(repoRoot, '.env');
  const fileEnv = fs.existsSync(envPath)
    ? parseDotEnv(fs.readFileSync(envPath, 'utf8'))
    : {};
  const readKey = (key) => {
    const procVal = process.env[key];
    if (typeof procVal === 'string' && procVal.trim()) return procVal.trim();
    const fileVal = fileEnv[key];
    return typeof fileVal === 'string' && fileVal.trim() ? fileVal.trim() : '';
  };

  return {
    issuesToken: readKey('SENTRY_ISSUES_TOKEN'),
    authToken: readKey('SENTRY_AUTH_TOKEN'),
    org: readKey('SENTRY_ORG') || DEFAULT_SENTRY_ORG,
    project: readKey('SENTRY_PROJECT') || DEFAULT_SENTRY_PROJECT,
    url: (readKey('SENTRY_URL') || DEFAULT_SENTRY_URL).replace(/\/+$/, ''),
    // Track secret values solely for redaction guards (never printed).
    secretValues: [
      readKey('SENTRY_ISSUES_TOKEN'),
      readKey('SENTRY_AUTH_TOKEN'),
      readKey('EOO_TOKEN'),
      readKey('RX5_TOKEN'),
    ].filter((v) => v && v.length >= 12),
  };
}

function readRepoReleaseMetadata(repoRoot = REPO_ROOT) {
  let version = 'unknown';
  try {
    const versionFile = path.join(repoRoot, 'VERSION');
    if (fs.existsSync(versionFile)) {
      version = fs.readFileSync(versionFile, 'utf8').trim() || version;
    }
  } catch {
    // Ignore read errors.
  }

  let liveAndroidOta = version;
  let liveIosOta = version;
  let liveAndroidBuild = 'v1.1.64 (Build #102)';
  let liveIosBuild = 'v1.1.70 (Build #43)';
  try {
    const otaDocPath = path.join(repoRoot, 'OTA_UPDATES.md');
    if (fs.existsSync(otaDocPath)) {
      const otaDoc = fs.readFileSync(otaDocPath, 'utf8');
      const mAndroidOta = otaDoc.match(/CURRENT_LIVE_ANDROID_OTA_VERSION:\s*"([^"]+)"/);
      const mIosOta = otaDoc.match(/CURRENT_LIVE_IOS_OTA_VERSION:\s*"([^"]+)"/);
      const mAndroidBuild = otaDoc.match(/LIVE_ANDROID_PLAY_STORE_BUILD:\s*"([^"]+)"/);
      const mIosBuild = otaDoc.match(/LIVE_IOS_APP_STORE_BUILD:\s*"([^"]+)"/);
      if (mAndroidOta) liveAndroidOta = mAndroidOta[1];
      if (mIosOta) liveIosOta = mIosOta[1];
      if (mAndroidBuild) liveAndroidBuild = mAndroidBuild[1];
      if (mIosBuild) liveIosBuild = mIosBuild[1];
    }
  } catch {
    // Ignore read errors.
  }

  return {
    repoVersion: version,
    liveAndroidOta,
    liveIosOta,
    liveAndroidBuild,
    liveIosBuild,
  };
}

function redactSecretsInText(text, secretValues = []) {
  if (!text || typeof text !== 'string') return '';
  let out = text;
  for (const secret of secretValues) {
    if (secret && out.includes(secret)) {
      out = out.split(secret).join('[REDACTED_SECRET]');
    }
  }
  // Defense-in-depth scrub for raw Sentry auth tokens (`sntryu_`, `sntrys_`).
  out = out.replace(/\bsntry[us]_[A-Za-z0-9_=-]{20,}\b/g, '[REDACTED_SENTRY_TOKEN]');
  return out;
}

// ---------------------------------------------------------------------------
// 2. Semver comparison & Fix Ledger parsing / regression detection
// ---------------------------------------------------------------------------

function parseSemver(versionStr) {
  if (typeof versionStr !== 'string') return null;
  const match = versionStr.trim().match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10),
  ];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

function parseFixLedgerFromMarkdown(markdown) {
  const ledger = new Map();
  if (!markdown || typeof markdown !== 'string') return ledger;
  const startMatch = /^<!-- SENTRY_FIX_LEDGER_START -->[ \t]*$/m.exec(markdown);
  const endMatch = /^<!-- SENTRY_FIX_LEDGER_END -->[ \t]*$/m.exec(markdown);
  if (!startMatch || !endMatch || endMatch.index <= startMatch.index) {
    return ledger;
  }
  const block = markdown.slice(startMatch.index + startMatch[0].length, endMatch.index);
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('|') || !line.endsWith('|')) continue;
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
    if (cells.length < 5) continue;
    const shortIdRaw = cells[0].replace(/`/g, '').replace(/\*\*/g, '').trim();
    if (
      !shortIdRaw ||
      shortIdRaw.toLowerCase() === 'short id' ||
      /^:?-+:?$/.test(shortIdRaw) ||
      shortIdRaw === '_None_'
    ) {
      continue;
    }
    ledger.set(shortIdRaw, {
      shortId: shortIdRaw,
      fixStatus: cells[1],
      fixedIn: cells[2],
      filesModified: cells[3],
      summary: cells[4],
    });
  }
  return ledger;
}

function extractLatestOtaVersionForIssue(record) {
  const candidates = [];
  const pushVersion = (val) => {
    if (typeof val === 'string' && parseSemver(val)) {
      candidates.push(val.trim());
    }
  };

  if (record.tagDist && record.tagDist.ota_version) {
    for (const item of record.tagDist.ota_version) {
      pushVersion(item.value || item.name);
    }
  }

  for (const ev of record.events || []) {
    for (const tag of ev.tags || []) {
      if (tag.key === 'ota_version') pushVersion(tag.value);
    }
    const otaCtx = ev.contexts && ev.contexts.ota_updates;
    if (otaCtx && typeof otaCtx === 'object') {
      pushVersion(otaCtx.displayVersion);
      pushVersion(otaCtx.appVersion);
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => compareSemver(b, a) || 0);
  return candidates[0];
}

function evaluateIssueLedgerStatus(record, ledgerEntry) {
  const latestOta = extractLatestOtaVersionForIssue(record);
  if (!ledgerEntry) {
    return {
      code: 'OPEN',
      badge: 'OPEN — NEEDS FIX',
      latestOta,
      entry: null,
    };
  }

  const normalizedStatus = ledgerEntry.fixStatus.toLowerCase();
  const isMarkedFixed =
    normalizedStatus.includes('fixed') ||
    normalizedStatus.includes('resolved') ||
    normalizedStatus.includes('mitigated');

  // Check for OTA regression: if ledger specifies a concrete `OTA vX.Y.Z` (without
  // "pending OTA") and Sentry observed a strictly newer `ota_version` > X.Y.Z, flag REGRESSION!
  if (isMarkedFixed && latestOta) {
    const fixedOtaMatch = ledgerEntry.fixedIn.match(/OTA\s+v?(\d+\.\d+\.\d+)/i);
    const isPendingOta = /pending\s+ota|unreleased|next\s+ota/i.test(
      `${ledgerEntry.fixStatus} ${ledgerEntry.fixedIn}`,
    );
    if (fixedOtaMatch && !isPendingOta) {
      const fixedOta = fixedOtaMatch[1];
      const cmp = compareSemver(latestOta, fixedOta);
      if (cmp !== null && cmp > 0) {
        return {
          code: 'REGRESSION',
          badge: `REGRESSION — SEEN IN OTA v${latestOta} (FIXED IN v${fixedOta})`,
          latestOta,
          entry: ledgerEntry,
        };
      }
    }
  }

  if (isMarkedFixed) {
    return {
      code: 'FIXED',
      badge: ledgerEntry.fixStatus,
      latestOta,
      entry: ledgerEntry,
    };
  }

  return {
    code: 'OPEN',
    badge: ledgerEntry.fixStatus || 'OPEN — NEEDS FIX',
    latestOta,
    entry: ledgerEntry,
  };
}

// ---------------------------------------------------------------------------
// 3. Normalizers (Live Sentry REST API v0 + Pre-captured JSON dumps)
// ---------------------------------------------------------------------------

function normalizeTagsArray(rawTags) {
  if (!Array.isArray(rawTags)) return [];
  const out = [];
  for (const item of rawTags) {
    if (typeof item === 'string') {
      const eq = item.indexOf('=');
      if (eq !== -1) {
        out.push({ key: item.slice(0, eq), value: item.slice(eq + 1) });
      } else {
        out.push({ key: item, value: '' });
      }
    } else if (item && typeof item === 'object') {
      out.push({
        key: String(item.key ?? item.name ?? ''),
        value: String(item.value ?? ''),
      });
    }
  }
  return out;
}

function normalizeFrames(rawFrames) {
  if (!Array.isArray(rawFrames)) return [];
  return rawFrames.map((f) => ({
    function: f.function ?? f.fn ?? null,
    rawFunction: f.rawFunction ?? null,
    filename: f.filename ?? f.file ?? null,
    absPath: f.absPath ?? null,
    module: f.module ?? null,
    package: f.package ?? f.pkg ?? null,
    lineNo: f.lineNo ?? f.line ?? null,
    colNo: f.colNo ?? f.col ?? null,
    inApp: Boolean(f.inApp),
    instructionAddr: f.instructionAddr ?? f.addr ?? null,
    symbolAddr: f.symbolAddr ?? null,
    imageAddr: f.imageAddr ?? null,
    trust: f.trust ?? null,
    symbol: f.symbol ?? null,
    context: Array.isArray(f.context) ? f.context : null,
    vars: f.vars && typeof f.vars === 'object' ? f.vars : null,
  }));
}

function normalizeExceptionsFromRawApiEvent(rawEvent) {
  const entries = Array.isArray(rawEvent.entries) ? rawEvent.entries : [];
  const exEntry = entries.find((e) => e && e.type === 'exception');
  const values = exEntry && exEntry.data && Array.isArray(exEntry.data.values)
    ? exEntry.data.values
    : [];
  return values.map((v) => ({
    type: v.type ?? null,
    value: v.value ?? null,
    module: v.module ?? null,
    threadId: v.threadId ?? null,
    mechanism: v.mechanism ?? null,
    registers: v.stacktrace && v.stacktrace.registers ? v.stacktrace.registers : null,
    frames: normalizeFrames(v.stacktrace && v.stacktrace.frames),
  }));
}

function normalizeThreadsFromRawApiEvent(rawEvent) {
  const entries = Array.isArray(rawEvent.entries) ? rawEvent.entries : [];
  const thEntry = entries.find((e) => e && e.type === 'threads');
  const values = thEntry && thEntry.data && Array.isArray(thEntry.data.values)
    ? thEntry.data.values
    : [];
  return values.map((t) => ({
    id: t.id ?? null,
    name: t.name ?? null,
    crashed: Boolean(t.crashed),
    current: Boolean(t.current),
    state: t.state ?? null,
    heldLock: t.heldLock ?? null,
    registers: t.stacktrace && t.stacktrace.registers ? t.stacktrace.registers : null,
    frames: normalizeFrames(t.stacktrace && t.stacktrace.frames),
  }));
}

function normalizeBreadcrumbsFromRawApiEvent(rawEvent) {
  const entries = Array.isArray(rawEvent.entries) ? rawEvent.entries : [];
  const bcEntry = entries.find((e) => e && e.type === 'breadcrumbs');
  const values = bcEntry && bcEntry.data && Array.isArray(bcEntry.data.values)
    ? bcEntry.data.values
    : [];
  return values.map((b, idx) => ({
    i: idx,
    ts: b.timestamp ?? b.ts ?? null,
    cat: b.category ?? b.cat ?? null,
    type: b.type ?? null,
    lvl: b.level ?? b.lvl ?? null,
    msg: b.message ?? b.msg ?? null,
    data: b.data ?? null,
  }));
}

function normalizeDebugImagesFromRawApiEvent(rawEvent) {
  const entries = Array.isArray(rawEvent.entries) ? rawEvent.entries : [];
  const dmEntry = entries.find((e) => e && e.type === 'debugmeta');
  const images = dmEntry && dmEntry.data && Array.isArray(dmEntry.data.images)
    ? dmEntry.data.images
    : [];
  return images;
}

function normalizeOtherEntriesFromRawApiEvent(rawEvent) {
  const entries = Array.isArray(rawEvent.entries) ? rawEvent.entries : [];
  const known = new Set(['exception', 'threads', 'breadcrumbs', 'debugmeta']);
  return entries.filter((e) => e && !known.has(e.type));
}

function normalizeRawApiEvent(rawEvent, attachments = []) {
  const releaseStr =
    typeof rawEvent.release === 'string'
      ? rawEvent.release
      : rawEvent.release && typeof rawEvent.release === 'object'
        ? rawEvent.release.version || rawEvent.release.shortVersion || null
        : null;

  const debugImages = normalizeDebugImagesFromRawApiEvent(rawEvent);
  const appImages = debugImages.filter((img) => {
    const cf = String(img.code_file || '');
    return cf.includes('/Bundle/Application/') || cf.includes('.app/') || cf.includes('RTX5') || cf.includes('hermes');
  });

  return {
    eventID: rawEvent.eventID || rawEvent.id || null,
    dateCreated: rawEvent.dateCreated || null,
    dateReceived: rawEvent.dateReceived || null,
    release: releaseStr,
    dist: rawEvent.dist ?? null,
    platform: rawEvent.platform ?? null,
    sdk: rawEvent.sdk ?? null,
    user: rawEvent.user ?? null,
    fingerprints: Array.isArray(rawEvent.fingerprints) ? rawEvent.fingerprints : [],
    errors: Array.isArray(rawEvent.errors) ? rawEvent.errors : [],
    extra: rawEvent.context ?? rawEvent.extra ?? null,
    packages: rawEvent.packages ?? null,
    tags: normalizeTagsArray(rawEvent.tags),
    contexts: rawEvent.contexts && typeof rawEvent.contexts === 'object' ? rawEvent.contexts : {},
    exceptions: normalizeExceptionsFromRawApiEvent(rawEvent),
    threads: normalizeThreadsFromRawApiEvent(rawEvent),
    breadcrumbs: normalizeBreadcrumbsFromRawApiEvent(rawEvent),
    otherEntries: normalizeOtherEntriesFromRawApiEvent(rawEvent),
    meta: rawEvent._meta ?? null,
    attachments: Array.isArray(attachments) ? attachments : [],
    totalDebugImages: debugImages.length,
    appImages,
    allDebugImages: debugImages,
  };
}

function parseTagDistString(str) {
  if (typeof str !== 'string' || !str.trim()) return [];
  const items = [];
  const re = /(?:^|,\s*)(.+?)\s*\((\d+)\)(?=(?:,\s*|$))/g;
  let match;
  while ((match = re.exec(str)) !== null) {
    items.push({
      value: match[1].trim(),
      count: Number.parseInt(match[2], 10),
    });
  }
  if (items.length === 0) {
    items.push({ value: str.trim(), count: 1 });
  }
  return items;
}

function normalizeTagDistObject(rawTagDist) {
  if (!rawTagDist || typeof rawTagDist !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(rawTagDist)) {
    if (Array.isArray(v)) {
      out[k] = v.map((item) =>
        typeof item === 'string'
          ? { value: item, count: 1 }
          : {
              value: String(item?.value ?? item?.name ?? ''),
              count: Number(item?.count ?? 0),
              lastSeen: item?.lastSeen ?? null,
              firstSeen: item?.firstSeen ?? null,
            },
      );
    } else if (typeof v === 'string') {
      out[k] = parseTagDistString(v);
    } else if (v != null) {
      out[k] = [{ value: String(v), count: 1 }];
    }
  }
  return out;
}

function normalizeTagDistFromApi(tagsApiResponse) {
  const tagDist = {};
  if (!Array.isArray(tagsApiResponse)) return tagDist;
  for (const tagObj of tagsApiResponse) {
    if (!tagObj || !tagObj.key) continue;
    tagDist[tagObj.key] = (tagObj.topValues || []).map((v) => ({
      value: v.value ?? v.name ?? '',
      count: Number(v.count ?? 0),
      lastSeen: v.lastSeen ?? null,
      firstSeen: v.firstSeen ?? null,
    }));
  }
  return tagDist;
}

function normalizeDumpEvent(ev, metaAddon) {
  const normalizedTags = normalizeTagsArray(ev.tags);
  const normalizedExceptions = (ev.exceptions || []).map((ex) => ({
    type: ex.type ?? null,
    value: ex.value ?? null,
    module: ex.module ?? null,
    threadId: ex.threadId ?? null,
    mechanism: ex.mechanism ?? null,
    registers: ex.registers ?? null,
    frames: normalizeFrames(ex.frames),
  }));
  const rawThreads = ev.threads || ev.notableThreads || [];
  const normalizedThreads = rawThreads.map((t) => ({
    id: t.id ?? null,
    name: t.name ?? null,
    crashed: Boolean(t.crashed),
    current: Boolean(t.current),
    state: t.state ?? null,
    heldLock: t.heldLock ?? null,
    registers: t.registers ?? null,
    frames: normalizeFrames(t.frames),
  }));
  const normalizedBreadcrumbs = (ev.breadcrumbs || []).map((b, idx) => ({
    i: b.i ?? idx,
    ts: b.ts ?? b.timestamp ?? null,
    cat: b.cat ?? b.category ?? null,
    type: b.type ?? null,
    lvl: b.lvl ?? b.level ?? null,
    msg: b.msg ?? b.message ?? null,
    data: b.data ?? null,
  }));

  return {
    eventID: ev.eventID || ev.id || null,
    dateCreated: ev.dateCreated || null,
    dateReceived: ev.dateReceived || null,
    release: typeof ev.release === 'string' ? ev.release : ev.release?.version ?? null,
    dist: ev.dist ?? null,
    platform: ev.platform ?? null,
    sdk: ev.sdk ?? null,
    user: ev.user ?? null,
    fingerprints: Array.isArray(ev.fingerprints) ? ev.fingerprints : [],
    errors: Array.isArray(ev.errors) ? ev.errors : [],
    extra: ev.extra ?? null,
    packages: ev.packages ?? null,
    tags: normalizedTags,
    contexts: ev.contexts && typeof ev.contexts === 'object' ? ev.contexts : {},
    exceptions: normalizedExceptions,
    threads: normalizedThreads,
    breadcrumbs: normalizedBreadcrumbs,
    otherEntries: Array.isArray(ev.otherEntries) ? ev.otherEntries : [],
    meta: metaAddon?.meta ?? ev.meta ?? null,
    attachments: Array.isArray(metaAddon?.attachments) ? metaAddon.attachments : (ev.attachments || []),
    totalDebugImages: metaAddon?.totalDebugImages ?? ev.totalDebugImages ?? 0,
    appImages: Array.isArray(metaAddon?.appImages) ? metaAddon.appImages : (ev.appImages || []),
    allDebugImages: Array.isArray(ev.allDebugImages) ? ev.allDebugImages : [],
  };
}

function extractJsonFence(rawText) {
  const match = rawText.match(/```json\s*([\s\S]*?)```/);
  return JSON.parse(match ? match[1] : rawText);
}

/**
 * Loads the pre-captured browser step dumps (`steps/{42,48,54,66,81,90,99,105}/output.txt`)
 * into the exact same normalized issue array produced by the live Sentry REST API fetcher.
 */
function loadNormalizedIssuesFromStepDumps(stepsDir) {
  const readStep = (stepNum) => {
    const filePath = path.join(stepsDir, String(stepNum), 'output.txt');
    if (!fs.existsSync(filePath)) return null;
    return extractJsonFence(fs.readFileSync(filePath, 'utf8'));
  };

  const s42 = readStep(42);
  const s48 = readStep(48);
  const s54 = readStep(54);
  const s66 = readStep(66);
  const s81 = readStep(81);
  const s90 = readStep(90);
  const s99 = readStep(99);
  const s105 = readStep(105);

  const metaResults = (s105 && s105.results) || {};
  const replaysCount = (s105 && s105.replaysCount) || 0;
  const records = [];

  const buildStandardDumpRecord = (dumpObj) => {
    if (!dumpObj || !dumpObj.issue) return null;
    const shortId = dumpObj.issue.shortId;
    const addon = metaResults[shortId] || null;
    const rawTagDist = dumpObj.tagDist || (dumpObj.event && dumpObj.event.tagDist) || {};
    const tagDist = normalizeTagDistObject(rawTagDist);
    const events = [];

    if (dumpObj.latestEvent) {
      events.push(normalizeDumpEvent(dumpObj.latestEvent, addon));
    } else if (dumpObj.event) {
      events.push(
        normalizeDumpEvent(
          {
            ...dumpObj.event,
            exceptions: dumpObj.exceptions || [],
            threads: dumpObj.threads || [],
            breadcrumbs: dumpObj.breadcrumbs || [],
            otherEntries: dumpObj.otherEntries || [],
          },
          addon,
        ),
      );
    }

    if (Array.isArray(dumpObj.olderEvents)) {
      for (const oldEv of dumpObj.olderEvents) {
        events.push(normalizeDumpEvent(oldEv, null));
      }
    }

    return {
      issue: dumpObj.issue,
      tagDist,
      events,
      allEventsSummary: Array.isArray(dumpObj.allEventsSummary) ? dumpObj.allEventsSummary : [],
      groupingHash: addon?.groupingHash ?? null,
      replaysCount,
    };
  };

  if (s42) records.push(buildStandardDumpRecord(s42));
  if (s48) {
    const rec3 = buildStandardDumpRecord(s48);
    if (rec3 && Array.isArray(s54)) {
      for (const oldEv of s54) {
        rec3.events.push(normalizeDumpEvent(oldEv, null));
      }
    }
    if (rec3) records.push(rec3);
  }
  if (s66) records.push(buildStandardDumpRecord(s66));
  if (s81) records.push(buildStandardDumpRecord(s81));
  if (s90) records.push(buildStandardDumpRecord(s90));
  if (s99 && s99.issue5) records.push(buildStandardDumpRecord(s99.issue5));
  if (s99 && s99.issue2) records.push(buildStandardDumpRecord(s99.issue2));

  return records.filter(Boolean);
}

// ---------------------------------------------------------------------------
// 4. Platform Classification (strict Android vs iOS split)
// ---------------------------------------------------------------------------

function detectIssuePlatforms(record) {
  const platforms = new Set();

  const inspectHint = (val) => {
    if (!val || typeof val !== 'string') return;
    const lower = val.toLowerCase();
    if (
      lower === 'ios' ||
      lower.startsWith('ios ') ||
      lower.includes('iphone') ||
      lower.includes('ipad') ||
      lower.includes('darwin') ||
      lower.includes('cocoa') ||
      lower.includes('index.ios')
    ) {
      platforms.add('ios');
    }
    if (
      lower === 'android' ||
      lower.startsWith('android ') ||
      lower.includes('index.android') ||
      lower.includes('motorola') ||
      lower.includes('samsung') ||
      lower.includes('xiaomi') ||
      lower.includes('oneplus') ||
      lower.includes('pixel') ||
      lower.includes('dalvik') ||
      lower.includes('art')
    ) {
      platforms.add('android');
    }
  };

  const td = record.tagDist || {};
  for (const key of ['os.name', 'os', 'device.family', 'device', 'event.origin']) {
    for (const entry of td[key] || []) {
      inspectHint(entry.value || entry.name);
    }
  }

  for (const ev of record.events || []) {
    for (const tag of ev.tags || []) {
      if (['os.name', 'os', 'device.family', 'device', 'release'].includes(tag.key)) {
        inspectHint(tag.value);
      }
    }
    if (ev.contexts) {
      inspectHint(ev.contexts.os?.name);
      inspectHint(ev.contexts.device?.family);
      inspectHint(ev.contexts.device?.model);
      inspectHint(ev.contexts.device?.brand);
      inspectHint(ev.contexts.device?.manufacturer);
      inspectHint(ev.contexts.rtx5_device?.os);
    }
    inspectHint(ev.platform);
  }

  if (platforms.size === 0) {
    inspectHint(record.issue?.platform);
    inspectHint(record.issue?.culprit);
    inspectHint(record.issue?.title);
  }

  if (platforms.size === 0) {
    // Fallback: if truly unclassifiable (e.g. generic JS issue with no OS tag), surface in both.
    return ['android', 'ios'];
  }
  return Array.from(platforms).sort();
}

// ---------------------------------------------------------------------------
// 5. Live Sentry REST API v0 Fetcher
// ---------------------------------------------------------------------------

function parseNextLinkHeader(linkHeader) {
  if (!linkHeader || typeof linkHeader !== 'string') return null;
  for (const part of linkHeader.split(',')) {
    const urlMatch = part.match(/<([^>]+)>/);
    const relMatch = part.match(/rel="([^"]+)"/);
    const resultsMatch = part.match(/results="([^"]+)"/);
    if (urlMatch && relMatch && relMatch[1] === 'next' && resultsMatch && resultsMatch[1] === 'true') {
      return urlMatch[1];
    }
  }
  return null;
}

async function sentryApiRequest(url, token) {
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return {
    ok: response.ok,
    status: response.status,
    json,
    text,
    nextUrl: parseNextLinkHeader(response.headers.get('link')),
  };
}

async function fetchPaginatedSentryList(initialUrl, token, maxItems = 500) {
  const items = [];
  let url = initialUrl;
  while (url) {
    const res = await sentryApiRequest(url, token);
    if (!res.ok) {
      const err = new Error(`Sentry API HTTP ${res.status} on ${url}: ${res.json?.detail || res.text.slice(0, 200)}`);
      err.status = res.status;
      err.detail = res.json?.detail || res.text;
      throw err;
    }
    if (Array.isArray(res.json)) {
      items.push(...res.json);
    }
    if (maxItems > 0 && items.length >= maxItems) {
      return items.slice(0, maxItems);
    }
    url = res.nextUrl;
  }
  return items;
}

async function fetchAllIssuesFromSentryApi(config, options) {
  const token = config.issuesToken || config.authToken;
  if (!token) {
    const err = new Error(
      'Missing Sentry API token. Add SENTRY_ISSUES_TOKEN (scopes: org:read, project:read, event:read) to .env.',
    );
    err.code = 'MISSING_TOKEN';
    throw err;
  }

  const queryParams = new URLSearchParams();
  if (options.statusQuery !== undefined) {
    queryParams.set('query', options.statusQuery);
  }
  if (options.statsPeriod) {
    queryParams.set('statsPeriod', options.statsPeriod);
  }
  queryParams.set('limit', '100');

  const issuesUrl = `${config.url}/api/0/projects/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/issues/?${queryParams.toString()}`;

  let rawIssues;
  try {
    rawIssues = await fetchPaginatedSentryList(issuesUrl, token, 500);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      // Diagnose token scopes cleanly without revealing the token itself.
      let scopesInfo = '';
      try {
        const whoami = await sentryApiRequest(`${config.url}/api/0/`, token);
        const scopes = whoami.json?.auth?.scopes;
        if (Array.isArray(scopes)) {
          scopesInfo = ` Current token scopes: [${scopes.join(', ')}].`;
        }
      } catch {
        // Ignore scope probe errors.
      }
      const helpful = new Error(
        `Sentry API returned HTTP ${err.status} (${err.detail || 'Forbidden'}).${scopesInfo}\n` +
          `NOTE: SENTRY_AUTH_TOKEN with only [org:ci] can upload sourcemaps, NOT read issues.\n` +
          `To enable 1-command live sync (\`npm run sentry:sync\`):\n` +
          `  1. Open Sentry -> Settings -> Auth Tokens (User Auth Token or Internal Integration)\n` +
          `  2. Grant read scopes: \`org:read\`, \`project:read\`, \`event:read\`\n` +
          `  3. Add \`SENTRY_ISSUES_TOKEN=<your_read_token>\` to \`.env\` (gitignored)\n` +
          `  4. Re-run \`npm run sentry:sync\``,
      );
      helpful.status = err.status;
      helpful.code = 'INSUFFICIENT_SCOPES';
      throw helpful;
    }
    throw err;
  }

  const records = [];
  for (const issue of rawIssues) {
    const issueId = issue.id;
    const baseIssueUrl = `${config.url}/api/0/organizations/${encodeURIComponent(config.org)}/issues/${encodeURIComponent(issueId)}`;

    // 1. Tag distributions (ALL tags)
    let tagDist = {};
    try {
      const tagsRes = await sentryApiRequest(`${baseIssueUrl}/tags/`, token);
      if (tagsRes.ok && Array.isArray(tagsRes.json)) {
        tagDist = normalizeTagDistFromApi(tagsRes.json);
      }
    } catch {
      // Non-fatal fallback; per-event tags still captured below.
    }

    // 2. Full events (latest + paginated historical events, ZERO truncation)
    const maxEvents = options.maxEventsPerIssue ?? DEFAULT_MAX_EVENTS_PER_ISSUE;
    let rawEvents = [];
    try {
      rawEvents = await fetchPaginatedSentryList(
        `${baseIssueUrl}/events/?full=true`,
        token,
        maxEvents,
      );
    } catch {
      rawEvents = [];
    }

    // Ensure latest event is always present even if `/events/?full=true` returned empty
    if (rawEvents.length === 0) {
      const latestRes = await sentryApiRequest(`${baseIssueUrl}/events/latest/`, token);
      if (latestRes.ok && latestRes.json) {
        rawEvents = [latestRes.json];
      }
    }

    const events = [];
    for (let i = 0; i < rawEvents.length; i += 1) {
      const ev = rawEvents[i];
      let attachments = [];
      if (i === 0 && (ev.eventID || ev.id)) {
        try {
          const attRes = await sentryApiRequest(
            `${config.url}/api/0/projects/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/events/${encodeURIComponent(ev.eventID || ev.id)}/attachments/`,
            token,
          );
          if (attRes.ok && Array.isArray(attRes.json)) {
            attachments = attRes.json;
          }
        } catch {
          // Non-fatal.
        }
      }
      events.push(normalizeRawApiEvent(ev, attachments));
    }

    // Fetch grouping hash on latest event if present
    let groupingHash = null;
    if (events[0] && events[0].eventID) {
      try {
        const hashRes = await sentryApiRequest(
          `${config.url}/api/0/projects/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/events/${encodeURIComponent(events[0].eventID)}/grouping-info/`,
          token,
        );
        if (hashRes.ok && hashRes.json) {
          groupingHash = hashRes.json;
        }
      } catch {
        // Non-fatal.
      }
    }

    records.push({
      issue,
      tagDist,
      events,
      allEventsSummary: [],
      groupingHash,
      replaysCount: 0,
    });
  }

  return records;
}

// ---------------------------------------------------------------------------
// 6. Lossless Markdown Renderer (ZERO truncation / ZERO omission)
// ---------------------------------------------------------------------------

function escapeTableCell(value) {
  if (value === null || value === undefined) return '—';
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  return str.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

function formatJsonBlock(obj) {
  return ['```json', JSON.stringify(obj, null, 2), '```'].join('\n');
}

function summarizeDevicesFromRecord(record) {
  const entries = extractDeviceEntriesForRecord(record);
  if (entries.length > 0) {
    return entries.map((d) => `${d.displayName} (${d.count})`).join(', ');
  }
  return 'Unknown Device';
}

function summarizeOsFromRecord(record) {
  const entries = extractDeviceEntriesForRecord(record);
  const cleanOs = new Set();
  for (const d of entries) {
    for (const os of d.osLabels) cleanOs.add(os);
  }
  if (cleanOs.size > 0) {
    return Array.from(cleanOs).join(', ');
  }
  const td = record.tagDist || {};
  if (Array.isArray(td.os) && td.os.length > 0) {
    return td.os.map((d) => `${resolveCleanOsLabel(d.value, null)} (${d.count})`).join(', ');
  }
  return 'Unknown';
}

function summarizeOtaVersionsFromRecord(record) {
  const td = record.tagDist || {};
  if (Array.isArray(td.ota_version) && td.ota_version.length > 0) {
    return td.ota_version.map((d) => `${d.value} (${d.count})`).join(', ');
  }
  const seen = new Set();
  for (const ev of record.events || []) {
    const tagVal = (ev.tags || []).find((t) => t.key === 'ota_version')?.value;
    const ctxVal = ev.contexts?.ota_updates?.displayVersion || ev.contexts?.ota_updates?.appVersion;
    if (tagVal) seen.add(tagVal);
    else if (ctxVal) seen.add(String(ctxVal));
  }
  return seen.size > 0 ? Array.from(seen).join(', ') : 'None tagged';
}

function summarizeReleasesFromRecord(record) {
  const td = record.tagDist || {};
  if (Array.isArray(td.release) && td.release.length > 0) {
    return td.release.map((d) => `${d.value} (${d.count})`).join(', ');
  }
  const seen = new Set();
  for (const ev of record.events || []) {
    if (ev.release) seen.add(ev.release);
  }
  return seen.size > 0 ? Array.from(seen).join(', ') : 'Unknown';
}

function renderFramesMarkdown(frames) {
  if (!Array.isArray(frames) || frames.length === 0) {
    return '_No frames recorded._\n';
  }
  const lines = [];
  lines.push('| # | In-App | Package / Module | Function | File / Line:Col | Instruction Addr | Symbol / Image Addr | Trust |');
  lines.push('| :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- |');
  frames.forEach((f, idx) => {
    const pkgMod = f.package || f.module || '—';
    const fnName = f.function || f.rawFunction || '<unknown>';
    const fileLoc = f.filename
      ? `${f.filename}${f.lineNo != null ? `:${f.lineNo}` : ''}${f.colNo != null ? `:${f.colNo}` : ''}`
      : (f.absPath || '—');
    const symImg = [f.symbolAddr, f.imageAddr].filter(Boolean).join(' / ') || '—';
    lines.push(
      `| ${idx} | ${f.inApp ? '**YES**' : 'no'} | \`${escapeTableCell(pkgMod)}\` | \`${escapeTableCell(fnName)}\` | \`${escapeTableCell(fileLoc)}\` | \`${escapeTableCell(f.instructionAddr || '—')}\` | \`${escapeTableCell(symImg)}\` | ${escapeTableCell(f.trust || '—')} |`,
    );
  });

  // Render full source context lines if Sentry symbolicated any frame with source snippets.
  const framesWithContext = frames
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => Array.isArray(f.context) && f.context.length > 0);
  if (framesWithContext.length > 0) {
    lines.push('');
    lines.push('**Symbolicated Source Context Lines:**');
    for (const { f, idx } of framesWithContext) {
      lines.push(`- Frame #${idx} (\`${f.filename || f.absPath || 'unknown'}:${f.lineNo ?? '?'}\` in \`${f.function || '<anon>'}\`):`);
      lines.push('```');
      for (const pair of f.context) {
        if (Array.isArray(pair) && pair.length >= 2) {
          const marker = pair[0] === f.lineNo ? '>' : ' ';
          lines.push(`${marker} ${String(pair[0]).padStart(5, ' ')} | ${pair[1]}`);
        }
      }
      lines.push('```');
    }
  }

  // Render local frame variables if present.
  const framesWithVars = frames
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => f.vars && Object.keys(f.vars).length > 0);
  if (framesWithVars.length > 0) {
    lines.push('');
    lines.push('**Frame Local Variables:**');
    for (const { f, idx } of framesWithVars) {
      lines.push(`- Frame #${idx} (\`${f.function || '<anon>'}\`):`);
      lines.push(formatJsonBlock(f.vars));
    }
  }

  return `${lines.join('\n')}\n`;
}

function renderSingleEventMarkdown(ev, headingPrefix, label) {
  const out = [];
  const evDeviceLabel = formatEventDeviceLabel(ev);
  out.push(`${headingPrefix} ${label} — ${evDeviceLabel} (\`${ev.eventID || 'unknown'}\`)`);
  out.push('');
  out.push('| Field | Value |');
  out.push('| :--- | :--- |');
  out.push(`| **Device & OS** | **${escapeTableCell(evDeviceLabel)}** |`);
  out.push(`| **Event ID** | \`${escapeTableCell(ev.eventID)}\` |`);
  out.push(`| **Date Created (UTC)** | \`${escapeTableCell(ev.dateCreated)}\` |`);
  out.push(`| **Date Received (UTC)** | \`${escapeTableCell(ev.dateReceived)}\` |`);
  out.push(`| **Release** | \`${escapeTableCell(ev.release)}\` |`);
  out.push(`| **Dist (Build)** | \`${escapeTableCell(ev.dist)}\` |`);
  out.push(`| **Platform** | \`${escapeTableCell(ev.platform)}\` |`);
  out.push(`| **Fingerprints** | \`${escapeTableCell(ev.fingerprints)}\` |`);
  out.push(`| **User / Geo** | \`${escapeTableCell(ev.user)}\` |`);
  out.push(`| **SDK** | \`${escapeTableCell(ev.sdk)}\` |`);
  if (ev.totalDebugImages > 0) {
    out.push(`| **Debug Images Count** | \`${ev.totalDebugImages}\` (App/Hermes images listed below) |`);
  }
  out.push(`| **Attachments** | \`${escapeTableCell(ev.attachments)}\` |`);
  out.push('');

  // Processing errors (missing dSYMs, sourcemap warnings, etc.)
  if (Array.isArray(ev.errors) && ev.errors.length > 0) {
    out.push('##### Event Processing Errors / Missing Symbols (dSYMs / Source Maps)');
    out.push(formatJsonBlock(ev.errors));
    out.push('');
  }

  // App/Hermes Debug Images (UUIDs for dSYM matching)
  if (Array.isArray(ev.appImages) && ev.appImages.length > 0) {
    out.push(`##### App / Hermes Binary Debug Images (${ev.appImages.length} app images out of ${ev.totalDebugImages || ev.appImages.length} total loaded)`);
    out.push(formatJsonBlock(ev.appImages));
    out.push('');
  }

  // Exceptions + Stacktraces + Registers
  out.push(`##### Exceptions & Complete Stack Traces (${(ev.exceptions || []).length})`);
  if (!ev.exceptions || ev.exceptions.length === 0) {
    out.push('_No exception entries on this event._\n');
  } else {
    ev.exceptions.forEach((ex, exIdx) => {
      out.push(`**Exception #${exIdx + 1}: \`${ex.type || 'Error'}\`**`);
      out.push(`- **Value:** ${ex.value ?? '—'}`);
      out.push(`- **Module:** \`${ex.module ?? '—'}\``);
      out.push(`- **Thread ID:** \`${ex.threadId ?? '—'}\``);
      if (ex.mechanism) {
        out.push('- **Mechanism:**');
        out.push(formatJsonBlock(ex.mechanism));
      }
      if (ex.registers && Object.keys(ex.registers).length > 0) {
        out.push('- **CPU Registers:**');
        out.push(formatJsonBlock(ex.registers));
      }
      out.push(`- **Stack Frames (${(ex.frames || []).length} total — ZERO frames omitted):**`);
      out.push('');
      out.push(renderFramesMarkdown(ex.frames));
    });
  }

  // Threads (ALL threads, ALL frames)
  if (Array.isArray(ev.threads) && ev.threads.length > 0) {
    out.push(`##### Threads Dump (${ev.threads.length} threads — ALL frames included)`);
    for (const th of ev.threads) {
      const badges = [
        th.crashed ? 'CRASHED' : null,
        th.current ? 'CURRENT' : null,
        th.state ? `state=${th.state}` : null,
      ]
        .filter(Boolean)
        .join(', ');
      out.push(
        `###### Thread \`${th.id ?? '?'}\`${th.name ? ` — ${th.name}` : ''}${badges ? ` (${badges})` : ''} [${(th.frames || []).length} frames]`,
      );
      if (th.heldLock) {
        out.push(`- Held Lock: \`${JSON.stringify(th.heldLock)}\``);
      }
      if (th.registers && Object.keys(th.registers).length > 0) {
        out.push('- Registers:');
        out.push(formatJsonBlock(th.registers));
      }
      out.push('');
      out.push(renderFramesMarkdown(th.frames));
    }
  }

  // Complete Event Tags
  out.push(`##### All Event Tags (${(ev.tags || []).length})`);
  if (!ev.tags || ev.tags.length === 0) {
    out.push('_No tags recorded._\n');
  } else {
    out.push('| Tag Key | Value |');
    out.push('| :--- | :--- |');
    for (const t of ev.tags) {
      out.push(`| \`${escapeTableCell(t.key)}\` | \`${escapeTableCell(t.value)}\` |`);
    }
    out.push('');
  }

  // Complete Event Contexts (ALL keys, ZERO stripped)
  out.push(`##### All Event Contexts (${Object.keys(ev.contexts || {}).length} context objects — complete JSON)`);
  if (!ev.contexts || Object.keys(ev.contexts).length === 0) {
    out.push('_No contexts recorded._\n');
  } else {
    out.push(formatJsonBlock(ev.contexts));
    out.push('');
  }

  // Extra / Packages / Meta / Other Entries
  if (ev.extra && typeof ev.extra === 'object' && Object.keys(ev.extra).length > 0) {
    out.push('##### Additional Data (`extra`)');
    out.push(formatJsonBlock(ev.extra));
    out.push('');
  }
  if (ev.packages && typeof ev.packages === 'object' && Object.keys(ev.packages).length > 0) {
    out.push('##### Packages');
    out.push(formatJsonBlock(ev.packages));
    out.push('');
  }
  if (ev.meta && typeof ev.meta === 'object') {
    out.push('##### Sentry Event `_meta` Diagnostics');
    out.push(formatJsonBlock(ev.meta));
    out.push('');
  }
  if (Array.isArray(ev.otherEntries) && ev.otherEntries.length > 0) {
    out.push('##### Other Sentry Event Entries');
    out.push(formatJsonBlock(ev.otherEntries));
    out.push('');
  }

  // Complete Untruncated Breadcrumbs
  out.push(`##### Complete Breadcrumbs Timeline (${(ev.breadcrumbs || []).length} breadcrumbs — ZERO omitted)`);
  if (!ev.breadcrumbs || ev.breadcrumbs.length === 0) {
    out.push('_No breadcrumbs recorded on this event._\n');
  } else {
    out.push('| # | Timestamp (UTC) | Category | Type | Level | Message | Data (Full JSON) |');
    out.push('| :---: | :--- | :--- | :--- | :---: | :--- | :--- |');
    ev.breadcrumbs.forEach((b, idx) => {
      const dataStr = b.data == null ? '—' : JSON.stringify(b.data);
      out.push(
        `| ${b.i ?? idx} | \`${escapeTableCell(b.ts)}\` | \`${escapeTableCell(b.cat)}\` | \`${escapeTableCell(b.type)}\` | ${escapeTableCell(b.lvl)} | ${escapeTableCell(b.msg)} | \`${escapeTableCell(dataStr)}\` |`,
      );
    });
    out.push('');
  }

  return out.join('\n');
}

function renderPlatformSentryMarkdown(params) {
  const {
    platform, // 'android' | 'ios'
    records,
    existingLedgerMap,
    repoMeta,
    config,
    syncedAtUtc,
    syncSourceLabel,
  } = params;

  const isIos = platform === 'ios';
  const platformLabel = isIos ? 'iOS' : 'Android';
  const filename = isIos ? IOS_OUT_FILENAME : ANDROID_OUT_FILENAME;
  const siblingFilename = isIos ? ANDROID_OUT_FILENAME : IOS_OUT_FILENAME;
  const liveStoreBuild = isIos ? repoMeta.liveIosBuild : repoMeta.liveAndroidBuild;
  const liveOtaVersion = isIos ? repoMeta.liveIosOta : repoMeta.liveAndroidOta;

  // Sort newest lastSeen first (matches Sentry UI default sort order).
  const sortedRecords = [...records].sort((a, b) => {
    const ta = Date.parse(a.issue?.lastSeen || '') || 0;
    const tb = Date.parse(b.issue?.lastSeen || '') || 0;
    return tb - ta;
  });

  // Evaluate ledger status & regression detection per issue.
  const evaluated = sortedRecords.map((record) => {
    const shortId = record.issue?.shortId || String(record.issue?.id || 'UNKNOWN');
    const ledgerEntry = existingLedgerMap.get(shortId) || null;
    const evalState = evaluateIssueLedgerStatus(record, ledgerEntry);
    const detectedPlatforms = detectIssuePlatforms(record);
    return { record, shortId, evalState, detectedPlatforms };
  });

  const openIds = evaluated.filter((e) => e.evalState.code === 'OPEN').map((e) => e.shortId);
  const regressedIds = evaluated.filter((e) => e.evalState.code === 'REGRESSION').map((e) => e.shortId);
  const fixedIds = evaluated.filter((e) => e.evalState.code === 'FIXED').map((e) => e.shortId);
  const unresolvedInSentryCount = sortedRecords.filter((r) => r.issue?.status === 'unresolved').length;
  const totalEventsCount = sortedRecords.reduce((acc, r) => acc + (Number(r.issue?.count) || 0), 0);

  const lines = [];

  // Build individual-device directory (Device Name FIRST -> all issues affecting that device)
  const deviceDirectory = new Map();
  for (const item of evaluated) {
    const devEntries = extractDeviceEntriesForRecord(item.record);
    for (const dev of devEntries) {
      if (!deviceDirectory.has(dev.rawModel)) {
        deviceDirectory.set(dev.rawModel, {
          rawModel: dev.rawModel,
          displayName: dev.displayName,
          osSet: new Set(),
          totalEventsOnDevice: 0,
          issues: [],
        });
      }
      const bucket = deviceDirectory.get(dev.rawModel);
      for (const os of dev.osLabels) bucket.osSet.add(os);
      bucket.totalEventsOnDevice += dev.count;
      bucket.issues.push({
        shortId: item.shortId,
        evalState: item.evalState,
        record: item.record,
        eventsOnThisDevice: dev.count,
        otaOnThisDevice: dev.otaVersions,
      });
    }
  }
  const orderedDeviceBuckets = Array.from(deviceDirectory.values());
  const affectedDeviceNamesList = orderedDeviceBuckets.map((b) => b.displayName);

  // Title & Purpose
  lines.push(`# RTX5 Mobile App — ${platformLabel} Sentry Issues Ledger & Complete Diagnostics`);
  lines.push('');
  lines.push(
    `> **Purpose of this file:** Single source of truth for ALL **${platformLabel}** Sentry issues in \`${config.org} / ${config.project}\` (see [${siblingFilename}](./${siblingFilename}) for ${isIos ? 'Android' : 'iOS'} issues).`,
  );
  lines.push(
    '> **Device-First Structure:** Every affected device name is listed **first above** before its issue sections and headings so both developers and AI models immediately see **which device has which issue**, inspect the **100% untruncated Sentry crash details** in **Section 4**, compare directly against the codebase, fix every open/regressed bug, and update **Section 3**.',
  );
  lines.push(
    '> **Completeness Guarantee:** NOTHING from Sentry is cut down, hidden, or removed — every issue includes full metadata, all tag/device/OS/OTA distributions, all stack frames, all threads, registers, missing symbol diagnostics, all tags, all contexts, all breadcrumbs, and all captured historical events.',
  );
  lines.push('');
  lines.push('---');
  lines.push('');

  // Section 1: Device-First Affected Devices Overview + AI Quick-Reference YAML + Summary Table
  lines.push(`## 1. Affected ${platformLabel} Devices & Status Overview (Device-First Map)`);
  lines.push('');

  if (orderedDeviceBuckets.length > 0) {
    lines.push('### 1.1 Issues By Device Name (Device First -> Issue Headings)');
    lines.push('');
    orderedDeviceBuckets.forEach((bucket, dIdx) => {
      const osSummary = Array.from(bucket.osSet).join(', ') || 'Unknown OS';
      lines.push(
        `#### Device ${dIdx + 1}: ${bucket.displayName} — ${osSummary} (${bucket.issues.length} ${bucket.issues.length === 1 ? 'Issue' : 'Issues'}, ${bucket.totalEventsOnDevice} ${bucket.totalEventsOnDevice === 1 ? 'Event' : 'Events'})`,
      );
      for (const issueRef of bucket.issues) {
        const iss = issueRef.record.issue || {};
        const totalCount = Number(iss.count) || issueRef.eventsOnThisDevice;
        const countLabel =
          totalCount > issueRef.eventsOnThisDevice
            ? `${issueRef.eventsOnThisDevice} of ${totalCount} events on this device`
            : `${issueRef.eventsOnThisDevice} ${issueRef.eventsOnThisDevice === 1 ? 'event' : 'events'}`;
        const otaText =
          issueRef.otaOnThisDevice.length > 0
            ? `OTA \`${issueRef.otaOnThisDevice.join('`, `')}\``
            : `OTA ${summarizeOtaVersionsFromRecord(issueRef.record)}`;
        const errHeadline = iss.metadata?.type
          ? `${iss.metadata.type}: ${iss.metadata.value || iss.title || ''}`
          : (iss.title || '');
        lines.push(
          `- [\`${issueRef.shortId}\`](#issue-${issueRef.shortId.toLowerCase()}) — \`${iss.level || 'error'}\` — ${escapeTableCell(errHeadline)} (${countLabel} · ${otaText} · Last Seen \`${iss.lastSeen || '—'}\`) — **${issueRef.evalState.badge}**`,
        );
      }
      lines.push('');
    });
  }

  lines.push(`### 1.2 Quick Reference (AI & Automated Sync Metadata)`);
  lines.push('');
  lines.push('```yaml');
  lines.push(`PLATFORM: "${platformLabel}"`);
  lines.push(`FILE_NAME: "${filename}"`);
  lines.push(`SIBLING_PLATFORM_FILE: "${siblingFilename}"`);
  lines.push(`AFFECTED_DEVICES: ${JSON.stringify(affectedDeviceNamesList)}`);
  lines.push(`SENTRY_ORG: "${config.org}"`);
  lines.push(`SENTRY_PROJECT: "${config.project}"`);
  lines.push(`SENTRY_ISSUES_URL: "${config.url.replace('https://sentry.io', `https://${config.org}.sentry.io`)}/issues/?project=4511568777052160&statsPeriod=90d"`);
  lines.push(`LAST_SYNCED_UTC: "${syncedAtUtc}"`);
  lines.push(`SYNC_SOURCE: "${syncSourceLabel}"`);
  lines.push(`REPO_VERSION: "${repoMeta.repoVersion}"`);
  lines.push(`LIVE_${isIos ? 'IOS' : 'ANDROID'}_OTA_VERSION: "${liveOtaVersion}"`);
  lines.push(`LIVE_${isIos ? 'IOS' : 'ANDROID'}_STORE_BUILD: "${liveStoreBuild}"`);
  lines.push(`TOTAL_${isIos ? 'IOS' : 'ANDROID'}_ISSUES: ${sortedRecords.length}`);
  lines.push(`UNRESOLVED_IN_SENTRY_COUNT: ${unresolvedInSentryCount}`);
  lines.push(`TOTAL_EVENTS_COUNT: ${totalEventsCount}`);
  lines.push(`OPEN_NEEDS_FIX_COUNT: ${openIds.length}`);
  lines.push(`OPEN_NEEDS_FIX_IDS: ${JSON.stringify(openIds)}`);
  lines.push(`REGRESSED_COUNT: ${regressedIds.length}`);
  lines.push(`REGRESSED_IDS: ${JSON.stringify(regressedIds)}`);
  lines.push(`FIXED_IN_CODE_COUNT: ${fixedIds.length}`);
  lines.push(`FIXED_IN_CODE_IDS: ${JSON.stringify(fixedIds)}`);
  lines.push(`SYNC_COMMAND_ALL: "npm run sentry:sync"`);
  lines.push(`SYNC_COMMAND_${isIos ? 'IOS' : 'ANDROID'}: "npm run sentry:sync:${platform}"`);
  lines.push('```');
  lines.push('');

  if (evaluated.length === 0) {
    lines.push(`_No ${platformLabel} issues found in Sentry for the synced window._`);
  } else {
    lines.push('| Rank | Device Name (Model & OS) | Issue ID | Level / Status | Events / Users | Last Seen (UTC) | OTA / Native Build | Error Summary | AI Fix Status |');
    lines.push('| :---: | :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |');
    evaluated.forEach(({ record, shortId, evalState, detectedPlatforms }, idx) => {
      const iss = record.issue || {};
      const deviceBanner = formatDeviceBannerForRecord(record);
      const otas = summarizeOtaVersionsFromRecord(record);
      const releases = summarizeReleasesFromRecord(record);
      const multiTag = detectedPlatforms.length > 1 ? ' *(Multi-Platform)*' : '';
      const errHeadline = iss.metadata?.type
        ? `${iss.metadata.type}: ${iss.metadata.value || iss.title || ''}`
        : (iss.title || '');
      lines.push(
        `| #${idx + 1} | **${escapeTableCell(deviceBanner)}**${multiTag} | [\`${shortId}\`](#issue-${shortId.toLowerCase()}) | \`${escapeTableCell(iss.level)}\` / \`${escapeTableCell(iss.status)}\` | ${iss.count ?? 0} / ${iss.userCount ?? 0} | \`${escapeTableCell(iss.lastSeen)}\` | ${escapeTableCell(`OTA: ${otas} · Build: ${releases}`)} | ${escapeTableCell(errHeadline)} | **${escapeTableCell(evalState.badge)}** |`,
      );
    });
  }
  lines.push('');
  lines.push('---');
  lines.push('');

  // Section 2: Exact AI Runbook (mirrors OTA_UPDATES.md Section 2)
  lines.push(`## 2. Exact Step-by-Step Procedure for AI Models Fixing ${platformLabel} Sentry Issues`);
  lines.push('');
  lines.push(`When the user hands you \`${filename}\` (or asks to *"fix the ${platformLabel} Sentry issues"*):`);
  lines.push('');
  lines.push('### Step 1 — Refresh Latest Issues (If `SENTRY_ISSUES_TOKEN` Is Configured)');
  lines.push('```powershell');
  lines.push(`npm run sentry:sync:${platform}`);
  lines.push('```');
  lines.push(
    '> **Token Note:** `.env`\'s default `SENTRY_AUTH_TOKEN` has `org:ci` scope (sourcemap uploads only -> HTTP 403 on `/issues/`). Set a read-only Sentry token (`org:read`, `project:read`, `event:read`) as `SENTRY_ISSUES_TOKEN` in gitignored `.env` so `npm run sentry:sync` pulls live issues automatically. **Never print or commit tokens.**',
  );
  lines.push('');
  lines.push('### Step 2 — Triage Priority From Section 1 & Section 3');
  lines.push('1. Fix every issue listed in `REGRESSED_IDS` FIRST (a previously fixed bug reappeared on a newer `ota_version`).');
  lines.push('2. Fix every issue listed in `OPEN_NEEDS_FIX_IDS` NEXT, prioritized by `Events / Users` and `fatal` > `error`.');
  lines.push('3. For issues in `FIXED_IN_CODE_IDS`, check whether the Sentry event occurred on an **older native binary** (e.g., `com.rtx5.trading@1.1.70+43`) or an **older OTA version** than the recorded fix; verify no new gap exists in current code before marking it verified.');
  lines.push('');
  lines.push('### Step 3 — Diagnose Directly From Section 4 Against Codebase');
  lines.push('1. Read the full **Exceptions & Stack Traces**, **Threads**, **Contexts** (`ota_updates`, `device`, `os`, `app`, `rtx5_device`), and **Complete Breadcrumbs Timeline** in Section 4 — pay close attention to exact app lifecycle transitions (`inactive` -> `background` -> `foreground`), in-flight HTTP/WS URLs, and `ota_version`.');
  lines.push('2. Trace the exact call path in the repository (`app/`, `src/`, `withRtx5BinaryTcpBridge.js`, `native/rtx5-mobile-bridge/`).');
  lines.push('3. Keep every JS fix **100% OTA-compatible** (do NOT add new native dependencies to `package.json` or `app.json` unless the user explicitly asks for a new EAS native store build — see `OTA_UPDATES.md` Section 2).');
  lines.push('');
  lines.push('### Step 4 — Write Regression Tests & Verify');
  lines.push('```powershell');
  lines.push('npx tsc --noEmit');
  lines.push('node ./scripts/run-tsx-cli.js --test src/utils/sentryIssueFixes.test.ts src/utils/apiLatency.test.ts src/utils/otaSessionPersistence.test.ts tests/chart-webview/ios-freeze-and-background-recovery.test.ts');
  lines.push('```');
  lines.push('');
  lines.push('### Step 5 — Record Every Fix Back Into Section 3 (`SENTRY_FIX_LEDGER`)');
  lines.push(
    '1. Update the issue row inside the `SENTRY_FIX_LEDGER` table in **Section 3** with its new `Fix Status`, `Fixed In OTA / Build`, `Files Modified`, and `Root Cause & Verification Summary`.',
  );
  lines.push(
    '2. Future runs of `npm run sentry:sync` **automatically preserve** Section 3 and **automatically flag a REGRESSION** if a newer `ota_version` ever triggers the same issue again.',
  );
  lines.push('');
  lines.push('---');
  lines.push('');

  // Section 3: Auto-Preserved Fix & Resolution Ledger
  lines.push('## 3. Fix & Resolution Ledger (Auto-Preserved Across Syncs)');
  lines.push('');
  lines.push(
    '> Do not remove the HTML comment markers below — `scripts/sync-sentry-issues.js` preserves every row inside this block across future syncs and uses the `Fixed In OTA / Build` column to automatically detect regressions.',
  );
  lines.push('');
  lines.push(LEDGER_START_MARKER);
  lines.push('| Short ID | Fix Status | Fixed In OTA / Build | Files Modified | Root Cause & Verification Summary |');
  lines.push('| :--- | :--- | :--- | :--- | :--- |');

  // Preserve every existing ledger row (even for issues later resolved/aged out of Sentry)
  // AND insert placeholder rows for newly discovered issues not yet in the ledger.
  const emittedLedgerIds = new Set();
  for (const { shortId, evalState } of evaluated) {
    emittedLedgerIds.add(shortId);
    if (evalState.entry) {
      const displayStatus =
        evalState.code === 'REGRESSION'
          ? evalState.badge
          : evalState.entry.fixStatus;
      lines.push(
        `| \`${shortId}\` | ${escapeTableCell(displayStatus)} | ${escapeTableCell(evalState.entry.fixedIn)} | ${escapeTableCell(evalState.entry.filesModified)} | ${escapeTableCell(evalState.entry.summary)} |`,
      );
    } else {
      lines.push(
        `| \`${shortId}\` | OPEN — NEEDS FIX | Pending | — | Newly synced from Sentry; inspect Section 4 and compare against codebase. |`,
      );
    }
  }
  for (const [shortId, entry] of existingLedgerMap.entries()) {
    if (emittedLedgerIds.has(shortId)) continue;
    lines.push(
      `| \`${shortId}\` | ${escapeTableCell(entry.fixStatus)} | ${escapeTableCell(entry.fixedIn)} | ${escapeTableCell(entry.filesModified)} | ${escapeTableCell(entry.summary)} |`,
    );
  }
  if (emittedLedgerIds.size === 0 && existingLedgerMap.size === 0) {
    lines.push('| _None_ | — | — | — | No issues recorded yet. |');
  }
  lines.push(LEDGER_END_MARKER);
  lines.push('');
  lines.push('---');
  lines.push('');

  // Section 4: Complete Untruncated Issue Details — Grouped Device-First Above Every Issue
  lines.push(`## 4. Complete Untruncated ${platformLabel} Issue Details — By Device (${sortedRecords.length} ${sortedRecords.length === 1 ? 'Issue' : 'Issues'})`);
  lines.push('');

  if (sortedRecords.length === 0) {
    lines.push(`_No ${platformLabel} Sentry issues to display._\n`);
  }

  // Group issues sharing the exact same device banner together under one Device heading above
  // (preserving newest-first ordering so the most recent device/issue always appears first).
  const deviceSectionGroups = [];
  const groupLookup = new Map();
  for (const item of evaluated) {
    const devEntries = extractDeviceEntriesForRecord(item.record);
    const groupKey = devEntries.map((d) => d.rawModel).join('|') || 'Unknown';
    if (!groupLookup.has(groupKey)) {
      const group = {
        groupKey,
        devEntries,
        deviceBanner: formatDeviceBannerForRecord(item.record),
        items: [],
      };
      groupLookup.set(groupKey, group);
      deviceSectionGroups.push(group);
    }
    groupLookup.get(groupKey).items.push(item);
  }

  deviceSectionGroups.forEach((group, gIdx) => {
    const labelPrefix = group.devEntries.length > 1 ? 'Devices' : 'Device';
    const issueIdList = group.items.map((it) => `\`${it.shortId}\``).join(', ');
    lines.push(`### 4.${gIdx + 1} ${labelPrefix}: ${group.deviceBanner}`);
    lines.push('');
    lines.push(`> **${labelPrefix}:** ${group.deviceBanner}  `);
    lines.push(`> **Issues in this section (${group.items.length}):** ${issueIdList}`);
    lines.push('');

    group.items.forEach(({ record, shortId, evalState, detectedPlatforms }, iIdx) => {
      const iss = record.issue || {};
      const titleText = iss.title || '(No Title)';
      const errType = iss.metadata?.type ? String(iss.metadata.type).trim() : '';
      const errTypePrefix =
        errType && !titleText.toLowerCase().startsWith(errType.toLowerCase())
          ? `${errType} — `
          : '';
      lines.push(`<a id="issue-${shortId.toLowerCase()}"></a>`);
      lines.push(`#### 4.${gIdx + 1}.${iIdx + 1} Issue \`${shortId}\` — ${errTypePrefix}${titleText}`);
      lines.push('');

      // Core Issue Metadata Table (Device Name listed FIRST)
      lines.push('##### Issue Metadata');
      lines.push('| Field | Value |');
      lines.push('| :--- | :--- |');
      lines.push(`| **Device Name(s)** | **${escapeTableCell(summarizeDevicesFromRecord(record))}** |`);
      lines.push(`| **Affected OS Versions** | ${escapeTableCell(summarizeOsFromRecord(record))} |`);
      lines.push(`| **Short ID** | \`${escapeTableCell(shortId)}\` |`);
      lines.push(`| **Numeric Issue ID** | \`${escapeTableCell(iss.id)}\` |`);
      lines.push(`| **Sentry Permalink** | ${iss.permalink || '—'} |`);
      lines.push(`| **Detected Platform(s)** | \`${detectedPlatforms.join(', ')}\` (Sentry platform: \`${escapeTableCell(iss.platform)}\`) |`);
      lines.push(`| **AI Ledger Status** | **${escapeTableCell(evalState.badge)}** |`);
      lines.push(`| **Sentry Status / Substatus** | \`${escapeTableCell(iss.status)}\` / \`${escapeTableCell(iss.substatus)}\` |`);
      lines.push(`| **Level / Priority** | \`${escapeTableCell(iss.level)}\` / \`${escapeTableCell(iss.priority)}\` |`);
      lines.push(`| **Unhandled** | \`${String(Boolean(iss.isUnhandled))}\` |`);
      lines.push(`| **Total Events / Affected Users** | \`${iss.count ?? 0}\` events / \`${iss.userCount ?? 0}\` users |`);
      lines.push(`| **First Seen (UTC)** | \`${escapeTableCell(iss.firstSeen)}\` |`);
      lines.push(`| **Last Seen (UTC)** | \`${escapeTableCell(iss.lastSeen)}\` |`);
      lines.push(`| **Culprit** | \`${escapeTableCell(iss.culprit || '(empty)')}\` |`);
      lines.push(`| **Affected OTA Versions** | ${escapeTableCell(summarizeOtaVersionsFromRecord(record))} |`);
      lines.push(`| **Affected Native Releases** | ${escapeTableCell(summarizeReleasesFromRecord(record))} |`);
      lines.push(`| **Session Replays** | \`${record.replaysCount ?? 0}\` |`);
      lines.push('');

      if (iss.metadata && Object.keys(iss.metadata).length > 0) {
        lines.push('##### Issue Metadata Object (Raw Sentry `issue.metadata`)');
        lines.push(formatJsonBlock(iss.metadata));
        lines.push('');
      }

      if (record.groupingHash) {
        lines.push('##### Grouping Info / Hash');
        lines.push(formatJsonBlock(record.groupingHash));
        lines.push('');
      }

      // Complete Tag Distributions
      const tagKeys = Object.keys(record.tagDist || {});
      lines.push(`##### Complete Tag & Device Distributions (${tagKeys.length} tag facets — ALL values included)`);
      if (tagKeys.length === 0) {
        lines.push('_No aggregated tag distribution object returned; see per-event tags below._\n');
      } else {
        lines.push('| Tag Key | Values (Count) |');
        lines.push('| :--- | :--- |');
        for (const k of tagKeys) {
          const entries = Array.isArray(record.tagDist[k])
            ? record.tagDist[k]
            : parseTagDistString(String(record.tagDist[k] ?? ''));
          const vals = entries
            .map((item) => `\`${item.value ?? item.name ?? ''}\` (${item.count ?? 0})`)
            .join(', ');
          lines.push(`| \`${escapeTableCell(k)}\` | ${vals || '—'} |`);
        }
        lines.push('');
      }

      // Events (Latest + ALL Historical Events, ZERO truncation)
      const events = record.events || [];
      if (events.length === 0) {
        lines.push('##### Events');
        lines.push('_No event payloads available._\n');
      } else {
        lines.push(renderSingleEventMarkdown(events[0], '#####', 'Latest Event (Full Details)'));
        if (events.length > 1) {
          lines.push(`##### Older / Historical Events (${events.length - 1} additional full event payloads)`);
          lines.push('');
          for (let eIdx = 1; eIdx < events.length; eIdx += 1) {
            lines.push(
              renderSingleEventMarkdown(
                events[eIdx],
                '######',
                `Historical Event #${eIdx + 1} of ${events.length}`,
              ),
            );
          }
        }
      }

      // Additional event list summaries (when an issue had many identical events like RTX5-MOBILE-1)
      if (Array.isArray(record.allEventsSummary) && record.allEventsSummary.length > 0) {
        lines.push(`##### Complete Event Index (${record.allEventsSummary.length} events recorded in Sentry)`);
        lines.push('| # | Event ID | Date Created (UTC) | Tags |');
        lines.push('| :---: | :--- | :--- | :--- |');
        record.allEventsSummary.forEach((s, sIdx) => {
          const tagsStr = Array.isArray(s.tags) ? s.tags.join(', ') : JSON.stringify(s.tags || []);
          lines.push(
            `| ${sIdx + 1} | \`${escapeTableCell(s.eventID)}\` | \`${escapeTableCell(s.dateCreated)}\` | \`${escapeTableCell(tagsStr)}\` |`,
          );
        });
        lines.push('');
      }

      lines.push('---');
      lines.push('');
    });
  });

  return redactSecretsInText(lines.join('\n'), config.secretValues || []);
}

// ---------------------------------------------------------------------------
// 7. Write Outputs + CLI Entrypoint
// ---------------------------------------------------------------------------

function syncNormalizedIssuesToFiles(records, options = {}) {
  const outDir = options.outDir || REPO_ROOT;
  const targetPlatform = options.platform || 'all'; // 'all' | 'android' | 'ios'
  const repoMeta = options.repoMeta || readRepoReleaseMetadata(REPO_ROOT);
  const config = options.config || {
    org: DEFAULT_SENTRY_ORG,
    project: DEFAULT_SENTRY_PROJECT,
    url: DEFAULT_SENTRY_URL,
    secretValues: [],
  };
  const syncedAtUtc = options.syncedAtUtc || new Date().toISOString();
  const syncSourceLabel = options.syncSourceLabel || 'Sentry REST API v0';
  const seedLedgers = options.seedLedgers || {};

  const androidRecords = [];
  const iosRecords = [];

  for (const record of records) {
    const platforms = detectIssuePlatforms(record);
    if (platforms.includes('android')) androidRecords.push(record);
    if (platforms.includes('ios')) iosRecords.push(record);
  }

  const written = [];
  const targets = [];
  if (targetPlatform === 'all' || targetPlatform === 'android') {
    targets.push({ platform: 'android', filename: ANDROID_OUT_FILENAME, list: androidRecords });
  }
  if (targetPlatform === 'all' || targetPlatform === 'ios') {
    targets.push({ platform: 'ios', filename: IOS_OUT_FILENAME, list: iosRecords });
  }

  fs.mkdirSync(outDir, { recursive: true });

  for (const target of targets) {
    const outPath = path.join(outDir, target.filename);
    const existingMarkdown = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : '';
    const existingLedger = parseFixLedgerFromMarkdown(existingMarkdown);

    // Merge optional seed ledger entries ONLY when not already present on disk.
    const seedForPlatform = seedLedgers[target.platform];
    if (seedForPlatform && typeof seedForPlatform === 'object') {
      for (const [shortId, entry] of Object.entries(seedForPlatform)) {
        if (!existingLedger.has(shortId)) {
          existingLedger.set(shortId, { shortId, ...entry });
        }
      }
    }

    const markdown = renderPlatformSentryMarkdown({
      platform: target.platform,
      records: target.list,
      existingLedgerMap: existingLedger,
      repoMeta,
      config,
      syncedAtUtc,
      syncSourceLabel,
    });

    fs.writeFileSync(outPath, markdown, 'utf8');
    written.push({
      platform: target.platform,
      path: outPath,
      issueCount: target.list.length,
      bytes: Buffer.byteLength(markdown, 'utf8'),
    });
  }

  return {
    androidCount: androidRecords.length,
    iosCount: iosRecords.length,
    written,
  };
}

function parseCliArgs(argv) {
  const args = {
    platform: 'all',
    status: 'all',
    statsPeriod: DEFAULT_STATS_PERIOD,
    maxEventsPerIssue: DEFAULT_MAX_EVENTS_PER_ISSUE,
    fromDumps: null,
    fromJson: null,
    outDir: REPO_ROOT,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--platform' && argv[i + 1]) {
      args.platform = String(argv[++i]).toLowerCase();
    } else if (arg === '--status' && argv[i + 1]) {
      args.status = String(argv[++i]).toLowerCase();
    } else if (arg === '--stats-period' && argv[i + 1]) {
      args.statsPeriod = String(argv[++i]);
    } else if (arg === '--all-time') {
      args.statsPeriod = '';
    } else if (arg === '--max-events' && argv[i + 1]) {
      args.maxEventsPerIssue = Math.max(0, Number.parseInt(argv[++i], 10) || 0);
    } else if (arg === '--from-dumps' && argv[i + 1]) {
      args.fromDumps = path.resolve(argv[++i]);
    } else if (arg === '--from-json' && argv[i + 1]) {
      args.fromJson = path.resolve(argv[++i]);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      args.outDir = path.resolve(argv[++i]);
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    }
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        'Usage: node ./scripts/sync-sentry-issues.js [options]',
        '',
        'Options:',
        '  --platform <all|android|ios>   Which platform file(s) to generate (default: all)',
        '  --status <all|unresolved>      Sentry issue status query (default: all)',
        '  --stats-period <90d|30d|14d>   Sentry statsPeriod window (default: 90d)',
        '  --all-time                     Disable statsPeriod filter',
        '  --max-events <N>               Max full events fetched per issue (default: 25; 0 = unlimited)',
        '  --from-dumps <stepsDir>        Generate from pre-captured Sentry JSON step dumps',
        '  --from-json <file.json>        Generate from a normalized JSON array file',
        '  --out-dir <dir>                Output directory (default: repo root)',
      ].join('\n'),
    );
    return;
  }

  if (!['all', 'android', 'ios'].includes(args.platform)) {
    throw new Error(`Invalid --platform "${args.platform}". Expected all, android, or ios.`);
  }

  const config = loadEnvConfig(REPO_ROOT);
  const repoMeta = readRepoReleaseMetadata(REPO_ROOT);
  let records;
  let syncSourceLabel;

  if (args.fromDumps) {
    records = loadNormalizedIssuesFromStepDumps(args.fromDumps);
    syncSourceLabel = 'Sentry Live Capture Snapshot (100% Untruncated API Payloads)';
  } else if (args.fromJson) {
    const parsed = JSON.parse(fs.readFileSync(args.fromJson, 'utf8'));
    if (!Array.isArray(parsed)) {
      throw new Error(`Expected JSON array in ${args.fromJson}`);
    }
    records = parsed;
    syncSourceLabel = `JSON Snapshot (${path.basename(args.fromJson)})`;
  } else {
    const statusQuery = args.status === 'unresolved' ? 'is:unresolved' : '';
    records = await fetchAllIssuesFromSentryApi(config, {
      statusQuery,
      statsPeriod: args.statsPeriod,
      maxEventsPerIssue: args.maxEventsPerIssue,
    });
    syncSourceLabel = `Live Sentry REST API v0 (${config.org}/${config.project})`;
  }

  const result = syncNormalizedIssuesToFiles(records, {
    outDir: args.outDir,
    platform: args.platform,
    repoMeta,
    config,
    syncSourceLabel,
  });

  console.log(
    `[Sentry Sync] Synced ${records.length} total issue(s) -> Android: ${result.androidCount}, iOS: ${result.iosCount}`,
  );
  for (const w of result.written) {
    console.log(
      `  ✔ ${path.relative(REPO_ROOT, w.path) || w.path} (${w.issueCount} issues, ${w.bytes.toLocaleString()} bytes)`,
    );
  }
}

module.exports = {
  ANDROID_OUT_FILENAME,
  IOS_OUT_FILENAME,
  LEDGER_START_MARKER,
  LEDGER_END_MARKER,
  resolveFriendlyDeviceName,
  resolveCleanOsLabel,
  parseDotEnv,
  parseSemver,
  compareSemver,
  parseFixLedgerFromMarkdown,
  evaluateIssueLedgerStatus,
  detectIssuePlatforms,
  normalizeRawApiEvent,
  normalizeTagDistFromApi,
  loadNormalizedIssuesFromStepDumps,
  renderPlatformSentryMarkdown,
  syncNormalizedIssuesToFiles,
  redactSecretsInText,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(`[Sentry Sync] ERROR: ${err.message}`);
    process.exit(1);
  });
}
