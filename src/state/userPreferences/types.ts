// ============================================================================
// FILE: src/state/userPreferences/types.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Defines the TypeScript type contracts for the persisted `useUserPreferences`
//   Zustand store, including:
//     - `QuoteViewMode`, `ThemeMode`, `ChartTradeVolumeDisplayMode`,
//       `LanguageCode`, `ChartColorScheme`, `ChartVisualType`
//     - `ChartColorsConfig`: CSS color tokens for the chart canvas, series,
//       and trade-level lines
//     - `ChartDisplaySettings`: Boolean flags controlling chart header/axis/
//       overlay visibility
//     - `UserPreferencesState`: Complete state + action interface exposed by
//       `useUserPreferences`
//
// WHAT THIS DOES IN THE UI:
//   - Every field in `UserPreferencesState` corresponds to a user-visible UI
//     state across the app (Quotes layout & watchlist, Chart symbol/timeframe/
//     type/colors/drawings/overlays, One-Click trading bar, Trade & History
//     summary drawers and date filters, Account Demo/Real badge, and Interface
//     theme & language).
// ============================================================================

// Types for the "Show on chart" overlay toggle map (`openPositions`, `tpSlStopLimit`, etc.).
import type {
  ChartShowOnChartKey,
  ChartShowOnChartSettings,
} from '../../features/chart/chartShowOnChart';

// Types for persisted chart drawing objects and per-symbol drawing maps.
import type {
  PersistedChartDrawing,
  PersistedChartDrawingsBySymbol,
} from '../../features/chart/drawingPersistence';

// Canonical account environment types (`'demo' | 'real' | 'contest' | 'unknown'`) and provenance sources.
import type {
  AccountEnvironment,
  AccountEnvironmentSource,
} from '../../domain/accountType';

// UI: Controls how the Quotes tab renders watchlist instruments (`'list'` cards, `'table'` grid, or `'edit'` reorder/delete mode).
export type QuoteViewMode = 'list' | 'table' | 'edit';

// UI: Controls the global application color palette (`'light'` daylight mode or `'dark'` terminal mode).
export type ThemeMode = 'light' | 'dark';

// UI: Controls whether the Chart quick-trade volume stepper displays lot size (`'lots'`) or estimated margin (`'margin'`).
export type ChartTradeVolumeDisplayMode = 'lots' | 'margin';

// UI: Supported 2-letter ISO language codes selectable in the Interface language picker.
export type LanguageCode =
  | 'en' // English
  | 'es' // Spanish
  | 'pt' // Portuguese
  | 'fr' // French
  | 'de' // German
  | 'it' // Italian
  | 'ru' // Russian
  | 'tr' // Turkish
  | 'ar' // Arabic
  | 'hi' // Hindi
  | 'bn' // Bengali
  | 'zh' // Chinese
  | 'ja' // Japanese
  | 'ko' // Korean
  | 'id'; // Indonesian

// UI: Selected chart color preset in "Schema & Colors", or `'custom'` when customized.
export type ChartColorScheme =
  | 'green_on_black'
  | 'green_and_black'
  | 'green_and_blue'
  | 'blue_and_black'
  | 'black_on_white'
  | 'white_and_black'
  | 'yellow_on_black'
  | 'custom';

// Area reuses Line's close-price data with a gradient fill. Renko is generated
// from OHLC history and uses a price-brick axis instead of timed candles.
export type ChartVisualType = 'candles' | 'bars' | 'line' | 'area' | 'hollow' | 'renko';

// UI: Color tokens applied to the Chart WebView canvas and previewed in "Schema & Colors" / "Chart Properties".
export type ChartColorsConfig = {
  // UI: Chart canvas background fill color.
  background: string;

  // UI: Price axis, time axis, and crosshair text color.
  foreground: string;

  // UI: Horizontal and vertical background grid line color.
  grid: string;

  // UI: Bullish (close >= open) candlestick body and wick color.
  candlesUptrend: string;

  // UI: Bearish (close < open) candlestick body and wick color.
  candlesDowntrend: string;

  // UI: Inner fill color for hollow candlesticks.
  hollowBody: string;

  // UI: Bullish OHLC bar color.
  barsUptrend: string;

  // UI: Bearish OHLC bar color.
  barsDowntrend: string;

  // UI: Line and Area series stroke color.
  lineBody: string;

  // UI: Optional horizontal line color for open position / pending order entry prices.
  tradeOpen?: string;

  // UI: Optional horizontal line color for Take Profit / Stop Loss levels.
  tradeTpSl?: string;

  // UI: Optional horizontal line color for potential Stop-Out warning levels.
  tradeStopOut?: string;
};

