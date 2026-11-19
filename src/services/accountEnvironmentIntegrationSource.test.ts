// =============================================================================
// FILE: src/services/accountEnvironmentIntegrationSource.test.ts
//
// WHAT THIS FILE DOES:
//   Source-level integration test suite verifying how account environment
//   classification (`'demo'` vs `'real'` vs `'unknown'`) is resolved, seeded,
//   hydrated, switched, and cleared across the codebase:
//     1. Normal and proxy login flows (`app/login.tsx`, `src/api/authSession.ts`)
//     2. Demo account registration (`app/register.tsx`)
//     3. Single-account hydration and startup bootstrap (`src/api/accounts.ts`,
//        `src/services/accountEnvironmentSession.ts`, `app/_layout.tsx`,
//        `src/services/bootstrapApp.ts`)
//     4. Saved-account switching (`src/features/settings/AccountsScreen.tsx`)
//     5. Logout and failed restore cleanup (`src/state/userPreferences/store.ts`,
//        `src/state/userPreferences/authPersistence.ts`)
//     6. Saved-account environment merging (`src/state/savedAccounts.ts`)
//     7. Full-repository scan ensuring no runtime file sets `isDemoAccount`
//        independently or uses a binary `includes('demo')` shortcut.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/accountEnvironmentIntegrationSource.test.ts
// =============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import synchronous filesystem readers to inspect source files and traverse directories.
import { readFileSync, readdirSync } from 'node:fs';

// Import path utilities for extension checks and resolving workspace-relative paths.
import { extname, join, resolve } from 'node:path';

// Import Node's built-in test runner.
import test from 'node:test';

// Helper: reads a workspace-relative source file as a UTF-8 string.
const readSource = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// Helper: recursively collects all non-test `.ts` and `.tsx` source file paths under `relativeRoot`.
const collectRuntimeTypeScript = (relativeRoot: string): string[] => {
  // Resolve the root directory path against the current working directory.
  const absoluteRoot = resolve(process.cwd(), relativeRoot);

  // Accumulator array for matching runtime TypeScript file paths.
  const result: string[] = [];

  // Recursive directory walker that descends into subfolders and collects runtime `.ts`/`.tsx` files.
  const visit = (directory: string) => {
    // Read all directory entries along with their file/folder type metadata.
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      // Build the full path for the current entry.
      const path = join(directory, entry.name);

      // If the entry is a directory, recurse into it.
      if (entry.isDirectory()) {
        visit(path);
      } else if (
        // Include `.ts` and `.tsx` files while excluding `*.test.ts` and `*.test.tsx` test files.
        ['.ts', '.tsx'].includes(extname(entry.name))
        && !entry.name.endsWith('.test.ts')
        && !entry.name.endsWith('.test.tsx')
      ) {
        // Record the runtime source file path.
        result.push(path);
      }
    }
  };

  // Begin traversal at `absoluteRoot`.
  visit(absoluteRoot);

  // Return all collected runtime TypeScript file paths.
  return result;
};

