// =============================================================================
// FILE: src/ui/components/ActionSheet/search.ts
//
// What this file does in the UI (in simple words):
// Powers the search bar inside searchable ActionSheets (such as Symbol Picker,
// Drawing Tools, and Country Picker):
//   - `actionSheetActionKey`: Gives each rendered action row a stable React key.
//   - `searchableActionListKey`: Resets the virtualized `FlatList` window to the
//     top whenever the search query changes (unless the search input lives inside
//     the list header on a tiny screen, where remounting would blur the keyboard).
//   - `filterActionSheetActions`: Filters the visible action rows in real time
//     against the raw label, translated UI label, subtitle, or country dial code.
// =============================================================================

export type FilterableActionSheetAction = {
  key?: string;
  label: string;
  subtitle?: string;
  countrySearch?: { names: readonly string[]; isoCode: string; callingCodes: readonly string[] };
};

const normalizeName = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

type PrecomputedActionSearchHaystack = {
  rawLower: string;
  subtitleLower: string;
  countryNamesNormalized?: readonly string[];
  countryCallingDigits?: readonly string[];
  cachedTranslateFn?: (value: string) => string;
  cachedLocalizedLower?: string;
};

// WeakMap cache keyed by action object identity so NFD stripping, lowercasing,
// and dial-code normalization run at most once per action instead of repeating
// across 250+ country/symbol rows on every keystroke.
const actionSearchHaystackCache = new WeakMap<FilterableActionSheetAction, PrecomputedActionSearchHaystack>();

function getPrecomputedActionSearchHaystack(
  action: FilterableActionSheetAction,
): PrecomputedActionSearchHaystack {
  let cached = actionSearchHaystackCache.get(action);
  if (cached) {
    return cached;
  }

  if (action.countrySearch) {
    const { names, isoCode, callingCodes } = action.countrySearch;
    const normalizedNames: string[] = [normalizeName(isoCode)];
    for (let i = 0; i < names.length; i += 1) {
      normalizedNames.push(normalizeName(names[i]));
    }
    const callingDigits: string[] = [];
    for (let i = 0; i < callingCodes.length; i += 1) {
      callingDigits.push(callingCodes[i].replace(/\D/g, ''));
    }
    cached = {
      rawLower: '',
      subtitleLower: '',
      countryNamesNormalized: normalizedNames,
      countryCallingDigits: callingDigits,
    };
  } else {
    cached = {
      rawLower: action.label.toLocaleLowerCase(),
      subtitleLower: action.subtitle ? action.subtitle.toLocaleLowerCase() : '',
    };
  }

  actionSearchHaystackCache.set(action, cached);
  return cached;
}

// Returns a stable React key for each action row rendered in the sheet's FlatList or inline View.
export const actionSheetActionKey = (action: FilterableActionSheetAction, index: number): string =>
  action.key ?? `${action.label}-${index}`;

/**
 * Keep the virtualized `FlatList` identity stable across search keystrokes so
 * typing never tears down and remounts 250+ country/symbol rows per character.
 * Scroll position resets imperatively via `scrollToOffset({ offset: 0, animated: false })`.
 */
export const searchableActionListKey = (visualKey: string | undefined, _searchable: boolean, _query: string): string =>
  visualKey ?? 'deferred-action-list';

// Filters the ActionSheet's visible rows as the user types in the search input.
export function filterActionSheetActions<T extends FilterableActionSheetAction>(
  actions: T[],
  query: string,
  translate: (value: string) => string,
): T[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) {
    return actions;
  }

  const isPhoneLikeQuery = /^\+?[\d\s().-]+$/.test(normalizedQuery);
  const queryDigits = isPhoneLikeQuery ? normalizedQuery.replace(/\D/g, '') : '';
  const queryStartsWithPlus = normalizedQuery.startsWith('+');
  const normalizedCountryQuery = isPhoneLikeQuery ? '' : normalizeName(normalizedQuery);

  return actions.filter((action) => {
    const haystack = getPrecomputedActionSearchHaystack(action);
    if (action.countrySearch) {
      if (isPhoneLikeQuery) {
        if (!queryDigits) return false;
        const callingDigits = haystack.countryCallingDigits ?? [];
        for (let i = 0; i < callingDigits.length; i += 1) {
          const digits = callingDigits[i];
          if (queryStartsWithPlus ? digits.startsWith(queryDigits) : digits.includes(queryDigits)) {
            return true;
          }
        }
        return false;
      }

      const names = haystack.countryNamesNormalized ?? [];
      for (let i = 0; i < names.length; i += 1) {
        if (names[i].includes(normalizedCountryQuery)) {
          return true;
        }
      }
      return false;
    }

    if (
      haystack.rawLower.includes(normalizedQuery)
      || haystack.subtitleLower.includes(normalizedQuery)
    ) {
      return true;
    }

    let localizedLabel = haystack.cachedLocalizedLower;
    if (haystack.cachedTranslateFn !== translate || localizedLabel === undefined) {
      const translated = translate(action.label);
      localizedLabel = translated === action.label
        ? haystack.rawLower
        : translated.toLocaleLowerCase();
      haystack.cachedTranslateFn = translate;
      haystack.cachedLocalizedLower = localizedLabel;
    }

    return localizedLabel.includes(normalizedQuery);
  });
}
