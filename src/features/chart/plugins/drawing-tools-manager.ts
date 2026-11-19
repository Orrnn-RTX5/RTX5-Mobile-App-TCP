// =============================================================================
// FILE: drawing-tools-manager.ts
//
// A simple set of drawing tools for the web version of the chart screen. The chart is drawn with
// the Lightweight Charts library. On the web (browser) build, the chart screen creates a
// DrawingToolsManager and calls setActiveTool when the user picks a tool. (The phone app uses the
// much larger drawing engine in the enhanced drawing tools script instead.) Pieces in order:
// - TrendLineDrawingTool: the user clicks two points and a blue line with price labels appears;
// - VertLineDrawingTool: the user clicks once and an orange up-and-down line with a time label
//   appears at that time;
// - DrawingToolsManager: owns one of each tool (plus the rectangle tool from its own file) and
//   makes sure only one tool listens for clicks at a time.
// Each finished shape is a "primitive": an object attached to the price series that the chart
// library asks to draw itself on every frame (see the trend line, vertical line and rectangle
// files).
// =============================================================================

/**
 * Lightweight-Charts Plugin: Drawing Tools Manager
 * 
 * Orchestrates user-driven charting primitives (Trendlines, Rectangles, VertLines) 
 * by safely listening to canvas click events, resolving price coordinates, and 
 * attaching/detaching the chosen plugins on the fly. Guaranteed to maintain 
 * single-active-tool concurrency.
 */

// Chart library types, and the three shape classes this manager can create.
import {
	IChartApi,
	ISeriesApi,
	MouseEventParams,
	SeriesType,
	Time,
} from 'lightweight-charts';
import { TrendLine, TrendLineOptions } from './trend-line';
import { VertLine, VertLineOptions } from './vertical-line';
import { RectangleDrawingTool } from './rectangle-drawing-tool';

// A point on the chart: a time and a price.
interface Point {
	time: Time;
	price: number;
}

// Draws trend lines: after startDrawing, two clicks on the chart make one line.
/**
 * Interactive Trend Line Drawing Tool
 * Click two points on the chart to draw a trend line between them.
 */
export class TrendLineDrawingTool {
	// The chart and its price series, extra line options, the finished lines, the points clicked so
	// far, and whether the tool is waiting for clicks.
	private _chart: IChartApi;
	private _series: ISeriesApi<SeriesType>;
	private _options: Partial<TrendLineOptions>;
	private _trendLines: TrendLine[] = [];
	private _points: Point[] = [];
	private _drawing: boolean = false;

	constructor(
		chart: IChartApi,
		series: ISeriesApi<SeriesType>,
		options: Partial<TrendLineOptions> = {}
	) {
		this._chart = chart;
		this._series = series;
		this._options = options;

		// Listen to every click on the chart from the start; the handler ignores clicks while not
		// drawing.
		this._chart.subscribeClick(this._clickHandler);
	}

	// Handles one click on the chart.
	private _clickHandler = (param: MouseEventParams) => {
		// Ignore the click when the tool is not active, or when it was not on a candle time.
		if (!this._drawing || !param.point || !param.time) return;

		// Turn the click height into a price; give up when it is outside the price scale.
		const price = this._series.coordinateToPrice(param.point.y);
		if (price === null) return;
		this._points.push({ time: param.time, price });

		// Second click: build the line from the two points (blue, 2 wide, with labels unless the options
		// say otherwise), put it on the chart and stop drawing.
		if (this._points.length >= 2) {
			const tl = new TrendLine(
				this._chart,
				this._series,
				this._points[0],
				this._points[1],
				{
					// Default look: blue line 2 pixels wide, labels on blue boxes with white text. Options given
					// to the tool replace these.
					lineColor: '#3B82F6',
					width: 2,
					showLabels: true,
					labelBackgroundColor: 'rgba(59, 130, 246, 0.85)',
					labelTextColor: '#FFFFFF',
					...this._options,
				}
			);

			// Put the line on the chart and remember it, then reset. The tool turns off after one line.
			this._series.attachPrimitive(tl);
			this._trendLines.push(tl);
			this._points = [];
			this._drawing = false;
		}
	};

	// Start waiting for the two clicks, forgetting any half-finished line.
	startDrawing() {
		this._drawing = true;
		this._points = [];
	}

	// Stop waiting for clicks and forget a half-finished line.
	stopDrawing() {
		this._drawing = false;
		this._points = [];
	}

	// Is the tool waiting for clicks?
	isDrawing() {
		return this._drawing;
	}

	// Takes every finished line off the chart. Errors (for example a line already removed) are
	// ignored.
	removeAll() {
		this._trendLines.forEach(tl => {
			try { this._series.detachPrimitive(tl); } catch (e) { }
		});

		this._trendLines = [];
	}

	// Stops listening to clicks and removes all lines. Used when the chart goes away.
	remove() {
		this._chart.unsubscribeClick(this._clickHandler);
		this.removeAll();
	}
}

