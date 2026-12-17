// ============================================================================
// FILE: src/state/userPreferences/oneClickPerAccount.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Runs the real user-preferences store in Node and proves the One-Click
//   risk popup appears AT MOST ONCE per trading account:
//
//     1. A brand-new account starts with One-Click OFF and no acceptance.
//     2. Accepting One-Click saves that acceptance for that account only.
//     3. Closing and reopening the app (saved state -> logout -> login, the
//        same path the app takes on cold start) does NOT show it again.
//     4. Logging out and logging back in does NOT show it again.
//     5. Turning One-Click OFF and back ON does NOT show it again.
//     6. A different account DOES see the one-time popup.
//     7. Rejecting the popup leaves that account un-accepted.
//     8. Switching back to the first account keeps its acceptance.
//     9. Old saved states from before per-account tracking still work.
//
// The phone-only native modules (React Native, AsyncStorage, SecureStore)
// are replaced with tiny in-memory stand-ins below so the real store code
// can run under Node. Only the store logic is under test here.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Node module loader access, used to swap native-only modules for stand-ins.
import Module, { createRequire } from 'node:module';

// Built-in Node.js test runner.
import test from 'node:test';

// Stable `brokerId:accountLogin` key builder shared with the real store.
import { buildAccountEnvironmentKey } from '../../domain/accountType';

// In-memory stand-in for the phone's AsyncStorage disk.
const memoryStorage = new Map<string, string>();

// In-memory AsyncStorage replacement with the same promise-based shape the app uses.
const asyncStorageStub = {
  __esModule: true,
  default: {
    getItem: async (key: string) => memoryStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      memoryStorage.set(key, value);
    },
    removeItem: async (key: string) => {
      memoryStorage.delete(key);
    },
    clear: async () => {
      memoryStorage.clear();
    },
    getAllKeys: async () => [...memoryStorage.keys()],
    multiGet: async (keys: string[]) => keys.map((key) => [key, memoryStorage.get(key) ?? null]),
    multiSet: async (pairs: Array<[string, string]>) => {
      pairs.forEach(([key, value]) => memoryStorage.set(key, value));
    },
    multiRemove: async (keys: string[]) => {
      keys.forEach((key) => memoryStorage.delete(key));
    },
  },
};

// Minimal React Native stand-in: the store graph only reads `Platform.OS`.
const reactNativeStub = {
  Platform: {
    OS: 'android',
    select: (options: Record<string, unknown>) => options.android ?? options.default,
  },
};

// Minimal SecureStore stand-in: nothing is stored, reads always miss.
const secureStoreStub = {
  __esModule: true,
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'after-first-unlock-this-device-only',
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
};

// Minimal expo-modules-core stand-in used lazily by the trade sound engine.
const expoModulesCoreStub = {
  requireOptionalNativeModule: () => null,
  requireNativeModule: () => ({}),
};

// Loader swap table: native-only package name -> stand-in module.
const nativeModuleStubs: Record<string, unknown> = {
  'react-native': reactNativeStub,
  '@react-native-async-storage/async-storage': asyncStorageStub,
  'expo-secure-store': secureStoreStub,
  'expo-modules-core': expoModulesCoreStub,
};

// Install the loader swap BEFORE loading the real store, then restore nothing:
// every later native-only require in this test process gets the stand-in.
const moduleInternals = Module as any;
const originalLoad = moduleInternals._load;
moduleInternals._load = function patchedLoad(request: string, parent: unknown, isMain: boolean, ...rest: unknown[]) {
  if (Object.prototype.hasOwnProperty.call(nativeModuleStubs, request)) {
    return nativeModuleStubs[request];
  }
  return originalLoad.call(this, request, parent, isMain, ...rest);
};

// Load the real store through the swap (a static import would run too early).
const nodeRequire = createRequire(import.meta.url);
const {
  useUserPreferences,
  normalizePersistedUserPreferencesState,
  flushUserPreferencesPersistence,
} = nodeRequire('./store') as any;

// Storage key the real store writes its saved envelope under.
const PREFERENCES_STORAGE_KEY = 'rtx5-user-preferences-v2';

// Token bundle passed to every test login (never read back by these tests).
const TEST_TOKENS = { access_token: 'test-access', refresh_token: 'test-refresh', expires_at: '2999-01-01' };

