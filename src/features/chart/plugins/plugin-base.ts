// =============================================================================
// FILE: plugin-base.ts
//
// Base class for custom chart shapes ("primitives") in the Lightweight Charts library. A primitive
// is an object attached to a price series; the library asks it to draw itself on every frame. This
// base class handles the common work:
// - remember the chart and series when the shape is attached, and forget them when it is removed;
// - give the shape a way to ask the chart to redraw (requestUpdate);
// - tell the shape when the series data changes (dataUpdated), if the shape wants to know.
// Used by the rectangle drawing tool.
// =============================================================================

/**
 * Lightweight-Charts Plugin: Object Base Class
 * 
 * Abstract class acting as the foundational template for all Custom Series Primitives.
 * Handles the boilerplate lifecycle of attaching/detaching to the chart API and 
 * broadcasting DataChangedScope sync events.
 */

// Chart library types and the "must not be missing" check.
import {
	DataChangedScope,
	IChartApi,
	ISeriesApi,
	ISeriesPrimitive,
	SeriesAttachedParameter,
	SeriesOptionsMap,
	Time,
} from 'lightweight-charts';
import { ensureDefined } from './helpers/assertions';

/**
 * Shared start for chart shapes. Shapes extend this class and add their own drawing views.
 */
export abstract class PluginBase implements ISeriesPrimitive<Time> {
	// The chart and series this shape is attached to; empty while not attached.
	private _chart: IChartApi | undefined = undefined;
	private _series: ISeriesApi<keyof SeriesOptionsMap> | undefined = undefined;

	// Optional: a shape may add this to hear about data changes in the series.
	protected dataUpdated?(scope: DataChangedScope): void;

	// Asks the chart to redraw. Does nothing while the shape is not attached.
	protected requestUpdate(): void {
		if (this._requestUpdate) this._requestUpdate();
	}

	// The redraw function the chart gives when the shape is attached.
	private _requestUpdate?: () => void;

	// Called by the chart library when the shape is added: remember chart, series and the redraw
	// function, start listening to data changes, and draw once.
	public attached({ chart, series, requestUpdate }: SeriesAttachedParameter<Time>) {
		this._chart = chart;
		this._series = series;
		this._series.subscribeDataChanged(this._fireDataUpdated);
		this._requestUpdate = requestUpdate;
		this.requestUpdate();
	}

	// Called by the chart library when the shape is removed: stop listening and forget everything.
	public detached() {
		this._series?.unsubscribeDataChanged(this._fireDataUpdated);
		this._chart = undefined;
		this._series = undefined;
		this._requestUpdate = undefined;
	}

	// The chart; throws an error if the shape is not attached.
	public get chart(): IChartApi {
		return ensureDefined(this._chart);
	}

	// The series; throws an error if the shape is not attached.
	public get series(): ISeriesApi<keyof SeriesOptionsMap> {
		return ensureDefined(this._series);
	}

	// Passes series data changes on to the shape, when it listens for them.
	private _fireDataUpdated = (scope: DataChangedScope) => {
		if (this.dataUpdated) {
			this.dataUpdated(scope);
		}
	}
}
