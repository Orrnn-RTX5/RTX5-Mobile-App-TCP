import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import type { BrokerDirectoryResult } from '../../api/broker';
import { createPublicBrokerContext } from '../../state/publicBrokerContext';
import { publicBrokerFixture } from '../../testFixtures/publicBroker';
import { buildBrokerDirectoryRows } from '../settings/BrokersScreen/brokerDirectoryRows';
import { toBrokerDetailLaunchSelection } from '../settings/brokerDetailLaunchController';
import { createLoginAccountLaunchCoverController } from './loginAccountLaunchCoverController';
import { resolveLoginBrokerPresentation } from './loginBrokerPresentation';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const BROKERS_SCREEN = 'src/features/settings/BrokersScreen/BrokersScreen.tsx';

/** Runs the real Brokers screen handler with the given free variables. */
function brokersScreenHandler(name: string, scope: Record<string, unknown>) {
  const source = ts.createSourceFile(BROKERS_SCREEN, readSource(BROKERS_SCREEN), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) expression = node.initializer;
    ts.forEachChild(node, visit);
  };

  visit(source);
  assert.ok(expression, `missing handler ${name}`);
  const compiled = ts.transpileModule(`exports.handler = ${expression.getText(source)};`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  const exports: { handler?: (...args: any[]) => void } = {};
  runInNewContext(compiled, { exports, setTimeout, TEMP_BT_USE_COVER: true, tempBtMark: () => {}, ...scope });

  return exports.handler!;
}

test('only a finished copy of exactly the touched broker is ever revealed', () => {
  const controller = createLoginAccountLaunchCoverController<{ id: string }>();
  const first = { id: 'first' };
  const second = { id: 'second' };
  const applied: boolean[] = [];
  let notified = 0;
  controller.subscribe(() => { notified += 1; });

  // No broker list is on screen: nothing is prepared and nothing can show.
  controller.prepare(first);
  assert.equal(controller.getPrepared(), null);
  assert.equal(controller.show(first), false);
  assert.equal(notified, 0);

  const releaseList = controller.arm();
  const releaseSecondList = controller.arm();
  assert.equal(controller.isArmed(), true);
  assert.equal(notified, 1, 'the page is asked to build once, however many lists are on screen');

  controller.prepare(first);
  controller.prepare(first);
  assert.equal(controller.getPrepared(), first);
  assert.equal(notified, 2, 'touching the same broker again re-renders nothing');

  assert.equal(controller.show(first), false, 'the page is not built yet');
  const unregister = controller.registerVisualApplier(visible => applied.push(visible));
  assert.deepEqual(applied, [false], 'registration synchronises the layer with the hidden state');
  assert.equal(controller.show(first), false, 'built, but no finished copy has been committed');

  controller.markReady(first);
  assert.equal(controller.show(second), false, 'a tap never reveals another broker\'s page');
  assert.deepEqual(applied, [false]);
  assert.equal(controller.show(first), true);
  assert.equal(controller.isVisible(), true);
  assert.deepEqual(applied, [false, true]);

  // The visible copy keeps the broker it was revealed for.
  controller.prepare(second);
  assert.equal(controller.getPrepared(), first);
  assert.equal(controller.hide(), true);
  assert.equal(controller.hide(), false, 'a second hide is a no-op');
  controller.prepare(second);
  assert.equal(controller.getPrepared(), second);

  // The page going away hides it and leaves nothing to reveal.
  controller.markReady(second);
  assert.equal(controller.show(second), true);
  unregister();
  assert.equal(controller.isVisible(), false);
  assert.equal(applied[applied.length - 1], false);
  assert.equal(controller.show(second), false);

  releaseList();
  releaseList();
  assert.equal(controller.isArmed(), true, 'releasing one list twice does not release the other');
  releaseSecondList();
  assert.equal(controller.isArmed(), false);
  assert.equal(controller.getPrepared(), null);
});

test('a dismissed dialog removes the copy; the cancellation before its own dialog does not', () => {
  const controller = createLoginAccountLaunchCoverController<{ id: string }>();
  const broker = { id: 'broker' };
  controller.arm();
  controller.registerVisualApplier(() => {});
  controller.markReady(broker);

  controller.noteDialogState(true);
  controller.noteDialogState(false);
  assert.equal(controller.isVisible(), false, 'reports while hidden change nothing');

  controller.show(broker);

  // Selecting a broker first cancels any previous authentication.
  controller.noteDialogState(false);
  assert.equal(controller.isVisible(), true);
  controller.noteDialogState(true);
  assert.equal(controller.isVisible(), true);

  // The dialog was dismissed before it reported that it is on screen.
  controller.noteDialogState(false);
  assert.equal(controller.isVisible(), false);

  // A later reveal starts clean: the earlier dialog does not count for it.
  controller.show(broker);
  controller.noteDialogState(false);
  assert.equal(controller.isVisible(), true);
  controller.hide();
});

