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
import 'react-native-gesture-handler';
import '../utils/installRuntimeConsole';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { loadAsync } from 'expo-font';
import { prefetchBrokerServers } from '../query/broker';

/** Icon fonts RootLayout gates the first screen on. */
export const STARTUP_ICON_FONTS = {
  ...Ionicons.font,
  ...MaterialIcons.font,
};

let startupWarmupStarted = false;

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
