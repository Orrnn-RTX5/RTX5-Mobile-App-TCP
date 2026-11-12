// =============================================================================
// FILE: marketStatisticsCardShellSource.test.ts
//
// What this test file protects:
// The card look of the Market Statistics screen (the screen with statistics for one symbol).
//
// How it checks: it reads the screen's styles file as text, cuts out four card styles and checks
// that each uses the same card look as the Accounts screen: rounded corners of 16, a 1-point
// border, and the same shadow values in light and dark mode.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// All four panels must share one card look, and none of the older shadow or border values may come
// back.
test('market statistics cards use the accounts live card shell', () => {
  const source = readSource('src/features/quotes/MarketStatisticsScreen/styles.ts');
  const styleNames = ['heroPanel', 'sectionPanel', 'rangePanel', 'sentimentPanel'];

  for (const styleName of styleNames) {
    // Find the start of the style block and the line that closes it, and cut that text out.
    const styleStart = source.indexOf(`${styleName}: {`);
    const styleEnd = source.indexOf('\n    },', styleStart);
    const styleSource = source.slice(styleStart, styleEnd);

    assert.notEqual(styleStart, -1, `${styleName} style should exist`);
    assert.notEqual(styleEnd, -1, `${styleName} style should close`);
    assert.match(styleSource, /borderRadius: 16/);
    assert.match(styleSource, /borderWidth: 1/);
    assert.match(styleSource, /borderColor: T\.border/);
    assert.match(styleSource, /shadowColor: isDark \? '#000000' : '#64748B'/);
    assert.match(styleSource, /shadowOffset: \{ width: 0, height: isDark \? 4 : 2 \}/);
    assert.match(styleSource, /shadowOpacity: isDark \? 0\.08 : 0\.06/);
    assert.match(styleSource, /shadowRadius: isDark \? 16 : 8/);
    assert.match(styleSource, /elevation: isDark \? 4 : 1/);
    assert.doesNotMatch(styleSource, /borderColor,|shadowColor,|height: 8|height: 10|shadowRadius: (18|24)|elevation: [23]/);
  }
});
