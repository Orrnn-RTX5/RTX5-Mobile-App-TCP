// =============================================================================
// FILE: quoteCardLayout.test.ts
//
// What this test file protects:
// The size rules of one row on the Quotes list (quoteCardLayout): the symbol column on the left
// and the two price columns (sell/bid and buy/ask) on the right.
//
// How it checks: it runs the real layout function with many screen widths and text sizes
// (fontScale is the user's text size setting; 1 is normal) and checks the result. "Stacked" means
// the prices move under the symbol because they do not fit beside it.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { resolveQuoteCardLayout } from './quoteCardLayout';

// On normal phone widths with normal text, the prices stay beside the symbol, the symbol keeps at
// least 100 points and each price column at least 64.
test('ordinary 320 to 430dp phones keep compact inline quote rows', () => {
  for (const width of [320, 360, 375, 390, 430]) {
    const layout = resolveQuoteCardLayout(width);
    assert.equal(layout.stacked, false, `${width}dp must not stack normal text`);
    const symbolSpace = layout.contentWidth - layout.priceColumnWidth * 2 - layout.priceGap - layout.columnGap;
    assert.ok(symbolSpace >= 100, `${width}dp must retain symbol space`);
    assert.ok(layout.priceColumnWidth >= 64, `${width}dp must retain both price columns`);
  }
});

// Very narrow windows or very large text stack the prices; slightly larger text, or a wide tablet,
// does not.
test('small windows and enlarged text stack only when the columns cannot fit', () => {
  assert.equal(resolveQuoteCardLayout(280).stacked, true);
  assert.equal(resolveQuoteCardLayout(360, 1.2).stacked, false);
  assert.equal(resolveQuoteCardLayout(360, 1.5).stacked, true);
  assert.equal(resolveQuoteCardLayout(768, 1.5).stacked, false);
});

// When stacked, the two price columns together never get wider than the card.
test('stacked price columns stay inside the card instead of widening it', () => {
  for (const width of [280, 320, 360]) {
    const layout = resolveQuoteCardLayout(width, 2);
    assert.equal(layout.stacked, true);
    assert.ok(layout.priceColumnWidth * 2 + layout.priceGap <= layout.contentWidth);
  }
});

// The layout follows the width it is given: 320 points uses the compact spacing, 360 does not, and
// a rotated phone minus the notch areas still fits the prices inline.
test('rotation and safe-area reduced widths recalculate quote geometry', () => {
  assert.equal(resolveQuoteCardLayout(360).compact, false);
  assert.equal(resolveQuoteCardLayout(320).compact, true);
  assert.equal(resolveQuoteCardLayout(844 - 59 * 2).stacked, false);
});

test('QuotesScreen keeps Vol and Spread on a single non-wrapping line', () => {
  const quotesSource = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'),
    'utf8',
  );

  const cardRow2Block = quotesSource.match(/cardRow2:\s*\{([\s\S]*?)\n\s*\},/)?.[1] ?? '';
  assert.match(cardRow2Block, /flexWrap:\s*'nowrap'/);
  assert.doesNotMatch(cardRow2Block, /flexWrap:\s*'wrap'/);

  const statValueBlock = quotesSource.match(/statValue:\s*\{([\s\S]*?)\},/)?.[1] ?? '';
  assert.doesNotMatch(
    statValueBlock,
    /\bfontSize\b/,
    'nested statValue spans must inherit scaled fontSize from volSpreadText',
  );

  assert.match(
    quotesSource,
    /style=\{\[sc\.volSpreadText, \{ color: secondaryText \}\]\}\s*numberOfLines=\{1\}\s*ellipsizeMode="tail"\s*adjustsFontSizeToFit=\{shouldFitMetaRow\}\s*minimumFontScale=\{0\.62\}/,
  );
});
