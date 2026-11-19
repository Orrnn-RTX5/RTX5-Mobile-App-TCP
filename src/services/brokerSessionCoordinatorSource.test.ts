// =============================================================================
// FILE: src/services/brokerSessionCoordinatorSource.test.ts
//
// WHAT THIS FILE DOES:
//   Source-contract test suite for `src/services/brokerSessionCoordinator.ts`.
//   Reads the coordinator source file as plain text and verifies that:
//     1. Approved `servicesDomain` provenance is preserved through both commit
//        and restore flows.
//     2. Contract v3 feed-token fields are never required or stored, and
//        `credentialApproved: true` is passed to `bindFeedHealthSession`.
//     3. Secure restore failures advance the session epoch, tear down runtime
//        state, and remain logged out (`failClosed`).
//     4. Cold restore trusts the secure manifest + credential bundle rather than
//        stale UI preferences, rewrites storage only when non-canonical, and
//        defers preference/legacy cleanup behind `scheduleAfterVisualFrame`.
//     5. Session transitions prune disposable caches after the first frame and
//        persist secure session authority before `activateBrokerSession`.
//     6. Interactive commits consume their `BrokerSessionCommitAuthorization`
//        inside `enqueueMutation` before `commitBrokerSessionInternal` runs.
//     7. Account-scoped Demo/Real environment fields are preserved across
//        commit and restore.
//     8. Interactive commit validates the selected broker against either
//        `verifiedContext` or `getBrokerDirectoryForBroker`.
//     9. `rawInput.onActivated?.(capture)` fires right after session activation
//        without waiting for preference disk persistence.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/brokerSessionCoordinatorSource.test.ts
// =============================================================================

// Import strict assertion helpers, filesystem reader, path resolver, and Node's test runner.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read `src/services/brokerSessionCoordinator.ts` as UTF-8 text.
const source = readFileSync(
  resolve(process.cwd(), 'src/services/brokerSessionCoordinator.ts'),
  'utf8',
);

