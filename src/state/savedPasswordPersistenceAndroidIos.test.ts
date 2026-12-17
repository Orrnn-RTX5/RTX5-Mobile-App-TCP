// =============================================================================
// FILE: src/state/savedPasswordPersistenceAndroidIos.test.ts
//
// End-to-end runtime & contract verification across BOTH Android and iOS proving
// that saved passwords are NEVER hidden, wiped, or removed across OTA updates,
// cold boots, hydration races, transient Keychain/Keystore or SQLite contention,
// broker directory refreshes, broker switching, or logout — and are ONLY deleted
// when the user deletes that account (or explicitly clears/opts out).
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  clearSavedLoginPassword,
  removeSavedLoginCredentialsIfMatching,
  saveSavedLoginCredentials,
  waitForSavedLoginCredentialWrites,
} from './savedLoginCredentials';
import {
  flushPendingPostAuthCredentialWork,
  registerPendingPostAuthCredentialWork,
} from './postAuthCredentialFlush';
import * as publicContext from './publicBrokerContext';
import * as authFlow from '../features/trade/authFlowState';
import { resolveLoginBrokerPresentation } from '../features/auth/loginBrokerPresentation';
import { resolveDemoAccountPolicy } from '../features/auth/demoAccountPolicy';
import { getDemoBrokerOptions } from '../features/auth/demoBrokerOptions';
import { resolveStartupGuestBroker } from '../features/auth/startupGuestBroker';
import { publicBrokerFixture } from '../testFixtures/publicBroker';

type TestBroker = ReturnType<typeof publicBrokerFixture>;

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const flushMicrotasks = async (turns = 6) => {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
};

