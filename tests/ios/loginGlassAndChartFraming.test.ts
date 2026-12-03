// =============================================================================
// FILE: tests/ios/loginGlassAndChartFraming.test.ts
//
// WHAT THIS FILE TESTS:
//   1. iOS login speed optimizations across broker directory lookup, SecureStore
//      legacy-key absent caching, TCP bridge pre-warming, deferred keyboard
//      dismissal, and native Go clientcore no-op broker switch protection.
//   2. Chart Preferences iOS Liquid Glass switch interactivity on every toggle
//      row (matching Settings -> One-Click Trading) while keeping Android row
//      press behavior intact.
//   3. Chart viewport framing (Image 2 geometry) across all symbols (XAUUSD,
//      EURUSD, USDJPY, BTCUSD), all timeframes, uptrends & downtrends, proving
//      candles sit cleanly between the top OHLC header and bottom 13% volume
//      histogram with zero overlap and zero dead half-screen void.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function extractSlice(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `Start marker not found: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `End marker not found: ${endMarker}`);
  return source.slice(start, end);
}

// Exact Lightweight Charts v5 priceToCoordinate vertical pixel math
// (verified directly from src/features/chart/rendering/lightweightChartsBundle.ts Xo()).
function lwcPriceToY(
  price: number,
  range: { from: number; to: number },
  margins: { top: number; bottom: number },
  height: number,
): number {
  const bottomPx = height * margins.bottom;
  const topPx = height * margins.top;
  const internalHeight = height - topPx - bottomPx;
  const pxPerUnit = (internalHeight - 1) / (range.to - range.from);
  const coordFromBottom = bottomPx + pxPerUnit * (price - range.from);
  return height - 1 - coordFromBottom;
}

test('iOS login speed: broker directory lookup never blocks on cold SuperAdmin logos', async () => {
  const { createBrokerDirectoryReadCache } = await import('../../src/api/brokerDirectoryReadCache');
  let nowMs = 1000;
  const cache = createBrokerDirectoryReadCache<string>(30_000, () => nowMs);

  assert.equal(cache.peek('origin-a'), null);
  await cache.read('origin-a', async () => 'warm-logos');
  assert.equal(cache.peek('origin-a'), 'warm-logos');

  nowMs += 31_000;
  assert.equal(cache.peek('origin-a'), null);

  const brokerSource = readSource('src/api/broker.ts');
  const lookupBlock = extractSlice(
    brokerSource,
    'export async function getBrokerDirectoryForBroker(',
    '/** Returns every validated selectable server',
  );
  assert.match(lookupBlock, /additionalBrokerDirectoryReadCache\.peek\(ADDITIONAL_BROKER_DIRECTORY_BASE_URL\)/);
  assert.doesNotMatch(
    lookupBlock.slice(0, lookupBlock.indexOf('// Only query the secondary directory')),
    /await additionalBrokerDirectoryReadCache\.read/,
  );
});

