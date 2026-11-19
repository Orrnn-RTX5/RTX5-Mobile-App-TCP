// ============================================================================
// TEST FILE: speed rules for the Accounts screen menus ("action sheets").
//
// This is a SOURCE TEST. It does not run the screen. It reads the text of
// AccountsScreen.tsx and checks that some important lines are still there.
// It protects two speed tricks from being removed by mistake:
// 1. The menu lives in its own small component, so opening or closing it
// does not redraw the whole heavy screen.
// 2. The three-dot menu is prepared before the tap and opens the moment the
// finger touches the button.
//
// NOTE FOR EDITORS: these checks look for exact code text. Renaming the
// variables named below will make this test fail.
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// Read a file from disk.
import { readFileSync } from 'node:fs';

// Build a full file path.
import { resolve } from 'node:path';

// Node's test function.
import test from 'node:test';

// Read the whole AccountsScreen.tsx file as one text.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/settings/AccountsScreen.tsx'),
  'utf8',
);

// TEST 1: the menu is kept separate from the heavy screen.
test('Accounts options sheet is isolated from the heavy account screen', () => {
  // Find where the small menu component starts in the text.
  const hostStart = source.indexOf('const AccountsActionSheetHost = React.memo');

  // Find where the main screen component starts.
  const screenStart = source.indexOf('export const AccountsScreenInner = React.memo');

  // Everything from the main screen start to the end of the file.
  const screenBody = source.slice(screenStart);

  // Both components must exist (-1 means "not found").
  assert.notEqual(hostStart, -1);
  assert.notEqual(screenStart, -1);

  // Between the two starts, the small component must read the Accounts menu state,
  // read the "hide" function, and draw the <ActionSheet>.
  assert.match(
    source.slice(hostStart, screenStart),
    /scopedActionSheets\.settingsAccounts[\s\S]*hideAccountsActionSheet[\s\S]*<ActionSheet/,
  );

  // The main screen must NOT read the menu state itself,
  assert.doesNotMatch(screenBody, /const actionSheet = useUIState/);

  // and must NOT read the hide function itself (that would redraw the big screen).
  assert.doesNotMatch(screenBody, /const hideAccountsActionSheet = useUIState/);

  // The main screen must draw the small menu component.
  assert.match(screenBody, /<AccountsActionSheetHost \/>/);

  // The menu must pass on the "entryMotion" value (how the menu slides in).
  assert.match(source, /entryMotion=\{actionSheet\?\.entryMotion\}/);
});

// TEST 2: the three-dot menu is prepared early and opens on touch.
test('Accounts three-dot menu reuses a prepared MT5 slide config on touch start', () => {
  // Find where the ready-made menu settings start.
  const configStart = source.indexOf('const accountsOptionsSheetConfig = React.useMemo');

  // Find the function that opens the menu (it comes after the settings).
  const openerStart = source.indexOf('const openOptions = React.useCallback', configStart);

  // Find the button that uses that function.
  const triggerStart = source.indexOf('onPress={openOptions}', openerStart);

  // Find the end of that button.
  const triggerEnd = source.indexOf('</FastPressable>', triggerStart);

  // The text of the menu settings.
  const configSource = source.slice(configStart, openerStart);

  // The text of the button.
  const triggerSource = source.slice(triggerStart, triggerEnd);

  // The settings and the opener must exist.
  assert.notEqual(configStart, -1);
  assert.notEqual(openerStart, -1);

  // The menu must use the plain MT5 look,
  assert.match(configSource, /presentation: 'mt5Plain'/);

  // slide in with the MT5 motion,
  assert.match(configSource, /entryMotion: 'mt5Slide'/);

  // and run the chosen action without waiting for the closing animation.
  assert.match(configSource, /runActionAfterClose: false/);

  // The opener must run at once through runImmediateAction and show the ready-made settings.
  assert.match(
    source.slice(openerStart, triggerStart),
    /runImmediateAction\('accounts\.optionsSheet\.open'[\s\S]*showAccountsActionSheet\(accountsOptionsSheetConfig\)/,
  );

  // The button must react when the finger goes down (not when it lifts),
  assert.match(triggerSource, /activateOnPressIn/);

  // already at the very first touch,
  assert.match(triggerSource, /activateOnTouchStart/);

  // with no press delay at all.
  assert.match(triggerSource, /unstable_pressDelay=\{0\}/);
});

