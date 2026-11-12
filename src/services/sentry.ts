// =============================================================================
// FILE: sentry.ts
//
// WHAT IT DOES
// A placeholder for the Sentry crash-reporting tool.
// Sentry is switched OFF in this build of the app (the "Binary TCP" build), so
// every function here does nothing. The functions still exist so the rest of
// the app can call them without first checking whether Sentry is installed.
//
// NOTE: a test (sentrySource.test.ts) reads this file as plain text and looks
// for these exact lines. Renaming or re-formatting them makes that test fail.
// =============================================================================

// Type only: "any React component". Used to describe the wrapper below.
import type { ComponentType } from 'react';
// Type only: the extra details React gives when a screen crashes.
import type { ErrorInfo } from 'react';

// A simple on/off flag other files can read. Here it is always off.
export const isSentryEnabled = false;

// Normally this would wrap a screen so Sentry can watch it for crashes.
// Here it simply gives back the same screen, unchanged.
export const wrapWithSentry = <P extends object>(Component: ComponentType<P>): ComponentType<P> =>
  Component;

// Normally this would send a crash report to Sentry.
// Here the body is empty, so nothing is sent. The underscore in front of the
// two names means "this value is received but not used".
export const captureErrorBoundaryException = (_error: Error, _errorInfo: ErrorInfo) => {
  // Sentry disabled in Binary TCP builds.
};
