// ============================================================================
// FILE: src/api/authRedaction.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Re-exports the shared security redaction utilities (`redactDiagnosticValue`,
//   `redactSensitiveString`, `isSensitiveAuthKey`) from
//   `src/utils/securityRedaction.ts` and provides `redactAuthPayload(payload)`
//   to strip tokens, passwords, cookies, and query secrets from auth payloads.
// ============================================================================

// Import core redaction utilities from the shared securityRedaction module
import {
  redactDiagnosticValue,
  redactSensitiveString,
  isSensitiveAuthKey,
} from '../utils/securityRedaction';

// Re-export the shared redaction helpers for API callers
export { redactDiagnosticValue, redactSensitiveString, isSensitiveAuthKey };

// Deeply redacts any sensitive keys or secret strings inside an auth payload object
export const redactAuthPayload = (payload: unknown): unknown =>
  redactDiagnosticValue(payload);
