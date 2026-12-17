// =============================================================================
// FILE: src/features/trade/oneClickDialogTheme.test.ts
//
// Unit and source-contract tests for the custom themed One-Click Trading
// enable and disable confirmation modals. Ensures Light and Dark themes always
// map cleanly to GLight / GDark app tokens, stay concise without decorative
// clutter, and never fall back to un-themed native `Alert.alert`.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { GDark, GLight } from '../../ui/theme/glass.ts';
import { getOneClickDialogPalette } from './oneClickDialogTheme.ts';

test('light theme One-Click dialog palettes cleanly use GLight surfaces and primary action contrast', () => {
  const enableLight = getOneClickDialogPalette(false, 'warning');
  const disableLight = getOneClickDialogPalette(false, 'neutral');

  for (const palette of [enableLight, disableLight]) {
    assert.equal(palette.cardBg, GLight.glass2);
    assert.equal(palette.cardBorder, GLight.border);
    assert.equal(palette.titleColor, GLight.text);
    assert.equal(palette.secondaryBg, '#F1F5F9');
    assert.equal(palette.secondaryText, '#0F172A');
    assert.equal(palette.primaryBg, GLight.trading.buy.primary);
    assert.equal(palette.primaryText, '#FFFFFF');
  }
});

test('dark theme One-Click dialog palettes cleanly use GDark surfaces and crisp light typography', () => {
  const enableDark = getOneClickDialogPalette(true, 'warning');
  const disableDark = getOneClickDialogPalette(true, 'neutral');

  for (const palette of [enableDark, disableDark]) {
    assert.equal(palette.cardBg, GDark.glass2);
    assert.equal(palette.cardBorder, GDark.borderHi);
    assert.equal(palette.titleColor, GDark.text);
    assert.equal(palette.secondaryText, '#F1F5F9');
    assert.equal(palette.primaryBg, GDark.trading.buy.primary);
    assert.equal(palette.primaryText, '#FFFFFF');
  }
});

test('both One-Click dialogs stay concise, themed, and free of native Alert.alert fallback', () => {
  const disclaimerSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/components/OneClickRiskDisclaimerOverlay.tsx'),
    'utf8',
  );
  const disableSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/OneClickDisableModal.tsx'),
    'utf8',
  );

  for (const [label, src] of [
    ['OneClickRiskDisclaimerOverlay', disclaimerSource],
    ['OneClickDisableModal', disableSource],
  ] as const) {
    assert.doesNotMatch(src, /\bAlert\.alert\b/, `${label} must not delegate to un-themed native Alert.alert`);
    assert.doesNotMatch(src, /isNativeAlertPlatform/, `${label} must render the themed modal on Android, iOS, and Web`);
    assert.doesNotMatch(src, /iconBadge|calloutBox|riskEyebrowRow|HIGH RISK|Instant Market Execution/, `${label} must stay compact and concise without decorative clutter`);
    assert.match(src, /getOneClickDialogPalette\(isDark,/, `${label} must derive colors from the shared app theme palette`);
    assert.match(src, /\{\.\.\.OVERLAY_MODAL_PROPS\}/, `${label} must spread OVERLAY_MODAL_PROPS`);
    assert.match(src, /animationType=\{Platform\.OS === 'ios' \? 'none' : 'fade'\}/, `${label} must preserve iOS Fabric modal animationType`);
    assert.match(src, /useSafeAreaInsets\(\)/, `${label} must respect safe-area insets`);
    assert.match(src, /<ScrollView/, `${label} must wrap dialog content in ScrollView for small viewports and Dynamic Type`);
  }

  // Verify existing testIDs remain intact for automation & accessibility.
  assert.match(disclaimerSource, /testID="one-click-risk-disclaimer-overlay"/);
  assert.match(disclaimerSource, /testID="one-click-disclaimer-reject"/);
  assert.match(disclaimerSource, /testID="one-click-disclaimer-accept"/);
  assert.match(disableSource, /testID="one-click-disable-modal"/);
  assert.match(disableSource, /testID="one-click-disable-cancel"/);
  assert.match(disableSource, /testID="one-click-disable-confirm"/);
});
