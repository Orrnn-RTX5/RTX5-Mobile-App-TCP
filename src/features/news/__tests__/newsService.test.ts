import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
  __resetActiveBrokerSessionForTests,
} from '../../../state/activeBrokerSession';
import { setPublicBrokerContext } from '../../../state/publicBrokerContext';
import {
  buildNewsRequestUrl,
  deriveSymbolCurrencies,
  fetchNews,
  MAX_BODY_LENGTH,
  MAX_SHORT_FIELD_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_URL_LENGTH,
  NEWS_DEFAULT_LIMIT,
  NEWS_MAX_ITEMS,
  NewsServiceError,
  normalizeNewsResponse,
  resolveNewsApiRootBaseUrl,
  sanitizeNewsUrl,
} from '../newsService';
import { decodeHtmlEntities, formatNewsText } from '../newsTextFormatter';

test('normalizeNewsResponse coerces types, normalizes casing, clamps priority, dedupes, caps at 200, and strips unknown fields', () => {
  const payload = {
    items: [
      {
        id: '42',
        title: '  Fed holds rates steady  ',
        body: '  <p>Policy unchanged</p>  ',
        source: '  Reuters  ',
        category: '  MACRO  ',
        currency: '  usd  ',
        url: 'https://example.com/fed-rates',
        priority: '2',
        published_at: '1700000100000',
        extraField: 'should-be-stripped',
      },
      // Duplicate ID must be dropped
      {
        id: 42,
        title: 'Duplicate headline',
        url: 'https://example.com/dup',
      },
      // Negative priority must clamp to 0
      {
        id: 43,
        title: 'Negative priority',
        priority: -5,
        url: 'http://example.com/neg',
        published_at: 1700000200000,
      },
      // Blank title must be dropped
      {
        id: 44,
        title: '   ',
        url: 'https://example.com/blank',
      },
      // Unsafe URL must be dropped
      {
        id: 45,
        title: 'Unsafe link',
        url: 'javascript:alert(1)',
      },
      // Missing ID gets deterministic negative fallback ID
      {
        title: 'No ID item',
        source: 'FXStreet',
        url: 'https://example.com/no-id',
        published_at: 1700000300000,
      },
    ],
  };

  const result = normalizeNewsResponse(payload);
  assert.equal(result.length, 3);

  assert.deepEqual(result[0], {
    id: 42,
    title: 'Fed holds rates steady',
    body: 'Policy unchanged',
    source: 'Reuters',
    category: 'macro',
    currency: 'USD',
    url: 'https://example.com/fed-rates',
    priority: 2,
    publishedAt: 1700000100000,
    fetchedAt: 0,
  });
  assert.equal('extraField' in result[0], false);

  assert.equal(result[1].id, 43);
  assert.equal(result[1].priority, 0);

  assert.ok(result[2].id < 0, 'missing ID should fall back to deterministic negative hash');
  const repeat = normalizeNewsResponse({
    items: [
      {
        title: 'No ID item',
        source: 'FXStreet',
        url: 'https://example.com/no-id',
        published_at: 1700000300000,
      },
    ],
  });
  assert.equal(repeat[0].id, result[2].id);
});

test('normalizeNewsResponse accepts bare arrays, handles malformed payloads, enforces length caps and 200-item cap', () => {
  assert.deepEqual(normalizeNewsResponse(null), []);
  assert.deepEqual(normalizeNewsResponse(undefined), []);
  assert.deepEqual(normalizeNewsResponse({}), []);
  assert.deepEqual(normalizeNewsResponse({ items: 'invalid' }), []);

  const longTitle = 'A'.repeat(MAX_TITLE_LENGTH + 150);
  const longBody = 'B'.repeat(MAX_BODY_LENGTH + 250);
  const longSource = 'S'.repeat(MAX_SHORT_FIELD_LENGTH + 50);

  const bareArrayResult = normalizeNewsResponse([
    {
      id: 1,
      title: longTitle,
      body: longBody,
      source: longSource,
      url: 'https://example.com/long',
      published_at: 1700000000000,
    },
  ]);
  assert.equal(bareArrayResult.length, 1);
  assert.equal(bareArrayResult[0].title.length, MAX_TITLE_LENGTH);
  assert.equal(bareArrayResult[0].body.length, MAX_BODY_LENGTH);
  assert.equal(bareArrayResult[0].source.length, MAX_SHORT_FIELD_LENGTH);

  const oversized = Array.from({ length: NEWS_MAX_ITEMS + 35 }, (_, idx) => ({
    id: idx + 1,
    title: `Headline ${idx + 1}`,
    url: `https://example.com/${idx + 1}`,
    published_at: 1700000000000 + idx,
  }));
  assert.equal(normalizeNewsResponse({ items: oversized }).length, NEWS_MAX_ITEMS);
});

