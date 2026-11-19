// =============================================================================
// FILE: positions.ts
//
// Pixel maths for the chart drawing plugins. Phone screens have several real pixels per layout
// point (the "pixel ratio", for example 3). These helpers turn layout positions into whole device
// pixels, so lines and boxes are drawn sharp instead of blurry.
// - positionsLine: where a line of a given width starts and how wide it is;
// - positionsBox: where a box between two positions starts and how long it is.
// Used by the vertical line and rectangle plugins.
// =============================================================================

/**
 * Lightweight-Charts Plugin Helper: Positions
 * 
 * Mathematical utilities ensuring sharp sub-pixel rendering. Computes crisp 
 * device-pixel boundaries for continuous vector shapes (lines/boxes) to avoid 
 * blurry anti-aliased artifacts on high-DPI (Retina) mobile screens.
 */

// The "start + length in device pixels" type.
import { BitmapPositionLength } from './common';

// Half the line width (rounded down), used to center the line on its position.
function centreOffset(lineBitmapWidth: number): number {
	return Math.floor(lineBitmapWidth * 0.5);
}

/**
 * Returns where a line should start and how wide it is, in device pixels, so it is centered on the
 * given position. The width is in layout points, unless the last flag says it is already in
 * pixels.
 */
export function positionsLine(
	positionMedia: number,
	pixelRatio: number,
	desiredWidthMedia: number = 1,
	widthIsBitmap?: boolean
): BitmapPositionLength {
	// The position in whole device pixels.
	const scaledPosition = Math.round(pixelRatio * positionMedia);

	// The width in whole device pixels.
	const lineBitmapWidth = widthIsBitmap
		? desiredWidthMedia
		: Math.round(desiredWidthMedia * pixelRatio);

	// Move the start left by half the width so the line is centered.
	const offset = centreOffset(lineBitmapWidth);
	const position = scaledPosition - offset;

	return { position, length: lineBitmapWidth };
}

/**
 * Returns where a box between two positions starts and how long it is, in device pixels. The two
 * positions may come in any order. One pixel is added so both edges are included.
 */
export function positionsBox(
	position1Media: number,
	position2Media: number,
	pixelRatio: number
): BitmapPositionLength {
	const scaledPosition1 = Math.round(pixelRatio * position1Media);
	const scaledPosition2 = Math.round(pixelRatio * position2Media);

	return {
		position: Math.min(scaledPosition1, scaledPosition2),
		length: Math.abs(scaledPosition2 - scaledPosition1) + 1,
	};
}