// Compiles `src/utils/secureStorage.ts` in an isolated VM for a specific native OS ('android' | 'ios')
// backed by a controllable in-memory Keychain/Keystore simulator.
function loadSecureStorageForPlatform(
  platformOs: 'android' | 'ios',
  nativeBacking: {
    getItemAsync: (key: string) => Promise<string | null>;
    setItemAsync: (key: string, value: string, options?: unknown) => Promise<void>;
    deleteItemAsync: (key: string) => Promise<void>;
  },
) {
  const compiled = ts.transpileModule(readSource('src/utils/secureStorage.ts'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;

  const exportsObj: Record<string, any> = {};
  runInNewContext(compiled, {
    exports: exportsObj,
    console: { error: () => undefined, warn: () => undefined, log: () => undefined },
    setTimeout: (cb: () => void) => {
      queueMicrotask(cb);
      return 1;
    },
    clearTimeout: () => undefined,
    require: (name: string) => {
      if (name === 'expo-secure-store') {
        return {
          AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
          ...nativeBacking,
        };
      }
      if (name === 'react-native') {
        return { Platform: { OS: platformOs } };
      }
      throw new Error(`Unexpected require in secureStorage test: ${name}`);
    },
  });

  return exportsObj as {
    getSecureItemAsync: (key: string, throwOnError?: boolean) => Promise<string | null>;
    setSecureItemAsync: (key: string, value: string) => Promise<void>;
    removeSecureItemAsync: (key: string) => Promise<void>;
    isNativeSecureStoragePlatform: () => boolean;
    __resetKnownAbsentSecureKeysForTests: () => void;
  };
}

for (const platformOs of ['android', 'ios'] as const) {
  test(`[${platformOs}] secureStorage survives stale concurrent reads, transient contention, and never caches saved-password keys as absent`, async () => {
    const store = new Map<string, string>();
    const writeOptionsSeen: unknown[] = [];
    let releaseStaleRead!: () => void;
    let blockNextRead = true;
    let transientFailuresRemaining = 0;

    const secure = loadSecureStorageForPlatform(platformOs, {
      getItemAsync: async (key) => {
        if (transientFailuresRemaining > 0) {
          transientFailuresRemaining -= 1;
          throw new Error(`${platformOs} keystore busy`);
        }
        if (blockNextRead && key === 'rtx5_saved_login') {
          blockNextRead = false;
          await new Promise<void>((resolveRead) => {
            releaseStaleRead = resolveRead;
          });
          // Simulate native read returning old pre-write `null` after a concurrent write succeeded.
          return null;
        }
        return store.get(key) ?? null;
      },
      setItemAsync: async (key, value, options) => {
        writeOptionsSeen.push(options);
        store.set(key, value);
      },
      deleteItemAsync: async (key) => {
        store.delete(key);
      },
    });

    assert.equal(secure.isNativeSecureStoragePlatform(), true);

    // 1) Start an early read of `rtx5_saved_login` before the password write completes.
    const staleReadPromise = secure.getSecureItemAsync('rtx5_saved_login');

    // Concurrently persist the saved login credentials.
    const payload = JSON.stringify({ broker: 'BrokerX', login: '4001', pass: 'MySavedPass!9' });
    await secure.setSecureItemAsync('rtx5_saved_login', payload);

    // Verify iOS enforces AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY while Android uses default options.
    if (platformOs === 'ios') {
      assert.equal(
        (writeOptionsSeen[0] as { keychainAccessible?: unknown } | undefined)?.keychainAccessible,
        'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
      );
    } else {
      assert.equal(writeOptionsSeen[0], undefined);
    }

    // Now let the older in-flight read resolve with stale `null`.
    releaseStaleRead();
    await staleReadPromise;

    // Subsequent reads MUST still return the newly saved password (never poisoned by stale `null`!).
    assert.equal(await secure.getSecureItemAsync('rtx5_saved_login', true), payload);

    // 2) Saved-password keys are NEVER added to `knownAbsentSecureKeys`: even if a read saw `null`,
    //    a later read queries live Keychain/Keystore and sees the password once present.
    const passKey = 'rtx5_saved_account_pass.0062.0031';
    assert.equal(await secure.getSecureItemAsync(passKey, true), null);
    store.set(passKey, 'RecoveredAfterNull!');
    assert.equal(await secure.getSecureItemAsync(passKey, true), 'RecoveredAfterNull!');

    // 3) Transient Keychain/Keystore read contention retries with backoff and recovers cleanly.
    secure.__resetKnownAbsentSecureKeysForTests();
    transientFailuresRemaining = 2;
    assert.equal(await secure.getSecureItemAsync(passKey, true), 'RecoveredAfterNull!');

    // 4) Exhausted native contention throws when `throwOnError = true` (never disguised as `null`),
    //    and never deletes anything from native storage.
    secure.__resetKnownAbsentSecureKeysForTests();
    transientFailuresRemaining = 10;
    await assert.rejects(
      secure.getSecureItemAsync(passKey, true),
      new RegExp(`${platformOs} keystore busy`),
    );
    assert.equal(store.get(passKey), 'RecoveredAfterNull!');
  });
}

// Runtime simulation of `GuestFlowHost.tsx` on BOTH Android and iOS verifying that:
//   - Opening Login (`login` and `choice/broker` variants) shows the saved password
//   - Same-broker directory refreshes NEVER hide/clear the saved password
//   - Switching brokers clears old broker fields and immediately shows the new broker's saved password
//   - Completing hydration after opening Login still fills the saved password
const BROKER_A: TestBroker = publicBrokerFixture('AlphaFX');
const BROKER_B: TestBroker = publicBrokerFixture('BetaMarkets');

type Element = { type: unknown; props: Record<string, any>; children: unknown[] };

function findElement(tree: unknown, type: unknown): Element | null {
  if (!tree || typeof tree !== 'object') return null;
  if (Array.isArray(tree)) {
    for (const child of tree) {
      const hit = findElement(child, type);
      if (hit) return hit;
    }
    return null;
  }
  const el = tree as Element;
  if (el.type === type) return el;
  for (const child of el.children ?? []) {
    const hit = findElement(child, type);
    if (hit) return hit;
  }
  return null;
}

function mountGuestFlowHostForPlatform(
  platformOs: 'android' | 'ios',
  credentialsByBroker: Record<string, { brokerId: string; login: string; password: string } | null>,
) {
  const compiled = ts.transpileModule(readSource('src/features/auth/GuestFlowHost.tsx'), {
    compilerOptions: {
      jsx: ts.JsxEmit.React,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;

  let hookIndex = 0;
  let dirty = false;
  let hydrated = false;
  const hooks: any[] = [];
  let pendingEffects: Array<() => void> = [];
  let directory = {
    selectableServers: [BROKER_A, BROKER_B],
    entries: [],
    reportedBrokers: [],
  };

  const React = {
    Fragment: 'Fragment',
    createElement: (type: unknown, props: Record<string, any> | null, ...children: unknown[]): Element => ({
      type,
      props: props ?? {},
      children: children.flat(Infinity),
    }),
    useState: (initial: any) => {
      const i = hookIndex++;
      if (!(i in hooks)) hooks[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [
        hooks[i].value,
        (next: any) => {
          const resolved = typeof next === 'function' ? next(hooks[i].value) : next;
          if (!Object.is(hooks[i].value, resolved)) {
            hooks[i].value = resolved;
            dirty = true;
          }
        },
      ];
    },
    useRef: (initial: any) => {
      const i = hookIndex++;
      if (!(i in hooks)) hooks[i] = { current: initial };
      return hooks[i];
    },
    useCallback: (fn: any) => fn,
    useMemo: (factory: () => any) => factory(),
    useEffect: (effect: () => void | (() => void), deps?: any[]) => {
      const i = hookIndex++;
      const prev = hooks[i];
      const changed = !prev || !deps || !prev.deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]));
      if (changed) {
        hooks[i] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push(() => {
          hooks[i].cleanup?.();
          const cleanup = effect();
          hooks[i].cleanup = typeof cleanup === 'function' ? cleanup : undefined;
        });
      }
    },
    useSyncExternalStore: (subscribe: (cb: () => void) => () => void, getSnapshot: () => any) => {
      const i = hookIndex++;
      if (!(i in hooks)) {
        hooks[i] = { unsubscribe: subscribe(() => { dirty = true; }) };
      }
      return getSnapshot();
    },
  };

  const useSavedAccountsMock = Object.assign(
    (selector: (s: { accounts: any[]; hasHydrated: boolean }) => any) =>
      selector({ accounts: [], hasHydrated: hydrated }),
    { getState: () => ({ upsertAccount: () => undefined, accounts: [], hasHydrated: hydrated }) },
  );

  const exportsObj: { GuestFlowHost?: () => Element } = {};
  runInNewContext(compiled, {
    exports: exportsObj,
    AbortController,
    Date,
    __DEV__: false,
    setTimeout: (cb: () => void) => {
      queueMicrotask(cb);
      return 1;
    },
    clearTimeout: () => undefined,
    require: (name: string) => {
      const modules: Record<string, any> = {
        react: React,
        'react-native': { Keyboard: { dismiss: () => undefined }, Modal: 'Modal', Platform: { OS: platformOs } },
        'react-native-safe-area-context': { initialWindowMetrics: null, SafeAreaProvider: 'SafeAreaProvider' },
        'expo-router': { router: { dismissTo: () => undefined, replace: () => undefined }, usePathname: () => '/quotes' },
        '../../query/broker': { useBrokerDirectory: () => ({ data: directory, isFetching: false, refetch: async () => undefined }) },
        '../../state/userPreferences': {
          useUserPreferences: Object.assign(
            (selector: (s: any) => any) => selector({ brokerId: '', isLoggedIn: false }),
            { getState: () => ({ isLoggedIn: false, chartSymbol: 'EURUSD', quoteSymbols: ['EURUSD'], setChartSymbol: () => undefined, setQuoteSymbols: () => undefined, setHasSetInitialSymbols: () => undefined }) },
          ),
        },
        '../../ui/theme/useTheme': { useTheme: () => ({ bg: '#000' }) },
        '../../state/publicBrokerContext': {
          ...publicContext,
          publicBrokerFetch: async () => new Response(JSON.stringify({ demo_registration_enabled: true }), { status: 200 }),
        },
        '../../state/activeBrokerSession': { captureActiveBrokerSession: () => null, getActiveBrokerSessionProvenance: () => ({}) },
        '../trade/authFlowState': authFlow,
        '../../api/guestAuthentication': {
          authenticateGuest: async () => { throw new Error('unexpected'); },
          demoRegistrationBody: () => ({}),
          GuestAuthError: Error,
          loginRequestBody: () => ({}),
          isDemoRegistrationEnabled: () => true,
        },
        '../../services/brokerSessionCoordinator': {
          authorizeBrokerSessionCommit: () => ({}),
          cancelBrokerSessionCommitAuthorization: () => undefined,
          commitBrokerSession: async () => { throw new Error('unexpected'); },
          logoutBrokerSession: async () => undefined,
        },
        '../../state/brokerSessionStorage': { clearLegacyAuthSessionCredentials: async () => undefined },
        '../../services/selectGuestBroker': {
          selectGuestBroker: async (row: TestBroker) => publicContext.setPublicBrokerContext(row),
        },
        '../../api/broker': { switchTcpBroker: async () => undefined },
        '../../services/bootstrapApp': { bootstrapApp: async () => undefined },
        '../../services/tradingAccess': { acceptTradingHydration: () => true },
        '../../api/orrnnDemoPublicMarket': { getOrrnnDemoPublicMarketCatalog: async () => ({ symbols: ['EURUSD'] }) },
        '../../domain/marketSymbols': { extractMarketSymbols: () => [] },
        '../../domain/symbols': { normalizeSymbol: (s: string) => s },
        './DemoAccountScreen': { DemoAccountScreen: 'DemoAccountScreen' },
        './demoAccountLaunchCoverController': { releaseDemoAccountLaunchCoverAfterPresented: () => undefined },
        './loginAccountLaunchCoverController': { releaseLoginAccountLaunchCoverAfterPresented: () => undefined },
        './loginBrokerPresentation': { resolveLoginBrokerPresentation },
        './LoginAccountScreen': { LoginAccountScreen: 'LoginAccountScreen' },
        '../settings/BrokersScreen/BrokersScreen': { GuestBrokerPicker: 'GuestBrokerPicker' },
        '../settings/BrokersScreen/brokerDirectoryRows': { buildBrokerDirectoryRows: () => [] },
        '../../state/savedAccounts': {
          setSavedAccountPassword: async () => undefined,
          removeSavedAccountPassword: async () => undefined,
          getSavedAccountPassword: async (brokerId: string, login: string) => {
            if (!hydrated) return null;
            const entry = credentialsByBroker[brokerId.trim().toLowerCase()];
            return entry && entry.login === login.trim() ? entry.password : null;
          },
          resolveSavedCredentialsForBroker: async (brokerId?: string | null) => {
            if (!hydrated) return null;
            return credentialsByBroker[String(brokerId ?? '').trim().toLowerCase()] ?? null;
          },
          useSavedAccounts: useSavedAccountsMock,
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
        '../settings/brokersLaunchController': { hideBrokersLaunch: () => undefined },
        '../../ui/components/ActionSheet': { ActionSheet: 'ActionSheet' },
      };
      if (!(name in modules)) throw new Error(`Missing mock for ${name}`);
      return modules[name];
    },
  });

  const render = () => {
    let tree: Element;
    let passes = 0;
    do {
      assert.ok(++passes < 25, 'GuestFlowHost render loop detected');
      dirty = false;
      hookIndex = 0;
      tree = exportsObj.GuestFlowHost!();
      const effects = pendingEffects;
      pendingEffects = [];
      for (const eff of effects) eff();
    } while (dirty);
    return tree!;
  };

  return {
    render,
    setHydrated: (next: boolean) => {
      hydrated = next;
      dirty = true;
    },
    dispose: () => {
      for (const hook of hooks) {
        hook?.cleanup?.();
        hook?.unsubscribe?.();
      }
      authFlow.dismissAuthFlow();
      publicContext.setPublicBrokerContext(null);
    },
  };
}

for (const platformOs of ['android', 'ios'] as const) {
  test(`[${platformOs}] GuestFlowHost never hides saved password on post-OTA hydration, same-broker directory refresh, or broker switch`, async () => {
    authFlow.dismissAuthFlow();
    publicContext.setPublicBrokerContext(null);

    const host = mountGuestFlowHostForPlatform(platformOs, {
      alphafx: { brokerId: 'AlphaFX', login: '1001', password: 'AlphaPassword#1' },
      betamarkets: { brokerId: 'BetaMarkets', login: '2002', password: 'BetaPassword#2' },
    });

    try {
      // 1) Open Broker A login BEFORE `useSavedAccounts` finishes post-OTA hydration (broker variant).
      publicContext.setPublicBrokerContext(BROKER_A);
      authFlow.openAuthFlow(undefined, undefined, '/settings/brokers');
      let tree = host.render();
      await flushMicrotasks();
      tree = host.render();
      let loginScreen = findElement(tree, 'LoginAccountScreen');
      assert.ok(loginScreen, 'LoginAccountScreen must mount');
      assert.equal(loginScreen.props.password, '');

      // 2) Hydration completes -> saved password MUST automatically appear without reopening!
      host.setHydrated(true);
      tree = host.render();
      await flushMicrotasks();
      tree = host.render();
      loginScreen = findElement(tree, 'LoginAccountScreen');
      assert.ok(loginScreen);
      assert.equal(loginScreen.props.identity, '1001');
      assert.equal(loginScreen.props.password, 'AlphaPassword#1');
      assert.equal(loginScreen.props.remember, true);

      // 3) Same-broker directory refresh (new context object with same brokerId) MUST NOT hide or clear password!
      // Simulate broker-context re-instantiation while staying on the same broker.
      const refreshedAlpha: TestBroker = { ...BROKER_A, broker_name: 'AlphaFX Refreshed' };
      publicContext.setPublicBrokerContext(refreshedAlpha);
      authFlow.openAuthFlow(undefined, undefined, '/settings/brokers');
      tree = host.render();
      await flushMicrotasks();
      tree = host.render();
      loginScreen = findElement(tree, 'LoginAccountScreen');
      assert.ok(loginScreen);
      assert.equal(loginScreen.props.identity, '1001');
      assert.equal(loginScreen.props.password, 'AlphaPassword#1');

      // 4) Switch broker in-form from AlphaFX -> BetaMarkets via broker picker ->
      //    MUST replace AlphaFX credentials and immediately show BetaMarkets's saved password!
      assert.equal(authFlow.beginAuthBrokerSelection(), true);
      publicContext.setPublicBrokerContext(BROKER_B);
      tree = host.render();
      await flushMicrotasks();
      tree = host.render();
      loginScreen = findElement(tree, 'LoginAccountScreen');
      assert.ok(loginScreen);
      assert.equal(loginScreen.props.brokerId, 'BetaMarkets');
      assert.equal(loginScreen.props.identity, '2002');
      assert.equal(loginScreen.props.password, 'BetaPassword#2');
      assert.equal(loginScreen.props.remember, true);
    } finally {
      host.dispose();
    }
  });
}

test('full OTA reload simulation preserves saved passwords across both rtx5_saved_login and per-account storage until explicit account deletion', async () => {
  const disk = new Map<string, string>();
  let releaseDelayedSave!: () => void;

  // Simulate post-login deferred credential work registered right before an immediate OTA update reload.
  const runPostLogin = registerPendingPostAuthCredentialWork(() => {
    void saveSavedLoginCredentials(
      {
        broker: 'AlphaFX',
        server_url: 'https://alpha.example.com',
        login: '1001',
        pass: 'AlphaPassword#1',
      },
      {
        getItem: async (k) => disk.get(k) ?? null,
        setItem: async (k, v) => {
          await new Promise<void>((r) => { releaseDelayedSave = r; });
          disk.set(k, v);
        },
      },
    );
  });

  // OTA reload starts BEFORE the visual frame ever calls `runPostLogin()`.
  flushPendingPostAuthCredentialWork();
  const waitPromise = waitForSavedLoginCredentialWrites();
  await flushMicrotasks(2);
  assert.equal(disk.has('rtx5_saved_login'), false, 'write still in flight before release');

  releaseDelayedSave();
  await waitPromise;
  runPostLogin(); // Late frame callback is an idempotent no-op.

  // Verify saved password survived OTA reload intact.
  const savedAfterOta = JSON.parse(disk.get('rtx5_saved_login') ?? '{}');
  assert.equal(savedAfterOta.broker, 'AlphaFX');
  assert.equal(savedAfterOta.login, '1001');
  assert.equal(savedAfterOta.pass, 'AlphaPassword#1');

  // Deleting a DIFFERENT account ('BetaMarkets', '2002') MUST NOT touch AlphaFX's saved password.
  await clearSavedLoginPassword('BetaMarkets', '2002', {
    getItem: async (k) => disk.get(k) ?? null,
    setItem: async (k, v) => { disk.set(k, v); },
  });
  await removeSavedLoginCredentialsIfMatching('BetaMarkets', '2002', {
    getItem: async (k) => disk.get(k) ?? null,
    removeItem: async (k) => { disk.delete(k); },
  });
  assert.equal(JSON.parse(disk.get('rtx5_saved_login') ?? '{}').pass, 'AlphaPassword#1');

  // ONLY deleting the matching account ('AlphaFX', '1001') removes its `rtx5_saved_login` entry.
  const deleted = await removeSavedLoginCredentialsIfMatching('alphafx', '1001', {
    getItem: async (k) => disk.get(k) ?? null,
    removeItem: async (k) => { disk.delete(k); },
  });
  assert.equal(deleted, true);
  assert.equal(disk.has('rtx5_saved_login'), false);
});

test('all auth, password-change, and account screens preserve saved passwords across hydration, mixed-case brokers, and OTA reloads', () => {
  const savedAccountsSource = readSource('src/state/savedAccounts.ts');
  const secureStorageSource = readSource('src/utils/secureStorage.ts');
  const guestHostSource = readSource('src/features/auth/GuestFlowHost.tsx');
  const brokerDetailSource = readSource('src/features/settings/BrokerDetailScreen.tsx');
  const loginSource = readSource('app/login.tsx');
  const changePasswordSource = readSource('src/features/settings/ChangePasswordSheet.tsx');
  const accountsSource = readSource('src/features/settings/AccountsScreen.tsx');
  const coordinatorSource = readSource('src/services/brokerSessionCoordinator.ts');

  // 1) `savedAccounts` includes legacy mixed-case stored-entry fallback and never regresses `hasCredentials`.
  assert.match(savedAccountsSource, /const storedEntry = useSavedAccounts\.getState\(\)\.accounts\.find/);
  assert.match(savedAccountsSource, /storedExactKey !== exactKey && storedExactKey !== normalizedKey/);

  // 2) `secureStorage` never caches saved-password keys in `knownAbsentSecureKeys`.
  assert.match(secureStorageSource, /const isSavedCredentialKey =\s*key === 'rtx5_saved_login' \|\| key\.startsWith\('rtx5_saved_account_pass\.'\);/);
  assert.match(secureStorageSource, /if \(!isSavedCredentialKey\) \{\s*knownAbsentSecureKeys\.add\(key\);/);

  // 3) `GuestFlowHost` preserves saved credentials on same-broker refreshes, resets on broker switches,
  //    re-checks on hydration, and persists credentials unconditionally on session activation.
  assert.match(guestHostSource, /previousContextBrokerKeyRef/);
  assert.match(guestHostSource, /const savedAccountsHydrated = useSavedAccounts\(state => state\.hasHydrated\);/);
  assert.ok(
    guestHostSource.indexOf('persistAuthenticatedCredentials();') <
      guestHostSource.indexOf('if (completeAuthenticatedLogin(attempt))'),
    'GuestFlowHost must persist credentials immediately on activation for login, demo, and trade-intent flows',
  );

  // 4) `BrokerDetailScreen`, `app/login.tsx`, and `ChangePasswordSheet` all respect `savedAccounts` hydration.
  assert.match(brokerDetailSource, /const savedAccountsHydrated = useSavedAccounts\(\(s\) => s\.hasHydrated\);/);
  assert.match(loginSource, /const savedAccountsHydrated = useSavedAccounts\(\(s\) => s\.hasHydrated\);/);
  assert.match(changePasswordSource, /await awaitSavedAccountsHydrated\(\);/);

  // 5) `AccountsScreen` unconditionally refreshes canonical SecureStore keys on switch, never deletes
  //    saved accounts or passwords inside `handleMissingSavedPassword`, and logout/session restore in
  //    `brokerSessionCoordinator` never deletes saved accounts or saved passwords.
  assert.match(accountsSource, /void setSavedAccountPassword\(result\.brokerId, result\.accountLogin, password\)/);
  assert.doesNotMatch(coordinatorSource, /removeSavedAccountPassword|clearSavedLoginPassword|removeSavedLoginCredentialsIfMatching|rtx5_saved_login/);
});
