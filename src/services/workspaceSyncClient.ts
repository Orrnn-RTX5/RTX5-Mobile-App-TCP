/**
 * Tenant-scoped `(brokerId, accountLogin)` Workspace Sync Client for RTX5 Mobile.
 *
 * Syncs custom scripts (`.rx5`), chart indicator instances (`chart_indicator_instances`),
 * and real-time `0x3A` `EventKind = 8` workspace deltas/tombstones with the local
 * or configured gateway `/api/v2/workspace/*` endpoints while enforcing Mobile's
 * 2,500-bar indicator memory budget and `< 2_000_000` char WebView bridge cap.
 */

export const DEFAULT_LOCAL_WORKSPACE_ORIGIN = 'http://127.0.0.1:18404';
export const DEFAULT_WORKSPACE_API_BASE_URL = `${DEFAULT_LOCAL_WORKSPACE_ORIGIN}/api/v2`;
export const WORKSPACE_EVENT_KIND = 8;

export const MAX_MOBILE_INDICATOR_BARS = 2500;
export const MAX_CHART_BRIDGE_MESSAGE_CHARS = 2_000_000;
export const MAX_MOBILE_DRAWING_PRIMITIVES = 50;

const DEFAULT_CHANGES_LIMIT = 500;
const RX5_SHA256_RE = /^[a-f0-9]{64}$/;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type WorkspaceScopeMode = 'symbol_all_tf' | 'symbol_tf';
export type WorkspaceEntityType = 'script' | 'indicator' | 'algo' | 'drawing';
export type WorkspaceDeltaOp = 'upsert' | 'delete' | 'status';

export interface WorkspaceTenant {
  readonly brokerId: string;
  readonly accountLogin: number;
  readonly baseUrl?: string;
  readonly accessToken?: string | null;
}

export interface WorkspaceScript {
  readonly rev?: number;
  readonly script_id: string;
  readonly broker_id: string;
  readonly account_login: number;
  readonly name: string;
  readonly mode: 'indicator' | 'strategy' | 'algo' | string;
  readonly source_orrnn?: string;
  readonly rx5_sha256: string;
  readonly rx5_size: number;
  readonly manifest_cbor_base64?: string;
  readonly version: number;
  readonly entity_rev: number;
  readonly deleted_at?: string | null;
  readonly updated_at: string;
}

export interface WorkspaceIndicator {
  readonly rev?: number;
  readonly instance_id: string;
  readonly broker_id: string;
  readonly account_login: number;
  readonly symbol: string;
  readonly timeframe: string;
  readonly scope_mode: WorkspaceScopeMode;
  readonly script_id?: string | null;
  readonly builtin_id?: string | null;
  readonly pane_id: string;
  readonly inputs_json: Record<string, unknown>;
  readonly style_json: Record<string, unknown>;
  readonly visible: boolean;
  readonly z_order: number;
  readonly entity_rev: number;
  readonly deleted_at?: string | null;
  readonly updated_by_client?: string;
  readonly updated_at: string;
}

export interface WorkspaceAlgoBot {
  readonly rev?: number;
  readonly bot_id: string;
  readonly broker_id: string;
  readonly account_login: number;
  readonly script_id: string;
  readonly rx5_sha256: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly inputs_json: Record<string, unknown>;
  readonly risk_limits_json: Record<string, unknown>;
  readonly status: string;
  readonly magic_number: number;
  readonly entity_rev: number;
  readonly deleted_at?: string | null;
  readonly updated_at: string;
}

export interface WorkspaceSyncDelta {
  readonly kind?: string;
  readonly broker_id: string;
  readonly account_login: number;
  readonly rev: number;
  readonly entity_type: WorkspaceEntityType;
  readonly entity_id: string;
  readonly op: WorkspaceDeltaOp;
  readonly entity_rev?: number;
  readonly payload?: unknown;
  readonly origin_client_id?: string;
  readonly deleted_at?: string | null;
  readonly created_at?: string;
}

export interface WorkspaceInvalidationStub {
  readonly kind: 'workspace_invalidation';
  readonly rev: number;
  readonly entity_type?: WorkspaceEntityType;
  readonly entity_id?: string;
  readonly broker_id?: string;
  readonly account_login?: number;
}

export interface WorkspaceSnapshotResponse {
  readonly broker_id: string;
  readonly account_login: number;
  readonly rev: number;
  readonly retention_days?: number;
  readonly scripts: WorkspaceScript[];
  readonly indicators: WorkspaceIndicator[];
  readonly algos: WorkspaceAlgoBot[];
  readonly drawings: unknown[];
}

export interface WorkspaceChangesResponse {
  readonly broker_id: string;
  readonly account_login: number;
  readonly since_rev: number;
  readonly current_rev: number;
  readonly rev: number;
  readonly next_since_rev: number;
  readonly has_more: boolean;
  readonly retention_days?: number;
  readonly changes: WorkspaceSyncDelta[];
}

export interface WorkspaceDeleteResponse {
  readonly rev: number;
  readonly entity_type: WorkspaceEntityType;
  readonly entity_id: string;
  readonly script_id?: string;
  readonly instance_id?: string;
  readonly bot_id?: string;
  readonly entity_rev: number;
  readonly status: string;
  readonly deleted_at: string;
}

export interface UpsertWorkspaceIndicatorInput {
  readonly instanceId?: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly scopeMode?: WorkspaceScopeMode;
  readonly scriptId?: string | null;
  readonly builtinId?: string | null;
  readonly paneId?: string;
  readonly inputsJson?: Record<string, unknown>;
  readonly styleJson?: Record<string, unknown>;
  readonly visible?: boolean;
  readonly zOrder?: number;
  readonly baseEntityRev?: number;
}

export interface WorkspaceTombstone {
  readonly entityType: WorkspaceEntityType;
  readonly entityId: string;
  readonly deletedAtRev: number;
  readonly entityRev: number;
  readonly deletedAt: string;
}

export interface WorkspaceBinaryEventEnvelope {
  readonly eventKind: number;
  readonly brokerId?: string;
  readonly accountLogin?: number;
  readonly payloadJson?: string;
  readonly payload?: WorkspaceSyncDelta | WorkspaceInvalidationStub;
  readonly rawBytes?: Uint8Array | ArrayBuffer;
}

export type WorkspaceFetchFn = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<Response>;

export interface WorkspaceStorageAdapter {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
}

export interface WorkspaceSyncClientOptions {
  readonly fetchFn?: WorkspaceFetchFn;
  readonly baseUrl?: string;
  readonly originClientId?: string;
  readonly storage?: WorkspaceStorageAdapter;
  readonly tokenProvider?: () => string | null | undefined;
}

export interface TenantSyncStateSnapshot {
  readonly tenantKey: string;
  readonly brokerId: string;
  readonly accountLogin: number;
  readonly lastRev: number;
  readonly scripts: readonly WorkspaceScript[];
  readonly indicators: readonly WorkspaceIndicator[];
  readonly algos: readonly WorkspaceAlgoBot[];
  readonly tombstones: Readonly<Record<string, WorkspaceTombstone>>;
}

export type WorkspaceSyncListener = (snapshot: TenantSyncStateSnapshot) => void;

export interface MobileIndicatorPlotPoint {
  readonly time: number | string;
  readonly value: number;
  readonly color?: string;
}

export interface MobileIndicatorPlotSeriesInput {
  readonly plotId: string;
  readonly title?: string;
  readonly style?: 'line' | 'stepline' | 'histogram' | 'columns' | 'area' | 'circles' | string;
  readonly color?: string;
  readonly lineWidth?: number;
  readonly lineStyle?: number;
  readonly data: readonly MobileIndicatorPlotPoint[];
}

export interface MobileIndicatorHLineInput {
  readonly id?: string;
  readonly price: number;
  readonly color?: string;
  readonly lineWidth?: number;
  readonly lineStyle?: number;
  readonly title?: string;
  readonly axisLabelVisible?: boolean;
}

