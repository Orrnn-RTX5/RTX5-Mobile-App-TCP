// =============================================================================
// FILE: src/i18n/translations.ts
//
// WHAT THIS FILE DOES (in simple words):
// Master translation engine for all 15 supported app languages (English,
// Spanish, Portuguese, French, German, Italian, Russian, Turkish, Arabic,
// Hindi, Bengali, Chinese, Japanese, Korean, Indonesian).
//
// HOW IT WORKS:
// - Every UI label uses its English text as the lookup key (e.g. `t('Login')`).
// - Each non-English locale lives in its own standalone module under
//   `src/i18n/locales/<lang>.ts` and is loaded lazily via a static require map,
//   so non-English sessions execute and retain ONLY the single active locale
//   (~965 keys) instead of all 14 locales (~13,980 keys).
// - English sessions hit a zero-allocation fast path (`en[key] ?? key`) and
//   never load any locale module.
// - If a phrase has no translation yet, `t(...)` falls back cleanly to English.
// =============================================================================

/**
 * Lightweight per-locale lazy i18n dictionary.
 *
 * Keys are stable English strings; values are translations per language code.
 * `t(key, params?)` falls back to the English key when a translation is missing
 * so adding a new screen never crashes the UI.
 *
 * MEMORY & STARTUP OPTIMIZATION:
 * - English sessions hit a zero-allocation fast path (`en[key] ?? key`) and
 *   never evaluate any non-English locale module on cold start.
 * - Non-English sessions lazily `require()` ONLY the shared ordered key table
 *   (`./locales/keys`) and the single active locale's compact value table
 *   (`./locales/<lang>`) on demand, zipping them via `zipLocaleDictionary` to
 *   avoid ~14x duplicate English key strings in the bundle and heap.
 * - Calling `evictUnusedTranslationDictionaries(...)` drops cached zipped
 *   dictionaries so Hermes GC can reclaim evicted locale tables on language
 *   switch or memory pressure.
 */
import type { LanguageCode } from '../state/userPreferences';
import { registerMemoryPressureListener } from '../utils/memoryPressure';

export type TranslationKey = string;

export type Dictionary = Partial<Record<string, string>>;

export type TranslationParams = Readonly<Record<string, string | number>>;

export type LocaleValueTable = readonly (string | 0)[];

type NonEnglishLanguageCode = Exclude<LanguageCode, 'en'>;
type LocaleKeysModule = { LOCALE_KEYS: readonly string[] };
type LocaleValuesModule = { VALUES: LocaleValueTable };

let cachedLocaleKeys: readonly string[] | null = null;

function loadLocaleKeys(): readonly string[] {
  if (cachedLocaleKeys) {
    return cachedLocaleKeys;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  cachedLocaleKeys = (require('./locales/keys') as LocaleKeysModule).LOCALE_KEYS;
  return cachedLocaleKeys;
}

/**
 * Zips the shared ordered English key array with a compact per-locale value
 * array into a lookup dictionary, omitting absent/fallback (`0` or `''`) slots.
 */
export function zipLocaleDictionary(
  keys: readonly string[],
  values: LocaleValueTable,
): Dictionary {
  const dictionary: Dictionary = {};
  const length = Math.min(keys.length, values.length);
  for (let i = 0; i < length; i += 1) {
    const value = values[i];
    if (typeof value === 'string' && value.length > 0) {
      dictionary[keys[i]] = value;
    }
  }
  return dictionary;
}

// Static literal require map required by Metro bundler so each locale compiles
// into its own lazy module and only the active language executes at runtime.
const LOCALE_LOADERS: Record<NonEnglishLanguageCode, () => Dictionary> = {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  es: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/es') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  pt: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/pt') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  fr: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/fr') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  de: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/de') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  it: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/it') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ru: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/ru') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  tr: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/tr') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ar: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/ar') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  hi: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/hi') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  bn: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/bn') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  zh: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/zh') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ja: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/ja') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ko: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/ko') as LocaleValuesModule).VALUES),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  id: () => zipLocaleDictionary(loadLocaleKeys(), (require('./locales/id') as LocaleValuesModule).VALUES),
};

export const SUPPORTED_LANGUAGES: { code: LanguageCode; nativeName: string; englishName: string }[] = [
  { code: 'en', nativeName: 'English', englishName: 'English' },
  { code: 'es', nativeName: 'Español', englishName: 'Spanish' },
  { code: 'pt', nativeName: 'Português', englishName: 'Portuguese' },
  { code: 'fr', nativeName: 'Français', englishName: 'French' },
  { code: 'de', nativeName: 'Deutsch', englishName: 'German' },
  { code: 'it', nativeName: 'Italiano', englishName: 'Italian' },
  { code: 'ru', nativeName: 'Русский', englishName: 'Russian' },
  { code: 'tr', nativeName: 'Türkçe', englishName: 'Turkish' },
  { code: 'ar', nativeName: 'العربية', englishName: 'Arabic' },
  { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi' },
  { code: 'bn', nativeName: 'বাংলা', englishName: 'Bengali' },
  { code: 'zh', nativeName: '中文', englishName: 'Chinese' },
  { code: 'ja', nativeName: '日本語', englishName: 'Japanese' },
  { code: 'ko', nativeName: '한국어', englishName: 'Korean' },
  { code: 'id', nativeName: 'Bahasa Indonesia', englishName: 'Indonesian' },
];

export const DEFAULT_LANGUAGE: LanguageCode = 'en';
export const SUPPORTED_LANGUAGE_CODES = new Set<LanguageCode>(SUPPORTED_LANGUAGES.map((language) => language.code));

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && SUPPORTED_LANGUAGE_CODES.has(value as LanguageCode);
}

