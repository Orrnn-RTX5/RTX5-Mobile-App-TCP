// =============================================================================
// FILE: src/features/auth/phoneCountries.ts
//
// WHAT THIS FILE DOES (in simple words):
// Turns the raw country dialing dataset (`PHONE_COUNTRY_DATA`) into frozen,
// ready-to-display `PhoneCountry` objects with generated flag emojis (computed
// from each country's 2-letter ISO code, e.g. "US" -> 🇺🇸). Also exports the
// default country (`US`) and a helper that formats the searchable subtitle text
// shown in the Demo Account country-code picker.
// =============================================================================

import { PHONE_COUNTRY_DATA } from './data/phoneCountryData';

// Immutable country entry shown in the Demo Account phone prefix picker.
export type PhoneCountry = Readonly<{ code: string; name: string; flag: string; dialCodes: readonly string[] }>;

// Precompute every country's flag emoji once at module load by shifting each
// uppercase ASCII letter (A=65) into Unicode Regional Indicator Symbols (0x1F1E6).
export const PHONE_COUNTRIES: readonly PhoneCountry[] = Object.freeze(PHONE_COUNTRY_DATA.map(country => Object.freeze({
  ...country,
  dialCodes: Object.freeze([...country.dialCodes]),
  flag: String.fromCodePoint(...[...country.code].map(letter => 0x1F1E6 + letter.charCodeAt(0) - 65)),
})));

// Default phone country shown before the user picks another region.
export const DEFAULT_PHONE_COUNTRY = PHONE_COUNTRIES.find(country => country.code === 'US')!;

/** Include the ISO identity and every shared/alternative dialing prefix in search. */
export function phoneCountrySearchDetails(country: PhoneCountry): string {
  return `${country.code} · ${country.dialCodes.join(', ') || '—'}`;
}