// UI: Visibility flags toggled from the Chart 3-dot "Chart settings" sheet.
export type ChartDisplaySettings = {
  // UI: Shows or hides the symbol ticker badge in the top-left chart overlay.
  showTicker: boolean;

  // UI: Shows or hides the live Open / High / Low / Close values beneath the symbol badge.
  showOHLC: boolean;

  // UI: Shows or hides the floating/docked One-Click BUY / SELL bar on the chart.
  showQuickTradingButtons: boolean;

  // UI: Shows or hides the primary live Bid horizontal price line across the chart canvas.
  showLivePriceLine: boolean;

  /** @deprecated Legacy persisted key migrated to showLivePriceLine. */
  showBidPriceLine: boolean;

  /** Independent Ask guide for BUY pending-order trigger visibility. */
  showAskPriceLine: boolean;

  // UI: Shows or hides the colored last-close price badge on the right-hand price scale.
  showLastPriceLine: boolean;

  // UI: Shows or hides the background vertical/horizontal grid lines on the chart canvas.
  showGrid: boolean;

  // UI: Shows or hides vertical session/day period separator lines on the chart canvas.
  periodSeparators: boolean;

  // UI: Shows or hides tick-volume histogram bars in the chart volume pane.
  showTickVolumes: boolean;

  // UI: Shows or hides real-volume histogram bars in the chart volume pane.
  showRealVolumes: boolean;

  // UI: Shows or hides text labels next to user-drawn chart objects.
  showObjectDescriptions: boolean;

  // UI: Shows or hides horizontal entry / SL / TP lines for open positions and pending orders.
  showTradeLevels: boolean;

  // UI: Shows or hides historical deal entry/exit arrows on the chart canvas.
  showTradeHistory: boolean;

  /**
   * When enabled (3-dot chart menu), the symbol/OHLC header overlay can be
   * repositioned by holding it and dragging, so it never hides a trade
   * marker near the top of the chart.
   */
  movableSymbolHeader: boolean;
};