test('iOS login speed: SecureStore caches absent keys and login screens pre-warm bridge + defer keyboard dismiss', () => {
  const secureStorage = readSource('src/utils/secureStorage.ts');
  assert.match(secureStorage, /const knownAbsentSecureKeys = new Set<string>\(\)/);
  assert.match(secureStorage, /if \(knownAbsentSecureKeys\.has\(key\)\) \{\s*return;\s*\}/);
  assert.match(secureStorage, /knownAbsentSecureKeys\.delete\(key\)/);

  const guestHost = readSource('src/features/auth/GuestFlowHost.tsx');
  assert.match(guestHost, /scheduleGuestAuthKeyboardDismiss/);
  assert.match(guestHost, /const authRequestPromise = authenticateGuest\([\s\S]*scheduleGuestAuthKeyboardDismiss\(\)/);
  assert.match(guestHost, /clearLegacyAuthSessionCredentials\(\)/);

  const loginScreen = readSource('app/login.tsx');
  assert.match(loginScreen, /void switchTcpBroker\(\{/);
  assert.match(loginScreen, /clearLegacyAuthSessionCredentials\(\)/);

  const brokerDetail = readSource('src/features/settings/BrokerDetailScreen.tsx');
  assert.match(brokerDetail, /void switchTcpBroker\(\{/);
  assert.match(brokerDetail, /clearLegacyAuthSessionCredentials\(\)/);

  const goClient = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  const switchBlock = extractSlice(
    goClient,
    'func (c *DesktopClient) switchBrokerTarget(',
    'func (c *DesktopClient) persistClientConfig(',
  );
  assert.match(switchBlock, /alreadyOnTarget := c\.activeMux != nil/);
  assert.match(switchBlock, /if alreadyOnTarget \{[\s\S]*c\.mu\.Unlock\(\)\s*return\s*\}/);
});

test('Chart Preferences uses directly interactive native iOS Switch for Liquid Glass toggle effect on every row', () => {
  const settingsSource = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const toggleRow = extractSlice(settingsSource, 'function ToggleRow(', 'function PreferenceToggleRow(');
  const prefRow = extractSlice(settingsSource, 'function PreferenceToggleRow(', 'function ActionPreferenceRow(');

  for (const [name, block] of [
    ['ToggleRow', toggleRow],
    ['PreferenceToggleRow', prefRow],
  ] as const) {
    assert.match(block, /if \(Platform\.OS === 'ios'\)/, `${name} must branch for native iOS Switch`);
    const androidReturnIdx = block.search(/\r?\n\s*return \(\r?\n\s*\/\/ The whole row/);
    assert.ok(androidReturnIdx > 0, `${name} Android return branch not found`);
    const iosBranch = block.slice(block.indexOf("if (Platform.OS === 'ios')"), androidReturnIdx);
    assert.match(iosBranch, /<Switch[\s\S]*value=\{enabled\}[\s\S]*onValueChange=\{onValueChange\}/, `${name} iOS branch must render interactive Switch`);
    assert.doesNotMatch(iosBranch, /pointerEvents="none"/, `${name} iOS Switch must NOT block touches so iOS Liquid Glass renders`);
    assert.match(iosBranch, /activeThumbColor: accentColor/, `${name} iOS Switch must match Settings One-Click switch props`);
    assert.match(block, /pointerEvents="none"/, `${name} Android branch must keep row-owned toggle`);
  }
});

test('Chart viewport framing centers candles cleanly above volume bars across all symbols and trend directions', async () => {
  const { CH_HTML } = await import('../../src/features/chart/rendering/ChartWebViewHtml');

  const marginsBlock = extractSlice(
    CH_HTML,
    'function resolvePrimaryPriceScaleMargins(',
    'function setPrimaryPriceScaleMargins(',
  );
  const capBlock = extractSlice(
    CH_HTML,
    'var DEFAULT_MAX_RIGHT_PRICE_SCALE_LABEL_GAP =',
    'function resolveMarketAnchoredVisiblePriceRange(',
  );

  const H = 600;
  const VOLUME_TOP_Y = H * 0.87; // volumeSeries scaleMargins: { top: 0.87, bottom: 0 }

  const scenarios = [
    {
      name: 'XAUUSD M1 (Image 1 live near top of candles)',
      from: 3563.10,
      to: 3570.60,
      live: 3569.84,
      hasVolume: true,
    },
    {
      name: 'XAUUSD M1 (Image 2 mid-range)',
      from: 3562.22,
      to: 3571.60,
      live: 3568.21,
      hasVolume: true,
    },
    {
      name: 'XAUUSD H1 strong downtrend (live near low)',
      from: 3520.00,
      to: 3572.00,
      live: 3521.40,
      hasVolume: true,
    },
    {
      name: 'EURUSD M5 uptrend (live at top)',
      from: 1.08010,
      to: 1.08590,
      live: 1.08580,
      hasVolume: true,
    },
    {
      name: 'USDJPY H4 downtrend (live at bottom)',
      from: 152.10,
      to: 155.80,
      live: 152.20,
      hasVolume: true,
    },
    {
      name: 'BTCUSD D1 high-priced instrument (live near top)',
      from: 55400,
      to: 56100,
      live: 56050,
      hasVolume: true,
    },
    {
      name: 'XAUUSD M15 with volume hidden',
      from: 3550.00,
      to: 3565.00,
      live: 3564.20,
      hasVolume: false,
    },
  ];

  for (const s of scenarios) {
    const sandbox: Record<string, any> = {
      RIGHT_PRICE_SCALE_FALLBACK_LABEL_HEIGHT: 18,
      lastLivePrice: s.live,
      lastRawSeriesData: [{ close: s.live, low: s.from, high: s.to }],
      shouldUseMoveBarsPane: () => s.hasVolume,
      normalizePriceRange: (r: any) => (r && r.to > r.from ? { from: r.from, to: r.to } : null),
      isValidPriceRange: (r: any) => Boolean(r && Number.isFinite(r.from) && Number.isFinite(r.to) && r.to > r.from),
      getPriceRangeSpan: (r: any) => r.to - r.from,
      resolveFallbackPlotMetrics: () => ({ plotHeight: H, paneHeight: H }),
      resolveRightPriceScaleFallbackLabelCount: () => 23,
      getRightPriceScaleApi: () => ({ options: () => ({ scaleMargins: sandbox.resolvePrimaryPriceScaleMargins(s.hasVolume) }) }),
      getVisibleBackendCandleBars: () => [{ close: s.live, low: s.from, high: s.to }],
      getBarPriceCenter: (b: any) => b.close,
      isMarketPriceNearRange: () => true,
      getMarketPriceBadgeValues: () => [s.live],
      resolvePriceRangeFromBars: () => ({ from: s.from, to: s.to }),
      resolveVisibleCandleDataPriceRange: () => ({ from: s.from, to: s.to }),
    };

    runInNewContext(marginsBlock + '\n' + capBlock, sandbox);
    const margins = sandbox.resolvePrimaryPriceScaleMargins(s.hasVolume);
    const range = sandbox.capDefaultPriceRangeToMaxLabelGap({ from: s.from, to: s.to });

    assert.ok(range.from <= s.from + 1e-9, `${s.name}: visible range must contain lowest candle wick`);
    assert.ok(range.to >= s.to - 1e-9, `${s.name}: visible range must contain highest candle wick`);

    const highestWickY = lwcPriceToY(s.to, range, margins, H);
    const lowestWickY = lwcPriceToY(s.from, range, margins, H);

    // Top wick clears OHLC header (>= 13% from top) and never leaves huge empty dead sky (<= 22% from top).
    assert.ok(highestWickY >= H * 0.13, `${s.name}: highest wick (${highestWickY.toFixed(1)}px) must clear top OHLC header`);
    assert.ok(highestWickY <= H * 0.22, `${s.name}: highest wick (${highestWickY.toFixed(1)}px) must not leave massive dead space at top`);

    if (s.hasVolume) {
      // Lowest candle wick must float cleanly ABOVE the bottom 13% volume histogram with >= 8% gap (zero overlap).
      assert.ok(
        lowestWickY <= VOLUME_TOP_Y - H * 0.08,
        `${s.name}: lowest wick (${lowestWickY.toFixed(1)}px) overlapped/crowded volume top (${VOLUME_TOP_Y.toFixed(1)}px)`,
      );
    } else {
      assert.ok(lowestWickY <= H * 0.90, `${s.name}: lowest wick must clear bottom time axis`);
    }

    // Verify anti-jitter cache holds on small live tick, and updates on breakout below cached low.
    sandbox.lastLivePrice = s.from + (s.to - s.from) * 0.5;
    const steadyRange = sandbox.capDefaultPriceRangeToMaxLabelGap({ from: s.from, to: s.to });
    assert.equal(steadyRange.from, range.from, `${s.name}: small live ticks must not jitter vertical range (from)`);
    assert.equal(steadyRange.to, range.to, `${s.name}: small live ticks must not jitter vertical range (to)`);

    const breakoutLow = s.from - (s.to - s.from) * 0.25;
    sandbox.lastLivePrice = breakoutLow;
    sandbox.resolveVisibleCandleDataPriceRange = () => ({ from: breakoutLow, to: s.to });
    const breakoutRange = sandbox.capDefaultPriceRangeToMaxLabelGap({ from: breakoutLow, to: s.to });
    assert.ok(breakoutRange.from <= breakoutLow + 1e-9, `${s.name}: downward breakout must expand range so candles never drop into volume`);
  }
});
