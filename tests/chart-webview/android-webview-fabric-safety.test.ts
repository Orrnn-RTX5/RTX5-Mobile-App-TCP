import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(process.cwd());

function walkTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkTsFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

test('Android Fabric safety: no WebView passes string dataDetectorTypes or unguarded iOS-only props', () => {
  const sourceFiles = [
    ...walkTsFiles(join(ROOT, 'app')),
    ...walkTsFiles(join(ROOT, 'src')),
  ];

  for (const file of sourceFiles) {
    const src = readFileSync(file, 'utf8');
    if (!src.includes('<WebView')) continue;

    // On React Native Fabric Android, `WebView.android.js` spreads unknown props straight
    // to `RNCWebView`, whose codegen `RNCWebViewManagerDelegate` casts `dataDetectorTypes`
    // directly to `(ReadableArray) value`. Passing a string literal (`dataDetectorTypes="none"`)
    // throws an immediate fatal `ClassCastException` on the Android UI thread.
    assert.doesNotMatch(
      src,
      /dataDetectorTypes\s*=\s*["']/,
      `${file} must never pass string dataDetectorTypes="..." directly to <WebView>`,
    );
    assert.doesNotMatch(
      src,
      /\ballowsLinkPreview\s*=\s*\{/,
      `${file} must gate allowsLinkPreview strictly behind Platform.OS === 'ios'`,
    );
    assert.doesNotMatch(
      src,
      /\btextInteractionEnabled\s*=\s*\{/,
      `${file} must gate textInteractionEnabled strictly behind Platform.OS === 'ios'`,
    );
  }
});

test('ChartScreen and LiveChartPreview gate iOS-only WebView props behind Platform.OS === ios with array dataDetectorTypes', () => {
  const chartSrc = readFileSync(join(ROOT, 'src/features/chart/ChartScreen.native.tsx'), 'utf8');
  const previewSrc = readFileSync(join(ROOT, 'src/features/chart/preview/LiveChartPreview.native.tsx'), 'utf8');

  assert.match(
    chartSrc,
    /const IOS_ONLY_CHART_WEBVIEW_PROPS[\s\S]*?Platform\.OS === 'ios'[\s\S]*?allowsLinkPreview:\s*false[\s\S]*?textInteractionEnabled:\s*false[\s\S]*?dataDetectorTypes:\s*\['none'\]/,
  );
  assert.match(chartSrc, /\{\.\.\.IOS_ONLY_CHART_WEBVIEW_PROPS\}/);

  assert.match(
    previewSrc,
    /const IOS_ONLY_PREVIEW_WEBVIEW_PROPS[\s\S]*?Platform\.OS === 'ios'[\s\S]*?allowsLinkPreview:\s*false[\s\S]*?textInteractionEnabled:\s*false[\s\S]*?dataDetectorTypes:\s*\['none'\]/,
  );
  assert.match(previewSrc, /\{\.\.\.IOS_ONLY_PREVIEW_WEBVIEW_PROPS\}/);
});
