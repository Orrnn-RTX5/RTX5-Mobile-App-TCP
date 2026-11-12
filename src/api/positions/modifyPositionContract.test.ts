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
import assert from 'node:assert/strict'; // Checks that fail the test when something is wrong.
import { readFileSync } from 'node:fs'; // Reads a file from the disk.
import { resolve } from 'node:path'; // Builds a full file path.
import test from 'node:test'; // Declares one test.

// The TEXT of the three files that are checked.
const apiSource = readFileSync(resolve(process.cwd(), 'src/api/positions/index.ts'), 'utf8');
const wireSource = readFileSync(resolve(process.cwd(), 'src/api/positions/modifyPositionWire.ts'), 'utf8');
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
    modifyFunctionSource,
    /apiClient\(`\/positions\/\$\{normalizedTicket\.path\}`,\s*\{\s*method: 'PUT'/,
  );
  // Not the old address ".../modify", and not POST.
  assert.doesNotMatch(modifyFunctionSource, /\/positions\/\$\{ticketId\}\/modify/);
  assert.doesNotMatch(modifyFunctionSource, /method: 'POST'/);
  // The request type holds price_sl and price_tp, and no trailing stop fields.
  assert.match(modifyPayloadSource, /price_sl\?: number \| null;/);
  assert.match(modifyPayloadSource, /price_tp\?: number \| null;/);
  assert.doesNotMatch(modifyPayloadSource, /trailing_stop\?:/);
  assert.doesNotMatch(modifyPayloadSource, /trailing_step\?:/);
  // The caller's cancel signal and time budget are passed on.
  assert.match(modifyFunctionSource, /signal: requestOptions\.signal/);
  assert.match(modifyFunctionSource, /timeoutMs: requestOptions\.timeoutMs/);
  // After a login refresh the change is NOT sent again by itself.
  assert.match(modifyFunctionSource, /replayAfterAuthRefresh: false/);
  // Only status 200 is a clear success, and its body is checked strictly.
  assert.match(modifyFunctionSource, /response\.status !== 200/);
  assert.match(modifyFunctionSource, /parseModifyPositionAck/);
});

