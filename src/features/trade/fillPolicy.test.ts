import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  ALL_ORDER_FILL_POLICIES,
  ORDER_FILL_POLICY_CODES,
  isBocAllowedForOrderType,
  normalizeOrderFillPolicy,
  resolveDefaultFillPolicy,
  resolveSupportedFillPolicies,
} from './fillPolicy';

test('resolveSupportedFillPolicies respects symbol fill_flags bitmask and BOC limit-order restriction', () => {
  // fill_flags = 1 (FOK) | 2 (IOC) = 3 on Market Execution -> only FOK, IOC
  assert.deepEqual(
    resolveSupportedFillPolicies({ fill_flags: 3 }, 'Market Execution'),
    ['FOK', 'IOC'],
  );

  // fill_flags = 15 (all) on Market Execution -> BOC excluded because Market is not limit
  assert.deepEqual(
    resolveSupportedFillPolicies({ fill_flags: 15 }, 'Market Execution'),
    ['FOK', 'IOC', 'RETURN'],
  );

  // fill_flags = 15 (all) on Buy Limit -> BOC allowed
  assert.deepEqual(
    resolveSupportedFillPolicies({ fill_flags: 15 }, 'Buy Limit'),
    ['FOK', 'IOC', 'RETURN', 'BOC'],
  );

  // Explicit filling_mode FOK only -> only FOK
  assert.deepEqual(
    resolveSupportedFillPolicies({ filling_mode: 'FOK' }, 'Sell Limit'),
    ['FOK'],
  );

  // Default fallback when metadata omits fill_flags -> FOK, IOC, RETURN (plus BOC for limit)
  assert.deepEqual(
    resolveSupportedFillPolicies(undefined, 'Market Execution'),
    ['FOK', 'IOC', 'RETURN'],
  );
  assert.deepEqual(
    resolveSupportedFillPolicies(undefined, 'Sell Limit'),
    ['FOK', 'IOC', 'RETURN', 'BOC'],
  );
});

test('fillPolicy normalization, codes, and defaults work across all 4 policies', () => {
  assert.deepEqual(ALL_ORDER_FILL_POLICIES, ['FOK', 'IOC', 'RETURN', 'BOC']);
  assert.equal(ORDER_FILL_POLICY_CODES.FOK, 1);
  assert.equal(ORDER_FILL_POLICY_CODES.IOC, 2);
  assert.equal(ORDER_FILL_POLICY_CODES.RETURN, 3);
  assert.equal(ORDER_FILL_POLICY_CODES.BOC, 4);

  assert.equal(normalizeOrderFillPolicy('Immediate or Cancel'), 'IOC');
  assert.equal(normalizeOrderFillPolicy('fill or kill'), 'FOK');
  assert.equal(normalizeOrderFillPolicy('return'), 'RETURN');
  assert.equal(normalizeOrderFillPolicy('book or cancel'), 'BOC');

  assert.equal(isBocAllowedForOrderType('Buy Limit'), true);
  assert.equal(isBocAllowedForOrderType('Sell Limit'), true);
  assert.equal(isBocAllowedForOrderType('Market Execution'), false);
  assert.equal(isBocAllowedForOrderType('Buy Stop'), false);

  assert.equal(resolveDefaultFillPolicy({ fill_flags: 1 }, 'Market Execution'), 'FOK');
  assert.equal(resolveDefaultFillPolicy({ fill_flags: 6 }, 'Market Execution'), 'IOC');
});

test('OrderTicketScreen and OrderTicketIosLayout expose selectable Fill Policy instead of hardcoded label', () => {
  const ticketSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/OrderTicketScreen.tsx'),
    'utf8',
  );
  const iosLayoutSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/OrderTicketIosLayout.tsx'),
    'utf8',
  );

  assert.doesNotMatch(ticketSource, /fillPolicyLabel=\{t\('Immediate or Cancel'\)\}/);
  assert.doesNotMatch(ticketSource, /<InfoRow label=\{t\('Fill Policy'\)\} value=\{t\('Immediate or Cancel'\)\}/);
  assert.match(ticketSource, /execution_policy:\s*fillPolicy/);
  assert.match(iosLayoutSource, /onSelect=\{props\.onSelectFillPolicy\}/);
  assert.match(iosLayoutSource, /options=\{fillPolicyOptions\}/);
  assert.doesNotMatch(iosLayoutSource, /setFillPolicyOpen/);
});
