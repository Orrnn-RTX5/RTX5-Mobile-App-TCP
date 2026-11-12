// =============================================================================
// TEST FILE: account type (Demo / Real) rules across the whole app  (text check)
//
// HOW IT WORKS
// This test does not run the app. It opens several source files as plain text
// and checks that every place dealing with the account type follows the same
// rules: login, demo registration, loading account data, switching accounts,
// logout and saved accounts. The last test scans every code file of the app.
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/accountEnvironmentIntegrationSource.test.ts
// =============================================================================

// Test tools, plus tools to read files and list folders.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';

// Helper: read one project file as text.
const readSource = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// Helper: list every .ts / .tsx code file under a folder. Test files are skipped.
const collectRuntimeTypeScript = (relativeRoot: string): string[] => {
  // Full path of the folder, and the list that collects the results.
  const absoluteRoot = resolve(process.cwd(), relativeRoot);
  const result: string[] = [];
  // Walk through a folder: go into sub-folders, collect the matching files.
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(path);
      } else if (
        ['.ts', '.tsx'].includes(extname(entry.name))
        && !entry.name.endsWith('.test.ts')
        && !entry.name.endsWith('.test.tsx')
      ) {
        result.push(path);
      }
    }
  };
  // Start walking at the top folder.
  visit(absoluteRoot);
  return result;
};