// The Modify screen does not call the API by itself. It hands the ticket, the
// symbol, the account and ONLY the SL/TP values to the shared coordinator
// (submitModifyPosition from modifyPositionCoordinator.ts).
test('modify position screen submits exact ticket and only SL/TP through the shared coordinator', () => {
  // The screen imports submitModifyPosition from the coordinator ...
  assert.match(
    screenSource,
    /import \{[\s\S]*?\bsubmitModifyPosition,\s*[\s\S]*?\} from '\.\/modifyPositionCoordinator';/,
  );
  // ... and calls it with exactly these fields, in this order.
  assert.match(
    screenSource,
    /submission = submitModifyPosition\(\{\s*ticket: position\.id,\s*symbol: position\.symbol,\s*accountLogin: resolvedLogin,\s*request: \{\s*price_sl: requestedSl,\s*price_tp: requestedTp,\s*\},\s*\}\);/,
  );
  // It never calls the API directly, and never sends trailing stop values.
  assert.doesNotMatch(screenSource, /positionsApi\.modifyPosition/);
  assert.doesNotMatch(screenSource, /trailing_stop: 0/);
  assert.doesNotMatch(screenSource, /trailing_step: 0/);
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
  const handlerEnd = screenSource.indexOf('// Inactive retained layers', handlerStart);
  const submitSource = screenSource.slice(handlerStart, handlerEnd);
  // Where each of the four steps appears in that text (-1 = not found).
  const requestIndex = submitSource.indexOf('submission = submitModifyPosition({');
  const hideIndex = submitSource.indexOf('handleBack();', requestIndex);
  const yieldIndex = submitSource.indexOf('runAfterModifyClosePaint(() =>', hideIndex);
  const resultIndex = submitSource.indexOf('void submission', yieldIndex);

  // The steps exist ...
  assert.ok(requestIndex > -1);
  assert.ok(hideIndex > -1);
  // ... and appear in the right order.
  assert.ok(requestIndex < hideIndex);
  assert.ok(hideIndex < yieldIndex);
  assert.ok(yieldIndex < resultIndex);
  // The result handler covers every outcome: saved, rejected, position gone,
  // changed somewhere else, and too many requests.
  assert.match(
    submitSource,
    /void submission\s*\.then\(\(result\) => \{[\s\S]*result\.status === 'saved'[\s\S]*result\.status === 'rejected'[\s\S]*result\.status === 'position_unavailable'[\s\S]*result\.status === 'changed_elsewhere'[\s\S]*result\.status === 'rate_limited'/,
  );
  // Reading the user's chart preferences is wrapped in try/catch, with a note
  // that a failure there must never cancel or roll back the change.
  assert.match(
    submitSource,
    /try \{[\s\S]*const preferences = useUserPreferences\.getState\(\)[\s\S]*\} catch \{[\s\S]*must never cancel\/rollback/,
  );
  // Things the handler must NOT do: call the API directly, patch the trade
  // locally, cancel the request, race it against a timer, or wait with await.
  assert.doesNotMatch(submitSource, /positionsApi\.modifyPosition/);
  assert.doesNotMatch(submitSource, /applyLocalStopPatch|readModifiedStopValue|positionSnapshots:/);
  assert.doesNotMatch(submitSource, /AbortController|abortController|\.abort\(\)|signal:/);
  assert.doesNotMatch(submitSource, /Promise\.race|timeoutPromise|MODIFY_CONFIRMATION_TIMEOUT_MS/);
  assert.doesNotMatch(submitSource, /\bawait\b/);
});

// The submit button:
//   - is protected against double taps (a ref flag, plus the coordinator's
//     "busy" state);
//   - sits below the scrolling area, so it is always visible ("docked");
//   - reacts as soon as the finger touches it ("touch-down"), not on release;
//   - runs the follow-up work after the next frame is drawn.
test('modify position submit is docked outside the scroll view and activates on touch-down', () => {
  // A ref flag that remembers "a save is running".
  assert.match(screenSource, /const modifySubmittingRef = useRef\(false\)/);
  // A tap is ignored while the flag is set or the coordinator is busy.
  assert.match(
    screenSource,
    /if \(modifySubmittingRef\.current \|\| coordinatorBusy\) \{\s*return;\s*\}/,
  );
  // The flag is set when a save starts ...
  assert.match(screenSource, /modifySubmittingRef\.current = true/);
  // ... cleared again when starting the save fails ...
  assert.match(
    screenSource,
    /submission = submitModifyPosition\([\s\S]*\} catch \{[\s\S]*modifySubmittingRef\.current = false/,
  );
  // ... and cleared when the save has finished, whatever the result.
  assert.match(
    screenSource,
    /\.finally\(\(\) => \{\s*modifySubmittingRef\.current = false;\s*\}\)/,
  );
  // An older "ids in flight" list is no longer used.
  assert.doesNotMatch(screenSource, /modifyPositionIdsInFlight/);
  // The button comes AFTER the last </ScrollView> tag, so it is outside the
  // scrolling area.
  const scrollCloseIndex = screenSource.lastIndexOf('</ScrollView>');
  const submitButtonIndex = screenSource.indexOf('testID="modify-position-submit"');
  assert.ok(scrollCloseIndex > -1);
  assert.ok(submitButtonIndex > scrollCloseIndex);
  // The button reacts on touch-down, and its tap speed is measured under the
  // name "modifyPosition.submit".
  assert.match(screenSource, /onPress=\{handleModify\}[\s\S]*activateOnTouchStart[\s\S]*activateOnPressIn[\s\S]*latencyLabel="modifyPosition\.submit"/);
  // The follow-up work runs after the next frame: requestAnimationFrame first,
  // then setTimeout(action, 0).
  assert.match(
    screenSource,
    /requestAnimationFrame\(\(\) => \{[\s\S]*setTimeout\(action, 0\)/,
  );
});

// Runs the real answer parser with the example answers from the contract.
test('contract v3 modify acknowledgement echoes only sent fields plus state_version', async () => {
  // Load the parser (an import inside the test).
  const { parseModifyPositionAck } = await import('./modifyPositionWire');
  // Contract 6.2 example response for request {"price_sl":1.13,"price_tp":null}.
  // (The SL was set to 1.13 and the TP was removed.)
  const ack = parseModifyPositionAck(
    {
      ticket: 2002,
      symbol: 'EURUSD',
      status: 'modified',
      time: 1790241700,
      state_version: '5',
      sl: 1.13,
      price_sl: 1.13,
      tp: null,
      price_tp: null,
    },
    { ticket: 2002, symbol: 'EURUSD', request: { price_sl: 1.13, price_tp: null } },
  );
  assert.equal(ack.price_sl, 1.13);
  assert.equal(ack.price_tp, null);
  assert.equal(ack.state_version, '5');

  // Only SL sent: the response carries no tp/price_tp and must still parse.
  const slOnly = parseModifyPositionAck(
    { ticket: 2002, symbol: 'EURUSD', status: 'modified', time: 1790241700, state_version: '6', sl: 1.12, price_sl: 1.12 },
    { ticket: 2002, symbol: 'EURUSD', request: { price_sl: 1.12 } },
  );
  assert.equal(slOnly.price_sl, 1.12);
  // The result has no TP field at all.
  assert.equal(Object.hasOwn(slOnly, 'price_tp'), false);

  // A sent field must still match exactly.
  // (We sent SL 1.12, but the answer says 1.11, so the parser must throw.)
  assert.throws(() => parseModifyPositionAck(
    { ticket: 2002, symbol: 'EURUSD', status: 'modified', time: 1790241700, sl: 1.11, price_sl: 1.11 },
    { ticket: 2002, symbol: 'EURUSD', request: { price_sl: 1.12 } },
  ));
});
