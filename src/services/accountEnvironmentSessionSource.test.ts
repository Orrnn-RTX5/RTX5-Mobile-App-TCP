// =============================================================================
// FILE: src/services/accountEnvironmentSessionSource.test.ts
//
// WHAT THIS FILE DOES:
//   Source-contract test for `src/services/accountEnvironmentSession.ts`.
//   Reads the file as plain text and verifies that:
//     1. Account environment refresh uses the singular `getAccountByIdResult`
//        route and never references legacy group endpoints or financial metric
//        fields.
//     2. Commits enforce session provenance, login matching, refresh-order
//        fencing, and preserve existing state when classification is `'unknown'`.
//     3. Saved-account updates target only the matching `brokerId + login` key.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/accountEnvironmentSessionSource.test.ts
// =============================================================================

// Import strict assertion helpers, filesystem reader, path resolver, and Node's test runner.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read `src/services/accountEnvironmentSession.ts` as UTF-8 text once for all tests.
const source = readFileSync(
  resolve(process.cwd(), 'src/services/accountEnvironmentSession.ts'),
  'utf8',
);

// TEST 1: Verifies that `accountEnvironmentSession.ts` uses `getAccountByIdResult` and never mentions
// forbidden group routes or account financial fields.
test('account environment refresh uses the singular active-broker account route and Bearer client', () => {
  // Verify `getAccountByIdResult` is imported from `../api/accounts`.
  assert.match(source, /import \{ getAccountByIdResult \} from '\.\.\/api\/accounts'/);

  // Verify `getAccountByIdResult` is called with `provenance.identity.accountLogin`.
  assert.match(source, /await getAccountByIdResult\(provenance\.identity\.accountLogin\)/);

  // Verify the raw payload is passed to `commitActiveAccountEnvironmentPayload` with `provenance` and `refreshToken`.
  assert.match(source, /commitActiveAccountEnvironmentPayload\(raw, provenance, refreshToken\)/);

  // Verify forbidden words (`GroupList`, `GroupGet`, `balance`, `leverage`, `currency`) never appear anywhere in the file.
  assert.doesNotMatch(source, /GroupList|GroupGet|balance|leverage|currency/);
});

// TEST 2: Verifies that `commitActiveAccountEnvironmentPayload` checks provenance, login identity,
// refresh ordering, and returns `{ status: 'unknown' }` without overwriting state when unresolved.
test('account environment commits are scoped, ordered, and unknown preserving', () => {
  // Verify active session provenance check is present.
  assert.match(source, /isActiveBrokerSessionProvenanceCurrent\(expectedProvenance\)/);

  // Verify payload login is compared against `cleanIdentityPart(expectedProvenance.identity.accountLogin)`.
  assert.match(source, /payloadAccountLogin !== cleanIdentityPart\(expectedProvenance\.identity\.accountLogin\)/);

  // Verify refresh-order tracker check (`accountEnvironmentRefreshOrder.isCurrent(`) is present.
  assert.match(source, /accountEnvironmentRefreshOrder\.isCurrent\(/);

  // Verify `resolveAccountEnvironment(record, true)` is used to classify the payload.
  assert.match(source, /const environmentEvidence = resolveAccountEnvironment\(record, true\)/);

  // Verify `resolved === 'unknown'` returns `{ status: 'unknown' }` immediately.
  assert.match(source, /if \(resolved === 'unknown'\) \{\s*return \{ status: 'unknown' \};\s*\}/);

  // Verify `mergeAccountEnvironmentForAccount` is called with `accountKey`, `resolved`, and `environmentEvidence.source`.
  assert.match(
    source,
    /mergeAccountEnvironmentForAccount\(\s*accountKey,\s*resolved,\s*environmentEvidence\.source/,
  );

  // Verify `readRawAccountLogin(record)` is used to read the payload's login.
  assert.match(source, /readRawAccountLogin\(record\)/);

  // Verify there is no redundant `resolved === 'demo' ? true : false` ternary.
  assert.doesNotMatch(source, /resolved === 'demo' \? true : false/);
});

// TEST 3: Verifies that saved-account metadata updates match by `buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey`.
test('recognized account evidence updates only the matching saved account metadata', () => {
  // Verify the saved account lookup compares `buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey`.
  assert.match(
    source,
    /buildAccountEnvironmentKey\(account\.brokerId, account\.login\) === accountKey/,
  );

  // Verify `accountEnvironmentSource: environmentEvidence.source` is written to the saved account.
  assert.match(source, /accountEnvironmentSource: environmentEvidence\.source/);

  // Verify `readRawAccountGroup(record)` is used to extract any group name from the payload.
  assert.match(source, /readRawAccountGroup\(record\)/);
});
