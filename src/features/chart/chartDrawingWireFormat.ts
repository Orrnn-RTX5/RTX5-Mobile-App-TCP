// =============================================================================
// FILE: src/features/chart/chartDrawingWireFormat.ts
//
// Shared cross-device JSON normalization and serialization for server-synced
// chart drawings (`GET/PUT/DELETE /api/v2/chart-state/drawings` and `/ws/v2`
// channel `drawings.<account_login>`).
//
// Bridges WebTerminal and Mobile drawing schemas so both clients render each
// other's drawings cleanly without dropping tool-specific metadata:
//   - Canonicalizes symbol keys as `UPPER(symbol)` (`normalizeServerDrawingSymbol`).
//   - Maps WebTerminal & TradingView kind/type aliases onto Mobile's canonical
//     `ChartDrawingKind` values while preserving original tool-specific fields
//     inside `meta` and optional keys.
//   - Normalizes 1-point horizontal/vertical lines, coordinate aliases, millisecond
//     timestamps, and flat/nested style properties so neither client drops drawings.
//   - Parses flat, `data`-wrapped, and `409 REVISION_CONFLICT` server envelopes.
//
// Kept 100% free of React Native imports so it is directly Node-testable.
// =============================================================================

import {
  CHART_DRAWING_KINDS,
  type ChartDrawingKind,
  type PersistedChartDrawing,
  type PersistedChartDrawingPoint,
  type PersistedDrawingMetadata,
  type PersistedDrawingStyle,
  type SerializedChartTime,
  sanitizeDrawingMetadataRecord,
  sanitizePersistedChartDrawings,
} from './drawingPersistence';

export type ServerChartDrawingsState = Readonly<{
  symbol: string;
  revision: number;
  drawings: PersistedChartDrawing[];
  drawingsHidden: boolean;
  updatedAt?: number;
}>;

export type ParsedServerChartDrawingsEnvelope = ServerChartDrawingsState & Readonly<{
  hasRevision: boolean;
  hasDrawings: boolean;
  hasDrawingsHidden: boolean;
}>;

export type SerializedServerChartDrawing = Record<string, unknown>;

const CANONICAL_KIND_SET = new Set<string>(CHART_DRAWING_KINDS);

