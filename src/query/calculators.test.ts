/**
 * Tests for calculator gating in src/query/calculators.ts plus source
 * contracts for the two callers that used to storm the calculator gateway:
 * the chart calculator screen (per-tick POSTs) and the order-ticket margin
 * prefetch (per-press POSTs during a 503 outage).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildCalculatorFeedIdentity,
  isCalculatorFeedProviderDown,
} from './calculators';
import { initialFeedHealthState, type FeedHealthState } from '../market/feedHealthState';
import type { ActiveBrokerSession } from '../state/activeBrokerSession';

const readSource = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

const session = {
  brokerId: 'Broker-A',
  accountLogin: '200074',
  sessionEpoch: 3,
} as unknown as ActiveBrokerSession;

const feedState = (status: FeedHealthState['status']): FeedHealthState => Object.freeze({
  ...initialFeedHealthState,
  identity: { brokerId: 'broker-a', accountLogin: '200074', sessionEpoch: 3 },
  status,
  transportConfigured: true,
  credentialApproved: true,
});

test('provider_down gates calculators only for the matching session identity', () => {
  const identity = buildCalculatorFeedIdentity(session);
  assert.deepEqual(identity, { brokerId: 'Broker-A', accountLogin: '200074', sessionEpoch: 3 });

  assert.equal(isCalculatorFeedProviderDown(feedState('provider_down'), identity), true);
  assert.equal(isCalculatorFeedProviderDown(feedState('healthy'), identity), false);
  assert.equal(isCalculatorFeedProviderDown(feedState('reconnecting'), identity), false);
  assert.equal(isCalculatorFeedProviderDown(feedState('stale_or_degraded'), identity), false);

  // Another session's outage (or an unbound feed) must not block this session.
  const otherIdentity = { brokerId: 'broker-a', accountLogin: '999', sessionEpoch: 3 };
  assert.equal(isCalculatorFeedProviderDown(feedState('provider_down'), otherIdentity), false);
  assert.equal(isCalculatorFeedProviderDown(feedState('provider_down'), null), false);
  assert.equal(
    isCalculatorFeedProviderDown(initialFeedHealthState, identity),
    false,
    'unbound feed state never gates',
  );
});

test('calculator hooks gate on provider_down and the 503 cooldown and session-key the breaker', () => {
  const source = readSource('src/query/calculators.ts');

  assert.match(source, /isCalculatorFeedProviderDown\(snapshot, buildCalculatorFeedIdentity\(session\)\)/);
  assert.match(source, /!providerDown &&\s*!isCalculatorCoolingDown\(cacheNamespace\)/);
  assert.match(source, /calculatorsApi\.calculateMargin\(payload!, cacheNamespace\)/);
  assert.match(source, /calculatorsApi\.calculateProfit\(payload!, cacheNamespace\)/);
  assert.match(source, /!isCalculatorCooldownError\(error\) && calculatorRetry\(failureCount, error\)/);
});

test('order-ticket margin prefetch is suppressed while cooling down or provider is down', () => {
  const source = readSource('src/utils/navigationPrefetch.ts');

  assert.match(source, /if \(isCalculatorCoolingDown\(cacheNamespace\)\) \{\s*return;\s*\}/);
  assert.match(source, /isCalculatorFeedProviderDown\(getFeedHealthSnapshot\(\), \{[\s\S]*brokerId: capture\.session\.brokerId/);
  assert.match(source, /calculatorsApi\.calculateMargin\(payload, cacheNamespace\)/);
});

test('chart calculator screen debounces inputs before they reach the server', () => {
  const source = readSource('src/features/chart/ChartTradingCalculatorScreen.tsx');

  assert.match(source, /const CALCULATOR_INPUT_DEBOUNCE_MS = 300;/);
  assert.match(source, /useState\(\(\) => \(\{[\s\S]*side,[\s\S]*lots,[\s\S]*effectiveOpen,[\s\S]*effectiveClose,/);
  assert.match(source, /setTimeout\(\(\) => \{\s*setDebouncedInputs\(\{ side, lots, effectiveOpen, effectiveClose \}\);/);

  // Both server calls consume only the debounced inputs.
  assert.match(source, /useMarginCalculation\([\s\S]*debouncedInputs\.lots > 0[\s\S]*side: debouncedInputs\.side, volume: debouncedInputs\.lots/);
  assert.match(source, /useProfitCalculation\([\s\S]*debouncedInputs\.effectiveOpen && debouncedInputs\.effectiveClose[\s\S]*open_price: debouncedInputs\.effectiveOpen,[\s\S]*close_price: debouncedInputs\.effectiveClose/);
});
