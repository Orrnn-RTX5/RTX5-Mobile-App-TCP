/**
 * ============================================================================
 * FILE: src/utils/launchHostInactiveMountContract.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a static source-code contract test that verifies the remaining
 * root-level launch preview hosts (`BrokersLaunchHost` and `ChartActionLaunchHost`)
 * render `null` for their heavy inner shell components when inactive
 * (`renderVisible` / `snapshot.visible` is false), and that deleted legacy launch
 * hosts stay absent from `app/_layout.tsx`.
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

// Verify all remaining root launch hosts conditionally render their inner shell only when visible.
test('inactive root launch hosts keep only their lightweight wrapper mounted', () => {
  const brokersHost = readSource('src/features/settings/BrokersLaunchHost.tsx');
  const chartActionHost = readSource('src/features/chart/ChartActionLaunchHost.tsx');
  const rootLayout = readSource('app/_layout.tsx');

  // Verify BrokersLaunchHost renders `<BrokersLaunchShell>` only when `renderVisible` is truthy.
  assert.match(
    brokersHost,
    /\{renderVisible \? \(\s*(?:<ThemeModeRenderPriorityContext\.Provider[^>]*>\s*)?<BrokersLaunchShell[\s\S]*?\) : null\}/,
  );

  // Verify ChartActionLaunchHost skips mounting its dormant `<ChartActionLaunchShell>` trees while closed.
  assert.match(
    chartActionHost,
    /const skipInactiveShellMount = !snapshot\.visible;\s*if \(skipInactiveShellMount\) \{\s*return null;\s*\}/,
  );

  // Verify deleted dead launch hosts are no longer imported or mounted in root layout.
  assert.doesNotMatch(
    rootLayout,
    /BrokerDetailLaunchHost|RegisterLaunchHost|OrderTicketLaunchHost|QuoteInfoLaunchHost/,
  );
});