// Maps lowercase alphanumeric/underscore/hyphen aliases from WebTerminal or
// TradingView-style payloads onto Mobile's canonical `ChartDrawingKind`.
const DRAWING_KIND_ALIAS_MAP: Record<string, ChartDrawingKind> = {
  trendline: 'trendline',
  trend_line: 'trendline',
  'trend-line': 'trendline',
  trend: 'trendline',
  line: 'trendline',
  segment: 'trendline',

  arrow: 'arrow',
  arrow_line: 'arrow',
  'arrow-line': 'arrow',
  arrowline: 'arrow',
  arrow_marker: 'arrow',
  marker: 'arrow',

  horizontalline: 'horizontalLine',
  horizontal_line: 'horizontalLine',
  'horizontal-line': 'horizontalLine',
  hline: 'horizontalLine',
  horizontal: 'horizontalLine',
  price_line: 'horizontalLine',

  horizontalray: 'horizontalRay',
  horizontal_ray: 'horizontalRay',
  'horizontal-ray': 'horizontalRay',
  hray: 'horizontalRay',

  verticalline: 'verticalLine',
  vertical_line: 'verticalLine',
  'vertical-line': 'verticalLine',
  vline: 'verticalLine',
  vertical: 'verticalLine',

  ray: 'ray',
  trend_ray: 'ray',
  trendray: 'ray',

  extendedline: 'extendedLine',
  extended_line: 'extendedLine',
  'extended-line': 'extendedLine',
  extended: 'extendedLine',

  fib: 'fib',
  fib_retracement: 'fib',
  'fib-retracement': 'fib',
  fibretracement: 'fib',
  fibonacci: 'fib',
  fibonacci_retracement: 'fib',
  fib_zone: 'fib',
  fibzone: 'fib',

  fibextension: 'fibExtension',
  fib_extension: 'fibExtension',
  'fib-extension': 'fibExtension',
  fib_ext: 'fibExtension',
  fibext: 'fibExtension',
  trend_based_fib_extension: 'fibExtension',

  rectangle: 'rectangle',
  rect: 'rectangle',
  box: 'rectangle',

  ellipse: 'ellipse',
  circle: 'ellipse',
  oval: 'ellipse',

  freehand: 'freehand',
  freehand_brush: 'freehand',
  'freehand-brush': 'freehand',
  path: 'freehand',
  pencil: 'freehand',
  pen: 'freehand',

  brush: 'brush',
  highlight: 'brush',
  highlighter: 'brush',
  highlight_box: 'brush',
  'highlight-box': 'brush',
  highlightbox: 'brush',
  zone: 'brush',

  text: 'text',
  text_note: 'text',
  'text-note': 'text',
  textnote: 'text',
  note: 'text',
  callout: 'text',
  anchored_text: 'text',
  label: 'text',

  textlevel: 'textLevel',
  text_level: 'textLevel',
  'text-level': 'textLevel',
  price_label: 'textLevel',
  pricelabel: 'textLevel',
  price_note: 'textLevel',

  patterns: 'patterns',
  pattern: 'patterns',
  triangle: 'patterns',
  head_and_shoulders: 'patterns',
  abcd: 'patterns',

  parallelchannel: 'parallelChannel',
  parallel_channel: 'parallelChannel',
  'parallel-channel': 'parallelChannel',
  channel: 'parallelChannel',

  prediction: 'prediction',
  long_position: 'prediction',
  'long-position': 'prediction',
  longposition: 'prediction',
  long: 'prediction',

  shortposition: 'shortPosition',
  short_position: 'shortPosition',
  'short-position': 'shortPosition',
  short: 'shortPosition',

  pitchfork: 'pitchfork',
  andrews_pitchfork: 'pitchfork',

  gannfan: 'gannFan',
  gann_fan: 'gannFan',
  'gann-fan': 'gannFan',
  gann: 'gannFan',

  regressionchannel: 'regressionChannel',
  regression_channel: 'regressionChannel',
  'regression-channel': 'regressionChannel',
  regression: 'regressionChannel',

  elliottwave: 'elliottWave',
  elliott_wave: 'elliottWave',
  'elliott-wave': 'elliottWave',
  elliott: 'elliottWave',

  xabcd: 'xabcd',
  xabcd_pattern: 'xabcd',
  harmonic: 'xabcd',

  smiley: 'smiley',
  sticker: 'smiley',
  emoji: 'smiley',

  measure: 'measure',
  ruler: 'measure',
  price_range: 'measure',
  'price-range': 'measure',
  pricerange: 'measure',
  date_range: 'measure',
  date_price_range: 'measure',
  scale: 'measure',
};

