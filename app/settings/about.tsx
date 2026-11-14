// =============================================================================
// FILE: app/settings/about.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for the "/settings/about" route ("About").
// When opened, it displays the RTX5 About page showing the app logo, app name,
// current display version, and quick action rows (Rate your experience, User
// guide, in-app Privacy Policy, Request Account Deletion, and Report a Bug).
//
// Why it is structured this way:
// Expo Router maps files inside "app/" directly to URLs. Keeping this route
// file tiny and delegating all UI and logic to AboutScreen in
// "src/features/settings/AboutScreen" lets both direct route navigation
// ("/settings/about") and the pre-mounted root sidebar layer share the exact
// same About implementation without duplicating code.
// =============================================================================

// Import the main AboutScreen component from the settings features folder.
import { AboutScreen } from '../../src/features/settings/AboutScreen';

// Default route component rendered by Expo Router when navigating to "/settings/about".
export default function AboutRoute() {
  // Render and return the shared AboutScreen UI.
  return <AboutScreen />;
}