// TEST 1: Verifies that both `app/login.tsx` and `src/api/authSession.ts` use `resolveAccountEnvironment`,
// persist the saved account before calling `bootstrapApp`, and scope bootstrap hydration to `committedProvenance`.
test('normal and proxy login share the resolver and hydrate after persisting the scoped seed', () => {
  // Read the login screen source file.
  const login = readSource('app/login.tsx');

  // Read the shared authentication session helper source file.
  const normalizedAuth = readSource('src/api/authSession.ts');

  // Verify `app/login.tsx` classifies the login response with `resolveAccountEnvironment(response, true)`.
  assert.match(login, /resolveAccountEnvironment\(response, true\)/);

  // Verify the evidence source is forwarded when merging the initial environment.
  assert.match(login, /source: accountEnvironmentEvidence\.source/);

  // Verify initial fallback classification is allowed during login seeding.
  assert.match(login, /allowInitialFallback: true/);

  // Verify the raw group string is extracted via `readRawAccountGroup(response)`.
  assert.match(login, /readRawAccountGroup\(response\)/);

  // Verify `upsertSavedAccount(...)` executes before `bootstrapApp(...)` starts.
  assert.match(
    login,
    /upsertSavedAccount\(\{[\s\S]*accountEnvironmentSource,[\s\S]*\}\);[\s\S]*const bootstrapPromise = bootstrapApp\(\{/,
  );

  // Verify `bootstrapApp` is bound to `expectedProvenance: committedProvenance`.
  assert.match(login, /expectedProvenance: committedProvenance/);

  // Verify `enrichSignedInAccountProfile` reuses `accountDetail: bootstrapPromise` without re-classifying account type.
  assert.match(login, /enrichSignedInAccountProfile\(\{[\s\S]*accountDetail: bootstrapPromise/);

  // Verify `src/api/authSession.ts` also uses `resolveAccountEnvironment(response, true)`.
  assert.match(normalizedAuth, /resolveAccountEnvironment\(response, true\)/);

  // Verify `src/api/authSession.ts` records `accountEnvironmentSource: accountEnvironmentEvidence.source`.
  assert.match(
    normalizedAuth,
    /accountEnvironmentSource: accountEnvironmentEvidence\.source/,
  );

  // Verify `src/api/authSession.ts` reads the raw group via `readRawAccountGroup(response)`.
  assert.match(normalizedAuth, /readRawAccountGroup\(response\)/);
});

// TEST 2: Verifies that `app/register.tsx` preserves the exact backend group casing and seeds canonical `'demo'` state.
test('Demo registration preserves exact backend group casing and seeds canonical Demo', () => {
  // Read the demo registration screen source file.
  const register = readSource('app/register.tsx');

  // Verify registration sends the exact selected demo group name (`selectedDemoGroup.name`).
  assert.match(register, /group: selectedDemoGroup\.name/);

  // Verify the created group is read from `response.group`.
  assert.match(register, /const createdAccountGroup = response\.group/);

  // Verify legacy capitalized `response.Group` is never read.
  assert.doesNotMatch(register, /response\.Group/);

  // Verify the newly registered account is seeded as `resolved: 'demo'` with `demoRegistrationSource`.
  assert.match(
    register,
    /resolved: 'demo',[\s\S]*source: demoRegistrationSource,[\s\S]*allowInitialFallback: true/,
  );

  // Verify `demoRegistrationSource` is typed as `'demo-registration'`.
  assert.match(register, /const demoRegistrationSource: AccountEnvironmentSource = 'demo-registration'/);

  // Verify registration checks that `authenticatedAccountLogin` matches `createdAccountLogin`.
  assert.match(
    register,
    /if \(authenticatedAccountLogin !== createdAccountLogin\) \{[\s\S]*Demo account login did not match/,
  );

  // Verify the saved account record receives `accountType` and `accountEnvironmentSource` from `initialAccountEnvironment`.
  assert.match(
    register,
    /accountType: initialAccountEnvironment\.accountType,[\s\S]*accountEnvironmentSource: initialAccountEnvironment\.accountEnvironmentSource/,
  );

  // Verify the saved account record stores `rawGroup: createdAccountGroup`.
  assert.match(register, /rawGroup: createdAccountGroup/);

  // Verify no hard-coded demo group string is used in the registration payload.
  assert.doesNotMatch(register, /group:\s*['"](?:orrnn\/demo-std|demo\\\\RTX5-Demo)['"]/);
});

// TEST 3: Verifies that `src/api/accounts.ts`, `src/services/accountEnvironmentSession.ts`, `app/_layout.tsx`,
// and `src/services/bootstrapApp.ts` classify raw account payloads once and share bootstrap hydration.
test('account hydration classifies raw payloads once and layout reuses bootstrap', () => {
  // Read the four participating source files.
  const accountsApi = readSource('src/api/accounts.ts');
  const session = readSource('src/services/accountEnvironmentSession.ts');
  const layout = readSource('app/_layout.tsx');
  const bootstrap = readSource('src/services/bootstrapApp.ts');

  // Verify `accounts.ts` fetches the singular account snapshot via `fetchAccountSnapshotResponse(login)`.
  assert.match(accountsApi, /fetchAccountSnapshotResponse\(login\)/);

  // Verify `accounts.ts` commits the response under `response.cacheNamespace`.
  assert.match(accountsApi, /commitApiJson\(response, response.cacheNamespace/);

  // Verify `accounts.ts` returns both `raw: typedRaw` and `account: mapRawAccount(typedRaw, previous)`.
  assert.match(accountsApi, /raw: typedRaw,[\s\S]*account: mapRawAccount\(typedRaw, previous\)/);

  // Verify `accountEnvironmentSession.ts` fetches the account by `provenance.identity.accountLogin`.
  assert.match(session, /await getAccountByIdResult\(provenance\.identity\.accountLogin\)/);

  // Verify `accountEnvironmentSession.ts` delegates payload commit to `commitActiveAccountEnvironmentPayload`.
  assert.match(session, /commitActiveAccountEnvironmentPayload\(raw, provenance, refreshToken\)/);

  // Verify `accountEnvironmentSession.ts` classifies the record with `resolveAccountEnvironment(record, true)`.
  assert.match(session, /resolveAccountEnvironment\(record, true\)/);

  // Verify `accountEnvironmentSession.ts` extracts the login via `readRawAccountLogin(record)`.
  assert.match(session, /readRawAccountLogin\(record\)/);

  // Verify `accountEnvironmentSession.ts` checks token freshness via `accountEnvironmentRefreshOrder.isCurrent(`.
  assert.match(session, /accountEnvironmentRefreshOrder\.isCurrent\(/);

  // Verify `accountEnvironmentSession.ts` checks session provenance via `isActiveBrokerSessionProvenanceCurrent(expectedProvenance)`.
  assert.match(session, /isActiveBrokerSessionProvenanceCurrent\(expectedProvenance\)/);

  // Verify `app/_layout.tsx` reads `capture.session.accountLogin` and passes `expectedProvenance` into `bootstrapApp`.
  assert.match(layout, /const mt5Login = capture\.session\.accountLogin/);
  assert.match(layout, /bootstrapApp\(\{\s*accountLogin: mt5Login,\s*expectedProvenance: getActiveBrokerSessionProvenance\(capture\.session\)/);
  assert.match(layout, /if \(!accountLogin \|\| !isActiveBrokerSessionCurrent\(identity\)\) return/);

  // Verify `app/_layout.tsx` does not issue duplicate standalone account/position fetches outside `bootstrapApp`.
  assert.doesNotMatch(layout, /getAccountByIdResult|prefetchAccountSummary|refreshPositions\(mt5Login\)/);

  // Verify `bootstrapApp.ts` fetches `buildAccountDetailPath(accountLogin)` and commits environment classification.
  assert.match(
    bootstrap,
    /requestJson\(buildAccountDetailPath\(accountLogin\), \(\) => fetchAccountSnapshotResponse\(accountLogin\)\)[\s\S]*commitActiveAccountEnvironmentPayload/,
  );

  // Verify `bootstrapApp.ts` maps the account row and seeds `detailKey` in `appQueryClient`.
  assert.match(
    bootstrap,
    /const snapshots = mapBootstrapAccountRow\([\s\S]*setQueryData<TradingAccount>\(detailKey, snapshots.detail\)/,
  );
});

// TEST 4: Verifies that switching accounts in `AccountsScreen.tsx` preserves string login identity,
// seeds from the selected account row only, and runs `bootstrapApp` under the new session provenance.
test('account switch initializes only from the selected account and refreshes under new provenance', () => {
  // Read the Accounts settings screen source file.
  const accounts = readSource('src/features/settings/AccountsScreen.tsx');

  // Verify `normalizeSwitchLogin` trims the login string without numeric coercion.
  assert.match(accounts, /const normalizeSwitchLogin = \(login: string\) => login\.trim\(\)/);
  assert.doesNotMatch(accounts, /const normalizeSwitchLogin[\s\S]{0,120}Number\(/);

  // Verify `previousSwitchedEnvironment` is seeded only when `row.accountType !== 'unknown'` for `switchedAccountKey`.
  assert.match(
    accounts,
    /const previousSwitchedEnvironment[\s\S]*row\.accountType !== 'unknown'[\s\S]*accountKey: switchedAccountKey/,
  );

  // Verify the switch result's `accountType` and `accountEnvironmentSource` are merged with `allowInitialFallback: true`.
  assert.match(
    accounts,
    /resolved: result\.accountType,[\s\S]*source: result\.accountEnvironmentSource,[\s\S]*allowInitialFallback: true/,
  );

  // Verify the committed session receives `switchedAccountEnvironment.accountType` and `accountEnvironmentSource`.
  assert.match(
    accounts,
    /accountType: switchedAccountEnvironment\.accountType,[\s\S]*accountEnvironmentSource: switchedAccountEnvironment\.accountEnvironmentSource/,
  );

  // Verify `bootstrapApp` is called for `result.accountLogin` under `expectedProvenance: committedProvenance`.
  assert.match(
    accounts,
    /bootstrapApp\(\{[\s\S]*accountLogin: result\.accountLogin,[\s\S]*expectedProvenance: committedProvenance/,
  );
});

// TEST 5: Verifies that `logout()` and failed auth persistence restore reset `accountType`,
// `accountEnvironmentSource`, `accountEnvironmentKey`, and `isDemoAccount` together.
test('logout and failed secure restore clear canonical and derived classification together', () => {
  // Read the user preferences Zustand store and persistence helper source files.
  const store = readSource('src/state/userPreferences/store.ts');
  const authPersistence = readSource('src/state/userPreferences/authPersistence.ts');

  // Verify `logout` resets all four account-environment fields in `store.ts`.
  assert.match(
    store,
    /logout: \(\) => \{[\s\S]*accountType: 'unknown',[\s\S]*accountEnvironmentSource: 'unknown',[\s\S]*accountEnvironmentKey: '',[\s\S]*isDemoAccount: false/,
  );

  // Verify failed restore resets all four account-environment fields in `authPersistence.ts`.
  assert.match(
    authPersistence,
    /state\.accountType = 'unknown';[\s\S]*state\.accountEnvironmentSource = 'unknown';[\s\S]*state\.accountEnvironmentKey = '';[\s\S]*state\.isDemoAccount = false/,
  );
});

// TEST 6: Verifies that `src/state/savedAccounts.ts` delegates environment merging to `mergeAccountEnvironment`.
test('saved-account persistence delegates environment reconciliation to the domain reducer', () => {
  // Read the saved-accounts state module.
  const savedAccounts = readSource('src/state/savedAccounts.ts');

  // Verify `savedAccounts.ts` calls `mergeAccountEnvironment(previousEnvironment, { ... })`.
  assert.match(savedAccounts, /mergeAccountEnvironment\(previousEnvironment, \{/);

  // Verify it passes `resolved: account.accountType` and `source: account.accountEnvironmentSource`.
  assert.match(savedAccounts, /resolved: account\.accountType/);
  assert.match(savedAccounts, /source: account\.accountEnvironmentSource/);

  // Verify custom duplicate helper `shouldPreserveExistingEnvironment` does not exist.
  assert.doesNotMatch(savedAccounts, /shouldPreserveExistingEnvironment/);
});

// TEST 7: Scans every runtime `.ts`/`.tsx` file in `app/` and `src/` to ensure no file calls
// `setIsDemoAccount(...)` or uses a binary `includes('demo') ? 'demo' : 'real'` classifier.
test('repository has no runtime duplicate binary Demo classifier or independent Demo setter', () => {
  // Collect all non-test `.ts` and `.tsx` files across `app/` and `src/`.
  const runtimeFiles = [
    ...collectRuntimeTypeScript('app'),
    ...collectRuntimeTypeScript('src'),
  ];

  // Accumulator for any files that violate the canonical Demo classification rules.
  const violations: string[] = [];

  // Inspect each runtime source file for forbidden patterns.
  for (const path of runtimeFiles) {
    // Read the file contents as UTF-8 text.
    const source = readFileSync(path, 'utf8');

    // Flag any direct `setIsDemoAccount(...)` call.
    if (/setIsDemoAccount\s*\(/.test(source)) {
      violations.push(`${path}: independent Demo setter`);
    }

    // Flag any ad-hoc `includes('demo') ? 'demo' : 'real'` or `includes('demo') ? true : false` ternary.
    if (
      /includes\(\s*['"]demo['"]\s*\)\s*\?\s*['"]demo['"]\s*:\s*['"]real['"]/.test(source)
      || /includes\(\s*['"]demo['"]\s*\)\s*\?\s*true\s*:\s*false/.test(source)
    ) {
      violations.push(`${path}: group-only binary classifier`);
    }
  }

  // Assert that zero violations exist across the entire repository.
  assert.deepEqual(violations, []);
});