test('sanitizeNewsUrl strictly allows http/https and rejects dangerous or relative protocols', () => {
  assert.equal(sanitizeNewsUrl('https://example.com/news?a=1'), 'https://example.com/news?a=1');
  assert.equal(sanitizeNewsUrl('  http://example.com/path  '), 'http://example.com/path');

  const rejected = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'ftp://files.example.com/doc.pdf',
    '/relative/path',
    '//evil.example.com/phish',
    '',
    '   ',
    `https://example.com/${'a'.repeat(MAX_URL_LENGTH)}`,
    null,
    12345,
  ];

  for (const candidate of rejected) {
    assert.equal(sanitizeNewsUrl(candidate), null, `Expected rejection for: ${String(candidate)}`);
  }
});

test('formatNewsText converts HTML lists, paragraphs, breaks, tables, entities, and double-encoded RSS cleanly while preserving math comparisons', () => {
  assert.equal(
    formatNewsText('<ul><li>First item</li><li>Second item</li></ul>'),
    '• First item\n• Second item',
  );

  assert.equal(
    formatNewsText('<ol><li>Step one</li><li>Step two</li></ol>'),
    '1. Step one\n2. Step two',
  );

  assert.equal(
    formatNewsText('<p>Line 1<br/>Line 2</p><p>Second paragraph</p>'),
    'Line 1\nLine 2\n\nSecond paragraph',
  );

  assert.equal(
    formatNewsText('<table><tr><td>EUR/USD</td><td>1.0850</td></tr><tr><td>USD/JPY</td><td>151.20</td></tr></table>'),
    'EUR/USD  1.0850\nUSD/JPY  151.20',
  );

  assert.equal(
    formatNewsText('<div>Tom &amp; Jerry&apos;s &quot;Deal&quot;&nbsp;€100 &#x2014; &#8230;</div>', {
      singleLine: true,
    }),
    'Tom & Jerry\'s "Deal" €100 — …',
  );

  // Double-encoded RSS HTML
  assert.equal(
    formatNewsText('&lt;p&gt;Double &amp;nbsp; encoded&lt;/p&gt;'),
    'Double encoded',
  );

  // Strips dangerous & non-content tags completely including inner content
  assert.equal(
    formatNewsText(
      '<p>Safe headline</p><script>alert("xss")</script><style>body{display:none}</style><iframe src="https://evil.com">frame</iframe><img src="x" onerror="alert(1)"/><a href="https://evil.com">Read</a>',
    ),
    'Safe headline\n\nRead',
  );

  // Preserves plain-text math comparisons (< and >)
  assert.equal(
    formatNewsText('EUR/USD < 1.10\nUSD/JPY > 150'),
    'EUR/USD < 1.10\nUSD/JPY > 150',
  );

  // Entity decoding sanity check
  assert.equal(decodeHtmlEntities('A &lt; B &gt; C &amp; D'), 'A < B > C & D');
});

test('deriveSymbolCurrencies extracts currency pairs accurately across suffixes/separators and returns [] for indices/invalid input', () => {
  assert.deepEqual(deriveSymbolCurrencies('EURUSD'), ['EUR', 'USD']);
  assert.deepEqual(deriveSymbolCurrencies('EUR/USD'), ['EUR', 'USD']);
  assert.deepEqual(deriveSymbolCurrencies('XAUUSD.m'), ['XAU', 'USD']);
  assert.deepEqual(deriveSymbolCurrencies('GBPJPY-F'), ['GBP', 'JPY']);
  assert.deepEqual(deriveSymbolCurrencies('BTCUSD'), ['BTC', 'USD']);
  assert.deepEqual(deriveSymbolCurrencies('eurusd#'), ['EUR', 'USD']);

  assert.deepEqual(deriveSymbolCurrencies('US30'), []);
  assert.deepEqual(deriveSymbolCurrencies('123456'), []);
  assert.deepEqual(deriveSymbolCurrencies(''), []);
  assert.deepEqual(deriveSymbolCurrencies(null), []);
  assert.deepEqual(deriveSymbolCurrencies(undefined), []);
});

