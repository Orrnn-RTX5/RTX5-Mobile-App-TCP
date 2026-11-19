// =============================================================================
// FILE: rectangle-drawing-tool.ts
//
// The rectangle tool of the simple drawing tools manager (used by the web chart screen). The user
// clicks one corner, moves the pointer (a faint preview box follows), and clicks the other corner.
// A see-through box stays on the chart. The box also shades its price range on the price axis and
// its time range on the time axis, and shows labels with its prices and dates. It is built as
// custom shapes ("primitives") of the Lightweight Charts library. On every frame the chart asks
// each view to update (turn time/price into screen x/y) and then to draw. Pieces in order:
// - RectanglePaneRenderer / RectanglePaneView: the box on the chart;
// - RectangleAxisPaneRenderer / RectangleAxisPaneView and its price / time versions: the shaded
//   strips on the two axes;
// - RectangleAxisView and its time / price versions: the labels on the axes;
// - options and defaults;
// - Rectangle: the finished box; PreviewRectangle: the faint box while drawing;
// - RectangleDrawingTool: listens to clicks and pointer moves and creates the boxes.
// =============================================================================

/**
 * Lightweight-Charts Plugin: Rectangle (Fib/Zone) Primitive
 * 
 * A compound ISeriesPrimitive implementation rendering semi-transparent boundary 
 * zones on the chart. Includes logic for projecting shaded segments onto the 
 * X (Time) and Y (Price) axis scales simultaneously.
 */

// Canvas and chart library types, the "must not be missing" check, the shape base class and the
// sharp-pixel box helper.
import { CanvasRenderingTarget2D } from 'fancy-canvas';
import {
	Coordinate,
	IChartApi,
	isBusinessDay,
	ISeriesApi,
	ISeriesPrimitiveAxisView,
	IPrimitivePaneRenderer,
	IPrimitivePaneView,
	MouseEventParams,
	PrimitivePaneViewZOrder,
	SeriesType,
	Time,
} from 'lightweight-charts';
import { ensureDefined } from './helpers/assertions';
import { PluginBase } from './plugin-base';
import { positionsBox } from './helpers/dimensions/positions';

// Paints the box on the chart: two corner points and a fill color.
class RectanglePaneRenderer implements IPrimitivePaneRenderer {
	_p1: ViewPoint;
	_p2: ViewPoint;
	_fillColor: string;

	constructor(p1: ViewPoint, p2: ViewPoint, fillColor: string) {
		this._p1 = p1;
		this._p2 = p2;
		this._fillColor = fillColor;
	}

	// Paints in device pixels so the edges are sharp.
	draw(target: CanvasRenderingTarget2D) {
		target.useBitmapCoordinateSpace(scope => {
			// A corner is off screen or unknown: draw nothing.
			if (
				this._p1.x === null ||
				this._p1.y === null ||
				this._p2.x === null ||
				this._p2.y === null
			)
				return;

			const ctx = scope.context;

			// Left edge and width, then top edge and height, in whole device pixels.
			const horizontalPositions = positionsBox(
				this._p1.x,
				this._p2.x,
				scope.horizontalPixelRatio
			);

			const verticalPositions = positionsBox(
				this._p1.y,
				this._p2.y,
				scope.verticalPixelRatio
			);

			// Fill the box.
			ctx.fillStyle = this._fillColor;
			ctx.fillRect(
				horizontalPositions.position,
				verticalPositions.position,
				horizontalPositions.length,
				verticalPositions.length
			);
		});
	}
}

// A point in screen layout points; null when it cannot be placed on screen.
interface ViewPoint {
	x: Coordinate | null;
	y: Coordinate | null;
}

// Works out where the box corners are on screen and makes the renderer.
class RectanglePaneView implements IPrimitivePaneView {
	_source: Rectangle;
	_p1: ViewPoint = { x: null, y: null };
	_p2: ViewPoint = { x: null, y: null };

	constructor(source: Rectangle) {
		this._source = source;
	}

	// Turn each corner's price into a height and its time into a left position.
	update() {
		const series = this._source.series;
		const y1 = series.priceToCoordinate(this._source._p1.price);
		const y2 = series.priceToCoordinate(this._source._p2.price);
		const timeScale = this._source.chart.timeScale();
		const x1 = timeScale.timeToCoordinate(this._source._p1.time);
		const x2 = timeScale.timeToCoordinate(this._source._p2.time);
		this._p1 = { x: x1, y: y1 };
		this._p2 = { x: x2, y: y2 };
	}

	// Make a renderer with the current corners and the box fill color.
	renderer() {
		return new RectanglePaneRenderer(
			this._p1,
			this._p2,
			this._source._options.fillColor
		);
	}
}

