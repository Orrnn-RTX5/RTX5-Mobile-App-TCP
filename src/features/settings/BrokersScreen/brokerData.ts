// =============================================================================
// FILE: src/features/settings/BrokersScreen/brokerData.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines the display-only broker filter types, broker card record shape, and
// small translation helpers used to localize region names and spread strings
// (for example turning "from 0.1 pips" into the user's selected language).
//
// WORDS USED:
// - Spread: the price difference between a broker's Buy (Ask) and Sell (Bid)
//   quote, commonly measured in pips (smallest standard price increments).
// =============================================================================

// Filter tabs supported by broker directory filter pills.
export type BrokerFilter = 'all' | 'popular' | 'regulated';

// Display-only broker metadata shape used by helper card/logo subcomponents.
export type BrokerRecord = {
  id: string;
  name: string;
  server: string;
  domain?: string;
  region: string;
  spread: string;
  minDeposit: string;
  popular: boolean;
  regulated: boolean;
};

// Translates a broker's geographic region label using the active translation function.
export function translateBrokerRegion(region: string, t: (key: string) => string) {
  return t(region);
}

// Localizes spread strings like "from 0.1 pips" while preserving the numeric value in the middle.
export function translateBrokerSpread(spread: string, t: (key: string) => string) {
  const spreadMatch = spread.match(/^from\s+(.+)\s+pips$/i);
  if (spreadMatch) {
    return `${t('from')} ${spreadMatch[1]} ${t('pips')}`;
  }

  return t(spread);
}
