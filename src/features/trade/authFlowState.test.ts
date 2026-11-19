// ============================================================================
// FILE: src/features/trade/authFlowState.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for the guest-to-authenticated state machine (Login, Demo
//   Registration, Broker Selection, and post-login Trade Intent handoff).
//   Protects quick-login completion, preserving a guest's Buy/Sell order draft
//   through login, aborting stale attempts on cancel or broker switch, and
//   handling route-entry handoffs cleanly across navigation transitions.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { beginAuthSubmission, beginAuthBrokerSelection, cancelAuthBrokerSelection, completeAuthenticatedFlow, completeAuthenticatedLogin, dismissAuthFlow, getAuthFlowState, isAuthAttemptCurrent, openAuthFlow, setAuthProgress, showAuthForm, retainAuthEntryHandoff } from './authFlowState';
import { setPublicBrokerContext } from '../../state/publicBrokerContext';
import { publicBrokerFixture } from '../../testFixtures/publicBroker';

test.beforeEach(() => { setPublicBrokerContext(publicBrokerFixture()); dismissAuthFlow(); });
test.afterEach(() => { dismissAuthFlow(); setPublicBrokerContext(null); });

// Verify plain login without a pending trade intent can mark the flow ready once hydration begins
test('plain login can reveal the dashboard before account hydration and completes once', () => {
  openAuthFlow(undefined, 'login');
  const submission = beginAuthSubmission()!;
  assert.equal(completeAuthenticatedLogin(submission.state.attempt), false, 'auth response is still pending');
  setAuthProgress(submission.state.attempt, 'hydrating');
  assert.equal(completeAuthenticatedLogin(submission.state.attempt), true);
  assert.equal(getAuthFlowState().screen, 'ready');
  assert.equal(getAuthFlowState().intent, null);
  assert.equal(completeAuthenticatedLogin(submission.state.attempt), false);
  assert.equal(completeAuthenticatedFlow(submission.state.attempt, true, false), null);
});

// Verify Buy/Sell trade intents and demo signups wait for full account hydration instead of short-circuiting
test('Buy/Sell and demo entry still wait for hydration; quick Login cannot consume their intent', () => {
  for (const form of ['login', 'demo'] as const) {
    dismissAuthFlow();
    openAuthFlow({ kind: 'market-order', symbol: 'EURUSD.pro', side: 'buy', volume: .02 }, form);
    const submission = beginAuthSubmission()!;
    setAuthProgress(submission.state.attempt, 'hydrating');
    assert.equal(completeAuthenticatedLogin(submission.state.attempt), false);
    assert.equal(getAuthFlowState().screen, 'hydrating');
    assert.equal(completeAuthenticatedFlow(submission.state.attempt, true, false)?.symbol, 'EURUSD.pro');
  }

  dismissAuthFlow(); openAuthFlow(undefined, 'demo');
  const demo = beginAuthSubmission()!; setAuthProgress(demo.state.attempt, 'hydrating');
  assert.equal(completeAuthenticatedLogin(demo.state.attempt), false);
});

// Verify dismissing the dialog or switching brokers invalidates an in-flight quick login completion
test('quick Login ignores cancelled attempts and broker changes', () => {
  openAuthFlow(undefined, 'login');
  const submission = beginAuthSubmission()!;
  setAuthProgress(submission.state.attempt, 'hydrating');
  dismissAuthFlow();
  assert.equal(completeAuthenticatedLogin(submission.state.attempt), false);
  openAuthFlow(undefined, 'login');
  const second = beginAuthSubmission()!; setAuthProgress(second.state.attempt, 'hydrating');
  setPublicBrokerContext(publicBrokerFixture('Other'));
  assert.equal(completeAuthenticatedLogin(second.state.attempt), false);
  assert.equal(getAuthFlowState().screen, 'guest');
});

// Verify picking a new broker aborts the old attempt, clears errors/intents, and returns to the same form
test('explicit broker selection returns to the requested form and invalidates previous attempts', () => {
  for (const form of ['login', 'demo'] as const) {
    dismissAuthFlow(); openAuthFlow({ kind: 'market-order', symbol: 'EURUSD', side: 'buy' }, form);
    const submission = beginAuthSubmission()!;
    assert.equal(beginAuthBrokerSelection(), false, 'an in-flight submission cannot open the picker');
    setAuthProgress(submission.state.attempt, 'recoverable-error', 'Retry');
    assert.equal(beginAuthBrokerSelection(), true);
    assert.equal(submission.signal.aborted, true);
    assert.equal(beginAuthSubmission(), null);
    assert.equal(getAuthFlowState().intent, null);
    assert.equal(getAuthFlowState().error, '');
    setPublicBrokerContext(publicBrokerFixture('Selected'));
    assert.equal(getAuthFlowState().screen, form);
    assert.equal(getAuthFlowState().context?.brokerId, 'Selected');
    assert.equal(isAuthAttemptCurrent(submission.state.attempt), false);
    cancelAuthBrokerSelection();
    assert.equal(getAuthFlowState().screen, form);
  }
});