// Keys already mapped directly onto canonical `PersistedChartDrawing` fields or
// consumed during normalization; any other top-level key from WebTerminal is
// preserved inside `meta` so re-saving from Mobile never loses foreign fields.
const KNOWN_DRAWING_TOP_LEVEL_KEYS = new Set<string>([
  'id',
  'kind',
  'type',
  'tool',
  'toolType',
  'shape',
  'symbol',
  'timeframe',
  'paneId',
  'pane_id',
  'chartWindowPaneId',
  'label',
  'name',
  'title',
  'hidden',
  'visible',
  'isHidden',
  'points',
  'p1',
  'p2',
  'start',
  'end',
  'startPoint',
  'endPoint',
  'anchor1',
  'anchor2',
  'price',
  'value',
  'time',
  'timestamp',
  'text',
  'content',
  'caption',
  'style',
  'color',
  'lineColor',
  'line_color',
  'lineWidth',
  'line_width',
  'width',
  'lineStyle',
  'line_style',
  'fillColor',
  'fill_color',
  'backgroundColor',
  'background_color',
  'textColor',
  'text_color',
  'borderColor',
  'border_color',
  'borderWidth',
  'border_width',
  'borderStyle',
  'border_style',
  'opacity',
  'fillOpacity',
  'fill_opacity',
  'fontSize',
  'font_size',
  'fontFamily',
  'font_family',
  'fontWeight',
  'font_weight',
  'showLabel',
  'show_label',
  'showBorder',
  'show_border',
  'showFill',
  'show_fill',
  'showBackground',
  'show_background',
  'showMidline',
  'show_midline',
  'align',
  'levelLine',
  'labelPosition',
  'labelOffset',
  'showPrice',
  'show_price',
  'showPriceAxisLabel',
  'levelType',
  'followLastPrice',
  'levels',
  'waves',
  'ratios',
  'position',
  'extendMode',
  'extend_mode',
  'zoneType',
  'extendUntil',
  'alertMetadata',
  'meta',
  'reverse',
  'goldenPocket',
  'oteZone',
  'locked',
  'isLocked',
  'selected',
  'hovered',
  'dragging',
  'createdAt',
  'created_at',
  'updatedAt',
  'updated_at',
]);

const SINGLE_POINT_PAD_KINDS = new Set<ChartDrawingKind>([
  'horizontalLine',
  'horizontalRay',
  'verticalLine',
]);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const asNonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const asFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

/**
 * Canonical symbol key for server-side chart drawings (`UPPER(symbol)`).
 */
export function normalizeServerDrawingSymbol(symbol: string | null | undefined): string {
  return String(symbol ?? '').trim().toUpperCase();
}

/**
 * Resolves a raw drawing kind/type string from Mobile or WebTerminal into one
 * of Mobile's canonical `ChartDrawingKind` values, or `null` if unrecognized.
 */
export function normalizeChartDrawingKind(value: unknown): ChartDrawingKind | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (CANONICAL_KIND_SET.has(trimmed)) {
    return trimmed as ChartDrawingKind;
  }
  const lower = trimmed.toLowerCase();
  if (DRAWING_KIND_ALIAS_MAP[lower]) {
    return DRAWING_KIND_ALIAS_MAP[lower];
  }
  const collapsed = lower.replace(/[\s-]+/g, '_');
  if (DRAWING_KIND_ALIAS_MAP[collapsed]) {
    return DRAWING_KIND_ALIAS_MAP[collapsed];
  }
  const compact = lower.replace(/[\s_-]+/g, '');
  return DRAWING_KIND_ALIAS_MAP[compact] ?? null;
}

function normalizeLineStyleAlias(value: unknown): 'solid' | 'dashed' | 'dotted' | undefined {
  if (value === 'solid' || value === 'dashed' || value === 'dotted') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value === 0) return 'solid';
    if (value === 1 || value === 2) return 'dashed';
    if (value === 3 || value === 4) return 'dotted';
    return undefined;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'solid' || normalized === '0') return 'solid';
    if (
      normalized === 'dashed' ||
      normalized === 'dash' ||
      normalized === 'large_dashed' ||
      normalized === 'sparse_dashed' ||
      normalized === '1' ||
      normalized === '2'
    ) {
      return 'dashed';
    }
    if (
      normalized === 'dotted' ||
      normalized === 'dot' ||
      normalized === 'sparse_dotted' ||
      normalized === '3' ||
      normalized === '4'
    ) {
      return 'dotted';
    }
  }
  return undefined;
}

