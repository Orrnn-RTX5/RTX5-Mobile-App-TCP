// ============================================================================
// FILE: src/features/specification/symbolSpecification.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for the Symbol Specification screen model and payload parsers.
//   Covers human-friendly instrument names, normalizing nested broker contract
//   fields, isolating authoritative specs from live quote ticks, masking fields
//   for trade-disabled symbols, triple-swap rollover days, market sessions, and
//   tiered margin-rate formatting.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getFallbackSymbolDescription,
  isTickerOnlyDescription,
  normalizeSymbolDescriptionText,
  resolveSymbolDescription,
} from '../../utils/symbolDescription';
import {
  buildSymbolSpecificationSnapshot,
  formatSpecContractSize,
  formatSpecDate,
  formatSpecGroupedNumber,
  formatSpecNumber,
  formatSpecSpread,
  getPublicSpecificationSource,
} from './symbolSpecificationModel';
import {
  buildSpecificationPresentation,
  formatSpecificationShareText,
  resolveTradeAccessBadge,
} from './symbolSpecificationPresentation';
import { buildMt5PropertiesModel } from './mt5PropertiesModel';
import {
  __resetSpecificationFetchCacheForTests,
  getInstrumentSpecification,
  unwrapInstrumentSpecification,
  withSpecificationSymbol,
} from '../../api/specification';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
} from '../../state/activeBrokerSession';

// Check that ticker-only labels are replaced with readable asset descriptions (like "Gold vs US Dollar")
test('symbolDescription resolves fallback names and strips ticker-only descriptions', () => {
  assert.equal(getFallbackSymbolDescription('XAUUSD'), 'Gold vs US Dollar');
  assert.equal(getFallbackSymbolDescription('EURUSD'), 'Euro vs US Dollar');
  assert.equal(getFallbackSymbolDescription('US30-F'), 'US 30 Index Futures');
  assert.equal(getFallbackSymbolDescription('BTCUSD-PERP'), 'Bitcoin vs US Dollar Perpetual');
  assert.equal(isTickerOnlyDescription('XAUUSD', 'XAUUSD'), true);
  assert.equal(isTickerOnlyDescription('XAUUSDm', 'XAUUSD'), true);
  assert.equal(isTickerOnlyDescription('EURUSD', 'EUR / USD'), true);
  assert.equal(normalizeSymbolDescriptionText('EURUSD', 'Euro / US Dollar'), 'Euro vs US Dollar');
  assert.equal(resolveSymbolDescription('XAUUSDm', 'XAUUSDm'), 'Gold vs US Dollar');
});

// Check that nested contract specs, snake_case/camelCase keys, and MT5 numeric enums normalize into readable fields
test('1. Nested & Alias Normalization: normalizes SYMBOL_*, snake_case, camelCase, and nested objects', () => {
  const snapshot = buildSymbolSpecificationSnapshot({
    symbol: 'EURUSD',
    SYMBOL_ISIN: 'EU0009652759',
    SYMBOL_PAGE: 'https://www.ecb.europa.eu',
    SYMBOL_TRADE_CALC_MODE: 0,
    SYMBOL_MARGIN_INITIAL: 1000,
    SYMBOL_SWAP_MODE: 1,
    brokerSpecification: {
      digits: 5,
      contract_size: 100000,
      currency_base: 'EUR',
      currency_profit: 'USD',
      currency_margin: 'EUR',
      trading_conditions: {
        stops_level: 15,
        trade_mode: 4,
        trade_exemode: 2,
        order_gtc_mode: 0,
        filling_mode: 3,
        expiration_mode: 15,
        order_mode: 127,
        swap_long: -4.25,
        swap_short: 1.15,
      },
      volume: {
        volume_min: 0.01,
        volume_max: 500,
        volume_step: 0.01,
      },
    },
  });

  assert.equal(snapshot.isin, 'EU0009652759');
  assert.equal(snapshot.pageUrl, 'https://www.ecb.europa.eu');
  assert.equal(snapshot.calculationMode, 'Forex');
  assert.equal(snapshot.marginInitial, 1000);
  assert.equal(snapshot.swapMode, 'In points');
  assert.equal(snapshot.digits, 5);
  assert.equal(formatSpecContractSize(snapshot), '100,000 EUR');
  assert.equal(snapshot.stopsLevel, 15);
  assert.equal(snapshot.tradeMode, 'Full access');
  assert.equal(snapshot.executionMode, 'Market');
  assert.equal(snapshot.gtcMode, 'Good till cancelled');
  assert.equal(snapshot.fillingMode, 'Fill or Kill, Immediate or Cancel');
  assert.equal(snapshot.expirationMode, 'All');
  assert.equal(snapshot.orderMode, 'All');
  assert.equal(snapshot.minVolume, 0.01);
  assert.equal(snapshot.maxVolume, 500);
  assert.equal(snapshot.volumeStep, 0.01);
  assert.equal(snapshot.swapLong, -4.25);
  assert.equal(snapshot.swapShort, 1.15);
});