// Verify cancelling the broker picker returns to the form while dismissing blocks late selections from reopening it
test('picker cancellation restores the form and dismissal prevents a late selection from reopening it', () => {
  openAuthFlow(undefined, 'login');
  const original = getAuthFlowState().context;
  assert.equal(beginAuthBrokerSelection(), true);
  cancelAuthBrokerSelection();
  assert.equal(getAuthFlowState().screen, 'login');
  assert.equal(getAuthFlowState().context, original);
  assert.equal(beginAuthBrokerSelection(), true);
  dismissAuthFlow();
  setPublicBrokerContext(publicBrokerFixture('Late'));
  cancelAuthBrokerSelection();
  assert.equal(getAuthFlowState().screen, 'guest');
});

// Verify repeated Buy/Sell taps keep the first trade draft, block concurrent submits, and return the draft once
test('repeated taps preserve the first draft and duplicate submissions are blocked', () => {
  openAuthFlow({ kind: 'market-order', symbol: 'EURUSD.pro', side: 'buy', volume: .02 });
  openAuthFlow({ kind: 'market-order', symbol: 'OTHER', side: 'sell', volume: 1 });
  assert.equal(getAuthFlowState().intent?.symbol, 'EURUSD.pro'); showAuthForm('demo');
  const submission = beginAuthSubmission()!; assert.equal(beginAuthSubmission(), null);
  setAuthProgress(submission.state.attempt, 'hydrating');
  assert.equal(completeAuthenticatedFlow(submission.state.attempt, false, false), null);
  const draft = completeAuthenticatedFlow(submission.state.attempt, true, false);
  assert.equal(draft?.symbol, 'EURUSD.pro'); assert.equal(draft?.volume, .02);
  assert.equal(completeAuthenticatedFlow(submission.state.attempt, true, false), null);
});

// Verify non-order intents and read-only investor logins never produce an executable market-order draft
test('plain Login, generic New Order, close/modify/bulk and investor sessions produce no draft', () => {
  for (const intent of [undefined, { kind: 'order-ticket' }, { kind: 'position-action', symbol: 'EURUSD', side: 'buy' }, { kind: 'bulk-action', symbol: 'EURUSD', side: 'buy' }] as const) {
    dismissAuthFlow(); openAuthFlow(intent, 'login'); const submission = beginAuthSubmission()!;
    setAuthProgress(submission.state.attempt, 'hydrating'); assert.equal(completeAuthenticatedFlow(submission.state.attempt, true, false), null);
  }

  dismissAuthFlow(); openAuthFlow({ kind: 'market-order', symbol: 'EURUSD', side: 'sell' }, 'login'); const submission = beginAuthSubmission()!;
  setAuthProgress(submission.state.attempt, 'hydrating'); assert.equal(completeAuthenticatedFlow(submission.state.attempt, true, true), null);
});

// Verify dismissing auth or switching brokers aborts pending requests and clears stored trade intents
test('Back/dismissal and broker switching invalidate results and clear intents', () => {
  openAuthFlow({ kind: 'market-order', symbol: 'EURUSD', side: 'buy' }, 'login');
  const submission = beginAuthSubmission()!; dismissAuthFlow();
  assert.equal(submission.signal.aborted, true); assert.equal(isAuthAttemptCurrent(submission.state.attempt), false); assert.equal(getAuthFlowState().intent, null);
  openAuthFlow(undefined, 'login'); const second = beginAuthSubmission()!;
  setPublicBrokerContext(publicBrokerFixture('Other'));
  assert.equal(second.signal.aborted, true); assert.equal(completeAuthenticatedFlow(second.state.attempt, true, false), null);
});

