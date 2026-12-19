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
  buildNewsChartGeometry,
  buildNewsChartTimeTicks,
  buildSmoothMonotonePath,
  formatNewsChartChangePct,
  formatNewsChartPrice,
  inferNewsChartDecimals,
  inferNewsChartWindowLabel,
} from '../newsChartGeometry';
import {
  buildNewsChartSeries,
  clearNewsMarketChartCaches,
  fetchNewsBrokerInstruments,
  fetchNewsSymbolCandles,
  normalizeNewsBrokerInstruments,
  normalizeNewsChartCandles,
  resolveNewsArticleSymbol,
} from '../newsMarketChart';
import {
  capitalizeNewsLabel,
  computeNewsSummaryCounts,
  deriveNewsCategoryFilters,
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
  resolveNewsSourceLabel,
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
    'src/features/news/useNewsMarketCharts.ts',
    'src/features/news/newsMarketChart.ts',
    'src/features/news/newsChartGeometry.ts',
    'src/features/news/newsService.ts',
    'src/features/news/newsTextFormatter.ts',
    'src/features/news/newsReadStorage.ts',
    'src/features/news/newsTheme.ts',
    'src/features/news/types.ts',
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
  assert.doesNotMatch(
    listItemSrc,
    /getNewsSourceMonogram|publisherFavicon|sourceMonogram/,
    'NewsListItem must not render 2-letter publisher monogram badges next to source names',
  );

  const artworkSrc = readSource('src/features/news/components/NewsEditorialArtwork.tsx');
  assert.doesNotMatch(
    artworkSrc,
    /TOP STORY/,
    'Hero artwork must not duplicate the Top stories section heading with a TOP STORY pill',
  );
  assert.doesNotMatch(
    artworkSrc,
    /MARKET_SERIES|ARTWORK_THEMES|defaultTicker|deskLabel|Foreign Exchange|Precious Metals/,
    'NewsEditorialArtwork must render only live broker OHLC candles with zero hardcoded curves or desk labels',
  );
  assert.match(artworkSrc, /SvgLinearGradient/);
  assert.match(artworkSrc, /strokeDasharray/);
  assert.match(artworkSrc, /wickTop/);
  assert.match(artworkSrc, /if \(!series \|\| series\.candles\.length < 2\)/);
  assert.doesNotMatch(artworkSrc, /instrumentDot/, 'NewsEditorialArtwork must not render the status dot beside the ticker');
  assert.doesNotMatch(artworkSrc, /preserveAspectRatio="none"/, 'NewsEditorialArtwork SVG must keep 1:1 aspect ratio without stretched circles');

  const typesSrc = readSource('src/features/news/types.ts');
  assert.doesNotMatch(
    typesSrc,
    /value:\s*'(forex|gold|oil|market)'/,
    'types.ts must derive category filters dynamically from live backend items rather than hardcoding topics',
  );

  const toolbarSrc = readSource('src/features/news/components/NewsToolbar.tsx');
  assert.doesNotMatch(
    toolbarSrc,
    /CATEGORY_FILTERS|CATEGORY_ICONS/,
    'NewsToolbar must render dynamic categoryOptions from live backend items',
  );

  const screenSrc = readSource('src/features/news/NewsScreen.tsx');
  assert.match(screenSrc, /Top stories/);
  assert.match(screenSrc, /ListHeaderComponent/);
  assert.doesNotMatch(screenSrc, /statusDot/, 'NewsScreen masthead must not render the status dot beside the subtitle');
  assert.match(
    screenSrc,
    /\{isTablet\s*\?\s*\(\s*<NewsSummaryBar/,
    'NewsSummaryBar should only render in tablet layout, not pinned at the bottom on phones',
  );

  const readerSrc = readSource('src/features/news/components/NewsArticleReader.tsx');
  assert.match(readerSrc, /<Text[\s\S]*selectable[\s\S]*testID="news-article-body"/);
  assert.doesNotMatch(readerSrc, /animationType="slide"/);
  assert.doesNotMatch(
    readerSrc,
    /getNewsSourceMonogram|publisherAvatar|sourceMonogram/,
    'NewsArticleReader must not render 2-letter publisher monogram badges next to source names',
  );

  // Professional typography tokens across all Market News UI components
  const newsUiFiles = [
    'src/features/news/NewsScreen.tsx',
    'src/features/news/components/NewsListItem.tsx',
    'src/features/news/components/NewsEditorialArtwork.tsx',
    'src/features/news/components/NewsArticleReader.tsx',
    'src/features/news/components/NewsToolbar.tsx',
    'src/features/news/components/NewsSummaryBar.tsx',
  ];
  for (const uiFile of newsUiFiles) {
    const uiSrc = readSource(uiFile);
    assert.match(uiSrc, /theme\/typography/, `${uiFile} should use global typography tokens`);
    assert.doesNotMatch(uiSrc, /fontWeight:\s*['"]800['"]/, `${uiFile} must avoid heavy 800 weight`);
    assert.doesNotMatch(uiSrc, /fontSize:\s*\d+\.\d+/, `${uiFile} must avoid fractional font sizes`);
  }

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

test('dynamic backend categories, source resolution, live broker symbol matching, and real OHLC candle fetching avoid hardcoding', async () => {
  // Dynamic categories mirror whatever slugs the backend returns (including snake_case)
  const dynamicItems: NewsItem[] = [
    ...SAMPLE_ITEMS,
    {
      id: 104,
      title: 'Central bank liquidity update',
      body: 'Details.',
      source: '',
      category: 'central_bank',
      currency: 'USD',
      url: 'https://www.reuters.com/markets/cb',
      priority: 0,
      publishedAt: 1700000400000,
      fetchedAt: 0,
    },
    {
      id: 105,
      title: 'Second macro report',
      body: 'Details.',
      source: 'Bloomberg Markets',
      category: 'macro',
      currency: '',
      url: 'https://bloomberg.com/news/2',
      priority: 0,
      publishedAt: 1700000500000,
      fetchedAt: 0,
    },
  ];
  const derivedCategories = deriveNewsCategoryFilters(dynamicItems);
  assert.equal(derivedCategories[0].value, 'all');
  assert.equal(derivedCategories[1].value, 'macro');
  assert.equal(derivedCategories[1].count, 2);
  assert.ok(derivedCategories.some((c) => c.value === 'central_bank' && c.label === 'Central Bank'));
  assert.ok(derivedCategories.some((c) => c.value === 'crypto' && c.label === 'Crypto'));
  assert.equal(capitalizeNewsLabel('central_bank'), 'Central Bank');
  assert.equal(resolveNewsSourceLabel('Bloomberg Markets', 'https://bloomberg.com/a'), 'Bloomberg Markets');
  assert.equal(resolveNewsSourceLabel('', 'https://www.reuters.com/markets/cb'), 'reuters.com');
  assert.equal(resolveNewsSourceLabel('', ''), '');

  // Live broker instrument matching uses ONLY the broker's real instrument list
  const liveInstruments = normalizeNewsBrokerInstruments([
    { symbol: 'EURUSD', margin_currency: 'EUR', currency_profit: 'USD', enabled: true },
    { symbol: 'USDCAD', margin_currency: 'USD', currency_profit: 'CAD', enabled: true },
    { symbol: 'USDJPY', margin_currency: 'USD', currency_profit: 'JPY', enabled: true },
    { symbol: 'XAUUSD', margin_currency: 'USD', currency_profit: 'USD', enabled: true },
    { symbol: 'XAUUSD-F', margin_currency: 'USD', currency_profit: 'USD', enabled: true },
    { symbol: 'DISABLED', enabled: false },
  ]);
  assert.equal(liveInstruments.some((i) => i.symbol === 'DISABLED'), false);

  assert.equal(
    resolveNewsArticleSymbol({ title: 'USD/CAD Weekly Outlook', currency: 'CAD', category: 'forex' }, liveInstruments),
    'USDCAD',
  );
  assert.equal(
    resolveNewsArticleSymbol({ title: 'OANDA:EURUSD Chart Setup', currency: 'EUR', category: 'forex' }, liveInstruments),
    'EURUSD',
  );
  assert.equal(
    resolveNewsArticleSymbol({ title: 'Gold hits fresh high', currency: 'XAU', category: 'gold' }, liveInstruments),
    'XAUUSD',
  );
  // Article with no matching broker instrument returns null (no fake chart)
  assert.equal(
    resolveNewsArticleSymbol(
      { title: 'Investors Ditched European Stocks Call', currency: '', category: 'macro' },
      liveInstruments,
    ),
    null,
  );
  assert.equal(
    resolveNewsArticleSymbol({ title: 'USD/CAD Weekly Outlook', currency: 'CAD', category: 'forex' }, []),
    null,
  );

  // Real OHLC candle normalization + fallback fetch
  clearNewsMarketChartCaches();
  const normalized = normalizeNewsChartCandles({
    candles: [
      { time: 1700003600, open: 1.08, high: 1.085, low: 1.078, close: 1.084, volume: 1200 },
      { time: 1700000000, open: 1.075, high: 1.081, low: 1.074, close: 1.08, volume: 900 },
    ],
  });
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].time, 1700000000);
  const series = buildNewsChartSeries('EURUSD', normalized);
  assert.ok(series);
  assert.equal(series.symbol, 'EURUSD');
  assert.equal(series.isPositive, true);
  assert.ok(series.changePct !== null && series.changePct > 0);
  assert.equal(buildNewsChartSeries('EURUSD', [normalized[0]]), null);

  const requestedUrls: string[] = [];
  const fetchedInstruments = await fetchNewsBrokerInstruments(undefined, {
    apiRootBaseUrl: 'https://broker.example.com/api/v2',
    fetchImpl: async (input) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify([{ symbol: 'EURUSD', enabled: true }]), { status: 200 });
    },
  });
  assert.equal(fetchedInstruments.length, 1);
  assert.equal(requestedUrls[0], 'https://broker.example.com/api/v2/instruments');

  const fetchedSeries = await fetchNewsSymbolCandles('EURUSD', undefined, {
    apiRootBaseUrl: 'https://broker.example.com/api/v2',
    fetchImpl: async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/v2/candles/')) {
        return new Response(JSON.stringify({ candles: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          candles: [
            { time: 1700000000, open: 1.1, high: 1.11, low: 1.09, close: 1.095, tick_volume: 500 },
            { time: 1700003600, open: 1.095, high: 1.1, low: 1.085, close: 1.088, tick_volume: 700 },
          ],
        }),
        { status: 200 },
      );
    },
  });
  assert.ok(fetchedSeries);
  assert.equal(fetchedSeries.isPositive, false);
  assert.ok(requestedUrls.some((u) => u.includes('/api/v2/candles/EURUSD')));
  assert.ok(requestedUrls.some((u) => u.includes('/api/v1/candles?symbol=EURUSD')));
});

