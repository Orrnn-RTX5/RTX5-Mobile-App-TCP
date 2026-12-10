import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { createInteractionLifecycle } from '../../../../utils/interactionLifecycle';
import { createJournalResultCache } from './journalResultCache';
import type { JournalLogEntry } from './journalModel';

const compiled = ts.transpileModule(readFileSync(resolve(process.cwd(), 'src/features/settings/JournalScreen/serverJournal/useServerJournal.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;

const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const logs = (message: string): JournalLogEntry[] => [{ code: 0, code_text: '', type: 1, type_text: '', datetime: 1, source: 'test', message }];

function mount({ foreground = true, authenticated = true, active = true, prewarm = false } = {}) {
  const lifecycle = createInteractionLifecycle();
  lifecycle.setActive(foreground);
  const slots: any[] = [];
  let cursor = 0;
  const effects: Array<{ deps: unknown[]; cleanup?: (() => void) | void }> = [];
  let effectCursor = 0;
  let pendingEffects: Array<() => void> = [];
  const intervals = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const requests: Array<{
    signal: AbortSignal;
    resolve: (response: { logs: JournalLogEntry[] }) => void;
    reject: (error: Error) => void;
  }> = [];

  const react = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value: any) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useCallback: (callback: unknown) => callback,
    useEffect(effect: () => (() => void) | void, deps: unknown[]) {
      const index = effectCursor++;
      const previous = effects[index];
      if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
      pendingEffects.push(() => {
        previous?.cleanup?.();
        effects[index] = { deps, cleanup: effect() };
      });
    },
  };

  const exports = {} as { useServerJournal: (options: typeof input) => any };
  const modules: Record<string, unknown> = {
    react,
    '../../../../api/journal': {
      getJournalLogs: (_options: unknown, { signal }: { signal: AbortSignal }) => new Promise((resolve, reject) => {
        requests.push({ signal, resolve, reject });
      }),
    },
    '../../../../utils/interactionLifecycle': { interactionLifecycle: lifecycle },
    '../../../../utils/devicePerformanceTier': { shouldConserveDeviceMemory: () => false },
    './journalResultCache': { createJournalResultCache },
  };

  runInNewContext(compiled, {
    exports, AbortController,
    setInterval: (task: () => void) => { intervals.set(++timerId, task); return timerId; },
    clearInterval: (id: number) => intervals.delete(id),
    setTimeout: (task: () => void) => { timers.set(++timerId, task); return timerId; },
    clearTimeout: (id: number) => timers.delete(id),
    require: (name: string) => { assert.ok(name in modules, name); return modules[name]; },
  });

  const input = { active, prewarm, isAuthenticated: authenticated, sessionScope: 'broker-a/account-1', mode: 2, type: 0, filter: '' };
  const render = () => {
    cursor = 0;
    effectCursor = 0;
    const result = exports.useServerJournal(input);
    const scheduled = pendingEffects;
    pendingEffects = [];
    scheduled.forEach(effect => effect());

    return result;
  };

  render();

  return {
    lifecycle, requests, intervals, timers, input, render,
    tick: () => [...intervals.values()].forEach(task => task()),

    /** Elapses every pending one-shot delay (the hidden prewarm). */
    runTimers: () => { const pending = [...timers.values()]; timers.clear(); pending.forEach(task => task()); },
    dispose: () => effects.forEach(effect => effect.cleanup?.()),
  };
}

test('backgrounding aborts journal work; resume loads once and stale completion cannot release the new request', async () => {
  const f = mount();
  assert.equal(f.requests.length, 1);
  assert.equal(f.intervals.size, 1);
  f.lifecycle.setActive(false);
  assert.equal(f.requests[0].signal.aborted, true);
  assert.equal(f.intervals.size, 0);
  f.render().manualRefresh();
  assert.equal(f.requests.length, 1);

  f.lifecycle.setActive(true);
  assert.equal(f.requests.length, 1, 'resume staggers server journal reload off Frame 0');
  assert.equal(f.intervals.size, 1);
  f.runTimers();
  assert.equal(f.requests.length, 2);
  f.requests[0].resolve({ logs: logs('late background response') });
  await flush();
  f.tick();
  assert.equal(f.requests.length, 2, 'old finally must not unlock a resumed request');
  const fresh = logs('fresh after resume');
  f.requests[1].resolve({ logs: fresh });
  await flush();
  assert.equal(f.render().serverLogs, fresh);
  f.tick();
  assert.equal(f.requests.length, 3);

  f.input.active = false;
  f.render();
  assert.equal(f.requests[2].signal.aborted, true);
  assert.equal(f.intervals.size, 0);
  f.lifecycle.setActive(false);
  f.lifecycle.setActive(true);
  assert.equal(f.requests.length, 3, 'hidden retained screens do not resume polling');
  f.requests[2].reject(new Error('aborted'));
  await flush();
  f.dispose();
});

test('journal mounted in background waits for foreground and unregisters on unmount', () => {
  const f = mount({ foreground: false });
  assert.equal(f.requests.length, 0);
  assert.equal(f.intervals.size, 0);
  f.lifecycle.setActive(true);
  assert.equal(f.requests.length, 0, 'resume from background waits for stagger delay');
  f.runTimers();
  assert.equal(f.requests.length, 1);
  f.dispose();
  assert.equal(f.requests[0].signal.aborted, true);
  assert.equal(f.intervals.size, 0);
  f.lifecycle.setActive(false);
  f.lifecycle.setActive(true);
  f.runTimers();
  assert.equal(f.requests.length, 1);
});

test('hidden account switches release the old cache and never expose another account rows', async () => {
  const f = mount();
  const oldRows = logs('private account one');
  f.requests[0].resolve({ logs: oldRows });
  await flush();
  assert.equal(f.render().serverLogs, oldRows);
  f.input.active = false;
  f.render();
  f.input.sessionScope = 'broker-b/account-2';
  assert.equal(f.render().serverLogs.length, 0);
  assert.equal(f.render().serverLogs.length, 0);
  f.input.sessionScope = 'broker-a/account-1';
  assert.equal(f.render().serverLogs.length, 0, 'an old scope must not revive its previous rows while hidden');
  f.input.active = true;
  assert.equal(f.render().serverLogs.length, 0, 'the first visible render has no previous-session rows');
  assert.equal(f.render().serverLogs.length, 0, 'returning to the old account reloads after the scope cache was cleared');
  f.dispose();
});

test('a hidden retained journal loads once so its first reveal already has rows', async () => {
  const f = mount({ active: false, prewarm: true });
  assert.equal(f.requests.length, 0, 'the speculative load waits for its idle delay');
  assert.equal(f.timers.size, 1);
  f.runTimers();
  assert.equal(f.requests.length, 1);
  assert.equal(f.intervals.size, 0, 'a hidden journal never polls');

  const rows = logs('prewarmed while hidden');
  f.requests[0].resolve({ logs: rows });
  await flush();
  assert.equal(f.render().serverLogs, rows);
  assert.equal(f.render().scopeHasLoaded, true);
  assert.equal(f.timers.size, 0, 'a loaded account schedules no further speculative load');
  assert.equal(f.requests.length, 1);

  // The visit shows the prewarmed rows in its very first render, then refreshes.
  f.input.active = true;
  f.input.prewarm = false;
  const firstVisibleRender = f.render();
  assert.equal(firstVisibleRender.serverLogs, rows);
  assert.equal(firstVisibleRender.scopeHasLoaded, true);
  assert.equal(f.requests.length, 2, 'focus starts exactly one refresh');
  assert.equal(f.intervals.size, 1);
  const refreshing = f.render();
  assert.equal(refreshing.isLoading, false, 'prewarmed rows stay on screen while refreshing');
  assert.equal(refreshing.isRefreshing, true);
  assert.equal(refreshing.serverLogs, rows);

  const fresh = logs('fresh after focus');
  f.requests[1].resolve({ logs: fresh });
  await flush();
  assert.equal(f.render().serverLogs, fresh);

  // Hiding again must not start another speculative load for a loaded account.
  f.input.active = false;
  f.input.prewarm = true;
  f.render();
  assert.equal(f.timers.size, 0);
  assert.equal(f.intervals.size, 0);
  assert.equal(f.requests.length, 2);
  f.dispose();
});

test('the hidden journal prewarm yields to a visit, the background and signed-out sessions', () => {
  // A visit before the idle delay cancels the speculative load.
  const visited = mount({ active: false, prewarm: true });
  assert.equal(visited.timers.size, 1);
  visited.input.active = true;
  visited.input.prewarm = false;
  visited.render();
  assert.equal(visited.timers.size, 0);
  assert.equal(visited.requests.length, 1, 'only the focused load runs');
  visited.dispose();

  // Backgrounded when the delay elapses: no request, and no polling later.
  const background = mount({ active: false, prewarm: true, foreground: false });
  background.runTimers();
  assert.equal(background.requests.length, 0);
  background.lifecycle.setActive(true);
  assert.equal(background.requests.length, 0);
  assert.equal(background.intervals.size, 0);
  background.dispose();

  // Signed out: nothing is even scheduled.
  const signedOut = mount({ active: false, prewarm: true, authenticated: false });
  assert.equal(signedOut.timers.size, 0);
  signedOut.dispose();

  // Without the opt-in a hidden screen makes no request at all.
  const optedOut = mount({ active: false });
  assert.equal(optedOut.timers.size, 0);
  assert.equal(optedOut.requests.length, 0);
  optedOut.dispose();
});

test('a hidden account switch discards the in-flight prewarm and prewarms the new account', async () => {
  const f = mount({ active: false, prewarm: true });
  f.runTimers();
  assert.equal(f.requests.length, 1);

  f.input.sessionScope = 'broker-b/account-2';
  f.render();
  assert.equal(f.requests[0].signal.aborted, true);
  f.requests[0].resolve({ logs: logs('previous account') });
  await flush();
  assert.equal(f.render().serverLogs.length, 0, 'rows of the previous account never appear');
  assert.equal(f.timers.size, 1, 'the new account gets its own bounded prewarm');

  f.runTimers();
  assert.equal(f.requests.length, 2);
  const rows = logs('new account');
  f.requests[1].resolve({ logs: rows });
  await flush();
  assert.equal(f.render().serverLogs, rows);
  f.dispose();
  assert.equal(f.timers.size, 0);
});

test('unauthenticated journal manual refresh never starts a request', () => {
  const f = mount({ authenticated: false });
  f.render().manualRefresh();
  f.tick();
  assert.equal(f.requests.length, 0);
  assert.equal(f.intervals.size, 0);
  f.dispose();
});
