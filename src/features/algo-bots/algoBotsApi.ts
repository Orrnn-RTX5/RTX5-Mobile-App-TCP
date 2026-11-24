// =============================================================================
// FILE: src/features/algo-bots/algoBotsApi.ts
// PURPOSE: Tenant-scoped client, state controller, e-Consent gate, EventKind=8
//   delta/tombstone synchronizer, and MT5 Backtest Report / 2D Heatmap parser
//   for Mobile Live Algo Bots (`STEP-22` / `STEP-24`).
// ARCHITECTURE:
//   - Zero React Native or Expo runtime imports so this module executes cleanly
//     in both the React Native bundle and headless `node --test` (`tsx`) runs.
//   - Strict `(brokerId, accountLogin)` isolation: switching accounts or logging
//     out immediately aborts in-flight HTTP requests and wipes bots, logs,
//     consent state, tombstones, and cached scripts.
//   - Connects to loopback `http://127.0.0.1:18404` when running against the
//     local Go bridge, or delegates to the authenticated broker `/api/v2` HTTP
//     client bound at runtime.
// =============================================================================

export const DEFAULT_LOCAL_BRIDGE_ORIGIN = 'http://127.0.0.1:18404';
export const DEFAULT_LOCAL_BRIDGE_PORT = '18404';
export const ALGO_CONSENT_WAIVER_VERSION = '2026-11-v1';

export const MAX_BOT_LOGS = 200;
export const MAX_REPORT_EQUITY_POINTS = 240;
export const MAX_REPORT_TRADES = 500;
export const MAX_HEATMAP_AXIS = 48;
export const TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const ALGO_RISK_WAIVER_CLAUSES = [
  'Automated trading scripts execute orders 24/7 on server-side workers without per-order confirmation.',
  'Historical backtests and simulated spreads may differ from live execution, slippage, and broker freeze_level rules.',
  'You remain solely responsible for script logic, risk limits, stop-loss sizing, and monitoring active bots.',
  'Circuit breakers, broker policy, or Kill Switch commands can halt or terminate bots immediately at any time.',
] as const;

export type AlgoBotStatus =
  | 'stopped'
  | 'running'
  | 'paused_divergence'
  | 'circuit_open'
  | 'killed';

export type AlgoBotAction = 'start' | 'stop' | 'kill';

export type AccountEnvironmentKind = 'demo' | 'real' | 'contest' | 'unknown';

export interface AlgoTenantScope {
  readonly brokerId: string;
  readonly accountLogin: number;
  readonly accountType?: AccountEnvironmentKind;
  readonly investor?: boolean;
  readonly apiBase?: string | null;
  readonly algoLiveAccountsEnabled?: boolean;
  readonly algoTradingLicensed?: boolean;
  readonly maxLiveBots?: number;
}

export interface NormalizedAlgoTenantScope {
  readonly brokerId: string;
  readonly normalizedBrokerId: string;
  readonly accountLogin: number;
  readonly scopeKey: string;
  readonly accountType: AccountEnvironmentKind;
  readonly investor: boolean;
  readonly apiBase: string | null;
  readonly algoLiveAccountsEnabled: boolean;
  readonly algoTradingLicensed: boolean;
  readonly maxLiveBots: number | null;
}

export interface AlgoScriptSummary {
  readonly scriptId: string;
  readonly name: string;
  readonly mode: string;
  readonly rx5Sha256: string;
  readonly version: number;
  readonly entityRev: number;
  readonly updatedAt: string;
}

export interface AlgoBotInstance {
  readonly botId: string;
  readonly brokerId: string;
  readonly accountLogin: number;
  readonly scriptId: string;
  readonly scriptName: string;
  readonly rx5Sha256: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly inputs: Record<string, unknown>;
  readonly riskLimits: Record<string, unknown>;
  readonly status: AlgoBotStatus;
  readonly magicNumber: number;
  readonly entityRev: number;
  readonly rev: number;
  readonly runnerEpoch: number | null;
  readonly lastHeartbeatAt: string | null;
  readonly lastOrderAt: string | null;
  readonly errorReason: string | null;
  readonly deletedAt: string | null;
  readonly updatedAt: string;
}

export interface AlgoBotLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly level: 'info' | 'warn' | 'error';
  readonly botId: string | null;
  readonly scriptId: string | null;
  readonly rx5Sha256: string | null;
  readonly magicNumber: number | null;
  readonly entityRev: number | null;
  readonly runnerEpoch: number | null;
  readonly action: string;
  readonly message: string;
}

export interface AlgoConsentState {
  readonly status: 'unknown' | 'required' | 'accepted';
  readonly waiverVersion: string;
  readonly acceptedAt: string | null;
  readonly waiverText: string | null;
  readonly algoLiveAccountsEnabled: boolean;
  readonly loading: boolean;
  readonly submitting: boolean;
  readonly error: string | null;
}

export interface AlgoWorkspaceTombstone {
  readonly botId: string;
  readonly rev: number;
  readonly entityRev: number;
  readonly deletedAt: string;
  readonly recordedAtMs: number;
}

export interface WorkspaceSyncDeltaWire {
  readonly kind?: string;
  readonly broker_id?: string;
  readonly brokerId?: string;
  readonly account_login?: number | string;
  readonly accountLogin?: number | string;
  readonly rev?: number;
  readonly entity_type?: string;
  readonly entityType?: string;
  readonly entity_id?: string;
  readonly entityId?: string;
  readonly op?: string;
  readonly entity_rev?: number;
  readonly entityRev?: number;
  readonly payload?: unknown;
  readonly origin_client_id?: string;
  readonly originClientId?: string;
  readonly deleted_at?: string | null;
  readonly deletedAt?: string | null;
  readonly created_at?: string;
  readonly createdAt?: string;
}

export interface AlgoWorkspaceErrorInfo {
  readonly code:
    | 'UNAUTHENTICATED'
    | 'INVESTOR_READ_ONLY'
    | 'DEMO_ONLY_REQUIRED'
    | 'CONSENT_REQUIRED'
    | 'BOT_KILLED'
    | 'REVISION_CONFLICT'
    | 'ENTITY_DELETED'
    | 'FULL_RESYNC_REQUIRED'
    | 'LICENSE_DISABLED'
    | 'TENANT_MISMATCH'
    | 'NETWORK_ERROR'
    | 'HTTP_ERROR';
  readonly message: string;
  readonly httpStatus?: number;
  readonly botId?: string;
  readonly currentEntityRev?: number;
}

export interface AlgoBotsWorkspaceState {
  readonly scope: NormalizedAlgoTenantScope | null;
  readonly originClientId: string;
  readonly revision: number;
  readonly retentionDays: number;
  readonly syncOriginLabel: string;
  readonly syncing: boolean;
  readonly hasLoadedSnapshot: boolean;
  readonly pendingBotIds: Readonly<Record<string, AlgoBotAction | 'delete'>>;
  readonly pendingStartBotId: string | null;
  readonly consentModalVisible: boolean;
  readonly bots: readonly AlgoBotInstance[];
  readonly scripts: Readonly<Record<string, AlgoScriptSummary>>;
  readonly consent: AlgoConsentState;
  readonly logs: readonly AlgoBotLogEntry[];
  readonly reports: readonly Mt5BacktestReport[];
  readonly lastSyncedAt: string | null;
  readonly lastError: AlgoWorkspaceErrorInfo | null;
}

export interface AlgoHttpRequestOptions {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly v2Path: string;
  readonly directUrl: string;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

export type AlgoHttpTransport = (options: AlgoHttpRequestOptions) => Promise<Response>;

export interface AlgoBotsClientOptions {
  readonly originClientId?: string;
  readonly transport?: AlgoHttpTransport;
  readonly now?: () => number;
  readonly fetchImpl?: typeof fetch;
  readonly getAuthToken?: () => string | null;
}

// -----------------------------------------------------------------------------
// MT5 Backtest Report & 2D Optimization Heatmap Viewer Types (Read-Only)
// -----------------------------------------------------------------------------

export interface Mt5EquityPoint {
  readonly index: number;
  readonly timeLabel: string;
  readonly balance: number;
  readonly equity: number;
  readonly drawdownPct: number;
}

export interface Mt5HeatmapCell {
  readonly x: number;
  readonly y: number;
  readonly value: number;
  readonly passIndex: number;
  readonly inSampleScore: number | null;
  readonly outOfSampleScore: number | null;
  readonly totalTrades: number | null;
  readonly profit: number | null;
  readonly drawdownPct: number | null;
  readonly isBest: boolean;
  readonly isOutlier: boolean;
}

export interface Mt5SplitSummary {
  readonly label: string;
  readonly totalNetProfit: number;
  readonly profitFactor: number;
  readonly recoveryFactor: number;
  readonly sharpeRatio: number;
  readonly equityDrawdownRelativePct: number;
  readonly totalTrades: number;
}

export interface Mt5OptimizationHeatmap {
  readonly xParam: string;
  readonly yParam: string;
  readonly metricLabel: string;
  readonly xValues: readonly number[];
  readonly yValues: readonly number[];
  readonly minValue: number;
  readonly maxValue: number;
  readonly cells: readonly Mt5HeatmapCell[];
  readonly forwardSplitRatio: number | null;
  readonly inSampleSummary: Mt5SplitSummary | null;
  readonly outOfSampleSummary: Mt5SplitSummary | null;
}

export interface Mt5ReportTradeItem {
  readonly id: string;
  readonly side: 'BUY' | 'SELL';
  readonly symbol: string;
  readonly volume: number;
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly openTime: string;
  readonly closeTime: string;
  readonly netProfit: number;
  readonly commission: number;
  readonly swap: number;
  readonly slippage: number;
  readonly holdingSeconds: number;
  readonly mae: number;
  readonly mfe: number;
  readonly comment: string;
}

export interface Mt5BacktestMetrics {
  readonly initialDeposit: number;
  readonly totalNetProfit: number;
  readonly totalProfitPct: number;
  readonly grossProfit: number;
  readonly grossLoss: number;
  readonly balanceDrawdownAbsolute: number;
  readonly balanceDrawdownMaximalAmount: number;
  readonly balanceDrawdownMaximalPct: number;
  readonly balanceDrawdownRelativePct: number;
  readonly balanceDrawdownRelativeAmount: number;
  readonly equityDrawdownAbsolute: number;
  readonly equityDrawdownMaximalAmount: number;
  readonly equityDrawdownMaximalPct: number;
  readonly equityDrawdownRelativePct: number;
  readonly equityDrawdownRelativeAmount: number;
  readonly profitFactor: number;
  readonly expectedPayoff: number;
  readonly recoveryFactor: number;
  readonly sharpeRatio: number;
  readonly ahprPct: number;
  readonly ghprPct: number;
  readonly lrCorrelation: number;
  readonly lrStandardError: number;
  readonly onTesterResult: number;
  readonly marginLevelMinPct: number;
  readonly zScore: number;
  readonly zScoreConfidencePct: number;
  readonly totalTrades: number;
  readonly totalDeals: number;
  readonly shortTradesCount: number;
  readonly shortTradesWonPct: number;
  readonly longTradesCount: number;
  readonly longTradesWonPct: number;
  readonly profitTradesCount: number;
  readonly profitTradesPct: number;
  readonly lossTradesCount: number;
  readonly lossTradesPct: number;
  readonly largestProfitTrade: number;
  readonly largestLossTrade: number;
  readonly averageProfitTrade: number;
  readonly averageLossTrade: number;
  readonly maxConsecutiveWinsCount: number;
  readonly maxConsecutiveWinsMoney: number;
  readonly maxConsecutiveLossesCount: number;
  readonly maxConsecutiveLossesMoney: number;
  readonly maximalConsecutiveProfitMoney: number;
  readonly maximalConsecutiveProfitCount: number;
  readonly maximalConsecutiveLossMoney: number;
  readonly maximalConsecutiveLossCount: number;
  readonly averageConsecutiveWins: number;
  readonly averageConsecutiveLosses: number;
  readonly averageHoldingSeconds: number;
  readonly minHoldingSeconds: number;
  readonly maxHoldingSeconds: number;
  readonly totalCommission: number;
  readonly totalSwap: number;
  readonly totalSlippage: number;
  readonly averageMae: number;
  readonly averageMfe: number;
}

export interface Mt5BacktestReport {
  readonly reportId: string;
  readonly brokerId: string | null;
  readonly accountLogin: number | null;
  readonly scriptId: string;
  readonly scriptName: string;
  readonly rx5Sha256: string;
  readonly symbol: string;
  readonly timeframe: string;
  readonly periodLabel: string;
  readonly modelingMode: string;
  readonly depositCurrency: string;
  readonly leverage: number;
  readonly marginMode: string;
  readonly isDemoReport: boolean;
  readonly freezeLevel: number;
  readonly freezeLevelParityWarning: boolean;
  readonly parityNotice: string | null;
  readonly createdAt: string;
  readonly metrics: Mt5BacktestMetrics;
  readonly equityCurve: readonly Mt5EquityPoint[];
  readonly rawEquityPointCount: number;
  readonly trades: readonly Mt5ReportTradeItem[];
  readonly rawTradeCount: number;
  readonly heatmap: Mt5OptimizationHeatmap | null;
}

// -----------------------------------------------------------------------------
// Runtime Adapter Registration (for RN UI without polluting Node test imports)
// -----------------------------------------------------------------------------

export interface AlgoBotsRuntimeAdapter {
  readonly transport?: AlgoHttpTransport;
  readonly getScope?: () => AlgoTenantScope | null;
  readonly subscribeScope?: (listener: (scope: AlgoTenantScope | null) => void) => () => void;
}

let registeredRuntimeAdapter: AlgoBotsRuntimeAdapter | null = null;

// -----------------------------------------------------------------------------
// Pure Helper Utilities
// -----------------------------------------------------------------------------

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '10.0.2.2']);
const VALID_BOT_STATUSES = new Set<AlgoBotStatus>([
  'stopped',
  'running',
  'paused_divergence',
  'circuit_open',
  'killed',
]);