test('the copy is released after the dialog is shown and never stranded without one', async () => {
  const controller = createLoginAccountLaunchCoverController<{ id: string }>(30);
  const broker = { id: 'broker' };
  const applied: boolean[] = [];
  controller.arm();
  controller.registerVisualApplier(visible => applied.push(visible));
  controller.markReady(broker);

  controller.show(broker);
  controller.releaseAfterPresented();
  assert.equal(controller.isVisible(), true, 'the dialog paints before the copy is dropped');
  await wait(40);
  assert.equal(controller.isVisible(), false);
  assert.deepEqual(applied, [false, true, false]);

  // No dialog ever appears: the failsafe removes the touch-blocking copy.
  controller.show(broker);
  await wait(60);
  assert.equal(controller.isVisible(), false);
  assert.equal(applied[applied.length - 1], false);
});

test('the copy and the dialog resolve the broker label and logo the same way', () => {
  const alpha = publicBrokerFixture('alpha', { broker_name: 'Alpha Markets', display_server: 'Alpha-Live', logo_url: 'https://cdn.example.com/alpha.png' });
  const beta = publicBrokerFixture('beta', { broker_name: 'Beta Capital' });
  const directory = {
    mode: 'approved',
    entries: [alpha, beta].map(server => ({ kind: 'approved', server })),
    approvedServers: [alpha, beta],
    selectableServers: [alpha, beta],
  } as unknown as BrokerDirectoryResult;

  const rows = buildBrokerDirectoryRows(directory.entries);
  const alphaRow = rows.find(row => row.brokerId === 'alpha')!;
  assert.equal(alphaRow.selectable, true);

  // What the dialog shows once this broker has been selected...
  const selected = createPublicBrokerContext(alpha);
  const shown = resolveLoginBrokerPresentation(directory, selected);
  assert.deepEqual(shown, {
    brokerId: 'alpha',
    brokerName: 'Alpha Markets',
    serverName: alphaRow.server,
    logoUrl: 'https://cdn.example.com/alpha.png',
  });

  assert.equal(shown.serverName, 'Alpha-Live');

  // ...is what the copy shows before it is selected (same record, same rule).
  assert.deepEqual(resolveLoginBrokerPresentation(directory, createPublicBrokerContext(alpha)), shown);
  assert.equal(resolveLoginBrokerPresentation(directory, createPublicBrokerContext(beta)).brokerName, 'Beta Capital');

  // Without a directory row the broker name stands in for the server label.
  assert.deepEqual(resolveLoginBrokerPresentation(undefined, selected), {
    brokerId: 'alpha', brokerName: 'Alpha Markets', serverName: 'Alpha Markets', logoUrl: undefined,
  });

  assert.deepEqual(resolveLoginBrokerPresentation(directory, null), {
    brokerId: '', brokerName: '', serverName: '', logoUrl: undefined,
  });
});

test('a broker tap reveals the copy before the broker switch and never leaves it behind', async () => {
  const record = publicBrokerFixture('B');
  const run = async (options: {
    opens?: boolean; selection?: () => Promise<boolean>; focused?: boolean; inDialog?: boolean;
  } = {}) => {
    const calls: string[] = [];
    let screen = 'guest';
    const open = brokersScreenHandler('openBrokerDetail', {
      brokerDirectory: { selectableServers: [record] },
      onSelectBroker: options.inDialog ? () => { calls.push('dialog-picker'); } : undefined,
      brokerPickerFocusedRef: { current: options.focused ?? true },
      showLoginAccountLaunchCover: (broker: typeof record) => { calls.push(`show:${broker.broker_id}`); return true; },
      hideLoginAccountLaunchCover: () => { calls.push('hide'); return true; },
      selectGuestBroker: () => { calls.push('select'); return (options.selection ?? (async () => true))(); },
      getPublicBrokerContext: () => ({ brokerId: 'B' }),
      openAuthFlow: () => { calls.push('open'); if (options.opens ?? true) screen = 'choice'; },
      getAuthFlowState: () => ({ screen }),
      hideBrokersLaunch: () => {},
      hideSidebarDestination: () => {},
      Alert: { alert: () => { calls.push('alert'); } },
    });

    open({ brokerId: 'B' });
    await new Promise(done => setImmediate(done));

    return calls;
  };

  // The reveal comes first: the switch re-renders the screens underneath.
  assert.deepEqual(await run(), ['show:B', 'select', 'open']);
  assert.deepEqual(await run({ opens: false }), ['show:B', 'select', 'open', 'hide']);
  assert.deepEqual(await run({ focused: false }), ['show:B', 'select', 'hide']);
  assert.deepEqual(
    await run({ selection: async () => { throw new Error('Invalid broker configuration.'); } }),
    ['show:B', 'select', 'hide', 'alert'],
  );

  // Inside the dialog the picker is already in the dialog's own window.
  assert.deepEqual(await run({ inDialog: true }), ['dialog-picker']);
});

