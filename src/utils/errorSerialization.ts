// ============================================================================
// FILE: src/utils/errorSerialization.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Safely converts any thrown `Error` or arbitrary non-Error value into a
//   plain `{ name, message, stack }` object with all sensitive tokens/passwords
//   redacted, never throwing even if the input has circular references or a
//   broken `.toString()` method.
//   Note: This is a pure diagnostic/logging utility and does not directly
//   render UI components.
// ============================================================================

import { redactSensitiveString } from './securityRedaction';

// Last-resort string conversion that catches broken `.toString()` methods and returns `'[Unserializable value]'`.
const stringifyFallback = (value: unknown): string => {
  try {
    return String(value);
  } catch {
    return '[Unserializable value]';
  }
};

// Attempts `JSON.stringify` first and falls back to `stringifyFallback` on circular structures or `undefined` results.
const safeStringify = (value: unknown): string => {
  try {
    const serialized = JSON.stringify(value);
    return serialized ?? stringifyFallback(value);
  } catch {
    return stringifyFallback(value);
  }
};

// Serializes any thrown value into a redacted `{ name, message, stack }` record for startup and error-boundary diagnostics.
export const serializeStartupError = (error: unknown) => {
  // Standard `Error` instances preserve their redacted `name`, `message`, and optional `stack`.
  if (error instanceof Error) {
    return {
      name: redactSensitiveString(error.name),
      message: redactSensitiveString(error.message),
      stack: error.stack ? redactSensitiveString(error.stack) : null,
    };
  }

  // Non-Error throws (strings, objects, primitives) are labeled `'NonError'` and safely stringified + redacted.
  return {
    name: 'NonError',
    message: redactSensitiveString(
      typeof error === 'string'
        ? error
        : safeStringify(error),
    ),
    stack: null,
  };
};
