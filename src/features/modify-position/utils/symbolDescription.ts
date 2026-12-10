import { resolveSymbolDescription } from '../../../utils/symbolDescription';

// Builds the header title: "SYMBOL, Description" when a real description
// exists, otherwise just the clean symbol on its own.
export function formatSymbolWithDescription(
  symbol: string,
  brokerDescription?: string | null,
): string {
  const clean = String(symbol ?? '').trim();
  if (!clean) return clean;
  const desc = resolveSymbolDescription(clean, brokerDescription);
  if (!desc || desc.trim().toUpperCase() === clean.toUpperCase()) return clean;
  return `${clean}, ${desc}`;
}