test('news chart geometry produces overshoot-free monotone splines, clean volume separation, and crisp price/time labels', () => {
  // Sharp drop followed by flat bottom must never produce Bezier control points outside segment Y bounds
  const pts = [
    { x: 0, y: 10 },
    { x: 20, y: 12 },
    { x: 40, y: 80 },
    { x: 60, y: 80 },
    { x: 80, y: 50 },
    { x: 100, y: 55 },
  ];
  const smooth = buildSmoothMonotonePath(pts);
  assert.ok(smooth.startsWith('M 0 10 C '));
  const segMatches = [...smooth.matchAll(/C ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)/g)];
  assert.equal(segMatches.length, pts.length - 1);
  segMatches.forEach((m, i) => {
    const cp1y = Number(m[2]);
    const cp2y = Number(m[4]);
    const lo = Math.min(pts[i].y, pts[i + 1].y);
    const hi = Math.max(pts[i].y, pts[i + 1].y);
    assert.ok(cp1y >= lo && cp1y <= hi, `cp1y ${cp1y} overshot [${lo}, ${hi}]`);
    assert.ok(cp2y >= lo && cp2y <= hi, `cp2y ${cp2y} overshot [${lo}, ${hi}]`);
  });

  // 24 hourly candles: volume bars stay strictly below lowest candle wick
  const baseSec = 1700000000;
  const hourlyCandles = Array.from({ length: 24 }, (_, idx) => {
    const base = 154.2 + Math.sin(idx / 3) * 0.35;
    return {
      time: baseSec + idx * 3600,
      open: Number(base.toFixed(3)),
      high: Number((base + 0.12).toFixed(3)),
      low: Number((base - 0.11).toFixed(3)),
      close: Number((base + (idx % 2 === 0 ? 0.05 : -0.04)).toFixed(3)),
      volume: 400 + idx * 50,
    };
  });

  const heroGeom = buildNewsChartGeometry(hourlyCandles, {
    width: 280,
    height: 104,
    padLeft: 10,
    padRight: 10,
    padTop: 12,
    padBottom: 12,
    volumeBandHeight: 13,
    volumeGap: 6,
  });
  assert.equal(heroGeom.candles.length, 24);
  assert.equal(heroGeom.hasVolume, true);
  assert.equal(heroGeom.isFlat, false);
  const lowestWick = Math.max(...heroGeom.candles.map((c) => c.wickBottom));
  const highestVolTop = Math.min(...heroGeom.candles.map((c) => c.volY));
  assert.ok(lowestWick < highestVolTop, `candle wick (${lowestWick}) overlapped volume bar (${highestVolTop})`);

  // Thumb geometry retains all 24 bars (consistent with 24H % change) and keeps open baseline inside plot
  const thumbGeom = buildNewsChartGeometry(hourlyCandles, {
    width: 108,
    height: 44,
    padLeft: 3,
    padRight: 8,
    padTop: 5,
    padBottom: 7,
    scaleByCloseOnly: true,
  });
  assert.equal(thumbGeom.candles.length, 24);
  assert.ok(thumbGeom.baselineY >= thumbGeom.plotTop && thumbGeom.baselineY <= thumbGeom.plotBottom);

  // Price decimal inference & compact formatting across asset classes
  assert.equal(inferNewsChartDecimals(hourlyCandles), 3);
  assert.equal(formatNewsChartPrice(154.285, 3), '154.285');
  assert.equal(formatNewsChartPrice(1.08421, 4), '1.0842');
  assert.equal(formatNewsChartPrice(2648.5, 2), '2,648.50');
  assert.equal(formatNewsChartPrice(94250.5, 1), '94,250.5');
  assert.equal(formatNewsChartChangePct(-0.001), '0.00%');
  assert.equal(formatNewsChartChangePct(0.054), '+0.05%');
  assert.equal(formatNewsChartChangePct(-0.082), '-0.08%');

  // Dynamic window label & real time axis ticks
  assert.equal(inferNewsChartWindowLabel(hourlyCandles), '24H');
  const ticks = buildNewsChartTimeTicks(hourlyCandles, 4);
  assert.equal(ticks.length, 4);
  assert.match(ticks[0].label, /^\d{2}:\d{2}$/);
});