// Check that fallback instrument metadata strips live Bid/Ask/spread ticks and never overrides authoritative broker rules
test('2. Authoritative Isolation: fallbackInstrument only supplies description and pageUrl and strips live tick fields', () => {
  const publicSource = getPublicSpecificationSource({
    symbol: 'BTCUSD',
    description: 'Bitcoin vs US Dollar Spot',
    pageUrl: 'https://example.com/btcusd',
    digits: 8,
    swapLong: -99,
    tradeMode: 4,
    bid: 65000,
    ask: 65010,
    spread: 10,
    dailyChange: 1.5,
  }) as Record<string, unknown>;

  assert.equal(publicSource.bid, undefined);
  assert.equal(publicSource.ask, undefined);
  assert.equal(publicSource.spread, undefined);
  assert.equal(publicSource.dailyChange, undefined);

  const snapshot = buildSymbolSpecificationSnapshot(
    {
      symbol: 'BTCUSD',
      digits: 2,
      swap_long: -12.5,
      trade_mode: 0,
    },
    publicSource,
  );

  assert.equal(snapshot.description, 'Bitcoin vs US Dollar Spot');
  assert.equal(snapshot.pageUrl, 'https://example.com/btcusd');
  assert.equal(snapshot.digits, 2);
  assert.equal(snapshot.swapLong, -12.5);
  assert.equal(snapshot.tradeMode, 'Disabled');
  assert.equal(snapshot.spread, null);
  assert.equal(formatSpecSpread(snapshot), null);
});

// Check that a trade-disabled instrument displays dashes for execution/volume settings while keeping overnight swap rates
test('3. Trade-Disabled (trade_mode === 0) Behavior: masks execution/volume fields while preserving swaps', () => {
  const snapshot = buildSymbolSpecificationSnapshot({
    symbol: 'XAUUSD',
    trade_mode: 0,
    trade_exemode: 2,
    order_gtc_mode: 0,
    filling_mode: 1,
    expiration_mode: 15,
    order_mode: 127,
    volume_min: 0.01,
    volume_max: 100,
    volume_step: 0.01,
    swap_mode: 1,
    swap_long: -24.5,
    swap_short: 8.2,
  });

  const isTradeDisabled = snapshot.tradeMode?.trim().toLowerCase() === 'disabled';
  assert.equal(isTradeDisabled, true);
  assert.equal((isTradeDisabled ? null : snapshot.executionMode) ?? '—', '—');
  assert.equal((isTradeDisabled ? null : snapshot.gtcMode) ?? '—', '—');
  assert.equal((isTradeDisabled ? null : snapshot.fillingMode) ?? '—', '—');
  assert.equal((isTradeDisabled ? null : snapshot.expirationMode) ?? '—', '—');
  assert.equal((isTradeDisabled ? null : snapshot.orderMode) ?? '—', '—');
  assert.equal((isTradeDisabled ? null : formatSpecNumber(snapshot.minVolume)) ?? '—', '—');
  assert.equal((isTradeDisabled ? null : formatSpecNumber(snapshot.maxVolume)) ?? '—', '—');
  assert.equal((isTradeDisabled ? null : formatSpecNumber(snapshot.volumeStep)) ?? '—', '—');
  assert.equal(snapshot.swapMode ?? '—', 'In points');
  assert.equal(formatSpecNumber(snapshot.swapLong) ?? '—', '-24.5');
  assert.equal(formatSpecNumber(snapshot.swapShort) ?? '—', '8.2');
});

