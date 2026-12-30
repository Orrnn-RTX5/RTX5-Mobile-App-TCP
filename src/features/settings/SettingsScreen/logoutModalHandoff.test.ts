// ============================================================================
// FILE: src/features/settings/SettingsScreen/logoutModalHandoff.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Tests the platform handoff when the user confirms logout inside the native
//   confirmation popup. On iOS, the popup must finish its dismissal animation
//   before opening Login (firing the confirm callback once), while Android
//   confirms immediately and session changes cancel any stale pending logout.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createLogoutConfirmationController } from './logoutConfirmationController';
import { GDark, GLight } from '../../../ui/theme/glass';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../../ui/theme/typography';

type Element = { type: string; props: Record<string, any>; children: Element[] };

const source = ts.createSourceFile('LogoutConfirmation.tsx', readFileSync('src/features/settings/SettingsScreen/LogoutConfirmation.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PresentedLogoutConfirmation');
assert.ok(component);

const compiled = ts.transpileModule(`${component.getText(source)}\nexports.render = PresentedLogoutConfirmation;`, {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

// Helper that mounts the logout confirmation component in an isolated VM with minimal fake React hooks
function mount(
  platform: string,
  onConfirm: () => void = () => { },
  themeOverride?: { T: Record<string, any>; isDark?: boolean; accountSummary?: string },
) {
  const slots: any[] = [];
  const cleanups: Array<() => void> = [];
  let cursor = 0;
  let confirms = 0;
  let cancels = 0;
  const exports: { render?: (props: object) => Element } = {};
  runInNewContext(compiled, {
    exports,
    useState: (initial: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (next: unknown) => { slots[index] = next; }];
    },
    useRef: (initial: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useLayoutEffect: (effect: () => () => void) => {
      const index = cursor++;
      if (!(index in slots)) { slots[index] = true; cleanups.push(effect()); }
    },
    useTranslation: () => ({ t: (value: string) => value }),
    React: { createElement: (type: string, props: object, ...children: Element[]) => ({ type, props, children }) },
    Platform: { OS: platform }, Modal: 'Modal', View: 'View', ScrollView: 'ScrollView', Text: 'Text',
    FastPressable: 'Button', Ionicons: 'Icon', StyleSheet: { absoluteFillObject: {} },
    OVERLAY_MODAL_PROPS: {}, MAX_FONT_SIZE_MULTIPLIER, styles: {},
    setTimeout: (fn: () => void, ms?: number) => {
      const handle = setTimeout(fn, ms);
      handle.unref?.();
      return handle;
    },
    clearTimeout,
  });

  const render = () => {
    cursor = 0;
    return exports.render!({
      layout: {},
      T: themeOverride?.T ?? { trading: { sell: {} } },
      isDark: themeOverride?.isDark,
      accountSummary: themeOverride?.accountSummary,
      onConfirm: () => { confirms++; onConfirm(); },
      onCancel: () => { cancels++; },
    });
  };

  const find = (tree: Element, id: string): Element | undefined => {
    if (tree.props?.testID === id) return tree;
    return tree.children?.map(child => child && typeof child === 'object' ? find(child, id) : undefined).find(Boolean);
  };

  return {
    render,
    find: (id: string) => find(render(), id),
    confirm: () => find(render(), 'logout-confirmation-confirm')!.props.onPress(),
    cancel: () => find(render(), 'logout-confirmation-cancel')!.props.onPress(),
    unmount: () => cleanups.forEach(cleanup => cleanup()),
    counts: () => ({ confirms, cancels }),
  };
}

// Verify iOS hides the popup first and waits for native dismissal before invoking confirm exactly once
test('iOS closes its native logout Modal before authorizing Login and consumes callbacks once', () => {
  const dialog = mount('ios');
  assert.equal(dialog.render().props.visible, true);
  dialog.confirm();
  dialog.confirm();
  const dismissing = dialog.render();
  assert.equal(dismissing.type, 'Modal', 'retain the mounted Modal to receive native dismissal');
  assert.equal(dismissing.props.visible, false);
  assert.deepEqual(dialog.counts(), { confirms: 0, cancels: 0 });
  dismissing.props.onDismiss();
  dismissing.props.onDismiss();
  dialog.confirm();
  assert.deepEqual(dialog.counts(), { confirms: 1, cancels: 0 });
});

// Verify cancelling or unmounting while iOS is dismissing blocks any stale dismissal from confirming
test('cancellation or unmount revokes a pending native logout acknowledgement', () => {
  for (const cancel of ['cancel', 'unmount'] as const) {
    const dialog = mount('ios');
    dialog.confirm();
    const staleDismiss = dialog.render().props.onDismiss;
    dialog[cancel]();
    staleDismiss();
    assert.equal(dialog.counts().confirms, 0);
  }

  const cancelled = mount('ios');
  cancelled.cancel();
  cancelled.render().props.onDismiss();
  assert.deepEqual(cancelled.counts(), { confirms: 0, cancels: 1 });
});

// Verify Android triggers confirm immediately on first press and ignores duplicate taps or dismiss events
test('Android confirms immediately without waiting for an iOS-only dismissal event', () => {
  const dialog = mount('android');
  dialog.confirm();
  dialog.confirm();
  dialog.render().props.onDismiss();
  assert.deepEqual(dialog.counts(), { confirms: 1, cancels: 0 });
});

// Verify a delayed iOS dismissal cannot log out a newer session that replaced the original one
test('a replacement session cannot be logged out by a delayed confirmation', () => {
  const sessionGuard = createLogoutConfirmationController();
  sessionGuard.open('session-1');
  let activeSession = 'session-1';
  let logouts = 0;
  const dialog = mount('ios', () => { if (sessionGuard.consume(activeSession)) logouts++; });
  dialog.confirm();
  activeSession = 'session-2';
  sessionGuard.reconcileSession(activeSession);
  dialog.render().props.onDismiss();
  assert.equal(logouts, 0);
});

// Verify Light Theme Cancel button renders with light surface + readable dark text on both Android and iOS
test('Light Theme styles the Logout dialog Cancel button with high-contrast light colors on both Android and iOS', () => {
  const flattenStyle = (styleList: any[]): Record<string, any> =>
    Object.assign({}, ...styleList.filter(Boolean));

  for (const platform of ['android', 'ios'] as const) {
    // Works both when `isDark={false}` is passed explicitly and when inferred from `GLight`.
    for (const isDarkProp of [false, undefined] as const) {
      const dialog = mount(platform, () => { }, { T: GLight, isDark: isDarkProp });
      const card = dialog.find('logout-confirmation-dialog')!;
      const cardStyle = flattenStyle(card.props.style);
      assert.equal(cardStyle.backgroundColor, GLight.glass2);
      assert.equal(cardStyle.borderColor, 'rgba(15,23,42,0.09)');

      const cancelButton = dialog.find('logout-confirmation-cancel')!;
      const restingStyle = flattenStyle(cancelButton.props.style({ pressed: false }));
      const pressedStyle = flattenStyle(cancelButton.props.style({ pressed: true }));
      const cancelLabel = cancelButton.children[0];
      const cancelLabelStyle = flattenStyle(cancelLabel.props.style);

      assert.equal(restingStyle.backgroundColor, '#F1F5F9', `${platform} light Cancel button must not use dark #2A2A2D background`);
      assert.equal(restingStyle.borderColor, 'rgba(15,23,42,0.12)');
      assert.equal(pressedStyle.backgroundColor, '#E2E8F0');
      assert.equal(cancelLabelStyle.color, GLight.text);
    }

    // Dark theme retains its dark charcoal Cancel button surface with white text.
    for (const isDarkProp of [true, undefined] as const) {
      const darkDialog = mount(platform, () => { }, { T: GDark, isDark: isDarkProp });
      const darkCancelButton = darkDialog.find('logout-confirmation-cancel')!;
      const darkRestingStyle = flattenStyle(darkCancelButton.props.style({ pressed: false }));
      const darkPressedStyle = flattenStyle(darkCancelButton.props.style({ pressed: true }));
      const darkLabelStyle = flattenStyle(darkCancelButton.children[0].props.style);

      assert.equal(darkRestingStyle.backgroundColor, '#2A2A2D');
      assert.equal(darkRestingStyle.borderColor, 'rgba(255,255,255,0.12)');
      assert.equal(darkPressedStyle.backgroundColor, GDark.inputBg);
      assert.equal(darkLabelStyle.color, GDark.text);
    }
  }

  // SettingsScreen explicitly forwards `isDark={themeMode === 'dark'}` to LogoutConfirmation.
  const settingsSource = readFileSync('src/features/settings/SettingsScreen/SettingsScreen.tsx', 'utf8');
  assert.match(settingsSource, /<LogoutConfirmation[\s\S]*?isDark=\{themeMode === 'dark'\}/);
});

// Verify LogoutConfirmation renders the custom themed institutional modal on both Android and iOS (never raw OS Alert.alert)
test('LogoutConfirmation renders custom themed institutional modal with icon badge and optional account pill on Android and iOS', () => {
  const logoutSource = readFileSync('src/features/settings/SettingsScreen/LogoutConfirmation.tsx', 'utf8');
  assert.doesNotMatch(logoutSource, /\bAlert\.alert\b/, 'LogoutConfirmation must not fall back to un-themed OS Alert.alert');
  assert.doesNotMatch(logoutSource, /isNativeAlertPlatform/, 'LogoutConfirmation must present the custom themed modal on Android and iOS');

  for (const platform of ['android', 'ios'] as const) {
    const withAccount = mount(platform, () => { }, {
      T: GDark,
      isDark: true,
      accountSummary: '200082 · YoForex',
    });
    assert.ok(withAccount.find('logout-confirmation-icon-badge'), `${platform} should render soft crimson icon badge`);
    const pill = withAccount.find('logout-confirmation-account-pill');
    assert.ok(pill, `${platform} should render account summary pill when accountSummary is provided`);
    assert.equal(pill.children[0].children[0], '200082 · YoForex');

    const withoutAccount = mount(platform, () => { }, { T: GLight, isDark: false });
    assert.equal(withoutAccount.find('logout-confirmation-account-pill'), undefined);
  }
});
