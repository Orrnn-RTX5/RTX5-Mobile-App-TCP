// =============================================================================
// FILE: src/services/startupWarmup.ts
//
// WHAT THIS FILE DOES:
//   Starts two read-only startup tasks (`prefetchBrokerServers()` and
//   `loadAsync(STARTUP_ICON_FONTS)`) from the boot entry before the rest of the
//   application module graph is evaluated.
//
// WHAT THIS DOES IN THE UI:
//   - Overlaps broker-directory network fetching and vector icon-font loading
//     with JS bundle evaluation so the first screen renders with icons and the
//     broker list already available instead of keeping the startup logo on
//     screen longer.
// =============================================================================

/**
 * Startup reads the first screen waits on, started before the app's own
 * modules are evaluated.
 *
 * The boot entry paints the logo and then evaluates the whole route tree,
 * which blocks the JS thread far longer than either read below takes. Starting
 * them only once RootLayout had mounted put their full duration AFTER that
 * evaluation instead of underneath it, so the logo stayed up for a network
 * round trip and a font load that could already have been finished.
 *
 * Nothing here is session authority. The directory is the same anonymous read
 * RootLayout issues on mount, and session restore still validates the stored
 * session against it exactly as before; it simply finds the answer waiting.
 *
 * This module is now the first application code the boot entry evaluates, so
 * it opens with the same two side-effect imports, in the same order, that the
 * root layout opens with. The redacting console in particular must be
 * installed before any other application module can log.
 */
// Initialize gesture handler and install the sensitive-data redacting console before any other module loads.
import 'react-native-gesture-handler';
import '../utils/installRuntimeConsole';

// Vector icon pack natively pre-bundled in shipped Play Store (#102) & App Store (#43) binaries.
import Ionicons from '@expo/vector-icons/Ionicons';

// Expo font loader used to pre-register icon font assets.
import { loadAsync } from 'expo-font';

// Broker directory prefetcher that populates the shared query/read cache.
import { prefetchBrokerServers } from '../query/broker';

/**
 * Icon fonts RootLayout gates the first screen on.
 * Only `Ionicons` is required at startup (natively pre-bundled in Play Store #102
 * and App Store #43 so `useFonts` resolves synchronously on Render 1). The
 * candlestick chart icon is rendered via pure vector `<CandlestickChartIcon />`
 * SVG so live Store binaries never stall unpacking `MaterialIcons.ttf` (357 KB).
 */
export const STARTUP_ICON_FONTS = {
  ...Ionicons.font,
};

// Idempotency guard ensuring `startStartupWarmup()` executes only once per process launch.
let startupWarmupStarted = false;

// Starts broker-directory prefetching and icon-font loading in parallel; safe to call multiple times.
export function startStartupWarmup(): void {
  if (startupWarmupStarted) return;
  startupWarmupStarted = true;

  // QueryClient owns deduplication: RootLayout's own mount prefetch joins this
  // request or reuses its fresh result, and session restore reads the same
  // response through the directory read cache.
  void prefetchBrokerServers().catch(() => undefined);

  // useFonts() reports ready on its first render once these are registered.
  void loadAsync(STARTUP_ICON_FONTS).catch(() => undefined);
}