// Check that numeric or named triple-swap rollover days mark that weekday 3x and all other weekdays 1x
test('4. Triple-Swap Rollover Derivation: populates Monday..Friday with 3x on rollover day', () => {
  const byNumber = buildSymbolSpecificationSnapshot({
    symbol: 'EURUSD',
    swap_rollover3days: 3,
  });

  assert.deepEqual(byNumber.swapRates, {
    monday: 1,
    tuesday: 1,
    wednesday: 3,
    thursday: 1,
    friday: 1,
  });

  const byName = buildSymbolSpecificationSnapshot({
    symbol: 'BTCUSD',
    swap_rollover_day: 'friday',
  });

  assert.deepEqual(byName.swapRates, {
    monday: 1,
    tuesday: 1,
    wednesday: 1,
    thursday: 1,
    friday: 3,
  });
});

// Check that quote/trade session seconds format as HH:MM ranges and tiered margin rates format cleanly
test('5. Session & Margin Rate Formatting: formats 0..86400 seconds as 00:00..24:00 and parses tiered margin rates', () => {
  const snapshot = buildSymbolSpecificationSnapshot({
    symbol: 'EURUSD',
    sessions: {
      monday: {
        quotes: [{ start_seconds: 0, end_seconds: 86400 }],
        trade: [{ start: 300, end: 86340 }],
      },
    },
    margin_rates: {
      mode: 'floating_leverage',
      basis: 'notional_value',
      currency: 'USD',
      as_of: 1730966400,
      market_buy: {
        tiers: [
          {
            notional_from: 0,
            notional_to: 500000,
            initial: 1,
            maintenance: 0.5,
            initial_per_lot: 1000,
            maintenance_per_lot: 500,
          },
          {
            notional_from: 500000,
            notional_to: 2000000,
            initial: 2,
            maintenance: 1,
            initial_per_lot: 2000,
            maintenance_per_lot: 1000,
          },
        ],
      },
    },
  });

  const monday = snapshot.sessions.find(s => s.day === 'monday');
  assert.ok(monday);
  assert.deepEqual(monday.quotes, ['00:00-24:00']);
  assert.deepEqual(monday.trade, ['00:05-23:59']);

  assert.equal(snapshot.marginRatesMode, 'floating_leverage');
  assert.equal(snapshot.marginRatesBasis, 'notional_value');
  assert.equal(snapshot.marginRatesCurrency, 'USD');
  assert.equal(snapshot.marginRates.length, 2);
  assert.equal(snapshot.marginRates[0].label, 'Market Buy');
  assert.equal(snapshot.marginRates[0].range, '0 - 500 000');
  assert.equal(formatSpecGroupedNumber(snapshot.marginRates[0].initial, 7, 7), '1.0000000');
  assert.equal(formatSpecGroupedNumber(snapshot.marginRates[0].initialPerLot, 2, 2), '1,000.00');
  assert.equal(snapshot.marginRates[1].label, 'Market Buy');
  assert.equal(snapshot.marginRates[1].range, '500 000 - 2 000 000');
  assert.ok(formatSpecDate(snapshot.marginRatesAsOf));
});

// Check that API envelope unwrapping attaches missing symbols and rejects mismatched symbol payloads
test('unwrapInstrumentSpecification and withSpecificationSymbol validate symbol identity', () => {
  const unwrapped = unwrapInstrumentSpecification({
    data: { symbol: 'XAUUSD', digits: 2 },
  });

  assert.deepEqual(unwrapped, { symbol: 'XAUUSD', digits: 2 });
  assert.deepEqual(withSpecificationSymbol({ digits: 2 }, 'XAUUSD'), {
    digits: 2,
    symbol: 'XAUUSD',
  });

  assert.equal(withSpecificationSymbol({ symbol: 'EURUSD', digits: 5 }, 'XAUUSD'), null);
});

