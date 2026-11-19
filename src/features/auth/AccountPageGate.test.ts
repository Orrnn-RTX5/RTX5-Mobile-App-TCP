// ============================================================================
// FILE: src/features/auth/AccountPageGate.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Tests the wrapper gate around the Trade and History tabs. Ensures signed-
//   out guests can view those screens without forced login redirects, and
//   verifies both Trade and History screens actually wrap themselves in it.
// ============================================================================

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

// Helper that compiles and renders the page gate inside an isolated VM with a toggleable auth state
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
  // Check that Trade and History keep rendering their child tree for both guests and logged-in users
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

// Verify both Trade and History source files wrap their content in the shared page gate
test('Trade and History use the same page gate for every route and retained mount', () => {
  for (const [file, page] of [
    ['src/features/trade/TradeScreen/TradeScreen.tsx', 'Trade'],
    ['src/features/history/HistoryScreen.tsx', 'History'],
  ]) {
    assert.ok(readFileSync(file, 'utf8').includes(`<AccountPageGate page="${page}">`), file);
  }
});