export interface MobileIndicatorMarkerInput {
  readonly id?: string;
  readonly time: number | string;
  readonly position: 'aboveBar' | 'belowBar' | 'inBar' | string;
  readonly shape: 'circle' | 'square' | 'arrowUp' | 'arrowDown' | string;
  readonly color: string;
  readonly text?: string;
  readonly size?: number;
  readonly price?: number;
}

export interface MobileIndicatorRenderInput {
  readonly instanceId: string;
  readonly title: string;
  readonly builtinId?: string | null;
  readonly scriptId?: string | null;
  readonly paneId: string;
  readonly overlay?: boolean;
  readonly visible?: boolean;
  readonly stretchFactor?: number;
  readonly plots?: readonly MobileIndicatorPlotSeriesInput[];
  readonly hlines?: readonly MobileIndicatorHLineInput[];
  readonly markers?: readonly MobileIndicatorMarkerInput[];
  readonly boxes?: readonly unknown[];
  readonly tables?: readonly unknown[];
  readonly lines?: readonly unknown[];
  readonly labels?: readonly unknown[];
  readonly desktopPrimitiveCounts?: {
    readonly boxes?: number;
    readonly tables?: number;
    readonly lines?: number;
    readonly labels?: number;
  };
}

export interface MobileHeavyPrimitiveBadge {
  readonly instanceId: string;
  readonly title: string;
  readonly summary: string;
  readonly omittedCount: number;
  readonly kinds: readonly string[];
}

export interface MobileWebViewIndicatorItem {
  readonly instanceId: string;
  readonly title: string;
  readonly builtinId: string | null;
  readonly scriptId: string | null;
  readonly paneId: string;
  readonly overlay: boolean;
  readonly visible: boolean;
  readonly stretchFactor?: number;
  readonly truncatedBarsFrom?: number;
  readonly plots: readonly MobileIndicatorPlotSeriesInput[];
  readonly hlines: readonly MobileIndicatorHLineInput[];
  readonly markers: readonly MobileIndicatorMarkerInput[];
  readonly heavyPrimitiveBadge: MobileHeavyPrimitiveBadge | null;
}

export interface MobileWebViewIndicatorsBridgePayload {
  readonly type: 'SET_SYNCED_INDICATORS';
  readonly dataContextSig: string;
  readonly maxBars: number;
  readonly items: readonly MobileWebViewIndicatorItem[];
  readonly heavyPrimitivesBadged: boolean;
  readonly badges: readonly MobileHeavyPrimitiveBadge[];
  readonly payloadTruncated: boolean;
  readonly serializedLength: number;
}

export class WorkspaceSyncError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = 'WorkspaceSyncError';
    this.code = code;
    this.status = status;
  }
}

export class WorkspaceSyncConflictError extends WorkspaceSyncError {
  public readonly currentRev: number | null;

  constructor(code: string, message: string, currentRev: number | null = null) {
    super(code, message, 409);
    this.name = 'WorkspaceSyncConflictError';
    this.currentRev = currentRev;
  }
}

interface MutableTenantBucket {
  readonly tenantKey: string;
  readonly brokerId: string;
  readonly accountLogin: number;
  lastRev: number;
  scripts: Map<string, WorkspaceScript>;
  indicators: Map<string, WorkspaceIndicator>;
  algos: Map<string, WorkspaceAlgoBot>;
  tombstones: Map<string, WorkspaceTombstone>;
}

const EMPTY_SNAPSHOT_SCRIPTS: readonly WorkspaceScript[] = Object.freeze([]);
const EMPTY_SNAPSHOT_INDICATORS: readonly WorkspaceIndicator[] = Object.freeze([]);
const EMPTY_SNAPSHOT_ALGOS: readonly WorkspaceAlgoBot[] = Object.freeze([]);

function buildTenantKey(brokerId: string, accountLogin: number): string {
  return `${brokerId.trim().toLowerCase()}:${Math.trunc(accountLogin)}`;
}