function normalizeSerializedTime(value: unknown): SerializedChartTime | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Normalize Unix millisecond timestamps (>= 1e11) to Lightweight Charts seconds.
    return Math.abs(value) >= 1e11 ? Math.floor(value / 1000) : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    // Pure numeric string -> convert to numeric timestamp (seconds).
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) {
        return Math.abs(numeric) >= 1e11 ? Math.floor(numeric / 1000) : numeric;
      }
    }
    // ISO-8601 timestamp string (e.g. 2026-12-29T10:00:00Z) -> Unix seconds.
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      const ms = Date.parse(trimmed);
      if (Number.isFinite(ms)) {
        return Math.floor(ms / 1000);
      }
    }
    return trimmed;
  }
  const record = asRecord(value);
  if (
    record &&
    Number.isInteger(record.year) &&
    Number.isInteger(record.month) &&
    Number.isInteger(record.day)
  ) {
    return {
      year: record.year as number,
      month: record.month as number,
      day: record.day as number,
    };
  }
  return undefined;
}

function normalizeIncomingPoint(
  rawPoint: unknown,
  kind: ChartDrawingKind,
  fallbackTimeSeconds: number,
): PersistedChartDrawingPoint | null {
  const record = asRecord(rawPoint);
  if (!record) return null;

  let time = normalizeSerializedTime(record.time ?? record.timestamp ?? record.t);
  let price = asFiniteNumber(record.price ?? record.value ?? record.p ?? record.level);

  if (kind === 'horizontalLine' && time === undefined && price !== undefined) {
    time = fallbackTimeSeconds;
  }
  if (kind === 'verticalLine' && price === undefined && time !== undefined) {
    price = 0;
  }

  if (time === undefined || price === undefined) {
    return null;
  }

  const timestamp = asFiniteNumber(record.timestamp);
  const dataIndex = asFiniteNumber(record.dataIndex ?? record.barIndex ?? record.index);
  const paneId = asNonEmptyString(record.paneId ?? record.pane_id);

  return {
    time,
    price,
    ...(timestamp !== undefined ? { timestamp } : {}),
    ...(dataIndex !== undefined ? { dataIndex } : {}),
    ...(paneId !== undefined ? { paneId } : {}),
  };
}

function extractIncomingPoints(
  candidate: Record<string, unknown>,
  kind: ChartDrawingKind,
  fallbackTimeSeconds: number,
): PersistedChartDrawingPoint[] {
  const rawPoints: unknown[] = [];

  if (Array.isArray(candidate.points)) {
    rawPoints.push(...candidate.points);
  } else {
    const pairCandidates: Array<[unknown, unknown]> = [
      [candidate.p1, candidate.p2],
      [candidate.start, candidate.end],
      [candidate.startPoint, candidate.endPoint],
      [candidate.anchor1, candidate.anchor2],
    ];
    for (const [first, second] of pairCandidates) {
      if (first !== undefined || second !== undefined) {
        if (first !== undefined) rawPoints.push(first);
        if (second !== undefined) rawPoints.push(second);
        break;
      }
    }
    if (
      rawPoints.length === 0 &&
      (candidate.price !== undefined || candidate.value !== undefined || candidate.time !== undefined || candidate.timestamp !== undefined)
    ) {
      rawPoints.push({
        time: candidate.time ?? candidate.timestamp,
        price: candidate.price ?? candidate.value,
      });
    }
  }

  const points: PersistedChartDrawingPoint[] = [];
  for (const rawPoint of rawPoints) {
    const normalized = normalizeIncomingPoint(rawPoint, kind, fallbackTimeSeconds);
    if (normalized) {
      points.push(normalized);
    }
  }

  // WebTerminal frequently saves horizontalLine / horizontalRay / verticalLine
  // with a single anchor point; Mobile's canvas renderer requires 2 points.
  if (points.length === 1 && SINGLE_POINT_PAD_KINDS.has(kind)) {
    points.push({ ...points[0] });
  }

  return points;
}