// Paints a shaded strip on an axis that marks the box's range: on the price axis (vertical) or on
// the time axis (horizontal).
class RectangleAxisPaneRenderer implements IPrimitivePaneRenderer {
	_p1: number | null;
	_p2: number | null;
	_fillColor: string;
	_vertical: boolean = false;

	constructor(
		p1: number | null,
		p2: number | null,
		fillColor: string,
		vertical: boolean
	) {
		this._p1 = p1;
		this._p2 = p2;
		this._fillColor = fillColor;
		this._vertical = vertical;
	}

	draw(target: CanvasRenderingTarget2D) {
		target.useBitmapCoordinateSpace(scope => {
			// An end is off screen: draw nothing.
			if (this._p1 === null || this._p2 === null) return;
			const ctx = scope.context;

			// Half see-through.
			ctx.globalAlpha = 0.5;

			// Start and length of the strip in device pixels.
			const positions = positionsBox(
				this._p1,
				this._p2,
				this._vertical ? scope.verticalPixelRatio : scope.horizontalPixelRatio
			);

			ctx.fillStyle = this._fillColor;

			// Price axis: a strip 15 pixels wide along the price range. Time axis: a strip 15 pixels tall
			// along the time range.
			if (this._vertical) {
				ctx.fillRect(0, positions.position, 15, positions.length);
			} else {
				ctx.fillRect(positions.position, 0, positions.length, 15);
			}
		});
	}
}

// Shared view for both axis strips. Each version says how to find its two screen positions.
abstract class RectangleAxisPaneView implements IPrimitivePaneView {
	_source: Rectangle;
	_p1: number | null = null;
	_p2: number | null = null;
	_vertical: boolean = false;

	constructor(source: Rectangle, vertical: boolean) {
		this._source = source;
		this._vertical = vertical;
	}

	abstract getPoints(): [Coordinate | null, Coordinate | null];

	// Get the two positions from the price or time version.
	update() {
		[this._p1, this._p2] = this.getPoints();
	}

	// Make the strip renderer with the box fill color.
	renderer() {
		return new RectangleAxisPaneRenderer(
			this._p1,
			this._p2,
			this._source._options.fillColor,
			this._vertical
		);
	}

	// Draw the strip under the axis labels.
	zOrder(): PrimitivePaneViewZOrder {
		return 'bottom';
	}
}

// Strip on the price axis: the heights of the two corner prices.
class RectanglePriceAxisPaneView extends RectangleAxisPaneView {
	getPoints(): [Coordinate | null, Coordinate | null] {
		const series = this._source.series;
		const y1 = series.priceToCoordinate(this._source._p1.price);
		const y2 = series.priceToCoordinate(this._source._p2.price);

		return [y1, y2];
	}
}

// Strip on the time axis: the left positions of the two corner times.
class RectangleTimeAxisPaneView extends RectangleAxisPaneView {
	getPoints(): [Coordinate | null, Coordinate | null] {
		const timeScale = this._source.chart.timeScale();
		const x1 = timeScale.timeToCoordinate(this._source._p1.time);
		const x2 = timeScale.timeToCoordinate(this._source._p2.time);

		return [x1, x2];
	}
}

// Shared label on an axis for one corner. The time and price versions say where it sits and what
// it says.
abstract class RectangleAxisView implements ISeriesPrimitiveAxisView {
	_source: Rectangle;
	_p: Point;
	_pos: Coordinate | null = null;
	constructor(source: Rectangle, p: Point) {
		this._source = source;
		this._p = p;
	}
	abstract update(): void;
	abstract text(): string;

	// Where the label sits; -1 (off screen) when unknown.
	coordinate() {
		return this._pos ?? -1;
	}

	// The label and its tick show only when labels are on.
	visible(): boolean {
		return this._source._options.showLabels;
	}

	tickVisible(): boolean {
		return this._source._options.showLabels;
	}

	// Label text color and background color.
	textColor() {
		return this._source._options.labelTextColor;
	}
	backColor() {
		return this._source._options.labelColor;
	}

	// Move the label to a new corner (used while the preview box follows the pointer).
	movePoint(p: Point) {
		this._p = p;
		this.update();
	}
}

// Label on the time axis: the corner's date.
class RectangleTimeAxisView extends RectangleAxisView {
	update() {
		const timeScale = this._source.chart.timeScale();
		this._pos = timeScale.timeToCoordinate(this._p.time);
	}
	text() {
		return this._source._options.timeLabelFormatter(this._p.time);
	}
}

