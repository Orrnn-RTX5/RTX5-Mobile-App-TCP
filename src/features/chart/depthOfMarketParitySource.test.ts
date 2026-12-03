import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('app.json and root layout wire biometrics, notifications, and L2 DOM route', () => {
  const appConfig = JSON.parse(readSource('app.json')) as {
    expo?: {
      android?: { permissions?: string[] };
      plugins?: unknown[];
    };
  };
  const androidPerms = appConfig.expo?.android?.permissions ?? [];
  assert.ok(androidPerms.includes('USE_BIOMETRIC'));
  assert.ok(androidPerms.includes('POST_NOTIFICATIONS'));

  const pluginNames = (appConfig.expo?.plugins ?? []).map((entry) =>
    Array.isArray(entry) ? entry[0] : entry,
  );
  assert.ok(pluginNames.includes('expo-local-authentication'));
  assert.ok(pluginNames.includes('expo-notifications'));

  const rootLayout = readSource('app/_layout.tsx');
  assert.match(rootLayout, /<Stack\.Screen name='chart\/dom'/);
  assert.match(rootLayout, /<BiometricLockGate \/>/);
  assert.match(rootLayout, /installExpoBiometricAdapter\(\)/);
  assert.match(rootLayout, /installExpoPushTokenAdapter\(\)/);

  const domRoute = readSource('app/chart/dom.tsx');
  assert.match(domRoute, /DepthOfMarketScreen/);

  const domScreen = readSource('src/features/chart/DepthOfMarketScreen.tsx');
  assert.match(domScreen, /<DepthOfMarketPanel symbol=\{symbol\}/);
  assert.match(domScreen, /keyboardShouldPersistTaps="always"/);
});

test('PriceAlertsScreen exposes above/below/cross conditions and MailboxScreen uses virtualized FlatList', () => {
  const alertsSource = readSource('src/features/chart/PriceAlertsScreen/PriceAlertsScreen.tsx');
  assert.match(alertsSource, /raw === 'above' \|\| raw === 'below' \|\| raw === 'cross'/);
  assert.match(alertsSource, /\['above', 'below', 'cross'\]/);

  const mailboxSource = readSource('src/features/mail/MailboxScreen.tsx');
  assert.match(mailboxSource, /<FlatList[\s\S]*data=\{messages\}[\s\S]*keyboardShouldPersistTaps="always"[\s\S]*RefreshControl/);
  assert.doesNotMatch(mailboxSource, /viewState\.messages\.map\(/);

  const analyticsSource = readSource('src/features/chart/ChartAnalyticsScreen.tsx');
  assert.doesNotMatch(analyticsSource, /fixed sample data written in this file/);
});