// Account identity used in the scenarios below.
const BROKER_A = 'broker-a';
const BROKER_B = 'broker-b';
const ACCOUNT_A_LOGIN = '1001';
const ACCOUNT_B_LOGIN = '2002';
const KEY_A = buildAccountEnvironmentKey(BROKER_A, ACCOUNT_A_LOGIN);
const KEY_B = buildAccountEnvironmentKey(BROKER_A, ACCOUNT_B_LOGIN);
const KEY_A_OTHER_BROKER = buildAccountEnvironmentKey(BROKER_B, ACCOUNT_A_LOGIN);

// Clears the store back to a fresh-install shape (no account, no One-Click history).
const resetStore = () => {
  useUserPreferences.setState({
    isLoggedIn: false,
    accountDetails: null,
    brokerId: '',
    brokerServerUrl: '',
    accountType: 'unknown',
    accountEnvironmentSource: 'unknown',
    accountEnvironmentKey: '',
    isDemoAccount: false,
    oneClickAccepted: false,
    oneClickDisclaimerAccepted: false,
    oneClickDisclaimerAcceptedByAccount: {},
    oneClickEnabledByAccount: {},
  });
};

// Logs in through the real store action, exactly like the app does.
const loginAs = (loginId: string, brokerId: string) => {
  useUserPreferences.getState().login(loginId, 'Test User', 'Test Server', TEST_TOKENS, brokerId);
};

// Reads the live store snapshot in one call.
const snapshot = () => useUserPreferences.getState();

// The Chart toolbar rule in one line: show the popup only while this account
// has not accepted the disclaimer yet.
const popupWouldShow = () => !snapshot().oneClickDisclaimerAccepted;

// Saves the current store to the in-memory disk and returns the saved fields,
// mimicking what partialize + AsyncStorage hold between app launches.
const flushAndReadPersistedState = async () => {
  await flushUserPreferencesPersistence();
  const raw = memoryStorage.get(PREFERENCES_STORAGE_KEY);
  assert.ok(raw, 'preferences envelope must be written to storage');
  return (JSON.parse(raw as string) as any).state;
};

