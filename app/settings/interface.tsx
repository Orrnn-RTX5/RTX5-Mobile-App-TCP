// =============================================================================
// FILE: app/settings/interface.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/interface" ("Language
// Preference"), where the user picks the display language for the entire RTX5
// mobile app from the list of supported languages.
//
// Why it is structured this way:
// Delegating all language selection state, optimistic checkmark updates, and
// UI rendering to InterfaceScreen in "src/features/settings/InterfaceScreen"
// allows both direct route navigation ("/settings/interface") and the
// pre-warmed root sidebar host layer to share one single implementation.
// =============================================================================

// Import the main InterfaceScreen language-picker component from the settings features folder.
import { InterfaceScreen } from '../../src/features/settings/InterfaceScreen';

// Default route component rendered by Expo Router when navigating to "/settings/interface".
export default function InterfaceRoute() {
  // Render and return the shared InterfaceScreen component.
  return <InterfaceScreen />;
}
