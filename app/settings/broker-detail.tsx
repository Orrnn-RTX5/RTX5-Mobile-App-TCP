// =============================================================================
// FILE: app/settings/broker-detail.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/broker-detail", which opens the
// unified authentication modal in "login" mode and cleanly dismisses the
// navigation stack back to Quotes.
// =============================================================================

// Import the unified authentication entry component that opens the root login/demo flow over Quotes.
import { AuthEntryScreen } from '../../src/features/auth/AuthEntryScreen';

// Active default route component for "/settings/broker-detail": opens the unified authentication modal in "login" mode.
export default function SharedAuthenticationEntry() { return <AuthEntryScreen form="login" />; }

