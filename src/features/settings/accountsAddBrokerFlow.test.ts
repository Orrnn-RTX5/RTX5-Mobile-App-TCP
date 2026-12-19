// ============================================================================
// TEST FILE: the "add account" flow that starts with the + button on the
// Accounts screen.
//
// THE FLOW: Accounts "+" -> Brokers list -> pick a broker -> login form
//
// WHAT MUST STAY TRUE:
// - A user who is already logged in stays logged in the whole time. Opening
// the login form for another broker must not log out or replace the
// current account.
// - A broker that is not reachable must not open the login form.
// - Pressing Back gives up the new login and keeps the old account.
//
// HOW THIS TEST WORKS (it is unusual):
// It does not copy the logic. It reads the REAL source files, cuts out the
// real event handler functions, and runs them in a small sandbox with fake
// helpers (a fake router, a fake alert...). So it tests the exact code that
// the app runs.
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// Read a file from disk.
import { readFileSync } from 'node:fs';

// Build a full file path.
import { resolve } from 'node:path';

// runInNewContext = run a piece of JavaScript in a separate sandbox.
import { runInNewContext } from 'node:vm';

// Node's test function.
import test from 'node:test';

// The TypeScript compiler, used here to read and convert source code.
import ts from 'typescript';

// The real "public broker context" state (which broker the guest is looking at).
import * as publicContext from '../../state/publicBrokerContext';

// The real functions that manage the active (logged-in) broker session.
import { activateBrokerSession, beginActiveBrokerSessionTransition, captureActiveBrokerSession, getActiveBrokerSessionEpoch, __resetActiveBrokerSessionForTests } from '../../state/activeBrokerSession';

// The real state of the login/registration flow.
import { beginAuthSubmission, dismissAuthFlow, getAuthFlowState, openAuthFlow, retainAuthEntryHandoff, setAuthProgress, showAuthForm } from '../trade/authFlowState';

// The real guest login API helpers.
import { authenticateGuest, loginRequestBody } from '../../api/guestAuthentication';

// Builder of fake broker data for tests.
import { publicBrokerFixture } from '../../testFixtures/publicBroker';

// Helper that turns a broker row into the "selection" object the detail screen needs.
import { toBrokerDetailLaunchSelection } from './brokerDetailLaunchController';

// Small helper: read a project file and return its text.
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// handler(): takes the real function called "name" out of the file "path" and
// returns a runnable copy. "scope" is the list of fake helpers it may use.
// Execute the actual event handlers rather than a parallel navigation model.
function handler(path: string, name: string, scope: Record<string, unknown>) {
  // Parse the file into a syntax tree.
  const source = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  // The code of the function will be stored here once it is found.
  let expression: ts.Expression | undefined;

  // Walk through every node of the tree.
  const visit = (node: ts.Node) => {
    // Is this node a variable with the wanted name?
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      // Take the value of the variable.
      expression = node.initializer;

      // If the value is a call like React.useCallback(fn, ...), take the fn inside.
      if (expression && ts.isCallExpression(expression)) expression = expression.arguments[0];
    }

    // Visit all the children of this node as well.
    ts.forEachChild(node, visit);
  };

  // Start the walk, then make sure the function was found.
  visit(source); assert.ok(expression, `missing handler ${name}`);

  // Convert the function from TypeScript to plain JavaScript.
  const compiled = ts.transpileModule(`exports.handler = ${expression.getText(source)};`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  // The compiled code will put the function into this object.
  const exports: { handler?: (...args: any[]) => void } = {};

  // Run the code in a sandbox that can only see "exports" and the fake helpers.
  runInNewContext(compiled, { exports, ...scope });

  // Give back the runnable function.
  return exports.handler!;
}

