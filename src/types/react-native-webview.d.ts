// ============================================================================
// FILE: src/types/react-native-webview.d.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides the TypeScript module declaration for `'react-native-webview'`,
//   mapped via `"paths"` in `tsconfig.json`:
//     `"react-native-webview": ["./src/types/react-native-webview.d.ts"]`
//
//   Why this file is needed:
//     `tsconfig.json` enables `"customConditions": ["react-native", ...]`.
//     In `react-native-webview@14.0.1`, `package.json` defines
//     `"react-native": "src/index.ts"`, which imports `./WebView`. Because
//     `src/WebView` is split into platform-specific files (`WebView.android.tsx`,
//     `WebView.ios.tsx`, `WebView.windows.tsx`) without a bare `src/WebView.ts`,
//     TypeScript cannot resolve `src/index.ts` directly. Pointing
//     `"react-native-webview"` to this `.d.ts` shim resolves the official
//     compiled types from `node_modules/react-native-webview/lib/WebViewTypes`
//     cleanly.
//
// WHAT THIS FILE DOES IN THE UI:
//   - Types the `<WebView />` component used in `src/features/chart/ChartScreen.native.tsx`
//     (full-screen interactive trading chart) and `src/features/chart/preview/LiveChartPreview.native.tsx`
//     (live mini chart preview inside the Quote Details / Trade sheet) to host
//     the embedded TradingView Lightweight Charts HTML/JS canvas.
//   - `WebViewProps` types all `<WebView />` JSX props (`source`, `onMessage`,
//     `onLoadEnd`, `onShouldStartLoadWithRequest`, `onRenderProcessGone`,
//     `onContentProcessDidTerminate`, `originWhitelist`, `javaScriptEnabled`, etc.).
//   - `WebViewMessageEvent` types messages sent from the chart WebView back to
//     React Native (`window.ReactNativeWebView.postMessage`), which drive chart
//     readiness (`CHART_READY`, `CHART_DATA_PAINTED`), lazy history pagination,
//     crosshair/touch state, drawing tools, and on-chart TP/SL drag interactions.
//   - The `WebView` class declaration types imperative ref methods — most
//     importantly `injectJavaScript(script)`, which streams live WebSocket ticks,
//     candle arrays, theme palettes, and indicator updates into the chart canvas,
//     and `reload()`, which recovers the chart if the OS web process crashes.
// ============================================================================

// Base React `Component` class that the imperative `<WebView />` component extends.
import { Component } from 'react';
// Platform-specific WebView prop interfaces from the installed `react-native-webview` package.
import {
  // iOS-specific WebView props (WKWebView configuration, bounces, contentMode, process termination handlers, etc.).
  IOSWebViewProps,
  // Android-specific WebView props (hardware acceleration, mixedContentMode, overScrollMode, renderer crash handlers, etc.).
  AndroidWebViewProps,
  // Windows-specific WebView props included by `react-native-webview`'s unified prop type.
  WindowsWebViewProps,
} from '../../node_modules/react-native-webview/lib/WebViewTypes';

// Re-export event and payload types used by WebView callbacks (`onFileDownload`, `onMessage`, `onNavigationStateChange`, `onShouldStartLoadWithRequest`).
export {
  // Payload shape for the iOS `onFileDownload` callback.
  FileDownload,
  // Synthetic event type delivered to `onMessage` when page JS calls `window.ReactNativeWebView.postMessage(string)`.
  WebViewMessageEvent,
  // Navigation state object passed to `onNavigationStateChange`, `onLoadStart`, `onLoadEnd`, and `onShouldStartLoadWithRequest`.
  WebViewNavigation,
} from '../../node_modules/react-native-webview/lib/WebViewTypes';

// Combined cross-platform props type accepted by `<WebView />` across iOS, Android, and Windows.
export type WebViewProps = IOSWebViewProps & AndroidWebViewProps & WindowsWebViewProps;

// Ambient class declaration for the `<WebView />` component and its imperative `ref` methods.
declare class WebView<P = {}> extends Component<WebViewProps & P> {
  // Navigates back one entry in the WebView's internal history stack.
  goBack: () => void;
  // Navigates forward one entry in the WebView's internal history stack.
  goForward: () => void;
  // Reloads the current WebView document (used in `ChartScreen.native.tsx` to recover after a WebView process crash).
  reload: () => void;
  // Aborts loading the current WebView document.
  stopLoading(): void;
  // Evaluates `script` immediately inside the WebView's JavaScript context (used to push live ticks, candles, and chart options at 60fps).
  injectJavaScript: (script: string) => void;
  // Requests input focus for the rendered WebView surface.
  requestFocus: () => void;
  // Dispatches a string `message` event from React Native into the WebView page context.
  postMessage: (message: string) => void;
  // (Android only) Dismisses any active form autocomplete popup inside the WebView.
  clearFormData?: () => void;
  // Clears the WebView resource cache (`includeDiskFiles: true` also purges disk-cached files).
  clearCache: (includeDiskFiles: boolean) => void;
  // (Android only) Clears the WebView's internal back/forward navigation history list.
  clearHistory?: () => void;
}

// Named export (`import { WebView } from 'react-native-webview'`).
export { WebView };
// Default export (`import WebView from 'react-native-webview'`).
export default WebView;

