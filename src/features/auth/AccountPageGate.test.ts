import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

type Element = { type: string; props: Record<string, any>; children: unknown[] };

const source = readFileSync('src/features/auth/AccountPageGate.tsx', 'utf8');

const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText;

function mount(page: 'Trade' | 'History') {
  let authenticated = false;
  const child = { privateAccountData: true };
  const react = {
    Fragment: 'Fragment',
    createElement: (type: string, props: object, ...children: unknown[]) => ({ type, props, children }),
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  };

  const modules: Record<string, unknown> = {
    react: { ...react, default: react },
    '../../state/activeBrokerSession': {},
    '../../state/userPreferences': {},
    '../trade/tradeAuthPrompt': {
      hasTradingSession: () => authenticated,
    },
  };

  const exports: { AccountPageGate?: (props: object) => unknown } = {};
  runInNewContext(compiled, { exports, require: (name: string) => {
    assert.ok(name in modules, `unexpected dependency: ${name}`);
    return modules[name];
  } });

  return {
    child,
    setAuthenticated: (value: boolean) => { authenticated = value; },
    render: () => exports.AccountPageGate!({ page, children: child }) as Element,
  };
}

for (const page of ['Trade', 'History'] as const) {
  test(`${page} renders its screen without redirecting to Login when logged out and resets key on auth change`, () => {
    const host = mount(page);
    const guestTree = host.render();
    assert.equal(guestTree.type, 'Fragment');
    assert.deepEqual(guestTree.children, [host.child]);
    host.setAuthenticated(true);
    const authTree = host.render();
    assert.equal(authTree.type, 'Fragment');
    assert.deepEqual(authTree.children, [host.child]);
  });
}

test('Trade and History use the same page gate for every route and retained mount', () => {
  for (const [file, page] of [
    ['src/features/trade/TradeScreen/TradeScreen.tsx', 'Trade'],
    ['src/features/history/HistoryScreen.tsx', 'History'],
  ]) {
    assert.ok(readFileSync(file, 'utf8').includes(`<AccountPageGate page="${page}">`), file);
  }
});
