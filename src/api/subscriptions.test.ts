import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  fetchActiveSubscriptions,
  normalizeActiveSubscriptionsResponse,
} from './subscriptions';

test('normalizeActiveSubscriptionsResponse supports both PascalCase Go DTO and snake_case payloads', () => {
  const normalized = normalizeActiveSubscriptionsResponse({
    subscriptions: [
      {
        SubscriptionID: 'sub-1',
        ProductID: 'Level2-Depth',
        TierID: 'Pro',
        Status: 'active',
        AutoProlong: true,
        CancelAtPeriodEnd: false,
        CurrentPeriodEnd: '2027-01-01T00:00:00Z',
        Currency: 'USD',
        LastChargedAmount: 29.99,
      },
      {
        subscription_id: 'sub-2',
        product_id: 'Signals-Feed',
        tier_id: 'Starter',
        status: 'trialing',
        auto_prolong: false,
        cancel_at_period_end: true,
        currency: 'EUR',
        last_charged_amount: 0,
      },
    ],
  });

  assert.equal(normalized.subscriptions.length, 2);
  assert.equal(normalized.subscriptions[0].subscriptionId, 'sub-1');
  assert.equal(normalized.subscriptions[0].productId, 'Level2-Depth');
  assert.equal(normalized.subscriptions[0].autoProlong, true);
  assert.equal(normalized.subscriptions[1].subscriptionId, 'sub-2');
  assert.equal(normalized.subscriptions[1].cancelAtPeriodEnd, true);

  // Go RTXSubscriptionStatus uint8 enum (1..6) and *big.Rat fraction text ("2999/100")
  const goSerialized = normalizeActiveSubscriptionsResponse({
    subscriptions: [
      {
        SubscriptionID: 42,
        ProductID: 10,
        TierID: 2,
        Status: 2,
        AutoProlong: true,
        CancelAtPeriodEnd: false,
        CurrentPeriodEnd: '2027-02-01T00:00:00Z',
        Currency: 'USD',
        LastChargedAmount: '2999/100',
      },
      {
        SubscriptionID: 43,
        ProductID: 11,
        TierID: 1,
        Status: 1,
        Currency: 'USD',
        LastChargedAmount: '0/1',
      },
      {
        SubscriptionID: 44,
        ProductID: 12,
        TierID: 3,
        Status: 3,
        Currency: 'EUR',
        LastChargedAmount: '1500/100',
      },
    ],
  });

  assert.equal(goSerialized.subscriptions[0].status, 'active');
  assert.equal(goSerialized.subscriptions[0].lastChargedAmount, 29.99);
  assert.equal(goSerialized.subscriptions[1].status, 'trial');
  assert.equal(goSerialized.subscriptions[1].lastChargedAmount, 0);
  assert.equal(goSerialized.subscriptions[2].status, 'past_due');
  assert.equal(goSerialized.subscriptions[2].lastChargedAmount, 15);
});

test('fetchActiveSubscriptions calls /subscriptions/active and handles empty 404 gracefully', async () => {
  let calledUrl = '';
  const result = await fetchActiveSubscriptions(
    { login: '9003', brokerId: 'demo-broker' },
    {
      requestFn: async (endpoint, init) => {
        calledUrl = endpoint;
        assert.equal(init?.method, 'GET');
        return new Response(
          JSON.stringify({
            subscriptions: [
              {
                SubscriptionID: 'sub-9003',
                ProductID: 'RTX5-Data',
                TierID: 'Institutional',
                Status: 'active',
                Currency: 'USD',
                LastChargedAmount: 49,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );

  assert.equal(calledUrl, '/subscriptions/active?login=9003&broker_id=demo-broker');
  assert.equal(result.subscriptions.length, 1);
  assert.equal(result.subscriptions[0].productId, 'RTX5-Data');

  const emptyOn404 = await fetchActiveSubscriptions(
    { login: '9003' },
    {
      requestFn: async () => new Response(null, { status: 404 }),
    },
  );
  assert.deepEqual(emptyOn404.subscriptions, []);
});

test('SubscriptionsScreen route stays registered while Subscriptions entry is hidden from SettingsScreen', () => {
  const settingsSource = readFileSync(
    resolve(process.cwd(), 'src/features/settings/SettingsScreen/SettingsScreen.tsx'),
    'utf8',
  );
  const routeSource = readFileSync(
    resolve(process.cwd(), 'app/settings/subscriptions.tsx'),
    'utf8',
  );
  const layoutSource = readFileSync(
    resolve(process.cwd(), 'app/_layout.tsx'),
    'utf8',
  );

  assert.doesNotMatch(settingsSource, /'\/settings\/subscriptions'/);
  assert.doesNotMatch(settingsSource, /title:\s*'Subscriptions'/);
  assert.doesNotMatch(settingsSource, /title=\{t\('Subscriptions'\)\}/);
  assert.match(routeSource, /SubscriptionsScreen/);
  assert.match(layoutSource, /name='settings\/subscriptions'/);
});
