import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveNextRetainedMount } from '../companyRuntime';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('RetainedLazyMount latches true only on first activation and retains across subsequent inactive transitions', () => {
  assert.equal(resolveNextRetainedMount(false, false), false);
  assert.equal(resolveNextRetainedMount(false, true), true);
  assert.equal(resolveNextRetainedMount(true, false), true);
  assert.equal(resolveNextRetainedMount(true, true), true);
});

test('CompanyScreen enforces minimal toolbar parity, WebView security, lazy mount, and error/fallback contracts', () => {
  const screenSource = readSource('src/features/company/CompanyScreen.tsx');
  const runtimeSource = readSource('src/features/company/companyRuntime.ts');

  // Strict testIDs and accessible labels
  assert.match(screenSource, /testID="company-tab"/);
  assert.match(screenSource, /testID="company-webview"/);
  assert.match(screenSource, /accessibilityLabel="Refresh"/);
  assert.match(screenSource, /Loading…/);
  assert.match(screenSource, /COMPANY_FALLBACK_MESSAGE/);

  // Strict minimal toolbar parity: NO Open in browser button, NO Linking.openURL inside CompanyScreen, NO raw URL rendered in JSX
  const renderedJsx = screenSource.slice(screenSource.indexOf('testID="company-tab"'));
  assert.doesNotMatch(renderedJsx, /Open in browser/i);
  assert.doesNotMatch(screenSource, /Linking\.openURL/);
  assert.doesNotMatch(renderedJsx, /https:\/\/orrnn\.com/);
  assert.doesNotMatch(renderedJsx, /<Text[^>]*>[\s\S]*resolvedUrl[\s\S]*<\/Text>/);

  // Strict WebView security props
  assert.match(screenSource, /originWhitelist=\{\['https:\/\/\*'\]\}/);
  assert.match(screenSource, /allowFileAccess=\{false\}/);
  assert.match(screenSource, /mixedContentMode="never"/);
  assert.match(screenSource, /androidLayerType="none"/);
  assert.match(screenSource, /javaScriptEnabled/);
  assert.match(screenSource, /domStorageEnabled/);
  assert.match(screenSource, /setSupportMultipleWindows=\{false\}/);
  assert.match(screenSource, /allowsBackForwardNavigationGestures/);
  assert.match(screenSource, /onLoadStart=\{handleLoadStart\}/);
  assert.match(screenSource, /onShouldStartLoadWithRequest=\{handleShouldStartLoadWithRequest\}/);
  assert.match(screenSource, /shouldAllowCompanyWebViewNavigation\(request\.url\)/);
  assert.match(screenSource, /onError=\{handleError\}/);
  assert.match(screenSource, /isIgnorableCompanyWebViewError\(/);
  assert.match(screenSource, /onHttpError=\{handleHttpError\}/);
  assert.match(screenSource, /isCompanyMainDocumentHttpError\(/);
  assert.match(screenSource, /COMPANY_WEBVIEW_LOAD_TIMEOUT_MS/);
  assert.match(screenSource, /onRenderProcessGone=\{handleProcessTerminated\}/);
  assert.match(screenSource, /onContentProcessDidTerminate=\{handleProcessTerminated\}/);
  assert.match(screenSource, /<RetainedLazyMount active=\{active\}>/);

  // Accessibility & typography hardening (no rigid height on toolbar text container, clamped chrome font scaling)
  assert.match(screenSource, /minHeight:\s*toolbarHeight/);
  assert.doesNotMatch(screenSource, /\bheight:\s*toolbarHeight\b/);
  assert.match(screenSource, /maxFontSizeMultiplier=\{MAX_FONT_SIZE_MULTIPLIER\.chrome\}/);
  assert.doesNotMatch(screenSource, /fontSize:\s*\d+/);

  // Uses FastPressable and strict TypeScript (no `any`)
  assert.match(screenSource, /FastPressable as Pressable/);
  assert.doesNotMatch(screenSource, /:\s*any\b|\bas\s+any\b/);
  assert.doesNotMatch(runtimeSource, /:\s*any\b|\bas\s+any\b/);

  // Hermes-safe credential check in runtime
  assert.match(runtimeSource, /\/\^https\?:\\\/\\\/\[\^\/\?#\]\*@\/i/);
  assert.match(runtimeSource, /parsed\.username \|\| parsed\.password/);
});

test('SidebarDrawer wires Company section directly to sanitized system-browser redirect', () => {
  const drawerSource = readSource('src/ui/components/SidebarDrawer.tsx');

  assert.match(drawerSource, /label:\s*'Company'.*action:\s*'company-website'/);
  assert.match(drawerSource, /openCompanyInBrowser/);
  assert.match(drawerSource, /const openCompanyWebsiteFromSidebar = useCallback/);
  assert.match(drawerSource, /if \(item\.action === 'company-website'\) \{[\s\S]*openCompanyWebsiteFromSidebar\(\);/);
  assert.match(drawerSource, /item\.action === 'company-website'[\s\S]*name="open-outline"/);
});
