// ============================================================================
// FILE: src/features/settings/registerKeyboardAvoidanceSource.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Source-contract tests for the Demo Account registration form. Protects
//   scrolling focused lower fields above the keyboard, optional last name and
//   country-code phone formatting, broker route preflighting, consistent
//   compact header layout with the launch preview, and searchable sheet sizing.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify lower registration inputs measure their Y position and scroll above the keyboard on focus
test('register demo form scrolls the focused lower fields above the keyboard', () => {
  const source = readSource('app/register.tsx');

  assert.match(source, /type RegisterFieldKey =/);
  assert.match(source, /const REGISTER_FIELD_SCROLL_OFFSET_Y = Platform\.OS === 'android' \? 232 : 176/);
  assert.match(source, /const REGISTER_FIELD_FOCUS_DELAY_MS = Platform\.OS === 'android' \? 260 : 80/);
  assert.match(source, /const REGISTER_KEYBOARD_BOTTOM_PADDING = Platform\.OS === 'android' \? 220 : 120/);
  assert.match(source, /const scrollViewRef = React\.useRef<React\.ElementRef<typeof ScrollView> \| null>\(null\)/);
  assert.match(source, /const fieldYPositionsRef = React\.useRef<Partial<Record<RegisterFieldKey, number>>>\(\{\}\)/);
  assert.match(source, /const fieldFocusTimerRef = React\.useRef<ReturnType<typeof setTimeout> \| null>\(null\)/);
  assert.match(source, /behavior=\{Platform\.OS === 'ios' \? 'padding' : 'height'\}/);
  assert.match(source, /ref=\{scrollViewRef\}/);
  assert.match(source, /keyboardDismissMode=\{Platform\.OS === 'ios' \? 'interactive' : 'on-drag'\}/);
  assert.match(source, /paddingBottom: REGISTER_KEYBOARD_BOTTOM_PADDING/);
  assert.match(source, /scrollViewRef\.current\?\.scrollTo\(\{\s*y: Math\.max\(0, fieldY - REGISTER_FIELD_SCROLL_OFFSET_Y\),\s*animated: true,\s*\}\)/);
  assert.match(source, /fieldFocusTimerRef\.current = setTimeout\(\(\) => \{\s*scrollFieldAboveKeyboard\(field\);\s*\}, REGISTER_FIELD_FOCUS_DELAY_MS\)/);

  for (const field of [
    'phone',
    'password',
    'initialBalance',
  ]) {
    assert.match(
      source,
      new RegExp(
        `<View style=\\{styles\\.inputRow\\} onLayout=\\{handleFieldLayout\\('${field}'\\)\\}>[\\s\\S]*onFocus=\\{\\(\\) => handleFieldFocus\\('${field}'\\)\\}`,
      ),
    );
  }

  assert.doesNotMatch(source, /investorPassword|handleOpenCountryPicker|handleOpenOriginBrokerPicker/);
});

