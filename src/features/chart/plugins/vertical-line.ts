// =============================================================================
// FILE: vertical-line.ts
//
// An up-and-down line at one time on the chart, drawn as a custom shape ("primitive") of the
// Lightweight Charts library. It can also show a label on the time axis at the bottom. Used by the
// vertical line tool of the simple drawing tools manager (the web chart screen). Pieces in order:
// the renderer (paints the line), the pane view (finds the screen position), the time axis view
// (the label on the time axis), the options with their defaults, and the VertLine shape itself.
// =============================================================================

/**
 * Lightweight-Charts Plugin: Vertical Line Primitive
 * 
 * Renders a fixed absolute-time Y-Axis marker spanning across all price levels.
 * Often used to demark specific historical news events, session boundaries, 
 * or trade execution timestamps.
 */

// Canvas and chart library types, and the helper that turns positions into sharp pixel lines.
import { CanvasRenderingTarget2D } from 'fancy-canvas';
import {
	Coordinate,
	IChartApi,
	ISeriesApi,
	ISeriesPrimitive,
	ISeriesPrimitiveAxisView,
	IPrimitivePaneRenderer,
	IPrimitivePaneView,
	SeriesOptionsMap,
	SeriesType,
	Time,
} from 'lightweight-charts';
import { positionsLine } from './helpers/dimensions/positions';

// Paints the line as a thin filled box over the full chart height.
class VertLinePaneRenderer implements IPrimitivePaneRenderer {
	_x: Coordinate | null = null;
	_options: VertLineOptions;
	constructor(x: Coordinate | null, options: VertLineOptions) {
		this._x = x;
		this._options = options;
	}
	draw(target: CanvasRenderingTarget2D) {
		target.useBitmapCoordinateSpace(scope => {
			// The time is not on screen: draw nothing.
			if (this._x === null) return;
			const ctx = scope.context;

			// Work out the line's start and width in whole device pixels so it is sharp.
			const position = positionsLine(
				this._x,
				scope.horizontalPixelRatio,
				this._options.width
			);

			// Fill a thin box from the top to the bottom of the chart area.
			ctx.fillStyle = this._options.color;
			ctx.fillRect(
				position.position,
				0,
				position.length,
				scope.bitmapSize.height
			);
		});
	}
}

// Finds the line's left position on screen and makes the renderer.
class VertLinePaneView implements IPrimitivePaneView {
	_source: VertLine;
	_x: Coordinate | null = null;
	_options: VertLineOptions;

	constructor(source: VertLine, options: VertLineOptions) {
		this._source = source;
		this._options = options;
	}

	// Turn the line's time into a screen position.
	update() {
		const timeScale = this._source._chart.timeScale();
		this._x = timeScale.timeToCoordinate(this._source._time);
	}
	renderer() {
		return new VertLinePaneRenderer(this._x, this._options);
	}
}

// The label shown on the time axis under the line.
class VertLineTimeAxisView implements ISeriesPrimitiveAxisView {
	_source: VertLine;
	_x: Coordinate | null = null;
	_options: VertLineOptions;

	constructor(source: VertLine, options: VertLineOptions) {
		this._source = source;
		this._options = options;
	}

	// Turn the line's time into a screen position for the label.
	update() {
		const timeScale = this._source._chart.timeScale();
		this._x = timeScale.timeToCoordinate(this._source._time);
	}

	// The label and its small tick show only when the options say so.
	visible() {
		return this._options.showLabel;
	}
	tickVisible() {
		return this._options.showLabel;
	}

	// Where the label sits (0 when the time is not on screen), its text and its colors.
	coordinate() {
		return this._x ?? 0;
	}
	text() {
		return this._options.labelText;
	}
	textColor() {
		return this._options.labelTextColor;
	}
	backColor() {
		return this._options.labelBackgroundColor;
	}
}

/**
 * Look of the line: color, label text, width, label colors and whether the label is shown.
 */
export interface VertLineOptions {
	color: string;
	labelText: string;
	width: number;
	labelBackgroundColor: string;
	labelTextColor: string;
	showLabel: boolean;
}

// Defaults: a green line 3 points wide, label hidden.
const defaultOptions: VertLineOptions = {
	color: 'green',
	labelText: '',
	width: 3,
	labelBackgroundColor: 'green',
	labelTextColor: 'white',
	showLabel: false,
};

/**
 * The vertical line shape. Attach it to a price series to show it.
 */
export class VertLine implements ISeriesPrimitive<Time> {
	_chart: IChartApi;
	_series: ISeriesApi<keyof SeriesOptionsMap>;
	_time: Time;
	_paneViews: VertLinePaneView[];
	_timeAxisViews: VertLineTimeAxisView[];

	constructor(
		chart: IChartApi,
		series: ISeriesApi<SeriesType>,
		time: Time,
		options?: Partial<VertLineOptions>
	) {
		// Merge the given options over the defaults, store the time, and make the line view and the time
		// axis label view.
		const vertLineOptions: VertLineOptions = {
			...defaultOptions,
			...options,
		};

		this._chart = chart;
		this._series = series;
		this._time = time;
		this._paneViews = [new VertLinePaneView(this, vertLineOptions)];
		this._timeAxisViews = [new VertLineTimeAxisView(this, vertLineOptions)];
	}

	// Called by the chart before drawing: refresh both views.
	updateAllViews() {
		this._paneViews.forEach(pw => pw.update());
		this._timeAxisViews.forEach(tw => tw.update());
	}

	// The views the chart should draw: the label on the time axis and the line on the chart.
	timeAxisViews() {
		return this._timeAxisViews;
	}
	paneViews() {
		return this._paneViews;
	}
}
