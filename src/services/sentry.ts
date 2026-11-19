// =============================================================================
// FILE: src/services/sentry.ts
//
// WHAT THIS FILE DOES:
//   Provides safe no-op stubs for Sentry crash reporting in Binary TCP builds
//   where Sentry is intentionally disabled:
//     - `isSentryEnabled`: Constant `false` flag.
//     - `wrapWithSentry(Component)`: Identity higher-order component that
//       returns `Component` unchanged.
//     - `captureErrorBoundaryException(_error, _errorInfo)`: No-op function
//       called by the root React ErrorBoundary.
// =============================================================================

// React component type used to type the `wrapWithSentry` identity wrapper.
import type { ComponentType } from 'react';

// React error-boundary metadata type accepted by `captureErrorBoundaryException`.
import type { ErrorInfo } from 'react';

// Indicates whether Sentry telemetry is active in this build (always `false` in Binary TCP builds).
export const isSentryEnabled = false;

// Identity wrapper that returns the given React `Component` unchanged when Sentry is disabled.
export const wrapWithSentry = <P extends object>(Component: ComponentType<P>): ComponentType<P> =>
  Component;

// No-op error boundary reporter invoked when a React render error is caught.
export const captureErrorBoundaryException = (_error: Error, _errorInfo: ErrorInfo) => {
  // Sentry disabled in Binary TCP builds.
};
