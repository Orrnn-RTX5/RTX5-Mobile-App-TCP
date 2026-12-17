import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const settings = readFileSync(
  resolve(process.cwd(), 'src/features/settings/SettingsScreen/SettingsScreen.tsx'),
  'utf8',
);

const toggle = readFileSync(
  resolve(process.cwd(), 'src/ui/components/AnimatedSlideToggle.tsx'),
  'utf8',
);

const settingRow = readFileSync(
  resolve(process.cwd(), 'src/features/settings/SettingsScreen/SettingRow.tsx'),
  'utf8',
);

const settingsStyles = readFileSync(
  resolve(process.cwd(), 'src/features/settings/SettingsScreen/styles.ts'),
  'utf8',
);

test('theme rows use the native platform Switch with visible dark off-track', () => {
  assert.doesNotMatch(settings, /AnimatedSlideToggle/);
  assert.match(settings, /import \{[\s\S]*\bSwitch\b[\s\S]*\} from 'react-native';/);

  assert.match(
    settings,
    /<Switch[\s\S]*testID="settings-search-theme-toggle"[\s\S]*value=\{themeMode === 'light'\}[\s\S]*onValueChange=\{\(nextLight\) => applyThemeMode\(nextLight \? 'light' : 'dark'\)\}/,
  );
  assert.match(
    settings,
    /<Switch[\s\S]*testID="settings-theme-toggle"[\s\S]*value=\{themeMode === 'light'\}[\s\S]*onValueChange=\{\(nextLight\) => applyThemeMode\(nextLight \? 'light' : 'dark'\)\}/,
  );
  assert.match(settings, /onValueChange=\{handleOneClickPreferenceChange\}/);

  // The dark off-track used to equal the card background, which made the
  // control read as a bare floating knob.
  assert.match(
    settings,
    /const settingsSwitchOffTrack = themeMode === 'dark' \? 'rgba\(255, 255, 255, 0\.18\)' : T\.borderMedium;/,
  );
});

test('scrollable theme rows activate on press release without touch-down firing and pause background live feeds', () => {
  const withoutChevronButton = settings.replace(/<FastPressable[\s\S]*?testID="settings-account-chevron-button"[\s\S]*?<\/FastPressable>/, '');
  assert.doesNotMatch(withoutChevronButton, /activateOnPressIn|activateOnTouchStart/);
  assert.match(settings, /title=\{t\('Theme'\)\}[\s\S]*onPress=\{toggleThemeMode\}/);
  assert.match(
    settings,
    /onPress=\{isThemeItem \? toggleThemeMode : routePath \|\| item\.action \? \(\) => handleSearchResultPress\(item\) : undefined\}/,
  );
  assert.match(settings, /pauseLiveWorkForThemeToggle\(\)/);
});

test('the slide toggle animates the thumb on the native driver with instant colours', () => {
  // A JS-driven colour tween janked while the app re-themed on the JS thread,
  // which read as a late toggle. Only translateX is animated, natively.
  assert.match(
    toggle,
    /Animated\.timing\(slide, \{[\s\S]*duration: TOGGLE_DURATION_MS,[\s\S]*easing: Easing\.out\(Easing\.cubic\),[\s\S]*useNativeDriver: true,/,
  );

  assert.match(
    toggle,
    /const thumbTranslate = slide\.interpolate\(\{[\s\S]*outputRange: \[0, THUMB_TRAVEL\],/,
  );

  assert.match(toggle, /backgroundColor: value \? onTrackColor : offTrackColor,/);
  assert.match(toggle, /backgroundColor: value \? onThumbColor : offThumbColor,/);
  assert.match(toggle, /accessibilityRole="switch"/);
  assert.match(toggle, /accessibilityState=\{\{ checked: value \}\}/);
});

test('settings theme toggle updates header chrome on the immediate clock and defers persistence', () => {
  assert.match(
    settings,
    /setImmediateThemeMode\(nextMode\);[\s\S]*scheduleAfterImmediateThemePaint\(\(\) => \{[\s\S]*setThemeMode\(nextMode\)/,
  );

  assert.match(
    settings,
    /<ThemeModeRenderPriorityContext\.Provider\s+value=\{isScreenFocused(?:\s*\|\|\s*pendingThemeMode !== null)? \? 'immediate' : 'retained'\}\s*>/,
  );

  assert.match(settings, /SETTINGS_STYLES_BY_MODE\[themeMode\]/);
  assert.match(settingsStyles, /export const SETTINGS_STYLES_BY_MODE: Record<'light' \| 'dark', SettingsStyles>/);
  assert.match(settingRow, /!rightElement && pressed && styles\.rowPressed/);
  assert.match(settingRow, /android_ripple=\{rightElement \? undefined : \{ color: `\$\{color\}24` \}\}/);
});