// Verify registration keeps last name optional and prepends the chosen country dial code to the phone number
test('register demo form keeps last name optional and formats phone with selected dial code', () => {
  const source = readSource('app/register.tsx');

  assert.match(source, /type DemoCountryCode = \(typeof DEMO_COUNTRY_OPTIONS\)\[number\]\['code'\]/);
  assert.match(source, /const \[phoneCountryCode, setPhoneCountryCode\] = useState<DemoCountryCode>\(DEFAULT_DEMO_COUNTRY\.code\)/);
  assert.match(source, /const formatDemoPhoneForSubmission = \(dialCode: string, phoneNumber: string\) => \{/);
  assert.match(source, /return trimmedPhone\.startsWith\('\+'\) \? trimmedPhone : `\$\{dialCode\}\$\{trimmedPhone\}`/);
  assert.match(source, /const submissionPhone = formatDemoPhoneForSubmission\(selectedPhoneCountry\.dialCode, trimmedPhone\)/);
  assert.match(source, /phone: submissionPhone/);
  assert.match(source, /placeholder=\{t\('Enter first name'\)\}/);
  assert.match(source, /placeholder=\{t\('Enter last name'\)\}/);
  assert.match(source, /placeholder=\{t\('Enter email address'\)\}/);
  assert.match(source, /placeholderTextColor=\{fieldPlaceholderColor\}/);
  assert.match(source, /last_name: trimmedLastName \|\| undefined/);
  assert.match(source, /\{t\('Last name'\)\} <Text style=\{styles\.inputOptionalLabel\}>\(\{t\('optional'\)\}\)<\/Text>/);
  assert.doesNotMatch(source, /!trimmedFirstName \|\| !trimmedLastName \|\| !trimmedEmail/);
  assert.match(source, /if \(!trimmedFirstName \|\| !trimmedEmail \|\| !password\)/);
  assert.match(source, /visible=\{phoneCountryPickerOpen\}/);
  assert.match(source, /actions=\{phoneCountryPickerActions\}/);
  assert.match(source, /searchPlaceholder=\{t\('Search country codes\.\.\.'\)\}/);
});

// Verify registration resolves the Orrnn demo broker route dynamically and keeps currency/leverage read-only
test('register demo form preflights the broker route and keeps contract metadata read-only', () => {
  const source = readSource('app/register.tsx');

  assert.match(source, /import \{ useBrokerServers \} from '\.\.\/src\/query\/broker'/);
  assert.match(source, /invalidateSessionQueryRoots/);
  assert.doesNotMatch(source, /BROKER_CONFIG_KEY/);
  assert.match(source, /useBrokerServers\(registerDataActive\)/);
  assert.match(source, /resolveOrrnnDemoBrokerAuthRoute\(ORRNN_DEMO_BROKER_ID, brokerServers\)/);
  assert.match(source, /refetchBrokerServers\(\)/);
  assert.match(source, /const trimmedOriginBroker = ORRNN_DEMO_ORIGIN_BROKER\.trim\(\)/);
  assert.match(source, /origin_broker: trimmedOriginBroker/);
  assert.doesNotMatch(source, /originBrokerPickerOpen|DEMO_ORIGIN_BROKER_OPTIONS/);
  assert.doesNotMatch(source, /DEMO_LEVERAGE_OPTIONS|handleOpenLeveragePicker|leveragePickerOpen/);

  assert.match(source, /const selectedCurrency = selectedDemoGroup\?\.currency \|\| 'USD'/);
  assert.match(source, /<Text style=\{styles\.selectValue\} numberOfLines=\{1\}>\{selectedCurrency\}<\/Text>/);
  assert.match(source, /const selectedLeverage = selectedDemoGroup\?\.leverage/);
  assert.doesNotMatch(source, /currencyPickerOpen/);
  assert.doesNotMatch(source, /currencyPickerActions/);
  assert.doesNotMatch(source, /handleOpenCurrencyPicker/);
});

// Verify both the real register screen and its instant launch preview share the exact same header styling
test('register demo form and handoff preview use the same compact Demo Account heading without a card', () => {
  const source = readSource('app/register.tsx');
  const previewSource = readSource('src/features/settings/RegisterHandoffPreview.tsx');

  for (const headingSource of [source, previewSource]) {
    assert.match(headingSource, /<Text style=\{styles\.headerTitle\} numberOfLines=\{1\}>Demo Account<\/Text>/);
    assert.doesNotMatch(headingSource, /heroSection|stats-chart-outline|Open Demo Account/);
    assert.match(headingSource, /headerBackButton:\s*\{[\s\S]*?width: 44,[\s\S]*?height: 44,[\s\S]*?alignItems: 'center'/);
    assert.doesNotMatch(headingSource, /headerBackButton:\s*\{[^}]*?(?:backgroundColor|borderColor|borderRadius|borderWidth)/);
  }

  assert.match(source, /inputLabel:\s*\{[\s\S]*fontSize: FONT_SIZE\.base,[\s\S]*fontWeight: FONT_WEIGHT\.medium/);
  assert.match(source, /input:\s*\{[\s\S]*fontSize: FONT_SIZE\.xl,[\s\S]*fontWeight: FONT_WEIGHT\.regular/);
  assert.match(source, /registerBtnText:\s*\{[\s\S]*fontSize: FONT_SIZE\.xl,[\s\S]*fontWeight: FONT_WEIGHT\.semibold/);
});

// Verify both searchable picker sheets on the register form configure large detent and Android resize avoidance
test('register demo searchable action sheets use Android resize keyboard avoidance', () => {
  const source = readSource('app/register.tsx');
  const actionSheets = [...source.matchAll(/<ActionSheet\b[\s\S]*?\/>/g)].map((match) => match[0]);
  const searchableSheets = actionSheets.filter((sheet) =>
    /searchable/.test(sheet),
  );

  assert.equal(searchableSheets.length, 2);

  for (const sheet of searchableSheets) {
    assert.match(sheet, /detent="large"/);
    assert.match(sheet, /runActionAfterClose=\{false\}/);
    assert.match(sheet, /androidKeyboardAvoidance="resize"/);
  }
});