test('finger-down fills the hidden copy only on the Brokers route', () => {
  const record = publicBrokerFixture('B');
  const row = { brokerId: 'B', name: 'B', server: 'B Server', serverUrl: 'https://services.example.com', logoUrl: '', domain: 'services.example.com', selectable: true };
  const start = (overrides: Record<string, unknown> = {}) => {
    const prepared: unknown[] = [];
    const gesture = { current: null as unknown };
    const handler = brokersScreenHandler('recordBrokerRowPressStart', {
      brokerDirectory: { selectableServers: [record] },
      onSelectBroker: undefined,
      brokerPressGestureRef: gesture,
      getBrokerPressPoint: () => ({ pageX: 1, pageY: 2 }),
      toBrokerDetailLaunchSelection,
      prepareLoginAccountLaunchCover: (broker: unknown) => { prepared.push(broker); },
      ...overrides,
    });

    return { handler, prepared, gesture };
  };

  const route = start();
  route.handler(row, {});
  assert.deepEqual(route.prepared, [record], 'the exact directory record the tap will select');
  assert.equal((route.gesture.current as { cancelled: boolean }).cancelled, false);

  const locked = start();
  locked.handler({ ...row, selectable: false }, {});
  assert.deepEqual(locked.prepared, []);

  const inDialog = start({ onSelectBroker: () => {} });
  inDialog.handler(row, {});
  assert.deepEqual(inDialog.prepared, []);

  const unknown = start({ brokerDirectory: { selectableServers: [] } });
  unknown.handler(row, {});
  assert.deepEqual(unknown.prepared, []);
});

