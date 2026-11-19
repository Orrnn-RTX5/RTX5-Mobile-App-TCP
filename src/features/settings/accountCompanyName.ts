// ============================================================================
// FILE: accountCompanyName.ts
//
// WHAT THIS FILE DOES (in simple words):
// It decides which "company name" (the broker's name) is shown on an account card.
// 1. If the broker list gave us a real name, show that name.
// 2. If there is no name, take the broker id (example: "orrnn-demo") and turn it
// into a readable name ("Orrnn Demo").
// 3. If we know nothing at all, return null so the screen shows no line at all
// (better than showing an ugly "---").
//
// USED BY: accountBrokerLabels.ts and the Settings / Accounts cards.
// ============================================================================
//
/**
 * Company line of the Settings account card.
 *
 * The authoritative name is the broker directory's `broker_name`. Sessions
 * whose broker is absent from the configured directory (notably the public
 * demo broker) have no directory row, and the card used to render a bare
 * "---" placeholder for them while the sidebar hid the same line entirely.
 * The broker id is always known from the session, so it is the fallback
 * label; when even that is missing the line is omitted instead of showing a
 * placeholder.
 */

// ---- humanizeBrokerId ------------------------------------------------------
// Turns a broker id into a nice name a person can read.
// Example: "achiever-financials" becomes "Achiever Financials".
export const humanizeBrokerId = (brokerId: string): string =>
  // Start with the broker id text.
  brokerId

    // Remove empty spaces from the start and the end.
    .trim()

    // Change every dash (-) or underscore (_) into one space.
    .replace(/[-_]+/g, ' ')

    // If there are many spaces together, keep only one.
    .replace(/\s+/g, ' ')

    // Make the first letter of every word a capital letter.
    .replace(/\b\w/g, (char) => char.toUpperCase());

// ---- resolveAccountCompanyName ---------------------------------------------
// Picks the final company name to show on the card.
// brokerName = name from the broker list (it may be missing).
// brokerId = broker id from the login session (it may be missing).
// Returns the text to show, or null when there is nothing to show.
export const resolveAccountCompanyName = (
  brokerName: string | null | undefined,
  brokerId: string | null | undefined,
): string | null => {
  // Turn the broker name into clean text. A missing value becomes empty text.
  const name = String(brokerName ?? '').trim();

  // If there is a real name, use it and stop here.
  if (name) return name;

  // There is no name, so clean the broker id the same way.
  const id = String(brokerId ?? '').trim();

  // If there is an id, make it readable and return it. If not, return null.
  return id ? humanizeBrokerId(id) : null;
};
