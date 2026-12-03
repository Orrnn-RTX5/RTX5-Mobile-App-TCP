/**
 * FILE: scripts/verify-guest-flow-nexa.ts
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Read-only diagnostic script that checks the unauthenticated ("guest")
 *   market-data endpoints for the Nexa broker:
 *     1. Resolves Nexa through the app's broker directory (`getBrokerDirectory`).
 *     2. Builds the public guest broker context (`createPublicBrokerContext`).
 *     3. Probes four anonymous read-only REST endpoints (`/health`,
 *        `/broker/config?broker_id=Nexa`, `/instruments`, and `/quotes`) and
 *        records HTTP statuses, registration flags, and symbol/quote counts.
 *     4. Saves the JSON evidence report to `../.codex-artifacts/guest-flow-nexa-validation.json`.
 *   Never registers accounts or places trades.
 *
 * HOW TO RUN IT:
 *   node ./scripts/run-tsx-cli.js scripts/verify-guest-flow-nexa.ts
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

function loadEnvFile(filePath: string): void {
  const fullPath = resolve(process.cwd(), filePath);
  if (!existsSync(fullPath)) return;
  for (const rawLine of readFileSync(fullPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    if (!key || process.env[key] !== undefined) continue;
    let value = line.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

// Runs read-only broker discovery and anonymous REST endpoint checks for Nexa, then writes a JSON evidence file.
async function main() {
  // Step 1: Load `.env` files before importing app modules so directory URLs are populated.
  loadEnvFile('.env.local');
  loadEnvFile('.env');
  const { getBrokerDirectory } = await import('../src/api/broker');
  const { createPublicBrokerContext } = await import('../src/state/publicBrokerContext');

  // Step 2: Build the baseline evidence object recording git revision, app version, and broker directory env settings.
  const evidence: Record<string, unknown> = { collectedAt: new Date().toISOString(), sourceRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), candidateBuild: 'Not supplied; integration release validation incomplete', appVersion: JSON.parse(readFileSync('app.json', 'utf8')).expo.version,
    references: { web: '4736f223abc5923396dd33ada8dd033c2b609783', backend: '3d2d9597e2fc2794d9a65314c28013f90c6519ea', admin: 'f00b8a48f6911bb6c1a8154e0091251387f01391' },
    configuration: Object.fromEntries(['EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL', 'EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL', 'EXPO_PUBLIC_ADDITIONAL_BROKER_IDS'].map(key => [key, process.env[key] ?? 'unset'])),
    automaticOrderRequests: 0, backendAdminChecks: 'Incomplete: admin access and candidate build/revision not supplied', deviceChecks: 'Incomplete: device/build results must be recorded separately' };

  try {
    // Step 3: Discover the Nexa broker record and resolve its REST and WebSocket endpoints.
    const directory = await getBrokerDirectory(); const record = directory.selectableServers.find(row => row.broker_id === 'Nexa');
    evidence.brokerIds = directory.selectableServers.map(row => row.broker_id);
    if (!record) throw new Error('Nexa not available');
    const context = createPublicBrokerContext(record);
    evidence.resolvedBroker = { brokerId: context.brokerId, apiBase: context.apiBase, extendedApiBase: context.extendedApiBase, feedWsBase: context.feedWsBase, candleWsBase: context.candleWsBase, feedBrokerId: context.feedBrokerId, configVersion: context.configVersion };

    // Step 4: Probe the four unauthenticated guest REST endpoints with a 12-second timeout each.
    const probes: Record<string, unknown> = {};
    for (const path of ['/health', '/broker/config?broker_id=Nexa', '/instruments', '/quotes']) {
      const endpoint = path === '/health' ? context.apiBase.replace(/\/api\/v2$/, '') + path : context.apiBase + path;
      try {
        const response = await fetch(endpoint, { credentials: 'omit', headers: { 'X-Broker-ID': context.brokerId, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
        const data: any = await response.json().catch(() => null);
        const info: Record<string, unknown> = { httpStatus: response.status };
        if (path === '/health') info.revision = Object.fromEntries(['revision', 'git_sha', 'commit', 'version', 'build_version'].filter(key => typeof data?.[key] === 'string').map(key => [key, data[key]]));
        if (path.startsWith('/broker/config')) info.capabilities = { registration_enabled: data?.registration_enabled, demo_registration_enabled: data?.demo_registration_enabled };
        if (path === '/instruments' || path === '/quotes') { const rows = Array.isArray(data) ? data : data?.[path.slice(1)] ?? data?.data; info.rowCount = Array.isArray(rows) ? rows.length : null; }
        probes[path] = info;
      } catch { probes[path] = { result: 'unavailable' }; }
    }
    evidence.anonymousRest = probes;
    evidence.result = 'Read-only discovery/probes completed; deployed revision, admin A/B deposit/group/policy and broker-isolation checks remain incomplete. No registration or trades attempted.';
  } catch { evidence.result = 'Nexa discovery unavailable. Integration validation incomplete; no registration, configuration mutation or trades attempted.'; }

  // Step 5: Save the JSON report into `../.codex-artifacts/` and print it to stdout.
  const outputDirectory = resolve('../.codex-artifacts'); mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(resolve(outputDirectory, 'guest-flow-nexa-validation.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
}
void main();
