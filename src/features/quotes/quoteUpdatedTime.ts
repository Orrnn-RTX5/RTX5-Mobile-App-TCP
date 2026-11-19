// =============================================================================
// FILE: quoteUpdatedTime.ts
//
// What this file does:
// Makes the "updated at" time text (HH:MM:SS) shown on the Quotes screen. It takes the newest
// market tick time among the given quotes and shows it in broker (trading server) time. Only the
// server's own tick time is used; the time the phone received the price is ignored on purpose.
// When no quote has a server time, it shows "--".
// =============================================================================

// Helpers to turn a time value into milliseconds and to format a time in broker time.
import { normalizeQuoteTickTimestampToMs } from '../../api/ws/quoteTimestamp';
import { formatBrokerTime } from '../../utils/brokerTime';

// Returns the newest server tick time among the quotes as "HH:MM:SS" in broker time, or "--".
/** Latest server-supplied quote time; client receive/freshness clocks are excluded. */
export function formatQuoteUpdatedTime(quotes: ReadonlyArray<{ feedTickAt?: unknown } | undefined>): string {
  // The newest time found so far (null = none yet).
  let latest: number | null = null;
  for (const quote of quotes) {
    // Read this quote's server tick time in milliseconds (null if missing or unreadable).
    const timestamp = normalizeQuoteTickTimestampToMs(quote?.feedTickAt);

    // Only use times that make a valid date, and keep the largest (newest) one.
    if (timestamp !== null && Number.isFinite(new Date(timestamp).getTime())) {
      latest = latest === null ? timestamp : Math.max(latest, timestamp);
    }
  }

  // The broker time text looks like "YYYY-MM-DD HH:MM:SS"; keep only the "HH:MM:SS" part.
  return latest === null ? '--' : formatBrokerTime(latest).slice(11, 19);
}
