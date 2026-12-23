import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { resolveSettingsRowIconTheme } from './settingsIconTheme';
import { resolveSettingsAccountLogoCandidates } from './settingsAccountLogo';

const ALL_SETTINGS_ICON_KEYS = [
  'person-circle-outline',
  'person-add-outline',
  'calendar-outline',
  'globe-outline',
  'charts',
  'stats-chart-outline',
  'newspaper-outline',
  'notifications-outline',
  'document-text-outline',
  'moon-outline',
  'sunny-outline',
  'contrast-outline',
  'flash-outline',
  'headset-outline',
  'bug-outline',
  'hardware-chip-outline',
  'help-circle-outline',
  'about',
  'log-out-outline',
] as const;

test('every Settings row icon resolves to a high-contrast satin tile theme in dark and light modes', () => {
  const fallback = { bg: '#000000', border: '#000000', glyph: '#000000' };
  for (const mode of ['dark', 'light'] as const) {
    const distinctBackgrounds = new Set<string>();
    for (const key of ALL_SETTINGS_ICON_KEYS) {
      const theme = resolveSettingsRowIconTheme(key, mode, fallback);
      assert.notEqual(theme, fallback, `missing icon theme for ${key} in ${mode}`);
      assert.equal(theme.glyph, '#FFFFFF', `${key} glyph should be crisp white in ${mode}`);
      assert.match(theme.bg, /^#[0-9A-F]{6}$/i);
      distinctBackgrounds.add(theme.bg);
    }
    assert.ok(distinctBackgrounds.size >= 10, `expected curated multi-category satin palette in ${mode}`);
  }
});

test('SettingsScreen resolves SuperAdmin broker logos across directory/config/canonical fallbacks and renders the single-row identity + balance card', () => {
  const screen = readFileSync(
    resolve(process.cwd(), 'src/features/settings/SettingsScreen/SettingsScreen.tsx'),
    'utf8',
  );
  const styles = readFileSync(
    resolve(process.cwd(), 'src/features/settings/SettingsScreen/styles.ts'),
    'utf8',
  );

  assert.match(screen, /resolveSettingsAccountLogoCandidates/);
  assert.match(screen, /resolveRenderableSuperAdminLogoUri/);
  assert.match(screen, /setAccountLogoCandidateIndex\(\(idx\) => idx \+ 1\)/);
  assert.match(screen, /!renderableAccountLogoUri\.startsWith\('data:'\)/);
  assert.match(screen, /testID="settings-balance-visibility-toggle"/);
  assert.match(screen, /fractionStyle=\{styles\.accBalanceFraction\}/);
  assert.match(styles, /accountTopRow:\s*\{[\s\S]*flexDirection:\s*'row'/);
  assert.match(styles, /accountBalanceRow:\s*\{[\s\S]*alignItems:\s*'center'/);
  assert.match(styles, /accBalanceFraction:\s*\{/);
  assert.match(styles, /accountEnvRibbon:\s*\{[\s\S]*rotate:\s*'45deg'/);
  assert.match(screen, /style=\{\[\s*styles\.accountEnvRibbon,/);
  assert.doesNotMatch(screen, /styles\.accountSwitchText/);
  assert.ok(
    screen.indexOf('style={styles.accountBalanceRow}') < screen.indexOf('style={styles.accountTopRow}'),
    'Balance hero zone must render above the bottom identity footer strip',
  );

  const accountsSource = readFileSync(
    resolve(process.cwd(), 'src/features/settings/AccountsScreen.tsx'),
    'utf8',
  );
  assert.match(accountsSource, /metricItem:\s*\{[\s\S]*backgroundColor:\s*'transparent'/);
  assert.match(accountsSource, /detailChip:\s*\{[\s\S]*backgroundColor:\s*'transparent'/);
  assert.doesNotMatch(accountsSource, /\{t\('Gateway'\)\}/);

  // Economic Calendar merges directly into the Language..One Click Trading card (no separate card split),
  // and Logout merges directly into the bottom of the Support..About card.
  const calendarToLanguage = screen.slice(
    screen.indexOf("title={t('Economic Calendar')}"),
    screen.indexOf("title={t('Language')}"),
  );
  assert.doesNotMatch(calendarToLanguage, /styles\.groupCardSpaced/);

  const aboutToLogout = screen.slice(
    screen.indexOf("title={t('About')}"),
    screen.indexOf('styles.logoutContainer'),
  );
  assert.doesNotMatch(aboutToLogout, /<\/View>\s*\{\/\* Card 4/);
});

test('resolveSettingsAccountLogoCandidates skips bridge placeholders and resolves directory + canonical Super Admin URLs', () => {
  const fromDirectory = resolveSettingsAccountLogoCandidates({
    isLoggedIn: true,
    brokerId: 'orrnn',
    persistedLogoUrl: 'http://127.0.0.1:18404/brand/terminal-icon.png',
    directoryApiBase: 'https://superadmin.orrnn.com/api/v2',
    brokerConfig: {
      broker_id: 'orrnn',
      logo_url: 'http://127.0.0.1:18404/brand/terminal-icon.png',
    },
    brokerServers: [
      {
        broker_id: 'orrnn',
        broker_name: 'Orrnn',
        server: 'Orrnn',
        logo_url: 'https://127.0.0.1:18102/api/v1/brokers/orrnn/logo',
      },
    ],
  });
  assert.equal(fromDirectory[0], 'https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo');
  assert.equal(fromDirectory.some((u) => u.includes('terminal-icon.png')), false);

  const byServerNameFallback = resolveSettingsAccountLogoCandidates({
    isLoggedIn: true,
    brokerId: '',
    directoryApiBase: 'https://superadmin.orrnn.com/api/v2',
    accountServerName: 'Orrnn',
    brokerServers: [
      {
        broker_id: 'orrnn-live',
        broker_name: 'Orrnn Markets',
        server: 'Orrnn',
        logo_url: '/api/v1/brokers/orrnn-live/logo',
      },
    ],
  });
  assert.equal(byServerNameFallback[0], 'https://superadmin.orrnn.com/api/v1/brokers/orrnn-live/logo');

  const canonicalFallback = resolveSettingsAccountLogoCandidates({
    isLoggedIn: true,
    brokerId: 'orrnn',
    directoryApiBase: 'https://superadmin.orrnn.com/api/v2',
    brokerServers: [],
  });
  assert.deepEqual(canonicalFallback, ['https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo']);
});