function mergeIncomingStyle(candidate: Record<string, unknown>): PersistedDrawingStyle | undefined {
  const rawStyle = asRecord(candidate.style);
  const merged: Record<string, unknown> = rawStyle ? { ...rawStyle } : {};

  const color = asNonEmptyString(
    merged.color ?? merged.lineColor ?? candidate.color ?? candidate.lineColor ?? candidate.line_color,
  );
  if (color) {
    if (!asNonEmptyString(merged.color)) merged.color = color;
    if (!asNonEmptyString(merged.lineColor)) merged.lineColor = color;
  }

  const lineWidth = asFiniteNumber(
    merged.lineWidth ?? merged.width ?? candidate.lineWidth ?? candidate.line_width ?? candidate.width,
  );
  if (lineWidth !== undefined) {
    if (asFiniteNumber(merged.width) === undefined) merged.width = lineWidth;
    if (asFiniteNumber(merged.lineWidth) === undefined) merged.lineWidth = lineWidth;
  }

  const lineStyle = normalizeLineStyleAlias(
    merged.lineStyle ?? candidate.lineStyle ?? candidate.line_style,
  );
  if (lineStyle) {
    merged.lineStyle = lineStyle;
  }

  const borderStyle = normalizeLineStyleAlias(
    merged.borderStyle ?? candidate.borderStyle ?? candidate.border_style,
  );
  if (borderStyle) {
    merged.borderStyle = borderStyle;
  }

  const copyStringAlias = (targetKey: string, ...sources: unknown[]) => {
    if (asNonEmptyString(merged[targetKey])) return;
    for (const src of sources) {
      const val = asNonEmptyString(src);
      if (val) {
        merged[targetKey] = val;
        return;
      }
    }
  };

  const copyNumberAlias = (targetKey: string, ...sources: unknown[]) => {
    if (asFiniteNumber(merged[targetKey]) !== undefined) return;
    for (const src of sources) {
      const val = asFiniteNumber(src);
      if (val !== undefined) {
        merged[targetKey] = val;
        return;
      }
    }
  };

  const copyBoolAlias = (targetKey: string, ...sources: unknown[]) => {
    if (typeof merged[targetKey] === 'boolean') return;
    for (const src of sources) {
      if (typeof src === 'boolean') {
        merged[targetKey] = src;
        return;
      }
    }
  };

  copyStringAlias('fillColor', candidate.fillColor, candidate.fill_color);
  copyStringAlias('backgroundColor', candidate.backgroundColor, candidate.background_color);
  copyStringAlias('textColor', candidate.textColor, candidate.text_color);
  copyStringAlias('borderColor', candidate.borderColor, candidate.border_color);
  copyStringAlias('fontFamily', candidate.fontFamily, candidate.font_family);
  copyStringAlias('align', candidate.align);

  copyNumberAlias('borderWidth', candidate.borderWidth, candidate.border_width);
  copyNumberAlias('opacity', candidate.opacity);
  copyNumberAlias('fillOpacity', candidate.fillOpacity, candidate.fill_opacity);
  copyNumberAlias('fontSize', candidate.fontSize, candidate.font_size);

  if (merged.fontWeight === undefined) {
    const fw = candidate.fontWeight ?? candidate.font_weight;
    if (typeof fw === 'number' || typeof fw === 'string') {
      merged.fontWeight = fw;
    }
  }

  copyBoolAlias('showLabel', candidate.showLabel, candidate.show_label);
  copyBoolAlias('showBorder', candidate.showBorder, candidate.show_border);
  copyBoolAlias('showFill', candidate.showFill, candidate.show_fill);
  copyBoolAlias('showBackground', candidate.showBackground, candidate.show_background);
  copyBoolAlias('showMidline', candidate.showMidline, candidate.show_midline);

  return Object.keys(merged).length > 0 ? (merged as PersistedDrawingStyle) : undefined;
}

function extractForeignMeta(
  candidate: Record<string, unknown>,
  rawKindSource: string | undefined,
  canonicalKind: ChartDrawingKind,
): PersistedDrawingMetadata | undefined {
  const existingMeta = sanitizeDrawingMetadataRecord(candidate.meta);
  const extra: Record<string, unknown> = existingMeta ? { ...existingMeta } : {};

  for (const [key, value] of Object.entries(candidate)) {
    if (KNOWN_DRAWING_TOP_LEVEL_KEYS.has(key) || value === undefined) {
      continue;
    }
    if (!(key in extra)) {
      extra[key] = value;
    }
  }

  if (
    rawKindSource &&
    rawKindSource !== canonicalKind &&
    !('sourceKind' in extra)
  ) {
    extra.sourceKind = rawKindSource;
  }

  return sanitizeDrawingMetadataRecord(extra);
}