// Steps 1-8: one continuous story across two accounts and several restarts.
test('one-click disclaimer is shown at most once per account', async () => {
  // Start from a clean install.
  resetStore();

  // Step 1: first login for Account A starts OFF with no acceptance, so the popup WOULD show.
  loginAs(ACCOUNT_A_LOGIN, BROKER_A);
  assert.equal(snapshot().oneClickAccepted, false, 'step 1: fresh account starts with One-Click OFF');
  assert.equal(snapshot().oneClickDisclaimerAccepted, false, 'step 1: fresh account has not accepted');
  assert.equal(popupWouldShow(), true, 'step 1: fresh account sees the one-time popup');

  // Step 2: accepting (the same two calls the Chart accept button makes)
  // records acceptance and ON state for Account A only.
  snapshot().setOneClickDisclaimerAccepted(true);
  snapshot().setOneClickAccepted(true);
  assert.equal(snapshot().oneClickAccepted, true, 'step 2: accepting turns One-Click ON');
  assert.equal(snapshot().oneClickDisclaimerAccepted, true, 'step 2: accepting records acceptance');
  assert.equal(snapshot().oneClickDisclaimerAcceptedByAccount[KEY_A], true, 'step 2: acceptance saved per account');
  assert.equal(snapshot().oneClickEnabledByAccount[KEY_A], true, 'step 2: ON state saved per account');
  assert.equal(popupWouldShow(), false, 'step 2: popup hidden after accepting');

  // Step 3: close & reopen the app. The saved fields are normalized, the store
  // is wiped, then — like restoreBrokerSession on cold start — logout + login.
  const persistedBeforeRestart = await flushAndReadPersistedState();
  const normalizedAfterRestart = normalizePersistedUserPreferencesState(persistedBeforeRestart);
  resetStore();
  useUserPreferences.setState(normalizedAfterRestart);
  snapshot().logout();
  loginAs(ACCOUNT_A_LOGIN, BROKER_A);
  assert.equal(snapshot().oneClickDisclaimerAccepted, true, 'step 3: acceptance survives app restart');
  assert.equal(snapshot().oneClickAccepted, true, 'step 3: ON state survives app restart');
  assert.equal(popupWouldShow(), false, 'step 3: popup does NOT show again after restart');

  // Step 4: explicit logout + login to the same account keeps acceptance,
  // and logout itself must not erase the per-account records.
  snapshot().logout();
  assert.equal(snapshot().oneClickDisclaimerAcceptedByAccount[KEY_A], true, 'step 4: logout keeps per-account acceptance');
  assert.equal(snapshot().oneClickEnabledByAccount[KEY_A], true, 'step 4: logout keeps per-account ON state');
  loginAs(ACCOUNT_A_LOGIN, BROKER_A);
  assert.equal(snapshot().oneClickDisclaimerAccepted, true, 'step 4: acceptance survives logout/login');
  assert.equal(snapshot().oneClickAccepted, true, 'step 4: ON state survives logout/login');
  assert.equal(popupWouldShow(), false, 'step 4: popup does NOT show again after logout/login');

  // Step 5: turning One-Click OFF keeps acceptance; restart + login keeps the
  // OFF choice, and toggling back ON goes straight through with no popup.
  snapshot().setOneClickAccepted(false);
  assert.equal(snapshot().oneClickAccepted, false, 'step 5: turning OFF works');
  assert.equal(snapshot().oneClickDisclaimerAccepted, true, 'step 5: turning OFF keeps acceptance');
  snapshot().logout();
  loginAs(ACCOUNT_A_LOGIN, BROKER_A);
  assert.equal(snapshot().oneClickAccepted, false, 'step 5: OFF choice survives logout/login');
  assert.equal(snapshot().oneClickDisclaimerAccepted, true, 'step 5: acceptance survives turning OFF');
  assert.equal(popupWouldShow(), false, 'step 5: re-enabling needs no popup');

  // The Chart toolbar toggle with an accepted disclaimer flips directly.
  snapshot().setOneClickAccepted(!snapshot().oneClickAccepted);
  assert.equal(snapshot().oneClickAccepted, true, 'step 5: toggling back ON works without a popup');
  assert.equal(snapshot().oneClickEnabledByAccount[KEY_A], true, 'step 5: ON state saved again per account');

  // Step 6: a different account (new login, same broker) starts fresh and
  // DOES see the one-time popup, while Account A records stay intact.
  snapshot().logout();
  loginAs(ACCOUNT_B_LOGIN, BROKER_A);
  assert.equal(snapshot().oneClickAccepted, false, 'step 6: new account starts OFF');
  assert.equal(snapshot().oneClickDisclaimerAccepted, false, 'step 6: new account has not accepted');
  assert.equal(popupWouldShow(), true, 'step 6: new account sees the popup once');
  assert.equal(snapshot().oneClickDisclaimerAcceptedByAccount[KEY_A], true, 'step 6: Account A acceptance intact');

  // The same login number on a DIFFERENT broker is also a different account.
  snapshot().logout();
  loginAs(ACCOUNT_A_LOGIN, BROKER_B);
  assert.equal(snapshot().oneClickAccepted, false, 'step 6: same login on another broker starts OFF');
  assert.equal(snapshot().oneClickDisclaimerAccepted, false, 'step 6: same login on another broker has not accepted');
  assert.equal(popupWouldShow(), true, 'step 6: other-broker account sees the popup once');

  // Back to Account B for the reject step.
  snapshot().logout();
  loginAs(ACCOUNT_B_LOGIN, BROKER_A);

  // Step 7: rejecting the popup (the Chart cancel button calls) leaves
  // Account B un-accepted, so it would still see the popup next time.
  snapshot().setOneClickDisclaimerAccepted(false);
  snapshot().setOneClickAccepted(false);
  assert.equal(snapshot().oneClickDisclaimerAccepted, false, 'step 7: rejecting leaves Account B un-accepted');
  assert.equal(snapshot().oneClickAccepted, false, 'step 7: rejecting keeps One-Click OFF');
  assert.equal(snapshot().oneClickDisclaimerAcceptedByAccount[KEY_B], undefined, 'step 7: no acceptance saved for Account B');
  assert.equal(popupWouldShow(), true, 'step 7: Account B still gets its one-time popup');

  // Step 8: switching back to Account A restores its acceptance and ON state.
  snapshot().logout();
  loginAs(ACCOUNT_A_LOGIN, BROKER_A);
  assert.equal(snapshot().oneClickDisclaimerAccepted, true, 'step 8: Account A acceptance restored after switching back');
  assert.equal(snapshot().oneClickAccepted, true, 'step 8: Account A ON state restored after switching back');
  assert.equal(popupWouldShow(), false, 'step 8: no popup when returning to Account A');
  assert.equal(snapshot().oneClickDisclaimerAcceptedByAccount[KEY_A_OTHER_BROKER], undefined, 'step 8: other-broker account untouched');
});

