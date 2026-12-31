// =============================================================================
// FILE: quotesDarkPaletteSource.test.ts
//
// What this test file protects:
// The dark-mode colors of the Quotes screen: the approved background and card colors, and borders
// and placeholder text bright enough to see.
//
// How it checks: it reads the Quotes screen source as text and checks that the color constants
// have these exact values and are used for the search box, the action buttons and the placeholder
// text.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Dark background and card colors stay as approved; search box and button borders and the search
// placeholder use the stronger-contrast colors.
test('quotes dark palette keeps approved surfaces and improves interactive contrast', () => {
  const source = readSource('src/features/quotes/QuotesScreen.tsx');

  assert.match(source, /const QUOTES_DARK_BACKGROUND = '#121212'/);
  assert.match(source, /const QUOTES_DARK_SURFACE = '#1E1E1E'/);
  assert.match(
    source,
    /const QUOTES_THEME_ROTATION_DARK:[\s\S]*?fullscreenBackground:\s*QUOTES_DARK_BACKGROUND,\s*cardBackground:\s*QUOTES_DARK_SURFACE/,
  );
  assert.match(
    source,
    /const QUOTES_THEME_ROTATION_LIGHT:[\s\S]*?fullscreenBackground:\s*'#FFFFFF',\s*cardBackground:\s*'#FFFFFF'/,
  );
  assert.match(source, /const QUOTES_DARK_INTERACTIVE_BORDER = 'rgba\(255,255,255,0\.20\)'/);
  assert.match(source, /const QUOTES_DARK_PLACEHOLDER_TEXT = 'rgba\(235,235,245,0\.52\)'/);
  assert.match(source, /searchBorder: QUOTES_DARK_INTERACTIVE_BORDER/);
  assert.match(source, /searchPlaceholder: QUOTES_DARK_PLACEHOLDER_TEXT/);
  assert.match(source, /actionBorder: QUOTES_DARK_INTERACTIVE_BORDER/);
  assert.match(source, /placeholderTextColor=\{isDark \? QUOTES_DARK_PLACEHOLDER_TEXT : '#B8B8B8'\}/);
});

test('trade and history screens use #121212 dark canvas with #1E1E1E cards and #FFFFFF light canvas', () => {
  const tradeStyles = readSource('src/features/trade/TradeScreen/styles.ts');
  const historySource = readSource('src/features/history/HistoryScreen.tsx');

  assert.match(tradeStyles, /const SETTINGS_DARK_BACKGROUND = '#121212';/);
  assert.match(tradeStyles, /const SETTINGS_DARK_CARD_BACKGROUND = '#1E1E1E';/);
  assert.match(tradeStyles, /const screenBg = isDark \? SETTINGS_DARK_BACKGROUND : '#FFFFFF';/);

  assert.match(historySource, /const DARK_HISTORY_SCREEN_STYLE = \{ backgroundColor: '#121212' \} as const;/);
  assert.match(historySource, /const LIGHT_HISTORY_SCREEN_STYLE = \{ backgroundColor: '#FFFFFF' \} as const;/);
  assert.match(historySource, /<Screen noBottomInset style=\{isDark \? DARK_HISTORY_SCREEN_STYLE : LIGHT_HISTORY_SCREEN_STYLE\}>/);
  assert.match(historySource, /const screenBg = isDark \? '#121212' : '#FFFFFF';/);
});

test('bottom menubar uses #121212 dark canvas and #FFFFFF light surface on Android and iOS', () => {
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const glassTokens = readSource('src/ui/theme/glass.ts');
  const iosNativeTabs = readSource('src/ui/navigation/IosNativeLiquidGlassTabs.tsx');
  const iosGlassBar = readSource('src/ui/navigation/IosLiquidGlassTabBar.tsx');

  assert.match(glassTokens, /bg:\s*'#121212'/);
  assert.match(tabsLayout, /const tabBarBackgroundColor = isDark \? T\.bg : '#FFFFFF';/);
  assert.match(tabsLayout, /backgroundColor:\s*tabBarBackgroundColor,/);
  assert.match(tabsLayout, /containerBg=\{tabBarBackgroundColor\}/);
  assert.match(iosNativeTabs, /isDark \? 'rgba\(18, 18, 18, 0\.92\)' : 'rgba\(255, 255, 255, 0\.92\)'/);
  assert.match(iosGlassBar, /reducedTransparencyBg:\s*'rgba\(18, 18, 18, 0\.94\)'/);
  assert.match(iosGlassBar, /reducedTransparencyBg:\s*'rgba\(255, 255, 255, 0\.96\)'/);
});
