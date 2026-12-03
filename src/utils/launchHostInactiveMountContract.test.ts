/**
 * ============================================================================
 * FILE: src/utils/launchHostInactiveMountContract.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a static source-code contract test that verifies the four root-level
 * launch preview hosts (`BrokerDetailLaunchHost`, `RegisterLaunchHost`,
 * `BrokersLaunchHost`, and `OrderTicketLaunchHost`) render `null` for their
 * heavy inner shell components when inactive (`renderVisible` / `snapshot.visible`
 * is false).
 *
 * Why this matters:
 * Keeping inactive launch hosts unmounted at startup avoids paying React tree
 * and style allocation costs for screens the user hasn't opened yet.
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to inspect source code files on disk.
import { readFileSync } from 'node:fs';

// Import resolve to build absolute paths from the project root.
import { resolve } from 'node:path';

// Import the built-in Node test runner function.
import test from 'node:test';

// Helper to read a project source file as a UTF-8 string.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify all four root launch hosts conditionally render their inner shell only when visible.
test('inactive root launch hosts keep only their lightweight wrapper mounted', () => {
  // Read the four launch host component files.
  const brokerDetailHost = readSource('src/features/settings/BrokerDetailLaunchHost.tsx');
  const registerHost = readSource('src/features/settings/RegisterLaunchHost.tsx');
  const brokersHost = readSource('src/features/settings/BrokersLaunchHost.tsx');
  const orderTicketHost = readSource('src/features/trade/OrderTicketLaunchHost.tsx');

  // Verify BrokerDetailLaunchHost renders `<BrokerDetailLaunchShell>` only when `renderVisible` is truthy.
  assert.match(
    brokerDetailHost,
    /\{renderVisible \? \(\s*<BrokerDetailLaunchShell[\s\S]*?\) : null\}/,
  );

  // Verify RegisterLaunchHost renders `<RegisterHandoffPreview>` only when `renderVisible` is truthy.
  assert.match(
    registerHost,
    /\{renderVisible \? \(\s*<RegisterHandoffPreview[\s\S]*?\) : null\}/,
  );

  // Verify BrokersLaunchHost renders `<BrokersLaunchShell>` only when `renderVisible` is truthy.
  assert.match(
    brokersHost,
    /\{renderVisible \? \(\s*(?:<ThemeModeRenderPriorityContext\.Provider[^>]*>\s*)?<BrokersLaunchShell[\s\S]*?\) : null\}/,
  );

  // Verify OrderTicketLaunchHost renders `<OrderTicketLaunchShell>` only when `snapshot.visible` is truthy.
  assert.match(
    orderTicketHost,
    /\{snapshot\.visible \? \(\s*<OrderTicketLaunchShell[\s\S]*?\) : null\}/,
  );
});