/**
 * Normalizes a single drawing record from `rtx5-gateway` (or WebTerminal) into a
 * validated `PersistedChartDrawing`, preserving unknown/tool-specific fields in `meta`.
 */
export function normalizeIncomingChartDrawing(
  raw: unknown,
  index: number,
  fallbackSymbol?: string,
): PersistedChartDrawing | null {
  const candidate = asRecord(raw);
  if (!candidate) return null;

  const rawKindSource = asNonEmptyString(
    candidate.kind ?? candidate.type ?? candidate.tool ?? candidate.toolType ?? candidate.shape,
  );
  const kind = normalizeChartDrawingKind(rawKindSource);
  if (!kind) return null;

  const createdAt = asFiniteNumber(candidate.createdAt ?? candidate.created_at);
  const updatedAt = asFiniteNumber(candidate.updatedAt ?? candidate.updated_at);
  const fallbackTimeSeconds = Math.floor((createdAt ?? updatedAt ?? 0) / 1000);

  const points = extractIncomingPoints(candidate, kind, fallbackTimeSeconds);
  if (points.length === 0) return null;

  const normalizedSymbol = normalizeServerDrawingSymbol(
    asNonEmptyString(candidate.symbol) ?? fallbackSymbol,
  );

  const hidden =
    typeof candidate.hidden === 'boolean'
      ? candidate.hidden
      : typeof candidate.isHidden === 'boolean'
        ? candidate.isHidden
        : candidate.visible === false;

  const locked =
    typeof candidate.locked === 'boolean'
      ? candidate.locked
      : candidate.isLocked === true;

  const label = asNonEmptyString(candidate.label ?? candidate.name ?? candidate.title);
  const text = asNonEmptyString(candidate.text ?? candidate.content ?? candidate.caption);
  const paneId = asNonEmptyString(candidate.paneId ?? candidate.pane_id);
  const extendMode = candidate.extendMode ?? candidate.extend_mode;
  const showPrice =
    typeof candidate.showPrice === 'boolean'
      ? candidate.showPrice
      : typeof candidate.show_price === 'boolean'
        ? candidate.show_price
        : undefined;

  const style = mergeIncomingStyle(candidate);
  let meta = extractForeignMeta(candidate, rawKindSource, kind);

  const normalizedTimeframe = asNonEmptyString(candidate.timeframe);
  if (normalizedSymbol && !normalizedTimeframe && (kind === 'fib' || kind === 'measure')) {
    meta = {
      ...(meta ?? {}),
      __serverAllTimeframes: true,
    };
  }

  const preSanitized: Record<string, unknown> = {
    ...candidate,
    id: asNonEmptyString(candidate.id) ?? `${kind}_${index + 1}`,
    kind,
    type: asNonEmptyString(candidate.type) ?? kind,
    symbol: normalizedSymbol || undefined,
    timeframe: normalizedTimeframe,
    paneId,
    label,
    hidden,
    locked,
    selected: false,
    points,
    text,
    style,
    extendMode,
    showPrice,
    meta,
    createdAt,
    updatedAt,
  };

  const [sanitized] = sanitizePersistedChartDrawings([preSanitized]);
  return sanitized ?? null;
}

/**
 * Normalizes and validates an entire list of drawings received from `rtx5-gateway`.
 */
export function normalizeIncomingChartDrawings(
  rawList: unknown,
  fallbackSymbol?: string,
): PersistedChartDrawing[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const normalized: PersistedChartDrawing[] = [];
  for (let index = 0; index < rawList.length; index += 1) {
    const item = normalizeIncomingChartDrawing(rawList[index], index, fallbackSymbol);
    if (item) {
      normalized.push(item);
    }
  }
  return sanitizePersistedChartDrawings(normalized);
}

