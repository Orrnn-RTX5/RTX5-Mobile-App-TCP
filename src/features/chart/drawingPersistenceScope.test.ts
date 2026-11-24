import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GUEST_CHART_ACCOUNT_LOGIN,
  GUEST_CHART_BROKER_ID,
  buildScopedChartBucketKey,
  getChartDrawingBucketKey,
  mergeTenantSymbolRecordsIntoScopedMap,
  migrateLegacyScopedRecords,
  normalizeChartPersistenceTenant,
  parseScopedChartBucketKey,
  projectTenantRecordsBySymbol,
  sanitizePersistedChartDrawings,
  sanitizePersistedChartIndicator,
  sanitizePersistedChartIndicators,
  type PersistedChartDrawing,
  type PersistedChartIndicator,
  type PersistedChartIndicatorsBySymbol,
} from './drawingPersistence';

const makeSampleDrawing = (id: string, symbol = 'EURUSD'): PersistedChartDrawing => ({
  id,
  kind: 'trendline',
  symbol,
  label: `Trend ${id}`,
  hidden: false,
  locked: false,
  selected: false,
  reverse: false,
  points: [
    { time: 1_760_000_000, price: 1.081 },
    { time: 1_760_000_600, price: 1.092 },
  ],
});

const makeSampleIndicator = (id: string, indicatorId = 'rsi'): PersistedChartIndicator => ({
  id,
  indicatorId,
  symbol: 'EURUSD',
  visible: true,
  params: { period: 14, source: 'close' },
  colors: { line: '#4FD1C5' },
  levels: [
    { value: 30, style: 'dashed', lineWidth: 1, color: '#94A3B8' },
    { value: 70, style: 'dashed', lineWidth: 1, color: '#94A3B8' },
  ],
});

test('buildScopedChartBucketKey formats ${brokerId.toLowerCase()}::${accountLogin}::${symbol} and handles guest fallback', () => {
  assert.equal(
    buildScopedChartBucketKey({ brokerId: 'Orrnn-Live', accountLogin: '200025' }, 'eur/usd'),
    'orrnn-live::200025::EURUSD',
  );
  assert.equal(
    buildScopedChartBucketKey({ brokerId: 'BrokerA', accountLogin: 'ACC-9' }, '  gbpusd '),
    'brokera::ACC-9::GBPUSD',
  );
  assert.equal(
    buildScopedChartBucketKey(null, 'EURUSD'),
    `${GUEST_CHART_BROKER_ID}::${GUEST_CHART_ACCOUNT_LOGIN}::EURUSD`,
  );
  assert.equal(
    buildScopedChartBucketKey({ brokerId: 'Orrnn-Live', accountLogin: '' }, ''),
    `${GUEST_CHART_BROKER_ID}::${GUEST_CHART_ACCOUNT_LOGIN}::DEFAULT`,
  );
  assert.equal(getChartDrawingBucketKey('  gbpusd  '), 'GBPUSD');
  assert.equal(getChartDrawingBucketKey(''), 'DEFAULT');
});

test('parseScopedChartBucketKey distinguishes scoped keys, legacy unscoped keys, and malformed keys', () => {
  assert.deepEqual(parseScopedChartBucketKey('Rtx5-Broker::200025::eur/usd'), {
    brokerId: 'rtx5-broker',
    accountLogin: '200025',
    symbol: 'EURUSD',
    isGuest: false,
    isLegacyUnscoped: false,
  });

  assert.deepEqual(parseScopedChartBucketKey('EURUSD'), {
    brokerId: GUEST_CHART_BROKER_ID,
    accountLogin: GUEST_CHART_ACCOUNT_LOGIN,
    symbol: 'EURUSD',
    isGuest: true,
    isLegacyUnscoped: true,
  });

  assert.deepEqual(parseScopedChartBucketKey(`${GUEST_CHART_BROKER_ID}::1001::EURUSD`), {
    brokerId: GUEST_CHART_BROKER_ID,
    accountLogin: GUEST_CHART_ACCOUNT_LOGIN,
    symbol: 'EURUSD',
    isGuest: true,
    isLegacyUnscoped: false,
  });

  assert.equal(parseScopedChartBucketKey(''), null);
  assert.equal(parseScopedChartBucketKey('only::two'), null);
  assert.equal(parseScopedChartBucketKey('::123::EURUSD'), null);
  assert.equal(parseScopedChartBucketKey('broker:: ::EURUSD'), null);
});

test('migrateLegacyScopedRecords migrates unscoped keys once without leaking into other accounts or brokers', () => {
  const legacyRaw = {
    EURUSD: [makeSampleDrawing('d-legacy-eur')],
    'gbp/usd': [makeSampleDrawing('d-legacy-gbp', 'GBPUSD')],
  };

  // First migration while signed into Account A claims the legacy unscoped entries for Account A
  // and strips all unscoped keys.
  const firstMigration = migrateLegacyScopedRecords(
    legacyRaw,
    { brokerId: 'BrokerA', accountLogin: '1001' },
    sanitizePersistedChartDrawings,
  );
  assert.equal(firstMigration.migratedLegacyKeys, true);
  assert.deepEqual(Object.keys(firstMigration.recordsByScopedKey).sort(), [
    'brokera::1001::EURUSD',
    'brokera::1001::GBPUSD',
  ]);

  // Second read when signed into Account B (same login on BrokerB, or different login on BrokerA) sees zero leaked drawings.
  const sameLoginDifferentBroker = projectTenantRecordsBySymbol(
    firstMigration.recordsByScopedKey,
    { brokerId: 'BrokerB', accountLogin: '1001' },
  );
  const differentLoginSameBroker = projectTenantRecordsBySymbol(
    firstMigration.recordsByScopedKey,
    { brokerId: 'BrokerA', accountLogin: '2002' },
  );
  assert.deepEqual(sameLoginDifferentBroker, {});
  assert.deepEqual(differentLoginSameBroker, {});
});

