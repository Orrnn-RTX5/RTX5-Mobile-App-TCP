// ============================================================================
// FILE: src/features/settings/helpViewModel.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit and source-contract tests for the Help Center (FAQ) screen and
//   support email link builder. Verifies FAQ categories, search filtering,
//   support mailto metadata, and route wiring inside the Settings stack.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  HELP_CATEGORY_FILTERS,
  HELP_FAQ_ITEMS,
  HELP_HEADER,
  HELP_SUPPORT_EMAIL,
  buildHelpMailto,
  buildHelpSummary,
  filterHelpFaqItems,
  getHelpCategoryCounts,
  selectHelpFaqItems,
} from './helpViewModel';
import { resolveSettingsRowIconTheme } from './SettingsScreen/settingsIconTheme';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Check FAQ metadata, category filtering, keyword search, and summary counts
test('help content is a focused FAQ surface', () => {
  assert.equal(HELP_SUPPORT_EMAIL, 'support@orrnn.com');
  assert.equal(HELP_HEADER.title, 'FAQ');
  assert.equal(HELP_HEADER.label, 'Help Center');
  assert.deepEqual(HELP_CATEGORY_FILTERS, ['All', 'Account', 'Trading', 'Charts', 'Safety']);
  assert.ok(HELP_FAQ_ITEMS.length >= 40);
  assert.equal(new Set(HELP_FAQ_ITEMS.map((item) => item.id)).size, HELP_FAQ_ITEMS.length, 'FAQ ids must be unique');
  assert.ok(HELP_FAQ_ITEMS.every((item) => item.question.length > 0));
  assert.ok(HELP_FAQ_ITEMS.every((item) => item.answer.length > 0));
  assert.ok(
    HELP_FAQ_ITEMS.every((item) => !/metatrader|\bmt[45]\b/i.test(`${item.question} ${item.answer}`)),
    'FAQ copy must stay strictly RTX5-specific',
  );
  const faqCategories = HELP_CATEGORY_FILTERS.filter((category) => category !== 'All');
  assert.ok(HELP_FAQ_ITEMS.every((item) => faqCategories.includes(item.category)));
  for (const category of faqCategories) {
    assert.ok(filterHelpFaqItems(undefined, category).length >= 10, `expected >= 10 FAQs in ${category}`);
  }

  const tradingFaqs = filterHelpFaqItems(undefined, 'Trading');
  assert.ok(tradingFaqs.length > 0);
  assert.ok(tradingFaqs.every((item) => item.category === 'Trading'));

  const categoryCounts = getHelpCategoryCounts();
  assert.equal(categoryCounts.All, HELP_FAQ_ITEMS.length);
  assert.equal(categoryCounts.Trading, tradingFaqs.length);

  const searchedFaqs = selectHelpFaqItems({ category: 'All', query: 'one-click' });
  assert.deepEqual(searchedFaqs.map((item) => item.id), ['one-click']);

  const categorySearch = selectHelpFaqItems({ category: 'Safety', query: 'password' });
  assert.deepEqual(categorySearch.map((item) => item.id), ['private-details']);

  const summary = buildHelpSummary();
  assert.equal(summary.faqCount, HELP_FAQ_ITEMS.length);
  assert.equal(summary.categoryCount, HELP_CATEGORY_FILTERS.length - 1);

  const vectorIconsSource = readSource('src/features/settings/SettingsScreen/SettingsVectorIcons.tsx');
  const fallback = { bg: '#000000', border: '#000000', glyph: '#000000' };
  for (const item of HELP_FAQ_ITEMS) {
    assert.match(vectorIconsSource, new RegExp(`case '${item.icon}':`), `missing bespoke vector glyph for ${item.icon}`);
    for (const mode of ['dark', 'light'] as const) {
      assert.notEqual(
        resolveSettingsRowIconTheme(item.icon, mode, fallback),
        fallback,
        `missing satin icon theme for ${item.icon} in ${mode}`,
      );
    }
  }
});

// Check that generated support mailto links prefill app name, version, platform, and account template lines
test('support email mailto helper keeps app context for the settings support row', () => {
  const mailto = buildHelpMailto({
    appName: 'RTX5',
    appVersion: '1.0.0',
    platform: 'ios',
  });

  const decoded = decodeURIComponent(mailto);

  assert.match(mailto, /^mailto:support@orrnn\.com\?/);
  assert.match(decoded, /subject=RTX5 help request/);
  assert.match(decoded, /App: RTX5/);
  assert.match(decoded, /Version: 1.0.0/);
  assert.match(decoded, /Platform: ios/);
  assert.match(decoded, /Account login:/);
  assert.match(decoded, /Broker server:/);
});