let originCounter = 0;

function generateOriginClientId(): string {
  originCounter += 1;
  try {
    const g = globalThis as { crypto?: { randomUUID?: () => string } };
    if (g.crypto && typeof g.crypto.randomUUID === 'function') {
      return `mob-${g.crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below.
  }
  return `mob-${Date.now().toString(36)}-${originCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function pickString(record: Record<string, unknown>, keys: readonly string[], fallback = ''): string {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return fallback;
}

function pickOptionalString(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function pickNumber(record: Record<string, unknown>, keys: readonly string[], fallback = 0): number {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim()) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return fallback;
}

function pickInt(record: Record<string, unknown>, keys: readonly string[], fallback = 0): number {
  return Math.trunc(pickNumber(record, keys, fallback));
}

function pickBoolean(record: Record<string, unknown>, keys: readonly string[]): boolean | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    if (typeof val === 'string') {
      const low = val.trim().toLowerCase();
      if (low === 'true' || low === '1' || low === 'yes') return true;
      if (low === 'false' || low === '0' || low === 'no') return false;
    }
  }
  return undefined;
}

function pickJsonObject(record: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  for (const key of keys) {
    const val = record[key];
    const obj = asRecord(val);
    if (obj) return obj;
    if (typeof val === 'string' && val.trim().startsWith('{')) {
      try {
        const parsed = asRecord(JSON.parse(val));
        if (parsed) return parsed;
      } catch {
        // Ignore malformed stringified JSON.
      }
    }
  }
  return {};
}

export function resolveLocalBridgeOrigin(apiBase?: string | null): string | null {
  const raw = typeof apiBase === 'string' ? apiBase.trim() : '';
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(host)) {
      return null;
    }
    const protocol = parsed.protocol === 'https:' ? 'https:' : 'http:';
    const port = parsed.port || DEFAULT_LOCAL_BRIDGE_PORT;
    return `${protocol}//${parsed.hostname}:${port}`;
  } catch {
    return null;
  }
}

export function resolveWorkspaceOrigin(apiBase?: string | null): string {
  const local = resolveLocalBridgeOrigin(apiBase);
  if (local) return local;

  const raw = typeof apiBase === 'string' ? apiBase.trim() : '';
  if (raw) {
    try {
      const parsed = new URL(raw);
      return parsed.origin;
    } catch {
      // Fall through to local bridge default.
    }
  }
  return DEFAULT_LOCAL_BRIDGE_ORIGIN;
}

export function buildWorkspaceV2Path(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return normalized.startsWith('/api/v2') ? normalized.slice('/api/v2'.length) || '/' : normalized;
}

export function buildDirectWorkspaceV2Url(origin: string, path: string): string {
  const base = origin.replace(/\/+$/, '');
  const subPath = buildWorkspaceV2Path(path);
  return `${base}/api/v2${subPath}`;
}

export function normalizeAlgoTenantScope(scope: AlgoTenantScope | null | undefined): NormalizedAlgoTenantScope | null {
  if (!scope) return null;
  const rawBroker = typeof scope.brokerId === 'string' ? scope.brokerId.trim() : '';
  const login =
    typeof scope.accountLogin === 'number' && Number.isSafeInteger(scope.accountLogin) && scope.accountLogin > 0
      ? scope.accountLogin
      : Number.NaN;
  if (!rawBroker || !Number.isFinite(login)) {
    return null;
  }
  const normalizedBrokerId = rawBroker.toLowerCase();
  const accountType: AccountEnvironmentKind =
    scope.accountType === 'demo' || scope.accountType === 'real' || scope.accountType === 'contest'
      ? scope.accountType
      : 'unknown';

  return {
    brokerId: rawBroker,
    normalizedBrokerId,
    accountLogin: login,
    scopeKey: `${encodeURIComponent(normalizedBrokerId)}:${login}`,
    accountType,
    investor: Boolean(scope.investor),
    apiBase: typeof scope.apiBase === 'string' && scope.apiBase.trim() ? scope.apiBase.trim() : null,
    algoLiveAccountsEnabled: Boolean(scope.algoLiveAccountsEnabled),
    algoTradingLicensed: scope.algoTradingLicensed ?? true,
    maxLiveBots:
      typeof scope.maxLiveBots === 'number' && Number.isFinite(scope.maxLiveBots) && scope.maxLiveBots >= 0
        ? Math.trunc(scope.maxLiveBots)
        : null,
  };
}

export function doesPayloadMatchScope(
  payload: { broker_id?: unknown; brokerId?: unknown; account_login?: unknown; accountLogin?: unknown },
  scope: NormalizedAlgoTenantScope,
): boolean {
  const rawBroker = typeof payload.broker_id === 'string'
    ? payload.broker_id
    : typeof payload.brokerId === 'string'
      ? payload.brokerId
      : '';
  const trimmedBroker = rawBroker.trim().toLowerCase();
  if (trimmedBroker && trimmedBroker !== scope.normalizedBrokerId) {
    return false;
  }

  const rawLogin = payload.account_login ?? payload.accountLogin;
  if (rawLogin !== undefined && rawLogin !== null && String(rawLogin).trim() !== '') {
    const parsedLogin = typeof rawLogin === 'number' ? rawLogin : Number(rawLogin);
    if (!Number.isSafeInteger(parsedLogin) || parsedLogin !== scope.accountLogin) {
      return false;
    }
  }

  return true;
}

function normalizeBotStatus(rawStatus: string): AlgoBotStatus {
  const clean = rawStatus.trim().toLowerCase();
  if (VALID_BOT_STATUSES.has(clean as AlgoBotStatus)) {
    return clean as AlgoBotStatus;
  }
  return 'stopped';
}

export function normalizeAlgoScript(raw: unknown): AlgoScriptSummary | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const scriptId = pickString(rec, ['script_id', 'scriptId']).toLowerCase();
  if (!scriptId) return null;
  return {
    scriptId,
    name: pickString(rec, ['name', 'script_name', 'scriptName'], scriptId.slice(0, 8)),
    mode: pickString(rec, ['mode'], 'algo').toLowerCase(),
    rx5Sha256: pickString(rec, ['rx5_sha256', 'rx5Sha256']).toLowerCase(),
    version: pickInt(rec, ['version'], 1),
    entityRev: pickInt(rec, ['entity_rev', 'entityRev', 'version'], 1),
    updatedAt: pickString(rec, ['updated_at', 'updatedAt'], ''),
  };
}

export function normalizeAlgoBot(
  raw: unknown,
  scriptsById: Readonly<Record<string, AlgoScriptSummary>>,
  fallbackScope: NormalizedAlgoTenantScope,
): AlgoBotInstance | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  if (!doesPayloadMatchScope(rec, fallbackScope)) {
    return null;
  }

  const botId = pickString(rec, ['bot_id', 'botId', 'entity_id', 'entityId']).toLowerCase();
  if (!botId) return null;

  const scriptId = pickString(rec, ['script_id', 'scriptId']).toLowerCase();
  const scriptMeta = scriptId ? scriptsById[scriptId] : undefined;
  const riskLimits = pickJsonObject(rec, ['risk_limits_json', 'riskLimitsJson', 'risk_limits', 'riskLimits']);
  const inputs = pickJsonObject(rec, ['inputs_json', 'inputsJson', 'inputs']);

  const runnerEpochNum = pickNumber(rec, ['runner_epoch', 'runnerEpoch'], Number.NaN);
  const metaEpochNum = pickNumber(riskLimits, ['runner_epoch', 'runnerEpoch'], Number.NaN);
  const runnerEpoch = Number.isFinite(runnerEpochNum)
    ? Math.trunc(runnerEpochNum)
    : Number.isFinite(metaEpochNum)
      ? Math.trunc(metaEpochNum)
      : null;

  return {
    botId,
    brokerId: pickString(rec, ['broker_id', 'brokerId'], fallbackScope.brokerId),
    accountLogin: pickInt(rec, ['account_login', 'accountLogin'], fallbackScope.accountLogin),
    scriptId,
    scriptName: pickString(
      rec,
      ['script_name', 'scriptName', 'name'],
      scriptMeta?.name || (scriptId ? `Script ${scriptId.slice(0, 8)}` : `Bot ${botId.slice(0, 8)}`),
    ),
    rx5Sha256: pickString(rec, ['rx5_sha256', 'rx5Sha256'], scriptMeta?.rx5Sha256 || '').toLowerCase(),
    symbol: pickString(rec, ['symbol'], 'UNKNOWN').toUpperCase(),
    timeframe: pickString(rec, ['timeframe'], 'M1'),
    inputs,
    riskLimits,
    status: normalizeBotStatus(pickString(rec, ['status'], 'stopped')),
    magicNumber: pickInt(rec, ['magic_number', 'magicNumber'], 0),
    entityRev: Math.max(1, pickInt(rec, ['entity_rev', 'entityRev'], 1)),
    rev: Math.max(0, pickInt(rec, ['rev'], 0)),
    runnerEpoch,
    lastHeartbeatAt: pickOptionalString(rec, ['last_heartbeat_at', 'lastHeartbeatAt']),
    lastOrderAt: pickOptionalString(rec, ['last_order_at', 'lastOrderAt']),
    errorReason: pickOptionalString(rec, ['error_reason', 'errorReason', 'circuit_reason', 'circuitReason']),
    deletedAt: pickOptionalString(rec, ['deleted_at', 'deletedAt']),
    updatedAt: pickString(rec, ['updated_at', 'updatedAt'], ''),
  };
}