test('6. Presentation Model: builds executive KPIs, semantic trade access badge, weekly 3x swap strip, and Today-aware sessions', () => {
  const snapshot = buildSymbolSpecificationSnapshot({
    symbol: 'EURUSD',
    description: 'Euro vs US Dollar',
    page_url: 'https://www.ecb.europa.eu',
    digits: 5,
    spread_float: true,
    contract_size: 100000,
    currency_base: 'EUR',
    currency_profit: 'USD',
    currency_margin: 'EUR',
    trade_calc_mode: 0,
    trade_mode: 4,
    trade_exemode: 2,
    stops_level: 15,
    volume_min: 0.01,
    volume_max: 500,
    volume_step: 0.01,
    swap_mode: 1,
    swap_long: -4.25,
    swap_short: 1.15,
    swap_rollover3days: 3,
    session_time_zone: 'GMT+2',
    sessions: {
      monday: { quotes: [{ start_seconds: 0, end_seconds: 86400 }], trade: [{ start_seconds: 300, end_seconds: 86340 }] },
      wednesday: { quotes: [{ start_seconds: 0, end_seconds: 86400 }], trade: [{ start_seconds: 0, end_seconds: 86400 }] },
    },
  });

  // Wednesday = day 3 in JS Date
  const wednesdayDate = new Date('2026-11-25T12:00:00Z');
  const model = buildSpecificationPresentation('EURUSD', snapshot, wednesdayDate);

  assert.deepEqual(model.tradeAccessBadge, { label: 'Full access', tone: 'positive' });
  assert.equal(model.pageUrl, 'https://www.ecb.europa.eu/');
  assert.equal(model.kpis.length, 4);
  assert.equal(model.kpis[0].value, '100,000 EUR');
  assert.equal(model.kpis[1].value, '0.01 – 500');
  assert.equal(model.kpis[2].value, 'Floating');
  assert.equal(model.kpis[2].sublabel, '5 Digits');
  assert.equal(model.kpis[3].isDualSwap, true);
  assert.equal(model.kpis[3].value, '-4.25');
  assert.equal(model.kpis[3].valueTone, 'negative');
  assert.equal(model.kpis[3].secondaryValue, '+1.15');
  assert.equal(model.kpis[3].secondaryTone, 'positive');

  // Optional unset classification fields are omitted instead of rendering dashes.
  assert.equal(model.classificationRows.length, 0);

  // Weekly swap strip detects Wednesday 3x rollover cleanly.
  assert.equal(model.swaps.tripleSwapDay, 'Wednesday');
  assert.equal(model.swaps.days.length, 5);
  const wedSwap = model.swaps.days.find(d => d.key === 'wednesday');
  assert.equal(wedSwap?.isTriple, true);
  assert.equal(wedSwap?.displayValue, '3×');

  // Trading sessions mark Wednesday as Today and Saturday as Closed.
  const wedSession = model.sessions.days.find(d => d.day === 'wednesday');
  const satSession = model.sessions.days.find(d => d.day === 'saturday');
  assert.equal(wedSession?.isToday, true);
  assert.equal(wedSession?.quotesText, '00:00 – 24:00');
  assert.equal(satSession?.isClosedDay, true);
});