function buildEntityTombstoneKey(entityType: WorkspaceEntityType, entityId: string): string {
  return `${entityType}:${entityId.toLowerCase()}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asPlainObject(value: unknown): Record<string, unknown> {
  if (isPlainRecord(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (isPlainRecord(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

export function normalizeWorkspaceBaseUrl(rawBaseUrl?: string | null): string {
  const trimmed = typeof rawBaseUrl === 'string' ? rawBaseUrl.trim().replace(/\/+$/, '') : '';
  if (!trimmed) return DEFAULT_WORKSPACE_API_BASE_URL;
  if (trimmed.endsWith('/api/v2')) return trimmed;
  if (/^https?:\/\/[^/]+$/i.test(trimmed)) return `${trimmed}/api/v2`;
  return trimmed;
}

export function generateWorkspaceUuid(): string {
  const maybeCrypto = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (buf: Uint8Array) => Uint8Array } }).crypto;
  if (maybeCrypto && typeof maybeCrypto.randomUUID === 'function') {
    return maybeCrypto.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  if (maybeCrypto && typeof maybeCrypto.getRandomValues === 'function') {
    maybeCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function normalizeUuidOrThrow(raw: string, fieldName: string): string {
  const normalized = raw.trim().toLowerCase();
  if (!UUID_V4_RE.test(normalized)) {
    throw new WorkspaceSyncError('INVALID_INPUT', `${fieldName} must be a valid UUID`);
  }
  return normalized;
}

function normalizeIndicatorRecord(raw: unknown): WorkspaceIndicator | null {
  if (!isPlainRecord(raw)) return null;
  const instanceId = typeof raw.instance_id === 'string' ? raw.instance_id.trim().toLowerCase() : '';
  const brokerId = typeof raw.broker_id === 'string' ? raw.broker_id.trim() : '';
  const accountLogin = Number(raw.account_login);
  const symbol = typeof raw.symbol === 'string' ? raw.symbol.trim().toUpperCase() : '';
  if (!instanceId || !brokerId || !Number.isFinite(accountLogin) || accountLogin <= 0 || !symbol) {
    return null;
  }
  const scopeMode: WorkspaceScopeMode =
    raw.scope_mode === 'symbol_all_tf' ? 'symbol_all_tf' : 'symbol_tf';
  const timeframe = typeof raw.timeframe === 'string' && raw.timeframe.trim() ? raw.timeframe.trim() : '*';
  return {
    rev: typeof raw.rev === 'number' ? raw.rev : undefined,
    instance_id: instanceId,
    broker_id: brokerId,
    account_login: Math.trunc(accountLogin),
    symbol,
    timeframe,
    scope_mode: scopeMode,
    script_id: typeof raw.script_id === 'string' && raw.script_id.trim() ? raw.script_id.trim().toLowerCase() : null,
    builtin_id: typeof raw.builtin_id === 'string' && raw.builtin_id.trim() ? raw.builtin_id.trim() : null,
    pane_id: typeof raw.pane_id === 'string' && raw.pane_id.trim() ? raw.pane_id.trim() : 'main',
    inputs_json: asPlainObject(raw.inputs_json),
    style_json: asPlainObject(raw.style_json),
    visible: raw.visible !== false,
    z_order: typeof raw.z_order === 'number' && Number.isFinite(raw.z_order) ? Math.trunc(raw.z_order) : 0,
    entity_rev: typeof raw.entity_rev === 'number' && Number.isFinite(raw.entity_rev) ? Math.trunc(raw.entity_rev) : 1,
    deleted_at: typeof raw.deleted_at === 'string' ? raw.deleted_at : null,
    updated_by_client: typeof raw.updated_by_client === 'string' ? raw.updated_by_client : undefined,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : new Date().toISOString(),
  };
}

function normalizeScriptRecord(raw: unknown): WorkspaceScript | null {
  if (!isPlainRecord(raw)) return null;
  const scriptId = typeof raw.script_id === 'string' ? raw.script_id.trim().toLowerCase() : '';
  const brokerId = typeof raw.broker_id === 'string' ? raw.broker_id.trim() : '';
  const accountLogin = Number(raw.account_login);
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!scriptId || !brokerId || !Number.isFinite(accountLogin) || accountLogin <= 0 || !name) {
    return null;
  }
  return {
    rev: typeof raw.rev === 'number' ? raw.rev : undefined,
    script_id: scriptId,
    broker_id: brokerId,
    account_login: Math.trunc(accountLogin),
    name,
    mode: typeof raw.mode === 'string' ? raw.mode : 'indicator',
    source_orrnn: typeof raw.source_orrnn === 'string' ? raw.source_orrnn : undefined,
    rx5_sha256: typeof raw.rx5_sha256 === 'string' ? raw.rx5_sha256.trim().toLowerCase() : '',
    rx5_size: typeof raw.rx5_size === 'number' && Number.isFinite(raw.rx5_size) ? Math.trunc(raw.rx5_size) : 0,
    manifest_cbor_base64: typeof raw.manifest_cbor_base64 === 'string' ? raw.manifest_cbor_base64 : undefined,
    version: typeof raw.version === 'number' && Number.isFinite(raw.version) ? Math.trunc(raw.version) : 1,
    entity_rev:
      typeof raw.entity_rev === 'number' && Number.isFinite(raw.entity_rev)
        ? Math.trunc(raw.entity_rev)
        : (typeof raw.version === 'number' && Number.isFinite(raw.version) ? Math.trunc(raw.version) : 1),
    deleted_at: typeof raw.deleted_at === 'string' ? raw.deleted_at : null,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : new Date().toISOString(),
  };
}

function normalizeAlgoRecord(raw: unknown): WorkspaceAlgoBot | null {
  if (!isPlainRecord(raw)) return null;
  const botId = typeof raw.bot_id === 'string' ? raw.bot_id.trim().toLowerCase() : '';
  const brokerId = typeof raw.broker_id === 'string' ? raw.broker_id.trim() : '';
  const accountLogin = Number(raw.account_login);
  if (!botId || !brokerId || !Number.isFinite(accountLogin) || accountLogin <= 0) {
    return null;
  }
  return {
    rev: typeof raw.rev === 'number' ? raw.rev : undefined,
    bot_id: botId,
    broker_id: brokerId,
    account_login: Math.trunc(accountLogin),
    script_id: typeof raw.script_id === 'string' ? raw.script_id.trim().toLowerCase() : '',
    rx5_sha256: typeof raw.rx5_sha256 === 'string' ? raw.rx5_sha256.trim().toLowerCase() : '',
    symbol: typeof raw.symbol === 'string' ? raw.symbol.trim().toUpperCase() : '',
    timeframe: typeof raw.timeframe === 'string' ? raw.timeframe.trim() : '',
    inputs_json: asPlainObject(raw.inputs_json),
    risk_limits_json: asPlainObject(raw.risk_limits_json),
    status: typeof raw.status === 'string' ? raw.status : 'stopped',
    magic_number: typeof raw.magic_number === 'number' && Number.isFinite(raw.magic_number) ? Math.trunc(raw.magic_number) : 0,
    entity_rev: typeof raw.entity_rev === 'number' && Number.isFinite(raw.entity_rev) ? Math.trunc(raw.entity_rev) : 1,
    deleted_at: typeof raw.deleted_at === 'string' ? raw.deleted_at : null,
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : new Date().toISOString(),
  };
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (typeof TextDecoder === 'function') {
    return new TextDecoder().decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function computePlotTimeWindow(plots: readonly MobileIndicatorPlotSeriesInput[]): { minTime: number | null; maxTime: number | null } {
  let minTime: number | null = null;
  let maxTime: number | null = null;
  for (const plot of plots) {
    for (const point of plot.data) {
      if (typeof point.time !== 'number' || !Number.isFinite(point.time)) continue;
      if (minTime === null || point.time < minTime) minTime = point.time;
      if (maxTime === null || point.time > maxTime) maxTime = point.time;
    }
  }
  return { minTime, maxTime };
}

function buildIndicatorItemForBarCap(
  input: MobileIndicatorRenderInput,
  barCap: number,
  markerCap: number,
): MobileWebViewIndicatorItem {
  const safeBarCap = Math.max(1, Math.min(MAX_MOBILE_INDICATOR_BARS, Math.trunc(barCap)));
  let truncatedFrom: number | undefined;
  const plots: MobileIndicatorPlotSeriesInput[] = [];

  for (const plot of input.plots ?? []) {
    const sourceData = Array.isArray(plot.data) ? plot.data : [];
    const filtered: MobileIndicatorPlotPoint[] = [];
    for (const pt of sourceData) {
      if (!pt || (typeof pt.time !== 'number' && typeof pt.time !== 'string')) continue;
      if (typeof pt.value !== 'number' || !Number.isFinite(pt.value)) continue;
      filtered.push({
        time: pt.time,
        value: pt.value,
        ...(typeof pt.color === 'string' && pt.color ? { color: pt.color } : {}),
      });
    }
    if (filtered.length > safeBarCap) {
      truncatedFrom = truncatedFrom === undefined ? filtered.length : Math.max(truncatedFrom, filtered.length);
    }
    const sliced = filtered.length > safeBarCap ? filtered.slice(filtered.length - safeBarCap) : filtered;
    plots.push({
      plotId: plot.plotId,
      title: plot.title,
      style: plot.style ?? 'line',
      color: plot.color,
      lineWidth: plot.lineWidth,
      lineStyle: plot.lineStyle,
      data: sliced,
    });
  }

  const { minTime } = computePlotTimeWindow(plots);
  const rawMarkers = Array.isArray(input.markers) ? input.markers : [];
  const boundedMarkers = rawMarkers.filter((m) => {
    if (!m || (typeof m.time !== 'number' && typeof m.time !== 'string')) return false;
    if (minTime !== null && typeof m.time === 'number' && m.time < minTime) return false;
    return true;
  });
  const slicedMarkers = boundedMarkers.length > markerCap
    ? boundedMarkers.slice(boundedMarkers.length - markerCap)
    : boundedMarkers;

  const counts = input.desktopPrimitiveCounts ?? {};
  const boxCount = Math.max(counts.boxes ?? 0, Array.isArray(input.boxes) ? input.boxes.length : 0);
  const tableCount = Math.max(counts.tables ?? 0, Array.isArray(input.tables) ? input.tables.length : 0);
  const lineCount = Math.max(counts.lines ?? 0, Array.isArray(input.lines) ? input.lines.length : 0);
  const labelCount = Math.max(counts.labels ?? 0, Array.isArray(input.labels) ? input.labels.length : 0);
  const totalDesktopPrimitives = boxCount + tableCount + lineCount + labelCount;

  const kinds: string[] = [];
  if (boxCount > 0) kinds.push(`${boxCount} box${boxCount === 1 ? '' : 'es'}`);
  if (tableCount > 0) kinds.push(`${tableCount} table${tableCount === 1 ? '' : 's'}`);
  if (lineCount > MAX_MOBILE_DRAWING_PRIMITIVES) kinds.push(`${lineCount} lines`);
  if (labelCount > MAX_MOBILE_DRAWING_PRIMITIVES) kinds.push(`${labelCount} labels`);

  const needsDesktopBadge =
    boxCount > 0 ||
    tableCount > 0 ||
    totalDesktopPrimitives > MAX_MOBILE_DRAWING_PRIMITIVES;

  const heavyPrimitiveBadge: MobileHeavyPrimitiveBadge | null = needsDesktopBadge
    ? {
        instanceId: input.instanceId,
        title: input.title,
        summary: kinds.length > 0
          ? `${input.title}: desktop drawing primitives (${kinds.join(', ')}) badged on mobile`
          : `${input.title}: ${totalDesktopPrimitives} desktop primitives badged on mobile`,
        omittedCount: totalDesktopPrimitives,
        kinds,
      }
    : null;

  return {
    instanceId: input.instanceId,
    title: input.title,
    builtinId: input.builtinId ?? null,
    scriptId: input.scriptId ?? null,
    paneId: input.paneId || 'main',
    overlay: input.overlay !== false,
    visible: input.visible !== false,
    ...(typeof input.stretchFactor === 'number' && Number.isFinite(input.stretchFactor)
      ? { stretchFactor: input.stretchFactor }
      : {}),
    ...(truncatedFrom !== undefined ? { truncatedBarsFrom: truncatedFrom } : {}),
    plots,
    hlines: Array.isArray(input.hlines) ? input.hlines : [],
    markers: slicedMarkers,
    heavyPrimitiveBadge,
  };
}

/**
 * Prepares Mobile WebView indicator plots capped at 2,500 bars per series,
 * badging heavy desktop-only drawing primitives (boxes/tables/>50 objects),
 * and enforcing the `< 2_000_000`-char `postMessage` boundary limit.
 */
export function prepareMobileWebViewIndicatorPayload(
  inputs: readonly MobileIndicatorRenderInput[],
  options?: Readonly<{
    dataContextSig?: string;
    maxBars?: number;
    maxBridgeChars?: number;
  }>,
): MobileWebViewIndicatorsBridgePayload {
  const maxBars = Math.max(
    1,
    Math.min(MAX_MOBILE_INDICATOR_BARS, Math.trunc(options?.maxBars ?? MAX_MOBILE_INDICATOR_BARS)),
  );
  const maxBridgeChars = Math.max(
    10_000,
    Math.min(MAX_CHART_BRIDGE_MESSAGE_CHARS, Math.trunc(options?.maxBridgeChars ?? MAX_CHART_BRIDGE_MESSAGE_CHARS)),
  );
  const dataContextSig = options?.dataContextSig ?? '';

  const barSteps = [maxBars, 1500, 1000, 500, 250, 100, 32].filter((n, idx, arr) => n <= maxBars && arr.indexOf(n) === idx);
  let chosenPayload: MobileWebViewIndicatorsBridgePayload | null = null;

  for (const stepBars of barSteps) {
    const markerCap = Math.min(200, stepBars);
    const items = inputs.map((item) => buildIndicatorItemForBarCap(item, stepBars, markerCap));
    const badges = items
      .map((it) => it.heavyPrimitiveBadge)
      .filter((b): b is MobileHeavyPrimitiveBadge => b !== null);
    const anyBarTruncated = items.some((it) => typeof it.truncatedBarsFrom === 'number');
    const candidate: MobileWebViewIndicatorsBridgePayload = {
      type: 'SET_SYNCED_INDICATORS',
      dataContextSig,
      maxBars,
      items,
      heavyPrimitivesBadged: badges.length > 0,
      badges,
      payloadTruncated: anyBarTruncated || stepBars < maxBars,
      serializedLength: 0,
    };
    const serialized = JSON.stringify(candidate);
    if (serialized.length < maxBridgeChars) {
      chosenPayload = {
        ...candidate,
        serializedLength: serialized.length,
      };
      break;
    }
  }

  if (!chosenPayload) {
    const minimalItems = inputs.map((item) =>
      buildIndicatorItemForBarCap(
        {
          ...item,
          plots: (item.plots ?? []).map((p) => ({ ...p, data: [] })),
          markers: [],
          hlines: [],
        },
        1,
        0,
      ),
    );
    const badges = minimalItems
      .map((it) => it.heavyPrimitiveBadge)
      .filter((b): b is MobileHeavyPrimitiveBadge => b !== null);
    const fallback: MobileWebViewIndicatorsBridgePayload = {
      type: 'SET_SYNCED_INDICATORS',
      dataContextSig,
      maxBars,
      items: minimalItems,
      heavyPrimitivesBadged: badges.length > 0,
      badges,
      payloadTruncated: true,
      serializedLength: 0,
    };
    return {
      ...fallback,
      serializedLength: JSON.stringify(fallback).length,
    };
  }

  return chosenPayload;
}

export class WorkspaceSyncClient {
  private readonly fetchFn: WorkspaceFetchFn | null;
  private readonly originClientId: string;
  private readonly storage: WorkspaceStorageAdapter | null;
  private readonly tokenProvider?: () => string | null | undefined;
  private defaultBaseUrl: string;

  private activeTenant: WorkspaceTenant | null = null;
  private readonly buckets = new Map<string, MutableTenantBucket>();
  private readonly rx5Cache = new Map<string, Uint8Array>();
  private readonly listeners = new Set<WorkspaceSyncListener>();
  private catchUpInFlight: Map<string, Promise<void>> = new Map();

  constructor(options: WorkspaceSyncClientOptions = {}) {
    this.fetchFn = options.fetchFn ?? (typeof fetch === 'function' ? (input, init) => fetch(input, init) : null);
    this.defaultBaseUrl = normalizeWorkspaceBaseUrl(options.baseUrl);
    this.originClientId = options.originClientId?.trim() || `rtx5-mobile-${generateWorkspaceUuid().slice(0, 8)}`;
    this.storage = options.storage ?? null;
    this.tokenProvider = options.tokenProvider;
  }

  public getOriginClientId(): string {
    return this.originClientId;
  }

  public getActiveTenant(): WorkspaceTenant | null {
    return this.activeTenant;
  }

  public setActiveTenant(tenant: WorkspaceTenant | null): TenantSyncStateSnapshot | null {
    if (!tenant) {
      this.activeTenant = null;
      return null;
    }
    const brokerId = tenant.brokerId.trim().toLowerCase();
    const accountLogin = Math.trunc(Number(tenant.accountLogin));
    if (!brokerId || !Number.isFinite(accountLogin) || accountLogin <= 0) {
      throw new WorkspaceSyncError('INVALID_TENANT', 'Valid brokerId and positive accountLogin are required');
    }
    const normalized: WorkspaceTenant = {
      brokerId,
      accountLogin,
      baseUrl: tenant.baseUrl ? normalizeWorkspaceBaseUrl(tenant.baseUrl) : this.defaultBaseUrl,
      accessToken: tenant.accessToken ?? undefined,
    };
    const isUnchanged = Boolean(
      this.activeTenant &&
      this.activeTenant.brokerId.trim().toLowerCase() === normalized.brokerId &&
      this.activeTenant.accountLogin === normalized.accountLogin &&
      this.activeTenant.baseUrl === normalized.baseUrl &&
      this.activeTenant.accessToken === normalized.accessToken,
    );
    this.activeTenant = normalized;
    const bucket = this.ensureBucket(brokerId, accountLogin);
    const snapshot = this.toSnapshot(bucket);
    if (!isUnchanged) {
      this.emit(snapshot);
    }
    return snapshot;
  }

  public subscribe(listener: WorkspaceSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getStateSnapshot(tenantOverride?: WorkspaceTenant): TenantSyncStateSnapshot | null {
    const tenant = tenantOverride ?? this.activeTenant;
    if (!tenant) return null;
    const key = buildTenantKey(tenant.brokerId, tenant.accountLogin);
    const bucket = this.buckets.get(key);
    if (!bucket) {
      return {
        tenantKey: key,
        brokerId: tenant.brokerId.trim(),
        accountLogin: Math.trunc(tenant.accountLogin),
        lastRev: 0,
        scripts: EMPTY_SNAPSHOT_SCRIPTS,
        indicators: EMPTY_SNAPSHOT_INDICATORS,
        algos: EMPTY_SNAPSHOT_ALGOS,
        tombstones: {},
      };
    }
    return this.toSnapshot(bucket);
  }

  public getActiveIndicators(options?: {
    symbol?: string;
    timeframe?: string;
    tenant?: WorkspaceTenant;
  }): WorkspaceIndicator[] {
    const snap = this.getStateSnapshot(options?.tenant);
    if (!snap) return [];
    const targetSymbol = options?.symbol?.trim().toUpperCase() ?? '';
    const targetTf = options?.timeframe?.trim() ?? '';

    return snap.indicators.filter((item) => {
      if (item.deleted_at) return false;
      if (targetSymbol && item.symbol !== targetSymbol) return false;
      if (targetTf && item.scope_mode !== 'symbol_all_tf' && item.timeframe !== '*' && item.timeframe !== targetTf) {
        return false;
      }
      return true;
    });
  }

  public async fetchSnapshot(options?: {
    symbol?: string;
    timeframe?: string;
    tenant?: WorkspaceTenant;
  }): Promise<WorkspaceSnapshotResponse> {
    const tenant = this.requireTenant(options?.tenant);
    const query = new URLSearchParams();
    if (options?.symbol?.trim()) query.set('symbol', options.symbol.trim().toUpperCase());
    if (options?.timeframe?.trim()) query.set('timeframe', options.timeframe.trim());
    const qs = query.toString();
    const res = await this.requestJson<WorkspaceSnapshotResponse>(
      tenant,
      `/workspace/snapshot${qs ? `?${qs}` : ''}`,
      { method: 'GET' },
    );

    this.assertTenantMatches(tenant, res.broker_id, res.account_login);
    const bucket = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
    const isFiltered = Boolean(options?.symbol?.trim() || options?.timeframe?.trim());
    this.reconcileSnapshot(bucket, res, isFiltered);
    this.emitIfActive(bucket);
    return res;
  }

  public async catchUpChanges(options?: {
    limit?: number;
    tenant?: WorkspaceTenant;
  }): Promise<{ lastRev: number; appliedCount: number; resyncedFromSnapshot: boolean }> {
    const tenant = this.requireTenant(options?.tenant);
    const key = buildTenantKey(tenant.brokerId, tenant.accountLogin);
    const existing = this.catchUpInFlight.get(key);
    if (existing) {
      await existing;
      const b = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
      return { lastRev: b.lastRev, appliedCount: 0, resyncedFromSnapshot: false };
    }

    let appliedCount = 0;
    let resyncedFromSnapshot = false;
    const limit = Math.max(1, Math.min(1000, Math.trunc(options?.limit ?? DEFAULT_CHANGES_LIMIT)));

    const run = async (): Promise<void> => {
      const bucket = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
      let used410SnapshotFallback = false;

      // Paginate until head is reached; bounded by `has_more` progress guard.
      for (let page = 0; page < 100; page += 1) {
        try {
          const resp = await this.requestJson<WorkspaceChangesResponse>(
            tenant,
            `/workspace/changes?since_rev=${bucket.lastRev}&limit=${limit}`,
            { method: 'GET' },
          );
          this.assertTenantMatches(tenant, resp.broker_id, resp.account_login);
          for (const delta of resp.changes ?? []) {
            if (this.applyDeltaToBucket(bucket, delta, { fromCatchUp: true })) {
              appliedCount += 1;
            }
          }
          const serverRev = Number(resp.next_since_rev ?? resp.rev ?? bucket.lastRev);
          if (Number.isFinite(serverRev) && serverRev > bucket.lastRev) {
            bucket.lastRev = Math.trunc(serverRev);
          }
          if (!resp.has_more || (resp.changes?.length ?? 0) === 0) {
            break;
          }
        } catch (err) {
          if (err instanceof WorkspaceSyncError && err.status === 410) {
            if (used410SnapshotFallback) {
              throw err;
            }
            used410SnapshotFallback = true;
            resyncedFromSnapshot = true;
            await this.fetchSnapshot({ tenant });
            break;
          }
          throw err;
        }
      }
      this.emitIfActive(bucket);
    };

    const promise = run();
    this.catchUpInFlight.set(key, promise);
    try {
      await promise;
    } finally {
      this.catchUpInFlight.delete(key);
    }

    const finalBucket = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
    return {
      lastRev: finalBucket.lastRev,
      appliedCount,
      resyncedFromSnapshot,
    };
  }

  public async upsertIndicator(
    input: UpsertWorkspaceIndicatorInput,
    tenantOverride?: WorkspaceTenant,
  ): Promise<WorkspaceIndicator> {
    const tenant = this.requireTenant(tenantOverride);
    const instanceId = input.instanceId
      ? normalizeUuidOrThrow(input.instanceId, 'instanceId')
      : generateWorkspaceUuid();
    const symbol = input.symbol.trim().toUpperCase();
    if (!symbol) {
      throw new WorkspaceSyncError('INVALID_INPUT', 'symbol is required');
    }
    const scopeMode: WorkspaceScopeMode = input.scopeMode ?? 'symbol_tf';
    const timeframe = scopeMode === 'symbol_all_tf'
      ? (input.timeframe.trim() || '*')
      : input.timeframe.trim();
    if (scopeMode === 'symbol_tf' && !timeframe) {
      throw new WorkspaceSyncError('INVALID_INPUT', 'timeframe is required for symbol_tf indicators');
    }
    if (!input.scriptId && !input.builtinId) {
      throw new WorkspaceSyncError('INVALID_INPUT', 'either scriptId or builtinId is required');
    }

    const bodyPayload: Record<string, unknown> = {
      broker_id: tenant.brokerId,
      account_login: tenant.accountLogin,
      symbol,
      timeframe,
      scope_mode: scopeMode,
      pane_id: input.paneId?.trim() || 'main',
      inputs_json: input.inputsJson ?? {},
      style_json: input.styleJson ?? {},
      visible: input.visible !== false,
      z_order: typeof input.zOrder === 'number' && Number.isFinite(input.zOrder) ? Math.trunc(input.zOrder) : 0,
      origin_client_id: this.originClientId,
    };
    if (input.scriptId) {
      bodyPayload.script_id = normalizeUuidOrThrow(input.scriptId, 'scriptId');
    }
    if (input.builtinId) {
      bodyPayload.builtin_id = input.builtinId.trim();
    }
    if (typeof input.baseEntityRev === 'number' && Number.isFinite(input.baseEntityRev)) {
      bodyPayload.base_entity_rev = Math.trunc(input.baseEntityRev);
    }

    const res = await this.requestJson<WorkspaceIndicator>(
      tenant,
      `/workspace/indicators/${instanceId}`,
      {
        method: 'PUT',
        body: JSON.stringify(bodyPayload),
      },
    );

    this.assertTenantMatches(tenant, res.broker_id, res.account_login);
    const normalized = normalizeIndicatorRecord(res);
    if (!normalized) {
      throw new WorkspaceSyncError('INVALID_RESPONSE', 'Gateway returned malformed indicator payload');
    }

    const bucket = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
    bucket.tombstones.delete(buildEntityTombstoneKey('indicator', normalized.instance_id));
    bucket.indicators.set(normalized.instance_id, normalized);
    if (typeof res.rev === 'number' && res.rev > bucket.lastRev) {
      bucket.lastRev = res.rev;
    }
    this.emitIfActive(bucket);
    return normalized;
  }

  public async deleteIndicator(
    instanceIdRaw: string,
    options?: {
      baseEntityRev?: number;
      tenant?: WorkspaceTenant;
    },
  ): Promise<WorkspaceDeleteResponse> {
    const tenant = this.requireTenant(options?.tenant);
    const instanceId = normalizeUuidOrThrow(instanceIdRaw, 'instanceId');
    const bucket = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
    const existing = bucket.indicators.get(instanceId);
    const resolvedBaseRev =
      typeof options?.baseEntityRev === 'number'
        ? Math.trunc(options.baseEntityRev)
        : existing?.entity_rev;

    const tombstoneKey = buildEntityTombstoneKey('indicator', instanceId);
    const nowIso = new Date().toISOString();
    bucket.tombstones.set(tombstoneKey, {
      entityType: 'indicator',
      entityId: instanceId,
      deletedAtRev: bucket.lastRev,
      entityRev: resolvedBaseRev ?? existing?.entity_rev ?? 0,
      deletedAt: nowIso,
    });
    bucket.indicators.delete(instanceId);
    this.emitIfActive(bucket);

    const body: Record<string, unknown> = {
      broker_id: tenant.brokerId,
      account_login: tenant.accountLogin,
      origin_client_id: this.originClientId,
    };
    if (typeof resolvedBaseRev === 'number' && Number.isFinite(resolvedBaseRev)) {
      body.base_entity_rev = resolvedBaseRev;
    }

    const resp = await this.requestJson<WorkspaceDeleteResponse>(
      tenant,
      `/workspace/indicators/${instanceId}`,
      {
        method: 'DELETE',
        body: JSON.stringify(body),
      },
    );

    const serverRev = Number(resp.rev);
    const entityRev = Number(resp.entity_rev);
    bucket.tombstones.set(tombstoneKey, {
      entityType: 'indicator',
      entityId: instanceId,
      deletedAtRev: Number.isFinite(serverRev) ? Math.trunc(serverRev) : bucket.lastRev,
      entityRev: Number.isFinite(entityRev) ? Math.trunc(entityRev) : (resolvedBaseRev ?? 0),
      deletedAt: resp.deleted_at || nowIso,
    });
    if (Number.isFinite(serverRev) && serverRev > bucket.lastRev) {
      bucket.lastRev = Math.trunc(serverRev);
    }
    bucket.indicators.delete(instanceId);
    this.emitIfActive(bucket);
    return resp;
  }

  public async fetchScriptRx5(
    scriptIdRaw: string,
    options?: {
      expectedSha256?: string;
      tenant?: WorkspaceTenant;
    },
  ): Promise<{ bytes: Uint8Array; sha256: string; fromCache: boolean }> {
    const tenant = this.requireTenant(options?.tenant);
    const scriptId = normalizeUuidOrThrow(scriptIdRaw, 'scriptId');
    const bucket = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
    const knownScript = bucket.scripts.get(scriptId);
    const expectedSha = (options?.expectedSha256 ?? knownScript?.rx5_sha256 ?? '').trim().toLowerCase();

    if (expectedSha && RX5_SHA256_RE.test(expectedSha)) {
      const memKey = `${bucket.tenantKey}:${expectedSha}`;
      const memHit = this.rx5Cache.get(memKey);
      if (memHit) {
        return { bytes: memHit, sha256: expectedSha, fromCache: true };
      }
      if (this.storage) {
        const storedB64 = await this.storage.getItem(`rx5:${memKey}`);
        if (storedB64) {
          const decoded = Uint8Array.from(atob(storedB64), (c) => c.charCodeAt(0));
          this.rx5Cache.set(memKey, decoded);
          return { bytes: decoded, sha256: expectedSha, fromCache: true };
        }
      }
    }

    const fetchImpl = this.requireFetch();
    const baseUrl = tenant.baseUrl ?? this.defaultBaseUrl;
    const headers = this.buildHeaders(tenant, false);
    if (expectedSha) {
      headers['If-None-Match'] = `"${expectedSha}"`;
    }

    const response = await fetchImpl(`${baseUrl}/workspace/scripts/${scriptId}/rx5`, {
      method: 'GET',
      headers,
    });
    if (!response.ok) {
      await this.throwHttpError(response);
    }
    const buf = new Uint8Array(await response.arrayBuffer());
    const serverSha = (response.headers?.get?.('X-Rx5-Sha256') ?? expectedSha).trim().toLowerCase();
    if (expectedSha && serverSha && expectedSha !== serverSha) {
      throw new WorkspaceSyncError(
        'SHA256_MISMATCH',
        `Downloaded .rx5 sha256 (${serverSha}) does not match expected (${expectedSha})`,
      );
    }

    if (serverSha) {
      const memKey = `${bucket.tenantKey}:${serverSha}`;
      this.rx5Cache.set(memKey, buf);
      if (this.storage && buf.length <= 256 * 1024 && typeof btoa === 'function') {
        let bin = '';
        for (let i = 0; i < buf.length; i += 1) {
          bin += String.fromCharCode(buf[i]);
        }
        await this.storage.setItem(`rx5:${memKey}`, btoa(bin));
      }
    }
    return { bytes: buf, sha256: serverSha || expectedSha, fromCache: false };
  }

  /**
   * Handles incoming WebSocket `0x3A` `EventKind = 8` workspace sync frames or
   * already-parsed JSON deltas / invalidation stubs.
   */
  public async applyIncomingEvent(
    event: WorkspaceBinaryEventEnvelope | WorkspaceSyncDelta | WorkspaceInvalidationStub | Uint8Array | ArrayBuffer,
    tenantOverride?: WorkspaceTenant,
  ): Promise<{ applied: boolean; catchUpTriggered: boolean; droppedReason?: string }> {
    if (event instanceof Uint8Array || event instanceof ArrayBuffer) {
      const bytes = event instanceof Uint8Array ? event : new Uint8Array(event);
      const parsed = JSON.parse(decodeUtf8Bytes(bytes)) as WorkspaceSyncDelta | WorkspaceInvalidationStub;
      return this.processDecodedFrame(parsed, tenantOverride);
    }

    if (isPlainRecord(event) && 'eventKind' in event) {
      const envelope = event as unknown as WorkspaceBinaryEventEnvelope;
      if (envelope.eventKind !== WORKSPACE_EVENT_KIND) {
        return { applied: false, catchUpTriggered: false, droppedReason: 'ignored_event_kind' };
      }
      let decoded: WorkspaceSyncDelta | WorkspaceInvalidationStub | null = null;
      if (envelope.payload) {
        decoded = envelope.payload;
      } else if (typeof envelope.payloadJson === 'string' && envelope.payloadJson.trim()) {
        decoded = JSON.parse(envelope.payloadJson) as WorkspaceSyncDelta | WorkspaceInvalidationStub;
      } else if (envelope.rawBytes) {
        const bytes = envelope.rawBytes instanceof Uint8Array ? envelope.rawBytes : new Uint8Array(envelope.rawBytes);
        decoded = JSON.parse(decodeUtf8Bytes(bytes)) as WorkspaceSyncDelta | WorkspaceInvalidationStub;
      }
      if (!decoded) {
        return { applied: false, catchUpTriggered: false, droppedReason: 'empty_payload' };
      }
      const targetTenant =
        tenantOverride ??
        (envelope.brokerId && envelope.accountLogin
          ? { brokerId: envelope.brokerId, accountLogin: envelope.accountLogin }
          : undefined);
      return this.processDecodedFrame(decoded, targetTenant);
    }

    return this.processDecodedFrame(event as WorkspaceSyncDelta | WorkspaceInvalidationStub, tenantOverride);
  }

  public clearAllForTests(): void {
    this.activeTenant = null;
    this.buckets.clear();
    this.rx5Cache.clear();
    this.catchUpInFlight.clear();
    this.listeners.clear();
  }

  private async processDecodedFrame(
    frame: WorkspaceSyncDelta | WorkspaceInvalidationStub,
    tenantOverride?: WorkspaceTenant,
  ): Promise<{ applied: boolean; catchUpTriggered: boolean; droppedReason?: string }> {
    const tenant = tenantOverride ?? this.activeTenant;
    if (!tenant) {
      return { applied: false, catchUpTriggered: false, droppedReason: 'no_active_tenant' };
    }

    if (frame.broker_id && frame.broker_id.trim().toLowerCase() !== tenant.brokerId.trim().toLowerCase()) {
      return { applied: false, catchUpTriggered: false, droppedReason: 'cross_broker_mismatch' };
    }
    if (
      typeof frame.account_login === 'number' &&
      Number.isFinite(frame.account_login) &&
      Math.trunc(frame.account_login) !== Math.trunc(tenant.accountLogin)
    ) {
      return { applied: false, catchUpTriggered: false, droppedReason: 'cross_account_mismatch' };
    }

    const bucket = this.ensureBucket(tenant.brokerId, tenant.accountLogin);
    const rev = Number(frame.rev);
    if (!Number.isFinite(rev) || rev <= 0) {
      return { applied: false, catchUpTriggered: false, droppedReason: 'invalid_rev' };
    }
    if (rev <= bucket.lastRev) {
      return { applied: false, catchUpTriggered: false, droppedReason: 'stale_rev' };
    }

    if (frame.kind === 'workspace_invalidation') {
      await this.catchUpChanges({ tenant });
      return { applied: true, catchUpTriggered: true };
    }

    const delta = frame as WorkspaceSyncDelta;
    if (bucket.lastRev > 0 && rev > bucket.lastRev + 1) {
      await this.catchUpChanges({ tenant });
      return { applied: true, catchUpTriggered: true };
    }

    const applied = this.applyDeltaToBucket(bucket, delta, { fromCatchUp: false });
    bucket.lastRev = Math.trunc(rev);
    if (applied) {
      this.emitIfActive(bucket);
    }
    return { applied, catchUpTriggered: false };
  }

  private applyDeltaToBucket(
    bucket: MutableTenantBucket,
    delta: WorkspaceSyncDelta,
    options: { fromCatchUp: boolean },
  ): boolean {
    if (delta.broker_id && delta.broker_id.trim().toLowerCase() !== bucket.brokerId.trim().toLowerCase()) return false;
    if (
      typeof delta.account_login === 'number' &&
      Number.isFinite(delta.account_login) &&
      Math.trunc(delta.account_login) !== bucket.accountLogin
    ) {
      return false;
    }

    const entityId = String(delta.entity_id ?? '').trim().toLowerCase();
    if (!entityId) return false;
    const tombstoneKey = buildEntityTombstoneKey(delta.entity_type, entityId);
    const existingTombstone = bucket.tombstones.get(tombstoneKey);
    const deltaRev = Number.isFinite(Number(delta.rev)) ? Math.trunc(Number(delta.rev)) : 0;
    const deltaEntityRev = Number.isFinite(Number(delta.entity_rev)) ? Math.trunc(Number(delta.entity_rev)) : 0;

    if (delta.origin_client_id && delta.origin_client_id === this.originClientId && !options.fromCatchUp) {
      return false;
    }

    if (delta.op === 'delete' || Boolean(delta.deleted_at)) {
      bucket.tombstones.set(tombstoneKey, {
        entityType: delta.entity_type,
        entityId,
        deletedAtRev: Math.max(deltaRev, existingTombstone?.deletedAtRev ?? 0),
        entityRev: Math.max(deltaEntityRev, existingTombstone?.entityRev ?? 0),
        deletedAt: delta.deleted_at || new Date().toISOString(),
      });
      if (delta.entity_type === 'indicator') {
        return bucket.indicators.delete(entityId);
      }
      if (delta.entity_type === 'script') {
        return bucket.scripts.delete(entityId);
      }
      if (delta.entity_type === 'algo') {
        return bucket.algos.delete(entityId);
      }
      return false;
    }

    // Never allow an older or equal upsert delta to resurrect an offline-deleted entity.
    if (existingTombstone) {
      const strictlyNewerEntity = deltaEntityRev > existingTombstone.entityRev;
      const strictlyNewerRev = deltaRev > existingTombstone.deletedAtRev;
      if (!strictlyNewerEntity && !strictlyNewerRev) {
        return false;
      }
      if (strictlyNewerEntity && strictlyNewerRev) {
        bucket.tombstones.delete(tombstoneKey);
      } else {
        return false;
      }
    }

    if (delta.entity_type === 'indicator') {
      const normalized = normalizeIndicatorRecord(delta.payload);
      if (!normalized) return false;
      const current = bucket.indicators.get(normalized.instance_id);
      if (current && current.entity_rev > normalized.entity_rev) return false;
      bucket.indicators.set(normalized.instance_id, normalized);
      return true;
    }

    if (delta.entity_type === 'script') {
      const normalized = normalizeScriptRecord(delta.payload);
      if (!normalized) return false;
      const current = bucket.scripts.get(normalized.script_id);
      if (current && current.entity_rev > normalized.entity_rev) return false;
      bucket.scripts.set(normalized.script_id, normalized);
      return true;
    }

    if (delta.entity_type === 'algo') {
      const normalized = normalizeAlgoRecord(delta.payload);
      if (!normalized) return false;
      const current = bucket.algos.get(normalized.bot_id);
      if (current && current.entity_rev > normalized.entity_rev) return false;
      bucket.algos.set(normalized.bot_id, normalized);
      return true;
    }

    return false;
  }

  private reconcileSnapshot(
    bucket: MutableTenantBucket,
    res: WorkspaceSnapshotResponse,
    isFiltered: boolean,
  ): void {
    const snapRev = Number.isFinite(Number(res.rev)) ? Math.trunc(Number(res.rev)) : bucket.lastRev;

    if (!isFiltered) {
      bucket.scripts.clear();
      bucket.indicators.clear();
      bucket.algos.clear();
    }

    for (const rawScript of res.scripts ?? []) {
      const sc = normalizeScriptRecord(rawScript);
      if (!sc || sc.deleted_at) continue;
      const tomb = bucket.tombstones.get(buildEntityTombstoneKey('script', sc.script_id));
      if (tomb && sc.entity_rev <= tomb.entityRev) continue;
      if (tomb && snapRev > tomb.deletedAtRev && sc.entity_rev > tomb.entityRev) {
        bucket.tombstones.delete(buildEntityTombstoneKey('script', sc.script_id));
      }
      bucket.scripts.set(sc.script_id, sc);
    }

    for (const rawInd of res.indicators ?? []) {
      const ind = normalizeIndicatorRecord(rawInd);
      if (!ind || ind.deleted_at) continue;
      const tomb = bucket.tombstones.get(buildEntityTombstoneKey('indicator', ind.instance_id));
      if (tomb && ind.entity_rev <= tomb.entityRev) continue;
      if (tomb && snapRev > tomb.deletedAtRev && ind.entity_rev > tomb.entityRev) {
        bucket.tombstones.delete(buildEntityTombstoneKey('indicator', ind.instance_id));
      }
      bucket.indicators.set(ind.instance_id, ind);
    }

    for (const rawAlgo of res.algos ?? []) {
      const algo = normalizeAlgoRecord(rawAlgo);
      if (!algo || algo.deleted_at) continue;
      const tomb = bucket.tombstones.get(buildEntityTombstoneKey('algo', algo.bot_id));
      if (tomb && algo.entity_rev <= tomb.entityRev) continue;
      if (tomb && snapRev > tomb.deletedAtRev && algo.entity_rev > tomb.entityRev) {
        bucket.tombstones.delete(buildEntityTombstoneKey('algo', algo.bot_id));
      }
      bucket.algos.set(algo.bot_id, algo);
    }

    if (snapRev > bucket.lastRev) {
      bucket.lastRev = snapRev;
    }
  }

  private ensureBucket(brokerId: string, accountLogin: number): MutableTenantBucket {
    const normalizedBroker = brokerId.trim().toLowerCase();
    const normalizedLogin = Math.trunc(accountLogin);
    const key = buildTenantKey(normalizedBroker, normalizedLogin);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        tenantKey: key,
        brokerId: normalizedBroker,
        accountLogin: normalizedLogin,
        lastRev: 0,
        scripts: new Map(),
        indicators: new Map(),
        algos: new Map(),
        tombstones: new Map(),
      };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  private toSnapshot(bucket: MutableTenantBucket): TenantSyncStateSnapshot {
    const indicators = Array.from(bucket.indicators.values()).sort((a, b) => a.z_order - b.z_order);
    const scripts = Array.from(bucket.scripts.values());
    const algos = Array.from(bucket.algos.values());
    const tombstones: Record<string, WorkspaceTombstone> = {};
    for (const [k, v] of bucket.tombstones.entries()) {
      tombstones[k] = v;
    }
    return {
      tenantKey: bucket.tenantKey,
      brokerId: bucket.brokerId,
      accountLogin: bucket.accountLogin,
      lastRev: bucket.lastRev,
      scripts,
      indicators,
      algos,
      tombstones,
    };
  }

  private emitIfActive(bucket: MutableTenantBucket): void {
    if (!this.activeTenant) return;
    if (buildTenantKey(this.activeTenant.brokerId, this.activeTenant.accountLogin) !== bucket.tenantKey) {
      return;
    }
    this.emit(this.toSnapshot(bucket));
  }

  private emit(snapshot: TenantSyncStateSnapshot): void {
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber callback errors from sync state updates.
      }
    }
  }

  private requireTenant(override?: WorkspaceTenant): WorkspaceTenant {
    const resolved = override ?? this.activeTenant;
    if (!resolved || !resolved.brokerId?.trim() || !Number.isFinite(resolved.accountLogin) || resolved.accountLogin <= 0) {
      throw new WorkspaceSyncError('NO_TENANT', 'Active (brokerId, accountLogin) tenant required for workspace sync');
    }
    return {
      brokerId: resolved.brokerId.trim().toLowerCase(),
      accountLogin: Math.trunc(resolved.accountLogin),
      baseUrl: resolved.baseUrl ? normalizeWorkspaceBaseUrl(resolved.baseUrl) : this.defaultBaseUrl,
      accessToken: resolved.accessToken ?? this.tokenProvider?.() ?? null,
    };
  }

  private requireFetch(): WorkspaceFetchFn {
    if (!this.fetchFn) {
      throw new WorkspaceSyncError('FETCH_UNAVAILABLE', 'No fetch implementation available');
    }
    return this.fetchFn;
  }

  private buildHeaders(tenant: WorkspaceTenant, jsonBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Origin-Client-ID': this.originClientId,
    };
    if (jsonBody) {
      headers['Content-Type'] = 'application/json';
    }
    if (tenant.accessToken && tenant.accessToken.trim()) {
      headers.Authorization = `Bearer ${tenant.accessToken.trim()}`;
    }
    return headers;
  }

  private async requestJson<T>(
    tenant: WorkspaceTenant,
    path: string,
    init: { method: string; body?: string },
  ): Promise<T> {
    const fetchImpl = this.requireFetch();
    const baseUrl = tenant.baseUrl ?? this.defaultBaseUrl;
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: init.method,
      headers: this.buildHeaders(tenant, Boolean(init.body)),
      ...(init.body ? { body: init.body } : {}),
    });
    if (!response.ok) {
      await this.throwHttpError(response);
    }
    return (await response.json()) as T;
  }

  private async throwHttpError(response: Response): Promise<never> {
    let parsed: Record<string, unknown> = {};
    try {
      const text = await response.text();
      if (text) {
        const jsonVal = JSON.parse(text);
        if (isPlainRecord(jsonVal)) parsed = jsonVal;
      }
    } catch {
      parsed = {};
    }
    const code = typeof parsed.error === 'string'
      ? parsed.error
      : (typeof parsed.code === 'string' ? parsed.code : `HTTP_${response.status}`);
    const message = typeof parsed.message === 'string'
      ? parsed.message
      : `Workspace API request failed (${response.status})`;
    if (response.status === 409) {
      const currentRev = typeof parsed.current_rev === 'number' ? Math.trunc(parsed.current_rev) : null;
      throw new WorkspaceSyncConflictError(code, message, currentRev);
    }
    throw new WorkspaceSyncError(code, message, response.status);
  }

  private assertTenantMatches(tenant: WorkspaceTenant, respBrokerId?: string, respLogin?: number): void {
    if (respBrokerId && respBrokerId.trim().toLowerCase() !== tenant.brokerId.trim().toLowerCase()) {
      throw new WorkspaceSyncError('TENANT_MISMATCH', `Expected broker ${tenant.brokerId}, got ${respBrokerId}`);
    }
    if (typeof respLogin === 'number' && Number.isFinite(respLogin) && Math.trunc(respLogin) !== tenant.accountLogin) {
      throw new WorkspaceSyncError('ACCOUNT_MISMATCH', `Expected account ${tenant.accountLogin}, got ${respLogin}`);
    }
  }
}

const SUBPANE_BUILTIN_INDICATOR_IDS = new Set([
  'adx',
  'rsi',
  'macd',
  'stoch',
  'stochastic',
  'cci',
  'atr',
  'demarker',
  'momentum',
  'bears_power',
  'bearspower',
  'bulls_power',
  'bullspower',
  'mfi',
  'moneyflowindex',
  'obv',
  'onbalancevolume',
  'ad',
  'accumulationdistribution',
  'force_index',
  'forceindex',
  'rvi',
  'osma',
  'stddev',
  'standarddeviation',
  'ao',
  'awesomeoscillator',
  'ac',
  'acceleratoroscillator',
  'gator',
  'gatoroscillator',
  'bwmfi',
  'marketfacilitationindex',
  'wpr',
  'williamsr',
  'volumes',
]);

export interface ActiveSessionCaptureLike {
  readonly session: {
    readonly brokerId: string;
    readonly accountLogin: number | string;
    readonly apiBase?: string;
  };
  readonly credentials?: {
    readonly accessToken?: string | null;
  };
}

export function resolveIndicatorPaneId(indicatorId: string, explicitOverlay?: boolean): string {
  if (explicitOverlay === true) return 'main';
  if (explicitOverlay === false) return `sub-${indicatorId}`;
  return SUBPANE_BUILTIN_INDICATOR_IDS.has(indicatorId.trim().toLowerCase())
    ? `sub-${indicatorId.trim().toLowerCase()}`
    : 'main';
}

export function bindWorkspaceTenantFromSession(
  capture: ActiveSessionCaptureLike | null | undefined,
  client: WorkspaceSyncClient = workspaceSyncClient,
): TenantSyncStateSnapshot | null {
  const parsedLogin = capture?.session?.accountLogin !== undefined
    ? Number(capture.session.accountLogin)
    : NaN;
  if (!capture?.session?.brokerId || !Number.isFinite(parsedLogin) || parsedLogin <= 0) {
    return null;
  }
  return client.setActiveTenant({
    brokerId: capture.session.brokerId,
    accountLogin: Math.trunc(parsedLogin),
    baseUrl: capture.session.apiBase,
    accessToken: capture.credentials?.accessToken ?? null,
  });
}

export function buildIndicatorSyncInputFromEditState(params: {
  readonly metaId: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly instanceId?: string;
  readonly scriptId?: string | null;
  readonly values: Record<string, unknown>;
  readonly styleLines?: unknown;
  readonly levels?: unknown;
  readonly visualization?: { readonly allTimeframes?: boolean } | null;
  readonly existing?: WorkspaceIndicator | null;
}): UpsertWorkspaceIndicatorInput {
  const allTimeframes = params.visualization?.allTimeframes === true;
  const scopeMode: WorkspaceScopeMode = allTimeframes ? 'symbol_all_tf' : 'symbol_tf';
  const paneId = params.existing?.pane_id || resolveIndicatorPaneId(params.metaId);
  const scriptId = params.scriptId ?? params.existing?.script_id ?? null;

  return {
    instanceId: params.instanceId || params.existing?.instance_id,
    symbol: params.symbol,
    timeframe: allTimeframes ? '*' : params.timeframe,
    scopeMode,
    ...(scriptId ? { scriptId } : { builtinId: params.metaId }),
    paneId,
    inputsJson: { ...params.values },
    styleJson: {
      lines: params.styleLines ?? [],
      levels: params.levels ?? [],
      visualization: params.visualization ?? {},
    },
    visible: params.existing?.visible ?? true,
    zOrder: params.existing?.z_order ?? 0,
    ...(typeof params.existing?.entity_rev === 'number'
      ? { baseEntityRev: params.existing.entity_rev }
      : {}),
  };
}

export const workspaceSyncClient = new WorkspaceSyncClient();

export default workspaceSyncClient;