function sortBotsDeterministically(bots: AlgoBotInstance[]): AlgoBotInstance[] {
  const statusRank: Record<AlgoBotStatus, number> = {
    running: 0,
    paused_divergence: 1,
    circuit_open: 2,
    stopped: 3,
    killed: 4,
  };
  return bots.sort((a, b) => {
    const rankDiff = statusRank[a.status] - statusRank[b.status];
    if (rankDiff !== 0) return rankDiff;
    const symDiff = a.symbol.localeCompare(b.symbol);
    if (symDiff !== 0) return symDiff;
    return a.botId.localeCompare(b.botId);
  });
}

function defaultConsentState(scope: NormalizedAlgoTenantScope | null): AlgoConsentState {
  return {
    status: 'unknown',
    waiverVersion: ALGO_CONSENT_WAIVER_VERSION,
    acceptedAt: null,
    waiverText: null,
    algoLiveAccountsEnabled: scope?.algoLiveAccountsEnabled ?? false,
    loading: false,
    submitting: false,
    error: null,
  };
}

export class AlgoWorkspaceError extends Error {
  readonly info: AlgoWorkspaceErrorInfo;

  constructor(info: AlgoWorkspaceErrorInfo) {
    super(info.message);
    this.name = 'AlgoWorkspaceError';
    this.info = info;
  }
}

async function parseErrorResponse(response: Response): Promise<{
  code: string;
  message: string;
  currentEntityRev?: number;
}> {
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    rawText = '';
  }

  if (rawText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const code = pickString(parsed, ['error', 'code'], `HTTP_${response.status}`).toUpperCase();
      const message = pickString(parsed, ['message', 'detail', 'error'], `HTTP ${response.status}`);
      const revRaw = pickNumber(parsed, ['current_entity_rev', 'currentEntityRev', 'current_rev'], Number.NaN);
      return {
        code,
        message,
        ...(Number.isFinite(revRaw) ? { currentEntityRev: Math.trunc(revRaw) } : {}),
      };
    } catch {
      // Fall through to status text.
    }
  }

  return {
    code: `HTTP_${response.status}`,
    message: rawText.trim() || `HTTP Error ${response.status}`,
  };
}

function mapServerErrorToInfo(
  status: number,
  parsed: { code: string; message: string; currentEntityRev?: number },
  botId?: string,
): AlgoWorkspaceErrorInfo {
  if (status === 401 || parsed.code === 'UNAUTHORIZED') {
    return { code: 'UNAUTHENTICATED', message: parsed.message, httpStatus: status, botId };
  }
  if (status === 403 && parsed.code === 'INVESTOR_READ_ONLY') {
    return { code: 'INVESTOR_READ_ONLY', message: parsed.message, httpStatus: status, botId };
  }
  if (parsed.code === 'CONSENT_REQUIRED') {
    return { code: 'CONSENT_REQUIRED', message: parsed.message, httpStatus: status, botId };
  }
  if (parsed.code === 'DEMO_ONLY_REQUIRED' || parsed.code === 'LIVE_ALGO_DISABLED') {
    return { code: 'DEMO_ONLY_REQUIRED', message: parsed.message, httpStatus: status, botId };
  }
  if (parsed.code === 'LICENSE_DISABLED' || parsed.code === 'ALGO_LICENSE_REQUIRED') {
    return { code: 'LICENSE_DISABLED', message: parsed.message, httpStatus: status, botId };
  }
  if (status === 410 || parsed.code === 'FULL_RESYNC_REQUIRED') {
    return { code: 'FULL_RESYNC_REQUIRED', message: parsed.message, httpStatus: status, botId };
  }
  if (status === 409) {
    if (parsed.code === 'BOT_KILLED') {
      return { code: 'BOT_KILLED', message: parsed.message, httpStatus: status, botId };
    }
    if (parsed.code === 'ENTITY_DELETED') {
      return { code: 'ENTITY_DELETED', message: parsed.message, httpStatus: status, botId };
    }
    return {
      code: 'REVISION_CONFLICT',
      message: parsed.message,
      httpStatus: status,
      botId,
      currentEntityRev: parsed.currentEntityRev,
    };
  }
  return { code: 'HTTP_ERROR', message: parsed.message, httpStatus: status, botId };
}

// -----------------------------------------------------------------------------
// MT5 Backtest Report & 2D Optimization Heatmap Parser
// -----------------------------------------------------------------------------

function downsampleEquityCurve(points: Mt5EquityPoint[], maxPoints: number): Mt5EquityPoint[] {
  if (points.length <= maxPoints) return points;
  if (maxPoints < 4) return points.slice(0, maxPoints);

  const result: Mt5EquityPoint[] = [points[0]];
  const innerCount = points.length - 2;
  const bucketCount = Math.floor((maxPoints - 2) / 2);
  const step = innerCount / bucketCount;

  for (let b = 0; b < bucketCount; b += 1) {
    const start = 1 + Math.floor(b * step);
    const end = Math.min(points.length - 1, 1 + Math.floor((b + 1) * step));
    if (start >= end) continue;

    let minPt = points[start];
    let maxPt = points[start];
    for (let i = start + 1; i < end; i += 1) {
      if (points[i].equity < minPt.equity) minPt = points[i];
      if (points[i].equity > maxPt.equity) maxPt = points[i];
    }
    if (minPt === maxPt) {
      result.push(minPt);
    } else if (minPt.index <= maxPt.index) {
      result.push(minPt, maxPt);
    } else {
      result.push(maxPt, minPt);
    }
  }

  result.push(points[points.length - 1]);
  return result.slice(0, maxPoints);
}

function parseSplitSummary(raw: unknown, defaultLabel: string): Mt5SplitSummary | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  return {
    label: pickString(rec, ['label', 'split'], defaultLabel),
    totalNetProfit: pickNumber(rec, ['total_net_profit', 'totalNetProfit', 'net_profit', 'netProfit', 'profit'], 0),
    profitFactor: pickNumber(rec, ['profit_factor', 'profitFactor'], 0),
    recoveryFactor: pickNumber(rec, ['recovery_factor', 'recoveryFactor'], 0),
    sharpeRatio: pickNumber(rec, ['sharpe_ratio', 'sharpeRatio', 'sharpe'], 0),
    equityDrawdownRelativePct: pickNumber(rec, ['equity_drawdown_relative_pct', 'equityDrawdownRelativePct', 'max_dd_pct', 'drawdown_pct'], 0),
    totalTrades: pickInt(rec, ['total_trades', 'totalTrades', 'trades'], 0),
  };
}

export function parseOptimizationHeatmap(input: unknown): Mt5OptimizationHeatmap | null {
  const rec = asRecord(input);
  if (!rec) return null;

  const rawCells = Array.isArray(rec.cells)
    ? rec.cells
    : Array.isArray(rec.passes)
      ? rec.passes
      : null;
  if (!rawCells || rawCells.length === 0) return null;

  const parsedCells: Mt5HeatmapCell[] = [];
  const xSet = new Set<number>();
  const ySet = new Set<number>();
  let minValue = Number.POSITIVE_INFINITY;
  let maxValue = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < rawCells.length; i += 1) {
    const c = asRecord(rawCells[i]);
    if (!c) continue;
    const x = pickNumber(c, ['x', 'x_value', 'xValue', 'param_x'], Number.NaN);
    const y = pickNumber(c, ['y', 'y_value', 'yValue', 'param_y'], Number.NaN);
    const value = pickNumber(c, ['value', 'score', 'metric', 'fitness', 'recovery_factor', 'profit'], Number.NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(value)) continue;

    xSet.add(x);
    ySet.add(y);
    if (value < minValue) minValue = value;
    if (value > maxValue) maxValue = value;

    const isVal = pickNumber(c, ['in_sample_score', 'inSampleScore', 'is_score'], Number.NaN);
    const oosVal = pickNumber(c, ['out_of_sample_score', 'outOfSampleScore', 'oos_score'], Number.NaN);
    const tradesVal = pickNumber(c, ['total_trades', 'totalTrades', 'trades'], Number.NaN);
    const profitVal = pickNumber(c, ['profit', 'net_profit', 'netProfit'], Number.NaN);
    const ddVal = pickNumber(c, ['drawdown_pct', 'drawdownPct', 'max_dd_pct'], Number.NaN);

    parsedCells.push({
      x,
      y,
      value,
      passIndex: pickInt(c, ['pass_index', 'passIndex', 'pass'], i + 1),
      inSampleScore: Number.isFinite(isVal) ? isVal : null,
      outOfSampleScore: Number.isFinite(oosVal) ? oosVal : null,
      totalTrades: Number.isFinite(tradesVal) ? Math.trunc(tradesVal) : null,
      profit: Number.isFinite(profitVal) ? profitVal : null,
      drawdownPct: Number.isFinite(ddVal) ? ddVal : null,
      isBest: Boolean(pickBoolean(c, ['is_best', 'isBest'])),
      isOutlier: Boolean(pickBoolean(c, ['is_outlier', 'isOutlier'])),
    });
  }

  if (parsedCells.length === 0) return null;

  const xValues = Array.from(xSet).sort((a, b) => a - b).slice(0, MAX_HEATMAP_AXIS);
  const yValues = Array.from(ySet).sort((a, b) => a - b).slice(0, MAX_HEATMAP_AXIS);
  const allowedX = new Set(xValues);
  const allowedY = new Set(yValues);
  const cappedCells = parsedCells.filter((c) => allowedX.has(c.x) && allowedY.has(c.y));

  if (!cappedCells.some((c) => c.isBest)) {
    let bestIdx = 0;
    for (let i = 1; i < cappedCells.length; i += 1) {
      if (cappedCells[i].value > cappedCells[bestIdx].value) {
        bestIdx = i;
      }
    }
    if (cappedCells[bestIdx]) {
      cappedCells[bestIdx] = { ...cappedCells[bestIdx], isBest: true };
    }
  }

  const ratioRaw = pickNumber(rec, ['forward_split_ratio', 'forwardSplitRatio', 'in_sample_ratio'], Number.NaN);

  return {
    xParam: pickString(rec, ['x_param', 'xParam', 'param_x_name'], 'Param X'),
    yParam: pickString(rec, ['y_param', 'yParam', 'param_y_name'], 'Param Y'),
    metricLabel: pickString(rec, ['metric_label', 'metricLabel', 'criterion'], 'Recovery Factor'),
    xValues,
    yValues,
    minValue: Number.isFinite(minValue) ? minValue : 0,
    maxValue: Number.isFinite(maxValue) ? maxValue : 0,
    cells: cappedCells,
    forwardSplitRatio: Number.isFinite(ratioRaw) && ratioRaw > 0 && ratioRaw < 1 ? ratioRaw : null,
    inSampleSummary: parseSplitSummary(rec.in_sample_summary ?? rec.inSampleSummary, 'In-Sample'),
    outOfSampleSummary: parseSplitSummary(rec.out_of_sample_summary ?? rec.outOfSampleSummary, 'Out-of-Sample'),
  };
}

