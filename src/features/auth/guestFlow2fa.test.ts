import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as publicContext from '../../state/publicBrokerContext';
import * as authFlow from '../trade/authFlowState';
import { GuestAuthError, loginRequestBody } from '../../api/guestAuthentication';
import { publicBrokerFixture } from '../../testFixtures/publicBroker';
import { getDemoBrokerOptions } from './demoBrokerOptions';
import { resolveDemoAccountPolicy } from './demoAccountPolicy';
import { resolveLoginBrokerPresentation } from './loginBrokerPresentation';
import { resolveStartupGuestBroker } from './startupGuestBroker';

type Element = { type: string; props: Record<string, any>; children: unknown[] };
type Hook = { value?: any; dependencies?: unknown[]; cleanup?: () => void };

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const compiledHost = ts.transpileModule(readSource('src/features/auth/GuestFlowHost.tsx'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText;

function descendants(tree: unknown, type: string): Element[] {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap((child) => descendants(child, type));
  const element = tree as Element;
  return [
    ...(element.type === type ? [element] : []),
    ...(element.children ?? []).flatMap((child) => descendants(child, type)),
  ];
}

function onlyChild(tree: Element, type: string) {
  const children = descendants(tree, type);
  assert.equal(children.length, 1, `expected one ${type}`);
  return children[0];
}

function mountGuestHostFor2fa(authenticateImpl: (ctx: any, op: string, body: string) => Promise<any>) {
  const hooks: Hook[] = [];
  let hookIndex = 0;
  let dirty = false;
  let mounted = true;
  let pendingEffects: Array<() => void> = [];
  const navigations: unknown[] = [];
  const savedPasswordCalls: unknown[] = [];

  const nextHook = () => hooks[hookIndex++] ?? (hooks[hookIndex - 1] = {});
  const changed = (hook: Hook, dependencies: unknown[]) =>
    !hook.dependencies ||
    dependencies.length !== hook.dependencies.length ||
    dependencies.some((value, index) => !Object.is(value, hook.dependencies![index]));

  const react = {
    Fragment: 'Fragment',
    createElement: (type: string, props: Record<string, any> | null, ...children: unknown[]): Element => ({
      type,
      props: props ?? {},
      children,
    }),
    useState: (initial: unknown) => {
      const hook = nextHook();
      if (!('value' in hook)) hook.value = typeof initial === 'function' ? initial() : initial;
      return [
        hook.value,
        (value: unknown) => {
          if (!mounted) return;
          const next = typeof value === 'function' ? value(hook.value) : value;
          if (Object.is(next, hook.value)) return;
          hook.value = next;
          dirty = true;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const hook = nextHook();
      if (!('value' in hook)) hook.value = { current: initial };
      return hook.value;
    },
    useMemo: (factory: () => unknown, dependencies: unknown[]) => {
      const hook = nextHook();
      if (changed(hook, dependencies)) {
        hook.value = factory();
        hook.dependencies = dependencies;
      }
      return hook.value;
    },
    useCallback: (callback: unknown, dependencies: unknown[]) => react.useMemo(() => callback, dependencies),
    useEffect: (effect: () => void | (() => void), dependencies: unknown[]) => {
      const hook = nextHook();
      if (!changed(hook, dependencies)) return;
      hook.dependencies = dependencies;
      pendingEffects.push(() => {
        hook.cleanup?.();
        hook.cleanup = effect() || undefined;
      });
    },
    useSyncExternalStore: (subscribe: (notify: () => void) => () => void, snapshot: () => unknown) => {
      const hook = nextHook();
      if (!hook.cleanup) hook.cleanup = subscribe(() => { dirty = true; });
      return snapshot();
    },
  };

  const preferences = {
    brokerId: '',
    isLoggedIn: false,
    chartSymbol: 'EURUSD',
    quoteSymbols: [] as string[],
    setChartSymbol() {},
    setQuoteSymbols() {},
    setHasSetInitialSymbols() {},
  };

  const brokerRow = publicBrokerFixture('Orrnn');
  const directory = { selectableServers: [brokerRow], entries: [], reportedBrokers: [] };

  const modules: Record<string, unknown> = {
    react: { ...react, default: react },
    'react-native': { Modal: 'Modal', View: 'View', Keyboard: { dismiss() {} } },
    'react-native-safe-area-context': { initialWindowMetrics: null, SafeAreaProvider: 'SafeAreaProvider' },
    'expo-router': {
      usePathname: () => '/quotes',
      router: {
        dismissTo: (value: unknown) => navigations.push(value),
        replace: (value: unknown) => navigations.push(value),
      },
    },
    '../../query/broker': { useBrokerDirectory: () => ({ data: directory }) },
    '../../state/userPreferences': {
      useUserPreferences: Object.assign(
        (select: (state: typeof preferences) => unknown) => select(preferences),
        { getState: () => preferences },
      ),
    },
    '../../ui/theme/useTheme': { useTheme: () => ({ bg: '#fff' }) },
    '../../state/publicBrokerContext': {
      ...publicContext,
      publicBrokerFetch: async () => new Response(JSON.stringify({ demo_registration_enabled: true }), { status: 200 }),
    },
    '../../state/activeBrokerSession': {
      captureActiveBrokerSession: () => null,
      getActiveBrokerSessionProvenance: () => ({}),
    },
    '../trade/authFlowState': authFlow,
    '../../api/guestAuthentication': {
      authenticateGuest: authenticateImpl,
      demoRegistrationBody: () => ({}),
      GuestAuthError,
      loginRequestBody,
      isDemoRegistrationEnabled: () => true,
    },
    '../../services/brokerSessionCoordinator': {
      authorizeBrokerSessionCommit: () => ({ token: 1 }),
      cancelBrokerSessionCommitAuthorization() {},
      commitBrokerSession: async (input: any) => {
        const active = { session: { cacheNamespace: 'orrnn:200107:n:1', investor: false } };
        input.onActivated?.(active);
        return active;
      },
      logoutBrokerSession: async () => undefined,
    },
    '../../state/brokerSessionStorage': { clearLegacyAuthSessionCredentials: async () => undefined },
    '../../services/selectGuestBroker': {
      selectGuestBroker: async (row: any) => publicContext.setPublicBrokerContext(row),
    },
    '../../api/broker': { switchTcpBroker: async () => undefined },
    '../../services/bootstrapApp': { bootstrapApp: async () => ({ me: {}, accounts: [], instruments: [] }) },
    '../../services/tradingAccess': { acceptTradingHydration: () => true },
    '../../api/orrnnDemoPublicMarket': { getOrrnnDemoPublicMarketCatalog: async () => ({ symbols: ['EURUSD'] }) },
    '../../domain/marketSymbols': { extractMarketSymbols: () => [] },
    '../../domain/symbols': { normalizeSymbol: (s: string) => s },
    './DemoAccountScreen': { DemoAccountScreen: 'DemoAccountScreen' },
    './InvestorReadOnlyLoginModal': {
      InvestorReadOnlyLoginModal: 'InvestorReadOnlyLoginModal',
      useInvestorReadOnlyLoginConfirm: () => ({
        prompt: null,
        isOpen: false,
        confirm: async () => 'confirm',
        cancel: () => undefined,
        handleDismiss: () => undefined,
        handleUseMasterPassword: () => undefined,
        handleConfirmReadOnly: () => undefined,
      }),
    },
    './demoAccountLaunchCoverController': { releaseDemoAccountLaunchCoverAfterPresented() {} },
    './loginAccountLaunchCoverController': { releaseLoginAccountLaunchCoverAfterPresented() {} },
    './loginBrokerPresentation': { resolveLoginBrokerPresentation },
    './LoginAccountScreen': { LoginAccountScreen: 'LoginAccountScreen' },
    '../settings/BrokersScreen/BrokersScreen': { GuestBrokerPicker: 'GuestBrokerPicker' },
    '../settings/BrokersScreen/brokerDirectoryRows': { buildBrokerDirectoryRows: () => [] },
    '../../state/savedAccounts': {
      setSavedAccountPassword: async (...args: unknown[]) => { savedPasswordCalls.push(args); },
      removeSavedAccountPassword: async () => undefined,
      getSavedAccountPassword: async () => null,
      resolveSavedCredentialsForBroker: async () => null,
      useSavedAccounts: Object.assign(() => true, { getState: () => ({ upsertAccount: () => undefined }) }),
    },
    '../../state/savedLoginCredentials': {
      clearSavedLoginPassword: async () => undefined,
      saveSavedLoginCredentials: async () => undefined,
    },
    '../../utils/secureStorage': {
      getSecureItemAsync: async () => null,
      setSecureItemAsync: async () => undefined,
    },
    '../../api/brokerRouting': { toBrokerServiceRoot: (v: string) => v },
    './authRetryCountdown': { scheduleAuthRetryCountdown: () => () => undefined },
    '../../utils/afterVisualFrame': { scheduleAfterVisualFrame: (fn: () => void) => fn() },
    './demoAccountPolicy': { resolveDemoAccountPolicy },
    './demoBrokerOptions': { getDemoBrokerOptions },
    './startupGuestBroker': { resolveStartupGuestBroker },
    '../settings/brokersLaunchController': { hideBrokersLaunch() {} },
    '../../ui/components/ActionSheet': { ActionSheet: 'ActionSheet' },
  };

  const exportsObj: { GuestFlowHost?: () => Element } = {};
  runInNewContext(compiledHost, {
    exports: exportsObj,
    AbortController,
    Date,
    setTimeout: (fn: () => void) => {
      fn();
      return 1;
    },
    clearTimeout() {},
    __DEV__: false,
    require: (name: string) => {
      assert.ok(name in modules, `unexpected dependency: ${name}`);
      return modules[name];
    },
  });

  const render = () => {
    let tree: Element;
    let passes = 0;
    do {
      assert.ok(++passes < 25, 'render loop detected');
      dirty = false;
      hookIndex = 0;
      tree = exportsObj.GuestFlowHost!();
      const effects = pendingEffects;
      pendingEffects = [];
      effects.forEach((effect) => effect());
    } while (dirty);
    return tree!;
  };

  const dispose = () => {
    mounted = false;
    hooks.forEach((h) => h.cleanup?.());
  };

  return { render, dispose, navigations, savedPasswordCalls };
}

const flushAsync = () => new Promise<void>((resolve) => setImmediate(resolve));

test('GuestFlowHost handles 2FA challenge, forwards otpCode via loginRequestBody, retries cleanly, and clears OTP on identity change or success', async (t) => {
  const capturedBodies: Array<Record<string, unknown>> = [];
  let attemptCount = 0;

  publicContext.setPublicBrokerContext(publicBrokerFixture('Orrnn'));
  const host = mountGuestHostFor2fa(async (_ctx, op, body) => {
    assert.equal(op, 'login');
    const parsed = JSON.parse(body);
    capturedBodies.push(parsed);
    attemptCount += 1;

    if (attemptCount === 1) {
      throw new GuestAuthError('Two-factor authentication code is required.', 401, 'OTP_REQUIRED');
    }
    if (parsed.totp_code === '000000') {
      throw new GuestAuthError('invalid or replayed TOTP code', 401, 'invalid_totp');
    }
    return {
      accessToken: 'jwt-2fa-ok',
      refreshToken: 'ref-2fa-ok',
      expiresAt: '2027-01-01T00:00:00.000Z',
      accountLogin: '200107',
      brokerId: 'Orrnn',
      investor: false,
      metadata: { name: 'Trader' },
    };
  });

  t.after(() => {
    host.dispose();
    authFlow.dismissAuthFlow();
    publicContext.setPublicBrokerContext(null);
  });

  authFlow.requestAccountEntry('login');
  let login = onlyChild(host.render(), 'LoginAccountScreen');
  assert.equal(login.props.showOtpField, false);
  assert.equal(login.props.otpRequired, false);

  // 1) Initial login without 2FA code triggers challenge and reveals OTP input
  login.props.onIdentityChange('200107');
  login.props.onPasswordChange('MasterPass123');
  login = onlyChild(host.render(), 'LoginAccountScreen');
  login.props.onSubmit();
  await flushAsync();

  login = onlyChild(host.render(), 'LoginAccountScreen');
  assert.equal(capturedBodies.length, 1);
  assert.equal('totp_code' in capturedBodies[0], false, 'standard login sends no OTP fields');
  assert.equal(login.props.otpRequired, true);
  assert.equal(login.props.showOtpField, true);
  assert.match(login.props.otpError, /Two-factor authentication code is required/i);

  // 2) Submitting while OTP is empty blocks locally with inline error (no wasted network call)
  login.props.onSubmit();
  await flushAsync();
  login = onlyChild(host.render(), 'LoginAccountScreen');
  assert.equal(capturedBodies.length, 1);
  assert.match(login.props.otpError, /6-digit verification code/i);

  // 3) Invalid OTP forwards otpCode and keeps challenge active
  login.props.onOtpCodeChange('000000');
  login = onlyChild(host.render(), 'LoginAccountScreen');
  login.props.onSubmit();
  await flushAsync();
  login = onlyChild(host.render(), 'LoginAccountScreen');
  assert.equal(capturedBodies.length, 2);
  assert.equal(capturedBodies[1].totp_code, '000000');
  assert.equal(capturedBodies[1].otp_code, '000000');
  assert.equal(capturedBodies[1].code, '000000');
  assert.equal(login.props.otpRequired, true);
  assert.match(login.props.otpError, /invalid or replayed/i);

  // 4) Changing Login ID resets 2FA challenge state cleanly
  login.props.onIdentityChange('200108');
  login = onlyChild(host.render(), 'LoginAccountScreen');
  assert.equal(login.props.otpRequired, false);
  assert.equal(login.props.showOtpField, false);
  assert.equal(login.props.otpCode, '');

  // 5) Optional proactive 2FA entry succeeds cleanly and never stores OTP in saved credentials
  login.props.onIdentityChange('200107');
  login.props.onPasswordChange('MasterPass123');
  login.props.onShowOtpFieldChange(true);
  login.props.onOtpCodeChange('654321');
  login = onlyChild(host.render(), 'LoginAccountScreen');
  login.props.onSubmit();
  await flushAsync();

  assert.equal(capturedBodies.length, 3);
  assert.equal(capturedBodies[2].totp_code, '654321');
  assert.deepEqual(host.navigations, ['/(tabs)/quotes']);
  // Verify OTP code was NOT stored in saved passwords
  assert.ok(host.savedPasswordCalls.length >= 1);
  assert.doesNotMatch(JSON.stringify(host.savedPasswordCalls), /654321/);
});

test('LoginAccountScreen 2FA UI uses typography tokens exclusively and stays backward-compatible', () => {
  const loginSource = readSource('src/features/auth/LoginAccountScreen.tsx');
  assert.match(loginSource, /testID="login-otp-input"/);
  assert.match(loginSource, /testID="login-toggle-otp-button"/);
  assert.match(loginSource, /testID="login-otp-error"/);
  assert.match(loginSource, /renderOtpSection\('broker'\)/);
  assert.match(loginSource, /renderOtpSection\('login'\)/);
  assert.doesNotMatch(loginSource, /fontSize:\s*\d+/, 'LoginAccountScreen must never use raw numeric fontSize');
});
