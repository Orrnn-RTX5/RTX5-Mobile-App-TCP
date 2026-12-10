// =============================================================================
// FILE: app/settings/memory-performance.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for the "/settings/memory-performance" route.
// When opened, it displays the Memory & Performance diagnostics screen showing
// real-time device RAM, Hermes JS engine metrics, chart WebView telemetry, and
// memory optimization controls.
//
// Why it is structured this way:
// Expo Router maps files inside "app/" directly to URLs. Keeping this route
// file tiny and delegating all UI and logic to MemoryPerformanceScreen in
// "src/features/settings/MemoryPerformanceScreen" lets both direct route
// navigation ("/settings/memory-performance") and the settings screen share
// the exact same implementation without duplicating code.
// =============================================================================

// Import the main MemoryPerformanceScreen component from the settings features folder.
import { MemoryPerformanceScreen } from '../../src/features/settings/MemoryPerformanceScreen';

// Default route component rendered by Expo Router when navigating to "/settings/memory-performance".
export default function MemoryPerformanceRoute() {
  // Render and return the shared MemoryPerformanceScreen UI.
  return <MemoryPerformanceScreen />;
}