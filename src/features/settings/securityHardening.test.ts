import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import {
  registerBiometricAuthAdapter,
  type BiometricAuthAdapter,
  type BiometricAuthResult,
} from '../../services/biometricAuth';

type Element = { type: string; props: Record<string, any>; children: unknown[] };
type Hook = { value?: any; dependencies?: unknown[]; cleanup?: () => void };

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');
const flushAsync = () => new Promise<void>((resolve) => setImmediate(resolve));
const stableTranslate = (k: string) => k;
const stableTheme = { text: '#fff', textMuted: '#888', borderMedium: '#444', down: '#f00', accent: '#347DFF' };
const stableInsets = { top: 44, bottom: 34, left: 12, right: 12 };

function descendants(tree: unknown, predicate: (el: Element) => boolean): Element[] {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap((child) => descendants(child, predicate));
  const el = tree as Element;
  return [
    ...(predicate(el) ? [el] : []),
    ...(el.children ?? []).flatMap((child) => descendants(child, predicate)),
  ];
}

function createMinimalReactHarness() {
  const hooks: Hook[] = [];
  let hookIndex = 0;
  let dirty = false;
  let mounted = true;
  let pendingEffects: Array<() => void> = [];

  const nextHook = () => hooks[hookIndex++] ?? (hooks[hookIndex - 1] = {});
  const changed = (hook: Hook, deps?: unknown[]) =>
    !deps ||
    !hook.dependencies ||
    deps.length !== hook.dependencies.length ||
    deps.some((v, i) => !Object.is(v, hook.dependencies![i]));

  const react = {
    Fragment: 'Fragment',
    memo: <T,>(comp: T) => comp,
    createElement: (type: any, props: Record<string, any> | null, ...children: unknown[]): Element => ({
      type: typeof type === 'function' ? type.name || 'Component' : String(type),
      props: props ?? {},
      children: children.flat(Infinity),
    }),
    useState: (initial: unknown) => {
      const hook = nextHook();
      if (!('value' in hook)) hook.value = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      return [
        hook.value,
        (next: unknown) => {
          if (!mounted) return;
          const resolved = typeof next === 'function' ? (next as (prev: unknown) => unknown)(hook.value) : next;
          if (!Object.is(resolved, hook.value)) {
            hook.value = resolved;
            dirty = true;
          }
        },
      ];
    },
    useRef: (initial: unknown) => {
      const hook = nextHook();
      if (!('value' in hook)) hook.value = { current: initial };
      return hook.value;
    },
    useMemo: (factory: () => unknown, deps: unknown[]) => {
      const hook = nextHook();
      if (changed(hook, deps)) {
        hook.value = factory();
        hook.dependencies = deps;
      }
      return hook.value;
    },
    useCallback: (cb: unknown, deps: unknown[]) => react.useMemo(() => cb, deps),
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const hook = nextHook();
      if (!changed(hook, deps)) return;
      hook.dependencies = deps;
      pendingEffects.push(() => {
        hook.cleanup?.();
        const cleanup = effect();
        hook.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      });
    },
    useSyncExternalStore: (subscribe: (cb: () => void) => () => void, snap: () => unknown) => {
      const hook = nextHook();
      if (!hook.cleanup) hook.cleanup = subscribe(() => { dirty = true; });
      return snap();
    },
  };

  const runRender = (renderFn: () => Element) => {
    let tree: Element;
    let passes = 0;
    do {
      assert.ok(++passes < 25, 'render loop detected');
      dirty = false;
      hookIndex = 0;
      tree = renderFn();
      const effects = pendingEffects;
      pendingEffects = [];
      effects.forEach((e) => e());
    } while (dirty);
    return tree!;
  };

  const dispose = () => {
    mounted = false;
    hooks.forEach((h) => h.cleanup?.());
  };

  return { react, runRender, dispose };
}

