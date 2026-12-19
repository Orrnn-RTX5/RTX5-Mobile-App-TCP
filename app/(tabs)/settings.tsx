// =============================================================================
// FILE: app/(tabs)/settings.tsx
//
// What this file does (in simple words):
// This file is the Expo Router entry point for the "Settings" bottom tab
// (the URL path `/settings`), where users manage their trading accounts, mailbox,
// economic news, interface preferences, OTP, journal logs, and app information.
//
// Why `memo` is used here:
// Wrapping `SettingsScreen` in `React.memo` stops parent tab-navigator re-renders
// (such as route transitions or tab-bar style updates) from cascading into the
// Settings screen when nothing inside Settings has actually changed.
// =============================================================================

// Import `memo` from React so we can shield the Settings screen from parent navigator re-renders.
import { memo } from 'react';

// Import the main SettingsScreen component that renders account cards and app configuration rows.
import { SettingsScreen } from '../../src/features/settings/SettingsScreen';
import { LazyTabGate } from '../../src/ui/components/RetainedRoutePrewarm';

// Memo barrier: navigator re-renders (route pushes, tab-bar option churn) must
// not cascade into the screen body — SettingsScreen takes no props, so it only
// re-renders when its own internal state or store subscriptions change.
const MemoSettingsScreen = memo(SettingsScreen);

// Export the default route component required by Expo Router for the `/settings` tab.
export default function SettingsRoute() {
  // Defer mounting Settings until first focus and evict after 60s idle blur on memory-conserving devices.
  return (
    <LazyTabGate tabName="settings" evictAfterBlurMs={60_000}>
      <MemoSettingsScreen />
    </LazyTabGate>
  );
}