export function parseMt5BacktestReport(input: unknown): Mt5BacktestReport {
  let rootUnknown = input;
  if (typeof rootUnknown === 'string') {
    const trimmed = rootUnknown.trim();
    if (!trimmed) {
      throw new Error('Backtest report payload is empty.');
    }
    rootUnknown = JSON.parse(trimmed);
  }

  const root = asRecord(rootUnknown);
  if (!root) {
    throw new Error('Backtest report must be a JSON object.');
  }

  const metricsRec = asRecord(root.metrics) ?? asRecord(root.summary) ?? root;
  const initialDeposit = pickNumber(metricsRec, ['initial_deposit', 'initialDeposit'], 10_000);
  const grossProfit = Math.max(0, pickNumber(metricsRec, ['gross_profit', 'grossProfit'], 0));
  const grossLossRaw = pickNumber(metricsRec, ['gross_loss', 'grossLoss'], 0);
  const grossLoss = grossLossRaw > 0 ? -grossLossRaw : grossLossRaw;
  const totalNetProfit = pickNumber(
    metricsRec,
    ['total_net_profit', 'totalNetProfit', 'net_profit', 'netProfit'],
    grossProfit + grossLoss,
  );
  const totalProfitPct = pickNumber(
    metricsRec,
    ['total_profit_pct', 'totalProfitPct', 'return_pct', 'returnPct'],
    initialDeposit > 0 ? (totalNetProfit / initialDeposit) * 100 : 0,
  );

  const profitTradesCount = Math.max(0, pickInt(metricsRec, ['profit_trades_count', 'profitTradesCount', 'win_trades', 'wins'], 0));
  const lossTradesCount = Math.max(0, pickInt(metricsRec, ['loss_trades_count', 'lossTradesCount', 'loss_trades', 'losses'], 0));
  const totalTrades = Math.max(0, pickInt(metricsRec, ['total_trades', 'totalTrades', 'trades_count'], profitTradesCount + lossTradesCount));

  const derivedPF = Math.abs(grossLoss) > 0 ? grossProfit / Math.abs(grossLoss) : grossProfit > 0 ? 99.99 : 0;
  const derivedPayoff = totalTrades > 0 ? totalNetProfit / totalTrades : 0;

  const metrics: Mt5BacktestMetrics = {
    initialDeposit,
    totalNetProfit,
    totalProfitPct,
    grossProfit,
    grossLoss,
    balanceDrawdownAbsolute: pickNumber(metricsRec, ['balance_drawdown_absolute', 'balanceDrawdownAbsolute'], 0),
    balanceDrawdownMaximalAmount: pickNumber(metricsRec, ['balance_drawdown_maximal_amount', 'balanceDrawdownMaximalAmount', 'balance_dd_max'], 0),
    balanceDrawdownMaximalPct: pickNumber(metricsRec, ['balance_drawdown_maximal_pct', 'balanceDrawdownMaximalPct'], 0),
    balanceDrawdownRelativePct: pickNumber(metricsRec, ['balance_drawdown_relative_pct', 'balanceDrawdownRelativePct'], 0),
    balanceDrawdownRelativeAmount: pickNumber(metricsRec, ['balance_drawdown_relative_amount', 'balanceDrawdownRelativeAmount'], 0),
    equityDrawdownAbsolute: pickNumber(metricsRec, ['equity_drawdown_absolute', 'equityDrawdownAbsolute'], 0),
    equityDrawdownMaximalAmount: pickNumber(metricsRec, ['equity_drawdown_maximal_amount', 'equityDrawdownMaximalAmount', 'equity_dd_max'], 0),
    equityDrawdownMaximalPct: pickNumber(metricsRec, ['equity_drawdown_maximal_pct', 'equityDrawdownMaximalPct'], 0),
    equityDrawdownRelativePct: pickNumber(metricsRec, ['equity_drawdown_relative_pct', 'equityDrawdownRelativePct', 'max_dd_pct'], 0),
    equityDrawdownRelativeAmount: pickNumber(metricsRec, ['equity_drawdown_relative_amount', 'equityDrawdownRelativeAmount'], 0),
    profitFactor: pickNumber(metricsRec, ['profit_factor', 'profitFactor'], derivedPF),
    expectedPayoff: pickNumber(metricsRec, ['expected_payoff', 'expectedPayoff'], derivedPayoff),
    recoveryFactor: pickNumber(metricsRec, ['recovery_factor', 'recoveryFactor'], 0),
    sharpeRatio: pickNumber(metricsRec, ['sharpe_ratio', 'sharpeRatio'], 0),
    ahprPct: pickNumber(metricsRec, ['ahpr_pct', 'ahprPct', 'ahpr'], 0),
    ghprPct: pickNumber(metricsRec, ['ghpr_pct', 'ghprPct', 'ghpr'], 0),
    lrCorrelation: pickNumber(metricsRec, ['lr_correlation', 'lrCorrelation'], 0),
    lrStandardError: pickNumber(metricsRec, ['lr_standard_error', 'lrStandardError'], 0),
    onTesterResult: pickNumber(metricsRec, ['on_tester_result', 'onTesterResult', 'on_tester'], 0),
    marginLevelMinPct: pickNumber(metricsRec, ['margin_level_min_pct', 'marginLevelMinPct', 'min_margin_level_pct'], 0),
    zScore: pickNumber(metricsRec, ['z_score', 'zScore'], 0),
    zScoreConfidencePct: pickNumber(metricsRec, ['z_score_confidence_pct', 'zScoreConfidencePct'], 0),
    totalTrades,
    totalDeals: Math.max(totalTrades * 2, pickInt(metricsRec, ['total_deals', 'totalDeals', 'deals_count'], totalTrades * 2)),
    shortTradesCount: Math.max(0, pickInt(metricsRec, ['short_trades_count', 'shortTradesCount'], 0)),
    shortTradesWonPct: pickNumber(metricsRec, ['short_trades_won_pct', 'shortTradesWonPct'], 0),
    longTradesCount: Math.max(0, pickInt(metricsRec, ['long_trades_count', 'longTradesCount'], 0)),
    longTradesWonPct: pickNumber(metricsRec, ['long_trades_won_pct', 'longTradesWonPct'], 0),
    profitTradesCount,
    profitTradesPct: pickNumber(
      metricsRec,
      ['profit_trades_pct', 'profitTradesPct', 'win_rate_pct'],
      totalTrades > 0 ? (profitTradesCount / totalTrades) * 100 : 0,
    ),
    lossTradesCount,
    lossTradesPct: pickNumber(
      metricsRec,
      ['loss_trades_pct', 'lossTradesPct'],
      totalTrades > 0 ? (lossTradesCount / totalTrades) * 100 : 0,
    ),
    largestProfitTrade: pickNumber(metricsRec, ['largest_profit_trade', 'largestProfitTrade'], 0),
    largestLossTrade: pickNumber(metricsRec, ['largest_loss_trade', 'largestLossTrade'], 0),
    averageProfitTrade: pickNumber(
      metricsRec,
      ['average_profit_trade', 'averageProfitTrade'],
      profitTradesCount > 0 ? grossProfit / profitTradesCount : 0,
    ),
    averageLossTrade: pickNumber(
      metricsRec,
      ['average_loss_trade', 'averageLossTrade'],
      lossTradesCount > 0 ? grossLoss / lossTradesCount : 0,
    ),
    maxConsecutiveWinsCount: pickInt(metricsRec, ['max_consecutive_wins_count', 'maxConsecutiveWinsCount'], 0),
    maxConsecutiveWinsMoney: pickNumber(metricsRec, ['max_consecutive_wins_money', 'maxConsecutiveWinsMoney'], 0),
    maxConsecutiveLossesCount: pickInt(metricsRec, ['max_consecutive_losses_count', 'maxConsecutiveLossesCount'], 0),
    maxConsecutiveLossesMoney: pickNumber(metricsRec, ['max_consecutive_losses_money', 'maxConsecutiveLossesMoney'], 0),
    maximalConsecutiveProfitMoney: pickNumber(metricsRec, ['maximal_consecutive_profit_money', 'maximalConsecutiveProfitMoney'], 0),
    maximalConsecutiveProfitCount: pickInt(metricsRec, ['maximal_consecutive_profit_count', 'maximalConsecutiveProfitCount'], 0),
    maximalConsecutiveLossMoney: pickNumber(metricsRec, ['maximal_consecutive_loss_money', 'maximalConsecutiveLossMoney'], 0),
    maximalConsecutiveLossCount: pickInt(metricsRec, ['maximal_consecutive_loss_count', 'maximalConsecutiveLossCount'], 0),
    averageConsecutiveWins: pickNumber(metricsRec, ['average_consecutive_wins', 'averageConsecutiveWins'], 0),
    averageConsecutiveLosses: pickNumber(metricsRec, ['average_consecutive_losses', 'averageConsecutiveLosses'], 0),
    averageHoldingSeconds: pickNumber(metricsRec, ['average_holding_seconds', 'averageHoldingSeconds'], 0),
    minHoldingSeconds: pickNumber(metricsRec, ['min_holding_seconds', 'minHoldingSeconds'], 0),
    maxHoldingSeconds: pickNumber(metricsRec, ['max_holding_seconds', 'maxHoldingSeconds'], 0),
    totalCommission: pickNumber(metricsRec, ['total_commission', 'totalCommission'], 0),
    totalSwap: pickNumber(metricsRec, ['total_swap', 'totalSwap'], 0),
    totalSlippage: pickNumber(metricsRec, ['total_slippage', 'totalSlippage'], 0),
    averageMae: pickNumber(metricsRec, ['average_mae', 'averageMae'], 0),
    averageMfe: pickNumber(metricsRec, ['average_mfe', 'averageMfe'], 0),
  };

  const rawCurve = Array.isArray(root.equity_curve)
    ? root.equity_curve
    : Array.isArray(root.equityCurve)
      ? root.equityCurve
      : [];

  const parsedCurve: Mt5EquityPoint[] = [];
  for (let i = 0; i < rawCurve.length; i += 1) {
    const pt = asRecord(rawCurve[i]);
    if (!pt) continue;
    const balance = pickNumber(pt, ['balance'], initialDeposit);
    const equity = pickNumber(pt, ['equity'], balance);
    const drawdownPct = pickNumber(pt, ['drawdown_pct', 'drawdownPct', 'dd_pct'], 0);
    parsedCurve.push({
      index: pickInt(pt, ['index', 'bar'], i),
      timeLabel: pickString(pt, ['time_label', 'timeLabel', 'time'], `#${i + 1}`),
      balance,
      equity,
      drawdownPct,
    });
  }

  const rawTrades = Array.isArray(root.trades)
    ? root.trades
    : Array.isArray(root.deals)
      ? root.deals
      : [];

  const parsedTrades: Mt5ReportTradeItem[] = [];
  for (let i = 0; i < Math.min(rawTrades.length, MAX_REPORT_TRADES); i += 1) {
    const tr = asRecord(rawTrades[i]);
    if (!tr) continue;
    const sideRaw = pickString(tr, ['side', 'type', 'direction'], 'BUY').toUpperCase();
    const side: 'BUY' | 'SELL' = sideRaw.includes('SELL') || sideRaw === 'SHORT' ? 'SELL' : 'BUY';
    parsedTrades.push({
      id: pickString(tr, ['id', 'ticket', 'deal_id', 'dealId'], String(i + 1)),
      side,
      symbol: pickString(tr, ['symbol'], pickString(root, ['symbol'], 'UNKNOWN')).toUpperCase(),
      volume: pickNumber(tr, ['volume', 'lots'], 0.01),
      entryPrice: pickNumber(tr, ['entry_price', 'entryPrice', 'open_price', 'openPrice'], 0),
      exitPrice: pickNumber(tr, ['exit_price', 'exitPrice', 'close_price', 'closePrice'], 0),
      openTime: pickString(tr, ['open_time', 'openTime'], ''),
      closeTime: pickString(tr, ['close_time', 'closeTime'], ''),
      netProfit: pickNumber(tr, ['net_profit', 'netProfit', 'profit'], 0),
      commission: pickNumber(tr, ['commission'], 0),
      swap: pickNumber(tr, ['swap'], 0),
      slippage: pickNumber(tr, ['slippage'], 0),
      holdingSeconds: pickNumber(tr, ['holding_seconds', 'holdingSeconds'], 0),
      mae: pickNumber(tr, ['mae'], 0),
      mfe: pickNumber(tr, ['mfe'], 0),
      comment: pickString(tr, ['comment'], ''),
    });
  }

  const freezeLevel = Math.max(0, pickInt(root, ['freeze_level', 'freezeLevel'], 0));
  const parityNotice = pickOptionalString(root, ['parity_notice', 'parityNotice', 'freeze_level_warning', 'freezeLevelWarning']);
  const explicitWarn = pickBoolean(root, ['freeze_level_parity_warning', 'freezeLevelParityWarning']);
  const freezeLevelParityWarning = explicitWarn ?? (freezeLevel > 0 || parityNotice !== null);

  const loginNum = pickNumber(root, ['account_login', 'accountLogin'], Number.NaN);

  return {
    reportId: pickString(root, ['report_id', 'reportId', 'id'], `rpt-${Date.now().toString(36)}`),
    brokerId: pickOptionalString(root, ['broker_id', 'brokerId']),
    accountLogin: Number.isSafeInteger(loginNum) && loginNum > 0 ? loginNum : null,
    scriptId: pickString(root, ['script_id', 'scriptId'], ''),
    scriptName: pickString(root, ['script_name', 'scriptName', 'ea_name', 'eaName'], 'Untitled Strategy'),
    rx5Sha256: pickString(root, ['rx5_sha256', 'rx5Sha256'], '').toLowerCase(),
    symbol: pickString(root, ['symbol'], 'UNKNOWN').toUpperCase(),
    timeframe: pickString(root, ['timeframe'], 'M1'),
    periodLabel: pickString(root, ['period_label', 'periodLabel', 'period'], ''),
    modelingMode: pickString(root, ['modeling_mode', 'modelingMode', 'bar_mode'], 'Every tick based on real ticks'),
    depositCurrency: pickString(root, ['deposit_currency', 'depositCurrency', 'currency'], 'USD').toUpperCase(),
    leverage: Math.max(1, pickInt(root, ['leverage'], 100)),
    marginMode: pickString(root, ['margin_mode', 'marginMode', 'accounting_mode'], 'Hedging'),
    isDemoReport: pickBoolean(root, ['is_demo_report', 'isDemoReport', 'demo_only']) ?? true,
    freezeLevel,
    freezeLevelParityWarning,
    parityNotice:
      parityNotice ||
      (freezeLevel > 0
        ? `Live broker freeze_level=${freezeLevel} pts applies on real/live feeds; simulated near-price SL/TP updates may be rejected live.`
        : null),
    createdAt: pickString(root, ['created_at', 'createdAt'], new Date().toISOString()),
    metrics,
    equityCurve: downsampleEquityCurve(parsedCurve, MAX_REPORT_EQUITY_POINTS),
    rawEquityPointCount: parsedCurve.length,
    trades: parsedTrades,
    rawTradeCount: rawTrades.length,
    heatmap: parseOptimizationHeatmap(root.heatmap ?? root.optimization ?? root.optimization_heatmap),
  };
}

