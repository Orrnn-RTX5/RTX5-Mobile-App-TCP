// =============================================================================
// FILE: index.ts
//
// Entry point of the live chart preview. It picks the right version for the platform:
// the web version in a browser, the phone version (a chart inside a WebView) on Android / iPhone.
// Callers that only run on phones (such as the split-screen chart window) import the phone version
// directly instead.
// =============================================================================

// Platform tells which system the app runs on.
import { Platform } from 'react-native';

// Load only the matching file, so the web code is not loaded on phones and the other way round.
const LiveChartPreview = Platform.OS === 'web' 
  ? require('./LiveChartPreview.web').default 
  : require('./LiveChartPreview.native').default;

// The preview component for this platform.
export { LiveChartPreview };