/**
 * Serializes a Mobile `PersistedChartDrawing` into the clean shared JSON shape
 * consumed by both WebTerminal and Mobile via `rtx5-gateway`, omitting transient
 * selection state and `undefined` keys while preserving `meta` and style parity.
 */
export function serializeChartDrawingForServer(
  drawing: PersistedChartDrawing,
  fallbackSymbol?: string,
): SerializedServerChartDrawing {
  const symbol = normalizeServerDrawingSymbol(drawing.symbol ?? fallbackSymbol);
  const style = drawing.style ? { ...drawing.style } : undefined;
  if (style) {
    const primaryColor = style.color ?? style.lineColor;
    if (primaryColor) {
      style.color = primaryColor;
      style.lineColor = primaryColor;
    }
    const primaryWidth = style.width ?? style.lineWidth;
    if (typeof primaryWidth === 'number' && Number.isFinite(primaryWidth)) {
      style.width = primaryWidth;
      style.lineWidth = primaryWidth;
    }
  }

  let wireMeta: PersistedDrawingMetadata | undefined;
  if (drawing.meta) {
    const cleanedMeta: PersistedDrawingMetadata = {};
    for (const [metaKey, metaVal] of Object.entries(drawing.meta)) {
      if (!metaKey.startsWith('__')) {
        cleanedMeta[metaKey] = metaVal;
      }
    }
    if (Object.keys(cleanedMeta).length > 0) {
      wireMeta = cleanedMeta;
    }
  }

  const wire: Record<string, unknown> = {
    id: drawing.id,
    kind: drawing.kind,
    type: drawing.type ?? drawing.kind,
    symbol: symbol || undefined,
    timeframe: drawing.timeframe,
    paneId: drawing.paneId,
    chartWindowPaneId: drawing.chartWindowPaneId,
    label: drawing.label,
    hidden: Boolean(drawing.hidden),
    visible: !drawing.hidden,
    locked: Boolean(drawing.locked),
    points: drawing.points.map((point) => {
      const serializedPoint: Record<string, unknown> = {
        time: point.time,
        price: point.price,
      };
      if (point.timestamp !== undefined) serializedPoint.timestamp = point.timestamp;
      if (point.dataIndex !== undefined) serializedPoint.dataIndex = point.dataIndex;
      if (point.paneId !== undefined) serializedPoint.paneId = point.paneId;
      return serializedPoint;
    }),
    text: drawing.text,
    style,
    levelLine: drawing.levelLine,
    labelPosition: drawing.labelPosition,
    labelOffset: drawing.labelOffset,
    showPrice: drawing.showPrice,
    showPriceAxisLabel: drawing.showPriceAxisLabel,
    levelType: drawing.levelType,
    followLastPrice: drawing.followLastPrice,
    levels: drawing.levels,
    waves: drawing.waves,
    ratios: drawing.ratios,
    position: drawing.position,
    extendMode: drawing.extendMode,
    zoneType: drawing.zoneType,
    extendUntil: drawing.extendUntil,
    alertMetadata: drawing.alertMetadata,
    meta: wireMeta,
    reverse: drawing.reverse || undefined,
    goldenPocket: drawing.goldenPocket,
    oteZone: drawing.oteZone,
    createdAt: drawing.createdAt,
    updatedAt: drawing.updatedAt,
  };

  const compact: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(wire)) {
    if (value !== undefined) {
      compact[key] = value;
    }
  }
  return compact;
}

/**
 * Serializes a list of Mobile drawings into the shared server wire array.
 */
export function serializeChartDrawingsForServer(
  drawings: readonly PersistedChartDrawing[],
  fallbackSymbol?: string,
): SerializedServerChartDrawing[] {
  return sanitizePersistedChartDrawings(drawings).map((drawing) =>
    serializeChartDrawingForServer(drawing, fallbackSymbol),
  );
}