// -----------------------------------------------------------------------------
// Algo Bots Workspace Sync & Control Client
// -----------------------------------------------------------------------------

export class AlgoBotsWorkspaceClient {
  readonly originClientId: string;
  private readonly now: () => number;
  private transportOverride: AlgoHttpTransport | undefined;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly getAuthToken: (() => string | null) | undefined;

  private listeners = new Set<() => void>();
  private scope: NormalizedAlgoTenantScope | null = null;
  private activeAbortController: AbortController | null = null;
  private requestEpoch = 0;

  private revision = 0;
  private retentionDays = 30;
  private syncing = false;
  private hasLoadedSnapshot = false;
  private botsById = new Map<string, AlgoBotInstance>();
  private scriptsById: Record<string, AlgoScriptSummary> = {};
  private tombstonesByBotId = new Map<string, AlgoWorkspaceTombstone>();
  private pendingBotIds: Record<string, AlgoBotAction | 'delete'> = {};
  private pendingStartBotId: string | null = null;
  private consentModalVisible = false;
  private consent: AlgoConsentState = defaultConsentState(null);
  private logs: AlgoBotLogEntry[] = [];
  private reports: Mt5BacktestReport[] = [];
  private lastSyncedAt: string | null = null;
  private lastError: AlgoWorkspaceErrorInfo | null = null;
  private cachedSnapshot: AlgoBotsWorkspaceState | null = null;

  constructor(options: AlgoBotsClientOptions = {}) {
    this.originClientId = options.originClientId?.trim() || generateOriginClientId();
    this.transportOverride = options.transport;
    this.now = options.now ?? (() => Date.now());
    this.fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
    this.getAuthToken = options.getAuthToken;
  }

  setTransport(transport: AlgoHttpTransport | undefined): void {
    this.transportOverride = transport;
  }

