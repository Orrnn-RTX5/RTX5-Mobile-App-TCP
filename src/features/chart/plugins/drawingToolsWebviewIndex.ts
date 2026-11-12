// =============================================================================
// FILE: drawingToolsWebviewIndex.ts
//
// Entry file for building the simple drawing tools manager into a page script. It puts the
// DrawingToolsManager class on the browser's global window object, so plain page scripts (for
// example inside a WebView, the small built-in browser that shows the chart) can create it without
// imports. No other file in the project imports this file.
// =============================================================================

// The simple drawing tools manager (trend line, rectangle, vertical line).
import { DrawingToolsManager } from './drawing-tools-manager';

// Make the class reachable as a global name in the page.
// Expose globally so the React Native WebView HTML can instantiate it
(window as any).DrawingToolsManager = DrawingToolsManager;
