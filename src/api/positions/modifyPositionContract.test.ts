/**
 * ============================================================================
 * FILE: modifyPositionContract.test.ts  (automatic tests)
 * ============================================================================
 *
 * WHAT THIS FILE TESTS (in simple words)
 * --------------------------------------
 * The "change Stop Loss / Take Profit" feature. Most tests here are "source
 * contract" tests: they read the TEXT of a source file and check that
 * certain lines are (or are not) in it. They read:
 *   - src/api/positions/index.ts                  (the SL/TP request)
 *   - src/api/positions/modifyPositionWire.ts     (the request type)
 *   - src/features/trade/ModifyPositionScreen.tsx (the Modify screen)
 * The last test runs real code: it checks the answer parser with the example
 * answers from the server contract (v3, section 6.2).
 *
 * HOW TO RUN ONLY THIS FILE (from the project folder)
 * ---------------------------------------------------
 *   node ./scripts/run-tsx-cli.js --test --test-force-exit src/api/positions/modifyPositionContract.test.ts
 *
 * (closePositionContract.test.ts has a short guide to the assert.* checks.)
 */

// Node's built-in test tools:
// Checks that fail the test when something is wrong.
import assert from 'node:assert/strict';

// Reads a file from the disk.
import { readFileSync } from 'node:fs';

// Builds a full file path.
import { resolve } from 'node:path';

// Declares one test.
import test from 'node:test';

// The TEXT of the three files that are checked.
// Read `src/api/positions/index.ts` as UTF-8 text.
const apiSource = readFileSync(resolve(process.cwd(), 'src/api/positions/index.ts'), 'utf8');

// Read `src/api/positions/modifyPositionWire.ts` as UTF-8 text.
const wireSource = readFileSync(resolve(process.cwd(), 'src/api/positions/modifyPositionWire.ts'), 'utf8');

// Read `src/features/trade/ModifyPositionScreen.tsx` as UTF-8 text.
const screenSource = readFileSync(resolve(process.cwd(), 'src/features/trade/ModifyPositionScreen.tsx'), 'utf8');

// Only the part of index.ts from the modify function to the end of the file.
const modifyFunctionSource = apiSource.slice(apiSource.indexOf('modifyPosition: async'));

// Only the text of the ModifyPositionRequest type in modifyPositionWire.ts
// ("" when it cannot be found, which then makes the checks below fail).
const modifyPayloadSource =
  wireSource.match(/export type ModifyPositionRequest = Readonly<\{[\s\S]*?\n\}>;/)?.[0] ?? '';

