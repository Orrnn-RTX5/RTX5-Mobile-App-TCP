import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  appendReadId,
  loadReadIds,
  MAX_READ_IDS,
  saveReadIds,
  type NewsStorageAdapter,
} from '../newsReadStorage';
import {
  NEWS_DARK_PALETTE,
  NEWS_LIGHT_PALETTE,
  getNewsCategoryTone,
  getNewsPalette,
  getNewsSourceTone,
} from '../newsTheme';
import type { NewsItem } from '../types';
import {
  computeNewsSummaryCounts,
  estimateNewsReadMinutes,
  filterNewsByScopeAndCategory,
  filterNewsByView,
  formatNewsEditionDate,
  formatNewsTime,
  formatRelativeNewsTime,
  getNewsSourceMonogram,
  NEWS_DISABLED_MESSAGE,
  NEWS_EMPTY_MESSAGE,
  NEWS_FAILED_MESSAGE,
  NEWS_LOADING_MESSAGE,
  NEWS_UNAVAILABLE_MESSAGE,
  resolveNewsBannerMessage,
  resolveNewsStateMessage,
  sortNewsNewestFirst,
  toggleNewsViewFilter,
} from '../newsFeedHelpers';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

const SAMPLE_ITEMS: NewsItem[] = [
  {
    id: 101,
    title: 'ECB signals patience on rate cuts',
    body: 'Policy makers remain data dependent.',
    source: 'Reuters',
    category: 'forex',
    currency: 'EUR',
    url: 'https://example.com/101',
    priority: 1,
    publishedAt: 1700000100000,
    fetchedAt: 0,
  },
  {
    id: 102,
    title: 'Bitcoin rallies above key resistance',
    body: 'Spot ETF inflows accelerate.',
    source: 'CoinDesk',
    category: 'crypto',
    currency: 'BTC',
    url: 'https://example.com/102',
    priority: 0,
    publishedAt: 1700000300000,
    fetchedAt: 0,
  },
  {
    id: 103,
    title: 'US payrolls beat consensus forecasts',
    body: 'Labor market stays resilient.',
    source: 'Bloomberg',
    category: 'macro',
    currency: 'USD',
    url: 'https://example.com/103',
    priority: 2,
    publishedAt: 1700000200000,
    fetchedAt: 0,
  },
];

test('sorting, two-stage filtering, US30 symbol fallback, summary counts before View filter, and subtab toggle-back', () => {
  const sorted = sortNewsNewestFirst(SAMPLE_ITEMS);
  assert.deepEqual(
    sorted.map((item) => item.id),
    [102, 103, 101],
  );

  // Stage 1: scope='symbol' on EURUSD matches EUR + USD only
  const eurusdScoped = filterNewsByScopeAndCategory(sorted, 'symbol', 'all', 'EURUSD');
  assert.deepEqual(
    eurusdScoped.map((item) => item.id),
    [103, 101],
  );

  // Stage 1: scope='symbol' on non-pair index US30 falls back to all items
  const us30Scoped = filterNewsByScopeAndCategory(sorted, 'symbol', 'all', 'US30');
  assert.equal(us30Scoped.length, 3);

  // Stage 1: category filter
  const forexScoped = filterNewsByScopeAndCategory(sorted, 'all', 'forex', 'EURUSD');
  assert.deepEqual(
    forexScoped.map((item) => item.id),
    [101],
  );

  // Summary counts are computed from Stage 1 BEFORE View filter
  const readIds = new Set<string>(['101']);
  const counts = computeNewsSummaryCounts(sorted, readIds);
  assert.deepEqual(counts, { unreadCount: 2, importantCount: 2 });

  // Stage 2: View subtab filters
  assert.deepEqual(
    filterNewsByView(sorted, 'all', readIds).map((item) => item.id),
    [102, 103, 101],
  );
  assert.deepEqual(
    filterNewsByView(sorted, 'unread', readIds).map((item) => item.id),
    [102, 103],
  );
  assert.deepEqual(
    filterNewsByView(sorted, 'important', readIds).map((item) => item.id),
    [103, 101],
  );

  // Tapping active Unread/Important toggles back to All
  assert.equal(toggleNewsViewFilter('all', 'unread'), 'unread');
  assert.equal(toggleNewsViewFilter('unread', 'unread'), 'all');
  assert.equal(toggleNewsViewFilter('important', 'important'), 'all');
  assert.equal(toggleNewsViewFilter('unread', 'important'), 'important');
  assert.equal(toggleNewsViewFilter('all', 'all'), 'all');
});