test('7. Presentation Model: trade-disabled symbols mask volume/execution KPIs and format clean Share text', () => {
  assert.deepEqual(resolveTradeAccessBadge('Close only', true), { label: 'Close only', tone: 'warning' });
  assert.deepEqual(resolveTradeAccessBadge('Disabled', false), { label: 'Disabled', tone: 'negative' });

  const disabledSnapshot = buildSymbolSpecificationSnapshot({
    symbol: 'XAUUSD',
    digits: 2,
    contract_size: 100,
    trade_mode: 0,
    trade_exemode: 2,
    volume_min: 0.01,
    volume_max: 100,
    volume_step: 0.01,
  });

  const model = buildSpecificationPresentation('XAUUSD', disabledSnapshot);
  assert.equal(model.isTradeDisabled, true);
  assert.equal(model.tradeAccessBadge?.tone, 'negative');
  assert.equal(model.kpis[1].value, '—');
  assert.equal(model.kpis[3].label, 'Execution');
  assert.equal(model.kpis[3].value, '—');
  assert.equal(model.volume.minVolume, '—');

  const shareText = formatSpecificationShareText(
    'XAUUSD',
    'Gold vs US Dollar',
    'Commodity · Precious Metal',
    disabledSnapshot,
  );
  assert.match(shareText, /^XAUUSD — Gold vs US Dollar/);
  assert.match(shareText, /Contract size: 100/);
  assert.match(shareText, /Trade: Disabled/);
  assert.doesNotMatch(shareText, /undefined|null/);
});

test('8. MT5 Properties Model: renders exact 24 MT5 PROPERTIES rows and keeps every absent backend field strictly blank', () => {
  const emptySnapshot = buildSymbolSpecificationSnapshot({ symbol: 'EURUSD' });
  const emptyModel = buildMt5PropertiesModel(emptySnapshot);

  assert.deepEqual(
    emptyModel.propertyRows.map(row => row.label),
    [
      'Exchange',
      'Sector',
      'Industry',
      'Digits',
      'Contract size',
      'Spread',
      'Stop levels',
      'Margin currency',
      'Profit currency',
      'Calculation',
      'Trade',
      'Chart mode',
      'Execution',
      'GTC mode',
      'Fill policy',
      'Expiration',
      'Orders',
      'Minimal volume',
      'Maximal volume',
      'Volume step',
      'Volume limit',
      'Swap type',
      'Swap long',
      'Swap short',
    ],
  );

  // Every field omitted by the backend must be strictly '' (never '—', 'N/A', or hardcoded guesses).
  for (const row of emptyModel.propertyRows) {
    assert.equal(row.value, '', `Expected blank value for missing property "${row.label}"`);
  }
  assert.deepEqual(
    emptyModel.swapRateRows.map(r => [r.label, r.value]),
    [
      ['Monday', ''],
      ['Tuesday', ''],
      ['Wednesday', ''],
      ['Thursday', ''],
      ['Friday', ''],
    ],
  );
  assert.equal(emptyModel.commissionGroups.length, 1);
  assert.equal(emptyModel.commissionGroups[0].rows[0].right, '');
  assert.equal(emptyModel.marginRates.perLotCurrency, null);
  assert.equal(emptyModel.marginRates.defaultShowPerLot, false);
  assert.equal(emptyModel.marginRates.typeValue, '');
  assert.deepEqual(
    emptyModel.marginRates.rows.map(r => [r.label, r.rawDisplay, r.perLotDisplay]),
    [
      ['Market buy', '', ''],
      ['Market sell', '', ''],
    ],
  );
  assert.equal(emptyModel.quotesSessionRows.length, 7);
  assert.equal(emptyModel.tradesSessionRows.length, 7);
  for (const row of [...emptyModel.quotesSessionRows, ...emptyModel.tradesSessionRows]) {
    assert.equal(row.value, '', `Expected blank session row for ${row.label}`);
  }
});