test('the reveal stays behind the health gate and the copy exists only while brokers are listed', () => {
  const screen = readSource(BROKERS_SCREEN);
  const pressStart = screen.indexOf('const recordBrokerRowPressStart =');
  const pressCancel = screen.indexOf('const cancelBrokerRowPressForScroll =', pressStart);
  const rowPress = screen.indexOf('const handleBrokerRowPress =');
  const back = screen.indexOf('const handleBack =', rowPress);
  const openDetail = screen.indexOf('const openBrokerDetail =');
  assert.ok(openDetail !== -1 && openDetail < pressStart && pressStart < pressCancel && pressCancel < rowPress && rowPress < back);

  // Shown in exactly one place: the callback the health gate runs on success.
  assert.equal((screen.match(/showLoginAccountLaunchCover\(/g) ?? []).length, 1);
  const openDetailSource = screen.slice(openDetail, pressStart);
  assert.ok(
    openDetailSource.indexOf('showLoginAccountLaunchCover(record)') < openDetailSource.indexOf('selectGuestBroker(record)'),
    'the copy is revealed before the work that blocks the thread starts',
  );

  assert.match(openDetailSource, /if \(onSelectBroker\) \{ onSelectBroker\(record\); return; \}[\s\S]*showLoginAccountLaunchCover\(record\)/);
  const rowPressSource = screen.slice(rowPress, back);
  assert.match(rowPressSource, /selectedBrokerHealthGate\.run\(\{[\s\S]*onAvailable: \(\) => \{[\s\S]*openBrokerDetail\(selection\)/);
  assert.doesNotMatch(rowPressSource, /LoginAccountLaunchCover/);

  // Finger-down only fills the hidden page: no reveal, no request, no preload.
  const pressStartSource = screen.slice(pressStart, pressCancel);
  assert.equal((screen.match(/prepareLoginAccountLaunchCover\(/g) ?? []).length, 1);
  assert.match(pressStartSource, /if \(!onSelectBroker\) \{[\s\S]*if \(record(?: && TEMP_BT_USE_COVER)?\) prepareLoginAccountLaunchCover\(record\);/);
  assert.doesNotMatch(pressStartSource, /showLoginAccountLaunchCover|selectedBrokerHealthGate|fetch\(|preload/);

  assert.match(
    screen,
    /useEffect\(\(\) => \{[^}]*if \(!isScreenFocused \|\| onSelectBroker\) return undefined;[^}]*return armLoginAccountLaunchCover\(\);\s*\}, \[isScreenFocused, onSelectBroker\]\);/,
  );
});

test('the copy is a display-only page that is cheap to reveal', () => {
  const cover = readSource('src/features/auth/LoginAccountLaunchCover.tsx');
  const form = readSource('src/features/auth/LoginAccountScreen.tsx');
  const host = readSource('src/features/auth/GuestFlowHost.tsx');

  // Only opacity changes on reveal; the stacking order is fixed on the host.
  assert.match(cover, /const LOGIN_ACCOUNT_COVER_HIDDEN_STYLE = \{ opacity: 0 \} as const/);
  assert.match(cover, /const LOGIN_ACCOUNT_COVER_VISIBLE_STYLE = \{ opacity: 1 \} as const/);
  assert.match(cover, /hostRoot: \{ \.\.\.StyleSheet\.absoluteFillObject, elevation: 60, zIndex: 60 \}/);
  assert.match(cover, /pointerEvents: visible \? 'auto' : 'none'/);

  // Built in an idle slot while a broker list is on screen, dropped afterwards.
  assert.match(cover, /if \(!armed\) \{[\s\S]*?setBuilt\(false\);\s*return undefined;\s*\}\s*return scheduleIdleWork\(\(\) => setBuilt\(true\), \{/);

  // The applier exists only while the page does, and each commit reports the
  // broker its finished copy shows.
  assert.match(cover, /if \(!built\) \{\s*return undefined;\s*\}[\s\S]*registerVisualApplier/);
  assert.match(cover, /loginAccountLaunchCoverController\.markReady\(presentation \? broker : null\);\s*\}, \[broker, presentation\]\);/);
  assert.match(cover, /resolveLoginBrokerPresentation\(directory, createPublicBrokerContext\(broker\)\)/);
  assert.match(cover, /noteDialogState\(screen !== 'guest' && screen !== 'ready'\)/);

  // Nothing inside the copy reacts to touch, focus, autofill or the keyboard,
  // and login inputs opt out of OS autofill to avoid Android/iOS yellow highlight tinting.
  assert.match(cover, /accessibilityElementsHidden\s+importantForAccessibility="no-hide-descendants"/);
  assert.match(cover, /<View pointerEvents="none" style=\{styles\.page\}>\s*<LoginAccountScreen\s+preview\s+variant="broker"/);
  assert.match(form, /preview\?: boolean;/);
  assert.match(form, /editable=\{!props\.busy && !props\.preview\} importantForAutofill="no"/);
  assert.match(form, /textContentType="none" autoComplete="off"/);
  assert.match(form, /enabled=\{Platform\.OS !== 'ios' && !props\.preview\}/);

  // GuestFlowHost keeps idle RAM at zero by not pre-mounting dormant launch covers
  // or hidden native Modals; when open it resolves broker presentation via the same
  // shared helper and releases any launch covers once the dialog is on screen.
  assert.doesNotMatch(host, /<LoginAccountLaunchCover\b/);
  assert.match(host, /if \(!guestModalOpen\) \{\s*return null;\s*\}/);
  assert.match(host, /const loginBroker = useMemo\(\(\) => resolveLoginBrokerPresentation\(directory\.data, flow\.context\), \[directory\.data, flow\.context\]\);/);
  assert.match(host, /brokerId=\{loginBroker\.brokerId\} brokerName=\{loginBroker\.brokerName\}\s+serverName=\{loginBroker\.serverName\} logoUrl=\{loginBroker\.logoUrl\}/);
  assert.match(
    host,
    /function releaseLaunchCoversAfterPresented\(\) \{\s*releaseDemoAccountLaunchCoverAfterPresented\(\);\s*releaseLoginAccountLaunchCoverAfterPresented\(\);\s*\}/,
  );

  assert.match(host, /onShow=\{handleModalShow\}/);
  assert.match(host, /const handleModalShow = useCallback\(\(\) => \{\s*releaseLaunchCoversAfterPresented\(\);/);
});

test('the hidden New Account copy does not re-render inside a broker tap', () => {
  const demoCover = readSource('src/features/auth/DemoAccountLaunchCover.tsx');

  // Its values change when another broker is picked. They are applied at low
  // priority, and the memoised form skips the urgent pass entirely.
  assert.match(demoCover, /const DemoAccountPreview = memo\(DemoAccountScreen\);/);
  assert.match(demoCover, /const shown = useDeferredValue\(liveValues\);/);
  assert.match(demoCover, /\{built \? \(\s*<DemoAccountPreview\s+preview/);
  assert.match(demoCover, /brokerName=\{shown\.brokerName\}\s+leverage=\{shown\.leverage\}\s+brokerId=\{shown\.brokerId\}\s+brokerOptions=\{shown\.brokerOptions\}/);
  assert.doesNotMatch(demoCover, /brokerId=\{brokerId\}|error=\{error\}/);
});
