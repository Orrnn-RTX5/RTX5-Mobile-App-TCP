import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('NewsScreen uses useNewsFeed with responsive toolbar, plain-text reader, summary bar, zero external link opening, and zero mock data', () => {
  const source = readSource('src/features/news/NewsScreen.tsx');
  const feedHelpersSource = readSource('src/features/news/newsFeedHelpers.ts');
  const readerSource = readSource('src/features/news/components/NewsArticleReader.tsx');

  assert.match(source, /useNewsFeed/);
  assert.match(source, /NewsToolbar/);
  assert.match(source, /NewsListItem/);
  assert.match(source, /NewsArticleReader/);
  assert.match(source, /NewsSummaryBar/);
  assert.match(source, /RefreshControl/);
  assert.match(source, /safeRouterBack\(router, '\/\(tabs\)\/settings'\)/);
  assert.match(source, /openSidebarDrawerImmediately/);
  assert.match(source, /NEWS_DISABLED_MESSAGE/);
  assert.doesNotMatch(source, /Linking\.openURL/);
  assert.doesNotMatch(source, /WebView/);
  assert.doesNotMatch(source, /\b(MT5|MT4|MQID|Ultency|MQL5|MetaQuotes|buldak|orrnn)\b/i);

  assert.match(feedHelpersSource, /Loading news…/);
  assert.match(feedHelpersSource, /News is not available on this server yet/);
  assert.match(feedHelpersSource, /Could not load news/);
  assert.match(feedHelpersSource, /No news/);
  assert.match(feedHelpersSource, /News is disabled in Options/);

  assert.match(readerSource, /selectable/);
  assert.doesNotMatch(readerSource, /Linking\.openURL/);
  assert.doesNotMatch(readerSource, /WebView/);
});

test('app/news.tsx, root layout, SidebarDrawer, SidebarDestinationHost, SettingsScreen, and ChartAnalyticsScreen wire /news cleanly', () => {
  const routeSource = readSource('app/news.tsx');
  const rootLayoutSource = readSource('app/_layout.tsx');
  const drawerSource = readSource('src/ui/components/SidebarDrawer.tsx');
  const hostSource = readSource('src/ui/components/SidebarDestinationHost.tsx');
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  const analyticsSource = readSource('src/features/chart/ChartAnalyticsScreen.tsx');

  assert.match(routeSource, /import \{ NewsScreen \} from '\.\.\/src\/features\/news\/NewsScreen'/);
  assert.match(routeSource, /return <NewsScreen \/>/);

  assert.match(rootLayoutSource, /<Stack\.Screen name='news' options=\{sidebarDetailScreenOptions\} \/>/);
  assert.doesNotMatch(rootLayoutSource, /name='settings\/news'/);

  assert.match(drawerSource, /label: 'News'.*route: '\/news'/);
  assert.match(hostSource, /news: createActiveAwareSidebarDestinationAdapter\(NewsScreenInner\)/);

  assert.match(settingsSource, /'\/news': 'news'/);
  assert.match(settingsSource, /const handleOpenNews = useCallback\(\(\) => \{\s*openReadySettingsRoute\('\/news'\);/);
  assert.match(settingsSource, /\{ title: 'News'[\s\S]*routePath: '\/news' \}/);
  assert.match(settingsSource, /title=\{t\('News'\)\}[\s\S]*onPress=\{handleOpenNews\}/);
  assert.match(settingsSource, /testID="settings-enable-news-toggle"/);
  assert.doesNotMatch(settingsSource, /\/settings\/news/);

  assert.match(analyticsSource, /t\('Latest News'\)/);
  assert.match(analyticsSource, /router\.push\('\/news'\)/);
  assert.match(analyticsSource, /t\('View All'\)/);
});