// TEST 1: both login paths work out the account type the same way, save the
// account first, and only then load its data.
test('normal and proxy login share the resolver and hydrate after persisting the scoped seed', () => {
  // The login screen and the shared login helper.
  const login = readSource('app/login.tsx');
  const normalizedAuth = readSource('src/api/authSession.ts');

  // The login screen uses the shared resolver, passes on where the answer came
  // from, allows a first guess, and reads the group from the reply.
  assert.match(login, /resolveAccountEnvironment\(response, true\)/);
  assert.match(login, /source: accountEnvironmentEvidence\.source/);
  assert.match(login, /allowInitialFallback: true/);
  assert.match(login, /readRawAccountGroup\(response\)/);
  // The account is saved BEFORE the first data load starts.
  assert.match(
    login,
    /upsertSavedAccount\(\{[\s\S]*accountEnvironmentSource,[\s\S]*\}\);[\s\S]*const bootstrapPromise = bootstrapApp\(\{/,
  );
  // The data load is tied to the session that was just created.
  assert.match(login, /expectedProvenance: committedProvenance/);
  // Contract v3: name/server enrichment never rewrites the account type; the
  // type comes only from /account/{login} group via the environment refresh.
  assert.match(login, /enrichSignedInAccountProfile\(\{[\s\S]*accountDetail: bootstrapPromise/);

  // The shared login helper follows the same rules.
  assert.match(normalizedAuth, /resolveAccountEnvironment\(response, true\)/);
  assert.match(
    normalizedAuth,
    /accountEnvironmentSource: accountEnvironmentEvidence\.source/,
  );
  assert.match(normalizedAuth, /readRawAccountGroup\(response\)/);
});

// TEST 2: creating a demo account keeps the server's group name exactly as
// sent and marks the account as Demo.
test('Demo registration preserves exact backend group casing and seeds canonical Demo', () => {
  const register = readSource('app/register.tsx');

  // The group is sent and read back in its exact spelling.
  assert.match(register, /group: selectedDemoGroup\.name/);
  assert.match(register, /const createdAccountGroup = response\.group/);
  // A field with a capital first letter is never read.
  assert.doesNotMatch(register, /response\.Group/);
  // The new account is marked demo, with the registration as the source.
  assert.match(
    register,
    /resolved: 'demo',[\s\S]*source: demoRegistrationSource,[\s\S]*allowInitialFallback: true/,
  );
  assert.match(register, /const demoRegistrationSource: AccountEnvironmentSource = 'demo-registration'/);
  // After creating, the login that was signed in must be the one just created.
  assert.match(
    register,
    /if \(authenticatedAccountLogin !== createdAccountLogin\) \{[\s\S]*Demo account login did not match/,
  );
  // The account is saved with its type and source.
  assert.match(
    register,
    /accountType: initialAccountEnvironment\.accountType,[\s\S]*accountEnvironmentSource: initialAccountEnvironment\.accountEnvironmentSource/,
  );
  assert.match(register, /rawGroup: createdAccountGroup/);
  // No group name is hard-coded.
  assert.doesNotMatch(register, /group:\s*['"](?:orrnn\/demo-std|demo\\\\RTX5-Demo)['"]/);
});

// TEST 3: an account reply is classified once, and the app layout reuses the
// first data load instead of asking the server again.
test('account hydration classifies raw payloads once and layout reuses bootstrap', () => {
  // The four files involved.
  const accountsApi = readSource('src/api/accounts.ts');
  const session = readSource('src/services/accountEnvironmentSession.ts');
  const layout = readSource('app/_layout.tsx');
  const bootstrap = readSource('src/services/bootstrapApp.ts');

  // The accounts API fetches one account and keeps the raw reply next to the
  // converted one.
  assert.match(accountsApi, /fetchAccountSnapshotResponse\(login\)/);
  assert.match(accountsApi, /commitApiJson\(response, response.cacheNamespace/);
  assert.match(accountsApi, /raw: typedRaw,[\s\S]*account: mapRawAccount\(typedRaw, previous\)/);
  // The account-type file requests the account, saves through the shared
  // function and performs all its checks.
  assert.match(session, /await getAccountByIdResult\(provenance\.identity\.accountLogin\)/);
  assert.match(session, /commitActiveAccountEnvironmentPayload\(raw, provenance, refreshToken\)/);
  assert.match(session, /resolveAccountEnvironment\(record, true\)/);
  assert.match(session, /readRawAccountLogin\(record\)/);
  assert.match(session, /accountEnvironmentRefreshOrder\.isCurrent\(/);
  assert.match(session, /isActiveBrokerSessionProvenanceCurrent\(expectedProvenance\)/);
  // The layout starts the first data load for the session's login...
  assert.match(layout, /const mt5Login = capture\.session\.accountLogin/);
  assert.match(layout, /bootstrapApp\(\{\s*accountLogin: mt5Login,\s*expectedProvenance: getActiveBrokerSessionProvenance\(capture\.session\)/);
  assert.match(layout, /if \(!accountLogin \|\| !isActiveBrokerSessionCurrent\(identity\)\) return/);
  // ...and makes no extra account requests of its own.
  assert.doesNotMatch(layout, /getAccountByIdResult|prefetchAccountSummary|refreshPositions\(mt5Login\)/);
  // The first data load fetches the single account and saves its type...
  assert.match(
    bootstrap,
    /requestJson\(buildAccountDetailPath\(accountLogin\), \(\) => fetchAccountSnapshotResponse\(accountLogin\)\)[\s\S]*commitActiveAccountEnvironmentPayload/,
  );
  // ...and fills the account detail cache.
  assert.match(
    bootstrap,
    /const snapshots = mapBootstrapAccountRow\([\s\S]*setQueryData<TradingAccount>\(detailKey, snapshots.detail\)/,
  );
});

// TEST 4: switching accounts starts from the chosen account only and refreshes
// under the new session.
test('account switch initializes only from the selected account and refreshes under new provenance', () => {
  const accounts = readSource('src/features/settings/AccountsScreen.tsx');

  // The login is only trimmed, never turned into a number.
  assert.match(accounts, /const normalizeSwitchLogin = \(login: string\) => login\.trim\(\)/);
  assert.doesNotMatch(accounts, /const normalizeSwitchLogin[\s\S]{0,120}Number\(/);
  // The earlier known type of the chosen account is used as a starting point.
  assert.match(
    accounts,
    /const previousSwitchedEnvironment[\s\S]*row\.accountType !== 'unknown'[\s\S]*accountKey: switchedAccountKey/,
  );
  // The result of the switch supplies the type and its source.
  assert.match(
    accounts,
    /resolved: result\.accountType,[\s\S]*source: result\.accountEnvironmentSource,[\s\S]*allowInitialFallback: true/,
  );
  assert.match(
    accounts,
    /accountType: switchedAccountEnvironment\.accountType,[\s\S]*accountEnvironmentSource: switchedAccountEnvironment\.accountEnvironmentSource/,
  );
  // The first data load runs for the new account under the new session.
  assert.match(
    accounts,
    /bootstrapApp\(\{[\s\S]*accountLogin: result\.accountLogin,[\s\S]*expectedProvenance: committedProvenance/,
  );
});

// TEST 5: logging out, or failing to restore a login, clears every stored
// piece of the account type together.
test('logout and failed secure restore clear canonical and derived classification together', () => {
  const store = readSource('src/state/userPreferences/store.ts');
  const authPersistence = readSource('src/state/userPreferences/authPersistence.ts');

  assert.match(
    store,
    /logout: \(\) => \{[\s\S]*accountType: 'unknown',[\s\S]*accountEnvironmentSource: 'unknown',[\s\S]*accountEnvironmentKey: '',[\s\S]*isDemoAccount: false/,
  );
  assert.match(
    authPersistence,
    /state\.accountType = 'unknown';[\s\S]*state\.accountEnvironmentSource = 'unknown';[\s\S]*state\.accountEnvironmentKey = '';[\s\S]*state\.isDemoAccount = false/,
  );
});

// TEST 6: saved accounts use the shared merge rule, not a private copy of it.
test('saved-account persistence delegates environment reconciliation to the domain reducer', () => {
  const savedAccounts = readSource('src/state/savedAccounts.ts');

  assert.match(savedAccounts, /mergeAccountEnvironment\(previousEnvironment, \{/);
  assert.match(savedAccounts, /resolved: account\.accountType/);
  assert.match(savedAccounts, /source: account\.accountEnvironmentSource/);
  assert.doesNotMatch(savedAccounts, /shouldPreserveExistingEnvironment/);
});

// TEST 7: scan the whole app. No file may set the Demo flag directly or guess
// "Demo" from a group name.
test('repository has no runtime duplicate binary Demo classifier or independent Demo setter', () => {
  // Every non-test code file in the app/ and src/ folders.
  const runtimeFiles = [
    ...collectRuntimeTypeScript('app'),
    ...collectRuntimeTypeScript('src'),
  ];
  const violations: string[] = [];

  // Open each file and look for the forbidden patterns.
  for (const path of runtimeFiles) {
    const source = readFileSync(path, 'utf8');
    // Forbidden: calling a direct Demo setter.
    if (/setIsDemoAccount\s*\(/.test(source)) {
      violations.push(`${path}: independent Demo setter`);
    }
    // Forbidden: a "contains the word demo, so it is demo, else real" shortcut.
    if (
      /includes\(\s*['"]demo['"]\s*\)\s*\?\s*['"]demo['"]\s*:\s*['"]real['"]/.test(source)
      || /includes\(\s*['"]demo['"]\s*\)\s*\?\s*true\s*:\s*false/.test(source)
    ) {
      violations.push(`${path}: group-only binary classifier`);
    }
  }

  // There must be no violations at all.
  assert.deepEqual(violations, []);
});
