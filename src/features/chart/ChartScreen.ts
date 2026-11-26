// =============================================================================
// FILE: ChartScreen.ts
//
// Entry point for the Chart screen (the tab that shows the price chart of one symbol). The app has
// two different chart screens: one for the web build and one for phones (Android / iOS). This
// small file picks the right one when the app starts and exports it under one name, so the rest of
// the app can simply import "ChartScreen".
// - ChartScreen.web.tsx is used in a browser.
// - ChartScreen.native.tsx is used on the phone.
// =============================================================================

/**
 * Chart Feature: Platform Router
 * 
 * Conditionally exports the appropriate ChartScreen implementation based on 
 * the compilation platform (web vs. native) to handle Skia/HTML5 canvas differences.
 */

// Imports. Platform tells us if the app runs on the web or on a phone.
import { createElement, type ComponentType } from 'react';
import { Platform } from 'react-native';

// Load only the file for the current platform lazily on first render so Expo
// Router cold startup does not synchronously evaluate the full Chart module
// graph before the initial Quotes tab paints and lifts the boot logo.
let cachedChartScreen: ComponentType | null = null;

function loadChartScreen(): ComponentType {
  if (!cachedChartScreen) {
    const chartModule =
      Platform.OS === 'web'
        ? require('./ChartScreen.web')
        : require('./ChartScreen.native');
    cachedChartScreen = chartModule.ChartScreen as ComponentType;
  }
  return cachedChartScreen;
}

/**
 * Warms the platform ChartScreen module (and on native, the cached Chart WebView
 * HTML bundle) during post-paint idle time so tapping the Chart tab — especially
 * under lazy iOS 26 NativeTabs — incurs zero synchronous require/bundle stalls.
 */
export function preloadChartScreenModule(): void {
  try {
    loadChartScreen();
    if (Platform.OS !== 'web') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const nativeMod = require('./ChartScreen.native') as {
        preloadChartWebViewPayload?: () => void;
      };
      nativeMod.preloadChartWebViewPayload?.();
    }
  } catch {
    // Non-critical warm-up; first render still loads synchronously if needed.
  }
}

/**
 * The Chart screen component for the current platform. Other files import this and do not need to
 * know which version they get.
 */
export const ChartScreen: ComponentType = function LazyChartScreen() {
  return createElement(loadChartScreen());
};
