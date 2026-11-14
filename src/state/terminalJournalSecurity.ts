// ============================================================================
// FILE: src/state/terminalJournalSecurity.ts
//
// WHAT THIS FILE DOES:
// Wraps `redactSensitiveString` into `sanitizeTerminalJournalMessage` so every
// message written to the AsyncStorage-persisted terminal journal has tokens,
// passwords, and URL query values stripped before reaching disk.
// ============================================================================

// Import the shared security redaction utility.
import { redactSensitiveString } from '../utils/securityRedaction';

/** AsyncStorage-backed journal messages must never persist credentials. */
export const sanitizeTerminalJournalMessage = (message: unknown): string =>
  // Coerce `message` to a string (defaulting nullish values to `''`) and scrub any sensitive tokens/queries.
  redactSensitiveString(String(message ?? ''));