export function normalizeLanguageCode(value: unknown): LanguageCode {
  return isLanguageCode(value) ? value : DEFAULT_LANGUAGE;
}

const TRANSLATABLE_ACCOUNT_CARD_NAMES = new Set(['Account', 'Standard', 'Demo', 'Real', 'Contest', 'Live']);

export function translateAccountCardName(name: string, t: (key: string) => string): string {
  const normalized = name.trim();

  if (TRANSLATABLE_ACCOUNT_CARD_NAMES.has(normalized)) {
    return t(normalized);
  }

  const accountWithSuffix = normalized.match(/^Account\s+(.+)$/);
  if (accountWithSuffix) {
    return `${t('Account')} ${accountWithSuffix[1]}`;
  }

  return name;
}

const en: Dictionary = {
  // English uses keys verbatim, except spelling fixes for misspelled keys.
  'Economic Calender': 'Economic Calendar',
};

const mergedDictionaryCache: Partial<Record<LanguageCode, Dictionary>> = {};
let activeNonEnglishLanguage: LanguageCode | null = null;

function resolveLanguageDictionary(code: LanguageCode): Dictionary {
  if (code === 'en') {
    return en;
  }
  const existing = mergedDictionaryCache[code];
  if (existing) {
    activeNonEnglishLanguage = code;
    return existing;
  }
  const loaded = LOCALE_LOADERS[code]();
  mergedDictionaryCache[code] = loaded;
  activeNonEnglishLanguage = code;
  return loaded;
}

/**
 * Preloads the single active non-English locale dictionary into the cache on
 * an idle turn (no-op for English).
 */
export function prewarmTranslationDictionary(language: unknown): void {
  const normalized = normalizeLanguageCode(language);
  if (normalized === 'en') {
    return;
  }
  resolveLanguageDictionary(normalized);
}

/**
 * Drops cached non-English locale dictionaries other than `keepLanguage` so
 * Hermes GC can reclaim evicted language tables on language switch or memory
 * pressure. Passing `null` or `'en'` clears all cached non-English locales.
 */
export function evictUnusedTranslationDictionaries(keepLanguage?: LanguageCode | null): void {
  const retained = keepLanguage === undefined ? activeNonEnglishLanguage : keepLanguage;
  for (const key of Object.keys(mergedDictionaryCache) as LanguageCode[]) {
    if (key !== retained) {
      delete mergedDictionaryCache[key];
    }
  }
  if (keepLanguage !== undefined) {
    activeNonEnglishLanguage =
      keepLanguage && keepLanguage !== 'en' && mergedDictionaryCache[keepLanguage]
        ? keepLanguage
        : null;
  }
}

/** Diagnostic/test helper returning how many non-English dictionaries are currently cached. */
export function getCachedTranslationDictionaryCount(): number {
  return Object.keys(mergedDictionaryCache).length;
}

registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' || reason === 'background' || reason === 'manual') {
    evictUnusedTranslationDictionaries(activeNonEnglishLanguage);
  }
});

// Lazy getter-backed map preserving `DICTIONARIES[code]` and `Object.keys(DICTIONARIES)`
// without eagerly allocating all 15 language tables on cold startup.
export const DICTIONARIES: Record<LanguageCode, Dictionary> = {} as Record<LanguageCode, Dictionary>;
for (const { code } of SUPPORTED_LANGUAGES) {
  Object.defineProperty(DICTIONARIES, code, {
    enumerable: true,
    configurable: false,
    get: () => resolveLanguageDictionary(code),
  });
}

export const isRTL = (lang: LanguageCode) => lang === 'ar';

const PLACEHOLDER_RE = /\{(\w+)\}/g;

function interpolateTranslationParams(template: string, params: TranslationParams): string {
  return template.replace(PLACEHOLDER_RE, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Fast-path translation when `language` has already been validated as a
 * `LanguageCode` (used by `useTranslation` to avoid redundant `Set.has`).
 */
export function translateNormalized(
  key: TranslationKey | string,
  language: LanguageCode,
  params?: TranslationParams,
): string {
  const raw =
    language === 'en'
      ? (en[key] ?? key)
      : (resolveLanguageDictionary(language)[key] ?? key);
  return params ? interpolateTranslationParams(raw, params) : raw;
}

export function translate(
  key: TranslationKey | string,
  language: unknown,
  params?: TranslationParams,
): string {
  return translateNormalized(key, normalizeLanguageCode(language), params);
}