// setup(): builds one complete fake world for a test.
function setup() {
  // Start as a guest who is looking at broker "A".
  const originalContext = publicContext.setPublicBrokerContext(publicBrokerFixture('A'))!;

  // Log in to broker A as account 10001, with fake tokens.
  activateBrokerSession(beginActiveBrokerSessionTransition(), { ...originalContext.endpoints, accountLogin: '10001' }, { accessToken: 'token-A', refreshToken: 'refresh-A', expiresAt: '' });

  // Remember the active session and its version number (epoch), to compare later.
  const active = captureActiveBrokerSession(); const epoch = getActiveBrokerSessionEpoch();

  // Fake user preferences of a logged-in user.
  const preferences = { isLoggedIn: true, brokerId: 'A', accountLogin: '10001', quoteSymbols: ['EURUSD'] };

  // Two more brokers, B and C, that can be picked.
  const records = [publicBrokerFixture('B'), publicBrokerFixture('C')];

  // Compile the real "select guest broker" service.
  const compiledService = ts.transpileModule(read('src/services/selectGuestBroker.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  // Fake versions of the modules that this service imports.
  const modules: Record<string, unknown> = {
    // The broker directory answers with B and C.
    '../api/broker': { getBrokerDirectoryForBroker: async () => ({ selectableServers: records }) },
    '../state/publicBrokerContext': publicContext,
    '../state/activeBrokerSession': { captureActiveBrokerSession },
    '../state/userPreferences': { useUserPreferences: { getState: () => preferences } },
  };

  // The service functions will be stored here.
  const service: Record<string, any> = {};

  // Run the service in a sandbox. Any import that is not listed above fails the test.
  runInNewContext(compiledService, { exports: service, require: (id: string) => { assert.ok(id in modules, `unexpected broker selection dependency: ${id}`); return modules[id]; } });

  // "calls" records what happened. "pendingPushes" holds scheduled navigations.
  const calls: string[] = []; const pendingPushes: (() => void)[] = [];

  // State of the fake Brokers launch cover (shown or hidden, and its version).
  let snapshot = { visible: false, revision: 0 };

  // The callbacks given to the broker health gate are kept here.
  let health: { onAvailable: () => void; onUnavailable: () => void } | undefined;

  // Flags: is the route still mounted, and is the broker picker still focused.
  const routeMountedRef = { current: true }; const focusedRef = { current: true };

  // "scope" = all names that the real handlers can use.
  const scope: Record<string, any> = {
    // The real service and context functions, and the real openAuthFlow.
    ...service, ...publicContext, openAuthFlow,

    // Fake router: it only writes down where it was asked to go.
    router: { push: (path: string) => { calls.push(`push:${path}`); }, replace: (path: string) => { calls.push(`replace:${path}`); } },

    // Fake health gate: it only remembers the callbacks so the test can call them.
    selectedBrokerHealthGate: { run: (request: typeof health) => { health = request; return Promise.resolve(); } },

    // Fake Brokers launch controller.
    brokersLaunchController: { getSnapshot: () => snapshot, hide: () => { snapshot = { visible: false, revision: snapshot.revision + 1 }; } },

    // Fake "show the cover": returns the new version number.
    showBrokersLaunch: () => { snapshot = { visible: true, revision: snapshot.revision + 1 }; return snapshot.revision; },

    // Fake "hide the cover".
    hideBrokersLaunch: () => { snapshot = { visible: false, revision: snapshot.revision + 1 }; },

    // Fake scheduler: keeps the navigation for later and runs it only if the cover
    // is still visible and still the same version.
    scheduleBrokersLaunchNavigation: (revision: number, callback: () => void) => {
      pendingPushes.push(() => {
        if (snapshot.visible && snapshot.revision === revision) callback();
      });
    },

    // Fake "hide the Accounts layer": it only writes it down.
    hideSidebarDestination: () => { calls.push('hide:accounts'); },

    // The current path, and the two flags from above.
    pathnameRef: { current: '/settings/accounts' }, routeMountedRef, brokerPickerFocusedRef: focusedRef,

    // The broker list, and no outside "broker selected" callback.
    brokerDirectory: { selectableServers: records }, onSelectBroker: undefined,

    // Row presses are never ignored in this test.
    shouldIgnoreBrokerRowPress: () => false, cancelBrokerRowPressForScroll: () => {}, toBrokerDetailLaunchSelection,

    // Fake error text and fake alert box.
    SELECTED_BROKER_UNAVAILABLE_MESSAGE: 'Broker unavailable', Alert: { alert: () => { calls.push('alert'); } },
    Platform: { OS: 'web' },

    // Fake Login cover: it never shows anything here.
    // The pre-built Login copy is a visual stand-in only: no copy exists here,
    // and selection, routing and the session must behave exactly the same.
    getAuthFlowState, showLoginAccountLaunchCover: () => false, hideLoginAccountLaunchCover: () => false,
    TEMP_BT_USE_COVER: true, tempBtMark: () => {}, setTimeout: globalThis.setTimeout,
  };

  // Some handlers call the router by this other name.
  scope.routerInstance = scope.router;

  // Take the real openBrokerDetail handler out of the Brokers screen.
  scope.openBrokerDetail = handler('src/features/settings/BrokersScreen/BrokersScreen.tsx', 'openBrokerDetail', scope);

  // Take the real "+" handler out of the Accounts screen.
  const plus = handler('src/features/settings/AccountsScreen.tsx', 'handleConnectAccount', scope);

  // The three places where a broker can be picked. Each is a real handler:
  const pickers = {
    // the retained (kept alive) Brokers host,
    retained: handler('src/features/settings/BrokersLaunchHost.tsx', 'selectBroker', scope),

    // the fallback Brokers route,
    fallback: handler('app/settings/brokers.tsx', 'handleSelectBroker', scope),

    // and a row of the broker directory.
    directory: handler('src/features/settings/BrokersScreen/BrokersScreen.tsx', 'handleBrokerRowPress', scope),
  };

  // Builds a fake broker row for the given id.
  const broker = (id = 'B') => ({ brokerId: id, name: id, server: `${id} Server`, serverUrl: 'https://services.example.com', logoUrl: '', domain: 'services.example.com', selectable: true });

  // assertSession(): proves that the old login was not touched.
  const assertSession = () => {
    // The active session object is still the same one.
    assert.equal(captureActiveBrokerSession(), active);

    // Its version number did not change.
    assert.equal(getActiveBrokerSessionEpoch(), epoch);

    // The user preferences did not change.
    assert.deepEqual(preferences, { isLoggedIn: true, brokerId: 'A', accountLogin: '10001', quoteSymbols: ['EURUSD'] });

    // The router was never asked to replace the current page.
    assert.equal(calls.some(call => call.startsWith('replace:')), false);
  };

  // Give all the tools to the test.
  return { plus, pickers, broker, assertSession, calls, pendingPushes, health: () => health!, scope, routeMountedRef, focusedRef };
}

// After every test: close the login flow, clear the context and reset the session.
test.afterEach(() => { dismissAuthFlow(); publicContext.setPublicBrokerContext(null); __resetActiveBrokerSessionForTests(); });

// Run the same test three times, once for each place a broker can be picked.
for (const picker of ['retained', 'fallback', 'directory'] as const) {
  // TEST: logged-in user presses "+", picks broker B, and the form opens while
  // the old login stays.
  test(`signed-in Accounts plus -> ${picker} broker picker opens the account form without redirecting or logging out`, async t => {
    // Build the fake world.
    const flow = setup();

    // Press the "+" button.
    flow.plus();

    // Exactly one navigation to Brokers was scheduled.
    assert.equal(flow.pendingPushes.length, 1);

    // Pick broker B.
    flow.pickers[picker](flow.broker(), {});

    // The old session is still untouched.
    flow.assertSession();

    // The health gate reports that broker B is reachable.
    flow.health().onAvailable();

    // Wait one moment so the async steps can finish.
    // Flush the real async selection and its route/host callbacks.
    await new Promise(resolve => setImmediate(resolve));

    // The login flow now shows the choice screen
    assert.equal(getAuthFlowState().screen, 'choice');

    // for broker B.
    assert.equal(getAuthFlowState().context?.brokerId, 'B');

    // The old session is still untouched.
    flow.assertSession();

    // For the retained host only: now run the scheduled navigation.
    // A fast tap can open the form before the scheduled Brokers push.
    // Only the retained shell can be tapped before this push; other entries
    // already have a mounted Brokers route (which owns its cover removal).
    if (picker === 'retained') {
      // Run it.
      flow.pendingPushes[0]();

      // It must have pushed the Brokers route.
      assert.ok(flow.calls.includes('push:/settings/brokers'));
    }

    // The login flow keeps its entry point for the Brokers path.
    assert.equal(retainAuthEntryHandoff('/settings/brokers'), true);

    // Still the old session.
    flow.assertSession();

    // Keep the real network function to put it back later.
    const originalFetch = globalThis.fetch;

    // After the test, put the real one back.
    t.after(() => { globalThis.fetch = originalFetch; });

    // Fake network: every request is rejected as "wrong password" (status 401).
    globalThis.fetch = (async () => new Response('{"error":"INVALID_CREDENTIALS"}', { status: 401 })) as typeof fetch;

    // Show the login form and start a login attempt.
    showAuthForm('login'); const submission = beginAuthSubmission()!;

    // A login with a wrong password must fail.
    await assert.rejects(authenticateGuest(submission.state.context!, 'login', loginRequestBody('20001', 'wrong-password', 'B'), submission.signal));

    // Mark the attempt as failed but recoverable.
    setAuthProgress(submission.state.attempt, 'recoverable-error', 'Rejected');

    // A failed login for B still leaves the old session untouched.
    flow.assertSession();

    // Take the real "close" (Back) handler out of the guest flow host.
    const close = handler('src/features/auth/GuestFlowHost.tsx', 'close', {
      // Fake helpers for it.
      dismissAuthFlow, committedNamespace: { current: null }, authorization: { current: null },
      setIdentity: () => {}, setPassword: () => {}, setConfirmation: () => {}, setInvestorPassword: () => {},
      userEditedIdentityRef: { current: false }, userEditedPasswordRef: { current: false },
      cancelBrokerSessionCommitAuthorization: () => {},

      // Back must NOT log the user out. If logout is called, the test fails.
      captureActiveBrokerSession, logoutBrokerSession: () => assert.fail('Back must preserve the previously active account'),
    });

    // Press Back.
    close();

    // The login flow is back to its closed "guest" state.
    assert.equal(getAuthFlowState().screen, 'guest');

    // The running login request was cancelled.
    assert.equal(submission.signal.aborted, true);

    // And the old session is still untouched.
    flow.assertSession();
  });
}

// TEST: a broker that is not reachable, or an answer that arrives after the
// user left, must not open the login form.
test('unavailable brokers and callbacks after leaving the picker cannot open login or replace the session', async () => {
  // Again for each of the three pick places.
  for (const picker of ['retained', 'fallback', 'directory'] as const) {
    // Build the fake world and press "+".
    const flow = setup(); flow.plus();

    // Pick broker B.
    flow.pickers[picker](flow.broker(), {});

    // The health gate reports that the broker is NOT reachable.
    flow.health().onUnavailable();

    // The user must see an alert.
    assert.ok(flow.calls.includes('alert'));

    // The login form must not open.
    assert.equal(getAuthFlowState().screen, 'guest');

    // Now pretend the user left the picker: hide the cover...
    flow.scope.brokersLaunchController.hide();

    // ...and mark the route and the picker as gone.
    flow.routeMountedRef.current = false; flow.focusedRef.current = false;

    // A late "reachable" answer arrives after the user left.
    flow.health().onAvailable();

    // Wait one moment.
    await new Promise(resolve => setImmediate(resolve));

    // The login form must still not open.
    assert.equal(getAuthFlowState().screen, 'guest');

    // And the old session is still untouched.
    flow.assertSession();
  }
});
