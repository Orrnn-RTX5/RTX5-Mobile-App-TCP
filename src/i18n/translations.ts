// =============================================================================
// FILE: src/i18n/translations.ts
//
// WHAT THIS FILE DOES (in simple words):
// Master translation dictionary for all 15 supported app languages (English,
// Spanish, Portuguese, French, German, Italian, Russian, Turkish, Arabic,
// Hindi, Bengali, Chinese, Japanese, Korean, Indonesian).
//
// HOW IT WORKS:
// - Every UI label uses its English text as the lookup key (e.g. `t('Login')`).
// - Combines core translations in this file with feature-specific translation
//   tables from `src/i18n/surfaces/*.ts`.
// - If a phrase has no translation yet, `t(...)` falls back cleanly to English.
// =============================================================================

/**
 * Lightweight lazy i18n dictionary.
 *
 * Keys are stable English strings; values are translations per language code.
 * `t(key)` falls back to the English key when a translation is missing so
 * adding a new screen never crashes the UI.
 *
 * MEMORY & STARTUP OPTIMIZATION:
 * - English sessions hit a zero-allocation fast path (`en[key] ?? key`) and
 *   never evaluate the ~455 KB of external surface modules or merge all 15
 *   dictionaries on cold start.
 * - Non-English languages lazily `require()` external surface tables once and
 *   merge ONLY the active language on demand, evicting inactive language caches
 *   under memory pressure.
 */
import type { LanguageCode } from '../state/userPreferences';
import { registerMemoryPressureListener } from '../utils/memoryPressure';

type ExternalTranslationSurfaces = Readonly<{
  otaSurface: Record<LanguageCode, Dictionary>;
  chartToolsSurface: Record<LanguageCode, Dictionary>;
  marketInfoSurface: Record<LanguageCode, Dictionary>;
  settingsInfoSurface: Record<LanguageCode, Dictionary>;
  tradeScreensSurface: Record<LanguageCode, Dictionary>;
  bugReportSurface: Record<LanguageCode, Dictionary>;
}>;

let cachedExternalSurfaces: ExternalTranslationSurfaces | null = null;

function getExternalTranslationSurfaces(): ExternalTranslationSurfaces {
  if (!cachedExternalSurfaces) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { otaSurface } = require('./surfaces/otaSurface') as typeof import('./surfaces/otaSurface');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { chartToolsSurface } = require('./surfaces/chartToolsSurface') as typeof import('./surfaces/chartToolsSurface');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { marketInfoSurface } = require('./surfaces/marketInfoSurface') as typeof import('./surfaces/marketInfoSurface');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { settingsInfoSurface } = require('./surfaces/settingsInfoSurface') as typeof import('./surfaces/settingsInfoSurface');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { tradeScreensSurface } = require('./surfaces/tradeScreensSurface') as typeof import('./surfaces/tradeScreensSurface');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { bugReportSurface } = require('./surfaces/bugReportSurface') as typeof import('./surfaces/bugReportSurface');

    cachedExternalSurfaces = {
      otaSurface,
      chartToolsSurface,
      marketInfoSurface,
      settingsInfoSurface,
      tradeScreensSurface,
      bugReportSurface,
    };
  }
  return cachedExternalSurfaces;
}

export type TranslationKey = string;

export type Dictionary = Partial<Record<string, string>>;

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
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getCoreNonEnglishSurfaceEntries } = require('./coreTranslations') as typeof import('./coreTranslations');
  const core = getCoreNonEnglishSurfaceEntries(code);
  const external = getExternalTranslationSurfaces();
  const merged: Dictionary = {
    ...core.base,
    ...core.analytics,
    ...core.chartProperties,
    ...external.tradeScreensSurface[code],
    ...external.chartToolsSurface[code],
    ...external.marketInfoSurface[code],
    ...external.settingsInfoSurface[code],
    ...core.app,
    ...core.screen,
    ...core.languagePreference,
    ...core.accountAndHistoryDetail,
    ...core.calculator,
    ...core.liveUi,
    ...core.chartRuntime,
    ...core.accountAccess,
  };
  mergedDictionaryCache[code] = merged;
  activeNonEnglishLanguage = code;
  return merged;
}

/**
 * Drops merged translation dictionaries for languages other than `keepLanguage`
 * to free Hermes heap RAM under memory pressure or after switching languages.
 */
export function evictUnusedTranslationDictionaries(keepLanguage?: LanguageCode | null): void {
  const retained = keepLanguage ?? activeNonEnglishLanguage;
  for (const key of Object.keys(mergedDictionaryCache) as LanguageCode[]) {
    if (key !== retained) {
      delete mergedDictionaryCache[key];
    }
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
// without eagerly allocating all 15 merged language tables on cold startup.
export const DICTIONARIES: Record<LanguageCode, Dictionary> = {} as Record<LanguageCode, Dictionary>;
for (const { code } of SUPPORTED_LANGUAGES) {
  Object.defineProperty(DICTIONARIES, code, {
    enumerable: true,
    configurable: false,
    get: () => resolveLanguageDictionary(code),
  });
}

export const isRTL = (lang: LanguageCode) => lang === 'ar';

export function translate(key: TranslationKey | string, language: unknown): string {
  const normalizedLanguage = normalizeLanguageCode(language);
  if (normalizedLanguage === 'en') {
    return en[key] ?? key;
  }
  const external = getExternalTranslationSurfaces();
  return (
    external.otaSurface[normalizedLanguage]?.[key]
    ?? resolveLanguageDictionary(normalizedLanguage)[key]
    ?? external.bugReportSurface[normalizedLanguage]?.[key]
    ?? key
  );
}