// TEST 1: Verifies that `servicesDomain` is carried through manifest creation, persistence, restore, and activation.
test('session coordinator carries approved services-domain provenance through commit and restore', () => {
  assert.match(source, /const manifest = createActiveBrokerSessionManifest\(input\.session\)/);
  assert.match(source, /servicesDomain: manifest\.servicesDomain/);
  assert.match(source, /writeManifest: \(\) => writeActiveBrokerSessionManifest\(input\.session\)/);
  assert.match(source, /manifest = await readActiveBrokerSessionManifest\(\)/);
  assert.match(source, /activateBrokerSession\(transition, manifest, \{/);
});

// TEST 2: Verifies that retired v2 feed-token identifiers never appear and `credentialApproved: true` is set.
test('session coordinator neither requires nor stores a feed token (contract v3)', () => {
  assert.doesNotMatch(source, /feedToken|feedAuthContext|resolveEffectiveFeedAuthForSession/);
  assert.match(source, /credentialApproved: true/);
});

// TEST 3: Verifies that `failClosed` advances the epoch, tears down runtime, logs out preferences, and handles storage read errors.
test('secure restore failures advance the epoch and stay logged out', () => {
  // Slice the `failClosed` function body.
  const failClosedBody = source.slice(
    source.indexOf('const failClosed = async'),
    source.indexOf('const commitBrokerSessionInternal'),
  );

  assert.match(failClosedBody, /beginActiveBrokerSessionTransition\(\)/);
  assert.match(failClosedBody, /await teardownBrokerSessionRuntime\(\)/);
  assert.match(failClosedBody, /useUserPreferences\.getState\(\)\.logout\(\)/);
  assert.match(failClosedBody, /Promise\.allSettled/);

  // Verify manifest and credential read catch blocks delegate directly to `failClosed`.
  assert.match(source, /catch \{\s*return failClosed\('Stored broker session manifest could not be read securely\.'/);
  assert.match(source, /catch \{\s*return failClosed\('Stored broker credentials could not be read securely\.'/);
});

// TEST 4: Verifies that `restoreBrokerSession` reads manifest before credentials, never blocks on stale preferences,
// rewrites storage only when needed, and schedules post-frame cleanup.
test('cold restore trusts the matching secure manifest and bundle instead of stale preferences', () => {
  // Slice the `restoreBrokerSession` function body.
  const restoreStart = source.indexOf('export const restoreBrokerSession =');
  const restoreEnd = source.indexOf('export const logoutBrokerSession =', restoreStart);
  assert.ok(restoreEnd > restoreStart);
  const restoreBody = source.slice(restoreStart, restoreEnd);

  // Verify manifest read precedes credential read.
  const manifestRead = restoreBody.indexOf('manifest = await readActiveBrokerSessionManifest()');
  const credentialRead = restoreBody.indexOf('credentials = await getStoredAuthSessionCredentials({');

  assert.ok(manifestRead >= 0);
  assert.ok(credentialRead > manifestRead);

  // Verify restore does not reject valid secure records based on `preferences.isLoggedIn` or `preferences.accountDetails`.
  assert.doesNotMatch(restoreBody, /!preferences\.isLoggedIn|!preferences\.accountDetails/);
  assert.doesNotMatch(restoreBody, /manifest\.brokerId !== expectedBrokerId/);

  // Verify display profile resolution and post-frame preference persistence.
  assert.match(restoreBody, /const profile = resolveRestoredAccountProfile\(manifest\)/);
  assert.match(restoreBody, /scheduleAfterVisualFrame\([\s\S]*void persistSessionPreferences\(\)[\s\S]*status: 'restored'/);
  assert.doesNotMatch(restoreBody, /await persistSessionPreferences\(\)|await pruneDisposableSessionStorage\(\)/);

  // Verify selective migration writes via `resolveBrokerSessionRestoreWrites`.
  assert.match(restoreBody, /resolveBrokerSessionRestoreWrites\(manifest, credentials, nextManifest\)/);
  assert.match(restoreBody, /if \(rewriteCredentials \|\| rewriteManifest\)[\s\S]*await persistBrokerSessionAuthority/);
  assert.match(restoreBody, /credentialsRewritten = rewriteCredentials/);
  assert.match(restoreBody, /scheduleAfterVisualFrame\(\(\) => \{ void cleanupLegacySessionMetadata\(!credentialsRewritten\)/);
  assert.match(source, /includeLegacyAuth \? \[clearLegacyAuthSessionCredentials\(\)\] : \[\]/);
});

// TEST 5: Verifies that `pruneDisposableSessionStorage` uses `pruneObsoleteSessionCaches` and runs after the first frame on commit.
test('session transitions prune disposable caches without deleting user data keys', () => {
  assert.match(source, /const pruneDisposableSessionStorage = async/);
  assert.match(source, /await pruneObsoleteSessionCaches\(\(\) => captureActiveBrokerSession\(\)\?\.session\.cacheNamespace\)/);

  // Slice `commitBrokerSessionInternal` up to `/** Commits credentials`.
  const commitBody = source.slice(
    source.indexOf('const commitBrokerSessionInternal'),
    source.indexOf('/** Commits credentials', source.indexOf('const commitBrokerSessionInternal')),
  );

  assert.match(commitBody, /scheduleAfterFirstFrame\(cleanupLegacySessionMetadata\)/);
  const successfulCommit = commitBody.slice(0, commitBody.indexOf('return capture'));
  assert.doesNotMatch(successfulCommit, /await pruneDisposableSessionStorage|pruneCaches:|clearLegacyRouting:/);

  // Verify `persistBrokerSessionAuthority` completes before `activateBrokerSession(`.
  assert.ok(commitBody.indexOf('await persistBrokerSessionAuthority') < commitBody.indexOf('activateBrokerSession('));
});

// TEST 6: Verifies that `commitBrokerSession` consumes `authorization` inside `enqueueMutation` before `commitBrokerSessionInternal`.
test('interactive session commits are authorized at queued coordinator execution time', () => {
  assert.match(source, /export const authorizeBrokerSessionCommit = \(\): BrokerSessionCommitAuthorization =>[\s\S]*getActiveBrokerSessionEpoch\(\)/);
  const commitStart = source.indexOf('export const commitBrokerSession =');
  const restoreStart = source.indexOf('export const restoreBrokerSession =', commitStart);
  const commitBody = source.slice(commitStart, restoreStart);

  assert.match(commitBody, /authorization: BrokerSessionCommitAuthorization/);
  assert.match(commitBody, /enqueueMutation\(\(\) => \{/);
  assert.match(commitBody, /consumeBrokerSessionCommitAuthorization\([\s\S]*authorization,[\s\S]*getActiveBrokerSessionEpoch\(\),[\s\S]*\)/);
  assert.ok(
    commitBody.indexOf('consumeBrokerSessionCommitAuthorization') < commitBody.indexOf('commitBrokerSessionInternal'),
    'authorization must be consumed before the queued session mutation starts',
  );
});

// TEST 7: Verifies that `accountType` and `accountEnvironmentSource` are carried through commit and restore without `isDemoAccount`.
test('session coordinator commits and restores account-scoped environment state', () => {
  assert.match(
    source,
    /BrokerSessionAccountProfile = Readonly<\{[\s\S]*accountType: AccountEnvironment;[\s\S]*accountEnvironmentSource: AccountEnvironmentSource;/,
  );

  assert.match(
    source,
    /accountType: input\.account\.accountType,[\s\S]*accountEnvironmentSource: input\.account\.accountEnvironmentSource/,
  );

  assert.match(
    source,
    /const expectedAccountEnvironmentKey = buildAccountEnvironmentKey\([\s\S]*manifest\.brokerId,[\s\S]*manifest\.accountLogin,[\s\S]*\)/,
  );

  assert.match(
    source,
    /preferences\.accountEnvironmentKey === expectedAccountEnvironmentKey/,
  );

  assert.match(
    source,
    /accountType: preferenceEnvironmentMatches[\s\S]*preferences\.accountType[\s\S]*savedAccount\?\.accountType \?\? 'unknown'/,
  );

  assert.doesNotMatch(source, /isDemoAccount: input\.account|isDemoAccount: profile/);
});

// TEST 8: Verifies that `commitBrokerSessionInternal` validates the broker via `validateLoginBrokerContext` or `getBrokerDirectoryForBroker`.
test('interactive commit validates the selected broker without awaiting unrelated directory sources', () => {
  const commitBody = source.slice(source.indexOf('const commitBrokerSessionInternal'), source.indexOf('/** Commits credentials'));
  assert.match(commitBody, /await getBrokerDirectoryForBroker\(input\.session\.brokerId\)/);
  assert.match(commitBody, /row\.broker_id === input\.session\.brokerId && row\.market_api_url === input\.session\.apiBase/);
  assert.match(commitBody, /verified\.feedWsBase !== input\.session\.feedWsBase/);
  assert.match(commitBody, /verified\.configVersion !== input\.session\.configVersion/);
  assert.match(commitBody, /rawInput\.isCurrent && !rawInput\.isCurrent\(\)/);
  assert.ok(commitBody.indexOf('await getBrokerDirectoryForBroker') < commitBody.indexOf('activateBrokerSession('));
  assert.match(commitBody, /if \(rawInput\.verifiedContext\) \{\s*verified = validateLoginBrokerContext\(rawInput\.verifiedContext, input\.session\);\s*\} else \{\s*const directory = await getBrokerDirectoryForBroker/);
  const persisted = commitBody.indexOf('const persistedAt');
  assert.ok(commitBody.indexOf('validateLoginBrokerContext(rawInput.verifiedContext, input.session)', persisted) < commitBody.indexOf('activateBrokerSession('));
});

// TEST 9: Verifies that `rawInput.onActivated?.(capture)` runs after activation and `login(...)`, without awaiting `persistSessionPreferences()`.
test('secure activation starts hydration while UI preference persistence does not block commit', () => {
  const commitBody = source.slice(source.indexOf('const commitBrokerSessionInternal'), source.indexOf('/** Commits credentials'));
  const notification = commitBody.indexOf('rawInput.onActivated?.(capture)');
  assert.ok(notification > commitBody.indexOf('await persistBrokerSessionAuthority('));
  assert.ok(notification > commitBody.indexOf('activateBrokerSession('));
  assert.ok(notification > commitBody.indexOf('useUserPreferences.getState().login('));
  const successfulCommit = commitBody.slice(0, commitBody.indexOf('return capture'));
  assert.ok(notification < successfulCommit.indexOf('scheduleAfterFirstFrame(cleanupLegacySessionMetadata)'));
  assert.doesNotMatch(successfulCommit, /persistSessionPreferences\(\)/);
});
