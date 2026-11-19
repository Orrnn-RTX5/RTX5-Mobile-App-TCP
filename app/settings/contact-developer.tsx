// =============================================================================
// FILE: app/settings/contact-developer.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/contact-developer" ("Report a
// Bug" / "Contact Developer"), where users can report issues, attach diagnostic
// details or screenshots, or send a support message to the development team.
//
// Why it is structured this way:
// 1. It reuses DeveloperContactRequestScreen configured with
//    mode="contact-developer" so bug reporting and general developer inquiries
//    share consistent validation, styling, and in-app Privacy Policy access.
// 2. While tapping "Report a Bug" on the About screen normally opens this UI
//    instantly inside AboutDetailDestinationHost, this route file ensures
//    direct navigation to "/settings/contact-developer" works identically.
// =============================================================================

// Import Stack from Expo Router so we can configure the navigation header for this screen.
import { Stack } from 'expo-router';

// Import the shared developer contact & bug-report screen component from AboutScreen.
import { DeveloperContactRequestScreen } from '../../src/features/settings/AboutScreen';

// Default route component rendered by Expo Router when navigating to "/settings/contact-developer".
export default function ContactDeveloperRoute() {
  // Return the header configuration and the developer contact screen.
  return (
    // Use a React Fragment (<>...</>) to group both elements without adding an extra View wrapper.
    <>
      {/* Hide Expo Router's default top header bar because DeveloperContactRequestScreen renders its own custom header. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* Render the contact screen in "contact-developer" mode for bug reports and support inquiries. */}
      <DeveloperContactRequestScreen mode="contact-developer" />
    </>
  );
}
