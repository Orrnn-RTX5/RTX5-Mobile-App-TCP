// =============================================================================
// FILE: startupWarmup.ts
//
// WHAT IT DOES
// Starts two slow jobs as EARLY as possible when the app opens, so they are
// already finished when the first screen needs them:
//   1. download the broker list (the directory)
//   2. load the icon fonts
// The boot entry runs this file before the rest of the app's code is loaded.
// It only READS data; it never logs anyone in.
//
// NOTE: the order of the first two imports matters (see below), and a test
// checks that order. The long comment just below explains the reasons.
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
// These two imports must stay first, in this order: the touch-gesture
// library, then the console that hides private data in logs. No other app
// code may print anything before that console is installed.
import 'react-native-gesture-handler';
import '../utils/installRuntimeConsole';
// The two icon sets used by the app.
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
// Loads fonts.
import { loadAsync } from 'expo-font';
// Downloads the broker list into the cache.
import { prefetchBrokerServers } from '../query/broker';

// All icon fonts in one list (the first screen waits for these).
/** Icon fonts RootLayout gates the first screen on. */
export const STARTUP_ICON_FONTS = {
  ...Ionicons.font,
  ...MaterialIcons.font,
};

// Makes sure the warm-up runs only once.
let startupWarmupStarted = false;

// Start the warm-up. Only the first call does anything.
export function startStartupWarmup(): void {
  // Already started: do nothing. Otherwise mark it as started.
  if (startupWarmupStarted) return;
  startupWarmupStarted = true;
  // QueryClient owns deduplication: RootLayout's own mount prefetch joins this
  // request or reuses its fresh result, and session restore reads the same
  // response through the directory read cache.
  // Start downloading the broker list. Errors are ignored here, because the
  // normal start-up code asks for the list again anyway.
  void prefetchBrokerServers().catch(() => undefined);
  // useFonts() reports ready on its first render once these are registered.
  // Start loading the fonts. Errors are ignored here too.
  void loadAsync(STARTUP_ICON_FONTS).catch(() => undefined);
}
