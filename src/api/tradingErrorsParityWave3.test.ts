import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { extractBackendErrorCode } from './auth';
import { classifyTradingError, createTradingApiError, getTradingErrorCode } from './tradingErrors';

test('tradingErrors maps all protocol numeric retcodes 10014..10046 and prefixed RETCODE/TRADE_RETCODE/MT_RET codes', () => {
  const numericCodes = [
    10014, 10015, 10016, 10017, 10018, 10019, 10020, 10021, 10022, 10023,
    10024, 10025, 10026, 10027, 10028, 10029, 10030, 10031, 10032, 10033,
    10034, 10035, 10036, 10037, 10038, 10039, 10040, 10041, 10042, 10043,
    10044, 10045, 10046,
  ];

  const rawMsg = 'raw-server-message-fallback-sentinel';
  for (const retcode of numericCodes) {
    const strFeedback = classifyTradingError(
      createTradingApiError(400, { error: String(retcode), message: rawMsg }),
      { action: 'place-order' },
    );
    assert.notEqual(strFeedback.message, rawMsg, `Numeric string retcode ${retcode} must be mapped`);

    const numFeedback = classifyTradingError(
      createTradingApiError(400, { code: retcode, message: rawMsg }),
      { action: 'place-order' },
    );
    assert.notEqual(numFeedback.message, rawMsg, `Numeric int retcode ${retcode} must be mapped`);
  }

  // Verify 10024 / TOO_MANY_REQUESTS maps to rate-limit with 2s retryAfterSeconds.
  const rateLimited = classifyTradingError(
    createTradingApiError(429, { error: '10024', message: rawMsg }),
    { action: 'place-order' },
  );
  assert.equal(rateLimited.kind, 'rate-limit');
  assert.equal(rateLimited.retryAfterSeconds, 2);

  const prefixedVariants = [
    'RETCODE_INVALID_STOPS',
    'TRADE_RETCODE_INVALID_VOLUME',
    'MT_RET_REQUEST_NO_MONEY',
    'MT_RET_TRADE_DISABLED',
    'RETCODE_TOO_MANY_REQUESTS',
    'TRADE_RETCODE_LONG_ONLY',
    'MT_RET_REQUEST_FROZEN',
  ];
  for (const code of prefixedVariants) {
    const feedback = classifyTradingError(
      createTradingApiError(400, { error: code, message: rawMsg }),
      { action: 'place-order' },
    );
    assert.notEqual(feedback.message, rawMsg, `${code} must normalize and map`);
  }

  assert.equal(getTradingErrorCode(createTradingApiError(400, { error: 'MT_RET_REQUEST_INVALID_FILL' })), 'UNSUPPORTED_EXECUTION_POLICY');
});

test('tradingErrors maps all explicit gateway rejection codes', () => {
  const explicitCodes = [
    'INVALID_STOPS',
    'INVALID_SL',
    'INVALID_TP',
    'INVALID_VOLUME',
    'VOLUME_TOO_SMALL',
    'VOLUME_TOO_LARGE',
    'INVALID_VOLUME_STEP',
    'INVALID_EXPIRY',
    'INVALID_EXPIRY_TYPE',
    'UNSUPPORTED_EXECUTION_POLICY',
    'CLOSE_ONLY',
    'LONG_ONLY',
    'SHORT_ONLY',
    'QUOTE_EXPIRED',
    'QUOTE_NOT_PRICED',
    'QUOTE_ALREADY_CONFIRMED',
    'LP_ACTION_UNSUPPORTED',
    'EXECUTION_ROUTE_FENCED',
  ];

  const rawMsg = 'raw-server-message-fallback-sentinel';
  for (const code of explicitCodes) {
    const feedback = classifyTradingError(
      createTradingApiError(400, { error: code, message: rawMsg }),
      { action: 'place-order' },
    );
    assert.notEqual(feedback.message, rawMsg, `${code} must have dedicated mapped copy`);
    assert.ok(feedback.message.length > 10, code);
  }
});

test('extractBackendErrorCode accepts lowercase rtxwire codes and numeric codes while rejecting prose', () => {
  assert.equal(extractBackendErrorCode({ error: 'invalid_totp', message: 'Invalid TOTP' }), 'invalid_totp');
  assert.equal(extractBackendErrorCode({ error: 'not_found' }), 'not_found');
  assert.equal(extractBackendErrorCode({ error: 'bad_request' }), 'bad_request');
  assert.equal(extractBackendErrorCode({ error: '10029' }), '10029');
  assert.equal(extractBackendErrorCode({ code: 10029 }), '10029');
  assert.equal(extractBackendErrorCode({ error: 'ACCOUNT_DISABLED' }), 'ACCOUNT_DISABLED');
  assert.equal(extractBackendErrorCode({ error: 'Invalid credentials' }), undefined);
});

test('tradingErrors user-facing copy remains clean-room', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/api/tradingErrors.ts'), 'utf8');
  const msgSection = source.slice(
    source.indexOf('const BROKER_ERROR_MESSAGES:'),
    source.indexOf('const NUMERIC_RETCODE_MAP:'),
  );
  assert.doesNotMatch(msgSection, /MT5|MT4|MQID|Ultency|MQL5|MetaQuotes|buldak/i);
});
