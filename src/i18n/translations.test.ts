// ============================================================================
// FILE: src/i18n/translations.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for the app's internationalization (i18n) helpers. Verifies
//   language code validation, English fallback for unknown codes or missing
//   keys, localized trading UI phrases, built-in vs custom account card names,
//   and that every supported language has a registered dictionary.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  DICTIONARIES,
  SUPPORTED_LANGUAGES,
  evictUnusedTranslationDictionaries,
  getCachedTranslationDictionaryCount,
  normalizeLanguageCode,
  prewarmTranslationDictionary,
  translate,
  translateAccountCardName,
  zipLocaleDictionary,
} from './translations.ts';
import { LOCALE_KEYS } from './locales/keys.ts';

// Checks that valid supported language codes pass through unchanged
test('normalizeLanguageCode keeps supported languages', () => {
  assert.equal(normalizeLanguageCode('es'), 'es');
  assert.equal(normalizeLanguageCode('ar'), 'ar');
  assert.equal(normalizeLanguageCode('bn'), 'bn');
});

// Checks that unknown or null stored language codes fall back safely to English ("en")
test('normalizeLanguageCode falls back to English for invalid persisted values', () => {
  assert.equal(normalizeLanguageCode('xx'), 'en');
  assert.equal(normalizeLanguageCode(null), 'en');
});

// Checks that key trading/auth phrases translate into target languages and fall back to the original key if unmapped
test('translate returns selected language labels and falls back to English keys', () => {
  assert.equal(translate('Settings', 'es'), 'Ajustes');
  assert.equal(translate('Today', 'es'), 'Hoy');
  assert.equal(translate('Loading positions...', 'de'), 'Positionen werden geladen...');
  assert.equal(translate('Language Preference', 'bn'), 'ভাষা পছন্দ');
  assert.equal(translate('Select language', 'bn'), 'ভাষা নির্বাচন করুন');
  assert.equal(translate('Standard', 'bn'), 'স্ট্যান্ডার্ড');
  assert.equal(translate('Other Accounts', 'bn'), 'অন্যান্য অ্যাকাউন্ট');
  assert.equal(translate('Closed Trade History', 'bn'), 'বন্ধ ট্রেড ইতিহাস');
  assert.equal(translate('Acc. Leverage', 'bn'), 'অ্যাকাউন্ট লিভারেজ');
  assert.equal(translate('Required Margin', 'bn'), 'প্রয়োজনীয় মার্জিন');
  assert.equal(translate('Updated', 'bn'), 'আপডেট');
  assert.equal(translate('Speed', 'bn'), 'গতি');
  assert.equal(translate('Status', 'bn'), 'স্থিতি');
  assert.equal(translate('Price', 'bn'), 'মূল্য');
  assert.equal(translate('Drawing Tools', 'bn'), 'ড্রয়িং টুলস');
  assert.equal(translate('Search symbol...', 'bn'), 'সিম্বল খুঁজুন...');
  assert.equal(translate('Leverage', 'hi'), 'लीवरेज');
  assert.equal(translate('Floating Profit/Loss', 'hi'), 'फ्लोटिंग P/L');
  assert.equal(translate('Demo Account', 'it'), 'Conto demo');
  assert.equal(translate('Open Demo Account', 'it'), 'Apri un conto demo');
  assert.equal(translate('Broker Login', 'bn'), 'ব্রোকার লগইন');
  assert.equal(translate('Login to an existing account', 'bn'), 'বিদ্যমান অ্যাকাউন্টে লগইন করুন');
  assert.equal(translate('Demo Account', 'bn'), 'ডেমো অ্যাকাউন্ট');
  assert.equal(translate('Enter company or server name', 'bn'), 'কোম্পানি বা সার্ভারের নাম লিখুন');
  assert.equal(translate('Connect Live Account', 'bn'), 'লাইভ অ্যাকাউন্ট কানেক্ট করুন');
  assert.equal(translate('Unmapped runtime label', 'es'), 'Unmapped runtime label');
});

// Checks that built-in account labels translate while custom user account names stay untouched
test('translateAccountCardName localizes only built-in account-card names', () => {
  const tBn = (key: string) => translate(key, 'bn');

  assert.equal(translateAccountCardName('Standard', tBn), 'স্ট্যান্ডার্ড');
  assert.equal(translateAccountCardName('Account 123456', tBn), 'অ্যাকাউন্ট 123456');
  assert.equal(translateAccountCardName('Personal Alpha', tBn), 'Personal Alpha');
});