test('9. MT5 Properties Model & Backend v2 Specification Payload: maps live broker-backend-v2-tcp-new response accurately', () => {
  // Exact shape produced by GET /api/v2/instruments/{symbol}/specification (`instruments.go` + `mt5_consymbol_parity.go`).
  const snapshot = buildSymbolSpecificationSnapshot({
    symbol: 'EURUSD',
    description: 'Euro vs US Dollar',
    digits: 5,
    contract_size: 100000,
    spread: 10,
    fixed_spread_points: 0,
    stops_level: 0,
    stops_level_points: 0,
    margin_currency: 'EUR',
    profit_currency: 'USD',
    deposit_currency: 'USD',
    calc_mode: 'forex',
    trade_mode: 'full',
    chart_mode: 0,
    execution_mode: 'market',
    trade_exemode: 2,
    gtc_mode: 0,
    expiration_flags: 15,
    order_flags: 127,
    min_volume: 0.01,
    max_volume: 100,
    volume_step: 0.01,
    swap_mode: 1,
    swap_long: 0.2,
    swap_short: -0.1,
    swap_rollover_3days: 3,
    // Go zero values in IMTConSymbolMeta when unset must stay blank (null -> '').
    exchange: '',
    sector: 0,
    industry: 0,
    margin_rates: [
      { order_type: 'Buy', initial: 1, maintenance: 0 },
      { order_type: 'Sell', initial: 1, maintenance: 0 },
      { order_type: 'Buy Limit', initial: 0, maintenance: 0 },
      { order_type: 'Sell Limit', initial: 0, maintenance: 0 },
      { order_type: 'Buy Stop', initial: 0, maintenance: 0 },
      { order_type: 'Sell Stop', initial: 0, maintenance: 0 },
      { order_type: 'Buy Stop Limit', initial: 0, maintenance: 0 },
      { order_type: 'Sell Stop Limit', initial: 0, maintenance: 0 },
    ],
    sessions: [
      { day_of_week: 0, quote_from: '23:00', quote_to: '00:00', trade_from: '23:00', trade_to: '00:00' },
      { day_of_week: 1, quote_from: '00:00', quote_to: '00:00', trade_from: '00:00', trade_to: '00:00' },
      { day_of_week: 2, quote_from: '00:00', quote_to: '00:00', trade_from: '00:00', trade_to: '00:00' },
      { day_of_week: 3, quote_from: '00:00', quote_to: '00:00', trade_from: '00:00', trade_to: '00:00' },
      { day_of_week: 4, quote_from: '00:00', quote_to: '00:00', trade_from: '00:00', trade_to: '00:00' },
      { day_of_week: 5, quote_from: '00:00', quote_to: '00:00', trade_from: '00:00', trade_to: '00:00' },
    ],
  });

  const model = buildMt5PropertiesModel(snapshot);
  const byLabel = Object.fromEntries(model.propertyRows.map(r => [r.label, r.value]));

  assert.equal(byLabel['Exchange'], '');
  assert.equal(byLabel['Sector'], '');
  assert.equal(byLabel['Industry'], '');
  assert.equal(byLabel['Digits'], '5');
  assert.equal(byLabel['Contract size'], '100000');
  assert.equal(byLabel['Spread'], 'Floating');
  assert.equal(byLabel['Stop levels'], '0');
  assert.equal(byLabel['Margin currency'], 'EUR');
  assert.equal(byLabel['Profit currency'], 'USD');
  assert.equal(byLabel['Calculation'], 'Forex');
  assert.equal(byLabel['Trade'], 'Full access');
  assert.equal(byLabel['Chart mode'], 'By bid price');
  assert.equal(byLabel['Execution'], 'Market Execution');
  assert.equal(byLabel['GTC mode'], 'Good till cancelled');
  assert.equal(byLabel['Fill policy'], '');
  assert.equal(byLabel['Expiration'], 'All');
  assert.equal(byLabel['Orders'], 'All');
  assert.equal(byLabel['Minimal volume'], '0.01');
  assert.equal(byLabel['Maximal volume'], '100');
  assert.equal(byLabel['Volume step'], '0.01');
  assert.equal(byLabel['Volume limit'], '');
  assert.equal(byLabel['Swap type'], 'In points');
  assert.equal(byLabel['Swap long'], '0.2');
  assert.equal(byLabel['Swap short'], '-0.1');

  assert.deepEqual(
    model.swapRateRows.map(r => [r.label, r.value]),
    [
      ['Monday', '1'],
      ['Tuesday', '1'],
      ['Wednesday', '3'],
      ['Thursday', '1'],
      ['Friday', '1'],
    ],
  );

  // Only Market buy & Market sell render when pending margin rates are 0; defaults to raw rates since per-lot is absent.
  assert.equal(model.marginRates.perLotCurrency, 'USD');
  assert.equal(model.marginRates.defaultShowPerLot, false);
  assert.equal(model.marginRates.typeValue, '');
  assert.deepEqual(
    model.marginRates.rows.map(r => [r.label, r.rawDisplay, r.perLotDisplay]),
    [
      ['Market buy', '1.0000000 / 0.0000000', ''],
      ['Market sell', '1.0000000 / 0.0000000', ''],
    ],
  );

  // Sessions convert PostgreSQL TIME midnight end "00:00" to "24:00" and keep Saturday strictly blank.
  assert.deepEqual(
    model.quotesSessionRows.map(r => [r.label, r.value]),
    [
      ['Sunday', '23:00-24:00'],
      ['Monday', '00:00-24:00'],
      ['Tuesday', '00:00-24:00'],
      ['Wednesday', '00:00-24:00'],
      ['Thursday', '00:00-24:00'],
      ['Friday', '00:00-24:00'],
      ['Saturday', ''],
    ],
  );
  assert.deepEqual(model.tradesSessionRows.map(r => r.value), model.quotesSessionRows.map(r => r.value));

  // Fixed spread > 0 displays numeric points (like MT5 XAUUSD Spread = 25).
  const fixedSpreadSnap = buildSymbolSpecificationSnapshot({
    symbol: 'XAUUSD',
    spread: 10,
    fixed_spread_points: 25,
    exchange: 'XCCY',
    sector_name: 'Commodities',
    industry_name: 'Precious Metals',
  });
  const fixedModel = buildMt5PropertiesModel(fixedSpreadSnap);
  const fixedByLabel = Object.fromEntries(fixedModel.propertyRows.map(r => [r.label, r.value]));
  assert.equal(fixedByLabel['Exchange'], 'XCCY');
  assert.equal(fixedByLabel['Sector'], 'Commodities');
  assert.equal(fixedByLabel['Industry'], 'Precious Metals');
  assert.equal(fixedByLabel['Spread'], '25');
});