test('read-state persistence caps FIFO at 500 IDs and survives storage errors and corrupt JSON', async () => {
  let memory = new Map<string, string>();
  const mockStorage: NewsStorageAdapter = {
    getItem: async (key) => memory.get(key) ?? null,
    setItem: async (key, value) => {
      memory.set(key, value);
    },
  };

  let order: string[] = [];
  for (let i = 1; i <= MAX_READ_IDS + 25; i += 1) {
    order = appendReadId(order, i);
  }
  assert.equal(order.length, MAX_READ_IDS);
  assert.equal(order[0], '26');
  assert.equal(order[order.length - 1], String(MAX_READ_IDS + 25));

  // Re-reading an already-read ID does not mutate or duplicate
  const unchanged = appendReadId(order, MAX_READ_IDS + 25);
  assert.equal(unchanged, order);

  await saveReadIds(order, mockStorage);
  const loaded = await loadReadIds(mockStorage);
  assert.equal(loaded.length, MAX_READ_IDS);
  assert.equal(loaded[0], '26');

  // Corrupt JSON and non-array JSON recover cleanly
  memory.set('rtx.news.read.v1', '{broken-json');
  assert.deepEqual(await loadReadIds(mockStorage), []);
  memory.set('rtx.news.read.v1', JSON.stringify({ not: 'an-array' }));
  assert.deepEqual(await loadReadIds(mockStorage), []);

  // Storage throwing on getItem/setItem never crashes
  const failingStorage: NewsStorageAdapter = {
    getItem: async () => {
      throw new Error('Disk full');
    },
    setItem: async () => {
      throw new Error('Read-only storage');
    },
  };
  assert.deepEqual(await loadReadIds(failingStorage), []);
  await assert.doesNotReject(() => saveReadIds(['1', '2'], failingStorage));
});

test('exact state messages, stale-while-error banner preservation, timestamp formatter, and theme tokens', () => {
  assert.equal(NEWS_DISABLED_MESSAGE, 'News is disabled in Options');

  assert.equal(
    resolveNewsStateMessage({
      loaded: false,
      loading: true,
      errorKind: null,
      totalItemsCount: 0,
      visibleItemsCount: 0,
    }),
    NEWS_LOADING_MESSAGE,
  );
  assert.equal(
    resolveNewsStateMessage({
      loaded: true,
      loading: false,
      errorKind: 'unavailable',
      totalItemsCount: 0,
      visibleItemsCount: 0,
    }),
    NEWS_UNAVAILABLE_MESSAGE,
  );
  assert.equal(
    resolveNewsStateMessage({
      loaded: true,
      loading: false,
      errorKind: 'failed',
      totalItemsCount: 0,
      visibleItemsCount: 0,
    }),
    NEWS_FAILED_MESSAGE,
  );
  assert.equal(
    resolveNewsStateMessage({
      loaded: true,
      loading: false,
      errorKind: null,
      totalItemsCount: 3,
      visibleItemsCount: 0,
    }),
    NEWS_EMPTY_MESSAGE,
  );

  // Stale-while-error: existing list stays visible + warning banner shown
  assert.equal(
    resolveNewsStateMessage({
      loaded: true,
      loading: false,
      errorKind: 'failed',
      totalItemsCount: 3,
      visibleItemsCount: 3,
    }),
    null,
  );
  assert.equal(resolveNewsBannerMessage('failed', 3), 'Could not load news');
  assert.equal(
    resolveNewsBannerMessage('unavailable', 3),
    'News is not available on this server yet',
  );
  assert.equal(resolveNewsBannerMessage('failed', 0), null);

  assert.match(formatNewsTime(1700000100000), /^\d{2}\/\d{2}\/\d{2}, \d{2}:\d{2}:\d{2}$/);
  assert.equal(formatNewsTime(0), '');

  // Theme tokens parity
  assert.equal(getNewsPalette(true), NEWS_DARK_PALETTE);
  assert.equal(getNewsPalette(false), NEWS_LIGHT_PALETTE);
  assert.equal(NEWS_DARK_PALETTE.selectedRowBg, '#0078d7');
  assert.equal(NEWS_LIGHT_PALETTE.selectedRowBg, '#0078d7');
  assert.equal(NEWS_DARK_PALETTE.bgSummaryBar, '#191a1e');
  assert.equal(NEWS_LIGHT_PALETTE.bgSummaryBar, '#c8c8c8');
  assert.equal(NEWS_LIGHT_PALETTE.summaryFontWeight, '700');

  // Relative time, read duration, publisher monogram, and asset-class badge tones
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeNewsTime(now - 20_000, now), 'Just now');
  assert.equal(formatRelativeNewsTime(now - 5 * 60_000, now), '5m ago');
  assert.equal(formatRelativeNewsTime(now - 3 * 3600_000, now), '3h ago');
  assert.equal(formatRelativeNewsTime(now - 26 * 3600_000, now), 'Yesterday');
  assert.equal(formatRelativeNewsTime(0, now), '');
  assert.equal(estimateNewsReadMinutes('short note'), 1);
  assert.equal(estimateNewsReadMinutes('word '.repeat(450)), 2);
  assert.equal(getNewsSourceMonogram('Financial Times'), 'FT');
  assert.equal(getNewsSourceMonogram('Reuters'), 'RE');
  assert.equal(getNewsSourceMonogram(''), 'MW');
  assert.notEqual(getNewsCategoryTone('gold', true).fg, getNewsCategoryTone('forex', true).fg);
  assert.notEqual(getNewsCategoryTone('oil', false).fg, getNewsCategoryTone('market', false).fg);
  assert.deepEqual(getNewsSourceTone('Reuters', true), getNewsSourceTone('reuters', true));
  assert.ok(getNewsSourceTone('Bloomberg', false).fg.startsWith('#'));
  assert.match(formatNewsEditionDate(now), /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/);
});

