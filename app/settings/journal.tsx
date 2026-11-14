// =============================================================================
// FILE: app/settings/journal.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/journal" ("Journal"), which
// displays the MT5-style terminal log of authenticated server journal entries,
// account activity, and connection events for the active trading session.
//
// Why it is structured this way:
// Keeping this route wrapper minimal and delegating session-scoped server log
// queries and virtualized row rendering to JournalScreen in
// "src/features/settings/JournalScreen" lets direct route navigation, blown-
// account alerts, and the pre-mounted root sidebar layer share one single UI.
// =============================================================================

// Import the main JournalScreen UI component from the settings features folder.
import { JournalScreen } from '../../src/features/settings/JournalScreen';

// Default route component rendered by Expo Router when navigating to "/settings/journal".
export default function JournalRoute() {
  // Render and return the shared JournalScreen component.
  return <JournalScreen />;
}