// Label on the price axis: the corner's price.
class RectanglePriceAxisView extends RectangleAxisView {
	update() {
		const series = this._source.series;
		this._pos = series.priceToCoordinate(this._p.price);
	}
	text() {
		return this._source._options.priceLabelFormatter(this._p.price);
	}
}

// A chart point: time and price.
interface Point {
	time: Time;
	price: number;
}

/**
 * Look of the boxes: fill color, preview fill color, label colors, whether labels show, and how
 * prices and times are written in the labels.
 */
export interface RectangleDrawingToolOptions {
	fillColor: string;
	previewFillColor: string;
	labelColor: string;
	labelTextColor: string;
	showLabels: boolean;
	priceLabelFormatter: (price: number) => string;
	timeLabelFormatter: (time: Time) => string;
}

// Defaults: a pink-red box, a fainter preview, labels on, prices with 2 decimals.
const defaultOptions: RectangleDrawingToolOptions = {
	fillColor: 'rgba(200, 50, 100, 0.75)',
	previewFillColor: 'rgba(200, 50, 100, 0.25)',
	labelColor: 'rgba(200, 50, 100, 1)',
	labelTextColor: 'white',
	showLabels: true,
	priceLabelFormatter: (price: number) => price.toFixed(2),

	// Date label: text times are shown as they are; day-only times and second-based times are turned
	// into a local date.
	timeLabelFormatter: (time: Time) => {
		if (typeof time == 'string') return time;
		const date = isBusinessDay(time)
			? new Date(time.year, time.month, time.day)
			: new Date((time as number) * 1000);

		return date.toLocaleDateString();
	},
};

// A finished box: two corners, options, and all its views (box, two time labels, two price labels,
// and the two axis strips).
class Rectangle extends PluginBase {
	_options: RectangleDrawingToolOptions;
	_p1: Point;
	_p2: Point;
	_paneViews: RectanglePaneView[];
	_timeAxisViews: RectangleTimeAxisView[];
	_priceAxisViews: RectanglePriceAxisView[];
	_priceAxisPaneViews: RectanglePriceAxisPaneView[];
	_timeAxisPaneViews: RectangleTimeAxisPaneView[];

	constructor(
		p1: Point,
		p2: Point,
		options: Partial<RectangleDrawingToolOptions> = {}
	) {
		// Store the corners and merge the given options over the defaults.
		super();
		this._p1 = p1;
		this._p2 = p2;
		this._options = {
			...defaultOptions,
			...options,
		};

		// Create the views: the box, one label per corner on each axis, and the axis strips.
		this._paneViews = [new RectanglePaneView(this)];
		this._timeAxisViews = [
			new RectangleTimeAxisView(this, p1),
			new RectangleTimeAxisView(this, p2),
		];

		this._priceAxisViews = [
			new RectanglePriceAxisView(this, p1),
			new RectanglePriceAxisView(this, p2),
		];

		this._priceAxisPaneViews = [new RectanglePriceAxisPaneView(this, true)];
		this._timeAxisPaneViews = [new RectangleTimeAxisPaneView(this, false)];
	}

	// Called by the chart before drawing: refresh every view.
	updateAllViews() {
		this._paneViews.forEach(pw => pw.update());
		this._timeAxisViews.forEach(pw => pw.update());
		this._priceAxisViews.forEach(pw => pw.update());
		this._priceAxisPaneViews.forEach(pw => pw.update());
		this._timeAxisPaneViews.forEach(pw => pw.update());
	}

	// The views the chart asks for: price labels, time labels, the box, and the two axis strips.
	priceAxisViews() {
		return this._priceAxisViews;
	}

	timeAxisViews() {
		return this._timeAxisViews;
	}

	paneViews() {
		return this._paneViews;
	}

	priceAxisPaneViews() {
		return this._priceAxisPaneViews;
	}

	timeAxisPaneViews() {
		return this._timeAxisPaneViews;
	}

	// Change some options and redraw.
	applyOptions(options: Partial<RectangleDrawingToolOptions>) {
		this._options = { ...this._options, ...options };
		this.requestUpdate();
	}
}

// The faint box shown while the user picks the second corner.
class PreviewRectangle extends Rectangle {
	constructor(
		p1: Point,
		p2: Point,
		options: Partial<RectangleDrawingToolOptions> = {}
	) {
		super(p1, p2, options);

		// Use the lighter preview color.
		this._options.fillColor = this._options.previewFillColor;
	}

	// Move the second corner to the pointer: update the box and the second corner's labels, then
	// redraw.
	public updateEndPoint(p: Point) {
		this._p2 = p;
		this._paneViews[0].update();
		this._timeAxisViews[1].movePoint(p);
		this._priceAxisViews[1].movePoint(p);
		this.requestUpdate();
	}
}

