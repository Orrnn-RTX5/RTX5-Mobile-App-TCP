import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

test('Trade screen omits Exposure tab/panel and ChartAnalyticsScreen drops static Upcoming HMR Periods', () => {
  const tradeScreenSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeScreen.tsx'),
    'utf8',
  );
  const summaryHeaderSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/TradeScreen/SummaryHeader.tsx'),
    'utf8',
  );
  const tradeIosLayoutSource = readFileSync(
    resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeIosLayout.tsx'),
    'utf8',
  );
  const analyticsSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartAnalyticsScreen.tsx'),
    'utf8',
  );

  assert.equal(
    existsSync(resolve(process.cwd(), 'src/features/trade/TradeScreen/AccountExposurePanel.tsx')),
    false,
  );
  assert.equal(existsSync(resolve(process.cwd(), 'src/features/trade/exposure.ts')), false);

  assert.doesNotMatch(tradeScreenSource, /AccountExposurePanel|'exposure'/);
  assert.doesNotMatch(summaryHeaderSource, /trade\.section\.exposure|'exposure'/);
  assert.doesNotMatch(tradeIosLayoutSource, /trade\.section\.exposure|'exposure'/);
  assert.doesNotMatch(analyticsSource, /Upcoming HMR Periods/);
  assert.doesNotMatch(analyticsSource, /No upcoming HMR periods/);
});
