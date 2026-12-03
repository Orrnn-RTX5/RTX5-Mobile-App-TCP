// =============================================================================
// FILE: priceAlertsParitySource.test.ts
//
// Source-contract tests for Price Alerts desktop parity:
//   - Verifies PriceAlertsScreen & AlertRow wire Source, Action, Sound,
//     Expiration, Timeout, Max Iterations, Filter tabs, Enable/Re-arm, and
//     Investor Read-Only gating without leaked setInterval timers.
//   - Verifies src/api/alerts.ts contract remains untouched.
//   - Verifies clean-room identifier hygiene across all owned alert files.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const OWNED_ALERT_FILES = [
  'src/features/chart/PriceAlertsScreen/alertParityModel.ts',
  'src/features/chart/PriceAlertsScreen/alertActionDispatch.ts',
  'src/features/chart/PriceAlertsScreen/PriceAlertsScreen.tsx',
  'src/features/chart/PriceAlertsScreen/AlertRow.tsx',
  'src/features/chart/PriceAlertsScreen/styles.ts',
  'src/features/chart/PriceAlertsScreen/index.ts',
  'src/state/priceAlertMetadataStore.ts',
  'src/features/chart/PriceAlertsScreen/alertParityModel.test.ts',
  'src/features/chart/PriceAlertsScreen/priceAlertsParitySource.test.ts',
] as const;

test('PriceAlertsScreen wires full parity controls with bounded setTimeout and investor gating', () => {
  const screenSource = readSource('src/features/chart/PriceAlertsScreen/PriceAlertsScreen.tsx');
  const rowSource = readSource('src/features/chart/PriceAlertsScreen/AlertRow.tsx');
  const apiSource = readSource('src/api/alerts.ts');

  // Desktop parity controls & hooks
  assert.match(screenSource, /ALERT_SOURCE_OPTIONS/);
  assert.match(screenSource, /ALERT_ACTION_OPTIONS/);
  assert.match(screenSource, /ALERT_SOUND_OPTIONS/);
  assert.match(screenSource, /ALERT_MAX_ITERATION_OPTIONS/);
  assert.match(screenSource, /ALERT_FILTER_TABS/);
  assert.match(screenSource, /useInvestorReadOnlySession/);
  assert.match(screenSource, /blockInvestorTradeAction/);
  assert.match(screenSource, /useLiveSymbolQuotes/);
  assert.match(screenSource, /createClientTimeAlert/);
  assert.match(screenSource, /pruneServerAlertMetadata/);

  // Bounded setTimeout ticker only; zero setInterval allowed
  assert.match(screenSource, /setTimeout\(/);
  assert.doesNotMatch(screenSource, /\bsetInterval\s*\(/);

  // Evaluation effect reads latest overrides from store snapshot without self-retriggering on triggeredOverrides/sorted
  assert.match(screenSource, /isScopeHydrated/);
  assert.match(screenSource, /if \(!session \|\| !isScopeHydrated \|\| !isSuccess \|\| isError\) return;/);
  const evalStart = screenSource.indexOf('const previousSourcePricesRef = useRef');
  const evalEnd = screenSource.indexOf('const isTimeSource =', evalStart);
  assert.notEqual(evalStart, -1);
  assert.notEqual(evalEnd, -1);
  const evalBlock = screenSource.slice(evalStart, evalEnd);
  assert.match(evalBlock, /usePriceAlertMetadataStore\.getState\(\)\.buckets/);
  assert.doesNotMatch(evalBlock, /parityBucket\.triggeredOverrides\s*,/);
  assert.doesNotMatch(evalBlock, /\n\s*sorted\s*,/);

  // AlertRow preserves Cross label and exposes enable/re-arm controls
  assert.match(rowSource, /isCross = alert\.condition === 'cross'/);
  assert.match(rowSource, /'↕ Cross'/);
  assert.match(rowSource, /Re-arm alert/);
  assert.match(rowSource, /Enable alert/);
  assert.match(rowSource, /Disable alert/);

  // API contract remains strictly untouched
  assert.match(apiSource, /POST\s+\/api\/v2\/alerts\s+—\s+body\s+`\{symbol, condition:"above"\|"below"\|"cross", price, message\?\}`/);
});

test('clean-room hygiene: zero forbidden legacy or external transport identifiers in owned alert files', () => {
  // Construct pattern dynamically so this test file itself stays clean.
  const forbidden = new RegExp(
    [
      'm' + 't5',
      'm' + 't4',
      'm' + 'qid',
      'ult' + 'ency',
      'mq' + 'l5',
      'meta' + 'quotes',
      'bul' + 'dak',
      'orr' + 'nn',
      'sm' + 'tp',
      's' + 'ms',
    ].join('|'),
    'i',
  );

  for (const file of OWNED_ALERT_FILES) {
    const content = readSource(file);
    const match = forbidden.exec(content);
    assert.equal(match, null, `Found forbidden identifier "${match?.[0]}" in ${file}`);
  }
});