/**
 * Lets the user draw rectangles with two clicks.
 */
export class RectangleDrawingTool {
	// The chart and series (empty after remove), the box options, the finished boxes, the preview
	// box, the corners clicked so far, and whether the tool is waiting for clicks.
	private _chart: IChartApi | undefined;
	private _series: ISeriesApi<SeriesType> | undefined;
	private _defaultOptions: Partial<RectangleDrawingToolOptions>;
	private _rectangles: Rectangle[];
	private _previewRectangle: PreviewRectangle | undefined = undefined;
	private _points: Point[] = [];
	private _drawing: boolean = false;

	constructor(
		chart: IChartApi,
		series: ISeriesApi<SeriesType>,
		options: Partial<RectangleDrawingToolOptions> = {}
	) {
		// Remember the chart, then listen to clicks and pointer moves from the start; the handlers
		// ignore events while not drawing.
		this._chart = chart;
		this._series = series;
		this._defaultOptions = options;
		this._rectangles = [];
		this._chart.subscribeClick(this._clickHandler);
		this._chart.subscribeCrosshairMove(this._moveHandler);
	}

	// Fixed handler functions, so the same ones can be removed later.
	private _clickHandler = (param: MouseEventParams) => this._onClick(param);
	private _moveHandler = (param: MouseEventParams) => this._onMouseMove(param);

	// Shuts the tool down: stop drawing, stop listening, take every box and the preview off the
	// chart, and forget the chart.
	remove() {
		this.stopDrawing();
		if (this._chart) {
			this._chart.unsubscribeClick(this._clickHandler);
			this._chart.unsubscribeCrosshairMove(this._moveHandler);
		}

		this._rectangles.forEach(rectangle => {
			this._removeRectangle(rectangle);
		});

		this._rectangles = [];
		this._removePreviewRectangle();
		this._chart = undefined;
		this._series = undefined;
	}

	// Start waiting for the two corner clicks.
	startDrawing(): void {
		this._drawing = true;
		this._points = [];
	}

	// Stop waiting and forget a half-chosen corner.
	stopDrawing(): void {
		this._drawing = false;
		this._points = [];
	}

	// Is the tool waiting for clicks?
	isDrawing(): boolean {
		return this._drawing;
	}

	// A click while drawing: turn its height into a price and add it as a corner.
	private _onClick(param: MouseEventParams) {
		// Ignore clicks while not drawing, off the candles, or after the tool was removed.
		if (!this._drawing || !param.point || !param.time || !this._series) return;
		const price = this._series.coordinateToPrice(param.point.y);

		// The click is outside the price scale: ignore it.
		if (price === null) {
			return;
		}

		this._addPoint({
			time: param.time,
			price,
		});
	}

	// Pointer move while drawing: move the preview box's second corner to the pointer.
	private _onMouseMove(param: MouseEventParams) {
		if (!this._drawing || !param.point || !param.time || !this._series) return;
		const price = this._series.coordinateToPrice(param.point.y);
		if (price === null) {
			return;
		}

		// Only after the first corner was clicked is there a preview to move.
		if (this._previewRectangle) {
			this._previewRectangle.updateEndPoint({
				time: param.time,
				price,
			});
		}
	}

	// Adds a clicked corner.
	private _addPoint(p: Point) {
		this._points.push(p);

		// Second corner: create the finished box, stop drawing and remove the preview.
		if (this._points.length >= 2) {
			this._addNewRectangle(this._points[0], this._points[1]);
			this.stopDrawing();
			this._removePreviewRectangle();
		}

		// First corner: show the preview box starting there.
		if (this._points.length === 1) {
			this._addPreviewRectangle(this._points[0]);
		}
	}

	// Create a finished box with the tool's options and put it on the chart.
	private _addNewRectangle(p1: Point, p2: Point) {
		const rectangle = new Rectangle(p1, p2, { ...this._defaultOptions });
		this._rectangles.push(rectangle);
		ensureDefined(this._series).attachPrimitive(rectangle);
	}

	// Take one box off the chart.
	private _removeRectangle(rectangle: Rectangle) {
		ensureDefined(this._series).detachPrimitive(rectangle);
	}

	// Show a preview box with both corners at the first click.
	private _addPreviewRectangle(p: Point) {
		this._previewRectangle = new PreviewRectangle(p, p, {
			...this._defaultOptions,
		});

		ensureDefined(this._series).attachPrimitive(this._previewRectangle);
	}

	// Take the preview box off the chart, if there is one.
	private _removePreviewRectangle() {
		if (this._previewRectangle) {
			ensureDefined(this._series).detachPrimitive(this._previewRectangle);
			this._previewRectangle = undefined;
		}
	}
}