// Verify the Help screen route, sidebar menu wiring, FAQ search UI, and removal of legacy email/back controls
test('help screen and route are wired as a real settings destination', () => {
  const screenSource = readSource('src/features/settings/HelpScreen.tsx');
  const routeSource = readSource('app/settings/help.tsx');
  const layoutSource = readSource('app/_layout.tsx');
  const legalLinksSource = readSource('src/config/legalLinks.ts');

  assert.match(legalLinksSource, /supportEmail: 'support@orrnn\.com'/);
  assert.match(legalLinksSource, /getConfiguredSupportEmail/);
  assert.match(routeSource, /import \{ HelpScreen \} from '\.\.\/\.\.\/src\/features\/settings\/HelpScreen'/);
  assert.match(routeSource, /return <HelpScreen \/>/);
  assert.doesNotMatch(routeSource, /DeferredRouteModule|SettingsRouteLaunchPreview|loadHelpScreenRoute/);
  assert.match(layoutSource, /<Stack\.Screen name='settings\/help'/);
  assert.match(screenSource, /HELP_CATEGORY_FILTERS/);
  assert.match(screenSource, /getHelpCategoryCounts/);
  assert.match(screenSource, /selectHelpFaqItems/);
  assert.match(screenSource, /placeholder=\{t\('Search FAQ'\)\}/);
  assert.match(screenSource, /latencyLabel="help\.search\.clear"/);
  assert.match(screenSource, /categoryCounts\[category\]/);
  assert.match(screenSource, /expandedFaqIds/);
  assert.match(screenSource, /expandedFaqIds\.includes\(item\.id\)/);
  assert.match(screenSource, /testID="help-category-filter-button"/);
  assert.match(screenSource, /testID="help-category-dropdown"/);
  assert.match(screenSource, /latencyLabel="help\.filter\.toggle"/);
  assert.doesNotMatch(screenSource, /<HelpQuestionForm/);
  assert.doesNotMatch(screenSource, /latencyLabel="help\.question\.open"/);
  assert.doesNotMatch(screenSource, /filterRail/);
  assert.match(screenSource, /latencyLabel=\{`help\.faq\.\$\{item\.id\}`\}/);
  assert.match(screenSource, /openSidebarDrawerImmediately\(\)/);
  assert.match(screenSource, /scheduleAfterSidebarOpenVisual\(hideActionSheet\)/);
  assert.match(screenSource, /latencyLabel="help\.menu"/);
  assert.match(screenSource, /<AppMenuIcon color=\{menuIconColor\}/);
  assert.match(screenSource, /accessibilityState=\{\{ expanded \}\}/);
  assert.doesNotMatch(screenSource, /<SidebarDrawer \/>/);
  // Settings-stack navigation renders the shared back button when opened from Settings,
  // while direct sidebar/drawer navigation renders the menu trigger; legacy arrow-back/safeRouterBack remain removed.
  assert.match(screenSource, /const showIosSettingsBack = \(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\) && routeParams\.from === 'settings'/);
  assert.match(screenSource, /\{showIosSettingsBack \? \(\s*<IosSettingsStackBackButton[\s\S]*latencyLabel="help\.back"[\s\S]*\) : \(\s*<FastPressable[\s\S]*latencyLabel="help\.menu"/);
  assert.doesNotMatch(screenSource, /name="arrow-back"/);
  assert.doesNotMatch(screenSource, /safeRouterBack/);
  assert.doesNotMatch(screenSource, /getConfiguredSupportEmail\(\)/);
  assert.doesNotMatch(screenSource, /buildHelpMailto\(\{/);
  assert.doesNotMatch(screenSource, /Linking\.openURL/);
  assert.doesNotMatch(screenSource, /latencyLabel="help\.email"/);
  assert.doesNotMatch(screenSource, /FAQ & Documentation|FAQs & Documentation|Documentation/);
  assert.match(screenSource, /keyboardShouldPersistTaps="always"/);
  assert.match(screenSource, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);

  // Cleaned-up Help chrome: no SUPPORT badge, no topic-count pill, no clunky summary card box,
  // compact top-right dropdown width, no expanded card highlight border, and no left accent bar on answers.
  const stylesSource = readSource('src/features/settings/HelpScreen.styles.ts');
  assert.doesNotMatch(screenSource, /headerBadge/);
  assert.doesNotMatch(screenSource, /t\('SUPPORT'\)/);
  assert.doesNotMatch(screenSource, /summaryStatPill/);
  assert.doesNotMatch(screenSource, /t\('Topics'\)/);
  assert.doesNotMatch(screenSource, /summaryPanel/);
  assert.doesNotMatch(screenSource, /heroHeader|HELP_HEADER/);
  assert.doesNotMatch(stylesSource, /headerBadge/);
  assert.doesNotMatch(stylesSource, /summaryStatPill/);
  assert.doesNotMatch(stylesSource, /summaryPanel/);
  assert.doesNotMatch(stylesSource, /heroHeader|heroTitle|heroSubtitle/);
  assert.match(stylesSource, /dropdownMenu:\s*\{[^}]*width:\s*136/);
  assert.doesNotMatch(stylesSource, /faqRowExpanded/);
  assert.doesNotMatch(screenSource, /faqRowExpanded/);
  assert.doesNotMatch(stylesSource, /borderLeftWidth/);
  assert.doesNotMatch(stylesSource, /borderLeftColor/);
  assert.doesNotMatch(stylesSource, /answerPanel:\s*\{[^}]*backgroundColor/);
  assert.match(stylesSource, /answerPanel:\s*\{[^}]*borderTopWidth:\s*StyleSheet\.hairlineWidth/);
});