  getSnapshot = (): AlgoBotsWorkspaceState => {
    if (!this.cachedSnapshot) {
      const originLabel = this.scope?.apiBase
        ? resolveLocalBridgeOrigin(this.scope.apiBase) || resolveWorkspaceOrigin(this.scope.apiBase)
        : DEFAULT_LOCAL_BRIDGE_ORIGIN;

      this.cachedSnapshot = {
        scope: this.scope,
        originClientId: this.originClientId,
        revision: this.revision,
        retentionDays: this.retentionDays,
        syncOriginLabel: originLabel,
        syncing: this.syncing,
        hasLoadedSnapshot: this.hasLoadedSnapshot,
        pendingBotIds: { ...this.pendingBotIds },
        pendingStartBotId: this.pendingStartBotId,
        consentModalVisible: this.consentModalVisible,
        bots: sortBotsDeterministically(Array.from(this.botsById.values())),
        scripts: { ...this.scriptsById },
        consent: this.consent,
        logs: [...this.logs],
        reports: [...this.reports],
        lastSyncedAt: this.lastSyncedAt,
        lastError: this.lastError,
      };
    }
    return this.cachedSnapshot;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    this.cachedSnapshot = null;
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  setScope(rawScope: AlgoTenantScope | null | undefined): boolean {
    const next = normalizeAlgoTenantScope(rawScope);
    const prev = this.scope;

    const sameIdentity =
      prev !== null &&
      next !== null &&
      prev.scopeKey === next.scopeKey &&
      prev.apiBase === next.apiBase &&
      prev.investor === next.investor &&
      prev.accountType === next.accountType &&
      prev.algoLiveAccountsEnabled === next.algoLiveAccountsEnabled &&
      prev.algoTradingLicensed === next.algoTradingLicensed;

    if (prev === null && next === null) {
      return false;
    }
    if (sameIdentity) {
      return false;
    }

    const tenantChanged = prev?.scopeKey !== next?.scopeKey;
    this.scope = next;

    if (tenantChanged) {
      this.abortActiveRequests();
      this.requestEpoch += 1;
      this.revision = 0;
      this.syncing = false;
      this.hasLoadedSnapshot = false;
      this.botsById.clear();
      this.scriptsById = {};
      this.tombstonesByBotId.clear();
      this.pendingBotIds = {};
      this.pendingStartBotId = null;
      this.consentModalVisible = false;
      this.consent = defaultConsentState(next);
      this.logs = [];
      this.reports = [];
      this.lastSyncedAt = null;
      this.lastError = null;
    } else if (next) {
      this.consent = {
        ...this.consent,
        algoLiveAccountsEnabled: next.algoLiveAccountsEnabled || this.consent.algoLiveAccountsEnabled,
      };
    }

    this.emit();
    return tenantChanged;
  }

  abortActiveRequests(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  clearError(): void {
    if (!this.lastError) return;
    this.lastError = null;
    this.emit();
  }

  openConsentModal(pendingBotId: string | null = null): void {
    this.pendingStartBotId = pendingBotId;
    this.consentModalVisible = true;
    this.consent = { ...this.consent, error: null };
    this.emit();
  }

  closeConsentModal(): void {
    this.pendingStartBotId = null;
    this.consentModalVisible = false;
    this.consent = { ...this.consent, error: null };
    this.emit();
  }

  importReportJson(rawJson: unknown): Mt5BacktestReport {
    const parsed = parseMt5BacktestReport(rawJson);
    if (this.scope) {
      if (
        (parsed.brokerId && parsed.brokerId.toLowerCase() !== this.scope.normalizedBrokerId) ||
        (parsed.accountLogin !== null && parsed.accountLogin !== this.scope.accountLogin)
      ) {
        throw new Error(
          `Report belongs to ${parsed.brokerId || 'another broker'}:${parsed.accountLogin ?? '?'}, active session is ${this.scope.brokerId}:${this.scope.accountLogin}`,
        );
      }
    }
    const existing = this.reports.filter((r) => r.reportId !== parsed.reportId);
    this.reports = [parsed, ...existing].slice(0, 25);
    this.appendLog({
      level: 'info',
      botId: null,
      scriptId: parsed.scriptId || null,
      rx5Sha256: parsed.rx5Sha256 || null,
      magicNumber: null,
      entityRev: null,
      runnerEpoch: null,
      action: 'report_import',
      message: `Loaded backtest report "${parsed.scriptName}" (${parsed.symbol} ${parsed.timeframe})`,
    });
    this.emit();
    return parsed;
  }

  private appendLog(entry: Omit<AlgoBotLogEntry, 'id' | 'timestamp'>): void {
    const nowIso = new Date(this.now()).toISOString();
    const logItem: AlgoBotLogEntry = {
      id: `log-${this.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: nowIso,
      ...entry,
    };
    this.logs = [logItem, ...this.logs].slice(0, MAX_BOT_LOGS);
  }

  private pruneExpiredTombstones(): void {
    const currentMs = this.now();
    for (const [botId, t] of this.tombstonesByBotId.entries()) {
      if (currentMs - t.recordedAtMs > TOMBSTONE_RETENTION_MS) {
        this.tombstonesByBotId.delete(botId);
      }
    }
  }

  private recordTombstone(botId: string, rev: number, entityRev: number, deletedAt: string): void {
    const existing = this.tombstonesByBotId.get(botId);
    this.tombstonesByBotId.set(botId, {
      botId,
      rev: existing ? Math.max(existing.rev, rev) : rev,
      entityRev: existing ? Math.max(existing.entityRev, entityRev) : entityRev,
      deletedAt: deletedAt || existing?.deletedAt || new Date(this.now()).toISOString(),
      recordedAtMs: this.now(),
    });
    this.botsById.delete(botId);
  }

  private shouldBlockByTombstone(botId: string, incomingRev: number, incomingEntityRev: number): boolean {
    this.pruneExpiredTombstones();
    const tomb = this.tombstonesByBotId.get(botId);
    if (!tomb) return false;
    // Un-sequenced offline delete (rev===0) must never be resurrected by stale snapshot reads.
    if (tomb.rev === 0 && incomingRev === 0 && incomingEntityRev <= tomb.entityRev) {
      return true;
    }
    if (incomingRev > 0 && incomingRev > tomb.rev) {
      this.tombstonesByBotId.delete(botId);
      return false;
    }
    if (incomingRev === 0 && incomingEntityRev > tomb.entityRev) {
      this.tombstonesByBotId.delete(botId);
      return false;
    }
    return true;
  }

  private async executeHttp(options: AlgoHttpRequestOptions): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Origin-Client-ID': this.originClientId,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    };

    if (this.transportOverride) {
      return this.transportOverride({ ...options, headers });
    }
    if (registeredRuntimeAdapter?.transport) {
      return registeredRuntimeAdapter.transport({ ...options, headers });
    }
    if (!this.fetchImpl) {
      throw new AlgoWorkspaceError({
        code: 'NETWORK_ERROR',
        message: 'No HTTP transport available in current runtime',
      });
    }

    const token = this.getAuthToken?.();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    return this.fetchImpl(options.directUrl, {
      method: options.method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  }

  private requireScope(): NormalizedAlgoTenantScope {
    if (!this.scope) {
      throw new AlgoWorkspaceError({
        code: 'UNAUTHENTICATED',
        message: 'Sign in to an active broker account to view synced bots.',
      });
    }
    return this.scope;
  }

  private buildRequestSignal(externalSignal?: AbortSignal): { signal: AbortSignal; epoch: number; scopeKey: string } {
    this.abortActiveRequests();
    const scope = this.requireScope();
    const controller = new AbortController();
    this.activeAbortController = controller;
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
      }
    }
    return { signal: controller.signal, epoch: this.requestEpoch, scopeKey: scope.scopeKey };
  }

  async loadSnapshot(options: { symbol?: string; timeframe?: string; signal?: AbortSignal } = {}): Promise<void> {
    const scope = this.requireScope();
    const { signal, epoch, scopeKey } = this.buildRequestSignal(options.signal);
    const origin = resolveWorkspaceOrigin(scope.apiBase);

    const queryParts: string[] = [];
    if (options.symbol?.trim()) queryParts.push(`symbol=${encodeURIComponent(options.symbol.trim())}`);
    if (options.timeframe?.trim()) queryParts.push(`timeframe=${encodeURIComponent(options.timeframe.trim())}`);
    const querySuffix = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
    const subPath = `/workspace/snapshot${querySuffix}`;

    this.syncing = true;
    this.lastError = null;
    this.emit();

    try {
      const response = await this.executeHttp({
        method: 'GET',
        v2Path: subPath,
        directUrl: buildDirectWorkspaceV2Url(origin, subPath),
        signal,
      });

      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) return;

      if (!response.ok) {
        const parsed = await parseErrorResponse(response);
        const info = mapServerErrorToInfo(response.status, parsed);
        this.lastError = info;
        this.syncing = false;
        this.appendLog({
          level: 'error',
          botId: null,
          scriptId: null,
          rx5Sha256: null,
          magicNumber: null,
          entityRev: null,
          runnerEpoch: null,
          action: 'snapshot_error',
          message: info.message,
        });
        this.emit();
        throw new AlgoWorkspaceError(info);
      }

      const data = (await response.json()) as Record<string, unknown>;
      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) return;
      if (!doesPayloadMatchScope(data, scope)) {
        const info: AlgoWorkspaceErrorInfo = {
          code: 'TENANT_MISMATCH',
          message: 'Rejected cross-tenant workspace snapshot payload.',
        };
        this.lastError = info;
        this.syncing = false;
        this.emit();
        throw new AlgoWorkspaceError(info);
      }

      const nextScripts: Record<string, AlgoScriptSummary> = {};
      if (Array.isArray(data.scripts)) {
        for (const item of data.scripts) {
          const s = normalizeAlgoScript(item);
          if (s) nextScripts[s.scriptId] = s;
        }
      }
      this.scriptsById = nextScripts;

      const nextBots = new Map<string, AlgoBotInstance>();
      if (Array.isArray(data.algos)) {
        for (const rawBot of data.algos) {
          const normalized = normalizeAlgoBot(rawBot, nextScripts, scope);
          if (!normalized) continue;
          if (normalized.deletedAt) {
            this.recordTombstone(normalized.botId, normalized.rev, normalized.entityRev, normalized.deletedAt);
            continue;
          }
          if (this.shouldBlockByTombstone(normalized.botId, normalized.rev, normalized.entityRev)) {
            continue;
          }
          nextBots.set(normalized.botId, normalized);
        }
      }

      this.botsById = nextBots;
      this.revision = Math.max(this.revision, pickInt(data, ['rev', 'current_rev'], 0));
      this.retentionDays = Math.max(1, pickInt(data, ['retention_days', 'retentionDays'], 30));
      this.hasLoadedSnapshot = true;
      this.syncing = false;
      this.lastSyncedAt = new Date(this.now()).toISOString();

      // Optionally ingest any synced reports attached on snapshot payloads.
      const snapshotReports = Array.isArray(data.reports)
        ? data.reports
        : Array.isArray(data.backtests)
          ? data.backtests
          : [];
      if (snapshotReports.length > 0) {
        const parsedReports: Mt5BacktestReport[] = [];
        for (const rawReport of snapshotReports) {
          try {
            const rpt = parseMt5BacktestReport(rawReport);
            if (
              (!rpt.brokerId || rpt.brokerId.toLowerCase() === scope.normalizedBrokerId) &&
              (rpt.accountLogin === null || rpt.accountLogin === scope.accountLogin)
            ) {
              parsedReports.push(rpt);
            }
          } catch {
            // Skip malformed report item without dropping valid workspace snapshot.
          }
        }
        if (parsedReports.length > 0) {
          this.reports = parsedReports.slice(0, 25);
        }
      }

      this.appendLog({
        level: 'info',
        botId: null,
        scriptId: null,
        rx5Sha256: null,
        magicNumber: null,
        entityRev: null,
        runnerEpoch: null,
        action: 'snapshot_sync',
        message: `Synced ${nextBots.size} bot(s) @ rev #${this.revision}`,
      });
      this.emit();
    } catch (err) {
      if (signal.aborted || epoch !== this.requestEpoch) return;
      if (err instanceof AlgoWorkspaceError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      const info: AlgoWorkspaceErrorInfo = { code: 'NETWORK_ERROR', message: msg };
      this.lastError = info;
      this.syncing = false;
      this.appendLog({
        level: 'error',
        botId: null,
        scriptId: null,
        rx5Sha256: null,
        magicNumber: null,
        entityRev: null,
        runnerEpoch: null,
        action: 'snapshot_error',
        message: msg,
      });
      this.emit();
      throw new AlgoWorkspaceError(info);
    }
  }

  async pullChanges(sinceRev = this.revision, signal?: AbortSignal): Promise<void> {
    const scope = this.requireScope();
    const epoch = this.requestEpoch;
    const scopeKey = scope.scopeKey;
    const origin = resolveWorkspaceOrigin(scope.apiBase);
    const safeSince = Math.max(0, Math.trunc(sinceRev));
    const subPath = `/workspace/changes?since_rev=${safeSince}`;

    try {
      const response = await this.executeHttp({
        method: 'GET',
        v2Path: subPath,
        directUrl: buildDirectWorkspaceV2Url(origin, subPath),
        signal,
      });

      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) return;

      if (!response.ok) {
        const parsed = await parseErrorResponse(response);
        if (response.status === 410 || parsed.code === 'FULL_RESYNC_REQUIRED') {
          this.appendLog({
            level: 'warn',
            botId: null,
            scriptId: null,
            rx5Sha256: null,
            magicNumber: null,
            entityRev: null,
            runnerEpoch: null,
            action: 'full_resync_required',
            message: `Delta history expired (${parsed.message}); falling back to full snapshot.`,
          });
          await this.loadSnapshot({ signal });
          return;
        }
        throw new AlgoWorkspaceError(mapServerErrorToInfo(response.status, parsed));
      }

      const body = (await response.json()) as Record<string, unknown>;
      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) return;
      if (!doesPayloadMatchScope(body, scope)) return;

      const changes = Array.isArray(body.changes) ? (body.changes as WorkspaceSyncDeltaWire[]) : [];
      for (const delta of changes) {
        this.applyDeltaInternal(delta, { allowGapFetch: false });
      }

      const headRev = pickInt(body, ['current_rev', 'rev', 'next_since_rev'], this.revision);
      this.revision = Math.max(this.revision, headRev);
      this.lastSyncedAt = new Date(this.now()).toISOString();
      this.emit();

      if (body.has_more === true) {
        await this.pullChanges(this.revision, signal);
      }
    } catch (err) {
      if (err instanceof AlgoWorkspaceError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = { code: 'NETWORK_ERROR', message: msg };
      this.emit();
      throw new AlgoWorkspaceError(this.lastError);
    }
  }

