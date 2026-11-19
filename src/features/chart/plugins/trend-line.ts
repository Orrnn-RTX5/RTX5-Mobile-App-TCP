// =============================================================================
// FILE: trend-line.ts
//
// A straight line between two chart points, drawn as a custom shape ("primitive") of the
// Lightweight Charts library. It can show the price of each end in a small label. Used by the
// trend line tool of the simple drawing tools manager (the web chart screen). How drawing works in
// this library: the shape gives the chart a "pane view". On every frame the chart calls the view's
// update (turn time/price into screen x/y) and then its renderer's draw (paint on the canvas).
// Pieces in order: the renderer (paints the line and labels), the view (works out screen points),
// the options with their defaults, and the TrendLine shape itself.
// =============================================================================

/**
 * Lightweight-Charts Plugin: Trend-Line Primitive
 * 
 * Implements an interactive point-to-point vector line natively injected into the 
 * canvas rendering cycle. Calculates the exact bitmap coordinate bounds for 
 * hardware-accelerated drawing.
 */

// Canvas drawing types and chart library types.
import { BitmapCoordinatesRenderingScope, CanvasRenderingTarget2D } from 'fancy-canvas';
import {
	AutoscaleInfo,
	Coordinate,
	IChartApi,
	ISeriesApi,
	ISeriesPrimitive,
	IPrimitivePaneRenderer,
	IPrimitivePaneView,
	Logical,
	SeriesOptionsMap,
	SeriesType,
	Time,
} from 'lightweight-charts';

// Paints the line and its two labels.
class TrendLinePaneRenderer implements IPrimitivePaneRenderer {
	// The two screen points, the two label texts and the options.
	_p1: ViewPoint;
	_p2: ViewPoint;
	_text1: string;
	_text2: string;
	_options: TrendLineOptions;

	constructor(p1: ViewPoint, p2: ViewPoint, text1: string, text2: string, options: TrendLineOptions) {
		this._p1 = p1;
		this._p2 = p2;
		this._text1 = text1;
		this._text2 = text2;
		this._options = options;
	}

	// Paints in device pixels (real screen pixels) so the line is sharp.
	draw(target: CanvasRenderingTarget2D) {
		target.useBitmapCoordinateSpace(scope => {
			// An end is off screen or unknown: draw nothing.
			if (
				this._p1.x === null ||
				this._p1.y === null ||
				this._p2.x === null ||
				this._p2.y === null
			)
				return;

			const ctx = scope.context;

			// Turn both points from layout points into device pixels.
			const x1Scaled = Math.round(this._p1.x * scope.horizontalPixelRatio);
			const y1Scaled = Math.round(this._p1.y * scope.verticalPixelRatio);
			const x2Scaled = Math.round(this._p2.x * scope.horizontalPixelRatio);
			const y2Scaled = Math.round(this._p2.y * scope.verticalPixelRatio);

			// Draw the line with the chosen width and color.
			ctx.lineWidth = this._options.width;
			ctx.strokeStyle = this._options.lineColor;
			ctx.beginPath();
			ctx.moveTo(x1Scaled, y1Scaled);
			ctx.lineTo(x2Scaled, y2Scaled);
			ctx.stroke();

			// Labels on: the first price to the left of the first point, the second to the right of the
			// second point.
			if (this._options.showLabels) {
				this._drawTextLabel(scope, this._text1, x1Scaled, y1Scaled, true);
				this._drawTextLabel(scope, this._text2, x2Scaled, y2Scaled, false);
			}
		});
	}

	// Paints one label: a rounded box in the label color with the text inside.
	_drawTextLabel(scope: BitmapCoordinatesRenderingScope, text: string, x: number, y: number, left: boolean) {
		scope.context.font = '24px Arial';
		scope.context.beginPath();

		// A small gap, and how far to move the box left when it must sit left of the point.
		const offset = 5 * scope.horizontalPixelRatio;
		const textWidth = scope.context.measureText(text);
		const leftAdjustment = left ? textWidth.width + offset * 4 : 0;

		// Box behind the text.
		scope.context.fillStyle = this._options.labelBackgroundColor;
		scope.context.roundRect(x + offset - leftAdjustment, y - 24, textWidth.width + offset * 2, 24 + offset, 5);
		scope.context.fill();
		scope.context.beginPath();

		// The text itself.
		scope.context.fillStyle = this._options.labelTextColor;
		scope.context.fillText(text, x + offset * 2 - leftAdjustment, y);
	}
}

