// =============================================================================
// FILE: src/features/quotes/symbolPropertiesCardShellSource.test.ts
//
// Protects the flat MT5-style visual and architectural invariants of the
// Symbol Properties screen (`/quotes/properties`) and `Mt5PropertiesSurface`:
// - Flat edge-to-edge MT5 list using app Light & Dark theme colors (zero boxed
//   cards, zero shadows, zero KPI grid, zero quick-jump pills, zero footnote)
// - Sticky MT5 left-aligned header (`← SYMBOL` + backend description only;
//   zero hardcoded `getMeta` / `resolveSymbolDescription` fallback)
// - All 6 MT5 sections in exact MT5 order: PROPERTIES, SWAP RATES, COMMISSIONS,
//   MARGIN RATE: INITIAL / MAINTENANCE, QUOTES SESSIONS, TRADES SESSIONS
// - Strict blank ('') representation for absent backend fields (zero em-dash spam)
// - Tap-safe ScrollView contracts and zero trade-execution leakage
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('properties screen enforces the flat MT5-style design and strict backend-only values', () => {
  const propertiesScreen = readSource('src/features/quotes/SymbolPropertiesScreen/SymbolPropertiesScreen.tsx');
  const propertiesStyles = readSource('src/features/quotes/SymbolPropertiesScreen/styles.ts');
  const mt5Surface = readSource('src/features/specification/Mt5PropertiesSurface.tsx');
  const specSurface = readSource('src/features/specification/SymbolSpecificationModal.tsx');

  // 1. Uses application Light & Dark canvas colors with zero card boxes or shadows on Properties.
  assert.match(propertiesStyles, /const pageBg = isDark \? '#121212' : T\.bg;/);
  assert.doesNotMatch(propertiesStyles, /shadowColor|shadowOpacity|elevation:|borderRadius:\s*16/);
  assert.doesNotMatch(mt5Surface, /shadowColor|shadowOpacity|elevation:|borderRadius:\s*16/);

  // 2. Sticky MT5 left-aligned header (`← SYMBOL` + backend description only); zero hardcoded localMeta fallback or Share/KPI/footnote clutter.
  assert.match(propertiesScreen, /variant="mt5"/);
  assert.match(propertiesScreen, /<SymbolSpecificationSurface/);
  assert.match(propertiesScreen, /onRetry=\{spec\.retry\}/);
  assert.doesNotMatch(propertiesScreen, /getMeta\(|resolveSymbolDescription|Share\.share\(|footnoteWrap|ExecutiveKpiGrid|handleTrade|OrderTicket|calculateMarketSentiment/);

  // 3. All 6 MT5 sections rendered in exact MT5 order inside Mt5PropertiesSurface.
  const sectionTitles = [
    "t('PROPERTIES')",
    "t('SWAP RATES')",
    "t('COMMISSIONS')",
    "t('MARGIN RATE: INITIAL / MAINTENANCE')",
    "t('QUOTES SESSIONS')",
    "t('TRADES SESSIONS')",
  ];
  let prevIdx = -1;
  for (const title of sectionTitles) {
    const idx = mt5Surface.indexOf(title);
    assert.ok(idx > prevIdx, `Expected ${title} in exact MT5 order inside Mt5PropertiesSurface`);
    prevIdx = idx;
  }
  assert.match(mt5Surface, /<Switch/);
  assert.doesNotMatch(mt5Surface, /'—'|Not provided/);

  // 4. Institutional surface remains intact inside SymbolSpecificationModal.
  assert.match(specSurface, /if \(props\.variant === 'mt5'\)/);
  assert.match(specSurface, /ExecutiveKpiGrid/);
  assert.match(specSurface, /SwapScheduleStrip/);
  assert.match(specSurface, /MarginRatesBlock/);
  assert.match(specSurface, /SessionsCard/);

  // 5. All JSX ScrollViews preserve tap-active persistence across keyboard/scroll gestures.
  for (const source of [propertiesScreen, specSurface]) {
    const scrollViewMatches = source.match(/<ScrollView\s[\s\S]*?>/g) ?? [];
    assert.ok(scrollViewMatches.length >= 1);
    for (const tag of scrollViewMatches) {
      assert.match(tag, /keyboardShouldPersistTaps="always"/);
      assert.match(tag, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
    }
  }
});
