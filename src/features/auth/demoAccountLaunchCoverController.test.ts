import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createDemoAccountLaunchCoverController } from './demoAccountLaunchCoverController';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

test('the cover can only be shown while a pre-built page is registered', () => {
  const controller = createDemoAccountLaunchCoverController();
  assert.equal(controller.show(), false, 'a tap must never reveal an empty layer');
  assert.equal(controller.isVisible(), false);

  const applied: boolean[] = [];
  const unregister = controller.registerVisualApplier(visible => applied.push(visible));
  assert.deepEqual(applied, [false], 'registration synchronises the layer with the hidden state');

  assert.equal(controller.show(), true);
  assert.equal(controller.isVisible(), true);
  assert.equal(controller.hide(), true);
  assert.equal(controller.hide(), false, 'a second hide is a no-op');
  assert.deepEqual(applied, [false, true, false]);

  // The page going away (theme rebuild, no broker) hides a visible cover.
  controller.show();
  unregister();
  assert.deepEqual(applied, [false, true, false, true, false]);
  assert.equal(controller.isVisible(), false);
  assert.equal(controller.show(), false);
});

test('the cover is released shortly after the dialog reports that it is on screen', async () => {
  const controller = createDemoAccountLaunchCoverController();
  const applied: boolean[] = [];
  controller.registerVisualApplier(visible => applied.push(visible));

  controller.releaseAfterPresented();
  await wait(20);
  assert.deepEqual(applied, [false], 'releasing a cover that is not shown does nothing');

  controller.show();
  controller.releaseAfterPresented();
  controller.releaseAfterPresented();
  assert.equal(controller.isVisible(), true, 'the dialog paints before the cover is dropped');
  await wait(40);
  assert.equal(controller.isVisible(), false);
  assert.deepEqual(applied, [false, true, false]);
});

test('a cover is never stranded above the app when the dialog does not appear', async () => {
  const controller = createDemoAccountLaunchCoverController(30);
  const applied: boolean[] = [];
  controller.registerVisualApplier(visible => applied.push(visible));

  controller.show();
  await wait(15);

  // A second open restarts the failsafe window instead of stacking timers.
  controller.show();
  await wait(20);
  assert.equal(controller.isVisible(), true);
  await wait(40);
  assert.equal(controller.isVisible(), false);
  assert.equal(applied[applied.length - 1], false);

  // An explicit hide cancels the pending failsafe and release work.
  controller.show();
  controller.releaseAfterPresented();
  controller.hide();
  const appliedAfterHide = applied.length;
  await wait(60);
  assert.equal(applied.length, appliedAfterHide, 'no late callback touches the layer again');
});

test('New Account reveals the pre-built form before the dialog is built', () => {
  const settings = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  const registerBranchStart = settings.indexOf('if (isRegisterRoute) {');
  const registerBranchEnd = settings.indexOf('router.push(routePath as any);', registerBranchStart);
  assert.notEqual(registerBranchStart, -1);
  assert.notEqual(registerBranchEnd, -1);
  const registerBranch = settings.slice(registerBranchStart, registerBranchEnd);

  // Measured on a device: with the dialog alone nothing reached the screen
  // for ~220ms after the tap; the copy is on screen after ~50ms.
  assert.match(
    registerBranch,
    /showDemoAccountLaunchCover\(\);\s*openAuthFlow\(undefined, 'demo'\);\s*if \(getAuthFlowState\(\)\.screen !== 'demo'\) \{[\s\S]*?hideDemoAccountLaunchCover\(\);\s*\}/,
  );

  assert.ok(
    registerBranch.indexOf('showDemoAccountLaunchCover()') < registerBranch.indexOf("openAuthFlow(undefined, 'demo')"),
    'the copy must be revealed before the work that blocks the thread starts',
  );
});

test('the cover is a display-only copy that is cheap to reveal and never left behind', () => {
  const cover = readSource('src/features/auth/DemoAccountLaunchCover.tsx');
  const host = readSource('src/features/auth/GuestFlowHost.tsx');
  const form = readSource('src/features/auth/DemoAccountScreen.tsx');

  // Only opacity changes on reveal. Re-stacking the layer on every reveal
  // (elevation/zIndex) made Android re-record the whole form: the reveal frame
  // took ~62ms instead of ~13ms on a device.
  assert.match(cover, /const DEMO_ACCOUNT_COVER_HIDDEN_STYLE = \{ opacity: 0 \} as const/);
  assert.match(cover, /const DEMO_ACCOUNT_COVER_VISIBLE_STYLE = \{ opacity: 1 \} as const/);
  assert.match(cover, /hostRoot: \{ \.\.\.StyleSheet\.absoluteFillObject, elevation: 60, zIndex: 60 \}/);
  assert.match(cover, /pointerEvents: visible \? 'auto' : 'none'/);

  // It is built in an idle slot after startup, only for a selected broker. A
  // stale copy (theme or broker changed) is dropped and rebuilt the same way,
  // never re-themed or re-mounted inside the interaction that made it stale.
  assert.match(cover, /const built = available && builtThemeMode !== null && builtThemeMode === retainedThemeMode;/);
  assert.match(cover, /if \(builtThemeMode !== null && !built\) \{\s*setBuiltThemeMode\(null\);\s*\}/);
  assert.match(cover, /if \(!available \|\| builtThemeMode !== null\) \{\s*return undefined;\s*\}/);
  assert.match(cover, /if \(!isStartupBackgroundWorkAllowed\(\)\) \{/);
  assert.match(cover, /scheduleIdleWork\(build, \{/);
  assert.match(cover, /\{built \? \(\s*<DemoAccountPreview\s+preview/);
  assert.match(cover, /const DemoAccountPreview = memo\(DemoAccountScreen\);/);

  // The applier exists only while a finished copy does.
  assert.match(cover, /if \(!built\) \{\s*return undefined;\s*\}[\s\S]*registerVisualApplier/);

  // Any outcome other than "the demo dialog is opening" removes it.
  assert.match(cover, /if \(getAuthFlowState\(\)\.screen !== 'demo'\) \{\s*demoAccountLaunchCoverController\.hide\(\);/);
  assert.match(cover, /accessibilityElementsHidden\s+importantForAccessibility="no-hide-descendants"/);

  // GuestFlowHost keeps idle RAM at zero by not pre-mounting dormant launch covers
  // or hidden native Modals, while still releasing any active launch covers onShow.
  assert.doesNotMatch(host, /<DemoAccountLaunchCover\b/);
  assert.match(host, /if \(!guestModalOpen\) \{\s*return null;\s*\}/);
  assert.match(host, /onShow=\{handleModalShow\}/);
  assert.match(host, /const handleModalShow = useCallback\(\(\) => \{\s*releaseLaunchCoversAfterPresented\(\);/);
  assert.match(host, /function releaseLaunchCoversAfterPresented\(\) \{\s*releaseDemoAccountLaunchCoverAfterPresented\(\);/);

  // The preview takes no input and does no hidden work.
  assert.match(form, /preview\?: boolean;/);
  assert.match(form, /if \(props\.preview\) return undefined;\s*const show = Keyboard\.addListener/);
  assert.match(form, /editable=\{!props\.busy && !props\.preview\} importantForAutofill=\{props\.preview \? 'no' : undefined\}/);
  assert.match(form, /pointerEvents=\{props\.preview \? 'none' : undefined\}/);
  assert.equal((form.match(/\{props\.preview \? null : <ActionSheet/g) ?? []).length, 2);
});