// Checks that every language offered in the picker has a dictionary and non-empty core labels
test('every supported language has a dictionary path for stable selection', () => {
  for (const language of SUPPORTED_LANGUAGES) {
    assert.ok(DICTIONARIES[language.code], `${language.code} dictionary is registered`);
    assert.equal(normalizeLanguageCode(language.code), language.code);
    assert.ok(translate('Language Preference', language.code).length > 0);
    assert.ok(translate('Select language', language.code).length > 0);
    assert.ok(translate('Updated', language.code).length > 0);
    assert.ok(translate('Server Time', language.code).length > 0);
    assert.ok(translate('Ping', language.code).length > 0);
    assert.ok(translate('Trade Time', language.code).length > 0);
    assert.ok(translate('Price', language.code).length > 0);
    assert.ok(translate('Drawing Tools', language.code).length > 0);
    assert.ok(translate('Broker Login', language.code).length > 0);
    assert.ok(translate('Demo Account', language.code).length > 0);
    assert.ok(translate('Connect Live Account', language.code).length > 0);
  }
});

test('per-locale loading only caches requested non-English locales and evicts cleanly', () => {
  evictUnusedTranslationDictionaries(null);
  assert.equal(getCachedTranslationDictionaryCount(), 0);

  prewarmTranslationDictionary('en');
  assert.equal(translate('Settings', 'en'), 'Settings');
  assert.equal(translate('Economic Calender', 'en'), 'Economic Calendar');
  assert.equal(getCachedTranslationDictionaryCount(), 0);

  prewarmTranslationDictionary('es');
  assert.equal(getCachedTranslationDictionaryCount(), 1);
  assert.equal(translate('Update available', 'es'), 'Actualización disponible');
  assert.equal(getCachedTranslationDictionaryCount(), 1);

  assert.equal(translate('Settings', 'de'), 'Einstellungen');
  assert.equal(getCachedTranslationDictionaryCount(), 2);

  evictUnusedTranslationDictionaries('de');
  assert.equal(getCachedTranslationDictionaryCount(), 1);

  evictUnusedTranslationDictionaries('en');
  assert.equal(getCachedTranslationDictionaryCount(), 0);
});

test('translate supports optional {param} interpolation without affecting plain lookups', () => {
  assert.equal(
    translate('Close {count} positions on {symbol}?', 'en', { count: 4, symbol: 'XAUUSD' }),
    'Close 4 positions on XAUUSD?',
  );
  assert.equal(
    translate('Keep {missing} placeholder for {symbol}', 'es', { symbol: 'EURUSD' }),
    'Keep {missing} placeholder for EURUSD',
  );
  assert.equal(
    translate('Settings', 'es', { unused: 1 }),
    'Ajustes',
  );
});

test('compact shared-key locale tables align with LOCALE_KEYS and zip cleanly on demand', () => {
  const uniqueKeys = new Set(LOCALE_KEYS);
  assert.equal(uniqueKeys.size, LOCALE_KEYS.length, 'LOCALE_KEYS must not contain duplicates');
  assert.ok(LOCALE_KEYS.length >= 900, 'LOCALE_KEYS must hold the shared translation key table');

  assert.deepEqual(
    zipLocaleDictionary(['A', 'B', 'C', 'D'], ['Alpha', 0, '', 'Delta']),
    { A: 'Alpha', D: 'Delta' },
  );

  // Verify translations.ts keeps ./locales/keys lazy (no top-level static import).
  const translationsSource = readFileSync(resolve(process.cwd(), 'src/i18n/translations.ts'), 'utf8');
  assert.doesNotMatch(translationsSource, /^import\s+.*from\s+['"]\.\/locales\/keys['"]/m);

  // Every non-English locale value table has exact 1:1 positional alignment with LOCALE_KEYS.
  for (const { code } of SUPPORTED_LANGUAGES) {
    if (code === 'en') continue;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const localeMod = require(`./locales/${code}.ts`) as { VALUES: readonly (string | 0)[] };
    assert.equal(
      localeMod.VALUES.length,
      LOCALE_KEYS.length,
      `${code} VALUES length (${localeMod.VALUES.length}) must match LOCALE_KEYS.length (${LOCALE_KEYS.length})`,
    );
  }
});