/**
 * Extracts the deepest payload container carrying `revision` / `drawings` / `drawings_hidden`
 * across flat, `data`-wrapped, and `409 REVISION_CONFLICT` (`latest` / `current` / `error`) envelopes.
 */
function unwrapServerDrawingsContainer(payload: unknown): Record<string, unknown> {
  const outer = asRecord(payload);
  if (!outer) return {};

  const candidates = [
    asRecord(outer.latest),
    asRecord(outer.current),
    asRecord(outer.state),
    asRecord(asRecord(outer.data)?.latest),
    asRecord(asRecord(outer.data)?.current),
    asRecord(asRecord(outer.data)?.state),
    asRecord(outer.data),
    asRecord(asRecord(outer.error)?.latest),
    asRecord(asRecord(outer.error)?.current),
    asRecord(outer.error),
    outer,
  ].filter((record): record is Record<string, unknown> => Boolean(record));

  for (const container of candidates) {
    if (
      container.revision !== undefined ||
      container.current_revision !== undefined ||
      container.latest_revision !== undefined ||
      container.currentRevision !== undefined ||
      container.latestRevision !== undefined ||
      Array.isArray(container.drawings) ||
      container.drawings_hidden !== undefined ||
      container.drawingsHidden !== undefined
    ) {
      return container;
    }
  }

  return outer;
}

/**
 * Parses a gateway REST or conflict response into a canonical `ServerChartDrawingsState`.
 */
export function parseServerChartDrawingsEnvelope(
  payload: unknown,
  fallbackSymbol?: string,
): ParsedServerChartDrawingsEnvelope {
  const outer = asRecord(payload) ?? {};
  const container = unwrapServerDrawingsContainer(payload);

  const symbol = normalizeServerDrawingSymbol(
    asNonEmptyString(container.symbol ?? outer.symbol) ?? fallbackSymbol,
  );

  const rawRevision = asFiniteNumber(
    container.revision ??
      container.current_revision ??
      container.latest_revision ??
      container.currentRevision ??
      container.latestRevision ??
      outer.revision ??
      outer.current_revision ??
      outer.latest_revision,
  );
  const hasRevision = rawRevision !== undefined && rawRevision >= 0;
  const revision = hasRevision ? Math.floor(rawRevision) : 0;

  const rawHidden =
    container.drawings_hidden ??
    container.drawingsHidden ??
    outer.drawings_hidden ??
    outer.drawingsHidden;
  const hasDrawingsHidden = typeof rawHidden === 'boolean';
  const drawingsHidden = rawHidden === true;

  const hasDrawings = Array.isArray(container.drawings) || Array.isArray(outer.drawings);
  const rawDrawings = Array.isArray(container.drawings)
    ? container.drawings
    : Array.isArray(outer.drawings)
      ? outer.drawings
      : [];
  const drawings = normalizeIncomingChartDrawings(rawDrawings, symbol);

  const updatedAt = asFiniteNumber(
    container.updated_at ?? container.updatedAt ?? outer.updated_at ?? outer.updatedAt,
  );

  return Object.freeze({
    symbol,
    revision,
    drawings,
    drawingsHidden,
    hasRevision,
    hasDrawings,
    hasDrawingsHidden,
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  });
}

/**
 * Returns `true` when an HTTP response represents optimistic-concurrency `409 REVISION_CONFLICT`.
 */
export function isRevisionConflictPayload(status: number, payload: unknown): boolean {
  if (status === 409) return true;
  const outer = asRecord(payload);
  if (!outer) return false;
  const data = asRecord(outer.data);
  const errObj = asRecord(outer.error);
  const codes = [
    outer.code,
    outer.error,
    data?.code,
    data?.error,
    errObj?.code,
    errObj?.type,
  ];
  return codes.some(
    (code) => typeof code === 'string' && code.trim().toUpperCase() === 'REVISION_CONFLICT',
  );
}