// Complete state and action interface for the `useUserPreferences` Zustand store.
export type UserPreferencesState = {
  // UI: `true` once AsyncStorage preferences and chart drawings have finished hydrating on app launch.
  hasHydrated: boolean;

  // UI: Active global theme mode (`'light'` or `'dark'`).
  themeMode: ThemeMode;

  // UI: Ordered list of symbol names pinned in the user's Quotes watchlist tab.
  quoteSymbols: string[];

  // UI: Active Quotes tab presentation mode (`'list'`, `'table'`, or `'edit'`).
  quoteViewMode: QuoteViewMode;

  // UI: Currently selected trading symbol displayed on the Chart tab (e.g. `'GBPUSD'`).
  chartSymbol: string;

  // UI: Currently selected candle timeframe on the Chart tab (e.g. `'M1'`, `'M5'`, `'H1'`, `'D1'`).
  chartTimeframe: string;

  // UI: Last-used order volume (in lots) pre-filled in the Chart One-Click bar and Order Ticket.
  tradeVolume: number;

  // UI: Whether the Chart quick-trade volume control displays `'lots'` or `'margin'`.
  chartTradeVolumeDisplayMode: ChartTradeVolumeDisplayMode;

  // UI: Active chart series visualization type (`'candles'`, `'line'`, `'area'`, `'hollow'`, `'renko'`).
  chartVisualType: ChartVisualType;

  // UI: Whether the lower Volume histogram sub-pane is expanded on the Chart screen.
  chartViewportShowVolumePane: boolean;

  // UI: Whether the floating Drawing Toolbar is visible on the Chart screen.
  chartViewportShowDrawingToolbar: boolean;

  // UI: Whether the One-Click trading panel is docked at the bottom (`true`) or top (`false`) of the chart.
  chartOneClickPanelAtBottom: boolean;

  // UI: Whether vertical pan/price-scale dragging is locked on the Chart canvas.
  chartVerticalScrollingLocked: boolean;

  // UI: Whether the chart price axis automatically re-fits to visible candles (`true`) or allows free vertical zoom (`false`).
  chartAutoScaleEnabled: boolean;

  // UI: List of human-readable drawing labels for the currently selected `chartSymbol` (shown in Chart Objects).
  chartDrawings: string[];

  // UI: Full map of normalized symbol keys to their persisted drawing geometry records rendered on the Chart canvas.
  chartDrawingRecordsBySymbol: PersistedChartDrawingsBySymbol;

  // UI: When `true`, locks all drawn chart objects against accidental tap-drag movement on the canvas.
  chartLockAll: boolean;

  // UI: When `true`, temporarily hides all user drawings on the Chart canvas without deleting them.
  chartHideAll: boolean;

  // UI: Per-layer visibility toggles for chart overlays (open positions, TP/SL, closed positions, signals, HMR, alerts, stop-out).
  chartShowOnChart: ChartShowOnChartSettings;

  // UI: Whether the collapsible account summary details rows are expanded on the History tab.
  historySummaryDetailsVisible: boolean;

  // UI: Whether the collapsible account summary metric rows are expanded on the Trade tab.
  tradeSummaryDetailsVisible: boolean;

  // UI: Whether One-Click trading is enabled (executes immediately from the chart bar instead of opening the Order Ticket).
  oneClickAccepted: boolean;

  // UI: Whether the user has already accepted the One-Click trading legal disclaimer modal.
  oneClickDisclaimerAccepted: boolean;

  // UI: Accounts (`brokerId:accountLogin` keys) that have already accepted the One-Click disclaimer once.
  oneClickDisclaimerAcceptedByAccount: Record<string, boolean>;

  // UI: Per-account persisted One-Click Trading ON/OFF state (`brokerId:accountLogin` -> boolean).
  oneClickEnabledByAccount: Record<string, boolean>;

  // UI: Active preset label on the History Filter screen (e.g. `'All time'`, `'Today'`, `'Last week'`, `'Custom'`).
  historyRange: string;

  /**
   * Unix millisecond bounds for a custom history date filter.
   * Preset bounds are computed from `historyRange` relative to today;
   * All time uses no bounds.
   */
  historyFromMs: number | null;

  // UI: Upper Unix-ms timestamp bound for a custom History date range filter, or `null` when unbounded.
  historyToMs: number | null;

  // UI: Price feed side (`'bid'` or `'ask'`) used by Chart price-source settings.
  priceSource: 'bid' | 'ask';

  // UI: Order ticket entry mode (`'Regular'`, `'Risk calculator'`, or `'One-click'`).
  openOrderMode: 'Regular' | 'Risk calculator' | 'One-click';

  // UI: Canonical environment classification of the active account (`'demo'`, `'real'`, `'contest'`, or `'unknown'`).
  accountType: AccountEnvironment;

  // Provenance source explaining how `accountType` was determined (e.g. `'backend-explicit'`, `'backend-group'`).
  accountEnvironmentSource: AccountEnvironmentSource;

  // Scoped `brokerId:accountLogin` key that `accountType` belongs to (prevents cross-account badge bleed).
  accountEnvironmentKey: string;

  // UI: Derived boolean (`accountType === 'demo'`) driving the green "DEMO" ribbon/badge in Header, Trade, and Accounts screens.
  isDemoAccount: boolean;

  // UI: `true` when an authenticated trading session is active; `false` when browsing in guest/logged-out mode.
  isLoggedIn: boolean;

  // Tracks whether the default watchlist symbols have already been seeded for the current session.
  hasSetInitialSymbols: boolean;

  /** Broker ID entered at login — used by GET /broker/config to fetch broker-specific settings */
  brokerId: string;

  /** Broker-specific REST/WS origin selected from GET /api/v1/broker/servers */
  brokerServerUrl: string;

  /** Broker logo URL selected from the public broker directory */
  brokerLogoUrl: string;

  // UI: Signed-in account identity displayed in the Drawer, Settings, and Accounts screens (plus runtime-only `credentials`).
  accountDetails: {
    // Account login number/ID shown on account cards.
    id: string;

    // Account holder display name shown in headers and account cards.
    name: string;

    // Broker server name shown beneath the account name.
    server: string;

    // Runtime-only JWT credentials (injected in memory from SecureStore; stripped before AsyncStorage writes).
    credentials?: {
      accessToken: string;
      refreshToken: string;
      expiresAt: string;
    };
  } | null;

  // UI: Active chart color scheme preset key or `'custom'`.
  chartColorScheme: ChartColorScheme;

  // UI: Saved chart color configuration object.
  chartColors: ChartColorsConfig;

  // UI: Preserved snapshot of the user's Custom color palette so switching to a preset and back
  // to Custom restores their customized canvas/candle colors immediately.
  customChartColors: ChartColorsConfig | null;

  // UI: Saved chart overlay visibility toggles.
  chartDisplay: ChartDisplaySettings;

  // UI: Active interface translation language code.
  language: LanguageCode;

  // UI: Whether biometric app lock is enabled in local user preferences.
  biometricLockEnabled: boolean;

  // UI: Whether the Market News feed is enabled in Settings/Options (default true).
  enableNews: boolean;

  // UI: Whether trade execution confirmation sounds (Buy / Sell / Close) are enabled (default true).
  tradeSoundsEnabled: boolean;

  // UI Action: Enables or disables the local biometric lock preference.
  setBiometricLockEnabled: (enabled: boolean) => void;

  // UI Action: Enables or disables the Market News feed across the app.
  setEnableNews: (enabled: boolean) => void;

  // UI Action: Enables or disables trade execution confirmation sounds across the app.
  setTradeSoundsEnabled: (enabled: boolean) => void;

  // UI Action: Updates the active UI language across all screens using `t(...)`.
  setLanguage: (lang: LanguageCode) => void;

  // UI Action: Marks the user logged in, stores account identity + runtime tokens, and sets initial Demo/Real environment state.
  login: (
    id: string,
    name: string,
    server: string,
    tokens: { access_token: string; refresh_token: string; expires_at: string },
    brokerId?: string,
    brokerConnection?: {
      serverUrl?: string;
      logoUrl?: string;
      accountType: AccountEnvironment;
      accountEnvironmentSource: AccountEnvironmentSource;
    },
  ) => void;

  // UI Action: Signs out the active account, clears account identity/environment badges, and resets watchlist symbols.
  logout: () => void;

  // Action: Updates the in-memory `accessToken`, `refreshToken`, and `expiresAt` after a token refresh.
  updateTokens: (accessToken: string, refreshToken: string, expiresAt: string) => void;

  // UI Action: Switches the Quotes tab between `'list'`, `'table'`, and `'edit'` view modes.
  setQuoteViewMode: (mode: QuoteViewMode) => void;

  // UI Action: Switches the app between `'light'` and `'dark'` mode (updating immediate visual chrome first).
  setThemeMode: (mode: ThemeMode) => void;

  // UI Action: Appends `symbol` to the user's Quotes watchlist if not already present.
  addQuoteSymbol: (symbol: string) => void;

  // UI Action: Removes `symbol` from the user's Quotes watchlist.
  removeQuoteSymbol: (symbol: string) => void;

  // UI Action: Replaces the entire Quotes watchlist symbol array (e.g. after reordering or initial seeding).
  setQuoteSymbols: (symbols: string[]) => void;

  // UI Action: Switches the active Chart symbol and synchronizes `chartDrawings` labels for that symbol.
  setChartSymbol: (symbol: string) => void;

  // UI Action: Switches the active Chart candle timeframe (normalizing aliases to canonical timeframe codes).
  setChartTimeframe: (timeframe: string) => void;

  // UI Action: Updates the persisted default trade volume (in lots) shown in Chart and Order Ticket controls.
  setTradeVolume: (volume: number) => void;

  // UI Action: Toggles the Chart volume control between `'lots'` and `'margin'` display modes.
  setChartTradeVolumeDisplayMode: (mode: ChartTradeVolumeDisplayMode) => void;

  // UI Action: Switches the Chart series rendering style (`'candles'`, `'line'`, `'area'`, `'hollow'`, `'renko'`).
  setChartVisualType: (chartType: ChartVisualType) => void;

  // UI Action: Shows or hides the lower Volume histogram pane on the Chart screen.
  setChartViewportShowVolumePane: (visible: boolean) => void;

  // UI Action: Shows or hides the floating Drawing Toolbar on the Chart screen.
  setChartViewportShowDrawingToolbar: (visible: boolean) => void;

  // UI Action: Docks the Chart One-Click trading bar at the bottom (`true`) or top (`false`).
  setChartOneClickPanelAtBottom: (visible: boolean) => void;

  // UI Action: Locks or unlocks vertical scrolling/scaling on the Chart canvas.
  setChartVerticalScrollingLocked: (locked: boolean) => void;

  // UI Action: Enables or disables automatic vertical price-axis scaling on the Chart canvas.
  setChartAutoScaleEnabled: (enabled: boolean) => void;

  // UI Action: Appends a drawing label string to the active chart's `chartDrawings` list.
  addChartDrawing: (drawing: string) => void;

  // UI Action: Removes a drawing label string from the active chart's `chartDrawings` list.
  removeChartDrawing: (drawing: string) => void;

  // UI Action: Sanitizes, stores, and persists the full drawing array for `symbol` onto disk and updates active labels.
  setChartDrawingRecordsForSymbol: (symbol: string, drawings: PersistedChartDrawing[]) => void;

  // UI Action: Deletes a single drawing by `drawingId` from `symbol`'s drawing bucket and persists the update.
  removeChartDrawingRecordForSymbol: (symbol: string, drawingId: string) => void;

  // UI Action: Clears every drawing for `symbol`, updates scoped storage, and issues server DELETE when authenticated.
  clearChartDrawingRecordsForSymbol: (symbol: string) => void;

  // Sync Action: Applies authoritative server/WS/cached drawings for `symbol` without echoing a PUT back to the server.
  applyRemoteChartDrawingsForSymbol: (
    symbol: string,
    drawings: PersistedChartDrawing[],
    drawingsHidden?: boolean,
  ) => void;

  // Session Action: Clears in-memory chart drawings immediately on account switch or logout to prevent cross-account bleed.
  clearChartDrawingsForSessionSwitch: () => void;

  // UI Action: Locks or unlocks all chart drawings from being dragged on the canvas.
  setChartLockAll: (lock: boolean) => void;

  // UI Action: Hides or reveals all chart drawings on the canvas.
  setChartHideAll: (hide: boolean) => void;

  // UI Action: Toggles an individual "Show on chart" overlay layer (`openPositions`, `tpSlStopLimit`, etc.).
  setChartShowOnChartItem: <K extends ChartShowOnChartKey>(key: K, value: ChartShowOnChartSettings[K]) => void;

  // UI Action: Expands or collapses the summary details drawer on the History tab.
  setHistorySummaryDetailsVisible: (visible: boolean) => void;

  // UI Action: Expands or collapses the account metrics drawer on the Trade tab.
  setTradeSummaryDetailsVisible: (visible: boolean) => void;

  // UI Action: Sets the chart price source (`'bid'` or `'ask'`).
  setPriceSource: (source: 'bid' | 'ask') => void;

  // UI Action: Sets the preferred order ticket mode (`'Regular'`, `'Risk calculator'`, or `'One-click'`).
  setOpenOrderMode: (mode: 'Regular' | 'Risk calculator' | 'One-click') => void;

  // UI Action: Enables or disables One-Click immediate order execution.
  setOneClickAccepted: (accepted: boolean) => void;

  // UI Action: Records whether the user has accepted the One-Click trading disclaimer dialog.
  setOneClickDisclaimerAccepted: (accepted: boolean) => void;

  // UI Action: Selects a preset History date range (e.g. `'Last week'`) and clears custom `historyFromMs`/`historyToMs` bounds.
  setHistoryRange: (range: string) => void;

  /** Persist custom Unix-ms bounds and their label in one update. */
  setHistoryDateRange: (fromMs: number | null, toMs: number | null, range?: string) => void;

  // UI Action: Reconciles a newly resolved account environment (`'demo'` | `'real'`) for `accountKey` and updates `isDemoAccount`.
  mergeAccountEnvironmentForAccount: (
    accountKey: string,
    resolved: AccountEnvironment,
    source: AccountEnvironmentSource,
  ) => void;

  /** Persist the broker_id from the login screen for app-wide broker config access */
  setBrokerId: (id: string) => void;

  /** Persist the selected broker REST/WS origin and logo metadata */
  setBrokerConnection: (brokerId: string, serverUrl?: string, logoUrl?: string) => void;

  // Action: Marks whether the initial watchlist symbols have been populated.
  setHasSetInitialSymbols: (hasSet: boolean) => void;

  // UI Action: Applies a built-in chart color preset or switches the scheme mode to `'custom'`
  // (restoring saved `customChartColors` if present, or freezing `freezeColors` on first entry).
  setChartColorScheme: (scheme: ChartColorScheme, freezeColors?: ChartColorsConfig) => void;

  // UI Action: Updates a single chart color key and automatically marks `chartColorScheme` as `'custom'`.
  setChartColor: (key: keyof ChartColorsConfig, color: string) => void;

  // UI Action: Toggles a single boolean setting in `chartDisplay` (e.g. `showTicker`, `showGrid`, `showAskPriceLine`).
  setChartDisplaySetting: <K extends keyof ChartDisplaySettings>(key: K, value: ChartDisplaySettings[K]) => void;

  // Action: Sets `hasHydrated` once AsyncStorage hydration finishes.
  setHasHydrated: (hydrated: boolean) => void;

  // UI Action: Partially updates `accountDetails` (such as display `name` or `server`) while preserving existing credentials.
  updateAccountDetails: (updates: Partial<NonNullable<UserPreferencesState['accountDetails']>>) => void;
};
