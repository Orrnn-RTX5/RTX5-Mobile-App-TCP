// =============================================================================
// FILE: app/chart/objects.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/objects" (Chart Objects / Drawings
// Manager), opened from the chart's "More" menu so the user can add, view,
// rename, lock, hide, clone, delete, or edit drawings on the active chart
// (trend lines, Fibonacci levels, Elliott waves, XABCD patterns, position
// boxes, text labels, and more).
//
// Why it is structured this way:
// Wrapping ObjectsScreen in a small default-exported route component maps the
// "/chart/objects" URL cleanly in Expo Router while keeping all drawing tools,
// sub-editors, and user-preference updates inside "src/features/chart/ObjectsScreen".
// =============================================================================

// Import the ObjectsScreen component that manages and edits all drawings on the chart.
import { ObjectsScreen } from '../../src/features/chart/ObjectsScreen';

// Default route component rendered by Expo Router when navigating to "/chart/objects".
export default function ObjectsRoute() {
  // Render the ObjectsScreen component on screen.
  return <ObjectsScreen />;
}
