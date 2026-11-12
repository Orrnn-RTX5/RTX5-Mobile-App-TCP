// =============================================================================
// TEST FILE for: brokerSessionCoordinator.ts  (text check)
//
// HOW IT WORKS
// This test does not run the code. It opens brokerSessionCoordinator.ts as
// plain text and checks that important lines exist and come in the right
// order. Often it first cuts out the text of one function ("slice") and then
// checks only inside that piece.
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/brokerSessionCoordinatorSource.test.ts
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read brokerSessionCoordinator.ts as text.
const source = readFileSync(
  resolve(process.cwd(), 'src/services/brokerSessionCoordinator.ts'),
  'utf8',
);

// TEST 1: login and restore carry the manifest (including the services
// domain) through saving and switching on.
test('session coordinator carries approved services-domain provenance through commit and restore', () => {
  assert.match(source, /const manifest = createActiveBrokerSessionManifest\(input\.session\)/);
  assert.match(source, /servicesDomain: manifest\.servicesDomain/);
  assert.match(source, /writeManifest: \(\) => writeActiveBrokerSessionManifest\(input\.session\)/);
  assert.match(source, /manifest = await readActiveBrokerSessionManifest\(\)/);
  assert.match(source, /activateBrokerSession\(transition, manifest, \{/);
});

// TEST 2: no feed token is needed or saved anywhere in the file.
test('session coordinator neither requires nor stores a feed token (contract v3)', () => {
  assert.doesNotMatch(source, /feedToken|feedAuthContext|resolveEffectiveFeedAuthForSession/);
  assert.match(source, /credentialApproved: true/);
});

// TEST 3: if saved data can not be read, the app increases the session
// counter, clears everything and stays logged out.
test('secure restore failures advance the epoch and stay logged out', () => {
  // Cut out the text of the fail-closed helper.
  const failClosedBody = source.slice(
    source.indexOf('const failClosed = async'),
    source.indexOf('const commitBrokerSessionInternal'),
  );
  assert.match(failClosedBody, /beginActiveBrokerSessionTransition\(\)/);
  assert.match(failClosedBody, /await teardownBrokerSessionRuntime\(\)/);
  assert.match(failClosedBody, /useUserPreferences\.getState\(\)\.logout\(\)/);
  assert.match(failClosedBody, /Promise\.allSettled/);
  // Both "can not read storage" cases go straight to fail closed.
  assert.match(source, /catch \{\s*return failClosed\('Stored broker session manifest could not be read securely\.'/);
  assert.match(source, /catch \{\s*return failClosed\('Stored broker credentials could not be read securely\.'/);
});

// TEST 4: restore at app start trusts the secure manifest + tokens, not the
// (possibly old) settings, and does slow work after the screen is drawn.
test('cold restore trusts the matching secure manifest and bundle instead of stale preferences', () => {
  // Cut out the text of the restore function.
  const restoreStart = source.indexOf('export const restoreBrokerSession =');
  const restoreEnd = source.indexOf('export const logoutBrokerSession =', restoreStart);
  assert.ok(restoreEnd > restoreStart);
  const restoreBody = source.slice(restoreStart, restoreEnd);
  // The manifest is read before the tokens.
  const manifestRead = restoreBody.indexOf('manifest = await readActiveBrokerSessionManifest()');
  const credentialRead = restoreBody.indexOf('credentials = await getStoredAuthSessionCredentials({');

  assert.ok(manifestRead >= 0);
  assert.ok(credentialRead > manifestRead);
  // The settings can not block a restore.
  assert.doesNotMatch(restoreBody, /!preferences\.isLoggedIn|!preferences\.accountDetails/);
  assert.doesNotMatch(restoreBody, /manifest\.brokerId !== expectedBrokerId/);
  // Display details come from the helper; saving settings is not waited for.
  assert.match(restoreBody, /const profile = resolveRestoredAccountProfile\(manifest\)/);
  assert.match(restoreBody, /scheduleAfterVisualFrame\([\s\S]*void persistSessionPreferences\(\)[\s\S]*status: 'restored'/);
  assert.doesNotMatch(restoreBody, /await persistSessionPreferences\(\)|await pruneDisposableSessionStorage\(\)/);
  // Saved data is written again only when it is in an old format.
  assert.match(restoreBody, /resolveBrokerSessionRestoreWrites\(manifest, credentials, nextManifest\)/);
  assert.match(restoreBody, /if \(rewriteCredentials \|\| rewriteManifest\)[\s\S]*await persistBrokerSessionAuthority/);
  assert.match(restoreBody, /credentialsRewritten = rewriteCredentials/);
  assert.match(restoreBody, /scheduleAfterVisualFrame\(\(\) => \{ void cleanupLegacySessionMetadata\(!credentialsRewritten\)/);
  assert.match(source, /includeLegacyAuth \? \[clearLegacyAuthSessionCredentials\(\)\] : \[\]/);
});

// TEST 5: housekeeping deletes only throw-away caches, and a successful
// login does not wait for it.
test('session transitions prune disposable caches without deleting user data keys', () => {
  assert.match(source, /const pruneDisposableSessionStorage = async/);
  assert.match(source, /await pruneObsoleteSessionCaches\(\(\) => captureActiveBrokerSession\(\)\?\.session\.cacheNamespace\)/);
  // Cut out the text of the login function.
  const commitBody = source.slice(
    source.indexOf('const commitBrokerSessionInternal'),
    source.indexOf('/** Commits credentials', source.indexOf('const commitBrokerSessionInternal')),
  );
  assert.match(commitBody, /scheduleAfterFirstFrame\(cleanupLegacySessionMetadata\)/);
  const successfulCommit = commitBody.slice(0, commitBody.indexOf('return capture'));
  assert.doesNotMatch(successfulCommit, /await pruneDisposableSessionStorage|pruneCaches:|clearLegacyRouting:/);
  // Secure saving happens before the session is switched on.
  assert.ok(commitBody.indexOf('await persistBrokerSessionAuthority') < commitBody.indexOf('activateBrokerSession('));
});

// TEST 6: the permission ticket is checked when the login's turn in the
// queue comes - before the login work starts.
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

// TEST 7: Demo / Real is saved and restored per account.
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


// TEST 8: login checks only the chosen broker in the directory, and every
// address must match.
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


// TEST 9: data loading starts right after switching on, and saving the
// settings does not hold up the login.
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
