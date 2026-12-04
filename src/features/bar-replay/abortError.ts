/**
 * Hermes-safe AbortError helpers.
 *
 * Hermes in React Native does not guarantee a global `DOMException` constructor.
 * Always construct abort errors as standard `Error` instances with `name = 'AbortError'`.
 */

export function createAbortError(message = 'Aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const maybe = error as { name?: unknown; code?: unknown; message?: unknown };
  if (maybe.name === 'AbortError' || maybe.code === 'ABORT_ERR') {
    return true;
  }
  if (typeof maybe.message === 'string' && maybe.message.toLowerCase() === 'aborted') {
    return true;
  }
  return false;
}