// Step 9: saved states written before per-account tracking existed.
test('legacy persisted one-click state migrates into per-account records', () => {
  // Start from a clean install.
  resetStore();

  // An upgrading user who had already accepted (both scalar flags true, no
  // per-account maps yet) gets the acceptance seeded for their account.
  const legacyKey = buildAccountEnvironmentKey(BROKER_A, '3003');
  const migrated = normalizePersistedUserPreferencesState({
    brokerId: BROKER_A,
    brokerServerUrl: 'https://broker-a.example',
    isLoggedIn: true,
    accountDetails: {
      id: '3003',
      name: 'Legacy User',
      server: 'Test Server',
      credentials: { accessToken: 'token', refreshToken: 'refresh', expiresAt: '2999-01-01' },
    },
    oneClickAccepted: true,
    oneClickDisclaimerAccepted: true,
  });
  assert.equal(migrated.oneClickAccepted, true, 'step 9: legacy accepted state stays ON');
  assert.equal(migrated.oneClickDisclaimerAccepted, true, 'step 9: legacy acceptance kept');
  assert.equal(migrated.oneClickDisclaimerAcceptedByAccount[legacyKey], true, 'step 9: acceptance seeded per account');
  assert.equal(migrated.oneClickEnabledByAccount[legacyKey], true, 'step 9: ON state seeded per account');

  // The seeded record survives the cold-start logout + login path.
  useUserPreferences.setState(migrated);
  snapshot().logout();
  loginAs('3003', BROKER_A);
  assert.equal(snapshot().oneClickDisclaimerAccepted, true, 'step 9: migrated acceptance survives logout/login');
  assert.equal(snapshot().oneClickAccepted, true, 'step 9: migrated ON state survives logout/login');

  // Accepted before but currently OFF: acceptance is preserved, OFF is preserved.
  const acceptedButOff = normalizePersistedUserPreferencesState({
    brokerId: BROKER_A,
    accountDetails: { id: '5005', name: 'Off User', server: 'Test Server' },
    oneClickAccepted: false,
    oneClickDisclaimerAccepted: true,
  });
  assert.equal(acceptedButOff.oneClickAccepted, false, 'step 9: accepted-but-off stays OFF');
  assert.equal(acceptedButOff.oneClickDisclaimerAccepted, true, 'step 9: accepted-but-off keeps acceptance');
  assert.equal(
    acceptedButOff.oneClickEnabledByAccount[buildAccountEnvironmentKey(BROKER_A, '5005')],
    false,
    'step 9: accepted-but-off seeds the OFF choice',
  );

  // The legacy broken half-state (ON without acceptance) still normalizes to OFF.
  const halfState = normalizePersistedUserPreferencesState({
    brokerId: BROKER_A,
    accountDetails: { id: '4004', name: 'Half User', server: 'Test Server' },
    oneClickAccepted: true,
    oneClickDisclaimerAccepted: false,
  });
  assert.equal(halfState.oneClickAccepted, false, 'step 9: half-state normalizes to OFF');
  assert.equal(halfState.oneClickDisclaimerAccepted, false, 'step 9: half-state has no acceptance');
  assert.equal(
    halfState.oneClickDisclaimerAcceptedByAccount[buildAccountEnvironmentKey(BROKER_A, '4004')],
    undefined,
    'step 9: half-state seeds no acceptance',
  );

  // Garbage entries in saved maps are cleaned: blank keys and non-true /
  // non-boolean values are dropped, real records survive.
  const sanitized = normalizePersistedUserPreferencesState({
    oneClickDisclaimerAcceptedByAccount: { ' broker-a:1001 ': true, '': true, 'broker-a:2002': 'yes' },
    oneClickEnabledByAccount: { 'broker-a:1001': false, 'broker-a:2002': 'no' },
  });
  assert.deepEqual(
    sanitized.oneClickDisclaimerAcceptedByAccount,
    { 'broker-a:1001': true },
    'step 9: disclaimer map keeps only trimmed true records',
  );
  assert.deepEqual(
    sanitized.oneClickEnabledByAccount,
    { 'broker-a:1001': false },
    'step 9: enabled map keeps only boolean records',
  );
});
