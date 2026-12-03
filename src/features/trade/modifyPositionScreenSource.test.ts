import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = readFileSync(resolve(process.cwd(), 'src/features/trade/ModifyPositionScreen.tsx'), 'utf8');

const executableQuoteSource = readFileSync(
  resolve(process.cwd(), 'src/features/quotes/useExecutableQuote.ts'),
  'utf8',
);

const liveQuotesSource = readFileSync(
  resolve(process.cwd(), 'src/features/quotes/useLiveQuotes.ts'),
  'utf8',
);

test('modify position SL and TP controls use semantic theme colors in the chart overlay', () => {
  assert.match(source, /const SL_COLOR = T\.trading\.loss;/);
  assert.match(source, /const TP_COLOR = T\.trading\.profit;/);
  assert.match(source, /renderCard\('sl', SL_COLOR/);
  assert.match(source, /renderCard\('tp', TP_COLOR/);
  assert.match(source, /resolveModifyPositionMarkerYPositions/);
  assert.match(source, /lineY\('sl', stopLoss\)/);
  assert.match(source, /lineY\('tp', takeProfit\)/);
  assert.match(source, /lineY\('ask', ASK\)/);
  assert.match(source, /lineY\('bid', BID\)/);
  assert.match(source, /y1=\{lineY\('sl', stopLoss\)\}[\s\S]*stroke=\{SL_COLOR\}/);
  assert.match(source, /<Rect width=\{60\} height=\{20\} fill=\{SL_COLOR\}/);
  assert.match(source, /y1=\{lineY\('tp', takeProfit\)\}[\s\S]*stroke=\{TP_COLOR\}/);
  assert.match(source, /<Rect width=\{60\} height=\{20\} fill=\{TP_COLOR\}/);
  assert.doesNotMatch(source, /#22D3EE|#06B6D4|#388E3C/);
});

test('modify position uses executable-side checks and broker tick size without invented constraints', () => {
  assert.match(source, /const closingMarketPrice = position \? \(position\.side === 'buy' \? BID : ASK\) : 0/);
  assert.match(source, /const tickSize = useMemo\(\(\) => \{/);
  assert.match(source, /snapStopTargetToTickSize\(value, tickSize, decimals\)/);
  assert.match(source, /isStopTargetOnCorrectSide\('sl'/);
  assert.match(source, /isStopTargetOnCorrectSide\('tp'/);
  assert.match(source, /stopLoss !== null &&[\s\S]*stopLoss > 0/);
  assert.match(source, /takeProfit !== null &&[\s\S]*takeProfit > 0/);
  assert.match(source, /Prices are snapped only to the broker tick size/);
  assert.doesNotMatch(source, /MIN_STOP_DISTANCE_POINTS|DEFAULT_MIN_STOP_DISTANCE_POINTS/);
  assert.doesNotMatch(source, /trade_stops_level|trade_freeze_level|const point = Math\.pow/);
});

test('modify position disables stale quotes and revalidates market price and stops in its handler', () => {
  assert.match(
    source,
    /useExecutableQuote\([\s\S]*viewSymbol,[\s\S]*isScreenFocused && Boolean\(viewSymbol\),[\s\S]*MODIFY_POSITION_QUOTE_COMMIT_INTERVAL_MS/,
  );

  assert.match(
    source,
    /const hasUsableMarketPrice = quoteAvailability\.allowed && closingMarketPrice > 0/,
  );

  assert.match(source, /const stopValidationError = useMemo\(\(\) => validateStopTargets\(\)/);
  assert.match(
    source,
    /const canModifyPosition = Boolean\([\s\S]*position[\s\S]*symbolsMatch/,
  );

  const eligibilitySource = source.slice(
    source.indexOf('const canModifyBase = Boolean('),
    source.indexOf('/**', source.indexOf('const canModifyPosition = Boolean(')),
  );

  assert.match(eligibilitySource, /hasUsableMarketPrice \|\| isClearingStopOnly/);
  assert.match(eligibilitySource, /!stopValidationError && hasStopChanges/);
  assert.match(eligibilitySource, /!coordinatorBusy/);
  assert.match(source, /disabled=\{!canModifyPosition\}/);
  assert.match(
    source,
    /const coordinatorSaving =[\s\S]*phase === 'pending'[\s\S]*const coordinatorReconciling =[\s\S]*activeAttemptId !== undefined[\s\S]*phase === 'reconciling'/,
  );

  assert.match(
    source,
    /coordinatorSaving \? \([\s\S]*t\('Saving…'\)[\s\S]*coordinatorReconciling \? \([\s\S]*t\('Reconciling'\)/,
  );

  assert.match(source, /stopValidationError \? \([\s\S]*\{stopValidationError\}/);
  assert.match(source, /stepperDistanceError/);
  assert.match(source, /modifyBtnDisabled/);
  assert.match(source, /onPress=\{onClear\}[\s\S]*?latencyLabel=\{`modifyPosition\.\$\{kind\}\.clear`\}/);
  assert.match(source, /onPress=\{\(\) => onStep\(-pipSize \* 10\)\}[\s\S]*?latencyLabel=\{`modifyPosition\.\$\{kind\}\.stepDown`\}/);
  assert.match(source, /onPress=\{\(\) => onStep\(pipSize \* 10\)\}[\s\S]*?latencyLabel=\{`modifyPosition\.\$\{kind\}\.stepUp`\}/);
  assert.match(
    source,
    /onPress=\{\(\) => onPreset\(p\)\}/,
  );

  assert.match(source, /resolveStopTargetPresetPrice\([\s\S]*currentMarket\.price,[\s\S]*pipSize,[\s\S]*pips/);
  assert.doesNotMatch(source, /onStep\(pipSize \* p/);
  assert.match(source, /onPress=\{handleModify\}[\s\S]*activateOnTouchStart[\s\S]*activateOnPressIn/);
  assert.match(
    source,
    /!submitMessage && !stopValidationError && !hasUsableMarketPrice/,
  );

  assert.match(
    source,
    /const currentMarket = getCurrentClosingMarketPrice\(\);[\s\S]*!currentMarket\.availability\.allowed \|\| currentMarket\.price === null/,
  );

  assert.match(source, /validateStopTargets\(currentMarket\.price\)/);
  assert.doesNotMatch(source, /if \(!hasUsableMarketPrice\) \{[\s\S]*submitModifyPosition/);
  assert.match(source, /if \(!resolvedLogin\) \{[\s\S]*Authentication Error[\s\S]*setSubmitMessage/);
  assert.doesNotMatch(source, /accountDetails\?\.credentials\?\.accessToken/);
});

test('modify position step controls stay synchronous while decorative chart work is isolated', () => {
  const slStart = source.indexOf('const handleStepSl = useCallback');
  const tpStart = source.indexOf('const handleStepTp = useCallback');
  const changeStart = source.indexOf('const handleSlChange', tpStart);
  assert.ok(slStart > -1 && tpStart > slStart && changeStart > tpStart);

  const stepSource = source.slice(slStart, changeStart);
  assert.match(stepSource, /setStopLoss\(\(prev\) =>/);
  assert.match(stepSource, /setTakeProfit\(\(prev\) =>/);
  assert.doesNotMatch(
    stepSource,
    /\bawait\b|Promise|setTimeout|requestAnimationFrame|positionsApi|runAfterModifyClosePaint/,
  );

  assert.match(source, /const ModifyPositionTickChart = memo\(function ModifyPositionTickChart/);
  assert.match(source, /const MODIFY_POSITION_QUOTE_COMMIT_INTERVAL_MS = 50/);
  assert.match(source, /const MODIFY_POSITION_CHART_COMMIT_INTERVAL_MS = 100/);
  assert.match(
    source,
    /useLiveCandles\([\s\S]*active && tickChartReady,[\s\S]*MODIFY_POSITION_CHART_COMMIT_INTERVAL_MS/,
  );

  assert.doesNotMatch(source, /useDeferredValue/);
  assert.match(source, /const chartLiveInputRef = useRef<ModifyPositionChartLiveInput>/);
  assert.match(
    source,
    /chartLiveInputRef\.current = \{[\s\S]*symbol: viewSymbol,[\s\S]*bid: BID,[\s\S]*ask: ASK,[\s\S]*stopLoss,[\s\S]*takeProfit/,
  );

  assert.match(
    source,
    /<ModifyPositionTickChart[\s\S]*liveInputRef=\{chartLiveInputRef\}/,
  );

  const chartSource = source.slice(
    source.indexOf('const ModifyPositionTickChart = memo'),
    source.indexOf('/**\n * Screen used to adjust', source.indexOf('const ModifyPositionTickChart = memo')),
  );

  assert.doesNotMatch(
    chartSource,
    /setTicks|useState<ModifyPositionChartTick/,
    'the coalesced candle snapshot must derive one SVG render without a second tick-state render',
  );

  assert.match(
    chartSource,
    /const interval = setInterval\([\s\S]*commitLatestInput,[\s\S]*MODIFY_POSITION_CHART_COMMIT_INTERVAL_MS/,
  );

  assert.match(chartSource, /return \(\) => clearInterval\(interval\)/);
  assert.match(
    chartSource,
    /previous\.bid === latest\.bid[\s\S]*previous\.ask === latest\.ask[\s\S]*previous\.stopLoss === latest\.stopLoss[\s\S]*previous\.takeProfit === latest\.takeProfit/,
  );

  assert.match(
    executableQuoteSource,
    /useLiveQuoteSnapshot\(symbol, active, renderIntervalMs\)/,
  );

  assert.match(
    executableQuoteSource,
    /const getCurrentExecutableQuoteState = useCallback[\s\S]*getCurrentLiveQuoteSnapshot\(symbol\)[\s\S]*resolveSessionQuoteActionAvailability/,
    'execution checks must read the newest in-memory quote rather than the coalesced render',
  );

  assert.match(
    source,
    /getCurrentExecutableQuoteState\(\)[\s\S]*current\.quote\?\.bid[\s\S]*current\.quote\?\.ask[\s\S]*availability: current\.availability/,
    'SL/TP anchors and their availability must come from the same current quote snapshot',
  );

  assert.match(
    liveQuotesSource,
    /export function useLiveQuoteSnapshot\([\s\S]*renderIntervalMs = 0,[\s\S]*safeRenderIntervalMs/,
  );

  assert.match(
    liveQuotesSource,
    /const commitRenderSnapshot = \(\) => \{[\s\S]*listener\(\);[\s\S]*const delayMs = isMarketOrderBurstActive\(\)[\s\S]*safeRenderIntervalMs[\s\S]*setTimeout\(\(\) => \{[\s\S]*commitRenderSnapshot\(\);[\s\S]*\}, delayMs\)/,
  );

  assert.match(
    liveQuotesSource,
    /const renderSnapshotRef = useRef<[\s\S]*renderSnapshotRef\.current = \{[\s\S]*value: resolveSnapshot\(normalizedSymbol\)/,
  );

  assert.match(
    liveQuotesSource,
    /return safeRenderIntervalMs === 0[\s\S]*resolveSnapshot\(normalizedSymbol\)[\s\S]*renderSnapshotRef\.current\.value/,
    'coalesced consumers must see one stable snapshot identity between scheduled notifications',
  );

  assert.match(
    liveQuotesSource,
    /return \(\) => \{[\s\S]*clearTimeout\(renderTimer\);[\s\S]*unsubscribe\(\);/,
  );
});

test('modify position mounts usable controls immediately with non-overlapping touch targets', () => {
  assert.doesNotMatch(source, /const sheetBodyReady|bodyLoadingWrap/);
  assert.match(source, /stepperHead: \{[\s\S]*minHeight: 44/);
  assert.match(source, /stepperClear: \{[\s\S]*width: 44,[\s\S]*height: 44/);
  assert.match(source, /stepperSquareBtn: \{[\s\S]*width: 44,[\s\S]*height: 44/);
  assert.match(source, /stepperChip: \{[\s\S]*minHeight: 44/);
  assert.match(source, /testID=\{`modify-position-\$\{kind\}-step-down`\}/);
  assert.match(source, /testID=\{`modify-position-\$\{kind\}-step-up`\}/);
  assert.match(source, /testID=\{`modify-position-\$\{kind\}-preset-\$\{p\}`\}/);
  assert.match(source, /hitSlop=\{0\}/);
  assert.match(source, /pressed && styles\.stepperControlPressed/);
  assert.match(
    source,
    /const reportUnavailableMarketPrice = useCallback[\s\S]*setSubmitMessage/,
  );

  assert.match(
    source,
    /!currentMarket\.availability\.allowed \|\| livePrice === null[\s\S]*reportUnavailableMarketPrice\(currentMarket\.availability\);[\s\S]*return;/,
  );
});

test('modify position dollar picker opens without re-rendering the live SL/TP tree', () => {
  const hostStart = source.indexOf('const ModifyPositionPickerSheetHost = memo(forwardRef<');
  const screenStart = source.indexOf('export function ModifyPositionScreen(');
  assert.notEqual(hostStart, -1, 'picker sheet host must exist');
  assert.ok(screenStart > hostStart, 'picker sheet host must live outside the screen component');
  const hostSource = source.slice(hostStart, screenStart);
  const screenSource = source.slice(screenStart);

  // Visibility is host-local state: the tap mounts only the sheet, and the
  // screen's 20 fps quote commits cannot re-render the open sheet's rows.
  assert.match(hostSource, /const \[positionPickerOpen, setPositionPickerOpen\] = useState\(false\)/);
  assert.match(hostSource, /const close = useCallback\(\(\) => setPositionPickerOpen\(false\), \[\]\)/);
  assert.match(hostSource, /useImperativeHandle\(ref, \(\) => \(\{ open \}\), \[open\]\)/);
  assert.match(hostSource, /if \(!positionPickerOpen\) \{\s*return null;\s*\}/);
  assert.match(hostSource, /onClose=\{close\}/);
  assert.doesNotMatch(screenSource, /positionPickerOpen|setPositionPickerOpen|<ActionSheet/);
  assert.match(
    screenSource,
    /const positionPickerSheetRef = useRef<ModifyPositionPickerSheetHostHandle>\(null\)/,
  );

  assert.match(
    screenSource,
    /runImmediateAction\('modifyPosition\.positionPicker\.open', \(\) => \{[\s\S]{0,240}positionPickerSheetRef\.current\?\.open\(\);/,
  );

  assert.match(
    screenSource,
    /<ModifyPositionPickerSheetHost\s*ref=\{positionPickerSheetRef\}\s*actions=\{positionPickerActions\}\s*\/>/,
  );

  // Same touch-down launcher as the order ticket's dollar button.
  assert.match(
    screenSource,
    /onPress=\{handleOpenPositionPicker\}[\s\S]{0,220}activateOnPressIn\s*activateOnTouchStart\s*latencyLabel="modifyPosition\.positionPicker\.open"/,
  );
});

test('modify position dollar picker slides in like the Chart Drawing Tools sheet', () => {
  const sheetStart = source.indexOf('<ActionSheet');
  const sheetEnd = source.indexOf('/>', sheetStart);
  assert.notEqual(sheetStart, -1, 'picker ActionSheet must exist');
  assert.notEqual(sheetEnd, -1, 'picker ActionSheet boundary must exist');
  const sheetSource = source.slice(sheetStart, sheetEnd);

  assert.match(sheetSource, /visible=\{positionPickerOpen\}/);
  assert.match(sheetSource, /title=\{t\('Select Symbol'\)\}/);
  assert.match(sheetSource, /searchable/);
  assert.match(sheetSource, /presentation="mt5Plain"/);
  assert.match(sheetSource, /deferOffscreenActions/);
  assert.match(sheetSource, /maximumVisibleActionRows=\{9\}/);
  assert.match(sheetSource, /detent="large"/);
  assert.match(sheetSource, /instantOpen/);
  assert.match(sheetSource, /entryMotion="mt5Slide"/);
  assert.doesNotMatch(sheetSource, /entryMotion="(?:instant|standard)"/);
  assert.match(sheetSource, /immediateHostHideOnClose/);
  assert.match(sheetSource, /visualKey=\{MODIFY_POSITION_PICKER_VISUAL_KEY\}/);
  assert.match(sheetSource, /runActionAfterClose=\{false\}/);
  assert.match(sheetSource, /keepFullHeightOnKeyboard/);
  assert.match(sheetSource, /actions=\{actions\}/);

  // The reference motion: the Chart Drawing Tools sheet. mt5Slide only
  // animates inside the MT5 presentation, so both options must stay paired.
  const chartSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );

  const drawingSheetConfig = chartSource.slice(
    chartSource.indexOf('const drawingToolsActionSheetConfig'),
    chartSource.indexOf('const handleOpenDrawingTools'),
  );

  assert.match(drawingSheetConfig, /presentation:\s*'mt5Plain'/);
  assert.match(drawingSheetConfig, /deferOffscreenActions:\s*true/);
  assert.match(drawingSheetConfig, /detent:\s*'large'/);
  assert.match(drawingSheetConfig, /instantOpen:\s*true/);
  assert.match(drawingSheetConfig, /entryMotion:\s*'mt5Slide'/);
  assert.match(drawingSheetConfig, /immediateHostHideOnClose:\s*true/);
  assert.match(drawingSheetConfig, /runActionAfterClose:\s*false/);
  assert.match(drawingSheetConfig, /keepFullHeightOnKeyboard:\s*true/);
});

test('modify position dollar picker keeps its rows stable between socket ticks', () => {
  const screenSource = source.slice(source.indexOf('export function ModifyPositionScreen('));
  const actionsStart = screenSource.indexOf('const positionPickerActions = useMemo');
  const actionsEnd = screenSource.indexOf('const closingMarketPrice', actionsStart);
  assert.notEqual(actionsStart, -1, 'picker actions memo must exist');
  assert.notEqual(actionsEnd, -1, 'picker actions memo boundary must exist');
  const actionsSource = screenSource.slice(actionsStart, actionsEnd);

  // The catalog sort runs once per symbol payload, never per positions push.
  assert.match(source, /const EMPTY_MARKET_SYMBOLS: string\[\] = \[\];/);
  assert.match(screenSource, /data: marketSymbols = EMPTY_MARKET_SYMBOLS/);
  assert.match(
    screenSource,
    /const sortedMarketSymbols = useMemo\(\s*\(\) => marketSymbols[\s\S]{0,200}\.sort\(\(a, b\) => a\.localeCompare\(b\)\),\s*\[marketSymbols\],\s*\)/,
  );

  assert.doesNotMatch(actionsSource, /localeCompare|\.sort\(/);
  assert.match(actionsSource, /sortedMarketSymbols\.forEach\(addSymbol\)/);

  // Rows are keyed on the fields they display, so P/L-only socket pushes do
  // not rebuild the action list or re-render the open sheet.
  assert.match(
    screenSource,
    /const positionPickerRowsKey = positions\s*\.map\(\(p\) => `\$\{p\.id\}\|\$\{p\.symbol\}\|\$\{p\.side\}\|\$\{p\.volume\}\|\$\{p\.openPrice\}`\)\s*\.join\(';'\)/,
  );

  assert.match(
    screenSource,
    /const positionPickerRows = useMemo\(\(\) => positions, \[positionPickerRowsKey\]\)/,
  );

  const depsStart = actionsSource.lastIndexOf('}, [');
  const depsSource = actionsSource.slice(depsStart, actionsSource.indexOf(']);', depsStart));
  assert.notEqual(depsStart, -1, 'picker actions dependency list must exist');
  assert.match(depsSource, /positionPickerRows, sortedMarketSymbols/);
  assert.doesNotMatch(depsSource, /\bpositions\b|\bmarketSymbols\b/);
  assert.doesNotMatch(actionsSource, /for \(const p of positions\)|\bpositions\.forEach/);
});

test('open-position SL and TP uses its own broker gate and shared coordinator', () => {
  assert.match(source, /isExistingPositionModifyBackendLocked/);
  assert.doesNotMatch(source, /isNewMarketOrderProtectionBackendLocked|isPendingOrderProtectionBackendLocked/);
  assert.match(source, /const handleStepSl = useCallback/);
  assert.match(source, /const handleStepTp = useCallback/);
  assert.match(
    source,
    /submitModifyPosition\(\{[\s\S]*ticket: position\.id,[\s\S]*price_sl: requestedSl,[\s\S]*price_tp: requestedTp/,
  );

  assert.match(source, /useModifyPositionTicketState\(position\?\.id\)/);
  assert.doesNotMatch(source, /positionsApi\.modifyPosition|applyLocalStopPatch|AbortController/);
});

test('modify position typed SL/TP keeps the raw text while editing so decimals can be entered', () => {
  // Deriving the controlled input value from the parsed number erased a
  // trailing decimal point on every keystroke, so decimal edits silently
  // mangled ("4140." -> "4140", next digit -> "41402"). The raw text must own
  // the display while editing and hand back to the snapped number on blur.
  assert.match(source, /const \[slInputText, setSlInputText\] = useState<string \| null>\(null\);/);
  assert.match(source, /const \[tpInputText, setTpInputText\] = useState<string \| null>\(null\);/);
  assert.match(source, /value=\{inputText \?\? \(rawValue !== null \? rawValue\.toString\(\) : ''\)\}/);
  assert.match(source, /onBlur=\{onBlur\}/);
  assert.match(
    source,
    /const handleSlChange = \(text: string\) => \{\s*setSlInputText\(text\);/,
  );

  assert.match(
    source,
    /const handleSlBlur = useCallback\(\(\) => \{\s*setSlInputText\(null\);\s*setStopLoss\(\(prev\) => \(prev === null \? null : snapStopTarget\(prev\)\)\);/,
  );

  // Steppers, presets, clear and position reloads must drop the raw text so
  // the display follows the numeric state again.
  assert.match(source, /setSubmitMessage\(null\);\s*setSlInputText\(null\);\s*setStopLoss\(\(prev\) =>/);
  assert.match(source, /setSubmitMessage\(null\);\s*setTpInputText\(null\);\s*setTakeProfit\(\(prev\) =>/);

  // A no-change submit must explain itself instead of closing the sheet
  // silently, which previously read as "Modify does nothing".
  assert.match(
    source,
    /if \(requestedSl === previousSl && requestedTp === previousTp\) \{\s*\/\/ Closing silently here read as "Modify does nothing"[\s\S]*setSubmitMessage\(t\('No SL\/TP changes to submit\.'\)\);\s*return;/,
  );

  assert.doesNotMatch(
    source,
    /if \(requestedSl === previousSl && requestedTp === previousTp\) \{\s*handleBack\(\);/,
  );

  // The disabled submit button must never be silent while the coordinator
  // owns the ticket or the broker retry window is open.
  assert.match(
    source,
    /\(coordinatorBusy \|\| coordinatorRateLimited\) && \(\s*<Text style=\{styles\.validationText\} accessibilityRole="alert">/,
  );
});
