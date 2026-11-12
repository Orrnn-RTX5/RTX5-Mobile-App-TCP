// =============================================================================
// FILE: src/dev/uiInteractionDiagnostics.ts
//
// WHAT THIS FILE DOES
//   Nothing by itself. It only passes on ("re-exports") some names from
//   uiPerformanceDiagnostics.ts, the developer speed checker.
//
// WHY IT EXISTS
//   Older code imports from this file name. Keeping this small file means
//   that code still works, while the real code lives in
//   uiPerformanceDiagnostics.ts.
//
// WHO USES IT
//   - QuotesWebSocketService.ts and ChartScreen.native.tsx (recordUiFeedGap)
//   - UiInteractionDiagnosticsOverlay.tsx (useUiInteractionDiagnostics)
// =============================================================================

// "export { ... } from '...'" means: take these names from the other file
// and offer them from this file too, with exactly the same meaning.
// "type" in front of a name means it is only a TypeScript type.
export {
  traceUiInteraction, // measures how fast the app reacts to a tap or action
  recordUiFeedGap, // records a long pause in live data
  useUiInteractionDiagnostics, // old name of the diagnostics store
  useUiPerformanceDiagnostics, // the diagnostics store (a React hook)
  useUiPerformanceDiagnosticsRuntime, // the hook that starts the background checks
  type UiInteractionSample, // old name of one recorded measurement
  type UiPerformanceSeverity, // the grade of a measurement: 'ok', 'warning' or 'slow'
} from './uiPerformanceDiagnostics';