test('migrateLegacyScopedRecords quarantines unscoped keys to guest when logged out or when another tenant already exists', () => {
  const legacyRaw = { EURUSD: [makeSampleDrawing('d-guest')] };

  const loggedOutMigration = migrateLegacyScopedRecords(
    legacyRaw,
    null,
    sanitizePersistedChartDrawings,
  );
  assert.equal(loggedOutMigration.migratedLegacyKeys, true);
  assert.deepEqual(Object.keys(loggedOutMigration.recordsByScopedKey), [
    `${GUEST_CHART_BROKER_ID}::${GUEST_CHART_ACCOUNT_LOGIN}::EURUSD`,
  ]);
  assert.deepEqual(
    projectTenantRecordsBySymbol(loggedOutMigration.recordsByScopedKey, {
      brokerId: 'BrokerA',
      accountLogin: '1001',
    }),
    {},
  );

  // Even if stray unscoped keys appear when another authenticated tenant already exists on disk,
  // they are quarantined into guest instead of being attributed to Account B.
  const mixedMigration = migrateLegacyScopedRecords(
    {
      'brokera::1001::EURUSD': [makeSampleDrawing('d-a')],
      USDJPY: [makeSampleDrawing('d-stray', 'USDJPY')],
    },
    { brokerId: 'BrokerB', accountLogin: '2002' },
    sanitizePersistedChartDrawings,
  );
  assert.deepEqual(
    projectTenantRecordsBySymbol(mixedMigration.recordsByScopedKey, {
      brokerId: 'BrokerB',
      accountLogin: '2002',
    }),
    {},
  );
  assert.equal(
    mixedMigration.recordsByScopedKey[`${GUEST_CHART_BROKER_ID}::${GUEST_CHART_ACCOUNT_LOGIN}::USDJPY`]?.[0]?.id,
    'd-stray',
  );
});

test('mergeTenantSymbolRecordsIntoScopedMap isolates updates across (brokerId, accountLogin) pairs', () => {
  const tenantA = normalizeChartPersistenceTenant({ brokerId: 'BrokerA', accountLogin: '1001' });
  const tenantB = normalizeChartPersistenceTenant({ brokerId: 'BrokerB', accountLogin: '1001' });

  let scopedIndicators: PersistedChartIndicatorsBySymbol = {};
  scopedIndicators = mergeTenantSymbolRecordsIntoScopedMap(scopedIndicators, tenantA, {
    EURUSD: [makeSampleIndicator('ind-a1', 'rsi')],
  });
  scopedIndicators = mergeTenantSymbolRecordsIntoScopedMap(scopedIndicators, tenantB, {
    EURUSD: [makeSampleIndicator('ind-b1', 'macd')],
  });

  // Replace Tenant A indicators with a cleared list; Tenant B remains untouched.
  scopedIndicators = mergeTenantSymbolRecordsIntoScopedMap(scopedIndicators, tenantA, {
    EURUSD: [] as PersistedChartIndicator[],
  });

  assert.deepEqual(projectTenantRecordsBySymbol(scopedIndicators, tenantA), { EURUSD: [] });
  assert.equal(
    projectTenantRecordsBySymbol(scopedIndicators, tenantB).EURUSD?.[0]?.indicatorId,
    'macd',
  );
});

test('sanitizePersistedChartIndicators validates indicator configs and drops malformed items', () => {
  assert.equal(sanitizePersistedChartIndicator(null), null);
  assert.equal(sanitizePersistedChartIndicator({}), null);

  const cleaned = sanitizePersistedChartIndicators([
    null,
    { id: 'bad' },
    {
      id: '  ind-ema-20  ',
      indicatorId: '  ema ',
      symbol: ' EURUSD ',
      visible: false,
      params: { period: 20, invalidObj: { nested: 1 }, applyTo: 'close', showSignal: true },
      colors: { main: ' #00FF88 ', empty: '   ', badType: 123 },
      levels: [
        { value: 50, style: 'dotted', lineWidth: 2, color: ' #FFFFFF ' },
        { value: Number.NaN },
      ],
      createdAt: 1000,
    },
  ]);

  assert.deepEqual(cleaned, [
    {
      id: 'ind-ema-20',
      indicatorId: 'ema',
      symbol: 'EURUSD',
      visible: false,
      params: { period: 20, applyTo: 'close', showSignal: true },
      colors: { main: '#00FF88' },
      levels: [{ value: 50, style: 'dotted', lineWidth: 2, color: '#FFFFFF' }],
      createdAt: 1000,
    },
  ]);
});
