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
import type { ComponentType } from 'react';
import { Platform } from 'react-native';

// Load only the file for the current platform. "require" here (instead of a normal import) means
// the other platform's file is never loaded, so web-only and phone-only code do not mix.
const chartModule =
  Platform.OS === 'web'
    ? require('./ChartScreen.web')
    : require('./ChartScreen.native');

/**
 * The Chart screen component for the current platform. Other files import this and do not need to
 * know which version they get.
 */
export const ChartScreen = chartModule.ChartScreen as ComponentType;
