// =============================================================================
// FILE: app/settings/account-deletion.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/account-deletion", where a user
// can submit an Account Deletion request right inside the app (required by
// Apple App Store and Google Play Store privacy rules).
//
// Why it is structured this way:
// 1. It reuses DeveloperContactRequestScreen in "account-deletion" mode, which
//    locks the category to "Account Deletion", pre-fills the subject and a
//    deletion message with the user's active account ID and server, validates
//    their email address, provides an in-app Privacy Policy view, and prepares
//    the support request.
// 2. While tapping "Request Account Deletion" on the About screen normally
//    reveals this form instantly via AboutDetailDestinationHost, having this
//    dedicated route file ensures direct links and router pushes to
//    "/settings/account-deletion" also work seamlessly.
// =============================================================================

// Import Stack from Expo Router so we can configure the navigation header for this screen.
import { Stack } from 'expo-router';

// Import the shared contact/request form component from AboutScreen.
import { DeveloperContactRequestScreen } from '../../src/features/settings/AboutScreen';

// Default route component rendered by Expo Router when navigating to "/settings/account-deletion".
export default function AccountDeletionRoute() {
  // Return the header configuration and the account-deletion request screen.
  return (
    // Use a React Fragment (<>...</>) to group both elements without adding an extra View wrapper.
    <>
      {/* Hide Expo Router's default top header bar because DeveloperContactRequestScreen draws its own custom header. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* Render the contact request screen locked into "account-deletion" mode with pre-filled deletion details. */}
      <DeveloperContactRequestScreen mode="account-deletion" />
    </>
  );
}
