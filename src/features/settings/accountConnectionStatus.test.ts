// ============================================================================
// TEST FILE for accountConnectionStatus.ts
//
// It checks two things:
// 1. hasAuthenticatedAccountSession gives the right true/false answer.
// 2. The Settings screen gates its connected account UI behind that function,
// and neither Settings nor Accounts renders a connected dot or "Connected" label.
// This second test reads the SOURCE CODE of the screens as plain text and
// searches it for the expected lines.
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// readFileSync = read a file from disk as text.
import { readFileSync } from 'node:fs';

// resolve = build a full file path from parts.
import { resolve } from 'node:path';

// Node's test function.
import test from 'node:test';

// The function that we want to test.
import { hasAuthenticatedAccountSession } from './accountConnectionStatus';

// A sample account that is fully logged in: it has an id and tokens.
const authenticatedAccount = {
  // The account login id.
  id: '900001',
  name: 'Account 900001',
  server: 'Orrnn',

  // The login tokens that the server gave.
  credentials: {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    expiresAt: '2026-06-18T00:00:00.000Z',
  },
};

// Small helper: read a project file and return its text.
// process.cwd() = the folder the tests are started from (the project root).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// TEST 1: "connected" is true only for a complete, logged-in session.
test('connected account status requires a completed authenticated session', () => {
  // Logged in + full account -> true.
  assert.equal(hasAuthenticatedAccountSession(true, authenticatedAccount), true);

  // Not logged in -> false, even with a full account.
  assert.equal(hasAuthenticatedAccountSession(false, authenticatedAccount), false);

  // Logged in but no account details -> false.
  assert.equal(hasAuthenticatedAccountSession(true, null), false);

  // Logged in but the account id is empty -> false.
  assert.equal(
    hasAuthenticatedAccountSession(true, {
      // "...authenticatedAccount" copies all fields, then id is replaced by an empty text.
      ...authenticatedAccount,
      id: '',
    }),
    false,
  );

  // Logged in but the access token is empty -> false.
  assert.equal(
    hasAuthenticatedAccountSession(true, {
      ...authenticatedAccount,
      credentials: {
        ...authenticatedAccount.credentials,
        accessToken: '',
      },
    }),
    false,
  );
});

// TEST 2: both screens must hide the connected UI behind the session check.
test('settings screens gate connected account UI behind authenticated session state', () => {
  // Read the source text of the Settings screen.
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  // Read the source text of the Accounts screen.
  const accountsSource = readSource('src/features/settings/AccountsScreen.tsx');

  // Settings must call the function with these exact two inputs.
  assert.match(settingsSource, /hasAuthenticatedAccountSession\(isLoggedIn, accountDetails\)/);

  // Cut out the part of the Settings screen that draws the account profile header:
  // from "{isAccountConnected ? (" up to the divider below it inside Card 1.
  const settingsCardStart = settingsSource.indexOf('{isAccountConnected ? (');
  const settingsCardEnd = settingsSource.indexOf('styles.accountHeaderDivider', settingsCardStart);
  const settingsCardBlock = settingsSource.slice(settingsCardStart, settingsCardEnd);

  // Both boundary markers must exist in the file.
  assert.notEqual(settingsCardStart, -1);
  assert.notEqual(settingsCardEnd, -1);

  // The card must have the tap label that opens the Accounts screen.
  assert.match(settingsCardBlock, /latencyLabel="settings\.accounts\.open"/);

  // The card must use the accountCard style.
  assert.match(settingsCardBlock, /styles\.accountCard/);

  // The card must NOT contain the old "connected" pill, green dot or server dot.
  assert.doesNotMatch(settingsCardBlock, /styles\.connectedPill|styles\.greenDot|styles\.accServerDot/);

  // It must not have a "Connected" accessibility label.
  assert.doesNotMatch(settingsCardBlock, /accessibilityLabel=\{t\('Connected'\)\}/);

  // It must not show the word "Connected" as text.
  assert.doesNotMatch(settingsCardBlock, /styles\.connectedText|<Text[^>]*>\{t\('Connected'\)\}<\/Text>/);

  // The block must end with ") : null}", which means: draw nothing when not connected.
  assert.match(settingsCardBlock, /\) : null\}/);

  // Cut out the active card top row of the Accounts screen:
  // from "<View style={styles.activeTopRow}>" to "{/* Balance".
  const accountsTopStart = accountsSource.indexOf('<View style={styles.activeTopRow}>');
  const accountsTopEnd = accountsSource.indexOf('{/* Balance', accountsTopStart);
  const accountsTopBlock = accountsSource.slice(accountsTopStart, accountsTopEnd);

  // Both boundary markers must exist.
  assert.notEqual(accountsTopStart, -1);
  assert.notEqual(accountsTopEnd, -1);

  // The active card header must still show the account name and broker name,
  assert.match(accountsTopBlock, /\{displayName\}/);
  assert.match(accountsTopBlock, /\{displayBrokerName\}/);

  // and must not show the connected badge, green dot, or "Connected" text.
  assert.doesNotMatch(
    accountsTopBlock,
    /styles\.connectedBadge|styles\.connectedDot|styles\.connectedLabel|styles\.badgesRow|t\('Connected'\)/,
  );
  assert.doesNotMatch(
    accountsSource,
    /styles\.connectedBadge|styles\.connectedDot|styles\.connectedLabel|t\('Connected'\)/,
  );
});
