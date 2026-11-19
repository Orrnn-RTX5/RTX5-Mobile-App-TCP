/**
 * ============================================================================
 * FILE: src/utils/securityRedactedConsole.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file wraps the global `console` methods (`debug`, `error`, `info`, `log`,
 * `warn`) with `redactDiagnosticValue` so that no token, password, or secret
 * can ever be printed in clear text to Metro/ADB/Xcode logs.
 *
 * Additionally, it routes `console.warn` and `console.error` calls through the
 * underlying `originals.log('[console.warn]' / '[console.error]', ...)` so that
 * already-handled errors logged in `catch` blocks do not trigger Expo's blocking
 * LogBox UI overlay on screen.
 * ============================================================================
 */

// Import the recursive secret scrubber for strings, objects, arrays, and Errors.
import { redactDiagnosticValue } from './securityRedaction';

// Union of console method names wrapped by the security redactor.
type RedactableConsoleMethod = 'debug' | 'error' | 'info' | 'log' | 'warn';

// Structural type representing a console-like object implementing all five methods.
type ConsoleTarget = Record<RedactableConsoleMethod, (...args: unknown[]) => void>;

// Tuple of all five console methods to wrap.
const METHODS: readonly RedactableConsoleMethod[] = ['debug', 'error', 'info', 'log', 'warn'];

// Console methods that React Native / Expo turns into visual LogBox overlays if called directly.
const EXPO_OVERLAY_METHODS = new Set<RedactableConsoleMethod>(['error', 'warn']);

// WeakSet tracking console targets that have already been wrapped so installation is idempotent.
const installedTargets = new WeakSet<object>();

/**
 * Last-line defense for runtime diagnostics.
 *
 * React Native turns console.warn/error calls into Expo LogBox overlays. Those
 * methods are often used here from already-handled catch blocks, so presenting
 * them as another app error is both noisy and misleading. Preserve the message
 * in Metro/ADB with an explicit severity tag while routing it through log,
 * which does not create an overlay. Actual uncaught exceptions still use
 * ErrorUtils/ErrorBoundary and Sentry; this only changes explicit console calls.
 *
 * Individual call sites should still redact deliberately, but no console
 * argument may bypass this central scrubber.
 */
export const installSecurityRedactedConsole = (
  target: ConsoleTarget = console as unknown as ConsoleTarget,
): void => {
  // Bail out if this console object has already been wrapped.
  if (installedTargets.has(target)) return;
  installedTargets.add(target);

  // Capture every original before replacing anything. In particular, warn and
  // error must call the original log rather than the wrapped log, otherwise a
  // custom console target could recurse or redact the same payload twice.
  const originals = Object.fromEntries(
    METHODS.map((method) => [method, target[method].bind(target)]),
  ) as Record<RedactableConsoleMethod, (...args: unknown[]) => void>;

  // Replace each console method with a wrapper that scrubs all arguments first.
  for (const method of METHODS) {
    target[method] = (...args: unknown[]) => {
      // Recursively redact secrets from every argument passed to the console call.
      const redactedArgs = args.map(redactDiagnosticValue);

      // Route `warn` and `error` through `originals.log` with a prefix tag to avoid Expo LogBox overlays.
      if (EXPO_OVERLAY_METHODS.has(method)) {
        originals.log(`[console.${method}]`, ...redactedArgs);
        return;
      }

      // Forward `debug`, `info`, and `log` to their original bound methods.
      originals[method](...redactedArgs);
    };
  }
};