// Verify a demo entry opened from /register-entry survives its transition back to Quotes but not other routes
test('Demo entry remains open when the child opens before the root entry-route effect', () => {
  openAuthFlow(undefined, 'demo', '/register-entry');
  const attempt = getAuthFlowState().attempt;
  assert.equal(retainAuthEntryHandoff('/register-entry'), true);
  assert.equal(getAuthFlowState().screen, 'demo');
  assert.equal(retainAuthEntryHandoff('/(tabs)/quotes'), true);
  assert.equal(getAuthFlowState().attempt, attempt);
  assert.equal(getAuthFlowState().intent, null);
  assert.equal(retainAuthEntryHandoff('/settings'), false);
});

// Verify entry-route handoff still succeeds once if React batches straight to /quotes without intermediate paths
test('entry replacement remains owned when React coalesces the intermediate pathname', () => {
  for (const path of ['/login', '/register', '/register-entry', '/settings/broker-detail']) {
    dismissAuthFlow(); openAuthFlow(undefined, 'login', path);
    assert.equal(retainAuthEntryHandoff('/quotes'), true);
    assert.equal(retainAuthEntryHandoff('/quotes'), false, 'handoff is consumed once');
  }
});

// Verify opening Login right after logout aborts any prior submission and deduplicates when /login mounts
test('logout can reveal Login before its route mounts without retaining an old submission or draft', () => {
  openAuthFlow({ kind: 'market-order', symbol: 'EURUSD', side: 'buy' }, 'login');
  const oldSubmission = beginAuthSubmission()!;
  dismissAuthFlow();
  openAuthFlow(undefined, 'login', '/login');
  assert.equal(oldSubmission.signal.aborted, true);
  assert.equal(isAuthAttemptCurrent(oldSubmission.state.attempt), false);
  assert.equal(getAuthFlowState().screen, 'login');
  assert.equal(getAuthFlowState().intent, null);
  const attempt = getAuthFlowState().attempt;
  assert.equal(retainAuthEntryHandoff('/login'), true);
  openAuthFlow(undefined, 'login', '/login');
  assert.equal(getAuthFlowState().attempt, attempt, 'the route must not open a second login flow');
  assert.equal(retainAuthEntryHandoff('/quotes'), true);
});

// Verify navigating to another tab after the Quotes handoff finishes revokes retention and aborts submission
test('normal navigation cancels a submission after its entry handoff completes', () => {
  openAuthFlow(undefined, 'login', '/login');
  const submission = beginAuthSubmission()!;
  assert.equal(retainAuthEntryHandoff('/quotes'), true);
  assert.equal(isAuthAttemptCurrent(submission.state.attempt), true);
  assert.equal(retainAuthEntryHandoff('/history'), false);
  dismissAuthFlow();
  assert.equal(submission.signal.aborted, true);
  assert.equal(isAuthAttemptCurrent(submission.state.attempt), false);
});

// Verify dismissing or switching brokers immediately cancels any unfinished route-entry handoff
test('Back and broker switches revoke an unfinished entry handoff', () => {
  openAuthFlow(undefined, 'demo', '/register-entry');
  dismissAuthFlow();
  assert.equal(retainAuthEntryHandoff('/quotes'), false);
  openAuthFlow(undefined, 'login', '/login');
  setPublicBrokerContext(publicBrokerFixture('Other'));
  assert.equal(retainAuthEntryHandoff('/quotes'), false);
  assert.equal(getAuthFlowState().screen, 'guest');
});

// Verify an auth flow started from a trading guard (not an entry route) does not claim route-handoff exemption
test('a root trading guard does not exempt arbitrary auth routes from disposal', () => {
  openAuthFlow({ kind: 'market-order', symbol: 'EURUSD', side: 'buy' }, 'login');
  assert.equal(retainAuthEntryHandoff('/login'), false);
  assert.equal(retainAuthEntryHandoff('/quotes'), false);
  dismissAuthFlow();
  assert.equal(getAuthFlowState().intent, null);
});

// Verify opening the broker choice screen from Accounts retains /settings/brokers without exempting Quotes
test('Accounts plus can open broker options before the pending Brokers push commits', () => {
  openAuthFlow(undefined, undefined, '/settings/brokers');
  const attempt = getAuthFlowState().attempt;
  assert.equal(getAuthFlowState().screen, 'choice');
  assert.equal(retainAuthEntryHandoff('/settings/brokers'), true);
  assert.equal(getAuthFlowState().attempt, attempt);
  showAuthForm('login');
  const submission = beginAuthSubmission()!;
  assert.equal(retainAuthEntryHandoff('/(tabs)/quotes'), false, 'only successful login should navigate to Quotes');
  assert.equal(retainAuthEntryHandoff('/settings/accounts'), false);
  dismissAuthFlow();
  assert.equal(submission.signal.aborted, true);
});
