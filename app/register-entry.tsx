// =============================================================================
// FILE: app/register-entry.tsx
//
// What this file does (in simple words):
// This file defines the Expo Router screen for the "/register-entry" route,
// which opens the unified AuthEntryScreen in "demo" registration mode.
// =============================================================================

// Import the shared authentication entry screen that renders the unified demo/login flow.
import { AuthEntryScreen } from '../src/features/auth/AuthEntryScreen';

// Export the active route component for "/register-entry", which opens the unified AuthEntryScreen in "demo" account mode.
export default function SharedAuthenticationEntry() { return <AuthEntryScreen form="demo" />; }

