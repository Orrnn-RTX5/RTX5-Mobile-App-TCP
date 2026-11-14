// =============================================================================
// FILE: app/contest-login.tsx
//
// What this file does (in simple words):
// This file defines the Expo Router screen for the "/contest-login" route.
// Right now, trading contest accounts sign in through the exact same standard
// login screen as normal accounts, so opening "/contest-login" immediately
// forwards (redirects) the user to "/login".
// =============================================================================

// Import the Redirect component from Expo Router so we can forward the user to another route automatically.
import { Redirect } from 'expo-router';

/**
 * Specialized login screen for participating in trading contests or competitions.
 */
// Export the default route component that Expo Router renders whenever someone visits "/contest-login".
export default function ContestLoginScreen() {
  // Immediately send the user to the main "/login" screen instead of rendering a separate form here.
  return <Redirect href="/login" />;
}
