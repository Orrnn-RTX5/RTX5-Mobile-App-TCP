// =============================================================================
// FILE: src/features/quotes/symbolPropertiesCardShellSource.test.ts
//
// Protects the institutional visual and architectural invariants of the
// Symbol Properties screen (`/quotes/properties`) and shared
// `SymbolSpecificationSurface`:
// - Unified monochrome institutional card shell (#1E1E1E / #FFFFFF, 16px
//   radius, 1px crisp border, zero noisy per-row icon walls or 5-col squeeze)
// - Zero duplicate symbol identity banner on SymbolPropertiesScreen
// - Scroll-to-section anchor navigation with zero per-frame scroll overhead
// - Tap-safe ScrollView contracts and zero trade-execution leakage
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('properties screen and specification surface enforce the unified monochrome institutional design', () => {
  const propertiesScreen = readSource('src/features/quotes/SymbolPropertiesScreen/SymbolPropertiesScreen.tsx');
  const propertiesStyles = readSource('src/features/quotes/SymbolPropertiesScreen/styles.ts');
  const specSurface = readSource('src/features/specification/SymbolSpecificationModal.tsx');

  // 1. Unified palette & monochrome card grammar matching Market Statistics and Quote Details.
  assert.match(propertiesStyles, /const pageBg = isDark \? '#121212' : T\.bg;/);
  assert.match(propertiesStyles, /const panelBg = isDark \? '#1E1E1E' : '#FFFFFF';/);
  assert.match(propertiesStyles, /const cardBorder = isDark \? 'rgba\(148,163,184,0\.16\)' : '#E3E8F0';/);
  assert.match(specSurface, /const panelBg = isDark \? '#1E1E1E' : '#FFFFFF';/);
  assert.match(specSurface, /const cardBorder = isDark \? 'rgba\(148,163,184,0\.16\)' : '#E3E8F0';/);
  assert.match(specSurface, /card:\s*\{[\s\S]*borderRadius: 16,[\s\S]*backgroundColor: panelBg,[\s\S]*borderWidth: 1,[\s\S]*borderColor: cardBorder,/);

  // 2. Zero duplicate identity banner on Properties; masthead, Share action, and scroll-sync are wired cleanly.
  assert.match(propertiesScreen, /showIdentityBanner=\{false\}/);
  assert.match(propertiesScreen, /onJumpToOffset=\{handleJumpToOffset\}/);
  assert.match(propertiesScreen, /onRetry=\{spec\.retry\}/);
  assert.match(propertiesScreen, /Share\.share\(/);
  assert.match(propertiesScreen, /IosGlassSurface/);
  assert.doesNotMatch(propertiesScreen, /onScroll=\{/);
  assert.doesNotMatch(propertiesScreen, /handleTrade|OrderTicket|calculateMarketSentiment/);

  // 3. No legacy Win32 per-row icon boxes, cramped 16% 5-column margin squeeze, or dot access pill.
  assert.doesNotMatch(specSurface, /PropertyMarker|MARKER_ICON_MAP|width: '16%'|StatusPill/);
  assert.doesNotMatch(propertiesScreen, /accessPill|accessDot/);

  // 4. Institutional grouped sections & KPI summary present.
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
