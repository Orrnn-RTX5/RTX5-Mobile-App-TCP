// =============================================================================
// FILE: app/index.tsx
//
// What this file does (in simple words):
// This file is the root entry route ("/") for Expo Router when the app opens.
// Instead of showing a blank home page at "/", it immediately forwards the user
// to "/quotes" so the live Quotes watchlist tab is the very first screen shown.
// =============================================================================

// Import the Redirect component from Expo Router so this route can jump straight to another screen.
import { Redirect } from 'expo-router';

// Export the default component that Expo Router runs when the app lands on the root "/" path.
export default function Index() {
  // Automatically redirect the user from "/" to the "/quotes" screen on launch.
  return <Redirect href='/quotes' />;
}