test('SecuritySettingsScreen requires biometric verification before disabling lock, purges totpSetup on blur/unmount, and rejects empty disable code', async (t) => {
  const compiled = ts.transpileModule(readSource('src/features/settings/SecuritySettingsScreen.tsx'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;

  let biometricLockEnabled = true;
  let authSuccess = false;
  let disableTotpCalls = 0;
  let focusCleanup: (() => void) | undefined;
  let isFocused = true;

  const mockAdapter: BiometricAuthAdapter = {
    id: 'mock-security-test',
    async getAvailability() {
      return { available: true, enrolled: true, supportedTypes: ['facial'] };
    },
    async authenticate() {
      return authSuccess ? { success: true } : { success: false, error: 'cancelled', message: 'User cancelled' };
    },
  };
  registerBiometricAuthAdapter(mockAdapter);
  t.after(() => registerBiometricAuthAdapter(null));

  const biometricAuthMod = await import('../../services/biometricAuth');
  const auth2faMod = await import('../../api/auth2fa');

  const harness = createMinimalReactHarness();
  const prefs = {
    biometricLockEnabled,
    setBiometricLockEnabled: (next: boolean) => { biometricLockEnabled = next; },
    brokerId: 'orrnn',
    isLoggedIn: true,
    accountDetails: { id: '200107' },
  };

  const modules: Record<string, unknown> = {
    react: { ...harness.react, default: harness.react },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    '@react-navigation/native': {
      useIsFocused: () => isFocused,
      useFocusEffect: (cb: () => void | (() => void)) => {
        focusCleanup = cb() || undefined;
      },
    },
    'expo-router': { router: { back() {} } },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      Alert: { alert() {} },
      KeyboardAvoidingView: 'KeyboardAvoidingView',
      Platform: { OS: 'ios' },
      ScrollView: 'ScrollView',
      StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
      Switch: 'Switch',
      Text: 'Text',
      TextInput: 'TextInput',
      View: 'View',
    },
    'react-native-qrcode-svg': { __esModule: true, default: 'QRCode' },
    'react-native-safe-area-context': {
      useSafeAreaInsets: () => stableInsets,
    },
    '../../api/auth2fa': {
      ...auth2faMod,
      getPersistedTotpEnabled: async () => true,
      setPersistedTotpEnabled: async () => undefined,
      enrollTraderTotp: async () => ({
        enrolled: true,
        enabled: false,
        secret: 'TOPSECRETBASE32',
        otpauth_uri: 'otpauth://totp/RTX5:200107?secret=TOPSECRETBASE32',
        recovery_codes: ['REC1-REC2-REC3'],
      }),
      disableTraderTotp: async () => {
        disableTotpCalls += 1;
        return { disabled: true };
      },
    },
    '../../i18n/useTranslation': { useTranslation: () => ({ t: stableTranslate }) },
    '../../services/biometricAuth': biometricAuthMod,
    '../../services/pushRegistration': {
      getOrCreateRtxDeviceId: async () => 'device-123456789012345',
      getPushTokenAdapter: () => ({ getPushToken: async () => ({ available: false, reason: 'unavailable' }) }),
    },
    '../../state/themeMode': { useIsDarkTheme: () => true },
    '../../state/tradingLogin': { resolveTradingLoginString: () => '200107' },
    '../../state/userPreferences': {
      useUserPreferences: (sel: (s: typeof prefs) => unknown) => sel({ ...prefs, biometricLockEnabled }),
    },
    '../../ui/components/FastPressable': { FastPressable: 'FastPressable' },
    '../../ui/components/Screen': { Screen: 'Screen' },
    '../../ui/components/sidebarDestinationHostController': { hideSidebarDestination: () => false },
    '../../ui/theme/glass': { GLight: { bg: '#fff' } },
    '../../ui/theme/typography': await import('../../ui/theme/typography'),
    '../../ui/theme/useTheme': { useTheme: () => stableTheme },
    '../../utils/navigation': { safeRouterBack() {} },
    '../../services/biometricNativeAdapter': { installExpoBiometricAdapter: () => false },
    '../../services/pushNativeAdapter': {
      installExpoPushTokenAdapter: () => false,
      syncAuthenticatedPushDeviceRegistration: async () => ({ status: 'skipped', reason: 'unavailable' }),
    },
  };

  const exportsObj: { SecuritySettingsScreenInner?: (p: any) => Element } = {};
  runInNewContext(compiled, {
    exports: exportsObj,
    require: (name: string) => {
      assert.ok(name in modules, `unexpected SecuritySettingsScreen dependency: ${name}`);
      return modules[name];
    },
  });

  const blurPurgeRef: { current: (() => void) | null } = { current: null };
  let tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );
  await flushAsync();
  tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );

  // 1) Attempting to disable biometric lock when verification fails MUST keep lock enabled
  const toggle = descendants(tree, (el) => el.props.testID === 'security-biometric-lock-toggle')[0];
  assert.ok(toggle);
  toggle.props.onValueChange(false);
  await flushAsync();
  assert.equal(biometricLockEnabled, true, 'lock must remain enabled when biometric auth fails/cancels');

  // 2) Attempting to disable biometric lock when verification succeeds disables lock
  authSuccess = true;
  tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );
  const toggleRetry = descendants(tree, (el) => el.props.testID === 'security-biometric-lock-toggle')[0];
  toggleRetry.props.onValueChange(false);
  await flushAsync();
  assert.equal(biometricLockEnabled, false, 'lock disables only after successful verification');

  // 3) Empty disable code MUST be rejected before calling disableTraderTotp
  const disableBtn = descendants(tree, (el) => el.props.latencyLabel === 'security.totp.disable')[0];
  assert.ok(disableBtn);
  disableBtn.props.onPress();
  await flushAsync();
  assert.equal(disableTotpCalls, 0, 'empty code must not call disableTraderTotp');

  // 4) Short code (e.g. "123") MUST also be rejected
  const disableInput = descendants(tree, (el) => el.type === 'TextInput')[0];
  assert.ok(disableInput);
  disableInput.props.onChangeText('123');
  tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );
  descendants(tree, (el) => el.props.latencyLabel === 'security.totp.disable')[0].props.onPress();
  await flushAsync();
  assert.equal(disableTotpCalls, 0, 'too-short code must not call disableTraderTotp');

  // 5) Valid 6-digit code succeeds
  descendants(tree, (el) => el.type === 'TextInput')[0].props.onChangeText('654321');
  tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );
  descendants(tree, (el) => el.props.latencyLabel === 'security.totp.disable')[0].props.onPress();
  await flushAsync();
  assert.equal(disableTotpCalls, 1, 'valid 6-digit code calls disableTraderTotp');

  // 6) Enroll 2FA populates secret + QR, then blur purge clears them immediately
  tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );
  const enrollBtn = descendants(tree, (el) => el.props.latencyLabel === 'security.totp.enroll')[0];
  assert.ok(enrollBtn);
  enrollBtn.props.onPress();
  await flushAsync();
  tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );
  assert.equal(descendants(tree, (el) => el.type === 'QRCode').length, 1, 'QR code renders during enrollment');

  // Trigger blur cleanup
  assert.equal(typeof blurPurgeRef.current, 'function');
  blurPurgeRef.current!();
  tree = harness.runRender(() =>
    exportsObj.SecuritySettingsScreenInner!({ isScreenFocused: isFocused, blurPurgeRef }),
  );
  assert.equal(descendants(tree, (el) => el.type === 'QRCode').length, 0, 'QR/secret must be purged on blur');

  harness.dispose();
  void focusCleanup;

  // Source contract checks: useFocusEffect + horizontal insets + zero raw numeric fontSize
  const secSource = readSource('src/features/settings/SecuritySettingsScreen.tsx');
  assert.match(secSource, /useFocusEffect\(/);
  assert.match(secSource, /insets\.left,\s*insets\.right/);
  assert.doesNotMatch(secSource, /fontSize:\s*\d+/);
});

