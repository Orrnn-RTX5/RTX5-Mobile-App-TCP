// =============================================================================
// FILE: src/features/auth/brokerLoginPaddingAndDropdown.test.ts
//
// WHAT THIS FILE TESTS (in simple words):
//   Regression tests for the broker-branded Login screen spacing/padding and
//   lag-free server dropdown animation across Android and iOS:
//   1. `brokerAccountStyles.ts` preserves generous outer, card, header, and
//      field padding plus pressed feedback in both Light and Dark themes.
//   2. `GuestFlowHost.tsx`, `BrokerDetailScreen.tsx`, and `DemoAccountScreen.tsx`
//      use smooth `mt5Slide` (`fast`) server picker sheets with O(1) label
//      indexing, deferred offscreen virtualization, full-height keyboard lock,
//      and idle post-first-paint pre-warming.
//   3. `ActionSheet.tsx` parks cold-mounted `mt5Slide` sheets offscreen on
//      legacy Android and avoids Frame-0 instant-open flashes on iOS.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('brokerAccountStyles maintains clean outer, card, header, and input padding', () => {
  const stylesSource = readSource('src/features/auth/brokerAccountStyles.ts');
  const loginSource = readSource('src/features/auth/LoginAccountScreen.tsx');

  // Outer scroll gutter and top/bottom rhythm.
  assert.match(stylesSource, /scrollContent:\s*\{[\s\S]*?paddingHorizontal:\s*20,[\s\S]*?paddingTop:\s*6,[\s\S]*?paddingBottom:\s*36,/);
  assert.match(stylesSource, /header:\s*\{[\s\S]*?paddingTop:\s*safeTop \+ 8,[\s\S]*?paddingBottom:\s*12,/);

  // Card breathing room and spacing between broker summary, demo card, and login card.
  assert.match(stylesSource, /brokerSummaryCard:\s*\{[\s\S]*?marginTop:\s*4,[\s\S]*?marginBottom:\s*12,[\s\S]*?paddingHorizontal:\s*16,[\s\S]*?paddingVertical:\s*14,[\s\S]*?borderRadius:\s*16,/);
  assert.match(stylesSource, /optionPanel:\s*\{[\s\S]*?marginBottom:\s*12,[\s\S]*?borderRadius:\s*16,/);
  assert.match(stylesSource, /optionCommand:\s*\{[\s\S]*?minHeight:\s*64,[\s\S]*?paddingHorizontal:\s*16,[\s\S]*?paddingVertical:\s*12,/);
  assert.match(stylesSource, /loginPanel:\s*\{[\s\S]*?paddingHorizontal:\s*18,[\s\S]*?paddingVertical:\s*18,[\s\S]*?borderRadius:\s*16,/);

  // Header-to-field, field-to-field, input shell, and submit CTA spacing.
  assert.match(stylesSource, /panelHeader:\s*\{[\s\S]*?gap:\s*4,[\s\S]*?marginBottom:\s*16,/);
  assert.match(stylesSource, /fieldGroup:\s*\{[\s\S]*?gap:\s*14,/);
  assert.match(stylesSource, /fieldBlock:\s*\{[\s\S]*?gap:\s*6,/);
  assert.match(stylesSource, /inputShell:\s*\{[\s\S]*?minHeight:\s*48,[\s\S]*?paddingHorizontal:\s*14,[\s\S]*?borderRadius:\s*12,/);
  assert.match(stylesSource, /inputShellPressed:\s*\{/);
  assert.match(stylesSource, /formMetaRow:\s*\{[\s\S]*?marginTop:\s*14,[\s\S]*?marginBottom:\s*16,/);
  assert.match(stylesSource, /loginBtn:\s*\{[\s\S]*?minHeight:\s*50,[\s\S]*?borderRadius:\s*14,/);

  // Broker Server selector provides instant zero-delay tactile pressed feedback.
  assert.match(
    loginSource,
    /styles\.inputShell, pressed && styles\.inputShellPressed[\s\S]*accessibilityLabel=\{t\('Select broker'\)\}[\s\S]*unstable_pressDelay=\{0\}[\s\S]*onPress=\{props\.onChangeBroker\}/,
  );
});

test('GuestFlowHost Server dropdown uses O(1) label lookup, idle pre-warm, and smooth mt5Slide motion', () => {
  const hostSource = readSource('src/features/auth/GuestFlowHost.tsx');

  // O(N) Map built once per directory payload instead of O(N^2) rows.find(...) inside servers.map(...).
  assert.match(hostSource, /const brokerServerLabelByKey = useMemo\(\(\) => \{/);
  assert.match(hostSource, /brokerServerLabelByKey\.get\(`\$\{server\.broker_id\}\|\$\{server\.server_url\}`\)/);
  assert.doesNotMatch(hostSource, /rows\.find\(row => row\.brokerId === server\.broker_id/);

  // Pre-warmed after Login modal paints so tapping Server keeps the memoized actions reference stable.
  assert.match(hostSource, /const BROKER_PICKER_PREWARM_DELAY_MS = 160/);
  assert.match(hostSource, /const brokerPickerActionsReady = brokerPickerVisible \|\| brokerPickerPrewarmed;/);

  // Smooth UI-thread / native-driver slide-up with virtualized rows and full-height keyboard stability.
  assert.match(
    hostSource,
    /<ActionSheet visible=\{brokerPickerVisible\} onClose=\{closeBrokerPicker\}[\s\S]*presentation="mt5Plain"[\s\S]*deferOffscreenActions[\s\S]*maximumVisibleActionRows=\{12\}[\s\S]*keepFullHeightOnKeyboard[\s\S]*instantOpen[\s\S]*entryMotion="mt5Slide"[\s\S]*mt5SlideMotionProfile="fast"[\s\S]*immediateHostHideOnClose[\s\S]*runActionAfterClose=\{false\}/,
  );
  assert.doesNotMatch(hostSource, /entryMotion="instant"/);
});

test('BrokerDetailScreen and DemoAccountScreen server dropdowns use smooth virtualized mt5Slide sheets', () => {
  const brokerDetailSource = readSource('src/features/settings/BrokerDetailScreen.tsx');
  const demoSource = readSource('src/features/auth/DemoAccountScreen.tsx');

  // BrokerDetailScreen forwards all smooth slide + virtualization props and idle pre-warms after first paint.
  assert.match(brokerDetailSource, /const \[serverSheetPrewarmed, setServerSheetPrewarmed\] = useState\(false\)/);
  assert.match(
    brokerDetailSource,
    /showBrokerDetailActionSheet\(\{[\s\S]*title: t\('Choose server'\)[\s\S]*presentation: 'mt5Plain'[\s\S]*deferOffscreenActions: true[\s\S]*maximumVisibleActionRows: 12[\s\S]*keepFullHeightOnKeyboard: true[\s\S]*entryMotion: 'mt5Slide'[\s\S]*mt5SlideMotionProfile: 'fast'[\s\S]*immediateHostHideOnClose: true[\s\S]*runActionAfterClose: false/,
  );
  assert.match(
    brokerDetailSource,
    /<ActionSheet[\s\S]*deferOffscreenActions=\{activeSheet\.deferOffscreenActions\}[\s\S]*maximumVisibleActionRows=\{activeSheet\.maximumVisibleActionRows\}[\s\S]*keepFullHeightOnKeyboard=\{activeSheet\.keepFullHeightOnKeyboard\}[\s\S]*entryMotion=\{activeSheet\.entryMotion\}[\s\S]*mt5SlideMotionProfile=\{activeSheet\.mt5SlideMotionProfile\}[\s\S]*immediateHostHideOnClose=\{activeSheet\.immediateHostHideOnClose\}/,
  );

  // DemoAccountScreen origin broker picker uses the same smooth virtualized mt5Slide contract.
  assert.match(
    demoSource,
    /<ActionSheet visible=\{brokerPickerOpen\}[\s\S]*title=\{t\('Select broker'\)\}[\s\S]*presentation="mt5Plain"[\s\S]*detent="large"[\s\S]*deferOffscreenActions[\s\S]*maximumVisibleActionRows=\{12\}[\s\S]*keepFullHeightOnKeyboard[\s\S]*instantOpen[\s\S]*entryMotion="mt5Slide"[\s\S]*mt5SlideMotionProfile="fast"[\s\S]*immediateHostHideOnClose[\s\S]*runActionAfterClose=\{false\}/,
  );
});

test('ActionSheet initializes cold-mounted mt5Slide offscreen and avoids iOS Frame-0 instant flashes', () => {
  const actionSheetSource = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');

  assert.match(
    actionSheetSource,
    /const initialIsInstantVisible =\s*visible && initialEntryMotion === 'instant' && Platform\.OS !== 'ios';/,
  );
  assert.match(
    actionSheetSource,
    /const initialSheetTranslateY = initialIsInstantVisible\s*\?\s*0\s*:\s*initialEntryMotion === 'mt5Slide'\s*\?\s*Math\.max\(160, initialMeasuredHeight\)/,
  );
});
