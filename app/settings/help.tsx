// =============================================================================
// FILE: app/settings/help.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/help" ("Help" / FAQ Center),
// where users can search frequently asked questions, filter answers by topic
// (All, Account, Trading, Charts, Safety), expand step-by-step answers, or
// submit a support question.
//
// Why it is structured this way:
// Keeping this route file focused solely on routing and delegating all FAQ
// state, search filtering, and UI rendering to HelpScreen in
// "src/features/settings/HelpScreen" lets both direct URL navigation and the
// pre-mounted root sidebar destination layer share the exact same screen code.
// =============================================================================

// Import the main HelpScreen UI component from the settings features folder.
import { HelpScreen } from '../../src/features/settings/HelpScreen';

// Default route component rendered by Expo Router when navigating to "/settings/help".
export default function HelpRoute() {
  // Render and return the shared HelpScreen component.
  return <HelpScreen />;
}
