// =============================================================================
// TEST FILE for: accountEnvironmentSession.ts  (text check)
//
// HOW IT WORKS
// This test does not run the code. It opens accountEnvironmentSession.ts as
// plain text and checks that important lines are written there - and that some
// words are NOT written there.
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/accountEnvironmentSessionSource.test.ts
// =============================================================================

// Test tools: assert = checker, readFileSync = read a file, resolve = build a
// file path, test = define one test case.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read accountEnvironmentSession.ts as one piece of text.
const source = readFileSync(
  resolve(process.cwd(), 'src/services/accountEnvironmentSession.ts'),
  'utf8',
);

// TEST 1: the account type must come from the single-account request, and the
// file must not deal with unrelated account details.
test('account environment refresh uses the singular active-broker account route and Bearer client', () => {
  // It imports the single-account request...
  assert.match(source, /import \{ getAccountByIdResult \} from '\.\.\/api\/accounts'/);
  // ...and calls it for the session's own login.
  assert.match(source, /await getAccountByIdResult\(provenance\.identity\.accountLogin\)/);
  // The reply goes to the save function with the session stamp and the ticket.
  assert.match(source, /commitActiveAccountEnvironmentPayload\(raw, provenance, refreshToken\)/);
  // These words (group lists, money figures) must not appear ANYWHERE in that
  // file - not even inside a comment.
  assert.doesNotMatch(source, /GroupList|GroupGet|balance|leverage|currency/);
});

// TEST 2: saving must check the session, the account and the request order,
// and must leave an unclear ("unknown") answer alone.
test('account environment commits are scoped, ordered, and unknown preserving', () => {
  // The "is this session still active?" check is there.
  assert.match(source, /isActiveBrokerSessionProvenanceCurrent\(expectedProvenance\)/);
  // The login in the reply is compared with the login of the session.
  assert.match(source, /payloadAccountLogin !== cleanIdentityPart\(expectedProvenance\.identity\.accountLogin\)/);
  // The "latest request wins" tracker is asked.
  assert.match(source, /accountEnvironmentRefreshOrder\.isCurrent\(/);
  // The account type is worked out by the shared resolver.
  assert.match(source, /const environmentEvidence = resolveAccountEnvironment\(record, true\)/);
  // An unknown answer returns early. Nothing may stand between these lines.
  assert.match(source, /if \(resolved === 'unknown'\) \{\s*return \{ status: 'unknown' \};\s*\}/);
  // The settings store receives the account label, the type and the source.
  assert.match(
    source,
    /mergeAccountEnvironmentForAccount\(\s*accountKey,\s*resolved,\s*environmentEvidence\.source/,
  );
  // The login is read with the safe reader.
  assert.match(source, /readRawAccountLogin\(record\)/);
  // There is no home-made true/false shortcut for Demo.
  assert.doesNotMatch(source, /resolved === 'demo' \? true : false/);
});

// TEST 3: the saved-accounts list is updated only for the matching account.
test('recognized account evidence updates only the matching saved account metadata', () => {
  assert.match(
    source,
    /buildAccountEnvironmentKey\(account\.brokerId, account\.login\) === accountKey/,
  );
  assert.match(source, /accountEnvironmentSource: environmentEvidence\.source/);
  assert.match(source, /readRawAccountGroup\(record\)/);
});
