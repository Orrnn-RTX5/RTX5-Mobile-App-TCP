/**
 * Tiny i18n hook bound to the persisted user-preferences store.
 *
 * Usage:
 *   const { t, language, setLanguage } = useTranslation();
 *   <Text>{t('Settings')}</Text>
 *   <Text>{t('Delete {count} items?', { count: 3 })}</Text>
 *
 * `t()` falls back to the English key when a translation is missing so
 * unmapped strings still render readable text instead of an empty cell.
 */
import { useCallback, useMemo } from 'react';
import { useUserPreferences } from '../state/userPreferences';
import {
  normalizeLanguageCode,
  translateNormalized,
  type TranslationKey,
  type TranslationParams,
} from './translations';

export function useTranslation() {
  const storedLanguage = useUserPreferences((s) => s.language);
  const setStoredLanguage = useUserPreferences((s) => s.setLanguage);
  const language = normalizeLanguageCode(storedLanguage);

  const setLanguage = useCallback(
    (nextLanguage: unknown) => {
      setStoredLanguage(normalizeLanguageCode(nextLanguage));
    },
    [setStoredLanguage],
  );

  const t = useCallback(
    (key: TranslationKey | string, params?: TranslationParams): string => {
      return translateNormalized(key, language, params);
    },
    [language],
  );

  return useMemo(() => ({ t, language, setLanguage }), [t, language, setLanguage]);
}
