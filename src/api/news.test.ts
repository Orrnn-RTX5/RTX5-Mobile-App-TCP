import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveNewsSymbolCurrencies,
  formatBrokerNewsText,
  normalizeBrokerNewsResponse,
  sanitizeBrokerNewsUrl,
} from './news.ts';

test('normalizeBrokerNewsResponse parses valid items and drops invalid titles or unsafe urls', () => {
  const items = normalizeBrokerNewsResponse({
    count: 3,
    items: [
      {
        id: 10,
        title: 'Fed signals steady rates &amp; <b>USD</b> holds',
        body: '<p>Policy summary&nbsp;text</p>',
        source: 'Reuters',
        category: 'Forex',
        currency: 'usd',
        priority: 2,
        published_at: 1763860000000,
        fetched_at: 1763860005000,
        url: 'https://example.com/fed',
      },
      {
        id: 11,
        title: 'Bad link',
        url: 'javascript:alert(1)',
      },
      {
        id: 12,
        title: '   ',
        url: 'https://example.com/empty',
      },
    ],
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].id, 10);
  assert.equal(items[0].title, 'Fed signals steady rates & USD holds');
  assert.equal(items[0].body, 'Policy summary text');
  assert.equal(items[0].currency, 'USD');
  assert.equal(items[0].category, 'forex');
  assert.equal(items[0].priority, 2);
});

test('deriveNewsSymbolCurrencies handles slash and suffixed pairs', () => {
  assert.deepEqual(deriveNewsSymbolCurrencies('EUR/USD'), ['EUR', 'USD']);
  assert.deepEqual(deriveNewsSymbolCurrencies('XAUUSD.m'), ['XAU', 'USD']);
  assert.deepEqual(deriveNewsSymbolCurrencies('US30'), []);
});

test('sanitizeBrokerNewsUrl accepts only http(s) URLs and formatBrokerNewsText strips scripts', () => {
  assert.equal(sanitizeBrokerNewsUrl('https://news.example/story'), 'https://news.example/story');
  assert.equal(sanitizeBrokerNewsUrl('data:text/html,hi'), null);
  assert.equal(formatBrokerNewsText('<script>alert(1)</script><p>Clean&nbsp;headline</p>', true), 'Clean headline');
});
