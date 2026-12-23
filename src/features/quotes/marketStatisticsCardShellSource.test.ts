// =============================================================================
// FILE: marketStatisticsCardShellSource.test.ts
//
// What this test file protects:
// The monochrome institutional card look of the Market Statistics screen (matching Quote Details
// and Properties): 16px rounded corners, crisp 1px border, flat #1E1E1E / #FFFFFF surface, and
// no legacy sentiment panel or heavy shadows.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { getMeta } from './instrumentMeta';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('market statistics cards share the unified monochrome institutional card shell', () => {
  const source = readSource('src/features/quotes/MarketStatisticsScreen/styles.ts');
  const styleNames = ['card', 'analyticsCard'];

  assert.match(source, /const panelBg = isDark \? '#1E1E1E' : '#FFFFFF';/);
  assert.match(source, /const cardBorder = isDark \? 'rgba\(148,163,184,0\.16\)' : '#E3E8F0';/);
  assert.doesNotMatch(source, /sentimentPanel|sentimentTrack|sentimentCaption/);

  for (const styleName of styleNames) {
    const styleStart = source.indexOf(`${styleName}: {`);
    const styleEnd = source.indexOf('\n    },', styleStart);
    const styleSource = source.slice(styleStart, styleEnd);

    assert.notEqual(styleStart, -1, `${styleName} style should exist`);
    assert.notEqual(styleEnd, -1, `${styleName} style should close`);
    assert.match(styleSource, /borderRadius: 16/);
    assert.match(styleSource, /borderWidth: 1/);
    assert.match(styleSource, /borderColor: cardBorder/);
    assert.match(styleSource, /backgroundColor: panelBg/);
  }
});

test('market statistics aligns Points baseline with Net Change (Prev Close -> Open fallback) and classifies non-FX symbols accurately', () => {
  const screenSource = readSource('src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx');
  assert.match(
    screenSource,
    /const dailyReferencePrice = Number\.isFinite\(previousClosePrice\) && previousClosePrice > 0\s*\?\s*previousClosePrice\s*:\s*openPrice;/,
  );
  assert.match(screenSource, /q\.bid - dailyReferencePrice/);
  assert.match(screenSource, /const roundedPoints = Number\.isFinite\(pointsChange\) \? \(Math\.round\(pointsChange\) \|\| 0\) : Number\.NaN;/);

  const eth = getMeta('ETHUSD');
  assert.equal(eth.name, 'Ethereum / US Dollar');
  assert.equal(eth.category, 'Crypto');
  assert.equal(eth.sector, 'Digital Asset');

  const xag = getMeta('XAGUSD');
  assert.equal(xag.name, 'Silver / US Dollar');
  assert.equal(xag.category, 'Commodity');
  assert.equal(xag.sector, 'Precious Metal');

  const eurcad = getMeta('EURCAD');
  assert.equal(eurcad.name, 'Euro / Canadian Dollar');
  assert.equal(eurcad.category, 'Cross');
  assert.equal(eurcad.sector, 'Currency');

  const eurusd = getMeta('EURUSD');
  assert.equal(eurusd.category, 'Major');
  assert.equal(eurusd.sector, 'Currency');

  const us30 = getMeta('US30');
  assert.equal(us30.category, 'Index');
  assert.equal(us30.sector, 'Equity Index');
});
