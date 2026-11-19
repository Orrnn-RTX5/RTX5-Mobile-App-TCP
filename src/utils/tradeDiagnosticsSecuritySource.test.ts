// ============================================================================
// FILE: src/utils/tradeDiagnosticsSecuritySource.test.ts
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
//   Static source-code contract test that verifies trade and account diagnostic
//   logs are opt-in and centrally redacted before hitting device console logs
//   or user-visible error alerts.
//
// UI / RUNTIME SCOPE NOTE:
//   This is a Node.js build/test-time contract file (`node:test`) and does NOT
//   directly render or run in the mobile UI. However, it protects the UI (such
//   as `OrderTicketScreen.tsx` and `ChartScreen.native.tsx` error modals) from
//   leaking raw backend URLs, tokens, or unredacted server payloads.
// ============================================================================

// Node strict assertion library for test checks.
import assert from 'node:assert/strict';

// Synchronous file reader to inspect TypeScript/TSX source files.
import { readFileSync } from 'node:fs';

// Path resolver to build absolute paths from the workspace root.
import { resolve } from 'node:path';

// Built-in Node test runner.
import test from 'node:test';

// Helper that reads a project source file as UTF-8 text relative to `process.cwd()`.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify that trade placement, chart trade handlers, positions, and account endpoints redact logs and alert strings.
test('trade and account diagnostics are opt-in and centrally redacted', () => {
  // Read the Order Ticket screen UI source.
  const ticket = readSource('src/features/trade/OrderTicketScreen.tsx');

  // Read the chart quick-trade button handler hook source.
  const chart = readSource('src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts');

  // Read the native chart screen source.
  const nativeChart = readSource('src/features/chart/ChartScreen.native.tsx');

  // Read the market order API client source.
  const market = readSource('src/api/orders/placeMarketOrder.ts');

  // Read the pending order API client source.
  const pending = readSource('src/api/orders/placePendingOrder.ts');

  // Read the positions API client source.
  const positions = readSource('src/api/positions/index.ts');

  // Read the accounts API client source.
  const accounts = readSource('src/api/accounts.ts');

  // Read the React Query orders module source.
  const orderQueries = readSource('src/query/orders.ts');

  // OrderTicketScreen must gate its debug logs behind the opt-in `ORDER_TICKET_DIAGNOSTICS_ENABLED` flag.
  assert.match(ticket, /ORDER_TICKET_DIAGNOSTICS_ENABLED/);

  // OrderTicketScreen must pass all diagnostic log arguments through `redactDiagnosticValue`.
  assert.match(ticket, /args\.map\(redactDiagnosticValue\)/);

  // Both order error alert paths in OrderTicketScreen must sanitize `rawMsg` via `redactSensitiveString`.
  assert.equal(ticket.match(/const rawMsg = redactSensitiveString/g)?.length, 2);

  // Native chart screen trade error alerts must also sanitize `rawMsg` via `redactSensitiveString`.
  assert.match(nativeChart, /const rawMsg = redactSensitiveString/);

  // Neither screen is allowed to append raw `\n\nServer:` details onto user-facing alert messages.
  assert.doesNotMatch(ticket, /\\n\\nServer:/);
  assert.doesNotMatch(nativeChart, /\\n\\nServer:/);

  // OrderTicketScreen must not contain unredacted direct `console.log('[TRADE-...')` statements.
  assert.doesNotMatch(ticket, /console\.log\('\[TRADE-(?:BUTTON-PRESS|PAYLOAD|RESPONSE)\]'/);

  // Every trade/position/order API and hook module must map diagnostic arguments through `redactDiagnosticValue`.
  for (const source of [chart, market, pending, positions, orderQueries]) {
    assert.match(source, /args\.map\(redactDiagnosticValue\)/);
  }

  // The accounts list endpoint is gone (contract v3); the detail fetch must not
  // log backend payloads. Any future diagnostics there must be redacted.
  if (/console\.(?:log|info|debug|warn)/.test(accounts)) {
    assert.match(accounts, /args\.map\(redactDiagnosticValue\)/);
  }

  // Ensure `src/api/accounts.ts` never logs raw `data` or `mapped` account objects.
  assert.doesNotMatch(accounts, /console\.log\([\s\S]{0,120}(?:data|mapped)\)/);

  // Ensure legacy raw account debug prefixes never reappear.
  assert.doesNotMatch(accounts, /Raw backend response:|Mapped accounts:/);
});