// Draws vertical lines: after startDrawing, one click places a line at that time.
/**
 * Interactive Vertical Line Drawing Tool
 * Click a point on the chart to place a vertical line at that time.
 */
export class VertLineDrawingTool {
	// The chart and its price series, extra options, the finished lines, and whether the tool is
	// waiting.
	private _chart: IChartApi;
	private _series: ISeriesApi<SeriesType>;
	private _options: Partial<VertLineOptions>;
	private _lines: VertLine[] = [];
	private _drawing: boolean = false;

	constructor(
		chart: IChartApi,
		series: ISeriesApi<SeriesType>,
		options: Partial<VertLineOptions> = {}
	) {
		this._chart = chart;
		this._series = series;
		this._options = options;

		// Listen to every click on the chart; the handler ignores clicks while not drawing.
		this._chart.subscribeClick(this._clickHandler);
	}

	// One click while active: place an orange line at that time with the local clock time as its
	// label, then stop drawing.
	private _clickHandler = (param: MouseEventParams) => {
		// Ignore clicks while not active or not on a candle time.
		if (!this._drawing || !param.time) return;
		const vl = new VertLine(this._chart, this._series, param.time, {
			color: '#F59E0B',
			width: 2,
			showLabel: true,

			// Chart times are in seconds; the label shows that moment as local clock time.
			labelText: new Date((param.time as number) * 1000).toLocaleTimeString(),
			labelBackgroundColor: '#F59E0B',
			labelTextColor: '#FFFFFF',
			...this._options,
		});

		this._series.attachPrimitive(vl);
		this._lines.push(vl);
		this._drawing = false;
	};

	// Start, stop and check waiting for a click.
	startDrawing() {
		this._drawing = true;
	}

	stopDrawing() {
		this._drawing = false;
	}

	isDrawing() {
		return this._drawing;
	}

	// Takes every vertical line off the chart; errors are ignored.
	removeAll() {
		this._lines.forEach(vl => {
			try { this._series.detachPrimitive(vl); } catch (e) { }
		});

		this._lines = [];
	}

	// Stops listening to clicks and removes all lines.
	remove() {
		this._chart.unsubscribeClick(this._clickHandler);
		this.removeAll();
	}
}

// Owns the trend line, rectangle and vertical line tools and switches between them.
/**
 * Drawing Tools Manager
 * Manages all drawing tools and ensures only one is active at a time.
 */
export class DrawingToolsManager {
	// The three tools and the name of the active tool ("crosshair" means no drawing).
	private _trendLineTool: TrendLineDrawingTool;
	private _rectTool: RectangleDrawingTool;
	private _vertLineTool: VertLineDrawingTool;
	private _activeTool: string = 'crosshair';

	// Creates the three tools for this chart. showObjectDescriptions (on unless set to false) turns
	// the price / time labels on or off.
	constructor(
		chart: IChartApi,
		series: ISeriesApi<SeriesType>,
		options: { showObjectDescriptions?: boolean } = {}
	) {
		const showObjectDescriptions = options.showObjectDescriptions ?? true;

		this._trendLineTool = new TrendLineDrawingTool(chart, series, {
			showLabels: showObjectDescriptions,
		});

		// Rectangles are see-through blue, with a fainter preview while the second corner is chosen.
		this._rectTool = new RectangleDrawingTool(chart, series, {
			fillColor: 'rgba(59, 130, 246, 0.25)',
			previewFillColor: 'rgba(59, 130, 246, 0.1)',
			labelColor: '#3B82F6',
			labelTextColor: '#FFFFFF',
			showLabels: showObjectDescriptions,
		});

		this._vertLineTool = new VertLineDrawingTool(chart, series, {
			showLabel: showObjectDescriptions,
		});
	}

	// Picks a tool by its id, as sent by the chart screen.
	setActiveTool(tool: string) {
		// Stop all tools first
		this._trendLineTool.stopDrawing();
		this._rectTool.stopDrawing();
		this._vertLineTool.stopDrawing();
		this._activeTool = tool;

		// Start only the matching tool. Other ids (such as "crosshair") leave all tools off.
		// Start the selected tool
		switch (tool) {
			// Trend line id: draw a line.
			case 'trendline':
				this._trendLineTool.startDrawing();
				break;
			case 'fib': // Rectangle zone for fib-like regions
			case 'brush':
				this._rectTool.startDrawing();
				break;

			// Measure id: on the web it places a vertical line.
			case 'measure':
				this._vertLineTool.startDrawing();
				break;
		}
	}

	// The id of the active tool.
	getActiveTool() {
		return this._activeTool;
	}

	// Clears every drawing from the chart.
	removeAllDrawings() {
		this._trendLineTool.removeAll();
		this._rectTool.remove();
		this._vertLineTool.removeAll();
	}

	// Shuts down all three tools (stop listening and remove their shapes). Used when the chart
	// closes.
	remove() {
		this._trendLineTool.remove();
		this._rectTool.remove();
		this._vertLineTool.remove();
	}
}