test('resolveNewsApiRootBaseUrl strips trailing /api/v2 and buildNewsRequestUrl clamps limit and appends optional params', () => {
  assert.equal(resolveNewsApiRootBaseUrl('https://broker.example.com/api/v2'), 'https://broker.example.com');
  assert.equal(resolveNewsApiRootBaseUrl('https://broker.example.com/api/v2/'), 'https://broker.example.com');
  assert.equal(resolveNewsApiRootBaseUrl('https://broker.example.com/'), 'https://broker.example.com');

  assert.equal(
    buildNewsRequestUrl('https://broker.example.com/api/v2', {}),
    `https://broker.example.com/api/v1/news?limit=${NEWS_DEFAULT_LIMIT}`,
  );
  assert.equal(
    buildNewsRequestUrl('https://broker.example.com/api/v2', { limit: Number.NaN }),
    `https://broker.example.com/api/v1/news?limit=${NEWS_DEFAULT_LIMIT}`,
  );
  assert.equal(
    buildNewsRequestUrl('https://broker.example.com/api/v2', { limit: 0 }),
    `https://broker.example.com/api/v1/news?limit=${NEWS_DEFAULT_LIMIT}`,
  );
  assert.equal(
    buildNewsRequestUrl('https://broker.example.com/api/v2', { limit: -10 }),
    `https://broker.example.com/api/v1/news?limit=${NEWS_DEFAULT_LIMIT}`,
  );
  assert.equal(
    buildNewsRequestUrl('https://broker.example.com/api/v2', { limit: 500 }),
    `https://broker.example.com/api/v1/news?limit=${NEWS_MAX_ITEMS}`,
  );
  assert.equal(
    buildNewsRequestUrl('https://broker.example.com/api/v2', {
      limit: 50,
      currency: 'EUR',
      category: 'forex',
      source: 'Reuters',
    }),
    'https://broker.example.com/api/v1/news?limit=50&currency=EUR&category=forex&source=Reuters',
  );
});

test('fetchNews sends public unauthenticated Accept header and classifies 404/502/503 as unavailable and 500/network/JSON/timeout as failed', async () => {
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};

  const items = await fetchNews(
    { limit: 25, category: 'forex' },
    {
      apiRootBaseUrl: 'https://broker.example.com/api/v2',
      fetchImpl: async (input, init) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 10,
                title: 'ECB Decision',
                body: 'Rates unchanged',
                source: 'Reuters',
                category: 'forex',
                currency: 'EUR',
                url: 'https://example.com/ecb',
                priority: 1,
                published_at: 1700000000000,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );

  assert.equal(capturedUrl, 'https://broker.example.com/api/v1/news?limit=25&category=forex');
  assert.equal(capturedHeaders.Accept, 'application/json');
  assert.equal('Authorization' in capturedHeaders, false);
  assert.equal('X-Broker-ID' in capturedHeaders, false);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'ECB Decision');

  for (const status of [404, 502, 503]) {
    await assert.rejects(
      () =>
        fetchNews(
          {},
          {
            apiRootBaseUrl: 'https://broker.example.com',
            fetchImpl: async () => new Response('Unavailable', { status }),
          },
        ),
      (err: unknown) =>
        err instanceof NewsServiceError &&
        err.kind === 'unavailable' &&
        err.status === status &&
        err.message === 'News is not available',
    );
  }

  await assert.rejects(
    () =>
      fetchNews(
        {},
        {
          apiRootBaseUrl: 'https://broker.example.com',
          fetchImpl: async () => new Response('Server error', { status: 500 }),
        },
      ),
    (err: unknown) =>
      err instanceof NewsServiceError &&
      err.kind === 'failed' &&
      err.status === 500 &&
      err.message === 'News request failed',
  );

  await assert.rejects(
    () =>
      fetchNews(
        {},
        {
          apiRootBaseUrl: 'https://broker.example.com',
          fetchImpl: async () => {
            throw new TypeError('Network request failed');
          },
        },
      ),
    (err: unknown) => err instanceof NewsServiceError && err.kind === 'failed',
  );

  await assert.rejects(
    () =>
      fetchNews(
        {},
        {
          apiRootBaseUrl: 'https://broker.example.com',
          fetchImpl: async () => new Response('{not valid json', { status: 200 }),
        },
      ),
    (err: unknown) => err instanceof NewsServiceError && err.kind === 'failed',
  );

  // Timeout classification -> failed
  await assert.rejects(
    () =>
      fetchNews(
        {},
        {
          apiRootBaseUrl: 'https://broker.example.com',
          timeoutMs: 25,
          fetchImpl: (_input, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const abortErr = new Error('aborted');
                abortErr.name = 'AbortError';
                reject(abortErr);
              });
            }),
        },
      ),
    (err: unknown) => err instanceof NewsServiceError && err.kind === 'failed',
  );

  // Caller abort rethrows AbortError (not NewsServiceError)
  const callerController = new AbortController();
  const pending = fetchNews(
    { signal: callerController.signal },
    {
      apiRootBaseUrl: 'https://broker.example.com',
      timeoutMs: 5000,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    },
  );
  callerController.abort();
  await assert.rejects(
    () => pending,
    (err: unknown) =>
      !(err instanceof NewsServiceError) &&
      err instanceof Error &&
      err.name === 'AbortError',
  );
});