  async fetchConsent(signal?: AbortSignal): Promise<AlgoConsentState> {
    const scope = this.requireScope();
    const epoch = this.requestEpoch;
    const scopeKey = scope.scopeKey;
    const origin = resolveWorkspaceOrigin(scope.apiBase);
    const subPath = `/algo/consent?broker_id=${encodeURIComponent(scope.brokerId)}&account_login=${scope.accountLogin}`;

    this.consent = { ...this.consent, loading: true, error: null };
    this.emit();

    try {
      const response = await this.executeHttp({
        method: 'GET',
        v2Path: subPath,
        directUrl: buildDirectWorkspaceV2Url(origin, subPath),
        signal,
      });

      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) {
        return this.consent;
      }

      if (!response.ok) {
        // Fail closed when consent state cannot be confirmed.
        const parsed = await parseErrorResponse(response);
        this.consent = {
          ...this.consent,
          status: response.status === 404 ? 'required' : this.consent.status === 'accepted' ? 'accepted' : 'required',
          loading: false,
          error: response.status === 404 ? null : parsed.message,
        };
        this.emit();
        return this.consent;
      }

      const data = (await response.json()) as Record<string, unknown>;
      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) {
        return this.consent;
      }

      const accepted =
        pickBoolean(data, ['consented', 'accepted', 'has_consent', 'waiver_accepted', 'acknowledged']) ?? false;
      const liveEnabled =
        pickBoolean(data, ['algo_live_accounts_enabled', 'live_accounts_enabled', 'allow_live_accounts']) ??
        scope.algoLiveAccountsEnabled;
      const version = pickString(data, ['waiver_version', 'version'], ALGO_CONSENT_WAIVER_VERSION);
      const acceptedAt = pickOptionalString(data, ['accepted_at', 'consented_at', 'acknowledged_at', 'updated_at']);
      const waiverText = pickOptionalString(data, ['waiver_text', 'risk_disclosure', 'disclosure_text']);

