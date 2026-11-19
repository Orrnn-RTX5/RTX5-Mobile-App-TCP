// ============================================================================
// TEST FILE for accountEnvironmentBadge.ts
//
// It checks the rules that pick the account badge (Demo / Real / Contest /
// Undefined) and the colours of the badge in dark and light theme.
//
// THE MAIN IDEA BEING TESTED: the app must never guess. A group name that we
// do not recognise, or an old saved guess, must show "Undefined".
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// Node's test function.
import test from 'node:test';

// mapRawAccount = the real function that turns the server's account data into the app's shape.
import { mapRawAccount } from '../../../api/accountsMapper';

// The functions and the badge table that we want to test.
import {
  resolveAccountEnvironmentBadgeTheme,
  resolveSavedAccountEnvironmentForDisplay,
  resolveSettingsAccountEnvironment,
  SETTINGS_ACCOUNT_ENVIRONMENT_BADGES,
} from './accountEnvironmentBadge';

// A basic fake account as the server would send it. Tests add fields to it.
const rawAccount = { login: 1001, leverage: 100, balance: 10000, credit: 0, equity: 10000 };

// TEST 1: a group name we do not know must show "Undefined", even if the
// session remembered Real, Demo or Contest from before.
test('unrecognized backend groups show Undefined instead of a cached Real, Demo or Contest', () => {
  // Try several group names that say nothing about the account kind.
  for (const group of ['standard', 'VIP-2026', 'CUSTOM\\Premium', 'cent', 'micro']) {
    // Build the account with that group.
    const account = mapRawAccount({ ...rawAccount, group });

    // Try each kind that the session could have remembered.
    for (const accountType of ['real', 'demo', 'contest'] as const) {
      // Ask which badge the Settings card should show.
      const environment = resolveSettingsAccountEnvironment(account, {
        accountType,
        source: 'backend-group',
      });

      // The answer must be "unknown" (the group name is printed if this fails).
      assert.equal(environment, 'unknown', group);

      // And the label of that badge is "Undefined".
      assert.equal(SETTINGS_ACCOUNT_ENVIRONMENT_BADGES[environment].label, 'Undefined');
    }
  }
});

// TEST 2: group names and explicit fields that we DO know must be recognised.
test('recognized backend types and groups still identify the Settings account', () => {
  // A list of cases: what the server sends, and the kind we expect.
  const cases = [
    // "demo" in the group -> demo (capital letters do not matter).
    { payload: { group: 'DeMo\\STD' }, expected: 'demo' },

    // "live" in the group -> real.
    { payload: { group: 'live/STD' }, expected: 'real' },

    // "contest", "competition" and "tournament" in the group -> contest.
    { payload: { group: 'contest/STD' }, expected: 'contest' },
    { payload: { group: 'competition/STD' }, expected: 'contest' },
    { payload: { group: 'tournament/STD' }, expected: 'contest' },

    // An explicit account_type field wins, even with a group that says nothing.
    { payload: { group: 'VIP', account_type: 'real' }, expected: 'real' },

    // An explicit is_demo flag.
    { payload: { group: 'VIP', is_demo: true }, expected: 'demo' },

    // An explicit is_contest flag.
    { payload: { group: 'VIP', is_contest: true }, expected: 'contest' },
  ] as const;

  // Check every case.
  for (const { payload, expected } of cases) {
    // Build the account with the extra fields.
    const account = mapRawAccount({ ...rawAccount, ...payload });

    // The session knows nothing here, so the answer must come from the account.
    assert.equal(resolveSettingsAccountEnvironment(account, {
      accountType: 'unknown',
      source: 'unknown',
    }), expected);
  }
});

// TEST 3: when the account details are missing or say nothing, the session
// is trusted only if its answer came from the backend.
test('missing account details retain verified evidence but never a default Real guess', () => {
  // Two situations: no details at all, and details without a group.
  for (const account of [undefined, mapRawAccount(rawAccount)]) {
    // The session says "demo" and it came from a backend group -> keep demo.
    assert.equal(resolveSettingsAccountEnvironment(account, {
      accountType: 'demo', source: 'backend-group',
    }), 'demo');

    // These three sources are not proof.
    for (const source of ['unknown', 'initial-fallback', 'legacy-persisted'] as const) {
      // The session says "real" but without proof -> show unknown, not Real.
      assert.equal(resolveSettingsAccountEnvironment(account, {
        accountType: 'real', source,
      }), 'unknown');
    }
  }
});

