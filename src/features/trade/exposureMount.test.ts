import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { calculateAccountExposure } from './exposure';

test('calculateAccountExposure nets long and short positions accurately across assets', () => {
  const summary = calculateAccountExposure({
    positions: [
      { symbol: 'EURUSD', side: 'buy', volume: 0.2, currentPrice: 1.1, contractSize: 100_000 },
      { symbol: 'EURUSD', side: 'sell', volume: 0.05, currentPrice: 1.1, contractSize: 100_000 },
      { symbol: 'XAUUSD', side: 'sell', volume: 0.1, currentPrice: 2500, contractSize: 100 },
    ],
    account: {
      currency: 'USD',
      equity: 10_000,
      freeMargin: 8_000,
      balance: 10_000,
      leverage: 100,
    },
  });

  const eur = summary.rows.find((row) => row.asset === 'EUR');
  const xau = summary.rows.find((row) => row.asset === 'XAU');
  if (!eur || !xau) {
    throw new Error('Expected EUR and XAU exposure rows.');
  }
  assert.equal(eur.side, 'LONG');
  assert.ok(Math.abs(eur.volume - 0.15) < 1e-6);
  assert.equal(xau.side, 'SHORT');
  assert.ok(Math.abs(xau.signedNotional - -25_000) < 1e-6);
  assert.ok(summary.longPercent > 0 && summary.shortPercent > 0);
});

test('AccountExposurePanel mounts calculateAccountExposure and ChartAnalyticsScreen drops static Upcoming HMR Periods', () => {
  const panelSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/TradeScreen/AccountExposurePanel.tsx'),
    'utf8',
  );
  const tradeScreenSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeScreen.tsx'),
    'utf8',
  );
  const analyticsSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartAnalyticsScreen.tsx'),
    'utf8',
  );

  assert.match(panelSource, /calculateAccountExposure\(/);
  assert.match(tradeScreenSource, /AccountExposurePanel/);
  assert.match(tradeScreenSource, /activeSection === 'exposure'/);
  assert.doesNotMatch(analyticsSource, /Upcoming HMR Periods/);
  assert.doesNotMatch(analyticsSource, /No upcoming HMR periods/);
});