test('security, lifecycle, and Sidebar/Settings integration contracts hold across all news UI modules', () => {
  const newsFiles = [
    'src/features/news/NewsScreen.tsx',
    'src/features/news/useNewsFeed.ts',
    'src/features/news/newsService.ts',
    'src/features/news/newsTextFormatter.ts',
    'src/features/news/newsReadStorage.ts',
    'src/features/news/newsTheme.ts',
    'src/features/news/components/NewsEditorialArtwork.tsx',
    'src/features/news/components/NewsToolbar.tsx',
    'src/features/news/components/NewsListItem.tsx',
    'src/features/news/components/NewsArticleReader.tsx',
    'src/features/news/components/NewsSummaryBar.tsx',
  ];

  for (const file of newsFiles) {
    const src = readSource(file);
    assert.doesNotMatch(src, /WebView|react-native-webview|dangerouslySetInnerHTML/, `${file} must never render HTML/WebView`);
    assert.doesNotMatch(src, /Linking\.openURL/, `${file} must never open external RSS links`);
    assert.doesNotMatch(src, /\bDOMParser\b/, `${file} must be pure JS without DOMParser`);
    assert.doesNotMatch(src, /\b(MT5|MT4|MQID|Ultency|MQL5|MetaQuotes|buldak|orrnn)\b/i, `${file} must avoid forbidden brand terms`);
  }

  const listItemSrc = readSource('src/features/news/components/NewsListItem.tsx');
  assert.match(listItemSrc, /variant="hero"/);
  assert.match(listItemSrc, /variant="thumb"/);

  const screenSrc = readSource('src/features/news/NewsScreen.tsx');
  assert.match(screenSrc, /Top stories/);
  assert.match(screenSrc, /ListHeaderComponent/);

  const readerSrc = readSource('src/features/news/components/NewsArticleReader.tsx');
  assert.match(readerSrc, /<Text[\s\S]*selectable[\s\S]*testID="news-article-body"/);
  assert.doesNotMatch(readerSrc, /animationType="slide"/);

  const feedSrc = readSource('src/features/news/useNewsFeed.ts');
  assert.match(feedSrc, /if \(!active \|\| !enabled\)/);
  assert.match(feedSrc, /AppState\.addEventListener\('change'/);
  assert.match(feedSrc, /NEWS_REFRESH_INTERVAL_MS/);
  assert.match(feedSrc, /controllerRef\.current\?\.abort\(\)/);

  const drawerSrc = readSource('src/ui/components/SidebarDrawer.tsx');
  assert.match(drawerSrc, /label: 'News'.*icon: 'newspaper-outline'.*route: '\/news'/);

  const hostSrc = readSource('src/ui/components/SidebarDestinationHost.tsx');
  assert.match(hostSrc, /news: createActiveAwareSidebarDestinationAdapter\(NewsScreenInner\)/);

  const controllerSrc = readSource('src/ui/components/sidebarDestinationHostController.ts');
  assert.match(controllerSrc, /'news'/);
  assert.match(controllerSrc, /news: '\/news'/);

  const settingsSrc = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  assert.match(settingsSrc, /'\/news': 'news'/);
  assert.match(settingsSrc, /testID="settings-enable-news-toggle"/);
});