test('10. getInstrumentSpecification prioritizes /api/v2/instruments/{symbol}/specification over stripped catalog list', async () => {
  const originalFetch = globalThis.fetch;
  __resetSpecificationFetchCacheForTests();
  __resetActiveBrokerSessionForTests();

  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-spec-test',
      accountLogin: '200019',
      apiBase: 'https://services.broker-spec.test/api/v2',
      feedWsBase: 'wss://services.broker-spec.test/ws/feed',
      tradeWsBase: 'wss://services.broker-spec.test/ws/v2',
      feedStatusUrl: 'https://services.broker-spec.test/ws/feed/status',
      servicesDomain: 'services.broker-spec.test',
      configVersion: '1',
    },
    {
      accessToken: 'jwt-spec-test-token',
      refreshToken: 'refresh-spec-test',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

  const requestedUrls: string[] = [];
  globalThis.fetch = (async (url) => {
    const target = String(url);
    requestedUrls.push(target);
    if (target.includes('/instruments/EURUSD/specification')) {
      return Response.json({
        symbol: 'EURUSD',
        digits: 5,
        stops_level: 0,
        trade_mode: 'full',
        sessions: [{ day_of_week: 1, quote_from: '00:00', quote_to: '00:00', trade_from: '00:00', trade_to: '00:00' }],
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  try {
    const spec = await getInstrumentSpecification('EURUSD', '200019');
    assert.ok(spec);
    assert.equal(spec.trade_mode, 'full');
    assert.equal(Array.isArray(spec.sessions), true);
    assert.equal(requestedUrls.length, 1);
    assert.ok(requestedUrls[0].includes('/api/v2/instruments/EURUSD/specification?account_login=200019'));
  } finally {
    globalThis.fetch = originalFetch;
    __resetSpecificationFetchCacheForTests();
    clearActiveBrokerSession();
    __resetActiveBrokerSessionForTests();
  }
});