test('fetchNews routes authenticated sessions via apiClient and guest sessions via publicBrokerFetch without X-Broker-ID or Authorization', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; headers: Headers }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) });
    return new Response(
      JSON.stringify({
        count: 1,
        items: [
          {
            id: 77,
            title: 'Live Market Headline',
            body: 'Body copy',
            source: 'Wire',
            category: 'macro',
            currency: 'USD',
            url: 'https://news.example.com/live',
            published_at: '2026-12-11T10:30:00Z',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    // 1. Authenticated session -> apiClient v1 skipAuth, no X-Broker-ID, no Authorization
    setPublicBrokerContext(null);
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'broker-a',
        accountLogin: '10001',
        apiBase: 'https://services.broker-a.com/api/v2',
        feedWsBase: 'wss://services.broker-a.com/ws/feed',
        feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
        tradeWsBase: 'wss://services.broker-a.com/ws/v2',
        servicesDomain: 'services.broker-a.com',
        configVersion: '1',
      },
      { accessToken: 'secret-token', refreshToken: 'secret-refresh', expiresAt: '' },
    );
    const authItems = await fetchNews({ limit: 10 });
    assert.equal(authItems.length, 1);
    assert.equal(authItems[0].publishedAt, Date.parse('2026-12-11T10:30:00Z'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://services.broker-a.com/api/v1/news?limit=10');
    assert.equal(calls[0].headers.get('authorization'), null);
    assert.equal(calls[0].headers.get('x-broker-id'), null);

    // 2. Guest / public broker context -> publicBrokerFetch, no X-Broker-ID, no Authorization
    clearActiveBrokerSession();
    setPublicBrokerContext({
      broker_id: 'guest-broker',
      broker_name: 'Guest Broker',
      enabled: true,
      active: true,
      license_active: true,
      config_version: '1',
      services_domain: 'services.guest.example',
      server_url: 'https://services.guest.example',
      market_api_url: 'https://services.guest.example/api/v2',
      feed_wss_url: 'wss://services.guest.example/ws/feed',
      feed_status_https_url: 'https://services.guest.example/ws/feed/status',
      trade_wss_url: 'wss://services.guest.example/ws/v2',
    });
    const guestItems = await fetchNews({ limit: 15 });
    assert.equal(guestItems.length, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, 'https://services.guest.example/api/v1/news?limit=15');
    assert.equal(calls[1].headers.get('authorization'), null);
    assert.equal(calls[1].headers.get('x-broker-id'), null);
  } finally {
    globalThis.fetch = originalFetch;
    setPublicBrokerContext(null);
    clearActiveBrokerSession();
    __resetActiveBrokerSessionForTests();
  }
});