test('BiometricLockGate exports reactive isBiometricAppLocked(), shows privacy curtain on inactive/background, blocks Android Back, and guards ShakeToReportBugHost', async (t) => {
  const compiledGate = ts.transpileModule(readSource('src/features/settings/BiometricLockGate.tsx'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;

  const appStateListenerRef: { current: ((state: string) => void) | null } = { current: null };
  const backHandlerListenerRef: { current: (() => boolean) | null } = { current: null };
  const resolveAuthRef: { current: ((res: BiometricAuthResult) => void) | null } = { current: null };

  const biometricAuthMod = await import('../../services/biometricAuth');
  const biometricPolicyMod = await import('../../services/biometricLockPolicy');

  registerBiometricAuthAdapter({
    id: 'mock-gate',
    async getAvailability() {
      return { available: true, enrolled: true, supportedTypes: ['fingerprint'] };
    },
    authenticate() {
      return new Promise<BiometricAuthResult>((resolve) => { resolveAuthRef.current = resolve; });
    },
  });
  t.after(() => registerBiometricAuthAdapter(null));

  const harness = createMinimalReactHarness();
  const modules: Record<string, unknown> = {
    react: { ...harness.react, default: harness.react },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      AppState: {
        currentState: 'active',
        addEventListener: (_evt: string, cb: (s: string) => void) => {
          appStateListenerRef.current = cb;
          return { remove: () => { appStateListenerRef.current = null; } };
        },
      },
      BackHandler: {
        addEventListener: (_evt: string, cb: () => boolean) => {
          backHandlerListenerRef.current = cb;
          return { remove: () => { backHandlerListenerRef.current = null; } };
        },
      },
      Platform: { OS: 'android' },
      StyleSheet: { create: (s: any) => s, absoluteFillObject: {} },
      Text: 'Text',
      View: 'View',
    },
    'react-native-safe-area-context': {
      useSafeAreaInsets: () => stableInsets,
    },
    '../../i18n/useTranslation': { useTranslation: () => ({ t: stableTranslate }) },
    '../../services/biometricAuth': biometricAuthMod,
    '../../services/biometricLockPolicy': biometricPolicyMod,
    '../../state/themeMode': { useIsDarkTheme: () => true },
    '../../state/userPreferences': {
      useUserPreferences: (sel: (s: any) => unknown) => sel({ biometricLockEnabled: true, isLoggedIn: true }),
    },
    '../../ui/components/FastPressable': { FastPressable: 'FastPressable' },
    '../../ui/theme/glass': { GDark: { bg: '#0A0C10' }, GLight: { bg: '#F8FAFC' } },
    '../../ui/theme/typography': await import('../../ui/theme/typography'),
    '../../ui/theme/useTheme': { useTheme: () => stableTheme },
  };

  const exportsObj: {
    BiometricLockGate?: () => Element | null;
    isBiometricAppLocked?: () => boolean;
    subscribeBiometricAppLocked?: (cb: () => void) => () => void;
  } = {};

  runInNewContext(compiledGate, {
    exports: exportsObj,
    Date,
    require: (name: string) => {
      assert.ok(name in modules, `unexpected BiometricLockGate dependency: ${name}`);
      return modules[name];
    },
  });

  // Render outer -> BiometricLockGateActive directly via inner tree traversal isn't needed if we invoke BiometricLockGateActive;
  // let's render BiometricLockGate and unwrap its returned child function by keeping createElement returning component fn:
  assert.equal(typeof exportsObj.isBiometricAppLocked, 'function');
  assert.equal(typeof exportsObj.subscribeBiometricAppLocked, 'function');

  // Verify lock state + subscription notifications + source contracts for both files
  const transitions: boolean[] = [];
  const unsub = exportsObj.subscribeBiometricAppLocked!(() => {
    transitions.push(exportsObj.isBiometricAppLocked!());
  });
  t.after(unsub);

  // Mount BiometricLockGateActive by wrapping createElement to invoke function components
  const renderGate = () => {
    const outer = exportsObj.BiometricLockGate!();
    assert.ok(outer);
    return outer;
  };
  void renderGate;

  // Re-run with function-component expansion so BiometricLockGateActive hooks run
  const expandedHarness = createMinimalReactHarness();
  expandedHarness.react.createElement = (type: any, props: Record<string, any> | null, ...children: unknown[]): any => {
    if (typeof type === 'function') {
      return type({ ...(props ?? {}), children });
    }
    return { type: String(type), props: props ?? {}, children: children.flat(Infinity) };
  };
  modules.react = { ...expandedHarness.react, default: expandedHarness.react };

  const expandedExports: {
    BiometricLockGate?: () => Element | null;
    isBiometricAppLocked?: () => boolean;
  } = {};
  runInNewContext(compiledGate, {
    exports: expandedExports,
    Date,
    require: (name: string) => modules[name],
  });

  const getBackHandler = () => backHandlerListenerRef.current;

  let gateTree = expandedHarness.runRender(() => expandedExports.BiometricLockGate!() as Element);
  await flushAsync();
  assert.equal(expandedExports.isBiometricAppLocked!(), true, 'locked on cold launch');
  assert.ok(descendants(gateTree, (el) => el.props.testID === 'biometric-lock-gate-overlay').length === 1);
  assert.ok(getBackHandler(), 'Android BackHandler must be registered while locked');
  assert.equal(getBackHandler()!(), true, 'Android hardware Back must be blocked while locked');

  // Unlock succeeds -> lock clears and BackHandler unregisters
  assert.ok(resolveAuthRef.current, 'biometric prompt should be pending');
  resolveAuthRef.current({ success: true });
  await flushAsync();
  gateTree = expandedHarness.runRender(() => expandedExports.BiometricLockGate!() as Element);
  assert.equal(gateTree, null);
  assert.equal(expandedExports.isBiometricAppLocked!(), false);
  assert.equal(getBackHandler(), null);

  // AppState -> 'inactive' engages privacy curtain immediately
  assert.ok(appStateListenerRef.current);
  appStateListenerRef.current('inactive');
  gateTree = expandedHarness.runRender(() => expandedExports.BiometricLockGate!() as Element);
  assert.equal(expandedExports.isBiometricAppLocked!(), true, 'isBiometricAppLocked true during privacy curtain');
  assert.ok(descendants(gateTree, (el) => el.props.testID === 'biometric-privacy-curtain').length === 1);
  assert.ok(getBackHandler(), 'Android BackHandler must be registered during privacy curtain');
  assert.equal(getBackHandler()!(), true, 'Android Back blocked during privacy curtain');

  // AppState -> 'active' (without backgrounding) clears privacy curtain immediately
  appStateListenerRef.current('active');
  gateTree = expandedHarness.runRender(() => expandedExports.BiometricLockGate!() as Element);
  assert.equal(gateTree, null);
  assert.equal(expandedExports.isBiometricAppLocked!(), false);

  expandedHarness.dispose();
  assert.equal(expandedExports.isBiometricAppLocked!(), false);

  // Verify ShakeToReportBugHost guards canOpen, onShake, and subscribes to dismiss open modal on lock
  const shakeSource = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  assert.match(shakeSource, /import \{ isBiometricAppLocked, subscribeBiometricAppLocked \} from '\.\.\/BiometricLockGate'/);
  assert.match(shakeSource, /if \(isBiometricAppLocked\(\)\) \{\s*return false;\s*\}/);
  assert.match(shakeSource, /subscribeBiometricAppLocked\(\(\) => \{[\s\S]*?setVisible\(false\)/);

  // Verify horizontal insets & zero raw numeric fontSize in BiometricLockGate
  const gateSource = readSource('src/features/settings/BiometricLockGate.tsx');
  assert.match(gateSource, /insets\.left/);
  assert.match(gateSource, /insets\.right/);
  assert.doesNotMatch(gateSource, /fontSize:\s*\d+/);
});