test('fetchNewsSymbolCandles does not negative-cache transient HTTP 401/429/500 errors and recovers immediately on retry', async () => {
  clearNewsMarketChartCaches();
  for (const status of [401, 429, 500]) {
    const symbol = `ERR${status}`;
    let calls = 0;
    const first = await fetchNewsSymbolCandles(symbol, undefined, {
      apiRootBaseUrl: 'https://broker.example.com/api/v2',
      fetchImpl: async () => {
        calls += 1;
        return new Response('transient error', { status });
      },
    });
    assert.equal(first, null, `HTTP ${status} should return null`);
    assert.ok(calls >= 1);

    // Immediate retry must NOT be blocked by a 5-minute negative cache.
    let retryCalls = 0;
    const recovered = await fetchNewsSymbolCandles(symbol, undefined, {
      apiRootBaseUrl: 'https://broker.example.com/api/v2',
      fetchImpl: async () => {
        retryCalls += 1;
        return new Response(
          JSON.stringify({
            candles: [
              { time: 1700000000, open: 1.1, high: 1.11, low: 1.09, close: 1.105, volume: 100 },
              { time: 1700003600, open: 1.105, high: 1.12, low: 1.1, close: 1.115, volume: 120 },
            ],
          }),
          { status: 200 },
        );
      },
    });
    assert.equal(retryCalls, 1, `HTTP ${status} must not be negative-cached`);
    assert.ok(recovered, `HTTP ${status} retry must recover real candles`);
    assert.equal(recovered.symbol, symbol);
  }
});
