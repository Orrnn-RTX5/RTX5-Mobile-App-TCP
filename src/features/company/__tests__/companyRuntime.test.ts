import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COMPANY_FALLBACK_MESSAGE,
  DEFAULT_COMPANY_URL,
  MAX_COMPANY_URL_LENGTH,
  computeCompanyViewState,
  openCompanyInBrowser,
  resolveCompanyUrl,
  sanitizeCompanyUrl,
  shouldAllowCompanyWebViewNavigation,
} from '../companyRuntime';
import { COMPANY_DARK_THEME, COMPANY_LIGHT_THEME, getCompanyTheme } from '../companyTheme';

test('sanitizeCompanyUrl normalizes valid http/https URLs and trims surrounding whitespace', () => {
  assert.equal(DEFAULT_COMPANY_URL, 'https://orrnn.com');
  assert.equal(MAX_COMPANY_URL_LENGTH, 2048);

  assert.equal(sanitizeCompanyUrl('https://orrnn.com'), 'https://orrnn.com/');
  assert.equal(sanitizeCompanyUrl('  https://orrnn.com/about?ref=app#top  '), 'https://orrnn.com/about?ref=app#top');
  assert.equal(sanitizeCompanyUrl('http://example.com/company'), 'http://example.com/company');
  assert.equal(sanitizeCompanyUrl('HTTPS://ORRNN.COM'), 'https://orrnn.com/');
  // '@' inside query or hash is NOT an authority credential and must remain allowed
  assert.equal(
    sanitizeCompanyUrl('https://orrnn.com/contact?email=info@orrnn.com'),
    'https://orrnn.com/contact?email=info@orrnn.com',
  );
});

test('sanitizeCompanyUrl strictly rejects unsafe schemes, relative paths, credential-bearing URLs, and oversized strings', () => {
  const rejected: unknown[] = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'ftp://orrnn.com',
    'https://user:pass@orrnn.com',
    'https://user@orrnn.com',
    'http://admin:secret@orrnn.com/login',
    '/relative',
    '/about',
    '//orrnn.com',
    '',
    '   ',
    null,
    undefined,
    42,
    {},
    `https://orrnn.com/${'a'.repeat(MAX_COMPANY_URL_LENGTH)}`,
  ];

  for (const input of rejected) {
    assert.equal(
      sanitizeCompanyUrl(input),
      null,
      `Expected sanitizeCompanyUrl to reject ${JSON.stringify(input)}`,
    );
    assert.equal(
      shouldAllowCompanyWebViewNavigation(input),
      false,
      `Expected WebView navigation guard to block ${JSON.stringify(input)}`,
    );
  }

  assert.equal(shouldAllowCompanyWebViewNavigation('https://orrnn.com/pricing'), true);
  assert.equal(shouldAllowCompanyWebViewNavigation('http://orrnn.com'), true);
});

test('resolveCompanyUrl honors explicit url override, broker config, env override, and default fallback', () => {
  assert.equal(resolveCompanyUrl(), 'https://orrnn.com/');
  assert.equal(resolveCompanyUrl({ url: 'https://broker.example.com' }), 'https://broker.example.com/');
  // Explicit invalid URL must NOT silently fall back to default — triggers fallback state
  assert.equal(resolveCompanyUrl({ url: 'javascript:alert(1)' }), null);
  assert.equal(resolveCompanyUrl({ url: '' }), null);
  assert.equal(
    resolveCompanyUrl({ brokerConfig: { company_url: 'https://custom.broker.com/about' } }),
    'https://custom.broker.com/about',
  );
  // Unsafe broker config URL safely falls back to DEFAULT_COMPANY_URL
  assert.equal(
    resolveCompanyUrl({ brokerConfig: { company_url: 'javascript:alert(1)' }, envUrl: '' }),
    'https://orrnn.com/',
  );
  assert.equal(
    resolveCompanyUrl({ envUrl: 'https://env.broker.com' }),
    'https://env.broker.com/',
  );
});

test('openCompanyInBrowser redirects sanitized URLs to system browser and blocks unsafe URLs', async () => {
  const opened: string[] = [];
  const res = await openCompanyInBrowser({
    openUrl: async (target) => {
      opened.push(target);
    },
  });
  assert.deepEqual(res, { ok: true, url: 'https://orrnn.com/' });
  assert.deepEqual(opened, ['https://orrnn.com/']);

  const blocked = await openCompanyInBrowser({
    url: 'https://user:pass@orrnn.com',
    openUrl: async (target) => {
      opened.push(target);
    },
  });
  assert.deepEqual(blocked, {
    ok: false,
    reason: 'invalid-url',
    message: COMPANY_FALLBACK_MESSAGE,
  });
  assert.equal(opened.length, 1, 'Unsafe URL must never reach Linking.openURL');

  const failed = await openCompanyInBrowser({
    url: 'https://orrnn.com',
    openUrl: async () => {
      throw new Error('No browser installed');
    },
  });
  assert.deepEqual(failed, {
    ok: false,
    reason: 'open-failed',
    url: 'https://orrnn.com/',
    message: COMPANY_FALLBACK_MESSAGE,
  });
});

