import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('NewsScreen uses live fetchBrokerNews with filters, refresh, sanitized links, and zero mock data', () => {
  const source = readSource('src/features/news/NewsScreen.tsx');

  assert.match(source, /fetchBrokerNews/);
  assert.match(source, /BrokerNewsError/);
  assert.match(source, /sanitizeBrokerNewsUrl/);
  assert.match(source, /Linking\.openURL/);
  assert.match(source, /RefreshControl/);
  assert.match(source, /safeRouterBack\(router, '\/\(tabs\)\/settings'\)/);
  assert.match(source, /selectedCategory/);
  assert.match(source, /selectedCurrency/);
  assert.match(source, /searchQuery/);
  assert.match(source, /Loading news/);
  assert.match(source, /News service unavailable/);
  assert.match(source, /Could not load news/);
  assert.match(source, /No market news available/);
  assert.doesNotMatch(source, /\b(MT5|MT4|MQID|Ultency|MQL5|MetaQuotes|buldak|orrnn)\b/i);
});

test('app/news.tsx, root layout, SettingsScreen, and ChartAnalyticsScreen wire /news cleanly', () => {
  const routeSource = readSource('app/news.tsx');
  const rootLayoutSource = readSource('app/_layout.tsx');
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  const analyticsSource = readSource('src/features/chart/ChartAnalyticsScreen.tsx');

  assert.match(routeSource, /import \{ NewsScreen \} from '\.\.\/src\/features\/news\/NewsScreen'/);
  assert.match(routeSource, /return <NewsScreen \/>/);

  assert.match(rootLayoutSource, /<Stack\.Screen name='news' options=\{sidebarDetailScreenOptions\} \/>/);
  assert.doesNotMatch(rootLayoutSource, /name='settings\/news'/);

  assert.match(settingsSource, /'\/news'/);
  assert.match(settingsSource, /const handleOpenNews = useCallback\(\(\) => \{\s*openReadySettingsRoute\('\/news'\);/);
  assert.match(settingsSource, /\{ title: 'News'[\s\S]*routePath: '\/news' \}/);
  assert.match(settingsSource, /title=\{t\('News'\)\}[\s\S]*onPress=\{handleOpenNews\}/);
  assert.doesNotMatch(settingsSource, /\/settings\/news/);

  assert.match(analyticsSource, /t\('Latest News'\)/);
  assert.match(analyticsSource, /router\.push\('\/news'\)/);
  assert.match(analyticsSource, /t\('View All'\)/);
});