// A point in screen layout points; null when it cannot be placed on screen.
interface ViewPoint {
	x: Coordinate | null;
	y: Coordinate | null;
}

// Works out where the two ends are on screen and makes the renderer.
class TrendLinePaneView implements IPrimitivePaneView {
	_source: TrendLine;
	_p1: ViewPoint = { x: null, y: null };
	_p2: ViewPoint = { x: null, y: null };

	constructor(source: TrendLine) {
		this._source = source;
	}

	// Turn each end's price into a height and its time into a left position.
	update() {
		const series = this._source._series;
		const y1 = series.priceToCoordinate(this._source._p1.price);
		const y2 = series.priceToCoordinate(this._source._p2.price);
		const timeScale = this._source._chart.timeScale();
		const x1 = timeScale.timeToCoordinate(this._source._p1.time);
		const x2 = timeScale.timeToCoordinate(this._source._p2.time);
		this._p1 = { x: x1, y: y1 };
		this._p2 = { x: x2, y: y2 };
	}

	// Make a renderer with the current points. The labels show each price with 1 decimal.
	renderer() {
		return new TrendLinePaneRenderer(
			this._p1,
			this._p2,
			'' + this._source._p1.price.toFixed(1),
			'' + this._source._p2.price.toFixed(1),
			this._source._options
		);
	}
}

// A chart point: time and price.
interface Point {
	time: Time;
	price: number;
}

/**
 * Look of the line: color, width, whether labels are shown, and label colors.
 */
export interface TrendLineOptions {
	lineColor: string;
	width: number;
	showLabels: boolean;
	labelBackgroundColor: string;
	labelTextColor: string;
}

// Defaults: a black 6-pixel line with labels on white boxes.
const defaultOptions: TrendLineOptions = {
	lineColor: 'rgb(0, 0, 0)',
	width: 6,
	showLabels: true,
	labelBackgroundColor: 'rgba(255, 255, 255, 0.85)',
	labelTextColor: 'rgb(0, 0, 0)',
};

/**
 * The trend line shape. Attach it to a price series to show it.
 */
export class TrendLine implements ISeriesPrimitive<Time> {
	// The chart and series, both points, the views, the options, and the lowest / highest price of
	// the two points.
	_chart: IChartApi;
	_series: ISeriesApi<keyof SeriesOptionsMap>;
	_p1: Point;
	_p2: Point;
	_paneViews: TrendLinePaneView[];
	_options: TrendLineOptions;
	_minPrice: number;
	_maxPrice: number;

	constructor(
		chart: IChartApi,
		series: ISeriesApi<SeriesType>,
		p1: Point,
		p2: Point,
		options?: Partial<TrendLineOptions>
	) {
		// Store the points, work out the price range, and merge the given options over the defaults.
		this._chart = chart;
		this._series = series;
		this._p1 = p1;
		this._p2 = p2;
		this._minPrice = Math.min(this._p1.price, this._p2.price);
		this._maxPrice = Math.max(this._p1.price, this._p2.price);
		this._options = {
			...defaultOptions,
			...options,
		};

		this._paneViews = [new TrendLinePaneView(this)];
	}

	// Tells the chart's automatic price scale to keep the line's price range visible, but only when
	// the line is inside the visible time range.
	autoscaleInfo(startTimePoint: Logical, endTimePoint: Logical): AutoscaleInfo | null {
		const p1Index = this._pointIndex(this._p1);
		const p2Index = this._pointIndex(this._p2);

		// An end cannot be placed in time: do not affect the price scale.
		if (p1Index === null || p2Index === null) return null;

		// The line is fully outside the visible range: do not affect the price scale.
		if (endTimePoint < p1Index || startTimePoint > p2Index) return null;

		return {
			priceRange: {
				minValue: this._minPrice,
				maxValue: this._maxPrice,
			},
		};
	}

	// Called by the chart before drawing: refresh the screen points.
	updateAllViews() {
		this._paneViews.forEach(pw => pw.update());
	}

	// The views the chart should draw.
	paneViews() {
		return this._paneViews;
	}

	// The bar position (logical index) of a point's time; null when the time is not on the chart.
	_pointIndex(p: Point): number | null {
		const coordinate = this._chart
			.timeScale()
			.timeToCoordinate(p.time);

		if (coordinate === null) return null;
		const index = this._chart.timeScale().coordinateToLogical(coordinate);

		return index;
	}
}