// TEST 4: saved accounts are judged again from their stored group name.
test('saved account display reclassifies old group guesses without inheriting the active account type', () => {
  // Try each kind that could be stored with the saved account.
  for (const accountType of ['demo', 'real', 'contest'] as const) {
    // Group "VIP-2026" says nothing -> unknown, whatever was stored.
    assert.equal(resolveSavedAccountEnvironmentForDisplay({
      accountType, accountEnvironmentSource: 'backend-group', rawGroup: 'VIP-2026',
    }), 'unknown');

    // Group "demo/STD" -> demo, even from an old stored entry.
    assert.equal(resolveSavedAccountEnvironmentForDisplay({
      accountType, accountEnvironmentSource: 'legacy-persisted', rawGroup: 'demo/STD',
    }), 'demo');

    // Group "live/STD" -> real.
    assert.equal(resolveSavedAccountEnvironmentForDisplay({
      accountType, accountEnvironmentSource: 'backend-group', rawGroup: 'live/STD',
    }), 'real');

    // Group "competition/STD" -> contest.
    assert.equal(resolveSavedAccountEnvironmentForDisplay({
      accountType, accountEnvironmentSource: 'backend-group', rawGroup: 'competition/STD',
    }), 'contest');

    // The backend gave the kind explicitly -> keep it, even with an unknown group.
    assert.equal(resolveSavedAccountEnvironmentForDisplay({
      accountType, accountEnvironmentSource: 'backend-explicit', rawGroup: 'VIP-2026',
    }), accountType);
  }
});

// TEST 5: a saved account with no proof at all shows "Undefined".
test('saved accounts without identifying evidence show Undefined', () => {
  // These three sources are not proof.
  for (const source of ['initial-fallback', 'legacy-persisted', 'unknown'] as const) {
    // No group name is stored and the stored kind is "real".
    const environment = resolveSavedAccountEnvironmentForDisplay({
      accountType: 'real', accountEnvironmentSource: source,
    });

    // The badge must still be "Undefined".
    assert.equal(SETTINGS_ACCOUNT_ENVIRONMENT_BADGES[environment].label, 'Undefined');
  }
});

// TEST 6: the colours for each theme and surface.
test('resolveAccountEnvironmentBadgeTheme uses light surfaces in light theme and preserves dark palette in dark theme', () => {
  // Dark theme, normal card: dark colours and no border.
  assert.deepEqual(
    resolveAccountEnvironmentBadgeTheme(SETTINGS_ACCOUNT_ENVIRONMENT_BADGES.demo, 'dark'),
    { label: 'Demo', color: '#4ADE80', backgroundColor: '#143D28' },
  );

  // Dark theme, hero header: the same as the dark card.
  assert.deepEqual(
    resolveAccountEnvironmentBadgeTheme(SETTINGS_ACCOUNT_ENVIRONMENT_BADGES.demo, 'dark', 'hero'),
    { label: 'Demo', color: '#4ADE80', backgroundColor: '#143D28' },
  );

  // Light theme, normal card: light colours with a border.
  assert.deepEqual(
    resolveAccountEnvironmentBadgeTheme(SETTINGS_ACCOUNT_ENVIRONMENT_BADGES.demo, 'light', 'card'),
    { label: 'Demo', color: '#15803D', backgroundColor: '#DCFCE7', borderColor: '#BBF7D0' },
  );

  // Light theme, hero header: white text on a see-through background with a border.
  assert.deepEqual(
    resolveAccountEnvironmentBadgeTheme(SETTINGS_ACCOUNT_ENVIRONMENT_BADGES.demo, 'light', 'hero'),
    {
      label: 'Demo',
      color: '#FFFFFF',
      backgroundColor: 'rgba(255, 255, 255, 0.18)',
      borderColor: 'rgba(255, 255, 255, 0.28)',
    },
  );

  // The same general rules must hold for all four badges.
  for (const environment of ['demo', 'real', 'contest', 'unknown'] as const) {
    // Take the badge from the table.
    const badge = SETTINGS_ACCOUNT_ENVIRONMENT_BADGES[environment];

    // Work out its three looks.
    const lightCardResolved = resolveAccountEnvironmentBadgeTheme(badge, 'light', 'card');
    const lightHeroResolved = resolveAccountEnvironmentBadgeTheme(badge, 'light', 'hero');
    const darkResolved = resolveAccountEnvironmentBadgeTheme(badge, 'dark');

    // The label never changes with the theme.
    assert.equal(lightCardResolved.label, badge.label);
    assert.equal(lightHeroResolved.label, badge.label);
    assert.equal(darkResolved.label, badge.label);

    // Light and dark backgrounds must be different colours.
    assert.notEqual(lightCardResolved.backgroundColor, darkResolved.backgroundColor);
    assert.notEqual(lightHeroResolved.backgroundColor, darkResolved.backgroundColor);

    // Light card colours must be 6-digit hex codes like #A1B2C3.
    assert.match(lightCardResolved.backgroundColor, /^#[0-9A-F]{6}$/i);
    assert.match(lightCardResolved.color, /^#[0-9A-F]{6}$/i);

    // Both light looks must have a border colour.
    assert.ok(lightCardResolved.borderColor);
    assert.ok(lightHeroResolved.borderColor);
  }
});