// The SL/TP request in index.ts must be: PUT /positions/<ticket>, with only
// price_sl and price_tp in the body, the caller's cancel signal and time
// budget, no automatic resend after a login refresh, and a strict check of
// the 200 answer.
test('modify position uses GTA broker SL/TP PUT contract', () => {
  // PUT to /positions/<ticket>; the "method" line comes directly after the
  // address line (only spaces and line breaks in between).
  assert.match(
    // Check the `modifyPosition` slice of `index.ts`.
    modifyFunctionSource,

    // Verify `apiClient('/positions/${normalizedTicket.path}', { method: 'PUT'` appears directly.
    /apiClient\(`\/positions\/\$\{normalizedTicket\.path\}`,\s*\{\s*method: 'PUT'/,

  // End of `assert.match`.
  );

  // Not the old address ".../modify" ...
  assert.doesNotMatch(modifyFunctionSource, /\/positions\/\$\{ticketId\}\/modify/);

  // ... and not POST.
  assert.doesNotMatch(modifyFunctionSource, /method: 'POST'/);

  // The request type holds `price_sl?: number | null;` ...
  assert.match(modifyPayloadSource, /price_sl\?: number \| null;/);

  // ... and `price_tp?: number | null;` ...
  assert.match(modifyPayloadSource, /price_tp\?: number \| null;/);

  // ... and no `trailing_stop?:` field ...
  assert.doesNotMatch(modifyPayloadSource, /trailing_stop\?:/);

  // ... and no `trailing_step?:` field.
  assert.doesNotMatch(modifyPayloadSource, /trailing_step\?:/);

  // The caller's cancel signal is passed on.
  assert.match(modifyFunctionSource, /signal: requestOptions\.signal/);

  // The caller's time budget is passed on.
  assert.match(modifyFunctionSource, /timeoutMs: requestOptions\.timeoutMs/);

  // After a login refresh the change is NOT sent again by itself.
  assert.match(modifyFunctionSource, /replayAfterAuthRefresh: false/);

  // Only status 200 is a clear success ...
  assert.match(modifyFunctionSource, /response\.status !== 200/);

  // ... and its body is checked strictly with `parseModifyPositionAck`.
  assert.match(modifyFunctionSource, /parseModifyPositionAck/);

// End of test.
});

// The Modify screen does not call the API by itself. It hands the ticket, the
// symbol, the account and ONLY the SL/TP values to the shared coordinator
// (submitModifyPosition from modifyPositionCoordinator.ts).
test('modify position screen submits exact ticket and only SL/TP through the shared coordinator', () => {
  // The screen imports submitModifyPosition from the coordinator ...
  assert.match(
    // Check `ModifyPositionScreen.tsx` source text.
    screenSource,

    // Match the `submitModifyPosition` import from `'./modifyPositionCoordinator'`.
    /import \{[\s\S]*?\bsubmitModifyPosition,\s*[\s\S]*?\} from '\.\/modifyPositionCoordinator';/,

  // End of `assert.match`.
  );

  // ... and calls it with exact ticket, symbol, account, and ONLY the changed SL/TP fields.
  assert.match(
    // Check `ModifyPositionScreen.tsx` source text.
    screenSource,

    // Match the partial-field `submitModifyPosition({ ticket, symbol, accountLogin, request: { ...slChanged, ...tpChanged } })` call.
    /submission = submitModifyPosition\(\{\s*ticket: position\.id,\s*symbol: position\.symbol,\s*accountLogin: resolvedLogin,\s*request: \{\s*\.\.\.\(slChanged \? \{ price_sl: requestedSl \} : \{\}\),\s*\.\.\.\(tpChanged \? \{ price_tp: requestedTp \} : \{\}\),\s*\},\s*\}\);/,

  // End of `assert.match`.
  );

  // It never calls `positionsApi.modifyPosition` directly ...
  assert.doesNotMatch(screenSource, /positionsApi\.modifyPosition/);

  // ... and never sends `trailing_stop: 0` ...
  assert.doesNotMatch(screenSource, /trailing_stop: 0/);

  // ... and never sends `trailing_step: 0`.
  assert.doesNotMatch(screenSource, /trailing_step: 0/);

// End of test.
});

// The order of events when the user taps "Modify":
//   1. start the request           (submitModifyPosition),
//   2. close the screen            (handleBack),
//   3. wait until that frame is drawn (runAfterModifyClosePaint),
//   4. then handle the result      (void submission.then(...)).
// The screen itself must not cancel, time out or roll back the request; the
// shared coordinator owns that work.
test('modify position screen dispatches before close and leaves mutation ownership to the shared coordinator', () => {
  // Cut out the text of the tap handler: from "const handleModify = () =>" up
  // to the comment "// Inactive retained layers" that comes after it.
  const handlerStart = screenSource.indexOf('const handleModify = () =>');

  // Find the end of `handleModify`.
  const handlerEnd = screenSource.indexOf('// Inactive retained layers', handlerStart);

  // Slice out the `handleModify` function source text.
  const submitSource = screenSource.slice(handlerStart, handlerEnd);

  // Where Step 1 (`submitModifyPosition`) appears in that text (-1 = not found).
  const requestIndex = submitSource.indexOf('submission = submitModifyPosition({');

  // Where Step 2 (`handleBack()`) appears after `requestIndex`.
  const hideIndex = submitSource.indexOf('handleBack();', requestIndex);

  // Where Step 3 (`runAfterModifyClosePaint`) appears after `hideIndex`.
  const yieldIndex = submitSource.indexOf('runAfterModifyClosePaint(() =>', hideIndex);

  // Where Step 4 (`void submission`) appears after `yieldIndex`.
  const resultIndex = submitSource.indexOf('void submission', yieldIndex);

  // Step 1 exists ...
  assert.ok(requestIndex > -1);

  // Step 2 exists ...
  assert.ok(hideIndex > -1);

  // Step 1 comes before Step 2 ...
  assert.ok(requestIndex < hideIndex);

  // Step 2 comes before Step 3 ...
  assert.ok(hideIndex < yieldIndex);

  // Step 3 comes before Step 4.
  assert.ok(yieldIndex < resultIndex);

  // The result handler covers every outcome: saved, rejected, position gone,
  // changed somewhere else, and too many requests.
  assert.match(
    // Check `handleModify` source text.
    submitSource,

    // Verify all 5 `result.status` branches are handled in order.
    /void submission\s*\.then\(\(result\) => \{[\s\S]*result\.status === 'saved'[\s\S]*result\.status === 'rejected'[\s\S]*result\.status === 'position_unavailable'[\s\S]*result\.status === 'changed_elsewhere'[\s\S]*result\.status === 'rate_limited'/,

  // End of `assert.match`.
  );

  // Reading the user's chart preferences is wrapped in try/catch, with a note
  // that a failure there must never cancel or roll back the change.
  assert.match(
    // Check `handleModify` source text.
    submitSource,

    // Verify `useUserPreferences.getState()` is inside `try / catch`.
    /try \{[\s\S]*const preferences = useUserPreferences\.getState\(\)[\s\S]*\} catch \{[\s\S]*must never cancel\/rollback/,

  // End of `assert.match`.
  );

  // Things the handler must NOT do:
  // 1) Call `positionsApi.modifyPosition` directly;
  assert.doesNotMatch(submitSource, /positionsApi\.modifyPosition/);

  // 2) Patch local stop values directly in the screen;
  assert.doesNotMatch(submitSource, /applyLocalStopPatch|readModifiedStopValue|positionSnapshots:/);

  // 3) Create or trigger an `AbortController` inside the screen;
  assert.doesNotMatch(submitSource, /AbortController|abortController|\.abort\(\)|signal:/);

  // 4) Race the submission against a local timeout promise;
  assert.doesNotMatch(submitSource, /Promise\.race|timeoutPromise|MODIFY_CONFIRMATION_TIMEOUT_MS/);

  // 5) Block the close handler with `await`.
  assert.doesNotMatch(submitSource, /\bawait\b/);

// End of test.
});

// The submit button:
//   - is protected against double taps (a ref flag, plus the coordinator's
//     "busy" state);
//   - sits elevated inline directly below the SL/TP adjusters inside the
//     ScrollView flow with safe-area bottom clearance and
//     `keyboardShouldPersistTaps="always"` (matching ModifyPositionIosLayout
//     and ModifyPositionModal);
//   - reacts as soon as the finger touches it ("touch-down"), not on release;
//   - runs the follow-up work after the next frame is drawn.
test('modify position submit sits directly below SL/TP with safe-area clearance and activates on touch-down', () => {
  // A ref flag that remembers "a save is running".
  assert.match(screenSource, /const modifySubmittingRef = useRef\(false\)/);

  // A tap is ignored while the flag is set or the coordinator is busy.
  assert.match(
    // Check `ModifyPositionScreen.tsx` source text.
    screenSource,

    // Verify the early-return guard checking `modifySubmittingRef.current || coordinatorBusy`.
    /if \(modifySubmittingRef\.current \|\| coordinatorBusy\) \{\s*return;\s*\}/,

  // End of `assert.match`.
  );

  // The flag is set when a save starts ...
  assert.match(screenSource, /modifySubmittingRef\.current = true/);

  // ... cleared again when starting the save fails synchronously ...
  assert.match(
    // Check `ModifyPositionScreen.tsx` source text.
    screenSource,

    // Verify `catch` resets `modifySubmittingRef.current = false`.
    /submission = submitModifyPosition\([\s\S]*\} catch \{[\s\S]*modifySubmittingRef\.current = false/,

  // End of `assert.match`.
  );

  // ... and cleared in `.finally(...)` when the save has finished, whatever the result.
  assert.match(
    // Check `ModifyPositionScreen.tsx` source text.
    screenSource,

    // Verify `.finally` resets `modifySubmittingRef.current = false`.
    /\.finally\(\(\) => \{\s*modifySubmittingRef\.current = false;\s*\}\)/,

  // End of `assert.match`.
  );

  // An older "ids in flight" list is no longer used.
  assert.doesNotMatch(screenSource, /modifyPositionIdsInFlight/);

  // Locate the SL/TP stepper row, the elevated submit button, and the outer closing `</ScrollView>`.
  const stepperRowIndex = screenSource.indexOf('<View style={styles.stepperRow}>');
  const submitButtonIndex = screenSource.indexOf('testID="modify-position-submit"');
  const scrollCloseIndex = screenSource.lastIndexOf('</ScrollView>');

  // Verify the submit button sits directly below SL/TP inside the ScrollView flow ...
  assert.ok(stepperRowIndex > -1, 'SL/TP stepper row must exist');
  assert.ok(submitButtonIndex > stepperRowIndex, 'submit button must follow SL/TP adjusters');
  assert.ok(scrollCloseIndex > submitButtonIndex, 'submit button must sit inside the main ScrollView');

  // ... and the enclosing ScrollView preserves bottom safe-area clearance and persistent taps while keyboard is open.
  assert.match(
    screenSource,
    /<ScrollView[\s\S]*paddingBottom: Math\.max\(insets\.bottom, 20\)[\s\S]*keyboardShouldPersistTaps="always"/,
  );

  // The button reacts on touch-down, and its tap speed is measured under the
  // name "modifyPosition.submit".
  assert.match(screenSource, /onPress=\{handleModify\}[\s\S]*activateOnTouchStart[\s\S]*activateOnPressIn[\s\S]*latencyLabel="modifyPosition\.submit"/);

  // The follow-up work runs after the next frame: requestAnimationFrame first,
  // then setTimeout(action, 0).
  assert.match(
    // Check `ModifyPositionScreen.tsx` source text.
    screenSource,

    // Verify `requestAnimationFrame` schedules `setTimeout(action, 0)`.
    /requestAnimationFrame\(\(\) => \{[\s\S]*setTimeout\(action, 0\)/,

  // End of `assert.match`.
  );

// End of test.
});

// Runs the real answer parser with the example answers from the contract.
test('contract v3 modify acknowledgement echoes only sent fields plus state_version', async () => {
  // Load the parser (an import inside the test).
  const { parseModifyPositionAck } = await import('./modifyPositionWire');

  // Contract 6.2 example response for request {"price_sl":1.13,"price_tp":null}.
  // (The SL was set to 1.13 and the TP was removed.)
  const ack = parseModifyPositionAck(
    {
      // Modified position ticket.
      ticket: 2002,

      // Modified position symbol.
      symbol: 'EURUSD',

      // Required status literal.
      status: 'modified',

      // Modification timestamp in Unix seconds.
      time: 1790241700,

      // Optimistic-concurrency version string.
      state_version: '5',

      // Echoed short-name SL.
      sl: 1.13,

      // Echoed canonical-name SL.
      price_sl: 1.13,

      // Echoed short-name cleared TP.
      tp: null,

      // Echoed canonical-name cleared TP.
      price_tp: null,
    },

    // Expected ticket, symbol, and submitted request.
    { ticket: 2002, symbol: 'EURUSD', request: { price_sl: 1.13, price_tp: null } },

  // End of `parseModifyPositionAck`.
  );

  // Verify parsed `price_sl` is `1.13`.
  assert.equal(ack.price_sl, 1.13);

  // Verify parsed `price_tp` is `null`.
  assert.equal(ack.price_tp, null);

  // Verify parsed `state_version` is `'5'`.
  assert.equal(ack.state_version, '5');

  // Only SL sent: the response carries no tp/price_tp and must still parse.
  const slOnly = parseModifyPositionAck(
    // Response echoing only `sl` and `price_sl`.
    { ticket: 2002, symbol: 'EURUSD', status: 'modified', time: 1790241700, state_version: '6', sl: 1.12, price_sl: 1.12 },

    // Request that only touched `price_sl`.
    { ticket: 2002, symbol: 'EURUSD', request: { price_sl: 1.12 } },

  // End of `parseModifyPositionAck`.
  );

  // Verify parsed `price_sl` is `1.12`.
  assert.equal(slOnly.price_sl, 1.12);

  // The result has no TP field at all.
  assert.equal(Object.hasOwn(slOnly, 'price_tp'), false);

  // A sent field must still match exactly.
  // (We sent SL 1.12, but the answer says 1.11, so the parser must throw.)
  assert.throws(() => parseModifyPositionAck(
    // Server echoed `1.11` instead of `1.12`.
    { ticket: 2002, symbol: 'EURUSD', status: 'modified', time: 1790241700, sl: 1.11, price_sl: 1.11 },

    // Submitted request had `price_sl: 1.12`.
    { ticket: 2002, symbol: 'EURUSD', request: { price_sl: 1.12 } },

  // End of `assert.throws`.
  ));

// End of test.
});
