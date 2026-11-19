// =============================================================================
// FILE: common.ts
//
// A shared type for the chart drawing plugins: a start position and a length, both in real screen
// pixels (device pixels), ready for drawing on the canvas. Used by the position helpers in this
// folder.
// =============================================================================

/**
 * Lightweight-Charts Plugin Helper: Dimension Common
 * 
 * Defines standard interfaces for translating logical layout metrics into 
 * exact physical device pixels for the internal rendering scope.
 */

/**
 * Start position and length in device pixels.
 */
export interface BitmapPositionLength {
	/** coordinate for use with a bitmap rendering scope */
	position: number;

	/** length for use with a bitmap rendering scope */
	length: number;
}