test('computeCompanyViewState models initial loading, load completion, refresh reload, error recovery, and fallback', () => {
  const url = sanitizeCompanyUrl(DEFAULT_COMPANY_URL);
  assert.equal(url, 'https://orrnn.com/');

  // 1. Initial load: loading = true
  const initial = computeCompanyViewState({
    resolvedUrl: url,
    reloadNonce: 0,
    loadedKey: null,
    loadError: null,
  });
  assert.equal(initial.frameKey, 'https://orrnn.com/:0');
  assert.equal(initial.loading, true);
  assert.equal(initial.hasError, false);
  assert.equal(initial.showFallback, false);

  // 2. After onLoadEnd: loading = false
  const loaded = computeCompanyViewState({
    resolvedUrl: url,
    reloadNonce: 0,
    loadedKey: initial.frameKey,
    loadError: null,
  });
  assert.equal(loaded.loading, false);
  assert.equal(loaded.hasError, false);

  // 3. After Refresh tap (reloadNonce increments): new frameKey & loading = true again
  const refreshing = computeCompanyViewState({
    resolvedUrl: url,
    reloadNonce: 1,
    loadedKey: initial.frameKey,
    loadError: null,
  });
  assert.equal(refreshing.frameKey, 'https://orrnn.com/:1');
  assert.equal(refreshing.loading, true);

  // 4. Error state clears loading and exposes recoverable error
  const errored = computeCompanyViewState({
    resolvedUrl: url,
    reloadNonce: 1,
    loadedKey: initial.frameKey,
    loadError: 'Network offline',
  });
  assert.equal(errored.loading, false);
  assert.equal(errored.hasError, true);

  // 5. Invalid/null URL shows fallback only
  const fallback = computeCompanyViewState({
    resolvedUrl: null,
    reloadNonce: 0,
    loadedKey: null,
    loadError: null,
  });
  assert.equal(fallback.showFallback, true);
  assert.equal(fallback.loading, false);
  assert.equal(fallback.frameKey, '');
});

test('companyTheme exposes exact Dark and Light MT5-parity design tokens', () => {
  assert.equal(getCompanyTheme(true), COMPANY_DARK_THEME);
  assert.equal(getCompanyTheme(false), COMPANY_LIGHT_THEME);

  assert.equal(COMPANY_DARK_THEME.bgContainer, '#1f1f1f');
  assert.equal(COMPANY_DARK_THEME.bgToolbar, '#2f2f2f');
  assert.equal(COMPANY_DARK_THEME.borderToolbar, '#444444');
  assert.equal(COMPANY_DARK_THEME.btnBg, '#2a2a2a');
  assert.equal(COMPANY_DARK_THEME.btnBgPressed, '#3d3d3d');
  assert.equal(COMPANY_DARK_THEME.btnBorder, 'rgba(68, 68, 68, 0.85)');
  assert.equal(COMPANY_DARK_THEME.btnText, '#e2e2e8');
  assert.equal(COMPANY_DARK_THEME.statusText, '#a1a1aa');
  assert.equal(COMPANY_DARK_THEME.fallbackStateText, '#808088');

  assert.equal(COMPANY_LIGHT_THEME.bgContainer, '#ffffff');
  assert.equal(COMPANY_LIGHT_THEME.bgToolbar, '#f0f0f0');
  assert.equal(COMPANY_LIGHT_THEME.borderToolbar, '#a0a0a0');
  assert.equal(COMPANY_LIGHT_THEME.btnBg, '#ffffff');
  assert.equal(COMPANY_LIGHT_THEME.btnBgPressed, '#e4e4e4');
  assert.equal(COMPANY_LIGHT_THEME.btnBorder, '#a0a0a0');
  assert.equal(COMPANY_LIGHT_THEME.btnText, '#000000');
  assert.equal(COMPANY_LIGHT_THEME.statusText, '#6d6d6d');
  assert.equal(COMPANY_LIGHT_THEME.fallbackStateText, '#6d6d6d');
});
