// ============================================================================
// FILE: src/features/auth/investorReadOnlyLoginModal.test.ts
//
// Unit and source-contract tests for the Read-Only Login (Investor Password)
// confirmation popup across all login flows (GuestFlowHost, BrokerDetailScreen,
// app/login.tsx, and AccountsScreen) on both Android and iOS.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { formatInvestorLoginAccountSubtitle } from './investorReadOnlyLoginModel';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('formatInvestorLoginAccountSubtitle formats Account #<login> · <broker> cleanly', () => {
  assert.equal(
    formatInvestorLoginAccountSubtitle('200005', 'Flexy Markets'),
    'Account #200005 · Flexy Markets',
  );
  assert.equal(
    formatInvestorLoginAccountSubtitle(' 10042 ', '  Orrnn Markets  '),
    'Account #10042 · Orrnn Markets',
  );
  assert.equal(formatInvestorLoginAccountSubtitle('200005', ''), 'Account #200005');
  assert.equal(formatInvestorLoginAccountSubtitle('', 'Flexy Markets'), 'Flexy Markets');
  assert.equal(formatInvestorLoginAccountSubtitle('', ''), '');
});

test('InvestorReadOnlyLoginModal matches required copy, Dark/Light parity, iOS inline mode, and zero-worklet Android safety', () => {
  const modalSource = readSource('src/features/auth/InvestorReadOnlyLoginModal.tsx');

  // Exact user-facing copy matching the RTX5 Read-Only Login (Investor Password) dialog.
  assert.match(modalSource, /Read-Only Login \(Investor Password\)/);
  assert.match(modalSource, /You entered an Investor Password \(Read-Only\)\./);
  assert.match(
    modalSource,
    /Trading is disabled with this password\. You can view charts, open positions, and history, but you cannot place, edit, or close any trades\./,
  );
  assert.match(modalSource, /To place trades, please log in using your Master Password\./);
  assert.match(modalSource, /Are you sure you want to log in with the Investor Password\?/);
  assert.match(modalSource, /No, Use Master Password/);
  assert.match(modalSource, /Yes, Log in \(Read-Only\)/);

  // Zero Reanimated worklets (legacy Android Build #102 safe) & offscreen alpha compositing disabled.
  assert.doesNotMatch(modalSource, /react-native-reanimated/);
  assert.match(modalSource, /useNativeDriver:\s*true/);
  assert.match(modalSource, /needsOffscreenAlphaCompositing=\{false\}/);

  // Supports both Dark and Light theme palettes, safe-area insets, narrow-screen button stacking, and OVERLAY_MODAL_PROPS.
  assert.match(modalSource, /useIsDarkTheme/);
  assert.match(modalSource, /useSafeAreaInsets/);
  assert.match(modalSource, /stackButtons/);
  assert.match(modalSource, /\.\.\.OVERLAY_MODAL_PROPS/);
  assert.match(modalSource, /if \(inline\)/);
  assert.match(modalSource, /signal\.addEventListener\('abort'/);
});

test('all 4 login flows gate investor read-only confirmation strictly before commitBrokerSession and avoid stacked iOS modals', () => {
  const flows = [
    {
      path: 'src/features/auth/GuestFlowHost.tsx',
      expectInline: true,
      guardPattern: /if \(operation\.state\.form === 'login' && session\.investor\)/,
    },
    {
      path: 'src/features/settings/BrokerDetailScreen.tsx',
      expectInline: false,
      guardPattern: /if \(isInvestorLogin\)/,
    },
    {
      path: 'app/login.tsx',
      expectInline: false,
      guardPattern: /if \(isInvestorLogin\)/,
    },
    {
      path: 'src/features/settings/AccountsScreen.tsx',
      expectInline: false,
      guardPattern: /if \(result\.investor\)/,
    },
  ] as const;

  for (const flow of flows) {
    const src = readSource(flow.path);
    assert.match(src, /useInvestorReadOnlyLoginConfirm\(\)/, `${flow.path} must instantiate useInvestorReadOnlyLoginConfirm`);
    assert.match(src, flow.guardPattern, `${flow.path} must detect investor read-only login`);
    assert.match(src, /investorLoginConfirm\.confirm\(/, `${flow.path} must await investorLoginConfirm.confirm`);
    assert.match(src, /if \(decision !== 'confirm'\)/, `${flow.path} must abort session commit when declined`);
    assert.match(src, /<InvestorReadOnlyLoginModal/, `${flow.path} must render InvestorReadOnlyLoginModal`);

    const confirmIdx = src.indexOf('investorLoginConfirm.confirm(');
    const commitIdx = src.indexOf('await commitBrokerSession(');
    assert.ok(confirmIdx !== -1 && commitIdx !== -1, `${flow.path} must contain both confirm and commitBrokerSession`);
    assert.ok(
      confirmIdx < commitIdx,
      `${flow.path} must confirm investor read-only login BEFORE calling commitBrokerSession`,
    );

    if (flow.expectInline) {
      assert.match(
        src,
        /<InvestorReadOnlyLoginModal\s+inline/,
        `${flow.path} must render InvestorReadOnlyLoginModal inline inside its existing native Modal to avoid UIKit stacked-Modal bugs on iOS`,
      );
    }
  }
});

test('GuestFlowHost submit pauses on investor login: declining skips commitBrokerSession & clears password; confirming commits read-only session', async () => {
  const hostSource = readSource('src/features/auth/GuestFlowHost.tsx');
  const submitMatch = hostSource.match(/const submit = async \(\) => \{([\s\S]*?)\n  \};\s+const changeBroker/);
  assert.ok(submitMatch, 'Expected submit handler in GuestFlowHost.tsx');
  const compiled = ts.transpileModule(`exports.submit = async () => {${submitMatch[1]}};`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  const runScenario = async (decision: 'use-master' | 'confirm') => {
    const exports: { submit?: () => Promise<void> } = {};
    const context = {
      brokerId: 'flexy-markets',
      name: 'Flexy Markets',
      endpoints: { apiBase: 'https://broker.example.com/api/v2' },
    };
    const operation = { state: { attempt: 7, context, form: 'login' as const }, signal: new AbortController().signal };
    const submitting = { current: null as number | null };
    const authorization = { current: null as string | null };
    const userEditedPasswordRef = { current: true };
    const prompts: Array<{ accountLogin: string; brokerName: string }> = [];
    const progressCalls: Array<[number, string, string | undefined]> = [];
    let committedCount = 0;
    let cancelledAuth = false;
    let passwordCleared = false;

    runInNewContext(compiled, {
      exports,
      __DEV__: false,
      submitting,
      retryAt: 0,
      ambiguous: false,
      rateForm: 'login',
      demoAllowed: true,
      otpRequired: false,
      getAuthFlowState: () => ({ context, form: 'login', screen: 'login' }),
      demoBrokerOptions: [],
      nameValue: { current: '' },
      identityValue: { current: '200005' },
      phoneValue: { current: '' },
      investorPasswordValue: { current: '' },
      passwordValue: { current: 'InvestorPass1!' },
      confirmationValue: { current: '' },
      otpCodeValue: { current: '' },
      rememberValue: { current: true },
      loginRequestBody: () => '{"login":200005,"password":"InvestorPass1!","broker_id":"flexy-markets"}',
      beginAuthSubmission: () => operation,
      setLocalError: () => {},
      setOtpErrorMessage: () => {},
      setPassword: (value: string) => {
        if (value === '') passwordCleared = true;
      },
      userEditedPasswordRef,
      scheduleGuestAuthKeyboardDismiss: () => {},
      authorization,
      authorizeBrokerSessionCommit: () => 'auth-ticket-7',
      cancelBrokerSessionCommitAuthorization: (ticket: string | null) => {
        if (ticket === 'auth-ticket-7') cancelledAuth = true;
      },
      authenticateGuest: async () => ({
        accessToken: 'jwt-investor',
        refreshToken: 'ref-investor',
        expiresAt: '2099-01-01T00:00:00.000Z',
        accountLogin: '200005',
        brokerId: 'flexy-markets',
        investor: true,
        metadata: { broker_name: 'Flexy Markets' },
      }),
      isAuthAttemptCurrent: () => true,
      investorLoginConfirm: {
        confirm: async (prompt: { accountLogin: string; brokerName: string }) => {
          prompts.push({
            accountLogin: prompt.accountLogin,
            brokerName: prompt.brokerName,
          });
          return decision;
        },
      },
      setAuthProgress: (attempt: number, screen: string, error?: string) => {
        progressCalls.push([attempt, screen, error]);
      },
      commitBrokerSession: async (input: { session: { investor: boolean } }) => {
        committedCount += 1;
        assert.equal(input.session.investor, true);
        return { session: { cacheNamespace: 'ns-200005', investor: true } };
      },
      name: '',
      captureActiveBrokerSession: () => ({ session: { cacheNamespace: 'ns-200005', investor: true } }),
      bootstrapApp: async () => ({ me: {}, accounts: {}, instruments: [] }),
      getActiveBrokerSessionProvenance: () => ({}),
      acceptTradingHydration: () => true,
      completeAuthenticatedFlow: () => null,
      committedNamespace: { current: null },
      setIdentity: () => {},
      setPhone: () => {},
      setConfirmation: () => {},
      setInvestorPassword: () => {},
      resetOtpChallengeState: () => {},
      userEditedIdentityRef: { current: false },
      hideBrokersLaunch: () => {},
      router: { dismissTo: () => {}, replace: () => {} },
    });

    await exports.submit!();
    return { prompts, progressCalls, committedCount, cancelledAuth, passwordCleared, submitting: submitting.current };
  };

  // Case 1: User taps "No, Use Master Password" -> zero session commit, password cleared, returns to login form.
  const declined = await runScenario('use-master');
  assert.deepEqual(declined.prompts, [{ accountLogin: '200005', brokerName: 'Flexy Markets' }]);
  assert.equal(declined.committedCount, 0);
  assert.equal(declined.cancelledAuth, true);
  assert.equal(declined.passwordCleared, true);
  assert.deepEqual(declined.progressCalls, [[7, 'login', '']]);
  assert.equal(declined.submitting, null);

  // Case 2: User taps "Yes, Log in (Read-Only)" -> commits read-only session.
  const confirmed = await runScenario('confirm');
  assert.deepEqual(confirmed.prompts, [{ accountLogin: '200005', brokerName: 'Flexy Markets' }]);
  assert.equal(confirmed.committedCount, 1);
  assert.equal(confirmed.cancelledAuth, false);
  assert.equal(confirmed.submitting, null);
});
