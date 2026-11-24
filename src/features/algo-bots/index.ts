// =============================================================================
// FILE: src/features/algo-bots/index.ts
// PURPOSE: Barrel exports for Mobile Live Algo Bots & Backtest Report Viewer
//   consumed by Wave 3 navigation wiring (`w3-mob-nav`).
// =============================================================================

export { AlgoBotsScreen, AlgoBotsScreenInner, type AlgoBotsScreenProps } from './AlgoBotsScreen';
export {
  BacktestReportViewerScreen,
  BacktestReportViewerScreenInner,
  type BacktestReportViewerScreenProps,
} from './BacktestReportViewerScreen';
export {
  ALGO_CONSENT_WAIVER_VERSION,
  ALGO_RISK_WAIVER_CLAUSES,
  AlgoBotsWorkspaceClient,
  AlgoWorkspaceError,
  DEFAULT_LOCAL_BRIDGE_ORIGIN,
  MAX_BOT_LOGS,
  MAX_HEATMAP_AXIS,
  MAX_REPORT_EQUITY_POINTS,
  MAX_REPORT_TRADES,
  algoBotsWorkspaceClient,
  buildDirectWorkspaceV2Url,
  buildWorkspaceV2Path,
  doesPayloadMatchScope,
  formatHoldingDuration,
  formatSha256Short,
  normalizeAlgoTenantScope,
  parseMt5BacktestReport,
  parseOptimizationHeatmap,
  registerAlgoBotsRuntimeAdapter,
  resolveLocalBridgeOrigin,
  resolveWorkspaceOrigin,
  type AccountEnvironmentKind,
  type AlgoBotAction,
  type AlgoBotInstance,
  type AlgoBotLogEntry,
  type AlgoBotStatus,
  type AlgoBotsClientOptions,
  type AlgoBotsRuntimeAdapter,
  type AlgoBotsWorkspaceState,
  type AlgoConsentState,
  type AlgoHttpRequestOptions,
  type AlgoHttpTransport,
  type AlgoScriptSummary,
  type AlgoTenantScope,
  type AlgoWorkspaceErrorInfo,
  type Mt5BacktestMetrics,
  type Mt5BacktestReport,
  type Mt5EquityPoint,
  type Mt5HeatmapCell,
  type Mt5OptimizationHeatmap,
  type Mt5ReportTradeItem,
  type Mt5SplitSummary,
  type NormalizedAlgoTenantScope,
  type WorkspaceSyncDeltaWire,
} from './algoBotsApi';
