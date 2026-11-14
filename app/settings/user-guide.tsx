// =============================================================================
// FILE: app/settings/user-guide.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/user-guide" ("User Guide"),
// which displays the built-in RTX5 platform manual and step-by-step tutorials
// covering account setup, quotes, charts, and order execution.
//
// Why it is structured this way:
// Keeping this route file minimal and delegating manual sections, topic filter
// chips, and UI layout to UserGuideScreen in "src/features/settings/" lets the
// Sidebar Drawer, the About screen's "User guide" row, and direct route pushes
// share one single implementation without duplicating code.
// =============================================================================

// Import the main UserGuideScreen UI component from the settings features folder.
import { UserGuideScreen } from '../../src/features/settings/UserGuideScreen';

// Default route component rendered by Expo Router when navigating to "/settings/user-guide".
export default function UserGuideRoute() {
  // Render and return the shared UserGuideScreen component.
  return <UserGuideScreen />;
}