      this.consent = {
        status: accepted ? 'accepted' : 'required',
        waiverVersion: version,
        acceptedAt: accepted ? acceptedAt : null,
        waiverText,
        algoLiveAccountsEnabled: liveEnabled,
        loading: false,
        submitting: false,
        error: null,
      };
      this.emit();
      return this.consent;
    } catch (err) {
      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) {
        return this.consent;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.consent = {
        ...this.consent,
        status: this.consent.status === 'accepted' ? 'accepted' : 'required',
        loading: false,
        error: msg,
      };
      this.emit();
      return this.consent;
    }
  }

  async submitConsent(
    acknowledged: boolean,
    waiverVersion = this.consent.waiverVersion || ALGO_CONSENT_WAIVER_VERSION,
  ): Promise<AlgoConsentState> {
    const scope = this.requireScope();
    if (scope.investor) {
      const info: AlgoWorkspaceErrorInfo = {
        code: 'INVESTOR_READ_ONLY',
        message: 'Investor sessions are read-only and cannot accept trading risk waivers.',
      };
      this.consent = { ...this.consent, error: info.message };
      this.emit();
      throw new AlgoWorkspaceError(info);
    }
    if (!acknowledged) {
      const msg = 'You must check the risk acknowledgement box before enabling automated bots.';
      this.consent = { ...this.consent, error: msg };
      this.emit();
      throw new Error(msg);
    }

    const epoch = this.requestEpoch;
    const scopeKey = scope.scopeKey;
    const origin = resolveWorkspaceOrigin(scope.apiBase);
    const subPath = '/algo/consent';

    this.consent = { ...this.consent, submitting: true, error: null };
    this.emit();

    try {
      const response = await this.executeHttp({
        method: 'POST',
        v2Path: subPath,
        directUrl: buildDirectWorkspaceV2Url(origin, subPath),
        body: {
          broker_id: scope.brokerId,
          account_login: scope.accountLogin,
          waiver_version: waiverVersion,
          accepted: true,
          acknowledged: true,
          origin_client_id: this.originClientId,
        },
      });

      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) {
        return this.consent;
      }

      if (!response.ok) {
        const parsed = await parseErrorResponse(response);
        const info = mapServerErrorToInfo(response.status, parsed);
        this.consent = { ...this.consent, submitting: false, error: info.message };
        this.emit();
        throw new AlgoWorkspaceError(info);
      }

      let acceptedAt: string | null = new Date(this.now()).toISOString();
      let liveEnabled = this.consent.algoLiveAccountsEnabled;
      try {
        const data = (await response.json()) as Record<string, unknown>;
        acceptedAt = pickOptionalString(data, ['accepted_at', 'consented_at', 'acknowledged_at']) || acceptedAt;
        const serverLive = pickBoolean(data, ['algo_live_accounts_enabled', 'live_accounts_enabled']);
        if (serverLive !== undefined) liveEnabled = serverLive;
      } catch {
        // 204 No Content or empty 200 body.
      }

      this.consent = {
        ...this.consent,
        status: 'accepted',
        waiverVersion,
        acceptedAt,
        algoLiveAccountsEnabled: liveEnabled,
        submitting: false,
        error: null,
      };
      this.consentModalVisible = false;
      this.appendLog({
        level: 'info',
        botId: null,
        scriptId: null,
        rx5Sha256: null,
        magicNumber: null,
        entityRev: null,
        runnerEpoch: null,
        action: 'consent_accepted',
        message: `Signed e-Consent waiver (${waiverVersion}) for ${scope.brokerId}:${scope.accountLogin}`,
      });

      const pendingBotId = this.pendingStartBotId;
      this.pendingStartBotId = null;
      this.emit();

      if (pendingBotId && this.botsById.has(pendingBotId)) {
        await this.transitionBot(pendingBotId, 'start');
      }

      return this.consent;
    } catch (err) {
      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) {
        return this.consent;
      }
      if (err instanceof AlgoWorkspaceError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      this.consent = { ...this.consent, submitting: false, error: msg };
      this.emit();
      throw new AlgoWorkspaceError({ code: 'NETWORK_ERROR', message: msg });
    }
  }

  canStartBotCheck(): { allowed: boolean; reason?: AlgoWorkspaceErrorInfo } {
    const scope = this.scope;
    if (!scope) {
      return {
        allowed: false,
        reason: { code: 'UNAUTHENTICATED', message: 'Sign in to an active account first.' },
      };
    }
    if (scope.investor) {
      return {
        allowed: false,
        reason: { code: 'INVESTOR_READ_ONLY', message: 'Investor password sessions cannot start or modify bots.' },
      };
    }
    if (!scope.algoTradingLicensed) {
      return {
        allowed: false,
        reason: { code: 'LICENSE_DISABLED', message: 'Automated trading module is not enabled on this broker license.' },
      };
    }
    const liveAllowed = this.consent.algoLiveAccountsEnabled || scope.algoLiveAccountsEnabled;
    if (!liveAllowed && scope.accountType !== 'demo') {
      return {
        allowed: false,
        reason: {
          code: 'DEMO_ONLY_REQUIRED',
          message: 'Live algo trading is currently disabled (Demo-only policy). Switch to a Demo account to run bots.',
        },
      };
    }
    if (this.consent.status !== 'accepted') {
      return {
        allowed: false,
        reason: {
          code: 'CONSENT_REQUIRED',
          message: 'Accept the Algo Risk Disclosure (e-Consent) before starting any live/demo bot.',
        },
      };
    }
    return { allowed: true };
  }

  async transitionBot(botId: string, action: AlgoBotAction): Promise<AlgoBotInstance> {
    const scope = this.requireScope();
    const normBotId = botId.trim().toLowerCase();
    if (scope.investor) {
      const info: AlgoWorkspaceErrorInfo = {
        code: 'INVESTOR_READ_ONLY',
        message: 'Investor sessions are read-only.',
        botId: normBotId,
      };
      this.lastError = info;
      this.emit();
      throw new AlgoWorkspaceError(info);
    }
    const existing = this.botsById.get(normBotId);
    if (!existing) {
      throw new AlgoWorkspaceError({
        code: 'ENTITY_DELETED',
        message: `Bot ${botId} is no longer present in the workspace.`,
        botId: normBotId,
      });
    }

    if (action === 'start') {
      if (existing.status === 'killed') {
        const info: AlgoWorkspaceErrorInfo = {
          code: 'BOT_KILLED',
          message: 'Killed bots cannot be restarted. Delete the killed bot or deploy a new instance from Desktop/Web.',
          botId: normBotId,
        };
        this.lastError = info;
        this.emit();
        throw new AlgoWorkspaceError(info);
      }
      const gate = this.canStartBotCheck();
      if (!gate.allowed && gate.reason) {
        if (gate.reason.code === 'CONSENT_REQUIRED') {
          this.pendingStartBotId = normBotId;
          this.consentModalVisible = true;
          this.emit();
        } else {
          this.lastError = gate.reason;
          this.emit();
        }
        throw new AlgoWorkspaceError(gate.reason);
      }
    } else if (action === 'stop' && existing.status === 'killed') {
      const info: AlgoWorkspaceErrorInfo = {
        code: 'BOT_KILLED',
        message: 'Killed bot is already permanently terminated.',
        botId: normBotId,
      };
      this.lastError = info;
      this.emit();
      throw new AlgoWorkspaceError(info);
    }

    const epoch = this.requestEpoch;
    const scopeKey = scope.scopeKey;
    const origin = resolveWorkspaceOrigin(scope.apiBase);
    const subPath = `/workspace/algos/${encodeURIComponent(normBotId)}/${action}`;
    const optimisticStatus: AlgoBotStatus =
      action === 'start' ? 'running' : action === 'stop' ? 'stopped' : 'killed';

    this.pendingBotIds[normBotId] = action;
    this.botsById.set(normBotId, { ...existing, status: optimisticStatus });
    this.lastError = null;
    this.emit();

    try {
      const response = await this.executeHttp({
        method: 'POST',
        v2Path: subPath,
        directUrl: buildDirectWorkspaceV2Url(origin, subPath),
        body: {
          broker_id: scope.brokerId,
          account_login: scope.accountLogin,
          base_entity_rev: existing.entityRev,
          origin_client_id: this.originClientId,
        },
      });

      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) {
        return existing;
      }

      delete this.pendingBotIds[normBotId];

      if (!response.ok) {
        // Rollback optimistic change before handling conflict or failure.
        this.botsById.set(normBotId, existing);
        const parsed = await parseErrorResponse(response);
        const info = mapServerErrorToInfo(response.status, parsed, normBotId);
        this.lastError = info;
        this.appendLog({
          level: 'error',
          botId: normBotId,
          scriptId: existing.scriptId || null,
          rx5Sha256: existing.rx5Sha256 || null,
          magicNumber: existing.magicNumber,
          entityRev: existing.entityRev,
          runnerEpoch: existing.runnerEpoch,
          action: `${action}_failed`,
          message: info.message,
        });
        this.emit();

        if (response.status === 409) {
          void this.loadSnapshot().catch(() => {});
        }
        throw new AlgoWorkspaceError(info);
      }

      const rawUpdated = (await response.json()) as Record<string, unknown>;
      const updated = normalizeAlgoBot(rawUpdated, this.scriptsById, scope) ?? {
        ...existing,
        status: optimisticStatus,
        entityRev: existing.entityRev + 1,
      };
      this.botsById.set(normBotId, updated);
      if (updated.rev > this.revision) {
        this.revision = updated.rev;
      }
      this.appendLog({
        level: action === 'kill' ? 'warn' : 'info',
        botId: updated.botId,
        scriptId: updated.scriptId || null,
        rx5Sha256: updated.rx5Sha256 || null,
        magicNumber: updated.magicNumber,
        entityRev: updated.entityRev,
        runnerEpoch: updated.runnerEpoch,
        action: `bot_${action}`,
        message: `${action.toUpperCase()} "${updated.scriptName}" (${updated.symbol}) -> ${updated.status} (entity_rev #${updated.entityRev})`,
      });
      this.emit();
      return updated;
    } catch (err) {
      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) {
        return existing;
      }
      delete this.pendingBotIds[normBotId];
      if (err instanceof AlgoWorkspaceError) throw err;
      this.botsById.set(normBotId, existing);
      const msg = err instanceof Error ? err.message : String(err);
      const info: AlgoWorkspaceErrorInfo = { code: 'NETWORK_ERROR', message: msg, botId: normBotId };
      this.lastError = info;
      this.emit();
      throw new AlgoWorkspaceError(info);
    }
  }

  async deleteBot(botId: string): Promise<void> {
    const scope = this.requireScope();
    const normBotId = botId.trim().toLowerCase();
    const existing = this.botsById.get(normBotId);
    if (!existing) return;

    if (scope.investor) {
      const info: AlgoWorkspaceErrorInfo = {
        code: 'INVESTOR_READ_ONLY',
        message: 'Investor sessions cannot delete synced bots.',
        botId: normBotId,
      };
      this.lastError = info;
      this.emit();
      throw new AlgoWorkspaceError(info);
    }

    const epoch = this.requestEpoch;
    const scopeKey = scope.scopeKey;
    const origin = resolveWorkspaceOrigin(scope.apiBase);
    const subPath = `/workspace/algos/${encodeURIComponent(normBotId)}?base_entity_rev=${existing.entityRev}`;

    this.pendingBotIds[normBotId] = 'delete';
    this.botsById.delete(normBotId);
    this.lastError = null;
    this.emit();

    try {
      const response = await this.executeHttp({
        method: 'DELETE',
        v2Path: subPath,
        directUrl: buildDirectWorkspaceV2Url(origin, subPath),
        body: {
          broker_id: scope.brokerId,
          account_login: scope.accountLogin,
          base_entity_rev: existing.entityRev,
          origin_client_id: this.originClientId,
        },
      });

      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) return;
      delete this.pendingBotIds[normBotId];

      if (!response.ok) {
        this.botsById.set(normBotId, existing);
        const parsed = await parseErrorResponse(response);
        const info = mapServerErrorToInfo(response.status, parsed, normBotId);
        this.lastError = info;
        this.emit();
        if (response.status === 409) {
          void this.loadSnapshot().catch(() => {});
        }
        throw new AlgoWorkspaceError(info);
      }

      let serverRev = this.revision;
      let entityRev = existing.entityRev + 1;
      let deletedAt = new Date(this.now()).toISOString();
      try {
        const resBody = (await response.json()) as Record<string, unknown>;
        serverRev = pickInt(resBody, ['rev'], serverRev);
        entityRev = pickInt(resBody, ['entity_rev', 'entityRev'], entityRev);
        deletedAt = pickString(resBody, ['deleted_at', 'deletedAt'], deletedAt);
      } catch {
        // Optional response JSON.
      }

      this.recordTombstone(normBotId, serverRev, entityRev, deletedAt);
      if (serverRev > this.revision) {
        this.revision = serverRev;
      }
      this.appendLog({
        level: 'warn',
        botId: normBotId,
        scriptId: existing.scriptId || null,
        rx5Sha256: existing.rx5Sha256 || null,
        magicNumber: existing.magicNumber,
        entityRev,
        runnerEpoch: existing.runnerEpoch,
        action: 'bot_deleted',
        message: `Deleted "${existing.scriptName}" (${existing.symbol}) -> tombstone entity_rev #${entityRev}`,
      });
      this.emit();
    } catch (err) {
      if (epoch !== this.requestEpoch || this.scope?.scopeKey !== scopeKey) return;
      delete this.pendingBotIds[normBotId];
      if (err instanceof AlgoWorkspaceError) throw err;
      this.botsById.set(normBotId, existing);
      const msg = err instanceof Error ? err.message : String(err);
      const info: AlgoWorkspaceErrorInfo = { code: 'NETWORK_ERROR', message: msg, botId: normBotId };
      this.lastError = info;
      this.emit();
      throw new AlgoWorkspaceError(info);
    }
  }

  /**
   * Consumes real-time `EventKind = 8` frames (from local Go bridge or broker
   * WS channels), including full `workspace_delta` updates and compact
   * `workspace_invalidation` stubs. Enforces `(brokerId, accountLogin)` scoping,
   * tombstone non-resurrection, monotonic `entity_rev`, and gap detection.
   */
  applyRealtimeMessage(rawMessage: unknown): boolean {
    const scope = this.scope;
    if (!scope) return false;

    const root = asRecord(rawMessage);
    if (!root) return false;

    // Filter unrelated non-workspace channels when called from shared socket streams.
    const channel = pickString(root, ['channel'], '').toLowerCase();
    const eventKindNum = pickNumber(root, ['eventKind', 'event_kind'], Number.NaN);
    if (
      channel &&
      !channel.startsWith('workspace_sync') &&
      !channel.startsWith('rtx5.workspace.') &&
      eventKindNum !== 8
    ) {
      return false;
    }

    if (!doesPayloadMatchScope(root, scope)) {
      return false;
    }

    const inner = asRecord(root.data) ?? root;
    if (!doesPayloadMatchScope(inner, scope)) {
      return false;
    }

    const kind = pickString(inner, ['kind'], '');
    if (kind === 'workspace_invalidation') {
      const entityType = pickString(inner, ['entity_type', 'entityType'], '').toLowerCase();
      if (entityType && entityType !== 'algo' && entityType !== 'script') {
        return false;
      }
      const stubRev = pickInt(inner, ['rev'], 0);
      this.appendLog({
        level: 'info',
        botId: pickOptionalString(inner, ['entity_id', 'entityId']),
        scriptId: null,
        rx5Sha256: null,
        magicNumber: null,
        entityRev: null,
        runnerEpoch: null,
        action: 'workspace_invalidation',
        message: `Received invalidation stub @ rev #${stubRev}; pulling changes.`,
      });
      this.emit();
      void this.pullChanges(this.revision).catch(() => {});
      return true;
    }

    const applied = this.applyDeltaInternal(inner as WorkspaceSyncDeltaWire, { allowGapFetch: true });
    if (applied) {
      this.emit();
    }
    return applied;
  }

  private applyDeltaInternal(
    delta: WorkspaceSyncDeltaWire,
    options: { allowGapFetch: boolean },
  ): boolean {
    const scope = this.scope;
    if (!scope) return false;
    if (!doesPayloadMatchScope(delta, scope)) return false;

    const deltaRev = typeof delta.rev === 'number' && Number.isFinite(delta.rev) ? Math.trunc(delta.rev) : 0;
    if (options.allowGapFetch && this.hasLoadedSnapshot && deltaRev > this.revision + 1) {
      // Gap detected on push stream: pull missed ordered ledger entries from server.
      const prevRev = this.revision;
      void this.pullChanges(prevRev).catch(() => {});
    }

    const entityType = (delta.entity_type ?? delta.entityType ?? '').trim().toLowerCase();
    const entityId = (delta.entity_id ?? delta.entityId ?? '').trim().toLowerCase();
    const op = (delta.op ?? '').trim().toLowerCase();
    const originId = (delta.origin_client_id ?? delta.originClientId ?? '').trim();

    if (deltaRev > this.revision) {
      this.revision = deltaRev;
    }

    if (entityType === 'script') {
      if (op === 'delete') {
        if (entityId && this.scriptsById[entityId]) {
          const copy = { ...this.scriptsById };
          delete copy[entityId];
          this.scriptsById = copy;
        }
        return true;
      }
      const scriptSummary = normalizeAlgoScript(delta.payload ?? delta);
      if (scriptSummary) {
        this.scriptsById = { ...this.scriptsById, [scriptSummary.scriptId]: scriptSummary };
        return true;
      }
      return false;
    }

    if (entityType !== 'algo' || !entityId) {
      return false;
    }

    if (op === 'delete') {
      const existing = this.botsById.get(entityId);
      const entityRev =
        typeof delta.entity_rev === 'number'
          ? Math.trunc(delta.entity_rev)
          : typeof delta.entityRev === 'number'
            ? Math.trunc(delta.entityRev)
            : existing?.entityRev ?? 1;
      const deletedAt = (delta.deleted_at ?? delta.deletedAt ?? '') || new Date(this.now()).toISOString();
      this.recordTombstone(entityId, deltaRev, entityRev, deletedAt);
      if (originId !== this.originClientId) {
        this.appendLog({
          level: 'warn',
          botId: entityId,
          scriptId: existing?.scriptId || null,
          rx5Sha256: existing?.rx5Sha256 || null,
          magicNumber: existing?.magicNumber ?? null,
          entityRev,
          runnerEpoch: existing?.runnerEpoch ?? null,
          action: 'remote_delete',
          message: `Synced remote delete for bot ${entityId.slice(0, 8)} @ rev #${deltaRev}`,
        });
      }
      return true;
    }

    const normalized = normalizeAlgoBot(delta.payload ?? delta, this.scriptsById, scope);
    if (!normalized) return false;

    if (normalized.deletedAt) {
      this.recordTombstone(normalized.botId, Math.max(deltaRev, normalized.rev), normalized.entityRev, normalized.deletedAt);
      return true;
    }

    if (this.shouldBlockByTombstone(normalized.botId, deltaRev || normalized.rev, normalized.entityRev)) {
      return false;
    }

    const current = this.botsById.get(normalized.botId);
    if (current && normalized.entityRev < current.entityRev) {
      return false;
    }

    const withRev: AlgoBotInstance = {
      ...normalized,
      rev: Math.max(deltaRev, normalized.rev),
    };
    this.botsById.set(withRev.botId, withRev);

    if (originId !== this.originClientId) {
      this.appendLog({
        level: withRev.status === 'circuit_open' || withRev.status === 'paused_divergence' ? 'error' : 'info',
        botId: withRev.botId,
        scriptId: withRev.scriptId || null,
        rx5Sha256: withRev.rx5Sha256 || null,
        magicNumber: withRev.magicNumber,
        entityRev: withRev.entityRev,
        runnerEpoch: withRev.runnerEpoch,
        action: op === 'status' ? 'remote_status' : 'remote_upsert',
        message: `Synced ${withRev.scriptName} (${withRev.symbol}) -> ${withRev.status} @ entity_rev #${withRev.entityRev}`,
      });
    }
    return true;
  }
}

export const algoBotsWorkspaceClient = new AlgoBotsWorkspaceClient();

export function registerAlgoBotsRuntimeAdapter(adapter: AlgoBotsRuntimeAdapter | null): void {
  registeredRuntimeAdapter = adapter;
  if (adapter?.transport) {
    algoBotsWorkspaceClient.setTransport(adapter.transport);
  }
}

export function formatSha256Short(sha: string): string {
  const clean = sha.trim().toLowerCase();
  if (!clean) return '—';
  if (clean.length <= 12) return clean;
  return `${clean.slice(0, 8)}…${clean.slice(-4)}`;
}

export function formatHoldingDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}
